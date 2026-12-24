// Whole-assembly still from a viewport pose, with the panel's visibility and
// explode state. The screenshot already carries these facts; this module turns
// them back into the same picture instead of a look-alike preset.
//
// Sources of truth mirrored here (do not invent a second rule):
//   * placement: `transform.rotate` is Rz·Ry·Rx (the manifest convention), then
//     `translate` — the same order the panel's PartsPreview uses;
//   * explode: `planExplosion` + `hintsFromCheck` from the client (pure THREE
//     geometry, shared so a screenshot at 60% keeps the same positions);
//   * floor: the panel lifts a part whose moved box crosses the authored floor;
//   * visibility: hidden then isolated, exactly the panel's formula;
//   * colours: declared node colour, else the positional PART_PALETTE.
//
// The panel ignores a manifest `transform.pose` in the static preview (a pose
// is a datum-axis rotation only the host can resolve). A re-render must ignore
// it too, or it would not reproduce the screenshot; a warning says so.

import * as THREE from 'three';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { displayStlPath } from './display-geometry.ts';
import { flattenParts, loadAssemblyManifest, resolveAssemblyManifestPath } from './manifest.ts';
import { parseBinaryStl, boundingBox } from './mesh.ts';
import { listParts } from './parts.ts';
import { readRun, runFilePath } from './runs.ts';
import type { ProjectStores } from './project.ts';
import { hintsFromCheck, planExplosion } from '../client/explode.ts';
import { resolveSectionCut, type SectionCut } from './inspect.ts';
import { renderAssemblyPose, type AssemblyPosePart } from './assembly-render.ts';
import { PART_PALETTE, hexToRgb } from '../shared/part-colors.ts';
import type { SectionPlaneFacts, ViewPose } from '../shared/view-pose.ts';

export interface AssemblySceneOptions {
  manifestPath?: string;
  /** A static assembly run's parts/placements; mutually exclusive with manifestPath. */
  runId?: string;
  pose: ViewPose;
  hiddenParts?: readonly string[];
  isolated?: string | null;
  explodePct?: number;
  section?: SectionCut;
  imgSize?: number;
}

export interface AssemblySceneResult {
  png: Uint8Array;
  label: string;
  width: number;
  height: number;
  manifestPath?: string;
  runId?: string;
  source: 'manifest' | 'run';
  visiblePartIds: string[];
  hiddenPartIds: string[];
  isolatedId?: string;
  explodePct: number;
  plane?: SectionPlaneFacts;
  warnings: { code: string; message: string }[];
}

interface ScenePart {
  id: string;
  /** Node reference (`part` or `name`) as the panel labels it. */
  name: string;
  stlPath: string;
  color: [number, number, number];
  localBox: THREE.Box3;
  rawBox: THREE.Box3;
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  box: THREE.Box3;
}

function nodeRef(node: { name?: string; part?: unknown }): string {
  return typeof node.part === 'string' && node.part.trim() ? node.part.trim() : (node.name ?? '');
}

function rotationMatrix(rotate: readonly number[] | undefined): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  if (rotate) {
    m.makeRotationFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(rotate[0] ?? 0),
      THREE.MathUtils.degToRad(rotate[1] ?? 0),
      THREE.MathUtils.degToRad(rotate[2] ?? 0),
      'ZYX',
    ));
  }
  return m;
}

async function readCheckReport(manifestPath: string, runStore: ProjectStores['runStore']): Promise<any | null> {
  try {
    const raw = JSON.parse(await readFile(join(dirname(manifestPath), 'assembly-check-report.json'), 'utf8')) as {
      schema?: string; runId?: string;
    } & Record<string, unknown>;
    if (raw?.schema === 'assembly-check-pointer/v1' && typeof raw.runId === 'string') {
      const reportPath = runFilePath(runStore, raw.runId, 'report.json');
      if (!reportPath) return null;
      return JSON.parse(await readFile(reportPath, 'utf8')) as Record<string, unknown>;
    }
    return raw;
  } catch {
    return null;
  }
}

/**
 * Compute and render one whole-assembly still. Throws with a user-facing
 * message for an unresolvable manifest/part; geometry that cannot be read is a
 * warning because the rest of the machine is still worth drawing.
 */
export async function renderAssemblyScene(
  project: ProjectStores,
  options: AssemblySceneOptions,
): Promise<AssemblySceneResult> {
  const warnings: { code: string; message: string }[] = [];
  let manifestPath: string | undefined;
  let manifest: Awaited<ReturnType<typeof loadAssemblyManifest>> | null = null;
  let runId: string | undefined;
  const sceneParts: ScenePart[] = [];
  if (options.runId) {
    // The run's own parts/placements, exactly as StaticPartsView renders them.
    runId = options.runId;
    const entry = await readRun(project.runStore, runId);
    if (!entry) throw new Error(`unknown run "${runId}"`);
    if (!entry.hasGeometry || entry.parts.length === 0) throw new Error(`run "${runId}" has no geometry parts`);
    // The panel still takes colours from the current manifest and reads its
    // assembly-check report (both are project-level, not run products).
    try {
      const resolved = await resolveAssemblyManifestPath(undefined, {
        workspace: project.cwd, dataRoot: project.store.root,
      });
      manifestPath = resolved.path;
      manifest = await loadAssemblyManifest(manifestPath);
    } catch { manifest = null; manifestPath = undefined; }
    const colorByName = new Map<string, string>();
    if (manifest) {
      for (const f of flattenParts(manifest.root)) {
        const raw = f.node as unknown as { name?: string; part?: unknown; color?: unknown };
        if (typeof raw.color !== 'string') continue;
        const ref = nodeRef(raw);
        colorByName.set(ref, raw.color);
        if (raw.name) colorByName.set(raw.name, raw.color);
      }
    }
    for (const [i, name] of entry.parts.entries()) {
      const stlPath = runFilePath(project.runStore, runId, `parts/${name}.stl`);
      if (!stlPath) {
        warnings.push({ code: 'part_geometry_unavailable', message: `${name}: unsafe run part name; omitted from the picture.` });
        continue;
      }
      let localBox: THREE.Box3;
      try {
        const bb = boundingBox(parseBinaryStl(await readFile(stlPath)));
        localBox = new THREE.Box3(new THREE.Vector3(...bb.min), new THREE.Vector3(...bb.max));
      } catch (e) {
        warnings.push({ code: 'part_geometry_unavailable', message: `${name}: run STL unreadable (${(e as Error).message}); omitted.` });
        continue;
      }
      const place = entry.placements?.[name] ?? {};
      const base = rotationMatrix(place.rotate);
      if (place.translate) base.setPosition(place.translate[0] ?? 0, place.translate[1] ?? 0, place.translate[2] ?? 0);
      const baseQuat = new THREE.Quaternion().setFromRotationMatrix(rotationMatrix(place.rotate));
      const basePos = new THREE.Vector3(place.translate?.[0] ?? 0, place.translate?.[1] ?? 0, place.translate?.[2] ?? 0);
      const declared = colorByName.get(name);
      const color = (declared ? hexToRgb(declared) : undefined)
        ?? hexToRgb(PART_PALETTE[i % PART_PALETTE.length]!)!;
      sceneParts.push({
        id: name, name, stlPath, color, localBox, rawBox: localBox.clone(),
        basePos, baseQuat, box: localBox.clone().applyMatrix4(base),
      });
    }
    if (sceneParts.length === 0) throw new Error('the run has no drawable geometry parts');
  } else {
    const resolved = await resolveAssemblyManifestPath(options.manifestPath, {
      workspace: project.cwd, dataRoot: project.store.root,
    });
    manifestPath = resolved.path;
    manifest = await loadAssemblyManifest(manifestPath);
    const retired = new Set((await listParts(project.partStore)).filter((p) => p.retiredAt).map((p) => p.name));
    const flat = flattenParts(manifest.root).filter((f) => f.node.version);
    let paletteIndex = 0;
    for (const f of flat) {
      const node = f.node;
      const ref = nodeRef(node as unknown as { name?: string; part?: unknown });
      if (retired.has(ref)) continue;
      const visual = await displayStlPath(project.store, node.version!).catch(() => null);
      if (!visual) {
        warnings.push({ code: 'part_geometry_unavailable', message: `${f.id}: no display STL; omitted from the picture.` });
        paletteIndex++;
        continue;
      }
      let localBox: THREE.Box3;
      try {
        const bb = boundingBox(parseBinaryStl(await readFile(visual)));
        localBox = new THREE.Box3(new THREE.Vector3(...bb.min), new THREE.Vector3(...bb.max));
      } catch (e) {
        warnings.push({ code: 'part_geometry_unavailable', message: `${f.id}: display STL unreadable (${(e as Error).message}); omitted.` });
        paletteIndex++;
        continue;
      }
      const tr = node.transform ?? {};
      if ((tr as { pose?: unknown }).pose) {
        warnings.push({ code: 'pose_ignored', message: `${f.id}: the static preview ignores transform.pose (it is a datum-axis pose); re-render keeps that panel behaviour.` });
      }
      const rotate = tr.rotate;
      const translate = tr.translate;
      const base = rotationMatrix(rotate);
      if (translate) base.setPosition(translate[0] ?? 0, translate[1] ?? 0, translate[2] ?? 0);
      const baseQuat = new THREE.Quaternion().setFromRotationMatrix(rotationMatrix(rotate));
      const basePos = new THREE.Vector3(translate?.[0] ?? 0, translate?.[1] ?? 0, translate?.[2] ?? 0);
      const declared = (node as unknown as { color?: unknown }).color;
      const declaredRgb = typeof declared === 'string' ? hexToRgb(declared) : undefined;
      const color = declaredRgb ?? hexToRgb(PART_PALETTE[paletteIndex % PART_PALETTE.length]!)!;
      paletteIndex++;
      sceneParts.push({
        id: f.id, name: ref, stlPath: visual, color, localBox, rawBox: localBox.clone(),
        basePos, baseQuat, box: localBox.clone().applyMatrix4(base),
      });
    }
    if (sceneParts.length === 0) throw new Error('the manifest has no drawable geometry parts');
  }

  const union = new THREE.Box3();
  for (const p of sceneParts) union.union(p.box);
  const center = union.getCenter(new THREE.Vector3());
  const radius = union.getSize(new THREE.Vector3()).length() / 2;

  const report = manifestPath ? await readCheckReport(manifestPath, project.runStore) : null;
  const insertions = Array.isArray(report?.insertions) ? report!.insertions as any[] : [];
  const held = new Set<string>((report?.printInPlace ?? []).flatMap((p: { a?: string; b?: string }) => [p.a, p.b].filter((x): x is string => Boolean(x))));
  const hints = report
    ? hintsFromCheck(insertions, sceneParts.map((p) => p.id), sceneParts.map((p) => p.box), held)
    : undefined;
  const openedBy = new Map<string, { angleDeg: number; point: THREE.Vector3; dir: THREE.Vector3 }>();
  for (const ins of insertions) {
    for (const pose of ins.openedBy ?? []) {
      if (openedBy.has(pose.part) || !Array.isArray(pose.axisPoint) || !Array.isArray(pose.axisDir)) continue;
      openedBy.set(pose.part, {
        angleDeg: Number(pose.angleDeg) || 0,
        point: new THREE.Vector3(pose.axisPoint[0] ?? 0, pose.axisPoint[1] ?? 0, pose.axisPoint[2] ?? 0),
        dir: new THREE.Vector3(pose.axisDir[0] ?? 0, pose.axisDir[1] ?? 0, pose.axisDir[2] ?? 0).normalize(),
      });
    }
  }
  const steps = planExplosion(center, radius, sceneParts.map((p) => ({
    centre: p.box.getCenter(new THREE.Vector3()),
    size: p.box.getSize(new THREE.Vector3()),
  })), hints);

  const explodePct = Math.max(0, Math.min(100, Number(options.explodePct) || 0));
  const f = explodePct / 100;
  const groundZ = union.min.z - Math.max(radius * 0.001, 0.001);
  const finalMatrices = sceneParts.map((part, i) => {
    const hint = hints?.[i];
    let pos = part.basePos.clone();
    let quat = part.baseQuat.clone();
    if (f > 0 && hint?.unseatMm !== undefined && hint.axis) {
      pos.addScaledVector(new THREE.Vector3(hint.axis[0] ?? 0, hint.axis[1] ?? 0, hint.axis[2] ?? 0).normalize(), hint.unseatMm * f);
    }
    if (f > 0 && hint?.twist) {
      const point = new THREE.Vector3(...hint.twist.axisPoint);
      const dir = new THREE.Vector3(...hint.twist.axisDir).normalize();
      const q = new THREE.Quaternion().setFromAxisAngle(dir, THREE.MathUtils.degToRad(hint.twist.angleDeg * f));
      pos = point.clone().add(pos.sub(point).applyQuaternion(q));
      quat = q.clone().multiply(quat);
    }
    const opened = openedBy.get(part.id);
    if (f > 0 && opened) {
      const q = new THREE.Quaternion().setFromAxisAngle(opened.dir, THREE.MathUtils.degToRad(opened.angleDeg * f));
      pos = opened.point.clone().add(pos.sub(opened.point).applyQuaternion(q));
      quat = q.clone().multiply(quat);
    }
    const step = steps[i];
    if (step) pos.addScaledVector(step.dir, step.span * f);
    let matrix = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1));
    const low = part.rawBox.clone().applyMatrix4(matrix).min.z;
    if (low < groundZ) {
      pos.z += groundZ - low;
      matrix = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1));
    }
    return matrix;
  });

  const resolveRef = (ref: string): number => {
    const byId = sceneParts.findIndex((p) => p.id === ref);
    if (byId >= 0) return byId;
    const hits = sceneParts.map((p, i) => ({ p, i })).filter(({ p }) => p.name === ref);
    if (hits.length === 1) return hits[0]!.i;
    if (hits.length > 1) {
      throw new Error(`ambiguous part "${ref}" matches ${hits.length} nodes; use the manifest node id (${hits.map((h) => h.p.id).join(', ')})`);
    }
    const available = sceneParts.map((p) => p.id);
    throw new Error(`unknown part "${ref}". Available node ids: ${available.slice(0, 24).join(', ')}${available.length > 24 ? ', …' : ''}`);
  };
  const hiddenIndices = new Set((options.hiddenParts ?? []).map(resolveRef));
  const isolatedIndex = options.isolated ? resolveRef(options.isolated) : -1;
  const visibleIndices = sceneParts.map((_, i) => i).filter((i) => {
    const visible = !hiddenIndices.has(i) && (isolatedIndex < 0 || isolatedIndex === i);
    return visible;
  });
  if (visibleIndices.length === 0) throw new Error('the requested hidden/isolated selection leaves no visible part');

  const section = options.section ? resolveSectionCut(
    { min: union.min.toArray(), max: union.max.toArray() }, options.section,
  ) : undefined;
  const renderParts: AssemblyPosePart[] = visibleIndices.map((i) => {
    const part = sceneParts[i]!;
    const m = finalMatrices[i]!;
    const rows = [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => m.elements[c * 4 + r]!));
    return {
      id: part.id,
      stlPath: part.stlPath,
      matrix: rows,
      color: part.color,
      bboxMin: [part.localBox.min.x, part.localBox.min.y, part.localBox.min.z],
      bboxMax: [part.localBox.max.x, part.localBox.max.y, part.localBox.max.z],
    };
  });
  const rendered = await renderAssemblyPose(renderParts, {
    pose: options.pose,
    section: section?.plane,
    imgSize: options.imgSize,
  });
  return {
    png: rendered.png,
    label: runId ? `assembly run ${runId} ${rendered.label}` : rendered.label,
    width: rendered.width,
    height: rendered.height,
    ...(manifestPath ? { manifestPath } : {}),
    ...(runId ? { runId } : {}),
    source: runId ? 'run' : 'manifest',
    visiblePartIds: visibleIndices.map((i) => sceneParts[i]!.id),
    hiddenPartIds: [...hiddenIndices].map((i) => sceneParts[i]!.id),
    ...(isolatedIndex >= 0 ? { isolatedId: sceneParts[isolatedIndex]!.id } : {}),
    explodePct,
    ...(section ? { plane: section.plane } : {}),
    warnings,
  };
}

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { flattenParts, loadAssemblyManifest, type AssemblyManifest, type ManifestNode } from './manifest.ts';
import { readVersionDatums, type VersionStore } from './version.ts';
import { ensurePythonWorker, workerScratchDir } from './python-worker.ts';
import { parseBinaryStl, writeBinaryStl } from './mesh.ts';
import { applyAffine, partWorldAffine, rotateVec, type Affine } from './assembly-check.ts';
import { assemblyUnits, collectGroups, groupMemberIds, groupUnion, unitLeafIds, unitUnion } from './groups.ts';

/**
 * Batch path search: one worker call, many candidates. This is the ENGINE half
 * of agent path planning — the agent proposes axes/sides/twist/unseat, this
 * answers "free / blocked, how far, who blocks, what does the twist sweep
 * through". The agent must not guess the continuous parameters; this returns
 * them.
 */
export interface PlanPathSpec {
  /** Part id in the manifest. */
  part: string;
  /** Datum name on the part (axis/cylinder) — preferred: it has a point + dir. */
  along?: string;
  /**
   * World axis when no datum exists. A twist needs a point; without `along`
   * pass `point` explicitly or the twist is rejected.
   */
  axis?: [number, number, number];
  point?: [number, number, number];
  /** Which sides to test; default both. */
  sides?: ('+' | '-')[];
  travelMm: number;
  twistDeg?: number;
  unseatMm?: number;
  snapMaxMm3?: number;
  /**
   * Hypothetical service poses: move OTHER parts out of the way before testing
   * this candidate. A pose is a search assumption (rotate and/or translate another
   * part), not a contract declaration; the agent writes the chosen order/pose.
   */
  poses?: {
    part: string;
    along?: string;
    axis?: [number, number, number];
    point?: [number, number, number];
    angleDeg?: number;
    translateMm?: number;
  }[];
}

export interface PlannedPath {
  part: string;
  axis: [number, number, number];
  twistDeg?: number;
  unseatMm?: number;
  verdict: 'free' | 'blocked' | 'unobserved' | 'error';
  clearedAt?: number;
  blockedAt?: number;
  by?: string;
  blockers?: string[];
  twistCollisionMm3?: number;
  twistAtDeg?: number;
  warning?: string;
  reason?: string;
  poses?: { part: string; angleDeg?: number; translateMm?: number }[];
}

const norm = (v: readonly number[]): [number, number, number] => {
  const n = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0) || 1;
  return [(v[0] ?? 0) / n, (v[1] ?? 0) / n, (v[2] ?? 0) / n];
};
const add = (a: readonly number[], b: readonly number[]): [number, number, number] =>
  [(a[0] ?? 0) + (b[0] ?? 0), (a[1] ?? 0) + (b[1] ?? 0), (a[2] ?? 0) + (b[2] ?? 0)];

/** Resolve a datum to world space, including a pose affine when the part has one. */
async function datumWorldAxis(
  store: VersionStore,
  flat: { node: { version?: string; id: string }; transform?: { rotate?: number[]; translate?: number[] } },
  name: string,
  poseAffines: ReadonlyMap<string, Affine>,
): Promise<{ dir: [number, number, number]; point: [number, number, number] } | { error: string }> {
  const raw = await readVersionDatums(store, flat.node.version ?? '');
  const hit = raw.axes.find((d) => d.name === name) ?? raw.cylinders.find((d) => d.name === name);
  if (!hit) return { error: `datum "${name}" not found` };
  const dir = hit.dir as unknown as [number, number, number];
  const point = hit.point as unknown as [number, number, number];
  const affine = poseAffines.get(flat.node.id);
  if (affine) {
    return {
      dir: norm(applyAffine({ m: affine.m, t: [0, 0, 0] }, dir)),
      point: applyAffine(affine, point),
    };
  }
  const rot = (flat.transform?.rotate ?? [0, 0, 0]) as [number, number, number];
  const tr = (flat.transform?.translate ?? [0, 0, 0]) as [number, number, number];
  return { dir: norm(rotateVec(dir, rot)), point: add(rotateVec(point, rot), tr) };
}

/** Bake rotate∘pose into world-space vertices so the worker sees one rigid pose. */
async function bakeWorldPart(path: string, affine: Affine, name: string): Promise<string> {
  const mesh = parseBinaryStl(await readFile(path));
  const out = new Float32Array(mesh.vertProperties.length);
  for (let i = 0; i < mesh.vertProperties.length; i += 3) {
    const p = applyAffine(affine, [mesh.vertProperties[i]!, mesh.vertProperties[i + 1]!, mesh.vertProperties[i + 2]!]);
    out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
  }
  const baked = { vertProperties: out, triVerts: mesh.triVerts };
  const outPath = join(await workerScratchDir(), `plan-posed-${name}-${randomUUID()}.stl`);
  await writeFile(outPath, writeBinaryStl(baked, 'dsh-cad plan posed part'));
  return outPath;
}

async function planOneLevel(
  store: VersionStore,
  manifestPath: string,
  specs: readonly PlanPathSpec[],
): Promise<PlannedPath[]> {
  const manifest = await loadAssemblyManifest(manifestPath);
  const flats = flattenParts(manifest.root);
  const byId = new Map(flats.map((f) => [f.node.id, f]));
  const units = assemblyUnits(manifest.root);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const unitLeaves = new Set(units.flatMap((u) => unitLeafIds(u)));

  const errors: PlannedPath[] = [];
  // `part: "*"` expands to every part that still needs a path (no insertions,
  // no waiver, not printed-in-place). This is the backfill entry point: one
  // call returns candidates for the whole assembly, the agent picks and writes.
  const printed = new Set((manifest.printInPlace ?? []).flatMap((p) => [p.a, p.b]));
  const effective: PlanPathSpec[] = [];
  for (const spec of specs) {
    if (spec.part !== '*') {
      effective.push(spec);
      continue;
    }
    for (const flat of flats) {
      if (unitLeaves.has(flat.node.id)) continue; // covered by the subassembly unit
      if (flat.node.attachedTo) continue; // covered by the root host's path
      if ((flat.node.insertions ?? []).length > 0 || flat.node.insertionWaived || printed.has(flat.node.id)) continue;
      if (!flat.node.version) {
        errors.push({ part: flat.node.id, axis: [0, 0, 0], verdict: 'error', reason: 'part has no version (declare insertionWaived no-geometry)' });
        continue;
      }
      const modelPath = join(store.root, 'versions', flat.node.version, 'model.stl');
      if (!existsSync(modelPath)) {
        errors.push({ part: flat.node.id, axis: [0, 0, 0], verdict: 'error', reason: 'part has no model.stl (declare insertionWaived no-geometry)' });
        continue;
      }
      const raw = await readVersionDatums(store, flat.node.version);
      const names = [...raw.axes, ...raw.cylinders].map((d) => d.name);
      const common = {
        travelMm: spec.travelMm,
        ...(spec.sides ? { sides: spec.sides } : {}),
        ...(spec.twistDeg !== undefined ? { twistDeg: spec.twistDeg } : {}),
        ...(spec.unseatMm !== undefined ? { unseatMm: spec.unseatMm } : {}),
        ...(spec.snapMaxMm3 !== undefined ? { snapMaxMm3: spec.snapMaxMm3 } : {}),
      };
      if (names.length > 0) {
        for (const name of names.slice(0, 2)) effective.push({ part: flat.node.id, ...common, along: name });
      } else {
        // No datum: the world axes are the honest fallback (the same axes the
        // contract can store as `axis`). Six signed directions, one per spec.
        for (const axis of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          effective.push({ part: flat.node.id, ...common, axis: axis as [number, number, number] });
        }
      }
    }
    // A root-level subassembly without a stored unit path: search it as a unit.
    for (const unit of units) {
      if ((unit.insertions ?? []).length > 0) continue;
      const common = {
        travelMm: spec.travelMm,
        ...(spec.sides ? { sides: spec.sides } : {}),
        ...(spec.twistDeg !== undefined ? { twistDeg: spec.twistDeg } : {}),
        ...(spec.unseatMm !== undefined ? { unseatMm: spec.unseatMm } : {}),
        ...(spec.snapMaxMm3 !== undefined ? { snapMaxMm3: spec.snapMaxMm3 } : {}),
      };
      for (const axis of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        effective.push({ part: unit.id, ...common, axis: axis as [number, number, number] });
      }
    }
  }

  const parts: { name: string; path: string; rotate: number[]; translate: number[] }[] = [];
  const poseAffines = new Map<string, Affine>();
  const groups = collectGroups(flats);
  const memberIds = groupMemberIds(groups);
  for (const unit of units) {
    const u = await unitUnion(store, unit);
    if ('error' in u) {
      errors.push({ part: unit.id, axis: [0, 0, 0], verdict: 'error', reason: u.error });
      continue;
    }
    parts.push({ name: unit.id, path: u.path, rotate: [0, 0, 0], translate: [0, 0, 0] });
  }
  for (const flat of flats) {
    if (unitLeaves.has(flat.node.id)) continue;
    if (memberIds.has(flat.node.id)) continue;
    if (groups.has(flat.node.id)) {
      const node = flat.node;
      if (flat.transform?.pose) {
        const world = await partWorldAffine(store, node);
        if (world.poseError) {
          errors.push({ part: node.id, axis: [0, 0, 0], verdict: 'error', reason: `pose cannot be placed: ${world.poseError}` });
          continue;
        }
        poseAffines.set(node.id, world.affine);
      }
      const union = await groupUnion(store, groups.get(flat.node.id)!);
      if ('error' in union) {
        errors.push({ part: node.id, axis: [0, 0, 0], verdict: 'error', reason: union.error });
        continue;
      }
      parts.push({ name: node.id, path: union.path, rotate: [0, 0, 0], translate: [0, 0, 0] });
      continue;
    }
    const version = flat.node.version;
    if (!version) continue;
    const path = join(store.root, 'versions', version, 'model.stl');
    if (!existsSync(path)) continue;
    if (flat.transform?.pose) {
      const world = await partWorldAffine(store, flat.node);
      if (world.poseError) {
        errors.push({ part: flat.node.id, axis: [0, 0, 0], verdict: 'error', reason: `pose cannot be placed: ${world.poseError}` });
        continue;
      }
      poseAffines.set(flat.node.id, world.affine);
      parts.push({ name: flat.node.id, path: await bakeWorldPart(path, world.affine, flat.node.id), rotate: [0, 0, 0], translate: [0, 0, 0] });
      continue;
    }
    parts.push({
      name: flat.node.id,
      path,
      rotate: (flat.transform?.rotate ?? [0, 0, 0]) as number[],
      translate: (flat.transform?.translate ?? [0, 0, 0]) as number[],
    });
  }

  const candidates: Record<string, unknown>[] = [];
  for (const spec of effective) {
    const unit = unitById.get(spec.part);
    if (unit) {
      if (spec.along) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'an assembly unit has no datum; pass axis instead of along' });
        continue;
      }
      if (!spec.axis) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'an assembly unit needs a world axis' });
        continue;
      }
      const dir = norm(spec.axis);
      if (spec.twistDeg !== undefined && !spec.point) {
        errors.push({ part: spec.part, axis: dir, verdict: 'error', reason: 'a twist needs a point on the axis' });
        continue;
      }
      const poses: Record<string, unknown>[] = [];
      for (const pose of spec.poses ?? []) {
        const pu = unitById.get(pose.part);
        if (pu) {
          if (pose.along) {
            errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose target "${pose.part}" is an assembly unit; use axis` });
            break;
          }
          if (!pose.axis) {
            errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose on unit "${pose.part}" needs axis` });
            break;
          }
          poses.push({
            part: pose.part, axis: norm(pose.axis), point: pose.point ?? [0, 0, 0],
            ...(pose.angleDeg !== undefined ? { angleDeg: pose.angleDeg } : {}),
            ...(pose.translateMm !== undefined ? { translateMm: pose.translateMm } : {}),
          });
          continue;
        }
        const pf = byId.get(pose.part);
        if (!pf?.node.version) {
          errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose part "${pose.part}" has no version` });
          break;
        }
        if (unitLeaves.has(pf.node.id)) {
          errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose target "${pose.part}" is inside a subassembly unit; pose the unit instead` });
          break;
        }
        if (pf.node.attachedTo) {
          errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose target "${pose.part}" is a group member; pose the root host instead` });
          break;
        }
        let pdir: [number, number, number] | null = null;
        let ppoint: [number, number, number] = pose.point ?? [0, 0, 0];
        if (pose.along) {
          const hit = await datumWorldAxis(store, pf, pose.along, poseAffines);
          if ('error' in hit) {
            errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose datum "${pose.along}" not found on "${pose.part}"` });
            break;
          }
          pdir = hit.dir;
          ppoint = hit.point;
        } else if (pose.axis) {
          pdir = norm(pose.axis);
        }
        if (!pdir) {
          errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose on "${pose.part}" needs along or axis` });
          break;
        }
        poses.push({
          part: pose.part, axis: pdir, point: ppoint,
          ...(pose.angleDeg !== undefined ? { angleDeg: pose.angleDeg } : {}),
          ...(pose.translateMm !== undefined ? { translateMm: pose.translateMm } : {}),
        });
      }
      for (const side of spec.sides ?? ['+', '-']) {
        const signed = dir.map((x) => (side === '-' ? -x : x)) as [number, number, number];
        candidates.push({
          part: spec.part,
          axis: signed,
          point: spec.point ?? [0, 0, 0],
          travelMm: spec.travelMm,
          ...(spec.twistDeg !== undefined ? { twistDeg: spec.twistDeg } : {}),
          ...(spec.unseatMm !== undefined ? { unseatMm: spec.unseatMm } : {}),
          ...(spec.snapMaxMm3 !== undefined ? { snapMaxMm3: spec.snapMaxMm3 } : {}),
          ...(poses.length > 0 ? { poses } : {}),
        });
      }
      continue;
    }
    const flat = byId.get(spec.part);
    if (!flat?.node.version) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'part has no version' });
      continue;
    }
    if (unitLeaves.has(flat.node.id)) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'part is inside a subassembly unit; plan the unit\'s path instead' });
      continue;
    }
    if (flat.node.attachedTo) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `part is attached to "${flat.node.attachedTo}"; plan the root host's path instead` });
      continue;
    }
    if (!existsSync(join(store.root, 'versions', flat.node.version, 'model.stl'))) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'part has no model.stl' });
      continue;
    }
    let dir: [number, number, number] | null = null;
    let point: [number, number, number] = spec.point ?? [0, 0, 0];
    if (spec.along) {
      const hit = await datumWorldAxis(store, flat, spec.along, poseAffines);
      if ('error' in hit) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: hit.error });
        continue;
      }
      dir = hit.dir;
      point = hit.point;
    } else if (spec.axis) {
      dir = norm(spec.axis);
      if (spec.twistDeg !== undefined && !spec.point) {
        errors.push({ part: spec.part, axis: dir, verdict: 'error', reason: 'a twist needs a point on the axis' });
        continue;
      }
    }
    if (!dir) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'pass along (datum) or axis' });
      continue;
    }
    const poses: Record<string, unknown>[] = [];
    for (const pose of spec.poses ?? []) {
      const pf = byId.get(pose.part);
      if (!pf?.node.version) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose part "${pose.part}" has no version` });
        break;
      }
      if (pf.node.attachedTo) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose target "${pose.part}" is a group member; pose the root host instead` });
        break;
      }
      let pdir: [number, number, number] | null = null;
      let ppoint: [number, number, number] = pose.point ?? [0, 0, 0];
      if (pose.along) {
        const hit = await datumWorldAxis(store, pf, pose.along, poseAffines);
        if ('error' in hit) {
          errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose datum "${pose.along}" not found on "${pose.part}"` });
          break;
        }
        pdir = hit.dir;
        ppoint = hit.point;
      } else if (pose.axis) {
        pdir = norm(pose.axis);
      }
      if (!pdir) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `pose on "${pose.part}" needs along or axis` });
        break;
      }
      poses.push({
        part: pose.part, axis: pdir, point: ppoint,
        ...(pose.angleDeg !== undefined ? { angleDeg: pose.angleDeg } : {}),
        ...(pose.translateMm !== undefined ? { translateMm: pose.translateMm } : {}),
      });
    }
    for (const side of spec.sides ?? ['+', '-']) {
      const signed = dir.map((x) => (side === '-' ? -x : x)) as [number, number, number];
      candidates.push({
        part: spec.part,
        axis: signed,
        point,
        travelMm: spec.travelMm,
        ...(spec.twistDeg !== undefined ? { twistDeg: spec.twistDeg } : {}),
        ...(spec.unseatMm !== undefined ? { unseatMm: spec.unseatMm } : {}),
        ...(spec.snapMaxMm3 !== undefined ? { snapMaxMm3: spec.snapMaxMm3 } : {}),
        ...(poses.length > 0 ? { poses } : {}),
      });
    }
  }

  if (candidates.length === 0) return errors;
  const worker = await ensurePythonWorker();
  const result = await worker.request('retention', {
    parts,
    candidates,
    stepMm: 0.5,
    marginMm: 0,
    contactEpsMm3: 0.5,
  }) as { candidates?: PlannedPath[] };
  // The worker reports absent measurements as null; the tool output schema (and
  // JSON in general) should not see a null where the field means "not measured".
  const clean = (r: PlannedPath): PlannedPath =>
    Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== undefined)) as unknown as PlannedPath;
  return [...errors.map(clean), ...(result.candidates ?? []).map(clean)];
}


/** Write a unit as a synthetic root and plan ITS direct children in their local
 *  frame. The unit's external path belongs to the parent level. */
async function planUnitLevel(
  store: VersionStore,
  manifest: AssemblyManifest,
  unit: ManifestNode,
  specs: readonly PlanPathSpec[],
): Promise<PlannedPath[]> {
  const root = { ...unit, insertions: undefined, insertionWaived: undefined, attachedTo: undefined, transform: undefined };
  const synthetic = { ...manifest, root };
  const path = join(await workerScratchDir(), `plan-internal-${unit.id}-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(synthetic, null, 2));
  return planPaths(store, path, specs);
}

/**
 * Plan at every level. A spec targets the node's DIRECT parent assembly; the
 * wildcard expands at each level. This keeps a candidate's scene local: an
 * internal path is tested against its siblings inside the unit, not against the
 * whole machine.
 */
export async function planPaths(
  store: VersionStore,
  manifestPath: string,
  specs: readonly PlanPathSpec[],
): Promise<PlannedPath[]> {
  const manifest = await loadAssemblyManifest(manifestPath);
  const parentOf = new Map<string, ManifestNode>();
  const units: ManifestNode[] = [];
  const walk = (node: ManifestNode): void => {
    for (const child of node.children ?? []) {
      parentOf.set(child.id, node);
      if (child.kind === 'assembly') units.push(child);
      walk(child);
    }
  };
  walk(manifest.root);
  const rootSpecs = specs.filter((s) => s.part === '*' || parentOf.get(s.part) === manifest.root);
  const rows = await planOneLevel(store, manifestPath, rootSpecs);
  for (const unit of units) {
    const unitSpecs = specs.filter((s) => s.part === '*' || parentOf.get(s.part) === unit);
    if (unitSpecs.length === 0) continue;
    rows.push(...await planUnitLevel(store, manifest, unit, unitSpecs));
  }
  return rows;
}

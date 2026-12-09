// Declared insertion paths (2026-12-10). See docs/dev/INSERT-PATH-SPEC.md.
//
// The contract declares, per part, ONE straight insertion along a datum of that
// part. The geometry is the retention sweep's mirror: sliding a part out along
// +d and sliding it in from +d are the same set of positions, so the worker's
// `retention` op answers it with no new solver. What this module adds is the
// contract-facing half: resolve the datum to a world axis, refuse a travel that
// cannot clear the part, and turn the sweep into one of THREE verdicts —
//
//   free           the declared side is clear at the assembled pose
//   blocked-until  not clear at the pose, but the removal sequence reaches it
//                  along the SAME axis at a later step (there is a valid order)
//   blocked        never clear along that axis: the part cannot go in, so the
//                  design has to change
//   skipped        no version / no mesh / pose / missing datum / short travel
//
// Only `blocked` is a defect. `blocked-until` is a witness that the design is
// assemblable in another order — reporting it as a failure would reject correct
// designs (the C fixture in the spec). `skipped` is never a pass.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { flattenParts, loadAssemblyManifest, type ManifestNode } from './manifest.ts';
import { rotateVec } from './assembly-check.ts';
import { parseBinaryStl } from './mesh.ts';
import { ensurePythonWorker } from './python-worker.ts';
import { readVersionDatums, type VersionStore } from './version.ts';

export type InsertionVerdict = 'free' | 'blocked-until' | 'blocked' | 'skipped';
export type InsertionSide = '+' | '-';

export interface InsertionResult {
  /** Manifest node id of the part that travels. */
  part: string;
  version: string | null;
  /** The declared datum name. */
  along: string;
  from?: InsertionSide;
  /** World-space unit axis the sweep used (the datum dir after the node rotate). */
  axisWorld: [number, number, number];
  travelMm: number;
  verdict: InsertionVerdict;
  /** Sides clear at the assembled pose, relative to axisWorld. */
  entrySides: InsertionSide[];
  /** Closest obstruction per declared side (one entry per blocked side). */
  blocking?: { side: InsertionSide; by: string | null; atMm: number }[];
  /** For blocked-until: the removal step that makes this axis clear. */
  order?: { step: number; removedBefore: string[] };
  /** Why it was skipped / what stopped it, in one sentence. */
  reason?: string;
  note?: string;
}

/** The promise, repeated on every report so nobody reads `free` as "it assembles". */
export const INSERTION_SCOPE =
  'straight segment along the declared datum, judged at the assembled pose only; ' +
  'twist / multi-segment paths, assembly-order optimality, tolerances, flex, gravity and ' +
  'press-fit mechanics are NOT tested — free is not "it assembles"';

/**
 * Fold the sweep into the assembly-check report: counts, the scope sentence and
 * the status rule (a blocked path fails the run; a skipped one only degrades a
 * pass to check). Kept here so the acceptance can assert the rule without
 * driving the whole tool.
 */
export function applyInsertionResults(
  report: {
    insertions?: InsertionResult[];
    insertionScope?: string;
    overallStatus: 'pass' | 'check' | 'fail';
    summary: { insertions?: { total: number; free: number; blockedUntil: number; blocked: number; skipped: number } };
  },
  results: InsertionResult[],
): void {
  if (results.length === 0) return;
  report.insertions = results;
  report.insertionScope = INSERTION_SCOPE;
  const count = (v: InsertionVerdict): number => results.filter((r) => r.verdict === v).length;
  report.summary.insertions = {
    total: results.length,
    free: count('free'),
    blockedUntil: count('blocked-until'),
    blocked: count('blocked'),
    skipped: count('skipped'),
  };
  if (report.summary.insertions.blocked > 0) report.overallStatus = 'fail';
  else if (report.summary.insertions.skipped > 0 && report.overallStatus === 'pass') report.overallStatus = 'check';
}

interface SweepPart {
  name: string;
  path: string;
  rotate: [number, number, number];
  translate: [number, number, number];
}

const dot = (a: readonly number[], b: readonly number[]): number =>
  a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const norm = (v: readonly number[]): [number, number, number] => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return l < 1e-12 ? [0, 0, 0] : [v[0]! / l, v[1]! / l, v[2]! / l];
};
const sideOf = (v: readonly number[], axis: readonly number[]): InsertionSide =>
  dot(v, axis) >= 0 ? '+' : '-';

/**
 * Extent of a placed part along an axis: every vertex rotated and projected.
 * Exact for the mesh (a bounding box would overstate it on a rotated part).
 */
function extentAlong(mesh: { vertProperties: ArrayLike<number> }, rotate: [number, number, number], axis: readonly number[]): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < mesh.vertProperties.length; i += 3) {
    const p = rotateVec([mesh.vertProperties[i]!, mesh.vertProperties[i + 1]!, mesh.vertProperties[i + 2]!], rotate);
    const t = dot(p, axis);
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? hi - lo : 0;
}

/**
 * Evaluate every declared insertion path in one manifest.
 *
 * Returns [] when nothing is declared (the common case), so the check pays the
 * sweep only for assemblies that ask for it.
 */
export async function checkManifestInsertions(
  store: VersionStore,
  manifestPath: string,
): Promise<InsertionResult[]> {
  const manifest = await loadAssemblyManifest(manifestPath);
  const flats = flattenParts(manifest.root);
  const declarations = flats.filter((f) => (f.node.insertions ?? []).length > 0);
  if (declarations.length === 0) return [];

  // One shared view of the placed geometry. A pose part cannot be expressed in
  // the retention op's rotate+translate contract, and a part without bytes on
  // disk would silently stop blocking — both make a sweep a lie, so the whole
  // declaration is skipped rather than answered on partial geometry.
  const sweepParts: SweepPart[] = [];
  let posePart: string | null = null;
  let missingPart: string | null = null;
  for (const flat of flats) {
    const node = flat.node;
    if (node.version === undefined || node.version === '') continue;
    const path = join(store.root, 'versions', node.version, 'model.stl');
    if (flat.transform?.pose) {
      posePart ??= node.id;
      continue;
    }
    if (!existsSync(path)) {
      missingPart ??= node.id;
      continue;
    }
    sweepParts.push({
      name: node.id,
      path,
      rotate: (flat.transform?.rotate ?? [0, 0, 0]) as [number, number, number],
      translate: (flat.transform?.translate ?? [0, 0, 0]) as [number, number, number],
    });
  }

  const results: InsertionResult[] = [];
  for (const flat of declarations) {
    const node = flat.node;
    for (const decl of node.insertions ?? []) {
      const base: InsertionResult = {
        part: node.id,
        version: node.version ?? null,
        along: decl.along,
        ...(decl.from ? { from: decl.from } : {}),
        axisWorld: [0, 0, 0],
        travelMm: decl.travelMm,
        verdict: 'skipped',
        entrySides: [],
        ...(decl.note ? { note: decl.note } : {}),
      };
      const skip = (reason: string): InsertionResult => ({ ...base, verdict: 'skipped', reason });
      if (posePart) {
        results.push(skip(`part "${posePart}" uses transform.pose; v1 sweeps only translate/rotate placement`));
        continue;
      }
      if (missingPart) {
        results.push(skip(`part "${missingPart}" has no model.stl on disk — the sweep would miss a blocker`));
        continue;
      }
      if (node.version === undefined || node.version === '') {
        results.push(skip('the part has no version (BOM-only), so there is no mesh to slide'));
        continue;
      }
      const holes = await resolveAxis(store, node, decl.along);
      if ('error' in holes) {
        results.push(skip(holes.error));
        continue;
      }
      const axis = norm(rotateVec(holes.dir, flat.transform?.rotate as [number, number, number] | undefined));
      base.axisWorld = axis;

      // The declared travel must reach past the part's own length along the
      // axis. A short travel is a false "free": the part never leaves the hole.
      const moving = sweepParts.find((p) => p.name === node.id);
      if (!moving) {
        results.push(skip('the part itself has no sweepable mesh'));
        continue;
      }
      const mesh = parseBinaryStl(await readFile(moving.path));
      const extent = extentAlong(mesh, moving.rotate, axis);
      // Millimetre precision: a vertex float can make 12.5+0.5 come out as
      // 13.000000000000002 and reject a declaration that says exactly 13.
      const minTravel = Math.round((extent + 0.5) * 1000) / 1000;
      if (decl.travelMm < minTravel) {
        results.push(skip(
          `travelMm ${decl.travelMm} is shorter than this part's extent along the axis ` +
          `(${extent.toFixed(2)}mm); declare at least ${minTravel.toFixed(2)} or the answer is a false free`,
        ));
        continue;
      }

      type SweepReport = {
        parts: { name: string; freeDirections?: number[][]; blocked?: { direction: number[]; atMm: number; by?: string | null }[] }[];
        sequence?: { step: number; name: string; direction: number[]; removedBefore?: string[] }[];
      };
      const sweep = async (parts: SweepPart[]): Promise<SweepReport> => {
        const worker = await ensurePythonWorker();
        return await worker.request('retention', {
          parts,
          ground: [],
          acceptedFree: [],
          travelMm: decl.travelMm,
          stepMm: 0.5,
          // The op always tries the six world axes; these add the declared axis
          // when it is not axis-aligned. Both signs: the entry side is unknown.
          directions: [axis, [-axis[0], -axis[1], -axis[2]]],
          includePartAxes: false,
        }) as SweepReport;
      };
      let report: SweepReport;
      try {
        report = await sweep(sweepParts);
      } catch (error) {
        results.push(skip(`the sweep failed: ${(error as Error).message}`));
        continue;
      }

      const row = report.parts.find((p) => p.name === node.id);
      if (!row) {
        results.push(skip('the sweep returned no row for this part'));
        continue;
      }

      const wanted: InsertionSide[] = decl.from ? [decl.from] : ['+', '-'];
      const clearAlong = (dirs: number[][] | undefined): InsertionSide[] => {
        const sides: InsertionSide[] = [];
        for (const dir of dirs ?? []) {
          if (Math.abs(dot(dir, axis)) <= 0.999) continue;
          const side = sideOf(dir, axis);
          if (wanted.includes(side) && !sides.includes(side)) sides.push(side);
        }
        return sides;
      };
      const clear = clearAlong(row.freeDirections);
      if (clear.length > 0) {
        results.push({ ...base, verdict: 'free', entrySides: clear });
        continue;
      }

      // Not clear at the pose. Is there an order in which this axis IS clear?
      // The sequence's recorded direction is only "the first free axis", so a
      // mismatch proves nothing (with nothing left, +X is recorded first). Re-test
      // the declared axis with the parts that are still present at that step; a
      // part alone is trivially clear.
      const stepEntry = (report.sequence ?? []).find((s) => s.name === node.id);
      if (stepEntry) {
        const removed = new Set(stepEntry.removedBefore ?? []);
        const reduced = sweepParts.filter((p) => !removed.has(p.name));
        let clearAtStep = Math.abs(dot(stepEntry.direction, axis)) > 0.999
          && (!decl.from || sideOf(stepEntry.direction, axis) === decl.from);
        if (!clearAtStep) {
          if (reduced.length < 2) clearAtStep = true;
          else {
            try {
              const again = await sweep(reduced);
              clearAtStep = clearAlong(again.parts.find((p) => p.name === node.id)?.freeDirections).length > 0;
            } catch {
              clearAtStep = false;
            }
          }
        }
        if (clearAtStep) {
          results.push({
            ...base,
            verdict: 'blocked-until',
            entrySides: [],
            order: { step: stepEntry.step, removedBefore: stepEntry.removedBefore ?? [] },
          });
          continue;
        }
      }

      // A real block: report the closest obstruction on EACH declared side. The
      // first one is not enough — a blind floor sits 0.5mm away while the actual
      // design mistake (a bracket over the hole) is 1.5mm out; a human needs both.
      const closest = new Map<InsertionSide, { side: InsertionSide; by: string | null; atMm: number }>();
      for (const b of row.blocked ?? []) {
        if (Math.abs(dot(b.direction, axis)) <= 0.999) continue;
        const side = sideOf(b.direction, axis);
        if (!wanted.includes(side)) continue;
        const seen = closest.get(side);
        if (!seen || b.atMm < seen.atMm) closest.set(side, { side, by: b.by ?? null, atMm: b.atMm });
      }
      const blocking = [...closest.values()].sort((a, b) => (a.side < b.side ? -1 : 1));
      results.push({
        ...base,
        verdict: 'blocked',
        entrySides: [],
        ...(blocking.length > 0 ? { blocking } : {}),
        reason: blocking.length > 0
          ? blocking.map((b) => `${b.side} blocked ${b.atMm.toFixed(2)}mm from the pose` +
            (b.by ? ` by "${b.by}"` : '')).join('; ')
          : 'blocked along the declared axis',
      });
    }
  }
  return results;
}

/**
 * Resolve `along` to a unit direction in the part's own frame. Only `axis` and
 * `cylinder` datums have a direction; a plane/point is a declaration error the
 * check can see, not a silent skip-worthy unknown.
 */
async function resolveAxis(
  store: VersionStore,
  node: ManifestNode,
  along: string,
): Promise<{ dir: [number, number, number] } | { error: string }> {
  const name = along.trim();
  const raw = await readVersionDatums(store, node.version ?? '');
  const hit = raw.axes.find((d) => d.name === name) ?? raw.cylinders.find((d) => d.name === name);
  if (hit) {
    const dir = norm(hit.dir as unknown as number[]);
    if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0) {
      return { error: `datum "${name}" has a zero-length direction` };
    }
    return { dir };
  }
  const other = [
    ...raw.planes.filter((d) => d.name === name).map(() => 'plane'),
    ...raw.points.filter((d) => d.name === name).map(() => 'point'),
  ][0];
  if (other) {
    return { error: `datum "${name}" is a ${other}, not an axis/cylinder — an insertion path needs a direction` };
  }
  return {
    error: `datum "${name}" not found in version ${node.version ?? '?'} (datums.json) — ` +
      'declare a datum name from THIS part',
  };
}

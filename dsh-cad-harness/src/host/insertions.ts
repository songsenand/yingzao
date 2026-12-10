// Declared insertion paths (2026-12-10). See docs/dev/INSERT-PATH-SPEC.md.
//
// The contract declares, per part, ONE straight insertion along a datum of that
// part. The geometry is the retention sweep's mirror: sliding a part out along
// +d and sliding it in from +d are the same set of positions, so the worker's
// `retention` op answers it with no new solver. What this module adds is the
// contract-facing half: resolve the datum to a world axis, refuse a travel shorter
// than the distance at which the part leaves the assembly envelope (`clearedAt`),
// and turn the sweep into one of four outcomes (three verdicts plus skipped) —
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
import { join } from 'node:path';

import { flattenParts, loadAssemblyManifest, type ManifestNode } from './manifest.ts';
import { rotateVec } from './assembly-check.ts';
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
  /** For free: the first distance at which the part's box leaves every other part. */
  clearedAt?: number;
  /** Declared seat interference and what was measured (press/thermal). */
  fit?: {
    kind: 'press' | 'thermal';
    bandMm: number;
    maxVolumeMm3: number;
    measuredMaxVolumeMm3: number;
    atMm: number | null;
  };
  /** A declared seat whose measured volume exceeds the declared cap: a warning,
   *  never a pass (it does not turn the run red, but it must be seen). */
  warning?: string;
  /** For blocked-until: the removal step that makes this axis clear. */
  order?: { step: number; removedBefore: string[] };
  /** Why it was skipped / what stopped it, in one sentence. */
  reason?: string;
  note?: string;
}

/** Measurement tolerance for "contact, not interference", mm3. This is noise
 *  (tessellation/contact), not a product threshold; press/thermal volumes are
 *  USER-DECLARED per insertion. */
export const CONTACT_EPS_MM3 = 0.5;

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
    summary: { insertions?: { total: number; free: number; blockedUntil: number; blocked: number; skipped: number; warnings: number } };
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
    warnings: results.filter((r) => r.warning).length,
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

      type SweepReport = {
        parts: {
          name: string;
          freeDirections?: number[][];
          cleared?: { direction: number[]; atMm: number }[];
          interference?: { direction: number[]; maxVolumeMm3: number; atMm: number | null }[];
          blocked?: { direction: number[]; atMm: number; by?: string | null }[];
        }[];
        sequence?: { step: number; name: string; direction: number[]; removedBefore?: string[] }[];
      };
      const sweep = async (parts: SweepPart[], toOutside: boolean): Promise<SweepReport> => {
        const worker = await ensurePythonWorker();
        return await worker.request('retention', {
          parts,
          ground: [],
          acceptedFree: [],
          travelMm: decl.travelMm,
          stepMm: 0.5,
          // margin 0 (decided 2026-12-10): "cleared" is geometric separation,
          // not a process gap. A process gap is a separate declaration.
          marginMm: 0,
          bandMm: decl.pressFit?.bandMm ?? 0,
          // Contact noise (a sliver of overlap) is not an obstruction; a real
          // seat is >> this and is judged by the declared volume.
          contactEpsMm3: CONTACT_EPS_MM3,
          toOutside,
          // The op always tries the six world axes; these add the declared axis
          // when it is not axis-aligned. Both signs: the entry side is unknown.
          directions: [axis, [-axis[0], -axis[1], -axis[2]]],
          includePartAxes: false,
        }) as SweepReport;
      };
      let report: SweepReport;
      try {
        // Sweep to OUTSIDE, not to the declared travel: a declaration that stops
        // short can hide a blocker (the welded-canopy fixture read `free` at
        // travel 10.5 and `blocked @18.5` at 33 — same geometry).
        report = await sweep(sweepParts, true);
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
      const onAxis = (dir: number[]): boolean => Math.abs(dot(dir, axis)) > 0.999;
      const clearedSides = new Map<InsertionSide, number>();
      for (const c of row.cleared ?? []) {
        if (!onAxis(c.direction)) continue;
        const side = sideOf(c.direction, axis);
        if (!wanted.includes(side)) continue;
        clearedSides.set(side, Math.min(clearedSides.get(side) ?? Infinity, c.atMm));
      }
      const fitFor = (side: InsertionSide): { volume: number; atMm: number | null } => {
        let volume = 0;
        let atMm: number | null = null;
        for (const entry of row.interference ?? []) {
          if (!onAxis(entry.direction) || sideOf(entry.direction, axis) !== side) continue;
          if (entry.maxVolumeMm3 > volume) {
            volume = entry.maxVolumeMm3;
            atMm = entry.atMm;
          }
        }
        return { volume, atMm };
      };
      const usable = [...clearedSides.entries()]
        .filter(([, at]) => at <= decl.travelMm + 1e-9)
        .map(([side]) => side);
      if (usable.length > 0) {
        // A side that clears can still have interference on the seat inside the
        // declared band. Clean > declared-within-cap > declared-over-cap >
        // undeclared (blocked). The last class is never a pass: an undeclared
        // press fit is an unverified claim, not a tolerated one.
        const rank = (side: InsertionSide): number => {
          const f = fitFor(side).volume;
          if (f <= CONTACT_EPS_MM3) return 0;
          if (!decl.pressFit) return 3;
          return f <= decl.pressFit.maxVolumeMm3 ? 1 : 2;
        };
        const chosen = usable.sort((a, b) => rank(a) - rank(b) || clearedSides.get(a)! - clearedSides.get(b)!)[0]!;
        const fit = fitFor(chosen);
        const clearedAt = clearedSides.get(chosen)!;
        if (rank(chosen) === 3) {
          results.push({
            ...base,
            verdict: 'blocked',
            entrySides: [],
            reason: `undeclared interference ${fit.volume.toFixed(2)}mm3 on the seat ` +
              `(within ${decl.pressFit ? decl.pressFit.bandMm : 0}mm of the pose) — declare pressFit ` +
              'with bandMm/maxVolumeMm3, or change the fit',
          });
          continue;
        }
        const warning = rank(chosen) === 2 && decl.pressFit
          ? `pressFit declared ${decl.pressFit.maxVolumeMm3}mm3, measured ${fit.volume.toFixed(2)}mm3 ` +
            `(warning, not a pass)`
          : undefined;
        results.push({
          ...base,
          verdict: 'free',
          entrySides: [chosen],
          clearedAt,
          ...(fit.volume > 0 && decl.pressFit
            ? { fit: {
                kind: decl.pressFit.kind,
                bandMm: decl.pressFit.bandMm,
                maxVolumeMm3: decl.pressFit.maxVolumeMm3,
                measuredMaxVolumeMm3: fit.volume,
                atMm: fit.atMm,
              } }
          : {}),
          ...(warning ? { warning } : {}),
        });
        continue;
      }
      if (clearedSides.size > 0) {
        const best = Math.min(...clearedSides.values());
        results.push(skip(
          `travelMm ${decl.travelMm} is shorter than the clear distance ${best.toFixed(2)}mm; ` +
          `declare at least ${best.toFixed(2)} or the part is still inside the assembly`,
        ));
        continue;
      }

      // Not clear at the pose. Is there an order in which this axis IS clear?
      // The sequence's recorded direction is only "the first free axis", so a
      // mismatch proves nothing; re-test the declared axis with the parts that
      // are still present at that step (a part alone is trivially clear).
      const stepEntry = (report.sequence ?? []).find((s) => s.name === node.id);
      if (stepEntry) {
        const removed = new Set(stepEntry.removedBefore ?? []);
        const reduced = sweepParts.filter((p) => !removed.has(p.name));
        let clearsAtStep = false;
        if (reduced.length < 2) clearsAtStep = true;
        else {
          try {
            const again = await sweep(reduced, true);
            const row2 = again.parts.find((p) => p.name === node.id);
            clearsAtStep = (row2?.cleared ?? []).some((c) =>
              onAxis(c.direction) && wanted.includes(sideOf(c.direction, axis)));
          } catch {
            clearsAtStep = false;
          }
        }
        if (clearsAtStep) {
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
        if (!onAxis(b.direction)) continue;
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
        reason: (blocking.length > 0
          ? blocking.map((b) => `${b.side} blocked ${b.atMm.toFixed(2)}mm from the pose` +
            (b.by ? ` by "${b.by}"` : '')).join('; ')
          : 'blocked along the declared axis') +
          (decl.pressFit ? '' : '; if this seat is an intentional press/thermal fit, declare pressFit'),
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

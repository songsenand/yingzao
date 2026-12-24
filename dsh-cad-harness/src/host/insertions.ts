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
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  flattenParts,
  loadAssemblyManifest,
  type FlatPart,
  type AssemblyManifest,
  type ManifestInsertion,
  type ManifestInterface,
  type ManifestNode,
} from './manifest.ts';
import { applyAffine, partWorldAffine, rotateVec, type Affine } from './assembly-check.ts';
import { assemblyUnits, collectGroups, groupMemberIds, groupUnion, unitLeafIds, unitUnion } from './groups.ts';
import { ensurePythonWorker, workerScratchDir } from './python-worker.ts';
import { isWatertight, meshVolume, parseBinaryStl, writeBinaryStl, boundingBox } from './mesh.ts';
import { validateAssembly } from './assembly.ts';
import { readVersionDatums, type VersionStore } from './version.ts';

export type InsertionVerdict = 'free' | 'blocked-until' | 'blocked' | 'skipped';
export type InsertionSide = '+' | '-';

export interface InsertionResult {
  /** Manifest node id of the part that travels. */
  part: string;
  /** Assembly node id of the level whose direct child this path belongs to
   *  (the manifest root id for top-level paths). Legacy reports omit it. */
  levelId?: string;
  version: string | null;
  /** The declared datum name (absent when the path uses a world axis). */
  along?: string;
  /** The declared world axis (absent when the path uses a part-local datum). */
  axis?: [number, number, number];
  /** Who asserted the path; absent in the declaration reads as `assumed`. */
  by: 'user' | 'agent' | 'assumed';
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
  /** Configuration moves applied before the sweep (validated poses). */
  openedBy?: { joint: string; part: string; angleDeg: number; axisPoint?: [number, number, number]; axisDir?: [number, number, number] }[];
  /** True when the path is only clear WITH the pose (the unposed sweep did not
   *  clear): the assembly/explosion order must include the pose first. */
  needsPose?: boolean;
  /** Bayonet path: the part twists about this axis, then pulls straight. */
  twist?: { angleDeg: number; axisPoint: [number, number, number]; axisDir: [number, number, number] };
  /** Pre-travel along the same axis (negative = push in) before the twist/pull. */
  unseatMm?: number;
  /** Two-phase path: the pre-move that was applied before the main sweep. */
  retract?: { along?: string; axis: [number, number, number]; distanceMm: number };
  /** Declared elastic snap: the measured peak transient interference. */
  snap?: { maxVolumeMm3: number; measuredMaxVolumeMm3: number; by: 'user' | 'assumed' };
  /** For blocked-until: the removal step that makes this axis clear. */
  order?: { step: number; removedBefore: string[]; minimized?: boolean; checks?: number };
  /** Why it was skipped / what stopped it, in one sentence. */
  reason?: string;
  note?: string;
}

/**
 * Per-PART accounting, not per declaration. This is the "is every part
 * accounted for?" answer: declared paths, explicit waivers, automatic
 * printed-in-place waivers, and the parts nobody accounted for. `missing` is
 * what turns the check red under the default (`required`) policy.
 */
export interface InsertionCoverage {
  /** Leaf part nodes in the manifest. */
  parts: number;
  /** Parts with at least one insertion declaration. */
  declared: number;
  /** Parts covered by a waiver or by printInPlace (not an assembly step). */
  waived: number;
  /** Parts covered by `attachedTo`: they travel with their root host. */
  grouped: number;
  groupedParts: string[];
  groups: { host: string; members: string[] }[];
  /** Root-level subassembly units (assembly nodes with insertions). */
  units: number;
  unitHosts: string[];
  /** Leaf parts covered by a subassembly unit (they travel with it). */
  unitParts: string[];
  /** Parts with neither a path nor a valid waiver. */
  missing: number;
  missingParts: string[];
  missingDetails: { part: string; reason: string }[];
  waivedParts: { part: string; kind: 'no-geometry' | 'printed-in-place' | 'subassembly' | 'no-solid'; reason?: string }[];
  /** Printed-in-place parts: covered by the contract, never a user waiver. */
  notAnAssemblyStep: string[];
}

export interface AssemblySequenceStep {
  /** 1-based installation step. */
  step: number;
  /** Manifest node id of the part or subassembly unit installed at this step. */
  part: string;
}

export interface AssemblySequenceReport {
  /** declared = the manifest's assemblySequence passed validation; check = derived from the removal sequence. */
  source: 'declared' | 'check';
  /** Installation order (first installed first). */
  steps: AssemblySequenceStep[];
  /** Why a declared order was rejected; non-empty fails the check. */
  issues?: string[];
}

/** One assembly level in the manifest tree (root or a nested assembly unit). */
export interface AssemblyLevelReport {
  /** Node id of this level: the manifest root or a subassembly node id. */
  id: string;
  /** Parent assembly node id; absent for the root level. */
  parent?: string;
  /** Direct child node ids at this level (parts and subassembly nodes). */
  children: string[];
  /** Installation order for the direct children of this level. */
  assemblySequence?: AssemblySequenceReport;
}

export interface InsertionCheck {
  results: InsertionResult[];
  coverage: InsertionCoverage;
  assemblySequence?: AssemblySequenceReport;
  /** Levels at or below this check's root (root first, then DFS). */
  assemblyLevels?: AssemblyLevelReport[];
}

/**
 * Resolve the assembly order for one level:
 * - an explicit `assemblySequence` is accepted only when it lists every
 *   installable step (free / blocked-until) exactly once and every blocked-until
 *   witness is installed before all parts that must be removed before it
 *   (assembly is the reverse of removal);
 * - otherwise (absent or rejected) the order is the validated removal sequence
 *   reversed, filtered to installable steps. A rejected declaration keeps its
 *   issues so the check fails and the UI can say why.
 */
export function buildAssemblySequence(
  declared: unknown,
  results: readonly InsertionResult[],
  removalSequence: readonly { step: number; name: string }[] = [],
): AssemblySequenceReport {
  const installable = results.filter((r) => r.verdict === 'free' || r.verdict === 'blocked-until');
  const stepIds: string[] = [];
  for (const r of installable) if (!stepIds.includes(r.part)) stepIds.push(r.part);
  const stepSet = new Set(stepIds);
  const derived = (): AssemblySequenceReport => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (let i = removalSequence.length - 1; i >= 0; i--) {
      const name = removalSequence[i]!.name;
      if (stepSet.has(name) && !seen.has(name)) { seen.add(name); ordered.push(name); }
    }
    for (const id of stepIds) if (!seen.has(id)) { seen.add(id); ordered.push(id); }
    return { source: 'check', steps: ordered.map((part, index) => ({ step: index + 1, part })) };
  };
  if (declared === undefined) return derived();
  const issues: string[] = [];
  if (!Array.isArray(declared)) {
    issues.push('assemblySequence must be an array of node ids');
  } else {
    const seen = new Set<string>();
    declared.forEach((id: unknown, i: number) => {
      if (typeof id !== 'string' || !id) {
        issues.push(`assemblySequence[${i}] is not a node id`);
        return;
      }
      if (seen.has(id)) {
        issues.push(`assemblySequence lists "${id}" more than once`);
        return;
      }
      seen.add(id);
      if (!stepSet.has(id)) {
        issues.push(`assemblySequence lists "${id}", which is not an installable step in this check (blocked, skipped, waived, grouped, printed-in-place, or unknown)`);
      }
    });
    for (const id of stepIds) if (!seen.has(id)) issues.push(`assemblySequence omits installation step "${id}"`);
    if (issues.length === 0) {
      const pos = new Map<string, number>();
      (declared as string[]).forEach((id, i) => pos.set(id, i));
      for (const r of installable) {
        if (r.verdict !== 'blocked-until') continue;
        for (const before of r.order?.removedBefore ?? []) {
          if (!pos.has(before)) continue;
          if (pos.get(r.part)! >= pos.get(before)!) {
            issues.push(`assemblySequence installs "${r.part}" after "${before}", but the removal check requires "${before}" to be removed before "${r.part}" (assembly must install "${r.part}" first)`);
          }
        }
      }
    }
  }
  if (issues.length === 0) {
    return { source: 'declared', steps: (declared as string[]).map((part, i) => ({ step: i + 1, part })) };
  }
  return { ...derived(), issues };
}

/** Measurement tolerance for "contact, not interference", mm3. This is noise
 *  (tessellation/contact), not a product threshold; press/thermal volumes are
 *  USER-DECLARED per insertion. */
export const CONTACT_EPS_MM3 = 0.5;

/** The promise, repeated on every report so nobody reads `free` as "it assembles". */
export const INSERTION_SCOPE =
  'every part needs a path or a human-signed waiver (a missing path fails a required policy); ' +
  'one declared segment (straight, twist-then-pull, unseat+twist, or retract-then-pull) per declaration; ' +
  'distances are sampled at 0.5mm steps (the true contact/clear is within one step; plan_paths ' +
  'returns contactAt/clearAt); the removal order uses the DECLARED paths (not an optimal one); ' +
  'tolerances, flex, gravity and press/snap strain are NOT tested — free is NECESSARY ONLY, ' +
  'never "it assembles"';

/**
 * Fold the sweep into the assembly-check report: counts, the scope sentence and
 * the status rule (a blocked path fails the run; a skipped one only degrades a
 * pass to check). Kept here so the acceptance can assert the rule without
 * driving the whole tool.
 */
export function applyInsertionResults(
  report: {
    insertions?: InsertionResult[];
    insertionCoverage?: InsertionCoverage;
    assemblySequence?: AssemblySequenceReport;
    assemblyLevels?: AssemblyLevelReport[];
    insertionScope?: string;
    overallStatus: 'pass' | 'check' | 'fail';
    summary: {
      insertions?: {
        total: number; free: number; blockedUntil: number; blocked: number; skipped: number; warnings: number;
        parts?: number; declared?: number; waived?: number; grouped?: number; units?: number; missing?: number;
      };
    };
  },
  results: InsertionResult[],
  coverage?: InsertionCoverage,
  assemblySequence?: AssemblySequenceReport,
  assemblyLevels?: AssemblyLevelReport[],
): void {
  // Without coverage this is the geometry-only helper the older tests call; with
  // coverage it is the contract gate (a part nobody accounted for is not a pass).
  if (results.length === 0 && coverage === undefined) return;
  if (results.length > 0) report.insertions = results;
  if (coverage) report.insertionCoverage = coverage;
  if (assemblyLevels) report.assemblyLevels = assemblyLevels;
  report.insertionScope = INSERTION_SCOPE;
  const count = (v: InsertionVerdict): number => results.filter((r) => r.verdict === v).length;
  report.summary.insertions = {
    total: results.length,
    free: count('free'),
    blockedUntil: count('blocked-until'),
    blocked: count('blocked'),
    skipped: count('skipped'),
    warnings: results.filter((r) => r.warning).length,
    ...(coverage
      ? {
          parts: coverage.parts,
          declared: coverage.declared,
          waived: coverage.waived,
          grouped: coverage.grouped,
          units: coverage.units,
          missing: coverage.missing,
        }
      : {}),
  };
  if (assemblySequence) {
    report.assemblySequence = assemblySequence;
    if ((assemblySequence.issues?.length ?? 0) > 0) report.overallStatus = 'fail';
  }
  if (report.summary.insertions.blocked > 0) report.overallStatus = 'fail';
  else if ((coverage?.missing ?? 0) > 0) report.overallStatus = 'fail';
  else if ((report.summary.insertions.skipped > 0 || (coverage?.waived ?? 0) > 0) && report.overallStatus === 'pass') {
    // A skipped declaration was never evaluated; a waiver is a decision, not a
    // pass. Neither turns the run red, but neither may read as "verified".
    report.overallStatus = 'check';
  }
}

interface SweepPart {
  name: string;
  path: string;
  rotate: [number, number, number];
  translate: [number, number, number];
}

interface SweepReport {
  parts: {
    name: string;
    freeDirections?: number[][];
    cleared?: { direction: number[]; atMm: number }[];
    interference?: { direction: number[]; maxVolumeMm3: number; atMm: number | null }[];
    snapPeaks?: { direction: number[]; maxVolumeMm3: number }[];
    blocked?: { direction: number[]; atMm: number; by?: string | null }[];
  }[];
  sequence?: { step: number; name: string; direction: number[]; removedBefore?: string[] }[];
}

// A check calls the worker many times for the same scene (once per declaration,
// once per "what if these parts are removed" sub-sweep). The answers are pure
// functions of the request, so keep a bounded process-level cache. Re-running a
// check after only a README/claim edit is then free, and a check interrupted by
// the tool timeout can reuse whatever already completed. The key includes every
// input that changes an answer (the scene files/transforms, the declared paths,
// the band/snap values and the requested directions).
const sweepCache = new Map<string, SweepReport>();
const SWEEP_CACHE_LIMIT = 32;

const dot = (a: readonly number[], b: readonly number[]): number =>
  a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const norm = (v: readonly number[]): [number, number, number] => {
  // NaN/Infinity must not leak into a report: JSON serializes them as null and
  // the tool-output guard then rejects the whole value. A non-finite input is
  // returned as the zero vector, which the callers already report as a readable
  // "zero-length direction" instead of a schema violation.
  if (![0, 1, 2].every((i) => Number.isFinite(v[i]))) return [0, 0, 0];
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return Number.isFinite(l) && l >= 1e-12 ? [v[0]! / l, v[1]! / l, v[2]! / l] : [0, 0, 0];
};
const finite3 = (v: readonly number[]): boolean =>
  v.length >= 3 && [0, 1, 2].every((i) => Number.isFinite(v[i]));

/** Last line of defence for the report boundary: a non-finite vector must never
 *  reach JSON (it serializes as null and the output guard rejects the whole
 *  report). A path whose geometry is not finite is not evidence — mark it skipped
 *  with the reason instead of shipping a `null` axis. */
function sanitizeInsertionResult(result: InsertionResult): InsertionResult {
  const axisBad = !finite3(result.axisWorld);
  const removal = (result as { removalDirection?: unknown }).removalDirection;
  const removalBad = Array.isArray(removal) && !removal.every(Number.isFinite);
  const clearedBad = typeof result.clearedAt === 'number' && !Number.isFinite(result.clearedAt);
  if (!axisBad && !removalBad && !clearedBad) return result;
  const bad = [
    ...(axisBad ? ['axisWorld'] : []),
    ...(removalBad ? ['removalDirection'] : []),
    ...(clearedBad ? ['clearedAt'] : []),
  ];
  const out = {
    ...result,
    verdict: 'skipped' as const,
    reason: `non-finite geometry in ${bad.join('/')} — the path cannot be trusted (${result.reason ?? 'no detail'})`,
    axisWorld: [0, 0, 0] as [number, number, number],
    ...(removalBad ? { removalDirection: [0, 0, 0] as [number, number, number] } : {}),
  };
  if (clearedBad) delete (out as { clearedAt?: number }).clearedAt;
  return out;
}
const sideOf = (v: readonly number[], axis: readonly number[]): InsertionSide =>
  dot(v, axis) >= 0 ? '+' : '-';

/**
 * Why a declared waiver is NOT valid for this part, or null when it is. The
 * preconditions are what keep "waiver" from becoming "the agent did not find a
 * path": a part with geometry cannot be excused by `no-geometry`, and a
 * non-printable part cannot claim `printed-in-place`.
 */
async function waiverProblem(
  flat: { node: ManifestNode; path: string[] },
  store: VersionStore,
  printed: ReadonlySet<string>,
): Promise<string | null> {
  const waiver = flat.node.insertionWaived;
  if (!waiver) return 'no insertionWaived declaration';
  if (waiver.by !== 'user') return 'insertionWaived.by must be "user"';
  if (typeof waiver.reason !== 'string' || !waiver.reason.trim()) return 'insertionWaived.reason is empty';
  switch (waiver.kind) {
    case 'no-geometry':
      if (flat.node.version && existsSync(join(store.root, 'versions', flat.node.version, 'model.stl'))) {
        return 'no-geometry waiver, but this part HAS a version and a model.stl — declare a path instead';
      }
      return null;
    case 'printed-in-place':
      return printed.has(flat.node.id)
        ? null
        : 'printed-in-place waiver, but this part is not in root.printInPlace';
    case 'subassembly':
      return flat.path.length > 2
        ? null
        : 'subassembly waiver, but this part is a direct child of the root assembly';
    case 'no-solid': {
      const model = flat.node.version ? join(store.root, 'versions', flat.node.version, 'model.stl') : '';
      if (!model || !existsSync(model)) {
        return 'no-solid waiver, but this part has no model.stl — use no-geometry';
      }
      try {
        const mesh = parseBinaryStl(await readFile(model));
        if (isWatertight(mesh).watertight && Math.abs(meshVolume(mesh)) > 1e-6) {
          return 'no-solid waiver, but this mesh is a watertight solid — declare a path instead';
        }
        return null;
      } catch {
        // Unparseable bytes are exactly the case no-solid exists for.
        return null;
      }
    }
    default:
      return `unknown insertionWaived.kind "${String((waiver as { kind?: unknown }).kind)}"`;
  }
}

/** Per-PART accounting. Missing is the only thing that can fail the run. */
async function computeInsertionCoverage(
  store: VersionStore,
  manifest: { root: ManifestNode; printInPlace?: { a: string; b: string }[] },
  flats: FlatPart[],
): Promise<InsertionCoverage> {
  const printed = new Set((manifest.printInPlace ?? []).flatMap((p) => [p.a, p.b]));
  const groups = collectGroups(flats);
  const groupedParts = [...groups.values()].flatMap((g) => g.members.map((m) => m.node.id));
  const groupedSet = new Set(groupedParts);
  const units = assemblyUnits(manifest.root);
  const unitParts = units.flatMap((u) => unitLeafIds(u));
  const unitSet = new Set(unitParts);
  const groupSummary = [...groups.values()].map((g) => ({ host: g.host.node.id, members: g.members.map((m) => m.node.id) }));
  const missingParts: string[] = [];
  const missingDetails: { part: string; reason: string }[] = [];
  const waivedParts: InsertionCoverage['waivedParts'] = [];
  const notAnAssemblyStep: string[] = [];
  let declared = 0;
  let waived = 0;
  for (const flat of flats) {
    const node = flat.node;
    if (groupedSet.has(node.id) || unitSet.has(node.id)) continue;
    if ((node.insertions ?? []).length > 0) {
      declared++;
      continue;
    }
    if (node.insertionWaived) {
      const problem = await waiverProblem(flat, store, printed);
      if (problem) {
        missingParts.push(node.id);
        missingDetails.push({ part: node.id, reason: problem });
      } else {
        waived++;
        waivedParts.push({ part: node.id, kind: node.insertionWaived.kind, reason: node.insertionWaived.reason });
      }
      continue;
    }
    if (printed.has(node.id)) {
      waived++;
      waivedParts.push({ part: node.id, kind: 'printed-in-place', reason: 'declared in root.printInPlace' });
      notAnAssemblyStep.push(node.id);
      continue;
    }
    missingParts.push(node.id);
    missingDetails.push({ part: node.id, reason: 'no insertions and no insertionWaived' });
  }
  for (const unit of units) {
    if ((unit.insertions ?? []).length === 0) {
      missingParts.push(unit.id);
      missingDetails.push({ part: unit.id, reason: 'root-level subassembly unit has no insertions path' });
    }
  }

  return {
    parts: flats.length,
    declared,
    waived,
    grouped: groupedParts.length,
    groupedParts,
    groups: groupSummary,
    units: units.length,
    unitHosts: units.map((u) => u.id),
    unitParts,
    missing: missingParts.length,
    missingParts,
    missingDetails,
    waivedParts,
    notAnAssemblyStep,
  };
}

/**
 * Evaluate every declared insertion path in one manifest.
 *
 * Returns [] when nothing is declared (the common case), so the check pays the
 * sweep only for assemblies that ask for it.
 */
async function checkOneLevel(
  store: VersionStore,
  manifestPath: string,
): Promise<InsertionCheck> {
  const manifest = await loadAssemblyManifest(manifestPath);
  const flats = flattenParts(manifest.root);
  const coverage = await computeInsertionCoverage(store, manifest, flats);
  const units = assemblyUnits(manifest.root);
  const unitLeaves = new Set(units.flatMap((u) => unitLeafIds(u)));
  // Only DIRECT children of this level are moving bodies here. A leaf inside a
  // unit is checked by that unit's own synthetic level (recursion below).
  const declarations = flats.filter((f) => !unitLeaves.has(f.node.id) && (f.node.insertions ?? []).length > 0);
  const targets: FlatPart[] = [
    ...declarations,
    ...units.filter((u) => (u.insertions ?? []).length > 0).map((u) => ({ id: u.id, node: u, path: [u.id], transform: undefined })),
  ];
  // Printed-in-place parts are never removal steps: keeping them present is the
  // point (a part blocked only by a printed pair is blocked, not blocked-until).
  const nonRemovable = [...new Set((manifest.printInPlace ?? []).flatMap((p) => [p.a, p.b]))];
  const interfaces = collectInterfaces(manifest.root);
  const poseCache = new Map<string, { bytes: Uint8Array; aabb: { min: [number, number, number]; max: [number, number, number] } }>();
  // The worker's removal sequence (all movable bodies, one pass per step) is
  // the geometry-validated order; the assembly order is its reverse.
  let removalSequence: { step: number; name: string; direction: number[]; removedBefore?: string[] }[] = [];

  // Nothing declared: the coverage rows are the answer, and no sweep is needed.
  if (targets.length === 0) {
    return {
      results: [],
      coverage,
      assemblySequence: buildAssemblySequence(manifest.root.assemblySequence, [], removalSequence),
    };
  }

  // A lone part has nothing to collide with, so a worker call would be rejected
  // ("retention needs at least two parts"). Answer it here: the path is clear by
  // definition, which is exactly why a single-part assembly must still declare one.
  if (flats.length === 1) {
    const results = await singlePartInsertions(store, flats[0]!);
    return {
      results,
      coverage,
      assemblySequence: buildAssemblySequence(manifest.root.assemblySequence, results, removalSequence),
    };
  }

  // One shared view of the placed geometry. A posed part is baked into world
  // coordinates (the worker contract is rotate+translate only); a part without
  // bytes on disk would silently stop blocking, so that declaration is skipped
  // rather than answered on partial geometry.
  const sweepParts: SweepPart[] = [];
  const poseAffines = new Map<string, Affine>();
  const groups = collectGroups(flats);
  const memberIds = groupMemberIds(groups);
  let missingPart: string | null = null;
  let poseProblem: string | null = null;
  let groupProblem: string | null = null;
  let unitProblem: string | null = null;
  for (const unit of units) {
    const u = await unitUnion(store, unit);
    if ('error' in u) {
      unitProblem ??= u.error;
      continue;
    }
    sweepParts.push({ name: unit.id, path: u.path, rotate: [0, 0, 0], translate: [0, 0, 0] });
  }
  for (const flat of flats) {
    const node = flat.node;
    if (unitLeaves.has(node.id)) continue;
    if (memberIds.has(node.id)) continue;
    if (groups.has(node.id)) {
      // The host's path is the group's path; the union is what travels. A host
      // with a waiver or no declaration has nothing to sweep.
      if ((node.insertions ?? []).length === 0) continue;
      if (flat.transform?.pose) {
        const world = await partWorldAffine(store, node);
        if (world.poseError) {
          poseProblem ??= world.poseError;
          continue;
        }
        poseAffines.set(node.id, world.affine);
      }
      const union = await groupUnion(store, groups.get(node.id)!);
      if ('error' in union) {
        groupProblem ??= union.error;
        continue;
      }
      sweepParts.push({ name: node.id, path: union.path, rotate: [0, 0, 0], translate: [0, 0, 0] });
      continue;
    }
    if (node.version === undefined || node.version === '') continue;
    const path = join(store.root, 'versions', node.version, 'model.stl');
    // A human-signed no-solid waiver says the mesh cannot be swept; including it
    // would make the worker reject the whole scene. Only a waiver the coverage
    // pass ACCEPTED gets that treatment — a watertight solid claiming no-solid
    // stays in the scene (and its missing-path verdict is the real signal).
    if (coverage.waivedParts.some((w) => w.part === node.id && w.kind === 'no-solid')) continue;
    if (node.insertionWaived?.kind === 'no-geometry' && !existsSync(path)) continue;
    if (!existsSync(path)) {
      missingPart ??= node.id;
      continue;
    }
    if (flat.transform?.pose) {
      const world = await partWorldAffine(store, node);
      if (world.poseError) {
        poseProblem ??= world.poseError;
        continue;
      }
      poseAffines.set(node.id, world.affine);
      const baked = await bakeWorldPart(path, world.affine, node.id);
      sweepParts.push({ name: node.id, path: baked, rotate: [0, 0, 0], translate: [0, 0, 0] });
      continue;
    }
    sweepParts.push({
      name: node.id,
      path,
      rotate: (flat.transform?.rotate ?? [0, 0, 0]) as [number, number, number],
      translate: (flat.transform?.translate ?? [0, 0, 0]) as [number, number, number],
    });
  }

  // A group can leave exactly ONE moving unit (host + members) even though the
  // manifest has several part nodes. With no other sweepable part there is
  // nothing to collide with, so the host's declared path is clear at t=0.
  if (sweepParts.length === 1 && targets.length > 0) {
    const only = sweepParts[0]!.name;
    const unit = units.find((u) => u.id === only);
    if (unit) {
      const results = singleUnitInsertions(unit);
      return {
        results,
        coverage,
        assemblySequence: buildAssemblySequence(manifest.root.assemblySequence, results, removalSequence),
      };
    }
    const onlyFlat = flats.find((f) => f.node.id === only);
    if (onlyFlat && flats.every((f) => f.node.id === only || memberIds.has(f.node.id) || unitLeaves.has(f.node.id))) {
      const results = await singlePartInsertions(store, onlyFlat);
      return {
        results,
        coverage,
        assemblySequence: buildAssemblySequence(manifest.root.assemblySequence, results, removalSequence),
      };
    }
  }

  // The declared paths, for the removal sequence: a part whose insertion is
  // declared with twist/unseat/snap/press can be taken out that way, so the
  // sequence must not judge it by a raw straight sweep (the fan's door only
  // opens by a -42° twist; the motor behind it was "blocked" only because the
  // raw sequence could not take the door out).
  const declaredPaths: Record<string, {
    axis: [number, number, number];
    point: [number, number, number];
    travelMm: number;
    twistDeg?: number;
    unseatMm?: number;
    snapMm3?: number;
    pressMm3?: number;
    bandMm?: number;
  }> = {};
  for (const flat of targets) {
    for (const decl of flat.node.insertions ?? []) {
      const holes = await resolveDeclaredAxis(store, flat, decl, poseAffines);
      if ('error' in holes) continue;
      declaredPaths[flat.node.id] = {
        axis: holes.dir,
        point: holes.point,
        travelMm: decl.travelMm,
        ...(decl.twistDeg !== undefined ? { twistDeg: decl.twistDeg } : {}),
        ...(decl.unseatMm !== undefined ? { unseatMm: decl.unseatMm } : {}),
        ...(decl.snapFit ? { snapMm3: decl.snapFit.maxVolumeMm3 } : {}),
        ...(decl.pressFit ? { pressMm3: decl.pressFit.maxVolumeMm3, bandMm: decl.pressFit.bandMm } : {}),
      };
    }
  }

  // One sweep request answers every part in `parts` (the worker's retention op
  // returns a row per part). The previous loop sent the SAME scene once per
  // declaration and kept only one row, so a 21-part check paid 21 full sweeps;
  // on a 55-part flat manifest that is what hit the 300 s tool timeout. Key the
  // request by everything that changes its answer and reuse the full report.
  const sweepDirections = async (
    parts: SweepPart[],
    toOutside: boolean,
    declaration: ManifestInsertion,
    directions: [number, number, number][],
    skipSequence = false,
    rowParts?: string[],
  ): Promise<SweepReport> => {
    const key = JSON.stringify({
      parts,
      toOutside,
      declared: declaredPaths,
      travelMm: declaration.travelMm,
      bandMm: declaration.pressFit?.bandMm ?? 0,
      snapMm3: declaration.snapFit?.maxVolumeMm3 ?? null,
      directions,
      nonRemovable,
      skipSequence,
      rowParts: rowParts ?? null,
    });
    const cached = sweepCache.get(key);
    if (cached) return cached;
    const worker = await ensurePythonWorker();
    const report = await worker.request('retention', {
      parts,
      ground: [],
      acceptedFree: [],
      declared: declaredPaths,
      travelMm: declaration.travelMm,
      stepMm: 0.5,
      // margin 0 (decided 2026-12-10): "cleared" is geometric separation,
      // not a process gap. A process gap is a separate declaration.
      marginMm: 0,
      bandMm: declaration.pressFit?.bandMm ?? 0,
      // A declared straight snap tolerates transient interference along the
      // pull; the worker records the peak and still requires the part to clear.
      ...(declaration.snapFit ? { snapMm3: declaration.snapFit.maxVolumeMm3 } : {}),
      // Contact noise (a sliver of overlap) is not an obstruction; a real
      // seat is >> this and is judged by the declared volume.
      contactEpsMm3: CONTACT_EPS_MM3,
      ...(nonRemovable.length > 0 ? { nonRemovable } : {}),
      toOutside,
      // The op tries the six world axes by default; the insertion layer names
      // the axes it cares about and the worker restricts the row sweeps to them.
      directions,
      includePartAxes: false,
      onlyDeclaredDirections: true,
      skipSequence,
      ...(rowParts ? { rowParts } : {}),
    }) as SweepReport;
    if (sweepCache.size >= SWEEP_CACHE_LIMIT) {
      const oldest = sweepCache.keys().next().value;
      if (oldest !== undefined) sweepCache.delete(oldest);
    }
    sweepCache.set(key, report);
    return report;
  };
  const sweep = (
    parts: SweepPart[],
    toOutside: boolean,
    declaration: ManifestInsertion,
    axis: [number, number, number],
    skipSequence = false,
    rowParts?: string[],
  ): Promise<SweepReport> => sweepDirections(
    parts,
    toOutside,
    declaration,
    [axis, [-axis[0], -axis[1], -axis[2]]],
    skipSequence,
    rowParts,
  );

  const results: InsertionResult[] = [];

  // A row's clearance and snap/seat measurements do not depend on the global
  // travel: `toOutside` sweeps to the assembly diagonal, and the per-part
  // pressFit/snap values now travel with `declared`. One report therefore
  // answers every declaration whose geometry is not modified before its sweep
  // (twist/unseat/retract/openedBy still need their own request). On the
  // hand-crank assembly this turns eight travel-keyed full sweeps into one.
  const batchable = (decl: ManifestInsertion): boolean =>
    decl.twistDeg === undefined
    && decl.unseatMm === undefined
    && decl.retract === undefined
    && (decl.openedBy?.length ?? 0) === 0;
  const batchEntries: { flat: FlatPart; decl: ManifestInsertion; axis: [number, number, number] }[] = [];
  for (const flat of targets) {
    for (const decl of flat.node.insertions ?? []) {
      if (!batchable(decl)) continue;
      const axis = declaredPaths[flat.node.id]?.axis;
      if (axis) batchEntries.push({ flat, decl, axis });
    }
  }
  // Sharing the sequence is only sound when every swept body has a declared
  // path: then the global travel is unused and the per-part travel drives the
  // order. Otherwise the per-target fallback preserves the old semantics.
  const allDeclared = sweepParts.every((part) => part.name in declaredPaths);
  let sharedReport: Promise<SweepReport> | null = null;
  if (batchEntries.length > 1 && allDeclared) {
    const axes: [number, number, number][] = [];
    for (const entry of batchEntries) {
      if (!axes.some((axis) => dot(axis, entry.axis) > 0.999)) axes.push(entry.axis);
    }
    const maxTravel = Math.max(
      ...batchEntries.map((entry) => entry.decl.travelMm),
      ...Object.values(declaredPaths).map((path) => path.travelMm),
    );
    sharedReport = sweepDirections(
      sweepParts,
      true,
      { travelMm: maxTravel } as ManifestInsertion,
      axes,
    );
  }

  for (const flat of targets) {
    const node = flat.node;
    for (const decl of node.insertions ?? []) {
      const base: InsertionResult = {
        part: node.id,
        version: node.version ?? null,
        ...(decl.along ? { along: decl.along } : {}),
        ...(decl.axis ? { axis: norm(decl.axis) } : {}),
        by: decl.by ?? 'assumed',
        ...(decl.from ? { from: decl.from } : {}),
        axisWorld: [0, 0, 0],
        travelMm: decl.travelMm,
        verdict: 'skipped',
        entrySides: [],
        ...(decl.note ? { note: decl.note } : {}),
      };
      const skip = (reason: string): InsertionResult => ({ ...base, verdict: 'skipped', reason });
      if (unitProblem) {
        results.push(skip(`a subassembly unit cannot be merged (${unitProblem}); the sweep would miss what travels inside it`));
        continue;
      }
      if (groupProblem) {
        results.push(skip(`a part group cannot be merged (${groupProblem}); the sweep would miss what travels with its host`));
        continue;
      }
      if (poseProblem) {
        results.push(skip(`a transform.pose cannot be placed (${poseProblem}); the sweep would lie`));
        continue;
      }
      if (missingPart) {
        results.push(skip(`part "${missingPart}" has no model.stl on disk — the sweep would miss a blocker`));
        continue;
      }
      if (node.kind === 'part' && (node.version === undefined || node.version === '')) {
        results.push(skip('the part has no version (BOM-only), so there is no mesh to slide'));
        continue;
      }
      const holes = await resolveDeclaredAxis(store, flat, decl, poseAffines);
      if ('error' in holes) {
        results.push(skip(holes.error));
        continue;
      }
      const axis = holes.dir;
      const axisPoint = holes.point;
      base.axisWorld = axis;

      // Configuration moves: rotate a joint endpoint to open the path. The pose
      // is validated BEFORE the path (a pose that clears the screw but collides
      // with the housing is not a solution); an unknown joint/datum is skipped,
      // never guessed.
      const posed = sweepParts.map((p) => ({ ...p }));
      const opened: { joint: string; part: string; angleDeg: number; axisPoint?: [number, number, number]; axisDir?: [number, number, number] }[] = [];
      let poseFailure: { verdict: 'blocked' | 'skipped'; reason: string } | null = null;
      for (const pose of decl.openedBy ?? []) {
        if (poseFailure) break;
        if (pose.part === node.id) {
          poseFailure = { verdict: 'skipped', reason: `openedBy cannot move the part that is being inserted ("${pose.part}")` };
          break;
        }
        if (opened.some((o) => o.part === pose.part)) {
          poseFailure = { verdict: 'skipped', reason: `v1 supports one pose per part ("${pose.part}" appears twice)` };
          break;
        }
        const found = interfaces.get(pose.joint);
        if (!found) { poseFailure = { verdict: 'skipped', reason: `joint "${pose.joint}" not found in this manifest` }; break; }
        const endpoints = [found.iface.a, found.iface.b];
        const endpoint = endpoints.find((e) => e.split('.')[0] === pose.part);
        if (!endpoint) {
          poseFailure = { verdict: 'skipped', reason: `"${pose.part}" is not an endpoint of joint "${pose.joint}" (a: ${found.iface.a}, b: ${found.iface.b})` };
          break;
        }
        const flat = flats.find((f) => f.node.id === pose.part);
        if (!flat?.node.version) { poseFailure = { verdict: 'skipped', reason: `part "${pose.part}" has no version` }; break; }
        if (flat.transform?.pose) { poseFailure = { verdict: 'skipped', reason: `part "${pose.part}" already uses transform.pose` }; break; }
        const datumName = endpoint.split('.').slice(1).join('.');
        const raw = await readVersionDatums(store, flat.node.version);
        const datum = raw.axes.find((d) => d.name === datumName) ?? raw.cylinders.find((d) => d.name === datumName);
        if (!datum) {
          poseFailure = { verdict: 'skipped', reason: `joint datum "${datumName}" on "${pose.part}" is not an axis/cylinder in version ${flat.node.version}` };
          break;
        }
        const rot = (flat.transform?.rotate ?? [0, 0, 0]) as [number, number, number];
        const tr = (flat.transform?.translate ?? [0, 0, 0]) as [number, number, number];
        const point = add3(rotateVec(datum.point as unknown as [number, number, number], rot), tr);
        const dir = norm(rotateVec(datum.dir as unknown as [number, number, number], rot));
        const part = posed.find((p) => p.name === pose.part);
        if (!part) { poseFailure = { verdict: 'skipped', reason: `part "${pose.part}" has no sweepable mesh` }; break; }
        const baked = await bakePose(part, point, dir, pose.angleDeg);
        const hits = await poseInterferences(
          { name: part.name, mesh: baked.mesh, aabb: baked.aabb },
          posed.filter((p) => p.name !== part.name),
          poseCache,
        );
        if (hits.length > 0) {
          poseFailure = { verdict: 'blocked', reason: `the pose itself interferes: ` +
            hits.map((h) => `"${h.by}" ${h.volumeMm3.toFixed(2)}mm3`).join(', ') };
          break;
        }
        part.path = baked.path;
        part.rotate = [0, 0, 0];
        part.translate = [0, 0, 0];
        opened.push({
          joint: pose.joint, part: pose.part, angleDeg: pose.angleDeg,
          axisPoint: [round3(point[0]), round3(point[1]), round3(point[2])],
          axisDir: [round3(dir[0]), round3(dir[1]), round3(dir[2])],
        });
      }
      if (poseFailure) {
        results.push({ ...base, verdict: poseFailure.verdict, entrySides: [], reason: poseFailure.reason });
        continue;
      }

      // Two-phase: a radial detent/plunger must come OUT sideways before the
      // part can be withdrawn axially. Bake the retract pose first, require it
      // clear, then let the main sweep start from there.
      let retract: InsertionResult['retract'];
      if (decl.retract) {
        const rt = decl.retract;
        const moving = posed.find((p) => p.name === node.id);
        if (!moving) { results.push(skip('the moving part has no sweepable mesh')); continue; }
        const resolvedRetract = await resolveDeclaredAxis(store, flat, {
          ...(rt.along ? { along: rt.along } : {}),
          ...(rt.axis ? { axis: rt.axis } : {}),
          travelMm: 1,
        } as ManifestInsertion, poseAffines);
        if ('error' in resolvedRetract) {
          results.push(skip(`retract: ${resolvedRetract.error}`));
          continue;
        }
        const baked = await bakePose(moving, resolvedRetract.point, resolvedRetract.dir, 0, rt.distanceMm);
        const hits = await poseInterferences(
          { name: node.id, mesh: baked.mesh, aabb: baked.aabb },
          posed.filter((p) => p.name !== node.id),
          poseCache,
        );
        retract = {
          ...(rt.along ? { along: rt.along } : {}),
          axis: [round3(resolvedRetract.dir[0]), round3(resolvedRetract.dir[1]), round3(resolvedRetract.dir[2])],
          distanceMm: rt.distanceMm,
        };
        if (hits.length > 0) {
          results.push({
            ...base,
            retract,
            verdict: 'blocked',
            entrySides: [],
            reason: `the retract (${rt.distanceMm}mm) collides: ` +
              hits.map((h) => `"${h.by}" ${h.volumeMm3.toFixed(2)}mm3`).join(', '),
          });
          continue;
        }
        moving.path = baked.path;
        moving.rotate = [0, 0, 0];
        moving.translate = [0, 0, 0];
        base.retract = retract;
      }

      // A preloaded joint can need an axial release before anything else: push in
      // to unload a press face, or pull out to clear a detent. `unseatMm` is that
      // (signed) pre-travel, and the unseated pose itself must be clear.
      let unseatMm: number | undefined;
      if (decl.unseatMm !== undefined) {
        const moving = posed.find((p) => p.name === node.id);
        if (!moving) { results.push(skip('the moving part has no sweepable mesh')); continue; }
        const baked = await bakePose(moving, axisPoint, axis, 0, decl.unseatMm);
        const hits = await poseInterferences(
          { name: node.id, mesh: baked.mesh, aabb: baked.aabb },
          posed.filter((p) => p.name !== node.id),
          poseCache,
        );
        if (hits.length > 0) {
          results.push({
            ...base,
            verdict: 'blocked',
            entrySides: [],
            reason: `the unseat (${decl.unseatMm}mm) collides: ` +
              hits.map((h) => `"${h.by}" ${h.volumeMm3.toFixed(2)}mm3`).join(', '),
          });
          continue;
        }
        moving.path = baked.path;
        moving.rotate = [0, 0, 0];
        moving.translate = [0, 0, 0];
        unseatMm = decl.unseatMm;
      }

      // Bayonet: rotate about the same datum axis first, then pull. The ROTATION
      // is sampled for collisions — a twist that sweeps through a rib is not a
      // path just because the final pose is clear.
      let twist: { angleDeg: number; axisPoint: [number, number, number]; axisDir: [number, number, number] } | undefined;
      let snapPeak = 0;
      let lockedPreload = 0;
      let lockedWarning: string | undefined;
      if (decl.twistDeg !== undefined) {
        const moving = posed.find((p) => p.name === node.id);
        if (!moving) { results.push(skip('the moving part has no sweepable mesh')); continue; }
        let collision: string | null = null;
        const samples = 8;
        for (let k = 1; k <= samples && !collision; k++) {
          const angle = (decl.twistDeg * k) / samples;
          const baked = await bakePose(moving, axisPoint, axis, angle);
          const hits = await poseInterferences(
            { name: node.id, mesh: baked.mesh, aabb: baked.aabb },
            posed.filter((p) => p.name !== node.id),
            poseCache,
          );
          if (hits.length === 0) continue;
          const volume = hits.reduce((s, h) => s + h.volumeMm3, 0);
          const who = hits.map((h) => `"${h.by}" ${h.volumeMm3.toFixed(2)}mm3`).join(', ');
          if (k === samples) {
            // The locked pose is not transient: a snap must have released by then.
            // A declared pressFit, however, IS the locked seat (a press face
            // preloaded against a neighbour), so it covers this pose up to its cap.
            if (decl.pressFit) {
              lockedPreload = volume;
              if (volume > decl.pressFit.maxVolumeMm3) {
                lockedWarning = `pressFit declared ${decl.pressFit.maxVolumeMm3}mm3, locked pose measured ` +
                  `${volume.toFixed(2)}mm3 (warning, not a pass)`;
              }
            } else {
              collision = `the final (locked) pose still intersects: ${who}`;
            }
            continue;
          }
          if (!decl.snapFit) {
            collision = `the twist collides at ${angle.toFixed(1)}°: ${who}`;
            continue;
          }
          // A declared snap: the deformation is allowed to interfere DURING the
          // turn up to the cap. Strain is not verified — the measured peak is
          // reported, and over-cap is a warning, never a silent pass.
          snapPeak = Math.max(snapPeak, volume);
        }
        if (collision) {
          results.push({ ...base, verdict: 'blocked', entrySides: [], reason: collision });
          continue;
        }
        const baked = await bakePose(moving, axisPoint, axis, decl.twistDeg);
        moving.path = baked.path;
        moving.rotate = [0, 0, 0];
        moving.translate = [0, 0, 0];
        twist = { angleDeg: decl.twistDeg, axisPoint, axisDir: axis };
      }

      let report: SweepReport;
      try {
        // Sweep to OUTSIDE, not to the declared travel: a declaration that stops
        // short can hide a blocker (the welded-canopy fixture read `free` at
        // travel 10.5 and `blocked @18.5` at 33 — same geometry). Simple paths
        // share one report; geometry-changing paths get their own request.
        report = sharedReport && batchable(decl)
          ? await sharedReport
          : await sweep(posed, true, decl, axis);
        if ((report.sequence?.length ?? 0) > removalSequence.length) removalSequence = report.sequence ?? [];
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
      // A path that only clears WITH the pose: the order/explosion must pose first.
      let needsPose = false;
      if (opened.length > 0) {
        const plain = await sweep(sweepParts, true, decl, axis, true, [node.id]);
        const plainRow = plain.parts.find((p) => p.name === node.id);
        const plainCleared = new Set<InsertionSide>();
        for (const c of plainRow?.cleared ?? []) {
          if (!onAxis(c.direction)) continue;
          const side = sideOf(c.direction, axis);
          if (c.atMm <= decl.travelMm + 1e-9) plainCleared.add(side);
        }
        needsPose = plainCleared.size === 0;
      }
      const clearedSides = new Map<InsertionSide, number>();
      for (const c of row.cleared ?? []) {
        if (!onAxis(c.direction)) continue;
        const side = sideOf(c.direction, axis);
        if (!wanted.includes(side)) continue;
        clearedSides.set(side, Math.min(clearedSides.get(side) ?? Infinity, c.atMm));
      }
      const snapFor = (side: InsertionSide): number => {
        let volume = 0;
        for (const entry of row.snapPeaks ?? []) {
          if (!onAxis(entry.direction) || sideOf(entry.direction, axis) !== side) continue;
          volume = Math.max(volume, entry.maxVolumeMm3);
        }
        return volume;
      };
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
        const seatMeasured = Math.max(fitFor(chosen).volume, lockedPreload);
        const snapMeasured = Math.max(snapPeak, snapFor(chosen));
        const snapWarning = decl.snapFit && snapMeasured > decl.snapFit.maxVolumeMm3
          ? `snapFit declared ${decl.snapFit.maxVolumeMm3}mm3, transient measured ${snapMeasured.toFixed(2)}mm3 ` +
            `(warning, strain unverified)`
          : undefined;
        const pressWarning = decl.pressFit && seatMeasured > decl.pressFit.maxVolumeMm3
          ? `pressFit declared ${decl.pressFit.maxVolumeMm3}mm3, measured ${seatMeasured.toFixed(2)}mm3 ` +
            `(warning, not a pass)`
          : lockedWarning;
        const warning = [lockedWarning, pressWarning, snapWarning]
          .filter((w, i, arr) => Boolean(w) && arr.indexOf(w) === i).join('; ') || undefined;
        results.push({
          ...base,
          verdict: 'free',
          entrySides: [chosen],
          clearedAt,
          ...(opened.length > 0 ? { openedBy: opened, needsPose } : {}),
          ...(twist ? { twist } : {}),
          ...(unseatMm !== undefined ? { unseatMm } : {}),
          ...(snapMeasured > 0 && decl.snapFit
            ? { snap: { maxVolumeMm3: decl.snapFit.maxVolumeMm3, measuredMaxVolumeMm3: snapMeasured, by: decl.snapFit.by } }
            : {}),
          ...(seatMeasured > 0 && decl.pressFit
            ? { fit: {
                kind: decl.pressFit.kind,
                bandMm: decl.pressFit.bandMm,
                maxVolumeMm3: decl.pressFit.maxVolumeMm3,
                measuredMaxVolumeMm3: seatMeasured,
                atMm: fit.atMm ?? 0,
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
        const clearedWith = async (names: ReadonlySet<string>): Promise<{ direction: number[]; atMm: number } | undefined> => {
          const reduced = posed.filter((p) => !names.has(p.name));
          if (reduced.length < 2) {
            // Only the moving part is left: the path is trivially clear, but the
            // preview still needs a direction and a distance. The declared axis is
            // the honest direction (the side is arbitrary when nothing is left).
            return { direction: [axis[0], axis[1], axis[2]], atMm: 0.5 };
          }
          try {
            const again = await sweep(reduced, true, decl, axis, true, [node.id]);
            const row2 = again.parts.find((p) => p.name === node.id);
            return (row2?.cleared ?? []).find((c) =>
              onAxis(c.direction) && wanted.includes(sideOf(c.direction, axis)));
          } catch {
            return undefined;
          }
        };
        const removed = new Set((stepEntry.removedBefore ?? []).filter((n) => n !== node.id));
        let clearEntry = await clearedWith(removed);
        if (clearEntry) {
          // D4: the sequence's removedBefore is a valid witness, not a minimal
          // one. Try adding each removed part back; keep it removed only when the
          // path stops clearing without it. One pass yields a 1-minimal witness.
          let witness = [...removed];
          let checks = 0;
          const limit = 16;
          for (const name of [...witness]) {
            if (checks >= limit) break;
            const without = new Set(witness.filter((n) => n !== name));
            const trial = await clearedWith(without);
            checks++;
            if (trial) {
              witness = [...without];
              clearEntry = trial;
            }
          }
          results.push({
            ...base,
            verdict: 'blocked-until',
            entrySides: clearEntry ? [sideOf(clearEntry.direction, axis)] : [],
            ...(clearEntry ? {
              clearedAt: clearEntry.atMm,
              removalDirection: [clearEntry.direction[0], clearEntry.direction[1], clearEntry.direction[2]] as [number, number, number],
            } : {}),
            order: {
              step: stepEntry.step,
              removedBefore: witness,
              minimized: witness.length < removed.size,
              checks,
            },
            ...(opened.length > 0 ? { openedBy: opened, needsPose } : {}),
            ...(twist ? { twist } : {}),
            ...(unseatMm !== undefined ? { unseatMm } : {}),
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
      const jointHints = [...new Set(blocking.map((b) => b.by).filter((x): x is string => Boolean(x)))]
        .map((name) => {
          const entry = [...interfaces.values()].find((v) =>
            (v.iface.type === '转动副' || v.iface.type === '滑动副') &&
            (v.iface.a.split('.')[0] === name || v.iface.b.split('.')[0] === name));
          return entry ? `"${name}" has ${entry.iface.type} "${entry.iface.id}" — declare openedBy` : null;
        })
        .filter((x): x is string => Boolean(x));
      // The pose-time blockers are not the whole story: the sequence may have
      // already taken some of them out (the mdoor opens by a twist). Re-sweep
      // with those removed so the reason names the blocker that is actually left.
      let sequenceNote: string | undefined;
      const seqRemoved = (report.sequence ?? [])
        .map((s) => s.name).filter((n) => n !== node.id);
      if (seqRemoved.length > 0) {
        const reduced = posed.filter((p) => !seqRemoved.includes(p.name));
        try {
          const again = reduced.length < 2 ? null : await sweep(reduced, true, decl, axis, true, [node.id]);
          const row2 = again?.parts.find((p) => p.name === node.id);
          const still = (row2?.blocked ?? []).filter((b) =>
            onAxis(b.direction) && wanted.includes(sideOf(b.direction, axis)));
          if (still.length > 0) {
            sequenceNote = `after the declared sequence removes ${seqRemoved.map((n) => `"${n}"`).join(', ')}, ` +
              `still blocked by ${still.map((b) => `"${b.by}" at ${b.atMm}mm`).join(', ')}`;
          }
        } catch {
          // keep the pose-time reason; the note is an extra, not a requirement
        }
      }
      results.push({
        ...base,
        verdict: 'blocked',
        entrySides: [],
        ...(blocking.length > 0 ? { blocking } : {}),
        reason: (blocking.length > 0
          ? blocking.map((b) => `${b.side} blocked ${b.atMm.toFixed(2)}mm from the pose` +
            (b.by ? ` by "${b.by}"` : '')).join('; ')
          : 'blocked along the declared axis') +
          (decl.pressFit ? '' : '; if this seat is an intentional press/thermal fit, declare pressFit') +
          (jointHints.length > 0 ? '; ' + jointHints.join('; ') : '') +
          (sequenceNote ? '; ' + sequenceNote : ''),
      });
    }
  }
  return {
    results,
    coverage,
    assemblySequence: buildAssemblySequence(manifest.root.assemblySequence, results, removalSequence),
  };
}

/** Geometry-only view kept for callers that do not judge coverage. */
export async function checkManifestInsertions(
  store: VersionStore,
  manifestPath: string,
): Promise<InsertionResult[]> {
  return (await checkManifestInsertionsDetailed(store, manifestPath)).results;
}

const norm3 = (p: readonly number[]): [number, number, number] => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];

/**
 * Resolve a declaration to a WORLD direction + point. `along` is part-local and
 * follows the node's rotate/translate (and its pose affine); `axis` is already
 * world-space, which is why it needs no node transform.
 */
async function resolveDeclaredAxis(
  store: VersionStore,
  flat: FlatPart,
  decl: ManifestInsertion,
  poseAffines: ReadonlyMap<string, Affine>,
): Promise<{ dir: [number, number, number]; point: [number, number, number] } | { error: string }> {
  if (decl.along) {
    const raw = await resolveAxis(store, flat.node, decl.along);
    if ('error' in raw) return raw;
    if (!finite3(raw.dir) || !finite3(raw.point)) {
      return { error: `datum "${decl.along}" must have a finite 3-vector direction and point` };
    }
    const affine = poseAffines.get(flat.node.id);
    if (affine) {
      const dir = norm(applyAffine({ m: affine.m, t: [0, 0, 0] }, raw.dir));
      const point = applyAffine(affine, raw.point);
      if (!finite3(dir) || !finite3(point) || (dir[0] === 0 && dir[1] === 0 && dir[2] === 0)) {
        return { error: `datum "${decl.along}" produced a non-finite or zero direction after its pose` };
      }
      return { dir, point };
    }
    const rot = (flat.transform?.rotate ?? [0, 0, 0]) as [number, number, number];
    const tr = (flat.transform?.translate ?? [0, 0, 0]) as [number, number, number];
    if (!finite3(rot) || !finite3(tr)) {
      return { error: `part "${flat.node.id}" has a non-finite rotate/translate` };
    }
    const dir = norm(rotateVec(raw.dir, rot));
    const point = add3(rotateVec(raw.point, rot), tr);
    if (!finite3(dir) || !finite3(point) || (dir[0] === 0 && dir[1] === 0 && dir[2] === 0)) {
      return { error: `datum "${decl.along}" produced a non-finite or zero direction after its transform` };
    }
    return { dir, point };
  }
  if (decl.axis) {
    if (!finite3(decl.axis)) return { error: 'the declared axis must be three finite numbers' };
    const dir = norm(decl.axis);
    if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0) return { error: 'the declared axis is zero-length' };
    if (decl.point && !finite3(decl.point)) return { error: 'the declared axis point must be three finite numbers' };
    return { dir, point: decl.point ? [...decl.point] as [number, number, number] : [0, 0, 0] };
  }
  return { error: 'the declaration has neither along nor axis' };
}

/**
 * A lone part cannot collide with anything, so the worker's "at least two
 * parts" guard does not apply: the path is clear at t=0. This is still a real
 * declaration — it is what makes a one-part assembly have a path at all.
 */
async function singlePartInsertions(store: VersionStore, flat: FlatPart): Promise<InsertionResult[]> {
  const node = flat.node;
  const poseAffines = new Map<string, Affine>();
  if (flat.transform?.pose) {
    const world = await partWorldAffine(store, node);
    if (world.poseError) return (node.insertions ?? []).map((decl) => ({
      part: node.id, version: node.version ?? null, ...(decl.along ? { along: decl.along } : {}),
      ...(decl.axis ? { axis: norm(decl.axis) } : {}), by: decl.by ?? 'assumed',
      axisWorld: [0, 0, 0], travelMm: decl.travelMm, verdict: 'skipped', entrySides: [],
      reason: `a transform.pose cannot be placed (${world.poseError})`,
    }));
    poseAffines.set(node.id, world.affine);
  }
  const out: InsertionResult[] = [];
  for (const decl of node.insertions ?? []) {
    const base: InsertionResult = {
      part: node.id, version: node.version ?? null,
      ...(decl.along ? { along: decl.along } : {}),
      ...(decl.axis ? { axis: norm(decl.axis) } : {}),
      by: decl.by ?? 'assumed',
      ...(decl.from ? { from: decl.from } : {}),
      axisWorld: [0, 0, 0], travelMm: decl.travelMm, verdict: 'skipped', entrySides: [],
      ...(decl.note ? { note: decl.note } : {}),
    };
    const holes = await resolveDeclaredAxis(store, flat, decl, poseAffines);
    if ('error' in holes) {
      out.push({ ...base, reason: holes.error });
      continue;
    }
    out.push({
      ...base,
      verdict: 'free',
      axisWorld: holes.dir,
      entrySides: decl.from ? [decl.from] : ['+', '-'],
      clearedAt: 0,
      reason: 'the assembly has only this part; the path is clear by definition',
    });
  }
  return out;
}

/** A lone root-level assembly unit has nothing to collide with: its path is clear at t=0. */
function singleUnitInsertions(unit: ManifestNode): InsertionResult[] {
  const out: InsertionResult[] = [];
  for (const decl of unit.insertions ?? []) {
    const base: InsertionResult = {
      part: unit.id,
      version: null,
      ...(decl.axis ? { axis: norm(decl.axis) } : {}),
      by: decl.by ?? 'assumed',
      ...(decl.from ? { from: decl.from } : {}),
      axisWorld: [0, 0, 0],
      travelMm: decl.travelMm,
      verdict: 'skipped',
      entrySides: [],
      ...(decl.note ? { note: decl.note } : {}),
    };
    if (!decl.axis) {
      out.push({ ...base, reason: 'a subassembly unit needs a world axis (an assembly has no datum)' });
      continue;
    }
    const dir = norm(decl.axis);
    if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0) {
      out.push({ ...base, reason: 'the declared axis is zero-length' });
      continue;
    }
    out.push({
      ...base,
      verdict: 'free',
      axisWorld: dir,
      entrySides: decl.from ? [decl.from] : ['+', '-'],
      clearedAt: 0,
      reason: 'the assembly has only this unit; the path is clear by definition',
    });
  }
  return out;
}

/** Bake a parsed placement (rotate ∘ pose) into world-space vertices for the worker. */
async function bakeWorldPart(path: string, affine: Affine, name: string): Promise<string> {
  const mesh = parseBinaryStl(await readFile(path));
  const out = new Float32Array(mesh.vertProperties.length);
  for (let i = 0; i < mesh.vertProperties.length; i += 3) {
    const p = applyAffine(affine, [mesh.vertProperties[i]!, mesh.vertProperties[i + 1]!, mesh.vertProperties[i + 2]!]);
    out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
  }
  const baked = { vertProperties: out, triVerts: mesh.triVerts };
  const outPath = join(await workerScratchDir(), `posed-${name}-${randomUUID()}.stl`);
  await writeFile(outPath, writeBinaryStl(baked, 'dsh-cad posed part'));
  return outPath;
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
): Promise<{ dir: [number, number, number]; point: [number, number, number] } | { error: string }> {
  const name = along.trim();
  const raw = await readVersionDatums(store, node.version ?? '');
  const hit = raw.axes.find((d) => d.name === name) ?? raw.cylinders.find((d) => d.name === name);
  if (hit) {
    const dir = norm(hit.dir as unknown as number[]);
    if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0) {
      return { error: `datum "${name}" has a zero-length direction` };
    }
    return { dir, point: norm3(hit.point as unknown as number[]) };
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


// ---------- openedBy: configuration moves ----------

interface OwnedInterface { owner: ManifestNode; iface: ManifestInterface }

function collectInterfaces(root: ManifestNode): Map<string, OwnedInterface> {
  const out = new Map<string, OwnedInterface>();
  const walk = (node: ManifestNode): void => {
    for (const iface of node.interfaces ?? []) if (!out.has(iface.id)) out.set(iface.id, { owner: node, iface });
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return out;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

const add3 = (a: readonly number[], b: readonly number[]): [number, number, number] =>
  [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];

/** Right-handed rotation of `p` about the line (point, axis), degrees. */
function rotateAbout(
  p: readonly number[],
  point: readonly number[],
  axis: readonly number[],
  deg: number,
): [number, number, number] {
  const c = Math.cos(deg * Math.PI / 180);
  const s = Math.sin(deg * Math.PI / 180);
  const v = [p[0]! - point[0]!, p[1]! - point[1]!, p[2]! - point[2]!];
  const cross = [
    axis[1]! * v[2]! - axis[2]! * v[1]!,
    axis[2]! * v[0]! - axis[0]! * v[2]!,
    axis[0]! * v[1]! - axis[1]! * v[0]!,
  ];
  const dotAV = axis[0]! * v[0]! + axis[1]! * v[1]! + axis[2]! * v[2]!;
  return [
    point[0]! + v[0]! * c + cross[0]! * s + axis[0]! * dotAV * (1 - c),
    point[1]! + v[1]! * c + cross[1]! * s + axis[1]! * dotAV * (1 - c),
    point[2]! + v[2]! * c + cross[2]! * s + axis[2]! * dotAV * (1 - c),
  ];
}

interface BakedPose { path: string; mesh: { vertProperties: Float32Array; triVerts: Uint32Array }; aabb: { min: [number, number, number]; max: [number, number, number] } }

/** Bake a part's placement + a rotation about the joint axis into one STL, so the
 *  worker keeps its rotate+translate contract (a pose is an affine about a datum). */
async function bakePose(
  part: SweepPart,
  point: readonly number[],
  axis: readonly number[],
  angleDeg: number,
  shift = 0,
): Promise<BakedPose> {
  const mesh = parseBinaryStl(await readFile(part.path));
  const out = new Float32Array(mesh.vertProperties.length);
  for (let i = 0; i < mesh.vertProperties.length; i += 3) {
    const p = rotateVec(
      [mesh.vertProperties[i]!, mesh.vertProperties[i + 1]!, mesh.vertProperties[i + 2]!],
      part.rotate,
    ) as [number, number, number];
    const world = add3(add3(p, part.translate), axis.map((c) => c * shift) as [number, number, number]);
    const q = rotateAbout(world, point, axis, angleDeg);
    out[i] = q[0]; out[i + 1] = q[1]; out[i + 2] = q[2];
  }
  const baked = { vertProperties: out, triVerts: mesh.triVerts };
  const path = join(await workerScratchDir(), `opened-${randomUUID()}.stl`);
  await writeFile(path, writeBinaryStl(baked, 'dsh-cad opened pose'));
  return { path, mesh: baked, aabb: boundingBox(baked) };
}

const overlapsBox = (
  a: { min: readonly number[]; max: readonly number[] },
  b: { min: readonly number[]; max: readonly number[] },
): boolean => [0, 1, 2].every((i) => a.min[i]! <= b.max[i]! && a.max[i]! >= b.min[i]!);

/** Interference of the rotated part with the rest AT the pose (no translation). */
async function poseInterferences(
  posed: { name: string; mesh: BakedPose['mesh']; aabb: BakedPose['aabb'] },
  others: SweepPart[],
  cache: Map<string, { bytes: Uint8Array; aabb: { min: [number, number, number]; max: [number, number, number] } }>,
): Promise<{ by: string; volumeMm3: number }[]> {
  const candidates: SweepPart[] = [];
  for (const other of others) {
    let entry = cache.get(other.path);
    if (!entry) {
      const bytes = await readFile(other.path);
      const mesh = parseBinaryStl(bytes);
      const min: [number, number, number] = [Infinity, Infinity, Infinity];
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < mesh.vertProperties.length; i += 3) {
        const p = add3(
          rotateVec([mesh.vertProperties[i]!, mesh.vertProperties[i + 1]!, mesh.vertProperties[i + 2]!], other.rotate) as [number, number, number],
          other.translate,
        );
        for (let k = 0; k < 3; k++) { if (p[k]! < min[k]!) min[k] = p[k]!; if (p[k]! > max[k]!) max[k] = p[k]!; }
      }
      entry = { bytes, aabb: { min, max } };
      cache.set(other.path, entry);
    }
    if (overlapsBox(posed.aabb, entry.aabb)) candidates.push(other);
  }
  if (candidates.length === 0) return [];
  const report = await validateAssembly([
    { name: posed.name, stl: writeBinaryStl(posed.mesh) },
    ...candidates.map((c) => ({
      name: c.name,
      stl: cache.get(c.path)!.bytes,
      transform: { rotate: c.rotate, translate: c.translate },
    })),
  ]);
  return report.pairs
    .filter((p) => (p.partA === posed.name || p.partB === posed.name) && p.intersectionVolume > CONTACT_EPS_MM3)
    .map((p) => ({ by: p.partA === posed.name ? p.partB : p.partA, volumeMm3: p.intersectionVolume }));
}


/** Merge a child level's accounting into its parent. `parts` is not summed:
 *  the root coverage already counts every leaf; the child adds paths/misses. */
function mergeCoverage(total: InsertionCoverage, child: InsertionCoverage): void {
  total.declared += child.declared;
  total.waived += child.waived;
  total.grouped += child.grouped;
  total.units += child.units;
  total.missing += child.missing;
  total.missingParts.push(...child.missingParts);
  total.missingDetails.push(...child.missingDetails);
  total.waivedParts.push(...child.waivedParts);
  total.notAnAssemblyStep.push(...child.notAnAssemblyStep);
  total.groups.push(...child.groups);
  total.unitHosts.push(...child.unitHosts);
  total.unitParts.push(...child.unitParts);
  total.unitHosts = [...new Set(total.unitHosts)];
  total.unitParts = [...new Set(total.unitParts)];
}

/** Check one assembly level as a synthetic root, in its own local frame. The
 *  unit's external path belongs to the parent level, so it is removed; its
 *  children keep their local transforms and paths. */
async function checkUnitLevel(
  store: VersionStore,
  manifest: AssemblyManifest,
  unit: ManifestNode,
  parentId: string,
): Promise<InsertionCheck> {
  const root = { ...unit, insertions: undefined, insertionWaived: undefined, attachedTo: undefined, transform: undefined };
  const synthetic = { ...manifest, root };
  const path = join(await workerScratchDir(), `internal-${unit.id}-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(synthetic, null, 2));
  return checkManifestInsertionsDetailed(store, path, parentId);
}

/**
 * Check the root level AND, recursively, every subassembly unit's internal
 * level. Each level is a synthetic manifest whose root is the unit: the local
 * transforms are already relative to it, so the worker sees the same geometry
 * the parent sees, without composing world transforms.
 */
export async function checkManifestInsertionsDetailed(
  store: VersionStore,
  manifestPath: string,
  parentId?: string,
): Promise<InsertionCheck> {
  const level = await checkOneLevel(store, manifestPath);
  const manifest = await loadAssemblyManifest(manifestPath);
  const rootId = manifest.root.id;
  const rootLevel: AssemblyLevelReport = {
    id: rootId,
    ...(parentId ? { parent: parentId } : {}),
    children: (manifest.root.children ?? []).map((child) => child.id),
    ...(level.assemblySequence ? { assemblySequence: level.assemblySequence } : {}),
  };
  const assemblyLevels: AssemblyLevelReport[] = [rootLevel];
  const results: InsertionResult[] = level.results.map((row) => ({ ...row, levelId: row.levelId ?? rootId }));
  const issues = [...(level.assemblySequence?.issues ?? [])];
  for (const unit of assemblyUnits(manifest.root)) {
    const child = await checkUnitLevel(store, manifest, unit, rootId);
    results.push(...child.results);
    if (child.assemblyLevels) assemblyLevels.push(...child.assemblyLevels);
    mergeCoverage(level.coverage, child.coverage);
    if (child.assemblySequence?.issues?.length) {
      issues.push(...child.assemblySequence.issues.map((s) => `${unit.id}: ${s}`));
    }
  }
  if (level.assemblySequence && issues.length > 0) {
    level.assemblySequence = { ...level.assemblySequence, issues };
    rootLevel.assemblySequence = level.assemblySequence;
  }
  return {
    results: results.map(sanitizeInsertionResult),
    coverage: level.coverage,
    ...(level.assemblySequence ? { assemblySequence: level.assemblySequence } : {}),
    assemblyLevels,
  };
}

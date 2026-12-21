// Shared assembly-path data for the two consumers:
//   1. the exploded view (explode.ts / PartsPreview)
//   2. the assembly-step animation (AssemblyPlaybackView)
// One report field set (`insertions[]` + `assemblySequence`), one extraction
// function, so the two views cannot disagree about direction / span / phases.
import * as THREE from 'three';

/** One `insertions[]` row of the assembly check report (fields the client reads). */
export interface ReportInsertion {
  part: string;
  /** Assembly level whose direct child this step is (absent in legacy reports). */
  levelId?: string;
  verdict: string;
  axis?: number[];
  axisWorld?: number[];
  travelMm?: number;
  clearedAt?: number;
  entrySides?: string[];
  removalDirection?: number[];
  twist?: { angleDeg: number; axisPoint?: number[]; axisDir?: number[] };
  unseatMm?: number;
  retract?: { along?: string; axis?: number[]; distanceMm?: number };
  openedBy?: { joint?: string; part: string; angleDeg: number; axisPoint?: number[]; axisDir?: number[] }[];
  order?: { step: number; removedBefore?: string[] };
  needsPose?: boolean;
  reason?: string;
  snap?: unknown;
  fit?: unknown;
}

export interface ReportAssemblySequence {
  source?: 'declared' | 'check' | string;
  steps?: { step: number; part: string }[];
  issues?: string[];
}

/** One level in the report's assembly hierarchy (root or a nested assembly unit). */
export interface ReportAssemblyLevel {
  id: string;
  parent?: string;
  children: string[];
  assemblySequence?: ReportAssemblySequence;
}

export interface AssemblyCheckReportLike {
  insertions?: ReportInsertion[];
  printInPlace?: { a: string; b: string }[];
  assemblySequence?: ReportAssemblySequence;
  assemblyLevels?: ReportAssemblyLevel[];
  overallStatus?: string;
}

/** World-space motion of one part, derived from its declared/validated path. */
export interface MotionPath {
  nodeId: string;
  verdict: string;
  /** Removal / outward unit direction (assembly inserts along -dir). */
  dir: THREE.Vector3;
  /** Outward travel at 100% (mm): at least the measured clear distance and the part's own extent. */
  span: number;
  /** Declared main axis (world); `unseatMm` moves along it (signed). */
  axis?: THREE.Vector3;
  twist?: { angleDeg: number; axisPoint: THREE.Vector3; axisDir: THREE.Vector3 };
  unseatMm?: number;
  retract?: { axis: THREE.Vector3; distanceMm: number };
  order?: { step: number; removedBefore?: string[] };
  reason?: string;
}

const vec = (v: unknown): [number, number, number] | null =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))
    ? [v[0] as number, v[1] as number, v[2] as number]
    : null;

/**
 * Direction + travel + phases of one insertion row.
 * `dir` is the side the part leaves through: `removalDirection` when the check
 * measured it, else the declared axis signed by the first entry side. The span
 * is floored by the part's own extent along `dir` so a small measured clearance
 * still reads as motion. Returns null for rows that are not playable
 * (blocked/skipped, or no clear distance).
 */
export function motionFromInsertion(
  ins: ReportInsertion,
  box?: THREE.Box3,
): MotionPath | null {
  if (ins.verdict !== 'free' && ins.verdict !== 'blocked-until') return null;
  if (typeof ins.clearedAt !== 'number') return null;
  let dir: THREE.Vector3 | null = null;
  const removal = vec(ins.removalDirection);
  if (removal) dir = new THREE.Vector3(...removal);
  else {
    const axis = vec(ins.axisWorld);
    if (axis) {
      const sign = ins.entrySides?.[0] === '-' ? -1 : 1;
      dir = new THREE.Vector3(...axis).multiplyScalar(sign);
    }
  }
  if (!dir || dir.lengthSq() < 1e-18) return null;
  dir.normalize();
  const size = box ? box.getSize(new THREE.Vector3()) : new THREE.Vector3();
  const extent = Math.abs(dir.x) * size.x + Math.abs(dir.y) * size.y + Math.abs(dir.z) * size.z;
  const span = Math.max(ins.clearedAt, extent);
  const axisVec = vec(ins.axisWorld);
  const twistVals = ins.twist && typeof ins.twist.angleDeg === 'number'
    ? { point: vec(ins.twist.axisPoint), dir: vec(ins.twist.axisDir) }
    : null;
  const retractAxis = ins.retract?.axis ? vec(ins.retract.axis) : null;
  return {
    nodeId: ins.part,
    verdict: ins.verdict,
    dir,
    span,
    ...(axisVec ? { axis: new THREE.Vector3(...axisVec).normalize() } : {}),
    ...(twistVals?.point && twistVals.dir
      ? {
          twist: {
            angleDeg: ins.twist!.angleDeg,
            axisPoint: new THREE.Vector3(...twistVals.point),
            axisDir: new THREE.Vector3(...twistVals.dir).normalize(),
          },
        }
      : {}),
    ...(typeof ins.unseatMm === 'number' ? { unseatMm: ins.unseatMm } : {}),
    ...(retractAxis && typeof ins.retract?.distanceMm === 'number'
      ? { retract: { axis: new THREE.Vector3(...retractAxis).normalize(), distanceMm: ins.retract.distanceMm } }
      : {}),
    ...(ins.order ? { order: ins.order } : {}),
    ...(ins.reason ? { reason: ins.reason } : {}),
  };
}

export interface AssemblyPlan {
  source: 'declared' | 'check' | 'legacy';
  steps: { nodeId: string; motion: MotionPath }[];
  /** Rows that exist in the report but cannot be animated (blocked / skipped / no path data). */
  unavailable: { nodeId: string; verdict: string; reason?: string }[];
  issues: string[];
}

/** A level's plan plus the tree needed to play component-internal assembly. */
export interface AssemblyLevelPlan extends AssemblyPlan {
  /** Manifest root id or the subassembly node id of this level. */
  id: string;
  parent?: string;
  /** Direct child node ids (parts and subassembly units) at this level. */
  children: string[];
  /** Direct leaf-part children at this level. */
  parts: string[];
  /** All leaf part node ids under this level (including nested units). */
  leafIds: string[];
  /** Child levels keyed by the subassembly node id (tree-ready). */
  units: Record<string, AssemblyLevelPlan>;
  /** True when this plan came from the report's per-level metadata. */
  hierarchical: boolean;
}

export interface AssemblyTreePlan {
  root: AssemblyLevelPlan;
  /** True when the report carried per-level metadata and rows assigned to levels. */
  hierarchical: boolean;
  /** Every level in DFS order (root first). */
  levels: AssemblyLevelPlan[];
}

function resolveRows(
  rows: ReportInsertion[],
  sequence: ReportAssemblySequence | undefined,
  boxOf: (id: string) => THREE.Box3 | undefined,
): AssemblyPlan {
  const motionById = new Map<string, MotionPath>();
  const unavailable: AssemblyPlan['unavailable'] = [];
  for (const r of rows) {
    const motion = motionFromInsertion(r, boxOf(r.part));
    if (motion) motionById.set(r.part, motion);
    else unavailable.push({ nodeId: r.part, verdict: r.verdict, ...(r.reason ? { reason: r.reason } : {}) });
  }
  const seq = sequence;
  const issues = Array.isArray(seq?.issues) ? seq.issues.slice() : [];
  let source: AssemblyPlan['source'];
  let order: string[] = [];
  if (seq && Array.isArray(seq.steps) && seq.steps.length > 0) {
    source = seq.source === 'declared' ? 'declared' : 'check';
    order = [...seq.steps].sort((a, b) => a.step - b.step).map((s) => s.part);
  } else {
    source = 'legacy';
    const removable = rows.map((r, index) => ({ r, index }))
      .filter(({ r }) => motionById.has(r.part))
      .map(({ r, index }) => ({
        r,
        index,
        removalStep: r.verdict === 'blocked-until' && typeof r.order?.step === 'number' ? r.order.step : 0,
      }));
    removable.sort((a, b) => a.removalStep - b.removalStep || a.index - b.index);
    order = removable.reverse().map(({ r }) => r.part);
  }
  const seen = new Set<string>();
  const steps: AssemblyPlan['steps'] = [];
  for (const id of order) {
    const motion = motionById.get(id);
    if (!motion || seen.has(id)) continue;
    seen.add(id);
    steps.push({ nodeId: id, motion });
  }
  // A declared order should cover every playable row; if the report is old or
  // partial, keep the remaining playable parts playable (issues say why).
  for (const [id, motion] of motionById) {
    if (seen.has(id)) continue;
    seen.add(id);
    steps.push({ nodeId: id, motion });
  }
  return { source, steps, unavailable, issues };
}

/**
 * Resolve the assembly plan as a tree.
 *
 * New reports carry `assemblyLevels[]` and assign every insertion row to a
 * level with `levelId`. Each level gets its own sequence/motions; a component
 * node's own insertion row is one step at the parent level while its children
 * are steps at its own level. Old reports without level metadata fall back to
 * a single legacy root level (same behavior as `resolveAssemblyPlan`).
 */
export function resolveAssemblyTree(
  report: AssemblyCheckReportLike,
  nodeIds: readonly string[],
  boxes?: ReadonlyMap<string, THREE.Box3>,
): AssemblyTreePlan {
  const allLevels = Array.isArray(report.assemblyLevels) ? report.assemblyLevels : [];
  const levelMap = new Map(allLevels.filter((l) => l && typeof l.id === 'string').map((l) => [l.id, l]));
  const rows = report.insertions ?? [];
  const leafKnown = new Set(nodeIds);
  const hasLevelRows = allLevels.length > 0 && (rows.length === 0 || rows.some((r) => typeof r.levelId === 'string'));
  const rootMeta = allLevels.find((l) => !l.parent) ?? allLevels[0];

  if (!hasLevelRows || !rootMeta) {
    const plan = resolveRows(
      rows.filter((r) => leafKnown.has(r.part)),
      report.assemblySequence,
      (id) => boxes?.get(id),
    );
    const root: AssemblyLevelPlan = {
      ...plan,
      id: rootMeta?.id ?? 'root',
      children: [...nodeIds],
      parts: [...nodeIds],
      leafIds: [...nodeIds],
      units: {},
      hierarchical: false,
    };
    return { root, hierarchical: false, levels: [root] };
  }

  const boxMemo = new Map<string, THREE.Box3 | undefined>();
  const boxOf = (id: string, stack: Set<string> = new Set()): THREE.Box3 | undefined => {
    if (boxMemo.has(id)) return boxMemo.get(id);
    const direct = boxes?.get(id);
    if (direct) {
      boxMemo.set(id, direct);
      return direct;
    }
    const meta = levelMap.get(id);
    if (!meta || stack.has(id)) return undefined;
    stack.add(id);
    let union: THREE.Box3 | undefined;
    for (const child of Array.isArray(meta.children) ? meta.children : []) {
      const b = boxOf(child, stack);
      if (b) union = union ? union.union(b) : b.clone();
    }
    stack.delete(id);
    boxMemo.set(id, union);
    return union;
  };

  const visited = new Set<string>();
  const build = (meta: ReportAssemblyLevel, parent: string | undefined): AssemblyLevelPlan => {
    const id = meta.id;
    visited.add(id);
    const levelRows = rows
      .filter((r) => r.levelId === id || (parent === undefined && r.levelId === undefined))
      .filter((r) => leafKnown.has(r.part) || (levelMap.has(r.part) && r.part !== rootMeta.id));
    const plan = resolveRows(
      levelRows,
      meta.assemblySequence ?? (parent === undefined ? report.assemblySequence : undefined),
      (partId) => boxOf(partId),
    );
    const children = Array.isArray(meta.children) ? meta.children : [];
    const units: Record<string, AssemblyLevelPlan> = {};
    const parts: string[] = [];
    const leafIds: string[] = [];
    const addLeaf = (leaf: string): void => {
      if (!leafIds.includes(leaf)) leafIds.push(leaf);
    };
    for (const child of children) {
      const subMeta = levelMap.get(child);
      if (subMeta && child !== id && !visited.has(child)) {
        const sub = build(subMeta, id);
        units[child] = sub;
        for (const leaf of sub.leafIds) addLeaf(leaf);
      } else {
        parts.push(child);
        addLeaf(child);
      }
    }
    const level: AssemblyLevelPlan = {
      ...plan,
      id,
      ...(parent !== undefined ? { parent } : {}),
      children,
      parts,
      leafIds,
      units,
      hierarchical: true,
    };
    return level;
  };

  const root = build(rootMeta, undefined);
  const levels: AssemblyLevelPlan[] = [];
  const collect = (level: AssemblyLevelPlan): void => {
    levels.push(level);
    for (const child of Object.values(level.units)) collect(child);
  };
  collect(root);
  return { root, hierarchical: true, levels };
}

/**
 * Resolve the installation order and per-part motions.
 * The report's `assemblySequence` (declared or check-derived) is authoritative;
 * only a report that predates that field falls back to the removal-order
 * relation in `insertions[]` (marked `legacy` so the UI can say so).
 */
export function resolveAssemblyPlan(
  report: AssemblyCheckReportLike,
  nodeIds: readonly string[],
  boxes?: ReadonlyMap<string, THREE.Box3>,
): AssemblyPlan {
  const { root } = resolveAssemblyTree(report, nodeIds, boxes);
  return {
    source: root.source,
    steps: root.steps,
    unavailable: root.unavailable,
    issues: root.issues,
  };
}

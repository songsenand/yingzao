// Shared assembly-path data for the two consumers:
//   1. the exploded view (explode.ts / PartsPreview)
//   2. the assembly-step animation (AssemblyPlaybackView)
// One report field set (`insertions[]` + `assemblySequence`), one extraction
// function, so the two views cannot disagree about direction / span / phases.
import * as THREE from 'three';

/** One `insertions[]` row of the assembly check report (fields the client reads). */
export interface ReportInsertion {
  part: string;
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

export interface AssemblyCheckReportLike {
  insertions?: ReportInsertion[];
  printInPlace?: { a: string; b: string }[];
  assemblySequence?: ReportAssemblySequence;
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
  const known = new Set(nodeIds);
  const rows = (report.insertions ?? []).filter((r) => known.has(r.part));
  const motionById = new Map<string, MotionPath>();
  const unavailable: AssemblyPlan['unavailable'] = [];
  for (const r of rows) {
    const motion = motionFromInsertion(r, boxes?.get(r.part));
    if (motion) motionById.set(r.part, motion);
    else unavailable.push({ nodeId: r.part, verdict: r.verdict, ...(r.reason ? { reason: r.reason } : {}) });
  }
  const seq = report.assemblySequence;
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

// Exploded-view geometry, kept pure so it can be asserted without a DOM.
//
// 2026-11-29 rewrite. The first version moved every part along the vector from
// the ASSEMBLY BOUNDING-BOX CENTRE to the part at ONE uniform distance (1.15×
// the assembly radius). Two defects showed up on the DN100 ball valve:
//
//   1. the 455 mm handle pulls the bbox centre to x≈143 while the valve body sits
//      at x≈0, so almost every part's "outward" direction points the same way
//      (−X): the valve SLIDES instead of opening;
//   2. a uniform distance preserves the authored spacing, so a translation is not
//      an explosion — the packings on the stem stay piled, and big parts barely
//      clear the ones they mate with.
//
// The rule now: pick the BASE (largest part by box volume) and keep it at home;
// send each other part along the principal axis it deviates from the base on
// (X/Y/Z — snapped, so no diagonal drift); order the parts that share an
// axis+direction and give each enough displacement to clear its neighbour by a
// gap. Deterministic, so a screenshot at the same slider value is reproducible.
import * as THREE from 'three';

export interface ExplodeStep {
  /** Unit direction away from the base. Zero means the part stays. */
  dir: THREE.Vector3;
  /** Displacement at 100% (mm). */
  span: number;
}

export interface ExplodePartInput {
  /** World-space centre of the part's authored box. */
  centre: THREE.Vector3;
  /** World-space box size (mm). Absent: the part is treated as a point. */
  size?: THREE.Vector3;
}

/** A declared path from the assembly check: overrides the guessed direction/span. */
export interface ExplodeHint {
  /** Unit direction the part travels, in world space (the side it exits). */
  dir: THREE.Vector3;
  /** Displacement at 100% (mm). */
  span: number;
  /** Printed in place: one printed object, so it stays at home. */
  hold?: boolean;
  /** Bayonet: the part itself twists about this world axis before pulling. */
  twist?: { angleDeg: number; axisPoint: [number, number, number]; axisDir: [number, number, number] };
  /** Pre-travel along the axis before the twist/pull; negative = push in. */
  unseatMm?: number;
  /** The raw datum axis the unseat travels along (unit). */
  axis?: [number, number, number];
}

/** One row of the assembly check's `insertions` (the fields the preview uses). */
export interface CheckInsertionHint {
  part: string;
  verdict: string;
  axisWorld?: number[];
  clearedAt?: number;
  entrySides?: string[];
  removalDirection?: number[];
  unseatMm?: number;
  twist?: { angleDeg: number; axisPoint?: number[]; axisDir?: number[] };
}

/**
 * Declared-path hints for the explosion preview, in `names` order.
 *
 * Pure, so the mapping from a check report to an animation can be asserted
 * without a DOM. `free` and `blocked-until` both carry a direction and a clear
 * distance; a blocked/skipped row gets no hint (the geometric planner runs).
 * The span is floored by the part's own extent along the direction: a measured
 * clear distance of 0.5mm would otherwise move a 10mm part by 0.5mm and look
 * like nothing happened.
 */
export function hintsFromCheck(
  insertions: readonly CheckInsertionHint[],
  names: readonly string[],
  boxes: readonly THREE.Box3[],
  held: ReadonlySet<string>,
): (ExplodeHint | undefined)[] {
  const byName = new Map(insertions.map((i) => [i.part, i]));
  return names.map((name, index) => {
    if (held.has(name)) return { dir: new THREE.Vector3(), span: 0, hold: true };
    const ins = byName.get(name);
    if (!ins || (ins.verdict !== 'free' && ins.verdict !== 'blocked-until')) return undefined;
    if (typeof ins.clearedAt !== 'number') return undefined;
    let dir: THREE.Vector3 | null = null;
    if (Array.isArray(ins.removalDirection) && ins.removalDirection.length === 3) {
      dir = new THREE.Vector3(ins.removalDirection[0] ?? 0, ins.removalDirection[1] ?? 0, ins.removalDirection[2] ?? 0).normalize();
    } else if (Array.isArray(ins.axisWorld) && ins.axisWorld.length === 3) {
      const sign = ins.entrySides?.[0] === '-' ? -1 : 1;
      dir = new THREE.Vector3(ins.axisWorld[0] ?? 0, ins.axisWorld[1] ?? 0, ins.axisWorld[2] ?? 0)
        .multiplyScalar(sign).normalize();
    }
    if (!dir || dir.lengthSq() === 0) return undefined;
    const box = boxes[index];
    const size = box ? box.getSize(new THREE.Vector3()) : new THREE.Vector3();
    const extent = Math.abs(dir.x) * size.x + Math.abs(dir.y) * size.y + Math.abs(dir.z) * size.z;
    return {
      dir,
      span: Math.max(ins.clearedAt, extent),
      ...(Array.isArray(ins.axisWorld) && ins.axisWorld.length === 3
        ? { axis: [ins.axisWorld[0] ?? 0, ins.axisWorld[1] ?? 0, ins.axisWorld[2] ?? 0] as [number, number, number] }
        : {}),
      ...(typeof ins.unseatMm === 'number' ? { unseatMm: ins.unseatMm } : {}),
      ...(ins.twist && Array.isArray(ins.twist.axisPoint) && Array.isArray(ins.twist.axisDir)
        ? { twist: { angleDeg: ins.twist.angleDeg, axisPoint: ins.twist.axisPoint as [number, number, number], axisDir: ins.twist.axisDir as [number, number, number] } }
        : {}),
    };
  });
}

/** Axis picked for a part, and how far it should travel at 100%. */
const AXES = ['x', 'y', 'z'] as const;

/**
 * One step per part, in the same order as `parts`.
 *
 * @param centre assembly centre (only used to size the gap)
 * @param radius assembly bounding radius (only used to size the gap)
 */
export function planExplosion(
  centre: THREE.Vector3,
  radius: number,
  parts: readonly ExplodePartInput[],
  hints?: readonly (ExplodeHint | undefined)[],
): ExplodeStep[] {
  if (parts.length === 0) return [];
  const gap = Math.max(radius * 0.08, 1);

  // 1. The base: the largest part by box volume, index-stable on ties. It is the
  //    frame every other part is measured from — not the bbox centre, which an
  //    outlying handle can drag far away from the machine's core.
  const volume = (p: ExplodePartInput): number =>
    p.size ? Math.max(p.size.x, 0) * Math.max(p.size.y, 0) * Math.max(p.size.z, 0) : 0;
  let baseIndex = 0;
  for (let i = 1; i < parts.length; i++) if (volume(parts[i]!) > volume(parts[baseIndex]!)) baseIndex = i;
  const base = parts[baseIndex]!;

  // 2. Direction: the principal axis on which the part deviates from the base,
  //    signed by that deviation. Absolute comparison keeps the choice scale-free;
  //    snapping to an axis is what removes the diagonal drift.
  const steps: ExplodeStep[] = parts.map(() => ({ dir: new THREE.Vector3(), span: 0 }));
  const groups = new Map<string, { index: number; proj: number; half: number }[]>();
  parts.forEach((part, index) => {
    if (index === baseIndex) return;
    const rel = part.centre.clone().sub(base.centre);
    if (rel.lengthSq() < 1e-12) return; // exactly on the base: stays
    let axis: 'x' | 'y' | 'z' = 'x';
    for (const a of AXES) if (Math.abs(rel[a]) > Math.abs(rel[axis])) axis = a;
    const sign = Math.sign(rel[axis]);
    if (sign === 0) return;
    const dir = new THREE.Vector3();
    dir[axis] = sign;
    const key = `${axis}${sign > 0 ? '+' : '-'}`;
    const list = groups.get(key) ?? [];
    list.push({ index, proj: Math.abs(rel[axis]), half: (part.size?.[axis] ?? 0) / 2 });
    groups.set(key, list);
    steps[index] = { dir, span: 0 };
  });

  // 3. Order within an axis+direction and keep a gap between neighbours: the
  //    first part clears itself, each next one clears the previous part's far
  //    face. This is where a coaxial stack (four packings on a stem) separates.
  let maxProj = 0;
  let maxSpan = 0;
  for (const list of groups.values()) {
    list.sort((a, b) => (a.proj - b.proj) || (a.index - b.index));
    let cursor = -Infinity; // far face of the previous part, in base-relative mm
    for (const item of list) {
      // Every travelling part moves at least `half + gap`, so a part does not
      // just clear itself by a millimetre; neighbours get their own gap on top.
      const finalPos = Math.max(item.proj, cursor + gap) + item.half + gap;
      steps[item.index] = { dir: steps[item.index]!.dir, span: finalPos - item.proj };
      cursor = finalPos + item.half;
      maxProj = Math.max(maxProj, item.proj);
      maxSpan = Math.max(maxSpan, finalPos - item.proj);
    }
  }

  // A 43-part stack on one axis (the winder's shaft) would otherwise explode to
  // seven times the machine's own length. Cap the reach at 1.6× the assembly
  // diagonal and scale the whole plan: measured on the winder, 1.6 keeps the
  // overlaps at 7 pairs (the old uniform rule had 12) while 0.8 squeezed them to
  // 22 — the cap has to stop absurdity, not the separation itself.
  const cap = 2 * radius * 1.6;
  // Scaling the SPANS alone does not bound proj + span, so the factor is the one
  // that puts the farthest part's far end exactly on the cap.
  const factor = maxSpan > 0 ? Math.min(1, Math.max(0, (cap - maxProj) / maxSpan)) : 1;
  if (factor < 1) for (const step of steps) step.span *= factor;

  // Declared paths win over the guess. They are measured mm ("leave the
  // assembly envelope"), so they are NOT scaled by the self-length cap above:
  // the cap exists to stop the guess from flying 7× the machine, not to shrink
  // a distance the contract actually measured. A printed-in-place part stays.
  if (hints) {
    hints.forEach((hint, i) => {
      if (!hint || !steps[i]) return;
      if (hint.hold) {
        steps[i] = { dir: new THREE.Vector3(), span: 0 };
        return;
      }
      const dir = hint.dir.clone();
      if (dir.lengthSq() < 1e-12) return;
      steps[i] = { dir: dir.normalize(), span: Math.max(0, hint.span) };
    });
  }
  return steps;
}

/** Offset to add to the authored position. `factor` is 0..1. */
export function explodeOffset(step: ExplodeStep, factor: number): THREE.Vector3 {
  return step.dir.clone().multiplyScalar(step.span * factor);
}

/** U18: the user's last explode choice, persisted across stage entries. */
export interface ExplodePref {
  on: boolean;
  pct: number;
}

export const EXPLODE_PREF_KEY = 'cad.machineExplode';

/**
 * Parse the persisted pair. A corrupt/absent value is "off at 60" — the view's
 * own default — never an exception on a page load. `pct` is clamped because a
 * hand-edited localStorage entry must not produce a 10,000% explode.
 */
export function parseExplodePref(raw: string | null | undefined): ExplodePref {
  try {
    const value = JSON.parse(raw ?? 'null') as { on?: unknown; pct?: unknown } | null;
    const pct = typeof value?.pct === 'number' && Number.isFinite(value.pct) ? Math.max(0, Math.min(100, value.pct)) : 60;
    return { on: value?.on === true, pct };
  } catch {
    return { on: false, pct: 60 };
  }
}

export function serializeExplodePref(pref: ExplodePref): string {
  return JSON.stringify({ on: pref.on === true, pct: Math.max(0, Math.min(100, pref.pct)) });
}

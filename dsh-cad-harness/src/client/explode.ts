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
import { motionFromInsertion, type ReportInsertion } from './assembly-path.ts';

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
export type CheckInsertionHint = ReportInsertion;

/**
 * Declared-path hints for the explosion preview, in `names` order.
 *
 * Direction / span / twist / unseat come from the SAME `motionFromInsertion`
 * the assembly-step animation consumes — one path extraction, two views.
 * `names` are manifest node ids (the report's `part` field). Pure, so the
 * mapping from a check report to an animation can be asserted without a DOM.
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
    if (!ins) return undefined;
    const motion = motionFromInsertion(ins, boxes[index]);
    if (!motion) return undefined;
    return {
      dir: motion.dir.clone(),
      span: motion.span,
      ...(motion.axis ? { axis: motion.axis.toArray() as [number, number, number] } : {}),
      ...(motion.unseatMm !== undefined ? { unseatMm: motion.unseatMm } : {}),
      ...(motion.twist
        ? {
            twist: {
              angleDeg: motion.twist.angleDeg,
              axisPoint: motion.twist.axisPoint.toArray() as [number, number, number],
              axisDir: motion.twist.axisDir.toArray() as [number, number, number],
            },
          }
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
    // A measured clearance can leave a coaxial stack visually piled; pack the
    // declared boxes with padding so the exploded view is readable at 100%.
    packDeclaredGaps(parts, steps, hints, Math.max(radius * 0.14, 2));
  }
  return steps;
}

/**
 * Visual packing for declared paths: wrap each part in its authored AABB and
 * keep a padded gap between neighbours that travel in the same direction.
 *
 * The check's declared `span` answers "does the part leave its own envelope",
 * not "will two coaxial parts be readable on screen": parts that share a
 * direction often move by similar distances and stay piled. This pass treats
 * each part's box as a pack cell and pushes an overlapping neighbour further
 * out along the same direction by the smallest amount that clears the padded
 * box. It is a VISUAL rule only (the assembly check still owns the measured
 * path); parts without a declared hint, and groups without any hint, keep the
 * geometric planner (already packed with its own gap) untouched.
 */
function packDeclaredGaps(
  parts: readonly ExplodePartInput[],
  steps: ExplodeStep[],
  hints: readonly (ExplodeHint | undefined)[] | undefined,
  padding: number,
): void {
  if (!hints) return;
  const hinted = new Set<number>();
  hints.forEach((hint, i) => { if (hint && !hint.hold && steps[i]) hinted.add(i); });
  if (hinted.size === 0) return;

  const groups = new Map<string, number[]>();
  steps.forEach((step, i) => {
    if (step.dir.lengthSq() < 1e-12 || !parts[i]) return;
    const key = step.dir.toArray().map((v) => Math.round(v * 1000) / 1000).join(',');
    const list = groups.get(key) ?? [];
    list.push(i);
    groups.set(key, list);
  });

  type Interval = { min: number; max: number };
  const extent = (centre: THREE.Vector3, size: THREE.Vector3, n: THREE.Vector3): Interval => {
    const half = (Math.abs(n.x) * size.x + Math.abs(n.y) * size.y + Math.abs(n.z) * size.z) / 2;
    const mid = centre.dot(n);
    return { min: mid - half, max: mid + half };
  };
  const overlap = (a: Interval, b: Interval): boolean =>
    a.min < b.max - 1e-9 && a.max > b.min + 1e-9;

  for (const group of groups.values()) {
    if (group.length < 2 || !group.some((i) => hinted.has(i))) continue;
    // Sort along the travel direction by the AUTHORED position, nearest the
    // base first. The slider interpolates every span linearly, so final order
    // must equal assembled order: only then does a gap open monotonically
    // instead of closing and reopening. Sorting by `centre + span` put an
    // inner part with a large measured span (a pin at z 85..110, span 25) past
    // the lid it starts inside at home (z 107..110, span 3.5) — so the pin was
    // scheduled above the lid, and at 54% it was drawn piercing the plate.
    // Lateral overlap is checked below: parts that are laterally clear (the
    // planets around the sun, different levers, ...) are left alone — PADDING
    // is a gap along the pack axis, not an inflated box that pushes sideways.
    group.sort((a, b) => {
      const pa = parts[a]!.centre.dot(steps[a]!.dir);
      const pb = parts[b]!.centre.dot(steps[b]!.dir);
      return (pa - pb) || (a - b);
    });
    for (let ii = 0; ii < group.length; ii++) {
      const i = group[ii]!;
      const dir = steps[i]!.dir;
      const sizeI = parts[i]!.size ?? new THREE.Vector3();
      // Orthonormal lateral basis for this direction.
      const ref = Math.abs(dir.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(ref, dir).normalize();
      const v = new THREE.Vector3().crossVectors(dir, u).normalize();
      for (let jj = 0; jj < ii; jj++) {
        const j = group[jj]!;
        const sizeJ = parts[j]!.size ?? new THREE.Vector3();
        // Lateral overlap does not change while a part slides along dir.
        if (!overlap(extent(parts[i]!.centre, sizeI, u), extent(parts[j]!.centre, sizeJ, u))
          || !overlap(extent(parts[i]!.centre, sizeI, v), extent(parts[j]!.centre, sizeJ, v))) continue;
        // The moved box gets a padded interval along dir; push it just past the
        // far side of the already-placed neighbour.
        const iBase = extent(parts[i]!.centre, sizeI, dir);
        const jBase = extent(parts[j]!.centre, sizeJ, dir);
        const jFar = jBase.max + steps[j]!.span;
        const iNear = iBase.min + steps[i]!.span;
        const need = jFar + padding - iNear;
        if (need > 0) steps[i]!.span += need + 1e-6;
      }
    }
  }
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

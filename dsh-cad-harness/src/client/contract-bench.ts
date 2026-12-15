// The contract expressed as a PLACE, not as a table: one cell per part on the
// ground, one placard per cell.
//
// WHY A SECOND EXPRESSION. A check run has no geometry, so the viewport has
// always been the document (panel.ts `reportOnlyCard`). That document answers
// "which interface failed, by how much" — the question an auditor asks. It does
// NOT answer "which part is bad", which is the question a human asks first and
// which the table makes you reconstruct by scanning 16 rows and remembering
// which two of them name the same node.
//
// WHAT THIS MODULE IS. The part that can be silently wrong: the report → per-part
// verdict aggregation, and boxes → cells packing. It is pure (no three, no DOM,
// no i18n) so `accept-contract-bench.mjs` can assert it without a browser:
//   * every declared interface is counted against BOTH of its endpoints;
//   * an endpoint id (`blade.旋转轴`) belongs to the longest known node id;
//   * a node with no declared interface says so instead of reading as "pass";
//   * cells never overlap, are centred, and keep manifest order.
//
// The scene consumes `BenchPart[]` + `BenchPlan`; the placard text is the
// view's business, because a placard is pixels, not data.

/** The four things a placard can be coloured, named by meaning, not by hue. */
export type BenchTone = 'ok' | 'bad' | 'warn' | 'none';

/** The subset of `AssemblyCheckReport.results[]` this module reads. */
export interface BenchRow {
  interfaceId?: string;
  /** Endpoint id: `<nodeId>.<anchor>`. */
  a?: string;
  b?: string;
  check?: string;
  measured?: number;
  verdict?: string;
}

/** The subset of `AssemblyCheckReport.undeclared[]` this module reads. */
export interface BenchUndeclared {
  partA: string;
  partB: string;
  minDistance?: number;
  intersectionVolume?: number;
}

export interface BenchWarning {
  partId: string;
  messages: string[];
}

export interface BenchInput {
  rows?: BenchRow[];
  undeclared?: BenchUndeclared[];
  warnings?: BenchWarning[];
  /**
   * Node ids in MANIFEST order. The bench is a BOM read left-to-right, so the
   * order is the manifest's, never "sorted by verdict": a human comparing the
   * bench to the table row order must not have to re-learn the sequence.
   */
  order: string[];
  /** Display name + the version the RUN cited (absent = no geometry to draw). */
  meta: (id: string) => { name?: string; version?: string | null } | undefined;
}

/** One part, as the bench reads it. */
export interface BenchPart {
  id: string;
  name: string;
  /** The version the run verified — NOT the part's head (evidence pins it). */
  version: string | null;
  /** Declared interfaces that name this part at either end. */
  interfaces: number;
  pass: number;
  fail: number;
  skipped: number;
  intent: number;
  /** Adjacent pairs that touch without a declaration. */
  undeclared: number;
  warnings: string[];
  tone: BenchTone;
}

/**
 * Which node an endpoint id belongs to.
 *
 * Endpoints are `<nodeId>.<anchor>`, and a node id may itself contain dots in
 * principle, so the longest known id that is followed by a separator wins.
 * Falling back to `split('.')[0]` keeps a report row about a node the manifest
 * no longer carries attachable to SOMETHING (the bench then shows it with no
 * geometry) instead of silently dropping it — a contract that hides a part is
 * worse than one that shows it as orphaned.
 */
export function endpointOwner(endpoint: string, known: ReadonlySet<string>): string {
  let best = '';
  for (const id of known) {
    if (id.length > best.length && (endpoint === id || endpoint.startsWith(`${id}.`))) best = id;
  }
  if (best) return best;
  return endpoint.split('.')[0] ?? endpoint;
}

/** Verdict → tone. Anything not proven a pass is not green. */
function toneOf(p: Omit<BenchPart, 'tone'>): BenchTone {
  if (p.fail > 0) return 'bad';
  if (p.interfaces === 0 && p.undeclared === 0 && p.warnings.length === 0) return 'none';
  if (p.skipped > 0 || p.intent > 0 || p.undeclared > 0 || p.warnings.length > 0) return 'warn';
  return p.pass === p.interfaces ? 'ok' : 'warn';
}

/**
 * The report, read per part.
 *
 * Every id that appears anywhere in the report gets a row, even when the manifest
 * no longer has it: a part the check measured must not vanish from the bench
 * because someone retired it afterwards.
 */
export function benchParts(input: BenchInput): BenchPart[] {
  const rows = input.rows ?? [];
  const undeclared = input.undeclared ?? [];
  const warnings = input.warnings ?? [];

  // Endpoint resolution is against the MANIFEST's ids only, frozen here: an id
  // discovered in a report row must not become a prefix for the next row (an
  // orphaned `foo` must not swallow `foo.bar`).
  const manifestIds = new Set<string>(input.order);
  const resolved = rows.map((row) => ({
    row,
    a: row.a === undefined ? undefined : endpointOwner(row.a, manifestIds),
    b: row.b === undefined ? undefined : endpointOwner(row.b, manifestIds),
  }));

  // Union of ids, manifest order first, then first-appearance order for the rest.
  const seen: string[] = [...input.order];
  const known = new Set<string>(input.order);
  const add = (id: string | undefined): void => {
    if (!id || known.has(id)) return;
    known.add(id);
    seen.push(id);
  };
  for (const { a, b } of resolved) { add(a); add(b); }
  for (const u of undeclared) { add(u.partA); add(u.partB); }
  for (const w of warnings) add(w.partId);

  const byId = new Map<string, BenchPart>();
  for (const id of seen) {
    const meta = input.meta(id);
    byId.set(id, {
      id,
      name: meta?.name ?? id,
      version: meta?.version ?? null,
      interfaces: 0, pass: 0, fail: 0, skipped: 0, intent: 0,
      undeclared: 0,
      warnings: [],
      tone: 'none',
    });
  }
  const touch = (id: string | undefined): BenchPart | undefined => (id ? byId.get(id) : undefined);

  for (const { row, a, b } of resolved) {
    // BOTH ends are counted: an interface is a fact about two parts, and
    // counting only `a` is how a table makes one part look clean while it is
    // the `b` end of a violation.
    for (const part of [touch(a), touch(b)]) {
      if (!part) continue;
      part.interfaces++;
      if (row.verdict === 'pass') part.pass++;
      else if (row.verdict === 'skipped') part.skipped++;
      else if (row.verdict === 'intent-flag') part.intent++;
      else part.fail++;
    }
  }
  for (const u of undeclared) {
    for (const part of [touch(u.partA), touch(u.partB)]) {
      if (part) part.undeclared++;
    }
  }
  for (const w of warnings) {
    const part = touch(w.partId);
    if (part) part.warnings.push(...w.messages);
  }

  return seen.map((id) => {
    const p = byId.get(id)!;
    return { ...p, tone: toneOf(p) };
  });
}

// ---------------------------------------------------------------- the bench

/** A part's extent as the bench needs it: footprint on the ground + height. */
export interface BenchBox {
  id: string;
  w: number;
  d: number;
  h: number;
}

export interface BenchPlanOptions {
  /** Clear ground between two cells (mm). */
  gap?: number;
  /** The placard's footprint depth on the ground (mm). */
  plateDepth?: number;
  /** Ground between the part's footprint and its placard (mm). */
  plateGap?: number;
  /**
   * ONE placard width for every part. A placard sized to its part looked like a
   * ransom note (a 211 mm column got a 3× wider sign than a 26 mm clip) and made
   * the text size vary per part. Same plate, same type size, every cell.
   */
  plateW?: number;
  /** Stage width / height. The packing picks the row count closest to it. */
  aspect?: number;
  /** Smallest cell footprint, so a tiny part is not a needle in a wide gap. */
  minCell?: number;
}

export interface BenchCell {
  id: string;
  /** Position in the plan (manifest order) — the index into the input boxes. */
  index: number;
  /** Cell centre on the ground (mm), bench centred on the origin. */
  x: number;
  y: number;
  cellW: number;
  cellD: number;
  /** The part's own footprint centre (mm) — the mesh goes here. */
  partX: number;
  partY: number;
  plateW: number;
  plateH: number;
  /** Placard centre (mm); `partY` + plateGap + plateDepth/2. */
  plateY: number;
}

export interface BenchPlan {
  cells: BenchCell[];
  width: number;
  depth: number;
  rows: number;
}

const DEFAULTS: Required<BenchPlanOptions> = {
  gap: 10,
  plateDepth: 22,
  plateGap: 6,
  plateW: 96,
  aspect: 16 / 9,
  minCell: 26,
};
/** Placard height : width. Two lines of the same type size, plus a status bar. */
export const PLATE_ASPECT = 0.42;

/**
 * Lay the parts out on the ground.
 *
 * NOT one row. A 16-part machine spans ~1.2 m in a single row and ~80 mm deep,
 * and a stage that is wider than it is tall then spends 80% of its height on
 * nothing while the placards shrink to ~5 px of text. A shelf packing that
 * follows the stage's aspect ratio fills the frame, which is what makes the
 * placard text legible at the fit-all zoom.
 *
 * Rows run far → near (increasing y): the default camera looks from +x/+y, so
 * the first manifest row is the back of the bench and the last is the front —
 * the same top-to-bottom order the table reads in.
 */
export function planBench(boxes: BenchBox[], options: BenchPlanOptions = {}): BenchPlan {
  const o = { ...DEFAULTS, ...options };
  if (boxes.length === 0) return { cells: [], width: 0, depth: 0, rows: 0 };

  const cells = boxes.map((b, index) => {
    const plateW = o.plateW;
    const plateH = plateW * PLATE_ASPECT;
    return {
      index,
      id: b.id,
      partW: b.w,
      partD: b.d,
      // The cell must hold BOTH the part and its placard, hence the depth sum.
      cellW: Math.max(b.w, plateW, o.minCell) + o.gap,
      cellD: Math.max(b.d, o.minCell) + o.plateGap + o.plateDepth + o.gap,
      plateW,
      plateH,
    };
  });

  // Widths are long-first so a wide part does not leave a gap a narrow one
  // could have filled (a next-fit shelf pack, which is what a bench needs: rows
  // are read, so ragged right edges are the point).
  const order = [...cells].sort((a, b) => b.cellW - a.cellW || a.index - b.index);

  const pack = (targetW: number): { rows: (typeof cells)[]; width: number; depth: number } => {
    const rows: (typeof cells)[] = [];
    let row: typeof cells = [];
    let used = 0;
    for (const c of order) {
      if (row.length > 0 && used + c.cellW > targetW) {
        rows.push(row);
        row = [];
        used = 0;
      }
      row.push(c);
      used += c.cellW;
    }
    if (row.length) rows.push(row);
    const width = Math.max(...rows.map((r) => r.reduce((s, c) => s + c.cellW, 0)));
    const depth = rows.reduce((s, r) => s + Math.max(...r.map((c) => c.cellD)), 0);
    return { rows, width, depth };
  };

  // The candidate widths are the sums a greedy pack can actually produce; the
  // one whose bench aspect is closest (in log space, so 2× too wide and 2× too
  // tall are equally wrong) to the stage's wins.
  const candidates = new Set<number>();
  let running = 0;
  for (const c of order) { running += c.cellW; candidates.add(running); }
  let best: { rows: (typeof cells)[]; width: number; depth: number; err: number } | null = null;
  for (const targetW of candidates) {
    const packed = pack(targetW);
    if (packed.width <= 0 || packed.depth <= 0) continue;
    const err = Math.abs(Math.log((packed.width / packed.depth) / o.aspect));
    if (!best || err < best.err) best = { ...packed, err };
  }
  const rows = best!.rows;

  const totalDepth = best!.depth;
  const totalWidth = best!.width;
  const placed: BenchCell[] = [];
  let y = -totalDepth / 2;
  for (const row of rows) {
    const rowW = row.reduce((s, c) => s + c.cellW, 0);
    const rowD = Math.max(...row.map((c) => c.cellD));
    let x = -rowW / 2;
    for (const c of row) {
      const cx = x + c.cellW / 2;
      const cy = y + rowD / 2;
      // The part sits at the BACK of its cell, the placard in front of it, both
      // centred on x. The plate's centre is closer to the camera by half a
      // plate depth plus the gap.
      // The cell's back band holds the part, the front band its placard. The
      // plate's position is measured from the part's FRONT EDGE, not from its
      // centre: measuring from the centre put the sign inside a deep part
      // (a 120 mm-deep base swallowed its label up to the first 17 mm).
      const backBand = Math.max(0, c.cellD - o.plateGap - o.plateDepth - o.gap);
      const partY = cy - (c.cellD / 2) + backBand / 2;
      placed.push({
        id: c.id,
        index: c.index,
        x: cx,
        y: cy,
        cellW: c.cellW,
        cellD: c.cellD,
        partX: cx,
        partY,
        plateW: c.plateW,
        plateH: c.plateH,
        plateY: cy - (c.cellD / 2) + backBand + o.plateGap + o.plateDepth / 2,
      });
      x += c.cellW;
    }
    y += rowD;
  }

  // Manifest order in, manifest order out: the packing sorted internally.
  placed.sort((a, b) => a.index - b.index);
  return { cells: placed, width: totalWidth, depth: totalDepth, rows: rows.length };
}

/**
 * Part footprints at a uniform display scale — what the bench draws, not the
 * cell rectangles. Kept separate from `planBench` so a test can prove that the
 * things that MUST not clash (the parts' own bounding boxes) do not, rather
 * than trusting the cell math.
 */
export function partFootprints(plan: BenchPlan, boxes: BenchBox[], scale = 1): { id: string; x: number; y: number; w: number; d: number }[] {
  const out: { id: string; x: number; y: number; w: number; d: number }[] = [];
  for (const c of plan.cells) {
    const b = boxes[c.index];
    if (!b) continue;
    out.push({ id: c.id, x: c.partX, y: c.partY, w: b.w * scale, d: b.d * scale });
  }
  return out;
}

/**
 * Pairs of parts whose GROUND footprints intersect. The bench must return [].
 * Uses the part's own box (the "包装盒"), so a long shaft next to a small nut is
 * judged by the shaft's 76 mm, not by its cell.
 */
export function overlappingParts(plan: BenchPlan, boxes: BenchBox[], scale = 1): [string, string][] {
  const f = partFootprints(plan, boxes, scale);
  const out: [string, string][] = [];
  for (let i = 0; i < f.length; i++) {
    for (let j = i + 1; j < f.length; j++) {
      const a = f[i]!, b = f[j]!;
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.d + b.d) / 2) out.push([a.id, b.id]);
    }
  }
  return out;
}

export interface BenchFitOptions extends BenchPlanOptions {
  /** Footprint cap the bench must stay inside (mm): the "place" it is scaled to fill. */
  capW: number;
  capD: number;
}

/**
 * Uniformly scale the PARTS (placards and gaps stay fixed, so the type size is
 * constant) until the layout hits the footprint cap — "as large as it goes
 * without exceeding the cap". The parts keep their relative sizes (it is a
 * display scale, and the view prints it); only the arrangement grows.
 */
export function fitBench(boxes: BenchBox[], options: BenchFitOptions): { scale: number; plan: BenchPlan; fits: boolean } {
  const { capW, capD, ...rest } = options;
  const at = (s: number): BenchPlan => planBench(
    boxes.map((b) => ({ id: b.id, w: b.w * s, d: b.d * s, h: b.h * s })),
    rest,
  );
  const fits = (s: number): boolean => {
    const p = at(s);
    return p.width <= capW + 1e-6 && p.depth <= capD + 1e-6;
  };
  // Bracket the answer. A bench that is already too wide shrinks; a small one
  // doubles until it hits the cap.
  let lo = 1, hi = 2;
  if (!fits(1)) {
    hi = 1; lo = 0.5;
    for (let i = 0; i < 24 && !fits(lo); i++) { hi = lo; lo /= 2; }
  } else {
    for (let i = 0; i < 24 && fits(hi); i++) { lo = hi; hi *= 2; }
  }
  if (!fits(lo)) return { scale: lo, plan: at(lo), fits: false };
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  return { scale: lo, plan: at(lo), fits: true };
}

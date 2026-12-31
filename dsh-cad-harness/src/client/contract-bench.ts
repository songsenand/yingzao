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

/** Where the bench puts each part on the ground (cell centre + display scale).
 * Consumed by the assembly intro: the parts fly up from exactly this table. */
export interface BenchGroundCell {
  id: string;
  /** Part-cell centre (the visual centre the bench mesh is placed at). */
  x: number;
  y: number;
  /** The placard centre and plane size in the same display millimetres. */
  plateX?: number;
  plateY?: number;
  plateW?: number;
  plateH?: number;
}
/**
 * The square cut out of the parts bench as the ASSEMBLY TABLE. Coordinates are
 * the bench's own display millimetres (the bench layout is already scaled), and
 * the parts cells are packed around this square. The assembly view computes its
 * target scale from this square and the machine's real footprint.
 */
export interface BenchTable { x: number; y: number; side: number }
export interface BenchGroundLayout {
  scale: number;
  cells: BenchGroundCell[];
  /** Absent only for callers that predate the square table. */
  table?: BenchTable;
  /**
   * The unpadded work-site rectangle: the parts layout region plus the table.
   * Both views draw their ground and grid on this rectangle expanded by
   * `groundPadding(width, depth)`.
   */
  bounds?: { minX: number; maxX: number; minY: number; maxY: number };
}
/** Default area fraction of the parts-bench footprint reserved for 装配台. */
export const ASSEMBLY_TABLE_FRACTION = 1 / 7;
/** Grid padding around the work site, as a fraction of the site's longer side. */
export const GROUND_PADDING_FRACTION = 0.04;
export const GROUND_PADDING_MIN = 24;

/** Uniform padding around the site so the grid never looks like a bare plaza. */
export function groundPadding(width: number, depth: number): number {
  return Math.max(GROUND_PADDING_MIN, GROUND_PADDING_FRACTION * Math.max(width, depth));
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

// ------------------------------------------------- parts bench with a cut-out 装配台

export interface BenchTableFitOptions extends BenchFitOptions {
  /** Area fraction of the WHOLE work site occupied by the square table (default 1/7). */
  tableFraction?: number;
  /** Clear ground between the table and the part cells (display mm). */
  tableGap?: number;
}

export interface BenchTableFit {
  scale: number;
  plan: BenchPlan;
  table: BenchTable;
  fits: boolean;
  /** Unpadded work-site rectangle: parts layout region + table. */
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

type TableCellSpec = {
  index: number;
  id: string;
  partW: number;
  partD: number;
  cellW: number;
  cellD: number;
  plateW: number;
  plateH: number;
};

type FreeRect = { x: number; y: number; w: number; h: number };

/** The square at the upper-right corner of the bench footprint (default view: -x/+y). */
export function benchTableRect(width: number, depth: number, fraction = ASSEMBLY_TABLE_FRACTION): BenchTable {
  const side = Math.sqrt(Math.max(0, fraction) * Math.max(0, width) * Math.max(0, depth));
  return { x: -width / 2 + side / 2, y: depth / 2 - side / 2, side };
}

/**
 * Pack the parts around the square table at the upper-right of a W×D work
 * site. The L-shaped free region is split into two rectangles (below the
 * square, and beside it to the right) and packed with a MaxRects-style
 * free-rectangle packer so the cells use the L's area properly.
 */
function packBenchWithTable(
  boxes: BenchBox[],
  o: Required<BenchFitOptions> & { tableFraction: number; tableGap: number },
  scale: number,
): { plan: BenchPlan; table: BenchTable; ok: boolean } {
  const W = o.capW;
  const D = o.capD;
  const table = benchTableRect(W, D, o.tableFraction);
  const T = table.side;
  const g = o.tableGap;
  const aH = D - T - g;
  const bW = W - T - g;
  const bH = T + g;
  const cells: TableCellSpec[] = boxes.map((b, index) => {
    const partW = Math.max(b.w * scale, 0);
    const partD = Math.max(b.d * scale, 0);
    return {
      index,
      id: b.id,
      partW,
      partD,
      cellW: Math.max(partW, o.plateW, o.minCell) + o.gap,
      cellD: Math.max(partD, o.minCell) + o.plateGap + o.plateDepth + o.gap,
      plateW: o.plateW,
      plateH: o.plateW * PLATE_ASPECT,
    };
  });
  const emptyPlan = (): BenchPlan => ({ cells: [], width: W, depth: D, rows: 0 });
  if (aH < 0 || bW < 0 || bH < 0) return { plan: emptyPlan(), table, ok: false };
  // The two rectangles tile the L-shaped free region (the square plus the gap
  // under and to its right are excluded). They are disjoint; cells in one
  // never spill into the other.
  let free: FreeRect[] = [
    { x: -W / 2, y: -D / 2, w: W, h: aH },
    { x: -W / 2 + T + g, y: D / 2 - T - g, w: bW, h: bH },
  ];
  // Pack the hard (large) cells first; keep the sort deterministic.
  const order = [...cells].sort((a, b) =>
    Math.max(b.cellW, b.cellD) - Math.max(a.cellW, a.cellD)
    || b.cellW - a.cellW || b.cellD - a.cellD || a.index - b.index);
  const epic = 1e-7;
  const placed: { c: TableCellSpec; cx: number; cy: number }[] = [];
  for (const c of order) {
    let best: { r: FreeRect; score: [number, number, number, number] } | null = null;
    for (const r of free) {
      if (c.cellW > r.w + epic || c.cellD > r.h + epic) continue;
      const lw = r.w - c.cellW;
      const lh = r.h - c.cellD;
      const score: [number, number, number, number] = [Math.min(lw, lh), Math.max(lw, lh), lw * lh, r.y * 1e6 + r.x];
      if (!best
        || score[0] < best.score[0] - epic
        || (Math.abs(score[0] - best.score[0]) <= epic
          && (score[1] < best.score[1] - epic
            || (Math.abs(score[1] - best.score[1]) <= epic
              && (score[2] < best.score[2] - epic
                || (Math.abs(score[2] - best.score[2]) <= epic && score[3] < best.score[3] - epic)))))) {
        best = { r, score };
      }
    }
    if (!best) return { plan: emptyPlan(), table, ok: false };
    const used: FreeRect = { x: best.r.x, y: best.r.y, w: c.cellW, h: c.cellD };
    placed.push({ c, cx: used.x + c.cellW / 2, cy: used.y + c.cellD / 2 });
    const next: FreeRect[] = [];
    for (const r of free) {
      if (used.x >= r.x + r.w - epic || used.x + used.w <= r.x + epic
        || used.y >= r.y + r.h - epic || used.y + used.h <= r.y + epic) {
        next.push(r);
        continue;
      }
      if (used.x > r.x + epic) next.push({ x: r.x, y: r.y, w: used.x - r.x, h: r.h });
      if (used.x + used.w < r.x + r.w - epic) {
        next.push({ x: used.x + used.w, y: r.y, w: r.x + r.w - (used.x + used.w), h: r.h });
      }
      if (used.y > r.y + epic) next.push({ x: r.x, y: r.y, w: r.w, h: used.y - r.y });
      if (used.y + used.h < r.y + r.h - epic) {
        next.push({ x: r.x, y: used.y + used.h, w: r.w, h: r.y + r.h - (used.y + used.h) });
      }
    }
    // MaxRects prune: drop duplicates, then any rectangle contained in another
    // (keep the earlier one on exact ties).
    const seen = new Set<string>();
    const unique: FreeRect[] = [];
    for (const r of next) {
      const key = [r.x, r.y, r.w, r.h].map((v) => v.toFixed(4)).join(',');
      if (!seen.has(key)) { seen.add(key); unique.push(r); }
    }
    free = unique.filter((r, i) => !unique.some((q, j) => j !== i
      && r.x >= q.x - epic && r.y >= q.y - epic
      && r.x + r.w <= q.x + q.w + epic && r.y + r.h <= q.y + q.h + epic
      && (r.w * r.h < q.w * q.h - epic || j < i)));
  }
  const cellsOut: BenchCell[] = placed.map(({ c, cx, cy }) => {
    const backBand = Math.max(0, c.cellD - o.plateGap - o.plateDepth - o.gap);
    const partY = cy - c.cellD / 2 + backBand / 2;
    return {
      id: c.id, index: c.index, x: cx, y: cy, cellW: c.cellW, cellD: c.cellD,
      partX: cx, partY, plateW: c.plateW, plateH: c.plateH,
      plateY: cy - c.cellD / 2 + backBand + o.plateGap + o.plateDepth / 2,
    };
  });
  cellsOut.sort((a, b) => a.index - b.index);
  const rows = new Set(cellsOut.map((c) => c.y.toFixed(2))).size;
  return {
    plan: { cells: cellsOut, width: W, depth: D, rows },
    table,
    ok: cellsOut.length === boxes.length,
  };
}

/**
 * Reverse the site size from the parts layout region: the parts are laid out
 * in the familiar footprint cap `P = capW × capD`; the square table is then
 * added so that `A_site = A_parts + A_table` and
 * `A_table / A_site = tableFraction` (default 1/7). That gives
 *
 *   A_site  = P / (1 - f)
 *   A_table = P × f / (1 - f)
 *   table side = √(P × f / (1 - f))
 *
 * The site keeps the footprint's aspect ratio, the table sits flush in
 * its upper-right corner, and the parts are re-packed into the remaining L at
 * the largest display scale that fits. No fixed footprint or outside fallback.
 */
export function fitBenchWithTable(boxes: BenchBox[], options: BenchTableFitOptions): BenchTableFit {
  const o = {
    ...DEFAULTS,
    ...options,
    tableFraction: options.tableFraction ?? ASSEMBLY_TABLE_FRACTION,
    tableGap: options.tableGap ?? 14,
  } as Required<BenchFitOptions> & { tableFraction: number; tableGap: number };
  const fraction = Math.min(0.5, Math.max(0.01, o.tableFraction));
  if (boxes.length === 0) {
    return {
      scale: 1,
      plan: { cells: [], width: o.capW, depth: o.capD, rows: 0 },
      table: benchTableRect(o.capW, o.capD, fraction),
      fits: true,
      bounds: { minX: -o.capW / 2, maxX: o.capW / 2, minY: -o.capD / 2, maxY: o.capD / 2 },
    };
  }
  // The familiar 1000×capD footprint is the "零件排布区" (P); reverse the
  // site size so the table is f of the WHOLE site, not cut out of P:
  //   site = P / (1 - f), same aspect as P; table = f × site.
  // A very crowded bench whose fixed placard cells cannot fit the L at all
  // grows P (and therefore the site/table together) until they do; the ratio
  // A_site = A_parts + A_table still holds at every growth step.
  const k = 1 / Math.sqrt(1 - fraction);
  let baseW = o.capW;
  let baseD = o.capD;
  let last: { siteW: number; siteD: number; p: ReturnType<typeof packBenchWithTable>; scale: number } | null = null;
  for (let grow = 0; grow <= 8; grow++) {
    const siteW = baseW * k;
    const siteD = baseD * k;
    const siteOptions = { ...o, capW: siteW, capD: siteD, tableFraction: fraction };
    const at = (s: number) => packBenchWithTable(boxes, siteOptions, s);
    if (!at(1e-6).ok) {
      last = { siteW, siteD, p: at(1e-6), scale: 1e-6 };
      baseW *= 1.08;
      baseD *= 1.08;
      continue;
    }
    let lo = 1;
    let hi = 2;
    if (!at(1).ok) {
      hi = 1;
      lo = 0.5;
      for (let i = 0; i < 24 && !at(lo).ok; i++) { hi = lo; lo /= 2; }
    } else {
      for (let i = 0; i < 24 && at(hi).ok; i++) { lo = hi; hi *= 2; }
    }
    if (!at(lo).ok) lo = 1e-6;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid).ok) lo = mid; else hi = mid;
    }
    const p = at(lo);
    return {
      scale: lo, plan: p.plan, table: p.table, fits: p.ok,
      bounds: { minX: -siteW / 2, maxX: siteW / 2, minY: -siteD / 2, maxY: siteD / 2 },
    };
  }
  const lastSite = last!;
  return {
    scale: lastSite.scale, plan: lastSite.p.plan, table: lastSite.p.table, fits: false,
    bounds: { minX: -lastSite.siteW / 2, maxX: lastSite.siteW / 2, minY: -lastSite.siteD / 2, maxY: lastSite.siteD / 2 },
  };
}

// Acceptance for the contract bench's pure half (contract-bench.ts).
//
// The bench answers "which PART is bad" from an assembly-check report; the
// failure modes that matter are silent ones, so this asserts the two pieces
// that can be wrong without anyone noticing:
//   * the report → per-part aggregation (both endpoints, orphan ids, order);
//   * the boxes → cells packing (no overlap, inside the bench, aspect, order).
// No browser, no three, no DOM.
//
//   node scripts/accept-contract-bench.mjs
const {
  benchParts, endpointOwner, planBench, PLATE_ASPECT, fitBench, overlappingParts,
  fitBenchWithTable, ASSEMBLY_TABLE_FRACTION, groundPadding,
} =
  await import('../src/client/contract-bench.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

// ---------------------------------------------------------------- endpoints
{
  const known = new Set(['a', 'a.b', 'blade', 'motor']);
  check(endpointOwner('a.b.c', known) === 'a.b', 'the LONGEST known id owns an endpoint (a.b.c → a.b)');
  check(endpointOwner('a.x', known) === 'a', 'a shorter known id owns its own prefix (a.x → a)');
  check(endpointOwner('blade.旋转轴', known) === 'blade', 'an anchor may be CJK (blade.旋转轴 → blade)');
  check(endpointOwner('gone.anchor', known) === 'gone', 'an endpoint with no known node still belongs to something');
}

// ------------------------------------------------------------ aggregation
{
  const report = {
    rows: [
      // A pass between two parts: BOTH must be credited.
      { interfaceId: '1', a: 'base.top', b: 'arm.bottom', check: 'distance', verdict: 'pass', measured: 0 },
      // A hard violation whose `b` end is the victim, not the `a` end:
      // counting one side would leave `stage` looking green.
      { interfaceId: '2', a: 'arm.pin', b: 'stage.hole', check: 'distance', verdict: 'fail', measured: 0.4 },
      // A skipped row: declared, but not evaluable → yellow, not green.
      { interfaceId: '3', a: 'clip.edge', b: 'base.side', check: 'distance', verdict: 'skipped' },
    ],
    undeclared: [{ partA: 'stage', partB: 'column', minDistance: 0, intersectionVolume: 0 }],
    warnings: [{ partId: 'arm', messages: ['no datum on arm.bottom'] }],
    order: ['base', 'arm', 'stage', 'column', 'clip', 'idle'],
    meta: (id) => ({ name: { arm: '弯臂' }[id], version: /^(base|arm|stage)$/.test(id) ? `v-${id}` : null }),
  };
  const parts = benchParts(report);
  const by = Object.fromEntries(parts.map((p) => [p.id, p]));

  check(parts.length === 6, 'every manifest node gets a bench row, declared or not', `got ${parts.length}`);
  check(parts.map((p) => p.id).join(',') === 'base,arm,stage,column,clip,idle',
    'order is the MANIFEST order, not sorted by verdict');
  check(by.base.interfaces === 2 && by.base.pass === 1 && by.base.skipped === 1,
    'base: 2 interfaces (1 pass, 1 skipped from its b end)', JSON.stringify(by.base));
  check(by.arm.interfaces === 2 && by.arm.pass === 1 && by.arm.fail === 1 && by.arm.warnings.length === 1,
    'arm: both ends counted + warning attached', JSON.stringify(by.arm));
  check(by.stage.interfaces === 1 && by.stage.fail === 1 && by.stage.pass === 0,
    'stage: the FAILING row counts against its b end too', JSON.stringify(by.stage));
  check(by.stage.undeclared === 1 && by.column.undeclared === 1,
    'undeclared pair counts against both parts');
  check(by.idle.tone === 'none', 'a part with no interface reads as "none", not "pass"');
  check(by.idle.version === null && by.idle.name === 'idle', 'missing metadata: name=id, version=null');
  check(by.arm.name === '弯臂' && by.arm.version === 'v-arm', 'metadata (name, run-cited version) is carried');
  check(by.base.tone === 'warn', 'a skipped interface makes the part yellow');
  check(by.stage.tone === 'bad', 'a hard violation makes the part red');
  check(by.arm.tone === 'bad', 'red wins over yellow when both apply');
  check(by.column.tone === 'warn', 'an undeclared adjacency alone is yellow');
  check(by.clip.tone === 'warn' && by.clip.skipped === 1, 'skipped-only part is yellow');
}

// An endpoint for a node the manifest does not carry must still appear.
{
  const parts = benchParts({
    rows: [{ a: 'ghost.anchor', b: 'known.anchor', verdict: 'pass' }],
    order: ['known'],
    meta: () => ({}),
  });
  check(parts.length === 2, 'a report-only node is shown, not dropped');
  check(parts.some((p) => p.id === 'ghost' && p.version === null),
    'the orphan carries no version (so the view can say 无几何)');
}

// ------------------------------------------------------------- bench layout
{
  // Real footprints from examples/microscope5 (16 parts) — the case that made
  // "one row" impossible: ~8× size spread and a 16:9 stage.
  const boxes = [
    { id: 'camera-plate', w: 26, d: 26, h: 14.6 },
    { id: 'focus-knob-L', w: 8, d: 30, h: 30 },
    { id: 'focus-knob-R', w: 8, d: 30, h: 30 },
    { id: 'eyepiece-tube', w: 32, d: 32, h: 22 },
    { id: 'objective-mount', w: 40, d: 40, h: 45.1 },
    { id: 'pinion-block', w: 11.5, d: 44, h: 61 },
    { id: 'fine-focus-ring', w: 62, d: 62, h: 12 },
    { id: 'focus-pinion-shaft', w: 76, d: 22, h: 22 },
    { id: 'focus-carriage', w: 41, d: 80, h: 72 },
    { id: 'illuminator', w: 80, d: 40, h: 15 },
    { id: 'slide-clip', w: 7, d: 82, h: 3.3 },
    { id: 'body-tube', w: 34, d: 42, h: 118 },
    { id: 'stage', w: 110, d: 121, h: 46.5 },
    { id: 'base', w: 150, d: 120, h: 12 },
    { id: 'arm', w: 52, d: 35, h: 155 },
    { id: 'column', w: 56, d: 56, h: 211 },
  ];
  const plan = planBench(boxes, { aspect: 16 / 9 });

  check(plan.cells.length === boxes.length, 'one cell per part');
  check(plan.cells.every((c, i) => c.id === boxes[i].id && c.index === i),
    'manifest order survives the packing');
  check(new Set(plan.cells.map((c) => c.plateW)).size === 1,
    'every placard has the SAME width (one type size, one sign size)');
  check(plan.cells.every((c) => Math.abs(c.plateH - c.plateW * PLATE_ASPECT) < 1e-9),
    'placard aspect is the declared one');
  check(plan.cells.every((c) => c.plateY > c.partY), 'the placard sits in FRONT of its part (+y)');

  // No two cells overlap (inclusive edges: gap > 0 means strictly separated).
  let overlaps = 0;
  for (let i = 0; i < plan.cells.length; i++) {
    for (let j = i + 1; j < plan.cells.length; j++) {
      const a = plan.cells[i], b = plan.cells[j];
      const sepX = Math.max(a.x + a.cellW / 2, b.x + b.cellW / 2) - Math.min(a.x - a.cellW / 2, b.x - b.cellW / 2);
      const sepY = Math.max(a.y + a.cellD / 2, b.y + b.cellD / 2) - Math.min(a.y - a.cellD / 2, b.y - b.cellD / 2);
      // Row heights are uniform per row, so a shelf pair can share an x-range;
      // what must never happen is both ranges overlapping at once.
      const xOverlap = (a.x - a.cellW / 2) < (b.x + b.cellW / 2) && (b.x - b.cellW / 2) < (a.x + a.cellW / 2);
      const yOverlap = (a.y - a.cellD / 2) < (b.y + b.cellD / 2) && (b.y - b.cellD / 2) < (a.y + a.cellD / 2);
      if (xOverlap && yOverlap) overlaps++;
      if (sepX <= 0 && sepY <= 0) overlaps++;
    }
  }
  check(overlaps === 0, 'no two cells overlap on the ground', `${overlaps} overlapping pair(s)`);

  const insideX = plan.cells.every((c) => Math.abs(c.x) + c.cellW / 2 <= plan.width / 2 + 1e-6);
  const insideY = plan.cells.every((c) => Math.abs(c.y) + c.cellD / 2 <= plan.depth / 2 + 1e-6);
  check(insideX && insideY, 'every cell lies inside the reported bench extent');

  const aspect = plan.width / plan.depth;
  check(Math.abs(Math.log(aspect / (16 / 9))) < 0.45,
    'the packing follows the stage aspect (16:9)', `bench ${plan.width.toFixed(0)}×${plan.depth.toFixed(0)}mm, ratio ${aspect.toFixed(2)}`);
  check(plan.rows >= 2, '16 parts wrap into more than one row', `${plan.rows} rows`);

  // A single part is still a bench (no NaN from empty rows).
  // The parts' own bounding boxes must not intersect — cells not overlapping is
  // not the same promise as the parts not clashing.
  check(overlappingParts(plan, boxes).length === 0, 'no two PART FOOTPRINTS overlap (cell math ≠ part math)');

  // Scale-to-fill: a small bench grows until it hits the footprint cap, a big one
  // shrinks, and the result never exceeds the cap.
  const small = boxes.map((b) => ({ ...b, w: b.w / 10, d: b.d / 10 }));
  const grown = fitBench(small, { capW: 600, capD: 400, aspect: 3 / 2 });
  check(grown.scale > 1, 'a small bench is scaled UP to fill the cap', `×${grown.scale.toFixed(1)}`);
  check(grown.plan.width <= 600 + 1e-6 && grown.plan.depth <= 400 + 1e-6,
    'the filled bench stays inside the cap', `${grown.plan.width.toFixed(0)}×${grown.plan.depth.toFixed(0)}`);
  check(grown.plan.width >= 600 * 0.8 || grown.plan.depth >= 400 * 0.8,
    'it fills the cap (one axis within 20%)', `${grown.plan.width.toFixed(0)}×${grown.plan.depth.toFixed(0)}`);
  check(overlappingParts(grown.plan, small, grown.scale).length === 0,
    'scaling to fill keeps the part footprints disjoint');
  const crammed = fitBench(boxes, { capW: 60, capD: 60, aspect: 1 });
  check(crammed.fits === false || crammed.plan.width <= 60 + 1e-6, 'an impossible cap is reported, not silently exceeded');

  const one = planBench([{ id: 'x', w: 10, d: 10, h: 10 }]);
  check(one.cells.length === 1 && one.width > 0 && one.depth > 0, 'one part → one cell, positive extent');
  check(planBench([]).cells.length === 0, 'no parts → no cells (and no throw)');

  // The parts layout region stays the familiar 1000×640; the square table is
  // ADDED and the site is solved backwards so table/site = 1/7. The table sits
  // flush in the upper-right corner of the expanded site and the parts pack in
  // the remaining L. No cell may fall inside the square.
  const benchOpts = { aspect: 1000 / 640, capW: 1000, capD: 640, plateW: 96, plateDepth: 96 * 0.42 + 4 };
  const fitTable = fitBenchWithTable(boxes, benchOpts);
  const tt = fitTable.table;
  const k = 1 / Math.sqrt(1 - ASSEMBLY_TABLE_FRACTION);
  const siteW = 1000 * k;
  const siteD = 640 * k;
  const siteArea = siteW * siteD;
  const partsArea = 1000 * 640;
  const tableArea = siteArea * ASSEMBLY_TABLE_FRACTION;
  check(fitTable.fits && fitTable.plan.cells.length === boxes.length,
    'all parts are packed around the reserved table', `${fitTable.plan.cells.length}/${boxes.length}`);
  check(Math.abs(tt.side * tt.side - tableArea) < 1e-2
    && Math.abs(siteArea - tableArea - partsArea) < 1e-2,
  'site = parts layout + table and table = 1/7 of the whole site',
  `site=${Math.round(siteArea)} parts=${partsArea} table=${Math.round(tableArea)} side=${tt.side.toFixed(1)}`);
  check(Math.abs(fitTable.plan.width - siteW) < 1e-6 && Math.abs(fitTable.plan.depth - siteD) < 1e-6
    && Math.abs((fitTable.bounds.maxX - fitTable.bounds.minX) - siteW) < 1e-6,
  'the site is the 1000×640 layout region linearly scaled by 1/√(1−f)', `${siteW.toFixed(1)}×${siteD.toFixed(1)}`);
  check(Math.abs((tt.x - tt.side / 2) - (-siteW / 2)) < 1e-6
    && Math.abs((tt.y + tt.side / 2) - siteD / 2) < 1e-6,
  'the square is flush to the upper-right corner of the expanded site');
  const cellsInTable = fitTable.plan.cells.filter((c) =>
    c.x + c.cellW / 2 > tt.x - tt.side / 2 - 1e-6 && c.x - c.cellW / 2 < tt.x + tt.side / 2 + 1e-6
    && c.y + c.cellD / 2 > tt.y - tt.side / 2 - 1e-6 && c.y - c.cellD / 2 < tt.y + tt.side / 2 + 1e-6).length;
  check(cellsInTable === 0, 'no parts cell is cut by the assembly-table square', `${cellsInTable} cells overlap`);
  const cellOverlaps = fitTable.plan.cells.some((a, i) => fitTable.plan.cells.slice(i + 1).some((b) =>
    a.x - a.cellW / 2 < b.x + b.cellW / 2 - 1e-6 && b.x - b.cellW / 2 < a.x + a.cellW / 2 - 1e-6
    && a.y - a.cellD / 2 < b.y + b.cellD / 2 - 1e-6 && b.y - b.cellD / 2 < a.y + a.cellD / 2 - 1e-6));
  check(!cellOverlaps, 'cells in the L-shaped pack do not overlap each other');
  check(fitTable.plan.cells.every((c) =>
    c.x - c.cellW / 2 >= -siteW / 2 - 1e-6 && c.x + c.cellW / 2 <= siteW / 2 + 1e-6
    && c.y - c.cellD / 2 >= -siteD / 2 - 1e-6 && c.y + c.cellD / 2 <= siteD / 2 + 1e-6),
  'all cells stay inside the expanded site');
  check(overlappingParts(fitTable.plan, boxes, fitTable.scale).length === 0,
    'part footprints stay disjoint after the table cut');
  const t16 = fitBenchWithTable(boxes, { ...benchOpts, tableFraction: 1 / 6 });
  const t18 = fitBenchWithTable(boxes, { ...benchOpts, tableFraction: 1 / 8 });
  check(t16.table.side > tt.side && tt.side > t18.table.side,
    'the fraction can be tuned between 1/6 and 1/8', `${t16.table.side.toFixed(0)} > ${tt.side.toFixed(0)} > ${t18.table.side.toFixed(0)}`);
  check([1 / 6, 1 / 7, 1 / 8].every((f, i) => {
    const fit = [t16, fitTable, t18][i];
    return Math.abs(fit.table.side * fit.table.side / (fit.plan.width * fit.plan.depth) - f) < 1e-6;
  }), 'each tuned fraction is measured against its own whole site');
  const emptyTable = fitBenchWithTable([], { aspect: 1000 / 640, capW: 1000, capD: 640 });
  check(emptyTable.plan.cells.length === 0 && emptyTable.table.side > 0,
    'an empty bench still produces a valid table rectangle');
  // 55+ parts need more than the nominal site area for their fixed placard
  // cells; the site grows until the L can hold them, keeping the table ratio.
  const crowded = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, w: 70, d: 70, h: 10 }));
  const crowdedFit = fitBenchWithTable(crowded, benchOpts);
  check(crowdedFit.fits && crowdedFit.plan.cells.length === 60,
    'a crowded bench grows the site until every part fits');
  check(Math.abs(crowdedFit.table.side * crowdedFit.table.side / (crowdedFit.plan.width * crowdedFit.plan.depth) - 1 / 7) < 1e-6
    && crowdedFit.plan.width * crowdedFit.plan.depth > siteArea + 1,
  'the grown crowded site keeps table = 1/7 of the whole site');
  check(Math.abs(groundPadding(1000, 640) - 40) < 1e-9, 'ground padding is 4% of the longer side');
  check(groundPadding(200, 100) === 24, 'ground padding keeps a 24mm floor');
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);

#!/usr/bin/env node
// Local-focus acceptance: the parts+axis+anchor → station arithmetic, the page
// pixels, and the registered tool surface.
//
// Why this file exists (experiments/20261224_local_focus_experiment_report.md):
// the adopted scheme replaces "fixed 9-layer atlas" with an anchor computed
// from 1–3 selected parts' world bounding boxes. The three things that can go
// wrong silently are:
//   1. the anchor arithmetic (overlap centre vs union centre, 5% inset, the
//      degenerate span rule) — pure, checked against analytic numbers here;
//   2. the page actually shows the cut (holes are holes, the header is there,
//      the 3×3 cells are named) — checked by decoding the PNG;
//   3. the tool is reachable as cad_see action=section, accepts an explicit
//      station only for a known plane (stationMm), and the fixed fallback
//      `slice` still takes layers rather than coordinates.
//
// The worker half cuts a real synthetic cube (a hole-free 20mm box at z=10)
// and checks the rings are in world coordinates after a manifest translation.
//
//   node scripts/accept-section-anchor.mjs [--runtime <dir>]

import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

import { resolveRuntimeDir } from './lib/runtime-dir.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const argOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
process.env.DSH_CAD_PYTHON_ROOT = resolve(argOf('--runtime', resolveRuntimeDir(REPO)));
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cad-section-anchor-home-'));

const {
  anchorStation, fixedSliceStation, sectionCellDomain, renderSectionPage,
} = await import('../src/host/section-page.ts');
const { ensurePythonWorker, resetPythonWorker } = await import('../src/host/python-worker.ts');
const { registerCadTools } = await import('../src/host/tools.ts');
const { registerCadToolsWithSurfaces } = await import('../src/host/register-with-surfaces.ts');
const { saveVersion } = await import('../src/host/version.ts');
const { ensurePart, attachVersion } = await import('../src/host/parts.ts');
const { projectStores } = await import('../src/host/project.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

console.log('--- anchor arithmetic (§6.4) ---');
const boxes = [
  { id: 'a', min: [0, 0, 0], max: [10, 10, 10] },
  { id: 'b', min: [5, 5, 5], max: [15, 15, 15] },
];
check(anchorStation(boxes, ['a', 'b'], 'x', 'center').stationMm === 7.5,
    'center uses the OVERLAP midpoint (5..10 → 7.5)');
  check(anchorStation(boxes, ['a', 'b'], 'x', 'low').stationMm === 0.75,
    'low is the merged extent inset 5% (0 + 0.05·15)');
  check(anchorStation(boxes, ['a', 'b'], 'x', 'high').stationMm === 14.25,
    'high is the merged extent inset 5% (15 − 0.05·15)');
  check(anchorStation(boxes, ['a'], 'x', 'center').stationMm === 5,
    'only the SELECTED parts define the extent (a alone → 5)');
  const separated = [
    { id: 'a', min: [0, 0, 0], max: [10, 10, 10] },
    { id: 'b', min: [20, 20, 20], max: [30, 30, 30] },
  ];
  check(anchorStation(separated, ['a', 'b'], 'x', 'center').stationMm === 15,
    'no overlap → center is the UNION midpoint (15)');
  const thin = [{ id: 'shim', min: [4, 0, 0], max: [4.05, 10, 10] }];
  const deg = anchorStation(thin, ['shim'], 'x', 'low');
  check(deg.stationMm === 4.025 && deg.warnings.some((w) => w.code === 'degenerate_span'),
    'span < 0.1mm collapses to the centre with a degenerate_span warning');
  check(anchorStation(boxes, ['b'], 'z', 'low').stationMm === 5.5,
    'a single part low is its own 5% inset (5 + 0.05·10)');

console.log('--- fixed fallback layers and ROI cells ---');
const layerBbox = { min: [0, -10, 0], max: [100, 30, 40] };
check(fixedSliceStation(layerBbox, 'x', 1) === 10, 'layer 1 is 10% of the axis extent');
check(fixedSliceStation(layerBbox, 'x', 9) === 90, 'layer 9 is 90% of the axis extent');
const cellA1 = sectionCellDomain({ min: [0, 0, 0], max: [10, 10, 10] }, 'z', 'A1');
const cellC3 = sectionCellDomain({ min: [0, 0, 0], max: [10, 10, 10] }, 'z', 'C3');
check(Math.abs(cellA1.u0 + 0.4) < 1e-9 && Math.abs(cellA1.u1 - 3.2) < 1e-9
  && Math.abs(cellA1.v0 - 6.8) < 1e-9 && Math.abs(cellA1.v1 - 10.4) < 1e-9,
  'cell A1 is the top-left third of the padded domain',
  JSON.stringify(cellA1));
check(Math.abs(cellC3.u0 - 6.8) < 1e-9 && Math.abs(cellC3.u1 - 10.4) < 1e-9
  && Math.abs(cellC3.v0 + 0.4) < 1e-9 && Math.abs(cellC3.v1 - 3.2) < 1e-9,
  'cell C3 is the bottom-right third of the padded domain',
  JSON.stringify(cellC3));

console.log('--- page pixels ---');
// A 10×10 plate with a 2×2 hole: the cut must show material around a white hole,
// the header must be dark, and the page must be the contracted size.
const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
const hole = [[4, 4], [6, 4], [6, 6], [4, 6]];
const rendered = renderSectionPage({
  project: 'p', parts: ['plate'], axis: 'z', anchor: 'center', stationMm: 5,
  bbox: { min: [0, 0, 0], max: [10, 10, 10] },
  partsData: [{
    id: 'plate', color: [200, 30, 30], bboxMin: [0, 0, 0], bboxMax: [10, 10, 10],
    shells: [{ exterior: square, holes: [hole] }],
  }],
});
check(rendered.width === 1200 && rendered.height === 1716, 'page is 1200×1716');
check(rendered.cells.join(',') === 'A1,A2,A3,B1,B2,B3,C1,C2,C3', 'cells are A1..C3 in row-major order');
check(rendered.sectionEmpty === false, 'a non-empty cut is not reported empty');

function decodePng(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  let off = 8;
  const idat = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idat.push(png.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = 1 + width * 4;
  const pixel = (x, y) => {
    const i = y * stride + 1 + x * 4;
    return [raw[i], raw[i + 1], raw[i + 2]];
  };
  return { width, height, pixel };
}

const png = Buffer.from(rendered.png);
check(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
const img = decodePng(png);
check(img.width === 1200 && img.height === 1716, 'IHDR matches the returned size');

// Domain is the bbox padded 1.08× around its centre: [−0.4, 10.4].
const px = (u, v) => [Math.round(((u + 0.4) / 10.8) * 1200), 86 + Math.round(((10.4 - v) / 10.8) * 1200)];
const [hx, hy] = px(5, 5);
const [mx, my] = px(1, 1);
const holePixel = img.pixel(hx, hy);
const materialPixel = img.pixel(mx, my);
check(holePixel.every((c) => c > 240), 'the hole at the plate centre stays white', holePixel.join(','));
check(materialPixel[0] > 150 && materialPixel[1] < 90 && materialPixel[2] < 90,
  'material is filled with the part colour', materialPixel.join(','));
const header = img.pixel(600, 20);
check(header[0] < 60 && header[1] < 60 && header[2] < 60, 'header band is dark', header.join(','));

const exactPage = renderSectionPage({
  project: 'p', parts: ['plate'], axis: 'z', kind: 'exact', stationMm: 5,
  bbox: { min: [0, 0, 0], max: [10, 10, 10] },
  partsData: [{
    id: 'plate', color: [200, 30, 30], bboxMin: [0, 0, 0], bboxMax: [10, 10, 10],
    shells: [{ exterior: square, holes: [hole] }],
  }],
});
check(exactPage.sectionEmpty === false && exactPage.cells.length === 9,
  'an exact-station page renders the same cut and 3x3 grid without an anchor');

// ROI page: same polygons, main view exactly one cell (no 3x3 grid).
const roi = renderSectionPage({
  project: 'p', parts: ['plate'], axis: 'z', anchor: 'center', stationMm: 5,
  cell: 'B2',
  bbox: { min: [0, 0, 0], max: [10, 10, 10] },
  partsData: [{
    id: 'plate', color: [200, 30, 30], bboxMin: [0, 0, 0], bboxMax: [10, 10, 10],
    shells: [{ exterior: square, holes: [hole] }],
  }],
});
check(roi.cells.length === 0, 'ROI page has no 3x3 cell labels');
const roiImg = decodePng(Buffer.from(roi.png));
const roiHole = roiImg.pixel(600, 86 + 600);
check(roiHole.every((c) => c > 240), 'ROI B2 centres the hole as white', roiHole.join(','));
const roiA1 = renderSectionPage({
  project: 'p', parts: ['plate'], axis: 'z', anchor: 'center', stationMm: 5,
  cell: 'A1',
  bbox: { min: [0, 0, 0], max: [10, 10, 10] },
  partsData: [{
    id: 'plate', color: [200, 30, 30], bboxMin: [0, 0, 0], bboxMax: [10, 10, 10],
    shells: [{ exterior: square, holes: [hole] }],
  }],
});
const roiA1Img = decodePng(Buffer.from(roiA1.png));
const roiMaterial = roiA1Img.pixel(467, 553);
check(roiMaterial[0] > 150 && roiMaterial[1] < 90 && roiMaterial[2] < 90,
  'ROI A1 maps world (1,9) to material pixels', roiMaterial.join(','));

console.log('--- worker cut (world coordinates) ---');
const venvPython = process.platform === 'win32'
  ? join(process.env.DSH_CAD_PYTHON_ROOT, 'venv', 'Scripts', 'python.exe')
  : join(process.env.DSH_CAD_PYTHON_ROOT, 'venv', 'bin', 'python');
if (!existsSync(venvPython)) {
  console.log(`  SKIP no venv python at ${venvPython}`);
} else {
  function boxStl(size) {
    const h = size / 2;
    const v = [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
      [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]];
    const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
      [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const buf = Buffer.alloc(84 + 50 * 12);
    buf.write('section anchor fixture', 0);
    buf.writeUInt32LE(12, 80);
    let o = 84;
    for (const [i, j, k] of faces) {
      const a = v[i], b = v[j], c = v[k];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...n) || 1;
      for (const p of [n.map((x) => x / len), a, b, c]) for (const x of p) { buf.writeFloatLE(x, o); o += 4; }
      o += 2;
    }
    return buf;
  }
  const dir = await mkdtemp(join(tmpdir(), 'cad-section-worker-'));
  try {
    const stlPath = join(dir, 'box.stl');
    await writeFile(stlPath, boxStl(20));
    const outPath = join(dir, 'section.json');
    const solved = await (await ensurePythonWorker()).request('section_parts', {
      axis: 'z',
      stationMm: 0,
      outPath,
      parts: [{ id: 'box', path: stlPath, transform: { translate: [100, 0, 0] } }],
    });
    check(solved.sectionPartIds.includes('box'), 'worker returns a shell for the cut box');
    const data = JSON.parse(await (await import('node:fs/promises')).readFile(outPath, 'utf8'));
    const shells = data.sections.box;
    check(shells.length === 1, 'a box cut at mid-height is one shell');
    const ring = shells[0].exterior;
    const us = ring.map((p) => p[0]);
    const vs = ring.map((p) => p[1]);
    check(Math.min(...us) > 89.9 && Math.max(...us) < 110.1,
      'section x coordinates include the manifest translation (+100)', `${Math.min(...us)}..${Math.max(...us)}`);
    check(Math.min(...vs) > -10.1 && Math.max(...vs) < 10.1,
      'section y coordinates are the 20mm box extent', `${Math.min(...vs)}..${Math.max(...vs)}`);
  } finally {
    resetPythonWorker();
    await rm(dir, { recursive: true, force: true });
  }
}

console.log('--- tool surface ---');
const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); return () => {}; } },
  on: () => {}, effect: (fn) => fn(),
  reflect: { get: () => undefined },
};
registerCadTools(ctx, { toolScope: 'preset', presets: ['cad'] });
const tool = tools.get('render_section');
check(Boolean(tool), 'render_section is registered');
check(tool?.surface?.id === 'cad_see' && tool?.surface?.action === 'section',
  'render_section is exposed as cad_see action=section');
const params = tool?.parameters?.properties ?? {};
const required = Array.isArray(tool?.parameters?.required) ? tool.parameters.required : [];
check(['parts', 'axis'].every((k) => required.includes(k))
  && !required.includes('anchor') && !required.includes('stationMm'),
  'parts and axis are required; anchor and stationMm are alternative station rules');
const paramNames = Object.keys(params);
check(params.stationMm?.type === 'number',
  'the model can pass an exact stationMm for a known plane', paramNames.join(','));
check(!paramNames.some((n) => /^(coord|coordinate|atMm)$/i.test(n)),
  'the exact-plane entry is stationMm, not an ambiguous coordinate alias', paramNames.join(','));
const sliceTool = tools.get('render_slice');
check(Boolean(sliceTool), 'render_slice is registered');
check(sliceTool?.surface?.id === 'cad_see' && sliceTool?.surface?.action === 'slice',
  'render_slice is exposed as cad_see action=slice');
const sliceParams = sliceTool?.parameters?.properties ?? {};
const sliceRequired = Array.isArray(sliceTool?.parameters?.required) ? sliceTool.parameters.required : [];
check(['axis', 'layer'].every((k) => sliceRequired.includes(k)),
  'slice requires axis and layer');
check(!Object.keys(sliceParams).some((n) => /station|coord|atMm|mm$/i.test(n)),
  'the fixed fallback does not accept a numeric station either', Object.keys(sliceParams).join(','));

if (existsSync(venvPython)) {
  console.log('--- fixed slice / ROI tool actions ---');
  function boxStlAt(dx, dy, dz, cx, cy, cz) {
    const hx = dx / 2, hy = dy / 2, hz = dz / 2;
    const v = [
      [-hx + cx, -hy + cy, -hz + cz], [hx + cx, -hy + cy, -hz + cz],
      [hx + cx, hy + cy, -hz + cz], [-hx + cx, hy + cy, -hz + cz],
      [-hx + cx, -hy + cy, hz + cz], [hx + cx, -hy + cy, hz + cz],
      [hx + cx, hy + cy, hz + cz], [-hx + cx, hy + cy, hz + cz],
    ];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
      [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const buf = Buffer.alloc(84 + 50 * 12);
    buf.write('section slice/roi fixture', 0);
    buf.writeUInt32LE(12, 80);
    let o = 84;
    for (const [i, j, k] of f) {
      const a = v[i], b = v[j], c = v[k];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...n) || 1;
      for (const p of [n.map((x) => x / len), a, b, c]) for (const x of p) { buf.writeFloatLE(x, o); o += 4; }
      o += 2;
    }
    return buf;
  }

  const savedImages = [];
  const fixtureTools = new Map();
  const fixtureCtx = {
    tools: { register: (definition) => { fixtureTools.set(definition.name, definition); return () => {}; } },
    connection: { fetch: { register: () => (() => {}) } },
    attachments: {
      saveImages: async (images) => {
        savedImages.push(...images);
        return images.map((image, index) => ({ id: `img-${savedImages.length}-${index}`, ...image }));
      },
    },
    reflect: { get: () => undefined },
    on: () => () => {},
    effect: (fn) => { try { fn(); } catch { /* ignore */ } },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  };
  registerCadToolsWithSurfaces(fixtureCtx, {
    toolSurfaces: ['session', 'part', 'assembly', 'check', 'simulate', 'inspect', 'see', 'python', 'deliver'],
    hideLegacy: 'all',
  });
  const sessionTool = fixtureTools.get('cad_session');
  const seeTool = fixtureTools.get('cad_see');
  const workspace = join(process.env.DSH_HOME, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const exec = { agent: { session: { header: { id: 'section-fixture', cwd: workspace } } } };
  await sessionTool.execute({ action: 'init', args: JSON.stringify({ dir: workspace }) }, exec);
  const stores = projectStores(workspace);
  const partPlate = await ensurePart(stores.partStore, 'plate', 'section-fixture');
  const partMarker = await ensurePart(stores.partStore, 'marker', 'section-fixture');
  const vPlate = await saveVersion(stores.store, {
    stl: boxStlAt(80, 80, 10, 0, 0, 0), userIntent: 'plate for section fixture', partId: partPlate.id,
  });
  const vMarker = await saveVersion(stores.store, {
    stl: boxStlAt(4, 4, 4, 30, 30, 2), userIntent: 'marker for section fixture', partId: partMarker.id,
  });
  await attachVersion(stores.partStore, partPlate.id, vPlate);
  await attachVersion(stores.partStore, partMarker.id, vMarker);
  const manifest = {
    schemaVersion: 1, name: 'section fixture', unit: 'mm', up: 'z',
    root: {
      kind: 'assembly', id: 'root', name: 'root', interfaces: [],
      children: [
        { id: 'n_plate', name: 'plate', kind: 'part', version: vPlate, color: '#ff0000', transform: { translate: [0, 0, 0] } },
        { id: 'n_marker', name: 'marker', kind: 'part', version: vMarker, color: '#00ff00', transform: { translate: [0, 0, 0] } },
      ],
    },
  };
  mkdirSync(join(workspace, 'assembly'), { recursive: true });
  writeFileSync(join(workspace, 'assembly', 'assembly.json'), JSON.stringify(manifest, null, 2));

  const autoArgs = { parts: ['n_marker'], axis: 'z', anchor: 'center' };
  const auto = await seeTool.execute({ action: 'section', args: autoArgs }, exec);
  check(auto.status === 'ok' && auto.page === 'section_auto' && auto.mode === 'auto'
    && auto.stationMm === 2 && auto.cells.join(',') === 'A1,A2,A3,B1,B2,B3,C1,C2,C3',
  'cad_see section renders the AUTO page and echoes the station', JSON.stringify(auto).slice(0, 240));
  const autoAgain = await seeTool.execute({ action: 'section', args: autoArgs }, exec);
  check(autoAgain.file === auto.file, 'same section request reuses the same image path');
  const roi = await seeTool.execute({ action: 'section', args: { ...autoArgs, cell: 'a3' } }, exec);
  check(roi.status === 'ok' && roi.page === 'section_roi' && roi.mode === 'auto' && roi.cell === 'A3'
    && roi.stationMm === 2 && Array.isArray(roi.cells) && roi.cells.length === 0 && roi.file !== auto.file,
  'section + cell renders a 3x ROI page at the same station and normalizes the cell',
  JSON.stringify(roi).slice(0, 240));
  const roiImg = decodePng(await readFile(roi.file));
  const markerPixel = roiImg.pixel(650, 86 + 550);
  check(markerPixel[0] < 80 && markerPixel[1] > 150 && markerPixel[2] < 80,
    'ROI A3 centres the marker in its zoomed cell', markerPixel.join(','));
  const roiC1 = await seeTool.execute({ action: 'section', args: { ...autoArgs, cell: 'C1' } }, exec);
  const roiC1Img = decodePng(await readFile(roiC1.file));
  const c1Pixel = roiC1Img.pixel(600, 86 + 600);
  check(roiC1.status === 'ok' && c1Pixel[0] > 150 && c1Pixel[1] < 90 && c1Pixel[2] < 90,
    'ROI C1 shows plate material at its centre', `${roiC1.status} ${c1Pixel.join(',')}`);

  const exact = await seeTool.execute({
    action: 'section', args: { parts: ['n_marker'], axis: 'z', stationMm: 2.5 },
  }, exec);
  check(exact.status === 'ok' && exact.mode === 'exact' && exact.page === 'section_exact'
    && exact.stationMm === 2.5 && exact.anchor === undefined && exact.cells.length === 9,
  'section + stationMm cuts the known plane exactly, without an anchor',
  JSON.stringify(exact).slice(0, 260));
  const exactAgain = await seeTool.execute({
    action: 'section', args: { parts: ['n_marker'], axis: 'z', stationMm: 2.5 },
  }, exec);
  check(exactAgain.file === exact.file, 'same exact station reuses the same image path');
  const exactRoi = await seeTool.execute({
    action: 'section', args: { parts: ['n_marker'], axis: 'z', stationMm: 2.5, cell: 'a3' },
  }, exec);
  check(exactRoi.status === 'ok' && exactRoi.page === 'section_roi' && exactRoi.mode === 'exact'
    && exactRoi.cell === 'A3' && exactRoi.stationMm === 2.5,
  'exact station + cell keeps the mode and station on the ROI page',
  JSON.stringify(exactRoi).slice(0, 240));
  const bothStation = await seeTool.execute({
    action: 'section', args: { parts: ['n_marker'], axis: 'z', anchor: 'center', stationMm: 2.5 },
  }, exec);
  check(bothStation.status === 'error' && bothStation.error.code === 'invalid_station',
    'anchor + stationMm is rejected instead of silently choosing one',
    JSON.stringify(bothStation).slice(0, 200));
  let badStationError = null;
  try {
    await seeTool.execute({
      action: 'section', args: { parts: ['n_marker'], axis: 'z', stationMm: '2.5' },
    }, exec);
  } catch (e) { badStationError = e; }
  check(badStationError?.code === 'invalid-input' && /stationMm/.test(badStationError?.message ?? ''),
    'a non-numeric stationMm is rejected by the input contract',
    String(badStationError?.message ?? 'no error'));
  const outside = await seeTool.execute({
    action: 'section', args: { parts: ['n_marker'], axis: 'z', stationMm: 50 },
  }, exec);
  check(outside.status === 'ok' && outside.stationMm === 50 && outside.sectionEmpty === true
    && outside.warnings.some((w) => w.code === 'station_outside_assembly'),
  'a station outside the assembly warns instead of looking like a valid cut',
  JSON.stringify(outside).slice(0, 240));

  const fixed = await seeTool.execute({ action: 'slice', args: { axis: 'z', layer: 1 } }, exec);
  check(fixed.status === 'ok' && fixed.page === 'section_fixed' && fixed.mode === 'fixed'
    && fixed.sliceLabel === 'Z1' && fixed.stationMm === -4 && fixed.cells.length === 9
    && JSON.stringify(fixed.sectionPartIds) === '["n_plate"]',
  'slice layer 1 cuts the 10% layer and labels it Z1', JSON.stringify(fixed).slice(0, 260));
  const fixedAgain = await seeTool.execute({ action: 'slice', args: { axis: 'z', layer: 1 } }, exec);
  check(fixedAgain.file === fixed.file, 'same fixed slice request reuses the same image path');
  const fixedRoi = await seeTool.execute({ action: 'slice', args: { axis: 'z', layer: 6, cell: 'C1' } }, exec);
  check(fixedRoi.status === 'ok' && fixedRoi.page === 'section_roi' && fixedRoi.mode === 'fixed'
    && fixedRoi.sliceLabel === 'Z6' && fixedRoi.stationMm === 1 && fixedRoi.cell === 'C1'
    && fixedRoi.cells.length === 0,
  'fixed slice + cell renders a fixed-based ROI page', JSON.stringify(fixedRoi).slice(0, 260));

  const badLayer = await seeTool.execute({ action: 'slice', args: { axis: 'z', layer: 10 } }, exec);
  check(badLayer.status === 'error' && badLayer.error.code === 'invalid_layer',
    'slice layer outside 1..9 is an invalid_layer error', JSON.stringify(badLayer).slice(0, 200));
  const badCell = await seeTool.execute({ action: 'section', args: { ...autoArgs, cell: 'D9' } }, exec);
  check(badCell.status === 'error' && badCell.error.code === 'invalid_cell',
    'section cell outside A1..C3 is an invalid_cell error', JSON.stringify(badCell).slice(0, 200));
  const badParts = await seeTool.execute({ action: 'section', args: { parts: ['n_marker', 'n_marker'], axis: 'z', anchor: 'center' } }, exec);
  check(badParts.status === 'error' && badParts.error.code === 'invalid_parts',
    'duplicate part ids stay an invalid_parts error', JSON.stringify(badParts).slice(0, 200));
  const unknownPart = await seeTool.execute({ action: 'section', args: { parts: ['nope'], axis: 'z', anchor: 'center' } }, exec);
  check(unknownPart.status === 'error' && unknownPart.error.code === 'unknown_part',
    'unknown part ids stay an unknown_part error', JSON.stringify(unknownPart).slice(0, 200));
  check(savedImages.length >= 5 && savedImages.every((i) => i.mediaType === 'image/png'),
    'each successful section/slice/ROI attaches a PNG', String(savedImages.length));
} else {
  console.log(`  SKIP tool fixture (no venv python at ${venvPython})`);
}

resetPythonWorker();
await rm(process.env.DSH_HOME, { recursive: true, force: true });

console.log(`\naccept-section-anchor: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

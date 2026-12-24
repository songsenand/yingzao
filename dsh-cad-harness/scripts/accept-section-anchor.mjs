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
//   3. the tool is reachable as cad_see action=section and does NOT accept a
//      free numeric station from the model.
//
// The worker half cuts a real synthetic cube (a hole-free 20mm box at z=10)
// and checks the rings are in world coordinates after a manifest translation.
//
//   node scripts/accept-section-anchor.mjs [--runtime <dir>]

import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

const { anchorStation, renderSectionPage } = await import('../src/host/section-page.ts');
const { ensurePythonWorker, resetPythonWorker } = await import('../src/host/python-worker.ts');
const { registerCadTools } = await import('../src/host/tools.ts');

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
check(['parts', 'axis', 'anchor'].every((k) => required.includes(k)),
  'parts, axis and anchor are required');
const paramNames = Object.keys(params);
check(!paramNames.some((n) => /station|coord|atMm|mm$/i.test(n)),
  'the model cannot pass a numeric station on the main path', paramNames.join(','));

console.log(`\naccept-section-anchor: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

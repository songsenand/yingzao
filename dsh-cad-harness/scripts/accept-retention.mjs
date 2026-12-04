// Acceptance for check_retention: the geometric "can this part be pulled out?"
// check. The geometry lives in python/cad_worker/worker.py (op_retention); this
// test proves the TOOL path (version resolution, transforms, ground) and the two
// answers that matter:
//
//   * a cube sealed inside a hollow shell cannot travel 5mm in ANY direction
//     → verdict "blocked" (a positive lock, geometrically);
//   * a cube standing beside the shell is free → verdict "free" (nothing holds it).
//
// Fixture: v001 = 12mm shell with an 8mm cubic cavity (2mm walls, inner cube sits
// with 2mm clearance each way; at 2.5mm of travel it overlaps the wall, so the
// first block must land in 2..3mm). v002 = 4mm cube at the origin. v003 = 4mm cube
// at x=30.
//
//   node scripts/accept-retention.mjs

import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRuntimeDir } from './lib/runtime-dir.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const localRuntime = resolveRuntimeDir(REPO);
if (!process.env.DSH_CAD_PYTHON_ROOT?.trim() && existsSync(join(localRuntime, 'venv'))) {
  process.env.DSH_CAD_PYTHON_ROOT = localRuntime;
}

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

/** Triangles of a cube centred at (cx,cy,cz); `invert` flips the winding (a cavity). */
function cubeTriangles(cx, cy, cz, s, invert = false) {
  const h = s / 2;
  const v = [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]]
    .map(([x, y, z]) => [x + cx, y + cy, z + cz]);
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return faces.map(([i, j, k]) => (invert ? [v[i], v[k], v[j]] : [v[i], v[j], v[k]]));
}

/** Binary STL from a triangle soup. */
function stl(triangles) {
  const buf = Buffer.alloc(84 + 50 * triangles.length);
  buf.write('retention fixture', 0);
  buf.writeUInt32LE(triangles.length, 80);
  let o = 84;
  for (const [a, b, c] of triangles) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((x) => x / len);
    buf.writeFloatLE(n[0], o); buf.writeFloatLE(n[1], o + 4); buf.writeFloatLE(n[2], o + 8);
    for (const p of [a, b, c]) {
      buf.writeFloatLE(p[0], o + 12); buf.writeFloatLE(p[1], o + 16); buf.writeFloatLE(p[2], o + 20);
      o += 12;
    }
    o += 14;
  }
  return buf;
}

const root = await mkdtemp(join(tmpdir(), 'retention-accept-'));
await mkdir(join(root, 'cad-data', 'versions', 'v001'), { recursive: true });
await mkdir(join(root, 'cad-data', 'versions', 'v002'), { recursive: true });
await mkdir(join(root, 'cad-data', 'versions', 'v003'), { recursive: true });
await writeFile(join(root, 'cad-data', 'versions', 'v001', 'model.stl'),
  stl([...cubeTriangles(0, 0, 0, 12), ...cubeTriangles(0, 0, 0, 8, true)]));
await writeFile(join(root, 'cad-data', 'versions', 'v002', 'model.stl'), stl(cubeTriangles(0, 0, 0, 4)));
await writeFile(join(root, 'cad-data', 'versions', 'v003', 'model.stl'), stl(cubeTriangles(30, 0, 0, 4)));

const { registerCadTools } = await import('../src/host/tools.ts');
const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined }, on: () => {},
};
registerCadTools(ctx);
const exec = { agent: { session: { header: { id: `retention-${process.pid}-${Date.now()}`, cwd: root } } } };
const call = async (name, args) => {
  const def = tools.get(name);
  if (!def) throw new Error(`tool ${name} is not registered`);
  return def.execute(args, exec);
};
await call('init_project', { dir: root });

check(tools.has('check_retention'), 'check_retention is registered');

const report = await call('check_retention', {
  parts: [
    { name: 'shell', versionId: 'v001' },
    { name: 'inner', versionId: 'v002' },
    { name: 'outside', versionId: 'v003' },
  ],
  ground: ['shell'],
  travelMm: 5,
  stepMm: 0.5,
});
const row = (name) => (report.parts ?? []).find((p) => p.name === name) ?? {};
const inner = row('inner');
const outside = row('outside');
const shell = row('shell');

check(report.travelMm === 5 && report.stepMm === 0.5, 'travel and step are echoed', `${report.travelMm}/${report.stepMm}`);
check(shell.verdict === 'ground', 'a ground part is not tested', String(shell.verdict));
check(inner.verdict === 'retained', 'a part sealed in a cavity is retained', String(inner.verdict));
check((inner.freeDirections ?? []).length === 0, 'it has no free direction', String((inner.freeDirections ?? []).length));
check(inner.tested >= 6, 'at least the six world axes were tried', String(inner.tested));
const firstBlock = inner.blocked?.[0] ?? {};
check(typeof firstBlock.atMm === 'number' && firstBlock.atMm > 2 && firstBlock.atMm < 3,
  'the first block lands in the 2mm cavity gap', String(firstBlock.atMm));
check(firstBlock.by === 'shell', 'the report names the part that blocks it', String(firstBlock.by));

check(outside.verdict === 'free', 'a part beside the shell is free', String(outside.verdict));
check((outside.freeDirections ?? []).length > 0, 'and its free direction is reported', JSON.stringify(outside.freeDirections?.[0]));
check((report.freeParts ?? []).includes('outside') && !(report.freeParts ?? []).includes('inner'),
  'freeParts lists exactly the parts with no lock', JSON.stringify(report.freeParts));

let threw = false;
try { await call('check_retention', { parts: [{ versionId: 'v001' }] }); } catch { threw = true; }
check(threw, 'one part is refused (a part alone cannot be held or escape)');

threw = false;
try { await call('check_retention', { parts: [{ versionId: 'v001' }, { versionId: 'nope' }] }); } catch { threw = true; }
check(threw, 'an unknown version is refused');

console.log(failures === 0 ? '\nOK' : `\nFAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);

// Acceptance for check_retention: the geometric "can this part be pulled out?"
// check. Geometry lives in python/cad_worker/worker.py (op_retention); this test
// proves the TOOL path (version resolution, transforms, ground) and the three
// answers that matter:
//
//   * a cube sealed inside a hollow shell cannot travel 5mm in ANY direction
//     → verdict "retained", and it stays in `core` (geometry cannot take it apart);
//   * a cube beside the shell is free → verdict "free";
//   * a cube under a removable lid is blocked at t=0 but becomes free once the lid
//     is removed → it appears LATER in `sequence`, which is the transitivity that
//     "blocked by a free part" has to get right.
//
// Fixtures are plain cube soups: v001 = 12mm shell with an 8mm cavity (2mm walls);
// v002 = 4mm cube; v003 = 4mm cube at x=30; v010..v014 = an open-top box built
// from a floor + four walls (separate ground parts); v005 = its lid at z=8..10.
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

/** Triangles of a cube of size s centred at (cx,cy,cz); `invert` flips the winding (a cavity). */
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
const versions = {
  v001: [...cubeTriangles(0, 0, 0, 12), ...cubeTriangles(0, 0, 0, 8, true)], // sealed shell
  v002: cubeTriangles(0, 0, 0, 4),                                          // the cube under test
  v003: cubeTriangles(30, 0, 0, 4),                                         // far away, free
  v004: cubeTriangles(0, 0, 4, 4),                                          // sits on the floor, z=2..6
  v010: cubeTriangles(0, 0, -1, 2),                                         // floor  z=-2..0
  v011: cubeTriangles(-5, 0, 3, 2),                                         // wall x=-6..-4, z=-2..8
  v012: cubeTriangles(5, 0, 3, 2),                                          // wall x=4..6
  v013: cubeTriangles(0, -5, 3, 2),                                         // wall y=-6..-4
  v014: cubeTriangles(0, 5, 3, 2),                                          // wall y=4..6
  v005: cubeTriangles(0, 0, 9, 2),                                          // lid  z=8..10
};
for (const [id, tris] of Object.entries(versions)) {
  await mkdir(join(root, 'cad-data', 'versions', id), { recursive: true });
  await writeFile(join(root, 'cad-data', 'versions', id, 'model.stl'), stl(tris));
}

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

// ── scenario 1: sealed cavity vs. a free cube ───────────────────────────────
const sealed = await call('check_retention', {
  parts: [
    { name: 'shell', versionId: 'v001' },
    { name: 'inner', versionId: 'v002' },
    { name: 'outside', versionId: 'v003' },
  ],
  ground: ['shell'],
  travelMm: 5,
  stepMm: 0.5,
});
const rowOf = (report, name) => (report.parts ?? []).find((p) => p.name === name) ?? {};
const inner = rowOf(sealed, 'inner');
const outside = rowOf(sealed, 'outside');

check(sealed.travelMm === 5 && sealed.stepMm === 0.5, 'travel and step are echoed', `${sealed.travelMm}/${sealed.stepMm}`);
check(rowOf(sealed, 'shell').verdict === 'ground', 'a ground part is not tested', String(rowOf(sealed, 'shell').verdict));
check(inner.verdict === 'retained', 'a part sealed in a cavity is retained', String(inner.verdict));
check((inner.freeDirections ?? []).length === 0, 'it has no free direction', String((inner.freeDirections ?? []).length));
check(inner.tested >= 6, 'at least the six world axes were tried', String(inner.tested));
const firstBlock = inner.blocked?.[0] ?? {};
check(typeof firstBlock.atMm === 'number' && firstBlock.atMm > 2 && firstBlock.atMm < 3,
  'the first block lands in the 2mm cavity gap', String(firstBlock.atMm));
check(firstBlock.by === 'shell', 'the report names the part that blocks it', String(firstBlock.by));
check((sealed.core ?? []).includes('inner'), 'it stays in core (nothing can take it out)', JSON.stringify(sealed.core));
check(outside.verdict === 'free', 'a part beside the shell is free', String(outside.verdict));
check((outside.freeDirections ?? []).length > 0, 'and its free direction is reported', JSON.stringify(outside.freeDirections?.[0]));
check((sealed.freeParts ?? []).includes('outside') && !(sealed.freeParts ?? []).includes('inner'),
  'freeParts lists exactly the parts with no lock', JSON.stringify(sealed.freeParts));
check(sealed.status === 'fail' && (sealed.unacceptedFree ?? []).includes('outside'),
  'a free part that is not accepted fails the run', `${sealed.status}/${JSON.stringify(sealed.unacceptedFree)}`);
check(typeof sealed.runId === 'string' && /^r\d+$/.test(sealed.runId), 'the check is persisted as a run', String(sealed.runId));

const sealedAccepted = await call('check_retention', {
  parts: [
    { name: 'shell', versionId: 'v001' },
    { name: 'inner', versionId: 'v002' },
    { name: 'outside', versionId: 'v003' },
  ],
  ground: ['shell'],
  acceptedFree: ['outside'],
  travelMm: 5,
  stepMm: 0.5,
});
check(sealedAccepted.status === 'pass', 'accepting the free part turns it into a pass', String(sealedAccepted.status));
check(sealedAccepted.runId !== sealed.runId, 'each check gets its own run id', `${sealed.runId} vs ${sealedAccepted.runId}`);

// ── scenario 2: blocked now, free after the lid is removed ──────────────────
const boxed = await call('check_retention', {
  parts: [
    { name: 'floor', versionId: 'v010' },
    { name: 'wall-x-', versionId: 'v011' },
    { name: 'wall-x+', versionId: 'v012' },
    { name: 'wall-y-', versionId: 'v013' },
    { name: 'wall-y+', versionId: 'v014' },
    { name: 'lid', versionId: 'v005' },
    { name: 'boxed', versionId: 'v004' },
  ],
  ground: ['floor', 'wall-x-', 'wall-x+', 'wall-y-', 'wall-y+'],
  travelMm: 5,
  stepMm: 0.5,
});
const boxedRow = rowOf(boxed, 'boxed');
const lidRow = rowOf(boxed, 'lid');
const seq = boxed.sequence ?? [];
check(boxedRow.verdict === 'retained', 'the boxed cube is blocked while the lid is on', String(boxedRow.verdict));
check(boxedRow.removableAtStep === 1, 'it becomes removable at step 1', String(boxedRow.removableAtStep));
check(lidRow.verdict === 'free' && lidRow.removableAtStep === 0, 'the lid comes off first', `${lidRow.verdict}/${lidRow.removableAtStep}`);
check(seq[0]?.name === 'lid' && seq[1]?.name === 'boxed', 'the sequence is lid then boxed', JSON.stringify(seq.map((s) => s.name)));
check((boxed.core ?? []).length === 0, 'the boxed assembly comes fully apart', JSON.stringify(boxed.core));
check(boxed.status === 'fail', 'the unaccepted free parts fail the boxed run', String(boxed.status));
check(JSON.stringify(boxed.unacceptedFree) === JSON.stringify(['lid']),
  'only the part free in the assembled pose needs a declared mechanism (the rest are held by it)',
  JSON.stringify(boxed.unacceptedFree));

const boxedAccepted = await call('check_retention', {
  parts: [
    { name: 'floor', versionId: 'v010' },
    { name: 'wall-x-', versionId: 'v011' },
    { name: 'wall-x+', versionId: 'v012' },
    { name: 'wall-y-', versionId: 'v013' },
    { name: 'wall-y+', versionId: 'v014' },
    { name: 'lid', versionId: 'v005' },
    { name: 'boxed', versionId: 'v004' },
  ],
  ground: ['floor', 'wall-x-', 'wall-x+', 'wall-y-', 'wall-y+'],
  acceptedFree: ['lid'],
  travelMm: 5,
  stepMm: 0.5,
});
check(boxedAccepted.status === 'pass', 'accepting the lid (which holds the cube) makes the run pass', String(boxedAccepted.status));
check((seq[1]?.removedBefore ?? []).includes('lid'), 'the sequence records what was removed before', JSON.stringify(seq[1]?.removedBefore));

// ── refusals ────────────────────────────────────────────────────────────────
let threw = false;
try { await call('check_retention', { parts: [{ versionId: 'v001' }] }); } catch { threw = true; }
check(threw, 'one part is refused (a part alone cannot be held or escape)');

threw = false;
try { await call('check_retention', { parts: [{ versionId: 'v001' }, { versionId: 'nope' }] }); } catch { threw = true; }
check(threw, 'an unknown version is refused');

console.log(failures === 0 ? '\nOK' : `\nFAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);

// Acceptance for the two 2026-12-05 "same mesh, author's $fn" fixes.
//
// WHAT WENT WRONG (observed in a 26-minute, 68-round pot-saucer session):
//
//   1. `-D '$fn=64'` outranks every assignment in the file, so a model that
//      wrote `$fn = 240;` was still tessellated at 64 chords. On a Ø252 part
//      that is a ~12mm chord; the 3mm wall and a tangent fillet collapsed into
//      slivers.
//   2. Those slivers were dropped by the TS parser (`parseBinaryStl`) but kept
//      by the Python worker (`trimesh.load`), so the SAME version reported
//      "1 body, watertight" from generate_part and "273 bodies, not watertight"
//      plus a phantom 0.032mm wall from measure. The agent then spent ~15
//      minutes writing throwaway STL scanners, and rebuilt the geometry 4 times.
//
// WHAT IS ASSERTED HERE:
//
//   A. a source-level `$fn = 240;` reaches the mesh (240-gon, not 64);
//   B. a source WITHOUT `$fn` still gets the 64 default;
//   C. `normalizeStl` drops a zero-area facet and is byte-identical otherwise;
//   D. end to end, generate's triangle count == measure's triangle count on a
//      saved version (the invariant that broke).
//
//   node --experimental-strip-types scripts/accept-mesh-truth.mjs

import { existsSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRuntimeDir } from './lib/runtime-dir.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const localRuntime = resolveRuntimeDir(REPO);
if (!process.env.DSH_CAD_PYTHON_ROOT?.trim() && existsSync(join(localRuntime, 'venv'))) {
  process.env.DSH_CAD_PYTHON_ROOT = localRuntime;
}

const { registerCadTools } = await import('../src/host/tools.ts');
const { compileStlOnly } = await import('../src/host/compile.ts');
const { normalizeStl, parseBinaryStl, parseBinaryStlWithStats } = await import('../src/host/mesh.ts');

const captured = [];
const noop = () => {};
const ctx = {
  tools: { register: (def) => { captured.push(def); return { dispose: noop }; } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined }, on: noop,
  logger: { info: noop, warn: noop, error: noop, debug: noop },
};
registerCadTools(ctx);
const tools = new Map(captured.map((d) => [d.name, d]));

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const root = await mkdtemp(join(tmpdir(), 'cad-mesh-truth-'));
const exec = { agent: { session: { header: { id: `mesh-truth-${process.pid}-${Date.now()}`, cwd: root } } } };
const call = async (name, args) => {
  const def = tools.get(name);
  if (!def) throw new Error(`${name} not registered`);
  return def.execute(args, exec);
};

/** Vertices on one circle of a cylinder: z within 1e-3 of `z`, radius within 1e-2 of `r`. */
function ringSides(bytes, r, z) {
  const mesh = parseBinaryStl(bytes);
  const v = mesh.vertProperties;
  let n = 0;
  for (let i = 0; i < v.length; i += 3) {
    const [x, y, zz] = [v[i], v[i + 1], v[i + 2]];
    if (Math.abs(zz - z) <= 1e-3 && Math.abs(Math.hypot(x, y) - r) <= 1e-2) n++;
  }
  return n;
}

await call('init_project', { dir: root });

// ---- A. the author's $fn is honored -------------------------------------
const fine = await call('generate_part', {
  scadCode: '$fn = 240;\ncylinder(r=10, h=5);',
  userIntent: 'fn 240 honoured', views: ['iso'],
});
const fineStl = new Uint8Array(await readFile(join(root, 'cad-data', 'versions', fine.versionId, 'model.stl')));
const fineSides = ringSides(fineStl, 10, 0);
check(fine.saved === true, 'generate saves the $fn=240 part', String(fine.saved));
check(fineSides === 240, 'a source-level $fn = 240; reaches the mesh (240-gon)', `${fineSides}-gon`);

// ---- B. the 64 default still applies when the source is silent ------------
const plain = await call('generate_part', {
  scadCode: 'cylinder(r=10, h=5);',
  userIntent: 'fn default', views: ['iso'],
});
const plainStl = new Uint8Array(await readFile(join(root, 'cad-data', 'versions', plain.versionId, 'model.stl')));
const plainSides = ringSides(plainStl, 10, 0);
check(plainSides === 64, 'a source without $fn still gets the 64 default', `${plainSides}-gon`);

// ---- C. normalizeStl: drop the sliver, keep everything else --------------
const baseStl = new Uint8Array((await compileStlOnly('cube([10,10,10], center=true);')).stl);
const baseCount = new DataView(baseStl.buffer, baseStl.byteOffset, baseStl.byteLength).getUint32(80, true);
// Append one facet whose first two vertices are the SAME point: zero area, and
// after vertex dedup a triangle with a repeated index — the shape that split
// one body into 273.
const withSliver = new Uint8Array(baseStl.byteLength + 50);
withSliver.set(baseStl);
const dv = new DataView(withSliver.buffer);
dv.setUint32(80, baseCount + 1, true);
let off = 84 + baseCount * 50;
for (const p of [[0, 0, 0], [0, 0, 0], [0, 0, 0], [10, 0, 0]]) {
  dv.setFloat32(off, p[0], true);
  dv.setFloat32(off + 4, p[1], true);
  dv.setFloat32(off + 8, p[2], true);
  off += 12;
}

const stats = parseBinaryStlWithStats(withSliver);
check(stats.triangles === baseCount + 1, 'the sliver is in the file', `${stats.triangles}`);
check(stats.degenerate === 1, 'parseBinaryStlWithStats counts the zero-area facet', String(stats.degenerate));
check(stats.mesh.triVerts.length / 3 === baseCount, 'parseBinaryStl drops it', `${stats.mesh.triVerts.length / 3} of ${stats.triangles}`);

const cleaned = normalizeStl(withSliver);
check(cleaned.dropped === 1, 'normalizeStl reports the drop', String(cleaned.dropped));
check(cleaned.triangles === baseCount, 'normalizeStl keeps the valid triangles', `${cleaned.triangles}`);
check(parseBinaryStl(cleaned.stl).triVerts.length / 3 === baseCount, 'the normalized STL parses back to the same count');

const untouched = normalizeStl(baseStl);
check(untouched.dropped === 0, 'a clean mesh drops nothing', String(untouched.dropped));
check(Buffer.compare(Buffer.from(untouched.stl), Buffer.from(baseStl)) === 0, 'a clean mesh is byte-identical');

// ---- D. the invariant: generate and measure see ONE mesh -----------------
const m = await call('measure', { versionId: fine.versionId, kind: 'part' });
check(m.triangles === fine.triangles, 'generate and measure report the same triangle count', `${fine.triangles} vs ${m.triangles}`);
check(m.bodies === 1, 'the saved $fn=240 part is one body', String(m.bodies));
check(m.watertight === true, 'the saved $fn=240 part is watertight', String(m.watertight));

console.log(failures === 0 ? '\nOK' : `\nFAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);

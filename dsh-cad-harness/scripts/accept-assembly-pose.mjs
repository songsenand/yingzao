#!/usr/bin/env node
// Acceptance: whole-machine still re-render and the extra pose view in review.
//
// The machine screenshot's caption carries pose + hidden/isolated + explodePct;
// `cad_see action=assembly` must turn those back into the same picture, and
// `review_visual` must accept a pose as an EXTRA view without weakening the
// top+iso delivery gate.
//
//   node scripts/accept-assembly-pose.mjs

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cad-assembly-pose-'));
process.env.DSH_CAD_PYTHON = 'off';
const { registerCadToolsWithSurfaces } = await import('../src/host/register-with-surfaces.ts');
const { saveVersion } = await import('../src/host/version.ts');
const { ensurePart, attachVersion } = await import('../src/host/parts.ts');
const { projectStores } = await import('../src/host/project.ts');
const { beginRun } = await import('../src/host/runs.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

function boxStl(dx, dy, dz, cx = 0, cy = 0, cz = 0) {
  const hx = dx / 2, hy = dy / 2, hz = dz / 2;
  const v = [[-hx + cx, -hy + cy, -hz + cz], [hx + cx, -hy + cy, -hz + cz], [hx + cx, hy + cy, -hz + cz], [-hx + cx, hy + cy, -hz + cz],
    [-hx + cx, -hy + cy, hz + cz], [hx + cx, -hy + cy, hz + cz], [hx + cx, hy + cy, hz + cz], [-hx + cx, hy + cy, hz + cz]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
    [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const buf = Buffer.alloc(84 + 50 * 12);
  buf.write('assembly pose fixture', 0);
  buf.writeUInt32LE(12, 80);
  let off = 84;
  for (const [i, j, k] of f) {
    const a = v[i], b = v[j], c = v[k];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...n) || 1;
    for (const p of [n.map((x) => x / len), a, b, c]) for (const x of p) { buf.writeFloatLE(x, off); off += 4; }
    off += 2;
  }
  return buf;
}

const savedImages = [];
const tools = new Map();
const ctx = {
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } },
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
registerCadToolsWithSurfaces(ctx, {
  toolSurfaces: ['session', 'part', 'assembly', 'check', 'simulate', 'inspect', 'see', 'python', 'deliver'],
  hideLegacy: 'all',
});
const session = tools.get('cad_session');
const see = tools.get('cad_see');
const workspace = join(process.env.DSH_HOME, 'workspace');
mkdirSync(workspace, { recursive: true });
const exec = { agent: { session: { header: { id: 'assembly-pose', cwd: workspace } } } };
await session.execute({ action: 'init', args: JSON.stringify({ dir: workspace }) }, exec);
const stores = projectStores(workspace);
const partA = await ensurePart(stores.partStore, 'base', 'assembly-pose');
const partB = await ensurePart(stores.partStore, 'tower', 'assembly-pose');
const vA = await saveVersion(stores.store, { stl: boxStl(40, 40, 10, 0, 0, 5), userIntent: 'base', partId: partA.id });
const vB = await saveVersion(stores.store, { stl: boxStl(10, 10, 30, 0, 0, 25), userIntent: 'tower', partId: partB.id });
await attachVersion(stores.partStore, partA.id, vA);
await attachVersion(stores.partStore, partB.id, vB);
const manifest = {
  schemaVersion: 1, name: 'assembly pose fixture', unit: 'mm', up: 'z',
  root: {
    kind: 'assembly', id: 'root', name: 'root', interfaces: [],
    children: [
      { id: 'n_base', name: 'base', kind: 'part', version: vA, color: '#ff0000', transform: { translate: [0, 0, 0] } },
      { id: 'n_tower', name: 'tower', kind: 'part', version: vB, color: '#0000ff', transform: { translate: [0, 0, 0] } },
    ],
  },
};
mkdirSync(join(workspace, 'assembly'), { recursive: true });
writeFileSync(join(workspace, 'assembly', 'assembly.json'), JSON.stringify(manifest, null, 2));
const pose = {
  frame: 'world-z-up', unit: 'mm', eye: [0, 0, 100], target: [0, 0, 10], up: [0, 1, 0],
  fovDeg: 45, projection: 'persp', aspect: 1.2,
};

console.log('--- whole-machine re-render ---');
const before = savedImages.length;
const assembly = await see.execute({
  action: 'assembly',
  args: {
    pose, explodePct: 60, hiddenParts: ['n_tower'],
    section: { plane: { normal: [0, 1, 0], pointMm: [0, 0, 0], keep: 'positive' } },
    imgSize: 300,
  },
}, exec);
check(assembly.status === 'ok', 'cad_see assembly returns ok', JSON.stringify(assembly).slice(0, 200));
check(assembly.width === 360 && assembly.height === 300, 'pose.aspect sets width; imgSize is height', `${assembly.width}×${assembly.height}`);
check(JSON.stringify(assembly.visiblePartIds) === '["n_base"]' && JSON.stringify(assembly.hiddenPartIds) === '["n_tower"]',
  'hidden node is omitted and named in the reply', JSON.stringify(assembly.visiblePartIds));
check(assembly.plane?.keep === 'positive' && assembly.plane?.normal?.[1] === 1,
  'the resolved world plane is echoed', JSON.stringify(assembly.plane));
check(assembly.explodePct === 60, 'the explode percentage is echoed', String(assembly.explodePct));
check(savedImages.length === before + 1 && savedImages[before]?.mediaType === 'image/png',
  'the still is attached as an image');
check(typeof assembly.file === 'string' && readFileSync(assembly.file).length > 100,
  'the still is written to the render cache');

const second = await see.execute({ action: 'assembly', args: { pose, explodePct: 60, hiddenParts: ['n_tower'], section: { plane: { normal: [0, 1, 0], pointMm: [0, 0, 0], keep: 'positive' } }, imgSize: 300 } }, exec);
check(second.file === assembly.file, 'the same state reuses the same image path');

const isolated = await see.execute({ action: 'assembly', args: { pose, isolated: 'tower', imgSize: 300 } }, exec);
check(JSON.stringify(isolated.visiblePartIds) === '["n_tower"]' && isolated.isolated === 'n_tower',
  'isolated shows only the named node', JSON.stringify(isolated.visiblePartIds));

const exploded = await see.execute({ action: 'assembly', args: { pose, explodePct: 100, imgSize: 300 } }, exec);
check(exploded.status === 'ok' && exploded.visiblePartIds.length === 2,
  'a 100% explode still renders every visible part');

// The panel consumes the assembly check report's insertion hints; the host
// re-render must follow the same path without crashing on a real report shape.
writeFileSync(join(workspace, 'assembly', 'assembly-check-report.json'), JSON.stringify({
  schema: 'assembly-check-report/v1',
  insertions: [{ part: 'n_tower', verdict: 'free', clearedAt: 30, removalDirection: [0, 1, 0] }],
  printInPlace: [],
}, null, 2));
const hinted = await see.execute({ action: 'assembly', args: { pose, explodePct: 100, imgSize: 300 } }, exec);
check(hinted.status === 'ok' && hinted.visiblePartIds.length === 2,
  'a check report with insertion hints still renders the exploded machine', JSON.stringify(hinted).slice(0, 160));

const unknown = await see.execute({ action: 'assembly', args: { pose, hiddenParts: ['nope'] } }, exec);
check(unknown.status === 'error' && unknown.error?.code === 'unknown_part',
  'an unknown hidden node is a structured error', JSON.stringify(unknown).slice(0, 160));
const badPose = await see.execute({ action: 'assembly', args: { pose: { eye: [0, 0], target: [0, 0, 0], up: [0, 1, 0] } } }, exec)
  .then(() => '').catch((e) => String(e?.message ?? e));
check(/pose is not a valid ViewPose/.test(badPose), 'a malformed pose is refused with the field named', badPose.slice(0, 160));

console.log('--- static assembly run source ---');
const writer = await beginRun(stores.runStore, { kind: 'assembly', title: 'assembly pose run' });
await writer.part('base', boxStl(40, 40, 10, 0, 0, 5), { translate: [0, 0, 0] });
await writer.part('tower', boxStl(10, 10, 30, 0, 0, 25), { translate: [0, 0, 0] });
const run = await writer.commit({ status: 'pass', summary: 'static assembly fixture', sourceVersionIds: [vA, vB] });
const runStill = await see.execute({
  action: 'assembly',
  args: { runId: run.id, pose, explodePct: 60, hiddenParts: ['tower'], imgSize: 300 },
}, exec);
check(runStill.status === 'ok' && runStill.source === 'run' && runStill.runId === run.id,
  'a static assembly run can be re-rendered by runId', JSON.stringify(runStill).slice(0, 160));
check(JSON.stringify(runStill.visiblePartIds) === '["base"]' && JSON.stringify(runStill.hiddenPartIds) === '["tower"]',
  'run part names drive visibility and are echoed', JSON.stringify(runStill.visiblePartIds));
const both = await see.execute({ action: 'assembly', args: { runId: run.id, manifestPath: 'assembly/assembly.json', pose } }, exec)
  .then(() => '').catch((e) => String(e?.message ?? e));
check(/cannot be combined with manifestPath/.test(both), 'runId and manifestPath are mutually exclusive', both.slice(0, 160));

console.log('--- review_visual: extra pose view keeps the gate ---');
const beforeReview = savedImages.length;
const review = await see.execute({
  action: 'review',
  args: {
    items: [{ versionId: vA, note: 'checked the base top and iso: no notch or slot' }],
    pose,
    imgSize: 300,
  },
}, exec);
check(review?.reviewed?.[0]?.views?.includes('top') && review?.reviewed?.[0]?.views?.includes('iso'),
  'top and iso remain required and present', JSON.stringify(review?.reviewed?.[0]?.views));
check(review?.reviewed?.[0]?.views?.some((v) => v.startsWith('pose-')), 'the extra pose view is rendered and named', JSON.stringify(review?.reviewed?.[0]?.views));
const record = JSON.parse(readFileSync(join(stores.store.root, 'versions', vA, 'visual-review.json'), 'utf8'));
check(Array.isArray(record.poses) && record.poses.length === 1,
  'the visual-review record keeps the reviewed pose', JSON.stringify(record.poses?.length));
check(record.images.filter((i) => i.view.startsWith('pose-')).length === 1, 'the pose image is recorded');
check(savedImages.length === beforeReview + 3, 'top + iso + pose are attached', String(savedImages.length - beforeReview));

console.log(`\naccept-assembly-pose: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

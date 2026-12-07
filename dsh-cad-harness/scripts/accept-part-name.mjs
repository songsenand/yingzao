// Acceptance for the part-name convention (2026-12-07).
//
// The `@` menu made `PartEntry.name` a string a person reads before any id.
// This checks the three places that matter:
//   1. the validator itself (what is a name, what is a machine artefact);
//   2. the write gate (create/generate/import/merge/library/rename refuse it);
//   3. the rename path (same part id, same versions; collision and retired
//      parts are refused).
//
//   node scripts/accept-part-name.mjs
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = await mkdtemp(join(tmpdir(), 'cad-part-name-home-'));
const WORK = await mkdtemp(join(tmpdir(), 'cad-part-name-work-'));
const PROJ = join(WORK, 'project');
process.env.DSH_HOME = HOME;
process.env.DSH_CAD_BRIEF_GATE = 'off';
await mkdir(PROJ, { recursive: true });

const { validatePartName, suggestPartName, assertPartName } = await import('../src/shared/part-name.ts');
const { defaultLibraryPartName } = await import('../src/host/library.ts');
const { createProjectMarker, bindSessionToProject, projectStores } = await import('../src/host/project.ts');
const { createPart, retirePart, listParts } = await import('../src/host/parts.ts');
const { registerCadToolsWithSurfaces } = await import('../src/host/register-with-surfaces.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

// ── 1. the validator ────────────────────────────────────────────────────────
const good = [
  '底座', '阀体', '输出齿轮', '面板-中板', '左叉', '把手', '轴', '销',
  'M5×16 内六角螺钉', '6000 轴承', 'Ø5×30 销', 'M8',
  '十字轴+销（运动等效体）', '多旋翼螺旋桨 正桨 Ø144×3叶',
  'bracket', 'base', 'top beam', 'prototype', 'output gear', 'valve body', 'M8 bolt', 'M5×16 ISO 4762',
];
for (const name of good) {
  const result = validatePartName(name);
  check(result.ok, `accepts ${JSON.stringify(name)}`, result.issues.map((issue) => issue.code).join(','));
}

const bad = [
  ['', 'empty'],
  ['a', 'too-short'],
  ['p003', 'machine-id'],
  ['v010', 'machine-id'],
  ['p003 凳面', 'machine-id'],
  ['hook_body', 'underscore'],
  ['top_beam', 'underscore'],
  ['barrelFront', 'camel-case'],
  ['hook_body.scad', 'file-extension'],
  ['测试-凳面', 'process-word'],
  ['临时支架', 'process-word'],
  ['最终版', 'process-word'],
  ['未命名零件', 'process-word'],
  ['test-bracket', 'process-word'],
  ['part1', 'process-word'],
  ['齿轮 v2', 'version-word'],
  ['做一个底座', 'verb-prefix'],
  ['make a base', 'verb-prefix'],
  ['design bracket', 'verb-prefix'],
  ['把吊盘与立柱合成整机', 'verb-prefix'],
  ['6000', 'no-word'],
  ['a/b', 'path'],
  ['x'.repeat(25), 'too-long'],
];
for (const [name, code] of bad) {
  const result = validatePartName(name);
  check(!result.ok && result.issues.some((issue) => issue.code === code),
    `refuses ${JSON.stringify(name)} as ${code}`,
    result.issues.map((issue) => issue.code).join(','));
}

check(suggestPartName('测试-凳面') === '凳面', 'suggests 凳面 for 测试-凳面', suggestPartName('测试-凳面'));
check(suggestPartName('hook_body') === 'hook body', 'suggests hook body for hook_body', suggestPartName('hook_body'));
check(suggestPartName('做一个底座') === '底座', 'strips a Chinese request verb', suggestPartName('做一个底座'));
check(suggestPartName('make a base') === 'base', 'strips an English request verb', suggestPartName('make a base'));
check(suggestPartName('part1') === undefined, 'a numbered placeholder has no suggestion', String(suggestPartName('part1')));
check(suggestPartName('p003') === undefined, 'a store id has no suggestion', String(suggestPartName('p003')));

let thrown = '';
try { assertPartName('hook_body', 'create_part'); } catch (error) { thrown = String(error?.message ?? error); }
check(/not human-readable/.test(thrown) && /hook body/.test(thrown) && /底座/.test(thrown),
  'the refusal names the problem, the suggestion and an example', thrown);

// ── 2. the write gate ───────────────────────────────────────────────────────
await createProjectMarker(PROJ, 'part name fixture');
const exec = { agent: { session: { header: { id: 'part-name-fixture', cwd: PROJ } } } };
await bindSessionToProject(exec, PROJ);

const tools = new Map();
registerCadToolsWithSurfaces({
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } },
  connection: { fetch: { register: () => () => {} } },
  attachments: { saveImages: async () => [] },
  reflect: { get: () => undefined },
  on: () => () => {},
  effect: (fn) => { try { fn(); } catch { /* registration effects are not under test */ } },
  logger: { debug() {}, info() {}, warn() {}, error() {} },
}, { toolSurfaces: ['part'], hideLegacy: 'all' });

const part = tools.get('cad_part');
check(part !== undefined, 'the cad_part surface registered');
const call = async (action, args) => {
  try { return { ok: true, value: await part.execute({ action, args }, exec) }; }
  catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
};

const refusedCreate = await call('create', { name: '测试-凳面' });
check(!refusedCreate.ok && /not human-readable/.test(refusedCreate.error) && /凳面/.test(refusedCreate.error),
  'create refuses a working label and suggests the name', refusedCreate.error);

const refusedId = await call('create', { name: 'p003' });
check(!refusedId.ok && /store id/.test(refusedId.error), 'create refuses a store id', refusedId.error);

const base = await call('create', { name: '底座' });
check(base.ok && base.value.partId === 'p001' && base.value.name === '底座', 'create accepts a human name', JSON.stringify(base));

const gear = await call('create', { name: '输出齿轮' });
check(gear.ok && gear.value.partId === 'p002', 'a second part gets the next id', JSON.stringify(gear));

const refusedRename = await call('rename', { part: '底座', name: 'hook_body' });
check(!refusedRename.ok && /not human-readable/.test(refusedRename.error), 'rename refuses a machine-style name', refusedRename.error);

const renamed = await call('rename', { part: '底座', name: '基座' });
check(renamed.ok && renamed.value.changed === true && renamed.value.partId === 'p001',
  'rename keeps the part id', JSON.stringify(renamed));
const afterRename = await listParts(projectStores(PROJ).partStore);
check(afterRename.find((p) => p.id === 'p001')?.name === '基座', 'the store carries the new name');

const same = await call('rename', { part: '基座', name: '基座' });
check(same.ok && same.value.changed === false, 'renaming to the current name is a no-op', JSON.stringify(same));

const collision = await call('rename', { part: '输出齿轮', name: '基座' });
check(!collision.ok && /already taken/.test(collision.error), 'a name collision is refused', collision.error);

// A legacy name is not a reason to block an existing part: iterating it must
// still work, and `rename` is the way out.
const legacy = await createPart(projectStores(PROJ).partStore, 'hook_body', 'intent');
check(legacy.id === 'p003', 'a legacy part can exist in the store', legacy.id);
const reuse = await call('create', { name: 'hook_body' });
check(reuse.ok && reuse.value.created === false, 'create resolves an existing legacy name instead of refusing it', JSON.stringify(reuse));
const fixedLegacy = await call('rename', { part: 'hook_body', name: '挂钩' });
check(fixedLegacy.ok && fixedLegacy.value.name === '挂钩' && fixedLegacy.value.partId === 'p003',
  'rename fixes a legacy name and keeps the id', JSON.stringify(fixedLegacy));
const declared = (await listParts(projectStores(PROJ).partStore)).find((p) => p.id === 'p003');
check(declared?.nameSource === 'agent', 'a rename turns an intent-derived name into a declared one', declared?.nameSource);

// A retired part keeps its name as history: renaming it would rewrite what the
// corpus says was abandoned.
await retirePart(projectStores(PROJ).partStore, 'p002', { reason: 'fixture: abandon' });
const retiredRename = await call('rename', { part: '输出齿轮', name: '旧齿轮' });
check(!retiredRename.ok && /retired/.test(retiredRename.error), 'a retired part cannot be renamed', retiredRename.error);

// ── 3. the library default is a name, not a catalogue key ──────────────────
const libraryName = defaultLibraryPartName({ spec: 'M5×16', familyName: '内六角圆柱头螺钉', family: 'iso4762', standard: 'ISO 4762' });
check(libraryName === 'M5×16 ISO 4762', 'library default is the language-neutral <spec> <standard>', libraryName);
check(validatePartName(libraryName).ok, 'the library default passes the convention');

const libraryRefused = await call('library', { op: 'import', specId: 'iso4762.M5x16', part: 'hook_body', render: false });
check(!libraryRefused.ok && /not human-readable/.test(libraryRefused.error),
  'library import refuses a declared machine-style part name', libraryRefused.error);

await rm(HOME, { recursive: true, force: true });
await rm(WORK, { recursive: true, force: true });

console.log('');
if (failures > 0) {
  console.error(`accept-part-name: ${failures} FAILURE(S)`);
  process.exit(1);
}
console.log('accept-part-name: PASS');

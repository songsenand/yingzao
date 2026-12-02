// Acceptance: the appearance budget skeleton (G2) + brief.limits (2026-12-02).
//
// The gap this closes: `assembly/budget.json` was the only appearance artifact
// with no writer (25 manifests / 5 budgets / 0 projects declaring exposure), so
// "declare what is visible BEFORE modelling" had nowhere to land. The skeleton is
// the cheap path; `brief.limits` is the premise its envelope may be derived from.
//
// Pure Node + the real writers: no Python, no OpenSCAD, no renders.
//
//   node scripts/accept-appearance-budget-bootstrap.mjs
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { projectStores } from '../src/host/project.ts';
import { writeAssembly } from '../src/host/write-assembly.ts';
import { writeAssemblyContract } from '../src/host/assembly-contract.ts';
import { budgetPathFor } from '../src/host/budget-bootstrap.ts';
import { budgetVerdict } from '../src/host/appearance-budget.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};
const sha = (s) => createHash('sha256').update(s).digest('hex');
const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));
const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };

/** A throw-away project with one version (datums only — no geometry needed here). */
async function fresh(tag) {
  const dir = await mkdtemp(join(tmpdir(), `budget-${tag}-`));
  await mkdir(join(dir, 'cad-data/versions/v001'), { recursive: true });
  await writeFile(join(dir, 'cad-data/versions/v001/datums.json'), JSON.stringify({
    points: [{ name: 'p', point: [0, 0, 0] }], axes: [], planes: [], cylinders: [],
  }));
  return dir;
}

const LIMITS = { source: 'space', by: 'user', maxX: 300, maxY: 300, maxZ: 420 };
const brief = (limits = LIMITS) => ({
  processes: ['fdm-pla-0.4'], verify: ['assembly'], buyVsMake: [], limits,
});
const root = (extra = {}) => ({
  id: 'root', name: 'stool', kind: 'assembly',
  brief: brief(),
  children: [
    { id: 'seat', name: 'seat', kind: 'part', version: 'v001', group: '座面组' },
    { id: 'leg1', name: 'leg', kind: 'part', version: 'v001', group: '腿组' },
    { id: 'leg2', name: 'leg', kind: 'part', version: 'v001', group: '腿组' },
  ],
  ...extra,
});

// ---------------------------------------------------------------- 1. created
{
  const dir = await fresh('create');
  const project = projectStores(dir);
  const res = await writeAssembly(project, { mode: 'create', root: root() });
  const budgetPath = join(dir, 'assembly', 'budget.json');
  check(await exists(budgetPath), 'a write creates assembly/budget.json when it is missing', budgetPath);
  check(res.budget?.created === true && res.budget.path === budgetPath,
    'the write reports the file it created', JSON.stringify(res.budget));
  const b = await readJson(budgetPath);
  check(b.schemaVersion === 1 && b.product === 'stool', 'the skeleton carries schemaVersion and the product name',
    `${b.schemaVersion} · ${b.product}`);
  check(JSON.stringify(b.groups.map((g) => g.id)) === JSON.stringify(['座面组', '腿组']),
    'groups come from the manifest groups, in first-seen order, none invented',
    JSON.stringify(b.groups.map((g) => g.id)));
  check(b.groups.every((g) => g.exposure === 'mixed'), 'exposure defaults to mixed (Q2: no exemption)',
    JSON.stringify(b.groups.map((g) => g.exposure)));
  check(b.envelope === undefined,
    'no envelope is derived: limits are SIZES, an envelope is a POSITIONED box (the origin is the model\'s choice)',
    JSON.stringify(b.envelope));
  check(/envelope is left empty on purpose/.test(b.note), 'and the note says why it is empty');
  check(res.budget?.groups?.length === 2, 'and the result reports the groups it wrote');
  check(Array.isArray(b.overruns) && b.overruns.length === 0, 'overruns starts empty');
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 2. idempotent
{
  const dir = await fresh('idem');
  const project = projectStores(dir);
  const first = await writeAssembly(project, { mode: 'create', root: root() });
  const budgetPath = join(dir, 'assembly', 'budget.json');
  const before = await readFile(budgetPath, 'utf8');
  const second = await writeAssembly(project, {
    mode: 'merge', expectedHash: first.manifestHash, reason: 'no-op',
    root: { id: 'root', children: [] },
  });
  const after = await readFile(budgetPath, 'utf8');
  check(sha(before) === sha(after), 'a second write does not touch the budget (byte-identical)', sha(after).slice(0, 12));
  check(second.budget?.created === false, 'and it reports created:false');
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 3. never overwrites
{
  const dir = await fresh('keep');
  const project = projectStores(dir);
  const first = await writeAssembly(project, { mode: 'create', root: root() });
  const budgetPath = join(dir, 'assembly', 'budget.json');
  const handWritten = JSON.stringify({
    schemaVersion: 1, product: 'mine', groups: [{ id: '腿组', exposure: 'internal' }],
    envelope: { x: [0, 10], y: [0, 10], z: [0, 10] },
    overruns: [{ group: '腿组', axis: 'x', direction: 'above', reason: 'declared', status: 'accepted', acceptedBy: 'user' }],
    note: 'hand-written',
  }, null, 2);
  await writeFile(budgetPath, handWritten, 'utf8');
  await writeAssembly(project, {
    mode: 'merge', expectedHash: first.manifestHash, reason: 'add a part',
    root: { id: 'root', children: [{ id: 'leg3', name: 'leg', kind: 'part', version: 'v001', group: '腿组' }] },
  });
  check((await readFile(budgetPath, 'utf8')) === handWritten,
    'a hand-written budget is never overwritten (acceptedBy stays a human decision)');
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 4. source:"none"
{
  const dir = await fresh('none');
  const project = projectStores(dir);
  await writeAssembly(project, {
    mode: 'create',
    root: root({ brief: brief({ source: 'none', by: 'assumed', note: 'no enclosure: free-standing model' }) }),
  });
  const b = await readJson(join(dir, 'assembly', 'budget.json'));
  check(b.envelope === undefined, 'source:"none" leaves the envelope empty (nothing to judge against)',
    JSON.stringify(b.envelope));
  check(/envelope is left empty on purpose/.test(b.note), 'and the note says why it is empty', b.note);
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 5. no groups
{
  const dir = await fresh('nogroup');
  const project = projectStores(dir);
  const res = await writeAssembly(project, {
    mode: 'create',
    root: root({ children: [{ id: 'shim', name: 'shim', kind: 'part', version: 'v001' }] }),
  });
  const b = await readJson(join(dir, 'assembly', 'budget.json'));
  check(Array.isArray(b.groups) && b.groups.length === 0, 'no parts with a group -> groups: [] (nothing invented)');
  check(res.info?.some((line) => line.includes('shim')), 'a printed part without a group gets one info line',
    JSON.stringify(res.info));
  check(!(res.warnings ?? []).some((w) => w.includes('shim')), 'and it is info, not a warning');
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 6. purchased parts are not nagged
{
  const dir = await fresh('purchased');
  const project = projectStores(dir);
  const res = await writeAssembly(project, {
    mode: 'create',
    root: root({
      children: [
        { id: 'seat', name: 'seat', kind: 'part', version: 'v001', group: '座面组' },
        { id: 'screw', name: 'M4 screw', kind: 'part', source: 'stock', role: 'purchased' },
      ],
    }),
  });
  check(!(res.info ?? []).some((line) => line.includes('M4 screw')),
    'a purchased part with no group is not nagged (you cannot group a bought screw)');
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 7. a brief is written whole
{
  const dir = await fresh('whole');
  const project = projectStores(dir);
  const created = await writeAssembly(project, { mode: 'create', root: root() });
  let threw = null;
  try {
    await writeAssembly(project, {
      mode: 'merge', expectedHash: created.manifestHash, reason: 'add limits only',
      root: { id: 'root', brief: { limits: LIMITS } },
    });
  } catch (e) { threw = e; }
  check(threw !== null, 'a merge that carries a partial brief is REFUSED at the write');
  check(/written whole/.test(threw?.message ?? ''), 'and says why, instead of dropping the other fields', (threw?.message ?? '').split('\n')[0]);
  const after = await readJson(join(dir, 'assembly', 'assembly.json'));
  check(after.root.brief.processes?.[0] === 'fdm-pla-0.4',
    'the existing brief is intact (the failed write changed nothing)');
  let dropped = null;
  try {
    await writeAssembly(project, {
      mode: 'merge', expectedHash: created.manifestHash, reason: 'drop the limit',
      root: { id: 'root', brief: { processes: ['fdm-pla-0.4'], verify: ['assembly'], buyVsMake: [] } },
    });
  } catch (e) { dropped = e; }
  check(dropped !== null && /DROP the declared size limit/.test(dropped.message),
    'an existing size limit cannot be silently dropped (source:"none" + note is the explicit way out)',
    (dropped?.message ?? '').split('\n')[1] ?? '');
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 8. limits shape is enforced where the file is written
{
  const dir = await fresh('shape');
  const project = projectStores(dir);
  let threw = null;
  try {
    await writeAssembly(project, { mode: 'create', root: root({ brief: brief({ source: 'space', by: 'user' }) }) });
  } catch (e) { threw = e; }
  check(threw !== null && /brief\/limits/.test(threw.message), 'a limit with no axis is rejected, addressed by path',
    (threw?.message ?? '').split('\n')[1] ?? '');
  let noneNote = null;
  try {
    await writeAssembly(project, { mode: 'create', root: root({ brief: brief({ source: 'none', by: 'assumed' }) }) });
  } catch (e) { noneNote = e; }
  check(noneNote !== null && /note/.test(noneNote.message), 'source:"none" with no note is rejected (a blank is not a decision)',
    (noneNote?.message ?? '').split('\n')[1] ?? '');
  let oneAxis = null;
  try {
    await writeAssembly(project, { mode: 'create', root: root({ brief: brief({ source: 'space', by: 'user', maxZ: 400 }) }) });
  } catch (e) { oneAxis = e; }
  check(oneAxis === null, 'one axis is enough — "height <= 400" is a real answer, no fake numbers needed',
    (oneAxis?.message ?? '').split('\n')[0] ?? '');
  const noSourceDir = await fresh('nosource');
  let noSource = null;
  try {
    await writeAssembly(projectStores(noSourceDir), {
      mode: 'create',
      root: root({ brief: brief({ maxX: 120, by: 'user' }) }),
    });
  } catch (e) { noSource = e; }
  check(noSource === null, 'limits.source is optional — the first real project wrote extent + by and omitted it',
    (noSource?.message ?? '').split('\n')[0] ?? '');
  await rm(noSourceDir, { recursive: true, force: true });
  await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 9. the real entry point (sealed writer) does the same
{
  const dir = await fresh('sealed');
  const project = projectStores(dir);
  const res = await writeAssemblyContract(project, { mode: 'create', expectedRevision: 0, reason: 'kickoff brief', root: root() });
  const b = await readJson(join(dir, 'assembly', 'budget.json'));
  check(res.budget?.created === true && b.groups.length === 2,
    'cad_assembly write (the sealed writer) creates the skeleton too', `${res.budget?.created} · ${b.groups.length} group(s)`);
  await rm(dir, { recursive: true, force: true });
}


// ---------------------------------------------------------------- 10. the check finds the skeleton without being told
{
  const dir = await fresh('find');
  const project = projectStores(dir);
  await writeAssembly(project, { mode: 'create', root: root() });
  const manifestPath = join(dir, 'assembly', 'assembly.json');
  const sibling = join(dir, 'assembly', 'budget.json');
  check(budgetPathFor(manifestPath, undefined, dir) === sibling,
    'check_appearance defaults to the budget.json next to the manifest (the skeleton is not inert)');
  check(budgetPathFor(manifestPath, undefined, join(dir, 'nowhere')) === sibling,
    'and the default does not depend on the caller cwd');
  const explicit = join(dir, 'other-budget.json');
  check(budgetPathFor(manifestPath, 'other-budget.json', dir) === explicit,
    'an explicit budgetPath still wins');
  await rm(sibling, { force: true });
  check(budgetPathFor(manifestPath, undefined, dir) === null,
    'no sibling -> no budget, so no criterion is invented');
  await rm(dir, { recursive: true, force: true });
}


// ---------------------------------------------------------------- 11. "nothing measured" is not "within"
{
  const ok = budgetVerdict({ statuses: [], compared: true, unbudgeted: [] });
  check(ok.verdict === 'not-excluded', 'every declared group within -> not-excluded');

  const empty = budgetVerdict({ statuses: [], compared: false, unbudgeted: [] });
  check(empty.verdict === 'check' && /没量过不是通过/.test(empty.note),
    'a budget that compared nothing is check, not a pass', empty.note);

  const gap = budgetVerdict({ statuses: [], compared: true, unbudgeted: ['腿组'] });
  check(gap.verdict === 'check' && /腿组/.test(gap.note),
    'a manifest group the budget does not list keeps the verdict at check, and names it', gap.note);

  const pending = budgetVerdict({ statuses: ['pending'], compared: true, unbudgeted: [] });
  check(pending.verdict === 'excluded', 'an unaccepted overrun is excluded', pending.note);

  const accepted = budgetVerdict({ statuses: ['accepted'], compared: true, unbudgeted: [] });
  check(accepted.verdict === 'not-excluded' && /全部已批准/.test(accepted.note),
    'an accepted overrun is not a failure (a decision with a name on it)', accepted.note);

  const mixed = budgetVerdict({ statuses: ['accepted'], compared: true, unbudgeted: ['座面组'] });
  check(mixed.verdict === 'check',
    'accepted overruns do not paper over an unmeasured group', mixed.note);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS — the budget skeleton is cheap, idempotent and never overwrites');
process.exit(failures ? 1 : 0);

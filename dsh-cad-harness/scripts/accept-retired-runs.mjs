#!/usr/bin/env node
// Retired runs are history, never current evidence.
//
// WHY THIS FILE EXISTS: `retire_run` promises the run stays readable but stops
// counting as evidence. The plan broke that promise: its `assembly-states` gap
// counted EVERY assembly run whose versions were current, retired ones included,
// so a mechanism with two assembly snapshots (then a retirement) could never
// reach `ready` — found in the universal-joint run (2026-12-03), where 28 runs
// were retired and the gate still saw two "states".
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDeliveryPlan } from '../src/host/deliver-plan.ts';
import { auditDelivery } from '../src/host/delivery-audit.ts';
import { projectStores } from '../src/host/project.ts';
import { beginRun, listRuns, retireRun } from '../src/host/runs.ts';
import { checkClaim } from '../src/host/verify/freshness.ts';
import { observeMake } from '../src/host/pearls/ledger.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

async function bareProject(name) {
  const root = await mkdtemp(join(tmpdir(), `retired-${name}-`));
  await mkdir(join(root, 'assembly'), { recursive: true });
  await mkdir(join(root, 'cad-data/versions/v1'), { recursive: true });
  await writeFile(join(root, 'cad-data/versions/v1/datums.json'), JSON.stringify({
    points: [{ name: 'p', point: [0, 0, 0] }], axes: [], planes: [], cylinders: [],
  }));
  await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify({
    schemaVersion: 1, name, unit: 'mm', up: 'z',
    root: {
      id: 'root', name, kind: 'assembly',
      children: [{ id: 'a', name: 'A', kind: 'part', version: 'v1' }],
      interfaces: [],
    },
  }));
  return { root, project: projectStores(root) };
}

console.log('retired-run evidence acceptance\n');

// ── 1. the plan does not count a retired assembly snapshot as a second state ──
{
  const { root, project } = await bareProject('plan');
  const first = await beginRun(project.runStore, { kind: 'assembly', title: 'state A' });
  await first.commit({ status: 'pass', judgement: 'not-excluded', summary: 'state A', sourceVersionIds: ['v1'] });
  const second = await beginRun(project.runStore, { kind: 'assembly', title: 'state B' });
  await second.commit({ status: 'pass', judgement: 'not-excluded', summary: 'state B', sourceVersionIds: ['v1'] });

  const before = await buildDeliveryPlan(root);
  const codes = before.gaps.map((g) => g.code);
  check(codes.includes('assembly-states'), 'two LIVE assembly snapshots are a real state ambiguity', codes.join(', '));

  await retireRun(project.runStore, second.id, { reason: 'superseded by state A; kept as history' });
  const after = await buildDeliveryPlan(root);
  const afterCodes = after.gaps.map((g) => g.code);
  check(!afterCodes.includes('assembly-states'),
    'retiring one snapshot clears the ambiguity (a retired run is not a state)', afterCodes.join(', ') || 'no gaps');

  // The retired failure must not reappear as a witness either.
  const failing = await beginRun(project.runStore, { kind: 'assembly', title: 'bad state' });
  await failing.commit({ status: 'fail', judgement: 'excluded', summary: 'collided', sourceVersionIds: ['v1'] });
  await retireRun(project.runStore, failing.id, { reason: 'bad model; superseded' });
  const withRetiredFailure = await buildDeliveryPlan(root);
  check(!withRetiredFailure.gaps.some((g) => g.code === 'assembly-states'),
    'a retired FAILING assembly run is not counted as a state', withRetiredFailure.gaps.map((g) => g.code).join(', ') || 'no gaps');
  await rm(root, { recursive: true, force: true });
}

// ── 2. a retired run cannot witness a claim ─────────────────────────────────
{
  const { root, project } = await bareProject('claim');
  const run = await beginRun(project.runStore, { kind: 'motion', title: 'cycle' });
  await run.commit({ status: 'pass', judgement: 'not-excluded', summary: '24 poses', sourceVersionIds: ['v1'] });
  const versionTimes = new Map([['v1', '2020-01-01T00:00:00.000Z']]);
  const claim = { kind: 'motion', statement: 'turns without collision' };

  const live = checkClaim(claim, await listRuns(project.runStore), ['v1'], versionTimes);
  check(live.ok === true, 'a live fresh motion run witnesses the claim', JSON.stringify(live));

  await retireRun(project.runStore, run.id, { reason: 'model was wrong; kept as history' });
  const retired = checkClaim(claim, await listRuns(project.runStore), ['v1'], versionTimes);
  check(retired.ok === false && retired.code === 'claim-without-witness',
    'the same run no longer witnesses once retired', JSON.stringify(retired));

  const cited = checkClaim({ ...claim, runId: run.id }, await listRuns(project.runStore), ['v1'], versionTimes);
  check(cited.ok === false && cited.code === 'claim-run-retired',
    'a claim that cites a retired run is refused with a named code', JSON.stringify(cited));
  await rm(root, { recursive: true, force: true });
}

// ── 3. the make row: retired printability must not outlive its retirement,
// and a declared non-FDM process must use its own evaluator ────────────────
{
  const root = await mkdtemp(join(tmpdir(), 'retired-make-'));
  await mkdir(join(root, 'assembly'), { recursive: true });
  for (const v of ['v1', 'v2']) {
    await mkdir(join(root, 'cad-data/versions', v), { recursive: true });
    await writeFile(join(root, 'cad-data/versions', v, 'datums.json'), JSON.stringify({
      points: [{ name: 'p', point: [0, 0, 0] }], axes: [], planes: [], cylinders: [],
    }));
  }
  await mkdir(join(root, 'cad-data/parts'), { recursive: true });
  await writeFile(join(root, 'cad-data/parts/manifest.json'), JSON.stringify({
    schemaVersion: 1,
    parts: [
      { id: 'p1', name: 'fdm', nameSource: 'agent', role: 'printed', createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: '2026-01-01T00:00:00.000Z', versionIds: ['v1'] },
      { id: 'p2', name: 'sheet', nameSource: 'agent', role: 'printed', createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: '2026-01-01T00:00:00.000Z', versionIds: ['v2'] },
    ],
  }));
  await writeFile(join(root, 'cad-data/manifest.json'), JSON.stringify({
    versions: [
      { id: 'v1', timestamp: '2026-01-01T00:00:00.000Z', partId: 'p1' },
      { id: 'v2', timestamp: '2026-01-01T00:00:00.000Z', partId: 'p2' },
    ],
  }));
  await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify({
    schemaVersion: 1, name: 'make', unit: 'mm', up: 'z',
    root: {
      id: 'root', name: 'make', kind: 'assembly',
      children: [
        { id: 'a', name: 'fdm', kind: 'part', version: 'v1', process: { id: 'fdm-pla-0.4', source: 'policy' } },
        { id: 'b', name: 'sheet', kind: 'part', version: 'v2', process: { id: 'sheet-metal-bend', source: 'policy' } },
      ],
    },
  }));
  const runs = [
    // Older, live: the correct FDM pass and the correct 2D pass.
    { id: 'r102', kind: 'printability', timestamp: '2026-01-01T00:02:00.000Z', status: 'pass', sourceVersionIds: ['v1'] },
    { id: 'r104', kind: 'sheet2d', timestamp: '2026-01-01T00:02:00.000Z', status: 'pass', sourceVersionIds: ['v2'] },
    // Newer, retired: the wrong FDM screens that must not be evidence.
    { id: 'r101', kind: 'printability', timestamp: '2026-01-01T00:03:00.000Z', status: 'fail', sourceVersionIds: ['v1'] },
    { id: 'r103', kind: 'printability', timestamp: '2026-01-01T00:03:00.000Z', status: 'fail', sourceVersionIds: ['v2'] },
  ];
  await mkdir(join(root, 'cad-data/runs'), { recursive: true });
  for (const r of runs) await mkdir(join(root, 'cad-data/runs', r.id), { recursive: true });
  await writeFile(join(root, 'cad-data/runs/manifest.json'), JSON.stringify({ schemaVersion: 1, runs }));
  await writeFile(join(root, 'cad-data/runs/r101/report.json'), JSON.stringify({ verdict: 'excluded', profiles: [{ profileId: 'fdm-pla-0.4-builtin-default' }] }));
  await writeFile(join(root, 'cad-data/runs/r103/report.json'), JSON.stringify({ verdict: 'excluded', profiles: [{ profileId: 'fdm-pla-0.4-builtin-default' }] }));
  await writeFile(join(root, 'cad-data/runs/r102/report.json'), JSON.stringify({ verdict: 'not-excluded', profiles: [{ profileId: 'fdm-pla-0.4' }] }));
  await writeFile(join(root, 'cad-data/runs/r104/report.json'), JSON.stringify({ verdict: 'not-excluded' }));

  const project = projectStores(root);
  for (const id of ['r101', 'r103']) await retireRun(project.runStore, id, { reason: 'wrong evaluator for this process' });

  const made = await observeMake(root);
  check(made.status === 'pass', 'make: retired printability failures do not decide the current design', made.status);
  check(!made.failures.some((f) => f.code === 'make.printability'),
    'make: no make.printability failure survives the retirement', JSON.stringify(made.failures.map((f) => f.code)));
  check(made.failures.length === 0,
    'make: the live FDM pass and the live sheet2d pass are the evidence', JSON.stringify(made.failures.map((f) => f.what)));
  await rm(root, { recursive: true, force: true });
}

// ── 4. claim scope: stock versions in an assembly run are not a mismatch ────
{
  const times = new Map([
    ['v1', '2026-01-01T00:00:00.000Z'],
    ['v2', '2026-01-01T00:00:00.000Z'],
    ['v3', '2026-01-01T00:00:00.000Z'],
  ]);
  const assemblyRun = {
    id: 'r201', kind: 'assembly-check', timestamp: '2026-01-01T00:05:00.000Z',
    status: 'pass', sourceVersionIds: ['v1', 'v2'],
  };
  const assembled = checkClaim({ kind: 'assembly', statement: 'contract passes' }, [assemblyRun], ['v1'], times);
  check(assembled.ok === true,
    'an assembly claim is witnessed by a run that also cites a stock version', JSON.stringify(assembled));

  const motionRun = {
    id: 'r202', kind: 'motion', timestamp: '2026-01-01T00:05:00.000Z',
    status: 'pass', sourceVersionIds: ['v1'],
  };
  const moved = checkClaim({ kind: 'motion', statement: 'the blade turns' }, [motionRun], ['v1', 'v3'], times);
  check(moved.ok === true,
    'a motion claim needs the versions it exercised, not every fabricated part', JSON.stringify(moved));

  const exact = checkClaim(
    { kind: 'assembly', statement: 'only these two', versionIds: ['v1', 'v2'] },
    [assemblyRun], ['v1'], times,
  );
  check(exact.ok === true, 'an explicit versionIds list is still an exact request', JSON.stringify(exact));
}

// ── 5. the plan: a manifest-declared stock part is not an unassigned print ──
{
  const root = await mkdtemp(join(tmpdir(), 'plan-stock-'));
  const json = async (path, value) => {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), JSON.stringify(value, null, 2));
  };
  await mkdir(join(root, 'cad-data/versions/v1'), { recursive: true });
  await mkdir(join(root, 'cad-data/versions/v2'), { recursive: true });
  for (const v of ['v1', 'v2']) {
    await writeFile(join(root, `cad-data/versions/${v}/datums.json`), JSON.stringify({
      points: [{ name: 'p', point: [0, 0, 0] }], axes: [], planes: [], cylinders: [],
    }));
  }
  await json('cad-data/parts/manifest.json', {
    schemaVersion: 1,
    parts: [
      { id: 'p1', name: 'printed', nameSource: 'agent', role: 'printed', createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: '2026-01-01T00:00:00.000Z', versionIds: ['v1'] },
      { id: 'p2', name: 'motor', nameSource: 'agent', createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: '2026-01-01T00:00:00.000Z', versionIds: ['v2'] },
    ],
  });
  await json('cad-data/manifest.json', {
    versions: [
      { id: 'v1', timestamp: '2026-01-01T00:00:00.000Z', partId: 'p1' },
      { id: 'v2', timestamp: '2026-01-01T00:00:00.000Z', partId: 'p2' },
    ],
  });
  await json('assembly/assembly.json', {
    schemaVersion: 1, name: 'plan-stock', unit: 'mm', up: 'z',
    manufacturing: {
      allowed: [{ id: 'fdm-pla-0.4' }], approvedBy: 'user', delegate: true,
    },
    root: {
      id: 'root', name: 'root', kind: 'assembly',
      children: [
        { id: 'a', name: 'printed', kind: 'part', version: 'v1', process: { id: 'fdm-pla-0.4', source: 'policy' } },
        { id: 'b', name: 'motor', kind: 'part', version: 'v2', source: 'stock', role: 'purchased' },
      ],
    },
  });
  await json('cad-data/runs/manifest.json', {
    schemaVersion: 1,
    runs: [{
      id: 'r301', kind: 'printability', timestamp: '2026-01-01T00:05:00.000Z',
      status: 'pass', sourceVersionIds: ['v1'],
    }],
  });
  await json('cad-data/runs/r301/report.json', {
    verdict: 'not-excluded', profiles: [{ profileId: 'fdm-pla-0.4', verdict: 'not-excluded' }],
  });

  const plan = await buildDeliveryPlan(root, { checks: false });
  const mix = plan.rows.find((r) => r.id === 'M:mix');
  check(Boolean(mix) && mix.status === 'pass', 'plan: mix passes once the stock part is excluded', mix?.status ?? '(no M:mix)');
  check(Boolean(mix) && mix.why.includes('1×fdm-pla-0.4') && !mix.why.includes('unassigned'),
    'plan: the mix counts only the fabricated part', mix?.why ?? '(no M:mix)');
  check(!plan.rows.some((r) => r.id === 'P:b'),
    'plan: the stock/purchased node has no printability row', plan.rows.filter((r) => r.id.startsWith('P:')).map((r) => r.id).join(','));

  const audit = await auditDelivery(projectStores(root), {
    claims: [{ kind: 'manufacturability', statement: 'every fabricated part has manufacturing evidence' }],
    scanPaths: [],
  });
  check(!audit.findings.some((f) => f.code === 'claim-without-evidence' && f.detail.includes('motor')),
    'audit: a manifest-declared stock part is exempt from the manufacturability claim',
    audit.findings.filter((f) => f.code === 'claim-without-evidence').map((f) => f.detail).join(' | '));
  await rm(root, { recursive: true, force: true });
}

console.log(failures ? `\naccept-retired-runs: ${failures} FAILURE(S)` : '\naccept-retired-runs: OK');
process.exit(failures === 0 ? 0 : 1);

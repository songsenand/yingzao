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
import { projectStores } from '../src/host/project.ts';
import { beginRun, listRuns, retireRun } from '../src/host/runs.ts';
import { checkClaim } from '../src/host/verify/freshness.ts';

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

console.log(failures ? `\naccept-retired-runs: ${failures} FAILURE(S)` : '\naccept-retired-runs: OK');
process.exit(failures === 0 ? 0 : 1);

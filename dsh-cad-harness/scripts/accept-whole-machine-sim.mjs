// Acceptance for whole-machine simulation coverage (EVID-01, 2026-12-21).
//
//   node scripts/accept-whole-machine-sim.mjs
//
// The denominator is the manifest's geometry part NODES (part nodes with a
// pinned version), not a hand-picked moving-parts list. A subassembly motion
// claim may exist with its own explicit versionIds, but it is not whole-machine
// evidence: brief.verify motion needs a run covering every geometry node, and
// the delivery audit must honour the claim's explicit scope exactly like verify.

import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { auditDelivery } from '../src/host/delivery-audit.ts';
import { projectStores } from '../src/host/project.ts';
import { simulationCoverage } from '../src/shared/sim-coverage.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};
const json = (value) => JSON.stringify(value, null, 2);
const ISO = '2026-01-01T00:00:00.000Z';

async function write(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof value === 'string' ? value : json(value));
}

function motionRun(id, sourceVersionIds, status = 'pass') {
  return {
    id, kind: 'motion', timestamp: '2026-01-01T00:02:00.000Z', title: `${id} · motion`,
    status, summary: 'fixture motion', judgement: 'not-excluded', sourceVersionIds,
    hasGeometry: true, parts: ['A', 'B'],
  };
}

async function makeProject(name, { runs, briefVerify = ['motion'] }) {
  const root = join(tmp, name);
  const manifest = {
    schemaVersion: 1, name, unit: 'mm', up: 'z',
    root: {
      id: 'root', name: 'root', kind: 'assembly',
      children: [
        { id: 'a', name: 'A', kind: 'part', version: 'v001', source: 'generated', role: 'printed' },
        { id: 'b', name: 'B', kind: 'part', version: 'v002', source: 'generated', role: 'printed' },
      ],
      interfaces: [],
      brief: {
        processes: ['fdm-pla-0.4'], verify: briefVerify, buyVsMake: [],
        limits: { source: 'none', by: 'assumed', note: 'fixture' },
      },
    },
    manufacturing: {
      allowed: [{ id: 'fdm-pla-0.4' }], approvedBy: 'user', approvedAt: '2026-01-01',
      mixApprovedBy: 'user', mixApprovedAt: '2026-01-01',
    },
  };
  await write(join(root, 'assembly/assembly.json'), manifest);
  await write(join(root, 'PROMPT.md'), `# ${name}\n`);
  await write(join(root, 'cad-data/manifest.json'), {
    versions: [
      { id: 'v001', timestamp: ISO, userIntent: 'A', parentVersion: null, partId: 'p1', status: 'draft' },
      { id: 'v002', timestamp: ISO, userIntent: 'B', parentVersion: null, partId: 'p2', status: 'draft' },
    ],
  });
  await write(join(root, 'cad-data/parts/manifest.json'), {
    schemaVersion: 1,
    parts: [
      { id: 'p1', name: 'A', createdAt: ISO, lastActiveAt: ISO, versionIds: ['v001'], role: 'printed' },
      { id: 'p2', name: 'B', createdAt: ISO, lastActiveAt: ISO, versionIds: ['v002'], role: 'printed' },
    ],
  });
  for (const r of runs) {
    await write(join(root, `cad-data/runs/${r.id}/run.json`), r);
    await write(join(root, `cad-data/runs/${r.id}/report.json`), {
      overallStatus: r.status,
      metrics: { excludedJointPairs: [], jointFitsUnresolved: 0, interferenceCount: 0 },
    });
  }
  await write(join(root, 'cad-data/runs/manifest.json'), { schemaVersion: 1, runs });
  return root;
}

const tmp = await mkdtemp(join(tmpdir(), 'whole-machine-sim-'));

// ── 1. pure coverage: nodes, duplicates, empty ─────────────────────────────
{
  const partial = simulationCoverage(['v1'], ['v1', 'v1', 'v2']);
  check(partial.covered === 2 && partial.total === 3 && !partial.complete,
    'coverage counts geometry NODES (a shared version covers each node)', json(partial));
  const whole = simulationCoverage(['v1', 'v2'], ['v1', 'v1', 'v2']);
  check(whole.covered === 3 && whole.total === 3 && whole.complete,
    'coverage is complete when every geometry node version is cited', json(whole));
  const empty = simulationCoverage([], []);
  check(empty.covered === 0 && empty.total === 0 && !empty.complete,
    'an empty geometry set is not whole-machine evidence', json(empty));
}

// ── 2. brief.verify motion needs whole-machine coverage ─────────────────────
{
  const subRoot = await makeProject('subassembly-only', { runs: [motionRun('r001', ['v001'])] });
  const subAudit = await auditDelivery(projectStores(subRoot));
  const blocked = subAudit.findings.find((f) => f.code === 'verify-required-motion');
  check(Boolean(blocked && blocked.severity === 'blocked'),
    'subassembly motion cannot satisfy brief.verify motion', blocked?.code ?? 'missing');
  check(/whole-machine|geometry part node/i.test(blocked?.detail ?? ''),
    'the finding says whole-machine motion must cover the geometry nodes', blocked?.detail ?? '');

  const wholeRoot = await makeProject('whole-machine', {
    runs: [motionRun('r001', ['v001']), motionRun('r002', ['v001', 'v002'])],
  });
  const wholeAudit = await auditDelivery(projectStores(wholeRoot));
  check(!wholeAudit.findings.some((f) => f.code === 'verify-required-motion'),
    'a motion run covering every geometry node satisfies brief.verify motion',
    wholeAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));
  check(!wholeAudit.findings.some((f) => f.code === 'whole-machine-simulation-missing'),
    'the stricter motion scope does not add the generic whole-simulation finding twice',
    wholeAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));
}

// ── 2b. a multi-part delivery needs a whole-machine simulation ──────────────
{
  const partialRoot = await makeProject('multi-part-partial-sim', {
    runs: [motionRun('r001', ['v001'])], briefVerify: ['assembly'],
  });
  const partialAudit = await auditDelivery(projectStores(partialRoot));
  const gap = partialAudit.findings.find((f) => f.code === 'whole-machine-simulation-missing');
  check(Boolean(gap && gap.severity === 'blocked'),
    'a two-part delivery with only a partial simulation is BLOCKED',
    partialAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));
  check(/2 geometry part nodes/i.test(gap?.detail ?? ''),
    'the finding names the geometry-node count', gap?.detail ?? '');
  check(!partialAudit.findings.some((f) => f.code === 'functional-simulation-missing'),
    'a partial run satisfies the functional-simulation obligation',
    partialAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));

  const wholeOnlyRoot = await makeProject('multi-part-whole-only', {
    runs: [motionRun('r001', ['v001', 'v002'])], briefVerify: ['assembly'],
  });
  const wholeOnlyAudit = await auditDelivery(projectStores(wholeOnlyRoot));
  check(!wholeOnlyAudit.findings.some((f) => f.code === 'whole-machine-simulation-missing'),
    'a fresh PASS whole-machine simulation clears the multi-part delivery gate',
    wholeOnlyAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));
  check(wholeOnlyAudit.findings.some((f) => f.code === 'functional-simulation-missing' && f.severity === 'blocked'),
    'a whole-machine simulation alone is BLOCKED: functional simulation is also required',
    wholeOnlyAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));

  const bothRoot = await makeProject('multi-part-both-sims', {
    runs: [
      motionRun('r001', ['v001']),
      motionRun('r002', ['v001', 'v002']),
    ],
    briefVerify: ['assembly'],
  });
  const bothAudit = await auditDelivery(projectStores(bothRoot));
  check(!bothAudit.findings.some((f) => f.code === 'whole-machine-simulation-missing'
    || f.code === 'functional-simulation-missing'),
  'both a functional and a whole-machine simulation clear the multi-part delivery gate',
  bothAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));

  const noneRoot = await makeProject('multi-part-no-sims', { runs: [], briefVerify: ['assembly'] });
  const noneAudit = await auditDelivery(projectStores(noneRoot));
  check(noneAudit.findings.some((f) => f.code === 'whole-machine-simulation-missing')
    && noneAudit.findings.some((f) => f.code === 'functional-simulation-missing'),
  'a multi-part delivery with no simulation reports both missing categories',
  noneAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));
}

// ── 3. delivery audit honours claim.versionIds exactly ──────────────────────
{
  const claim = [{ kind: 'motion', statement: 'subassembly motion for v001', versionIds: ['v001'] }];
  const wrongRoot = await makeProject('claim-wrong-version', {
    runs: [motionRun('r001', ['v002'])], briefVerify: ['assembly'],
  });
  const wrongAudit = await auditDelivery(projectStores(wrongRoot), { claims: claim });
  const wrong = wrongAudit.findings.find((f) => f.code === 'claim-without-evidence');
  check(Boolean(wrong && /v001/.test(wrong.detail)),
    'claim scoped to v001 is not satisfied by a run citing only v002', wrong?.detail ?? '');

  const rightRoot = await makeProject('claim-right-version', {
    runs: [motionRun('r001', ['v001'])], briefVerify: ['assembly'],
  });
  const rightAudit = await auditDelivery(projectStores(rightRoot), { claims: claim });
  check(!rightAudit.findings.some((f) => f.code === 'claim-without-evidence'),
    'a run citing exactly the claimed version satisfies the claim',
    rightAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));

  const extraRoot = await makeProject('claim-extra-version', {
    runs: [motionRun('r001', ['v001', 'v002'])], briefVerify: ['assembly'],
  });
  const extraAudit = await auditDelivery(projectStores(extraRoot), { claims: claim });
  check(extraAudit.findings.some((f) => f.code === 'claim-without-evidence'),
    'exact claim scope rejects a run that also cites versions outside the claim',
    extraAudit.findings.map((f) => `${f.severity}/${f.code}`).join(', '));
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

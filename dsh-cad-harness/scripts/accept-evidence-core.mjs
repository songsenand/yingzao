#!/usr/bin/env node
// Evidence Core v1: obligations, witnesses, and the one resolver for claims and
// interfaces. This pins the semantics that the gate migration relies on:
//   * an assembly claim may cite an extra CURRENT stock version;
//   * an explicit claim-scale version list is exact;
//   * a superseded citation makes the witness stale;
//   * an interface is resolved from an assembly-check report, not from a version-set guess;
//   * motion-clearance's cited run is part of the resolution.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEvidenceIndex, closureFromIndex, loadEvidenceIndex, replayEvidenceClosure, resolutionsById } from '../src/host/evidence/index.ts';
import { deliveryRevision, readDeliveryReceipt, writeDeliveryReceipt } from '../src/host/delivery-state.ts';
import { beginRun, openRunStore, readRun } from '../src/host/runs.ts';
import { resolveProcessProfiles } from '../src/host/process-profiles.ts';
import { profileHash } from '../src/host/process-profile.ts';
import { buildDeliveryPlan } from '../src/host/deliver-plan.ts';
import { auditDelivery } from '../src/host/delivery-audit.ts';
import { projectStores } from '../src/host/project.ts';
import { verify } from '../src/host/verify/index.ts';
import { observeMake } from '../src/host/pearls/ledger.ts';
import { manufacturingRoute } from '../src/host/manufacturing-route.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

const T = '2026-01-01T00:05:00.000Z';
const VT = '2026-01-01T00:00:00.000Z';
const context = (over = {}) => ({
  projectRoot: '/tmp/evidence-core',
  fabricatedVersionIds: ['v1'],
  assemblyVersionIds: ['v1'],
  supersededVersionIds: [],
  versionTimes: { v1: VT, vs: VT },
  ...over,
});
const run = (id, kind, sourceVersionIds, over = {}) => ({
  id, kind, title: id, timestamp: T, status: 'pass', judgement: 'not-excluded',
  summary: 'synthetic', sourceVersionIds, hasGeometry: true, parts: [], ...over,
});
const byId = (index, id) => resolutionsById(index).get(id);

console.log('evidence-core claims\n');
{
  const claims = [
    { kind: 'assembly', statement: 'whole assembly', runId: 'r1' },
    { kind: 'assembly', statement: 'whole assembly, explicit scope', runId: 'r1', versionIds: ['v1', 'vs'] },
    { kind: 'motion', statement: 'the mechanism turns' },
    { kind: 'manufacturability', statement: 'printed parts' },
  ];
  const runs = [
    run('r1', 'assembly-check', ['v1', 'vs']),
    run('r2', 'motion', ['v1']),
    run('r3', 'printability', ['v1'], { status: 'pass', judgement: 'not-excluded' }),
  ];
  const index = await buildEvidenceIndex({
    context: context({ assemblyVersionIds: ['v1', 'vs'] }),
    assembly: null,
    claims,
    runs,
  });
  check(byId(index, 'claim:1')?.status === 'covered',
    'assembly claim with no versionIds accepts a run that also cites current stock', JSON.stringify(byId(index, 'claim:1')));
  check(byId(index, 'claim:2')?.status === 'covered',
    'explicit versionIds are an exact scope and match source v1+vs', JSON.stringify(byId(index, 'claim:2')));
  check(byId(index, 'claim:3')?.status === 'covered',
    'motion claim without versionIds uses the current decision set and accepts the exercised subset', JSON.stringify(byId(index, 'claim:3')));
  const make = index.obligations.filter((o) => o.id.startsWith('claim:4:make:'));
  check(make.length === 1 && byId(index, `claim:4:make:v1`)?.status === 'covered',
    'manufacturability claim becomes one obligation per fabricated version', JSON.stringify(make.map((o) => o.id)));
  check(byId(index, 'claim:1')?.witnessIds.includes('r1') && byId(index, 'claim:1')?.status !== 'stale',
    'a current stock citation is not misread as stale');
}


console.log('\nevidence-core explicit manufacturing claim\n');
{
  const index = await buildEvidenceIndex({
    context: context(),
    assembly: null,
    claims: [{ kind: 'manufacturability', statement: 'named printability run', runId: 'r3' }],
    runs: [run('r3', 'printability', ['v1'])],
  });
  const obligations = index.obligations.filter((o) => o.id.startsWith('claim:1'));
  check(obligations.length === 1 && obligations[0].id === 'claim:1:make',
    'a named manufacturability run stays one witness request, not one obligation per part', JSON.stringify(obligations));
  check(byId(index, 'claim:1:make')?.status === 'covered',
    'the named manufacturability run resolves', JSON.stringify(byId(index, 'claim:1:make')));
}

console.log('\nevidence-core staleness\n');
{
  // Only stale witnesses exist: the claim has nothing current to stand on.
  const staleIndex = await buildEvidenceIndex({
    context: context({ assemblyVersionIds: ['v1', 'vs'], supersededVersionIds: ['vs'] }),
    assembly: null,
    claims: [
      { kind: 'assembly', statement: 'whole assembly' },
      { kind: 'assembly', statement: 'explicit old date', runId: 'r1', versionIds: ['v1', 'vs'] },
    ],
    runs: [run('r1', 'assembly-check', ['v1', 'vs'])],
  });
  check(byId(staleIndex, 'claim:1')?.status === 'stale',
    'the only witness cites a superseded version and is stale', JSON.stringify(byId(staleIndex, 'claim:1')));
  check(byId(staleIndex, 'claim:2')?.code === 'claim-run-stale' || byId(staleIndex, 'claim:2')?.status === 'stale',
    'explicit claim witness citing a superseded version is stale', JSON.stringify(byId(staleIndex, 'claim:2')));

  const explicitIndex = await buildEvidenceIndex({
    context: context(),
    assembly: null,
    claims: [
      { kind: 'assembly', statement: 'missing run', runId: 'r999' },
      { kind: 'assembly', statement: 'wrong kind', runId: 'r2' },
    ],
    runs: [run('r2', 'motion', ['v1'])],
  });
  check(byId(explicitIndex, 'claim:1')?.code === 'claim-run-missing',
    'an explicit missing run keeps the claim-run-missing code', JSON.stringify(byId(explicitIndex, 'claim:1')));
  check(byId(explicitIndex, 'claim:2')?.code === 'claim-kind-mismatch',
    'an explicit wrong-kind run is a kind mismatch', JSON.stringify(byId(explicitIndex, 'claim:2')));
}

console.log('\nevidence-core interfaces\n');
{
  const assembly = {
    schemaVersion: 1, name: 'fixture', unit: 'mm', up: 'z',
    root: {
      id: 'root', name: 'fixture', kind: 'assembly',
      children: [
        { id: 'a', name: 'A', kind: 'part', version: 'v1' },
        { id: 's', name: 'Stock', kind: 'part', version: 'vs', source: 'stock' },
      ],
      interfaces: [
        { id: 'I-pass', a: 'a.p', b: 'a.p', type: '贴合', severity: 'hard', check: 'distance' },
        { id: 'I-motion', a: 'a.p', b: 'a.p', type: '转动副', severity: 'hard', check: 'motion-clearance', evidence: { runId: 'r-motion' } },
      ],
    },
  };
  const reports = {
    'r-check': {
      manifestHash: 'm1', contractHash: 'c1',
      results: [
        { interfaceId: 'I-pass', verdict: 'pass', detail: 'distance ok' },
        { interfaceId: 'I-motion', verdict: 'pass', detail: 'motion clearance ok' },
      ],
    },
  };
  const runs = [
    run('r-check', 'assembly-check', ['v1', 'vs']),
    run('r-motion', 'motion', ['v1', 'vs']),
  ];
  const base = {
    context: context({ assemblyVersionIds: ['v1', 'vs'], manifestHash: 'm1', contractHash: 'c1' }),
    assembly, claims: [], runs,
    readReport: async (id) => reports[id] ?? null,
  };
  const index = await buildEvidenceIndex(base);
  check(byId(index, 'interface:I-pass')?.status === 'covered',
    'interface resolves from the fresh assembly-check report (including the current stock version)', JSON.stringify(byId(index, 'interface:I-pass')));
  check(byId(index, 'interface:I-motion')?.status === 'covered' && byId(index, 'interface:I-motion')?.witnessIds.includes('r-motion'),
    'motion-clearance includes its cited motion witness', JSON.stringify(byId(index, 'interface:I-motion')));
  check(byId(index, 'interface:I-pass')?.witnessIds.includes('r-check'),
    'the chosen assembly-check witness is recorded');

  const hard = await buildEvidenceIndex({
    ...base,
    readReport: async (id) => id === 'r-check'
      ? { manifestHash: 'm1', contractHash: 'c1', results: [{ interfaceId: 'I-pass', verdict: 'hard-violation', detail: 'too far' }] }
      : reports[id] ?? null,
  });
  check(byId(hard, 'interface:I-pass')?.status === 'failed', 'a hard violation is failed', JSON.stringify(byId(hard, 'interface:I-pass')));

  const staleMotion = await buildEvidenceIndex({
    ...base,
    context: context({ assemblyVersionIds: ['v1', 'vs'], manifestHash: 'm1', contractHash: 'c1', supersededVersionIds: ['v-motion'] }),
    runs: [
      run('r-check', 'assembly-check', ['v1', 'vs']),
      run('r-motion', 'motion', ['v1', 'v-motion']),
    ],
  });
  check(byId(staleMotion, 'interface:I-pass')?.status === 'covered',
    'a stale motion auxiliary run does not poison an independent interface result');
  check(byId(staleMotion, 'interface:I-motion')?.status === 'stale',
    'a superseded motion citation makes the motion-clearance interface stale', JSON.stringify(byId(staleMotion, 'interface:I-motion')));

  const otherManifest = await buildEvidenceIndex({
    ...base,
    readReport: async (id) => id === 'r-check'
      ? { manifestHash: 'm2', contractHash: 'c1', results: reports['r-check'].results }
      : reports[id] ?? null,
  });
  check(byId(otherManifest, 'interface:I-pass')?.status === 'stale',
    'a report for another manifest is not current evidence', JSON.stringify(byId(otherManifest, 'interface:I-pass')));
}

console.log('\nevidence-core provenance\n');
{
  const index = await buildEvidenceIndex({
    context: context(),
    assembly: null,
    claims: [{ kind: 'assembly', statement: 'whole assembly' }],
    runs: [run('r1', 'assembly-check', ['v1'], {
      witness: {
        schemaVersion: 1,
        proves: ['claim:1', 'claim:declared'],
        dependsOn: {
          profiles: [{ id: 'fdm-petg', hash: 'profile-abc' }],
          checker: { version: '0.2.1-preview.3', hash: 'checker-hash' },
          manifest: { hash: 'manifest-hash', contractHash: 'contract-hash' },
          agreement: { revision: 3 },
          requestHash: 'request-hash',
          options: { scan: true },
        },
      },
    })],
  });
  const w = index.witnesses[0];
  check(w.dependsOn.versions.join(',') === 'v1' && w.dependsOn.profiles?.[0]?.hash === 'profile-abc' &&
    w.dependsOn.checker.kind === 'assembly-check' && w.dependsOn.checker.version === '0.2.1-preview.3' &&
    w.dependsOn.manifest?.contractHash === 'contract-hash' && w.dependsOn.agreement?.revision === 3 &&
    w.dependsOn.requestHash === 'request-hash' && w.dependsOn.options?.scan === true,
    'a run witness provenance is normalized with every recorded premise', JSON.stringify(w.dependsOn));
  check(w.declaredProves?.includes('claim:declared') && w.proves.includes('claim:1'),
    'declared proves are kept separate; derived proves still come from the resolver',
    JSON.stringify({ declared: w.declaredProves, derived: w.proves }));
  const legacy = await buildEvidenceIndex({
    context: context(), assembly: null, claims: [], runs: [run('r0', 'motion', ['v1'])],
  });
  check(legacy.witnesses[0].dependsOn.versions.join(',') === 'v1' && legacy.witnesses[0].dependsOn.checker.kind === 'motion',
    'an old run without a witness block is normalized from its source versions and kind',
    JSON.stringify(legacy.witnesses[0].dependsOn));
}

{
  const index = await buildEvidenceIndex({
    context: context(), assembly: null,
    claims: [{ kind: 'manufacturability', statement: 'screened' }],
    runs: [run('r-report', 'printability', ['v1'])],
    readReport: async () => ({
      profiles: [{ profileId: 'fdm-petg', profileHash: 'report-profile-hash' }],
      manifestHash: 'report-manifest-hash', contractHash: 'report-contract-hash', contractRevision: 4,
    }),
  });
  const w = index.witnesses.find((x) => x.runId === 'r-report');
  check(w?.dependsOn.profiles?.[0]?.hash === 'report-profile-hash' &&
    w.dependsOn.manifest?.hash === 'report-manifest-hash' &&
    w.dependsOn.manifest?.contractHash === 'report-contract-hash' &&
    w.dependsOn.manifest?.contractRevision === 4,
    'legacy report premises fill the selected witness (profile hash + manifest/contract revision)', JSON.stringify(w?.dependsOn));
}

console.log('\nevidence-core witness commit\n');
{
  const dataRoot = await mkdtemp(join(tmpdir(), 'run-witness-'));
  try {
    const store = openRunStore(dataRoot);
    const writer = await beginRun(store, { kind: 'assembly-check', title: 'provenance' });
    const committed = await writer.commit({
      status: 'pass', summary: 'provenance check', sourceVersionIds: ['v1'],
      witness: {
        proves: ['claim:1'],
        dependsOn: {
          profiles: [{ id: 'fdm-petg', hash: 'profile-abc' }],
          checker: { version: '9.9.9', hash: 'checker-hash' },
          manifest: { hash: 'manifest-hash' },
          agreement: { revision: 2 },
          requestHash: 'request-hash',
          options: { b: 2 },
        },
      },
    });
    const read = await readRun(store, committed.id);
    const w = read?.witness;
    check(w?.schemaVersion === 1 && w.dependsOn.versions?.join(',') === 'v1' && w.dependsOn.checker?.kind === 'assembly-check' &&
      w.dependsOn.checker?.version === '9.9.9' && w.dependsOn.profiles?.[0]?.hash === 'profile-abc' &&
      w.dependsOn.manifest?.hash === 'manifest-hash' && w.dependsOn.agreement?.revision === 2 &&
      w.dependsOn.requestHash === 'request-hash' && w.dependsOn.options?.b === 2 && w.proves?.[0] === 'claim:1',
      'run commit persists the witness block and defaults versions/checker kind', JSON.stringify(w));
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
}

console.log('\nevidence-core profile premise in plan/audit\n');
{
  const root = await mkdtemp(join(tmpdir(), 'profile-gate-'));
  try {
    await mkdir(join(root, 'assembly'), { recursive: true });
    await mkdir(join(root, 'cad-data/parts'), { recursive: true });
    await writeFile(join(root, 'cad-data/parts/manifest.json'), JSON.stringify({
      schemaVersion: 1,
      parts: [{
        id: 'p1', name: 'A', nameSource: 'agent', role: 'printed',
        createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: '2026-01-01T00:00:00.000Z', versionIds: ['v1'],
      }],
    }));
    await writeFile(join(root, 'cad-data/manifest.json'), JSON.stringify({
      versions: [{ id: 'v1', timestamp: '2026-01-01T00:00:00.000Z', partId: 'p1' }],
    }));
    await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify({
      schemaVersion: 1, name: 'profile-fixture', unit: 'mm', up: 'z',
      root: {
        id: 'root', kind: 'assembly', name: 'root', children: [{
          id: 'a', kind: 'part', name: 'A', version: 'v1',
          process: { id: 'fdm-pla-0.4', source: 'user', confirmedBy: 'fixture' },
        }], interfaces: [],
      },
    }));
    const project = projectStores(root);
    const writer = await beginRun(project.runStore, { kind: 'printability', title: 'stale profile' });
    await writer.json('report.json', { verdict: 'pass', profiles: [{ profileId: 'fdm-pla-0.4', profileHash: 'deadbeef' }] });
    const committed = await writer.commit({ status: 'pass', judgement: 'not-excluded', summary: 'stale profile', sourceVersionIds: ['v1'] });
    await writeFile(join(root, 'claims.json'), JSON.stringify({
      schemaVersion: 1, claims: [{ kind: 'manufacturability', statement: 'part is screened', runId: committed.id }],
    }));

    const plan = await buildDeliveryPlan(root);
    const pRow = plan.rows.find((r) => r.id === 'P:a');
    const cRow = plan.rows.find((r) => r.id === 'C:1');
    check(pRow?.status === 'unobserved' && /content hash changed/.test(pRow.why ?? ''),
      'the plan P row refuses a printability run whose profile content changed', JSON.stringify(pRow));
    check(cRow?.status === 'unobserved' && /P:a/.test(cRow.why ?? ''),
      'the manufacturability claim inherits the stale-profile part row', JSON.stringify(cRow));

    const audit = await auditDelivery(project, { claims: [{ kind: 'manufacturability', statement: 'part is screened' }] });
    check(audit.findings.some((f) => f.code === 'profile-premise-stale' && f.severity === 'warn'),
      'the audit reports the stale profile premise', JSON.stringify(audit.findings.find((f) => f.code === 'profile-premise-stale')));
    check(audit.findings.some((f) => f.code === 'claim-without-evidence' && f.severity === 'blocked' && /missing for: A/.test(f.detail)),
      'a manufacturing claim cannot be backed by a stale-profile run', JSON.stringify(audit.findings.filter((f) => f.code === 'claim-without-evidence')));

    const verified = await verify({ projectRoot: root });
    const delivery = verified.report.rows.find((r) => r.id === 'delivery');
    check(delivery?.missing.some((m) => /recorded content hash is no longer current/.test(m.why ?? '')) === true,
      'verify explicit claim check rejects a run whose profile premise changed', JSON.stringify(delivery?.missing));
    const make = await observeMake(root);
    check(make.status === 'warn' && make.failures.some((f) => f.code === 'make.profile-stale'),
      'the verify make observer does not pass a stale-profile run', JSON.stringify(make));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

console.log('\nevidence-core profile criteria\n');
{
  const resolved = await resolveProcessProfiles({ profileIds: ['fdm-pla-0.4'] });
  const currentHash = resolved.profiles[0] ? profileHash(resolved.profiles[0]) : '';
  check(resolved.errors.length === 0 && currentHash.length > 0,
    'the built-in profile resolves for criteria tests', resolved.errors.join('; '));
  const buildFor = (hash) => buildEvidenceIndex({
    context: context(), assembly: null,
    claims: [{ kind: 'manufacturability', statement: 'screened' }],
    runs: [run('r-profile', 'printability', ['v1'], {
      witness: { schemaVersion: 1, dependsOn: { profiles: [{ id: 'fdm-pla-0.4', hash }] } },
    })],
  });
  const staleIndex = await buildFor('old-hash');
  const staleWitness = staleIndex.witnesses.find((w) => w.runId === 'r-profile');
  check(staleWitness?.staleProfileIds?.includes('fdm-pla-0.4') === true,
    'a recorded profile whose current content hash differs marks the witness stale',
    JSON.stringify(staleWitness?.staleProfileIds));
  check(resolutionsById(staleIndex).get('claim:1:make:v1')?.status === 'stale',
    'the manufacturing obligation resolves stale when its profile premise changed',
    JSON.stringify(resolutionsById(staleIndex).get('claim:1:make:v1')));
  const currentIndex = await buildFor(currentHash);
  const currentWitness = currentIndex.witnesses.find((w) => w.runId === 'r-profile');
  check(!currentWitness?.staleProfileIds?.length && resolutionsById(currentIndex).get('claim:1:make:v1')?.status === 'covered',
    'a witness whose profile hash still matches remains covered',
    JSON.stringify({ stale: currentWitness?.staleProfileIds, resolution: resolutionsById(currentIndex).get('claim:1:make:v1') }));
}

console.log('\nevidence-core scope / BOM-only\n');
{
  const root = await mkdtemp(join(tmpdir(), 'scope-fixture-'));
  try {
    await mkdir(join(root, 'assembly'), { recursive: true });
    await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify({
      schemaVersion: 1, name: 'scope', unit: 'mm', up: 'z',
      root: { id: 'root', kind: 'assembly', name: 'root', children: [
        { id: 'a', kind: 'part', name: 'A', version: 'v1' },
        { id: 's', kind: 'part', name: 'S', version: 'vs', source: 'stock' },
        { id: 'b', kind: 'part', name: 'B', source: 'stock' },
      ] },
    }));
    const agreement = (revision, inEvidence) => ({
      schemaVersion: 1,
      revision,
      scope: {
        inEvidence,
        notPromised: ['torque', 'gear strength'],
        profiles: [{ process: 'fdm-pla-0.4', profile: 'fdm-pla-0.4', source: 'builtin' }],
      },
    });
    await writeFile(join(root, 'agreement.json'), JSON.stringify(agreement(3, ['geometry', 'assembly', 'motion'])));
    const index = await loadEvidenceIndex(root);
    check(index.context.agreementScope?.inEvidence.join(',') === 'assembly,geometry,motion' &&
      index.context.agreementScope?.notPromised.join(',') === 'gear strength,torque' &&
      index.context.agreementScope?.profiles.length === 1 &&
      index.context.agreementRevision === 3 && Boolean(index.context.agreementHash),
      'loader carries the declared agreement scope without deriving obligations',
      JSON.stringify({ scope: index.context.agreementScope, revision: index.context.agreementRevision }));
    const firstClosure = closureFromIndex(index);
    check(firstClosure.context.agreementScope?.inEvidence.join(',') === 'assembly,geometry,motion' &&
      firstClosure.obligations.length === 0,
      'closure carries agreement scope as context and still invents no obligations',
      JSON.stringify({ scope: firstClosure.context.agreementScope, obligations: firstClosure.obligations.length }));
    await writeFile(join(root, 'agreement.json'), JSON.stringify(agreement(4, ['geometry', 'assembly', 'motion', 'strength'])));
    const secondClosure = closureFromIndex(await loadEvidenceIndex(root));
    check(secondClosure.contextHash !== firstClosure.contextHash && secondClosure.snapshotHash !== firstClosure.snapshotHash,
      'a changed agreement scope changes the closure hashes',
      JSON.stringify({ before: firstClosure.contextHash, after: secondClosure.contextHash }));
    check(index.context.fabricatedVersionIds.join(',') === 'v1' && index.context.assemblyVersionIds.join(',') === 'v1,vs' &&
      index.context.stockVersionIds?.join(',') === 'vs' && index.context.bomOnlyPartIds?.join(',') === 'b',
      'loader separates fabricated, stock, and BOM-only scope', JSON.stringify({ fabricated: index.context.fabricatedVersionIds, assembly: index.context.assemblyVersionIds, stock: index.context.stockVersionIds, bomOnly: index.context.bomOnlyPartIds }));
    const closure = closureFromIndex(index);
    check(closure.context.stockVersionIds.join(',') === 'vs' && closure.context.bomOnlyPartIds.join(',') === 'b' && closure.status === 'empty',
      'closure carries stock/BOM-only scope without inventing evidence', JSON.stringify({ status: closure.status, context: closure.context }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

console.log('\nevidence-core closure\n');
{
  const build = (withWitness) => buildEvidenceIndex({
    context: context(),
    assembly: null,
    claims: [{ kind: 'assembly', statement: 'whole assembly' }],
    runs: withWitness ? [run('r1', 'assembly-check', ['v1'])] : [],
  });
  const closedIndex = await build(true);
  const closed = closureFromIndex(closedIndex);
  check(closed.status === 'closed' && closed.totals.required === 1 && closed.totals.closed === 1,
    'a covered claim closes the evidence snapshot', JSON.stringify({ status: closed.status, totals: closed.totals }));
  check(closed.sources.includes('claims') && /^[0-9a-f]{16}$/.test(closed.contextHash) && /^[0-9a-f]{16}$/.test(closed.snapshotHash),
    'closure records its declaration source and stable hashes', JSON.stringify({ sources: closed.sources, contextHash: closed.contextHash, snapshotHash: closed.snapshotHash }));
  const open = closureFromIndex(await build(false));
  check(open.status === 'open' && open.totals.open === 1 && open.obligations[0]?.status === 'missing',
    'a missing witness leaves the closure open', JSON.stringify({ status: open.status, totals: open.totals }));
  const again = closureFromIndex(await build(true));
  check(closed.snapshotHash === again.snapshotHash && closed.contextHash === again.contextHash,
    'the snapshot hash is deterministic across recomputation (generatedAt is excluded)');
  const withProfile = async (hash) => closureFromIndex(await buildEvidenceIndex({
    context: context(), assembly: null, claims: [{ kind: 'assembly', statement: 'whole assembly' }],
    runs: [run('r1', 'assembly-check', ['v1'], { witness: { schemaVersion: 1, dependsOn: { profiles: [{ id: 'fdm-petg', hash }] } } })],
  }));
  const profileA = await withProfile('hash-a');
  const profileB = await withProfile('hash-b');
  check(profileA.witnesses[0]?.id === 'r1' && profileA.witnesses[0]?.dependsOn.versions.join(',') === 'v1' &&
    profileA.witnesses[0]?.dependsOn.checker.kind === 'assembly-check' && profileA.witnesses[0]?.proves.includes('claim:1'),
    'the closure carries the selected witness and its normalized dependency premise', JSON.stringify(profileA.witnesses[0]));
  check(profileA.snapshotHash !== profileB.snapshotHash,
    'changing a profile dependency changes the closure snapshot hash (witness premise is bound)');
}

console.log('\nevidence-core receipt closure\n');
{
  const dir = await mkdtemp(join(tmpdir(), 'evidence-closure-'));
  try {
    const revision = await deliveryRevision(dir);
    await writeDeliveryReceipt(dir, revision, 'present');
    const receipt = await readDeliveryReceipt(dir);
    check(receipt?.closure?.schemaVersion === 1 && receipt.closure.status === 'empty',
      'a delivery receipt carries an evidence closure snapshot', JSON.stringify(receipt?.closure && { status: receipt.closure.status, totals: receipt.closure.totals }));
    check(/^[0-9a-f]{16}$/.test(receipt?.closure?.snapshotHash ?? ''),
      'the receipt closure has a stable snapshot hash', receipt?.closure?.snapshotHash);
    const replay = receipt?.closure ? await replayEvidenceClosure(dir, receipt.closure) : null;
    check(replay?.matches === true, 'the receipt closure replays from the same inputs');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}


console.log('\nevidence-core checker/fingerprint criteria\n');
{
  const recorded = run('r-checker', 'assembly-check', ['v1'], {
    witness: {
      schemaVersion: 1,
      dependsOn: { checker: { kind: 'assembly-check', version: '1.0.0', hash: 'old-hash' } },
    },
  });
  const claims = [{ kind: 'assembly', statement: 'whole assembly' }];
  const stale = await buildEvidenceIndex({
    context: context({ checkers: { 'assembly-check': { version: '1.0.0', hash: 'new-hash' } } }),
    assembly: null, claims, runs: [recorded],
  });
  check(byId(stale, 'claim:1')?.status === 'stale' && /premise/.test(byId(stale, 'claim:1')?.why ?? ''),
    'a changed checker implementation makes the run stale', JSON.stringify(byId(stale, 'claim:1')));
  const current = await buildEvidenceIndex({
    context: context({ checkers: { 'assembly-check': { version: '1.0.0', hash: 'old-hash' } } }),
    assembly: null, claims, runs: [recorded],
  });
  check(byId(current, 'claim:1')?.status === 'covered',
    'a matching checker implementation keeps the run current', JSON.stringify(byId(current, 'claim:1')));
  const dir = await mkdtemp(join(tmpdir(), 'evidence-checker-'));
  try {
    const store = openRunStore(dir);
    const writer = await beginRun(store, { kind: 'assembly-check', title: 'fingerprint' });
    await writer.commit({ status: 'pass', judgement: 'not-excluded', summary: 'fingerprint', sourceVersionIds: ['v1'] });
    const committed = await readRun(store, 'r001').catch(() => null);
    check(typeof committed?.witness?.dependsOn?.checker?.version === 'string' &&
      /^[0-9a-f]{16}$/.test(committed?.witness?.dependsOn?.checker?.hash ?? ''),
      'new runs record the current checker version and hash', JSON.stringify(committed?.witness));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

console.log('\nevidence-core agreement scope\n');
{
  const baseContext = (over = {}) => context({
    fabricatedVersionIds: ['v1', 'v2'],
    partVersionIds: { a: ['v1'], b: ['v2'] },
    ...over,
  });
  const scope = (inEvidence, notPromised = []) => ({ inEvidence, notPromised, profiles: [] });
  const makeIndex = (agreementScope) => buildEvidenceIndex({
    context: baseContext({ agreementScope }),
    assembly: null,
    claims: [
      { kind: 'manufacturability', statement: 'all parts screened' },
      { kind: 'assembly', statement: 'the assembly is checked' },
      { kind: 'motion', statement: 'the mechanism turns' },
    ],
    runs: [
      run('r-make1', 'printability', ['v1']),
      run('r-make2', 'printability', ['v2']),
      run('r-asm', 'assembly-check', ['v1', 'v2']),
      run('r-motion', 'motion', ['v1']),
    ],
  });
  const parts = await makeIndex(scope(['a'], ['b']));
  const makeA = parts.obligations.find((o) => o.id === 'claim:1:make:v1');
  const makeB = parts.obligations.find((o) => o.id === 'claim:1:make:v2');
  check(makeA?.required === true && makeB?.required === false && /not promised/.test(makeB?.scopeNote ?? ''),
    'agreement.scope part ids narrow obligations and notPromised wins', JSON.stringify({ makeA, makeB }));
  check(parts.resolutions.find((r) => r.obligationId === makeA?.id)?.status === 'covered',
    'an in-scope part obligation still resolves to its witness');
  const domains = await makeIndex(scope(['motion', 'assembly'], ['manufacturability']));
  check(domains.obligations.find((o) => o.id === 'claim:1:make:v1')?.required === false &&
    domains.obligations.find((o) => o.id === 'claim:2')?.required === true &&
    domains.obligations.find((o) => o.id === 'claim:3')?.required === true,
    'agreement.scope domain labels narrow by obligation domain', JSON.stringify(domains.obligations.map((o) => [o.id, o.required, o.scopeNote])));
  const noScope = await makeIndex(undefined);
  check(noScope.obligations.every((o) => o.required === true),
    'without an agreement every obligation stays required');
}

console.log('\nevidence-core handoff and structured waiver\n');
{
  const handoff = await buildEvidenceIndex({
    context: context({ fabricatedVersionIds: [], assemblyVersionIds: [] }),
    assembly: null,
    claims: [],
    runs: [],
    obligations: [{
      id: 'make:custom', kind: 'claim', source: 'manifest', target: 'custom part',
      required: true, checkKinds: [], versionIds: ['v1'], versionMode: 'all',
      handoff: { reason: 'custom-process: no harness evaluator' },
    }],
  });
  check(byId(handoff, 'make:custom')?.status === 'handoff' && byId(handoff, 'make:custom')?.code === 'claim-handoff',
    'an explicit custom-process handoff is a distinct status, not missing evidence', JSON.stringify(byId(handoff, 'make:custom')));

  const waived = await buildEvidenceIndex({
    context: context(),
    assembly: null,
    claims: [{ kind: 'assembly', statement: 'whole assembly' }],
    runs: [],
    waivers: [{ id: 'w1', finding: 'claim:1', reason: 'user accepted the gap', expiresAt: '2999-01-01T00:00:00.000Z' }],
  });
  const res = byId(waived, 'claim:1');
  check(res?.status === 'waived' && res?.waiverId === 'w1' && /waived by evidence-exceptions/.test(res?.why ?? ''),
    'an attributed evidence-exceptions entry turns an open obligation into waived', JSON.stringify(res));
  const closed = closureFromIndex(waived);
  check(closed.status === 'closed' && closed.totals.waived === 1 && closed.totals.open === 0,
    'a waived obligation is visible in the closure and closes it',
    JSON.stringify({ status: closed.status, totals: closed.totals }));

  // The loader must read evidence-exceptions.json, not only the direct input.
  const dir = await mkdtemp(join(tmpdir(), 'evidence-waiver-'));
  try {
    await writeFile(join(dir, 'claims.json'), JSON.stringify({
      schemaVersion: 1, claims: [{ kind: 'assembly', statement: 'whole assembly' }],
    }));
    await writeFile(join(dir, 'evidence-exceptions.json'), JSON.stringify({
      schemaVersion: 1,
      exceptions: [{ id: 'w-loader', finding: 'claim-without-witness', reason: 'accepted gap', expiresAt: '2999-01-01T00:00:00.000Z' }],
    }));
    const loaded = await loadEvidenceIndex(dir);
    check(byId(loaded, 'claim:1')?.status === 'waived' && byId(loaded, 'claim:1')?.waiverId === 'w-loader',
      'the evidence loader applies active evidence-exceptions as waivers', JSON.stringify(byId(loaded, 'claim:1')));
    const expired = await mkdtemp(join(tmpdir(), 'evidence-waiver-expired-'));
    try {
      await writeFile(join(expired, 'claims.json'), JSON.stringify({
        schemaVersion: 1, claims: [{ kind: 'assembly', statement: 'whole assembly' }],
      }));
      await writeFile(join(expired, 'evidence-exceptions.json'), JSON.stringify({
        schemaVersion: 1,
        exceptions: [{ id: 'w-old', finding: 'claim-without-witness', reason: 'old', expiresAt: '2000-01-01T00:00:00.000Z' }],
      }));
      const loadedExpired = await loadEvidenceIndex(expired);
      check(byId(loadedExpired, 'claim:1')?.status !== 'waived',
        'an expired evidence-exceptions entry does not waive an obligation', JSON.stringify(byId(loadedExpired, 'claim:1')));
    } finally {
      await rm(expired, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}


console.log('\nevidence-core assembly witness determinism\n');
{
  const index = await buildEvidenceIndex({
    context: context(), assembly: null,
    claims: [{ kind: 'assembly', statement: 'whole assembly' }],
    runs: [
      run('r-b', 'assembly-check', ['v1']),
      run('r-a', 'assembly-check', ['v1']),
    ],
  });
  check(byId(index, 'claim:1')?.witnessIds[0] === 'r-a',
    'equally fresh assembly witnesses resolve to one deterministic run',
    JSON.stringify(byId(index, 'claim:1')));
}


console.log('\nevidence-core process criteria (site policy)\n');
{
  const fiveAxis = manufacturingRoute('cnc-5axis');
  check(fiveAxis.kinds.includes('printability') && fiveAxis.kinds.includes('machinability'),
    'a partial composite process accepts any built-in evaluator it names', JSON.stringify(fiveAxis));
  const custom = manufacturingRoute('shop-specific-process');
  check(custom.kinds.length === 0 && /process catalog|custom process/.test(custom.why ?? ''),
    'an unknown/custom process is an explicit handoff, not an FDM fallback', JSON.stringify(custom));
  check(manufacturingRoute(undefined).kinds.join(',') === 'printability',
    'an undeclared process keeps the historical printability default');

  const root = await mkdtemp(join(tmpdir(), 'process-policy-'));
  try {
    await mkdir(join(root, 'assembly'), { recursive: true });
    await mkdir(join(root, 'cad-data/parts'), { recursive: true });
    await writeFile(join(root, 'cad-data/parts/manifest.json'), JSON.stringify({
      schemaVersion: 1,
      parts: [
        { id: 'p1', name: 'Rotor', nameSource: 'agent', role: 'printed', createdAt: VT, lastActiveAt: VT, versionIds: ['v1'] },
        { id: 'p2', name: 'Stub', nameSource: 'agent', role: 'printed', createdAt: VT, lastActiveAt: VT, versionIds: ['v2'] },
      ],
    }));
    await writeFile(join(root, 'cad-data/manifest.json'), JSON.stringify({
      versions: [
        { id: 'v1', timestamp: VT, partId: 'p1' },
        { id: 'v2', timestamp: VT, partId: 'p2' },
      ],
    }));
    await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify({
      schemaVersion: 1, name: 'process-fixture', unit: 'mm', up: 'z',
      root: {
        id: 'root', kind: 'assembly', name: 'root', children: [
          { id: 'p1', kind: 'part', name: 'Rotor', version: 'v1', process: { id: 'cnc-5axis', source: 'user', confirmedBy: 'fixture' } },
          { id: 'p2', kind: 'part', name: 'Stub', version: 'v2', process: { id: 'cnc-5axis', source: 'user', confirmedBy: 'fixture' } },
        ], interfaces: [],
      },
    }));
    const project = projectStores(root);
    const writer = await beginRun(project.runStore, { kind: 'machinability', title: 'cnc access' });
    await writer.json('report.json', { verdict: 'not-excluded', findings: [] });
    await writer.commit({ status: 'pass', judgement: 'not-excluded', summary: 'cnc access', sourceVersionIds: ['v1'] });

    const scoped = await auditDelivery(project, { claims: [{ kind: 'manufacturability', statement: 'Rotor CNC access', versionIds: ['v1'] }] });
    check(!scoped.findings.some((f) => f.code === 'claim-without-evidence' && /missing for: Rotor/.test(f.detail)),
      'audit accepts a built-in additional evaluator kind for a composite process', JSON.stringify(scoped.findings.filter((f) => /claim-without|process-handoff/.test(f.code))));
    check(!scoped.findings.some((f) => f.code === 'process-handoff'),
      'a process with a built-in evaluator is not reported as a handoff');
    const unscoped = await auditDelivery(project, { claims: [{ kind: 'manufacturability', statement: 'all parts screened' }] });
    check(unscoped.findings.some((f) => f.code === 'claim-without-evidence' && /missing for: Stub/.test(f.detail) && !/Rotor/.test(f.detail)),
      'an unscoped manufacturing claim still requires every fabricated part', JSON.stringify(unscoped.findings.filter((f) => f.code === 'claim-without-evidence')));

    await writeFile(join(root, 'claims.json'), JSON.stringify({
      schemaVersion: 1,
      claims: [{ kind: 'manufacturability', statement: 'Rotor CNC access', versionIds: ['v1'] }],
    }));
    const plan = await buildDeliveryPlan(root);
    const rotorRow = plan.rows.find((r) => r.id === 'P:p1');
    const claimRow = plan.rows.find((r) => r.id === 'C:1');
    check(rotorRow?.status !== 'unobserved' && claimRow?.status !== 'unobserved',
      'the plan accepts the same built-in evaluator set and honors the claim scope',
      JSON.stringify({ rotor: rotorRow, claim: claimRow }));

    const make = await observeMake(root);
    check(!make.failures.some((f) => /Rotor/.test(f.what ?? '') && /make\.(coverage|handoff)/.test(f.code ?? '')),
      'the make observer accepts any built-in evaluator named by the process', JSON.stringify(make.failures));
    const core = await buildEvidenceIndex({
      context: {
        projectRoot: root, fabricatedVersionIds: ['v1', 'v2'], assemblyVersionIds: ['v1', 'v2'],
        supersededVersionIds: [], versionTimes: { v1: VT, v2: VT },
        processByVersion: { v1: 'cnc-5axis', v2: 'cnc-5axis' },
      },
      assembly: null,
      claims: [{ kind: 'manufacturability', statement: 'Rotor CNC access', versionIds: ['v1'] }],
      runs: [],
    });
    check(core.obligations.length === 1 && core.obligations[0].checkKinds.includes('machinability') &&
      core.obligations[0].checkKinds.includes('printability'),
      'core manufacturing obligations use the declared process evaluator set', JSON.stringify(core.obligations));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

console.log(failures ? `\naccept-evidence-core: ${failures} FAILURE(S)` : '\naccept-evidence-core: OK');
process.exit(failures === 0 ? 0 : 1);

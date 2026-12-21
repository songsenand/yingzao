// Acceptance for the declared single-part delivery scope.
//
//   node scripts/accept-single-part-scope.mjs
//
// A project is single-part scope only when it has exactly one direct part,
// no subassembly, no declared interface, and an explicit brief/claims scope
// that does not ask for assembly, motion or retention. Its fit row is N/A and
// interference/interface evidence is not demanded. Printability, visual review
// and the check_assembly insertion-path evidence stay required.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { verify } from '../src/host/verify/index.ts';
import { auditDelivery } from '../src/host/delivery-audit.ts';
import { buildDeliveryPlan } from '../src/host/deliver-plan.ts';
import { auditExport } from '../src/host/export-gate.ts';
import { projectStores } from '../src/host/project.ts';
import { singlePartFitScope } from '../src/host/single-part-scope.ts';
import { loadAssemblyManifest } from '../src/host/manifest.ts';
import { loadClaims } from '../src/host/verify/claims.ts';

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

async function makeProject(name, options = {}) {
  const {
    claimsKind = 'manufacturability',
    briefVerify = ['manufacturability'],
    includeCheck = true,
    includeInsertion = true,
    insertionMissing = false,
    checkStatus = 'pass',
    children,
  } = options;
  const root = join(tmp, name);
  const part = {
    id: 'box', name: 'box', kind: 'part', version: 'v001', source: 'generated', role: 'printed',
    material: 'PETG', process: { id: 'fdm-pla-0.4', source: 'user' },
    ...(includeInsertion
      ? { insertions: [{ axis: [0, 0, 1], travelMm: 20, by: 'user', note: 'open-top box' }] }
      : {}),
  };
  const manifest = {
    schemaVersion: 1, name, unit: 'mm', up: 'z',
    root: {
      id: 'root', name: 'root', kind: 'assembly',
      children: children ?? [part],
      interfaces: [],
      brief: {
        processes: ['fdm-pla-0.4'],
        verify: briefVerify,
        buyVsMake: [],
        limits: { source: 'none', by: 'assumed', note: 'single-part acceptance fixture' },
      },
    },
    manufacturing: {
      allowed: [{ id: 'fdm-pla-0.4' }],
      approvedBy: 'user', approvedAt: '2026-01-01',
      mixApprovedBy: 'user', mixApprovedAt: '2026-01-01',
    },
    claims: [{ kind: claimsKind, statement: `${claimsKind} claim for the fixture` }],
  };
  await write(join(root, 'assembly/assembly.json'), manifest);
  await write(join(root, 'claims.json'), {
    schemaVersion: 1,
    claims: [{ kind: claimsKind, statement: `${claimsKind} claim for the fixture` }],
  });
  await write(join(root, 'PROMPT.md'), '# single-part scope fixture\n');
  await write(join(root, 'cad-data/manifest.json'), {
    versions: [{
      id: 'v001', timestamp: ISO, userIntent: 'test', parentVersion: null, partId: 'p1', status: 'draft',
    }],
  });
  await write(join(root, 'cad-data/parts/manifest.json'), {
    schemaVersion: 1,
    parts: [{
      id: 'p1', name: 'box', createdAt: ISO, lastActiveAt: ISO, versionIds: ['v001'], role: 'printed',
    }],
  });
  await write(join(root, 'cad-data/versions/v001/visual-review.json'), {
    schemaVersion: 1, versionId: 'v001', reviewedAt: '2026-01-01T00:03:00.000Z',
    views: ['top', 'iso'], sections: [], notes: ['fixture review'], images: [], source: 'review_visual',
  });

  const runs = [{
    id: 'r001', kind: 'printability', timestamp: '2026-01-01T00:01:00.000Z',
    title: 'printability', status: 'pass', judgement: 'not-excluded', summary: 'ok',
    sourceVersionIds: ['v001'],
  }];
  await write(join(root, 'cad-data/runs/r001/run.json'), runs[0]);
  await write(join(root, 'cad-data/runs/r001/report.json'), {
    versionId: 'v001', verdict: 'not-excluded', minWallMm: 2, minWallAtMm: [0, 0, 0],
    findings: [], watertight: true, profiles: [{ profileId: 'fdm-pla-0.4' }],
  });

  if (includeCheck) {
    const checkRun = {
      id: 'r002', kind: 'assembly-check', timestamp: '2026-01-01T00:02:00.000Z',
      title: 'single-part insertion check', status: checkStatus,
      judgement: checkStatus === 'pass' ? 'difficult' : 'excluded',
      summary: '0 interfaces · insertion', sourceVersionIds: ['v001'],
    };
    runs.push(checkRun);
    await write(join(root, 'cad-data/runs/r002/run.json'), checkRun);
    await write(join(root, 'cad-data/runs/r002/report.json'), {
      overallStatus: checkStatus,
      results: [],
      undeclared: [],
      summary: { interfaces: 0, pass: 0, hardViolations: 0, undeclared: 0 },
      insertionCoverage: {
        parts: 1,
        missing: insertionMissing ? 1 : 0,
        missingParts: insertionMissing ? ['box'] : [],
        missingDetails: insertionMissing ? [{ part: 'box', reason: 'no insertions and no insertionWaived' }] : [],
        declared: includeInsertion && !insertionMissing ? 1 : 0,
        waived: 0,
      },
      insertions: insertionMissing ? [] : [{ part: 'box', verdict: 'free', clearedAt: 0 }],
    });
  }
  await write(join(root, 'cad-data/runs/manifest.json'), { schemaVersion: 1, runs });
  return root;
}

const tmp = await mkdtemp(join(tmpdir(), 'single-part-scope-'));
try {
  // ── 1. positive: one part, manufacturing-only scope ─────────────────────
  const okRoot = await makeProject('ok');
  const stores = projectStores(okRoot);
  const ok = await verify({ projectRoot: okRoot });
  const fitRow = ok.report.rows.find((r) => r.id === 'fit');
  check(fitRow?.status === 'not-applicable', 'single part: fit row is not-applicable', fitRow?.status);
  check(!ok.report.rows.some((r) => r.missing.some((m) => m.evidence.includes('validate_assembly'))),
    'single part: no missing validate_assembly obligation');
  check(!ok.report.findings.some((f) => f.code === 'missing-assembly' || f.code === 'no-declared-interfaces'),
    'single part: empty fit is not reported as missing evidence',
    json(ok.report.findings.map((f) => f.code)));
  check(ok.report.verdict === 'pass', 'single part: verify verdict pass', ok.report.verdict);

  const audit = await auditDelivery(stores, { claims: [{ kind: 'manufacturability', statement: 'fixture' }] });
  check(audit.verdict === 'not-excluded', 'single part: audit not-excluded', audit.verdict);
  check(!audit.findings.some((f) => f.code === 'insertion-check-missing'),
    'single part: current insertion check clears the audit');

  const plan = await buildDeliveryPlan(okRoot, { checks: false });
  const assemblyRow = plan.rows.find((r) => r.id === 'A:assembly');
  check(assemblyRow?.status === 'pass' && assemblyRow?.check === 'check_assembly',
    'single part: plan uses check_assembly for the insertion path',
    json(assemblyRow));
  check(plan.planVerdict === 'not-excluded', 'single part: plan not-excluded', plan.planVerdict);

  const gate = await auditExport(stores);
  check(gate.verdict === 'pass', 'single part: export gate passes', `${gate.verdict} ${json(gate.findings.map((f) => `${f.severity}:${f.code}`))}`);

  // ── 2. the insertion path is still mandatory ─────────────────────────────
  const noCheckRoot = await makeProject('no-check', { includeCheck: false });
  const noCheck = await verify({ projectRoot: noCheckRoot });
  const noCheckAudit = await auditDelivery(projectStores(noCheckRoot), {
    claims: [{ kind: 'manufacturability', statement: 'fixture' }],
  });
  check(noCheck.report.rows.find((r) => r.id === 'fit')?.status === 'not-applicable',
    'no check: fit stays N/A');
  check(noCheckAudit.findings.some((f) => f.code === 'insertion-check-missing' && f.severity === 'blocked'),
    'no check: audit blocks because the insertion path is unverified',
    json(noCheckAudit.findings.map((f) => f.code)));
  check(noCheck.report.verdict === 'blocked', 'no check: verify blocked via audit finding', noCheck.report.verdict);

  const missingRoot = await makeProject('missing-path', { includeInsertion: false, insertionMissing: true, checkStatus: 'fail' });
  const missingAudit = await auditDelivery(projectStores(missingRoot), {
    claims: [{ kind: 'manufacturability', statement: 'fixture' }],
  });
  check(missingAudit.findings.some((f) => f.code === 'insertion-missing' && f.severity === 'blocked'),
    'missing path: still blocks in single-part scope',
    json(missingAudit.findings.map((f) => f.code)));

  // ── 3. scope must be explicit and one-part only ─────────────────────────
  const bare = singlePartFitScope(
    { root: { id: 'root', kind: 'assembly', children: [{ id: 'box', kind: 'part' }], brief: { verify: [] } } },
    [],
  );
  check(bare.applicable === false, 'scope requires an explicit declaration', bare.reason);
  check(singlePartFitScope(null, []).applicable === false, 'no manifest is not single-part scope');

  const denyCases = [
    ['claims ask for assembly', { claimsKind: 'assembly' }],
    ['brief asks for motion', { briefVerify: ['manufacturability', 'motion'] }],
    ['a subassembly wrapper', { children: [{ id: 'unit', name: 'unit', kind: 'assembly', children: [{ id: 'box', name: 'box', kind: 'part', version: 'v001' }] }] }],
    ['multiple parts', { children: [
      { id: 'box1', name: 'box1', kind: 'part', version: 'v001' },
      { id: 'box2', name: 'box2', kind: 'part', version: 'v001' },
    ] }],
  ];
  for (const [label, options] of denyCases) {
    const root = await makeProject(`deny-${label.replace(/[^a-z]+/gi, '-').toLowerCase()}`, options);
    const manifest = await loadAssemblyManifest(join(root, 'assembly/assembly.json'));
    const claims = await loadClaims(root);
    const scope = singlePartFitScope(manifest, claims.claims);
    check(scope.applicable === false, `scope denied: ${label}`, scope.reason);
  }

  const assemblyClaim = await makeProject('assembly-claim', { claimsKind: 'assembly' });
  const assemblyVerify = await verify({ projectRoot: assemblyClaim });
  check(assemblyVerify.report.rows.find((r) => r.id === 'fit')?.status !== 'not-applicable',
    'assembly claim: fit is not N/A');
  check(assemblyVerify.report.findings.some((f) => f.code === 'no-declared-interfaces'),
    'assembly claim: zero-interface contract is still visible',
    json(assemblyVerify.report.findings.map((f) => f.code)));

  const multiRoot = await makeProject('multi-part', {
    children: [
      { id: 'box1', name: 'box1', kind: 'part', version: 'v001' },
      { id: 'box2', name: 'box2', kind: 'part', version: 'v001' },
    ],
  });
  const multi = await verify({ projectRoot: multiRoot });
  check(multi.report.rows.find((r) => r.id === 'fit')?.status !== 'not-applicable',
    'multiple parts: fit is not N/A');
  check(multi.report.findings.some((f) => f.code === 'no-declared-interfaces'),
    'multiple parts with zero interfaces: still blocked',
    json(multi.report.findings.map((f) => f.code)));

  // A single part with an interface is not scoped out either.
  const ifaceRoot = await makeProject('interface', {
    children: [{
      id: 'box', name: 'box', kind: 'part', version: 'v001',
      insertions: [{ axis: [0, 0, 1], travelMm: 20, by: 'user', note: 'open-top box' }],
    }],
  });
  // Add a synthetic self-interface after writing, then reload.
  const ifaceManifestPath = join(ifaceRoot, 'assembly/assembly.json');
  const ifaceManifest = JSON.parse(await readFile(ifaceManifestPath, 'utf8'));
  ifaceManifest.root.interfaces = [{
    id: 'I1', a: 'box.top', b: 'box.bottom', type: '贴合', severity: 'hard',
    check: 'distance', tolerance: { min: -1, max: 1 },
  }];
  await write(ifaceManifestPath, ifaceManifest);
  const iface = await verify({ projectRoot: ifaceRoot });
  check(iface.report.rows.find((r) => r.id === 'fit')?.status !== 'not-applicable',
    'interface: a declared interface brings fit back into scope');
} finally {
  await rm(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

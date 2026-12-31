#!/usr/bin/env node
// Purchase reference menu + project-level approval.
//
// This is a policy gate, not inventory: the user-level menu remembers preferred
// purchased parts; every project still needs the user's approval. The core
// properties: no menu file is required; history never grants current approval;
// approvals are project-local and travel with the project; corrupt menus do not
// block design; approval changes do not stale geometry evidence.

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = await mkdtemp(join(tmpdir(), 'cad-purchase-home-'));
process.env.DSH_HOME = HOME;

const {
  purchaseCommand, purchaseMenuPath, purchaseApprovalsPath, readPurchaseMenu,
  purchaseGateFindings, purchasePolicyAppliesToVersion, queryPurchaseMenu,
} = await import('../src/host/purchase-approvals.ts');
const { projectStores } = await import('../src/host/project.ts');
const { auditDelivery } = await import('../src/host/delivery-audit.ts');
const { deliveryRevision, computeDeliveryState } = await import('../src/host/delivery-state.ts');
const { auditExportForVersion } = await import('../src/host/export-gate.ts');
const { loadAssemblyManifest } = await import('../src/host/manifest.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const json = async (path, value) => {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
};

function libraryRef(specId = 'iso4762.M5x16') {
  return { specId, lod: 'fit', catalogVersion: 'library-v0', package: 'core', family: 'iso4762' };
}

async function project(name, { library = true } = {}) {
  const root = join(HOME, name);
  await mkdir(join(root, 'cad-data'), { recursive: true });
  await mkdir(join(root, 'assembly'), { recursive: true });
  await json(join(root, 'cad-data/project.json'), { schemaVersion: 1, name });
  const versions = [
    ...(library ? [{
      id: 'v001', timestamp: '2026-01-01T00:00:00.000Z', userIntent: 'library part',
      parentVersion: null, partId: 'p001', status: 'draft', libraryRef: libraryRef(),
    }] : []),
    {
      id: 'v002', timestamp: '2026-01-02T00:00:00.000Z', userIntent: 'printed plate',
      parentVersion: null, partId: 'p002', status: 'draft', source: { kind: 'generated' },
    },
  ];
  await json(join(root, 'cad-data/manifest.json'), { versions });
  const children = [
    ...(library ? [{ id: 'screw', name: 'M5×16 内六角', kind: 'part', version: 'v001', source: 'stock', role: 'purchased' }] : []),
    { id: 'nut', name: 'M5 螺母（非标）', kind: 'part', source: 'stock', role: 'purchased', stockRef: 'BIN-N-17' },
    { id: 'gasket', name: 'O 形圈（参照件）', kind: 'part', source: 'stock', role: 'reference' },
    { id: 'plate', name: '打印板', kind: 'part', version: 'v002', source: 'generated', role: 'printed' },
  ];
  await json(join(root, 'assembly/assembly.json'), {
    schemaVersion: 1, name, unit: 'mm', up: 'z',
    root: { id: 'root', name, kind: 'assembly', children },
  });
  return root;
}

try {
  const a = await project('project-a');
  const pa = projectStores(a);
  const b = await project('project-b');
  const pb = projectStores(b);

  check(purchaseMenuPath().startsWith(join(HOME, 'cad', 'reference')), 'menu path is user-level under $DSH_HOME/cad/reference', purchaseMenuPath());
  check(purchaseApprovalsPath(a) === join(a, 'cad-data', 'purchase-approvals.json'), 'approval path is project-level cad-data', purchaseApprovalsPath(a));

  const menu0 = await readPurchaseMenu();
  check(menu0.entries.length === 0 && menu0.readable, 'missing menu reads as empty, not an error');

  const pending = await purchaseCommand(pa, { op: 'pending' });
  check(pending.counts.total === 2, 'only purchased BOM nodes are listed (library + BOM-only; reference/printed excluded)', JSON.stringify(pending.counts));
  check(pending.items.some((item) => item.kind === 'library' && item.ref.startsWith('library:iso4762.M5x16@')), 'library identity is exact spec + catalog version');
  check(pending.items.some((item) => item.kind === 'bom' && item.ref.startsWith('bom:')), 'BOM-only stock node has a project-local identity');
  const refs = pending.items.map((item) => item.ref);

  const beforeRevision = await deliveryRevision(a);
  check(await purchasePolicyAppliesToVersion(pa, 'v001') === true, 'a purchased version is covered by the purchase policy');
  check(await purchasePolicyAppliesToVersion(pa, 'v002') === false, 'a printed version is not covered by the purchase policy');
  const printedGate = await auditExportForVersion(pa, 'v002');
  check(!printedGate.findings.some((f) => f.code.startsWith('purchase-')), 'single printed-part export ignores other purchases pending');
  const printedState = await computeDeliveryState(a, { versionId: 'v002' });
  check(!printedState.blockers.some((b) => b.id.startsWith('purchase-')), 'present of a printed part is not blocked by other purchases');
  const audit0 = await auditDelivery(pa, { visualReview: 'off', scanPaths: [] });
  check(audit0.findings.some((f) => f.code === 'purchase-unapproved'), 'delivery audit blocks unapproved purchased parts');
  check(!audit0.findings.some((f) => f.code === 'purchase-unapproved' && /O 形圈/.test(f.detail)), 'reference parts are not in the purchase gate');

  const purchasedState = await computeDeliveryState(a, { versionId: 'v001' });
  check(purchasedState.blockers.some((b) => b.id === 'purchase-unapproved'), 'present of an unapproved purchased part is blocked');
  const exceptionFile = join(a, 'cad-data', 'evidence-exceptions.json');
  await json(exceptionFile, { schemaVersion: 1, exceptions: [{
    id: 'ex-purchase', finding: 'purchase-unapproved', reason: 'try to waive', expiresAt: '2099-01-01',
  }] });
  const waived = await auditExportForVersion(pa, 'v001');
  check(waived.findings.some((f) => f.code === 'purchase-unapproved' && f.severity === 'blocked' && !f.exceptionId),
    'evidence exceptions cannot waive purchase approval');
  await rm(exceptionFile, { force: true });
  const bad = await purchaseCommand(pa, { op: 'approve', refs: ['no-such-ref'] }).then(() => null, (error) => error);
  check(bad instanceof Error && /unknown purchase ref/.test(String(bad.message)), 'unknown ref is refused');

  const approved = await purchaseCommand(pa, { op: 'approve', refs, note: 'user confirmed for project A' }, { sessionId: 'test-session' });
  check(approved.counts.pending === 0 && approved.counts.approved === 2, 'all refs approved in one batch', JSON.stringify(approved.counts));
  check(approved.decisions.every((d) => d.by === 'user' && d.recordedBy === 'test-session'), 'agent-recorded decisions keep the user/recorder provenance');
  check(existsSync(purchaseApprovalsPath(a)), 'project approval file is written beside cad-data');
  check((await deliveryRevision(a)) === beforeRevision, 'recording approval does not change the delivery revision');

  const menu1 = await readPurchaseMenu();
  check(menu1.readable && menu1.entries.some((e) => e.key === 'library:iso4762.M5x16'), 'approval grows the user-level library menu');
  check(menu1.entries.every((e) => !('availability' in e) && !('quantity' in e)), 'menu stores no inventory/availability fields');
  check((await purchaseCommand(pa, { op: 'menu', query: 'm5' })).menu.some((e) => e.key === 'library:iso4762.M5x16'), 'menu search finds the approved part');
  check((await queryPurchaseMenu(menu1.entries, { group: 'fasteners' })).total === 0, 'unrelated group filter returns nothing');

  const pendingB = await purchaseCommand(pb, { op: 'pending' });
  check(pendingB.items.find((item) => item.kind === 'library')?.previouslyApproved === true, 'a previous approval appears as preference in a second project');
  check(pendingB.items.find((item) => item.kind === 'library')?.status === 'pending', 'history does NOT grant this project permission');
  const manifestB = await loadAssemblyManifest(join(b, 'assembly/assembly.json'));
  check((await purchaseGateFindings(pb, manifestB, new Map([
    ['v001', { id: 'v001', timestamp: '2026-01-01T00:00:00.000Z', userIntent: 'library', parentVersion: null, partId: 'p001', status: 'draft', libraryRef: libraryRef() }],
  ]))).some((f) => f.code === 'purchase-unapproved'), 'second project is still blocked without its own approval');

  const rejected = await purchaseCommand(pa, { op: 'reject', refs: [refs.find((ref) => ref.startsWith('bom:'))] });
  check(rejected.counts.rejected === 1, 'rejection is recorded');
  const auditRejected = await auditDelivery(pa, { visualReview: 'off', scanPaths: [] });
  check(auditRejected.findings.some((f) => f.code === 'purchase-rejected'), 'rejected purchased part blocks delivery');

  const menuFile = purchaseMenuPath();
  await writeFile(menuFile, '{ broken');
  const afterCorrupt = await purchaseCommand(pb, { op: 'pending' });
  check(afterCorrupt.warnings.some((w) => /cannot read|expected/.test(w)), 'corrupt menu is a warning, not a delivery blocker');
  const newRefsB = afterCorrupt.items.map((item) => item.ref);
  const approvedB = await purchaseCommand(pb, { op: 'approve', refs: newRefsB });
  check(approvedB.counts.approved === 2, 'approval still works with a corrupt menu');
  check((await readFile(menuFile, 'utf8')) === '{ broken', 'a corrupt menu is not silently overwritten');

  await writeFile(purchaseApprovalsPath(b), '{ broken');
  const auditBroken = await auditDelivery(pb, { visualReview: 'off', scanPaths: [] });
  check(auditBroken.findings.some((f) => f.code === 'purchase-approvals-unreadable'), 'corrupt project approvals block instead of granting approval');

  const clean = await project('project-clean', { library: false });
  const cleanItems = await purchaseCommand(projectStores(clean), { op: 'pending' });
  check(cleanItems.items.length === 1 && cleanItems.items[0].kind === 'bom', 'clean project has only its own BOM-only purchase node');

  console.log(`\naccept-purchase-approval: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
} finally {
  await rm(HOME, { recursive: true, force: true });
}

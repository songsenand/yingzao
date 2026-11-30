// Acceptance for part retirement (third state) and the contract cascade.
//
// The problem this closes: parts were append-only, so abandoned geometry stayed
// in the navigator, the whole-machine preview, generate_part's ambiguity prompt
// and preflight forever. Deleting is not the fix — versions keep their partId,
// assembly nodes still pin versions, and stray STLs become blocked findings.
//
// This checks the data model, the wire, the impact computation, the sealed
// cascade (one revision, recorded reason) and the "no new ghost nodes" guard.
//   node scripts/accept-parts-retire.mjs
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const {
  attachVersion, createPart, createUniquePart, listParts, retirePart, unretirePart,
} = await import('../src/host/parts.ts');
const { openPartStore } = await import('../src/host/parts.ts');
const { buildProductsWire } = await import('../src/host/products.ts');
const { openVersionStore } = await import('../src/host/version.ts');
const { openRunStore } = await import('../src/host/runs.ts');
const { writeAssemblyContract, readContractState } = await import('../src/host/assembly-contract.ts');
const { prepareAssemblyWrite } = await import('../src/host/write-assembly.ts');
const { computeRetireImpact, cascadeRetireContract } = await import('../src/host/retire.ts');
const { auditDelivery } = await import('../src/host/delivery-audit.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const root = await mkdtemp(join(tmpdir(), 'cad-retire-'));
const data = join(root, 'cad-data');
await mkdir(join(data, 'versions', 'v001'), { recursive: true });
await mkdir(join(data, 'versions', 'v002'), { recursive: true });
await writeFile(join(data, 'manifest.json'), JSON.stringify({
  schemaVersion: 1,
  versions: [
    { id: 'v001', timestamp: '2026-11-29T00:00:00.000Z', userIntent: '甲', parentVersion: null, status: 'approved', solid: true },
    { id: 'v002', timestamp: '2026-11-29T00:01:00.000Z', userIntent: '乙', parentVersion: null, status: 'approved', solid: true },
  ],
}, null, 2));
const project = {
  cwd: root,
  root: data,
  store: openVersionStore(data),
  runStore: openRunStore(data),
  partStore: openPartStore(data),
};
await mkdir(project.partStore.root, { recursive: true });

// ── the store ───────────────────────────────────────────────────────────────
const a = await createPart(project.partStore, '甲', 'agent');
await attachVersion(project.partStore, a.id, 'v001');
const b = await createPart(project.partStore, '乙', 'agent');
await attachVersion(project.partStore, b.id, 'v002');

let reasonRefused = false;
try { await retirePart(project.partStore, b.id, { reason: '   ' }); } catch { reasonRefused = true; }
check(reasonRefused, 'a retirement WITHOUT a reason is refused (hiding evidence is not a state)');

const retired = await retirePart(project.partStore, b.id, { reason: '方向作废，重新设计' });
check(retired.retiredAt !== undefined, 'retire_part stamps retiredAt');
check(retired.retiredReason === '方向作废，重新设计', 'the reason is stored verbatim', retired.retiredReason);
check(retired.versionIds.length === 1, 'the versions are NOT deleted', JSON.stringify(retired.versionIds));

let againRefused = false;
try { await retirePart(project.partStore, b.id, { reason: '再注销一次' }); } catch { againRefused = true; }
check(againRefused, 'retiring an already-retired part is refused (no silent re-dating)');

const restored = await unretirePart(project.partStore, b.id);
check(restored.retiredAt === undefined && restored.retiredReason === undefined, 'unretire clears the state, not the artifacts');
check(restored.versionIds.length === 1, 'the version survives the round trip');

await retirePart(project.partStore, b.id, { reason: '最终作废' });
const duplicate = await createUniquePart(project.partStore, '乙', 'agent');
check(duplicate.name === '乙 2', 'a retired name stays reserved; a replacement gets "name 2"', duplicate.name);

// ── the wire ────────────────────────────────────────────────────────────────
const versions = [
  { id: 'v001', timestamp: '2026-11-29T00:00:00.000Z', userIntent: '甲', parentVersion: null, partId: a.id, status: 'approved' },
  { id: 'v002', timestamp: '2026-11-29T00:01:00.000Z', userIntent: '乙', parentVersion: null, partId: b.id, status: 'approved' },
];
const wire = buildProductsWire(versions, await listParts(project.partStore), []);
const wireB = wire.parts.find((p) => p.id === b.id);
check(wireB?.retiredAt !== undefined, 'the products wire carries retiredAt', String(wireB?.retiredAt));
check(wireB?.retiredReason === '最终作废', 'the products wire carries the reason', String(wireB?.retiredReason));
check(wire.parts.find((p) => p.id === a.id)?.retiredAt === undefined, 'an active part carries no retiredAt');

// ── impact: version is the authoritative signal, the name is the fallback ───
const manifestRoot = {
  id: 'm', name: 'm', kind: 'assembly',
  children: [
    { id: 'a', name: '甲', kind: 'part', version: 'v001' },
    { id: 'b', name: '乙', kind: 'part', version: 'v002' },
    { id: 'b2', name: '乙', kind: 'part' }, // BOM-only duplicate: no version, name is all we have
    {
      id: 'g', name: '子装配', kind: 'assembly', children: [
        { id: 'c', name: '丙', kind: 'part', version: 'v009' },
      ],
    },
  ],
  interfaces: [{ id: 'i1', a: 'a.top', b: 'b.top' }],
};
const entryB = (await listParts(project.partStore)).find((p) => p.id === b.id);
const impact = computeRetireImpact(manifestRoot, [entryB]);
check(impact.nodes.length === 2, 'impact finds the versioned node AND the BOM-only node by name', String(impact.nodes.length));
check(impact.interfaces.includes('i1'), 'impact includes the interface whose endpoint names the retired node', JSON.stringify(impact.interfaces));
const entryC = { id: 'p999', name: '丙', versionIds: ['v009'] };
const nested = computeRetireImpact(manifestRoot, [entryC]);
check(nested.nodes.length === 1 && nested.nodes[0].nested === true, 'a node inside a sub-assembly is marked nested');
check(nested.removable === false, 'a nested ghost is not claimed to be removable by the root-only remove');

// ── the sealed cascade ──────────────────────────────────────────────────────
// A retired part must be un-retired before a contract that still names it is
// created (the same guard the test below exercises on purpose).
await unretirePart(project.partStore, b.id);
const created = await writeAssemblyContract(project, {
  mode: 'create', expectedRevision: 0, reason: 'initial contract',
  root: {
    id: 'm', name: 'm', kind: 'assembly',
    children: [
      { id: 'a', name: '甲', kind: 'part', version: 'v001' },
      { id: 'b', name: '乙', kind: 'part', version: 'v002' },
    ],
  },
});
check(created.contractRevision === 1, 'the test contract starts at revision 1', String(created.contractRevision));
await retirePart(project.partStore, b.id, { reason: '最终作废' });
const entryB2 = (await listParts(project.partStore)).find((p) => p.id === b.id);

// The audit must see the ghost and stop demanding checks for the retired part.
const auditBefore = await auditDelivery(project, { scanPaths: [] });
check(auditBefore.parts.retired === 1, 'the audit counts the retired part separately', JSON.stringify(auditBefore.parts));
check(auditBefore.contract.retiredNodes.some((n) => n.id === 'b'),
  'the audit sees the assembly node that still points at the retired part', JSON.stringify(auditBefore.contract.retiredNodes));
check(auditBefore.findings.some((f) => f.code === 'contract-retired-nodes' && f.severity === 'blocked'),
  'a residual retired node is BLOCKED, not an info finding');
check(!auditBefore.parts.newestNeverValidated.includes('乙'),
  'the audit no longer demands a check for the retired part', JSON.stringify(auditBefore.parts.newestNeverValidated));
const outcome = await cascadeRetireContract(project, [entryB2], { reason: '最终作废' });
check(outcome.contract?.revision === 2, 'the cascade writes ONE sealed revision', String(outcome.contract?.revision));
check(JSON.stringify(outcome.contract?.removedNodes) === '["b"]', 'the cascade removes exactly the retired node', JSON.stringify(outcome.contract?.removedNodes));
const contractText = await readFile(join(root, 'assembly', 'assembly.json'), 'utf8');
const contract = JSON.parse(contractText);
check(contract.root.children.length === 1 && contract.root.children[0].id === 'a', 'the contract no longer describes the retired part');
const changes = await readdir(join(root, 'assembly', 'changes'));
check(changes.length === 2, 'the change log keeps BOTH revisions (history is not rewritten)', String(changes.length));
const change = JSON.parse(await readFile(join(root, 'assembly', 'changes', changes.sort()[1]), 'utf8'));
check(String(change.reason).includes('注销零件'), 'the retirement reason is in the sealed change log', String(change.reason));

// ── no new ghosts ───────────────────────────────────────────────────────────
let guardRefused = false;
try {
  await prepareAssemblyWrite(project, {
    mode: 'merge',
    expectedHash: `sha256:${(await import('node:crypto')).createHash('sha256').update(contractText).digest('hex')}`,
    root: { id: 'm', children: [{ id: 'c', name: '乙 2', kind: 'part', version: 'v002' }] },
  });
} catch (error) {
  guardRefused = /retired/.test(String(error));
}
check(guardRefused, 'write_assembly refuses a NEW node that pins a retired version');
check((await listParts(project.partStore)).find((p) => p.id === b.id)?.retiredAt !== undefined,
  'the refused write did not undo the retirement');

const auditAfter = await auditDelivery(project, { scanPaths: [] });
check(auditAfter.contract.retiredNodes.length === 0, 'the cascade clears the ghost from the audit', JSON.stringify(auditAfter.contract.retiredNodes));
check(!auditAfter.findings.some((f) => f.code === 'contract-retired-nodes'), 'the blocked finding is gone after the cascade');

// Three redesign rounds: the part is un-retired, re-added, retired and cascaded
// again. The invariant that matters over a long design session is that the LIVE
// contract never accumulates ghosts — only assembly/changes/ grows.
for (let round = 1; round <= 3; round++) {
  await unretirePart(project.partStore, b.id);
  const state = await readContractState(join(root, 'assembly', 'assembly.json'));
  await writeAssemblyContract(project, {
    mode: 'merge',
    expectedRevision: state.seal?.revision ?? 0,
    reason: `round ${round}: re-add 乙`,
    root: { id: 'm', children: [{ id: 'b', name: '乙', kind: 'part', version: 'v002' }] },
  });
  await retirePart(project.partStore, b.id, { reason: `round ${round}: 再次作废` });
  const entry = (await listParts(project.partStore)).find((p) => p.id === b.id);
  await cascadeRetireContract(project, [entry], { reason: `round ${round}: 再次作废` });
  const audit = await auditDelivery(project, { scanPaths: [] });
  check(audit.contract.retiredNodes.length === 0,
    `round ${round}: the live contract has 0 ghost nodes`, JSON.stringify(audit.contract.retiredNodes));
}

// ── the tool wiring (not just the store functions) ─────────────────────────
const { registerCadTools } = await import('../src/host/tools.ts');
const tools = new Map();
const ctx = {
  tools: { register: (def) => tools.set(def.name, def) },
  attachments: { saveImages: async () => [] },
  reflect: { get: () => undefined },
  on: () => {},
};
registerCadTools(ctx);
check(tools.has('retire_part'), 'retire_part is registered in the catalog');
check(tools.get('retire_part')?.surface?.action === 'retire', 'it is exposed as cad_part action retire');
const home = await mkdtemp(join(tmpdir(), 'cad-retire-home-'));
const ws = await mkdtemp(join(tmpdir(), 'cad-retire-ws-'));
process.env.DSH_HOME = home;
const exec = { agent: { session: { header: { id: 'retire-tool', cwd: ws } } } };
await tools.get('init_project').execute({ dir: ws }, exec);
await tools.get('create_part').execute({ name: '甲' }, exec);
const toolRetired = await tools.get('retire_part').execute({ part: '甲', reason: '工具测试' }, exec);
check(String(toolRetired.effect).includes('retired 1 part'), 'the tool retires by name and reports the effect', String(toolRetired.effect));
let createRefused = false;
try { await tools.get('create_part').execute({ name: '甲' }, exec); } catch (error) { createRefused = /retired/.test(String(error)); }
check(createRefused, 'create_part refuses a retired name through the tool too');
const restoredByTool = await tools.get('retire_part').execute({ part: '甲', undo: true }, exec);
check(String(restoredByTool.effect).includes('restored 1 part'), 'the tool restores through undo:true', String(restoredByTool.effect));
await rm(home, { recursive: true, force: true });
await rm(ws, { recursive: true, force: true });

await rm(root, { recursive: true, force: true });
console.log(`\n${failures === 0 ? 'OK' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);

#!/usr/bin/env node
// Acceptance: the CAD-owned model present channel (cad_deliver present).
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'cad-channel-home-'));
const PROJ = mkdtempSync(join(tmpdir(), 'cad-channel-proj-'));
process.env.DSH_HOME = HOME;
mkdirSync(PROJ, { recursive: true });

const { createPresentDeliveryTool } = await import('../src/host/deliver-present.ts');
const { createProjectMarker, bindSessionToProject } = await import('../src/host/project.ts');
const { buildCadDeliverSurface } = await import('../src/host/surface-deliver.ts');
const { SURFACE_OPS } = await import('../src/host/surface.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

const state = (verdict) => ({
  project: PROJ, verdict, revision: 'rev123',
  blockers: verdict === 'ready' ? [] : [{ id: 'M:policy', target: 'M:policy', check: 'plan', why: 'no policy' }],
  warnings: verdict === 'ready' ? [] : [],
});

await createProjectMarker(PROJ, 'present channel fixture');
const agent = { session: { header: { id: 'present-channel' } } };
await bindSessionToProject({ agent }, PROJ);
const exec = { agent, signal: new AbortController().signal };

let dispatched = 0;
const tool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => state('blocked'),
  dispatch: async () => { dispatched++; return {}; },
});
let blockedError = '';
try { await tool.execute({ versionId: 'v001', format: 'stl' }, exec); } catch (e) { blockedError = String(e?.message ?? e); }
check(blockedError.includes('NOT DELIVERED'), 'blocked state returns NOT DELIVERED', blockedError);
check(dispatched === 0, 'blocked state never dispatches the core present tool');

let membershipChecked = 0;
const readyTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => state('ready'),
  versionInProject: async (_root, id) => { membershipChecked++; return id === 'v001'; },
  exportVersion: async () => ({ bytes: new TextEncoder().encode('solid v001'), name: 'part_v001.stl', sha256: 'abc123' }),
  dispatch: async (_ctx, got) => { dispatched++; return { turn: 1, files: got }; },
});
const value = await readyTool.execute({ versionId: 'v001', format: 'stl', description: 'final' }, exec);
const draftTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => state('ready'),
  versionInProject: async () => false,
  exportVersion: async () => { throw new Error('must not export a draft'); },
  dispatch: async () => { dispatched++; return {}; },
});
let draftError = '';
try { await draftTool.execute({ versionId: 'v999', format: 'stl' }, exec); } catch (e) { draftError = String(e?.message ?? e); }
check(/not in the current assembly/.test(draftError), 'a version outside the assembly is refused', draftError);
check(dispatched === 1, 'a draft version never dispatches');
const unexplainedTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => ({ ...state('ready'), warnings: [{ id: 'thin-wall', target: 'thin-wall', check: 'delivery', why: '0.8mm' }] }),
  versionInProject: async () => true,
  exportVersion: async () => { throw new Error('must not export with unexplained warnings'); },
  dispatch: async () => { dispatched++; return {}; },
});
let unexplainedError = '';
try { await unexplainedTool.execute({ versionId: 'v001', format: 'stl' }, exec); } catch (e) { unexplainedError = String(e?.message ?? e); }
check(/UNEXPLAINED|Unexplained/.test(unexplainedError), 'a ready state with an unexplained warning is refused', unexplainedError);
check(dispatched === 1, 'an unexplained warning never dispatches');
check(membershipChecked === 1, 'the ready path checks the version is in the current assembly');
check(dispatched === 1, 'ready state dispatches the core present tool once');
const receiptPath = join(PROJ, 'cad-data', 'delivery-receipt.json');
check(existsSync(receiptPath), 'a successful CAD present writes a delivery receipt');
if (existsSync(receiptPath)) {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  check(receipt.revision === 'rev123' && receipt.channel === 'cad_deliver', 'the receipt names the revision and channel', JSON.stringify(receipt));
  check(receipt.files?.[0]?.sha256 === 'abc123', 'the receipt records the generated file hash', JSON.stringify(receipt.files));
  check(String(receipt.files?.[0]?.path ?? '').includes('/cad-data/deliveries/'), 'the receipt points at the gate-generated delivery path', JSON.stringify(receipt.files));
}
check(value.turn === 1 && value.files.length === 1, 'the nested present value is returned');

// E0c hard gate: an open evidence closure refuses presentation; an attributed
// evidence-exceptions waiver is the explanatory exception that closes it.
writeFileSync(join(PROJ, 'claims.json'), JSON.stringify({
  schemaVersion: 1, claims: [{ kind: 'assembly', statement: 'whole assembly' }],
}));
let dispatchesBeforeClosure = dispatched;
const closureTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => state('ready'),
  versionInProject: async () => true,
  exportVersion: async () => { throw new Error('must not export with an open closure'); },
  dispatch: async () => { dispatched++; return {}; },
});
let closureError = '';
try { await closureTool.execute({ versionId: 'v001', format: 'stl' }, exec); } catch (e) { closureError = String(e?.message ?? e); }
check(/evidence closure is open/.test(closureError), 'an open evidence closure is a hard present gate', closureError);
check(dispatched === dispatchesBeforeClosure, 'an open closure never exports or dispatches');
writeFileSync(join(PROJ, 'evidence-exceptions.json'), JSON.stringify({
  schemaVersion: 1,
  exceptions: [{ id: 'w-present', finding: 'claim:1', reason: 'user accepted the gap', expiresAt: '2999-01-01T00:00:00.000Z' }],
}));
const waivedTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => state('ready'),
  versionInProject: async () => true,
  exportVersion: async () => ({ bytes: new TextEncoder().encode('solid v001'), name: 'part_v001.stl', sha256: 'abc123' }),
  dispatch: async (_ctx, got) => { dispatched++; return { turn: 1, files: got }; },
});
const waivedValue = await waivedTool.execute({ versionId: 'v001', format: 'stl' }, exec);
check(waivedValue.turn === 1 && dispatched === dispatchesBeforeClosure + 1,
  'an attributed waiver closes the obligation and allows delivery', JSON.stringify({ dispatched, turn: waivedValue.turn }));

const surface = buildCadDeliverSurface(new Map([['present_delivery', readyTool]]));
const ops = surface[SURFACE_OPS] ?? [];
check(ops.some((entry) => entry.op === 'present' && entry.tool === 'present_delivery'), 'cad_deliver exposes the present op');

console.log(`\naccept-present-channel: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

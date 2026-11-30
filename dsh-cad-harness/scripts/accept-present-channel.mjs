#!/usr/bin/env node
// Acceptance: the CAD-owned model present channel (cad_deliver present).
import { existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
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
  gaps: verdict === 'ready' ? [] : [{ id: 'M:policy', target: 'M:policy', check: 'plan', why: 'no policy' }],
  planVerdict: verdict, rows: 1,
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
try { await tool.execute({ files: [{ path: 'part.stl' }] }, exec); } catch (e) { blockedError = String(e?.message ?? e); }
check(blockedError.includes('NOT DELIVERED'), 'blocked state returns NOT DELIVERED', blockedError);
check(dispatched === 0, 'blocked state never dispatches the core present tool');

const files = [{ path: 'part.stl', description: 'final' }];
const readyTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  state: async () => state('ready'),
  dispatch: async (_ctx, got) => { dispatched++; return { turn: 1, files: got }; },
});
const value = await readyTool.execute({ files }, exec);
check(dispatched === 1, 'ready state dispatches the core present tool once');
const receiptPath = join(PROJ, 'cad-data', 'delivery-receipt.json');
check(existsSync(receiptPath), 'a successful CAD present writes a delivery receipt');
if (existsSync(receiptPath)) {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  check(receipt.revision === 'rev123' && receipt.channel === 'cad_deliver', 'the receipt names the revision and channel', JSON.stringify(receipt));
}
check(value.turn === 1 && value.files.length === 1, 'the nested present value is returned');

const surface = buildCadDeliverSurface(new Map([['present_delivery', readyTool]]));
const ops = surface[SURFACE_OPS] ?? [];
check(ops.some((entry) => entry.op === 'present' && entry.tool === 'present_delivery'), 'cad_deliver exposes the present op');

console.log(`\naccept-present-channel: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

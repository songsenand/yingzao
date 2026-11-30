#!/usr/bin/env node
// Acceptance: the CAD-owned model present channel (cad_deliver present).
import { mkdtempSync, mkdirSync } from 'node:fs';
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

const readiness = (verdict) => ({
  verdict, score: verdict === 'ready' ? 88 : 42, threshold: 70,
  blockers: verdict === 'ready' ? [] : ['no claims'], gaps: verdict === 'ready' ? [] : ['no claims'],
  dimensions: [], revision: 'rev', planVerdict: verdict, corpusVerdict: verdict,
});

await createProjectMarker(PROJ, 'present channel fixture');
const agent = { session: { header: { id: 'present-channel' } } };
await bindSessionToProject({ agent }, PROJ);
const exec = { agent, signal: new AbortController().signal };

let dispatched = 0;
const tool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  readiness: async () => readiness('blocked'),
  dispatch: async () => { dispatched++; return {}; },
});
let blockedError = '';
try { await tool.execute({ files: [{ path: 'part.stl' }] }, exec); } catch (e) { blockedError = String(e?.message ?? e); }
check(blockedError.includes('NOT DELIVERED'), 'blocked readiness returns NOT DELIVERED', blockedError);
check(dispatched === 0, 'blocked readiness never dispatches the core present tool');

const files = [{ path: 'part.stl', description: 'final' }];
const readyTool = createPresentDeliveryTool({ tools: { execute: async () => ({}) } }, {
  readiness: async () => readiness('ready'),
  dispatch: async (_ctx, got) => { dispatched++; return { turn: 1, files: got }; },
});
const value = await readyTool.execute({ files }, exec);
check(dispatched === 1, 'ready readiness dispatches the core present tool once');
check(value.turn === 1 && value.files.length === 1, 'the nested present value is returned');

const surface = buildCadDeliverSurface(new Map([['present_delivery', readyTool]]));
const ops = surface[SURFACE_OPS] ?? [];
check(ops.some((entry) => entry.op === 'present' && entry.tool === 'present_delivery'), 'cad_deliver exposes the present op');

console.log(`\naccept-present-channel: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

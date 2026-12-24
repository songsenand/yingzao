#!/usr/bin/env node
// Discovery without source: cad_session help with no op returns the compact
// index of every surface/op, plus the process catalog and shipped profiles.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cad-tool-guide-'));
const { registerCadToolsWithSurfaces } = await import('../src/host/register-with-surfaces.ts');
let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`); };
const collected = new Map();
const ctx = {
  tools: { register: (def) => { collected.set(def.name, def); return () => {}; } },
  on: () => {}, effect: (fn) => fn(),
  attachments: { saveImages: async (images) => images.map((img) => ({ attachmentId: 'test', mediaType: 'image/png', bytes: 1, name: img.name })) },
  reflect: { get: (k) => (k === 'agentPresets' ? { list: async () => [{ id: 'cad', name: 'cad' }] }
    : k === 'connection' ? { fetch: { register: () => () => {} }, rpc: { intercept: () => () => {} } } : undefined) },
};
registerCadToolsWithSurfaces(ctx, {
  toolScope: 'preset', presets: ['cad'],
  toolSurfaces: ['session', 'part', 'assembly', 'check', 'simulate', 'inspect', 'see', 'python', 'deliver'],
  hideLegacy: 'all',
});
const session = collected.get('cad_session');
const guide = await session.execute({ action: 'help', args: {} }, {});
check(Array.isArray(guide.surfaces) && guide.surfaces.length >= 9, 'guide lists every surface', String(guide.surfaces?.length));
const actions = guide.surfaces.flatMap((s) => s.ops.map((o) => `${s.id}.${o.action}`));
check(actions.includes('cad_assembly.write') && actions.includes('cad_deliver.affected') && actions.includes('cad_check.printability'),
  'guide lists key actions', actions.filter((a) => /assembly\.write|deliver\.affected|check\.printability/.test(a)).join(', '));
check(guide.processes.some((p) => p.id === 'fdm-pla-0.4') && guide.processes.some((p) => p.id === 'cnc-5axis'),
  'guide exposes the process catalog ids', guide.processes.map((p) => p.id).slice(0, 6).join(', '));
check(Array.isArray(guide.profiles) && guide.profiles.includes('fdm-pla-0.4') && guide.profiles.includes('cnc-3axis'),
  'guide exposes the shipped profile ids', (guide.profiles ?? []).join(', '));
check(guide.commonTraps.some((line) => /insertions/.test(line)) && guide.commonTraps.some((line) => /stale runs/i.test(line)),
  'guide carries the common assembly/delivery traps');
const asm = await collected.get('cad_assembly').execute({ action: 'help', args: {} }, {});
check(Array.isArray(asm.ops) && asm.ops.some((row) => row.op === 'write') && asm.ops.find((row) => row.op === 'write')?.example.includes('cad_assembly'),
  'a surface help without op indexes its own ops');
const one = await collected.get('cad_assembly').execute({ action: 'help', args: { op: 'write' } }, {});
check(one.op === 'write' && Array.isArray(one.parameters), 'the targeted help still returns the full op shape');
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);

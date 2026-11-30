#!/usr/bin/env node
// Acceptance: the DSH tools/pre-execute veto for CAD files on `present`.
import { cpSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'cad-present-home-'));
const WORK = mkdtempSync(join(tmpdir(), 'cad-present-work-'));
process.env.DSH_HOME = HOME;
const PROJ = join(WORK, 'project');
mkdirSync(PROJ, { recursive: true });
cpSync(join(process.cwd(), '..', 'examples', 'rocket-3part'), PROJ, { recursive: true });

const { applyPresentGate, isCadDelivery, sniffCadFile } = await import('../src/host/present-gate.ts');
const { writeBinaryStl } = await import('../src/host/mesh.ts');
const { createProjectMarker, bindSessionToProject } = await import('../src/host/project.ts');
const { markGeneratedDelivery } = await import('../src/host/delivery-handoff.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

check(isCadDelivery({ files: [{ path: 'out/part.stl' }] }), 'stl is a CAD delivery');
check(isCadDelivery({ files: [{ path: 'cad-data/exports/readme.txt' }] }, '/p'), 'a project exports path is a CAD delivery');
check(!isCadDelivery({ files: [{ path: 'report.pdf' }] }, '/p'), 'a PDF is not a CAD delivery');

const v = [0,0,0, 10,0,0, 10,10,0, 0,10,0, 0,0,10, 10,0,10, 10,10,10, 0,10,10];
const t = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 1,2,6, 1,6,5, 2,3,7, 2,7,6, 3,0,4, 3,4,7];
const renamed = join(WORK, 'part.dat');
writeFileSync(renamed, writeBinaryStl({ vertProperties: new Float32Array(v), triVerts: new Uint32Array(t) }));
check(await sniffCadFile(renamed), 'a binary STL renamed .dat is still CAD by magic bytes');
const step = join(WORK, 'part.bin');
writeFileSync(step, 'ISO-10303-21;\nHEADER;\n');
check(await sniffCadFile(step), 'a STEP renamed .bin is still CAD by magic bytes');
const note = join(WORK, 'note.dat');
writeFileSync(note, 'plain notes, not a mesh\n');
check(!(await sniffCadFile(note)), 'a text file is not CAD');

await createProjectMarker(PROJ, 'present gate fixture');
const agent = { session: { header: { id: 'present-gate' } } };
await bindSessionToProject({ agent }, PROJ);

const handlers = {};
applyPresentGate({ on: (name, fn) => { handlers[name] = fn; } });
const pre = handlers['tools/pre-execute'];
const next = async () => ({ kind: 'allow' });

const cad = await pre({
  name: 'present', agent,
  arguments: { files: [{ path: renamed }] },
}, next);
check(cad.kind === 'deny', 'an unready CAD file is denied', JSON.stringify(cad));
check(/NOT DELIVERED/.test(cad.reason ?? ''), 'the denial carries the NOT DELIVERED report');
check(/cad_deliver/.test(cad.reason ?? ''), 'the denial points at the gate-owned present channel');

// A plugin-generated path is allowed exactly once, then the handoff is dead.
markGeneratedDelivery(renamed);
const handoff = await pre({
  name: 'present', agent,
  arguments: { files: [{ path: renamed }] },
}, next);
check(handoff.kind === 'allow', 'a one-shot gate-generated path passes');
const replay = await pre({
  name: 'present', agent,
  arguments: { files: [{ path: renamed }] },
}, next);
check(replay.kind === 'deny', 'the same path is not eligible again');

const pdf = await pre({
  name: 'present', agent,
  arguments: { files: [{ path: join(PROJ, 'report.pdf') }] },
}, next);
check(pdf.kind === 'allow', 'a non-CAD file passes through');

const otherTool = await pre({ name: 'read', agent, arguments: {} }, next);
check(otherTool.kind === 'allow', 'other tools are not touched');

const unbound = { session: { header: { id: 'unbound-present' } } };
const unboundResult = await pre({
  name: 'present', agent: unbound,
  arguments: { files: [{ path: join(PROJ, 'part.stl') }] },
}, next);
check(unboundResult.kind === 'allow', 'an unbound session passes through');

console.log(`\naccept-present-gate: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

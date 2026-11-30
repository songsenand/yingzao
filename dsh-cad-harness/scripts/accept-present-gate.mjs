#!/usr/bin/env node
// Acceptance: the DSH tools/pre-execute veto for CAD files on `present`.
import { cpSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'cad-present-home-'));
const WORK = mkdtempSync(join(tmpdir(), 'cad-present-work-'));
process.env.DSH_HOME = HOME;
const PROJ = join(WORK, 'project');
mkdirSync(PROJ, { recursive: true });
cpSync(join(process.cwd(), '..', 'examples', 'rocket-3part'), PROJ, { recursive: true });

const { applyPresentGate, isCadDelivery } = await import('../src/host/present-gate.ts');
const { createProjectMarker, bindSessionToProject } = await import('../src/host/project.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

check(isCadDelivery({ files: [{ path: 'out/part.stl' }] }), 'stl is a CAD delivery');
check(isCadDelivery({ files: [{ path: 'cad-data/exports/readme.txt' }] }, '/p'), 'a project exports path is a CAD delivery');
check(!isCadDelivery({ files: [{ path: 'report.pdf' }] }, '/p'), 'a PDF is not a CAD delivery');

await createProjectMarker(PROJ, 'present gate fixture');
const agent = { session: { header: { id: 'present-gate' } } };
await bindSessionToProject({ agent }, PROJ);

const handlers = {};
applyPresentGate({ on: (_name, fn) => { handlers.pre = fn; } });
const next = async () => ({ kind: 'allow' });

const cad = await handlers.pre({
  name: 'present', agent,
  arguments: { files: [{ path: join(PROJ, 'part.stl') }] },
}, next);
check(cad.kind === 'deny', 'an unready CAD file is denied', JSON.stringify(cad));
check(/NOT DELIVERED/.test(cad.reason ?? ''), 'the denial carries the NOT DELIVERED report');

const pdf = await handlers.pre({
  name: 'present', agent,
  arguments: { files: [{ path: join(PROJ, 'report.pdf') }] },
}, next);
check(pdf.kind === 'allow', 'a non-CAD file passes through');

const otherTool = await handlers.pre({ name: 'read', agent, arguments: {} }, next);
check(otherTool.kind === 'allow', 'other tools are not touched');

const unbound = { session: { header: { id: 'unbound-present' } } };
const unboundResult = await handlers.pre({
  name: 'present', agent: unbound,
  arguments: { files: [{ path: join(PROJ, 'part.stl') }] },
}, next);
check(unboundResult.kind === 'allow', 'an unbound session passes through');

console.log(`\naccept-present-gate: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

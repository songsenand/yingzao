#!/usr/bin/env node
// Acceptance: the lazy path for generate_part (2026-11-28).
//
// One part + no `part` means iterate that part (default parent = its newest
// version). Several parts means refuse and list them; `newPart: true` is the
// explicit long path. The first-version wall screen is additive-only: with no
// declared process it must be skipped, not assumed FDM.
//
//   node scripts/accept-lazy-path.mjs
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// compile goes through the Python worker (datum prelude + SCAD output parsing),
// so the runtime must stay visible after the isolation override below. Capture
// $DSH_HOME/cad/runtime first: a blank DSH_HOME made every generate fail with
// "runtime is not ready (state: absent)" once the worker started refusing to
// cold-install inside a tool timeout (5a33599).
const INHERITED_HOME = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
const INHERITED_RUNTIME = process.env.DSH_CAD_PYTHON_ROOT?.trim()
  || join(INHERITED_HOME, 'cad', 'runtime');
// macOS CI has no OpenSCAD on PATH (it is provisioned into ~/.dsh), so isolating
// DSH_HOME hides backend.json and the compile cannot spawn. Carry the chosen
// binary across the isolation the same way the Python runtime is carried.
const INHERITED_OPENSCAD = (() => {
  const fromEnv = process.env.CAD_OPENSCAD_BIN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const backend = JSON.parse(readFileSync(join(INHERITED_HOME, 'cad', 'backend.json'), 'utf8'));
    return typeof backend?.binaryPath === 'string' && backend.binaryPath ? backend.binaryPath : null;
  } catch {
    return null;
  }
})();

const HOME = mkdtempSync(join(tmpdir(), 'cad-lazy-path-home-'));
const WORK = mkdtempSync(join(tmpdir(), 'cad-lazy-path-work-'));
process.env.DSH_HOME = HOME;
process.env.DSH_CAD_PYTHON_ROOT = INHERITED_RUNTIME;
if (INHERITED_OPENSCAD) process.env.CAD_OPENSCAD_BIN = INHERITED_OPENSCAD;
// The agreement gate (2026-12-15) blocks newPart:true after the first generated
// part type. This suite owns the lazy-path contract, while accept-agreement
// owns the gate, so keep the gate out of this fixture.
process.env.DSH_CAD_AGREEMENT_GATE = 'off';
const PROJ = join(WORK, 'project');
mkdirSync(PROJ, { recursive: true });

const { registerCadTools } = await import('../src/host/tools.ts');
const { createProjectMarker, bindSessionToProject, projectStores } = await import('../src/host/project.ts');
const { listVersions } = await import('../src/host/version.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); return () => {}; } },
  attachments: { saveImages: async (images) => images },
  reflect: { get: () => undefined }, on: () => {}, effect: (fn) => fn(),
  logger: { debug() {}, info() {}, warn() {}, error() {} },
};
registerCadTools(ctx, { toolScope: 'preset', presets: ['cad'] });
const generate = tools.get('generate_part');
const create = tools.get('create_part');

await createProjectMarker(PROJ, 'lazy path fixture');
const exec = { agent: { session: { header: { id: 'lazy-path', cwd: PROJ } } } };
await bindSessionToProject(exec, PROJ);
const project = projectStores(PROJ);

const make = async (extra = {}) => generate.execute({
  scadCode: 'cube(10);',
  userIntent: 'lazy box',
  views: ['top'],
  ...extra,
}, exec);

console.log('--- first part: created, no FDM screen without a declared process ---');
const g1 = await make();
check(g1.saved === true && typeof g1.versionId === 'string', 'the first generate saves a version', g1.versionId);
check((g1.warnings ?? []).some((w) => /wall screen skipped: process is not declared/.test(String(w))),
  'the additive wall screen is skipped when no process is declared', JSON.stringify(g1.warnings));

console.log('--- one part, no `part`: iterate it and default the parent ---');
const g2 = await make();
check(g2.part === g1.part, 'the second generate attaches to the only part', `${g2.part} vs ${g1.part}`);
const versions = await listVersions(project.store);
const v2 = versions.find((v) => v.id === g2.versionId);
check(v2?.parentVersion === g1.versionId, 'the parent defaults to the newest version', JSON.stringify({ parent: v2?.parentVersion, expected: g1.versionId }));

console.log('--- newPart is the explicit long path ---');
const g3 = await make({ newPart: true });
check(g3.part !== g1.part, 'newPart creates a different part', `${g3.part} vs ${g1.part}`);

console.log('--- several parts, no `part`: refuse and list ---');
let refused = null;
try { await make(); } catch (error) { refused = String(error?.message ?? error); }
check(Boolean(refused) && /generate_part: no part given/.test(refused) && /has 2 (?:active )?parts/.test(refused),
  'the refusal names the project size', refused);
check(/newPart: true/.test(refused ?? ''), 'and the explicit way forward', refused);

console.log(`\naccept-lazy-path: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

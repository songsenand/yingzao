// Acceptance for the FORWARD-COMPATIBILITY contract (Q3).
//
// WHAT THIS PINS:
//   1. the frozen tool-contract snapshot only grows — every tool/op/param that
//      existed at 0.2.1-preview.1 still exists, with the same surface/action and
//      the same parameter type (new tools/params are allowed);
//   2. a 0.1.2-era golden project still OPENS (doctor's schema checks pass and
//      the stores read it);
//   3. a project whose schemaVersion is NEWER than this plugin is REFUSED by
//      doctor (project + assembly), not guessed.
//
//   node scripts/accept-compat.mjs
//
// The snapshot is frozen in docs/dev/compat/; re-freezing is a deliberate act
// (`node scripts/accept-compat.mjs --freeze <version>` is not provided on
// purpose — a removal must be recorded in COMPATIBILITY.md and DECISION-LOG).
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = join(ROOT, '..', 'docs/dev/compat/tool-contracts-0.2.1-preview.1.json');
const GOLDEN = join(ROOT, 'scripts/fixtures/compat/0.1.2');
let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`); };

// ---------------------------------------------------------------- live registry
const { registerCadTools } = await import('../src/host/tools.ts');
const { registerPresentDelivery } = await import('../src/host/deliver-present.ts');
const { registerDeferDelivery } = await import('../src/host/deliver-defer.ts');
const { paramRows } = await import('../src/host/surface.ts');

const live = new Map();
const ctx = {
  tools: { register: () => () => {} },
  connection: { fetch: { register: () => () => {} } },
  attachments: { saveImages: async (x) => x },
  reflect: { get: () => undefined },
  on: () => () => {},
  effect: (fn) => fn(),
  logger: { debug() {}, info() {}, warn() {}, error() {} },
};
registerCadTools(ctx, undefined, (def) => { live.set(def.name, def); return () => {}; });
registerPresentDelivery(live, ctx);
registerDeferDelivery(live, ctx);

const liveContracts = new Map();
for (const [name, def] of live) {
  const s = def.surface;
  if (!s) continue;
  const params = {};
  for (const row of paramRows(def.parameters)) params[row.name] = row.type;
  liveContracts.set(name, { surface: s.id, action: s.action, params });
}

// ---------------------------------------------------------------- 1. snapshot
const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
check(Object.keys(snapshot.tools).length >= 40, 'the frozen snapshot is present', `${Object.keys(snapshot.tools).length} tool(s) · ${snapshot.version}`);
const typeCompatible = (a, b) => a === b || (a === 'json' && b === 'object') || (a === 'object' && b === 'json') || (a === 'integer' && b === 'number') || (a === 'number' && b === 'integer');
/** Compare one frozen contract set against the live one. Pure, so the fixture below
 *  runs the SAME code (a checker that cannot fail is not a checker). */
function compareContracts(baseTools, nowMap) {
  const out = { removed: 0, renamed: 0, shrunk: 0, retyped: 0, lines: [] };
  for (const [name, base] of Object.entries(baseTools)) {
    const now = nowMap.get(name);
    if (!now) { out.removed++; out.lines.push(`tool removed: ${name}`); continue; }
    if (now.surface !== base.surface || now.action !== base.action) {
      out.renamed++; out.lines.push(`${name}: ${base.surface}.${base.action} -> ${now.surface}.${now.action}`); continue;
    }
    const missing = Object.keys(base.params).filter((p) => !(p in now.params));
    if (missing.length) { out.shrunk++; out.lines.push(`${name}: parameter(s) removed: ${missing.join(', ')}`); }
    const changed = Object.keys(base.params).filter((p) => p in now.params && !typeCompatible(base.params[p], now.params[p]));
    if (changed.length) { out.retyped++; out.lines.push(`${name}: parameter type changed: ${changed.map((p) => `${p} ${base.params[p]}->${now.params[p]}`).join(', ')}`); }
  }
  return out;
}
const verdict = compareContracts(snapshot.tools, liveContracts);
for (const line of verdict.lines) console.log(`FAIL  ${line}`);
check(verdict.removed === 0, 'no tool was removed', `${verdict.removed} removed`);
check(verdict.renamed === 0, 'no surface/action was renamed', `${verdict.renamed} renamed`);
check(verdict.shrunk === 0, 'no parameter was removed', `${verdict.shrunk} tool(s)`);
check(verdict.retyped === 0, 'no parameter changed type', `${verdict.retyped} tool(s)`);

// Negative control: the comparator must SEE a removal, a shrunk parameter and a
// type change in a fixture; otherwise "0 removed" would be measuring nothing.
{
  const base = JSON.parse(JSON.stringify(snapshot.tools));
  const tool = Object.keys(base).find((n) => Object.keys(base[n].params).length > 0);
  const liveFixture = new Map(Object.entries(JSON.parse(JSON.stringify(snapshot.tools))).map(([n, t]) => [n, t]));
  const removed = compareContracts(base, new Map([...liveFixture].filter(([n]) => n !== tool)));
  const param = Object.keys(base[tool].params)[0];
  if (!tool || !param) throw new Error('negative-control fixture needs a tool with at least one parameter');
  // Removal is a LIVE-side event: the frozen side keeps the parameter.
  const shrunkLive = new Map([...liveFixture].map(([n, t]) => [n, JSON.parse(JSON.stringify(t))]));
  delete shrunkLive.get(tool).params[param];
  const shrunk = compareContracts(base, shrunkLive);
  const typedLive = new Map([...liveFixture].map(([n, t]) => [n, JSON.parse(JSON.stringify(t))]));
  typedLive.get(tool).params[param] = typedLive.get(tool).params[param] === 'string' ? 'number' : 'string';
  const retyped = compareContracts(base, typedLive);
  check(removed.removed === 1 && shrunk.shrunk === 1 && retyped.retyped === 1,
    'the comparator catches removal / shrinkage / retype (negative control)',
    `${removed.removed}/${shrunk.shrunk}/${retyped.retyped}`);
}
const added = [...liveContracts.keys()].filter((name) => !(name in snapshot.tools));
check(added.length >= 0, `new tools since the freeze are allowed (${added.length})`, added.slice(0, 6).join(', '));

// ---------------------------------------------------------------- 2. golden project
const doctor = (project) => {
  const home = mkdtempSync(join(tmpdir(), 'compat-home-'));
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/doctor.mjs'), '--project', project, '--json'], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, DSH_HOME: home },
  });
  try { return JSON.parse(r.stdout); } catch { throw new Error(`doctor did not return JSON (exit ${r.status}): ${r.stdout}\n${r.stderr}`); }
};
const schemaOf = (report, id) => report.checks?.find((c) => c.id === id);
const copyGolden = () => {
  const dir = mkdtempSync(join(tmpdir(), 'compat-project-'));
  cpSync(GOLDEN, dir, { recursive: true });
  return dir;
};

const golden = copyGolden();
const goldenReport = doctor(golden);
check(schemaOf(goldenReport, 'project-schema')?.status === 'pass', '0.1.2 project.json opens (schemaVersion 1)', schemaOf(goldenReport, 'project-schema')?.detail ?? 'missing check');
check(schemaOf(goldenReport, 'assembly-schema')?.status === 'pass', '0.1.2 assembly.json opens', schemaOf(goldenReport, 'assembly-schema')?.detail ?? 'missing check');
const { projectStores } = await import('../src/host/project.ts');
const { readManifest } = await import('../src/host/version.ts');
const { listActiveParts } = await import('../src/host/parts.ts');
const stores = projectStores(golden);
const manifest = await readManifest(stores.store);
const parts = await listActiveParts(stores.partStore);
check(manifest.versions.length === 0 && parts.length === 0, 'the golden project reads through the stores (empty, not an error)', `${manifest.versions.length} version(s) / ${parts.length} part(s)`);

// ---------------------------------------------------------------- 3. newer schema refused
for (const [file, checkId, label] of [
  [join(golden, 'cad-data', 'project.json'), 'project-schema', 'project'],
  [join(golden, 'assembly', 'assembly.json'), 'assembly-schema', 'assembly'],
]) {
  const dir = copyGolden();
  const target = join(dir, file.slice(golden.length + 1));
  const doc = JSON.parse(readFileSync(target, 'utf8'));
  doc.schemaVersion = 99;
  writeFileSync(target, JSON.stringify(doc, null, 2));
  const report = doctor(dir);
  const found = schemaOf(report, checkId);
  check(found?.status === 'fail' && /newer than this plugin/.test(found?.detail ?? ''),
    `a newer ${label} schemaVersion is refused`, found ? `${found.status}: ${found.detail}` : 'missing check');
}

// ---------------------------------------------------------------- 4. corrupt schema refused
{
  const dir = copyGolden();
  writeFileSync(join(dir, 'cad-data', 'project.json'), '{not json');
  const report = doctor(dir);
  const found = schemaOf(report, 'project-schema');
  check(found?.status === 'fail' && /unreadable/.test(found?.detail ?? ''), 'a torn project.json fails loudly', found?.detail ?? 'missing check');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

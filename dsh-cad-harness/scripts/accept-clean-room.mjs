#!/usr/bin/env node
// Clean-room acceptance: install the PACKED package into an empty prefix with an
// empty HOME, then run a real CAD session against the INSTALLED bundle.
//
// Why this exists (2026-12-03): `accept:install` proves the tarball has the right
// SHAPE (it unpacks it and runs `doctor --root`). It never runs `npm i`, never
// creates a project and never calls a tool — so "it installs" and "it works once
// installed" were two different claims, and only the first was a gate. This adds
// the second: nine surfaces registered from the artifact, the catalog equal to
// the freeze ledger, a part generated and rolled back, and the clean-machine
// first-run repair path.
//
// No literals for counts: the op lists come from docs/TOOL-SURFACE-V1.json.
// No network: the tarball is local, npm runs with an isolated cache.
// A missing Python runtime or OpenSCAD is reported as SKIP (not a pass).
//
//   node scripts/accept-clean-room.mjs
//   node scripts/accept-clean-room.mjs --tarball <file.tgz>   # validate an artifact
//                                                            # (e.g. the one on npm)

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = JSON.parse(readFileSync(join(ROOT, 'docs/TOOL-SURFACE-V1.json'), 'utf8'));
const SURFACES = Object.keys(LEDGER.surfaces);

let failures = 0;
let skips = 0;
const line = (tag, label, detail = '') => console.log(`${tag.padEnd(4)}  ${label}${detail ? `  — ${detail}` : ''}`);
const check = (ok, label, detail = '') => { if (!ok) failures++; line(ok ? 'PASS' : 'FAIL', label, detail); };
const skip = (label, detail) => { skips++; line('SKIP', label, detail); };

const WORK = mkdtempSync(join(tmpdir(), 'cad-clean-room-'));
const HOME_DIR = join(WORK, 'home');
const APP = join(WORK, 'app');
const PROJ = join(WORK, 'project');
const PACK = join(WORK, 'pack');
for (const dir of [HOME_DIR, APP, PROJ, PACK]) mkdirSync(dir, { recursive: true });

// The real environment is only used to locate things that belong to the MACHINE
// (a provisioned Python runtime, the global dsh); everything the package does
// runs in the isolated HOME.
const REAL_HOME = process.env.DSH_HOME ?? join(process.env.HOME ?? '', '.dsh');
const realDshHome = process.env.DSH_HOME;
const npmCfg = {
  npm_config_cache: join(WORK, 'npm-cache'),
  npm_config_logs_dir: join(WORK, 'npm-logs'),
  npm_config_update_notifier: 'false',
  npm_config_fund: 'false',
  npm_config_audit: 'false',
};
const env = { ...process.env, ...npmCfg };
const cleanEnv = { ...env, HOME: HOME_DIR, DSH_HOME: HOME_DIR };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', env, timeout: 900_000, ...opts });
const runClean = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: cleanEnv, timeout: 900_000, ...opts });

// ── 1. the artifact ────────────────────────────────────────────────────────
// `--ignore-scripts`: prepack needs an installed dsh to regenerate the preset,
// and a gate must not depend on the release machine. The unpacked preset then
// carries this checkout's absolute skill path, which is exactly the state a new
// machine starts from — step 6 asserts that path is repaired.
// `--tarball <file>` validates an ALREADY BUILT artifact instead of packing one:
// the published package is immutable, so "does the version users can install
// actually work" is a different question from "does this checkout pack".
const tarballArg = process.argv.indexOf('--tarball');
const given = tarballArg > -1 ? resolve(process.argv[tarballArg + 1] ?? '') : '';
if (given) {
  check(existsSync(given) && given.endsWith('.tgz'), `validating a given artifact: ${given}`, '');
  if (!existsSync(given)) { console.error('accept-clean-room: --tarball file not found'); process.exit(1); }
} else {
  check(existsSync(join(ROOT, 'lib/index.js')), 'the build output exists before packing (run npm run build)');
  const packed = run('npm', ['pack', '--ignore-scripts', '--pack-destination', PACK], { cwd: ROOT });
  const tgz = readdirSync(PACK).filter((f) => f.endsWith('.tgz'));
  check(packed.status === 0 && tgz.length === 1, 'the tarball packs', tgz[0] ?? (packed.stderr || '').slice(-160));
  if (!tgz.length) { console.error('accept-clean-room: nothing to install'); process.exit(1); }
}
const tarball = given || join(PACK, readdirSync(PACK).filter((f) => f.endsWith('.tgz'))[0]);
const entries = run('tar', ['-tzf', tarball]).stdout.trim().split('\n');
check(!entries.some((e) => /\/src\//.test(e)), 'the artifact ships no src/');
line('INFO', 'tarball', `${entries.length} entries · ${(statSync(tarball).size / 1048576).toFixed(1)} MB`);

// ── 2. a real install, empty prefix and empty HOME ──────────────────────────
const install = runClean('npm', ['install', tarball, '--prefix', APP, '--no-package-lock'], { cwd: APP });
check(install.status === 0, 'npm i <tarball> into an empty prefix with an empty HOME', (install.stderr || '').slice(-200));
const PKG = join(APP, 'node_modules', 'dsh-cad-harness');
check(existsSync(PKG), 'the package lands in node_modules');
if (!existsSync(PKG)) { console.error('accept-clean-room: install failed'); process.exit(1); }
const installed = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
const checkoutVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
if (given) {
  check(/^\d+\.\d+\.\d+/.test(installed.version), 'the artifact carries a version', `${installed.name}@${installed.version}`);
} else {
  check(installed.version === checkoutVersion, 'the installed version matches this checkout', `${installed.name}@${installed.version}`);
}

// ── 3. what the user receives ───────────────────────────────────────────────
for (const rel of ['lib/index.js', 'lib/client.js', 'lib/verify.js', 'scripts/setup.mjs', 'scripts/doctor.mjs',
  'docs/llm/assembly.md', 'docs/llm/README.md', 'presets/cad/preset.patch.yml',
  'library/catalog.json', 'python/cad_worker/worker.py']) {
  check(existsSync(join(PKG, rel)), `shipped: ${rel}`);
}
check(!existsSync(join(PKG, 'docs/en/llm')), 'the retired docs/en/llm mirror is absent from the artifact');
const skills = readdirSync(join(PKG, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
check(skills.length === 5, 'the five CAD skills ship', skills.join(', '));

// The Agent reference must carry the rules this release added, otherwise a
// fresh install teaches the old contract.
const shippedDocs = readFileSync(join(PKG, 'docs/llm/assembly.md'), 'utf8');
check(/一零件一版本|one part, one version/i.test(shippedDocs), 'shipped docs state "one part, one version"');
check(/回退|revert/i.test(shippedDocs), 'shipped docs cover per-part rollback');
for (const skill of skills) {
  const text = readFileSync(join(PKG, 'skills', skill, 'SKILL.md'), 'utf8');
  const pointers = [...text.matchAll(/\.\.\/\.\.\/docs\/[a-z/]+\.md/g)].map((m) => m[0]);
  const broken = pointers.filter((p) => !existsSync(join(PKG, 'skills', skill, p)));
  check(broken.length === 0, `skill pointers resolve inside the artifact: ${skill}`, broken.slice(0, 2).join(', '));
}

// ── 4. the surfaces, from the installed bundle ──────────────────────────────
process.env.HOME = HOME_DIR;
process.env.DSH_HOME = HOME_DIR;
const runtime = [process.env.DSH_CAD_PYTHON_ROOT, realDshHome ? join(realDshHome, 'cad', 'runtime') : null]
  .filter(Boolean).find((candidate) => existsSync(candidate));
if (runtime) process.env.DSH_CAD_PYTHON_ROOT = runtime;
else delete process.env.DSH_CAD_PYTHON_ROOT;

const mod = await import(join(PKG, 'lib', 'index.js'));
const apply = mod.apply ?? mod.default?.apply ?? mod.default;
check(typeof apply === 'function', 'the installed bundle exports apply()');

const tools = new Map();
const noop = () => {};
apply({
  tools: { register: (def) => { tools.set(def.name, def); return { dispose: noop }; } },
  connection: { fetch: { register: () => noop } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined },
  on: () => noop,
  effect: (fn) => { try { fn(); } catch { /* ignore */ } },
  logger: { debug: noop, info: noop, warn: noop, error: noop },
}, { toolSurfaces: SURFACES.map((name) => name.replace(/^cad_/, '')) });

check(SURFACES.every((name) => tools.has(name)), 'all nine surfaces register from the installed bundle',
  SURFACES.filter((name) => !tools.has(name)).join(', '));

const sessionId = `clean-room-${process.pid}-${Date.now()}`;
const exec = { agent: { session: { header: { id: sessionId, cwd: PROJ } } } };
const call = async (name, action, args = {}) => {
  const def = tools.get(name);
  if (!def) throw new Error(`${name} is not registered`);
  return def.execute({ action, args }, exec);
};
// The surface schema declares `action` as a plain string (the op list lives in
// the description), so the authoritative op list is the executed catalog.
const catalog = async (name) => {
  const result = await call(name, 'catalog');
  const ops = Array.isArray(result) ? result : (Object.values(result ?? {}).find((v) => Array.isArray(v) && v.length) ?? []);
  return ops.map((op) => (typeof op === 'string' ? op : op.op ?? op.action ?? op.name)).filter(Boolean);
};
for (const name of SURFACES) {
  let ops = [];
  try { ops = await catalog(name); } catch (error) { check(false, `${name} answers catalog`, String(error?.message ?? error).slice(0, 160)); continue; }
  const expected = [...(LEDGER.surfaces[name] ?? [])].sort();
  const actual = [...ops].sort();
  check(actual.join(',') === expected.join(','), `${name}: catalog equals the freeze ledger`,
    actual.join(',') === expected.join(',') ? `${actual.length} ops` : `catalog [${actual.join(',')}] vs ledger [${expected.join(',')}]`);
}
check((await catalog('cad_part')).includes('revert'), 'cad_part publishes the revert op');

// ── 5. a real CAD session (needs OpenSCAD + the Python runtime) ─────────────
const hasOpenscad = run('sh', ['-c', 'command -v openscad'], {}).status === 0;
if (!runtime || !hasOpenscad) {
  skip('a real CAD session against the installed bundle',
    `missing ${[!runtime && 'a Python runtime (set DSH_CAD_PYTHON_ROOT)', !hasOpenscad && 'openscad'].filter(Boolean).join(' + ')}`);
} else {
  // A refusal THROWS an error envelope; it is not a returned value. So every
  // call is an attempt, and each check says which outcome it expects.
  const attempt = async (fn) => {
    try { return { ok: true, value: await fn() }; }
    catch (error) { return { ok: false, text: String(error?.cause ?? error?.message ?? error) }; }
  };

  const init = await attempt(() => call('cad_session', 'init', { dir: PROJ }));
  check(init.ok && init.value?.ok !== false, 'session: init_project in a fresh directory',
    (init.ok ? JSON.stringify(init.value ?? {}) : init.text).slice(0, 110));

  const brief = await attempt(() => call('cad_assembly', 'write', {
    mode: 'create', expectedRevision: 0, reason: 'clean-room kickoff brief',
    root: {
      kind: 'assembly', id: 'root', children: [],
      brief: { processes: ['fdm-pla-0.4'], verify: ['assembly'], buyVsMake: [], limits: { source: 'user-spec', by: 'assumed', maxX: 300, maxY: 300, maxZ: 420 } },
    },
  }));
  check(brief.ok && brief.value?.ok !== false, 'session: the kickoff brief seals (design tools are gated on it)',
    String(brief.ok ? brief.value?.contractRevision : brief.text).slice(0, 110));

  const first = await attempt(() => call('cad_part', 'generate', {
    scadCode: 'difference(){cube([20,20,12],center=true); cylinder(h=20,r=3,center=true,$fn=48);}',
    userIntent: 'clean-room E2E cube with bore', views: ['iso'],
  }));
  const v1 = first.ok ? first.value?.versionId : null;
  check(!!v1, 'session: cad_part generate writes a version', v1 ?? first.text?.slice(0, 140));
  check(v1 && first.value?.watertight === true && first.value?.saved !== false,
    'session: the generated version is watertight and saved',
    `watertight=${first.value?.watertight} saved=${first.value?.saved}`);

  if (v1) {
    const print = await attempt(() => call('cad_check', 'printability', { versionId: v1 }));
    check(print.ok && print.value?.ok !== false, 'session: cad_check printability answers',
      String(print.ok ? print.value?.verdict ?? print.value?.state : print.text).slice(0, 60));

    const second = await attempt(() => call('cad_part', 'generate', {
      scadCode: 'difference(){cube([20,20,8],center=true); cylinder(h=20,r=3,center=true,$fn=48);}',
      userIntent: 'clean-room E2E cube with bore', views: ['iso'],
    }));
    const v2 = second.ok ? second.value?.versionId : null;
    check(!!v2 && v2 !== v1, 'session: a second version of the same part', `${v1} -> ${v2}`);

    // An unplaced part is a variant, not a rollback target.
    const variant = await attempt(() => call('cad_part', 'revert', { versionId: v1, dryRun: true }));
    check(!variant.ok && /no node in the contract|variant/i.test(variant.text),
      'session: revert refuses a part that is not in the contract', variant.text?.slice(0, 120));

    const placed = await attempt(() => call('cad_assembly', 'write', {
      mode: 'merge', expectedRevision: brief.value?.contractRevision ?? 1, reason: 'clean-room: place the part',
      root: { kind: 'assembly', id: 'root', children: [{ id: 'cube', name: 'cube', kind: 'part', version: v2 }] },
    }));
    check(placed.ok && placed.value?.ok !== false, 'session: the part node is in the contract',
      String(placed.ok ? placed.value?.contractRevision : placed.text).slice(0, 90));

    // The head is not a rollback target: that is a contract fix.
    const head = await attempt(() => call('cad_part', 'revert', { versionId: v2, dryRun: true }));
    check(!head.ok && /newest|already/i.test(head.text), 'session: revert refuses the head version by name',
      head.text?.slice(0, 130));

    const dry = await attempt(() => call('cad_part', 'revert', { versionId: v1, dryRun: true }));
    check(dry.ok && dry.value?.dryRun === true && !!dry.value?.newVersion,
      'session: revert dryRun previews without writing', String(dry.ok ? dry.value?.newVersion : dry.text).slice(0, 90));

    const reverted = await attempt(() => call('cad_part', 'revert', { versionId: v1, reason: 'clean-room acceptance' }));
    const v3 = reverted.ok ? reverted.value?.newVersion : null;
    check(!!v3 && v3 !== v2, 'session: revert appends a new version', `${v2} -> ${v3}`);

    const stl = (version) => { try { return readFileSync(join(PROJ, 'cad-data', 'versions', version, 'model.stl')); } catch { return null; } };
    const original = stl(v1);
    const copy = v3 ? stl(v3) : null;
    check(!!original && !!copy && Buffer.compare(original, copy) === 0,
      'session: the rolled-back geometry is byte-identical to the target', `${v1} vs ${v3}`);

    let pointed = null;
    try {
      const contract = JSON.parse(readFileSync(join(PROJ, 'assembly', 'assembly.json'), 'utf8'));
      pointed = contract.root.children.find((child) => child.id === 'cube')?.version ?? null;
    } catch { /* reported below */ }
    check(pointed === v3, 'session: the contract node points at the new version', String(pointed));

    // The rollback must not launder evidence: the delivery read comes after it.
    const audit = await attempt(() => call('cad_deliver', 'audit', {}));
    check(audit.ok && audit.value?.ok !== false, 'session: delivery audit runs after the rollback',
      String(audit.ok ? audit.value?.state ?? audit.value?.verdict : audit.text).slice(0, 60));
  }
}

// ── 6. the clean-machine first-run path ────────────────────────────────────
// Same candidate list as accept-install.mjs: `npm root -g` is not always where
// dsh lives (this machine has it under ~/.local), so check the binary's real
// path and the common prefix too.
const candidates = [];
const globalRoot = (run('npm', ['root', '-g']).stdout ?? '').trim();
if (globalRoot) candidates.push(join(globalRoot, '@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'));
const whichDsh = run('bash', ['-lc', 'command -v dsh || true']).stdout?.trim();
if (whichDsh) {
  try { candidates.push(join(dirname(realpathSync(whichDsh)), '..', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', 'standard.patch.yml')); } catch { /* fall through */ }
}
for (const prefix of ['~/.local/lib', '/usr/lib', '/usr/local/lib']) {
  candidates.push(join(prefix.replace('~', process.env.HOME ?? ''), 'node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'));
}
const standard = candidates.find((candidate) => existsSync(candidate)) ?? '';
if (!standard || !existsSync(standard)) {
  skip('the clean-machine first-run repair path', 'no globally installed dsh (npm root -g has no standard.patch.yml)');
} else {
  const doctorBefore = runClean(process.execPath, [join(PKG, 'scripts', 'doctor.mjs'), '--root', PKG]);
  const before = doctorBefore.stdout || doctorBefore.stderr;
  check(/preset/i.test(before) && /✗|fail/i.test(before), 'doctor on a clean machine names the preset problem',
    (before.split('\n').find((l) => /preset/i.test(l)) ?? '').trim().slice(0, 140));
  check(/npx dsh-cad-setup/.test(before), 'doctor prints the fix it wants');

  // Pass --root explicitly: without it setup derives its root from the script's
    // realpath, while doctor below gets PKG verbatim. On macOS /var → /private/var,
    // so the preset named one path and doctor looked for the other.
    const setup = runClean(process.execPath, [join(PKG, 'scripts', 'setup.mjs'), '--root', PKG, '--python=off', '--openscad=off', '--standard', standard], { cwd: PKG });
  check(setup.status === 0, 'setup --standard <installed dsh> repairs the preset', (setup.stderr || '').slice(-200));
  const doctorAfter = runClean(process.execPath, [join(PKG, 'scripts', 'doctor.mjs'), '--root', PKG]);
  const after = doctorAfter.stdout || doctorAfter.stderr;
  const presetLine = (after.split('\n').find((l) => /preset/i.test(l)) ?? '').trim();
  check(/✓/.test(presetLine) && !/✗/.test(presetLine), 'doctor preset check passes after setup', presetLine.slice(0, 140));
}

console.log(`\nclean-room evidence: ${JSON.stringify({
  entries: entries.length,
  bytes: statSync(tarball).size,
  version: installed.version,
  surfaces: SURFACES.length,
  ops: SURFACES.reduce((sum, name) => sum + (LEDGER.surfaces[name] ?? []).length, 0),
  runtime: runtime ? 'local' : 'skipped',
  openscad: hasOpenscad,
  checks: failures === 0 ? 'pass' : `${failures} failed`,
  skipped: skips,
})}`);
console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);

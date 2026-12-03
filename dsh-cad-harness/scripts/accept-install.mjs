// Acceptance for the clean-install / upgrade path (Q4).
//
// Two layers:
//   1. OFFLINE (always): `npm pack` the package, verify the tarball SHAPE
//      (lib/verify/skills/presets/schemas/library/python shipped; src/ and
//      pearls/ not), extract it, and run `doctor --root` against the extracted
//      package. This is the part CI can run on every push.
//   2. UPGRADE (opt-in: --upgrade, needs network): fetch 0.1.2-preview.1 from
//      npm, extract it, then replace it in place with the packed current package
//      and run doctor again — the in-place upgrade path.
//
// WHAT IT DOES NOT CLAIM: a real `npm i -g` into a system prefix, macOS/Windows
// (the CI matrix owns those), an offline/proxy registry, or the 13-version DSH
// matrix (R3/R6). Those are recorded as gaps in TODO Q4.
//
//   node scripts/accept-install.mjs
//   node scripts/accept-install.mjs --upgrade
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UPGRADE = process.argv.includes('--upgrade');
let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`); };

let setupMs = null;
const WORK = mkdtempSync(join(tmpdir(), 'cad-install-'));
const CACHE = join(WORK, 'npm-cache');
const LOGS = join(WORK, 'npm-logs');
const PACK_DEST = join(WORK, 'pack');
mkdirSync(CACHE, { recursive: true });
mkdirSync(LOGS, { recursive: true });
mkdirSync(PACK_DEST, { recursive: true });
const npmEnv = { ...process.env, npm_config_cache: CACHE, npm_config_logs_dir: LOGS, npm_config_update_notifier: 'false' };
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: npmEnv, ...opts });
const packed = (start, timeout = 120_000) => {
  const r = run(npm, ['pack', '--json', '--ignore-scripts', '--pack-destination', PACK_DEST], { cwd: ROOT, timeout });
  if (r.status !== 0) throw new Error(`npm pack failed: ${r.stderr || r.stdout}`);
  const parsed = JSON.parse(r.stdout);
  return Object.values(parsed)[0];
};

// ---------------------------------------------------------------- 0. build output
check(existsSync(join(ROOT, 'lib/index.js')) && existsSync(join(ROOT, 'lib/client.js')), 'the build output exists before packing (run npm run build)');

// ---------------------------------------------------------------- 1. pack + shape
const t0 = Date.now();
const info = packed();
const packMs = Date.now() - t0;
const paths = new Set(info.files.map((f) => f.path));
check(info.entryCount > 600, 'the tarball carries the full package', `${info.entryCount} entries · ${(info.size / 1024 / 1024).toFixed(1)} MB`);
for (const [path, label] of [
  ['lib/index.js', 'host bundle'], ['lib/client.js', 'client bundle'], ['lib/verify.js', 'verify CLI'],
  ['scripts/setup.mjs', 'setup CLI'], ['presets/cad/preset.patch.yml', 'CAD preset'],
  ['schemas/assembly-manifest.schema.json', 'manifest schema'], ['library/catalog.json', 'standard-parts catalogue'],
  ['python/cad_worker/worker.py', 'Python worker'], ['skills/cad-toolbox/SKILL.md', 'skills'],
  ['docs/llm/assembly.md', 'the Agent reference'],
]) check(paths.has(path), `tarball ships ${label}`, path);
check(![...paths].some((p) => p.startsWith('src/')), 'the tarball ships no src/');
check(![...paths].some((p) => p.startsWith('pearls/') || p.startsWith('examples/pearls/')), 'the tarball ships no deleted pearl assets');

// ---------------------------------------------------------------- 2. extract + doctor
const extract = join(WORK, 'extract');
mkdirSync(extract);
const tar = run('tar', ['-xzf', join(PACK_DEST, info.filename), '-C', extract], { timeout: 120_000 });
check(tar.status === 0, 'the tarball extracts', (tar.stderr ?? '').slice(0, 120));
const pkgRoot = join(extract, 'package');
check(existsSync(join(pkgRoot, 'lib/index.js')), 'the extracted package has lib/index.js');

// The reference must be where a skill's own directory resolves it: a shipped
// skill whose pointer dead-ends is the defect this packaging exists to fix.
const unresolved = [];
for (const name of readdirSync(join(pkgRoot, 'skills'))) {
  const file = join(pkgRoot, 'skills', name, 'SKILL.md');
  if (!existsSync(file)) continue;
  for (const match of readFileSync(file, 'utf8').matchAll(/(?:\.\.\/)+docs\/[A-Za-z0-9._/-]+\.md/g)) {
    if (!existsSync(resolve(dirname(file), match[0]))) unresolved.push(`${name} -> ${match[0]}`);
  }
}
check(unresolved.length === 0, 'every skill doc pointer resolves inside the extracted package', unresolved.slice(0, 4).join('; '));

const home = join(WORK, 'home');
mkdirSync(home);
const doctorStart = Date.now();
const doctor = run(process.execPath, [join(pkgRoot, 'scripts/doctor.mjs'), '--root', pkgRoot, '--json'], {
  env: { ...npmEnv, DSH_HOME: home }, timeout: 120_000,
});
const doctorMs = Date.now() - doctorStart;
let report = null;
try { report = JSON.parse(doctor.stdout); } catch { /* reported below */ }
check(!!report, 'doctor returns JSON on the extracted package', (doctor.stderr ?? '').slice(0, 160));
const byId = new Map((report?.checks ?? []).map((c) => [c.id, c]));
for (const id of ['plugin-package', 'bundle-lib', 'skills']) {
  check(byId.get(id)?.status === 'pass', `doctor ${id} passes on the extracted package`, byId.get(id)?.detail ?? 'missing check');
}
// A tarball packed on a developer machine carries that machine's absolute skill
// path. That is EXPECTED to fail before `setup` rewrites it — and the failure
// must name the fix, because "the skills silently disappeared" is the worst
// possible install outcome.
const preSetup = byId.get('preset-skill-path');
check(preSetup?.status === 'fail' && typeof preSetup.fix === 'string' && /setup/.test(preSetup.fix),
  'a raw tarball is diagnosed as "preset stale" WITH a setup fix', `${preSetup?.status}: ${preSetup?.fix ?? ''}`);
check([...byId.values()].filter((c) => c.status !== 'pass').every((c) => typeof c.fix === 'string' && c.fix.length > 0),
  'every non-pass doctor check carries a fix line');

// The fix path: run setup's preset writer (no provisioning) and re-check.
const npmRoot = run(npm, ['root', '-g'], { timeout: 30_000 });
const candidates = [];
const globalRoot = (npmRoot.stdout ?? '').trim();
if (globalRoot) candidates.push(join(globalRoot, '@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'));
const whichDsh = run('bash', ['-lc', 'command -v dsh || true'], { timeout: 15_000 }).stdout?.trim();
if (whichDsh) {
  try {
    // realpathSync, not `readlink -f`: macOS readlink has no -f.
    const real = realpathSync(whichDsh);
    candidates.push(join(dirname(real), '..', 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', 'standard.patch.yml'));
  } catch { /* fall through */ }
}
candidates.push(join(home, '.local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'));
const standard = candidates.find((p) => existsSync(p)) ?? candidates[0];
if (!existsSync(standard)) {
  console.log(`SKIP  setup repair: no installed dsh standard.patch.yml at ${standard}`);
} else {
  const setupStart = Date.now();
  const setup = run(process.execPath, [join(pkgRoot, 'scripts/setup.mjs'), '--root', pkgRoot, '--standard', standard, '--python=off', '--openscad=off', '--no-interactive'], {
    env: { ...npmEnv, DSH_HOME: home }, timeout: 120_000,
  });
  setupMs = Date.now() - setupStart;
  check(setup.status === 0, 'setup rewrites the stale preset', (setup.stderr ?? '').slice(0, 120));
  const after = run(process.execPath, [join(pkgRoot, 'scripts/doctor.mjs'), '--root', pkgRoot, '--json'], {
    env: { ...npmEnv, DSH_HOME: home }, timeout: 120_000,
  });
  let afterReport = null;
  try { afterReport = JSON.parse(after.stdout); } catch { /* below */ }
  const afterCheck = (afterReport?.checks ?? []).find((c) => c.id === 'preset-skill-path');
  check(afterCheck?.status === 'pass', 'doctor preset-skill-path passes after setup', afterCheck?.detail ?? 'no report');
}

// ---------------------------------------------------------------- 3. upgrade (opt-in)
let upgradeSummary = 'skipped (offline default; pass --upgrade to fetch 0.1.2-preview.1)';
if (UPGRADE) {
  const oldDest = join(WORK, 'old');
  mkdirSync(oldDest);
  const oldPack = run(npm, ['pack', 'dsh-cad-harness@0.1.2-preview.1', '--json', '--ignore-scripts', '--pack-destination', oldDest], { cwd: WORK, timeout: 180_000 });
  if (oldPack.status !== 0) {
    upgradeSummary = `SKIP: npm could not fetch 0.1.2-preview.1 (${(oldPack.stderr ?? '').split('\n')[0].slice(0, 120)})`;
    console.log(`SKIP  upgrade: ${upgradeSummary}`);
  } else {
    const oldInfo = Object.values(JSON.parse(oldPack.stdout))[0];
    const oldRoot = join(WORK, 'prefix', 'dsh-cad-harness');
    mkdirSync(oldRoot, { recursive: true });
    const oldTar = run('tar', ['-xzf', join(oldDest, oldInfo.filename), '-C', oldRoot, '--strip-components=1'], { timeout: 120_000 });
    check(oldTar.status === 0 && existsSync(join(oldRoot, 'lib/index.js')), '0.1.2-preview.1 extracts with a lib/', `${oldInfo.entryCount} entries`);
    const oldVersion = JSON.parse(readFileSync(join(oldRoot, 'package.json'), 'utf8')).version;
    check(oldVersion === '0.1.2-preview.1', 'the old tarball is 0.1.2-preview.1', oldVersion);
    // In-place upgrade: replace every old file with the new package, then doctor.
    const replaced = run('bash', ['-c', `rm -rf "${oldRoot}"/* && tar -xzf "${join(PACK_DEST, info.filename)}" -C "${oldRoot}" --strip-components=1`], { timeout: 120_000 });
    check(replaced.status === 0, 'the upgrade replaces the old tree in place');
    const up = run(process.execPath, [join(oldRoot, 'scripts/doctor.mjs'), '--root', oldRoot, '--json'], {
      env: { ...npmEnv, DSH_HOME: home }, timeout: 120_000,
    });
    let upReport = null;
    try { upReport = JSON.parse(up.stdout); } catch { /* below */ }
    const upById = new Map((upReport?.checks ?? []).map((c) => [c.id, c]));
    check(upById.get('plugin-package')?.status === 'pass' && upById.get('bundle-lib')?.status === 'pass',
      'doctor passes after the in-place upgrade', upById.get('plugin-package')?.detail ?? 'no report');
    const newVersion = JSON.parse(readFileSync(join(oldRoot, 'package.json'), 'utf8')).version;
    check(newVersion === JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version,
      'the upgraded tree carries the current version', newVersion);
    upgradeSummary = `0.1.2-preview.1 -> ${newVersion} in place`;
  }
}

// ---------------------------------------------------------------- 4. evidence
const result = {
  packMs, doctorMs, setupMs, entryCount: info.entryCount, sizeBytes: info.size,
  checks: report?.checks?.length ?? 0, upgrade: upgradeSummary,
  platform: `${process.platform}/${process.arch}`, node: process.versions.node,
};
console.log(`\ninstall evidence: ${JSON.stringify(result)}`);
console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

#!/usr/bin/env node
// dsh-cad-doctor — one command that separates "not installed" from "not configured"
// from "project is broken" from "capability missing".
//
//   npx dsh-cad-doctor
//   npx dsh-cad-doctor --json
//   npx dsh-cad-doctor --project /path/to/project
//   npx dsh-cad-doctor --root /path/to/package
//   npx dsh-cad-doctor --tmpdir /tmp
//
// Exit: 0 ok · 1 degraded · 2 fail. `kind` is the only thing to read.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildPreset, listSkillFiles } from './preset-lib.mjs';
import { SPEED_NOTE } from './provision-lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(argValue('--root') ?? join(HERE, '..'));
const DSH_HOME_RAW = process.env.DSH_HOME?.trim();
const DSH_HOME = DSH_HOME_RAW && isAbsolute(DSH_HOME_RAW) ? resolve(DSH_HOME_RAW) : join(homedir(), '.dsh');
const CAD_HOME = join(DSH_HOME, 'cad');

function argValue(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) {
    console.error(`dsh-cad-doctor: ${name} needs a value`);
    process.exit(2);
  }
  return value;
}

const asJson = process.argv.includes('--json');
const project = argValue('--project') ? resolve(argValue('--project')) : null;
const explicitOpenScad = argValue('--openscad');
const explicitSkillDir = argValue('--skill-dir');
const tmpRoot = resolve(argValue('--tmpdir') ?? tmpdir());

function onPath(command) {
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';')
    : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, command + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function versionOf(bin, args = ['--version']) {
  // Windows ships the CLI as dsh.CMD; spawnSync cannot exec that without a shell.
  const viaCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
  const result = viaCmd
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', bin, ...args], { encoding: 'utf8', timeout: 8000 })
    : spawnSync(bin, args, { encoding: 'utf8', timeout: 8000 });
  if (result.error) return { ok: false, error: result.error.message, output: '' };
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  return { ok: result.status === 0, output, status: result.status };
}

function parseComparableVersion(raw) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(raw);
  if (!match) return null;
  return {
    parts: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function compareComparableVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left.parts[index] !== right.parts[index]) return left.parts[index] < right.parts[index] ? -1 : 1;
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const a = left.prerelease[index];
    const b = right.prerelease[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;
    const aNum = /^\d+$/.test(a);
    const bNum = /^\d+$/.test(b);
    if (aNum && bNum) return Number(a) < Number(b) ? -1 : 1;
    if (aNum !== bNum) return aNum ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

// The declared `cad.dshRuntime` is a comparator range such as
// `>=0.2.1-rc.2 <0.4.0`. Return pass/future/fail, or null when the range uses
// syntax this light-weight checker does not understand (the caller falls back).
function checkDshRange(version, range) {
  const parsedVersion = parseComparableVersion(version);
  if (!parsedVersion || !range) return null;
  const comparators = [];
  for (const token of range.trim().split(/\s+/)) {
    const match = /^(>=|<=|>|<|=)(.+)$/.exec(token);
    if (!match) return null;
    const bound = parseComparableVersion(match[2]);
    if (!bound) return null;
    comparators.push({ op: match[1], bound });
  }
  if (comparators.length === 0) return null;
  const test = (comparison, op) => (op === '>=' ? comparison >= 0
    : op === '<=' ? comparison <= 0
    : op === '>' ? comparison > 0
    : op === '<' ? comparison < 0
    : comparison === 0);
  if (comparators.every(({ op, bound }) => test(compareComparableVersions(parsedVersion, bound), op))) return 'pass';
  const upper = comparators.filter(({ op }) => op === '<' || op === '<=');
  if (upper.length > 0 && upper.every(({ op, bound }) => !test(compareComparableVersions(parsedVersion, bound), op))) {
    return 'future';
  }
  return 'fail';
}

const checks = [];
function add(id, status, detail, fix) {
  checks.push({ id, status, detail, ...(fix ? { fix } : {}) });
}

// --- runtime ---------------------------------------------------------------
const nodeMajor = Number(process.versions.node.split('.')[0]);
add('node', nodeMajor >= 20 ? 'pass' : 'fail', `node ${process.versions.node}`, nodeMajor >= 20 ? undefined : 'install Node.js >= 20');

let pluginVersion = 'unknown';
try {
  pluginVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? 'unknown';
} catch { /* the check below reports the missing package */ }

add('plugin-package', existsSync(join(ROOT, 'package.json')) ? 'pass' : 'fail', `dsh-cad-harness ${pluginVersion} at ${ROOT}`,
  existsSync(join(ROOT, 'package.json')) ? undefined : 'reinstall the plugin package');

const dshBin = onPath('dsh');
if (!dshBin) {
  add('dsh', 'warn', 'dsh not found on PATH (plugin may still be running inside dsh)', 'run `dsh --version` from the profile that loads the plugin');
} else {
  const v = versionOf(dshBin);
  add('dsh', v.ok ? 'pass' : 'warn', v.ok ? v.output.split('\n')[0] : `dsh found but --version failed: ${v.error ?? v.output}`,
    v.ok ? undefined : 'check the dsh installation');
}

// A tested range is a claim; print it and check it so a future dsh does not
// silently load an API it does not have. The lightweight checker above mirrors
// DSH's includePrerelease semantics for comparator ranges.
let testedRange = null;
try { testedRange = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).cad?.dshRuntime ?? null; } catch { /* reported above */ }
const dshVersion = dshBin ? (versionOf(dshBin).output.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/)?.[0] ?? null) : null;
if (!dshVersion) {
  add('dsh-compat', 'warn', `cannot parse dsh version (tested: ${testedRange ?? 'unknown'})`, 'run `dsh --version`');
} else {
  const rangeResult = testedRange ? checkDshRange(dshVersion, testedRange) : null;
  if (rangeResult) {
    add('dsh-compat', rangeResult === 'pass' ? 'pass' : rangeResult === 'future' ? 'warn' : 'fail',
      `dsh ${dshVersion} (tested: ${testedRange})`,
      rangeResult === 'pass' ? undefined
        : rangeResult === 'future'
          ? `dsh ${dshVersion} is newer than the tested range; upgrade the plugin or use ${testedRange}`
          : `install a supported dsh: ${testedRange}`);
  } else {
    const [major, minor, patch] = dshVersion.split(/[.-]/).map(Number);
    const ok = major === 0 && minor === 2 && patch >= 1;
    const future = major > 0 || minor > 2;
    add('dsh-compat', ok && !future ? 'pass' : future ? 'warn' : 'fail',
      `dsh ${dshVersion} (tested: ${testedRange ?? 'unknown'})`,
      ok && !future ? undefined : `install a supported dsh (${testedRange ?? 'see package.json cad.dshRuntime'})`);
  }
}

// The bundle entry point is what dsh loads; a missing lib/ is a broken install.
add('bundle-lib', existsSync(join(ROOT, 'lib/index.js')) ? 'pass' : 'fail',
  existsSync(join(ROOT, 'lib/index.js')) ? 'lib/index.js present' : 'lib/index.js missing (package was not built)',
  existsSync(join(ROOT, 'lib/index.js')) ? undefined : 'reinstall the built tarball, or run `npm run build` in a checkout');

// --- OpenSCAD --------------------------------------------------------------
const backendFile = join(CAD_HOME, 'backend.json');
let backendConfig = { kernel: 'openscad', compileBackend: 'auto', binaryPath: null };
let backendConfigError = null;
try {
  backendConfig = { ...backendConfig, ...JSON.parse(readFileSync(backendFile, 'utf8')) };
} catch (error) {
  if (existsSync(backendFile)) backendConfigError = error;
}
const repoSandbox = join(ROOT, '..', 'bin', 'squashfs-root', 'usr', 'bin', 'openscad');
const candidates = explicitOpenScad
  ? [explicitOpenScad]
  : [
      process.env.CAD_OPENSCAD_BIN,
      backendConfig.binaryPath,
      // Match compile.ts: prefer the provisioned checkout snapshot over a
      // stale system OpenSCAD on PATH. The snapshot is gitignored and absent in
      // a tarball; there the provisioned binaryPath/PATH remains the fallback.
      existsSync(repoSandbox) ? repoSandbox : null,
      onPath('openscad'),
    ].filter(Boolean);
let openscad = null;
let openscadVersion = null;
let openscadScore = -1;
const scoreOf = (text) => {
  const m = /20(\d{2})\.(\d{2})/.exec(text ?? '');
  return m ? Number(`20${m[1]}${m[2]}`) : 0;
};
// Highest version wins, matching compile.ts. Reading the first candidate would
// let an old system/backend entry hide the newer plugin snapshot.
for (const candidate of candidates) {
  const v = versionOf(candidate);
  if (v.ok || v.output) {
    const text = v.output.split('\n')[0] || 'unknown';
    const score = scoreOf(text);
    if (score > openscadScore) {
      openscad = candidate;
      openscadVersion = text;
      openscadScore = score;
    }
  }
}
if (!openscad) {
  add('openscad', 'fail', 'OpenSCAD not found', 'run `npx dsh-cad-provision`, or install OpenSCAD 2025.06+ on PATH / set CAD_OPENSCAD_BIN');
} else {
  const year = Number(/20(\d{2})/.exec(openscadVersion ?? '')?.[1] ?? 0);
  add('openscad', 'pass', `${openscad} — ${openscadVersion}`, undefined);
  if (year > 0 && year < 25) {
    add('openscad-backend', 'warn',
      `OpenSCAD older than 2025.06 — Manifold is off; measured ${SPEED_NOTE}`,
      'run `npx dsh-cad-provision` (installs the pinned snapshot) or install OpenSCAD 2025.06+');
  } else {
    add('openscad-backend', 'pass', year >= 25 ? 'Manifold-capable (2025.06+)' : 'version not parsed; backend left to OpenSCAD');
  }
}

// BOSL2 is optional; missing it must be visible, not silently produce empty geometry.
const bosl2 = [
  process.env.OPENSCADPATH?.split(delimiter).map((p) => join(p, 'BOSL2', 'std.scad')).find(existsSync),
  join(ROOT, '..', 'lib', 'BOSL2', 'std.scad'),
  join(ROOT, 'lib', 'BOSL2', 'std.scad'),
].find((p) => p && existsSync(p));
add('bosl2', bosl2 ? 'pass' : 'warn', bosl2 ? `BOSL2 at ${bosl2}` : 'BOSL2 not found (optional; OpenSCAD gears/threads need it)',
  bosl2 ? undefined : 'download BOSL2 into lib/BOSL2 and set OPENSCADPATH to the directory that CONTAINS BOSL2 (OpenSCAD projects only)');

// --- backend selection -----------------------------------------------------
const kernelKnown = backendConfig.kernel === 'openscad' || backendConfig.kernel === 'cadquery';
if (backendConfigError) {
  add('backend', 'warn', `backend.json is unreadable: ${backendConfigError.message}`,
    'delete or repair $DSH_HOME/cad/backend.json; using openscad/auto defaults for this check');
} else {
  add('backend', kernelKnown ? 'pass' : 'fail',
    `kernel=${backendConfig.kernel} compileBackend=${backendConfig.compileBackend}`,
    kernelKnown ? undefined : 'run `npx dsh-cad-backend --kernel openscad|cadquery`');
}

// --- Python runtime --------------------------------------------------------
let pythonVenv = null;
const pythonMode = (process.env.DSH_CAD_PYTHON ?? '').toLowerCase();
const runtimeRoot = resolve(process.env.DSH_CAD_PYTHON_ROOT?.trim() || join(CAD_HOME, 'runtime'));
if (pythonMode === 'off') {
  add('python-runtime', 'warn', 'DSH_CAD_PYTHON=off — geometry analysis, physics and fluid are unavailable', 'unset DSH_CAD_PYTHON to use the bundled runtime');
} else if (pythonMode === 'system') {
  const py = onPath(process.platform === 'win32' ? 'python' : 'python3') ?? onPath('python');
  add('python-runtime', py ? 'pass' : 'fail', py ? `system Python at ${py}` : 'DSH_CAD_PYTHON=system but no python3 on PATH',
    py ? undefined : 'install CPython 3.13 or unset DSH_CAD_PYTHON');
} else {
  const statePath = join(runtimeRoot, 'state.json');
  let state = null;
  try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch { /* absent */ }
  if (!state) {
    add('python-runtime', 'warn', `runtime absent at ${runtimeRoot}; provisioned on first use (about 400 MB)`, 'set DSH_CAD_PYTHON=eager, or call python_runtime action=provision');
  } else if (state.error) {
    add('python-runtime', 'fail', `runtime failed: ${state.error}`, 'run python_runtime action=repair');
  } else if (state.venvPython && existsSync(state.venvPython)) {
    pythonVenv = state.venvPython;
    add('python-runtime', 'pass', `ready at ${runtimeRoot}`);
  } else {
    add('python-runtime', 'warn', `runtime at ${runtimeRoot} is not ready (phase=${state.phase ?? 'unknown'})`, 'run python_runtime action=provision');
  }
}

// --- CadQuery pack (optional engine, explicit install) --------------------
const cqRoot = resolve(process.env.DSH_CAD_CQ_PACK?.trim() || join(CAD_HOME, 'packs', 'cadquery'));
const cqInstalled = existsSync(join(cqRoot, 'cadquery', '__init__.py')) && existsSync(join(cqRoot, 'OCP'));
if (!cqInstalled) {
  add('cadquery', 'warn', `CadQuery pack not installed at ${cqRoot} (optional)`,
    `install explicitly: python -m pip install --target "${cqRoot}" cadquery==2.8.0 (see docs for the pinned set)`);
} else if (!pythonVenv) {
  add('cadquery', 'warn', `CadQuery pack present at ${cqRoot}, but the Python runtime is not ready`,
    'run python_runtime action=provision, then re-run doctor');
} else {
  const probe = spawnSync(pythonVenv, ['-c', 'import cadquery; print(cadquery.__version__)'], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, PYTHONPATH: `${cqRoot}${delimiter}${process.env.PYTHONPATH ?? ''}` },
  });
  if (probe.status === 0) {
    add('cadquery', 'pass', `CadQuery ${probe.stdout.trim().split('\n').pop()} at ${cqRoot}`);
  } else {
    add('cadquery', 'fail', `CadQuery pack at ${cqRoot} cannot import`,
      'reinstall the pack; the pinned set is in docs/install or the L1.0 experiment');
  }
}

// --- Skills + preset -------------------------------------------------------
const skillDir = resolve(explicitSkillDir ?? join(ROOT, 'skills'));
const skills = listSkillFiles(skillDir);
add('skills', skills.length === 0 ? 'fail' : skills.length < 5 ? 'warn' : 'pass',
  skills.length ? `${skills.length} skill(s) under ${skillDir}` : `no SKILL.md under ${skillDir}`,
  skills.length >= 5 ? undefined : 'reinstall the package; expected the 5 CAD skills');
const presetFile = join(ROOT, 'presets', 'cad', 'preset.patch.yml');
let preset = '';
try { preset = readFileSync(presetFile, 'utf8'); } catch { /* missing */ }
const presetHasSkill = preset.includes(`- ${skillDir}`);
add('preset-skill-path', presetHasSkill ? 'pass' : 'fail',
  presetHasSkill ? 'preset points at this machine\'s skill directory' : 'preset does not point at this skill directory (stale or missing)',
  presetHasSkill ? undefined : 'run `npx dsh-cad-setup`, then restart dsh');

// Preset provenance: the file is a verbatim copy of dsh's `standard.patch.yml`,
// and dsh removes or renames internal rows between releases. A stale copy is
// still valid YAML, so nothing complains at load time — the whole preset fails
// to mount and the 「营造模式」 mode is simply absent. Compare against the dsh
// installed here, which is what will actually load the file.
const recordedDsh = /^# Source: .*?\(dsh ([^)]+)\)/m.exec(preset)?.[1] ?? 'unknown';
const stripPreset = (text) => text.replace(/^\s*#.*$/gm, '').replace(/[ \t]+$/gm, '').trim();
let builtPreset;
try {
  builtPreset = buildPreset({ root: ROOT, skillDir });
} catch (error) {
  builtPreset = { error: error instanceof Error ? error.message : String(error) };
}
if (builtPreset.error) {
  add('preset-standard-drift', 'warn', `cannot verify the preset against dsh: ${builtPreset.error}`,
    'install the dsh this package runs under, then run `npx dsh-cad-setup`');
} else {
  const inSync = stripPreset(preset) === stripPreset(builtPreset.text);
  const installedDsh = builtPreset.dshVersion ?? 'unknown';
  add('preset-standard-drift', inSync ? 'pass' : 'fail',
    inSync
      ? `preset matches dsh ${installedDsh}`
      : recordedDsh === installedDsh
        ? `preset differs from what dsh ${installedDsh} generates (rows or skill path)`
        : recordedDsh === 'unknown'
          ? `preset records no dsh version, and it differs from what dsh ${installedDsh} generates`
          : `preset was generated from dsh ${recordedDsh}, installed is dsh ${installedDsh}`,
    inSync ? undefined : 'run `npx dsh-cad-setup`, then restart dsh; the preset copies dsh internals, so it must be regenerated after every dsh upgrade');
}

// --- temp hygiene ----------------------------------------------------------
const TEMP_PREFIXES = ['cad-harness-', 'cad-doctor-', 'cad-setup-', 'cad-export-', 'cad-add-', 'cad-bundle-', 'cad-backend-', 'cad-pyfail-', 'cad-rehearse-', 'cad-http-'];
const MAX_TEMP_MB = Number(process.env.DSH_CAD_TEMP_MAX_MB ?? '512');
function dirBytes(dir) {
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) total += dirBytes(path);
      else if (entry.isFile()) { try { total += statSync(path).size; } catch { /* racing delete */ } }
    }
  } catch { /* racing delete */ }
  return total;
}
let staleTemps = 0;
let staleBytes = 0;
if (existsSync(tmpRoot)) {
  const cutoff = Date.now() - 60 * 60_000;
  for (const entry of readdirSync(tmpRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !TEMP_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
    try {
      const stat = statSync(join(tmpRoot, entry.name));
      if (stat.mtimeMs < cutoff) { staleTemps++; staleBytes += dirBytes(join(tmpRoot, entry.name)); }
    } catch { /* racing delete */ }
  }
}
const tempOver = Number.isFinite(MAX_TEMP_MB) && staleBytes > MAX_TEMP_MB * 1024 * 1024;
add('temp-dirs', staleTemps === 0 && !tempOver ? 'pass' : 'warn',
  staleTemps === 0 && !tempOver
    ? `no stale CAD temp dirs under ${tmpRoot}`
    : `${staleTemps} stale CAD temp dir(s), ${(staleBytes / 1024 / 1024).toFixed(1)} MiB / ${MAX_TEMP_MB} MiB limit under ${tmpRoot}`,
  staleTemps === 0 && !tempOver ? undefined : 'run `npx dsh-cad-clean --apply --max-mb ' + MAX_TEMP_MB + '` (dry-run without --apply)');

// --- project (optional) ----------------------------------------------------
if (project) {
  const readJson = (file) => {
    if (!existsSync(file)) return { ok: true, absent: true };
    try { return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) }; }
    catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
  };
  const schemaCheck = (id, file, supported) => {
    const parsed = readJson(file);
    if (parsed.absent) return;
    if (!parsed.ok) { add(id, 'fail', `${file}: unreadable (${parsed.error})`, 'restore the file from a backup; do not let a torn write look like an empty project'); return; }
    const version = parsed.value?.schemaVersion;
    if (version === undefined || version === null) { add(id, 'pass', `${file}: legacy (no schemaVersion)`); return; }
    if (!Number.isInteger(version)) { add(id, 'fail', `${file}: schemaVersion is not an integer (${JSON.stringify(version)})`, 'fix the file by hand or restore a backup'); return; }
    if (version > supported) {
      add(id, 'fail', `${file}: schemaVersion ${version} is newer than this plugin (${supported})`,
        'upgrade dsh-cad-harness; do not run a newer project on an older plugin, and back up before migrating');
      return;
    }
    if (version < supported) {
      add(id, 'warn', `${file}: schemaVersion ${version} is older than this plugin (${supported})`,
        'back up the project, then run the migration named in docs/dev/SCHEMA.md (none is automatic yet)');
      return;
    }
    add(id, 'pass', `${file}: schemaVersion ${version}`);
  };

  const marker = join(project, 'cad-data', 'project.json');
  add('project-marker', existsSync(marker) ? 'pass' : 'warn',
    existsSync(marker) ? `project marker at ${marker}` : `no cad-data/project.json under ${project}`,
    existsSync(marker) ? undefined : 'select a project in a CAD session: cad_session action=init (new) or action=bind (existing)');
  try {
    const probe = mkdtempSync(join(project, '.cad-doctor-'));
    writeFileSync(join(probe, 'probe'), 'ok');
    rmSync(probe, { recursive: true, force: true });
    add('project-write', 'pass', `writable: ${project}`);
  } catch (error) {
    add('project-write', 'fail', `cannot write ${project}: ${String(error?.message ?? error)}`, 'fix permissions or choose another project');
  }
  schemaCheck('project-schema', marker, 1);
  schemaCheck('assembly-schema', join(project, 'assembly', 'assembly.json'), 1);
  schemaCheck('claims-schema', join(project, 'claims.json'), 1);
  schemaCheck('policy-schema', join(project, 'evidence-policy.json'), 1);
}

const hasFail = checks.some((c) => c.status === 'fail');
const hasWarn = checks.some((c) => c.status === 'warn');
const kind = hasFail ? 'fail' : hasWarn ? 'degraded' : 'ok';
const report = {
  kind,
  version: {
    plugin: pluginVersion,
    node: process.versions.node,
    dsh: dshBin ? (versionOf(dshBin).output.split('\n')[0] || 'unknown') : 'unknown',
    platform: `${process.platform}/${process.arch}`,
  },
  root: ROOT,
  dshHome: DSH_HOME,
  project,
  checks,
  skills: skills.map((p) => dirname(p).split(/[\\/]/).pop()),
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`dsh-cad-doctor: ${kind}`);
  for (const c of checks) {
    const icon = c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗';
    console.log(`  ${icon} ${c.id}: ${c.detail}`);
    if (c.fix) console.log(`      fix: ${c.fix}`);
  }
  if (kind !== 'ok') console.log('\nread `fix` lines above; do not treat degraded as ok');
}

process.exit(kind === 'fail' ? 2 : kind === 'degraded' ? 1 : 0);

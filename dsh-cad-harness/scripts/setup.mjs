#!/usr/bin/env node
// dsh-cad-setup — make this machine's install complete: write the CAD preset's
// real skill path, then provision the pieces the plugin cannot run without.
//
// WHY THE PRESET IS WRITTEN FIRST. `presets/cad/preset.patch.yml` is loaded by
// dsh from the installed package. An absolute path baked in at pack time is
// wrong on every other machine, and the failure is silent: the tools still
// load, the skills disappear. Provisioning can fail for reasons that have
// nothing to do with the preset (network, mirror, disk); if it aborted the
// preset write, one bad download would hide 「营造模式」 entirely. So: preset
// first, then pieces. A failed piece leaves the plugin installed and repairable
// by re-running this command.
//
//   npx dsh-cad-setup                 # preset + PBS Python + OpenSCAD
//   npx dsh-cad-setup --python=off    # skip the Python runtime (CI/offline)
//   npx dsh-cad-setup --openscad=off  # skip OpenSCAD (defer to later)
//   npx dsh-cad-setup --check         # read-only: is the preset current?
//   npx dsh-cad-setup --json          # machine-readable status, no provisioning
//
// Exit: 0 ready · 1 stale/missing skills (check mode) · 2 cannot write /
// cannot build · 3 installed, prerequisite pending (re-run after fixing).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPreset, listSkillFiles } from './preset-lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

function argValue(name) {
  const eq = process.argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) {
    console.error(`dsh-cad-setup: ${name} needs a value`);
    process.exit(2);
  }
  return value;
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`usage: dsh-cad-setup [options]

  --check              report whether the preset is current; never provision
  --json               machine-readable status; never provision
  --root <dir>         package root (default: the directory above this script)
  --skill-dir <dir>    skill directory (default: <root>/skills)
  --standard <file>    explicit standard.patch.yml (default: find installed dsh)
  --out <file>         write here instead of <root>/presets/cad/preset.patch.yml
  --openscad <mode>    auto|official|mirror|system|off (default auto)
  --python <mode>      auto|system|off (default auto; auto = bundled PBS)
  --from-python <file> local PBS archive for an offline install (sha256-checked)
  --kernel <id>        openscad|cadquery — record the authoring kernel; does NOT
                       install the CadQuery pack (run: npx dsh-cad-provision --cadquery)
  --fluid <profile>    off|native|xlb-test|lettuce — record the fluid profile;
                       xlb-test/lettuce need --fluid-consent and are NOT installed here
  --fluid-consent      explicit consent to the profile's download size/license;
                       without it a heavy profile is refused
  --no-interactive     accepted for compatibility; setup never prompts

OpenSCAD is mandatory: take the system copy when it is 2025.06+, otherwise
download the pinned build. Other kernels are post-install.

Exit: 0 ready · 1 stale/missing skills · 2 cannot write/build · 3 installed, prerequisite pending`);
  process.exit(0);
}

const check = process.argv.includes('--check');
const asJson = process.argv.includes('--json');
const root = resolve(argValue('--root') ?? ROOT);
const skillDir = resolve(argValue('--skill-dir') ?? join(root, 'skills'));
const file = resolve(argValue('--out') ?? join(root, 'presets', 'cad', 'preset.patch.yml'));
const standard = argValue('--standard');
const openscadMode = argValue('--openscad') ?? 'auto';
const pythonMode = argValue('--python') ?? 'auto';
const fromPython = argValue('--from-python');

if (!['off', 'auto', 'official', 'mirror', 'system'].includes(openscadMode)) {
  console.error(`dsh-cad-setup: unknown --openscad ${openscadMode}`);
  process.exit(2);
}
if (!['auto', 'system', 'off'].includes(pythonMode)) {
  console.error(`dsh-cad-setup: unknown --python ${pythonMode} (use auto|system|off)`);
  process.exit(2);
}
if (fromPython && !check) {
  if (!existsSync(resolve(fromPython))) {
    console.error(`dsh-cad-setup: --from-python does not exist: ${resolve(fromPython)}`);
    process.exit(2);
  }
}

const explicitKernel = argValue('--kernel');
if (explicitKernel && !['openscad', 'cadquery'].includes(explicitKernel)) {
  console.error(`dsh-cad-setup: unknown --kernel ${explicitKernel} (use openscad|cadquery)`);
  process.exit(2);
}

// --- fluid profile (F5): explicit, consented, auditable; never installs here ---
const FLUID_PROFILES = {
  off: { allowed: [], sizeMB: 0, license: '—', testOnly: false },
  native: { allowed: ['native'], sizeMB: 0, license: 'Apache-2.0', testOnly: false },
  'xlb-test': { allowed: ['native', 'xlb'], sizeMB: 746, license: 'Apache-2.0', testOnly: true },
  lettuce: { allowed: ['native', 'lettuce'], sizeMB: 250, license: 'MIT', testOnly: false },
};
const explicitFluid = argValue('--fluid');
if (explicitFluid && !Object.prototype.hasOwnProperty.call(FLUID_PROFILES, explicitFluid)) {
  console.error(`dsh-cad-setup: unknown --fluid ${explicitFluid} (use off|native|xlb-test|lettuce)`);
  process.exit(2);
}
const fluidConsent = process.argv.includes('--fluid-consent');
if (explicitFluid && FLUID_PROFILES[explicitFluid].sizeMB > 0 && !fluidConsent) {
  const p = FLUID_PROFILES[explicitFluid];
  console.error(`dsh-cad-setup: --fluid=${explicitFluid} is a heavy optional solver (${p.sizeMB} MB, ${p.license}).`);
  console.error('  Nothing is installed by this command. Re-run with --fluid-consent to record consent,');
  console.error('  then install the solver plugin explicitly when it ships.');
  process.exit(2);
}

const DSH_HOME_RAW = process.env.DSH_HOME?.trim();
const DSH_HOME = DSH_HOME_RAW && isAbsolute(DSH_HOME_RAW) ? DSH_HOME_RAW : join(homedir(), '.dsh');
const backendFile = join(DSH_HOME, 'cad', 'backend.json');

function readBackend() {
  try {
    const parsed = JSON.parse(readFileSync(backendFile, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** The kernel status reports. Explicit flag wins; otherwise the installed choice. */
const kernel = explicitKernel ?? (readBackend().kernel === 'cadquery' ? 'cadquery' : 'openscad');

function writeKernel(kernelId) {
  if (check) return { changed: false, file: backendFile };
  const previous = readBackend();
  const next = {
    ...previous,
    kernel: kernelId,
    compileBackend: ['auto', 'manifold', 'cgal'].includes(previous.compileBackend) ? previous.compileBackend : 'auto',
    binaryPath: typeof previous.binaryPath === 'string' ? previous.binaryPath : null,
  };
  try {
    mkdirSync(join(DSH_HOME, 'cad'), { recursive: true });
    writeFileSync(backendFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch (error) {
    console.error(`dsh-cad-setup: cannot write ${backendFile}`);
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
    console.error('  the profile directory is read-only; use a writable DSH_HOME (absolute path)');
    process.exit(2);
  }
  return { changed: previous.kernel !== kernelId, file: backendFile, config: next };
}

const fluidFile = join(DSH_HOME, 'cad', 'fluid.json');

function readFluid() {
  try {
    const parsed = JSON.parse(readFileSync(fluidFile, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Explicit flag wins; otherwise the recorded profile; otherwise native. */
function fluidProfileId() {
  const existing = readFluid().profile;
  return explicitFluid ?? (Object.prototype.hasOwnProperty.call(FLUID_PROFILES, existing) ? existing : 'native');
}

function writeFluid(profileId) {
  if (check) return { changed: false, file: fluidFile };
  const previous = readFluid();
  const spec = FLUID_PROFILES[profileId];
  const consent = { ...(previous.consent && typeof previous.consent === 'object' ? previous.consent : {}) };
  for (const backend of spec.allowed) {
    if (backend === 'native' || spec.sizeMB === 0) continue;
    consent[backend] = {
      accepted: true,
      at: new Date().toISOString(),
      sizeMB: spec.sizeMB,
      license: spec.license,
    };
  }
  const next = {
    schema: 1,
    profile: profileId,
    allowed: spec.allowed,
    consent,
    updatedAt: new Date().toISOString(),
  };
  try {
    mkdirSync(join(DSH_HOME, 'cad'), { recursive: true });
    writeFileSync(fluidFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch (error) {
    console.error(`dsh-cad-setup: cannot write ${fluidFile}`);
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
    console.error('  the profile directory is read-only; use a writable DSH_HOME (absolute path)');
    process.exit(2);
  }
  const changed = JSON.stringify(previous) !== JSON.stringify(next);
  return { changed, file: fluidFile, config: next };
}

let fluidWrite = { changed: false, file: fluidFile, skipped: true };
function commitFluid() {
  if (!explicitFluid || check) return;
  fluidWrite = writeFluid(explicitFluid);
  if (asJson) return;
  const spec = FLUID_PROFILES[explicitFluid];
  console.log(`dsh-cad-setup: fluid profile ${explicitFluid} recorded (${spec.allowed.join(', ') || 'none'}; ${spec.sizeMB} MB).`);
  if (explicitFluid === 'xlb-test') {
    console.log('  XLB is test-only; build a test runtime with scripts/requirements-xlb-test.txt.');
  } else if (explicitFluid === 'lettuce') {
    console.log('  lettuce is not installed; its DSH solver plugin is future work (F6).');
  }
}

let kernelWrite = { changed: false, file: backendFile, skipped: true };
function commitKernel() {
  if (!explicitKernel || check) return;
  kernelWrite = writeKernel(explicitKernel);
  if (asJson) return;
  if (explicitKernel === 'cadquery') {
    console.log('dsh-cad-setup: kernel recorded as cadquery. The pack is a separate explicit install (~1.6 GiB):');
    console.log('  npx dsh-cad-provision --cadquery [--select]');
    console.log('  OpenSCAD remains required for four-view rendering and mesh export.');
  } else {
    console.log(`dsh-cad-setup: kernel openscad (written to ${backendFile}).`);
  }
}

function status(ok, extra = {}) {
  const payload = {
    ok,
    root,
    skillDir,
    file,
    skills: listSkillFiles(skillDir).map((p) => basename(dirname(p))),
    kernel,
    kernelFile: backendFile,
    kernelChanged: Boolean(kernelWrite?.changed),
    fluid: fluidProfileId(),
    fluidFile,
    fluidAllowed: FLUID_PROFILES[fluidProfileId()].allowed,
    fluidChanged: Boolean(fluidWrite?.changed),
    pythonMode,
    openscadMode,
    pending: [],
    provision: null,
    ...extra,
  };
  if (asJson) console.log(JSON.stringify(payload, null, 2));
  return payload;
}

let built;
try {
  built = buildPreset({ root, skillDir, standardPatch: standard });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  status(false, { error: message });
  console.error(`dsh-cad-setup: ${message}`);
  process.exit(2);
}

const skills = listSkillFiles(skillDir);
const skillDirs = existsSync(skillDir)
  ? readdirSync(skillDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
  : [];
const missingSkills = skillDirs.filter((name) => !existsSync(join(skillDir, name, 'SKILL.md')));
if (skills.length === 0 || missingSkills.length > 0) {
  status(false, { error: 'skill directory is incomplete', missingSkills });
  console.error(`dsh-cad-setup: skill directory is incomplete at ${skillDir}`);
  if (missingSkills.length > 0) console.error(`  missing SKILL.md: ${missingSkills.join(', ')}`);
  else console.error('  no SKILL.md files found');
  console.error('  the package is incomplete; reinstall it or pass --skill-dir');
  process.exit(1);
}

const strip = (text) => text.replace(/^\s*#.*$/gm, '').trim();
const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
const changed = strip(current) !== strip(built.text);

if (check) {
  if (changed) {
    status(false, { changed: true, reason: 'preset-out-of-date' });
    console.error(`dsh-cad-setup --check: ${file} is stale or missing.`);
    console.error('  run: npx dsh-cad-setup');
    process.exit(1);
  }
  status(true, { changed: false });
  if (!asJson) {
    console.log(`dsh-cad-setup --check: ok (${skills.length} skills at ${skillDir})`);
  }
  process.exit(0);
}

// 1) Preset first: this is what makes 「营造模式」 exist on THIS machine.
if (changed) {
  try {
    const dir = dirname(file);
    mkdirSync(dir, { recursive: true });
    const tmp = mkdtempSync(join(dir, '.cad-setup-'));
    const tmpFile = join(tmp, 'preset.patch.yml');
    writeFileSync(tmpFile, built.text, 'utf8');
    renameSync(tmpFile, file);
    rmSync(tmp, { recursive: true, force: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const readOnly = /EACCES|EPERM|EROFS/.test(message);
    status(false, { error: message, readOnly });
    console.error(`dsh-cad-setup: cannot write ${file}`);
    console.error(`  ${message}`);
    if (readOnly) {
      console.error('  the install directory is read-only; install into a writable profile, or pass --out');
    }
    process.exit(2);
  }
}

// 2) Pieces. `--json` is the doctor/status path and must never download, so it
//    reports configuration only; the real provisioning happens on a normal run
//    (or on a `--check`-free re-run after a failure).
let provision = null;
const pending = [];
if (!asJson && (openscadMode !== 'off' || pythonMode !== 'off')) {
  const args = [join(HERE, 'provision.mjs'), '--json'];
  if (openscadMode !== 'off') args.push(`--openscad=${openscadMode}`);
  if (pythonMode !== 'off') args.push(`--python=${pythonMode}`);
  if (fromPython && pythonMode !== 'off') args.push('--from-python', resolve(fromPython));
  const result = spawnSync(process.execPath, args, {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: process.env,
    timeout: 45 * 60 * 1000,
  });
  try { provision = JSON.parse(result.stdout || 'null'); } catch { provision = null; }
  if (result.status !== 0 || !provision || provision.ok === false) {
    if (openscadMode !== 'off' && provision?.openscad && !provision.openscad.ok) {
      pending.push(`OpenSCAD: ${provision.openscad.reason ?? 'not ready'}`);
    } else if (openscadMode !== 'off' && !provision?.openscad) {
      pending.push('OpenSCAD: provisioning did not complete');
    }
    if (pythonMode !== 'off' && provision?.python && provision.python.ok === false) {
      pending.push(`Python: ${provision.python.reason ?? provision.python.error ?? provision.python.state ?? 'not ready'}`);
    } else if (pythonMode !== 'off' && !provision?.python) {
      pending.push('Python: provisioning did not complete');
    }
    if (pending.length === 0) pending.push(`provisioning exited ${result.status ?? 'without a result'}`);
  }
}

commitKernel();
commitFluid();

const ok = pending.length === 0;
status(ok, { changed, pending, provision });

if (!asJson) {
  if (changed) {
    console.log(`dsh-cad-setup: wrote ${file}`);
    console.log(`  ${skills.length} skills at ${skillDir}`);
    console.log('  restart dsh so the new preset layers load');
  } else {
    console.log(`dsh-cad-setup: preset already current (${skills.length} skills at ${skillDir})`);
  }
  if (provision?.python?.ok) console.log(`  Python:  ${provision.python.pythonVersion} (${provision.python.source ?? provision.python.mode})`);
  if (provision?.openscad?.ok) console.log(`  OpenSCAD: ${provision.openscad.version ?? 'ready'} ${provision.openscad.source ? `(${provision.openscad.source})` : ''}`);
  if (!ok) {
    console.error('\ndsh-cad-setup: plugin installed, but a prerequisite is still pending:');
    for (const line of pending) console.error(`  - ${line}`);
    console.error('  fix the line(s) above, then re-run: npx dsh-cad-setup');
    console.error('  status: npx dsh-cad-doctor');
  }
}

process.exit(ok ? 0 : 3);

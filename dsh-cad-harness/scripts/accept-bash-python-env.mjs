#!/usr/bin/env node
// Acceptance: the provisioned CAD Python is bash's default only in CAD sessions.
//
// Route A (2026-12-17): the shell executor's `resolve` gets a per-execution
// PATH prefix that points at generated python/python3/pip shims. The decision is
// made from the request's DSH_SESSION_ID at execution time, using the session's
// EFFECTIVE preset; no process-env mutation is allowed. The test covers:
//   * file generation (shims + sitecustomize) and the wrapper's runtime/overlay
//     setup using a fake runtime (hermetic; no provisioned Python required);
//   * pip is a fast refusal, not an installer;
//   * cad session gets the PATH prefix; standard / no-preset / unknown sessions
//     and requests without DSH_SESSION_ID do not;
//   * a live preset switch flips the decision without touching other sessions;
//   * process.env.PATH stays byte-identical.
//
//   node scripts/accept-bash-python-env.mjs
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Context, Service } from '@deepseek-ai/cordis';

const home = mkdtempSync(join(tmpdir(), 'cad-bash-python-'));
const runtime = join(home, 'fake-runtime');
const overlay = join(home, 'fake-overlay');
process.env.DSH_HOME = home;
process.env.DSH_CAD_PYTHON = 'auto';
process.env.DSH_CAD_PYTHON_ROOT = runtime;
process.env.DSH_CAD_USER_SITE = overlay;
delete process.env.DSH_CAD_OVERRIDE_SITE;
mkdirSync(join(runtime, 'venv', 'bin'), { recursive: true });
mkdirSync(overlay, { recursive: true });

// A fake "python" that records argv and the env the wrapper handed it.
const fakePython = join(runtime, 'venv', 'bin', 'python');
writeFileSync(fakePython, '#!/bin/sh\necho "fake-python:$*"\necho "PYTHONPATH=$PYTHONPATH"\n');
chmodSync(fakePython, 0o755);

const {
  applyBashPythonDefault,
  installBashPythonShims,
} = await import('../src/host/bash-python.ts');

let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) console.log(`  PASS ${label}`);
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

console.log('--- generated shims ---');
const shims = installBashPythonShims();
check(shims !== null && shims.bin === join(home, 'cad', 'shims', 'bin'), 'shims install under $DSH_HOME/cad/shims', JSON.stringify(shims));
for (const name of ['python', 'python3', 'pip', 'pip3']) {
  check(existsSync(join(shims.bin, name)), `shim ${name} exists`);
}
check(existsSync(join(shims.site, 'sitecustomize.py')), 'sitecustomize.py exists');
const siteSource = readFileSync(join(shims.site, 'sitecustomize.py'), 'utf8');
check(!/_add\(null\)/.test(siteSource) && siteSource.includes(JSON.stringify(overlay)), 'sitecustomize carries the overlay path as Python values');
check(readFileSync(join(shims.bin, 'python3'), 'utf8').includes('exec "$RUNTIME" "$@"'), 'python shim execs the pinned runtime path');

console.log('--- wrapper behavior ---');
const run = spawnSync(join(shims.bin, 'python3'), ['-c', 'pass'], { encoding: 'utf8' });
check(run.status === 0, 'python shim runs the runtime', `${run.status} ${run.stderr}`);
check(run.stdout.includes('fake-python:-c pass'), 'argv reaches the runtime unchanged', run.stdout);
check(run.stdout.includes(`PYTHONPATH=${shims.site}`), 'PYTHONPATH includes the sitecustomize dir', run.stdout);
const pip = spawnSync(join(shims.bin, 'python3'), ['-m', 'pip', 'install', 'x'], { encoding: 'utf8' });
check(pip.status === 2 && /locked/i.test(pip.stderr), 'python3 -m pip is refused fast', `${pip.status} ${pip.stderr}`);
const directPip = spawnSync(join(shims.bin, 'pip'), ['install', 'x'], { encoding: 'utf8' });
check(directPip.status === 2 && /disabled|locked/i.test(directPip.stderr), 'pip is refused fast', `${directPip.status} ${directPip.stderr}`);

console.log('--- per-session shell PATH ---');
class FakeShell extends Service {
  constructor(ctx) { super(ctx, 'shell'); }
  resolve(request) { return { command: request.command, env: { BASE: '1' } }; }
}
const ctx = new Context();
new FakeShell(ctx);
const presets = new Map([
  ['s-cad', 'cad'],
  ['s-standard', 'standard'],
  ['s-none', null],
  ['s-other', 'preview'],
]);
const agents = {
  get(id) {
    if (!presets.has(id)) return undefined;
    const preset = presets.get(id);
    return {
      session: { header: { agentPreset: preset } },
      ctx: { sessionProjections: { stateOf: () => preset } },
    };
  },
};
ctx.provide('agents', agents);
const beforePath = process.env.PATH;
applyBashPythonDefault(ctx, { presets: ['cad'] });
await new Promise((resolve) => setTimeout(resolve, 0));

const resolveWith = (id) => ctx.shell.resolve({
  command: 'echo',
  ...(id === undefined ? {} : { dshEnv: { DSH_SESSION_ID: id } }),
});
const resolvedCad = resolveWith('s-cad');
check(String(resolvedCad.env?.PATH ?? '').startsWith(`${shims.bin}${delimiter}`), 'cad session gets the shim prefix', JSON.stringify(resolvedCad.env));
check((resolveWith('s-standard').env?.PATH ?? '') === '', 'standard session keeps its PATH', JSON.stringify(resolveWith('s-standard').env));
check((resolveWith('s-none').env?.PATH ?? '') === '', 'session with no preset keeps its PATH', JSON.stringify(resolveWith('s-none').env));
check((resolveWith('s-other').env?.PATH ?? '') === '', 'unknown/non-cad preset keeps its PATH', JSON.stringify(resolveWith('s-other').env));
check((resolveWith(undefined).env?.PATH ?? '') === '', 'request without DSH_SESSION_ID keeps its PATH', JSON.stringify(resolveWith(undefined).env));
check(process.env.PATH === beforePath, 'host process.env.PATH is unchanged');

presets.set('s-cad', 'standard');
check((resolveWith('s-cad').env?.PATH ?? '') === '', 'switching the cad session away removes the prefix (effective preset read live)', JSON.stringify(resolveWith('s-cad').env));
presets.set('s-cad', 'cad');
check(String(resolveWith('s-cad').env?.PATH ?? '').startsWith(shims.bin), 'switching back re-enables it', JSON.stringify(resolveWith('s-cad').env));
check((resolveWith('s-standard').env?.PATH ?? '') === '', 'the other session was never affected', JSON.stringify(resolveWith('s-standard').env));

console.log(failed ? `\naccept-bash-python-env: ${failed} FAILURE(S)` : '\naccept-bash-python-env: PASS');
process.exit(failed ? 1 : 0);

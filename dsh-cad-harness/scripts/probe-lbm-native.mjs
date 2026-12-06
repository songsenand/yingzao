// Capability/boundary probe for the native LBM backend (2026-12-06).
//
// Not an acceptance gate: it prints a table and never fails on a numerically
// unstable case (that is a finding, not a test failure).  `--full` runs the
// matrix used in docs/dev/FLUID-BACKENDS.md §9; the default is a ~30 s smoke.
//
//   node scripts/probe-lbm-native.mjs [--full] [--steps N] [--runtime DIR]

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRuntimeDir } from './lib/runtime-dir.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const REPO = resolve(ROOT, '..');
const args = process.argv.slice(2);
const argOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
};
const full = args.includes('--full');
const stepsOverride = argOf('--steps', null);
const runtime = resolve(argOf('--runtime', resolveRuntimeDir(REPO)));
const venvPython = process.platform === 'win32'
  ? join(runtime, 'venv', 'Scripts', 'python.exe')
  : join(runtime, 'venv', 'bin', 'python');
const module = join(ROOT, 'python', 'cad_worker', 'lbm_native.py');
if (!existsSync(venvPython)) {
  console.error(`no venv python at ${venvPython}`);
  process.exit(2);
}

const cases = [];
const add = (name, grid, u, re, steps = 6000) => cases.push({ name, grid, u, re, steps: Number(stepsOverride ?? steps) });
if (full) {
  for (const g of [[16, 8, 8], [24, 12, 12], [32, 16, 16], [48, 24, 24], [64, 32, 32]]) {
    add(`grid ${g.join('x')}`, g, 0.05, 100);
  }
  for (const re of [50, 100, 200, 250, 300, 350, 400, 500, 800]) add(`Re ${re}`, [32, 16, 16], 0.05, re, 4000);
  for (const u of [0.01, 0.05, 0.10, 0.15, 0.20]) add(`u ${u}`, [32, 16, 16], u, 100, 4000);
  add('long 30k', [32, 16, 16], 0.05, 100, 30000);
  add('perf 64x32x32', [64, 32, 32], 0.05, 100, 1000);
  add('perf 96x48x48', [96, 48, 48], 0.05, 100, 500);
} else {
  add('32x16x16 Re100', [32, 16, 16], 0.05, 100, 6000);
  add('32x16x16 Re300', [32, 16, 16], 0.05, 300, 4000);
  add('48x24x24 Re100', [48, 24, 24], 0.05, 100, 2000);
  add('32x16x16 u0.10', [32, 16, 16], 0.10, 100, 4000);
}

const run = (c) => {
  const result = spawnSync(venvPython, [
    module, '--json', '--grid', ...c.grid.map(String),
    '--u', String(c.u), '--re', String(c.re), '--steps', String(c.steps),
  ], { encoding: 'utf8', timeout: 600_000 });
  const line = (result.stdout ?? '').trim().split('\n').pop();
  if (!line) return { ...c, error: (result.stderr ?? 'no output').slice(-200) };
  try {
    return { ...c, ...JSON.parse(line) };
  } catch (error) {
    return { ...c, error: `${error.message}: ${line.slice(0, 120)}` };
  }
};

console.log(`native LBM capability probe (${full ? 'full' : 'quick'})\n`);
console.log('case                 grid          Re    u      stable  peak/1.5U  mirror    mass     ms/step  RSS/MB');
for (const c of cases) {
  const d = run(c);
  if (d.error) {
    console.log(`${c.name.padEnd(20)} ${c.grid.join('x').padEnd(13)} ERROR ${d.error}`);
    continue;
  }
  const ratio = d.peakUx / (1.5 * d.u);
  console.log([
    c.name.padEnd(20),
    c.grid.join('x').padEnd(13),
    String(c.re).padEnd(5),
    String(c.u).padEnd(6),
    String(d.stable).padEnd(7),
    Number.isFinite(ratio) ? ratio.toFixed(3).padEnd(9) : 'NaN'.padEnd(9),
    Number.isFinite(d.mirrorError) ? d.mirrorError.toExponential(1).padEnd(9) : 'NaN'.padEnd(9),
    Number.isFinite(d.massError) ? `${(d.massError * 100).toFixed(2)}%`.padEnd(8) : 'NaN'.padEnd(8),
    String(d.msPerStep).padEnd(8),
    String(d.maxRSS_MB),
  ].join(' '));
}
console.log('\nnotes: only a rectangular channel; velocity inlet + pressure outlet; no STL/mask.');

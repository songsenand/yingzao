// Cross-engine check: native (numba) vs XLB (test-only) on the SAME channel.
//
// 2026-12-06: the original comparison was apples-to-oranges — XLB had only y
// walls (z periodic) and halfway walls (fluid width ny), native is a square
// duct with solid wall nodes (fluid width ny-2).  After XLB's four fullway
// walls + pressure outlet, both engines report ~0.98 at x=20.
//
// XLB is a TEST-ONLY solver pack: if this runtime has no xlb, the script SKIPs.
// Build one from scripts/requirements-xlb-test.txt and pass --xlb-runtime.
//
//   node scripts/accept-lbm-cross.mjs [--native-runtime DIR] [--xlb-runtime DIR]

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
const nativeRuntime = resolve(argOf('--native-runtime', resolveRuntimeDir(REPO)));
const xlbRuntime = resolve(argOf('--xlb-runtime', nativeRuntime));
const py = (root) => process.platform === 'win32'
  ? join(root, 'venv', 'Scripts', 'python.exe')
  : join(root, 'venv', 'bin', 'python');
const nativePython = py(nativeRuntime);
const xlbPython = py(xlbRuntime);
const nativeModule = join(ROOT, 'python', 'cad_worker', 'lbm_native.py');
const xlbModule = join(ROOT, 'python', 'cad_worker', 'lbm_xlb.py');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

if (!existsSync(nativePython)) {
  console.error(`no native venv python at ${nativePython}`);
  process.exit(2);
}
if (!existsSync(xlbPython)) {
  console.error(`no XLB venv python at ${xlbPython}; this is a test-only runtime`);
  process.exit(2);
}
{
  const probe = spawnSync(xlbPython, ['-c', "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec('xlb') else 1)"]);
  if (probe.status !== 0) {
    console.log('SKIP  XLB is a test-only solver pack; this runtime has no xlb.');
    console.log('      Build one from scripts/requirements-xlb-test.txt and pass --xlb-runtime <dir>.');
    process.exit(0);
  }
}

const runJson = (python, module, extra) => {
  const result = spawnSync(python, [module, '--json', '--grid', '48', '24', '24',
    '--u', '0.05', '--re', '100', '--steps', '20000', '--outlet', 'pressure',
    '--sample-x', '20', ...extra], { encoding: 'utf8', timeout: 600_000 });
  const line = (result.stdout ?? '').trim().split('\n').filter(Boolean).pop();
  if (!line) throw new Error(`no JSON: ${(result.stderr ?? '').slice(-300)}`);
  return JSON.parse(line);
};

console.log('--- LBM cross-engine: native vs XLB (same walls/outlet/sample) ---');
let native = null;
let xlb = null;
try {
  native = runJson(nativePython, nativeModule, []);
  xlb = runJson(xlbPython, xlbModule, []);
} catch (error) {
  check(false, 'both engines ran', String(error.message ?? error));
  process.exit(1);
}

check(native.engine === 'native', 'native reports native', native.engine);
check(xlb.engine === 'xlb', 'xlb reports xlb', xlb.engine);
check(native.stable === true && xlb.stable === true, 'both runs stable',
  `native=${native.stable} xlb=${xlb.stable}`);
check(native.sampleX === 20 && xlb.sampleX === 20, 'both sampled at the same x',
  `native=${native.sampleX} xlb=${xlb.sampleX}`);

const nRatio = native.peakUx / (1.5 * 0.05);
const xRatio = xlb.peakUx / (1.5 * 0.05);
const ratioDelta = Math.abs(nRatio - xRatio);
check(ratioDelta <= 0.03, 'peak ratio difference ≤ 3%',
  `native=${nRatio.toFixed(3)} xlb=${xRatio.toFixed(3)} Δ=${ratioDelta.toFixed(3)}`);

const n = native.centerline;
const x = xlb.centerline;
const len = Math.min(n.length, x.length);
let sum = 0;
for (let i = 0; i < len; i++) sum += (n[i] - x[i]) ** 2;
const rms = Math.sqrt(sum / Math.max(1, len));
const rmsRel = rms / Math.max(1e-12, Math.max(native.peakUx, xlb.peakUx));
check(rmsRel <= 0.05, 'centerline RMS ≤ 5% of peak', `${(rmsRel * 100).toFixed(2)}%`);

check(native.mirrorError <= 0.01 && xlb.mirrorError <= 0.01, 'both mirror symmetric ≤ 1%',
  `native=${(native.mirrorError * 100).toFixed(3)}% xlb=${(xlb.mirrorError * 100).toFixed(3)}%`);

console.log(`    native: ${native.msPerStep} ms/step · xlb: ${xlb.msPerStep} ms/step`);
console.log(failures ? `\naccept-lbm-cross: ${failures} FAILURE(S)` : '\naccept-lbm-cross: PASS');
process.exit(failures ? 1 : 0);

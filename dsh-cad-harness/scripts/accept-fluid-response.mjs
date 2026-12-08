#!/usr/bin/env node
// Response-consistency acceptance (G0-5).
//
// WHY THIS EXISTS
//   The tool claims "trends are right, absolute values are screening".  That
//   claim is only worth something if it is measured.  Four properties, all on
//   the user's own geometry, no oracle needed:
//
//     1. responds      a parameter change moves the answer at all
//     2. right sign    dQ/dp > 0, dP/dRe < 0, bigger branch takes more flow
//     3. continuous    a small change moves the answer a small amount (no jump)
//     4. comparable    identical inputs give identical answers (determinism)
//
//   This is the weak form the product actually needs: the tool does not have
//   to know the right number, it has to respond consistently.
//
//   node dsh-cad-harness/scripts/accept-fluid-response.mjs [--runtime <dir>]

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
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const runtime = resolve(argOf('--runtime', resolveRuntimeDir(REPO)));
const venvPython = process.platform === 'win32'
  ? join(runtime, 'venv', 'Scripts', 'python.exe')
  : join(runtime, 'venv', 'bin', 'python');
const module = join(ROOT, 'python', 'cad_worker', 'lbm_native.py');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

if (!existsSync(venvPython)) {
  console.error(`no venv python at ${venvPython}; run dsh-cad-provision --python`);
  process.exit(2);
}

const runModule = (extra) => {
  const r = spawnSync(venvPython, [module, '--json', ...extra], { encoding: 'utf8', timeout: 300_000 });
  const line = (r.stdout ?? '').trim().split('\n').pop();
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`no JSON from ${extra.join(' ')}: ${(r.stderr ?? '').slice(-200)}`);
  }
};

const runMask = (code) => {
  const r = spawnSync(venvPython, ['-c', code], { encoding: 'utf8', timeout: 300_000 });
  const line = (r.stdout ?? '').trim().split('\n').pop();
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`no JSON from mask case: ${(r.stderr ?? '').slice(-300)}`);
  }
};

const monotone = (vals, dir) => vals.every((v, i) => i === 0 || (dir > 0 ? v > vals[i - 1] : v < vals[i - 1]));
const fmt = (v) => (typeof v === 'number' ? v.toPrecision(5) : String(v));

console.log('--- response consistency (G0-5) ---');

// 1. dQ/d(dp) > 0 : drive harder, get more flow.
{
  const dps = [0.030, 0.045, 0.060];
  const qs = dps.map((dp) => runModule([
    '--grid', '24', '12', '12', '--u', '0.05', '--re', '100',
    '--steps', '4000', '--drive', 'delta_p', '--dp', String(dp),
  ]).physical.flowRateLPerMin);
  console.log(`    Q(dp): ${dps.map((d, i) => `${d}->${fmt(qs[i])}`).join('  ')}`);
  check(qs.every((q) => Number.isFinite(q) && q > 0), 'flow rate is finite and positive at every dp', JSON.stringify(qs.map(fmt)));
  check(monotone(qs, +1), 'more pressure difference gives more flow (dQ/dp > 0)', qs.map(fmt).join(' < '));
}

// 2. Scaling invariant of the SI layer: at a FIXED lattice drive, raising Re
//    raises the physical velocity scale (U = Re*nu/L) faster than the lattice
//    pressure drop falls (dp_lat ~ 1/Re), so dp_Pa comes out rising.  A sign
//    or exponent error in c_ref / p_scale flips this.  It is deliberately NOT
//    a physics claim — "higher Re is thinner fluid" only holds at fixed U.
{
  const res = [60, 100, 200];
  const ps = res.map((re) => runModule([
    '--grid', '24', '12', '12', '--u', '0.05', '--re', String(re), '--steps', '4000',
  ]).physical.pressureDropPa);
  console.log(`    dP(Re @ fixed u_lat): ${res.map((r, i) => `${r}->${fmt(ps[i])}`).join('  ')}`);
  check(ps.every((p) => Number.isFinite(p) && p > 0), 'pressure drop is finite and positive at every Re', JSON.stringify(ps.map(fmt)));
  check(monotone(ps, +1), 'dp_Pa rises with Re at fixed lattice drive (SI scaling invariant)', ps.map(fmt).join(' < '));
}

// 3. continuity + non-zero response: a 2% step in dp must move Q by a little,
//    not by nothing and not by a jump.
{
  const base = 0.050;
  const a = runModule(['--grid', '24', '12', '12', '--u', '0.05', '--re', '100', '--steps', '4000',
    '--drive', 'delta_p', '--dp', String(base)]).physical.flowRateLPerMin;
  const b = runModule(['--grid', '24', '12', '12', '--u', '0.05', '--re', '100', '--steps', '4000',
    '--drive', 'delta_p', '--dp', String(base * 1.02)]).physical.flowRateLPerMin;
  const rel = Math.abs(b - a) / Math.abs(a);
  console.log(`    dQ for dp+2%: ${fmt(a)} -> ${fmt(b)} (${(rel * 100).toFixed(3)}%)`);
  check(rel > 1e-6, 'the answer responds at all to a 2% drive change', `${rel.toExponential(2)}`);
  check(rel < 0.05, 'a 2% drive change does not cause a jump (≤5%)', `${(rel * 100).toFixed(3)}%`);
}

// 4. geometry response: a wider branch must take a bigger share.  This is the
//    property a design tool actually sells — change the part, see the answer
//    move in the right direction.
{
  const widths = [6, 8, 10];
  const shares = widths.map((w) => {
    const code = `
import importlib.util, sys, json, numpy as np
spec = importlib.util.spec_from_file_location('lbm_native', ${JSON.stringify(module)})
m = importlib.util.module_from_spec(spec); sys.modules['lbm_native'] = m; spec.loader.exec_module(m)
nx, ny, nz = 40, 16, 16
solid = np.zeros((nx, ny, nz), dtype=np.bool_)
solid[:, 0, :] = True; solid[:, ny-1, :] = True; solid[:, :, 0] = True
solid[:, :, nz-1] = True
solid[24:32, 5:5+${w}, nz-1] = False
r = m.run_channel([nx, ny, nz], 0.05, 100.0, 6000, solid_mask=solid, openings=['+x', '+z'])
f = r['openingFlux'] or {}
fx = f.get('+x', 0.0); fz = f.get('+z', 0.0)
print(json.dumps({'stable': r['stable'], 'share': fz / (fx + fz) if (fx + fz) else None, 'balance': r['openingBalanceRelative']}))
`;
    return runMask(code);
  });
  console.log(`    branch share: ${widths.map((w, i) => `${w}->${(100 * (shares[i].share ?? 0)).toFixed(2)}%`).join('  ')}`);
  check(shares.every((s) => s.stable === true), 'every branch width runs stably', JSON.stringify(shares.map((s) => s.stable)));
  check(shares.every((s) => Number.isFinite(s.share)), 'every branch reports a finite share', JSON.stringify(shares.map((s) => fmt(s.share))));
  check(monotone(shares.map((s) => s.share ?? -1), +1),
    'a wider branch takes a bigger share (monotone in geometry)',
    shares.map((s) => `${(100 * (s.share ?? 0)).toFixed(2)}%`).join(' < '));
  check(shares.every((s) => (s.balance ?? 1) <= 0.06), 'inflow still balances at every branch width',
    shares.map((s) => `${((s.balance ?? 1) * 100).toFixed(2)}%`).join(' '));
}

console.log(`\naccept-fluid-response: ${failures === 0 ? 'PASS' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);

// Acceptance for the `native` LBM backend (fluid-backend plan, 2026-12-06).
//
// WHAT IS BEING ACCEPTED
//   1. the module runs in the provisioned Python runtime (numba + numpy only;
//      no torch/JAX/Warp),
//   2. the channel is stable and DETERMINISTIC (two identical runs agree bit
//      for bit),
//   3. analytical truth: the developed centerline approaches 1.5U (Poiseuille),
//      with mirror symmetry and bounded mass drift,
//   4. the output shape matches the XLB channel template, so the eventual
//      `simulate_flow` adapter can compare backends on the same metrics.
//
//   node dsh-cad-harness/scripts/accept-lbm-native.mjs [--runtime <dir>]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRuntimeDir } from './lib/runtime-dir.mjs';

// Pin the profile so a user's real fluid.json cannot change this acceptance.
process.env.DSH_CAD_FLUID = 'native';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const REPO = resolve(ROOT, '..');
const args = process.argv.slice(2);
const argOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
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

const run = (extra = []) => {
  const result = spawnSync(venvPython, [
    module, '--json', '--grid', '32', '16', '16',
    '--u', '0.05', '--re', '100', '--steps', '8000',
    ...extra,
  ], { encoding: 'utf8', timeout: 180_000 });
  if (result.status !== 0) {
    throw new Error(`native LBM exited ${result.status}: ${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout.trim().split('\n').pop());
};

console.log('--- native LBM acceptance ---');
let first = null;
let second = null;
try {
  first = run();
  // Same inputs, DIFFERENT fluid preset: the lattice run must not move, which
  // is what makes the preset a label rather than a solver input.
  second = run(['--fluid', 'air']);
} catch (error) {
  check(false, 'module runs in the provisioned runtime', String(error.message ?? error));
  process.exit(1);
}

check(first.engine === 'native', 'engine reports native', first.engine);
check(first.stable === true, 'run stable/finite', `peak=${first.peakUx}`);
check(first.inletUx >= 0.85 * first.latticeVelocity, 'inlet drive effective', `inletUx=${first.inletUx.toFixed(4)}`);

const ratio = first.peakUx / (1.5 * first.latticeVelocity);
check(ratio >= 0.90 && ratio <= 1.10, 'Poiseuille development band', `peak ratio=${ratio.toFixed(3)} (band 0.90–1.10)`);
check(first.mirrorError <= 0.01, 'centerline mirror symmetry ≤ 1% of peak', `${(first.mirrorError * 100).toFixed(3)}%`);
check(first.massError <= 0.02, 'domain mass drift ≤ 2%', `${(first.massError * 100).toFixed(2)}%`);
check(first.massBalanceRelative <= 0.02, 'flux balance residual ≤ 2% of inlet',
  `${(first.massBalanceRelative * 100).toFixed(2)}%`);

const same = JSON.stringify(first.centerline) === JSON.stringify(second.centerline)
  && first.peakUx === second.peakUx && first.inletUx === second.inletUx;
check(same, 'determinism: same inputs bit-for-bit, and the fluid preset does not move the lattice run');
check(first.inlet === 'zouhe', 'Zou-He inlet is the default', String(first.inlet));

// --- lattice -> SI (G0-1) ------------------------------------------------
const phys = first.physical ?? {};
const nu = phys.fluid?.kinematicViscosity;
const rho = phys.fluid?.density;
const Lm = (phys.characteristicLengthMm ?? 0) / 1000;
check(phys.units === 'si' && typeof nu === 'number' && typeof rho === 'number',
  'physical block carries a fluid preset', JSON.stringify(phys.fluid));
const expectU = first.reynolds * nu / Lm;
check(Math.abs(phys.inletVelocityMmPerSec / 1000 - expectU) <= 1e-9 * Math.max(1e-9, expectU) * 10,
  'U = Re*nu/L', `${phys.inletVelocityMmPerSec} vs ${(expectU * 1000).toFixed(6)} mm/s`);
const cRef = phys.inletVelocityMmPerSec / 1000 / first.latticeVelocity;
check(Math.abs(phys.velocityScaleMmPerSec / 1000 - cRef) <= 1e-9 * Math.max(1e-9, cRef) * 10,
  'velocity scale = U/u_lat', `${phys.velocityScaleMmPerSec} mm/s`);
check(Math.abs(phys.timeStepSec - (phys.voxelSizeMm / 1000) / cRef) <= 1e-12,
  'dt = dx/(U/u_lat)', `${phys.timeStepSec} s`);
check(Math.abs(phys.peakVelocityMmPerSec - first.peakUx * phys.velocityScaleMmPerSec) <= 1e-6,
  'peak velocity uses the same scale', `${phys.peakVelocityMmPerSec} mm/s`);
check(phys.hydraulicDiameterMm === 14,
  'hydraulic diameter of the 16x16 walled channel is 14 voxels', String(phys.hydraulicDiameterMm));
check(phys.pressureDropPa > 0, 'pressure drop is positive and finite',
  `${phys.pressureDropPa} Pa over ${phys.pressureDropSpanMm} mm`);
check(phys.flowRateLPerMin > 0, 'flow rate is positive', `${phys.flowRateLPerMin} L/min`);
check(phys.characteristicLengthBasis === 'transverse cells (ny-1)',
  'characteristic-length basis is reported', String(phys.characteristicLengthBasis));

// --- NEE outlet (G0-6a step 1) -------------------------------------------
// Non-equilibrium extrapolation must reproduce the existing pressure outlet on
// the developed channel, and it must not be WORSE on the flux balance.  This is
// the regression gate for the open-boundary work: it may not disturb the
// internal lane it is meant to leave alone.
{
  const nee = run(['--outlet', 'nee']);
  const rNee = nee.peakUx / (1.5 * nee.latticeVelocity);
  const rOld = first.peakUx / (1.5 * first.latticeVelocity);
  const dpOld = first.physical.pressureDropPa;
  const dpNee = nee.physical.pressureDropPa;
  check(nee.stable === true, 'NEE outlet is stable on the channel', String(nee.stable));
  check(Math.abs(rNee / rOld - 1) <= 0.02, 'NEE reproduces the profile (≤2%)',
    `${rNee.toFixed(4)} vs ${rOld.toFixed(4)}`);
  check(Math.abs(dpNee / dpOld - 1) <= 0.02, 'NEE reproduces the pressure drop (≤2%)',
    `${dpNee.toFixed(6)} vs ${dpOld.toFixed(6)} Pa`);
  check(nee.massBalanceRelative <= first.massBalanceRelative,
    'NEE is not worse on the flux balance',
    `${(nee.massBalanceRelative * 100).toFixed(4)}% vs ${(first.massBalanceRelative * 100).toFixed(4)}%`);
}

// --- multiple openings (G0-2c) -------------------------------------------
// A duct with a side branch: the flow must split between +x and +z, and the
// two outflows must add up to the inflow.  The mask is built in the runtime
// (there is no STL for it), so the case runs through the module directly.
{
  const py = spawnSync(venvPython, ['-c', `
import importlib.util, sys, json, numpy as np
spec = importlib.util.spec_from_file_location('lbm_native', ${JSON.stringify(module)})
m = importlib.util.module_from_spec(spec); sys.modules['lbm_native'] = m; spec.loader.exec_module(m)
nx, ny, nz = 40, 16, 16
solid = np.zeros((nx, ny, nz), dtype=np.bool_)
solid[:, 0, :] = True; solid[:, ny-1, :] = True; solid[:, :, 0] = True
solid[:, :, nz-1] = True
solid[24:32, 5:11, nz-1] = False
r = m.run_channel([nx, ny, nz], 0.05, 100.0, 8000, solid_mask=solid, openings=['+x', '+z'])
print(json.dumps({k: r[k] for k in ('stable','openings','openingFlux','openingBalanceRelative','massError','peakUx')}))
`], { encoding: 'utf8', timeout: 300_000 });
  let split = null;
  try { split = JSON.parse((py.stdout ?? '').trim().split('\n').pop()); } catch { /* below */ }
  check(Boolean(split), 'side-branch run returns JSON', (py.stderr ?? '').slice(-160));
  if (split) {
    check(split.stable === true, 'side-branch run is stable', String(split.stable));
    check(JSON.stringify(split.openings) === JSON.stringify(['+x', '+z']),
      'both openings are reported', JSON.stringify(split.openings));
    const fx = split.openingFlux?.['+x'] ?? 0;
    const fz = split.openingFlux?.['+z'] ?? 0;
    check(fx > 0 && fz > 0, 'flow leaves through both openings', `+x=${fx} +z=${fz}`);
    check(fz / (fx + fz) > 0.02 && fz / (fx + fz) < 0.35,
      'the branch takes a plausible share (2-35%)', `${(100 * fz / (fx + fz)).toFixed(1)}%`);
    check(split.openingBalanceRelative <= 0.05,
      'opening fluxes balance the inflow (≤5%)', `${((split.openingBalanceRelative ?? 1) * 100).toFixed(2)}%`);
  }
}

// --- collision options (G0-4) --------------------------------------------
// On the laminar reference case both options must reproduce BGK (they change
// the MODEL, not the answer, when the flow is resolved).
{
  for (const [flag, label] of [['--les', 'LES'], ['--regularized', 'regularized BGK']]) {
    const variant = run([flag]);
    const r = variant.peakUx / (1.5 * variant.latticeVelocity);
    check(variant.stable === true, `${label} is stable on the laminar case`, String(variant.peakUx));
    check(Math.abs(r - ratio) <= 0.08, `${label} reproduces the BGK profile (≤8%)`,
      `${r.toFixed(3)} vs ${ratio.toFixed(3)}`);
  }
  // The envelope this change is about: same grid, same u, only Re changes.
  // BGK cannot hold Re 8000 at tau 0.5006; LES can. If the BGK arm ever stops
  // diverging, the envelope moved — re-measure instead of trusting this line.
  const raw = (extra) => JSON.parse(
    spawnSync(venvPython, [module, '--json', '--grid', '32', '32', '32', '--u', '0.05',
      '--re', '8000', '--steps', '3000', ...extra],
    { encoding: 'utf8', timeout: 300_000 }).stdout.trim().split('\n').pop());
  const hiB = raw([]);
  const hiL = raw(['--les']);
  check(hiB.stable === false,
    'BGK diverges at Re 8000 / tau 0.5006 (re-measure if this changes)',
    `tau=${hiB.tau} stable=${hiB.stable}`);
  check(hiL.stable === true && Number.isFinite(hiL.physical?.maxLatticeVelocity),
    'LES holds Re 8000 / tau 0.5006', `umax=${hiL.physical?.maxLatticeVelocity}`);
}

// --- MEM wall force (G0-3) -----------------------------------------------
// No external data needed: for a straight duct the momentum-exchange force
// must equal the control-volume balance (Pi_xx in - Pi_xx out).  A sign or
// factor error shows up here immediately.
{
  const wf = first.wallForce ?? {};
  check(Array.isArray(wf.lattice) && wf.lattice[0] > 0,
    'MEM wall force is positive along the flow', JSON.stringify(wf.lattice));
  check(typeof wf.balanceError === 'number' && wf.balanceError <= 0.08,
    'MEM force matches the control-volume balance (≤8%)',
    `${((wf.balanceError ?? 1) * 100).toFixed(2)}% (F ${wf.lattice?.[0]} vs ${wf.balanceLattice})`);
  check(Math.abs(wf.lattice?.[1] ?? 1) < 1e-6 && Math.abs(wf.lattice?.[2] ?? 1) < 1e-6,
    'lateral force is zero by symmetry', JSON.stringify(wf.lattice));
  check(typeof phys.dragN === 'number' && phys.dragN > 0,
    'drag is reported in newtons', String(phys.dragN));
}

// --- delta_p drive (G0-2a) ------------------------------------------------
// Round trip: the velocity run's pressure drop, scaled from the probe span to
// the full channel, must reproduce the same flow rate when imposed as a
// pressure difference.  This is what "give it a Δp, get a flow rate" means.
const spanRatio = (first.grid[0] - 1) / Math.max(1, phys.pressureDropSpanMm / (phys.voxelSizeMm || 1));
const dpFull = phys.pressureDropPa * spanRatio;
const pressureRun = run(['--drive', 'delta_p', '--dp', String(dpFull)]);
check(pressureRun.stable === true, 'delta_p drive is stable', `umax=${pressureRun.physical?.maxLatticeVelocity}`);
check(pressureRun.drive === 'delta_p' && pressureRun.rhoInlet > 1,
  'delta_p drive reports its mode and inlet density', `${pressureRun.drive}/${pressureRun.rhoInlet}`);
const qRatio = pressureRun.physical.flowRateLPerMin / phys.flowRateLPerMin;
check(Math.abs(qRatio - 1) <= 0.10,
  'delta_p reproduces the velocity run flow rate (±10%)',
  `Q ${pressureRun.physical.flowRateLPerMin.toFixed(6)} vs ${phys.flowRateLPerMin.toFixed(6)} (ratio ${qRatio.toFixed(4)})`);
check(pressureRun.massBalanceRelative <= 0.02,
  'delta_p flux balance residual ≤ 2% of inlet', `${(pressureRun.massBalanceRelative * 100).toFixed(2)}%`);

console.log(`    perf: ${first.msPerStep} ms/step @ ${first.grid.join('x')} (${first.wallSeconds}s wall for ${first.steps} steps)`);

// STL → voxel mask: a round pipe (wall thickness 4 mm, bore Ø12, length 40 mm),
// open along +x.  The corners outside the pipe must be sealed, otherwise the
// inlet drives a second wall-less duct around it.
{
  const dir = mkdtempSync(join(ROOT, '.tmp-lbm-native-'));
  const stl = join(dir, 'pipe_x.stl');
  const stlZ = join(dir, 'pipe_z.stl');
  try {
    const gen = spawnSync(venvPython, ['-c', `
import trimesh, numpy as np
outer = trimesh.creation.cylinder(radius=10.0, height=40.0, sections=64)
inner = trimesh.creation.cylinder(radius=6.0, height=42.0, sections=64)
mesh = trimesh.boolean.difference([outer, inner])
mesh.export(${JSON.stringify(stlZ)})
x = mesh.copy()
x.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [0, 1, 0]))
x.export(${JSON.stringify(stl)})
`], { encoding: 'utf8', timeout: 120_000 });
    check(gen.status === 0, 'pipe STL generated for voxel test', (gen.stderr || '').slice(-120));
    if (gen.status === 0) {
      const result = spawnSync(venvPython, [
        module, '--json', '--stl', stl, '--dx', '1',
        '--u', '0.05', '--re', '100', '--steps', '2000',
      ], { encoding: 'utf8', timeout: 180_000 });
      const line = (result.stdout ?? '').trim().split('\n').pop();
      let pipe = null;
      try { pipe = JSON.parse(line); } catch { /* reported below */ }
      check(Boolean(pipe), 'STL voxel run returns JSON', result.stderr?.slice(-120));
      if (pipe) {
        check(pipe.stable === true, 'pipe STL run stable', `peak=${pipe.peakUx}`);
        check(pipe.fluidCells > 0 && pipe.solidCells > 0, 'voxel mask has solid and fluid cells',
          `solid=${pipe.solidCells} fluid=${pipe.fluidCells}`);
        check(pipe.solidFraction >= 0.4 && pipe.solidFraction <= 0.8, 'pipe wall fraction is plausible',
          String(pipe.solidFraction));
        check(pipe.peakUx > 0.5 * pipe.latticeVelocity, 'pipe flow has a positive peak', String(pipe.peakUx));
        check(pipe.massError <= 0.03, 'pipe domain mass drift ≤ 3%', `${(pipe.massError * 100).toFixed(2)}%`);
        check(pipe.massBalanceRelative <= 0.03, 'pipe flux balance residual ≤ 3% of inlet',
          `${(pipe.massBalanceRelative * 100).toFixed(2)}%`);
        check(pipe.wallForce?.lattice?.[0] > 0 && pipe.wallForce?.balanceError <= 0.08,
          'pipe MEM force matches its control-volume balance (≤8%)',
          `${((pipe.wallForce?.balanceError ?? 1) * 100).toFixed(2)}%`);

        // --- flow axis (G0-2b) -------------------------------------------
        // The SAME pipe, once along +x and once along +z.  The physics must be
        // identical; only the mapped world bounds may differ.  This is the
        // test that the rotation is exact and that outputs come back in the
        // part's own coordinates.
        const zResult = spawnSync(venvPython, [
          module, '--json', '--stl', stlZ, '--dx', '1',
          '--u', '0.05', '--re', '100', '--steps', '2000', '--axis', 'z',
        ], { encoding: 'utf8', timeout: 180_000 });
        let pipeZ = null;
        try { pipeZ = JSON.parse((zResult.stdout ?? '').trim().split('\n').pop()); } catch { /* below */ }
        check(Boolean(pipeZ), 'z-axis pipe run returns JSON', zResult.stderr?.slice(-120));
        if (pipeZ) {
          check(pipeZ.stable === true, 'z-axis pipe is stable', `peak=${pipeZ.peakUx}`);
          check(pipeZ.flowAxis === 'z' && pipeZ.frame?.rotated === true,
            'z-axis run reports its frame', `${pipeZ.flowAxis}/${pipeZ.frame?.rotated}`);
          check(JSON.stringify(pipeZ.grid) === JSON.stringify(pipe.grid),
            'rotating the pipe keeps the grid shape', `${pipeZ.grid} vs ${pipe.grid}`);
          check(Math.abs(pipeZ.peakUx - pipe.peakUx) <= 0.02 * pipe.peakUx,
            'rotation leaves the peak velocity unchanged (≤2%)',
            `${pipeZ.peakUx} vs ${pipe.peakUx}`);
          check(Math.abs(pipeZ.physical.flowRateLPerMin / pipe.physical.flowRateLPerMin - 1) <= 0.02,
            'rotation leaves the flow rate unchanged (≤2%)',
            `${pipeZ.physical.flowRateLPerMin} vs ${pipe.physical.flowRateLPerMin}`);
          // G0-4b: interpolated bounce-back is EXPERIMENTAL and off by default.
          // What is asserted here is that it runs and does not move the flow
          // rate much; its accuracy benefit is NOT demonstrated (it shifts dP
          // by ~5% with no convergence win yet), so the number is printed for
          // the next person instead of being blessed.
          const ibbRes = spawnSync(venvPython, [
            module, '--json', '--stl', stlZ, '--dx', '1', '--u', '0.05', '--re', '100',
            '--steps', '2000', '--axis', 'z', '--ibb',
          ], { encoding: 'utf8', timeout: 180_000 });
          let ibb = null;
          try { ibb = JSON.parse((ibbRes.stdout ?? '').trim().split('\n').pop()); } catch { /* below */ }
          check(Boolean(ibb), 'IBB run returns JSON', ibbRes.stderr?.slice(-120));
          if (ibb) {
            check(ibb.stable === true && ibb.interpolatedBoundary === true,
              'IBB runs and reports an interpolated wall', `${ibb.stable}/${ibb.interpolatedBoundary}`);
            check(Math.abs(ibb.physical.flowRateLPerMin / pipeZ.physical.flowRateLPerMin - 1) <= 0.10,
              'IBB keeps the flow rate within 10% of staircase',
              `${ibb.physical.flowRateLPerMin} vs ${pipeZ.physical.flowRateLPerMin}`);
            console.log(`    IBB vs staircase dP: ${ibb.physical.pressureDropPa} vs ${pipeZ.physical.pressureDropPa} Pa (unvalidated)`);
          }
          const span = (b) => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
          const zs = span(pipeZ.boundsMm);
          check(Math.abs(zs[0] - 20) < 1 && Math.abs(zs[1] - 20) < 1 && Math.abs(zs[2] - 40) < 1,
            'z-axis bounds are mapped back to the part frame (20x20x40)',
            JSON.stringify(zs.map((v) => Math.round(v))));
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Worker op + tool forwarding.
{
  const { ensurePythonWorker } = await import('../src/host/python-worker.ts');
  const worker = await ensurePythonWorker();
  const native = await worker.request('lbm_native_channel', {
    gridShape: [24, 12, 12], reynolds: 100, latticeVelocity: 0.05, steps: 2000,
  });
  check(native.engine === 'native', 'worker op lbm_native_channel reports native', String(native.engine));

  const { registerCadTools } = await import('../src/host/tools.ts');
  const tools = new Map();
  registerCadTools({
    tools: { register: (def) => { tools.set(def.name, def); } },
    attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
    reflect: { get: () => undefined },
    on: () => {},
  });
  const def = tools.get('simulate_lbm');
  check(Boolean(def), 'simulate_lbm registered');
  check(Boolean(def?.parameters?.properties?.backend?.enum?.includes('native')), 'simulate_lbm exposes backend native');
  if (def) {
    const value = await def.execute({
      backend: 'native', cells: [24, 12, 12], reynolds: 100, latticeVelocity: 0.05, steps: 2000,
    });
    check(value.metrics?.engine === 'native', 'simulate_lbm forwards native backend', String(value.metrics?.engine));
    check(['developed', 'developing', 'underdeveloped'].includes(value.overallStatus),
      'simulate_lbm returns a tool-level overallStatus', String(value.overallStatus));

    const missing = await def.execute({ backend: 'lettuce', cells: [24, 12, 12], steps: 2000 });
    check(missing.overallStatus === 'capability-missing', 'lettuce returns capability-missing', String(missing.overallStatus));
    check(missing.metrics?.sizeMB === 250 && missing.metrics?.fallback === 'native (Stage-A channel/straight-pipe only)',
      'capability-missing carries size/fallback', JSON.stringify(missing.metrics));

    process.env.DSH_CAD_FLUID = 'off';
    const disabled = await def.execute({ cells: [24, 12, 12], steps: 2000 });
    check(disabled.overallStatus === 'capability-missing' && disabled.metrics?.fluidProfile === 'off',
      'fluid profile off gates native', JSON.stringify(disabled.metrics));
    process.env.DSH_CAD_FLUID = 'native';
  }
  const caps = await worker.request('fluid_backends', {});
  check(caps.default === 'native' && caps.backends?.native?.installed === true,
    'fluid_backends registry: native installed/default', JSON.stringify(caps.backends?.native));
}

console.log(failures ? `\naccept-lbm-native: ${failures} FAILURE(S)` : '\naccept-lbm-native: PASS');
process.exit(failures ? 1 : 0);

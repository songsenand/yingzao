// V1 acceptance: project-scoped LBM run -> wall STL + field frames + verdict.
//
// Uses a simple pipe SCAD (flow +x) and the real tool, so the test covers the
// tool -> worker -> run artifacts -> manifest path, not just the Python kernel.
import { mkdtempSync, mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const INHERITED_HOME = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
const INHERITED_RUNTIME = process.env.DSH_CAD_PYTHON_ROOT?.trim() || join(INHERITED_HOME, 'cad', 'runtime');
const HOME = mkdtempSync(join(tmpdir(), 'cad-lbm-visual-home-'));
const WORK = mkdtempSync(join(tmpdir(), 'cad-lbm-visual-work-'));
process.env.DSH_HOME = HOME;
process.env.DSH_CAD_PYTHON_ROOT = INHERITED_RUNTIME;
process.env.DSH_CAD_FLUID = 'native';
const PROJ = join(WORK, 'project');
mkdirSync(PROJ, { recursive: true });

const { registerCadTools } = await import('../src/host/tools.ts');
const { ensurePythonWorker } = await import('../src/host/python-worker.ts');
const { createProjectMarker, bindSessionToProject } = await import('../src/host/project.ts');

let passed = 0, failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); return () => {}; } },
  attachments: { saveImages: async (images) => images },
  reflect: { get: () => undefined }, on: () => {}, effect: (fn) => fn(),
  logger: { debug() {}, info() {}, warn() {}, error() {} },
};
registerCadTools(ctx, { toolScope: 'preset', presets: ['cad'] });
await createProjectMarker(PROJ, 'lbm visual fixture');
const exec = { agent: { session: { header: { id: 'lbm-visual', cwd: PROJ } } } };
await bindSessionToProject(exec, PROJ);

const scad = `
difference() {
  rotate([0,90,0]) cylinder(h=30, r=10, center=true, $fn=32);
  rotate([0,90,0]) cylinder(h=32, r=5, center=true, $fn=32);
}
`;
const tool = tools.get('simulate_fluid_lbm');
check(Boolean(tool), 'simulate_fluid_lbm registered');
const value = await tool.execute({ pipeScad: scad, dxMm: 1.5, steps: 600, reynolds: 50 }, exec);
check(typeof value.runId === 'string' && value.runId.length > 0, 'returns a runId', value.runId);
check(Array.isArray(value.frames) && value.frames.length === 8, '8 field frames', String(value.frames?.length));
check(value.overallStatus === 'developed' || value.overallStatus === 'diverged', 'overallStatus is stable/diverged', value.overallStatus);
check(['能流', '存疑', '会堵', '发散'].includes(value.verdict?.label), 'verdict label is one of the four', JSON.stringify(value.verdict));
check(value.verdict?.caveat?.includes('不是工业级'), 'verdict carries the caveat', value.verdict?.caveat);

const runRoot = join(PROJ, 'cad-data', 'runs', value.runId);
const manifestPath = join(runRoot, 'fluid-manifest.json');
const reportPath = join(runRoot, 'report.json');
check(existsSync(manifestPath), 'fluid-manifest.json written');
check(existsSync(join(runRoot, 'parts', 'wall.stl')), 'wall.stl written');
check(existsSync(reportPath), 'report.json written');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
check(manifest.kind === 'lbm' && manifest.units === 'lattice', 'manifest marks kind/units', JSON.stringify({ kind: manifest.kind, units: manifest.units }));
check(manifest.style === 'streamlines' && manifest.frames[0]?.file?.startsWith('stream_'), 'manifest marks streamline frames', `${manifest.style}/${manifest.frames[0]?.file}`);
check(manifest.frames.length === 8 && manifest.particleCount0 > 0, 'manifest has 8 frames and particles', `${manifest.frames.length}/${manifest.particleCount0}`);
const first = join(runRoot, 'frames', manifest.frames[0].file);
check(existsSync(first), 'first frame exists', first);
if (existsSync(first)) {
  const expected = manifest.frames[0].particles * 4 * 4;
  check(statSync(first).size === expected, 'frame is Float32 pos[3N]+speed[N]', `${statSync(first).size}/${expected}`);
}
const report = JSON.parse(readFileSync(reportPath, 'utf8'));
check(report.verdict?.label === value.verdict.label, 'report carries the same verdict', JSON.stringify(report.verdict));
check(report.snapshots?.length === 8, 'report carries snapshot metadata', String(report.snapshots?.length));
check(report.massBalanceRelative !== undefined, 'report carries flux balance', String(report.massBalanceRelative));

// --- lattice -> SI (G0-1) ------------------------------------------------
// The run is still lattice; `physical` is the derived engineering label.  It
// must reach the report AND the manifest, and the verdict must quote it.
const phys = report.physical ?? {};
check(phys.units === 'si' && phys.fluid?.name, 'report carries the SI physical block', JSON.stringify(phys.fluid));
check(typeof phys.inletVelocityMmPerSec === 'number' && phys.inletVelocityMmPerSec > 0,
  'physical block has an inlet velocity', String(phys.inletVelocityMmPerSec));
check(typeof phys.flowRateLPerMin === 'number' && phys.flowRateLPerMin > 0,
  'physical block has a flow rate', String(phys.flowRateLPerMin));
check(typeof phys.pressureDropPa === 'number' && Number.isFinite(phys.pressureDropPa),
  'physical block has a pressure drop', String(phys.pressureDropPa));
check(manifest.physical?.units === 'si', 'manifest carries the same physical block', String(manifest.physical?.units));
check(manifest.velocityScaleMmPerSec === phys.velocityScaleMmPerSec,
  'manifest velocity scale matches the report', String(manifest.velocityScaleMmPerSec));
check(typeof value.verdict?.reason === 'string' && value.verdict.reason.includes('L/min'),
  'verdict reason quotes the SI flow rate', String(value.verdict?.reason));
check(value.fields?.slice_z && value.fields?.slice_y && value.fields?.volume, 'returns field export paths', JSON.stringify(value.fields));
for (const [name, path] of Object.entries(value.fields ?? {})) {
  check(existsSync(path), `field ${name} exists`, String(path));
}
if (value.fields?.slice_z && existsSync(value.fields.slice_z)) {
  const head = readFileSync(value.fields.slice_z, 'utf8').split('\n').slice(0, 2).join('\n');
  check(head.includes('units=lattice') && head.includes('x_mm,y_mm,z_mm'), 'slice CSV is labeled lattice', head);
}
if (value.fields?.volume && existsSync(value.fields.volume)) {
  const head = readFileSync(value.fields.volume, 'utf8');
  check(head.includes('STRUCTURED_POINTS') && head.includes('VECTORS velocity'), 'VTK is structured points with velocity', head);
}
check(report.fields?.slice_z === value.fields.slice_z, 'report carries the same field paths');
check(report.frameStyle === 'streamlines', 'report marks streamline frames', String(report.frameStyle));
check(Array.isArray(report.flowFeatures) && report.flowFeatures.length > 0, 'report carries flow features', JSON.stringify(report.flowFeatures));
check(report.flowFeatures?.some((f) => f.kind === 'jet' || f.kind === 'dead'), 'flow features include jet/dead', JSON.stringify(report.flowFeatures));
const inputStl = join(runRoot, 'lbm-input.stl');
const progress = [];
const worker = await ensurePythonWorker();
const progressDir = mkdtempSync(join(tmpdir(), 'cad-lbm-progress-'));
const progressRun = await worker.request('lbm_native_fluid', {
  stlPath: inputStl, dxMm: 2, steps: 200, snapshotDir: join(progressDir, 'frames'),
  snapshotCount: 4, fieldDir: join(progressDir, 'field'), tracers: false,
}, { onProgress: (done, total) => progress.push([done, total]) });
check(progress.length > 0 && progress.at(-1)?.[0] === 200 && progress.at(-1)?.[1] === 200,
  'LBM worker emits progress to the final step', JSON.stringify(progress.slice(-2)));
check(progress.every((v, i) => i === 0 || v[0] >= progress[i - 1][0]), 'LBM progress is monotonic',
  JSON.stringify(progress));
check(progressRun.stable === true, 'LBM progress run is stable');

check(report.fluidProfile === 'native' && report.backendLicense === 'Apache-2.0',
  'report carries profile/license', `${report.fluidProfile}/${report.backendLicense}`);
check(manifest.fluidProfile === 'native' && manifest.backendLicense === 'Apache-2.0',
  'manifest carries profile/license', `${manifest.fluidProfile}/${manifest.backendLicense}`);

console.log(failed ? `\n${failed} FAILURE(S)` : '\nOK');
process.exit(failed ? 1 : 0);

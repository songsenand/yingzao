// Acceptance for declared operator accessibility (MOT-01, 2026-12-21).
//
// A hand/forearm clearance gauge is declared separately from motion evidence.
// The check sweeps the operated part through its declared rotation and asks
// whether the hand annulus + the outside-reaching forearm corridor (both minus
// the declared grip cylinder) intersect any placed part.
//
// Synthetic fixtures only (historical examples are not modified):
//   1. handle inside an OPEN-front housing: hand + forearm clear -> pass;
//   2. same housing with a front wall added: forearm corridor blocked -> fail;
//   3. hand annulus blocked by a nearby obstacle -> fail;
//   4. a collision that only occurs later in the sweep is found at its pose;
//   5. missing datum / BOM-only control -> skipped, never pass;
//   6. no operatorAccess declaration -> no new obligation;
//   7. structure errors rejected (hand size, samples, sweep-from=to, part ref);
//   8. write_assembly preserves a valid declaration and rejects an unknown datum.
//
//   node --experimental-strip-types scripts/accept-operator-access.mjs

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRuntimeDir, venvPython } from './lib/runtime-dir.mjs';
import { runAssemblyCheck } from '../src/host/assembly-check.ts';
import { validateManifest } from '../src/host/manifest.ts';
import { loadAssemblyManifest } from '../src/host/manifest.ts';
import { openVersionStore, saveVersion } from '../src/host/version.ts';
import { projectStores } from '../src/host/project.ts';
import { writeAssemblyContract } from '../src/host/assembly-contract.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const localRuntime = resolveRuntimeDir(REPO);
if (!process.env.DSH_CAD_PYTHON_ROOT?.trim() && existsSync(join(localRuntime, 'venv'))) {
  process.env.DSH_CAD_PYTHON_ROOT = localRuntime;
}

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};
const json = (value) => JSON.stringify(value, null, 2);

const py = venvPython(localRuntime);
check(existsSync(py), 'the pinned Python runtime is present', py);
if (!existsSync(py)) {
  console.log('\nSKIP: cannot generate the synthetic fixtures without the runtime');
  process.exit(2);
}

const root = mkdtempSync(join(tmpdir(), 'operator-access-'));
const generated = join(root, 'generated');
mkdirSync(generated, { recursive: true });

// ── synthetic geometry ──────────────────────────────────────────────────────
// World axes: rotation axis = +Y through the origin; grip centre at (25,0,0).
// Grip is a radius-5, length-20 cylinder along Y (y -10..10).
// Open housing: left/right/top/bottom/back walls; the front (-Y) is open.
// The housing spans y -22..22, so the handle is INSIDE the envelope but the
// forearm corridor can leave through the front opening.
const GENERATOR = String.raw`
import sys, numpy as np
from manifold3d import Manifold
out = sys.argv[1]

def stl(path, m):
    mesh = m.to_mesh()
    V = np.asarray(mesh.vert_properties, dtype=np.float64)
    if V.shape[1] > 3: V = V[:, :3]
    F = np.asarray(mesh.tri_verts, dtype=np.uint32)
    n = len(F); buf = bytearray(84 + 50 * n)
    hdr = b'operator-access-fixture'; buf[0:len(hdr)] = hdr
    buf[80:84] = n.to_bytes(4, 'little'); o = 84
    for tri in F:
        a, b, c = V[tri[0]], V[tri[1]], V[tri[2]]
        nn = np.cross(b - a, c - a); L = np.linalg.norm(nn)
        nn = nn / L if L > 0 else np.zeros(3)
        for val in (*nn, *a, *b, *c):
            buf[o:o+4] = np.float32(val).tobytes(); o += 4
        o += 2
    open(path, 'wb').write(bytes(buf))

def box(lo, hi):
    return Manifold.cube([hi[0]-lo[0], hi[1]-lo[1], hi[2]-lo[2]], center=False).translate(lo)

grip = Manifold.cylinder(20, 5, 5, 48, center=True).rotate([90, 0, 0]).translate([25, 0, 0])
open_housing = (
    box([-44, -22, -48], [-42, 22, 48])        # left wall
    + box([82, -22, -48], [84, 22, 48])        # right wall
    + box([-44, -22, -48], [84, 22, -46])      # bottom
    + box([-44, -22, 46], [84, 22, 48])        # top
    + box([-44, 20, -48], [84, 22, 48])        # back wall
)
front = box([-44, -22, -48], [84, -20, 48])    # front wall (closes the opening)
hand_obstacle = box([35, -2, -2], [39, 2, 2])  # near the hand envelope, not the forearm path
late_obstacle = box([-2, -2, -42], [2, 2, -38])  # near the grip at the end of the sweep
knob = box([23, -2, -2], [27, 2, 2])           # attachedTo grip; moves with the control

for name, m in [
    ('grip', grip),
    ('open_housing', open_housing),
    ('front', front),
    ('hand_obstacle', hand_obstacle),
    ('late_obstacle', late_obstacle),
    ('knob', knob),
]:
    stl(out + '/' + name + '.stl', m)
`;
execFileSync(py, ['-c', GENERATOR, generated], { stdio: 'inherit' });

const store = openVersionStore(join(root, 'cad-data'));
const version = async (partId, stlName, datumName, datumPoint) => {
  const stl = new Uint8Array(readFileSync(join(generated, `${stlName}.stl`)));
  return await saveVersion(store, {
    partId,
    userIntent: `operator-access fixture ${partId}`,
    stl,
    datumSet: {
      points: [{ name: datumName, point: datumPoint }],
      axes: [], planes: [], cylinders: [],
    },
  });
};
const gripV = await version('p-grip', 'grip', '握柄', [25, 0, 0]);
const knobV = await version('p-knob', 'knob', '原点', [25, 0, 0]);
const housingV = await version('p-housing', 'open_housing', '原点', [0, 0, 0]);
const frontV = await version('p-front', 'front', '原点', [0, 0, 0]);
const handObstacleV = await version('p-hand-obstacle', 'hand_obstacle', '原点', [0, 0, 0]);
const lateObstacleV = await version('p-late-obstacle', 'late_obstacle', '原点', [0, 0, 0]);

const brief = {
  processes: ['FDM'],
  verify: ['assembly'],
  buyVsMake: [],
  limits: { source: 'none', note: 'operator-access fixture', by: 'user' },
};
const node = (id, versionId, kind = 'part') => ({
  id, kind, name: id, ...(kind === 'part' ? { version: versionId, source: 'generated', role: 'printed' } : {}),
});
const manifest = (name, children, operatorAccess) => ({
  schemaVersion: 1, name, unit: 'mm', up: 'z',
  root: { id: 'machine', kind: 'assembly', brief, children },
  ...(operatorAccess ? { operatorAccess } : {}),
});
const writeManifest = (file, doc) => {
  const path = join(root, 'assembly', file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, json(doc), 'utf8');
  return path;
};

const control = (overrides = {}) => ({
  id: 'crank',
  part: 'grip',
  grip: { datum: '握柄', axis: [0, 1, 0], radiusMm: 5, lengthMm: 20 },
  hand: { radialClearanceMm: 10, lengthMm: 30 },
  forearm: { direction: [0, -1, 0], radiusMm: 8 },
  sweep: { type: 'revolute', anchorMm: [0, 0, 0], axis: [0, 1, 0], from: 0, to: 360 },
  samples: 36,
  ...overrides,
});

// ── 1. open-front housing: hand and forearm clear -> pass ───────────────────
const openPath = writeManifest('open.json', manifest('open-front', [node('grip', gripV), node('housing', housingV)], [control()]));
const openReport = await runAssemblyCheck(store, openPath);
const openResult = openReport.operatorAccess?.[0];
check(openResult?.verdict === 'pass', 'open-front housing: hand/forearm clearance passes', openResult?.detail ?? 'missing result');
check(openReport.summary.operatorAccess?.pass === 1 && openReport.summary.operatorAccess?.total === 1,
  'open-front housing: summary counts the check', json(openReport.summary.operatorAccess));
check(openResult?.samples === 36 && Math.abs((openResult?.maxStep ?? 0) - 360 / 35) < 0.01,
  'the full sweep is sampled with the declared count', json({ samples: openResult?.samples, maxStep: openResult?.maxStep }));
check(openReport.overallStatus === 'pass', 'open-front housing: overall status remains pass');

// Sliding control (prismatic mm sweep) uses the same clearance geometry.
const slidePath = writeManifest('slide.json', manifest('slide',
  [node('grip', gripV)],
  [control({
    sweep: { type: 'prismatic', anchorMm: [0, 0, 0], axis: [1, 0, 0], from: 0, to: 20 },
    samples: 24,
  })]));
const slideReport = await runAssemblyCheck(store, slidePath);
check(slideReport.operatorAccess?.[0]?.verdict === 'pass',
  'a prismatic control sweep also clears the declared hand/forearm gauge',
  slideReport.operatorAccess?.[0]?.detail ?? 'missing result');

// attachedTo members travel with the control; left static, the knob below
// would sit inside the rotating hand annulus at later angles.
const attachedPath = writeManifest('attached.json', manifest('attached',
  [node('grip', gripV), { ...node('knob', knobV), attachedTo: 'grip' }],
  [control()]));
const attachedReport = await runAssemblyCheck(store, attachedPath);
check(attachedReport.operatorAccess?.[0]?.verdict === 'pass',
  'an attachedTo member moves with the controlled part (not treated as static)',
  attachedReport.operatorAccess?.[0]?.detail ?? 'missing result');

// No declaration = no new obligation.
const absentPath = writeManifest('absent.json', manifest('absent', [node('grip', gripV), node('housing', housingV)], undefined));
const absentReport = await runAssemblyCheck(store, absentPath);
check(absentReport.operatorAccess === undefined && absentReport.summary.operatorAccess === undefined,
  'a manifest without operatorAccess creates no obligation');

// ── 2. same housing with a front wall: forearm corridor blocked -> fail ─────
const closedPath = writeManifest('closed.json', manifest('closed-front',
  [node('grip', gripV), node('housing', housingV), node('front', frontV)], [control()]));
const closedReport = await runAssemblyCheck(store, closedPath);
const closedResult = closedReport.operatorAccess?.[0];
check(closedResult?.verdict === 'fail', 'closed front: hand/forearm clearance fails');
check(closedResult?.firstCollision?.part === 'front', 'closed front: the blocking part is named',
  json(closedResult?.firstCollision));
check(closedResult?.detail?.includes('blocked by part "front"'), 'closed front: detail names the collision', closedResult?.detail ?? '');
check(closedReport.overallStatus === 'fail' && closedReport.summary.operatorAccess?.fail === 1,
  'closed front: failure makes the assembly check fail');

// ── 3. hand annulus blocked by a nearby obstacle ───────────────────────────
const handPath = writeManifest('hand.json', manifest('hand-blocked',
  [node('grip', gripV), node('hand_obstacle', handObstacleV)],
  [control({ forearm: { direction: [0, -1, 0], radiusMm: 4 } })]));
const handReport = await runAssemblyCheck(store, handPath);
const handResult = handReport.operatorAccess?.[0];
check(handResult?.verdict === 'fail' && handResult?.firstCollision?.part === 'hand_obstacle',
  'a nearby obstacle blocks the hand annulus', json(handResult?.firstCollision));

// ── 4. a collision later in the sweep is found at its pose ─────────────────
const latePath = writeManifest('late.json', manifest('late-blocked',
  [node('grip', gripV), node('late_obstacle', lateObstacleV)],
  [control({
    forearm: { direction: [0, 1, 0], radiusMm: 4 },
    sweep: { type: 'revolute', anchorMm: [0, 0, 0], axis: [0, 1, 0], from: 0, to: 90 },
    samples: 24,
  })]));
const lateReport = await runAssemblyCheck(store, latePath);
const lateResult = lateReport.operatorAccess?.[0];
check(lateResult?.verdict === 'fail' && (lateResult?.firstCollision?.at ?? 0) > 0,
  'a collision only later in the sweep is found (not only at the start pose)',
  json(lateResult?.firstCollision));
check((lateResult?.firstCollision?.at ?? 0) > 0 && (lateResult?.firstCollision?.at ?? 999) <= 90,
  'the late collision is reported at a sampled angle (not silently accepted)',
  json(lateResult?.firstCollision));

// ── 5. unknown datum and BOM-only part are skipped, never pass ─────────────
const missingDatumPath = writeManifest('missing-datum.json', manifest('missing-datum',
  [node('grip', gripV), node('housing', housingV)],
  [control({ grip: { datum: '不存在', axis: [0, 1, 0], radiusMm: 5, lengthMm: 20 } })]));
const missingDatumReport = await runAssemblyCheck(store, missingDatumPath);
check(missingDatumReport.operatorAccess?.[0]?.verdict === 'skipped'
  && /grip datum "不存在" not found/.test(missingDatumReport.operatorAccess?.[0]?.detail ?? ''),
  'an unknown grip datum is skipped with the datum named',
  missingDatumReport.operatorAccess?.[0]?.detail ?? 'missing');
check(missingDatumReport.overallStatus === 'check',
  'skipped operator access leaves the overall status check, not pass');

const bomPath = writeManifest('bom-only.json', manifest('bom-only',
  [{ id: 'grip', kind: 'part', name: 'grip', source: 'stock', role: 'purchased' }],
  [control()]));
const bomReport = await runAssemblyCheck(store, bomPath);
check(bomReport.operatorAccess?.[0]?.verdict === 'skipped'
  && /no geometry/.test(bomReport.operatorAccess?.[0]?.detail ?? ''),
  'a BOM-only control is skipped, not passed',
  bomReport.operatorAccess?.[0]?.detail ?? 'missing');
check(bomReport.overallStatus === 'check', 'BOM-only control leaves the check undecidable');

// ── 6. structural validation ───────────────────────────────────────────────
const validEntry = control();
const validDoc = manifest('validation', [node('grip', gripV)], [validEntry]);
const issuesOf = (doc) => validateManifest(doc);
const hasIssue = (issues, fragment) => issues.some((i) => i.path.includes(fragment));
check(issuesOf(validDoc).length === 0, 'the complete declaration validates', json(issuesOf(validDoc)));
{
  const bad = structuredClone(validDoc);
  delete bad.operatorAccess[0].hand;
  const issues = issuesOf(bad);
  check(hasIssue(issues, '/operatorAccess/0/hand'), 'a missing hand clearance is rejected', json(issues));
}
{
  const bad = structuredClone(validDoc);
  bad.operatorAccess[0].samples = 12;
  check(hasIssue(issuesOf(bad), '/operatorAccess/0/samples'), 'fewer than 24 samples is rejected');
}
{
  const bad = structuredClone(validDoc);
  bad.operatorAccess[0].sweep.to = bad.operatorAccess[0].sweep.from;
  check(hasIssue(issuesOf(bad), '/operatorAccess/0/sweep'), 'a zero sweep is rejected');
}
{
  const bad = structuredClone(validDoc);
  bad.operatorAccess[0].part = 'machine';
  check(hasIssue(issuesOf(bad), '/operatorAccess/0/part'), 'an assembly is rejected as a v1 control');
}
{
  const bad = structuredClone(validDoc);
  bad.operatorAccess[0].part = 'nope';
  check(hasIssue(issuesOf(bad), '/operatorAccess/0/part'), 'an unknown part reference is rejected');
}
{
  const bad = structuredClone(validDoc);
  bad.operatorAccess[0].forearm.direction = [0, 0, 0];
  check(hasIssue(issuesOf(bad), '/operatorAccess/0/forearm/direction'), 'a zero forearm direction is rejected');
}
{
  const bad = structuredClone(validDoc);
  bad.operatorAccess[0].id = 'crank';
  bad.operatorAccess.push({ ...structuredClone(validEntry), id: 'crank' });
  check(hasIssue(issuesOf(bad), '/operatorAccess/1/id'), 'duplicate control ids are rejected');
}

// ── 7. the writer preserves the declaration and rejects bad datums ─────────
{
  const project = projectStores(root);
  const writeRoot = {
    id: 'machine', kind: 'assembly', name: 'persist', brief,
    children: [node('grip', gripV), node('housing', housingV)],
  };
  const written = await writeAssemblyContract(project, {
    manifestPath: 'assembly/persist.json',
    mode: 'create',
    expectedRevision: 0,
    reason: 'operatorAccess preservation fixture',
    root: writeRoot,
    operatorAccess: [control()],
  });
  check(written.changed === true, 'the sealed assembly writer accepted a valid operatorAccess declaration');
  const reread = await loadAssemblyManifest(join(root, 'assembly', 'persist.json'));
  check(reread.operatorAccess?.length === 1 && reread.operatorAccess[0].id === 'crank'
    && reread.operatorAccess[0].grip.radiusMm === 5,
    'the written manifest retains operatorAccess (root and top-level fields both survive)',
    json(reread.operatorAccess));

  let rejection = '';
  try {
    await writeAssemblyContract(project, {
      manifestPath: 'assembly-bad/persist-bad.json',
      mode: 'create',
      expectedRevision: 0,
      reason: 'operatorAccess bad datum fixture',
      root: { ...writeRoot, name: 'persist-bad' },
      operatorAccess: [control({ grip: { datum: '不存在', axis: [0, 1, 0], radiusMm: 5, lengthMm: 20 } })],
    });
  } catch (e) {
    rejection = String(e?.message ?? e);
  }
  check(/datum "不存在" not found/.test(rejection),
    'the sealed assembly writer rejects an operatorAccess grip datum missing from the version',
    rejection.slice(0, 300));
}

try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

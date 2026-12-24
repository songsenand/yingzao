// Acceptance for declared insertion paths (cad_assembly check).
//
// The contract side: an optional `node.insertions` entry says "this part comes in
// along its own datum, this far". The check slides it in from outside at the
// assembled pose and answers free / blocked-until / blocked / skipped.
//
// Fixtures:
//   1. the REAL universal joint (examples/universal-joint), copied into a temp
//      project with its seal dropped and the four pins declaring 销轴: each must
//      come back free from its own outward side, with the opposite side blocked
//      0.5mm away by the cross (the blind hole bottom);
//   2. a bracket welded over a pocket (the v029 shape, generated here): blocked
//      at +Z 1.5mm by the base, and blocked at -Z 0.5mm by the pocket floor;
//   3. the same base without the bracket: free (negative control);
//   4. the bracket as a SEPARATE part: blocked-until step 1 — an order exists
//      (bracket first), so this must NOT read as a defect;
//   5. skipped cases: unknown datum, travel shorter than the part, a pose part,
//      a BOM-only part;
//   6. the tool path: cad_assembly check returns report.insertions for the
//      universal joint (wiring), and applyInsertionResults turns `blocked` into
//      overallStatus=fail while `blocked-until` does not.
//
//   node --experimental-strip-types scripts/accept-insert-path.mjs

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRuntimeDir, venvPython } from './lib/runtime-dir.mjs';
import { writeBinaryStl } from '../src/host/mesh.ts';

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

const root = mkdtempSync(join(tmpdir(), 'insert-path-'));
const storeRoot = join(root, 'cad-data');
const versionsDir = join(storeRoot, 'versions');
mkdirSync(versionsDir, { recursive: true });
mkdirSync(join(root, 'assembly'), { recursive: true });

const brief = {
  processes: ['FDM'],
  verify: ['assembly'],
  buyVsMake: [],
  limits: { source: 'none', note: 'acceptance fixture', by: 'user' },
};
const manifest = (name, children, interfaces = [], printInPlace = []) => ({
  schemaVersion: 1, name, unit: 'mm', up: 'z',
  // These fixtures exercise GEOMETRY on the parts they declare; the other parts
  // are set-dressing. Coverage has its own section below.
  ...(printInPlace.length > 0 ? { printInPlace } : {}),
  root: {
    id: 'machine', kind: 'assembly', brief, children,
    ...(interfaces.length > 0 ? { interfaces } : {}),
  },
});
const writeManifest = (file, doc) => {
  writeFileSync(join(root, 'assembly', file), JSON.stringify(doc, null, 2), 'utf8');
  return join(root, 'assembly', file);
};

// ── generated fixtures (2–4): manifold3d from the pinned runtime ────────────
const py = venvPython(localRuntime);
check(existsSync(py), 'the pinned Python runtime is present', py);
if (!existsSync(py)) {
  console.log('\nSKIP: cannot generate the bracket fixtures without the runtime');
  process.exit(2);
}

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
    hdr = b'insert-path-fixture'; buf[0:len(hdr)] = hdr
    buf[80:84] = n.to_bytes(4, 'little'); o = 84
    for tri in F:
        a, b, c = V[tri[0]], V[tri[1]], V[tri[2]]
        nn = np.cross(b - a, c - a); L = np.linalg.norm(nn)
        nn = nn / L if L > 0 else np.zeros(3)
        for val in (*nn, *a, *b, *c):
            buf[o:o+4] = np.float32(val).tobytes(); o += 4
        o += 2
    open(path, 'wb').write(bytes(buf))

plate = Manifold.cube([60, 40, 12], center=True).translate([0, 0, 6])       # z 0..12
pocket = Manifold.cylinder(10, 8, 8, 64).translate([0, 0, 2])              # z 2..12, r8
base_no_bar = plate - pocket
bar = Manifold.cube([24, 10, 4], center=True).translate([0, 0, 15])        # z 13..17
base_with_bar = base_no_bar + bar
canopy = Manifold.cube([30, 20, 4], center=True).translate([0, 0, 32])   # z 30..34, over the pocket
welded = base_no_bar + canopy                                           # cast into the base: no order helps
shaft = Manifold.cylinder(10, 7.8, 7.8, 64).translate([0, 0, 2])           # 0.2mm clearance
press_plate = Manifold.cube([60, 40, 12], center=True).translate([0, 0, 6]) - Manifold.cylinder(14, 4, 4, 64).translate([0, 0, -2])
press_shaft = Manifold.cylinder(10, 4.1, 4.1, 64).translate([0, 0, 2])     # 0.1mm radial interference -> ~25.4mm3
tiny_shaft = Manifold.cylinder(10, 4.001, 4.001, 64).translate([0, 0, 2])  # ~0.25mm3: contact noise
press_blind = Manifold.cube([60, 40, 12], center=True).translate([0, 0, 6]) - Manifold.cylinder(10, 4, 4, 64).translate([0, 0, 2])
press_welded = press_blind + Manifold.cube([30, 20, 4], center=True).translate([0, 0, 32])
for name, m in [('base_no_bar', base_no_bar), ('base_with_bar', base_with_bar), ('bar', bar), ('shaft', shaft), ('welded', welded),
                ('press_plate', press_plate), ('press_shaft', press_shaft), ('tiny_shaft', tiny_shaft), ('press_welded', press_welded),
                ('fan_base', Manifold.cube([60, 40, 10], center=True).translate([0, 0, 5]) - Manifold.cylinder(8, 2.2, 2.2, 48).translate([12, 0, 2])),
                ('screw', Manifold.cylinder(16, 2, 2, 48).translate([12, 0, 2])),
                ('blade', (Manifold.cylinder(2, 30, 30, 64).translate([0, 0, 20]) - Manifold.cylinder(6, 5, 5, 48).translate([12, 0, 18])) + Manifold.cube([20, 4, 2], center=True).translate([40, 0, 21])),
                ('post', Manifold.cube([6, 6, 2], center=True).translate([34, 0, 21])),
                ('pip_a', Manifold.cube([10, 10, 10], center=True).translate([0, 0, 5])),
                ('pip_b', Manifold.cube([10, 10, 10], center=True).translate([0, 0, 15.3])),
                ('pip_b_tight', Manifold.cube([10, 10, 10], center=True).translate([0, 0, 15.1])),
                ('pip_b_fused', Manifold.cube([10, 10, 10], center=True).translate([0, 0, 14.9])),
                ('tw_base', (Manifold.cube([40, 40, 6], center=True).translate([0, 0, 3]) - Manifold.cylinder(8, 10, 10, 64).translate([0, 0, -1]))
                    + (Manifold.cylinder(2, 14, 14, 64).translate([0, 0, 8]) - Manifold.cylinder(2, 10, 10, 64).translate([0, 0, 8]))
                    - Manifold.cube([6, 4, 2], center=True).translate([12, 0, 9])
                    - Manifold.cube([6, 4, 2], center=True).translate([-12, 0, 9])),
                ('tw_part', Manifold.cylinder(6, 9, 9, 64).translate([0, 0, 6])
                    + Manifold.cube([6, 4, 2], center=True).translate([10.5, 0, 7])
                    + Manifold.cube([6, 4, 2], center=True).translate([-10.5, 0, 7])),
                ('snap_base', (Manifold.cube([40, 40, 6], center=True).translate([0, 0, 3]) - Manifold.cylinder(8, 8, 8, 64).translate([0, 0, -1]))
                    - (Manifold.cylinder(1, 9.5, 9.5, 64).translate([0, 0, 2]) - Manifold.cylinder(1, 8, 8, 64).translate([0, 0, 2]))),
                ('snap_part', Manifold.cylinder(12, 7.5, 7.5, 64).translate([0, 0, 0])
                    + (Manifold.cylinder(1, 9, 9, 64).translate([0, 0, 2]) - Manifold.cylinder(1, 7.5, 7.5, 64).translate([0, 0, 2]))),
                ('ord_base', Manifold.cube([40, 40, 6], center=True).translate([0, 0, 3])),
                ('ord_pin', Manifold.cube([10, 10, 10], center=True).translate([0, 0, 11])),
                ('ord_lid', Manifold.cube([20, 20, 2], center=True).translate([0, 0, 22])),
                ('tw_base_unseat', (((Manifold.cube([40, 40, 6], center=True).translate([0, 0, 3]) - Manifold.cylinder(8, 10, 10, 64).translate([0, 0, -1]))
                    + (Manifold.cylinder(2, 14, 14, 64).translate([0, 0, 8]) - Manifold.cylinder(2, 10, 10, 64).translate([0, 0, 8]))
                    - Manifold.cube([6, 4, 2], center=True).translate([12, 0, 9])
                    - Manifold.cube([6, 4, 2], center=True).translate([-12, 0, 9]))
                    - (Manifold.cylinder(1, 14, 14, 64).translate([0, 0, 5]) - Manifold.cylinder(1, 9, 9, 64).translate([0, 0, 5]))
                    + Manifold.cube([2, 2, 1], center=True).translate([10.5 * 0.9396926, 10.5 * 0.3420201, 7.5]))),
                ('tw_base_lock', (((Manifold.cube([40, 40, 6], center=True).translate([0, 0, 3]) - Manifold.cylinder(8, 10, 10, 64).translate([0, 0, -1]))
                    + (Manifold.cylinder(2, 14, 14, 64).translate([0, 0, 8]) - Manifold.cylinder(2, 10, 10, 64).translate([0, 0, 8]))
                    - Manifold.cube([6, 4, 2], center=True).translate([12, 0, 9])
                    - Manifold.cube([6, 4, 2], center=True).translate([-12, 0, 9]))
                    - (Manifold.cylinder(1, 14, 14, 64).translate([0, 0, 5]) - Manifold.cylinder(1, 9, 9, 64).translate([0, 0, 5]))
                    + Manifold.cube([2, 2, 1], center=True).translate([10.5 * 0.9396926, 10.5 * 0.3420201, 7.5])
                    + Manifold.cube([2, 2, 1], center=True).translate([10.5, 0, 7.5]))),
                ('tw_base_rib', (Manifold.cube([40, 40, 6], center=True).translate([0, 0, 3]) - Manifold.cylinder(8, 10, 10, 64).translate([0, 0, -1]))
                    + (Manifold.cylinder(2, 14, 14, 64).translate([0, 0, 8]) - Manifold.cylinder(2, 10, 10, 64).translate([0, 0, 8]))
                    - Manifold.cube([6, 4, 2], center=True).translate([12, 0, 9])
                    - Manifold.cube([6, 4, 2], center=True).translate([-12, 0, 9])
                    + Manifold.cube([4, 4, 2], center=True).translate([11 * 0.9396926, 11 * 0.3420201, 7])),
                ('retract_base', Manifold.cube([40, 40, 2], center=True).translate([0, 0, 1])
                    + Manifold.cube([2, 2, 24], center=True).translate([7, 0, 12])
                    + Manifold.cube([6, 6, 4], center=True).translate([5, 0, 22])),
                ('retract_part', Manifold.cube([6, 6, 17], center=True).translate([0, 0, 10.5])
                    + Manifold.cube([10, 6, 2], center=True).translate([0, 0, 19])),
                ('retract_wall', Manifold.cube([40, 40, 2], center=True).translate([0, 0, 1])
                    + Manifold.cube([2, 2, 24], center=True).translate([7, 0, 12])
                    + Manifold.cube([6, 6, 4], center=True).translate([5, 0, 22])
                    + Manifold.cube([2, 6, 24], center=True).translate([-6, 0, 12])),
                ('retract_frame', Manifold.cube([2, 2, 2], center=True).translate([30, 0, 1]))]:
    stl(out + '/' + name + '.stl', m)
`;
const generated = join(root, 'generated');
mkdirSync(generated, { recursive: true });
execFileSync(py, ['-c', GENERATOR, generated], { stdio: 'inherit' });

// A genuinely open surface: the one case `no-solid` exists for. A watertight
// solid claiming no-solid must be rejected (tested below).
const openStl = join(generated, 'open-surface.stl');
writeFileSync(openStl, writeBinaryStl({
  vertProperties: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]),
  triVerts: new Uint32Array([0, 1, 2]),
}));
const putVersion = (id, stlPath, datums) => {
  const dir = join(versionsDir, id);
  mkdirSync(dir, { recursive: true });
  copyFileSync(stlPath, join(dir, 'model.stl'));
  writeFileSync(join(dir, 'datums.json'), JSON.stringify(datums), 'utf8');
};
const zAxis = (name) => ({
  points: [], planes: [], cylinders: [],
  axes: [{ name, point: [0, 0, 2], dir: [0, 0, 1] }],
});
putVersion('v001', join(generated, 'base_with_bar.stl'), zAxis('孔轴'));
putVersion('v002', join(generated, 'shaft.stl'), zAxis('轴'));
putVersion('v003', join(generated, 'base_no_bar.stl'), zAxis('孔轴'));
putVersion('v004', join(generated, 'bar.stl'), zAxis('横档轴'));
putVersion('v005', join(generated, 'welded.stl'), zAxis('孔轴'));
putVersion('v106', join(generated, 'press_plate.stl'), zAxis('孔轴'));
putVersion('v107', join(generated, 'press_shaft.stl'), zAxis('轴'));
putVersion('v108', join(generated, 'tiny_shaft.stl'), zAxis('轴'));
putVersion('v109', join(generated, 'press_welded.stl'), zAxis('孔轴'));
putVersion('v110', join(generated, 'fan_base.stl'), zAxis('轴'));
putVersion('v111', join(generated, 'screw.stl'), zAxis('轴'));
putVersion('v112', join(generated, 'blade.stl'), zAxis('轴'));
putVersion('v113', join(generated, 'post.stl'), zAxis('轴'));
putVersion('v114', join(generated, 'pip_a.stl'), zAxis('轴'));
putVersion('v115', join(generated, 'pip_b.stl'), zAxis('轴'));
putVersion('v116', join(generated, 'pip_b_tight.stl'), zAxis('轴'));
putVersion('v117', join(generated, 'pip_b_fused.stl'), zAxis('轴'));
putVersion('v118', join(generated, 'tw_base.stl'), zAxis('轴'));
putVersion('v119', join(generated, 'tw_part.stl'), zAxis('轴'));
putVersion('v120', join(generated, 'tw_base_rib.stl'), zAxis('轴'));
putVersion('v121', join(generated, 'tw_base_unseat.stl'), zAxis('轴'));
putVersion('v122', join(generated, 'snap_base.stl'), zAxis('轴'));
putVersion('v123', join(generated, 'snap_part.stl'), zAxis('轴'));
putVersion('v124', join(generated, 'tw_base_lock.stl'), zAxis('轴'));
putVersion('v125', join(generated, 'ord_base.stl'), zAxis('轴'));
putVersion('v126', join(generated, 'ord_pin.stl'), zAxis('轴'));
putVersion('v127', join(generated, 'ord_lid.stl'), zAxis('轴'));
putVersion('v128', join(generated, 'retract_base.stl'), zAxis('轴'));
putVersion('v129', join(generated, 'retract_part.stl'), zAxis('轴'));
putVersion('v130', join(generated, 'retract_wall.stl'), zAxis('轴'));
putVersion('v131', join(generated, 'retract_frame.stl'), zAxis('轴'));
// A two-component datum direction: the old norm() produced NaN and the tool
// output guard rejected the whole report. The manifest schema does not inspect
// datums.json, so this is a valid way to reach the insertion boundary.
putVersion('v132', join(generated, 'shaft.stl'), {
  points: [], planes: [], cylinders: [],
  axes: [{ name: '轴', point: [0, 0, 2], dir: [0, 0] }],
});

// ── universal joint (1): real versions + real transforms ───────────────────
const UJ = join(REPO, 'examples', 'universal-joint');
const ujManifest = JSON.parse(readFileSync(join(UJ, 'assembly', 'assembly.json'), 'utf8'));
for (const child of ujManifest.root.children ?? []) {
  const dir = join(UJ, 'cad-data', 'versions', child.version);
  const target = join(versionsDir, child.version);
  mkdirSync(target, { recursive: true });
  copyFileSync(join(dir, 'model.stl'), join(target, 'model.stl'));
  copyFileSync(join(dir, 'datums.json'), join(target, 'datums.json'));
  if (child.id.startsWith('pin')) child.insertions = [{ along: '销轴', travelMm: 13 }];
}
ujManifest.root.brief = brief;
const ujPath = writeManifest('u.json', ujManifest);

// ── manifests for 2–4 ──────────────────────────────────────────────────────
const shaft = (extra = {}) => ({
  id: 'shaft', kind: 'part', version: 'v002',
  insertions: [{ along: '轴', travelMm: 13 }], ...extra,
});
const aPath = writeManifest('a.json', manifest('welded-bracket', [
  { id: 'base_with_bar', kind: 'part', version: 'v001' }, shaft(),
]));
const bPath = writeManifest('b.json', manifest('no-bracket', [
  { id: 'base_no_bar', kind: 'part', version: 'v003' }, shaft(),
]));
const cPath = writeManifest('c.json', manifest('separate-bracket', [
  { id: 'base_no_bar', kind: 'part', version: 'v003' },
  { id: 'bar', kind: 'part', version: 'v004' }, shaft(),
]));
// The v029 shape with the canopy CAST INTO THE BASE. The declared travel is the
// minimum the old rule accepted (10.5); the sweep must still find the canopy
// 18.5mm out — this is the false-free regression.
const dPath = writeManifest('d.json', manifest('welded-canopy', [
  { id: 'base', kind: 'part', version: 'v005' },
  shaft({ insertions: [{ along: '轴', travelMm: 10.5 }] }),
]));

const pressShaft = (v, extra = {}) => ({
  id: 'shaft', kind: 'part', version: v,
  insertions: [{ along: '轴', travelMm: 13, ...extra }],
});
const p1 = writeManifest('p1.json', manifest('press-undeclared', [
  { id: 'base', kind: 'part', version: 'v106' }, pressShaft('v107'),
]));
const p2 = writeManifest('p2.json', manifest('press-declared', [
  { id: 'base', kind: 'part', version: 'v106' },
  pressShaft('v107', { pressFit: { kind: 'press', bandMm: 12, maxVolumeMm3: 30 } }),
]));
const p3 = writeManifest('p3.json', manifest('press-over-cap', [
  { id: 'base', kind: 'part', version: 'v106' },
  pressShaft('v107', { pressFit: { kind: 'press', bandMm: 12, maxVolumeMm3: 5 } }),
]));
const p4 = writeManifest('p4.json', manifest('press-tiny', [
  { id: 'base', kind: 'part', version: 'v106' }, pressShaft('v108'),
]));
const p5 = writeManifest('p5.json', manifest('press-out-of-band', [
  { id: 'base', kind: 'part', version: 'v109' },
  { id: 'shaft', kind: 'part', version: 'v107',
    insertions: [{ along: '轴', travelMm: 32, pressFit: { kind: 'press', bandMm: 12, maxVolumeMm3: 30 } }] },
]));

const fan = (insertion = {}, withPost = false) => manifest('fan', [
  { id: 'base', kind: 'part', version: 'v110' },
  { id: 'blade', kind: 'part', version: 'v112', transform: { rotate: [0, 0, 90] } },
  ...(withPost ? [{ id: 'post', kind: 'part', version: 'v113' }] : []),
  { id: 'screw', kind: 'part', version: 'v111', insertions: [{ along: '轴', travelMm: 24, ...insertion }] },
], [{ id: 'J_blade', a: 'blade.轴', b: 'base.轴', type: '转动副', severity: 'hard' }]);
const o1 = writeManifest('o1.json', fan());
const o2 = writeManifest('o2.json', fan({ openedBy: [{ joint: 'J_blade', part: 'blade', angleDeg: -90 }] }));
const o3 = writeManifest('o3.json', fan({ openedBy: [{ joint: 'J_blade', part: 'blade', angleDeg: 0 }] }));
const o4 = writeManifest('o4.json', fan({ openedBy: [{ joint: 'J_blade', part: 'blade', angleDeg: -90 }] }, true));
const o5 = writeManifest('o5.json', fan({ openedBy: [{ joint: 'J_missing', part: 'blade', angleDeg: -90 }] }));

const pip = (bVersion, gapMinMm = 0.2) => manifest('pip', [
  { id: 'a', kind: 'part', version: 'v114' },
  { id: 'b', kind: 'part', version: bVersion },
], [], [{ a: 'a', b: 'b', gapMinMm }]);
const q1 = writeManifest('q1.json', pip('v115'));
const q2 = writeManifest('q2.json', pip('v116'));
const q3 = writeManifest('q3.json', pip('v117'));
const tw = (twistDeg, baseVersion = 'v118', extra = {}) => manifest('twist', [
  { id: 'base', kind: 'part', version: baseVersion },
  { id: 'cap', kind: 'part', version: 'v119', transform: { rotate: [0, 0, 42] },
    insertions: [{ along: '轴', travelMm: 30, ...(twistDeg === undefined ? {} : { twistDeg }), ...extra }] },
]);
const t1 = writeManifest('t1.json', tw(-42));
const t2 = writeManifest('t2.json', tw(42));
const t3 = writeManifest('t3.json', tw(undefined));
const t4 = writeManifest('t4.json', tw(-42, 'v120'));
const t5 = writeManifest('t5.json', tw(-42, 'v121', { snapFit: { maxVolumeMm3: 8, by: 'user' } }));
const t6 = writeManifest('t6.json', tw(-42, 'v121', { snapFit: { maxVolumeMm3: 1, by: 'user' } }));
const unseat = (extra) => manifest('unseat', [
  { id: 'base', kind: 'part', version: 'v121' },
  { id: 'cap', kind: 'part', version: 'v119', transform: { rotate: [0, 0, 42] },
    insertions: [{ along: '轴', travelMm: 30, twistDeg: -42, ...extra }] },
]);
const u1 = writeManifest('u1.json', unseat({ unseatMm: -1 }));
const u2 = writeManifest('u2.json', unseat({}));
const u3 = writeManifest('u3.json', unseat({ unseatMm: 1 }));
const o6 = writeManifest('o6.json', manifest('fan-pip', [
  { id: 'base', kind: 'part', version: 'v110' },
  { id: 'blade', kind: 'part', version: 'v112', transform: { rotate: [0, 0, 90] } },
  { id: 'screw', kind: 'part', version: 'v111', insertions: [{ along: '轴', travelMm: 24 }] },
], [{ id: 'J_blade', a: 'blade.轴', b: 'base.轴', type: '转动副', severity: 'hard' }],
   [{ a: 'blade', b: 'base', gapMinMm: 0.2 }]));

const store = { root: storeRoot };
const { checkManifestInsertions, checkManifestInsertionsDetailed, applyInsertionResults, INSERTION_SCOPE } =
  await import('../src/host/insertions.ts');
const verdicts = (rs) => rs.map((r) => `${r.part}:${r.verdict}`).join(', ');

// ── 1. the real corpus ─────────────────────────────────────────────────────
const uj = await checkManifestInsertions(store, ujPath);
check(uj.length === 4, 'four pin declarations produce four results', String(uj.length));
check(uj.every((r) => r.verdict === 'free'), 'every pin can go in from its own side', verdicts(uj));
check(uj.every((r) => r.entrySides.join() === '+'), 'the entry side is the pin head side', JSON.stringify(uj.map((r) => r.entrySides)));
check(uj.every((r) => Math.abs((r.clearedAt ?? 0) - 11.5) < 0.51), 'the pins clear 11.5mm out (not 12.5 = their own length)', JSON.stringify(uj.map((r) => r.clearedAt)));
const axisOf = (id) => uj.find((r) => r.part === id)?.axisWorld ?? [];
check(axisOf('pin_py')[1] > 0.99 && axisOf('pin_ny')[1] < -0.99, 'pin axes follow each node rotate (±Y)', JSON.stringify([axisOf('pin_py'), axisOf('pin_ny')]));
check(axisOf('pin_pz')[2] > 0.99 && axisOf('pin_nz')[2] < -0.99, 'and ±Z for the other yoke', JSON.stringify([axisOf('pin_pz'), axisOf('pin_nz')]));
check(/NECESSARY ONLY/.test(INSERTION_SCOPE) && /declared segment/.test(INSERTION_SCOPE) && /0\.5mm steps/.test(INSERTION_SCOPE), 'the scope sentence is carried, not optional');

// ── 2. welded bracket: a real block ────────────────────────────────────────
const a = await checkManifestInsertions(store, aPath);
const aShaft = a[0] ?? {};
check(aShaft.verdict === 'blocked', 'a bracket welded over the pocket blocks the shaft', aShaft.verdict);
const block = (side) => (aShaft.blocking ?? []).find((b) => b.side === side) ?? {};
check(Math.abs(block('+').atMm - 1.5) < 1e-6 && block('+').by === 'base_with_bar', '+Z is blocked 1.5mm out by the base', JSON.stringify(block('+')));
check(Math.abs(block('-').atMm - 0.5) < 1e-6, '-Z is blocked 0.5mm out by the pocket floor (both sides reported)', JSON.stringify(block('-')));

// ── 2b. welded canopy: the travel must not be able to hide a blocker ────────
const d = await checkManifestInsertions(store, dPath);
const dShaft = d[0] ?? {};
check(dShaft.verdict === 'blocked', 'a travel of 10.5 cannot hide a canopy 18.5mm out', dShaft.verdict);
check(Math.abs((dShaft.blocking ?? []).find((b) => b.side === '+')?.atMm - 18.5) < 1e-6,
  'the canopy is reported at +18.5mm even though the declaration stops at 10.5', JSON.stringify(dShaft.blocking));

// ── 3. negative control ────────────────────────────────────────────────────
const b = await checkManifestInsertions(store, bPath);
check(b[0]?.verdict === 'free' && b[0]?.entrySides.join() === '+', 'without the bracket the same shaft goes in from +Z', JSON.stringify(b[0]));

// ── 4. separate bracket: an order exists, so not a defect ──────────────────
const c = await checkManifestInsertions(store, cPath);
const cShaft = c[0] ?? {};
check(cShaft.verdict === 'blocked-until', 'a separate bracket leaves the pose blocked but an order exists', cShaft.verdict);
check(cShaft.order?.step === 1, 'the witness step is 1 (the bracket comes off first)', JSON.stringify(cShaft.order));
check((cShaft.order?.removedBefore ?? []).includes('bar'), 'and the witness names the bracket among the parts that leave first', JSON.stringify(cShaft.order?.removedBefore));
check(cShaft.order?.minimized === true && (cShaft.order?.removedBefore ?? []).join() === 'bar',
  'the witness is minimal: the base is still present, only the bracket has to leave',
  JSON.stringify(cShaft.order));

// ── 4b. seat interference: declared vs not, cap vs measurement ─────────────
const pr1 = await checkManifestInsertions(store, p1);
check(pr1[0]?.verdict === 'blocked' && /declare pressFit/.test(pr1[0]?.reason ?? ''),
  'an undeclared press fit blocks, with a declare-pressFit hint', pr1[0]?.reason ?? pr1[0]?.verdict);
const pr2 = (await checkManifestInsertions(store, p2))[0];
check(pr2?.verdict === 'free' && Math.abs((pr2?.fit?.measuredMaxVolumeMm3 ?? 0) - 25.4) < 1.5,
  'a declared press fit within its cap passes and reports the measured volume',
  JSON.stringify(pr2?.fit));
check(!pr2?.warning, 'and does not warn when it is within the cap', String(pr2?.warning));
const pr3 = (await checkManifestInsertions(store, p3))[0];
check(pr3?.verdict === 'free' && /measured/.test(pr3?.warning ?? ''),
  'exceeding the declared cap is a warning, not a block', pr3?.warning);
const pr4 = (await checkManifestInsertions(store, p4))[0];
check(pr4?.verdict === 'free' && (pr4?.warning ?? '') === '',
  'a contact-sized overlap (<=0.5mm3) passes without a declaration', JSON.stringify(pr4));
const pr5 = (await checkManifestInsertions(store, p5))[0];
check(pr5?.verdict === 'blocked' && Math.abs((pr5?.blocking ?? []).find((b) => b.side === '+')?.atMm - 18.5) < 1e-6,
  'a declared seat does not waive interference beyond the band', JSON.stringify(pr5));

// ── 4c. openedBy: a joint pose that opens the path ─────────────────────────
const fanNoPose = (await checkManifestInsertions(store, o1))[0];
check(fanNoPose?.verdict === 'blocked-until' && (fanNoPose?.order?.removedBefore ?? []).includes('blade'),
  'without a pose the screw is NOT free: the blade must come off first (blocked-until)',
  JSON.stringify(fanNoPose?.order ?? fanNoPose?.blocking));
const fanPose = (await checkManifestInsertions(store, o2))[0];
check(fanPose?.verdict === 'free' && fanPose?.openedBy?.[0]?.part === 'blade' && fanPose?.needsPose === true,
  'rotating the blade -90 (joint J_blade) opens the path, and the pose is required',
  JSON.stringify(fanPose));
const fanWrong = (await checkManifestInsertions(store, o3))[0];
check(fanWrong?.verdict !== 'free', 'the wrong angle does not open it', fanWrong?.verdict);
const fanPoseHit = (await checkManifestInsertions(store, o4))[0];
check(fanPoseHit?.verdict === 'blocked' && /pose itself interferes/.test(fanPoseHit?.reason ?? ''),
  'a pose that collides with the post is blocked, not accepted', fanPoseHit?.reason);
const fanNoJoint = (await checkManifestInsertions(store, o5))[0];
check(fanNoJoint?.verdict === 'skipped' && /not found/.test(fanNoJoint?.reason ?? ''),
  'an unknown joint is skipped, never guessed', fanNoJoint?.reason);

// ── 4d. print-in-place: one printed object, never a removal step ───────────
const { checkManifestPrintInPlace } = await import('../src/host/print-in-place.ts');
const q1r = await checkManifestPrintInPlace(store, q1);
check(q1r[0]?.verdict === 'pass' && Math.abs((q1r[0]?.gapMm ?? -1) - 0.3) < 0.05,
  'a printed pair with a gap above the process minimum passes', JSON.stringify(q1r));
const q2r = await checkManifestPrintInPlace(store, q2);
check(q2r[0]?.verdict === 'fail' && /process minimum/.test(q2r[0]?.reason ?? ''),
  'a gap below the declared minimum fails (the printer fuses it)', q2r[0]?.reason);
const q3r = await checkManifestPrintInPlace(store, q3);
check(q3r[0]?.verdict === 'fail' && /intersects/.test(q3r[0]?.reason ?? ''),
  'an intersecting pair fails as one lump', q3r[0]?.reason);
const fanPip = (await checkManifestInsertions(store, o6))[0];
check(fanPip?.verdict === 'blocked',
  'a part blocked by a printed-in-place blade is BLOCKED, not blocked-until',
  fanPip?.verdict);
{
  const bad = JSON.parse(readFileSync(o6, 'utf8'));
  bad.printInPlace = [{ a: 'ghost', b: 'blade', gapMinMm: 0 }];
  const p = join(root, 'assembly', 'bad-pip.json');
  writeManifest('bad-pip.json', bad);
  const { validateManifest: vm } = await import('../src/host/manifest.ts');
  const issues = vm(bad);
  const paths = issues.map((i) => i.path);
  check(paths.includes('/printInPlace/0/a') && paths.includes('/printInPlace/0/gapMinMm'),
    'printInPlace rejects an unknown part id and a non-positive gap', JSON.stringify(paths));
}

// ── 4e. twist-lock: rotate about the same axis, then pull ──────────────────
const tw1 = (await checkManifestInsertions(store, t1))[0];
check(tw1?.verdict === 'free' && tw1?.twist?.angleDeg === -42 && Math.abs((tw1?.clearedAt ?? 0) - 4.5) < 0.01,
  'a 42° twist aligns the lugs with the notches, then the part pulls free',
  JSON.stringify({ verdict: tw1?.verdict, twist: tw1?.twist, clearedAt: tw1?.clearedAt }));
const tw2 = (await checkManifestInsertions(store, t2))[0];
check(tw2?.verdict === 'blocked', 'twisting the WRONG way does not open the bayonet', tw2?.verdict);
const tw3 = (await checkManifestInsertions(store, t3))[0];
check(tw3?.verdict === 'blocked', 'without a twist the lugs are under the flange', tw3?.verdict);
const tw4 = (await checkManifestInsertions(store, t4))[0];
check(tw4?.verdict === 'blocked' && /twist collides/.test(tw4?.reason ?? ''),
  'a twist that sweeps through a rib is blocked (the rotation is checked, not only its end)',
  tw4?.reason);
{
  const bad = JSON.parse(readFileSync(t1, 'utf8'));
  bad.root.children[1].insertions[0].twistDeg = 0;
  const issues = (await import('../src/host/manifest.ts')).validateManifest(bad);
  check(issues.some((i) => i.path.endsWith('/twistDeg')),
    'twistDeg 0 is refused (omit the field for a straight path)', JSON.stringify(issues.map((i) => i.path)));
}

// ── 4e2. retract: move sideways first, then pull along the main axis ───────
const retract = (baseVersion, retractExtra = {}) => manifest('retract', [
  { id: 'base', kind: 'part', version: baseVersion },
  {
    id: 'part', kind: 'part', version: 'v129',
    insertions: [{
      along: '轴', travelMm: 30, retract: { axis: [-1, 0, 0], distanceMm: 4, note: 'clear the overhang', ...retractExtra },
    }],
  },
]);
const r1 = writeManifest('r1.json', retract('v128'));
const r2 = writeManifest('r2.json', manifest('retract-none', [
  { id: 'base', kind: 'part', version: 'v128' },
  { id: 'part', kind: 'part', version: 'v129', insertions: [{ along: '轴', travelMm: 30 }] },
  { id: 'frame', kind: 'part', version: 'v131' },
], [], [{ a: 'base', b: 'frame', gapMinMm: 0.2 }]));
const r3 = writeManifest('r3.json', retract('v130'));

// ── 4f. unseat: push to unload, then twist, then pull ──────────────────────
const u1r = (await checkManifestInsertions(store, u1))[0];
check(u1r?.verdict === 'free' && u1r?.unseatMm === -1 && Math.abs((u1r?.clearedAt ?? 0) - 5.5) < 0.01,
  'pushing in 1mm clears the detent, then the 42° twist aligns and the part pulls free',
  JSON.stringify({ verdict: u1r?.verdict, reason: u1r?.reason, unseat: u1r?.unseatMm, clearedAt: u1r?.clearedAt }));
const u2r = (await checkManifestInsertions(store, u2))[0];
check(u2r?.verdict === 'blocked' && /twist collides/.test(u2r?.reason ?? ''),
  'without the unseat the twist hits the detent', u2r?.reason);
const u3r = (await checkManifestInsertions(store, u3))[0];
check(u3r?.verdict === 'blocked' && /unseat.*collides/.test(u3r?.reason ?? ''),
  'pulling out first collides with the flange (the unseated pose is checked)', u3r?.reason);
{
  const bad = JSON.parse(readFileSync(u1, 'utf8'));
  bad.root.children[1].insertions[0].unseatMm = 0;
  const issues = (await import('../src/host/manifest.ts')).validateManifest(bad);
  check(issues.some((i) => i.path.endsWith('/unseatMm')),
    'unseatMm 0 is refused (omit the field for none)', JSON.stringify(issues.map((i) => i.path)));
}

// ── 4e3. retract verdicts ───────────────────────────────────────────────────
const r1r = (await checkManifestInsertions(store, r1))[0];
check(r1r?.verdict === 'free' && r1r?.retract?.distanceMm === 4,
  'a 4mm lateral retract clears the overhang, then the part pulls free',
  JSON.stringify({ verdict: r1r?.verdict, reason: r1r?.reason, retract: r1r?.retract, clearedAt: r1r?.clearedAt }));
const r2r = (await checkManifestInsertions(store, r2))[0];
check(r2r?.verdict === 'blocked' && /base/i.test(r2r?.reason ?? ''),
  'without the retract the fixed base blocks the pull', JSON.stringify(r2r));
const r3r = (await checkManifestInsertions(store, r3))[0];
check(r3r?.verdict === 'blocked' && /retract.*collides/i.test(r3r?.reason ?? ''),
  'a retract that runs into a wall is blocked (the retract pose is checked)', r3r?.reason);
{
  const bad = JSON.parse(readFileSync(r1, 'utf8'));
  bad.root.children[1].insertions[0].retract.distanceMm = 0;
  const issues = (await import('../src/host/manifest.ts')).validateManifest(bad);
  check(issues.some((i) => i.path.endsWith('/retract/distanceMm')),
    'retract distance 0 is refused', JSON.stringify(issues.map((i) => i.path)));
  const both = JSON.parse(readFileSync(r1, 'utf8'));
  both.root.children[1].insertions[0].unseatMm = 1;
  const issues2 = (await import('../src/host/manifest.ts')).validateManifest(both);
  check(issues2.some((i) => i.path.endsWith('/retract')),
    'retract and unseatMm are mutually exclusive', JSON.stringify(issues2.map((i) => i.path)));
}

// ── 4g. snapFit: a declared elastic snap during the twist ───────────────────
const t5r = (await checkManifestInsertions(store, t5))[0];
check(t5r?.verdict === 'free' && Math.abs((t5r?.snap?.measuredMaxVolumeMm3 ?? 0) - 4.0) < 0.3 && !t5r?.warning,
  'a declared 8mm3 snap tolerates the 4.0mm3 peak as it sweeps the detent',
  JSON.stringify({ verdict: t5r?.verdict, snap: t5r?.snap, warning: t5r?.warning }));
const t6r = (await checkManifestInsertions(store, t6))[0];
check(t6r?.verdict === 'free' && /transient measured/.test(t6r?.warning ?? ''),
  'exceeding the declared snap cap is a warning, not a block', t6r?.warning);
{
  const bad = JSON.parse(readFileSync(t3, 'utf8'));
  bad.root.children[1].insertions[0].snapFit = { maxVolumeMm3: 5, by: 'user' };
  const issues = (await import('../src/host/manifest.ts')).validateManifest(bad);
  check(issues.length === 0,
    'snapFit is allowed on a straight path (a straight snap)', JSON.stringify(issues.map((i) => i.path)));
}

// ── 4h. snapFit on a STRAIGHT path: transient, start/end clear ─────────────
const snapManifest = (extra = {}) => manifest('snap', [
  { id: 'base', kind: 'part', version: 'v122' },
  { id: 'pin', kind: 'part', version: 'v123', insertions: [{ along: '轴', travelMm: 30, ...extra }] },
]);
const s1 = writeManifest('s1.json', snapManifest({ snapFit: { maxVolumeMm3: 60, by: 'user' } }));
const s2 = writeManifest('s2.json', snapManifest());
const s3 = writeManifest('s3.json', snapManifest({ snapFit: { maxVolumeMm3: 5, by: 'user' } }));
const s1r = (await checkManifestInsertions(store, s1))[0];
check(s1r?.verdict === 'free' && (s1r?.snap?.measuredMaxVolumeMm3 ?? 0) > 0 && !s1r?.warning,
  'a declared straight snap tolerates the barb transient and the pin pulls free',
  JSON.stringify({ verdict: s1r?.verdict, snap: s1r?.snap, warning: s1r?.warning }));
const s2r = (await checkManifestInsertions(store, s2))[0];
check(s2r?.verdict === 'blocked', 'without a declaration the barb blocks at the first step', s2r?.verdict);
const s3r = (await checkManifestInsertions(store, s3))[0];
check(s3r?.verdict === 'free' && /transient measured/.test(s3r?.warning ?? ''),
  'a straight snap over its cap is a warning, not a block', s3r?.warning);

// ── 4i. pressFit covers the LOCKED pose of a twist (a preload) ─────────────
const lockManifest = (pressFit, snapFit = { maxVolumeMm3: 10, by: 'user' }) => manifest('lock', [
  { id: 'base', kind: 'part', version: 'v124' },
  { id: 'cap', kind: 'part', version: 'v119', transform: { rotate: [0, 0, 42] },
    insertions: [{ along: '轴', travelMm: 30, twistDeg: -42, snapFit, ...(pressFit ? { pressFit } : {}) }] },
]);
const l1 = writeManifest('l1.json', lockManifest({ kind: 'press', bandMm: 2, maxVolumeMm3: 10 }));
const l2 = writeManifest('l2.json', lockManifest(undefined));
const l3 = writeManifest('l3.json', lockManifest({ kind: 'press', bandMm: 2, maxVolumeMm3: 1 }));
const l1r = (await checkManifestInsertions(store, l1))[0];
check(l1r?.verdict === 'free' && (l1r?.fit?.measuredMaxVolumeMm3 ?? 0) > 3 && !l1r?.warning,
  'a declared pressFit covers the locked-pose preload (the boss) and the part pulls free',
  JSON.stringify({ verdict: l1r?.verdict, fit: l1r?.fit, warning: l1r?.warning }));
const l2r = (await checkManifestInsertions(store, l2))[0];
check(l2r?.verdict === 'blocked' && /final .*locked.* intersects/.test(l2r?.reason ?? ''),
  'without the declaration the locked pose still blocks (a static preload is not transient)',
  l2r?.reason);
const l3r = (await checkManifestInsertions(store, l3))[0];
check(l3r?.verdict === 'free' && /locked pose measured/.test(l3r?.warning ?? ''),
  'a locked-pose preload over its cap is a warning, not a block', l3r?.warning);

// ── 4j. the removal sequence uses DECLARED paths ───────────────────────────
const seq1 = writeManifest('seq1.json', manifest('ord', [
  { id: 'base', kind: 'part', version: 'v125' },
  { id: 'pin', kind: 'part', version: 'v126', insertions: [{ along: '轴', travelMm: 30 }] },
  { id: 'lid', kind: 'part', version: 'v127', insertions: [{ along: '轴', travelMm: 20 }] },
]));
const seq1r = await checkManifestInsertions(store, seq1);
const seqPin = seq1r.find((r) => r.part === 'pin');
const seqLid = seq1r.find((r) => r.part === 'lid');
check(seqLid?.verdict === 'free', 'the lid is free by its own declared path', seqLid?.verdict);
check(seqPin?.verdict === 'blocked-until' && seqPin?.order?.step === 1 && (seqPin?.order?.removedBefore ?? []).includes('lid'),
  'the pin becomes blocked-until because the declared sequence takes the lid out first',
  JSON.stringify({ verdict: seqPin?.verdict, order: seqPin?.order }));
check(seqPin?.clearedAt !== undefined && (seqPin?.removalDirection?.[2] ?? 0) > 0.99 && seqPin?.entrySides?.[0] === '+',
  'the blocked-until result carries the direction and distance the explosion preview needs',
  JSON.stringify({ clearedAt: seqPin?.clearedAt, removalDirection: seqPin?.removalDirection, entrySides: seqPin?.entrySides }));

// An undeclared lid cannot be sequenced away: the pin stays blocked.
const seq2 = writeManifest('seq2.json', manifest('ord2', [
  { id: 'base', kind: 'part', version: 'v125' },
  { id: 'pin', kind: 'part', version: 'v126', insertions: [{ along: '轴', travelMm: 30 }] },
  { id: 'lid', kind: 'part', version: 'v127' },
]));
const seq2r = (await checkManifestInsertions(store, seq2)).find((r) => r.part === 'pin');
check(seq2r?.verdict === 'blocked-until' && (seq2r?.order?.removedBefore ?? []).includes('lid'),
  'a geometrically free lid is still a step without a declaration (raw paths stay honoured)',
  JSON.stringify({ verdict: seq2r?.verdict, order: seq2r?.order }));

// ── 5. skipped is never a pass ─────────────────────────────────────────────
const skipManifest = (insertions, extra = {}) => writeManifest(`skip-${Math.random().toString(36).slice(2)}.json`,
  manifest('skip', [{ id: 'shaft', kind: 'part', version: 'v002', insertions, ...extra },
    { id: 'base_no_bar', kind: 'part', version: 'v003' }]));
const badDatum = await checkManifestInsertions(store, skipManifest([{ along: '不存在', travelMm: 13 }]));
check(badDatum[0]?.verdict === 'skipped' && /not found/.test(badDatum[0]?.reason ?? ''), 'an unknown datum is skipped, not passed', badDatum[0]?.reason);
const short = await checkManifestInsertions(store, skipManifest([{ along: '轴', travelMm: 3 }]));
check(short[0]?.verdict === 'skipped' && /shorter/.test(short[0]?.reason ?? ''), 'a travel shorter than the part is refused', short[0]?.reason);
const posed = await checkManifestInsertions(store, skipManifest([{ along: '轴', travelMm: 13 }], { transform: { pose: { datum: '轴', angleDeg: 45 } } }));
check(posed[0]?.verdict !== 'skipped' && posed[0]?.axisWorld?.some((v) => v !== 0),
  'a posed part is baked into world space and still gets a verdict', JSON.stringify(posed[0]));
const badPose = await checkManifestInsertions(store, skipManifest([{ along: '轴', travelMm: 13 }], { transform: { pose: { datum: '不存在', angleDeg: 45 } } }));
check(badPose[0]?.verdict === 'skipped' && /pose/.test(badPose[0]?.reason ?? ''),
  'an unplaceable pose is skipped, never guessed', badPose[0]?.reason);

// A pin clears at 11.5mm; a declaration of 10 would start inside the ear.
const shortUj = JSON.parse(JSON.stringify(ujManifest));
for (const child of shortUj.root.children ?? []) if (child.id.startsWith('pin')) child.insertions = [{ along: '销轴', travelMm: 10 }];
const shortPath = writeManifest('u-short.json', shortUj);
const shortPins = await checkManifestInsertions(store, shortPath);
check(shortPins.every((r) => r.verdict === 'skipped' && /shorter than the clear distance/.test(r.reason ?? '')),
  'a travel shorter than the clear distance is refused, not reported free', shortPins[0]?.reason);

// ── 5b. required coverage: every part has a path or a human waiver ─────────
putVersion('v130', join(generated, 'base_no_bar.stl'), { points: [], planes: [], cylinders: [], axes: [] });
putVersion('v131', openStl, { points: [], planes: [], cylinders: [], axes: [] });
const strictManifest = (name, children, extra = {}) => ({
  schemaVersion: 1, name, unit: 'mm', up: 'z', ...extra,
  root: { id: 'cov', kind: 'assembly', children },
});
const covPath = (file, children, extra = {}) =>
  writeManifest(file, strictManifest(file, children, extra));

const missingPath = covPath('cov-missing.json', [
  { id: 'base', kind: 'part', version: 'v003' },
  { id: 'shaft', kind: 'part', version: 'v002', insertions: [{ along: '轴', travelMm: 13 }] },
]);
const missingCheck = await checkManifestInsertionsDetailed(store, missingPath);
check(missingCheck.coverage.missing === 1 && missingCheck.coverage.missingParts.includes('base'),
  'a part with neither a path nor a waiver is counted as missing', JSON.stringify(missingCheck.coverage));
const missingReport = { overallStatus: 'pass', summary: {} };
applyInsertionResults(missingReport, missingCheck.results, missingCheck.coverage);
check(missingReport.overallStatus === 'fail', 'a missing path fails the check', missingReport.overallStatus);

const singlePath = covPath('cov-single.json', [
  { id: 'only', kind: 'part', version: 'v002', insertions: [{ along: '轴', travelMm: 5 }] },
]);
const singleCheck = await checkManifestInsertionsDetailed(store, singlePath);
check(singleCheck.results[0]?.verdict === 'free' && singleCheck.results[0]?.clearedAt === 0 &&
  singleCheck.coverage.parts === 1 && singleCheck.coverage.missing === 0,
  'a one-part assembly gets a real path (free, clearedAt 0), not a skipped worker call', JSON.stringify(singleCheck.results[0]));

const axisPath = covPath('cov-axis.json', [
  { id: 'only', kind: 'part', version: 'v130', insertions: [{ axis: [0, 0, 1], travelMm: 5, by: 'agent', note: 'v130 has no axis/cylinder datum' }] },
]);
const axisCheck = await checkManifestInsertionsDetailed(store, axisPath);
check(axisCheck.results[0]?.verdict === 'free' && axisCheck.results[0]?.axis?.join(',') === '0,0,1' &&
  axisCheck.results[0]?.by === 'agent',
  'a world axis is a real path for a version with no axis/cylinder datum', JSON.stringify(axisCheck.results[0]));

const waivedPath = covPath('cov-waived.json', [
  { id: 'base', kind: 'part', version: 'v131', insertionWaived: { kind: 'no-solid', by: 'user', reason: 'fixture: open surface, cannot be swept' } },
  { id: 'shaft', kind: 'part', version: 'v002', insertions: [{ along: '轴', travelMm: 13 }] },
]);
const waivedCheck = await checkManifestInsertionsDetailed(store, waivedPath);
check(waivedCheck.coverage.waived === 1 && waivedCheck.coverage.missing === 0,
  'a human-signed waiver covers a part and is counted separately', JSON.stringify(waivedCheck.coverage));
const waivedReport = { overallStatus: 'pass', summary: {} };
applyInsertionResults(waivedReport, waivedCheck.results, waivedCheck.coverage);
check(waivedReport.overallStatus === 'check', 'a waiver is a decision, not a pass', waivedReport.overallStatus);

const badWaiverPath = covPath('cov-bad-waiver.json', [
  { id: 'base', kind: 'part', version: 'v003', insertionWaived: { kind: 'no-geometry', by: 'user', reason: 'wrong precondition' } },
]);
const badWaiver = await checkManifestInsertionsDetailed(store, badWaiverPath);
check(badWaiver.coverage.missing === 1 && /HAS a version and a model\.stl/.test(badWaiver.coverage.missingDetails[0]?.reason ?? ''),
  'a no-geometry waiver on a part WITH geometry is rejected, not honoured', JSON.stringify(badWaiver.coverage.missingDetails));
const solidNoSolidPath = covPath('cov-solid-no-solid.json', [
  { id: 'base', kind: 'part', version: 'v003', insertionWaived: { kind: 'no-solid', by: 'user', reason: 'not actually open' } },
]);
const solidNoSolid = await checkManifestInsertionsDetailed(store, solidNoSolidPath);
check(solidNoSolid.coverage.missing === 1 && /watertight solid/.test(solidNoSolid.coverage.missingDetails[0]?.reason ?? ''),
  'a no-solid waiver on a watertight solid is rejected (it cannot hide a blocker)', JSON.stringify(solidNoSolid.coverage.missingDetails));

const groupCovPath = covPath('cov-group.json', [
  { id: 'base', kind: 'part', version: 'v125',
    insertions: [{ axis: [0, 0, -1], travelMm: 30, by: 'user', note: 'fixture: group test base' }] },
  { id: 'host', kind: 'part', version: 'v126', insertions: [{ along: '轴', travelMm: 30 }] },
  { id: 'member', kind: 'part', version: 'v127', attachedTo: 'host' },
]);
const groupCov = await checkManifestInsertionsDetailed(store, groupCovPath);
check(groupCov.coverage.grouped === 1 && groupCov.coverage.missing === 0 &&
  groupCov.coverage.groupedParts.includes('member') &&
  groupCov.coverage.groups.some((g) => g.host === 'host' && g.members.includes('member')),
  'a member attached to a host is covered by the host, not counted as missing', JSON.stringify(groupCov.coverage));
check(groupCov.results.length === 2 && groupCov.results.some((r) => r.part === 'host' && r.verdict === 'free') &&
  !groupCov.results.some((r) => r.part === 'member'),
  'the host path is swept with the member in its union; the member is not a separate result',
  JSON.stringify(groupCov.results));
const groupMissingPath = covPath('cov-group-missing.json', [
  { id: 'base', kind: 'part', version: 'v125',
    insertions: [{ axis: [0, 0, -1], travelMm: 30, by: 'user', note: 'fixture: group test base' }] },
  { id: 'host', kind: 'part', version: 'v126' },
  { id: 'member', kind: 'part', version: 'v127', attachedTo: 'host' },
]);
const groupMissing = await checkManifestInsertionsDetailed(store, groupMissingPath);
const groupMissingReport = { overallStatus: 'pass', summary: {} };
applyInsertionResults(groupMissingReport, groupMissing.results, groupMissing.coverage);
check(groupMissing.coverage.grouped === 1 && groupMissing.coverage.missing === 1 &&
  groupMissing.coverage.missingParts.includes('host') && groupMissingReport.overallStatus === 'fail',
  'an unpathed host fails the group even though its member is covered',
  JSON.stringify({ coverage: groupMissing.coverage, status: groupMissingReport.overallStatus }));

const unitCovPath = covPath('cov-unit.json', [
  { id: 'base', kind: 'part', version: 'v125',
    insertions: [{ axis: [0, 0, -1], travelMm: 30, by: 'user', note: 'fixture: unit test base' }] },
  {
    id: 'sub', kind: 'assembly',
    insertions: [{ axis: [0, 0, 1], travelMm: 30, by: 'user', note: 'fixture: subassembly unit' }],
    children: [
      { id: 'pin', kind: 'part', version: 'v126',
        insertions: [{ axis: [0, 0, -1], travelMm: 30, by: 'user', note: 'internal pin path' }] },
      { id: 'lid', kind: 'part', version: 'v127',
        insertions: [{ axis: [0, 0, 1], travelMm: 30, by: 'user', note: 'internal lid path' }] },
    ],
  },
]);
const unitCov = await checkManifestInsertionsDetailed(store, unitCovPath);
check(unitCov.coverage.units === 1 && unitCov.coverage.unitHosts.includes('sub') &&
  unitCov.coverage.unitParts.includes('pin') && unitCov.coverage.unitParts.includes('lid') &&
  unitCov.coverage.declared === 3 && unitCov.coverage.missing === 0,
  'unit leaves are checked at the unit level; internal paths count as declared',
  JSON.stringify(unitCov.coverage));
check(unitCov.results.length === 4 && unitCov.results.some((r) => r.part === 'sub' && r.verdict === 'free') &&
  unitCov.results.filter((r) => r.part === 'pin' || r.part === 'lid').every((r) => r.verdict === 'free'),
  'the unit has one external result and its leaves have one internal result each',
  JSON.stringify(unitCov.results));
check(unitCov.assemblyLevels?.length === 2 &&
  unitCov.assemblyLevels[0]?.id === 'cov' && !unitCov.assemblyLevels[0]?.parent &&
  unitCov.assemblyLevels[0]?.children.includes('sub') &&
  unitCov.assemblyLevels[0]?.assemblySequence?.steps.some((s) => s.part === 'sub') &&
  unitCov.assemblyLevels[1]?.id === 'sub' && unitCov.assemblyLevels[1]?.parent === 'cov' &&
  unitCov.assemblyLevels[1]?.children.join(',') === 'pin,lid' &&
  unitCov.assemblyLevels[1]?.assemblySequence?.steps.length === 2,
  'the detailed check preserves root + component levels with their own sequences',
  JSON.stringify(unitCov.assemblyLevels));
check(unitCov.results.every((r) =>
  (r.part === 'base' || r.part === 'sub' ? r.levelId === 'cov' : r.levelId === 'sub')),
  'each insertion row names the level whose direct child it installs',
  JSON.stringify(unitCov.results.map((r) => [r.part, r.levelId])));

const unitOnlyPath = covPath('cov-unit-only.json', [
  {
    id: 'sub', kind: 'assembly',
    insertions: [{ axis: [0, 0, 1], travelMm: 30, by: 'user', note: 'fixture: only unit' }],
    children: [
      { id: 'pin', kind: 'part', version: 'v126',
        insertions: [{ axis: [0, 0, -1], travelMm: 30, by: 'user', note: 'internal pin path' }] },
      { id: 'lid', kind: 'part', version: 'v127',
        insertions: [{ axis: [0, 0, 1], travelMm: 30, by: 'user', note: 'internal lid path' }] },
    ],
  },
]);
const unitOnly = await checkManifestInsertionsDetailed(store, unitOnlyPath);
const unitOnlySub = unitOnly.results.find((r) => r.part === 'sub');
check(unitOnly.results.length === 3 && unitOnlySub?.verdict === 'free' &&
  unitOnlySub.clearedAt === 0 && unitOnly.coverage.units === 1,
  'a lone subassembly unit gets a real path (free, clearedAt 0)', JSON.stringify(unitOnly.results));

const pipCovPath = covPath('cov-pip.json', [
  { id: 'a', kind: 'part', version: 'v114' },
  { id: 'b', kind: 'part', version: 'v115' },
], { printInPlace: [{ a: 'a', b: 'b', gapMinMm: 0.2 }] });
const pipCov = await checkManifestInsertionsDetailed(store, pipCovPath);
check(pipCov.coverage.waived === 2 && pipCov.coverage.missing === 0 &&
  pipCov.coverage.notAnAssemblyStep.includes('a') && pipCov.coverage.notAnAssemblyStep.includes('b'),
  'printInPlace parts are covered by the contract, not by a user waiver', JSON.stringify(pipCov.coverage));

// ── 6. the structural rules (manifest validator, no geometry) ───────────────
const { validateManifest } = await import('../src/host/manifest.ts');
const docWith = (extra) => ({
  schemaVersion: 1,
  root: {
    id: 'm', kind: 'assembly',
    children: [{ id: 'p', kind: 'part', version: 'v001', ...extra }],
  },
});
check(validateManifest(docWith({ insertions: [{ along: '轴', travelMm: 5 }] })).length === 0,
  'a well-formed insertion passes the manifest validator');
const snapNoBy = validateManifest(docWith({ insertions: [{ along: '轴', travelMm: 5, snapFit: { maxVolumeMm3: 5 } }] }));
check(snapNoBy.some((i) => i.path.endsWith('/snapFit/by')),
  'a snap cap must say who declared it (user/assumed)', JSON.stringify(snapNoBy));
const dotted = validateManifest(docWith({ insertions: [{ along: 'p.轴', travelMm: 5 }] }));
check(dotted.some((i) => i.path.endsWith('/along')), 'a cross-part address is rejected with its field path', JSON.stringify(dotted));
const zeroTravel = validateManifest(docWith({ insertions: [{ along: '轴', travelMm: 0 }] }));
check(zeroTravel.some((i) => i.path.endsWith('/travelMm')), 'travelMm 0 is rejected at the boundary');
const badFrom = validateManifest(docWith({ insertions: [{ along: '轴', travelMm: 5, from: 'side' }] }));
check(badFrom.some((i) => i.path.endsWith('/from')), 'from only accepts "+" or "-"');
const onAssembly = validateManifest({
  schemaVersion: 1,
  root: { id: 'm', kind: 'assembly', insertions: [{ along: '轴', travelMm: 5 }], children: [] },
});
check(onAssembly.some((i) => i.path.endsWith('/insertions')), 'an insertion on an assembly node is a structural error');
const emptyArray = validateManifest(docWith({ insertions: [] }));
check(emptyArray.some((i) => i.path.endsWith('/insertions') && /at least one/.test(i.expected)),
  'an empty insertions array is not a path', JSON.stringify(emptyArray));
const twoPaths = validateManifest(docWith({ insertions: [{ along: '轴', travelMm: 5 }, { along: '轴', travelMm: 9 }] }));
check(twoPaths.some((i) => i.path.endsWith('/insertions') && /one path per part/.test(i.expected)),
  'two paths on one part are a structural error (alternatives are searched, not stored)', JSON.stringify(twoPaths));
const axisPathDoc = validateManifest(docWith({ insertions: [{ axis: [0, 0, 1], travelMm: 5, note: 'no datum in this version' }] }));
check(axisPathDoc.length === 0, 'a world-axis path (with a note) is structurally valid', JSON.stringify(axisPathDoc));
const axisNoNote = validateManifest(docWith({ insertions: [{ axis: [0, 0, 1], travelMm: 5 }] }));
check(axisNoNote.some((i) => i.path.endsWith('/note')), 'a world axis must say why there is no datum', JSON.stringify(axisNoNote));
const twistNoPoint = validateManifest(docWith({ insertions: [{ axis: [0, 0, 1], travelMm: 5, twistDeg: 30, note: 'no datum' }] }));
check(twistNoPoint.some((i) => i.path.endsWith('/point')), 'a twist about a world axis needs a point', JSON.stringify(twistNoPoint));
const badBy = validateManifest(docWith({ insertions: [{ along: '轴', travelMm: 5, by: 'robot' }] }));
check(badBy.some((i) => i.path.endsWith('/by')), 'by only accepts user/agent/assumed', JSON.stringify(badBy));
const both = validateManifest(docWith({
  insertions: [{ along: '轴', travelMm: 5 }],
  insertionWaived: { kind: 'no-solid', by: 'user', reason: 'x' },
}));
check(both.some((i) => i.path.endsWith('/insertionWaived')), 'a part cannot both travel and be waived', JSON.stringify(both));
const badWaiverKind = validateManifest(docWith({ insertionWaived: { kind: 'because', by: 'user', reason: 'x' } }));
check(badWaiverKind.some((i) => i.path.endsWith('/insertionWaived/kind')), 'the waiver kind is a closed set');
const agentWaiver = validateManifest(docWith({ insertionWaived: { kind: 'no-solid', by: 'agent', reason: 'x' } }));
check(agentWaiver.some((i) => i.path.endsWith('/insertionWaived/by')), 'an agent cannot sign a waiver');
const printedWithPath = validateManifest({
  schemaVersion: 1,
  printInPlace: [{ a: 'p', b: 'q', gapMinMm: 0.2 }],
  root: {
    id: 'm', kind: 'assembly',
    children: [
      { id: 'p', kind: 'part', version: 'v001', insertions: [{ along: '轴', travelMm: 5 }] },
      { id: 'q', kind: 'part', version: 'v001' },
    ],
  },
});
check(printedWithPath.some((i) => i.path.endsWith('/printInPlace/0/a')),
  'a printed-in-place part cannot also declare a path', JSON.stringify(printedWithPath));
const groupDoc = (children) => ({
  schemaVersion: 1,
  root: { id: 'g', kind: 'assembly', children },
});
const unknownAttach = validateManifest(groupDoc([
  { id: 'a', kind: 'part', version: 'v001', attachedTo: 'nope' },
]));
check(unknownAttach.some((i) => i.path.endsWith('/attachedTo')),
  'attachedTo must name a real part', JSON.stringify(unknownAttach));
const selfAttach = validateManifest(groupDoc([
  { id: 'a', kind: 'part', version: 'v001', attachedTo: 'a' },
]));
check(selfAttach.some((i) => i.path.endsWith('/attachedTo')),
  'a part cannot attach to itself', JSON.stringify(selfAttach));
const cycleAttach = validateManifest(groupDoc([
  { id: 'a', kind: 'part', version: 'v001', attachedTo: 'b' },
  { id: 'b', kind: 'part', version: 'v002', attachedTo: 'a' },
]));
check(cycleAttach.some((i) => /cycle/.test(i.got)),
  'a group cycle is refused (there would be no root host)', JSON.stringify(cycleAttach));
const attachWithPath = validateManifest(groupDoc([
  { id: 'a', kind: 'part', version: 'v001', attachedTo: 'b', insertions: [{ along: '轴', travelMm: 5 }] },
  { id: 'b', kind: 'part', version: 'v002' },
]));
check(attachWithPath.some((i) => i.path.endsWith('/attachedTo') && /no top-level path/.test(i.expected)),
  'a group member cannot also declare a top-level path', JSON.stringify(attachWithPath));
const attachEmptyPath = validateManifest(groupDoc([
  { id: 'a', kind: 'part', version: 'v001', attachedTo: 'b', insertions: [] },
  { id: 'b', kind: 'part', version: 'v002' },
]));
check(attachEmptyPath.length === 0,
  'an empty insertions array on a group member means "no path" (not a conflict)', JSON.stringify(attachEmptyPath));
const attachOnAssembly = validateManifest({
  schemaVersion: 1,
  root: { id: 'g', kind: 'assembly', children: [
    { id: 'sub', kind: 'assembly', attachedTo: 'a', children: [] },
    { id: 'a', kind: 'part', version: 'v001' },
  ] },
});
check(attachOnAssembly.some((i) => i.path.endsWith('/attachedTo') && /part node/.test(i.expected)),
  'attachedTo is part-only', JSON.stringify(attachOnAssembly));
const unitNoPathCov = covPath('cov-unit-missing.json', [
  { id: 'sub', kind: 'assembly', children: [{ id: 'p', kind: 'part', version: 'v126' }] },
]);
const unitNoPath = await checkManifestInsertionsDetailed(store, unitNoPathCov);
check(unitNoPath.coverage.missing === 2 && unitNoPath.coverage.missingParts.includes('sub') &&
  unitNoPath.coverage.missingParts.includes('p') && unitNoPath.coverage.unitParts.includes('p'),
  'a missing unit path and a missing internal path are both coverage misses, not a parse error',
  JSON.stringify(unitNoPath.coverage));
const unitAlong = validateManifest({
  schemaVersion: 1,
  root: { id: 'r', kind: 'assembly', children: [
    { id: 'sub', kind: 'assembly', insertions: [{ along: '轴', travelMm: 5 }],
      children: [{ id: 'p', kind: 'part', version: 'v001' }] },
  ] },
});
check(unitAlong.some((i) => i.path.endsWith('/insertions[0]/along')),
  'an assembly unit has no datum; its path must use a world axis', JSON.stringify(unitAlong));
const unitNestedOk = validateManifest({
  schemaVersion: 1,
  root: { id: 'r', kind: 'assembly', children: [
    { id: 'sub', kind: 'assembly', insertions: [{ axis: [0, 0, 1], travelMm: 5, by: 'user', note: 'sub' }],
      children: [
        { id: 'inner', kind: 'assembly', insertions: [{ axis: [0, 0, 1], travelMm: 5, by: 'user', note: 'inner' }],
          children: [{ id: 'p', kind: 'part', version: 'v001',
            insertions: [{ axis: [0, 0, 1], travelMm: 5, by: 'user', note: 'p' }] }] },
      ] },
  ] },
});
check(unitNestedOk.length === 0,
  'nested assemblies and internal paths are legal; each level is checked in its own frame',
  JSON.stringify(unitNestedOk));

// ── 6. the status rules and the tool wiring ────────────────────────────────
const fake = () => ({ overallStatus: 'pass', summary: {} });
const withA = fake();
applyInsertionResults(withA, a);
check(withA.overallStatus === 'fail', 'blocked turns overallStatus fail', withA.overallStatus);
check(withA.summary.insertions?.blocked === 1, 'and the summary counts it', JSON.stringify(withA.summary.insertions));
const withC = fake();
applyInsertionResults(withC, c);
check(withC.overallStatus === 'pass', 'blocked-until does NOT fail the check', withC.overallStatus);
check(withC.summary.insertions?.blockedUntil === 1, 'it is counted separately', JSON.stringify(withC.summary.insertions));
const withSkip = fake();
applyInsertionResults(withSkip, short);
check(withSkip.overallStatus === 'check', 'skipped degrades a pass to check, never to pass', withSkip.overallStatus);
const withWarn = fake();
applyInsertionResults(withWarn, [pr3]);
check(withWarn.overallStatus === 'pass' && withWarn.summary.insertions?.warnings === 1,
  'an over-cap seat stays pass but counts one warning', JSON.stringify(withWarn.summary.insertions));

// A two-component axis used to make norm() return NaN, which JSON turned into
// `axisWorld: [null, ...]` and the tool output guard rejected the whole report.
// The path must become a skipped row with a readable reason, never a null vector.
const overflowPath = writeManifest('short-axis.json', manifest('short-axis', [
  { id: 'base', kind: 'part', version: 'v003', insertions: [{ along: '孔轴', travelMm: 20 }] },
  { id: 'rotor', kind: 'part', version: 'v132', insertions: [{ along: '轴', travelMm: 13 }] },
]));
const overflowCheck = await checkManifestInsertionsDetailed(store, overflowPath);
const overflowRow = overflowCheck.results.find((r) => r.part === 'rotor');
check(overflowRow?.verdict === 'skipped' && overflowRow.axisWorld.every(Number.isFinite) &&
  /finite|zero[- ]length|zero direction/i.test(overflowRow.reason ?? ''),
  'a short/non-finite axis is a skipped row, not a null axisWorld',
  JSON.stringify(overflowRow));
check(overflowCheck.results.every((r) => r.axisWorld.every(Number.isFinite)),
  'every insertion row keeps a finite axisWorld after the guard');

// The tool path: cad_assembly check must carry report.insertions for the manifest.
const { registerCadTools } = await import('../src/host/tools.ts');
const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined }, on: () => {},
};
registerCadTools(ctx);
const exec = { agent: { session: { header: { id: `insert-${process.pid}-${Date.now()}`, cwd: root } } } };
const call = async (name, args) => tools.get(name).execute(args, exec);
await call('init_project', { dir: root });
const toolReport = await call('check_assembly', { manifestPath: 'assembly/u.json' });
check(toolReport?.insertions?.length === 4, 'check_assembly carries report.insertions', String(toolReport?.insertions?.length));
check(toolReport.insertions.every((r) => r.verdict === 'free'), 'and the tool path agrees with the function path', verdicts(toolReport.insertions));
const covToolPath = covPath('cov-tool.json', [
  { id: 'base', kind: 'part', version: 'v003' },
  { id: 'shaft', kind: 'part', version: 'v002', insertions: [{ along: '轴', travelMm: 13 }] },
]);
const covTool = await call('check_assembly', { manifestPath: 'assembly/cov-tool.json' });
check(covTool?.overallStatus === 'fail' && covTool?.insertionCoverage?.missing === 1 &&
  covTool?.summary?.insertions?.missing === 1,
  'the tool path reports coverage and fails a missing part', JSON.stringify({ status: covTool?.overallStatus, coverage: covTool?.insertionCoverage, summary: covTool?.summary?.insertions }));
const unitTool = await call('check_assembly', { manifestPath: 'assembly/cov-unit.json' });
check(unitTool?.assemblyLevels?.length === 2 &&
  unitTool.assemblyLevels[0]?.id === 'cov' && unitTool.assemblyLevels[1]?.parent === 'cov' &&
  unitTool.insertions?.some((r) => r.part === 'pin' && r.levelId === 'sub'),
  'check_assembly carries the hierarchical levels and row level ids', JSON.stringify(unitTool?.assemblyLevels));
const pipTool = await call('check_assembly', { manifestPath: 'assembly/q1.json' });
check(pipTool?.printInPlace?.[0]?.verdict === 'pass' && pipTool?.summary?.printInPlace?.total === 1,
  'check_assembly carries report.printInPlace (and its summary)', JSON.stringify(pipTool?.printInPlace));
const toolsSource = readFileSync(join(REPO, 'dsh-cad-harness', 'src', 'host', 'tools.ts'), 'utf8');
check(/\(report\.insertions \?\? \[\]\)\.some\(\(i\) => i\.verdict === 'blocked'\)/.test(toolsSource),
  'the run judgement treats a blocked path as excluded');
check(/applyInsertionResults\(\s*report/.test(toolsSource), 'the check handler applies the results to the report');

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);

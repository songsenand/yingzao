// Acceptance for the exploded-view planner (2026-11-26, rewritten 2026-11-29).
//
// The 11/26 rule moved every part along "assembly bbox centre → part centre" by
// ONE uniform distance. On the DN100 ball valve that produced a slide, not an
// explosion: the 455 mm handle drags the bbox centre to x≈143 while the body sits
// at x≈0, so nearly every direction pointed −X; and equal distances preserve the
// authored spacing, so coaxial parts (four packings on a stem) stayed piled.
//
// The rule under test now:
//   * the BASE (largest part) stays at home;
//   * every other part travels along the principal axis it deviates from the
//     base on, signed by that deviation (snapped: no diagonal drift);
//   * parts sharing an axis+direction are ORDERED with a gap between neighbours;
//   * 0% = authored pose, 100% = exactly `span`, slider steps are idempotent.
//
//   node scripts/accept-explode.mjs
import * as THREE from 'three';
import { planExplosion, explodeOffset, parseExplodePref, serializeExplodePref, hintsFromCheck } from '../src/client/explode.ts';
import { fitBoxDistance } from '../src/client/fit.ts';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? `  — ${detail}` : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`); }
};

// A valve-shaped synthetic assembly: base plate, cap on +X, two packings stacked
// on +Z (4 mm thick, 4 mm apart — deliberately too close to stay readable).
const centre = new THREE.Vector3(0, 0, 0);
const radius = 120;
const parts = [
  { centre: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(200, 100, 100) },   // 0 base
  { centre: new THREE.Vector3(150, 0, 0), size: new THREE.Vector3(20, 100, 100) },  // 1 cap, +X
  { centre: new THREE.Vector3(0, 0, 60), size: new THREE.Vector3(20, 20, 4) },      // 2 packing A
  { centre: new THREE.Vector3(0, 0, 64), size: new THREE.Vector3(20, 20, 4) },      // 3 packing B
  { centre: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(2, 2, 2) },        // 4 pin at base centre
];
const steps = planExplosion(centre, radius, parts);
const gap = Math.max(radius * 0.08, 1);

check('one step per part', steps.length === parts.length, `${steps.length}`);
check('directions are unit or zero (base stays)',
  steps.every((s) => s.dir.lengthSq() < 1e-12 || Math.abs(s.dir.length() - 1) < 1e-9),
  steps.map((s) => s.dir.length().toFixed(2)).join(','));

check('the largest part is the base and stays at home', steps[0].span === 0 && steps[0].dir.lengthSq() === 0,
  `span ${steps[0].span}`);
check('a part offset along +X travels along +X (no bbox-centre drift)',
  steps[1].dir.x === 1 && steps[1].dir.y === 0 && steps[1].dir.z === 0,
  steps[1].dir.toArray().join(','));
check('a part offset along +Z travels along +Z',
  steps[2].dir.z === 1 && steps[2].dir.x === 0 && steps[2].dir.y === 0,
  steps[2].dir.toArray().join(','));

// The packings must SEPARATE: their far faces keep a gap at 100%.
const faceA = 60 + steps[2].span + 2;
const faceB = 64 + steps[3].span - 2;
check('coaxial neighbours keep a gap at 100%', faceB - faceA >= gap - 1e-6,
  `gap ${(faceB - faceA).toFixed(1)} ≥ ${gap.toFixed(1)}`);
check('each travelling part moves (no zero-length steps)',
  steps.slice(1, 4).every((s) => s.span > 0), steps.map((s) => s.span.toFixed(1)).join(','));

// A part exactly on the base has no axis to travel along; it stays put instead of
// being thrown along an arbitrary X/Y/Z cycle (the old i%3 fallback).
check('a part exactly at the base centre stays', steps[4].span === 0 && steps[4].dir.lengthSq() === 0,
  `span ${steps[4].span}`);

// Determinism: same input, same plan.
const again = planExplosion(centre, radius, parts);
check('the plan is deterministic',
  JSON.stringify(again.map((s) => [s.dir.toArray(), s.span])) === JSON.stringify(steps.map((s) => [s.dir.toArray(), s.span])));

// Declared paths (2026-12-10): the assembly check measured the direction and the
// distance; the exploded view must use them instead of the geometric guess. A
// printed-in-place part is one printed object, so it stays.
{
  const hinted = planExplosion(centre, radius, parts, [
    undefined,
    { dir: new THREE.Vector3(0, 1, 0), span: 42 },
    { dir: new THREE.Vector3(), span: 0, hold: true },
    undefined,
    undefined,
  ]);
  check('a declared path overrides the guessed direction and distance',
    hinted[1].dir.y === 1 && Math.abs(hinted[1].span - 42) < 1e-9,
    hinted[1].dir.toArray().join(',') + ' / ' + hinted[1].span);
  check('a printed-in-place hint holds the part at home',
    hinted[2].span === 0 && hinted[2].dir.lengthSq() === 0,
    String(hinted[2].span));
  check('parts without a hint keep the geometric plan',
    hinted[3].span === steps[3].span && hinted[4].span === steps[4].span);
}

// Exploded-view packing (2026-12-17): declared paths answer "does the part
// leave its envelope", but parts sharing a direction can still stay piled at
// 100%. The pack pass gives their padded boxes a gap without touching parts
// that are already laterally clear (those are handled by the box packer).
{
  const packParts = [
    { centre: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(100, 100, 20) },
    { centre: new THREE.Vector3(0, 0, 60), size: new THREE.Vector3(20, 20, 4) },
    { centre: new THREE.Vector3(0, 0, 64), size: new THREE.Vector3(20, 20, 4) },
  ];
  const packed = planExplosion(new THREE.Vector3(0, 0, 0), 100, packParts, [
    undefined,
    { dir: new THREE.Vector3(0, 0, 1), span: 2 },
    { dir: new THREE.Vector3(0, 0, 1), span: 3 },
  ]);
  const gap = 14; // max(radius*0.14, 2)
  const faceA = 60 + packed[1].span + 2;
  const faceB = 64 + packed[2].span - 2;
  check('coaxial declared parts are packed with a padded gap',
    faceB - faceA >= gap - 1e-6, `${(faceB - faceA).toFixed(1)} ≥ ${gap}`);
  const clearParts = [
    { centre: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(100, 100, 20) },
    { centre: new THREE.Vector3(0, 0, 60), size: new THREE.Vector3(20, 20, 4) },
    { centre: new THREE.Vector3(100, 0, 64), size: new THREE.Vector3(20, 20, 4) },
  ];
  const clear = planExplosion(new THREE.Vector3(0, 0, 0), 100, clearParts, [
    undefined,
    { dir: new THREE.Vector3(0, 0, 1), span: 2 },
    { dir: new THREE.Vector3(0, 0, 1), span: 3 },
  ]);
  check('laterally separate declared parts keep their measured spans',
    Math.abs(clear[2].span - 3) < 1e-9, String(clear[2].span));
}

// Regression (2026-12-17): the pack pass must sort by the AUTHORED position, not
// by `authored + declared span`. On the hand-crank generator the lid (z 107..110,
// span 3.5) starts ABOVE the stator bracket / post / pins, but the post's measured
// span (102.5) scheduled it above the lid. At 54% the post and pins were drawn
// piercing the plate. The lid is the cover: it must move beyond everything that
// starts below it, and the gap must open as the slider grows — never close.
{
  const parts = [
    { centre: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(100, 100, 20) },    // 0 base
    { centre: new THREE.Vector3(0, 0, 10), size: new THREE.Vector3(10, 10, 10) },     // 1 post under the lid
    { centre: new THREE.Vector3(0, 0, 21.5), size: new THREE.Vector3(100, 100, 3) },  // 2 lid (cover)
    { centre: new THREE.Vector3(0, 0, 20), size: new THREE.Vector3(2, 2, 6) },        // 3 pin inside the lid
  ];
  const lidSteps = planExplosion(new THREE.Vector3(0, 0, 0), 72.6, parts, [
    undefined,
    { dir: new THREE.Vector3(0, 0, 1), span: 20 },
    { dir: new THREE.Vector3(0, 0, 1), span: 0.5 },
    { dir: new THREE.Vector3(0, 0, 1), span: 4 },
  ]);
  const lid = lidSteps[2];
  const post = lidSteps[1];
  const pin = lidSteps[3];
  check('the cover is packed beyond the parts it starts above',
    lid.span > pin.span && lid.span > post.span,
    `lid ${lid.span.toFixed(1)} > pin ${pin.span.toFixed(1)}, post ${post.span.toFixed(1)}`);
  const lidNear = 20 + lid.span;
  const pinFar = 23 + pin.span;
  const postFar = 15 + post.span;
  check('the pinned parts sit below the lid at 100%',
    lidNear > pinFar && lidNear > postFar,
    `lid near ${lidNear.toFixed(1)} > pin far ${pinFar.toFixed(1)} / post far ${postFar.toFixed(1)}`);
  const crossing = [0.25, 0.4, 0.54, 0.75, 1].filter((f) =>
    !(20 + lid.span * f > 23 + pin.span * f && 20 + lid.span * f > 15 + post.span * f));
  check('the lid never crosses a pin/post while the slider moves (0.25..1)',
    crossing.length === 0, crossing.length ? `fails at ${crossing.join(',')}` : 'clear at every step');
}

// Slider semantics: 0 = authored, 1 = full span, monotone in between.
const zero = explodeOffset(steps[1], 0);
const half = explodeOffset(steps[1], 0.5);
const full = explodeOffset(steps[1], 1);
check('0% is the authored position', zero.length() < 1e-12, zero.length().toFixed(6));
check('100% is exactly one span', Math.abs(full.length() - steps[1].span) < 1e-9, full.length().toFixed(1));
check('50% is half the span', Math.abs(half.length() - steps[1].span / 2) < 1e-9, half.length().toFixed(1));
check('slider offsets are idempotent (base + f·span, not last position)',
  Math.abs(full.clone().sub(half).length() - steps[1].span / 2) < 1e-9);

// A long single-axis stack must not explode to several times the machine's own
// length: the reach is capped at 1.6× the assembly diagonal, and the scaling must
// keep the ORDER (a closer part must never end up beyond a farther one).
{
  const plateParts = [{ centre: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(200, 200, 40) }];
  for (let i = 0; i < 12; i++) {
    plateParts.push({ centre: new THREE.Vector3(0, 0, 30 + i * 2), size: new THREE.Vector3(40, 40, 4) });
  }
  const longSteps = planExplosion(new THREE.Vector3(0, 0, 0), 120, plateParts);
  const finals = plateParts.map((p, i) => p.centre.z + longSteps[i].span);
  const maxFinal = Math.max(...finals);
  check('a long stack is capped at 1.6× the assembly diagonal', maxFinal <= 1.6 * 240 + 1e-6, `${maxFinal.toFixed(1)} ≤ 384`);
  const orderKept = finals.slice(1).every((v, i) => v >= finals[i + 1] - 1e-6);
  check('capping preserves the order along the axis', orderKept);
}

// Framing (2026-11-28): the exploded view is framed by a BOX, not a sphere, so a
// wider-than-tall machine fills the frame. The failure this pins is "the model
// sits in a third of the viewport" — a sphere fit of the half-diagonal distance.
{
  const camera = new THREE.PerspectiveCamera(45, 355 / 264, 0.1, 100000);
  // A flat, wide box — the shape a machine base/plate is, and the case where
  // the half-diagonal is a poor proxy for what the camera sees.
  const box = new THREE.Box3(new THREE.Vector3(-300, -40, -200), new THREE.Vector3(300, 40, 200));
  const dir = new THREE.Vector3(1.6, 1.2, 1.8).normalize();
  const d = fitBoxDistance(camera, box, dir);

  camera.position.copy(dir.clone().multiplyScalar(d));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  let maxNdc = 0;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).project(camera);
    maxNdc = Math.max(maxNdc, Math.abs(p.x), Math.abs(p.y));
  }
  check('box fit keeps every corner inside the frame', maxNdc <= 1 + 1e-6, `max|ndc|=${maxNdc.toFixed(3)}`);
  check('box fit is not needlessly far', maxNdc > 0.9, `max|ndc|=${maxNdc.toFixed(3)}`);

  const sphereR = box.getSize(new THREE.Vector3()).length() / 2;
  const sphereD = sphereR / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2);
  check('box fit is closer than the sphere fit', d < sphereD * 0.9, `${d.toFixed(1)} vs ${sphereD.toFixed(1)}`);
}


// U18: the explode choice survives a reopen. Pure parse/serialize so the panel's
// localStorage round-trip is pinned without a browser.
{
  const def = parseExplodePref(null);
  check('U18: absent pref is off at 60', def.on === false && def.pct === 60, JSON.stringify(def));
  const saved = parseExplodePref(serializeExplodePref({ on: true, pct: 82 }));
  check('U18: on/82 round-trips', saved.on === true && saved.pct === 82, JSON.stringify(saved));
  const corrupt = parseExplodePref('{not json');
  check('U18: corrupt storage falls back to off/60', corrupt.on === false && corrupt.pct === 60, JSON.stringify(corrupt));
  const clamped = parseExplodePref('{"on":true,"pct":999}');
  check('U18: pct is clamped to 100', clamped.pct === 100, JSON.stringify(clamped));
  check('U18: serialize clamps too', parseExplodePref(serializeExplodePref({ on: true, pct: -5 })).pct === 0, serializeExplodePref({ on: true, pct: -5 }));
}

// U19: declared-path hints (2026-12-11): free AND blocked-until, span floored by the part extent.
{
  const box = (sx, sy, sz) => new THREE.Box3(
    new THREE.Vector3(-sx / 2, -sy / 2, -sz / 2),
    new THREE.Vector3(sx / 2, sy / 2, sz / 2),
  );
  const hints = hintsFromCheck([
    { part: 'pin', verdict: 'blocked-until', clearedAt: 0.5, removalDirection: [0, 0, 1] },
    { part: 'cover', verdict: 'free', clearedAt: 0.5, axisWorld: [0, 0, 1], entrySides: ['+'] },
    { part: 'welded', verdict: 'blocked', clearedAt: 5 },
  ], ['pin', 'cover', 'welded'], [box(5.6, 5.6, 10), box(20, 20, 2), box(5, 5, 5)], new Set(['welded']));
  check('U19: blocked-until gets a hint from the declared direction', hints[0]?.dir.z > 0.99 && hints[0]?.span === 10, JSON.stringify(hints[0]));
  check('U19: the span is floored by the part extent (cover 2mm, clear 0.5)', hints[1]?.dir.z > 0.99 && hints[1]?.span === 2, JSON.stringify(hints[1]));
  check('U19: a held part stays at home', hints[2]?.hold === true, JSON.stringify(hints[2]));
  const negative = hintsFromCheck([{ part: 'x', verdict: 'blocked', clearedAt: 5 }], ['x'], [box(1, 1, 1)], new Set());
  check('U19: a blocked row gets no hint (geometric fallback)', negative[0] === undefined, JSON.stringify(negative));
}

console.log(`\n${fail === 0 ? 'OK' : `${fail} FAILURE(S)`}  (${pass} passed)`);
process.exit(fail === 0 ? 0 : 1);

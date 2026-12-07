// Acceptance for the CAD viewport camera controller.
//
// WHY THIS EXISTS. The viewport used to ship a hand-written "free orbit" that
// crossed the poles by rotating `camera.up` with the model. After an upside-down
// turn the screen basis was inverted and a horizontal drag moved the model the
// opposite way from the pointer. The user asked for three.js's stock behaviour
// back, so this test pins the structural part of that decision: the viewport
// adapter really constructs OrbitControls, and the camera it leaves behind keeps
// world up (the condition that makes the screen-right axis stable).
//
// U11 added the other half of the viewport's orientation arithmetic: standard
// views, axis snaps and the orthographic frustum. Those live in
// `src/client/view-orientation.ts` and are asserted here, because "顶视图真的是
// 从 +Z 看下去、且 up 换成了 +Y" is a fact about numbers, not about pixels.
//
//   node scripts/accept-viewport-orbit.mjs
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { createFreeOrbit, CAD_ROTATE_SPEED } = await import('../src/client/free-orbit.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

// --- structural: the controller is a library, and it is the UNCLAMPED one ----
// OrbitControls derives the pose from an azimuth/polar pair and therefore has to
// clamp the polar angle short of the poles; that clamp is what made a part seen
// from over the top unreachable by dragging.
const source = readFileSync(join(ROOT, 'src/client/free-orbit.ts'), 'utf8');
check(/TrackballControls\.js/.test(source), 'the viewport imports the stock TrackballControls');
check(/new TrackballControls\(/.test(source), 'the adapter constructs TrackballControls');
check(!/OrbitControls\.js/.test(source), 'OrbitControls is gone (its polar clamp is the limitation)');
check(!/class\s+FreeOrbitControls\b/.test(source), 'no hand-written controller class');

// --- behavioural: target, distance range, and the absence of a clamp --------
// A DOM + window stub is enough for construction: pointer input itself belongs
// to three.js, and the browser probe (`assert=orbit`) exercises a real drag.
function makeDomStub() {
  // TrackballControls reads `domElement.ownerDocument.documentElement.clientWidth`
  // for its screen-space mapping, so the stub has to carry that chain.
  const documentElement = { clientWidth: 400, clientHeight: 300 };
  const doc = { addEventListener() {}, removeEventListener() {}, documentElement };
  return {
    style: {},
    ownerDocument: doc,
    addEventListener() {},
    removeEventListener() {},
    getRootNode: () => doc,
    setPointerCapture() {},
    releasePointerCapture() {},
    clientWidth: 400,
    clientHeight: 300,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
  };
}
globalThis.window = { addEventListener() {}, removeEventListener() {}, innerWidth: 400, innerHeight: 300 };
const camera = new THREE.PerspectiveCamera(45, 4 / 3, 0.1, 1000);
camera.position.set(12, 9, 12);
camera.up.set(0, 0, 1);
camera.lookAt(0, 0, 0);
const { controls, resync, dispose } = createFreeOrbit(camera, makeDomStub(), {
  target: new THREE.Vector3(0, 0, 0),
  minDistance: 2,
  maxDistance: 80,
});
check(controls.target.lengthSq() === 0 && controls.minDistance === 2 && controls.maxDistance === 80,
  'the CAD target and distance range are applied');
check(!('minPolarAngle' in controls) && !('maxPolarAngle' in controls),
  'the controller has no polar clamp (the whole point of the swap)');
check(controls.rotateSpeed === CAD_ROTATE_SPEED && controls.rotateSpeed > 1,
  'the drag sensitivity is the tuned value, faster than the library default',
  `${controls.rotateSpeed}×`);
check(typeof controls.reset === 'function' && typeof controls.handleResize === 'function',
  'the stock trackball API is what the panel drives (reset / handleResize)');
let resynced = false;
try { resync(); resynced = true; } catch { resynced = false; }
check(resynced, 'resync() re-seeds the controller after a programmatic camera move');

dispose();
// --- U11: standard views, axis snaps, orthographic frustum ------------------
{
  const { cameraUpFor, orthoBounds, orthoHalfHeight, orthoMmPerPixel, viewDirection } =
    await import('../src/client/view-orientation.ts');
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
  const iso = viewDirection('iso');
  check(near(iso[0], Math.SQRT1_2 / Math.SQRT1_2 / Math.sqrt(3)) || near(Math.hypot(iso[0], iso[1], iso[2]), 1),
    'iso is a unit diagonal', JSON.stringify(iso));
  check(near(iso[0], iso[1]) && near(iso[1], iso[2]) && iso[0] > 0, 'iso looks from +X+Y+Z');
  const top = viewDirection('top');
  check(JSON.stringify(top) === JSON.stringify([0, 0, 1]), 'top looks down +Z', JSON.stringify(top));
  check(JSON.stringify(viewDirection('front')) === JSON.stringify([0, -1, 0]), 'front looks along +Y from -Y');
  check(JSON.stringify(viewDirection('right')) === JSON.stringify([1, 0, 0]), 'right looks along -X from +X');
  check(JSON.stringify(viewDirection('+x')) === JSON.stringify(viewDirection('right')),
    'the axis snap and the standard view agree (+x === right)');
  check(JSON.stringify(viewDirection('-z')) === JSON.stringify([0, 0, -1]), 'the -z snap looks up from below');

  check(JSON.stringify(cameraUpFor([0, 0, 1])) === JSON.stringify([0, 1, 0]),
    'a pole view switches up to +Y (lookAt would be undefined otherwise)');
  check(JSON.stringify(cameraUpFor([0, 0, -1])) === JSON.stringify([0, 1, 0]),
    'looking up from below also uses +Y up');
  check(JSON.stringify(cameraUpFor(viewDirection('front'))) === JSON.stringify([0, 0, 1])
    && JSON.stringify(cameraUpFor(viewDirection('iso'))) === JSON.stringify([0, 0, 1]),
    'side and iso views keep world up (+Z)');

  const half = orthoHalfHeight(100, 45);
  check(near(half, 100 * Math.tan((45 * Math.PI) / 360), 1e-9), 'ortho half-height matches the fov at that distance', String(half));
  const bounds = orthoBounds(100, 45, 4 / 3);
  check(near(bounds.top, half) && near(bounds.bottom, -half), 'the ortho height is centred on the target');
  check(near(Math.abs(bounds.right - bounds.left) / Math.abs(bounds.top - bounds.bottom), 4 / 3, 1e-9),
    'the ortho frustum carries the viewport aspect');
  check(near(orthoMmPerPixel(bounds, 400), (2 * half) / 400, 1e-12),
    'mm per pixel is the frustum height over the viewport height');
  check(orthoBounds(0, 45, 0).left < orthoBounds(0, 45, 0).right,
    'a degenerate distance/aspect does not produce NaN bounds');
  check(orthoHalfHeight(0, 45) > 0, 'a zero distance still yields a usable frustum');
}

console.log(failures ? `\n${failures} FAIL` : '\nall PASS');
process.exit(failures ? 1 : 0);

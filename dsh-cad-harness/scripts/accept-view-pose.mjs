#!/usr/bin/env node
// Viewpose acceptance: the caption/host camera contract and the OpenSCAD mapping.
//
// Why this file exists: a sidebar screenshot must be reproducible by the agent.
// The pose is a world Z-up camera basis (eye/target/up), not an OpenSCAD Euler
// preset; the host maps it into the top camera with a model transform (roll
// included) and compensates OpenSCAD's fixed 22.5° fov by scaling view X/Y.
// These assertions pin exactly that math and its rendering results:
//   1. the pose round-trips through the caption JSON unchanged;
//   2. the model matrix maps eye to (0,0,d) and target to the origin, keeps
//      depth, and carries roll (up=[1,0,0] turns a +X arm into screen "up");
//   3. a rendered plus-shaped part has width > height at top/up=+Y, height >
//      width after a 90° roll, shrinks with a wider fov, and ortho matches
//      perspective at the target depth;
//   4. a free-plane cut equals the legacy axis cut for the same plane, and
//      `keep:negative` keeps the other half;
//   5. the copy-view call carries the same pose and plane as tool arguments.
//
//   node scripts/accept-view-pose.mjs

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import {
  SCAD_FOV_DEG, cameraBasis, compactViewPose, renderAssemblyCall, renderViewCall, scadModelMatrix,
  viewPoseOf,
} from '../src/shared/view-pose.ts';
import { renderStlFramePng, resolveSectionCut } from '../src/host/inspect.ts';
import * as THREE from 'three';
import { captureAxisSectionPlane, captureViewPose } from '../src/client/view-pose-capture.ts';

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

const approx = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

console.log('--- pose round-trip and camera basis ---');
const top = viewPoseOf([0, 0, 100], [0, 0, 0], [0, 1, 0], { aspect: 4 / 3 });
const compact = compactViewPose(top);
check(compact === '{"frame":"world-z-up","unit":"mm","eye":[0,0,100],"target":[0,0,0],"up":[0,1,0],"fovDeg":45,"projection":"persp","aspect":1.333}',
  'compact pose is stable and carries frame/unit/fov/projection/aspect', compact);
const parsed = JSON.parse(compact);
check(parsed.eye[2] === 100 && parsed.up[1] === 1, 'the caption JSON is directly parseable');
const basis = cameraBasis(top);
check(approx(basis.right[0], 1) && approx(basis.up[1], 1) && approx(basis.dir[2], 1),
  'top camera: right=+X, up=+Y, dir=+Z');
const rolled = viewPoseOf([0, 0, 100], [0, 0, 0], [1, 0, 0]);
const rolledBasis = cameraBasis(rolled);
check(approx(rolledBasis.up[0], 1) && approx(rolledBasis.right[1], -1),
  'up=[1,0,0] rolls the camera 90° (screen up=+X)');
let refused = false;
try { viewPoseOf([0, 0, 100], [0, 0, 0], [0, 0, 1]); } catch { refused = true; }
check(refused, 'up parallel to the view direction is refused (no degenerate lookAt)');
// viewPoseOf always emits the right frame; the explicit refusal is in viewPoseFrom.
const { viewPoseFrom } = await import('../src/shared/view-pose.ts');
let wrongFrame = false;
try { viewPoseFrom({ frame: 'y-up', eye: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0] }); } catch { wrongFrame = true; }
check(wrongFrame, 'a pose with a different frame is refused, not reinterpreted');

console.log('--- OpenSCAD mapping (top camera + model matrix) ---');
const M = scadModelMatrix(top);
const apply = (m, p) => [0, 1, 2].map((r) => m[r][0] * p[0] + m[r][1] * p[1] + m[r][2] * p[2] + m[r][3]);
const mappedTarget = apply(M, [0, 0, 0]);
const mappedEye = apply(M, [0, 0, 100]);
check(approx(mappedTarget[0], 0) && approx(mappedTarget[1], 0) && approx(mappedTarget[2], 0), 'target maps to the origin');
check(approx(mappedEye[0], 0) && approx(mappedEye[1], 0) && approx(mappedEye[2], 100),
  'eye maps to (0,0,distance): the canonical top camera sees the right depth');
const mappedRight = apply(M, [10, 0, 0]);
const mappedUp = apply(M, [0, 10, 0]);
check(mappedRight[0] > 0 && approx(mappedRight[1], 0) && mappedRight[2] === 0,
  '+X stays screen-right; depth is untouched');
check(mappedUp[1] > 0 && approx(mappedUp[0], 0), '+Y stays screen-up');
const k = Math.tan((SCAD_FOV_DEG * Math.PI) / 360) / Math.tan((45 * Math.PI) / 360);
check(approx(mappedRight[0] / 10, k, 1e-6), 'the fixed-fov compensation scales view X/Y by tan(22.5/2)/tan(45/2)', String(k));
const rollM = scadModelMatrix(rolled);
const rollUp = apply(rollM, [10, 0, 0]);
check(rollUp[1] > 0, 'after a 90° roll, world +X becomes screen-up (roll carried)');

console.log('--- the panel capture reads the camera, not the seed up ---');
{
  const camera = new THREE.PerspectiveCamera(45, 4 / 3, 0.1, 5000);
  camera.position.set(0, -100, 0);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const fakeCanvas = { width: 600, height: 450 };
  const captured = captureViewPose({ camera, controls: { target: new THREE.Vector3() } }, fakeCanvas);
  check(approx(captured.eye[1], -100) && approx(captured.target[1], 0) && approx(captured.up[2], 1, 1e-9),
    'capture reads eye/target/up from the live camera matrix', compactViewPose(captured));
  check(approx(captured.aspect, 4 / 3, 1e-9) && captured.projection === 'persp',
    'capture reads aspect and projection');
  camera.up.set(1, 0, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const rolledCapture = captureViewPose({ camera, controls: { target: new THREE.Vector3() } }, fakeCanvas);
  check(approx(rolledCapture.up[0], 1, 1e-6), 'a rolled camera keeps its true up', compactViewPose(rolledCapture));

  const box = new THREE.Box3(new THREE.Vector3(-10, -10, -10), new THREE.Vector3(10, 10, 10));
  const flipped = captureAxisSectionPlane(box, 'x', 0.5, true);
  check(approx(flipped.normal[0], -1) && flipped.keep === 'positive' && approx(flipped.pointMm[0], 0),
    'a flipped replay cut keeps the negative side via a negated normal', JSON.stringify(flipped));
  const shifted = captureAxisSectionPlane(box, 'z', 0.25, false);
  check(approx(shifted.pointMm[2], -5), 'the replay cut reports the real world coordinate', shifted.pointMm.join(','));
}

console.log('--- rendered orientation / projection ---');
function boxTris(dx, dy, dz, cx = 0, cy = 0, cz = 0) {
  const hx = dx / 2, hy = dy / 2, hz = dz / 2;
  const v = [[-hx + cx, -hy + cy, -hz + cz], [hx + cx, -hy + cy, -hz + cz], [hx + cx, hy + cy, -hz + cz], [-hx + cx, hy + cy, -hz + cz],
    [-hx + cx, -hy + cy, hz + cz], [hx + cx, -hy + cy, hz + cz], [hx + cx, hy + cy, hz + cz], [-hx + cx, hy + cy, hz + cz]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
    [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return f.map(([i, j, k2]) => [v[i], v[j], v[k2]]);
}
const tri = [...boxTris(8, 8, 2), ...boxTris(26, 3, 2, 18, 0, 0), ...boxTris(3, 15, 2, 0, 12, 0)];
const stl = Buffer.alloc(84 + tri.length * 50);
stl.write('view pose fixture', 0);
stl.writeUInt32LE(tri.length, 80);
let off = 84;
for (const [a, b, c] of tri) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const len = Math.hypot(...n) || 1;
  for (const p of [n.map((x) => x / len), a, b, c]) for (const x of p) { stl.writeFloatLE(x, off); off += 4; }
  off += 2;
}
const dir = await mkdtemp(join(tmpdir(), 'cad-view-pose-'));
const stlPath = join(dir, 'arm.stl');
await writeFile(stlPath, stl);

function decodePng(buf) {
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const colorType = buf[25];
  const bpp = colorType === 6 ? 4 : 3;
  let idx = 8;
  const idat = [];
  while (idx < buf.length) {
    const len = buf.readUInt32BE(idx);
    const type = buf.toString('ascii', idx + 4, idx + 8);
    if (type === 'IDAT') idat.push(buf.subarray(idx + 8, idx + 8 + len));
    idx += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  let prev = Buffer.alloc(stride);
  const rows = [];
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = 0;
      if (filter === 1) v = a;
      else if (filter === 2) v = b;
      else if (filter === 3) v = Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i] + v) & 0xff;
    }
    rows.push(line);
    prev = line;
  }
  return { w, h, rows, bpp };
}
function bbox(png) {
  const img = decodePng(png);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let y = 0; y < img.h; y++) {
    const row = img.rows[y];
    for (let x = 0; x < img.w; x++) {
      const i = x * img.bpp;
      if (row[i] < 240 || row[i + 1] < 240 || row[i + 2] < 240) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
  }
  return { ...img, width: maxX - minX + 1, height: maxY - minY + 1, minX, maxX, minY, maxY };
}

const topFrame = await renderStlFramePng(stlPath, { pose: top, imgSize: 400 }, 'pose_top');
const topImg = bbox(topFrame.png);
check(topImg.width > topImg.height, 'top pose renders the +X arm as the long horizontal one', `${topImg.width}×${topImg.height}`);
const rollFrame = await renderStlFramePng(stlPath, { pose: rolled, imgSize: 400 }, 'pose_roll');
const rollImg = bbox(rollFrame.png);
check(rollImg.height > rollImg.width, 'rolled pose turns the same arm vertical', `${rollImg.width}×${rollImg.height}`);

// Capture→render: the pose the panel would actually emit, read from a real
// THREE camera, reproduces the orientation of that camera in the host render.
{
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
  camera.position.set(0, 0, 100);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  const captured = captureViewPose({ camera, controls: { target: new THREE.Vector3() } }, { width: 400, height: 400 });
  const shot = await renderStlFramePng(stlPath, { pose: captured, imgSize: 400 }, 'captured_top');
  const shotImg = bbox(shot.png);
  check(shotImg.width > shotImg.height, 'a pose captured from the panel camera renders the same orientation', `${shotImg.width}×${shotImg.height}`);
}

const wide = viewPoseOf([0, 0, 100], [0, 0, 0], [0, 1, 0], { fovDeg: 90 });
const wideFrame = await renderStlFramePng(stlPath, { pose: wide, imgSize: 400 }, 'pose_wide');
const wideImg = bbox(wideFrame.png);
const ratio = wideImg.width / topImg.width;
check(ratio > 0.35 && ratio < 0.5, 'a 90° fov shrinks the part by ~tan22.5°/tan45° (fixed-fov compensation works)', String(ratio));

const ortho = viewPoseOf([0, 0, 100], [0, 0, 0], [0, 1, 0], { projection: 'ortho' });
const orthoFrame = await renderStlFramePng(stlPath, { pose: ortho, imgSize: 400 }, 'pose_ortho');
const orthoImg = bbox(orthoFrame.png);
check(Math.abs(orthoImg.width - topImg.width) <= 3,
  'ortho and perspective agree at the target depth (same vertical extent)', `${orthoImg.width} vs ${topImg.width}`);

const aspectPose = viewPoseOf([0, 0, 100], [0, 0, 0], [0, 1, 0], { aspect: 1.5 });
const aspectFrame = await renderStlFramePng(stlPath, { pose: aspectPose, imgSize: 300 }, 'pose_aspect');
const aspectImg = decodePng(aspectFrame.png);
check(aspectImg.w === 450 && aspectImg.h === 300, 'pose.aspect sets the output width (300×1.5 × 300)', `${aspectImg.w}×${aspectImg.h}`);

console.log('--- free-plane section equals the axis cut ---');
const axisFrame = await renderStlFramePng(stlPath, {
  view: 'top',
  section: { axis: 'x', atMm: 0 },
}, 'axis_cut');
const planeFrame = await renderStlFramePng(stlPath, {
  view: 'top',
  section: { plane: { normal: [1, 0, 0], pointMm: [0, 0, 0], keep: 'positive' } },
}, 'plane_cut');
check(Buffer.compare(Buffer.from(axisFrame.png), Buffer.from(planeFrame.png)) === 0,
  'a plane cut whose keep side is positive is pixel-identical to the axis cut');
const negFrame = await renderStlFramePng(stlPath, {
  view: 'top',
  section: { plane: { normal: [1, 0, 0], pointMm: [0, 0, 0], keep: 'negative' } },
}, 'plane_neg');
const posImg = bbox(planeFrame.png);
const negImg = bbox(negFrame.png);
check(negImg.width < posImg.width * 0.6,
  'keep:negative keeps the other half (the +X arm is gone)', `${negImg.width} vs ${posImg.width}`);
const resolved = resolveSectionCut({ min: [-20, -20, -5], max: [40, 40, 5] }, { axis: 'y', atMm: 10 });
check(resolved.axis?.axis === 'y' && resolved.plane.normal[1] === 1 && resolved.plane.keep === 'positive',
  'an axis cut resolves to a +axis plane keeping its positive side');

console.log('--- copy-view call is directly callable ---');
const call = renderViewCall('v069', top, { normal: [0, 0, 1], pointMm: [0, 0, 5], keep: 'negative' });
check(call.startsWith('cad_see({ action: "render", args: {') && call.endsWith(' })'),
  'the copied text is a cad_see render call');
check(call.includes('"versionId":"v069"') && call.includes('"pose":') && call.includes('"section":{"plane":'),
  'it carries versionId, pose and the section plane');
check(call.includes('"eye":[0,0,100]') && call.includes('"normal":[0,0,1]'), 'the values are the captured ones');
const assemblyCall = renderAssemblyCall(top, {
  hiddenParts: ['n_tower'], isolated: 'n_base', explodePct: 60,
  section: { normal: [0, 1, 0], pointMm: [0, 0, 0], keep: 'positive' },
});
check(assemblyCall.startsWith('cad_see({ action: "assembly", args: {')
  && assemblyCall.includes('"hiddenParts":["n_tower"]')
  && assemblyCall.includes('"isolated":"n_base"')
  && assemblyCall.includes('"explodePct":60')
  && assemblyCall.includes('"plane":{'),
  'the whole-machine copy call carries pose and visibility/explode/section state');
const runCall = renderAssemblyCall(top, { runId: 'r012', hiddenParts: ['tower'], explodePct: 60 });
check(runCall.includes('"runId":"r012"') && runCall.includes('"hiddenParts":["tower"]'),
  'the static-run copy call names the run instead of a manifest');

console.log(`\naccept-view-pose: ${passed} passed, ${failed} failed`);
await rm(dir, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);

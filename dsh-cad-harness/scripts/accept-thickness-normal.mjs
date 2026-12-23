// Truth acceptance for the normal-based wall-thickness measurement.
//
// The old view-ray thickness read a slanted section (true wall / cosθ), so an
// oblique view inflated the result. The new helper must return the real slab
// thickness from any viewing angle, and null (not a made-up number) when the
// inward normal never meets an opposite face.
import * as THREE from 'three';
import { measureNormalThickness } from '../src/client/thickness.ts';

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` (${detail})` : ''}`); }
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? ` (${detail})` : ''}`); }
};
const mm = (n) => `${n.toFixed(3)} mm`;

function rotatedSlab(thickness) {
  const geometry = new THREE.BoxGeometry(20, 10, thickness);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  // Arbitrary world rotation + translation: the normal must be transformed by
  // the object's normal matrix, not used as a local-space vector.
  mesh.rotation.set(0.32, -0.41, 0.17);
  mesh.position.set(12, -5, 7);
  mesh.updateMatrixWorld(true);
  return mesh;
}

function topFaceHit(mesh, thickness, tangent) {
  const localPoint = new THREE.Vector3(0, 0, thickness / 2);
  const p = localPoint.clone().applyMatrix4(mesh.matrixWorld);
  const localNormal = new THREE.Vector3(0, 0, 1);
  const n = localNormal.clone().applyQuaternion(mesh.quaternion).normalize();
  const u = tangent.clone().projectOnPlane(n).normalize();
  // 8 mm off the face along the outward normal + 4 mm sideways: an oblique
  // view (cosθ ≈ 0.894) whose view-ray path is ~12% longer than the true wall.
  const origin = p.clone().addScaledVector(n, 8).addScaledVector(u, 4);
  const dir = p.clone().sub(origin).normalize();
  const raycaster = new THREE.Raycaster(origin, dir);
  const hits = raycaster.intersectObject(mesh, false);
  return { raycaster, hits, n, p };
}

// 1. Known 2 mm slab, oblique views from two sides.
for (const [label, tangent] of [['view A', new THREE.Vector3(1, 0, 0)], ['view B', new THREE.Vector3(0, 1, 0)]]) {
  const mesh = rotatedSlab(2);
  const { raycaster, hits, n } = topFaceHit(mesh, 2, tangent);
  const hit = hits[0];
  const face = hit?.face;
  const hitTopFace = Boolean(face && Math.abs(face.normal.z) > 0.99);
  check(`${label}: ray hits the large +z face`, hitTopFace,
    face ? `local normal (${face.normal.toArray().map((v) => v.toFixed(2)).join(', ')})` : 'no hit');
  if (!hit) continue;
  const result = measureNormalThickness(mesh, hit, raycaster.ray.direction);
  check(`${label}: normal thickness equals the 2.000 mm slab`, Boolean(result) && Math.abs(result.dist - 2) <= 0.01,
    result ? mm(result.dist) : 'null');
  const viewGap = hits[1] ? hits[1].distance - hits[0].distance : NaN;
  check(`${label}: the old view-ray path was longer (test is discriminating)`,
    Number.isFinite(viewGap) && viewGap > 2.12,
    Number.isFinite(viewGap) ? `view gap ${mm(viewGap)} vs normal ${result ? mm(result.dist) : '?'}` : 'no second hit');
  if (result) {
    const nd = result.normal[0] * raycaster.ray.direction.x + result.normal[1] * raycaster.ray.direction.y + result.normal[2] * raycaster.ray.direction.z;
    check(`${label}: measured normal points outward (toward the viewer)`, nd < -0.5, `n·view = ${nd.toFixed(3)}`);
    const expectedA = hit.point;
    const a = new THREE.Vector3(...result.a);
    check(`${label}: a is the clicked surface point`, a.distanceTo(expectedA) < 1e-6);
    const b = new THREE.Vector3(...result.b);
    check(`${label}: b lies along the normal (a→b parallel to -n)`,
      Math.abs(b.clone().sub(a).normalize().dot(new THREE.Vector3(...result.normal)) + 1) < 1e-6);
  }
}

// 2. Translation / rotation independent orientation check: the world normal
//    matches the local +z rotated by the mesh, not the untransformed (0,0,1).
{
  const mesh = rotatedSlab(2);
  const { raycaster, hits, n } = topFaceHit(mesh, 2, new THREE.Vector3(1, 0, 0));
  const result = hits[0] ? measureNormalThickness(mesh, hits[0], raycaster.ray.direction) : null;
  const dot = result ? Math.abs(result.normal[0] * n.x + result.normal[1] * n.y + result.normal[2] * n.z) : 0;
  check('world rotation: reported normal follows the rotated mesh', Boolean(result) && dot > 0.999 && Math.abs(n.z - 1) > 0.05,
    `${dot.toFixed(4)} (world normal z=${n.z.toFixed(3)})`);
}

// 3. An open surface has no opposite face: null, never an invented thickness.
{
  const geometry = new THREE.PlaneGeometry(20, 20);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.rotation.set(0.2, 0.3, 0);
  mesh.updateMatrixWorld(true);
  const p = new THREE.Vector3(2, 1, 0).applyMatrix4(mesh.matrixWorld);
  const origin = p.clone().add(new THREE.Vector3(3, 2, 10));
  const dir = p.clone().sub(origin).normalize();
  const ray = new THREE.Raycaster(origin, dir);
  const hit = ray.intersectObject(mesh, false)[0];
  const result = hit ? measureNormalThickness(mesh, hit, ray.ray.direction) : undefined;
  check('open plane: no opposite face returns null', result === null, result === null ? 'null' : JSON.stringify(result));
}

// 4. A large slab obeys its own thickness (not the view ray).
{
  const mesh = rotatedSlab(0.5);
  const { raycaster, hits } = topFaceHit(mesh, 0.5, new THREE.Vector3(1, 0, 0));
  const hit = hits[0];
  const result = hit ? measureNormalThickness(mesh, hit, raycaster.ray.direction) : null;
  check('thin 0.5 mm slab reads 0.500 mm along the normal', Boolean(result) && Math.abs(result.dist - 0.5) <= 0.01,
    result ? mm(result.dist) : 'null');
}

console.log(`\nthickness-normal: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);

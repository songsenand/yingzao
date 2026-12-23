// Wall thickness at a clicked surface point, measured along the surface normal.
//
// The old one-click thickness cast the VIEW ray into the model and subtracted
// the first two hit distances. That is the length of the slanted cross-section
// the eye happens to see (true wall / cosθ), so the same 0.5 mm wall read
// 0.58 mm from a 30° view and kept changing while orbiting. Traditional CAD
// measures along the surface normal at the picked point instead: the camera
// angle disappears from the result.
import * as THREE from 'three';

export interface NormalThickness {
  /** Clicked surface point (world space, mm). */
  a: [number, number, number];
  /** Exit point on the opposite surface (world space, mm). */
  b: [number, number, number];
  /** Distance along the inward surface normal, mm. */
  dist: number;
  /** Unit surface normal at the clicked point, pointing out of the material. */
  normal: [number, number, number];
}

/** Shared double-sided probe material: the exit surface must be hittable even
 *  when the caller's display mesh is FrontSide. */
const DOUBLE_SIDED = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

/**
 * Measure material thickness along the surface normal at `hit`.
 *
 * The clicked face's geometric normal is transformed to world space and flipped
 * to oppose `viewDirection`, so even a reversed-winding triangle defines the
 * visible outer side. A short step inside the material avoids re-hitting the
 * clicked triangle, then a ray along the inward normal finds the first exit
 * surface. The measured distance does not grow with the viewing angle.
 *
 * Returns null when the inward normal never meets an opposite surface (edge /
 * open shell / one-sided geometry) — callers must report that honestly instead
 * of inventing a thickness.
 */
export function measureNormalThickness(
  target: THREE.Mesh,
  hit: THREE.Intersection,
  viewDirection: THREE.Vector3,
): NormalThickness | null {
  const faceNormal = hit.face?.normal;
  if (!faceNormal) return null;
  const geometry = target.geometry as THREE.BufferGeometry;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.boundingSphere) return null;

  const normal = faceNormal.clone()
    .applyMatrix3(new THREE.Matrix3().getNormalMatrix(target.matrixWorld))
    .normalize();
  const view = viewDirection.clone().normalize();
  // Point out of the material (toward the viewer) regardless of mesh winding.
  if (normal.dot(view) > 0) normal.negate();

  // Stay inside by a radius-relative step: large enough to clear the triangle's
  // numeric thickness, small enough not to eat a thin wall.
  const eps = Math.min(0.01, Math.max(1e-4, geometry.boundingSphere.radius * 1e-5));
  const inward = normal.clone().negate();
  const origin = hit.point.clone().addScaledVector(inward, eps);

  // The probe is not added to the scene and carries the target's world matrix;
  // Raycaster only needs the geometry, transform and a double-sided material.
  const probe = new THREE.Mesh(geometry, DOUBLE_SIDED);
  probe.matrixAutoUpdate = false;
  probe.matrixWorld.copy(target.matrixWorld);
  const ray = new THREE.Raycaster(origin, inward);
  const exit = ray.intersectObject(probe, false).find((h) => h.distance > eps * 0.5);
  if (!exit) return null;

  // Origin was moved eps inward, so the wall is this exit distance plus eps.
  const dist = exit.distance + eps;
  return {
    a: [hit.point.x, hit.point.y, hit.point.z],
    b: [exit.point.x, exit.point.y, exit.point.z],
    dist,
    normal: [normal.x, normal.y, normal.z],
  };
}

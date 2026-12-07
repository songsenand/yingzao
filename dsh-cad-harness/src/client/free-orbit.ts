// CAD viewport orbit: three.js's ArcballControls.
//
// WHY NOT OrbitControls ANY MORE. OrbitControls derives the pose from an
// azimuth/polar pair around `camera.up`, which means it *must* clamp the polar
// angle just short of the poles — otherwise the up vector degenerates. That clamp
// is the reported problem: "有一些刁钻的角度确实很难拉出来" — you cannot get over
// the top, so a part seen from directly underneath or from a rolled three-quarter
// view is simply unreachable by dragging.
//
// The previous hand-written "free orbit" removed the clamp by rotating `camera.up`
// with the model; after a half turn the screen basis was upside down and a
// horizontal drag moved the model the wrong way. Chasing that with more
// hand-written quaternion rules kept producing edge cases. Hence: a library that
// already solves it.
//
// ArcballControls is a trackball: a drag rotates the camera by the arc between two
// points on a sphere around the target. There is no pole and no up-vector
// degeneracy, so every orientation is reachable, and the drag direction always
// matches the pointer because the rotation is built from the pointer's own arc.
// The cost is that the camera can roll — the horizon tilts — which is exactly what
// "look at it from over there" needs, and why the corner cube exists.
//
// WHAT THE ADAPTER STILL OWNS:
//   * `resync()` — after the panel moves the camera programmatically (a standard
//     view, 复原, the initial fit) Arcball's internal matrices are stale and the
//     next drag would jump. `setCamera()` re-seeds them from the live camera.
//   * the CAD defaults (target, distance range, no visible gizmo).

import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';

/**
 * The camera controller shared by every CAD viewport.
 *
 * `target` and `enableGizmos` exist at runtime (ArcballControls keeps a target
 * like OrbitControls does) but the shipped @types file omits them, so the shape
 * is declared here instead of sprinkling casts through the panel.
 */
export interface FreeOrbitControls extends TrackballControls {
  target: THREE.Vector3;
  enableGizmos: boolean;
}

/**
 * Drag sensitivity, relative to the library default.
 *
 * 1 was reported as "慢了一点点": the trackball rotates by the pointer's arc on
 * the sphere, and at a 520 px dock that arc is short, so a full-height drag only
 * turns the part about 100°. 1.4 keeps the motion clearly attached to the cursor
 * (no skating) while making a single drag cover the angles the user actually
 * reaches for. Raise it here, not at the call site — every viewport shares it.
 */
export const CAD_ROTATE_SPEED = 1.4;

export interface FreeOrbitOptions {
  /** World point the camera orbits. */
  target: THREE.Vector3;
  minDistance: number;
  maxDistance: number;
}

export interface FreeOrbit {
  controls: FreeOrbitControls;
  /**
   * Re-seed the controller from the camera's current pose.
   *
   * MUST be called after anything that moves the camera behind the controller's
   * back (standard views, reset, the initial fit): Arcball keeps its own copy of
   * the camera matrix and would otherwise apply the next drag to the old pose.
   */
  resync: () => void;
  dispose: () => void;
}

/**
 * Install three.js's ArcballControls with the CAD viewport's configuration.
 *
 * No scene is passed, so the controller's visible trackball gizmo is never
 * created — it is a debugging aid, not part of a CAD viewport.
 */
export function createFreeOrbit(
  camera: THREE.Camera,
  domElement: HTMLElement,
  opts: FreeOrbitOptions,
): FreeOrbit {
  const controls = new TrackballControls(camera, domElement) as FreeOrbitControls;
  // No polar clamp, no gizmo, no hidden up-vector dependency: a trackball rotates
  // the camera by the screen-space arc between two pointer positions, so every
  // orientation is reachable and the drag direction always follows the pointer.
  controls.rotateSpeed = CAD_ROTATE_SPEED;
  controls.zoomSpeed = 1;
  controls.panSpeed = 1;
  controls.staticMoving = true;
  controls.minDistance = opts.minDistance;
  controls.maxDistance = opts.maxDistance;
  controls.target.copy(opts.target);
  controls.update();
  return {
    controls,
    resync: () => {
      controls.handleResize();
      controls.update();
    },
    dispose: () => controls.dispose(),
  };
}

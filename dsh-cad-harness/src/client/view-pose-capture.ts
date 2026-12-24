// Reading the current viewport camera into the shared ViewPose contract.
//
// The panel, playback, static assembly and contract bench all build their scene
// through the same `createScene`, so one reader serves them. The camera's world
// matrix is the source of `up` (not `camera.up`, which is only the seed the
// controls started from): after a Trackball drag the camera can roll, and that
// roll is exactly what a picture shows but cannot otherwise be recovered.

import * as THREE from 'three';
import {
  PANEL_FOV_DEG,
  normalizedSectionPlane,
  viewPoseOf,
  type SectionPlaneFacts,
  type ViewPose,
} from '../shared/view-pose.ts';
import type { FreeOrbitControls } from './free-orbit';

export interface PoseScene {
  camera: THREE.Camera;
  controls: Pick<FreeOrbitControls, 'target'>;
}

/** The camera pose and image aspect at this instant (call updateMatrixWorld first). */
export function captureViewPose(scene: PoseScene, canvas: HTMLCanvasElement): ViewPose {
  scene.camera.updateMatrixWorld();
  const m = scene.camera.matrixWorld.elements;
  const eye: [number, number, number] = [m[12]!, m[13]!, m[14]!];
  const up: [number, number, number] = [m[4]!, m[5]!, m[6]!];
  const target: [number, number, number] = [
    scene.controls.target.x, scene.controls.target.y, scene.controls.target.z,
  ];
  const fov = (scene.camera as THREE.PerspectiveCamera).fov;
  const projection = (scene.camera as unknown as { isOrthographicCamera?: boolean }).isOrthographicCamera
    ? 'ortho' as const
    : 'persp' as const;
  const aspect = canvas.height > 0 ? canvas.width / canvas.height : 1;
  return viewPoseOf(eye, target, up, {
    fovDeg: Number.isFinite(fov) && fov > 0 ? fov : PANEL_FOV_DEG,
    projection,
    aspect,
  });
}

/**
 * An axis-aligned replay cut expressed as the world plane it actually is.
 * `flip` already negates the normal; the Plane keeps the positive side, so
 * `keep` is positive relative to that (possibly flipped) normal.
 */
export function captureAxisSectionPlane(
  bounds: THREE.Box3,
  axis: 'x' | 'y' | 'z',
  fraction: number,
  flip: boolean,
): SectionPlaneFacts {
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const sign = flip ? -1 : 1;
  const normal: [number, number, number] = [
    axis === 'x' ? sign : 0,
    axis === 'y' ? sign : 0,
    axis === 'z' ? sign : 0,
  ];
  const point: [number, number, number] = [center.x, center.y, center.z];
  const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  point[idx] = point[idx]! + (fraction - 0.5) * (idx === 0 ? size.x : idx === 1 ? size.y : size.z);
  return normalizedSectionPlane(normal, point, 'positive');
}

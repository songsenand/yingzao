// The ground: the plane the part stands on, and the plane its shadow lands on.
//
// WHY THE GROUND MOVES AT ALL.
//
// The lights ride the camera (lighting.ts): the visible side is always keyed and
// the shadow keeps a fixed screen direction. The ground, however, used to be
// world-horizontal. That asymmetry is what the user kept reporting: orbit
// sideways and the shadow is stable, pitch and the shadow changes length —
// because pitching the camera pitches the LIGHT, which changes the angle
// between the light and a fixed horizontal plane.
//
// The user's model is a turntable: ground, camera and light are one rigid frame
// and the PART turns inside it. Implemented literally that means the ground
// rides the camera too — its normal is fixed in camera space — so the
// light↔ground angle is constant and the shadow keeps its length at every
// pitch. What changes is the ground's WORLD orientation: at the default
// elevation it is horizontal, and the further you pitch away from that
// elevation the more it tilts, until (at a near-vertical view) it reads as a
// backdrop rather than a floor.
//
// Hence two modes and one clamp:
//   `rig`   — the ground follows the view (constant light↔ground angle).
//   `world` — the ground is the real floor (a datum you can judge levelness
//             against); the shadow length then varies with pitch.
//   clamp   — how far `rig` may tilt before it stops following and becomes
//             `world`-like again; 90° is "never stop", 0° is "never follow".
//
// Everything below is a pure function of (mode, camera pose, part box): no
// scene, no DOM. `accept-lighting.mjs` calls them directly.

import * as THREE from 'three';
import { SCENE } from './tokens.ts';

/** Which ground the viewport draws. */
export type GroundMode = 'rig' | 'world';

/**
 * The mode a fresh viewport uses.
 *
 * `world` — the user compared both on the pump pillar and on the tray and chose
 * the real floor: a level ground reads as a floor at every pitch, and the cost
 * (the shadow lengthening as you look down) is the one they would rather pay.
 * `rig` stays available in 视图 → 地面 for the constant-shadow look.
 */
export const DEFAULT_GROUND_MODE: GroundMode = 'world';

/**
 * The elevation of the DEFAULT view, in degrees.
 *
 * `VIEW_DIR = (1.6, -1.6, 1.2)` (panel.ts) puts the camera 27.9° above the
 * horizontal plane; at exactly this elevation the `rig` ground is horizontal, so
 * "opening the panel and looking" is indistinguishable from the old behaviour.
 * The turntable only diverges once the user pitches away from here.
 */
export const GROUND_REFERENCE_ELEVATION_DEG = 27.9;

/**
 * How far the ground may tilt away from horizontal in `rig` mode.
 *
 * 90° = always follow the view, i.e. the pure turntable and the most stable
 * shadow. That is the shipped value because the user looked at the steepest
 * useful pitch (85°: the plane is 57° off horizontal) and accepted it — the
 * "it looks like a backdrop" worry only bites with the reference grid on, and
 * the grid is off by default.
 *
 * The knob stays: a lower value trades shadow constancy for "still reads as a
 * floor" by holding the plane and letting the light↔ground angle change past
 * the limit. Tests cover both ends.
 */
export const GROUND_TILT_CLAMP_DEG = 90;

/** The camera's elevation above the horizontal plane through `center`, in degrees. */
export function cameraElevationDeg(cameraPos: THREE.Vector3, center: THREE.Vector3): number {
  const d = cameraPos.clone().sub(center);
  const horizontal = Math.hypot(d.x, d.y);
  return (Math.atan2(d.z, horizontal) * 180) / Math.PI;
}

/** The camera's azimuth around the world Z axis through `center`, in radians. */
export function cameraAzimuthRad(cameraPos: THREE.Vector3, center: THREE.Vector3): number {
  const d = cameraPos.clone().sub(center);
  return Math.atan2(d.y, d.x);
}

/**
 * The ground's world normal.
 *
 * In `rig` mode the normal is the one that is vertical at the reference
 * elevation and rotates with the camera's pitch: with `Δ = reference − elevation`
 * the normal is `(sinΔ·cosA, sinΔ·sinA, cosΔ)`. That is exactly the world
 * direction of the camera rig's "up", which is why the ground's projected
 * attitude is constant and the light↔ground angle never changes.
 *
 * Δ is clamped, so past {@link GROUND_TILT_CLAMP_DEG} the plane holds its tilt
 * (the light↔ground angle starts changing again, by the excess only).
 */
export function groundNormal(
  mode: GroundMode,
  azimuthRad: number,
  elevationDeg: number,
  options: { referenceElevationDeg?: number; clampDeg?: number } = {},
): THREE.Vector3 {
  if (mode === 'world') return new THREE.Vector3(0, 0, 1);
  const ref = options.referenceElevationDeg ?? GROUND_REFERENCE_ELEVATION_DEG;
  const clamp = options.clampDeg ?? GROUND_TILT_CLAMP_DEG;
  const raw = ref - elevationDeg;
  const tilt = Math.max(-clamp, Math.min(clamp, raw));
  const t = (tilt * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(t) * Math.cos(azimuthRad), Math.sin(t) * Math.sin(azimuthRad), Math.cos(t)).normalize();
}

/**
 * The part's lowest point ALONG THE GROUND NORMAL (its support point).
 *
 * "Lowest" has to be measured against the plane that will carry the part, not
 * against world −Z: a tilted plane dropped at the world minimum would cut into
 * the model as soon as the camera pitched. The support point is the AABB corner
 * with the smallest projection on `n`, so the plane touches the part and never
 * passes through it.
 */
export function supportPoint(box: THREE.Box3, normal: THREE.Vector3): THREE.Vector3 {
  const out = new THREE.Vector3();
  let best = Infinity;
  for (let i = 0; i < 8; i++) {
    const corner = new THREE.Vector3(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    );
    const d = corner.dot(normal);
    if (d < best) {
      best = d;
      out.copy(corner);
    }
  }
  return out;
}

/** The rotation that takes a plane's +Z normal (PlaneGeometry's) onto `normal`. */
export function groundQuaternion(normal: THREE.Vector3): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
}

/** Where the ground sits: its normal and the point on it the part touches. */
export interface GroundPose {
  normal: THREE.Vector3;
  /** The contact point on the plane (support point, lifted by `epsilon·n`). */
  point: THREE.Vector3;
  /** Whether the tilt clamp engaged — the ground stopped following the view. */
  clamped: boolean;
}

/** The whole placement, in one call (the panel and the tests share it). */
export function groundPose(
  mode: GroundMode,
  box: THREE.Box3,
  cameraPos: THREE.Vector3,
  center: THREE.Vector3,
  options: { referenceElevationDeg?: number; clampDeg?: number; epsilon?: number } = {},
): GroundPose {
  const elevation = cameraElevationDeg(cameraPos, center);
  const azimuth = cameraAzimuthRad(cameraPos, center);
  const normal = groundNormal(mode, azimuth, elevation, options);
  const ref = options.referenceElevationDeg ?? GROUND_REFERENCE_ELEVATION_DEG;
  const clamp = options.clampDeg ?? GROUND_TILT_CLAMP_DEG;
  const clamped = mode === 'rig' && Math.abs(ref - elevation) > clamp;
  const point = supportPoint(box, normal);
  const epsilon = options.epsilon ?? 0;
  point.addScaledVector(normal, epsilon);
  return { normal, point, clamped };
}

/**
 * The reference grid drawn ON the ground (local XY, normal +Z, so it inherits
 * the plane's rotation for free).
 *
 * Default OFF: the viewport already draws crease edges, and a grid plus edges is
 * two competing line systems over one small model. It exists for the cases where
 * the ground IS the measurement ("did I place it level?"), which is exactly the
 * `world` mode.
 */
export function buildGroundGrid(radius: number, cells = 12): THREE.LineSegments {
  const half = radius * 3;
  const step = (half * 2) / cells;
  const points: number[] = [];
  for (let i = 0; i <= cells; i++) {
    const p = -half + i * step;
    points.push(-half, p, 0, half, p, 0);
    points.push(p, -half, 0, p, half, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.LineBasicMaterial({
    color: SCENE.gridInk,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const grid = new THREE.LineSegments(geometry, material);
  grid.name = 'ground-grid';
  grid.position.z = radius * 0.0005;
  return grid;
}

/**
 * A rectangular grid exactly covering `width × depth` (centered on the local
 * origin). Used by the bench/assembly views, whose work site is a rectangle
 * plus a padding margin rather than the old square `6r` frame.
 */
export function buildGroundGridRect(width: number, depth: number, cells = 12): THREE.LineSegments {
  const w = Math.max(width, 1e-3);
  const d = Math.max(depth, 1e-3);
  const step = Math.max(w, d) / Math.max(1, cells);
  const nx = Math.max(1, Math.round(w / step));
  const ny = Math.max(1, Math.round(d / step));
  const cw = w / nx;
  const cd = d / ny;
  const points: number[] = [];
  for (let i = 0; i <= nx; i++) {
    const x = -w / 2 + i * cw;
    points.push(x, -d / 2, 0, x, d / 2, 0);
  }
  for (let j = 0; j <= ny; j++) {
    const y = -d / 2 + j * cd;
    points.push(-w / 2, y, 0, w / 2, y, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.LineBasicMaterial({
    color: SCENE.gridInk,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const grid = new THREE.LineSegments(geometry, material);
  grid.name = 'ground-grid';
  return grid;
}

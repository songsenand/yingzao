// One camera pose, shared by the viewport caption and the host renderer.
//
// WHY THIS CONTRACT EXISTS (2026-12-24): a sidebar screenshot used to send
// pixels and a list of facts (part, version, section, measure) but not the
// camera. The agent could not tell which direction "this view" was, and the
// only host renderer (`render_part`) accepted presets or OpenSCAD Euler
// angles — a different camera model. The panel uses TrackballControls and may
// roll, so azimuth/elevation + world up cannot represent the view; the pose
// carries the camera's actual basis expression through `eye`, `target` and
// `up`.
//
// World frame is Z-up millimetres, the same frame as the corpus. The pose is a
// viewing instruction, not a measurement: it is rounded for the caption
// (0.01 mm for positions, 3 decimals for `up`/`aspect`). Rendering uses the
// object the caller passed, not the rounded display string.
//
// This module is pure (no THREE, no file system) so both the browser bundle
// and the host can import it and the math can be checked without a renderer.

export const VIEW_POSE_FRAME = 'world-z-up' as const;
export const VIEW_POSE_UNIT = 'mm' as const;
/** The panel's perspective camera fov; also the orthographic twin's equivalent fov. */
export const PANEL_FOV_DEG = 45;
/**
 * OpenSCAD's camera fov is not settable from the command line (2021.01 and the
 * pinned 2026 snapshot both expose only translate/rotate/distance or eye/center).
 * The renderer compensates in the model matrix; this is the constant it assumes.
 */
export const SCAD_FOV_DEG = 22.5;

export type Vec3 = readonly [number, number, number];

export interface ViewPose {
  frame: typeof VIEW_POSE_FRAME;
  unit: typeof VIEW_POSE_UNIT;
  /** Camera position in world mm. */
  eye: Vec3;
  /** Look-at point in world mm. */
  target: Vec3;
  /** Camera's up direction at capture time — includes Trackball roll. */
  up: Vec3;
  fovDeg: number;
  projection: 'persp' | 'ortho';
  aspect: number;
}

export type SectionKeep = 'positive' | 'negative';

export interface SectionPlaneFacts {
  /** Unit normal. `keep` is relative to this normal. */
  normal: Vec3;
  /** A point on the plane, world mm. */
  pointMm: Vec3;
  /** positive: keep n·(p - point) ≥ 0; negative: keep the other half-space. */
  keep: SectionKeep;
}

export interface ViewPoseInput {
  frame?: unknown;
  unit?: unknown;
  eye?: unknown;
  target?: unknown;
  up?: unknown;
  fovDeg?: unknown;
  projection?: unknown;
  aspect?: unknown;
}

function num(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${what} must be a finite number (received ${JSON.stringify(value)})`);
  }
  return value;
}

function vec3(value: unknown, what: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(`${what} must be an array of 3 numbers (received ${JSON.stringify(value)})`);
  }
  return [num(value[0], `${what}[0]`), num(value[1], `${what}[1]`), num(value[2], `${what}[2]`)];
}

function unitVec(v: Vec3, what: string): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-9) throw new Error(`${what} must be a non-zero vector`);
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export interface CameraBasis {
  /** Screen right in world coordinates. */
  right: Vec3;
  /** Screen up in world coordinates (orthogonal to right and dir). */
  up: Vec3;
  /** Direction from target to eye, unit. */
  dir: Vec3;
  distance: number;
}

/** The camera basis a pose denotes. `up` is orthogonalised against the view direction. */
export function cameraBasis(pose: Pick<ViewPose, 'eye' | 'target' | 'up'>): CameraBasis {
  const eye = vec3(pose.eye, 'eye');
  const target = vec3(pose.target, 'target');
  const delta = sub(eye, target);
  const distance = Math.hypot(delta[0], delta[1], delta[2]);
  if (!Number.isFinite(distance) || distance < 1e-9) {
    throw new Error('eye and target must be different points (a view needs a direction)');
  }
  const dir = [delta[0] / distance, delta[1] / distance, delta[2] / distance] as Vec3;
  const upRaw = vec3(pose.up, 'up');
  const upLen = Math.hypot(upRaw[0], upRaw[1], upRaw[2]);
  if (!Number.isFinite(upLen) || upLen < 1e-9) throw new Error('up must be a non-zero vector');
  const upUnit = [upRaw[0] / upLen, upRaw[1] / upLen, upRaw[2] / upLen] as Vec3;
  // Remove the component along the view direction. A parallel up is not a
  // valid camera (it would be the pole without the pole rule).
  const along = dot(upUnit, dir);
  let up = [upUnit[0] - along * dir[0], upUnit[1] - along * dir[1], upUnit[2] - along * dir[2]] as Vec3;
  const upNorm = Math.hypot(up[0], up[1], up[2]);
  if (!Number.isFinite(upNorm) || upNorm < 1e-6) {
    throw new Error('up must not be parallel to the viewing direction');
  }
  up = [up[0] / upNorm, up[1] / upNorm, up[2] / upNorm] as Vec3;
  const right = unitVec(cross(up, dir), 'camera right');
  return { right, up, dir, distance };
}

/**
 * Validate and normalise a pose from a caption, a tool argument or a camera.
 * Wrong frame/unit strings are refused rather than silently reinterpreted.
 */
export function viewPoseFrom(input: ViewPoseInput): ViewPose {
  if (input.frame !== undefined && input.frame !== VIEW_POSE_FRAME) {
    throw new Error(`view frame must be "${VIEW_POSE_FRAME}" (received ${JSON.stringify(input.frame)})`);
  }
  if (input.unit !== undefined && input.unit !== VIEW_POSE_UNIT) {
    throw new Error(`view unit must be "${VIEW_POSE_UNIT}" (received ${JSON.stringify(input.unit)})`);
  }
  const eye = vec3(input.eye, 'eye');
  const target = vec3(input.target, 'target');
  const up = vec3(input.up, 'up');
  const fovDeg = input.fovDeg === undefined ? PANEL_FOV_DEG : num(input.fovDeg, 'fovDeg');
  if (fovDeg <= 0 || fovDeg >= 180) throw new Error(`fovDeg must be within (0, 180) (received ${fovDeg})`);
  const projection = input.projection === undefined ? 'persp' : input.projection;
  if (projection !== 'persp' && projection !== 'ortho') {
    throw new Error(`projection must be "persp" or "ortho" (received ${JSON.stringify(input.projection)})`);
  }
  const aspect = input.aspect === undefined ? 1 : num(input.aspect, 'aspect');
  if (aspect <= 0) throw new Error(`aspect must be positive (received ${aspect})`);
  // Throws for a degenerate direction/up; that is the validation of the pair.
  const basis = cameraBasis({ eye, target, up });
  return {
    frame: VIEW_POSE_FRAME,
    unit: VIEW_POSE_UNIT,
    eye,
    target,
    up: basis.up,
    fovDeg,
    projection,
    aspect,
  };
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(value * f) / f;
  return r === 0 ? 0 : r;
}

function roundVec(v: Vec3, digits: number): [number, number, number] {
  return [round(v[0], digits), round(v[1], digits), round(v[2], digits)];
}

/** The pose as one compact JSON object for the caption (stable key order). */
export function compactViewPose(pose: ViewPose): string {
  return JSON.stringify({
    frame: pose.frame,
    unit: pose.unit,
    eye: roundVec(pose.eye, 2),
    target: roundVec(pose.target, 2),
    up: roundVec(pose.up, 3),
    fovDeg: round(pose.fovDeg, 1),
    projection: pose.projection,
    aspect: round(pose.aspect, 3),
  });
}

/** Round a pose for the caption while keeping the values the renderer will use. */
export function roundedViewPose(pose: ViewPose): ViewPose {
  return viewPoseFrom(JSON.parse(compactViewPose(pose)));
}

export function normalizedSectionPlane(
  normal: Vec3,
  pointMm: Vec3,
  keep: SectionKeep,
): SectionPlaneFacts {
  return {
    normal: unitVec(normal, 'section normal'),
    pointMm: [pointMm[0], pointMm[1], pointMm[2]],
    keep: keep === 'negative' ? 'negative' : 'positive',
  };
}

export function compactSectionPlane(plane: SectionPlaneFacts): string {
  return JSON.stringify({
    normal: roundVec(plane.normal, 3),
    pointMm: roundVec(plane.pointMm, 2),
    keep: plane.keep,
  });
}

/**
 * World → view coordinates for the OpenSCAD top camera, as a 4×4 row-major
 * matrix for `multmatrix`.
 *
 * The top camera ([0,0,0] rotation) looks along -Z with screen right = +X and
 * up = +Y (verified by rendering a +X/+Y triad). Mapping world points into that
 * frame makes the camera independent of OpenSCAD's Euler convention and lets
 * `up` carry roll.
 *
 * OpenSCAD's fov is fixed at 22.5° and cannot be set from the command line, so
 * the vertical field of view is compensated by scaling the view-space X/Y
 * rows: at the same distance, a narrower instrument fov shows the model larger,
 * so multiplying X/Y by tan(22.5°/2)/tan(fov/2) makes the projection identical
 * while depth (Z) stays untouched. The orthographic case uses the same factor,
 * because OpenSCAD derives its ortho height from the same fixed fov.
 */
export function scadModelMatrix(
  pose: ViewPose,
  opts: { fovCompensation?: boolean; scadFovDeg?: number } = {},
): number[][] {
  const basis = cameraBasis(pose);
  const { right, up, dir } = basis;
  // R columns are [right, up, dir]; world→view is R^T.
  const rows: [Vec3, Vec3, Vec3] = [
    [right[0], right[1], right[2]],
    [up[0], up[1], up[2]],
    [dir[0], dir[1], dir[2]],
  ];
  const target = vec3(pose.target, 'target');
  const k = opts.fovCompensation === false
    ? 1
    : Math.tan(((opts.scadFovDeg ?? SCAD_FOV_DEG) * Math.PI) / 360)
      / Math.tan((pose.fovDeg * Math.PI) / 360);
  const out: number[][] = [];
  for (let r = 0; r < 3; r++) {
    const s = r < 2 ? k : 1;
    const row = rows[r]!;
    const t = -dot(row, target);
    out.push([row[0] * s, row[1] * s, row[2] * s, t * s]);
  }
  out.push([0, 0, 0, 1]);
  return out;
}

/** Width/height for a pose render: `height` is the tool's imgSize, width follows aspect. */
export function poseRenderSize(pose: Pick<ViewPose, 'aspect'>, imgSize: number): { width: number; height: number } {
  const height = Math.min(4096, Math.max(64, Math.round(imgSize)));
  const width = Math.min(4096, Math.max(64, Math.round(height * pose.aspect)));
  return { width, height };
}

/** A ready-to-paste cad_see call that re-renders the captured view. */
export function renderViewCall(versionId: string, pose: ViewPose, section?: SectionPlaneFacts): string {
  // Use the same rounded object the caption prints, so the copied call and the
  // caption cannot describe different cameras.
  const args: Record<string, unknown> = { versionId, pose: JSON.parse(compactViewPose(pose)) };
  if (section) {
    args.section = {
      plane: {
        normal: roundVec(section.normal, 3),
        pointMm: roundVec(section.pointMm, 2),
        keep: section.keep,
      },
    };
  }
  return `cad_see({ action: "render", args: ${JSON.stringify(args)} })`;
}

export interface AssemblyCallOptions {
  manifestPath?: string;
  runId?: string;
  hiddenParts?: readonly string[];
  isolated?: string | null;
  explodePct?: number;
  section?: SectionPlaneFacts;
}

/** A ready-to-paste cad_see call that re-renders a whole-machine screenshot. */
export function renderAssemblyCall(pose: ViewPose, opts: AssemblyCallOptions = {}): string {
  const args: Record<string, unknown> = { pose: JSON.parse(compactViewPose(pose)) };
  if (opts.runId) args.runId = opts.runId;
  else if (opts.manifestPath) args.manifestPath = opts.manifestPath;
  if (opts.hiddenParts?.length) args.hiddenParts = [...opts.hiddenParts];
  if (opts.isolated) args.isolated = opts.isolated;
  if (opts.explodePct !== undefined) args.explodePct = opts.explodePct;
  if (opts.section) {
    args.section = {
      plane: {
        normal: roundVec(opts.section.normal, 3),
        pointMm: roundVec(opts.section.pointMm, 2),
        keep: opts.section.keep,
      },
    };
  }
  return `cad_see({ action: "assembly", args: ${JSON.stringify(args)} })`;
}

/** Translate a section plane into a keep-half-space test for a point (used by tests/UI). */
export function planeKeeps(plane: SectionPlaneFacts, point: Vec3): boolean {
  const d = dot(plane.normal, sub(point, plane.pointMm));
  return plane.keep === 'positive' ? d >= -1e-9 : d <= 1e-9;
}

/** A useful helper for callers that have only an eye/target/up and want the defaults. */
export function viewPoseOf(
  eye: Vec3,
  target: Vec3,
  up: Vec3,
  opts: Partial<Pick<ViewPose, 'fovDeg' | 'projection' | 'aspect'>> = {},
): ViewPose {
  return viewPoseFrom({
    eye, target, up,
    fovDeg: opts.fovDeg ?? PANEL_FOV_DEG,
    projection: opts.projection ?? 'persp',
    aspect: opts.aspect ?? 1,
  });
}

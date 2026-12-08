// The view cube: six labelled faces, projected with the live camera.
//
// WHY A CUBE AND NOT THREE ARROWS. The corner instrument used to be a coordinate
// triad (X/Y/Z arms). Two things were wrong with it as a "which way am I looking"
// control: an arm pointing at the camera collapses to a dot, so the three labels
// pile up exactly when you most need them; and X/Y/Z is a mathematician's frame,
// not the user's ("顶/底/前/后/左/右" was the request).
//
// So the triad is replaced by a small solid cube whose visible faces are labelled
// in the user's words. It is projected with the same camera basis the triad used
// — right/up/back columns of the camera's world matrix — which keeps it a plain
// orthographic projection: no CSS 3D transforms, no second WebGL context, and the
// labels stay crisp DOM text.
//
// The face → view mapping is the one `view-orientation.ts` already uses for the
// standard views, so clicking 顶 lands exactly where the 视图 menu's 顶 does.

import type { AxisSnap, StandardView } from './view-orientation';
import type { CadKey } from './i18n';

/**
 * The six directions the cube exposes.
 *
 * `-z` rather than a `bottom` name: `view-orientation.ts` has no `bottom` view,
 * only the axis snap, and reusing its key is what makes a face click land on the
 * same pose as 视图 → 底.
 */
export type CubeFaceKey = 'front' | 'back' | 'left' | 'right' | 'top' | '-z';

/** One face of the cube: which world direction it looks along, and its label. */
export interface CubeFace {
  key: CubeFaceKey;
  /** i18n key, not a literal: the six faces are the same words as the 视图 menu. */
  labelKey: CadKey;
  /** Outward normal in world space. */
  normal: [number, number, number];
}

/**
 * The six faces, in the same frame as the standard views.
 *
 * `front` is the face you see when the camera looks along +Y (from −Y), `right`
 * when it looks along −X (from +X), `top` from above — see `view-orientation.ts`.
 */
export const CUBE_FACES: readonly CubeFace[] = [
  { key: 'front', labelKey: 'ui.view.front', normal: [0, -1, 0] },
  { key: 'back', labelKey: 'ui.view.back', normal: [0, 1, 0] },
  { key: 'right', labelKey: 'ui.view.right', normal: [1, 0, 0] },
  { key: 'left', labelKey: 'ui.view.left', normal: [-1, 0, 0] },
  { key: 'top', labelKey: 'ui.view.top', normal: [0, 0, 1] },
  { key: '-z', labelKey: 'ui.view.bottom', normal: [0, 0, -1] },
];

/** The camera basis, in the order the projection consumes it. */
export interface CubeBasis {
  right: [number, number, number];
  up: [number, number, number];
  /** The camera's +Z: pointing away from the eye. */
  back: [number, number, number];
}

/** One face as it should be drawn: a screen-space polygon plus its label. */
export interface ProjectedFace {
  key: CubeFaceKey;
  labelKey: CadKey;
  /** SVG `points` value, already offset by the cube's centre. */
  points: string;
  /** Face centre on screen, for the label. */
  labelX: number;
  labelY: number;
  /** How square-on the face is (1 = facing the eye, 0 = edge-on). */
  facing: number;
  /** Painter's-order depth: larger = nearer the eye. */
  depth: number;
  /** Whether the label has room to be drawn at this angle. */
  showLabel: boolean;
}

/** The four corners of each face, as unit-cube coordinates. */
const FACE_CORNERS: Record<CubeFaceKey, [number, number, number][]> = {
  front: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  back: [[1, 1, -1], [-1, 1, -1], [-1, 1, 1], [1, 1, 1]],
  right: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]],
  left: [[-1, 1, -1], [-1, -1, -1], [-1, -1, 1], [-1, 1, 1]],
  top: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
  '-z': [[-1, 1, -1], [1, 1, -1], [1, -1, -1], [-1, -1, -1]],
};

/**
 * Project the cube for one camera pose.
 *
 * Only faces whose normal points at the eye are returned, nearest last, so the
 * caller can paint in array order and get correct occlusion without a depth
 * buffer. A face that is nearly edge-on is still returned (its polygon is a thin
 * sliver) but its label is suppressed — a squeezed 汉字 is worse than none.
 */
export function projectCube(
  basis: CubeBasis,
  centre: { x: number; y: number },
  size: number,
): ProjectedFace[] {
  const { right, up, back } = basis;
  const project = ([x, y, z]: [number, number, number]) => {
    const sx = x * right[0] + y * right[1] + z * right[2];
    const sy = x * up[0] + y * up[1] + z * up[2];
    return [centre.x + sx * size, centre.y - sy * size] as const;
  };

  const out: ProjectedFace[] = [];
  for (const face of CUBE_FACES) {
    const [nx, ny, nz] = face.normal;
    // `back` points from the scene TOWARD the eye (the camera's +Z), so a face is
    // visible when its outward normal agrees with it. The first cut negated this
    // and culled the front face at the default iso view — the cube came out as two
    // detached rhombi instead of a hexagon.
    const facing = nx * back[0] + ny * back[1] + nz * back[2];
    if (facing <= 0.001) continue; // back-facing
    const corners = FACE_CORNERS[face.key].map(project);
    const points = corners.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const labelX = corners.reduce((sum, c) => sum + c[0], 0) / corners.length;
    const labelY = corners.reduce((sum, c) => sum + c[1], 0) / corners.length;
    out.push({
      key: face.key,
      labelKey: face.labelKey,
      points,
      labelX,
      labelY,
      facing,
      depth: nx * back[0] + ny * back[1] + nz * back[2],
      // A face seen at a glancing angle has a sliver of screen space; a 9px glyph
      // would spill over its neighbours.
      showLabel: facing > 0.28,
    });
  }
  // Painter's order: farthest first.
  out.sort((a, b) => a.depth - b.depth);
  return out;
}

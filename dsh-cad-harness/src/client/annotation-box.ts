// Geometry and icon for the per-box delete control. Kept in one place so the
// part viewport and the playback views put the button in the same corner of a
// box with the same centred mark.
import React from 'react';

export interface AnnotationRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Edge length of the small × button (CSS px). */
export const ANNOTATION_DELETE_PX = 15;

/** Edge length of the drawn × inside the button (CSS px). */
export const ANNOTATION_DELETE_ICON_PX = 7;

/**
 * The delete mark as two centred strokes, not a text glyph: `×` from the UI
 * font sat off-centre in the circle (uneven side bearings and baseline), and
 * the glyph size varied with the font. A 7px SVG is optically centred in the
 * 15px button and keeps the same weight in every theme/viewport.
 */
export function annotationDeleteIcon(): React.ReactElement {
  return React.createElement('svg', {
    width: ANNOTATION_DELETE_ICON_PX,
    height: ANNOTATION_DELETE_ICON_PX,
    viewBox: '0 0 7 7',
    'aria-hidden': true,
    style: { display: 'block', flex: 'none' },
  },
  React.createElement('path', {
    d: 'M1.5 1.5 L5.5 5.5 M5.5 1.5 L1.5 5.5',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.3,
    strokeLinecap: 'round',
  }));
}

/**
 * Where the box's delete button goes: inside the corner nearest to the point
 * where the drag was RELEASED (`release`, in the same CSS-px space as the box;
 * defaults to the bottom-right when the box carries no release point).
 *
 * The button is inset a little so it reads as part of the box; a box narrower
 * than the button still anchors at its top-left corner and lets the button
 * overhang rather than disappearing.
 */
export function annotationDeleteCorner(
  rect: AnnotationRect,
  release?: { x: number; y: number },
): { left: number; top: number } {
  const size = ANNOTATION_DELETE_PX;
  const inset = 3;
  const minX = Math.min(rect.x0, rect.x1);
  const maxX = Math.max(rect.x0, rect.x1);
  const minY = Math.min(rect.y0, rect.y1);
  const maxY = Math.max(rect.y0, rect.y1);
  const rx = release?.x ?? maxX;
  const ry = release?.y ?? maxY;
  const candidates = [
    { x: minX, y: minY, left: minX + inset, top: minY + inset },
    { x: maxX, y: minY, left: maxX - size - inset, top: minY + inset },
    { x: minX, y: maxY, left: minX + inset, top: maxY - size - inset },
    { x: maxX, y: maxY, left: maxX - size - inset, top: maxY - size - inset },
  ];
  let best = candidates[0]!;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = (c.x - rx) ** 2 + (c.y - ry) ** 2;
    if (d < bestD) { bestD = d; best = c; }
  }
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  return {
    left: clamp(best.left, minX + 1, maxX - size - 1),
    top: clamp(best.top, minY + 1, maxY - size - 1),
  };
}

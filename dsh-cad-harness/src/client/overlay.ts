// Corner overlays for a 3D viewport: one instrument plate (coordinate triad over
// a fixed-length scale bar) bottom-left, a "reset view" control top-right, and
// optional DOM chips pinned to world points (probe read-outs — a WebGL canvas
// has no DOM inside it, so "a tooltip on the model" is a projected DOM element).
//
// Both are plain DOM driven from the live camera, deliberately NOT WebGL
// geometry: they must not be clipped by the model, they must stay crisp, and —
// practically — headless Firefox does not composite WebGL canvases into
// `--screenshot` captures, so a DOM overlay is the only version of this that can
// be verified in the sandbox harness.
import React, { useEffect, useRef } from 'react';
import { t as tr } from './i18n.ts';
import { SCENE, T } from './tokens.ts';
import { btn } from './controls.ts';
import { ANNOTATION_DELETE_PX, annotationDeleteIcon } from './annotation-box';
import { CUBE_FACES, projectCube, type CubeFaceKey } from './view-cube';
import type { AxisSnap, StandardView } from './view-orientation';
import * as THREE from 'three';

export interface OverlayScene {
  camera: THREE.Camera;
  /** World point the camera orbits; the scale bar is measured at that depth. */
  focus?: THREE.Vector3;
  /** The live controls; `target` is the real look-at point (pan moves it). */
  controls?: { target: THREE.Vector3 };
}

/** Very light plate under both corners: the model behind them is arbitrary. */
const PLATE: React.CSSProperties = {
  background: SCENE.overlayPlate,
  borderRadius: 7,
  backdropFilter: 'blur(1.5px)',
};

/**
 * Half-edge of the projected cube, in plate units.
 *
 * The plate is 78 units wide with a 6-unit margin; at 15 the cube spans 30 units
 * of the 66 usable ones, which leaves room for a label on each visible face and
 * still reads as a solid at 56 CSS px.
 */
const CUBE_SIZE = 17;

/** The plate's centre, in the SVG's own units (viewBox is 78 wide, 6..72). */
const PLATE_CX = 33;
const PLATE_CY = 33;

/** The scale bar never changes length; only its readout does. */
const SCALE_BAR_PX = 52;

/** A DOM chip pinned to a world point — the "tooltip on the model". */
export interface ViewportLabel {
  key: string;
  text: string;
  world: [number, number, number];
  color: string;
  /**
   * When set, the chip carries its own delete control (the same centred × as
   * the annotation boxes): a measurement/thickness read-out is removed at the
   * place it is drawn, instead of through a button under the viewport.
   */
  onRemove?: () => void;
  /** Tooltip / accessible name of that control. */
  removeTitle?: string;
}

export function ViewportOverlay(props: {
  /** Resolved every frame; return null while the scene is not ready. */
  getScene: () => OverlayScene | null;
  onReset?: () => void;
  labels?: ViewportLabel[];
  /**
   * Ink for the scale bar and its readout. DOM over a canvas, so it must follow
   * the ground the caller chose — the default dark ink vanishes on a dark one.
   */
  ink?: { color: string; halo: string };
  /**
   * Extra viewport chrome the caller renders in this overlay's coordinate space
   * (the View button's column owns this corner, so the menu, 背景 and 对比 read as
   * one control group). Positioned by the caller; pointer events are its own.
   */
  chrome?: React.ReactNode;
  /**
   * Snap to a standard view when a cube face is clicked.
   *
   * The cube is the control, not a decoration: the triad it replaces could only
   * be read, and the 视图 menu was the only way to say "look at the top".
   */
  onLook?: (view: StandardView | AxisSnap) => void;
}): React.ReactElement {
  const ink = props.ink ?? { color: SCENE.overlayInk, halo: SCENE.overlayHalo };
  const rootRef = useRef<HTMLDivElement>(null);
  /** One polygon per cube face, keyed by view; reused across frames. */
  const faceRefs = useRef<Map<CubeFaceKey, SVGPolygonElement | null>>(new Map());
  const faceTextRefs = useRef<Map<CubeFaceKey, SVGTextElement | null>>(new Map());
  const barRef = useRef<HTMLDivElement>(null);
  // NB: `labelRefs` above is the triad's SVG <text> elements; these are the
  // pinned DOM chips. Read the specs through a ref (callers pass a fresh array).
  const chipRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const chipSpecs = useRef<ViewportLabel[]>(props.labels ?? []);
  chipSpecs.current = props.labels ?? [];
  const textRef = useRef<HTMLDivElement>(null);
  // Keep the getter out of the effect deps: callers pass an inline arrow.
  const getRef = useRef(props.getScene);
  getRef.current = props.getScene;
  const resetRef = useRef(props.onReset);
  resetRef.current = props.onReset;

  useEffect(() => {
    // Arms are length-scaled by the axis's own foreshortening, so an axis
    // pointing at the viewer shrinks to a stub — that is the depth cue.
    const CX = PLATE_CX, CY = PLATE_CY;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const root = rootRef.current;
      const scene = getRef.current();
      if (!root) return;
      if (!scene) { root.style.visibility = 'hidden'; return; }
      root.style.visibility = '';

      const cam = scene.camera as THREE.PerspectiveCamera & {
        top?: number; bottom?: number; isOrthographicCamera?: boolean;
      };
      const e = cam.matrixWorld.elements;
      // Camera basis in world space. `elements` is COLUMN-major, so the basis
      // vectors are e[0..2] / e[4..6] / e[8..10]; the old code read e[0],e[4],e[8]
      // — the matrix's first ROW — which is the inverse rotation. That is why the
      // corner triad appeared to spin the wrong way ("坐标轴乱转") and why the cube
      // first came out as two detached rhombi.
      const right = [e[0]!, e[1]!, e[2]!];
      const up = [e[4]!, e[5]!, e[6]!];
      const back = [e[8]!, e[9]!, e[10]!];       // +Z of the camera = toward the eye
      const eye = [e[12]!, e[13]!, e[14]!];

      // --- the view cube: three visible faces, labelled 顶/底/前/后/左/右 ---
      // Same camera basis as the old triad, so this stays an orthographic
      // projection of a real cube (view-cube.ts owns the maths).
      const cube = projectCube(
        {
          right: [right[0]!, right[1]!, right[2]!],
          up: [up[0]!, up[1]!, up[2]!],
          back: [back[0]!, back[1]!, back[2]!],
        },
        { x: CX, y: CY },
        CUBE_SIZE,
      );
      const visible = new Set<CubeFaceKey>();
      for (const face of cube) {
        visible.add(face.key);
        const poly = faceRefs.current.get(face.key);
        if (poly) {
          poly.setAttribute('points', face.points);
          // A face seen edge-on is a sliver; fading it keeps the cube from
          // reading as a jagged star at the extremes.
          poly.setAttribute('opacity', (0.35 + 0.65 * face.facing).toFixed(3));
        }
        const text = faceTextRefs.current.get(face.key);
        if (text) {
          text.setAttribute('x', face.labelX.toFixed(1));
          text.setAttribute('y', face.labelY.toFixed(1));
          text.setAttribute('display', face.showLabel ? 'inline' : 'none');
          text.setAttribute('opacity', (0.35 + 0.65 * face.facing).toFixed(3));
        }
      }
      // A face that turned away must not keep a stale polygon from last frame.
      for (const [key, poly] of faceRefs.current) {
        if (!visible.has(key)) {
          poly?.setAttribute('opacity', '0');
          faceTextRefs.current.get(key)?.setAttribute('display', 'none');
        }
      }

      // --- labels pinned to world points (the probe read-outs) ---
      // A WebGL canvas has no DOM inside it, so "a tooltip on the model" is a DOM
      // chip positioned here, by projecting the world point with the live camera
      // every frame — the same trick the triad and scale bar use, which is why
      // the text stays crisp and can be asserted from the DOM.
      const chipW = root.clientWidth;
      const chipH = root.clientHeight;
      for (const [key, el] of chipRefs.current) {
        if (!el) continue;
        const spec = chipSpecs.current.find((l) => l.key === key);
        if (!spec || chipW === 0 || chipH === 0) { el.style.display = 'none'; continue; }
        const v = new THREE.Vector3(spec.world[0], spec.world[1], spec.world[2]).project(cam);
        if (!Number.isFinite(v.x) || v.z > 1) { el.style.display = 'none'; continue; }
        el.style.display = '';
        el.style.left = `${((v.x * 0.5 + 0.5) * chipW).toFixed(1)}px`;
        el.style.top = `${((-v.y * 0.5 + 0.5) * chipH).toFixed(1)}px`;
      }

      // --- scale bar: pixels per millimetre at the orbit focus depth ---
      const hostH = root.parentElement?.clientHeight ?? 0;
      let pxPerMm = 0;
      if (hostH > 0) {
        if (cam.isOrthographicCamera || cam.top !== undefined) {
          const span = Math.abs((cam.top ?? 1) - (cam.bottom ?? -1));
          if (span > 0) pxPerMm = hostH / span;
        } else if (cam.fov) {
          const focus = scene.focus;
          const dist = focus
            ? Math.hypot(eye[0]! - focus.x, eye[1]! - focus.y, eye[2]! - focus.z)
            : Math.hypot(eye[0]!, eye[1]!, eye[2]!);
          const worldPerPx = (2 * Math.max(dist, 1e-6) * Math.tan((cam.fov * Math.PI) / 360)) / hostH;
          if (worldPerPx > 0) pxPerMm = 1 / worldPerPx;
        }
      }
      if (pxPerMm > 0 && Number.isFinite(pxPerMm)) {
        // Fixed bar, moving number (the user asked for exactly this): the bar is
        // always SCALE_BAR_PX long and the label states what that length is worth
        // in millimetres, two decimals.
        const label = `${(SCALE_BAR_PX / pxPerMm).toFixed(2)} mm`;
        if (textRef.current && textRef.current.textContent !== label) textRef.current.textContent = label;
        // Debug hooks: the sandbox probe reads these to prove the scale tracks
        // the camera (a screenshot alone cannot show that it re-ranged).
        const ppm = pxPerMm.toFixed(3);
        if (root.dataset.scale !== label) root.dataset.scale = label;
        if (root.dataset.ppm !== ppm) root.dataset.ppm = ppm;
      }
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);

  return React.createElement(
    'div',
    {
      ref: rootRef,
      // Above the canvas, below the annotation/measure capture layer (z-index 4/5).
      style: { position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 3, visibility: 'hidden' },
    },

    // Triad + scale bar in ONE plate, bottom-left. They answer the two halves of
    // the same question ("which way is up" / "how big is this"), so they read as
    // one instrument rather than two corner decorations.
    React.createElement(
      'div',
      {
        // data-corner is a debug hook (like data-scale/data-ppm): it lets the
        // sandbox probe measure THIS plate instead of guessing at the DOM.
        'data-corner': 'triad+scale',
        'data-region-id': 'viewport.cube-scale',
        style: {
          position: 'absolute', left: 6, bottom: 6, padding: '5px 9px 4px',
          // Stacked (triad on top, scale below): at a flattened 4:3 viewport the
          // side-by-side plate was as wide as a third of the viewport.
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
          ...PLATE, overflow: 'hidden',
        },
      },
      React.createElement(
        'svg',
        {
          // 6 units of margin on every side of the 66-unit drawing: the axis
          // letters sit at arm+7 (=33 from centre), i.e. exactly on the old edge,
          // so they spilled outside the plate. The padding is inside the viewBox,
          // so nothing can stick out and the arms keep their full length.
          width: 56, height: 56, viewBox: '-6 -6 78 78',
          style: { display: 'block' },
        },
        // Faces are painted in `projectCube`'s painter order (farthest first),
        // but the DOM order is fixed here; opacity carries the depth instead, so
        // the near face always reads as the near face.
        ...CUBE_FACES.map((face) => React.createElement('polygon', {
          key: `f${face.key}`,
          ref: (el: SVGPolygonElement | null) => { faceRefs.current.set(face.key, el); },
          'data-cube-face': face.key,
          points: `${PLATE_CX},${PLATE_CY} ${PLATE_CX},${PLATE_CY} ${PLATE_CX},${PLATE_CY} ${PLATE_CX},${PLATE_CY}`,
          fill: ink.color, fillOpacity: 0.16,
          stroke: ink.color, strokeWidth: 1.2, strokeLinejoin: 'round',
          opacity: 0,
          // The cube IS the control only when the caller allows a lookup; a
          // view-locked viewport keeps the cube as an orientation indicator.
          style: {
            cursor: props.onLook ? 'pointer' : 'default',
            pointerEvents: props.onLook ? 'auto' : 'none',
          },
          onClick: props.onLook ? () => props.onLook?.(face.key) : undefined,
        })),
        ...CUBE_FACES.map((face) => React.createElement('text', {
          key: `t${face.key}`,
          ref: (el: SVGTextElement | null) => { faceTextRefs.current.set(face.key, el); },
          'data-cube-label': face.key,
          x: PLATE_CX, y: PLATE_CY,
          fill: ink.color, fontSize: 9, fontWeight: 700,
          textAnchor: 'middle', dominantBaseline: 'middle',
          display: 'none',
          style: { paintOrder: 'stroke', stroke: ink.halo, strokeWidth: 2, pointerEvents: 'none' },
        }, tr(face.labelKey))),
      ),
      React.createElement(
        'div',
        { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 } },
        React.createElement('div', {
          ref: barRef,
          style: {
            width: SCALE_BAR_PX, height: 6,
            borderLeft: `2px solid ${ink.color}`, borderRight: `2px solid ${ink.color}`,
            borderBottom: `2px solid ${ink.color}`,
          },
        }),
        React.createElement('div', {
          ref: textRef,
          style: {
            fontSize: 10, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            color: ink.color, textShadow: `0 0 3px ${ink.halo}, 0 0 3px ${ink.halo}`,
          },
        }, '—'),
      ),
    ),

    // probe read-out chips, pinned to their world points. A removable chip
    // carries its × INSIDE the pill (flex row), so the control travels with the
    // world point and the chip's outer box/height stays the same as before.
    ...(props.labels ?? []).map((l) => React.createElement('div', {
      key: l.key,
      ref: (el: HTMLDivElement | null) => { chipRefs.current.set(l.key, el); },
      'data-label': l.key,
      style: {
        position: 'absolute', left: 0, top: 0, display: 'none',
        transform: 'translate(-50%, -155%)',
        borderRadius: 4, fontSize: 11, lineHeight: '15px', whiteSpace: 'nowrap',
        fontWeight: 600, background: T.chipStrong,
        border: `1px solid ${l.color}`, color: l.color, pointerEvents: 'none',
      },
    },
      React.createElement('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 2,
          padding: l.onRemove ? '1px 2px 1px 5px' : '1px 5px',
        },
      },
        React.createElement('span', null, l.text),
        l.onRemove
          ? React.createElement('button', {
            type: 'button',
            'data-label-delete': l.key,
            title: l.removeTitle ?? tr('ui.annot.remove'),
            'aria-label': l.removeTitle ?? tr('ui.annot.remove'),
            onPointerDown: (e: any) => e.stopPropagation(),
            onClick: (e: any) => { e.stopPropagation(); l.onRemove?.(); },
            ...btn({ variant: 'chip', size: 'xxs' }, {
              width: ANNOTATION_DELETE_PX, height: ANNOTATION_DELETE_PX,
              minWidth: 0, padding: 0, borderRadius: '50%', fontWeight: 700,
              color: l.color, border: `1px solid ${l.color}`, background: T.plate,
              boxShadow: T.shadowSm, pointerEvents: 'auto', flex: 'none',
            }),
          }, annotationDeleteIcon())
          : null,
      ),
    )),

    // reset view — top-right (the one clickable element in this layer)
    props.onReset
      ? React.createElement('button', {
        type: 'button',
        title: tr('ui.view.restoreTitle'),
        onClick: () => resetRef.current?.(),
        // A chip, by class: the corner overlay's only clickable element over a 3D
        // canvas used to be hand-painted (no hover, no focus ring). It takes the
        // STRIP shape and the same 6px inset as the left hand's chips, so the
        // viewport reads as two rails — left tools, right view recovery — instead
        // of a rail on one side and a lone pill on the other.
        ...btn({ variant: 'chip', size: 'sm', strip: true }, {
          position: 'absolute', right: 6, top: 6, pointerEvents: 'auto',
        }),
      }, tr('ui.view.restore'))
      : null,

    // caller-supplied chrome (the ground picker)
    props.chrome ?? null,
  );
}

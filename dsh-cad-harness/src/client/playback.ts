/** Panel playback views (M4R pillar B: visualization as a first-class citizen).
 *
 * - MotionPlaybackView: replays rigid-body / mechanism trajectories recorded by
 *   simulate_physics / simulate_motion (trajectory.json), with event markers.
 * - FluidPlaybackView: replays offline MPM frames (frames.json + frame .bin
 *   = Float32 pos[3N] ++ speed[N]) as a three.js Points cloud with speed
 *   coloring, over a transparent wall mesh.
 *
 * Both read the exact files the LLM reads — one artifact set, two consumers.
 */
import { FLUID_VERDICT_LABELS, t as tr } from './i18n.ts';
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { createFreeOrbit, type FreeOrbitControls } from './free-orbit';
import { ViewportOverlay, type OverlayScene } from './overlay';
import { fitBoxDistance, fitDistance } from './fit';
import { cameraUpFor, viewDirection, type AxisSnap, type StandardView } from './view-orientation';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { creaseLineGeometry } from './edges';
import { ANNOTATION_DELETE_PX, annotationDeleteCorner, annotationDeleteIcon } from './annotation-box';
import { buildGroundGrid, buildGroundGridRect } from './ground';
import { defaultBackgroundId, VIEWPORT_BACKGROUNDS } from './lighting';
import {
  applyBackground, attachStudioLights, aimShadowRig, backgroundFromHex, configureShadowRig, configureStudioRenderer,
} from './lighting';
import { withProject } from './project';
import { placementEuler } from './placement';
import { hintsFromCheck, planExplosion } from './explode';
import {
  resolveAssemblyPlan, resolveAssemblyTree,
  type AssemblyPlan, type AssemblyCheckReportLike, type AssemblyLevelPlan, type AssemblyTreePlan, type MotionPath,
  type ReportAssemblyLevel,
} from './assembly-path.ts';
import { groundPadding, type BenchGroundLayout, type BenchTable, type BenchTone } from './contract-bench';
import { disposeAssemblyTable, makeAssemblyTable } from './assembly-table';
import { sharedMeshCache } from './mesh-cache';
import type { ShotFrame, ShotStateFacts, ShotStateCallback, ShotCopySubject } from './shot-caption';
import { captureAxisSectionPlane, captureViewPose } from './view-pose-capture';
import { ANN_PALETTE, PART_PALETTE, SCENE, T } from './tokens.ts';
// The button primitive, aliased: this module has its own legacy `btn(active, color)`
// style helper for the transport row, and the two must not be confused.
import { btn as prim } from './controls.ts';
import { placardTexture, PLACARD_H, PLACARD_LIFT, PLACARD_W } from './part-placard';

/** Fixed height of the assembly transport bar below the canvas. The bench
 * reserves the same band, so clicking 装配 never changes the 3D canvas box. */
export const ASSEMBLY_BAR_HEIGHT_PX = 66;
import { isDarkTheme, resolveCssColor } from './theme.ts';
import { downloadAnimation, exportAnimation } from './anim-export';
import { runFacts, type RunEvent, type RunFact, type RunFacts, type RunKeyframe, type RunTone } from './run-facts';
import { buildRunChart, RunChart } from './run-chart';
import { ViewportRightRail } from './viewport-rail.tsx';
import { ViewportToolRail } from './viewport-tool-rail.tsx';
import { VIEWPORT_ACTIONS } from './viewport-actions';
import { downloadCanvasPng } from './capture';
import { useEscapeDismiss, usePopoverDismiss } from './popover';

// -------------------------------------------------------------- floor helpers

const _floorCorner = new THREE.Vector3();

/**
 * Lowest world-space z of an object's local box under its current transform.
 * Used by both the exploded and the assembly views so a move can never draw a
 * part below the fixed ground/table plane.
 */
function lowestZOfBox(box: THREE.Box3, mesh: THREE.Object3D): number {
  mesh.updateMatrix();
  let min = Infinity;
  for (let i = 0; i < 8; i++) {
    _floorCorner.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).applyMatrix4(mesh.matrix);
    if (_floorCorner.z < min) min = _floorCorner.z;
  }
  return min;
}

/** Lowest world z a raw box reaches at a given (display-space) pose. */
function lowestZOfPose(
  box: THREE.Box3,
  pos: THREE.Vector3,
  quat: THREE.Quaternion,
  scale: number,
): number {
  let min = Infinity;
  for (let i = 0; i < 8; i++) {
    _floorCorner.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).applyQuaternion(quat).multiplyScalar(scale).add(pos);
    if (_floorCorner.z < min) min = _floorCorner.z;
  }
  return min;
}

/**
 * Take a validated motion (real mm) into the view's display space. A uniform
 * display scale scales the whole trajectory, and only the twist axis point
 * also needs the scene offset (its direction is translation-invariant).
 */
function decorateMotionPath(motion: MotionPath, scale: number, offset: THREE.Vector3): MotionPath {
  return {
    ...motion,
    span: motion.span * scale,
    ...(typeof motion.unseatMm === 'number' ? { unseatMm: motion.unseatMm * scale } : {}),
    ...(motion.retract
      ? { retract: { axis: motion.retract.axis.clone(), distanceMm: motion.retract.distanceMm * scale } }
      : {}),
    ...(motion.twist
      ? {
          twist: {
            angleDeg: motion.twist.angleDeg,
            axisDir: motion.twist.axisDir.clone(),
            axisPoint: motion.twist.axisPoint.clone().multiplyScalar(scale).add(offset),
          },
        }
      : {}),
  };
}

// U21 follow-up: run artifacts are immutable; switching playback back and forth
// must not re-download the same part STLs. Shared with the version cache so the
// whole client cache is one 256 MB pool, not two.
const runMeshCache = sharedMeshCache;

// ---------------------------------------------------------------- scene plumbing

export interface SceneHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: FreeOrbitControls;
  fit: (center: THREE.Vector3, radius: number) => void;
  /** Re-apply the last fit (the "复原视图" control). */
  refit: () => void;
  /** Re-frame to a box, optionally keeping the user's current view direction. */
  frame: (center: THREE.Vector3, radius: number, keepDirection?: boolean) => void;
  /** Re-frame to a BOX (tight: corners, not a sphere), same direction rule. */
  frameBox: (box: THREE.Box3, keepDirection?: boolean) => void;
  /** Scene bounds captured after the meshes were built (world mm). */
  bounds: THREE.Box3 | null;
  /**
   * Record the scene bounds (floor height, grid). `tightGround` sizes the floor
   * and its grid to the box's own footprint; `ground` draws both on an explicit
   * work-site rectangle (parts layout + table) expanded by its padding. The
   * bench and assembly views use the same explicit rect so their sites match.
   */
  setBounds: (box: THREE.Box3, opts?: {
    tightGround?: boolean;
    ground?: { minX: number; maxX: number; minY: number; maxY: number; padding?: number };
  }) => void;
  /** Clip every part material with this plane (null restores full geometry). */
  setClip: (plane: THREE.Plane | null) => void;
  /** Snap the camera to a named view, same directions as the part viewport. */
  look: (view: StandardView | AxisSnap) => void;
  /** Recolour the crease overlays when the caller's ground changes. */
  setEdgeInk: (color: string) => void;
  dispose: () => void;
}

/**
 * Repaint the clear colour when the caller's ground changes.
 *
 * A rebuild would cost a fresh WebGL context and re-fit the camera, so a ground
 * change is one property assignment on the live scene.
 */
function useGround(sceneRef: React.MutableRefObject<SceneHandle | null>, background?: string): void {
  useEffect(() => {
    if (!sceneRef.current) return;
    const spec = backgroundFromHex(background ?? SCENE.groundPaper);
    applyBackground(sceneRef.current.scene, spec);
    // The crease ink is ground-dependent (dark ink disappears on midnight).
    // A ground change repaints the clear colour only; without this the lines
    // keep the ink of the ground they were built on.
    sceneRef.current.setEdgeInk(spec.ink === 'light' ? SCENE.edgeInkOnDark : SCENE.edgeInkOnLight);
  }, [background]);
}

export function createScene(
  mount: HTMLDivElement,
  background?: string,
  options?: { lockTopView?: boolean },
): SceneHandle | null {
  // No context → null, and the view says so; never throw through React.
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch {
    return null;
  }
  configureStudioRenderer(renderer);
  // The section control needs per-material clip planes; enabling it costs
  // nothing while no plane is assigned.
  renderer.localClippingEnabled = true;
  renderer.setSize(mount.clientWidth, mount.clientHeight || 420);
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const backgroundSpec = backgroundFromHex(background ?? SCENE.groundPaper);
  applyBackground(scene, backgroundSpec);
  const edgeInk = backgroundSpec.ink === 'light' ? SCENE.edgeInkOnDark : SCENE.edgeInkOnLight;
  const aspect = mount.clientWidth / (mount.clientHeight || 420);
  const camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 100_000);
  // Z-up, like the corpus and the version viewport: a run replayed with a Y-up
  // camera shows the mechanism lying on its side.
  camera.up.set(0, 0, 1);
  // Contract & assembly are a FLOOR PLAN: the view is locked straight down, the
  // camera can never roll, and both drag buttons only pan in the top plane.
  const topLocked = Boolean(options?.lockTopView);
  const TOP_DIR = new THREE.Vector3(0, 0, 1);
  // Same studio rig as the model viewport: a replay is looked at from every
  // angle too, and a world-fixed key left half of it in the dark.
  const studio = attachStudioLights(scene, camera);

  // Same post-processing chain as the part viewport: SSAO is what makes a groove
  // read as a groove rather than a bump, and the composer target carries 4× MSAA
  // because every composer pass otherwise loses the default framebuffer's AA.
  const drawSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  const composerTarget = new THREE.WebGLRenderTarget(drawSize.x, drawSize.y, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  const composer = new EffectComposer(renderer, composerTarget);
  const renderPass = new RenderPass(scene, camera);
  const ssaoPass = new SSAOPass(scene, camera, mount.clientWidth || 380, mount.clientHeight || 420);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(ssaoPass);
  composer.addPass(outputPass);
  composer.setSize(drawSize.x, drawSize.y);

  // Stock orbit: same navigation as the version viewport (see panel.ts /
  // free-orbit.ts). The replay views share this scene builder, so a run can be
  // turned over too; fit() restores the world-up along with the camera position.
  const { controls, dispose: disposeControls } = createFreeOrbit(camera, renderer.domElement, {
    target: new THREE.Vector3(),
    minDistance: 0,
    maxDistance: Infinity,
  });
  if (topLocked) {
    controls.noRotate = true;
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    // MIDDLE stays DOLLY and the wheel still zooms; neither rotates.
  }

  // Re-fit on resize while the camera is still ours: the viewport takes the
  // dock's leftover height, so opening a disclosure changes its shape.
  let userMoved = false;
  controls.addEventListener('start', () => { userMoved = true; });
  const onResize = () => {
    const w = mount.clientWidth;
    const h = mount.clientHeight || 420;
    renderer.setSize(w, h);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    composer.setSize(size.x, size.y);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Re-apply the SAME operation that framed it: a box fit must stay a box fit,
    // or a resize silently loosens a bench/machine back to its bounding sphere.
    if (!userMoved) {
      if (lastFitBox) frameBox(lastFitBox);
      else if (lastFit) fit(lastFit.center, lastFit.radius);
    }
  };
  window.addEventListener('resize', onResize);
  const ro = new ResizeObserver(onResize);
  ro.observe(mount);

  let disposed = false;
  let raf = 0;
  /** Where the shadow rig aims: the scene's current bounds. */
  const shadowCenter = new THREE.Vector3();
  let shadowRadius = 1;
  const loop = () => {
    if (disposed) return;
    controls.update();
    camera.updateMatrixWorld(true);
    aimShadowRig(studio, camera, shadowCenter, shadowRadius);
    composer.render();
    raf = requestAnimationFrame(loop);
  };
  loop();

  let lastFit: { center: THREE.Vector3; radius: number } | null = null;
  /** The last box fit, when the caller asked for one (see frameBox). */
  let lastFitBox: THREE.Box3 | null = null;
  let bounds: THREE.Box3 | null = null;
  // Viewing direction is fixed; the distance follows the viewport shape, which
  // is no longer a forced square (see fitDistance).
  const VIEW_DIR = new THREE.Vector3(1.6, 1.2, 1.8).normalize();
  const frame = (center: THREE.Vector3, radius: number, keepDirection = false) => {
    const r = Math.max(radius, 1);
    lastFit = { center: center.clone(), radius: r };
    lastFitBox = null;
    const dir = topLocked
      ? TOP_DIR.clone()
      : keepDirection
        ? camera.position.clone().sub(controls.target).normalize()
        : VIEW_DIR.clone();
    if (!Number.isFinite(dir.x) || dir.lengthSq() < 1e-9) dir.copy(topLocked ? TOP_DIR : VIEW_DIR);
    controls.target.copy(center);
    // World up is +Z (view-orientation.ts; the corpus is Z-up) except at the
    // poles, where +Y keeps lookAt defined — the same rule as look(). Never
    // leave a pole view with a parallel up: a refit would roll the top view.
    const up = cameraUpFor([dir.x, dir.y, dir.z]);
    camera.up.set(up[0], up[1], up[2]);
    camera.position.copy(center).addScaledVector(dir, fitDistance(camera, r));
    controls.minDistance = r * 0.2;
    controls.maxDistance = r * 12;
    controls.update();
  };
  const fit = (center: THREE.Vector3, radius: number) => frame(center, radius, false);
  // (fit clears the box memory — see frame())
  const frameBox = (box: THREE.Box3, keepDirection = false) => {
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    lastFit = { center: center.clone(), radius: Math.max(radius, 1) };
    const dir = topLocked
      ? TOP_DIR.clone()
      : keepDirection
        ? camera.position.clone().sub(controls.target).normalize()
        : VIEW_DIR.clone();
    if (!Number.isFinite(dir.x) || dir.lengthSq() < 1e-9) dir.copy(topLocked ? TOP_DIR : VIEW_DIR);
    // 6% margin: a corner exactly on the edge reads as a clipped part.
    const distance = fitBoxDistance(camera, box, dir) * 1.06;
    lastFitBox = box.clone();
    controls.target.copy(center);
    const up = cameraUpFor([dir.x, dir.y, dir.z]);
    camera.up.set(up[0], up[1], up[2]);
    camera.position.copy(center).addScaledVector(dir, Math.max(distance, 1));
    controls.minDistance = Math.max(radius, 1) * 0.2;
    controls.maxDistance = Math.max(radius, 1) * 12;
    controls.update();
  };

  /**
   * Named views for the replay's view cube. The directions are the shared
   * `view-orientation` ones, so a cube click lands where the part viewport's
   * 视图 menu would; the pole rule (up switches to +Y) is the same function.
   */
  const look = (view: StandardView | AxisSnap) => {
    // A locked top view ignores every requested direction: no code path can
    // turn the floor plan away from the user.
    const direction = topLocked ? TOP_DIR.clone() : new THREE.Vector3(...viewDirection(view));
    const distance = Math.max(camera.position.distanceTo(controls.target), 1e-6);
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    const up = cameraUpFor([direction.x, direction.y, direction.z]);
    camera.up.set(up[0], up[1], up[2]);
    camera.lookAt(controls.target);
    controls.update();
  };

  let ground: THREE.Mesh | null = null;
  let groundGrid: THREE.LineSegments | null = null;
  let currentEdgeInk: string = edgeInk;

  /** Recolour every crease overlay; called when the caller's ground changes. */
  const setEdgeInk = (color: string) => {
    currentEdgeInk = color;
    scene.traverse((o) => {
      const line = o as THREE.LineSegments;
      if (!line.userData.playbackCrease) return;
      const mat = line.material as THREE.LineBasicMaterial | undefined;
      mat?.color.set(color);
    });
  };

  /**
   * Add the floor, the shadow rig and the crease overlay.
   *
   * This used to be the part viewport's private look. The replay views show the
   * same geometry and were judged "flat" for exactly the same reason: no
   * occlusion and no place for the part to stand. The floor is world-horizontal
   * (a replay is not a turntable; the run has its own coordinates) and the key
   * light is aimed at the scene centre every frame in the render loop.
   */
  const decorate = (
    box: THREE.Box3,
    tightGround = false,
    groundSpec?: { minX: number; maxX: number; minY: number; maxY: number; padding?: number },
  ) => {
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1);
    shadowCenter.copy(center);
    shadowRadius = radius;

    if (!ground) {
      ground = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShadowMaterial({ color: SCENE.shadowInk, opacity: 0.26 }),
      );
      ground.name = 'playback-ground';
      ground.receiveShadow = true;
      scene.add(ground);
    }
    const span = Math.max(box.getSize(new THREE.Vector3()).x, box.getSize(new THREE.Vector3()).y);
    const size = tightGround ? Math.max(span * 1.35, 10) : Math.max(radius * 6, 10);
    const groundZ = box.min.z - Math.max(radius * 0.001, 0.001);
    let groundCenterX = center.x;
    let groundCenterY = center.y;
    let groundWidth = size;
    let groundDepth = size;
    let rectangular = false;
    if (groundSpec) {
      const pad = Math.max(0, groundSpec.padding ?? 0);
      const minX = groundSpec.minX - pad;
      const maxX = groundSpec.maxX + pad;
      const minY = groundSpec.minY - pad;
      const maxY = groundSpec.maxY + pad;
      groundWidth = Math.max(maxX - minX, 1e-3);
      groundDepth = Math.max(maxY - minY, 1e-3);
      groundCenterX = (minX + maxX) / 2;
      groundCenterY = (minY + maxY) / 2;
      rectangular = true;
    }
    ground.scale.set(groundWidth, groundDepth, 1);
    ground.position.set(groundCenterX, groundCenterY, groundZ);
    // Test hooks: the sandbox asserts that the floor really is the assembly's
    // lowest point (a floor measured before the pose floated the model, 2026-12-09).
    (mount as unknown as { __groundZ?: number }).__groundZ = ground.position.z;
    // The acceptance walks the scene to prove nothing renders below the floor.
    (mount as unknown as { __scene?: THREE.Scene }).__scene = scene;
    (mount as unknown as { __boundsMinZ?: number }).__boundsMinZ = box.min.z;

    if (groundGrid) {
      scene.remove(groundGrid);
      groundGrid.geometry.dispose();
      (groundGrid.material as THREE.Material).dispose();
    }
    // buildGroundGrid(r) draws a 6r square; tightGround wants ~1.3 × the
    // footprint. Explicit work sites get a rectangular grid exactly covering
    // the site + padding.
    groundGrid = rectangular
      ? buildGroundGridRect(groundWidth, groundDepth, 12)
      : buildGroundGrid(tightGround ? span * 0.22 : radius, 12);
    groundGrid.name = 'playback-ground-grid';
    groundGrid.position.set(groundCenterX, groundCenterY, ground.position.z + Math.max(radius * 0.0008, 0.0005));
    (groundGrid.material as THREE.LineBasicMaterial).opacity = 0.38;
    scene.add(groundGrid);

    configureShadowRig(studio, radius);

    // Every loaded part participates: it casts onto the floor, receives its
    // neighbours' shadows, and gets its own crease overlay as a child (so the
    // lines follow a moving part without per-frame matrix work).
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!(mesh as unknown as { isMesh?: boolean }).isMesh || mesh === ground) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const seeThrough = mats.some((m) => m.transparent && (m.opacity ?? 1) < 0.3);
      mesh.castShadow = !seeThrough;
      mesh.receiveShadow = true;
      if (mesh.userData.playbackCreases) return;
      mesh.userData.playbackCreases = true;
      // A 16% ghost wall is a boundary, not a surface: creasing it would draw a
      // wireframe box over the particles. Parts translucent enough to see
      // through (fixed bodies at 45%) still keep their creases.
      if (seeThrough) return;
      if (!mesh.geometry?.getAttribute('position')) return;
      const creases = creaseLineGeometry(mesh.geometry, 24);
      const position = creases.getAttribute('position');
      if (!position || position.count === 0) {
        creases.dispose();
        return;
      }
      const line = new THREE.LineSegments(creases, new THREE.LineBasicMaterial({
        color: currentEdgeInk, transparent: true, opacity: 0.34, depthWrite: false,
      }));
      line.name = 'playback-creases';
      line.userData.playbackCrease = true;
      mesh.add(line);
    });
  };

  const setClip = (plane: THREE.Plane | null) => {
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!(mesh as unknown as { isMesh?: boolean }).isMesh || mesh === ground) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        const m = mat as THREE.MeshStandardMaterial;
        m.clippingPlanes = plane ? [plane] : [];
        m.clipShadows = true;
        m.needsUpdate = true;
      }
    });
  };

  // Sandbox/test hooks: the same names the part viewport exposes. The playback
  // assertions otherwise have no way to tell a composed frame from a plain
  // `renderer.render` call.
  const host = mount as unknown as {
    __renderer?: THREE.WebGLRenderer;
    __scene?: THREE.Scene;
    __camera?: THREE.Camera;
    __controls?: FreeOrbitControls;
    __ssaoPass?: SSAOPass;
    __studio?: unknown;
  };
  host.__renderer = renderer;
  host.__scene = scene;
  host.__camera = camera;
  host.__controls = controls;
  host.__ssaoPass = ssaoPass;
  host.__studio = studio;

  return {
    renderer,
    scene,
    camera,
    controls,
    fit,
    frame,
    frameBox,
    get bounds() { return bounds; },
    setBounds: (box: THREE.Box3, opts?: {
      tightGround?: boolean;
      ground?: { minX: number; maxX: number; minY: number; maxY: number; padding?: number };
    }) => { bounds = box.clone(); decorate(box, Boolean(opts?.tightGround), opts?.ground); },
    setClip,
    look,
    setEdgeInk,
    // Recomputed from the camera's live aspect, so 复原 also repairs the frame
    // after the dock (or an open disclosure) changed the viewport's shape.
    refit: () => { if (lastFitBox) frameBox(lastFitBox); else if (lastFit) fit(lastFit.center, lastFit.radius); },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(raf);
      disposeControls();
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      composer.dispose();
      if (ground) {
        ground.geometry.dispose();
        (ground.material as THREE.Material).dispose();
        ground = null;
      }
      if (groundGrid) {
        groundGrid.geometry.dispose();
        (groundGrid.material as THREE.Material).dispose();
        groundGrid = null;
      }
      renderer.dispose();
      // Release the context now rather than at GC: the browser caps live
      // contexts, and switching between runs/versions would exhaust it.
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    },
  };
}

/** blue → cyan → green → yellow → red, t in [0,1] */
function speedColor(t: number): [number, number, number] {
  const stops: [number, number, number][] = [
    [0.16, 0.32, 0.9], [0.1, 0.8, 0.9], [0.2, 0.85, 0.3], [0.98, 0.85, 0.2], [0.9, 0.15, 0.1],
  ];
  const x = Math.min(0.999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = stops[i]!;
  const b = stops[i + 1] ?? a;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

const btn = (active = false, color = T.active): React.CSSProperties => ({
  cursor: 'pointer', borderRadius: 6, padding: '2px 10px', fontSize: 12,
  // `color` is explicit: the host's dark mode inherits a light body colour, and a
  // plate without an ink made every transport button unreadable.
  color: T.ink,
  border: active ? `2px solid ${color}` : `1px solid ${T.line}`,
  background: active ? T.activeSoft : T.plate,
});

const PlaybackFrame: React.FC<{
  mountRef: React.RefObject<HTMLDivElement>;
  /** Key numbers + what they mean, above the transport row. */
  data?: React.ReactNode;
  /** Transport/settings/timeline and the always-visible export actions. */
  controls?: React.ReactNode[];
  /** Render this instead of the 3D viewport (e.g. no WebGL) but keep data/transport. */
  fallback?: React.ReactNode;
  /** Short dock: hide secondary rows so the 3D viewport keeps room. */
  compact?: boolean;
  /** No function bar: every control already lives inside the viewport (static preview). */
  hideBar?: boolean;
  /** Live scene for the corner overlays (view cube + scale bar + reset). */
  getScene?: () => OverlayScene | null;
  onReset?: () => void;
  /** Snap to a named view when a cube face is clicked. */
  onLook?: (view: StandardView | AxisSnap) => void;
  /** Current ground preset id (null = follow the theme), for the 背景 menu. */
  backgroundId?: string | null;
  /** Pick a ground preset; without it the 背景 chip is not offered at all. */
  onPickBackground?: (id: string | null) => void;
  /** Drawn above the canvas, inside the viewport box (annotation boxes, hints). */
  overlay?: React.ReactNode;
  /** Extra chip(s) in the right rail, after 视图/背景 (e.g. the 零件 chip). */
  railExtra?: React.ReactNode;
  /** Omit the 视图 chip (the assembly view is a locked top view). */
  hideViewMenu?: boolean;
  /**
   * Give the function bar a fixed height below the canvas and let each row
   * scroll horizontally rather than wrap. The bench reserves the same band, so
   * entering assembly does not resize/refit the 3D view under the parts.
   */
  barFixedHeight?: number;
}> = ({ mountRef, data, controls, fallback, compact, hideBar, getScene, onReset, onLook,
  backgroundId, onPickBackground, overlay, railExtra, hideViewMenu, barFixedHeight }) => {
  // The right rail (视图 / 背景 + optional extra chips) is shared with the
  // contract bench so the 零件 chip cannot drift in gap/size between views.
  const rightRail = !fallback
    ? React.createElement(ViewportRightRail, {
        hideView: hideViewMenu, backgroundId, onPickBackground, onLook, onReset, extra: railExtra,
      })
    : null;
  // The function region below the canvas takes exactly the height of its rows.
  // It has no fold and no fixed-height reservation: the old 132px bar left a
  // white block whenever 更多 was closed while taking the same viewport pixels
  // either way. Content changes still have to be stable — the data slot keeps
  // its height before the report lands, and controls always render.
  const keyOf = (el: React.ReactNode): string => String((el as any)?.key ?? '').replace(/^\.\$/, '');
  const items = React.Children.toArray(controls ?? []);
  const barItems = items.filter((el) => !keyOf(el).startsWith('sep-'));
  return React.createElement(
    'div',
    {
      'data-playback-frame': '1',
      'data-playback-compact': compact ? '1' : undefined,
      style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
    },
    React.createElement(
      'div',
      {
        'data-playback-viewport': '1',
        style: { flex: '1 1 auto', position: 'relative', minHeight: 0 },
      },
      fallback ?? React.createElement('div', { ref: mountRef, style: { position: 'absolute', inset: 0 } }),
      overlay ?? null,
      // No `onReset` on the overlay: 复原 is the view menu's footer, exactly like
      // the part viewport. The rail below owns the corner now.
      !fallback && getScene && React.createElement(ViewportOverlay, { getScene, onLook }),
      rightRail,
    ),
    !hideBar && React.createElement(
      'div',
      {
        'data-region-id': 'viewport.playback.bar',
        'data-playback-bar': '1',
        style: {
          flex: '0 0 auto', minHeight: 0,
          ...(barFixedHeight ? {
            height: barFixedHeight, boxSizing: 'border-box', overflow: 'hidden',
          } : { overflow: 'visible' }),
          display: 'flex', flexDirection: 'column', gap: 2,
          paddingTop: 4, paddingBottom: 6, borderTop: `1px solid ${T.border}`,
        },
      },
      // Reserve the data row so the first report arriving does not resize the
      // viewport (which would re-fit the camera under the reader).
      React.createElement('div', {
        'data-playback-data-slot': '1',
        style: {
          flex: 'none', minHeight: 20,
          ...(barFixedHeight ? { overflowX: 'auto', overflowY: 'hidden' } : {}),
        },
      }, data ?? null),
      // Row wrapper: `groupEl` uses `flex: 1 1 260px`, which is a WIDTH basis.
      // Left directly in the column it became a 260px-tall item and overflowed.
      React.createElement('div', {
        style: {
          display: 'flex', flexWrap: barFixedHeight ? 'nowrap' : 'wrap',
          alignItems: 'center', gap: 6, minWidth: 0, flex: 'none',
          ...(barFixedHeight ? { overflowX: 'auto', overflowY: 'hidden' } : {}),
        },
      }, ...barItems),
    ),
  );
};

// ---------------------------------------------------------------- motion playback

interface TrajectoryJson {
  kind: 'motion' | 'physics';
  durationSec: number;
  /**
   * The floor the physics run DECLARED (mm, z-up). Present only for runs solved
   * against a ground plane: the player then puts its grid there instead of
   * guessing one from the sampled poses — and a part that dipped below it stays
   * visible as penetration instead of dragging the floor down with it.
   */
  groundZ?: number;
  trajectory: {
    times: number[];
    parts: { name: string; bodyType: string; frames: number[][] }[];
    events: { timeSec: number; label: string }[];
  };
}

/** One committed annotation box, in the viewport's CSS-pixel frame. */
interface AnnBox { x0: number; y0: number; x1: number; y1: number; color: string }

const ANN_COLORS = [...ANN_PALETTE];

/**
 * Bake the boxes into a COPY of the canvas, in device pixels.
 *
 * A box is screen-space (a rect), so this works in a playback view where the
 * picking machinery (raycast into the animated solids) is not wired up. The copy
 * matters: stroking the live canvas would smear the boxes across the next frames.
 */
const bakeBoxes = (src: HTMLCanvasElement, boxes: AnnBox[], rect: { width: number; height: number }): HTMLCanvasElement => {
  if (boxes.length === 0) return src;
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const g = out.getContext('2d');
  if (!g) return src;
  g.drawImage(src, 0, 0);
  const sx = out.width / Math.max(1, rect.width);
  const sy = out.height / Math.max(1, rect.height);
  g.lineWidth = Math.max(2, out.width / 300);
  for (const b of boxes) {
    g.strokeStyle = resolveCssColor(b.color);
    g.strokeRect(
      Math.min(b.x0, b.x1) * sx, Math.min(b.y0, b.y1) * sy,
      Math.abs(b.x1 - b.x0) * sx, Math.abs(b.y1 - b.y0) * sy,
    );
  }
  return out;
};

/** The drag/commit layer: `pointer-events` only while annotating, so orbiting is
 *  never stolen by an invisible sheet. */
const annotateLayer = (opts: {
  on: boolean;
  boxes: AnnBox[];
  drag: AnnBox | null;
  onStart: (x: number, y: number) => void;
  onMove: (x: number, y: number) => void;
  onEnd: () => void;
  onCancel: () => void;
  onRemove: (index: number) => void;
}): React.ReactNode => React.createElement(
  'div',
  {
    'data-annotate-layer': '1',
    style: { position: 'absolute', inset: 0, cursor: opts.on ? 'crosshair' : 'default', pointerEvents: opts.on ? 'auto' : 'none', zIndex: 3 },
    onPointerDown: (e: any) => {
      if (!opts.on) return;
      // Only the primary button; a right/middle press must not start a box
      // whose context menu then swallows the matching pointerup.
      if (e.button !== 0) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      // Start FIRST, capture second: setPointerCapture throws on a pointer id that
      // is not active (a dispatched/synthetic pointer, or a stylus that already
      // lifted), and it used to abort the handler before the box existed.
      opts.onStart(e.clientX - r.left, e.clientY - r.top);
      try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* not a live pointer */ }
    },
    onPointerMove: (e: any) => {
      if (!opts.on) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      // No `opts.drag` guard here: state updates are batched, so a fast drag can
      // deliver move before the re-render that sets `drag`. The parent's updater
      // is the one place that knows whether a drag is in progress.
      opts.onMove(e.clientX - r.left, e.clientY - r.top);
    },
    onPointerUp: () => { if (opts.on) opts.onEnd(); },
    // A cancelled / lost-capture gesture never reaches pointerup. Drop the
    // dashed preview instead of leaving a box that is neither committed nor
    // clearable (清除 only knows `boxes`).
    onPointerCancel: () => { if (opts.on) opts.onCancel(); },
    onLostPointerCapture: () => { if (opts.on) opts.onCancel(); },
  },
  ...opts.boxes.map((b, i) => React.createElement('div', {
    key: `b${i}`, 'data-annotate-box': String(i),
    style: {
      position: 'absolute', left: Math.min(b.x0, b.x1), top: Math.min(b.y0, b.y1),
      width: Math.abs(b.x1 - b.x0), height: Math.abs(b.y1 - b.y0),
      border: `2px solid ${b.color}`, pointerEvents: 'none', borderRadius: 2,
    },
  })),
  // Each box owns a × at the inside corner nearest its release point (x1, y1):
  // clearing one box stays on the box instead of a toolbar action.
  ...opts.boxes.map((b, i) => {
    const at = annotationDeleteCorner(b, { x: b.x1, y: b.y1 });
    return React.createElement('button', {
      key: `x${i}`, type: 'button', 'data-annotate-delete': String(i),
      title: tr('ui.annot.remove'), 'aria-label': tr('ui.annot.remove'),
      onPointerDown: (e: any) => e.stopPropagation(),
      onPointerUp: (e: any) => e.stopPropagation(),
      onClick: (e: any) => { e.stopPropagation(); opts.onRemove(i); },
      ...prim({ variant: 'chip', size: 'xxs' }, {
        position: 'absolute', left: `${at.left}px`, top: `${at.top}px`,
        width: ANNOTATION_DELETE_PX, height: ANNOTATION_DELETE_PX,
        minWidth: 0, padding: 0, borderRadius: '50%', fontWeight: 700,
        color: b.color, border: `1px solid ${b.color}`, background: T.plate,
        boxShadow: T.shadowSm, pointerEvents: 'auto',
      }),
    }, annotationDeleteIcon());
  }),
  opts.on && opts.drag ? React.createElement('div', {
    'data-annotate-drag': '1',
    style: {
      position: 'absolute', left: Math.min(opts.drag.x0, opts.drag.x1), top: Math.min(opts.drag.y0, opts.drag.y1),
      width: Math.abs(opts.drag.x1 - opts.drag.x0), height: Math.abs(opts.drag.y1 - opts.drag.y0),
      border: `2px dashed ${opts.drag.color}`, pointerEvents: 'none',
    },
  }) : null,
);

const PART_COLORS = [...PART_PALETTE];

/**
 * Colour for a part: the manifest's `color` when it declared one, else the
 * positional palette (unchanged — a manifest without colours looks exactly as
 * it did before). FIXED bodies stay grey: they were the ghosted reference, and
 * a manifest colour there would read as "this part is highlighted".
 */
export function partColor(name: string, index: number, fixed: boolean, declared?: Record<string, string>): string {
  if (fixed) return SCENE.fixed;
  return declared?.[name] ?? PART_COLORS[index % PART_COLORS.length]!;
}

// ---------------------------------------------------------------- run data / timeline

const toneColor = (tone?: RunTone): string =>
  tone === 'ok' ? T.ok : tone === 'bad' ? T.danger : tone === 'warn' ? T.warn : T.muted;

const factChip = (f: RunFact, key: number) => React.createElement(
  'span',
  {
    key,
    title: f.title,
    style: {
      display: 'inline-flex', alignItems: 'baseline', gap: 3, fontSize: 10,
      color: T.soft, background: T.ground, border: `1px solid ${T.border}`,
      borderRadius: 8, padding: '2px 6px', whiteSpace: 'nowrap',
    },
  },
  React.createElement('span', { style: { color: T.muted } }, f.label),
  React.createElement('b', { style: { color: toneColor(f.tone), fontWeight: 600 } }, f.value),
);

/** The first thing a human should read: verdict, the five numbers that support
 * it, and one sentence saying what to look at. The detailed table stays in 报告. */
function RunDataStrip(props: {
  facts: RunFacts;
  onSeek: (timeSec: number) => void;
  compact?: boolean;
  /**
   * One line for the fixed playback bar: headline + three facts + the one-line
   * summary, with the summary ellipsised. The old two-row strip (facts, then a
   * summary row) cost 16px that the bar could not spare at 380px.
   */
  dense?: boolean;
}): React.ReactElement {
  if (props.dense) {
    return React.createElement(
      'div',
      {
        'data-region-id': 'viewport.playback.data',
        'data-playback-data': '1',
        style: {
          display: 'flex', gap: 5, alignItems: 'center', minWidth: 0,
          paddingTop: 4, borderTop: `1px solid ${T.border}`,
        },
      },
      React.createElement('span', {
        style: {
          fontSize: 10, fontWeight: 700, color: toneColor(props.facts.tone), flex: 'none',
          border: `1px solid ${toneColor(props.facts.tone)}`, borderRadius: 9, padding: '1px 7px',
        },
      }, props.facts.headline),
      ...props.facts.facts.slice(0, 3).map((f, i) => factChip(f, i)),
      React.createElement('span', {
        'data-run-summary': '1',
        title: props.facts.summary,
        style: {
          flex: '1 1 auto', minWidth: 0, fontSize: 11, color: T.soft, lineHeight: 1.3,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        },
      }, props.facts.summary),
    );
  }
  return React.createElement(
    'div',
    {
      'data-region-id': 'viewport.playback.data',
      'data-playback-data': '1',
      style: { display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 4, borderTop: `1px solid ${T.border}` },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' } },
      React.createElement('span', {
        style: {
          fontSize: 10, fontWeight: 700, color: toneColor(props.facts.tone),
          border: `1px solid ${toneColor(props.facts.tone)}`, borderRadius: 9, padding: '1px 7px',
        },
      }, props.facts.headline),
      ...(props.compact ? props.facts.facts.slice(0, 3) : props.facts.facts).map((f, i) => factChip(f, i)),
    ),
    React.createElement('div', {
      'data-run-summary': '1',
      // Always one line: a wrapped sentence is a second row of chrome paid for
      // by the viewport. The full text stays in the tooltip/report tab.
      title: props.facts.summary,
      style: {
        fontSize: 11, color: T.soft, lineHeight: 1.3,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      },
    }, props.facts.summary),
  );
}

/** Keyframe renders already stored by the run — the strip is just their index.
 * The filename rule is the host's: frame_<step:5>_<label sanitised>.png. */
export function RunKeyframeStrip(props: {
  runId: string;
  keyframes: RunKeyframe[];
  activeIndex?: number;
  onPick?: (index: number) => void;
  compact?: boolean;
}): React.ReactElement | null {
  if (!Array.isArray(props.keyframes) || props.keyframes.length === 0) return null;
  const imgHeight = props.compact ? 46 : 58;
  return React.createElement(
    'div',
    { 'data-keyframe-strip': '1', style: { display: 'flex', gap: 6, overflowX: 'auto', padding: '2px 0 4px', alignItems: 'flex-start' } },
    ...props.keyframes.map((k, i) => {
      const safe = k.label.replace(/[^A-Za-z0-9\u4e00-\u9fff]+/g, '_').slice(0, 24);
      const name = `frame_${String(k.step ?? 0).padStart(5, '0')}_${safe}.png`;
      const active = props.activeIndex === i;
      return React.createElement(
        'button',
        {
          key: i, type: 'button', title: `${k.label} @ ${k.timeSec.toFixed(3)}s`,
          onClick: () => props.onPick?.(i),
          style: {
            flex: '0 0 auto', width: props.compact ? 82 : 96, padding: 2, cursor: 'pointer',
            border: `2px solid ${active ? T.accent : T.border}`, borderRadius: 5,
            background: active ? T.accentSoft : T.plate, textAlign: 'left',
          },
        },
        React.createElement('img', {
          src: withProject(`/api/cad/run/image?id=${encodeURIComponent(props.runId)}&name=${encodeURIComponent(name)}`),
          alt: k.label,
          onError: (e: React.SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.visibility = 'hidden'; },
          style: { width: '100%', height: imgHeight, objectFit: 'cover', borderRadius: 3, background: T.ground, display: 'block' },
        }),
        React.createElement('div', {
          style: { fontSize: 9, color: active ? T.ink : T.soft, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
        }, k.label),
        React.createElement('div', { style: { fontSize: 9, color: T.muted } }, `t=${k.timeSec.toFixed(2)}s`),
      );
    }),
  );
}

/** A real timeline instead of a 14px tick strip: keyframe diamonds (click to
 * pause there), coloured event ticks, a playhead, and click-to-seek anywhere. */
function RunTimeline(props: {
  times: number[];
  events: RunEvent[];
  keyframes: RunKeyframe[];
  timeSec: number;
  onSeek: (timeSec: number) => void;
  onKeyframe: (index: number) => void;
}): React.ReactElement {
  const tMax = props.times[props.times.length - 1] ?? 1;
  const pct = (t: number): string => `${Math.max(0, Math.min(100, (t / (tMax || 1)) * 100))}%`;
  const seekAt = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const f = (clientX - r.left) / Math.max(1, r.width);
    props.onSeek(Math.max(0, Math.min(tMax, f * tMax)));
  };
  // Click AND drag: this bar replaces the range input, so it has to behave like
  // one. Pointer capture keeps the drag alive when the pointer leaves the bar.
  const dragging = React.useRef(false);
  return React.createElement(
    'div',
    {
      'data-run-timeline': '1',
      // Seek FIRST, capture second: `setPointerCapture` throws NotFoundError for a
      // pointer id the browser never registered (a synthetic event, or a wheel
      // click), and doing it first aborted the seek it was meant to support.
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        const el = e.currentTarget as HTMLElement;
        seekAt(e.clientX, el);
        dragging.current = true;
        try { el.setPointerCapture?.(e.pointerId); } catch { /* not a live pointer */ }
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!dragging.current) return;
        seekAt(e.clientX, e.currentTarget as HTMLElement);
      },
      onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
        dragging.current = false;
        try { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* never captured */ }
      },
      onPointerCancel: () => { dragging.current = false; },
      style: { position: 'relative', height: 22, width: '100%', cursor: 'crosshair', marginTop: 0, touchAction: 'none' },
    },
    React.createElement('div', { style: { position: 'absolute', left: 0, right: 0, top: 10, height: 2, background: T.line } }),
    ...props.keyframes.map((k, i) => React.createElement('button', {
      key: `kf-${i}`, type: 'button', title: tr('playback.keyframeAt', { label: k.label, time: k.timeSec.toFixed(3) }),
      onClick: (e: React.MouseEvent) => { e.stopPropagation(); props.onKeyframe(i); },
      style: {
        position: 'absolute', left: pct(k.timeSec), top: 6, width: 8, height: 8, padding: 0,
        border: `1px solid ${T.white}`, background: T.accent, transform: 'translateX(-50%) rotate(45deg)',
        cursor: 'pointer',
      },
    })),
    ...props.events.slice(0, 40).map((ev, i) => React.createElement('button', {
      key: `ev-${i}`, type: 'button', title: ev.label,
      onClick: (e: React.MouseEvent) => { e.stopPropagation(); props.onSeek(ev.timeSec); },
      style: {
        position: 'absolute', left: pct(ev.timeSec), top: 3, width: 3, height: 16, padding: 0,
        border: 0, borderRadius: 1, background: toneColor(ev.tone), transform: 'translateX(-50%)',
        cursor: 'pointer',
      },
    })),
    React.createElement('div', {
      style: {
        position: 'absolute', left: pct(props.timeSec), top: 1, width: 2, height: 20,
        background: T.ink, transform: 'translateX(-50%)', pointerEvents: 'none',
      },
    }),
  );
}

/** Child-index path from a root, and the matching node in a structured clone. */
function childPath(root: THREE.Object3D, target: THREE.Object3D): number[] {
  const path: number[] = [];
  let cur: THREE.Object3D | null = target;
  while (cur && cur !== root) {
    const parent: THREE.Object3D | null = cur.parent;
    if (!parent) return [];
    path.unshift(parent.children.indexOf(cur));
    cur = parent;
  }
  return path;
}

function atPath(root: THREE.Object3D, path: number[]): THREE.Object3D | null {
  let cur: THREE.Object3D | null = root;
  for (const index of path) {
    if (!cur) return null;
    cur = cur.children[index] ?? null;
  }
  return cur;
}

/**
 * Export renders into this long-lived offscreen renderer. Creating and tearing
 * down a WebGL context on every export click made the browser's compositor
 * hiccup; one context, created during playback setup, keeps export off the live
 * viewport's critical path.
 */
let exportRenderer: THREE.WebGLRenderer | null = null;
function getExportRenderer(): THREE.WebGLRenderer | null {
  if (exportRenderer) return exportRenderer;
  try {
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    configureStudioRenderer(r);
    r.localClippingEnabled = true;
    exportRenderer = r;
    return r;
  } catch {
    return null;
  }
}

/** Imperative service the fixed details pane uses for GIF/WebM export. */
export interface PlaybackExportApi {
  runId: string;
  exportFormat: (format: 'gif' | 'webm', onProgress?: (done: number, total: number) => void) => Promise<void>;
}

export function MotionPlaybackView(props: {
  /** The run this playback belongs to — every artifact is addressed by run id. */
  runId: string;
  /** The run's own report (already fetched by the panel); drives the data strip. */
  report?: unknown;
  /** The run's verdict (pass/check/fail) for the badge. */
  status?: string;
  /** Ground colour (hex); the caller owns the choice — see lighting.ts. */
  background?: string;
  /** Ground preset id for the 背景 menu (null = follow the theme). */
  backgroundId?: string | null;
  /** Pick a ground preset; the panel owns the choice and its persistence. */
  onPickBackground?: (id: string | null) => void;
  /** part name → #rrggbb from the assembly manifest (identity, not decoration). */
  partColors?: Record<string, string>;
  onScreenshot?: ShotStateCallback;
  /** Export service for the details 「导出」 tab; the viewport bar no longer has export controls. */
  exportApiRef?: React.MutableRefObject<PlaybackExportApi | null>;
}): React.ReactElement {
  const [traj, setTraj] = useState<TrajectoryJson | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [meshesVersion, setMeshesVersion] = useState(0);
  const [kfIdx, setKfIdx] = useState(-1);
  const [pauseAtKf, setPauseAtKf] = useState(false);
  const [hiddenParts, setHiddenParts] = useState<Set<string>>(() => new Set());
  const [section, setSection] = useState<{ on: boolean; axis: 'x' | 'y' | 'z'; frac: number; flip: boolean }>(
    { on: false, axis: 'x', frac: 0.5, flip: false },
  );
  const [measureOn, setMeasureOn] = useState(false);
  const [measurePoints, setMeasurePoints] = useState(0);
  const [measureMm, setMeasureMm] = useState<number | null>(null);
  // Annotation boxes are per-view and stay across frames: a box drawn at t=0.30
  // marks a PLACE, and the screenshot label carries the frame it was read on.
  const [annotOn, setAnnotOn] = useState(false);
  const [boxes, setBoxes] = useState<AnnBox[]>([]);
  const [dragBox, setDragBox] = useState<AnnBox | null>(null);
  // Parts visibility and the analysis curves are overlays: they must not sit
  // in the fixed function bar or hold open a generic 更多 drawer.
  const [partsOpen, setPartsOpen] = useState(false);
  const [partsHot, setPartsHot] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  // The live drag lives in a ref as well: `onEnd` must COMMIT the box, and doing
  // that inside a setState updater is a side effect (React may drop or repeat it —
  // which is exactly how the first version lost every box).
  const dragBoxRef = useRef<AnnBox | null>(null);
  /** Drop an unfinished drag preview (cancel, lost capture, mode switch, blur). */
  const cancelBoxDrag = () => {
    if (!dragBoxRef.current) return;
    dragBoxRef.current = null;
    setDragBox(null);
  };
  // A preview only exists while annotation mode is on: leaving the mode used to
  // leave an interrupted drag's dashed box on screen with no clear control for it.
  useEffect(() => {
    if (!annotOn) cancelBoxDrag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotOn]);
  useEffect(() => {
    if (!annotOn) return;
    const onBlur = () => cancelBoxDrag();
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotOn]);
  const [compact, setCompact] = useState(false);
  const measurePointsRef = useRef<THREE.Vector3[]>([]);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const playStartRef = useRef(0);
  const mountRef = useRef<HTMLDivElement>(null);
  const partsPanelRef = useRef<HTMLDivElement>(null);
  const analysisPanelRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneHandle | null>(null);
  useGround(sceneRef, props.background);
  const meshesRef = useRef<{ name: string; mesh: THREE.Mesh }[]>([]);
  usePopoverDismiss(partsOpen, () => setPartsOpen(false), partsPanelRef);
  useEscapeDismiss(analysisOpen, () => setAnalysisOpen(false));

  // One run, one trajectory — no cross-kind fallback (that fallback was how the
  // old mode tabs silently showed a different subject than the selected version).
  useEffect(() => {
    let dead = false;
    setTraj(null);
    setErr(null);
    setFrameIdx(0);
    setKfIdx(-1);
    setHiddenParts(new Set());
    setPartsOpen(false);
    setAnalysisOpen(false);
    setSection((cur) => ({ ...cur, on: false }));
    setMeasureOn(false);
    setMeasurePoints(0);
    setMeasureMm(null);
    measurePointsRef.current = [];
    measureGroupRef.current = null;
    setPlaying(false);
    void (async () => {
      try {
        const res = await fetch(withProject(`/api/cad/run/trajectory?id=${encodeURIComponent(props.runId)}`));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as TrajectoryJson;
        if (dead) return;
        if (data?.trajectory?.parts?.length) setTraj(data);
        else setErr(tr('playback.noTrajectory'));
      } catch {
        if (!dead) setErr(tr('playback.noTrajectory'));
      }
    })();
    return () => { dead = true; };
  }, [props.runId]);

  // build the scene: one mesh per part, posed at frame 0
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !traj) return;
    const handle = createScene(mount, props.background);
    if (!handle) { setErr(tr('playback.webgl')); return; }
    sceneRef.current = handle;
    // Warm the offscreen export renderer while the viewport is loading, so the
    // first export click does not create a WebGL context under the user's eyes.
    void getExportRenderer();
    let dead = false;

    void (async () => {
      const group = new THREE.Group();
      handle.scene.add(group);
      const meshes: { name: string; mesh: THREE.Mesh }[] = [];
      const center = new THREE.Vector3();
      for (let i = 0; i < traj.trajectory.parts.length; i++) {
        const part = traj.trajectory.parts[i]!;
        try {
          const stlUrl = withProject(`/api/cad/run/stl?id=${encodeURIComponent(props.runId)}&part=${encodeURIComponent(part.name)}`);
          let buf = runMeshCache.get(stlUrl);
          if (!buf) {
            const res = await fetch(stlUrl);
            if (!res.ok) continue;
            buf = await res.arrayBuffer();
            runMeshCache.set(stlUrl, buf);
          }
          const geo = new STLLoader().parse(buf);
          geo.computeBoundingSphere();
          const fixed = part.bodyType === 'fixed';
          const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
            color: partColor(part.name, i, fixed, props.partColors),
            metalness: 0.1, roughness: 0.6,
            transparent: fixed, opacity: fixed ? 0.45 : 1,
          }));
          group.add(mesh);
          meshes.push({ name: part.name, mesh });
          const f = part.frames[0]!;
          center.add(new THREE.Vector3(f[0]!, f[1]!, f[2]!));
        } catch { /* missing part STL — skip it */ }
      }
      if (dead) return;
      meshesRef.current = meshes;
      if (meshes.length > 0) {
        // THE FLOOR IS THE WHOLE RUN, NOT ONE FRAME.
        //
        // A replay can fall: gravity runs drop the assembly until it lands. The
        // floor has to be the LOWEST POINT THE RUN EVER REACHES, or the parts sink
        // through it mid-run (2026-12-09, user: "地面应该接住这个装配体"). Frame 0
        // alone was wrong twice over — it floated the model (the parts were still
        // stacked at the origin) and it cannot contain any later pose.
        //
        // The union is computed from each part's GEOMETRY box transformed by each
        // frame's pose: cheap (parts × frames = a few hundred boxes, once per load)
        // and it does not need the scene to be posed frame by frame.
        const union = new THREE.Box3();
        const pose = new THREE.Matrix4();
        const quat = new THREE.Quaternion();
        const scaleOne = new THREE.Vector3(1, 1, 1);
        for (const { mesh, name } of meshes) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const local = mesh.geometry.boundingBox;
          const part = traj.trajectory.parts.find((p) => p.name === name);
          if (!local || !part) continue;
          for (const f of part.frames) {
            pose.compose(new THREE.Vector3(f[0]!, f[1]!, f[2]!),
              quat.set(f[3]!, f[4]!, f[5]!, f[6]!), scaleOne);
            union.union(local.clone().applyMatrix4(pose));
          }
        }
        // Frame 0 still has to be POSED for the first paint: the per-frame effect
        // owns that afterwards, but it runs a tick later than this measurement.
        for (const { mesh, name } of meshes) {
          const part = traj.trajectory.parts.find((p) => p.name === name);
          const f = part?.frames[0];
          if (!f) continue;
          mesh.position.set(f[0]!, f[1]!, f[2]!);
          mesh.quaternion.set(f[3]!, f[4]!, f[5]!, f[6]!);
        }
        group.updateMatrixWorld(true);
        const bounds = union.isEmpty() ? new THREE.Box3().setFromObject(group) : union;
        // A run that declared a ground is answered by that ground. Only fall back
        // to "lowest point the run reached" when there is nothing declared (motion
        // runs have no floor, so their lowest pose IS the reference plane).
        if (typeof traj.groundZ === 'number') bounds.min.z = traj.groundZ;
        const fitCenter = bounds.getCenter(new THREE.Vector3());
        const fitRadius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 1);
        handle.fit(fitCenter, fitRadius);
        handle.setBounds(bounds);
      }
      setMeshesVersion((v) => v + 1);
    })();

    return () => {
      dead = true;
      meshesRef.current = [];
      measureGroupRef.current = null;
      handle.dispose();
      sceneRef.current = null;
    };
  }, [traj]);

  const nFrames = traj?.trajectory.times.length ?? 0;
  const facts = React.useMemo(
    () => runFacts(traj?.kind ?? 'motion', props.report, props.status),
    [traj?.kind, props.report, props.status],
  );
  const keyframes = facts?.keyframes ?? [];
  const chart = React.useMemo(
    () => (traj ? buildRunChart(traj.kind, props.report) : null),
    [traj?.kind, props.report],
  );

  const frameAt = (time: number): number => {
    const times = traj?.trajectory.times ?? [];
    let best = 0;
    let bestDelta = Infinity;
    for (let i = 0; i < times.length; i++) {
      const d = Math.abs(times[i]! - time);
      if (d < bestDelta) { bestDelta = d; best = i; }
    }
    return best;
  };
  // Export the run as seen from the CURRENT camera. Deliberately client-side:
  // the panel owns the scene and the trajectory, so the file matches what the
  // user was looking at, and no host tool has to grow a renderer.
  /** The canvas the screenshot flow sends: current frame, annotation boxes baked in. */
  const captureFrame = (): HTMLCanvasElement => {
    const canvas = sceneRef.current!.renderer.domElement;
    const viewport = mountRef.current?.closest('[data-playback-viewport]') as HTMLElement | null;
    return bakeBoxes(canvas, boxes, {
      width: viewport?.clientWidth ?? canvas.clientWidth,
      height: viewport?.clientHeight ?? canvas.clientHeight,
    });
  };

  // Exported to the fixed details 「导出」 tab through an imperative handle. The
  // viewport's function bar is reserved for playback controls and no longer
  // carries export buttons (2026-12-20).
  const runExport = async (
    format: 'gif' | 'webm',
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> => {
    const handle = sceneRef.current;
    if (!handle || !traj) throw new Error('export: no trajectory');
    setPlaying(false);
    // Render into an OFFSCREEN renderer/scene. The live canvas, camera, lights
    // and mesh poses stay untouched for the whole export.
    const offscreen = getExportRenderer();
    if (!offscreen) throw new Error('export: no offscreen WebGL renderer');
    const exportScene = handle.scene.clone(true) as THREE.Scene;
    const liveCameraPath = childPath(handle.scene, handle.camera);
    const exportCamera = atPath(exportScene, liveCameraPath) as THREE.PerspectiveCamera | null;
    if (!exportCamera || !(exportCamera as unknown as { isPerspectiveCamera?: boolean }).isPerspectiveCamera) {
      throw new Error('export: no camera in the scene clone');
    }
    const exportMeshes = meshesRef.current.map(({ name, mesh }) => ({
      name,
      mesh: atPath(exportScene, childPath(handle.scene, mesh)) as THREE.Mesh | null,
    })).filter((entry): entry is { name: string; mesh: THREE.Mesh } => Boolean(entry.mesh));
    const { blob, extension } = await exportAnimation({
      renderer: offscreen,
      scene: exportScene,
      camera: exportCamera,
      meshes: exportMeshes,
      parts: traj.trajectory.parts,
      width: 560,
      height: 420,
      fps: 15,
      onProgress: onProgress ?? (() => {}),
    }, format);
    downloadAnimation(blob, props.runId, extension);
  };

  const exportFunctionRef = useRef(runExport);
  exportFunctionRef.current = runExport;
  const exportApiRef = props.exportApiRef;
  useEffect(() => {
    if (!exportApiRef) return;
    const api: PlaybackExportApi = {
      runId: props.runId,
      exportFormat: (format, onProgress) => exportFunctionRef.current(format, onProgress),
    };
    exportApiRef.current = api;
    return () => {
      if (exportApiRef.current === api) exportApiRef.current = null;
    };
  }, [exportApiRef, props.runId]);

  const seekTime = (time: number) => {
    setPlaying(false);
    setKfIdx(-1);
    setFrameIdx(frameAt(time));
  };
  const goKeyframe = (index: number) => {
    const kf = keyframes[index];
    if (!kf) return;
    setPlaying(false);
    setKfIdx(index);
    setFrameIdx(frameAt(kf.timeSec));
  };
  const keyframeFrames = React.useMemo(() => {
    const map = new Map<number, number>();
    keyframes.forEach((kf, i) => {
      const f = frameAt(kf.timeSec);
      if (!map.has(f)) map.set(f, i);
    });
    return map;
    // frameAt is derived from traj.trajectory.times; keyframes from props.report.
  }, [traj, keyframes]);

  // apply the current frame's poses to the meshes
  useEffect(() => {
    if (!traj) return;
    for (const part of traj.trajectory.parts) {
      const entry = meshesRef.current.find((x) => x.name === part.name);
      const f = part.frames[Math.min(frameIdx, part.frames.length - 1)];
      if (!entry || !f) continue;
      entry.mesh.position.set(f[0]!, f[1]!, f[2]!);
      entry.mesh.quaternion.set(f[3]!, f[4]!, f![5]!, f[6]!);
      entry.mesh.visible = !hiddenParts.has(part.name);
    }
  }, [traj, frameIdx, meshesVersion, hiddenParts]);

  // playback clock
  useEffect(() => {
    if (!playing || nFrames === 0) return;
    const iv = setInterval(() => setFrameIdx((i) => (i + 1) % nFrames), Math.max(16, 33 / speed));
    return () => clearInterval(iv);
  }, [playing, speed, nFrames]);

  // "play, but stop at the next keyframe": starting ON a keyframe must not stop
  // immediately, so the frame the play started from is exempt until the playhead
  // reaches the following keyframe.
  useEffect(() => {
    if (!playing || !pauseAtKf) return;
    const hit = keyframeFrames.get(frameIdx);
    if (hit !== undefined && frameIdx !== playStartRef.current) {
      setPlaying(false);
      setKfIdx(hit);
    }
  }, [frameIdx, playing, pauseAtKf, keyframeFrames]);

  const clearMeasure = () => {
    const handle = sceneRef.current;
    const group = measureGroupRef.current;
    if (handle && group) {
      handle.scene.remove(group);
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    }
    measureGroupRef.current = null;
    measurePointsRef.current = [];
    setMeasurePoints(0);
    setMeasureMm(null);
  };

  // Section cut: one world-space plane, applied to every part material. It is a
  // live clip (no capped face) — the honest label says so, and the exact
  // section/measurement tools remain the version viewport's job.
  useEffect(() => {
    const handle = sceneRef.current;
    if (!handle) return;
    if (!section.on) { handle.setClip(null); return; }
    const box = handle.bounds;
    if (!box) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const normal = new THREE.Vector3(
      section.axis === 'x' ? 1 : 0,
      section.axis === 'y' ? 1 : 0,
      section.axis === 'z' ? 1 : 0,
    ).multiplyScalar(section.flip ? -1 : 1);
    const point = center.clone();
    point[section.axis] += (section.frac - 0.5) * size[section.axis]!;
    handle.setClip(new THREE.Plane(normal, -normal.dot(point)));
  }, [section.on, section.axis, section.frac, section.flip, meshesVersion]);

  // A measurement is tied to the pose it was taken on; moving the playhead makes
  // it stale, so it is cleared rather than shown against a different frame.
  useEffect(() => { clearMeasure(); }, [frameIdx, measureOn]);

  useEffect(() => {
    const handle = sceneRef.current;
    if (!handle || !measureOn) return;
    const canvas = handle.renderer.domElement;
    canvas.style.cursor = 'crosshair';
    const ray = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;
    const onDown = (e: PointerEvent) => { downX = e.clientX; downY = e.clientY; };
    const onUp = (e: PointerEvent) => {
      // A drag is an orbit, not a measurement.
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      ray.setFromCamera(ndc, handle.camera);
      const hits = ray.intersectObjects(meshesRef.current.filter((m) => m.mesh.visible).map((m) => m.mesh), false);
      const hit = hits[0];
      if (!hit) return;
      if (measurePointsRef.current.length >= 2) clearMeasure();
      const point = hit.point.clone();
      measurePointsRef.current.push(point);
      const box = handle.bounds;
      const maxDim = box ? box.getSize(new THREE.Vector3()).length() : 100;
      const dotR = Math.max(0.6, maxDim * 0.006);
      let group = measureGroupRef.current;
      if (!group) {
        group = new THREE.Group();
        handle.scene.add(group);
        measureGroupRef.current = group;
      }
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(dotR, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xff3040, depthTest: false }),
      );
      dot.position.copy(point);
      dot.renderOrder = 20;
      group.add(dot);
      if (measurePointsRef.current.length === 2) {
        const [a, b] = measurePointsRef.current as [THREE.Vector3, THREE.Vector3];
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([a, b]),
          new THREE.LineBasicMaterial({ color: 0xff3040, depthTest: false }),
        );
        line.renderOrder = 20;
        group.add(line);
        setMeasureMm(a.distanceTo(b));
      }
      setMeasurePoints(measurePointsRef.current.length);
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.style.cursor = '';
    };
  }, [measureOn, frameIdx, meshesVersion]);

  // The dock at 380px is a 4:3 stage (~285px tall), not 900px. Without a compact
  // mode the data strip + transport + timeline consume the whole viewport; the
  // 3D scene is then 0px tall. Measure the frame, not the mount, because the mount
  // is the thing that collapses.
  useEffect(() => {
    const frame = mountRef.current?.closest('[data-playback-frame]') as HTMLElement | null;
    if (!frame) return;
    const update = () => setCompact(frame.clientHeight < 340);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(frame);
    return () => ro.disconnect();
  }, [traj]);

  if (!traj) {
    return React.createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.muted, fontSize: 13 } }, err ?? tr('playback.trajectoryLoad'));
  }

  const t = traj.trajectory.times[Math.min(frameIdx, nFrames - 1)] ?? 0;
  const isMotion = traj.kind === 'motion';
  const frameStep = nFrames > 1 ? Math.abs(traj.trajectory.times[1]! - traj.trajectory.times[0]!) : 0;
  const nearestKf = keyframes.findIndex((k) => Math.abs(k.timeSec - t) <= Math.max(1e-6, frameStep / 2));
  const selectedKf = kfIdx >= 0 ? kfIdx : nearestKf;
  const currentKf = selectedKf >= 0 ? keyframes[selectedKf] : undefined;
  const prevKf = (() => {
    for (let i = keyframes.length - 1; i >= 0; i--) if (keyframes[i]!.timeSec < t - 1e-6) return i;
    return -1;
  })();
  const nextKf = (() => {
    for (let i = 0; i < keyframes.length; i++) if (keyframes[i]!.timeSec > t + 1e-6) return i;
    return -1;
  })();
  const timeLabel = `t=${t.toFixed(2)}s · ${frameIdx + 1}/${nFrames}` + (currentKf ? ` · ${currentKf.label}` : '');
  const shortTime = `t=${t.toFixed(2)}s · ${frameIdx + 1}/${nFrames}`;
  const togglePart = (name: string) => setHiddenParts((prev) => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  // The tool row used to live under the data strip and cost a full line of
  // viewport height. It is now a translucent strip INSIDE the viewport (same
  // language as 复原/triad), so the 3D stage keeps the pixels.
  // One visual group = one function. The bar no longer contains a fold, so the
  // groups are always present and the row can wrap only with the dock width.
  const groupEl = (key: string, children: React.ReactNode[], grow = false) =>
    React.createElement('div', {
      key, 'data-playback-group': key,
      style: {
        display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0,
        ...(grow ? { flex: '1 1 260px' } : {}),
      },
    }, ...children);

  // The viewport chips live in a LEFT COLUMN, the same column the part viewport
  // uses (`S.viewTools`): same 66px strip chips, same 3px gap, same "no plate
  // behind them" rule. A horizontal pill in the corner read as a different product.
  /** One screenshot action, shared by the viewport chip and the save path. */
  const takeShot = () => {
    if (!props.onScreenshot || !traj) return;
    const canvas = captureFrame();
    const state: ShotStateFacts = {};
    const handle = sceneRef.current;
    if (handle) {
      state.view = captureViewPose({ camera: handle.camera, controls: handle.controls }, canvas);
      if (section.on && handle.bounds) {
        state.section = captureAxisSectionPlane(handle.bounds, section.axis, section.frac, section.flip);
      }
    }
    if (hiddenParts.size) state.hiddenParts = [...hiddenParts];
    if (boxes.length) state.annotations = boxes.length;
    props.onScreenshot(
      canvas,
      isMotion ? tr('playback.motionReplay', { time: t.toFixed(2) }) : tr('playback.physicsReplay', { time: t.toFixed(2) }),
      // The caption needs the exact frame, not just the rounded t it prints: the
      // frame index is what survives a same-t collision.
      { index: frameIdx + 1, total: nFrames, timeSec: t, events: traj.trajectory.events,
        stepSec: nFrames > 1 ? traj.trajectory.times[1]! - traj.trajectory.times[0]! : 0 },
      state,
    );
  };
  const takeSave = () => {
    if (!traj || !sceneRef.current) return;
    downloadCanvasPng(captureFrame(), [props.runId, `f${frameIdx + 1}`], 'shot');
  };

  const playbackTools = !err && sceneRef.current
    ? React.createElement(ViewportToolRail, {
        railData: { 'data-playback-tools': '1' },
        onScreenshot: props.onScreenshot ? takeShot : undefined,
        onSaveShot: takeSave,
        shotData: { 'data-playback-shot': '1' },
        saveData: { 'data-playback-save': '1' },
      },
      // Same order and wording as the part viewport's tool column below the
      // common capture pair: annotate, measure, section (thickness/heatmap do
      // not exist here). One function has one label wherever it appears.
      // Screen-space box: works here because it does not need the picking stack.
      React.createElement('button', {
        type: 'button', 'data-annotate-toggle': '1',
        title: annotOn ? tr('ui.tool.annotateOnTitle') : tr('ui.tool.annotateTitle'),
        onClick: () => setAnnotOn((v) => !v),
        ...prim({ variant: 'chip', size: 'sm', strip: true, on: annotOn, accent: T.danger }),
      }, tr('ui.tool.annotate')),
      React.createElement('button', {
        type: 'button', title: tr('playback.measureTitle'), onClick: () => setMeasureOn((v) => !v),
        ...prim({ variant: 'chip', size: 'sm', strip: true, on: measureOn, accent: T.measure }),
      }, tr('ui.tool.measure')),
      React.createElement('button', {
        type: 'button', title: tr('playback.sectionTitle'), onClick: () => setSection((cur) => ({ ...cur, on: !cur.on })),
        ...prim({ variant: 'chip', size: 'sm', strip: true, on: section.on, accent: T.clip }),
      }, tr('ui.tool.section')),
      boxes.length > 1
        ? React.createElement('button', {
            type: 'button', 'data-annotate-clear': '1', title: tr('playback.annotateClearTitle'),
            onClick: () => { cancelBoxDrag(); setBoxes([]); },
            ...prim({ variant: 'chip', size: 'sm', strip: true }),
          }, tr('playback.clearBoxes', { count: boxes.length }))
        : null,
      measureMm != null
        ? React.createElement('button', {
            type: 'button', onClick: clearMeasure,
            ...prim({ variant: 'chip', size: 'sm', strip: true }),
          }, tr('playback.clear'))
        : null,
      // Text read-outs sit under the column, not inside a plate of their own:
      // `pointerEvents:none` on the column keeps them from stealing orbit drags.
      measureOn
        ? React.createElement('span', {
            style: { fontSize: 10, color: measureMm == null ? T.muted : T.ink, maxWidth: 120,
              background: T.chip, border: `1px solid ${T.border}`, borderRadius: 6, padding: '2px 5px' },
          }, measureMm == null
            ? (measurePoints === 1 ? tr('playback.measureFirst') : tr('playback.measurePrompt'))
            : tr('playback.measureDistance', { value: measureMm.toFixed(2) }))
        : null,
    )
    : null;

  // The clip controls are a PANEL beside the column, exactly like the part
  // viewport's `[data-section-panel]`: they are a sub-mode of 剖切, not four more
  // chips fighting for the same corner.
  const playbackSection = !err && !compact && sceneRef.current && section.on
    ? React.createElement('div', {
        'data-section-panel': '',
        role: 'group',
        'aria-label': tr('playback.sectionTitle'),
        style: {
          position: 'absolute', left: 78, top: 6, zIndex: 9,
          width: 'min(200px, calc(100% - 146px))',
          display: 'flex', flexDirection: 'column', gap: 4, padding: '5px 6px',
          background: T.plate, border: `1px solid ${T.line}`, borderRadius: 8,
          boxShadow: T.shadowSm, pointerEvents: 'auto', fontSize: 11, color: T.soft,
        },
      },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 } },
        React.createElement('select', {
          value: section.axis, title: tr('playback.sectionAxis'),
          onChange: (e: any) => setSection((cur) => ({ ...cur, axis: e.target.value as 'x' | 'y' | 'z' })),
          style: { fontSize: 10, padding: '1px 3px' },
        }, (['x', 'y', 'z'] as const).map((a) => React.createElement('option', { key: a, value: a }, a.toUpperCase()))),
        React.createElement('button', {
          type: 'button', title: tr('playback.flipTitle'), onClick: () => setSection((cur) => ({ ...cur, flip: !cur.flip })),
          ...prim({ variant: 'chip', size: 'xs', on: section.flip }),
        }, tr('playback.flip'))),
      React.createElement('input', {
        type: 'range', min: 0, max: 1, step: 0.01, value: section.frac, title: tr('playback.sectionPosition'),
        onChange: (e: any) => setSection((cur) => ({ ...cur, frac: Number(e.target.value) })),
        style: { width: '100%' },
      }),
      React.createElement('span', { style: { color: T.muted, fontSize: 10 } }, tr('playback.noCaps')),
    )
    : null;

  // 零件 visibility used to be a bottom legend row while the machine views
  // kept the same function in a right-rail panel. It is the same question
  // ("which parts are in the picture?"), so it moves to the same panel and
  // the bottom bar keeps only transport/settings/export.
  const partsChip = traj.trajectory.parts.length > 0
    ? React.createElement('button', {
        type: 'button', 'data-playback-parts': '1', 'aria-expanded': false,
        title: tr('ui.parts.expandTitle'),
        onClick: () => { setAnalysisOpen(false); setPartsOpen(true); },
        ...prim({ variant: 'chip', size: 'xs' }, { pointerEvents: 'auto' }),
    }, tr('ui.parts.label'))
    : null;
  const analysisChip = chart || keyframes.length > 0
    ? React.createElement('button', {
        type: 'button', 'data-playback-analysis': '1', 'aria-expanded': analysisOpen,
        title: tr(VIEWPORT_ACTIONS.analysis.titleKey),
        onClick: () => { setPartsOpen(false); setAnalysisOpen((v) => !v); },
        ...prim({ variant: 'chip', size: 'xs', on: analysisOpen }, { pointerEvents: 'auto' }),
    }, tr(VIEWPORT_ACTIONS.analysis.labelKey))
    : null;
  const partsPanel = partsOpen
    ? React.createElement('div', {
        ref: partsPanelRef,
        'data-playback-parts-panel': '1',
        onMouseEnter: () => setPartsHot(true),
        onMouseLeave: () => setPartsHot(false),
        style: {
          position: 'absolute', top: 69, right: 8, zIndex: 10, width: 190,
          maxHeight: '62%', overflowY: 'auto', padding: '3px 4px 8px',
          fontSize: 10, lineHeight: '15px', borderRadius: 6, border: `1px solid ${T.line}`,
          background: T.plate, boxShadow: T.shadowSm, backdropFilter: 'blur(3px)',
          opacity: partsHot ? 0.98 : 0.4, transition: 'opacity .15s ease',
          pointerEvents: 'auto',
        },
      },
      React.createElement('div', {
        style: { display: 'flex', alignItems: 'center', gap: 4, padding: '0 2px 3px', borderBottom: `1px solid ${T.divider}` },
      },
        React.createElement('button', {
          type: 'button', 'data-playback-parts-toggle': '1', 'aria-expanded': true,
          title: tr('ui.parts.collapseTitle'),
          onClick: () => setPartsOpen(false),
          style: {
            flex: 1, minWidth: 0, textAlign: 'left', cursor: 'pointer',
            background: 'transparent', border: 'none', padding: 0,
            font: 'inherit', fontSize: 10, color: T.muted, fontWeight: 600,
          },
        }, `${tr('ui.parts.title', { count: traj.trajectory.parts.length })} ▾`)),
      ...traj.trajectory.parts.map((p, i) => {
        const hidden = hiddenParts.has(p.name);
        return React.createElement('button', {
          key: p.name, type: 'button', 'data-playback-part': p.name,
          'data-part-hidden': hidden ? '1' : '0',
          title: hidden ? tr('playback.showPart') : tr('playback.hidePart'),
          onClick: () => togglePart(p.name),
          style: {
            display: 'flex', alignItems: 'center', gap: 5, width: '100%',
            padding: '1px 4px', cursor: 'pointer', textAlign: 'left',
            background: 'transparent', border: 0, font: 'inherit',
            color: hidden ? T.muted : T.ink, opacity: hidden ? 0.45 : 1,
          },
        },
        React.createElement('span', {
          style: {
            flex: 'none', width: 6, height: 6, borderRadius: 3,
            background: partColor(p.name, i, p.bodyType === 'fixed', props.partColors),
            opacity: p.bodyType === 'fixed' ? 0.6 : 1,
          },
        }),
        React.createElement('span', {
          style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, p.name));
      }),
    )
    : null;
  const analysisPanel = analysisOpen
    ? React.createElement('div', {
        ref: analysisPanelRef,
        'data-playback-analysis-panel': '1',
        'data-region-id': 'viewport.analysis',
        role: 'dialog',
        'aria-label': tr('playback.chart'),
        style: {
          position: 'absolute', bottom: 8, left: '50%', transform: 'translateX(-50%)',
          zIndex: 11, width: 'min(520px, calc(100% - 16px))', maxHeight: 'calc(100% - 16px)',
          overflow: 'auto', padding: 8, background: T.plate, border: `1px solid ${T.edge}`,
          borderRadius: 10, boxShadow: T.shadowMd, display: 'flex', flexDirection: 'column', gap: 6,
          pointerEvents: 'auto',
        },
      },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
        React.createElement('span', { style: { fontSize: 12, fontWeight: 600, color: T.ink } },
          `${tr('playback.chart')}${chart ? '' : tr('playback.noFrameData')}`),
        React.createElement('button', {
          type: 'button', title: tr('ui.overlay.close'), 'data-playback-analysis-close': '1',
          onClick: () => setAnalysisOpen(false),
          ...prim({ size: 'xs' }, { marginLeft: 'auto', padding: '2px 6px' }),
        }, '✕')),
      keyframes.length > 0
        ? React.createElement(RunKeyframeStrip, {
            runId: props.runId, keyframes, activeIndex: selectedKf >= 0 ? selectedKf : undefined,
            onPick: goKeyframe, compact: true,
          })
        : null,
      chart ? React.createElement(RunChart, { data: chart, timeSec: t, onSeek: seekTime, height: 120 }) : null,
    )
    : null;

  return React.createElement(PlaybackFrame, {
    mountRef, compact,
    backgroundId: props.backgroundId,
    onPickBackground: props.onPickBackground,
    railExtra: partsOpen || analysisOpen
      ? undefined
      : React.createElement(React.Fragment, null, partsChip, analysisChip),
    overlay: React.createElement(React.Fragment, null,
      annotateLayer({
        on: annotOn,
        boxes,
        drag: dragBox,
        onStart: (x, y) => {
          const box = { x0: x, y0: y, x1: x, y1: y, color: ANN_COLORS[boxes.length % ANN_COLORS.length]! };
          dragBoxRef.current = box;
          setDragBox(box);
        },
        onMove: (x, y) => {
          const cur = dragBoxRef.current;
          if (!cur) return;
          const next = { ...cur, x1: x, y1: y };
          dragBoxRef.current = next;
          setDragBox(next);
        },
        onEnd: () => {
          const cur = dragBoxRef.current;
          dragBoxRef.current = null;
          setDragBox(null);
          // A click (not a drag) must not leave a 0×0 "box" behind.
          if (cur && Math.abs(cur.x1 - cur.x0) > 6 && Math.abs(cur.y1 - cur.y0) > 6) {
            setBoxes((prev) => [...prev, { ...cur, x1: (cur as AnnBox).x1, y1: (cur as AnnBox).y1 }]);
          }
        },
        onCancel: cancelBoxDrag,
        onRemove: (index) => setBoxes((prev) => prev.filter((_, i) => i !== index)),
      }),
      playbackTools,
      playbackSection,
      partsPanel,
      analysisPanel,
    ),
    data: facts ? React.createElement(RunDataStrip, { facts, onSeek: seekTime, compact, dense: true }) : null,
    fallback: err
      ? React.createElement('div', {
          style: {
            position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 16, textAlign: 'center', color: T.muted, fontSize: 13,
          },
        }, err)
      : undefined,
    getScene: () => (!err && sceneRef.current
      ? { camera: sceneRef.current.camera, focus: sceneRef.current.controls.target }
      : null),
    onReset: () => { if (!err) sceneRef.current?.refit(); },
    onLook: (view) => sceneRef.current?.look(view),
    controls: [
      // The toolbar is grouped by FUNCTION, not by the order things were added:
      // transport (time), playback settings (what the playhead does), export
      // (take a frame or the whole run). Export used to sit mid-transport, which
      // read as "another playback button" — the grouping is the fix.
      groupEl('transport', [
      React.createElement('button', {
        key: 'kf-first', title: tr('playback.kfFirst'), disabled: keyframes.length === 0,
        onClick: () => goKeyframe(0),
        style: { ...btn(false), opacity: keyframes.length ? 1 : 0.35 },
      }, '⏮'),
      React.createElement('button', {
        key: 'kf-prev', title: tr('playback.kfPrev'), disabled: prevKf < 0,
        onClick: () => goKeyframe(prevKf),
        style: { ...btn(false), opacity: prevKf < 0 ? 0.35 : 1 },
      }, '⟨'),
      React.createElement('button', {
        key: 'play',
        onClick: () => {
          if (!playing) playStartRef.current = frameIdx;
          setPlaying((p) => !p);
        },
        style: btn(playing), title: playing ? tr('playback.pause') : tr('playback.play'),
      }, playing ? '⏸' : '▶'),
      React.createElement('button', {
        key: 'kf-next', title: tr('playback.kfNext'), disabled: nextKf < 0,
        onClick: () => goKeyframe(nextKf),
        style: { ...btn(false), opacity: nextKf < 0 ? 0.35 : 1 },
      }, '⟩'),
      // ONE progress bar. The timeline IS the scrubber (click AND drag seek), so
      // the plain range input that used to sit here is gone: two bars sharing one
      // playhead only raise "which one is the real one?".
      // 80px floor, not 110: at 380 the transport also carries four buttons and
      // the 100px time label, and a wider floor pushed the label into an ellipsis
      // that hid the frame counter ("6/1…").
      React.createElement('div', { key: 'seek', style: { flex: '1 1 150px', minWidth: 80 } },
        React.createElement(RunTimeline, {
          times: traj.trajectory.times,
          events: facts?.events ?? [],
          keyframes,
          timeSec: t,
          onSeek: seekTime,
          onKeyframe: goKeyframe,
        })),
      // No forced row break: at 842px the transport fits on one line, and the
      // old `flexBasis:100%` spacer cost a permanent 28px at that width. At
      // narrow widths `flexWrap` still moves the select/speed/checkbox down.
      // Fixed width + tabular digits: the label changes every frame/keyframe,
      // and an auto-width flex item made the whole transport row twitch (some
      // browsers repaint the native <select> at a new width). Reserve the box;
      // let the text be clipped, never the layout.
      React.createElement('span', {
        key: 'time', title: timeLabel, 'data-time-label': '1',
        style: {
          // 112px: the label is `t=1.04s · 6/11` in tabular digits and 100px cut the
          // last frame digit ("6/1"), which is the part you cannot infer.
          fontSize: 10, color: T.soft, flex: '0 0 112px', width: 112,
          fontVariantNumeric: 'tabular-nums', overflow: 'hidden',
          textAlign: 'right', whiteSpace: 'nowrap',
        },
      }, shortTime),
      ], true),
      groupEl('settings', [
      React.createElement('select', {
        key: 'kf-select', 'data-keyframe-select': '1', value: selectedKf, title: tr('playback.kfSelect'),
        onChange: (e: any) => {
          const i = Number(e.target.value);
          if (i >= 0) goKeyframe(i); else setKfIdx(-1);
        },
        // Same reason as the time label: native selects size themselves from
        // the selected option's text, so changing keyframe made the control
        // (and the row) jump. A fixed 150px box keeps the text change local.
        style: {
          fontSize: 11, padding: '2px 4px', flex: '0 0 150px', width: 150,
          fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box',
        },
      },
      React.createElement('option', { value: -1 }, keyframes.length ? tr('playback.kfPlaceholder') : tr('playback.kfNone')),
      ...keyframes.map((k, i) => React.createElement('option', { value: i }, `${k.label} · ${k.timeSec.toFixed(2)}s`))),
      React.createElement('select', {
        key: 'speed', value: speed, onChange: (e: any) => setSpeed(Number(e.target.value)),
        style: { fontSize: 11, padding: '2px 4px', flex: '0 0 48px', width: 48 },
      }, [0.25, 0.5, 1, 2, 4].map((s) => React.createElement('option', { key: s, value: s }, `${s}×`))),
      React.createElement('label', {
        key: 'pause-kf', 'data-pause-keyframes': '1', title: tr('playback.pauseAtKf'),
        style: { fontSize: 11, color: T.soft, display: 'inline-flex', gap: 3, alignItems: 'center' },
      },
      React.createElement('input', {
        type: 'checkbox', checked: pauseAtKf,
        onChange: (e: any) => setPauseAtKf(Boolean(e.target.checked)),
      }), tr('playback.stopAtKf')),
      ]),
    ],
  });
}

// ---------------------------------------------------------------- fluid playback

interface FluidManifest {
  particleCount0: number;
  dxMm: number;
  boundsMm: { min: number[]; max: number[] };
  vmaxMmPerSec: number;
  frames: { step: number; timeSec: number; particles: number; file: string }[];
  kind?: string;
  units?: 'lattice' | 'mm/s';
}

export function FluidPlaybackView(props: {
  /** The run this playback belongs to — every artifact is addressed by run id. */
  runId: string;
  /** The run's own report; drives the key-number strip. */
  report?: unknown;
  /** The run's verdict (pass/check/fail) for the badge. */
  status?: string;
  /** Ground colour (hex); the caller owns the choice — see lighting.ts. */
  background?: string;
  /** Ground preset id for the 背景 menu (null = follow the theme). */
  backgroundId?: string | null;
  /** Pick a ground preset; the panel owns the choice and its persistence. */
  onPickBackground?: (id: string | null) => void;
  onScreenshot?: ShotStateCallback;
}): React.ReactElement {
  const [manifest, setManifest] = useState<FluidManifest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loading, setLoading] = useState(false);
  const [showData, setShowData] = useState(false);
  const [pointsReady, setPointsReady] = useState(0);
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneHandle | null>(null);
  useGround(sceneRef, props.background);
  const pointsRef = useRef<THREE.Points | null>(null);
  const cacheRef = useRef<Map<number, { pos: Float32Array; speed: Float32Array }>>(new Map());

  useEffect(() => {
    let dead = false;
    setManifest(null);
    setErr(null);
    setFrameIdx(0);
    cacheRef.current.clear();
    void (async () => {
      try {
        const res = await fetch(withProject(`/api/cad/run/fluid-manifest?id=${encodeURIComponent(props.runId)}`));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as FluidManifest;
        if (dead) return;
        if (data.frames.length > 0) setManifest(data);
        else setErr(tr('playback.noFluidFrames'));
      } catch {
        if (!dead) setErr(tr('playback.noFluidFrames'));
      }
    })();
    return () => { dead = true; };
  }, [props.runId]);

  // scene: transparent wall + points cloud (allocated once at max count)
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !manifest) return;
    const handle = createScene(mount, props.background);
    if (!handle) { setErr(tr('playback.webgl')); return; }
    sceneRef.current = handle;
    let dead = false;

    void (async () => {
      const { min, max } = manifest.boundsMm;
      const center = new THREE.Vector3(
        (min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2);
      const radius = 0.5 * Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
      handle.fit(center, radius);

      try {
        const wallUrl = withProject(`/api/cad/run/stl?id=${encodeURIComponent(props.runId)}&part=wall`);
        let wallBuf = runMeshCache.get(wallUrl);
        if (!wallBuf) {
          const res = await fetch(wallUrl);
          if (res.ok) { wallBuf = await res.arrayBuffer(); runMeshCache.set(wallUrl, wallBuf); }
        }
        if (wallBuf) {
          const geo = new STLLoader().parse(wallBuf);
          const wall = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
            color: SCENE.fluidWall, metalness: 0, roughness: 0.9,
            transparent: true, opacity: 0.16, depthWrite: false,
          }));
          handle.scene.add(wall);
        }
      } catch { /* wall optional */ }
      if (dead) return;

      const maxN = Math.max(...manifest.frames.map((f) => f.particles));
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxN * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(maxN * 3), 3));
      geo.setDrawRange(0, 0);
      const points = new THREE.Points(geo, new THREE.PointsMaterial({
        size: manifest.dxMm * 0.7, vertexColors: true, sizeAttenuation: true,
      }));
      points.frustumCulled = false;
      handle.scene.add(points);
      pointsRef.current = points;
      // The manifest bounds are the floor the run was simulated in: use them
      // rather than the wall mesh (optional) or the live points (frame 0 may be
      // empty), so the ground does not jump when playback starts.
      handle.setBounds(new THREE.Box3(
        new THREE.Vector3(min[0]!, min[1]!, min[2]!),
        new THREE.Vector3(max[0]!, max[1]!, max[2]!),
      ));
      setPointsReady((v) => v + 1);
    })();

    return () => {
      dead = true;
      pointsRef.current = null;
      cacheRef.current.clear();
      handle.dispose();
      sceneRef.current = null;
    };
  }, [manifest]);

  const applyFrame = (i: number) => {
    const m = manifest;
    const points = pointsRef.current;
    if (!m || !points) return;
    const entry = m.frames[Math.min(i, m.frames.length - 1)];
    if (!entry) return;
    const cached = cacheRef.current.get(i);
    if (cached) {
      const geo = points.geometry;
      const pa = geo.getAttribute('position') as THREE.BufferAttribute;
      (pa.array as Float32Array).set(cached.pos);
      pa.needsUpdate = true;
      geo.setDrawRange(0, entry.particles);
      const ca = geo.getAttribute('color') as THREE.BufferAttribute;
      const arr = ca.array as Float32Array;
      for (let k = 0; k < entry.particles; k++) {
        const [r, g, b] = speedColor(cached.speed[k]! / m.vmaxMmPerSec);
        arr[3 * k] = r; arr[3 * k + 1] = g; arr[3 * k + 2] = b;
      }
      ca.needsUpdate = true;
      return;
    }
    void (async () => {
      setLoading(true);
      try {
        const res = await fetch(withProject(`/api/cad/run/frame?id=${encodeURIComponent(props.runId)}&i=${i}`));
        if (!res.ok) return;
        const buf = new Float32Array(await res.arrayBuffer());
        const n = entry.particles;
        const data = { pos: buf.slice(0, 3 * n), speed: buf.slice(3 * n, 4 * n) };
        cacheRef.current.set(i, data);
        const geo = points.geometry;
        const pa = geo.getAttribute('position') as THREE.BufferAttribute;
        (pa.array as Float32Array).set(data.pos);
        pa.needsUpdate = true;
        geo.setDrawRange(0, n);
        const ca = geo.getAttribute('color') as THREE.BufferAttribute;
        const arr = ca.array as Float32Array;
        for (let k = 0; k < n; k++) {
          const [r, g, b] = speedColor(data.speed[k]! / m.vmaxMmPerSec);
          arr[3 * k] = r; arr[3 * k + 1] = g; arr[3 * k + 2] = b;
        }
        ca.needsUpdate = true;
        // prefetch the next frame so playback stays smooth
        const next = (i + 1) % m.frames.length;
        if (!cacheRef.current.has(next)) {
          void fetch(withProject(`/api/cad/run/frame?id=${encodeURIComponent(props.runId)}&i=${next}`)).then((r2) => {
            if (!r2.ok) return;
            return r2.arrayBuffer().then((ab) => {
              const b2 = new Float32Array(ab);
              const n2 = m.frames[next]!.particles;
              cacheRef.current.set(next, { pos: b2.slice(0, 3 * n2), speed: b2.slice(3 * n2, 4 * n2) });
            });
          });
        }
      } finally {
        setLoading(false);
      }
    })();
  };

  useEffect(() => { applyFrame(frameIdx); }, [frameIdx, manifest, pointsReady]);

  // V3: qualitative feature markers (dead zone / backflow / jet) at report centroids.
  useEffect(() => {
    const scene = sceneRef.current?.scene;
    if (!scene || !manifest) return;
    const features = ((props.report as { flowFeatures?: { kind?: string; centroidMm?: number[]; count?: number; severity?: number }[] } | undefined)?.flowFeatures) ?? [];
    if (features.length === 0) return;
    const { min, max } = manifest.boundsMm;
    const diag = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
    const group = new THREE.Group();
    group.name = 'flow-features';
    for (const f of features) {
      const c = f.centroidMm;
      if (!c || c.length !== 3) continue;
      const color = f.kind === 'dead' ? T.warn : f.kind === 'backflow' ? T.danger : T.info;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.8, diag * 0.025), 12, 12),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.82, depthTest: false }),
      );
      mesh.position.set(c[0]!, c[1]!, c[2]!);
      group.add(mesh);
    }
    scene.add(group);
    return () => { scene.remove(group); };
  }, [manifest, pointsReady, props.report]);

  useEffect(() => {
    if (!playing || !manifest) return;
    const n = manifest.frames.length;
    const iv = setInterval(() => setFrameIdx((i) => (i + 1) % n), Math.max(16, 33 / speed));
    return () => clearInterval(iv);
  }, [playing, speed, manifest]);

  if (err) {
    return React.createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.muted, fontSize: 13 } }, err);
  }
  if (!manifest) {
    return React.createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.muted, fontSize: 13 } }, tr('playback.fluidLoad'));
  }

  const entry = manifest.frames[Math.min(frameIdx, manifest.frames.length - 1)]!;
  const fluidFacts = runFacts('fluid', props.report, props.status);
  const verdict = (props.report as {
    verdict?: { label?: string; confidence?: string; reason?: string; caveat?: string };
  } | undefined)?.verdict;
  const verdictTone = verdict?.label === FLUID_VERDICT_LABELS.flowing ? T.ok
    : verdict?.label === FLUID_VERDICT_LABELS.diverging ? T.danger : T.warn;
  const rpt = (props.report ?? {}) as Record<string, unknown>;
  const fieldPaths = (rpt.fields ?? {}) as Record<string, string>;
  const num = (k: string): string => typeof rpt[k] === 'number' ? (rpt[k] as number).toFixed(4) : '—';
  const verdictCard = verdict?.label
    ? React.createElement('div', {
        'data-fluid-verdict': verdict.label,
        style: {
          position: 'absolute', right: 14, top: 14, width: 230, maxWidth: 'calc(100% - 28px)',
          boxSizing: 'border-box', padding: '10px 12px',
          border: `2px solid ${verdictTone}`, borderRadius: 4, background: T.plate,
          boxShadow: T.shadowMd, transform: 'rotate(-2deg)',
          overflowWrap: 'anywhere', wordBreak: 'break-word',
        },
      },
      React.createElement('div', {
        style: { fontSize: 26, fontWeight: 800, letterSpacing: 2, color: verdictTone, textAlign: 'center' },
      }, verdict.label),
      React.createElement('div', { style: { fontSize: 11, color: T.soft, textAlign: 'center', marginTop: 2 } },
        tr('playback.confidence', { value: verdict.confidence ?? '—' })),
      React.createElement('div', { style: { fontSize: 11, color: T.ink, marginTop: 6, lineHeight: 1.35, overflowWrap: 'anywhere' } },
        verdict.reason ?? ''),
      React.createElement('div', { style: { fontSize: 10, color: T.muted, marginTop: 6, lineHeight: 1.3, overflowWrap: 'anywhere' } },
        verdict.caveat ?? ''),
    )
    : null;
  const centerline = Array.isArray(rpt.centerline) ? rpt.centerline as number[] : [];
  const advancedPanel = showData
    ? React.createElement('div', {
        'data-fluid-advanced': '1',
        style: {
          position: 'absolute', left: 14, top: 14, width: 280, maxHeight: 'calc(100% - 28px)', overflow: 'auto',
          padding: '10px 12px', border: `1px solid ${T.border}`, borderRadius: 4,
          background: T.plate, boxShadow: T.shadowMd, fontSize: 11,
        },
      },
      React.createElement('div', { style: { fontWeight: 700, marginBottom: 6, color: T.ink } }, tr('playback.lbmData')),
      ...[
        ['backend', String(rpt.engine ?? rpt.backend ?? '—')],
        ['profile / license', `${String(rpt.fluidProfile ?? '—')} / ${String(rpt.backendLicense ?? '—')}`],
        ['grid', JSON.stringify(rpt.grid ?? '—')],
        ['Re / u', `${num('reynolds')} / ${num('latticeVelocity')}`],
        ['steps', num('steps')],
        ['peakUx', num('peakUx')],
        [tr('playback.massBalance'), `${(Number(rpt.massBalanceRelative) * 100 || 0).toFixed(2)}%`],
        ['mirror', `${(Number(rpt.mirrorError) * 100 || 0).toFixed(3)}%`],
        ['ms/step', num('msPerStep')],
      ].map(([k, v]) => React.createElement('div', { key: k, style: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '2px 0' } },
        React.createElement('span', { style: { color: T.muted } }, k),
        React.createElement('span', { style: { color: T.ink, fontVariantNumeric: 'tabular-nums' } }, v))),
      ...((Array.isArray(rpt.flowFeatures) ? rpt.flowFeatures : []) as { kind?: string; count?: number; severity?: number }[])
        .map((f, i) => React.createElement('div', { key: `f${i}`, style: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '2px 0', color: T.ink } },
          React.createElement('span', { style: { color: T.muted } }, String(f.kind ?? 'feature')),
          React.createElement('span', null, `${f.count ?? 0} · sev ${Number(f.severity ?? 0).toFixed(2)}`))),
      centerline.length > 1
        ? React.createElement('svg', { width: 250, height: 54, style: { marginTop: 6, display: 'block' } },
            React.createElement('polyline', {
              fill: 'none', stroke: T.info, strokeWidth: 1.5,
              points: centerline.map((v, i) => {
                const max = Math.max(...centerline, 1e-9);
                return `${(i / (centerline.length - 1)) * 246 + 2},${50 - (v / max) * 44}`;
              }).join(' '),
            }))
        : null,
      Object.keys(fieldPaths).length
        ? React.createElement('div', { style: { marginTop: 8, paddingTop: 6, borderTop: `1px solid ${T.border}` } },
            React.createElement('div', { style: { color: T.muted, marginBottom: 3 } }, tr('playback.fieldExports')),
            ...Object.entries(fieldPaths).map(([name, p]) => React.createElement('a', {
              key: name,
              href: withProject(`/api/cad/run/field?id=${encodeURIComponent(props.runId)}&name=${encodeURIComponent(p.split('/').pop() ?? name)}`),
              download: p.split('/').pop() ?? name,
              style: { display: 'inline-block', marginRight: 8, color: T.info, textDecoration: 'underline' },
            }, name)))
        : null,
      React.createElement('div', { style: { marginTop: 8, color: T.muted, fontSize: 10, lineHeight: 1.3 } },
        tr('playback.latticeNote')),
    )
    : null;

  const takeFluidShot = (): void => {
    const handle = sceneRef.current;
    if (!props.onScreenshot || !handle) return;
    const canvas = handle.renderer.domElement;
    const state: ShotStateFacts = {
      view: captureViewPose({ camera: handle.camera, controls: handle.controls }, canvas),
    };
    props.onScreenshot(canvas, tr('playback.fluidShot', { time: entry.timeSec }),
      { index: frameIdx + 1, total: manifest.frames.length, timeSec: entry.timeSec,
        stepSec: manifest.frames.length > 1 ? manifest.frames[1]!.timeSec - manifest.frames[0]!.timeSec : 0 },
      state);
  };
  const takeFluidSave = (): void => {
    if (!sceneRef.current) return;
    downloadCanvasPng(sceneRef.current.renderer.domElement, [props.runId, 'fluid', `f${frameIdx + 1}`], 'shot');
  };
  const fluidTool = sceneRef.current && React.createElement(ViewportToolRail, {
    railData: { 'data-fluid-tools': '1' },
    onScreenshot: props.onScreenshot ? takeFluidShot : undefined,
    onSaveShot: takeFluidSave,
    shotData: { 'data-fluid-shot': '1' },
    saveData: { 'data-fluid-save': '1' },
  });

  return React.createElement(PlaybackFrame, {
    mountRef,
    backgroundId: props.backgroundId,
    onPickBackground: props.onPickBackground,
    overlay: React.createElement('div', {
      'data-region-id': 'viewport.fluid',
      style: { display: 'contents' },
    }, fluidTool, verdictCard, advancedPanel),
    data: fluidFacts ? React.createElement(RunDataStrip, {
      facts: fluidFacts,
      dense: true,
      onSeek: (timeSec: number) => {
        let best = 0;
        let bestDelta = Infinity;
        manifest.frames.forEach((f, i) => {
          const d = Math.abs(f.timeSec - timeSec);
          if (d < bestDelta) { bestDelta = d; best = i; }
        });
        setPlaying(false);
        setFrameIdx(best);
      },
    }) : null,
    getScene: () => (sceneRef.current
      ? { camera: sceneRef.current.camera, focus: sceneRef.current.controls.target }
      : null),
    onReset: () => sceneRef.current?.refit(),
    onLook: (view) => sceneRef.current?.look(view),
    controls: [
      React.createElement('button', { key: 'play', onClick: () => setPlaying((p) => !p), style: btn(playing, T.info) },
        playing ? tr('playback.fluidPlaying') : tr('playback.fluidPaused')),
      React.createElement('input', {
        key: 'seek', type: 'range', min: 0, max: Math.max(0, manifest.frames.length - 1), value: Math.min(frameIdx, manifest.frames.length - 1),
        onChange: (e: any) => { setPlaying(false); setFrameIdx(Number(e.target.value)); },
        style: { flex: 1, minWidth: 120 },
      }),
      React.createElement('span', { key: 'time', style: { fontSize: 11, color: T.soft, minWidth: 110, textAlign: 'right' } },
        tr('playback.fluidFrame', { time: entry.timeSec, particles: entry.particles })),
      React.createElement('select', {
        key: 'speed', value: speed, onChange: (e: any) => setSpeed(Number(e.target.value)),
        style: { fontSize: 11, padding: '2px 4px' },
      }, [0.25, 0.5, 1, 2].map((s) => React.createElement('option', { key: s, value: s }, `${s}×`))),
      loading && React.createElement('span', { key: 'ld', style: { fontSize: 11, color: T.warn } }, tr('playback.loadingFrame')),
      React.createElement('button', {
        key: 'data', onClick: () => setShowData((v) => !v), style: btn(showData, T.info),
        title: tr('playback.lbmDataToggle'),
      }, showData ? tr('playback.dataOn') : tr('playback.data')),
      React.createElement('span', { key: 'legend', style: { fontSize: 11, color: T.soft } },
        `${tr('playback.speed')} `, React.createElement('span', { style: { color: SCENE.speedLow, fontWeight: 700 } }, '■'),
        '→', React.createElement('span', { style: { color: SCENE.speedHigh, fontWeight: 700 } }, '■'),
        manifest.units === 'lattice'
          ? ` 0…${manifest.vmaxMmPerSec.toFixed(3)} lattice`
          : ` 0…${manifest.vmaxMmPerSec.toFixed(0)}mm/s`),
    ],
  });
}

// ------------------------------------------------------- static assembly view

/** One part as the static preview needs it: URL + authored placement. */
export interface PartSpec {
  name: string;
  /** Manifest / report node id when it differs from the display name (path rows key on it). */
  nodeId?: string;
  /** Assembly level node id that directly owns this part. */
  levelId?: string;
  /** Host node id when this part is a group member (moves with the host). */
  attachedTo?: string;
  /** Absolute URL (already `withProject`-wrapped by the caller). */
  url: string;
  translate?: number[];
  rotate?: number[];
  /** Identity colour from the assembly manifest; absent falls back to the palette. */
  color?: string;
}

/**
 * The shared static assembly preview: load each part's STL, place it, fit, and
 * offer the exploded view.
 *
 * `StaticPartsView` feeds it a RUN's parts; the panel's whole-machine preview
 * feeds it an assembly manifest's part@version nodes. Keeping one loader means
 * the two paths cannot drift on placement order, colour, or explode maths.
 */
export function PartsPreview(props: {
  parts: PartSpec[];
  /** Ground colour (hex); the caller owns the choice — see lighting.ts. */
  background?: string;
  /** Ground preset id for the 背景 menu (null = follow the theme). */
  backgroundId?: string | null;
  /** Pick a ground preset; the panel owns the choice and its persistence. */
  onPickBackground?: (id: string | null) => void;
  /** Left side of the transport row (part count / machine name). */
  label?: React.ReactNode;
  /** Caption prefix for screenshots; the exploded variant appends the percent. */
  shotLabel?: string;
  /** Filename stem for "save shot". */
  fileBase?: string;
  /**
   * Open with the explode already on. The panel's viewport chip uses this to
   * make "看爆炸" one click from a part page instead of a trip through
   * 整机 → 整机预览; the view is remounted per entry, so the initial state is
   * read once and the toggle still owns it afterwards.
   */
  initialExplode?: boolean;
  /** Explode percentage to restore with `initialExplode` (default 60). */
  initialExplodePct?: number;
  /** Reports the user's explode choice so the panel can persist it across entries. */
  onExplodeChange?: (explode: boolean, pct: number) => void;
  /** Manifest nodes with no version pinned; shown as a note in the part legend. */
  unpinned?: number;
  /** Retired manifest nodes that the preview intentionally omits. */
  retired?: number;
  /** Extra viewport-rail controls (e.g. the back-to-part button). */
  extraControls?: React.ReactNode[];
  /** Tells the panel this still is the manifest machine, so it can copy an
   *  assembly re-render call instead of a part-version call. */
  copySubject?: ShotCopySubject;
  onScreenshot?: ShotStateCallback;
}): React.ReactElement {
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const [explode, setExplode] = useState(!!props.initialExplode);
  const [explodePct, setExplodePct] = useState(props.initialExplodePct ?? 60);
  // The displayed fraction follows the target through a short tween when the
  // toggle is clicked; the slider itself still scrubs directly. Without the
  // tween the toggle teleported both the parts and the camera one frame later.
  const [explodeShown, setExplodeShown] = useState(() => (explode ? explodePct : 0));
  const explodeShownRef = useRef(explodeShown);
  explodeShownRef.current = explodeShown;
  const explodeTweenRef = useRef<{ raf: number } | null>(null);
  const skipExplodeRefitRef = useRef(false);
  // U18: the panel persists this pair; the callback is optional so the view stays
  // usable outside the panel (and in tests).
  useEffect(() => { props.onExplodeChange?.(explode, explodePct); }, [explode, explodePct]);
  // U12: per-part visibility. An assembly is a set of fits, and "look at THIS
  // pair" needs the option to take the other 40 parts out of the picture without
  // losing the explode — the explode moves parts, hiding only decides whether
  // they are drawn, so the two compose.
  const [hiddenParts, setHiddenParts] = useState<Set<number>>(() => new Set());
  const [isolated, setIsolated] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  // The part list is the machine view's legend and starts collapsed like the
  // contract bench / assembly view's list. A wide dock no longer opens it
  // unasked; the chip is one click away.
  const [legendOpen, setLegendOpen] = useState(false);
  // Same interaction as the contract bench's part list: resting translucent so
  // the machine behind stays visible, opaque while the pointer is on it (read).
  const [legendHot, setLegendHot] = useState(false);
  // Progress while the (possibly 40+) part files are fetched one by one; a
  // blank viewport for ten seconds reads as a hang.
  const [load, setLoad] = useState<{ done: number; total: number } | null>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneHandle | null>(null);
  // One record per loaded part: its mesh, the authored position, and the
  // direction/span the exploded view moves it along. The direction is radial
  // from the assembly centre — coaxial stacks still separate because their
  // centres differ along the axis; perfectly coincident parts fall back to an
  // axis cycle so they do not sit on top of each other.
  const partsRef = useRef<{
    mesh: THREE.Mesh;
    base: THREE.Vector3;
    baseQuat: THREE.Quaternion;
    dir: THREE.Vector3;
    span: number;
    box: THREE.Box3;
    /** Local geometry bounds before the manifest placement (safe floor test). */
    rawBox: THREE.Box3;
    /** Declared service pose (from the check's openedBy), applied as the slider opens. */
    pose?: { angleDeg: number; point: THREE.Vector3; dir: THREE.Vector3 };
    /** Bayonet: the part's own twist, applied before the pull. */
    twist?: { angleDeg: number; point: THREE.Vector3; dir: THREE.Vector3 };
    /** Pre-travel along the axis before the twist/pull (negative = push in). */
    unseat?: { mm: number; axis: THREE.Vector3 };
  }[]>([]);
  const baseViewRef = useRef<{ center: THREE.Vector3; radius: number } | null>(null);
  /** Fixed floor of the exploded view: the authored assembly's lowest point. */
  const floorZRef = useRef(0);
  const stopExplodeTween = (): void => {
    if (explodeTweenRef.current) {
      cancelAnimationFrame(explodeTweenRef.current.raf);
      explodeTweenRef.current = null;
    }
  };
  const explodedBoxAt = (f: number): THREE.Box3 => {
    const box = new THREE.Box3();
    for (const rec of partsRef.current) {
      box.union(rec.box.clone().translate(rec.dir.clone().multiplyScalar(rec.span * f)));
    }
    const view = baseViewRef.current;
    if (!box.isEmpty()) box.expandByScalar(Math.max((view?.radius ?? 20) * 0.10, 1.5));
    return box;
  };
  /**
   * Animate the explode fraction AND the camera on the same curve. The toggle
   * used to teleport both one frame later; scrubbing the slider still jumps
   * directly (the user is driving it). The camera target is the same box fit
   * the slider uses, so the end pose matches the settled frame.
   */
  const startExplodeTween = (to: number): void => {
    stopExplodeTween();
    skipExplodeRefitRef.current = false;
    const from = explodeShownRef.current;
    if (Math.abs(to - from) < 1e-6) {
      setExplodeShown(to);
      return;
    }
    // Before the part scene is ready there is no box to frame; set the target
    // immediately and let the ready/position effect fit the real geometry.
    if (!ready || partsRef.current.length === 0) {
      explodeShownRef.current = to;
      setExplodeShown(to);
      return;
    }
    const scene = sceneRef.current;
    const dir = scene
      ? scene.camera.position.clone().sub(scene.controls.target)
      : new THREE.Vector3();
    if (dir.lengthSq() < 1e-12) dir.set(1.6, 1.2, 1.8);
    dir.normalize();
    let endPos: THREE.Vector3 | null = null;
    let endTarget: THREE.Vector3 | null = null;
    if (scene) {
      if (to > 1e-6) {
        const box = explodedBoxAt(to / 100);
        if (!box.isEmpty()) {
          const center = box.getCenter(new THREE.Vector3());
          const distance = fitBoxDistance(scene.camera, box, dir) * 1.06;
          endTarget = center;
          endPos = center.clone().addScaledVector(dir, Math.max(distance, 1));
        }
      } else {
        const view = baseViewRef.current;
        if (view) {
          const distance = fitDistance(scene.camera, Math.max(view.radius, 1));
          endTarget = view.center.clone();
          endPos = view.center.clone().addScaledVector(dir, distance);
        }
      }
    }
    const startPos = scene?.camera.position.clone() ?? null;
    const startTarget = scene?.controls.target.clone() ?? null;
    const started = performance.now();
    const duration = 650;
    const tick = (now: number) => {
      const u = Math.min(1, (now - started) / duration);
      const e = u * u * (3 - 2 * u);
      const shown = from + (to - from) * e;
      explodeShownRef.current = shown;
      setExplodeShown(shown);
      if (scene && startPos && startTarget && endPos && endTarget) {
        scene.camera.position.lerpVectors(startPos, endPos, e);
        scene.controls.target.lerpVectors(startTarget, endTarget, e);
        scene.camera.lookAt(scene.controls.target);
        scene.controls.update();
      }
      if (u < 1) {
        explodeTweenRef.current = { raf: requestAnimationFrame(tick) };
      } else {
        explodeTweenRef.current = null;
        skipExplodeRefitRef.current = true;
        explodeShownRef.current = to;
        setExplodeShown(to);
      }
    };
    explodeTweenRef.current = { raf: requestAnimationFrame(tick) };
  };
  useGround(sceneRef, props.background);
  // Geometry is shared by every instance of the same part@version (the winder
  // has 43 nodes over 20 versions); the cache lives for one load pass.
  const urlsKey = props.parts.map((p) => p.url).join('|');

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const handle = createScene(mount, props.background);
    if (!handle) { setErr(tr('playback.webgl')); return; }
    sceneRef.current = handle;
    // A new part set means the old indices are meaningless.
    setHiddenParts(new Set());
    setIsolated(null);
    setHighlight(null);
    partsRef.current = [];
    baseViewRef.current = null;
    let dead = false;

    void (async () => {
      const box = new THREE.Box3();
      const geoCache = new Map<string, THREE.BufferGeometry>();
      setLoad({ done: 0, total: props.parts.length });
      let loaded = 0;
      const loadedMeshes: { mesh: THREE.Mesh; name: string; nodeId: string }[] = [];
      for (let i = 0; i < props.parts.length; i++) {
        const part = props.parts[i]!;
        try {
          let geo = geoCache.get(part.url);
          if (!geo) {
            const res = await fetch(part.url);
            if (!res.ok) continue;
            geo = new STLLoader().parse(await res.arrayBuffer());
            geo.computeBoundingBox();
            geoCache.set(part.url, geo);
          }
          if (dead) return;
          const material = new THREE.MeshStandardMaterial({
            color: part.color ?? partColor(part.name, i, false),
            metalness: 0.1, roughness: 0.6,
            transparent: true, opacity: 0.92,
          });
          const mesh = new THREE.Mesh(geo, material);
          // Same convention as the host's Manifold path (R = Rz·Ry·Rx), then
          // translate. NOT three's default Euler order — see placement.ts.
          if (part.rotate) mesh.rotation.copy(placementEuler(part.rotate));
          if (part.translate) {
            mesh.position.set(part.translate[0] ?? 0, part.translate[1] ?? 0, part.translate[2] ?? 0);
          }
          mesh.updateMatrixWorld(true);
          handle.scene.add(mesh);
          box.expandByObject(mesh);
          loadedMeshes.push({ mesh, name: part.name, nodeId: part.nodeId ?? part.name });
          loaded++;
        } catch { /* skip a part that failed to load */ }
        if (dead) return;
        setLoad({ done: i + 1, total: props.parts.length });
      }
      if (dead) return;
      setLoad(null);
      if (loaded === 0) setErr(tr('playback.fluidLoadFailed'));
      else {
        const center = new THREE.Vector3();
        box.getCenter(center);
        const radius = box.getSize(new THREE.Vector3()).length() / 2;
        // Build the explode vectors once, against the authored placement, so a
        // slider drag never accumulates error (base position, not last position).
        // Each part's authored box is the input: the planner needs the SIZE (to
        // clear the part itself and keep a gap to its neighbour on the same axis)
        // and "largest part" is the base that stays at home.
        const partBoxes = loadedMeshes.map(({ mesh }) => new THREE.Box3().setFromObject(mesh));
        // Declared paths (2026-12-10): the assembly check already measured the
        // direction, the distance and the service pose. The preview consumes
        // them when the project has a check report; without one it falls back to
        // the geometric explode, so the view never depends on a run existing.
        let hints: (import('./explode').ExplodeHint | undefined)[] | undefined;
        const poses = new Map<string, { angleDeg: number; point: THREE.Vector3; dir: THREE.Vector3 }>();
        try {
          const res = await fetch(withProject('/api/cad/assembly/check'));
          if (res.ok) {
            const rep = await res.json() as {
              insertions?: {
                part: string; verdict: string; axisWorld?: number[]; clearedAt?: number;
                entrySides?: string[];
                twist?: { angleDeg: number; axisPoint?: number[]; axisDir?: number[] };
                unseatMm?: number;
                openedBy?: { part: string; angleDeg: number; axisPoint?: number[]; axisDir?: number[] }[];
              }[];
              printInPlace?: { a: string; b: string }[];
            };
            const held = new Set((rep.printInPlace ?? []).flatMap((p) => [p.a, p.b]));
            hints = hintsFromCheck(
              rep.insertions ?? [],
              loadedMeshes.map(({ nodeId }) => nodeId),
              partBoxes,
              held,
            );
            for (const ins of rep.insertions ?? []) {
              for (const pose of ins.openedBy ?? []) {
                if (poses.has(pose.part) || !Array.isArray(pose.axisPoint) || !Array.isArray(pose.axisDir)) continue;
                poses.set(pose.part, {
                  angleDeg: pose.angleDeg,
                  point: new THREE.Vector3(pose.axisPoint[0] ?? 0, pose.axisPoint[1] ?? 0, pose.axisPoint[2] ?? 0),
                  dir: new THREE.Vector3(pose.axisDir[0] ?? 0, pose.axisDir[1] ?? 0, pose.axisDir[2] ?? 0).normalize(),
                });
              }
            }
          }
        } catch { /* no check report: geometric explode */ }
        const steps = planExplosion(center, radius, partBoxes.map((b) => ({
          centre: b.getCenter(new THREE.Vector3()),
          size: b.getSize(new THREE.Vector3()),
        })), hints);
        const records = loadedMeshes.map(({ mesh, name, nodeId }, i) => ({
          mesh, base: mesh.position.clone(), baseQuat: mesh.quaternion.clone(),
          dir: steps[i]!.dir, span: steps[i]!.span, pose: poses.get(nodeId),
          twist: (() => {
            const t = hints?.[i]?.twist;
            return t ? {
              angleDeg: t.angleDeg,
              point: new THREE.Vector3(t.axisPoint[0] ?? 0, t.axisPoint[1] ?? 0, t.axisPoint[2] ?? 0),
              dir: new THREE.Vector3(t.axisDir[0] ?? 0, t.axisDir[1] ?? 0, t.axisDir[2] ?? 0).normalize(),
            } : undefined;
          })(),
          unseat: (() => {
            const h = hints?.[i];
            return h && typeof h.unseatMm === 'number' && h.axis
              ? { mm: h.unseatMm, axis: new THREE.Vector3(h.axis[0] ?? 0, h.axis[1] ?? 0, h.axis[2] ?? 0).normalize() }
              : undefined;
          })(),
          // The part's authored world box, kept so the exploded framing can be
          // the UNION of the moved boxes instead of a sphere guessed from the
          // authored radius. The guess left a small dock's machine in a third of
          // the viewport; a union fit fills it.
          box: partBoxes[i]!.clone(),
          rawBox: loadedMeshes[i]!.mesh.geometry.boundingBox?.clone() ?? partBoxes[i]!.clone(),
        }));
        partsRef.current = records;
        baseViewRef.current = { center: center.clone(), radius };
        handle.setBounds(box);
        // The floor is the authored assembly's lowest point, and stays there:
        // explosion moves parts away from it, never the datum itself.
        floorZRef.current = (mount as unknown as { __groundZ?: number }).__groundZ ?? box.min.z;
        handle.fit(center, radius);
      }
      setReady((v) => v + 1);
    })();

    return () => {
      dead = true;
      stopExplodeTween();
      handle.dispose();
      sceneRef.current = null;
    };
  }, [urlsKey]);

  // Positions AND framing come from the same number: the box the parts actually
  // occupy at this percentage. Framing the OUTWARD end instead left a 380px
  // dock's machine at a third of the viewport (measured), and framing a sphere
  // around it was the same mistake in another shape. Refitting per step means
  // dragging the slider never pushes a part out of frame — the trade is that the
  // camera pulls back as the parts spread, which reads as "the model stays put
  // and opens up". The 爆炸 toggle tweens the fraction AND the camera together
  // (startExplodeTween); a slider drag frames directly.
  useEffect(() => {
    const f = explodeShown / 100;
    for (const rec of partsRef.current) {
      // Two declared rotations can grow with the slider: the part's own twist
      // (bayonet: rotate, then pull) and a service pose another part needs
      // (openedBy). At 0 it is the authored assembly, at 100 the validated pose.
      // Both orbit a world axis, so the position moves with the quaternion.
      let pos = rec.base.clone();
      let quat = rec.baseQuat.clone();
      if (rec.unseat && f > 0) pos.addScaledVector(rec.unseat.axis, rec.unseat.mm * f);
      if (rec.twist && f > 0) {
        const q = new THREE.Quaternion().setFromAxisAngle(rec.twist.dir, THREE.MathUtils.degToRad(rec.twist.angleDeg * f));
        pos = rec.twist.point.clone().add(pos.sub(rec.twist.point).applyQuaternion(q));
        quat = q.multiply(quat);
      }
      if (rec.pose && f > 0) {
        const q = new THREE.Quaternion().setFromAxisAngle(rec.pose.dir, THREE.MathUtils.degToRad(rec.pose.angleDeg * f));
        pos = rec.pose.point.clone().add(pos.sub(rec.pose.point).applyQuaternion(q));
        quat = q.multiply(quat);
      }
      rec.mesh.position.copy(pos).addScaledVector(rec.dir, rec.span * f);
      rec.mesh.quaternion.copy(quat);
    }
    // Floor guard: a declared path can point down (or a twist can swing a box
    // below its seat). The ground is a datum, not part of the explosion — lift
    // the part so nothing is ever drawn through it.
    const floorZ = floorZRef.current;
    for (const rec of partsRef.current) {
      const low = lowestZOfBox(rec.rawBox, rec.mesh);
      if (low < floorZ) rec.mesh.position.z += floorZ - low;
    }
    if (!ready) return;
    // The toggle tween owns the camera while it runs (and hands over at its
    // final pose); a slider drag drops the tween and frames directly below.
    if (explodeTweenRef.current) return;
    if (skipExplodeRefitRef.current) {
      skipExplodeRefitRef.current = false;
      return;
    }
    if (f <= 1e-9) {
      const view = baseViewRef.current;
      if (view) sceneRef.current?.frame(view.center, view.radius, true);
      return;
    }
    const box = explodedBoxAt(f);
    sceneRef.current?.frameBox(box, true);
  }, [explodeShown, ready]);

  // Visibility + highlight are separate from POSITION on purpose: hiding a part
  // must not disturb the explode of the ones left, and it must not refit the
  // camera (the user is inspecting a fit, not navigating).
  useEffect(() => {
    partsRef.current.forEach((rec, index) => {
      const visible = !hiddenParts.has(index) && (isolated === null || isolated === index);
      rec.mesh.visible = visible;
      const material = rec.mesh.material as THREE.MeshStandardMaterial;
      const isHighlight = highlight === index;
      material.emissive.setHex(isHighlight ? 0x1b4b8f : 0x000000);
      material.emissiveIntensity = isHighlight ? 0.6 : 0;
      // An isolated view leaves the OTHER parts loaded but out of the way; the
      // transparency is what makes "isolate" reversible without a reload.
      material.opacity = visible ? 0.92 : 0.2;
      material.transparent = true;
      material.needsUpdate = true;
    });
  }, [hiddenParts, isolated, highlight, ready]);

  // Debug handle for the sandbox (`?assert=assembly-hide`): what is drawn, where
  // the camera is, and where each part sits — the three things the exit names.
  useEffect(() => {
    if (!ready) return;
    const mount = mountRef.current as (HTMLDivElement & { __parts?: unknown }) | null;
    if (!mount) return;
    mount.__parts = {
      count: () => partsRef.current.length,
      visible: () => partsRef.current.filter((rec) => rec.mesh.visible).length,
      camera: () => (sceneRef.current ? sceneRef.current.camera.position.toArray() : null),
      positions: () => partsRef.current.map((rec) => rec.mesh.position.toArray()),
      hidden: () => [...hiddenParts],
      isolated,
      highlight,
      lowestZ: () => {
        let min = Infinity;
        for (const rec of partsRef.current) min = Math.min(min, lowestZOfBox(rec.rawBox, rec.mesh));
        return min;
      },
      groundZ: () => floorZRef.current,
      explodeShown: () => explodeShownRef.current,
    };
  }, [ready, hiddenParts, isolated, highlight]);

  // ── U12 legend: per-part eye / isolate / highlight ────────────────────────
  // A list, not a dropdown per part: the point is to SEE which parts exist while
  // you take them out, and 42 rows scroll. Names come from the manifest, so the
  // row says what the machine calls the part.
  const legendShown = partsRef.current.length;
  const legendTotal = legendShown + (props.unpinned ?? 0) + (props.retired ?? 0);
  const legendTitle = legendTotal > legendShown
    ? tr('ui.parts.titleOf', { shown: legendShown, total: legendTotal })
    : tr('ui.parts.title', { count: legendShown });
  const legend = ready > 0 && legendOpen
    ? React.createElement('div', {
    'data-parts-legend': '1',
    onMouseEnter: () => setLegendHot(true),
    onMouseLeave: () => setLegendHot(false),
    style: {
      // Below the right rail (视图/背景): the panel gets one extra 4px of
      // breathing room (8px total) instead of sitting flush on the 背景 chip.
      position: 'absolute', top: 69, right: 8, zIndex: 4,
      maxHeight: legendOpen ? '62%' : undefined,
      width: legendOpen ? 190 : 116,
      overflowY: legendOpen ? 'auto' : 'visible',
      background: T.plate, border: `1px solid ${T.line}`, borderRadius: 6,
      boxShadow: T.shadowSm, fontSize: 10, lineHeight: '15px',
      backdropFilter: 'blur(3px)',
      opacity: legendHot ? 0.98 : 0.4,
      transition: 'opacity .15s ease',
    },
  },
    React.createElement('div', {
      style: {
        display: 'flex', alignItems: 'center', gap: 4, padding: '3px 6px',
        borderBottom: legendOpen ? `1px solid ${T.divider}` : 'none', color: T.muted,
      },
    },
      React.createElement('button', {
        type: 'button', 'data-parts-toggle': legendOpen ? 'open' : 'closed',
        'aria-expanded': legendOpen,
        onClick: () => setLegendOpen((v) => !v),
        title: `${tr(legendOpen ? 'ui.parts.collapseTitle' : 'ui.parts.expandTitle')}`
          + (props.unpinned ? ` · ${tr('ui.parts.unpinnedNote', { count: props.unpinned })}` : '')
          + (props.retired ? ` · ${tr('ui.machine.retiredNodes', { count: props.retired })}` : ''),
        style: {
          flex: 1, minWidth: 0, textAlign: 'left', cursor: 'pointer',
          background: 'transparent', border: 'none', padding: 0,
          font: 'inherit', color: T.muted, fontWeight: 600,
        },
      }, `${legendTitle} ${legendOpen ? '▾' : '▸'}`),
      isolated !== null && React.createElement('button', {
        type: 'button', 'data-parts-clear': '1',
        onClick: () => setIsolated(null),
        style: { ...btn(true), padding: '0 4px', fontSize: 10 },
      }, tr('ui.parts.clearIsolate')),
    ),
    legendOpen && props.unpinned ? React.createElement('div', {
      'data-parts-unpinned': '1',
      title: tr('ui.parts.unpinnedNote', { count: props.unpinned }),
      style: { fontSize: 9.5, color: T.warnInk, padding: '0 6px 4px', lineHeight: '13px' },
    }, tr('ui.parts.unpinnedShort', { count: props.unpinned })) : null,
    legendOpen && props.retired ? React.createElement('div', {
      'data-parts-retired': '1',
      title: tr('ui.machine.retiredNodes', { count: props.retired }),
      style: { fontSize: 9.5, color: T.muted, padding: '0 6px 4px', lineHeight: '13px' },
    }, tr('ui.parts.retiredShort', { count: props.retired })) : null,
    legendOpen && props.parts.map((part, index) => {
      const isHidden = hiddenParts.has(index);
      const isIsolated = isolated === index;
      const isHighlighted = highlight === index;
      return React.createElement('div', {
        key: `${part.name}-${index}`,
        'data-part-row': index,
        onClick: () => setHighlight(isHighlighted ? null : index),
        title: tr('ui.parts.rowTitle'),
        style: {
          display: 'flex', alignItems: 'center', gap: 3, padding: '1px 4px', cursor: 'pointer',
          background: isHighlighted ? T.accentSoft : 'transparent',
          color: isHidden ? T.muted : T.ink,
        },
      },
        React.createElement('button', {
          type: 'button',
          'data-part-hide': index,
          'data-part-hidden': isHidden ? '1' : '0',
          title: isHidden ? tr('ui.parts.show') : tr('ui.parts.hide'),
          onClick: (e: any) => {
            e.stopPropagation();
            setHiddenParts((current) => {
              const next = new Set(current);
              if (next.has(index)) next.delete(index); else next.add(index);
              return next;
            });
            if (isolated === index) setIsolated(null);
          },
          style: { ...btn(isHidden), padding: '0 3px', fontSize: 10, minWidth: 16 },
        }, isHidden ? '◌' : '●'),
        React.createElement('span', {
          style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, part.name),
        React.createElement('button', {
          type: 'button',
          'data-part-isolate': index,
          'data-part-isolated': isIsolated ? '1' : '0',
          title: tr('ui.parts.isolateTitle'),
          onClick: (e: any) => {
            e.stopPropagation();
            setIsolated(isIsolated ? null : index);
            setHiddenParts(new Set());
          },
          style: { ...btn(isIsolated), padding: '0 3px', fontSize: 10, minWidth: 16 },
        }, '◎'),
      );
    }),
  ) : null;
  // Collapsed: the chip belongs IN the right rail (after 视图/背景), so its gap
  // and height are the same as the two chips above it instead of a hand-set top.
  const legendChip = ready > 0 && !legendOpen ? React.createElement('button', {
      type: 'button', 'data-parts-legend': '1', 'data-parts-toggle': 'closed',
      'aria-expanded': false,
      title: `${tr('ui.parts.expandTitle')}`
        + (props.unpinned ? ` · ${tr('ui.parts.unpinnedNote', { count: props.unpinned })}` : '')
        + (props.retired ? ` · ${tr('ui.machine.retiredNodes', { count: props.retired })}` : ''),
      onClick: () => setLegendOpen(true),
      ...prim({ variant: 'chip', size: 'xs' }, { pointerEvents: 'auto' }),
    }, tr('ui.parts.label')) : null;

  const takeStaticShot = (): void => {
    const handle = sceneRef.current;
    if (!props.onScreenshot || !handle) return;
    const canvas = handle.renderer.domElement;
    const state: ShotStateFacts = {
      view: captureViewPose({ camera: handle.camera, controls: handle.controls }, canvas),
    };
    const hiddenNames = [...hiddenParts]
      .map((index) => props.parts[index]?.name)
      .filter((name): name is string => typeof name === 'string' && name.length > 0);
    if (hiddenNames.length) state.hiddenParts = hiddenNames;
    const hiddenIds = [...hiddenParts]
      .map((index) => props.parts[index]?.nodeId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (hiddenIds.length) state.hiddenPartIds = hiddenIds;
    if (isolated !== null) {
      const part = props.parts[isolated];
      if (part?.name) state.isolated = part.name;
      if (part?.nodeId) state.isolatedId = part.nodeId;
    }
    if (explode) state.explodePct = explodePct;
    if (props.copySubject) state.copySubject = props.copySubject;
    props.onScreenshot(
      canvas,
      explode ? tr('playback.explodeShot', { pct: explodePct }) : (props.shotLabel ?? tr('playback.staticShot')),
      undefined,
      state,
    );
  };
  const takeStaticSave = (): void => {
    if (!sceneRef.current) return;
    downloadCanvasPng(sceneRef.current.renderer.domElement, [props.fileBase ?? 'assembly'], 'shot');
  };
  // The static/explode preview has no function bar: all of its controls live in
  // the same left viewport rail as the part tool strip (截图 / ← 零件 / 爆炸 /
  // 存图), and the explode slider is an anchored panel beside the rail.
  const sliderPanel = React.createElement('div', {
    'data-explode-panel': '1',
    style: {
      display: 'flex', alignItems: 'center', gap: 4,
      background: T.plate, border: `1px solid ${T.line}`, borderRadius: 6,
      boxShadow: T.shadowSm, padding: '2px 5px', pointerEvents: 'auto',
    },
  },
    React.createElement('input', {
      type: 'range', min: 0, max: 100, value: Math.round(explodeShown),
      'aria-label': tr('playback.explodeTitle'),
      'data-explode-range': '1',
      onChange: (e: any) => {
        const next = Number(e.target.value);
        stopExplodeTween();
        skipExplodeRefitRef.current = false;
        explodeShownRef.current = next;
        setExplodePct(next);
        setExplodeShown(next);
      },
      style: { width: 90 },
    }),
    React.createElement('span', {
      'data-explode-pct': '1',
      style: { fontSize: 10.5, color: T.soft, minWidth: 30 },
    }, `${Math.round(explodeShown)}%`));
  const toolsRail = React.createElement(ViewportToolRail, {
    railData: { 'data-static-tools': '1' },
    onScreenshot: props.onScreenshot ? takeStaticShot : undefined,
    shotDisabled: !sceneRef.current,
    onSaveShot: takeStaticSave,
    saveDisabled: !sceneRef.current,
    saveData: { 'data-static-save': '1' },
  },
    ...(props.extraControls ?? []),
    React.createElement('button', {
      type: 'button', title: tr('playback.explodeTitle'),
      'data-explode-toggle': explode ? 'on' : 'off',
      onClick: () => {
        const next = !explode;
        setExplode(next);
        startExplodeTween(next ? explodePct : 0);
      },
      ...prim({ variant: 'chip', size: 'sm', strip: true, on: explode }),
    }, tr('playback.explode')),
    explode && sliderPanel,
    err && React.createElement('span', {
      style: { fontSize: 10, color: T.danger, maxWidth: 160, lineHeight: '14px' },
    }, err),
  );
  const captionText = load
    ? tr('playback.loadingParts', { done: load.done, total: load.total })
    : props.label;
  const caption = props.label || load
    ? React.createElement('div', {
        'data-parts-caption': '1',
        style: {
          position: 'absolute', left: 8, bottom: 96, zIndex: 4, pointerEvents: 'none',
          fontSize: 10, color: T.soft, background: T.plate, border: `1px solid ${T.line}`,
          borderRadius: 5, padding: '2px 6px', maxWidth: '60%', whiteSpace: 'nowrap',
          overflow: 'hidden', textOverflow: 'ellipsis', opacity: 0.9,
        },
      }, captionText)
    : null;

  return React.createElement(PlaybackFrame, {
    mountRef,
    hideBar: true,
    backgroundId: props.backgroundId,
    onPickBackground: props.onPickBackground,
    overlay: React.createElement(React.Fragment, null, toolsRail, caption, legend),
    railExtra: legendChip,
    getScene: () => (sceneRef.current
      ? { camera: sceneRef.current.camera, focus: sceneRef.current.controls.target }
      : null),
    onReset: () => {
      stopExplodeTween();
      skipExplodeRefitRef.current = false;
      setExplode(false);
      setExplodePct(60);
      explodeShownRef.current = 0;
      setExplodeShown(0);
      setHiddenParts(new Set());
      setIsolated(null);
      setHighlight(null);
      const view = baseViewRef.current;
      if (view) sceneRef.current?.frame(view.center, view.radius, false);
      else sceneRef.current?.refit();
    },
    onLook: (view) => sceneRef.current?.look(view),
  });
}

// -------------------------------------------- assembly-step animation view

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Base travel speed at 1×: timeline units are display millimetres. */
const ASSEMBLY_SPEED_MM_PER_SEC = 500;

type AssemblyRecord = {
  nodeId: string; name: string; mesh: THREE.Mesh;
  basePos: THREE.Vector3; baseQuat: THREE.Quaternion; box: THREE.Box3;
  /** Raw STL box before the manifest translate/rotate (for the ground intro). */
  rawBox: THREE.Box3;
  /** Geometry-centre in the raw STL frame; interpolate this, not the mesh origin. */
  localCenter: THREE.Vector3;
};

type AssemblyMotionRecord = Omit<AssemblyRecord, 'mesh'>;

interface InsertLens {
  travelLen: number;
  twistLen: number;
  unseatLen: number;
  retractLen: number;
  insertLen: number;
  twistRadius: number;
}

interface AssemblyStepTiming {
  nodeId: string;
  start: number;
  end: number;
  flyLen: number;
  leadLen: number;
  insertLen: number;
  lens: InsertLens;
  motion: MotionPath;
  /** Scale at the far start F: real 1:1 when t<1, otherwise target scale t. */
  flightScale: number;
  targetScale: number;
  fCenter: THREE.Vector3;
  fQuat: THREE.Quaternion;
  pCenter: THREE.Vector3;
  groundPose: { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } | null;
  groundCenter: THREE.Vector3 | null;
}

interface AssemblyTimeline {
  steps: (AssemblyStepTiming | null)[];
  total: number;
  benchScale: number;
  targetScale: number;
  /** Present for reports with assemblyLevels: per-leaf pose drivers in timeline order. */
  leafEntries?: Map<string, HierLeafEntry[]>;
  hierarchical?: boolean;
  /**
   * Prelude before step 1: members attached to a host gather on the parts bench
   * from their own cells to the host's cell, forming their rigid group in
   * place. The group then flies to the table as one body, exactly as before.
   * This is display staging only — it adds no validated insertion step.
   */
  gather?: AssemblyGather;
}

type AssemblyPose = { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number };

interface AssemblyGatherEntry {
  nodeId: string;
  /** Root host the member gathers onto. */
  hostId: string;
  startPose: AssemblyPose;
  targetPose: AssemblyPose;
  start: number;
  duration: number;
}

interface AssemblyGather {
  duration: number;
  entries: Map<string, AssemblyGatherEntry>;
}

/** The bench camera pose handed over when 装配 is clicked. */
export interface AssemblyInitialView {
  position: [number, number, number];
  target: [number, number, number];
}

/** The bench placard data the assembly labels need. */
export interface AssemblyLabelSpec {
  id: string;
  name: string;
  tone: BenchTone;
  badge?: string;
}

interface AssemblyCameraTransition {
  startPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endPos: THREE.Vector3;
  endTarget: THREE.Vector3;
  duration: number;
}

/** Base travel speed of the bench gather phase at 1× (display mm / s). */
const ASSEMBLY_GATHER_SPEED_MM_PER_SEC = 350;
/** Minimum/maximum per-member beat: long enough to read, short enough to follow. */
const ASSEMBLY_GATHER_MIN_SEC = 0.18;
const ASSEMBLY_GATHER_MAX_SEC = 0.4;
/** A beat after every group has formed, before the first insertion step starts. */
const ASSEMBLY_GATHER_HOLD_SEC = 0.45;
/** Short camera glide when there is no gather prelude to hide it in. */
const ASSEMBLY_VIEW_INTRO_SEC = 0.4;
/** Camera glide to the assembly frame during a (now sequential) gather. */
const ASSEMBLY_GATHER_VIEW_SEC = 2.2;
/** Beat before that glide starts; keeps the first frames exactly on the bench view. */
const ASSEMBLY_CAMERA_HOLD_SEC = 0.4;

interface AssemblyPlacard {
  nodeId: string;
  rec: AssemblyRecord;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  /** Constant bench XY offset from the part centre to its placard centre. */
  offsetX: number;
  offsetY: number;
  /** Timeline unit where the part reaches its flight apex F; null = stays. */
  hideAt: number | null;
}

interface HierLeafEntry {
  stepIndex: number;
  /** Final-pose frame the driver/body was resolved in. */
  driver: AssemblyMotionRecord;
  /** Body member's final pose in that same frame. */
  memberBasePos: THREE.Vector3;
  memberBaseQuat: THREE.Quaternion;
  timing: AssemblyStepTiming;
}

function assemblyPoseCenter(localCenter: THREE.Vector3, pose: { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number }): THREE.Vector3 {
  return localCenter.clone().applyQuaternion(pose.quat).multiplyScalar(pose.scale).add(pose.pos);
}

function assemblyPoseFromCenter(
  localCenter: THREE.Vector3,
  center: THREE.Vector3,
  quat: THREE.Quaternion,
  scale: number,
): { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } {
  const pos = center.clone().sub(localCenter.clone().applyQuaternion(quat).multiplyScalar(scale));
  return { pos, quat: quat.clone(), scale };
}

function assemblyBoxAtPose(
  rawBox: THREE.Box3,
  pose: { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number },
): THREE.Box3 {
  const m = new THREE.Matrix4().compose(pose.pos, pose.quat, new THREE.Vector3(pose.scale, pose.scale, pose.scale));
  return rawBox.clone().applyMatrix4(m);
}

function insertLensFor(rec: AssemblyMotionRecord, m: MotionPath, targetScale: number): InsertLens {
  const travelLen = Math.abs(m.span);
  const twistRadius = rec.rawBox.getSize(new THREE.Vector3()).length() / 2 * targetScale;
  const twistLen = m.twist ? Math.abs(THREE.MathUtils.degToRad(m.twist.angleDeg)) * twistRadius : 0;
  const unseatLen = m.axis && typeof m.unseatMm === 'number' ? Math.abs(m.unseatMm) : 0;
  const retractLen = m.retract ? Math.abs(m.retract.distanceMm) : 0;
  const insertLen = Math.max(travelLen + twistLen + unseatLen + retractLen, 1e-6);
  return { travelLen, twistLen, unseatLen, retractLen, insertLen, twistRadius };
}

/**
 * The validated insertion path at the target display scale. Timed by its own
 * phase lengths (display mm-equivalent): the translation phases are linear (so
 * the same timeline speed means the same visual speed), and twist uses its
 * bounding-sphere arc length so a rotation is not instantaneous.
 */
function insertPoseAt(
  rec: AssemblyMotionRecord,
  m: MotionPath,
  lens: InsertLens,
  q: number,
  targetScale: number,
): { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } {
  const retractOff = m.retract ? m.retract.axis.clone().multiplyScalar(m.retract.distanceMm) : new THREE.Vector3();
  const unseatOff = m.axis && typeof m.unseatMm === 'number' ? m.axis.clone().multiplyScalar(m.unseatMm) : new THREE.Vector3();
  let pos = rec.basePos.clone().add(retractOff).add(unseatOff);
  let quat = rec.baseQuat.clone();
  if (m.twist) {
    const rot = new THREE.Quaternion().setFromAxisAngle(m.twist.axisDir, THREE.MathUtils.degToRad(m.twist.angleDeg));
    pos = m.twist.axisPoint.clone().add(pos.clone().sub(m.twist.axisPoint).applyQuaternion(rot));
    quat = rot.multiply(quat);
  }
  pos.addScaledVector(m.dir, m.span);
  let remaining = clamp01(q) * lens.insertLen;
  const phases: { kind: 'travel' | 'twist' | 'unseat' | 'retract'; len: number }[] = [
    { kind: 'travel', len: lens.travelLen },
  ];
  if (m.twist) phases.push({ kind: 'twist', len: lens.twistLen });
  if (m.axis && typeof m.unseatMm === 'number') phases.push({ kind: 'unseat', len: lens.unseatLen });
  if (m.retract) phases.push({ kind: 'retract', len: lens.retractLen });
  for (const ph of phases) {
    if (remaining <= 0) break;
    const local = ph.len > 1e-12 ? Math.min(1, remaining / ph.len) : 1;
    if (local > 0) {
      if (ph.kind === 'travel') pos.addScaledVector(m.dir, -m.span * local);
      else if (ph.kind === 'twist' && m.twist) {
        const qq = new THREE.Quaternion().setFromAxisAngle(
          m.twist.axisDir, THREE.MathUtils.degToRad(-m.twist.angleDeg * local),
        );
        pos = m.twist.axisPoint.clone().add(pos.clone().sub(m.twist.axisPoint).applyQuaternion(qq));
        quat = qq.multiply(quat);
      } else if (ph.kind === 'unseat' && m.axis && typeof m.unseatMm === 'number') {
        pos.addScaledVector(m.axis, -m.unseatMm * local);
      } else if (ph.kind === 'retract' && m.retract) {
        pos.addScaledVector(m.retract.axis, -m.retract.distanceMm * local);
      }
    }
    remaining -= ph.len;
  }
  return { pos, quat, scale: targetScale };
}

function poseAtStepLocal(
  rec: AssemblyMotionRecord,
  timing: AssemblyStepTiming,
  local: number,
): { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } {
  const total = timing.flyLen + timing.leadLen + timing.insertLen;
  let rem = Math.max(0, Math.min(local, total));
  if (timing.groundPose && timing.groundCenter && timing.flyLen > 1e-9 && rem <= timing.flyLen) {
    const u = rem / timing.flyLen;
    const center = timing.groundCenter.clone().lerp(timing.fCenter, u);
    const quat = timing.groundPose.quat.clone().slerp(timing.fQuat, u);
    const scale = timing.groundPose.scale + (timing.flightScale - timing.groundPose.scale) * u;
    return assemblyPoseFromCenter(rec.localCenter, center, quat, scale);
  }
  rem -= timing.flyLen;
  if (timing.leadLen > 1e-9 && rem <= timing.leadLen) {
    const u = rem / timing.leadLen;
    const center = timing.fCenter.clone().lerp(timing.pCenter, u);
    const scale = timing.flightScale + (timing.targetScale - timing.flightScale) * u;
    return assemblyPoseFromCenter(rec.localCenter, center, timing.fQuat, scale);
  }
  rem -= timing.leadLen;
  const q = timing.insertLen > 1e-9 ? clamp01(rem / timing.insertLen) : 1;
  return insertPoseAt(rec, timing.motion, timing.lens, q, timing.targetScale);
}

/** Build one step's display timing from its driver's final pose and start pose. */
function buildAssemblyStepTiming(
  host: AssemblyMotionRecord,
  m: MotionPath,
  groundPose: { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } | null,
  opts: { targetScale: number; flightScale: number; assemblyDiag: number; cursor: number; stepKey?: string },
): { timing: AssemblyStepTiming; cursor: number } {
  const lens = insertLensFor(host, m, opts.targetScale);
  const pPose = insertPoseAt(host, m, lens, 0, opts.targetScale);
  const pCenter = assemblyPoseCenter(host.localCenter, pPose);
  const seatCenter = assemblyPoseCenter(host.localCenter, {
    pos: host.basePos, quat: host.baseQuat, scale: opts.targetScale,
  });
  const rotatedSize = host.rawBox.clone()
    .applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(host.baseQuat))
    .getSize(new THREE.Vector3());
  const extentAlongDir = Math.abs(m.dir.x) * rotatedSize.x
    + Math.abs(m.dir.y) * rotatedSize.y
    + Math.abs(m.dir.z) * rotatedSize.z;
  const minStart = Math.max(
    opts.targetScale * m.span,
    1.5 * opts.flightScale * extentAlongDir,
    0.25 * opts.assemblyDiag,
  );
  const pAlong = pCenter.clone().sub(seatCenter).dot(m.dir);
  let leadLen = Math.max(0, minStart - pAlong);
  if (opts.targetScale < 1) leadLen = Math.max(leadLen, minStart * 0.25);
  const fCenter = pCenter.clone().addScaledVector(m.dir, leadLen);
  const fQuat = pPose.quat.clone();
  const groundCenter = groundPose ? assemblyPoseCenter(host.localCenter, groundPose) : null;
  const flyLen = groundCenter ? groundCenter.distanceTo(fCenter) : 0;
  const totalLen = Math.max(flyLen + leadLen + lens.insertLen, 1e-6);
  const timing: AssemblyStepTiming = {
    nodeId: opts.stepKey ?? host.nodeId,
    start: opts.cursor, end: opts.cursor + totalLen, flyLen, leadLen, insertLen: lens.insertLen,
    lens, motion: m, flightScale: opts.flightScale, targetScale: opts.targetScale,
    fCenter, fQuat, pCenter, groundPose, groundCenter,
  };
  return { timing, cursor: opts.cursor + totalLen };
}

function followerPoseFromBase(
  recBasePos: THREE.Vector3,
  recBaseQuat: THREE.Quaternion,
  hostBasePos: THREE.Vector3,
  hostBaseQuat: THREE.Quaternion,
  hostPose: AssemblyPose,
  baseScale: number,
): AssemblyPose {
  const deltaQ = hostPose.quat.clone().multiply(hostBaseQuat.clone().invert());
  // base positions are built at baseScale; the host may be shown at a smaller
  // scale on the bench, so the attached body's offset must shrink with it.
  const ratio = baseScale > 1e-9 ? hostPose.scale / baseScale : 1;
  const pos = hostPose.pos.clone().add(
    recBasePos.clone().sub(hostBasePos).multiplyScalar(ratio).applyQuaternion(deltaQ),
  );
  return { pos, quat: deltaQ.multiply(recBaseQuat), scale: hostPose.scale };
}

function assemblyFollowerPose(
  rec: AssemblyRecord,
  host: AssemblyRecord,
  hostPose: AssemblyPose,
  baseScale: number,
): AssemblyPose {
  return followerPoseFromBase(
    rec.basePos, rec.baseQuat, host.basePos, host.baseQuat, hostPose, baseScale,
  );
}

/**
 * The bench prelude for attachedTo groups.
 *
 * A group is a rigid body for its host's insertion step, but it must not be
 * BORN assembled: every member starts at its own parts-bench cell and gathers
 * onto the host's bench cell first. Only groups whose host has its own leaf
 * step are gathered — a component's prebuilt group step or an unplayable hosted
 * part keeps its previous still pose.
 */
function buildAttachedGather(opts: {
  records: readonly AssemblyRecord[];
  targetScale: number;
  attached: ReadonlyMap<string, string>;
  groundPoseOf: (id: string) => AssemblyPose | null;
  /** Leaf insertion step order; groups gather in the same host order. */
  leafStepOrder: readonly string[];
}): AssemblyGather | null {
  const byId = new Map(opts.records.map((r) => [r.nodeId, r]));
  const groups = new Map<string, AssemblyRecord[]>();
  for (const rec of opts.records) {
    let driver = rec.nodeId;
    for (let guard = 0; guard < 16 && opts.attached.get(driver); guard++) driver = opts.attached.get(driver)!;
    const list = groups.get(driver) ?? [];
    list.push(rec);
    groups.set(driver, list);
  }
  const leafStepIds = new Set(opts.leafStepOrder);
  const order = new Map(opts.leafStepOrder.map((id, i) => [id, i]));
  const orderedGroups = [...groups.entries()].sort(
    (a, b) => (order.get(a[0]) ?? 1e9) - (order.get(b[0]) ?? 1e9),
  );
  const entries = new Map<string, AssemblyGatherEntry>();
  const t = Math.max(opts.targetScale, 1e-9);
  let cursor = 0;
  for (const [driverId, members] of orderedGroups) {
    const host = byId.get(driverId);
    if (!host || members.length <= 1) continue;
    // Only a group whose host is itself an animated leaf step can gather at
    // its own bench cell; a component-level rigid step is already assembled.
    if (!leafStepIds.has(driverId)) continue;
    const hostGround = opts.groundPoseOf(driverId);
    if (!hostGround) continue;
    const hostBase = new THREE.Matrix4().compose(
      host.basePos, host.baseQuat, new THREE.Vector3(t, t, t),
    );
    const hostBaseInv = hostBase.clone().invert();
    const hostGroundMat = new THREE.Matrix4().compose(
      hostGround.pos, hostGround.quat, new THREE.Vector3(hostGround.scale, hostGround.scale, hostGround.scale),
    );
    for (const rec of members) {
      if (rec.nodeId === driverId) continue;
      const startPose = opts.groundPoseOf(rec.nodeId);
      if (!startPose) continue;
      const memberBase = new THREE.Matrix4().compose(
        rec.basePos, rec.baseQuat, new THREE.Vector3(t, t, t),
      );
      const target = new THREE.Matrix4().multiplyMatrices(
        hostGroundMat, new THREE.Matrix4().multiplyMatrices(hostBaseInv, memberBase),
      );
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      target.decompose(pos, quat, scl);
      const targetPose: AssemblyPose = { pos, quat, scale: scl.x };
      const from = assemblyPoseCenter(rec.localCenter, startPose);
      const to = assemblyPoseCenter(rec.localCenter, targetPose);
      const dist = from.distanceTo(to);
      if (dist <= 1e-6) continue;
      // `duration` is in TIMELINE UNITS (display mm at the base 500 mm/s), not
      // seconds: divide by the gather speed to get seconds, then multiply by
      // the base speed. Without the second factor a 3-second formation became
      // 3 display mm ≈ 6 ms and the whole prelude was a single frame.
      const duration = Math.min(
        Math.max(
          (dist / ASSEMBLY_GATHER_SPEED_MM_PER_SEC) * ASSEMBLY_SPEED_MM_PER_SEC,
          ASSEMBLY_GATHER_MIN_SEC * ASSEMBLY_SPEED_MM_PER_SEC,
        ),
        ASSEMBLY_GATHER_MAX_SEC * ASSEMBLY_SPEED_MM_PER_SEC,
      );
      // One member at a time, in host-step order then manifest order. This is
      // display staging only: the check has no per-member path to order.
      entries.set(rec.nodeId, {
        nodeId: rec.nodeId,
        hostId: driverId,
        startPose,
        targetPose,
        start: cursor,
        duration,
      });
      cursor += duration;
    }
  }
  if (entries.size === 0) return null;
  // Hold after the last group lets the viewer read the formed assemblies
  // before step 1 starts moving them to the assembly table.
  const duration = cursor + ASSEMBLY_GATHER_HOLD_SEC * ASSEMBLY_SPEED_MM_PER_SEC;
  return { duration, entries };
}

/** Pose of a gathering member at `position`, or null once its gather is over. */
function gatherPoseAt(
  rec: AssemblyRecord,
  entry: AssemblyGatherEntry,
  position: number,
): AssemblyPose | null {
  if (entry.duration <= 1e-9) return null;
  if (position >= entry.start + entry.duration) return null;
  if (position < entry.start) return entry.startPose;
  const u = clamp01((position - entry.start) / entry.duration);
  const from = assemblyPoseCenter(rec.localCenter, entry.startPose);
  const to = assemblyPoseCenter(rec.localCenter, entry.targetPose);
  const center = from.lerp(to, u);
  const quat = entry.startPose.quat.clone().slerp(entry.targetPose.quat, u);
  const scale = entry.startPose.scale + (entry.targetPose.scale - entry.startPose.scale) * u;
  return assemblyPoseFromCenter(rec.localCenter, center, quat, scale);
}

/** Override only the members still in their gather phase; step logic owns the rest. */
function applyGatherOverrides(
  records: readonly AssemblyRecord[],
  gather: AssemblyGather | undefined,
  position: number,
): void {
  if (!gather) return;
  for (const rec of records) {
    const entry = gather.entries.get(rec.nodeId);
    if (!entry) continue;
    const pose = gatherPoseAt(rec, entry, position);
    if (!pose) continue;
    rec.mesh.position.copy(pose.pos);
    rec.mesh.quaternion.copy(pose.quat);
    rec.mesh.scale.setScalar(pose.scale);
  }
}

interface StationGridShape {
  cols: number;
  cellW: number;
  cellD: number;
  width: number;
  depth: number;
}

function stationGridShape(
  ids: readonly string[],
  byId: ReadonlyMap<string, AssemblyRecord>,
  scale: number,
): StationGridShape {
  const n = Math.max(ids.length, 1);
  const gap = 12 * scale;
  let maxW = 16 * scale;
  let maxD = 16 * scale;
  for (const id of ids) {
    const rec = byId.get(id);
    if (!rec) continue;
    const sz = rec.rawBox.getSize(new THREE.Vector3());
    maxW = Math.max(maxW, sz.x * scale);
    maxD = Math.max(maxD, sz.y * scale);
  }
  const cols = Math.max(1, Math.min(ids.length || 1, Math.ceil(Math.sqrt(n * 1.6))));
  const cellW = maxW + gap;
  const cellD = maxD + gap;
  return {
    cols,
    cellW,
    cellD,
    width: cols * cellW,
    depth: Math.ceil(n / cols) * cellD,
  };
}

/** Lay a component/root leaf grid above (main bench) or below (local station) an anchor. */
function layoutStationCells(
  ids: readonly string[],
  byId: ReadonlyMap<string, AssemblyRecord>,
  scale: number,
  centerX: number,
  anchorY: number,
  side: 'above' | 'below',
): { cells: Map<string, { x: number; y: number }>; box: THREE.Box3 } {
  if (ids.length === 0) {
    return {
      cells: new Map(),
      box: new THREE.Box3(new THREE.Vector3(centerX, anchorY, 0), new THREE.Vector3(centerX, anchorY, 0)),
    };
  }
  const shape = stationGridShape(ids, byId, scale);
  const cells = new Map<string, { x: number; y: number }>();
  ids.forEach((id, i) => {
    const col = i % shape.cols;
    const row = Math.floor(i / shape.cols);
    const x = centerX - shape.width / 2 + (col + 0.5) * shape.cellW;
    const y = side === 'above'
      ? anchorY + (row + 0.5) * shape.cellD
      : anchorY - (row + 0.5) * shape.cellD;
    cells.set(id, { x, y });
  });
  const minX = centerX - shape.width / 2;
  const maxX = centerX + shape.width / 2;
  const minY = side === 'above' ? anchorY : anchorY - shape.depth;
  const maxY = side === 'above' ? anchorY + shape.depth : anchorY;
  return {
    cells,
    box: new THREE.Box3(new THREE.Vector3(minX, minY, 0), new THREE.Vector3(maxX, maxY, 0)),
  };
}

interface AssemblyStation {
  levelId: string;
  table: BenchTable;
  /** Root-display translation that puts this component on its own local table. */
  shift: THREE.Vector3;
  cells: Map<string, { x: number; y: number }>;
  /** Table + start-cell footprint, for framing/visibility. */
  box: THREE.Box3;
  tableGroup: THREE.Group | null;
}

interface HierarchyStepInfo {
  levelId: string;
  levelLabel: string;
  levelStep: number;
  levelTotal: number;
  nodeId: string;
  name: string;
  kind: 'leaf' | 'group';
  groupCount?: number;
  source: AssemblyPlan['source'];
  motion: MotionPath;
}

interface HierarchyBuildResult {
  plan: AssemblyPlan;
  timeline: AssemblyTimeline;
  meta: HierarchyStepInfo[];
  tables: THREE.Group[];
  frame: THREE.Box3;
  groundBounds: { minX: number; maxX: number; minY: number; maxY: number };
}

function buildHierarchyAnimation(opts: {
  scene: THREE.Scene;
  records: AssemblyRecord[];
  tree: AssemblyTreePlan;
  targetScale: number;
  offset: THREE.Vector3;
  ground: BenchGroundLayout | null;
  mode: string;
  levelName: (id: string) => string;
  rootLabel: string;
  attached: ReadonlyMap<string, string>;
}): HierarchyBuildResult | null {
  const { records, tree, targetScale, mode } = opts;
  const byId = new Map(records.map((r) => [r.nodeId, r]));
  const rootPlan = tree.root;
  const rootOffset = opts.offset.clone();
  const s = opts.ground?.scale && opts.ground.scale > 0 ? opts.ground.scale : 1;
  const flightScale = Math.max(1, targetScale);
  const tableBox = (t: BenchTable): THREE.Box3 => new THREE.Box3(
    new THREE.Vector3(t.x - t.side / 2, t.y - t.side / 2, 0),
    new THREE.Vector3(t.x + t.side / 2, t.y + t.side / 2, 0),
  );
  const unionRecords = (list: AssemblyRecord[]): THREE.Box3 => {
    const b = new THREE.Box3();
    for (const r of list) b.union(r.box);
    return b;
  };

  const rootBoxNow = unionRecords(records);
  if (rootBoxNow.isEmpty()) return null;
  let mainTable: BenchTable;
  if (opts.ground?.table) mainTable = opts.ground.table;
  else {
    const size = rootBoxNow.getSize(new THREE.Vector3());
    const side = Math.max(120, Math.max(size.x, size.y) * 1.2);
    mainTable = { x: 0, y: 0, side };
    const c = rootBoxNow.getCenter(new THREE.Vector3());
    const fix = new THREE.Vector3(-c.x, -c.y, -rootBoxNow.min.z);
    rootOffset.add(fix);
    for (const rec of records) {
      rec.basePos.add(fix);
      rec.box.translate(fix);
      rec.mesh.position.copy(rec.basePos);
    }
    rootBoxNow.translate(fix);
  }

  const followersByRoot = new Map<string, AssemblyRecord[]>();
  for (const rec of records) {
    let driver = rec.nodeId;
    for (let guard = 0; guard < 16 && opts.attached.get(driver); guard++) driver = opts.attached.get(driver)!;
    const list = followersByRoot.get(driver) ?? [];
    list.push(rec);
    followersByRoot.set(driver, list);
  }

  const componentLeafIds = new Set<string>();
  for (const plan of Object.values(rootPlan.units)) for (const id of plan.leafIds) componentLeafIds.add(id);
  const rootLeafRecs = records.filter((r) => !componentLeafIds.has(r.nodeId));

  interface StationInfo {
    id: string;
    plan: AssemblyLevelPlan;
    leaves: AssemblyRecord[];
    box: THREE.Box3;
    side: number;
    shape: StationGridShape;
    table: BenchTable;
    shift: THREE.Vector3;
    cells: Map<string, { x: number; y: number }>;
    stationBox: THREE.Box3;
    tableGroup: THREE.Group | null;
  }
  const gap = 64;
  const infos: StationInfo[] = [];
  for (const [id, plan] of Object.entries(rootPlan.units)) {
    const leaves = plan.leafIds.map((leaf) => byId.get(leaf)).filter((r): r is AssemblyRecord => Boolean(r));
    if (leaves.length === 0) continue;
    const box = unionRecords(leaves);
    const size = box.getSize(new THREE.Vector3());
    const side = Math.max(80, 1.18 * Math.max(size.x, size.y));
    const shape = stationGridShape(leaves.map((r) => r.nodeId), byId, s);
    infos.push({
      id, plan, leaves, box, side, shape,
      table: { x: 0, y: 0, side },
      shift: new THREE.Vector3(),
      cells: new Map(),
      stationBox: new THREE.Box3(),
      tableGroup: null,
    });
  }
  const totalW = infos.reduce((sum, info) => sum + Math.max(info.side, info.shape.width), 0)
    + gap * Math.max(0, infos.length - 1);
  let cursorX = mainTable.x - totalW / 2;
  const rowTop = mainTable.y - mainTable.side / 2 - gap;
  for (const info of infos) {
    const workW = Math.max(info.side, info.shape.width);
    const cx = cursorX + workW / 2;
    const table: BenchTable = { x: cx, y: rowTop - info.side / 2, side: info.side };
    const c = info.box.getCenter(new THREE.Vector3());
    const shift = new THREE.Vector3(cx - c.x, table.y - c.y, -info.box.min.z);
    const layout = layoutStationCells(info.leaves.map((r) => r.nodeId), byId, s, cx, table.y - info.side / 2 - 36, 'below');
    const sb = tableBox(table);
    sb.union(layout.box);
    for (const leaf of info.leaves) sb.union(leaf.box.clone().translate(shift));
    info.table = table;
    info.shift = shift;
    info.cells = layout.cells;
    info.stationBox = sb;
    cursorX += workW + gap;
  }
  const rootLayout = layoutStationCells(
    rootLeafRecs.map((r) => r.nodeId), byId, s, mainTable.x, mainTable.y + mainTable.side / 2 + 36, 'above',
  );
  const workspaceBox = tableBox(mainTable);
  workspaceBox.union(rootLayout.box);
  for (const info of infos) workspaceBox.union(info.stationBox);

  // Every leaf's own bench cell (root cells above the main table, component
  // cells below their local table) — the start of the attached-group gather.
  const startCells = new Map<string, { x: number; y: number }>();
  for (const info of infos) for (const [id, cell] of info.cells) startCells.set(id, cell);
  for (const [id, cell] of rootLayout.cells) startCells.set(id, cell);

  const tables: THREE.Group[] = [];
  const addTable = (table: BenchTable, label: string): THREE.Group => {
    const g = makeAssemblyTable(table, label);
    opts.scene.add(g);
    tables.push(g);
    return g;
  };
  const modeUnit = mode.startsWith('unit:') ? mode.slice('unit:'.length) : null;
  const mainTableGroup = addTable(mainTable, tr('bench.assemblyTable'));
  mainTableGroup.visible = !modeUnit;
  for (const info of infos) {
    const g = addTable(info.table, tr('ui.assembly.localTable', { name: opts.levelName(info.id) }));
    g.visible = !modeUnit || modeUnit === info.id;
    info.tableGroup = g;
  }
  const visibleLeafIds = modeUnit
    ? new Set(infos.find((info) => info.id === modeUnit)?.plan.leafIds ?? [])
    : null;
  for (const rec of records) rec.mesh.visible = !visibleLeafIds || visibleLeafIds.has(rec.nodeId);

  const stationByLevel = new Map<string, StationInfo>();
  const registerNested = (plan: AssemblyLevelPlan, rootInfo: StationInfo): void => {
    stationByLevel.set(plan.id, rootInfo);
    for (const child of Object.values(plan.units)) registerNested(child, rootInfo);
  };
  for (const info of infos) registerNested(info.plan, info);

  const rootDisplayBox = unionRecords(records);
  interface LevelCtx {
    levelId: string;
    shift: THREE.Vector3;
    cells: Map<string, { x: number; y: number }>;
    diag: number;
    station: StationInfo | null;
  }
  const rootCtx: LevelCtx = {
    levelId: rootPlan.id,
    shift: new THREE.Vector3(),
    cells: rootLayout.cells,
    diag: rootDisplayBox.getSize(new THREE.Vector3()).length(),
    station: null,
  };
  const ctxForLevel = (levelId: string): LevelCtx => {
    const station = stationByLevel.get(levelId);
    if (!station) return rootCtx;
    return {
      levelId,
      shift: station.shift,
      cells: station.cells,
      diag: station.box.getSize(new THREE.Vector3()).length(),
      station,
    };
  };

  const timings: (AssemblyStepTiming | null)[] = [];
  const drivers: (AssemblyMotionRecord | null)[] = [];
  const meta: HierarchyStepInfo[] = [];
  const leafEntries = new Map<string, HierLeafEntry[]>();
  let cursor = 0;
  const addLeafEntry = (
    member: AssemblyRecord,
    stepIndex: number,
    driver: AssemblyMotionRecord,
    timing: AssemblyStepTiming,
    memberBasePos: THREE.Vector3,
    memberBaseQuat: THREE.Quaternion,
  ): void => {
    const list = leafEntries.get(member.nodeId) ?? [];
    list.push({ stepIndex, driver, timing, memberBasePos, memberBaseQuat });
    leafEntries.set(member.nodeId, list);
  };
  const pushStep = (
    driver: AssemblyMotionRecord,
    timing: AssemblyStepTiming,
    info: HierarchyStepInfo,
    members: { rec: AssemblyRecord; basePos: THREE.Vector3; baseQuat: THREE.Quaternion }[],
  ): void => {
    const stepIndex = timings.length;
    timings.push(timing);
    drivers.push(driver);
    meta.push(info);
    for (const m of members) addLeafEntry(m.rec, stepIndex, driver, timing, m.basePos, m.baseQuat);
    cursor = timing.end;
  };
  const leafStep = (
    level: AssemblyLevelPlan,
    step: AssemblyLevelPlan['steps'][number],
    ctx: LevelCtx,
    levelLabel: string,
    levelStep: number,
    levelTotal: number,
  ): void => {
    const rec = byId.get(step.nodeId);
    if (!rec) return;
    const { mesh: _mesh, ...base } = rec;
    const driver: AssemblyMotionRecord = {
      ...base,
      basePos: rec.basePos.clone().add(ctx.shift),
      baseQuat: rec.baseQuat.clone(),
      box: rec.box.clone().translate(ctx.shift),
    };
    const motion = decorateMotionPath(step.motion, targetScale, rootOffset.clone().add(ctx.shift));
    let groundPose: { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } | null = null;
    const cell = ctx.cells.get(step.nodeId);
    if (cell) {
      const rawCenter = rec.rawBox.getCenter(new THREE.Vector3());
      groundPose = {
        pos: new THREE.Vector3(cell.x - rawCenter.x * s, cell.y - rawCenter.y * s, -rec.rawBox.min.z * s),
        quat: new THREE.Quaternion(),
        scale: s,
      };
    }
    const { timing } = buildAssemblyStepTiming(driver, motion, groundPose, {
      targetScale, flightScale, assemblyDiag: ctx.diag, cursor,
    });
    cursor = timing.end;
    const memberRecs = (followersByRoot.get(step.nodeId) ?? [rec])
      .filter((m) => m.nodeId === rec.nodeId || level.leafIds.includes(m.nodeId));
    if (!memberRecs.some((m) => m.nodeId === rec.nodeId)) memberRecs.unshift(rec);
    const members = memberRecs.map((m) => ({
      rec: m, basePos: m.basePos.clone().add(ctx.shift), baseQuat: m.baseQuat.clone(),
    }));
    pushStep(driver, timing, {
      levelId: level.id,
      levelLabel,
      levelStep,
      levelTotal,
      nodeId: step.nodeId,
      name: rec.name,
      kind: 'leaf',
      groupCount: memberRecs.length,
      source: level.source,
      motion: step.motion,
    }, members);
  };
  const groupStep = (
    parentLevel: AssemblyLevelPlan,
    step: AssemblyLevelPlan['steps'][number],
    component: AssemblyLevelPlan,
    parentCtx: LevelCtx,
    levelLabel: string,
    levelStep: number,
    levelTotal: number,
  ): void => {
    const leaves = component.leafIds.map((id) => byId.get(id)).filter((r): r is AssemblyRecord => Boolean(r));
    if (leaves.length === 0) return;
    const parentShift = parentCtx.shift;
    const parentBox = new THREE.Box3();
    const rootBox = new THREE.Box3();
    for (const r of leaves) {
      parentBox.union(r.box.clone().translate(parentShift));
      rootBox.union(r.box);
    }
    const pivotFinal = parentBox.getCenter(new THREE.Vector3());
    const rootCenter = rootBox.getCenter(new THREE.Vector3());
    const station = stationByLevel.get(step.nodeId) ?? stationByLevel.get(component.id) ?? parentCtx.station;
    const ownShift = station?.shift ?? new THREE.Vector3();
    const pivotLocal = rootCenter.clone().add(ownShift);
    const size = rootBox.getSize(new THREE.Vector3());
    const rawSize = size.clone().divideScalar(Math.max(targetScale, 1e-6));
    const driver: AssemblyMotionRecord = {
      nodeId: step.nodeId,
      name: opts.levelName(step.nodeId),
      basePos: pivotFinal.clone(),
      baseQuat: new THREE.Quaternion(),
      box: parentBox.clone(),
      rawBox: new THREE.Box3(rawSize.clone().multiplyScalar(-0.5), rawSize.clone().multiplyScalar(0.5)),
      localCenter: new THREE.Vector3(),
    };
    const motion = decorateMotionPath(step.motion, targetScale, rootOffset.clone().add(parentShift));
    const groundPose = { pos: pivotLocal, quat: new THREE.Quaternion(), scale: targetScale };
    const { timing } = buildAssemblyStepTiming(driver, motion, groundPose, {
      targetScale, flightScale, assemblyDiag: parentCtx.diag, cursor,
    });
    cursor = timing.end;
    const members = leaves.map((r) => ({
      rec: r, basePos: r.basePos.clone().add(parentShift), baseQuat: r.baseQuat.clone(),
    }));
    pushStep(driver, timing, {
      levelId: parentLevel.id,
      levelLabel,
      levelStep,
      levelTotal,
      nodeId: step.nodeId,
      name: opts.levelName(step.nodeId),
      kind: 'group',
      groupCount: leaves.length,
      source: parentLevel.source,
      motion: step.motion,
    }, members);
  };
  const appendLevelSteps = (level: AssemblyLevelPlan, ctx: LevelCtx, label: string): void => {
    const total = level.steps.length;
    level.steps.forEach((step, i) => {
      const comp = level.units[step.nodeId];
      if (comp) groupStep(level, step, comp, ctx, label, i + 1, total);
      else leafStep(level, step, ctx, label, i + 1, total);
    });
  };
  const emitSubtreeInternals = (level: AssemblyLevelPlan, ctx: LevelCtx, label: string): void => {
    for (const step of level.steps) {
      const sub = level.units[step.nodeId];
      if (sub) emitSubtreeInternals(sub, ctxForLevel(sub.id), opts.levelName(sub.id));
    }
    appendLevelSteps(level, ctx, label);
  };

  if (mode.startsWith('unit:')) {
    const want = mode.slice('unit:'.length);
    const direct = infos.find((info) => info.id === want || info.plan.leafIds.includes(want))
      ?? (() => {
        for (const info of infos) {
          const stack: AssemblyLevelPlan[] = [info.plan];
          while (stack.length) {
            const cur = stack.pop()!;
            if (cur.id === want) return info;
            for (const child of Object.values(cur.units)) stack.push(child);
          }
        }
        return undefined;
      })();
    let targetPlan: AssemblyLevelPlan | undefined;
    if (direct) {
      const stack: AssemblyLevelPlan[] = [direct.plan];
      while (stack.length) {
        const cur = stack.pop()!;
        if (cur.id === want) { targetPlan = cur; break; }
        for (const child of Object.values(cur.units)) stack.push(child);
      }
    }
    if (targetPlan) emitSubtreeInternals(targetPlan, ctxForLevel(targetPlan.id), opts.levelName(targetPlan.id));
  } else if (mode === 'root') {
    appendLevelSteps(rootPlan, rootCtx, opts.rootLabel);
  } else {
    // Continuous total assembly: every component's internal steps first, then root steps.
    for (const info of infos) emitSubtreeInternals(info.plan, ctxForLevel(info.id), opts.levelName(info.id));
    appendLevelSteps(rootPlan, rootCtx, opts.rootLabel);
  }

  const unavailableAll = tree.levels.flatMap((level) => level.unavailable);
  const plan: AssemblyPlan = {
    source: rootPlan.source,
    steps: meta.map((m) => ({ nodeId: m.nodeId, motion: m.motion })),
    unavailable: unavailableAll,
    issues: rootPlan.issues,
  };
  // Attached groups inside a component gather on that component's local bench
  // before their host's leaf step. Groups whose only step is the component's
  // whole-body move stay prebuilt, as before.
  const gather = buildAttachedGather({
    records: records.filter((r) => r.mesh.visible),
    targetScale,
    attached: opts.attached,
    groundPoseOf: (id) => {
      const cell = startCells.get(id);
      const rec = byId.get(id);
      if (!cell || !rec) return null;
      const rawCenter = rec.rawBox.getCenter(new THREE.Vector3());
      return {
        pos: new THREE.Vector3(cell.x - rawCenter.x * s, cell.y - rawCenter.y * s, -rec.rawBox.min.z * s),
        quat: new THREE.Quaternion(),
        scale: s,
      };
    },
    leafStepOrder: timings.filter((t): t is AssemblyStepTiming => Boolean(t)).map((t) => t.nodeId),
  });
  if (gather) {
    for (const tm of timings) {
      if (!tm) continue;
      tm.start += gather.duration;
      tm.end += gather.duration;
    }
    cursor += gather.duration;
  }
  const timeline: AssemblyTimeline = {
    steps: timings,
    total: cursor,
    benchScale: s,
    targetScale,
    leafEntries,
    hierarchical: true,
    ...(gather ? { gather } : {}),
  };

  const frame = new THREE.Box3();
  const selectedStation = modeUnit ? infos.find((info) => info.id === modeUnit) : undefined;
  if (selectedStation) {
    frame.union(selectedStation.stationBox);
  } else {
    frame.union(workspaceBox);
    frame.union(rootDisplayBox);
    for (const info of infos) frame.union(info.box.clone().translate(info.shift));
  }
  if (gather) {
    for (const entry of gather.entries.values()) {
      const rec = byId.get(entry.nodeId);
      if (!rec) continue;
      frame.union(assemblyBoxAtPose(rec.rawBox, entry.startPose));
      frame.union(assemblyBoxAtPose(rec.rawBox, entry.targetPose));
    }
  }
  for (let i = 0; i < timings.length; i++) {
    const timing = timings[i];
    const driver = drivers[i];
    if (!timing || !driver) continue;
    const len = timing.end - timing.start;
    for (let k = 0; k <= 4; k++) {
      const hp = poseAtStepLocal(driver, timing, (len * k) / 4);
      frame.union(assemblyBoxAtPose(driver.rawBox, hp));
    }
  }
  frame.min.z = 0;
  const groundBounds = {
    minX: workspaceBox.min.x,
    maxX: workspaceBox.max.x,
    minY: workspaceBox.min.y,
    maxY: workspaceBox.max.y,
  };
  return { plan, timeline, meta, tables, frame, groundBounds };
}

/**
 * 装配视图: the declared/validated assembly paths played as a step animation.
 * Same player frame as the simulation playback (viewport + transport + timeline
 * + speed); the motion is the reverse of the check's removal path.
 *
 * One path source, two consumers: `resolveAssemblyPlan` is the same
 * `assembly-path.ts` module the exploded preview's hints come from.
 */
export function AssemblyPlaybackView(props: {
  parts: PartSpec[];
  /** Bench placards; the assembly view follows them and hides them at F. */
  labels?: AssemblyLabelSpec[];
  /** Display names for assembly component levels (keyed by manifest node id). */
  levelNames?: Record<string, string>;
  /** Latest assembly-check run id (report carries insertions + assemblySequence). */
  runId: string | null;
  background?: string;
  backgroundId?: string | null;
  onPickBackground?: (id: string | null) => void;
  /** Start the assembly automatically after the parts fly up from the table. */
  autoPlay?: boolean;
  /** The contract bench's table layout: the parts' ground start positions. */
  ground?: BenchGroundLayout | null;
  /**
   * Bench camera pose at the 装配 click. The first frame must be the same view
   * (the parts are already on that ground); the camera then eases to the
   * assembly frame before step 1. Used once per mount.
   */
  initialView?: AssemblyInitialView | null;
  /** Caption/filename for the screenshot chip. */
  shotLabel?: string;
  onScreenshot?: ShotStateCallback;
  /** Toggle back to the 契约和装配 bench (the same 装配 chip is the exit). */
  onToggleAssembly?: () => void;
}): React.ReactElement {
  const [report, setReport] = useState<AssemblyCheckReportLike | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [plan, setPlan] = useState<AssemblyPlan | null>(null);
  const [ready, setReady] = useState(0);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [load, setLoad] = useState<{ done: number; total: number } | null>(null);
  const [partsOpen, setPartsOpen] = useState(false);
  const [partsHot, setPartsHot] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [collapsedLevels, setCollapsedLevels] = useState<Set<string>>(new Set());
  const [timelineTotal, setTimelineTotal] = useState(0);
  const [hierarchyMeta, setHierarchyMeta] = useState<HierarchyStepInfo[]>([]);
  const [hierMode, setHierMode] = useState<string>('continuous');
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneHandle | null>(null);
  const recordsRef = useRef<AssemblyRecord[]>([]);
  const labelsRef = useRef<AssemblyPlacard[]>([]);
  const planRef = useRef<AssemblyPlan | null>(null);
  const attachedRef = useRef<Map<string, string>>(new Map());
  /** Per-step timing (display-mm timeline), built with the scene. */
  const timelineRef = useRef<AssemblyTimeline | null>(null);
  /** Fixed tabletop plane (z=0); nothing may render below it. */
  const floorZRef = useRef(0);
  const tableSpecRef = useRef<BenchTable | null>(null);
  const groundInfoRef = useRef<{
    bounds: { minX: number; maxX: number; minY: number; maxY: number };
    padding: number;
    minX: number; maxX: number; minY: number; maxY: number;
  } | null>(null);
  const clipStepsRef = useRef<number[]>([]);
  const [clipSteps, setClipSteps] = useState<{ [step: number]: number }>({});
  // Every part starts on the bench table; its own step flies it up, inserts it
  // and seats it. `startedRef` makes the automatic playback fire once per mount.
  const startedRef = useRef(false);
  const pendingInitialViewRef = useRef<AssemblyInitialView | null>(props.initialView ?? null);
  const usedInitialViewRef = useRef(false);
  const cameraTransitionRef = useRef<AssemblyCameraTransition | null>(null);
  const cameraUserMovedRef = useRef(false);
  const posRef = useRef(0);
  posRef.current = pos;
  useGround(sceneRef, props.background);

  const partsKey = props.parts.map((p) => `${p.nodeId ?? p.name}:${p.url}`).join('|');
  const labelsKey = (props.labels ?? [])
    .map((l) => `${l.id}:${l.name}:${l.tone}:${l.badge ?? ''}`).join('|');
  const total = plan?.steps.length ?? 0;

  // 1) the latest assembly-check report (the only artifact holding paths + order)
  useEffect(() => {
    let dead = false;
    setReport(null); setLoadErr(null); setErr(null); setPlan(null);
    setPos(0); setPlaying(false); setReady(0);
    setClipSteps({}); clipStepsRef.current = [];
    setTimelineTotal(0); timelineRef.current = null;
    setHierarchyMeta([]); setHierMode('continuous');
    setStepsOpen(false); setCollapsedLevels(new Set()); setPartsOpen(false);
    groundInfoRef.current = null;
    startedRef.current = false;
    if (!props.runId) { setLoadErr(tr('ui.assembly.noRun')); return; }
    void (async () => {
      try {
        const res = await fetch(withProject(`/api/cad/run/report?id=${encodeURIComponent(props.runId!)}`));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json() as AssemblyCheckReportLike;
        if (dead) return;
        if (!data || !Array.isArray(data.insertions)) { setLoadErr(tr('ui.assembly.noPath')); return; }
        setReport(data);
      } catch { if (!dead) setLoadErr(tr('ui.assembly.noReport')); }
    })();
    return () => { dead = true; };
  }, [props.runId]);

  // 2) scene: one mesh per part, seated pose; plan built from report + world boxes
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !report) return;
    const handle = createScene(mount, props.background, { lockTopView: true });
    if (!handle) { setErr(tr('playback.webgl')); return; }
    sceneRef.current = handle;
    // Use the bench camera only for the FIRST scene build of this mount. A later
    // scope change (continuous / root / component) must refit to its own frame.
    const useInitialView = Boolean(pendingInitialViewRef.current && !usedInitialViewRef.current);
    cameraTransitionRef.current = null;
    cameraUserMovedRef.current = false;
    const onCameraStart = () => { cameraUserMovedRef.current = true; };
    handle.controls.addEventListener('start', onCameraStart);
    const applyInitialCamera = (viewDuration: number): void => {
      if (!useInitialView || !pendingInitialViewRef.current) return;
      const initial = pendingInitialViewRef.current;
      const endPos = handle.camera.position.clone();
      const endTarget = handle.controls.target.clone();
      const startPos = new THREE.Vector3(...initial.position);
      const startTarget = new THREE.Vector3(...initial.target);
      handle.camera.up.set(0, 1, 0);
      handle.camera.position.copy(startPos);
      handle.controls.target.copy(startTarget);
      handle.camera.lookAt(startTarget);
      handle.controls.update();
      cameraTransitionRef.current = {
        startPos, startTarget, endPos, endTarget, duration: Math.max(viewDuration, 1e-6),
      };
      usedInitialViewRef.current = true;
    };
    const attached = new Map<string, string>();
    for (const p of props.parts) if (p.attachedTo) attached.set(p.nodeId ?? p.name, p.attachedTo);
    attachedRef.current = attached;
    /**
     * Curved-bench labels for the assembly demo. The bench placard (name, state
     * bar, count) is reproduced at the exact bench spot so the click is
     * continuous; each label then follows its part on the ground plane and
     * disappears when that part reaches its flight apex F (the far point before
     * approach/insertion). Parts with no insertion step keep their label.
     */
    const makePlacards = (records: readonly AssemblyRecord[], timeline: AssemblyTimeline): void => {
      for (const old of labelsRef.current) {
        old.mesh.removeFromParent();
        old.material.map?.dispose();
        old.material.dispose();
        old.mesh.geometry.dispose();
      }
      labelsRef.current = [];
      const specs = props.labels;
      const cells = new Map((props.ground?.cells ?? []).map((c) => [c.id, c]));
      if (!specs || specs.length === 0 || cells.size === 0) return;
      const byId = new Map(records.map((r) => [r.nodeId, r]));
      const hideAt = new Map<string, number>();
      if (timeline.hierarchical && timeline.leafEntries) {
        for (const [id, entries] of timeline.leafEntries) {
          let t = -Infinity;
          for (const en of entries) t = Math.max(t, en.timing.start + en.timing.flyLen);
          if (Number.isFinite(t) && t > 0) hideAt.set(id, t);
        }
      } else {
        for (const timing of timeline.steps) {
          if (!timing) continue;
          for (const rec of records) {
            let d = rec.nodeId;
            for (let guard = 0; guard < 16 && attached.get(d); guard++) d = attached.get(d)!;
            if (d !== timing.nodeId) continue;
            const t = timing.start + timing.flyLen;
            const prev = hideAt.get(rec.nodeId);
            if (prev === undefined || t > prev) hideAt.set(rec.nodeId, t);
          }
        }
      }
      for (const spec of specs) {
        const rec = byId.get(spec.id);
        const cell = cells.get(spec.id);
        if (!rec || !cell) continue;
        // In a scoped (component/root) hierarchy view a part outside the current
        // timeline is not part of this assembly reading; its bench label would
        // be a stray. Flat reports keep labels for unplayed parts on purpose.
        if (timeline.hierarchical && !hideAt.has(spec.id)) continue;
        const w = cell.plateW ?? PLACARD_W;
        const h = cell.plateH ?? PLACARD_H;
        const plateX = cell.plateX ?? cell.x;
        const plateY = cell.plateY ?? cell.y;
        const material = new THREE.MeshBasicMaterial({
          map: placardTexture({ name: spec.name, tone: spec.tone, badge: spec.badge }),
          transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
        mesh.rotation.set(0, 0, 0);
        mesh.renderOrder = 2;
        mesh.position.set(plateX, plateY, PLACARD_LIFT);
        handle.scene.add(mesh);
        labelsRef.current.push({
          nodeId: spec.id, rec, mesh, material,
          offsetX: plateX - cell.x, offsetY: plateY - cell.y,
          hideAt: hideAt.get(spec.id) ?? null,
        });
      }
    };
    let dead = false;
    let tableGroup: THREE.Group | null = null;
    let hierarchyTables: THREE.Group[] = [];
    setLoad({ done: 0, total: props.parts.length });
    setErr(null);

    void (async () => {
      const box = new THREE.Box3();
      const records: typeof recordsRef.current = [];
      for (let i = 0; i < props.parts.length; i++) {
        const part = props.parts[i]!;
        try {
          let buf = runMeshCache.get(part.url);
          if (!buf) {
            const res = await fetch(part.url);
            if (!res.ok) continue;
            buf = await res.arrayBuffer();
            runMeshCache.set(part.url, buf);
          }
          if (dead) return;
          const geo = new STLLoader().parse(buf);
          geo.computeBoundingBox();
          const rawBox = (geo.boundingBox ?? new THREE.Box3()).clone();
          const material = new THREE.MeshStandardMaterial({
            color: part.color ?? partColor(part.name, i, false),
            metalness: 0.1, roughness: 0.6,
            transparent: true, opacity: 0.94,
          });
          const mesh = new THREE.Mesh(geo, material);
          if (part.rotate) mesh.rotation.copy(placementEuler(part.rotate));
          if (part.translate) mesh.position.set(part.translate[0] ?? 0, part.translate[1] ?? 0, part.translate[2] ?? 0);
          mesh.updateMatrixWorld(true);
          handle.scene.add(mesh);
          const partBox = new THREE.Box3().setFromObject(mesh);
          box.union(partBox);
          const localCenter = rawBox.getCenter(new THREE.Vector3());
          records.push({
            nodeId: part.nodeId ?? part.name, name: part.name, mesh,
            basePos: mesh.position.clone(), baseQuat: mesh.quaternion.clone(), box: partBox, rawBox, localCenter,
          });
        } catch { /* skip a part that failed to load */ }
        if (dead) return;
        setLoad({ done: i + 1, total: props.parts.length });
      }
      if (dead) return;
      setLoad(null);
      if (records.length === 0) { setErr(tr('playback.fluidLoadFailed')); return; }
      recordsRef.current = records;
      // Resolve the plan on REAL boxes first: the check's spans and part extents
      // are measured in mm. Display scaling comes afterwards.
      const realBoxes = new Map(records.map((r) => [r.nodeId, r.box]));
      const tree = resolveAssemblyTree(report, records.map((r) => r.nodeId), realBoxes);

      // Scale story: the bench shows parts at its display scale `s`. The
      // assembled product is fitted to the square table, so its footprint
      // fills ~88% of the table side (bbox area ~77%) whether that means
      // shrinking or enlarging. t is no longer capped at 1: a small machine is
      // scaled UP to occupy the table. When t<1 the far start still passes
      // through real 1:1 (s → 1 → t); when t≥1 the far start is already t
      // (s → t), avoiding a pointless shrink-then-grow.
      const s = props.ground?.scale && props.ground.scale > 0 ? props.ground.scale : 1;
      const table = props.ground?.table ?? null;
      tableSpecRef.current = table;
      const realSize = box.getSize(new THREE.Vector3());
      const realFoot = Math.max(realSize.x, realSize.y);
      const targetScale = table && realFoot > 1e-9
        ? Math.max(0.05, table.side / (1.14 * realFoot))
        : 1;
      const flightScale = Math.max(1, targetScale);
      const offset = new THREE.Vector3();
      if (table) {
        const c = box.getCenter(new THREE.Vector3());
        offset.set(table.x - c.x * targetScale, table.y - c.y * targetScale, -box.min.z * targetScale);
      }
      for (const rec of records) {
        rec.basePos.multiplyScalar(targetScale).add(offset);
        rec.box = new THREE.Box3(
          rec.box.min.clone().multiplyScalar(targetScale).add(offset),
          rec.box.max.clone().multiplyScalar(targetScale).add(offset),
        );
        rec.mesh.scale.setScalar(targetScale);
        rec.mesh.position.copy(rec.basePos);
        rec.mesh.quaternion.copy(rec.baseQuat);
      }
      if (tree.hierarchical && tree.levels.length > 1) {
        let built: ReturnType<typeof buildHierarchyAnimation> = null;
        try {
          built = buildHierarchyAnimation({
            scene: handle.scene,
            records,
            tree,
            targetScale,
            offset,
            ground: props.ground ?? null,
            mode: hierMode,
            levelName: (id) => props.levelNames?.[id] ?? id,
            rootLabel: tr('ui.assembly.scopeMachine'),
            attached,
          });
        } catch (e) {
          console.error('assembly hierarchy build failed', e);
          setErr(String((e as Error)?.message ?? e));
          return;
        }
        if (built) {
          hierarchyTables = built.tables;
          tableSpecRef.current = props.ground?.table ?? null;
          floorZRef.current = 0;
          planRef.current = built.plan;
          setPlan(built.plan);
          let viewDuration = 0;
          if (useInitialView) {
            const intro = ASSEMBLY_VIEW_INTRO_SEC * ASSEMBLY_SPEED_MM_PER_SEC;
            if (built.timeline.gather) viewDuration = Math.min(built.timeline.gather.duration, ASSEMBLY_GATHER_VIEW_SEC * ASSEMBLY_SPEED_MM_PER_SEC);
            else {
              viewDuration = intro;
              for (const tm of built.timeline.steps) {
                if (!tm) continue;
                tm.start += intro;
                tm.end += intro;
              }
              built.timeline.total += intro;
            }
          }
          timelineRef.current = built.timeline;
          makePlacards(records, built.timeline);
          setTimelineTotal(built.timeline.total);
          setHierarchyMeta(built.meta);
          const site = built.groundBounds;
          const pad = groundPadding(site.maxX - site.minX, site.maxY - site.minY);
          groundInfoRef.current = {
            bounds: site, padding: pad,
            minX: site.minX - pad, maxX: site.maxX + pad,
            minY: site.minY - pad, maxY: site.maxY + pad,
          };
          handle.setBounds(built.frame, { ground: { ...site, padding: pad } });
          handle.frameBox(built.frame, true);
          applyInitialCamera(viewDuration);
          setReady((v) => v + 1);
          return;
        }
      }
      setHierarchyMeta([]);
      const nextPlan = resolveAssemblyPlan(report, records.map((r) => r.nodeId), realBoxes);
      planRef.current = nextPlan;
      setPlan(nextPlan);
      const dispMotions = new Map<string, MotionPath>();
      for (const st of nextPlan.steps) dispMotions.set(st.nodeId, decorateMotionPath(st.motion, targetScale, offset));

      // Table start poses: each part's cell from the bench, at the SAME display
      // scale. Parts the bench did not cite go to a staging column to the right
      // instead of under their seat.
      const groundStarts = new Map<string, { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number }>();
      if (props.ground) {
        const cells = new Map(props.ground.cells.map((c) => [c.id, c]));
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const c of props.ground.cells) { maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y); }
        const haveBounds = Number.isFinite(maxX) && Number.isFinite(maxY);
        let stagingX = haveBounds ? maxX + 90 : 0;
        let stagingY = haveBounds ? maxY : 0;
        for (const rec of records) {
          const rawCenter = rec.rawBox.getCenter(new THREE.Vector3());
          const cell = cells.get(rec.nodeId);
          if (cell) {
            groundStarts.set(rec.nodeId, {
              pos: new THREE.Vector3(
                cell.x - rawCenter.x * s,
                cell.y - rawCenter.y * s,
                -rec.rawBox.min.z * s,
              ),
              quat: new THREE.Quaternion(),
              scale: s,
            });
          } else {
            // Keep the staging column clear of the table and of its neighbours.
            const sz = rec.rawBox.getSize(new THREE.Vector3());
            stagingY -= (sz.y * s) / 2;
            groundStarts.set(rec.nodeId, {
              pos: new THREE.Vector3(
                stagingX - rawCenter.x * s,
                stagingY - rawCenter.y * s,
                -rec.rawBox.min.z * s,
              ),
              quat: new THREE.Quaternion(),
              scale: s,
            });
            stagingY -= (sz.y * s) / 2 + 20 * s;
          }
        }
      }
      // Per-step timeline in display millimetres: all translational travel is
      // played at one constant speed, so a longer flight takes longer.
      const assemblyDiag = box.getSize(new THREE.Vector3()).length() * targetScale;
      const byNode = new Map(records.map((r) => [r.nodeId, r]));
      let cursor = 0;
      const timings: (AssemblyStepTiming | null)[] = nextPlan.steps.map((step) => {
        const host = byNode.get(step.nodeId);
        const m = dispMotions.get(step.nodeId);
        if (!host || !m) return null;
        const lens = insertLensFor(host, m, targetScale);
        const pPose = insertPoseAt(host, m, lens, 0, targetScale);
        const pCenter = assemblyPoseCenter(host.localCenter, pPose);
        const seatCenter = assemblyPoseCenter(host.localCenter, {
          pos: host.basePos, quat: host.baseQuat, scale: targetScale,
        });
        const rotatedSize = host.rawBox.clone()
          .applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(host.baseQuat))
          .getSize(new THREE.Vector3());
        const extentAlongDir = Math.abs(m.dir.x) * rotatedSize.x
          + Math.abs(m.dir.y) * rotatedSize.y + Math.abs(m.dir.z) * rotatedSize.z;
        const minStart = Math.max(
          targetScale * m.span,
          1.5 * flightScale * extentAlongDir,
          0.25 * assemblyDiag,
        );
        const pAlong = pCenter.clone().sub(seatCenter).dot(m.dir);
        let leadLen = Math.max(0, minStart - pAlong);
        if (targetScale < 1) leadLen = Math.max(leadLen, minStart * 0.25);
        const fCenter = pCenter.clone().addScaledVector(m.dir, leadLen);
        const fQuat = pPose.quat.clone();
        const g = groundStarts.get(host.nodeId) ?? null;
        const groundPose = g ? { pos: g.pos, quat: g.quat, scale: g.scale } : null;
        const groundCenter = g ? assemblyPoseCenter(host.localCenter, g) : null;
        const flyLen = groundCenter ? groundCenter.distanceTo(fCenter) : 0;
        const totalLen = Math.max(flyLen + leadLen + lens.insertLen, 1e-6);
        const timing: AssemblyStepTiming = {
          nodeId: host.nodeId, start: cursor, end: cursor + totalLen, flyLen, leadLen, insertLen: lens.insertLen,
          lens, motion: m, flightScale, targetScale, fCenter, fQuat, pCenter, groundPose, groundCenter,
        };
        cursor += totalLen;
        return timing;
      });
      // Every attachedTo group starts with its members still at their own bench
      // cells and gathers onto the host in place before the first step. The
      // group then keeps its old rigid flight to the assembly table.
      const gather = buildAttachedGather({
        records,
        targetScale,
        attached,
        groundPoseOf: (id) => {
          const g = groundStarts.get(id);
          return g ? { pos: g.pos, quat: g.quat, scale: g.scale } : null;
        },
        leafStepOrder: timings.filter((t): t is AssemblyStepTiming => Boolean(t)).map((t) => t.nodeId),
      });
      if (gather) {
        for (const t of timings) {
          if (!t) continue;
          t.start += gather.duration;
          t.end += gather.duration;
        }
        cursor += gather.duration;
      }
      let viewDuration = 0;
      if (useInitialView) {
        const intro = ASSEMBLY_VIEW_INTRO_SEC * ASSEMBLY_SPEED_MM_PER_SEC;
        if (gather) viewDuration = Math.min(gather.duration, ASSEMBLY_GATHER_VIEW_SEC * ASSEMBLY_SPEED_MM_PER_SEC);
        else {
          viewDuration = intro;
          for (const t of timings) {
            if (!t) continue;
            t.start += intro;
            t.end += intro;
          }
          cursor += intro;
        }
      }
      timelineRef.current = {
        steps: timings, total: cursor, benchScale: s, targetScale,
        ...(gather ? { gather } : {}),
      };
      makePlacards(records, timelineRef.current);
      setTimelineTotal(cursor);

      if (table) {
        if (tableGroup) {
          handle.scene.remove(tableGroup);
          disposeAssemblyTable(tableGroup);
        }
        tableGroup = makeAssemblyTable(table, tr('bench.assemblyTable'));
        handle.scene.add(tableGroup);
      }

      // Frame the union of seated poses + every step's sampled flight/lead/insert
      // poses so the camera never re-fits while the animation is running.
      const frame = new THREE.Box3();
      for (const rec of records) frame.union(rec.box);
      const followers = new Map<string, AssemblyRecord[]>();
      for (const rec of records) {
        let driver = rec.nodeId;
        for (let guard = 0; guard < 16 && attached.get(driver); guard++) driver = attached.get(driver)!;
        const list = followers.get(driver) ?? [];
        list.push(rec);
        followers.set(driver, list);
      }
      for (const timing of timings) {
        if (!timing) continue;
        const host = byNode.get(timing.nodeId);
        if (!host) continue;
        const len = timing.end - timing.start;
        for (let k = 0; k <= 8; k++) {
          const hp = poseAtStepLocal(host, timing, (len * k) / 8);
          frame.union(assemblyBoxAtPose(host.rawBox, hp));
          for (const member of followers.get(host.nodeId) ?? []) {
            if (member === host) continue;
            frame.union(assemblyBoxAtPose(member.rawBox, assemblyFollowerPose(member, host, hp, targetScale)));
          }
        }
      }
      if (gather) {
        for (const entry of gather.entries.values()) {
          const rec = byNode.get(entry.nodeId);
          if (!rec) continue;
          frame.union(assemblyBoxAtPose(rec.rawBox, entry.startPose));
          frame.union(assemblyBoxAtPose(rec.rawBox, entry.targetPose));
        }
      }
      if (table) {
        frame.union(new THREE.Box3(
          new THREE.Vector3(table.x - table.side / 2, table.y - table.side / 2, 0),
          new THREE.Vector3(table.x + table.side / 2, table.y + table.side / 2, 0),
        ));
      }
      // The floor is a fixed datum: the tabletop (0) with a table, else the
      // assembled machine's own lowest point. Under-table pre-poses are shown
      // clamped to it, so the frame must not move the ground down.
      const floorZ = table ? 0 : box.min.z * targetScale + offset.z;
      floorZRef.current = floorZ;
      frame.min.z = floorZ;
      const site = props.ground?.bounds ?? null;
      if (site) {
        const siteW = site.maxX - site.minX;
        const siteD = site.maxY - site.minY;
        const pad = groundPadding(siteW, siteD);
        groundInfoRef.current = {
          bounds: site, padding: pad,
          minX: site.minX - pad, maxX: site.maxX + pad,
          minY: site.minY - pad, maxY: site.maxY + pad,
        };
        handle.setBounds(frame, { ground: { ...site, padding: pad } });
      } else {
        handle.setBounds(frame);
      }
      handle.frameBox(frame, true);
      applyInitialCamera(viewDuration);
      setReady((v) => v + 1);
    })();

    return () => {
      dead = true;
      if (tableGroup) { disposeAssemblyTable(tableGroup); tableGroup = null; }
      for (const g of hierarchyTables) disposeAssemblyTable(g);
      hierarchyTables = [];
      handle.controls.removeEventListener('start', onCameraStart);
      cameraTransitionRef.current = null;
      for (const l of labelsRef.current) {
        l.mesh.removeFromParent();
        l.material.map?.dispose();
        l.material.dispose();
        l.mesh.geometry.dispose();
      }
      labelsRef.current = [];
      handle.dispose();
      sceneRef.current = null;
      recordsRef.current = [];
    };
  }, [report, partsKey, hierMode, labelsKey]);

  const updatePlacards = (position: number): void => {
    const fade = 0.12 * ASSEMBLY_SPEED_MM_PER_SEC;
    for (const l of labelsRef.current) {
      const center = l.rec.localCenter.clone()
        .multiply(l.rec.mesh.scale)
        .applyQuaternion(l.rec.mesh.quaternion)
        .add(l.rec.mesh.position);
      l.mesh.position.set(center.x + l.offsetX, center.y + l.offsetY, PLACARD_LIFT);
      if (l.hideAt === null) {
        l.mesh.visible = true;
        l.material.opacity = 1;
        continue;
      }
      const remain = l.hideAt - position;
      if (remain <= 1e-9) {
        l.mesh.visible = false;
      } else {
        l.mesh.visible = true;
        l.material.opacity = remain < fade ? Math.max(0, remain / fade) : 1;
      }
    }
  };

  const applyPose = (position: number) => {
    const cur = planRef.current;
    const timeline = timelineRef.current;
    const records = recordsRef.current;
    if (!cur || !timeline || records.length === 0) return;
    // Ease the camera from the bench view to the assembly frame during the
    // opening prelude. The parts are already at the bench; only the view settles.
    const trans = cameraTransitionRef.current;
    const scene = sceneRef.current;
    if (trans && scene && !cameraUserMovedRef.current) {
      const hold = ASSEMBLY_CAMERA_HOLD_SEC * ASSEMBLY_SPEED_MM_PER_SEC;
      const u = trans.duration > 1e-9 ? clamp01(Math.max(0, position - hold) / trans.duration) : 1;
      const e = u * u * (3 - 2 * u);
      scene.camera.up.set(0, 1, 0);
      scene.camera.position.lerpVectors(trans.startPos, trans.endPos, e);
      scene.controls.target.lerpVectors(trans.startTarget, trans.endTarget, e);
      scene.camera.lookAt(scene.controls.target);
      scene.controls.update();
    }
    if (timeline.hierarchical && timeline.leafEntries) {
      const scale = timeline.targetScale;
      for (const rec of records) {
        const entries = [...(timeline.leafEntries.get(rec.nodeId) ?? [])]
          .sort((a, b) => a.timing.start - b.timing.start);
        if (entries.length === 0) {
          rec.mesh.position.copy(rec.basePos);
          rec.mesh.quaternion.copy(rec.baseQuat);
          rec.mesh.scale.setScalar(scale);
          continue;
        }
        let entry = entries[0]!;
        for (const candidate of entries) {
          if (candidate.timing.start <= position + 1e-9) entry = candidate;
          else break;
        }
        const timing = entry.timing;
        const local = Math.max(0, Math.min(position - timing.start, timing.end - timing.start));
        const driverPose = poseAtStepLocal(entry.driver, timing, local);
        const follower = followerPoseFromBase(
          entry.memberBasePos, entry.memberBaseQuat,
          entry.driver.basePos, entry.driver.baseQuat,
          driverPose, timeline.targetScale,
        );
        rec.mesh.position.copy(follower.pos);
        rec.mesh.quaternion.copy(follower.quat);
        rec.mesh.scale.setScalar(follower.scale);
      }
      applyGatherOverrides(records, timeline.gather, position);
      updatePlacards(position);
      return;
    }
    const byId = new Map(records.map((r) => [r.nodeId, r]));
    const stepIdx = new Map(cur.steps.map((s, i) => [s.nodeId, i]));
    const attached = attachedRef.current;
    const scale = timeline.targetScale;
    for (const rec of records) {
      let driver = rec.nodeId;
      for (let guard = 0; guard < 16 && attached.get(driver); guard++) driver = attached.get(driver)!;
      const idx = stepIdx.get(driver);
      if (idx === undefined) {
        rec.mesh.position.copy(rec.basePos);
        rec.mesh.quaternion.copy(rec.baseQuat);
        rec.mesh.scale.setScalar(scale);
        continue;
      }
      const host = byId.get(driver);
      if (!host) continue;
      const timing = timeline.steps[idx];
      if (!timing) continue;
      const local = Math.max(0, Math.min(position - timing.start, timing.end - timing.start));
      const hostPose = poseAtStepLocal(host, timing, local);
      if (driver === rec.nodeId) {
        rec.mesh.position.copy(hostPose.pos);
        rec.mesh.quaternion.copy(hostPose.quat);
        rec.mesh.scale.setScalar(hostPose.scale);
      } else {
        const follower = assemblyFollowerPose(rec, host, hostPose, scale);
        rec.mesh.position.copy(follower.pos);
        rec.mesh.quaternion.copy(follower.quat);
        rec.mesh.scale.setScalar(follower.scale);
      }
    }
    applyGatherOverrides(records, timeline.gather, position);
    // Floor guard, applied per rigid group (driver + its attached members). A
    // validated path can enter from below the tabletop; the display shows the
    // part sliding along the tabletop instead of piercing it, and the data row
    // says how much was cut. The guard runs every frame so no interpolation
    // (including the fly phase's rotation) can dip below the tabletop.
    const floorZ = floorZRef.current;
    const groups = new Map<string, { min: number; recs: typeof records }>();
    for (const rec of records) {
      let driver = rec.nodeId;
      for (let guard = 0; guard < 16 && attached.get(driver); guard++) driver = attached.get(driver)!;
      const g = groups.get(driver) ?? { min: Infinity, recs: [] };
      g.min = Math.min(g.min, lowestZOfBox(rec.rawBox, rec.mesh));
      g.recs.push(rec);
      groups.set(driver, g);
    }
    for (const g of groups.values()) {
      if (g.min < floorZ) {
        const dz = floorZ - g.min;
        for (const rec of g.recs) rec.mesh.position.z += dz;
      }
    }
    updatePlacards(position);
  };

  useEffect(() => {
    if (ready > 0) applyPose(pos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos, ready, plan]);

  // Which steps would go below the tabletop before the floor guard? Sample the
  // same pose function the player uses and record the deepest cut (real mm) so
  // the data row can say what was omitted instead of silently changing the path.
  useEffect(() => {
    if (!ready || !plan) return;
    const timeline = timelineRef.current;
    if (!timeline) return;
    if (timeline.hierarchical) {
      clipStepsRef.current = [];
      setClipSteps({});
      return;
    }
    const byId = new Map(recordsRef.current.map((r) => [r.nodeId, r]));
    const fz = floorZRef.current;
    const clipped: { [step: number]: number } = {};
    plan.steps.forEach((step, i) => {
      const host = byId.get(step.nodeId);
      const timing = timeline.steps[i];
      if (!host || !timing) return;
      let depth = 0;
      const len = timing.end - timing.start;
      for (let k = 0; k <= 24; k++) {
        const pose = poseAtStepLocal(host, timing, (len * k) / 24);
        const low = lowestZOfPose(host.rawBox, pose.pos, pose.quat, pose.scale);
        if (low < fz - 0.05) depth = Math.max(depth, (fz - low) / Math.max(pose.scale, 0.05));
      }
      if (depth > 0.001) clipped[i] = depth;
    });
    clipStepsRef.current = Object.keys(clipped).map(Number);
    setClipSteps(clipped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, plan, timelineTotal]);

  // When the user clicks 装配, play the sequence: each part flies up and is
  // inserted in its own step, while the remaining parts wait on the bench.
  useEffect(() => {
    if (!ready || !plan || startedRef.current) return;
    startedRef.current = true;
    if (total > 0 && props.autoPlay) setPlaying(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, plan, total]);

  // Sandbox/test hook: the step order and the live mesh poses, so an assertion
  // can prove the parts move ONE AT A TIME (only the current step's part leaves
  // its table start pose).
  useEffect(() => {
    if (!ready) return;
    const mount = mountRef.current as (HTMLDivElement & { __assembly?: unknown }) | null;
    if (!mount) return;
    mount.__assembly = {
      steps: () => (planRef.current?.steps ?? []).map((s) => s.nodeId),
      attached: () => [...attachedRef.current.entries()],
      parts: () => recordsRef.current.map((r) => r.nodeId),
      groundCells: () => (props.ground?.cells ?? []).map((c) => c.id),
      positions: () => recordsRef.current.map((r) => ({
        id: r.nodeId, pos: r.mesh.position.toArray(), scale: r.mesh.scale.x,
      })),
      seatedPositions: () => recordsRef.current.map((r) => ({
        id: r.nodeId, pos: r.basePos.toArray(),
      })),
      position: () => posRef.current,
      scale: () => timelineRef.current?.targetScale ?? 1,
      benchScale: () => timelineRef.current?.benchScale ?? 1,
      targetScale: () => timelineRef.current?.targetScale ?? 1,
      ground: () => groundInfoRef.current,
      timeline: () => {
        const tl = timelineRef.current;
        if (!tl) return null;
        return {
          total: tl.total,
          steps: tl.steps.map((tm) => (tm ? {
            start: tm.start, end: tm.end, flyLen: tm.flyLen, leadLen: tm.leadLen, insertLen: tm.insertLen,
          } : null)),
          gather: tl.gather ? {
            duration: tl.gather.duration,
            entries: [...tl.gather.entries.values()].map((e) => ({
              id: e.nodeId, hostId: e.hostId, start: e.start, duration: e.duration,
              startPos: e.startPose.pos.toArray(), targetPos: e.targetPose.pos.toArray(),
            })),
          } : null,
        };
      },
      labels: () => labelsRef.current.map((l) => ({
        id: l.nodeId, visible: l.mesh.visible, opacity: l.material.opacity,
        pos: l.mesh.position.toArray(), hideAt: l.hideAt,
      })),
      floorZ: () => floorZRef.current,
      table: () => tableSpecRef.current,
      clipped: () => clipStepsRef.current,
      lowestZ: () => {
        let min = Infinity;
        for (const rec of recordsRef.current) min = Math.min(min, lowestZOfBox(rec.rawBox, rec.mesh));
        return min;
      },
      seatedBounds: () => {
        if (recordsRef.current.length === 0) return null;
        const b = new THREE.Box3();
        for (const rec of recordsRef.current) b.union(rec.box);
        return {
          minX: b.min.x, maxX: b.max.x, minY: b.min.y, maxY: b.max.y,
          minZ: b.min.z, maxZ: b.max.z,
        };
      },
    };
  }, [ready, plan]);

  // 3) transport: play / pause / step / scrub / speed
  useEffect(() => {
    if (!playing || total <= 0 || timelineTotal <= 0) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setPos((cur) => Math.min(timelineTotal, cur + dt * speed * ASSEMBLY_SPEED_MM_PER_SEC));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total, timelineTotal]);
  useEffect(() => {
    if (playing && total > 0 && timelineTotal > 0 && pos >= timelineTotal - 1e-6) setPlaying(false);
  }, [playing, pos, total, timelineTotal]);

  const goStep = (delta: number) => {
    setPlaying(false);
    const tl = timelineRef.current;
    if (!tl) return;
    setPos((p) => {
      const jumps: number[] = [];
      if (tl.gather) for (const e of tl.gather.entries.values()) jumps.push(e.start);
      for (const tm of tl.steps) if (tm) jumps.push(tm.start);
      jumps.sort((a, b) => a - b);
      if (delta > 0) {
        const next = jumps.find((t) => t > p + 1e-6);
        return next !== undefined ? next : tl.total;
      }
      let prev = 0;
      for (const t of jumps) if (t < p - 1e-6) prev = t;
      return prev;
    });
  };

  const nameOf = (nodeId: string): string => props.parts.find((p) => (p.nodeId ?? p.name) === nodeId)?.name ?? nodeId;
  const motionText = (m: MotionPath): string => {
    const mm = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1));
    const bits = [tr('ui.assembly.motionTravel', { mm: mm(m.span) })];
    if (m.twist) bits.push(tr('ui.assembly.motionTwist', { deg: m.twist.angleDeg.toFixed(0) }));
    if (m.axis && typeof m.unseatMm === 'number') bits.push(tr('ui.assembly.motionUnseat', { mm: mm(m.unseatMm) }));
    if (m.retract) bits.push(tr('ui.assembly.motionRetract', { mm: mm(m.retract.distanceMm) }));
    return bits.join(' · ');
  };

  // The same left rail as every 3D viewport: 截图 / 存图 first, then 装配.
  // While the demo is open the 装配 chip is on and clicking it returns to the
  // table; it stays present in loading / no-path / error hints so the view is
  // never a dead end. Both capture actions keep their slot while loading.
  const takeAssemblyShot = (): void => {
    const h = sceneRef.current;
    if (!h) return;
    const canvas = h.renderer.domElement;
    const state: ShotStateFacts = {
      view: captureViewPose({ camera: h.camera, controls: h.controls }, canvas),
    };
    props.onScreenshot?.(canvas, props.shotLabel ?? tr('playback.staticShot'), undefined, state);
  };
  const takeAssemblySave = (): void => {
    const h = sceneRef.current;
    if (h) downloadCanvasPng(h.renderer.domElement, [props.runId ?? 'assembly'], 'shot');
  };
  const rail = (props.onToggleAssembly || props.onScreenshot || sceneRef.current)
    && React.createElement(ViewportToolRail, {
      railData: { 'data-assembly-rail': '1' },
      onScreenshot: props.onScreenshot ? takeAssemblyShot : undefined,
      shotDisabled: !sceneRef.current,
      onSaveShot: takeAssemblySave,
      saveDisabled: !sceneRef.current,
      shotData: { 'data-assembly-shot': '1' },
      saveData: { 'data-assembly-save': '1' },
    },
    props.onToggleAssembly && React.createElement('button', {
      type: 'button', 'data-assembly-toggle': '1', 'data-assembly-leave': '1',
      title: tr('ui.machine.assemblyTitle'),
      onClick: props.onToggleAssembly,
      ...prim({ variant: 'chip', size: 'sm', strip: true, on: true }),
    }, tr('ui.machine.assembly')));
  const hintBox = (text: string) => React.createElement(React.Fragment, null,
    rail,
    React.createElement('div', {
      'data-assembly-hint': '1',
      style: {
        position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 6, padding: 16,
        textAlign: 'center', color: T.soft, fontSize: 12, lineHeight: 1.5,
      },
    }, text));

  if (loadErr) return hintBox(loadErr);
  if (err) return hintBox(err);
  if (!report) return hintBox(tr('ui.assembly.loading'));
  if (ready > 0 && plan && plan.steps.length === 0) return hintBox(tr('ui.assembly.noPath'));

  const levels = report?.assemblyLevels ?? [];
  const rootLevel = levels.find((level) => !level.parent);
  const componentLevels = levels.filter((level) => Boolean(rootLevel) && level.parent === rootLevel!.id);
  const hasHierarchyScopes = componentLevels.length > 0;
  const scopeOptions = componentLevels.map((level) => {
    let depth = 0;
    let cur = level;
    const seen = new Set<string>();
    while (cur.parent && depth < 8 && !seen.has(cur.id)) {
      seen.add(cur.id);
      depth++;
      const parent = levels.find((x) => x.id === cur.parent);
      if (!parent) break;
      cur = parent;
    }
    return {
      id: level.id,
      label: `${depth > 0 ? '　'.repeat(depth) : ''}${props.levelNames?.[level.id] ?? level.id}`,
      depth,
    };
  });
  const tl = timelineRef.current;
  const done = total > 0 && timelineTotal > 0 && pos >= timelineTotal - 1e-6;
  const gatherList = tl?.gather
    ? [...tl.gather.entries.values()].sort((a, b) => a.start - b.start)
    : [];
  const gathering = Boolean(tl?.gather && pos < tl.gather.duration - 1e-9);
  let gatherIdx = -1;
  if (gathering) {
    for (let i = gatherList.length - 1; i >= 0; i--) {
      if (pos >= gatherList[i]!.start - 1e-9) { gatherIdx = i; break; }
    }
    if (gatherIdx < 0 && gatherList.length > 0) gatherIdx = 0;
  }
  const gatherHold = gathering && gatherList.length > 0
    && pos >= gatherList[gatherList.length - 1]!.start + gatherList[gatherList.length - 1]!.duration - 1e-9;
  let activeIdx = -1;
  if (total > 0 && tl) {
    if (done) activeIdx = total - 1;
    else {
      for (let i = total - 1; i >= 0; i--) {
        const tm = tl.steps[i];
        if (tm && pos >= tm.start - 1e-9) { activeIdx = i; break; }
      }
    }
  }
  const active = activeIdx >= 0 && plan ? plan.steps[activeIdx] : null;
  const activeMeta = activeIdx >= 0 ? hierarchyMeta[activeIdx] : undefined;
  const stepDisplayName = (m: HierarchyStepInfo, rawName: string): string => {
    if (m.kind === 'group') return tr('ui.assembly.componentStepName', { name: rawName, count: m.groupCount ?? 0 });
    if ((m.groupCount ?? 1) > 1) return tr('ui.assembly.groupStepName', { name: rawName, count: m.groupCount ?? 1 });
    return rawName;
  };
  const gatherActive = gatherIdx >= 0 ? gatherList[gatherIdx] : undefined;
  const stepText = gathering
    ? gatherHold
      ? tr('ui.assembly.gatherDone', { total: gatherList.length })
      : gatherActive
        ? tr('ui.assembly.gatherStepLabel', {
            step: gatherIdx + 1, total: gatherList.length,
            name: nameOf(gatherActive.nodeId), host: nameOf(gatherActive.hostId),
          })
        : tr('ui.assembly.gathering', { count: gatherList.length })
    : done
      ? tr('ui.assembly.done', { total })
      : active && activeMeta
        ? tr('ui.assembly.stepLevel', {
            level: activeMeta.levelLabel,
            step: activeMeta.levelStep,
            total: activeMeta.levelTotal,
            name: stepDisplayName(activeMeta, activeMeta.name),
          })
        : active
          ? tr('ui.assembly.stepLabel', { step: activeIdx + 1, total, name: nameOf(active.nodeId) })
          : '';
  const activeSource = activeMeta?.source ?? plan?.source;
  const sourceText = plan
    ? tr(activeSource === 'declared' ? 'ui.assembly.sourceDeclared'
      : activeSource === 'check' ? 'ui.assembly.sourceCheck' : 'ui.assembly.sourceLegacy')
    : '';
  const issues = plan?.issues ?? [];
  const unavailable = plan?.unavailable.length ?? 0;
  const clipDepth = activeIdx >= 0 ? clipSteps[activeIdx] : undefined;
  const clipCount = Object.keys(clipSteps).length;
  const targetScale = tl?.targetScale ?? 1;

  const facts = React.createElement('div', {
    'data-assembly-data': '1',
    style: {
      display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: 6, fontSize: 11,
      color: T.soft, lineHeight: '16px', minHeight: 16,
    },
  },
    stepText && React.createElement('span', {
      ...(gathering ? { 'data-assembly-gather': '1' } : {}),
      style: { fontWeight: 600, color: T.ink, flex: 'none' },
    }, stepText),
    active && React.createElement('span', { style: { flex: 'none' } }, motionText(active.motion)),
    tl && React.createElement('span', { 'data-assembly-target-scale': '1', style: { color: T.muted, flex: 'none' } },
      tr('ui.assembly.targetScale', { scale: targetScale.toFixed(2) })),
    plan && React.createElement('span', {
      'data-assembly-source': activeSource,
      ...(activeMeta ? { 'data-assembly-level': activeMeta.levelId } : {}),
      style: { color: T.muted, flex: 'none' },
    }, sourceText),
    gathering && gatherList.length > 0 && React.createElement('span', {
      'data-assembly-gather-note': '1',
      title: tr('ui.assembly.gatherNoteTitle'),
      style: { color: T.muted, flex: 'none' },
    }, tr('ui.assembly.gatherNote')),
    plan && activeSource === 'legacy' && React.createElement('span', {
      'data-assembly-legacy': '1',
      style: { color: T.warnInk, fontWeight: 600, flex: 'none' },
    }, tr('ui.assembly.legacyNotice')),
    unavailable > 0 && React.createElement('span', { style: { color: T.muted, flex: 'none' } },
      tr('ui.assembly.unavailable', { count: unavailable })),
    clipDepth !== undefined
      ? React.createElement('span', { 'data-assembly-floor-clip': '1', style: { color: T.warnInk, flex: 'none' } },
          tr('ui.assembly.floorClip', { mm: clipDepth.toFixed(1) }))
      : clipCount > 0
        ? React.createElement('span', { 'data-assembly-floor-clip': '1', style: { color: T.warnInk, flex: 'none' } },
            tr('ui.assembly.floorClipCount', { count: clipCount }))
        : null,
    issues.length > 0 && React.createElement('span', { style: { color: T.warnInk, flex: 'none' } },
      tr('ui.assembly.issues', { issues: issues.join('；') })),
    load && React.createElement('span', { style: { color: T.muted, flex: 'none' } },
      tr('playback.loadingParts', { done: load.done, total: load.total })),
  );

  const locked = total === 0 || timelineTotal <= 0;
  const controls: React.ReactNode[] = [
    ...(hasHierarchyScopes ? [
      React.createElement('label', {
        key: 'scope',
        style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: T.soft, flex: 'none' },
      },
        tr('ui.assembly.scope'),
        React.createElement('select', {
          'data-assembly-scope': '1',
          value: hierMode,
          disabled: !report || Boolean(loadErr),
          title: tr('ui.assembly.scopeTitle'),
          onChange: (e: any) => {
            const value = String(e.target.value);
            setPlaying(false);
            setPos(0);
            setReady(0);
            setPlan(null);
            setTimelineTotal(0);
            setHierarchyMeta([]);
            setCollapsedLevels(new Set());
            startedRef.current = true;
            setHierMode(value);
          },
          style: { fontSize: 11, padding: '2px 4px', maxWidth: 150 },
        },
          React.createElement('option', { value: 'continuous' }, tr('ui.assembly.scopeContinuous')),
          React.createElement('option', { value: 'root' }, tr('ui.assembly.scopeRoot')),
          ...scopeOptions.map((scope) => React.createElement('option', { key: scope.id, value: `unit:${scope.id}` },
            tr('ui.assembly.scopeUnit', { name: scope.label })))),
      ),
    ] : []),
    React.createElement('button', {
      key: 'prev', type: 'button', title: tr('ui.assembly.prev'), disabled: locked,
      onClick: () => goStep(-1),
      style: { ...btn(false), opacity: locked ? 0.35 : 1 },
    }, `⏮ ${tr('ui.assembly.prev')}`),
    React.createElement('button', {
      key: 'play', type: 'button', title: playing ? tr('playback.pause') : tr('ui.assembly.play'), disabled: locked,
      onClick: () => {
        if (locked) return;
        if (!playing && pos >= timelineTotal - 1e-6) setPos(0);
        setPlaying((v) => !v);
      },
      style: { ...btn(playing), opacity: locked ? 0.35 : 1 },
    }, playing ? `⏸ ${tr('playback.pause')}` : `▶ ${tr('ui.assembly.play')}`),
    React.createElement('button', {
      key: 'next', type: 'button', title: tr('ui.assembly.next'), disabled: locked,
      onClick: () => goStep(1),
      style: { ...btn(false), opacity: locked ? 0.35 : 1 },
    }, `⏭ ${tr('ui.assembly.next')}`),
    React.createElement('div', { key: 'seek', style: { flex: '1 1 150px', minWidth: 80 } },
      React.createElement('input', {
        type: 'range', min: 0, max: Math.max(1e-6, timelineTotal), step: 0.01,
        value: Math.min(pos, Math.max(1e-6, timelineTotal)),
        'data-assembly-timeline': '1',
        'aria-label': tr('ui.assembly.timeline'),
        disabled: locked,
        onChange: (e: any) => { setPlaying(false); setPos(Number(e.target.value)); },
        style: { width: '100%' },
      })),
    React.createElement('span', {
      key: 'count',
      'data-assembly-count': gatherIdx >= 0 ? `G${gatherIdx + 1}/${gatherList.length}` : `${activeIdx + 1}/${total}`,
      style: { flex: 'none', fontSize: 10, color: T.soft, fontVariantNumeric: 'tabular-nums' },
    }, gatherIdx >= 0
      ? tr('ui.assembly.gatherCount', { step: gatherIdx + 1, total: gatherList.length })
      : `${done ? total : Math.max(0, activeIdx + 1)}/${total}`),
    // Always rendered (disabled before the plan arrives): the bar keeps its
    // height while the report loads, so the viewport is never resized under a
    // running animation and the data row cannot slip under a stale canvas.
    React.createElement('select', {
      key: 'step', 'data-assembly-step-select': '1',
      value: gatherIdx >= 0 ? `g:${gatherIdx}` : total > 0 && activeIdx >= 0 ? activeIdx : 0,
      disabled: locked,
      title: tr('ui.assembly.stepSelect'),
      onChange: (e: any) => {
        setPlaying(false);
        const value = String(e.target.value);
        if (value.startsWith('g:')) {
          const entry = gatherList[Number(value.slice(2))];
          setPos(entry ? entry.start : 0);
          return;
        }
        const tm = timelineRef.current?.steps[Number(value)];
        setPos(tm ? tm.start : 0);
      },
      style: { fontSize: 11, padding: '2px 4px', flex: '0 0 230px', width: 230, minWidth: 0 },
    }, ...(total > 0 || gatherList.length > 0
      ? [
          ...gatherList.map((entry, i) => React.createElement('option', { key: `g${i}`, value: `g:${i}` },
            tr('ui.assembly.gatherStepLabel', {
              step: i + 1, total: gatherList.length,
              name: nameOf(entry.nodeId), host: nameOf(entry.hostId),
            }))),
          ...(total > 0
            ? [...Array(total).keys()].map((i) => React.createElement('option', { key: i, value: i },
                (() => {
                  const m = hierarchyMeta[i];
                  if (m) return `${i + 1}. ${m.levelLabel} · ${m.levelStep}/${m.levelTotal} · ${stepDisplayName(m, m.name)}`;
                  return `${i + 1}. ${nameOf(plan!.steps[i]!.nodeId)}`;
                })()))
            : []),
        ]
      : [React.createElement('option', { key: 'empty', value: 0 }, '—')])),
    React.createElement('select', {
      key: 'speed', value: speed, title: tr('playback.speed'),
      'aria-label': tr('playback.speed'),
      onChange: (e: any) => setSpeed(Number(e.target.value)),
      style: { fontSize: 11, padding: '2px 4px', flex: '0 0 52px', width: 52 },
    }, ...[0.5, 1, 2, 4].map((v) => React.createElement('option', { key: v, value: v }, `${v}×`))),
  ];

  const levelsById = new Map(levels.map((level) => [level.id, level]));
  const metaByLevel = new Map<string, { m: HierarchyStepInfo; i: number }[]>();
  hierarchyMeta.forEach((m, i) => {
    const list = metaByLevel.get(m.levelId) ?? [];
    list.push({ m, i });
    metaByLevel.set(m.levelId, list);
  });
  const shownLevelIds = new Set(metaByLevel.keys());
  const topLevels = levels.filter((level) => shownLevelIds.has(level.id)
    && !(level.parent && shownLevelIds.has(level.parent)));
  const renderTreeRows = (level: ReportAssemblyLevel, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    for (const item of metaByLevel.get(level.id) ?? []) {
      const { m, i } = item;
      const lvl = levelsById.get(m.nodeId);
      const child = lvl && lvl.parent === level.id && shownLevelIds.has(lvl.id) ? lvl : null;
      const collapsed = child ? collapsedLevels.has(child.id) : false;
      const jump = (): void => {
        setPlaying(false);
        const tm = timelineRef.current?.steps[i];
        setPos(tm ? tm.start : 0);
      };
      const text = `${m.levelLabel} · ${m.levelStep}/${m.levelTotal} · ${stepDisplayName(m, m.name)}`;
      const rowStyle: React.CSSProperties = {
        display: 'flex', alignItems: 'center', gap: 3, paddingLeft: 2 + depth * 10,
        minHeight: 20,
      };
      if (child) {
        out.push(React.createElement('div', { key: `tree-${level.id}-${i}`, 'data-assembly-tree-branch': child.id, style: rowStyle },
          React.createElement('button', {
            type: 'button',
            'data-assembly-tree-toggle': child.id,
            'aria-expanded': !collapsed,
            title: tr('ui.assembly.stepTreeToggle'),
            onClick: () => setCollapsedLevels((cur) => {
              const next = new Set(cur);
              if (next.has(child.id)) next.delete(child.id); else next.add(child.id);
              return next;
            }),
            style: {
              flex: 'none', width: 14, padding: 0, border: 'none', background: 'transparent',
              color: T.muted, cursor: 'pointer', fontSize: 10,
            },
          }, collapsed ? '▸' : '▾'),
          React.createElement('button', {
            type: 'button',
            'data-assembly-tree-step': i,
            onClick: jump,
            title: text,
            style: {
              flex: '1 1 auto', minWidth: 0, textAlign: 'left', border: 'none', background: 'transparent',
              color: T.ink, cursor: 'pointer', font: 'inherit', fontSize: 10, lineHeight: '15px',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, text)));
        if (!collapsed) out.push(...renderTreeRows(child, depth + 1));
      } else {
        out.push(React.createElement('div', { key: `tree-${level.id}-${i}`, style: rowStyle },
          React.createElement('span', { style: { width: 14, flex: 'none' } }),
          React.createElement('button', {
            type: 'button',
            'data-assembly-tree-step': i,
            onClick: jump,
            title: text,
            style: {
              flex: '1 1 auto', minWidth: 0, textAlign: 'left', border: 'none', background: 'transparent',
              color: T.ink, cursor: 'pointer', font: 'inherit', fontSize: 10, lineHeight: '15px',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, text)));
      }
    }
    return out;
  };
  const stepsChip = hasHierarchyScopes && !stepsOpen && React.createElement('button', {
    type: 'button', 'data-assembly-steps-toggle': '1', 'aria-expanded': false,
    title: tr('ui.assembly.stepTreeTitle'),
    onClick: () => { setStepsOpen(true); setPartsOpen(false); },
    ...prim({ variant: 'chip', size: 'xs' }, { pointerEvents: 'auto' }),
  }, tr('ui.assembly.steps'));
  const stepsPanel = stepsOpen && hasHierarchyScopes && React.createElement('div', {
    'data-assembly-tree': '1',
    style: {
      position: 'absolute', top: 100, right: 8, zIndex: 4, width: 270,
      maxHeight: '68%', overflowY: 'auto', padding: '3px 4px 8px',
      fontSize: 10, lineHeight: '15px', borderRadius: 6, border: `1px solid ${T.line}`,
      background: T.plate, boxShadow: T.shadowSm, backdropFilter: 'blur(3px)',
    },
  },
    React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', gap: 4, padding: '0 2px 3px', borderBottom: `1px solid ${T.divider}` },
    },
      React.createElement('span', { style: { flex: '1 1 auto', fontSize: 10, color: T.muted, fontWeight: 600 } },
        tr('ui.assembly.stepTreeTitle')),
      React.createElement('button', {
        type: 'button', 'data-assembly-tree-close': '1',
        title: tr('ui.assembly.stepTreeClose'),
        onClick: () => setStepsOpen(false),
        style: {
          border: 'none', background: 'transparent', color: T.muted, cursor: 'pointer',
          font: 'inherit', fontSize: 12, padding: '0 2px',
        },
      }, '×')),
    ...topLevels.flatMap((level) => renderTreeRows(level, 0)));

  // The assembly view keeps the same 零件 chip/list as 整机 and the bench: it
  // must not disappear just because the playback mode changed.
  const partsChip = !partsOpen && React.createElement('button', {
    type: 'button', 'data-assembly-parts': '1', 'data-assembly-parts-toggle': '1',
    'aria-expanded': false,
    title: tr('ui.parts.expandTitle'),
    onClick: () => { setPartsOpen(true); setStepsOpen(false); },
    ...prim({ variant: 'chip', size: 'xs' }, { pointerEvents: 'auto' }),
  }, tr('ui.parts.label'));
  const partsPanel = partsOpen && React.createElement('div', {
    'data-assembly-parts': '1',
    'data-hot': partsHot ? '1' : '0',
    onMouseEnter: () => setPartsHot(true),
    onMouseLeave: () => setPartsHot(false),
    style: {
      position: 'absolute', top: hasHierarchyScopes ? 100 : 69, right: 8, zIndex: 4, width: 190,
      maxHeight: '62%', overflowY: 'auto', padding: '3px 4px 8px',
      fontSize: 10, lineHeight: '15px', borderRadius: 6, border: `1px solid ${T.line}`,
      background: T.plate, boxShadow: T.shadowSm, backdropFilter: 'blur(3px)',
      opacity: partsHot ? 0.98 : 0.4, transition: 'opacity .15s ease',
    },
  },
    React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', gap: 4, padding: '0 2px 3px', borderBottom: `1px solid ${T.divider}` },
    },
      React.createElement('button', {
        type: 'button', 'data-assembly-parts-toggle': '1', 'aria-expanded': true,
        title: tr('ui.parts.collapseTitle'),
        onClick: () => setPartsOpen(false),
        style: {
          flex: 1, minWidth: 0, textAlign: 'left', cursor: 'pointer',
          background: 'transparent', border: 'none', padding: 0,
          font: 'inherit', fontSize: 10, color: T.muted, fontWeight: 600,
        },
      }, `${tr('ui.parts.title', { count: props.parts.length })} ▾`)),
    ...props.parts.map((part) => React.createElement('div', {
      key: part.nodeId ?? part.name,
      'data-assembly-part': part.nodeId ?? part.name,
      title: part.name,
      style: {
        display: 'flex', alignItems: 'center', gap: 5, padding: '1px 4px', color: T.ink,
      },
    },
      React.createElement('span', {
        style: { flex: 'none', width: 6, height: 6, borderRadius: 3, background: T.muted, opacity: 0.6 },
      }),
      React.createElement('span', {
        style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, part.name))));

  return React.createElement(PlaybackFrame, {
    mountRef,
    backgroundId: props.backgroundId,
    onPickBackground: props.onPickBackground,
    data: facts,
    controls,
    getScene: () => (sceneRef.current
      ? { camera: sceneRef.current.camera, focus: sceneRef.current.controls.target }
      : null),
    onReset: () => sceneRef.current?.refit(),
    hideViewMenu: true,
    barFixedHeight: ASSEMBLY_BAR_HEIGHT_PX,
    railExtra: React.createElement(React.Fragment, null, stepsChip, partsChip),
    overlay: React.createElement('div', {
      'data-region-id': 'viewport.assembly',
      style: { display: 'contents' },
    },
      rail,
      stepsPanel,
      partsPanel,
      load && React.createElement('div', {
        style: {
          position: 'absolute', left: 8, bottom: 8, zIndex: 5,
          fontSize: 11, color: T.soft, background: T.plate, padding: '3px 8px',
          borderRadius: 999, border: `1px solid ${T.line}`,
        },
      }, tr('playback.loadingParts', { done: load.done, total: load.total }))),
  });
}

/**
 * An assembly run's parts, placed exactly as `validate_assembly` saw them.
 * No timeline: an assembly gap check is a still product.
 */
export function StaticPartsView(props: {
  runId: string;
  parts: string[];
  placements?: Record<string, { translate?: number[]; rotate?: number[] }>;
  /** Ground colour (hex); the caller owns the choice — see lighting.ts. */
  background?: string;
  /** part name → #rrggbb from the assembly manifest (identity, not decoration). */
  partColors?: Record<string, string>;
  /** Tells the panel this still is an assembly run, so its copy-view call names runId. */
  copySubject?: ShotCopySubject;
  onScreenshot?: ShotStateCallback;
}): React.ReactElement {
  const specs: PartSpec[] = props.parts.map((name, i) => {
    const place = props.placements?.[name];
    return {
      name,
      url: withProject(`/api/cad/run/stl?id=${encodeURIComponent(props.runId)}&part=${encodeURIComponent(name)}`),
      translate: place?.translate,
      rotate: place?.rotate,
      color: props.partColors?.[name],
    };
  });
  return React.createElement(PartsPreview, {
    parts: specs,
    background: props.background,
    label: tr('playback.staticAssembly', { count: props.parts.length }),
    shotLabel: tr('playback.staticShot'),
    fileBase: `${props.runId}_assembly`,
    ...(props.copySubject ? { copySubject: props.copySubject } : {}),
    onScreenshot: props.onScreenshot,
  });
}

// The contract bench: the parts of a machine laid out on the ground, one
// placard each. The contract's DOCUMENT (panel.ts reportOnlyCard) stays one
// click away; this is the reading that answers "which part is bad".
//
// WHAT IS DRAWN, AND WHY THE SPLIT.
//   * Placards are GROUND OBJECTS, not billboards: one size for every part
//     (96 × 40 mm), the same type size in every label, standing in front of the
//     part and leaning back toward the default view. They stay where they are
//     when the camera orbits — a printed sign does not turn its face to you.
//   * The placard carries the NAME and a state bar (+ at most one count) in the
//     WebGL scene. It has to live in the scene because 📸 screenshot captures
//     `renderer.domElement` — a DOM label would be missing from every shot the
//     human sends to the agent.
//   * The counts and per-interface lines are a DOM tooltip on hover; a click
//     pins the detail strip. The SIDE LIST beside the stage is the part that
//     persists: every manifest node, including the ones with no geometry (they
//     have no place in the 3D bench but must not disappear).
//
// The scene is the same `createScene` the playback views use (ground, studio
// lights, SSAO, composer) — a bench with its own lighting would be a second
// look for the same geometry.

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { createScene, partColor, type SceneHandle } from './playback';
import { fitBoxDistance } from './fit';
import { sharedMeshCache } from './mesh-cache';
import {
  fitBenchWithTable, type BenchBox, type BenchCell, type BenchGroundLayout,
  type BenchPlan, type BenchTable, type BenchTone, groundPadding,
} from './contract-bench';
import { disposeAssemblyTable, makeAssemblyTable } from './assembly-table';
import { ViewportOverlay } from './overlay';
import { cameraUpFor, viewDirection, type AxisSnap, type StandardView } from './view-orientation';
import { t as tr } from './i18n.ts';
import type { ShotStateCallback, ShotStateFacts } from './shot-caption';
import { captureViewPose } from './view-pose-capture';
import { SCENE, T } from './tokens.ts';
import { btn } from './controls.ts';
import { ViewportRightRail } from './viewport-rail.tsx';
import { ViewportToolRail } from './viewport-tool-rail.tsx';
import { downloadCanvasPng } from './capture';

/** One part as the bench receives it (the panel owns all wording). */
export interface BenchPartView {
  id: string;
  name: string;
  /** The version the RUN cited. */
  version: string | null;
  /** `/api/cad/stl?v=…`; every bench part has one (no-geometry nodes go to the side list). */
  url: string;
  color?: string;
  tone: BenchTone;
  /** At most one count drawn on the placard (e.g. "2✗"); '' = none. */
  badge: string;
  /** Tooltip lines, already formatted (headline first). */
  hover: string[];
}

/** A row in the persistent side list: every manifest node, on the bench or not. */
export interface BenchSideItem {
  id: string;
  name: string;
  version: string | null;
  tone: BenchTone;
  /** Short status: the same count as the placard, or "no geometry" / "not checked". */
  badge: string;
  /** True when this node has geometry and therefore a cell in the bench. */
  onBench: boolean;
}

/** One assembly-step group for the side list (buildAssemblyGroups output). */
export interface BenchSideGroup {
  id: string;
  kind: 'component' | 'host' | 'other';
  name: string;
  memberIds: string[];
}

const TONE_INK: Record<BenchTone, string> = {
  ok: SCENE.benchOk,
  bad: SCENE.benchBad,
  warn: SCENE.benchWarn,
  none: SCENE.benchNone,
};

const PLATE_BG = SCENE.benchPlate;
const PLATE_INK = SCENE.benchInk;
const PLATE_EDGE = SCENE.benchEdge;

/** Wrap a long name into at most two lines — a placard, not a paragraph. */
function wrapName(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of text) {
    if (out.length === 2) break;
    if (line && ctx.measureText(line + ch).width > maxW) {
      out.push(line);
      line = ch;
    } else line += ch;
  }
  if (out.length < 2 && line) out.push(line);
  if (out.join('').length < text.length) {
    const last = out[out.length - 1] ?? '';
    out[out.length - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }
  return out;
}

/**
 * The placard's face: a light plate, a state-coloured left bar, the name.
 * ONE type size for every label on the bench (not fitted per name): shrink-to-fit
 * is what made neighbouring placards look like different signs.
 */
function placardTexture(p: BenchPartView): THREE.CanvasTexture {
  const W = 512, H = 215;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const ink = TONE_INK[p.tone];

  ctx.clearRect(0, 0, W, H);
  const r = 18;
  ctx.beginPath();
  ctx.moveTo(r, 4); ctx.lineTo(W - r, 4); ctx.quadraticCurveTo(W - 4, 4, W - 4, r);
  ctx.lineTo(W - 4, H - r); ctx.quadraticCurveTo(W - 4, H - 4, W - r, H - 4);
  ctx.lineTo(r, H - 4); ctx.quadraticCurveTo(4, H - 4, 4, H - r);
  ctx.lineTo(4, r); ctx.quadraticCurveTo(4, 4, r, 4);
  ctx.closePath();
  ctx.fillStyle = PLATE_BG; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = p.tone === 'none' ? PLATE_EDGE : ink; ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fillRect(12, 16, 38, H - 32);

  // Same size for every name; long names wrap to a second line, then ellipsis.
  const badgeW = p.badge ? 104 : 0;
  const nameX = 66;
  const nameMax = W - nameX - badgeW - 14;
  ctx.font = `600 86px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
  const lines = wrapName(ctx, p.name, nameMax);
  ctx.fillStyle = PLATE_INK;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const lineH = 86 * 1.1;
  const top = H / 2 - ((Math.max(lines.length, 1) - 1) * lineH) / 2;
  lines.forEach((line, i) => ctx.fillText(line, nameX, top + i * lineH));

  if (p.badge) {
    ctx.font = `700 74px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillStyle = ink;
    ctx.fillText(p.badge, W - 18, H / 2);
    ctx.textAlign = 'left';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Placards LIE ON THE GROUND, like a floor label: no billboard, no standing
 * plate that hides the row behind it. One yaw, fixed in world, chosen so the
 * text reads upright from the default view (text-up points away from the
 * default camera azimuth). The plate is the plane geometry as-is: the bench's
 * ground is the XY plane, so its normal is already +Z.
 */
const PLATE_YAW = Math.atan2(1.6, -1.2);  // default view azimuth (1.6, 1.2, 1.8)
const PLATE_LIFT = 0.5;                    // mm above the ground: no z-fight with the grid

export function ContractBench(props: {
  /** Parts WITH geometry — the only ones that get a cell and a placard. */
  parts: BenchPartView[];
  /** Every manifest node, for the persistent side list. */
  side: BenchSideItem[];
  /** Assembly-step groups; omitted when the report has no installable steps. */
  groups?: BenchSideGroup[];
  /** Number of installable assembly steps (excludes an "other" bucket). */
  groupStepCount?: number;
  selected: string | null;
  onPick: (id: string | null) => void;
  background?: string;
  shotLabel: string;
  /** Filename identity for 存图; the caller owns it (usually the check run id). */
  fileBase?: string;
  onScreenshot?: ShotStateCallback;
  /** Current ground preset, so the bench keeps the same 视图 / 背景 rail as the machine preview. */
  backgroundId?: string | null;
  onPickBackground?: (id: string | null) => void;
  /** Enter the assembly demo for this check (parts fly up from the bench table). */
  onAssembly?: () => void;
  /** Report the table layout so the assembly intro can start from the same ground. */
  onGroundLayout?: (layout: BenchGroundLayout) => void;
}): React.ReactElement {
  const mountRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const [sideHot, setSideHot] = useState(false);
  // The side list floats over the bench; collapsing it gives the model back and
  // is the first thing a narrow stage needs (it used to cover the view buttons).
  const [sideOpen, setSideOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const viewRef = useRef<{ top: () => void; iso: () => void; look: (v: StandardView | AxisSnap) => void } | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const liveRef = useRef<{
    handle: SceneHandle;
    cells: Map<string, BenchCell>;
    meshes: Map<string, THREE.Mesh>;
    plates: Map<string, THREE.Mesh>;
    anchor: Map<string, THREE.Vector3>;
    pickables: THREE.Object3D[];
    extent: THREE.Box3;
    tooltipFor: string | null;
    hovered: string | null;
  } | null>(null);

  const urlsKey = props.parts
    .map((p) => `${p.id}:${p.url}:${p.name}:${p.tone}:${p.badge}:${p.color ?? ''}:${p.version ?? ''}`)
    .join('|') + `|${props.background ?? ''}`;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const handle = createScene(mount, props.background);
    if (!handle) { setErr(tr('bench.webgl')); return; }
    let dead = false;
    let userMoved = false;
    handle.controls.addEventListener('start', () => { userMoved = true; });
    const meshes = new Map<string, THREE.Mesh>();
    const plates = new Map<string, THREE.Mesh>();
    const cells = new Map<string, BenchCell>();
    let benchExtent = new THREE.Box3();
    const anchor = new Map<string, THREE.Vector3>();
    const textures: THREE.Texture[] = [];
    const madeGeometries: THREE.BufferGeometry[] = [];
    const pickables: THREE.Object3D[] = [];
    const cleanupFns: (() => void)[] = [];
    let boxes: BenchBox[] = [];
    let tableGroup: THREE.Group | null = null;
    let lastAspect = 0;
    let plateGeo: THREE.BufferGeometry | null = null;
    let plateW = 96;
    let plateH = plateW * 0.42;

    const size = () => ({
      w: Math.max(mount.clientWidth, 1),
      h: Math.max(mount.clientHeight || 420, 1),
    });

    // Named views for the bench: top (the floor plan), the default three-quarter
    // table view, and 复原 (re-fit + re-orient). Distance always comes from the
    // same corner-projection fit as the initial framing.
    const setView = (dir: THREE.Vector3): void => {
      const ext = liveRef.current?.extent;
      if (!ext) return;
      applyZoomLimits(ext);
      const d = dir.clone().normalize();
      const center = ext.getCenter(new THREE.Vector3());
      const distance = fitBoxDistance(handle.camera, ext, d) * 1.06;
      handle.controls.target.copy(center);
      // Same up rule as the part viewport (cameraUpFor): +Z everywhere except the
      // two poles, where +Y keeps lookAt defined.
      const up = cameraUpFor([d.x, d.y, d.z]);
      handle.camera.up.set(up[0], up[1], up[2]);
      handle.camera.position.copy(center).addScaledVector(d, Math.max(distance, 1));
      handle.controls.update();
      // Keep the test hook's copy of the camera in step with the live one (the
      // hook is otherwise written only by apply()).
      const hook = (mount as unknown as { __bench?: { camera?: number[]; target?: number[] } }).__bench;
      if (hook) {
        hook.camera = handle.camera.position.toArray();
        hook.target = handle.controls.target.toArray();
      }
    };
    viewRef.current = {
      top: () => setView(new THREE.Vector3(0, 0, 1)),
      iso: () => setView(new THREE.Vector3(1, 1, 2.4).normalize()),
      look: (view) => setView(new THREE.Vector3(...viewDirection(view))),
    };

    /** Same zoom range as the part viewport (0.3 r … 10 r) so wheel feel matches. */
    const applyZoomLimits = (ext: THREE.Box3): void => {
      const r = Math.max(ext.getSize(new THREE.Vector3()).length() / 2, 1);
      handle.controls.minDistance = r * 0.3;
      handle.controls.maxDistance = r * 10;
    };

    /** Place meshes/placards for `plan` (already at `scale`) and (re)frame. */
    const apply = (
      plan: BenchPlan,
      usedScale: number,
      table: BenchTable,
      bounds: { minX: number; maxX: number; minY: number; maxY: number },
      refit: boolean,
    ): void => {
      cells.clear();
      let topZ = 0;
      for (const c of plan.cells) cells.set(c.id, c);
      for (const [id, mesh] of meshes) {
        const c = cells.get(id);
        if (!c) continue;
        const ud = mesh.userData as { cx: number; cy: number; minz: number; topz: number };
        mesh.scale.setScalar(usedScale);
        mesh.position.set(c.partX - ud.cx * usedScale, c.partY - ud.cy * usedScale, -ud.minz * usedScale);
        topZ = Math.max(topZ, ud.topz * usedScale);
      }
      for (const [id, plate] of plates) {
        const c = cells.get(id);
        if (!c) continue;
        // Flat on the ground in front of the part, same yaw for every plate.
        plate.position.set(c.partX, c.plateY, PLATE_LIFT);
        topZ = Math.max(topZ, PLATE_LIFT + 1);
        anchor.set(id, new THREE.Vector3(c.partX, c.partY, 0));
      }
      // The place the bench was scaled to fill: its own footprint cap.
      const { w, h } = size();
      if (tableGroup) {
        handle.scene.remove(tableGroup);
        disposeAssemblyTable(tableGroup);
        tableGroup = null;
      }
      tableGroup = makeAssemblyTable(table, tr('bench.assemblyTable'));
      handle.scene.add(tableGroup);
      const extent = new THREE.Box3(
        new THREE.Vector3(bounds.minX, bounds.minY, 0),
        new THREE.Vector3(bounds.maxX, bounds.maxY, Math.max(topZ, plateH + 1, 1)),
      );
      benchExtent = extent.clone();
      applyZoomLimits(extent);
      const siteW = bounds.maxX - bounds.minX;
      const siteD = bounds.maxY - bounds.minY;
      const pad = groundPadding(siteW, siteD);
      const ground = {
        minX: bounds.minX - pad, maxX: bounds.maxX + pad,
        minY: bounds.minY - pad, maxY: bounds.maxY + pad,
      };
      handle.setBounds(extent, { tightGround: true, ground: { ...bounds, padding: pad } });
      handle.camera.aspect = w / h;
      handle.camera.updateProjectionMatrix();
      if (refit && !userMoved) {
        // A bench is a TABLE: look down on it. The playback views' 42° elevation
        // plus the parts' height (×display scale) made the camera back away
        // until the footprint occupied half the stage. ~57° keeps the height in
        // check and lets the ground fill the frame; the bounding-box fit is the
        // same corner projection frameBox uses.
        const dir = new THREE.Vector3(1, 1, 2.4).normalize();
        const center = extent.getCenter(new THREE.Vector3());
        const distance = fitBoxDistance(handle.camera, extent, dir) * 1.06;
        handle.controls.target.copy(center);
        handle.camera.up.set(0, 0, 1);
        handle.camera.position.copy(center).addScaledVector(dir, Math.max(distance, 1));
        handle.controls.update();
      }
      propsRef.current.onGroundLayout?.({
        scale: usedScale,
        cells: plan.cells.map((c) => ({ id: c.id, x: c.partX, y: c.partY })),
        table,
        bounds,
      });
      const cam = handle.camera;
      cam.updateMatrixWorld(true);
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      // Sandbox/test hook (same convention as the viewport's __scene).
      (mount as unknown as { __bench?: unknown }).__bench = {
        plan: { width: plan.width, depth: plan.depth, rows: plan.rows },
        scale: usedScale,
        camera: cam.position.toArray(),
        target: handle.controls.target.toArray(),
        aspect: cam.aspect,
        table,
        bounds,
        ground: {
          ...ground,
          width: ground.maxX - ground.minX,
          depth: ground.maxY - ground.minY,
          padding: pad,
        },
        cells: plan.cells.map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.cellW, d: c.cellD })),
        // Placard-centre screen coordinates (canvas px) for the acceptance
        // scenario's synthetic pointer.
        screen: [...plates].map(([id, p]) => {
          const v = p.position.clone().project(cam);
          return {
            id,
            x: (v.x * 0.5 + 0.5) * size().w,
            y: (-v.y * 0.5 + 0.5) * size().h,
            tone: propsRef.current.parts.find((x) => x.id === id)?.tone ?? 'none',
          };
        }),
      };
    };

    const layout = (refit: boolean): void => {
      if (!boxes.length) return;
      const { w, h } = size();
      const aspect = w / h;
      if (Math.abs(aspect - lastAspect) < 0.02 && refit) return;
      lastAspect = aspect;
      const capW = 1000;
      const fit = fitBenchWithTable(boxes, { aspect, capW, capD: capW / aspect, plateW, plateDepth: plateH + 4 });
      apply(fit.plan, fit.scale, fit.table, fit.bounds, refit);
    };

    void (async () => {
      const loader = new STLLoader();
      const loaded: { part: BenchPartView; geo: THREE.BufferGeometry; box: THREE.Box3; index: number }[] = [];
      for (let i = 0; i < props.parts.length; i++) {
        const part = props.parts[i]!;
        try {
          let buf = sharedMeshCache.get(part.url);
          if (!buf) {
            const res = await fetch(part.url);
            if (!res.ok) continue;
            buf = await res.arrayBuffer();
            sharedMeshCache.set(part.url, buf);
          }
          if (dead) return;
          const geo = loader.parse(buf);
          geo.computeBoundingBox();
          const box = geo.boundingBox?.clone() ?? new THREE.Box3();
          madeGeometries.push(geo);
          loaded.push({ part, geo, box, index: i });
        } catch { /* a part that failed to load keeps its side-list row */ }
      }
      if (dead) return;

      // Only loaded parts get a cell; a part the STL request failed for is not
      // silently drawn as an empty cell.
      boxes = loaded.map((l) => {
        const sz = l.box.getSize(new THREE.Vector3());
        return { id: l.part.id, w: Math.max(sz.x, 1), d: Math.max(sz.y, 1), h: Math.max(sz.z, 0) };
      });
      const partList = loaded.map((l) => l.part);

      for (const l of loaded) {
        const center = l.box.getCenter(new THREE.Vector3());
        const color = l.part.color ?? partColor(l.part.name, l.index, false);
        const mat = new THREE.MeshStandardMaterial({
          color, metalness: 0.1, roughness: 0.6,
          transparent: true, opacity: 0.92,
          emissive: new THREE.Color(SCENE.benchBlack),
        });
        const mesh = new THREE.Mesh(l.geo, mat);
        mesh.userData.partId = l.part.id;
        mesh.userData.cx = center.x;
        mesh.userData.cy = center.y;
        mesh.userData.minz = l.box.min.z;
        mesh.userData.topz = l.box.max.z - l.box.min.z;
        handle.scene.add(mesh);
        meshes.set(l.part.id, mesh);
        pickables.push(mesh);
      }

      // Placards: ONE geometry, same size, same type — fixed in the world.
      plateGeo = new THREE.PlaneGeometry(plateW, plateH);
      madeGeometries.push(plateGeo);
      for (const p of partList) {
        const tex = placardTexture(p);
        textures.push(tex);
        const plate = new THREE.Mesh(plateGeo, new THREE.MeshBasicMaterial({
          map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
        }));
        plate.rotation.set(0, 0, PLATE_YAW);
        plate.userData.partId = p.id;
        plate.renderOrder = 2;
        handle.scene.add(plate);
        plates.set(p.id, plate);
        pickables.push(plate);
      }
      void partList;

      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (dead) return;
      const { w, h } = size();
      lastAspect = w / h;
      const capW = 1000;
      const fit = fitBenchWithTable(boxes, { aspect: lastAspect, capW, capD: capW / lastAspect, plateW, plateDepth: plateH + 4 });
      apply(fit.plan, fit.scale, fit.table, fit.bounds, true);

      const ro = new ResizeObserver(() => {
        if (dead) return;
        requestAnimationFrame(() => { if (!dead) layout(!userMoved); });
      });
      ro.observe(mount);
      cleanupFns.push(() => ro.disconnect());

      liveRef.current = {
        handle, cells, meshes, plates, anchor, pickables, extent: benchExtent,
        tooltipFor: null, hovered: null,
      };
      setReady((v) => v + 1);

      // ---- hover: raycast → DOM tooltip; click → pinned detail ----
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const el = handle.renderer.domElement;
      const tip = tipRef.current;
      const titleEl = titleRef.current;
      const bodyEl = bodyRef.current;
      const byId = new Map(partList.map((p) => [p.id, p]));

      const partAt = (ev: PointerEvent): string | null => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return null;
        ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
        // Make the hit test current: a placard moved by a re-layout has its new
        // position but its old matrixWorld until the next render.
        handle.camera.updateMatrixWorld(true);
        handle.scene.updateMatrixWorld(true);
        raycaster.setFromCamera(ndc, handle.camera);
        const hit = raycaster.intersectObjects(pickables, false)[0];
        return (hit?.object.userData.partId as string | undefined) ?? null;
      };

      const placeTip = (id: string, ev?: PointerEvent): void => {
        if (!tip) return;
        const a = anchor.get(id);
        if (!a) { tip.style.display = 'none'; return; }
        const w = mount.clientWidth, h = mount.clientHeight;
        let x: number, y: number;
        if (ev) {
          const rect = el.getBoundingClientRect();
          x = ev.clientX - rect.left + 14; y = ev.clientY - rect.top + 14;
        } else {
          const v = a.clone().project(handle.camera);
          x = (v.x * 0.5 + 0.5) * w + 12; y = (-v.y * 0.5 + 0.5) * h + 12;
        }
        const tw = tip.offsetWidth || 240, th = tip.offsetHeight || 80;
        x = Math.min(Math.max(4, x), Math.max(4, w - tw - 4));
        y = Math.min(Math.max(4, y), Math.max(4, h - th - 4));
        tip.style.left = `${x}px`;
        tip.style.top = `${y}px`;
      };

      const paintTip = (id: string | null): void => {
        const st = liveRef.current;
        if (!st || !tip || !titleEl || !bodyEl) return;
        if (!id) { tip.style.display = 'none'; st.tooltipFor = null; return; }
        const part = byId.get(id);
        if (!part) { tip.style.display = 'none'; return; }
        if (st.tooltipFor !== id) {
          st.tooltipFor = id;
          titleEl.textContent = part.version ? `${part.name} · ${part.version}` : part.name;
          bodyEl.textContent = part.hover.join('\n');
          tip.style.display = 'block';
        }
        placeTip(id);
      };

      const highlight = (): void => {
        const st = liveRef.current;
        if (!st) return;
        const selected = propsRef.current.selected;
        for (const [id, mesh] of st.meshes) {
          const on = id === st.hovered || id === selected;
          const m = mesh.material as THREE.MeshStandardMaterial;
          m.emissive.set(on ? SCENE.benchHover : SCENE.benchBlack);
          m.emissiveIntensity = on ? 0.35 : 0;
        }
        for (const [id, plate] of st.plates) {
          const m = plate.material as THREE.MeshBasicMaterial;
          m.color.setScalar(id === st.hovered || id === selected ? 1 : 0.86);
        }
      };

      // Hover raycasts against the loaded STL meshes. Doing that on EVERY pointermove
      // (and again while the trackball was rotating) made the drag stutter — the
      // part viewport has no per-move raycast, so "手感" differed. Two rules:
      //   * while a button is down the controls own the pointer: no raycast at all;
      //   * otherwise at most one raycast per animation frame.
      let hoverRaf = 0;
      let pendingMove: PointerEvent | null = null;
      const clearHover = (): void => {
        const st = liveRef.current;
        if (!st) return;
        if (st.hovered !== null) {
          st.hovered = null;
          el.style.cursor = '';
          highlight();
          paintTip(null);
        }
      };
      const onMove = (ev: PointerEvent): void => {
        if (ev.buttons !== 0) { clearHover(); return; }
        pendingMove = ev;
        if (hoverRaf) return;
        hoverRaf = requestAnimationFrame(() => {
          hoverRaf = 0;
          const q = pendingMove;
          pendingMove = null;
          if (dead || !q) return;
          const st = liveRef.current;
          if (!st) return;
          const id = partAt(q);
          if (id !== st.hovered) {
            st.hovered = id;
            el.style.cursor = id ? 'pointer' : '';
            highlight();
          }
          if (id) paintTip(id);
          else paintTip(null);
        });
      };
      const onLeave = (): void => {
        const st = liveRef.current;
        if (!st) return;
        st.hovered = null;
        el.style.cursor = '';
        highlight();
        paintTip(null);
      };
      // Pick on pointerUP with a small movement budget: an orbit drag that
      // starts on a part must not also count as a click on it.
      let downAt: { x: number; y: number; id: string | null } | null = null;
      const onDown = (ev: PointerEvent): void => {
        downAt = { x: ev.clientX, y: ev.clientY, id: partAt(ev) ?? liveRef.current?.hovered ?? null };
      };
      const onUp = (ev: PointerEvent): void => {
        const d = downAt;
        downAt = null;
        if (!d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 5) return;
        propsRef.current.onPick(d.id);
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerleave', onLeave);
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointerup', onUp);
      cleanupFns.push(() => {
        cancelAnimationFrame(hoverRaf);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerleave', onLeave);
        el.removeEventListener('pointerdown', onDown);
        el.removeEventListener('pointerup', onUp);
      });
    })();

    return () => {
      dead = true;
      for (const fn of cleanupFns) fn();
      for (const t of textures) t.dispose();
      for (const g of madeGeometries) g.dispose();
      if (tableGroup) { disposeAssemblyTable(tableGroup); tableGroup = null; }
      for (const m of meshes.values()) (m.material as THREE.Material).dispose();
      for (const p of plates.values()) (p.material as THREE.Material).dispose();
      const tip = tipRef.current;
      if (tip) tip.style.display = 'none';
      liveRef.current = null;
      handle.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlsKey]);

  // Selection changes repaint highlights without rebuilding the scene.
  useEffect(() => {
    const st = liveRef.current;
    if (!st) return;
    for (const [id, mesh] of st.meshes) {
      const on = id === st.hovered || id === props.selected;
      const m = mesh.material as THREE.MeshStandardMaterial;
      m.emissive.set(on ? SCENE.benchHover : SCENE.benchBlack);
      m.emissiveIntensity = on ? 0.35 : 0;
    }
    for (const [id, plate] of st.plates) {
      const m = plate.material as THREE.MeshBasicMaterial;
      m.color.setScalar(id === st.hovered || id === props.selected ? 1 : 0.86);
    }
  }, [props.selected]);

  const shot = (): void => {
    const st = liveRef.current;
    if (!st || !propsRef.current.onScreenshot) return;
    const canvas = st.handle.renderer.domElement;
    const state: ShotStateFacts = {
      view: captureViewPose({ camera: st.handle.camera, controls: st.handle.controls }, canvas),
    };
    propsRef.current.onScreenshot(canvas, propsRef.current.shotLabel, undefined, state);
  };
  const saveShot = (): void => {
    const st = liveRef.current;
    if (!st) return;
    downloadCanvasPng(st.handle.renderer.domElement, [propsRef.current.fileBase ?? 'contract-bench'], 'shot');
  };
  const sideShown = props.side.filter((it) => it.onBench).length;
  const sideTitle = props.side.length > sideShown
    ? tr('ui.parts.titleOf', { shown: sideShown, total: props.side.length })
    : tr('ui.parts.title', { count: sideShown });
  const groups = props.groups ?? [];
  const sideById = new Map(props.side.map((it) => [it.id, it]));
  const groupedIds = new Set(groups.flatMap((g) => g.memberIds));
  const ungrouped = props.side.filter((it) => !groupedIds.has(it.id));
  const groupedSideTitle = groups.length > 0
    ? tr('bench.groupSummary', { groups: props.groupStepCount ?? groups.length, total: props.side.length })
    : sideTitle;
  const toggleGroup = (id: string): void => {
    setExpandedGroups((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const groupLabel = (g: BenchSideGroup, count: number): string => {
    if (g.kind === 'component') return tr('bench.groupComponent', { name: g.name || g.id, count });
    if (g.kind === 'host') return tr('bench.groupHost', { name: g.name || g.id, count });
    return tr('bench.groupOther');
  };
  const sideRow = (it: BenchSideItem, indented: boolean, keyPrefix = '') => {
    const on = it.id === props.selected;
    return (
      <button
        key={`${keyPrefix}${it.id}`}
        type="button"
        data-bench-row={it.id}
        data-on-bench={it.onBench ? '1' : '0'}
        onClick={() => props.onPick(it.id)}
        title={it.onBench ? it.name : tr('bench.sideOffBench')}
        style={{
          display: 'flex', alignItems: 'center', gap: 5,
          width: '100%', textAlign: 'left',
          paddingLeft: indented ? 14 : 4, paddingRight: 4,
          background: on ? T.activeSoft : 'transparent', border: 'none', borderRadius: 5,
          cursor: 'pointer', color: it.onBench ? T.ink : T.muted,
          opacity: it.onBench ? 1 : 0.75, fontSize: 11, lineHeight: 1.5,
        }}
      >
        <span style={{
          flex: 'none', width: 6, height: 6, borderRadius: 3,
          background: it.tone === 'ok' ? T.ok : it.tone === 'bad' ? T.danger
            : it.tone === 'warn' ? T.warn : T.muted,
        }} />
        <span style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {it.name}
        </span>
        {it.badge && <span style={{ flex: 'none', fontSize: 10, color: it.tone === 'bad' ? T.danger : T.muted }}>{it.badge}</span>}
      </button>
    );
  };

  return (
    <div style={{ position: 'absolute', inset: 0, background: 'transparent' }}>
      <div ref={mountRef} data-bench-mount="1" style={{ position: 'absolute', inset: 0 }} />
      {/* The view cube + scale bar, the same instrument as the part viewport:
          one entry point for 顶/前/后/左/右 and the one honest scale read-out. */}
      <ViewportOverlay
        getScene={() => {
          const st = liveRef.current;
          return st ? { camera: st.handle.camera, focus: st.handle.controls.target } : null;
        }}
        onLook={(view) => viewRef.current?.look(view)}
      />
      {err && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: SCENE.benchNone }}>
          {err}
        </div>
      )}
      {/* RIGHT RAIL: the same 视图 / 背景 chips, popovers and sizes as the part
          and machine viewports, with the 零件 list as the third chip. The bench
          used to have its own 顶 / 等轴 / 复原视图 column, so the same camera
          controls read differently inside one machine. */}
      {/* The right rail is part of the viewport from the first frame. Gating it
          on `ready` made the side chip (and the shared 视图 / 背景 pair) appear
          only after the meshes landed, unlike every other viewport. */}
      <ViewportRightRail
        backgroundId={props.backgroundId}
        onPickBackground={props.onPickBackground}
        onLook={(view) => viewRef.current?.look(view)}
        onReset={() => viewRef.current?.iso()}
        extra={!sideOpen && (
          <button
            type="button"
            data-bench-side="1"
            data-bench-side-toggle="1"
            aria-expanded={false}
            title={tr('bench.sideExpandTitle')}
            onClick={() => setSideOpen(true)}
            {...btn({ variant: 'chip', size: 'xs' }, { pointerEvents: 'auto' })}
          >
            {tr('ui.parts.label')}
          </button>
        )}
      />
      {/* Hover tooltip: DOM so it is crisp and assertable; the placard text is
          in the scene so a screenshot still carries names and states. */}
      <div
        ref={tipRef}
        data-bench-tip="1"
        style={{
          display: 'none', position: 'absolute', zIndex: 5, maxWidth: 300,
          background: SCENE.benchPlate, border: `1px solid ${SCENE.benchEdge}`, borderRadius: 8,
          boxShadow: T.shadowMd, padding: '7px 9px',
          pointerEvents: 'none', fontSize: 11, lineHeight: 1.45, color: SCENE.benchInk,
        }}
      >
        <div ref={titleRef} style={{ fontWeight: 600, marginBottom: 3 }} />
        <div ref={bodyRef} style={{ color: SCENE.benchInkSoft, fontSize: 10.5 }} />
      </div>
      {/* Left rail: the shared capture pair (截图 / 存图), then 装配. */}
      {(props.onScreenshot || props.onAssembly || props.fileBase) && (
        <ViewportToolRail
          railData={{ 'data-bench-rail': '1' }}
          onScreenshot={props.onScreenshot ? shot : undefined}
          shotDisabled={ready === 0}
          shotTitle={tr('bench.shotTitle')}
          onSaveShot={saveShot}
          saveDisabled={ready === 0}
          shotData={{ 'data-bench-shot': '1' }}
          saveData={{ 'data-bench-save': '1' }}
        >
          {props.onAssembly && (
            <button
              type="button"
              data-bench-assembly="1"
              title={tr('ui.machine.assemblyTitle')}
              onClick={props.onAssembly}
              {...btn({ variant: 'chip', size: 'sm', strip: true })}
            >
              {tr('ui.machine.assembly')}
            </button>
          )}
        </ViewportToolRail>
      )}
      {/* The parts list, collapsed by default. Open = the same translucent
          panel (rest 0.4 → hover 0.98) as the 整机 legend, starting in the same
          60px slot under the right rail. */}
      {ready > 0 && sideOpen && (
        <div
          data-bench-side="1"
          data-hot={sideHot ? '1' : '0'}
          onMouseEnter={() => setSideHot(true)}
          onMouseLeave={() => setSideHot(false)}
          style={{
            position: 'absolute', right: 8, top: 69, zIndex: 4, width: 190,
            maxHeight: '62%', overflowY: 'auto',
            padding: '3px 4px 8px',
            fontSize: 10, lineHeight: '15px', borderRadius: 6, border: `1px solid ${T.line}`,
            background: T.plate, boxShadow: T.shadowSm, backdropFilter: 'blur(3px)',
            opacity: sideHot ? 0.98 : 0.4, transition: 'opacity .15s ease',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '0 2px 3px', borderBottom: `1px solid ${T.divider}` }}>
            <button
              type="button"
              data-bench-side-toggle="1"
              aria-expanded={true}
              title={tr('bench.sideCollapseTitle')}
              onClick={() => setSideOpen(false)}
              style={{
                flex: 1, minWidth: 0, textAlign: 'left', cursor: 'pointer',
                background: 'transparent', border: 'none', padding: 0,
                font: 'inherit', fontSize: 10, color: T.muted, fontWeight: 600,
              }}
            >
              {groupedSideTitle} ▾
            </button>
          </div>
          {groups.map((g) => {
            const members = g.memberIds.map((id) => sideById.get(id)).filter((it): it is BenchSideItem => Boolean(it));
            const open = expandedGroups.has(g.id);
            return (
              <React.Fragment key={g.id}>
                <button
                  type="button"
                  data-bench-group={g.id}
                  data-bench-group-kind={g.kind}
                  aria-expanded={open}
                  onClick={() => toggleGroup(g.id)}
                  title={tr('bench.groupExpandTitle')}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 4, width: '100%', textAlign: 'left',
                    background: 'transparent', border: 'none', borderRadius: 5,
                    padding: '3px 4px', cursor: 'pointer', color: T.ink,
                    fontSize: 11, lineHeight: 1.5, fontWeight: 600,
                  }}
                >
                  <span style={{ flex: 'none', width: 10, color: T.muted }}>{open ? '▾' : '▸'}</span>
                  <span style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {groupLabel(g, members.length)}
                  </span>
                </button>
                {open && members.map((it) => sideRow(it, true, `${g.id}:`))}
              </React.Fragment>
            );
          })}
          {ungrouped.map((it) => sideRow(it, groups.length > 0))}
        </div>
      )}
    </div>
  );
}

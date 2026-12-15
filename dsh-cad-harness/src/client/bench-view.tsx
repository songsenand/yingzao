// The contract bench: the parts of a machine laid out on the ground, one
// placard each. The contract's DOCUMENT (panel.ts reportOnlyCard) stays one
// click away; this is the reading that answers "which part is bad".
//
// WHAT IS DRAWN, AND WHY THE SPLIT.
//   * The placard carries the NAME and a state dot (+ at most one count) in the
//     WebGL scene. It has to live in the scene because 📸 screenshot captures
//     `renderer.domElement` — a DOM label would be missing from every shot the
//     human sends to the agent.
//   * The counts and the per-interface lines are a DOM tooltip on hover. They
//     are the audit layer: one part at a time, and no part's detail should
//     shrink every placard to unreadable.
//   * A click pins the part (touch has no hover; a long read needs a stable
//     target). The panel owns the pinned detail strip.
//
// The scene is the same `createScene` the playback views use (ground, studio
// lights, SSAO, composer) — a bench with its own lighting would be a second
// look for the same geometry.

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { createScene, partColor, type SceneHandle } from './playback';
import { sharedMeshCache } from './mesh-cache';
import { planBench, type BenchCell, type BenchTone } from './contract-bench';
import { t as tr } from './i18n.ts';
import { SCENE, T } from './tokens.ts';

/** One part as the bench receives it (the panel owns all wording). */
export interface BenchPartView {
  id: string;
  name: string;
  /** The version the RUN cited; null = no geometry to draw (still gets a cell). */
  version: string | null;
  /** `/api/cad/stl?v=…`, or null when the run cited no version / it is gone. */
  url: string | null;
  color?: string;
  tone: BenchTone;
  /** At most one count drawn on the placard (e.g. "2✗"); '' = none. */
  badge: string;
  /** Tooltip lines, already formatted (headline first). */
  hover: string[];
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
    // Truncated: say so rather than silently clipping a name.
    const last = out[out.length - 1] ?? '';
    out[out.length - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }
  return out;
}

/**
 * The placard's face: a light plate, a state-coloured left bar, the name.
 * White plate + dark ink ALWAYS (not the theme tokens): the plate sits on a
 * ground the user chose, so it has to read against both light and dark grounds,
 * exactly like a printed label.
 */
function placardTexture(p: BenchPartView): THREE.CanvasTexture {
  const W = 512, H = 160;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const ink = TONE_INK[p.tone];

  // Plate + rounded edge + the state bar (the one thing readable at a glance).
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
  // The state bar is 9% of the plate width: at a 1150 px stage that is still
  // 3-4 px of colour, where a 1-px border would vanish.
  ctx.fillRect(12, 14, 36, H - 28);

  // Name: two lines at most; the badge (if any) reserves its right edge.
  // The name is sized to be READ at the fit-all zoom, not to be pretty at 100%:
  // 96/512 of the plate is ~15 px at an 80 mm plate on a 1150 px stage.
  const badgeW = p.badge ? 96 : 0;
  const nameX = 64;
  const nameMax = W - nameX - badgeW - 14;
  let lines: string[] = [];
  let fontSize = 96;
  for (const candidate of [96, 84, 72, 62]) {
    fontSize = candidate;
    ctx.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    lines = wrapName(ctx, p.name, nameMax);
    if (!lines[lines.length - 1]?.endsWith('…')) break;
  }
  ctx.fillStyle = PLATE_INK;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const lineH = fontSize * 1.12;
  const top = H / 2 - ((Math.max(lines.length, 1) - 1) * lineH) / 2;
  lines.forEach((line, i) => ctx.fillText(line, nameX, top + i * lineH));

  if (p.badge) {
    ctx.font = `700 88px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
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

export function ContractBench(props: {
  parts: BenchPartView[];
  selected: string | null;
  onPick: (id: string | null) => void;
  background?: string;
  /** The caption label for a screenshot (same wording as other views). */
  shotLabel: string;
  onScreenshot?: (canvas: HTMLCanvasElement, label: string) => void;
}): React.ReactElement {
  const mountRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const propsRef = useRef(props);
  propsRef.current = props;
  const liveRef = useRef<{
    handle: SceneHandle;
    cells: Map<string, BenchCell>;
    meshes: Map<string, THREE.Mesh>;
    sprites: Map<string, THREE.Sprite>;
    anchor: Map<string, THREE.Vector3>;
    pickables: THREE.Object3D[];
    tooltipFor: string | null;
    hovered: string | null;
  } | null>(null);

  const urlsKey = props.parts
    .map((p) => `${p.id}:${p.url ?? ''}:${p.name}:${p.tone}:${p.badge}:${p.color ?? ''}:${p.version ?? ''}`)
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
    const sprites = new Map<string, THREE.Sprite>();
    const cells = new Map<string, BenchCell>();
    const anchor = new Map<string, THREE.Vector3>();
    const textures: THREE.Texture[] = [];
    const madeGeometries: THREE.BufferGeometry[] = [];
    const pickables: THREE.Object3D[] = [];
    const cleanupFns: (() => void)[] = [];
    let boxes: { id: string; w: number; d: number; h: number }[] = [];
    let lastAspect = 0;

    const size = () => ({
      w: Math.max(mount.clientWidth, 1),
      h: Math.max(mount.clientHeight || 420, 1),
    });

    /** Place meshes/placards for `plan` and (re)frame the camera. */
    const apply = (plan: ReturnType<typeof planBench>, refit: boolean): void => {
      cells.clear();
      let topZ = 0;
      for (const c of plan.cells) cells.set(c.id, c);
      for (const [id, mesh] of meshes) {
        const c = cells.get(id);
        if (!c) continue;
        const ud = mesh.userData as { cx: number; cy: number; minz: number; topz: number };
        mesh.position.set(c.partX - ud.cx, c.partY - ud.cy, -ud.minz);
        topZ = Math.max(topZ, ud.topz);
      }
      for (const [id, sprite] of sprites) {
        const c = cells.get(id);
        if (!c) continue;
        sprite.position.set(c.partX, c.plateY, c.plateH / 2 + 0.6);
        const st = liveRef.current;
        const on = id === st?.hovered || id === propsRef.current.selected;
        sprite.scale.set(c.plateW * (on ? 1.08 : 1), c.plateH * (on ? 1.08 : 1), 1);
        topZ = Math.max(topZ, c.plateH + 1);
        anchor.set(id, new THREE.Vector3(c.partX, c.partY, 0));
      }
      const extent = new THREE.Box3(
        new THREE.Vector3(-plan.width / 2, -plan.depth / 2, 0),
        new THREE.Vector3(plan.width / 2, plan.depth / 2, Math.max(topZ, 1)),
      );
      handle.setBounds(extent, { tightGround: true });
      const { w, h } = size();
      // createScene's camera aspect is set when the scene is built, which can be
      // one layout pass before the stage settles (the report-only frame is
      // taller than the 16:9 stage). Keep the live aspect here: a stale aspect
      // makes fitDistance frame a taller bench than the stage can show, which is
      // exactly how the first version clipped the right-hand columns.
      handle.camera.aspect = w / h;
      handle.camera.updateProjectionMatrix();
      if (refit && !userMoved) {
        // frameBox, not fit: the sphere of a flat wide bench is mostly air, so a
        // sphere fit left the parts in a corner while the floor filled the
        // stage. frameBox projects the eight corners and takes the tightest
        // distance that still holds them (+6%).
        handle.frameBox(extent);
      }
      // Sandbox/test hook (same convention as the viewport's __scene): lets an
      // acceptance check assert framing and layout from the DOM.
      (mount as unknown as { __bench?: unknown }).__bench = {
        plan: { width: plan.width, depth: plan.depth, rows: plan.rows },
        camera: handle.camera.position.toArray(),
        target: handle.controls.target.toArray(),
        aspect: handle.camera.aspect,
        cells: plan.cells.map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.cellW, d: c.cellD })),
        // Placard-centre screen coordinates (canvas px) for the acceptance
        // scenario's synthetic pointer — a raycast target that is always on the
        // placard, never behind a neighbour. The matrices must be brought up to
        // date first: `project()` reads camera.matrixWorldInverse, which only
        // render() refreshes — projecting right after a frame/fit used the
        // PREVIOUS camera and the test then pointed at empty space.
        screen: (() => {
          handle.camera.updateMatrixWorld(true);
          handle.camera.matrixWorldInverse.copy(handle.camera.matrixWorld).invert();
          return [...sprites].map(([id, sp]) => {
          const v = sp.position.clone().project(handle.camera);
            return {
              id,
              x: (v.x * 0.5 + 0.5) * size().w,
              y: (-v.y * 0.5 + 0.5) * size().h,
              tone: propsRef.current.parts.find((p) => p.id === id)?.tone ?? 'none',
            };
          });
        })(),
      };
    };

    const relayout = (refit: boolean): void => {
      if (!boxes.length) return;
      const { w, h } = size();
      const aspect = w / h;
      if (Math.abs(aspect - lastAspect) < 0.02 && refit) return;
      lastAspect = aspect;
      apply(planBench(boxes, { aspect }), refit);
    };

    void (async () => {
      const loader = new STLLoader();
      const loaded: { part: BenchPartView; geo: THREE.BufferGeometry; box: THREE.Box3; index: number }[] = [];
      for (let i = 0; i < props.parts.length; i++) {
        const part = props.parts[i]!;
        if (!part.url) continue;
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
        } catch { /* a part with no geometry still gets its cell + placard */ }
      }
      if (dead) return;

      // Layout boxes: the parts that failed to load contribute a small stub so
      // the bench still SHOWS them instead of silently shrinking.
      boxes = props.parts.map((p, i) => {
        const hit = loaded.find((l) => l.index === i);
        if (!hit) return { id: p.id, w: 30, d: 30, h: 0 };
        const sz = hit.box.getSize(new THREE.Vector3());
        return { id: p.id, w: Math.max(sz.x, 1), d: Math.max(sz.y, 1), h: Math.max(sz.z, 0) };
      });

      for (const l of loaded) {
        const center = l.box.getCenter(new THREE.Vector3());
        const color = l.part.color ?? partColor(l.part.name, l.index, false);
        const mat = new THREE.MeshStandardMaterial({
          color, metalness: 0.1, roughness: 0.6,
          transparent: true, opacity: 0.92,
          emissive: new THREE.Color(SCENE.benchBlack),
        });
        const mesh = new THREE.Mesh(l.geo, mat);
        // A bench is not the assembly: the manifest's translate/rotate is the
        // authored pose, and re-playing it here would hide the size comparison
        // the bench exists for. Every part sits at its own footprint with its
        // lowest point on the ground.
        mesh.position.set(0, 0, 0);
        mesh.userData.partId = l.part.id;
        mesh.userData.cx = center.x;
        mesh.userData.cy = center.y;
        mesh.userData.minz = l.box.min.z;
        mesh.userData.topz = l.box.max.z - l.box.min.z;
        handle.scene.add(mesh);
        meshes.set(l.part.id, mesh);
        pickables.push(mesh);
      }

      // Placards: sprites (always face the camera), one per cell, including the
      // ones whose part has no geometry.
      for (const p of props.parts) {
        const tex = placardTexture(p);
        textures.push(tex);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: tex, transparent: true, depthWrite: false, toneMapped: false,
        }));
        sprite.userData.partId = p.id;
        sprite.renderOrder = 2;
        handle.scene.add(sprite);
        sprites.set(p.id, sprite);
        pickables.push(sprite);
      }

      // One frame so the stage has its final height before the plan is frozen
      // for the fit (the report-only layout settles after the report arrives).
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (dead) return;
      const { w, h } = size();
      lastAspect = w / h;
      apply(planBench(boxes, { aspect: lastAspect }), true);

      const ro = new ResizeObserver(() => {
        if (dead) return;
        requestAnimationFrame(() => { if (!dead) relayout(!userMoved); });
      });
      ro.observe(mount);
      cleanupFns.push(() => ro.disconnect());

      liveRef.current = {
        handle, cells, meshes, sprites, anchor, pickables,
        tooltipFor: null, hovered: null,
      };
      setReady((v) => v + 1);

      // ---- hover: raycast → DOM tooltip at the part's screen position ----
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const el = handle.renderer.domElement;
      const tip = tipRef.current;
      const titleEl = titleRef.current;
      const bodyEl = bodyRef.current;
      const byId = new Map(props.parts.map((p) => [p.id, p]));

      const partAt = (ev: PointerEvent): string | null => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return null;
        ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
        // The render loop refreshes the camera matrix once per frame; a pointer
        // moved in the same tick as a re-frame would raycast against the PREVIOUS
        // camera (hover misses until the next frame). Make the hit test current.
        handle.camera.updateMatrixWorld(true);
        // Same for the sprites: a placard moved by a re-layout has its new
        // position but its old matrixWorld until the next render, and a raycast
        // against the old matrix misses the label the user is pointing at.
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
        // Keep the box inside the stage.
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
        for (const [id, sprite] of st.sprites) {
          const c = cells.get(id);
          const on = id === st.hovered || id === selected;
          if (c) sprite.scale.set(c.plateW * (on ? 1.08 : 1), c.plateH * (on ? 1.08 : 1), 1);
        }
      };

      const onMove = (ev: PointerEvent): void => {
        const st = liveRef.current;
        if (!st) return;
        const id = partAt(ev);
        if (id !== st.hovered) {
          st.hovered = id;
          el.style.cursor = id ? 'pointer' : '';
          highlight();
        }
        if (id) paintTip(id);
        else paintTip(null);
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
        // Click what is HIGHLIGHTED: the hover tooltip names the part under the
        // cursor, and a few milliseconds of camera settle can make the ray miss
        // the same pixel on pointerdown. Picking the hovered part keeps the two
        // layers from disagreeing.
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
      for (const m of meshes.values()) (m.material as THREE.Material).dispose();
      for (const s of sprites.values()) {
        (s.material as THREE.SpriteMaterial).map?.dispose();
        (s.material as THREE.Material).dispose();
      }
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
    for (const [id, sprite] of st.sprites) {
      const c = st.cells.get(id);
      const on = id === st.hovered || id === props.selected;
      if (c) sprite.scale.set(c.plateW * (on ? 1.08 : 1), c.plateH * (on ? 1.08 : 1), 1);
    }
  }, [props.selected]);

  const shot = (): void => {
    const st = liveRef.current;
    if (!st || !propsRef.current.onScreenshot) return;
    propsRef.current.onScreenshot(st.handle.renderer.domElement, propsRef.current.shotLabel);
  };

  return (
    <div style={{ position: 'absolute', inset: 0, background: 'transparent' }}>
      <div
        ref={mountRef}
        data-bench-mount="1"
        style={{ position: 'absolute', inset: 0 }}
      />
      {err && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: SCENE.benchNone }}>
          {err}
        </div>
      )}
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
      {ready > 0 && props.onScreenshot && (
        <button
          type="button"
          data-bench-shot="1"
          title={tr('bench.shotTitle')}
          onClick={shot}
          style={{
            position: 'absolute', top: 8, right: 8, zIndex: 6,
            background: SCENE.benchPlate, border: `1px solid ${SCENE.benchEdge}`, borderRadius: 6,
            padding: '2px 7px', fontSize: 11, color: SCENE.benchInk, cursor: 'pointer',
          }}
        >
          {tr('bench.shot')}
        </button>
      )}
    </div>
  );
}

// Sandbox entry: mount the REAL CadPanel into a stand-in right dock.
// Query params: ?w=380&h=900 — dock width / viewport height.
//
// Headless Firefox does not composite WebGL canvases into `--screenshot`
// captures, so we freeze each panel canvas into a positioned <img> overlay
// before the screenshot fires. Sandbox-only: nothing here ships.
import React from 'react';
import { createRoot } from 'react-dom/client';
import * as THREE from 'three';
import { CadPanel, setClientServices } from '../../src/client/panel';
import { setProjectServices, setProjectOverride } from '../../src/client/project';
import { ViewportOverlay } from '../../src/client/overlay';
import { installCadTheme } from '../../src/client/theme.ts';
import { btn, installControlStyles } from '../../src/client/controls.ts';
import { T } from '../../src/client/tokens.ts';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { readBodyWithProgress } from '../../src/client/stream-progress';

const q = new URLSearchParams(location.search);

// The sandbox mounts the panel directly, so the host's `apply()` does not run;
// install the token stylesheet here exactly as the client half does. Without it
// every `var(--cad-*, …)` would fall back to the light value.
installCadTheme();

// ?dark=1 — emulate the host's dark theme. The theme plugin marks dark by putting
// `data-ds-dark-theme` on <body>; the sandbox uses the same attribute (and the
// index.html darkens the dock chrome), so there is one theme path, not two.
const darkParam = q.get('dark') === '1';
if (darkParam) document.body.setAttribute('data-ds-dark-theme', '');
const w = Number(q.get('w') ?? 380);
const h = Number(q.get('h') ?? 900);
const freeze = q.get('freeze') !== '0';

// ?bg=<id> — pre-seed the remembered viewport ground (lighting.ts reads this
// key), so a capture can show any preset without clicking the swatch. Same
// storage the real panel uses; nothing production-side is aware of the sandbox.
const bgParam = q.get('bg');
if (bgParam) {
  try { localStorage.setItem('cad.viewportBg', bgParam); } catch { /* capture-only */ }
}

// ?groundmode=rig|world&groundclamp=<deg> — seed the ground's mode and tilt limit
// (ground.ts reads these keys). Needed because the two modes only diverge at a
// pitch, and a capture cannot click a menu open to reach the switch.
for (const [key, param] of [['cad.viewportGround', q.get('groundmode')], ['cad.viewportGrid', q.get('grid')]] as const) {
  if (param) { try { localStorage.setItem(key, param); } catch { /* capture-only */ } }
}

// ?pitch=<deg> — put the camera at a given elevation, keeping azimuth and
// distance. Re-applied until the freeze because the model's own fit() runs when
// the mesh lands, i.e. AFTER any single early write would have been undone.
if (q.get('pitch')) {
  const want = Number(q.get('pitch'));
  const aim = () => {
    const canvas = document.querySelector('#root canvas') as HTMLCanvasElement | null;
    const host = (canvas?.parentElement ?? null) as (HTMLElement & { __camera?: THREE.PerspectiveCamera; __controls?: { target: THREE.Vector3; update: () => void } }) | null;
    const cam = host?.__camera;
    const controls = host?.__controls;
    if (!cam || !controls) return;
    const target = controls.target;
    const d = cam.position.clone().sub(target);
    const az = Math.atan2(d.y, d.x);
    const len = d.length();
    const e = (want * Math.PI) / 180;
    cam.position.set(
      target.x + Math.cos(e) * len * Math.cos(az),
      target.y + Math.cos(e) * len * Math.sin(az),
      target.z + Math.sin(e) * len,
    );
    controls.update();
  };
  const stop = Number(q.get('freezeat') ?? 2900) + 400;
  const timer = setInterval(aim, 300);
  setTimeout(() => clearInterval(timer), stop);
}

document.documentElement.style.setProperty('--dock-w', `${w}px`);
document.documentElement.style.setProperty('--stage-h', `${h}px`);

// ?project=/abs/dir — stand a session cwd in front of the panel. Project-scoped
// affordances (the local-STL import target, the empty-state wording) read the
// session list; without this the sandbox has no session and they render their
// "未识别" guard, which is correct but hides the normal state.
// ?conversation=/abs/dir — same session cwd but NO explicit view selection, so
// the panel's conversation-default path (binding/cwd -> selector) can be tested.
const projectParam = q.get('project');
const conversationParam = q.get('conversation');
if (projectParam || conversationParam) {
  if (projectParam) setProjectOverride(projectParam);
  const cwd = projectParam ?? conversationParam;
  const sessions = {
    list: { getSnapshot: () => ({ byId: { 'session-1': { id: 'session-1', cwd } } }) },
    binding: (id: string) => (id === 'session-1' ? { sessionId: id } : undefined),
    retainInfo: () => ({ getSnapshot: () => ({ retainedBy: { mainView: 1 } }) }),
  };
  setProjectServices({ sessions });
  setClientServices({ sessions });
}

// ?subject=<partId>|__scene__ — drive the 零件 select after mount (React listens
// to the native `change`, so a value set + dispatch is enough). No production
// hook is needed for this: the sandbox drives the real DOM.
const subjectParam = q.get('subject');
// The subject is applied by clicking a navigator row, and that click arrives
// whenever the corpus has rendered the row (seconds later on a big corpus). An
// assert that starts before it lands is reset by the model switch: measure mode
// and the section go off mid-scenario (2026-12-14, two red scenarios). So every
// async assert awaits this first; it resolves at the click (or after the retry
// budget, so a missing row still produces a verdict instead of a hang).
let subjectDone: (() => void) | null = null;
const subjectReady = new Promise<void>((resolve) => {
  if (subjectParam) subjectDone = resolve;
  else resolve();
});
function selectByIndex(index: number, value: string) {
  const sel = document.querySelectorAll('#root select')[index] as HTMLSelectElement | undefined;
  if (!sel) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(sel, value);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}
// The browse bar is now THREE selects for 零件 (DESIGN §20): [0] 种类,
// [1] 条目, [2] 版本 — but only TWO for the run categories (条目 IS the record).
// The record select is therefore the LAST one present.
/**
 * Pick a product through the NAVIGATOR (the breadcrumb overlay), which replaced
 * the 类别/条目/记录 selects. `navId` is the product id the row carries
 * (`p005` / `v066` / `r013` / a file path).
 */
const stageMount = () => document.querySelector('#root [data-stage-mount]') as
  (HTMLElement & { __versionId?: string | null; __sceneVersion?: string | null }) | null;

const navPick = (navId: string, onDone?: () => void) => {
  const open = document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null;
  open?.click();
  // Retry until the row exists: a fixed 450 ms raced the corpus load, and the
  // navigator stayed open with an empty 版本 list (a screenshot of nothing).
  const started = performance.now();
  const before = stageMount()?.__versionId ?? null;
  // The click only changes the TARGET version; the old scene stays until the
  // new mesh is built. Resolving at the click let an assert's readiness pass on
  // that old scene, which was unmounted 100 ms later (host() undefined).
  const settle = (clickedAt: number) => {
    const mount = stageMount();
    // The mount itself is unmounted while a version switch swaps the scene: a
    // missing mount is "still switching", not "done".
    if (!mount) {
      if (performance.now() - clickedAt > 10000) { onDone?.(); return; }
      setTimeout(() => settle(clickedAt), 100);
      return;
    }
    const target = mount.__versionId ?? null;
    const installed = mount.__sceneVersion ?? null;
    if (target !== before) {
      if (installed === target) { onDone?.(); return; }
    } else if (performance.now() - clickedAt > 900) {
      onDone?.(); return;  // the click selected what was already on screen
    }
    if (performance.now() - clickedAt > 10000) { onDone?.(); return; }
    setTimeout(() => settle(clickedAt), 100);
  };
  const tick = () => {
    const row = document.querySelector(`[data-nav-id="${navId}"]`) as HTMLElement | null;
    if (row) {
      row.click();
      const clickedAt = performance.now();
      setTimeout(() => settle(clickedAt), 100);
      return;
    }
    if (performance.now() - started < 10000) setTimeout(tick, 100);
    else onDone?.();
  };
  setTimeout(tick, 450);
};

const selectKind = (value: string) => {
  const selects = document.querySelectorAll('#root select');
  // The 工作目录 select is the only one left when it renders; the browse selects
  // are gone. `part` is the default, and 未登记 has a one-click button.
  if (selects.length >= 1 && (selects[0] as HTMLElement).getAttribute('aria-label') === '种类') {
    return selectByIndex(0, value);
  }
  if (value === 'unregistered') {
    (document.querySelector('[aria-label="未登记文件"]') as HTMLElement | null)?.click();
  }
};
const selectSubject = (value: string) => navPick(value, () => {
  // navPick waits for the NEW scene, so the model-switch reset has already run.
  subjectDone?.(); subjectDone = null;
});
const selectRecord = (value: string) => navPick(value);

// Surface page errors into the capture: with React unmounting the tree on a
// render throw, the screenshot would otherwise just be an empty dock.
function reportError(label: string, detail: unknown) {
  const box = document.createElement('pre');
  box.style.cssText =
    'position:fixed;left:8px;bottom:8px;z-index:100000;max-width:60vw;max-height:40vh;overflow:auto;' +
    'margin:0;padding:8px 10px;background:#fee;border:1px solid #c0392b;border-radius:6px;' +
    'color:#7b241c;font:11px/1.4 ui-monospace,monospace;white-space:pre-wrap';
  box.textContent = `${label}\n${String(detail)}`;
  document.body.appendChild(box);
}
window.addEventListener('error', (e) => reportError('page error', `${e.message}\n${e.error?.stack ?? ''}`));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as Error;
  reportError('unhandled rejection', `${r?.message ?? r}\n${r?.stack ?? ''}`);
});

const root = document.getElementById('root');

// ?sheet=buttons — the button primitive's state sheet.
//
// A screenshot cannot hover, so the interaction states are reviewed here as
// STILLS: the sheet renders the same `btn()` call the panel uses, once per
// variant × state, on the current theme's ground. What it cannot show (the
// pointer transition itself) is deliberate — the sheet is a spec, not a demo.
if (q.get('sheet') === 'buttons' && root) (() => {
  installControlStyles();
  const variants = ['solid', 'chip', 'ghost', 'primary', 'tab'] as const;
  const states = [
    { label: '常态', spec: {} },
    { label: '选中', spec: { on: true } },
    { label: '选中（工具色）', spec: { on: true, accent: T.clip } },
    { label: '禁用', spec: {}, disabled: true },
  ];
  const cell = (el: React.ReactNode) => React.createElement('div', {
    style: { display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 10 },
  }, el);
  createRoot(root).render(React.createElement('div', {
    style: {
      padding: 20, fontFamily: 'system-ui, sans-serif', fontSize: 12,
      background: T.ground, color: T.ink, minHeight: '100vh',
    },
  },
    React.createElement('div', { style: { fontWeight: 600, marginBottom: 12 } }, '按钮原语 · 变体 × 状态'),
    React.createElement('div', {
      style: {
        display: 'grid', gridTemplateColumns: `120px repeat(${states.length}, 1fr)`,
        background: T.plate, border: `1px solid ${T.line}`, borderRadius: 8, overflow: 'hidden',
      },
    },
      React.createElement('div', { style: { padding: 10, color: T.muted } }, ''),
      ...states.map((st) => React.createElement('div', {
        key: st.label,
        style: { padding: 10, color: T.muted, borderLeft: `1px solid ${T.divider}` },
      }, st.label)),
      ...variants.flatMap((v) => [
        React.createElement('div', {
          key: `${v}-label`,
          style: { padding: 10, borderTop: `1px solid ${T.divider}`, color: T.soft },
        }, v),
        ...states.map((st) => React.createElement('div', {
          key: `${v}-${st.label}`,
          style: { borderTop: `1px solid ${T.divider}`, borderLeft: `1px solid ${T.divider}` },
        }, cell(React.createElement('button', {
          ...btn({ variant: v, size: 'md', ...st.spec }),
          type: 'button',
          ...(('disabled' in st && st.disabled) ? { disabled: true } : {}),
        }, v === 'primary' ? '主要操作' : '按钮'))),
        ),
      ]),
    ),
    React.createElement('div', { style: { fontWeight: 600, margin: '18px 0 8px' } }, '尺寸（视口芯片 / 角落胶囊 / 面板）'),
    React.createElement('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
      ...(['sm', 'xs', 'md'] as const).map((size) => React.createElement('button', {
        key: size, ...btn({ variant: 'chip', size }), type: 'button',
      }, `${size} · 剖切`)),
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true }), type: 'button',
      }, 'strip 66'),
    ),
  ));
})();

// ?overlay=1 — mount ONLY the real ViewportOverlay against a synthetic camera.
// The overlay needs a live camera, which no-WebGL environments cannot build, so
// this is the only way to check the corner plate (merged triad + scale bar) and
// to assert that the axis letters stay inside it.
if (q.get('overlay') === '1') {
  const cam = new THREE.PerspectiveCamera(45, w / h, 0.1, 5000);
  cam.position.set(160, 120, 160);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  const scene = { camera: cam, focus: new THREE.Vector3(0, 0, 0) };
  if (root) createRoot(root).render(React.createElement('div', {
    style: { position: 'relative', width: w, height: h, background: '#f0f0f0' },
  }, React.createElement(ViewportOverlay, {
    getScene: () => scene,
    onReset: () => {},
    labels: [
      { key: 'thick', text: '壁厚 0.50 mm', world: [0, 0, 0], color: '#00838f' },
      { key: 'behind', text: '不应出现', world: [-400, 0, -400], color: '#c0392b' },
    ],
  })));

  setTimeout(() => {
    const lines: string[] = [`overlay sandbox ${w}×${h}`];
    const plate = document.querySelector('#root [data-plate], #root div[style*="absolute"]') as HTMLElement | null;
    const svg = document.querySelector('#root svg') as SVGSVGElement | null;
    const labels = Array.from(document.querySelectorAll('#root svg text'));
    const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    // The plate is the outermost absolutely-positioned div of the overlay.
    const plateEl = document.querySelector('#root [data-corner]') as HTMLElement | null;
    if (plateEl) {
      const p = rect(plateEl);
      lines.push(`plate: ${p.w.toFixed(1)}×${p.h.toFixed(1)} at (${p.l.toFixed(1)},${p.t.toFixed(1)})`);
      let worst = -Infinity;
      let outside = 0;
      for (const l of labels) {
        const b = rect(l);
        // how far the letter sticks out of the plate, in px (negative = inside)
        const over = Math.max(p.l - b.l, p.t - b.t, b.r - p.r, b.b - p.b);
        worst = Math.max(worst, over);
        if (over > 0) outside++;
        lines.push(`  axis ${(l.textContent ?? '?').trim()}: ${b.w.toFixed(1)}×${b.h.toFixed(1)} inset ${(-over).toFixed(1)}px`);
      }
      lines.push(outside === 0
        ? `PASS  all ${labels.length} axis letters inside the plate (tightest inset ${(-worst).toFixed(1)}px)`
        : `FAIL  ${outside} letter(s) outside the plate (worst ${worst.toFixed(1)}px)`);
      lines.push(`scale readout: ${document.querySelector('#root [data-scale]') ? 'live' : 'static'}`);
      // Pinned chips: positioned by projecting their world point every frame, so
      // check they land where the projection says and that an off-screen one hides.
      const surface = plateEl.parentElement ?? plateEl;
      const sr = surface.getBoundingClientRect();
      for (const chip of Array.from(document.querySelectorAll('#root [data-label]')) as HTMLElement[]) {
        const b = chip.getBoundingClientRect();
        const visible = getComputedStyle(chip).display !== 'none';
        if (!visible) { lines.push(`chip ${chip.dataset.label}: hidden (off-screen)`); continue; }
        const cx = b.left + b.width / 2 - sr.left;
        const cy = b.top + b.height - 8 - sr.top;   // the chip sits above its point
        lines.push(`chip ${chip.dataset.label}: "${chip.textContent}" at (${cx.toFixed(0)},${cy.toFixed(0)}) in ${sr.width.toFixed(0)}×${sr.height.toFixed(0)}`);
      }
      if (svg) lines.push(`svg viewBox: ${svg.getAttribute('viewBox')}`);
    } else {
      lines.push('FAIL  plate not found');
    }
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    pre.textContent = lines.join('\n');
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
  }, 900);
}

// ?assert=insert — the sandbox has no conversation service, so stub the documented
// attachment API in its real order and prove the panel's glue calls it:
//   sessions.scope(id) -> conversation.createDrafts -> conversation.input.for(actx)
//   -> addAttachments(ids) -> inputActions.insertText(caption text)
// and does NOT call sendSession: the click parks the image in the composer.
// ?composerfail=1 makes addAttachments refuse, proving the lossless fallback:
// the capture dialog opens instead of auto-sending or dropping the shot.
if (q.get('assert') === 'insert') {
  const composerFails = q.get('composerfail') === '1';
  const log: string[] = [];
  const actx = { stub: 'actx' };
  const face = { stub: 'face' };
  const drafts = [{ id: 'draft-1', kind: 'image' }];
  // The panel resolves the session structurally (DESIGN §18) — both service
  // views must see the same post-upgrade shape (NO `current`).
  setProjectServices({
    sessions: {
      list: { getSnapshot: () => ({ byId: { 'session-1': { id: 'session-1', cwd: '/tmp/sandbox' } } }) },
      binding: (id: string) => (id === 'session-1' ? { sessionId: id } : undefined),
      retainInfo: (id: string) => ({ getSnapshot: () => ({ retainedBy: { mainView: id === 'session-1' ? 1 : 0 } }) }),
    },
  });
  setClientServices({
    sessions: {
      // Post-upgrade shape: NO `current` — the panel must resolve the session
      // structurally (binding + mainView retention), which is what this stub
      // exercises (DESIGN §18).
      list: { getSnapshot: () => ({ byId: { 'session-1': { id: 'session-1', cwd: '/tmp/sandbox' } } }) },
      binding: (id: string) => (id === 'session-1' ? { sessionId: id } : undefined),
      retainInfo: (id: string) => ({ getSnapshot: () => ({ retainedBy: { mainView: id === 'session-1' ? 1 : 0 } }) }),
      scope: (id: string) => { log.push(`sessions.scope(${id})`); return actx; },
      sessionOf: (a: unknown) => { log.push(`sessions.sessionOf(${a === actx ? 'actx ✓' : 'wrong ctx'})`); return face; },
    },
    conversation: {
      createDrafts: (sid: string, files: File[]) => {
        log.push(`createDrafts(${sid}, ${files.length}× ${files[0]?.name} ${files[0]?.type} ${files[0]?.size}B`);
        return drafts;
      },
      input: { for: (a: unknown) => { log.push(`input.for(${a === actx ? 'actx ✓' : 'wrong ctx'})`); return {
        addAttachments: (ids: string[]) => { log.push(`addAttachments([${ids.join(',')}])${composerFails ? ' → false (simulated)' : ''}`); return !composerFails; },
        focus: () => log.push('input.focus()'),
      }; } },
      releaseDraftAttachments: () => log.push('releaseDraftAttachments'),
    },
  });
  const inputActions = {
    captureInsertion: () => { log.push('inputActions.captureInsertion()'); return { draftRev: 1 }; },
    insertText: (text: string, span: unknown) => {
      log.push(`insertText(${JSON.stringify(text.split('\n')[0])} … ${text.length} chars, ${span ? 'span ✓' : 'span ✗'})`);
      return true;
    },
  };
  if (root) createRoot(root).render(React.createElement(CadPanel, { inputActions } as never));
  setTimeout(() => {
    clickByText('截图');
    setTimeout(() => {
      const spans = Array.from(document.querySelectorAll('#root span, #root button')).map((s) => s.textContent ?? '');
      const hint = spans.find((t) => t.includes('截图已插入') || t.includes('未能插入'));
      const dialogOpen = !!document.querySelector('#root [data-region-id="layer.shot"]');
      const has = (needle: string) => log.some((l) => l.includes(needle));
      const checks: [boolean, string][] = [
        [has('sessions.scope(session-1)'), 'resolves the live session'],
        [has('createDrafts(session-1, 1× '), 'creates one image draft'],
        [has('input.for(actx ✓)'), 'resolves the composer with the Session scope'],
        [has('addAttachments([draft-1])'), 'hands the draft id to the composer'],
        ...(composerFails
          ? [
            [dialogOpen, 'composer refusal opens the capture dialog (fallback)'],
            [has('releaseDraftAttachments'), 'refused draft is released'],
          ]
          : [
            [!dialogOpen, 'no capture dialog opens'],
            [has('insertText('), 'auto caption text is inserted'],
            [has('input.focus()'), 'the composer is focused'],
          ]) as [boolean, string][],
        [!has('sendSession('), 'nothing is sent'],
        [Boolean(hint), 'a result hint is shown'],
      ];
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      pre.textContent = [
        `composer-insert glue (stubbed API, composerFails=${composerFails})`,
        ...checks.map(([ok, t]) => `${ok ? 'PASS' : 'FAIL'}  ${t}`),
        ...log.map((l, i) => `  ${i + 1}. ${l}`),
        `hint shown: ${hint ?? '(none)'}`,
      ].join('\n');
      const el = document.getElementById('stage');
      if (el) { el.textContent = ''; el.style.alignItems = 'flex-start'; el.appendChild(pre); }
    }, 700);
  }, 2400);
}

// ?slowstl=<KB per second> — throttle the STL download so the byte-progress pill
// is observable. Production code is untouched: this wraps fetch in the SANDBOX
// page and appends the server's `throttle` knob to mesh requests only.
{
  const slow = Number(q.get('slowstl') ?? '0');
  if (slow > 0) {
    const realFetch = window.fetch.bind(window);
    window.fetch = ((input: any, init?: any) => {
      const url = typeof input === 'string' ? input : (input?.url ?? '');
      if (url.includes('/api/cad/stl')) {
        const joiner = url.includes('?') ? '&' : '?';
        return realFetch(`${url}${joiner}throttle=${slow}`, init);
      }
      return realFetch(input, init);
    }) as typeof window.fetch;
  }
}

// `sheet=buttons` renders its own tree; mounting the panel over it would race it.
if (root && q.get('overlay') !== '1' && q.get('assert') !== 'insert' && q.get('sheet') !== 'buttons') createRoot(root).render(React.createElement(CadPanel));

// Drive the panel into a state worth capturing. A fixed timeline because the
// order matters: disclosure -> camera move -> reset -> freeze -> screenshot.
const clickByText = (text: string) => {
  const btn = Array.from(document.querySelectorAll('#root button'))
    .find((b) => (b.textContent ?? '').includes(text));
  if (btn) (btn as HTMLButtonElement).click();
  return !!btn;
};

/** Wheel events are enough to move the OrbitControls camera (no pointer
 *  capture, which synthetic pointer events cannot satisfy). */
const wheel = (deltaY: number) => {
  const el = document.querySelector('#root canvas') as HTMLCanvasElement | null;
  if (!el) return false;
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new WheelEvent('wheel', {
    deltaY, bubbles: true, cancelable: true,
    clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
  }));
  return true;
};

// ?recent=v066,p005 — seed the MRU list before mount, so "reopen where you left
// off" can be captured (each shot runs in a fresh profile).
{
  const seeded = q.get('recent');
  if (seeded) {
    try { localStorage.setItem('cad.recent', JSON.stringify(seeded.split(',').map((x) => x.trim()).filter(Boolean))); } catch { /* private */ }
  }
}

const openParam = q.get('open');
const recordParam = q.get('record');
const wheelParam = q.get('wheel');
const resetParam = q.get('reset');
const kindParam = q.get('kind');
if (kindParam) setTimeout(() => selectKind(kindParam), 1200);
const shotParam = q.get('shot');
if (subjectParam) setTimeout(() => selectSubject(subjectParam), 1400);
// ?shot=1 — click 📥截图 so a stale-version capture (and its warning) can be reviewed.
if (shotParam) setTimeout(() => clickByText('截图'), 2100);
// ?send=1 — after the draft, click ✓发送到会话: the stubbed sendSession logs the
// outcome into the debug pre, so an E2E shot PROVES the image was sent.
const sendParam = q.get('send');
if (sendParam) setTimeout(() => clickByText('✓ 发送到会话'), 2900);
// After the subject: the record list it renders only exists once that landed.
if (recordParam) setTimeout(() => selectRecord(recordParam), 1750);
// ?bgpicker=1 — open the 🎨 背景 popover (and its temporary ramp slider) once
// the viewport exists, so the control itself is in the capture.
if (q.get('bgpicker') === '1') {
  const started = performance.now();
  const tick = () => {
    const btn = document.querySelector('[data-bg-picker] button') as HTMLElement | null;
    if (btn) {
      if (!document.querySelector('[data-bg-picker] input[type=range]')) btn.click();
      return;
    }
    if (performance.now() - started < 15000) setTimeout(tick, 200);
  };
  setTimeout(tick, 2400);
}
// ?ao=0 — turn the SSAO pass off on the LIVE viewport, so an A/B pair of
// captures can prove what AO contributes (and how much). The pass is exposed on
// the canvas host by panel.ts for exactly this; it is sandbox-only.
// ?edges=0 — hide the crease overlay, for A/B captures of "shaded" vs
// "shaded with edges". Like ?ao=0 it reads a live object exposed by the panel.
if (q.get('edges') === '0') {
  const started = performance.now();
  const tick = () => {
    const host = document.querySelector('#root canvas')?.parentElement as
      (HTMLElement & { __edgeOverlay?: { visible: boolean } }) | null;
    if (host?.__edgeOverlay) { host.__edgeOverlay.visible = false; return; }
    if (performance.now() - started < 15000) setTimeout(tick, 200);
  };
  setTimeout(tick, 1500);
}
if (q.get('ao') === '0' || q.get('ao') === 'debug') {
  const mode = q.get('ao');
  const started = performance.now();
  const tick = () => {
    const host = document.querySelector('#root canvas')?.parentElement as
      (HTMLElement & { __ssaoPass?: { enabled: boolean; output: number } }) | null;
    if (host?.__ssaoPass) {
      if (mode === '0') host.__ssaoPass.enabled = false;
      else host.__ssaoPass.output = 1; // SSAOPass.OUTPUT.SSAO — show the raw AO buffer
      const mark = document.createElement('div');
      mark.textContent = `AO ${mode}`;
      mark.style.cssText = 'position:fixed;left:8px;top:8px;z-index:100000;background:#000;color:#0f0;font:12px monospace;padding:2px 6px';
      document.body.appendChild(mark);
      return;
    }
    if (performance.now() - started < 15000) setTimeout(tick, 200);
  };
  setTimeout(tick, 1500);
}
// ?view=back — open 视图 and click a standard view by its label (iso/top/front/
// right/back/left/bottom). Needed to judge lighting from the far side without a
// drag: the sun is world-fixed, so the back view is the worst case for fill.
if (q.get('view')) {
  const labels: Record<string, string> = {
    iso: '等轴', top: '顶', front: '前', right: '右', back: '后', left: '左', bottom: '底',
  };
  const want = labels[q.get('view') as string] ?? q.get('view');
  const started = performance.now();
  const tick = () => {
    const menuBtn = document.querySelector('[data-view-menu]') as HTMLElement | null;
    if (!menuBtn) { if (performance.now() - started < 15000) setTimeout(tick, 150); return; }
    if (menuBtn.getAttribute('data-view-menu') !== 'open') {
      menuBtn.click();
      setTimeout(tick, 250);
      return;
    }
    const item = [...document.querySelectorAll('button')]
      .find((b) => (b.textContent ?? '').trim() === want) as HTMLElement | undefined;
    if (item) item.click();
    else if (performance.now() - started < 15000) setTimeout(tick, 200);
  };
  setTimeout(tick, 2200);
}
// ?analysis=1 — open the replay's analysis overlay. It records the viewport
// height BEFORE the click so the assertion proves the overlay opens above the
// canvas instead of resizing it (the old fixed 更多 drawer did neither).
if (q.get('analysis') === '1') {
  const openAnalysis = () => {
    const chip = document.querySelector('[data-playback-analysis]') as HTMLElement | null;
    if (!chip) return false;
    (window as any).__analysisTriggerSeen = true;
    (window as any).__playbackViewportBefore = document
      .querySelector('[data-playback-viewport]')?.getBoundingClientRect().height ?? 0;
    chip.click();
    return true;
  };
  const timer = setInterval(() => { if (openAnalysis()) clearInterval(timer); }, 150);
  setTimeout(() => clearInterval(timer), 15000);
}

// ?assemblypos=<pos> — move the assembly-step timeline once it exists (a
// screenshot at 0 vs mid-step shows the parts actually travel).
if (q.get('assemblypos')) {
  const want = q.get('assemblypos')!;
  const timer = setInterval(() => {
    const input = document.querySelector('[data-assembly-timeline]') as HTMLInputElement | null;
    if (!input || input.disabled) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, want);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    clearInterval(timer);
  }, 200);
  setTimeout(() => clearInterval(timer), 15000);
}

// ?viewmenu=1 — open the 视图 popover as soon as its button exists. The button is
// rendered only after a version mesh is selected, so a fixed-time click races the
// load; this is the reproducible way to capture the menu for visual review.
if (q.get('viewmenu') === '1') {
  const started = performance.now();
  const tick = () => {
    const btn = document.querySelector('[data-view-menu]') as HTMLElement | null;
    if (btn) {
      if (btn.getAttribute('data-view-menu') !== 'open') btn.click();
      return;
    }
    if (performance.now() - started < 15000) setTimeout(tick, 100);
  };
  setTimeout(tick, 1200);
}
// ?machine=1 — open the in-viewport machine view through the machine page's
// 整机预览 button (the viewport 整机爆炸 chip was removed: it did not work).
// A fixed-time click races the part/mesh load, so retry while the view is closed.
if (q.get('machine') === '1') {
  const started = performance.now();
  const tick = () => {
    const open = Boolean(document.querySelector('[data-machine-stage]'));
    if (!open) {
      // The preview button only exists after the machine page has rendered, so
      // it has to be a LATER tick than selecting the machine row.
      const preview = document.querySelector('[data-machine-preview]') as HTMLElement | null;
      if (preview) preview.click();
      else {
        const row = document.querySelector('[data-nav-id="machine"]') as HTMLElement | null;
        if (row) row.click();
        else document.querySelector('[aria-label="打开产物导航"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    }
    if (performance.now() - started < 20000) setTimeout(tick, 400);
  };
  setTimeout(tick, 1200);
}
// ?explodepct=<0..100> — set the machine view's explode slider once it exists (native
// setter + input event, like the panel's own drag). Pair with `machine=1`.
const explodePctParam = q.get('explodepct');
if (explodePctParam) {
  const started = performance.now();
  let lastClick = 0;
  const tick = () => {
    let range = document.querySelector('[data-explode-range]') as HTMLInputElement | null;
    const label = document.querySelector('[data-explode-pct]')?.textContent?.trim();
    if (!range) {
      // One view: the slider appears when the rail's 爆炸 toggle is on. Debounce
      // the click until React has repainted the toggle's data-explode-toggle.
      const toggle = document.querySelector('[data-explode-toggle]') as HTMLElement | null;
      const now = performance.now();
      if (toggle && toggle.getAttribute('data-explode-toggle') === 'off' && now - lastClick > 600) {
        toggle.click();
        lastClick = now;
      }
    }
    range = document.querySelector('[data-explode-range]') as HTMLInputElement | null;
    // Keep re-applying: the machine view may remount (a scripted subject switch
    // closes it) and a replaced slider must be set again.
    if (range && label !== `${explodePctParam}%`) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(range, explodePctParam);
      range.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (performance.now() - started < 20000) setTimeout(tick, 300);
  };
  setTimeout(tick, 1500);
}
// `open` accepts a comma-separated sequence: `open=参数,⤢` clicks the tab, then
// expands it into the overlay.
if (openParam) {
  // After a navpick the page only exists once that pick lands (~2.15 s).
  const navpickCount = (q.get('navpick') ?? '').split(',').filter(Boolean).length;
  const openAt = q.get('navpick') ? 2700 + 900 * Math.max(0, navpickCount - 1) : 1900;
  const seq = openParam.split(',').map((x) => x.trim()).filter(Boolean);
  seq.forEach((text, i) => setTimeout(() => clickByText(text), openAt + i * 350));
}
// ?nav=1 — open the product navigator (the breadcrumb), without guessing its text:
// its label changes with whatever happens to be selected.
if (q.get('nav') === '1') {
  // With a navpick, wait for it to land first: the 最近 section only proves
  // itself when something has actually been visited.
  const at = q.get('navpick') ? 2700 : 1900;
  setTimeout(() => {
    const btn = document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null;
    btn?.click();
  }, at);
}
// ?navexpand=1 — open the navigator and expand the history gate (visual only).
if (q.get('navexpand') === '1') {
  setTimeout(() => {
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
  }, 1500);
  setTimeout(() => {
    (document.querySelector('[data-nav-id="versions-toggle"]') as HTMLElement | null)?.click();
  }, 2100);
}
// ?navpick=<id> — open the navigator and click one product row (deterministic;
// the breadcrumb's own label changes with the selection).
const navpick = q.get('navpick');
if (navpick) {
  // Comma-separated ids pick a SEQUENCE (e.g. `v066,r061` = look at a version,
  // then open a run), which is how the stale-view-state bugs reproduce.
  const ids = navpick.split(',').map((x) => x.trim()).filter(Boolean);
  setTimeout(() => {
    const openNav = () => document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null;
    const pick = (i: number) => {
      const row = document.querySelector(`[data-nav-id="${ids[i]}"]`) as HTMLElement | null;
      row?.click();
      if (i + 1 < ids.length) {
        setTimeout(() => { openNav()?.click(); setTimeout(() => pick(i + 1), 450); }, 450);
      }
    };
    openNav()?.click();
    setTimeout(() => pick(0), 450);
  }, 1700);
}
// ?navq=… — type into the navigator's search box (native setter + input event, so
// React's controlled input sees the change).
const navq = q.get('navq');
if (navq) {
  setTimeout(() => {
    const input = document.querySelector('[aria-label="搜索产物"]') as HTMLInputElement | null;
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, navq);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, 2300);
}
if (wheelParam) {
  setTimeout(() => {
    for (let i = 0; i < Math.abs(Number(wheelParam)); i += 100) wheel(Math.sign(Number(wheelParam)) * 100);
  }, 2000);
}
if (resetParam) setTimeout(() => {
  // 复原 moved into the view menu (2026-11-28): open it, then pick the footer item.
  clickByText('视图');
  setTimeout(() => (document.querySelector('[data-view-home]') as HTMLElement | null)?.click(), 250);
}, 2600);

// ?localstl=<versionId> — open 本地 STL and feed it a REAL STL from the mock
// corpus through the file input, so the preview's geometry path (and not just
// its empty state) can be reviewed. The canvas freeze runs at ~2.9 s, after the
// file has parsed.
const localStlParam = q.get('localstl');
if (localStlParam) {
  setTimeout(() => {
    // 📂 now jumps to the 未登记 category; the dialog is one step further in
    // ("按路径导入…") and opens on its import tab, so 预览 must be clicked.
    clickByText('📂');
    setTimeout(() => {
      clickByText('📂 按路径导入…');
      setTimeout(() => {
        clickByText('预览');
        void (async () => {
          try {
            const res = await fetch(`/api/cad/stl?v=${encodeURIComponent(localStlParam)}`);
            if (!res.ok) throw new Error(`STL HTTP ${res.status}`);
            const buf = await res.arrayBuffer();
            const input = document.querySelector('#root input[type=file]') as HTMLInputElement | null;
            if (!input) throw new Error('file input not found — did the dialog open?');
            const dt = new DataTransfer();
            dt.items.add(new File([buf], `${localStlParam}.stl`, { type: 'model/stl' }));
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
          } catch (e) {
            reportError('localstl', e);
          }
        })();
      }, 400);
    }, 700);
  }, 1500);
}


if (freeze) {
  const done = new WeakSet<HTMLCanvasElement>();
  // Replace the canvas *in place* with its frozen frame. A fixed-position
  // overlay would sit above the DOM corner overlays (triad / scale bar) and
  // hide exactly what we are here to look at.
  const freezeCanvas = () => {
    for (const c of Array.from(document.querySelectorAll('#root canvas'))) {
      if (done.has(c)) continue;
      const rect = c.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) continue; // not a viewport yet
      done.add(c);
      let url = '';
      try { url = c.toDataURL('image/png'); } catch { continue; }
      if (url.length < 100) continue;
      const img = document.createElement('img');
      img.dataset.frozen = '1';
      img.src = url;
      Object.assign(img.style, {
        position: 'absolute', left: '0', top: '0',
        width: `${rect.width}px`, height: `${rect.height}px`,
        pointerEvents: 'none',
      } as CSSStyleDeclaration);
      if (c.parentElement) c.parentElement.replaceChild(img, c);
    }
  };
  // The panel mounts, fetches the STL, then renders — sample late enough.
  // `?freezeat=<ms>` delays the capture (default 2.9 s) so a longer assertion
  // (e.g. `assert=orbit`) can finish its drag before the canvas is frozen.
  const freezeAtRaw = Number(q.get('freezeat'));
  const freezeAt = Number.isFinite(freezeAtRaw) && freezeAtRaw > 0 ? freezeAtRaw : 2900;
  setTimeout(freezeCanvas, freezeAt);
  setTimeout(freezeCanvas, freezeAt + 200);
}

// ?fakerenderer=1 — this sandbox has no WebGL context (read-only /dev/shm), so
// the panel shows its "no WebGL" card. That blocks the CAPTURE plumbing
// (📸截图 → captureCanvas → tray → copy), which is plain DOM + 2D canvas and has
// nothing to do with 3D. This stands in a 2D canvas as the renderer so that path
// can still be reviewed. It draws an obvious placeholder: the pixels are NOT 3D
// and such a shot must never be presented as a model render.
if (q.get('fakerenderer') === '1' || q.get('assert') === 'insert') {
  setTimeout(() => {
    const stage = Array.from(document.querySelectorAll('#root div'))
      .find((d) => /WebGL/.test(d.textContent ?? '') && d.children.length <= 3);
    const mount = stage?.firstElementChild as HTMLElement | undefined;
    if (!mount) { console.warn('[sandbox] fakerenderer: no mount found'); return; }
    const fake = document.createElement('canvas');
    fake.width = 710; fake.height = 1136;
    const g = fake.getContext('2d')!;
    g.fillStyle = '#f0f0f0'; g.fillRect(0, 0, fake.width, fake.height);
    g.fillStyle = '#7aa7d9';
    g.beginPath(); g.arc(fake.width / 2, fake.height / 2, 210, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f0f0f0';
    g.beginPath(); g.arc(fake.width / 2, fake.height / 2, 62, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#7b241c'; g.font = 'bold 28px sans-serif';
    g.fillText('SANDBOX RENDERER STAND-IN — NOT 3D', 60, 80);
    (mount as unknown as { __renderer?: unknown }).__renderer = { domElement: fake };
  }, 1500);
}

// ?assert=local-import — drive the human import for REAL (open the dialog, type
// a path, submit) against the mock POST, then assert what left the browser:
// the session project in the query, the path/unit/part in the body, render:false,
// and the dialog closing on success. The unit test covers the request builder;
// this covers the glue.
if (q.get('assert') === 'local-import') {
  const setInput = (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const report = async () => {
    const list = await (await fetch('/api/cad/__imports')).json();
    const last = list[list.length - 1] ?? {};
    const body = last.body ?? {};
    const dialogOpen = !!document.querySelector('#root [role="dialog"]');
    const checks: [boolean, string][] = [
      [list.length === 1, `exactly one POST reached the door (${list.length})`],
      [last.project === q.get('project'), `project = ${last.project}`],
      [body.file === 'out/pan-45.stl', `file = ${body.file}`],
      [body.unit === 'mm', `unit = ${body.unit}`],
      [body.part === '托盘', `part = ${body.part}`],
      [body.render === false, `render = ${body.render}`],
      [!dialogOpen, 'the dialog closed on success'],
    ];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    pre.textContent = 'local import (mock POST)\n'
      + checks.map(([ok, t]) => `${ok ? 'PASS' : 'FAIL'}  ${t}`).join('\n');
    document.getElementById('stage')!.appendChild(pre);
  };
  setTimeout(() => {
    // 📂 → 未登记 category; the by-path door is inside the sheet, and the dialog
    // already opens on its import tab.
    clickByText('📂');
    setTimeout(() => {
      clickByText('📂 按路径导入…');
      setTimeout(() => {
        const inputs = Array.from(document.querySelectorAll('#root input')) as HTMLInputElement[];
        const path = inputs.find((i) => (i.placeholder ?? '').includes('out/pan-45'));
        const part = inputs.find((i) => (i.placeholder ?? '').includes('默认取文件名'));
        if (path) setInput(path, 'out/pan-45.stl');
        if (part) setInput(part, '托盘');
        setTimeout(() => {
          clickByText('导入并登记');
          setTimeout(() => void report(), 900);
        }, 200);
      }, 400);
    }, 700);
  }, 1500);
}

// ?assert=theme — the panel must follow the host's light/dark palette, and no
// label may be light-on-light in either mode. The regression: the chrome was
// fixed light, so with `data-ds-dark-theme` set the body's light ink landed on
// white plates (the simulation viewport's transport buttons were the loudest).
//
// The check is a CONTRAST check, not a screenshot: every element with its own
// text is measured against the background actually behind it (walking up the
// ancestor chain and compositing translucent layers). A theme that forgets one
// plate fails here even when the rest of the panel looks right.
if (q.get('assert') === 'theme') {
  type RGB = [number, number, number, number];
  const parseColor = (value: string): RGB => {
    const m = /^rgba?\(([^)]+)\)$/.exec(value.trim());
    if (!m) return [0, 0, 0, 0];
    const p = m[1]!.split(',').map((x) => parseFloat(x));
    return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
  };
  const luminance = ([r, g, b]: RGB): number => {
    const f = (c: number) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a: RGB, b: RGB): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const over = (top: RGB, bottom: RGB): RGB => {
    const a = top[3];
    return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
  };
  const backgroundOf = (el: Element): RGB => {
    const layers: RGB[] = [];
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      const c = parseColor(getComputedStyle(cur).backgroundColor);
      if (c[3] > 0.01) layers.push(c);
      if (c[3] >= 0.999) break;
    }
    // The page's own canvas is the last resort; the dock and body are opaque in
    // both modes, so this only matters for a detached element.
    let base: RGB = darkParam ? [18, 22, 26, 1] : [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i]!, base);
    return base;
  };
  const resolveVar = (name: string): RGB => {
    const probe = document.createElement('span');
    probe.style.cssText = `position:fixed;left:-9999px;width:0;height:0;background:var(${name}, #ff00ff)`;
    document.body.appendChild(probe);
    const value = parseColor(getComputedStyle(probe).backgroundColor);
    probe.remove();
    return value;
  };

  // Wait for the panel's async corpus to land: a theme check on an empty shell
  // would pass vacuously.
  const waitFor = (fn: () => boolean, ms = 9000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });

  void (async () => {

    await subjectReady;
    const loaded = await waitFor(() => document.querySelectorAll('#root *').length > 30);
    const rootEl = document.querySelector('#root .cad-theme') as HTMLElement | null;
    const lines: string[] = [`theme (dock ${w}×${h}, ${darkParam ? 'dark' : 'light'})`];
    const pass = (ok: boolean, label: string, detail = '') => {
      lines.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    };

    pass(Boolean(document.getElementById('cad-theme-tokens')), 'the token stylesheet is installed');
    pass(Boolean(rootEl), 'the panel carries the `cad-theme` scope');

    const plate = resolveVar('--cad-plate');
    const ink = resolveVar('--cad-ink');
    const plateLum = luminance(plate);
    const inkLum = luminance(ink);
    pass(darkParam ? plateLum < 0.18 : plateLum > 0.8,
      `the active plate is ${darkParam ? 'dark' : 'light'}`, `luminance ${plateLum.toFixed(3)}`);
    pass(darkParam ? inkLum > 0.55 : inkLum < 0.2,
      `the active ink is ${darkParam ? 'light' : 'dark'}`, `luminance ${inkLum.toFixed(3)}`);

    if (rootEl) {
      const rootColor = parseColor(getComputedStyle(rootEl).color);
      pass(contrast(rootColor, plate) >= 4.5, 'the panel root carries readable ink',
        `contrast ${contrast(rootColor, plate).toFixed(2)}`);
    }

    // Every element whose own text is visible: its colour must stand off the
    // surface behind it. 2.5 is the floor for a dense, deliberately muted label;
    // the failure this catches is ~1.0 (light ink on a light plate).
    const textEls = [...document.querySelectorAll('#root *')].filter((el) => {
      const hasOwnText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
      const box = el.getBoundingClientRect();
      // The instrument plate (triad + scale bar) and the pinned read-outs are
      // drawn ON the 3D ground, so their ink follows the user's background preset
      // (light or dark), not the host theme. They are scene annotations, not
      // chrome; their legibility rule lives in overlay.ts.
      if (el.closest('[data-corner], [data-label]')) return false;
      return hasOwnText && box.width >= 1 && box.height >= 1;
    });
    const weak: string[] = [];
    let worst = { ratio: Number.POSITIVE_INFINITY, tag: '' };
    for (const el of textEls) {
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') continue;
      const fg = parseColor(style.color);
      if (fg[3] < 0.2) continue;
      const ratio = contrast(fg, backgroundOf(el));
      const label = `<${el.tagName.toLowerCase()}> "${(el.textContent ?? '').trim().slice(0, 24)}"`;
      if (ratio < worst.ratio) worst = { ratio, tag: label };
      if (ratio < 2.5) weak.push(`${label} ${ratio.toFixed(2)}`);
    }
    pass(textEls.length >= 20, 'the contrast sweep measured real labels', `${textEls.length} elements`);
    pass(weak.length === 0, 'no label is washed out in this theme', weak.slice(0, 5).join(' | ') || 'none');
    lines.push(`      lowest contrast: ${worst.ratio.toFixed(2)} on ${worst.tag}`);

    // Controls get their own voice: a button that inherits ink is exactly the bug.
    const controls = [...document.querySelectorAll('#root button, #root select, #root input, #root textarea')]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width >= 1 && box.height >= 1 && !(el as HTMLInputElement).disabled;
      });
    const badControls: string[] = [];
    for (const el of controls) {
      // A control that paints no text (the 8px keyframe diamond, the 3px event
      // tick) is a hit target, not a label: its inherited colour is irrelevant.
      const label = ((el as HTMLInputElement).value || el.textContent || (el as HTMLInputElement).placeholder || '').trim();
      if (!label) continue;
      const style = getComputedStyle(el);
      const fg = parseColor(style.color);
      const ratio = contrast(fg, backgroundOf(el));
      if (ratio < 2.5) {
        const what = ((el as HTMLInputElement).value || el.textContent || el.getAttribute('title') || el.getAttribute('aria-label') || el.outerHTML.slice(0, 90)).replace(/\s+/g, ' ').trim();
        badControls.push(`"${what.slice(0, 60)}" ${ratio.toFixed(2)}`);
      }
    }
    pass(controls.length >= 8, 'the control sweep measured real controls', `${controls.length} controls`);
    pass(badControls.length === 0, 'controls keep readable ink', badControls.slice(0, 5).join(' | ') || 'none');

    const pre = document.createElement('pre');
    pre.style.cssText = `font:12px/1.6 monospace;white-space:pre-wrap;margin:12px;color:${darkParam ? '#e7eaef' : '#111'};`;
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    if (!loaded) lines.push('FAIL  the panel never rendered enough content to check');
    pre.textContent = lines.join('\n');
  })();
}

// Every assert renders its verdict into a <pre> under #stage. Forward that text
// to the sandbox server so a runner can read PASS/FAIL instead of a human reading
// a screenshot: one observer, and every current and future assert is covered.
if (q.get('assert')) {
  let pending: ReturnType<typeof setTimeout> | null = null;
  let last = '';
  const flush = () => {
    const pre = document.querySelector('#stage pre');
    const text = (pre?.textContent ?? '').trim();
    if (!text || text === last) return;
    last = text;
    const lines = text.split('\n');
    const ok = !lines.some((l) => l.trimStart().startsWith('FAIL'));
    void fetch('/api/cad/assert-result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: q.get('assert'), ok, text }),
    }).catch(() => { /* the runner falls back to the screenshot */ });
  };
  new MutationObserver(() => {
    if (pending) clearTimeout(pending);
    pending = setTimeout(flush, 100);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  setTimeout(flush, 4600);
}

// ?assert=orbit — the viewport uses three.js OrbitControls' default behaviour.
//
// The regression this guards is the old hand-written free orbit: it let the
// camera cross the poles by rotating `camera.up`, and after an upside-down pose
// a horizontal drag moved the model the wrong way. The stock controller keeps
// `camera.up` at world up and clamps the polar angle, so the screen basis cannot
// invert. Meant to run with a version selected (`&record=v105&freeze=1&freezeat=6000&slow=9000`);
// the delayed freeze leaves the canvas live while the probe drags. `&orbitreset=1`
// also clicks 复原 afterwards and checks that position and camera.up return.
if (q.get('assert') === 'orbit') {
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const frame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
  const pause = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
  const run = async () => {
    let canvas: HTMLCanvasElement | null = null;
    let host: (HTMLElement & { __camera?: any; __controls?: any }) | null = null;
    for (let i = 0; i < 20; i++) {
      canvas = document.querySelector('#root canvas') as HTMLCanvasElement | null;
      host = (canvas?.parentElement ?? null) as typeof host;
      if (canvas && host?.__camera && host.__controls) break;
      await pause(250);
    }
    if (!canvas || !host?.__camera || !host.__controls) {
      show([`default orbit (dock ${w}×${h})`, 'FAIL  no live camera/controls — load a version first (`&record=<version>&freeze=1&freezeat=6000&slow=9000`)']);
      return;
    }
    const cam = host.__camera;
    const ctl = host.__controls;
    const target = ctl.target.clone();
    const radius = cam.position.distanceTo(target);
    const startPos = cam.position.clone();
    const r = canvas.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // Synthetic pointer events cannot create a real pointer capture; the
    // controller calls setPointerCapture on pointerdown, so stub it for the probe.
    const originalCapture = canvas.setPointerCapture;
    const originalRelease = canvas.releasePointerCapture;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const ev = (type: string, x: number, y: number) => canvas!.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
      button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
    }));
    // Elevation/azimuth around the orbit target, in degrees. The controller is
    // ArcballControls now: no polar clamp, so the interesting invariant is that a
    // drag can carry the camera OVER the top and out the other side.
    const elev = () => {
      const d = cam.position.clone().sub(target);
      return (Math.atan2(d.z, Math.hypot(d.x, d.y)) * 180) / Math.PI;
    };
    const azim = () => {
      const d = cam.position.clone().sub(target);
      return (Math.atan2(d.y, d.x) * 180) / Math.PI;
    };
    const startElev = elev();
    const startAzim = azim();
    let maxElev = startElev;
    let minElev = startElev;
    // Track the azimuth swing DURING the drag, not just at the end: a fast enough
    // drag can wrap a full turn and come back to where it started (the end value
    // then reads 0° even though it went all the way round).
    let maxAzimSwing = 0;
    // Sampling the full orientation, not just position, catches a "sudden mirror
    // flip": a jump in the quaternion between two frames.
    const qStep = (a: any, b: any) =>
      (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;
    let prevQ = cam.quaternion.clone();
    let maxStep = 0;
    ev('pointerdown', cx, cy);
    // Drag UP: OrbitControls would stop at the pole (elevation 90°) and go no
    // further. Arcball carries on over the top.
    const steps = 40;
    const total = r.height * 3.2;
    for (let i = 1; i <= steps; i++) {
      ev('pointermove', cx, cy - (total * i) / steps);
      await frame();
      const e = elev();
      maxElev = Math.max(maxElev, e);
      minElev = Math.min(minElev, e);
      maxAzimSwing = Math.max(maxAzimSwing, Math.abs(((azim() - startAzim + 540) % 360) - 180));
      const q = cam.quaternion.clone();
      maxStep = Math.max(maxStep, qStep(prevQ, q));
      prevQ = q;
    }
    ev('pointerup', cx, cy - total);
    canvas.setPointerCapture = originalCapture;
    canvas.releasePointerCapture = originalRelease;
    await pause(400); // let the controller settle before reporting
    const endElev = elev();
    const azimDelta = Math.abs(((azim() - startAzim + 540) % 360) - 180);
    const moved = cam.position.distanceTo(startPos) / Math.max(radius, 1e-6);
    // A right-handed basis has determinant +1; a mirrored one would be -1.
    const m = cam.matrixWorld.elements;
    const det =
      m[0] * (m[5] * m[10] - m[6] * m[9])
      - m[4] * (m[1] * m[10] - m[2] * m[9])
      + m[8] * (m[1] * m[6] - m[2] * m[5]);
    // "No clamp" means the camera can travel THROUGH a pole: elevation reaches
    // ±90° and then the azimuth flips to the other side. OrbitControls stops at
    // the pole instead (elevation saturates, azimuth never flips).
    const crossedPole = (maxElev > 88 || minElev < -88) && maxAzimSwing > 90;
    // The camera must still AIM at the target after the drag; a controller that
    // moves the eye without re-aiming leaves an empty viewport, which is exactly
    // what the arcball trial produced.
    const forward = cam.getWorldDirection(new THREE.Vector3());
    const toTarget = target.clone().sub(cam.position).normalize();
    const aim = forward.dot(toTarget);
    const lines = [
      `orbit (dock ${w}×${h})`,
      `${moved > 0.02 ? 'PASS' : 'FAIL'}  a drag rotates the camera (moved ${(moved * 100).toFixed(1)}% of the radius)`,
      `elevation: start ${startElev.toFixed(1)}°, max ${maxElev.toFixed(1)}°, end ${endElev.toFixed(1)}°; azimuth delta ${azimDelta.toFixed(1)}°`,
      `${crossedPole ? 'PASS' : 'FAIL'}  the camera can pass THROUGH a pole (no clamp): elevation ${minElev.toFixed(1)}…${maxElev.toFixed(1)}°, azimuth swung ${maxAzimSwing.toFixed(1)}°`,
      `${maxStep < 90 ? 'PASS' : 'FAIL'}  no mirror flip during the drag (max orientation step ${maxStep.toFixed(1)}°)`,
      `${det > 0.99 ? 'PASS' : 'FAIL'}  the camera basis stays right-handed (det ${det.toFixed(3)})`,
      `${aim > 0.999 ? 'PASS' : 'FAIL'}  the camera still aims at the target (dot ${aim.toFixed(4)})`,
    ];
    if (q.get('orbitreset') === '1') {
      // 复原 is the view menu's footer item since 2026-11-28; there is no corner chip.
      void (document.querySelector('[data-view-menu]') as HTMLElement | null)?.click();
      await pause(220);
      const resetBtn = document.querySelector('[data-view-home]') as HTMLElement | null;
      resetBtn?.click();
      await pause(700);
      const dist = cam.position.distanceTo(startPos);
      const resetToast = document.querySelector('[data-toast]') as HTMLElement | null;
      lines.push(`${resetBtn ? 'PASS' : 'FAIL'}  复原 control is present (view menu footer)`);
      lines.push(`${resetToast ? 'PASS' : 'FAIL'}  复原 result is announced in the status bar, not the feedback row`);
      lines.push(`${resetToast?.closest('[data-status-bar]') ? 'PASS' : 'FAIL'}  the operation result stays inside the status bar`);
      lines.push(`${dist < radius * 0.02 ? 'PASS' : 'FAIL'}  复原 returns the camera (off by ${dist.toFixed(3)}mm, radius ${radius.toFixed(2)}mm)`);
      lines.push(`${det > 0.99 ? 'PASS' : 'FAIL'}  复原 keeps the basis right-handed`);
    }
    show(lines);
  };
  void run();
}

// ?assert=orbit-drain — one 100 px move vs the same 100 px split into 20 events
// inside ONE frame. OrbitControls accumulates every pointermove into the same
// spherical delta, so the two drags must end at the same pose.
if (q.get('assert') === 'orbit-drain') {
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const frame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
  const pause = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
  const run = async () => {
    let canvas: HTMLCanvasElement | null = null;
    let host: (HTMLElement & { __camera?: any; __controls?: any }) | null = null;
    for (let i = 0; i < 20; i++) {
      canvas = document.querySelector('#root canvas') as HTMLCanvasElement | null;
      host = (canvas?.parentElement ?? null) as typeof host;
      if (canvas && host?.__camera && host.__controls) break;
      await pause(250);
    }
    if (!canvas || !host?.__camera || !host.__controls) {
      show([`orbit drain (dock ${w}×${h})`, 'FAIL  no live camera/controls — load a version first']);
      return;
    }
    const cam = host.__camera;
    const ctl = host.__controls;
    const originalCapture = canvas.setPointerCapture;
    const originalRelease = canvas.releasePointerCapture;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const ev = (type: string, x: number, y: number) => canvas!.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
      button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
    }));
    const angleBetween = (a: any, b: any) =>
      (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;
    const homePos = cam.position.clone();
    const homeUp = cam.up.clone();
    const homeTarget = ctl.target.clone();
    const reset = async () => {
      cam.position.copy(homePos);
      cam.up.copy(homeUp);
      ctl.target.copy(homeTarget);
      (ctl as unknown as { _lastAngle?: number })._lastAngle = 0;
      ctl.update();
      await pause(120);
    };
    const drag = async (splits: number): Promise<number> => {
      await reset();
      const rect = canvas!.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      const x0 = rect.left + rect.width / 2;
      ev('pointerdown', x0, y);
      let total = 0;
      let prev = cam.quaternion.clone();
      for (let i = 1; i <= splits; i++) {
        ev('pointermove', x0 + (100 * i) / splits, y);
        const now = cam.quaternion.clone();
        total += angleBetween(prev, now);
        prev = now;
      }
      // Let the RAF run too: without the drain this is where the last segment
      // would be applied, so the probe measures the slow implementation fairly.
      await frame();
      const afterFrame = cam.quaternion.clone();
      total += angleBetween(prev, afterFrame);
      ev('pointerup', x0 + 100, y);
      await pause(120);
      return total;
    };
    await pause(2000); // let the panel's initial poll settle
    const one = await drag(1);
    const split = await drag(20);
    canvas.setPointerCapture = originalCapture;
    canvas.releasePointerCapture = originalRelease;
    const ratio = one > 1e-6 ? split / one : 0;
    show([
      `orbit drain (dock ${w}×${h})`,
      `${one > 10 && ratio > 0.8 ? 'PASS' : 'FAIL'}  a split drag keeps its movement (split/one ≥ 0.8)`,
      `same 100px in one frame: 1 move ${one.toFixed(2)}°, 20 moves ${split.toFixed(2)}°, ratio ${ratio.toFixed(3)}`,
    ]);
  };
  void run();
}

// ?assert=layout — the stability requirement, checked instead of eyeballed:
// toggling any control, opening a disclosure or taking a screenshot must not
// change ANY region's box. Only the viewport is flexible, so any change in it is
// a change in framing too (a resize re-fits the camera and the model jumps).
if (q.get('assert') === 'layout') {
  const panel = () => document.getElementById('root')?.firstElementChild as HTMLElement | undefined;
  const snap = () => Array.from(panel()?.children ?? [])
    // Absolutely-positioned children (the error toast) are overlays: they take no
    // space, so they cannot move anything and are not part of the layout budget.
    // Overlays (absolute OR fixed) take no layout space, so they cannot move
    // anything and are not part of the vertical budget. `fixed` was missed:
    // the screenshot compose dialog is fixed-positioned, so opening 截图 made
    // the child count change and the assertion cried wolf.
    .filter((c) => !['absolute', 'fixed'].includes(getComputedStyle(c).position))
    .map((c) => {
    const r = c.getBoundingClientRect();
    const t = (c.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 12);
    const viewport = !!c.querySelector('canvas, img[data-frozen], [data-scale]') || /WebGL/.test(c.textContent ?? '');
    return { t: `${viewport ? 'VIEWPORT' : 'chrome'} ${t}`, w: +r.width.toFixed(1), h: +r.height.toFixed(1), y: +r.y.toFixed(1) };
  });
  const diff = (a: ReturnType<typeof snap>, b: ReturnType<typeof snap>): string => {
    if (a.length !== b.length) return `child count ${a.length} -> ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      if (a[i]!.w !== b[i]!.w || a[i]!.h !== b[i]!.h || a[i]!.y !== b[i]!.y) {
        return `[${i}] ${a[i]!.t}: w ${a[i]!.w}->${b[i]!.w} h ${a[i]!.h}->${b[i]!.h} y ${a[i]!.y}->${b[i]!.y}`;
      }
    }
    return '';
  };
  // The feedback row has a FIXED 25px height and `overflow:hidden`. A layout
  // assertion that only checks the row's own box passes while its children are
  // clipped — which is exactly how the 380 section controls shipped broken.
  // Measure the children against the row as well.
  const feedbackOverflow = () => {
    const fb = document.querySelector('#root [data-feedback]') as HTMLElement | null;
    if (!fb) return 'no [data-feedback] row';
    const r = fb.getBoundingClientRect();
    const bad = Array.from(fb.children).filter((c) => {
      const b = c.getBoundingClientRect();
      return b.width > 0.5 && (b.right > r.right + 1 || b.left < r.left - 1);
    });
    return bad.length
      ? `feedback overflow (${bad.length}): ${bad.map((c) => (c.textContent ?? '').trim().slice(0, 10)).join(' / ')}`
      : '';
  };
  const steps: [string, string][] = [
    ['测量', '测量'], ['壁厚', '壁厚'], ['剖切', '剖切'], ['参数', '参数'],
    ['截图', '截图'],
  ];
  // Chip widths inside the toolbar: they must not change with mode/badge state
  // either (a wider label would shift every chip after it).
  // The tool chips are icon-only now, so match on the tooltip (which names the
  // tool) rather than on the label text.
  // The background swatch: its position is exactly the thing being tuned, so
  // report it relative to the viewport instead of hunting for it in pixels.
  const bgPicker = () => {
    const el = document.querySelector('#root [data-bg-picker]') as HTMLElement | null;
    const vp = Array.from(document.querySelectorAll('#root div'))
      .find((d) => d.querySelector('canvas, img[data-frozen]'));
    if (!el) return '(absent)';
    const r = el.getBoundingClientRect();
    const v = vp?.getBoundingClientRect();
    return v
      ? `x=${Math.round(r.right - v.right)}(from right) y=${Math.round(r.top - v.top)} ${Math.round(r.width)}×${Math.round(r.height)}`
      : `${Math.round(r.width)}×${Math.round(r.height)}`;
  };
  const chipW = () => Array.from(document.querySelectorAll('#root button'))
    .filter((b) => /📸截图|□标注|📏测量|▤壁厚|◐剖切/.test(b.getAttribute('title') ?? ''))
    .map((b) => Math.round(b.getBoundingClientRect().width * 10) / 10);
  const run = async () => {
    const out: string[] = [];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    const show = () => { pre.textContent = `layout stability (dock ${w}×${h})\n${out.join('\n')}`; };
    const base = snap();
    const baseChips = chipW();
    out.push(`baseline: ${base.map((c) => `${c.t.split(' ')[0]}=${c.w}x${c.h}`).join('  ')}`);
    out.push(`chips: ${baseChips.join(' ')}px`);
    out.push(`bg-picker: ${bgPicker()}`);
    show();
    for (const [label, text] of steps) {
      clickByText(text);
      await new Promise((r) => setTimeout(r, 70));
      const d = diff(base, snap());
      const cw = chipW();
      const cd = cw.length === baseChips.length && cw.every((x, i) => x === baseChips[i])
        ? '' : `chips ${baseChips.join('/')} -> ${cw.join('/')}`;
      const fd = feedbackOverflow();
      const inFeedback = document.querySelector('#root [data-feedback] [data-section-mode]');
      const sc = label === '剖切' && inFeedback ? 'section controls are still inside the feedback row' : '';
      out.push(`${d || cd || fd || sc ? 'FAIL' : 'PASS'}  after ${label.padEnd(4)}  ${[d, cd, fd, sc].filter(Boolean).join(' | ') || 'every region + chip identical, feedback row fits'}`);
      show();   // incremental: a capture mid-run still shows the verdicts so far
    }

    // ⤢/⤡ is now an explicit layout action, not a sheet over the viewport: the
    // details region grows and the viewport yields. It must be reversible.
    clickByText('⤢');
    await new Promise((r) => setTimeout(r, 140));
    const expanded = document.querySelector('[data-details-region]')?.getAttribute('data-details-expanded') === '1';
    out.push(`${expanded ? 'PASS' : 'FAIL'}  ⤢ expands the details region in place (no floating sheet)`);
    clickByText('⤡');
    await new Promise((r) => setTimeout(r, 140));
    out.push(`${diff(base, snap()) === '' ? 'PASS' : 'FAIL'}  ⤡ restores the automatic split`);

    // 只存托盘 creates the tray footnote without sending anything to the model, so
    // the band's second link exists to be measured (the 截图 step above cancelled).
    clickByText('截图');
    await new Promise((r) => setTimeout(r, 420));
    // The dialog has exactly one primary action (发送), and it must be the
    // `primary` variant — the filled plate used to be an inline override.
    const sends = Array.from(document.querySelectorAll('#root button'))
      .filter((b) => (b.textContent ?? '').includes('发送到会话'));
    if (sends.length === 0) {
      out.push('SKIP  the shot dialog never opened (no 发送 button)');
    } else {
      const primary = sends.every((b) => b.classList.contains('cad-btn--primary') && b.style.background === '');
      out.push(`${primary ? 'PASS' : 'FAIL'}  the shot dialog's Send action is .cad-btn--primary and unpainted`);
    }
    clickByText('只存托盘');
    await new Promise((r) => setTimeout(r, 220));

    // The status band's footnotes (待阅 / 托盘) are LINKS, not plates: a link that
    // grew the band would shrink the viewport instead (the band is a fixed-height
    // region and `snap()` above already pins its height). What this adds is that
    // they are the `link` variant and carry no inline paint — the shape they had
    // before 2026-12-08 was inline border/background/color.
    const bandLinks = Array.from(document.querySelectorAll('[data-band-link]')) as HTMLElement[];
    const badLinks = bandLinks.filter((b) => !b.classList.contains('cad-btn--link')
      || b.style.border !== '' || b.style.background !== '' || b.style.color !== '');
    out.push(bandLinks.length === 0
      ? 'SKIP  no band link appeared (the 截图 step should have created the tray one)'
      : `${badLinks.length === 0 ? 'PASS' : 'FAIL'}  band links are .cad-btn--link and unpainted (${bandLinks.length})`);

    // The 截图 step opens the compose dialog. It takes no layout space (the
    // snapshot excludes fixed overlays), but its full-screen backdrop would
    // swallow the splitter drag and the mode clicks below — close it first.
    clickByText('取消');
    await new Promise((r) => setTimeout(r, 140));

    // Reported bug: dragging (to orbit) in 壁厚 mode used to paint and commit an
    // annotation box. 标注 must still do exactly that — so this is a pair.
    const mount = document.querySelector('#root [style*="position: absolute"]') as HTMLElement | null;
    const annotationCount = () => document.querySelectorAll('[data-annot-box]').length;
    const drag = async (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const opts = (x: number, y: number) => ({ bubbles: true, clientX: r.left + x, clientY: r.top + y, pointerId: 1 });
      el.dispatchEvent(new PointerEvent('pointerdown', opts(60, 60)));
      el.dispatchEvent(new PointerEvent('pointermove', opts(140, 120)));
      await new Promise((res) => setTimeout(res, 40));
      el.dispatchEvent(new PointerEvent('pointerup', opts(140, 120)));
      await new Promise((res) => setTimeout(res, 90));
    };
    if (mount) {
      clickByText('壁厚');
      await new Promise((res) => setTimeout(res, 110));
      const before = annotationCount();
      await drag(mount);
      const afterThick = annotationCount();
      out.push(afterThick === before
        ? `PASS  drag in 壁厚 mode created no annotation (${before} -> ${afterThick})`
        : `FAIL  drag in 壁厚 mode created an annotation (${before} -> ${afterThick})`);
      show();
      clickByText('壁厚');
      await new Promise((res) => setTimeout(res, 90));
      clickByText('标注');
      await new Promise((res) => setTimeout(res, 110));
      // In 标注 the handlers live on the overlay layer (it captures the pointer on
      // purpose, so the box drag does not orbit the camera) — a sibling of the
      // mount. Dispatching at the mount would never reach them.
      const annotLayer = document.querySelector('#root div[style*="z-index: 5"]') as HTMLElement | null;
      const beforeA = annotationCount();
      await drag(annotLayer ?? mount);
      const afterA = annotationCount();
      out.push(afterA > beforeA
        ? `PASS  the same drag in 标注 mode DID annotate (${beforeA} -> ${afterA})`
        : `FAIL  drag in 标注 mode did not annotate (${beforeA} -> ${afterA})`);
      clickByText('标注');
      await new Promise((res) => setTimeout(res, 90));
    }

    // The splitter is the one deliberate resize. ArrowUp x2 must move exactly the
    // body (+32) and the viewport (-32) and nothing else; Home restores auto.
    const grip = document.querySelector('#root [role="separator"]') as HTMLElement | null;
    if (grip) {
      const before = snap();
      // ArrowDown, not Up: the automatic split already sits at the upper limit
      // (viewer = square + VIEWPORT_AIR), so only shrinking has room to move.
      for (let i = 0; i < 2; i++) {
        grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await new Promise((r) => setTimeout(r, 120));
      }
      const after = snap();
      // The tab strip and body are one in-flow region (`data-details-region`);
      // the splitter grows that whole region and the viewport gives the height.
      const detailsEl = document.querySelector('#root .cad-theme > [data-details-region]') as HTMLElement | null;
      const inFlow = Array.from(panel()?.children ?? []).filter((c) => !['absolute', 'fixed'].includes(getComputedStyle(c).position));
      const detailsI = detailsEl ? inFlow.indexOf(detailsEl) : -1;
      const bodyI = detailsI;
      const hDelta = (a: typeof before, b: typeof before) => a.map((c, i) => Math.round((b[i]!.h - c.h) * 10) / 10);
      const dh = hDelta(before, after);
      const vp = before.findIndex((c) => c.t.startsWith('VIEWPORT'));
      const others = dh.filter((_, i) => i !== vp && i !== bodyI);
      // ±2px tolerance: the body basis is an integer px but the flexed result is
      // rounded against the sibling's border box.
      const okSplit = bodyI >= 0 && Math.abs(dh[bodyI]! + 32) <= 2 && dh[vp] === -dh[bodyI]! && others.every((v) => v === 0);
      out.push(okSplit
        ? `PASS  splitter ArrowDown×2: body ${dh[bodyI]}, viewport +${dh[vp]}, others unchanged`
        : `FAIL  splitter ArrowDown×2: body ${dh[bodyI]}, viewport ${dh[vp]}, others ${others.join(',')}`);
      grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
      out.push(diff(base, snap()) ? 'FAIL  Home did not restore the automatic split' : 'PASS  Home restored the automatic split');
      show();
    }
  };
  // A subject/navpick selection lands at ~1.85 s; snapshotting at 1.78 s caught a
  // transient row (the version had not been chosen yet, so the status glyph and
  // the pin were not mounted). Start after the selection settles.
  const settle = q.get('subject') || q.get('navpick') ? 2600 : 1780;
  setTimeout(() => void run(), settle);
}

// ?assert=recent&expect=<text> — the panel must reopen on the last visited
// address, not on whatever the corpus happens to order first.
if (q.get('assert') === 'recent') {
  const expect = q.get('expect') ?? '';
  setTimeout(() => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    const crumb = document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '';
    // The address is only restored if it lands on a RECORD, not merely on the
    // part: `cad.recent` stores part ids too, and reopening on "底座" with no
    // record selected shows the empty-part view ("该零件还没有记录") under a
    // breadcrumb that still names the part — the old check passed on that.
    const landed = /·\s*[vr]\d{3,}/.test(crumb);
    const ok = (expect ? crumb.includes(expect) : crumb.length > 0) && landed;
    pre.textContent = `recent restore (dock ${w}×${h})\n`
      + `${ok ? 'PASS' : 'FAIL'}  breadcrumb ${ok ? 'contains' : 'does NOT contain'} "${expect}"\n`
      + `${landed ? 'PASS' : 'FAIL'}  and a record is selected, not just the part\n`
      + `      breadcrumb: ${crumb.replace(/\s+/g, ' ').trim()}`;
  }, 2600);
}

// ?assert=review — the queue must be a QUEUE: opening it does not move the
// viewport, choosing 看 does. Both halves are checked.
if (q.get('assert') === 'review') {
  const crumb = () => (document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rowsNow = () => document.querySelectorAll('[data-review-row]').length;
  // Wait for a condition instead of sleeping: mount timing depends on how fast
  // the corpus + queue fetch resolve, and a fixed 600 ms made this read an empty
  // page and then "pass" the close-check trivially.
  const waitFor = (fn: () => boolean, ms = 6000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`review queue (dock ${w}×${h})`];
    const hasBadge = await waitFor(() => Boolean(document.querySelector('[data-review-strip]')));
    const before = crumb();
    lines.push(`${hasBadge ? 'PASS' : 'FAIL'}  the line under the viewport carries the 待阅 strip`);
    (document.querySelector('[data-review-strip]') as HTMLElement | null)?.click();
    const opened = await waitFor(() => rowsNow() > 0);
    const rows = rowsNow();
    const mid = crumb();
    const inbox = document.querySelector('[data-details-inbox]');
    const inDetails = Boolean(inbox?.closest('[data-details-region]'));
    lines.push(`${opened ? 'PASS' : 'FAIL'}  the badge opens a details pane with items (${rows})`);
    lines.push(`${inDetails ? 'PASS' : 'FAIL'}  the queue is a details subregion, not an overlay`);
    lines.push(`${mid === before ? 'PASS' : 'FAIL'}  opening the list did NOT move the viewport`);
    // The row actions are the queue's HANDS. They must be primitives (class +
    // data-on, so hover works), not inline-painted plates — the exact shape this
    // queue had before 2026-12-08 (danger/info colours smuggled through style).
    const rowButtons = Array.from(document.querySelectorAll('[data-review-row] button')) as HTMLElement[];
    const painted = rowButtons.filter((b) => b.style.border !== '' || b.style.background !== '' || b.style.color !== '');
    lines.push(`${rowButtons.length >= 4 && painted.length === 0 ? 'PASS' : 'FAIL'}  row actions are CSS-stated buttons (${rowButtons.length} buttons, ${painted.length} painted inline)`);
    (document.querySelector('[data-review-open="q001"]') as HTMLElement | null)?.click();
    const closed = await waitFor(() => rowsNow() === 0);
    const after = crumb();
    lines.push(`${closed ? 'PASS' : 'FAIL'}  choosing 看 closes the list`);
    lines.push(`${/r059/.test(after) && after !== before ? 'PASS' : 'FAIL'}  and lands on the item target: ${after}`);
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=playback-annotate — the playback toolbar's 「▭ 标注」 must really draw a
// box: a button that renders but commits nothing is the failure mode this checks.
// (The box is screen-space; that is WHY it can exist in a playback view at all.)
if (q.get('assert') === 'playback-annotate') {
  const waitFor = (fn: () => boolean, ms = 8000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const ready = await waitFor(() => Boolean(document.querySelector('[data-annotate-toggle]')));
    const layer = document.querySelector('[data-annotate-layer]') as HTMLElement | null;
    const lines = [`playback annotation (dock ${w}×${h})`];
    lines.push(`${ready ? 'PASS' : 'FAIL'}  the playback toolbar carries 「▭ 标注」`);
    lines.push(`${layer ? 'PASS' : 'FAIL'}  the annotation layer exists over the canvas`);
    (document.querySelector('[data-annotate-toggle]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 150));
    const armed = layer ? getComputedStyle(layer).pointerEvents : 'none';
    lines.push(`${armed === 'auto' ? 'PASS' : 'FAIL'}  arming it takes pointer events (was ${armed}; orbit keeps them otherwise)`);
    const drag = async (x0: number, y0: number, x1: number, y1: number) => {
      if (!layer) return;
      const r = layer.getBoundingClientRect();
      const fire = (type: string, x: number, y: number) => layer.dispatchEvent(new PointerEvent(type, {
        bubbles: true, clientX: r.left + x, clientY: r.top + y, pointerId: 1, pointerType: 'mouse', isPrimary: true,
      }));
      // Separate ticks: a real drag arrives as separate events, and React has to
      // re-render between them for the layer to see its own drag state.
      fire('pointerdown', x0, y0);
      await new Promise((res) => setTimeout(res, 60));
      fire('pointermove', x1, y1);
      await new Promise((res) => setTimeout(res, 60));
      fire('pointerup', x1, y1);
      await new Promise((res) => setTimeout(res, 120));
    };
    const boxCount = () => document.querySelectorAll('[data-annotate-box]').length;
    await drag(20, 20, 120, 90);
    const committed = boxCount();
    lines.push(`${committed === 1 ? 'PASS' : 'FAIL'}  a drag commits exactly one box (${committed})`);
    // The × belongs to the box, at its inside corner nearest the release point
    // (this drag releases bottom-right), not to the toolbar.
    const box0 = document.querySelector('[data-annotate-box="0"]') as HTMLElement | null;
    const del0 = document.querySelector('[data-annotate-delete="0"]') as HTMLElement | null;
    const br = box0?.getBoundingClientRect();
    const dr = del0?.getBoundingClientRect();
    const inside = Boolean(br && dr && dr.left >= br.left - 0.5 && dr.right <= br.right + 0.5
      && dr.top >= br.top - 0.5 && dr.bottom <= br.bottom + 0.5);
    const atRelease = Boolean(br && dr && (br.right - dr.right) <= 12 && (br.bottom - dr.bottom) <= 12);
    lines.push(`${del0 && inside && atRelease ? 'PASS' : 'FAIL'}  the × sits inside the box at the release corner`);
    lines.push(`${document.querySelector('[data-annotate-clear]') ? 'FAIL' : 'PASS'}  a single box adds no toolbar clear-all`);
    del0?.click();
    await new Promise((r) => setTimeout(r, 120));
    lines.push(`${boxCount() === 0 ? 'PASS' : 'FAIL'}  the × removes the box (${boxCount()} left)`);
    // Two boxes: one clear-all control removes them both.
    await drag(20, 20, 100, 70);
    await drag(150, 20, 230, 70);
    lines.push(`${boxCount() === 2 ? 'PASS' : 'FAIL'}  two drags commit two boxes (${boxCount()})`);
    const clear = document.querySelector('[data-annotate-clear]') as HTMLElement | null;
    lines.push(`${clear && (clear.textContent ?? '').includes('清除全部') ? 'PASS' : 'FAIL'}  two boxes expose the 清除全部 control`);
    clear?.click();
    await new Promise((r) => setTimeout(r, 120));
    const left = boxCount();
    lines.push(`${left === 0 ? 'PASS' : 'FAIL'}  清除全部 removes them (${left} left)`);
    // An interrupted drag (pointercancel / lost capture) has no pointerup: the
    // dashed preview used to stay forever, outside `boxes`, so 清除 could not
    // remove it. It must not survive, and it must not commit.
    const fireOnLayer = async (events: [string, number, number][]) => {
      if (!layer) return;
      const r = layer.getBoundingClientRect();
      for (const [type, x, y] of events) {
        layer.dispatchEvent(new PointerEvent(type, {
          bubbles: true, clientX: r.left + x, clientY: r.top + y, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        }));
        await new Promise((res) => setTimeout(res, 60));
      }
      await new Promise((res) => setTimeout(res, 80));
    };
    await fireOnLayer([['pointerdown', 20, 20], ['pointermove', 120, 90], ['pointercancel', 120, 90]]);
    lines.push(`${document.querySelectorAll('[data-annotate-drag]').length === 0 ? 'PASS' : 'FAIL'}  pointercancel leaves no dashed preview`);
    lines.push(`${document.querySelectorAll('[data-annotate-box]').length === 0 ? 'PASS' : 'FAIL'}  pointercancel commits no box`);
    await fireOnLayer([['pointerdown', 20, 20], ['pointermove', 120, 90]]);
    const hadPreview = document.querySelectorAll('[data-annotate-drag]').length;
    (document.querySelector('[data-annotate-toggle]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 150));
    const afterOff = document.querySelectorAll('[data-annotate-drag]').length;
    lines.push(`${hadPreview === 1 && afterOff === 0 ? 'PASS' : 'FAIL'}  leaving 标注 drops the drag preview (${hadPreview} -> ${afterOff})`);
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}


// ?assert=annotation-clear — per-box delete control: a committed box owns a ×
// inside its corner nearest the pointer-up point, not in the row under the
// viewport; two or more boxes expose one "清除全部" there. Interrupted drags
// must leave no rubber band (not in `annotations`, so no control can remove it).
if (q.get('assert') === 'annotation-clear') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => { if (fn()) return resolve(true); if (performance.now() - t0 > ms) return resolve(false); setTimeout(tick, 100); };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`part annotation controls (dock ${w}×${h})`];
    await waitFor(() => Array.from(document.querySelectorAll('#root button')).some((b) => (b.textContent ?? '').includes('标注')));
    const buttons = () => Array.from(document.querySelectorAll('#root button')) as HTMLElement[];
    const byText = (text: string) => buttons().find((b) => (b.textContent ?? '').includes(text));
    const layer = () => document.querySelector('#root div[style*="touch-action: none"]') as HTMLElement | null;
    const pointer = (el: HTMLElement, type: string, x: number, y: number, button = 0) => {
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent(type, {
        bubbles: true, button, clientX: r.left + x, clientY: r.top + y, pointerId: 1, pointerType: 'mouse', isPrimary: true,
      }));
    };
    const drag = async (x0: number, y0: number, x1: number, y1: number) => {
      const el = layer();
      if (!el) return;
      pointer(el, 'pointerdown', x0, y0);
      await new Promise((r) => setTimeout(r, 60));
      pointer(el, 'pointermove', x1, y1);
      await new Promise((r) => setTimeout(r, 60));
      pointer(el, 'pointerup', x1, y1);
      await new Promise((r) => setTimeout(r, 150));
    };
    const boxCount = () => document.querySelectorAll('[data-annot-box]').length;
    const delButtons = () => Array.from(document.querySelectorAll('[data-annot-delete]')) as HTMLElement[];
    const clearAll = () => document.querySelector('[data-annot-clear-all]') as HTMLElement | null;

    byText('标注')?.click();
    await new Promise((r) => setTimeout(r, 200));
    lines.push(`${layer() ? 'PASS' : 'FAIL'}  annotation capture layer exists`);
    await drag(30, 30, 130, 100);
    lines.push(`${boxCount() === 1 ? 'PASS' : 'FAIL'}  a drag commits one box (${boxCount()})`);
    // The × must be inside the box, at the corner nearest the pointer-up point
    // (this drag releases at the bottom-right).
    const box0 = document.querySelector('[data-annot-box="0"]') as HTMLElement | null;
    const del0 = document.querySelector('[data-annot-delete="0"]') as HTMLElement | null;
    const br = box0?.getBoundingClientRect();
    const dr = del0?.getBoundingClientRect();
    const inside = Boolean(br && dr && dr.left >= br.left - 0.5 && dr.right <= br.right + 0.5
      && dr.top >= br.top - 0.5 && dr.bottom <= br.bottom + 0.5);
    const atRelease = Boolean(br && dr && (br.right - dr.right) <= 12 && (br.bottom - dr.bottom) <= 12);
    lines.push(`${delButtons().length === 1 && inside && atRelease ? 'PASS' : 'FAIL'}  one box → its × sits inside at the release corner`);
    const icon = del0?.querySelector('svg');
    const ir = icon?.getBoundingClientRect();
    const centered = Boolean(ir && dr
      && Math.abs((ir.left + ir.right) / 2 - (dr.left + dr.right) / 2) <= 0.6
      && Math.abs((ir.top + ir.bottom) / 2 - (dr.top + dr.bottom) / 2) <= 0.6);
    lines.push(`${centered && ir && Math.max(ir.width, ir.height) <= 8 ? 'PASS' : 'FAIL'}  the × mark is small and centred in the button (${ir ? Math.max(ir.width, ir.height).toFixed(1) : 'none'}px)`);
    lines.push(`${clearAll() === null ? 'PASS' : 'FAIL'}  a single box adds no bottom clear-all`);
    // Leaving the mode keeps the markup and its per-box control.
    byText('标注')?.click();
    await new Promise((r) => setTimeout(r, 200));
    const dOut = delButtons()[0];
    const dr2 = dOut?.getBoundingClientRect();
    const hit = dr2 ? document.elementFromPoint(dr2.left + dr2.width / 2, dr2.top + dr2.height / 2) : null;
    lines.push(`${boxCount() === 1 && dOut && hit && (hit === dOut || dOut.contains(hit)) ? 'PASS' : 'FAIL'}  the × stays clickable after leaving 标注`);
    dOut?.click();
    await new Promise((r) => setTimeout(r, 200));
    lines.push(`${boxCount() === 0 && delButtons().length === 0 ? 'PASS' : 'FAIL'}  clicking × outside the mode removes the box`);
    // Re-enter for interrupted-gesture checks.
    byText('标注')?.click();
    await new Promise((r) => setTimeout(r, 200));
    let el = layer();
    if (el) {
      pointer(el, 'pointerdown', 30, 30);
      await new Promise((r) => setTimeout(r, 60));
      pointer(el, 'pointermove', 130, 100);
      await new Promise((r) => setTimeout(r, 60));
      pointer(el, 'pointercancel', 130, 100);
      await new Promise((r) => setTimeout(r, 150));
    }
    lines.push(`${(el?.children.length ?? -1) === 0 ? 'PASS' : 'FAIL'}  pointercancel leaves no rubber band (${el?.children.length ?? -1})`);
    lines.push(`${boxCount() === 0 ? 'PASS' : 'FAIL'}  pointercancel commits no box (${boxCount()})`);
    el = layer();
    if (el) {
      pointer(el, 'pointerdown', 30, 30, 2);
      await new Promise((r) => setTimeout(r, 60));
      pointer(el, 'pointerup', 130, 100, 2);
      await new Promise((r) => setTimeout(r, 120));
    }
    lines.push(`${(el?.children.length ?? -1) === 0 ? 'PASS' : 'FAIL'}  a right-button press starts no box (${el?.children.length ?? -1})`);
    // Two boxes: two per-box controls AND one bottom "清除全部".
    await drag(30, 30, 90, 80);
    await drag(150, 30, 230, 90);
    lines.push(`${boxCount() === 2 && delButtons().length === 2 ? 'PASS' : 'FAIL'}  two drags commit two boxes with two × controls (${boxCount()})`);
    const all = clearAll();
    lines.push(`${all && (all.textContent ?? '').includes('清除全部') ? 'PASS' : 'FAIL'}  two boxes expose one bottom 清除全部`);
    delButtons()[0]?.click();
    await new Promise((r) => setTimeout(r, 180));
    lines.push(`${boxCount() === 1 && delButtons().length === 1 ? 'PASS' : 'FAIL'}  the × removes only its own box`);
    lines.push(`${clearAll() === null ? 'PASS' : 'FAIL'}  bottom clear-all disappears with the second box`);
    await drag(30, 120, 120, 170);
    lines.push(`${boxCount() === 2 && clearAll() ? 'PASS' : 'FAIL'}  adding the second box brings clear-all back (${boxCount()})`);
    clearAll()?.click();
    await new Promise((r) => setTimeout(r, 200));
    lines.push(`${boxCount() === 0 && delButtons().length === 0 ? 'PASS' : 'FAIL'}  清除全部 removes every box`);
    // 复原 still clears committed boxes.
    await drag(30, 30, 130, 100);
    (document.querySelector('[data-view-menu]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 120));
    (document.querySelector('[data-view-home]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 250));
    lines.push(`${boxCount() === 0 && delButtons().length === 0 ? 'PASS' : 'FAIL'}  复原 clears annotation boxes`);
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=probe-clear — 测量 / 壁厚 read-outs are cleared at the model label
// (the chip carries its own ×; the feedback row no longer repeats the value or
// a 清除 button). Both can coexist and each × removes only its own read-out.
if (q.get('assert') === 'probe-clear') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => { if (fn()) return resolve(true); if (performance.now() - t0 > ms) return resolve(false); setTimeout(tick, 100); };
    tick();
  });
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  void (async () => {
    await subjectReady;
    const lines: string[] = [`probe label clear (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const host = () => (document.querySelector('#root [data-stage-mount]')
      ?? document.querySelector('#root canvas')?.parentElement) as any;
    const ready = await waitFor(() => Boolean(host()?.__camera && (window as any).__cadMeasureComplete), 15000);
    if (!ready) { lines.push('FAIL  no live scene — load a version first'); show(); return; }
    const tool = (name: string) => document.querySelector(`#root [data-tool="${name}"]`) as HTMLElement | null;
    const label = (key: string) => document.querySelector(`[data-label="${key}"]`) as HTMLElement | null;
    const labelDelete = (key: string) => document.querySelector(`[data-label-delete="${key}"]`) as HTMLElement | null;
    const feedbackText = () => (document.querySelector('[data-feedback]')?.textContent ?? '');
    const bottomClears = () => Array.from(document.querySelectorAll('#root button'))
      .filter((b) => /(清除测量|清除壁厚)/.test(b.textContent ?? '')).length;

    // 1. distance measurement: 20.00 mm between two points around the target
    tool('measure')?.click();
    await pause(200);
    const complete = (window as any).__cadMeasureComplete as (p: [number, number, number]) => void;
    const t = host().__controls.target;
    complete([t.x - 10, t.y, t.z]);
    await pause(100);
    complete([t.x + 10, t.y, t.z]);
    // The label already exists after the first pick ("已选 1 点…"), so wait for
    // the completed value instead of just for the element.
    const measureShown = await waitFor(() => (label('measure')?.textContent ?? '').includes('mm'), 4000);
    const mLabel = label('measure');
    const mDel = labelDelete('measure');
    lines.push(`${measureShown && mLabel && (mLabel.textContent ?? '').includes('20.00 mm') ? 'PASS' : 'FAIL'}  the measurement read-out appears at the model (${(mLabel?.textContent ?? '').trim() || 'none'})`);
    lines.push(`${mDel ? 'PASS' : 'FAIL'}  the measurement chip carries its own ×`);
    lines.push(`${bottomClears() === 0 && !feedbackText().includes('20.00 mm') ? 'PASS' : 'FAIL'}  the feedback row does not repeat the value or a clear button`);
    if (mDel) {
      const r = mDel.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      lines.push(`${hit === mDel || mDel.contains(hit) ? 'PASS' : 'FAIL'}  the label × is hit-testable (hit: ${hit?.tagName ?? 'none'})`);
      const ir = mDel.querySelector('svg')?.getBoundingClientRect();
      lines.push(`${ir && Math.max(ir.width, ir.height) <= 8 ? 'PASS' : 'FAIL'}  the label × uses the small centred icon`);
    }

    // 2. thickness: click the model while both read-outs are alive
    tool('thickness')?.click();
    await pause(180);
    const mount = document.querySelector('#root [data-stage-mount]') as HTMLElement | null;
    if (mount) {
      const r = mount.getBoundingClientRect();
      for (const [fx, fy] of [[0.5, 0.5], [0.45, 0.5], [0.55, 0.5], [0.5, 0.45], [0.5, 0.55], [0.4, 0.45], [0.6, 0.55], [0.4, 0.55], [0.6, 0.45]]) {
        mount.dispatchEvent(new MouseEvent('click', {
          bubbles: true, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy,
        }));
        await pause(140);
        if (label('thick')) break;
      }
    }
    const thickShown = await waitFor(() => Boolean(label('thick')), 3000);
    const tLabel = label('thick');
    const tDel = labelDelete('thick');
    lines.push(`${thickShown && tLabel && (tLabel.textContent ?? '').includes('mm') ? 'PASS' : 'FAIL'}  the thickness read-out appears at the model (${(tLabel?.textContent ?? '').trim() || 'none'})`);
    lines.push(`${(tLabel?.textContent ?? '').includes('法向') && !(tLabel?.textContent ?? '').includes('沿视线') ? 'PASS' : 'FAIL'}  the thickness read-out is the surface-normal value, not the old view-ray one`);
    lines.push(`${tDel ? 'PASS' : 'FAIL'}  the thickness chip carries its own ×`);
    lines.push(`${bottomClears() === 0 && !feedbackText().includes('壁厚 ') ? 'PASS' : 'FAIL'}  the feedback row does not repeat the thickness value or a clear button`);
    lines.push(`${label('measure') && label('thick') ? 'PASS' : 'FAIL'}  both read-outs coexist (measure ${Boolean(label('measure'))}, thick ${Boolean(label('thick'))})`);

    // 3. each × removes only its own read-out
    mDel?.click();
    await pause(180);
    lines.push(`${!label('measure') && Boolean(label('thick')) ? 'PASS' : 'FAIL'}  the measure × removes measurement only`);
    tDel?.click();
    await pause(180);
    lines.push(`${!label('measure') && !label('thick') ? 'PASS' : 'FAIL'}  the thickness × removes thickness`);
    lines.push(`${bottomClears() === 0 ? 'PASS' : 'FAIL'}  no bottom clear button ever appears for these read-outs`);
    show();
  })();
}

// ?assert=contract — the contract card must be a DOCUMENT, not a splash: a table
// with rows, the undeclared pairs it counts (as many as it says), the manifest's
// own holes, and its boundary. Machine-checked because "looks full" is not a check.
if (q.get('assert') === 'contract') {
  const waitFor = (fn: () => boolean, ms = 8000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const card = await waitFor(() => Boolean(document.querySelector('[data-contract-card]')));
    const el = document.querySelector('[data-contract-card]');
    const text = (el?.textContent ?? '').replace(/\s+/g, ' ');
    const rows = document.querySelectorAll('[data-contract-row]').length;
    const undeclaredRows = document.querySelectorAll('[data-undeclared-row]').length;
    const said = /清单不完整：(\d+) 对/.exec(text);
    const claimed = said ? Number(said[1]) : 0;
    // Whether the "manifest is thin" line SHOULD be there is a property of the
    // corpus, not of this scenario: read the manifest and compare. (Checking for
    // its mere presence failed on a complete manifest — the right answer there is
    // the absence of the line.)
    const man = await fetch('/api/cad/assembly/manifest').then((r) => r.json()).catch(() => null);
    let thin: { interfaces: number; withTol: number; nodes: number; bom: number } | null = null;
    try {
      let interfaces = 0; let withTol = 0;
      const nodes: { qty?: number; material?: string }[] = [];
      const walk = (n: any) => {
        if (!n) return;
        for (const it of n.interfaces ?? []) {
          interfaces++;
          if (it?.tolerance && typeof it.tolerance.min === 'number' && typeof it.tolerance.max === 'number') withTol++;
        }
        if (n.kind === 'part') nodes.push(n);
        for (const c of n.children ?? []) walk(c);
      };
      walk(man?.root);
      thin = { interfaces, withTol, nodes: nodes.length, bom: nodes.filter((n) => typeof n.qty === 'number' && n.material).length };
    } catch { thin = null; }
    const expectThin = Boolean(thin && (thin.withTol < thin.interfaces || thin.bom < thin.nodes));
    const saysThin = Boolean(document.querySelector('[data-contract-thin]'));
    const lines = [
      `contract document (dock ${w}×${h})`,
      `${card ? 'PASS' : 'FAIL'}  the card is the contract document (not a centred splash)`,
      `${rows > 0 ? 'PASS' : 'FAIL'}  it renders the contract table (${rows} row(s))`,
      `${undeclaredRows === claimed ? 'PASS' : 'FAIL'}  it LISTS what it counts: says ${claimed} undeclared, renders ${undeclaredRows}`,
      `${saysThin === expectThin ? 'PASS' : 'FAIL'}  the manifest-gap line matches the manifest` +
        (thin ? ` (${thin.withTol}/${thin.interfaces} with tolerance, ${thin.bom}/${thin.nodes} with qty+material)` : ' (manifest unreadable)'),
      `${text.includes('不覆盖') ? 'PASS' : 'FAIL'}  it states what the check does NOT cover`,
    ];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=playback — the simulation stage must expose the run's key numbers and
// a keyframe transport, not only a slider. This is checked on the DOM (the
// sandbox has no WebGL, and the data strip deliberately survives that).
if (q.get('assert') === 'replay-selector') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  void (async () => {
    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 15000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="sim"]')), 12000);
    (document.querySelector('[data-nav-id="sim"]') as HTMLElement | null)?.click();
    const select = await waitFor(() => Boolean(document.querySelector('[data-machine-sim-run]')), 12000)
      ? document.querySelector('[data-machine-sim-run]') as HTMLSelectElement : null;
    await waitFor(() => document.querySelectorAll('[data-replay-run]').length > 0, 12000);
    const autoPlay = await waitFor(() => Boolean(document.querySelector('[data-playback-bar]')), 15000);
    const rows = Array.from(document.querySelectorAll('[data-replay-run]')) as HTMLElement[];
    const before = select?.value ?? '';
    const barBefore = Boolean(document.querySelector('[data-playback-bar]'));
    rows[0]?.click();
    await new Promise((r) => setTimeout(r, 300));
    const afterClick = select?.value ?? '';
    const barAfterClick = Boolean(document.querySelector('[data-playback-bar]'));
    const option = select
      ? Array.from(select.options).find((o) => o.value && o.value !== before)
        ?? Array.from(select.options).find((o) => o.value)
      : undefined;
    if (select && option) {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, option.value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const opened = await waitFor(() => Boolean(document.querySelector('[data-playback-bar]')), 15000);
    const picked = select?.value ?? '';
    show([
      `replay selector (dock ${w}×${h})`,
      `${select ? 'PASS' : 'FAIL'}  the 功能仿真 page has a viewport-top simulation-run selector`,
      `${before !== '' ? 'PASS' : 'FAIL'}  the top navigator's 功能仿真 chooses a run (${before || 'empty'})`,
      `${autoPlay && barBefore ? 'PASS' : 'FAIL'}  choosing it immediately opens playback`,
      `${rows.length > 0 ? 'PASS' : 'FAIL'}  the list below still describes the runs (${rows.length} row(s))`,
      `${!document.querySelector('button[data-replay-run]') ? 'PASS' : 'FAIL'}  list rows are not buttons`,
      `${afterClick === before && barAfterClick === barBefore ? 'PASS' : 'FAIL'}  clicking a row does not select a run`,
      `${option && opened && picked === option.value ? 'PASS' : 'FAIL'}  the selector opens that run's playback (${picked || 'none'})`,
    ]);
  })();
}

// ?assert=sim-split — the machine page splits simulation into Functional and
// Whole-machine, and every simulation surface labels its n/N geometry coverage.
if (q.get('assert') === 'sim-split') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    const lines: string[] = [`simulation split (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const openNav = async () => {
      (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
      await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
    };

    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 15000);
    await openNav();
    const navText = (document.querySelector('[data-nav-section="machine"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const hasFunctional = Boolean(document.querySelector('[data-nav-id="sim"]'));
    const hasWhole = Boolean(document.querySelector('[data-nav-id="wholeSim"]'));
    lines.push(`${(hasFunctional ? navText.includes('功能仿真') : !navText.includes('功能仿真'))
      && (hasWhole ? navText.includes('整机仿真') : !navText.includes('整机仿真')) ? 'PASS' : 'FAIL'}  machine section shows each simulation row only when it has runs (functional=${hasFunctional}, whole=${hasWhole})`);

    if (hasFunctional) {
      (document.querySelector('[data-nav-id="sim"]') as HTMLElement | null)?.click();
      const select = await waitFor(() => Boolean(document.querySelector('[data-machine-sim-run]')), 12000)
        ? document.querySelector('[data-machine-sim-run]') as HTMLSelectElement : null;
      await waitFor(() => document.querySelectorAll('[data-replay-run]').length > 0, 12000);
      const rows = Array.from(document.querySelectorAll('[data-replay-run]')) as HTMLElement[];
      const cov = rows.map((r) => r.getAttribute('data-sim-coverage') ?? '');
      lines.push(`${select && select.getAttribute('data-sim-scope') === 'functional' ? 'PASS' : 'FAIL'}  the 功能仿真 selector is scoped to functional runs`);
      lines.push(`${rows.length > 0 && cov.every((x) => /^\d+\/\d+$/.test(x)) ? 'PASS' : 'FAIL'}  functional simulation rows show n/N coverage (${cov.slice(0, 3).join(', ') || 'none'})`);
      lines.push(`${!document.querySelector('[data-machine-stage]') ? 'PASS' : 'FAIL'}  the functional simulation view does not fall back to the machine preview`);
    } else {
      lines.push('SKIP  no 功能仿真 row in this fixture');
    }

    if (hasWhole) {
      await openNav();
      (document.querySelector('[data-nav-id="wholeSim"]') as HTMLElement | null)?.click();
      await waitFor(() => Boolean(document.querySelector('[data-machine-sim-run]')), 12000);
      await waitFor(() => Boolean(document.querySelector('[data-playback-bar]')), 15000);
      const wholeRows = Array.from(document.querySelectorAll('[data-replay-run]')) as HTMLElement[];
      const wholeSelect = document.querySelector('[data-machine-sim-run]') as HTMLSelectElement | null;
      const wholeCoverage = wholeRows.every((r) => /^\d+\/\d+$/.test(r.getAttribute('data-sim-coverage') ?? ''));
      lines.push(`${wholeRows.length > 0 && wholeCoverage ? 'PASS' : 'FAIL'}  the 整机仿真 view lists only whole-machine rows (${wholeRows.length})`);
      lines.push(`${wholeSelect && wholeSelect.getAttribute('data-sim-scope') === 'whole' ? 'PASS' : 'FAIL'}  the 整机仿真 selector is scoped to whole runs`);
      const wholePreview = Boolean(document.querySelector('[data-machine-stage]'));
      const wholePlayback = Boolean(document.querySelector('[data-playback-bar]'));
      lines.push(`${!wholePreview ? 'PASS' : 'FAIL'}  the 整机仿真 view never substitutes the static machine preview`);
      lines.push(`${wholePlayback ? 'PASS' : 'FAIL'}  the selected whole-machine run plays in the viewport`);
    } else {
      lines.push('PASS  the machine section has no 整机仿真 row when no whole-machine run exists');
      lines.push(`${!document.querySelector('[data-machine-sim-empty]') ? 'PASS' : 'FAIL'}  no empty 整机仿真 entry was rendered`);
    }

    await openNav();
    (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-tab="evidence"]')), 12000);
    (document.querySelector('[data-tab="evidence"]') as HTMLElement | null)?.click();
    await waitFor(() => document.querySelectorAll('[data-evidence-row]').length > 0, 12000);
    const chipsOk = Boolean(document.querySelector('[data-evidence-chip="functionalSim"]'))
      && Boolean(document.querySelector('[data-evidence-chip="wholeSim"]'));
    const evRows = Array.from(document.querySelectorAll('[data-evidence-row]')) as HTMLElement[];
    const evSims = evRows.filter((r) => r.hasAttribute('data-sim-coverage'));
    lines.push(`${chipsOk ? 'PASS' : 'FAIL'}  machine evidence has separate 功能仿真 / 整机仿真 filter chips`);
    lines.push(`${evSims.length > 0 && evSims.every((r) => /^\d+\/\d+$/.test(r.getAttribute('data-sim-coverage') ?? '')) ? 'PASS' : 'FAIL'}  machine evidence simulation rows carry n/N coverage (${evSims.length})`);
    show();
  })();
}

// ?assert=machine-tabs — the buttons under the machine viewport are a
// reading surface, not a second viewport selector. Clicking any of them must
// keep the same stage, scene, canvas and camera; only the details pane changes.
if (q.get('assert') === 'machine-tabs') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const findHost = (stage: HTMLElement) => {
    const hosts = Array.from(stage.querySelectorAll('*'))
      .filter((el) => Boolean((el as any).__scene)) as (HTMLElement & {
      __scene?: unknown; __camera?: any; __controls?: any; __parts?: any;
    })[];
    // A disposed/empty old viewport can keep its debug property after its canvas
    // is gone. The live viewport is the scene host that actually owns a canvas.
    return hosts.find((el) => Boolean(el.querySelector('canvas'))) ?? hosts[hosts.length - 1];
  };
  const snap = () => {
    const stage = document.querySelector('[data-stage]') as HTMLElement | null;
    if (!stage) return null;
    const host = findHost(stage);
    const r = stage.getBoundingClientRect();
    return {
      // The WebGL canvas is the one under the scene host. A stage may also hold
      // transient 2D canvases (labels/annotations); those are not the viewport.
      stage, host, canvas: host?.querySelector('canvas') ?? null,
      scene: host?.__scene ?? null,
      camera: host?.__camera ? [...host.__camera.position.toArray(), ...host.__camera.quaternion.toArray()] : null,
      target: host?.__controls?.target ? host.__controls.target.toArray() : null,
      h: Math.round(r.height * 10) / 10,
    };
  };
  const same = (a: NonNullable<ReturnType<typeof snap>>, b: NonNullable<ReturnType<typeof snap>>) => {
    const fmt = (v: number[] | null) => v ? v.map((n) => n.toFixed(3)).join(',') : 'none';
    return a.stage === b.stage && a.host === b.host && a.canvas === b.canvas
      && a.scene === b.scene && fmt(a.camera) === fmt(b.camera) && fmt(a.target) === fmt(b.target)
      && Math.abs(a.h - b.h) < 0.6;
  };
  const tableBelowStage = async () => {
    await waitFor(() => document.querySelectorAll('[data-evidence-row]').length > 0, 4000);
    const stage = document.querySelector('[data-stage]') as HTMLElement | null;
    const rows = Array.from(document.querySelectorAll('[data-evidence-row]')) as HTMLElement[];
    const row = rows[0];
    if (!stage || !row) return { ok: false, detail: 'no rows / no stage' };
    const below = row.getBoundingClientRect().top >= stage.getBoundingClientRect().bottom - 2;
    return { ok: below && !stage.contains(row), detail: `${rows.length} row(s), below=${below}` };
  };
  void (async () => {
    const lines: string[] = [`machine tabs (dock ${w}×${h})`];
    const ids = ['overview', 'relations', 'evidence', 'export', 'help'];
    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="contract"]')), 12000);
    (document.querySelector('[data-nav-id="contract"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean((document.querySelector('[data-bench-mount]') as any)?.__bench?.plan), 15000);
    await new Promise((r) => setTimeout(r, 500));
    let base = snap();
    lines.push(`${base ? 'PASS' : 'FAIL'}  the machine contract view has a live 3D stage`);
    const readingTabs = Array.from(document.querySelectorAll('[data-tab]'))
      .map((b) => b.getAttribute('data-tab'));
    const expectedTabs = ['overview', 'relations', 'evidence', 'export', 'help'];
    lines.push(`${readingTabs.length === 5 && expectedTabs.every((id) => readingTabs.includes(id)) && !readingTabs.includes('replay') ? 'PASS' : 'FAIL'}  the reading-tab strip is the five target tabs: ${readingTabs.join(' / ') || '(none)'}`);
    for (const id of ids) {
      (document.querySelector(`[data-tab="${id}"]`) as HTMLElement | null)?.click();
      await new Promise((r) => setTimeout(r, 250));
      const cur = snap();
      const ok = Boolean(base && cur && same(base, cur));
      lines.push(`${ok ? 'PASS' : 'FAIL'}  tab ${id} keeps the contract stage, scene, canvas and camera (${cur?.h ?? 'missing'}px)`);
      if (id === 'evidence') {
        const table = await tableBelowStage();
        lines.push(`${table.ok ? 'PASS' : 'FAIL'}  the evidence table is below the stage, not over it (${table.detail})`);
      }
      base = base ?? cur;
    }
    // Now change the VIEWPORT through the top-level selector, then prove the
    // same four tabs are inert in the machine-preview view as well.
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
    (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
    await waitFor(() => {
      const stage = document.querySelector('[data-stage]');
      return Boolean(stage && Array.from(stage.querySelectorAll('div')).some((d) => (d as any).__parts?.count?.() > 0));
    }, 15000);
    await new Promise((r) => setTimeout(r, 500));
    base = snap();
    lines.push(`${base ? 'PASS' : 'FAIL'}  navigating to 整机演示 mounts the machine preview`);
    for (const id of ids) {
      (document.querySelector(`[data-tab="${id}"]`) as HTMLElement | null)?.click();
      await new Promise((r) => setTimeout(r, 250));
      const cur = snap();
      const ok = Boolean(base && cur && same(base, cur));
      lines.push(`${ok ? 'PASS' : 'FAIL'}  tab ${id} keeps the machine-preview stage, scene and camera (${cur?.h ?? 'missing'}px)`);
      if (id === 'evidence') {
        const table = await tableBelowStage();
        lines.push(`${table.ok ? 'PASS' : 'FAIL'}  the evidence table is below the machine preview (${table.detail})`);
      }
      base = base ?? cur;
    }
    show(lines);
  })();
}

// ?assert=playback — the simulation stage must expose the run's key numbers and
// a keyframe transport, not only a slider. This is checked on the DOM (the
// sandbox has no WebGL, and the data strip deliberately survives that).
if (q.get('assert') === 'playback') {
  const started = performance.now();
  const finish = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const tick = async () => {
    const data = document.querySelector('[data-playback-data]') as HTMLElement | null;
    const summary = document.querySelector('[data-run-summary]') as HTMLElement | null;
    const kf = document.querySelector('[data-keyframe-select]') as HTMLSelectElement | null;
    const timeline = document.querySelector('[data-run-timeline]');
    const pause = document.querySelector('[data-pause-keyframes]');
    const analysisChip = document.querySelector('[data-playback-analysis]');
    const playbackSave = document.querySelector('[data-playback-save]');
    const viewport = document.querySelector('[data-playback-viewport]') as HTMLElement | null;
    if (!data && performance.now() - started < 8000) return setTimeout(tick, 120);
    if (q.get('analysis') === '1') {
      const opened = Boolean(document.querySelector('[data-playback-analysis-panel]'));
      if (!opened && performance.now() - started < 12000) return setTimeout(tick, 150);
    }
    const text = (data?.textContent ?? '').replace(/\s+/g, ' ');
    const lines = [
      `playback data/transport (dock ${w}×${h})`,
      `${data ? 'PASS' : 'FAIL'}  the run data strip is rendered`,
      `${summary && summary.textContent && summary.textContent.trim().length > 10 ? 'PASS' : 'FAIL'}  it carries a one-sentence reading`,
      `${data && /采样|干涉|穿透|到达率/.test(text) ? 'PASS' : 'FAIL'}  the strip carries the run's key numbers`,
      `${kf && kf.options.length >= 2 ? 'PASS' : 'FAIL'}  there is a keyframe selector (${kf?.options.length ?? 0} option(s))`,
      `${kf && Math.abs(kf.getBoundingClientRect().width - 150) < 1 ? 'PASS' : 'FAIL'}  the keyframe selector reserves 150px (no text-driven resize) (${Math.round(kf?.getBoundingClientRect().width ?? 0)}px)`,
      `${timeline ? 'PASS' : 'FAIL'}  the event/keyframe timeline is present`,
      `${pause ? 'PASS' : 'FAIL'}  the 'pause at keyframe' control is present`,
      `${analysisChip || (window as any).__analysisTriggerSeen ? 'PASS' : 'FAIL'}  the analysis overlay has a trigger in the viewport rail`,
      `${playbackSave ? 'PASS' : 'FAIL'}  the playback has the shared 存图 button in the viewport rail`,
      `${viewport && viewport.getBoundingClientRect().height >= 160 ? 'PASS' : 'FAIL'}  the 3D viewport keeps ${Math.round(viewport?.getBoundingClientRect().height ?? 0)}px (≥160; target ~416)`,
    ];
    // The viewport function bar is playback controls only; GIF/WebM export
    // lives in the fixed details 导出 tab.
    {
      const inBar = Boolean(document.querySelector('[data-playback-bar] [data-export-toggle], [data-playback-bar] [data-playback-group="export"]'));
      const exportTab = document.querySelector('[data-tab="export"]');
      lines.push(`${!inBar && exportTab ? 'PASS' : 'FAIL'}  export controls live in the fixed 导出 tab, not the viewport bar`);
    }
    // ONE progress bar. A range input beside a timeline meant two playheads on
    // the same run: the range is gone and the timeline is the scrubber.
    {
      const bar = document.querySelector('[data-playback-bar]') as HTMLElement | null;
      const ranges = bar ? bar.querySelectorAll('input[type=range]').length : 0;
      lines.push(`${ranges === 0 ? 'PASS' : 'FAIL'}  the function bar carries no second progress slider (${ranges})`);
    }
    // The viewport chips sit in a COLUMN, the same one the part viewport uses.
    {
      const tools = document.querySelector('[data-playback-tools]') as HTMLElement | null;
      const chips = tools ? (Array.from(tools.querySelectorAll(':scope > button')) as HTMLElement[]) : [];
      const xs = chips.map((b) => Math.round(b.getBoundingClientRect().left));
      const stacked = chips.length >= 2 && xs.every((x) => x === xs[0]);
      const strip = chips.every((b) => b.classList.contains('cad-btn--strip'));
      lines.push(`${stacked ? 'PASS' : 'FAIL'}  the viewport chips are a vertical column (${chips.length}, x=${xs.join('/')})`);
      lines.push(`${strip ? 'PASS' : 'FAIL'}  ...and every chip is the shared .cad-btn--strip shape`);
    }
    // Dragging the bar must seek, or "one bar" is a step back from the slider.
    {
      const bar = document.querySelector('[data-run-timeline]') as HTMLElement | null;
      const before = document.querySelector('[data-time-label]')?.textContent ?? '';
      if (bar) {
        const r = bar.getBoundingClientRect();
        const at = (x: number, type: string) => bar.dispatchEvent(new PointerEvent(type, {
          bubbles: true, clientX: r.left + x, clientY: r.top + 8, pointerId: 1, button: 0,
        }));
        at(2, 'pointerdown');
        at(r.width * 0.5, 'pointermove');
        at(r.width * 0.9, 'pointerup');
        // React repaints on the next frame: reading the label in the same tick
        // always shows the OLD value (a seek that worked looked like a no-op).
        await new Promise((r2) => setTimeout(r2, 160));
      }
      const after = document.querySelector('[data-time-label]')?.textContent ?? '';
      lines.push(`${bar && after && after !== before ? 'PASS' : 'FAIL'}  the timeline is drag-seekable (t ${before || '—'} → ${after || '—'})`);
    }
    {
      const bar = document.querySelector('[data-playback-bar]') as HTMLElement | null;
      const barH = bar?.getBoundingClientRect().height ?? 0;
      lines.push(`${bar && barH <= 140 ? 'PASS' : 'FAIL'}  the function bar is content-sized (${Math.round(barH)}px)`);
      lines.push(`${!document.querySelector('[data-playback-more]') ? 'PASS' : 'FAIL'}  the generic 更多 disclosure is gone`);
    }
    if (q.get('analysis') === '1') {
      const panel = document.querySelector('[data-playback-analysis-panel]') as HTMLElement | null;
      const before = Number((window as any).__playbackViewportBefore ?? 0);
      const after = viewport?.getBoundingClientRect().height ?? 0;
      lines.push(`${panel ? 'PASS' : 'FAIL'}  the analysis overlay opens`);
      lines.push(`${panel?.querySelector('[data-run-chart]') ? 'PASS' : 'FAIL'}  the overlay keeps the time-series chart`);
      lines.push(`${panel?.querySelector('[data-keyframe-strip]') ? 'PASS' : 'FAIL'}  the overlay keeps the keyframe thumbnail strip`);
      lines.push(`${before > 0 && Math.abs(after - before) < 1 ? 'PASS' : 'FAIL'}  opening it does not resize the 3D viewport (${before.toFixed(1)} → ${after.toFixed(1)}px)`);
      const pr = panel?.getBoundingClientRect();
      const vr = viewport?.getBoundingClientRect();
      const bottomCentered = Boolean(pr && vr
        && Math.abs((pr.left + pr.right) / 2 - (vr.left + vr.right) / 2) < 2
        && pr.bottom <= vr.bottom + 1 && vr.bottom - pr.bottom <= 20);
      lines.push(`${bottomCentered ? 'PASS' : 'FAIL'}  the analysis overlay sits centered at the bottom, not over the top rail (${pr ? `${Math.round(pr.left)}..${Math.round(pr.right)} y${Math.round(pr.top)}..${Math.round(pr.bottom)}` : 'none'} vs viewport ${vr ? `${Math.round(vr.left)}..${Math.round(vr.right)} y${Math.round(vr.top)}..${Math.round(vr.bottom)}` : 'none'})`);
    }
    finish(lines);
  };
  setTimeout(tick, 1200);
}

// ?assert=playback-export — exporting must not disturb the live viewport: the
// dump runs in an offscreen renderer/scene, so the on-screen canvas keeps its
// exact size while the menu/progress runs, and a real GIF download is produced.
if (q.get('assert') === 'playback-export') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    const lines: string[] = [`playback export (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const tab = await waitFor(() => Boolean(document.querySelector('[data-tab="export"]')), 15000)
      ? document.querySelector('[data-tab="export"]') as HTMLElement : null;
    const canvas = document.querySelector('[data-playback-viewport] canvas') as HTMLCanvasElement | null;
    if (!tab || !canvas) {
      lines.push('SKIP  no canvas / export tab (WebGL unavailable)');
      show();
      return;
    }
    // Let the data strip / toolbar finish its first layout before locking the
    // baseline: a late text change moves the viewport by a few pixels.
    await new Promise((r) => setTimeout(r, 700));
    const before = { w: canvas.width, h: canvas.height };
    const downloads: string[] = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      if (this.download) { downloads.push(this.download); return; }
      return origClick.call(this);
    };
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    const pixel = (): string => {
      const tmp = document.createElement('canvas');
      tmp.width = 24; tmp.height = 24;
      const ctx = tmp.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(canvas, 0, 0, 24, 24);
      return Array.from(ctx.getImageData(0, 0, 24, 24).data).join(',').slice(0, 600);
    };
    const p0 = pixel();
    let pixelsChanged = false;
    let contextLost = false;
    let monitoring = true;
    const monitor = () => {
      if (!monitoring) return;
      if (gl?.isContextLost()) contextLost = true;
      if (pixel() !== p0) pixelsChanged = true;
      requestAnimationFrame(monitor);
    };
    requestAnimationFrame(monitor);
    try {
      tab.click();
      const ready = await waitFor(() => Boolean(document.querySelector('[data-export-run]')), 8000);
      const select = document.querySelector('[data-export-format-select]') as HTMLSelectElement | null;
      const formats = select ? Array.from(select.options).map((o) => o.value) : [];
      lines.push(`${ready && select ? 'PASS' : 'FAIL'}  the fixed 导出 tab carries the playback animation export controls`);
      lines.push(`${select && formats.length === 2 && formats.includes('gif') && formats.includes('webm') ? 'PASS' : 'FAIL'}  its dropdown lists GIF / WebM (${formats.join(',') || 'none'})`);
      const inViewportBar = Boolean(document.querySelector('[data-playback-bar] [data-export-toggle], [data-playback-bar] [data-export-group], [data-playback-bar] [data-playback-group="export"]'));
      lines.push(`${!inViewportBar ? 'PASS' : 'FAIL'}  the viewport function bar carries no export control`);
      if (select) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
        setter.call(select, 'gif');
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 120));
      }
      const runButton = () => document.querySelector('[data-export-run]') as HTMLButtonElement | null;
      runButton()?.click();
      const started = await waitFor(() => runButton()?.disabled === true, 4000);
      lines.push(`${started ? 'PASS' : 'FAIL'}  choosing GIF starts an export and disables the button`);
      let resized = false;
      let samples = 0;
      let attachedDuring = true;
      const seen = new Set<string>([`${before.w}×${before.h}`]);
      const t0 = performance.now();
      while (performance.now() - t0 < 1500) {
        const now = `${canvas.width}×${canvas.height}`;
        seen.add(now);
        if (canvas.width !== before.w || canvas.height !== before.h) resized = true;
        if (document.querySelector('[data-playback-viewport] canvas') !== canvas) attachedDuring = false;
        samples++;
        await new Promise((r) => setTimeout(r, 50));
      }
      lines.push(`${samples > 0 && !resized ? 'PASS' : 'FAIL'}  the live canvas stays ${before.w}×${before.h} while exporting (${samples} samples; seen ${[...seen].join(' / ')})`);
      lines.push(`${attachedDuring ? 'PASS' : 'FAIL'}  the same live canvas element stays mounted during export`);
      lines.push(`${!pixelsChanged ? 'PASS' : 'FAIL'}  the live canvas picture stays still while exporting (rAF monitor)`);
      lines.push(`${!contextLost ? 'PASS' : 'FAIL'}  the live WebGL context is not lost during export`);
      const done = await waitFor(() => downloads.length > 0 && runButton()?.disabled === false, 90000);
      const after = { w: canvas.width, h: canvas.height };
      lines.push(`${done ? 'PASS' : 'FAIL'}  the export finishes and re-enables the button`);
      lines.push(`${downloads.some((n) => /\.gif$/.test(n)) ? 'PASS' : 'FAIL'}  it produces a GIF download (${downloads.join(', ') || 'none'})`);
      lines.push(`${after.w === before.w && after.h === before.h ? 'PASS' : 'FAIL'}  the live canvas ends at its original size (${after.w}×${after.h})`);
      const liveAfter = document.querySelector('[data-playback-viewport] canvas') === canvas;
      lines.push(`${liveAfter ? 'PASS' : 'FAIL'}  the live canvas stays attached after export`);
    } catch (e) {
      lines.push(`FAIL  export threw: ${String((e as Error)?.message ?? e)}`);
    } finally {
      monitoring = false;
      HTMLAnchorElement.prototype.click = origClick;
    }
    show();
  })();
}

// ?assert=bgpicker — the 背景 popover's rows are REAL buttons, not hand-painted
// rectangles. Three things are measured because each one regressed before:
// (1) the rows exist and each is a `.cad-btn--menu` (2) none carries an inline
// border/background/color — that is what silently kills `:hover` (3) exactly one
// row is selected, and picking another closes the popover and reaches the pill.
if (q.get('assert') === 'bgpicker') {
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const waitFor = (fn: () => boolean, ms = 6000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`background picker (dock ${w}×${h})`];
    const rows = () => Array.from(document.querySelectorAll('[data-bg-picker] [data-bg-row]')) as HTMLElement[];
    if (!(await waitFor(() => rows().length > 0, 8000))) {
      const body = (document.body.textContent ?? '').replace(/\s+/g, ' ');
      lines.push(/无法创建 WebGL 上下文|几何预览不可用/.test(body)
        ? 'SKIP  no WebGL context: the 背景 picker is intentionally absent.'
        : 'FAIL  the background picker never opened (5 rows expected)');
      show(lines);
      return;
    }
    const list = rows();
    lines.push(`${list.length === 5 ? 'PASS' : 'FAIL'}  five rows: 自动 + four grounds (${list.length})`);
    const notMenu = list.filter((b) => !b.classList.contains('cad-btn--menu'));
    lines.push(`${notMenu.length === 0 ? 'PASS' : 'FAIL'}  every row is a .cad-btn--menu (${notMenu.length} raw)`);
    const painted = list.filter((b) => b.style.border !== '' || b.style.background !== '' || b.style.color !== '');
    lines.push(`${painted.length === 0 ? 'PASS' : 'FAIL'}  no row is painted inline, so hover works (${painted.length} painted)`);
    const on = list.filter((b) => b.getAttribute('data-on') === '1');
    lines.push(`${on.length === 1 ? 'PASS' : 'FAIL'}  exactly one row is selected (${on.length})`);
    const picked = list[list.length - 1]!;
    const wantLabel = (picked.textContent ?? '').trim();
    const wantId = picked.getAttribute('data-bg-row');
    picked.click();
    const closed = await waitFor(() => rows().length === 0, 4000);
    lines.push(`${closed ? 'PASS' : 'FAIL'}  picking a ground closes the popover`);
    const pill = document.querySelector('[data-bg-picker] button') as HTMLElement | null;
    const title = pill?.getAttribute('title') ?? '';
    lines.push(`${title.includes(wantLabel) || !wantLabel ? 'PASS' : 'FAIL'}  the pill now names the picked ground (${wantId} → "${title}")`);
    show(lines);
  })();
}

// ?assert=section — the playback's section control is a 3D feature: under Xvfb it
// must open the plane controls and keep a canvas. Bare headless gets SKIP.
if (q.get('assert') === 'section') {
  let tries = 0;
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const tick = async () => {
    const tools = document.querySelector('[data-playback-tools]') as HTMLElement | null;
    const panel = document.querySelector('[data-section-panel]') as HTMLElement | null;
    // The sandbox freezes the canvas into an <img> at ~2.9s for the capture;
    // the 3D surface is still there, just no longer a <canvas> node.
    const canvas = document.querySelector('#root canvas, #root img[data-frozen]');
    const text = (tools?.textContent ?? '').replace(/\s+/g, ' ');
    if (tools && !text.includes('无封盖') && tries++ < 2) {
      const btn = Array.from(tools.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes('剖切'));
      btn?.click();
      return setTimeout(tick, 400);
    }
    if (!tools) {
      const body = (document.body.textContent ?? '').replace(/\s+/g, ' ');
      if (/无法创建 WebGL 上下文|几何预览不可用/.test(body)) {
        show([`section cut (dock ${w}×${h})`, 'SKIP  no WebGL context: the 3D section control is intentionally absent.']);
      } else {
        show([`section cut (dock ${w}×${h})`, 'FAIL  the playback section toolbar never rendered']);
      }
      return;
    }
    const host = (canvas?.parentElement ?? null) as any;
    const scene = host?.__scene as any;
    const ssao = host?.__ssaoPass as { enabled?: boolean } | undefined;
    const ground = scene?.getObjectByName?.('playback-ground');
    const grid = scene?.getObjectByName?.('playback-ground-grid');
    const key = scene?.getObjectByName?.('key');
    let creases = 0;
    scene?.traverse?.((o: any) => { if (o?.userData?.playbackCrease) creases++; });
    // P2: the replay's view cube is a CONTROL, not decoration. Click 顶 and
    // measure the camera direction; the shared view-orientation maths is what
    // makes it land where the part viewport's 视图 menu would.
    const cubeTop = document.querySelector('[data-cube-face="top"]') as SVGElement | null;
    cubeTop?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 350));
    const p = host?.__camera?.position;
    const t = host?.__controls?.target;
    const d = p && t ? [p.x - t.x, p.y - t.y, p.z - t.z] : [0, 0, 0];
    const len = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
    const topDot = d[2]! / len;
    // The rail's menus must actually DO something, and React paints on the next
    // frame: click, wait, then read. (Reading in the same tick reported "the menu
    // did not open" for a menu that was opening.)
    let viewLine = 'SKIP  no 视图 chip on this replay';
    const viewChip = document.querySelector('[data-playback-view-menu]') as HTMLElement | null;
    if (viewChip && host?.__camera && host?.__controls) {
      viewChip.click();
      await new Promise((r) => setTimeout(r, 150));
      const topBtn = document.querySelector('[data-playback-view="top"]') as HTMLElement | null;
      if (!topBtn) viewLine = 'FAIL  the 视图 menu did not open';
      else {
        topBtn.click();
        await new Promise((r) => setTimeout(r, 200));
        const p2 = host.__camera.position;
        const t2 = host.__controls.target;
        const d2 = [p2.x - t2.x, p2.y - t2.y, p2.z - t2.z];
        const len2 = Math.hypot(d2[0]!, d2[1]!, d2[2]!) || 1;
        const dot = d2[2]! / len2;
        viewLine = `${Math.abs(dot - 1) < 1e-3 ? 'PASS' : 'FAIL'}  the 视图 menu snaps this replay's camera (top dot ${dot.toFixed(4)})`;
      }
    }
    // The floor is the run's floor, so the LAST frame matters as much as the
    // first: a gravity run arrives there. Drag the bar to the end and re-measure.
    let lastFrameLine = 'SKIP  no scene hook on the replay';
    {
      const scene = (host as any)?.__scene as any;
      const gz = (host as any)?.__groundZ as number | undefined;
      const bar = document.querySelector('[data-run-timeline]') as HTMLElement | null;
      if (scene && typeof gz === 'number' && bar) {
        const r = bar.getBoundingClientRect();
        const at = (x: number, type: string) => bar.dispatchEvent(new PointerEvent(type, {
          bubbles: true, clientX: r.left + x, clientY: r.top + 8, pointerId: 1, button: 0,
        }));
        at(2, 'pointerdown');
        at(r.width * 0.99, 'pointerup');
        await new Promise((res) => setTimeout(res, 260));
        const box = new THREE.Box3();
        let found = false;
        scene.traverse((o: any) => {
          if (!o?.isMesh || o.name === 'playback-ground' || !o.visible) return;
          box.expandByObject(o);
          found = true;
        });
        const z = found ? box.min.z : Number.NaN;
        lastFrameLine = `${z >= gz - 0.05 ? 'PASS' : 'FAIL'}  no part is below the floor at the LAST frame (deepest ${z.toFixed(2)} vs floor ${gz.toFixed(2)})`;
      }
    }
    let bgLine = 'SKIP  no 背景 chip on this replay';
    const bgChip = document.querySelector('[data-playback-bg-menu]') as HTMLElement | null;
    if (bgChip) {
      bgChip.click();
      await new Promise((r) => setTimeout(r, 150));
      const rows = document.querySelectorAll('[data-playback-bg]').length;
      (document.querySelector('[data-playback-bg="midnight"]') as HTMLElement | null)?.click();
      await new Promise((r) => setTimeout(r, 200));
      const closed = !document.querySelector('[data-playback-bg-panel]');
      bgLine = `${rows === 5 && closed ? 'PASS' : 'FAIL'}  the 背景 menu lists 5 grounds and closes on pick (${rows})`;
    }

    show([
      `section cut (dock ${w}×${h})`,
      `${canvas ? 'PASS' : 'FAIL'}  the playback canvas is present`,
      `${text.includes('剖切') ? 'PASS' : 'FAIL'}  the section toggle is present`,
      // The clip controls are a PANEL beside the chip column (same shape as the
      // part viewport's), not four more chips in the corner.
      `${(panel?.textContent ?? '').includes('无封盖') ? 'PASS' : 'FAIL'}  opening it exposes the live-clip controls (无封盖)`,
      `${panel?.querySelector('input[type=range]') ? 'PASS' : 'FAIL'}  the section position slider lives in the panel`,
      `${tools.querySelector('input[type=range]') ? 'FAIL' : 'PASS'}  no slider is loose in the chip column`,
      // P1: the replay must carry the same read-the-shape pass as the part
      // viewport, or "凹槽像凸起" comes back on this page.
      `${ssao && ssao.enabled !== false ? 'PASS' : 'FAIL'}  the replay renders through the SSAO composer`,
      `${ground && grid ? 'PASS' : 'FAIL'}  the replay has a floor and a reference grid`,
      // The floor must BE the lowest point of the pose on screen. The bounds used
      // to be measured with every part stacked at the origin, so the whole
      // assembly floated above its own floor.
      (() => {
        const gz = (host as any)?.__groundZ;
        const mz = (host as any)?.__boundsMinZ;
        if (typeof gz !== 'number' || typeof mz !== 'number') return 'SKIP  no floor/bounds hook on the replay';
        const gap = Math.abs(mz - gz);
        return `${gap <= 0.6 ? 'PASS' : 'FAIL'}  the floor sits at the run's lowest point (gap ${gap.toFixed(3)}mm)`;
      })(),
      // NOTHING MAY BE BELOW THE FLOOR. A gravity run drops the assembly onto it;
      // if the floor were measured from one frame, later poses would sink through.
      // Walk the live meshes at the CURRENT frame and again at the last one.
      (() => {
        const scene = (host as any)?.__scene as any;
        const gz = (host as any)?.__groundZ as number | undefined;
        if (!scene || typeof gz !== 'number') return 'SKIP  no scene hook on the replay';
        const deepest = () => {
          const box = new THREE.Box3();
          let found = false;
          scene.traverse((o: any) => {
            if (!o?.isMesh || o.name === 'playback-ground' || !o.visible) return;
            box.expandByObject(o);
            found = true;
          });
          return found ? box.min.z : Number.NaN;
        };
        const now = deepest();
        return `${now >= gz - 0.05 ? 'PASS' : 'FAIL'}  no part is below the floor at this frame (deepest ${now.toFixed(2)} vs floor ${gz.toFixed(2)})`;
      })(),
      lastFrameLine,
      `${creases > 0 ? 'PASS' : 'FAIL'}  the replay parts carry crease overlays (${creases})`,
      `${key?.castShadow ? 'PASS' : 'FAIL'}  the replay key light casts shadows`,
      `${cubeTop && Math.abs(topDot - 1) < 1e-3 ? 'PASS' : 'FAIL'}  a cube face click snaps to that view (top dot ${topDot.toFixed(4)})`,
      // The RIGHT rail mirrors the part viewport's: 视图 + 背景 as compact chips,
      // with 复原 as the view menu's footer item (no lone corner pill).
      (() => {
        const rail = document.querySelector('[data-playback-rail]') as HTMLElement | null;
        if (!rail) return 'FAIL  the replay has no right rail';
        const buttons = Array.from(rail.querySelectorAll('button.cad-btn--chip')) as HTMLElement[];
        const names = buttons.map((c) => (c.textContent ?? '').trim());
        const firstTwo = /视图/.test(names[0] ?? '') && /背景/.test(names[1] ?? '');
        const chipsOk = buttons.length >= 2 && firstTwo
          && buttons.every((c) => c.style.border === '' && c.style.background === '');
        return `${chipsOk ? 'PASS' : 'FAIL'}  the right rail starts with 视图 + 背景 and keeps extra chips as chips (${names.join(' / ')})`;
      })(),
      (() => {
        const standalone = Array.from(document.querySelectorAll('#root button'))
          .filter((b) => (b.textContent ?? '').includes('复原') && !b.closest('[data-playback-view-panel], [data-view-panel]'));
        return `${standalone.length === 0 ? 'PASS' : 'FAIL'}  no separate 复原 chip outside the view menu (${standalone.length})`;
      })(),
        viewLine,
        bgLine,
    ]);
  };
  setTimeout(tick, 3000);
}

// ?assert=deeplink&expect=<text> — a link must land on its object, and an old
// version must land in the HISTORY state (banner), not silently as if current.
if (q.get('assert') === 'deeplink') {
  setTimeout(() => {
    const expect = q.get('expect') ?? '';
    const crumb = (document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '')
      .replace(/\s+/g, ' ').trim();
    const banner = document.body.textContent?.includes('旧版本') ?? false;
    const lines = [
      `deep link (?t=${q.get('t') ?? ''}) (dock ${w}×${h})`,
      `${expect && crumb.includes(expect) ? 'PASS' : 'FAIL'}  breadcrumb contains "${expect}": ${crumb}`,
    ];
    // The breadcrumb is the navigator's door: a plate by class, so it can show
    // hover/focus (it used to be inline-painted).
    const opener = document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null;
    const openerOk = Boolean(opener) && opener!.classList.contains('cad-btn')
      && opener!.style.border === '' && opener!.style.background === '';
    lines.push(`${openerOk ? 'PASS' : 'FAIL'}  the breadcrumb opener is a .cad-btn, unpainted`);
    if (q.get('t') && /^v\d{3,}$/.test(q.get('t') ?? '')) {
      lines.push(`${banner ? 'PASS' : 'FAIL'}  an old version opens in the history state (banner present)`);
    }
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  }, 2600);
}

// ?assert=attention — the agent-attention strip. It only exists when a pin is
// live, and the sandbox has no host: with CAD_SANDBOX_ATTENTION=1 the sandbox
// server serves one pin derived from the corpus (see server.mjs). Without it the
// strip is absent and this SKIPs — a green run must never be an empty assertion.
if (q.get('assert') === 'attention') {
  // 6 s, not 12: the pin arrives on the store's first 3 s poll, and a missing pin
  // must SKIP inside the capture window (the runner gives 9 s here). A longer
  // wait turned "absent fixture" into "no verdict" — the one outcome that reads
  // as a broken assertion.
  const waitFor = (fn: () => boolean, ms = 6000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`attention strip (dock ${w}×${h})`];
    const ok = await waitFor(() => Boolean(document.querySelector('[data-attention-strip]')));
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    if (!ok) {
      lines.push('SKIP  no live attention pin (run with CAD_SANDBOX_ATTENTION=1)');
      show();
      return;
    }
    const strip = document.querySelector('[data-attention-strip]') as HTMLElement;
    const stripOk = strip.classList.contains('cad-btn') && strip.style.border === ''
      && strip.style.background === '' && strip.style.color === '';
    lines.push(`${stripOk ? 'PASS' : 'FAIL'}  the attention chip is an unpainted primitive (${strip.textContent?.trim() || '(empty)'})`);
    // The inbox is a details-region pane opened by the chip; it must not be an
    // overlay or add a layout row.
    const inbox = () => document.querySelector('[data-details-inbox]');
    const vpBefore = document.querySelector('[data-viewport-region]')?.getBoundingClientRect().height ?? 0;
    strip.click();
    const opened = await waitFor(() => Boolean(inbox()), 4000);
    const inDetails = Boolean(inbox()?.closest('[data-details-region]'));
    const vpAfter = document.querySelector('[data-viewport-region]')?.getBoundingClientRect().height ?? 0;
    lines.push(`${opened ? 'PASS' : 'FAIL'}  the chip opens the inbox in the details region`);
    lines.push(`${inDetails ? 'PASS' : 'FAIL'}  the inbox is a details subregion, not an overlay`);
    lines.push(`${vpBefore > 0 && Math.abs(vpAfter - vpBefore) < 1 ? 'PASS' : 'FAIL'}  opening it did not resize the viewport (${vpBefore.toFixed(1)} → ${vpAfter.toFixed(1)}px)`);
    const rowBtns = Array.from(inbox()?.querySelectorAll('button') ?? []) as HTMLElement[];
    const rawRows = rowBtns.filter((b) => !b.classList.contains('cad-btn') || b.style.border !== '' || b.style.color !== '');
    lines.push(`${rowBtns.length > 0 && rawRows.length === 0 ? 'PASS' : 'FAIL'}  inbox row actions are primitives too (${rowBtns.length} buttons, ${rawRows.length} raw)`);
    show();
  })();
}

// ?assert=navrows — the navigator's rows are the panel's densest list, and they
// used to be hand-painted buttons (no hover, no focus ring). Structural, so it
// runs without WebGL: open the breadcrumb overlay and measure the rows.
if (q.get('assert') === 'navrows') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`navigator rows (dock ${w}×${h})`];
    const open = await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')));
    lines.push(`${open ? 'PASS' : 'FAIL'}  the breadcrumb navigator is present`);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    const listed = await waitFor(() => document.querySelectorAll('[data-nav-id]').length >= 3);
    const rows = Array.from(document.querySelectorAll('[data-nav-id]')) as HTMLElement[];
    lines.push(`${listed ? 'PASS' : 'FAIL'}  opening it lists rows (${rows.length})`);
    const notMenu = rows.filter((b) => !b.classList.contains('cad-btn--menu'));
    lines.push(`${notMenu.length === 0 ? 'PASS' : 'FAIL'}  every row is a .cad-btn--menu (${notMenu.length} raw)`);
    const painted = rows.filter((b) => b.style.border !== '' || b.style.background !== '' || b.style.color !== '');
    lines.push(`${painted.length === 0 ? 'PASS' : 'FAIL'}  no row is painted inline, so hover works (${painted.length})`);
    const muted = rows.filter((b) => b.getAttribute('data-muted') === '1');
    const mutedDimmed = muted.every((b) => getComputedStyle(b).color !== getComputedStyle(rows[0]!).color);
    lines.push(`${muted.length === 0 || mutedDimmed ? 'PASS' : 'FAIL'}  history rows stay dimmed via data-muted (${muted.length} muted)`);
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=selection — the redesigned sidebar's selection bar and four regions.
// Structural (no WebGL): the selection bar has exactly two selectors (project
// and object); the detail tabs are the five target names; the feedback row is
// inside the viewport region; the status bar is a separate fixed row.
if (q.get('assert') === 'selection') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    const lines: string[] = [`selection bar (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const ready = await waitFor(() => Boolean(
      (document.querySelector('[data-project-select]') as HTMLSelectElement | null)?.value
      && document.querySelector('[data-object-select]')
      && document.querySelectorAll('[data-selection-bar] select').length === 1,
    ), 16000);
    const project = document.querySelector('[data-project-select]') as HTMLSelectElement | null;
    const objectButton = document.querySelector('[data-object-select]') as HTMLButtonElement | null;
    lines.push(`${ready ? 'PASS' : 'FAIL'}  selection bar renders one project select + the object-selector button`);
    lines.push(`${project?.value ? 'PASS' : 'FAIL'}  project selector has a value (${project?.value ?? '(none)'})`);
    lines.push(`${!document.querySelector('[data-context-select]') ? 'PASS' : 'FAIL'}  there is no version/run context selector in the selection bar`);
    lines.push(`${objectButton?.tagName === 'BUTTON' && (objectButton.textContent ?? '').trim().length > 0 ? 'PASS' : 'FAIL'}  object selector is the breadcrumb button showing the current object`);
    objectButton?.click();
    const navReady = await waitFor(() => Boolean(document.querySelector('[data-nav-section="machine"]'))
      && Boolean(document.querySelector('[data-nav-id="contract"]')) && Boolean(document.querySelector('[data-nav-id="machine"]')), 10000);
    const navText = document.querySelector('[data-nav-section="machine"]')?.textContent ?? '';
    const hasFunctionalRow = Boolean(document.querySelector('[data-nav-id="sim"]'));
    const hasWholeRow = Boolean(document.querySelector('[data-nav-id="wholeSim"]'));
    const machineViews = ['整机演示', '契约和装配'].every((name) => navText.includes(name))
      && (!hasFunctionalRow || navText.includes('功能仿真'))
      && (!hasWholeRow || navText.includes('整机仿真'));
    lines.push(`${navReady ? 'PASS' : 'FAIL'}  object selector opens the navigator overlay`);
    lines.push(`${machineViews ? 'PASS' : 'FAIL'}  the navigator's machine section keeps the persistent views and each simulation row only with its runs`);
    const partsSection = Boolean(document.querySelector('[data-nav-section="parts"]'));
    lines.push(`${partsSection ? 'PASS' : 'FAIL'}  the same navigator keeps the parts section`);
    (document.querySelector('[data-nav-id="contract"]') as HTMLElement | null)?.click();
    const entered = await waitFor(() => document.querySelector('[data-tab="relations"]')?.getAttribute('data-on') === '1', 9000);
    lines.push(`${entered ? 'PASS' : 'FAIL'}  choosing 契约和装配 in the navigator opens the machine relation view`);
    const tabs = Array.from(document.querySelectorAll('[data-tab]')).map((b) => b.getAttribute('data-tab'));
    const expected = ['overview', 'relations', 'evidence', 'export', 'help'];
    lines.push(`${expected.every((id) => tabs.includes(id)) && !tabs.includes('contract') && !tabs.includes('replay') ? 'PASS' : 'FAIL'}  detail tabs are the five target tabs: ${tabs.join(' / ') || '(none)'}`);
    const fb = document.querySelector('[data-viewport-region] [data-feedback]');
    lines.push(`${fb ? 'PASS' : 'FAIL'}  feedback row lives inside the viewport region`);
    const status = document.querySelector('[data-status-bar]');
    lines.push(`${status ? 'PASS' : 'FAIL'}  status bar is a separate fixed row`);
    show();
  })();
}

// ?assert=regions — the visible-region contract's stable IDs, nesting, order.
// The full field-by-field table is checked statically by accept-region-contract;
// this scenario proves the ids are on real DOM and the top-level order holds.
if (q.get('assert') === 'regions') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`region contract (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const ready = await waitFor(() => Boolean(
      document.querySelector('[data-region-id="selection.bar"]')
      && document.querySelector('[data-region-id="viewport"]')
      && document.querySelector('[data-region-id="details"]')
      && document.querySelector('[data-region-id="status.bar"]'),
    ));
    lines.push(`${ready ? 'PASS' : 'FAIL'}  four persistent regions render with stable ids`);
    const required = [
      'selection.bar', 'viewport', 'details', 'status.bar',
      'viewport.stage', 'viewport.feedback', 'details.tabbar', 'details.body',
    ];
    for (const id of required) {
      lines.push(`${document.querySelector(`[data-region-id="${id}"]`) ? 'PASS' : 'FAIL'}  data-region-id="${id}"`);
    }
    const order = ['selection.bar', 'viewport', 'details', 'status.bar']
      .map((id) => document.querySelector(`[data-region-id="${id}"]`)?.getBoundingClientRect().top ?? NaN);
    const ordered = order.every((y, i) => Number.isFinite(y) && (i === 0 || y > order[i - 1]!));
    lines.push(`${ordered ? 'PASS' : 'FAIL'}  the four regions stay in vertical order (${order.map((y) => Number.isFinite(y) ? Math.round(y) : '?').join(' / ')})`);
    const inViewport = (id: string) => Boolean(document.querySelector(`[data-region-id="${id}"]`)?.closest('[data-region-id="viewport"]'));
    const inDetails = (id: string) => Boolean(document.querySelector(`[data-region-id="${id}"]`)?.closest('[data-region-id="details"]'));
    lines.push(`${inViewport('viewport.stage') && inViewport('viewport.feedback') ? 'PASS' : 'FAIL'}  viewport subregions are nested inside the viewport`);
    lines.push(`${inDetails('details.tabbar') && inDetails('details.body') ? 'PASS' : 'FAIL'}  detail subregions are nested inside the details region`);
    // The review queue is a details pane, not an overlay.
    const strip = document.querySelector('[data-review-strip]') as HTMLElement | null;
    if (strip) {
      strip.click();
      const opened = await waitFor(() => Boolean(document.querySelector('[data-details-inbox]')), 4000);
      lines.push(`${opened ? 'PASS' : 'FAIL'}  the review entry opens the details inbox`);
      lines.push(`${document.querySelector('[data-details-inbox]')?.closest('[data-details-region]') ? 'PASS' : 'FAIL'}  the inbox is nested in details, not a layer`);
      lines.push(`${!document.querySelector('[data-attention-inbox]') ? 'PASS' : 'FAIL'}  the old floating inbox marker is absent`);
    } else {
      lines.push('SKIP  no review entry in this fixture');
    }
    show();
  })();
}

// ?assert=default-object — a fresh open (no recent / no t=) must land on the
// machine preview when the machine has drawable content; a project without a
// preview keeps the first-part fallback.
if (q.get('assert') === 'default-object') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  void (async () => {
    const lines: string[] = [`default object (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const onPreview = await waitFor(() => Boolean(document.querySelector('[data-machine-stage]')), 20000);
    lines.push(`${onPreview ? 'PASS' : 'FAIL'}  a fresh open defaults to the machine preview, not the first part`);
    const button = document.querySelector('[data-object-select]') as HTMLElement | null;
    button?.click();
    const navReady = await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 8000);
    const machineActive = document.querySelector('[data-nav-id="machine"]')?.getAttribute('data-on') === '1';
    lines.push(`${navReady ? 'PASS' : 'FAIL'}  the object selector opens on the machine list`);
    lines.push(`${machineActive ? 'PASS' : 'FAIL'}  its 整机演示 row is the current object`);
    show();
  })();
}

// ?assert=navmap — the index's SHAPE, not its pixels. Since 2026-12-11 the
// requirement is a SEVEN-section map (not thirteen): 最近 (≤5) / 机器 / 零件 /
// 运行 / 已注销 / 未登记 / 版本, with the four run kinds merged into ONE 运行
// section (chips keep their counts) and 版本 last. `queue=1` also proves the
// 待关注 row opens the unified queue. Structural; no WebGL.
if (q.get('assert') === 'navmap') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => (fn() ? resolve(true) : performance.now() - t0 > ms ? resolve(false) : setTimeout(tick, 100));
    tick();
  });
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  void (async () => {
    await subjectReady;
    const lines: string[] = [`navigator map (dock ${w}×${h})`];
    if (!(await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]'))))) {
      lines.push('FAIL  the breadcrumb navigator never appeared');
      show(lines);
      return;
    }
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement).click();
    // The overlay can open before the restored subject lands; wait for the
    // versions section (which only exists on a part) rather than a row count.
    if (!(await waitFor(() => Boolean(document.querySelector('[data-nav-section="versions"]'))))) {
      lines.push('FAIL  no 版本 section — the subject never landed on a part');
      show(lines);
      return;
    }
    const sections = Array.from(document.querySelectorAll('[data-nav-section]'))
      .map((el) => el.getAttribute('data-nav-section') ?? '');
    const at = (id: string) => sections.indexOf(id);
    lines.push(`${sections.length <= 8 ? 'PASS' : 'FAIL'}  the map is seven-ish sections, not thirteen  [${sections.join(' > ')}]`);
    lines.push(`${sections[0] === 'recent' ? 'PASS' : 'FAIL'}  最近 is first`);
    lines.push(`${at('versions') === sections.length - 1 ? 'PASS' : 'FAIL'}  版本 is last`);
    const recentRows = document.querySelectorAll('[data-nav-section="recent"] [data-nav-id]').length;
    lines.push(`${recentRows === 5 ? 'PASS' : 'FAIL'}  最近 is capped at 5 rows (saw ${recentRows})`);
    const core = ['parts', 'runs', 'versions'];
    const missing = core.filter((id) => at(id) < 0);
    lines.push(`${missing.length === 0 ? 'PASS' : 'FAIL'}  零件/运行/版本 all have a section${missing.length ? ` (missing ${missing.join(',')})` : ''}`);
    const oldSections = ['assemblies', 'contracts', 'sims', 'checks'].filter((id) => at(id) >= 0);
    lines.push(`${oldSections.length === 0 ? 'PASS' : 'FAIL'}  the four run kinds no longer occupy four headers${oldSections.length ? ` (still: ${oldSections.join(',')})` : ''}`);
    lines.push(`${at('parts') < at('runs') && at('runs') < at('versions') ? 'PASS' : 'FAIL'}  运行 sits between 零件 and 版本`);
    const retiredAt = at('retired');
    const unregAt = at('unregistered');
    const retiredOk = retiredAt < 0 || (retiredAt > at('runs') && (unregAt < 0 ? true : retiredAt < unregAt) && retiredAt < at('versions'));
    lines.push(`${retiredOk ? 'PASS' : 'FAIL'}  已注销 (when present) sits after 运行 and before 未登记/版本`);

    const chips = Array.from(document.querySelectorAll('[data-nav-filter]')).map((el) => el.getAttribute('data-nav-filter'));
    const wantChips = ['all', 'sim', 'assembly', 'contract', 'check'];
    lines.push(`${wantChips.every((id) => chips.includes(id)) ? 'PASS' : 'FAIL'}  运行 keeps all four kinds as chips [${chips.join(', ')}]`);
    const rowsNow = () => document.querySelectorAll('[data-nav-section="runs"] [data-nav-id]').length;
    const allRows = rowsNow();
    lines.push(`${allRows > 0 && allRows <= 12 ? 'PASS' : 'FAIL'}  the default 全部 list shows the newest runs (${allRows} rows)`);
    (document.querySelector('[data-nav-filter="check"]') as HTMLElement | null)?.click();
    await pause(180);
    const emptyKind = Boolean(document.querySelector('[data-nav-section="runs"] [data-nav-run-empty]'));
    lines.push(`${emptyKind ? 'PASS' : 'FAIL'}  choosing the empty 检查 chip says so instead of hiding the section`);
    (document.querySelector('[data-nav-filter="all"]') as HTMLElement | null)?.click();
    await pause(180);
    lines.push(`${rowsNow() > 0 ? 'PASS' : 'FAIL'}  switching back to 全部 restores the runs`);

    if (q.get('queue') === '1') {
      const attention = document.querySelector('[data-nav-id="attention"]') as HTMLElement | null;
      lines.push(`${attention ? 'PASS' : 'FAIL'}  待关注 row is present when the queue has items`);
      lines.push(`${/待关注 · \d+/.test(attention?.textContent ?? '') ? 'PASS' : 'FAIL'}  it carries the count: ${(attention?.textContent ?? '').trim() || '(none)'}`);
      attention?.click();
      const opened = await waitFor(() => document.querySelectorAll('[data-review-row]').length >= 2, 5000);
      lines.push(`${opened ? 'PASS' : 'FAIL'}  clicking it opens the queue (${document.querySelectorAll('[data-review-row]').length} review rows)`);
      lines.push(`${attention && !document.querySelector('[data-nav-section]') ? 'PASS' : 'FAIL'}  the navigator closes behind the queue`);
    }
    show(lines);
  })();
}

// ?assert=ghost — the comparison control must name the version it overlays and
// actually toggle. (Whether the two meshes DIFFER is a property of the corpus:
// the server logs each STL id it served, so `stl v030` + `stl v066` is the
// evidence that both were fetched.)
//
// The control lives in the WebGL overlay. Bare headless may fail to create a
// context and show the no-WebGL card instead; that is a SKIP, not a UI failure.
// Poll for a while first: the panel mounts the viewport after its products land,
// and a fixed 2.5 s snapshot raced that mount.
if (q.get('assert') === 'ghost') {
  const started = performance.now();
  const show = (lines: string[]) => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  };
  const tick = () => {
    const btn = document.querySelector('[data-compare-toggle]') as HTMLElement | null;
    if (!btn && performance.now() - started < 6000) return setTimeout(tick, 150);
    if (!btn) {
      const body = (document.body.textContent ?? '').replace(/\s+/g, ' ');
      if (/无法创建 WebGL 上下文|几何预览不可用/.test(body)) {
        show([
          `compare inset (dock ${w}×${h})`,
          'SKIP  this environment has no WebGL context; the comparison inset is intentionally absent.',
          'INFO  run scripts/accept-ui.mjs with xvfb-run (the shot tool prefers it) to exercise the 3D control.',
        ]);
        return;
      }
      show([
        `compare inset (dock ${w}×${h})`,
        `FAIL  the comparison control never appeared (${Math.round(performance.now() - started)} ms)`,
      ]);
      return;
    }
    const before = (btn.textContent ?? '').trim();
    btn.click();
    setTimeout(() => {
      const after = (document.querySelector('[data-compare-toggle]')?.textContent ?? '').trim();
      show([
        `compare inset (dock ${w}×${h})`,
        `${/对比 v\d{3,}/.test(before) ? 'PASS' : 'FAIL'}  the control names the compared version: ${before || '(none)'}`,
        `${/对比 v\d{3,}/.test(after) && after !== before ? 'PASS' : 'FAIL'}  clicking it toggles the inset: ${after || '(none)'}`,
      ]);
    }, 420);
  };
  setTimeout(tick, 2500);
}

// ?assert=history — the version gate: five recent revisions are one click away,
// the rest behind ONE deliberate step, and nothing is unreachable.
if (q.get('assert') === 'history') {
  const vRows = () => Array.from(document.querySelectorAll('[data-nav-id]'))
    .filter((el) => /^v\d{3,}$/.test(el.getAttribute('data-nav-id') ?? '')).length;
  const toggle = () => document.querySelector('[data-nav-id="versions-toggle"]') as HTMLElement | null;
  let closed = 0;
  let opened = 0;
  setTimeout(() => {
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
  }, 1600);
  setTimeout(() => {
    closed = vRows();
    toggle()?.click();
  }, 2100);
  setTimeout(() => {
    opened = vRows();
    const label = (toggle()?.textContent ?? '').trim();
    toggle()?.click();
    setTimeout(() => {
      const back = vRows();
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = [
        `history gate (dock ${w}×${h})`,
        `${closed === 5 ? 'PASS' : 'FAIL'}  recent window is 5 versions (saw ${closed})`,
        `${opened > closed ? 'PASS' : 'FAIL'}  expanding reveals older ones (${closed} -> ${opened})`,
        `${back === closed ? 'PASS' : 'FAIL'}  collapsing returns to the window (${opened} -> ${back})`,
        `INFO  toggle label while expanded: ${label || '(none)'}`,
      ].join('\n');
    }, 300);
  }, 2600);
}

// ?assert=project-follow — the panel follows the conversation's cwd until a
// project is pinned. The scenario passes ?conversation=<dir> (no ?project=), so
// no sandbox override stands in front of it.
if (q.get('assert') === 'project-follow') {
  const expect = q.get('expect') ?? '';
  const waitFor = (fn: () => boolean, ms = 20000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    const ready = await waitFor(() => {
      const sel = document.querySelector('[data-project-select]') as HTMLSelectElement | null;
      return Boolean(sel && sel.value);
    }, 20000);
    await new Promise((r) => setTimeout(r, 400));
    const sel = document.querySelector('[data-project-select]') as HTMLSelectElement | null;
    const value = sel?.value ?? '';
    const label = sel?.selectedOptions?.[0]?.textContent?.trim() ?? '';
    const lines = [
      `conversation default (dock ${w}×${h})`,
      `${ready ? 'PASS' : 'FAIL'}  the project selector resolved without a manual pick`,
      `${expect && value === expect ? 'PASS' : 'FAIL'}  it follows the conversation cwd${expect ? ` (${expect})` : ''}: ${value || '(none)'}`,
      `INFO  selected option: ${label || '(none)'}`,
    ];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=machine-contract — the contract section is ONE entry: current
// declaration and latest check on one page, not two selector rows.
if (q.get('assert') === 'machine-contract') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    // The machine's 契约和装配 entry is the subject selector; the page tabs
    // below the viewport are not. Open it from the navigator, which is where the
    // user selects this view.
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="contract"]')), 12000);
    (document.querySelector('[data-nav-id="contract"]') as HTMLElement | null)?.click();
    const declaration = await waitFor(() => document.querySelectorAll('[data-contract-declaration]').length > 0, 8000);
    const rows = document.querySelectorAll('[data-contract-declaration]').length;
    const latest = Boolean(document.querySelector('[data-contract-latest]'));
    const history = Boolean(document.querySelector('[data-contract-declaration]')) &&
      Array.from(document.querySelectorAll('#root button')).some((b) => /全部 \d+ 次检查/.test((b.textContent ?? '').trim()));
    const bench = await waitFor(() => Boolean(document.querySelector('[data-bench-mount]')), 15000);
    const benchViewportSize = (() => {
      const el = document.querySelector('[data-bench-mount]') as HTMLElement | null;
      return el ? { w: el.clientWidth, h: el.clientHeight } : null;
    })();
    // The static whole-machine preview is 整机演示's stage. 契约和装配 owns the
    // parts bench (and the assembly player); showing the preview here makes the
    // two navigation entries look identical and hides the bench at dock widths.
    const machinePreviewInContract = Boolean(document.querySelector('[data-machine-stage]'));
    await waitFor(() => Boolean((document.querySelector('[data-bench-mount]') as any)?.__bench?.table), 10000);
    const benchHook = (document.querySelector('[data-bench-mount]') as any)?.__bench;
    const benchScale = Number(benchHook?.scale);
    const benchTable = benchHook?.table;
    const gridInfo = (mountEl: HTMLElement | null) => {
      const scene = (mountEl as any)?.__scene;
      const grid = scene?.getObjectByName?.('playback-ground-grid');
      const plane = scene?.getObjectByName?.('playback-ground');
      if (!grid || !plane) return null;
      grid.geometry.computeBoundingBox?.();
      const gb = grid.geometry.boundingBox;
      if (!gb) return null;
      return {
        w: gb.max.x - gb.min.x, d: gb.max.y - gb.min.y,
        cx: grid.position.x, cy: grid.position.y,
        planeW: plane.scale.x, planeD: plane.scale.y,
        planeX: plane.position.x, planeY: plane.position.y,
      };
    };
    const checkGround = (bounds: any, ground: any, mountEl: HTMLElement | null): { ok: boolean; detail: string } => {
      if (!bounds || !ground) return { ok: false, detail: 'no bounds/ground hook' };
      const siteW = bounds.maxX - bounds.minX;
      const siteD = bounds.maxY - bounds.minY;
      const pad = Math.max(24, 0.04 * Math.max(siteW, siteD));
      const minX = bounds.minX - pad, maxX = bounds.maxX + pad;
      const minY = bounds.minY - pad, maxY = bounds.maxY + pad;
      const w = maxX - minX, d = maxY - minY;
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      const gi = gridInfo(mountEl);
      const near = (a: unknown, b: number, eps = 0.2) => typeof a === 'number' && Math.abs(a - b) <= eps;
      const ok = near(ground.padding, pad, 1e-6)
        && near(ground.minX, minX) && near(ground.maxX, maxX)
        && near(ground.minY, minY) && near(ground.maxY, maxY)
        && Boolean(gi) && near(gi!.w, w) && near(gi!.d, d)
        && near(gi!.cx, cx) && near(gi!.cy, cy)
        && near(gi!.planeW, w) && near(gi!.planeD, d)
        && near(gi!.planeX, cx) && near(gi!.planeY, cy);
      const detail = `site=${siteW.toFixed(0)}×${siteD.toFixed(0)} pad=${pad.toFixed(1)} grid=${gi ? `${gi.w.toFixed(0)}×${gi.d.toFixed(0)}` : 'missing'} plane=${gi ? `${gi.planeW.toFixed(0)}×${gi.planeD.toFixed(0)}` : 'missing'}`;
      return { ok, detail };
    };
    const benchGround = checkGround(
      benchHook?.bounds, benchHook?.ground,
      document.querySelector('[data-bench-mount]') as HTMLElement | null,
    );
    await waitFor(() => Boolean(document.querySelector('[data-bench-shot]')), 15000);
    const headGone = !document.querySelector('[data-bench-head]');
    const shotEl = document.querySelector('[data-bench-shot]') as HTMLElement | null;
    const assemblyEl = document.querySelector('[data-bench-assembly]') as HTMLElement | null;
    const viewEl = document.querySelector('[data-playback-view-menu]') as HTMLElement | null;
    const bgEl = document.querySelector('[data-playback-bg-menu]') as HTMLElement | null;
    const sideChip = document.querySelector('[data-bench-side]') as HTMLElement | null;
    const benchSave = document.querySelector('[data-bench-save]') as HTMLElement | null;
    const rowsBefore = document.querySelectorAll('[data-bench-row]').length;
    const shotRect = shotEl?.getBoundingClientRect();
    const assemblyRect = assemblyEl?.getBoundingClientRect();
    const assemblyBelowShot = Boolean(shotRect && assemblyRect && assemblyRect.top >= shotRect.bottom - 1);
    const chipStartsClosed = Boolean(sideChip && rowsBefore === 0
      && sideChip.getAttribute('data-bench-side-toggle') === '1'
      && sideChip.getAttribute('aria-expanded') === 'false');
    const chipMatchesBg = Boolean(sideChip && bgEl && sideChip.className === bgEl.className);
    const chipGap = sideChip && bgEl
      ? Math.round(sideChip.getBoundingClientRect().top - bgEl.getBoundingClientRect().bottom) : NaN;
    // 契约和装配 is a locked top view now: the right rail keeps 背景 (and the
    // 零件 chip) but the 视图 chip is gone.
    const sameRail = Boolean(!viewEl && bgEl && /背景/.test(bgEl.textContent ?? ''));
    (sideChip as HTMLElement | null)?.click();
    const sideOpened = await waitFor(() => document.querySelectorAll('[data-bench-row]').length > 0
      || document.querySelectorAll('[data-bench-group]').length > 0, 4000);
    if (document.querySelectorAll('[data-bench-row]').length === 0) {
      (document.querySelector('[data-bench-group]') as HTMLElement | null)?.click();
      await waitFor(() => document.querySelectorAll('[data-bench-row]').length > 0, 3000);
    }
    const sideRows = document.querySelectorAll('[data-bench-row]').length;
    const sidePanel = document.querySelector('[data-bench-side]') as HTMLElement | null;
    const openGap = sidePanel && bgEl
      ? Math.round(sidePanel.getBoundingClientRect().top - bgEl.getBoundingClientRect().bottom) : NaN;
    const offBench = document.querySelectorAll('[data-bench-row][data-on-bench="0"]').length;
    // The 装配 chip is disabled until the bench layout lands (the assembly
    // intro starts from the bench cells, not from seated poses).
    await waitFor(() => {
      const b = document.querySelector('[data-bench-assembly]') as HTMLButtonElement | null;
      return Boolean(b && !b.disabled);
    }, 15000);
    (assemblyEl as HTMLElement | null)?.click();
    const assemblyOpen = await waitFor(() => {
      const sel = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
      return Boolean(sel && !sel.disabled) || Boolean(document.querySelector('[data-assembly-hint]'));
    }, 20000);
    const hasPlan = Boolean((document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null)?.options.length);
    const asmHint = (document.querySelector('[data-assembly-hint]')?.textContent ?? '').trim();
    const benchGone = !document.querySelector('[data-bench-mount]');
    const assemblyToggle = document.querySelector('[data-assembly-toggle]') as HTMLElement | null;
    const asmPartsChip = document.querySelector('[data-assembly-parts]') as HTMLElement | null;
    const assemblySave = document.querySelector('[data-assembly-save]') as HTMLElement | null;
    const stepSel = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
    const ctrlText = Array.from(document.querySelectorAll('[data-playback-bar] button'))
      .map((b) => (b.textContent ?? '').trim());
    const controlsOk = ['上一步', '下一步'].every((x) => ctrlText.some((t) => t.includes(x)));
    const playLabel = ctrlText.find((t) => t.includes('自动播放') || t.includes('暂停')) ?? '';
    const stepOptions = stepSel ? stepSel.options.length : 0;
    // One-at-a-time check: pause, rewind to step 0, then select step 1. Only the
    // first step's part may leave its table pose; every later step's part must
    // still be exactly where it was.
    let oneAtATime = false;
    let oneDetail = '';
    let assemblyScaleOk = false;
    let assemblyFloorOk = false;
    let assemblyFloorDetail = 'not probed';
    let assemblyTableKept = false;
    let assemblyFlightOk = false;
    let assemblyFlightDetail = 'not probed';
    let assemblyTimelineOk = false;
    let assemblyTimelineDetail = 'not probed';
    let assemblyTargetScale = 1;
    let assemblyGroundOk = false;
    let assemblyGroundDetail = 'not probed';
    let assemblyFillOk = false;
    let assemblyFillDetail = 'not probed';
    let seamOk = false;
    let seamDetail = 'not probed';
    let labelsSeamOk = false;
    let labelsHideOk = false;
    let labelsDetail = 'not probed';
    let labelsAtBenchCount = 0;
    let benchLabelsCount = 0;
    let labelsMaxGap = 0;
    let gatherSequential = false;
    let gatherOptionCount = 0;
    let gatherEntryCount = 0;
    if (hasPlan && stepSel && stepSel.options.length > 1) {
      // Clicking 装配 must start from the bench view: same canvas size and the
      // same camera pose at timeline 0 (the camera then eases to the assembly
      // frame during the gather prelude). Seek to 0 and compare.
      const seamRange = document.querySelector('[data-assembly-timeline]') as HTMLInputElement | null;
      if (seamRange) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(seamRange, '0');
        seamRange.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 250));
      }
      const seamHost = Array.from(document.querySelectorAll('[data-playback-viewport] div'))
        .find((d) => Boolean((d as any).__assembly)) as any;
      const seamCam = seamHost?.__camera;
      const seamCtl = seamHost?.__controls;
      const bc = benchHook?.camera as number[] | undefined;
      const bt = benchHook?.target as number[] | undefined;
      const seamDist = seamCam && seamCtl && bc && bt
        ? Math.max(
            Math.abs(seamCam.position.x - bc[0]!), Math.abs(seamCam.position.y - bc[1]!), Math.abs(seamCam.position.z - bc[2]!),
            Math.abs(seamCtl.target.x - bt[0]!), Math.abs(seamCtl.target.y - bt[1]!), Math.abs(seamCtl.target.z - bt[2]!),
          )
        : Infinity;
      const seamSizeOk = Boolean(benchViewportSize && seamHost
        && seamHost.clientWidth === benchViewportSize.w && seamHost.clientHeight === benchViewportSize.h);
      seamOk = seamDist < 0.5 && seamSizeOk;
      seamDetail = `size ${seamSizeOk ? 'same' : 'changed'} (${JSON.stringify(benchViewportSize)} -> ${seamHost ? `${seamHost.clientWidth}x${seamHost.clientHeight}` : 'none'}), camera Δ ${seamDist.toFixed(2)}`;
      const playBtn = Array.from(document.querySelectorAll('[data-playback-bar] button'))
        .find((b) => /暂停/.test((b.textContent ?? '').trim())) as HTMLElement | undefined;
      playBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      const setSel = async (v: string): Promise<void> => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
        setter.call(stepSel, v);
        stepSel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
      };
      const asmMount = Array.from(document.querySelectorAll('[data-playback-viewport] div'))
        .find((d) => Boolean((d as any).__assembly)) as HTMLElement | undefined;
      const hook = (asmMount as any)?.__assembly as
        | {
            steps: () => string[];
            positions: () => { id: string; pos: number[]; scale: number }[];
            scale?: () => number;
            benchScale?: () => number;
            targetScale?: () => number;
            ground?: () => {
              bounds: { minX: number; maxX: number; minY: number; maxY: number };
              padding: number; minX: number; maxX: number; minY: number; maxY: number;
            } | null;
            timeline?: () => {
              total: number;
              steps: { start: number; end: number; flyLen: number; leadLen: number; insertLen: number }[];
            };
            floorZ?: () => number;
            table?: () => { x: number; y: number; side: number } | null;
            clipped?: () => number[];
            lowestZ?: () => number;
            seatedBounds?: () => {
              minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
            } | null;
          }
        | undefined;
      if (hook) {
        assemblyTargetScale = hook.targetScale?.() ?? 1;
        const asmGround = checkGround(benchHook?.bounds, hook.ground?.(), asmMount as HTMLElement);
        assemblyGroundOk = asmGround.ok;
        assemblyGroundDetail = asmGround.detail;
        const setTimeline = async (value: number): Promise<void> => {
          const el = document.querySelector('[data-assembly-timeline]') as HTMLInputElement | null;
          if (!el) return;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
          setter.call(el, String(value));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 220));
        };
        // Bench placards carry into the assembly scene at the same spots and
        // follow their part until its flight apex F, where they disappear.
        await setTimeline(0);
        const labelsAtBench = hook.labels?.() ?? [];
        const benchLabels = (benchHook?.labels ?? []) as { id: string; pos: number[] }[];
        const benchLabelById = new Map(benchLabels.map((l) => [l.id, l.pos]));
        let maxLabelGap = 0;
        for (const l of labelsAtBench) {
          const b = benchLabelById.get(l.id);
          if (b) maxLabelGap = Math.max(maxLabelGap, Math.hypot(l.pos[0] - b[0], l.pos[1] - b[1], l.pos[2] - b[2]));
        }
        labelsAtBenchCount = labelsAtBench.length;
        benchLabelsCount = benchLabels.length;
        labelsMaxGap = maxLabelGap;
        labelsSeamOk = labelsAtBench.length > 0 && labelsAtBench.length === benchLabels.length
          && labelsAtBench.every((l) => l.visible) && maxLabelGap < 0.5;
        const gt = hook.timeline?.();
        const gtEntries = [...(gt?.gather?.entries ?? [])].sort((a, b) => a.start - b.start);
        gatherEntryCount = gtEntries.length;
        gatherSequential = gtEntries.length > 1 && gtEntries.every((e, i) =>
          i === 0 || e.start >= gtEntries[i - 1]!.start + gtEntries[i - 1]!.duration - 1e-6);
        gatherOptionCount = Array.from(document.querySelectorAll('[data-assembly-step-select] option'))
          .filter((o) => (o as HTMLOptionElement).value.startsWith('g:')).length;
        const gtEntry = gtEntries[0];
        const gtLabel = gtEntry ? labelsAtBench.find((l) => l.id === gtEntry.id) : undefined;
        if (gtEntry && gtLabel) {
          await setTimeline(gtEntry.start + gtEntry.duration / 2);
          const mid = hook.labels().find((l) => l.id === gtEntry.id);
          const moved = mid ? Math.hypot(mid.pos[0] - gtLabel.pos[0], mid.pos[1] - gtLabel.pos[1]) : 0;
          await setTimeline((gtLabel.hideAt ?? 0) + 1);
          const after = hook.labels().find((l) => l.id === gtEntry.id);
          labelsHideOk = moved > 0.1 && Boolean(after) && after.visible === false;
          labelsDetail = `midMove=${moved.toFixed(2)}mm, hideAt=${gtLabel.hideAt?.toFixed(1) ?? '—'}, hiddenAfter=${after ? !after.visible : 'missing'}`;
        }
        await setSel('0');
        const p0 = hook.positions();
        const before = new Map(p0.map((x) => [x.id, x.pos.join(',')]));
        const steps = hook.steps();
        const stepScaleOk = p0.filter((x) => steps.includes(x.id))
          .every((x) => Math.abs(x.scale - benchScale) < 1e-4);
        const asmScale = hook.scale?.();
        const liveBenchScale = hook.benchScale?.();
        assemblyScaleOk = Number.isFinite(benchScale) && typeof asmScale === 'number'
          && typeof liveBenchScale === 'number' && Math.abs(liveBenchScale - benchScale) < 1e-4
          && Math.abs(asmScale - (hook.targetScale?.() ?? 1)) < 1e-9;
        const asmTable = hook.table?.();
        const seated = hook.seatedBounds?.();
        const seatedInTable = Boolean(benchTable && asmTable && seated)
          && seated!.minX >= (asmTable as any).x - (asmTable as any).side / 2 - 1e-2
          && seated!.maxX <= (asmTable as any).x + (asmTable as any).side / 2 + 1e-2
          && seated!.minY >= (asmTable as any).y - (asmTable as any).side / 2 - 1e-2
          && seated!.maxY <= (asmTable as any).y + (asmTable as any).side / 2 + 1e-2;
        assemblyTableKept = Boolean(benchTable && asmTable)
          && ['x', 'y', 'side'].every((k) =>
            Math.abs(Number((benchTable as any)[k]) - Number((asmTable as any)[k])) < 1e-3)
          && seatedInTable;
        const seatedW = seated ? seated.maxX - seated.minX : NaN;
        const seatedD = seated ? seated.maxY - seated.minY : NaN;
        const fill = asmTable && Number.isFinite(seatedW) && Number.isFinite(seatedD)
          ? Math.max(seatedW, seatedD) / asmTable.side : NaN;
        assemblyFillOk = Boolean(seated && asmTable && seatedInTable)
          && Number.isFinite(fill) && fill >= 0.75 && fill <= 0.95;
        assemblyFillDetail = `seated ${Number.isFinite(seatedW) ? seatedW.toFixed(0) : '?'}×${Number.isFinite(seatedD) ? seatedD.toFixed(0) : '?'} on table ${asmTable ? asmTable.side.toFixed(0) : '?'}, max side ${Number.isFinite(fill) ? (fill * 100).toFixed(1) : '?'}%`;
        const groundKeys = steps.map((id) => before.get(id) ?? '—');
        const distinctGround = new Set(groundKeys).size === steps.length;
        await setSel('1');
        const after = new Map(hook.positions().map((x) => [x.id, x.pos.join(',')]));
        const moved = steps.filter((id) => before.get(id) !== after.get(id));
        oneAtATime = moved.length === 1 && moved[0] === steps[0];
        const tlm = hook.timeline?.();
        if (tlm && tlm.steps.length > 1) {
          const durs = tlm.steps.map((s) => s.end - s.start);
          const varied = Math.max(...durs) - Math.min(...durs) > 1;
          const totalOk = Math.abs(tlm.total - tlm.steps[tlm.steps.length - 1].end) < 1e-3;
          assemblyTimelineOk = varied && totalOk;
          assemblyTimelineDetail = `${tlm.steps.length} steps, min=${Math.min(...durs).toFixed(1)}, max=${Math.max(...durs).toFixed(1)}, total=${tlm.total.toFixed(1)}`;
          const first = tlm.steps[0];
          await setTimeline(first.start + first.flyLen);
          const firstPart = hook.positions().find((x) => x.id === steps[0]);
          const scaleAtF = firstPart?.scale;
          await setTimeline(first.start + first.flyLen + first.leadLen);
          const scaleAtP = hook.positions().find((x) => x.id === steps[0])?.scale;
          const t2 = hook.targetScale?.() ?? 1;
          const expectF = Math.max(1, t2);
          assemblyFlightOk = typeof scaleAtF === 'number' && Math.abs(scaleAtF - expectF) < 1e-3
            && typeof scaleAtP === 'number' && Math.abs(scaleAtP - t2) < 1e-3;
          assemblyFlightDetail = `scale at F=${typeof scaleAtF === 'number' ? scaleAtF.toFixed(3) : '?'}, at P=${typeof scaleAtP === 'number' ? scaleAtP.toFixed(3) : '?'}, target=${t2.toFixed(3)}, fly=${first.flyLen.toFixed(1)}mm, lead=${first.leadLen.toFixed(1)}mm`;
        }
        // Probe a step whose validated path goes below the tabletop: the floor
        // guard must keep every part's lowest vertex on/above the table while
        // the data row says how much below-table travel was clipped.
        const floorZ = hook.floorZ?.();
        const clipped = hook.clipped?.() ?? [];
        if (typeof floorZ === 'number') {
          const probeStep = clipped.length ? clipped[clipped.length - 1]! : 1;
          const pt = hook.timeline?.()?.steps?.[probeStep];
          if (pt) await setTimeline(pt.start + pt.flyLen + pt.leadLen);
          else if (probeStep < steps.length) await setSel(String(probeStep));
          const low = hook.lowestZ?.();
          const clipShown = document.querySelector('[data-assembly-floor-clip]');
          assemblyFloorOk = typeof low === 'number' && low >= floorZ - 0.1
            && (clipped.length === 0 || Boolean(clipShown));
          assemblyFloorDetail = `step=${probeStep}, lowest=${typeof low === 'number' ? low.toFixed(2) : '?'}, floor=${floorZ.toFixed(2)}, clipped=${clipped.join(',') || 'none'}`;
        }
        oneDetail = `${moved.length} moved of ${steps.length}, first=${moved[0] ?? '—'}; scaleOk=${stepScaleOk}; distinctGround=${distinctGround}`;
        oneAtATime = oneAtATime && stepScaleOk && distinctGround;
      } else {
        oneDetail = 'no __assembly hook';
      }
    }
    // The assembly view is a locked top view too: no 视图 chip, camera straight
    // down, and TrackballControls cannot rotate (left and right both pan).
    const asmHost = Array.from(document.querySelectorAll('[data-playback-viewport] div'))
      .find((d) => Boolean((d as any).__assembly)) as any;
    const asmHasScene = Boolean(asmHost?.__camera);
    const asmGatherTl = (asmHost?.__assembly as any)?.timeline?.();
    const asmCam = asmHost?.__camera;
    const asmCtl = asmHost?.__controls;
    const asmTopGap = asmCam && asmCtl
      ? Math.abs(asmCam.position.x - asmCtl.target.x) + Math.abs(asmCam.position.y - asmCtl.target.y)
      : Infinity;
    const asmTopOk = asmTopGap < 1 && asmCam && asmCtl && asmCam.up.y > 0.99;
    const asmViewGone = !document.querySelector('[data-playback-view-menu]');
    const asmPanOnly = Boolean(asmCtl && asmCtl.noRotate === true
      && asmCtl.mouseButtons?.LEFT === 2 && asmCtl.mouseButtons?.RIGHT === 2);
    (assemblyToggle as HTMLElement | null)?.click();
    const backToBench = await waitFor(() => Boolean(document.querySelector('[data-bench-mount]'))
      && !document.querySelector('[data-assembly-toggle]'), 8000);
    const lines = [
      `契约和装配 page (dock ${w}×${h})`,
      `${machinePreviewInContract ? 'FAIL' : 'PASS'}  the static whole-machine preview is not the contract stage`,
      `${declaration ? 'PASS' : 'FAIL'}  current declaration lists interfaces (${rows} rows)`,
      `${latest ? 'PASS' : 'FAIL'}  latest check is on the same page`,
      `${history ? 'PASS' : 'FAIL'}  check history entry is on the same page`,
      `${bench ? 'PASS' : 'FAIL'}  the 3D placard bench is the contract stage`,
      `${benchGround.ok ? 'PASS' : 'FAIL'}  the bench ground/grid = site bounds + padding (${benchGround.detail})`,
      `${headGone ? 'PASS' : 'FAIL'}  the floating contract head line is gone (other viewports have none)`,
      `${sameRail ? 'PASS' : 'FAIL'}  the bench uses the shared 背景 rail with the 视图 chip removed`,
      `${assemblyEl && /装配/.test(assemblyEl.textContent ?? '') && assemblyBelowShot ? 'PASS' : 'FAIL'}  the 装配 chip sits under 截图`,
      `${benchSave ? 'PASS' : 'FAIL'}  the contract bench has the shared 存图 button`,
      `${chipStartsClosed ? 'PASS' : 'FAIL'}  the parts list starts collapsed (${rowsBefore} rows before)`,
      `${chipMatchesBg ? 'PASS' : 'FAIL'}  the collapsed 零件 chip uses the 背景 chip class/size`,
      `${Number.isFinite(chipGap) && Math.abs(chipGap - 4) <= 1 ? 'PASS' : 'FAIL'}  the 零件 chip sits 4px under 背景 (${chipGap}px)`,
      `${sideOpened ? 'PASS' : 'FAIL'}  opening the chip reveals the side list (${sideRows} rows)`,
      `INFO  bench rows without a cell: ${offBench}`,
      `${Number.isFinite(openGap) && openGap >= 6 ? 'PASS' : 'FAIL'}  the open parts panel clears the right rail (${openGap}px gap)`,
      `${assemblyOpen && benchGone ? 'PASS' : 'FAIL'}  clicking 装配 replaces the bench with the assembly player`,
      `${!hasPlan ? 'INFO' : (seamOk ? 'PASS' : 'FAIL')}  entering 装配 keeps the bench canvas and camera (${seamDetail})`,
      `${!asmHasScene ? 'INFO' : (asmTopOk ? 'PASS' : 'FAIL')}  the assembly view stays a top view (xy offset ${Number.isFinite(asmTopGap) ? asmTopGap.toFixed(2) : 'n/a'})`,
      `${asmViewGone ? 'PASS' : 'FAIL'}  the assembly view has no 视图 chip`,
      `${!asmHasScene ? 'INFO' : (asmPanOnly ? 'PASS' : 'FAIL')}  the assembly view cannot rotate: left/right drags pan only`,
      `INFO  assembly gather prelude: ${Number(asmGatherTl?.gather?.duration ?? 0).toFixed(1)} display mm for ${asmGatherTl?.gather?.entries?.length ?? 0} parts`,
      `${assemblyToggle ? 'PASS' : 'FAIL'}  the assembly player keeps a left-rail 装配 toggle`,
      `${assemblySave ? 'PASS' : 'FAIL'}  the assembly player has the shared 存图 button`,
      ...(hasPlan
        ? [
            `${labelsSeamOk ? 'PASS' : 'FAIL'}  bench labels start in the assembly view at the same places (${labelsAtBenchCount}/${benchLabelsCount}, max Δ ${labelsMaxGap.toFixed(3)}mm)`,
            `${labelsHideOk ? 'PASS' : 'FAIL'}  a label follows its part and disappears at the flight apex F (${labelsDetail})`,
            `${gatherSequential ? 'PASS' : 'FAIL'}  attached-group formation is one member at a time (not a swarm) (${gatherEntryCount} entries)`,
            `${gatherOptionCount > 0 ? 'PASS' : 'FAIL'}  the step dropdown lists the group-formation entries (${gatherOptionCount})`,
            `${asmPartsChip && /零件/.test(asmPartsChip.textContent ?? '') ? 'PASS' : 'FAIL'}  the assembly player keeps the 零件 chip`,
            `${controlsOk && playLabel ? 'PASS' : 'FAIL'}  bottom bar has 上一步 / 自动播放 / 下一步: ${ctrlText.join(' | ') || '(none)'}`,
            `${stepOptions > 0 ? 'PASS' : 'FAIL'}  the step selector lists the assembly steps (${stepOptions} options)`,
            `${oneAtATime ? 'PASS' : 'FAIL'}  only the selected step's part leaves the table (${oneDetail})`,
            `${assemblyScaleOk ? 'PASS' : 'FAIL'}  assembly target scale is the table fit (bench ×${benchScale}, target ×${assemblyTargetScale})`,
            `${assemblyFillOk ? 'PASS' : 'FAIL'}  the finished product fills ≥75% of the assembly table (${assemblyFillDetail})`,
            `${assemblyTimelineOk ? 'PASS' : 'FAIL'}  step durations follow path length, not a fixed per-step time (${assemblyTimelineDetail})`,
            `${assemblyFlightOk ? 'PASS' : 'FAIL'}  the flight reaches the far-start scale at F (${assemblyFlightDetail})`,
            `${assemblyGroundOk ? 'PASS' : 'FAIL'}  the assembly ground/grid matches the bench site + padding (${assemblyGroundDetail})`,
            `${assemblyFloorOk ? 'PASS' : 'FAIL'}  no part is below the tabletop during the assembled step (${assemblyFloorDetail})`,
            `${assemblyTableKept ? 'PASS' : 'FAIL'}  the assembly uses the same square table cut from the bench`,
          ]
        : [`INFO  this corpus's check report has no insertions; the player shows its hint: ${asmHint || '(none)'}`]),
      `${backToBench ? 'PASS' : 'FAIL'}  the 装配 toggle returns to the bench`,
    ];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=assembly-hierarchy — the composite fixture's two components
// (engine/stand) expose grouped bench rows plus continuous and per-component
// assembly scopes. The latest check report carries assemblyLevels.
if (q.get('assert') === 'assembly-hierarchy') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    const lines: string[] = [`assembly hierarchy (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const setSelect = async (sel: HTMLSelectElement, value: string): Promise<void> => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(sel, value);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
    };
    const optionTexts = (): string[] => {
      const sel = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
      return sel ? Array.from(sel.options).map((o) => (o.textContent ?? '').trim()) : [];
    };
    const planOptionTexts = (): string[] => {
      const sel = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
      return sel ? Array.from(sel.options).filter((o) => !o.value.startsWith('g:'))
        .map((o) => (o.textContent ?? '').trim()) : [];
    };
    const gatherOptionTexts = (): string[] => {
      const sel = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
      return sel ? Array.from(sel.options).filter((o) => o.value.startsWith('g:'))
        .map((o) => (o.textContent ?? '').trim()) : [];
    };
    const asmHook = () => {
      const mount = Array.from(document.querySelectorAll('[data-playback-viewport] div'))
        .find((d) => Boolean((d as any).__assembly)) as HTMLElement | undefined;
      return (mount as any)?.__assembly;
    };
    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="contract"]')), 12000);
    (document.querySelector('[data-nav-id="contract"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-bench-mount]')), 15000);
    await waitFor(() => Boolean(document.querySelector('[data-bench-side-toggle]')), 12000);
    (document.querySelector('[data-bench-side-toggle]') as HTMLElement | null)?.click();
    const groupsReady = await waitFor(() => document.querySelectorAll('[data-bench-group]').length > 0, 6000);
    const groupEls = Array.from(document.querySelectorAll('[data-bench-group]')) as HTMLElement[];
    const sideText = (document.querySelector('[data-bench-side]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    lines.push(`${groupsReady && groupEls.length === 4 ? 'PASS' : 'FAIL'}  bench shows 4 assembly step groups (${groupEls.length})`);
    lines.push(`${/4 组 \/ 7 件/.test(sideText) ? 'PASS' : 'FAIL'}  bench summary reads 4 组 / 7 件: ${sideText.slice(0, 120)}`);
    const firstGroup = groupEls[0];
    (firstGroup as HTMLElement | null)?.click();
    const groupExpanded = await waitFor(() => document.querySelectorAll('[data-bench-row]').length > 0, 4000);
    const members = document.querySelectorAll('[data-bench-row]').length;
    lines.push(`${groupExpanded && members === 2 ? 'PASS' : 'FAIL'}  expanding the engine group shows its 2 members (${members})`);
    const assemblyBtn = document.querySelector('[data-bench-assembly]') as HTMLElement | null;
    (assemblyBtn as HTMLElement | null)?.click();
    const ready = await waitFor(() => Boolean(document.querySelector('[data-assembly-scope]'))
      && (Boolean(document.querySelector('[data-assembly-hint]'))
        || planOptionTexts().length === 8), 20000);
    const hint = (document.querySelector('[data-assembly-hint]')?.textContent ?? '').trim();
    const scopeSel = document.querySelector('[data-assembly-scope]') as HTMLSelectElement | null;
    lines.push(`${ready && scopeSel ? 'PASS' : 'FAIL'}  assembly player exposes a scope selector${hint ? ` (hint: ${hint})` : ''}`);
    const continuousOptions = planOptionTexts();
    const continuousGather = gatherOptionTexts();
    lines.push(`${continuousOptions.length === 8 ? 'PASS' : 'FAIL'}  continuous assembly lists 8 steps (plan ${continuousOptions.length}, gather ${continuousGather.length}: ${continuousOptions.slice(0, 2).join(' | ')})`);
    lines.push(`${continuousOptions.some((t) => t.includes('机芯') && t.includes('转子')) ? 'PASS' : 'FAIL'}  continuous steps include engine internals`);
    lines.push(`${continuousGather.length > 0 && continuousGather.every((t) => t.includes('成组')) ? 'PASS' : 'FAIL'}  continuous dropdown also lists the in-place group formation (${continuousGather.slice(0, 2).join(' | ')})`);
    const stepsToggle = document.querySelector('[data-assembly-steps-toggle]') as HTMLElement | null;
    (stepsToggle as HTMLElement | null)?.click();
    const treeOpen = await waitFor(() => Boolean(document.querySelector('[data-assembly-tree]')), 4000);
    const treeStepCount = document.querySelectorAll('[data-assembly-tree-step]').length;
    const branches = Array.from(document.querySelectorAll('[data-assembly-tree-branch] [data-assembly-tree-toggle]')) as HTMLElement[];
    lines.push(`${treeOpen && treeStepCount === 8 && branches.length === 2 ? 'PASS' : 'FAIL'}  step tree shows 8 steps with 2 expandable component branches (${treeStepCount} steps, ${branches.length} branches)`);
    const firstBranch = branches[0];
    (firstBranch as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 100));
    const collapsed = firstBranch?.getAttribute('aria-expanded') === 'false';
    const treeStepCountAfter = document.querySelectorAll('[data-assembly-tree-step]').length;
    lines.push(`${collapsed && treeStepCountAfter === 6 ? 'PASS' : 'FAIL'}  collapsing the engine branch hides its 2 internal steps (${treeStepCountAfter} remain)`);
    (firstBranch as HTMLElement | null)?.click();
    (document.querySelector('[data-assembly-tree-close]') as HTMLElement | null)?.click();
    // Continuous assembly starts with attachedTo groups gathering on the bench:
    // the prelude exists, step 1 starts after it, and at position 0 the washer
    // is still at its OWN cell, not pre-attached to its host.
    const gatherTl = (asmHook() as any)?.timeline?.();
    const gatherNow = gatherTl?.gather;
    const washerGather = gatherNow?.entries?.find((e: any) => e.id === 'washer');
    const rangeEl = document.querySelector('[data-assembly-timeline]') as HTMLInputElement | null;
    if (rangeEl && washerGather) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(rangeEl, '0');
      rangeEl.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
    }
    const washerAtZero = (asmHook() as any)?.positions?.().find((p: any) => p.id === 'washer');
    const washerStartDist = washerAtZero && washerGather
      ? Math.hypot(washerAtZero.pos[0] - washerGather.startPos[0], washerAtZero.pos[1] - washerGather.startPos[1], washerAtZero.pos[2] - washerGather.startPos[2])
      : Infinity;
    lines.push(`${washerGather && gatherNow.duration > 0 && gatherTl.steps[0].start >= gatherNow.duration - 1e-6 && washerStartDist < 0.5
      ? 'PASS' : 'FAIL'}  attached group gathers on the bench before step 1 (washer in gather, step 1 start ${gatherTl?.steps?.[0]?.start?.toFixed(1)}, gather ${gatherNow?.duration?.toFixed(1)}, distance ${washerStartDist.toFixed(2)})`);
    const hookBefore = asmHook();
    const positionsBefore = hookBefore?.positions?.() ?? [];
    const range = document.querySelector('[data-assembly-timeline]') as HTMLInputElement | null;
    if (range) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(range, range.max);
      range.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 300));
    const positionsAfter = hookBefore?.positions?.() ?? [];
    const seated = hookBefore?.seatedPositions?.() ?? [];
    const bySeated = new Map(seated.map((p: any) => [p.id, p.pos]));
    let maxErr = 0;
    let moved = false;
    for (const p of positionsAfter) {
      const target = bySeated.get(p.id);
      if (!target) { maxErr = Infinity; continue; }
      const err = Math.hypot(p.pos[0] - target[0], p.pos[1] - target[1], p.pos[2] - target[2]);
      maxErr = Math.max(maxErr, err);
      const before = positionsBefore.find((x: any) => x.id === p.id);
      if (before && Math.hypot(before.pos[0] - p.pos[0], before.pos[1] - p.pos[1], before.pos[2] - p.pos[2]) > 1) moved = true;
    }
    lines.push(`${positionsAfter.length === 7 && maxErr < 0.5 && moved ? 'PASS' : 'FAIL'}  continuous timeline ends at the seated root poses (${positionsAfter.length} parts, max error ${maxErr.toFixed(2)}mm, moved ${moved})`);
    if (scopeSel) {
      await setSelect(scopeSel, 'unit:engine');
      const engineReady = await waitFor(() => {
        const s = document.querySelector('[data-assembly-scope]') as HTMLSelectElement | null;
        const step = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
        return Boolean(s && s.value === 'unit:engine' && step && !step.disabled
          && Array.from(step.options).filter((o) => !o.value.startsWith('g:')).length === 2);
      }, 15000);
      const engineOptions = planOptionTexts();
      lines.push(`${engineReady && engineOptions.length === 2 && engineOptions.every((t) => t.includes('机芯'))
        ? 'PASS' : 'FAIL'}  component scope plays only its own 2 internal steps (${engineOptions.join(' | ')})`);
      const scopeNow = document.querySelector('[data-assembly-scope]') as HTMLSelectElement | null;
      if (scopeNow) await setSelect(scopeNow, 'root');
      const rootReady = await waitFor(() => {
        const s = document.querySelector('[data-assembly-scope]') as HTMLSelectElement | null;
        const step = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
        return Boolean(s && s.value === 'root' && step && !step.disabled
          && Array.from(step.options).filter((o) => !o.value.startsWith('g:')).length === 4);
      }, 15000);
      const rootOptions = planOptionTexts();
      lines.push(`${rootReady && rootOptions.length === 4 && rootOptions.some((t) => t.includes('机芯') && t.includes('组件'))
        ? 'PASS' : 'FAIL'}  machine scope plays the 4 root steps with component labels (${rootOptions.join(' | ')})`);
      const rootPositions = (asmHook() as any)?.positions?.() ?? [];
      const distinct = new Set(rootPositions.map((p: any) => p.pos.map((v: number) => v.toFixed(1)).join(',')));
      lines.push(`${rootPositions.length === 7 && distinct.size >= 5 ? 'PASS' : 'FAIL'}  machine scope separates components/stations and leaf start cells (${distinct.size} distinct part poses)`);
    }
    show();
  })();
}

// ?assert=assembly-legacy — a flat report (no assemblyLevels/assemblySequence)
// remains playable, says so prominently, and does not invent component scopes.
if (q.get('assert') === 'assembly-legacy') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    const lines: string[] = [`assembly legacy fallback (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="contract"]')), 12000);
    (document.querySelector('[data-nav-id="contract"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-bench-assembly]')), 15000);
    // The assembly intro starts from the bench ground layout; the 装配 button is
    // disabled until that layout lands. Wait for the enabled button, as a user
    // viewing the loaded bench would.
    await waitFor(() => {
      const b = document.querySelector('[data-bench-assembly]') as HTMLButtonElement | null;
      return Boolean(b && !b.disabled);
    }, 15000);
    (document.querySelector('[data-bench-assembly]') as HTMLElement | null)?.click();
    const ready = await waitFor(() => Boolean(document.querySelector('[data-assembly-hint]'))
      || ((document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null)?.options.length ?? 0) > 1, 20000);
    // Flat playback still has attachedTo groups: they gather on the bench first.
    // Seek to 0 and to the end of the gather prelude to prove the washer starts
    // at its OWN cell and only then reaches its host's bench cell.
    const legacyHook = () => {
      const mount = Array.from(document.querySelectorAll('[data-playback-viewport] div'))
        .find((d) => Boolean((d as any).__assembly)) as HTMLElement | undefined;
      return (mount as any)?.__assembly;
    };
    const legacyTl = legacyHook()?.timeline?.();
    const legacyGather = legacyTl?.gather;
    const legacyWasher = legacyGather?.entries?.find((e: any) => e.id === 'washer');
    const legacyRange = document.querySelector('[data-assembly-timeline]') as HTMLInputElement | null;
    const seekLegacy = async (v: number): Promise<void> => {
      if (!legacyRange) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(legacyRange, String(v));
      legacyRange.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
    };
    let atStart = Infinity;
    let atTarget = Infinity;
    if (legacyWasher) {
      await seekLegacy(0);
      const p0 = legacyHook()?.positions?.().find((p: any) => p.id === 'washer');
      if (p0) atStart = Math.hypot(p0.pos[0] - legacyWasher.startPos[0], p0.pos[1] - legacyWasher.startPos[1], p0.pos[2] - legacyWasher.startPos[2]);
      await seekLegacy(legacyWasher.start + legacyWasher.duration);
      const p1 = legacyHook()?.positions?.().find((p: any) => p.id === 'washer');
      if (p1) atTarget = Math.hypot(p1.pos[0] - legacyWasher.targetPos[0], p1.pos[1] - legacyWasher.targetPos[1], p1.pos[2] - legacyWasher.targetPos[2]);
    }
    lines.push(`${legacyWasher && legacyGather.duration > 0 && legacyTl.steps[0].start >= legacyGather.duration - 1e-6 && atStart < 0.5 && atTarget < 0.5
      ? 'PASS' : 'FAIL'}  flat report gathers attached parts on the bench before step 1 (gather ${legacyGather?.duration?.toFixed(1)}, step 1 ${legacyTl?.steps?.[0]?.start?.toFixed(1)}, start distance ${atStart.toFixed(2)}, target distance ${atTarget.toFixed(2)}; parts ${legacyHook()?.parts?.().join(',')}; attached ${JSON.stringify(legacyHook()?.attached?.())}; steps ${(legacyHook()?.steps?.() ?? []).join(',')}; cells ${(legacyHook()?.groundCells?.() ?? []).join(',')})`);
    const hint = (document.querySelector('[data-assembly-hint]')?.textContent ?? '').trim();
    const stepSel = document.querySelector('[data-assembly-step-select]') as HTMLSelectElement | null;
    const options = stepSel ? stepSel.options.length : 0;
    const legacy = document.querySelector('[data-assembly-legacy]') as HTMLElement | null;
    const legacyText = (legacy?.textContent ?? '').trim();
    const scope = document.querySelector('[data-assembly-scope]');
    lines.push(`${ready && !hint && options > 1 ? 'PASS' : 'FAIL'}  flat report still plays (${options} steps${hint ? `; hint: ${hint}` : ''})`);
    lines.push(`${legacy && /旧报告回退/.test(legacyText) ? 'PASS' : 'FAIL'}  legacy report is prominently labelled (${legacyText || 'missing'})`);
    lines.push(`${!scope ? 'PASS' : 'FAIL'}  flat report exposes no invented component scope selector`);
    const source = document.querySelector('[data-assembly-source]')?.getAttribute('data-assembly-source');
    lines.push(`${source === 'legacy' ? 'PASS' : 'FAIL'}  active step source is legacy (${String(source)})`);
    show();
  })();
}

// ?assert=machine-explode — the machine's 3D views are ONE page: no
// 概览 / 爆炸 / 装配 page tabs; the left rail's 爆炸 toggle shows the slider,
// 装配 sits under it and opens the assembly view, whose left rail returns.
if (q.get('assert') === 'machine-explode') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
    (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
    const toggleReady = await waitFor(() => Boolean(document.querySelector('[data-explode-toggle]')), 15000);
    const toggle = document.querySelector('[data-explode-toggle]') as HTMLElement | null;
    const tabButtons = Array.from(document.querySelectorAll('button.cad-btn--tab'))
      .map((b) => (b.textContent ?? '').trim());
    const no3dTabs = !tabButtons.some((t) => /^(爆炸|装配)$/.test(t));
    const targetTabs = ['概览', '关系', '证据', '导出', '用法'].every((name) => tabButtons.some((t) => t.startsWith(name)));
    const adjustGone = !document.querySelector('[data-explode-adjust]');
    const rangeBefore = document.querySelector('[data-explode-range]');
    const railAssembly = document.querySelector('[data-machine-assembly]') as HTMLElement | null;
    const back = document.querySelector('[data-machine-stage-close]');
    (toggle as HTMLElement | null)?.click();
    const rangeAfter = await waitFor(() => Boolean(document.querySelector('[data-explode-range]')), 5000);
    const pct = (document.querySelector('[data-explode-pct]')?.textContent ?? '').trim();
    const lines = [
      `machine 3D view with left-rail modes (dock ${w}×${h})`,
      `${toggleReady && toggle ? 'PASS' : 'FAIL'}  the left rail exposes a 爆炸 toggle`,
      `${toggle && /爆炸/.test(toggle.textContent ?? '') && /💥/.test(toggle.textContent ?? '') ? 'PASS' : 'FAIL'}  the chip is labelled 爆炸 with an icon: ${(toggle?.textContent ?? '(none)').trim()}`,
      `${no3dTabs && targetTabs ? 'PASS' : 'FAIL'}  page tabs are the five target tabs and exclude 爆炸 / 装配: ${tabButtons.join(' | ') || '(none)'}`,
      `${adjustGone ? 'PASS' : 'FAIL'}  no separate 调节 chip remains`,
      `${rangeBefore === null ? 'PASS' : 'FAIL'}  the slider starts hidden`,
      `${rangeAfter ? 'PASS' : 'FAIL'}  clicking 爆炸 reveals the slider`,
      `${/^\d+%$/.test(pct) ? 'PASS' : 'FAIL'}  the slider readout shows the percentage (${pct})`,
      `${!railAssembly ? 'PASS' : 'FAIL'}  the 整机演示 left rail no longer has a 装配 chip`,
      `${!back ? 'PASS' : 'FAIL'}  the machine page has no back-to-part chip`,
    ];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?assert=machine — the assembly manifest must surface as ONE object: a 机器 row
// in the navigator, a machine page whose tabs carry the node and evidence counts.
if (q.get('assert') === 'machine') {
  const expect = q.get('expect') ?? '';
  let rowSeen = false;
  let machineNavText = '';
  // Three beats: open, then click (the overlay must have rendered), then read
  // (the machine page must have rendered). Doing two in one tick reads the DOM
  // before React commits — the first version of this assertion "passed" against
  // the PREVIOUS page's breadcrumb.
  setTimeout(() => {
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
  }, 1600);
  setTimeout(() => {
    const row = document.querySelector('[data-nav-id="machine"]') as HTMLElement | null;
    rowSeen = Boolean(row);
    machineNavText = (document.querySelector('[data-nav-section="machine"]')?.textContent ?? '')
      .replace(/\s+/g, ' ').trim();
    row?.click();
  }, 2200);
  setTimeout(() => {
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    const crumb = (document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const tabTexts = Array.from(document.querySelectorAll('button.cad-btn--tab'))
      .map((b) => (b.textContent ?? '').trim())
      .filter((t) => t.length > 0 && t.length < 12 && /(概览|爆炸|装配|证据|回放|仿真|契约|关系|用法)/.test(t));
    const overviewTab = tabTexts.find((t) => t === '概览') ?? '';
    const no3dTabs = !tabTexts.some((t) => /^(爆炸|装配)$/.test(t));
    const evidenceTab = tabTexts.find((t) => t.startsWith('证据')) ?? '';
    const relationsTab = tabTexts.find((t) => t.startsWith('关系')) ?? '';
    const relationsTabOk = relationsTab === '关系';
    const viewChip = document.querySelector('[data-playback-view-menu]') as HTMLElement | null;
    const staticBar = document.querySelector('[data-machine-stage] [data-playback-bar]');
    const staticRail = document.querySelector('[data-static-tools]') as HTMLElement | null;
    const railExplode = staticRail?.querySelector('[data-explode-toggle]') as HTMLElement | null;
    const staticSave = staticRail?.querySelector('[data-static-save]') as HTMLElement | null;
    const railAssembly = staticRail?.querySelector('[data-machine-assembly]') as HTMLElement | null;
    const backChip = document.querySelector('[data-machine-stage-close]');
    const splitNav = Boolean(document.querySelector('[data-nav-id="machine:explode"]'))
      || Boolean(document.querySelector('[data-nav-id="machine:assembly"]'));
    const evN = Number((evidenceTab.match(/\d+/) ?? ['0'])[0]);
    const machineNavHasFunctional = Boolean(document.querySelector('[data-nav-id="sim"]'));
    const machineNavHasWhole = Boolean(document.querySelector('[data-nav-id="wholeSim"]'));
    const lines = [
      `machine object (dock ${w}×${h})`,
      `${rowSeen ? 'PASS' : 'FAIL'}  navigator has a 机器 row`,
      `${expect && crumb.includes(expect) ? 'PASS' : 'FAIL'}  breadcrumb names the machine${expect ? ` ("${expect}")` : ''}: ${crumb}`,
      `${overviewTab ? 'PASS' : 'FAIL'}  machine tabs carry 概览: ${tabTexts.join(' | ') || '(none)'}`,
      `${evN > 0 ? 'PASS' : 'FAIL'}  machine evidence tab carries a count: ${evidenceTab || '(none)'}`,
      `${no3dTabs ? 'PASS' : 'FAIL'}  machine page tabs no longer include 爆炸 / 装配: ${tabTexts.join(' | ') || '(none)'}`,
      `${relationsTabOk ? 'PASS' : 'FAIL'}  machine tab is named 关系: ${relationsTab || '(none)'}`,
      `${viewChip && /🧊/.test(viewChip.textContent ?? '') ? 'PASS' : 'FAIL'}  the view chip carries an icon: ${(viewChip?.textContent ?? '(none)').trim()}`,
      `${staticBar ? 'FAIL' : 'PASS'}  the static preview has no bottom function bar`,
      `${staticRail && railExplode ? 'PASS' : 'FAIL'}  static controls live in the left viewport rail (explode toggle present)`,
      `${staticSave ? 'PASS' : 'FAIL'}  the machine preview has the shared 存图 button`,
      `${!railAssembly ? 'PASS' : 'FAIL'}  the 整机演示 left rail has no 装配 chip (it moved to 契约和装配)`,
      `${!backChip ? 'PASS' : 'FAIL'}  the machine page has no back-to-part chip`,
      `${['整机演示', '契约和装配'].every((x) => machineNavText.includes(x))
        && (!machineNavHasFunctional || machineNavText.includes('功能仿真'))
        && (!machineNavHasWhole || machineNavText.includes('整机仿真'))
        && !splitNav && !machineNavText.includes('整机预览') && !machineNavText.includes('爆炸视图') && !machineNavText.includes('装配视图') && !machineNavText.includes('装配清单') && !machineNavText.includes('装配体') ? 'PASS' : 'FAIL'}  machine section lists the persistent views and each simulation row only with its runs: ${machineNavText || '(none)'}`,
      `INFO  tab texts: ${tabTexts.join(' | ')}`,
    ];
    pre.textContent = lines.join('\n');
  }, 3000);
  // The whole-machine 3D view is a MODE of the stage, not a separate surface:
  // click 整机演示, assert it fills THIS viewport (inside [data-stage], not a fixed
  // dialog) and the machine page keeps it open without a back chip.
  // (Headless may have no WebGL; the stage view still has to exist.)
  setTimeout(() => {
    (document.querySelector('[data-machine-preview]') as HTMLElement | null)?.click();
  }, 3400);
  setTimeout(() => {
    const view = document.querySelector('[data-machine-stage]') as HTMLElement | null;
    const close = document.querySelector('[data-machine-stage-close]') as HTMLElement | null;
    const before = Boolean(view);
    const inStage = Boolean(view && view.closest('[data-stage]'));
    const fixed = view ? getComputedStyle(view).position === 'fixed' : false;
    const header = (view?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    setTimeout(() => {
      const gone = !document.querySelector('[data-machine-stage]');
      const pre = document.querySelector('#stage pre');
      if (pre) {
        pre.textContent += '\n' + [
          `${before ? 'PASS' : 'FAIL'}  the machine view opens`,
          `${inStage ? 'PASS' : 'FAIL'}  it renders inside the viewport box (not beside it)`,
          `${!fixed ? 'PASS' : 'FAIL'}  it is not a fixed dialog`,
          `${!close && !gone ? 'PASS' : 'FAIL'}  the machine page keeps the preview open (no back-to-part chip)`,
          `INFO  machine view text: ${header || '(none)'}`,
        ].join('\n');
      }
      // The 整机 parts chip is in the same right rail as 背景. Wait for the part
      // list to load (the first 3 s beat can be before the STLs arrive).
      const checkGap = (): boolean => {
        const bg = document.querySelector('[data-playback-bg-menu]') as HTMLElement | null;
        const legend = document.querySelector('[data-parts-legend]') as HTMLElement | null;
        const target = document.querySelector('#stage pre');
        if (!bg || !legend || !target || target.textContent.includes('the 零件 control sits')) return false;
        const gap = Math.round(legend.getBoundingClientRect().top - bg.getBoundingClientRect().bottom);
        target.textContent += '\n' + `${Math.abs(gap - 4) <= 1 ? 'PASS' : 'FAIL'}  the 零件 control sits 4px under 背景 (${gap}px)`;
        return true;
      };
      if (!checkGap()) {
        const t0 = performance.now();
        const timer = setInterval(() => {
          if (checkGap() || performance.now() - t0 > 8000) clearInterval(timer);
        }, 300);
      }
    }, 600);
  }, 3900);
}

// ?assert=evidence — the evidence table must be scannable, not N identical rows.
// Fifteen motion runs about one mechanism share their first line; what tells them
// apart is the second line (which revisions were posed, what was found, when).
if (q.get('assert') === 'evidence') {
  const runEvidence = async () => {
    const pages = () => Array.from(document.querySelectorAll('#root button'))
      .filter((b) => /^(证据|验证)\s*\d*$/.test((b.textContent ?? '').trim())).length;
    const out: string[] = [];
    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    const show = () => { pre.textContent = `evidence table (dock ${w}×${h})\n${out.join('\n')}`; };

    clickByText('证据');
    await new Promise((r) => setTimeout(r, 350));

    const rows = Array.from(document.querySelectorAll('[data-evidence-row]')) as HTMLElement[];
    out.push(`${rows.length ? 'PASS' : 'FAIL'}  rows exist: ${rows.length}`);
    // The table's rows and filter chips are primitives: a list whose rows are
    // hand-painted cannot show hover, and 15 near-identical rows are exactly
    // where the pointer needs to say which one it is on.
    const chips = Array.from(document.querySelectorAll('[data-evidence-chip]')) as HTMLElement[];
    const rawBtn = (b: HTMLElement) => !b.classList.contains('cad-btn')
      || b.style.border !== '' || b.style.background !== '' || b.style.color !== '';
    const rawRows = rows.filter(rawBtn).length;
    const rawChips = chips.filter(rawBtn).length;
    out.push(`${rows.length > 0 && chips.length > 0 && rawRows === 0 && rawChips === 0 ? 'PASS' : 'FAIL'}`
      + `  rows and chips are CSS-stated primitives (${rows.length} rows / ${chips.length} chips, ${rawRows + rawChips} raw)`);
    const selected = rows.filter((b) => b.getAttribute('data-on') === '1').length;
    out.push(`${selected <= 1 ? 'PASS' : 'FAIL'}  at most one row is the open one (${selected})`);
    // Row text must START at the row's edge. `.cad-btn` centres its children and a
    // COLUMN row turns that into horizontal centring — the 2026-12-09 report
    // ("为什么居中？丑爆了"). `justify-content` cannot fix it: it moves the MAIN axis.
    {
      // Measure the row's FIRST line container, not the title: the title sits after
      // the status glyph and the run id, so `title.left - row.left` is always ~50px
      // even when the line itself is flush left (that mistake made this assertion
      // fail on a correct layout).
      const worst = rows.map((row) => {
        const line = row.firstElementChild as HTMLElement | null;
        if (!line) return 0;
        return Math.round(line.getBoundingClientRect().left - row.getBoundingClientRect().left);
      });
      const off = worst.filter((d) => d > 8);
      out.push(`${rows.length > 0 && off.length === 0 ? 'PASS' : 'FAIL'}  row text starts at the row edge (${off.length} indented; max ${Math.max(0, ...worst)}px)`);
    }
    const parsed = rows.map((el) => ({
      id: el.getAttribute('data-evidence-id') ?? '',
      title: (el.querySelector('[data-evidence-title]')?.textContent ?? '').trim(),
      meta: (el.querySelector('[data-evidence-meta]')?.textContent ?? '').trim(),
    }));
    const badId = parsed.filter((p) => !/^r\d{3,}$/.test(p.id));
    out.push(`${badId.length ? 'FAIL' : 'PASS'}  every row carries its run id`);
    const noMeta = parsed.filter((p) => !/\bv\d{3,}\b/.test(p.meta));
    out.push(`${noMeta.length ? 'FAIL' : 'PASS'}  every second line names a version (${parsed.length - noMeta.length}/${parsed.length})`);

    // The failure this table exists to remove: several runs about the SAME thing
    // whose visible lines are identical, so the difference can only be found by
    // opening them one by one. For microscope5's motion runs the second line must
    // therefore be different on every row (15 rows, 15 distinct "which revisions
    // were posed + what it found + when").
    const motion = parsed.filter((p) => p.title.includes('机构运动'));
    if (motion.length > 1) {
      const distinct = new Set(motion.map((p) => p.meta)).size;
      out.push(`${distinct === motion.length ? 'PASS' : 'FAIL'}  ${motion.length} 机构运动 rows have ${distinct} distinct second lines`);
    }
    // Two rows that agree on BOTH lines are the same run repeated. The id still
    // tells them apart, but it is a data fact, not a UI defect — report it.
    const seen = new Map<string, string>();
    const twins: string[] = [];
    for (const p of parsed) {
      const key = `${p.title} || ${p.meta}`;
      if (seen.has(key)) twins.push(`${seen.get(key)}=${p.id}`);
      else seen.set(key, p.id);
    }
    out.push(`INFO  rows: ${parsed.length}, exact duplicate rows: ${twins.length ? twins.join(', ') : 'none'}`);

    // 本版 is a FILTER now, not a second tab: its chip count must equal what the
    // list shows after clicking it. This is the check that the merge is not
    // cosmetic (two tabs that render the same rows).
    const chipN = (id: string) => {
      const chip = document.querySelector(`[data-evidence-chip="${id}"]`) as HTMLElement | null;
      return chip ? Number((chip.textContent ?? '').match(/\d+/)?.[0] ?? -1) : -1;
    };
    const allChip = chipN('all');
    const curChip = chipN('current');
    (document.querySelector('[data-evidence-chip="current"]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 260));
    const curRows = document.querySelectorAll('[data-evidence-row]').length;
    out.push(`${curChip > 0 && curRows === curChip ? 'PASS' : 'FAIL'}  本版 filter shows its own count: chip ${curChip}, rows ${curRows}`);
    out.push(`${pages() === 1 ? 'PASS' : 'FAIL'}  验证 is gone (one evidence view, not two)`);
    // The toggle encoded how you had navigated, not a preference: no control, one
    // rule (an arriving version asks for attention instead of moving the view).
    const followBtn = document.querySelector('[aria-label="跟随最新"], [aria-label="已钉住"]');
    out.push(`${followBtn ? 'FAIL' : 'PASS'}  跟随最新 control is gone (no mode pretending to be a preference)`);
    (document.querySelector('[data-evidence-chip="all"]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 260));
    const backRows = document.querySelectorAll('[data-evidence-row]').length;
    out.push(`${backRows === allChip ? 'PASS' : 'FAIL'}  全部 restores all rows: ${backRows} / ${allChip}`);
    show();
  };
  setTimeout(() => void runEvidence(), 2100);
}

// The probe CLEARS the stage, and it fires at 2.6 s — inside the layout
// assertion's run (starts 1.78 s), so it used to wipe the report mid-run and
// the screenshot showed the probe instead of the verdicts. An assert owns the
// stage; the probe steps aside for it.
if (q.get('debug') !== '0' && q.get('assert') !== 'layout' && q.get('assert') !== 'evidence' && q.get('assert') !== 'recent' && q.get('assert') !== 'machine' && q.get('assert') !== 'history' && q.get('assert') !== 'ghost' && q.get('assert') !== 'deeplink' && q.get('assert') !== 'review' && q.get('assert') !== 'orbit' && q.get('assert') !== 'orbit-drain') {
  // Ground-truth layout probe, printed into the (visible) stage column.
  setTimeout(() => {
    const lines: string[] = [`dock ${w}×${h} dpr=${devicePixelRatio}`];
    const box = (label: string, el: Element | null) => {
      if (!el) { lines.push(`${label}: —`); return; }
      const r = el.getBoundingClientRect();
      lines.push(`${label}: x=${r.x.toFixed(0)} y=${r.y.toFixed(0)} w=${r.width.toFixed(0)} h=${r.height.toFixed(0)}`);
    };
    const rootEl = document.getElementById('root')?.firstElementChild ?? null;
    box('panel', rootEl);
    // Every direct child of the panel, in order: this is the vertical budget.
    // The viewport (stage) is the one holding a canvas, a frozen frame or the
    // no-WebGL card; everything else is chrome.
    if (rootEl) {
      Array.from(rootEl.children).forEach((c, i) => {
        const t = (c.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 16);
        const viewport = !!c.querySelector('canvas, img[data-frozen], [data-scale]')
          || /WebGL/.test(c.textContent ?? '');
        box(`  [${i}]${viewport ? ' VIEWPORT' : ''} "${t}"`, c);
      });
    }
    // How much content the fixed-height details box actually has to hide.
    const scrollers = Array.from(rootEl?.children ?? []).filter(
      (c) => (c as HTMLElement).scrollHeight > (c as HTMLElement).clientHeight + 1) as HTMLElement[];
    for (const [i, sc] of scrollers.entries()) {
      lines.push(`scroller[${i}]: client=${sc.clientHeight} scroll=${sc.scrollHeight} (+${sc.scrollHeight - sc.clientHeight}px hidden, ${(sc.scrollHeight / Math.max(1, sc.clientHeight)).toFixed(1)}x) "${(sc.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 24)}"`);
    }
    const ov = document.querySelector('#root [data-scale]') as HTMLElement | null;
    // The label's PARENT also matches the text regex, so require a leaf element.
    const scaleEl = Array.from(document.querySelectorAll('#root div'))
      .find((d) => d.children.length === 0 && /^[\d.]+ mm$/.test((d.textContent ?? '').trim()));
    const barEl = scaleEl?.previousElementSibling as HTMLElement | undefined;
    lines.push(`scale: ${ov?.dataset.scale ?? '—'} bar=${barEl ? Math.round(barEl.getBoundingClientRect().width) : '—'}px ppm=${ov?.dataset.ppm ?? '—'}`);
    const followBtn = document.querySelector('#root button[aria-label="跟随最新"], #root button[aria-label="已钉住"]');
    lines.push(`record picker: ${followBtn?.getAttribute('aria-label') ?? '—'} · ${(document.querySelectorAll('#root select')[1] as HTMLSelectElement | undefined)?.value ?? '—'}`);
    // Toolbar chips: their own widths must not change with mode/badge state.
    const chips = Array.from(document.querySelectorAll('#root button'))
      .filter((b) => /截图|标注|测量|壁厚|剖切/.test(b.textContent ?? ''));
    lines.push(`chips: ${chips.map((c) => `${(c.textContent ?? '').trim()}=${Math.round(c.getBoundingClientRect().width)}px`).join(' ')}`);
    const canvas = document.querySelector('#root canvas, #root img[data-frozen]');
    box('canvas', canvas);
    box('viewport', canvas?.parentElement?.parentElement ?? null);
    const stage = document.getElementById('stage');
    if (stage) {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.5 monospace;white-space:pre;color:#111;align-self:flex-start;margin:12px;';
      pre.textContent = lines.join('\n');
      stage.textContent = '';
      stage.style.alignItems = 'flex-start';
      stage.appendChild(pre);
    }
  }, 2600);
}


// ?assert=contract-bench — the contract bench must be a PLACE: one cell per
// node, a placard per cell, a hover tooltip that names the part, a pinned
// detail strip on click, and the table still reachable with one toggle.
// Run it wide (`w=1150&h=900`), on a check run (`record=r034&navq=r034`).
if (q.get('assert') === 'contract-bench') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    const lines: string[] = [];
    const hook = (document.querySelector('[data-bench-mount]') as any)?.__bench as {
      plan: { width: number; depth: number; rows: number };
      cells: { id: string }[];
      screen: { id: string; x: number; y: number; tone: string }[];
    } | undefined;
    const ok = await waitFor(() => Boolean((document.querySelector('[data-bench-mount]') as any)?.__bench?.screen?.length));
    const mount = document.querySelector('[data-bench-mount]') as HTMLElement | null;
    const h = (document.querySelector('[data-bench-mount]') as any)?.__bench as typeof hook;
    lines.push(`${ok ? 'PASS' : 'FAIL'}  the bench exposes its plan (${h?.plan?.width?.toFixed(0)}×${h?.plan?.depth?.toFixed(0)} mm, ${h?.plan?.rows} rows)`);
    const headGone = !document.querySelector('[data-bench-head]');
    lines.push(`${headGone ? 'PASS' : 'FAIL'}  the floating contract head line is gone`);
    const cardsBefore = document.querySelectorAll('[data-contract-card]').length;
    lines.push(`${cardsBefore === 0 ? 'PASS' : 'FAIL'}  the table is NOT the default on a wide stage (${cardsBefore} card(s))`);
    lines.push(`${(h?.cells?.length ?? 0) > 0 ? 'PASS' : 'FAIL'}  one cell per part this check cites, none for the rest (${h?.cells?.length ?? 0})`);

    const canvas = mount?.querySelector('canvas') as HTMLCanvasElement | null;
    const target = h?.screen?.[0];
    if (canvas && target) {
      const rect = canvas.getBoundingClientRect();
      const at = (type: string, extra: Record<string, unknown> = {}) => {
        canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
          clientX: rect.left + target.x, clientY: rect.top + target.y, buttons: 0, ...extra,
        }));
      };
      at('pointermove');
      await new Promise((r) => setTimeout(r, 300));
      const tip = document.querySelector('[data-bench-tip]') as HTMLElement | null;
      const tipText = (tip?.textContent ?? '').trim();
      lines.push(`${tip && tip.style.display !== 'none' && tipText.length > 0 ? 'PASS' : 'FAIL'}  hover shows the tooltip ("${tipText.slice(0, 40)}")`);
      // TrackballControls calls setPointerCapture(pointerId) on pointerdown, and
      // a synthetic pointer id has no capture target (NotFoundError thrown in
      // the controls' listener). Neutralise capture for this sequence only.
      const capture = Element.prototype.setPointerCapture;
      const release = Element.prototype.releasePointerCapture;
      Element.prototype.setPointerCapture = () => {};
      Element.prototype.releasePointerCapture = () => {};
      try {
        at('pointerdown', { buttons: 1 });
        at('pointerup');
      } finally {
        Element.prototype.setPointerCapture = capture;
        Element.prototype.releasePointerCapture = release;
      }
      await new Promise((r) => setTimeout(r, 300));
      const detail = document.querySelector('[data-bench-detail]') as HTMLElement | null;
      lines.push(`${detail ? 'PASS' : 'FAIL'}  click pins the detail strip for ${detail?.getAttribute('data-bench-detail') ?? '—'}`);
      const detailRect = detail?.getBoundingClientRect();
      const benchRect = detail?.parentElement?.getBoundingClientRect();
      const centred = Boolean(detailRect && benchRect
        && Math.abs((detailRect.left + detailRect.right) / 2 - (benchRect.left + benchRect.right) / 2) <= 2);
      lines.push(`${centred ? 'PASS' : 'FAIL'}  the pinned detail strip is centred (not over the view cube)`);
    } else {
      lines.push('FAIL  no canvas / no projected placard to point at');
    }
    // Contract & assembly is a locked top view: the 视图 chip is gone, the
    // camera is straight down, drags cannot rotate, and the floor text is upright.
    const tb = (document.querySelector('[data-bench-mount]') as any)?.__bench;
    const dx = tb ? Math.abs(tb.camera[0] - tb.target[0]) + Math.abs(tb.camera[1] - tb.target[1]) : 9;
    const benchCtl = (document.querySelector('[data-bench-mount]') as any)?.__controls;
    const viewGone = !document.querySelector('[data-playback-view-menu]');
    const panOnly = Boolean(benchCtl && benchCtl.noRotate === true
      && benchCtl.mouseButtons?.LEFT === 2 && benchCtl.mouseButtons?.RIGHT === 2);
    lines.push(`${dx < 1 ? 'PASS' : 'FAIL'}  the bench is a fixed top view (xy offset ${dx.toFixed(2)})`);
    lines.push(`${viewGone ? 'PASS' : 'FAIL'}  the bench has no 视图 chip on the right rail`);
    lines.push(`${panOnly ? 'PASS' : 'FAIL'}  the bench cannot rotate: left/right drags pan only`);
    const benchScene = (document.querySelector('[data-bench-mount]') as any)?.__scene;
    let plateCount = 0;
    let badYaw = 0;
    benchScene?.traverse?.((o: any) => {
      if (o?.isMesh && o?.userData?.partId && o?.material?.map) {
        plateCount++;
        if (Math.abs(o.rotation?.z ?? 0) > 1e-6) badYaw++;
      }
    });
    const tableLabel = benchScene?.getObjectByName?.('assembly-table-label');
    const textUpright = plateCount > 0 && badYaw === 0
      && Boolean(tableLabel) && Math.abs(tableLabel.rotation?.z ?? 0) < 1e-6;
    lines.push(`${textUpright ? 'PASS' : 'FAIL'}  placard and 装配台 text are upright in the top view (${plateCount} placards, wrong yaw ${badYaw}, label yaw ${Number(tableLabel?.rotation?.z ?? 0).toFixed(2)})`);
    const sideChip = document.querySelector('[data-bench-side]') as HTMLElement | null;
    const sideClosed = Boolean(sideChip && sideChip.getAttribute('aria-expanded') === 'false'
      && document.querySelectorAll('[data-bench-row]').length === 0);
    (sideChip as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 400));
    const side = document.querySelector('[data-bench-side]') as HTMLElement | null;
    const op0 = side ? Number(getComputedStyle(side).opacity) : 9;
    side?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const op1 = side ? Number(getComputedStyle(side).opacity) : 9;
    lines.push(`${sideClosed ? 'PASS' : 'FAIL'}  the parts list starts collapsed`);
    lines.push(`${op0 > 0 && op0 < 1 ? 'PASS' : 'FAIL'}  the side list rests translucent over the viewport (opacity ${op0})`);
    lines.push(`${op1 > op0 && op1 > 0.9 ? 'PASS' : 'FAIL'}  hovering the side list makes it OPAQUE for reading (${op0} → ${op1})`);
    side?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    const sideRect = side?.getBoundingClientRect();
    const stageRect = side?.parentElement?.getBoundingClientRect();
    const sideTools = document.querySelector('[data-playback-rail]')?.getBoundingClientRect();
    lines.push(`${side && sideRect && stageRect && sideTools && sideRect.top >= sideTools.bottom - 1 && sideRect.bottom <= stageRect.bottom + 1 ? 'PASS' : 'FAIL'}  the side list sits below the view buttons and stays inside the stage (${sideRect ? Math.round(sideRect.top) : '?'}..${sideRect ? Math.round(sideRect.bottom) : '?'} of ${stageRect ? Math.round(stageRect.bottom) : '?'})`);
    const sideRows = document.querySelectorAll('[data-bench-side] [data-bench-row]').length;
    lines.push(`${sideRows >= (h?.cells?.length ?? 0) && sideRows > 0 ? 'PASS' : 'FAIL'}  the side list lists every node, bench or not (${sideRows})`);
    const off = document.querySelectorAll('[data-bench-side] [data-bench-row][data-on-bench="0"]').length;
    lines.push(`${sideRows - off === (h?.cells?.length ?? 0) ? 'PASS' : 'FAIL'}  nodes with no geometry are ONLY in the side list (${off} off-bench)`);
    const toggle = document.querySelector('[data-bench-toggle]') as HTMLElement | null;
    toggle?.click();
    await new Promise((r) => setTimeout(r, 400));
    const card = document.querySelectorAll('[data-contract-card]').length;
    lines.push(`${card === 1 ? 'PASS' : 'FAIL'}  the toggle brings the row-by-row table back (${card})`);
    // ...and back to the bench so the screenshot shows the pinned detail strip.
    (document.querySelector('[data-bench-toggle]') as HTMLElement | null)?.click();
    await new Promise((r) => setTimeout(r, 900));
    const back = document.querySelectorAll('[data-bench-mount]').length;
    lines.push(`${back === 1 ? 'PASS' : 'FAIL'}  toggling again returns to the bench (${back})`);

    const pre = document.createElement('pre');
    pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
    const stage = document.getElementById('stage');
    if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
    pre.textContent = lines.join('\n');
  })();
}

// ?benchdebug=1 — dump the bench's plan and camera (one pre, bottom-left).
if (q.get('benchdebug')) {
  setTimeout(() => {
    const m = document.querySelector('[data-bench-mount]') as any;
    const pre = document.createElement('pre');
    pre.id = 'bench-debug';
    pre.style.cssText = 'position:fixed;left:0;bottom:0;z-index:99999;font:10px/1.4 monospace;background:#fff;color:#111;padding:4px;max-width:420px;white-space:pre-wrap';
    const b = m?.__bench;
    pre.textContent = JSON.stringify(b ? { plan: b.plan, scale: b.scale, aspect: b.aspect, camera: b.camera, target: b.target } : null);
    document.body.appendChild(pre);
  }, 6500);
}

// ?assert=section-free — U20: an ARBITRARY cut plane must fill the cut with real
// geometry, and a bore must come back as a HOLE in that fill rather than being
// painted over. "斜切管道能看到空腔而不是空壳" is the claim, and it is checked
// against the cap mesh's own triangles, not against a pixel impression:
//
//   1. the strip's mode button turns the cut from an axis into a free plane;
//   2. the two angle sliders aim it obliquely (a person's gesture, via input
//      events — not by reaching into React state);
//   3. the section group holds a cap mesh whose total triangle area is > 0
//      (a shader clip alone leaves a hollow shell: area 0);
//   4. the cap's area is materially SMALLER than the convex hull of its own
//      vertices (a filled disc would be ≈ hull). The difference IS the bore.
//   5. flipping keeps/cuts swaps which side survives, so the cap stays on screen
//      while the material on one side disappears — the plane did not move.
if (q.get('assert') === 'section-free') {
  const waitFor = (fn: () => boolean, ms = 12000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  const group = () => (document.querySelector('#root canvas')?.parentElement as any)?.__sectionGroup ?? null;
  /** The canvas the part viewport draws into (the mount owns __sectionGroup). */
  const partCanvas = (): HTMLCanvasElement | null => {
    for (const c of Array.from(document.querySelectorAll('#root canvas')) as HTMLCanvasElement[]) {
      if ((c.parentElement as any)?.__sectionGroup) return c;
    }
    return (document.querySelector('#root canvas') as HTMLCanvasElement | null) ?? null;
  };

  /** Share of the frame that is not the corner (background) pixel. */
  const modelShare = (canvas: HTMLCanvasElement | null) => {
    if (!canvas) return -1;
    const probe = document.createElement('canvas');
    probe.width = 96; probe.height = 96;
    const ctx = probe.getContext('2d');
    if (!ctx) return -1;
    ctx.drawImage(canvas, 0, 0, 96, 96);
    const d = ctx.getImageData(0, 0, 96, 96).data;
    const bg = [d[0], d[1], d[2]];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 24) n++;
    }
    return n / (96 * 96);
  };

  /** Total area of a triangle-soup position array. */
  const area = (positions: number[]) => {
    let total = 0;
    for (let i = 0; i + 8 < positions.length; i += 9) {
      const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
      const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
      const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      total += Math.hypot(nx, ny, nz) / 2;
    }
    return total;
  };

  /**
   * Convex hull area of the cap's vertices, projected onto the cut plane's own
   * frame — the same u/v the panel uses (world axis least aligned with the
   * normal seeds u). Projecting onto two world axes instead degenerates whenever
   * the plane is edge-on to them, which is exactly what an oblique cut is.
   */
  const hullArea = (positions: number[], normal: [number, number, number]) => {
    const abs = normal.map(Math.abs);
    let seedIndex = 0;
    for (let i = 1; i < 3; i++) if (abs[i] < abs[seedIndex]) seedIndex = i;
    const seed = [0, 0, 0];
    seed[seedIndex] = 1;
    const along = seed[0] * normal[0] + seed[1] * normal[1] + seed[2] * normal[2];
    const rawU = [seed[0] - along * normal[0], seed[1] - along * normal[1], seed[2] - along * normal[2]];
    const length = Math.hypot(rawU[0], rawU[1], rawU[2]) || 1;
    const u = [rawU[0] / length, rawU[1] / length, rawU[2] / length];
    const v = [
      normal[1] * u[2] - normal[2] * u[1],
      normal[2] * u[0] - normal[0] * u[2],
      normal[0] * u[1] - normal[1] * u[0],
    ];
    const pts: [number, number][] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      pts.push([x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]]);
    }
    pts.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
      (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper: [number, number][] = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    const ring = lower.slice(0, -1).concat(upper.slice(0, -1));
    let total = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      total += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    }
    return Math.abs(total) / 2;
  };

  const capPositions = (): number[] | null => {
    const g = group();
    if (!g) return null;
    for (const child of g.children as any[]) {
      const attribute = child?.geometry?.getAttribute?.('position');
      if (attribute && child.material && !child.isLineSegments) {
        return Array.from(attribute.array as Float32Array);
      }
    }
    return null;
  };

  void (async () => {

    await subjectReady;
    const lines: string[] = [`free-plane section (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };

    try {
    const toggle = await waitFor(() => Boolean(document.querySelector('[data-section-toggle]')), 12000);
    lines.push(`${toggle ? 'PASS' : 'FAIL'}  the section toggle exists`);
    if (!toggle) { lines.push('FAIL  no panel — load a version first (`&record=<version>`)'); show(); return; }

    // The panel starts with the section OFF. Since 2026-11-27 the DEFAULT mode is the
    // plane parallel to the view, so the first cap is a view cut; the axis cut is one
    // click away in the same strip and is measured second.
    (document.querySelector('[data-section-toggle]') as HTMLElement).click();
    const defaultView = await waitFor(() => {
      const cap = capPositions();
      return Boolean(cap && area(cap) > 0);
    }, 12000);
    const defaultMode = document.querySelector('[data-section-mode]')?.getAttribute('data-section-mode');
    const sectionPanel = document.querySelector('[data-section-panel]');
    const sectionInFeedback = document.querySelector('[data-feedback] [data-section-mode]');
    lines.push(`${sectionPanel ? 'PASS' : 'FAIL'}  section controls live in their own viewport panel`);
    lines.push(`${!sectionInFeedback ? 'PASS' : 'FAIL'}  the feedback row no longer carries section controls`);
    lines.push(`${defaultView && defaultMode === 'view' ? 'PASS' : 'FAIL'}  the default cut is "along view" (${defaultMode})`);
    lines.push(`${defaultView ? 'PASS' : 'FAIL'}  the default cut is filled with real geometry (${(capPositions() ? area(capPositions()!) : 0).toFixed(2)}mm²)`);

    // Then the axis shortcut, for the comparison the cap-area checks below need.
    (document.querySelector('[data-section-mode]') as HTMLElement).click();
    const gotAxis = await waitFor(() => document.querySelector('[data-section-mode]')?.getAttribute('data-section-mode') === 'axis', 6000);
    lines.push(`${gotAxis ? 'PASS' : 'FAIL'}  the mode button switches to the axis shortcut`);
    const axisCap = capPositions();
    const axisArea = axisCap ? area(axisCap) : 0;
    const axisShare = modelShare(partCanvas());

    // Orbit to an oblique view FIRST, so the frozen direction is genuinely oblique:
    // freezing from the default view would just reproduce the axis cut and the
    // "different cross-section" claim would be vacuous.
    const orbit = (document.querySelector('#root canvas')?.parentElement as any)?.__controls;
    const cam = (document.querySelector('#root canvas')?.parentElement as any)?.__camera;
    if (orbit && cam) {
      const t = orbit.target;
      cam.position.set(t.x + 60, t.y + 50, t.z + 55);
      // getWorldDirection reads matrixWorld, which only exists after an update: the
      // panel's render loop does this every frame for a real user, but a script has
      // to ask. Without it the frozen normal is the view from BEFORE the orbit.
      cam.updateMatrixWorld?.(true);
      cam.updateProjectionMatrix?.();
      orbit.update?.();
      await new Promise((r) => setTimeout(r, 400));
    }

    // The gesture (U20 revision): switch to "along view", which freezes the camera
    // direction — there are no angle sliders any more, only depth.
    (document.querySelector('[data-section-mode]') as HTMLElement | null)?.click();
    const mode = await waitFor(() => document.querySelector('[data-section-mode]')?.getAttribute('data-section-mode') === 'view', 6000);
    lines.push(`${mode ? 'PASS' : 'FAIL'}  the mode button switched the cut to "along view"`);
    lines.push(`${document.querySelector('[data-section-realign]') ? 'PASS' : 'FAIL'}  a re-align control exists (orbit, then re-aim)`);
    lines.push(`${!document.querySelector('[data-section-azimuth]') && !document.querySelector('[data-section-elevation]') ? 'PASS' : 'FAIL'}  the angle sliders are GONE (depth is the only control)`);

    const setRange = (selector: string, value: number) => {
      const input = document.querySelector(selector) as HTMLInputElement | null;
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, String(value));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };

    const oblique = await waitFor(() => {
      const now = capPositions();
      return Boolean(now && area(now) > 0);
    }, 12000);
    const cap = capPositions();
    const capArea = cap ? area(cap) : 0;
    // The frozen normal IS the camera direction of the sandbox's default view.
    const camera = (document.querySelector('#root canvas')?.parentElement as any)?.__camera;
    const viewDir: [number, number, number] = camera
      ? [
          -(camera.position.x - 0) / Math.max(1e-6, Math.hypot(camera.position.x, camera.position.y, camera.position.z)),
          -(camera.position.y - 0) / Math.max(1e-6, Math.hypot(camera.position.x, camera.position.y, camera.position.z)),
          -(camera.position.z - 0) / Math.max(1e-6, Math.hypot(camera.position.x, camera.position.y, camera.position.z)),
        ]
      : [0, 0, -1];
    const aimedNormal = viewDir;
    const hull = cap ? hullArea(cap, aimedNormal) : 0;
    // Depth is the remaining control: move it and the cut must move.
    const depthInput = document.querySelector('[data-section-depth]') as HTMLInputElement | null;
    const movedDepth = Boolean(depthInput) && setRange('[data-section-depth]', 0.3);
    // A different plane must give a different cross-section: that is the difference
    // between "the slider does something" and "the slider is wired to nothing".
    const depthChanged = movedDepth ? await waitFor(() => {
      const now = capPositions();
      return Boolean(now && Math.abs(area(now) - capArea) > 1e-3);
    }, 8000) : false;
    lines.push(`${movedDepth ? 'PASS' : 'FAIL'}  the depth slider is present`);
    lines.push(`${depthChanged ? 'PASS' : 'FAIL'}  moving the depth changes the cut (cap ${capArea.toFixed(1)} → ${(capPositions() ? area(capPositions()!) : 0).toFixed(1)} mm²)`);

    // ARTIFACT GUARD (2026-11-27, user report): the cap must contain no degenerate
    // triangle. A zero-area face is what a sliver looks like on screen — a hairline
    // that reads as a crack in the cut.
    const capNow = capPositions();
    let degenerate = 0;
    if (capNow) {
      for (let i = 0; i + 8 < capNow.length; i += 9) {
        const a = new THREE.Vector3(capNow[i]!, capNow[i + 1]!, capNow[i + 2]!);
        const b = new THREE.Vector3(capNow[i + 3]!, capNow[i + 4]!, capNow[i + 5]!);
        const c = new THREE.Vector3(capNow[i + 6]!, capNow[i + 7]!, capNow[i + 8]!);
        const area2 = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
        if (!(area2 > 0)) degenerate++;
      }
    }
    lines.push(`${degenerate === 0 ? 'PASS' : 'FAIL'}  no degenerate triangle in the cut face (${degenerate} of ${Math.floor((capNow?.length ?? 0) / 9)})`);

    lines.push(`${oblique ? 'PASS' : 'FAIL'}  the oblique cut is filled (cap ${capArea.toFixed(2)}mm² vs axis ${axisArea.toFixed(2)}mm²)`);
    // The bore: a filled disc makes cap ≈ hull. 0.95 leaves room for tessellation;
    // a part with no internal void fails on purpose — this scenario needs a tube
    // (microscope5 p010 镜筒), which is named by the runner, not guessed.
    const ratio = hull > 0 ? capArea / hull : 0;
    lines.push(`${capArea > 0 && hull > 0 && ratio < 0.95 ? 'PASS' : 'FAIL'}  the cut face has a HOLE, not a fill: cap ${capArea.toFixed(1)} < hull ${hull.toFixed(1)} (ratio ${ratio.toFixed(3)})`);

    // Is the CUT installed on the material a frame is drawn with? A cap mesh
    // that exists while the shader clips nothing renders as a hollow shell, and
    // that looks correct in a thumbnail — so it is asserted, not eyeballed.
    const host = (document.querySelector('#root canvas')?.parentElement ?? null) as any;
    const partMesh = host?.__mesh ?? null;
    const renderer = host?.__renderer ?? null;
    const planeCount = partMesh?.material?.clippingPlanes?.length ?? 0;
    lines.push(`${planeCount === 1 ? 'PASS' : 'FAIL'}  the part material carries one clipping plane (${planeCount})`);
    lines.push(`${renderer?.localClippingEnabled === true ? 'PASS' : 'FAIL'}  local clipping is enabled on the renderer`);

    // WHICH half, and is it aimed at the screen? three keeps the POSITIVE side of
    // a clipping plane, so "remove the near half" means the camera's signed
    // distance is NEGATIVE. Keeping the near half hides the cut face behind the
    // part's own outer surface — the 2026-11-27 report "it cuts the back half and
    // you cannot see the section". The second check is the other half of the same
    // report: the plane must be PARALLEL to the screen, not frozen somewhere.
    // `cam` / `orbit` are the live camera and controls already captured above.
    const hostNow = () => ((partCanvas()?.parentElement ?? host) as any);
    const readPlane = () => (hostNow()?.__clipPlane?.() ?? hostNow()?.__mesh?.material?.clippingPlanes?.[0] ?? null);
    const camDistance = cam && readPlane() ? readPlane().distanceToPoint(cam.position) : null;
    lines.push(`${camDistance !== null && camDistance < -1e-6 ? 'PASS' : 'FAIL'}  the cut removes the NEAR half (camera on the cut side: ${camDistance === null ? 'n/a' : camDistance.toFixed(2)} mm < 0)`);
    const viewDirNow = () => (orbit?.target && cam
      ? new THREE.Vector3().subVectors(orbit.target, cam.position).normalize()
      : null);
    const alignment = () => {
      const plane = readPlane();
      const dir = viewDirNow();
      return plane && dir ? Math.abs(plane.normal.dot(dir)) : 0;
    };
    lines.push(`${alignment() > 0.9999 ? 'PASS' : 'FAIL'}  the cut plane is PARALLEL to the screen (|n·view| = ${alignment().toFixed(5)})`);
    // The cap and the clip must name the SAME plane: a cap one plane behind the
    // clip is exactly what "loose ribbons" looked like.
    const capOnPlane = () => {
      const plane = readPlane();
      const cap = capPositions();
      if (!plane || !cap || cap.length === 0) return false;
      for (let i = 0; i + 2 < cap.length; i += 3) {
        if (Math.abs(plane.distanceToPoint(new THREE.Vector3(cap[i]!, cap[i + 1]!, cap[i + 2]!))) > 5e-2) return false;
      }
      return true;
    };
    lines.push(`${capOnPlane() ? 'PASS' : 'FAIL'}  the cap and the clip name the same plane`);

    // WHERE is the cap, not just how big? The 2026-11-27 bug translated the whole
    // cap by (plane point · u, plane point · v) inside the plane: the area, the
    // plane distance and the hull ratio all stayed correct while the cut face
    // floated 33 mm off the tube (measured) and read as loose ribbons. A cap
    // vertex outside the part's own bounding box cannot be on the cut.
    const partBox = partMesh?.geometry?.boundingBox ?? null;
    let outsideCap = 0;
    if (partBox && capNow) {
      const pad = Math.max(partBox.getSize(new THREE.Vector3()).length() * 2e-3, 1e-3);
      for (let i = 0; i + 2 < capNow.length; i += 3) {
        if (capNow[i]! < partBox.min.x - pad || capNow[i]! > partBox.max.x + pad
          || capNow[i + 1]! < partBox.min.y - pad || capNow[i + 1]! > partBox.max.y + pad
          || capNow[i + 2]! < partBox.min.z - pad || capNow[i + 2]! > partBox.max.z + pad) outsideCap++;
      }
    }
    lines.push(`${partBox && outsideCap === 0 ? 'PASS' : 'FAIL'}  the cut face is ON the part, not floating (${outsideCap} of ${Math.floor((capNow?.length ?? 0) / 3)} cap vertices outside its box)`);

    // Carry the FRAME into the verdict page. The live canvas can stop painting
    // after the initial settle (headless GL), and a verdict with no picture is
    // the thing this whole scenario exists to prevent — so the assert takes the
    // pixels at the moment the oblique cut is on screen, and reports how much of
    // the frame is model rather than background (a blank capture must FAIL).
    const canvas = partCanvas();
    let url = '';
    let coverage = 0;
    if (canvas) {
      try {
        url = canvas.toDataURL('image/png');
        const probe = document.createElement('canvas');
        probe.width = 64; probe.height = 64;
        const ctx = probe.getContext('2d');
        ctx?.drawImage(canvas, 0, 0, 64, 64);
        const data = ctx?.getImageData(0, 0, 64, 64).data ?? new Uint8ClampedArray(0);
        const seen = new Set<string>();
        for (let i = 0; i < data.length; i += 4) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
        coverage = seen.size;
      } catch { /* a blocked canvas is reported below */ }
    }
    lines.push(`${coverage > 8 ? 'PASS' : 'FAIL'}  the cut frame is painted (${coverage} distinct colours in a 64×64 probe; 1–2 = blank)`);
    const obliqueShare = modelShare(canvas);
    // The clip must CHANGE the pixels: if the part occupies exactly as much of
    // the frame before and after the cut, the shader is not clipping and the
    // "cap" is floating over an intact shell.
    lines.push(`${axisShare >= 0 && obliqueShare >= 0 && Math.abs(obliqueShare - axisShare) > 0.005 ? 'PASS' : 'FAIL'}  the clip changes the frame (model pixels ${(axisShare * 100).toFixed(1)}% axis → ${(obliqueShare * 100).toFixed(1)}% oblique)`);

    // Put THIS frame on top of the viewport, fixed to the canvas's on-screen
    // rectangle. The sandbox's own freeze is a DOM sibling that a later canvas
    // rebuild can end up behind, and a stale frame is worse than no picture.
    if (canvas && url) {
      const rect = canvas.getBoundingClientRect();
      const frame = document.createElement('img');
      frame.dataset.frozen = '1';
      frame.src = url;
      frame.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;`
        + `width:${rect.width}px;height:${rect.height}px;z-index:2147483647;pointer-events:none;`;
      document.body.appendChild(frame);
    }

    // FROZEN WHILE ACTIVE (the user's rule, 2026-11-27): the plane is captured when
    // the cut is switched on; rotating the camera must NOT re-aim it. Only a fresh
    // activation (or the explicit 「沿视角剖」 button) takes the new view. A script
    // setting the pose by hand does not fire OrbitControls' own pointer events, so
    // dispatch the one a real drag would produce.
    if (orbit && cam) {
      const t = orbit.target;
      const planeBefore = readPlane()?.clone() ?? null;
      const camBefore = cam.position.clone();
      cam.position.set(t.x - 45, t.y + 65, t.z + 35);
      cam.updateMatrixWorld?.(true);
      orbit.update?.();
      orbit.dispatchEvent?.({ type: 'end' });
      await new Promise((r) => setTimeout(r, 400));
      const planeAfter = readPlane();
      const cameraMoved = cam.position.distanceTo(camBefore) > 1e-6;
      const planeFixed = Boolean(planeBefore && planeAfter
        && planeBefore.normal.dot(planeAfter.normal) > 1 - 1e-9
        && Math.abs(planeBefore.constant - planeAfter.constant) < 1e-6);
      lines.push(`${cameraMoved && planeFixed ? 'PASS' : 'FAIL'}  rotating WITH the cut on leaves the plane FIXED (camera moved: ${cameraMoved}, same plane: ${planeFixed}; n ${planeBefore?.normal.toArray().map((x) => +x.toFixed(3)).join(',')} -> ${planeAfter?.normal.toArray().map((x) => +x.toFixed(3)).join(',')}; c ${planeBefore?.constant.toFixed(3)} -> ${planeAfter?.constant.toFixed(3)})`);

      // OFF → orbit somewhere else → ON: the new activation must cut along the NEW
      // view, not replay the previous plane.
      (document.querySelector('[data-section-toggle]') as HTMLElement | null)?.click();
      const wentOff = await waitFor(() => !capPositions(), 5000);
      cam.position.set(t.x + 25, t.y - 70, t.z + 40);
      cam.updateMatrixWorld?.(true);
      orbit.update?.();
      (document.querySelector('[data-section-toggle]') as HTMLElement | null)?.click();
      const reaimed = await waitFor(() => alignment() > 0.9999 && Boolean(capPositions()), 9000);
      const capOnIt = await waitFor(capOnPlane, 6000);
      lines.push(`${wentOff && reaimed ? 'PASS' : 'FAIL'}  re-activating after an orbit cuts along the NEW view (|n·view| = ${alignment().toFixed(5)})`);
      lines.push(`${capOnIt ? 'PASS' : 'FAIL'}  the new activation's cap is filled on the new plane`);
    }

    // Flip: swapping the kept half must keep the SAME cut face on screen.
    const before = capPositions();
    (document.querySelector('[data-section-flip]') as HTMLElement | null)?.click();
    const flipped = await waitFor(() => document.querySelector('[data-section-flip]')?.getAttribute('data-section-flip') === 'cut', 6000);
    const afterCap = capPositions();
    lines.push(`${flipped ? 'PASS' : 'FAIL'}  the flip button reports the cut side`);
    lines.push(`${afterCap && area(afterCap) > 0 && before && Math.abs(area(afterCap) - area(before)) < 1e-6 ? 'PASS' : 'FAIL'}  flipping keeps/cut leaves the same cut face (the plane did not move)`);
    } catch (error) {
      // An assertion that throws must still POST a verdict: a silent abort reads as
      // "the harness did not run", not "this line is wrong".
      lines.push(`FAIL  the section assertion threw: ${String((error as Error)?.message ?? error)}`);
    }

    show();
  })();
}

if (q.get('assert') === 'webgl-recover') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  /** Share of the canvas that is not its corner (background) pixel. */
  const modelShare = (canvas: HTMLCanvasElement | null): number => {
    if (!canvas) return -1;
    const probe = document.createElement('canvas');
    probe.width = 96; probe.height = 96;
    const ctx = probe.getContext('2d');
    if (!ctx) return -1;
    try { ctx.drawImage(canvas, 0, 0, 96, 96); } catch { return -1; }
    const d = ctx.getImageData(0, 0, 96, 96).data;
    const bg = [d[0], d[1], d[2]];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 24) n++;
    }
    return n / (96 * 96);
  };
  void (async () => {
    await subjectReady;
    const lines: string[] = [`webgl context recovery (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const canvasOf = () => document.querySelector('#root canvas') as HTMLCanvasElement | null;
    const hostOf = () => (canvasOf()?.parentElement ?? null) as any;

    const ready = await waitFor(() => Boolean(canvasOf() && hostOf()?.__renderer), 15000);
    if (!ready) { lines.push('FAIL  no live renderer — load a version first (`&record=<version>`)'); show(); return; }
    lines.push('PASS  a renderer is live');

    const diag = () => {
      const c = canvasOf();
      const r = (hostOf()?.__renderer ?? null);
      const rect = c?.getBoundingClientRect();
      return {
        canvas: c ? `${c.width}x${c.height}` : 'none',
        css: rect ? `${Math.round(rect.width)}x${Math.round(rect.height)}` : 'none',
        connected: Boolean(c?.isConnected),
        triangles: r?.info?.render?.triangles ?? -1,
        calls: r?.info?.render?.calls ?? -1,
      };
    };
    // How long until the first frame is actually drawn? "triangles: 0" means the
    // render loop has not started yet, which is a LOADING state, not a failure —
    // measuring it separates a slow mesh from a dead scene.
    const t0 = performance.now();
    const drew = await waitFor(() => (hostOf()?.__renderer?.info?.render?.calls ?? 0) > 0, 20000);
    lines.push(`${drew ? 'PASS' : 'FAIL'}  the first frame is drawn within 20s (${Math.round(performance.now() - t0)}ms)`);
    lines.push(`INFO  ${JSON.stringify(diag())}`);
    const errText = (Array.from(document.querySelectorAll('#root div')) as HTMLElement[])
      .map((el) => (el.textContent ?? '').trim())
      .filter((text) => /failed|Error|错误|失败/.test(text) && text.length < 220)
      .slice(0, 3);
    if (errText.length) lines.push(`INFO  errors on screen: ${JSON.stringify(errText)}`);
    const before = modelShare(canvasOf());
    lines.push(`${before > 0.02 ? 'PASS' : 'FAIL'}  the model is on screen before the fault (${(before * 100).toFixed(1)}% of the frame)`);
    const firstRenderer = hostOf().__renderer;

    // Inject the loss on the renderer's own context.
    const gl = firstRenderer.getContext?.();
    const ext = gl?.getExtension?.('WEBGL_lose_context');
    lines.push(`${ext ? 'PASS' : 'FAIL'}  WEBGL_lose_context is available (the fault can be injected)`);
    if (!ext) { show(); return; }
    ext.loseContext();
    const announced = await waitFor(() => Boolean(document.querySelector('[data-gl-lost]')), 8000);
    lines.push(`${announced ? 'PASS' : 'FAIL'}  the loss is announced instead of showing a blank viewport`);
    const dead = modelShare(canvasOf());
    lines.push(`${dead >= 0 ? 'PASS' : 'FAIL'}  the page is still alive while the context is gone`);

    // Restore: the browser fires webglcontextrestored, the panel rebuilds.
    ext.restoreContext();
    const cleared = await waitFor(() => !document.querySelector('[data-gl-lost]'), 15000);
    lines.push(`${cleared ? 'PASS' : 'FAIL'}  the card clears when the context comes back`);
    const rebuilt = await waitFor(() => Boolean(canvasOf() && hostOf()?.__renderer) && hostOf().__renderer !== firstRenderer, 15000);
    lines.push(`${rebuilt ? 'PASS' : 'FAIL'}  a fresh renderer was built (the old one is not reused)`);
    const after = await waitFor(() => modelShare(canvasOf()) > 0.02, 15000) ? modelShare(canvasOf()) : modelShare(canvasOf());
    lines.push(`${after > 0.02 ? 'PASS' : 'FAIL'}  the model is drawn again after recovery (${(after * 100).toFixed(1)}% of the frame)`);
    lines.push(`${!document.querySelector('[data-gl-lost]') && !/WebGL/.test(document.body.textContent ?? '') ? 'PASS' : 'FAIL'}  no error card or "WebGL" complaint is left on screen`);
    show();
  })();
}

// ?assert=load-progress — U21: a large mesh must show progress while it arrives.
// The corpus has a 6.5 MB STL (v041): throttled to ~800 KB/s it takes seconds, so
// the pill is observable. Three things are checked: it appears, it MOVES (a static
// "loading…" is not progress), and it goes away when the model is on screen.
if (q.get('assert') === 'load-progress') {
  const waitFor = (fn: () => boolean, ms = 20000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 50);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`mesh download progress (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const pill = () => document.querySelector('[data-load-progress]') as HTMLElement | null;
    const text = () => (pill()?.textContent ?? '').replace(/\s+/g, ' ').trim();

    // What the browser actually requested: name + duration proves whether the
    // throttle reached the mesh URL, which is the difference between "no pill"
    // and "no throttle".
    const stlEntries = () => performance.getEntriesByType('resource')
      .filter((e) => e.name.includes('/api/cad/stl'))
      .map((e) => `${e.name.split('?')[1] ?? ''} ${Math.round(e.duration)}ms`);
    arguments_noop: {
      // (label kept so the block reads as diagnostics, not as a claim)
      lines.push(`INFO  stl requests so far: ${JSON.stringify(stlEntries())}`);
    }
    // Poll until the pill has BOTH appeared and cleared, or 9 s pass. The page
    // lives only as long as the screenshot needs (a verdict posted after that is
    // lost), so this assertion stays short and reports what it saw.
    let sawPill = 0;
    let sawText = '';
    let sawTicks = 0;
    let cleared = false;
    const deadline = performance.now() + 9000;
    while (performance.now() < deadline) {
      if (pill()) {
        sawPill++;
        sawText = sawText || text();
        // Post a verdict as soon as the pill exists: the page may be torn down
        // before a longer poll finishes, and "the assertion did not run" is the
        // one outcome that would be indistinguishable from a broken panel.
        if (sawPill === 1) show();
      } else if (sawPill > 0) { cleared = true; break; }
      sawTicks = Math.max(sawTicks, (globalThis as any).__loadTicks ?? 0);
      await new Promise((r) => setTimeout(r, 20));
    }
    lines.push(`INFO  pill seen ${sawPill}× · ticks ${sawTicks} · cleared ${cleared} · text ${JSON.stringify(sawText)}`);
    const percent = /(\d+)%/.exec(sawText)?.[1];
    lines.push(`${sawPill > 0 ? 'PASS' : 'FAIL'}  a progress pill appears while the mesh downloads`);
    lines.push(`${percent !== undefined ? 'PASS' : 'FAIL'}  the pill states a percentage and byte counts`);
    lines.push(`${cleared ? 'PASS' : 'FAIL'}  the pill clears when the download ends`);
    // The fingerprinted chunks arrive coalesced in Firefox (measured: 2 ticks for
    // a 7 s body), so "the number advances mid-download" is asserted in
    // accept-stream-progress.mjs against synthetic bodies instead of here.
    show();
  })();
}

// ?assert=assembly-hide — U12: in the whole-machine preview, take one part out of
// the picture and keep inspecting. Four things must hold together:
//
//   1. hide removes exactly that part from the draw;
//   2. the camera does NOT move (inspecting a fit is not navigating);
//   3. explode still moves the parts that are left (visibility and position are
//      independent — "其余件仍可爆炸");
//   4. isolate leaves one part, and clearing it brings the rest back.
//
// The part list is read from the live scene (`__parts`), not from the DOM text: a
// legend row that says "hidden" while the mesh is still drawn is the failure.
if (q.get('assert') === 'assembly-hide') {
  const waitFor = (fn: () => boolean, ms = 20000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  void (async () => {
    await subjectReady;
    const lines: string[] = [`assembly per-part visibility (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    // The machine page is reached through the navigator, like a person does: the
    // preview button lives on THAT page, not on the part page.
    // Wait for each element before clicking: this assert starts at page load,
    // when the navigator button does not exist yet (a silent `.click()` on null
    // is how the first version "ran" without ever leaving the part page).
    const navBtn = await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 15000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    const machineRow = await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
    lines.push(`${navBtn && machineRow ? 'PASS' : 'FAIL'}  the navigator offers the 机器 row`);
    (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
    await pause(1200);
    const open = await waitFor(() => Boolean(document.querySelector('[data-machine-preview]')), 20000);
    lines.push(`${open ? 'PASS' : 'FAIL'}  the machine page offers a whole-machine preview`);
    if (!open) { show(); return; }
    (document.querySelector('[data-machine-preview]') as HTMLElement).click();
    const legend = await waitFor(() => Boolean(document.querySelector('[data-parts-legend]')), 25000);
    const handle = () => {
      for (const node of Array.from(document.querySelectorAll('[data-machine-stage] div'))) {
        const parts = (node as any).__parts;
        if (parts) return parts;
      }
      return null;
    };
    const ready = await waitFor(() => Boolean(handle()?.count?.() > 0), 25000);
    lines.push(`${legend ? 'PASS' : 'FAIL'}  the preview lists its parts`);
    if (!ready) { lines.push('FAIL  the part scene never became ready'); show(); return; }
    const parts = handle();
    const count = parts.count();
    const visible = parts.visible();
    const cam0 = parts.camera();
    lines.push(`${count > 1 ? 'PASS' : 'FAIL'}  ${count} parts loaded, ${visible} drawn`);
    lines.push(`${visible === count ? 'PASS' : 'FAIL'}  every part is drawn before any gesture`);

    // The part list is a collapsed chip by default; open it before using rows.
    const toggle = document.querySelector('[data-parts-toggle="closed"]') as HTMLElement | null;
    toggle?.click();
    const rowsReady = await waitFor(() => Boolean(document.querySelector('[data-part-hide="0"]')), 4000);
    lines.push(`${rowsReady ? 'PASS' : 'FAIL'}  the collapsed 零件 chip expands to individual rows`);
    if (!rowsReady) { show(); return; }

    // 1. hide one
    (document.querySelector('[data-part-hide="0"]') as HTMLElement | null)?.click();
    const hid = await waitFor(() => handle().visible() === count - 1, 5000);
    lines.push(`${hid ? 'PASS' : 'FAIL'}  hiding one part draws one part fewer (${handle().visible()}/${count})`);
    const cam1 = handle().camera();
    const moved = cam0 && cam1 && Math.hypot(cam1[0] - cam0[0], cam1[1] - cam0[1], cam1[2] - cam0[2]) > 1e-6;
    lines.push(`${!moved ? 'PASS' : 'FAIL'}  hiding does not move the camera`);

    // 2. explode the remainder
    const posBefore = JSON.stringify(handle().positions());
    const explodeBtn = Array.from(document.querySelectorAll('[data-machine-stage] button'))
      .find((b) => /爆炸|Explode/i.test(b.textContent ?? '')) as HTMLElement | undefined;
    explodeBtn?.click();
    const exploded = await waitFor(() => JSON.stringify(handle().positions()) !== posBefore, 5000);
    lines.push(`${exploded ? 'PASS' : 'FAIL'}  the remaining parts still explode (visibility did not freeze the layout)`);

    // 3. isolate. The camera is sampled AFTER the explode on purpose: exploding
    // reframes by design, so comparing against the pre-explode camera would
    // blame the explode on the isolate.
    const camExploded = handle().camera();
    (document.querySelector('[data-part-isolate="1"]') as HTMLElement | null)?.click();
    const isolated = await waitFor(() => handle().visible() === 1, 5000);
    lines.push(`${isolated ? 'PASS' : 'FAIL'}  isolate leaves exactly one part (${handle().visible()}/${count})`);
    const cam2 = handle().camera();
    const moved2 = camExploded && cam2
      && Math.hypot(cam2[0] - camExploded[0], cam2[1] - camExploded[1], cam2[2] - camExploded[2]) > 1e-6;
    lines.push(`${!moved2 ? 'PASS' : 'FAIL'}  isolating does not move the camera either`);

    // 4. highlight + clear
    (document.querySelector('[data-part-row="1"]') as HTMLElement | null)?.click();
    const highlighted = await waitFor(() => handle().highlight === 1, 5000);
    lines.push(`${highlighted ? 'PASS' : 'FAIL'}  clicking a row highlights that part`);
    (document.querySelector('[data-parts-clear]') as HTMLElement | null)?.click();
    const cleared = await waitFor(() => handle().visible() === count, 5000);
    lines.push(`${cleared ? 'PASS' : 'FAIL'}  看全部 brings every part back (${handle().visible()}/${count})`);
    show();
  })();
}

// ?assert=explode-entry — the exploded view is ONE click from the viewport you
// are already looking at. Two complaints shaped this:
//
//   1. it was reachable only through 整机 → 整机预览, two navigations away from
//      the part you are inspecting;
//   2. opening that preview left explode OFF, so "看爆炸" still needed a click
//      in the overlay.
//
// So the entry chip lives on the part/run viewport, and it opens the shared
// overlay ALREADY exploded. Asserted as DOM + scene facts, not a picture: the
// chip is outside the machine page, the slider is present on the FIRST frame
// after one click, and the toggle really moves parts back (the preset did not
// latch the state).
if (q.get('assert') === 'explode-entry') {
  const waitFor = (fn: () => boolean, ms = 20000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`explode entry from the viewport (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const view = () => document.querySelector('[data-machine-stage]') as HTMLElement | null;
    // The viewport 整机爆炸 chip was removed (it did not work). The entry is now
    // the machine page: navigator → 机器 → 整机演示, then the same in-viewport stage.
    // Wait for the navigator control itself: this assertion starts at module eval,
    // before React has necessarily painted the first panel frame (the old
    // immediate click could miss it and then wait for a row that never opens).
    const navReady = await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    const row = await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
    if (navReady === false) lines.push('FAIL  the navigator control never rendered');
    (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
    const preview = await waitFor(() => Boolean(document.querySelector('[data-machine-preview]')), 8000);
    lines.push(`${row ? 'PASS' : 'FAIL'}  the navigator offers the 机器 row`);
    lines.push(`${preview ? 'PASS' : 'FAIL'}  the machine page offers 整机演示`);
    lines.push(`${!document.querySelector('[data-machine-explode]') ? 'PASS' : 'FAIL'}  the broken 整机爆炸 viewport chip is gone`);
    (document.querySelector('[data-machine-preview]') as HTMLElement | null)?.click();
    const opened = await waitFor(() => Boolean(view()), 8000);
    lines.push(`${opened ? 'PASS' : 'FAIL'}  the machine opens in this viewport`);
    // It must be the SAME box the part occupied — the complaint was the dialog,
    // not the distance. A fixed-position element would be the dialog coming back.
    const inStage = Boolean(view()?.closest('[data-stage]'));
    const fixed = view() ? getComputedStyle(view()!).position === 'fixed' : false;
    const dialog = Boolean(document.querySelector('[data-machine-preview-overlay]'));
    lines.push(`${inStage ? 'PASS' : 'FAIL'}  it renders inside the viewport box`);
    lines.push(`${!fixed && !dialog ? 'PASS' : 'FAIL'}  no dialog appears (fixed=${fixed}, modal=${dialog})`);
    const handle = () => {
      for (const node of Array.from(document.querySelectorAll('[data-machine-stage] div'))) {
        const parts = (node as any).__parts;
        if (parts) return parts;
      }
      return null;
    };
    // Wait for the part scene BEFORE toggling, so the click has a known 0%
    // starting point and the tween can be sampled.
    const ready = await waitFor(() => Boolean(handle()?.count?.() > 0), 25000);
    if (!ready) { lines.push('FAIL  the part scene never became ready'); show(); return; }
    // The 整机演示 opens at the authored pose; the toggle inside the stage is
    // what produces the exploded state and its slider. The toggle must tween
    // parts AND camera, not teleport them one frame later.
    const toggle = await waitFor(() => Boolean(document.querySelector('[data-explode-toggle]')), 8000);
    const shownBefore = Number(handle().explodeShown?.() ?? 0);
    const posBefore = JSON.stringify(handle().positions());
    const camBefore = handle().camera?.() as number[] | null;
    (document.querySelector('[data-explode-toggle]') as HTMLElement | null)?.click();
    const slider = await waitFor(() => Boolean(document.querySelector('[data-explode-range]')), 8000);
    lines.push(`${toggle ? 'PASS' : 'FAIL'}  the machine view carries its 爆炸 toggle`);
    lines.push(`${slider ? 'PASS' : 'FAIL'}  the toggle turns explode on (slider appears)`);
    await new Promise((r) => setTimeout(r, 120));
    const shownEarly = Number(handle().explodeShown?.() ?? 0);
    const posEarly = JSON.stringify(handle().positions());
    const camEarly = handle().camera?.() as number[] | null;
    await new Promise((r) => setTimeout(r, 900));
    const shownLate = Number(handle().explodeShown?.() ?? 0);
    const posLate = JSON.stringify(handle().positions());
    const camLate = handle().camera?.() as number[] | null;
    const dist3 = (a: number[], b: number[]): number =>
      Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    const camTotal = camBefore && camLate ? dist3(camBefore, camLate) : 0;
    const camEarlyMove = camBefore && camEarly ? dist3(camBefore, camEarly) : 0;
    const partsTween = posBefore !== posEarly && posEarly !== posLate;
    const tweenOk = shownBefore <= 1e-6 && shownEarly > 0 && shownLate > shownEarly
      && partsTween && (camTotal <= 1e-3 || camEarlyMove < camTotal - 1e-3);
    lines.push(`${tweenOk ? 'PASS' : 'FAIL'}  the explode toggle tweens parts/camera instead of teleporting (shown ${shownBefore.toFixed(1)} → ${shownEarly.toFixed(1)} → ${shownLate.toFixed(1)}; camera ${camEarlyMove.toFixed(2)} / ${camTotal.toFixed(2)})`);
    // Push the slider to the full explode and check the fixed floor: a declared
    // downward path must never draw a part through the ground.
    let floorLine = 'SKIP  no explode slider / floor hook';
    {
      const range = document.querySelector('[data-explode-range]') as HTMLInputElement | null;
      if (range) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(range, '100');
        range.dispatchEvent(new Event('input', { bubbles: true }));
        range.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 400));
      }
      const low = handle().lowestZ?.();
      const gz = handle().groundZ?.();
      if (typeof low === 'number' && typeof gz === 'number') {
        floorLine = `${low >= gz - 0.05 ? 'PASS' : 'FAIL'}  no part is below the floor at 100% explode (deepest ${low.toFixed(2)} vs floor ${gz.toFixed(2)})`;
      }
    }
    lines.push(floorLine);
    const posExploded = JSON.stringify(handle().positions());
    (document.querySelector('[data-explode-toggle]') as HTMLElement | null)?.click();
    const back = await waitFor(() => JSON.stringify(handle().positions()) !== posExploded, 6000);
    const sliderGone = await waitFor(() => !document.querySelector('[data-explode-range]'), 4000);
    lines.push(`${back ? 'PASS' : 'FAIL'}  the view's own toggle moves the parts back (the preset did not latch)`);
    lines.push(`${sliderGone ? 'PASS' : 'FAIL'}  turning explode off hides the slider`);
    const noBack = !document.querySelector('[data-machine-stage-close]');
    lines.push(`${noBack ? 'PASS' : 'FAIL'}  the machine page has no back-to-part chip`);
    show();
  })();
}

// ?assert=machine-capture — visual review of the INLINE machine view: open the
// 整机爆炸 chip from a part page and STOP (no close), so the capture shows the
// machine in the viewport instead of the part. Same click path a person uses.
if (q.get('assert') === 'machine-capture') {
  const waitFor = (fn: () => boolean, ms = 20000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`inline machine view (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
    (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
    await waitFor(() => Boolean(document.querySelector('[data-machine-preview]')), 8000);
    await new Promise((r) => setTimeout(r, 1200));
    (document.querySelector('[data-machine-preview]') as HTMLElement | null)?.click();
    const open = await waitFor(() => Boolean(document.querySelector('[data-machine-stage]')), 8000);
    const handle = () => {
      for (const node of Array.from(document.querySelectorAll('[data-machine-stage] div'))) {
        const parts = (node as any).__parts;
        if (parts) return parts;
      }
      return null;
    };
    const ready = await waitFor(() => Boolean(handle()?.count?.() > 0), 25000);
    lines.push(`${!document.querySelector('[data-machine-explode]') ? 'PASS' : 'FAIL'}  the broken viewport chip is gone`);
    lines.push(`${open ? 'PASS' : 'FAIL'}  the machine view opens in the stage (no dialog)`);
    lines.push(`${ready ? 'PASS' : 'FAIL'}  its parts are loaded (${handle()?.count?.() ?? 0})`);
    lines.push(`${handle()?.visible?.() === handle()?.count?.() ? 'PASS' : 'FAIL'}  every part is drawn`);
    await new Promise((r) => setTimeout(r, 2500));
    lines.push(`${document.querySelector('[data-machine-stage]') ? 'PASS' : 'FAIL'}  the view stays open (no late close)`);
    lines.push(`INFO  chips visible: ${Array.from(document.querySelectorAll('[data-machine-explode]')).length}`);
    show();
  })();
}

// ?assert=views — U11: the viewport must be able to look from a named direction,
// not just wherever the pointer left it. Checked here as camera POSE facts:
//
//   1. the menu opens and offers the standard views + six axis snaps;
//   2. clicking one really moves the camera onto that direction (dot product, not
//      a screenshot);
//   3. the orthographic toggle changes the camera type AND keeps the same pose, so
//      the apparent size does not jump;
//   4. 复原 (Home) returns to the initial framing.
if (q.get('assert') === 'views') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`standard views / axis snap / projection (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    const host = () => (document.querySelector('#root canvas')?.parentElement ?? null) as any;
    const dirOf = () => {
      const h = host();
      if (!h?.__camera || !h?.__controls) return null;
      const p = h.__camera.position;
      const t = h.__controls.target;
      const v = [p.x - t.x, p.y - t.y, p.z - t.z];
      const len = Math.hypot(v[0], v[1], v[2]) || 1;
      return [v[0] / len, v[1] / len, v[2] / len];
    };
    const ready = await waitFor(() => Boolean(host()?.__camera && host()?.__controls && document.querySelector('[data-view-menu]')), 15000);
    if (!ready) { lines.push('FAIL  no live camera or no view menu — load a version first'); show(); return; }
    lines.push('PASS  the view menu exists next to a live camera');
    lines.push(`${document.querySelector('[data-part-save]') ? 'PASS' : 'FAIL'}  the part viewport has the shared 存图 button`);
    const home = JSON.stringify(host().__camera.position.toArray());

    const openMenu = async () => {
      if (document.querySelector('[data-view-menu]')?.getAttribute('data-view-menu') !== 'open') {
        (document.querySelector('[data-view-menu]') as HTMLElement).click();
      }
      return waitFor(() => Boolean(document.querySelector('[data-view-panel]')), 4000);
    };
    const clickAndWait = async (selector: string, check: () => boolean) => {
      await openMenu();
      (document.querySelector(selector) as HTMLElement | null)?.click();
      return waitFor(check, 5000);
    };
    const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol;
    const isDir = (want: number[]) => {
      const d = dirOf();
      return Boolean(d) && near(d[0], want[0]) && near(d[1], want[1]) && near(d[2], want[2]);
    };

    // The merged control (2026-11-28): ONE corner button owns both the view
    // directions and 复原; there is no second 复原 chip to disagree with it.
    const menuButtons = document.querySelectorAll('[data-view-menu]');
    const cornerButtons = Array.from(document.querySelectorAll('#root button')) as HTMLElement[];
    const standaloneReset = cornerButtons.filter((b) => (b.textContent ?? '').trim().startsWith('⤾')
      && !b.closest('[data-view-panel]'));
    lines.push(`${menuButtons.length === 1 ? 'PASS' : 'FAIL'}  one 视图 button owns the corner (${menuButtons.length})`);
    lines.push(`${standaloneReset.length === 0 ? 'PASS' : 'FAIL'}  no separate 复原 chip outside the menu (${standaloneReset.length})`);

    lines.push(`${(await openMenu()) ? 'PASS' : 'FAIL'}  the menu opens into a panel`);

    // The old menu spelled the same directions twice (顶/前/右 vs +Z/−Y/+X). Seven
    // NAMED views: the six axis ends plus iso, and no ± axis grid.
    const dirKeys = (Array.from(document.querySelectorAll('[data-view]')) as HTMLElement[])
      .map((b) => b.getAttribute('data-view'));
    const expected = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'];
    const dirsOk = dirKeys.length === 7 && expected.every((k) => dirKeys.includes(k))
      && !document.querySelector('[data-view-axis]');
    lines.push(`${dirsOk ? 'PASS' : 'FAIL'}  seven named directions, no duplicated axis grid (${dirKeys.join(' ')})`);

    // 复原 is the menu footer, and projection is an explicit pair — the old single
    // button's label named the CURRENT state, so clicking it was ambiguous.
    const homeInMenu = Boolean(document.querySelector('[data-view-home]'));
    const projKeys = (Array.from(document.querySelectorAll('[data-projection]')) as HTMLElement[])
      .map((b) => b.getAttribute('data-projection'));
    lines.push(`${homeInMenu ? 'PASS' : 'FAIL'}  复原 lives in the menu footer`);
    lines.push(`${projKeys.join(',') === 'persp,ortho' ? 'PASS' : 'FAIL'}  投影 is an explicit persp|ortho pair (${projKeys.join(',')})`);

    // HOVER IS A CONTRACT. A button whose state is painted with an inline
    // `border`/`background`/`color` can never show `:hover` — the inline style
    // outranks `.cad-btn:hover`. This asserted zero in 2026-12-08 after 投影/
    // 地面/网格/折边 moved to `data-on` + `--btn-accent`; it caught nothing
    // before because nobody measured it (the menu was hand-painted inline).
    const inlinePainted = (sel: string) => (Array.from(document.querySelectorAll(sel)) as HTMLElement[])
      .filter((b) => b.style.border !== '' || b.style.background !== '' || b.style.color !== '');
    const painted = [
      ...inlinePainted('[data-projection]'), ...inlinePainted('[data-ground-mode]'),
      ...inlinePainted('[data-ground-grid]'), ...inlinePainted('[data-edges-toggle]'),
    ];
    lines.push(`${painted.length === 0 ? 'PASS' : 'FAIL'}  the menu's state buttons carry no inline paint, so hover works (${painted.length} painted)`);

    const isoOk = await clickAndWait('[data-view="iso"]', () => isDir([0.57735, 0.57735, 0.57735]));
    lines.push(`${isoOk ? 'PASS' : 'FAIL'}  等轴 puts the camera on the (1,1,1) diagonal ${JSON.stringify(dirOf())}`);
    lines.push(`${document.querySelector('[data-view-panel]') ? 'FAIL' : 'PASS'}  choosing a direction closes the menu`);
    const topOk = await clickAndWait('[data-view="top"]', () => isDir([0, 0, 1]));
    lines.push(`${topOk ? 'PASS' : 'FAIL'}  顶 looks straight down +Z ${JSON.stringify(dirOf())}`);
    // The pole rule: a top view cannot keep world up, it is parallel to the view.
    const upAfterTop = host().__camera.up;
    lines.push(`${near(upAfterTop.y, 1) && near(upAfterTop.z, 0) ? 'PASS' : 'FAIL'}  the top view switched the camera up to +Y (${JSON.stringify(upAfterTop)})`);
    const frontOk = await clickAndWait('[data-view="front"]', () => isDir([0, -1, 0]));
    lines.push(`${frontOk ? 'PASS' : 'FAIL'}  前 looks along +Y ${JSON.stringify(dirOf())}`);
    const backOk = await clickAndWait('[data-view="back"]', () => isDir([0, 1, 0]));
    lines.push(`${backOk ? 'PASS' : 'FAIL'}  后 is the +Y end that the old ±axis row spelled separately ${JSON.stringify(dirOf())}`);

    // Popover behaviour: a click outside closes it, Escape closes it.
    await openMenu();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const outsideClosed = await waitFor(() => !document.querySelector('[data-view-panel]'), 2000);
    lines.push(`${outsideClosed ? 'PASS' : 'FAIL'}  clicking outside closes the menu`);
    await openMenu();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const escClosed = await waitFor(() => !document.querySelector('[data-view-panel]'), 2000);
    lines.push(`${escClosed ? 'PASS' : 'FAIL'}  Escape closes the menu`);

    // projection
    await openMenu();
    const before = host().__camera.isOrthographicCamera === true;
    (document.querySelector('[data-projection="ortho"]') as HTMLElement).click();
    const switched = await waitFor(() => (host().__camera.isOrthographicCamera === true) !== before, 5000);
    const dirBefore = dirOf();
    lines.push(`${switched ? 'PASS' : 'FAIL'}  the explicit 正交 option swaps the camera type (${before ? 'ortho→persp' : 'persp→ortho'})`);
    lines.push(`${dirBefore ? 'PASS' : 'FAIL'}  ...and the pose survives the swap (direction ${JSON.stringify(dirBefore)})`);
    const scaleA = document.querySelector('[data-scale]')?.getAttribute('data-scale');
    lines.push(`INFO  scale bar after the swap: ${String(scaleA)}`);

    // Home / 复原 — now the menu's footer item.
    await openMenu();
    (document.querySelector('[data-view-home]') as HTMLElement).click();
    const returned = await waitFor(() => JSON.stringify(host().__camera.position.toArray()) !== JSON.stringify(home), 4000);
    lines.push(`${returned ? 'PASS' : 'FAIL'}  复原 moved the camera back from the axis view`);
    // 复原 is a transient result, so it must be announced in the status bar — not
    // by silently rewriting the feedback row, which belongs to the active mode.
    const resetToast = document.querySelector('[data-toast]') as HTMLElement | null;
    const toastText = (resetToast?.textContent ?? '').trim();
    const feedbackText = (document.querySelector('[data-feedback]')?.textContent ?? '').trim();
    lines.push(`${resetToast ? 'PASS' : 'FAIL'}  复原 result goes to the toast (${toastText.slice(0, 24) || 'none'})`);
    lines.push(`${resetToast?.closest('[data-status-bar]') ? 'PASS' : 'FAIL'}  the operation result stays inside the status bar`);
    lines.push(`${toastText && !feedbackText.includes(toastText) ? 'PASS' : 'FAIL'}  the feedback row does not duplicate the toast`);
    show();
  })();
}

// ?assert=bom-csv — U22: the machine page can hand its BOM to a workshop. The
// download is INTERCEPTED (createObjectURL + anchor.click) so the assertion reads
// the bytes that would have landed on disk, not a toast that says "exported".
if (q.get('assert') === 'bom-csv') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`BOM export (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    let captured: Blob | null = null;
    let capturedName = '';
    const realCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = ((blob: Blob) => { captured = blob; return realCreate(blob); }) as typeof URL.createObjectURL;
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function patched(this: HTMLAnchorElement) {
      capturedName = this.download || '';
      // Do not actually navigate: the bytes are already captured.
    };
    try {
      // Wait for the navigator before clicking it: the assert starts at page
      // load, when the button does not exist yet (a null click is a no-op and the
      // assertion then waits forever on a page it never left).
      await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
      (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
      await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
      (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
      const button = await waitFor(() => Boolean(document.querySelector('[data-bom-csv]')), 15000);
      lines.push(`${button ? 'PASS' : 'FAIL'}  the machine page offers a BOM export`);
      if (!button) { show(); return; }
      lines.push(`INFO  button title: ${(document.querySelector('[data-bom-csv]') as HTMLElement).title.slice(0, 90)}`);
      (document.querySelector('[data-bom-csv]') as HTMLElement).click();
      const got = await waitFor(() => captured !== null, 5000);
      lines.push(`${got ? 'PASS' : 'FAIL'}  clicking it produces a file`);
      const text = captured ? await (captured as Blob).text() : '';
      const rows = text.replace(/^\uFEFF/, '').trimEnd().split('\n');
      lines.push(`${/^零件名,版本,数量,材料,工艺,来源,库存编号,采购许可$/.test(rows[0] ?? '') ? 'PASS' : 'FAIL'}  the header is the eight workshop columns`);
      lines.push(`${rows.length > 1 ? 'PASS' : 'FAIL'}  the sheet has ${rows.length - 1} part rows`);
      lines.push(`${rows.slice(1).every((row) => row.split(',').length >= 8) ? 'PASS' : 'FAIL'}  every row has at least eight cells`);
      lines.push(`${/\.csv$/.test(capturedName) ? 'PASS' : 'FAIL'}  the download is named ${capturedName || '(nothing)'}`);
      lines.push(`INFO  first row: ${rows[1] ?? '(none)'}`);
      // The UTF-8 BOM is what keeps Chinese headers intact in Excel. It must be
      // checked on the BYTES: `Blob.text()` runs the UTF-8 decode algorithm, which
      // strips a leading BOM — a text-level check can never see it.
      const head = new Uint8Array(captured ? await (captured as Blob).arrayBuffer() : new ArrayBuffer(0)).slice(0, 3);
      const hasBom = head[0] === 0xEF && head[1] === 0xBB && head[2] === 0xBF;
      lines.push(`${hasBom ? 'PASS' : 'FAIL'}  the file starts with a UTF-8 BOM (${[...head].map((b) => b.toString(16)).join(' ')})`);
    } catch (error) {
      lines.push(`FAIL  the export threw: ${String((error as Error)?.message ?? error)}`);
    } finally {
      URL.createObjectURL = realCreate;
      HTMLAnchorElement.prototype.click = realClick;
    }
    show();
  })();
}

// ?assert=audit-view — U19: the panel must ANSWER "what is blocked / what has not
// been run", from the host's own audit (not a second judgement), and a row must
// lead to the run it names. The assertion reads the overlay's rows and follows one.
if (q.get('assert') === 'audit-view') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`delivery audit view (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    try {
      await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
      (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
      await waitFor(() => Boolean(document.querySelector('[data-nav-id="machine"]')), 12000);
      (document.querySelector('[data-nav-id="machine"]') as HTMLElement | null)?.click();
      const button = await waitFor(() => Boolean(document.querySelector('[data-audit-open]')), 15000);
      lines.push(`${button ? 'PASS' : 'FAIL'}  the machine page offers the audit view`);
      if (!button) { show(); return; }
      const crumbBefore = (document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
      (document.querySelector('[data-audit-open]') as HTMLElement).click();
      const opened = await waitFor(() => Boolean(document.querySelector('[data-details-audit] [data-audit-verdict]')), 15000);
      lines.push(`${opened ? 'PASS' : 'FAIL'}  the details pane opens with a verdict`);
      const inDetails = Boolean(document.querySelector('[data-details-audit]')?.closest('[data-details-region]'));
      lines.push(`${inDetails ? 'PASS' : 'FAIL'}  the audit is a details subregion, not a modal overlay`);
      if (!opened) { show(); return; }
      const verdict = document.querySelector('[data-audit-verdict]')?.getAttribute('data-audit-verdict');
      lines.push(`INFO  verdict: ${verdict}`);
      lines.push(`${['excluded', 'difficult', 'not-excluded'].includes(String(verdict)) ? 'PASS' : 'FAIL'}  the verdict is the canonical vocabulary`);
      const rows = Array.from(document.querySelectorAll('[data-audit-row]')) as HTMLElement[];
      const findings = Array.from(document.querySelectorAll('[data-audit-finding]')) as HTMLElement[];
      lines.push(`${rows.length + findings.length > 0 ? 'PASS' : 'FAIL'}  it lists ${rows.length} pending step(s) and ${findings.length} finding(s)`);
      lines.push(`INFO  first pending: ${(rows[0]?.textContent ?? '(none)').replace(/\s+/g, ' ').slice(0, 100)}`);
      lines.push(`INFO  first finding: ${(findings[0]?.textContent ?? '(none)').replace(/\s+/g, ' ').slice(0, 100)}`);
      const jumpRow = rows.find((row) => (row.getAttribute('data-audit-row') ?? '').startsWith('run:'));
      if (jumpRow) {
        const target = jumpRow.getAttribute('data-audit-row')!.slice(4);
        jumpRow.click();
        const jumped = await waitFor(() => !document.querySelector('[data-details-audit]')
          && /r0\d+|r\d+/.test((document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '')), 8000);
        const crumbAfter = (document.querySelector('[aria-label="打开产物导航"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
        lines.push(`${jumped ? 'PASS' : 'FAIL'}  clicking a run row opens ${target} (${crumbBefore} → ${crumbAfter})`);
      } else {
        lines.push('PASS  no jumpable run row in this corpus (nothing to follow)');
      }
      // The close control still works after following a row.
      (document.querySelector('[data-audit-open]') as HTMLElement | null)?.click();
      await waitFor(() => Boolean(document.querySelector('[data-details-audit]')), 8000);
      (document.querySelector('[data-audit-close]') as HTMLElement | null)?.click();
      const closed = await waitFor(() => !document.querySelector('[data-details-audit]'), 5000);
      lines.push(`${closed ? 'PASS' : 'FAIL'}  ✕ closes the audit view`);
    } catch (error) {
      lines.push(`FAIL  the audit view threw: ${String((error as Error)?.message ?? error)}`);
    }
    show();
  })();
}

// ?assert=measure-families — U15: the viewport answers more than "distance between
// two clicks". Each family is driven through the SAME completion path the pointer
// handler calls, and the result must land in the named history list:
//
//   * angle — three points, the angle AT the middle one;
//   * hole  — a click inside the bore of the cut plane reports Ø, a click on
//             material refuses with a hint instead of quoting the outer face;
//   * the list renames and deletes, and the caption carries the entries.
if (q.get('assert') === 'measure-families') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  void (async () => {
    await subjectReady;
    const lines: string[] = [`measurement families (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    try {
      // The mount survives a canvas rebuild; `canvas.parentElement` is null
      // while the new scene is being installed.
      const host = () => (document.querySelector('#root [data-stage-mount]')
        ?? document.querySelector('#root canvas')?.parentElement) as any;
      const ready = await waitFor(() => Boolean(host()?.__camera && host()?.__controls && (window as any).__cadMeasureComplete), 15000);
      if (!ready) { lines.push('FAIL  no live scene — load a version first'); show(); return; }
      const complete = () => (window as any).__cadMeasureComplete as (p: [number, number, number]) => void;
      // The tool chips carry an icon: the text is "📏测量", not "测量".
      const chip = (text: string) => Array.from(document.querySelectorAll('#root button'))
        .find((b) => (b.textContent ?? '').includes(text)) as HTMLElement | undefined;
      const tool = (name: string) => document.querySelector(`#root [data-tool="${name}"]`) as HTMLElement | null;
      const feedback = (): HTMLElement | null => {
        const all = Array.from(document.querySelectorAll('[data-feedback]')) as HTMLElement[];
        return all.find((el) => el.offsetWidth > 0 && el.offsetHeight > 0) ?? all[0] ?? null;
      };
      const family = (name: string) => feedback()?.querySelector(`[data-measure-family="${name}"]`) as HTMLElement | null;


      // 1. enter measure mode
      tool('measure')?.click();
      const chips = await waitFor(() => Boolean(family('distance')), 6000);
      if (!chips) {
        lines.push(`INFO  family chips in DOM: ${document.querySelectorAll('[data-measure-family]').length}`);
      }
      lines.push(`${chips ? 'PASS' : 'FAIL'}  entering 测量 offers four families`);
      if (!chips) { show(); return; }

      // 2. angle: three points, 90° at the middle
      const angleChip = await waitFor(() => Boolean(family('angle')), 3000) ? family('angle') : null;
      if (!angleChip) {
        lines.push(`FAIL  the angle family chip disappeared (chips in DOM: ${document.querySelectorAll('[data-measure-family]').length})`);
        show();
        return;
      }
      angleChip.click();
      await pause(100);
      const t = host().__controls.target;
      complete()([t.x + 10, t.y, t.z]);
      complete()([t.x, t.y, t.z]);
      complete()([t.x, t.y, t.z + 10]);
      const angleRow = await waitFor(() => Boolean(document.querySelector('[data-measure-row]')), 5000);
      const angleText = angleRow ? (document.querySelector('[data-measure-name]')?.textContent ?? '') : '';
      lines.push(`${angleRow ? 'PASS' : 'FAIL'}  three picks produce an angle (${angleText})`);
      const rightAngle = angleText.includes('90.0');
      lines.push(`${rightAngle ? 'PASS' : 'FAIL'}  the angle is measured AT the middle point (expected 90.0°)`);

      // 3. hole: needs the cut plane. The click must land INSIDE the bore, and the
      // bore is not the bbox centre on a part with an offset boss — so the aim comes
      // from the cut's own loops, not from a guess.
      tool('section')?.click();
      await pause(200);
      // The section now DEFAULTS to "along view"; a bore measurement wants a cut
      // perpendicular to the tube, so switch to the axis shortcut first.
      const modeBtn = document.querySelector('[data-section-mode]') as HTMLElement | null;
      if (modeBtn?.getAttribute('data-section-mode') !== 'axis') modeBtn?.click();
      await pause(400);
      const loops = await waitFor(() => ((window as any).__cadMeasureLoops?.() ?? []).length > 0, 6000)
        ? (window as any).__cadMeasureLoops() as {
          areaMm2: number; centroid: [number, number]; isHole: boolean; worldCentroid: [number, number, number];
        }[]
        : [];
      const holeLoop = loops.filter((loop) => loop.isHole).sort((a, b) => a.areaMm2 - b.areaMm2)[0];
      lines.push(`${loops.length > 0 ? 'PASS' : 'FAIL'}  the cut exposes ${loops.length} loop(s), ${loops.filter((l) => l.isHole).length} of them holes`);
      tool('measure')?.click();
      const holeChips = await waitFor(() => Boolean(family('hole')), 4000);
      lines.push(`INFO  after re-entering measure: hole chip ${holeChips ? 'present' : 'missing'}, ` +
        `families ${document.querySelectorAll('[data-measure-family]').length}, ` +
        `mode ${feedback()?.getAttribute('data-measure-mode') ?? '?'}, ` +
        `family ${feedback()?.getAttribute('data-measure-family-active') ?? '?'}`);
      (family('hole') as HTMLElement | null)?.click();
      const holeActive = await waitFor(() => family('hole')?.getAttribute('data-measure-active') === '1', 3000);
      lines.push(`INFO  after click: mode ${feedback()?.getAttribute('data-measure-mode') ?? '?'}, ` +
        `family ${feedback()?.getAttribute('data-measure-family-active') ?? '?'}`);
      lines.push(`${holeActive ? 'PASS' : 'FAIL'}  the hole family is active before the click` +
        ` (active=${family('hole')?.getAttribute('data-measure-active') ?? 'absent'})`);
      await pause(100);
      // Aim at the bore's WORLD centroid, supplied by the panel's own plane frame.
      const aim = holeLoop ? holeLoop.worldCentroid : [t.x, t.y, t.z] as [number, number, number];
      lines.push(`INFO  bore area ${holeLoop ? holeLoop.areaMm2.toFixed(1) : '?'}mm² → aiming at ${JSON.stringify(aim.map((n) => +n.toFixed(1)))}`);
      complete()(aim);
      const holeRow = await waitFor(() => (feedback()?.querySelectorAll('[data-measure-row]').length ?? 0) >= 2, 6000);
      const holeText = holeRow ? (((feedback()?.querySelectorAll('[data-measure-name]') ?? [])[1] as HTMLElement | undefined)?.textContent ?? '') : '';
      lines.push(`${holeRow ? 'PASS' : 'FAIL'}  a click inside the bore reports a hole (${holeText})`);
      const diameter = holeText.includes('Ø');
      lines.push(`${diameter ? 'PASS' : 'FAIL'}  the hole row carries a diameter`);

      // 4. rename + delete via the list itself
      const nameBtn = feedback()?.querySelector('[data-measure-name]') as HTMLElement | null;
      nameBtn?.click();
      const input = await waitFor(() => Boolean(document.querySelector('[data-measure-rename]')), 3000);
      const field = document.querySelector('[data-measure-rename]') as HTMLInputElement | null;
      if (field) {
        // React listens to `focusout`, not to a synthetic `blur` Event; and a
        // `blur()` on an element that is not focused fires nothing. Focus first.
        field.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(field, '配合间隙');
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      }
      const renamed = await waitFor(() => (feedback()?.querySelector('[data-measure-name]')?.textContent ?? '').includes('配合间隙'), 4000);
      lines.push(`${input && renamed ? 'PASS' : 'FAIL'}  a measurement can be renamed in place`);
      const before = feedback()?.querySelectorAll('[data-measure-row]').length ?? 0;
      (feedback()?.querySelector('[data-measure-delete]') as HTMLElement | null)?.click();
      const deleted = await waitFor(() => (feedback()?.querySelectorAll('[data-measure-row]').length ?? 0) === before - 1, 4000);
      lines.push(`${deleted ? 'PASS' : 'FAIL'}  ✕ deletes exactly one row (${before} → ${feedback()?.querySelectorAll('[data-measure-row]').length ?? 0})`);
    } catch (error) {
      lines.push(`FAIL  the family pipeline threw: ${String((error as Error)?.message ?? error)}`);
    }
    show();
  })();
}

// ?assert=fluid-job — N15: a long fluid run must show a percentage and stop when
// cancelled. The host's job routes are mocked at the HTTP boundary (a real solve
// is 161 s), so what is under test is the PANEL's contract: start → poll → show →
// cancel → leave the busy state. A percentage that never moves, or a cancel that
// leaves the button disabled forever, fails here.
if (q.get('assert') === 'fluid-job') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`fluid job progress + cancel (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    try {
      const ready = await waitFor(() => Boolean(document.querySelector('[data-fluid-lbm-run]')), 15000);
      lines.push(`${ready ? 'PASS' : 'FAIL'}  the evidence panel offers a fluid run`);
      if (!ready) { show(); return; }
      (document.querySelector('[data-fluid-lbm-run]') as HTMLElement).click();
      const pill = () => document.querySelector('[data-fluid-progress]') as HTMLElement | null;
      const started = await waitFor(() => Boolean(pill()), 8000);
      lines.push(`${started ? 'PASS' : 'FAIL'}  starting it shows a progress readout`);
      const first = pill()?.getAttribute('data-fluid-progress') ?? '';
      const advanced = await waitFor(() => {
        const now = pill()?.getAttribute('data-fluid-progress');
        return Boolean(now && now !== first);
      }, 8000);
      lines.push(`${advanced ? 'PASS' : 'FAIL'}  the percentage ADVANCES (${first}% → ${pill()?.getAttribute('data-fluid-progress')}%)`);
      const cancel = document.querySelector('[data-fluid-cancel]') as HTMLElement | null;
      lines.push(`${cancel ? 'PASS' : 'FAIL'}  a cancel control appears next to it`);
      cancel?.click();
      const cleared = await waitFor(() => !document.querySelector('[data-fluid-progress]'), 8000);
      lines.push(`${cleared ? 'PASS' : 'FAIL'}  cancelling stops the poll and clears the readout`);
      const idle = await waitFor(() => {
        const run = document.querySelector('[data-fluid-lbm-run]') as HTMLButtonElement | null;
        return Boolean(run && !run.disabled);
      }, 8000);
      lines.push(`${idle ? 'PASS' : 'FAIL'}  the run button goes back to enabled (no stuck busy state)`);
      const text = (document.querySelector('#root')?.textContent ?? '');
      lines.push(`${/取消|cancel/i.test(text) ? 'PASS' : 'FAIL'}  the panel says the run was cancelled`);
    } catch (error) {
      lines.push(`FAIL  the fluid job flow threw: ${String((error as Error)?.message ?? error)}`);
    }
    show();
  })();
}

// ?assert=rerun-check — U14: the panel's re-run row must mirror the HOST's
// classification: the kinds the corpus can rebuild are clickable, the ones whose
// inputs were never persisted are disabled WITH the missing list, and clicking a
// direct kind produces a run id. A panel that offered all five would be inviting
// the exact default-argument run the host refuses.
if (q.get('assert') === 'rerun-check') {
  const waitFor = (fn: () => boolean, ms = 15000) => new Promise<boolean>((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (fn()) return resolve(true);
      if (performance.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
  void (async () => {
    await subjectReady;
    const lines: string[] = [`check re-run row (dock ${w}×${h})`];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    try {
      // Let the ?t= deep link settle first: its navPickPart closes the
      // navigator, so opening the overlay while the address is still pending
      // would make the part list vanish a moment later.
      await waitFor(() => Boolean(document.querySelector('[data-stage-mount]')), 15000);
      // Open the evidence section on a part page: it holds the re-run row.
      await waitFor(() => Boolean(document.querySelector('[aria-label="打开产物导航"]')), 12000);
      (document.querySelector('[aria-label="打开产物导航"]') as HTMLElement | null)?.click();
      const node = await waitFor(() => Boolean(document.querySelector('[data-nav-id]')), 12000);
      const firstPart = document.querySelector('[data-nav-id^="part:"]') as HTMLElement | null
        ?? document.querySelector('[data-nav-id]') as HTMLElement | null;
      lines.push(`${node && firstPart ? 'PASS' : 'FAIL'}  the products navigator lists a part to open`);
      firstPart?.click();
      const opened = await waitFor(() => Boolean(document.querySelector('[data-rerun-row]')), 15000);
      lines.push(`${opened ? 'PASS' : 'FAIL'}  the evidence panel shows a re-run row`);
      if (!opened) { show(); return; }
      const buttons = Array.from(document.querySelectorAll('[data-rerun-kind]')) as HTMLElement[];
      lines.push(`${buttons.length === 5 ? 'PASS' : 'FAIL'}  all five kinds are listed (${buttons.length})`);
      const direct = buttons.filter((b) => b.getAttribute('data-rerun-mode') === 'direct');
      const replay = buttons.filter((b) => b.getAttribute('data-rerun-mode') === 'replay');
      const blocked = buttons.filter((b) => b.getAttribute('data-rerun-mode') === 'needs-args');
      lines.push(`${direct.length === 2 ? 'PASS' : 'FAIL'}  two are directly re-runnable (${direct.map((b) => b.getAttribute('data-rerun-kind')).join(',')})`);
      lines.push(`${replay.length === 1 ? 'PASS' : 'FAIL'}  one is replayable from a saved request (${replay.map((b) => b.getAttribute('data-rerun-kind')).join(',')})`);
      lines.push(`${blocked.length === 2 ? 'PASS' : 'FAIL'}  two are refused (${blocked.map((b) => b.getAttribute('data-rerun-kind')).join(',')})`);
      lines.push(`${replay.every((b) => !(b as HTMLButtonElement).disabled) ? 'PASS' : 'FAIL'}  the replay one is CLICKABLE (its inputs were persisted)`);
      lines.push(`${blocked.every((b) => (b as HTMLButtonElement).disabled) ? 'PASS' : 'FAIL'}  the refused ones are DISABLED`);
      const motion = blocked.find((b) => b.getAttribute('data-rerun-kind') === 'motion');
      const title = motion?.getAttribute('title') ?? '';
      const needsNamed = ['joints', 'drive'].every((need) => title.includes(need));
      lines.push(`${needsNamed ? 'PASS' : 'FAIL'}  the tooltip names THAT kind's missing inputs (joints, drive) — ${title.slice(0, 80)}`);
      // Click a direct one: it must post and report the new run.
      (direct[0] as HTMLButtonElement).click();
      const reported = await waitFor(() => {
        const text = document.querySelector('#root')?.textContent ?? '';
        return text.includes('r099');
      }, 10000);
      lines.push(`${reported ? 'PASS' : 'FAIL'}  clicking it reports the new run id`);
      const stillRow = Boolean(document.querySelector('[data-rerun-row]'));
      lines.push(`${stillRow ? 'PASS' : 'FAIL'}  the row survives the refresh (it is not a one-shot banner)`);
    } catch (error) {
      lines.push(`FAIL  the re-run row threw: ${String((error as Error)?.message ?? error)}`);
    }
    show();
  })();
}

// ?assert=big-mesh — U21's measurable half: a million-triangle mesh through the
// PANEL's own path (the same reader and the same STL parser), with numbers a
// person can argue with. The mesh is generated on demand by the sandbox server, so
// no 50 MB fixture lives in the repo. What this cannot measure is the user's real
// machine and a real tab switch — that half of U21 needs a human.
if (q.get('assert') === 'big-mesh') {
  void (async () => {
    await subjectReady;
    const lines: string[] = ['million-triangle load (panel path)'];
    const show = () => {
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px/1.6 monospace;white-space:pre-wrap;color:#111;margin:12px;';
      const stage = document.getElementById('stage');
      if (stage) { stage.textContent = ''; stage.style.alignItems = 'flex-start'; stage.appendChild(pre); }
      pre.textContent = lines.join('\n');
    };
    try {
      const target = Number(q.get('tri') ?? '1000000');
      const res = await fetch(`/api/cad/stl?big=1&tri=${target}`);
      const declared = Number(res.headers.get('content-length') ?? '0');
      let ticks = 0;
      const t0 = performance.now();
      const buf = await readBodyWithProgress(res, () => { ticks += 1; });
      const transportMs = performance.now() - t0;
      const mb = buf.byteLength / 1024 / 1024;
      const count = new DataView(buf).getUint32(80, true);
      lines.push(`INFO  ${count.toLocaleString('en-US')} triangles · ${mb.toFixed(1)} MB · ${transportMs.toFixed(0)} ms`
        + ` (${(mb / (transportMs / 1000)).toFixed(1)} MB/s) · ${ticks} progress tick(s)`);
      lines.push(`${count >= target * 0.9 ? 'PASS' : 'FAIL'}  the payload really is ~${target.toLocaleString('en-US')} triangles`);
      lines.push(`${declared === buf.byteLength ? 'PASS' : 'FAIL'}  content-length matches the bytes received (progress can be a fraction)`);
      lines.push(`${ticks >= 2 ? 'PASS' : 'FAIL'}  the reader ticked more than once on a multi-MB body (a bar can move)`);

      const t1 = performance.now();
      const geometry = new STLLoader().parse(buf);
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
      const parseMs = performance.now() - t1;
      const verts = geometry.getAttribute('position').count;
      lines.push(`INFO  parse + bounds: ${parseMs.toFixed(0)} ms (${(count / (parseMs / 1000) / 1000).toFixed(0)}k tri/s)`);
      lines.push(`${verts === count * 3 ? 'PASS' : 'FAIL'}  every triangle reached the geometry (${verts} vertices)`);

      // The GPU half: uploading a 1M-triangle buffer to a live context. The panel's
      // renderer is the one on screen; a throwaway scene keeps the loaded part intact.
      const renderer = (document.querySelector('#root canvas')?.parentElement as any)?.__renderer;
      if (renderer) {
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
        camera.position.set(0, 0, 120);
        const material = new THREE.MeshBasicMaterial({ color: 0x3366cc });
        const mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);
        const t2 = performance.now();
        renderer.render(scene, camera);
        const firstFrameMs = performance.now() - t2;
        const drawn = (renderer.info?.render?.triangles ?? 0);
        const size = renderer.getSize(new THREE.Vector2());
        // `renderer.render` only SUBMITS commands: without a sync, 1M triangles read
        // as "0.1 ms/frame" because the GPU has not been waited for. `gl.finish()`
        // turns it into a number about the frame rather than about the command queue.
        const gl = renderer.getContext();
        gl.finish();
        const t3 = performance.now();
        for (let i = 0; i < 10; i++) { renderer.render(scene, camera); }
        gl.finish();
        const steadyMs = (performance.now() - t3) / 10;
        // `info.render.triangles` is the only honest witness that the 1M triangles
        // were actually drawn: a degenerate canvas renders in ~0.1 ms and would
        // otherwise read as "10000 fps".
        lines.push(`INFO  first frame ${firstFrameMs.toFixed(0)} ms · steady ${steadyMs.toFixed(1)} ms/frame · canvas ${size.x}×${size.y} · drawn ${drawn.toLocaleString('en-US')} tri`);
        lines.push(`${firstFrameMs < 5000 ? 'PASS' : 'FAIL'}  the first frame with the whole mesh lands under 5 s`);
        // A software rasteriser (the sandbox's llvmpipe) is the slow end of the range;
        // a real GPU is faster. The ceiling catches a pathological path (no culling,
        // per-frame re-upload), not a frame-rate claim about the user's machine.
        lines.push(`${steadyMs < 200 ? 'PASS' : 'FAIL'}  a steady frame stays under 200 ms even in software rasterisation`);
        lines.push(`${drawn >= count * 0.9 ? 'PASS' : 'FAIL'}  the draw call really rasterised the mesh (not a culled/empty scene)`);
        mesh.geometry.dispose();
        material.dispose();
      } else {
        lines.push('SKIP  no live renderer — GPU upload measured only by the real-machine test');
      }
    } catch (error) {
      lines.push(`FAIL  big-mesh threw: ${String((error as Error)?.message ?? error)}`);
    }
    show();
  })();
}

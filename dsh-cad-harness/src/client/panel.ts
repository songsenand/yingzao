/** React panel: product browser (versions + runs) with a preview-first Three.js viewport. */

import React, { useEffect, useRef, useState } from 'react';
import { browseCategories, isMachineEvidence, runRowLabel, type RunSection } from './browse';
import { downloadExport } from './export-gate';
import { t, t as tr, useLocaleRevision } from './i18n.ts';
import {
  currentProject, currentSessionId, currentSessionPreset, currentSessionBlank, cadMissingToolsNotice, environmentNotice,
  refreshProjectScope, withProject, setProjectOverride, projectOverride, sessionCwd,
  setConversationProject, conversationProject, projectForDefault,
  type CadScope,
} from './project';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { creaseLineGeometry } from './edges';
import { ANNOTATION_DELETE_PX, annotationDeleteCorner, annotationDeleteIcon } from './annotation-box';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { fraction, readBodyWithProgress, type Progress } from './stream-progress';
import { sharedMeshCache } from './mesh-cache';
import { createFreeOrbit, type FreeOrbitControls } from './free-orbit';
import { measureNormalThickness } from './thickness';
import { MotionPlaybackView, FluidPlaybackView, StaticPartsView, PartsPreview, AssemblyPlaybackView, RunKeyframeStrip, ASSEMBLY_BAR_HEIGHT_PX, type PartSpec, type PlaybackExportApi } from './playback';
import { partShotCaption, runShotCaption, type ShotFrame, type ShotStateFacts } from './shot-caption';
import { captureViewPose } from './view-pose-capture';
import { compactSectionPlane, compactViewPose, normalizedSectionPlane, renderAssemblyCall, renderViewCall, type SectionPlaneFacts, type ViewPose } from '../shared/view-pose';
import { downloadName } from '../shared/download-name';
import { simulationCoverage } from '../shared/sim-coverage';
import { bomFileName, bomGaps, buildBomCsv } from './bom-csv';
import { subscribeAttention, attentionSnapshot, spendAttentionNow, type AttentionPinView } from './attention-store';
import { subscribePanelTarget, takePanelTarget } from './panel-target';
import { liveAttentionPins } from './attention-view';
import { auditGaps, resolveAuditJump, type AuditValue } from './audit-gaps';

// U21 follow-up: version STLs are immutable; the shared 256 MB pool keeps them
// across view remounts (and is shared with playback so 3×80 MB fits).
const versionMeshCache = sharedMeshCache;
import { EXPLODE_PREF_KEY, parseExplodePref, serializeExplodePref } from './explode';
import { ViewportOverlay, type OverlayScene, type ViewportLabel } from './overlay';
import { LocalFileDialog } from './local-file';
import { buildImportStlRequest, IMPORT_UNITS, partNameFromPath, type ImportUnit } from './local-file-request';
import { fitDistance } from './fit';
import { cameraUpFor, orthoBounds, viewDirection } from './view-orientation';
import {
  addMeasurement, angleDeg, describeLoops, equivalentDiameterMm, loopAt, measurementSummary, removeMeasurement, renameMeasurement,
  type MeasureKind, type Measurement,
} from './measure-families';
import { ANN_PALETTE, SCENE as SCENE_COLOR, T } from './tokens.ts';
import { DARK_ATTRIBUTE, isDarkTheme, resolveCssColor } from './theme.ts';
import { btn, installControlStyles } from './controls.ts';
import { buildGroundGrid, DEFAULT_GROUND_MODE, groundPose, groundQuaternion, type GroundMode } from './ground.ts';
import { runFacts, type RunFact, type RunTone } from './run-facts';
import { buildRunChart, RunChart } from './run-chart';
import { attentionQuery, buildHeatColors, heatLayers, type AttentionPayload, type HeatLayer } from './heat';
import {
  axisIndex, axisPlane, capTrianglesOnPlane, clipCut, clippingPlane, frameToWorld,
  loopCentroids, millimetresPerPixel, nearestVertex, planeDistance, planeFrame, projectToPlane,
  sectionLoopsOnPlane, sectionSegmentsOnPlane, type SectionPlane,
} from './section';
import {
  attachStudioLights, configureStudioRenderer, configureShadowRig, aimShadowRig, applyBackground, backgroundById,
  clearBackgroundId, defaultBackgroundId, loadBackgroundId, saveBackgroundId,
  overlayInk,
} from './lighting';
import type {
  PartProduct, PartRecord, ProductsResponse, RunJudgement, RunKind, RunProduct, RunStatus, VersionProduct, WorkspaceEntry,
} from '../shared/types';
import { judgementOf, versionVerdict } from './verdict';
import { refreshProducts, subscribeProducts } from './products-store';
import { loadRecent, pushRecent, RECENT_MAX } from './recent';
import { approveReviewItem, refreshReviewQueue, setReviewItemStatus, subscribeReviewQueue, type ReviewItem } from './review-store';
import { parseMachine, type Machine } from './assembly';
import { benchParts, endpointOwner, type BenchGroundLayout } from './contract-bench';
import { buildAssemblyGroups } from './assembly-groups.ts';
import { ContractBench, type BenchPartView } from './bench-view';
import { ViewportToolRail } from './viewport-tool-rail.tsx';
import { ViewportRightRail } from './viewport-rail.tsx';
import { captureStamp, downloadCanvasPng } from './capture';
// The kind labels are ONE source (`shared/labels.ts`): the host authors titles
// from them, the panel renders rows from them. A second copy here is how the
// two drift.
import { RUN_KIND_LABEL, runOptionLabel } from '../shared/labels';

const ANN_COLORS = [...ANN_PALETTE];

/** The name a run is shown under: derived from its parts when the stored title is legacy. */
const runTitle = (r: RunProduct): string =>
  (r.displayTitle ?? r.title ?? '').replace(/\s*·\s*undefined\b/g, '').trim() || r.id;

/** Status glyph for a run/product verdict. */
const statusGlyph = (status: string): React.ReactNode => {
  const color = status === 'pass' ? T.ok : status === 'fail' ? T.danger : status === 'check' ? T.warn : T.muted;
  const glyph = status === 'pass' ? '✅' : status === 'fail' ? '❌' : status === 'check' ? '⚠️' : '·';
  return React.createElement('span', { style: { color } }, glyph);
};

/**
 * Glyph for a canonical judgement. 'not-excluded' gets a hollow dot, NOT a check:
 * the word (不排除可行) is the claim, and a ✅ would silently drop its two negations.
 */
const judgementGlyph = (j: RunJudgement | null): React.ReactNode => {
  const color = j === 'excluded' ? T.danger : j === 'difficult' ? T.warn : j === 'not-excluded' ? T.okInk : T.muted;
  const glyph = j === 'excluded' ? '✕' : j === 'difficult' ? '!' : j === 'not-excluded' ? '◦' : '·';
  return React.createElement('span', { style: { color, fontWeight: 700 } }, glyph);
};

const VERDICT_WORD: Record<string, string> = {
  unjudged: 'ui.verdict.unjudged', draft: 'ui.verdict.draft',
  pass: 'ui.verdict.pass', check: 'ui.verdict.check', fail: 'ui.verdict.fail',
  'not-excluded': 'ui.verdict.not-excluded', difficult: 'ui.verdict.difficult', excluded: 'ui.verdict.excluded',
  'hard-violation': 'ui.verdict.hard-violation', 'intent-flag': 'ui.verdict.intent-flag', skipped: 'ui.verdict.skipped',
};
const verdictWord = (v: string): string => t((VERDICT_WORD[v] ?? 'ui.verdict.unjudged') as any);
const verdictColor = (v: string | null): string =>
  v === 'not-excluded' ? T.okInk : v === 'excluded' ? T.danger : v === 'difficult' ? T.warnInk
    : v === 'pass' ? T.okInk : v === 'fail' ? T.danger : v === 'check' ? T.warnInk : T.muted;

/**
 * One row of the 未登记 list. The host's scan (shared with delivery_audit) says
 * whether a file is importable and previewable; the panel does not re-derive it.
 */
export interface UnregisteredFileRow {
  path: string;
  bytes: number;
  modified: string;
  severity: 'blocked' | 'warn';
  format: string;
  importable: boolean;
  previewable: boolean;
}

/** Facts the preview route returns as headers — a file has no version to read them from. */
export interface FileMeta {
  format: string;
  /** False for STL: its numbers are whatever the author used, and we say so. */
  unitsMm: boolean;
  solid: boolean;
  shells: number;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Measurement annotations
//
// Probe dots are drawn in SCREEN space: a fixed pixel diameter that does not
// grow when you zoom in, and with depth testing off so a dot sitting on a wall
// is still visible next to it. The old world-space sphere (2% of the part's
// bounding radius) covered a 0.5mm wall completely as soon as you zoomed in —
// which made exactly the thin features unmeasurable.
// ---------------------------------------------------------------------------
/**
 * The section body is the FUNCTION AREA, and it is paid for by the viewport:
 *   viewportH = stageAvail − bodyH
 * so a taller body is a shorter viewport (the viewport never moves, it shrinks).
 *
 * The viewport's shape is now a bandwidth the user sets, not a square:
 *   default 4:3 (viewportH = 0.75 × width), flattest allowed 16:9 (0.5625 × width).
 * Flat is not free — the camera fit is bound by the SHORTER side, so 4:3 shows
 * the model at 75% of its square size and 16:9 at 56% — but past 1:1 extra
 * height is only empty margin, so flattening is the one direction that buys
 * content area with something other than wasted space.
 */
const BODY_MIN_PX = 110;
const VIEWPORT_RATIO_DEFAULT = 3 / 4;   // 4:3
const VIEWPORT_RATIO_MIN = 9 / 16;      // 16:9
/** Details-region content modes: the fixed tabs or one of the in-page panes. */
type DetailsPane = 'tab' | 'inbox' | 'audit' | 'tray';

const DOT_PX = 7;
const MEASURE_COLOR = 0xff3040;
const THICK_COLOR = 0x00838f;
/** How close a click must be to a mesh vertex before it snaps onto it. */
const SNAP_PX = 9;
/** The cut plane's own outline, so the section reads as a plane and not a hole. */
const SECTION_COLOR = 0xf0a020;
/**
 * The cut FACE. Between the body blue and the interior tint so the
 * cut reads as cut material rather than as a hole into the part.
 */
const CAP_COLOR = 0x6d90b8;
/** Unit sphere, scaled per frame; shared, so never disposed per marker. */
const DOT_GEO = new THREE.SphereGeometry(1, 12, 8);

/** Hold every dot at DOT_PX on screen, whatever the camera distance. */
function scaleScreenDots(dots: THREE.Object3D[], camera: THREE.PerspectiveCamera, viewportH: number): void {
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const h = Math.max(1, viewportH);
  for (const d of dots) {
    const dist = camera.position.distanceTo(d.position);
    d.scale.setScalar(Math.max((DOT_PX * dist * tanHalfFov) / h, 1e-5));
  }
}

/**
 * Section cut: keep the half AWAY from the plane's normal, so the removed half is
 * the one facing the default (above/front) camera and the view looks INTO the part.
 * The old plane sat at `box.max.z` with normal (0,0,-1), which keeps everything —
 * the ◐剖切 toggle was a no-op.
 *
 * 2026-11-26 (U20): the cut is a plane, not an axis. `mode: 'axis'` derives the
 * plane from the slider (`pos`, `axis`), `mode: 'plane'` uses `normal`/`pointMm`
 * verbatim; everything downstream (clip, cap, outline, picking) is the same code.
 *
 * `axisIndex` / `clipCut` live in ./section.ts (with the picking maths) so the
 * arithmetic is testable without a browser.
 */

export interface ClipState {
  on: boolean;
  /**
   * `axis` = the X/Y/Z shortcut; `view` = the plane the user froze from the camera.
   *
   * There is deliberately NO free plane any more: aiming a plane with azimuth and
   * elevation produced cuts nobody could aim on purpose, and the cap showed slivers
   * where the plane grazed triangles. "Cut parallel to what I am looking at" plus a
   * depth slider is the gesture a person actually has.
   */
  mode: 'axis' | 'view';
  /** Slider fraction 0..1: along `axis`, or along the frozen view normal. */
  pos: number;
  axis: 'x' | 'y' | 'z';
  /** `view` mode: the camera direction frozen when the user pressed "cut along view". */
  normal: [number, number, number];
  /** true = keep the side opposite the normal (the axis habit: keep z ≤ cut). */
  keepNegative: boolean;
}

/** `view` mode's position: the 0..1 slider mapped onto ±half-diagonal along the normal. */
export function planeOffsetOf(pos: number): number {
  return pos * 2 - 1;
}

/**
 * The unit vector the camera looks along (from the camera into the scene).
 *
 * Reads the world matrix directly instead of calling `getWorldDirection(target)`: that
 * method needs a real Vector3 (`target.set(...).normalize()`), so handing it a plain
 * object throws — and the caller's click handler died silently, leaving the cut on the
 * previous normal (measured: the "along view" cut kept the z axis, i.e. the same cap
 * area as the axis cut, which is how the sandbox assertion noticed).
 */
export function viewNormalFromCamera(camera: { position: { x: number; y: number; z: number }; matrixWorld?: { elements: ArrayLike<number> }; updateWorldMatrix?: (parents: boolean, children: boolean) => void }): [number, number, number] {
  camera.updateWorldMatrix?.(true, false);
  const elements = camera.matrixWorld?.elements;
  if (elements && elements.length >= 11) {
    // three stores "forward" as the NEGATED third column of the rotation.
    const nx = -Number(elements[8]);
    const ny = -Number(elements[9]);
    const nz = -Number(elements[10]);
    const length = Math.hypot(nx, ny, nz);
    if (length > 1e-9) return [nx / length, ny / length, nz / length];
  }
  // Fallback: look at the origin. Used only by a camera stub with no matrix.
  const length = Math.hypot(camera.position.x, camera.position.y, camera.position.z) || 1;
  return [-camera.position.x / length, -camera.position.y / length, -camera.position.z / length];
}

/** The one place a clip state becomes a plane; null when the section is off. */
export function clipPlaneOf(clip: ClipState, box: THREE.Box3 | null | undefined): SectionPlane | null {
  if (!clip.on || !box) return null;
  if (clip.mode === 'axis') return axisPlane(clip.axis, clipCut(box, clip));
  // The position is derived, never stored: the slider is the only place it lives,
  // so a stale `pointMm` cannot outlive a part switch or a bbox change.
  return { pointMm: planePointFor(box, clip.normal, planeOffsetOf(clip.pos)), normal: clip.normal };
}

/**
 * A unit normal from two angles in degrees (azimuth about z, elevation from the
 * xy-plane). Kept because tests and the previous caption used it; the UI no longer
 * aims a plane by angles (U20 revision 2026-11-27).
 */
export function normalFromAngles(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
}

/**
 * Where the free plane sits: the bbox centre, pushed along the normal by `offset`
 * (−1..1 of the half-diagonal). Expressing the position in the box's own size is
 * what makes the same slider mean "middle" on a 10mm bracket and a 300mm frame.
 */
export function planePointFor(
  box: THREE.Box3 | null | undefined,
  normal: readonly [number, number, number],
  offset: number,
): [number, number, number] {
  if (!box) return [0, 0, 0];
  const centre = box.getCenter(new THREE.Vector3());
  const halfDiagonal = box.getSize(new THREE.Vector3()).length() / 2;
  return [
    centre.x + normal[0] * halfDiagonal * offset,
    centre.y + normal[1] * halfDiagonal * offset,
    centre.z + normal[2] * halfDiagonal * offset,
  ];
}

/**
 * Crease-edge opacity, split between the two copies.
 *
 * They composite: 1 − (1 − 0.04)(1 − 0.40) ≈ 0.42 on the kept half, which is the
 * single-overlay value the panel drew before the split — so "no section" looks
 * unchanged. On the cut half only the ghost copy lands, i.e. 0.04: the user's
 * settled value ("隐约看到轮廓即可"). The ghost says "this is what was removed";
 * it is not a second subject, which is also why the creases can be switched off
 * entirely — see `edgesOn`.
 */
/**
 * Backdrop gradient strength, as a multiple of each preset's authored stops.
 *
 * 1.2 is the value the user settled on with the (now removed) live slider: at 1.0
 * the ramp is studio-subtle, at 1.2 it reads as depth without turning into a
 * vignette.
 */
const BACKGROUND_GRADIENT_STRENGTH = 1.2;

/**
 * Ambient-occlusion strength: a multiplier on the SSAO kernel radius.
 *
 * 1 is the calibrated value (`radius * 0.12`); the temporary slider that explored
 * 0…2 is gone, but the factor stays because the maths reads better with a named
 * knob than with a bare 0.12 at the call site.
 */
const AO_STRENGTH = 1;

const EDGE_GHOST_OPACITY = 0.04;
const EDGE_KEPT_OPACITY = 0.4;

function applyClip(
  mesh: THREE.Mesh,
  clip: ClipState,
  tint?: THREE.Mesh | null,
  /**
   * The "kept side" crease overlay (see the edge pair in the scene build).
   *
   * It is the ONLY edge overlay that gets the clip plane: the ghost one is
   * deliberately left unclipped so the removed half stays as a wireframe. That
   * asymmetry is the effect, not an oversight — assert it in accept-lighting.
   */
  edges?: THREE.LineSegments | null,
): void {
  const material = mesh.material as THREE.Material & { clippingPlanes?: THREE.Plane[] | null };
  const box = (mesh.geometry as THREE.BufferGeometry).boundingBox;
  const plane = clipPlaneOf(clip, box);
  const clipped = plane ? clippingPlane(plane, clip.keepNegative) : null;
  const planes = clipped
    ? [new THREE.Plane(new THREE.Vector3(...clipped.normal), clipped.constant)]
    : null;
  const countChanged = (material.clippingPlanes?.length ?? 0) !== (planes?.length ?? 0);
  material.clippingPlanes = planes;
  material.side = clip.on ? THREE.DoubleSide : THREE.FrontSide;
  // Only a change in the *number* of planes needs a shader rebuild; sliding the
  // plane must not recompile every frame (three re-uploads the plane values per
  // frame — verified in WebGLClipping.setState → projectPlanes).
  if (countChanged) material.needsUpdate = true;

  const tm = tint?.material as (THREE.Material & { clippingPlanes?: THREE.Plane[] | null }) | undefined;
  if (tint && tm) {
    tm.clippingPlanes = planes;
    tint.visible = clip.on;
    if (countChanged) tm.needsUpdate = true;
  }

  const em = edges?.material as (THREE.Material & { clippingPlanes?: THREE.Plane[] | null }) | undefined;
  if (edges && em) {
    const edgeCountChanged = (em.clippingPlanes?.length ?? 0) !== (planes?.length ?? 0);
    em.clippingPlanes = planes;
    if (edgeCountChanged) em.needsUpdate = true;
  }
}


/**
 * One line for the record picker. The identifying bits (id, kind, when) come
 * first so a narrow lane truncates the *description*, never the identity:
 * "v030 · 最新 · 09-28 16:08 — …" degrades to "v030 · 最新 · 09-…".
 */
const recordLabel = (r: PartRecord, isLatestVersion = false): string => {
  if (r.type === 'version') {
    const tag = isLatestVersion ? tr('ui.row.latest') : '';
    // "导入" rides in the row, not only in the tooltip: which revisions came
    // from outside is the thing a human scans a part's history for.
    const from = r.source === 'imported' ? tr('ui.row.imported') : r.source === 'merged' ? tr('ui.row.merged') : '';
    const broken = r.solid === false ? tr('ui.row.nonSolid') : '';
    return `${r.id} · ${tag}${from}${broken}${fmtTime(r.timestamp)} — ${r.title || tr('ui.row.noIntent')}`.slice(0, 96);
  }
  // "已被 rNNN 取代" rides in the row: with 36 runs in a project, whether a
  // record is still the current answer is the first thing a human needs, and
  // the timestamp alone does not say it (a run can be newer and still not
  // supersede a different subject).
  const replaced = r.supersededBy ? tr('ui.row.superseded', { id: r.supersededBy }) : '';
  // Evidence expires with the version it cites (DESIGN §22): a run that still
  // says "pass" over geometry a part has since replaced must say so in the row.
  const stale = r.staleVersionIds?.length ? tr('ui.row.basedOld', { versions: r.staleVersionIds.join(', ') }) : '';
  // The name comes from the PARTS (`displayTitle`), not the version ids: fifteen
  // motion runs about the same mechanism are indistinguishable by `v014+v025+v026`.
  // Time leaves the row: the list is already newest-first and the tooltip keeps it,
  // while the width goes to the two things that tell runs apart — what it is, and
  // what it found.
  return `${r.id} · ${replaced}${stale}${runTitle(r)} — ${r.summary}`.slice(0, 96);
};

/** A version element for legacy callers that still build this shape. */
export interface VersionEntry {
  id: string;
  timestamp: string;
  userIntent: string;
  parentVersion: string | null;
  status: string;
}

export interface AssemblyPair {
  partA: string;
  partB: string;
  intersectionVolume: number;
  minDistance: number;
  status: string;
}

export interface AssemblyReportView {
  overallStatus: string;
  thresholdMm: number;
  parts: { name: string; watertight: boolean; volume: number; triangles?: number }[];
  pairs: AssemblyPair[];
}

let connectionService: any = null;
let sessionsService: any = null;
let conversationService: any = null;
let rootCtx: any = null;
export function setClientServices(opts: { connection?: any; sessions?: any; conversation?: any; root?: any }) {
  if (opts.connection) connectionService = opts.connection;
  if (opts.sessions) sessionsService = opts.sessions;
  if (opts.conversation) conversationService = opts.conversation;
  if (opts.root) rootCtx = opts.root;
}

/**
 * Project scope lives in its own module (client/project.ts) so this file and
 * the playback views can build `/api/cad/...` URLs without importing each other.
 */
export { currentProject, withProject } from './project';

/**
 * Resolve the live session's identity, its Agent scope, and its SessionFace.
 *
 * `sessions.list` is the read face (`{ current }`); `sessions.scope(id)` mints
 * an Agent-scoped ctx; `sessions.sessionOf(actx)` is the documented way to get
 * the face behind it (feature code never sees the concrete Session class).
 */
function liveSession(): { sessionId: string; actx: any; face: any } | null {
  try {
    // `getSnapshot()` is the SnapshotStore reader (see client/project.ts); the
    // others are fallbacks for a differently shaped store.
    const state = sessionsService?.list?.getSnapshot?.()
      ?? sessionsService?.list?.get?.()
      ?? sessionsService?.list?.value;
    // `current` was removed from the list snapshot in the 2026-10-03 dsh
    // upgrade (DESIGN §18) — resolve structurally like project.ts does.
    const sessionId = state?.current ?? currentSessionId();
    if (!sessionId) return null;
    const actx = sessionsService?.scope?.(sessionId);
    if (!actx) return null;
    return { sessionId, actx, face: sessionsService?.sessionOf?.(actx) ?? null };
  } catch {
    return null;
  }
}

/**
 * Put one screenshot into the conversation, image and all.
 *
 * The image is a durable attachment end to end: the browser keeps only a draft
 * (object URL + bytes), `conversation.sendSession` base64-encodes it into a
 * `{type:'image', mediaType, data, name}` prompt part, the Host admits those
 * bytes through `ctx.attachments` and the model context keeps only the
 * reference. Nothing is written to the transcript as inline data.
 *
 * Mode is always `'queue'`: a screenshot must never interrupt a running turn.
 *
 * Fallback chain, in order:
 *   1. `sendSession` — the message appears in the conversation and is sent.
 *   2. `input.for(actx).addAttachments(ids)` — parked in the composer, one Send
 *      away. This is the documented behaviour after a failed send too: the
 *      drafts stay registered so the composer can present them.
 *   3. nothing — the caller falls back to clipboard / tray.
 */
async function sendImageToSession(
  blob: Blob,
  name: string,
  text: string,
): Promise<{ how: 'sent' | 'composer' | 'failed'; reason?: string }> {
  const s = liveSession();
  // Failures must be visible, not swallowed: this path depends on three
  // services being mounted in the exact wire shape, so the reason is logged
  // and surfaced in the hint instead of silently degrading to the clipboard.
  const fail = (reason: string) => {
    try { console.warn('[cad-harness] screenshot could not be sent to the session:', reason); } catch { /* console may be gone */ }
    return { how: 'failed' as const, reason };
  };
  if (!s || !conversationService?.createDrafts) return fail(tr('ui.send.noSession'));
  const drafts: any[] = [];
  const release = () => { try { conversationService?.releaseDraftAttachments?.(drafts); } catch { /* nothing to release */ } };
  try {
    const file = new File([blob], name, { type: 'image/png' });
    drafts.push(...(conversationService.createDrafts(s.sessionId, [file]) ?? []));
    const ids = drafts.map((d: any) => d.id).filter(Boolean);
    if (ids.length === 0) return fail(tr('ui.send.draftFailed'));

    if (s.face && typeof conversationService.sendSession === 'function') {
      try {
        const outcome = await conversationService.sendSession(s.face, text, ids, 'queue');
        if (outcome?.kind === 'success') return { how: 'sent' };
        release();
        return fail(tr('ui.send.rejected'));
      } catch (e) {
        // A thrown sendSession keeps its drafts registered, so parking them in
        // the composer below is safe and loses nothing.
        const reason = String((e as Error)?.message ?? e);
        const input = conversationService?.input?.for?.(s.actx);
        if (input?.addAttachments?.(ids)) return { how: 'composer', reason };
        release();
        return fail(reason);
      }
    }

    const input = conversationService?.input?.for?.(s.actx);
    if (input?.addAttachments?.(ids)) return { how: 'composer', reason: tr('ui.send.unavailable') };
    release();
    return fail(tr('ui.send.inputUnavailable'));
  } catch (e) {
    release();
    return fail(String((e as Error)?.message ?? e));
  }
}

/** The part of DSH's InputActions this panel needs for the auto caption. */
interface ComposerInputActions {
  captureInsertion?: () => unknown;
  insertText?: (text: string, span: unknown) => boolean;
}

/**
 * Park one screenshot in the session's COMPOSER as a pending draft attachment
 * (image + editable auto caption) instead of sending it.
 *
 * Why this exists next to sendImageToSession: the capture button is a viewing
 * gesture, not a send gesture. The image should be visible in the input box the
 * user is about to type into, and only Enter/发送 should commit it — without
 * opening the capture dialog. The old dialog survives as the lossless fallback
 * when the composer refuses (submission in flight / no session / old shell), so
 * a failed insert never silently sends or drops the shot.
 *
 * The image is the same durable-attachment chain as the other path: the browser
 * creates a draft (object URL + bytes), the composer owns it, and the Host only
 * sees the bytes when the user submits. Nothing is sent here.
 */
async function insertImageIntoComposer(
  blob: Blob,
  name: string,
  caption: string,
  inputActions?: ComposerInputActions,
): Promise<{ how: 'inserted' | 'failed'; reason?: string }> {
  const s = liveSession();
  const fail = (reason: string) => {
    try { console.warn('[cad-harness] screenshot could not be inserted into the composer:', reason); } catch { /* console may be gone */ }
    return { how: 'failed' as const, reason };
  };
  if (!s || !conversationService?.createDrafts) return fail(tr('ui.send.noSession'));
  const drafts: any[] = [];
  const release = () => { try { conversationService?.releaseDraftAttachments?.(drafts); } catch { /* nothing to release */ } };
  try {
    const file = new File([blob], name, { type: 'image/png' });
    drafts.push(...(conversationService.createDrafts(s.sessionId, [file]) ?? []));
    const ids = drafts.map((d: any) => d.id).filter(Boolean);
    if (ids.length === 0) return fail(tr('ui.send.draftFailed'));
    const input = conversationService?.input?.for?.(s.actx);
    if (typeof input?.addAttachments !== 'function') {
      release();
      return fail(tr('ui.send.inputUnavailable'));
    }
    // addAttachments refuses while admission is frozen (a submission is in
    // flight). Do not fall through to sendSession here: the caller hands the
    // same capture to the dialog so the user can decide what happens next.
    if (!input.addAttachments(ids)) {
      release();
      return fail(tr('ui.send.rejected'));
    }
    // The caption is the only handle a later reader has on these pixels (view
    // pose, section, measurements are not readable from the image). Put it in
    // the draft as ordinary editable text, exactly where the user will type.
    if (caption) {
      let inserted = false;
      try {
        if (inputActions?.captureInsertion && inputActions?.insertText) {
          inserted = inputActions.insertText(`${caption}\n`, inputActions.captureInsertion()) === true;
        }
      } catch { inserted = false; }
      if (!inserted) {
        // Older shells may not hand InputActions to this slot. setDraft is
        // safe only on an empty draft (it removes reference chips otherwise).
        try {
          const draft = input.state?.getSnapshot?.()?.draft ?? '';
          if (draft === '') input.setDraft?.(`${caption}\n`);
        } catch { /* the image is attached; only the caption is missing */ }
      }
    }
    try { input.focus?.(); } catch { /* focusing is best-effort */ }
    return { how: 'inserted' };
  } catch (e) {
    release();
    return fail(String((e as Error)?.message ?? e));
  }
}

export interface FluidReportView {
  overallStatus: string;
  metrics: {
    particleCount0: number;
    escaped: number;
    active: number;
    outletArrivalRatio: number;
    penetrationCount: number;
    timeToOutletSteps: number | null;
  };
  frames?: string[];
}

export interface PhysicsReportView {
  metrics: {
    settledPenetrationMm: number;
    maxPenetrationMm: number;
    fellOver: Record<string, boolean>;
    jointViolations: string[];
    settled: boolean;
  };
  finalPositions: Record<string, number[]>;
  durationSec: number;
}

// ---------------------------------------------------------------------------
// Layout primitives
//
// The panel is preview-first: the 3D viewport owns every pixel the chrome does
// not need, and is the first thing on screen. Reports, parameters and exports
// fold into one-line disclosures below it, and version history is a single
// dropdown line above it rather than a chip grid.
//
// The viewport is deliberately NOT a forced square. Forcing one spends the
// dock's height on nothing (the old layout left a 411px empty details box at
// 380×900) while the model itself never grows past the *panel width* anyway.
// It takes the leftover height instead, which is what a tall sidebar has to
// give; `fitDistance` keeps the framing correct in either orientation.
//
// The status band is the one line of chrome that lives at the very bottom: it
// answers "what am I looking at, and is it healthy" without competing with the
// viewport (muted, 11px, one ellipsised line).
// ---------------------------------------------------------------------------

/**
 * A requirement in drawing notation: `0 ±0.05`, `0.2 0.1–0.3`, `±0.5°`.
 *
 * Two different "no requirement" cases are said differently — `skipped` means the
 * manifest declared none (the interface is unevaluable), anything else means the
 * report predates the echo (an old report, not a pass).
 */
const reqText = (
  e?: { quantity?: string; nominal?: number; min?: number; max?: number },
  verdict?: string,
): string => {
  if (!e) return verdict === 'skipped' ? tr('ui.qty.undeclared') : tr('ui.qty.noEcho');
  const symmetric = e.min !== undefined && e.max !== undefined && Math.abs(e.min + e.max) < 1e-9;
  const range = symmetric ? `±${Math.abs(e.min as number)}` : `${e.min ?? '−∞'}–${e.max ?? '+∞'}`;
  const unit = e.quantity === '角度' ? '°' : e.quantity === '预紧力' || e.quantity === '弹簧力' || e.quantity === '插入力' ? 'N' : '';
  const nominal = e.nominal === undefined ? '' : String(e.nominal);
  return `${nominal} ${range}${unit}`.trim();
};

/** An undeclared pair's gap, said the way it matters (a clash beats a gap). */
const gapText = (u: { minDistance: number; intersectionVolume: number }): string =>
  u.intersectionVolume > 0 ? `${tr('rf.interference')} ${u.intersectionVolume.toFixed(1)}mm³` : `${u.minDistance.toFixed(2)}mm`;

const fmtTime = (ts: string): string => {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** A file's size, in the unit a human reads (the list shows bytes otherwise). */
const fmtBytes = (n: number): string =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

/** Compact input used by the 未登记 import form (the dialog owns its own styles). */
const fieldStyle: React.CSSProperties = {
  fontSize: 11, padding: '2px 4px', border: `1px solid ${T.line}`, borderRadius: 4,
  minWidth: 0, boxSizing: 'border-box', background: T.plate,
};

const S: Record<string, React.CSSProperties> = {
  panel: {
    padding: 12, display: 'flex', flexDirection: 'column', gap: 5,
    // Explicit, not inherited: in the host's dark mode the body ink is light and
    // the panel used to leave every uncoloured label to inherit it.
    color: T.ink,
    height: '100%', minHeight: 0, boxSizing: 'border-box', overflow: 'hidden',
    position: 'relative',
  },
  // Errors float over the panel instead of taking a row: a row would push every
  // region down (including the viewport, which then re-fits the camera).
  error: {
    position: 'absolute', top: 4, left: 8, right: 8, zIndex: 30,
    padding: '4px 8px', borderRadius: 6, fontSize: 12,
    background: T.dangerSoft, border: `1px solid ${T.dangerLine}`, color: T.dangerText,
  },
  // Agent attention: a standing strip, not an overlay. It costs one row above
  // the bar, and it yields to manual navigation (the inbox keeps the row).
  attention: {
    display: 'flex', alignItems: 'center', gap: 6, flex: 'none', minWidth: 0,
    padding: '3px 8px', borderRadius: 6, fontSize: 11,
    background: T.warnSoft, border: `1px solid ${T.warnLine}`, color: T.warnInk,
  },
  // Same slot as `error` but amber: a standing condition, not a failure.
  notice: {
    position: 'absolute', top: 4, left: 8, right: 8, zIndex: 30,
    padding: '4px 8px', borderRadius: 6, fontSize: 11, lineHeight: 1.35,
    background: T.warnSoft, border: `1px solid ${T.warnLine}`, color: T.warnInk,
  },
  bar: { display: 'flex', alignItems: 'center', gap: 5, flex: 'none', flexWrap: 'nowrap', minWidth: 0 },
  // Every region except the viewport keeps a fixed footprint. The viewport is
  // the only flexible one, so a mode toggle, a hint or an opened disclosure must
  // never resize it: resizing re-fits the camera (aspect changes) and the model
  // visibly jumps — which is what "点击测量之后图像位置变了" was.
  // The viewport takes the dock's leftover height. The square is now the *floor*
  // (aspect-ratio gives the flex base size), not the ceiling: with slack it grows
  // into a portrait panel, and it only shrinks below square when the dock is too
  // short for everything — because a shorter viewport means a *smaller model*
  // (the fit is bound by the shorter side), which must be the last thing to give.
  stage: {
    // Basis = the FLATTEST allowed ratio (16:9): the real height then comes from
    // what the section body leaves, and the basis can never force a shrink.
    position: 'relative', width: '100%', aspectRatio: '16 / 9', flex: '1 1 auto', minHeight: 120,
    background: T.stage, border: `1px solid ${T.edge}`, borderRadius: 10, overflow: 'hidden',
  },
  row: { display: 'flex', alignItems: 'center', gap: 6, flex: 'none', minWidth: 0 },
  select: {
    flex: '1 1 120px', minWidth: 0, height: 26, fontSize: 12, padding: '0 6px',
    border: `1px solid ${T.line}`, borderRadius: 6, background: T.plate, color: T.ink,
  },
  caption: {
    fontSize: 11, lineHeight: 1.45, color: T.soft, flex: 'none',
    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
  },
  // The section body gives its height ALL back before the viewport loses a
  // pixel: a huge shrink factor means "the section scrolls, the model does not
  // shrink".
  // Reserved feedback block: two fixed lines, present whether or not a mode is
  // active. Idle it carries the standing instructions, active it carries the
  // measured value plus the instruction — same 38px either way.
  // ONE reserved line: the tools moved into the viewport, so the standing
  // "what each button does" paragraph is gone. Still fixed height — the value /
  // instruction for the active mode has to fit in this same 20px.
  feedback: {
    display: 'flex', flexWrap: 'nowrap', alignItems: 'center', columnGap: 6,
    // 25px: at 20 the 清除壁厚 button lost its bottom edge.
    height: 25, flex: 'none', overflow: 'hidden', minWidth: 0,
  },
  // Section strip: one 26px row of tabs replaces the accordion's per-section
  // header rows (4 x 26px), so the height the table of contents used to eat now
  // holds content. Fixed height, like every region except the viewport.
  tabs: {
    display: 'flex', alignItems: 'center', gap: 2, flex: 'none',
    height: 26, flexWrap: 'nowrap', overflow: 'hidden',
  },
  // The section body. FIXED basis (see the strip above): with `flex-basis: auto`
  // its natural height changed whenever content changed, which resized the
  // viewport and re-fitted the camera. Fixed basis + internal scroll moves
  // nothing. `minHeight` keeps one row reachable on a very short dock; below
  // that the viewport is the next to give, never the other way round.
  // The body height is a px basis chosen at runtime (see bodyH / autoBodyH).
  details: {
    // No maxHeight: the split is computed (4:3 viewport by default, adjustable to
    // 16:9), and a leftover 45% guard was silently capping it at 379px.
    flex: '0 100 158px', minHeight: 27,
    overflow: 'auto', scrollbarGutter: 'stable', display: 'flex', flexDirection: 'column',
  },
  // Bottom status band: the viewport keeps the spotlight, this is the caption.
  status: {
    flex: 'none', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0,
    minHeight: 22, padding: '3px 8px', marginTop: 2, borderRadius: 6,
    borderTop: `1px solid ${T.border}`, background: T.sunk,
    fontSize: 11, lineHeight: '16px', color: T.soft,
  },
  statusText: {
    flex: '1 1 auto', minWidth: 0, overflow: 'hidden',
    textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  hint: { fontSize: 11, color: T.muted, lineHeight: 1.5 },
};

/** One capture's facts, read once at capture time and reused by both exits. */
interface ShotDraftData {
  canvas: HTMLCanvasElement;
  label: string;
  /** Auto caption（视图/测量事实）— 机器生成，随图插入输入框或对话框。 */
  auto: string;
  /** 用户自己的话，与自动说明合并成一条消息发出。 */
  text: string;
  noteOverride?: string;
  /** Set when the capture came from a NON-latest version (DESIGN §20). */
  stale?: { version: string; latest: string };
  /** Camera pose and plane at capture time, for the copy-view call. */
  view?: ViewPose;
  section?: SectionPlaneFacts;
  /** Ready-to-paste cad_see call that re-renders this view. */
  copyCall?: string;
}

/** The fallback dialog also needs a preview URL for the same capture. */
interface ShotDraftState extends ShotDraftData {
  url: string;
}

export function CadPanel(props?: {
  useTabInfo?: () => any;
  /** Sidebar-tab standard prop: composer actions used to carry the auto caption. */
  inputActions?: ComposerInputActions;
}): React.ReactElement {
  useLocaleRevision();
  // The browse tree is 零件 → 记录(版本|运行). Two choices, both explicit: which
  // part you are working on, and which of its records you are looking at. The
  // record's own `type` decides what fills the viewport.
  const [parts, setParts] = useState<PartProduct[]>([]);
  const [scene, setScene] = useState<RunProduct[]>([]);
  /** Selected subject: a part id, or the cross-part scene bucket. */
  const [subjectId, setSubjectId] = useState<string>('');
  /** Selected record inside that subject (version or run id). */
  const [recordId, setRecordId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * Which PROJECT the panel is looking at. '' until the project list resolves;
   * after that it is an absolute project dir. Without an explicit selection the
   * panel follows the conversation default (binding, else cwd); a human pick is
   * an override and survives a session switch while that project still exists.
   */
  const [workspaceCwd, setWorkspaceCwd] = useState<string>(() => projectOverride() ?? currentProject());
  /** Corpora discoverable under the session's workspace root. */
  const [workspaces, setWorkspaces] = useState<WorkspaceEntry[]>([]);
  /**
   * Whether {@link workspaces} is a successful discovery result, not merely the
   * initial empty array. The validation effect below must not clear an explicit
   * selection just because the list has not arrived (or the endpoint failed) —
   * that made a remount or the sandbox's `?project=` stand-in look "unselected"
   * and disabled everything that reads `workspaceCwd` (assembly manifest, import).
   */
  const [workspacesReady, setWorkspacesReady] = useState(false);
  /** Bumped on a session switch so the discovery effect re-runs. */
  const [scopeTick, setScopeTick] = useState(0);
  /**
   * The active session and its conversation-scoped default corpus. The panel is
   * a shared tab, so these move when the human switches conversations; an
   * explicit project selection (override) still wins over the default.
   */
  const [sessionIdState, setSessionIdState] = useState<string>(() => currentSessionId());
  const [defaultProject, setDefaultProject] = useState<string>(() => conversationProject());
  /**
   * Bumped when the products tree changes. The project dropdown shows each
   * corpus's part/version COUNTS, and those counts only move when a tool writes;
   * refreshing the list on every products change keeps it from aging silently
   * behind the tree the panel is already showing.
   */
  const [workspaceTick, setWorkspaceTick] = useState(0);
  /**
   * The session cwd as the last poll resolved it. State (not the module getter)
   * because the discovery effect must re-run the moment the session list
   * resolves — on first mount the cwd is still '' and a one-shot fetch would be
   * lost, leaving the dropdown empty forever.
   */
  const [sessionDir, setSessionDir] = useState('');
  /** Last session identity the panel painted; a switch must not reuse its scene. */
  const lastSessionRef = useRef('');
  /**
   * The sidebar seat hands the tab body its framework-bound readers as props
   * (`useTabInfo`), the sandbox preview mounts the same component with none.
   * Navigation params ride that reader; the effect below applies each revision
   * once. Declared here because `applyProducts` consumes the pending target.
   */
  const useTabInfo = (props as { useTabInfo?: () => any } | undefined)?.useTabInfo;
  const tabInfo = useTabInfo ? useTabInfo() : undefined;
  const navigation = tabInfo?.tab?.navigation as
    | { revision: number; params?: { project?: string; partId?: string; versionId?: string; runId?: string } }
    | undefined;
  /** The navigation revision already applied; a remount must not replay it. */
  const navAppliedRef = useRef('');
  /** Part (or run) waiting for the tree of the project a navigation named. */
  const pendingNavRef = useRef<{ partId?: string; versionId?: string; runId?: string } | null>(null);

  /**
   * The agent's "please look at this" pins for THIS conversation.
   *
   * The panel derives liveness on every render: a pin is live only while its
   * record is still current (version is the part's head, part not retired) and
   * the human has not spent it. Superseded pins vanish without a cleanup job —
   * that lifecycle was agreed with the user, and the store deliberately does
   * not know what "current" means.
   */
  const [attention, setAttention] = useState(() => attentionSnapshot());
  // The button stylesheet (hover/pressed/focus). One install per mount; the
  // disposer removes it only when the last panel goes away, so a remount cannot
  // leave the page with unstyled — i.e. un-hoverable — buttons.
  useEffect(() => installControlStyles(), []);
  useEffect(() => subscribeAttention(() => setAttention(attentionSnapshot())), []);
  /** Newest pin time the human dismissed the strip for; a newer raise shows it again. */
  const [attentionDismissedAt, setAttentionDismissedAt] = useState(0);
  /** Pin key the human navigated away from: the strip yields, the inbox keeps it. */
  const [attentionMuted, setAttentionMuted] = useState('');
  /** Who owns the current selection: the human's own gesture, or an agent target. */
  const selectionSourceRef = useRef<'user' | 'agent'>('agent');
  /** True once an address / target / human gesture decided the initial object. */
  const explicitSelectionRef = useRef(false);
  /** Project whose one-shot default object already ran. */
  const defaultMachineAppliedForRef = useRef('');
  /** Latest tab info (visible? expanded?), readable from effects. */
  const tabInfoRef = useRef<any>(null);
  tabInfoRef.current = tabInfo;
  /** Latest selection, readable from effects that must not re-subscribe. */
  const selectionRef = useRef<{ subject: string; record: string | null }>({ subject: '', record: null });
  selectionRef.current = { subject: subjectId, record: recordId };
  /** Where to return after an agent jump (the "← 退回" button). */
  const [attentionBack, setAttentionBack] = useState<
    { project: string; kind: string; subject: string; record: string | null } | null
  >(null);
  /** The project the panel is showing: explicit selection, else conversation default. */
  const currentViewProject = () => workspaceCwd || currentProject();
  /** What the view is, for the target effect (which must not re-subscribe). */
  const viewStateRef = useRef<{ project: string; kind: string }>({ project: '', kind: 'machine' });
  const attentionFor = (pin: AttentionPinView) => parts.find((part) => part.id === pin.partId) ?? null;
  const attentionName = (pin: AttentionPinView): string => {
    const part = pin.partId ? attentionFor(pin) : null;
    if (part) return part.name;
    // A run pin without a part anchor is named by its run id; the note says what
    // kind of playback it is.
    return pin.kind === 'run' ? pin.id : (pin.partId ?? pin.id);
  };
  const goToAttention = (pin: AttentionPinView) => {
    selectionSourceRef.current = 'agent';
    setAttentionBack({ project: workspaceCwd, kind, subject: subjectId, record: recordId });
    // A RUN pin opens the playback, not its first part: a fluid run cites one
    // body but is a machine-level phenomenon, and "look at this" means play it.
    const run = pin.kind === 'run' ? allRuns.find((row) => row.id === pin.id) ?? null : null;
    if (pin.project && pin.project !== currentViewProject()) {
      setWorkspaceCwd(pin.project);
      setProjectOverride(pin.project);
      pendingNavRef.current = run ? { runId: run.id } : { partId: pin.partId, versionId: pin.id };
      void refreshProducts();
    } else if (run) {
      setKind(browseKindOf(run));
      setSubjectId(SCENE);
      setRecordId(run.id);
    } else if (pin.partId) {
      setKind('part');
      setSubjectId(pin.partId);
      setRecordId(pin.id);
    }
    void spendAttentionNow(pin.key);
  };
  const backFromAttention = () => {
    const back = attentionBack;
    if (!back) return;
    setAttentionBack(null);
    if (back.project && back.project !== currentViewProject()) {
      setWorkspaceCwd(back.project);
      setProjectOverride(back.project);
      void refreshProducts();
    }
    setKind(back.kind as typeof kind);
    setSubjectId(back.subject);
    setRecordId(back.record);
  };
  /**
   * What the host says about tool visibility (null until it answers). The
   * panel's own half of this plugin is global while the model's half is
   * preset-scoped, so the human can be looking at a CAD panel whose session
   * cannot call a single CAD tool — see the notice near the top of the render.
   */
  const [cadScope, setCadScope] = useState<CadScope | null>(null);
  /**
   * Viewport ground: an EXPLICIT choice, or null = follow the host theme.
   * The stored value is null when the user never picked one, so the default can
   * move with light/dark instead of freezing on the palette it was born in.
   */
  const [bgChoice, setBgChoice] = useState<string | null>(() => loadBackgroundId());
  // Repaint when the host flips `data-ds-dark-theme`; without this an "auto"
  // ground would keep the old default until the next poll re-render.
  const [, bumpTheme] = useState(0);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => bumpTheme((v) => v + 1));
    observer.observe(document.body, { attributes: true, attributeFilter: [DARK_ATTRIBUTE] });
    return () => observer.disconnect();
  }, []);
  /**
   * TEMPORARY (remove before 0.2.2 ships): backdrop ramp strength, so the user
   * can tune "渐变差距再大一点" by eye instead of by description. 1 = authored
   * stops, 0 = flat, >1 = steeper. Persisted so a reload keeps the experiment.
   */
  const bgStrength = BACKGROUND_GRADIENT_STRENGTH;
  // No explicit pick → the theme's own ground (paper on light, midnight on dark).
  const bg = backgroundById(bgChoice ?? defaultBackgroundId(isDarkTheme()));
  /**
   * The live scene, so a background change repaints without rebuilding it —
   * a rebuild costs a WebGL context (see the build effect).
   */
  const bgSceneRef = useRef<THREE.Scene | null>(null);
  /** Latest ground for the async build to pick up (it resolves after this render). */
  const bgRef = useRef(bg);
  bgRef.current = bg;
  const bgStrengthRef = useRef(bgStrength);
  bgStrengthRef.current = bgStrength;


  const aoStrength = AO_STRENGTH;
  const aoStrengthRef = useRef(aoStrength);
  aoStrengthRef.current = aoStrength;

  /**
   * How the ground behaves — see ground.ts.
   *
   * `rig` (default) rides the camera, so the light↔ground angle never changes
   * and the shadow keeps its length at any pitch; the cost is that the further
   * you pitch away from the default elevation, the more the ground tilts in the
   * world. `world` keeps a real horizontal floor — the datum you need to judge
   * whether a part was placed level — at the price of the shadow shortening as
   * you look down.
   */
  const [groundMode, setGroundMode] = useState<GroundMode>(() => {
    try {
      const stored = localStorage.getItem('cad.viewportGround');
      return stored === 'rig' || stored === 'world' ? stored : DEFAULT_GROUND_MODE;
    } catch { return DEFAULT_GROUND_MODE; }
  });
  const groundModeRef = useRef(groundMode);
  groundModeRef.current = groundMode;
  /**
   * Crease edges on/off.
   *
   * ON by default — "shaded with edges" is what makes a 6 mm step on a 250 mm plate
   * readable. The switch exists because the overlay is a READING AID, not
   * decoration: on a busy assembly (or an organic surface) the lines can get in the
   * way, and a display choice must never cost the user the ability to see the
   * thing. Persisted like the ground mode.
   */
  const [edgesOn, setEdgesOn] = useState<boolean>(() => {
    try { return localStorage.getItem('cad.viewportEdges') !== '0'; } catch { return true; }
  });
  const edgesOnRef = useRef(edgesOn);
  edgesOnRef.current = edgesOn;
  /** The reference grid. Off by default: it competes with the crease edges. */
  const [groundGridOn, setGroundGridOn] = useState<boolean>(() => {
    try { return localStorage.getItem('cad.viewportGrid') === '1'; } catch { return false; }
  });
  const groundGridRef = useRef(groundGridOn);
  groundGridRef.current = groundGridOn;

  const [runReport, setRunReport] = useState<any>(null);
  /**
   * Contract bench state, per run: the explicit toggle wins over the width rule.
   * `benchSel` is the pinned part (the detail strip below the bench).
   */
  const [benchChoice, setBenchChoice] = useState<Record<string, boolean>>({});
  const [benchSel, setBenchSel] = useState<string | null>(null);
  /** The bench's table layout, so the assembly intro can fly up from it. */
  const benchGroundRef = useRef<BenchGroundLayout | null>(null);
  /** The 契约和装配 view's 装配 mode (the parts-on-ground bench is the other mode). */
  const [contractAssembly, setContractAssembly] = useState(false);
  /** Camera pose captured at the 装配 click so the player starts in the same view. */
  const assemblyInitialViewRef = useRef<{
    position: [number, number, number];
    target: [number, number, number];
  } | null>(null);
  const [fluidBusy, setFluidBusy] = useState(false);
  /**
   * N15: the fluid job being watched — `{id, done, total}` while it runs. A 161 s
   * solve used to be a disabled button; now it is a percentage and a cancel.
   */
  const [fluidJob, setFluidJob] = useState<{ id: string; done: number; total: number; status: string } | null>(null);
  /**
   * U14: what can be re-run on the CURRENT version, and what cannot. Fetched from
   * the host's own classification (`/api/cad/check/rerun`), never guessed here —
   * the panel must not offer a button the host would refuse.
   */
  const [rerunPlans, setRerunPlans] = useState<{
    kind: string; mode: 'direct' | 'replay' | 'needs-args' | 'unavailable';
    needs?: string[]; note: string; currentVersionId?: string; from?: string;
  }[] | null>(null);
  const [rerunBusy, setRerunBusy] = useState(false);
  /** 本地 STL 对话框：预览（不登记）或按路径导入为版本。 */
  const [fileOpen, setFileOpen] = useState(false);
  /**
   * A version id to select once the products poll sees it. Set by the human
   * import path, which returns an id before the panel's 3s poll has refreshed.
   */
  const pendingFocusRef = useRef<string | null>(null);
  const [section, setSection] = useState(false);
  /** Attention heatmap: the layer's own legend, or null when it is off. */
  const [heat, setHeat] = useState<{ legend: string; layerId: string; layers: { id: string; label: string }[] } | null>(null);
  /** The fetched field and its available layers; kept out of React state (samples are heavy). */
  const heatPayloadRef = useRef<AttentionPayload | null>(null);
  const heatLayersRef = useRef<HeatLayer[]>([]);
  /** Set when this environment cannot give us a WebGL context at all. */
  const [glError, setGlError] = useState<string | null>(null);
  /**
   * U21: loss of the WebGL context (a tab switched away, a GPU reset, a driver
   * crash). three.js cannot rebuild anything by itself — the canvas keeps its
   * last pixels and every draw is dropped — so the panel says so and rebuilds.
   */
  const [glLost, setGlLost] = useState(false);
  /** Bumped to re-run the scene build after the context comes back. */
  const [glEpoch, setGlEpoch] = useState(0);
  /** Bytes downloaded for the mesh being loaded (null = nothing loading). */
  const [loadProgress, setLoadProgress] = useState<Progress | null>(null);
  const [measureMode, setMeasureMode] = useState(false);
  const [thickMode, setThickMode] = useState(false);
  const [thick, setThick] = useState<{
    a: [number, number, number];
    b: [number, number, number];
    /** Material thickness along the view ray, mm. */
    dist: number;
  } | null>(null);
  const [sectionPos, setSectionPos] = useState(0.5);
  const [sectionAxis, setSectionAxis] = useState<'x' | 'y' | 'z'>('z');
  // U20: an arbitrary plane. The axis slider stays the default (one drag is still
  // the fastest cut); switching to 'plane' unlocks two angles + a flip. The angles
  // are in degrees because that is what the UI shows and what a person thinks in.
  // Default = the plane parallel to what the reader is looking at: that is the cut a
  // person means by "切一刀看看". Axis mode is the shortcut in the same strip.
  const [sectionMode, setSectionMode] = useState<'axis' | 'view'>('view');
  /**
   * The camera direction the cut is aimed along, CAPTURED when the cut is switched
   * on and frozen afterwards: rotating the camera while the cut is active must not
   * move it (user's rule, 2026-11-27: "在剖切状态下旋转，状态不变"). Switching the
   * cut off and on again re-captures the CURRENT view; the 「沿视角剖」 button
   * re-aims it on demand. The old bug was that a normal captured in an earlier
   * session survived a later activation, so the plane looked like a random fixed
   * oblique cut.
   */
  const [sectionViewNormal, setSectionViewNormal] = useState<[number, number, number]>([0, 0, -1]);
  /**
   * Which half stays. `true` = the side OPPOSITE the plane normal (the axis habit:
   * a +z cut keeps z ≤ cut). A view cut's normal points away from the viewer, so
   * `true` would keep the near half and hide the cut behind the part's own outer
   * surface — the section face must face the user, so view mode starts `false`.
   */
  const [sectionKeepNegative, setSectionKeepNegative] = useState(false);
  /** Current detail tab; `detailsPane` decides whether a pane replaces its body. */
  const [tab, setTab] = useState<string>('overview');
  const [detailsPane, setDetailsPane] = useState<DetailsPane>('tab');
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  /**
   * What the machine page's viewport shows. This is deliberately NOT `tab`:
   * the five tabs below the viewport are a reading surface, so clicking one may
   * change the details but must never remount, hide, refit or switch the stage.
   * Top-level navigation (整机演示 / 契约和装配 / 功能仿真 / 整机仿真) and explicit viewport
   * controls are the only things that move this pointer.
   */
  const [machineView, setMachineView] = useState<'overview' | 'contract' | 'replay' | 'wholeSim'>('overview');
  // The navigator overlay: one searchable list instead of a 类别 dropdown you had
  // to answer before you could see anything.
  const [navOpen, setNavOpen] = useState(false);
  const [navQuery, setNavQuery] = useState('');
  // The run section is ONE list (装配体/契约/仿真/检查 merged) with a filter chip
  // row. `all` is the default: every run is one click away without first
  // choosing a category. Reset with the query on close so reopening is stable.
  const [runFilter, setRunFilter] = useState<'all' | RunSection>('all');
  // Which part's version list is expanded past the recent window. Keyed by part
  // id, so switching parts collapses it without an effect to reset it.
  const [expandedVersionsFor, setExpandedVersionsFor] = useState<string | null>(null);
  // Retired parts are kept addressable but folded away: an abandoned half must
  // not keep occupying the default surface (2026-11-29).
  const [retiredExpanded, setRetiredExpanded] = useState(false);

  // The review queue (T4.2): the badge and the overlay read ONE snapshot, so they
  // cannot disagree about how many things are waiting.
  const [review, setReview] = useState<{ items: ReviewItem[]; unread: number; error: string | null }>({ items: [], unread: 0, error: null });
  const openInbox = () => { setDetailsPane('inbox'); void refreshReviewQueue(); };
  useEffect(() => subscribeReviewQueue(setReview), []);
  // Most-recently-viewed addresses (localStorage): the navigator's first section
  // and what the panel restores on reopen.
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  // The evidence table's filter: the old 类别 list, demoted to a column filter.
  type EvidenceFilter = 'all' | 'current' | 'functionalSim' | 'wholeSim' | 'check' | 'assembly' | 'contract';
  const [evidenceFilter, setEvidenceFilter] = useState<EvidenceFilter>('all');
  /** Bounding box / triangle count of the loaded version, for the 概览 tab. */
  const [spec, setSpec] = useState<{ size: [number, number, number]; triangles: number } | null>(null);
  /** Section-body height: null = auto (give the body everything above square). */
  const [bodyH, setBodyH] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem('cad.bodyH');
      const n = Number(raw);
      return raw && Number.isFinite(n) && n >= BODY_MIN_PX ? n : null;
    } catch { return null; }
  });
  const [autoBodyH, setAutoBodyH] = useState(158);
  /** Vertical space the viewport + body share (panel minus chrome/padding/gaps). */
  const [stageAvail, setStageAvail] = useState(600);
  /** Measured stage width (px): the bench/table split is a width decision. */
  const [stageW, setStageW] = useState(380);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  /** U11: perspective or orthographic projection (a toggle, not a rebuild). */
  const [projection, setProjection] = useState<'persp' | 'ortho'>('persp');
  /** Scene-side commands the UI calls: projection switch and standard views. */
  const viewToolsRef = useRef<{
    setProjection: (mode: 'persp' | 'ortho') => void;
    look: (direction: readonly [number, number, number], label: string) => void;
    projection: () => 'persp' | 'ortho';
  } | null>(null);
  /** Live section state, read by the async scene builder and the pickers. */
  /** Mirror of `glLost` for the render loop, which closes over a stale render. */
  const glLostRef = useRef(false);
  const clipRef = useRef<ClipState>({
    on: false, mode: 'axis', pos: 0.5, axis: 'z', normal: [0, 0, 1], keepNegative: true,
  });
  /** Probe dots, rescaled every frame by the render loop. */
  const measureDotsRef = useRef<THREE.Object3D[]>([]);
  const [measure, setMeasure] = useState<{
    a: [number, number, number];
    b?: [number, number, number];
    dist?: number;
  } | null>(null);
  /**
   * U15: which question the next clicks answer, and the measurements they left
   * behind. The host's `measure` tool has answered five kinds for a while; the
   * viewport only ever asked one of them, which is why "角度/间隙/面积/孔" came back
   * as a conversation turn instead of a number.
   */
  const [measureFamily, setMeasureFamily] = useState<MeasureKind>('distance');
  const [measurePicks, setMeasurePicks] = useState<[number, number, number][]>([]);
  /**
   * The picks in a REF as well as in state: a fast triple (or a scripted one) can
   * arrive before React re-renders, and then every call would see an empty list and
   * never complete. State is for the hint ("已点 2/3"); the ref is the truth.
   */
  const measurePicksRef = useRef<[number, number, number][]>([]);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  /** The row whose name is being edited (inline input); null = none. */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const measureGroupRef = useRef<any>(null);
  /**
   * The cut plane's outline lives in its OWN group: the annotation effect above
   * clears its children every time a measurement changes, so sharing a parent would
   * make the outline disappear the moment the user measured something.
   */
  const sectionGroupRef = useRef<any>(null);
  const meshRef = useRef<any>(null);
  /**
   * The "kept side" crease overlay and the two edge materials.
   *
   * The viewport draws the creases TWICE: a faint copy that is never clipped (the
   * removed half stays as a wireframe) and a stronger copy clipped to the kept
   * side. The composite is ~0.42 with no section and drops to ~0.16 on the cut
   * half — see the constants next to the build.
   */
  const edgeKeptRef = useRef<THREE.LineSegments | null>(null);
  const edgeMaterialsRef = useRef<THREE.LineBasicMaterial[]>([]);
  /** The whole crease overlay, so it can be switched off as one thing. */
  const edgeGroupRef = useRef<THREE.Group | null>(null);
  /** Double-sided twin of the mesh, used only for raycasting (see the builder). */
  const pickMeshRef = useRef<THREE.Mesh | null>(null);
  /** Back-face twin that tints the interior exposed by the section cut. */
  const tintRef = useRef<THREE.Mesh | null>(null);
  const cameraRef = useRef<any>(null);
  const versionSceneRef = useRef<OverlayScene | null>(null);
  const versionResetRef = useRef<(() => void) | null>(null);
  const clickStartRef = useRef<{ x: number; y: number } | null>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const recordRef = useRef<string | null>(null);
  const measureRef = useRef<{ a: [number, number, number]; b?: [number, number, number]; dist?: number } | null>(null);
  useEffect(() => { recordRef.current = recordId; }, [recordId]);
  useEffect(() => { measureRef.current = measure; }, [measure]);
  // Auto body height: everything the panel has, minus the fixed chrome and minus
  // a square-plus-air viewport. Recomputed on dock resize, so the default split
  // is never stale.
  useEffect(() => {
    const p = panelRef.current;
    if (!p) return;
    const compute = () => {
      const cs = getComputedStyle(p);
      const padY = parseFloat(cs.paddingTop || '0') + parseFloat(cs.paddingBottom || '0');
      const padX = parseFloat(cs.paddingLeft || '0') + parseFloat(cs.paddingRight || '0');
      const stageW = Math.max(120, p.clientWidth - padX);
      // In-flow rows: browse 26, feedback 20, strip 26, band 23 — the tools live
      // INSIDE the viewport, so they no longer cost layout height.
      // In-flow regions: selection bar, viewport (canvas + feedback), details
      // (tab strip + body), status bar. The feedback row is inside the viewport.
      const FEEDBACK_H = 25;
      const fixed = 26 + 26 + 23;             // selection + tab strip + status
      const gaps = 3 * 5;                     // four in-flow children
      const avail = p.clientHeight - padY - gaps - fixed;
      setStageW(Math.round(stageW));
      setStageAvail(avail);
      // Default: the body takes everything above a 4:3 canvas.
      setAutoBodyH(Math.max(BODY_MIN_PX, Math.round(avail - stageW * VIEWPORT_RATIO_DEFAULT - FEEDBACK_H)));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(p);
    return () => ro.disconnect();
  }, []);
  const bodyHeight = bodyH ?? autoBodyH;
  /** Splitter's upper limit: a 16:9 viewport — flatter than that is pure model loss. */
  const bodyMax = Math.max(
    autoBodyH,
    Math.round(stageAvail - (panelRef.current?.clientWidth ?? 355) * VIEWPORT_RATIO_MIN - 25),
  );
  useEffect(() => {
    if (bodyH === null) return;
    try { localStorage.setItem('cad.bodyH', String(bodyH)); } catch { /* ignore */ }
  }, [bodyH]);

  // Esc returns a details-pane mode (收件 / 审核 / 托盘) to the selected tab.
  useEffect(() => {
    if (detailsPane === 'tab') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetailsPane('tab'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailsPane]);

  const SCENE = '__scene__';
  /**
   * The first browse column (DESIGN §20): 零件 / 组件 / 整体及仿真 / 装配契约.
   * 零件 keeps the part+version machinery below untouched; the other three
   * categories flatten their runs into one list and hide the version column
   * (runs have no versions).
   */
  type BrowseKind = 'part' | 'machine' | 'assembly' | 'sim' | 'check' | 'contract' | 'unregistered';
  const [kind, setKind] = useState<BrowseKind>('part');
  // Object/view/tab changes leave any details-pane mode (收件 / 审核 / 托盘).
  useEffect(() => {
    setDetailsPane('tab');
  }, [tab, kind, subjectId, recordId, machineView, workspaceCwd]);
  // Kept fresh for the target effect, which must not re-subscribe on every render.
  viewStateRef.current = { project: currentViewProject(), kind };
  /** The mounted playback view's export service, consumed by the fixed 导出 tab. */
  const playbackExportRef = useRef<PlaybackExportApi | null>(null);
  const [animationExportFormat, setAnimationExportFormat] = useState<'gif' | 'webm'>('gif');
  const [animationExporting, setAnimationExporting] = useState<{ done: number; total: number } | null>(null);
  const [animationExportError, setAnimationExportError] = useState<string | null>(null);
  /**
   * 未登记: workspace mesh files no version accounts for. It is a KIND of the
   * same browse axis, not a modal — the human browses it where they browse
   * everything else (DESIGN §30.18). The list comes from the host's scan, the
   * bytes from /api/cad/file; neither can create a version.
   */
  const [unregistered, setUnregistered] = useState<UnregisteredFileRow[]>([]);
  const [unregError, setUnregError] = useState<string | null>(null);
  // The machine the assembly manifest describes (null: no manifest).
  const [machine, setMachine] = useState<Machine | null>(null);
  // Which project the loaded machine belongs to; '' while a fetch is in flight.
  const [machineProject, setMachineProject] = useState('');
  // Purchase approval status by manifest node id (project-level, from /api/cad/purchase).
  const [purchaseByNode, setPurchaseByNode] = useState<Record<string, string>>({});
  const [purchaseCounts, setPurchaseCounts] = useState<{ total: number; approved: number; pending: number; rejected: number } | null>(null);
  // Whole-machine 3D view. This is NOT a run: it is assembled from the
  // contract's part@version nodes, so a project with no assembly run (the
  // winder has 12 assembly-CHECK runs and zero geometry runs) still has a
  // model view. It renders IN THE STAGE — the same viewport the part occupies —
  // not in a dialog: the user asked "为啥不能直接在视口里面显示？" after the first
  // cut opened a modal. Explode lives inside PartsPreview either way.
  const [machineStage, setMachineStage] = useState(false);
  /**
   * The whole-machine preview is the machine page's own stage. `machineStage`
   * remains the flag for opening the preview from a PART page; on the machine
   * page itself there is no "back to part" state to leave.
   */
  const machineStageActive = (kind === 'machine' && Boolean(machine))
    || (machineStage && kind === 'part');
  // Whether that stage view opens already exploded. Two entry points share it:
  // 整机页's 整机预览 opens at the authored pose, while the viewport's 整机爆炸
  // chip opens exploded — the exploded view is what the chip promises, and the
  // view's own toggle still turns it off.
  // U18: reopen the stage with the last explode state. The state is the user's
  // last choice (the chip still forces ON for that entry; the 整机预览 button
  // restores), and the percent travels with it.
  const explodePref = (() => {
    try { return parseExplodePref(localStorage.getItem(EXPLODE_PREF_KEY)); } catch { return { on: false, pct: 60 }; }
  })();
  const [machineStageExplode, setMachineStageExplode] = useState(explodePref.on);
  const [machineStageExplodePct, setMachineStageExplodePct] = useState(explodePref.pct);
  const rememberExplode = (on: boolean, pct: number) => {
    setMachineStageExplode(on);
    setMachineStageExplodePct(pct);
    try { localStorage.setItem(EXPLODE_PREF_KEY, serializeExplodePref({ on, pct })); } catch { /* storage may be unavailable */ }
  };
  const openMachineStage = (explode?: boolean) => {
    if (explode !== undefined) setMachineStageExplode(explode);
    setMachineStage(true);
  };
  /**
   * U19: the delivery audit, fetched from the SAME host judgement the tool
   * returns. The panel does not recompute it — a second implementation would
   * disagree with `cad_deliver audit` the first time either learned a finding.
   */
  const [audit, setAudit] = useState<AuditValue | null>(null);
  const auditOpen = detailsPane === 'audit';
  const [auditError, setAuditError] = useState<string | null>(null);
  const [deliveryState, setDeliveryState] = useState<any>(null);

  /**
   * Versions the current revision was handed over as.
   *
   * Delivery is a terminal stage for attention (the user's rule): once the
   * receipt exists, "look at this version" is no longer "next". The receipt is
   * revision-scoped, so the assembly manifest maps it back to versions.
   */
  const deliveredVersions = (() => {
    if (!deliveryState?.receipt) return [] as string[];
    return (machine?.nodes ?? [])
      .map((node) => node.version)
      .filter((id): id is string => typeof id === 'string');
  })();
  // The expiry rule itself lives in ./attention-view (pure, and tested).
  const attentionLive = liveAttentionPins(attention.pins, attention.spent, currentViewProject(), parts, deliveredVersions);
  const attentionNewestAt = attentionLive.length > 0 ? (Date.parse(attentionLive[0].at) || 0) : 0;
  // Dismissed for THIS raise only: a newer invitation (or a re-raise, which
  // refreshes `at`) brings the strip back. No timer involved.
  const attentionDismissed = attentionLive.length > 0 && attentionNewestAt <= attentionDismissedAt;
  /** Manual navigation yields the strip but keeps the row in the inbox. */
  const muteAttention = () => {
    selectionSourceRef.current = 'user';
    explicitSelectionRef.current = true;
    const top = attentionLive[0];
    if (top) setAttentionMuted(top.key);
  };
  const [fileSubject, setFileSubject] = useState<string>('');
  const [fileMeta, setFileMeta] = useState<FileMeta | null>(null);
  // The 未登记 import form (inline, not a modal): the file is already chosen, so
  // the only declarations left are the ones only a human can make.
  const [importUnit, setImportUnit] = useState<ImportUnit>('mm');
  const [importPart, setImportPart] = useState('');
  const [importNonSolid, setImportNonSolid] = useState(false);
  const [importDepth, setImportDepth] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const currentPart = kind === 'part' && subjectId && subjectId !== SCENE
    ? parts.find((p) => p.id === subjectId) ?? null
    : null;
  const activeParts = parts.filter((p) => !p.retiredAt);
  const retiredParts = parts.filter((p) => p.retiredAt);
  const latestVersionId = currentPart?.versions[0]?.id ?? null;

  // Flat run pool across every part + the scene bucket, newest first.
  // Category lists live in ./browse so the de-duplication and the category
  // boundaries are testable without a DOM (accept-browse-categories.mjs).
  // Retired parts are history: their runs stay reachable from the part page and
  // the run address, but they no longer populate the default category lists.
  const { sim: simRuns, assembly: assemblyRuns, contract: contractRuns, check: checkRuns, all: allRuns } = browseCategories(activeParts, scene);

  // Which part each revision belongs to, and which parts a run's revisions span.
  // A run is MACHINE-level when it cites two or more parts: that is the machine's
  // evidence. One part means the evidence belongs under that part, not at the top.
  const partOfVersion = new Map<string, string>();
  for (const p of parts) {
    for (const v of p.versions) partOfVersion.set(v.id, p.id);
  }
  const ownersOfRun = (r: RunProduct): Set<string> =>
    new Set(r.sourceVersionIds.map((v) => partOfVersion.get(v)).filter((x): x is string => Boolean(x)));
  // part name → #rrggbb declared in assembly.json. Only where colour already
  // exists (assembly + playback rendering); absent means "keep the old palette".
  const partColors = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const n of machine?.nodes ?? []) if (n.color) map[n.part] = n.color;
    return map;
  }, [machine]);
  // Playback runs (motion/physics/fluid) are machine evidence even when they
  // cite one body — see `isMachineEvidence` for why the old ≥2-parts rule hid
  // the pitcher pump's fluid run from this page.
  const machineRuns = allRuns.filter((r) => isMachineEvidence(r, ownersOfRun(r).size));
  // Whole-machine simulation coverage counts the manifest's geometry part NODES
  // (nodes with a pinned version). The same denominator drives the machine page
  // split, the evidence badges and the host's brief.verify motion obligation.
  const geometryVersionIds = (machine?.nodes ?? [])
    .map((n) => n.version)
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
  const simCoverageOf = (r: RunProduct) => simulationCoverage(r.sourceVersionIds, geometryVersionIds);
  const wholeMachineSimRuns = simRuns.filter((r) => simCoverageOf(r).complete);
  const functionalSimRuns = simRuns.filter((r) => !simCoverageOf(r).complete);
  const coverageLabel = (r: RunProduct): string => {
    const c = simCoverageOf(r);
    return c.complete
      ? tr('ui.sim.wholeBadge', { covered: c.covered, total: c.total })
      : tr('ui.sim.functionalBadge', { covered: c.covered, total: c.total });
  };
  // Material / process facts are declared on the machine's part nodes; the
  // overview shows them for the selected part when a manifest is present.
  const currentPartNodes = currentPart ? (machine?.nodes ?? []).filter((n) => n.part === currentPart.name) : [];
  const currentPartMaterial = [...new Set(currentPartNodes.map((n) => n.material).filter((x): x is string => Boolean(x)))];
  const currentPartProcess = [...new Set(currentPartNodes.map((n) => n.process?.id).filter((x): x is string => Boolean(x)))];

  /**
   * The subject's history: its revisions plus the runs that touched it. While
   * the subject is still undecided (`''`) this is empty on purpose — otherwise
   * the first poll would briefly mount a scene run and then swap to the part,
   * burning a WebGL context and flashing the wrong thing.
   */
  // 零件的记录列 = 版本 ONLY (DESIGN §20): runs live in 仿真 / 组件 categories.
  const records: PartRecord[] = (
    currentPart
      ? currentPart.versions.slice().sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0))
      : (subjectId === SCENE ? scene : [])
  );
  // The machine page is the MACHINE, not whichever run happens to be newest.
  // Runs are reached from their own 运行 pages or the machine's evidence/replay
  // lists; clearing this list removes the old auto-land on a machine run.
  const flatCategoryRuns: PartRecord[] | null = kind === 'machine' ? []
    : kind === 'sim' ? simRuns
    : kind === 'assembly' ? assemblyRuns
    : kind === 'check' ? checkRuns
    : kind === 'contract' ? contractRuns
    : null;
  /** Which browse group a run belongs to — used when a run is picked anywhere. */
  const browseKindOf = (r: RunProduct): BrowseKind =>
    r.kind === 'assembly' ? 'assembly'
      : r.kind === 'assembly-check' ? 'contract'
        : r.kind === 'motion' || r.kind === 'physics' || r.kind === 'fluid' ? 'sim'
          : 'check';
  const record: PartRecord | null = flatCategoryRuns
    ? (flatCategoryRuns.find((r) => r.id === recordId) ?? null)
    : (records.find((r) => r.id === recordId) ?? null);
  const version: VersionProduct | null = record?.type === 'version' ? record : null;
  const run: RunProduct | null = record?.type === 'run' ? record : null;
  /**
   * The latest contract check while the machine's contract view is active. Its
   * bench is the 3D reading of the contract — the same placard view the check
   * run page shows — so it must not disappear when declaration and check share
   * one navigation entry. It deliberately ignores the reading tab below the
   * viewport.
   */
  const contractRun: RunProduct | null = kind === 'machine' && machineView === 'contract'
    ? (contractRuns[0] ?? null) : null;
  const machineSimRuns = machineView === 'wholeSim' ? wholeMachineSimRuns
    : machineView === 'replay' ? functionalSimRuns : [];
  /**
   * 功能仿真 / 整机仿真 are the machine's TIME-DOMAIN views: the simulation run
   * chosen by the top-bar selector plays in the viewport with its
   * transport/timeline. The list below describes the same runs and never
   * selects one (no row click, no auto-selection from the page tab).
   */
  const machineReplayRun: RunProduct | null = kind === 'machine'
    && (machineView === 'replay' || machineView === 'wholeSim') && recordId
    ? (machineSimRuns.find((r) => r.id === recordId) ?? null)
    : null;
  /** What the viewport actually shows: the picked run, the replay run, or nothing. */
  const stageRun = machineReplayRun ?? run;
  useEffect(() => {
    setAnimationExporting(null);
    setAnimationExportError(null);
  }, [stageRun?.id]);
  /**
   * A contract check has no geometry, so there is no 4:3 frame for the viewport to
   * protect: the document takes the stage and the function area keeps only its
   * minimum. This is NOT "making it look different" — tokens, type scale, tab
   * strip, paddings and chrome are identical; what changes is only how much height
   * a page with no picture is allowed to spend on nothing. A manual split still
   * wins (the user dragged it for a reason).
   */
  const reportOnly = Boolean(stageRun && !stageRun.hasGeometry);
  const stageBody = reportOnly && bodyH === null ? BODY_MIN_PX : bodyHeight;
  const versionId = version?.id ?? null;
  // What the viewport shows: a version's stored mesh, or an unregistered file's
  // tessellation. ONE scene builder serves both — a preview that looked
  // different from the version it becomes would be its own kind of lie.
  const fileExt = fileSubject.slice(fileSubject.lastIndexOf('.')).toLowerCase();
  const meshSource = versionId
    ? { key: `v:${versionId}`, url: withProject(`/api/cad/stl?v=${encodeURIComponent(versionId)}`), kind: 'version' as const, unitsMm: true }
    : kind === 'unregistered' && fileSubject
      ? {
        key: `f:${fileSubject}`,
        url: `/api/cad/file?project=${encodeURIComponent(workspaceCwd)}&path=${encodeURIComponent(fileSubject)}`,
        kind: 'file' as const,
        // An STL has no unit statement; STEP/3MF declare one and the worker folds it.
        unitsMm: fileExt !== '.stl',
      }
      : null;
  const versionIdRef = useRef<string | null>(null);
  useEffect(() => { versionIdRef.current = versionId; }, [versionId]);
  // The mount's current TARGET version, updated at commit (before the mesh is
  // rebuilt). The sandbox waits for `__sceneVersion` to catch up, so an assert
  // never starts on the old scene while a subject switch is still landing.
  useEffect(() => {
    const mount = mountRef.current as (HTMLDivElement & { __versionId?: string | null }) | null;
    if (mount) mount.__versionId = versionId ?? null;
  }, [versionId]);

  // Ghost comparison (T3.2): which version to overlay as a silhouette.
  //   * viewing an OLD version  → overlay the LATEST (what it became);
  //   * viewing the latest      → overlay the PARENT (what changed in this one).
  // The candidate is null when there is only one version, and for files/runs.
  // `null` = follow the context (an old version opens WITH the comparison, the
  // latest opens without it); a boolean = the user's explicit choice.
  const [compareOn, setCompareOn] = useState<boolean | null>(null);
  const insetRef = useRef<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; center: THREE.Vector3; distance: number } | null>(null);
  const insetOnRef = useRef(false);
  const ghostVersionId = (() => {
    if (!version || !currentPart) return null;
    if (latestVersionId && version.id !== latestVersionId) return latestVersionId;
    const idx = currentPart.versions.findIndex((v) => v.id === version.id);
    return idx >= 0 ? (currentPart.versions[idx + 1]?.id ?? null) : null;
  })();
  /** Runs of this part whose geometry named the selected version. */
  const runsOnVersion = version
    ? (currentPart?.runs ?? []).filter((r) => r.sourceVersionIds.includes(version.id))
    : [];

  // The tree arrives from ONE shared poller (`products-store`): the header's
  // "open on CAD activity" watcher subscribes to the same request, so a tick now
  // costs one fetch and one build for the whole client half — it used to be two.
  //
  // Applying an update is the panel's own business and stays here: a slow reply
  // for the project you just left must never repaint the one you moved to, and the
  // subject/record rules must never run for another project's tree.
  const applyProducts = (d: ProductsResponse) => {
    // A session with no cwd falls back to the server's own project (the host
    // echoes it), so this check only applies once we know which project we asked for.
    const wanted = currentProject();
    if (wanted && d.project !== undefined && d.project !== wanted) return;
    const list = d.parts ?? [];
    // A retired part is still addressable (history), but it is not the default
    // surface: never open the panel on one just because it sorts first.
    const active = list.filter((p) => !p.retiredAt);
    setParts(list);
    setScene(d.scene ?? []);
    // A transient failure (a host restart, say) must not leave a permanent red
    // row that also shifts the whole layout down.
    setError(null);
    setSubjectId((cur) => {
      if (cur === SCENE) return (d.scene ?? []).length ? SCENE : (active[0]?.id ?? list[0]?.id ?? '');
      return list.some((p) => p.id === cur) ? cur : (active[0]?.id ?? list[0]?.id ?? '');
    });
    // A human import returns a versionId before this poll; select the part
    // that owns it, and PIN it (the import is a deliberate act, not "follow
    // whatever arrives next"). Cleared only when the owner is actually seen.
    const pending = pendingFocusRef.current;
    if (pending) {
      const owner = list.find((p) => p.versions.some((v) => v.id === pending));
      if (owner) {
        pendingFocusRef.current = null;
        explicitSelectionRef.current = true;
        setKind('part');
        setSubjectId(owner.id);
        setRecordId(pending);
      }
    }
    // A navigation (`@p003` click, later an agent pin) names a part; it lands as
    // soon as the tree of THAT project arrives. A tick still carrying the
    // previous project never matches the part, so the target simply waits.
    const nav = pendingNavRef.current;
    if (nav?.runId) {
      // A run target waits for the corpus too: the fluid run is listed under the
      // body it cites, so a tree that has not arrived yet simply cannot answer.
      const run = [...(d.scene ?? []), ...list.flatMap((p) => p.runs ?? [])]
        .find((r) => r.id === nav.runId) ?? null;
      if (run) {
        pendingNavRef.current = null;
        explicitSelectionRef.current = true;
        setKind(browseKindOf(run));
        setSubjectId(SCENE);
        setRecordId(run.id);
      }
    } else if (nav && nav.partId) {
      const owner = list.find((p) => p.id === nav.partId);
      if (owner) {
        pendingNavRef.current = null;
        explicitSelectionRef.current = true;
        setKind('part');
        setSubjectId(owner.id);
        setRecordId(nav.versionId && owner.versions.some((v) => v.id === nav.versionId)
          ? nav.versionId
          : (owner.versions[0]?.id ?? null));
      }
    }
  };
  // The subscription is created once; this ref always points at the latest closure.
  const applyProductsRef = useRef(applyProducts);
  applyProductsRef.current = applyProducts;

  /** Force a fresh tree now (after a write the human just made). */
  const refresh = () => { void refreshProducts(); };

  // The machine comes from the assembly manifest — the project's own statement of
  // what it is building. Read once per project; a missing manifest is a normal
  // state (a project may not have an assembly yet), not an error.
  useEffect(() => {
    if (!workspaceCwd) {
      setMachine(null); setMachineProject('');
      setPurchaseByNode({}); setPurchaseCounts(null);
      return;
    }
    let dead = false;
    setMachineProject('');
    setPurchaseByNode({});
    setPurchaseCounts(null);
    Promise.all([
      fetch(withProject('/api/cad/assembly/manifest')).then((r) => (r.ok ? r.json() : null)),
      fetch(withProject('/api/cad/purchase')).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([d, p]) => {
      if (dead) return;
      setMachine(parseMachine(d));
      setMachineProject(workspaceCwd);
      setPurchaseByNode(p && typeof p.byNode === 'object' && p.byNode ? p.byNode : {});
      setPurchaseCounts(p && p.counts && typeof p.counts.total === 'number' ? p.counts : null);
    }).catch(() => {
      if (dead) return;
      setMachine(null);
      setMachineProject(workspaceCwd);
      setPurchaseByNode({});
      setPurchaseCounts(null);
    });
    return () => { dead = true; };
  }, [sessionDir, workspaceCwd, scopeTick]);

  // The 未登记 list is fetched on demand (entering the kind, or 刷新): the scan
  // hashes files, so it is deliberately not on the 3 s poll.
  const refreshUnregistered = () => {
    if (!workspaceCwd) return;
    const cwd = workspaceCwd;
    setUnregError(null);
    fetch(`/api/cad/unregistered?project=${encodeURIComponent(cwd)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { files?: UnregisteredFileRow[]; project?: string }) => {
        // A slow reply for the project you just left must not repaint this one.
        if (d.project !== undefined && cwd && d.project !== cwd) return;
        setUnregistered(d.files ?? []);
      })
      .catch((e) => setUnregError(String(e?.message ?? e)));
  };
  useEffect(() => {
    if (kind === 'unregistered') refreshUnregistered();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, sessionDir]);

  // Record selection, in one place:
  //   * entering a part  → its newest REVISION (the version you are iterating);
  //   * a record arriving while following → jump to it (a fresh version or run);
  //   * otherwise stay put, and only fall back if the record disappeared.
  // Deliberately not "newest record always wins": timestamps in a migrated
  // corpus can be milliseconds apart, and a validation run would then displace
  // the revision you were working on every time the panel polls.
  const prevIdsRef = useRef<Set<string>>(new Set());
  const subjectRef = useRef<string>('');
  const kindRef = useRef<BrowseKind | null>(null);
  // The categories with a flat list (仿真 / 组件 / 装配契约) have no 零件 subject,
  // so `records` is empty for them — the effect must follow their own list or
  // switching category leaves the viewport blank (DESIGN §20.4).
  const activeList: PartRecord[] = flatCategoryRuns ?? records;
  const idsKey = `${kind}|${activeList.map((r) => r.id).join('|')}`;
  useEffect(() => {
    const ids = activeList.map((r) => r.id);
    const land = latestVersionId ?? ids[0] ?? null;
    prevIdsRef.current = new Set(ids);
    subjectRef.current = subjectId;
    kindRef.current = kind;
    // ONE rule: an explicit selection survives, anything else lands on the head.
    //
    // A newly arrived version or run does NOT move the viewport. That used to be
    // the 跟随最新 toggle, but the toggle only encoded HOW you had navigated here
    // (picking a part switched it on, picking a version switched it off) — it was
    // a mode pretending to be a preference. The stale banner asks for attention
    // instead: "v067 已有更新" — and the user decides when to look.
    setRecordId((cur) => {
      // The machine page has no flat record list, but its viewport can hold a
      // selected simulation run. Entering that page must not wipe the run that
      // the top navigator's 功能仿真 (or the viewport selector) just chose.
      if (kind === 'machine' && cur && simRuns.some((r) => r.id === cur)) return cur;
      return cur && ids.includes(cur) ? cur : land;
    });
    // `subjectId` is a dependency too: the head of a part can be picked without
    // the id LIST changing. Re-picking the part already on screen (and the MRU
    // restore, which stores part ids) used to null the record while this effect
    // never re-ran, leaving an empty viewport under "该零件还没有记录".
  }, [idsKey, subjectId]);

  // An external navigation (the `@` menu's part check, later an agent pin): the
  // tab body receives `navigation.params` from the sidebar seat. Apply each
  // revision exactly once — the body remounts on hide/show and would otherwise
  // replay an old target over whatever the human picked afterwards.
  const navRevision = navigation?.revision ?? 0;
  const navPartId = navigation?.params?.partId;
  const navProject = navigation?.params?.project;
  const navVersionId = navigation?.params?.versionId;
  const navRunId = navigation?.params?.runId;
  useEffect(() => {
    if (!navPartId && !navRunId) return;
    const key = `${tabInfo?.tab?.id ?? ''}#${navRevision}`;
    if (navAppliedRef.current === key) return;
    navAppliedRef.current = key;
    selectionSourceRef.current = 'agent';
    pendingNavRef.current = navRunId
      ? { runId: navRunId }
      : { partId: navPartId, versionId: navVersionId };
    if (!navProject) return;
    // Same door the project dropdown uses: explicit selection, drop the old
    // corpus, fetch now instead of waiting for the 3 s poll.
    setWorkspaceCwd(navProject);
    setProjectOverride(navProject);
    prevIdsRef.current = new Set();
    subjectRef.current = '';
    setParts([]);
    setScene([]);
    setSubjectId('');
    setRecordId(null);
    setError(null);
    setUnregistered([]);
    setFileSubject('');
    setFileMeta(null);
    void refreshProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navRevision, navPartId, navProject, navVersionId, navRunId]);

  // A queued target (an `@` click, or an attention pin's auto-open) applies as
  // soon as the body exists — including when the human opens the tab by hand a
  // minute later. The navigation params above are the fast path; this is the
  // reliable one, and the reason the panel used to open with nothing selected.
  useEffect(() => {
    const apply = (target: { project: string; partId?: string; versionId?: string; runId?: string }) => {
      // A target with neither a run nor a part names nothing to land on.
      if (!target.runId && target.partId === undefined) { takePanelTarget(); return; }
      // A target never overwrites a selection the human made by hand; the strip
      // is the notice in that case. An agent-owned selection (or none) yields.
      // An invitation moves the panel, full stop — open, hidden, or already on
      // another part. What it displaced stays one click away behind "← 退回".
      const current = selectionRef.current;
      const same = !target.runId && target.partId !== undefined
        && current.subject === target.partId
        && (target.versionId === undefined || current.record === target.versionId);
      if (!same && current.subject) {
        setAttentionBack({
          project: viewStateRef.current.project,
          kind: viewStateRef.current.kind,
          subject: current.subject,
          record: current.record,
        });
      }
      selectionSourceRef.current = 'agent';
      setWorkspaceCwd(target.project);
      setProjectOverride(target.project);
      pendingNavRef.current = target.runId
        ? { runId: target.runId }
        : { partId: target.partId, versionId: target.versionId };
      void refreshProducts();
      takePanelTarget();
    };
    const queued = takePanelTarget();
    if (queued) apply(queued);
    return subscribePanelTarget(apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A run's report is fetched on selection, and for the latest contract check
  // while the machine's contract view is active (its bench needs the per-part rows).
  const reportRun = stageRun ?? contractRun;
  useEffect(() => {
    setRunReport(null);
    if (!reportRun) return;
    let dead = false;
    fetch(withProject(`/api/cad/run/report?id=${encodeURIComponent(reportRun.id)}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!dead) setRunReport(d); })
      .catch(() => { /* the entry itself still renders */ });
    return () => { dead = true; };
  }, [reportRun?.id]);

  // Repaint the ground when the choice changes. Deliberately NOT a scene
  // rebuild: `scene.background` is one property, and rebuilding would burn a
  // WebGL context and re-fit the camera under the user's hands.
  useEffect(() => {
    if (bgSceneRef.current) applyBackground(bgSceneRef.current, bg, bgStrength);
    // The creases are ink on the ground the user picked. Recolouring here is what
    // stops a model built on 石墨 from keeping light lines after a switch to 纸白 —
    // the "线条在不同背景下看着不一样" report.
    const ink = bg.ink === 'light' ? SCENE_COLOR.edgeInkOnDark : SCENE_COLOR.edgeInkOnLight;
    for (const m of edgeMaterialsRef.current) m.color.set(ink);
  }, [bg, bgStrength, versionId]);

  // The crease overlay is one unit: switching it off hides the ghost wireframe and
  // the kept edges together (the section cut keeps its cap and its material cut).
  useEffect(() => {
    if (edgeGroupRef.current) edgeGroupRef.current.visible = edgesOn;
  }, [edgesOn, versionId]);



  // TEMPORARY (remove before 0.2.2 ships): live AO-strength slider, mirroring
  // the ramp slider. The pass lives on the mount because it is rebuilt with
  // every model; re-derive both the world radius and the normalized thresholds.
  // (the live AO-strength effect went with its temporary slider)


  // Subscribe to the shared tree (one poller, one payload, hidden tabs idle) and
  // keep the session/corpus guards that only the panel knows about.
  useEffect(() => {
    const off = subscribeProducts(({ data, error }) => {
      // Re-read the project every tick: this tab is shared by every session, so a
      // session switch must swap the corpus, not merge it.
      const { switched } = refreshProjectScope();
      const activeSession = currentSessionId();
      const sessionChanged = activeSession !== lastSessionRef.current;
      lastSessionRef.current = activeSession;
      setSessionDir((cur) => {
        const now = sessionCwd();
        return cur === now ? cur : now;
      });
      // A session switch can share the same cwd (same project, different
      // conversation). The corpus does not change, but the old conversation's
      // selected part/version must not stay painted in the viewport.
      if (switched || sessionChanged) {
        // Nothing from the previous project survives the switch.
        prevIdsRef.current = new Set();
        subjectRef.current = '';
        setParts([]);
        setScene([]);
        setSubjectId('');
        setRecordId(null);
        setRunReport(null);
        setError(null);
        // An EXPLICIT project selection is not cleared here: a project is a
        // project, not a session fact. With no override, the binding effect below
        // follows the new conversation's corpus; the discovery list keeps the
        // selection only if it is still present.
        // The 未登记 list and any selected file belong to the old session's
        // workspace; a path from there is not addressable in the new one.
        setUnregistered([]);
        setFileSubject('');
        setFileMeta(null);
        setScopeTick((t) => t + 1);
      }
      if (error) { setError(error); return; }
      if (data) {
        applyProductsRef.current(data);
        // A new version/run also changes the counts shown in the project
        // dropdown; refresh that read-only list now instead of waiting for a
        // session switch that may never come.
        setWorkspaceTick((t) => t + 1);
      }
    });
    // The tool-scope decision is profile-wide and static, so it is fetched once.
    fetch('/api/cad/scope')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setCadScope({ toolScope: d.toolScope, presets: d.presets ?? [], runtime: d.runtime, backend: d.backend }); })
      .catch(() => { /* an older host without the route: stay silent */ });
    return off;
  }, []);

  // Keep the session fact independent of the products poller. `tick()` stops
  // when no project is selected, so waiting for a products callback to populate
  // `sessionDir` deadlocks the project dropdown: no project -> no payload ->
  // no cwd -> no project. Poll the cheap local session list instead.
  useEffect(() => {
    const sync = () => {
      refreshProjectScope();
      const dir = sessionCwd();
      setSessionDir((cur) => (cur === dir ? cur : dir));
      const active = currentSessionId();
      setSessionIdState((cur) => (cur === active ? cur : active));
      if (active && lastSessionRef.current && active !== lastSessionRef.current) {
        // Same project, different conversation: the corpus is shared but the
        // old conversation's part/version must not stay in the viewport.
        prevIdsRef.current = new Set();
        subjectRef.current = '';
        setParts([]);
        setScene([]);
        setSubjectId('');
        setRecordId(null);
        setRunReport(null);
        setError(null);
        setUnregistered([]);
        setFileSubject('');
        setFileMeta(null);
      }
      lastSessionRef.current = active;
    };
    sync();
    const timer = setInterval(sync, 1000);
    return () => clearInterval(timer);
  }, []);

  // The conversation's corpus is the panel's default view. The host knows the
  // explicit binding (`bind_project`); without one the session cwd is the only
  // fact. The panel is read-only, so following it cannot change where the tools
  // write — that path still requires an explicit project of its own.
  useEffect(() => {
    let dead = false;
    const fallback = sessionDir || sessionCwd();
    const choose = (bound: string) => {
      if (dead) return;
      const chosen = bound || fallback;
      // The dispatcher resolves the candidate against the discovery list; do
      // not expose an unresolved path (a workspace container, say) as the
      // request target in the meantime.
      if (!chosen) setConversationProject(null);
      setDefaultProject(chosen);
    };
    if (!sessionIdState) { choose(''); return () => { dead = true; }; }
    fetch(`/api/cad/binding?session=${encodeURIComponent(sessionIdState)}`, {
      headers: { accept: 'application/json' },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { projectRoot?: unknown } | null) => {
        choose(typeof d?.projectRoot === 'string' ? d.projectRoot.trim() : '');
      })
      .catch(() => { choose(''); });
    return () => { dead = true; };
  }, [sessionIdState, sessionDir]);

  // Discover the corpora under this SESSION's workspace root (read-only).
  // Deliberately keyed on the session cwd, not on the pinned workspace: the
  // list must stay stable while you browse, and a session switch re-runs it.
  useEffect(() => {
    const root = sessionDir;
    let dead = false;
    // A new root invalidates the previous list: until it answers, "not in the
    // list" must not clear the project the human already selected.
    setWorkspacesReady(false);
    // With no resolved session cwd, ask the host anyway: the request header
    // still carries the session, and an empty dropdown after a remount is worse
    // than a host-resolved discovery list.
    const discovery = root
      ? `/api/cad/projects?root=${encodeURIComponent(root)}`
      : '/api/cad/projects';
    fetch(discovery)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { workspaces?: WorkspaceEntry[] }) => {
        if (dead) return;
        setWorkspaces(d.workspaces ?? []);
        setWorkspacesReady(true);
      })
      .catch(() => { /* discovery is a convenience; an explicit selection still works */ });
    return () => { dead = true; };
  }, [scopeTick, sessionDir, workspaceTick]);

  // Validate the selection against the discovered list. If an explicit project
  // disappears (deleted corpus / new workspace), drop the override; the effect
  // below then falls back to the conversation default. Only when that default
  // cannot be resolved either is the "not selected" state shown.
  useEffect(() => {
    if (!workspaceCwd || !workspacesReady) return;
    if (workspaces.some((w) => w.cwd === workspaceCwd)) return;
    setWorkspaceCwd('');
    setProjectOverride(null);
    prevIdsRef.current = new Set();
    subjectRef.current = '';
    setParts([]);
    setScene([]);
    setSubjectId('');
    setRecordId(null);
    setError(null);
    setUnregistered([]);
    setFileSubject('');
    setFileMeta(null);
  }, [workspaces, workspaceCwd]);

  // Follow the conversation until the human pins a different project. An
  // explicit override (including an agent navigation) always wins; this only
  // fills the "nothing selected yet" case with the conversation's own corpus.
  useEffect(() => {
    if (!workspacesReady || !defaultProject || projectOverride()) return;
    const target = projectForDefault(defaultProject, workspaces);
    if (!target) {
      // A workspace container with several corpora (or a cwd we cannot map)
      // has no safe default. Do not keep querying a path that is not a corpus.
      setConversationProject(null);
      if (!workspaceCwd) return;
      setWorkspaceCwd('');
      prevIdsRef.current = new Set();
      subjectRef.current = '';
      setParts([]);
      setScene([]);
      setSubjectId('');
      setRecordId(null);
      setRunReport(null);
      setError(null);
      setUnregistered([]);
      setFileSubject('');
      setFileMeta(null);
      return;
    }
    setConversationProject(target);
    if (target === workspaceCwd) return;
    setWorkspaceCwd(target);
    prevIdsRef.current = new Set();
    subjectRef.current = '';
    setParts([]);
    setScene([]);
    setSubjectId('');
    setRecordId(null);
    setRunReport(null);
    setError(null);
    setUnregistered([]);
    setFileSubject('');
    setFileMeta(null);
    void refreshProducts();
  }, [workspaces, workspacesReady, defaultProject, workspaceCwd]);

  // A project change starts a fresh default decision: explicit selections from
  // the previous corpus must not suppress this corpus's default object, and a
  // project revisited later gets its own one-shot default again.
  useEffect(() => {
    explicitSelectionRef.current = false;
    defaultMachineAppliedForRef.current = '';
  }, [workspaceCwd]);

  // (Re)build the Three.js scene whenever the selected *version* changes.
  // Run products render through their own view instead.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !meshSource) return;
    setSpec(null);
    if (meshSource.kind === 'version') setFileMeta(null);

    // A missing WebGL context must degrade to a message, not take the whole
    // panel down: sandboxed/remote environments hit this routinely (read-only
    // /dev/shm does it on Linux), and the browse tree is still useful there.
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch (e: any) {
      setGlError(String(e?.message ?? e));
      return;
    }
    setGlError(null);
    configureStudioRenderer(renderer);
    // HiDPI: the canvas is captured with toDataURL (📸), so the drawing buffer
    // is the export resolution. At dpr 1 a 400 mm part's silhouette is a line of
    // hard steps; at 2 it has twice the samples to soften. Cap at 2 — beyond that
    // the memory cost buys nothing at this panel width.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight || 420);
    mount.appendChild(renderer.domElement);
    (mount as unknown as { __renderer?: THREE.WebGLRenderer }).__renderer = renderer;

    // U21: a lost context is not the panel's error to hide — preventDefault()
    // tells the browser we intend to restore, and the rebuilt scene comes from
    // `glEpoch` re-running this effect. Without this the viewport is a dead
    // canvas showing its last frame ("白屏/黑屏" after switching tabs).
    const glSurface = renderer.domElement;
    const onContextLost = (event: Event) => {
      event.preventDefault();
      glLostRef.current = true;
      setGlLost(true);
    };
    const onContextRestored = () => {
      glLostRef.current = false;
      setGlLost(false);
      setGlEpoch((epoch) => epoch + 1);
    };
    glSurface.addEventListener('webglcontextlost', onContextLost as EventListener, false);
    glSurface.addEventListener('webglcontextrestored', onContextRestored, false);

    const scene = new THREE.Scene();
    applyBackground(scene, bgRef.current, bgStrengthRef.current);
    bgSceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(45, mount.clientWidth / (mount.clientHeight || 420), 0.1, 5000);
    // Z-up before OrbitControls is constructed: the controller takes its
    // azimuth axis from `camera.up`, and a Y-up camera is what made every
    // upright assembly render lying down.
    camera.up.set(0, 0, 1);
    // Camera-relative key/fill/rim (see lighting.ts for why the old
    // world-fixed light + 0.6 ambient was unreadable on small features).
    const studio = attachStudioLights(scene, camera);

    // Ambient occlusion. Shadows alone darken what the KEY can see; AO darkens
    // what the eye can see in a crevice regardless of where the key is — which
    // is the other half of "凹槽像凸起". The composer lives per build because
    // its passes hold the scene and the camera; disposing it with the renderer
    // keeps a version switch from leaking render targets.
    //
    // SAMPLES ARE NOT OPTIONAL. `antialias: true` only multisamples the DEFAULT
    // framebuffer; every composer pass renders into a plain render target, so
    // routing the beauty pass through the composer silently threw MSAA away —
    // which is exactly the stair-stepped silhouette in the v010 screenshot. Four
    // samples on the composer target restores edge antialiasing.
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
    // The composer's render targets are in DEVICE pixels, not CSS pixels: pass
    // the drawing-buffer size, or the AO/beauty chain runs at dpr 1 and the
    // canvas is upscaled on the way to the screen.
    composer.setSize(drawSize.x, drawSize.y);
    // Debug hook for the sandbox's A/B captures (`?ao=0`): proving that AO is
    // actually contributing needs "the same frame without it", not an opinion.
    (mount as unknown as { __ssaoPass?: SSAOPass }).__ssaoPass = ssaoPass;

    let disposed = false;
    /**
     * Re-seeds the camera controller after a programmatic pose change. Assigned
     * below (the fit runs before the controller exists), so it is a holder rather
     * than a const: the first `applyFit()` happens during the mesh load.
     */
    const controller: { resync: (() => void) | null } = { resync: null };
    /**
     * The ground frame (plane + optional grid), rebuilt with every model.
     *
     * A GROUP, not a plane: the shadow-catching plane and the reference grid have
     * to share one orientation, and the orientation is no longer world-horizontal
     * (ground.ts). Parenting the grid to the plane is what keeps them coplanar.
     */
    let groundGroup: THREE.Group | null = null;
    let groundMesh: THREE.Mesh | null = null;
    let groundGrid: THREE.LineSegments | null = null;
    /** The part box the ground is re-seated on every frame. */
    let groundBox: THREE.Box3 | null = null;
    /** Crease/edge overlay, rebuilt with every model. */
    let edgeGroup: THREE.Group | null = null;
    let edgeGhost: THREE.LineSegments | null = null;
    let edgeKept: THREE.LineSegments | null = null;
    // Every build owns an AbortController: when the effect re-runs (a version
    // switch, a context rebuild), the previous build's mesh download must STOP.
    // Without this the superseded build kept pulling a multi-MB body that nobody
    // would ever see — measured while chasing the progress pill: the live build
    // hit the HTTP cache and the visible progress belonged to a dead one.
    const life = new AbortController();
    let cleanupResize: (() => void) | undefined;
    // Owned by the async load below, disposed by the cleanup that follows.
    let insetOtherGeo: THREE.BufferGeometry | null = null;
    let insetSceneLocal: THREE.Scene | null = null;
    (async () => {
      try {
        // A version's bytes are immutable: leave/return to the preview re-runs this
        // effect, and without this check it re-fetched the same (possibly 47 MB)
        // body and restarted the progress pill.
        const cacheable = meshSource.kind === 'version';
        let buf = cacheable ? versionMeshCache.get(meshSource.url) : undefined;
        if (buf) {
          setLoadProgress(null);
        } else {
          const res = await fetch(meshSource.url, { signal: life.signal });
          if (!res.ok) throw new Error(`STL fetch failed: HTTP ${res.status}`);
          if (meshSource.kind === 'file') {
            // The route states the facts a file has no version to carry.
            setFileMeta({
              format: res.headers.get('x-cad-format') ?? '',
              unitsMm: res.headers.get('x-cad-units') === 'mm',
              solid: res.headers.get('x-cad-solid') === '1',
              shells: Number(res.headers.get('x-cad-shells') ?? '0') || 0,
              warnings: decodeURIComponent(res.headers.get('x-cad-warnings') ?? '').split(' | ').filter(Boolean),
            });
          }
          // A million-triangle STL is tens of MB: without byte progress the panel
          // looks frozen for the whole download (U21). The reader is a tested pure
          // module, and it falls back to one tick when the body is not streamable.
          (globalThis as unknown as { __loadBodies?: unknown[] }).__loadBodies = [
            ...((globalThis as any).__loadBodies ?? []),
            { url: res.url.split('?')[0], v: new URL(res.url, location.origin).searchParams.get('v'), body: Boolean(res.body), reader: typeof (res.body as any)?.getReader },
          ];
          try {
            // The pill needs a few updates, not one React render per network
            // chunk: a 20 MB STL arrives in hundreds of chunks, and every
            // `setLoadProgress` repaints this whole panel. Throttle to ~10 Hz
            // while bytes are moving; the terminal tick always lands.
            let lastProgressAt = 0;
            buf = await readBodyWithProgress(res, (p) => {
              // Debug hook for `?assert=load-progress`: distinguishes "the stream
              // never ticked" from "it ticked but the pill did not render".
              (globalThis as unknown as { __loadTicks?: number }).__loadTicks = ((globalThis as any).__loadTicks ?? 0) + 1;
              const now = performance.now();
              const terminal = p.total !== null && p.done >= p.total;
              if (!terminal && now - lastProgressAt < 100) return;
              lastProgressAt = now;
              setLoadProgress(p);
            });
          } finally {
            setLoadProgress(null);
          }
          if (cacheable) versionMeshCache.set(meshSource.url, buf);
        }
        if (!buf) throw new Error('mesh load produced no bytes');
        const geometry = new STLLoader().parse(buf);
        geometry.computeBoundingSphere();
        geometry.computeBoundingBox();
        if (disposed) return;

        // Frame on the geometry's own box: a part authored away from the origin
        // (a slide, an assembly member) must still land in the middle.
        const box = geometry.boundingBox ?? new THREE.Box3(
          new THREE.Vector3(-10, -10, -10), new THREE.Vector3(10, 10, 10));
        const center = new THREE.Vector3();
        box.getCenter(center);
        const size = new THREE.Vector3();
        box.getSize(size);
        const radius = Math.max(size.length() / 2, 1);

        // Roughness a touch below the old 0.6: the specular roll-off across a
        // fillet or a bore is itself a shape cue, and it sharpens as roughness
        // drops. Metalness stays low because there is no environment map to
        // reflect — raising it without one only darkens the part.
        const material = new THREE.MeshStandardMaterial({ color: SCENE_COLOR.part, metalness: 0.08, roughness: 0.5 });
        const mesh = new THREE.Mesh(geometry, material);
        meshRef.current = mesh;
        // Raycasting honours `material.side`, and the display material is
        // FrontSide: against it the ray only ever reports the surface facing the
        // camera, so the far side of a wall is not hittable at all and no
        // thickness could be measured. Picking therefore uses a double-sided
        // twin that is never added to the scene (same geometry, no transform).
        const pickMesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
        pickMesh.updateMatrixWorld(true);
        pickMeshRef.current = pickMesh;
        // A shader clip has no cap, so the cut reads as a hollow shell. This
        // back-face-only twin paints the exposed inside in a darker tone, so the
        // opening reads as a cut face. Depth testing keeps it behind the front
        // faces (back faces of the near side are culled), so no draw order games.
        const innerMat = new THREE.MeshBasicMaterial({ color: SCENE_COLOR.interior, side: THREE.BackSide });
        const innerMesh = new THREE.Mesh(geometry, innerMat);
        innerMesh.visible = false;
        innerMesh.renderOrder = 1;
        tintRef.current = innerMesh;
        scene.add(innerMesh);
        cameraRef.current = camera;
        const mGroup = new THREE.Group();
        scene.add(mGroup);
        measureGroupRef.current = mGroup;
        const sGroup = new THREE.Group();
        scene.add(sGroup);
        sectionGroupRef.current = sGroup;
        // Debug hook for `?assert=section-free`: the cap and outline meshes live in
        // this group, and "is the cut filled, and is the bore a hole" is checkable
        // from their geometry — a screenshot alone can look right while empty.
        (mount as unknown as { __sectionGroup?: THREE.Group }).__sectionGroup = sGroup;
        // The part mesh + the renderer, so an assert can check that the CLIP is
        // actually installed on the material a frame is drawn with — a cap that
        // exists while the shader clips nothing is the "hollow shell" failure.
        Object.assign(mount as unknown as Record<string, unknown>, { __mesh: mesh, __sceneVersion: versionIdRef.current });
        // Clipping is enabled on the renderer once and for all: toggling the
        // section or sliding its plane must NOT rebuild the scene, because every
        // rebuild costs a WebGL context (see forceContextLoss below).
        renderer.localClippingEnabled = true;
        applyClip(mesh, clipRef.current, innerMesh);
        scene.add(mesh);

        // Crease overlay: shaded-only surfaces make a 6 mm step on a 250 mm plate
        // read as a painted line (the crater illusion again, from the other
        // side). Drawing the edges where two faces meet at more than ~24° is what
        // "shaded with edges" does in CAD viewers: the step's rim becomes a line,
        // and the eye no longer has to infer depth from shading alone. Coplanar
        // tessellation stays clean because those edges are filtered out.
        // TWO overlays over ONE geometry. The pair exists because of the section
        // cut: the ghost copy is never clipped, so the removed half stays as a
        // wireframe ("剖切后留有线条" — which the user asked to keep), while the
        // kept copy IS clipped so the half you are looking at reads as a solid.
        // Two draw calls, no geometry rebuild when the plane slides.
        const ink = bgRef.current.ink === 'light' ? SCENE_COLOR.edgeInkOnDark : SCENE_COLOR.edgeInkOnLight;
        const creases = creaseLineGeometry(geometry, 24);
        const ghostMat = new THREE.LineBasicMaterial({
          color: ink, transparent: true, opacity: EDGE_GHOST_OPACITY, depthWrite: false,
        });
        const keptMat = new THREE.LineBasicMaterial({
          color: ink, transparent: true, opacity: EDGE_KEPT_OPACITY, depthWrite: false,
        });
        edgeGhost = new THREE.LineSegments(creases, ghostMat);
        edgeGhost.name = 'crease-edges-ghost';
        edgeGhost.renderOrder = 1;
        edgeKept = new THREE.LineSegments(creases, keptMat);
        edgeKept.name = 'crease-edges-kept';
        edgeKept.renderOrder = 2;
        edgeGroup = new THREE.Group();
        edgeGroup.name = 'crease-edges';
        edgeGroup.add(edgeGhost, edgeKept);
        material.polygonOffset = true;
        material.polygonOffsetFactor = 1;
        material.polygonOffsetUnits = 1;
        scene.add(edgeGroup);
        edgeKeptRef.current = edgeKept;
        edgeMaterialsRef.current = [ghostMat, keptMat];
        edgeGroupRef.current = edgeGroup;
        edgeGroup.visible = edgesOnRef.current;
        (mount as unknown as { __edgeOverlay?: THREE.Group }).__edgeOverlay = edgeGroup;

        // Frame the part: same viewing direction as before, but the distance
        // comes from the *current* viewport shape (see `fitDistance`), and it is
        // recomputed on resize as long as the user has not taken the camera over.
        setSpec({
          size: [round3(size.x), round3(size.y), round3(size.z)],
          triangles: geometry.attributes.position.count / 3,
        });
        // Default cut axis = the part's LONGEST extent: that plane halves the
        // biggest silhouette and actually reveals the inside. A z-cut at the bbox
        // middle of the flange removes the whole disc and leaves only the hub —
        // which is exactly what "剖切好像不太对" was.
        setSectionAxis(size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z');

        const VIEW_DIR = new THREE.Vector3(1.6, -1.6, 1.2).normalize();
        const applyFit = () => {
          // Z-UP, like the corpus. OpenSCAD authors in Z-up and the assembly
          // transforms are Z-up; a Y-up camera shows every upright part lying
          // on its side (the "装配体躺着" report). OrbitControls takes its
          // azimuth axis from `camera.up`, so this is also the one place the
          // orbit crown has to agree with the world.
          camera.up.set(0, 0, 1);
          camera.position.copy(center).addScaledVector(VIEW_DIR, fitDistance(camera, radius));
        };
        applyFit();
        // Same reason as the standard views: the fit moves the camera behind the
        // controller's back.
        controller.resync?.();
        (mesh as unknown as { __radius?: number }).__radius = radius;

        // Ground the model in a world that has a floor. Without this the part
        // floats on a colour field, and a groove's dark rim has nothing to be
        // dark against — the crater illusion. The plane sits in XY (Z-up), at
        // the model's own bottom, and is FrontSide so orbiting underneath does
        // not put a sheet between the eye and the part.
        mesh.castShadow = true;
        configureShadowRig(studio, radius);
        // AO distances are world units: scale them with the part, or a 2 mm pin
        // gets a 60 mm occlusion radius (black halo) and a 500 mm frame gets none.
        // minDistance/maxDistance are the exception: SSAOShader compares them
        // against NORMALIZED orthographic depth (0..1 over near..far), not mm.
        // Passing millimetres there is silent — every sample fails the threshold
        // and the AO buffer comes out white (this is why the first cut "worked"
        // but changed nothing). Divide by the camera's depth span.
        const depthSpan = Math.max(camera.far - camera.near, 1e-6);
        const aoStrength = aoStrengthRef.current;
        ssaoPass.kernelRadius = radius * 0.12 * aoStrength;
        ssaoPass.minDistance = (radius * 0.004) / depthSpan;
        ssaoPass.maxDistance = (radius * 0.5 * aoStrength) / depthSpan;
        groundMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(radius * 6, radius * 6),
          new THREE.ShadowMaterial({ opacity: 0.3 }),
        );
        groundMesh.name = 'ground';
        groundMesh.receiveShadow = true;
        groundGrid = buildGroundGrid(radius);
        groundGrid.visible = groundGridRef.current;
        groundGroup = new THREE.Group();
        groundGroup.name = 'ground-frame';
        groundGroup.add(groundMesh, groundGrid);
        groundBox = box.clone();
        // Seated here only until the first frame places it properly; the initial
        // pose keeps the very first render (before rAF) from showing a plane at
        // the origin.
        groundGroup.position.set(center.x, center.y, box.min.z + radius * 0.0015);
        scene.add(groundGroup);

        // ── the comparison inset (T3.2) ──────────────────────────────────────
        // The main viewport keeps the SOLID part the user is looking at; the
        // difference lives in a picture-in-picture holding BOTH revisions, both
        // translucent, in different colours. An old version that got SMALLER is
        // invisible under an overlay — it cannot hide here, because the two are
        // drawn side by side in the same frame instead of on top of each other.
        const compareId = ghostVersionId && ghostVersionId !== versionId ? ghostVersionId : null;
        if (compareId) {
          void (async () => {
            try {
              const ghostUrl = withProject(`/api/cad/stl?v=${encodeURIComponent(compareId)}`);
              let ghostBuf = versionMeshCache.get(ghostUrl);
              if (!ghostBuf) {
                const gres = await fetch(ghostUrl);
                if (!gres.ok) return;
                ghostBuf = await gres.arrayBuffer();
                versionMeshCache.set(ghostUrl, ghostBuf);
              }
              const other = new STLLoader().parse(ghostBuf);
              if (disposed) { other.dispose(); return; }
              insetOtherGeo = other;
              const insetScene = new THREE.Scene();
              // A light ground and NORMAL blending: each version keeps its own
              // translucent colour (blue / orange) and the overlap reads as the
              // third colour — "these two coincide". Additive was tried and
              // washed the whole body to white, hiding exactly what "same" means.
              insetScene.background = new THREE.Color(SCENE_COLOR.insetGround);
              const glass = (geo: THREE.BufferGeometry, color: string) => new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
                color, transparent: true, opacity: 0.46, depthWrite: false,
              }));
              const here = glass(geometry, SCENE_COLOR.compareHere);   // blue = the version on screen
              const there = glass(other, SCENE_COLOR.compareThere);     // orange = the counterpart
              here.renderOrder = 1;
              there.renderOrder = 2;
              insetScene.add(here);
              insetScene.add(there);
              // Frame BOTH: cropping the bigger one would hide the very thing
              // this view exists to show.
              const box = new THREE.Box3().setFromObject(insetScene);
              const ic = new THREE.Vector3();
              box.getCenter(ic);
              const isz = new THREE.Vector3();
              box.getSize(isz);
              const ir = Math.max(isz.length() / 2, 1);
              const icam = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
              insetSceneLocal = insetScene;
              // 8% margin: an exact sphere fit makes the silhouette touch the frame,
              // which reads as "cropped" at this size.
              insetRef.current = { scene: insetScene, camera: icam, center: ic, distance: fitDistance(icam, ir) * 1.08 };
            } catch { /* a comparison that cannot load is simply absent */ }
          })();
        }

        // Mouse interaction: wheel zoom, left-drag orbit, right-drag pan — the
        // stock three.js mapping, shared by every CAD viewport.
        const { controls, resync, dispose: disposeControls } = createFreeOrbit(camera, renderer.domElement, {
          target: center,
          minDistance: radius * 0.3,
          maxDistance: radius * 10,
        });
        controller.resync = resync;

        // U11: an orthographic twin. Both cameras sit at the same place looking
        // the same way; only the projection differs, so switching does not move
        // the view, it changes how it is projected.
        const aspect = () => mount.clientWidth / (mount.clientHeight || 420);
        const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
        const syncOrtho = () => {
          const distance = camera.position.distanceTo(controls.target);
          // Same field of view as the perspective camera at this distance, so the
          // toggle does not resize the part (see view-orientation.ts).
          const bounds = orthoBounds(distance, 45, aspect());
          ortho.left = bounds.left;
          ortho.right = bounds.right;
          ortho.top = bounds.top;
          ortho.bottom = bounds.bottom;
          ortho.position.copy(camera.position);
          ortho.up.copy(camera.up);
          ortho.lookAt(controls.target);
          ortho.updateProjectionMatrix();
        };
        syncOrtho();
        // `active` is the camera a frame is drawn with; the ortho twin copies the
        // perspective one's pose every frame it is used.
        let active: THREE.Camera = camera;

        // Debug hooks for the sandbox's `?assert=orbit` probes (same shape as
        // `__renderer`): a runner reads the live camera to prove the default
        // mapping holds (up stays world up, no mirror flip).
        (mount as unknown as { __camera?: THREE.Camera }).__camera = camera;
        (mount as unknown as { __controls?: FreeOrbitControls }).__controls = controls;

        // ── U11: projection switch + standard views + axis snap ──────────────
        // The perspective camera stays the one OrbitControls drives (its
        // distance is the zoom), and the orthographic twin copies its pose. That
        // avoids tearing down the controls on every projection toggle — the
        // interaction model does not change, only how the scene is projected.
        versionSceneRef.current = { camera, focus: center.clone(), controls };
        const applyProjection = (mode: 'persp' | 'ortho') => {
          active = mode === 'ortho' ? ortho : camera;
          syncOrtho();
          cameraRef.current = active;
          (mount as unknown as { __camera?: THREE.Camera }).__camera = active;
          if (versionSceneRef.current) versionSceneRef.current.camera = active;
        };
        const look = (direction: readonly [number, number, number]) => {
          const distance = Math.max(camera.position.distanceTo(controls.target), 1e-3);
          const dir = new THREE.Vector3(direction[0], direction[1], direction[2]).normalize();
          const up = cameraUpFor([dir.x, dir.y, dir.z]);
          camera.up.set(up[0], up[1], up[2]);
          camera.position.copy(controls.target).addScaledVector(dir, distance);
          camera.lookAt(controls.target);
          // Arcball keeps its own copy of the camera matrix; without this the
          // next drag is applied to the pose we just left (a visible jump).
          controller.resync?.();
          syncOrtho();
        };
        viewToolsRef.current = {
          setProjection: applyProjection,
          look,
          projection: () => (active === ortho ? 'ortho' : 'persp'),
        };
        versionResetRef.current = () => {
          controls.target.copy(center);
          applyFit();
          controller.resync?.();
        };

        // Resize with the panel (right sidebar width changes on drag).
        let userMoved = false;
        controls.addEventListener('start', () => { userMoved = true; });
        const onResize = () => {
          const w = mount.clientWidth;
          const h = mount.clientHeight || 420;
          renderer.setSize(w, h);
          // TrackballControls maps the pointer through the canvas rectangle it
          // measured when it was built; without this a resized dock rotates at the
          // wrong rate (the right sidebar is dragged all the time).
          controls.handleResize();
          const resized = renderer.getDrawingBufferSize(new THREE.Vector2());
          composer.setSize(resized.x, resized.y);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          syncOrtho();
          // A disclosure opening shrinks the viewport too; re-fitting under the
          // user's hands would be rude, so only do it while the camera is ours.
          if (!userMoved) applyFit();
        };
        window.addEventListener('resize', onResize);
        const resizeObserver = new ResizeObserver(onResize);
        resizeObserver.observe(mount);

        let raf = 0;
        const loop = () => {
          if (disposed) return;
          // A lost context silently drops every draw; keep the loop alive (the
          // restore handler bumps `glEpoch` and rebuilds) but stop issuing calls
          // that only log GL errors.
          if (glLostRef.current) { raf = requestAnimationFrame(loop); return; }
          controls.update();
          // The key rides the camera; its shadow camera still has to look at the
          // PART, not the orbit pivot. The camera matrix must be current before
          // converting the part centre into rig space.
          camera.updateMatrixWorld(true);
          aimShadowRig(studio, camera, center, radius);
          // The ground rides the view (or stays level) and is re-seated on the
          // part's support point — NOT on box.min.z: once the plane tilts, the
          // world minimum can sit outside it, and a plane dropped there would cut
          // through the model. ground.ts carries the derivation.
          if (groundGroup && groundBox) {
            const pose = groundPose(groundModeRef.current, groundBox, camera.position, center, {
              epsilon: radius * 0.0015,
            });
            groundGroup.quaternion.copy(groundQuaternion(pose.normal));
            groundGroup.position.copy(pose.point);
            if (groundGrid) groundGrid.visible = groundGridRef.current;
          }
          // Probe dots keep a fixed pixel size: zooming must not inflate them.
          // The ortho twin mirrors the perspective pose; syncing per frame is
          // cheap and keeps pan/zoom/drag identical in both projections.
          if (active === ortho) syncOrtho();
          else syncOrtho();
          const shotCamera = active === ortho ? ortho : camera;
          scaleScreenDots(measureDotsRef.current, shotCamera as THREE.PerspectiveCamera, mount.clientHeight || 420);
          // The composer owns the screen now: the beauty pass, the AO multiply
          // and the tone-map/colour-space output. Feeding it the same camera
          // the loop uses keeps persp/ortho and the screenshot path identical.
          renderPass.camera = shotCamera;
          ssaoPass.camera = shotCamera;
          composer.render();
          // The comparison inset: same view DIRECTION as the main camera (that is
          // the "axes stay in sync" the user asked for), its own fit distance, so
          // both revisions are always fully in frame.
          const inset = insetRef.current;
          if (inset && insetOnRef.current) {
            const w = mount.clientWidth || 1;
            const h = mount.clientHeight || 420;
            const s = Math.max(64, Math.min(Math.round(h * 0.54), Math.round(w * 0.62)));
            const dir = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
            inset.camera.position.copy(inset.center).addScaledVector(dir, inset.distance);
            inset.camera.up.copy(camera.up);
            inset.camera.lookAt(inset.center);
            renderer.setScissorTest(true);
            renderer.setScissor(w - s - 6, 6, s, s);
            renderer.setViewport(w - s - 6, 6, s, s);
            renderer.render(inset.scene, inset.camera);
            renderer.setScissorTest(false);
            renderer.setViewport(0, 0, w, h);
          }
          raf = requestAnimationFrame(loop);
        };
        loop();

        cleanupResize = () => {
          cancelAnimationFrame(raf);
          disposeControls();
          resizeObserver.disconnect();
          window.removeEventListener('resize', onResize);
        };
      } catch (e: any) {
        if (!disposed) setError(String(e?.message ?? e));
      }
    })();

    return () => {
      disposed = true;
      versionSceneRef.current = null;
      versionResetRef.current = null;
      const ownedMesh = meshRef.current;
      const ownedPick = pickMeshRef.current;
      const ownedTint = tintRef.current;
      pickMeshRef.current = null;
      tintRef.current = null;
      // The three meshes share one geometry. Nothing else owns it: the context
      // loss below frees the GPU copy, but the JS arrays (tens of MB on a large
      // STL) otherwise wait for GC while the next version is already loading.
      ownedMesh?.geometry.dispose();
      const ownedMaterials = [ownedMesh?.material, ownedPick?.material, ownedTint?.material];
      for (const m of ownedMaterials) {
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else (m as THREE.Material | undefined)?.dispose();
      }
      meshRef.current = null;
      life.abort();
      cleanupResize?.();
      glSurface.removeEventListener('webglcontextlost', onContextLost as EventListener, false);
      glSurface.removeEventListener('webglcontextrestored', onContextRestored, false);
      insetRef.current = null;
      if (insetSceneLocal) {
        insetSceneLocal.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(m)) m.forEach((x) => x.dispose()); else m?.dispose();
        });
      }
      insetOtherGeo?.dispose();
      composer.dispose();
      ssaoPass.dispose();
      outputPass.dispose();
      if (groundGroup) {
        groundGroup.traverse((child) => {
          const node = child as THREE.Mesh;
          node.geometry?.dispose();
          const material = node.material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material?.dispose();
        });
        scene.remove(groundGroup);
        groundGroup = null;
        groundMesh = null;
        groundGrid = null;
        groundBox = null;
      }
      if (edgeGroup) {
        // One geometry, two materials: dispose each exactly once.
        edgeGhost?.geometry.dispose();
        (edgeGhost?.material as THREE.Material | undefined)?.dispose();
        (edgeKept?.material as THREE.Material | undefined)?.dispose();
        scene.remove(edgeGroup);
        edgeGroup = null;
        edgeGhost = null;
        edgeKept = null;
        edgeKeptRef.current = null;
        edgeMaterialsRef.current = [];
        edgeGroupRef.current = null;
      }
      renderer.dispose();
      // dispose() frees GPU resources but NOT the context: without this, every
      // version you visit leaves a live WebGL context until GC, and the browser
      // cap (~16) then turns into "Error creating WebGL context".
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
    // Keyed on the SOURCE, not the version: an unregistered file renders through
    // the same builder, and switching version→file must rebuild the scene.
  }, [meshSource?.key, glEpoch]);

  // The comparison lives in its own scene (drawn as a picture-in-picture by the
  // main render loop). This effect only decides whether it is SHOWN — the meshes
  // are built once, with the main scene, so toggling costs nothing.
  useEffect(() => {
    insetOnRef.current = compareOn ?? Boolean(version && latestVersionId && version.id !== latestVersionId);
  }, [compareOn, version, latestVersionId]);

  // --- screenshot + annotation → context tray ---
  const [annotateMode, setAnnotateMode] = useState(false);
  const [annotations, setAnnotations] = useState<{ x0: number; y0: number; x1: number; y1: number; color: string; release: { x: number; y: number } }[]>([]);
  const [tray, setTray] = useState<{ id: string; thumb: string; label: string; status: string; time: string; note: string; auto: string }[]>([]);
  // The fallback confirmation draft. The normal capture path now parks the
  // image in the composer; this state is reached only when the composer refuses
  // the insert (submission in flight / no live session / old shell), so the
  // shot still has a lossless place to be previewed, sent, parked or copied.
  const [shotDraft, setShotDraft] = useState<ShotDraftState | null>(null);
  /**
   * Mode instructions ("click a surface", "pick two faces") stay in the
   * feedback row for as long as the mode is on; everything else is a transient
   * result and belongs in a toast. One state for each, so the two cannot be
   * confused by a call site that just wanted to say "done".
   */
  const [modeHint, setModeHint] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'warn' | 'error' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = (text: string, tone: 'info' | 'warn' | 'error' = 'info', ttl = 2800) => {
    setToast({ text, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => { setToast(null); toastTimer.current = null; }, ttl);
  };
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);
  /**
   * Back-compat shim for the existing call sites: a non-null message is an
   * operation result (toast), null clears the mode instruction. The two
   * genuinely persistent instructions use `setModeHint` directly.
   */
  const setHint = (text: string | null, tone: 'info' | 'warn' | 'error' = 'info') => {
    if (text) flash(text, tone);
    else setModeHint(null);
  };
  // A mode instruction is only true while its mode is on. Leaving 测量 / 壁厚
  // used to leave "pick a surface" behind, which reads as an instruction for
  // the NEXT click even though the next click orbits.
  useEffect(() => {
    if (!measureMode && !thickMode) setModeHint(null);
  }, [measureMode, thickMode]);

  // Switching the displayed model discards every view-bound markup: the
  // annotations and measurements describe the PREVIOUS part — keeping them
  // across a switch produces screenshots whose caption contradicts the image
  // (a 测量 taken on 弯臂 riding on a shot of 镜筒). The section goes too: its
  // position meant something for the old geometry, and the scene builder picks
  // a fresh default axis for the new one anyway. Modes are mode-agnostic but
  // clearing them costs one extra click and removes any ambiguity about which
  // model the next click will land on. (Declared AFTER the states it resets.)
  //
  // `run?.id` is a dependency as well as the version: entering a run from an
  // unregistered file preview does not change `versionId` (both null), so a
  // version-only effect left that preview's bbox and markup behind.
  useEffect(() => {
    setAnnotations([]);
    setMeasure(null);
    setThick(null);
    setAnnotateMode(false);
    setMeasureMode(false);
    setThickMode(false);
    setSection(false);
    setSectionPos(0.5);
    // The plane's angles belong to the PART that was on screen: a 35°/30° cut of a
    // bracket means nothing on the next part, and silently keeping it would look
    // like the section is broken ("why is my z-slider tilted?").
    setMeasurements([]);
    measurePicksRef.current = [];
    setMeasurePicks([]);
    setSectionMode('view');
    // The view normal belongs to the camera that produced it, not to the next
    // part: forget it, so enabling the cut aims at the CURRENT camera instead of
    // reusing the previous part's direction.
    setSectionViewNormal([0, 0, -1]);
    // Default mode is 'view', whose section must face the user (keep the far half).
    setSectionKeepNegative(false);
    setHeat(null);
    // The bbox is a fact of the mesh being left, not of the panel. A run view
    // has no version mesh, so the scene builder returns before its own
    // `setSpec(null)` and the previous subject's size stayed in the overview
    // and in the replay's screenshot caption. Clearing it here covers both.
    setSpec(null);
  }, [versionId, run?.id]);
  const overlayRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<{ x0: number; y0: number; x1: number; y1: number; el: HTMLDivElement; pointerId: number } | null>(null);
  const detailsRef = useRef<HTMLDivElement>(null);

  // "Latest value" refs for the async scene builder / pickers: read at call
  // time, so neither has to be an effect dependency (a scene rebuild per slider
  // tick would leak a WebGL context each time).
  clipRef.current.on = section;
  clipRef.current.pos = sectionPos;
  clipRef.current.axis = sectionAxis;
  clipRef.current.mode = sectionMode;
  clipRef.current.normal = sectionViewNormal;
  clipRef.current.keepNegative = sectionKeepNegative;

  /** Ray under the pointer, or null if this gesture was an orbit drag. */
  const pickRay = (e: React.MouseEvent): THREE.Raycaster | null => {
    const camera = cameraRef.current;
    const mount = mountRef.current;
    if (!camera || !mount) return null;
    const start = clickStartRef.current;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return null;
    const rect = mount.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    return raycaster;
  };

  /**
   * Ray hits on surfaces that are actually on screen, nearest first.
   *
   * Two corrections over the raw raycast: coincident duplicates of the same
   * surface are dropped (a mesh that reports one face twice would otherwise
   * "measure" a 0.000mm wall), and with the section on, hits on the clipped-away
   * half are dropped too — they are still in the mesh but no longer visible, and
   * picking them measured geometry the user cannot see.
   */
  const visibleHits = (raycaster: THREE.Raycaster, target: THREE.Mesh) => {
    const raw = raycaster.intersectObject(target, false);
    const hits: typeof raw = [];
    for (const h of raw) {
      const last = hits[hits.length - 1];
      if (!last || h.distance - last.distance > 1e-4) hits.push(h);
    }
    const clip = clipRef.current;
    const box = (target.geometry as THREE.BufferGeometry).boundingBox;
    const plane = clipPlaneOf(clip, box);
    if (!plane) return hits;
    // One tolerance for every plane: a signed distance in mm, so the axis case is
    // `p_axis - cut` exactly and the free case is the same number for a tilted cut.
    const side = clip.keepNegative ? 1 : -1;
    return hits.filter((h) => side * planeDistance(plane, [h.point.x, h.point.y, h.point.z]) <= 1e-6);
  };

  /** The mesh to pick against: the double-sided twin when we have it. */
  const pickTarget = (): THREE.Mesh | null => pickMeshRef.current ?? meshRef.current;

  const round3 = (v: number): number => Math.round(v * 1000) / 1000;
  const xyz = (p: THREE.Vector3): [number, number, number] => [round3(p.x), round3(p.y), round3(p.z)];

  // project a world point to CSS pixels within the viewport
  const projectToScreen = (v: [number, number, number]): [number, number] | null => {
    const camera = cameraRef.current;
    const mount = mountRef.current;
    if (!camera || !mount) return null;
    const vec = new THREE.Vector3(v[0], v[1], v[2]).project(camera);
    return [
      (vec.x * 0.5 + 0.5) * mount.clientWidth,
      (-vec.y * 0.5 + 0.5) * mount.clientHeight,
    ];
  };

  /**
   * Snap a raw pick to something the user can actually mean.
   *
   * Two corrections, both of them about the section:
   *
   * 1. **A cut plane has no geometry**, so a click that looks like it lands on the
   *    cut passes through the opening and hits the far interior wall — two points
   *    that look adjacent in a section then measure the part's diagonal. When the
   *    section is on, the pick is constrained to the cut plane.
   * 2. **A click is never exact**, and on a triangulated part a vertex is the one
   *    unambiguously "there" point. Within a few pixels of a vertex the pick snaps
   *    to it, which is what makes reading a corner or a boss centre reliable.
   *
   * The snap radius is stated in PIXELS and converted with the camera, so it keeps
   * its meaning when the part is small or the view is zoomed out.
   */
  const refinePick = (raw: [number, number, number]): [number, number, number] => {
    const geometry = (pickTarget()?.geometry ?? meshRef.current?.geometry) as THREE.BufferGeometry | undefined;
    const camera = cameraRef.current;
    const mount = mountRef.current;
    const clip = clipRef.current;
    const box = geometry?.boundingBox;
    const plane = clipPlaneOf(clip, box);
    let point = raw;
    if (plane) {
      point = projectToPlane(point, plane);
    }
    const positions = geometry?.getAttribute('position');
    if (!geometry || !camera || !mount || !positions) return point;
    const distanceMm = camera.position.distanceTo(new THREE.Vector3(point[0], point[1], point[2]));
    const perPixel = millimetresPerPixel({
      fovDeg: (camera as THREE.PerspectiveCamera).fov ?? 45,
      viewportHeightPx: mount.clientHeight,
      distanceMm,
    });
    const radius = Math.max(perPixel * SNAP_PX, 1e-4);
    const snapped = nearestVertex(positions.array as ArrayLike<number>, point, radius);
    // In a section the centre of a HOLE is the target a user actually wants, and a
    // hole centre is not a mesh vertex — so the cut's own loops contribute snap
    // candidates too (see loopCentroids). The plane carries its own frame, so an
    // oblique cut lifts its centroids with the same code the axis cut used.
    let centre: [number, number, number] | null = null;
    if (plane) {
      const frame = planeFrame(plane);
      for (const candidate of loopCentroids(sectionLoopsOnPlane(geometry, plane))) {
        const world = frameToWorld(frame, candidate);
        const away = Math.hypot(world[0] - point[0], world[1] - point[1], world[2] - point[2]);
        if (away > radius) continue;
        if (!centre || away < Math.hypot(centre[0] - point[0], centre[1] - point[1], centre[2] - point[2])) {
          centre = world;
        }
      }
    }
    if (centre && snapped) {
      const toCentre = Math.hypot(centre[0] - point[0], centre[1] - point[1], centre[2] - point[2]);
      const toVertex = Math.hypot(snapped[0] - point[0], snapped[1] - point[1], snapped[2] - point[2]);
      return toCentre <= toVertex ? centre : snapped;
    }
    return centre ?? snapped ?? point;
  };

  // CAD-style two-point pick on the mesh surface (measure mode)
  /**
   * The click that COMPLETES (or advances) a measurement, for every family.
   *
   * Shared by the pointer handler and the sandbox hook on purpose: the family
   * pipeline is the thing worth testing, and a test that re-implemented the pick
   * would prove nothing about what a person clicks.
   */
  const completeMeasurePick = (point: [number, number, number]) => {
    const p = point;
    if (measureFamily === 'distance') {
      const finishing = !!measureRef.current && !measureRef.current.b;
      setMeasure((cur) => {
        if (!cur) return { a: p };
        if (!cur.b) {
          const dist = Math.hypot(p[0] - cur.a[0], p[1] - cur.a[1], p[2] - cur.a[2]);
          if (dist < 1e-6) return cur;
          return { a: cur.a, b: p, dist: +dist.toFixed(2) };
        }
        return { a: p };
      });
      setHint(null);
      if (finishing) setMeasureMode(false);
      return;
    }

    if (measureFamily === 'angle') {
      const picks = [...measurePicksRef.current, p];
      if (picks.length < 3) { measurePicksRef.current = picks; setMeasurePicks(picks); setHint(null); return; }
      const value = angleDeg(picks[0]!, picks[1]!, picks[2]!);
      if (value === null) {
        setHint(tr('ui.measure.degenerate'));
        measurePicksRef.current = [];
        setMeasurePicks([]);
        return;
      }
      setMeasurements((list) => addMeasurement(list, { kind: 'angle', value: +value.toFixed(2), points: picks }));
      measurePicksRef.current = [];
      setMeasurePicks([]);
      setMeasureMode(false);
      setHint(null);
      return;
    }

    // section area / hole: the click names a LOOP on the current cut plane.
    const geometry = (pickTarget()?.geometry ?? meshRef.current?.geometry) as THREE.BufferGeometry | undefined;
    const plane = clipPlaneOf(clipRef.current, geometry?.boundingBox ?? null);
    if (!plane || !geometry) { setHint(tr('ui.measure.needSection')); return; }
    const frame = planeFrame(plane);
    const local: [number, number] = [
      (p[0] - frame.point[0]) * frame.u[0] + (p[1] - frame.point[1]) * frame.u[1] + (p[2] - frame.point[2]) * frame.u[2],
      (p[0] - frame.point[0]) * frame.v[0] + (p[1] - frame.point[1]) * frame.v[1] + (p[2] - frame.point[2]) * frame.v[2],
    ];
    const loop = loopAt(sectionLoopsOnPlane(geometry, plane), local);
    if (!loop) { setHint(tr('ui.measure.noLoop')); return; }
    if (measureFamily === 'section') {
      setMeasurements((list) => addMeasurement(list, {
        kind: 'section', value: +loop.areaMm2.toFixed(2), points: [p],
      }));
    } else {
      // A bore: the loop the click landed in must BE a hole, or the "diameter" is
      // the part's outer face — say so instead of quoting a number.
      if (!loop.isHole) { setHint(tr('ui.measure.notHole')); return; }
      setMeasurements((list) => addMeasurement(list, {
        kind: 'hole', name: null, value: +equivalentDiameterMm(loop.areaMm2).toFixed(2), points: [p],
      }));
    }
    setMeasureMode(false);
    setHint(null);
  };

  // Debug hook for `?assert=measure-families`: it calls the completion path the
  // pointer handler calls. A test that re-implemented a three-point angle would
  // prove nothing about what a person clicks.
  if (typeof window !== 'undefined') {
    const w = window as unknown as { __cadMeasureComplete?: unknown; __cadMeasureLoops?: unknown };
    w.__cadMeasureComplete = completeMeasurePick;
    /**
     * The cut plane's loops as measured facts (area, centroid, hole-ness). A runner
     * needs to AIM at a bore; the bbox centre is not the bore centre on a part with
     * an offset boss, and a test that clicks the wrong place proves nothing.
     */
    w.__cadMeasureLoops = () => {
      const geometry = (meshRef.current?.geometry ?? null) as THREE.BufferGeometry | null;
      const plane = clipPlaneOf(clipRef.current, geometry?.boundingBox ?? null);
      if (!plane || !geometry) return [];
      const frame = planeFrame(plane);
      return describeLoops(sectionLoopsOnPlane(geometry, plane)).map((loop) => ({
        ...loop,
        // The 2D centroid is in the cut plane's own frame; a runner that only
        // gets x/y cannot aim a click on an oblique or non-z plane. Expose the
        // world point so the test aims at the bore, not at a guessed axis pair.
        worldCentroid: frameToWorld(frame, loop.centroid),
      }));
    };
  }

  const pickMeasurePoint = (e: React.MouseEvent) => {
    const target = pickTarget();
    const raycaster = pickRay(e);
    if (!target || !raycaster) return;
    const hits = visibleHits(raycaster, target);
    if (hits.length === 0) { setModeHint(tr('ui.hint.noSurface')); return; }
    completeMeasurePick(xyz(new THREE.Vector3(...refinePick(xyz(hits[0]!.point)))));
  };

  /**
   * One-click wall thickness, CAD-style: measure along the clicked surface's
   * normal, not along the view ray. The view-ray version read a slanted section
   * (true wall / cosθ) and changed with the camera angle; the normal ray is
   * independent of where the viewer stands. For a thin wall you still only need
   * one click on the visible face.
   */
  const pickThicknessPoint = (e: React.MouseEvent) => {
    const target = pickTarget();
    const raycaster = pickRay(e);
    if (!target || !raycaster) return;
    const hits = visibleHits(raycaster, target);
    if (hits.length === 0) {
      setModeHint(tr('ui.hint.noSurface'));
      return;
    }
    const measured = measureNormalThickness(target, hits[0]!, raycaster.ray.direction);
    if (!measured) {
      setModeHint(tr('ui.hint.thicknessNoExit'));
      return;
    }
    setThick({
      a: xyz(new THREE.Vector3(...measured.a)),
      b: xyz(new THREE.Vector3(...measured.b)),
      dist: +measured.dist.toFixed(2),
    });
    // One click is the whole gesture, and reading it ends the mode — same shape
    // as the two-point measure. The read-out stays pinned to the model.
    setThickMode(false);
    setHint(tr('ui.hint.thicknessDone'));
  };
  const clearThick = () => { setThick(null); };

  // 🔥 Heatmap: fetch the per-sample values behind the attention field and colour the
  // surface by the layer's OWN thresholds. Off = restore the flat material; nothing is
  // cached across versions, because a picture must not outlive the geometry it shows.
  /** Paint one already-fetched layer onto the current mesh. */
  const paintHeatLayer = (layer: HeatLayer): boolean => {
    const mesh = meshRef.current;
    const geo = mesh?.geometry as THREE.BufferGeometry | undefined;
    const mat = mesh?.material as THREE.MeshStandardMaterial | undefined;
    if (!geo || !mat) {
      setHint(tr('ui.hint.heatNeedPreview'));
      return false;
    }
    const { colors } = buildHeatColors(geo, layer);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    mat.vertexColors = true;
    mat.needsUpdate = true;
    // Each layer names its own source run: the same version can have a press field
    // and a stress field, and "which one am I looking at" must not be a guess.
    const payload = heatPayloadRef.current;
    const legend = payload?.source
      ? tr('ui.hint.heatSource', { legend: layer.legend, run: payload.source.runId, kind: payload.source.kind })
      : layer.legend;
    setHeat({
      legend,
      layerId: layer.id,
      layers: heatLayersRef.current.map((l) => ({ id: l.id, label: l.label })),
    });
    return true;
  };

  const clearHeat = () => {
    const mesh = meshRef.current;
    const geo = mesh?.geometry as THREE.BufferGeometry | undefined;
    const mat = mesh?.material as THREE.MeshStandardMaterial | undefined;
    if (geo) geo.deleteAttribute('color');
    if (mat) {
      mat.vertexColors = false;
      mat.needsUpdate = true;
    }
    heatPayloadRef.current = null;
    heatLayersRef.current = [];
    setHeat(null);
  };

  // 🔥 Heatmap: fetch the per-sample values behind the attention field and colour the
  // surface by the layer's OWN thresholds. Off = restore the flat material; nothing is
  // cached across versions, because a picture must not outlive the geometry it shows.
  const toggleHeat = async () => {
    const mesh = meshRef.current;
    const geo = mesh?.geometry as THREE.BufferGeometry | undefined;
    const mat = mesh?.material as THREE.MeshStandardMaterial | undefined;
    // A silent early return is how the first build "did nothing": the click was ignored
    // and the user had no way to tell a missing mesh from a missing field from a missing
    // route. Every exit now says something.
    if (!geo || !mat) {
      setHint(tr('ui.hint.heatNeedPreview'));
      return;
    }
    if (!versionId) {
      setHint(tr('ui.hint.heatNoVersion'));
      return;
    }
    if (heat) {
      clearHeat();
      return;
    }
    try {
      setHint(tr('ui.hint.heatLoading'));
      // A selected run owns its field; a version asks for the newest one (see attentionQuery).
      const q = attentionQuery({ run: run ? { id: run.id, kind: run.kind } : null, versionId });
      let res = await fetch(withProject(`/api/cad/attention?${q.query}`));
      let fellBack = false;
      if (!res.ok && q.pinnedToRun) {
        // The selected run predates attention fields (or is a kind without one): fall back
        // to the version's newest field, and SAY SO — a silent substitution would be the
        // same "latest wins" lie the pinning exists to remove.
        res = await fetch(withProject(`/api/cad/attention?v=${encodeURIComponent(versionId)}`));
        fellBack = res.ok;
      }
      if (!res.ok) {
        setHint(tr('ui.hint.heatNoField', { version: versionId, status: res.status }));
        return;
      }
      const payload = (await res.json()) as AttentionPayload;
      const layers = heatLayers(payload);
      if (layers.length === 0) {
        setHint(tr('ui.hint.heatNoLayers', { layers: payload.samples ? Object.keys(payload.samples).join('/') : 'empty' }));
        return;
      }
      heatPayloadRef.current = payload;
      heatLayersRef.current = layers;
      if (!paintHeatLayer(layers[0]!)) return;
      setHint(fellBack
        ? tr('ui.hint.heatFallback')
        : null);
    } catch (err) {
      setHint(tr('ui.hint.heatFailed', { error: String(err).slice(0, 80) }));
    }
  };

  // A field belongs to the version/run that produced it. Switching either one
  // while the heatmap is on would leave the previous picture on the new mesh.
  useEffect(() => {
    if (heat) clearHeat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId, run?.id]);

  // add/remove probe dots + dimension lines inside the scene
  useEffect(() => {
    const group: any = measureGroupRef.current;
    if (!group) return;
    while (group.children.length) {
      const c: any = group.children.pop();
      // The dot geometry is shared (DOT_GEO) — only per-call geometries are ours.
      if (c?.userData?.ownGeo) c.geometry?.dispose?.();
      c?.material?.dispose?.();
    }
    measureDotsRef.current = [];

    const dot = (p: [number, number, number], color: number) => {
      const s = new THREE.Mesh(DOT_GEO, new THREE.MeshBasicMaterial({
        color,
        // Annotations sit on top of the model: a dot half-buried in the surface
        // it marks (or hidden by a wall thinner than the dot) is useless.
        depthTest: false,
        depthWrite: false,
      }));
      s.renderOrder = 999;
      s.position.set(p[0], p[1], p[2]);
      group.add(s);
      measureDotsRef.current.push(s);
    };
    const segment = (a: [number, number, number], b: [number, number, number], color: number) => {
      const geom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...a), new THREE.Vector3(...b),
      ]);
      const line = new THREE.Line(geom, new THREE.LineBasicMaterial({ color, depthTest: false }));
      (line as any).userData.ownGeo = true;
      line.renderOrder = 998;
      group.add(line);
    };

    if (measure) {
      dot(measure.a, MEASURE_COLOR);
      if (measure.b) { dot(measure.b, MEASURE_COLOR); segment(measure.a, measure.b, MEASURE_COLOR); }
    }
    if (thick) {
      dot(thick.a, THICK_COLOR);
      dot(thick.b, THICK_COLOR);
      segment(thick.a, thick.b, THICK_COLOR);
    }
    group.visible = true;
  }, [measure, thick, versionId]);

  /**
   * Outline of the cut plane, so the section reads as a PLANE and not as a hole.
   *
   * A clip plane is a shader effect: it removes material and leaves nothing behind,
   * which is why a cut model used to look like a shell with a bite taken out of it
   * and why clicking "on the cut" was guesswork. The outline is the plane ∩ mesh, and
   * it is what tells the user where the plane actually is — and, with the pick
   * constrained to the same plane (see `refinePick`), where a click will land.
   *
   * Rebuilt only when the plane moves, in the annotation group: sliding the plane
   * must not rebuild the SCENE (every rebuild costs a WebGL context).
   */
  useEffect(() => {
    const group: any = sectionGroupRef.current;
    const geometry = meshRef.current?.geometry as THREE.BufferGeometry | undefined;
    if (!group) return;
    // `spec` is set at the END of the async scene build, so it is the signal that the
    // geometry belongs to the version now on screen — depending on `versionId` alone
    // would draw the outline of the PREVIOUS part for one frame after a switch.
    while (group.children.length) {
      const stale: any = group.children.pop();
      stale.geometry?.dispose?.();
      stale.material?.dispose?.();
    }
    if (!section || !geometry?.boundingBox) return;
    // U20: the plane comes from the same resolver the clip and the pickers use, so
    // "what is drawn" and "what is removed" cannot disagree — an axis slider and a
    // two-angle oblique cut are one code path.
    const plane = clipPlaneOf(clipRef.current, geometry.boundingBox);
    if (!plane) return;
    // The cap: a clip plane removes material and leaves an open shell, so the cut is
    // filled with the actual cross-section — holes subtracted, not filled in. It is
    // NOT clipped itself (no clippingPlanes): it IS the boundary, and putting it on
    // the same plane as the clip would erase it.
    const cap = capTrianglesOnPlane(geometry, plane);
    if (cap.length > 0) {
      const capGeometry = new THREE.BufferGeometry();
      capGeometry.setAttribute('position', new THREE.Float32BufferAttribute(cap, 3));
      // The cap is coplanar with the clip plane BY CONSTRUCTION, so wherever the part
      // has a flat face flush with the cut the two surfaces z-fight — that is the
      // striping the user reported, not missing geometry. polygonOffset pushes the cap
      // a hair towards the camera in DEPTH only (no visual scale change).
      const capMesh = new THREE.Mesh(capGeometry, new THREE.MeshBasicMaterial({
        color: CAP_COLOR,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        depthWrite: true,
      }));
      capMesh.renderOrder = 996;
      group.add(capMesh);
    }
    const flat = sectionSegmentsOnPlane(geometry, plane);
    if (flat.length === 0) return;
    const outline = new THREE.BufferGeometry();
    outline.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
    const line = new THREE.LineSegments(outline, new THREE.LineBasicMaterial({ color: SECTION_COLOR }));
    line.renderOrder = 997;
    group.add(line);
  }, [section, sectionMode, sectionPos, sectionAxis, sectionViewNormal, sectionKeepNegative, versionId, spec]);

  // U11: projection is React state, the camera swap is a scene command. The
  // scene is NOT rebuilt (that would cost a WebGL context).
  useEffect(() => {
    viewToolsRef.current?.setProjection(projection);
  }, [projection, spec]);

  // Section toggle / slider / plane angles: update the live material, never
  // rebuild the scene.
  useEffect(() => {
    const mesh = meshRef.current as THREE.Mesh | null;
    if (mesh?.material) applyClip(mesh, clipRef.current, tintRef.current, edgeKeptRef.current);
    const mount = mountRef.current;
    if (mount) {
      // The material's clippingPlanes can be replaced when the scene rebuilds;
      // this answers from the CLIP STATE, which is what "is the plane frozen?"
      // actually means. Test hook only; never read by product code.
      const clipPlaneNow = () => {
        const current = meshRef.current as THREE.Mesh | null;
        const plane = clipPlaneOf(clipRef.current, current?.geometry.boundingBox ?? null);
        if (!plane) return null;
        const clipped = clippingPlane(plane, clipRef.current.keepNegative);
        return new THREE.Plane(new THREE.Vector3(...clipped.normal), clipped.constant);
      };
      (mount as unknown as { __clipPlane?: () => THREE.Plane | null }).__clipPlane = clipPlaneNow;
      if (typeof window !== 'undefined') (window as unknown as { __cadClipPlane?: () => THREE.Plane | null }).__cadClipPlane = clipPlaneNow;
    }
  }, [section, sectionMode, sectionPos, sectionAxis, sectionViewNormal, sectionKeepNegative, versionId]);

  const clearMeasure = () => { setMeasure(null); };
  const measureNote = measure?.b
    ? tr('ui.auto.measure', { a: measure.a.join(','), b: measure.b.join(','), dist: measure.dist ?? 0, version: versionId ?? '' })
    : '';

  const captureCanvas = (): HTMLCanvasElement | null => {
    const mount = mountRef.current;
    const renderer = (mount as unknown as { __renderer?: THREE.WebGLRenderer })?.__renderer;
    if (!mount || !renderer) return null;
    const src = renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const g = out.getContext('2d');
    if (!g) return null;
    g.drawImage(src, 0, 0);
    // bake committed annotation boxes (CSS px → backing px)
    const sx = out.width / mount.clientWidth;
    const sy = out.height / mount.clientHeight;
    g.lineWidth = 4;
    for (const r of annotations) {
      // `r.color` is a token (`T.danger` …): a canvas cannot resolve a custom
      // property, so it is resolved once, here, for the exported image.
      g.strokeStyle = resolveCssColor(r.color);
      g.strokeRect(Math.min(r.x0, r.x1) * sx, Math.min(r.y0, r.y1) * sy,
        Math.abs(r.x1 - r.x0) * sx, Math.abs(r.y1 - r.y0) * sy);
    }
    // bake the measurement dimension lines + labels (CSS px → backing px)
    const segs: { a: [number, number, number]; b: [number, number, number]; color: string; label: string }[] = [];
    if (measure?.b) {
      segs.push({ a: measure.a, b: measure.b, color: T.measure, label: `${(measure.dist ?? 0).toFixed(2)}mm` });
    }
    if (thick) {
      segs.push({ a: thick.a, b: thick.b, color: T.thick, label: tr('ui.auto.thickness', { value: thick.dist.toFixed(2) }) });
    }
    for (const seg of segs) {
      const pa = projectToScreen(seg.a);
      const pb = projectToScreen(seg.b);
      if (!pa || !pb) continue;
      const ax = pa[0] * sx, ay = pa[1] * sy, bx = pb[0] * sx, by = pb[1] * sy;
      seg.color = resolveCssColor(seg.color);
      g.strokeStyle = seg.color;
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      for (const [cx2, cy2] of [[ax, ay], [bx, by]] as [number, number][]) {
        g.fillStyle = seg.color;
        g.beginPath(); g.arc(cx2, cy2, (DOT_PX / 2) * sy, 0, Math.PI * 2); g.fill();
      }
      g.font = `bold ${Math.max(16, Math.round(14 * sy))}px monospace`;
      const tw = g.measureText(seg.label).width;
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      g.fillStyle = seg.color;
      g.fillRect(mx - tw / 2 - 6, my - 14, tw + 12, 24);
      g.fillStyle = SCENE_COLOR.labelInk;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(seg.label, mx, my - 2);
    }
    return out;
  };

  /** The part viewport's WebGL canvas (for the current image aspect). */
  const viewportCanvas = (): HTMLCanvasElement | null => {
    const mount = mountRef.current as unknown as { __renderer?: THREE.WebGLRenderer } | null;
    return mount?.__renderer?.domElement ?? null;
  };
  const partViewPose = (): ViewPose | undefined => {
    const scene = versionSceneRef.current;
    const canvas = viewportCanvas();
    if (!scene?.controls || !canvas) return undefined;
    try { return captureViewPose({ camera: scene.camera, controls: scene.controls }, canvas); } catch { return undefined; }
  };
  const partSectionPlane = (): SectionPlaneFacts | undefined => {
    if (!section) return undefined;
    const box = (meshRef.current?.geometry as THREE.BufferGeometry | undefined)?.boundingBox;
    if (!box) return undefined;
    const clipState: ClipState = {
      on: true, mode: sectionMode, pos: sectionPos, axis: sectionAxis,
      normal: sectionViewNormal, keepNegative: sectionKeepNegative,
    };
    const plane = clipPlaneOf(clipState, box);
    if (!plane) return undefined;
    return normalizedSectionPlane(plane.normal, plane.pointMm, sectionKeepNegative ? 'negative' : 'positive');
  };

  /**
   * The prompt text that rides beside the image. Kept to two short lines: what
   * was captured (so the agent can place it in its own history) and the facts
   * the panel already knows and the picture may not show unambiguously. The
   * image carries the geometry; the text carries the identity.
   */
  const shotPrompt = (label: string, frame?: ShotFrame, state?: ShotStateFacts): string => {
    // A replay is a RUN, not a version: cite the run and the frame, and never
    // let the part viewport's facts describe it. `spec` used to survive the
    // switch (the scene builder returns before clearing it when there is no
    // mesh), so a mechanism replay could print the last part's bounding box.
    if (run) {
      return runShotCaption({
        id: run.id,
        title: runTitle(run),
        sourceVersionIds: run.sourceVersionIds,
        staleVersionIds: run.staleVersionIds,
      }, label, frame, state);
    }
    // A file's caption must not read like a version's: the image is the ONLY
    // handle the conversation has on it (there is no versionId to cite), so the
    // path and the "not evidence" status travel with the picture.
    const asFile = !version && kind === 'unregistered' && fileSubject ? fileSubject : null;
    if (asFile) {
      const head = [tr('ui.auto.unregistered', { file: asFile }), tr('ui.auto.notVersion'), label];
      const facts: string[] = [];
      if (fileMeta) {
        facts.push(tr('ui.auto.format', { format: fileMeta.format || asFile.split('.').pop() || '' }));
        facts.push(tr(fileMeta.unitsMm ? 'ui.auto.unitsFromFile' : 'ui.auto.unitsUnknown'));
        facts.push(fileMeta.solid ? tr('ui.auto.solid') : tr('ui.auto.shells', { count: fileMeta.shells }));
      }
      if (state?.view) facts.push(tr('ui.caption.view', { pose: compactViewPose(state.view) }));
      if (state?.section) facts.push(tr('ui.caption.sectionPlane', { plane: compactSectionPlane(state.section) }));
      if (annotations.length) facts.push(tr('ui.auto.annotations', { count: annotations.length }));
      return tr('ui.auto.shot', { head: head.join(' · ') }) + (facts.length ? `\n${facts.join(' · ')}` : '');
    }
    // An old revision, the heatmap and the comparison inset all change what the
    // pixels mean and none of them is readable from the image: the revision
    // banner, the heat legend and the inset key are DOM, and the canvas capture
    // keeps only the WebGL layer. They ride in the caption.
    const stale = Boolean(version && latestVersionId && version.id !== latestVersionId);
    // The picture is the WebGL canvas: state the inset only when it was actually
    // drawn (a ghost whose STL failed to load leaves the DOM frame empty).
    const insetShown = Boolean((compareOn ?? stale) && insetRef.current);
    return partShotCaption({
      partName: currentPart?.name,
      versionId: version?.id,
      latestVersionId,
      label,
      bboxMm: spec?.size,
      view: state?.view ?? (!machineStageActive ? partViewPose() : undefined),
      section: state?.section ?? (!machineStageActive ? partSectionPlane() : undefined),
      hiddenParts: state?.hiddenParts,
      isolated: state?.isolated,
      explodePct: state?.explodePct,
      measureMm: measure?.b ? { dist: measure.dist ?? 0, a: measure.a, b: measure.b } : undefined,
      measurementLines: measurements.length ? measurements.map((entry) => measurementSummary(entry)) : undefined,
      thicknessMm: thick ? thick.dist : undefined,
      annotations: state?.annotations ?? annotations.length,
      heatLegend: heat?.legend,
      compare: insetShown && version && ghostVersionId
        ? {
          blue: { role: stale ? tr('ui.legend.history') : tr('ui.legend.current'), id: version.id },
          orange: { role: stale ? tr('ui.legend.current') : tr('ui.legend.history'), id: ghostVersionId },
        }
        : undefined,
    });
  };

  /** Stable download/attachment name for a capture of the current subject. */
  const shotFileName = (): string => {
    // A saved image must carry the part/run it shows, not just `cad-v031`:
    // `碳原子 C_v031_截图_15_07_08.png` survives being opened later, out of
    // context. The run title already names its parts, so it stands in for them.
    const shotStem = (
      version ? `${currentPart?.name ?? 'part'}_${version.id}`
        : run ? `${run.id}_${run.title}`
          : (fileSubject || recordId || 'view')
    ).slice(0, 70);
    return downloadName([shotStem, 'shot', captureStamp()], 'png', 'cad-shot');
  };

  const pushToTray = async (
    canvas: HTMLCanvasElement,
    label: string,
    auto: string,
    noteOverride?: string,
    opts: { autoSend?: boolean; userText?: string } = {},
  ) => {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) { setError(tr('ui.shot.encodeFailed')); return; }
    // thumbnail for the tray
    const thumb = document.createElement('canvas');
    thumb.width = 96; thumb.height = Math.max(1, Math.round(canvas.height * 96 / canvas.width));
    thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const shotName = shotFileName();
    setTray((t) => [...t, {
      id,
      thumb: thumb.toDataURL('image/png'),
      // A capture taken from a history version says so: the image will be read
      // later, out of context, and "which revision is this?" must survive the trip.
      label: `${fileSubject && !version ? fileSubject : (recordId ?? '—')}`
        + `${version && latestVersionId && version.id !== latestVersionId ? tr('ui.auto.old') : ''}`
        + ` · ${label}${!run && annotations.length ? ` · ${tr('ui.auto.annotCount', { count: annotations.length })}` : ''}`,
      status: tr('ui.shot.status.sending'),
      time,
      note: noteOverride ?? '',
      // The read-only caption rides with every re-send. It is the only part
      // that names the run/frame, so losing it on ↻发 would downgrade the
      // message back to "a picture of some replay".
      auto,
    }]);
    // stash the blob for the copy action
    blobById.set(id, { blob, name: shotName });
    setError(null);
    // The tray lives at the bottom of the scrollable details area: without this
    // the capture looked like a no-op. Scroll THAT box only — `scrollIntoView`
    // would also scroll an ancestor (the dock body in the real GUI) and drag the
    // whole panel, viewport included, out from under the pointer.
    // Preferred: send it. `conversation.sendSession` both shows the image in the
    // conversation and submits it, so one click replaces "capture → switch to
    // the composer → press Send". Queue mode never interrupts a running turn.
    // Then the composer, then the clipboard, then the tray.
    // autoSend=false (the 📸 dialog's「只存托盘」) stops right here: the shot is
    // parked with its status clearly「待发送」, nothing reaches the model.
    if (opts.autoSend === false) {
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.parked'), note: noteOverride ?? x.note } : x));
      setHint(tr('ui.shot.parkedHint'));
      return;
    }
    const fileName = shotName;
    const sent = await sendImageToSession(blob, fileName, opts.userText ?? shotPrompt(label));
    if (sent.how === 'sent') {
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.sent') } : x));
      setHint(tr('ui.shot.sentHint'));
      return;
    }
    if (sent.how === 'composer') {
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.parked') } : x));
      setHint(tr('ui.shot.inserted', { reason: sent.reason ?? tr('ui.shot.reasonSend') }));
      return;
    }

    let copied = false;
    try {
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        copied = true;
      }
    } catch { copied = false; }

    if (copied) {
      setHint(tr('ui.shot.copiedHint', { count: tray.length + 1 }));
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.copied') } : x));
    } else {
      // Last resort: the tray is the one place guaranteed visible, so open it.
      setDetailsPane('tray');
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.manual') } : x));
      setHint(tr('ui.shot.manualHint', { reason: sent.reason ? tr('ui.shot.reasonFailed', { reason: sent.reason }) : tr('ui.shot.reasonBoth'), count: tray.length + 1 }));
    }
  };

  const blobById = new Map<string, { blob: Blob; name: string }>();

  const copyImage = async (id: string) => {
    const item = blobById.get(id);
    if (!item) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': item.blob })]);
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.imageCopied') } : x));
      setHint(tr('ui.shot.imageCopiedHint'));
    } catch {
      const url = URL.createObjectURL(item.blob);
      const a = document.createElement('a');
      a.href = url; a.download = item.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setTray((t) => t.map((x) => x.id === id ? { ...x, status: tr('ui.shot.status.downloaded') } : x));
      setHint(tr('ui.shot.imageDownloadedHint'));
    }
  };

  const copyNote = async (id: string) => {
    const note = tray.find((x) => x.id === id)?.note?.trim();
    if (!note) { setHint(tr('ui.shot.noteEmpty')); return; }
    try {
      await navigator.clipboard.writeText(note);
      setHint(tr('ui.shot.noteCopied'));
    } catch {
      setHint(tr('ui.shot.clipUnavailable'));
    }
  };

  /** Send one already-captured screenshot again (after a failure, or on purpose). */
  const resendImage = async (id: string) => {
    const item = blobById.get(id);
    const row = tray.find((x) => x.id === id);
    if (!item) { setHint(tr('ui.shot.originalGone')); return; }
    const note = row?.note?.trim();
    // The auto caption is the identity; only fall back to the tray label for a
    // row that somehow predates it (the tray is in-memory, so this is a guard).
    const auto = row?.auto || tr('ui.auto.shot', { head: row?.label ?? tr('ui.auto.view') });
    const text = [auto, note].filter(Boolean).join('\n');
    const r = await sendImageToSession(item.blob, item.name, text);
    setTray((t) => t.map((x) => x.id === id ? {
      ...x,
      status: r.how === 'sent' ? tr('ui.shot.status.sent') : r.how === 'composer' ? tr('ui.shot.status.parked') : tr('ui.send.failed'),
    } : x));
    setHint(r.how === 'sent' ? tr('ui.shot.resendSent')
      : r.how === 'composer' ? tr('ui.shot.resendInserted', { reason: r.reason ?? tr('ui.shot.reasonSend') })
        : tr('ui.shot.resendFailed', { reason: r.reason ?? 'unknown' }));
  };

  /**
   * Read every fact a capture carries ONCE, at capture time.
   *
   * The composer insert and the fallback dialog must describe the same instant:
   * re-reading the camera when the dialog opens could describe a view the image
   * does not show. Only the part viewport's own capture (no child-supplied
   * state, no run or machine stage) may cite `version` as the subject of a
   * copy-view call: a machine preview opened from a part page still has that
   * part selected, and pairing its pose with the part's versionId would render
   * the wrong subject.
   */
  const buildShotDraft = (
    canvas: HTMLCanvasElement,
    label: string,
    noteOverride?: string,
    frame?: ShotFrame,
    extra?: ShotStateFacts,
  ): ShotDraftData => {
    const isPartViewport = extra === undefined && !run && !machineStageActive
      && Boolean(version || kind === 'unregistered');
    const view = extra?.view ?? (isPartViewport ? partViewPose() : undefined);
    const sectionFacts = extra?.section ?? (isPartViewport ? partSectionPlane() : undefined);
    const state: ShotStateFacts = {
      ...extra,
      ...(view ? { view } : {}),
      ...(sectionFacts ? { section: sectionFacts } : {}),
    };
    let copyCall: string | undefined;
    if (view) {
      if (isPartViewport && version) {
        copyCall = renderViewCall(version.id, view, sectionFacts);
      } else if (extra?.copySubject?.kind === 'assembly') {
        copyCall = renderAssemblyCall(view, {
          runId: extra.copySubject.runId,
          manifestPath: extra.copySubject.manifestPath,
          hiddenParts: extra.hiddenPartIds ?? extra.hiddenParts,
          isolated: extra.isolatedId ?? extra.isolated,
          explodePct: extra.explodePct,
          section: extra.section ?? sectionFacts,
        });
      }
    }
    const auto = shotPrompt(label, frame, state);
    // Capture-time staleness: a screenshot of an old revision that later gets
    // sent as "this is the part" is exactly the confusion the banner exists
    // for — carry the fact into the draft so the warning can follow the image.
    const stale = kind === 'part' && version && latestVersionId && versionId !== latestVersionId
      ? { version: version.id, latest: latestVersionId }
      : undefined;
    return {
      canvas, label, auto, text: noteOverride ?? '', noteOverride, stale,
      ...(view ? { view } : {}),
      ...(sectionFacts ? { section: sectionFacts } : {}),
      ...(copyCall ? { copyCall } : {}),
    };
  };

  /**
   * The 📸 button: put the shot straight into the session composer (image +
   * editable auto caption), so Enter/发送 is the send gesture. If the composer
   * refuses or is unavailable, open the confirmation dialog for the same
   * capture — never silently auto-send and never drop the shot.
   */
  const handleShot = async (
    canvas: HTMLCanvasElement,
    label: string,
    noteOverride?: string,
    frame?: ShotFrame,
    extra?: ShotStateFacts,
  ) => {
    const draft = buildShotDraft(canvas, label, noteOverride, frame, extra);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) { setError(tr('ui.shot.encodeFailed')); return; }
    // The caption (and the measure note when there is one) rides as ordinary
    // editable draft text: it is the only handle a later reader has on the
    // pixels (view pose, section, measurements are not readable from the image).
    const text = [draft.auto, draft.noteOverride ?? ''].filter(Boolean).join('\n');
    const r = await insertImageIntoComposer(blob, shotFileName(), text, props?.inputActions);
    if (r.how === 'inserted') {
      setError(null);
      setHint(tr('ui.shot.insertedToComposer'));
      return;
    }
    // Composer unavailable / frozen / no live session: keep the old dialog as
    // the lossless fallback (preview, send, tray, copy-view call).
    setShotDraft({ ...draft, url: canvas.toDataURL('image/png') });
    setHint(tr('ui.shot.insertFailedDialog', { reason: r.reason ?? tr('ui.send.inputUnavailable') }));
  };

  const onScreenshot = async () => {
    const canvas = captureCanvas();
    if (!canvas) { setError(tr('ui.shot.viewportError')); return; }
    await handleShot(canvas, measure?.b ? tr('ui.shot.measureLabel', { value: (measure.dist ?? 0).toFixed(2) }) : tr('ui.shot.shotLabel'), measureNote || undefined);
  };
  const onSaveShot = () => {
    const canvas = captureCanvas();
    if (!canvas) { setError(tr('ui.shot.viewportError')); return; }
    downloadCanvasPng(canvas, version
      ? [currentPart?.name, version.id]
      : [fileSubject || recordId || 'view'], 'shot');
  };

  /** 发送 = 自动说明（只读，机器生成的事实）+ 用户写的话，合成一条消息。 */
  const sendShotDraft = async () => {
    const d = shotDraft;
    if (!d) return;
    if (d.stale && !window.confirm(
      tr('ui.shot.staleConfirm', { version: d.stale.version, latest: d.stale.latest }))) return;
    setShotDraft(null);
    const note = d.text.trim();
    const text = [d.auto, note].filter(Boolean).join('\n');
    // Keep the user's words separate from the machine caption: ↻发 rebuilds
    // the same message instead of stacking a second "CAD 视口截图 — …" line.
    await pushToTray(d.canvas, d.label, d.auto, note, { userText: text });
  };

  /** Copy a ready-to-paste cad_see call that re-renders this exact view. */
  const copyViewCall = async () => {
    const call = shotDraft?.copyCall;
    if (!call) {
      setHint(tr('ui.shot.copyViewUnavailable'));
      return;
    }
    try {
      await navigator.clipboard.writeText(call);
      setHint(tr('ui.shot.copyViewDone'));
    } catch {
      setHint(tr('ui.shot.clipUnavailable'));
    }
  };

  /** 只存托盘: park it, send later (or never) from the list. */
  const parkShotDraft = async () => {
    const d = shotDraft;
    if (!d) return;
    setShotDraft(null);
    await pushToTray(d.canvas, d.label, d.auto, d.text.trim(), { autoSend: false });
  };

  /**
   * Discard the rubber-band element, if one is still on the overlay. A pointer
   * gesture can end without `pointerup` (pointercancel, lost capture, window
   * blur): the raw element appended on pointerdown is NOT in `annotations`, so
   * neither 清除标注 nor 复原 could ever remove it. Cancel it explicitly.
   */
  const cancelAnnotDrag = () => {
    const rect = rectRef.current;
    if (!rect) return;
    rectRef.current = null;
    rect.el.parentNode?.removeChild(rect.el);
  };
  // Leaving annotation mode / unmounting discards a half-drawn box, and a
  // window blur mid-drag must not leave its element behind.
  useEffect(() => {
    if (!annotateMode) return;
    const onBlur = () => cancelAnnotDrag();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      cancelAnnotDrag();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotateMode]);

  const overlayPointer = (kind: 'down' | 'move' | 'up' | 'cancel') => (e: React.PointerEvent) => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    // The rubber-band box is 标注's gesture and nobody else's. This used to fall
    // through for 测量/壁厚, so merely dragging to orbit in those modes painted a
    // box and committed it as an annotation.
    if (!annotateMode) return;
    if (kind === 'down') {
      // Only the primary button starts a box. A right/middle press used to add a
      // second rubber band and orphan the first one (no pointerup for it).
      if (e.button !== 0) return;
      cancelAnnotDrag();
      const bounds = overlay.getBoundingClientRect();
      const el = document.createElement('div');
      el.style.position = 'absolute';
      el.style.border = `2px solid ${ANN_PALETTE[0]}`;
      el.style.background = SCENE_COLOR.annFill;
      el.style.pointerEvents = 'none';
      overlay.appendChild(el);
      rectRef.current = {
        x0: e.clientX - bounds.left, y0: e.clientY - bounds.top,
        x1: e.clientX - bounds.left, y1: e.clientY - bounds.top,
        el, pointerId: e.pointerId,
      };
      try { overlay.setPointerCapture(e.pointerId); } catch { /* synthetic events have no active pointer */ }
      return;
    }
    const rect = rectRef.current;
    if (!rect || rect.pointerId !== e.pointerId) return;
    const bounds = overlay.getBoundingClientRect();
    if (kind === 'move') {
      rect.x1 = e.clientX - bounds.left; rect.y1 = e.clientY - bounds.top;
      rect.el.style.left = `${Math.min(rect.x0, rect.x1)}px`;
      rect.el.style.top = `${Math.min(rect.y0, rect.y1)}px`;
      rect.el.style.width = `${Math.abs(rect.x1 - rect.x0)}px`;
      rect.el.style.height = `${Math.abs(rect.y1 - rect.y0)}px`;
      return;
    }
    // pointercancel / lost capture: the drag did not finish; drop the preview
    // instead of committing a box (or leaving it painted forever).
    if (kind === 'cancel') {
      cancelAnnotDrag();
      return;
    }
    // up: commit the box — it stays visible on the viewport until cleared
    const w = Math.abs(rect.x1 - rect.x0);
    const h = Math.abs(rect.y1 - rect.y0);
    cancelAnnotDrag();
    if (w < 6 || h < 6) return; // treat tiny drags as accidental
    // Overlap rejection: boxes must not cover each other.
    const nx0 = Math.min(rect.x0, rect.x1), ny0 = Math.min(rect.y0, rect.y1);
    const nx1 = Math.max(rect.x0, rect.x1), ny1 = Math.max(rect.y0, rect.y1);
    const overlaps = annotations.some((a) =>
      nx0 < a.x1 && nx1 > a.x0 && ny0 < a.y1 && ny1 > a.y0);
    if (overlaps) {
      setHint(tr('ui.annot.overlap'));
      return;
    }
    const color = ANN_COLORS[annotations.length % ANN_COLORS.length]!;
    setAnnotations((a) => [...a, {
      x0: nx0, y0: ny0, x1: nx1, y1: ny1,
      // The pointer-up corner: the per-box delete control is placed at the
      // inside corner nearest to it, so it appears where the hand ended.
      release: { x: rect.x1, y: rect.y1 },
      color,
    }]);
  };

  const loadRerunPlans = async () => {
    try {
      const res = await fetch(withProject('/api/cad/check/rerun'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) return;
      const body = await res.json() as { plans?: typeof rerunPlans };
      setRerunPlans(body.plans ?? []);
    } catch { /* the row simply does not appear */ }
  };

  // U14: ask the host what can be re-run whenever the reader moves to another part
  // or version. Cheap (a classification, no run) and it keeps the row honest.
  useEffect(() => {
    if (!versionId) { setRerunPlans(null); return; }
    void loadRerunPlans();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId, versionId]);

  const rerunCheck = async (kind: string) => {
    if (rerunBusy) return;
    setRerunBusy(true);
    setError(null);
    try {
      const res = await fetch(withProject('/api/cad/check/rerun'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        // The host refused: show its words, not a generic failure.
        setHint(tr('ui.rerun.refused', { kind, needs: (body.needs ?? []).join(', ') }));
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body)}`);
      setHint(tr('ui.rerun.done', { kind, run: String(body.runId ?? '—') }));
      await refresh();
    } catch (e: any) {
      setError(tr('ui.fluid.failed', { error: String(e?.message ?? e) }));
    } finally {
      setRerunBusy(false);
    }
  };

  const runFluid = async (engine: 'mpm' | 'lbm' = 'mpm') => {
    if (!versionId || fluidBusy) return;
    setFluidBusy(true);
    setError(null);
    try {
      const started = await fetch(withProject('/api/cad/fluid/job'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ versionId, engine }),
      });
      if (!started.ok) throw new Error(`HTTP ${started.status}: ${await started.text()}`);
      const { id } = await started.json() as { id: string };
      setFluidJob({ id, done: 0, total: 0, status: 'running' });
      // Poll until it leaves `running`. 500 ms: a percentage that updates twice a
      // second reads as alive without hammering the host.
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const poll = await fetch(withProject(`/api/cad/fluid/job?id=${encodeURIComponent(id)}`));
        if (!poll.ok) throw new Error(`HTTP ${poll.status}`);
        const record = await poll.json() as { status: string; done: number; total: number; error?: string };
        setFluidJob({ id, done: record.done, total: record.total, status: record.status });
        if (record.status === 'running') continue;
        if (record.status === 'failed') throw new Error(record.error ?? 'fluid run failed');
        if (record.status === 'cancelled') { setHint(tr('ui.fluid.cancelled')); break; }
        await refresh();
        break;
      }
    } catch (e: any) {
      setError(tr('ui.fluid.failed', { error: String(e?.message ?? e) }));
    } finally {
      setFluidBusy(false);
      setFluidJob(null);
    }
  };

  /** Cancel kills the solver process on the host; the poll then sees `cancelled`. */
  const cancelFluid = async () => {
    const job = fluidJob;
    if (!job) return;
    try {
      await fetch(withProject('/api/cad/fluid/job/cancel'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: job.id }),
      });
    } catch { /* the poll's status is the authority, not this request */ }
  };

  /**
   * A contract check has no geometry, so the viewport IS the document — and it used
   * to be a centred splash: a title, three counts, and an apology ("no geometry —
   * it only reads interfaces"). The counts said how many, never WHAT; the most
   * actionable fact (13 pairs touch without being declared) was the smallest
   * number on the card; and the manifest's own holes (no tolerances, no BOM) were
   * invisible, so "25 通过" read as a complete contract when it was neither.
   *
   * Option B (user, 2026-10-27): show the CONTRACT, not a summary of it.
   *   fixed header  identity + verdict
   *   scrolling body: 清单本身的缺口 → 一句话结论 → 契约表(全部) → 未声明(全部) → 边界
   */
  /** MOT-01 operator accessibility rows (pass / blocked / skipped). */
  const operatorAccessSection = (rep: any): React.ReactNode => {
    const items = (rep?.operatorAccess ?? []) as { id?: string; part?: string; verdict?: string; detail?: string }[];
    if (items.length === 0) return null;
    const count = (v: string) => items.filter((it) => it.verdict === v).length;
    const label = (v?: string) => v === 'pass' ? t('ui.contract.operatorAccess.pass')
      : v === 'fail' ? t('ui.contract.operatorAccess.fail') : t('ui.contract.operatorAccess.skipped');
    return React.createElement('div', {
      'data-operator-access': '1',
      style: { display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 },
    },
    React.createElement('div', { style: { fontSize: 11, fontWeight: 600, color: T.ink } },
      t('ui.contract.operatorAccess.title', {
        total: items.length, pass: count('pass'), fail: count('fail'), skipped: count('skipped'),
      })),
    ...items.map((it, i) => React.createElement('div', {
      key: `oa-${i}`,
      'data-operator-access-row': it.id ?? String(i),
      style: {
        fontSize: 10, lineHeight: 1.5,
        color: it.verdict === 'fail' ? T.danger : it.verdict === 'skipped' ? T.warn : T.soft,
      },
    }, `${it.id ?? '?'} · ${it.part ?? '?'} · ${label(it.verdict)} — ${it.detail ?? ''}`)));
  };

  const reportOnlyCard = (r: RunProduct) => {
    const rep: any = runReport;
    const rows = (rep?.results ?? []) as {
      interfaceId?: string; a?: string; b?: string; type?: string; check?: string;
      expected?: { quantity?: string; nominal?: number; min?: number; max?: number };
      measured?: number; verdict?: string; detail?: string;
    }[];
    const s = rep?.summary ?? {};
    const hard = s.hardViolations ?? 0;
    const skipped = s.skipped ?? 0;
    const intent = s.intentFlags ?? 0;
    const opAccess = (rep?.operatorAccess ?? []) as { verdict?: string }[];
    const opFail = opAccess.some((it) => it.verdict === 'fail');
    const opSkipped = opAccess.some((it) => it.verdict === 'skipped');
    const undeclared = (rep?.undeclared ?? []) as
      { partA: string; partB: string; minDistance: number; intersectionVolume: number }[];
    const verdict = !rep ? { label: t('ui.contract.reading'), color: T.muted }
      : hard > 0 || opFail ? { label: t('ui.contract.conflict'), color: T.danger }
        : rows.length === 0 || skipped + intent > 0 || opSkipped ? { label: t('ui.contract.undecidable'), color: T.warn }
          : { label: t('ui.contract.holds'), color: T.ok };
    const opLabel: Record<string, string> = {
      coaxial: t('ui.contract.op.coaxial'), distance: t('ui.contract.op.distance'), 'diameter-match': t('ui.contract.op.diameter'),
      'motion-clearance': t('ui.contract.op.motion'), 'spring-preload': t('ui.contract.op.preload'), 'spring-behaviour': t('ui.contract.op.spring'), 'snap-fit': t('ui.contract.op.snap'),
    };
    const opCounts = rows.reduce<Record<string, number>>((acc, x) => {
      const k = x.check ?? '?';
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {});
    const ops = Object.entries(opCounts).map(([k, n]) => `${n} ${opLabel[k] ?? k}`).join(' · ');
    const noReq = rows.filter((x) => !x.expected && x.verdict !== 'skipped').length;
    const partName = (id: string) => machine?.nodes.find((n) => n.id === id)?.part ?? id;
    const partCount = new Set(r.sourceVersionIds.map((v) => partOfVersion.get(v)).filter(Boolean)).size;
    const scopeText = `${rep?.manifestName ?? ''} ${rep?.manifestPath ?? ''}`;
    const subassembly = /子装配|subassembly|assembly_ring|ring/i.test(scopeText);
    const manifestBase = String(rep?.manifestPath ?? '').split('/').pop() || '';
    // The manifest's own completeness. Read from the CURRENT manifest (`machine`)
    // and labelled as such: the report may be about an older revision.
    const ifaces = machine?.contract.interfaces ?? 0;
    const withTol = machine?.contract.withTolerance ?? 0;
    const nodes = machine?.nodes.length ?? 0;
    const bomFilled = (machine?.nodes ?? []).filter((n) => n.qty !== undefined && n.material).length;
    const thin: string[] = [];
    if (ifaces > 0 && withTol < ifaces) thin.push(t('ui.contract.thinIfaces', { ifaces, withTol }));
    if (nodes > 0 && bomFilled < nodes) thin.push(t('ui.contract.thinNodes', { nodes, bomFilled }));
    const cell = (text: React.ReactNode, opts: { strong?: boolean; color?: string } = {}) =>
      React.createElement('td', {
        style: { padding: '2px 5px', borderBottom: `1px solid ${T.divider}`, fontSize: 10,
                 fontWeight: opts.strong ? 600 : 400, color: opts.color ?? T.ink, whiteSpace: 'nowrap' },
      }, text);
    const row = (text: React.ReactNode, style?: React.CSSProperties) =>
      React.createElement('div', { style: { fontSize: 11, lineHeight: 1.5, color: T.ink, ...style } }, text);
    return React.createElement(
      'div',
      { 'data-contract-card': '1', style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', textAlign: 'left', background: T.plate } },
      // ── fixed header: who + verdict ────────────────────────────────────────
      React.createElement('div', { style: { padding: '10px 12px 6px', borderBottom: `1px solid ${T.edge}` } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          React.createElement('span', { style: { fontSize: 13, fontWeight: 600, flex: '1 1 auto' } }, t('ui.contract.title')),
          React.createElement('span', { style: {
            flex: 'none', fontSize: 10, fontWeight: 600, color: verdict.color,
            border: `1px solid ${verdict.color}`, borderRadius: 9, padding: '1px 7px',
          } }, verdict.label),
        ),
        row(`${rep?.manifestName ?? runTitle(r)}${rep?.manifestHash ? ` @${rep.manifestHash}` : ''}`,
          { color: T.soft, marginTop: 1 }),
        row(t('ui.contract.scope', { scope: subassembly ? t('ui.contract.scopeSub') : t('ui.contract.scopeWhole'), base: manifestBase ? ` · ${manifestBase}` : '' }),
          { color: subassembly ? T.warn : T.muted, fontSize: 10, fontWeight: subassembly ? 600 : 400 }),
        row(t('ui.contract.meta', { time: fmtTime(r.timestamp), parts: partCount, versions: r.sourceVersionIds.length, threshold: rep?.adjacencyThresholdMm ?? 0.75 }),
          { color: T.muted, fontSize: 10 }),
      ),
      // ── scrolling body: the document ───────────────────────────────────────
      React.createElement('div', { style: { flex: '1 1 auto', overflowY: 'auto', padding: '8px 12px 10px', display: 'flex', flexDirection: 'column', gap: 4 } },
        ...(subassembly ? [row(t('ui.contract.subNote'),
          { color: T.warn, fontSize: 10, fontWeight: 600 })] : []),
        ...(thin.length ? [React.createElement('div', {
          key: 'thin', 'data-contract-thin': '1',
          style: { fontSize: 11, lineHeight: 1.5, color: T.warn, fontWeight: 600 },
        }, t('ui.contract.thin', { items: thin.join(' · ') }))] : []),
        ...(noReq ? [row(t('ui.contract.noReq', { count: noReq }), { color: T.warn, fontSize: 10 })] : []),
        rep
          ? row(t('ui.contract.summary', { interfaces: rows.length, pass: s.pass ?? 0, hard: hard ? t('ui.contract.hard', { count: hard }) : '', skipped: skipped ? t('ui.contract.skipped', { count: skipped }) : '' }))
          : row(t('ui.contract.readingReport'), { color: T.muted }),
        ...(ops ? [row(t('ui.contract.ops', { ops }), { color: T.soft, fontSize: 10 })] : []),
        ...(rows.length === 0 && rep ? [row(t('ui.contract.noIfaces'), { color: T.warn, fontSize: 10 })] : []),
        rows.length ? React.createElement('table', { style: { borderCollapse: 'collapse', width: '100%', marginTop: 2 } },
          React.createElement('thead', null, React.createElement('tr', {},
            [t('ui.contract.col.interface'), t('ui.contract.col.pairs'), t('ui.contract.col.required'), t('ui.contract.col.measured'), t('ui.contract.col.verdict')].map((h) =>
              React.createElement('th', { key: h, style: { padding: '2px 5px', fontSize: 10, textAlign: 'left',
                borderBottom: `2px solid ${T.line}`, color: T.muted, whiteSpace: 'nowrap' } }, h)))),
          React.createElement('tbody', null, rows.map((x, i) =>
            React.createElement('tr', { key: i, 'data-contract-row': x.interfaceId ?? String(i) },
              cell(x.interfaceId ?? '—', { strong: true }),
              cell(`${x.a ?? '?'} ↔ ${x.b ?? '?'}`),
              cell(reqText(x.expected, x.verdict)),
              cell(String(x.measured ?? '—')),
              cell(x.verdict ?? '—', { strong: true, color: x.verdict === 'pass' ? T.ok : x.verdict === 'intent-flag' ? T.warn : T.danger }))))) : null,
        operatorAccessSection(rep),
        ...(undeclared.length ? [
          React.createElement('div', { key: 'u-h', style: { height: 1, background: T.divider, margin: '6px 0 2px' } }),
          row(t('ui.contract.incomplete', { count: undeclared.length }), { color: T.warn, fontWeight: 600 }),
          ...undeclared.map((u, i) => React.createElement('div', {
            key: `u${i}`, 'data-undeclared-row': String(i),
            style: { fontSize: 10, color: T.soft, paddingLeft: 6, lineHeight: 1.5 },
          }, `${partName(u.partA)} ↔ ${partName(u.partB)}   ${gapText(u)}`)),
        ] : []),
        ...((rep?.partWarnings ?? []) as { partId: string; messages: string[] }[]).map((w, i) =>
          React.createElement('div', { key: `w${i}`, style: { fontSize: 10, color: T.warn } },
            `${w.partId}: ${w.messages.join('; ')}`)),
        ...(rep ? [
          React.createElement('div', { key: 'b', style: { height: 1, background: T.divider, margin: '6px 0 2px' } }),
          row(t('ui.contract.coverage'), { color: T.muted, fontSize: 10 }),
        ] : []),
      ),
    );
  };

  /** Compact per-kind report body, rendered from the run's own report.json. */
  const runReportBody = (r: RunProduct): React.ReactNode => {
    const rep = runReport;
    if (!rep) return React.createElement('div', { style: S.hint }, t('ui.contract.readingReport'));
    const line = (text: string, color?: string) =>
      React.createElement('div', { style: { fontSize: 12, padding: '1px 0', color: color ?? T.ink } }, text);
    const toneInk = (tone?: RunTone): string =>
      tone === 'ok' ? T.ok : tone === 'bad' ? T.danger : tone === 'warn' ? T.warn : T.muted;
    // The same facts the playback strip shows, with the one-sentence reading;
    // the table/list below stays the place for every row.
    const factsHeader = (run: RunProduct): React.ReactNode => {
      const f = runFacts(run.kind, rep, run.status);
      if (!f) return null;
      return React.createElement(React.Fragment, null,
        React.createElement('div', { style: { display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', padding: '2px 0 4px' } },
          React.createElement('span', {
            style: {
              fontSize: 10, fontWeight: 700, color: toneInk(f.tone),
              border: `1px solid ${toneInk(f.tone)}`, borderRadius: 9, padding: '1px 7px',
            },
          }, f.headline),
          ...f.facts.map((x, i) => React.createElement('span', {
            key: i, title: x.title,
            style: {
              display: 'inline-flex', alignItems: 'baseline', gap: 3, fontSize: 10,
              background: T.ground, border: `1px solid ${T.border}`, borderRadius: 8,
              padding: '2px 6px', whiteSpace: 'nowrap', color: T.soft,
            },
          },
          React.createElement('span', { style: { color: T.muted } }, x.label),
          React.createElement('b', { style: { color: toneInk(x.tone), fontWeight: 600 } }, x.value))),
        ),
        React.createElement('div', { style: { fontSize: 11, color: T.soft, lineHeight: 1.45, paddingBottom: 4 } }, f.summary),
      );
    };

    if (r.kind === 'physics') {
      const fell = Object.entries((rep.metrics?.fellOver ?? {}) as Record<string, boolean>);
      const chart = buildRunChart('physics', rep);
      return React.createElement('div', null,
        factsHeader(r),
        React.createElement(RunKeyframeStrip, { runId: r.id, keyframes: rep.keyframes ?? [] }),
        chart ? React.createElement('div', { style: { margin: '2px 0 6px' } }, React.createElement(RunChart, { data: chart, height: 150 })) : null,
        line(t('ui.report.settled', { value: rep.metrics?.settledPenetrationMm ?? '—', max: rep.metrics?.maxPenetrationMm ?? '—' })),
        line(t('ui.report.duration', { duration: rep.durationSec ?? '—', frames: (rep.keyframes ?? []).length })),
        ...fell.map(([name, over]) => line(t(over ? 'ui.report.fell' : 'ui.report.standing', { name }), over ? T.warn : T.ok)),
        ...(rep.metrics?.jointViolations ?? []).map((v: string, i: number) => line(v, T.danger)),
      );
    }
    if (r.kind === 'motion') {
      const followers = Object.entries((rep.metrics?.followers ?? {}) as Record<string, { travelMm: number; periodSec: number | null; axis: string }>);
      const chart = buildRunChart('motion', rep);
      return React.createElement('div', null,
        factsHeader(r),
        React.createElement(RunKeyframeStrip, { runId: r.id, keyframes: rep.keyframes ?? [] }),
        chart ? React.createElement('div', { style: { margin: '2px 0 6px' } }, React.createElement(RunChart, { data: chart, height: 150 })) : null,
        ...followers.map(([name, f]) => line(
          f.periodSec
            ? t('ui.report.period', { name, travel: f.travelMm?.toFixed?.(2) ?? '—', period: f.periodSec.toFixed(2) })
            : t('ui.report.travel', { name, travel: f.travelMm?.toFixed?.(2) ?? '—' }))),
        ...((rep.metrics?.interferenceEvents ?? []) as { timeSec: number; label: string }[])
          .slice(0, 20).map((e: any, i: number) => line(
            t('ui.report.event', { time: Number(e.timeSec).toFixed(3), a: e.partA ?? '?', b: e.partB ?? '?' }) +
            `${Number.isFinite(e.volumeMm3) ? `  ${Number(e.volumeMm3).toFixed(2)}mm³` : ''}`, T.danger)),
      );
    }
    if (r.kind === 'fluid') {
      return React.createElement('div', null,
        factsHeader(r),
        line(t('ui.report.arrival', { arrival: rep.metrics?.outletArrivalRatio ?? '—', penetration: rep.metrics?.penetrationCount ?? '—' })),
        line(t('ui.report.particles', { particles: rep.metrics?.particleCount0 ?? '—', escaped: rep.metrics?.escaped ?? '—', active: rep.metrics?.active ?? '—' })),
        line(t('ui.report.statusLine', { status: rep.overallStatus ?? '—' })),
      );
    }
    if (r.kind === 'assembly-check') {
      // 装配契约报告 = 表格（DESIGN §20）：接口 × 要求 × 实测 × 判定。
      const rows = (rep.results ?? rep.hardViolations ?? rep.intentFlags ?? []) as {
        interfaceId?: string; a?: string; b?: string; type?: string;
        expected?: { quantity?: string; min?: number; max?: number };
        measured?: number; verdict?: string; detail?: string;
      }[];
      const color = (v?: string) => v === 'pass' ? T.ok : v === 'intent-flag' ? T.warn : T.danger;
      const req = reqText;
      const cell = (text: React.ReactNode, opts: { strong?: boolean; color?: string } = {}) =>
        React.createElement('td', {
          style: { padding: '3px 6px', borderBottom: `1px solid ${T.edge}`, fontSize: 11,
                   fontWeight: opts.strong ? 600 : 400, color: opts.color ?? T.ink },
        }, text);
      if (rows.length === 0) {
        // Old manifests declared no interfaces at all. An empty table read as
        // "the panel is broken"; say what the run actually found instead.
        const undeclared = (rep.undeclared ?? []) as unknown[];
        return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          line(t('ui.report.noInterfaces', { name: rep.manifestName ?? '—' })),
          line(t('ui.report.adjacencyOnly', { count: undeclared.length }), T.warn),
          line(t('ui.report.addInterfaces'), T.muted),
          operatorAccessSection(rep),
        );
      }
      const undeclared = (rep.undeclared ?? []) as { partA: string; partB: string; minDistance: number; intersectionVolume: number }[];
      const scopeText = `${rep.manifestName ?? ''} ${rep.manifestPath ?? ''}`;
      const subassembly = /子装配|subassembly|assembly_ring|ring/i.test(scopeText);
      return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
        ...(subassembly ? [line(t('ui.report.scopeSub'), T.warn)] : []),
        // `@hash` is the ICD's revision identity: this report audited THAT contract,
        // not "whatever was at that path when it ran".
        line(t('ui.report.manifest', { name: rep.manifestName ?? '—', hash: (rep as any).manifestHash ? `@${(rep as any).manifestHash}` : '', interfaces: rep.results?.length ?? rows.length, passed: (rep.results ?? []).filter((x: any) => x.verdict === 'pass').length })),
        React.createElement('div', { style: { overflowX: 'auto' } },
        React.createElement('table', { style: { borderCollapse: 'collapse', width: '100%', marginTop: 4 } },
          React.createElement('thead', null, React.createElement('tr', {},
            [t('ui.contract.col.interface'), t('ui.contract.col.pairs'), t('ui.contract.col.required'), t('ui.contract.col.measured'), t('ui.contract.col.verdict')].map((h) =>
              React.createElement('th', { key: h, style: { padding: '3px 6px', fontSize: 11, textAlign: 'left',
                borderBottom: `2px solid ${T.line}`, color: T.muted } }, h)))),
          React.createElement('tbody', null, rows.map((row, i) =>
            React.createElement('tr', { key: i },
              cell(row.interfaceId ?? '—', { strong: true }),
              cell(`${row.a ?? '?'} ↔ ${row.b ?? '?'}`),
              cell(req(row.expected, row.verdict)),
              cell(String(row.measured ?? '—')),
              cell(row.verdict ?? '—', { strong: true, color: color(row.verdict) }))))),
        ),
        operatorAccessSection(rep),
        // Undeclared adjacency used to be listed only in a branch that could never
        // run when the table had rows — so the panel showed the COUNT and nothing
        // else, exactly where the action is.
        ...(undeclared.length ? [
          line(t('ui.report.undeclared', { count: undeclared.length, threshold: (rep as any).adjacencyThresholdMm ?? 0.75 }), T.warn),
          ...undeclared.map((u, i) => line(`  ${u.partA} ↔ ${u.partB}   ${gapText(u)}`, T.soft)),
        ] : []),
        ...((rep.partWarnings ?? []) as { partId: string; messages: string[] }[]).map((w, i) =>
          line(`${w.partId}: ${w.messages.join('; ')}`, T.warn)),
      );
    }
    if (r.kind === 'assembly') {
      return React.createElement('div', null,
        ...((rep.parts ?? []) as { name: string; watertight: boolean; volume: number }[]).map((p, i) =>
          line(t(p.watertight ? 'ui.report.watertight' : 'ui.report.nonWatertight', { name: p.name, volume: p.volume?.toFixed?.(0) ?? '—' }), p.watertight ? T.ink : T.danger)),
        ...((rep.pairs ?? []) as { partA: string; partB: string; intersectionVolume: number; minDistance: number; status: string }[])
          .map((p, i) => line(
            p.status === 'interference'
              ? t('ui.report.interferenceVolume', { a: p.partA, b: p.partB, volume: p.intersectionVolume.toFixed(1) })
              : t('ui.report.gap', { a: p.partA, b: p.partB, gap: p.minDistance.toFixed(2), kind: t(p.status === 'too_tight' ? 'ui.report.tight' : 'ui.report.normal') }),
            p.status === 'interference' ? T.danger : p.status === 'too_tight' ? T.warn : T.ok)),
      );
    }
  };

  const ownerPartOf = (versionId: string): PartProduct | null =>
    parts.find((p) => p.versions.some((v) => v.id === versionId)) ?? null;

  const sourceVersionChips = (r: RunProduct) => React.createElement(
    'div',
    { style: { ...S.row, flexWrap: 'wrap', paddingBottom: 4 } },
    React.createElement('span', { style: { fontSize: 11, color: T.muted, flex: 'none' } }, t('ui.report.source')),
    r.sourceVersionIds.length === 0
      ? React.createElement('span', { style: { fontSize: 11, color: T.muted } },
        t('ui.report.inline'))
      : r.sourceVersionIds.map((vid) => {
        const owner = ownerPartOf(vid);
        return React.createElement('button', {
          key: vid,
          type: 'button',
          onClick: () => { muteAttention(); setSubjectId(owner?.id ?? SCENE); setRecordId(vid); },
          title: owner ? t('ui.report.openPart', { name: owner.name, version: vid }) : t('ui.report.openVersion', { version: vid }),
          ...btn({ size: 'xs' }),
        }, `${owner?.name ?? t('ui.report.uncategorized')} · ${vid}`);
      }),
  );

  // ── the bottom status band ──
  // Deliberately NOT a repeat of the two dropdowns one row above: they already
  // carry the part name and the record id. The band carries what they cannot —
  // a verdict stated in words (a version has none of its own; only the runs that
  // named it do), the revision's index inside the part's history, and where the
  // geometry came from.
  // A run shows the judgement it actually made; a run that judged nothing (risk map,
  // fluid trend) shows 未判定 rather than borrowing its `status` as if it were one.
  const verdict: RunJudgement | null = run
    ? judgementOf(run)
    : version ? versionVerdict(runsOnVersion) : null;
  const revIndex = version && currentPart
    ? currentPart.versions.findIndex((v) => v.id === version.id) : -1;
  const revText = version && currentPart && revIndex >= 0
    ? tr('ui.status.rev', { current: currentPart.versions.length - revIndex, total: currentPart.versions.length }) : null;
  const provenance = run
    // Count, not the ids: the band's frozen right edge must stay short enough
    // that the run's own summary wins the space (the ids are in the tooltip and
    // as clickable chips in the details).
    ? (run.sourceVersionIds.length ? tr('ui.status.sourceCount', { count: run.sourceVersionIds.length }) : tr('ui.status.inline'))
    : version ? (runsOnVersion.length ? tr('ui.status.verified', { count: runsOnVersion.length }) : tr('ui.status.noVerify'))
      : null;
  const statusIdentity = record
    ? [record.id, run ? RUN_KIND_LABEL[run.kind] : t('ui.nav.versions'), revText, fmtTime(record.timestamp)]
      .filter(Boolean).join(' · ')
    : kind === 'machine' && machine
      ? machine.name
      : (parts.length === 0 ? tr('ui.status.noParts') : activeParts.length === 0 ? tr('ui.status.onlyRetired') : tr('ui.status.noRecords'));  // The description is the elidable tail: identity and revision come first.
  const statusDetail = record
    ? (run ? run.summary || runTitle(run) : version?.title ?? '')
    : kind === 'machine' && machine
      ? tr('ui.machine.summary', { nodes: machine.nodes.length, parts: machine.distinctParts, runs: machineRuns.length })
      : '';
  const statusTooltip = record
    ? [
      statusIdentity, statusDetail,
      // Full provenance in the tooltip — the band only has room for the count.
      run ? (run.sourceVersionIds.length ? tr('ui.status.sourceList', { list: run.sourceVersionIds.join(' · ') }) : tr('ui.status.inlineScene')) : null,
      run?.supersededBy
        ? tr('ui.status.superseded', { id: run.supersededBy })
        : null,
      provenance, tr('ui.status.part', { name: currentPart?.name ?? tr('ui.status.crossPart') }),
    ].filter(Boolean).join('\n')
    : statusIdentity;

  /**
   * Chips pinned to the probe points — the read-out that follows the model.
   * (The line under the viewport stays: this is the "tooltip", that is the text.)
   */
  const mid = (a: [number, number, number], b: [number, number, number]): [number, number, number] =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const probeLabels: ViewportLabel[] = [
    ...(measure
      ? [{
        key: 'measure',
        text: measure.b ? `${(measure.dist ?? 0).toFixed(2)} mm` : tr('ui.feedback.selectedOne'),
        world: measure.b ? mid(measure.a, measure.b) : measure.a,
        color: T.danger,
        // The read-out carries its own ×: measurement is removed at the model
        // point it describes (same pattern as an annotation box).
        onRemove: clearMeasure,
        removeTitle: tr('ui.feedback.clearMeasure'),
      }]
      : []),
    ...(thick
      ? [{
        key: 'thick',
        text: tr('ui.thickness.label', { value: thick.dist.toFixed(2) }),
        world: mid(thick.a, thick.b),
        color: T.thick,
        onRemove: clearThick,
        removeTitle: tr('ui.feedback.clearThickness'),
      }]
      : []),
  ];

  // U15: the family chips and the measurement history, as arrays so the strip can
  // spread them (a JSX children list cannot hold `condition && ...array`).
  const familyLabel = (family: MeasureKind) => (
    family === 'distance' ? t('ui.measure.distance')
      : family === 'angle' ? t('ui.measure.angle')
        : family === 'section' ? t('ui.measure.section')
          : t('ui.measure.hole')
  );
  const measureFamilyChips = measureMode
    ? (['distance', 'angle', 'section', 'hole'] as const).map((family) => React.createElement('button', {
      key: `fm-${family}`,
      type: 'button',
      'data-measure-family': family,
      'data-measure-active': measureFamily === family ? '1' : '0',
      onClick: () => { setMeasureFamily(family); measurePicksRef.current = []; setMeasurePicks([]); setMeasure(null); },
      title: familyLabel(family),
      ...btn({ size: 'xs' }, {
         flex: 'none',
        fontWeight: measureFamily === family ? 700 : 400,
        borderColor: measureFamily === family ? T.active : undefined,
      }),
    }, familyLabel(family)))
    : [];
  const measurementChips = measurements.map((entry) => React.createElement('span', {
    key: `m-${entry.id}`,
    'data-measure-row': entry.id,
    style: { display: 'flex', alignItems: 'center', gap: 2, flex: 'none' },
  },
    renamingId === entry.id
      ? React.createElement('input', {
        type: 'text', defaultValue: entry.name ?? '',
        autoFocus: true,
        'data-measure-rename': entry.id,
        // Commit on Enter as well as on blur: a headless page (and a user who hits
        // Enter) must not leave the row stuck in edit mode. Escape cancels.
        // The value must be READ HERE, not inside the updater: React runs the
        // updater during the next render, by which time `currentTarget` is null —
        // reading it there threw and left the row stuck in edit mode (found by the
        // sandbox assertion: the input held the new name, the row never changed).
        onKeyDown: (event: any) => {
          if (event.key === 'Escape') { setRenamingId(null); return; }
          if (event.key !== 'Enter') return;
          const value = String(event.currentTarget.value ?? '');
          setMeasurements((list) => renameMeasurement(list, entry.id, value));
          setRenamingId(null);
        },
        onBlur: (event: any) => {
          const value = String(event.target.value ?? '');
          setMeasurements((list) => renameMeasurement(list, entry.id, value));
          setRenamingId(null);
        },
        style: { width: 76, fontSize: 10, height: 16 },
      })
      : React.createElement('button', {
        type: 'button',
        'data-measure-name': entry.id,
        title: tr('ui.measure.renameHint'),
        onClick: () => setRenamingId(entry.id),
        ...btn({ size: 'xs' }, {  padding: '0 3px', fontSize: 10, flex: 'none' }),
      }, measurementSummary(entry)),
    React.createElement('button', {
      type: 'button',
      'data-measure-delete': entry.id,
      title: tr('ui.measure.delete'),
      onClick: () => setMeasurements((list) => removeMeasurement(list, entry.id)),
      ...btn({ size: 'xs' }, {  padding: '0 3px', fontSize: 10, flex: 'none' }),
    }, '✕'),
  ));

  /** One line, whatever the state: the feedback block's height is fixed. */
  const feedbackText = section ? tr('ui.feedback.sectionHint')
    : annotateMode ? tr('ui.feedback.annotate')
    : measureMode ? tr(
      measureFamily === 'distance' ? (measurePicks.length ? 'ui.feedback.measureSecond' : 'ui.feedback.measureFirst')
        : measureFamily === 'angle' ? 'ui.feedback.measureAngle'
          : measureFamily === 'section' ? 'ui.feedback.measureSection'
            : 'ui.feedback.measureHole',
      { done: measurePicks.length + (measure ? 1 : 0) },
    )
    : thickMode ? tr('ui.feedback.thickness')
    : modeHint ?? (version
      ? tr('ui.feedback.tools')
      : tr('ui.feedback.replay'));

  // ── sections ──────────────────────────────────────────────────────────────
  // The strip is the table of contents (one fixed 26px row); the body holds the
  // selected section in a fixed box; "⤢" lifts that same section into an overlay
  // sheet that can use the whole panel height. Which of the two renders the
  // content is exclusive, so the section's inputs are never mounted twice.
  const tabs: { id: string; label: string }[] = kind === 'machine'
    ? [
      // The 3D machine views are switched from the viewport / context selector;
      // they are not page tabs. The reading surface is the same five tabs for
      // every object (2026-12-19 redesign).
      { id: 'overview', label: t('ui.tab.overview') },
      { id: 'relations', label: t('ui.tab.relations') },
      { id: 'evidence', label: `${t('ui.tab.evidence')}${machineRuns.length ? ` ${machineRuns.length}` : ''}` },
      { id: 'export', label: t('ui.tab.export') },
      { id: 'help', label: t('ui.tab.help') },
    ]
    : kind === 'part'
    ? [
      { id: 'overview', label: t('ui.tab.overview') },
      { id: 'relations', label: t('ui.tab.relations') },
      { id: 'evidence', label: `${t('ui.tab.evidence')}${currentPart?.runs.length ? ` ${currentPart.runs.length}` : ''}` },
      { id: 'export', label: t('ui.tab.export') },
      { id: 'help', label: t('ui.tab.help') },
    ]
    : kind === 'unregistered'
    ? [
      { id: 'overview', label: t('ui.tab.overview') },
      { id: 'help', label: t('ui.tab.help') },
    ]
    : [
      { id: 'overview', label: t('ui.tab.overview') },
      { id: 'relations', label: t('ui.tab.relations') },
      { id: 'evidence', label: t('ui.tab.evidence') },
      { id: 'export', label: t('ui.tab.export') },
      { id: 'help', label: t('ui.tab.help') },
    ];
  /** What each tool does and how to drive it; the answer to "这些按钮怎么用". */
  const helpBody = () => React.createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11, lineHeight: 1.5 } },
    ...([
      [t('ui.tool.measure'), t('ui.help.measure')],
      [t('ui.tool.thickness'), t('ui.help.thickness')],
      [t('ui.tool.annotate'), t('ui.help.annotate')],
      [t('ui.tool.section'), t('ui.help.section')],
      [t('action.shot.send.label'), t('ui.help.shot')],
      [t('ui.tool.expand'), t('ui.help.expand')],
    ] as [string, string][]).map(([k, v]) => React.createElement('div', { key: k, style: { display: 'flex', gap: 6 } },
      React.createElement('span', { style: { flex: 'none', width: 58, fontWeight: 600, color: T.ink } }, k),
      React.createElement('span', { style: { color: T.soft } }, v),
    )),
    React.createElement('div', { style: { color: T.muted, borderTop: `1px solid ${T.border}`, paddingTop: 5 } },
      t('ui.help.note')),
  );

  const trayBody = () => React.createElement(
    'div',
    { 'data-region-id': 'details.tray', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    tray.length === 0
      ? React.createElement('div', { style: S.hint }, tr('ui.tray.empty'))
      : React.createElement('div', null, ...tray.map((item) => React.createElement(
        'div',
        { key: item.id, style: { display: 'flex', gap: 6, alignItems: 'flex-start', padding: '3px 0' } },
        React.createElement('img', {
          src: item.thumb, style: { width: 52, flex: 'none', borderRadius: 4, border: `1px solid ${T.edge}` },
        }),
        React.createElement(
          'div',
          { style: { flex: 1, minWidth: 0, fontSize: 11 } },
          React.createElement('div', {
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, item.label),
          React.createElement('div', { style: { color: T.muted, fontSize: 10 } }, item.time, ' · ', item.status),
          // Read-only identity that rides with the image on every send. Visible
          // here so the user can see what the model will be told, but not edit it.
          React.createElement('div', {
            title: tr('ui.shot.autoTitleWith', { auto: item.auto }),
            style: { color: T.soft, fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, item.auto.replace(/\n/g, ' · ')),
          React.createElement('input', {
            type: 'text',
            placeholder: tr('ui.tray.notePlaceholder'),
            value: item.note,
            onChange: (e: any) => setTray((t) => t.map((x) => x.id === item.id ? { ...x, note: e.target.value } : x)),
            style: { width: '100%', marginTop: 2, fontSize: 11, padding: '2px 5px', border: `1px solid ${T.edge}`, borderRadius: 4 },
          }),
        ),
        React.createElement('button', {
          type: 'button', onClick: () => void resendImage(item.id),
          title: tr('ui.tray.resendTitle'), ...btn({ size: 'xs' }),
        }, tr('ui.shot.resend')),
        React.createElement('button', {
          type: 'button', onClick: () => void copyImage(item.id),
          title: tr('ui.tray.copyImageTitle'), ...btn({ size: 'xs' }),
        }, tr('ui.shot.copyImage')),
        React.createElement('button', {
          type: 'button', onClick: () => void copyNote(item.id),
          title: tr('ui.tray.copyTextTitle'), ...btn({ size: 'xs' }),
        }, tr('ui.shot.copyText')),
        React.createElement('button', {
          type: 'button', onClick: () => setTray((t) => t.filter((x) => x.id !== item.id)), ...btn({ size: 'xs' }),
        }, '✕'),
      ))),
    React.createElement('div', { style: { fontSize: 11, color: T.muted, lineHeight: 1.5 } },
      tr('ui.tray.footer')),
  );

  /**
   * The part's evidence — a table you can tell apart WITHOUT opening a row.
   *
   * This is the surface the original complaint asked for: microscope5 has fifteen
   * motion runs about one mechanism, all titled `机构运动 · v014+v025+v026`. Each
   * row now carries the result, what it was about, WHICH revisions were posed, and
   * whether the evidence still stands; the old 类别 list is demoted to the filter
   * chips above.
   */
  const evidenceBody = (scope: 'part' | 'machine') => {
    const all = scope === 'machine' ? machineRuns : (currentPart?.runs ?? []);
    const groups: { id: EvidenceFilter; label: string; test: (r: RunProduct) => boolean }[] = [
      { id: 'all', label: tr('ui.review.filter.all'), test: () => true },
      { id: 'functionalSim', label: tr('ui.review.filter.functionalSim'), test: (r) => browseKindOf(r) === 'sim' && !simCoverageOf(r).complete },
      { id: 'wholeSim', label: tr('ui.review.filter.wholeSim'), test: (r) => browseKindOf(r) === 'sim' && simCoverageOf(r).complete },
      // NOT "检查": the runs are titled "装配清单检查 …", so a chip called 检查
      // made people look for the contract report there and find zero.
      { id: 'check', label: tr('ui.review.filter.parts'), test: (r) => browseKindOf(r) === 'check' },
      { id: 'assembly', label: tr('ui.review.filter.assembly'), test: (r) => browseKindOf(r) === 'assembly' },
      { id: 'contract', label: tr('ui.review.filter.contract'), test: (r) => browseKindOf(r) === 'contract' },
    ];
    // 本版 is the scope the old 验证 tab had, now a FILTER instead of a second tab:
    // one list, two views ("this revision was tested by" vs "this part was").
    const vid = scope === 'part' ? version?.id ?? null : null;
    if (vid) {
      groups.splice(1, 0, { id: 'current', label: tr('ui.review.filter.current'), test: (r) => r.sourceVersionIds.includes(vid) });
    }
    const active = groups.find((g) => g.id === evidenceFilter) ?? groups[0]!;
    const list = all.filter(active.test);

    const badge = (text: string, color: string) =>
      React.createElement('span', {
        style: {
          flex: 'none', fontSize: 10, lineHeight: '14px', padding: '0 4px', borderRadius: 3,
          color, border: `1px solid ${color}55`, background: `${color}11`,
        },
      }, text);

    const row = (r: RunProduct) => React.createElement('button', {
      key: r.id,
      type: 'button',
      // The sandbox's ?assert=evidence reads these; a DOM assertion is the only
      // way to check "rows are distinguishable" without eyeballing a screenshot.
      'data-evidence-row': '',
      'data-evidence-id': r.id,
      ...(browseKindOf(r) === 'sim'
        ? { 'data-sim-coverage': `${simCoverageOf(r).covered}/${simCoverageOf(r).total}` }
        : {}),
      // The two visible lines are the scannable part; the tooltip is the full
      // manifest of the row (ids, versions, summary) for when it is not enough.
      title: `${r.id} · ${runTitle(r)}\n${r.sourceVersionIds.join(' · ')}`
        + (r.summary ? `\n${r.summary}` : '')
        + (r.staleVersionIds?.length ? tr('ui.run.old', { versions: r.staleVersionIds.join(', ') }) : '')
        + (r.supersededBy ? tr('ui.run.superseded', { id: r.supersededBy }) : ''),
      onClick: () => { muteAttention(); setMachineStage(false); setKind(browseKindOf(r)); setRecordId(r.id); },
      // A list ROW (two lines + divider): the variant owns the plate, the divide
      // and the selected tint; only the flow direction is geometry and stays here.
      ...btn({ variant: 'row', on: r.id === recordId }, { flexDirection: 'column' }),
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 } },
        statusGlyph(r.status),
        React.createElement('span', { style: { flex: 'none', fontSize: 11, fontWeight: 600, color: T.soft } }, r.id),
        React.createElement('span', {
          // Named for the sandbox assertion: `innerText` on a <button> does not
          // reliably separate its block children, so the two lines are read by
          // attribute instead of by guessing at text layout.
          'data-evidence-title': '',
          style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, color: T.ink },
        }, runTitle(r)),
        browseKindOf(r) === 'sim'
          ? badge(coverageLabel(r), simCoverageOf(r).complete ? T.okInk : T.infoInk)
          : null,
        r.staleVersionIds?.length ? badge(tr('ui.badge.old'), T.warn) : null,
        r.supersededBy ? badge(tr('ui.badge.superseded'), T.muted) : null,
      ),
      // Second line = the DISCRIMINATORS: which revisions were posed, then what
      // the run found. Fifteen same-named runs differ exactly here.
      React.createElement('div', {
        'data-evidence-meta': '',
        style: { fontSize: 10, color: T.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, [
        r.sourceVersionIds.join(' · '),
        r.summary,
        // Time last: the list is already newest-first, but two runs of the same
        // revisions need one more discriminator before they read as duplicates.
        fmtTime(r.timestamp),
      ].filter(Boolean).join(' — ')),
    );

    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
      React.createElement('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
        ...groups.map((g) => React.createElement('button', {
          key: g.id,
          type: 'button',
          'data-evidence-chip': g.id,
          onClick: () => setEvidenceFilter(g.id),
          // Filter chips: the `chip` variant + `data-on`, pill radius is shape only.
          ...btn({ variant: 'chip', size: 'xxs', on: evidenceFilter === g.id, accent: T.accent }, { borderRadius: 10 }),
        }, `${g.label} ${all.filter(g.test).length}`)),
      ),
      list.length === 0
        ? React.createElement('div', { style: S.hint }, tr('ui.evidence.empty'))
        : React.createElement('div', null, ...list.map(row)),
      scope === 'part' && version && React.createElement(
        'div',
        { style: { borderTop: `1px solid ${T.border}`, paddingTop: 6, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
        // G0-0b: the MPM button is gone — MPM is deprecated for internal flow
        // (the tool stays callable one minor for compatibility; the button is
        // not part of that contract). LBM is the only fluid entry the panel
        // offers.
        React.createElement('button', {
          type: 'button',
          'data-fluid-lbm-run': '1',
          onClick: () => void runFluid('lbm'),
          disabled: fluidBusy,
          title: `LBM: ${tr('ui.fluid.run', { version: version.id })}`,
          ...btn({ size: 'xs' }, { border: `1px solid ${T.active}`, background: T.activeSoft, opacity: fluidBusy ? 0.55 : 1 }),
        }, fluidBusy ? tr('ui.fluid.busy') : `LBM · ${tr('ui.fluid.run', { version: version.id })}`),
        fluidJob && React.createElement('span', {
          'data-fluid-progress': fluidJob.total > 0 ? String(Math.round((fluidJob.done / fluidJob.total) * 100)) : '0',
          style: { fontSize: 11, fontWeight: 600, color: T.infoInk, flex: 'none' },
        }, fluidJob.total > 0
          ? tr('ui.fluid.progress', { pct: Math.round((fluidJob.done / fluidJob.total) * 100), done: fluidJob.done, total: fluidJob.total })
          : tr('ui.fluid.progressUnknown', { done: fluidJob.done })),
        fluidJob && React.createElement('button', {
          type: 'button',
          'data-fluid-cancel': '1',
          onClick: () => void cancelFluid(),
          ...btn({ size: 'xs' }, {  flex: 'none' }),
        }, tr('ui.fluid.cancel')),
        React.createElement('span', { style: S.hint }, tr('ui.fluid.hint')),
      ),
      // U14: re-run a check on the CURRENT version. A kind the corpus cannot rebuild
      // is shown DISABLED with its missing inputs in the tooltip — the panel must not
      // offer what the host refuses.
      scope === 'part' && version && rerunPlans && rerunPlans.length > 0 && React.createElement(
        'div',
        {
          'data-rerun-row': '1',
          style: { borderTop: `1px solid ${T.border}`, paddingTop: 6, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
        },
        React.createElement('span', { style: { ...S.hint, flex: 'none' } }, tr('ui.rerun.title')),
        ...rerunPlans.map((plan) => React.createElement('button', {
          key: `rerun-${plan.kind}`,
          type: 'button',
          'data-rerun-kind': plan.kind,
          'data-rerun-mode': plan.mode,
          disabled: (plan.mode !== 'direct' && plan.mode !== 'replay') || rerunBusy,
          title: plan.mode === 'direct'
            ? plan.note
            : plan.mode === 'replay'
              ? `${plan.note}${plan.from ? ` (${plan.from})` : ''}`
              : `${plan.note}${plan.needs?.length ? ` · ${t('ui.rerun.needs')} ${plan.needs.join('、')}` : ''}`,
          onClick: () => { void rerunCheck(plan.kind); },
          ...btn({ size: 'xs' }, {
             flex: 'none',
            opacity: (plan.mode === 'direct' || plan.mode === 'replay') ? (rerunBusy ? 0.55 : 1) : 0.45,
          }),
        }, plan.kind === 'printability' ? t('ui.rerun.kind.printability')
          : plan.kind === 'assembly-check' ? t('ui.rerun.kind.assembly-check')
            : plan.kind === 'stress' ? t('ui.rerun.kind.stress')
              : plan.kind === 'motion' ? t('ui.rerun.kind.motion')
                : t('ui.rerun.kind.physics'))),
      ),
    );
  };

  // One spec per pinned node; unpinned nodes cannot be resolved to an STL here,
  // so they are counted and reported rather than silently dropped. Retired
  // parts are skipped: they are out of the design, and drawing them again would
  // undo the retirement in the one view the user checks it in.
  const retiredPartNames = new Set(retiredParts.map((p) => p.name));
  const machineRetired = (machine?.nodes ?? []).filter((n) => retiredPartNames.has(n.part)).length;
  const machineSpecs: PartSpec[] = (machine?.nodes ?? [])
    .filter((n) => n.version && !retiredPartNames.has(n.part))
    .map((n) => ({
      name: n.part,
      nodeId: n.id,
      ...(n.levelId ? { levelId: n.levelId } : {}),
      ...(n.attachedTo ? { attachedTo: n.attachedTo } : {}),
      url: withProject(`/api/cad/stl?v=${encodeURIComponent(n.version!)}`),
      translate: n.translate,
      rotate: n.rotate,
      color: n.color,
    }));
  const machineUnpinned = (machine?.nodes ?? []).length - machineSpecs.length - machineRetired;
  const machineLevelNames: Record<string, string> = Object.fromEntries(
    (machine?.levels ?? []).map((level) => [level.id, level.name || level.id]),
  );

  // Default object (2026-12-20): a project whose machine has a usable preview
  // opens on 整机演示, not on its first part. A project with no preview keeps
  // the existing first-active-part default. This is one-shot per project and
  // yields to a deep link, a restored recent address, an agent target, or a
  // human pick that arrived while the manifest was loading.
  useEffect(() => {
    if (!workspaceCwd || machineProject !== workspaceCwd || machineSpecs.length === 0) return;
    if (defaultMachineAppliedForRef.current === workspaceCwd) return;
    defaultMachineAppliedForRef.current = workspaceCwd;
    if (explicitSelectionRef.current || pendingNavRef.current || pendingFocusRef.current
      || selectionSourceRef.current === 'user') return;
    setKind('machine');
    setMachineView('overview');
    setMachineStage(false);
    setRecordId(null);
    setTab('overview');
    setContractAssembly(false);
  }, [workspaceCwd, machineProject, machineSpecs.length]);

  /**
   * The contract bench (DECISION-LOG 2026-12-15). An assembly-check run has no
   * geometry, so the stage used to be the document. The bench answers the
   * question the document cannot — which PART is bad — by putting every part on
   * the ground with a placard; the document stays one click away. Only when the
   * run cites versions (an inline-SCAD check has no geometry to place).
   */
  const benchRun = run ?? contractRun;
  const bench = React.useMemo(() => {
    if (!benchRun || benchRun.kind !== 'assembly-check' || benchRun.hasGeometry || !runReport) return null;
    const r = benchRun as RunProduct;
    const nodes = machine?.nodes ?? [];
    const nodeOf = (id: string) => nodes.find((n) => n.id === id);
    // The version the RUN verified — a cited version whose parent part is the
    // node's part, never the part's head. Evidence must show what it audited.
    const versionFor = (nodeId: string): string | null => {
      const node = nodeOf(nodeId);
      // The node's own pinned version is the exact revision the check audited
      // whenever sourceVersionIds cites it. Resolving through the part NAME
      // first dropped nodes whose manifest label was renamed (e.g. 壳体（含内齿圈）
      // vs 壳体(含内齿圈)); they have no bench cell, so the assembly demo had to
      // drop them onto the same ground spot as their coaxial neighbours.
      if (node?.version && r.sourceVersionIds.includes(node.version)) return node.version;
      const partName = node?.part ?? nodeId;
      const part = parts.find((p) => p.name === partName) ?? parts.find((p) => p.id === partName);
      if (!part) return null;
      return r.sourceVersionIds.find((vid) => partOfVersion.get(vid) === part.id) ?? null;
    };
    const allRows = (runReport.results ?? []) as {
      interfaceId?: string; a?: string; b?: string; check?: string;
      expected?: { quantity?: string; nominal?: number; min?: number; max?: number };
      measured?: number; verdict?: string;
    }[];
    const known = new Set(nodes.map((n) => n.id));
    // Only parts the RUN is about get a cell: a node with a cited version, or
    // one named by an interface/undeclared pair/warning. A 40-node manifest
    // whose check cited 14 parts must not be a 40-cell bench where 26 grey
    // placards shrink the real parts to a corner (the hand-crank report:
    // 40 件 · 21 接口 · 26 件无几何 → the bench was 65% empty cells). The
    // excluded nodes are counted in the header, not silently dropped.
    const inReport = new Set<string>();
    for (const row of allRows) {
      for (const ep of [row.a, row.b]) {
        if (ep !== undefined) inReport.add(endpointOwner(ep, known));
      }
    }
    for (const u of (runReport.undeclared ?? []) as { partA: string; partB: string }[]) {
      inReport.add(u.partA); inReport.add(u.partB);
    }
    for (const w of (runReport.partWarnings ?? []) as { partId: string }[]) inReport.add(w.partId);
    const benchOrder = nodes.map((n) => n.id).filter((id) => inReport.has(id) || versionFor(id) !== null);
    const list = benchParts({
      rows: allRows as any[],
      undeclared: (runReport.undeclared ?? []) as any[],
      warnings: (runReport.partWarnings ?? []) as any[],
      order: benchOrder,
      meta: (id) => {
        const n = nodeOf(id);
        return { name: n?.part ?? id, version: versionFor(id) };
      },
    });
    const rowsFor = (id: string) => allRows.filter((x) =>
      (x.a !== undefined && endpointOwner(x.a, known) === id) ||
      (x.b !== undefined && endpointOwner(x.b, known) === id));
    // Only parts WITH geometry get a cells in 3D; the rest live in the side list.
    const views: BenchPartView[] = list.filter((p) => p.version).map((p) => {
      const mine = rowsFor(p.id);
      const counts = t('bench.hoverCounts', {
        interfaces: p.interfaces, pass: p.pass, fail: p.fail, skipped: p.skipped, undeclared: p.undeclared,
      });
      const hover = [counts];
      for (const x of mine.slice(0, 3)) {
        hover.push(`#${x.interfaceId ?? '—'} ${x.verdict ?? '—'} · ${x.measured === undefined ? '—' : x.measured}`);
      }
      if (mine.length > 3) hover.push(t('bench.hoverMore', { n: mine.length - 3 }));
      if (!mine.length) hover.push(p.version ? t('bench.hoverNoRows') : t('bench.hoverNoGeom'));
      return {
        id: p.id,
        name: p.name,
        version: p.version,
        url: withProject(`/api/cad/stl?v=${encodeURIComponent(p.version!)}`),
        color: partColors[p.name],
        tone: p.tone,
        badge: p.fail > 0 ? `${p.fail}✗` : p.skipped > 0 ? `${p.skipped}?` : '',
        hover,
      };
    });
    // Every manifest node (plus a report-only orphan) for the persistent side
    // list, so the ones with no geometry are still accounted for.
    const onBench = new Set(views.map((v) => v.id));
    const byList = new Map(list.map((p) => [p.id, p]));
    const nodeIds = nodes.map((n) => n.id);
    const side = [...nodeIds, ...list.map((p) => p.id).filter((id) => !nodeIds.includes(id))].map((id) => {
      const p = byList.get(id);
      const n = nodeOf(id);
      const version = p?.version ?? null;
      return {
        id,
        name: p?.name ?? n?.part ?? id,
        version,
        tone: p?.tone ?? 'none' as const,
        badge: p
          ? (p.fail > 0 ? `${p.fail}✗` : p.skipped > 0 ? `${p.skipped}?` : version ? '' : t('bench.noGeometry'))
          : t('bench.sideNotChecked'),
        onBench: onBench.has(id),
      };
    });
    const grouping = buildAssemblyGroups(
      runReport as any,
      nodes.map((n) => ({
        id: n.id,
        name: n.part,
        ...(n.attachedTo ? { attachedTo: n.attachedTo } : {}),
      })),
      { levelNames: machineLevelNames },
    );
    return {
      parts: list, views, side, rowsFor, allRows,
      notInRun: nodes.length - nodes.filter((n) => benchOrder.includes(n.id)).length,
      groups: grouping.stepCount > 0 ? grouping.groups : undefined,
      groupStepCount: grouping.stepCount,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benchRun?.id, runReport, machine, parts]);

  // Wide stage → the bench; the 380px dock → the table. An explicit toggle wins.
  const benchOn = Boolean(bench && (benchChoice[benchRun?.id ?? ''] ?? stageW >= 640));
  /**
   * The 装配 demo is a mode of the 契约和装配 view's bench: the same check run
   * and parts, with the assembly-step player replacing the placard table. The
   * reading tab does not decide whether this mode is visible.
   */
  const contractAssemblyVisible = Boolean(
    kind === 'machine' && machineView === 'contract' && contractAssembly && contractRun && contractRuns.length > 0);
  const selectedBenchVisible = Boolean(run && run.kind === 'assembly-check' && !run.hasGeometry
    && bench && benchOn && !machineStageActive);
  // 契约和装配 is the parts-bench view. Its bench and 装配 entry must not be
  // gated by the dock width: the check-run page already has the table/bench
  // choice, while this view has no table fallback and, at the default narrow
  // dock, used to fall through to 整机演示's static preview instead.
  const contractBenchVisible = Boolean(kind === 'machine' && machineView === 'contract' && contractRun
    && !contractRun.hasGeometry && bench && !contractAssemblyVisible);
  const machineSimView = kind === 'machine' && (machineView === 'replay' || machineView === 'wholeSim');
  const machineSimEmpty = machineSimView && !machineReplayRun;
  // The static whole-machine preview belongs to 整机演示 only. 契约和装配 may
  // have no bench yet (no check/report), but it must never borrow that stage.
  const machineOverviewView = machineStageActive && (kind !== 'machine' || machineView === 'overview');
  const machinePreviewVisible = machineOverviewView && !contractBenchVisible && !contractAssemblyVisible
    && !machineReplayRun && !machineSimView;
  /**
   * The bench's stage children for one check run: the placard scene, its
   * contract summary, and the pinned detail strip. The same helper serves the
   * selected check run and the latest check under the machine's contract view,
   * so the 3D reading of the contract cannot diverge between the two doors.
   */
  const benchStage = (r: RunProduct, b: NonNullable<typeof bench>, rep: any) =>
    React.createElement('div', {
      key: `bench-stage-${r.id}`,
      style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' },
    },
      React.createElement('div', {
        style: { position: 'relative', flex: '1 1 auto', minHeight: 0, overflow: 'hidden' },
      },
        React.createElement(ContractBench, {
          key: `bench-${r.id}`,
          parts: b.views,
          side: b.side,
          groups: b.groups,
          groupStepCount: b.groupStepCount,
          selected: benchSel,
          onPick: (id: string | null) => setBenchSel(id),
          background: bg.hex,
          shotLabel: runShotCaption(r, t('bench.entry')),
          fileBase: r.id,
          onScreenshot: (canvas: HTMLCanvasElement, label: string, frame?: ShotFrame, state?: ShotStateFacts) => handleShot(canvas, label, undefined, frame, state),
          backgroundId: bgChoice,
          onPickBackground: (id: string | null) => {
            setBgChoice(id);
            if (id) saveBackgroundId(id); else clearBackgroundId();
          },
          // The assembly demo belongs to the machine's contract VIEW; a check
          // run's own page keeps the plain placard bench. It is a viewport
          // control, so it follows what the stage shows, not which reading tab
          // is open below it.
          onAssembly: kind === 'machine' && machineView === 'contract'
            ? (view) => {
                assemblyInitialViewRef.current = view;
                setContractAssembly(true);
              }
            : undefined,
          onGroundLayout: (layout: BenchGroundLayout) => { benchGroundRef.current = layout; },
        }),
      benchSel &&
        (() => {
          const part = b.side.find((x) => x.id === benchSel);
          if (!part) return null;
          const knownIds = new Set((machine?.nodes ?? []).map((n) => n.id));
          const named = (ep?: string): string => {
            if (!ep) return '?';
            const own = endpointOwner(ep, knownIds);
            const rest = ep.startsWith(`${own}.`) ? ep.slice(own.length + 1) : '';
            const nm = machine?.nodes.find((n) => n.id === own)?.part ?? own;
            return rest ? `${nm}.${rest}` : nm;
          };
          const mine = b.rowsFor(benchSel);
          const undecl = ((rep?.undeclared ?? []) as { partA: string; partB: string; minDistance: number; intersectionVolume: number }[])
            .filter((u) => u.partA === benchSel || u.partB === benchSel);
          return React.createElement('div', {
            'data-bench-detail': benchSel,
            style: {
              // Centred at the bottom: the old left:8 box covered the view cube
              // and the scale bar. Keep the model readable on both sides.
              position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 8, zIndex: 8,
              maxWidth: '56%', maxHeight: '66%',
              overflowY: 'auto', background: T.plate, border: `1px solid ${T.line}`, borderRadius: 8,
              boxShadow: T.shadowMd, padding: '7px 9px', fontSize: 10.5, lineHeight: 1.5,
              color: T.ink,
            },
          },
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 } },
              React.createElement('span', { style: { fontWeight: 600, fontSize: 12 } }, part.name),
              React.createElement('span', { style: { color: T.muted, fontSize: 10 } },
                `${part.version ? `${part.version} · ` : ''}${t('bench.detailTitle')}`),
              React.createElement('button', {
                type: 'button', 'data-bench-detail-close': '1',
                onClick: () => setBenchSel(null),
                ...btn({ size: 'xs' }, { marginLeft: 'auto' }),
              }, t('bench.detailClose')),
            ),
            ...(part.onBench ? [] : [React.createElement('div', { key: 'off', style: { color: T.muted } }, t('bench.detailOff'))]),
            ...mine.map((x, i) => React.createElement('div', { key: `r${i}`, style: { color: T.soft } },
              `#${x.interfaceId ?? '—'}  ${named(x.a)} ↔ ${named(x.b)}   ` +
              `${reqText(x.expected, x.verdict)} · ${t('bench.measured', { v: x.measured === undefined ? '—' : String(x.measured) })} · `,
              React.createElement('b', {
                style: { color: x.verdict === 'pass' ? T.ok : x.verdict === 'intent-flag' ? T.warn : T.danger },
              }, x.verdict ?? '—'))),
            ...undecl.map((u, i) => React.createElement('div', { key: `u${i}`, style: { color: T.warn } },
              `${named(u.partA)} ↔ ${named(u.partB)}  ${u.intersectionVolume > 0
                ? `${t('rf.interference')} ${u.intersectionVolume.toFixed(1)}mm³`
                : u.minDistance.toFixed(2)}`)),
            ...(b.parts.find((x) => x.id === benchSel)?.warnings ?? []).map((w, i) => React.createElement('div', { key: `w${i}`, style: { color: T.warn } }, w)),
          );
        })(),
      ),
      kind === 'machine' && machineView === 'contract' && contractRun && React.createElement('div', {
        'data-bench-bar-reserve': '1',
        style: {
          flex: `0 0 ${ASSEMBLY_BAR_HEIGHT_PX}px`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          borderTop: `1px solid ${T.border}`, background: T.stage,
          color: T.muted, fontSize: 11,
        },
      }, tr('ui.assembly.benchHint')),
    );

  useEffect(() => { setBenchSel(null); }, [run?.id, contractRun?.id]);

  // U11: Home restores the initial framing, the way every CAD viewport does.
  // Not stolen from a field the user is typing in.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Home') return;
      const tag = (event.target as HTMLElement | null)?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (event.target as HTMLElement | null)?.isContentEditable) return;
      event.preventDefault();
      versionResetRef.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!machineStage) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMachineStage(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [machineStage]);

  // The machine view is a MODE of this viewport, so picking another VERSION
  // leaves it: otherwise the thing the user just clicked would stay hidden
  // behind the machine. The ''→v066 transition is the panel still resolving the
  // part the chip was clicked on, not a navigation — closing then would make a
  // legitimate click look ignored — so it is skipped.
  const machineStageVersionRef = useRef(versionId);
  useEffect(() => {
    const before = machineStageVersionRef.current;
    machineStageVersionRef.current = versionId;
    if (machineStage && before && before !== versionId) setMachineStage(false);
  }, [versionId, machineStage]);

  // i18n keys are a literal union; `audit-gaps.ts` takes plain strings so it can be
  // tested without the dictionary. This adapter is the one place the typing narrows.
  const trKey = tr as unknown as (key: string, vars?: Record<string, string | number>) => string;

  const refreshAudit = async () => {
    try {
      const res = await fetch(withProject('/api/cad/deliver/audit'));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setAudit(await res.json() as AuditValue);
      setAuditError(null);
    } catch (error) {
      setAuditError(String((error as Error)?.message ?? error));
    }
  };

  /**
   * One entry point for "can I deliver?": open the audit overlay, then export
   * through the same HTTP gate from its footer. This is the button the user
   * asked for; it does not invent a second judgement, it shows the host's.
   */
  const refreshDelivery = async () => {
    try {
      const res = await fetch(withProject('/api/cad/deliver/state'));
      if (res.ok) setDeliveryState(await res.json());
    } catch { /* the overlay still shows the audit */ }
  };
  const openDelivery = () => { setDetailsPane('audit'); setDetailsExpanded(true); void refreshAudit(); void refreshDelivery(); };

  // One fetch per open. The host computes the revision and the plan; there is no
  // score to poll and no N setting any more (DECISION-LOG 2026-11-30 evening).
  useEffect(() => {
    if (auditOpen) void refreshDelivery();
  }, [auditOpen]);
  const deliveryButton = () => React.createElement('button', {
    type: 'button', onClick: openDelivery,
    ...btn({ size: 'xs' }, {  fontWeight: 600 }),
    title: tr('ui.deliver.openTitle'),
    'data-deliver-open': '1',
  }, t('ui.deliver.open'));

  /** A row's target, resolved against the corpus (a stale audit must not mislead). */
  const jumpToAuditTarget = (jump: string) => {
    const target = resolveAuditJump(jump, allRuns, parts);
    if (!target) return;
    if (target.kind === 'run') {
      const run = allRuns.find((r) => r.id === target.runId);
      if (run) { navPickRun(run); setDetailsPane('tab'); }
      return;
    }
    navPickVersion(target.partId, target.versionId);
    setDetailsPane('tab');
  };

  /**
   * U19: the delivery audit is a details-region pane, not a modal. It uses the
   * same host judgement the tool returns and keeps its rows navigable.
   */
  const auditBody = () => React.createElement('div', {
    'data-region-id': 'details.audit',
    'data-details-audit': '1',
    style: { display: 'flex', flexDirection: 'column', gap: 2, padding: 8, minHeight: 0, flex: '1 1 auto' },
  },
    React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 6, borderBottom: `1px solid ${T.divider}` },
    },
      React.createElement('div', { style: { fontSize: 12, fontWeight: 600, color: T.ink, flex: 'none' } }, t('ui.audit.title')),
      audit && React.createElement('span', {
        'data-audit-verdict': audit.verdict,
        style: {
          fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 999,
          color: audit.verdict === 'excluded' ? T.dangerInk : audit.verdict === 'difficult' ? T.warnInk : T.accentInk,
          background: audit.verdict === 'excluded' ? T.dangerSoft : audit.verdict === 'difficult' ? T.warnSoft : T.accentSoft,
        },
      }, audit.judgement ?? audit.verdict),
      React.createElement('span', { style: { flex: 1, minWidth: 0, fontSize: 11, color: T.soft, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
        audit?.summary ?? (auditError ? tr('ui.audit.error', { error: auditError }) : tr('ui.audit.loading'))),
      React.createElement('button', {
        type: 'button', onClick: () => setDetailsPane('tab'), ...btn({ size: 'xs' }), title: tr('ui.audit.close'),
        'data-audit-close': '1',
      }, '✕'),
    ),
    React.createElement('div', { style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '6px 2px', display: 'flex', flexDirection: 'column', gap: 2 } },
      audit && React.createElement('div', { style: { fontSize: 10, fontWeight: 700, color: T.muted, marginTop: 2 } }, t('ui.audit.gaps')),
      ...auditGaps(audit, trKey).map((row, index) => React.createElement('div', {
        key: `gap-${index}`,
        'data-audit-row': row.jump ?? '',
        'data-audit-tone': row.tone,
        onClick: row.jump ? () => jumpToAuditTarget(row.jump!) : undefined,
        style: {
          display: 'flex', alignItems: 'flex-start', gap: 6, padding: '2px 4px', borderRadius: 4,
          cursor: row.jump ? 'pointer' : 'default', fontSize: 11, lineHeight: '16px',
          color: T.ink, background: row.tone === 'blocked' ? T.dangerSoft : row.tone === 'warn' ? T.warnSoft : 'transparent',
        },
      },
        React.createElement('span', {
          style: { flex: 'none', fontWeight: 700, color: row.tone === 'blocked' ? T.dangerInk : row.tone === 'warn' ? T.warnInk : T.soft },
        }, row.tone === 'blocked' ? tr('ui.audit.blocked') : row.tone === 'warn' ? tr('ui.audit.warn') : tr('ui.audit.info')),
        React.createElement('span', { style: { flex: 1, minWidth: 0 } }, row.text),
        row.jump && React.createElement('span', { style: { flex: 'none', color: T.accent, fontSize: 10 } }, tr('ui.audit.jump')),
      )),
      audit && React.createElement('div', { style: { fontSize: 10, fontWeight: 700, color: T.muted, marginTop: 8 } }, t('ui.audit.findings')),
      ...(audit?.findings ?? []).map((finding, index) => React.createElement('div', {
        key: `finding-${index}`,
        'data-audit-finding': finding.code,
        'data-audit-tone': finding.severity,
        style: {
          display: 'flex', alignItems: 'flex-start', gap: 6, padding: '2px 4px', borderRadius: 4,
          fontSize: 11, lineHeight: '16px',
          background: finding.severity === 'blocked' ? T.dangerSoft : finding.severity === 'warn' ? T.warnSoft : 'transparent',
        },
      },
        React.createElement('span', {
          style: { flex: 'none', fontWeight: 700, color: finding.severity === 'blocked' ? T.dangerInk : finding.severity === 'warn' ? T.warnInk : T.soft },
        }, finding.severity),
        React.createElement('span', { style: { flex: 'none', fontFamily: 'ui-monospace, monospace', color: T.soft } }, finding.code),
        React.createElement('span', { style: { flex: 1, minWidth: 0 } }, finding.detail),
      )),
      audit && auditGaps(audit, trKey).length === 0 && React.createElement('div', { style: { fontSize: 11, color: T.soft, padding: 4 } }, tr('ui.audit.nothingPending')),
    ),
    React.createElement('div', {
      style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', paddingTop: 8, borderTop: `1px solid ${T.divider}` },
    },
      React.createElement('span', {
        'data-delivery-state': deliveryState?.receipt
          ? 'delivered'
          : deliveryState?.defer ? 'deferred'
            : deliveryState?.reminder?.escalatedAt ? 'escalated'
              : deliveryState?.verdict === 'ready' ? 'ready' : deliveryState?.present ? 'blocked' : 'none',
        title: deliveryState?.revision ? `revision ${deliveryState.revision}` : undefined,
        style: {
          ...S.hint, fontWeight: 600,
          color: deliveryState?.receipt ? T.soft
            : deliveryState?.reminder?.escalatedAt ? T.dangerInk
              : deliveryState?.defer ? T.warnInk
                : deliveryState?.verdict === 'ready' ? T.soft : T.dangerInk,
        },
      }, !deliveryState?.present
        ? t('ui.deliver.noStatus')
        : deliveryState?.receipt
          ? (deliveryState.receipt.warnings?.length
            ? t('ui.deliver.deliveredWarnings', {
              time: String(deliveryState.receipt.at ?? '').slice(0, 16).replace('T', ' '),
              warnings: String(deliveryState.receipt.warnings.length),
            })
            : t('ui.deliver.delivered', { time: String(deliveryState.receipt.at ?? '').slice(0, 16).replace('T', ' ') }))
          : deliveryState?.defer
            ? t('ui.deliver.deferred', { reason: String(deliveryState.defer.reason ?? '').slice(0, 48) })
            : deliveryState?.reminder?.escalatedAt
              ? t('ui.deliver.escalated')
              : deliveryState?.verdict === 'ready'
                ? (deliveryState.warnings?.length
                  ? t('ui.deliver.readyWarnings', { warnings: String(deliveryState.warnings.length) })
                  : t('ui.deliver.readyNotDelivered'))
                : t('ui.deliver.notDelivered', {
                  gaps: String((deliveryState.blockers?.length ?? 0) + (deliveryState.warnings?.length ?? 0)),
                })),
      React.createElement('button', {
        type: 'button', 'data-deliver-export': 'zip', ...btn({ size: 'xs' }, { fontWeight: 600 }),
        onClick: () => { void downloadExport(withProject('/api/cad/project/export?format=zip')); },
      }, t('ui.deliver.exportZip')),
      React.createElement('button', {
        type: 'button', 'data-deliver-export': 'stl',
        ...btn({ size: 'xs' }),
        disabled: !machine,
        onClick: () => { if (machine) void downloadExport(withProject('/api/cad/project/export?format=stl')); },
      }, t('ui.deliver.exportStl')),
      React.createElement('span', { style: S.hint }, t('ui.deliver.hint')),
    ),
  );

  /**
   * U22: the BOM as a spreadsheet row set. The gaps are stated next to the button
   * because "12 of 16 rows declare a quantity" is the difference between a quote
   * that is right and one that assumed 1.
   */
  const exportBom = () => {
    if (!machine) return;
    const csv = buildBomCsv(machine.nodes.map((node) => ({
      ...node,
      ...(purchaseByNode[node.id] ? { purchaseApproval: purchaseByNode[node.id] } : {}),
    })));
    // UTF-8 BOM for Excel: without it, Chinese headers arrive as mojibake on a
    // Chinese Windows install. It is prepended HERE, not in the pure builder, so
    // scripts and tests see plain UTF-8.
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = bomFileName(machine.name);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /** What the machine physically is, and where its evidence went. */
  const machineOverview = () => React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
    React.createElement('div', { style: { fontSize: 12, fontWeight: 600, color: T.ink } }, machine?.name ?? tr('ui.machine.title')),
    React.createElement('div', { style: S.hint },
      tr('ui.machine.summary', { nodes: machine?.nodes.length ?? 0, parts: machine?.distinctParts ?? 0, runs: machineRuns.length })),
    purchaseCounts && purchaseCounts.total > 0 && React.createElement('div', { style: S.hint },
      tr('ui.machine.purchaseSummary', {
        approved: purchaseCounts.approved,
        total: purchaseCounts.total,
        pending: purchaseCounts.pending,
        rejected: purchaseCounts.rejected,
      })),
    React.createElement('div', { style: S.hint },
      tr('ui.machine.note')),
    React.createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      machine && deliveryButton(),
      machine && React.createElement('button', {
        type: 'button',
        onClick: () => { setDetailsPane('audit'); setDetailsExpanded(true); void refreshAudit(); },
        ...btn({ size: 'xs' }),
        title: tr('ui.audit.openTitle'),
        'data-audit-open': '1',
      }, t('ui.audit.open')),
      machine && React.createElement('button', {
        type: 'button',
        onClick: exportBom,
        ...btn({ size: 'xs' }),
        title: tr('ui.machine.bomTitle', bomGaps(machine.nodes)),
        'data-bom-csv': '1',
      }, t('ui.machine.bom')),
      machine && React.createElement('button', {
        type: 'button', onClick: () => openMachineStage(), ...btn({ size: 'xs' }),
        title: tr('ui.machine.previewTitle'), 'data-machine-preview': '1',
      }, tr('ui.machine.preview')),
      React.createElement('button', {
        type: 'button', onClick: () => setTab('evidence'), ...btn({ size: 'xs' }),
      }, tr('ui.machine.evidenceCta', { count: machineRuns.length })),
    ),
  );

  /**
   * One page for the contract: the CURRENT DECLARATION (assembly.json) and the
   * LATEST CHECK (a run), together. They are the same object viewed as "what
   * should hold" and "what was measured"; two selector entries made the user
   * ask which one they were looking at.
   */
  const machineContract = () => {
    const latest = contractRuns[0] ?? null;
    const ifaces = machine?.interfaces ?? [];
    const line = (key: string, children: React.ReactNode, opts: { muted?: boolean } = {}) =>
      React.createElement('div', {
        key,
        'data-contract-declaration': '1',
        style: {
          display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0,
          padding: '3px 6px', borderBottom: `1px solid ${T.divider}`,
          fontSize: 11, color: opts.muted ? T.muted : T.ink, lineHeight: 1.45,
        },
      }, children);
    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
      React.createElement('div', { style: { fontSize: 12, fontWeight: 600, color: T.ink } }, t('ui.contract.declaration')),
      React.createElement('div', { style: S.hint },
        machine
          ? tr('ui.contract.declarationMeta', {
            interfaces: machine.contract.interfaces,
            tolerated: machine.contract.withTolerance,
          })
          : t('ui.contract.noDeclaration')),
      ifaces.length === 0
        ? React.createElement('div', { style: S.hint }, t('ui.contract.declarationEmpty'))
        : React.createElement('div', {
          style: { display: 'flex', flexDirection: 'column', maxHeight: 260, overflowY: 'auto', borderTop: `1px solid ${T.divider}` },
        }, ...ifaces.map((it, i) => line(`iface-${it.id}-${i}`,
          React.createElement(React.Fragment, null,
            React.createElement('span', { style: { flex: 'none', fontWeight: 600, minWidth: 22 } }, it.id),
            React.createElement('span', {
              style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
              title: it.note ?? '',
            }, `${it.a || '?'} ↔ ${it.b || '?'}`),
            React.createElement('span', { style: { flex: 'none', color: T.muted, fontSize: 10 } },
              [it.type, it.severity].filter(Boolean).join(' · ')),
            React.createElement('span', {
              style: { flex: 'none', color: T.soft, fontSize: 10 },
              title: it.nominal?.quantity ? tr('ui.contract.ifaceNominal', {
                quantity: it.nominal.quantity,
                value: it.nominal.value ?? 0,
              }) : '',
            }, it.tolerance
              ? tr('ui.contract.ifaceTolerance', { min: it.tolerance.min, max: it.tolerance.max })
              : t('ui.contract.noTolerance')),
          )))),
      React.createElement('div', { style: { height: 1, background: T.border, margin: '2px 0' } }),
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
        React.createElement('span', { style: { fontSize: 12, fontWeight: 600, color: T.ink } }, t('ui.contract.latestCheck')),
        latest && React.createElement('span', { style: { fontSize: 10, color: T.muted } },
          `${latest.id} · ${fmtTime(latest.timestamp)}`),
      ),
      latest
        ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
          statusGlyph(latest.status),
          React.createElement('span', {
            style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11, color: T.soft },
            title: latest.summary,
          }, latest.summary || runTitle(latest)),
          React.createElement('button', {
            type: 'button', 'data-contract-latest': '1', onClick: () => navPickRun(latest),
            ...btn({ size: 'xs' }, { flex: 'none' }),
          }, t('ui.contract.openRun')),
        )
        : React.createElement('div', { style: S.hint }, t('ui.contract.noCheck')),
      contractRuns.length > 1 && React.createElement('button', {
        type: 'button',
        onClick: () => { setKind('machine'); setRecordId(null); setTab('evidence'); setEvidenceFilter('contract'); },
        ...btn({ size: 'xs' }, { alignSelf: 'flex-start' }),
      }, tr('ui.contract.history', { count: contractRuns.length })),
    );
  };

  /**
   * Whole-project downloads. They are deliberately separate from the per-version
   * row above: one answers "give me this revision", these answer "give me the
   * project". The ZIP carries every part STL + assembly/assembly.json + README
   * (+ a placed assembly.stl); the single STL is the assembly at its declared
   * placements, multi-shell on purpose (no boolean union).
   */
  const projectExportButtons = () => [
    deliveryButton(),
    React.createElement('button', {
      key: 'project-zip', type: 'button', ...btn({ size: 'xs' }),
      title: t('panel.projectZipTitle'),
      onClick: () => { void downloadExport(withProject('/api/cad/project/export?format=zip')); },
    }, t('panel.projectZip')),
    React.createElement('button', {
      key: 'project-stl', type: 'button',
      // Disabled styling lives in the class (`[disabled]`), not in a second object.
      ...btn({ size: 'xs' }),
      disabled: !machine,
      title: machine
        ? t('panel.projectStlTitle')
        : t('panel.projectStlNoAssembly'),
      onClick: () => { if (machine) void downloadExport(withProject('/api/cad/project/export?format=stl')); },
    }, t('panel.projectStl')),
    React.createElement('span', { key: 'project-hint', style: S.hint },
      machine ? t('panel.projectHintWithAssembly') : t('panel.projectHintNoAssembly')),
  ];

  const projectExportRow = () => React.createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    React.createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      ...projectExportButtons(),
      machine && React.createElement('button', {
        key: 'project-bom', type: 'button', ...btn({ size: 'xs' }),
        title: t('ui.machine.bomTitle'),
        'data-bom-csv': '1',
        onClick: exportBom,
      }, t('ui.machine.bom'))),
    React.createElement('span', { style: S.hint },
      t('panel.projectStlNote')),
  );

  const exportRow = () => React.createElement(
    'div',
    { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
    ...['stl', '3mf', 'obj', 'off', 'wrl'].map((fmt) => React.createElement('button', {
      key: fmt, type: 'button', ...btn({ size: 'xs' }),
      title: version ? t('panel.exportGeometryTitle', { name: `${currentPart?.name ?? 'model'}_${version.id}.${fmt}` }) : t('panel.exportGeometry'),
      onClick: () => { if (version) void downloadExport(withProject(`/api/cad/export?v=${version.id}&format=${fmt}`)); },
    }, fmt.toUpperCase())),
    React.createElement('span', { style: S.hint }, t('panel.exportGeometry')),
  );

  /**
   * Register the selected workspace file as a version through the SAME door the
   * `import_part` tool uses (`/api/cad/import`, "manual-initiation path ②"), then
   * let the poll select it. The panel never writes a version itself.
   */
  const importFileAsVersion = async () => {
    const target = fileSubject.trim();
    if (!target) { setImportMsg(tr('ui.unreg.selectFirst')); return; }
    setImportBusy(true);
    setImportMsg(null);
    try {
      if (!workspaceCwd) { setImportMsg(tr('ui.unreg.noProject')); setImportBusy(false); return; }
      const req = buildImportStlRequest({
        project: workspaceCwd,
        file: target,
        unit: importUnit,
        part: importPart.trim() || undefined,
        allowNonSolid: importNonSolid,
        depthMm: Number(importDepth) > 0 ? Number(importDepth) : undefined,
      });
      const res = await fetch(req.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(String(data?.error ?? `HTTP ${res.status}`));
      pendingFocusRef.current = typeof data?.versionId === 'string' ? data.versionId : null;
      setImportMsg(tr('ui.unreg.registered', { version: data?.versionId ?? '' }));
      refresh();
      refreshUnregistered();
    } catch (e) {
      setImportMsg(tr('ui.unreg.failed', { error: String((e as Error)?.message ?? e) }));
    } finally {
      setImportBusy(false);
    }
  };

  /** The 未登记 sheet: file facts, then the declarations only a human can make. */
  const unregisteredBody = (): React.ReactNode => {
    const row = unregistered.find((f) => f.path === fileSubject) ?? null;
    const kids: React.ReactNode[] = [
      React.createElement('div', { style: { ...S.caption, color: T.warnInk } }, tr('ui.unreg.badge')),
      React.createElement('div', { style: { fontSize: 11, color: T.muted, lineHeight: 1.5 } },
        tr('ui.unreg.desc')),
      React.createElement('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
        React.createElement('button', { type: 'button', onClick: refreshUnregistered, ...btn({ size: 'xs' }) }, tr('ui.unreg.refresh')),
        React.createElement('button', {
          type: 'button',
          onClick: () => {
            if (!workspaceCwd) { setError(tr('ui.unreg.noProjectPath')); return; }
            setFileOpen(true);
          },
          ...btn({ size: 'xs' }),
        }, tr('ui.unreg.importPath')),
        React.createElement('span', { style: { fontSize: 11, color: T.muted } }, tr('ui.unreg.files', { count: unregistered.length }))),
    ];
    if (unregError) kids.push(React.createElement('div', { style: { fontSize: 11, color: T.danger } }, tr('ui.unreg.scanFailed', { error: unregError })));
    if (!fileSubject) {
      kids.push(React.createElement('div', { style: S.hint }, unregistered.length
        ? tr('ui.unreg.pick')
        : tr('ui.unreg.empty')));
      return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } }, ...kids);
    }
    kids.push(React.createElement('div', {
      style: { fontFamily: 'ui-monospace, monospace', fontSize: 11, wordBreak: 'break-all' },
    }, fileSubject));
    if (row) {
      kids.push(React.createElement('div', {
        style: { fontSize: 11, color: row.severity === 'blocked' ? T.danger : T.warnInk },
      }, `${row.severity === 'blocked' ? tr('ui.unreg.newer') : tr('ui.unreg.older')} · ${row.format.toUpperCase()} · ` +
         `${fmtBytes(row.bytes)} · ${fmtTime(row.modified)}`));
    }
    if (fileMeta) {
      kids.push(React.createElement('div', { style: { fontSize: 11, color: T.soft } },
        `${fileMeta.solid ? tr('ui.unreg.solid') : tr('ui.unreg.openShells', { count: fileMeta.shells })} · ` +
        tr(fileMeta.unitsMm ? 'ui.unreg.unitsMm' : 'ui.unreg.unitsUnknown')));
      for (const w of fileMeta.warnings.slice(0, 3)) {
        kids.push(React.createElement('div', { key: w, style: { fontSize: 11, color: T.warnInk } }, w));
      }
    }
    if (row && !row.previewable) {
      kids.push(React.createElement('div', { style: S.hint },
        tr('ui.unreg.dxf')));
    }
    kids.push(React.createElement('div', {
      style: { display: 'flex', flexDirection: 'column', gap: 4, borderTop: `1px solid ${T.edge}`, paddingTop: 6 },
    },
      React.createElement('div', { style: { fontSize: 11, fontWeight: 600 } }, tr('ui.unreg.form')),
      React.createElement('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
        React.createElement('input', {
          value: importPart, placeholder: tr('ui.unreg.name', { name: partNameFromPath(fileSubject) }),
          'aria-label': tr('ui.unreg.nameLabel'), onChange: (e: any) => setImportPart(e.target.value),
          style: { ...fieldStyle, flex: '1 1 110px' },
        }),
        React.createElement('select', {
          value: importUnit, 'aria-label': tr('ui.unreg.unitLabel'),
          onChange: (e: any) => setImportUnit(e.target.value as ImportUnit),
          style: { ...fieldStyle, flex: '0 0 86px' },
        }, ...IMPORT_UNITS.map((u) => React.createElement('option', { key: u.id, value: u.id }, u.label))),
        row?.format === 'dxf' && React.createElement('input', {
          value: importDepth, placeholder: tr('ui.unreg.depth'), 'aria-label': tr('ui.unreg.depthLabel'),
          onChange: (e: any) => setImportDepth(e.target.value),
          style: { ...fieldStyle, flex: '0 0 76px' },
        }),
      ),
      React.createElement('label', { style: { fontSize: 11, color: T.soft } },
        React.createElement('input', {
          type: 'checkbox', checked: importNonSolid,
          onChange: (e: any) => setImportNonSolid(Boolean(e.target.checked)),
        }),
        tr('ui.unreg.keepOpen')),
      React.createElement('button', {
        type: 'button', disabled: importBusy, onClick: () => void importFileAsVersion(),
        ...btn({ size: 'xs' }, {  alignSelf: 'flex-start' }),
      }, importBusy ? tr('ui.unreg.importing') : tr('ui.unreg.import')),
      importMsg && React.createElement('div', {
        style: { fontSize: 11, color: importMsg.startsWith(tr('ui.import.failed')) ? T.danger : T.okInk },
      }, importMsg),
    ));
    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } }, ...kids);
  };

  /**
   * Every simulation run, newest first, described below the viewport.
   *
   * This is a description list, NOT a selector: clicking a row must not change
   * the viewport subject. The top bar owns the one simulation-run selector;
   * the navigator's 仿真 section opens the same runs as pages.
   */
  const replayBody = (list: RunProduct[], whole: boolean) => React.createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
    React.createElement('div', { style: S.hint }, tr('ui.replay.note', { count: list.length })),
    React.createElement('div', { style: S.hint }, tr('ui.sim.rule', { total: geometryVersionIds.length })),
    list.length === 0
      ? React.createElement('div', { style: S.hint },
        tr(whole ? 'ui.sim.emptyWhole' : 'ui.sim.emptyFunctional', { total: geometryVersionIds.length }))
      : list.map((r) => React.createElement('div', {
        key: r.id,
        'data-replay-run': r.id,
        'data-sim-coverage': `${simCoverageOf(r).covered}/${simCoverageOf(r).total}`,
        'data-on': recordId === r.id ? '1' : undefined,
        title: r.summary,
        style: {
          display: 'flex', alignItems: 'baseline', gap: 6, width: '100%',
          boxSizing: 'border-box', minHeight: 25, padding: '4px 8px',
          border: `1px solid ${T.line}`, borderRadius: 6,
          background: recordId === r.id ? T.accentSoft : T.plate,
          color: T.ink, fontSize: 12,
        },
      },
        statusGlyph(r.status),
        React.createElement('span', {
          style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, `${r.id} · ${runTitle(r)}`),
        React.createElement('span', {
          style: { flex: 'none', color: simCoverageOf(r).complete ? T.okInk : T.infoInk, fontSize: 11, fontWeight: 600 },
        }, coverageLabel(r)),
        React.createElement('span', {
          style: { flex: 'none', maxWidth: '35%', color: T.muted, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, r.summary),
      )),
  );

  /** A compact key/value row shared by the relation views. */
  const relationRow = (key: string, ...children: React.ReactNode[]) => React.createElement('div', {
    key,
    style: {
      display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0,
      padding: '2px 0', borderBottom: `1px solid ${T.divider}`,
      fontSize: 11, lineHeight: 1.45, color: T.ink,
    },
  }, ...children);

  /** The version/run list shown under 关系 for a run context. */
  const runRelations = () => {
    if (!run) return React.createElement('div', { style: S.hint }, t('ui.relations.noRun'));
    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
      React.createElement('div', { style: S.hint }, t('ui.relations.runSources')),
      sourceVersionChips(run),
    );
  };

  /** How the selected part sits in the machine: its nodes, hosts and declared interfaces. */
  const partRelations = () => {
    if (!currentPart) return React.createElement('div', { style: S.hint }, t('ui.relations.noPart'));
    if (!machine) return React.createElement('div', { style: S.hint }, t('ui.relations.noMachine'));
    const nodes = machine.nodes.filter((n) => n.part === currentPart.name);
    if (nodes.length === 0) return React.createElement('div', { style: S.hint }, t('ui.relations.notInMachine'));
    const nodeIds = new Set(nodes.map((n) => n.id));
    const endpoint = (s: string) => s.split('.')[0] ?? s;
    const ifaces = machine.interfaces.filter((it) => nodeIds.has(endpoint(it.a)) || nodeIds.has(endpoint(it.b)));
    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
      React.createElement('div', { style: { fontSize: 11, fontWeight: 600, color: T.ink } }, t('ui.relations.nodes')),
      ...nodes.map((n) => relationRow(`node-${n.id}`,
        React.createElement('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
          `${n.id} · ${n.part}`),
        React.createElement('span', { style: { flex: 'none', color: T.muted, fontSize: 10 } },
          n.version ?? t('ui.relations.versionMissing')),
        n.attachedTo && React.createElement('span', { style: { flex: 'none', color: T.muted, fontSize: 10 } },
          t('ui.relations.attachedTo', { host: n.attachedTo })),
      )),
      React.createElement('div', { style: { fontSize: 11, fontWeight: 600, color: T.ink, marginTop: 2 } }, t('ui.relations.interfaces')),
      ifaces.length === 0
        ? React.createElement('div', { style: S.hint }, t('ui.relations.noInterfaces'))
        : React.createElement('div', { style: { display: 'flex', flexDirection: 'column' } },
          ...ifaces.map((it) => relationRow(`iface-${it.id}`,
            React.createElement('span', { style: { flex: 'none', fontWeight: 600, minWidth: 26 } }, it.id),
            React.createElement('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: it.note ?? '' },
              `${it.a} ↔ ${it.b}`),
            React.createElement('span', { style: { flex: 'none', color: T.muted, fontSize: 10 } },
              [it.type, it.severity].filter(Boolean).join(' · ')),
            it.tolerance && React.createElement('span', { style: { flex: 'none', color: T.soft, fontSize: 10 } },
              reqText({ min: it.tolerance.min, max: it.tolerance.max })),
          )),
        ),
    );
  };

  /** The machine's relation view: the declared contract plus the node/host map. */
  const machineRelations = () => React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    machineContract(),
    React.createElement('div', { style: { fontSize: 11, fontWeight: 600, color: T.ink, marginTop: 2 } }, t('ui.relations.nodes')),
    ...(machine?.nodes ?? []).map((n) => relationRow(`machine-node-${n.id}`,
      React.createElement('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
        `${n.id} · ${n.part}`),
      React.createElement('span', { style: { flex: 'none', color: T.muted, fontSize: 10 } },
        n.version ?? t('ui.relations.versionMissing')),
      n.attachedTo && React.createElement('span', { style: { flex: 'none', color: T.muted, fontSize: 10 } },
        t('ui.relations.attachedTo', { host: n.attachedTo })),
    )),
  );

  const runReportSection = () => {
    if (!run) return null;
    const body = runReportBody(run);
    const notice = run.staleVersionIds?.length
      ? React.createElement('div', {
        style: { background: T.warnWash, border: `1px solid ${T.warn}`,
          borderRadius: 6, padding: '4px 8px', fontSize: 12, fontWeight: 600,
          color: T.warnInk, marginBottom: 4 },
      }, tr('ui.run.staleBanner', { versions: run.staleVersionIds.join(', ') }))
      : null;
    return React.createElement('div', null, notice, body);
  };

  const runGeometrySection = () => run
    ? React.createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      ...run.parts.map((name) => React.createElement('button', {
        key: name, type: 'button', ...btn({ size: 'xs' }),
        title: tr('ui.download.title', { name: `${run.id}_${name}.stl` }),
        onClick: () => { window.location.href = withProject(`/api/cad/run/stl?id=${run.id}&part=${encodeURIComponent(name)}`); },
      }, `${name}.stl`)))
    : null;

  const startPlaybackExport = async (format: 'gif' | 'webm') => {
    const api = playbackExportRef.current;
    if (!api || (stageRun && api.runId !== stageRun.id)) {
      setAnimationExportError(tr('ui.export.animationUnavailable'));
      return;
    }
    setAnimationExportError(null);
    setAnimationExporting({ done: 0, total: 1 });
    try {
      await api.exportFormat(format, (done, total) => setAnimationExporting({ done, total }));
    } catch (e) {
      setAnimationExportError(String((e as Error)?.message ?? e));
    } finally {
      setAnimationExporting(null);
    }
  };

  // GIF/WebM moved out of the viewport function bar into the fixed 导出 tab
  // (2026-12-20): the stage is for viewing; export is a detail-pane action.
  const playbackAnimationExportSection = () => {
    if (!stageRun || !stageRun.hasGeometry
      || (stageRun.kind !== 'motion' && stageRun.kind !== 'physics')) return null;
    const busy = Boolean(animationExporting);
    return React.createElement('div', {
      'data-export-animation': '1',
      style: { display: 'flex', flexDirection: 'column', gap: 6 },
    },
      React.createElement('div', { style: { fontSize: 12, fontWeight: 600, color: T.ink } },
        tr('ui.export.animation')),
      React.createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
        React.createElement('select', {
          'data-export-format-select': '1',
          value: animationExportFormat,
          disabled: busy,
          title: tr('action.export.menu.title'),
          'aria-label': tr('ui.export.animation'),
          onChange: (e: any) => setAnimationExportFormat(e.target.value === 'webm' ? 'webm' : 'gif'),
          style: { ...S.select, flex: '0 1 120px', minWidth: 80, height: 24, fontSize: 11 },
        },
          React.createElement('option', { value: 'gif' }, tr('action.export.gif.option')),
          React.createElement('option', { value: 'webm' }, tr('action.export.webm.option')),
        ),
        React.createElement('button', {
          type: 'button', 'data-export-run': '1', disabled: busy,
          title: tr('action.export.menu.title'),
          onClick: () => { void startPlaybackExport(animationExportFormat); },
          ...btn({ size: 'xs' }),
        }, busy ? `${animationExporting!.done}/${animationExporting!.total}` : tr('ui.tab.export')),
      ),
      React.createElement('span', { style: S.hint }, tr('ui.export.animationHint')),
      animationExportError && React.createElement('div', {
        'data-export-error': '1', style: { fontSize: 11, color: T.danger },
      }, animationExportError),
    );
  };

  const runExportSection = () => {
    const geometry = run && run.parts.length > 0 ? runGeometrySection() : null;
    const animation = playbackAnimationExportSection();
    if (!geometry && !animation) return null;
    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      geometry, animation);
  };

  const machineExportSection = () => {
    const animation = playbackAnimationExportSection();
    return animation
      ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, projectExportRow(), animation)
      : projectExportRow();
  };

  const sectionBody = (id: string): React.ReactNode => {
    if (kind === 'unregistered') return unregisteredBody();
    // The machine's own page: these must be answered BEFORE the generic overview,
    // which would otherwise render the selected run's card as "the machine".
    if (kind === 'machine' && id === 'overview') return machineOverview();
    if (kind === 'machine' && (id === 'relations' || id === 'contract')) return machineRelations();
    if (kind === 'machine' && id === 'evidence') {
      if (machineView === 'replay') return replayBody(functionalSimRuns, false);
      if (machineView === 'wholeSim') return replayBody(wholeMachineSimRuns, true);
      return evidenceBody('machine');
    }
    if (kind === 'machine' && id === 'replay') {
      return machineView === 'wholeSim' ? replayBody(wholeMachineSimRuns, true) : replayBody(functionalSimRuns, false);
    }
    if (kind === 'machine' && id === 'export') return machineExportSection();
    if (id === 'tray') return trayBody();
    if (id === 'help') return helpBody();
    if (run && id === 'relations') return runRelations();
    if (run && (id === 'evidence' || id === 'report')) return runReportSection();
    if (run && (id === 'export' || id === 'geometry')) return runExportSection();
    if (id === 'relations' && kind === 'part') return partRelations();
    if (id === 'overview') {
      return React.createElement(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        React.createElement('div', { style: S.caption, title: version?.title ?? run?.title },
          version ? version.title : run ? `${runTitle(run)} · ${fmtTime(run.timestamp)}` : ''),
        record && React.createElement('div', {
          style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: verdictColor(verdict) },
        }, judgementGlyph(verdict), verdictWord(verdict ?? (run ? 'unjudged' : 'draft'))),
        spec && React.createElement('div', { style: { fontSize: 11, color: T.soft } },
          tr('ui.spec.size', { size: spec.size.map((v) => v.toFixed(1)).join(' × '), triangles: spec.triangles })),
        currentPartMaterial.length > 0 && React.createElement('div', { style: { fontSize: 11, color: T.soft } },
          tr('ui.relations.materialValue', { value: currentPartMaterial.join(' / ') })),
        currentPartProcess.length > 0 && React.createElement('div', { style: { fontSize: 11, color: T.soft } },
          tr('ui.relations.processValue', { value: currentPartProcess.join(' / ') })),
        version?.source === 'imported' && React.createElement('div', { style: { fontSize: 11, color: T.soft } },
          tr('ui.imported.from', { origin: version.origin ?? 'external file' }),
          version.solid === false && React.createElement('span', { style: { color: T.danger } },
            tr('ui.imported.nonSolid'))),
        // A merged body expires with its inputs, and that is worth a line: it looks like a
        // normal version until you know which revisions it was built from (FIX-C5).
        version?.source === 'merged' && React.createElement('div', { style: { fontSize: 11, color: T.soft } },
          (version.staleMergedInputs?.length ?? 0) > 0
            ? React.createElement('span', { style: { color: T.danger } },
              tr('ui.merged.stale', { inputs: version.staleMergedInputs!.join(', ') }))
            : tr('ui.merged.fresh')),
        run && sourceVersionChips(run),
        // A brand-new project has no parts at all — this is the one place a
        // human can start from THEIR file without an agent turn. Kept in the
        // body (not the bar): the bar is about which product you are browsing.
        React.createElement('button', {
          type: 'button',
          onClick: () => { setKind('unregistered'); setRecordId(null); refreshUnregistered(); },
          title: tr('ui.unreg.previewTitle'),
          ...btn({ size: 'xs' }, {  alignSelf: 'flex-start' }),
        }, t('panel.unregistered')),
        React.createElement('button', {
          type: 'button', onClick: () => setTab('help'), ...btn({ size: 'xs' }, {  alignSelf: 'flex-start' }),
        }, t('panel.help')),
        !record && React.createElement('div', { style: S.hint },
          parts.length === 0
            ? t('panel.noParts', { project: projectLabel })
            : t('panel.noRecords')),
      );
    }
    if (id === 'evidence' && version) return evidenceBody('part');
    if (id === 'runs') return evidenceBody('part'); // legacy deep state → the merged view
    if (id === 'export' && version) return exportRow();
    if (id === 'report' && run) {
      const body = runReportBody(run);
      const notice = run.staleVersionIds?.length
        ? React.createElement('div', {
            style: { background: T.warnWash, border: `1px solid ${T.warn}`,
                     borderRadius: 6, padding: '4px 8px', fontSize: 12, fontWeight: 600,
                     color: T.warnInk, marginBottom: 4 },
          }, tr('ui.run.staleBanner', { versions: run.staleVersionIds.join(', ') }))
        : null;
      return React.createElement('div', null, notice, body);
    }
    if (id === 'geometry' && run) {
      return React.createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        ...run.parts.map((name) => React.createElement('button', {
          key: name, type: 'button', ...btn({ size: 'xs' }),
          title: tr('ui.download.title', { name: `${run.id}_${name}.stl` }),
          onClick: () => { window.location.href = withProject(`/api/cad/run/stl?id=${run.id}&part=${encodeURIComponent(name)}`); },
        }, `${name}.stl`)));
    }
    return null;
  };

  // ── the viewport ground picker ──
  // Rendered THROUGH the overlay, so it lives in the viewport's own coordinate
  // space — the same corner as 视图 / 背景 / 对比, one control group — instead of
  // being positioned from the panel (whose top region is the browse row, which
  // is how a first attempt landed on the 零件/记录 selectors).
  // The viewport's tool column is shared (ViewportToolRail); the stale banner
  // sits at the very top, so the rail starts below it.
  const staleBanner = Boolean(version && latestVersionId && version.id !== latestVersionId);
  /**
   * A playback run needs a viewport floor so its 3D canvas never collapses at
   * narrow docks. The contract bench is included because clicking 装配 must not
   * resize the viewport under the parts: the assembly player's fixed-height
   * transport bar sits BELOW the canvas, and the bench reserves the same band
   * with a hint, so both canvases have the same box. Taking the floor from the
   * details area (which scrolls) keeps the canvas readable even at 380/320px.
   */
  const playbackRun = Boolean(contractAssemblyVisible || contractBenchVisible || (stageRun && stageRun.hasGeometry
    && ['motion', 'physics', 'fluid', 'assembly'].includes(stageRun.kind)));
  const viewportStyle: React.CSSProperties = {
    ...S.stage,
    display: 'flex', flexDirection: 'column',
    ...(playbackRun ? { minHeight: 'clamp(360px, 70vh, 550px)' } : {}),
    // Explicit user expansion: the details take the slack and the viewport
    // yields down to its floor; content changes still never resize it.
    ...(detailsExpanded ? { flex: '0 0 120px' } : {}),
  };
  const stageStyle: React.CSSProperties = {
    position: 'relative', width: '100%', flex: '1 1 auto', minHeight: 0,
    overflow: 'hidden', background: T.stage,
  };
  const detailsRegionStyle: React.CSSProperties = {
    flex: detailsExpanded ? '1 1 auto' : `0 100 ${26 + stageBody}px`,
    minHeight: 26 + 27,
    display: 'flex', flexDirection: 'column', minWidth: 0,
  };

  // Per-box delete controls: each committed box owns a small × at the inside
  // corner nearest the pointer-up position — clearing one box happens where the
  // hand ended instead of in the row under the viewport. They sit above the
  // annotation capture layer (z-index 5) so they stay clickable while drawing.
  const annotationControls = meshSource
    ? annotations.map((r, i) => {
      const at = annotationDeleteCorner(r, r.release);
      return React.createElement('button', {
        key: `ann-delete-${i}`,
        type: 'button',
        'data-annot-delete': String(i),
        title: tr('ui.annot.remove'),
        'aria-label': tr('ui.annot.remove'),
        onClick: () => setAnnotations((a) => a.filter((_, j) => j !== i)),
        ...btn({ variant: 'chip', size: 'xxs' }, {
          position: 'absolute',
          left: `${at.left}px`,
          top: `${at.top}px`,
          width: ANNOTATION_DELETE_PX,
          height: ANNOTATION_DELETE_PX,
          minWidth: 0,
          padding: 0,
          borderRadius: '50%',
          fontWeight: 700,
          color: r.color,
          border: `1px solid ${r.color}`,
          background: T.plate,
          boxShadow: T.shadowSm,
          pointerEvents: 'auto',
          zIndex: 6,
        }),
      }, annotationDeleteIcon());
    })
    : [];

  // Section controls used to be the last flex item of the 25px feedback row.
  // At 380 they were competing with 撤销/清除标注 and the hint, and the row
  // clipped its own controls. They now live in a small panel inside the
  // viewport, next to the 剖切 chip: the feedback row keeps the MODE
  // instruction, the panel keeps the MODE CONTROLS, and neither can starve the
  // other. Absolute, so opening the cut never changes the viewport's height
  // (which would re-fit the camera and move the model — the old layout bug).
  const sectionBar = !machineStageActive && version && section
    ? React.createElement('div', {
      'data-section-panel': '',
      role: 'group',
      'aria-label': tr('ui.tool.section'),
      style: {
        position: 'absolute', left: 78, top: staleBanner ? 34 : 6, zIndex: 9,
        width: 'min(200px, calc(100% - 146px))',
        display: 'flex', flexDirection: 'column', gap: 4, padding: '5px 6px',
        background: T.plate, border: `1px solid ${T.line}`, borderRadius: 8,
        boxShadow: T.shadowSm, pointerEvents: 'auto', fontSize: 11,
      },
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 } },
        React.createElement('button', {
          type: 'button',
          onClick: () => {
            if (sectionMode === 'axis') {
              setSectionMode('view');
              setSectionKeepNegative(false);
              const camera = cameraRef.current;
              if (camera) setSectionViewNormal(viewNormalFromCamera(camera));
            } else {
              setSectionMode('axis');
              setSectionKeepNegative(true);
            }
          },
          'data-section-mode': sectionMode,
          title: tr(sectionMode === 'axis' ? 'ui.section.modeAxisTitle' : 'ui.section.modeViewTitle'),
          'aria-label': tr('ui.section.mode'),
          ...btn({ size: 'xs' }, {
            flex: 'none',
            color: sectionMode === 'view' ? T.accentSolid : undefined,
            borderColor: sectionMode === 'view' ? T.accentSolid : undefined,
          }),
        }, tr(sectionMode === 'axis' ? 'ui.section.modeAxis' : 'ui.section.modeView')),
        sectionMode === 'axis'
          ? React.createElement('select', {
            value: sectionAxis,
            onChange: (e: any) => setSectionAxis(e.target.value),
            'aria-label': t('ui.section.axis'),
            title: t('ui.section.axisTitle'),
            style: { fontSize: 11, height: 20, flex: 'none', padding: '0 2px', border: `1px solid ${T.line}`, borderRadius: 4 },
          }, ...(['x', 'y', 'z'] as const).map((a) => React.createElement('option', { key: a, value: a }, a)))
          : React.createElement('button', {
            type: 'button',
            'data-section-realign': '1',
            title: tr('ui.section.realignTitle'),
            onClick: () => {
              const camera = cameraRef.current;
              if (camera) setSectionViewNormal(viewNormalFromCamera(camera));
              setHint(tr('ui.section.realigned'));
            },
            ...btn({ size: 'xs' }, { flex: 'none', fontSize: 10 }),
          }, tr('ui.section.realign')),
        React.createElement('span', {
          style: { fontSize: 11, color: T.clip, flex: 'none', marginLeft: 'auto' },
        }, `${(sectionPos * 100).toFixed(0)}%`),
      ),
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 } },
        React.createElement('input', {
          type: 'range', min: 0, max: 1, step: 0.01, value: sectionPos,
          'data-section-depth': '',
          'aria-label': t('ui.section.position'),
          title: t('ui.section.positionTitle'),
          onChange: (e: any) => setSectionPos(Number(e.target.value)),
          style: { flex: '1 1 auto', minWidth: 0, height: 18 },
        }),
        React.createElement('button', {
          type: 'button',
          onClick: () => setSectionKeepNegative((value) => !value),
          'data-section-flip': sectionKeepNegative ? 'keep' : 'cut',
          title: tr('ui.section.flipTitle'),
          'aria-label': tr('ui.section.flip'),
          ...btn({ size: 'xs' }, { flex: 'none' }),
        }, tr(sectionKeepNegative ? 'ui.section.flipKeep' : 'ui.section.flipCut')),
      ),
    )
    : null;

  // Transient results are a toast, not a fourth standing status surface: it
  // floats (no layout height), auto-dismisses, and never edits the feedback
  // row's mode instruction. `aria-live` is the only announcement a screen
  // reader needs for "copied"/"re-run started".
  const toastTone = toast?.tone === 'error'
    ? { background: T.dangerSoft, borderColor: T.dangerLine, color: T.dangerText }
    : toast?.tone === 'warn'
      ? { background: T.warnSoft, borderColor: T.warnLine, color: T.warnInk }
      : { background: T.plate, borderColor: T.line, color: T.ink };

  // Un-touched, the comparison follows the context: an old version opens WITH it
  // (that is why you opened an old version), the latest opens without it.
  const compareActive = compareOn ?? staleBanner;

  // The comparison toggle sits under 背景: same corner, same pill. It names the
  // version it compares against, because "对比" alone does not say WHAT with.
  // U11 view menu: one corner button with named views, projection/ground
  // settings and 复原. It now lives in the shared ViewportRightRail so the part
  // viewport and the machine/playback views use the same trigger and dismissal
  // behaviour; this panel only supplies the part-specific handlers.

  // The merged 复原: the old corner chip's behaviour — camera back to the initial
  // framing AND a clean slate for the view-bound markup — now reached through the
  // menu. One function, so the menu item cannot drift from what the chip did.
  const resetView = () => {
    versionResetRef.current?.();
    cancelAnnotDrag();
    setAnnotations([]);
    setMeasure(null);
    setThick(null);
    setAnnotateMode(false);
    setMeasureMode(false);
    setThickMode(false);
    setSection(false);
    setSectionPos(0.5);
    setSectionMode('view');
    setSectionViewNormal([0, 0, -1]);
    setSectionKeepNegative(false);
    setHint(tr('ui.restore.hint'));
  };

  const chooseGroundMode = (mode: GroundMode) => {
    setGroundMode(mode);
    try { localStorage.setItem('cad.viewportGround', mode); } catch { /* private mode */ }
  };
  const toggleGroundGrid = () => setGroundGridOn((v) => {
    try { localStorage.setItem('cad.viewportGrid', v ? '0' : '1'); } catch { /* private mode */ }
    return !v;
  });
  const toggleEdges = () => setEdgesOn((v) => {
    try { localStorage.setItem('cad.viewportEdges', v ? '0' : '1'); } catch { /* private mode */ }
    return !v;
  });

  const ghostToggle = !machineStageActive && version && ghostVersionId && !glError
    ? React.createElement('button', {
      type: 'button',
      'data-compare-toggle': '',
      'aria-label': tr('ui.compare.aria'),
      title: compareActive
        ? tr('ui.compare.onTitle', { current: version.id, ghost: ghostVersionId })
        : tr('ui.compare.offTitle', { current: version.id, ghost: ghostVersionId }),
      onClick: () => setCompareOn(!compareActive),
      ...btn(
        { variant: 'chip', size: 'xs', on: compareActive, accent: T.compare },
        { pointerEvents: 'auto' },
      ),
    }, `${compareActive ? '◫' : '▢'} ${tr('ui.compare.label')} ${ghostVersionId}`)
    : null;

  // Recomputed every render (the panel re-renders each poll), so a preset that
  // lands late — or a session switch — updates the banner without extra wiring.
  const notice = cadMissingToolsNotice(cadScope, currentSessionPreset(), currentSessionBlank());
  const envNotice = environmentNotice(cadScope);

  /**
   * Which project the empty state is empty IN.
   *
   * "No parts" and "I am reading the wrong directory" look identical otherwise
   * — and that ambiguity is how a project-scoping bug reads as "nothing here
   * yet". Naming the corpus costs one line and removes the guesswork.
   */
  const projectLabel = (() => {
    const cwd = currentProject();
    if (!cwd) return tr('ui.project.suffixNone');
    const name = cwd.replace(/\/+$/, '').split('/').pop() || cwd;
    return tr('ui.project.suffix', { name });
  })();

  // ── the navigator: one overlay, every entry point ──────────────────────────
  // The old row made 类别 a PRECONDITION: you declared what KIND of thing you were
  // looking for before you could see anything, and the same object appeared under
  // a different bucket depending on who made it. Here those buckets are SECTIONS
  // of one searchable list, and the breadcrumb above is where you landed — not
  // something you had to choose first.
  const navFilter = (text: string): boolean => {
    const q = navQuery.trim().toLowerCase();
    return !q || text.toLowerCase().includes(q);
  };
  const navClose = () => { setNavOpen(false); setNavQuery(''); setRunFilter('all'); };
  const navPickPart = (id: string) => {
    muteAttention();
    setMachineStage(false);
    setRecent(pushRecent(id));
    setKind('part');
    setSubjectId(id);
    // A part address means "its newest revision", so resolve it HERE instead of
    // leaving the record null for the landing effect. That effect is keyed on the
    // record list, and picking the part already on screen changes nothing it can
    // observe — the viewport then stayed empty ("该零件还没有记录") even though the
    // part had versions. The MRU restore (`cad.recent` stores part ids) hits the
    // same path on every reopen.
    setRecordId(parts.find((p) => p.id === id)?.versions[0]?.id ?? null);
    navClose();
  };
  const navPickVersion = (partId: string, vid: string) => { muteAttention(); setMachineStage(false); setRecent(pushRecent(vid)); setKind('part'); setSubjectId(partId); setRecordId(vid); navClose(); };
  const navPickRun = (r: RunProduct) => { muteAttention(); setMachineStage(false); setRecent(pushRecent(r.id)); setKind(browseKindOf(r)); setRecordId(r.id); navClose(); };
  const navPickMachineView = (view: 'overview' | 'contract' | 'replay' | 'wholeSim') => {
    muteAttention();
    setMachineStage(false);
    setKind('machine');
    const simViewRuns = view === 'replay' ? functionalSimRuns : view === 'wholeSim' ? wholeMachineSimRuns : [];
    const replayRun = (view === 'replay' || view === 'wholeSim')
      ? (recordId && simViewRuns.some((r) => r.id === recordId)
        ? recordId
        : (simViewRuns.find((r) => r.hasGeometry)?.id ?? simViewRuns[0]?.id ?? null))
      : null;
    setRecordId(replayRun);
    setMachineView(view);
    setContractAssembly(false);
    setTab(view === 'overview' ? 'overview' : view === 'contract' ? 'relations' : 'evidence');
    navClose();
  };
  const navPickMachine = () => navPickMachineView('overview');

  const navPickFile = (path: string) => { muteAttention(); setRecent(pushRecent(`f:${path}`)); setKind('unregistered'); setRecordId(null); setFileSubject(path); setFileMeta(null); navClose(); refreshUnregistered(); };

  /**
   * Resolve a stored address against the CURRENT tree. An address that no longer
   * resolves (a version somebody deleted, a file that moved) is simply absent
   * from 最近 — the list is a convenience, never a claim.
   */
  const resolveAddress = (id: string): { title: string; meta: string; apply: () => void } | null => {
    // The machine is an address too (`?t=machine`): it was documented as one and
    // the navigator row already carried the id.
    if (id === 'machine' && machine) {
      return { title: machine.name, meta: tr('ui.nav.nodeMeta', { count: machine.nodes.length }), apply: () => navPickMachine() };
    }
    if (/^v\d{3,}$/.test(id)) {
      for (const p of parts) {
        const v = p.versions.find((x) => x.id === id);
        if (v) return { title: recordLabel(v, v.id === latestVersionId), meta: p.name, apply: () => navPickVersion(p.id, id) };
      }
      return null;
    }
    if (/^r\d{3,}$/.test(id)) {
      const r = [...simRuns, ...checkRuns, ...assemblyRuns, ...contractRuns].find((x) => x.id === id);
      return r ? { title: `${r.id} · ${runTitle(r)}`, meta: r.summary, apply: () => navPickRun(r) } : null;
    }
    if (/^p\d{3,}$/.test(id)) {
      const p = parts.find((x) => x.id === id);
      return p ? { title: p.name, meta: tr('ui.nav.versionMeta', { count: p.versions.length }), apply: () => navPickPart(id) } : null;
    }
    if (id.startsWith('f:')) {
      const path = id.slice(2);
      const f = unregistered.find((x) => x.path === path);
      return f ? { title: path, meta: f.format.toUpperCase(), apply: () => navPickFile(path) } : null;
    }
    return null;
  };

  // Reopen where you left off: the most recent address wins over the corpus's
  // arbitrary first part — but only before the user has chosen anything (a
  // deliberate pick later in the session must not be overridden).
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || parts.length === 0) return;
    restoredRef.current = true;
    const id = loadRecent()[0];
    if (!id) return;
    const hit = resolveAddress(id);
    if (!hit) return;
    explicitSelectionRef.current = true;
    hit.apply();
  }, [parts.length]);

  /**
   * Deep link (T3.3): `?t=v029` (also r041 / p005 / machine / u:<path>), optional
   * `?compare=latest`. Read-only by design — the panel does NOT write the address
   * bar: it lives inside the host's page, and rewriting the host's URL from a
   * plugin would be a hostile takeover of state the host owns. A link handed to
   * you (by the agent, a note, a chat message) opens the right thing; that is the
   * half that matters for review.
   */
  const deepLinkedRef = useRef(false);
  useEffect(() => {
    if (deepLinkedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const target = (params.get('t') ?? '').trim();
    if (!target) { deepLinkedRef.current = true; return; }
    // Wait for the tree: an address that cannot resolve yet is not an error.
    if (parts.length === 0) return;
    const hit = resolveAddress(target);
    if (!hit) return;   // try again when the corpus (or a file list) arrives
    deepLinkedRef.current = true;
    explicitSelectionRef.current = true;
    hit.apply();
    if (params.get('compare') === 'latest') setCompareOn(true);
  }, [parts, unregistered]);

  const navRow = (key: string, title: string, meta: string | null, onClick: () => void, active = false, muted = false) =>
    React.createElement('button', {
      key, type: 'button', onClick,
      // The sandbox (and any future deep link) addresses a row by its product id.
      'data-nav-id': key.includes(':') ? key.slice(key.indexOf(':') + 1) : key,
      // Muted = "this is history": still one click away, but it must not look
      // like the default surface. It is an ATTRIBUTE, not an inline colour, so
      // the row keeps its hover (`--menu[data-muted]` sits before the hover rule
      // and the same-specificity hover wins).
      ...(muted ? { 'data-muted': '1' } : {}),
      // The row is the `menu` variant: geometry here, state in CSS.
      ...btn({ variant: 'menu', size: 'xs', on: active }, {
        width: '100%', padding: '2px 6px', fontSize: 12,
      }),
    },
      React.createElement('span', {
        style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }, title),
      // The meta column must not eat the name: a long summary used to truncate
      // `机构运动 · 弯臂 + 调焦滑座 + 齿轮轴` before the parts were readable.
      meta && React.createElement('span', {
        style: {
          flex: 'none', maxWidth: '42%', color: T.muted, fontSize: 11,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        },
      }, meta),
    );

  /**
   * One labelled block of the index.
   *
   * `id` is a DOM anchor (`data-nav-section`), not a translation: the section
   * order and the recent cap are asserted by the sandbox without reading Chinese
   * labels. `empty` turns "no rows" into a one-line explanation instead of a
   * missing section — 仿真/装配体/契约/检查 keep their place in the map even
   * before the first run exists, so the human learns where things will appear.
   */
  const navSection = (id: string, label: string, rows: React.ReactNode[], empty?: string) =>
    rows.length === 0 && !empty ? null : React.createElement('div', {
      key: id,
      'data-nav-section': id,
      style: { marginBottom: 6 },
    },
      React.createElement('div', { style: { fontSize: 11, color: T.muted, padding: '2px 6px' } }, label),
      ...(rows.length
        ? rows
        : [React.createElement('div', {
          key: 'empty',
          'data-nav-empty': id,
          style: { fontSize: 11, color: T.muted, padding: '2px 6px', lineHeight: '16px' },
        }, empty)]),
    );

  const navOverlay = () => {
    const q = navQuery.trim();
    const partRows = activeParts
      .filter((p) => navFilter(p.name) || p.versions.some((v) => navFilter(v.id)))
      // `∗` keeps the honesty marker the old row carried: a name derived from
      // userIntent is not a name the agent declared.
      .map((p) => navRow(`p:${p.id}`, `${p.name}${p.nameSource === 'intent' ? ' ∗' : ''}`,
        tr('ui.nav.versionMeta', { count: p.versions.length }), () => navPickPart(p.id), kind === 'part' && subjectId === p.id));
    // Retired parts stay one deliberate step away: still addressable (a deep
    // link or a recent record can open one), never on the default surface.
    const retiredPartRows = retiredParts
      .filter((p) => navFilter(p.name) || p.versions.some((v) => navFilter(v.id)))
      .map((p) => navRow(`p:${p.id}`, `${p.name}${p.nameSource === 'intent' ? ' ∗' : ''}`,
        tr('ui.nav.retiredBadge'), () => navPickPart(p.id), kind === 'part' && subjectId === p.id, true));
    const retiredSection = retiredParts.length === 0 ? null : navSection(
      'retired',
      t('ui.nav.retired', { count: retiredParts.length }),
      [
        navRow('retired-toggle',
          retiredExpanded ? t('ui.nav.retiredHide') : t('ui.nav.retiredShow', { count: retiredParts.length }),
          null, () => setRetiredExpanded((v) => !v)),
        ...(retiredExpanded || q ? retiredPartRows : []),
      ],
    );
    // A 50-version part must not push every other section off the screen: the list
    // is capped and says so, with search as the way to reach older revisions.
    const versionsAll = currentPart
      ? currentPart.versions.filter((v) => navFilter(v.id) || navFilter(v.title ?? ''))
      : [];
    // The same label the old dropdown used: it carries 导入 / 合并 / 非实体 and
    // the 最新 marker — exactly what you scan a history for.
    const vRow = (v: VersionProduct, muted = false) => navRow(`v:${v.id}`, recordLabel(v, v.id === latestVersionId), null,
      () => navPickVersion(currentPart!.id, v.id), recordId === v.id, muted);

    // THE GATE (T3.1): five recent revisions are one click away; the rest are
    // folded behind one deliberate step. Not hidden — a history you cannot reach
    // is not a history — but no longer the default surface.
    const recentVersions = versionsAll.slice(0, 5);
    const selected = versionsAll.find((v) => v.id === recordId) ?? null;
    // Your own selection stays visible even when it is older than the window,
    // otherwise expanding/collapsing could hide the version you are looking at.
    const head = selected && !recentVersions.includes(selected)
      ? [...recentVersions, selected] : recentVersions;
    const older = versionsAll.slice(5).filter((v) => !head.includes(v));
    const versionsExpanded = expandedVersionsFor === currentPart?.id;
    const versionRows = q
      ? versionsAll.slice(0, 40).map((v) => vRow(v))
      : [
        ...head.map((v) => vRow(v)),
        ...(versionsExpanded && older.length
          ? [
            React.createElement('div', {
              key: 'older-divider',
              style: { fontSize: 10, color: T.muted, padding: '4px 6px 2px', borderTop: `1px solid ${T.divider}`, marginTop: 2 },
            }, t('ui.nav.older', { count: older.length })),
            ...older.map((v) => vRow(v, true)),
            // A nudge, not a wall: history is here when you need it, but the
            // cheap path is to ask the agent — it can read old revisions and
            // explain the difference without you hunting through them.
            React.createElement('div', {
              key: 'older-nudge',
              style: { fontSize: 10, color: T.muted, padding: '4px 6px', lineHeight: '14px' },
            }, t('ui.nav.historyNote')),
          ]
          : []),
      ];
    const versionToggle = !q && older.length
      ? navRow('versions-toggle', versionsExpanded ? t('ui.nav.collapseHistory') : t('ui.nav.allVersions', { count: versionsAll.length }), null,
        () => setExpandedVersionsFor(versionsExpanded ? null : currentPart?.id ?? null))
      : null;
    // `limit` exists because a category is not equally deep: the 仿真 list is the
    // one the human came for after a run, and capping it at 8 was why a fluid
    // run from an hour ago had no visible row. A `▶` marks the three playable
    // kinds — the row's click opens the playback view, not a static report.
    const runRows = (list: RunProduct[], limit = 8) => list
      .filter((r) => navFilter(runTitle(r)) || navFilter(r.id) || navFilter(r.summary))
      .slice(0, q ? 40 : limit)
      .map((r) => navRow(`r:${r.id}`, runRowLabel(r, runTitle(r)), r.summary,
        () => navPickRun(r), recordId === r.id));
    const fileRows = unregistered
      .filter((f) => navFilter(f.path))
      .slice(0, q ? 40 : 8)
      .map((f) => navRow(`f:${f.path}`, f.path, f.format.toUpperCase(),
        () => navPickFile(f.path), fileSubject === f.path));

    // A query searches EVERYTHING; without one the sections are the map (and each
    // long section is capped, with search as the way to reach the rest).
    //
    // SEVEN sections, not thirteen (2026-12-11, user: "十几个太多了，合并到七八个"):
    // 最近 / 机器 / 零件 / 运行 / 已注销 / 未登记 / 版本. The four run kinds are
    // ONE section with filter chips instead of four headers: the default 全部
    // list keeps every run one click away, and the chips keep 仿真/装配体/契约/检查
    // visible with their counts (a chip is a filter, not a prerequisite). 已注销
    // sits just before 未登记; 版本 is still last.
    //
    // ONE extra row sits above 最近 when anything is waiting: 待关注 · N opens
    // the unified queue (agent pins + review items). It is an entry, not a
    // section — a queue with nothing in it does not exist.
    const reviewPending = review.items.filter((i) => i.status === 'unread').length;
    const attentionCount = attentionLive.length + reviewPending;
    const attentionRow = attentionCount > 0 ? React.createElement('div', {
      key: 'attention-entry',
      'data-nav-attention': '',
      style: { marginBottom: 6 },
    }, navRow(
      'attention',
      `● ${t('ui.attention.queue', { count: attentionCount })}`,
      t('ui.attention.queueMeta', { pins: attentionLive.length, review: reviewPending }),
      () => { openInbox(); navClose(); },
    )) : null;

    // ONE run section, with a kind filter. `all` is the default: choosing a
    // category must never be the price of seeing the newest run.
    const RUN_PAGE = 12;
    const runOptions: { id: 'all' | RunSection; label: string; list: RunProduct[] }[] = [
      { id: 'all', label: t('ui.nav.allRuns', { count: allRuns.length }), list: allRuns },
      { id: 'sim', label: t('ui.nav.sims', { count: simRuns.length }), list: simRuns },
      { id: 'assembly', label: t('ui.nav.assemblies', { count: assemblyRuns.length }), list: assemblyRuns },
      { id: 'contract', label: t('ui.nav.contracts', { count: contractRuns.length }), list: contractRuns },
      { id: 'check', label: t('ui.nav.checks', { count: checkRuns.length }), list: checkRuns },
    ];
    const activeRuns = runOptions.find((option) => option.id === runFilter) ?? runOptions[0]!;
    const shownRuns = runRows(activeRuns.list, RUN_PAGE);
    const runFilterRow = React.createElement('div', {
      key: 'run-filters',
      style: { display: 'flex', flexWrap: 'wrap', gap: 4, padding: '1px 6px 4px' },
    }, ...runOptions.map((option) => React.createElement('button', {
      key: option.id,
      type: 'button',
      'data-nav-filter': option.id,
      'aria-pressed': runFilter === option.id,
      onClick: () => setRunFilter(option.id),
      // A chip is a menu row, not a second control language: same hover, and
      // selection comes from `data-on`, never from inline paint.
      ...btn({ variant: 'menu', size: 'xs', on: runFilter === option.id, accent: T.accent }, {
        width: 'auto', padding: '1px 6px', fontSize: 11,
      }),
    }, option.label)));
    const runBody: React.ReactNode[] = [];
    if (allRuns.length > 0) {
      runBody.push(runFilterRow);
      if (activeRuns.list.length === 0) {
        runBody.push(React.createElement('div', {
          key: 'run-empty',
          'data-nav-run-empty': '1',
          style: { fontSize: 11, color: T.muted, padding: '2px 6px', lineHeight: '16px' },
        }, t('ui.nav.emptyRunKind')));
      } else {
        runBody.push(...shownRuns);
        if (activeRuns.list.length > shownRuns.length) {
          runBody.push(React.createElement('div', {
            key: 'run-cap',
            'data-nav-run-cap': '1',
            style: { fontSize: 10, color: T.muted, padding: '4px 6px 2px', lineHeight: '14px' },
          }, t('ui.nav.runCap', { shown: shownRuns.length, total: activeRuns.list.length })));
        }
      }
    }
    const runSection = navSection(
      'runs',
      t('ui.nav.runs', { count: allRuns.length }),
      runBody,
      t('ui.nav.emptyRun'),
    );

    // The machine is an OBJECT and a small set of STATE VIEWS, not one ambiguous
    // entry whose content follows the newest run. Each row below has a fixed
    // target; the section shows only the rows the project actually has. Order is
    // fixed: missing rows disappear, they never change meaning.
    const machineRows: React.ReactNode[] = [];
    const openMachine = (nextView: 'overview' | 'contract' | 'replay' | 'wholeSim', opts: { evidence?: EvidenceFilter } = {}) => {
      navPickMachineView(nextView);
      if (opts.evidence) { setEvidenceFilter(opts.evidence); }
    };
    if (machine) {
      // One 3D entry for the machine: 整机演示 / 爆炸 are views inside it, not
      // sibling rows and not page tabs. The 装配 demo lives in 契约和装配.
      const inMachine3d = kind === 'machine' && machineView === 'overview';
      machineRows.push(navRow('machine', t('ui.nav.machineEntry'), machine.name,
        () => openMachine('overview'), inMachine3d));
    }
    if (machine || contractRuns.length > 0) {
      const latestCheck = contractRuns[0] ?? null;
      machineRows.push(navRow('machine:contract', t('ui.nav.contract'),
        tr('ui.nav.contractMeta', {
          interfaces: machine?.contract.interfaces ?? 0,
          check: latestCheck ? latestCheck.id : t('ui.nav.noCheck'),
        }),
        () => openMachine('contract'), kind === 'machine' && machineView === 'contract'));
    }
    if (functionalSimRuns.length > 0) {
      machineRows.push(navRow('machine:sim', t('ui.nav.machineSim'),
        tr('ui.nav.countMeta', { count: functionalSimRuns.length }),
        () => openMachine('replay'), kind === 'machine' && machineView === 'replay'));
    }
    if (wholeMachineSimRuns.length > 0) {
      machineRows.push(navRow('machine:wholeSim', t('ui.nav.machineWholeSim'),
        tr('ui.nav.countMeta', { count: wholeMachineSimRuns.length }),
        () => openMachine('wholeSim'), kind === 'machine' && machineView === 'wholeSim'));
    }

    const body = q
      ? [navSection('results', t('ui.nav.results', { q }), [
        ...versionRows, ...partRows, ...retiredPartRows, ...fileRows,
        ...runRows(assemblyRuns), ...runRows(contractRuns), ...runRows(simRuns), ...runRows(checkRuns),
      ])]
      : [
        attentionRow,
        // 最近 first: after an interruption this is what you actually want, and it
        // is the one section that needs no knowledge of the corpus at all.
        navSection('recent', t('ui.nav.recent'), (() => {
          const rows: React.ReactNode[] = [];
          // RECENT_MAX, not the whole MRU: see recent.ts. The slice also covers
          // a list seeded by an older build / a test.
          for (const id of recent.slice(0, RECENT_MAX)) {
            const hit = resolveAddress(id);
            if (hit) rows.push(navRow(`recent:${id}`, hit.title, hit.meta, hit.apply));
          }
          return rows;
        })()),
        navSection('machine', t('ui.nav.machine', { count: machineRows.length }), machineRows),
        navSection('parts', t('ui.nav.parts', { count: activeParts.length }), partRows),
        runSection,
        retiredSection,
        navSection('unregistered', t('ui.nav.unregistered', { count: unregistered.length }), fileRows),
        // LAST by request: opening a version is a deliberate historical move,
        // and the gate inside this section already folds older revisions.
        navSection(
          'versions',
          currentPart
            ? t('ui.nav.versionsOf', { name: currentPart.name })
              + (older.length && !versionsExpanded ? t('ui.nav.versionCount', { head: head.length, all: versionsAll.length }) : '')
            : t('ui.nav.versions'),
          [...versionRows, versionToggle],
        ),
      ];

    return React.createElement('div', {
      'data-region-id': 'layer.nav',
      style: {
        position: 'absolute', inset: 0, zIndex: 50, background: T.scrimSoft,
        display: 'flex', padding: 8, boxSizing: 'border-box',
      },
      onClick: (e: any) => { if (e.target === e.currentTarget) navClose(); },
    },
      React.createElement('div', {
        style: {
          flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: T.plate,
          borderRadius: 10, boxShadow: T.shadowXl, overflow: 'hidden',
        },
      },
        React.createElement('div', {
          style: { display: 'flex', gap: 6, alignItems: 'center', padding: 8, borderBottom: `1px solid ${T.border}` },
        },
          React.createElement('input', {
            autoFocus: true, value: navQuery,
            placeholder: t('ui.nav.searchPlaceholder'),
            'aria-label': t('ui.nav.searchLabel'),
            onChange: (e: any) => setNavQuery(e.target.value),
            onKeyDown: (e: any) => { if (e.key === 'Escape') navClose(); },
            style: { flex: 1, minWidth: 0, height: 28, fontSize: 12, padding: '0 8px', border: `1px solid ${T.line}`, borderRadius: 6 },
          }),
          React.createElement('button', { type: 'button', onClick: navClose, title: t('ui.nav.close'), ...btn({ size: 'xs' }) }, '✕'),
        ),
        React.createElement('div', {
          style: { overflow: 'auto', padding: '4px 6px 8px', flex: 1, minHeight: 0 },
        }, ...body),
      ),
    );
  };

  /**
   * The attention / review inbox, consumed at the human's pace.
   *
   * It is a details-region pane, not an overlay: opening it NEVER changes the
   * viewport (attention is requested, not taken). Choosing 看 does — one click,
   * one object. A rollback proposal carries its own action, because approving it
   * writes a new version and that must not be a side effect of "look at it".
   */
  const inboxBody = () => {
    const pending = review.items.filter((i) => i.status === 'unread');
    const settled = review.items.filter((i) => i.status !== 'unread');
    const card = { background: T.plate, borderRadius: 10, border: `1px solid ${T.line}`, padding: '6px 8px', display: 'flex', flexDirection: 'column' as const, gap: 3 };
    const tinyBtn = btn({ size: 'xs' }, { padding: '1px 7px' });

    /** One agent pin, shown ABOVE the review items in the same queue. */
    const pinRow = (pin: AttentionPinView) => React.createElement('div', {
      key: `attention:${pin.key}`,
      'data-attention-row': pin.key,
      style: { ...card, borderColor: T.accentLine, background: T.accentSoft },
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
        React.createElement('span', {
          style: {
            flex: 'none', fontSize: 10, lineHeight: '15px', padding: '0 5px', borderRadius: 3, fontWeight: 600,
            color: T.accent, background: T.plate,
          },
        }, t('ui.attention.pinBadge')),
        React.createElement('span', {
          style: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: T.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, `${attentionName(pin)} · ${pin.id}`),
        React.createElement('span', { style: { flex: 'none', fontSize: 10, color: T.muted } }, fmtTime(pin.at)),
      ),
      pin.note && React.createElement('div', {
        style: { fontSize: 11, color: T.soft, lineHeight: '15px', whiteSpace: 'pre-wrap' },
      }, pin.note),
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        React.createElement('span', { style: { marginLeft: 'auto' } }),
        React.createElement('button', {
          type: 'button',
          onClick: () => { goToAttention(pin); setDetailsPane('tab'); },
          ...btn({ variant: 'info', size: 'xs' }, { padding: '1px 7px' }),
        }, t('ui.attention.open')),
        React.createElement('button', {
          type: 'button', onClick: () => { void spendAttentionNow(pin.key); }, ...tinyBtn,
        }, t('ui.attention.ack')),
      ),
    );

    const row = (item: ReviewItem) => React.createElement('div', {
      key: item.id,
      'data-review-row': item.id,
      style: { ...card, opacity: item.status === 'unread' ? 1 : 0.6 },
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
        React.createElement('span', {
          style: {
            flex: 'none', fontSize: 10, lineHeight: '15px', padding: '0 5px', borderRadius: 3, fontWeight: 600,
            color: item.kind === 'revert' ? T.dangerInk : T.accent,
            background: item.kind === 'revert' ? T.warnSoft : T.accentSoft,
          },
        }, item.kind === 'revert' ? tr('ui.review.revert') : tr('ui.review.pendingKind')),
        React.createElement('span', {
          style: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: T.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, item.title),
        React.createElement('span', { style: { flex: 'none', fontSize: 10, color: T.muted } }, fmtTime(item.createdAt)),
      ),
      item.body && React.createElement('div', {
        style: { fontSize: 11, color: T.soft, lineHeight: '15px', whiteSpace: 'pre-wrap' },
      }, item.body),
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        item.target && React.createElement('span', {
          style: { fontFamily: 'ui-monospace, monospace', fontSize: 10, color: T.muted },
        }, item.target),
        item.resolvedBy && React.createElement('span', { style: { fontSize: 10, color: T.okInk } }, tr('ui.review.resolved', { version: item.resolvedBy })),
        React.createElement('span', { style: { marginLeft: 'auto' } }),
        item.target && item.kind === 'revert' && React.createElement('button', {
          type: 'button',
          title: tr('ui.review.approveTitle', { target: item.target }),
          onClick: async () => {
            try {
              const res = await approveReviewItem(item.id);
              const pid = item.target ? partOfVersion.get(item.target) ?? null : null;
              if (res.versionId && pid) { setKind('part'); setSubjectId(pid); setRecordId(res.versionId); }
              setDetailsPane('tab');
            } catch (e: any) {
              setError(tr('ui.review.failed', { error: String(e?.message ?? e) }));
            }
          },
          // Semantics live in the variant, not in an inline override: an inline
          // border/background would beat `.cad-btn--danger:hover`.
          ...btn({ variant: 'danger', size: 'xs' }, { padding: '1px 7px' }),
        }, tr('ui.review.approve')),
        item.target && React.createElement('button', {
          type: 'button',
          'data-review-open': item.id,
          title: tr('ui.review.openItemTitle', { target: item.target }),
          onClick: () => {
            const hit = item.target ? resolveAddress(item.target) : null;
            hit?.apply();
            void setReviewItemStatus(item.id, 'read');
            setDetailsPane('tab');
          },
          ...btn({ variant: 'info', size: 'xs' }, { padding: '1px 7px' }),
        }, tr('ui.review.view')),
        React.createElement('button', {
          type: 'button', onClick: () => void setReviewItemStatus(item.id, item.status === 'unread' ? 'read' : 'unread'),
          ...tinyBtn,
        }, item.status === 'unread' ? tr('ui.review.read') : tr('ui.review.unread')),
        React.createElement('button', {
          type: 'button', onClick: () => void setReviewItemStatus(item.id, 'dismissed'),
          ...tinyBtn,
        }, tr('ui.review.ignore')),
      ),
    );

    return React.createElement('div', {
      'data-region-id': 'details.inbox',
      'data-details-inbox': '1',
      style: { display: 'flex', flexDirection: 'column', gap: 6, padding: 8, minHeight: 0 },
    },
      React.createElement('div', {
        style: { display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 6, borderBottom: `1px solid ${T.edge}` },
      },
        React.createElement('span', { style: { fontSize: 12, fontWeight: 600, color: T.ink } },
          t('ui.attention.title')),
        attentionLive.length > 0 && React.createElement('span', { style: { fontSize: 11, color: T.muted } },
          tr('ui.attention.pinCount', { count: attentionLive.length })),
        React.createElement('span', { style: { fontSize: 11, color: T.muted } },
          tr('ui.review.unreadCount', { pending: pending.length, settled: settled.length ? tr('ui.review.settled', { count: settled.length }) : '' })),
        review.error && React.createElement('span', { style: { fontSize: 10, color: T.danger } }, review.error),
        attentionBack && React.createElement('button', {
          type: 'button', title: t('ui.attention.back'),
          onClick: () => { backFromAttention(); setDetailsPane('tab'); },
          ...btn({ size: 'xs' }, { marginLeft: 'auto' }),
        }, t('ui.attention.back')),
        React.createElement('button', {
          type: 'button', onClick: () => setDetailsPane('tab'), title: t('ui.attention.close'),
          ...btn({ size: 'xs' }, { marginLeft: attentionBack ? 0 : 'auto' }),
        }, '✕'),
      ),
      ...attentionLive.map(pinRow),
      review.items.length > 0 && React.createElement('div', {
        style: { fontSize: 11, color: T.muted, fontWeight: 600, padding: '6px 2px 2px' },
      }, tr('ui.review.title')),
      review.items.length === 0
        ? React.createElement('div', { style: { color: T.muted, fontSize: 12, padding: 8 } },
          tr('ui.review.empty'))
        : [...pending, ...settled].map(row),
      React.createElement('div', {
        style: { borderTop: `1px solid ${T.edge}`, paddingTop: 5, fontSize: 10, color: T.muted },
      }, tr('ui.review.footer')),
    );
  };

  /** Where you are, in one line: the breadcrumb IS the answer, not a chooser. */
  const crumb = (() => {
    if (kind === 'machine') return machine ? machine.name : t('ui.crumb.whole');
    if (kind === 'part') return currentPart
      ? `${currentPart.name}${currentPart.retiredAt ? ` · ${t('ui.nav.retiredBadge')}` : ''}${version ? ` · ${version.id}` : ''}`
      : t('ui.crumb.selectPart');
    if (kind === 'unregistered') return fileSubject || t('ui.crumb.unregistered');
    if (run) return `${run.id} · ${runTitle(run)}`;
    return kind === 'sim' ? t('ui.crumb.sim') : kind === 'check' ? t('ui.crumb.check') : kind === 'assembly' ? t('ui.crumb.assembly') : t('ui.crumb.contract');
  })();

  // The functional-simulation run selector is a playback control inside the
  // viewport, not a third selector in the selection bar.
  const replayRunSelect = kind === 'machine' && (machineView === 'replay' || machineView === 'wholeSim') && machineSimRuns.length > 0
    ? React.createElement('select', {
        key: 'machine-sim-run',
        'data-machine-sim-run': '1',
        'data-sim-scope': machineView === 'wholeSim' ? 'whole' : 'functional',
        value: machineSimRuns.some((r) => r.id === recordId) ? recordId ?? '' : '',
        title: tr('ui.replay.selectTitle'),
        'aria-label': tr('ui.replay.selectTitle'),
        onChange: (e: any) => {
          muteAttention();
          setRecordId(e.target.value || null);
          setMachineView(machineView);
        },
        style: {
          ...S.select, position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)',
          zIndex: 20, flex: 'none', width: 'min(220px, 60%)', height: 26,
        },
      },
        React.createElement('option', { value: '' }, tr('ui.replay.selectPlaceholder')),
        // The popup is sized by its LONGEST option, so the label is bounded:
        // id first, coverage last, the part list clipped (the full line rides
        // in the option's tooltip).
        ...machineSimRuns.map((r) => React.createElement('option', {
          key: r.id, value: r.id,
          title: `${r.id} · ${runTitle(r)} · ${coverageLabel(r)}`,
        }, runOptionLabel(r.id, runTitle(r), coverageLabel(r)))),
      )
    : null;

  return React.createElement(
    'div',
    { className: 'cad-theme', style: S.panel, ref: panelRef },

    // No CAD tools in this session: say it here, because the alternative is a
    // calm empty part list while the agent silently fails to make anything. The
    // text differs by whether the choice is still recoverable — see
    // cadMissingToolsNotice.
    notice &&
      React.createElement('div', {
        style: S.notice,
        title: tr('ui.notice.presetTitle'),
      },
        notice),

    envNotice &&
      React.createElement('div', {
        style: S.notice,
        title: tr('ui.notice.envTitle'),
      },
        envNotice),

    error && React.createElement('div', { style: S.error }, error),

    // ── screenshot compose dialog: the beat between 📸 and "sent" ──
    // The user asked to attach words to a screenshot before it reaches the
    // model; an auto-caption alone forced a follow-up message and burned
    // another round. Editing the text IS the caption — the model receives
    // exactly one message: [user words + image].
    shotDraft && React.createElement(
      'div',
      {
        'data-region-id': 'layer.shot',
        style: {
          position: 'fixed', inset: 0, background: T.scrimStrong, zIndex: 60,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        },
        onClick: (e: any) => { if (e.target === e.currentTarget) setShotDraft(null); },
      },
      React.createElement(
        'div',
        { style: { background: T.plate, borderRadius: 10, padding: 12, width: 340, maxWidth: '92vw', boxShadow: T.shadowXl } },
        React.createElement('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 6, color: T.ink } },
          tr('ui.shot.title', { label: shotDraft.label })),
        React.createElement('img', {
          src: shotDraft.url,
          alt: tr('ui.shot.alt'),
          style: { width: '100%', borderRadius: 6, border: `1px solid ${T.edge}`, marginBottom: 8, display: 'block' },
        }),
        // Auto caption: machine-generated facts (view, version, bbox, 测量/标注),
        // necessary context for the model but NOT the user's business to edit —
        // shown read-only, always sent.
        React.createElement('div', {
          title: tr('ui.shot.autoTitle'),
          style: {
            fontSize: 10, color: T.muted, background: T.ground, borderRadius: 4,
            padding: '4px 6px', marginBottom: 6, whiteSpace: 'pre-wrap', userSelect: 'text',
          },
        }, shotDraft.auto),
        shotDraft.stale && React.createElement('div', {
          style: { background: T.warnWash, border: `1px solid ${T.warn}`,
                   borderRadius: 6, padding: '4px 8px', fontSize: 12, fontWeight: 600, color: T.warnInk },
        }, tr('ui.shot.stale', { version: shotDraft.stale.version, latest: shotDraft.stale.latest })),
        React.createElement('textarea', {
          value: shotDraft.text,
          onChange: (e: any) => setShotDraft((d) => d ? { ...d, text: e.target.value } : d),
          onKeyDown: (e: any) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void sendShotDraft(); }
          },
          rows: 3,
          autoFocus: true,
          placeholder: tr('ui.shot.draftPlaceholder'),
          style: { width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '6px 8px', border: `1px solid ${T.line}`, borderRadius: 6, resize: 'vertical' },
        }),
        React.createElement(
          'div',
          { style: { display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' } },
          React.createElement('button', {
            type: 'button', onClick: () => void sendShotDraft(),
            title: tr('ui.shot.sendTitle'),
            // The dialog's ONE primary action: the `primary` variant owns the
            // filled plate + white ink (and its brightness hover).
            ...btn({ variant: 'primary', size: 'xs' }, { fontWeight: 600 }),
          }, tr('ui.shot.send')),
          React.createElement('button', {
            type: 'button', onClick: () => void parkShotDraft(),
            title: tr('ui.shot.parkTitle'),
            ...btn({ size: 'xs' }),
          }, tr('ui.shot.park')),
          shotDraft.copyCall && React.createElement('button', {
            type: 'button', 'data-copy-view': '1',
            onClick: () => void copyViewCall(),
            title: tr('ui.shot.copyViewTitle'),
            ...btn({ size: 'xs' }),
          }, tr('ui.shot.copyView')),
          React.createElement('button', {
            type: 'button', onClick: () => setShotDraft(null),
            title: tr('ui.shot.discardTitle'), ...btn({ size: 'xs' }, {  marginLeft: 'auto' }),
          }, tr('ui.shot.cancel')),
        ),
        React.createElement('div', { style: { fontSize: 10, color: T.muted, marginTop: 6 } },
          tr('ui.shot.hint')),
      ),
    ),

    // ── 本地 STL：看（不登记）或登记（成版本）──
    // The write target is the project the human explicitly selected, NOT the
    // session cwd. No selection = no import: "path is empty" is an error, not a
    // hidden fallback to whatever directory the session happens to sit in.
    fileOpen && workspaceCwd && React.createElement(LocalFileDialog, {
      open: true,
      onClose: () => setFileOpen(false),
      project: workspaceCwd,
      background: bg.hex,
      onImported: (versionId: string) => {
        pendingFocusRef.current = versionId;
        setFileOpen(false);
        // The version landed in the selected project; refresh and let the
        // pending id select it when the list lands.
        refresh();
      },
    }),

    // ── selection bar: project · object · context ───────────────────────────
    // One fixed-height row. The project is the corpus root; the object is what
    // the viewport shows (machine / part); the context is the version, run or
    // machine view. The navigator button remains an advanced search entry.
    React.createElement(
      'div',
      {
        'data-selection-bar': '', 'data-region': 'selection', 'data-region-id': 'selection.bar',
        style: { ...S.bar, position: 'relative' },
      },
      workspaces.length > 0 && React.createElement(
        'select',
        {
          key: 'workspace',
          'data-project-select': '1',
          value: workspaceCwd,
          onChange: (e: any) => {
            const next = e.target.value;
            if (!next) return;
            muteAttention();
            setWorkspaceCwd(next);
            setProjectOverride(next);
            // Nothing from the previous corpus survives the switch.
            prevIdsRef.current = new Set();
            subjectRef.current = '';
            setParts([]);
            setScene([]);
            setSubjectId('');
            setRecordId(null);
            setError(null);
            setUnregistered([]);
            setFileSubject('');
            setFileMeta(null);
            void refreshProducts();
          },
          title: t('ui.project.title'),
          'aria-label': t('ui.project.label'),
          style: { ...S.select, flex: '0 1 120px', minWidth: 0, maxWidth: 150 },
        },
        React.createElement('option', { key: '', value: '', disabled: true }, t('ui.project.placeholder')),
        workspaces.map((w) => React.createElement('option', { key: w.cwd, value: w.cwd },
          tr('ui.workspace.meta', { name: w.rel === '.' ? w.name : w.rel, parts: w.parts, versions: w.versions }))),
      ),
      !workspaceCwd && React.createElement('span', {
        key: 'no-project',
        style: { flex: 'none', color: T.dangerText, fontSize: 11, whiteSpace: 'nowrap' },
        title: t('ui.project.notSelectedTitle'),
      }, t('ui.project.notSelected')),
      // The object selector is the polished navigator overlay (the previous
      // breadcrumb button): it shows where you are and opens the searchable
      // 最近 / 机器 / 零件 / 运行 / 已注销 / 未登记 / 版本 list. The project
      // selector remains a native select — two selectors in the bar.
      React.createElement('button', {
        key: 'object',
        type: 'button',
        'data-object-select': '1',
        onClick: () => { setNavQuery(''); setNavOpen(true); },
        title: `${t('ui.select.object')} — ${t('ui.project.navTitle')}`,
        'aria-label': t('ui.project.navLabel'),
        ...btn({ variant: 'solid' }, {
          flex: '1 1 0', minWidth: 0, height: 26, gap: 6,
          padding: '0 8px', justifyContent: 'flex-start', fontSize: 12,
        }),
      },
        React.createElement('span', { style: { color: T.muted, flex: 'none', fontSize: 11 } }, '🔍'),
        React.createElement('span', {
          style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 },
        }, crumb),
        React.createElement('span', { style: { color: T.muted, flex: 'none' } }, '▾'),
      ),
      React.createElement('button', {
        key: 'unregistered',
        type: 'button',
        title: t('ui.project.unregisteredTitle'),
        'aria-label': t('ui.project.unregisteredLabel'),
        onClick: () => { setKind('unregistered'); setRecordId(null); refreshUnregistered(); },
        ...btn({ size: 'xs' }, { flex: 'none', padding: '2px 6px' }),
      }, '📂'),
      !attentionDismissed && (attentionLive.length > 0 || attentionBack) && React.createElement('button', {
        key: 'attention-chip',
        type: 'button',
        'data-attention-strip': '',
        title: t('ui.attention.title'),
        onClick: () => {
          if (detailsPane === 'inbox') setDetailsPane('tab');
          else openInbox();
        },
        ...btn({ variant: 'chip', size: 'xs' }, { flex: 'none' }),
      }, `● ${attentionLive.length}`),
    ),

    navOpen && navOverlay(),

    // ── the viewport: filled by what the product *is* ──
    // The machine page keeps the same 3D stage for every reading tab. Only the
    // stage's own selection (machineView + viewport controls) may change what is
    // inside it; no tab may hide it or replace it with a table.
    React.createElement(
      'div',
      { style: viewportStyle, 'data-viewport-region': '1', 'data-region-id': 'viewport' },
      React.createElement(
        'div',
        { style: stageStyle, 'data-stage': '1', 'data-region-id': 'viewport.stage' },
      // Stale-version banner (DESIGN §20): the user demanded it be obvious.
      !machineStageActive && kind === 'part' && version && latestVersionId && versionId !== latestVersionId &&
        React.createElement('div', {
          title: tr('ui.stale.tooltip'),
          'data-region-id': 'viewport.stale-banner',
          style: {
            position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30,
            display: 'flex', alignItems: 'center', gap: 8,
            background: T.warnSoft, color: T.warnInk, borderBottom: `1px solid ${T.warnLine}`,
            padding: '4px 10px', fontSize: 12, fontWeight: 600,
          },
        },
          // One line: a two-line banner covered the tool chips, and "回到最新" is
          // the actionable half anyway. The full sentence lives in the tooltip.
          t('ui.stale.banner', { version: version.id, latest: latestVersionId }),
          React.createElement('button', {
            type: 'button',
            onClick: () => { muteAttention(); setRecordId(latestVersionId); },
            ...btn({ size: 'xs' }, {  marginLeft: 'auto', padding: '1px 8px' }),
          }, t('ui.stale.backLatest')),
        ),
      // The inset's frame and colour key are DOM: the WebGL picture is drawn by
      // the renderer, but a border and a legend must stay crisp — and a canvas
      // has no DOM inside it.
      !machineStageActive && compareActive && ghostVersionId && React.createElement('div', {
        'data-compare-inset': '',
        'data-region-id': 'viewport.compare',
        style: {
          position: 'absolute', right: 6, bottom: 6, height: '54%', aspectRatio: '1 / 1',
          border: `1px solid ${T.line}`, borderRadius: 8, pointerEvents: 'none', zIndex: 5,
          boxShadow: T.shadowSm,
        },
      },
        // The legend says WHICH ROLE each colour has, not just which id: the whole
        // point of this inset is "am I looking at the design or at its past?".
        React.createElement('div', {
          style: {
            position: 'absolute', left: 4, top: 3, fontSize: 10, lineHeight: '12px',
            color: T.ink, background: T.chip, borderRadius: 4,
            padding: '1px 4px', fontWeight: 600,
          },
        },
          React.createElement('div', null,
            React.createElement('span', { style: { color: SCENE_COLOR.compareHere } }, tr('ui.legend.blue')),
            React.createElement('span', null, `${staleBanner ? t('ui.legend.history') : t('ui.legend.current')} ${version?.id ?? ''}`)),
          React.createElement('div', null,
            React.createElement('span', { style: { color: T.compareInk } }, tr('ui.legend.orange')),
            React.createElement('span', null, `${staleBanner ? t('ui.legend.current') : t('ui.legend.history')} ${ghostVersionId}`)),
        ),
      ),
      meshSource && React.createElement('div', {
        ref: mountRef,
        // Stable address for the stage mount (the canvas inside is rebuilt on a
        // version switch, so `canvas.parentElement` is briefly absent). Tests
        // need the mount's `__camera`/`__mesh`; product code never reads it.
        'data-stage-mount': '',
        // Picking listens HERE, not on an overlay that swallows the pointer:
        // with the old overlay, the camera controls never saw the pointerdown, so
        // orbit and zoom were dead the moment you entered 测量 or 壁厚.
        onPointerDown: (e: any) => {
          if (!annotateMode) clickStartRef.current = { x: e.clientX, y: e.clientY };
        },
        onClick: (e: any) => {
          if (annotateMode) return;
          if (measureMode) pickMeasurePoint(e);
          else if (thickMode) pickThicknessPoint(e);
        },
        style: {
          position: 'absolute', inset: 0,
          cursor: annotateMode || measureMode || thickMode ? 'crosshair' : 'default',
        },
      }),
      // U21: the download is visible while it runs. A pill at the bottom of the
      // viewport, not a full-screen spinner: the previous model is still there
      // and still usable while the next one arrives.
      React.createElement('div', { 'data-region-id': 'viewport.load-state', style: { display: 'contents' } },
      loadProgress && !machineStageActive && React.createElement('div', {
        'data-load-progress': fraction(loadProgress) === null ? 'bytes' : 'fraction',
        style: {
          position: 'absolute', left: 8, bottom: 8, zIndex: 5,
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '3px 8px', borderRadius: 999,
          // `T.plate`, not `T.white`: white is the "ink on a solid fill" token and
          // is identical in both palettes, so using it as a SURFACE left pale-blue
          // text on white in dark mode (contrast 1.52, caught by assert=theme).
          background: T.plate, border: `1px solid ${T.line}`,
          boxShadow: T.shadowSm,
          fontSize: 11, fontWeight: 600, color: T.infoInk,
        },
      },
        (() => {
          const share = fraction(loadProgress);
          const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
          return tr(share === null ? 'ui.load.progressUnknown' : 'ui.load.progress', {
            pct: share === null ? '' : String(Math.round(share * 100)),
            done: mb(loadProgress.done),
            total: loadProgress.total === null ? '?' : mb(loadProgress.total),
          });
        })(),
      ),
      // U21: a lost context. The card explains the blank viewport and offers the
      // manual rebuild, because auto-restore depends on the driver: the browser
      // fires `webglcontextrestored` for us when it can, and this is the way out
      // when it does not.
      glLost && React.createElement('div', {
        'data-gl-lost': '',
        style: {
          position: 'absolute', inset: 0, zIndex: 6,
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: 6, padding: 16, textAlign: 'center',
          background: T.scrimSoft,
        },
      },
        React.createElement('div', { style: { fontSize: 22 } }, '♻️'),
        React.createElement('div', { style: { fontSize: 13, fontWeight: 600 } }, t('ui.glLost.title')),
        React.createElement('div', { style: { fontSize: 11, color: T.muted, lineHeight: 1.5 } }, t('ui.glLost.body')),
        React.createElement('button', {
          type: 'button',
          'data-gl-rebuild': '',
          onClick: () => setGlEpoch((epoch) => epoch + 1),
          ...btn({ size: 'xs' }, {  marginTop: 2 }),
        }, t('ui.glLost.rebuild')),
      ),
      meshSource && glError && React.createElement('div', {
        style: {
          position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: 6, padding: 16, textAlign: 'center',
        },
      },
      React.createElement('div', { style: { fontSize: 26 } }, '🚫'),
      React.createElement('div', { style: { fontSize: 13, fontWeight: 600 } }, t('ui.webgl.title')),
      React.createElement('div', { style: { fontSize: 11, color: T.muted, lineHeight: 1.5 } },
        t('ui.webgl.body'),
        React.createElement('br'),
        React.createElement('span', { style: { fontFamily: 'ui-monospace, monospace' } }, glError)),
      ),
      ),
      meshSource && !glError && React.createElement(ViewportOverlay, {
        getScene: () => versionSceneRef.current,
        ink: overlayInk(bg),
        // The cube's faces are the view control: same entry point as the menu's
        // standard views, so a click and a menu item cannot drift apart.
        onLook: (view) => viewToolsRef.current?.look(viewDirection(view), view),
        chrome: !machineStageActive && !glError
          ? React.createElement(ViewportRightRail, {
              backgroundId: bgChoice,
              onPickBackground: (id: string | null) => {
                setBgChoice(id);
                if (id) saveBackgroundId(id); else clearBackgroundId();
              },
              onLook: (view) => viewToolsRef.current?.look(viewDirection(view), view),
              onReset: resetView,
              projection,
              onProjection: setProjection,
              groundMode,
              onGroundMode: chooseGroundMode,
              groundGridOn,
              onGroundGridToggle: toggleGroundGrid,
              edgesOn,
              onEdgesToggle: toggleEdges,
              extra: ghostToggle,
            })
          : null,
        // 复原 lives in the shared view menu's footer. Playback keeps the
        // same rail; the view cube stays a control in both.
        labels: probeLabels,
      }),
      contractAssemblyVisible && React.createElement(AssemblyPlaybackView, {
        key: `assembly-${contractRuns[0]?.id ?? 'none'}`,
        runId: contractRuns[0]?.id ?? null,
        parts: machineSpecs,
        labels: bench?.views,
        levelNames: machineLevelNames,
        background: bg.hex,
        backgroundId: bgChoice,
        onPickBackground: (id: string | null) => {
          setBgChoice(id);
          if (id) saveBackgroundId(id); else clearBackgroundId();
        },
        // The demo starts from the bench table and plays through the checked
        // assembly order when you click 装配. `initialView` is the bench camera
        // at the click, so the first frame is the same view (no cut).
        autoPlay: true,
        ground: benchGroundRef.current,
        initialView: assemblyInitialViewRef.current,
        shotLabel: runShotCaption(contractRuns[0]!, t('ui.machine.assembly')),
        onScreenshot: (canvas: HTMLCanvasElement, label: string, frame?: ShotFrame, state?: ShotStateFacts) =>
          handleShot(canvas, label, undefined, frame, state),
        onToggleAssembly: () => setContractAssembly(false),
      }),
      stageRun && (stageRun.kind === 'motion' || stageRun.kind === 'physics') && stageRun.hasGeometry &&
        React.createElement(MotionPlaybackView, {
          key: stageRun.id, runId: stageRun.id,
          report: runReport, status: stageRun.status,
          background: bg.hex,
          backgroundId: bgChoice,
          onPickBackground: (id: string | null) => {
            setBgChoice(id);
            if (id) saveBackgroundId(id); else clearBackgroundId();
          },
          partColors: partColors,
          onScreenshot: (canvas: HTMLCanvasElement, label: string, frame?: ShotFrame, state?: ShotStateFacts) => handleShot(canvas, label, undefined, frame, state),
          exportApiRef: playbackExportRef,
        }),
      stageRun && stageRun.kind === 'fluid' &&
        React.createElement(FluidPlaybackView, {
          key: stageRun.id, runId: stageRun.id,
          report: runReport, status: stageRun.status,
          background: bg.hex,
          backgroundId: bgChoice,
          onPickBackground: (id: string | null) => {
            setBgChoice(id);
            if (id) saveBackgroundId(id); else clearBackgroundId();
          },
          onScreenshot: (canvas: HTMLCanvasElement, label: string, frame?: ShotFrame, state?: ShotStateFacts) => handleShot(canvas, label, undefined, frame, state),
        }),
      stageRun && stageRun.kind === 'assembly' && stageRun.hasGeometry &&
        React.createElement(StaticPartsView, {
          key: stageRun.id, runId: stageRun.id, parts: stageRun.parts,
          background: bg.hex,
          partColors: partColors,
          // The run stores each part's placement; without it StaticPartsView
          // draws every part at the origin, so a translated assembly looks like
          // a pile. Latent until now only because every corpus part so far was
          // modelled in world coordinates.
          placements: stageRun.placements,
          copySubject: { kind: 'assembly', runId: stageRun.id },
          onScreenshot: (canvas: HTMLCanvasElement, label: string, frame?: ShotFrame, state?: ShotStateFacts) => handleShot(canvas, label, undefined, frame, state),
        }),
      // The contract as a place (DECISION-LOG 2026-12-15): a check run has no
      // geometry, so the stage used to be the document. The bench puts every
      // part on the ground with a placard; the document is one click away.
        ...((selectedBenchVisible && run && bench) ? [benchStage(run, bench, runReport)] : []),
        ...((contractBenchVisible && contractRun && bench) ? [benchStage(contractRun, bench, runReport)] : []),
      stageRun && !stageRun.hasGeometry && !(stageRun.kind === 'assembly-check' && bench && benchOn) && reportOnlyCard(stageRun),
      // committed annotation boxes stay visible (any viewport with a mesh)
      meshSource && annotations.map((r, i) => React.createElement('div', {
        key: i,
        'data-annot-box': String(i),
        style: {
          position: 'absolute',
          left: Math.min(r.x0, r.x1), top: Math.min(r.y0, r.y1),
          width: Math.abs(r.x1 - r.x0), height: Math.abs(r.y1 - r.y0),
          border: `2px solid ${annotateMode ? r.color : r.color + '8c'}`,
          background: annotateMode ? r.color + '1a' : 'transparent',
          pointerEvents: 'none', zIndex: 4,
        },
      })),
      // 标注 only: a layer that captures the pointer (so the box drag does not
      // orbit the camera). In the picking modes the layer is transparent to
      // pointer events instead.
      meshSource && annotateMode && React.createElement('div', {
        ref: overlayRef,
        onPointerDown: overlayPointer('down'),
        onPointerMove: overlayPointer('move'),
        onPointerUp: overlayPointer('up'),
        onPointerCancel: overlayPointer('cancel'),
        onLostPointerCapture: overlayPointer('cancel'),
        style: { position: 'absolute', inset: 0, touchAction: 'none', zIndex: 5, cursor: 'crosshair' },
      }),
      ...annotationControls,
    // An unregistered file gets the two tools that need no version — look at it
    // and point at a problem. 测量 / 壁厚 / 剖切 / 热力图 need a stored mesh whose
    // facts a version owns; offering them here would produce numbers nothing
    // could cite (DESIGN §30.18: preview is not evidence).
    !machineStageActive && !version && meshSource && React.createElement(ViewportToolRail, {
      railData: { 'data-unreg-tools': '1' },
      top: staleBanner ? 32 : 6,
      onScreenshot: () => void onScreenshot(),
      shotCount: tray.length,
      shotTitle: tr('ui.unreg.shotTitle'),
      onSaveShot,
      shotData: { 'data-unreg-shot': '1' },
      saveData: { 'data-unreg-save': '1' },
    },
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true, on: annotateMode, accent: ANN_PALETTE[0] }),
        type: 'button', title: annotateMode ? t('ui.tool.annotateOnTitle') : t('ui.tool.annotateTitle'),
        onClick: () => setAnnotateMode((m) => !m),
      }, t('ui.tool.annotate')),
    ),
    // ── markup tools, in the viewport (top-left): these only make sense on a
    // single part version ──
    !machineStageActive && version && React.createElement(ViewportToolRail, {
      railData: { 'data-part-tools': '1' },
      top: staleBanner ? 32 : 6,
      onScreenshot: () => void onScreenshot(),
      shotCount: tray.length,
      onSaveShot,
      shotData: { 'data-part-shot': '1' },
      saveData: { 'data-part-save': '1' },
    },
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true, on: annotateMode, accent: ANN_PALETTE[0] }),
        type: 'button', title: annotateMode ? t('ui.tool.annotateOnTitle') : t('ui.tool.annotateTitle'),
        onClick: () => { setAnnotateMode((m) => !m); setMeasureMode(false); setThickMode(false); },
      }, t('ui.tool.annotate')),
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true, on: measureMode, accent: T.measure }),
        type: 'button', title: measureMode ? t('ui.tool.measureOnTitle') : t('ui.tool.measureTitle'),
        'data-tool': 'measure',
        onClick: () => {
          setMeasureMode((v) => !v); setAnnotateMode(false); setThickMode(false);
          if (measureMode) clearMeasure();
        },
      }, t('ui.tool.measure')),
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true, on: thickMode, accent: T.thick }),
        type: 'button',
        'data-tool': 'thickness',
        title: thickMode ? t('ui.tool.thicknessOnTitle') : t('ui.tool.thicknessTitle'),
        onClick: () => {
          setThickMode((v) => !v); setAnnotateMode(false); setMeasureMode(false);
          if (thickMode) clearThick();
        },
      }, t('ui.tool.thickness')),
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true, on: section, accent: T.clip }),
        type: 'button', title: section ? t('ui.tool.sectionOnTitle') : t('ui.tool.sectionTitle'),
        'data-tool': 'section',
        onClick: () => {
          const next = !section;
          setSection(next);
          // Turning the cut ON always captures the CURRENT view: re-activating
          // after an orbit must cut along the new view (a normal left over from
          // the previous activation is the "oblique cut somewhere else" report).
          // From then on the normal is FROZEN for as long as the cut stays on.
          // The kept half follows the mode: a view cut removes the half between
          // the camera and the plane so the section FACES the user.
          setSectionKeepNegative(sectionMode === 'axis');
          if (next && sectionMode === 'view') {
            const camera = cameraRef.current;
            if (camera) setSectionViewNormal(viewNormalFromCamera(camera));
          }
        },
        'data-section-toggle': '',
      }, t('ui.tool.section')),
      React.createElement('button', {
        ...btn({ variant: 'chip', size: 'sm', strip: true, on: Boolean(heat), accent: T.danger }),
        type: 'button',
        title: t('ui.tool.heatTitle'),
        onClick: () => { void toggleHeat(); },
      }, t('ui.tool.heat')),
    ),
    // Section controls: a viewport child, so they cost no layout height. They
    // sit beside the 剖切 chip they belong to (see sectionBar above).
    sectionBar,

    // A simulation view with no eligible run is an empty state, not the static
    // machine preview: preview is the 整机演示 view, playback is the simulation
    // views. Showing preview here made “整机仿真 0” look like a simulation.
    machineSimEmpty && React.createElement('div', {
      key: 'machine-sim-empty',
      'data-machine-sim-empty': machineView === 'wholeSim' ? 'whole' : 'functional',
      style: {
        position: 'absolute', inset: 0, zIndex: 6, background: T.stage,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 6, padding: 16, textAlign: 'center',
      },
    },
      React.createElement('div', { style: { fontSize: 13, fontWeight: 600, color: T.ink } },
        tr(machineView === 'wholeSim' ? 'ui.sim.emptyWhole' : 'ui.sim.emptyFunctional',
          { total: geometryVersionIds.length })),
      React.createElement('div', { style: { fontSize: 11, color: T.muted, lineHeight: 1.5, maxWidth: 280 } },
        tr('ui.sim.rule', { total: geometryVersionIds.length })),
    ),

    // ── the machine, IN this viewport (not a dialog) ──
    // The first cut opened a modal; the user's answer was "为啥不能直接在视口里
    // 面显示？而是单独搞一个弹窗？". So this is a MODE of the stage: same box, same
    // transport, one control row at the bottom, and a 「← 零件」 button that
    // returns. It sits last in the stage so it covers the part's canvas and tool
    // strip; the part's own chrome (视图/背景/对比/整机爆炸) is gated off while
    // this is on, because those controls act on the part camera.
    machinePreviewVisible && machine && React.createElement('div', {
      key: 'machine-preview',
      'data-machine-stage': '1',
      style: {
        position: 'absolute', inset: 0, zIndex: 6, background: T.stage,
        display: 'flex', flexDirection: 'column',
      },
    },
      machineSpecs.length === 0
        ? React.createElement('div', { style: { padding: 16, fontSize: 12, color: T.muted } },
            tr('ui.machine.previewEmpty'))
        : React.createElement(PartsPreview, {
            // Stable across tabs: the five reading tabs must not remount the
            // scene (a remount reloads every STL and re-fits the camera).
            key: 'machine-preview',
            parts: machineSpecs,
            background: bg.hex,
            backgroundId: bgChoice,
            onPickBackground: (id: string | null) => {
              setBgChoice(id);
              if (id) saveBackgroundId(id); else clearBackgroundId();
            },
            shotLabel: tr('ui.machine.shot'),
            fileBase: 'machine',
            copySubject: { kind: 'assembly' },
            // One 3D view: the rail's 爆炸 toggle starts/stops the explosion and
            // its slider appears while on. The 装配 demo now lives in
            // 契约和装配, under that bench's 截图 chip.
            initialExplode: machineStageExplode,
            initialExplodePct: machineStageExplodePct,
            onExplodeChange: rememberExplode,
            // The legend owns the "26/40" count and the no-version note now; the
            // machine page has no floating warning chips over the viewport.
            unpinned: machineUnpinned,
            retired: machineRetired,
            // On the machine page the preview IS the page, so there is no back
            // chip. When the preview was opened from a part page, it is the way
            // back to that part.
            extraControls: kind === 'machine' ? [] : [React.createElement('button', {
              key: 'back', type: 'button', 'data-machine-stage-close': '1',
              title: tr('ui.machine.backToPartTitle'),
              onClick: () => setMachineStage(false),
              ...btn({ variant: 'chip', size: 'sm', strip: true }, { flex: 'none' }),
            }, tr('ui.machine.backToPart'))],
            onScreenshot: (canvas: HTMLCanvasElement, label: string, frame?: ShotFrame, state?: ShotStateFacts) =>
              handleShot(canvas, label, undefined, frame, state),
          }),
    ),
  ),            // closes the panel's createElement (children resume below)

    replayRunSelect,

    // ── contextual feedback: measured values, mode instructions, hints ──
    // Always this exact height (S.feedback): entering 测量 used to add a row,
    // shrink the viewport and make the model jump.
    React.createElement(
      'div',
      {
        style: { ...S.feedback, padding: '0 6px' }, 'data-feedback': '',
        'data-region-id': 'viewport.feedback',
        'data-measure-mode': measureMode ? '1' : '0', 'data-measure-family-active': measureFamily,
      },
      // 测量 / 壁厚 read-outs live on the model (probeLabels above) with their
      // own ×; the feedback row no longer repeats the value or a clear button
      // under the viewport (2026-12-23, same pattern as the annotation boxes).
      // The contract bench / table switch. The stage shows one at a time; the
      // choice is per run and wins over the width default.
      run && run.kind === 'assembly-check' && !run.hasGeometry && bench && !machineStageActive && React.createElement('button', {
        type: 'button', 'data-bench-toggle': benchOn ? 'bench' : 'table',
        title: t('bench.toggleTitle'),
        onClick: () => setBenchChoice((cur) => ({ ...cur, [run.id]: !benchOn })),
        ...btn({ size: 'xs' }),
      }, benchOn ? t('bench.list') : t('bench.entry')),
      ...measureFamilyChips,
      // The history is the record of what was measured, not a mode control:
      // completeMeasurePick leaves measure mode, and hiding the row then would
      // erase the measurement the person just took. It also stays visible with
      // the section ON — a hole is only measurable against the cut plane, so
      // hiding the row there made the one family that needs the cut unreadable.
      ...measurementChips,
      !section && heat && heat.layers.length > 1 && React.createElement('select', {
        value: heat.layerId,
        title: tr('ui.heat.layerTitle'),
        'aria-label': tr('ui.heat.layer'),
        onChange: (e: any) => {
          const layer = heatLayersRef.current.find((l) => l.id === e.target.value);
          if (layer) paintHeatLayer(layer);
        },
        style: {
          fontSize: 11, height: 18, flex: 'none', padding: '0 2px',
          border: `1px solid ${T.line}`, borderRadius: 4,
        },
      }, ...heat.layers.map((l) => React.createElement('option', { key: l.id, value: l.id }, l.label))),
      !section && heat && React.createElement('span', {
        style: { fontSize: 11, color: T.danger, flex: '1 1 auto', lineHeight: '16px' },
      }, heat.legend),
      // 测量 / 壁厚 read-outs live on the model (probeLabels above) with their
      // own ×; the feedback row no longer repeats the value or a clear button
      // under the viewport (2026-12-23, same pattern as the annotation boxes).
      // A single box carries its own × inside the box; only when there is more
      // than one is a bulk "清除全部" needed under the viewport. Undo was removed
      // with the move: per-box delete + clear-all covers it with fewer controls.
      annotations.length > 1 && React.createElement('button', {
        type: 'button', 'data-annot-clear-all': '',
        onClick: () => { cancelAnnotDrag(); setAnnotations([]); }, ...btn({ size: 'xs' }),
      }, tr('ui.feedback.clearAnnot', { count: annotations.length })),
      // THE QUEUE OWNS THIS LINE when something is waiting. It sits directly
      // under the viewport — the second thing the eye lands on after the model —
      // because a pending review that hides at the end of the status band is a
      // review nobody reads. An ACTIVE tool keeps its instruction instead: the
      // user is mid-gesture and swapping the line under them would be worse.
      review.items.some((i) => i.status === 'unread') && !annotateMode && !measureMode && !thickMode && !section && !heat
        ? React.createElement('button', {
          type: 'button',
          'data-review-strip': '',
          onClick: () => { openInbox(); },
          title: tr('ui.review.openTitle'),
          style: {
            display: 'flex', alignItems: 'center', gap: 5, flex: '1 1 auto', minWidth: 0,
            height: 17, boxSizing: 'border-box', padding: '0 5px', cursor: 'pointer', textAlign: 'left',
            border: `1px solid ${T.accentLine}`, borderRadius: 4, background: T.accentSoft, overflow: 'hidden',
          },
        },
          React.createElement('span', {
            style: {
              flex: 'none', fontSize: 10, fontWeight: 700, color: T.white, background: T.accentSolid,
              borderRadius: 3, padding: '0 4px', lineHeight: '13px',
            },
          }, tr('ui.review.count', { count: review.items.filter((i) => i.status === 'unread').length })),
          React.createElement('span', {
            style: {
              flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              fontSize: 11, fontWeight: 600, color: T.infoInk,
            },
          }, review.items.find((i) => i.status === 'unread')?.title ?? ''),
          React.createElement('span', { style: { flex: 'none', fontSize: 11, color: T.accent } }, tr('ui.nav.open')),
        )
        : React.createElement('span', {
          style: {
            fontSize: 11, flex: '1 1 auto', lineHeight: '17px', height: 17, minWidth: 0,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            color: annotateMode ? T.warn : measureMode ? T.danger : thickMode ? T.thick
              : section ? T.clip : (modeHint ? T.ok : T.muted),
          },
          title: feedbackText,
        }, feedbackText),
    ),
    ),

    // ── details region: tab strip + detail body ─────────────────────────────
    React.createElement('div', {
      style: detailsRegionStyle,
      'data-details-region': '1',
      'data-region-id': 'details',
      'data-details-expanded': detailsExpanded ? '1' : '0',
    },
    React.createElement(
      'div',
      { style: { ...S.tabs, position: 'relative' }, 'data-region-id': 'details.tabbar' },
      // Splitter grip on the strip's top edge: drag to trade viewport for content
      // (double-click, or Home, returns to the automatic split). Keyboard arrows
      // work too, which is also how the sandbox can assert it.
      React.createElement('div', {
        role: 'separator',
        'aria-label': tr('ui.splitter.aria'),
        tabIndex: 0,
        title: tr('ui.splitter.title'),
        onDoubleClick: () => { setDetailsExpanded(false); setBodyH(null); },
        onPointerDown: (e: any) => {
          setDetailsExpanded(false);
          e.currentTarget.setPointerCapture?.(e.pointerId);
          dragRef.current = { y: e.clientY, h: stageBody };
        },
        onPointerMove: (e: any) => {
          const d = dragRef.current;
          if (!d) return;
          setBodyH(Math.max(BODY_MIN_PX, Math.min(Math.round(d.h - (e.clientY - d.y)), bodyMax)));
        },
        onPointerUp: () => { dragRef.current = null; },
        onKeyDown: (e: any) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            setDetailsExpanded(false);
            const step = (e.key === 'ArrowUp' ? 16 : -16) * (e.shiftKey ? 4 : 1);
            setBodyH(Math.max(BODY_MIN_PX, Math.min(bodyHeight + step, bodyMax)));
          } else if (e.key === 'Home') {
            e.preventDefault();
            setDetailsExpanded(false);
            setBodyH(null);
          }
        },
        style: {
          position: 'absolute', top: -5, left: 0, right: 0, height: 7,
          cursor: 'ns-resize', zIndex: 6, borderRadius: 3,
        },
      }),
      ...tabs.map((t) => React.createElement('button', {
        key: t.id,
        type: 'button',
        'data-tab': t.id,
        title: tr('ui.overlay.view', { label: t.label }),
        onClick: () => { setTab(t.id); setDetailsPane('tab'); },
        // The tab strip is the panel's one "which section am I in" control: it uses
        // the primitive's `tab` variant, so its states (hover/active/focus) come
        // from the stylesheet instead of being baked into a style object.
        ...btn({ variant: 'tab', on: t.id === tab && detailsPane === 'tab' }),
      }, t.label)),
      React.createElement('button', {
        key: '__expand',
        type: 'button',
        title: detailsExpanded ? tr('ui.overlay.collapse') : tr('ui.overlay.expand'),
        onClick: () => setDetailsExpanded((v) => !v),
        ...btn({ size: 'xs' }, {  marginLeft: 'auto', padding: '2px 6px' }),
      }, detailsExpanded ? '⤡' : '⤢'),
    ),

    React.createElement('div', {
      style: {
        ...S.details, flex: '1 1 auto', minHeight: 0,
        ...(detailsPane === 'audit' ? { overflow: 'hidden' } : {}),
      },
      'data-region-id': 'details.body',
      ref: detailsRef,
    },
      detailsPane === 'inbox' ? inboxBody()
        : detailsPane === 'audit' ? auditBody()
          : detailsPane === 'tray' ? trayBody()
            : sectionBody(tab),
    ),
    ),

    // ── status band: pinned to the bottom, one muted line, never the star ──
    React.createElement(
      'div',
      { style: S.status, title: statusTooltip, 'data-status-bar': '', 'data-region': 'status', 'data-region-id': 'status.bar' },
      record && React.createElement('span', { style: { flex: 'none' } }, judgementGlyph(verdict)),
      record && React.createElement('span', {
        style: { flex: 'none', fontWeight: 600, color: verdictColor(verdict) },
      }, verdictWord(verdict ?? (run ? 'unjudged' : 'draft'))),
      toast
        ? React.createElement('span', {
            style: { ...S.statusText, color: toastTone.color, fontWeight: 600 },
            title: toast.text,
            role: 'status',
            'aria-live': 'polite',
            'data-region-id': 'status.message',
            'data-toast': '',
            'data-toast-tone': toast.tone,
          }, toast.text)
        : React.createElement('span', { style: S.statusText },
          statusDetail ? `${statusIdentity} — ${statusDetail}` : statusIdentity),
      record && provenance && React.createElement('span', {
        style: { flex: 'none', color: T.muted },
      }, provenance),
      // Unread items live in the line under the viewport (the focus); this is
      // only the way back to items already handled — a footnote, which is where
      // settled things belong.
      review.unread === 0 && review.items.length > 0 && React.createElement('button', {
        type: 'button',
        'data-review-badge': '',
        'data-band-link': 'review',
        onClick: () => { openInbox(); },
        title: tr('ui.review.processedTitle', { count: review.items.length }),
        // A band LINK: no box, so the band keeps its height (see `link` variant).
        ...btn({ variant: 'link' }, { flex: 'none' }),
      }, tr('ui.review.processed', { count: review.items.length })),
      tray.length > 0 && React.createElement('button', {
        type: 'button',
        'data-band-link': 'tray',
        onClick: () => setDetailsPane('tray'),
        title: tr('ui.tray.buttonTitle'),
        // Deliberately boxless: it must occupy exactly the height of the text it
        // replaced, or the band grows and the viewport shrinks by 2px the moment
        // the first screenshot is taken. The tone rides `--btn-ink`, not `color`.
        ...btn({ variant: 'link' }, { flex: 'none', '--btn-ink': T.warnInk } as React.CSSProperties),
      }, tr('ui.tray.buttonLabel', { count: tray.length })),
    ),
  );
}

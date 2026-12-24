import { t as tr } from './i18n.ts';
import { compactSectionPlane, compactViewPose, type SectionPlaneFacts, type ViewPose } from '../shared/view-pose.ts';
// Captions for panel screenshots: the text that rides with the image.
//
// Two subjects, one rule — the caption must name what the picture IS, because
// the image is a one-shot attachment (DSH uploads the bytes and sends no
// filename text). After this turn the caption is the only handle a reader —
// human or model — has on the picture.
//
//   * RUN (motion / physics / fluid / static assembly): cite the run id, the
//     title and the frame. The view's own label names neither: `机构回放
//     t=0.66s` is a view type plus a rounded display time that two runs (or
//     two frames) can share.
//   * PART version: cite part + revision, and the facts that changed the
//     pixels but are not readable from them — old revision, section, measure,
//     thickness, annotations, heatmap legend, comparison inset.
//
// WHY a separate module: pure, so scripts/accept-shot-caption.mjs pins the
// wording without a browser. It also pins what must NOT appear: a replay must
// never inherit the part viewport's bounding box. That bbox was the leftover
// `spec` of the last viewed version (the scene builder returns before
// `setSpec(null)` when there is no version mesh), so it described another
// object.

import type { RunProduct } from '../shared/types.ts';

/**
 * What the replay view alone knows: where in the run the captured frame is.
 * The panel owns the run's identity; the view owns the position, and the two
 * meet here. Everything is measured, never inferred from the label text.
 */
export interface ShotFrame {
  /** 1-based frame position, e.g. the 20th of 121. */
  index: number;
  total: number;
  /** The frame's time. The label also prints it, rounded for display. */
  timeSec: number;
  /** Frame-to-frame step, so an event within half a step counts as this frame. */
  stepSec?: number;
  /** Events recorded by the trajectory; only those ON this frame are cited. */
  events?: readonly { timeSec: number; label: string }[];
}

/** The run fields a caption needs; `title` is already the human-facing name. */
export type CaptionRun = Pick<RunProduct, 'id' | 'sourceVersionIds'> & {
  title: string;
  /** Source versions that have since been superseded (the evidence expired). */
  staleVersionIds?: readonly string[];
};

/**
 * Viewport state that changes the pixels but cannot be read from them. All
 * fields are optional: a caption without them stays exactly as before, and
 * only facts that are actually on are printed.
 */
export interface ShotCopySubject {
  kind: 'assembly';
  /** Manifest path when the caller uses a non-default one; omit for assembly.json. */
  manifestPath?: string;
  /** Static assembly run's id; use instead of manifestPath. */
  runId?: string;
}

export interface ShotStateFacts {
  /** Informational for the caption; tells the panel which tool can re-render it. */
  copySubject?: ShotCopySubject;
  view?: ViewPose;
  section?: SectionPlaneFacts;
  hiddenParts?: readonly string[];
  /** Manifest node ids matching hiddenParts, for a re-render call; the caption
   *  itself stays human-readable with the display names. */
  hiddenPartIds?: readonly string[];
  isolated?: string | null;
  isolatedId?: string;
  explodePct?: number;
  annotations?: number;
}

/** The one callback shape every viewport uses for a screenshot. */
export type ShotStateCallback = (
  canvas: HTMLCanvasElement,
  label: string,
  frame?: ShotFrame,
  state?: ShotStateFacts,
) => void;

/** Exact-enough for float event times; no window games. */
const EVENT_EPS_SEC = 1e-6;
/** More than this and the caption becomes a transcript, not an identity. */
const MAX_EVENTS = 2;
/** A collision label can be a sentence; the caption only needs the gist. */
const MAX_EVENT_CHARS = 40;

/**
 * Two lines: identity (`run · frame · t`), then the facts that make the frame
 * checkable (provenance + the event it depicts). No bbox: a replay's geometry
 * is posed per frame, and the only bbox in reach belonged to another view.
 */
export function runShotCaption(run: CaptionRun, label: string, frame?: ShotFrame, state?: ShotStateFacts): string {
  const head = tr('ui.caption.runHead', { id: run.id, title: run.title, label });
  const facts: string[] = [];
  if (frame) {
    facts.push(tr('ui.caption.frame', { index: frame.index, total: frame.total }));
    // An event is cited ONLY when it happened on this frame: a neighbouring
    // collision is not what the picture shows, and the label can be long.
    const tol = frame.stepSec !== undefined ? Math.max(frame.stepSec / 2, EVENT_EPS_SEC) : EVENT_EPS_SEC;
    const near = (frame.events ?? [])
      .filter((ev) => Math.abs(ev.timeSec - frame.timeSec) <= tol + EVENT_EPS_SEC)
      .slice(0, MAX_EVENTS);
    if (near.length) {
      facts.push(tr('ui.caption.event', { events: near.map((ev) => `${secText(ev.timeSec)}s ${clip(ev.label)}`).join(' / ') }));
    }
  }
  const versions = [...new Set(run.sourceVersionIds.filter(Boolean))];
  if (versions.length) facts.push(tr('ui.caption.geometry', { versions: versions.join(' + ') }));
  if (run.staleVersionIds?.length) facts.push(tr('ui.caption.sourceStale'));
  facts.push(...shotStateFacts(state));
  return tr('ui.caption.head', { head }) + (facts.length ? `\n${facts.join(' · ')}` : '');
}

/** Event times are exact floats; print 0.5, not 0.5000000000000001. */
function secText(sec: number): string {
  return Number.isInteger(sec) ? String(sec) : String(Number(sec.toFixed(3)));
}

function clip(text: string): string {
  return text.length <= MAX_EVENT_CHARS ? text : `${text.slice(0, MAX_EVENT_CHARS - 1)}…`;
}

/**
 * Everything a PART-version caption knows. Each optional field is a state the
 * panel can hold; the caption names only the ones that are actually on, so a
 * plain capture stays two short lines.
 */
export interface PartShotFacts {
  partName?: string;
  versionId?: string;
  /** Latest revision of the part; makes an old capture say that it is old. */
  latestVersionId?: string | null;
  label: string;
  bboxMm?: readonly number[];
  /**
   * The cut as the world plane it really is. The panel's axis and view modes both
   * end in a plane + keep side; an axis name cannot say which half was removed and
   * a percentage is not a coordinate.
   */
  section?: SectionPlaneFacts;
  /** The camera that produced this picture (eye/target/up + projection). */
  view?: ViewPose;
  /** Parts the view deliberately hides / the one part it isolates (machine views). */
  hiddenParts?: readonly string[];
  isolated?: string | null;
  /** Exploded-view percentage when the explode is on. */
  explodePct?: number;
  measureMm?: { dist: number; a: readonly number[]; b: readonly number[] };
  /** U15: named measurements (one line per entry) — they travel with the picture. */
  measurementLines?: readonly string[];
  thicknessMm?: number;
  annotations?: number;
  /**
   * The heatmap legend shown in the UI. It is a DOM chip, so it is NOT in the
   * captured canvas: without this fact the colours have no meaning.
   */
  heatLegend?: string;
  /**
   * The comparison inset drawn into the canvas. Its blue/orange key is also a
   * DOM overlay, so the picture arrives with a second model and no legend.
   */
  compare?: { blue: { role: string; id: string }; orange: { role: string; id: string } };
}

/** Two lines: who this is (`part · revision · action`), then the pixel facts. */
export function partShotCaption(f: PartShotFacts): string {
  const head: string[] = [];
  if (f.partName) head.push(tr('ui.caption.part', { name: f.partName }));
  if (f.versionId) {
    // An old revision must not read like the current one: the picture cannot
    // show that a newer version exists.
    const stale = f.latestVersionId && f.versionId !== f.latestVersionId
      ? tr('ui.caption.oldVersion', { latest: f.latestVersionId })
      : '';
    head.push(tr('ui.caption.version', { version: f.versionId, stale }));
  }
  head.push(f.label);
  const facts: string[] = [];
  if (f.bboxMm) facts.push(tr('ui.caption.bbox', { values: f.bboxMm.map(round3).join(' × ') }));
  if (f.view) facts.push(tr('ui.caption.view', { pose: compactViewPose(f.view) }));
  if (f.section) facts.push(tr('ui.caption.sectionPlane', { plane: compactSectionPlane(f.section) }));
  facts.push(...shotVisibilityFacts(f));
  if (f.measurementLines?.length) {
    facts.push(tr('ui.caption.measureList', { list: f.measurementLines.join(' · ') }));
  }
  if (f.measureMm) {
    facts.push(tr('ui.caption.measure', { dist: f.measureMm.dist.toFixed(2), a: f.measureMm.a.map((n) => n.toFixed(1)).join(', '), b: f.measureMm.b.map((n) => n.toFixed(1)).join(', ') }));
  }
  if (f.thicknessMm !== undefined) facts.push(tr('ui.caption.thickness', { value: f.thicknessMm.toFixed(2) }));
  if (f.heatLegend) facts.push(tr('ui.caption.heat', { legend: f.heatLegend }));
  if (f.compare) {
    facts.push(tr('ui.caption.compare', { blue: f.compare.blue.role, blueId: f.compare.blue.id, orange: f.compare.orange.role, orangeId: f.compare.orange.id }));
  }
  return tr('ui.caption.head', { head: head.join(' · ') }) + (facts.length ? `\n${facts.join(' · ')}` : '');
}

/** Facts that change pixels but are not readable from them. Empty when absent. */
function shotStateFacts(f: ShotStateFacts | undefined): string[] {
  if (!f) return [];
  const facts: string[] = [];
  if (f.view) facts.push(tr('ui.caption.view', { pose: compactViewPose(f.view) }));
  if (f.section) facts.push(tr('ui.caption.sectionPlane', { plane: compactSectionPlane(f.section) }));
  facts.push(...shotVisibilityFacts(f));
  return facts;
}

function shotVisibilityFacts(f: Pick<ShotStateFacts, 'hiddenParts' | 'isolated' | 'explodePct' | 'annotations'>): string[] {
  const facts: string[] = [];
  if (f.hiddenParts?.length) {
    const names = f.hiddenParts.slice(0, 8).map((n) => clip(n));
    const more = f.hiddenParts.length > 8 ? ` … (+${f.hiddenParts.length - 8})` : '';
    facts.push(tr('ui.caption.hidden', { parts: names.join(', ') + more }));
  }
  if (f.isolated) facts.push(tr('ui.caption.isolated', { part: clip(f.isolated) }));
  if (f.explodePct !== undefined) facts.push(tr('ui.caption.explode', { pct: Math.round(f.explodePct) }));
  if (f.annotations) facts.push(tr('ui.caption.annotations', { count: f.annotations }));
  return facts;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

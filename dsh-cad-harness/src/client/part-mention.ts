// The `@` menu's CAD groups: live parts and assembly runs from the session's
// CURRENT WORKING DIRECTORY corpus, only inside the Yingzao (`cad`) preset.
//
// WHY CWD, NOT THE SESSION BINDING. A CAD session may be bound to a sub-project
// for tool writes, and the panel may browse another discovered project. The
// composer's `@` menu is the human's file-local picker: it lists only the
// current working directory (2026-12-25 user fix). The binding stays a
// tool-side fact; the menu never follows it or the panel's view.
//
// WHY PRESET-SCOPED. `@` sources are registered globally in DSH's trigger
// pipeline. Another preset's conversation must not see CAD part/assembly rows
// at all, so every hook checks the session's live `agentPreset` projection and
// answers empty unless it is `cad`.
//
// WHY ROW PER LIVE PART / ASSEMBLY RUN. The human's unit of work is the part
// ("测试-凳腿"), the agent's unit is the artifact. A row per version would make
// every message carry `v010` — a revision pinned by accident, and stale the
// moment the part is regenerated. Assemblies are the panel's `装配体` runs
// (`kind: "assembly"`): one row per run, named by its subject and summarised by
// its status/metrics.
//
// WHY A STRUCTURED CHIP WITH A STABLE REF TOKEN. The draft must show a readable
// label describing the part/assembly (kind + name + head version, or assembly
// subject + status + summary), never a bare `p003`/`r002`. The reference node
// still serializes to the stable token `@pNNN` / `@rNNN` the model and tools
// resolve against the same corpus; sent messages render the same readable
// label through `conversation.user.text.node`. The raw token stays in the
// hover title so the exact reference is never lost.
//
// WHY THE PANEL IS OPENED BY KIND + PARAMS. The CAD viewer is one sidebar tab
// (the same one the "模型预览" button opens). `openTab(kind, { params })`
// navigates that tab; the body reads `navigation.params` and selects the part
// or run. No new tab type, no resource address, no host route.

import type { ProductsResponse, RunProduct } from '../shared/types.ts';
import { coerceProducts } from '../shared/products-wire.ts';
import { t } from './i18n.ts';
import { requestPanelTarget } from './panel-target.ts';
import React from 'react';
import { T } from './tokens.ts';

/** Every CAD reference chip is owned by this one source. */
export const MENTION_SOURCE_NAME = 'cad-harness';

/** The preset whose sessions may select CAD parts/assemblies from `@`. */
export const CAD_PRESET_ID = 'cad';

/** After DSH's own `@` source (files, then sessions: order 30). */
const SOURCE_ORDER = 40;

/** A part as the menu offers it: identity + the head version it resolves to. */
export interface MentionPart {
  readonly id: string;
  readonly name: string;
  /** Newest version id. A part with no version never becomes a row. */
  readonly head: string;
}

/** An assembly run (`kind: "assembly"`) as the menu offers it. */
export interface MentionAssembly {
  readonly id: string;
  /** Human title, e.g. `装配间隙 · 底座 + 立板`. */
  readonly title: string;
  /** Run status: pass / fail / check. */
  readonly status: string;
  /** One-line metrics, e.g. `21 对 · 干涉 0 · 过紧 0`. */
  readonly summary: string;
  /** ISO timestamp of the run. */
  readonly timestamp: string;
}

/** One reference id parsed from a token or chip (`p003` / `r012`). */
export interface MentionRef {
  readonly kind: 'part' | 'assembly';
  readonly id: string;
}

/** One menu row, in the shape the trigger pipeline reads. */
export interface PartMentionCandidate {
  /** Human identity: menu title, search key, and the fallback label. */
  name: string;
  /** Optional explicit title; absent = `name`. */
  label?: string;
  /** Right-aligned hint: version or assembly status/metrics. */
  description?: string;
  /** Section heading (`零件` / `装配体`), so both groups share one source. */
  section?: string;
  /** Pick payload (JSON: kind + id + readable label). */
  value: string;
}

/** The session projection the pipeline hands a source. */
export interface PartMentionSession {
  readonly sessionId: string;
}

/** What a candidate request carries. */
export interface PartMentionRequest {
  readonly query: string;
  readonly signal: AbortSignal;
}

/** A reference insertion returned by `onPick`. */
export interface MentionInsert {
  readonly source: string;
  readonly ref: string;
  readonly label: string;
  readonly clipboardText: string;
}

/** What a pick can return. */
export type MentionPickOutcome =
  | { readonly text: string; readonly continue?: boolean }
  | { readonly insert: MentionInsert }
  | undefined;

export interface PartMentionDeps {
  /** cwd of the session that owns the composer; '' when the session is unknown. */
  cwdOf(sessionId: string): string;
  /** Session's live agent preset id (`cad` is Yingzao mode), or null when unknown. */
  presetOf(sessionId: string): string | null;
  /** One workspace's products payload (read-only host route). */
  fetchParts(cwd: string): Promise<unknown>;
  /** Open the CAD tab on one part. The body resolves the head version itself. */
  openPart(target: { project: string; partId: string }): void;
  /** Open the CAD tab on one assembly run. */
  openRun(target: { project: string; runId: string }): void;
}

export interface PartMentionSource {
  readonly trigger: '@';
  /** Stable owner name for reference chips (`cad-part-ref`). */
  readonly name: string;
  readonly order: number;
  readonly showGroupTitle: boolean;
  readonly codec: {
    clipboardText(ref: string): string;
    serialize(ref: string, signal: AbortSignal): Promise<string>;
  };
  warm(session: PartMentionSession): void;
  candidates(session: PartMentionSession, req: PartMentionRequest): Promise<readonly PartMentionCandidate[]>;
  onPick(pick: { readonly candidate: { readonly name: string; readonly value?: string } }): MentionPickOutcome;
  lexicon(session: PartMentionSession): readonly string[] | undefined;
  subscribeLexicon(session: PartMentionSession, listener: () => void): () => void;
  openReference(session: PartMentionSession, reference: { readonly ref: string }): boolean;
  /**
   * The readable label behind a part or assembly id, for the chat renderer.
   *
   * Reads the same cached corpus the menu uses; an unknown id, a non-CAD
   * session or a corpus that cannot be read answers '' (the renderer falls back
   * to the raw token). Never throws: a message must render even when the host
   * route is down.
   */
  resolveLabel(session: PartMentionSession, id: string): Promise<string>;
}

/** How long a good read is reused; a menu keystroke must not refetch the tree. */
const TTL_READY = 15_000;
/** A failed read retries sooner: the host may just have restarted. */
const TTL_FAILED = 3_000;

/**
 * Fold a products payload into one row per live part.
 *
 * Retired parts are excluded: they are out of the current design, and the menu
 * must not pull a human back into history by accident. A part with no version
 * has nothing to open, so it produces no row either.
 *
 * @param payload - wire or inflated `/api/cad/products` body.
 * @returns the parts in corpus order (the panel's newest-first part order).
 */
export function mentionPartsOf(payload: unknown): readonly MentionPart[] {
  let tree: ProductsResponse;
  try {
    tree = coerceProducts(payload);
  } catch {
    return [];
  }
  const parts = Array.isArray(tree?.parts) ? tree.parts : [];
  const out: MentionPart[] = [];
  for (const part of parts) {
    if (part.retiredAt) continue;
    const head = Array.isArray(part.versions) ? part.versions[0] : undefined;
    if (!head?.id) continue;
    out.push({ id: part.id, name: part.name || part.id, head: head.id });
  }
  return out;
}

/** Human title of one run (same convention as the panel's `runTitle`). */
export function mentionAssemblyTitle(run: Pick<RunProduct, 'id' | 'title' | 'displayTitle'>): string {
  return (run.displayTitle ?? run.title ?? '').replace(/\s*·\s*undefined\b/g, '').trim() || run.id;
}

/**
 * Fold a products payload into one row per live assembly run.
 *
 * Both the compact wire (`runs[]`) and the inflated tree (`scene` +
 * `parts[].runs`) carry the same records; de-duplicate by id. Retired runs and
 * other run kinds (motion/contract/check) are not assemblies.
 *
 * @param payload - wire or inflated `/api/cad/products` body.
 * @returns the assembly runs in newest-first order.
 */
export function mentionAssembliesOf(payload: unknown): readonly MentionAssembly[] {
  let tree: ProductsResponse | null = null;
  try {
    tree = coerceProducts(payload);
  } catch {
    tree = null;
  }
  const runs = new Map<string, RunProduct>();
  const add = (value: unknown): void => {
    const run = value as Partial<RunProduct> | null | undefined;
    if (!run || typeof run.id !== 'string' || !run.id || runs.has(run.id)) return;
    runs.set(run.id, run as RunProduct);
  };
  const raw = payload as { runs?: unknown } | null;
  if (Array.isArray(raw?.runs)) for (const run of raw.runs) add(run);
  if (tree) {
    for (const run of tree.scene ?? []) add(run);
    for (const part of tree.parts ?? []) for (const run of part.runs ?? []) add(run);
  }
  return [...runs.values()]
    .filter((run) => run.kind === 'assembly' && !(run as RunProduct & { retiredAt?: string }).retiredAt)
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0))
    .map((run) => ({
      id: run.id,
      title: mentionAssemblyTitle(run),
      status: typeof run.status === 'string' ? run.status : '',
      summary: typeof run.summary === 'string' ? run.summary : '',
      timestamp: typeof run.timestamp === 'string' ? run.timestamp : '',
    }));
}

/**
 * The project root a products payload names, when it echoes one.
 *
 * The route answers with the resolved corpus root, which is what the panel
 * addresses; the session cwd is only the lookup start.
 *
 * @param payload - `/api/cad/products` body.
 * @returns the absolute project cwd, or '' when the payload does not carry one.
 */
export function projectOf(payload: unknown): string {
  const project = (payload as { project?: unknown } | null)?.project;
  return typeof project === 'string' ? project : '';
}

/**
 * Filter part rows by the typed query: id or name, case-insensitive substring.
 *
 * @param parts - one row per part.
 * @param query - text between `@` and the caret.
 * @returns the matching rows in their original order.
 */
export function matchMentionParts(parts: readonly MentionPart[], query: string): readonly MentionPart[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return parts;
  return parts.filter((part) =>
    part.id.toLowerCase().includes(needle) || part.name.toLowerCase().includes(needle));
}

/**
 * Filter assembly rows by the typed query: id, title or summary.
 *
 * @param assemblies - one row per assembly run.
 * @param query - text between `@` and the caret.
 * @returns the matching rows in their original order.
 */
export function matchMentionAssemblies(
  assemblies: readonly MentionAssembly[],
  query: string,
): readonly MentionAssembly[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return assemblies;
  return assemblies.filter((run) =>
    run.id.toLowerCase().includes(needle)
    || run.title.toLowerCase().includes(needle)
    || run.summary.toLowerCase().includes(needle));
}

/** Human status word for an assembly run (UI glossary keys). */
export function mentionStatus(status: string): string {
  if (status === 'pass') return t('ui.verdict.pass');
  if (status === 'fail') return t('ui.verdict.fail');
  if (status === 'check') return t('ui.verdict.check');
  return status;
}

/** The readable label example: `零件「凳面」· 最新 v003`. */
export function partLabel(part: Pick<MentionPart, 'name' | 'head'>): string {
  return t('mention.partLabel', { name: part.name, version: part.head });
}

/** The readable label example: `装配体「装配间隙 · …」· 通过 · 21 对 …`. */
export function assemblyLabel(assembly: MentionAssembly): string {
  const base = t('mention.assemblyLabel', {
    title: assembly.title,
    status: mentionStatus(assembly.status),
  });
  return assembly.summary ? `${base} · ${assembly.summary}` : base;
}

/** Parse a token (`@p003`, `p003`, `@r012`, `r012`) into a reference. */
export function parseMentionRef(text: string): MentionRef | null {
  const raw = typeof text === 'string' ? text.trim() : '';
  const token = raw.startsWith('@') ? raw.slice(1) : raw;
  if (/^p\d{3,}$/.test(token)) return { kind: 'part', id: token };
  if (/^r\d{3,}$/.test(token)) return { kind: 'assembly', id: token };
  return null;
}

/** The stable token serialized to the model for one reference. */
export function referenceToken(kind: MentionRef['kind'], id: string): string {
  return `@${id}`;
}

/** The part id inside a clicked `@pNNN` token, or '' when the text is not one. */
export function partIdOf(text: string): string {
  const ref = parseMentionRef(text);
  return ref?.kind === 'part' ? ref.id : '';
}

/** The assembly run id inside a clicked `@rNNN` token, or '' when it is not one. */
export function assemblyIdOf(text: string): string {
  const ref = parseMentionRef(text);
  return ref?.kind === 'assembly' ? ref.id : '';
}

/** Pick payload carried in `candidate.value`. */
function makeCandidateValue(kind: MentionRef['kind'], id: string, label: string): string {
  return JSON.stringify({ kind, id, label });
}

function parseCandidateValue(value: string | undefined): { kind: MentionRef['kind']; id: string; label: string } | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const parsed = JSON.parse(value) as { kind?: unknown; id?: unknown; label?: unknown };
    if ((parsed?.kind === 'part' || parsed?.kind === 'assembly')
      && typeof parsed.id === 'string' && parsed.id
      && typeof parsed.label === 'string' && parsed.label) {
      return { kind: parsed.kind, id: parsed.id, label: parsed.label };
    }
  } catch { /* not our JSON */ }
  return null;
}

/**
 * Build one part menu row.
 *
 * The title is the human name and the description is the head version; neither
 * prints the store id. The pick value carries the kinds + id + full label.
 *
 * @param part - the part to offer.
 * @returns the row in trigger-candidate shape.
 */
export function mentionRow(part: MentionPart): PartMentionCandidate {
  return {
    name: part.name,
    description: t('mention.latest', { version: part.head }),
    section: t('mention.sourceName'),
    value: makeCandidateValue('part', part.id, partLabel(part)),
  };
}

/**
 * Build one assembly menu row.
 *
 * The title is the run subject (what the assembly check covers) and the
 * description states the verdict and measured outcome; the run id is carried
 * only in the opaque pick value.
 *
 * @param assembly - the assembly run to offer.
 * @returns the row in trigger-candidate shape.
 */
export function assemblyRow(assembly: MentionAssembly): PartMentionCandidate {
  const status = mentionStatus(assembly.status);
  const description = [status, assembly.summary].filter(Boolean).join(' · ');
  return {
    name: assembly.title,
    ...(description ? { description } : {}),
    section: t('mention.assemblySourceName'),
    value: makeCandidateValue('assembly', assembly.id, assemblyLabel(assembly)),
  };
}

/**
 * Assemble the source. Split from `installPartMention` so the cache, the scope
 * rules, the labels and the click path can be exercised with fake deps (see
 * scripts/accept-part-mention.mjs).
 *
 * @param deps - cwd/preset lookup, the products read, and panel open.
 * @returns the trigger source.
 */
export function createMentionSource(deps: PartMentionDeps): PartMentionSource {
  interface Entry {
    readonly at: number;
    readonly ok: boolean;
    /** Resolved corpus root; the panel must address this, not the session cwd. */
    readonly project: string;
    readonly parts: readonly MentionPart[];
    readonly assemblies: readonly MentionAssembly[];
  }
  const settled = new Map<string, Entry>();
  const inflight = new Map<string, Promise<Entry>>();
  const listeners = new Set<() => void>();

  const alive = (entry: Entry): boolean =>
    Date.now() - entry.at < (entry.ok ? TTL_READY : TTL_FAILED);

  const notify = (): void => {
    for (const listener of listeners) {
      try { listener(); } catch { /* one listener must not break the others */ }
    }
  };

  const cwdOf = (session: PartMentionSession): string => {
    try { return deps.cwdOf(session.sessionId) || ''; } catch { return ''; }
  };

  const allowed = (session: PartMentionSession): boolean => {
    try { return deps.presetOf(session.sessionId) === CAD_PRESET_ID; } catch { return false; }
  };

  /** One read per cwd per TTL, shared by every session looking at that corpus. */
  const load = (cwd: string): Promise<Entry> => {
    const hit = settled.get(cwd);
    if (hit && alive(hit)) return Promise.resolve(hit);
    const running = inflight.get(cwd);
    if (running) return running;
    const request = deps.fetchParts(cwd)
      .then((payload) => {
        const entry: Entry = {
          at: Date.now(),
          ok: true,
          project: projectOf(payload) || cwd,
          parts: mentionPartsOf(payload),
          assemblies: mentionAssembliesOf(payload),
        };
        settled.set(cwd, entry);
        return entry;
      }, () => {
        // A route that is down or older than this build is not an error row:
        // the groups simply stay absent, and the retry is the next keystroke.
        const entry: Entry = { at: Date.now(), ok: false, project: cwd, parts: [], assemblies: [] };
        settled.set(cwd, entry);
        return entry;
      })
      .finally(() => {
        inflight.delete(cwd);
        notify();
      });
    inflight.set(cwd, request);
    return request;
  };

  const cached = (session: PartMentionSession): Entry | null => {
    if (!allowed(session)) return null;
    const cwd = cwdOf(session);
    if (!cwd) return null;
    const hit = settled.get(cwd);
    return hit && alive(hit) ? hit : null;
  };

  const openEntry = (entry: Entry, ref: MentionRef): boolean => {
    if (!entry.ok) return false;
    if (ref.kind === 'part') {
      if (!entry.parts.some((part) => part.id === ref.id)) return false;
      deps.openPart({ project: entry.project, partId: ref.id });
      return true;
    }
    if (!entry.assemblies.some((run) => run.id === ref.id)) return false;
    deps.openRun({ project: entry.project, runId: ref.id });
    return true;
  };

  const labelOf = (entry: Entry, ref: MentionRef): string => {
    if (!entry.ok) return '';
    if (ref.kind === 'part') {
      const part = entry.parts.find((row) => row.id === ref.id);
      return part ? partLabel(part) : '';
    }
    const assembly = entry.assemblies.find((row) => row.id === ref.id);
    return assembly ? assemblyLabel(assembly) : '';
  };

  return {
    trigger: '@',
    // Stable owner name for chips; the visible section titles come from each
    // row's `section` (`零件` / `装配体`) so localization cannot break a saved
    // chip's source lookup.
    name: MENTION_SOURCE_NAME,
    order: SOURCE_ORDER,
    // The section headings are what makes one source read as two groups.
    showGroupTitle: false,
    codec: {
      clipboardText: (ref) => ref,
      serialize: async (ref) => ref,
    },

    warm(session: PartMentionSession): void {
      if (!allowed(session)) return;
      const cwd = cwdOf(session);
      if (cwd) void load(cwd);
    },

    async candidates(session: PartMentionSession, req: PartMentionRequest): Promise<readonly PartMentionCandidate[]> {
      if (!allowed(session)) return [];
      const cwd = cwdOf(session);
      // No cwd = cannot name a corpus; no corpus = no rows.
      if (!cwd) return [];
      const entry = await load(cwd);
      if (req.signal.aborted || !entry.ok) return [];
      const parts = matchMentionParts(entry.parts, req.query).map(mentionRow);
      const assemblies = matchMentionAssemblies(entry.assemblies, req.query).map(assemblyRow);
      return [...parts, ...assemblies];
    },

    onPick({ candidate }): MentionPickOutcome {
      const value = parseCandidateValue(candidate?.value);
      if (!value) return undefined;
      return {
        insert: {
          source: MENTION_SOURCE_NAME,
          ref: referenceToken(value.kind, value.id),
          label: value.label,
          clipboardText: `@${value.label}`,
        },
      };
    },

    lexicon(session: PartMentionSession): readonly string[] | undefined {
      if (!allowed(session)) return [];
      const cwd = cwdOf(session);
      if (!cwd) return [];
      const entry = settled.get(cwd);
      // Undefined = not read yet: no decoration, never a fetch (render path).
      if (!entry) return undefined;
      if (!entry.ok) return [];
      return [...entry.parts.map((part) => part.id), ...entry.assemblies.map((run) => run.id)];
    },

    subscribeLexicon(_session: PartMentionSession, listener: () => void): () => void {
      // Not keyed by corpus: the corpus may only load after the subscribe, and
      // a cwd/preset change must wake the decoration too. There are one or two
      // composers.
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    /**
     * A click on a chip or a draft's `@p003` / `@r012` token: open the CAD tab
     * on that part or assembly run.
     *
     * The click can arrive before the first read, so a cold cache loads first
     * and opens only if the record is real.
     *
     * @param session - the session owning the composer.
     * @param reference - the clicked reference (`@p003`, `p003`, `@r012`, …).
     * @returns whether this source claims the gesture.
     */
    openReference(session: PartMentionSession, reference: { readonly ref: string }): boolean {
      const ref = parseMentionRef(reference?.ref ?? '');
      if (!ref || !allowed(session)) return false;
      const cwd = cwdOf(session);
      if (!cwd) return false;
      const hit = cached(session);
      if (hit) return openEntry(hit, ref);
      void load(cwd).then((entry) => { openEntry(entry, ref); }, () => { /* nothing to open */ });
      return true;
    },

    async resolveLabel(session: PartMentionSession, id: string): Promise<string> {
      try {
        if (!allowed(session)) return '';
        const ref = parseMentionRef(id);
        if (!ref) return '';
        const cwd = cwdOf(session);
        if (!cwd) return '';
        const entry = await load(cwd);
        return labelOf(entry, ref);
      } catch {
        return '';
      }
    },
  };
}

/**
 * The cwd of one session from the sessions list snapshot.
 *
 * Same reader the panel uses (see project.ts): `list.getSnapshot()` is the real
 * one in this DSH; `.get?.()` / `.value` stay as shape fallbacks.
 *
 * @param ctx - the injected scope.
 * @param sessionId - the session that owns the composer.
 * @returns its working directory, or '' when it cannot be told.
 */
function sessionCwd(ctx: any, sessionId: string): string {
  try {
    const list = ctx.sessions?.list?.getSnapshot?.()
      ?? ctx.sessions?.list?.get?.()
      ?? ctx.sessions?.list?.value;
    const cwd = list?.byId?.[sessionId]?.cwd;
    return typeof cwd === 'string' ? cwd : '';
  } catch {
    return '';
  }
}

/**
 * The live agent preset of one session from the sessions list snapshot.
 *
 * Mirrors `currentSessionPreset` in project.ts: the `agentPreset` projection is
 * authoritative (it advances when a blank session switches preset); an unknown
 * session or preset yields null, which never counts as Yingzao mode.
 *
 * @param ctx - the injected scope.
 * @param sessionId - the session that owns the composer.
 * @returns the preset id, or null when unknown.
 */
function sessionPreset(ctx: any, sessionId: string): string | null {
  try {
    const list = ctx.sessions?.list?.getSnapshot?.()
      ?? ctx.sessions?.list?.get?.()
      ?? ctx.sessions?.list?.value;
    const value = list?.byId?.[sessionId]?.projectionValues?.agentPreset;
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

/** Read one workspace's products tree. Same route the panel polls. */
async function fetchProducts(cwd: string): Promise<unknown> {
  const response = await fetch(`/api/cad/products?project=${encodeURIComponent(cwd)}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** The user-text rule id and the slot key that renders part references. */
export const PART_REFERENCE_RULE_ID = 'cad-part';
/** The user-text rule id and the slot key that renders assembly references. */
export const ASSEMBLY_REFERENCE_RULE_ID = 'cad-assembly';

/**
 * Match `@pNNN` in a sent message and hand the id to the part renderer.
 *
 * The token grammar is DSH's: `@` + `[\w-]+`. The visible label is resolved at
 * render time from the current corpus; the raw token stays in the hover title.
 *
 * `@pNNN` is deliberately narrow. It must not claim a file token that merely
 * starts with `@`, and a bare `@p003abc` is not one of ours.
 */
export function partReferenceRule(): {
  id: string;
  order: number;
  match(text: string, from: number): { id: string; start: number; end: number; data: { partId: string } } | undefined;
} {
  return {
    id: PART_REFERENCE_RULE_ID,
    // After files/sessions (10/20); a part id is the most specific claim.
    order: 30,
    match(text: string, from: number) {
      const token = /(?<![\w/])@(p\d{3,})\b/g;
      token.lastIndex = from;
      const hit = token.exec(text);
      if (!hit) return undefined;
      return {
        id: PART_REFERENCE_RULE_ID,
        start: hit.index,
        end: hit.index + hit[0].length,
        data: { partId: hit[1]! },
      };
    },
  };
}

/**
 * Match `@rNNN` in a sent message and hand the id to the assembly renderer.
 *
 * Same narrow boundary as parts: a run id is not a file token and must not be
 * claimed inside a word or path.
 */
export function assemblyReferenceRule(): {
  id: string;
  order: number;
  match(text: string, from: number): { id: string; start: number; end: number; data: { runId: string } } | undefined;
} {
  return {
    id: ASSEMBLY_REFERENCE_RULE_ID,
    order: 30,
    match(text: string, from: number) {
      const token = /(?<![\w/])@(r\d{3,})\b/g;
      token.lastIndex = from;
      const hit = token.exec(text);
      if (!hit) return undefined;
      return {
        id: ASSEMBLY_REFERENCE_RULE_ID,
        start: hit.index,
        end: hit.index + hit[0].length,
        data: { runId: hit[1]! },
      };
    },
  };
}

/** Shared span presentation for a resolved part/assembly reference. */
function ReferenceSpan({
  raw, label, open, dataAttr, refId,
}: {
  readonly raw: string;
  readonly label: string;
  readonly open?: () => void;
  readonly dataAttr: string;
  readonly refId: string;
}) {
  const text = label || raw;
  const title = label ? `${label} (${raw})` : raw;
  // Unresolved, unknown, non-CAD, or host-down references stay plain text
  // until a readable label exists; never dress a bare token as a chip.
  if (!label) return React.createElement('span', { title }, text);
  return React.createElement('span', {
    title,
    onClick: open,
    [dataAttr]: refId || undefined,
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '0 4px',
      margin: '0 1px',
      borderRadius: 4,
      background: `var(--dsw-alias-interactive-bg-hover, ${T.chip})`,
      color: 'inherit',
      cursor: open ? 'pointer' : 'default',
      whiteSpace: 'nowrap',
    },
  }, text);
}

/** Props the slot hands the part renderer (`conversation.user.text.node`). */
export interface PartReferenceProps {
  node: { data: { partId: string } };
  raw: string;
  interactive?: boolean;
  resolveLabel?: (partId: string) => Promise<string>;
  openPart?: (partId: string) => void;
}

/**
 * Render one `@pNNN` as the part's readable label (`零件「凳面」· 最新 v003`).
 *
 * Until the products read answers — or when it cannot — the raw token is shown
 * unchanged; a message must never disappear because a host route is down.
 */
export function PartReference({ node, raw, interactive, resolveLabel, openPart }: PartReferenceProps) {
  const partId = node?.data?.partId ?? '';
  const [label, setLabel] = React.useState('');
  React.useEffect(() => {
    let alive = true;
    if (!partId || !resolveLabel) return () => { alive = false; };
    resolveLabel(partId)
      .then((value) => { if (alive) setLabel(value); })
      .catch(() => { /* the raw token is the fallback */ });
    return () => { alive = false; };
  }, [partId, resolveLabel]);
  const open = interactive && label && openPart ? () => openPart(partId) : undefined;
  return ReferenceSpan({ raw, label, open, dataAttr: 'data-cad-part-ref', refId: partId });
}

/** Props the slot hands the assembly renderer (`conversation.user.text.node`). */
export interface AssemblyReferenceProps {
  node: { data: { runId: string } };
  raw: string;
  interactive?: boolean;
  resolveLabel?: (runId: string) => Promise<string>;
  openRun?: (runId: string) => void;
}

/**
 * Render one `@rNNN` as the assembly run's readable label
 * (`装配体「装配间隙 · …」· 通过 · …`), with the same raw fallback as parts.
 */
export function AssemblyReference({ node, raw, interactive, resolveLabel, openRun }: AssemblyReferenceProps) {
  const runId = node?.data?.runId ?? '';
  const [label, setLabel] = React.useState('');
  React.useEffect(() => {
    let alive = true;
    if (!runId || !resolveLabel) return () => { alive = false; };
    resolveLabel(runId)
      .then((value) => { if (alive) setLabel(value); })
      .catch(() => { /* the raw token is the fallback */ });
    return () => { alive = false; };
  }, [runId, resolveLabel]);
  const open = interactive && label && openRun ? () => openRun(runId) : undefined;
  return ReferenceSpan({ raw, label, open, dataAttr: 'data-cad-run-ref', refId: runId });
}

/**
 * Register the `@` source and the sent-message renderers in the client
 * pipeline.
 *
 * Injected on `inputTriggers` rather than added to the plugin's required list:
 * this source is an addition to the panel, and a host without the trigger
 * pipeline (a non-web profile) must lose the group, not the whole plugin.
 *
 * @param ctx - the client plugin context.
 * @param options.tabKind - the sidebar tab kind the panel is declared under.
 */
export function installPartMention(ctx: any, options: { tabKind: string }): void {
  ctx.inject(['inputTriggers', 'sidebarRight'], (scope: any) => {
    const source = createMentionSource({
      cwdOf: (sessionId) => sessionCwd(scope, sessionId),
      presetOf: (sessionId) => sessionPreset(scope, sessionId),
      fetchParts: (cwd) => fetchProducts(cwd),
      openPart: ({ project, partId }) => {
        // Two channels on purpose: params navigate a mounted body, the queued
        // target survives a body that mounts (or is opened by hand) later.
        requestPanelTarget({ project, partId });
        scope.sidebarRight.openTab(options.tabKind, { params: { project, partId } });
      },
      openRun: ({ project, runId }) => {
        requestPanelTarget({ project, runId });
        scope.sidebarRight.openTab(options.tabKind, { params: { project, runId } });
      },
    });
    scope.effect(
      () => scope.inputTriggers.registerSource(source),
      'cad-harness: @part mention source',
    );

    // The other half of the same idea: a sent `@pNNN` / `@rNNN` is a reference
    // a human has to read, so render its readable label instead of the store
    // id. Optional on `uiConversation`: a host without the user-text pipeline
    // keeps the `@` menu (and loses only the decoration).
    const uiConversation = scope.get?.('uiConversation') ?? scope.uiConversation;
    const slots = scope.get?.('slots') ?? scope.slots;
    if (uiConversation?.userText?.register && slots?.inject) {
      scope.effect(() => {
        const disposers: (() => void)[] = [];
        try {
          disposers.push(uiConversation.userText.register(partReferenceRule()));
          disposers.push(uiConversation.userText.register(assemblyReferenceRule()));
        } catch (error) {
          console.warn('[cad-harness] part reference rule not registered:', error);
        }
        try {
          const disposePart = slots.inject('conversation.user.text.node', () => slots.register({
            name: 'conversation.user.text.node',
            key: PART_REFERENCE_RULE_ID,
            priority: 100,
            inject: (sessionId: string) => ({
              resolveLabel: (id: string) => source.resolveLabel({ sessionId }, id),
              openPart: (id: string) => {
                source.openReference({ sessionId }, { ref: `@${id}` });
              },
            }),
          }, PartReference));
          if (typeof disposePart === 'function') disposers.push(disposePart);
          const disposeAssembly = slots.inject('conversation.user.text.node', () => slots.register({
            name: 'conversation.user.text.node',
            key: ASSEMBLY_REFERENCE_RULE_ID,
            priority: 100,
            inject: (sessionId: string) => ({
              resolveLabel: (id: string) => source.resolveLabel({ sessionId }, id),
              openRun: (id: string) => {
                source.openReference({ sessionId }, { ref: `@${id}` });
              },
            }),
          }, AssemblyReference));
          if (typeof disposeAssembly === 'function') disposers.push(disposeAssembly);
        } catch (error) {
          console.warn('[cad-harness] part reference renderer not registered:', error);
        }
        return () => { for (const dispose of disposers) dispose?.(); };
      }, 'cad-harness: @part reference renderer');
    }
  });
}

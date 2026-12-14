// The `@` menu's third group: one row per PART, resolved to its head version.
//
// WHY A ROW PER PART, NOT PER VERSION. The human's unit of work is the part
// ("测试-凳腿"), the agent's unit is the artifact. A row per version would make
// every message carry `v010` — a revision pinned by accident, and stale the
// moment the part is regenerated. The row names the part and shows its head
// version as a hint; the reference itself stays a pointer to the part.
//
// WHY PLAIN TEXT, NOT A COMPOSER CHIP. DSH's reference chips own exactly three
// appearances (file / folder / session); dressing a part as a file would claim
// the file icon for something that is not a file. Instead this source inserts
// `@pNNN` text and declares a lexicon: DSH's text-ref layer styles an
// exactly-matching `@name` token with no icon, and a click on it routes back to
// this source's `openReference` (see ui-input-trigger's reference activation).
//
// WHY SESSION-SCOPED. `@` sources are global in the trigger pipeline, so
// without a filter every conversation in every workspace would list THIS
// project's parts. `candidates()` reads the session's own cwd and answers
// nothing when that workspace has no CAD corpus: in a non-CAD conversation the
// group does not exist at all (an empty source renders no header).
//
// WHY THE PANEL IS OPENED BY KIND + PARAMS. The CAD viewer is one sidebar tab
// (the same one the "模型预览" button opens). `openTab(kind, { params })`
// navigates that tab; the body reads `navigation.params` and selects the part.
// No new tab type, no resource address, no host route.

import type { ProductsResponse } from '../shared/types.ts';
import { coerceProducts } from '../shared/products-wire.ts';
import { t } from './i18n.ts';
import { requestPanelTarget } from './panel-target.ts';
import { currentProject } from './project.ts';
import React from 'react';
import { T } from './tokens.ts';

/** After DSH's own `@` source (files, then sessions: order 30). */
const SOURCE_ORDER = 40;

/** A part as the menu offers it: identity + the head version it resolves to. */
export interface MentionPart {
  readonly id: string;
  readonly name: string;
  /** Newest version id. A part with no version never becomes a row. */
  readonly head: string;
}

/** One menu row, in the shape the trigger pipeline reads. */
export interface PartMentionCandidate {
  /** Identity: menu key, search key, and the pick payload. */
  name: string;
  /** Display title (the part's human name). */
  label: string;
  /** Right-aligned hint: which version this row currently points at. */
  description: string;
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

export interface PartMentionDeps {
  /** cwd of the session that owns the composer; '' when the session is unknown. */
  cwdOf(sessionId: string): string;
  /**
   * The corpus this CONVERSATION is bound to (`cad_session bind`), else its cwd.
   *
   * Why not the cwd: a session can be bound to a sub-project, and the group must
   * list THAT corpus's parts. The binding lives on the host, so this is async.
   */
  projectOf(sessionId: string): Promise<string>;
  /** One workspace's products payload (read-only host route). */
  fetchParts(cwd: string): Promise<unknown>;
  /** Open the CAD tab on one part. The body resolves the head version itself. */
  openPart(target: { project: string; partId: string }): void;
}

export interface PartMentionSource {
  readonly trigger: '@';
  readonly name: string;
  readonly order: number;
  readonly showGroupTitle: boolean;
  warm(session: PartMentionSession): void;
  candidates(session: PartMentionSession, req: PartMentionRequest): Promise<readonly PartMentionCandidate[]>;
  onPick(pick: { readonly candidate: { readonly name: string; readonly value?: string; readonly label?: string } }): { text: string };
  lexicon(session: PartMentionSession): readonly string[] | undefined;
  subscribeLexicon(session: PartMentionSession, listener: () => void): () => void;
  openReference(session: PartMentionSession, reference: { readonly ref: string }): boolean;
  /**
   * The human name behind a part id, for the chat renderer.
   *
   * Reads the same cached products tree the menu uses; an unknown id or a
   * corpus that cannot be read answers '' (the renderer falls back to the raw
   * token). Never throws: a message must render even when the host route is down.
   */
  resolveName(session: PartMentionSession, partId: string): Promise<string>;
}

/** How long a good read is reused; a menu keystroke must not refetch the tree. */
const TTL_READY = 15_000;
/** A failed read retries sooner: the host may just have restarted. */
const TTL_SESSION = 10_000;
/** Failure TTL */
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
 * Filter rows by the typed query: id or name, case-insensitive substring.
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
 * Build one menu row.
 *
 * The title is the human name and the id rides along as the alias the pipeline
 * prints beside it, so the row reads `测试-凳腿 p003` — both units of work in
 * one line.
 *
 * @param part - the part to offer.
 * @returns the row in trigger-candidate shape.
 */
export function mentionRow(part: MentionPart): PartMentionCandidate {
  return {
    name: part.id,
    label: part.name,
    description: t('mention.latest', { version: part.head }),
    value: part.id,
  };
}

/**
 * What a pick inserts: `@p003` plus one trailing space for the next word.
 *
 * DELIBERATELY NO NAME. DSH scans a text reference as `@` + `[\w-]+`: a space —
 * or any CJK character — ends the token, so `@p003 两 个 词` renders as one
 * styled token plus stray plain text. The name therefore lives in the menu row
 * and the panel, where it is free-form; the draft keeps the stable identity.
 *
 * @param id - part id.
 * @returns the draft text.
 */
export function mentionText(id: string): string {
  return `@${id} `;
}

/**
 * The part id inside a clicked `@pNNN` token, or '' when the text is not one.
 *
 * Deliberately narrow: the lexicon already guarantees `p003` is a part, and a
 * broad parser would claim file tokens that merely start with `@`.
 *
 * @param text - the clicked token, e.g. `@p003`.
 * @returns the id, or ''.
 */
export function partIdOf(text: string): string {
  const match = /^@(\S+)/.exec(typeof text === 'string' ? text : '');
  return match ? match[1] : '';
}

/**
 * Assemble the source. Split from `installPartMention` so the cache, the hide
 * rule, the pick text and the click path can be exercised with fake deps (see
 * scripts/accept-part-mention.mjs).
 *
 * @param deps - cwd lookup, the products read, and the panel open.
 * @returns the trigger source.
 */
export function createPartMentionSource(deps: PartMentionDeps): PartMentionSource {
  interface Entry {
    readonly at: number;
    readonly ok: boolean;
    /** Resolved corpus root; the panel must address this, not the session cwd. */
    readonly project: string;
    readonly parts: readonly MentionPart[];
  }
  const settled = new Map<string, Entry>();
  const inflight = new Map<string, Promise<Entry>>();
  /** Session → its corpus + when we learned it (a re-bind must be picked up). */
  const projects = new Map<string, { at: number; cwd: string }>();
  const resolving = new Map<string, Promise<string>>();
  const listeners = new Set<() => void>();

  const alive = (entry: Entry): boolean =>
    Date.now() - entry.at < (entry.ok ? TTL_READY : TTL_FAILED);

  const notify = (): void => {
    for (const listener of listeners) {
      try { listener(); } catch { /* one listener must not break the others */ }
    }
  };

  const projectNow = (session: PartMentionSession): string => {
    const hit = projects.get(session.sessionId);
    return hit && Date.now() - hit.at < TTL_SESSION ? hit.cwd : '';
  };

  /**
   * Resolve (and cache) the corpus this session is bound to.
   *
   * The binding is what the agent bound the conversation to; the cwd is only the
   * fallback for sessions that never bound one. A re-bind lands within
   * `TTL_SESSION` because a cached answer expires instead of living forever.
   */
  const resolveProject = (session: PartMentionSession): Promise<string> => {
    const hit = projects.get(session.sessionId);
    if (hit && Date.now() - hit.at < TTL_SESSION) return Promise.resolve(hit.cwd);
    const running = resolving.get(session.sessionId);
    if (running) return running;
    const fallback = ((): string => { try { return deps.cwdOf(session.sessionId) || ''; } catch { return ''; } })();
    const request = Promise.resolve()
      .then(() => deps.projectOf(session.sessionId))
      .catch(() => fallback)
      .then((value) => {
        const cwd = typeof value === 'string' && value ? value : fallback;
        projects.set(session.sessionId, { at: Date.now(), cwd });
        notify();
        return cwd;
      })
      .finally(() => { resolving.delete(session.sessionId); });
    resolving.set(session.sessionId, request);
    return request;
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
        };
        settled.set(cwd, entry);
        return entry;
      }, () => {
        // A route that is down or older than this build is not an error row:
        // the group simply stays absent, and the retry is the next keystroke.
        const entry: Entry = { at: Date.now(), ok: false, project: cwd, parts: [] };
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

  return {
    trigger: '@',
    // The trigger contract has no separate label field: the source `name` IS the
    // group header, so it goes through the glossary like every other label.
    name: t('mention.sourceName'),
    order: SOURCE_ORDER,
    // The title row is what makes it read as a group of parts, not stray rows.
    showGroupTitle: true,

    warm(session: PartMentionSession): void {
      void resolveProject(session).then((cwd) => { if (cwd) void load(cwd); });
    },

    async candidates(session: PartMentionSession, req: PartMentionRequest): Promise<readonly PartMentionCandidate[]> {
      const cwd = await resolveProject(session);
      // No cwd = cannot name a corpus; no corpus = no rows (see module note).
      if (!cwd) return [];
      const entry = await load(cwd);
      if (req.signal.aborted) return [];
      return matchMentionParts(entry.parts, req.query).map(mentionRow);
    },

    onPick({ candidate }): { text: string } {
      return { text: mentionText(candidate.value ?? candidate.name) };
    },

    lexicon(session: PartMentionSession): readonly string[] | undefined {
      const cwd = projectNow(session);
      const entry = cwd ? settled.get(cwd) : undefined;
      // Undefined = not read yet: no decoration, never a fetch (render path).
      if (!entry) return undefined;
      return entry.ok ? entry.parts.map((part) => part.id) : [];
    },

    subscribeLexicon(_session: PartMentionSession, listener: () => void): () => void {
      // Not keyed by corpus: the corpus may only resolve after the subscribe, and
      // a re-bind must wake the decoration too. There are one or two composers.
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    /**
     * A click on the draft's `@p003` token: open the CAD tab on that part.
     *
     * The click can arrive before the first read (a session opened on a warm
     * cache gets it instantly; a cold one must not silently swallow the
     * gesture), so a cold cache loads first and opens only if the part is real.
     *
     * @param session - the session owning the composer.
     * @param reference - the clicked token text, e.g. `@p003`.
     * @returns whether this source claims the gesture.
     */
    openReference(session: PartMentionSession, reference: { readonly ref: string }): boolean {
      const id = partIdOf(reference?.ref ?? '');
      if (!id) return false;
      const open = (entry: Entry): void => {
        if (!entry.parts.some((part) => part.id === id)) return;
        deps.openPart({ project: entry.project, partId: id });
      };
      const cached = projectNow(session);
      if (cached) {
        const hit = settled.get(cached);
        if (hit && alive(hit)) {
          if (!hit.parts.some((part) => part.id === id)) return false;
          open(hit);
          return true;
        }
        void load(cached).then(open, () => { /* nothing to open */ });
        return true;
      }
      // Cold: without any workspace this session has no corpus to claim.
      let fallback = '';
      try { fallback = deps.cwdOf(session.sessionId) || ''; } catch { fallback = ''; }
      if (!fallback) return false;
      void resolveProject(session)
        .then((cwd) => (cwd ? load(cwd).then(open) : undefined))
        .catch(() => { /* nothing to open */ });
      return true;
    },

    async resolveName(session: PartMentionSession, partId: string): Promise<string> {
      try {
        const cwd = await resolveProject(session);
        if (!cwd) return '';
        const entry = await load(cwd);
        return entry.parts.find((part) => part.id === partId)?.name ?? '';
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
 * The corpus this conversation is bound to (`cad_session bind`), else its cwd.
 *
 * MUST be the binding, not the cwd: a conversation can be bound to a sub-project
 * and the `@` group has to list that sub-project's parts (2026-12-04 report).
 *
 * @param ctx - the injected scope (sessions list for the cwd fallback).
 * @param sessionId - the session owning the composer.
 * @returns the bound project root, or the cwd when nothing is bound (or the
 *   host predates the binding route).
 */
async function sessionProject(ctx: any, sessionId: string): Promise<string> {
  const cwd = sessionCwd(ctx, sessionId);
  const panel = currentProject();
  let resolved = '';
  let source = 'cwd';
  try {
    const response = await fetch(`/api/cad/binding?session=${encodeURIComponent(sessionId)}`, {
      headers: { accept: 'application/json' },
    });
    if (response.ok) {
      const data = await response.json();
      const root = typeof data?.projectRoot === 'string' ? data.projectRoot.trim() : '';
      if (root) {
        resolved = root;
        source = 'binding';
      }
    } else {
      source = `binding-route-${response.status}`;
    }
  } catch {
    source = 'binding-route-down';
  }
  // A host that predates the binding route cannot answer "which corpus is this
  // conversation bound to"; the panel's own selection is the next best answer
  // (in a CAD conversation the human is looking at exactly that corpus).
  if (!resolved && panel) {
    resolved = panel;
    source = 'panel';
  }
  if (!resolved) resolved = cwd;
  console.info('[cad-harness] mention corpus', source, resolved);
  return resolved;
}

/** Read one workspace's products tree. Same route the panel polls. */
async function fetchProducts(cwd: string): Promise<unknown> {
  const response = await fetch(`/api/cad/products?project=${encodeURIComponent(cwd)}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** The user-text rule id and the slot key that renders it. */
export const PART_REFERENCE_RULE_ID = 'cad-part';

/**
 * Match `@pNNN` in a sent message and hand the id to the part renderer.
 *
 * The token grammar is DSH's: `@` + `[\w-]+`, so the draft can only carry the
 * stable id (see `mentionText`). The NAME is resolved at render time, which is
 * why this rule exists at all: without it a message keeps saying `@p003` long
 * after the menu and the panel started saying `凳面`.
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

/** Props the slot hands the renderer (see `conversation.user.text.node`). */
export interface PartReferenceProps {
  node: { data: { partId: string } };
  raw: string;
  interactive?: boolean;
  resolveName?: (partId: string) => Promise<string>;
  openPart?: (partId: string) => void;
}

/**
 * Render one `@pNNN` as the part's human name.
 *
 * The raw token is kept in `title`, so hovering still shows the exact reference
 * that will be sent. Until the products read answers — or when it cannot — the
 * raw token is shown unchanged; a message must never disappear because a host
 * route is down. No chip primitive is imported on purpose: this is a label, and
 * a plain span keeps the plugin's client bundle free of a UI package it does not
 * otherwise depend on.
 */
export function PartReference({ node, raw, interactive, resolveName, openPart }: PartReferenceProps) {
  const partId = node?.data?.partId ?? '';
  const [name, setName] = React.useState('');
  React.useEffect(() => {
    let alive = true;
    if (!partId || !resolveName) return () => { alive = false; };
    resolveName(partId)
      .then((value) => { if (alive) setName(value); })
      .catch(() => { /* the raw token is the fallback */ });
    return () => { alive = false; };
  }, [partId, resolveName]);
  const label = name || raw;
  const title = name ? `${name} (${raw})` : raw;
  const open = interactive && name && openPart ? () => openPart(partId) : undefined;
  return React.createElement('span', {
    title,
    onClick: open,
    'data-cad-part-ref': partId || undefined,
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
  }, label);
}

/**
 * Register the group in the client `@` pipeline.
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
    const source = createPartMentionSource({
      cwdOf: (sessionId) => sessionCwd(scope, sessionId),
      projectOf: (sessionId) => sessionProject(scope, sessionId),
      fetchParts: (cwd) => fetchProducts(cwd),
      openPart: ({ project, partId }) => {
        // Two channels on purpose: params navigate a mounted body, the queued
        // target survives a body that mounts (or is opened by hand) later.
        requestPanelTarget({ project, partId });
        scope.sidebarRight.openTab(options.tabKind, { params: { project, partId } });
      },
    });
    scope.effect(
      () => scope.inputTriggers.registerSource(source),
      'cad-harness: @part mention source',
    );

    // The other half of the same idea: a sent `@p003` is a reference a human
    // has to read, so render the part's name instead of the store id. Optional
    // on `uiConversation`: a host without the user-text pipeline keeps the `@`
    // menu (and loses only the decoration).
    const uiConversation = scope.get?.('uiConversation') ?? scope.uiConversation;
    const slots = scope.get?.('slots') ?? scope.slots;
    if (uiConversation?.userText?.register && slots?.inject) {
      scope.effect(() => {
        const disposers: (() => void)[] = [];
        try {
          disposers.push(uiConversation.userText.register(partReferenceRule()));
        } catch (error) {
          console.warn('[cad-harness] part reference rule not registered:', error);
        }
        try {
          const disposeSlot = slots.inject('conversation.user.text.node', () => slots.register({
            name: 'conversation.user.text.node',
            key: PART_REFERENCE_RULE_ID,
            priority: 100,
            inject: (sessionId: string) => ({
              resolveName: (partId: string) => source.resolveName({ sessionId }, partId),
              openPart: (partId: string) => {
                source.openReference({ sessionId }, { ref: `@${partId}` });
              },
            }),
          }, PartReference));
          if (typeof disposeSlot === 'function') disposers.push(disposeSlot);
        } catch (error) {
          console.warn('[cad-harness] part reference renderer not registered:', error);
        }
        return () => { for (const dispose of disposers) dispose?.(); };
      }, 'cad-harness: @part reference renderer');
    }
  });
}

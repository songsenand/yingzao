// The panel's live view of the agent's attention pins (per conversation).
//
// WHY POLL AND NOT A CLIENT EVENT. The pins are written by a host tool call and
// read by the browser. There is no client channel from a tool result to the
// panel — the chat card that carries it may never mount again (virtualized
// transcript) — so the panel asks the host on the same 3 s cadence as the
// products tree. The payload is a handful of rows, and a hidden tab polls nothing.
//
// WHY SESSION-KEYED. The panel tab is per conversation: a pin raised elsewhere
// must never appear here, and a session switch must drop the previous list in
// the same tick, not after the reply arrives.

import { currentSessionId } from './project.ts';
import { coerceProducts } from '../shared/products-wire.ts';
import { parseMachine } from './assembly';
import type { AttentionPartView, AttentionPinView } from './attention-view.ts';

export type { AttentionPinView } from './attention-view.ts';

export interface AttentionSnapshot {
  readonly sessionId: string;
  readonly pins: readonly AttentionPinView[];
  readonly spent: readonly string[];
  readonly error: string | null;
  /** When the last reply landed (0 = never). */
  readonly at: number;
}

const POLL_MS = 3000;

let snapshot: AttentionSnapshot = { sessionId: '', pins: [], spent: [], error: null, at: 0 };
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const emit = (): void => {
  for (const listener of listeners) {
    try { listener(); } catch { /* one subscriber must not break the others */ }
  }
};

const visible = (): boolean =>
  typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** One poll: the session's list, dropped if the session changed mid-flight. */
async function tick(): Promise<void> {
  if (!visible()) return;
  const sessionId = currentSessionId();
  if (!sessionId) {
    if (snapshot.sessionId) {
      snapshot = { sessionId: '', pins: [], spent: [], error: null, at: 0 };
      emit();
    }
    return;
  }
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const response = await fetch(`/api/cad/attention-pins?session=${encodeURIComponent(sessionId)}`, {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as { pins?: unknown; spent?: unknown };
      if (currentSessionId() !== sessionId) return;
      snapshot = {
        sessionId,
        pins: Array.isArray(data?.pins) ? data.pins as AttentionPinView[] : [],
        spent: Array.isArray(data?.spent) ? data.spent.filter((key): key is string => typeof key === 'string') : [],
        error: null,
        at: Date.now(),
      };
    } catch (error) {
      if (currentSessionId() !== sessionId) return;
      snapshot = { ...snapshot, sessionId, error: String((error as Error)?.message ?? error) };
    } finally {
      inflight = null;
      emit();
    }
  })();
  return inflight;
}

function startTimer(): void {
  if (timer) return;
  timer = setInterval(() => { void tick(); }, POLL_MS);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
}

function stopTimer(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
}

function onVisibility(): void {
  if (visible()) void tick();
}

/**
 * Subscribe to the session's attention list.
 *
 * Replays the current snapshot immediately (a panel mounting late must not wait
 * a tick) and starts polling; the last subscriber stops the timer.
 *
 * @param listener - called on every snapshot change.
 * @returns unsubscribe.
 */
export function subscribeAttention(listener: () => void): () => void {
  listeners.add(listener);
  startTimer();
  if (snapshot.at) listener();
  void tick();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopTimer();
  };
}

/** The last snapshot (never a fetch). */
export function attentionSnapshot(): AttentionSnapshot {
  return snapshot;
}

// Debug hook: `__cadAttention()` in the console answers "what does the page
// actually know about attention right now" without a build or a restart.
if (typeof globalThis !== 'undefined') {
  (globalThis as { __cadAttention?: () => AttentionSnapshot }).__cadAttention = () => snapshot;
}

/**
 * Mark one pin spent, optimistically.
 *
 * The strip must yield on the click, not after a round trip; the next poll
 * reconciles a failed write (the pin reappears, which is the safe direction).
 *
 * @param key - the pin's record key (`version:v010`).
 */
export async function spendAttentionNow(key: string): Promise<void> {
  const sessionId = currentSessionId();
  if (!sessionId) return;
  if (!snapshot.spent.includes(key)) {
    snapshot = { ...snapshot, spent: [...snapshot.spent, key] };
    emit();
  }
  try {
    await fetch('/api/cad/attention-pins/spend', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: sessionId, key }),
    });
  } catch {
    /* the next poll drops the optimistic entry and the pin comes back */
  }
}


/**
 * Parts of one project, for the chat tail — cached and deduped.
 *
 * The panel has this tree already; the chat does not. The tail only needs it to
 * answer "is that pin still current", so it fetches the same read-only products
 * payload and reuses it for 15 s like the panel's own poller does.
 *
 * @param project - resolved corpus root.
 * @returns the parts (empty on any failure, which hides the pin rather than lying).
 */
const partsCache = new Map<string, { at: number; parts: readonly AttentionPartView[] }>();
const partsInflight = new Map<string, Promise<readonly AttentionPartView[]>>();
const PARTS_TTL = 15_000;

export async function projectParts(project: string): Promise<readonly AttentionPartView[]> {
  if (!project) return [];
  const hit = partsCache.get(project);
  if (hit && Date.now() - hit.at < PARTS_TTL) return hit.parts;
  const running = partsInflight.get(project);
  if (running) return running;
  const request = (async () => {
    try {
      const response = await fetch(`/api/cad/products?project=${encodeURIComponent(project)}`, {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parts = (coerceProducts(await response.json()).parts ?? []) as readonly AttentionPartView[];
      partsCache.set(project, { at: Date.now(), parts });
      return parts;
    } catch {
      partsCache.set(project, { at: Date.now(), parts: [] });
      return [] as readonly AttentionPartView[];
    } finally {
      partsInflight.delete(project);
    }
  })();
  partsInflight.set(project, request);
  return request;
}


/**
 * Versions the current revision was handed over as, for the chat tail.
 *
 * A delivery receipt is revision-scoped; the assembly manifest maps it back to
 * the versions the human actually received. No receipt = nothing delivered, and
 * the tail must not invent one.
 *
 * @param project - resolved corpus root.
 * @returns version ids (empty when nothing was delivered or the read failed).
 */
const deliveredCache = new Map<string, { at: number; versions: readonly string[] }>();
const deliveredInflight = new Map<string, Promise<readonly string[]>>();

export async function deliveredFor(project: string): Promise<readonly string[]> {
  if (!project) return [];
  const hit = deliveredCache.get(project);
  if (hit && Date.now() - hit.at < PARTS_TTL) return hit.versions;
  const running = deliveredInflight.get(project);
  if (running) return running;
  const request = (async () => {
    try {
      const state = await fetch(`/api/cad/deliver/state?project=${encodeURIComponent(project)}`, {
        headers: { accept: 'application/json' },
      }).then((response) => (response.ok ? response.json() : null));
      if (!state?.receipt) {
        deliveredCache.set(project, { at: Date.now(), versions: [] });
        return [] as readonly string[];
      }
      const raw = await fetch(`/api/cad/assembly/manifest?project=${encodeURIComponent(project)}`, {
        headers: { accept: 'application/json' },
      }).then((response) => (response.ok ? response.json() : null));
      const machine = parseMachine(raw);
      const versions = (machine?.nodes ?? [])
        .map((node) => node.version)
        .filter((id): id is string => typeof id === 'string');
      deliveredCache.set(project, { at: Date.now(), versions });
      return versions;
    } catch {
      deliveredCache.set(project, { at: Date.now(), versions: [] });
      return [] as readonly string[];
    } finally {
      deliveredInflight.delete(project);
    }
  })();
  deliveredInflight.set(project, request);
  return request;
}

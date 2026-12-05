// Attention pins: what the agent asked a human to look at, per session.
//
// WHY A HOST-SIDE FILE AND NOT THE CHAT ONLY. The authoritative statement is the
// tool result in the session log (it survives reload, fork and audit). But the
// panel cannot depend on a chat card still being mounted — the transcript is
// virtualized, and an old turn may never re-render — so the live copy lives
// here, beside the per-session project binding the plugin already writes.
//
// WHAT IS STORED IS NOT THE STATE. Only pins (`what`, `where`, `when`) and the
// record keys the human has spent. `live` / `expired` / `spent` are DERIVED at
// read time from the corpus (head version, retirement, run staleness) — so a
// version superseded while the panel was closed reads as expired with no
// cleanup job, and this file never has to know what "current" means.
//
// WHY ONE FILE PER SESSION. The panel tab is per session; a pin raised in one
// conversation must not appear in another. Session ids are sanitized through the
// same helper the project binding uses, so both files share one namespace.

import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { safeSessionId, sessionBindingsDir } from './project.ts';
import { writeJsonAtomic } from './file-lock.ts';

export type AttentionRecordKind = 'version' | 'run';

/** One "please look at this record" raised by the agent. */
export interface AttentionPin {
  /** Stable identity `${kind}:${id}` — one pin per record, refreshed on re-pin. */
  key: string;
  /**
   * The part the record belongs to; the menu/panel say the name, this says who.
   * Absent for a run pin with no part anchor (a physics scene built from inline
   * SCAD cites no version): the run is still the thing being pointed at.
   */
  partId?: string;
  /** The resolved corpus root (absolute), so the panel never has to guess. */
  project: string;
  kind: AttentionRecordKind;
  id: string;
  /** ISO timestamp of the latest raise. */
  at: string;
  /** Session log seq at raise time; lets the chat map the pin to its turn. */
  seq?: number;
  /** One human sentence from the agent: why look here. */
  note?: string;
}

/** The whole per-session attention document. */
export interface AttentionState {
  /** Newest first. */
  pins: AttentionPin[];
  /** Record keys the human has spent (opened or acknowledged). */
  spent: string[];
}

/** A session's attention is a handful of rows, not a log; bound the file. */
const MAX_PINS = 50;
const MAX_SPENT = 200;

/** The per-session attention file, in the same directory as the project binding. */
export function attentionPath(sessionId: string): string {
  return join(sessionBindingsDir(), `${safeSessionId(sessionId)}.attention.json`);
}

/** Shape check for one row read back from disk; garbage is dropped, not thrown. */
function isPin(value: unknown): value is AttentionPin {
  const pin = value as Partial<AttentionPin> | null;
  return Boolean(pin)
    && typeof pin!.key === 'string'
    && (pin!.partId === undefined || typeof pin!.partId === 'string')
    && typeof pin!.project === 'string'
    && (pin!.kind === 'version' || pin!.kind === 'run')
    && typeof pin!.id === 'string'
    && typeof pin!.at === 'string';
}

/**
 * Read one session's attention.
 *
 * A missing file is the normal empty state (no agent has asked for attention
 * yet) and a corrupt one must not take the panel down: both read as empty, and
 * the next pin rewrites the file.
 *
 * @param sessionId - the conversation that owns the panel tab.
 * @returns the stored pins (newest first) and spent keys.
 */
export async function readAttention(sessionId: string): Promise<AttentionState> {
  try {
    const raw = JSON.parse(await readFile(attentionPath(sessionId), 'utf8')) as Partial<AttentionState> | null;
    const pins = Array.isArray(raw?.pins) ? raw!.pins.filter(isPin) : [];
    const spent = Array.isArray(raw?.spent)
      ? raw!.spent.filter((key): key is string => typeof key === 'string')
      : [];
    pins.sort((left, right) => right.at.localeCompare(left.at));
    return { pins: pins.slice(0, MAX_PINS), spent: spent.slice(-MAX_SPENT) };
  } catch {
    return { pins: [], spent: [] };
  }
}

/**
 * Raise (or re-raise) one pin.
 *
 * Re-pinning the same record refreshes its note and timestamp instead of
 * stacking a second row. A different record of the same part is kept: the old
 * one expires on its own once the part moves on, and keeping it is what lets
 * the human still open history from the transcript.
 *
 * @param sessionId - the conversation that raised it.
 * @param pin - validated pin payload (project/part/record resolved by the caller).
 * @returns the stored pin.
 */
export async function pinAttention(
  sessionId: string,
  pin: Omit<AttentionPin, 'key' | 'at'> & { at?: string },
): Promise<AttentionPin> {
  const next: AttentionPin = {
    ...pin,
    key: `${pin.kind}:${pin.id}`,
    at: pin.at ?? new Date().toISOString(),
  };
  const state = await readAttention(sessionId);
  const pins = [next, ...state.pins.filter((row) => row.key !== next.key)]
    .sort((left, right) => right.at.localeCompare(left.at))
    .slice(0, MAX_PINS);
  // A re-raise is a NEW ask: the previous acknowledgement spent the old one,
  // not this one. Keeping it spent would make the agent's second invitation
  // invisible with no way to tell why.
  const spent = state.spent.filter((key) => key !== next.key);
  await write(sessionId, { pins, spent });
  return next;
}

/**
 * Mark one pin as spent (the human opened it, or pressed "知道了").
 *
 * Idempotent: a second acknowledgement is a no-op. An unknown key is still
 * recorded — the human's intent outlives a row lost to a cap.
 *
 * @param sessionId - the conversation that owns the panel tab.
 * @param key - the pin's record key (`version:v010`).
 * @returns the resulting spent list.
 */
export async function spendAttention(sessionId: string, key: string): Promise<string[]> {
  const state = await readAttention(sessionId);
  if (state.spent.includes(key)) return state.spent;
  const spent = [...state.spent, key].slice(-MAX_SPENT);
  await write(sessionId, { pins: state.pins, spent });
  return spent;
}

/** Write the document, creating the sessions directory on the first pin. */
async function write(sessionId: string, state: AttentionState): Promise<void> {
  const path = attentionPath(sessionId);
  await mkdir(dirname(path), { recursive: true });
  await writeJsonAtomic(path, state);
}

// "Show me THIS part, here": the one hand-off from an attention pin (or an `@`
// click) to the panel body.
//
// WHY NOT ONLY `openTab(params)`. Params are the clean channel, but they only
// exist if the body actually receives the sidebar's `useTabInfo` reader, and a
// body opened cold (or re-opened by hand) may never see the navigating open.
// The user's report was exactly that: the notice appeared, the panel opened,
// nothing was selected. So the target is ALSO queued here, in process, until a
// mounted panel consumes it — the panel may be opened a minute later by hand and
// still land on the right part.
//
// The queue holds one target: attention is "where to look next", not a history.

export interface PanelTarget {
  /** Resolved corpus root (absolute). */
  readonly project: string;
  readonly partId: string;
  /** Exact record to land on; omitted = the part's head version. */
  readonly versionId?: string;
}

export interface QueuedPanelTarget extends PanelTarget {
  /** Monotonic id so a consumer can tell a re-request from the one it took. */
  readonly token: number;
  readonly at: number;
}

let queued: QueuedPanelTarget | null = null;
let token = 0;
const listeners = new Set<(target: QueuedPanelTarget) => void>();

/**
 * Ask the panel to show one part (and optionally one version).
 *
 * Keeps the target queued and notifies a mounted panel. Callers also call
 * `openTab`; this function never opens anything itself, so the entry point owns
 * the "may I steal the view" decision.
 *
 * @param target - project + part (+ optional version).
 * @returns the queued target with its token.
 */
export function requestPanelTarget(target: PanelTarget): QueuedPanelTarget {
  token += 1;
  queued = { ...target, token, at: Date.now() };
  for (const listener of listeners) {
    try { listener(queued); } catch { /* one subscriber must not break the others */ }
  }
  return queued;
}

/**
 * Take the queued target (once).
 *
 * @returns the target, or null when nothing is pending.
 */
export function takePanelTarget(): QueuedPanelTarget | null {
  const target = queued;
  queued = null;
  return target;
}

/**
 * Subscribe to future requests. The callback runs for requests made while the
 * panel is mounted; a request made while it is closed stays queued.
 *
 * @param listener - called with each new target.
 * @returns unsubscribe.
 */
export function subscribePanelTarget(listener: (target: QueuedPanelTarget) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}


/**
 * May a target take the panel's view?
 *
 * A hidden panel (collapsed column, or a tab the human is not looking at) has
 * no view worth protecting: the invitation wins, even over a selection left
 * from minutes ago. Only a VISIBLE panel whose selection the human made by hand
 * keeps its place — that is the "notice, don't overwrite" rule.
 *
 * @param input.visible - the CAD tab is on screen right now.
 * @param input.source - who made the current selection.
 * @param input.same - the target already is the current record.
 * @returns whether the panel should navigate.
 */
export function shouldApplyPanelTarget(input: {
  readonly visible: boolean;
  readonly source: 'user' | 'agent';
  readonly same: boolean;
}): boolean {
  if (!input.visible) return true;
  return input.source === 'agent' || input.same;
}

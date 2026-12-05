// One click from a finished simulation to its playback.
//
// WHY A PIN AND NOT A HINT STRING. The tool result can only describe a path,
// and the model describes it wrong: the same two conversations said
// "运行 → 整体及仿真 → r023" and "运行 → r007" for runs that live in the same
// list. A pin is a durable, clickable statement the panel already renders under
// the turn that raised it, and it points at the run id — not at a guess about
// the navigation.
//
// WHY THE FIRST CITED PART. A pin must name a part (the panel's liveness rule
// keys on it, and every cited part carries the run in `part.runs`). A run with
// no cited versions (an inline-SCAD scene) has no part to hang it on, so it gets
// no pin; the panel still lists it under 仿真.
//
// WHY BEST-EFFORT. A pin is a convenience: failing to write it must never turn
// a finished simulation into a failed tool call.

import { pinAttention } from './attention.ts';
import { projectStoresFor, sessionIdOf } from './project.ts';
import { readManifest } from './version.ts';

/**
 * Pin a finished run for this conversation.
 *
 * @param exec - the tool execution (session + project).
 * @param sourceVersionIds - versions the run was computed on (order matters:
 *   the first one with a part id becomes the pin's part).
 * @param runId - the run to open, e.g. `r023`.
 * @param note - one short line for the chat strip (e.g. "机构回放").
 * @returns whether a pin was written.
 */
export async function pinRunAttention(
  exec: unknown,
  sourceVersionIds: readonly string[],
  runId: string,
  note: string,
): Promise<boolean> {
  try {
    const sessionId = sessionIdOf(exec);
    if (!sessionId) return false;
    const project = await projectStoresFor(exec);
    const { versions } = await readManifest(project.store);
    const versionToPart = new Map(
      versions
        .map((v) => [v.id, v.partId] as const)
        .filter(([, partId]) => typeof partId === 'string' && partId.length > 0) as [string, string][],
    );
    const partId = sourceVersionIds
      .map((id) => versionToPart.get(id))
      .find((id): id is string => typeof id === 'string');
    const seq = (exec as { agent?: { session?: { seq?: unknown } } })?.agent?.session?.seq;
    await pinAttention(sessionId, {
      ...(partId ? { partId } : {}),
      project: project.cwd,
      kind: 'run',
      id: runId,
      ...(note ? { note } : {}),
      ...(typeof seq === 'number' ? { seq } : {}),
    });
    return true;
  } catch {
    // A missing session, an unreadable manifest, or a read-only corpus: the run
    // is still committed, and the panel still lists it.
    return false;
  }
}

// `cad_deliver invite`: the agent's attention proposal, pinned to one record.
//
// NOT `attention`: cad_inspect already owns that word for geometry hot spots. This
// action is about a human's eyes, not a mesh's curvature.
//
// WHAT THIS IS NOT. It is not "open the panel" — the panel is the human's. It
// is a durable statement: "this exact version is worth your eyes", written to
// the per-session attention store the panel reads. The human decides when (and
// whether) to look; the agent must never claim they did.
//
// WHY THE HOST VALIDATES. A pin is a promise about a record: `v010` must exist,
// its part must not be retired, and the project must be the one the caller is
// allowed to see. The panel receives {project, partId, versionId} and trusts it;
// validating here is what keeps the client from inventing a target.
//
// WHY THE NOTE IS OPTIONAL BUT BOUNDED. One sentence ("看这个倒角") is what makes
// attention actionable; unbounded prose turns the inbox into a second chat.

import { pinAttention } from './attention.ts';
import { findPartById } from './parts.ts';
import { projectStores, resolveProjectCwd, sessionIdOf } from './project.ts';
import { readManifest } from './version.ts';
import type { LegacyTool } from './surface.ts';

/** A note is a pointer, not a message: bound it so the inbox stays scannable. */
const NOTE_MAX = 200;

export function createInviteTool(_ctx: unknown): LegacyTool {
  return {
    name: 'raise_attention',
    description:
      'Ask the human to look at ONE specific version: "this is worth your eyes". It writes a durable attention ' +
      'entry for this conversation, which the CAD panel lists under 待关注 with the note you give. A FRESH invitation ' +
      'opens the CAD panel (or brings it forward) and shows that version; it never overwrites a selection the human ' +
      'made by hand, and it is not review or delivery evidence. The entry stops being relevant on its own once that ' +
      'version is no longer the part\'s newest, the part is retired, the delivery is accepted, or the human ' +
      'acknowledges it — never re-raise the same point to "make sure".',
    parameters: {
      versionId: {
        type: 'string', required: true,
        description: 'The version to point at, e.g. "v010" (a version id, not a part or run id).',
      },
      note: {
        type: 'string',
        description: 'One sentence: what to look at and why (e.g. "倒角只剩 0.4 mm，看这里是否够"). Max 200 chars.',
      },
    },
    surface: {
      id: 'cad_deliver',
      action: 'invite',
      summary: 'Ask the human to look at one version; the panel lists it under 待关注.',
    },
    async execute(rawArgs: unknown, exec: any): Promise<any> {
      const args = (rawArgs ?? {}) as { versionId?: unknown; note?: unknown };
      const versionId = String(args.versionId ?? '').trim();
      if (!versionId) throw new Error('cad_deliver invite: missing required property "versionId"');
      if (!/^v\d+$/.test(versionId)) {
        throw new Error(
          `cad_deliver invite: "${versionId}" is not a version id — attention points at a version (vNNN), ` +
          'not a part (pNNN) or a run (rNNN).',
        );
      }
      const sessionId = sessionIdOf(exec);
      if (!sessionId) {
        throw new Error('cad_deliver invite: this call needs a session — attention is per conversation.');
      }
      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });
      const project = projectStores(cwd);
      const { versions } = await readManifest(project.store);
      const version = versions.find((row) => row.id === versionId);
      if (!version) {
        const known = versions.map((row) => row.id);
        throw new Error(
          `cad_deliver invite: unknown version "${versionId}" — this project has ${known.length} version(s): ` +
          `${known.slice(0, 8).join(', ')}${known.length > 8 ? ', …' : ''}.`,
        );
      }
      const partId = version.partId;
      if (!partId) {
        throw new Error(
          `cad_deliver invite: version "${versionId}" predates parts (no partId), so there is no part to name.`,
        );
      }
      const part = await findPartById(project.partStore, partId);
      if (!part) {
        throw new Error(`cad_deliver invite: version "${versionId}" names part "${partId}", which is not in the corpus.`);
      }
      if (part.retiredAt) {
        throw new Error(
          `cad_deliver invite: part "${part.id}" (${part.name}) is retired — attention on history would be ` +
          'spent the moment it is raised. Point at the part that replaced it, or leave the human to history.',
        );
      }
      const note = typeof args.note === 'string' ? args.note.trim().slice(0, NOTE_MAX) : '';
      // The seq pins the raise to one turn, so the chat's turn tail can show it
      // under that turn (and nowhere else) after a reload.
      const seq = (exec as { agent?: { session?: { seq?: unknown } } })?.agent?.session?.seq;
      const pin = await pinAttention(sessionId, {
        partId: part.id,
        project: cwd,
        kind: 'version',
        id: version.id,
        ...(note ? { note } : {}),
        ...(typeof seq === 'number' ? { seq } : {}),
      });
      return {
        effect: `attention raised on ${part.name} ${version.id} — the panel shows it (opens if closed); do not claim they looked`,
        versionId: version.id,
        partId: part.id,
        partName: part.name,
        project: cwd,
        key: pin.key,
        at: pin.at,
        ...(note ? { note } : {}),
      };
    },
  };
}

/** Wire the action into the surface map, beside defer/present. */
export function registerInvite(tools: Map<string, LegacyTool>, ctx: any): void {
  tools.set('raise_attention', createInviteTool(ctx));
}

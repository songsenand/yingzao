// CAD-owned "not delivering yet" declaration.
//
// The delivery reminder ladder stops at `defer`: an agent that is still
// iterating can say so once per revision with a reason, and the gate will not
// follow up or escalate for that revision. A new revision makes the defer stale,
// so silence is never inherited by a later design state.

import { resolveProjectCwd } from './project.ts';
import { deliveryRevision, writeDeliveryDefer } from './delivery-state.ts';
import type { LegacyTool } from './surface.ts';

export interface DeferDeliveryDeps {
  revision?: (projectRoot: string) => Promise<string>;
}

export function createDeferDeliveryTool(_ctx: any, deps: DeferDeliveryDeps = {}): LegacyTool {
  const revisionOf = deps.revision ?? deliveryRevision;
  return {
    name: 'defer_delivery',
    description:
      'Declare that the current revision is NOT being delivered yet, with a reason. ' +
      'This stops the delivery reminder/escalation for that revision only; the next revision must defer again. ' +
      'It is NOT a delivery and NOT a pass — nothing is verified or accepted. ' +
      'After calling it, say plainly to the user that the design is not delivered and what remains.',
    parameters: {
      reason: {
        type: 'string', required: true,
        description: 'Why this revision is not being delivered yet (e.g. "still iterating on the linkage geometry").',
      },
    },
    surface: {
      id: 'cad_deliver',
      action: 'defer',
      summary: 'Declare "NOT delivered yet" (not a pass) for this revision; stops the delivery reminder.',
    },
    async execute(rawArgs: unknown, exec: any): Promise<any> {
      const reason = String((rawArgs as { reason?: unknown })?.reason ?? '').trim();
      if (!reason) throw new Error('cad_deliver defer: missing required property "reason"');
      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });
      const revision = await revisionOf(cwd);
      const record = await writeDeliveryDefer(cwd, revision, reason);
      return {
        effect: `NOT DELIVERED — deferred for revision ${revision} (not a pass): ${reason}`,
        delivered: false,
        verdict: 'not-delivered',
        revision,
        reason: record.reason,
        note: 'Deferred means NOT delivered. Tell the user this explicitly, list what remains, and do not claim completion or pass.',
      };
    },
  };
}

/** Used by the surface registry to expose the action without touching tools.ts. */
export function registerDeferDelivery(tools: Map<string, LegacyTool>, ctx: any, deps: DeferDeliveryDeps = {}): void {
  tools.set('defer_delivery', createDeferDeliveryTool(ctx, deps));
}

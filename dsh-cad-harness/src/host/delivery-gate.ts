// The mandatory post-turn delivery gate.
//
// A turn that claims delivery (or calls the delivery surface) is evaluated on the
// host with computeDeliveryReadiness. Not ready → one automatic follow-up by
// default (N=1, user may raise to 3). After N, the gate stops waking the model,
// writes a NOT DELIVERED status and injects the report for the next turn. The
// gate itself is never optional; N only limits automatic repair turns.
//
// turn/end fires after the assistant message is committed, so this cannot erase
// the text already shown. It can force a correction turn and it keeps the
// export channel closed through the readiness findings. `present` is a trigger
// signal only: it is a core tool this plugin cannot veto; blocking it needs a
// DSH-level tool veto.

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  computeDeliveryReadiness, formatReadinessReport, writeDeliveryStatus, type DeliveryReadiness,
} from './delivery-readiness.ts';
import { resolveProjectCwd } from './project.ts';

export interface DeliveryGateConfig {
  /** Automatic repair turns after the initial failed gate; 1 (default) .. 3. */
  maxFollowups?: 1 | 2 | 3;
}

export function normalizeMaxFollowups(value: unknown): 1 | 2 | 3 {
  const n = typeof value === 'number' ? Math.floor(value) : 1;
  if (n >= 3) return 3;
  if (n === 2) return 2;
  return 1;
}

export function shouldAutoFollowUp(readiness: DeliveryReadiness, attempts: number, max: number): boolean {
  return readiness.verdict !== 'ready' && attempts < max;
}

interface GateState {
  attempts: number;
  lastUserSeq: number;
}

function textOf(message: any): string {
  return (message?.content ?? [])
    .filter((b: any) => b?.type === 'text')
    .map((b: any) => String(b.text ?? ''))
    .join('\n');
}

function eventsOf(agent: any): any[] {
  try {
    return typeof agent?.session?.snapshotEvents === 'function' ? agent.session.snapshotEvents() : [];
  } catch {
    return [];
  }
}

function deliveryIntent(events: readonly any[]): boolean {
  const lastUser = [...events].reverse().find((e) => e?.type === 'user/message');
  const lastAssistant = [...events].reverse().find((e) => e?.type === 'assistant/message');
  const words = /交付|导出|发货|验收|完成|可以打印|deliver|ship|export|done|ready/i;
  if (words.test(textOf(lastUser?.data))) return true;
  if (words.test(textOf(lastAssistant?.data))) return true;
  return events.some((e) => {
    if (e?.type !== 'tool/call') return false;
    const name = String(e?.data?.name ?? '');
    if (name === 'present') return true;
    if (name !== 'cad_deliver') return false;
    const raw = String(e?.data?.arguments ?? '');
    // `plan`/`info` are design-time reads; only audit/preflight claim delivery.
    return /"action"\s*:\s*"(audit|preflight)"/.test(raw);
  });
}

async function readGateMax(projectRoot: string, fallback: 1 | 2 | 3): Promise<1 | 2 | 3> {
  try {
    const raw = JSON.parse(await readFile(join(projectRoot, 'cad-data', 'delivery-gate.json'), 'utf8')) as { maxFollowups?: unknown };
    const n = Number(raw?.maxFollowups);
    return n === 2 ? 2 : n === 3 ? 3 : 1;
  } catch {
    return fallback;
  }
}

function gateUserMessage(readiness: DeliveryReadiness, used: number, max: number): any {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{
      type: 'text',
      text: `[cad-delivery-gate]\n${formatReadinessReport(readiness, { used, max })}\n\n` +
        'This is an automatic delivery gate, not a user request. Fix the gaps and re-run the relevant checks. ' +
        'If an item cannot be fixed, state why it is an exception, what evidence supports it, and when it stops holding. ' +
        'Do not claim delivery while the status says NOT DELIVERED.',
    }],
    source: { kind: 'user' },
  };
}

/**
 * Register the gate on every agent. A session without a selected project, or a host
 * without per-agent turn events, is left untouched.
 */
export function applyDeliveryGate(ctx: any, config: DeliveryGateConfig = {}): void {
  const maxFollowups = normalizeMaxFollowups(config?.maxFollowups);
  if (typeof ctx?.on !== 'function') return;

  ctx.on('agent/created', ({ agent }: any) => {
    if (!agent?.ctx?.on || typeof agent.followup !== 'function') return;
    const state: GateState = { attempts: 0, lastUserSeq: -1 };

    agent.ctx.on('session/event', async (_session: unknown, event: any) => {
      if (event?.type !== 'turn/end' || event?.data?.reason?.kind !== 'completed') return;
      const payload = event.data;
      try {
        const events = eventsOf(agent);
        const lastUser = [...events].reverse().find((e) => e?.type === 'user/message');
        const userSource = String(lastUser?.data?.source?.kind ?? '');
        const isGateTurn = userSource === 'cad-delivery-gate' || textOf(lastUser?.data).startsWith('[cad-delivery-gate]');
        const userSeq = Number(lastUser?.seq ?? -1);
        // A fresh user message starts a new delivery cycle. The gate's own repair
        // turn continues the current cycle.
        if (!isGateTurn && userSeq >= 0 && userSeq !== state.lastUserSeq) {
          state.attempts = 0;
          state.lastUserSeq = userSeq;
        }
        if (!deliveryIntent(events)) return;

        const { cwd } = await resolveProjectCwd({ agent }, { requireSelection: true });
        const readiness = await computeDeliveryReadiness(cwd);
        const max = await readGateMax(cwd, maxFollowups);

        if (readiness.verdict === 'ready') {
          await writeDeliveryStatus(cwd, readiness, { used: state.attempts, max });
          state.attempts = 0;
          return;
        }

        if (shouldAutoFollowUp(readiness, state.attempts, max)) {
          state.attempts++;
          await writeDeliveryStatus(cwd, readiness, { used: state.attempts, max });
          agent.followup(gateUserMessage(readiness, state.attempts, max));
          return;
        }

        await writeDeliveryStatus(cwd, readiness, { used: state.attempts, max });
        const report = formatReadinessReport(readiness, { used: state.attempts, max });
        // Do not start another repair turn after N. Leave the report for the next
        // user turn; export stays closed. `present` was only the trigger.
        if (typeof agent.inject === 'function') {
          agent.inject({
            id: randomUUID(),
            role: 'user',
            content: [{ type: 'text', text: `[cad-delivery-gate]\n${report}` }],
            source: { kind: 'user' },
          });
        }
      } catch {
        // A gate failure must not break the session; the export gate still blocks.
      }
    });
  });
}

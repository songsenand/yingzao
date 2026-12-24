// The delivery reminder ladder. The gate itself is the artifact gate (present /
// export); this module only decides whether the agent has gone quiet with an
// unverified design, and how loudly to say so.
//
// Order of escalation (user 2026-11-30):
//   1. the agent is told first — `inject` by default, `followup` when the turn
//      claims completion or attempts delivery;
//   2. only after that reminder is ineffective does the problem go to the user
//      (the panel reads delivery-reminder.json's `escalatedAt`).
//
// There is no score and no N: the shared audit findings are the judgement, the reminder is
// once per revision, and the agent can stop it cleanly with `cad_deliver defer`.

import { randomUUID } from 'node:crypto';
import { isCadDelivery } from './present-gate.ts';
import { resolveProjectCwd } from './project.ts';
import {
  computeDeliveryState,
  deliveryRevision,
  formatDeliveryReport,
  hasDeliverySubject,
  readDeliveryDefer,
  readDeliveryReceipt,
  readDeliveryReminder,
  writeDeliveryReminder,
  type DeliveryState,
} from './delivery-state.ts';

const REMINDER_SOURCE = 'cad-delivery-gate';

const DESIGN_SURFACES = new Set(['cad_part', 'cad_assembly', 'cad_check', 'cad_simulate', 'cad_see', 'cad_deliver']);
const LEGACY_DESIGN = /^(?:generate_part|import_part|merge_parts|create_part|set_part_role|write_assembly|check_assembly|validate_assembly|check_|simulate_|render_part|review_visual|delivery_audit|deliver|preflight|measure(?:_|$)|scan_|analyze_|request_review|set_datums)/;

interface ToolCallView {
  name: string;
  action: string;
  args: unknown;
}

interface TurnView {
  source: string;
  userText: string;
  assistantText: string;
  toolCalls: ToolCallView[];
}

function textOf(data: any): string {
  const content = data?.message?.content ?? data?.content ?? [];
  return (Array.isArray(content) ? content : [])
    .filter((block: any) => block?.type === 'text')
    .map((block: any) => String(block.text ?? ''))
    .join('\n');
}

function parsedArgs(raw: unknown): any {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return raw ?? {};
}

function eventsOf(agent: any): any[] {
  try {
    return typeof agent?.session?.snapshotEvents === 'function' ? agent.session.snapshotEvents() : [];
  } catch {
    return [];
  }
}

/** Events belonging to the turn that just closed, with the direct input source. */
function turnView(events: readonly any[], end: any): TurnView | null {
  const turn = end?.data?.turn;
  const endSeq = Number(end?.seq ?? Number.POSITIVE_INFINITY);
  const start = [...events].reverse().find((event) => event?.type === 'turn/start' && event?.data?.turn === turn);
  if (!start) return null;
  const startSeq = Number(start.seq ?? -1);
  const inTurn = events.filter((event) => Number(event?.seq ?? -1) > startSeq && Number(event?.seq ?? -1) < endSeq);
  const input = inTurn.find((event) => event?.type === 'user/message'
    && (event?.data?.source?.kind === 'user'
      || event?.data?.source?.kind === REMINDER_SOURCE
      || event?.data?.source?.kind === 'agent-message'));
  const assistant = [...inTurn].reverse().find((event) => event?.type === 'assistant/message');
  const toolCalls: ToolCallView[] = inTurn
    .filter((event) => event?.type === 'tool/call')
    .map((event) => {
      const args = parsedArgs(event?.data?.arguments);
      return {
        name: String(event?.data?.name ?? ''),
        action: typeof args?.action === 'string' ? args.action : '',
        args,
      };
    });
  return {
    source: String(input?.data?.source?.kind ?? ''),
    userText: inTurn
      .filter((event) => event?.type === 'user/message' && event?.data?.source?.kind === 'user')
      .map((event) => textOf(event?.data))
      .join('\n'),
    assistantText: textOf(assistant?.data),
    toolCalls,
  };
}

function isDesignTool(call: ToolCallView): boolean {
  if (call.name === 'cad_deliver') {
    return ['plan', 'audit', 'preflight', 'present', 'deliver', 'retire'].includes(call.action);
  }
  if (call.name === 'cad_see') return call.action === 'render' || call.action === 'review';
  if (DESIGN_SURFACES.has(call.name)) return true;
  return LEGACY_DESIGN.test(call.name);
}

function isDeliveryAttempt(call: ToolCallView, projectRoot: string): boolean {
  // A check (`audit`/`preflight`) is not an attempt to deliver; treating it as
  // one made the gate follow up on a turn that had just produced the same gaps.
  if (call.name === 'present') return isCadDelivery(call.args, projectRoot);
  return call.name === 'cad_deliver' && call.action === 'present';
}

function isDefer(call: ToolCallView): boolean {
  return call.name === 'cad_deliver' && call.action === 'defer';
}

/** A delegated session: its only direct input is the parent's agent-message relay. */
function isDelegatedSession(agent: any): boolean {
  const header = agent?.session?.header;
  return Number(header?.delegationDepth ?? 0) > 0 || header?.origin === 'subagent';
}

function gateSource(summary: string): any {
  return { kind: REMINDER_SOURCE, form: 'notice', summary: summary.slice(0, 120) };
}

function gateText(state: DeliveryState, kind: 'reminder' | 'context'): string {
  const head = kind === 'reminder'
    ? `Delivery gate CHECK for revision ${state.revision} — a check, not a work order.`
    : `Delivery state for revision ${state.revision}: not delivered (context, not a work order).`;
  const steps = kind === 'reminder'
    ? [
      'Do this, in order:',
      '1. Re-read the CURRENT state with cad_deliver({action:"audit"}) (and {action:"plan"} if the gaps are plan rows). The report below is a snapshot, not the current state.',
      '2. State plainly whether the DESIGN is complete — geometry, checks and reviews done. Say it in your answer; this message does not judge it for you.',
      '3. Design NOT complete? cad_deliver({action:"defer", reason:"still iterating: <what is left>"}) and carry on. The gate goes quiet for this revision. Defer is NOT delivery — say explicitly in your reply that the design is not delivered and list what remains.',
      '4. Design complete and not delivered? Go through the delivery gate: cad_deliver({action:"preflight"}), fix only the gaps it names (blockers first), then present. Do not re-run checks that are already fresh and passing.',
      '5. Already delivered for this revision? STOP.',
    ].join('\n')
    : 'Before acting, re-read with cad_deliver({action:"audit"}), and say whether the DESIGN is complete. Complete and not delivered → cad_deliver({action:"preflight"}) then present, fixing only the named gaps. Not complete → cad_deliver({action:"defer", reason:"..."}). Already delivered → stop.';
  return `[${REMINDER_SOURCE}] ${head}\n\n${formatDeliveryReport(state)}\n\nSnapshot taken ${new Date().toISOString()}.\n\n${steps}`;
}

function gateMessage(state: DeliveryState, kind: 'reminder' | 'context'): any {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: gateText(state, kind) }],
    source: gateSource(`delivery gate: ${state.blockers.length + state.warnings.length} gap(s), revision ${state.revision}`),
  };
}

async function projectOf(agent: any): Promise<string | null> {
  try {
    return (await resolveProjectCwd({ agent }, { requireSelection: true })).cwd;
  } catch {
    return null;
  }
}

async function afterReminder(agent: any): Promise<void> {
  const cwd = await projectOf(agent);
  if (!cwd) return;
  if (!(await hasDeliverySubject(cwd))) return;
  const revision = await deliveryRevision(cwd);
  if ((await readDeliveryReceipt(cwd))?.revision === revision) return;
  if ((await readDeliveryDefer(cwd))?.revision === revision) return;
  const state = await computeDeliveryState(cwd);
  if (state.verdict === 'ready') return;
  const reminder = await readDeliveryReminder(cwd);
  if (reminder?.revision !== revision || reminder.escalatedAt) return;
  // The one follow-up turn ended without a receipt, a defer, or a ready state:
  // the reminder was ineffective. Surface it to the user (the panel reads this).
  await writeDeliveryReminder(cwd, revision, { escalatedAt: new Date().toISOString() });
}

async function onUserTurn(agent: any, view: TurnView): Promise<void> {
  const cwd = await projectOf(agent);
  if (!cwd) return;
  const hasDeliveryCall = view.toolCalls.some((call) => isDeliveryAttempt(call, cwd));
  const hasCheckCall = view.toolCalls.some(
    (call) => call.name === 'cad_deliver' && ['audit', 'plan', 'preflight'].includes(call.action),
  );
  const hasDesignCall = view.toolCalls.some(isDesignTool);
  if (!hasDesignCall && !hasDeliveryCall) return;
  if (!(await hasDeliverySubject(cwd))) return;

  const revision = await deliveryRevision(cwd);
  if ((await readDeliveryReceipt(cwd))?.revision === revision) return;
  if ((await readDeliveryDefer(cwd))?.revision === revision) return;
  if (view.toolCalls.some(isDefer)) return;

  const state = await computeDeliveryState(cwd);
  // If the design is verified there is nothing for this gate to ask: delivery is
  // a separate act, and the panel shows "ready, not delivered" until it happens.
  if (state.verdict === 'ready') return;

  const reminder = await readDeliveryReminder(cwd);
  const sameRevision = reminder?.revision === revision ? reminder : null;
  if (sameRevision?.remindedAt) {
    // One active reminder was already sent; this turn did not deliver either.
    if (!sameRevision.escalatedAt) {
      await writeDeliveryReminder(cwd, revision, { escalatedAt: new Date().toISOString() });
    }
    return;
  }

  // The gate does not read the turn's text (2026-12-04): a completion claim is not
  // evidence, and a design turn that ends quietly is still unfinished work. The
  // trigger is structural — the turn ended with the gate incomplete. The ONE
  // exclusion is a turn that already checked: it printed its own gaps, so the
  // context is all it needs.
  if (hasCheckCall) {
    if (!sameRevision?.injectedAt) {
      await writeDeliveryReminder(cwd, revision, { injectedAt: new Date().toISOString() });
      if (typeof agent.inject === 'function') agent.inject(gateMessage(state, 'context'));
    }
    return;
  }
  await writeDeliveryReminder(cwd, revision, { remindedAt: new Date().toISOString() });
  if (typeof agent.followup === 'function') agent.followup(gateMessage(state, 'reminder'));
}

/**
 * Watch completed turns. A direct user turn is evaluated; a delegated
 * subagent's `agent-message` relay is also evaluated because that is how its
 * design work arrives (a subproject may be delegated to a subagent). The gate's
 * own follow-up turn is evaluated only to decide whether the reminder worked.
 * Other synthetic turns (goal continuations, injected context batches) are
 * still left alone: they are not a human or subagent request.
 */
export function applyDeliveryGate(ctx: any): void {
  if (typeof ctx?.on !== 'function') return;

  ctx.on('agent/created', ({ agent }: any) => {
    if (!agent?.ctx?.on) return;
    agent.ctx.on('session/event', async (_session: unknown, event: any) => {
      if (event?.type !== 'turn/end' || event?.data?.reason?.kind !== 'completed') return;
      try {
        const view = turnView(eventsOf(agent), event);
        if (!view) return;
        if (view.source === REMINDER_SOURCE) {
          await afterReminder(agent);
          return;
        }
        const delegatedAgentMessage = view.source === 'agent-message' && isDelegatedSession(agent);
        if (view.source !== 'user' && !delegatedAgentMessage) return;
        await onUserTurn(agent, view);
      } catch {
        // A gate failure must never break the session; the artifact gate still blocks.
      }
    });
  });
}

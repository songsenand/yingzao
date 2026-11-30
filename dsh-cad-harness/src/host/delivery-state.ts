// Delivery state: a binary gate derived from the delivery plan, plus the small
// revision-scoped records that carry "delivered / deferred / reminded" between
// turns.
//
// WHY there is no score: the plan already names every gap. A weighted 0-100
// score could only add a second judge with no evidence behind it (and the
// 2026-11-30 70-point launch default was never fitted to real data). Readiness is
// binary — blocked / ready — and the report is the plan's own gaps.
//
// The records are deliberately separate files:
//   delivery-receipt.json   a successful delivery act (present/export), revision-scoped
//   delivery-defer.json     the agent's explicit "not delivering yet" for a revision
//   delivery-reminder.json  the gate's ladder state: injected / reminded / escalated
// A new revision makes all three stale without deleting them; the gate compares
// `revision` before trusting one.

import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildDeliveryPlan, type DeliveryPlan } from './deliver-plan.ts';
import { writeJsonAtomic } from './file-lock.ts';
import { listActiveParts, partRoleOf } from './parts.ts';
import { loadClaims } from './verify/claims.ts';
import { loadVerifyProject } from './verify/project.ts';

export type DeliveryVerdict = 'blocked' | 'ready';

export interface DeliveryGap {
  id: string;
  target: string;
  check: string;
  why: string;
  next?: string;
}

export interface DeliveryState {
  project: string;
  revision: string;
  blockers: DeliveryGap[];
  gaps: DeliveryGap[];
  verdict: DeliveryVerdict;
  planVerdict: DeliveryPlan['planVerdict'];
  rows: number;
}

export interface DeliveryReceipt {
  schemaVersion: 1;
  revision: string;
  at: string;
  channel: 'present' | 'export' | 'cad_deliver';
  files?: string[];
  exportId?: string;
}

export interface DeliveryDefer {
  schemaVersion: 1;
  revision: string;
  at: string;
  reason: string;
}

export interface DeliveryReminder {
  schemaVersion: 1;
  revision: string;
  /** The gate put the gaps in the model's context without waking it. */
  injectedAt?: string;
  /** The gate asked the model to act now (one follow-up turn). */
  remindedAt?: string;
  /** The reminder was ineffective; the problem is now surfaced to the user. */
  escalatedAt?: string;
}

export const DELIVERY_RECEIPT_FILE = 'delivery-receipt.json';
export const DELIVERY_DEFER_FILE = 'delivery-defer.json';
export const DELIVERY_REMINDER_FILE = 'delivery-reminder.json';

/** Resolve the project root once; the records live under `<root>/cad-data/`. */
export function deliveryRecordPath(projectRoot: string, file: string): string {
  return join(resolve(projectRoot), 'cad-data', file);
}

/**
 * A revision is what the delivered subject is made of: the assembly contract,
 * the claims and the exception policy. A part version that never enters the
 * assembly does not invalidate a receipt; updating the assembly does.
 */
export async function deliveryRevision(projectRoot: string): Promise<string> {
  const root = resolve(projectRoot);
  const hash = createHash('sha256');
  for (const rel of ['assembly/assembly.json', 'claims.json', 'evidence-exceptions.json']) {
    try {
      hash.update(await readFile(join(root, rel)));
    } catch {
      // Absent is part of the hash: a new file changes the revision.
    }
  }
  return hash.digest('hex').slice(0, 16);
}

/** Does this project have anything a delivery gate should judge? */
export async function hasDeliverySubject(projectRoot: string): Promise<boolean> {
  const claims = await loadClaims(projectRoot).catch(() => ({ claims: [] as unknown[] }));
  if (claims.claims.length > 0) return true;
  try {
    const project = await loadVerifyProject(projectRoot);
    if (!project.stores) return false;
    const parts = await listActiveParts(project.stores.partStore);
    return parts.some((part) => partRoleOf(part) === 'printed');
  } catch {
    return false;
  }
}

export async function computeDeliveryState(projectRoot: string): Promise<DeliveryState> {
  const plan = await buildDeliveryPlan(projectRoot, { checks: false });
  const rows = plan.rows;

  const blockers: DeliveryGap[] = rows
    .filter((row) => row.status === 'unobserved' || row.status === 'fail')
    .map((row) => ({ id: row.id, target: row.target, check: row.check, why: row.why, ...(row.next ? { next: row.next } : {}) }));
  const planGaps: DeliveryGap[] = plan.gaps.map((gap) => ({
    id: gap.code,
    target: gap.code,
    check: 'plan',
    why: gap.what,
    ...(gap.next ? { next: gap.next } : {}),
  }));
  const gaps = [...blockers, ...planGaps];

  return {
    project: plan.project,
    revision: await deliveryRevision(plan.project),
    blockers,
    gaps,
    verdict: gaps.length > 0 ? 'blocked' : 'ready',
    planVerdict: plan.planVerdict,
    rows: rows.length,
  };
}

/** The one report the tool, the turn gate and the panel all quote. */
export function formatDeliveryReport(state: DeliveryState): string {
  const lines = [
    `Delivery status: ${state.verdict === 'ready' ? 'READY' : 'NOT DELIVERED'}`,
    'Standard: every check has no block; warnings/difficult are explained; exceptions state why, evidence, and when they stop holding.',
    `Plan verdict: ${state.planVerdict}; revision: ${state.revision}`,
    ...(state.gaps.length
      ? ['Gaps:', ...state.gaps.slice(0, 12).map((gap) => `- ${gap.id}: ${gap.why}${gap.next ? ` → ${gap.next}` : ''}`)]
      : []),
    ...(state.gaps.length > 12 ? [`- … ${state.gaps.length - 12} more`] : []),
  ];
  return lines.join('\n');
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function readDeliveryReceipt(projectRoot: string): Promise<DeliveryReceipt | null> {
  const value = await readJson<DeliveryReceipt>(deliveryRecordPath(projectRoot, DELIVERY_RECEIPT_FILE));
  return value?.schemaVersion === 1 && typeof value.revision === 'string' ? value : null;
}

export async function readDeliveryDefer(projectRoot: string): Promise<DeliveryDefer | null> {
  const value = await readJson<DeliveryDefer>(deliveryRecordPath(projectRoot, DELIVERY_DEFER_FILE));
  return value?.schemaVersion === 1 && typeof value.revision === 'string' && typeof value.reason === 'string'
    ? value
    : null;
}

export async function readDeliveryReminder(projectRoot: string): Promise<DeliveryReminder | null> {
  const value = await readJson<DeliveryReminder>(deliveryRecordPath(projectRoot, DELIVERY_REMINDER_FILE));
  return value?.schemaVersion === 1 && typeof value.revision === 'string' ? value : null;
}

/** Write the proof of one successful delivery act and clear the transient ladder state. */
export async function writeDeliveryReceipt(
  projectRoot: string,
  revision: string,
  channel: DeliveryReceipt['channel'],
  extra: { files?: string[]; exportId?: string } = {},
): Promise<DeliveryReceipt> {
  const receipt: DeliveryReceipt = {
    schemaVersion: 1,
    revision,
    at: new Date().toISOString(),
    channel,
    ...(extra.files?.length ? { files: extra.files } : {}),
    ...(extra.exportId ? { exportId: extra.exportId } : {}),
  };
  await writeJsonAtomic(deliveryRecordPath(projectRoot, DELIVERY_RECEIPT_FILE), receipt);
  await clearDeliveryLadder(projectRoot);
  return receipt;
}

export async function writeDeliveryReceiptForState(
  state: DeliveryState,
  channel: DeliveryReceipt['channel'],
  extra: { files?: string[]; exportId?: string } = {},
): Promise<DeliveryReceipt> {
  return writeDeliveryReceipt(state.project, state.revision, channel, extra);
}

export async function writeDeliveryDefer(projectRoot: string, revision: string, reason: string): Promise<DeliveryDefer> {
  const defer: DeliveryDefer = { schemaVersion: 1, revision, at: new Date().toISOString(), reason };
  await writeJsonAtomic(deliveryRecordPath(projectRoot, DELIVERY_DEFER_FILE), defer);
  return defer;
}

/** Merge one rung of the reminder ladder for this revision; keeps earlier rungs. */
export async function writeDeliveryReminder(
  projectRoot: string,
  revision: string,
  patch: Pick<DeliveryReminder, 'injectedAt' | 'remindedAt' | 'escalatedAt'>,
): Promise<DeliveryReminder> {
  const current = await readDeliveryReminder(projectRoot);
  const base: DeliveryReminder = current?.revision === revision
    ? current
    : { schemaVersion: 1, revision };
  const next: DeliveryReminder = { ...base, ...patch };
  await writeJsonAtomic(deliveryRecordPath(projectRoot, DELIVERY_REMINDER_FILE), next);
  return next;
}

/** A receipt or a defer means the ladder is over for this revision. */
export async function clearDeliveryLadder(projectRoot: string): Promise<void> {
  await Promise.all([
    rm(deliveryRecordPath(projectRoot, DELIVERY_DEFER_FILE), { force: true }),
    rm(deliveryRecordPath(projectRoot, DELIVERY_REMINDER_FILE), { force: true }),
  ]).catch(() => undefined);
}

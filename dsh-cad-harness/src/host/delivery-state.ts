// Delivery state: the shared audit verdict (blocked / ready + warnings), plus the
// small revision-scoped records that carry "delivered / deferred / reminded" between
// turns.
//
// WHY there is no score: auditExport already names every blocker and warning. A
// weighted 0-100 score could only add a second judge with no evidence behind it
// (and the 2026-11-30 70-point launch default was never fitted to real data).
// Readiness is binary — blocked / ready — and warnings travel as data, not as a
// third state.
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
import { auditExport, auditExportForVersion } from './export-gate.ts';
import { projectStores } from './project.ts';
import { writeJsonAtomic } from './file-lock.ts';
import { assertCadProjectWrite } from './sandbox-context.ts';
import { listActiveParts, partRoleOf } from './parts.ts';
import { loadClaims } from './verify/claims.ts';
import { loadVerifyProject } from './verify/project.ts';
import { buildEvidenceClosure, type EvidenceClosure } from './evidence/closure.ts';

export type DeliveryVerdict = 'blocked' | 'ready';

export interface DeliveryGap {
  id: string;
  target: string;
  check: string;
  why: string;
  next?: string;
  /** Set when an evidence-exceptions entry explains this warning. */
  exceptionId?: string;
}

export interface DeliveryState {
  project: string;
  revision: string;
  /** Hard blockers: the artifact cannot leave. */
  blockers: DeliveryGap[];
  /** Soft findings: they travel with a ready delivery and are recorded in the receipt. */
  warnings: DeliveryGap[];
  /** blocked = any hard blocker; ready = deliverable, possibly with warnings. */
  verdict: DeliveryVerdict;
}

export interface DeliveryFile {
  path: string;
  sha256: string;
  bytes?: number;
}

export interface DeliveryReceipt {
  schemaVersion: 1;
  revision: string;
  at: string;
  channel: 'present' | 'export' | 'cad_deliver';
  files?: DeliveryFile[];
  exportId?: string;
  warnings?: DeliveryGap[];
  /**
   * The evidence closure as computed at the delivery act, when the caller is
   * delivering the current revision. It is a derived snapshot of required
   * obligations and their selected witnesses; it is not a second approval
   * record. Later reads can replay it with `replayEvidenceClosure`.
   */
  closure?: EvidenceClosure;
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

export async function computeDeliveryState(projectRoot: string, opts: { versionId?: string } = {}): Promise<DeliveryState> {
  // One judge for present/export/panel: the export gate already composes the
  // plan and the verify findings. `difficult` is not a third state here; it is
  // just "ready with warnings".
  const project = projectStores(projectRoot);
  const gate = opts.versionId
    ? await auditExportForVersion(project, opts.versionId)
    : await auditExport(project);
  const blockers: DeliveryGap[] = gate.findings
    .filter((finding) => finding.severity === 'blocked')
    .map((finding) => ({ id: finding.code, target: finding.code, check: 'delivery', why: finding.detail }));
  const warnings: DeliveryGap[] = gate.findings
    .filter((finding) => finding.severity === 'warn')
    .map((finding) => ({
      id: finding.code, target: finding.code, check: 'delivery', why: finding.detail,
      // auditExport already carries the id (verify applies evidence-exceptions.json).
      // Dropping it here printed every explained warning as UNEXPLAINED forever,
      // and `present` refused on `warnings.some(w => !w.exceptionId)`.
      ...(finding.exceptionId ? { exceptionId: finding.exceptionId } : {}),
    }));
  // `classifyExport` can block on the audit verdict alone (excluded/blocked/fail)
  // or call a corpus difficult without a matching finding. Keep the state and the
  // report honest: every non-ready verdict has at least one named row.
  if (gate.verdict === 'blocked' && blockers.length === 0) {
    blockers.push({ id: 'delivery.blocked', target: 'delivery', check: 'delivery', why: 'the audit verdict is blocked/excluded; see the audit report' });
  }
  if (gate.verdict !== 'blocked' && gate.verdict !== 'pass' && warnings.length === 0) {
    warnings.push({ id: 'delivery.difficult', target: 'delivery', check: 'delivery', why: 'the audit verdict is difficult; see the audit report' });
  }
  return {
    project: project.cwd,
    revision: await deliveryRevision(project.cwd),
    blockers,
    warnings,
    verdict: gate.verdict === 'blocked' ? 'blocked' : 'ready',
  };
}

/** The one report the tool, the turn gate and the panel all quote. */
export function formatDeliveryReport(state: DeliveryState): string {
  const gapLines = (label: string, gaps: readonly DeliveryGap[], head: string) => gaps.length
    ? [head, ...gaps.slice(0, 8).map((gap) => `- ${label}${gap.id}: ${gap.why}${gap.next ? ` → ${gap.next}` : ''}`)]
    : [];
  return [
    `Delivery status: ${state.verdict === 'ready' ? 'READY' : 'NOT DELIVERED'}`,
    `Revision: ${state.revision}`,
    `Blockers: ${state.blockers.length}; warnings: ${state.warnings.length}`,
    ...gapLines('', state.blockers, 'Blockers:'),
    ...(state.warnings.length
      ? ['Warnings:', ...state.warnings.slice(0, 8).map((warning) => `- warning ${warning.id}${warning.exceptionId ? ` [exception ${warning.exceptionId}]` : ' [UNEXPLAINED — add evidence-exceptions.json (finding + reason + expiresAt)]'}: ${warning.why}`)]
      : []),
    ...(state.warnings.some((warning) => !warning.exceptionId)
      ? ['Unexplained warnings block delivery until each has an evidence-exceptions.json entry.']
      : []),
  ].join('\n');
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
  extra: { files?: DeliveryFile[]; exportId?: string; warnings?: DeliveryGap[] } = {},
): Promise<DeliveryReceipt> {
  assertCadProjectWrite(projectRoot, 'delivery receipt');
  // Best-effort: a closure snapshot must never turn a successful delivery act
  // into a failed one. Only snapshot when the caller's revision is the current
  // declaration revision; an old-revision record must not carry a newer
  // closure. The receipt remains valid without one.
  let closure: EvidenceClosure | undefined;
  try {
    if (await deliveryRevision(projectRoot) === revision) {
      closure = await buildEvidenceClosure(projectRoot);
    }
  } catch {
    closure = undefined;
  }
  const receipt: DeliveryReceipt = {
    schemaVersion: 1,
    revision,
    at: new Date().toISOString(),
    channel,
    ...(extra.files?.length ? { files: extra.files } : {}),
    ...(extra.exportId ? { exportId: extra.exportId } : {}),
    ...(extra.warnings?.length ? { warnings: extra.warnings } : {}),
    ...(closure ? { closure } : {}),
  };
  await writeJsonAtomic(deliveryRecordPath(projectRoot, DELIVERY_RECEIPT_FILE), receipt);
  await clearDeliveryLadder(projectRoot);
  return receipt;
}

export async function writeDeliveryReceiptForState(
  state: DeliveryState,
  channel: DeliveryReceipt['channel'],
  extra: { files?: DeliveryFile[]; exportId?: string; warnings?: DeliveryGap[] } = {},
): Promise<DeliveryReceipt> {
  return writeDeliveryReceipt(state.project, state.revision, channel, {
    ...extra,
    warnings: extra.warnings ?? state.warnings,
  });
}

export async function writeDeliveryDefer(projectRoot: string, revision: string, reason: string): Promise<DeliveryDefer> {
  assertCadProjectWrite(projectRoot, 'delivery defer');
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

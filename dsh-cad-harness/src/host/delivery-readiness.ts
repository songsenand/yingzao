// Delivery readiness: a deterministic gate over the delivery plan.
//
// The plan already knows every row and gap. This module normalizes it into six
// dimensions (the first-cut weights agreed for launch), sums a 0-100 score, and
// keeps hard blockers separate: a weighted score may NEVER turn a blocked corpus
// into a pass. The score is a diagnostic/priority signal; the verdict is
// blocked / hold / ready.
//
// Threshold 70 and the weights are a launch default, to be re-fitted from real
// delivery outcomes. Do not treat them as physics.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildDeliveryPlan, type DeliveryPlan, type PlanRow } from './deliver-plan.ts';
import { loadExceptions } from './verify/policy.ts';

export const READINESS_THRESHOLD = 70;

export type ReadinessVerdict = 'blocked' | 'hold' | 'ready';

export interface ReadinessDimension {
  id: 'process' | 'review' | 'claims' | 'freshness' | 'warnings' | 'exceptions';
  label: string;
  weight: number;
  /** 0..1; null means not applicable (reported as 1 for scoring). */
  value: number | null;
  detail: string;
}

export interface DeliveryGap {
  id: string;
  target: string;
  check: string;
  why: string;
  next?: string;
}

export interface DeliveryReadiness {
  project: string;
  revision: string;
  blockers: DeliveryGap[];
  gaps: DeliveryGap[];
  dimensions: ReadinessDimension[];
  score: number;
  threshold: number;
  verdict: ReadinessVerdict;
  planVerdict: DeliveryPlan['planVerdict'];
  rows: number;
}

const WEIGHTS = { process: 25, review: 15, claims: 15, freshness: 15, warnings: 15, exceptions: 15 } as const;

function ratio(rows: readonly PlanRow[], status: 'pass' | 'warn' | 'unobserved' | 'fail' | 'exempt'): number | null {
  if (rows.length === 0) return null;
  return rows.filter((r) => r.status === status).length / rows.length;
}

function group(rows: readonly PlanRow[], prefix: string): PlanRow[] {
  return rows.filter((r) => r.id.startsWith(`${prefix}:`));
}

function staleish(row: PlanRow): boolean {
  return /predates|stale|superseded|hash changed|older version/i.test(row.why);
}

export async function computeDeliveryReadiness(projectRoot: string): Promise<DeliveryReadiness> {
  const plan = await buildDeliveryPlan(projectRoot, { checks: false });
  const rows = plan.rows;

  const blockers: DeliveryGap[] = rows
    .filter((r) => r.status === 'unobserved' || r.status === 'fail')
    .map((r) => ({ id: r.id, target: r.target, check: r.check, why: r.why, ...(r.next ? { next: r.next } : {}) }));
  const planGaps: DeliveryGap[] = plan.gaps.map((g) => ({
    id: g.code, target: g.code, check: 'plan', why: g.what, ...(g.next ? { next: g.next } : {}),
  }));
  const allGaps = [...blockers, ...planGaps];

  const p = group(rows, 'P');
  const v = group(rows, 'V');
  const c = group(rows, 'C');
  const relevant = rows.filter((r) => r.status !== 'exempt');
  const stale = relevant.filter(staleish);
  const warnings = rows.filter((r) => r.status === 'warn').length;

  const exceptions = await loadExceptions(projectRoot, null).catch(() => null);
  const exceptionTotal = exceptions?.exceptions.length ?? 0;
  const exceptionValid = exceptionTotal === 0 ? 1 : Math.max(0, exceptionTotal - (exceptions?.issues.length ?? 0)) / exceptionTotal;

  const dimensions: ReadinessDimension[] = [
    {
      id: 'process', label: 'process evidence', weight: WEIGHTS.process,
      value: ratio(p, 'pass') ?? 1,
      detail: p.length ? `${p.filter((r) => r.status === 'pass').length}/${p.length} process rows pass` : 'no fabricated parts',
    },
    {
      id: 'review', label: 'visual review', weight: WEIGHTS.review,
      value: ratio(v, 'pass') ?? 1,
      detail: v.length ? `${v.filter((r) => r.status === 'pass').length}/${v.length} newest versions reviewed` : 'no printed parts',
    },
    {
      id: 'claims', label: 'claims', weight: WEIGHTS.claims,
      value: ratio(c, 'pass') ?? 0,
      detail: c.length ? `${c.filter((r) => r.status === 'pass').length}/${c.length} claims evidenced` : 'no claims declared',
    },
    {
      id: 'freshness', label: 'evidence freshness', weight: WEIGHTS.freshness,
      value: relevant.length ? 1 - stale.length / relevant.length : 1,
      detail: `${stale.length}/${relevant.length} rows cite stale evidence`,
    },
    {
      id: 'warnings', label: 'warning resolution', weight: WEIGHTS.warnings,
      value: relevant.length ? 1 - warnings / relevant.length : 1,
      detail: `${warnings}/${relevant.length} rows are warnings`,
    },
    {
      id: 'exceptions', label: 'exception quality', weight: WEIGHTS.exceptions,
      value: exceptionValid,
      detail: exceptionTotal ? `${exceptionTotal} exception record(s), ${exceptions?.issues.length ?? 0} invalid` : 'no exceptions declared',
    },
  ];

  const score = Math.round(dimensions.reduce((sum, d) => sum + d.weight * (d.value ?? 1), 0));
  const verdict: ReadinessVerdict = blockers.length > 0 || plan.gaps.length > 0
    ? 'blocked'
    : score >= READINESS_THRESHOLD ? 'ready' : 'hold';

  let revision = 'unknown';
  try {
    const hash = createHash('sha256');
    for (const rel of ['assembly/assembly.json', 'claims.json', 'evidence-exceptions.json']) {
      try { hash.update(await readFile(join(projectRoot, rel))); } catch { /* absent is part of the hash */ }
    }
    revision = hash.digest('hex').slice(0, 16);
  } catch { /* keep unknown */ }

  return {
    project: projectRoot,
    revision,
    blockers,
    gaps: allGaps,
    dimensions,
    score,
    threshold: READINESS_THRESHOLD,
    verdict,
    planVerdict: plan.planVerdict,
    rows: rows.length,
  };
}

/** One report, used by the export gate, the post-turn gate and the status file. */
export function formatReadinessReport(r: DeliveryReadiness, attempts?: { used: number; max: number }): string {
  const lines = [
    `Delivery status: ${r.verdict === 'ready' ? 'READY' : 'NOT DELIVERED'}`,
    `Standard: every check has no block; warnings/difficult are explained; exceptions state why, evidence, and when they stop holding.`,
    `Score: ${r.score}/100 (threshold ${r.threshold}); plan verdict: ${r.planVerdict}; revision: ${r.revision}`,
    ...(attempts ? [`Attempts: ${attempts.used}/${attempts.max} automatic follow-up(s)`] : []),
    ...(r.gaps.length ? ['Gaps:', ...r.gaps.slice(0, 12).map((g) => `- ${g.id}: ${g.why}${g.next ? ` → ${g.next}` : ''}`)] : []),
    ...(r.gaps.length > 12 ? [`- … ${r.gaps.length - 12} more`] : []),
  ];
  return lines.join('\n');
}

/** Persist the gate's last word for the panel/export dialog. */
export async function writeDeliveryStatus(
  projectRoot: string,
  readiness: DeliveryReadiness,
  attempts: { used: number; max: number } = { used: 0, max: 0 },
): Promise<string> {
  const dir = join(projectRoot, 'cad-data');
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'delivery-status.json');
  const body = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    revision: readiness.revision,
    verdict: readiness.verdict,
    score: readiness.score,
    threshold: readiness.threshold,
    attempts,
    blockers: readiness.blockers,
    gaps: readiness.gaps,
    dimensions: readiness.dimensions,
    report: formatReadinessReport(readiness, attempts),
  };
  await writeFile(path, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  return path;
}

// Witnesses: immutable run records normalized for the evidence resolver.
//
// The source of truth stays run.json/report.json. This module does not add a
// second store; it derives the view the resolver consumes. `staleVersionIds`
// is the version-currency judgment (superseded or retired versions), so a run
// that merely cites an extra CURRENT stock version is not made stale.

import type { RunEntry } from '../runs.ts';
import type { EvidenceContext, EvidenceStatus, EvidenceWitness } from './types.ts';

export function toEvidenceWitness(run: RunEntry, context: EvidenceContext): EvidenceWitness {
  const superseded = new Set(context.supersededVersionIds);
  const versionIds = [...new Set(run.sourceVersionIds ?? [])].filter(Boolean).sort();
  const recorded = run.witness?.dependsOn;
  const versions = [...new Set(recorded?.versions ?? versionIds)].filter(Boolean).sort();
  const checker = { ...(recorded?.checker ?? {}), kind: recorded?.checker?.kind ?? run.kind };
  const declaredProves = [...new Set(run.witness?.proves ?? [])];
  const cited = [...new Set([...versionIds, ...versions])];
  return {
    runId: run.id,
    kind: run.kind,
    status: run.status,
    ...(run.judgement ? { judgement: run.judgement } : {}),
    timestamp: run.timestamp,
    versionIds,
    ...(run.subject ? { subject: run.subject } : {}),
    ...(run.summary ? { summary: run.summary } : {}),
    retired: Boolean(run.retiredAt),
    dependsOn: {
      versions,
      ...(recorded?.profiles ? { profiles: recorded.profiles } : {}),
      checker,
      ...(recorded?.manifest ? { manifest: recorded.manifest } : {}),
      ...(recorded?.agreement ? { agreement: recorded.agreement } : {}),
      ...(recorded?.requestHash ? { requestHash: recorded.requestHash } : {}),
      ...(recorded?.options ? { options: recorded.options } : {}),
    },
    ...(declaredProves.length ? { declaredProves } : {}),
    staleVersionIds: cited.filter((v) => superseded.has(v)),
    stalePremiseIds: [],
    proves: [],
  };
}

export function evidenceWitnesses(runs: readonly RunEntry[], context: EvidenceContext): EvidenceWitness[] {
  return runs.map((run) => toEvidenceWitness(run, context));
}

/**
 * A run's own quality, independent of which obligation it is used for. This
 * mirrors the existing gate projection (`statusOfRun`): a `check` with
 * judgement `not-excluded` is still a fresh, usable witness; the audit remains
 * free to impose stricter pass-only rules for motion coverage.
 */
export function witnessStatus(witness: Pick<EvidenceWitness, 'status' | 'judgement'>): 'covered' | 'inconclusive' | 'failed' {
  if (witness.status === 'fail' || witness.judgement === 'excluded') return 'failed';
  if (witness.judgement === 'difficult') return 'inconclusive';
  return 'covered';
}

/**
 * Combine two pieces of evidence for the same interface row (assembly-check
 * result + cited motion run). A missing motion run must not disappear behind a
 * covered base result; the ordering is severity, not the enum's declaration.
 */
const STATUS_RANK: Record<EvidenceStatus, number> = {
  covered: 0,
  waived: 0,
  handoff: 1,
  inconclusive: 2,
  missing: 3,
  stale: 4,
  failed: 5,
};

export type EvidenceWitnessStatus = EvidenceStatus;

export function evidenceStatusRank(status: EvidenceStatus): number {
  return STATUS_RANK[status];
}

export function worseEvidenceStatus(a: EvidenceStatus, b: EvidenceStatus): EvidenceStatus {
  return STATUS_RANK[a] >= STATUS_RANK[b] ? a : b;
}

// Delivery evidence closure: the derived, replayable projection of all current
// obligations. This is what a delivery receipt can carry, so a later reader
// knows which obligations were required and which witness satisfied each one
// at the moment of delivery.
//
// The closure is not a second status store. It is computed from the same
// obligations/witnesses/resolutions as the gates; its hashes are over the
// declaration context and the obligation->witness projection, not over an
// absolute project path or a wall-clock timestamp. Recomputing it from the same
// inputs therefore produces the same `snapshotHash`.

import { createHash } from 'node:crypto';
import { loadEvidenceIndex } from './load.ts';
import type { EvidenceAgreementScope, EvidenceDependency, EvidenceIndex, EvidenceObligation, EvidenceResolution, EvidenceStatus } from './types.ts';

export type EvidenceClosureStatus = 'closed' | 'open' | 'empty';

export interface EvidenceClosureScope {
  fabricatedVersionIds: string[];
  assemblyVersionIds: string[];
  /** Stock/purchased/reference versions; they can be assembly endpoints but are not fabricated. */
  stockVersionIds: string[];
  /** Part nodes without a version: BOM-only, no geometry to check. */
  bomOnlyPartIds: string[];
  supersededVersionIds: string[];
  manifestHash?: string;
  contractHash?: string;
  claimsHash?: string;
  agreementScope?: EvidenceAgreementScope;
  agreementRevision?: number;
  agreementHash?: string;
  /** Checker implementation fingerprints used for this closure. */
  checkers?: Record<string, { version?: string; hash?: string }>;
}

export interface EvidenceClosureObligation {
  id: string;
  kind: EvidenceObligation['kind'];
  source: EvidenceObligation['source'];
  target: string;
  required: boolean;
  status: EvidenceStatus;
  witnessIds: string[];
  code?: string;
  why?: string;
  waiverId?: string;
}

export interface EvidenceClosureWitness {
  id: string;
  kind: string;
  timestamp: string;
  status: string;
  judgement?: string;
  retired: boolean;
  /** Profile ids whose recorded content hash no longer matches the current profile. */
  staleProfileIds?: string[];
  /** Checker/manifest/contract/agreement premise ids that are no longer current. */
  stalePremiseIds?: string[];
  dependsOn: EvidenceDependency;
  declaredProves?: string[];
  proves: string[];
}

export interface EvidenceClosureTotals {
  total: number;
  required: number;
  closed: number;
  open: number;
  covered: number;
  inconclusive: number;
  failed: number;
  stale: number;
  missing: number;
  handoff: number;
  waived: number;
}

export interface EvidenceClosure {
  schemaVersion: 1;
  resolver: 'evidence-core/v1';
  generatedAt: string;
  status: EvidenceClosureStatus;
  /** Which declaration families this slice's obligations were derived from. */
  sources: ('claims' | 'manifest.interfaces')[];
  contextHash: string;
  snapshotHash: string;
  context: EvidenceClosureScope;
  totals: EvidenceClosureTotals;
  obligations: EvidenceClosureObligation[];
  /** Deduplicated witnesses selected by this closure, with their dependency premise. */
  witnesses: EvidenceClosureWitness[];
}

const sorted = (values: readonly string[]): string[] => [...new Set(values)].sort();

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function sha256(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function closureObligation(ob: EvidenceObligation, res: EvidenceResolution): EvidenceClosureObligation {
  return {
    id: ob.id,
    kind: ob.kind,
    source: ob.source,
    target: ob.target,
    required: ob.required,
    status: res.status,
    witnessIds: [...res.witnessIds],
    ...(res.code ? { code: res.code } : {}),
    ...(res.why ? { why: res.why } : {}),
    ...(res.waiverId ? { waiverId: res.waiverId } : {}),
  };
}

/** Pure projection of an evidence index. */
export function closureFromIndex(index: EvidenceIndex): EvidenceClosure {
  const byId = new Map(index.resolutions.map((r) => [r.obligationId, r]));
  const obligations = index.obligations
    .map((ob) => closureObligation(ob, byId.get(ob.id) ?? {
      obligationId: ob.id,
      status: 'missing' as const,
      witnessIds: [],
      why: 'the evidence resolver produced no resolution',
      code: 'evidence-unresolved',
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const totals: EvidenceClosureTotals = {
    total: obligations.length,
    required: obligations.filter((o) => o.required).length,
    closed: 0,
    open: 0,
    covered: 0,
    inconclusive: 0,
    failed: 0,
    stale: 0,
    missing: 0,
    handoff: 0,
    waived: 0,
  };
  for (const obligation of obligations) {
    totals[obligation.status] += 1;
    if (!obligation.required) continue;
    if (obligation.status === 'covered' || obligation.status === 'waived') totals.closed += 1;
    else totals.open += 1;
  }
  const sources = [
    ...(obligations.some((o) => o.source === 'claims') ? ['claims'] as const : []),
    ...(obligations.some((o) => o.source === 'manifest') ? ['manifest.interfaces'] as const : []),
  ];
  const agreementScope = index.context.agreementScope
    ? {
      inEvidence: sorted(index.context.agreementScope.inEvidence),
      notPromised: sorted(index.context.agreementScope.notPromised),
      profiles: index.context.agreementScope.profiles
        .map((p) => ({ ...p }))
        .sort((a, b) => (a.process === b.process
          ? (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0)
          : (a.process < b.process ? -1 : 1))),
    }
    : undefined;
  const context: EvidenceClosureScope = {
    fabricatedVersionIds: sorted(index.context.fabricatedVersionIds),
    assemblyVersionIds: sorted(index.context.assemblyVersionIds),
    stockVersionIds: sorted(index.context.stockVersionIds ?? []),
    bomOnlyPartIds: sorted(index.context.bomOnlyPartIds ?? []),
    supersededVersionIds: sorted(index.context.supersededVersionIds),
    ...(index.context.manifestHash ? { manifestHash: index.context.manifestHash } : {}),
    ...(index.context.contractHash ? { contractHash: index.context.contractHash } : {}),
    ...(index.context.claimsHash ? { claimsHash: index.context.claimsHash } : {}),
    ...(agreementScope ? { agreementScope } : {}),
    ...(index.context.agreementRevision !== undefined ? { agreementRevision: index.context.agreementRevision } : {}),
    ...(index.context.agreementHash ? { agreementHash: index.context.agreementHash } : {}),
    ...(index.context.checkers ? { checkers: index.context.checkers } : {}),
  };
  const usedWitnessIds = new Set(obligations.flatMap((o) => o.witnessIds));
  const witnesses: EvidenceClosureWitness[] = index.witnesses
    .filter((w) => usedWitnessIds.has(w.runId))
    .slice()
    .sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0))
    .map((w) => ({
      id: w.runId,
      kind: w.kind,
      timestamp: w.timestamp,
      status: w.status,
      ...(w.judgement ? { judgement: w.judgement } : {}),
      retired: w.retired,
      ...(w.staleProfileIds?.length ? { staleProfileIds: w.staleProfileIds } : {}),
      ...(w.stalePremiseIds?.length ? { stalePremiseIds: w.stalePremiseIds } : {}),
      dependsOn: w.dependsOn,
      ...(w.declaredProves?.length ? { declaredProves: w.declaredProves } : {}),
      proves: w.proves,
    }));
  const contextHash = sha256({ resolver: 'evidence-core/v1', context }).slice(0, 16);
  const snapshotHash = sha256({
    schemaVersion: 1,
    resolver: 'evidence-core/v1',
    contextHash,
    obligations: obligations.map((o) => ({
      id: o.id,
      kind: o.kind,
      source: o.source,
      target: o.target,
      required: o.required,
      status: o.status,
      witnessIds: o.witnessIds,
      ...(o.code ? { code: o.code } : {}),
      ...(o.waiverId ? { waiverId: o.waiverId } : {}),
    })),
    witnesses,
  }).slice(0, 16);
  const status: EvidenceClosureStatus = totals.required === 0
    ? 'empty'
    : totals.open === 0 ? 'closed' : 'open';
  return {
    schemaVersion: 1,
    resolver: 'evidence-core/v1',
    generatedAt: new Date().toISOString(),
    status,
    sources,
    contextHash,
    snapshotHash,
    context,
    totals,
    obligations,
    witnesses,
  };
}

/** Read-only closure for a project, built from the same resolver the gates use. */
export async function buildEvidenceClosure(projectRoot: string): Promise<EvidenceClosure> {
  return closureFromIndex(await loadEvidenceIndex(projectRoot));
}

/** Recompute a closure and report whether it still matches a recorded snapshot. */
export async function replayEvidenceClosure(
  projectRoot: string,
  recorded: Pick<EvidenceClosure, 'snapshotHash'>,
): Promise<{ current: EvidenceClosure; matches: boolean }> {
  const current = await buildEvidenceClosure(projectRoot);
  return { current, matches: current.snapshotHash === recorded.snapshotHash };
}

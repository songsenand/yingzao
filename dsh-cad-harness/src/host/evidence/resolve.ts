// The single evidence resolver for claims and interfaces.
//
// It answers one question per obligation: is there a current witness, and if
// not, why not? Coverage is a relation (required subject versions vs the
// versions the witness actually cited); it is not "the run's whole version set
// equals the project's fabricated set". That distinction is what removes the
// stock-part false stale warnings without special-casing stock.

import type { EvidenceObligation, EvidenceContext, EvidenceIndex, EvidenceInput, EvidenceResolution, EvidenceStatus, EvidenceWitness } from './types.ts';
import { evidenceStatusRank, evidenceWitnesses, witnessStatus } from './witness.ts';
import { attachReportProfilePremises, markStalePremises } from './profiles.ts';
import type { RunEntry } from '../runs.ts';
import { applyAgreementScope, deriveClaimObligations, deriveEvidenceObligations } from './obligations.ts';
import { waiverForObligation, type EvidenceWaiver } from './waivers.ts';

interface Freshness {
  acceptable: boolean;
  full: boolean;
  why?: string;
  code?: string;
  unverifiable?: boolean;
  /** Inputs themselves are no longer current (as opposed to insufficient coverage). */
  staleCause?: string;
}

interface Evaluation {
  witness: EvidenceWitness;
  fresh: Freshness;
}

function requiredCoverage(ob: EvidenceObligation, witness: EvidenceWitness): { ok: boolean; full: boolean; why?: string } {
  const cited = new Set(witness.versionIds);
  const required = ob.versionIds;
  const full = required.every((v) => cited.has(v));
  if (ob.versionMode === 'exact') {
    const same = required.length === cited.size && full;
    return { ok: same, full: same, ...(same ? {} : { why: `run ${witness.runId} cites ${witness.versionIds.join(',') || 'no versions'} but the claim scopes ${required.join(',') || 'no versions'}` }) };
  }
  if (ob.versionMode === 'partial') {
    const hits = required.filter((v) => cited.has(v));
    const ok = hits.length > 0 && hits.length < required.length;
    return {
      ok,
      full: false,
      ...(ok ? {} : {
        why: hits.length === 0
          ? `run ${witness.runId} cites none of the geometry versions (${required.join(', ')})`
          : `run ${witness.runId} covers the whole geometry set; a functional simulation must cover only part of it`,
      }),
    };
  }
  if (ob.versionMode === 'all') {
    return { ok: full, full, ...(full ? {} : { why: `run ${witness.runId} covers only part of the required versions (${required.filter((v) => !cited.has(v)).join(',')} missing)` }) };
  }
  // any
  const any = required.length === 0 || required.some((v) => cited.has(v));
  return { ok: any, full, ...(any ? {} : { why: `run ${witness.runId} cites none of the required versions` }) };
}

function freshness(ob: EvidenceObligation, witness: EvidenceWitness, context: EvidenceContext): Freshness {
  const coverage = requiredCoverage(ob, witness);
  if (witness.retired) return { acceptable: false, full: false, staleCause: `run ${witness.runId} is retired`, why: 'run is retired' };
  if (witness.staleVersionIds.length > 0) {
    const why = `run ${witness.runId} cites superseded version(s) ${witness.staleVersionIds.join(',')}`;
    return { acceptable: false, full: coverage.full, staleCause: why, why };
  }
  if (witness.staleProfileIds?.length) {
    const why = `run ${witness.runId} used profile(s) whose recorded content hash is no longer current: ${witness.staleProfileIds.join(',')}`;
    return { acceptable: false, full: coverage.full, staleCause: why, why };
  }
  if (witness.stalePremiseIds?.length) {
    const why = `run ${witness.runId} rests on premise(s) that are no longer current: ${witness.stalePremiseIds.join(',')}`;
    return { acceptable: false, full: coverage.full, staleCause: why, why };
  }
  if (!coverage.ok) return { acceptable: false, full: coverage.full, why: coverage.why };
  // Required versions that the witness actually cites must have a timestamp,
  // and the run must be at or after the newest of them.
  let newest = 0;
  for (const version of ob.versionIds) {
    if (!witness.versionIds.includes(version)) continue;
    const stamp = context.versionTimes[version];
    if (!stamp || Number.isNaN(Date.parse(stamp))) {
      return { acceptable: false, full: coverage.full, unverifiable: true, why: `version ${version} has no usable timestamp` };
    }
    newest = Math.max(newest, Date.parse(stamp));
  }
  const runAt = Date.parse(witness.timestamp);
  if (Number.isNaN(runAt)) {
    return { acceptable: false, full: coverage.full, unverifiable: true, why: `run ${witness.runId} has no usable timestamp` };
  }
  if (runAt < newest) {
    return { acceptable: false, full: coverage.full, staleCause: `run ${witness.runId} predates the newest required version`, why: 'run predates its required geometry' };
  }
  return { acceptable: true, full: coverage.full };
}

function byNewestFull(a: Evaluation, b: Evaluation): number {
  if (a.fresh.full !== b.fresh.full) return a.fresh.full ? -1 : 1;
  const byTime = (Date.parse(b.witness.timestamp) || 0) - (Date.parse(a.witness.timestamp) || 0);
  if (byTime !== 0) return byTime;
  // Two equally fresh witnesses must still resolve to ONE deterministic run.
  return a.witness.runId < b.witness.runId ? -1 : a.witness.runId > b.witness.runId ? 1 : 0;
}

function resolveClaim(
  ob: EvidenceObligation,
  witnesses: readonly EvidenceWitness[],
  context: EvidenceContext,
): EvidenceResolution {
  const kinds = ob.checkKinds;

  if (ob.handoff) {
    return {
      obligationId: ob.id,
      status: 'handoff',
      witnessIds: [],
      why: ob.handoff.reason,
      code: 'claim-handoff',
    };
  }

  if (ob.citedRunId) {
    const witness = witnesses.find((w) => w.runId === ob.citedRunId);
    if (!witness) {
      return { obligationId: ob.id, status: 'missing', witnessIds: [], why: `run ${ob.citedRunId} is not in the corpus`, code: 'claim-run-missing' };
    }
    if (!kinds.includes(witness.kind)) {
      return { obligationId: ob.id, status: 'failed', witnessIds: [witness.runId], why: `run ${witness.runId} is ${witness.kind}; this claim needs ${kinds.join('/')}`, code: 'claim-kind-mismatch' };
    }
    const f = freshness(ob, witness, context);
    if (!f.acceptable) {
      return {
        obligationId: ob.id,
        status: f.unverifiable || !f.staleCause ? 'stale' : 'stale',
        witnessIds: [witness.runId],
        why: f.why ?? 'run is not current for this claim',
        code: witness.retired ? 'claim-run-retired' : f.unverifiable ? 'claim-run-unverifiable' : 'claim-run-stale',
        ...(f.unverifiable ? { unverifiable: true } : {}),
      };
    }
    if (ob.requiresPass && witness.status !== 'pass') {
      return {
        obligationId: ob.id,
        status: 'missing',
        witnessIds: [witness.runId],
        why: `${witness.kind} run ${witness.runId} is ${witness.status}; this obligation requires a PASS`,
        code: 'claim-run-not-pass',
      };
    }
    const state = witnessStatus(witness);
    return {
      obligationId: ob.id,
      status: state,
      witnessIds: [witness.runId],
      why: state === 'covered'
        ? `${witness.kind} run ${witness.runId} is current (${witness.status})`
        : `${witness.kind} run ${witness.runId} is ${witness.status}${witness.judgement ? ` / ${witness.judgement}` : ''}`,
    };
  }

  const candidates = witnesses.filter((w) =>
    !w.retired && kinds.includes(w.kind) && (!ob.requiresPass || w.status === 'pass'));
  const evaluations = candidates.map((witness) => ({ witness, fresh: freshness(ob, witness, context) }));
  const acceptable = evaluations.filter((e) => e.fresh.acceptable).sort(byNewestFull);
  if (acceptable.length > 0) {
    const chosen = acceptable[0];
    const state = witnessStatus(chosen.witness);
    return {
      obligationId: ob.id,
      status: state,
      witnessIds: [chosen.witness.runId],
      why: state === 'covered'
        ? `${chosen.witness.kind} run ${chosen.witness.runId} is current (${chosen.witness.status})`
        : `${chosen.witness.kind} run ${chosen.witness.runId} is ${chosen.witness.status}${chosen.witness.judgement ? ` / ${chosen.witness.judgement}` : ''}`,
    };
  }

  const stale = evaluations.filter((e) => e.fresh.staleCause);
  const unverifiable = evaluations.filter((e) => e.fresh.unverifiable);
  if (stale.length > 0) {
    return {
      obligationId: ob.id,
      status: 'stale',
      witnessIds: stale.map((e) => e.witness.runId),
      why: stale[0].fresh.why ?? 'witnesses are stale',
      code: 'claim-without-witness',
    };
  }
  if (unverifiable.length > 0) {
    return {
      obligationId: ob.id,
      status: 'stale',
      witnessIds: unverifiable.map((e) => e.witness.runId),
      why: unverifiable[0].fresh.why ?? 'witness freshness is unverifiable',
      code: 'claim-without-witness',
      unverifiable: true,
    };
  }
  const required = ob.versionIds.length > 0 ? ` for ${ob.versionIds.join(',')}` : '';
  return {
    obligationId: ob.id,
    status: 'missing',
    witnessIds: [],
    why: `no fresh ${kinds.join('/')} run${required}`,
    code: 'claim-without-witness',
  };
}

function verdictState(verdict: unknown): EvidenceStatus {
  switch (verdict) {
    case 'pass': return 'covered';
    case 'hard-violation': return 'failed';
    case 'intent-flag':
    case 'skipped': return 'inconclusive';
    default: return 'inconclusive';
  }
}

async function resolveInterface(
  ob: EvidenceObligation,
  witnesses: readonly EvidenceWitness[],
  context: EvidenceContext,
  reportOf: (runId: string) => Promise<unknown>,
): Promise<EvidenceResolution> {
  const candidates = witnesses.filter((w) => !w.retired && w.kind === 'assembly-check');
  const evaluations: Evaluation[] = [];
  for (const witness of candidates) {
    const f = freshness(ob, witness, context);
    // A contract check is about a manifest, not only a version set. A report
    // that names a different manifest has audited a different contract.
    if (f.acceptable) {
      const report: any = await reportOf(witness.runId).catch(() => null);
      const reportManifest = typeof report?.manifestHash === 'string' ? report.manifestHash : undefined;
      if (context.manifestHash && reportManifest && reportManifest !== context.manifestHash) {
        evaluations.push({ witness, fresh: { acceptable: false, full: f.full, staleCause: `run ${witness.runId} audited another manifest`, why: `run ${witness.runId} audited another manifest` } });
        continue;
      }
      const reportContract = typeof report?.contractHash === 'string' ? report.contractHash : undefined;
      if (context.contractHash && reportContract && reportContract !== context.contractHash) {
        evaluations.push({ witness, fresh: { acceptable: false, full: f.full, staleCause: `run ${witness.runId} audited another contract revision`, why: `run ${witness.runId} audited another contract revision` } });
        continue;
      }
    }
    evaluations.push({ witness, fresh: f });
  }

  let status: EvidenceStatus;
  let why: string;
  let code: string | undefined;
  let witnessIds: string[] = [];
  let baseFresh = false;
  let baseWhy: string | undefined;
  let baseWitnessIds: string[] = [];
  const acceptable = evaluations.filter((e) => e.fresh.acceptable).sort(byNewestFull);

  if (acceptable.length === 0) {
    const stale = evaluations.filter((e) => e.fresh.staleCause);
    const unverifiable = evaluations.filter((e) => e.fresh.unverifiable);
    if (stale.length > 0) {
      status = 'stale';
      why = stale[0].fresh.why ?? 'no current assembly-check witness';
      code = 'interface-check-stale';
      witnessIds = stale.map((e) => e.witness.runId);
    } else if (unverifiable.length > 0) {
      status = 'stale';
      why = unverifiable[0].fresh.why ?? 'assembly-check freshness is unverifiable';
      code = 'interface-check-stale';
      witnessIds = unverifiable.map((e) => e.witness.runId);
    } else {
      status = 'missing';
      why = 'no current assembly-check run covers the assembly version set';
      code = 'interface-no-check';
    }
  } else {
    const chosen = acceptable[0].witness;
    const report: any = await reportOf(chosen.runId).catch(() => null);
    witnessIds = [chosen.runId];
    if (!report) {
      status = 'missing';
      why = `assembly-check ${chosen.runId} has no readable report`;
      code = 'interface-report-missing';
    } else {
      const result = Array.isArray(report.results) ? report.results.find((r: any) => r?.interfaceId === ob.interfaceId) : undefined;
      if (!result) {
        status = 'missing';
        why = `assembly-check ${chosen.runId} has no result for interface ${ob.interfaceId}`;
        code = 'interface-result-missing';
      } else {
        status = verdictState(result.verdict);
        why = typeof result.detail === 'string' && result.detail
          ? result.detail
          : `${chosen.runId} ${ob.interfaceCheck ?? 'interface'}: ${String(result.verdict)}`;
      }
    }
  }

  baseFresh = acceptable.length > 0;
  if (baseFresh) {
    baseWitnessIds = [acceptable[0].witness.runId];
  } else {
    baseWhy = why;
    baseWitnessIds = evaluations
      .map((e) => e.witness)
      .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
      .map((w) => w.runId);
  }

  // The motion-clearance auxiliary citation is checked even when the base
  // assembly-check is missing: "no check" must not hide "the cited motion run
  // does not exist". The worse state wins; on a tie the explicit motion reason
  // is the more actionable one.
  if (ob.interfaceCheck === 'motion-clearance') {
    let motionState: EvidenceStatus = 'missing';
    let motionWhy = 'motion-clearance has no runId';
    let motionCode = 'interface-motion-missing';
    if (ob.motionRunId) {
      const motion = witnesses.find((w) => w.runId === ob.motionRunId);
      if (!motion) {
        motionState = 'missing';
        motionWhy = `cited motion run ${ob.motionRunId} does not exist`;
      } else if (motion.retired) {
        motionState = 'stale';
        motionWhy = `motion run ${motion.runId} is retired`;
        motionCode = 'interface-motion-stale';
        witnessIds = [...new Set([...witnessIds, motion.runId])];
      } else if (motion.staleVersionIds.length > 0) {
        motionState = 'stale';
        motionWhy = `motion run ${motion.runId} cites superseded version(s) ${motion.staleVersionIds.join(',')}`;
        motionCode = 'interface-motion-stale';
        witnessIds = [...new Set([...witnessIds, motion.runId])];
      } else {
        motionState = witnessStatus(motion);
        motionWhy = `motion run ${motion.runId} is ${motion.status}${motion.judgement ? ` / ${motion.judgement}` : ''}`;
        witnessIds = [...new Set([...witnessIds, motion.runId])];
      }
    }
    if (evidenceStatusRank(motionState) >= evidenceStatusRank(status) && motionState !== 'covered') {
      status = motionState;
      why = motionWhy;
      code = motionCode;
    }
  }

  return {
    obligationId: ob.id, status, witnessIds, why, ...(code ? { code } : {}),
    base: { fresh: baseFresh, witnessIds: baseWitnessIds, ...(baseWhy ? { why: baseWhy } : {}) },
  };
}


function applyWaivers(
  obligations: readonly EvidenceObligation[],
  resolutions: EvidenceResolution[],
  waivers: readonly EvidenceWaiver[],
): void {
  if (waivers.length === 0) return;
  const byId = new Map(obligations.map((ob) => [ob.id, ob]));
  for (const resolution of resolutions) {
    const ob = byId.get(resolution.obligationId);
    if (!ob) continue;
    const waiver = waiverForObligation(waivers, ob.id, resolution.code);
    if (!waiver) continue;
    resolution.status = 'waived';
    resolution.why = `waived by evidence-exceptions ${waiver.id}: ${waiver.reason} (expires ${waiver.expiresAt})`;
    resolution.waiverId = waiver.id;
  }
}

/**
 * The synchronous claim-only projection used by the verify/freshness adapter
 * and other callers that already hold claims + runs and cannot await a report.
 * It is the same obligations/witnesses/resolver as the full index.
 */
export function resolveClaimsEvidence(input: {
  context: EvidenceContext;
  claims: EvidenceInput['claims'];
  runs: readonly RunEntry[];
}, opts: { staleProfileRunIds?: ReadonlyMap<string, string[]>; stalePremiseRunIds?: ReadonlyMap<string, string[]>; waivers?: EvidenceWaiver[] } = {}): { obligations: EvidenceObligation[]; witnesses: EvidenceWitness[]; resolutions: EvidenceResolution[] } {
  const obligations = applyAgreementScope(deriveClaimObligations(input.claims, input.context), input.context);
  const witnesses = evidenceWitnesses(input.runs, input.context);
  if (opts.staleProfileRunIds) {
    for (const witness of witnesses) {
      const stale = opts.staleProfileRunIds.get(witness.runId);
      if (stale?.length) witness.staleProfileIds = [...stale].sort();
    }
  }
  if (opts.stalePremiseRunIds) {
    for (const witness of witnesses) {
      const stale = opts.stalePremiseRunIds.get(witness.runId);
      if (stale?.length) {
        const profile = new Set(witness.staleProfileIds ?? []);
        const other = new Set(witness.stalePremiseIds ?? []);
        for (const id of stale) {
          if (id.startsWith('profile:')) profile.add(id.slice('profile:'.length));
          else other.add(id);
        }
        if (profile.size > 0) witness.staleProfileIds = [...profile].sort();
        if (other.size > 0) witness.stalePremiseIds = [...other].sort();
      }
    }
  }
  const resolutions = obligations.map((ob) => resolveClaim(ob, witnesses, input.context));
  applyWaivers(obligations, resolutions, opts.waivers ?? []);
  for (const r of resolutions) {
    for (const id of r.witnessIds) {
      const w = witnesses.find((x) => x.runId === id);
      if (w && !w.proves.includes(r.obligationId)) w.proves.push(r.obligationId);
    }
  }
  return { obligations, witnesses, resolutions };
}

/**
 * Build the derived index. Pure apart from the optional report reader used to
 * inspect assembly-check/motion documents; nothing is written.
 */
export async function buildEvidenceIndex(input: EvidenceInput): Promise<EvidenceIndex> {
  const obligations = input.obligations ?? deriveEvidenceObligations(input);
  const witnesses = evidenceWitnesses(input.runs, input.context);
  const reportCache = new Map<string, Promise<unknown>>();
  const reportOf = (runId: string): Promise<unknown> => {
    if (!input.readReport) return Promise.resolve(null);
    let pending = reportCache.get(runId);
    if (!pending) {
      pending = input.readReport(runId).catch(() => null);
      reportCache.set(runId, pending);
    }
    return pending;
  };
  // Profile criteria must be attached before selection: a printability run
  // whose profile premise changed is not a candidate, not merely a stale row.
  if (input.readReport) await attachReportProfilePremises(witnesses, reportOf);
  await markStalePremises(witnesses, input.context);

  const resolutions: EvidenceResolution[] = [];
  for (const ob of obligations) {
    resolutions.push(ob.kind === 'interface'
      ? await resolveInterface(ob, witnesses, input.context, reportOf)
      : resolveClaim(ob, witnesses, input.context));
  }
  applyWaivers(obligations, resolutions, input.waivers ?? []);
  for (const r of resolutions) {
    for (const id of r.witnessIds) {
      const w = witnesses.find((x) => x.runId === id);
      if (w && !w.proves.includes(r.obligationId)) w.proves.push(r.obligationId);
    }
  }
  // Legacy/read-model adapter: a run written before `witness` existed still has
  // its premise in report.json (manifest/contract hash, printability profile
  // hashes). Attach those to the selected witnesses so a receipt snapshot binds
  // the real premise, not only the run id. Failures stay non-fatal.
  if (input.readReport) {
    const selected = new Set(resolutions.flatMap((r) => r.witnessIds));
    for (const witness of witnesses) {
      if (!selected.has(witness.runId)) continue;
      const report: any = await reportOf(witness.runId);
      if (!report) continue;
      const manifestHash = typeof report.manifestHash === 'string' ? report.manifestHash : undefined;
      const contractHash = typeof report.contractHash === 'string' ? report.contractHash : undefined;
      const contractRevision = typeof report.contractRevision === 'number' ? report.contractRevision : undefined;
      if (manifestHash || contractHash || contractRevision !== undefined) {
        witness.dependsOn.manifest = {
          ...(witness.dependsOn.manifest ?? {}),
          ...(manifestHash ? { hash: manifestHash } : {}),
          ...(contractHash ? { contractHash } : {}),
          ...(contractRevision !== undefined ? { contractRevision } : {}),
        };
      }
      if (Array.isArray(report.profiles)) {
        const byId = new Map((witness.dependsOn.profiles ?? []).map((p) => [p.id, p]));
        for (const profile of report.profiles) {
          if (!profile || typeof profile.profileId !== 'string') continue;
          const existing = byId.get(profile.profileId) ?? { id: profile.profileId };
          byId.set(profile.profileId, {
            ...existing,
            ...(typeof profile.profileHash === 'string' ? { hash: profile.profileHash } : {}),
          });
        }
        witness.dependsOn.profiles = [...byId.values()];
      }
    }
  }
  const summary = { covered: 0, inconclusive: 0, failed: 0, stale: 0, missing: 0, handoff: 0, waived: 0, total: resolutions.length };
  for (const r of resolutions) summary[r.status] += 1;
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    context: input.context,
    obligations,
    witnesses,
    resolutions,
    summary,
  };
}

/** Resolutions keyed by obligation id, for gate adapters. */
export function resolutionsById(index: EvidenceIndex): Map<string, EvidenceResolution> {
  return new Map(index.resolutions.map((r) => [r.obligationId, r]));
}

export type { EvidenceObligation, EvidenceContext, EvidenceIndex, EvidenceInput, EvidenceResolution, EvidenceStatus, EvidenceWitness } from './types.ts';

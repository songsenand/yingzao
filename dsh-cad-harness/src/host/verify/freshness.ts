// Freshness helpers for V1 row checks. The explicit claim checker delegates to
// Evidence Core (`../evidence/`), which expresses coverage as a relation between
// each obligation's required versions and the witness's cited versions.
//
// `isFresh`/`latestFreshRun` remain for part-scope and legacy row checks:
// assembly scope may allow extra current versions (stock), part scope requires
// the claimed versions, and the run must be at or after the newest required
// version's timestamp. A run without sourceVersionIds cannot prove freshness.

import { isRunRetired, type RunEntry } from '../runs.ts';
import { CLAIM_EVIDENCE } from '../delivery-audit.ts';
import type { VerifyClaim } from './types.ts';
import { resolveClaimsEvidence } from '../evidence/resolve.ts';
import type { EvidenceContext } from '../evidence/types.ts';

export type RunScope = 'assembly' | 'part';

export interface FreshnessResult {
  fresh: boolean;
  reason?: string;
  unverifiable?: boolean;
}

export function scopeOfKind(kind: string): RunScope {
  return kind === 'printability' || kind === 'sheet2d' || kind === 'turning' || kind === 'machinability' || kind === 'edm' ? 'part' : 'assembly';
}

export function setEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((v, i) => v === right[i]);
}

function versionTimeOf(id: string, versionTimes: Map<string, string>): number | undefined {
  const raw = versionTimes.get(id);
  if (typeof raw !== 'string') return undefined;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : undefined;
}

export function isFresh(
  run: RunEntry,
  versions: readonly string[],
  versionTimes: Map<string, string>,
  scope: RunScope,
  opts: {
    /**
     * Assembly scope only: allow the run to cite EXTRA versions beyond the
     * current set. A run over the whole assembly legitimately cites stock
     * parts, while `currentVersionSet` is the fabricated set (stock versions
     * are excluded). Requiring set equality made every assembly claim
     * unprovable as soon as the machine had one bought part.
     */
    allowExtraVersions?: boolean;
  } = {},
): FreshnessResult {
  const source = Array.isArray(run.sourceVersionIds) ? [...run.sourceVersionIds] : [];
  if (source.length === 0) return { fresh: false, reason: 'run has no sourceVersionIds' };
  if (versions.length === 0) return { fresh: false, reason: 'no current versions to compare' };

  for (const v of source) {
    if (versionTimeOf(v, versionTimes) === undefined) {
      return { fresh: false, unverifiable: true, reason: `version ${v} has no usable timestamp` };
    }
  }
  const runTs = Date.parse(run.timestamp);
  if (!Number.isFinite(runTs)) return { fresh: false, unverifiable: true, reason: 'run timestamp is invalid' };

  if (scope === 'assembly') {
    const covers = opts.allowExtraVersions
      ? versions.every((v) => source.includes(v))
      : setEqual(source, versions);
    if (!covers) {
      return { fresh: false, reason: `run cites ${source.join(',')} but the current set is ${versions.join(',')}` };
    }
  } else {
    const missing = versions.filter((v) => !source.includes(v));
    if (missing.length > 0) return { fresh: false, reason: `run does not cite ${missing.join(',')}` };
  }

  const times = versions.map((v) => versionTimeOf(v, versionTimes));
  if (times.some((t) => t === undefined)) {
    return { fresh: false, unverifiable: true, reason: `a claimed version has no usable timestamp` };
  }
  const latestVersionTs = Math.max(...(times as number[]));
  if (runTs < latestVersionTs) {
    return { fresh: false, reason: `run ${run.timestamp} predates the latest cited version` };
  }
  return { fresh: true };
}

export function latestFreshRun(
  runs: readonly RunEntry[],
  kinds: readonly string[],
  versions: readonly string[],
  versionTimes: Map<string, string>,
  scope: RunScope,
  opts: { allowExtraVersions?: boolean } = {},
): RunEntry | undefined {
  const candidates = runs
    .filter((r) => kinds.includes(r.kind) && !isRunRetired(r))
    .slice()
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return candidates.find((r) => isFresh(r, versions, versionTimes, scope, opts).fresh);
}

/**
 * A run for a mechanism/analysis claim does not have to cite every fabricated
 * part: a motion case names the parts it moves, a retention run names the parts
 * it shakes. The enforceable half is that the run cites at least one CURRENT
 * version, is not retired, and is at or after that version. The audit already
 * adds the joint-coverage and stale-evidence warnings on top.
 */
export function latestFreshRunAnyCurrent(
  runs: readonly RunEntry[],
  kinds: readonly string[],
  currentSet: readonly string[],
  versionTimes: Map<string, string>,
): RunEntry | undefined {
  const candidates = runs
    .filter((r) => kinds.includes(r.kind) && !isRunRetired(r))
    .slice()
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return candidates.find((r) => {
    const citedCurrent = (r.sourceVersionIds ?? []).filter((v) => currentSet.includes(v));
    if (citedCurrent.length === 0) return false;
    return isFresh(r, citedCurrent, versionTimes, 'part').fresh;
  });
}

export interface ClaimCheck {
  /** false = V1 did not check this claim (the audit's kind-level check owns it). */
  checked: boolean;
  ok: boolean;
  code?: string;
  detail?: string;
  run?: RunEntry;
  scope?: RunScope;
}

/**
 * Explicit claim check. The audit already checks claims by kind (e.g. "a fresh
 * printability run for every printed part"); this adds the exact run/version
 * witness when the claim names one.
 */
export function checkClaim(
  claim: VerifyClaim,
  runs: readonly RunEntry[],
  currentSet: readonly string[],
  versionTimes: Map<string, string>,
  opts: { supersededVersionIds?: string[]; profileStaleRunIds?: ReadonlyMap<string, string[]>; stalePremiseRunIds?: ReadonlyMap<string, string[]>; agreementScope?: EvidenceContext['agreementScope']; agreementRevision?: number; agreementHash?: string; partVersionIds?: Record<string, string[]>; waivers?: import('../evidence/waivers.ts').EvidenceWaiver[] } = {},
): ClaimCheck {
  const kinds = CLAIM_EVIDENCE[claim.kind].kinds;

  // Without an explicit run, manufacturability is per printed part; the audit
  // owns that check. A named run is still checked, as it was before Evidence
  // Core (the per-part expansion belongs to the audit/plan path).
  if (!claim.runId && claim.kind === 'manufacturability') return { checked: false, ok: true };

  // The evidence core treats an empty required version set as vacuous for the
  // "any" mode. Keep the explicit no-current-versions refusal here: a run
  // cannot prove a claim against nothing.
  if (!claim.versionIds?.length && currentSet.length === 0) {
    return claim.runId
      ? { checked: true, ok: false, code: 'claim-run-stale', detail: 'run does not cite a current version' }
      : { checked: true, ok: false, code: 'claim-without-witness', detail: 'no current versions to compare' };
  }

  const context: EvidenceContext = {
    projectRoot: '',
    fabricatedVersionIds: [...currentSet],
    assemblyVersionIds: [...currentSet],
    supersededVersionIds: [...(opts.supersededVersionIds ?? [])],
    versionTimes: Object.fromEntries(versionTimes),
    ...(opts.agreementScope ? { agreementScope: opts.agreementScope } : {}),
    ...(opts.agreementRevision !== undefined ? { agreementRevision: opts.agreementRevision } : {}),
    ...(opts.agreementHash ? { agreementHash: opts.agreementHash } : {}),
    ...(opts.partVersionIds ? { partVersionIds: opts.partVersionIds } : {}),
  };
  const { resolutions, obligations } = resolveClaimsEvidence({ context, claims: [claim], runs }, {
    ...(opts.profileStaleRunIds && opts.profileStaleRunIds.size ? { staleProfileRunIds: opts.profileStaleRunIds } : {}),
    ...(opts.stalePremiseRunIds && opts.stalePremiseRunIds.size ? { stalePremiseRunIds: opts.stalePremiseRunIds } : {}),
    ...(opts.waivers?.length ? { waivers: opts.waivers } : {}),
  });
  const res = resolutions[0];
  const obligation = obligations[0];
  if (obligation && !obligation.required) {
    return { checked: true, ok: true, code: 'claim-out-of-scope', detail: obligation.scopeNote ?? 'outside agreement.scope' };
  }
  if (!res) {
    return { checked: true, ok: false, code: 'claim-without-witness', detail: `no evidence obligation was derived for ${claim.kind}` };
  }

  const witness = res.witnessIds.length > 0 ? runs.find((r) => r.id === res.witnessIds[0]) : undefined;
  const scope: RunScope = claim.runId && witness
    ? scopeOfKind(witness.kind)
    : kinds.includes('printability') ? 'part' : 'assembly';
  const ok = res.status === 'covered' || res.status === 'inconclusive' || res.status === 'waived';
  return {
    checked: true,
    ok,
    ...(res.code ? { code: res.code } : {}),
    detail: res.why,
    ...(witness ? { run: witness } : {}),
    ...(scope ? { scope } : {}),
  };
}

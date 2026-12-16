// Profile criteria binding for Evidence Core.
//
// A run's report / witness provenance records the profile id and content hash
// that produced its verdict. If the project-local (or shipped) profile with
// that id now hashes differently, the witness's premise changed: the old
// verdict is stale even though the geometry and run file are untouched. A
// profile that cannot be resolved (e.g. an inline `profilesJson` id) is left
// unjudged rather than failed — missing a file is not proof of a change.

import { join } from 'node:path';
import { resolveProcessProfiles } from '../process-profiles.ts';
import { profileHash } from '../process-profile.ts';
import { currentCheckerFingerprint } from '../checker-fingerprint.ts';
import { evidenceWitnesses } from './witness.ts';
import type { EvidenceContext, EvidenceWitness } from './types.ts';
import type { RunEntry } from '../runs.ts';

const PROFILE_REPORT_KINDS = new Set(['printability']);

/** Attach profile hashes from legacy report.json files before resolution. */
export async function attachReportProfilePremises(
  witnesses: readonly EvidenceWitness[],
  reportOf: (runId: string) => Promise<unknown>,
): Promise<void> {
  for (const witness of witnesses) {
    if (!PROFILE_REPORT_KINDS.has(witness.kind)) continue;
    const hasComplete = (witness.dependsOn.profiles ?? []).length > 0
      && (witness.dependsOn.profiles ?? []).every((p) => typeof p.hash === 'string');
    if (hasComplete) continue;
    const report: any = await reportOf(witness.runId);
    if (!report || !Array.isArray(report.profiles)) continue;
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

/**
 * Gate adapter: the same profile criterion for callers that already hold raw
 * runs (plan/audit) rather than an EvidenceIndex. Only printability reports are
 * read for legacy profile hashes; the returned map contains changed profile ids
 * per run.
 */
export async function staleProfileRunIds(
  projectRoot: string,
  runs: readonly RunEntry[],
  readReport: (runId: string) => Promise<unknown>,
): Promise<Map<string, string[]>> {
  const context: EvidenceContext = {
    projectRoot,
    fabricatedVersionIds: [],
    assemblyVersionIds: [],
    supersededVersionIds: [],
    versionTimes: {},
  };
  const witnesses = evidenceWitnesses(runs, context);
  await attachReportProfilePremises(witnesses, async (runId) => {
    try { return await readReport(runId); } catch { return null; }
  });
  await markStaleProfilePremises(witnesses, context);
  return new Map(witnesses
    .filter((w) => w.staleProfileIds?.length)
    .map((w) => [w.runId, [...w.staleProfileIds!]] as const));
}

/** Mark witnesses whose recorded profile hash no longer matches the current profile. */
export async function markStaleProfilePremises(
  witnesses: readonly EvidenceWitness[],
  context: EvidenceContext,
): Promise<void> {
  const ids = new Set<string>();
  for (const witness of witnesses) {
    for (const profile of witness.dependsOn.profiles ?? []) {
      if (profile.hash) ids.add(profile.id);
    }
  }
  if (ids.size === 0) return;

  const extraDirs = context.projectRoot
    ? [join(context.projectRoot, 'profiles'), join(context.projectRoot, 'cad-data', 'profiles')]
    : [];
  const resolved = await resolveProcessProfiles({ profileIds: [...ids] }, extraDirs).catch(() => null);
  if (!resolved || resolved.profiles.length === 0) return;
  const current = new Map(resolved.profiles.map((profile) => [profile.id, profileHash(profile)]));

  for (const witness of witnesses) {
    const stale = new Set(witness.staleProfileIds ?? []);
    for (const profile of witness.dependsOn.profiles ?? []) {
      if (!profile.hash) continue;
      const hash = current.get(profile.id);
      if (hash && hash !== profile.hash) stale.add(profile.id);
    }
    if (stale.size > 0) witness.staleProfileIds = [...stale].sort();
  }
}

/**
 * All dependency-premise criteria a witness records: profile content hashes,
 * the checker implementation that produced the verdict, and (when the caller
 * supplies them) the manifest/contract/agreement revision the run audited.
 * A premise that changed means the run is no longer evidence about the current
 * project; legacy runs that recorded no premise stay unjudged, not stale.
 */
export async function markStalePremises(
  witnesses: readonly EvidenceWitness[],
  context: EvidenceContext,
): Promise<void> {
  await markStaleProfilePremises(witnesses, context);
  for (const witness of witnesses) {
    const stale = new Set(witness.stalePremiseIds ?? []);
    const current = context.checkers?.[witness.kind];
    const recorded = witness.dependsOn.checker;
    if (current) {
      if (current.version && recorded.version && current.version !== recorded.version) stale.add(`checker:${witness.kind}`);
      if (current.hash && recorded.hash && current.hash !== recorded.hash) stale.add(`checker:${witness.kind}`);
    }
    const manifest = witness.dependsOn.manifest;
    if (manifest?.hash && context.manifestHash && manifest.hash !== context.manifestHash) stale.add('manifest');
    if (manifest?.contractHash && context.contractHash && manifest.contractHash !== context.contractHash) stale.add('contract');
    if (witness.dependsOn.agreement?.revision !== undefined && context.agreementRevision !== undefined
      && witness.dependsOn.agreement.revision !== context.agreementRevision) stale.add('agreement');
    if (stale.size > 0) witness.stalePremiseIds = [...stale].sort();
  }
}

/**
 * The same premise criteria for gates that hold raw runs. Returns the stale
 * premise ids per run; the current checker fingerprint is attached per run
 * kind when it can be computed.
 */
export async function premiseStaleRunIds(
  projectRoot: string,
  runs: readonly RunEntry[],
  readReport: (runId: string) => Promise<unknown>,
): Promise<Map<string, string[]>> {
  const context: EvidenceContext = {
    projectRoot,
    fabricatedVersionIds: [],
    assemblyVersionIds: [],
    supersededVersionIds: [],
    versionTimes: {},
  };
  const kinds = [...new Set(runs.map((run) => run.kind))];
  const fingerprint = await currentCheckerFingerprint().catch(() => null);
  if (fingerprint) context.checkers = Object.fromEntries(kinds.map((kind) => [kind, fingerprint]));
  const witnesses = evidenceWitnesses(runs, context);
  await attachReportProfilePremises(witnesses, async (runId) => {
    try { return await readReport(runId); } catch { return null; }
  });
  await markStalePremises(witnesses, context);
  const out = new Map<string, string[]>();
  for (const witness of witnesses) {
    const ids = [
      ...(witness.staleProfileIds ?? []).map((id) => `profile:${id}`),
      ...(witness.stalePremiseIds ?? []),
    ];
    if (ids.length > 0) out.set(witness.runId, [...new Set(ids)].sort());
  }
  return out;
}

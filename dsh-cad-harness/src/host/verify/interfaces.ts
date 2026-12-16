// Per-interface evidence ledger (read-only).
//
// The manifest says which relations must hold; the run store says which of them
// were actually evaluated. This joins the two, so "which interfaces are proven"
// is a lookup instead of an inference. It never writes and never decides design:
// a `fail` is a witness, `unproven` is "nobody looked at this version".
//
// Evidence is DERIVED, not declared: the assembly-check run already carries one
// result per interface. A declared pointer (`params.runId`, motion/spring) is
// reported alongside, not required here.

import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { listRuns, type RunEntry } from '../runs.ts';
import { isFresh } from './freshness.ts';
import { flattenParts, type AssemblyManifest } from '../manifest.ts';
import type { LoadedVerifyProject } from './project.ts';
import { listParts } from '../parts.ts';
import { listVersions } from '../version.ts';
import { buildEvidenceIndex } from '../evidence/resolve.ts';
import { supersededVersionIdsFor } from '../evidence/versions.ts';

export type InterfaceProofStatus = 'pass' | 'fail' | 'flagged' | 'skipped' | 'unproven';

export interface InterfaceProof {
  id: string;
  ownerPath: string[];
  severity: 'hard' | 'intent';
  check?: string;
  /** Declared external evidence (motion/spring); not required for a static check. */
  declaredRunId?: string;
  status: InterfaceProofStatus;
  runId?: string;
  verdict?: string;
  reason?: string;
}

export interface InterfaceLedger {
  total: number;
  /** Counted from the manifest; a reader should not have to re-enumerate. */
  parts: number;
  counts: Record<InterfaceProofStatus, number>;
  /** The assembly-check run the ledger was read from, if any. */
  runId: string | null;
  fresh: boolean;
  reason?: string;
  orphans: number;
  items: InterfaceProof[];
}

export interface LedgerInput {
  assembly: AssemblyManifest | null;
  currentVersionSet: readonly string[];
  versionTimes: Map<string, string>;
  runs: readonly RunEntry[];
  readReport: (runId: string) => Promise<unknown>;
  /** Optional evidence-core currency inputs; without them only version/timestamp freshness applies. */
  supersededVersionIds?: readonly string[];
  manifestHash?: string;
  contractHash?: string;
}

function proofStatus(verdict: unknown): InterfaceProofStatus | null {
  switch (verdict) {
    case 'pass': return 'pass';
    case 'hard-violation': return 'fail';
    case 'intent-flag': return 'flagged';
    case 'skipped': return 'skipped';
    default: return null;
  }
}

interface ManifestInterface {
  key: string;
  id: string;
  ownerPath: string[];
  severity: 'hard' | 'intent';
  check?: string;
  declaredRunId?: string;
}

function collectInterfaces(assembly: AssemblyManifest): { items: ManifestInterface[]; parts: number } {
  const out: ManifestInterface[] = [];
  let parts = 0;
  const walk = (node: AssemblyManifest['root'], path: string[]) => {
    if (node.kind !== 'assembly') parts++;
    for (const iface of node.interfaces ?? []) {
      out.push({
        key: [...path, iface.id].join('/'),
        id: iface.id,
        ownerPath: path,
        severity: iface.severity,
        ...(iface.check ? { check: iface.check } : {}),
        ...((iface as any).evidence?.runId
          ? { declaredRunId: String((iface as any).evidence.runId) }
          : (iface as any).params?.runId ? { declaredRunId: String((iface as any).params.runId) } : {}),
      });
    }
    for (const child of node.children ?? []) walk(child, [...path, child.id]);
  };
  walk(assembly.root, [assembly.root.id]);
  return { items: out, parts };
}

function resultsOf(report: unknown): any[] {
  const results = (report as any)?.results;
  return Array.isArray(results) ? results : [];
}

export async function buildInterfaceLedger(input: LedgerInput): Promise<InterfaceLedger | null> {
  if (!input.assembly) return null;
  const { items: interfaces, parts } = collectInterfaces(input.assembly);
  const counts: Record<InterfaceProofStatus, number> = { pass: 0, fail: 0, flagged: 0, skipped: 0, unproven: 0 };

  // The base check run and its freshness come from the one evidence resolver.
  // The resolver's interface obligations require EVERY assembly version (stock
  // included) and know which cited versions are superseded; the old
  // fabricated-set equality made every real assembly-check stale.
  const assemblyVersionIds = [...new Set(flattenParts(input.assembly.root)
    .filter((p) => p.node.kind === 'part' && typeof p.node.version === 'string' && p.node.version.length > 0)
    .map((p) => p.node.version as string))].sort();
  const cache = new Map<string, Promise<unknown>>();
  const readReport = (runId: string): Promise<unknown> => {
    let pending = cache.get(runId);
    if (!pending) {
      pending = input.readReport(runId).catch(() => null);
      cache.set(runId, pending);
    }
    return pending;
  };
  const evidence = await buildEvidenceIndex({
    context: {
      projectRoot: '',
      fabricatedVersionIds: [...input.currentVersionSet],
      assemblyVersionIds,
      supersededVersionIds: [...(input.supersededVersionIds ?? [])],
      versionTimes: Object.fromEntries(input.versionTimes),
      ...(input.manifestHash ? { manifestHash: input.manifestHash } : {}),
      ...(input.contractHash ? { contractHash: input.contractHash } : {}),
    },
    assembly: input.assembly,
    claims: [],
    runs: [...input.runs],
    readReport,
  });

  let chosen: RunEntry | null = null;
  let fresh = false;
  let reason: string | undefined;
  const interfaceResolutions = evidence.resolutions.filter((r) => r.obligationId.startsWith('interface:'));
  const firstBase = interfaceResolutions.find((r) => r.base)?.base;
  if (firstBase) {
    fresh = firstBase.fresh;
    const chosenId = firstBase.witnessIds[0];
    chosen = chosenId ? input.runs.find((r) => r.id === chosenId) ?? null : null;
    if (!fresh && chosen) reason = firstBase.why;
  } else {
    // No interfaces: keep the ledger's run-level fact. It still uses the
    // complete assembly version set and allows current stock versions.
    const contractRuns = input.runs
      .filter((r) => r.kind === 'assembly-check')
      .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
    for (const run of contractRuns) {
      const verdict = isFresh(run, assemblyVersionIds, input.versionTimes, 'assembly', { allowExtraVersions: true });
      if (verdict.fresh) { chosen = run; fresh = true; break; }
      if (!chosen) { chosen = run; reason = verdict.reason; }
    }
  }

  const items: InterfaceProof[] = interfaces.map((iface) => ({
    id: iface.id,
    ownerPath: iface.ownerPath,
    severity: iface.severity,
    ...(iface.check ? { check: iface.check } : {}),
    ...(iface.declaredRunId ? { declaredRunId: iface.declaredRunId } : {}),
    status: 'unproven' as InterfaceProofStatus,
  }));
  const byKey = new Map<string, InterfaceProof>();
  for (const item of items) byKey.set([...item.ownerPath, item.id].join('/'), item);
  const byId = new Map<string, InterfaceProof>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);

  let orphans = 0;
  // A stale run is not evidence: its verdicts were computed on a different
  // version set. Keep the run id so the reader can see what was attempted.
  if (chosen && fresh) {
    const report = await readReport(chosen.id);
    for (const result of resultsOf(report)) {
      const id = String(result?.interfaceId ?? '');
      if (!id) continue;
      const ownerPath = Array.isArray(result.ownerPath) ? result.ownerPath.map(String) : null;
      const hit = (ownerPath ? byKey.get([...ownerPath, id].join('/')) : undefined) ?? byId.get(id);
      const status = proofStatus(result?.verdict);
      if (!hit) { orphans++; continue; }
      if (!status) continue;
      hit.status = status;
      hit.runId = chosen.id;
      hit.verdict = String(result.verdict);
      if (status === 'unproven') hit.reason = 'the run produced no verdict';
    }
  }

  for (const item of items) {
    counts[item.status]++;
    if (item.status === 'unproven' && !item.reason) {
      item.reason = chosen
        ? (fresh ? 'the fresh assembly-check run has no result for this interface' : `the newest assembly-check run is stale: ${reason ?? 'version set changed'}`)
        : 'no assembly-check run';
    }
  }

  return {
    total: items.length,
    parts,
    counts,
    runId: chosen?.id ?? null,
    fresh,
    ...(reason && !fresh ? { reason } : {}),
    orphans,
    items,
  };
}

/** Convenience wrapper for the V1 entry point. */
export async function ledgerForProject(project: LoadedVerifyProject): Promise<InterfaceLedger | null> {
  if (!project.assembly) return null;
  const stores = project.stores;
  const runs = stores ? await listRuns(stores.runStore) : [];
  const versions = stores ? await listVersions(stores.store) : [];
  const parts = stores ? await listParts(stores.partStore) : [];
  return buildInterfaceLedger({
    assembly: project.assembly,
    currentVersionSet: project.currentVersionSet,
    versionTimes: project.versionTimes,
    runs,
    readReport: async (runId) => JSON.parse(await readFile(
      join(project.stores!.runStore.root, runId, 'report.json'), 'utf8')),
    supersededVersionIds: supersededVersionIdsFor(versions, parts),
    ...(project.assembly.manifestHash ? { manifestHash: project.assembly.manifestHash } : {}),
    ...(project.assembly.contractHash ? { contractHash: project.assembly.contractHash } : {}),
  });
}

// Load the read-only inputs Evidence Core needs and build the derived index.
//
// No writes. The older gates keep their own loading code for now; this loader
// is the shared destination once they are migrated.

import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { flattenParts } from '../manifest.ts';
import { listParts, partRoleOf } from '../parts.ts';
import { listRuns } from '../runs.ts';
import { newestVersionPerPart } from '../latest.ts';
import { listVersions } from '../version.ts';
import { loadClaims } from '../verify/claims.ts';
import { loadVerifyProject } from '../verify/project.ts';
import { normalizeAgreement } from '../agreement.ts';
import { buildEvidenceIndex } from './resolve.ts';
import { supersededVersionIdsFor } from './versions.ts';
import type { EvidenceAgreementScope, EvidenceContext, EvidenceIndex } from './types.ts';

export interface LoadEvidenceOptions {
  claimsPath?: string;
}

export async function loadEvidenceIndex(projectRoot: string, options: LoadEvidenceOptions = {}): Promise<EvidenceIndex> {
  const project = await loadVerifyProject(projectRoot);
  const claims = await loadClaims(project.root, options.claimsPath);
  const stores = project.stores;
  const runs = stores ? await listRuns(stores.runStore) : [];
  const versions = stores ? await listVersions(stores.store) : [];
  const parts = stores ? await listParts(stores.partStore) : [];
  const assemblyNodes = project.assembly ? flattenParts(project.assembly.root).map((p) => p.node) : [];
  const assemblyVersionIds = [...new Set(assemblyNodes
    .filter((n) => n.kind === 'part' && typeof n.version === 'string' && n.version.length > 0)
    .map((n) => n.version as string))].sort();
  const roleExemptPartIds = new Set(parts.filter((p) => !p.retiredAt && partRoleOf(p) !== 'printed').map((p) => p.id));
  const stockVersionIds = new Set<string>();
  for (const node of assemblyNodes) {
    if (node.kind !== 'part' || typeof node.version !== 'string') continue;
    if (node.source === 'stock' || node.role === 'purchased' || node.role === 'reference') stockVersionIds.add(node.version);
  }
  for (const version of versions) {
    if (version.partId && roleExemptPartIds.has(version.partId)) stockVersionIds.add(version.id);
  }
  const bomOnlyPartIds = assemblyNodes
    .filter((n) => n.kind === 'part' && !(typeof n.version === 'string' && n.version.length > 0))
    .map((n) => n.id);
  const versionTimes: Record<string, string> = {};
  for (const [id, time] of project.versionTimes) versionTimes[id] = time;
  // agreement.json is design intent, not a sealed contract. Its scope labels are
  // carried as declaration provenance (and hashed) without being turned into
  // obligations yet: the docs and examples still disagree about whether the
  // labels name evidence domains or parts/BOM-only entries.
  let agreementScope: EvidenceAgreementScope | undefined;
  let agreementRevision: number | undefined;
  let agreementHash: string | undefined;
  try {
    const raw = await readFile(join(project.root, 'agreement.json'), 'utf8');
    const normalized = normalizeAgreement(JSON.parse(raw));
    if (normalized.doc && normalized.problems.length === 0) {
      agreementRevision = normalized.doc.revision;
      agreementHash = createHash('sha256').update(raw).digest('hex');
      if (normalized.doc.scope) {
        agreementScope = {
          inEvidence: [...new Set(normalized.doc.scope.inEvidence ?? [])].sort(),
          notPromised: [...new Set(normalized.doc.scope.notPromised ?? [])].sort(),
          profiles: (normalized.doc.scope.profiles ?? [])
            .map((p) => ({ process: p.process, profile: p.profile, source: p.source, ...(p.note ? { note: p.note } : {}) }))
            .sort((a, b) => (a.process === b.process
              ? (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0)
              : (a.process < b.process ? -1 : 1))),
        };
      }
    }
  } catch { /* no readable agreement: the evidence scope is silent about it */ }
  const context: EvidenceContext = {
    projectRoot: project.root,
    fabricatedVersionIds: [...project.currentVersionSet].filter((v) => !stockVersionIds.has(v)),
    assemblyVersionIds,
    stockVersionIds: [...stockVersionIds].sort(),
    bomOnlyPartIds: [...new Set(bomOnlyPartIds)].sort(),
    supersededVersionIds: supersededVersionIdsFor(versions, parts),
    versionTimes,
    ...(project.assembly?.manifestHash ? { manifestHash: project.assembly.manifestHash } : {}),
    ...(project.assembly?.contractHash ? { contractHash: project.assembly.contractHash } : {}),
    ...(claims.hash ? { claimsHash: claims.hash } : {}),
    ...(agreementScope ? { agreementScope } : {}),
    ...(agreementRevision !== undefined ? { agreementRevision } : {}),
    ...(agreementHash ? { agreementHash } : {}),
  };
  const readReport = stores
    ? async (runId: string): Promise<unknown> => JSON.parse(await readFile(join(stores.runStore.root, runId, 'report.json'), 'utf8'))
    : undefined;
  return buildEvidenceIndex({
    context,
    assembly: project.assembly,
    claims: claims.claims,
    runs,
    ...(readReport ? { readReport } : {}),
  });
}

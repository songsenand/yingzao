// Obligations: what the current project declarations say must be proven.
//
// This slice derives the two sources already shared by the delivery gates:
//   * claims.json (C:N) — the user's declared evidence needs
//   * assembly interfaces (I:<id>) — the contract's machine-checkable bullets
//
// Manufacturing/process obligations are deliberately left to the next slice
// (E0b): they need the process/profile criterion model, not just a run-kind
// list. Keeping them out here avoids baking the old catalog shortcuts into the
// new core.

import { CLAIM_EVIDENCE, MANUFACTURING_RUN_KINDS } from '../delivery-audit.ts';
import { citedRunId } from '../evidence-pointer.ts';
import type { AssemblyManifest, ManifestNode } from '../manifest.ts';
import type { VerifyClaim } from '../verify/types.ts';
import type { EvidenceContext, EvidenceInput, EvidenceObligation } from './types.ts';

const manufacturingKinds = [...MANUFACTURING_RUN_KINDS];

function claimKinds(kind: VerifyClaim['kind']): string[] {
  return CLAIM_EVIDENCE[kind]?.kinds ?? [];
}

export function deriveClaimObligations(claims: readonly VerifyClaim[], context: EvidenceContext): EvidenceObligation[] {
  const out: EvidenceObligation[] = [];
  claims.forEach((claim, i) => {
    // A check-backed claim is owned by the custom-check registry. The evidence
    // core does not pretend a run-kind witness can satisfy it.
    if ((claim as { checkId?: string }).checkId) return;
    const claimIndex = i + 1;
    const base = {
      kind: 'claim' as const,
      source: 'claims' as const,
      required: true,
      claimKind: claim.kind,
      claimIndex,
    };

    if (claim.kind === 'manufacturability') {
      // An explicitly named run is a single witness request (the old verify
      // checkClaim honored it before the per-part audit path). Keep that path
      // visible to the claim adapter instead of silently dropping the runId;
      // the per-part obligations below remain for process/criteria consumers.
      if (claim.runId) {
        out.push({
          ...base,
          id: `claim:${claimIndex}:make`,
          target: `${claim.kind} (explicit run ${claim.runId})`,
          checkKinds: manufacturingKinds,
          versionIds: claim.versionIds?.length ? [...claim.versionIds] : [...context.fabricatedVersionIds],
          versionMode: claim.versionIds?.length ? 'all' : 'any',
          citedRunId: claim.runId,
        });
        return;
      }
      const versions = claim.versionIds?.length ? [...claim.versionIds] : context.fabricatedVersionIds;
      for (const version of versions) {
        out.push({
          ...base,
          id: `claim:${claimIndex}:make:${version}`,
          target: `${claim.kind} on ${version}`,
          checkKinds: manufacturingKinds,
          versionIds: [version],
          versionMode: 'all',
        });
      }
      return;
    }

    const kinds = claimKinds(claim.kind);
    let versionIds: string[];
    let versionMode: EvidenceObligation['versionMode'];
    if (claim.versionIds?.length) {
      versionIds = [...claim.versionIds];
      versionMode = 'exact';
    } else if (claim.runId) {
      // With an explicit witness but no explicit scope, the historical
      // rule accepted the current decision set as a lower bound. The audit
      // still checks whole-assembly coverage separately.
      versionIds = [...context.fabricatedVersionIds];
      versionMode = 'any';
    } else if (claim.kind === 'assembly' || claim.kind === 'review') {
      versionIds = [...context.fabricatedVersionIds];
      versionMode = 'all';
    } else {
      versionIds = [...context.fabricatedVersionIds];
      versionMode = 'any';
    }

    out.push({
      ...base,
      id: `claim:${claimIndex}`,
      target: claim.statement,
      checkKinds: kinds,
      versionIds,
      ...(claim.runId ? { citedRunId: claim.runId } : {}),
      versionMode,
    });
  });
  return out;
}

function deriveInterfaceObligations(assembly: AssemblyManifest | null, context: EvidenceContext): EvidenceObligation[] {
  if (!assembly) return [];
  const out: EvidenceObligation[] = [];
  const walk = (node: ManifestNode): void => {
    for (const iface of node.interfaces ?? []) {
      const motionRunId = iface.check === 'motion-clearance' ? citedRunId(iface) : null;
      out.push({
        id: `interface:${iface.id}`,
        kind: 'interface',
        source: 'manifest',
        target: iface.id,
        required: true,
        checkKinds: ['assembly-check'],
        versionIds: [...context.assemblyVersionIds],
        versionMode: 'all',
        interfaceId: iface.id,
        interfaceCheck: iface.check ?? iface.type,
        ...(motionRunId ? { motionRunId } : {}),
      });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(assembly.root);
  return out;
}

/** Derive all obligations for this slice from the project's declarations. */
export function deriveEvidenceObligations(
  input: Pick<EvidenceInput, 'assembly' | 'claims' | 'context'>,
): EvidenceObligation[] {
  return [
    ...deriveClaimObligations(input.claims, input.context),
    ...deriveInterfaceObligations(input.assembly, input.context),
  ];
}

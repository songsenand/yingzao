// Structured waivers for evidence obligations.
//
// The existing evidence-exceptions.json is the one user-attributed waiver
// record: an id, the finding it accepts, a reason and an expiry. An exception
// whose finding names an obligation id (or the obligation's resolution code)
// turns that obligation into `waived` in the derived evidence model. The waiver
// is visible in the closure and expires naturally; it is a decision, not a
// pass, and it never hides the obligation or its witness.

import { resolve } from 'node:path';
import { loadExceptions, loadPolicy } from '../verify/policy.ts';

export interface EvidenceWaiver {
  id: string;
  finding: string;
  reason: string;
  expiresAt: string;
  approvedBy?: string;
}

/** Active, project-scoped exceptions usable as evidence waivers. */
export async function loadEvidenceWaivers(projectRoot: string): Promise<EvidenceWaiver[]> {
  const policy = await loadPolicy(projectRoot);
  const loaded = await loadExceptions(projectRoot, policy.policy, policy.path);
  const root = resolve(projectRoot);
  const now = Date.now();
  return loaded.exceptions
    .filter((e) => {
      if (!(Date.parse(e.expiresAt) >= now)) return false;
      if (e.project) {
        const p = e.project.startsWith('/') ? e.project : resolve(root, e.project);
        if (p !== root) return false;
      }
      return true;
    })
    .map((e) => ({
      id: e.id,
      finding: e.finding,
      reason: e.reason,
      expiresAt: e.expiresAt,
      ...(e.approvedBy ? { approvedBy: e.approvedBy } : {}),
    }));
}

export function waiverForObligation(
  waivers: readonly EvidenceWaiver[],
  obligationId: string,
  code?: string,
): EvidenceWaiver | undefined {
  return waivers.find((w) => w.finding === obligationId || (code ? w.finding === code : false));
}

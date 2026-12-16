// Which harness evaluator can actually judge a part's declared process, or why
// there is an explicit handoff instead. Kept separate from the process catalog
// so evidence/gate code does not depend on catalog edits from other work.

import { processCapability } from './process-catalog.ts';

export type ManufacturingCheckerKind = 'printability' | 'sheet2d' | 'turning' | 'machinability';

/**
 * `kind: null` means the harness has no built evaluator: a custom process (not
 * in the catalog) or a catalog process whose evaluator is planned. That is a
 * declared manual/other-tool check, not a failed run and not a silent pass.
 */
export function manufacturingRoute(processId: string | undefined): { kind: ManufacturingCheckerKind | null; why?: string } {
  if (!processId) return { kind: 'printability' };
  const cap = processCapability(processId);
  if (!cap) {
    return { kind: null, why: `${processId}: not in the process catalog (custom process) — no harness evaluator; a manual/other-tool check owns it` };
  }
  if (!cap.verification.built) {
    return { kind: null, why: `${processId}: ${cap.verification.method} (evaluator not built)` };
  }
  switch (cap.verification.evaluator) {
    case 'check_printability': return { kind: 'printability' };
    case 'check_sheet2d': return { kind: 'sheet2d' };
    case 'check_turning': return { kind: 'turning' };
    case 'check_machinability': return { kind: 'machinability' };
    default:
      return { kind: null, why: `${processId}: evaluator ${String(cap.verification.evaluator)} is not wired as a run kind` };
  }
}

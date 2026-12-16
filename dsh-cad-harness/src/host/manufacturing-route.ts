// Which harness evaluator can actually judge a part's declared process, or why
// there is an explicit handoff instead. Kept separate from the process catalog
// so evidence/gate code does not depend on catalog edits from other work.

import { processCapability } from './process-catalog.ts';

export type ManufacturingCheckerKind = 'printability' | 'sheet2d' | 'turning' | 'machinability' | 'edm';

/**
 * `kind: null` means the harness has no built evaluator: a custom process (not
 * in the catalog) or a catalog process whose evaluator is planned. That is a
 * declared manual/other-tool check, not a failed run and not a silent pass.
 */
export interface ManufacturingRoute {
  /** The primary run kind (for wording/one-row consumers). */
  kind: ManufacturingCheckerKind | null;
  /** Every built-in evaluator kind this process names (primary + built additional). */
  kinds: ManufacturingCheckerKind[];
  why?: string;
}

const KIND_OF_EVALUATOR: Record<string, ManufacturingCheckerKind | undefined> = {
  check_printability: 'printability',
  check_sheet2d: 'sheet2d',
  check_turning: 'turning',
  check_machinability: 'machinability',
  check_cnc_access: 'machinability',
  check_edm_access: 'edm',
};

export function manufacturingRoute(processId: string | undefined): ManufacturingRoute {
  if (!processId) return { kind: 'printability', kinds: ['printability'] };
  const cap = processCapability(processId);
  if (!cap) {
    return {
      kind: null, kinds: [],
      why: `${processId}: not in the process catalog (custom process) — no built-in evaluator; generate a project check on site or record the handoff`,
    };
  }
  if (!cap.verification.built) {
    return { kind: null, kinds: [], why: `${processId}: ${cap.verification.method} (evaluator not built)` };
  }
  const kinds: ManufacturingCheckerKind[] = [];
  const add = (evaluator: string | null | undefined): void => {
    const kind = evaluator ? KIND_OF_EVALUATOR[evaluator] : undefined;
    if (kind && !kinds.includes(kind)) kinds.push(kind);
  };
  add(cap.verification.evaluator);
  for (const extra of cap.verification.additional ?? []) {
    if (extra.built) add(extra.evaluator);
  }
  if (kinds.length === 0) {
    return { kind: null, kinds: [], why: `${processId}: ${cap.verification.method} has no built-in evaluator run kind` };
  }
  return { kind: kinds[0], kinds };
}

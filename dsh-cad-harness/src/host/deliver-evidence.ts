// Read-only evidence inspection: the closure the delivery gate uses, exposed as
// a query instead of a write. It never runs checks, never retires a run and
// never changes an obligation; it only recomputes the derived index/closure so
// the caller can see why a required obligation is open before deciding what to
// run or waive.

import { resolveProjectCwd } from './project.ts';
import { loadEvidenceIndex } from './evidence/load.ts';
import { closureFromIndex } from './evidence/closure.ts';
import type { LegacyTool } from './surface.ts';

export function createEvidenceInspectionTool(_ctx: any): LegacyTool {
  return {
    name: 'inspect_evidence',
    description:
      'READ-ONLY evidence closure inspection. Recomputes the same obligations/witnesses the delivery plan, audit and present gate use, ' +
      'and returns the closure status, totals, required obligations with their resolution/why, and the selected witnesses with their premise. ' +
      'It never runs a check, never writes a run and never changes the project.',
    parameters: {
      obligationId: {
        type: 'string',
        description: 'Optional: show only this obligation id (e.g. "claim:1" or "interface:I-fit").',
      },
    },
    surface: {
      id: 'cad_deliver',
      action: 'evidence',
      summary: 'Read-only evidence closure: obligations, witnesses, status and why.',
    },
    async execute(rawArgs: unknown, exec: any): Promise<any> {
      const obligationId = String((rawArgs as { obligationId?: unknown })?.obligationId ?? '').trim();
      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });
      const index = await loadEvidenceIndex(cwd);
      const closure = closureFromIndex(index);
      const obligations = obligationId
        ? closure.obligations.filter((o) => o.id === obligationId)
        : closure.obligations;
      const selected = new Set(obligations.flatMap((o) => o.witnessIds));
      return {
        readOnly: true,
        status: closure.status,
        totals: closure.totals,
        contextHash: closure.contextHash,
        snapshotHash: closure.snapshotHash,
        ...(obligationId ? { obligationId, matched: obligations.length > 0 } : {}),
        obligations,
        witnesses: closure.witnesses.filter((w) => selected.has(w.id)),
      };
    },
  };
}

/** Used by the surface registry to expose the action without touching tools.ts. */
export function registerEvidenceInspection(tools: Map<string, LegacyTool>, ctx: any): void {
  tools.set('inspect_evidence', createEvidenceInspectionTool(ctx));
}

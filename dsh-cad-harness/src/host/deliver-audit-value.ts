// The delivery audit's VALUE — the one place `cad_deliver audit`, the panel route
// and the sandbox route build it from.
//
// WHY A MODULE: U19 requires the panel's audit view to be the SAME judgement the
// tool returns. A view that recomputed it from the index would be a second
// implementation and the two would disagree the first time one learned a new
// finding. Everything that decides what the audit SAYS (verdict → canonical
// judgement, the summary line, the counts) lives here.

import { asJudgement } from '../shared/judgement.ts';
import { auditDelivery, type DeliveryClaim } from './delivery-audit.ts';
import type { DesignException } from './design-exceptions.ts';

export interface AuditRequest {
  manifestPath?: string;
  claims?: DeliveryClaim[];
  scanPaths?: string[];
  exempt?: { path: string; reason: string }[];
  visualReview?: 'required' | 'off';
  designExceptions?: DesignException[];
}

/** Compute the audit and the values every caller displays. */
export async function deliveryAuditValue(project: Parameters<typeof auditDelivery>[0], args: AuditRequest) {
  const report = await auditDelivery(project, {
    manifestPath: args.manifestPath,
    claims: args.claims,
    scanPaths: args.scanPaths,
    exempt: args.exempt,
    visualReview: args.visualReview,
    designExceptions: args.designExceptions,
  });
  const blocked = report.findings.filter((f) => f.severity === 'blocked').length;
  const warn = report.findings.filter((f) => f.severity === 'warn').length;
  const info = report.findings.filter((f) => f.severity === 'info').length;
  const currentFailing = report.runs.failing.filter((r) => r.current).length;
  const staleRunIds = report.runs.stale.map((run) => run.id);
  return {
    ...report,
    // One batch call instead of N retire calls: stale runs are history by
    // definition (they cite superseded versions), and the audit already knows
    // exactly which ids they are. The artifacts stay; this only stops counting
    // them as current evidence. A run that still describes the current design
    // is NOT a retire candidate (it belongs in runs.failing / refresh instead).
    ...(staleRunIds.length > 0 ? {
      runs: {
        ...report.runs,
        retireCandidates: {
          runIds: staleRunIds,
          call: `cad_deliver({ action: "retire", args: { runIds: ${JSON.stringify(staleRunIds)}, reason: "superseded geometry; kept as history" } })`,
          note: 'Stale runs cite superseded versions. Retire them in one batch; artifacts/history stay. Do not retire a run that still describes the current design — re-run that instead.',
        },
      },
    } : {}),
    // The single key management and the delivery audit read (DESIGN §25.7).
    judgement: asJudgement(report.verdict),
    // Lead with the verdict, not with "0 blocked": the latter is true but reads as
    // green while `difficult` is the actual answer.
    summary: `${report.verdict.toUpperCase()} · ${blocked} blocked · ${warn} warn · ${info} info · ` +
      `${currentFailing} current failing · ${report.versions.currentUncited.length} current uncited · ` +
      `${report.versions.total} versions / ${report.parts.total} parts` +
      `${report.parts.retired ? ` (${report.parts.retired} retired)` : ''} / ${report.runs.total} runs · ` +
      `stale runs ${report.runs.stale.length}` +
      (report.unregistered.files.length ? ` · unregistered files ${report.unregistered.files.length}` : ''),
  };
}

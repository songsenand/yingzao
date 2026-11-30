// Veto `present` for unverified CAD deliverables (DSH `tools/pre-execute`).
//
// `present` is a DSH core tool, so the CAD plugin cannot rely on the model
// choosing `cad_deliver`. The tools service exposes a pre-execute waterfall with
// allow/deny; this gate denies a CAD file attachment until readiness is `ready`.
// Non-CAD files and unbound sessions pass through.

import { computeDeliveryReadiness, formatReadinessReport } from './delivery-readiness.ts';
import { resolveProjectCwd } from './project.ts';

const CAD_FILE_RE = /\.(stl|step|stp|3mf|dxf|obj|gcode|zip)$/i;

function filesOf(args: unknown): { path: string }[] {
  const raw = (args as { files?: unknown })?.files;
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is { path: string } => typeof (f as { path?: unknown })?.path === 'string');
}

/** Whether a present call carries a CAD artifact (extension or project data path). */
export function isCadDelivery(args: unknown, projectRoot?: string): boolean {
  for (const file of filesOf(args)) {
    if (CAD_FILE_RE.test(file.path)) return true;
    if (projectRoot) {
      const normalized = file.path.replace(/\\/g, '/');
      // Review PNGs and notes under cad-data are not CAD deliverables; only the
      // export area and the artifact extensions above are.
      if (normalized.includes('/exports/') || normalized.startsWith('exports/')) return true;
    }
  }
  return false;
}

/**
 * Register the veto. A non-CAD presentation, an unbound session, or a readiness
 * computation failure falls through to the normal approval policy; a CAD file
 * with a not-ready project is denied with the report the model must answer.
 */
export function applyPresentGate(ctx: any): void {
  if (typeof ctx?.on !== 'function') return;
  ctx.on('tools/pre-execute', async (exec: any, next: () => Promise<any>) => {
    if (exec?.name !== 'present') return next();
    try {
      const { cwd } = await resolveProjectCwd({ agent: exec.agent }, { requireSelection: true });
      if (!isCadDelivery(exec.arguments, cwd)) return next();
      const readiness = await computeDeliveryReadiness(cwd);
      if (readiness.verdict === 'ready') return next();
      return {
        kind: 'deny',
        reason: formatReadinessReport(readiness),
        info: { name: 'cad-delivery-gate', code: 'DELIVERY_NOT_READY' },
      };
    } catch {
      // No selected project / unreadable project: not a CAD delivery this gate owns.
      return next();
    }
  });
}

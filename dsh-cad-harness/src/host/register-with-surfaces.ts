// Opt-in Phase-2 registration: keep `registerCadTools` unchanged, capture the
// final definitions through a proxy, then add the prototype surface.
//
// Why a wrapper instead of editing tools.ts: tools.ts is under active parallel
// work (physics/measure migration). This module keeps the surface experiment out
// of that file and makes the switch explicit at the plugin entry point.

import { registerCadTools, rememberCadToolName } from './tools.ts';
import { buildCadInspectSurface } from './surface-inspect.ts';
import { buildCadCheckSurface } from './surface-check.ts';
import { buildCadSessionSurface } from './surface-session.ts';
import { buildCadPartSurface } from './surface-part.ts';
import { buildCadAssemblySurface } from './surface-assembly.ts';
import { buildCadSeeSurface } from './surface-see.ts';
import { buildCadPythonSurface } from './surface-python.ts';
import { buildCadDeliverSurface } from './surface-deliver.ts';
import { buildCadSimulateSurface } from './surface-simulate.ts';
import type { LegacyTool } from './surface.ts';
import { withOutputContract } from './tool-contract.ts';
import { registerPresentDelivery } from './deliver-present.ts';
import { registerDeferDelivery } from './deliver-defer.ts';
import { registerInvite } from './deliver-attention.ts';
import { registerEvidenceInspection } from './deliver-evidence.ts';
import { guardCadToolDefinition } from './sandbox-policy.ts';

export interface SurfaceRegisterScope {
  toolScope?: string;
  presets?: readonly string[];
  toolSurfaces?: readonly string[];
  /** Phase 3 cutover probe: do not expose these legacy names. */
  hideLegacy?: readonly string[] | 'all';
}

/**
 * Register the legacy CAD tools, then optionally the inspect surface.
 *
 * Without `toolSurfaces`, this is exactly `registerCadTools(ctx, scope)`.
 */
export function registerCadToolsWithSurfaces(ctx: any, scope?: SurfaceRegisterScope): readonly string[] {
  const captured = new Map<string, LegacyTool>();

  // `registerCadTools` accepts a registration sink instead of us assigning a new
  // `tools` property onto a Cordis context. The latter crosses fiber ownership
  // and fails with "cannot set property tools in multiple fibers".
  registerCadTools(ctx, scope, (definition) => {
    captured.set((definition as { name: string }).name, definition as LegacyTool);
    return () => {};
  });
  const hidden = scope?.hideLegacy === 'all'
    ? new Set(captured.keys())
    : new Set(scope?.hideLegacy ?? []);
  const names = [...captured.keys()].filter((name) => !hidden.has(name));
  for (const [name, definition] of captured) {
    if (!hidden.has(name)) ctx.tools.register(definition);
  }
  // The CAD-owned delivery channel: a surface action, not a global legacy tool.
  // Add it AFTER the global registration pass so `present_delivery` never leaks
  // into the model-facing catalog; the deliver surface reads it from the map.
  registerPresentDelivery(captured, ctx);
  registerDeferDelivery(captured, ctx);
  // The invite is a surface action too: it never becomes a global legacy tool.
  registerInvite(captured, ctx);
  // E0c: read-only evidence closure inspection, also a surface action.
  registerEvidenceInspection(captured, ctx);
  // Legacy tools were already wrapped by `registerCadTools`; the surface-only
  // delivery tools above were not. Wrap the map now so every delegated op
  // carries the session's sandbox policy.
  for (const [name, definition] of captured) {
    const guarded = guardCadToolDefinition(ctx, definition);
    if (guarded !== definition) captured.set(name, guarded as LegacyTool);
  }
  const enabled = new Set(scope?.toolSurfaces ?? []);
  const surfaces = [
    enabled.has('session') ? buildCadSessionSurface(captured) : null,
    enabled.has('part') ? buildCadPartSurface(captured) : null,
    enabled.has('assembly') ? buildCadAssemblySurface(captured) : null,
    enabled.has('check') ? buildCadCheckSurface(captured) : null,
    enabled.has('simulate') ? buildCadSimulateSurface(captured) : null,
    enabled.has('inspect') ? buildCadInspectSurface(captured) : null,
    enabled.has('see') ? buildCadSeeSurface(captured) : null,
    enabled.has('python') ? buildCadPythonSurface(captured) : null,
    enabled.has('deliver') ? buildCadDeliverSurface(captured) : null,
  ].filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  for (const surface of surfaces) {
    ctx.tools.register(withOutputContract(surface as never) as never);
    names.push(surface.name);
    rememberCadToolName(surface.name);
  }
  return names;
}

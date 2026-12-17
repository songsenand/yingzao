// Host half entry: registers the CAD tools (in tools.ts, together with the browser
// routes they serve) and the runtime hooks around them.
//
// The M0 probe endpoints (`cad/echo`, `/api/cad/test.stl`) were removed on 2026-10-23:
// nothing had called them since the panel moved to the real routes, and an unreferenced
// RPC interceptor is a debugging surface nobody is watching (audit FIX-E1).

import { registerCadToolsWithSurfaces } from './register-with-surfaces.ts';
import { applyProtectedImageOffload } from './image-offload.ts';
import { applyCadFsPolicy } from './fs-policy.ts';
import { applyPresetToolScope, type ToolScopeConfig } from './tool-scope.ts';
import { registerKernelPrompt } from './kernel-context.ts';
import { applyBashPythonDefault } from './bash-python.ts';
import { applyDeliveryGate } from './delivery-gate.ts';
import { applyPresentGate } from './present-gate.ts';
import { registerDeliveryRoutes } from './delivery-routes.ts';
import { configureWorkingDirectoryService } from './project.ts';
import { configurePythonRuntime, ensurePythonRuntime, pythonRuntimeMode, recordRuntimeFailure } from './python-runtime.ts';
import { resetPythonWorker } from './python-worker.ts';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'cad-harness';

// `connection` is optional: the headless profile has no web server, so the
// client-facing routes only register when the service exists.
// `workingDirectory` (G5, 2026-10-29): the live-cwd service the stock tools use —
// the project resolver prefers it over the session-header cwd, so the FIRST CAD
// call binds the project the session actually cd'd into.
export const inject = ['tools', 'attachments', 'workingDirectory'];

/**
 * Say it out loud when the CAD skills would be invisible.
 *
 * `presets/cad/preset.patch.yml` is generated, and its `customSkillDirs` entry is an
 * ABSOLUTE path — correct on the machine that ran `scripts/sync-cad-preset.mjs`, wrong
 * after a clone or a move. A wrong path there fails silently: the session gets the CAD
 * tools but no CAD skill, which is the "零打扰 ≠ 零提示" case (HARNESS §11.7) — the
 * capability is missing and nothing says so. This warns with the fix command instead.
 */
function warnIfSkillRootIsStale(ctx: any): void {
  try {
    const here = realpathSync(fileURLToPath(new URL('../../skills', import.meta.url)));
    const presetPath = fileURLToPath(new URL('../../presets/cad/preset.patch.yml', import.meta.url));
    if (!existsSync(presetPath)) return;
    const match = /customSkillDirs:\s*\n\s*-\s*(\S+)/.exec(readFileSync(presetPath, 'utf8'));
    const configured = match?.[1];
    if (!configured || !existsSync(configured) || realpathSync(configured) !== here) {
      ctx.logger?.warn?.(
        `cad-harness: the CAD preset's skill root (${configured ?? '(none)'}) does not point at this ` +
        `checkout (${here}) — CAD sessions will get the tools but NOT the skill. ` +
        'Fix: node scripts/sync-cad-preset.mjs',
      );
    }
  } catch { /* a warning must never break activation */ }
}

export function apply(ctx: any, config: ToolScopeConfig = {}) {
  // G5: hand the injected live-cwd service to the project resolver. Absent on
  // exotic deployments — the resolver then falls back to the session header,
  // exactly as before this fix.
  configureWorkingDirectoryService(ctx?.workingDirectory);
  // The assembly contract has one writer. Register the generic-fs refusal before
  // the tools so write/edit/apply_patch cannot produce an unsealed contract.
  applyCadFsPolicy(ctx);
  const cadTools = [...registerCadToolsWithSurfaces(ctx, config)];
  applyDeliveryGate(ctx);
  applyPresentGate(ctx);
  // `connection` is optional and deliberately NOT in `inject` (see the comment
  // above the inject list): on a strict Cordis (0.2.1-rc.2) reading an uninjected
  // service throws "cannot get property connection without inject" and the whole
  // plugin fails to activate. reflect.get() reads it without that requirement.
  registerDeliveryRoutes(ctx);
  warnIfSkillRootIsStale(ctx);

  // The bundled Python runtime (DECISION-LOG 2026-10-08). The mode comes from
  // the profile patch and is overridden by DSH_CAD_PYTHON. Default 'auto' costs
  // nothing at startup and installs on the first run_python call; 'eager' is the
  // opt-in for deployments that would rather pay the one-time download now than
  // during a session. Nothing here blocks plugin activation.
  configurePythonRuntime({ mode: config?.pythonRuntime });
  if (pythonRuntimeMode() === 'eager') {
    void ensurePythonRuntime({ onProgress: (message) => ctx.logger?.info?.(`cad-harness: python runtime: ${message}`) })
      .catch((error) => recordRuntimeFailure(error, { onProgress: (message) => ctx.logger?.warn?.(`cad-harness: ${message}`) }));
  }

  // The resident worker is a CHILD PROCESS, so it has to be stopped on unload:
  // otherwise a disposed harness leaves a Python interpreter holding the event
  // loop (measured — an un-stopped worker keeps even a plain script alive
  // forever). Registered before the web-only block below so headless runs get it
  // too.
  ctx.effect(() => () => resetPythonWorker());

  // Keep the CAD catalog out of sessions that did not ask for it (see
  // tool-scope.ts for the measurement and for the adoption cost).
  if (config?.toolScope === 'preset') applyPresetToolScope(ctx, cadTools, config);

  // Push the effective kernel into every CAD session's prompt. Pull-only
  // `cad_session info` is too late for a model that has already chosen
  // scadCode vs code; this is the authoring preflight, stated once per session.
  registerKernelPrompt(ctx, config);

  // Make the provisioned CAD Python the default for bash in cad sessions:
  // PATH is augmented per execution, never via process.env. Standard sessions
  // and unbound shells keep their original PATH (see bash-python.ts).
  applyBashPythonDefault(ctx, config);

  // Image policy (DESIGN §16–17): NO route-level budget is applied —
  // standard-mode sessions run on dsh factory defaults. The 造物 preset's
  // 24-image window is enforced per session by the preset-aware offload
  // executor, which also replaces the stock executor (cordis.patch.yml).
  applyProtectedImageOffload(ctx);

  // Browser-facing routes only when a web connection exists (headless has none).
  // reflect.get() reads the service without the inject requirement.
  const connection = ctx.reflect.get('connection');
  if (!connection) return;

}

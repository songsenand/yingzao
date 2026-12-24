// Per-call policy gate for the CAD tool surface.
//
// The bug this closes: a `read-only` session could still call `cad_part
// generate` (or `cad_assembly write`, a check/simulation, ...). The stock
// `write`/`bash` tools honoured `ctx.sandboxPolicy`, but the CAD plugin's tools
// wrote straight through `node:fs`. Every CAD tool is now wrapped so the
// session's policy is resolved before the body runs. Read-only denies project
// mutations; workspace-write additionally requires the project to sit inside
// the session's writable roots. `danger-full-access` stays unrestricted.
//
// The classification is deliberately conservative: an action not known to be
// read-only is treated as a project write. New actions therefore fail closed in
// read-only mode until someone classifies them.

import { isAbsolute, join } from 'node:path';
import { liveCwdOf, resolveProjectCwd } from './project.ts';
import {
  cadPathWritable, withCadSandbox, type CadSandboxPolicy,
} from './sandbox-context.ts';

export type CadActionMutation = 'none' | 'host' | 'project' | 'unsandboxed';

export interface CadToolCall {
  tool: string;
  surface?: string;
  action?: string;
  args: unknown;
}

function objectOf(args: unknown): Record<string, unknown> {
  return args && typeof args === 'object' ? args as Record<string, unknown> : {};
}

/**
 * What an action can write.
 *
 * - `none`: no file write (pure read / compute).
 * - `host`: plugin-owned host state (session binding, attention pins, the
 *   attachment store, a render cache). Allowed in read-only.
 * - `project`: CAD project data. Denied in read-only and confined to the
 *   workspace in workspace-write.
 * - `unsandboxed`: arbitrary user code or an install (cad_python). Denied in
 *   read-only; in workspace-write it still runs with the user's privileges —
 *   see docs/user/limits.md.
 */
export function cadActionMutation(
  surface: string | undefined,
  action: string | undefined,
  tool: string,
  args: unknown,
): CadActionMutation {
  const a = objectOf(args);
  const s = surface ?? '';
  const act = action ?? '';
  if (s === 'cad_part') {
    if (act === 'library') {
      const op = typeof a.op === 'string' ? a.op.trim() : '';
      return op === 'list' || op === 'get' ? 'none' : 'project';
    }
    return 'project';
  }
  if (s === 'cad_assembly') {
    // `check` writes a run (runAssemblyCheckJob → beginRun); only the search/read
    // actions are pure reads.
    if (act === 'plan_paths' || act === 'suggest') return 'none';
    if (act === 'datums') return Array.isArray(a.datums) && a.datums.length > 0 ? 'project' : 'none';
    return 'project';
  }
  if (s === 'cad_check') return 'project';
  if (s === 'cad_deliver') {
    if (act === 'affected' || act === 'plan' || act === 'evidence') return 'none';
    if (act === 'invite') return 'host';
    return 'project';
  }
  if (s === 'cad_inspect') {
    if (act === 'features' || act === 'versions' || act === 'attention' || act === 'hotspots') return 'none';
    return 'project';
  }
  if (s === 'cad_python') {
    if (act === 'runtime') {
      const runtimeAction = typeof a.action === 'string' ? a.action.trim() : 'status';
      return runtimeAction === 'status' ? 'none' : 'unsandboxed';
    }
    return 'unsandboxed';
  }
  if (s === 'cad_see') {
    if (act === 'reference' || act === 'render' || act === 'assembly') return 'host';
    return 'project';
  }
  if (s === 'cad_session') {
    if (act === 'info') return 'none';
    if (act === 'bind') return 'host';
    if (act === 'agreement') {
      const op = typeof a.op === 'string' ? a.op.trim() : '';
      return op === 'show' || op === 'check' ? 'none' : 'project';
    }
    return 'project';
  }
  if (s === 'cad_simulate') return 'project';
  // Surface-less legacy tools (none in production today) fail closed except
  // for the two plugin-state actions that predate the surfaces.
  if (tool === 'raise_attention') return 'host';
  if (tool === 'inspect_evidence') return 'none';
  return 'project';
}

/**
 * Resolve the calling session's sandbox policy. No session (HTTP route,
 * maintenance script, test) or no policy service (headless/minimal composition)
 * means there is nothing to enforce here.
 */
export function cadSandboxPolicyOf(ctx: unknown, exec: unknown): CadSandboxPolicy | undefined {
  const session = (exec as { agent?: { session?: unknown } } | undefined)?.agent?.session;
  if (!session) return undefined;
  let service: unknown;
  try {
    service = (ctx as { reflect?: { get?: (key: string) => unknown } } | undefined)?.reflect?.get?.('sandboxPolicy');
  } catch {
    service = undefined;
  }
  const resolver = service as { resolve?: (request: { session: unknown }) => unknown } | undefined;
  if (!resolver || typeof resolver.resolve !== 'function') return undefined;
  const policy = resolver.resolve({ session }) as Partial<CadSandboxPolicy> | undefined;
  if (!policy || typeof policy.mode !== 'string' || typeof policy.workspaceRoot !== 'string') return undefined;
  return {
    mode: policy.mode,
    workspaceRoot: policy.workspaceRoot,
    ...(Array.isArray(policy.additionalWritableRoots)
      ? { additionalWritableRoots: policy.additionalWritableRoots }
      : {}),
  };
}

function callLabel(call: CadToolCall): string {
  return call.surface && call.action ? `${call.surface}.${call.action}` : call.tool;
}

/**
 * The project directory a mutating action will write to. `init`/`kernel` can
 * name an explicit directory; every other project action uses the session's
 * selected/bound project.
 */
async function projectWriteTarget(exec: unknown, call: CadToolCall): Promise<string | undefined> {
  const a = objectOf(call.args);
  if (call.surface === 'cad_session' && (call.action === 'init' || call.action === 'kernel')) {
    const dir = typeof a.dir === 'string' ? a.dir.trim() : '';
    if (dir) {
      const live = await liveCwdOf(exec);
      return isAbsolute(dir) ? dir : join(live ?? process.cwd(), dir);
    }
    if (call.action === 'init') return undefined; // the tool reports the missing argument
  }
  const resolved = await resolveProjectCwd(exec, { bind: false });
  return resolved.cwd;
}

/** Refuse one tool call the active session policy does not permit. */
export async function assertCadToolAllowed(
  policy: CadSandboxPolicy | undefined,
  exec: unknown,
  call: CadToolCall,
): Promise<void> {
  if (!policy) return;
  const mutation = cadActionMutation(call.surface, call.action, call.tool, call.args);
  if (mutation === 'none' || mutation === 'host') return;
  if (policy.mode === 'danger-full-access') return;
  const label = callLabel(call);
  if (policy.mode !== 'workspace-write') {
    const what = mutation === 'unsandboxed'
      ? `${label} runs code that can write files`
      : `${label} would write to the CAD project`;
    throw new Error(
      `[sandbox: ${policy.mode}] ${what}. This session is not writable; ` +
      'switch the session permission to "workspace-write" before changing the model.',
    );
  }
  // cad_python is a host subprocess; the plugin has no per-call OS confinement
  // for it. Read-only still blocks it; workspace-write keeps the documented
  // full-privilege behaviour (docs/user/limits.md).
  if (mutation === 'unsandboxed') return;
  const target = await projectWriteTarget(exec, call);
  if (target === undefined || cadPathWritable(target, policy)) return;
  const roots = [policy.workspaceRoot, ...(policy.additionalWritableRoots ?? [])].join(', ');
  throw new Error(
    `[sandbox: workspace-write] ${label} would write to ${target}, outside this session's writable workspace (${roots}). ` +
    'Move or select the project inside the workspace, or switch the session permission.',
  );
}

const GUARDED = Symbol.for('dsh-cad-harness.sandbox-guarded');
const OUTPUT_CHECKED = Symbol.for('dsh-cad-harness.outputChecked');

/**
 * Wrap one tool definition so its body runs under the session's sandbox policy.
 * Legacy tools and surface-only tools pass through here; surface actions
 * delegate to the wrapped tools. The symbol keeps the wrapper idempotent when
 * a definition is re-registered.
 */
export function guardCadToolDefinition(ctx: unknown, definition: unknown): unknown {
  if (!definition || typeof definition !== 'object') return definition;
  const def = definition as {
    name?: string;
    surface?: { id?: string; action?: string };
    execute?: (args: unknown, exec: unknown) => unknown;
    [GUARDED]?: boolean;
  };
  if (def[GUARDED] || typeof def.execute !== 'function') return definition;
  const execute = def.execute;
  const surface = def.surface;
  const wrappedExecute = async (args: unknown, exec: unknown) => {
    const policy = cadSandboxPolicyOf(ctx, exec);
    return withCadSandbox(policy, async () => {
      await assertCadToolAllowed(policy, exec, {
        tool: def.name ?? '',
        surface: surface?.id,
        action: surface?.action,
        args,
      });
      return execute(args, exec);
    });
  };
  // `accept-tool-output` proves the output contract is installed by looking for
  // this marker on the registered execute. Our wrapper sits outside that guard,
  // so carry the marker forward instead of hiding it.
  if (Object.hasOwn(execute as object, OUTPUT_CHECKED)) {
    Object.defineProperty(wrappedExecute, OUTPUT_CHECKED, { value: true });
  }
  const wrapped = {
    ...def,
    execute: wrappedExecute,
  };
  Object.defineProperty(wrapped, GUARDED, { value: true, enumerable: false });
  return wrapped;
}

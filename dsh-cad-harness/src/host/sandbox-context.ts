// Session-scoped sandbox context for CAD tool calls.
//
// DSH's sandbox modes are enforced by the stock file/shell tools, which resolve
// `ctx.sandboxPolicy` per call. CAD tools write through the plugin's own stores
// (`node:fs`), so they must carry the same policy explicitly. The tool wrapper
// resolves the session policy once and runs the call inside this ALS; central
// writers can then refuse a project write without threading a session through
// every store call.
//
// The context is deliberately narrower than the DSH sandbox: it governs CAD
// *project* data (`cad-data/`, `assembly/`, `agreement.json`, ...). Host-owned
// state such as the session binding, attention pins and attachment store is not
// project data and stays writable so a read-only session can still select and
// inspect a project.

import { AsyncLocalStorage } from 'node:async_hooks';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** The subset of `SandboxExecutionPolicy` the CAD plugin consumes. */
export interface CadSandboxPolicy {
  mode: string;
  workspaceRoot: string;
  additionalWritableRoots?: readonly string[];
}

const scope = new AsyncLocalStorage<CadSandboxPolicy | undefined>();

/** Run one tool call under its resolved session policy. */
export function withCadSandbox<T>(policy: CadSandboxPolicy | undefined, fn: () => T): T {
  return scope.run(policy, fn);
}

/** The policy active for the current tool call, if any. */
export function currentCadSandboxPolicy(): CadSandboxPolicy | undefined {
  return scope.getStore();
}

/** True when the active tool call is under `read-only`. */
export function isReadOnlyCadSandbox(): boolean {
  return scope.getStore()?.mode === 'read-only';
}

function canonicalPath(path: string): string {
  try { return realpathSync(path); } catch { return resolve(path); }
}

function isWithin(target: string, root: string): boolean {
  const rel = relative(canonicalPath(root), canonicalPath(target));
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

/**
 * True when the active policy permits a write at `path`. With no policy context
 * (HTTP routes, maintenance scripts, tests) the answer is yes: the policy is a
 * tool-call boundary, not a global filesystem jail.
 */
export function cadPathWritable(
  path: string,
  policy: CadSandboxPolicy | undefined = scope.getStore(),
): boolean {
  if (!policy) return true;
  if (policy.mode === 'danger-full-access') return true;
  if (policy.mode !== 'workspace-write') return false;
  return [policy.workspaceRoot, ...(policy.additionalWritableRoots ?? [])]
    .some((root) => isWithin(path, root));
}

/**
 * Refuse a project write that the session's sandbox does not permit. Central
 * writers call this as defence in depth behind the per-tool guard; callers
 * outside a tool call (no policy context) remain unrestricted.
 */
export function assertCadProjectWrite(path: string, operation: string): void {
  const policy = scope.getStore();
  if (!policy) return;
  if (cadPathWritable(path, policy)) return;
  const roots = [policy.workspaceRoot, ...(policy.additionalWritableRoots ?? [])].join(', ');
  if (policy.mode === 'workspace-write') {
    throw new Error(
      `[sandbox: workspace-write] ${operation} would write to ${path}, outside this session's writable workspace (${roots}). ` +
      'Move or select the project inside the workspace, or switch the session permission.',
    );
  }
  throw new Error(
    `[sandbox: ${policy.mode}] ${operation} would write to the CAD project (${path}). ` +
    'This session is not writable; switch the session permission to "workspace-write" before changing the model.',
  );
}

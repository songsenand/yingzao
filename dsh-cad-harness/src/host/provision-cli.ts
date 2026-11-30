// The host-side half of `dsh-cad-provision`: the Python runtime and the
// CadQuery pack. OpenSCAD provisioning stays in `scripts/provision-openscad.mjs`
// (plain JS, no `src/` import) and `scripts/provision.mjs` orchestrates both.
//
// WHY A BUNDLE. The published package does not ship `src/`, so a shipped
// `scripts/*.mjs` cannot import `python-runtime.ts`. This entry is bundled to
// `lib/provision.js` by esbuild (same pattern as `lib/verify.js`) and the
// orchestrator imports THAT.
//
// WHY INSTALL AND SELECT ARE SEPARATE. `--cadquery` installs the pack; it does
// not switch the authoring kernel. A pack appearing on disk must never change
// the language a project writes in; `--select` is the explicit opt-in.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  CADQUERY_PACKAGES,
  cadqueryPackRoot,
  cadqueryPackStatus,
  type CadQueryPackStatus,
} from './cadquery-pack.ts';
import {
  ensurePythonRuntime,
  pythonRuntimeStatus,
  pythonRuntimeMode,
  type PythonRuntimeMode,
  type PythonRuntimePaths,
  type PythonRuntimeStatus,
} from './python-runtime.ts';
import { readBackendConfig, writeBackendConfig } from './backend.ts';
import { PIP_INDEXES } from './python-lock.ts';

export type Progress = (message: string) => void;

export interface PythonEnsureOptions {
  /** `auto` or `system`; `off` refuses. */
  mode?: PythonRuntimeMode;
  /** A local, hash-verified PBS archive (`--from-python`). */
  archive?: string;
  onProgress?: Progress;
}

export interface CadQueryEnsureOptions {
  force?: boolean;
  /** Switch the authoring kernel after a successful install. */
  select?: boolean;
  onProgress?: Progress;
}

export interface CadQueryInstallResult {
  ok: boolean;
  root: string;
  version: string | null;
  selected: boolean;
  packages: number;
}

/** Point the runtime at the requested source before it reads the env. */
function applyPythonMode(mode?: PythonRuntimeMode): void {
  if (mode) process.env.DSH_CAD_PYTHON = mode;
}

export function pythonStatus(): Promise<PythonRuntimeStatus> {
  return pythonRuntimeStatus();
}

export function cadqueryStatus(): Promise<CadQueryPackStatus> {
  return cadqueryPackStatus();
}

/**
 * Make the Python runtime ready under the current mode. A `system` request is
 * honoured or refused by the runtime (exactly CPython 3.13); it never falls
 * back silently to the bundled interpreter — an explicit choice must not be
 * rotated under the user.
 */
export async function ensurePython(options: PythonEnsureOptions = {}): Promise<PythonRuntimePaths> {
  applyPythonMode(options.mode);
  if (options.archive) process.env.DSH_CAD_PYTHON_ARCHIVE = options.archive;
  const mode = pythonRuntimeMode();
  if (mode === 'off') throw new Error('the Python runtime is disabled (DSH_CAD_PYTHON=off)');
  const paths = await ensurePythonRuntime({ onProgress: options.onProgress });
  const status = await pythonRuntimeStatus();
  if (status.state !== 'ready') {
    throw new Error(`the Python runtime did not become ready: ${status.state}${status.error ? ` — ${status.error}` : ''}`);
  }
  return paths;
}

interface SpawnResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(
  command: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; timeoutMs?: number; onLine?: (line: string) => void } = {},
): Promise<SpawnResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, { env: options.env ?? process.env });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs ?? 30 * 60 * 1000);
    const feed = (chunk: Buffer, sink: 'out' | 'err') => {
      const text = chunk.toString('utf8');
      if (sink === 'out') stdout += text;
      else stderr += text;
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) options.onLine?.(line.trim().slice(0, 240));
      }
    };
    child.stdout?.on('data', (chunk: Buffer) => feed(chunk, 'out'));
    child.stderr?.on('data', (chunk: Buffer) => feed(chunk, 'err'));
    child.once('error', (error) => {
      clearTimeout(timer);
      resolvePromise({ code: -1, stdout, stderr: `${stderr}\n${error.message}` });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (timedOut) stderr += `\ncommand timed out after ${options.timeoutMs ?? 30 * 60 * 1000}ms`;
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  });
}

/**
 * Install the pack into a staging directory, verify that it imports, then move
 * it into place. A `pip --target` run that dies halfway leaves a directory that
 * LOOKS installed (cadquery/__init__.py exists) but cannot import — that state
 * is how a "ready" capability turns into a runtime surprise.
 */
export async function ensureCadquery(options: CadQueryEnsureOptions = {}): Promise<CadQueryInstallResult> {
  const progress = options.onProgress ?? (() => {});
  const before = await cadqueryPackStatus();
  if (before.installed && !options.force) {
    progress(`CadQuery pack already installed at ${before.root}${before.version ? ` (${before.version})` : ''}`);
    // `--select` is about the kernel, not the install: a warm pack must still
    // honour an explicit switch.
    let selected = false;
    if (options.select) {
      const { config } = readBackendConfig();
      writeBackendConfig({ ...config, kernel: 'cadquery' });
      selected = true;
    }
    return { ok: true, root: before.root, version: before.version, selected, packages: CADQUERY_PACKAGES.length };
  }

  const runtime = await ensurePython({ onProgress: progress });
  const root = cadqueryPackRoot();
  const staging = join(dirname(root), `.${basenameSafe(root)}.tmp-${process.pid}-${Date.now()}`);
  await mkdir(dirname(staging), { recursive: true });
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });

  const explicitIndex = process.env.DSH_CAD_PYTHON_INDEX_URL?.trim();
  const indexes = explicitIndex ? [explicitIndex] : [...PIP_INDEXES];
  let installed = false;
  const failures: string[] = [];
  try {
    for (const index of indexes) {
      progress(`installing ${CADQUERY_PACKAGES.length} pinned wheel(s) from ${hostOf(index)}`);
      const result = await run(runtime.venvPython, [
        '-m', 'pip', 'install',
        '--target', staging,
        '--no-deps',
        '--disable-pip-version-check',
        '--no-input',
        '--index-url', index,
        ...CADQUERY_PACKAGES,
      ], {
        timeoutMs: 45 * 60 * 1000,
        onLine: (line) => progress(`pip: ${line}`),
      });
      if (result.code === 0) { installed = true; break; }
      failures.push(`${hostOf(index)}: ${result.stderr.trim().split('\n').slice(-2).join(' | ') || `exit ${result.code}`}`);
    }
    if (!installed) throw new Error(`pip install failed — ${failures.join('; ')}`);

    const probe = await run(runtime.venvPython, ['-c', 'import cadquery; print(cadquery.__version__)'], {
      env: { ...process.env, PYTHONPATH: staging },
      timeoutMs: 180 * 1000,
    });
    if (probe.code !== 0) {
      throw new Error(`the pack installed but cannot import: ${(probe.stderr || probe.stdout).trim().split('\n').slice(-3).join(' | ')}`);
    }
    const version = probe.stdout.trim().split('\n').pop() ?? null;

    // Move into place only after the import check. Keep the old pack until the
    // new one is renamed in, so a failure never leaves the user with neither.
    const old = `${root}.old-${process.pid}-${Date.now()}`;
    if (existsSync(root)) await rename(root, old);
    try {
      await rename(staging, root);
    } catch (error) {
      if (existsSync(old)) await rename(old, root);
      throw error;
    }
    await rm(old, { recursive: true, force: true }).catch(() => {});

    let selected = false;
    if (options.select) {
      const { config } = readBackendConfig();
      writeBackendConfig({ ...config, kernel: 'cadquery' });
      selected = true;
    }
    progress(`CadQuery pack ready at ${root}${version ? ` (${version})` : ''}`);
    return { ok: true, root, version, selected, packages: CADQUERY_PACKAGES.length };
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function hostOf(index: string): string {
  try { return new URL(index).host; } catch { return index; }
}

function basenameSafe(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? 'cadquery';
}

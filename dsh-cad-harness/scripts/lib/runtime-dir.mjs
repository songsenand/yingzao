// Where is the pinned Python runtime?
//
// Acceptance scripts used to hard-code `<checkout>/.tmp-measure-runtime`. That
// works on a developer machine that ran `scripts/provision-python.mjs --dest`
// there, and fails everywhere else: CI materializes the runtime into
// `$DSH_HOME/cad/runtime` (see the "Materialize the bundled Python runtime"
// step), so every `.tmp-measure-runtime` check exited 2 in a clean checkout.
//
// Resolution order — first candidate whose venv exists wins:
//   1. an explicit `--runtime <dir>` (a caller that wants a specific payload)
//   2. `DSH_CAD_PYTHON_ROOT` (the same override the plugin itself honours)
//   3. `<checkout>/.tmp-measure-runtime` (developer machines)
//   4. `$DSH_HOME/cad/runtime` (where `dsh-cad-setup` and CI put it;
//      `DSH_HOME` defaults to `~/.dsh`)
//
// When none exists the first candidate is returned, so the caller's own
// "no venv python at …" message still names the place it looked first. A
// script that requires the runtime keeps its `existsSync` check and exit code;
// this helper only decides WHERE to look, never whether it is acceptable.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function venvPython(dir) {
  return process.platform === 'win32'
    ? join(dir, 'venv', 'Scripts', 'python.exe')
    : join(dir, 'venv', 'bin', 'python');
}

export function runtimeCandidates(repoRoot, explicit) {
  const env = process.env.DSH_CAD_PYTHON_ROOT?.trim();
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
  return [explicit, env, join(repoRoot, '.tmp-measure-runtime'), join(dshHome, 'cad', 'runtime')]
    .filter(Boolean)
    .map((dir) => resolve(dir));
}

/** The runtime directory to use; see the order above. */
export function resolveRuntimeDir(repoRoot, explicit) {
  const candidates = runtimeCandidates(repoRoot, explicit);
  return candidates.find((dir) => existsSync(venvPython(dir))) ?? candidates[0];
}

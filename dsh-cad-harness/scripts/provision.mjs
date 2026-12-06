#!/usr/bin/env node
// dsh-cad-provision — the one installer for every piece the plugin needs.
//
//   dsh-cad-provision                     # OpenSCAD only (back-compat default)
//   dsh-cad-provision --openscad          # explicit
//   dsh-cad-provision --python            # bundled Python runtime (PBS)
//   dsh-cad-provision --python=system     # existing CPython 3.13 (no download)
//   dsh-cad-provision --python=off        # refuse the runtime
//   dsh-cad-provision --cadquery          # CadQuery pack (needs the runtime)
//   dsh-cad-provision --all               # OpenSCAD + Python + CadQuery
//   dsh-cad-provision --check --json      # report every requested piece, no writes
//
// Installation and selection are separate: `--cadquery` installs the pack, and
// only `--select` switches the authoring kernel. A pack appearing on disk must
// never silently change the language a project writes in.
//
// The OpenSCAD half lives in `provision-openscad.mjs` (plain JS); the Python and
// CadQuery halves live in `lib/provision.js`, which esbuild builds from
// `src/host/provision-cli.ts` because the published package ships no `src/`.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OPENSCAD = join(HERE, 'provision-openscad.mjs');
const BUNDLE = join(HERE, '..', 'lib', 'provision.js');

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};
const json = has('--json');
const check = has('--check');
const force = has('--force');

if (has('--help') || has('-h')) {
  console.log(`usage: dsh-cad-provision [options]

  --openscad[=auto|official|mirror|system|off]  OpenSCAD (default; 2025.06+)
  --python[=auto|system|off]                   Python runtime (default auto: PBS)
  --cadquery                                   CadQuery pack (requires the runtime)
  --all                                        OpenSCAD + Python + CadQuery
  --check                                      report status; never download/write
  --json                                       machine-readable output
  --select                                     with --cadquery: switch kernel on success
  --force                                      reinstall even when already usable
  --source auto|official|mirror                OpenSCAD download source
  --from <file>                                local OpenSCAD archive (offline)
  --from-python <file>                         local PBS archive (sha256-checked, offline)
  --allow-unverified                           accept a local OpenSCAD archive not pinned
  --dry-run                                    print the OpenSCAD sources, download nothing

Exit: 0 all requested pieces ready · 1 something missing/failed · 2 usage`);
  process.exit(0);
}

function fail(message) {
  console.error(`dsh-cad-provision: ${message}`);
  process.exit(2);
}

function parsePythonMode() {
  const eq = argv.find((a) => a.startsWith('--python='));
  if (eq) {
    const mode = eq.slice('--python='.length);
    if (!['auto', 'system', 'off'].includes(mode)) fail(`unknown --python ${mode} (use auto|system|off)`);
    return mode;
  }
  const i = argv.indexOf('--python');
  if (i < 0) return null;
  const next = argv[i + 1];
  if (!next || next.startsWith('--')) return 'auto';
  if (!['auto', 'system', 'off'].includes(next)) fail(`unknown --python ${next} (use auto|system|off)`);
  return next;
}

const pythonMode = parsePythonMode();
const openscadFlag = argv.find((a) => a.startsWith('--openscad='));
const openscadMode = openscadFlag ? openscadFlag.slice('--openscad='.length) : (has('--openscad') ? 'auto' : null);
if (openscadMode !== null && !['auto', 'official', 'mirror', 'system', 'off'].includes(openscadMode)) {
  fail(`unknown --openscad ${openscadMode} (use auto|official|mirror|system|off)`);
}

if (has('--cadquery') && pythonMode === 'off') {
  fail('--cadquery needs the Python runtime; drop --python=off or install the pack with --python=auto');
}

const wantAll = has('--all');
const wantOpenScad = wantAll || openscadMode !== null || (!pythonMode && !has('--cadquery'));
const wantPython = wantAll || pythonMode !== null;
const wantCadquery = wantAll || has('--cadquery');
const pyMode = pythonMode ?? 'auto';

/** Run the OpenSCAD installer and normalize its JSON. */
function runOpenScad() {
  const args = [OPENSCAD, '--json'];
  const source = openscadMode && ['auto', 'official', 'mirror'].includes(openscadMode)
    ? openscadMode
    : valueOf('--source');
  if (source) args.push('--source', source);
  const from = valueOf('--from');
  if (from) args.push('--from', resolve(from));
  if (check) args.push('--check');
  if (force) args.push('--force');
  if (has('--dry-run')) args.push('--dry-run');
  if (has('--allow-unverified')) args.push('--allow-unverified');
  if (openscadMode === 'system') {
    // System-only: probe with --check; a missing version is a report, never a download.
    args.push('--check');
  }
  if (openscadMode === 'off') return Promise.resolve({ skipped: true, ok: true });

  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.once('error', (error) => resolvePromise({ ok: false, reason: error.message }));
    child.once('close', (code) => {
      let parsed = null;
      try { parsed = JSON.parse(stdout); } catch { /* human text below */ }
      if (parsed) {
        resolvePromise({ ...parsed, ok: Boolean(parsed.ok ?? (code === 0)) });
        return;
      }
      resolvePromise({ ok: code === 0, reason: (stderr || stdout).trim().split('\n').slice(-2).join(' | ') || `exit ${code}` });
    });
  });
}

async function loadBundle() {
  if (!existsSync(BUNDLE)) {
    throw new Error(`lib/provision.js is missing — run \`npm run build\` in the plugin package (or reinstall the published tarball)`);
  }
  // Windows: a bare `D:\...` path is not an ESM specifier — the loader rejects
  // the `d:` "scheme". The bundle always loads through a file:// URL.
  return await import(pathToFileURL(BUNDLE).href);
}

async function main() {
  const out = { ok: true };
  const progress = (message) => { if (!json) console.error(`[cad-provision] ${message}`); };

  if (wantOpenScad) {
    const result = await runOpenScad();
    out.openscad = result;
    if (!result.ok && !result.skipped) out.ok = false;
  }

  let bundle = null;
  if (wantPython || wantCadquery) {
    bundle = await loadBundle();
  }

  if (wantPython) {
    if (pyMode === 'off') {
      out.python = { state: 'disabled', mode: 'off', ok: true, skipped: true };
    } else if (check) {
      const status = await bundle.pythonStatus();
      // A status line, not a dump: the overlay can hold a gigabyte of the
      // user's own packages and none of that answers "is the runtime ready".
      out.python = {
        state: status.state,
        mode: status.mode,
        pythonVersion: status.pythonVersion,
        root: status.root,
        source: status.source,
        interpreter: status.interpreter,
        venvPython: status.venvPython,
        error: status.error,
        ok: status.state === 'ready',
      };
      if (status.state !== 'ready') out.ok = false;
    } else {
      try {
        const paths = await bundle.ensurePython({
          mode: pyMode,
          archive: valueOf('--from-python'),
          onProgress: progress,
        });
        out.python = { ...paths, state: 'ready', ok: true };
      } catch (error) {
        out.python = { ok: false, reason: String(error?.message ?? error) };
        out.ok = false;
      }
    }
  }

  if (wantCadquery) {
    const select = has('--select');
    if (check) {
      const status = await bundle.cadqueryStatus();
      out.cadquery = { ...status, selected: false, ok: status.installed };
      if (!status.installed) out.ok = false;
    } else {
      try {
        const result = await bundle.ensureCadquery({ force, select, onProgress: progress });
        out.cadquery = { ...result, ok: true };
      } catch (error) {
        out.cadquery = { ok: false, reason: String(error?.message ?? error) };
        out.ok = false;
      }
    }
  }

  if (json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    renderHuman(out);
  }
  process.exit(out.ok ? 0 : 1);
}

function renderHuman(out) {
  if (out.openscad) {
    const o = out.openscad;
    if (o.skipped) console.log('OpenSCAD: skipped (--openscad=off)');
    else if (o.ok) console.log(`OpenSCAD: ready — ${o.bin ?? o.root ?? ''}${o.version ? ` (${o.version})` : ''}`);
    else console.log(`OpenSCAD: NOT ready — ${o.reason ?? 'unknown'}`);
  }
  if (out.python) {
    const p = out.python;
    if (p.ok) console.log(`Python: ${p.state} — ${p.pythonVersion} at ${p.root} (${p.source ?? p.mode})`);
    else console.log(`Python: NOT ready — ${p.reason ?? p.error ?? p.state}`);
  }
  if (out.cadquery) {
    const c = out.cadquery;
    if (c.ok) console.log(`CadQuery: installed — ${c.root}${c.version ? ` (${c.version})` : ''}${c.selected ? ' · kernel switched to cadquery' : ''}`);
    else console.log(`CadQuery: NOT installed — ${c.reason ?? ((c.issues ?? []).join('; ') || 'unknown')}`);
  }
  if (!out.ok) console.log('\nread the lines above; `npx dsh-cad-doctor --json` has the full state');
}

main().catch((error) => {
  console.error(`dsh-cad-provision: ${String(error?.message ?? error)}`);
  process.exit(1);
});

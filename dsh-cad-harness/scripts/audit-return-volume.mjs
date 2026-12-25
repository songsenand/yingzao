#!/usr/bin/env node
// P0 of the context-governance plan (DECISION-LOG 2026-11-30): measure what the
// tools actually put into the model's context, without changing any behaviour.
//
// WHAT THIS IS NOT: it is not a token meter. It counts CHARACTERS of tool result
// text and the number of image parts; it does not price images, reasoning, the
// system prompt, or the tool catalog. Those are DSH's measurements (and the old
// 2026-10-20 percentages are historical — see the decision entry). This script
// answers one narrower question that only the plugin can answer:
//
//   across real sessions, which of OUR tool returns dominate the text that the
//   model re-reads every step?
//
// The re-read weighting is the point. A 49k-character report produced at step 10
// of a 180-step session is not "49k tokens"; it is re-read in every later step,
// so its cost is ~49k × 170. That multiplier is why the raw "total chars" column
// understates the problem; both columns are printed.
//
// Usage:
//   node scripts/audit-return-volume.mjs --filter ToyMarker --limit 3
//   node scripts/audit-return-volume.mjs --session ~/.dsh/sessions/.../session.v4.jsonl.zstd
//   node scripts/audit-return-volume.mjs --filter ToyMarker --limit 3 --out docs/dev/RETURN-VOLUME-AUDIT.md
//   node scripts/audit-return-volume.mjs --json
//
// The default discovery is opt-in by path: `--filter` narrows to session dirs
// whose path contains the string (this repo's sessions live under
// `--home-songsenand-Project-ToyMarker--`). `--limit` then takes the LARGEST
// logs by compressed size, because the largest sessions are the ones where the
// problem shows up; a tiny session would only add noise.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = resolve(HERE, '../docs/TOOL-SURFACE-V1.json');

function usage(code = 0) {
  const text = `audit-return-volume — measure tool return text per surface/op (read-only)

Usage:
  node scripts/audit-return-volume.mjs [options]

Options:
  --dir <path>          sessions root (default: $DSH_HOME/sessions or ~/.dsh/sessions)
  --filter <substr>     only session paths containing this string (e.g. ToyMarker)
  --limit <n>           with discovery, take the n largest session logs (default: 3)
  --session <path>      explicit session dir or session.v4.jsonl.zstd (repeatable)
  --min-results <n>     skip sessions with fewer tool results (default: 20)
  --top <n>             rows in the markdown table (default: 60; 0 = all)
  --json                emit JSON instead of markdown
  --out <path>          write the report to a file instead of stdout
  --help                this text

Reading: zstd -dc is required on PATH. The script never writes to a session.
`;
  process.stdout.write(text);
  process.exit(code);
}

function parseArgs(argv) {
  const out = { sessions: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${a}`);
      return v;
    };
    switch (a) {
      case '--dir': out.dir = next(); break;
      case '--filter': out.filter = next(); break;
      case '--limit': out.limit = Number(next()); break;
      case '--session': out.sessions.push(next()); break;
      case '--min-results': out.minResults = Number(next()); break;
      case '--top': out.top = Number(next()); break;
      case '--json': out.json = true; break;
      case '--out': out.out = next(); break;
      case '--help': case '-h': usage(0); break;
      default: throw new Error(`unknown option: ${a}`);
    }
  }
  return out;
}

/** Parse a tool call's `arguments`, which the session log stores as a JSON string. */
function parseArgsField(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

// The model sees 9 facades; a session may still contain legacy names from before
// the 2026-11-26 cutover. Mapping them lets one table compare both generations,
// instead of hiding old sessions behind an "unknown" bucket.
const LEGACY = new Map(Object.entries({
  generate_part: 'cad_part.generate',
  create_part: 'cad_part.create',
  import_part: 'cad_part.import',
  merge_parts: 'cad_part.merge',
  set_part_role: 'cad_part.role',
  retire_part: 'cad_part.retire',
  attach_appearance: 'cad_part.appearance',
  write_assembly: 'cad_assembly.write',
  validate_assembly: 'cad_assembly.validate',
  set_datums: 'cad_assembly.datums',
  suggest_interfaces: 'cad_assembly.suggest',
  check_assembly: 'cad_assembly.check',
  check_printability: 'cad_check.printability',
  check_appearance: 'cad_check.appearance',
  check_sweep: 'cad_check.sweep',
  check_parts: 'cad_check.parts',
  check_sheet2d: 'cad_check.sheet2d',
  check_turning: 'cad_check.turning',
  check_cnc_access: 'cad_check.cnc',
  check_edm_access: 'cad_check.edm',
  simulate_motion: 'cad_simulate.motion',
  simulate_physics: 'cad_simulate.physics',
  simulate_fluid: 'cad_simulate.fluid',
  simulate_lbm: 'cad_simulate.lbm',
  simulate_stress: 'cad_simulate.stress',
  scan_stress_hotspots: 'cad_simulate.hotspots',
  analyze: 'cad_inspect.analyze',
  scan_attention: 'cad_inspect.attention',
  list_features: 'cad_inspect.features',
  measure: 'cad_inspect.measure',
  render_part: 'cad_see.render',
  render_section: 'cad_see.section',
  render_slice: 'cad_see.slice',
  render_assembly: 'cad_see.assembly',
  review_visual: 'cad_see.review',
  recall_reference_image: 'cad_see.reference',
  preflight: 'cad_deliver.preflight',
  deliver: 'cad_deliver.audit',
  delivery_audit: 'cad_deliver.audit',
  pearl_run: 'cad_deliver.pearl',
  affected_checks: 'cad_deliver.affected',
  bind_project: 'cad_session.bind',
  init_project: 'cad_session.init',
  project_info: 'cad_session.info',
  set_project_kernel: 'cad_session.kernel',
  run_python: 'cad_python.run',
  python_runtime: 'cad_python.runtime',
}));

/**
 * The op a result belongs to, or null for a non-CAD tool (bash/read/skill/...).
 *
 * Facade calls carry their op in `args.action`; `help`/`catalog` are kept as
 * their own rows because a large catalog is still context (even though it is not
 * a "default return" in the trim-table sense).
 */
function opOf(name, args) {
  if (typeof name !== 'string' || !name) return null;
  if (name.startsWith('cad_')) {
    const action = typeof args?.action === 'string' && args.action ? args.action : '(no-action)';
    return `${name}.${action}`;
  }
  return LEGACY.get(name) ?? null;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const a = [...values].sort((x, y) => x - y);
  const i = Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))));
  return a[i];
}

function decompress(file) {
  const proc = spawnSync('zstd', ['-dc', '--', file], { maxBuffer: 512 * 1024 * 1024 });
  if (proc.error) {
    throw new Error(`zstd is required to read session logs: ${proc.error.message}`);
  }
  if (proc.status !== 0) {
    throw new Error(`zstd -dc ${file} failed (${proc.status}): ${proc.stderr?.toString().slice(0, 300)}`);
  }
  return proc.stdout.toString('utf8');
}

/**
 * Read one session.
 *
 * `step/start` is the only reliable global clock: the `step` field on events is
 * per-turn and resets at every turn, which would make a turn-6 result look like
 * it entered at step 6 of a 40-step session. Counting step/start gives one
 * monotonic index for the whole session, which is what the re-read weight needs.
 */
function readSession(file) {
  const raw = decompress(file);
  const calls = new Map();
  const records = [];
  let currentStep = 0;
  let totalSteps = 0;

  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const type = event?.type;
    const data = event?.data ?? {};

    if (type === 'step/start') {
      currentStep += 1;
      totalSteps = currentStep;
      continue;
    }
    if (type === 'tool/call') {
      const callId = data.callId;
      if (!callId) continue;
      calls.set(callId, {
        name: data.name,
        args: parseArgsField(data.arguments),
        step: Math.max(1, currentStep),
      });
      continue;
    }
    if (type !== 'tool/result') continue;

    // The session log stores the id on the message (and, in older formats, on the
    // envelope); accept all three so a format change cannot silently turn every
    // row into "unknown".
    const callId = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId;
    const call = calls.get(callId);
    const message = data.message ?? {};
    let chars = 0;
    let images = 0;
    for (const part of message.content ?? []) {
      if (part?.type === 'text') chars += String(part.text ?? '').length;
      else if (part?.type === 'image') images += 1;
    }
    records.push({
      name: call?.name ?? 'unknown',
      args: call?.args ?? {},
      step: call?.step ?? Math.max(1, currentStep),
      chars,
      images,
    });
  }

  return { file, totalSteps: Math.max(1, totalSteps), records };
}

function discover(opts) {
  if (opts.sessions.length) {
    return opts.sessions.map((p) => {
      const path = resolve(p.replace(/^~(?=$|\/)/, homedir()));
      if (existsSync(path) && statSync(path).isDirectory()) {
        const nested = join(path, 'session.v4.jsonl.zstd');
        if (!existsSync(nested)) throw new Error(`no session.v4.jsonl.zstd in ${path}`);
        return nested;
      }
      if (!existsSync(path)) throw new Error(`session not found: ${path}`);
      return path;
    });
  }

  const root = resolve((opts.dir ?? process.env.DSH_HOME ?? join(homedir(), '.dsh', 'sessions'))
    .replace(/^~(?=$|\/)/, homedir()));
  // Accept both `$DSH_HOME/sessions` and `$DSH_HOME` — the docs name the latter.
  const base = basename(root) === 'sessions' ? root : join(root, 'sessions');
  if (!existsSync(base)) throw new Error(`sessions root not found: ${base}`);

  const found = [];
  // Two shapes are in use: `sessions/<project>/<session>/...` (the normal one)
  // and `sessions/<session>/...` (a single-project or older layout). Walk both
  // depths rather than assuming the nesting.
  const visit = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = join(dir, entry.name);
      const nested = join(child, 'session.v4.jsonl.zstd');
      if (existsSync(nested)) {
        if (opts.filter && !child.includes(opts.filter)) continue;
        found.push({ path: nested, size: statSync(nested).size });
        continue;
      }
      if (depth > 1) visit(child, depth - 1);
    }
  };
  visit(base, 2);
  found.sort((a, b) => b.size - a.size);
  return found.slice(0, Math.max(1, opts.limit ?? 3)).map((x) => x.path);
}

function manifestOps() {
  try {
    const doc = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    const ops = [];
    for (const [surface, actions] of Object.entries(doc.surfaces ?? {})) {
      for (const action of actions) ops.push(`${surface}.${action}`);
    }
    return { ops, revision: doc.revision, frozenAt: doc.frozenAt, updatedAt: doc.updatedAt };
  } catch {
    return { ops: [], revision: null, frozenAt: null, updatedAt: null };
  }
}

function aggregate(sessions, allOps) {
  const totals = { steps: 0, toolResults: 0, chars: 0, images: 0, weightedChars: 0 };
  const ops = new Map();
  const nonCad = new Map();
  const sessionRows = [];

  for (const session of sessions) {
    const sessionStart = { file: session.file, steps: session.totalSteps, toolResults: 0, chars: 0, images: 0, weightedChars: 0 };
    const remaining = (step) => Math.max(1, session.totalSteps - step + 1);

    for (const rec of session.records) {
      const weight = remaining(rec.step);
      const weighted = rec.chars * weight;
      sessionStart.toolResults += 1;
      sessionStart.chars += rec.chars;
      sessionStart.images += rec.images;
      sessionStart.weightedChars += weighted;

      const op = opOf(rec.name, rec.args);
      const bucket = op ? ops : nonCad;
      const key = op ?? rec.name;
      const row = bucket.get(key) ?? {
        key, calls: 0, chars: 0, images: 0, weightedChars: 0, samples: [],
        sessions: new Set(),
      };
      row.calls += 1;
      row.chars += rec.chars;
      row.images += rec.images;
      row.weightedChars += weighted;
      row.samples.push(rec.chars);
      row.sessions.add(basename(dirname(session.file)));
      bucket.set(key, row);
    }

    totals.steps += sessionStart.steps;
    totals.toolResults += sessionStart.toolResults;
    totals.chars += sessionStart.chars;
    totals.images += sessionStart.images;
    totals.weightedChars += sessionStart.weightedChars;
    sessionRows.push(sessionStart);
  }

  const known = new Set(allOps);
  const rows = [...ops.values()].map((row) => ({
    ...row,
    p50: percentile(row.samples, 0.5),
    p90: percentile(row.samples, 0.9),
    max: row.samples.length ? Math.max(...row.samples) : 0,
    share: totals.weightedChars ? row.weightedChars / totals.weightedChars : 0,
    inManifest: known.has(row.key),
    sessions: [...row.sessions].sort(),
  }));
  for (const op of allOps) {
    if (!ops.has(op)) {
      rows.push({ key: op, calls: 0, chars: 0, images: 0, weightedChars: 0, samples: [], p50: 0, p90: 0, max: 0, share: 0, inManifest: true, sessions: [] });
    }
  }
  rows.sort((a, b) => (b.calls > 0) - (a.calls > 0) || b.weightedChars - a.weightedChars || b.chars - a.chars || a.key.localeCompare(b.key));

  const nonCadRows = [...nonCad.values()].map((row) => ({
    ...row,
    p50: percentile(row.samples, 0.5),
    p90: percentile(row.samples, 0.9),
    max: row.samples.length ? Math.max(...row.samples) : 0,
    share: totals.weightedChars ? row.weightedChars / totals.weightedChars : 0,
    sessions: [...row.sessions].sort(),
  })).sort((a, b) => b.weightedChars - a.weightedChars || b.chars - a.chars);

  return { totals, sessions: sessionRows, ops: rows, nonCad: nonCadRows };
}

function n(x) { return Number(x || 0).toLocaleString('en-US'); }

function markdown(report, meta) {
  const lines = [];
  lines.push('# Return volume audit (P0)');
  lines.push('');
  lines.push(`Generated: ${meta.generatedAt}`);
  lines.push('');
  lines.push('> **What this measures.** Characters of tool-result text and image parts, per surface/op,');
  lines.push('> across real session logs. It is **not** a token meter: it does not price images, reasoning,');
  lines.push('> the system prompt, or the tool catalog. `weighted` multiplies each result by the number of');
  lines.push('> later steps that re-read it, which is the cost that actually dilutes attention.');
  lines.push('');
  lines.push(`Surface manifest: revision ${meta.revision ?? '?'} (frozen ${meta.frozenAt ?? '?'}, updated ${meta.updatedAt ?? '?'}), ${meta.manifestOps} ops.`);
  lines.push('');
  lines.push('## Sessions');
  lines.push('');
  lines.push('| session | steps | tool results | text chars | images | weighted chars |');
  lines.push('|---|---:|---:|---:|---:|---:|');
  for (const s of report.sessions) {
    lines.push(`| ${s.file} | ${n(s.steps)} | ${n(s.toolResults)} | ${n(s.chars)} | ${n(s.images)} | ${n(s.weightedChars)} |`);
  }
  lines.push(`| **total** | ${n(report.totals.steps)} | ${n(report.totals.toolResults)} | ${n(report.totals.chars)} | ${n(report.totals.images)} | ${n(report.totals.weightedChars)} |`);
  lines.push('');
  lines.push('## CAD ops (current surface manifest)');
  lines.push('');
  lines.push('| op | calls | text chars | p50 | p90 | max | images | weighted share |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  const observed = report.ops.filter((r) => r.calls > 0);
  const empty = report.ops.filter((r) => r.calls === 0);
  const top = meta.top > 0 ? observed.slice(0, meta.top) : observed;
  for (const r of top) {
    const mark = r.inManifest ? '' : ' ·surface meta';
    lines.push(`| \`${r.key}\`${mark} | ${n(r.calls)} | ${n(r.chars)} | ${n(r.p50)} | ${n(r.p90)} | ${n(r.max)} | ${n(r.images)} | ${(r.share * 100).toFixed(1)}% |`);
  }
  const emptyManifest = empty.filter((r) => r.inManifest);
  lines.push('');
  lines.push(`_${emptyManifest.length} of ${meta.manifestOps} manifest ops have no sample in these sessions: ` +
    `${emptyManifest.map((r) => `\`${r.key}\``).join(', ') || 'none'}._`);
  lines.push('');
  lines.push('## Non-CAD tools (not plugin returns)');
  lines.push('');
  lines.push('| tool | calls | text chars | p50 | p90 | max | weighted share |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of report.nonCad.slice(0, 15)) {
    lines.push(`| \`${r.key}\` | ${n(r.calls)} | ${n(r.chars)} | ${n(r.p50)} | ${n(r.p90)} | ${n(r.max)} | ${(r.share * 100).toFixed(1)}% |`);
  }
  lines.push('');
  lines.push('## Caveats');
  lines.push('');
  lines.push('- Chars, not tokens; images are counted, not priced.');
  lines.push('- Weighted = chars × remaining steps (step/start is the global clock; the per-event `step` resets per turn).');
  lines.push('- `bash`/`read`/`skill` are model-chosen context, not plugin returns; they are listed separately.');
  lines.push('- A zero row means "no sample in these sessions", not "small return".');
  lines.push('');
  return lines.join('\n');
}

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }

  const files = discover(opts);
  const sessions = [];
  for (const file of files) {
    const parsed = readSession(file);
    if (parsed.records.length < (opts.minResults ?? 20)) {
      process.stderr.write(`skip ${file} (${parsed.records.length} tool results < ${opts.minResults ?? 20})\n`);
      continue;
    }
    sessions.push(parsed);
  }
  if (!sessions.length) {
    process.stderr.write('no session with enough tool results; pass --min-results 0 or explicit --session\n');
    process.exit(1);
  }

  const manifest = manifestOps();
  const report = aggregate(sessions, manifest.ops);
  const meta = {
    generatedAt: new Date().toISOString(),
    revision: manifest.revision,
    frozenAt: manifest.frozenAt,
    updatedAt: manifest.updatedAt,
    manifestOps: manifest.ops.length,
    top: opts.top ?? 60,
  };

  const output = opts.json
    ? `${JSON.stringify({ meta, ...report }, (key, value) => (value instanceof Set ? [...value] : value), 2)}\n`
    : markdown(report, meta);

  if (opts.out) {
    writeFileSync(resolve(opts.out), output, 'utf8');
    process.stderr.write(`wrote ${resolve(opts.out)}\n`);
  } else {
    process.stdout.write(output);
  }
}

main();

// The UI scenario matrix (T5.3): every panel assertion, one command.
//
// Each scenario is a page load in the sandbox (`sandbox/preview/shot.mjs`) whose
// assert writes PASS/FAIL into the page. The page also POSTs that verdict to the
// sandbox server (`/api/cad/assert-result`), so this runner reads a machine
// verdict instead of looking at a screenshot — a screenshot can be green while
// the assertion never ran.
//
//   node scripts/accept-ui.mjs            # all scenarios
//   node scripts/accept-ui.mjs review     # only scenarios whose name matches
//
// Needs Firefox headless (the same binary shot.mjs uses).
import { spawn, spawnSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The sandbox port is overridable because a leftover server from a crashed run
// keeps LISTENING: the spawn below then fails silently (stdio ignored) and every
// scenario talks to the OLD process — fresh bundle, stale `/api/cad/*` routes.
// That is a "green on the wrong server" trap, so the port is checked below.
const PORT = Number(process.env.CAD_UI_PORT ?? 4183);
const BASE = `http://127.0.0.1:${PORT}/`;
// The default corpus is the small microscope5 example; CAD_UI_DATA points the
// whole matrix at another project (e.g. a corpus whose check report has playable
// insertions, to exercise the contract bench's assembly demo).
const DATA = process.env.CAD_UI_DATA
  ? resolve(process.env.CAD_UI_DATA)
  : join(ROOT, '..', 'examples', 'microscope5', 'cad-data');

// The page loads `sandbox/preview/dist/bundle.js`, NOT the source. A stale
// bundle makes every scenario below pass against OLD code — measured
// 2026-12-08: the view menu had already been migrated while the served bundle
// was four hours old, so the run was green and meaningless. Rebuild first.
if (!process.env.CAD_UI_NO_BUILD) {
  const built = spawnSync(process.execPath, [join(ROOT, 'sandbox', 'preview', 'build.mjs')], {
    cwd: ROOT, encoding: 'utf8',
  });
  if (built.status !== 0) {
    console.error(built.stderr || built.stdout || 'sandbox preview build failed');
    process.exit(1);
  }
}

const SCENARIOS = [
  { name: 'layout-380', query: 'w=380&h=900&recent=p005&assert=layout' },
  { name: 'layout-320', query: 'w=320&h=900&recent=p005&assert=layout' },
  // 📸 screenshot: the click must park the image in the composer (draft
  // attachment + auto caption text) without calling sendSession; the capture
  // dialog only appears when the composer refuses (?composerfail=1).
  { name: 'shot-insert', query: 'w=380&h=900&recent=p005&assert=insert&debug=0&slow=12000' },
  { name: 'shot-insert-fallback', query: 'w=380&h=900&recent=p005&assert=insert&composerfail=1&debug=0&slow=12000' },
  { name: 'evidence', query: 'w=380&h=900&t=p005&assert=evidence&debug=0' },
  { name: 'history', query: 'w=380&h=900&recent=p005&assert=history&debug=0' },
  { name: 'compare', query: 'w=380&h=900&recent=p005&navpick=v030&assert=ghost&debug=0' },
  { name: 'project-follow', query: 'w=380&h=900&assert=project-follow&debug=0', conversation: true },
  { name: 'machine', query: 'w=380&h=900&assert=machine&expect=显微镜&debug=0&slow=14000' },
  { name: 'machine-contract', query: 'w=863&h=1000&assert=machine-contract&debug=0&slow=12000' },
  // The contract & assembly view must keep its parts bench at the dock width:
  // falling back to 整机演示's static preview makes the two entries identical.
  { name: 'machine-contract-380', query: 'w=380&h=1000&assert=machine-contract&debug=0&slow=12000', timeoutMs: 180000 },
  // The five tabs below the machine viewport are reading tabs. Clicking any of
  // them must keep the stage, scene, canvas and camera exactly as they were.
  { name: 'machine-tabs', query: 'w=863&h=1000&assert=machine-tabs&debug=0&slow=20000&freeze=0&t=v030' },
  { name: 'machine-explode', query: 'w=380&h=900&assert=machine-explode&debug=0&slow=12000' },
  { name: 'deeplink', query: 'w=380&h=900&t=v030&assert=deeplink&expect=v030&debug=0' },
  // The agent-attention strip. Needs a live pin, which the sandbox has no host
  // for: run this one with CAD_SANDBOX_ATTENTION=1 (the server then serves one
  // pin derived from the corpus). Without it the scenario SKIPs, so a full-suite
  // run stays honest instead of failing on an absent control.
  // slow=9000: the pin arrives on the store's 3 s poll, so the verdict lands
  // later than the other scenarios' window (a lost verdict is not a UI failure).
  { name: 'attention', query: 'w=380&h=900&recent=p005&assert=attention&debug=0&slow=9000' },
  // The navigator's row list: `menu` rows with CSS state, and history rows still
  // dimmed. No WebGL needed, so it also covers bare headless runs.
  { name: 'navrows', query: 'w=380&h=900&recent=p005&assert=navrows&debug=0' },
  // The redesigned sidebar: project / object / context in one fixed row, five
  // reading tabs, feedback inside the viewport, fixed status bar.
  { name: 'selection-bar', query: 'w=380&h=900&recent=p005&assert=selection&debug=0&slow=18000' },
  // The visible-region contract: stable data-region-id markers, top-level order,
  // and the inbox nested in details instead of floating over the viewport.
  { name: 'regions', query: 'w=380&h=900&queue=1&recent=p005&assert=regions&debug=0&slow=18000' },
  // A fresh open with no recent / deep link: if the machine has drawable
  // content, land on 整机演示; otherwise the first part default remains.
  { name: 'default-object', query: 'w=520&h=900&assert=default-object&debug=0&slow=22000' },
  // The index's shape: 最近 first and capped at five (more than five addresses
  // are seeded), 版本 last, and 装配体/契约/仿真/检查 all present under an
  // assembly manifest — the categories the old machine-conditional rule dropped.
  { name: 'navmap', query: 'w=520&h=900&queue=1&recent=p005,v030,p010,r003,p002,v066,p001,v001&assert=navmap&debug=0' },
  { name: 'recent', query: 'w=380&h=900&recent=p005&assert=recent&expect=调焦滑座&debug=0' },
  { name: 'review', query: 'w=380&h=900&queue=1&recent=p005&assert=review&debug=0&slow=8000' },
  // `t` is filled in after the server is up: the newest contract run of whichever
  // corpus this is (the scenario must not hard-code an id from one example).
  { name: 'contract', query: 'w=520&h=1200&assert=contract&debug=0', resolve: 'contract' },
  // The contract bench: fixed cells, placards, side list, and the view controls
  // now in the same top-right corner as the other viewports.
  { name: 'contract-bench', query: 'w=863&h=900&assert=contract-bench&debug=0&slow=20000', resolve: 'contract' },
  // The playback's data strip + keyframe controls are the comprehension surface;
  // the corpus decides which motion run, never a hard-coded id.
  { name: 'playback', query: 'w=520&h=1200&assert=playback&debug=0', resolve: 'motion' },
  // The 功能仿真 page has one subject selector above the viewport; the list
  // below describes runs and must not become a second selector.
  { name: 'replay-selector', query: 'w=520&h=900&assert=replay-selector&debug=0&slow=20000&t=v030' },
  // Simulation is split on the machine page: Functional (partial coverage,
  // labeled n/N) vs Whole-machine (must cover every geometry part node).
  { name: 'sim-split', query: 'w=520&h=900&assert=sim-split&debug=0&slow=20000&freeze=0' },
  // The same comprehension surface at the narrow dock width: the data strip,
  // transport and timeline must not squeeze the 3D viewport out.
  { name: 'playback-380', query: 'w=380&h=900&assert=playback&debug=0', resolve: 'motion' },
  // The phone-width dock: the 3D viewport must keep its floor while the fixed
  // function bar scrolls its own content instead of taking the model's pixels.
  { name: 'playback-320', query: 'w=320&h=900&assert=playback&debug=0', resolve: 'motion' },
  // Opening the analysis overlay must not resize the canvas (the camera would
  // re-fit and the model would jump); the old fixed 更多 drawer did neither.
  { name: 'playback-analysis', query: 'w=520&h=900&analysis=1&assert=playback&debug=0', resolve: 'motion' },
  // Export runs offscreen: the live canvas must keep its size and a real GIF
  // download must be produced while the menu/progress runs.
  { name: 'playback-export', query: 'w=520&h=900&assert=playback-export&debug=0&slow=40000&freeze=0', resolve: 'motion', timeoutMs: 180000 },
  // The playback toolbar's 「▭ 标注」: a screen-space box that must survive a drag
  // (and must not steal the orbit controls while disarmed).
  { name: 'playback-ann', query: 'w=520&h=900&assert=playback-annotate&debug=0', resolve: 'motion' },
  // The panel must follow the host palette: the same page rendered under the
  // light and dark theme, each measured for washed-out labels/controls instead
  // of eyeballed in a screenshot. The playback run is the reported case (the
  // transport buttons over the viewport).
  { name: 'theme-light', query: 'w=380&h=900&recent=p005&assert=theme&debug=0' },
  { name: 'theme-dark', query: 'w=380&h=900&recent=p005&dark=1&assert=theme&debug=0' },
  { name: 'theme-dark-playback', query: 'w=520&h=1200&dark=1&assert=theme&debug=0', resolve: 'motion' },
  // A 3D-only control, exercised under Xvfb; SKIP when this box cannot give GL.
  { name: 'section', query: 'w=520&h=1200&open=剖切&assert=section&debug=0', resolve: 'motion' },
  // The 背景 popover: five menu ROWS (自动 + four grounds). Its rows used to be
  // hand-painted inline, which is exactly how a control loses hover; this
  // scenario measures the class, the inline-paint absence and the selection.
  { name: 'bgpicker', query: 'w=520&h=900&recent=p005&bgpicker=1&assert=bgpicker&debug=0' },
  // U21: a 6.5 MB STL throttled to ~800 KB/s — the byte-progress pill must move
  // and clear, and the mesh must be drawn when it is done.
  // A 130 KB mesh at 20 KB/s ≈ 7 s of download: the pill is observable instead of
  // a one-frame flash. (`slowstl` is a sandbox-only fetch wrapper; production
  // code only ever reads the body it was given.)
  // NOT in the matrix: `?assert=load-progress`. Firefox coalesces a throttled body
  // into 1–2 reads (measured on a 130 KB mesh over 7 s), so the pill can appear for
  // a single frame and the assertion becomes a race it sometimes loses. The
  // streaming logic is covered deterministically by `accept-stream-progress.mjs`;
  // the panel wiring is checked by hand:
  //   node sandbox/preview/shot.mjs --query 'w=520&h=900&t=p005&slowstl=20&assert=load-progress&debug=0&slow=25000'
  // (observed: "载入 0% · 0.0/0.1 MB" while the body arrives).
  // U11: ONE 视图 button, seven named directions (no ±axis duplicate), an explicit
  // persp|ortho pair, and 复原 in the menu footer — asserted as DOM facts + camera
  // pose facts (direction dot products), not from a picture.
  { name: 'views', query: 'w=520&h=900&t=p005&assert=views&debug=0&slow=25000' },
  // Annotation markup must remain removable after leaving 标注 mode, and an
  // interrupted drag must not leave a raw rubber-band element the clear
  // control cannot see (it is not in `annotations`).
  { name: 'annotation-clear', query: 'w=380&h=900&t=p005&assert=annotation-clear&debug=0&slow=20000' },
  // 测量 / 壁厚 read-outs carry their own × and are deleted at the model label;
  // the feedback row no longer duplicates the value or shows a bottom clear.
  { name: 'probe-clear', query: 'w=520&h=900&t=p005&assert=probe-clear&debug=0&slow=20000' },
  // U21 (measurable half): a million-triangle mesh through the panel's own reader and
  // STL parser, with transport/parse/frame numbers.
  { name: 'big-mesh', query: 'w=760&h=1000&t=p005&assert=big-mesh&tri=1000000&debug=0&slow=60000', timeoutMs: 180000 },
  // U14: the re-run row mirrors the host's classification — 2 direct, 3 refused with
  // their missing inputs, and a click produces a run id.
  { name: 'rerun-check', query: 'w=760&h=1000&t=p005&open=证据&assert=rerun-check&debug=0&slow=25000' },
  // N15: the fluid run as a JOB — percentage while it runs, cancel that stops the
  // poll and the busy state (the mock advances 10% per poll at the HTTP boundary).
  { name: 'fluid-job', query: 'w=760&h=1000&t=p005&open=证据&assert=fluid-job&debug=0&slow=60000' },
  // U15: the viewport's measurement families (angle / section area / hole) and the
  // named, deletable history — driven through the same completion path a click uses.
  { name: 'measure-families', query: 'w=760&h=1000&t=p010&assert=measure-families&debug=0&slow=30000' },
  // U19: the audit view answers "what is blocked / what has not been run" from the
  // host's own judgement, and a row leads to the run it names.
  { name: 'audit-view', query: 'w=860&h=1000&assert=audit-view&debug=0' },
  // U22: the BOM download is intercepted and read as bytes — a toast that says
  // "exported" is not evidence that a workshop could open the file.
  { name: 'bom-csv', query: 'w=760&h=1000&assert=bom-csv&debug=0' },
  // U12: per-part hide / isolate / highlight in the whole-machine preview. The
  // part list is read from the live scene, so a legend that lies cannot pass.
  { name: 'assembly-hide', query: 'w=1100&h=900&assert=assembly-hide&debug=0&slow=45000', timeoutMs: 180000 },
  // 2026-11-28: the exploded view is one click from the part viewport, not a
  // trip through 整机 → 整机预览, and the overlay opens already exploded.
  { name: 'explode-entry', query: 'w=520&h=900&t=p005&assert=explode-entry&debug=0&slow=22000', timeoutMs: 120000 },
  // Same assert on the corpus default subject, so a corpus with a downward
  // declared path (e.g. CAD_UI_DATA=examples-next/planetary-reducer/cad-data)
  // exercises the fixed-floor guard at 100% explode.
  { name: 'explode-floor', query: 'w=520&h=900&assert=explode-entry&debug=0&slow=22000', timeoutMs: 120000 },
  // U21: the WebGL context is REALLY lost and restored (WEBGL_lose_context), and
  // the frame must come back — the failure this guards is a silent blank canvas.
  { name: 'webgl-recover', query: 'w=520&h=900&t=p005&assert=webgl-recover&debug=0&slow=25000' },
  // U20: an oblique cut of a TUBE must fill the cut and leave the bore as a hole.
  // p010 镜筒 is the corpus part with a through bore; the assert reads the cap
  // mesh's own triangles (area vs its convex hull), so "hollow shell" fails.
  // `freezeat` past the assert: the sandbox snapshots the canvas into an <img>,
  // so a default 2.9 s freeze would photograph the part BEFORE the cut and the
  // evidence picture would disagree with the verdict.
  { name: 'section-free', query: 'w=520&h=1200&t=p010&assert=section-free&freezeat=85000&slow=90000&debug=0' },
  // The no-WebGL path must still show the run's data and keyframe strip.
  { name: 'playback-no-gl', query: 'w=520&h=1200&assert=playback&debug=0', resolve: 'motion', noXvfb: true },
];
// The hierarchy scenario runs against the synthetic fixture generated by
// scripts/accept-ui-assembly-hierarchy.mjs (the default corpus has no components).
if (process.env.CAD_UI_ASSEMBLY_HIERARCHY === '1') {
  SCENARIOS.push({
    name: 'assembly-hierarchy',
    query: 'w=863&h=1000&assert=assembly-hierarchy&debug=0&slow=35000&freeze=0',
    timeoutMs: 180000,
  });
  SCENARIOS.push({
    name: 'assembly-legacy',
    query: 'w=863&h=1000&assert=assembly-legacy&debug=0&slow=25000&freeze=0',
    timeoutMs: 180000,
  });
}

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const chosen = only.length ? SCENARIOS.filter((s) => only.some((o) => s.name.includes(o))) : SCENARIOS;
if (!chosen.length) {
  console.error(`no scenario matches ${only.join(', ')}`);
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`${BASE}api/cad/review/queue`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  return false;
}

// Fail loud if something already answers on this port: the symptoms of talking
// to a stale sandbox are bizarre (the page serves new code but old API shapes),
// and they cost an hour to diagnose once.
const squatter = await fetch(`http://127.0.0.1:${PORT}/`).then(() => true).catch(() => false);
if (squatter) {
  console.error(`port ${PORT} already has a listener — a leftover sandbox server would make\n`
    + 'every scenario run against STALE /api/cad/* routes. Kill it, or pick another port:\n'
    + `  CAD_UI_PORT=4191 node scripts/accept-ui.mjs`);
  process.exit(1);
}

const server = spawn(process.execPath, [join(ROOT, 'sandbox', 'preview', 'server.mjs'), String(PORT)], {
  cwd: ROOT,
  env: { ...process.env, CAD_SANDBOX_DATA: DATA },
  stdio: 'ignore',
});

let failures = 0;
let skips = 0;
try {
  if (!await waitForServer()) {
    console.error(`sandbox server did not come up on ${BASE} (port ${PORT} busy?)`);
    process.exit(2);
  }
  console.log(`ui scenarios (corpus: ${DATA})\n`);
  // Find the run each dynamic scenario needs, from the corpus itself.
  let newestContract = null;
  let newestMotion = null;
  try {
    const products = await fetch(`${BASE}api/cad/products`).then((r) => r.json());
    newestContract = (products.runs ?? []).find((r) => r.kind === 'assembly-check') ?? null;
    newestMotion = (products.runs ?? []).find((r) => r.kind === 'motion' && r.hasGeometry) ?? null;
  } catch { /* the scenario reports the missing verdict */ }
  if (!newestContract) console.log('note: no assembly-check run in this corpus — the contract scenario needs one');
  else for (const s of chosen) if (s.resolve === 'contract') s.query = `t=${newestContract.id}&${s.query}`;
  if (!newestMotion) console.log('note: no motion run in this corpus — the playback scenario needs one');
  else for (const s of chosen) if (s.resolve === 'motion') s.query = `t=${newestMotion.id}&${s.query}`;
  for (const s of chosen) {
    // The panel follows the conversation by default. Normal scenarios pin the
    // corpus with ?project= (an explicit override); project-follow stands the
    // corpus as the conversation cwd and passes no override.
    if (s.conversation) s.query += `&conversation=${encodeURIComponent(DATA)}&expect=${encodeURIComponent(DATA)}`;
    else if (!/(^|&)project=/.test(s.query)) s.query += `&project=${encodeURIComponent(DATA)}`;
    await fetch(`${BASE}api/cad/assert-result?clear=1`).catch(() => {});
    // Give the page a window longer than the assert needs: the capture fires at
    // the load event, and a verdict posted after that would be lost with the tab.
    // NO VERDICT = the harness did not finish (cold first run), not "the UI is
    // broken" — so that case retries once with a longer window. A reported FAIL
    // never retries.
    const runShot = (slow) => {
      const query = /(^|&)slow=/.test(s.query) ? s.query : `${s.query}&slow=${slow}`;
      const args = [
        join(ROOT, 'sandbox', 'preview', 'shot.mjs'),
        '--name', `ui-${s.name}`,
        '--base', BASE,
        '--query', query,
      ];
      if (s.noXvfb) args.push('--no-xvfb');
      return spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    };
    const readVerdict = () => fetch(`${BASE}api/cad/assert-result`).then((x) => x.json()).catch(() => ({ ok: null }));
    let r = runShot(6000);
    let verdict = await readVerdict();
    if (verdict?.ok === null || verdict?.ok === undefined) {
      await fetch(`${BASE}api/cad/assert-result?clear=1`).catch(() => {});
      r = runShot(9000);
      verdict = await readVerdict();
    }
    const shotFail = (r.status ?? 1) !== 0;
    if (process.argv.includes('--verbose')) {
      console.log(`  [shot] status=${r.status} ${String(r.stdout ?? '').trim().split('\n').slice(-1)[0]}`);
      const err = String(r.stderr ?? '').split('\n').filter((l) => l && !/dconf|WARNING|headless|Glean/.test(l)).slice(0, 3);
      if (err.length) console.log(`  [shot:err] ${err.join(' | ')}`);
    }

    const ok = !shotFail && verdict?.ok === true;
    // A SKIP is not a pass. The page reports `ok` for "no FAIL line", so a
    // scenario that could not run (no WebGL, no fixture) used to print PASS —
    // a green run that measured nothing. Count it separately and say so.
    const skipped = ok && /(^|\n)\s*SKIP/.test(String(verdict?.text ?? ''));
    if (!ok) failures++;
    else if (skipped) skips++;
    const firstFail = String(verdict?.text ?? '').split('\n').find((l) => l.startsWith('FAIL') && l.trim());
    console.log(`${ok ? (skipped ? 'SKIP' : 'PASS') : 'FAIL'}  ${s.name.padEnd(11)} ${verdict?.ok === null || verdict?.ok === undefined
      ? '(no verdict reported: the assertion did not run)'
      : (firstFail ?? (skipped ? 'assertion reported SKIP (nothing measured)' : ''))}`);
  }
} finally {
  server.kill('SIGTERM');
  await sleep(200);
  if (server.exitCode === null) server.kill('SIGKILL');
}

const summary = failures
  ? `FAILED (${failures}/${chosen.length})`
  : `OK (${chosen.length - skips}/${chosen.length})`;
console.log(`\n${summary}${skips ? `  — ${skips} skipped (nothing measured)` : ''}`);
process.exit(failures ? 1 : 0);

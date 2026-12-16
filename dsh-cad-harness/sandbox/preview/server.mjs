// Sandbox preview server for the CAD panel UI.
//
// Serves the REAL panel bundle against the REAL `data/` store, so layout work
// can be reviewed headlessly without touching the live dsh web GUI (which needs
// auth and lives outside the writable sandbox).
//
//   node sandbox/preview/server.mjs [port]        # CAD_SANDBOX_DATA overrides data/
//
// Routes:
//   /                -> sandbox/preview/index.html
//   /bundle.js       -> sandbox/preview/dist/bundle.js (esbuild output)
//   /api/cad/*       -> mapped onto dsh-cad-harness/data/*
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..');          // dsh-cad-harness
// The real store by default; CAD_SANDBOX_DATA points at a throwaway copy so
// states the live corpus does not contain (an empty part, say) can be captured
// without writing anything into data/.
const DATA = process.env.CAD_SANDBOX_DATA ?? join(ROOT, 'data');
const PORT = Number(process.argv[2] ?? 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.stl': 'model/stl',
  '.png': 'image/png',
};

// 1x1 transparent PNG — used by /slow.png to hold the page `load` event open so
// `firefox --screenshot` (which fires on load) captures the post-fetch render.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': MIME['.json'], ...headers } });
const notFound = (what) => new Response(`no ${what}`, { status: 404 });

// Captured POST /api/cad/import bodies, so `?assert=local-import` can prove the
// panel sent what it says it sent (session project, path, unit, render:false).
const importRequests = [];
// A demo review queue for screenshots: the panel's badge/overlay must be visible
// in the sandbox, and a real corpus should not carry fake queue items.
let demoQueue = null;
// The last assert verdict the page reported (entry.tsx forwards it). The runner
// reads this instead of reading pixels; `?clear=1` resets between scenarios.
let lastAssert = null;
const DEMO_QUEUE = () => ({
  items: [
    {
      id: 'q001', kind: 'view', status: 'unread', target: 'r059',
      title: '这次机构运动不可交付：干涉 9 次、行程 25.1mm',
      body: '弯臂 + 调焦滑座 + 齿轮轴，干涉集中在行程中段。',
      createdAt: '2026-10-24T10:00:00.000Z',
    },
    {
      id: 'q002', kind: 'revert', status: 'unread', target: 'v030',
      title: '建议回退到 v030：导轨孔把侧壁收得太薄',
      body: '对比副视口里蓝色是 v030、橙色是 v066。',
      createdAt: '2026-10-24T09:40:00.000Z',
    },
  ],
  unread: 2,
});
// STL ids served in this process, each logged ONCE: a ghost comparison is
// invisible in a screenshot when the two versions differ only inside, so the
// request log is how we prove the second mesh was actually fetched.
const stlSeen = new Set();
let fluidJobSeq = 0;
const fluidJobs = new Map();

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

async function readMaybe(path) {
  try { return await readFile(path); } catch { return null; }
}

// `name = value; // PARAMS desc` — mirrors src/host/compile.ts parseParams.
function parseParams(scad) {
  const out = [];
  for (const line of scad.split('\n')) {
    const m = /^\s*([A-Za-z_]\w*)\s*=\s*(-?\d+(?:\.\d+)?)\s*;\s*\/\/\s*PARAMS\s*(.*)$/.exec(line);
    if (m) out.push({ name: m[1], value: Number(m[2]), desc: (m[3] ?? '').trim() });
  }
  return out;
}

async function api(req, url) {
  const p = url.pathname;
  if (p === '/api/cad/stl') {
    const id = url.searchParams.get('v');
    if (id && !stlSeen.has(id)) { stlSeen.add(id); console.log('[sandbox] stl', id); }
  }
  const v = url.searchParams.get('v');

  // --- attention pins: a HOST endpoint, served here as a fixture ------------
  // The panel polls `/api/cad/attention-pins`; the sandbox has no host, so with
  // CAD_SANDBOX_ATTENTION=1 the strip gets ONE pin derived from the corpus (the
  // head version of the first active part). Derived, not hard-coded: a pin whose
  // id is not the head is dead by `liveAttentionPins` and would render nothing —
  // a fixture that silently tests the empty state.
  if (p === '/api/cad/attention-pins') {
    if (process.env.CAD_SANDBOX_ATTENTION !== '1') return json({ pins: [], spent: [] });
    const { storeAt } = await import('../../src/host/store.ts');
    const { wire } = await storeAt(DATA).snapshot();
    const part = (wire.parts ?? []).find((x) => !x.retiredAt && x.versions?.length);
    if (!part) return json({ pins: [], spent: [] });
    return json({
      pins: [{
        key: part.versions[0].id,
        partId: part.id,
        // The panel compares this against ITS view project, and the sandbox
        // always stands `?project=<corpus dir>` in front of the panel (accept-ui
        // appends it to every scenario). The store has no project of its own, so
        // echoing `wire.project` left the pin dead and the strip empty.
        project: DATA,
        kind: 'version',
        id: part.versions[0].id,
        at: new Date().toISOString(),
        note: 'sandbox fixture: 看这版的圆角',
      }],
      spent: [],
    });
  }

  // The panel follows the conversation's corpus by default; the sandbox stands
  // that conversation in front of the panel through ?conversation=<dir>. These
  // routes are the real discovery/binding shapes (one corpus, no binding), so
  // the default-selection path is exercised against the same client code.
  if (p === '/api/cad/projects') {
    const { storeAt } = await import('../../src/host/store.ts');
    const { wire } = await storeAt(DATA).snapshot();
    const versions = (wire.parts ?? []).reduce((n, part) => n + (part.versions?.length ?? 0), 0);
    return json({
      root: DATA,
      workspaces: [{ cwd: DATA, rel: '.', name: basename(DATA), parts: (wire.parts ?? []).length, versions, latest: null }],
    });
  }
  if (p === '/api/cad/binding') {
    return json({ projectRoot: null });
  }

  // --- products: the same tree the host builds, from the same stores --------
  // The host's builder is imported (not re-implemented) so the sandbox cannot
  // drift from what the real route serves.
  if (p === '/api/cad/products') {
    // Through the READ PORT (src/host/store.ts), exactly like the host route:
    // the sandbox must exercise the same snapshot cache, sequence and ETag, or a
    // 304 bug would only ever show up against a real host.
    const { storeAt } = await import('../../src/host/store.ts');
    const store = storeAt(DATA);
    const { wire, seq, stamp } = await store.snapshot();
    const etag = `W/"${stamp.replace(/[^\w.:-]/g, '_')}"`;
    const since = Number(url.searchParams.get('since') ?? NaN);
    const inm = req.headers['if-none-match'];
    if ((inm && inm === etag) || (Number.isFinite(since) && since === seq)) {
      return new Response(null, { status: 304, headers: { etag } });
    }
    return json({ ...wire, seq }, 200, { etag });
  }

  // --- check re-run (U14): the host's classification, mocked at the boundary ---
  // The panel must render what the host says, so the mock reproduces the real shape:
  // printability/assembly-check direct, the other three needs-args with their list.
  if (p === '/api/cad/check/rerun') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const plans = [
      { kind: 'printability', mode: 'direct', currentVersionId: 'v083', note: 'screen v083 with the project process profiles' },
      { kind: 'assembly-check', mode: 'direct', currentVersionId: 'v083', note: 're-check every interface contract' },
      { kind: 'stress', mode: 'replay', from: 'r099', note: 'replays the request saved by r099, with the version re-pinned to the current one' },
      { kind: 'motion', mode: 'needs-args', needs: ['joints', 'drive'], note: 'the run store keeps the answer, not the question' },
      { kind: 'physics', mode: 'needs-args', needs: ['joints', 'bodyType'], note: 'the run store keeps the answer, not the question' },
    ];
    if (!body.kind) return json({ plans });
    const plan = plans.find((entry) => entry.kind === body.kind);
    if (plan && plan.mode === 'direct') return json({ kind: body.kind, runId: 'r099', versionId: plan.currentVersionId });
    return json({ refused: true, kind: body.kind, needs: plan?.needs ?? [], reason: plan?.note ?? '' }, 409);
  }

  // --- fluid job (N15): progress + cancel, mocked at the HTTP boundary -------
  // A real solve is 161 s; the panel's job is to SHOW progress and to stop when
  // told, so the mock advances the counter per poll and records a cancel.
  if (p === '/api/cad/fluid/job') {
    if (req.method === 'POST') {
      const id = `fj${++fluidJobSeq}`;
      fluidJobs.set(id, { done: 0, total: 100, status: 'running' });
      return json({ id });
    }
    const id = url.searchParams.get('id') ?? '';
    const job = fluidJobs.get(id);
    if (!job) return json({ error: 'no such job' }, 404);
    if (job.status === 'running') {
      job.done = Math.min(job.total, job.done + 10);
      if (job.done >= job.total) job.status = 'done';
    }
    return json({ ...job });
  }
  if (p === '/api/cad/fluid/job/cancel') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const job = fluidJobs.get(body.id);
    if (job && job.status === 'running') job.status = 'cancelled';
    return json({ cancelled: Boolean(job) });
  }

  // --- deliver audit (U19): the SAME value the tool returns -----------------
  // Imported, not mocked: the panel's audit view must be the tool's judgement. A
  // hand-written mock here would let the sandbox pass while the host disagrees.
  if (p === '/api/cad/deliver/audit') {
    try {
      const { projectStores } = await import('../../src/host/project.ts');
      const { deliveryAuditValue } = await import('../../src/host/deliver-audit-value.ts');
      const value = await deliveryAuditValue(projectStores(DATA), {});
      return json(value);
    } catch (error) {
      return json({ error: String(error?.message ?? error) }, 500);
    }
  }

  // --- assert results (machine-readable, for accept-ui.mjs) ------------------
  if (p === '/api/cad/assert-result') {
    if (req.method === 'POST') {
      const raw = JSON.parse((await readBody(req)) || '{}');
      lastAssert = { ...raw, at: new Date().toISOString() };
      return json({ ok: true });
    }
    if (url.searchParams.get('clear') === '1') { lastAssert = null; return json({ ok: true, cleared: true }); }
    return json(lastAssert ?? { ok: null, text: '', name: null });
  }

  // --- the review queue (panel badge + overlay) -----------------------------
  if (p === '/api/cad/review/queue') {
    if (demoQueue) return json(demoQueue);
    const raw = await readMaybe(join(DATA, 'panel', 'queue.json'));
    if (!raw) return json({ items: [], unread: 0 });
    const state = JSON.parse(raw.toString('utf8'));
    const items = Array.isArray(state.items) ? state.items : [];
    return json({ items, unread: items.filter((i) => i.status === 'unread').length });
  }
  if (p === '/api/cad/review/status' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)) || '{}');
    if (demoQueue) {
      const item = demoQueue.items.find((i) => i.id === body.id);
      if (!item) return json({ error: 'unknown item' }, 404);
      item.status = body.status;
      demoQueue.unread = demoQueue.items.filter((i) => i.status === 'unread').length;
      return json({ item });
    }
    return json({ error: 'the sandbox has no queue file to write' }, 501);
  }
  if (p === '/api/cad/review/approve' && req.method === 'POST') {
    // Deliberately not faked: approving writes a real version, and the sandbox
    // has no corpus writer. A fake version id here would be a lie the panel acts on.
    return json({ error: 'the sandbox does not write versions (run the real host)' }, 501);
  }

  // --- the assembly manifest (the machine object) ---------------------------
  // Served from beside the corpus, like the host does: `<workspace>/assembly/
  // assembly.json` (the sandbox's DATA is `<workspace>/cad-data`).
  if (p === '/api/cad/assembly/manifest') {
    for (const candidate of [join(DATA, '..', 'assembly', 'assembly.json'), join(DATA, 'assembly', 'assembly.json')]) {
      const raw = await readMaybe(candidate);
      if (raw) return new Response(raw, { headers: { 'content-type': MIME['.json'] } });
    }
    return notFound('assembly manifest');
  }

  // Latest assembly-check report (what PartsPreview reads for exploded-view hints).
  // The real host serves it from the manifest-beside pointer; the sandbox picks
  // the newest assembly-check run in the corpus so the path-driven explode is
  // exercised against the same report shape.
  if (p === '/api/cad/assembly/check') {
    const mfile = await readMaybe(join(DATA, 'runs', 'manifest.json'));
    let rid = null;
    if (mfile) {
      try {
        const runs = JSON.parse(mfile.toString('utf8')).runs ?? [];
        const checks = runs.filter((r) => r.kind === 'assembly-check')
          .sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')));
        rid = checks[0]?.id ?? null;
      } catch { rid = null; }
    }
    const raw = rid ? await readMaybe(join(DATA, 'runs', rid, 'report.json')) : null;
    if (!raw) return notFound('assembly check report');
    return new Response(raw, { headers: { 'content-type': MIME['.json'] } });
  }

  if (p === '/api/cad/params') {
    const scad = await readMaybe(join(DATA, 'versions', v ?? '', 'model.scad'));
    if (!scad) return notFound('version');
    return json({ versionId: v, params: parseParams(scad.toString('utf8')) });
  }

  // U21 measurement: a synthetic million-triangle mesh, generated on demand so the
  // repo holds no 50 MB fixture. A UV sphere at `tri` triangles is enough to test
  // transport + parse + first paint at the scale a real part reaches.
  if (p === '/api/cad/stl' && url.searchParams.get('big') === '1') {
    const triangles = Math.max(1, Math.min(4_000_000, Number(url.searchParams.get('tri') ?? '1000000') | 0));
    const bytes = buildSphereStl(triangles);
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': 'model/stl',
        'content-length': String(bytes.byteLength),
        'cache-control': 'no-store',
      },
    });
  }

  if (p === '/api/cad/stl') {
    const stl = await readMaybe(join(DATA, 'versions', v ?? '', 'model.stl'));
    if (!stl) return notFound('stl');
    // `&throttle=<KBps>` (sandbox only): a real multi-MB mesh takes seconds, and
    // a progress bar that is only testable on a 200 KB file is not tested at all.
    // The chunk size is what the reader sees, so this exercises the same path a
    // slow network does — without changing how the panel reads the body.
    const throttle = Number(url.searchParams.get('throttle') ?? '0');
    if (throttle > 0) {
      const chunk = 16 * 1024;
      const delayMs = Math.max(1, Math.round((chunk / 1024 / throttle) * 1000));
      const bytes = new Uint8Array(stl);
      const body = new ReadableStream({
        async start(controller) {
          for (let at = 0; at < bytes.byteLength; at += chunk) {
            controller.enqueue(bytes.slice(at, Math.min(at + chunk, bytes.byteLength)));
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
          controller.close();
        },
      });
      return new Response(body, {
        headers: {
          'content-type': MIME['.stl'],
          'content-length': String(bytes.byteLength),
        },
      });
    }
    return new Response(stl, { headers: { 'content-type': MIME['.stl'] } });
  }

  // --- 未登记: the panel's file category -----------------------------------
  // Mock of the host's shared scan + preview route. The geometry served is a
  // real version's model.stl (the category renders through the same scene
  // builder), while the list is fixed so a screenshot is reproducible.
  if (p === '/api/cad/unregistered') {
    const now = new Date().toISOString();
    const files = [
      { path: 'out/disk-45.stl', bytes: 684, modified: now, severity: 'blocked', format: 'stl', importable: true, previewable: true },
      { path: 'incoming/plate.3mf', bytes: 1162, modified: now, severity: 'blocked', format: '3mf', importable: true, previewable: true },
      { path: 'incoming/profile.dxf', bytes: 15516, modified: now, severity: 'warn', format: 'dxf', importable: true, previewable: false },
    ];
    return json({
      scanned: files.length, files, exempt: [], missingExempt: [], truncated: false,
      project: url.searchParams.get('project') ?? '',
    });
  }
  if (p === '/api/cad/file') {
    const wanted = url.searchParams.get('path') ?? '';
    const vm = JSON.parse((await readMaybe(join(DATA, 'manifest.json')))?.toString('utf8') ?? '{"versions":[]}');
    const first = (vm.versions ?? [])[0]?.id;
    const stl = first ? await readMaybe(join(DATA, 'versions', first, 'model.stl')) : null;
    if (!stl) return notFound('file');
    const ext = (wanted.split('.').pop() ?? '').toLowerCase();
    return new Response(stl, {
      headers: {
        'content-type': MIME['.stl'],
        'x-cad-format': ext || 'stl',
        'x-cad-units': ext === 'stl' ? 'file' : 'mm',
        'x-cad-solid': '1',
        'x-cad-shells': '1',
        'x-cad-warnings': '',
      },
    });
  }

  // --- run-addressed artifacts ---------------------------------------------
  // The name guard must be the ROUTE's guard, not a private one: a local
  // ASCII-only regex rejected every CJK part name (齿轮轴.stl …) and made the
  // sandbox report "几何体读取失败" for corpora the real host serves fine. The
  // host uses safeArtifactName (path separators / control chars only).
  const { safeArtifactName } = await import('../../src/host/runs.ts');
  const runId = url.searchParams.get('id') ?? '';
  const runFile = (...rel) =>
    /^r\d{3,}$/.test(runId) && rel.every((x) => safeArtifactName(x) !== null)
      ? join(DATA, 'runs', runId, ...rel)
      : null;
  const runBinary = async (rel, type, missing) => {
    const f = runFile(...rel);
    const raw = f ? await readMaybe(f) : null;
    return raw ? new Response(raw, { headers: { 'content-type': type } }) : notFound(missing);
  };

  if (p === '/api/cad/run') {
    const rm = JSON.parse((await readMaybe(join(DATA, 'runs', 'manifest.json')))?.toString('utf8') ?? '{"runs":[]}');
    const entry = (rm.runs ?? []).find((x) => x.id === runId);
    return entry ? json(entry) : notFound('run');
  }
  if (p === '/api/cad/run/report') return runBinary(['report.json'], MIME['.json'], 'run report');
  if (p === '/api/cad/run/trajectory') return runBinary(['trajectory.json'], MIME['.json'], 'run trajectory');
  if (p === '/api/cad/run/fluid-manifest') return runBinary(['fluid-manifest.json'], MIME['.json'], 'fluid manifest');
  if (p === '/api/cad/run/stl') {
    const part = url.searchParams.get('part') ?? '';
    return runBinary(['parts', `${part}.stl`], MIME['.stl'], 'run part');
  }
  if (p === '/api/cad/run/image') {
    const name = url.searchParams.get('name') ?? '';
    return runBinary(['frames', name], MIME['.png'], 'run frame image');
  }
  if (p === '/api/cad/run/frame') {
    const i = Number(url.searchParams.get('i') ?? '0');
    const mf = runFile('fluid-manifest.json');
    const raw = mf ? await readMaybe(mf) : null;
    if (!raw) return notFound('fluid manifest');
    const entry = (JSON.parse(raw.toString('utf8')).frames ?? [])[i];
    if (!entry) return notFound('frame index');
    return runBinary(['frames', entry.file], 'application/octet-stream', 'frame');
  }

  // Human-initiated import: capture what the dialog sent and answer like the
  // host's importPartResult. `?assert=local-import` reads /__imports afterwards.
  if (p === '/api/cad/import' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* record {} */ }
    importRequests.push({ project: url.searchParams.get('project'), body });
    return json({
      versionId: 'v999', part: body.part ?? 'sandbox-part', format: 'stl',
      solid: true, watertight: true, repaired: [], triangles: 12, shells: 1, genus: 0,
      volumeMm3: 1000, sizeMm: [10, 10, 10], unit: body.unit ?? 'mm', scaleApplied: 1,
      sha256: 'sandbox', sourcePath: body.file ?? '', datums: [], warnings: [],
      durationMs: 1, views: [],
    });
  }
  if (p === '/api/cad/__imports') return json(importRequests);

  // Parameter-override preview: emit one of the stored host renders as a stand-in.
  if (p === '/api/cad/preview' && req.method === 'POST') {
    const png = await readMaybe(join(DATA, 'versions', v ?? 'v003', 'render_iso.png'))
      ?? await readMaybe(join(DATA, 'versions', 'v003', 'render_iso.png'));
    if (png) return new Response(png, { headers: { 'content-type': MIME['.png'] } });
    return notFound('preview');
  }

  return notFound(p);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  let out;
  try {
    if (url.pathname === '/slow.png') {
      await sleep(Number(url.searchParams.get('ms') ?? 2500));
      out = new Response(TINY_PNG, { headers: { 'content-type': MIME['.png'] } });
    } else if (url.pathname.startsWith('/api/cad/')) {
      out = await api(req, url);
    } else if (url.pathname === '/' || url.pathname === '/index.html') {
      // A fresh page load starts a fresh capture window: the assert counts POSTs
      // "this run sent", and a long-lived mock server would otherwise carry the
      // previous screenshot's request into it (observed: "2 reached the door").
      importRequests.length = 0;
      demoQueue = url.searchParams.get('queue') === '1' ? DEMO_QUEUE() : null;
      out = new Response(await readFile(join(HERE, 'index.html')), { headers: { 'content-type': MIME['.html'] } });
    } else {
      const file = join(HERE, url.pathname.replace(/^\/+/, ''));
      const raw = await readMaybe(file);
      out = raw
        // no-store: the bundle is rebuilt while iterating, and a heuristic cache
        // served the PREVIOUS build to every capture (silently stale screenshots).
        ? new Response(raw, { headers: { 'content-type': MIME[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream', 'cache-control': 'no-store' } })
        : notFound(url.pathname);
    }
  } catch (e) {
    out = new Response(`sandbox server error: ${String(e?.message ?? e)}`, { status: 500 });
  }
  const buf = Buffer.from(await out.arrayBuffer());
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(buf);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[cad-ui-sandbox] http://127.0.0.1:${PORT}/`);
});

/**
 * A binary STL UV sphere with at least `triangles` facets (a multiple of 2×(rings)).
 * Deterministic: same request, same bytes — a measurement that varies per call would
 * be measuring the generator.
 */
function buildSphereStl(triangles) {
  const rings = Math.max(4, Math.round(Math.sqrt(triangles / 2)));
  const segments = Math.max(4, Math.round(triangles / (2 * rings)));
  const count = 2 * rings * segments;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  view.setUint32(80, count, true);
  const R = 30;
  const at = (ring, seg) => {
    const phi = (ring / rings) * Math.PI;
    const theta = (seg / segments) * Math.PI * 2;
    return [R * Math.sin(phi) * Math.cos(theta), R * Math.sin(phi) * Math.sin(theta), R * Math.cos(phi)];
  };
  let offset = 84;
  const writeTri = (a, b, c) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((x) => x / len);
    view.setFloat32(offset, n[0], true); view.setFloat32(offset + 4, n[1], true); view.setFloat32(offset + 8, n[2], true);
    for (const [i, P] of [[12, a], [24, b], [36, c]]) {
      view.setFloat32(offset + i, P[0], true);
      view.setFloat32(offset + i + 4, P[1], true);
      view.setFloat32(offset + i + 8, P[2], true);
    }
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  };
  for (let ring = 0; ring < rings; ring++) {
    for (let seg = 0; seg < segments; seg++) {
      const a = at(ring, seg);
      const b = at(ring + 1, seg);
      const c = at(ring + 1, seg + 1);
      const d = at(ring, seg + 1);
      writeTri(a, b, c);
      writeTri(a, c, d);
    }
  }
  return new Uint8Array(buffer);
}

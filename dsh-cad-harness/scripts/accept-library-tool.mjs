// Acceptance for the standard-parts catalogue tool (`cad_part` action `library`).
//
// WHAT THIS PINS: discover ids, inspect one spec, and turn one LOD into a stock
// version with a structured `libraryRef` — through the REAL registered tool.
//
//   list filters (family / package / query / lod / limit) and a compact table
//   get returns params + datums + bbox + both LOD paths
//   import fit writes the catalogue datums and records libraryRef
//   re-import iterates the SAME part (parentVersion chain)
//   import visual is allowed but warns, and libraryRef.lod says visual
//   unknown ids refuse with suggestions, not an empty result
//
//   node scripts/accept-library-tool.mjs
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'cad-library-tool-'));
const ORIGINAL_DSH_HOME = process.env.DSH_HOME;
process.env.DSH_HOME = HOME;
// The import path runs the worker's `import_mesh` (weld/genus), so the shared
// runtime is still needed; the project data stays in the temp home.
process.env.DSH_CAD_PYTHON_ROOT = process.env.DSH_CAD_PYTHON_ROOT
  || join(ORIGINAL_DSH_HOME?.trim() || join(homedir(), '.dsh'), 'cad', 'runtime');
process.env.DSH_CAD_BRIEF_GATE = 'off';
const workspace = join(HOME, 'workspace');
mkdirSync(workspace, { recursive: true });

const { registerCadTools } = await import('../src/host/tools.ts');
const { projectStores } = await import('../src/host/project.ts');
const { readVersionEntry } = await import('../src/host/version.ts');
const { libraryRoot, readLibraryCatalog } = await import('../src/host/library.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); return () => {}; } },
  connection: { fetch: { register: () => () => {} } },
  attachments: { saveImages: async (images) => images },
  reflect: { get: () => undefined },
  on: () => () => {},
  effect: (fn) => fn(),
  logger: { debug() {}, info() {}, warn() {}, error() {} },
};
registerCadTools(ctx);
const tool = tools.get('library_part');
check(!!tool, 'the library_part tool is registered');
const exec = { agent: { session: { header: { id: 'library-tool', cwd: workspace } } } };
const call = (args) => tool.execute(args, exec);
// Import is a project write: create/select the fixture project first (the same
// marker a real session gets from cad_session.init).
const init = tools.get('init_project');
check(!!init, 'init_project is registered (fixture project setup)');
await init.execute({ dir: workspace }, exec);
const attempt = async (args) => {
  try { return { ok: true, value: await call(args) }; } catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
};

const root = libraryRoot();
const catalog = readLibraryCatalog(root);
check(catalog.specs.length === 99, 'the shipped catalogue has 99 specs', String(catalog.specs.length));

// ---------------------------------------------------------------- list
const all = await call({ op: 'list' });
check(all.total === 99 && all.matched === 99, 'list reports the catalogue total', `${all.total}/${all.matched}`);
check(all.shown === 30 && typeof all.note === 'string', 'list defaults to 30 rows and says more matched', `${all.shown} · ${all.note ?? ''}`);
check(all.families.length > 0 && all.families.every((f) => f.count > 0), 'list carries family counts', String(all.families.length));

const bolts = await call({ op: 'list', family: 'iso4762', limit: 100 });
const boltTotal = catalog.specs.filter((s) => s.family === 'iso4762').length;
check(bolts.matched === boltTotal && bolts.specs.every((r) => r.family === 'iso4762'),
  'list filters by family', `${bolts.matched} vs ${boltTotal}`);
check(bolts.specs.every((r) => r.lods.includes('fit') && r.datums.includes('axis')),
  'list rows carry LODs and datums');

const m5 = await call({ op: 'list', query: 'M5', limit: 2 });
check(m5.specs.length === 2 && m5.specs.every((r) => /M5/.test(r.id + r.spec)), 'list filters by query and honours limit', String(m5.specs.length));
check(m5.matched > m5.shown && /more spec/.test(m5.note ?? ''), 'a truncated list says how many were omitted', m5.note ?? '');

const visualOnly = await call({ op: 'list', lod: 'visual', limit: 100 });
check(visualOnly.specs.every((r) => r.lods.includes('visual')), 'lod filter only returns specs with that LOD');

// ---------------------------------------------------------------- get
const detail = await call({ op: 'get', specId: 'iso4762.M5x16' });
check(detail.id === 'iso4762.M5x16' && detail.family === 'iso4762', 'get returns the spec identity');
check(detail.datums?.axis?.dir?.length === 3 && detail.datums?.seat?.normal?.length === 3,
  'get returns the part.json datums (axis/seat)', Object.keys(detail.datums ?? {}).join(','));
check(detail.lods?.fit?.model?.stl?.endsWith('model.stl'), 'get returns the fit LOD model path');
check(Array.isArray(detail.bboxMm?.size) && detail.bboxMm.size.length === 3, 'get returns the bbox');

const unknown = await attempt({ op: 'get', specId: 'iso4762.M5x999' });
check(!unknown.ok && /unknown specId/.test(unknown.error) && /did you mean|op:"list"/.test(unknown.error),
  'an unknown id refuses and suggests', unknown.error?.slice(0, 110));

// ---------------------------------------------------------------- import fit
const imported = await call({ op: 'import', specId: 'iso4762.M5x16', render: false });
check(typeof imported.versionId === 'string' && imported.part === 'iso4762.M5x16',
  'import fit creates a version on the spec-named part', `${imported.versionId} · ${imported.part}`);
check(imported.libraryRef?.specId === 'iso4762.M5x16' && imported.libraryRef?.lod === 'fit'
  && imported.libraryRef?.catalogVersion === catalog.catalogVersion,
  'import returns a structured libraryRef', JSON.stringify(imported.libraryRef));
check(imported.datums.includes('axis') && imported.datums.includes('seat'),
  'import applies the catalogue datums', imported.datums.join(','));

const stores = projectStores(workspace);
const first = await readVersionEntry(stores.store, imported.versionId);
check(first?.libraryRef?.specId === 'iso4762.M5x16' && first?.libraryRef?.lod === 'fit',
  'the version manifest records libraryRef', JSON.stringify(first?.libraryRef));
check(first?.source?.kind === 'imported', 'the source is an import', String(first?.source?.kind));

// The version stores a WELDED re-encoding (importGeometry canonicalises the
// mesh), so its bytes are not the catalogue file's bytes. The catalogue hash is
// pinned on `source.sha256`; the stored geometry must exist and be non-empty.
const expectedFit = catalog.specs.find((s) => s.id === 'iso4762.M5x16')?.lod?.fit?.model?.stlSha256;
check(first?.source?.sha256 === expectedFit, 'source.sha256 pins the catalogue artifact', `${String(first?.source?.sha256).slice(0, 12)}…`);
const fitStl = readFileSync(join(stores.root, 'versions', imported.versionId, 'model.stl'));
check(fitStl.length > 84, 'the version stores the imported mesh', `${fitStl.length} bytes`);

// ---------------------------------------------------------------- re-import
const again = await call({ op: 'import', specId: 'iso4762.M5x16', render: false });
const second = await readVersionEntry(stores.store, again.versionId);
check(again.part === imported.part && second?.parentVersion === imported.versionId,
  're-import iterates the same part (parent chain)', `${again.versionId} <- ${second?.parentVersion}`);

// ---------------------------------------------------------------- visual
const visual = await call({ op: 'import', specId: 'iso4762.M5x16', lod: 'visual', render: false });
check(visual.libraryRef?.lod === 'visual', 'visual import records lod=visual', JSON.stringify(visual.libraryRef));
check(visual.warnings.some((w) => /display-only/.test(w)), 'visual import warns that it is not contract geometry', visual.warnings.join(' | ').slice(0, 120));
const visualEntry = await readVersionEntry(stores.store, visual.versionId);
check(visualEntry?.libraryRef?.lod === 'visual', 'the manifest keeps the visual mark');

// ---------------------------------------------------------------- refusals
check(!(await attempt({ op: 'import', specId: 'no.such.part' })).ok, 'importing an unknown id refuses');
check(!(await attempt({ op: 'list', family: 'no-such-family' })).value.specs.length, 'an unknown family lists nothing (not an error)');
check(!(await attempt({ op: 'bogus' })).ok, 'an unknown op refuses');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

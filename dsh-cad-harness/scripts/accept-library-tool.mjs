// Acceptance for the standard-parts catalogue tool (`cad_part` action `library`).
//
// WHAT THIS PINS: discover ids, inspect one spec, and turn one LOD into a stock
// version with a structured `libraryRef` — through the REAL registered tool.
//
//   list filters (family / package / query / limit) and a compact table
//   get returns params + datums + bbox + both LOD paths
//   import fit (default) or visual writes the catalogue datums and records libraryRef
//   re-import iterates the SAME part (parentVersion chain)
//   import accepts lod fit|visual; invalid lod is refused; list/get reject lod
//   display geometry always resolves the same spec's visual LOD automatically
//   simulation/checks/delivery accept either chosen LOD (fit or visual)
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
const { defaultLibraryPartName } = await import('../src/host/library.ts');
const { projectStores } = await import('../src/host/project.ts');
const { readVersionEntry, saveVersion } = await import('../src/host/version.ts');
const { displayStlPath } = await import('../src/host/display-geometry.ts');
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
check(bolts.specs.every((r) => r.lods.includes('fit') && r.lods.includes('visual') && r.datums.includes('axis')),
  'list rows carry both LODs and datums');

const m5 = await call({ op: 'list', query: 'M5', limit: 2 });
check(m5.specs.length === 2 && m5.specs.every((r) => /M5/.test(r.id + r.spec)), 'list filters by query and honours limit', String(m5.specs.length));
check(m5.matched > m5.shown && /more spec/.test(m5.note ?? ''), 'a truncated list says how many were omitted', m5.note ?? '');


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
check(typeof imported.versionId === 'string' && imported.part === defaultLibraryPartName(detail),
  'import fit creates a version on the human-named part', `${imported.versionId} · ${imported.part}`);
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

// ---------------------------------------------------------------- display and LOD choice
const m5spec = catalog.specs.find((s) => s.id === 'iso4762.M5x16');
const visualRel = m5spec?.lod?.visual?.model?.stl;
const fitRel = m5spec?.lod?.fit?.model?.stl;
const display = await displayStlPath(stores.store, imported.versionId);
check(Boolean(visualRel) && display === join(root, visualRel), 'display geometry is forced to visual even for a fit version',
  `${display} vs ${join(root, String(visualRel))}`);
check(Boolean(fitRel) && Buffer.compare(readFileSync(display), readFileSync(join(root, String(fitRel)))) !== 0,
  'display visual bytes differ from the fit bytes (threaded preview)');

const visualImported = await call({ op: 'import', specId: 'iso4762.M5x16', lod: 'visual', render: false });
check(visualImported.libraryRef?.lod === 'visual',
  'import lod:"visual" records the chosen visual version', JSON.stringify(visualImported.libraryRef));
const visualEntry = await readVersionEntry(stores.store, visualImported.versionId);
check(visualEntry?.libraryRef?.lod === 'visual', 'the visual version manifest records libraryRef.lod visual',
  JSON.stringify(visualEntry?.libraryRef));
check(visualImported.part === imported.part && visualEntry?.parentVersion === again.versionId,
  'visual import iterates the same part after the fit imports', `${visualImported.versionId} <- ${visualEntry?.parentVersion}`);
const visualDisplay = await displayStlPath(stores.store, visualImported.versionId);
check(Boolean(visualRel) && visualDisplay === join(root, visualRel),
  'display geometry is forced to visual for a visual version too', visualDisplay);
const badLod = await attempt({ op: 'import', specId: 'iso4762.M5x16', lod: 'display', render: false });
check(!badLod.ok && /fit \| visual/.test(badLod.error),
  'import refuses an unknown lod value', badLod.error?.slice(0, 140));
const listLod = await attempt({ op: 'list', lod: 'visual' });
check(!listLod.ok && /only accepted by op:"import"/.test(listLod.error),
  'list rejects lod (both LOD paths are returned anyway)', listLod.error?.slice(0, 140));

// A visual-LOD library version must be accepted by contracts, checks and
// simulation geometry resolution. Create a direct fixture (as an existing
// project could have) and assert write_assembly accepts it.
const visualBytes = readFileSync(join(root, String(visualRel)));
const legacyVisualId = await saveVersion(stores.store, {
  stl: new Uint8Array(visualBytes),
  userIntent: 'legacy visual LOD fixture',
  parentVersion: imported.versionId,
  ...(first?.partId ? { partId: first.partId } : {}),
  libraryRef: { ...imported.libraryRef, lod: 'visual' },
});
const legacyWrite = await tools.get('write_assembly').execute({
  manifestPath: 'assembly/legacy-visual.json', mode: 'create', expectedRevision: 0, dryRun: true,
  reason: 'acceptance: visual LOD must be accepted in a contract',
  root: {
    id: 'root', kind: 'assembly', name: 'legacy-visual',
    children: [{ id: 'legacy', name: 'legacy', kind: 'part', version: legacyVisualId, source: 'stock' }],
  },
}, exec).then((result) => ({ ok: true, result }), (e) => ({ ok: false, error: String(e?.message ?? e) }));
check(legacyWrite.ok, 'write_assembly accepts a node citing a visual library version', legacyWrite.error?.slice(0, 140));

// ---------------------------------------------------------------- refusals
check(!(await attempt({ op: 'import', specId: 'no.such.part' })).ok, 'importing an unknown id refuses');
check(!(await attempt({ op: 'list', family: 'no-such-family' })).value.specs.length, 'an unknown family lists nothing (not an error)');
check(!(await attempt({ op: 'bogus' })).ok, 'an unknown op refuses');


// ------------------------------------------------- E2E: datum -> assembly check
// The point of writing the catalogue datums onto the version is that the
// assembly contract can reference them by name. One coaxial interface between
// two imported library parts is the smallest end-to-end proof: it fails if the
// datums are not on the versions, if the manifest cannot resolve `axis`, or if
// the checker drops the interface.
const nut = await call({ op: 'import', specId: 'iso4032.M5', render: false });
check(typeof nut.versionId === 'string' && nut.libraryRef?.family === 'iso4032',
  'import a second library spec (nut)', `${nut.versionId} · ${nut.libraryRef?.specId}`);

const datumOf = (name) => {
  const d = detail.datums?.[name] ?? {};
  return {
    name,
    kind: 'axis',
    point: Array.isArray(d.point) ? d.point : [0, 0, 0],
    dir: Array.isArray(d.dir) ? d.dir : [0, 0, 1],
  };
};
const assemblyRoot = {
  id: 'root', kind: 'assembly', name: 'library-e2e',
  children: [
    { id: 'bolt', name: 'bolt', kind: 'part', version: visualImported.versionId, datums: [datumOf('axis')] },
    { id: 'nut', name: 'nut', kind: 'part', version: nut.versionId, datums: [datumOf('axis')], transform: { translate: [0.2, 0, 0] } },
  ],
  interfaces: [{
    id: 'I1', a: 'bolt.axis', b: 'nut.axis', type: '转动副', check: 'coaxial', severity: 'hard',
    nominal: { quantity: '同轴度', value: 0 }, tolerance: { min: 0, max: 0.05 },
  }],
};
const wrote = await tools.get('write_assembly').execute({
  manifestPath: 'assembly/assembly.json', mode: 'create', expectedRevision: 0,
  reason: 'library acceptance: one coaxial interface between a visual and a fit catalogue part', root: assemblyRoot,
}, exec);
check(Boolean(wrote?.revision !== undefined || wrote?.ok !== false),
  'the assembly contract is written with a visual-LOD bolt and catalogue datums', JSON.stringify(wrote).slice(0, 120));

// Deliberately 0.2 mm off-axis against a 0.05 mm tolerance: a clean interface
// would simply be absent from the violation lists, which cannot prove it was
// evaluated. A violation that names I1 proves the catalogue datum was resolved.
const checked = await tools.get('check_assembly').execute({ manifestPath: 'assembly/assembly.json' }, exec);
const violation = (checked?.hardViolations ?? []).find((h) => h.interfaceId === 'I1');
const skipped = (checked?.skipped ?? []).find((x) => x.interfaceId === 'I1');
check(!!violation, 'check_assembly evaluates the visual-LOD catalogue-datum interface', JSON.stringify(violation ?? skipped ?? checked?.hardViolations ?? checked).slice(0, 180));
check(!skipped, 'the coaxial interface is not skipped (the datum resolved)', JSON.stringify(skipped ?? '').slice(0, 120));

// The same visual version must reach simulation geometry resolution: the
// validation tool uses resolvePartGeometry, the shared path for motion/physics.
const validated = await tools.get('validate_assembly').execute({
  parts: [
    { name: 'bolt', versionId: visualImported.versionId },
    { name: 'nut', versionId: nut.versionId },
  ],
}, exec);
check(Array.isArray(validated?.parts) && validated.parts.length === 2,
  'validate_assembly accepts a visual-LOD version through shared geometry resolution',
  JSON.stringify(validated?.parts ?? validated).slice(0, 160));

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

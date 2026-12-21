// Standard-parts catalogue access: the 99 pre-generated specs under `library/`.
//
// WHAT THIS IS: a read-only projection over `library/catalog.json` plus the
// per-spec `part.json`. It does not generate geometry and it does not decide
// whether a spec is right for a design; it answers "which spec is this", "what
// does it look like" and "import one LOD as a version".
//
// WHY THE PATHS ARE RESOLVED BY WALKING UP: the same module is loaded from
// `src/host/` during development and from the bundled `lib/index.js` when
// installed. Walking up for `library/catalog.json` works in both layouts (same
// trick as `manifestSchemaPath`), and a missing catalogue is a named error, not
// an empty list.
//
// WHAT IT DOES NOT CLAIM: `visual` is display geometry. Rendering always
// substitutes the visual artifact automatically, independent of the imported
// version's LOD; simulation/checks/delivery use the LOD the agent chose at
// import (fit by default, or visual when explicitly chosen).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type LibraryLod = 'fit' | 'visual';

export interface LibraryLodModel {
  step?: string;
  stl?: string;
  stepSha256?: string;
  stlSha256?: string;
}

export interface LibraryLodEntry {
  role?: string;
  status?: string;
  mode?: string;
  model?: LibraryLodModel;
}

export interface LibrarySpec {
  id: string;
  family: string;
  spec: string;
  standard?: string;
  package?: string;
  status?: string;
  source?: string;
  lod?: Partial<Record<LibraryLod, LibraryLodEntry>>;
  params?: Record<string, unknown>;
  datums?: string[];
  compatibleWith?: string[];
  tags?: string[];
}

export interface LibraryFamily {
  name?: string;
  standard?: string;
  category?: string;
  params?: string[];
  datums?: string[];
  defaultLod?: LibraryLod;
  source?: string;
  tags?: string[];
}

export interface LibraryCatalog {
  schemaVersion: number;
  library: string;
  catalogVersion: string;
  generatedAt?: string;
  units?: string;
  packages?: Record<string, { status?: string; description?: string; maxSpecs?: number | null }>;
  families: Record<string, LibraryFamily>;
  specs: LibrarySpec[];
}

/** Stable identity recorded on an imported version. */
export interface LibraryRef {
  specId: string;
  lod: LibraryLod;
  catalogVersion: string;
  package: string;
  family: string;
  /** Hashes of the catalogue artifacts the version was imported from. */
  stlSha256?: string;
  stepSha256?: string;
}

/** Locate `library/catalog.json` from src/host/ or the bundled lib/. */
export function libraryRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (let dir = here, i = 0; i < 5; i++, dir = dirname(dir)) {
    const candidate = join(dir, 'library', 'catalog.json');
    if (existsSync(candidate)) return join(dir, 'library');
    if (dir === dirname(dir)) break;
  }
  throw new Error(
    'the standard-parts catalogue is not installed (looked for library/catalog.json next to the plugin); '
    + 'this build ships the catalogue under `library/` — reinstall the package or run from the repo checkout',
  );
}

let cached: { mtimeMs: number; catalog: LibraryCatalog } | null = null;

export function readLibraryCatalog(root = libraryRoot()): LibraryCatalog {
  const path = join(root, 'catalog.json');
  let mtimeMs = 0;
  try {
    mtimeMs = readFileSync(path, 'utf8').length; // cheap invalidation proxy; content is read below anyway
  } catch {
    throw new Error(`cannot read the standard-parts catalogue at ${path}`);
  }
  if (cached && cached.mtimeMs === mtimeMs) return cached.catalog;
  const catalog = JSON.parse(readFileSync(path, 'utf8')) as LibraryCatalog;
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.specs)) {
    throw new Error(`unsupported standard-parts catalogue at ${path} (schemaVersion ${String(catalog.schemaVersion)})`);
  }
  cached = { mtimeMs, catalog };
  return catalog;
}

export function findLibrarySpec(catalog: LibraryCatalog, id: string): LibrarySpec | undefined {
  return catalog.specs.find((s) => s.id === id);
}

export function suggestLibrarySpecs(catalog: LibraryCatalog, id: string, limit = 5): string[] {
  const needle = id.toLowerCase();
  const starts = catalog.specs.filter((s) => s.id.toLowerCase().startsWith(needle)).map((s) => s.id);
  if (starts.length) return starts.slice(0, limit);
  const contains = catalog.specs.filter((s) => s.id.toLowerCase().includes(needle)).map((s) => s.id);
  if (contains.length) return contains.slice(0, limit);
  // family prefix, e.g. "M5" or "iso4762"
  const family = catalog.specs.filter((s) => s.family.toLowerCase().includes(needle)).map((s) => s.id);
  return family.slice(0, limit);
}

export interface LibraryListRow {
  id: string;
  family: string;
  spec: string;
  package: string;
  lods: LibraryLod[];
  datums: string[];
  params?: Record<string, unknown>;
}

export interface LibraryListOptions {
  family?: string;
  package?: string;
  query?: string;
  lod?: LibraryLod;
  limit?: number;
}

export function listLibrarySpecs(catalog: LibraryCatalog, opts: LibraryListOptions = {}) {
  const q = opts.query?.trim().toLowerCase();
  const family = opts.family?.trim();
  const pkg = opts.package?.trim();
  const limit = Math.max(1, Math.min(100, Number(opts.limit ?? 30)));
  const matched = catalog.specs.filter((s) => {
    if (family && s.family !== family) return false;
    if (pkg && (s.package ?? 'core') !== pkg) return false;
    if (opts.lod && !s.lod?.[opts.lod]) return false;
    if (!q) return true;
    const hay = [s.id, s.family, s.spec, s.standard ?? '', ...(s.tags ?? [])].join(' ').toLowerCase();
    return hay.includes(q);
  });
  const rows: LibraryListRow[] = matched.slice(0, limit).map((s) => ({
    id: s.id,
    family: s.family,
    spec: s.spec,
    package: s.package ?? 'core',
    lods: (['fit', 'visual'] as const).filter((lod) => Boolean(s.lod?.[lod])),
    datums: s.datums ?? catalog.families[s.family]?.datums ?? [],
    ...(s.params ? { params: s.params } : {}),
  }));
  const familyCounts = new Map<string, number>();
  for (const s of matched) familyCounts.set(s.family, (familyCounts.get(s.family) ?? 0) + 1);
  return {
    catalogVersion: catalog.catalogVersion,
    total: catalog.specs.length,
    matched: matched.length,
    shown: rows.length,
    families: [...familyCounts.entries()]
      .map(([id, count]) => ({ id, name: catalog.families[id]?.name ?? id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
    specs: rows,
    ...(matched.length > rows.length
      ? { note: `${matched.length - rows.length} more spec(s) matched; raise limit or narrow query/family/package` }
      : {}),
  };
}

export interface LibrarySpecDetail {
  id: string;
  family: string;
  familyName: string;
  spec: string;
  standard?: string;
  package: string;
  status?: string;
  source?: string;
  params?: Record<string, unknown>;
  datums: Record<string, { point?: number[]; dir?: number[]; normal?: number[]; radius?: number; [k: string]: unknown }>;
  bboxMm?: unknown;
  volumeMm3?: number;
  lods: Partial<Record<LibraryLod, { model: LibraryLodModel; mode?: string; role?: string }>>;
  compatibleWith?: string[];
  tags?: string[];
}

/**
 * The human name an imported standard part gets by default.
 *
 * `iso4762.M5x16` is a catalogue key, not a name. The default is a LANGUAGE-
 * NEUTRAL engineering designation — size then standard — e.g. `M5×16 ISO 4762`.
 * The catalogue's family labels are Chinese, so using one here would hand an
 * English user a Chinese part name by default. An agent that knows the user's
 * language should pass `part` explicitly (`M5×16 socket head cap screw` or
 * `M5×16 内六角圆柱头螺钉`); this fallback stays readable in either.
 *
 * Standards with a slash/comma/colon (`ISO 4014 / ISO 4017`, `ISO 15:2017,
 * 6000 series`) are cut at the first separator: a name may not contain `/` or
 * `:` (it would be a path or a sentence fragment).
 */
export function defaultLibraryPartName(
  detail: Pick<LibrarySpecDetail, 'spec' | 'familyName' | 'family' | 'standard'>,
): string {
  const standard = detail.standard?.split(/[\/,:]/)[0]?.trim();
  return `${detail.spec} ${standard || detail.family}`.trim();
}

export function librarySpecDetail(catalog: LibraryCatalog, root: string, id: string): LibrarySpecDetail {
  const spec = findLibrarySpec(catalog, id);
  if (!spec) {
    const suggestions = suggestLibrarySpecs(catalog, id);
    throw new Error(
      `unknown specId "${id}" in catalogue ${catalog.catalogVersion} (${catalog.specs.length} specs)`
      + (suggestions.length ? `; did you mean: ${suggestions.join(', ')}?` : '; call the library op with op:"list" to see ids'),
    );
  }
  const partJsonPath = join(root, 'parts', spec.id, 'part.json');
  let part: { datums?: LibrarySpecDetail['datums']; bboxMm?: unknown; volumeMm3?: number } = {};
  try { part = JSON.parse(readFileSync(partJsonPath, 'utf8')); } catch { /* catalogue-only spec */ }
  const lods: LibrarySpecDetail['lods'] = {};
  for (const lod of ['fit', 'visual'] as const) {
    const entry = spec.lod?.[lod];
    if (entry?.model) lods[lod] = { model: entry.model, ...(entry.mode ? { mode: entry.mode } : {}), ...(entry.role ? { role: entry.role } : {}) };
  }
  return {
    id: spec.id,
    family: spec.family,
    familyName: catalog.families[spec.family]?.name ?? spec.family,
    spec: spec.spec,
    ...(spec.standard ? { standard: spec.standard } : {}),
    package: spec.package ?? 'core',
    ...(spec.status ? { status: spec.status } : {}),
    ...(spec.source ? { source: spec.source } : {}),
    ...(spec.params ? { params: spec.params } : {}),
    datums: part.datums ?? {},
    ...(part.bboxMm !== undefined ? { bboxMm: part.bboxMm } : {}),
    ...(part.volumeMm3 !== undefined ? { volumeMm3: part.volumeMm3 } : {}),
    lods,
    ...(spec.compatibleWith ? { compatibleWith: spec.compatibleWith } : {}),
    ...(spec.tags ? { tags: spec.tags } : {}),
  };
}

export interface ResolvedLibraryModel {
  path: string;
  lod: LibraryLod;
  sha256: string;
  /** Hash recorded in the catalogue; compare before importing. */
  expectedSha256?: string;
  format: 'stl' | 'step';
  model: LibraryLodModel;
}

export function resolveLibraryModel(
  catalog: LibraryCatalog,
  root: string,
  id: string,
  lod: LibraryLod = 'fit',
  format: 'stl' | 'step' = 'stl',
): ResolvedLibraryModel {
  const spec = findLibrarySpec(catalog, id);
  if (!spec) librarySpecDetail(catalog, root, id); // throws with suggestions
  const entry = spec!.lod?.[lod];
  if (!entry?.model) {
    const lods = (['fit', 'visual'] as const).filter((l) => spec!.lod?.[l]);
    throw new Error(`spec "${id}" has no ${lod} LOD (has: ${lods.join(', ') || 'none'})`);
  }
  const rel = format === 'step' ? entry.model.step : entry.model.stl;
  if (!rel) throw new Error(`spec "${id}" ${lod} LOD has no ${format} artifact`);
  const path = join(root, rel);
  if (!existsSync(path)) throw new Error(`catalogue lists ${rel} but the file is missing at ${path} — reinstall the package`);
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  const expectedSha256 = format === 'step' ? entry.model.stepSha256 : entry.model.stlSha256;
  return { path, lod, sha256, expectedSha256, format, model: entry.model };
}

/** Convert `part.json` datums to the import shape. */
/**
 * The display model for a library version. Rendering never chooses a LOD:
 * every visual consumer resolves the catalogue's `visual` artifact for the
 * same spec here, regardless of the LOD stored on the version. Returns null
 * when the version is not a library part (or the visual artifact is
 * unavailable).
 */
export function libraryVisualModelPath(
  ref: Pick<LibraryRef, 'specId'> | null | undefined,
  format: 'stl' | 'step' = 'stl',
): string | null {
  if (!ref?.specId) return null;
  try {
    const root = libraryRoot();
    const catalog = readLibraryCatalog(root);
    if (!findLibrarySpec(catalog, ref.specId)) return null;
    return resolveLibraryModel(catalog, root, ref.specId, 'visual', format).path;
  } catch {
    return null;
  }
}

export function libraryDatums(detail: LibrarySpecDetail): { name: string; point: [number, number, number]; dir?: [number, number, number]; normal?: [number, number, number]; radius?: number }[] {
  return Object.entries(detail.datums)
    .filter(([, d]) => Array.isArray(d.point))
    .map(([name, d]) => ({
      name,
      point: d.point as [number, number, number],
      ...(Array.isArray(d.dir) ? { dir: d.dir as [number, number, number] } : {}),
      ...(Array.isArray(d.normal) ? { normal: d.normal as [number, number, number] } : {}),
      ...(typeof d.radius === 'number' ? { radius: d.radius } : {}),
    }));
}

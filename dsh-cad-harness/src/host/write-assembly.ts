// write_assembly: the typed writer for assembly/assembly.json.
//
// It is NOT a generic file writer and NOT a checker. It validates the manifest
// structure, child versions, datum endpoints, direct-child ownership and hash
// preconditions, then writes atomically. Geometry/clearance stays in
// validate_assembly; verdicts stay in check_assembly.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, dirname } from 'node:path';
import type { ProjectStores } from './project.ts';
import { listVersions, versionExists, readVersionDatums } from './version.ts';
import { isPartRetired, listParts, normalizeName } from './parts.ts';
import { ensureBudgetSkeleton, missingGroupNotes, type BudgetSkeletonResult } from './budget-bootstrap.ts';
import {
  validateManifest,
  loadAssemblyManifest,
  flattenParts,
  findNode,
  briefLimitProblems,
  type AssemblyManifest,
  type ManifestBrief,
  type ManifestClaim,
  type ManifestInterface,
  type ManifestNode,
  type ManifestOperatorAccess,
  type ManufacturingPolicy,
  type Quantity,
} from './manifest.ts';

export type WriteAssemblyMode = 'create' | 'merge' | 'replace';

export interface WriteAssemblyInput {
  manifestPath?: string;
  mode?: WriteAssemblyMode;
  expectedHash?: string;
  root?: Partial<ManifestNode> & { id?: string };
  /** JSON-merge patch applied to the whole manifest before `root` is merged. */
  patch?: Record<string, unknown>;
  /**
   * Top-level manufacturing policy. It lives BESIDE `root`, so a `root`-only
   * writer silently dropped it and `deliver plan` kept reporting M:policy
   * unobserved. `undefined` preserves what the file already has.
   */
  manufacturing?: ManufacturingPolicy;
  /** Declared delivery claims, persisted with the contract (audit reads them back). */
  claims?: ManifestClaim[];
  /**
   * Declared manual controls and their hand/forearm clearance gauges. Stored
   * beside root; undefined preserves what the file already has.
   */
  operatorAccess?: ManifestOperatorAccess[];
  remove?: { children?: string[]; interfaces?: string[] };
}

export interface WriteAssemblyResult {
  manifestPath: string;
  manifestHash: string;
  mode: WriteAssemblyMode;
  changed: boolean;
  counts: { children: number; interfaces: number };
  warnings: string[];
  /**
   * Appearance budget skeleton. Created on a real write when absent; reported
   * on every write so the model knows the file exists. Omitted under dryRun.
   */
  budget?: BudgetSkeletonResult;
  /** Notes that are not findings (e.g. printed parts with no group). */
  info?: string[];
}

const DEFAULT_PATH = 'assembly/assembly.json';

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

function textOf(manifest: AssemblyManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function expectedToNominal(iface: ManifestInterface & { expected?: unknown }): string | null {
  if (iface.expected === undefined) return null;
  if (typeof iface.expected !== 'number' || !Number.isFinite(iface.expected)) {
    throw new Error(`interface ${iface.id}: expected must be a finite number`);
  }
  if (iface.nominal) {
    throw new Error(`interface ${iface.id}: give nominal or expected, not both`);
  }
  const q: Quantity = iface.check === 'coaxial' ? '同轴度'
    : iface.check === 'diameter-match' ? '直径'
      : iface.check === 'spring-preload' ? '预紧力' : iface.check === 'spring-behaviour' ? '弹簧力' : iface.check === 'snap-fit' ? '插入力'
        : '距离';
  iface.nominal = { quantity: q, value: iface.expected };
  delete iface.expected;
  return `interface ${iface.id}: normalized expected -> nominal.${q}`;
}

function normalizeExpected(root: ManifestNode, warnings: string[]): void {
  const walk = (node: ManifestNode) => {
    for (const iface of node.interfaces ?? []) {
      const warning = expectedToNominal(iface as ManifestInterface & { expected?: unknown });
      if (warning) warnings.push(warning);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
}

function mergeNode(existing: ManifestNode, patch: Partial<ManifestNode>): ManifestNode {
  const out: ManifestNode = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'id' || key === 'children' || key === 'interfaces') continue;
    if (value !== undefined) (out as unknown as Record<string, unknown>)[key] = value;
  }
  if (patch.children) {
    const byId = new Map((out.children ?? []).map((c) => [c.id, c]));
    for (const p of patch.children as ManifestNode[]) {
      const old = byId.get(p.id);
      byId.set(p.id, old ? mergeNode(old, p) : structuredClone(p));
    }
    out.children = [...byId.values()];
  }
  if (patch.interfaces) {
    const byId = new Map((out.interfaces ?? []).map((i) => [i.id, i]));
    for (const p of patch.interfaces as ManifestInterface[]) {
      byId.set(p.id, { ...(byId.get(p.id) ?? {}), ...structuredClone(p) } as ManifestInterface);
    }
    out.interfaces = [...byId.values()];
  }
  return out;
}

function countNodes(node: ManifestNode): { children: number; interfaces: number } {
  let children = 0;
  let interfaces = (node.interfaces ?? []).length;
  for (const child of node.children ?? []) {
    children++;
    const c = countNodes(child);
    children += c.children;
    interfaces += c.interfaces;
  }
  return { children, interfaces };
}

export async function validateEndpoints(
  project: ProjectStores,
  root: ManifestNode,
  warnings: string[] = [],
  operatorAccess: readonly ManifestOperatorAccess[] = [],
): Promise<string[]> {
  const errors: string[] = [];
  const datumCache = new Map<string, Awaited<ReturnType<typeof readVersionDatums>>>();
  const namesOf = async (version: string) => {
    if (!datumCache.has(version)) datumCache.set(version, await readVersionDatums(project.store, version));
    const d = datumCache.get(version)!;
    return [...d.points, ...d.axes, ...d.planes, ...d.cylinders].map((x) => x.name);
  };

  const walk = async (owner: ManifestNode, path: string[]) => {
    const ids = new Set<string>();
    for (const iface of owner.interfaces ?? []) {
      if (ids.has(iface.id)) errors.push(`${path.join('/')}: duplicate interface id "${iface.id}"`);
      ids.add(iface.id);
      for (const side of ['a', 'b'] as const) {
        const address = iface[side];
        const dot = address.indexOf('.');
        if (dot <= 0 || dot === address.length - 1) {
          errors.push(`${path.join('/')} ${iface.id}: malformed endpoint "${address}"`);
          continue;
        }
        const childId = address.slice(0, dot);
        const datum = address.slice(dot + 1);
        const child = owner.children?.find((c) => c.id === childId);
        if (!child) {
          errors.push(`${path.join('/')} ${iface.id}: "${childId}" is not a direct child of "${owner.id}"`);
          continue;
        }
        if (child.kind === 'assembly') {
          if (!(child.datums ?? []).some((d) => d.name === datum)) {
            errors.push(`${path.join('/')} ${iface.id}: assembly child "${childId}" has no declared datum "${datum}"`);
          }
          continue;
        }
        if (!child.version) {
          errors.push(`${path.join('/')} ${iface.id}: child "${childId}" has no version (BOM-only stock cannot be an interface endpoint; give it a version to check its geometry)`);
          continue;
        }
        if (!(await versionExists(project.store, child.version))) {
          errors.push(`${path.join('/')} ${iface.id}: child "${childId}" version ${child.version} does not exist`);
          continue;
        }
        const names = await namesOf(child.version);
        if (iface.tolerance && iface.tolerance.min > iface.tolerance.max) {
          errors.push(`${path.join('/')} ${iface.id}: tolerance.min > tolerance.max`);
        }
        if (!names.includes(datum)) {
          errors.push(`${path.join('/')} ${iface.id}: datum "${datum}" not found in ${childId} ${child.version}` +
            (names.length ? ` (available: ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''})` : ' (version declares no datums)'));
        } else if ((child.datums ?? []).length > 0 && !(child.datums ?? []).some((d) => d.name === datum)) {
          // The version store is authoritative for part datums; the node's
          // inline `datums` array is an optional human hint. When an endpoint
          // resolves only against the version, say so — otherwise a reader
          // takes the shorter inline list for the complete one.
          warnings.push(`${path.join('/')} ${iface.id}: "${address}" resolves against ${child.version}'s datums, ` +
            `but ${childId}'s inline datums omit "${datum}" (the version store is authoritative)`);
        }
      }
    }
    for (const child of owner.children ?? []) await walk(child, [...path, child.id]);
  };
  await walk(root, [root.id]);

  // Operator-access declarations reference a part node and a datum in that
  // part's version. Catching them here keeps a typo from becoming a silent
  // "skipped" report after the contract has already been sealed.
  for (const [i, entry] of operatorAccess.entries()) {
    const ref = `/operatorAccess/${i}`;
    const node = findNode(root, entry.part);
    if (!node || node.kind !== 'part') continue; // validateManifest owns the shape issue
    if (!node.version) {
      errors.push(`${ref}: part "${entry.part}" has no version (BOM-only stock cannot be swept as a manual control)`);
      continue;
    }
    if (!(await versionExists(project.store, node.version))) {
      errors.push(`${ref}: part "${entry.part}" version ${node.version} does not exist`);
      continue;
    }
    const names = await namesOf(node.version);
    if (!names.includes(entry.grip.datum)) {
      errors.push(`${ref}/grip: datum "${entry.grip.datum}" not found in ${entry.part} ${node.version}` +
        (names.length ? ` (available: ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''})` : ' (version declares no datums)'));
      continue;
    }
    if (!entry.grip.axis) {
      const d = await (async () => {
        if (!datumCache.has(node.version!)) datumCache.set(node.version!, await readVersionDatums(project.store, node.version!));
        return datumCache.get(node.version!)!;
      })();
      const kind = d.points.some((x) => x.name === entry.grip.datum) ? 'point'
        : d.axes.some((x) => x.name === entry.grip.datum) ? 'axis'
          : d.planes.some((x) => x.name === entry.grip.datum) ? 'plane'
            : 'cylinder';
      if (kind === 'point') {
        errors.push(`${ref}/grip/axis: a point datum "${entry.grip.datum}" has no direction — declare the world axis`);
      }
    }
  }
  return errors;
}

export interface MixedPartVersionGroup {
  partId: string;
  partName: string;
  /** Every version of this part the contract cites, with the nodes citing it. */
  versions: { version: string; nodes: string[] }[];
}

/**
 * ONE PART, ONE VERSION.
 *
 * A contract node names a VERSION, not a part; the part is one hop away
 * (`version.partId`). So two nodes could cite v012 and v013 of the same part and
 * every other check would pass — the design would silently be half old and half
 * new, and no tool could say which half is current. This is the one place that
 * groups a tree by part identity: the writer refuses such a contract, and the
 * delivery audit blocks one that reached disk by hand.
 *
 * Versions without a `partId` (legacy rows) are skipped: they cannot be grouped,
 * and inventing an identity is worse than leaving them to the endpoint checks.
 */
export async function mixedPartVersions(project: ProjectStores, root: ManifestNode): Promise<MixedPartVersionGroup[]> {
  const versions = await listVersions(project.store);
  const partOf = new Map(versions.map((v) => [v.id, v.partId ?? null]));
  const partNames = new Map((await listParts(project.partStore)).map((p) => [p.id, p.name]));
  const byPart = new Map<string, Map<string, string[]>>();
  const walk = (node: ManifestNode): void => {
    if (node.kind === 'part' && typeof node.version === 'string') {
      const partId = partOf.get(node.version);
      if (partId) {
        const perVersion = byPart.get(partId) ?? new Map<string, string[]>();
        perVersion.set(node.version, [...(perVersion.get(node.version) ?? []), String(node.name ?? node.id)]);
        byPart.set(partId, perVersion);
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  const out: MixedPartVersionGroup[] = [];
  for (const [partId, perVersion] of byPart) {
    if (perVersion.size <= 1) continue;
    out.push({
      partId,
      partName: partNames.get(partId) ?? partId,
      versions: [...perVersion].map(([version, nodes]) => ({ version, nodes })),
    });
  }
  return out;
}

export function normalizeHash(value: string): string {
  const v = value.trim();
  return v.startsWith('sha256:') ? v : `sha256:${v}`;
}

export interface AssemblyContractInspection {
  manifestPath: string;
  counts: { children: number; interfaces: number } | null;
  issues: string[];
  /** Non-blocking: the manifest's inline datum list is narrower than the version store. */
  warnings: string[];
}

/** Read-only validation used by the model pearl; never writes. */
export async function inspectAssemblyContract(
  project: ProjectStores,
  manifestPath = DEFAULT_PATH,
): Promise<AssemblyContractInspection> {
  const target = isAbsolute(manifestPath) ? manifestPath : join(project.cwd, manifestPath);
  const rel = relative(project.cwd, target);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { manifestPath: target, counts: null, issues: [`manifestPath escapes the project workspace: ${manifestPath}`], warnings: [] };
  }
  let manifest: AssemblyManifest;
  try {
    manifest = await loadAssemblyManifest(target);
  } catch (e) {
    return { manifestPath: target, counts: null, issues: [String(e)], warnings: [] };
  }
  const warnings: string[] = [];
  const endpointErrors = await validateEndpoints(project, manifest.root, warnings, manifest.operatorAccess);
  return {
    manifestPath: target,
    counts: countNodes(manifest.root),
    issues: endpointErrors,
    warnings,
  };
}

export interface PreparedAssemblyWrite {
  manifestPath: string;
  mode: WriteAssemblyMode;
  next: AssemblyManifest;
  text: string;
  changed: boolean;
  warnings: string[];
  counts: { children: number; interfaces: number };
  /** Parsed current manifest, or null for create. */
  existing: AssemblyManifest | null;
  /** Exact current bytes, or null for create. */
  existingText: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** RFC-7386-ish merge: objects merge, arrays/scalars replace, null deletes. */
function mergePatch<T>(base: T, patch: unknown): T {
  if (patch === null) return undefined as T;
  if (!isPlainObject(patch)) return patch as T;
  const out: Record<string, unknown> = isPlainObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) { delete out[key]; continue; }
    out[key] = isPlainObject(value) && isPlainObject(out[key])
      ? mergePatch(out[key], value)
      : value;
  }
  return out as T;
}

function validateTopLevel(manifest: AssemblyManifest): string[] {
  const issues: string[] = [];
  const m = manifest.manufacturing;
  if (m !== undefined) {
    if (!isPlainObject(m)) issues.push('manufacturing must be an object');
    else {
      if (!Array.isArray(m.allowed)) issues.push('manufacturing.allowed must be an array');
      else {
        m.allowed.forEach((entry, i) => {
          if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) issues.push(`manufacturing.allowed[${i}].id must be a non-empty string`);
        });
        const ids = m.allowed.map((entry) => entry?.id).filter(Boolean);
        if (new Set(ids).size !== ids.length) issues.push('manufacturing.allowed contains duplicate ids');
      }
      for (const key of ['approvedBy', 'approvedAt', 'mixApprovedBy', 'mixApprovedAt'] as const) {
        if (m[key] !== undefined && typeof m[key] !== 'string') issues.push(`manufacturing.${key} must be a string`);
      }
      if (m.delegate !== undefined && typeof m.delegate !== 'boolean') issues.push('manufacturing.delegate must be a boolean');
    }
  }
  if (manifest.claims !== undefined) {
    if (!Array.isArray(manifest.claims)) issues.push('claims must be an array');
    else {
      manifest.claims.forEach((claim, i) => {
        if (!claim || typeof claim.kind !== 'string') issues.push(`claims[${i}].kind must be a string`);
        if (!claim || typeof claim.statement !== 'string' || !claim.statement.trim()) issues.push(`claims[${i}].statement must be a non-empty string`);
      });
    }
  }
  return issues;
}

/**
 * Validate and build the next manifest WITHOUT writing it.
 *
 * Split out so the sealed writer can append a change record and the plain
 * writer (tests, legacy callers) can keep its old behavior. Every mutation
 * still goes through this one validation path.
 */
export async function prepareAssemblyWrite(project: ProjectStores, input: WriteAssemblyInput): Promise<PreparedAssemblyWrite> {
  const mode = input.mode ?? 'merge';
  if (!['create', 'merge', 'replace'].includes(mode)) throw new Error(`invalid mode "${String(mode)}"`);
  const requested = input.manifestPath?.trim() || DEFAULT_PATH;
  const target = isAbsolute(requested) ? requested : join(project.cwd, requested);
  const rel = relative(project.cwd, target);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`manifestPath escapes the project workspace: ${requested} -> ${target}`);
  }

  let existingText: string | null = null;
  let existing: AssemblyManifest | null = null;
  try {
    existingText = await readFile(target, 'utf8');
    existing = JSON.parse(existingText) as AssemblyManifest;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }

  if (mode === 'create' && existing) throw new Error(`manifest already exists: ${target}`);
  if (mode === 'replace' && !existing) throw new Error(`replace requires an existing manifest: ${target}`);
  if (existing && (mode === 'merge' || mode === 'replace') && input.expectedHash) {
    const actual = sha256(existingText!);
    if (normalizeHash(input.expectedHash) !== actual) {
      throw new Error(`expectedHash mismatch: wanted ${normalizeHash(input.expectedHash)}, actual ${actual}`);
    }
  }
  if (existing && (mode === 'merge' || mode === 'replace') && !input.expectedHash) {
    // The sealed writer checks expectedRevision instead; the plain writer keeps
    // the old "read it first" contract.
    throw new Error(`${mode} requires expectedHash (read it with cad_assembly({ action: "check" }) first)`);
  }

  const warnings: string[] = [];
  // A whole-manifest patch may carry the root; accepting only `root` made
  // `--patch` fail with "merge requires root" even when the patch had one.
  const patchRoot = isPlainObject(input.patch) && isPlainObject(input.patch.root)
    ? input.patch.root as Partial<ManifestNode> & { id?: string }
    : undefined;
  const rootInput = input.root ?? patchRoot;
  let root: ManifestNode;
  if (mode === 'merge' && existing) {
    if (!rootInput) throw new Error('merge requires root (children/interfaces patch or patch.root)');
    if (rootInput.id && rootInput.id !== existing.root.id) {
      throw new Error(`root id "${rootInput.id}" does not match existing "${existing.root.id}"`);
    }
    root = mergeNode(existing.root, rootInput as Partial<ManifestNode>);
  } else {
    if (!rootInput) throw new Error(`${mode} requires root (or patch.root)`);
    root = structuredClone(rootInput as ManifestNode);
  }

  normalizeExpected(root, warnings);

  if (input.remove) {
    for (const id of input.remove.interfaces ?? []) {
      if (!(root.interfaces ?? []).some((i) => i.id === id)) throw new Error(`remove.interfaces: "${id}" not found on root`);
    }
    for (const id of input.remove.children ?? []) {
      if (!(root.children ?? []).some((c) => c.id === id)) throw new Error(`remove.children: "${id}" not found on root`);
    }
    root.interfaces = (root.interfaces ?? []).filter((i) => !(input.remove!.interfaces ?? []).includes(i.id));
    root.children = (root.children ?? []).filter((c) => !(input.remove!.children ?? []).includes(c.id));
  }

  // Top-level fields (manufacturing, claims) live BESIDE root. Start from the
  // existing manifest so a merge preserves them, apply an explicit patch, then
  // overlay the fields this call declared.
  let top: AssemblyManifest | null = existing ? structuredClone(existing) : null;
  if (input.patch !== undefined) {
    if (!isPlainObject(input.patch)) throw new Error('patch must be a JSON object');
    top = mergePatch(top ?? {
      schemaVersion: 1, name: root.name ?? 'assembly', unit: 'mm', up: 'z', root,
    } as AssemblyManifest, input.patch);
    if (top.root) root = top.root;
  }
  const next: AssemblyManifest = {
    schemaVersion: 1,
    name: top?.name ?? existing?.name ?? root.name ?? 'assembly',
    unit: 'mm',
    up: 'z',
    root,
    ...(input.manufacturing !== undefined
      ? { manufacturing: input.manufacturing }
      : top?.manufacturing !== undefined ? { manufacturing: top.manufacturing } : {}),
    ...(input.claims !== undefined
      ? { claims: input.claims }
      : top?.claims !== undefined ? { claims: top.claims } : {}),
    ...(input.operatorAccess !== undefined
      ? { operatorAccess: input.operatorAccess }
      : top?.operatorAccess !== undefined ? { operatorAccess: top.operatorAccess } : {}),
  };
  await assertNoNewRetiredNodes(project, existing, next);
  const issues = validateManifest(next);
  if (issues.length) {
    const fixes: string[] = [];
    if (issues.some((i) => i.path === '/root/id' || i.path === '/root/kind')) {
      fixes.push('root needs { id, name?, kind: "assembly", children: [...] }');
    }
    if (issues.some((i) => i.path.includes('/insertions['))) {
      fixes.push('each insertions[] item needs exactly one of along (a datum name on THIS part) or axis (world [x,y,z]); example: { along: "轴", travelMm: 80, from: "+" }');
    }
    if (issues.some((i) => i.path.includes('/interfaces['))) {
      fixes.push('interface endpoints are "<direct-child-id>.<datum>"; a nested child is addressed at its own level, not through its parent');
    }
    if (issues.some((i) => i.path.includes('/children[') && i.path.endsWith('/kind'))) {
      fixes.push('each child node discriminates with kind: "part" | "assembly" (not type)');
    }
    throw new Error(
      `schema validation failed:\n${issues.map((i) => `- ${i.path}: expected ${i.expected}, got ${i.got}`).join('\n')}` +
      (fixes.length ? `\nhow to fix:\n${fixes.map((line) => `- ${line}`).join('\n')}` : ''),
    );
  }
  assertBriefComplete(next.root, existing?.root);
  warnings.push(...insertionCoverageWarnings(next));
  const topIssues = validateTopLevel(next);
  if (topIssues.length) throw new Error(`manifest validation failed:\n${topIssues.map((i) => `- ${i}`).join('\n')}`);

  // ONE PART, ONE VERSION: a contract cannot mix versions of the same part (see
  // `mixedPartVersions`). Refuse at the writer, before anything is touched.
  const mixed = await mixedPartVersions(project, root);
  if (mixed.length > 0) {
    throw new Error(
      'write_assembly: one part, one version — this contract would mix versions of the same part.\n' +
      mixed.map((g) => `  - ${g.partName} (${g.partId}): ` +
        g.versions.map((v) => `${v.version} in ${v.nodes.join(', ')}`).join(' · ')).join('\n') +
      '\n  Re-point every node of the part to one version. If you need two different shapes, ' +
      'they are two parts: give each its own name and version chain.',
    );
  }

  const endpointErrors = await validateEndpoints(project, root, warnings, next.operatorAccess);
  if (endpointErrors.length) throw new Error(`endpoint validation failed:\n${endpointErrors.map((e) => `- ${e}`).join('\n')}`);

  const text = textOf(next);
  return {
    manifestPath: target,
    mode,
    next,
    text,
    changed: text !== existingText,
    warnings,
    counts: countNodes(root),
    existing,
    existingText,
  };
}

/**
 * Non-blocking: a draft may be written before its parts have paths. The check
 * is what turns missing into a verdict, so the writer says out loud what the
 * next check will fail on rather than letting it surprise the agent one call away.
 */
function insertionCoverageWarnings(manifest: AssemblyManifest): string[] {
  const printed = new Set((manifest.printInPlace ?? []).flatMap((p) => [p.a, p.b]));
  const missing: string[] = [];
  const walk = (node: ManifestNode): void => {
    for (const child of node.children ?? []) {
      if (child.kind === 'part') {
        if (child.attachedTo) continue; // covered by its host at this level
        if ((child.insertions ?? []).length === 0 && !child.insertionWaived && !printed.has(child.id)) {
          missing.push(child.id);
        }
      } else if (child.kind === 'assembly') {
        if ((child.insertions ?? []).length === 0) missing.push(child.id);
        walk(child);
      }
    }
  };
  walk(manifest.root);
  if (missing.length === 0) return [];
  return [
    `${missing.length} part(s)/unit(s) have neither an insertion path nor an insertionWaived: ` +
    `${missing.slice(0, 10).join(', ')}${missing.length > 10 ? `, … (+${missing.length - 10})` : ''}. ` +
    'cad_assembly check will fail on them; declare paths or human-signed waivers before delivery.',
  ];
}
/**
 * A brief is written WHOLE, never in pieces.
 *
 * `mergeNode` shallow-replaces every non-children/interfaces key, so a merge
 * carrying `root.brief` replaces the object instead of upserting fields. Before
 * this check, `{brief: {limits: …}}` silently dropped processes / verify /
 * buyVsMake, the write succeeded, and the failure surfaced on the NEXT tool call
 * as a BOM gate — one call away from its cause. Rejecting it here keeps the
 * error where the mistake is made.
 *
 * Only the SHAPE is required (arrays/objects); emptiness is the gate's job, so a
 * project can create the file first and record the answers afterwards.
 */
function assertBriefComplete(root: ManifestNode, previous?: ManifestNode): void {
  const brief = root.brief as Partial<ManifestBrief> | undefined;
  if (brief === undefined) return; // no brief at all is allowed (the gate decides per session)
  const missing: string[] = [];
  if (!Array.isArray(brief.processes)) missing.push('processes: the SET of allowed process ids ([] is a valid set)');
  if (!Array.isArray(brief.verify)) missing.push('verify: what "working" means, e.g. ["assembly", "motion"]');
  if (!Array.isArray(brief.buyVsMake)) missing.push('buyVsMake: [] when nothing is bought');
  if (brief.limits === undefined) {
    // A limit may be recorded LATER (create the file, then ask), but an existing
    // one is a premise: silently dropping it would re-close the gate and lose the
    // numbers. Removing it on purpose means writing source:"none" + a note.
    if (previous?.brief?.limits !== undefined) {
      missing.push('limits: this write would DROP the declared size limit (keep it, or send source:"none" with a note)');
    }
  } else {
    for (const p of briefLimitProblems(brief.limits)) {
      missing.push(p.field ? `limits.${p.field}: ${p.rule}` : `limits: ${p.rule}`);
    }
  }
  if (missing.length === 0) return;
  throw new Error(
    'write_assembly: a brief is written whole — this write would drop or corrupt fields the pre-work gate needs.\n'
    + missing.map((m) => `  - ${m}`).join('\n')
    + '\n  send the complete brief in one root.brief object (merge replaces the whole brief, it does not upsert).',
  );
}

/**
 * A retired part must not re-enter the contract as a NEW node.
 *
 * `retire_part` with contract:'cascade' removes the existing nodes; allowing a
 * later write to add one back would silently undo that decision. The check is
 * deliberately limited to NEW node ids: a `contract:'keep'` retirement leaves
 * existing ghosts in place, and every other contract edit must still be able to
 * run while the project is in that explicitly-red state.
 */
async function assertNoNewRetiredNodes(
  project: ProjectStores,
  existing: AssemblyManifest | null,
  next: AssemblyManifest,
): Promise<void> {
  const retired = (await listParts(project.partStore)).filter((p) => isPartRetired(p));
  if (retired.length === 0) return;
  const versionIds = new Set(retired.flatMap((p) => p.versionIds));
  const names = new Set(retired.map((p) => normalizeName(p.name)));
  const known = new Set<string>();
  const collect = (node: ManifestNode): void => {
    known.add(node.id);
    for (const child of node.children ?? []) collect(child);
  };
  if (existing) collect(existing.root);

  const offenders: string[] = [];
  const walk = (node: ManifestNode): void => {
    if (node.kind === 'part' && !known.has(node.id)) {
      const declared = (node as unknown as { part?: unknown }).part;
      const ref = typeof declared === 'string' && declared.trim() ? declared.trim() : String(node.name ?? node.id);
      const version = typeof node.version === 'string' ? node.version : '';
      if ((version && versionIds.has(version)) || names.has(normalizeName(ref))) {
        offenders.push(`${node.id} (${ref}${version ? ` ${version}` : ''})`);
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(next.root);
  if (offenders.length > 0) {
    throw new Error(
      `write_assembly: ${offenders.length} new node(s) point at retired part(s): ${offenders.slice(0, 6).join(', ')}. ` +
      'A retired part cannot re-enter the contract until it is un-retired (retire_part { undo: true }); ' +
      'if this is a different design, give it a new part name.',
    );
  }
}

/** Write one assembly manifest under the project workspace (unsealed). */
export async function writeAssembly(project: ProjectStores, input: WriteAssemblyInput): Promise<WriteAssemblyResult> {
  const prepared = await prepareAssemblyWrite(project, input);
  if (prepared.changed) {
    await mkdir(dirname(prepared.manifestPath), { recursive: true });
    const tmp = join(dirname(prepared.manifestPath), `.${process.pid}.${randomUUID()}.assembly.tmp`);
    try {
      await writeFile(tmp, prepared.text, 'utf8');
      await rename(tmp, prepared.manifestPath);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }
  return {
    manifestPath: prepared.manifestPath,
    manifestHash: sha256(prepared.text),
    mode: prepared.mode,
    changed: prepared.changed,
    counts: prepared.counts,
    warnings: prepared.warnings,
    budget: await ensureBudgetSkeleton(prepared.manifestPath, prepared.next),
    info: missingGroupNotes(prepared.next.root),
  };
}

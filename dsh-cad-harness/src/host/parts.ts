// Part store: a stable identity for "the thing being designed".
//
// Why this exists: `generate_part` used to produce a bare `vNNN` with no notion
// of *which part* it belonged to. Measured on the corpus that shipped with the
// plugin: 32 of 33 versions had no `parentVersion` at all, the same part was
// re-created as five unrelated roots (调焦轴 v011/v016/v021/v026/v031), and the
// single existing parent link pointed at a different part (shaft ← base). With
// no part entity the panel could only offer a flat artifact log — "选择零件，
// 一个零件对应数个版本" was not expressible.
//
// So identity is *declared*, not inferred: `generate_part` takes a `part` name
// (an agent that omits it inherits the parent version's part, or starts a new
// one). Versions stay immutable; the part is the browse axis above them.
//
//   parts/manifest.json  (inside the project directory)
//     { schemaVersion: 1,
//       parts: [{ id, name, nameSource, createdAt, lastActiveAt, versionIds }] }

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suggestPartName } from '../shared/part-name.ts';
import { withFileLock, writeJsonAtomic } from './file-lock.ts';
import { assertCadProjectWrite } from './sandbox-context.ts';

// G4 (2026-10-29): parts carry an optional ROLE. The roberval delivery audit demanded
// a fresh printability run for merged kinematic research bodies and for M3 hardware
// models — 12 runs (r025–r036) of pure ceremony, because the corpus had no way to say
// "this is not a printed part". Role is DECLARED, never inferred (same rule as part
// identity): 'printed' is the default everything falls back to, and the audit exempts
// only what was explicitly declared otherwise — visibly, as an info finding.
//
// 2026-12-10: `purchased` joins `stock` as the explicit "bought, not made" role. The
// assembly manifest already speaks `printed | purchased | reference`; before this the
// parts store only understood `stock`, so an agent that naturally wrote
// `role: "purchased"` was refused (or hand-edited past the validator) and the delivery
// plan still counted the part as printed. The two vocabularies now share one word.
export type PartRole = 'printed' | 'stock' | 'purchased' | 'research';

export interface PartEntry {
  id: string;
  /** Display name as declared (trimmed, inner whitespace collapsed). */
  name: string;
  /** How the name was obtained — a migrated bucket must not look declared. */
  nameSource: 'agent' | 'intent';
  /** printed (default) | stock/purchased (bought hardware) | research (merged/analysis body). */
  role?: PartRole;
  createdAt: string;
  lastActiveAt: string;
  /** Version ids in creation order. */
  versionIds: string[];
  /**
   * Lifecycle third state (2026-11-29): the part is no longer part of the
   * design, but nothing is deleted. Versions, STLs and runs stay; the name stays
   * reserved; the panel hides it by default and the audit stops demanding checks
   * for it. Absent = active. Reversible with {@link unretirePart}.
   *
   * WHY a state and not a delete: versions keep their `partId`, so removing the
   * entry would make every version resurface under `p000 未归类`; assembly nodes
   * still pin versions, so the whole-machine preview would keep drawing it; and
   * deleting versions would turn their STLs into `unregistered-geometry` blocked
   * findings. Run retirement (`runs.ts`) is the same third state, for the same
   * reason — "a retirement without a reason is indistinguishable from hiding
   * evidence".
   */
  retiredAt?: string;
  retiredReason?: string;
  retiredBy?: string;
}

export const PART_ROLES: readonly PartRole[] = ['printed', 'stock', 'purchased', 'research'];

/** The effective role — the manifest may omit it, and omission means printed. */
export function partRoleOf(entry: { role?: PartRole } | undefined): PartRole {
  return entry?.role ?? 'printed';
}

export interface PartManifest {
  schemaVersion: 1;
  parts: PartEntry[];
}

export interface PartStore {
  root: string;
}

/** @param dataRoot the plugin's `data/` directory (same root versions live in). */
export function openPartStore(dataRoot: string): PartStore {
  return { root: join(dataRoot, 'parts') };
}

const MANIFEST = 'manifest.json';

/** Lookup key: case- and whitespace-insensitive, so "调焦轴 " == "调焦轴". */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export async function readPartManifest(store: PartStore): Promise<PartManifest> {
  try {
    const raw = JSON.parse(await readFile(join(store.root, MANIFEST), 'utf8')) as PartManifest;
    return { schemaVersion: 1, parts: Array.isArray(raw.parts) ? raw.parts : [] };
  } catch {
    return { schemaVersion: 1, parts: [] };
  }
}

/** Parts by most recent activity (the order the picker wants). */
export async function listParts(store: PartStore): Promise<PartEntry[]> {
  return (await readPartManifest(store)).parts
    .slice()
    .sort((a, b) => (a.lastActiveAt < b.lastActiveAt ? 1 : a.lastActiveAt > b.lastActiveAt ? -1 : 0));
}

export async function findPartByName(store: PartStore, name: string): Promise<PartEntry | null> {
  const key = normalizeName(name);
  return (await readPartManifest(store)).parts.find((p) => normalizeName(p.name) === key) ?? null;
}

export async function findPartById(store: PartStore, id: string): Promise<PartEntry | null> {
  return (await readPartManifest(store)).parts.find((p) => p.id === id) ?? null;
}

async function nextPartId(store: PartStore): Promise<string> {
  const parts = (await readPartManifest(store)).parts;
  const max = parts.reduce((m, p) => {
    const match = /^p(\d{3,})$/.exec(p.id);
    return match ? Math.max(m, parseInt(match[1]!, 10)) : m;
  }, 0);
  return `p${String(max + 1).padStart(3, '0')}`;
}

/** Write the index through a unique temp + rename (the lock is the caller's). */
async function writeManifest(store: PartStore, manifest: PartManifest): Promise<void> {
  assertCadProjectWrite(store.root, 'parts manifest');
  await writeJsonAtomic(join(store.root, MANIFEST), manifest);
}

/** The manifest path, so every mutator locks the same file. */
const manifestPath = (store: PartStore): string => join(store.root, MANIFEST);

/**
 * Fallback name when nothing was declared: the intent's leading label, or the
 * full intent when that label is too generic to identify anything ("负样本").
 * One rule, shared by the tool fallback and the corpus migration.
 *
 * The result is CLEANED, not guaranteed valid: a leading request verb and a
 * working prefix are removed (`做一个 M8 螺栓` → `M8 螺栓`), but the write path
 * still validates it. An intent that cannot yield a name returns the old
 * placeholder so the caller gets a named, actionable refusal instead of a
 * silently ugly part.
 */
export function derivePartName(intent: string): string {
  const text = String(intent ?? '').trim();
  const head = (text.split(/[:：,，。;；]/)[0] ?? '').trim();
  const candidate = (head.length >= 4 ? head : text) || '未命名零件';
  return (suggestPartName(candidate) ?? candidate).slice(0, 24);
}

/**
 * Create a part under a name that is still free (suffix " 2", " 3", …).
 *
 * Find + create happen under ONE lock: the old code checked the name and then
 * created in a separate step, so two writers could both see "free" and create
 * the same name twice.
 */
export async function createUniquePart(
  store: PartStore,
  name: string,
  nameSource: PartEntry['nameSource'] = 'agent',
): Promise<PartEntry> {
  const base = name.trim().replace(/\s+/g, ' ');
  return withFileLock(manifestPath(store), async () => {
    let candidate = base;
    for (let n = 2; await findPartByName(store, candidate); n++) {
      candidate = `${base} ${n}`;
      if (n > 50) throw new Error(`cannot find a free part name for "${base}"`);
    }
    return createPartLocked(store, candidate, nameSource);
  });
}

/** Create a part whose name is not taken yet (the caller decides the name). */
export async function createPart(
  store: PartStore,
  name: string,
  nameSource: PartEntry['nameSource'] = 'agent',
): Promise<PartEntry> {
  return withFileLock(manifestPath(store), () => createPartLocked(store, name, nameSource));
}

/** The create itself; the caller holds the lock. */
async function createPartLocked(
  store: PartStore,
  name: string,
  nameSource: PartEntry['nameSource'],
): Promise<PartEntry> {
  const manifest = await readPartManifest(store);
  const clean = name.trim().replace(/\s+/g, ' ');
  const now = new Date().toISOString();
  const entry: PartEntry = {
    id: await nextPartId(store),
    name: clean,
    nameSource,
    createdAt: now,
    lastActiveAt: now,
    versionIds: [],
  };
  manifest.parts.push(entry);
  await writeManifest(store, manifest);
  return entry;
}

/** Find by name or create — the normal path for a declared part. */
export async function ensurePart(
  store: PartStore,
  name: string,
  nameSource: PartEntry['nameSource'] = 'agent',
): Promise<PartEntry> {
  return (await findPartByName(store, name)) ?? createPart(store, name, nameSource);
}

/** Record that a version belongs to a part, and touch its activity time. */
export async function attachVersion(store: PartStore, partId: string, versionId: string): Promise<void> {
  // Read-modify-write under the lock: two versions attached concurrently (a merge
  // writes several) used to drop one of them.
  await withFileLock(manifestPath(store), async () => {
    const manifest = await readPartManifest(store);
    const part = manifest.parts.find((p) => p.id === partId);
    if (!part) throw new Error(`no such part: ${partId}`);
    if (!part.versionIds.includes(versionId)) part.versionIds.push(versionId);
    part.lastActiveAt = new Date().toISOString();
    await writeManifest(store, manifest);
  });
}

/** Rename a part (kept for migrations and future UI); name collisions are rejected. */
export async function renamePart(store: PartStore, partId: string, name: string): Promise<void> {
  await withFileLock(manifestPath(store), async () => {
    const manifest = await readPartManifest(store);
    const key = normalizeName(name);
    if (manifest.parts.some((p) => p.id !== partId && normalizeName(p.name) === key)) {
      throw new Error(`part name already taken: ${name}`);
    }
    const part = manifest.parts.find((p) => p.id === partId);
    if (!part) throw new Error(`no such part: ${partId}`);
    part.name = name.trim().replace(/\s+/g, ' ');
    // A rename is an explicit declaration, not a derivation: the panel's "∗"
    // (name from userIntent) must stop applying once someone chose the name.
    part.nameSource = 'agent';
    await writeManifest(store, manifest);
  });
}

/**
 * Declare (or clear, with null) a part's role (G4, 2026-10-29).
 *
 * The audit exempts stock/research parts from the printability and
 * newest-version-validated checks — an exemption that is only honest when it is
 * DECLARED per part, never inferred from a name or a tool that made it. The
 * previous role is returned so the caller can report a change.
 */
export async function setPartRole(store: PartStore, partId: string, role: PartRole | null): Promise<{ entry: PartEntry; previous: PartRole }> {
  if (role !== null && !PART_ROLES.includes(role)) {
    throw new Error(`unknown role "${String(role)}" — expected one of ${PART_ROLES.join(' | ')} (or null to clear)`);
  }
  return withFileLock(manifestPath(store), async () => {
    const manifest = await readPartManifest(store);
    const part = manifest.parts.find((p) => p.id === partId);
    if (!part) throw new Error(`no such part: ${partId}`);
    const previous = partRoleOf(part);
    if (role === null) delete part.role;
    else part.role = role;
    part.lastActiveAt = new Date().toISOString();
    await writeManifest(store, manifest);
    return { entry: part, previous };
  });
}

/** Is this part out of the design? Absent `retiredAt` is the normal, active state. */
export function isPartRetired(entry: { retiredAt?: string } | null | undefined): boolean {
  return Boolean(entry?.retiredAt);
}

/** Active parts only — the list every "what is the current design?" consumer wants. */
export async function listActiveParts(store: PartStore): Promise<PartEntry[]> {
  return (await listParts(store)).filter((p) => !isPartRetired(p));
}

/**
 * Retire a part: keep every version, STL and run, but stop counting the part as
 * part of the current design. Reversible; the reason is mandatory.
 *
 * This is the part-level twin of {@link retireRun}: no file is moved or deleted,
 * the index carries the state, and "why" is never optional. The caller is
 * responsible for the contract (see `cascadeRetireContract`), because a
 * retired part whose nodes stay in `assembly.json` is a ghost the audit must see.
 */
export async function retirePart(
  store: PartStore,
  partId: string,
  input: { reason: string; by?: string },
): Promise<PartEntry> {
  const reason = String(input.reason ?? '').trim();
  if (!reason) {
    throw new Error('retire_part: reason is required — a retirement without a reason is indistinguishable from hiding evidence');
  }
  return withFileLock(manifestPath(store), async () => {
    const manifest = await readPartManifest(store);
    const part = manifest.parts.find((p) => p.id === partId);
    if (!part) throw new Error(`retire_part: no such part: ${partId}`);
    if (part.retiredAt) {
      throw new Error(`retire_part: part "${part.name}" (${part.id}) is already retired (${part.retiredAt}: ${part.retiredReason ?? 'no reason'})`);
    }
    const now = new Date().toISOString();
    part.retiredAt = now;
    part.retiredReason = reason;
    if (input.by?.trim()) part.retiredBy = input.by.trim();
    // Deliberately do NOT touch lastActiveAt: a retirement must not jump the
    // picker's "most recent activity" order.
    await writeManifest(store, manifest);
    return part;
  });
}

/** Undo a retirement. The artifacts were never touched, so this only clears the state. */
export async function unretirePart(store: PartStore, partId: string): Promise<PartEntry> {
  return withFileLock(manifestPath(store), async () => {
    const manifest = await readPartManifest(store);
    const part = manifest.parts.find((p) => p.id === partId);
    if (!part) throw new Error(`unretire_part: no such part: ${partId}`);
    if (!part.retiredAt) throw new Error(`unretire_part: part "${part.name}" (${part.id}) is not retired`);
    delete part.retiredAt;
    delete part.retiredReason;
    delete part.retiredBy;
    await writeManifest(store, manifest);
    return part;
  });
}

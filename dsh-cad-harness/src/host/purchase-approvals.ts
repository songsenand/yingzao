// Purchased-part reference menu + per-project purchase approvals.
//
// This is NOT inventory management. The two records answer different questions:
//   * the user-level menu remembers which purchased parts were approved before
//     (preference only; it never says "in stock" or "purchasable");
//   * the project-level approval says which purchased parts the user allowed
//     into THIS project's delivery (the delivery gate reads it).
//
// Both files are JSON. A project keeps its own approvals under cad-data/ so they
// travel with the project; the menu lives under $DSH_HOME/cad/reference/ so it
// is shared across projects for one user. See docs/dev/PURCHASE-REFERENCE-PLAN.md.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectsHome, projectKey, type ProjectStores } from './project.ts';
import { writeJsonAtomic } from './file-lock.ts';
import { assertCadProjectWrite } from './sandbox-context.ts';
import {
  flattenParts, loadAssemblyManifest, resolveAssemblyManifestPath,
  type AssemblyManifest, type ManifestNode,
} from './manifest.ts';
import { listVersions, type VersionManifestEntry } from './version.ts';
import type { LibraryRef } from './library.ts';

export type PurchaseKind = 'library' | 'imported' | 'generated' | 'bom';
export type PurchaseDecision = 'approved' | 'rejected';
export type PurchaseStatus = PurchaseDecision | 'pending';

/** One entry of the user-level reference menu. No stock/availability fields. */
export interface PurchaseMenuEntry {
  /** Stable menu key. Library/import keys are portable; local keys carry projectKey. */
  key: string;
  kind: PurchaseKind;
  name: string;
  specId?: string;
  libraryRef?: LibraryRef;
  importSha256?: string;
  partId?: string;
  versionId?: string;
  projectKey?: string;
  group?: string;
  tags: string[];
  firstApprovedAt: string;
  lastApprovedAt: string;
  lastProjectKey?: string;
  approvalCount: number;
}

interface PurchaseMenuFile {
  schemaVersion: 1;
  parts: PurchaseMenuEntry[];
}

/** One append-only user decision in a project. */
export interface PurchaseDecisionRecord {
  ref: string;
  historyKey: string;
  kind: PurchaseKind;
  name: string;
  decision: PurchaseDecision;
  /** The decision is the user's; v1 lets the Agent record it after an explicit user confirmation. */
  by: 'user';
  recordedBy: string;
  at: string;
  note?: string;
}

interface PurchaseApprovalFile {
  schemaVersion: 1;
  decisions: PurchaseDecisionRecord[];
}

export interface PurchaseItem {
  /** The exact key the approval file uses. Never derived from a display name alone. */
  ref: string;
  historyKey: string;
  kind: PurchaseKind;
  name: string;
  nodeIds: string[];
  libraryRef?: LibraryRef;
  partId?: string;
  versionId?: string;
  group?: string;
  tags: string[];
  decision: PurchaseDecision | null;
  decisionAt?: string;
  decisionNote?: string;
  previouslyApproved: boolean;
  status: PurchaseStatus;
}

export interface PurchaseCounts {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
}

export interface PurchaseFinding {
  severity: 'blocked';
  code: 'purchase-unapproved' | 'purchase-rejected' | 'purchase-approvals-unreadable';
  detail: string;
}

interface ReadMenuResult {
  entries: PurchaseMenuEntry[];
  readable: boolean;
  warnings: string[];
}

interface ReadApprovalsResult {
  decisions: PurchaseDecisionRecord[];
  readable: boolean;
  warnings: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function purchaseMenuPath(): string {
  return join(projectsHome(), 'reference', 'purchased-parts.json');
}

export function purchaseApprovalsPath(projectRoot: string): string {
  return join(projectRoot, 'cad-data', 'purchase-approvals.json');
}

async function readJsonFile(path: string): Promise<{ exists: boolean; value: unknown; error?: string }> {
  try {
    return { exists: true, value: JSON.parse(await readFile(path, 'utf8')) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { exists: false, value: undefined };
    return { exists: true, value: undefined, error: String((error as Error)?.message ?? error) };
  }
}

function readMenuEntries(value: unknown): PurchaseMenuEntry[] | string {
  if (!isObj(value) || value.schemaVersion !== 1 || !Array.isArray(value.parts)) {
    return 'purchased-parts.json: expected { schemaVersion: 1, parts: [...] }';
  }
  const entries: PurchaseMenuEntry[] = [];
  for (const [i, raw] of value.parts.entries()) {
    if (!isObj(raw) || typeof raw.key !== 'string' || !raw.key.trim()
      || typeof raw.name !== 'string' || !raw.name.trim()
      || !['library', 'imported', 'generated', 'bom'].includes(String(raw.kind))
      || !Array.isArray(raw.tags)) {
      return `purchased-parts.json: parts[${i}] needs key, kind, name and tags[]`;
    }
    entries.push({
      key: raw.key,
      kind: raw.kind as PurchaseKind,
      name: raw.name,
      ...(typeof raw.specId === 'string' ? { specId: raw.specId } : {}),
      ...(isObj(raw.libraryRef) ? { libraryRef: raw.libraryRef as unknown as LibraryRef } : {}),
      ...(typeof raw.importSha256 === 'string' ? { importSha256: raw.importSha256 } : {}),
      ...(typeof raw.partId === 'string' ? { partId: raw.partId } : {}),
      ...(typeof raw.versionId === 'string' ? { versionId: raw.versionId } : {}),
      ...(typeof raw.projectKey === 'string' ? { projectKey: raw.projectKey } : {}),
      ...(typeof raw.group === 'string' ? { group: raw.group } : {}),
      tags: raw.tags.filter((t): t is string => typeof t === 'string'),
      firstApprovedAt: typeof raw.firstApprovedAt === 'string' ? raw.firstApprovedAt : '',
      lastApprovedAt: typeof raw.lastApprovedAt === 'string' ? raw.lastApprovedAt : '',
      ...(typeof raw.lastProjectKey === 'string' ? { lastProjectKey: raw.lastProjectKey } : {}),
      approvalCount: typeof raw.approvalCount === 'number' && Number.isFinite(raw.approvalCount) ? raw.approvalCount : 0,
    });
  }
  return entries;
}

export async function readPurchaseMenu(): Promise<ReadMenuResult> {
  const path = purchaseMenuPath();
  const file = await readJsonFile(path);
  if (!file.exists) return { entries: [], readable: true, warnings: [] };
  if (file.error) {
    return { entries: [], readable: false, warnings: [`cannot read ${path}: ${file.error}`] };
  }
  const entries = readMenuEntries(file.value);
  if (typeof entries === 'string') return { entries: [], readable: false, warnings: [entries] };
  return { entries, readable: true, warnings: [] };
}

function readApprovalRecords(value: unknown): PurchaseDecisionRecord[] | string {
  if (!isObj(value) || value.schemaVersion !== 1 || !Array.isArray(value.decisions)) {
    return 'purchase-approvals.json: expected { schemaVersion: 1, decisions: [...] }';
  }
  const decisions: PurchaseDecisionRecord[] = [];
  for (const [i, raw] of value.decisions.entries()) {
    if (!isObj(raw) || typeof raw.ref !== 'string' || !raw.ref.trim()
      || typeof raw.historyKey !== 'string' || !raw.historyKey.trim()
      || typeof raw.name !== 'string'
      || !['approved', 'rejected'].includes(String(raw.decision))
      || typeof raw.at !== 'string') {
      return `purchase-approvals.json: decisions[${i}] needs ref, historyKey, name, decision and at`;
    }
    decisions.push({
      ref: raw.ref,
      historyKey: raw.historyKey,
      kind: (typeof raw.kind === 'string' ? raw.kind : 'library') as PurchaseKind,
      name: raw.name,
      decision: raw.decision as PurchaseDecision,
      by: 'user',
      recordedBy: typeof raw.recordedBy === 'string' ? raw.recordedBy : 'agent',
      at: raw.at,
      ...(typeof raw.note === 'string' && raw.note.trim() ? { note: raw.note } : {}),
    });
  }
  return decisions;
}

export async function readProjectApprovals(projectRoot: string): Promise<ReadApprovalsResult> {
  const path = purchaseApprovalsPath(projectRoot);
  const file = await readJsonFile(path);
  if (!file.exists) return { decisions: [], readable: true, warnings: [] };
  if (file.error) {
    return { decisions: [], readable: false, warnings: [`cannot read ${path}: ${file.error}`] };
  }
  const decisions = readApprovalRecords(file.value);
  if (typeof decisions === 'string') return { decisions: [], readable: false, warnings: [decisions] };
  return { decisions, readable: true, warnings: [] };
}

/** The latest decision for a ref, in file order (the file is append-only in practice). */
export function latestDecision(decisions: readonly PurchaseDecisionRecord[], ref: string): PurchaseDecisionRecord | null {
  let hit: PurchaseDecisionRecord | null = null;
  for (const decision of decisions) if (decision.ref === ref) hit = decision;
  return hit;
}

function nodeName(node: ManifestNode): string {
  const n = node as ManifestNode & { part?: unknown; name?: unknown };
  if (typeof n.name === 'string' && n.name.trim()) return n.name.trim();
  if (typeof n.part === 'string' && n.part.trim()) return n.part.trim();
  return String(n.id);
}

function roleOfNode(node: ManifestNode): 'printed' | 'purchased' | 'reference' {
  const role = (node as ManifestNode & { role?: unknown }).role;
  if (role === 'purchased' || role === 'reference') return role;
  if (role === 'printed' || role === 'made') return 'printed';
  return node.source === 'stock' ? 'purchased' : 'printed';
}

export function isPurchasedNode(node: ManifestNode): boolean {
  return roleOfNode(node) === 'purchased';
}

function identityFor(
  node: ManifestNode,
  version: VersionManifestEntry | undefined,
  projectKeyValue: string,
): { ref: string; historyKey: string; kind: PurchaseKind; local: boolean } {
  const lib = version?.libraryRef;
  if (lib) {
    return {
      ref: `library:${lib.specId}@${lib.catalogVersion}`,
      historyKey: `library:${lib.specId}`,
      kind: 'library',
      local: false,
    };
  }
  if (version?.source?.kind === 'imported') {
    const sha = version.source.sha256;
    return { ref: `import:${sha}`, historyKey: `import:${sha}`, kind: 'imported', local: false };
  }
  if (typeof node.version === 'string' && node.version.trim()) {
    const part = version?.partId ?? String(node.id);
    return {
      ref: `part:${part}@${node.version}`,
      historyKey: `part:${projectKeyValue}:${part}@${node.version}`,
      kind: 'generated',
      local: true,
    };
  }
  return {
    ref: `bom:${node.id}`,
    historyKey: `bom:${projectKeyValue}:${node.id}`,
    kind: 'bom',
    local: true,
  };
}

function tagsFor(node: ManifestNode, version: VersionManifestEntry | undefined): string[] {
  const lib = version?.libraryRef;
  const tags = new Set<string>();
  if (lib?.family) tags.add(lib.family);
  if (lib?.specId) tags.add(lib.specId);
  if (typeof node.group === 'string' && node.group.trim()) tags.add(node.group.trim());
  return [...tags];
}

/**
 * Build the project's purchased-part list. Pure over manifest + versions +
 * approvals + menu; called by the tool and the audit.
 */
export function purchaseItemsFromManifest(input: {
  manifest: AssemblyManifest;
  versions: ReadonlyMap<string, VersionManifestEntry>;
  decisions: readonly PurchaseDecisionRecord[];
  menuEntries: readonly PurchaseMenuEntry[];
  projectKey: string;
}): PurchaseItem[] {
  const items = new Map<string, PurchaseItem>();
  const menuByKey = new Map(input.menuEntries.map((entry) => [entry.key, entry]));
  for (const { node } of flattenParts(input.manifest.root)) {
    if (!isPurchasedNode(node)) continue;
    const version = typeof node.version === 'string' ? input.versions.get(node.version) : undefined;
    const id = identityFor(node, version, input.projectKey);
    const name = nodeName(node);
    const decision = latestDecision(input.decisions, id.ref);
    const existing = items.get(id.ref);
    if (existing) {
      if (!existing.nodeIds.includes(node.id)) existing.nodeIds.push(node.id);
      continue;
    }
    items.set(id.ref, {
      ref: id.ref,
      historyKey: id.historyKey,
      kind: id.kind,
      name,
      nodeIds: [node.id],
      ...(version?.libraryRef ? { libraryRef: version.libraryRef } : {}),
      ...(version?.partId ? { partId: version.partId } : {}),
      ...(typeof node.version === 'string' ? { versionId: node.version } : {}),
      ...(typeof node.group === 'string' && node.group.trim() ? { group: node.group.trim() } : {}),
      tags: tagsFor(node, version),
      decision: decision?.decision ?? null,
      ...(decision ? { decisionAt: decision.at } : {}),
      ...(decision?.note ? { decisionNote: decision.note } : {}),
      previouslyApproved: menuByKey.has(id.historyKey),
      status: decision?.decision ?? 'pending',
    });
  }
  return [...items.values()].sort((a, b) =>
    (a.status === 'pending' ? 0 : a.status === 'rejected' ? 1 : 2)
      - (b.status === 'pending' ? 0 : b.status === 'rejected' ? 1 : 2)
    || a.name.localeCompare(b.name) || a.ref.localeCompare(b.ref));
}

export function purchaseCounts(items: readonly PurchaseItem[]): PurchaseCounts {
  return {
    total: items.length,
    approved: items.filter((item) => item.status === 'approved').length,
    pending: items.filter((item) => item.status === 'pending').length,
    rejected: items.filter((item) => item.status === 'rejected').length,
  };
}

export function purchaseByNode(items: readonly PurchaseItem[]): Record<string, PurchaseStatus> {
  const out: Record<string, PurchaseStatus> = {};
  for (const item of items) for (const nodeId of item.nodeIds) out[nodeId] = item.status;
  return out;
}

export interface PurchaseManifestContext {
  manifest: AssemblyManifest | null;
  versions: Map<string, VersionManifestEntry>;
  items: PurchaseItem[];
  menu: ReadMenuResult;
  approvals: ReadApprovalsResult;
  warnings: string[];
}

/** Load the current project's purchased list. A missing manifest is a normal empty list. */
export async function loadPurchaseContext(
  project: ProjectStores,
  manifestPath?: string,
): Promise<PurchaseManifestContext> {
  const [menu, approvals, versions] = await Promise.all([
    readPurchaseMenu(),
    readProjectApprovals(project.cwd),
    listVersions(project.store),
  ]);
  let manifest: AssemblyManifest | null = null;
  try {
    const resolved = await resolveAssemblyManifestPath(manifestPath, {
      workspace: project.cwd, dataRoot: project.root,
    });
    manifest = await loadAssemblyManifest(resolved.path);
  } catch {
    manifest = null;
  }
  const versionById = new Map(versions.map((version) => [version.id, version]));
  const items = manifest
    ? purchaseItemsFromManifest({
        manifest,
        versions: versionById,
        decisions: approvals.decisions,
        menuEntries: menu.entries,
        projectKey: projectKey(project.cwd),
      })
    : [];
  return {
    manifest,
    versions: versionById,
    items,
    menu,
    approvals,
    warnings: [...menu.warnings, ...approvals.warnings],
  };
}

export interface PurchaseMenuQuery {
  query?: string;
  group?: string;
  tag?: string;
  limit?: number;
}

export function queryPurchaseMenu(entries: readonly PurchaseMenuEntry[], query: PurchaseMenuQuery = {}): {
  entries: PurchaseMenuEntry[];
  total: number;
} {
  const q = query.query?.trim().toLowerCase();
  const group = query.group?.trim();
  const tag = query.tag?.trim();
  const filtered = entries.filter((entry) => {
    if (group && entry.group !== group) return false;
    if (tag && !entry.tags.includes(tag)) return false;
    if (!q) return true;
    return [entry.name, entry.specId, entry.group, entry.kind, ...entry.tags, entry.libraryRef?.family]
      .filter((v): v is string => typeof v === 'string')
      .some((value) => value.toLowerCase().includes(q));
  }).sort((a, b) => (a.lastApprovedAt < b.lastApprovedAt ? 1 : a.lastApprovedAt > b.lastApprovedAt ? -1 : 0)
    || a.name.localeCompare(b.name));
  const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 30)));
  return { entries: filtered.slice(0, limit), total: filtered.length };
}

function menuEntryFor(item: PurchaseItem, projectKeyValue: string, at: string): PurchaseMenuEntry {
  return {
    key: item.historyKey,
    kind: item.kind,
    name: item.name,
    ...(item.libraryRef ? {
      specId: item.libraryRef.specId,
      libraryRef: item.libraryRef,
    } : {}),
    ...(item.kind === 'imported' ? { importSha256: item.ref.slice('import:'.length) } : {}),
    ...(item.kind === 'generated' || item.kind === 'bom' ? { projectKey: projectKeyValue } : {}),
    ...(item.partId ? { partId: item.partId } : {}),
    ...(item.versionId ? { versionId: item.versionId } : {}),
    ...(item.group ? { group: item.group } : {}),
    tags: item.tags,
    firstApprovedAt: at,
    lastApprovedAt: at,
    ...(item.kind === 'generated' || item.kind === 'bom' ? { lastProjectKey: projectKeyValue } : {}),
    approvalCount: 1,
  };
}

function upsertPurchaseMenu(
  entries: PurchaseMenuEntry[],
  item: PurchaseItem,
  projectKeyValue: string,
  at: string,
): void {
  const i = entries.findIndex((entry) => entry.key === item.historyKey);
  if (i >= 0) {
    const previous = entries[i]!;
    entries[i] = {
      ...previous,
      kind: item.kind,
      name: item.name,
      ...(item.libraryRef ? { specId: item.libraryRef.specId, libraryRef: item.libraryRef } : {}),
      ...(item.kind === 'imported' ? { importSha256: item.ref.slice('import:'.length) } : {}),
      ...(item.partId ? { partId: item.partId } : {}),
      ...(item.versionId ? { versionId: item.versionId } : {}),
      ...(item.group ? { group: item.group } : {}),
      tags: [...new Set([...previous.tags, ...item.tags])],
      lastApprovedAt: at,
      ...(item.kind === 'generated' || item.kind === 'bom' ? { lastProjectKey: projectKeyValue } : {}),
      approvalCount: previous.approvalCount + 1,
    };
    return;
  }
  entries.push(menuEntryFor(item, projectKeyValue, at));
}

export interface PurchaseCommandArgs {
  op: 'menu' | 'pending' | 'approve' | 'reject';
  query?: string;
  group?: string;
  tag?: string;
  limit?: number;
  refs?: string[];
  note?: string;
}

export interface PurchaseCommandResult {
  op: PurchaseCommandArgs['op'];
  project: string;
  summary: string;
  warnings: string[];
  menu?: PurchaseMenuEntry[];
  menuTotal?: number;
  items?: PurchaseItem[];
  byNode?: Record<string, PurchaseStatus>;
  counts?: PurchaseCounts;
  decisions?: PurchaseDecisionRecord[];
}

/** The implementation behind cad_deliver.purchase. */
export async function purchaseCommand(
  project: ProjectStores,
  args: PurchaseCommandArgs,
  options: { sessionId?: string } = {},
): Promise<PurchaseCommandResult> {
  const projectKeyValue = projectKey(project.cwd);
  if (args.op === 'menu') {
    const menu = await readPurchaseMenu();
    const { entries, total } = queryPurchaseMenu(menu.entries, {
      query: args.query, group: args.group, tag: args.tag, limit: args.limit,
    });
    return {
      op: 'menu',
      project: project.cwd,
      summary: `reference menu: ${entries.length} of ${total} entr${total === 1 ? 'y' : 'ies'} (preference only; every project still needs its own approval)`,
      warnings: menu.warnings,
      menu: entries,
      menuTotal: total,
    };
  }

  const context = await loadPurchaseContext(project);
  const counts = purchaseCounts(context.items);
  if (args.op === 'pending') {
    return {
      op: 'pending',
      project: project.cwd,
      summary: context.manifest
        ? `purchased: ${counts.total} · approved ${counts.approved} · pending ${counts.pending} · rejected ${counts.rejected}`
        : 'purchased: no assembly manifest yet (nothing to approve)',
      warnings: context.warnings,
      items: context.items,
      byNode: purchaseByNode(context.items),
      counts,
    };
  }

  if (!context.manifest) throw new Error('cad_deliver.purchase: no assembly manifest; can only use the menu until there is a BOM');
  const refs = [...new Set((args.refs ?? []).map((ref) => String(ref).trim()).filter(Boolean))];
  if (refs.length === 0) throw new Error('cad_deliver.purchase: refs is required for approve/reject');
  const byRef = new Map(context.items.map((item) => [item.ref, item]));
  const missing = refs.filter((ref) => !byRef.has(ref));
  if (missing.length > 0) {
    throw new Error(`cad_deliver.purchase: unknown purchase ref(s): ${missing.join(', ')}. Use op "pending" to list this project's refs.`);
  }
  if (!context.approvals.readable) {
    throw new Error(`cad_deliver.purchase: cannot read ${purchaseApprovalsPath(project.cwd)}; fix or remove the file before recording approvals`);
  }

  const at = new Date().toISOString();
  const decisionValue: PurchaseDecision = args.op === 'approve' ? 'approved' : 'rejected';
  const recordedBy = options.sessionId || 'agent';
  const decisions: PurchaseDecisionRecord[] = refs.map((ref) => {
    const item = byRef.get(ref)!;
    return {
      ref: item.ref,
      historyKey: item.historyKey,
      kind: item.kind,
      name: item.name,
      decision: decisionValue,
      by: 'user',
      recordedBy,
      at,
      ...(args.note?.trim() ? { note: args.note.trim() } : {}),
    };
  });
  const approvalFile: PurchaseApprovalFile = {
    schemaVersion: 1,
    decisions: [...context.approvals.decisions, ...decisions],
  };
  const approvalPath = purchaseApprovalsPath(project.cwd);
  assertCadProjectWrite(approvalPath, 'purchase approval');
  await writeJsonAtomic(approvalPath, approvalFile);

  const warnings = [...context.warnings];
  if (args.op === 'approve') {
    const menu = await readPurchaseMenu();
    if (!menu.readable) {
      warnings.push(...menu.warnings, 'reference menu not updated because the file is unreadable');
    } else {
      const entries = menu.entries.slice();
      for (const ref of refs) upsertPurchaseMenu(entries, byRef.get(ref)!, projectKeyValue, at);
      try {
        await writeJsonAtomic(purchaseMenuPath(), { schemaVersion: 1, parts: entries } satisfies PurchaseMenuFile);
      } catch (error) {
        warnings.push(`reference menu not updated: ${String((error as Error)?.message ?? error)}`);
      }
    }
  }

  const nextItems = purchaseItemsFromManifest({
    manifest: context.manifest,
    versions: context.versions,
    decisions: approvalFile.decisions,
    menuEntries: (await readPurchaseMenu()).entries,
    projectKey: projectKeyValue,
  });
  const nextCounts = purchaseCounts(nextItems);
  return {
    op: args.op,
    project: project.cwd,
    summary: `${decisionValue} ${refs.length} purchase part(s) · approved ${nextCounts.approved} · pending ${nextCounts.pending} · rejected ${nextCounts.rejected}`,
    warnings,
    decisions,
    items: nextItems,
    byNode: purchaseByNode(nextItems),
    counts: nextCounts,
  };
}

/**
 * True when a single-version delivery is itself a purchased part. A printed
 * part's geometry export is not blocked by other purchased parts waiting for
 * approval; the whole-project delivery still is.
 */
export async function purchasePolicyAppliesToVersion(
  project: ProjectStores,
  versionId: string,
): Promise<boolean> {
  try {
    const resolved = await resolveAssemblyManifestPath(undefined, {
      workspace: project.cwd, dataRoot: project.root,
    });
    const manifest = await loadAssemblyManifest(resolved.path);
    return flattenParts(manifest.root).some(({ node }) => node.version === versionId && isPurchasedNode(node));
  } catch {
    return false;
  }
}

/** Blockers for the delivery gate. A corrupted project approval file is never treated as approval. */
export async function purchaseGateFindings(
  project: ProjectStores,
  manifest: AssemblyManifest,
  versions: ReadonlyMap<string, VersionManifestEntry>,
): Promise<PurchaseFinding[]> {
  const approvals = await readProjectApprovals(project.cwd);
  const items = purchaseItemsFromManifest({
    manifest, versions, decisions: approvals.decisions, menuEntries: [], projectKey: projectKey(project.cwd),
  });
  if (items.length === 0) return [];
  if (!approvals.readable) {
    return [{
      severity: 'blocked',
      code: 'purchase-approvals-unreadable',
      detail: `${purchaseApprovalsPath(project.cwd)} is unreadable; purchase approvals were not applied. Fix or remove the file before delivery.`,
    }];
  }
  const findings: PurchaseFinding[] = [];
  const show = (list: PurchaseItem[]) => list.slice(0, 8).map((item) => `${item.name} [${item.ref}]`).join(', ')
    + (list.length > 8 ? ` … (+${list.length - 8})` : '');
  const pending = items.filter((item) => item.status === 'pending');
  if (pending.length > 0) {
    findings.push({
      severity: 'blocked',
      code: 'purchase-unapproved',
      detail: `${pending.length} purchased part(s) have no user purchase approval for this project: ${show(pending)}. ` +
        'Use cad_deliver({ action: "purchase", args: { op: "pending" } }) and record the user\'s decision.',
    });
  }
  const rejected = items.filter((item) => item.status === 'rejected');
  if (rejected.length > 0) {
    findings.push({
      severity: 'blocked',
      code: 'purchase-rejected',
      detail: `${rejected.length} purchased part(s) were REJECTED by the user for this project: ${show(rejected)}. Replace them or record a new user decision.`,
    });
  }
  return findings;
}

// The appearance budget skeleton (G2, 2026-12-02).
//
// WHY. `assembly/budget.json` was the only appearance artifact with no writer:
// 25 manifests, 5 budgets (4 of them eval fixtures), 0 projects declaring
// `exposure` and 0 declaring `maxVisibleSharpMm`. A rule that needs a file
// nobody knows how to write is a rule nobody follows.
//
// WHAT it does, on the FIRST successful write of a manifest:
//   groups  — one per `group` already present on the parts (never invented)
//   exposure— "mixed" (Q2: both exterior and internal are judged, no exemption)
//   envelope— omitted, ALWAYS
//   overruns— []
//
// The envelope is not derived from `brief.limits`: limits are SIZES ("at most
// 600 mm wide"), and an envelope is a POSITIONED box — turning one into the other
// needs an assembly origin the user never chose (2026-12-02). The size limit is
// judged against the measured extent instead; a human writes `envelope` when the
// machine must also sit somewhere in particular.
//
// It never overwrites: the file is created with O_EXCL, so a hand-written budget
// (or a second call) is left byte-for-byte alone.

import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { flattenParts, type AssemblyManifest, type ManifestNode } from './manifest.ts';

export interface BudgetSkeletonResult {
  /** Absolute path of assembly/budget.json (next to the manifest). */
  path: string;
  /** True only when this call created the file. */
  created: boolean;
  /** Group ids written into the skeleton (empty when not created). */
  groups: string[];
}

/** Group ids present on parts, in first-seen order, without inventing any. */
export function groupIds(root: ManifestNode): string[] {
  const seen = new Set<string>();
  for (const part of flattenParts(root)) {
    const id = typeof part.node.group === 'string' ? part.node.group.trim() : '';
    if (id) seen.add(id);
  }
  return [...seen];
}

/**
 * Printed parts with no group, as one info line each.
 *
 * Printed is the default role (`purchased` / `reference` are the explicit
 * exceptions), and a group is what budget.json and appearance attribution hang
 * on. A small part may legitimately have none, so this is info — never a
 * finding, never a block.
 */
export function missingGroupNotes(root: ManifestNode, cap = 8): string[] {
  const missing = flattenParts(root)
    .filter((p) => p.node.role !== 'purchased' && p.node.role !== 'reference')
    .filter((p) => !(typeof p.node.group === 'string' && p.node.group.trim()))
    .map((p) => `${p.id} (${p.node.name || p.id})`);
  const shown = missing.slice(0, cap).map((name) =>
    `info: ${name} is printed but has no group — groups are what budget.json and appearance attribution hang on. A small part may have none.`);
  if (missing.length > cap) shown.push(`info: …and ${missing.length - cap} more printed part(s) without a group.`);
  return shown;
}

/**
 * Create the budget skeleton when it is missing. Idempotent; never overwrites.
 */
export async function ensureBudgetSkeleton(
  manifestPath: string,
  manifest: AssemblyManifest,
): Promise<BudgetSkeletonResult> {
  const path = join(dirname(manifestPath), 'budget.json');
  const groups = groupIds(manifest.root);
  const budget = {
    schemaVersion: 1,
    product: manifest.name || 'assembly',
    groups: groups.map((id) => ({ id, exposure: 'mixed' as const })),
    overruns: [] as unknown[],
    note: 'skeleton: exposure defaults to mixed and is ATTRIBUTION only — it never exempts a group from judgement. envelope is left empty on purpose: a whole-machine box is a POSITIONED criterion you declare (brief.limits is judged separately as a SIZE), and filling it from the measured bbox would make it agree with whatever was modelled.',
  };
  const text = `${JSON.stringify(budget, null, 2)}\n`;
  try {
    await writeFile(path, text, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return { path, created: false, groups: [] };
    }
    throw error;
  }
  return { path, created: true, groups };
}

/**
 * Which budget file a check should read.
 *
 * Explicit `budgetPath` always wins. Otherwise the sibling of the manifest
 * (`assembly/budget.json`) is used WHEN IT EXISTS — that default is what makes
 * the skeleton written by write_assembly usable without the model having to
 * remember a second path. No sibling, no budget: returns null, and the check
 * runs declared-threshold-only (never inventing a criterion).
 */
export function budgetPathFor(manifestPath: string, requested: string | undefined, cwd: string): string | null {
  const wanted = requested?.trim();
  if (wanted) return isAbsolute(wanted) ? wanted : join(cwd, wanted);
  const sibling = join(dirname(manifestPath), 'budget.json');
  return existsSync(sibling) ? sibling : null;
}

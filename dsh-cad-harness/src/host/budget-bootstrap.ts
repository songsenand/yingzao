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
//   envelope— omitted, or DERIVED from `brief.limits`
//   overruns— []
//
// Deriving the envelope is deliberate and not a tautology: `brief.limits` is a
// PREMISE the user declared ("it must fit in this box"), so judging against it
// says something. Filling it from the MEASURED bbox would make the budget agree
// with whatever was modelled — that is the tautology G2 refuses.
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
  /** True when the top-level envelope was derived from brief.limits. */
  envelopeFromLimits: boolean;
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

function envelopeOf(manifest: AssemblyManifest): Record<string, [number, number]> | null {
  const limits = manifest.root.brief?.limits;
  if (!limits || limits.source === 'none') return null;
  const axes = ['x', 'y', 'z'] as const;
  const out: Record<string, [number, number]> = {};
  for (const axis of axes) {
    const pair = limits[axis];
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    out[axis] = [pair[0], pair[1]];
  }
  return out;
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
  const envelope = envelopeOf(manifest);
  const budget = {
    schemaVersion: 1,
    product: manifest.name || 'assembly',
    groups: groups.map((id) => ({ id, exposure: 'mixed' as const })),
    overruns: [] as unknown[],
    ...(envelope ? { envelope } : {}),
    note: envelope
      ? 'skeleton: exposure defaults to mixed; envelope derived from brief.limits (a declared premise, not a measured bbox).'
      : 'skeleton: exposure defaults to mixed; envelope left empty on purpose — declare a limit in brief.limits, do not fill it from the measured bbox.',
  };
  const text = `${JSON.stringify(budget, null, 2)}\n`;
  try {
    await writeFile(path, text, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return { path, created: false, groups: [], envelopeFromLimits: false };
    }
    throw error;
  }
  return { path, created: true, groups, envelopeFromLimits: envelope !== null };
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

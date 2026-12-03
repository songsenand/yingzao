// Roll ONE part back to an earlier version — as a NEW version, never a rewrite.
//
// WHY A NEW VERSION: evidence (runs) is keyed by version id. Pointing the
// contract back at v012 leaves v012's runs fresh, so the rollback would be
// exempt from re-verification. Copying the old geometry into a new version is
// the only way to make "re-verify" true. See docs/dev/REVERT-PLAN.md.
//
// WHY IT RE-POINTS THE CONTRACT IN THE SAME CALL: a head the design does not use
// is an ambiguity, not a decision. The rollback is complete only when the
// contract cites the new version.
//
// WHY IT REFUSES SO MUCH: the head and the artifacts that depend on it (contract
// nodes, interface datums, merged bodies) do not update together. Moving only
// the head leaves a half-old/half-new corpus that every other check would accept.

import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ProjectStores } from './project.ts';
import { findPartById, isPartRetired } from './parts.ts';
import { listRuns } from './runs.ts';
import { listVersions, readVersionDatums, revertVersion, type VersionManifestEntry } from './version.ts';
import { newestVersionPerPart } from './latest.ts';
import { readContractState, resolveContractPath, writeAssemblyContract } from './assembly-contract.ts';
import { isWatertight, parseBinaryStl, shellCount } from './mesh.ts';
import { affectedChecks } from './delivery-audit.ts';
import type { ManifestNode } from './manifest.ts';

export interface RevertInput {
  versionId: string;
  reason?: string;
  dryRun?: boolean;
  actor?: { sessionId?: string; source?: string };
}

export interface RevertResult {
  dryRun: boolean;
  part: string;
  partId: string;
  /** The version the contract used; this rollback replaces it. */
  fromVersion: string;
  /** The version now used (a predicted id under dryRun). */
  newVersion: string;
  repointed: { id: string; name: string }[];
  contractRevision?: number;
  /** Check kinds whose only evidence is the replaced version — re-run them. */
  staleKinds: string[];
  journal?: string;
  next: string[];
}

const JOURNAL = 'journal.jsonl';

function collectMembers(root: ManifestNode, partId: string, partOf: Map<string, string | null>): { id: string; name: string; version: string }[] {
  const out: { id: string; name: string; version: string }[] = [];
  const walk = (node: ManifestNode): void => {
    if (node.kind === 'part' && typeof node.version === 'string' && partOf.get(node.version) === partId) {
      out.push({ id: node.id, name: String(node.name ?? node.id), version: node.version });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return out;
}

function lostDatums(root: ManifestNode, memberIds: Set<string>, datums: Set<string>): string[] {
  const lost: string[] = [];
  const walk = (node: ManifestNode): void => {
    for (const iface of node.interfaces ?? []) {
      for (const side of ['a', 'b'] as const) {
        const address = String(iface[side] ?? '');
        const dot = address.indexOf('.');
        if (dot <= 0) continue;
        const childId = address.slice(0, dot);
        const datum = address.slice(dot + 1);
        if (memberIds.has(childId) && !datums.has(datum)) lost.push(`${iface.id}: ${address}`);
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return lost;
}

function predictedNextId(versions: readonly VersionManifestEntry[]): string {
  const nums = versions.map((v) => /^v(\d+)$/.exec(v.id)).filter((m): m is RegExpExecArray => m !== null).map((m) => Number(m[1]));
  return `v${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')}`;
}

export async function revertPartVersion(project: ProjectStores, input: RevertInput): Promise<RevertResult> {
  const versionId = String(input.versionId ?? '').trim();
  if (!versionId) throw new Error('revert: versionId is required');
  const all = await listVersions(project.store);
  const target = all.find((v) => v.id === versionId);
  if (!target) throw new Error(`revert: "${versionId}" is not a version in this project`);
  if (!target.partId) throw new Error(`revert: ${versionId} is not attached to a part (a legacy row) — there is no part to roll back`);
  const part = await findPartById(project.partStore, target.partId);
  if (!part) throw new Error(`revert: part ${target.partId} (${versionId}) is missing from the part store`);
  if (isPartRetired(part)) {
    throw new Error(`revert: part "${part.name}" is retired — a retired part is not rolled back, it is redrawn (unretire it explicitly if that was a mistake)`);
  }
  if (newestVersionPerPart(all).get(part.id) === versionId) {
    throw new Error(`revert: ${versionId} is already the newest version of "${part.name}"; making the contract use it is a contract fix (cad_assembly write), not a rollback`);
  }
  const state = await readContractState(resolveContractPath(project.cwd));
  if (!state.manifest) throw new Error('revert: this project has no assembly contract — there is nothing to roll back into');
  const root = state.manifest.root;
  const partOf = new Map(all.map((v) => [v.id, v.partId ?? null]));
  const members = collectMembers(root, part.id, partOf);
  if (members.length === 0) {
    throw new Error(`revert: part "${part.name}" has no node in the contract — a variant is not a rollback target (iterate it with cad_part generate)`);
  }
  const inContract = [...new Set(members.map((m) => m.version))];
  if (inContract.length > 1) {
    throw new Error(`revert: the contract already mixes versions of "${part.name}" (${inContract.join(', ')}) — re-point them to one version first (one part, one version)`);
  }
  const displaced = inContract[0]!;
  const merged = all.filter((v) => v.source?.kind === 'merged' && (v.source.from ?? []).some((f) => f.versionId === displaced));
  if (merged.length > 0) {
    throw new Error(`revert: ${merged.length} merged version(s) were built from ${displaced} (${merged.slice(0, 5).map((v) => v.id).join(', ')}) — re-merge them from the rolled-back version, or keep ${displaced}`);
  }
  const stl = await readFile(join(project.store.root, 'versions', versionId, 'model.stl')).catch(() => null);
  if (!stl) throw new Error(`revert: ${versionId} has no model.stl — a rollback copies geometry, so there is nothing to copy`);
  const parsed = parseBinaryStl(stl);
  if (!isWatertight(parsed).watertight) throw new Error(`revert: ${versionId} is not watertight — it would fail the generate gate; fix it first`);
  const bodies = shellCount(parsed);
  if (bodies > 1) throw new Error(`revert: ${versionId} has ${bodies} disconnected bodies — a part must be one connected solid; fix it first`);
  const datums = await readVersionDatums(project.store, versionId);
  const datumNames = new Set([...datums.points, ...datums.axes, ...datums.planes, ...datums.cylinders].map((d) => d.name));
  const memberIds = new Set(members.map((m) => m.id));
  const lost = lostDatums(root, memberIds, datumNames);
  if (lost.length > 0) {
    throw new Error(`revert: ${lost.length} interface endpoint(s) would lose their datum on ${versionId} (${lost.slice(0, 6).join(', ')}) — declare the datum on ${versionId} first, or roll back to a version that carries it`);
  }
  const runs = await listRuns(project.runStore);
  const staleKinds = [...new Set(runs.filter((r) => !r.retiredAt && (r.sourceVersionIds ?? []).includes(displaced)).map((r) => r.kind))];
  const repointed = members.map((m) => ({ id: m.id, name: m.name }));

  if (input.dryRun) {
    return {
      dryRun: true, part: part.name, partId: part.id, fromVersion: displaced, newVersion: predictedNextId(all),
      repointed, staleKinds,
      next: [
        'run the checks again on the new version (printability / review / assembly / motion as claimed)',
        'then cad_deliver plan → audit',
        `history stays: ${displaced} and its runs remain, but they are no longer current evidence`,
      ],
    };
  }

  const newVersion = await revertVersion(project.store, versionId, input.reason ? { reason: input.reason } : {});
  const nextRoot = structuredClone(root);
  const rewrite = (node: ManifestNode): void => {
    if (node.kind === 'part' && memberIds.has(node.id)) node.version = newVersion;
    for (const child of node.children ?? []) rewrite(child);
  };
  rewrite(nextRoot);
  const written = await writeAssemblyContract(project, {
    mode: 'replace',
    root: nextRoot,
    expectedRevision: state.seal?.revision ?? 0,
    reason: `回退零件 ${part.name}: ${displaced} → ${newVersion}` + (input.reason ? `（${input.reason}）` : ''),
    ...(input.actor ? { actor: input.actor } : {}),
  });
  const journal = join(project.cwd, 'cad-data', JOURNAL);
  await mkdir(dirname(journal), { recursive: true });
  await appendFile(journal, JSON.stringify({
    at: new Date().toISOString(), kind: 'revert', partId: part.id, part: part.name,
    from: displaced, to: newVersion, ...(input.reason ? { reason: input.reason } : {}),
    ...(input.actor?.sessionId ? { by: input.actor.sessionId } : {}),
  }) + '\n');

  const affected = await affectedChecks(project, { changed: [newVersion] });
  const row = affected.parts.find((p) => p.partId === part.id) ?? null;
  return {
    dryRun: false, part: part.name, partId: part.id, fromVersion: displaced, newVersion,
    repointed,
    contractRevision: written.contractRevision,
    staleKinds: row ? row.staleKinds : staleKinds,
    journal,
    next: [
      ...(row?.next.map((n) => `${n.tool} ${JSON.stringify(n.args)}`) ?? []),
      'cad_deliver plan → audit: the new version needs its own evidence',
      `${displaced} and its runs stay as history, not current evidence`,
    ],
  };
}

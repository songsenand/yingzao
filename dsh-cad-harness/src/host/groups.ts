// Part groups (`attachedTo`): a member is assembled onto a host BEFORE the
// group enters, so it travels with the host and is covered by the host's path.
// The insertion sweep sees ONE rigid union, not the member separately — that is
// what makes "contact travels with the battery door" expressible without a fake
// per-part path.
//
// v1 scope: transitive membership, one root host, no nested assembly nodes and
// no printInPlace overlap (validation refuses both). The union is built by the
// same Manifold kernel the rest of validate_assembly uses (`merge_solids`).
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyAffine, partWorldAffine, type Affine } from './assembly-check.ts';
import type { FlatPart } from './manifest.ts';
import { parseBinaryStl, writeBinaryStl } from './mesh.ts';
import { ensurePythonWorker, workerScratchDir } from './python-worker.ts';
import type { VersionStore } from './version.ts';

export interface PartGroup {
  host: FlatPart;
  members: FlatPart[];
}

/** All groups in the manifest, keyed by ROOT host id. */
export function collectGroups(flats: readonly FlatPart[]): Map<string, PartGroup> {
  const byId = new Map(flats.map((f) => [f.node.id, f]));
  const rootOf = (id: string): string | null => {
    let cur = id;
    const seen = new Set<string>();
    while (true) {
      if (seen.has(cur)) return null; // a cycle is a structural error; do not hang
      seen.add(cur);
      const attached = byId.get(cur)?.node.attachedTo;
      if (!attached) return cur;
      cur = attached;
    }
  };
  const groups = new Map<string, PartGroup>();
  for (const flat of flats) {
    if (!flat.node.attachedTo) continue;
    const root = rootOf(flat.node.id);
    if (!root || root === flat.node.id) continue;
    const host = byId.get(root);
    if (!host) continue;
    let group = groups.get(root);
    if (!group) {
      group = { host, members: [] };
      groups.set(root, group);
    }
    group.members.push(flat);
  }
  return groups;
}

/** Part ids that are members (never top-level sweep parts). */
export function groupMemberIds(groups: ReadonlyMap<string, PartGroup>): Set<string> {
  return new Set([...groups.values()].flatMap((g) => g.members.map((m) => m.node.id)));
}

async function bakeWorldPart(path: string, affine: Affine, name: string): Promise<string> {
  const mesh = parseBinaryStl(await readFile(path));
  const out = new Float32Array(mesh.vertProperties.length);
  for (let i = 0; i < mesh.vertProperties.length; i += 3) {
    const p = applyAffine(affine, [mesh.vertProperties[i]!, mesh.vertProperties[i + 1]!, mesh.vertProperties[i + 2]!]);
    out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
  }
  const baked = { vertProperties: out, triVerts: mesh.triVerts };
  const outPath = join(await workerScratchDir(), `group-posed-${name}-${randomUUID()}.stl`);
  await writeFile(outPath, writeBinaryStl(baked, 'dsh-cad group posed part'));
  return outPath;
}

type WorkerPart = { name: string; path: string; transform?: { rotate?: number[]; translate?: number[] } };

async function workerPart(store: VersionStore, flat: FlatPart): Promise<WorkerPart | { error: string }> {
  const node = flat.node;
  if (!node.version) return { error: `group part "${node.id}" has no version` };
  const path = join(store.root, 'versions', node.version, 'model.stl');
  if (!existsSync(path)) return { error: `group part "${node.id}" has no model.stl` };
  if (flat.transform?.pose) {
    const world = await partWorldAffine(store, node);
    if (world.poseError) return { error: `group part "${node.id}": ${world.poseError}` };
    return { name: node.id, path: await bakeWorldPart(path, world.affine, node.id) };
  }
  return {
    name: node.id,
    path,
    transform: {
      rotate: (flat.transform?.rotate ?? [0, 0, 0]) as number[],
      translate: (flat.transform?.translate ?? [0, 0, 0]) as number[],
    },
  };
}

/**
 * Union the host + members into one world-space STL. The host's datum still
 * supplies the insertion axis; the union only answers "what moves together".
 */
export async function groupUnion(
  store: VersionStore,
  group: PartGroup,
): Promise<{ path: string } | { error: string }> {
  const parts: WorkerPart[] = [];
  for (const flat of [group.host, ...group.members]) {
    const p = await workerPart(store, flat);
    if ('error' in p) return p;
    parts.push(p);
  }
  try {
    const worker = await ensurePythonWorker();
    const out = join(await workerScratchDir(), `group-${group.host.node.id}-${randomUUID()}.stl`);
    await worker.request('merge_solids', { parts, out, header: `dsh-cad group ${group.host.node.id}` });
    return { path: out };
  } catch (e) {
    return { error: `group "${group.host.node.id}" could not be merged: ${(e as Error).message}` };
  }
}

/**
 * A root-level assembly node used as a subassembly unit (v1: a direct child of
 * the root may declare `insertions`; nested assemblies are containers inside it).
 */
export function assemblyUnits(root: FlatPart['node']): FlatPart['node'][] {
  return (root.children ?? []).filter((n) => n.kind === 'assembly');
}

export function unitLeafIds(unit: FlatPart['node']): string[] {
  const out: string[] = [];
  const walk = (n: FlatPart['node']) => {
    if (n.kind === 'part') out.push(n.id);
    for (const c of n.children ?? []) walk(c);
  };
  walk(unit);
  return out;
}

type MeshPart = { name: string; path: string; transform?: { rotate?: number[]; translate?: number[] } };

async function mergeParts(parts: MeshPart[], label: string): Promise<{ path: string } | { error: string }> {
  if (parts.length === 0) return { error: `${label} has no geometry to merge` };
  try {
    const worker = await ensurePythonWorker();
    const out = join(await workerScratchDir(), `unit-${label}-${randomUUID()}.stl`);
    await worker.request('merge_solids', { parts, out, header: `dsh-cad unit ${label}` });
    return { path: out };
  } catch (e) {
    return { error: `${label} could not be merged: ${(e as Error).message}` };
  }
}

async function partMesh(store: VersionStore, node: FlatPart['node']): Promise<MeshPart | { error: string }> {
  if (!node.version) return { error: `part "${node.id}" has no version` };
  const path = join(store.root, 'versions', node.version, 'model.stl');
  if (!existsSync(path)) return { error: `part "${node.id}" has no model.stl` };
  if (node.transform?.pose) {
    const world = await partWorldAffine(store, node);
    if (world.poseError) return { error: `part "${node.id}": ${world.poseError}` };
    return { name: node.id, path: await bakeWorldPart(path, world.affine, node.id) };
  }
  return {
    name: node.id,
    path,
    transform: {
      rotate: (node.transform?.rotate ?? [0, 0, 0]) as number[],
      translate: (node.transform?.translate ?? [0, 0, 0]) as number[],
    },
  };
}

/**
 * Mesh of an assembly node IN ITS PARENT FRAME. Children parts carry their own
 * local transform; a child assembly is recursively placed in this frame, so the
 * result composes arbitrary nesting without a separate affine walk. The node's
 * own transform is applied last, which puts the unit in the parent frame.
 */
async function assemblyMeshInParent(
  store: VersionStore,
  node: FlatPart['node'],
): Promise<{ path: string } | { error: string }> {
  const childParts: MeshPart[] = [];
  for (const child of node.children ?? []) {
    if (child.kind === 'part') {
      const p = await partMesh(store, child);
      if ('error' in p) return p;
      childParts.push(p);
    } else {
      const u = await assemblyMeshInParent(store, child);
      if ('error' in u) return u;
      // Already in this node's frame: no second placement.
      childParts.push({ name: child.id, path: u.path });
    }
  }
  const union = await mergeParts(childParts, `${node.id}-local`);
  if ('error' in union) return union;
  const t = node.transform;
  if (!t || ((t.rotate ?? [0, 0, 0]).every((v) => v === 0) && (t.translate ?? [0, 0, 0]).every((v) => v === 0))) {
    return union;
  }
  return mergeParts([{
    name: node.id,
    path: union.path,
    transform: { rotate: (t.rotate ?? [0, 0, 0]) as number[], translate: (t.translate ?? [0, 0, 0]) as number[] },
  }], `${node.id}-placed`);
}

/** World-frame union of a root-level subassembly unit. */
export async function unitUnion(
  store: VersionStore,
  node: FlatPart['node'],
): Promise<{ path: string } | { error: string }> {
  return assemblyMeshInParent(store, node);
}

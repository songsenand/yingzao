// Retiring a part is a corpus change WITH a contract consequence.
//
// The parts index is append-only today, so an abandoned half of a design stays in
// the navigator and the whole-machine preview forever. Deleting the part is not an
// option: its versions keep `partId` (they would resurface under the `p000`
// bucket), the assembly contract still pins versions (the machine preview would
// keep drawing it), and deleting versions turns their STLs into
// `unregistered-geometry` blocked findings. Run retirement already solved this
// shape of problem (`runs.ts`: a third state, a mandatory reason, no deletion).
//
// A retirement also has to touch `assembly.json`: a node that pins a retired
// part's version is a ghost. It stays structurally valid (the version file is
// still there), keeps costing `flattenParts` geometry loads and pairwise checks,
// and inflates BOM/interface counts. So the default is to remove exactly those
// nodes — through the SEALED writer (`writeAssemblyContract`), with the same
// reason recorded in `assembly/changes/`. Never by editing the JSON directly:
// that is the difference between a recorded design change and hiding evidence.
//
// `contract: 'keep'` is the explicit exception: the part retires now, the nodes
// stay, and the delivery audit keeps the project red until they are cleaned.

import { allInterfaces, type ManifestNode } from './manifest.ts';
import { normalizeName, type PartEntry } from './parts.ts';
import { readContractState, resolveContractPath, writeAssemblyContract } from './assembly-contract.ts';
import type { ProjectStores } from './project.ts';

export interface RetireImpactNode {
  id: string;
  name: string;
  version: string | null;
  /** Node ids from the root to this node, inclusive. */
  path: string[];
  /** Not a direct child of the root: the contract writer's `remove` cannot reach it. */
  nested: boolean;
}

export interface RetireImpact {
  nodes: RetireImpactNode[];
  /** Root-level interfaces whose endpoint names a removed node. */
  interfaces: string[];
  /** True when every ghost is a direct child of the root (the removable set). */
  removable: boolean;
}

export interface ContractCascadeResult {
  revision: number;
  changeId: string | null;
  changed: boolean;
  removedNodes: string[];
  removedInterfaces: string[];
}

const refNameOf = (node: ManifestNode): string => {
  const declared = (node as unknown as { part?: unknown }).part;
  if (typeof declared === 'string' && declared.trim()) return declared.trim();
  return String(node.name ?? node.id ?? '');
};

/**
 * Find the assembly nodes that belong to the parts being retired.
 *
 * Two independent signals, because both node shapes exist in the corpus: the
 * pinned `version` (authoritative — it carries the part id) and the node's part
 * name (`part` in the older shape, `name` in the newer one). A node matching
 * either is a ghost; matching only by name would miss a renamed node, matching
 * only by version would miss a BOM-only stock node.
 */
export function computeRetireImpact(root: ManifestNode, entries: readonly PartEntry[]): RetireImpact {
  const versionIds = new Set(entries.flatMap((p) => p.versionIds));
  const names = new Set(entries.map((p) => normalizeName(p.name)));
  const nodes: RetireImpactNode[] = [];

  const walk = (node: ManifestNode, path: string[]): void => {
    for (const child of node.children ?? []) {
      const childPath = [...path, child.id];
      if (child.kind === 'part') {
        const version = typeof child.version === 'string' ? child.version : null;
        const ghost = (version !== null && versionIds.has(version)) || names.has(normalizeName(refNameOf(child)));
        if (ghost) {
          nodes.push({
            id: child.id,
            name: refNameOf(child),
            version,
            path: childPath,
            nested: childPath.length > 2,
          });
        }
      }
      walk(child, childPath);
    }
  };
  walk(root, [root.id]);

  const rootGhostIds = new Set(nodes.filter((n) => !n.nested).map((n) => n.id));
  const interfaces = rootGhostIds.size === 0
    ? []
    : allInterfaces(root)
      .filter(({ ownerPath, iface }) => {
        if (ownerPath.length !== 1) return false; // interfaces on the root only
        const prefix = (address: string): string => {
          const dot = address.indexOf('.');
          return dot > 0 ? address.slice(0, dot) : '';
        };
        return rootGhostIds.has(prefix(iface.a)) || rootGhostIds.has(prefix(iface.b));
      })
      .map(({ iface }) => iface.id);

  return {
    nodes,
    interfaces,
    removable: nodes.every((n) => !n.nested),
  };
}

export interface CascadeOptions {
  reason: string;
  /** 'cascade' (default) = remove ghosts in one sealed revision; 'keep' = leave them, audit goes red. */
  contract?: 'cascade' | 'keep';
  manifestPath?: string;
}

export interface CascadeOutcome {
  impact: RetireImpact;
  /** True when the caller chose 'keep' and ghosts remain in the contract. */
  pending: boolean;
  contract: ContractCascadeResult | null;
}

/**
 * Apply the contract half of a retirement. Call this BEFORE marking the parts
 * retired: if the sealed write fails, nothing is retired and the corpus is
 * unchanged. (Contract-first also means the failure message names the real
 * problem — a stale revision — instead of leaving a half-retired state.)
 */
export async function cascadeRetireContract(
  project: ProjectStores,
  entries: readonly PartEntry[],
  opts: CascadeOptions,
): Promise<CascadeOutcome> {
  const target = resolveContractPath(project.cwd, opts.manifestPath);
  const state = await readContractState(target);
  const empty: RetireImpact = { nodes: [], interfaces: [], removable: true };
  if (!state.manifest) return { impact: empty, pending: false, contract: null };

  const impact = computeRetireImpact(state.manifest.root, entries);
  if (impact.nodes.length === 0) return { impact, pending: false, contract: null };
  if (opts.contract === 'keep') return { impact, pending: true, contract: null };
  if (!impact.removable) {
    const paths = impact.nodes.filter((n) => n.nested).map((n) => n.path.join('/'));
    throw new Error(
      `retire_part: ${paths.length} node(s) for this part live inside a sub-assembly (${paths.join(', ')}); ` +
      'write_assembly remove currently reaches root children only. Remove them with a contract write that targets their owner, ' +
      'or pass contract:"keep" and clean the contract before delivery.',
    );
  }

  const names = entries.map((p) => `${p.name} (${p.id})`).join('、');
  const result = await writeAssemblyContract(project, {
    manifestPath: opts.manifestPath,
    mode: 'merge',
    expectedRevision: state.seal?.revision ?? 0,
    reason: `注销零件 ${names}：${opts.reason}`,
    // merge needs a root patch; an id-only patch changes nothing but satisfies
    // the writer, and `remove` is what actually edits the tree.
    root: { id: state.manifest.root.id },
    remove: {
      children: impact.nodes.map((n) => n.id),
      interfaces: impact.interfaces,
    },
  });

  return {
    impact,
    pending: false,
    contract: {
      revision: result.contractRevision,
      changeId: result.changeId,
      changed: result.changed,
      removedNodes: impact.nodes.map((n) => n.id),
      removedInterfaces: impact.interfaces,
    },
  };
}

// Turn an assembly-check report into the step groups shown by the contract
// bench: one group per installable step (a root-level component carries all of
// its leaf descendants; a leaf host carries its attachedTo followers). Legacy
// reports without hierarchy still group by their flat root steps.
import { resolveAssemblyTree, type AssemblyCheckReportLike, type AssemblyLevelPlan } from './assembly-path.ts';

export interface AssemblyGroupNode {
  id: string;
  name: string;
  attachedTo?: string;
}

export interface AssemblyStepGroup {
  /** Stable UI key (step position + node id). */
  id: string;
  /** The step node id from the report (or `__other__` for parts outside every step). */
  nodeId: string;
  kind: 'component' | 'host' | 'other';
  /** Display name (component / host / part). */
  name: string;
  /** Manifest node ids in this group, in manifest order (plus report-only ids). */
  memberIds: string[];
}

export interface AssemblyGrouping {
  /** Number of installable steps in the report (excludes an "other" bucket). */
  stepCount: number;
  groups: AssemblyStepGroup[];
}

/**
 * Group every manifest node by its assembly step.
 *
 * The root plan's steps are authoritative for what is an installable step.
 * A component node contributes all leaf descendants (the whole subtree); a
 * leaf step contributes the host plus every node whose attachedTo chain roots
 * at it. Remaining nodes (waived / printed-in-place / unplayed rows) go into a
 * single `other` group so the side list accounts for all parts.
 */
export function buildAssemblyGroups(
  report: AssemblyCheckReportLike,
  nodes: readonly AssemblyGroupNode[],
  opts: { levelNames?: Readonly<Record<string, string>> } = {},
): AssemblyGrouping {
  const plan = resolveAssemblyTree(report, nodes.map((n) => n.id));
  const root = plan.root;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const orderedIds = nodes.map((n) => n.id);
  const levelName = (id: string): string => opts.levelNames?.[id] ?? byId.get(id)?.name ?? id;
  const rootHostOf = (id: string): string => {
    let cur = id;
    const seen = new Set<string>();
    while (!seen.has(cur)) {
      seen.add(cur);
      const host = byId.get(cur)?.attachedTo;
      if (!host || !byId.has(host)) return cur;
      cur = host;
    }
    return cur;
  };
  const walkedLeafIds = (level: AssemblyLevelPlan): string[] => {
    const out: string[] = [];
    const add = (id: string) => { if (!out.includes(id)) out.push(id); };
    for (const part of level.parts) add(part);
    for (const child of Object.values(level.units)) for (const leaf of walkedLeafIds(child)) add(leaf);
    return out;
  };
  const inManifest = (ids: readonly string[]): string[] => {
    const wanted = new Set(ids);
    return orderedIds.filter((id) => wanted.has(id));
  };
  const groups: AssemblyStepGroup[] = [];
  const grouped = new Set<string>();
  root.steps.forEach((step, index) => {
    const component = root.units[step.nodeId];
    let memberIds: string[];
    let kind: 'component' | 'host';
    let name: string;
    if (component) {
      memberIds = inManifest(walkedLeafIds(component));
      kind = 'component';
      name = levelName(step.nodeId);
    } else {
      memberIds = inManifest(orderedIds.filter((id) => rootHostOf(id) === step.nodeId));
      if (!memberIds.includes(step.nodeId) && byId.has(step.nodeId)) memberIds.unshift(step.nodeId);
      kind = 'host';
      name = byId.get(step.nodeId)?.name ?? levelName(step.nodeId);
    }
    if (memberIds.length === 0) return;
    for (const id of memberIds) grouped.add(id);
    groups.push({
      id: `step-${index + 1}-${step.nodeId}`,
      nodeId: step.nodeId,
      kind,
      name,
      memberIds,
    });
  });
  const leftovers = orderedIds.filter((id) => !grouped.has(id));
  if (leftovers.length > 0) {
    groups.push({
      id: 'other',
      nodeId: '__other__',
      kind: 'other',
      name: '',
      memberIds: leftovers,
    });
  }
  return { stepCount: root.steps.length, groups };
}

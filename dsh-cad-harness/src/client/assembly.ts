import { t as tr } from './i18n.ts';
// The MACHINE as a browsing object: what an assembly manifest says the project
// IS, reduced to the two facts the navigator needs.
//
// WHY: `assembly.json` already models the machine (root → part nodes → part@version
// with transforms), but the panel only ever saw the RUNS that audited it — split
// across 仿真 / 检查 / 组件 / 契约. microscope5's 69 runs are 59 machine-level; with
// no machine object they had no home, and the navigator's top level was a pile of
// four run categories instead of "the machine, its 16 parts, and the loose files".
//
// Pure and dependency-free so it is testable without a DOM (accept-machine.mjs).

export interface MachineNode {
  /** Node id inside the manifest (e.g. `base`, `stirrupL`). */
  id: string;
  /** Part NAME the node references (the manifest's `part` field). */
  part: string;
  /** Version pinned by the node, when it declares one. */
  version: string | null;
  /** Host node id when this node is assembled onto another part (group member). */
  attachedTo?: string;
  /**
   * BOM facts the manifest MAY carry (schema: qty / material / source / stockRef).
   * They were dropped by the reader, so the panel could not even say whether a
   * BOM existed — "no list" and "empty list" looked identical. Kept verbatim:
   * absent means "not declared", which is information, not zero.
   */
  qty?: number;
  /**
   * Identity colour (#rrggbb) for COMMUNICATION: the same part must be the same
   * colour for the agent and for the human. Only used where colour already
   * exists (assembly + playback rendering) — never to decorate a table.
   */
  color?: string;
  material?: string;
  source?: string;
  stockRef?: string;
  /**
   * Manufacturing process for this node (schema: `process.id` + who decided it).
   * The BOM export prints the id and marks an unconfirmed agent recommendation —
   * a recommendation is not a settled process, and a CSV reaches a quote.
   */
  process?: { id: string; source?: string; confirmedBy?: string };
  /**
   * Authored placement, the same convention the host's Manifold path uses
   * (R = Rz·Ry·Rx, then translate). `pose` is not read here: the 3D preview
   * needs a rigid transform, and a pose is a rotation about a datum that only
   * the host can resolve; a node carrying only `pose` stays untransformed and
   * the preview says so by not pretending.
   */
  translate?: [number, number, number];
  rotate?: [number, number, number];
  /** Assembly level node id that directly owns this part (root id for top-level parts). */
  levelId?: string;
}

/** One assembly tree level read from the manifest (root or a subassembly node). */
export interface MachineLevel {
  id: string;
  parent?: string;
  name?: string;
  /** Direct children ids (parts and subassembly nodes). */
  children: string[];
}

export interface MachineInterface {
  id: string;
  a: string;
  b: string;
  type?: string;
  severity?: string;
  tolerance?: { min: number; max: number };
  nominal?: { quantity?: string; value?: number };
  check?: string;
  note?: string;
}

export interface Machine {
  /** Human name: the manifest's `name`, else the root's, else "整机". */
  name: string;
  /** Part nodes in manifest order (duplicates kept: two hangers are two nodes). */
  nodes: MachineNode[];
  /** Assembly tree levels (root first, then nested assemblies in manifest order). */
  levels: MachineLevel[];
  /** Distinct part names — what the navigator's "16 零件" line counts. */
  distinctParts: number;
  /**
   * How much of a CONTRACT this manifest actually is. A count of interfaces is not
   * a contract: an interface with no tolerance is unevaluable, and a BOM node with
   * no qty/material is a name. The card says so instead of letting "25 接口" imply
   * 25 checked requirements.
   */
  contract: { interfaces: number; withTolerance: number };
  /** Interface declarations in manifest order (the contract's current wording). */
  interfaces: MachineInterface[];
}

/**
 * Reduce an `assembly.json` payload to a {@link Machine}, or null when there is
 * no usable machine (no root, or no part nodes — a bare manifest is not a machine).
 *
 * Nested assemblies are walked: a child of kind `assembly` contributes its own
 * part nodes, so a sub-assembly does not hide half the machine.
 */
export function parseMachine(raw: unknown): Machine | null {
  const doc = raw as { name?: unknown; root?: unknown } | null;
  const root = doc?.root as { id?: unknown; kind?: unknown; name?: unknown; children?: unknown } | undefined;
  if (!doc || !root) return null;

  const nodes: MachineNode[] = [];
  const levels: MachineLevel[] = [];
  const walk = (
    n: { kind?: unknown; id?: unknown; part?: unknown; name?: unknown; version?: unknown; children?: unknown },
    parentLevelId?: string,
    isRoot = false,
  ): void => {
    if (!n) return;
    let levelId = parentLevelId;
    if (n.kind === 'assembly' || isRoot) {
      const ownId = typeof n.id === 'string' && n.id ? n.id : isRoot ? 'root' : parentLevelId;
      if (ownId) {
        levelId = ownId;
        const children = Array.isArray(n.children)
          ? n.children.map((c) => (c && typeof (c as { id?: unknown }).id === 'string' ? (c as { id: string }).id : '')).filter(Boolean)
          : [];
        if (!levels.some((l) => l.id === ownId)) {
          levels.push({
            id: ownId,
            ...(parentLevelId ? { parent: parentLevelId } : {}),
            ...(typeof n.name === 'string' && n.name.trim() ? { name: n.name.trim() } : {}),
            children,
          });
        }
      }
    }
    // Two node shapes exist in the corpus: `part` (toy-balance) and `name`
    // (microscope5). The schema allows both, so the reader must too — reading only
    // `part` silently produced "no machine" for a perfectly good manifest.
    const ref = typeof n.part === 'string' && n.part.trim()
      ? n.part.trim()
      : typeof n.name === 'string' && n.name.trim() ? n.name.trim() : '';
    if (n.kind === 'part' && ref) {
      const node: MachineNode = {
        id: typeof n.id === 'string' && n.id ? n.id : String(nodes.length + 1),
        part: ref,
        version: typeof n.version === 'string' && n.version ? n.version : null,
        ...(levelId ? { levelId } : {}),
      };
      const with0 = n as { qty?: unknown; color?: unknown; material?: unknown; source?: unknown; stockRef?: unknown; attachedTo?: unknown };
      if (typeof with0.attachedTo === 'string' && with0.attachedTo) node.attachedTo = with0.attachedTo;
      if (typeof with0.qty === 'number') node.qty = with0.qty;
      if (typeof with0.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(with0.color)) node.color = with0.color;
      if (typeof with0.material === 'string' && with0.material) node.material = with0.material;
      if (typeof with0.source === 'string' && with0.source) node.source = with0.source;
      if (typeof with0.stockRef === 'string' && with0.stockRef) node.stockRef = with0.stockRef;
      const withProcess = n as { process?: { id?: unknown; source?: unknown; confirmedBy?: unknown } };
      if (typeof withProcess.process?.id === 'string' && withProcess.process.id) {
        node.process = {
          id: withProcess.process.id,
          source: typeof withProcess.process.source === 'string' ? withProcess.process.source : undefined,
          confirmedBy: typeof withProcess.process.confirmedBy === 'string' ? withProcess.process.confirmedBy : undefined,
        };
      }
      const tf = (n as { transform?: { translate?: unknown; rotate?: unknown } }).transform;
      const triple = (v: unknown): [number, number, number] | undefined =>
        Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))
          ? [v[0] as number, v[1] as number, v[2] as number]
          : undefined;
      const translate = triple(tf?.translate);
      const rotate = triple(tf?.rotate);
      if (translate) node.translate = translate;
      if (rotate) node.rotate = rotate;
      nodes.push(node);
    }
    if (Array.isArray(n.children)) for (const child of n.children) walk(child as typeof n, levelId);
  };
  walk(root, undefined, true);
  if (nodes.length === 0) return null;

  const name = [doc.name, root.name, root.id]
    .find((x): x is string => typeof x === 'string' && x.trim().length > 0) ?? tr('ui.machine.name');

  // Interfaces live on the node that owns the pair they connect, so they are
  // collected during the same walk (a nested assembly contributes its own).
  // The counts and the rows come from ONE pass: the contract tab shows the
  // declared wording, not just how many lines it has.
  const interfaces: MachineInterface[] = [];
  let withTolerance = 0;
  const walkIfaces = (n: { interfaces?: unknown; children?: unknown }): void => {
    if (!n) return;
    if (Array.isArray(n.interfaces)) {
      for (const it of n.interfaces) {
        if (!it || typeof it !== 'object') continue;
        const row = it as Record<string, unknown>;
        const tol = row.tolerance as { min?: unknown; max?: unknown } | undefined;
        const hasTol = Boolean(tol && typeof tol.min === 'number' && typeof tol.max === 'number');
        if (hasTol) withTolerance++;
        const nominal = row.nominal as { quantity?: unknown; value?: unknown } | undefined;
        interfaces.push({
          id: typeof row.id === 'string' ? row.id : String(interfaces.length + 1),
          a: typeof row.a === 'string' ? row.a : '',
          b: typeof row.b === 'string' ? row.b : '',
          ...(typeof row.type === 'string' ? { type: row.type } : {}),
          ...(typeof row.severity === 'string' ? { severity: row.severity } : {}),
          ...(hasTol ? { tolerance: { min: tol!.min as number, max: tol!.max as number } } : {}),
          ...(nominal && typeof nominal === 'object'
            ? { nominal: { quantity: typeof nominal.quantity === 'string' ? nominal.quantity : undefined,
              value: typeof nominal.value === 'number' ? nominal.value : undefined } }
            : {}),
          ...(typeof row.check === 'string' ? { check: row.check } : {}),
          ...(typeof row.note === 'string' ? { note: row.note } : {}),
        });
      }
    }
    if (Array.isArray(n.children)) for (const c of n.children) walkIfaces(c as typeof n);
  };
  walkIfaces(root);

  return {
    name: name.trim(),
    nodes,
    levels,
    distinctParts: new Set(nodes.map((n) => n.part)).size,
    contract: { interfaces: interfaces.length, withTolerance },
    interfaces,
  };
}

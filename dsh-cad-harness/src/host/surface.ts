// Thin, data-free surface builder for the 9 job entries.
//
// A surface owns no lifecycle, no status and no second report. It only:
//   1. lists its ops (catalog),
//   2. explains one op's legacy parameters (help),
//   3. delegates an op to the already-wrapped legacy tool.
//
// This is intentionally one shared implementation, not nine bespoke modules.

import { defineTool } from '@deepseek-ai/dsh-tools';
import { argError } from './arg-error.ts';
import { callableProse } from './legacy-route.ts';
import { assertBriefReady, briefGateApplies } from './brief-gate.ts';
import { PROCESS_CATALOG } from './process-catalog.ts';
import { listShippedProfiles } from './process-profiles.ts';

export interface SurfaceMeta {
  /** Future surface id, e.g. "cad_inspect". */
  readonly id: string;
  /** Action name inside that surface, e.g. "measure". */
  readonly action: string;
  /** Optional short catalog line; falls back to the legacy description. */
  readonly summary?: string;
  /**
   * Optional compact renderer for this op. Surfaces otherwise pretty-print JSON;
   * an index that is one line per part should not pay for pretty-printed braces.
   */
  readonly render?: (value: unknown) => string;
  /**
   * Optional value trim applied AFTER the legacy body and before the model sees
   * the reply. The legacy contract stays whole for direct callers and acceptance
   * scripts; only the facade is shortened. `args` are the op arguments, so a trim
   * can honour an explicit `includePairs`/`maxPairs`.
   */
  readonly trim?: (value: unknown, args: Record<string, unknown>) => unknown;
  /**
   * Curated args for the runnable `help`/catalog example. Use this when the
   * generic "required fields only" example would be empty or misleading (e.g.
   * an object parameter whose nested shape is the hard part).
   */
  readonly helpExample?: Record<string, unknown>;
  /** Field/format notes the JSON schema cannot express (open JSON objects, units, aliases). */
  readonly helpNotes?: readonly string[];
}

export interface LegacyTool {
  readonly name: string;
  readonly description?: string;
  readonly parameters?: Record<string, unknown>;
  readonly execute?: (args: unknown, exec: unknown) => unknown;
  /** Phase-4 prototype: a tool declares its own route instead of a hand table. */
  readonly surface?: SurfaceMeta;
}

export interface SurfaceOp {
  /** Action name exposed by the surface. */
  readonly op: string;
  /** Legacy tool that owns the implementation. */
  readonly tool: string;
  /** One line for catalog(); not a replacement for the legacy description. */
  readonly summary: string;
  /** Optional compact renderer; see {@link SurfaceMeta.render}. */
  readonly render?: (value: unknown) => string;
  /** Optional value trim; see {@link SurfaceMeta.trim}. */
  readonly trim?: (value: unknown, args: Record<string, unknown>) => unknown;
  /** Curated args for the runnable example; see {@link SurfaceMeta.helpExample}. */
  readonly helpExample?: Record<string, unknown>;
  /** Extra field/format notes; see {@link SurfaceMeta.helpNotes}. */
  readonly helpNotes?: readonly string[];
}

/**
 * A placeholder for one required argument, chosen by declared type.
 *
 * `catalog`/`help` used to list the required NAMES only, so a caller still had
 * to guess the shape of the call. Every op now carries a runnable-looking
 * example; the values are deliberately placeholders (a quoted `<name>` for a
 * string, 0/[]/{}/false for the containers), because a made-up plausible value
 * (a real version id, a real datum) would read as advice and be wrong half the
 * time. Type-appropriate, so a number field never receives a quoted string.
 */
function placeholderValue(type: string, name: string): unknown {
  switch (type) {
    case 'number': return 0;
    case 'boolean': return false;
    case 'array': return [];
    case 'json': return {};
    default: return `<${name}>`;
  }
}

/** Build `{ surface, action, args }` for one op from its required parameters. */
export function exampleArgs(tool: LegacyTool | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const row of paramRows(tool?.parameters)) {
    if (row.required) out[row.name] = placeholderValue(row.type, row.name);
  }
  return out;
}

/** The one call a caller can paste: `cad_x({ action, args })`, JSON-encoded. */
export function exampleCall(
  surfaceName: string,
  action: string,
  tool: LegacyTool | undefined,
  example?: Record<string, unknown>,
): string {
  return `${surfaceName}({ action: ${JSON.stringify(action)}, args: ${JSON.stringify(example ?? exampleArgs(tool))} })`;
}

export interface SurfaceSpec {
  readonly name: string;
  readonly description: string;
  readonly ops: readonly SurfaceOp[];
  readonly timeoutMs?: number;
  /** True when this surface owns a delivery gate. */
  readonly gate?: boolean;
}

const RESERVED = new Set(['catalog', 'help']);

/** Op → legacy-tool wiring, attached for tests (never serialized to the model). */
export const SURFACE_OPS = Symbol.for('dsh-cad-harness.surface-ops');

/** Help metadata attached to a built surface (never serialized to the model). */
export const SURFACE_HELP = Symbol.for('dsh-cad-harness.surface-help');

export interface SurfaceHelpEntry {
  readonly spec: SurfaceSpec;
  readonly ops: ReadonlyMap<string, SurfaceOp>;
  readonly tools: ReadonlyMap<string, LegacyTool>;
}

function helpEntryOf(definition: unknown): SurfaceHelpEntry | undefined {
  return (definition as { [SURFACE_HELP]?: SurfaceHelpEntry } | null | undefined)?.[SURFACE_HELP];
}

function typeTag(spec: Record<string, unknown>): string {
  const type = typeof spec.type === 'string' ? spec.type : 'json';
  if (Array.isArray(spec.enum) && spec.enum.length > 0) {
    return `${type} ${spec.enum.map((v) => JSON.stringify(v)).join(' | ')}`;
  }
  if (type === 'array') return 'array';
  if (type === 'object') return spec.additionalProperties === true ? 'object (open)' : 'object';
  return type;
}

/**
 * Compact nested field outline for a parameter schema. The error path must name
 * the fields a caller can write without making it read source; `help` still
 * carries the full descriptions.
 */
/**
 * Normalize both parameter shapes to JSON schema: defineTool tools already
 * carry `{type:"object", properties, required}`, while surface-only legacy
 * tools (present/defer/invite/evidence) declare a flat field map with
 * `required:true` on each field. `help.schema` and the error outline must be
 * one shape regardless of which registration path a tool used.
 */
export function parameterSchema(parameters: Record<string, unknown> | undefined): Record<string, unknown> {
  const schema = (parameters ?? {}) as Record<string, unknown>;
  if (schema.properties && typeof schema.properties === 'object') return schema;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [name, raw] of Object.entries(schema)) {
    if (['type', 'properties', 'required', 'additionalProperties'].includes(name)) continue;
    const spec = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    properties[name] = spec;
    if (spec.required === true) required.push(name);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}

function proseSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(proseSchema);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = key === 'description' && typeof child === 'string'
        ? callableProse(child)
        : proseSchema(child);
    }
    return out;
  }
  return value;
}

export function schemaOutline(schema: unknown, depth = 0): string[] {
  if (!schema || typeof schema !== 'object') return [];
  const root = schema as Record<string, unknown>;
  const props = root.properties && typeof root.properties === 'object'
    ? root.properties as Record<string, unknown>
    : null;
  if (!props) return [];
  const required = new Set(Array.isArray(root.required) ? root.required.map(String) : []);
  const lines: string[] = [];
  for (const [name, raw] of Object.entries(props)) {
    const spec = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const req = required.has(name) || spec.required === true;
    lines.push(`${'  '.repeat(depth)}${name}: ${typeTag(spec)}${req ? ' (required)' : ''}`);
    if (spec.type === 'object' && spec.properties) {
      lines.push(...schemaOutline(spec, depth + 1));
    } else if (spec.type === 'array' && spec.items && typeof spec.items === 'object') {
      const item = spec.items as Record<string, unknown>;
      lines.push(`${'  '.repeat(depth + 1)}items: ${typeTag(item)}`);
      if (item.properties) lines.push(...schemaOutline(item, depth + 2));
    }
  }
  return lines;
}

/**
 * The help suffix appended to an invalid-input error for a CAD surface call.
 * It turns "that field is wrong" into "here are the accepted fields and one
 * runnable call", so the caller does not need a second round trip or the source.
 */
export function surfaceErrorHelp(definition: unknown, action: string | undefined): string | null {
  if (!action) return null;
  const name = (definition as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== 'string' || !name.startsWith('cad_')) return null;
  const help = helpEntryOf(definition);
  const entry = help?.ops.get(action);
  if (!help || !entry) return null;
  const tool = help.tools.get(entry.tool);
  const lines: string[] = [
    `call ${name}({ action: "help", args: { op: ${JSON.stringify(action)} } }) lists the accepted fields, full schema and notes`,
  ];
  const outline = schemaOutline(parameterSchema(tool?.parameters));
  if (outline.length > 0) lines.push(`accepted fields for ${action}:`, ...outline);
  for (const note of entry.helpNotes ?? []) lines.push(`note: ${callableProse(note)}`);
  lines.push(`example: ${exampleCall(name, action, tool, entry.helpExample)}`);
  const text = lines.join('\n');
  return text.length > 6000 ? `${text.slice(0, 5990)}…` : text;
}

/** Convert either the original flat declaration or defineTool's JSON schema. */
export function paramRows(parameters: Record<string, unknown> | undefined) {
  const schema = (parameters ?? {}) as Record<string, unknown>;
  const source = schema.properties && typeof schema.properties === 'object'
    ? schema.properties as Record<string, unknown>
    : schema;
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  return Object.entries(source)
    .filter(([name]) => !['type', 'properties', 'required', 'additionalProperties'].includes(name))
    .map(([name, raw]) => {
      const spec = (raw ?? {}) as Record<string, unknown>;
      return {
        name,
        type: typeof spec.type === 'string' ? spec.type : 'json',
        required: spec.required === true || required.has(name),
        description: typeof spec.description === 'string' ? spec.description : '',
      };
    });
}

/**
 * `args` is declared as JSON, but models routinely send it as a JSON string.
 * Accept both: a nested-object-only reader silently dropped every stringified
 * call and produced "missing required property dir"/"needs code or script".
 */
function parseSurfaceArgs(raw: unknown): Record<string, unknown> | undefined {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[a.length][b.length];
}

function nearest(names: readonly string[], name: string): string | null {
  const lower = name.toLowerCase();
  const prefix = names.find((candidate) => candidate.startsWith(lower));
  if (prefix) return prefix;
  let best: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of names) {
    const distance = editDistance(candidate, lower);
    if (distance < bestDistance) { best = candidate; bestDistance = distance; }
  }
  return bestDistance <= 3 ? best : null;
}

function missingTools(spec: SurfaceSpec, tools: ReadonlyMap<string, LegacyTool>): string[] {
  return spec.ops.filter((entry) => !tools.has(entry.tool)).map((entry) => entry.tool);
}

/** Derive a surface from the tools that declared `surface.id`. */
export function buildSurfaceFromToolMeta(
  name: string,
  description: string,
  tools: ReadonlyMap<string, LegacyTool>,
  opts?: { timeoutMs?: number; gate?: boolean },
) {
  const ops: SurfaceOp[] = [];
  for (const tool of tools.values()) {
    if (tool.surface?.id !== name) continue;
    ops.push({
      op: tool.surface.action,
      tool: tool.name,
      summary: tool.surface.summary ?? (tool.description ?? '').split('\n')[0].slice(0, 160),
      ...(tool.surface.render ? { render: tool.surface.render } : {}),
      ...(tool.surface.trim ? { trim: tool.surface.trim } : {}),
      ...(tool.surface.helpExample ? { helpExample: tool.surface.helpExample } : {}),
      ...(tool.surface.helpNotes?.length ? { helpNotes: tool.surface.helpNotes } : {}),
    });
  }
  if (ops.length === 0) throw new Error(`${name}: no tool declares this surface`);
  return buildSurface({ name, description, ops, timeoutMs: opts?.timeoutMs, gate: opts?.gate }, tools);
}

export function buildSurface(spec: SurfaceSpec, tools: ReadonlyMap<string, LegacyTool>) {
  const names = spec.ops.map((entry) => entry.op);
  for (const name of names) {
    if (RESERVED.has(name)) throw new Error(`${spec.name}: op "${name}" is reserved for catalog/help`);
  }
  if (new Set(names).size !== names.length) throw new Error(`${spec.name}: duplicate op name`);
  const missing = missingTools(spec, tools);
  if (missing.length) throw new Error(`${spec.name}: missing legacy tool(s): ${missing.join(', ')}`);

  const byOp = new Map(spec.ops.map((entry) => [entry.op, entry]));

  // The op COUNT in the description is derived, never typed: "lists the four
  // ops" was wrong for five of the nine surfaces (deliver had six, check eight)
  // and every new op made it wronger. `{n}` is substituted from the ledger the
  // surface is actually built from, so the text cannot drift again.
  const described = spec.description.replaceAll('{n}', String(spec.ops.length));

  const definition = defineTool({
    name: spec.name,
    description: described,
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: `catalog | help | ${names.join(' | ')}`,
      },
      args: {
        type: 'json',
        description: 'Op arguments; for help use { op: "<op>" }. Same fields as the legacy tool.',
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => {
        // catalog/help and ops without a compact renderer stay pretty JSON; an
        // op that declares one (the versions index) is a table, not a document.
        const action = (args as { action?: unknown } | undefined)?.action;
        const compact = typeof action === 'string' ? byOp.get(action)?.render : undefined;
        return [{ type: 'text', text: compact ? compact(value) : JSON.stringify(value, null, 2) }];
      },
    },
    isConcurrencySafe: () => false,
    timeoutMs: spec.timeoutMs ?? 600_000,
    async execute(rawArgs: unknown, exec: unknown) {
      const args = (rawArgs ?? {}) as { action?: unknown; args?: unknown };
      const action = typeof args.action === 'string' ? args.action : '';
      const inner = parseSurfaceArgs(args.args);

      if (action === 'catalog') {
        return {
          surface: spec.name,
          gate: Boolean(spec.gate),
          count: spec.ops.length,
          ops: spec.ops.map((entry) => ({
            op: entry.op,
            summary: callableProse(entry.summary),
            required: paramRows(tools.get(entry.tool)?.parameters)
              .filter((row) => row.required)
              .map((row) => row.name),
            example: exampleCall(spec.name, entry.op, tools.get(entry.tool), entry.helpExample),
          })),
        } as never;
      }

      if (action === 'help') {
        const wanted = typeof inner?.op === 'string' ? inner.op : '';
        // `help` with no op is the discovery step: a compact index instead of a
        // trip through docs/source. cad_session is the one global entry; the
        // other surfaces index themselves.
        if (!wanted) {
          if (spec.name === 'cad_session') {
            const groups = new Map<string, { id: string; ops: unknown[] }>();
            for (const tool of tools.values()) {
              const meta = tool.surface;
              if (!meta) continue;
              let group = groups.get(meta.id);
              if (!group) {
                group = { id: meta.id, ops: [] };
                groups.set(meta.id, group);
              }
              const summary = callableProse(meta.summary ?? (tool.description ?? '').split('\n')[0]).slice(0, 160);
              group.ops.push({
                action: meta.action,
                ...(summary ? { summary } : {}),
                required: paramRows(tool.parameters).filter((row) => row.required).map((row) => row.name),
                example: exampleCall(meta.id, meta.action, tool, meta.helpExample),
              });
            }
            return {
              guide: 'compact tool index',
              note: 'Discovery only; call this surface with { action: "help", args: { op } } for one op\'s full fields, notes and example. Do not read plugin source to learn a call shape — start here.',
              surfaces: [...groups.values()],
              processes: Object.values(PROCESS_CATALOG).map((process) => ({
                id: process.id,
                family: process.family,
                support: process.support,
                evaluator: process.verification.evaluator,
              })),
              profiles: await listShippedProfiles(),
              commonTraps: [
                'assembly write: root { id, kind: "assembly" }; children use kind: "part"|"assembly"; each insertions[] needs exactly one of along (datum on THIS part) or axis (world [x,y,z]).',
                'assembly interfaces: a/b are "<direct-child-id>.<datum>"; a nested child is addressed at its own level.',
                'assembly check: read judgement, not overallStatus; blocked-until is a sequence witness; grouped children travel with their host; use plan_paths to search sides.',
                'delivery: a version change invalidates runs/claims; run affected, refresh the exact checks, then audit. Stale runs are history; retire them in one batch.',
                'processes: brief.processes uses processes[].id; check_printability profileIds uses profiles[]. A prompt name not listed is a custom process/handoff, not an invented catalog id.',
                'geometry sanity: a sampled wall below 0.1 mm is flagged as a likely units/parameter error before it is treated as a process limit.',
              ],
            } as never;
          }
          return {
            surface: spec.name,
            ops: spec.ops.map((entry) => ({
              op: entry.op,
              summary: callableProse(entry.summary).slice(0, 160),
              required: paramRows(tools.get(entry.tool)?.parameters).filter((row) => row.required).map((row) => row.name),
              example: exampleCall(spec.name, entry.op, tools.get(entry.tool), entry.helpExample),
            })),
            note: 'Call help with {op} for full fields/notes. cad_session help (no op) lists every surface.',
          } as never;
        }
        const entry = byOp.get(wanted);
        if (!entry) {
          const suggestion = nearest(names, wanted);
          throw argError(
            spec.name,
            'args.op',
            `unknown op "${wanted}"${suggestion ? `; did you mean "${suggestion}"?` : ''}`,
            `one of ${names.join(' | ')}`,
            { received: wanted || undefined, example: `${spec.name}({ action: "help", args: { op: "${names[0]}" } })` },
          );
        }
        const tool = tools.get(entry.tool) as LegacyTool;
        return {
          op: entry.op,
          summary: callableProse(entry.summary),
          description: callableProse(tool.description ?? ''),
          parameters: paramRows(tool.parameters).map((row) => ({ ...row, description: callableProse(row.description) })),
          schema: proseSchema(parameterSchema(tool.parameters)),
          ...(entry.helpNotes?.length ? { notes: entry.helpNotes.map((note) => callableProse(note)) } : {}),
          example: exampleCall(spec.name, entry.op, tool, entry.helpExample),
        } as never;
      }

      const entry = byOp.get(action);
      if (!entry) {
        const suggestion = nearest(names, action);
        throw argError(
          spec.name,
          'action',
          `unknown action "${action}"${suggestion ? `; did you mean "${suggestion}"?` : ''}`,
          `catalog | help | ${names.join(' | ')}`,
          { received: action, example: `${spec.name}({ action: "catalog" })` },
        );
      }
      // Pre-work gate: design/evidence tools need a complete kickoff brief. The
      // tools that CREATE the brief (cad_assembly write/info) and reads are exempt;
      // see brief-gate.ts. An unbound session is skipped so the tool's own
      // "select a project" message stays the first thing the caller sees.
      if (briefGateApplies(spec.name, action)) await assertBriefReady(exec);
      const tool = tools.get(entry.tool);
      if (typeof tool?.execute !== 'function') {
        throw new Error(`${spec.name}: legacy tool "${entry.tool}" has no execute()`);
      }
      const value = await tool.execute(inner ?? {}, exec);
      return (entry.trim ? entry.trim(value, inner ?? {}) : value) as never;
    },
  });
  // Wiring metadata for acceptance: the model must not see the legacy op names
  // (they are not callable), but the surface→legacy mapping still has to be
  // auditable. A symbol keeps it off the JSON the model receives.
  Object.defineProperty(definition, SURFACE_OPS, { value: spec.ops, enumerable: true });
  Object.defineProperty(definition, SURFACE_HELP, {
    value: { spec, ops: byOp, tools } satisfies SurfaceHelpEntry,
    enumerable: true,
  });
  return definition;
}

// Design agreement: the four decisions that are cheaper to write down before
// the first part than to discover after the last one.
//
// WHY THIS EXISTS. Three complex runs on the current build (2026-12-15) spent
// most of their late churn on decisions that were already knowable at kickoff:
// a crank shaft that cannot pass a rotor disc (42 < 40 + 5), a 10 mm collar in a
// 4.75 mm gap, and a service sequence that only worked once the stand was
// removed. The plugin had a kickoff `brief` (processes / verify / buyVsMake /
// limits) and a sealed `assembly.json` (evidence), but nothing in between for
// the intent that makes geometry cheap to change. The existing `cad_deliver.plan`
// is the delivery evidence checklist, not this document; the two names were
// being confused in real runs.
//
// WHAT IT IS. A project-level, revisioned intent file at `<project>/agreement.json`:
//
//   space     — facts with units and sources, plus evaluable inequality checks
//   assembly  — units and the insert/remove/service sequence
//   scope     — what is in evidence, what is not promised, which profile is used
//   decisions — question/answer/by/at, separate from assumed defaults
//
// It is NOT the sealed contract, NOT the delivery plan, and NOT a WBS. Geometry
// still makes the parts; the agreement only makes the constraints visible before
// they become expensive. A failed check is a conflict, not a pass: the caller
// either changes the numbers or records a user decision that waives it.
//
// The gate. Before a project creates a SECOND distinct generated part type, a
// ready agreement is required. Single-part projects never trigger it, a new
// version of an existing part never triggers it, and dryRun / preflight never
// triggers it. `DSH_CAD_AGREEMENT_GATE=off` disables it for an emergency.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic, withFileLock } from './file-lock.ts';
import { assertCadProjectWrite } from './sandbox-context.ts';
import { readManifest, type VersionManifestEntry } from './version.ts';
import { findPartByName, listActiveParts } from './parts.ts';
import type { ProjectStores } from './project.ts';

export const AGREEMENT_FILE = 'agreement.json';
export const AGREEMENT_SCHEMA_VERSION = 1;
const GATE_ENV = 'DSH_CAD_AGREEMENT_GATE';
const EPS = 1e-9;

export type AgreementStatus = 'missing' | 'invalid' | 'incomplete' | 'conflict' | 'ready';

export interface AgreementFact {
  id: string;
  value: number;
  unit: string;
  source: 'prompt' | 'user' | 'library' | 'assumed';
  note?: string;
}

export interface AgreementCheck {
  id: string;
  expr: string;
  why?: string;
  /** A user decision (see `decisions`) that accepts a failing check. */
  waivedBy?: string;
}

export interface AgreementNoChecks {
  reason: string;
  by: 'user' | 'assumed';
}

export interface AgreementUnit {
  key: string;
  name?: string;
  note?: string;
}

export interface AgreementStep {
  step: number;
  action: string;
  target: string;
  note?: string;
}

export interface AgreementProfile {
  process: string;
  profile: string;
  source: 'builtin' | 'project' | 'assumed';
  note?: string;
}

export interface AgreementDecision {
  id: string;
  question: string;
  answer: string;
  by: 'user' | 'assumed';
  at?: string;
  note?: string;
}

export interface AgreementHistoryEntry {
  revision: number;
  at: string;
  reason: string;
}

export interface AgreementDoc {
  schemaVersion: 1;
  revision: number;
  goal?: string;
  acceptance?: string[];
  space?: {
    facts?: AgreementFact[];
    checks?: AgreementCheck[];
    noChecks?: AgreementNoChecks;
  };
  assembly?: {
    units?: AgreementUnit[];
    sequence?: AgreementStep[];
  };
  scope?: {
    inEvidence?: string[];
    notPromised?: string[];
    profiles?: AgreementProfile[];
  };
  decisions?: AgreementDecision[];
  updatedAt?: string;
  history?: AgreementHistoryEntry[];
}

export interface AgreementCheckResult {
  id: string;
  expr: string;
  verdict: 'pass' | 'fail' | 'invalid';
  left?: number;
  right?: number;
  op?: string;
  message?: string;
  why?: string;
  waivedBy?: string;
  waived?: boolean;
}

export interface AgreementReport {
  root: string;
  path: string;
  exists: boolean;
  revision: number;
  status: AgreementStatus;
  goal?: string;
  checks: AgreementCheckResult[];
  problems: string[];
  warnings: string[];
  missing: string[];
  summary: string;
}

export interface AgreementNormalized {
  doc: AgreementDoc | null;
  problems: string[];
  warnings: string[];
  missing: string[];
}

export function agreementPath(root: string): string {
  return join(root, AGREEMENT_FILE);
}

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function optString(value: unknown, where: string, problems: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    problems.push(`${where} must be a string`);
    return undefined;
  }
  return value.trim();
}

function stringList(value: unknown, where: string, problems: string[], kind: 'invalid' | 'missing'): string[] | undefined {
  if (value === undefined) {
    if (kind === 'invalid') problems.push(`${where} is required`);
    return undefined;
  }
  if (!Array.isArray(value)) {
    problems.push(`${where} must be an array of strings`);
    return undefined;
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const s = nonEmpty(value[i]);
    if (!s) {
      problems.push(`${where}[${i}] must be a non-empty string`);
      continue;
    }
    out.push(s);
  }
  return out;
}

const FACT_SOURCES = new Set(['prompt', 'user', 'library', 'assumed']);
const PROFILE_SOURCES = new Set(['builtin', 'project', 'assumed']);
const DECISION_BY = new Set(['user', 'assumed']);

/**
 * Shape validation + normalization. `problems` means the file cannot be used
 * as an agreement at all; `missing` means the shape is sound but a required
 * table has not been filled in yet. Both are returned so a write can reject a
 * malformed document while still allowing an honest draft.
 */
export function normalizeAgreement(value: unknown): AgreementNormalized {
  const problems: string[] = [];
  const warnings: string[] = [];
  const missing: string[] = [];
  if (!isObj(value)) {
    return { doc: null, problems: ['agreement must be a JSON object'], warnings, missing };
  }

  const revisionRaw = value.revision;
  let revision = 0;
  if (revisionRaw !== undefined) {
    if (typeof revisionRaw !== 'number' || !Number.isInteger(revisionRaw) || revisionRaw < 0) {
      problems.push('revision must be a non-negative integer');
    } else {
      revision = revisionRaw;
    }
  }
  const schemaRaw = value.schemaVersion;
  if (schemaRaw !== undefined && schemaRaw !== AGREEMENT_SCHEMA_VERSION) {
    problems.push(`schemaVersion must be ${AGREEMENT_SCHEMA_VERSION}`);
  }

  const goal = nonEmpty(value.goal) ?? undefined;
  if (value.goal !== undefined && typeof value.goal !== 'string') problems.push('goal must be a string');
  if (!goal) missing.push('goal');

  let acceptance: string[] | undefined;
  if (value.acceptance === undefined) {
    missing.push('acceptance');
  } else {
    acceptance = stringList(value.acceptance, 'acceptance', problems, 'invalid');
    if (acceptance && acceptance.length === 0) missing.push('acceptance (at least one item)');
  }

  let space: AgreementDoc['space'];
  if (value.space === undefined) {
    missing.push('space.checks (or space.noChecks with a reason)');
  } else if (!isObj(value.space)) {
    problems.push('space must be an object');
  } else {
    const s = value.space;
    const facts: AgreementFact[] = [];
    const factIds = new Set<string>();
    if (s.facts !== undefined) {
      if (!Array.isArray(s.facts)) {
        problems.push('space.facts must be an array');
      } else {
        for (let i = 0; i < s.facts.length; i++) {
          const f = s.facts[i];
          const where = `space.facts[${i}]`;
          if (!isObj(f)) { problems.push(`${where} must be an object`); continue; }
          const id = nonEmpty(f.id);
          if (!id) { problems.push(`${where}.id must be a non-empty string`); continue; }
          if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(id)) {
            problems.push(`${where}.id "${id}" must be an identifier (letters, digits, _ and .)`);
            continue;
          }
          if (factIds.has(id)) problems.push(`space.facts has duplicate id "${id}"`);
          factIds.add(id);
          if (typeof f.value !== 'number' || !Number.isFinite(f.value)) {
            problems.push(`${where}.value must be a finite number`);
            continue;
          }
          const unit = nonEmpty(f.unit);
          if (!unit) { problems.push(`${where}.unit must be a non-empty string (mm / deg / count / ...)`); continue; }
          if (typeof f.source !== 'string' || !FACT_SOURCES.has(f.source)) {
            problems.push(`${where}.source must be prompt | user | library | assumed`);
            continue;
          }
          const note = optString(f.note, `${where}.note`, problems);
          facts.push({ id, value: f.value, unit, source: f.source as AgreementFact['source'], ...(note ? { note } : {}) });
          if (f.source === 'assumed') warnings.push(`fact "${id}" is assumed`);
        }
      }
    }

    const checks: AgreementCheck[] = [];
    const checkIds = new Set<string>();
    if (s.checks !== undefined) {
      if (!Array.isArray(s.checks)) {
        problems.push('space.checks must be an array');
      } else {
        for (let i = 0; i < s.checks.length; i++) {
          const c = s.checks[i];
          const where = `space.checks[${i}]`;
          if (!isObj(c)) { problems.push(`${where} must be an object`); continue; }
          const id = nonEmpty(c.id);
          if (!id) { problems.push(`${where}.id must be a non-empty string`); continue; }
          if (checkIds.has(id)) problems.push(`space.checks has duplicate id "${id}"`);
          checkIds.add(id);
          const expr = nonEmpty(c.expr);
          if (!expr) { problems.push(`${where}.expr must be a non-empty string`); continue; }
          const why = optString(c.why, `${where}.why`, problems);
          const waivedBy = optString(c.waivedBy, `${where}.waivedBy`, problems);
          checks.push({ id, expr, ...(why ? { why } : {}), ...(waivedBy ? { waivedBy } : {}) });
        }
      }
    }

    let noChecks: AgreementNoChecks | undefined;
    if (s.noChecks !== undefined) {
      if (!isObj(s.noChecks)) {
        problems.push('space.noChecks must be an object { reason: string, by: "user" | "assumed" }');
      } else {
        const reason = nonEmpty(s.noChecks.reason);
        if (!reason) problems.push('space.noChecks.reason must be a non-empty string');
        if (s.noChecks.by !== 'user' && s.noChecks.by !== 'assumed') {
          problems.push('space.noChecks.by must be user | assumed');
        }
        if (reason && (s.noChecks.by === 'user' || s.noChecks.by === 'assumed')) {
          noChecks = { reason, by: s.noChecks.by };
          if (s.noChecks.by === 'assumed') warnings.push('space.noChecks is assumed (no numeric budget)');
        }
      }
    }
    if (checks.length > 0 && noChecks) {
      problems.push('space.checks and space.noChecks cannot both be set — choose numeric checks[] OR noChecks:{reason,by}');
    }
    if (checks.length === 0 && !noChecks) missing.push('space.checks (or space.noChecks with a reason)');
    space = { facts, checks, ...(noChecks ? { noChecks } : {}) };
  }

  let assembly: AgreementDoc['assembly'];
  if (value.assembly === undefined) {
    missing.push('assembly.units');
    missing.push('assembly.sequence');
  } else if (!isObj(value.assembly)) {
    problems.push('assembly must be an object');
  } else {
    const a = value.assembly;
    const units: AgreementUnit[] = [];
    const unitKeys = new Set<string>();
    if (a.units !== undefined) {
      if (!Array.isArray(a.units)) {
        problems.push('assembly.units must be an array');
      } else {
        for (let i = 0; i < a.units.length; i++) {
          const u = a.units[i];
          const where = `assembly.units[${i}]`;
          if (!isObj(u)) { problems.push(`${where} must be an object`); continue; }
          const key = nonEmpty(u.key);
          if (!key) { problems.push(`${where}.key must be a non-empty string`); continue; }
          if (unitKeys.has(key)) problems.push(`assembly.units has duplicate key "${key}"`);
          unitKeys.add(key);
          const name = optString(u.name, `${where}.name`, problems);
          const note = optString(u.note, `${where}.note`, problems);
          units.push({ key, ...(name ? { name } : {}), ...(note ? { note } : {}) });
        }
      }
    }
    if (units.length === 0) missing.push('assembly.units (at least one unit)');

    const sequence: AgreementStep[] = [];
    const steps = new Set<number>();
    if (a.sequence !== undefined) {
      if (!Array.isArray(a.sequence)) {
        problems.push('assembly.sequence must be an array');
      } else {
        for (let i = 0; i < a.sequence.length; i++) {
          const st = a.sequence[i];
          const where = `assembly.sequence[${i}]`;
          if (!isObj(st)) { problems.push(`${where} must be an object`); continue; }
          if (typeof st.step !== 'number' || !Number.isInteger(st.step) || st.step < 1) {
            problems.push(`${where}.step must be a positive integer`);
            continue;
          }
          if (steps.has(st.step)) problems.push(`assembly.sequence has duplicate step ${st.step}`);
          steps.add(st.step);
          const action = nonEmpty(st.action);
          if (!action) { problems.push(`${where}.action must be a non-empty string`); continue; }
          const target = nonEmpty(st.target);
          if (!target) { problems.push(`${where}.target must be a non-empty string`); continue; }
          const note = optString(st.note, `${where}.note`, problems);
          sequence.push({ step: st.step, action, target, ...(note ? { note } : {}) });
        }
      }
    }
    if (sequence.length === 0) missing.push('assembly.sequence (at least one step)');
    assembly = { units, sequence };
  }

  let scope: AgreementDoc['scope'];
  if (value.scope === undefined) {
    missing.push('scope.inEvidence (use [] if nothing is declared yet)');
    missing.push('scope.notPromised (use [] if nothing is excluded)');
  } else if (!isObj(value.scope)) {
    problems.push('scope must be an object');
  } else {
    const sc = value.scope;
    const inEvidence = stringList(sc.inEvidence, 'scope.inEvidence', problems, 'missing');
    const notPromised = stringList(sc.notPromised, 'scope.notPromised', problems, 'missing');
    if (sc.inEvidence === undefined) missing.push('scope.inEvidence (use [] if nothing is declared yet)');
    if (sc.notPromised === undefined) missing.push('scope.notPromised (use [] if nothing is excluded)');
    const profiles: AgreementProfile[] = [];
    if (sc.profiles !== undefined) {
      if (!Array.isArray(sc.profiles)) {
        problems.push('scope.profiles must be an array');
      } else {
        for (let i = 0; i < sc.profiles.length; i++) {
          const p = sc.profiles[i];
          const where = `scope.profiles[${i}]`;
          if (!isObj(p)) { problems.push(`${where} must be an object`); continue; }
          const process = nonEmpty(p.process);
          const profile = nonEmpty(p.profile);
          if (!process) { problems.push(`${where}.process must be a non-empty string`); continue; }
          if (!profile) { problems.push(`${where}.profile must be a non-empty string`); continue; }
          if (typeof p.source !== 'string' || !PROFILE_SOURCES.has(p.source)) {
            problems.push(`${where}.source must be builtin | project | assumed`);
            continue;
          }
          const note = optString(p.note, `${where}.note`, problems);
          profiles.push({ process, profile, source: p.source as AgreementProfile['source'], ...(note ? { note } : {}) });
          if (p.source === 'assumed') warnings.push(`profile for "${process}" is assumed`);
        }
      }
    }
    scope = {
      inEvidence: inEvidence ?? [],
      notPromised: notPromised ?? [],
      ...(profiles.length ? { profiles } : {}),
    };
  }

  const decisions: AgreementDecision[] = [];
  const decisionIds = new Set<string>();
  if (value.decisions !== undefined) {
    if (!Array.isArray(value.decisions)) {
      problems.push('decisions must be an array');
    } else {
      for (let i = 0; i < value.decisions.length; i++) {
        const d = value.decisions[i];
        const where = `decisions[${i}]`;
        if (!isObj(d)) { problems.push(`${where} must be an object`); continue; }
        const id = nonEmpty(d.id);
        if (!id) { problems.push(`${where}.id must be a non-empty string (decisions[] shape: {id, question, answer, by, at?})`); continue; }
        if (decisionIds.has(id)) problems.push(`decisions has duplicate id "${id}"`);
        decisionIds.add(id);
        const question = nonEmpty(d.question);
        const answer = nonEmpty(d.answer);
        if (!question) { problems.push(`${where}.question must be a non-empty string`); continue; }
        if (!answer) { problems.push(`${where}.answer must be a non-empty string`); continue; }
        if (d.by !== 'user' && d.by !== 'assumed') {
          problems.push(`${where}.by must be user | assumed`);
          continue;
        }
        const at = optString(d.at, `${where}.at`, problems);
        if (d.by === 'user' && !at) problems.push(`${where}.at is required when by is "user"`);
        const note = optString(d.note, `${where}.note`, problems);
        decisions.push({
          id, question, answer, by: d.by,
          ...(at ? { at } : {}), ...(note ? { note } : {}),
        });
        if (d.by === 'assumed') warnings.push(`decision "${id}" is assumed, not user-confirmed`);
      }
    }
  }

  let history: AgreementHistoryEntry[] | undefined;
  if (value.history !== undefined) {
    if (!Array.isArray(value.history)) {
      problems.push('history must be an array');
    } else {
      history = [];
      for (let i = 0; i < value.history.length; i++) {
        const h = value.history[i];
        const where = `history[${i}]`;
        if (!isObj(h)) { problems.push(`${where} must be an object`); continue; }
        if (typeof h.revision !== 'number' || !Number.isInteger(h.revision) || h.revision < 1) {
          problems.push(`${where}.revision must be a positive integer`);
          continue;
        }
        const at = nonEmpty(h.at);
        const reason = nonEmpty(h.reason);
        if (!at) { problems.push(`${where}.at must be a non-empty string`); continue; }
        if (!reason) { problems.push(`${where}.reason must be a non-empty string`); continue; }
        history.push({ revision: h.revision, at, reason });
      }
    }
  }
  const updatedAt = optString(value.updatedAt, 'updatedAt', problems);

  // A waiver is only real when a named USER decision says so. An assumed
  // decision cannot waive a failed check — that is the same rule the brief uses
  // ("assumed" stays visible, never silently converted to "user").
  if (space) {
    for (const c of space.checks ?? []) {
      if (!c.waivedBy) continue;
      const d = decisions.find((x) => x.id === c.waivedBy);
      if (!d) {
        problems.push(`space.checks "${c.id}".waivedBy references unknown decision "${c.waivedBy}"`);
      } else if (d.by !== 'user') {
        problems.push(`space.checks "${c.id}".waivedBy references decision "${c.waivedBy}" which is not a user decision`);
      }
    }
  }

  const doc: AgreementDoc = {
    schemaVersion: AGREEMENT_SCHEMA_VERSION,
    revision,
    ...(goal ? { goal } : {}),
    ...(acceptance ? { acceptance } : {}),
    ...(space ? { space } : {}),
    ...(assembly ? { assembly } : {}),
    ...(scope ? { scope } : {}),
    ...(decisions.length ? { decisions } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(history ? { history } : {}),
  };

  return { doc, problems, warnings, missing };
}

// ── Expression evaluation ────────────────────────────────────────────────────
//
// A tiny, deliberately restricted arithmetic language: numbers, fact ids
// (letters/digits/_/.), + - * /, parentheses and ONE comparison. No eval(), no
// function calls, no assignments. A check that cannot be evaluated is invalid,
// not a pass; a check that references different units is invalid, because
// "42 mm >= 40 deg + 5" is not a tighter budget, it is a category error.

interface Token {
  kind: 'num' | 'ident' | 'op' | 'lparen' | 'rparen';
  text: string;
  pos: number;
}

const COMPARISONS = ['<=', '>=', '==', '!=', '<', '>', '='];

function normalizeExpr(expr: string): string {
  return expr
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')');
}

function tokenize(expr: string): Token[] {
  const src = normalizeExpr(expr);
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(') { out.push({ kind: 'lparen', text: c, pos: i }); i++; continue; }
    if (c === ')') { out.push({ kind: 'rparen', text: c, pos: i }); i++; continue; }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (number) {
      out.push({ kind: 'num', text: number[0], pos: i });
      i += number[0].length;
      continue;
    }
    const ident = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (ident) {
      out.push({ kind: 'ident', text: ident[0], pos: i });
      i += ident[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '==' || two === '!=') {
      out.push({ kind: 'op', text: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/<>='.includes(c)) {
      out.push({ kind: 'op', text: c, pos: i });
      i++;
      continue;
    }
    throw new Error(`unexpected character "${c}" at position ${i}`);
  }
  return out;
}

interface FactInfo { value: number; unit: string }

class InequalityParser {
  i = 0;
  used = new Set<string>();
  tokens: Token[];
  facts: Map<string, FactInfo>;
  constructor(tokens: Token[], facts: Map<string, FactInfo>) {
    this.tokens = tokens;
    this.facts = facts;
  }

  parse(): { left: number; right: number; op: string; used: string[] } {
    if (this.tokens.length === 0) throw new Error('empty expression');
    const left = this.add();
    const t = this.peek();
    if (!t || t.kind !== 'op' || !COMPARISONS.includes(t.text)) {
      throw new Error('expected one comparison (<=, >=, <, >, ==, !=) between two arithmetic sides');
    }
    this.i++;
    const right = this.add();
    if (this.i < this.tokens.length) {
      const extra = this.tokens[this.i]!;
      throw new Error(`unexpected "${extra.text}" at position ${extra.pos}`);
    }
    return { left, right, op: t.text, used: [...this.used] };
  }

  peek(): Token | undefined { return this.tokens[this.i]; }

  add(): number {
    let value = this.mul();
    for (;;) {
      const t = this.peek();
      if (!t || t.kind !== 'op' || (t.text !== '+' && t.text !== '-')) return value;
      this.i++;
      const rhs = this.mul();
      value = t.text === '+' ? value + rhs : value - rhs;
    }
  }

  mul(): number {
    let value = this.unary();
    for (;;) {
      const t = this.peek();
      if (!t || t.kind !== 'op' || (t.text !== '*' && t.text !== '/')) return value;
      this.i++;
      const rhs = this.unary();
      if (t.text === '/') {
        if (rhs === 0) throw new Error('division by zero');
        value = value / rhs;
      } else {
        value = value * rhs;
      }
    }
  }

  unary(): number {
    const t = this.peek();
    if (t && t.kind === 'op' && (t.text === '+' || t.text === '-')) {
      this.i++;
      const value = this.unary();
      return t.text === '-' ? -value : value;
    }
    return this.primary();
  }

  primary(): number {
    const t = this.peek();
    if (!t) throw new Error('unexpected end of expression');
    if (t.kind === 'num') {
      this.i++;
      const value = Number(t.text);
      if (!Number.isFinite(value)) throw new Error(`number "${t.text}" is not finite`);
      return value;
    }
    if (t.kind === 'ident') {
      this.i++;
      const fact = this.facts.get(t.text);
      if (!fact) throw new Error(`unknown fact "${t.text}"`);
      this.used.add(t.text);
      if (!Number.isFinite(fact.value)) throw new Error(`fact "${t.text}" is not finite`);
      return fact.value;
    }
    if (t.kind === 'lparen') {
      this.i++;
      const value = this.add();
      const close = this.peek();
      if (!close || close.kind !== 'rparen') throw new Error('missing ")"');
      this.i++;
      return value;
    }
    throw new Error(`unexpected "${t.text}" at position ${t.pos}`);
  }
}

export interface EvaluatedCheck {
  result: AgreementCheckResult;
  /** Set when the expression itself is unusable; the caller reports invalid. */
  invalid?: string;
}

function evaluateCheck(
  check: AgreementCheck,
  facts: Map<string, FactInfo>,
  decisions: AgreementDecision[],
): EvaluatedCheck {
  try {
    const tokens = tokenize(check.expr);
    const parser = new InequalityParser(tokens, facts);
    const { left, right, op, used } = parser.parse();
    if (used.length === 0) throw new Error('a check must reference at least one fact (a constant inequality proves nothing)');
    const units = new Set(used.map((id) => facts.get(id)!.unit));
    if (units.size > 1) {
      throw new Error(`facts with different units cannot share one check: ${[...units].join(', ')}`);
    }
    const pass = op === '<=' ? left <= right + EPS
      : op === '>=' ? left >= right - EPS
      : op === '<' ? left < right - EPS
      : op === '>' ? left > right - EPS
      : op === '!=' ? Math.abs(left - right) > EPS
      : Math.abs(left - right) <= EPS;
    const waiver = check.waivedBy ? decisions.find((d) => d.id === check.waivedBy) : undefined;
    const waived = pass ? false : Boolean(waiver && waiver.by === 'user');
    return {
      result: {
        id: check.id, expr: check.expr, verdict: pass ? 'pass' : 'fail',
        left, right, op, ...(check.why ? { why: check.why } : {}),
        ...(check.waivedBy ? { waivedBy: check.waivedBy } : {}),
        waived,
      },
    };
  } catch (error) {
    return {
      result: {
        id: check.id, expr: check.expr, verdict: 'invalid',
        message: String((error as Error)?.message ?? error),
        ...(check.why ? { why: check.why } : {}),
        ...(check.waivedBy ? { waivedBy: check.waivedBy } : {}),
      },
      invalid: String((error as Error)?.message ?? error),
    };
  }
}

export function evaluateAgreement(value: unknown): { report: Omit<AgreementReport, 'root' | 'path' | 'exists' | 'revision' | 'summary'>; normalized: AgreementNormalized } {
  const normalized = normalizeAgreement(value);
  const problems = [...normalized.problems];
  const warnings = [...normalized.warnings];
  const missing = [...normalized.missing];
  const doc = normalized.doc;

  let checks: AgreementCheckResult[] = [];
  if (doc?.space) {
    const facts = new Map<string, FactInfo>();
    for (const f of doc.space.facts ?? []) facts.set(f.id, { value: f.value, unit: f.unit });
    for (const c of doc.space.checks ?? []) {
      const evaluated = evaluateCheck(c, facts, doc.decisions ?? []);
      checks.push(evaluated.result);
      if (evaluated.invalid) problems.push(`space.checks "${c.id}": ${evaluated.invalid}`);
    }
  }

  const unwaivedFailures = checks.filter((c) => c.verdict === 'fail' && !c.waived);
  const invalidChecks = checks.filter((c) => c.verdict === 'invalid');
  const status: AgreementStatus = problems.length > 0 || invalidChecks.length > 0
    ? 'invalid'
    : unwaivedFailures.length > 0
      ? 'conflict'
      : missing.length > 0
        ? 'incomplete'
        : 'ready';

  return {
    report: {
      status, checks, problems, warnings, missing,
      ...(doc?.goal ? { goal: doc.goal } : {}),
    },
    normalized,
  };
}

function summarize(report: Omit<AgreementReport, 'summary'>, path: string, exists: boolean): string {
  const head = exists
    ? `design agreement: ${report.status} (revision ${report.revision})`
    : `design agreement: missing at ${path}`;
  const lines = [head];
  if (!exists) return lines[0]!;
  if (report.checks.length) {
    const pass = report.checks.filter((c) => c.verdict === 'pass').length;
    const waived = report.checks.filter((c) => c.verdict === 'fail' && c.waived).length;
    lines.push(`  checks: ${pass}/${report.checks.length} pass${waived ? `, ${waived} waived by user` : ''}`);
  }
  if (report.missing.length) lines.push(`  missing: ${report.missing.join('; ')}`);
  if (report.problems.length) lines.push(`  problems: ${report.problems.slice(0, 6).join('; ')}`);
  if (report.warnings.length) lines.push(`  assumptions: ${report.warnings.slice(0, 6).join('; ')}`);
  return lines.join('\n');
}

export async function buildAgreementReport(root: string): Promise<AgreementReport> {
  const path = agreementPath(root);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      const report: AgreementReport = {
        root, path, exists: false, revision: 0, status: 'missing',
        checks: [], problems: [], warnings: [], missing: [],
        summary: `design agreement: missing at ${path}`,
      };
      return report;
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = `agreement.json is not valid JSON: ${String((error as Error)?.message ?? error)}`;
    return {
      root, path, exists: true, revision: 0, status: 'invalid', checks: [],
      problems: [message], warnings: [], missing: [],
      summary: `design agreement: invalid (${message})`,
    };
  }
  const evaluated = evaluateAgreement(parsed);
  const revision = typeof (parsed as { revision?: unknown })?.revision === 'number'
    ? (parsed as { revision: number }).revision
    : 0;
  const report: AgreementReport = {
    root, path, exists: true, revision,
    ...evaluated.report,
    summary: '',
  };
  report.summary = summarize(report, path, true);
  return report;
}

/**
 * Replace the whole agreement. `expectedRevision` is mandatory (0 = create);
 * a stale revision is refused rather than silently merged. A malformed shape
 * (including an unevaluable check) is refused; a sound document with an
 * unresolved conflict or an empty table is saved and reported, so the caller
 * can iterate — the gate is where "ready" is enforced.
 */
export async function writeAgreement(
  root: string,
  input: { agreement: unknown; expectedRevision: number; reason: string },
  meta: { at?: string } = {},
): Promise<AgreementReport> {
  assertCadProjectWrite(join(root, 'agreement.json'), 'agreement write');
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new Error('agreement write: expectedRevision must be a non-negative integer (0 for create)');
  }
  const reason = nonEmpty(input.reason);
  if (!reason) throw new Error('agreement write: reason is required');
  const agreement = input.agreement;
  if (!isObj(agreement)) throw new Error('agreement write: agreement must be a JSON object');
  const pre = evaluateAgreement(agreement);
  if (pre.report.status === 'invalid') {
    throw new Error(`agreement write refused — invalid shape:\n  ${pre.report.problems.join('\n  ')}`);
  }

  const path = agreementPath(root);
  await withFileLock(path, async () => {
    let current: AgreementDoc | null = null;
    let currentRevision = 0;
    try {
      const raw = await readFile(path, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      const currentShape = normalizeAgreement(parsed);
      if (currentShape.problems.length > 0 || !currentShape.doc) {
        throw new Error(`existing agreement.json is malformed; fix or remove it before writing: ${currentShape.problems.slice(0, 3).join('; ')}`);
      }
      current = currentShape.doc;
      currentRevision = current.revision;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
    }
    if (currentRevision !== input.expectedRevision) {
      throw new Error(
        `agreement write: stale revision ${input.expectedRevision} (current revision ${currentRevision}). ` +
        'Call cad_session({ action: "agreement", args: { op: "show" } }) and retry.',
      );
    }
    const nextRevision = currentRevision + 1;
    const at = meta.at ?? new Date().toISOString();
    const history = [...(current?.history ?? []), { revision: nextRevision, at, reason }];
    const stored = {
      ...agreement,
      schemaVersion: AGREEMENT_SCHEMA_VERSION,
      revision: nextRevision,
      updatedAt: at,
      history,
    };
    await writeJsonAtomic(path, stored);
  });

  return buildAgreementReport(root);
}

// ── The gate ────────────────────────────────────────────────────────────────

export interface AgreementGateOptions {
  /** The generate call is about to create a new part type (not a new version). */
  isNewPart: boolean;
  /** The proposed part name, for diagnostics. */
  targetName?: string;
}

/**
 * Count generated part types in a project. Stock imports and research merges do
 * not count: the gate is about authored geometry. A project's first generated
 * part is always allowed; the second distinct one is where the agreement belongs.
 */
export async function generatedPartTypes(project: ProjectStores): Promise<string[]> {
  const { versions } = await readManifest(project.store);
  const ids = new Set<string>();
  for (const v of versions as VersionManifestEntry[]) {
    if (!v.partId) continue;
    if (!v.source || v.source.kind === 'generated') ids.add(v.partId);
  }
  return [...ids];
}

/**
 * Throws with an actionable message when a second distinct generated part type
 * is about to be created and the project has no ready agreement.
 */
export async function assertAgreementForNewPart(project: ProjectStores, opts: AgreementGateOptions): Promise<void> {
  if (process.env[GATE_ENV] === 'off') return;
  if (!opts.isNewPart) return;
  const types = await generatedPartTypes(project);
  if (types.length === 0) return;

  const report = await buildAgreementReport(project.cwd);
  if (report.status === 'ready') return;

  const details: string[] = [];
  if (report.status === 'missing') {
    details.push(`status: missing — no ${AGREEMENT_FILE} at ${report.path}`);
  } else {
    details.push(`status: ${report.status}`);
    if (report.missing.length) details.push(`missing: ${report.missing.join('; ')}`);
    const failed = report.checks.filter((c) => c.verdict === 'fail' && !c.waived).map((c) => c.id);
    if (failed.length) details.push(`failed checks: ${failed.join(', ')}`);
    if (report.problems.length) details.push(`problems: ${report.problems.slice(0, 6).join('; ')}`);
  }
  const revision = report.revision;
  throw new Error(
    `Design agreement required before creating another generated part type (${opts.targetName ?? 'new part'}).\n` +
    `  project: ${project.cwd}\n` +
    `  agreement: ${report.path} — ${details.join(' | ')}\n` +
    `  write one with cad_session({ action: "agreement", args: { op: "write", expectedRevision: ${revision}, reason: "...", agreement: { schemaVersion: 1, goal: "...", acceptance: ["..."], space: { facts: [...], checks: [...] }, assembly: { units: [...], sequence: [...] }, scope: { inEvidence: [], notPromised: [], profiles: [] }, decisions: [...] } } }).\n` +
    '  A ready agreement needs: goal, acceptance, space.checks (or space.noChecks with a reason), assembly.units, assembly.sequence, scope.inEvidence, scope.notPromised; every failed check must be fixed or waived by a named user decision.\n' +
    `  (${GATE_ENV}=off disables this gate.)`,
  );
}

/**
 * Predicate used by the generate tool: would this call create a new part type?
 * Mirrors resolvePartForGeneration's public contract without creating a part.
 */
export async function generateTargetsNewPart(
  project: ProjectStores,
  args: { part?: string | null; name?: string | null; newPart?: boolean },
): Promise<boolean> {
  if (args.newPart) return true;
  const declared = args.part?.trim() || args.name?.trim();
  if (declared) return !(await findPartByName(project.partStore, declared));
  const active = await listActiveParts(project.partStore);
  if (active.length === 0) return true;
  // One active part and no name: generate iterates that part. More than one:
  // generate itself refuses the ambiguity, so this gate stays out of its way.
  return false;
}

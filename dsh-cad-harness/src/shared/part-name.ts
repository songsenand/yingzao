// Part names are the human-facing identity of a part.
//
// WHY A HARD CHECK. The `@` menu, the panel's part picker, run titles, export
// file names and the assembly legend all print `PartEntry.name`. Once a part can
// be picked from the composer, that string is read by a person before any
// version id is: `p003`, `hook_body` or `测试-凳面` is not a name, it is a
// machine artefact leaking into the conversation. The convention therefore has
// to be checked where a part is CREATED or RENAMED, not only documented — a
// skill line is a suggestion, and a suggestion loses to a convenient shortcut.
//
// WHAT IS ALLOWED. The name is what a person would say in the shop:
//   * Chinese: `<功能>[-<限定>]` — 底座, 阀体, 输出齿轮, 面板-中板
//   * English: ordinary words separated by spaces — bracket, top beam
//   * standard parts: `<规格> <品类>` — M5×16 内六角螺钉, 6000 轴承
// A qualifier may use `-`; a standard designation may use ×, Ø, +, (), digits.
//
// WHAT IS REFUSED. Machine identifiers (p003/v010/r044), snake_case/camelCase
// (`hook_body`, `barrelFront`), file names (`hook_body.scad`), process/state
// words (测试/临时/最终/副本/未命名/test/tmp/final/copy/...), version suffixes
// (`齿轮 v2`), and intent sentences (`做一个底座`) are not names.
//
// LEGACY NAMES ARE NOT REWRITTEN. The check runs on the write path; existing
// corpora keep their names until someone renames them (`cad_part rename`). A
// migration that silently rewrites history would make old run titles and
// assembly labels disagree with the store.

/** Longest accepted name, in Unicode code points. */
export const PART_NAME_MAX = 24;

export type PartNameIssueCode =
  | 'empty'
  | 'too-short'
  | 'too-long'
  | 'control'
  | 'path'
  | 'file-extension'
  | 'machine-id'
  | 'underscore'
  | 'camel-case'
  | 'process-word'
  | 'version-word'
  | 'verb-prefix'
  | 'no-word'
  | 'edge-punctuation'
  | 'double-separator';

export interface PartNameIssue {
  code: PartNameIssueCode;
  /** One sentence, shown after the refused name. */
  message: string;
}

export interface PartNameCheck {
  /** True when the normalized name passes every rule. */
  ok: boolean;
  /** NFKC-normalized, trimmed, inner whitespace collapsed. */
  name: string;
  issues: PartNameIssue[];
  /** A cleaned candidate when one can be derived, e.g. `测试-凳面` → `凳面`. */
  suggestion?: string;
}

/** CJK process/state words: they describe the work, not the object. */
const PROCESS_WORDS_CJK = [
  '测试', '试验', '临时', '最终', '副本', '拷贝', '未命名', '新建', '草稿',
  '占位', '示例', '样例', '废弃', '旧版', '新版',
];

/** ASCII process/state words. Matched as whole words, so `prototype` is fine. */
const PROCESS_WORDS_ASCII = [
  'test', 'tests', 'tmp', 'temp', 'final', 'copy', 'draft', 'untitled',
  'placeholder', 'sample', 'demo', 'foo', 'bar', 'baz', 'asdf', 'part', 'model',
];

/** Known geometry/export extensions: a part is not a file. */
const FILE_EXTENSION = /\.(scad|stl|step|stp|json|png|jpe?g|svg|dxf|3mf|obj|off|glb|gltf)$/i;

/** `p003`, `v010`, `r044` — the store's ids, never a name (alone or as a prefix). */
const MACHINE_ID = /^[pvr]\d{3,}(?:$|[\s_-])/i;

/** `v2`, `ver 2`, `version 2` at the end — a revision is not a part. */
const VERSION_SUFFIX = /(?:^|[\s_-])(?:v|ver|version)\s*\d+$/i;

/**
 * Leading intent verbs: `做一个底座` is a request, `底座` is the name.
 *
 * No `把`/`将`: `把手` (a handle) is a legitimate part, and the two characters
 * cannot be told apart without parsing the sentence.
 */
const VERB_PREFIX = /^(?:(?:请|帮我|麻烦|做一个|做个|做|设计一个|设计|画一个|画|生成一个|生成|建模|创建一个|创建|制作一个|制作|建一个)\s*|(?:please\s+)?(?:make|create|design|generate)\s+(?:a|an|the)?\s*)/i;

const EDGE_PUNCTUATION = /^[\s\-_.,;:!?，。；：！？、]+|[\s\-_.,;:!?，。；：！？、]+$/;

/** Normalize without deciding validity: NFKC, trim, collapse inner spaces. */
export function normalizePartName(name: unknown): string {
  return String(name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/** Does the text contain at least one letter (CJK counts as a letter)? */
function hasWord(name: string): boolean {
  return /\p{L}/u.test(name);
}

/** `hook_body` → `hook body`; `barrelFront` → `barrel Front`. */
function splitMachineWords(name: string): string {
  return name
    .replace(/_+/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

/**
 * Strip what makes a name a request or a working label.
 *
 * Deliberately conservative: it only removes things that cannot be part of a
 * name (a leading intent verb, a known process prefix, a file extension, a
 * trailing version). The result is a SUGGESTION; the caller still validates it.
 */
export function suggestPartName(name: unknown): string | undefined {
  let out = normalizePartName(name);
  if (!out) return undefined;
  out = out.replace(FILE_EXTENSION, '');
  out = splitMachineWords(out);
  // Repeat: `测试-临时-凳面` has two working prefixes.
  for (let i = 0; i < 3; i++) {
    const before = out;
    out = out.replace(VERB_PREFIX, '');
    for (const word of PROCESS_WORDS_CJK) {
      out = out.replace(new RegExp(`^${word}[\\s_-]*`, 'i'), '');
    }
    for (const word of PROCESS_WORDS_ASCII) {
      out = out.replace(new RegExp(`^${word}(?:[\\s_-]+|$)`, 'i'), '');
    }
    if (out === before) break;
  }
  out = out.replace(VERSION_SUFFIX, '').replace(/\s+/g, ' ').trim();
  out = out.replace(EDGE_PUNCTUATION, '').trim();
  if (!out || !hasWord(out) || [...out].length < 2) return undefined;
  // Do not hand back the same artefact we refused: a store id and a numbered
  // placeholder have no useful cleaned form, and "Try p003" is worse than none.
  if (MACHINE_ID.test(out)) return undefined;
  if (/^(?:part|model|test|tmp|temp|copy|draft|sample|demo)[\s_-]*\d+$/i.test(out)) return undefined;
  const chars = [...out];
  if (chars.length > PART_NAME_MAX) out = chars.slice(0, PART_NAME_MAX).join('').trim();
  return out || undefined;
}

/**
 * Check one part name against the convention.
 *
 * @param raw - the name as declared by an agent or a human.
 * @returns normalized name, every issue found, and a cleaned suggestion.
 */
export function validatePartName(raw: unknown): PartNameCheck {
  const name = normalizePartName(raw);
  const issues: PartNameIssue[] = [];
  const add = (code: PartNameIssueCode, message: string): void => { issues.push({ code, message }); };

  if (!name) add('empty', 'the name is empty');
  if (/[\u0000-\u001f\u007f]/.test(name)) add('control', 'it contains a control character or a line break');
  if (/[\\/]/.test(name) || name.includes('..')) add('path', 'it contains a path separator');
  if (FILE_EXTENSION.test(name)) add('file-extension', 'it looks like a file name (drop the extension)');
  if (MACHINE_ID.test(name)) add('machine-id', 'it is a store id, not a part name');
  if (/_/.test(name)) add('underscore', 'use spaces, not underscores');
  if (/[a-z][A-Z]/.test(name)) add('camel-case', 'use spaces between English words, not camelCase');
  if (VERSION_SUFFIX.test(name)) add('version-word', 'a version suffix is not part of the part name');
  if (VERB_PREFIX.test(name)) add('verb-prefix', 'it starts like a request; name the object itself');
  if (/^(?:把|将).+(?:合成|合并|拼成|做成|组成)/.test(name)) add('verb-prefix', 'it is a sentence, not a part name');
  for (const word of PROCESS_WORDS_CJK) {
    if (name.includes(word)) add('process-word', `"${word}" describes the work, not the part`);
  }
  for (const word of PROCESS_WORDS_ASCII) {
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${word}([^\\p{L}\\p{N}]|$)`, 'iu').test(name)) {
      add('process-word', `"${word}" describes the work, not the part`);
    }
  }
  // `part1` / `model2`: a placeholder with a counter is still a placeholder.
  if (/^(?:part|model|test|tmp|temp|copy|draft|sample|demo)[\s_-]*\d+$/i.test(name)) {
    add('process-word', 'it is a numbered placeholder, not a part name');
  }
  if (!hasWord(name)) add('no-word', 'it has no letters (a name is a word, not a number or a symbol)');
  if (EDGE_PUNCTUATION.test(name)) add('edge-punctuation', 'it starts or ends with punctuation');
  if (/[:：;；]/.test(name)) add('edge-punctuation', 'it contains a colon or semicolon (not part of a name)');
  if (/\s{2,}|[-_]{2,}/.test(name)) add('double-separator', 'it has repeated separators');
  const length = [...name].length;
  // One-character Chinese functional names are real (轴, 销, 盖); one-letter
  // Latin labels are not names.
  if (length === 1 && !/\p{Script=Han}/u.test(name)) {
    add('too-short', 'a one-letter Latin name is not a name; use a word');
  }
  if (length > PART_NAME_MAX) add('too-long', `it is ${length} characters; the limit is ${PART_NAME_MAX}`);

  const suggestion = issues.length > 0 ? suggestPartName(name) : undefined;
  return {
    ok: issues.length === 0,
    name,
    issues,
    ...(suggestion && suggestion !== name ? { suggestion } : {}),
  };
}

/**
 * Throw a caller-actionable error when a name is not human-readable.
 *
 * @param raw - the declared name.
 * @param tool - the tool or call site, used as the message prefix.
 * @returns the normalized name on success.
 */
export function assertPartName(raw: unknown, tool: string): string {
  const check = validatePartName(raw);
  if (check.ok) return check.name;
  const detail = check.issues.map((issue) => issue.message).join('; ');
  const hint = check.suggestion ? ` Try "${check.suggestion}".` : '';
  throw new Error(
    `${tool}: part name ${JSON.stringify(String(raw ?? ''))} is not human-readable: ${detail}.${hint} ` +
    'Use the name a person would say, e.g. "底座", "输出齿轮" or "M5×16 内六角螺钉".',
  );
}

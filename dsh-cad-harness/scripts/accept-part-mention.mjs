// Acceptance for the `@` menu's CAD part + assembly references (2026-12-25 redesign).
//
// Scope: only a `cad` (营造模式) session sees the groups, and only from the
// session's CURRENT WORKING DIRECTORY corpus (never the session binding or the
// panel's browsed project). Display: menu rows, composer chips and sent
// messages all show a readable label describing the part or assembly; the bare
// pNNN / rNNN id stays an internal token.
//
//   node scripts/accept-part-mention.mjs
import {
  ASSEMBLY_REFERENCE_RULE_ID,
  AssemblyReference,
  CAD_PRESET_ID,
  MENTION_SOURCE_NAME,
  PART_REFERENCE_RULE_ID,
  PartReference,
  assemblyIdOf,
  assemblyLabel,
  assemblyReferenceRule,
  assemblyRow,
  createMentionSource,
  matchMentionAssemblies,
  matchMentionParts,
  mentionAssembliesOf,
  mentionPartsOf,
  mentionRow,
  mentionStatus,
  parseMentionRef,
  partIdOf,
  partLabel,
  partReferenceRule,
} from '../src/client/part-mention.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

// A wire payload as `/api/cad/products` sends it: runs once, `runIds` per part.
const payload = {
  project: '/proj/ToyMarker',
  seq: 7,
  parts: [
    { id: 'p001', name: '凳面', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v003' }, { id: 'v001' }], runIds: ['r001'] },
    { id: 'p002', name: '凳腿', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [], runIds: [] },
    { id: 'p003', name: '退役件', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v009' }], runIds: [], retiredAt: '2026-12-02T00:00:00Z' },
    { id: 'p004', name: '凳腿垫', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v007' }], runIds: ['r003'] },
  ],
  runs: [
    {
      type: 'run', id: 'r001', kind: 'assembly', timestamp: '2026-12-22T10:00:00Z',
      title: '装配间隙 · 凳面 + 凳腿', status: 'pass',
      summary: '21 对 · 干涉 0 · 过紧 0', sourceVersionIds: ['v003', 'v007'], hasGeometry: true, parts: ['凳面', '凳腿'],
    },
    {
      type: 'run', id: 'r002', kind: 'assembly-check', timestamp: '2026-12-23T10:00:00Z',
      title: '清单检查 · 凳椅', status: 'pass', summary: '0 冲突',
      sourceVersionIds: ['v003'], hasGeometry: false, parts: [],
    },
    {
      type: 'run', id: 'r003', kind: 'assembly', timestamp: '2026-12-24T10:00:00Z',
      title: '装配间隙 · 凳面 + 凳腿垫', status: 'fail',
      summary: '6 对 · 干涉 1 · 过紧 0', sourceVersionIds: ['v003', 'v007'], hasGeometry: true, parts: ['凳面', '凳腿垫'],
    },
    {
      type: 'run', id: 'r004', kind: 'assembly', timestamp: '2026-12-21T10:00:00Z',
      title: '装配间隙 · 旧件', status: 'pass', summary: '2 对', sourceVersionIds: ['v001'], hasGeometry: true, parts: ['旧件'],
      retiredAt: '2026-12-25T00:00:00Z',
    },
  ],
  sceneRunIds: [],
};

// ── the folds ────────────────────────────────────────────────────────────
const parts = mentionPartsOf(payload);
check(parts.length === 2, 'only live parts with a version become rows', parts.map((p) => p.id).join(','));
check(parts[0].id === 'p001' && parts[0].name === '凳面', 'row keeps id + human name', `${parts[0].id}/${parts[0].name}`);
check(parts[0].head === 'v003', 'head is versions[0], not the last element', parts[0].head);
check(mentionPartsOf({}).length === 0, 'an empty/garbage payload yields no rows');
check(mentionPartsOf({ parts: [{ id: 'x', name: '', versions: [{ id: 'v1' }] }] })[0].name === 'x',
  'a blank name falls back to the id');

const assemblies = mentionAssembliesOf(payload);
check(assemblies.length === 2 && assemblies.every((a) => a.id !== 'r002' && a.id !== 'r004'),
  'only live assembly runs (not contract checks or retired runs) become rows', assemblies.map((a) => a.id).join(','));
check(assemblies[0].id === 'r003' && assemblies[1].id === 'r001', 'assembly rows are newest first');
check(assemblies[1].title === '装配间隙 · 凳面 + 凳腿' && assemblies[1].status === 'pass'
  && assemblies[1].summary === '21 对 · 干涉 0 · 过紧 0', 'assembly row carries subject + status + summary', JSON.stringify(assemblies[1]));
check(mentionAssembliesOf({}).length === 0, 'an empty payload yields no assembly rows');

// ── matching ─────────────────────────────────────────────────────────────
check(matchMentionParts(parts, '').length === 2, 'empty part query keeps every row');
check(matchMentionParts(parts, '凳').length === 2, 'part query matches the human name');
check(matchMentionParts(parts, 'P00').length === 2, 'part query matches the id, case-insensitively');
check(matchMentionParts(parts, 'zzz').length === 0, 'no part match yields no rows');
check(matchMentionAssemblies(assemblies, '凳腿垫').length === 1, 'assembly query matches the subject');
check(matchMentionAssemblies(assemblies, '干涉 1').length === 1, 'assembly query matches the summary');
check(matchMentionAssemblies(assemblies, 'zzz').length === 0, 'no assembly match yields no rows');

// ── readable labels + rows ───────────────────────────────────────────────
check(CAD_PRESET_ID === 'cad' && MENTION_SOURCE_NAME === 'cad-harness', 'stable preset/source ids');
check(mentionStatus('pass') === '通过' && mentionStatus('fail') === '失败' && mentionStatus('check') === '待复核',
  'status words come from the shared verdict glossary', mentionStatus('pass'));
const part = parts[0];
const partText = partLabel(part);
check(partText === '零件「凳面」· 最新 v003', 'part label states kind + name + head version', partText);
check(!partText.includes('p001'), 'part label does not print the store id', partText);
const assemblyText = assemblyLabel(assemblies[1]);
check(assemblyText.includes('装配体「装配间隙 · 凳面 + 凳腿」') && assemblyText.includes('通过') && assemblyText.includes('21 对 · 干涉 0'),
  'assembly label states kind + subject + status + summary', assemblyText);
check(!assemblyText.includes('r001'), 'assembly label does not print the run id', assemblyText);

const partRow = mentionRow(part);
check(partRow.name === '凳面' && partRow.section === '零件' && partRow.description === '最新 v003',
  'part menu row is human readable and grouped under 零件', JSON.stringify(partRow));
check(!partRow.name.includes('p001') && !partRow.description.includes('p001'),
  'part menu row does not show the id', JSON.stringify(partRow));
const assemblyRowValue = assemblyRow(assemblies[1]);
check(assemblyRowValue.name === '装配间隙 · 凳面 + 凳腿' && assemblyRowValue.section === '装配体'
  && assemblyRowValue.description === '通过 · 21 对 · 干涉 0 · 过紧 0',
  'assembly menu row is human readable and grouped under 装配体', JSON.stringify(assemblyRowValue));
check(!assemblyRowValue.name.includes('r001') && !assemblyRowValue.description.includes('r001'),
  'assembly menu row does not show the run id', JSON.stringify(assemblyRowValue));

// ── ref parsing ──────────────────────────────────────────────────────────
check(parseMentionRef('@p001')?.id === 'p001' && parseMentionRef('p001')?.id === 'p001', 'part refs parse with or without @');
check(parseMentionRef('@r003')?.kind === 'assembly' && parseMentionRef('@r003')?.id === 'r003', 'assembly refs parse');
check(parseMentionRef('p001')?.kind === 'part' && partIdOf('@p001') === 'p001' && partIdOf('@r003') === '',
  'part/assembly helpers do not cross kinds');
check(assemblyIdOf('@r003') === 'r003' && assemblyIdOf('@p001') === '', 'assembly helper names its own kind');
check(parseMentionRef('p01') === null && parseMentionRef('v003') === null && parseMentionRef('hello') === null,
  'unrelated tokens claim nothing');

// ── the source: scope, rows, labels, clicks ──────────────────────────────
const makeSource = (opts = {}) => {
  const calls = { fetch: [], parts: [], runs: [] };
  let cwd = opts.cwd ?? '/work/ToyMarker';
  let preset = opts.preset === undefined ? 'cad' : opts.preset;
  const source = createMentionSource({
    cwdOf: () => (typeof opts.cwdFn === 'function' ? opts.cwdFn() : cwd),
    presetOf: () => (typeof opts.presetFn === 'function' ? opts.presetFn() : preset),
    fetchParts: async (requested) => {
      calls.fetch.push(requested);
      if (opts.fail) throw new Error('HTTP 500');
      const p = opts.payload ?? payload;
      return p;
    },
    openPart: (target) => calls.parts.push(target),
    openRun: (target) => calls.runs.push(target),
  });
  return {
    source, calls,
    setCwd: (next) => { cwd = next; },
    setPreset: (next) => { preset = next; },
  };
};
const session = { sessionId: 's1' };
const req = (query = '') => ({ query, signal: new AbortController().signal });

const { source, calls, setCwd, setPreset } = makeSource();
check(source.trigger === '@' && source.order === 40 && source.showGroupTitle === false,
  'one @ source, ordered after files/sessions, using sections for its groups');
check(source.name === MENTION_SOURCE_NAME, 'source name is a stable chip owner key', source.name);
check(source.lexicon(session) === undefined, 'lexicon is undefined before the first read (no decoration, no fetch)');

const rows = await source.candidates(session, req(''));
check(rows.length === 4, 'candidates list every live part and assembly run', rows.map((r) => r.name).join(' | '));
check(rows.filter((r) => r.section === '零件').length === 2 && rows.filter((r) => r.section === '装配体').length === 2,
  'parts are grouped under 零件 and assemblies under 装配体');
check(calls.fetch.length === 1 && calls.fetch[0] === '/work/ToyMarker', 'the read addresses the session cwd', calls.fetch.join(','));
check(JSON.stringify(source.lexicon(session)) === JSON.stringify(['p001', 'p004', 'r003', 'r001']),
  'lexicon names both live parts and live assembly runs', JSON.stringify(source.lexicon(session)));

await source.candidates(session, req('凳'));
check(calls.fetch.length === 1, 'a second keystroke reuses the cached tree');

const filtered = await source.candidates(session, req('装配间隙 · 凳面 + 凳腿垫'));
check(filtered.length === 1 && filtered[0].name === '装配间隙 · 凳面 + 凳腿垫',
  'typing the assembly subject filters to that run', filtered.map((r) => r.name).join(','));

const partPick = source.onPick({ candidate: rows.find((r) => r.section === '零件' && r.name === '凳面') });
check(partPick?.insert?.source === MENTION_SOURCE_NAME, 'a pick is a structured reference owned by this source');
check(partPick?.insert?.ref === '@p001', 'the chip serializes to the stable part token', partPick?.insert?.ref);
check(partPick?.insert?.label === '零件「凳面」· 最新 v003', 'the chip label is the readable part text', partPick?.insert?.label);
check(partPick?.insert?.clipboardText === '@零件「凳面」· 最新 v003', 'copied text is readable, not the bare id', partPick?.insert?.clipboardText);
const assemblyPick = source.onPick({ candidate: rows.find((r) => r.section === '装配体' && r.name === '装配间隙 · 凳面 + 凳腿') });
check(assemblyPick?.insert?.ref === '@r001' && assemblyPick?.insert?.label.includes('装配体「装配间隙 · 凳面 + 凳腿」'),
  'the assembly chip serializes to @r001 and displays its readable text', JSON.stringify(assemblyPick));
check(await source.codec.serialize('@p001', new AbortController().signal) === '@p001'
  && await source.codec.serialize('@r001', new AbortController().signal) === '@r001',
  'reference codec sends the stable tokens to the model');

check(await source.resolveLabel(session, 'p001') === '零件「凳面」· 最新 v003', 'resolveLabel returns the readable part label');
check(await source.resolveLabel(session, 'r001') === '装配体「装配间隙 · 凳面 + 凳腿」· 通过 · 21 对 · 干涉 0 · 过紧 0',
  'resolveLabel returns the readable assembly label');
check(await source.resolveLabel(session, 'p999') === '', 'an unknown id resolves to empty (renderer keeps raw fallback)');

// Click → open the panel on exactly that part / run, addressed by the resolved project.
check(source.openReference(session, { ref: '@p001' }) === true, 'a known part token is claimed');
check(calls.parts.length === 1 && calls.parts[0].partId === 'p001' && calls.parts[0].project === '/proj/ToyMarker',
  'the click opens the named part at the resolved corpus root', JSON.stringify(calls.parts));
check(source.openReference(session, { ref: '@r001' }) === true, 'a known assembly token is claimed');
check(calls.runs.length === 1 && calls.runs[0].runId === 'r001' && calls.runs[0].project === '/proj/ToyMarker',
  'the click opens the named assembly run at the resolved corpus root', JSON.stringify(calls.runs));
check(source.openReference(session, { ref: '@p999' }) === false, 'an unknown cached id is refused (falls through)');
check(calls.parts.length === 1 && calls.runs.length === 1, 'a refused token opens nothing');

// ── scope 1: Yingzao mode only ────────────────────────────────────────────
const standard = makeSource({ preset: 'standard' });
check((await standard.source.candidates(session, req(''))).length === 0, 'a non-CAD session gets no part/assembly rows');
check(JSON.stringify(standard.source.lexicon(session)) === '[]', 'a non-CAD session publishes no lexicon');
check(standard.source.openReference(session, { ref: '@p001' }) === false, 'a non-CAD session cannot claim a token');
check(await standard.source.resolveLabel(session, 'p001') === '', 'a non-CAD session resolves no label');
standard.source.warm(session);
check(standard.calls.fetch.length === 0, 'a non-CAD session never fetches the corpus');

const switching = makeSource({ preset: 'standard' });
check((await switching.source.candidates(session, req(''))).length === 0, 'starts hidden under standard mode');
switching.setPreset('cad');
const afterSwitch = await switching.source.candidates(session, req(''));
check(afterSwitch.length === 4 && switching.calls.fetch.length === 1, 'switching the same session to cad exposes the rows');

// ── scope 2: current working directory only ───────────────────────────────
const otherPayload = {
  project: '/proj/Other',
  seq: 3,
  parts: [{ id: 'p900', name: '别的项目件', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v001' }], runIds: [] }],
  runs: [],
  sceneRunIds: [],
};
const moved = makeSource({ cwd: '/work/Other', payload: otherPayload });
const movedRows = await moved.source.candidates(session, req(''));
check(moved.calls.fetch.length === 1 && moved.calls.fetch[0] === '/work/Other', 'the read follows the current working directory', moved.calls.fetch.join(','));
check(movedRows.length === 1 && movedRows[0].name === '别的项目件', 'only the cwd corpus is listed, not a bound/panel corpus', movedRows.map((r) => r.name).join(','));
check(moved.source.openReference(session, { ref: '@p900' }) === true && moved.calls.parts[0].project === '/proj/Other',
  'clicks address the cwd corpus root, not another project');

const dynamic = makeSource({ cwdFn: () => (process.env.__MENTION_TEST_CWD ?? '/work/ToyMarker') });
delete process.env.__MENTION_TEST_CWD;
await dynamic.source.candidates(session, req(''));
process.env.__MENTION_TEST_CWD = '/work/Second';
await dynamic.source.candidates(session, req(''));
delete process.env.__MENTION_TEST_CWD;
check(dynamic.calls.fetch.length === 2 && dynamic.calls.fetch[1] === '/work/Second',
  'a changed cwd is read fresh (cache is keyed by cwd)', dynamic.calls.fetch.join(','));

// ── no cwd / empty corpus / failed read ──────────────────────────────────
const noCwd = makeSource({ cwd: '' });
check((await noCwd.source.candidates(session, req(''))).length === 0, 'no cwd → no rows (the groups do not exist)');
check(JSON.stringify(noCwd.source.lexicon(session)) === '[]', 'no cwd → no lexicon');
check(noCwd.source.openReference(session, { ref: '@p001' }) === false, 'no cwd → a token click claims nothing');
check(await noCwd.source.resolveLabel(session, 'p001') === '', 'no cwd → no label');
noCwd.source.warm(session);
check(noCwd.calls.fetch.length === 0, 'no cwd → no host request');

const empty = makeSource({ payload: { project: '/work/Empty', seq: 1, parts: [], runs: [], sceneRunIds: [] } });
check((await empty.source.candidates(session, req(''))).length === 0, 'a workspace with no objects has no group rows');

const broken = makeSource({ fail: true });
check((await broken.source.candidates(session, req(''))).length === 0, 'a failed read hides the groups');
check(JSON.stringify(broken.source.lexicon(session)) === '[]', 'a failed read publishes no lexicon names');

// ── sent-message rules + renderers ───────────────────────────────────────
const rule = partReferenceRule();
const hit = rule.match('请看 @p001 和 @p003', 0);
check(hit?.data.partId === 'p001' && hit.start === 3, 'the part rule finds the first @pNNN token', JSON.stringify(hit));
const second = rule.match('请看 @p001 和 @p003', hit.end);
check(second?.data.partId === 'p003', 'the part rule finds the next token after the first', JSON.stringify(second));
check(rule.match('@p003abc', 0) === undefined, 'a longer part word is not a part token');
check(rule.match('mail@p001', 0) === undefined, 'a part token inside a word is not claimed');
check(rule.match('path/@p001', 0) === undefined, 'a part token after a path slash is not claimed');

const assemblyRule = assemblyReferenceRule();
const runHit = assemblyRule.match('对照 @r001 的结果', 0);
check(runHit?.id === ASSEMBLY_REFERENCE_RULE_ID && runHit?.data.runId === 'r001' && runHit.start === 3,
  'the assembly rule finds @rNNN', JSON.stringify(runHit));
check(assemblyRule.match('@r001abc', 0) === undefined && assemblyRule.match('x/r001', 0) === undefined,
  'the assembly rule keeps word/path boundaries');
check(PART_REFERENCE_RULE_ID === 'cad-part' && ASSEMBLY_REFERENCE_RULE_ID === 'cad-assembly',
  'the two rules own distinct slot keys');
check(typeof PartReference === 'function' && typeof AssemblyReference === 'function',
  'both sent-message renderers are components');

console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);

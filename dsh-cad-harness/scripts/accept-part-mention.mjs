// Acceptance for the `@` menu's part group (2026-12-04, U27 slice 2).
//
// The group's job is small and easy to get subtly wrong: one row per LIVE part,
// the head version as the hint, a menu that stays hidden in a non-CAD session,
// and a click that opens the panel on the part the token names — not on
// whatever the panel happened to show.
//
//   node scripts/accept-part-mention.mjs
import {
  createPartMentionSource, matchMentionParts, mentionPartsOf, mentionText, partIdOf,
  partReferenceRule, PartReference,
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
    { id: 'p001', name: '凳面', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v003' }, { id: 'v001' }], runIds: [] },
    { id: 'p002', name: '凳腿', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [], runIds: [] },
    { id: 'p003', name: '退役件', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v009' }], runIds: [], retiredAt: '2026-12-02T00:00:00Z' },
  ],
  runs: [],
  sceneRunIds: [],
};

// ── the fold ───────────────────────────────────────────────────────────────
const parts = mentionPartsOf(payload);
check(parts.length === 1, 'only live parts with a version become rows', parts.map((p) => p.id).join(','));
check(parts[0].id === 'p001' && parts[0].name === '凳面', 'row keeps id + human name', `${parts[0].id}/${parts[0].name}`);
check(parts[0].head === 'v003', 'head is versions[0], not the last element', parts[0].head);
check(mentionPartsOf({}).length === 0, 'an empty/garbage payload yields no rows');
check(mentionPartsOf({ parts: [{ id: 'x', name: '' , versions: [{ id: 'v1' }] }] })[0].name === 'x',
  'a blank name falls back to the id');

// ── the query ──────────────────────────────────────────────────────────────
check(matchMentionParts(parts, '').length === 1, 'empty query keeps every row');
check(matchMentionParts(parts, '凳').length === 1, 'query matches the human name');
check(matchMentionParts(parts, 'P00').length === 1, 'query matches the id, case-insensitively');
check(matchMentionParts(parts, 'zzz').length === 0, 'no match yields no rows');

// ── the inserted text ──────────────────────────────────────────────────────
check(mentionText('p001') === '@p001 ', 'pick inserts the bare id + one trailing space', JSON.stringify(mentionText('p001')));
check(mentionText('p001').trim() === '@p001', 'the token carries no name (a space or CJK char would end it)', JSON.stringify(mentionText('p001')));
check(partIdOf('@p001') === 'p001', 'a bare token names its part');
check(partIdOf('@p001 凳面') === 'p001', 'a token with the name alias still names its part');
check(partIdOf('p001') === '', 'a token without @ claims nothing');

// ── the sent-message renderer ──────────────────────────────────────────────
const rule = partReferenceRule();
const hit = rule.match('请看 @p001 和 @p003', 0);
check(hit?.data.partId === 'p001' && hit.start === 3, 'the rule finds the first @pNNN token', JSON.stringify(hit));
const second = rule.match('请看 @p001 和 @p003', hit.end);
check(second?.data.partId === 'p003', 'the rule finds the next token after the first', JSON.stringify(second));
check(rule.match('@p003abc', 0) === undefined, 'a longer word is not a part token');
check(rule.match('mail@p001', 0) === undefined, 'a token inside a word is not claimed');
check(rule.match('path/@p001', 0) === undefined, 'a token after a path slash is not claimed');
check(typeof PartReference === 'function', 'the renderer is a component');

// ── the source ─────────────────────────────────────────────────────────────
const makeSource = (opts = {}) => {
  const calls = { fetch: 0, opened: [], cwd: '' };
  const source = createPartMentionSource({
    cwdOf: opts.cwdOf ?? (() => '/work/ToyMarker'),
    // Default: the session never bound a corpus, so the cwd is the answer.
    projectOf: opts.projectOf ?? (async () => (opts.cwdOf ? opts.cwdOf() : '/work/ToyMarker')),
    fetchParts: async (cwd) => {
      calls.fetch += 1;
      calls.cwd = cwd;
      if (opts.fail) throw new Error('HTTP 500');
      return opts.payload ?? payload;
    },
    openPart: (target) => calls.opened.push(target),
  });
  return { source, calls };
};
const session = { sessionId: 's1' };
const req = (query = '') => ({ query, signal: new AbortController().signal });

const { source, calls } = makeSource();
check(source.trigger === '@' && source.order > 30, 'the group is an @ source after files/sessions', `${source.trigger}/${source.order}`);
check(source.lexicon(session) === undefined, 'lexicon is undefined before the first read (no decoration, no fetch)');

const rows = await source.candidates(session, req(''));
check(rows.length === 1 && rows[0].name === 'p001', 'candidates expose the part row');
check(rows[0].description.includes('v003'), 'the row says which version it points at', rows[0].description);
check(calls.fetch === 1, 'one read serves the candidates call');

await source.candidates(session, req('凳'));
check(calls.fetch === 1, 'a second keystroke reuses the cached tree (no refetch)');
check(JSON.stringify(source.lexicon(session)) === JSON.stringify(['p001']), 'lexicon now names the part');
check(await source.resolveName(session, 'p001') === '凳面', 'resolveName returns the human name for the renderer');
check(await source.resolveName(session, 'p999') === '', 'an unknown id resolves to empty (renderer falls back to the raw token)');

let notified = 0;
const off = source.subscribeLexicon(session, () => { notified += 1; });
check(typeof off === 'function', 'subscribeLexicon returns a disposer');
off();

const pick = source.onPick({ candidate: rows[0] });
check(pick.text === '@p001 ', 'onPick inserts plain text, not a chip', JSON.stringify(pick.text));

// Click → open the panel on exactly that part, addressed by the RESOLVED project.
check(source.openReference(session, { ref: '@p001' }) === true, 'a known token is claimed');
check(calls.opened.length === 1 && calls.opened[0].partId === 'p001', 'the click opens the named part', JSON.stringify(calls.opened));
check(calls.opened[0].project === '/proj/ToyMarker', 'the click addresses the resolved corpus root, not the session cwd', calls.opened[0].project);
check(source.openReference(session, { ref: '@p999' }) === false, 'an unknown token is refused (falls through to other sources)');
check(source.openReference(session, { ref: 'p001' }) === false, 'a token without @ is refused');
check(calls.opened.length === 1, 'a refused token opens nothing');

// ── the corpus is the CONVERSATION's binding, not its cwd ──────────────────
// A session bound to a sub-project must list the SUB-project's parts: the cwd
// corpus is the wrong tree (2026-12-04 report).
const subPayload = {
  project: '/proj/ToyMarker/sub',
  seq: 1,
  parts: [{ id: 'p900', name: '子项目件', nameSource: 'agent', lastActiveAt: '2026-12-01T00:00:00Z', versions: [{ id: 'v001' }], runIds: [] }],
  runs: [],
  sceneRunIds: [],
};
const bound = makeSource({
  cwdOf: () => '/work/ToyMarker',
  projectOf: async () => '/proj/ToyMarker/sub',
  payload: subPayload,
});
const subRows = await bound.source.candidates(session, req(''));
check(subRows.length === 1 && subRows[0].name === 'p900',
  'the group lists the bound sub-project, not the cwd corpus', subRows.map((row) => row.name).join(','));
check(bound.calls.cwd === '/proj/ToyMarker/sub', 'the read addresses the bound corpus', bound.calls.cwd);

// ── hidden outside a CAD session ───────────────────────────────────────────
const none = makeSource({ cwdOf: () => '' });
check((await none.source.candidates(session, req(''))).length === 0, 'no cwd → no rows (the group does not exist)');
check(none.source.openReference(session, { ref: '@p001' }) === false, 'no cwd → a token click claims nothing');
check(none.calls.fetch === 0, 'no cwd → no host request');

// A workspace without a corpus answers with an empty tree.
const emptySource = createPartMentionSource({
  cwdOf: () => '/work/plain',
  projectOf: async () => '/work/plain',
  fetchParts: async () => ({ project: '/work/plain', parts: [], runs: [], sceneRunIds: [] }),
  openPart: () => {},
});
check((await emptySource.candidates(session, req(''))).length === 0, 'a workspace with no parts has no group');

// ── a failed read hides the group and retries ──────────────────────────────
const broken = makeSource({ fail: true });
check((await broken.source.candidates(session, req(''))).length === 0, 'a failed read hides the group');
check(JSON.stringify(broken.source.lexicon(session)) === '[]', 'a failed read publishes no lexicon names');

console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);

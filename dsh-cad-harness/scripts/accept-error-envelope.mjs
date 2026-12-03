#!/usr/bin/env node
// N16 acceptance (first slice): stable code + stage + hint + cause for the
// errors that cross the export boundary.

import { classifyError, envelopeText } from '../src/shared/error-envelope.ts';
import { withOutputContract } from '../src/host/tool-contract.ts';

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const cases = [
  ['operation timed out after 30s', 'timeout'],
  ['ENOENT: no such file or directory, open model.stl', 'not-found'],
  ['EACCES: permission denied', 'permission'],
  ['getaddrinfo ENOTFOUND example.invalid', 'network'],
  ['backend_not_available: kernel "cadquery" is planned', 'backend-not-available'],
  ['bad request: v is required', 'invalid-input'],
  ['something exploded', 'tool-failed'],
];
for (const [message, code] of cases) {
  const env = classifyError(new Error(message), 'export');
  check(`${code} is classified`, env.code === code, env.code);
  check(`${code} has a hint`, env.hint.length > 0);
  check(`${code} keeps cause`, env.cause.includes(message.split(':')[0]));
  check(`${code} text has code and hint`, envelopeText(env).includes(`[${code}]`) && envelopeText(env).includes('hint:'));
}
check('stage is carried', classifyError(new Error('x'), 'import').stage === 'import');
check('export-blocked is a code', classifyError(new Error('export-blocked'), 'export').code === 'export-blocked');

// A path inside the message must not decide the code (2026-12-03): the brief-gate
// fixture was created in /tmp/cad-brief-gate-work-udSSLL, and the `SSL` inside that
// random suffix turned every BOM-gate refusal into "[network]" with a
// "check network/proxy" hint. A user's project under .../ssl-rack/ would hit it
// on every call, so this is pinned rather than dismissed as bad luck.
const gateMessage = 'cad_part action=role: BOM gate: the project has no complete kickoff brief; the requested tool was not run.\n'
  + '  project: /tmp/cad-brief-gate-work-udSSLL/project\n  missing:\n    - brief.processes: the allowed process set is missing';
const hijacked = classifyError(new Error(gateMessage), 'cad_part action=role');
check('a path containing SSL does not hijack the code', hijacked.code === 'brief-gate', hijacked.code);
check('and the hint still asks for the brief', /kickoff brief/.test(hijacked.hint), hijacked.hint);
const sslProject = 'cad_check failed\n  at /home/me/ssl-rack/project/cad-data/versions/v001/model.stl';
check('a project path with ssl/tls is not a network error', classifyError(new Error(sslProject), 'inspect').code !== 'network',
  classifyError(new Error(sslProject), 'inspect').code);
check('our own markers beat a path token', classifyError(new Error('export-blocked\n  at /home/me/tls/x'), 'export').code === 'export-blocked');
check('a genuine errno still counts on any line', classifyError(new Error('request failed\n  cause: ECONNRESET'), 'fetch').code === 'network');

const wrapped = withOutputContract({
  name: 'test_tool',
  output: { schema: { type: 'object' } },
  execute: async () => { throw new Error('ENOENT: no such file or directory'); },
});
try {
  await wrapped.execute({}, {});
  check('wrapped tool throws', false);
} catch (error) {
  check('wrapped tool keeps the message', String(error.message).includes('ENOENT'));
  check('wrapped tool message carries the code', String(error.message).includes('[not-found]'));
  check('wrapped tool message carries the hint', String(error.message).includes('hint:'));
  check('wrapped tool gets a code', error.code === 'not-found', error.code);
  check('wrapped tool gets a stage', error.stage === 'test_tool', error.stage);
  check('wrapped tool gets a hint', typeof error.hint === 'string' && error.hint.length > 0);
  check('wrapped tool gets a cause', String(error.cause).includes('ENOENT'));
}
console.log(`\naccept-error-envelope: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

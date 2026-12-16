// Acceptance for `preflight` (DESIGN §25.7): the sequence may not lose a step, and a
// step that did not run may not be averaged into a pass.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preflightSummary, routePreflightPart, worstOf } from '../src/host/preflight.ts';
import { CAD_TOOL_GROUPS } from '../src/host/tool-groups.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`); };

check(worstOf(['not-excluded', 'not-excluded']) === 'not-excluded', 'all clean -> not-excluded');
check(worstOf(['not-excluded', 'difficult']) === 'difficult', 'a difficult step wins over clean ones');
check(worstOf(['difficult', 'excluded']) === 'excluded', 'an excluded step wins over difficult');
check(worstOf(['excluded', 'not-excluded', 'difficult']) === 'excluded', 'order does not matter');

const s = preflightSummary([
  { step: 'printability', ran: true, judgement: 'not-excluded', detail: 'ok' },
  { step: 'assembly', ran: false, judgement: 'difficult', detail: 'not orchestrated yet' },
]);
check(s.judgement === 'difficult', 'a step that did NOT run cannot be averaged into a pass', s.judgement);
check(s.notRun.length === 1 && s.notRun[0].step === 'assembly', 'it is listed in notRun');
check(s.unevaluable[0].startsWith('assembly:'), 'and its reason reaches unevaluable');

// ── per-part process routing ────────────────────────────────────────────────
// A preflight that screens every part with the FDM wall rule turns a 0.3mm
// stainless contact into "excluded" and a bought motor into a printability
// question. The route is decided by the declared process, not by the part list.
check(routePreflightPart({}).step === 'printability', 'undeclared process keeps the FDM default');
check(routePreflightPart({ processId: 'fdm-pla-0.4' }).step === 'printability', 'FDM -> printability');
check(routePreflightPart({ processId: 'sheet-metal-bend' }).step === 'sheet2d', 'sheet metal -> sheet2d');
check(routePreflightPart({ processId: 'cnc-turning' }).step === 'turning', 'turning -> turning');
check(routePreflightPart({ source: 'stock' }).step === 'none', 'source=stock is not fabricated');
check(routePreflightPart({ role: 'purchased' }).step === 'none', 'role=purchased is not fabricated');
check(routePreflightPart({ processId: 'no-such-process' }).step === 'none', 'unknown/custom process is an explicit handoff, not a printability fallback');

const src = await readFile(join(ROOT, 'src/host/tools.ts'), 'utf8');
check(/name: 'preflight'/.test(src), 'the tool is registered');
check(/ran: false/.test(src) && /does not orchestrate/.test(src), 'un-orchestrated steps are declared, not skipped silently');
check(/'connectivity'/.test(src) && /mesh-health:/.test(src), 'mesh-health is orchestrated through the same engine op measure_part uses');
check(!/\['mesh-health', /.test(src), 'and it is no longer a declared gap');
// assembly was the last declared gap; it is now orchestrated through the SAME job
// check_assembly runs — and an absent manifest must stay a ran:false, never a pass.
check(/routePreflightPart\(/.test(src), 'the tool routes each part by its declared process');
check(/stockParts\.add\(/.test(src), 'stock/purchased parts are excluded from fabrication screening');
check(/runAssemblyCheckJob\(undefined, project\)/.test(src), 'assembly is orchestrated through the same job check_assembly runs');
check(/an absent manifest is NOT a pass/.test(src), 'and a missing manifest is declared, not silently green');
check(/reusedAssembly/.test(src) && /reused fresh run/.test(src),
  'a fresh current assembly-check witness is reused instead of recomputed');
check(CAD_TOOL_GROUPS.deliver.includes('preflight'), 'preflight is in the deliver group (a group-scoped session still sees it)');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);

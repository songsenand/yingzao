#!/usr/bin/env node
// Acceptance: readiness score + mandatory post-turn gate (launch defaults).
//
//   threshold 70, six weights as agreed, N=1 automatic repair turn by default.
//   The gate is mandatory: N only bounds repair turns, it does not disable the check.
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'cad-readiness-home-'));
const WORK = mkdtempSync(join(tmpdir(), 'cad-readiness-work-'));
process.env.DSH_HOME = HOME;
const PROJ = join(WORK, 'project');
mkdirSync(PROJ, { recursive: true });
cpSync(join(process.cwd(), '..', 'examples', 'rocket-3part'), PROJ, { recursive: true });

const { computeDeliveryReadiness, formatReadinessReport } = await import('../src/host/delivery-readiness.ts');
const { normalizeMaxFollowups, shouldAutoFollowUp, applyDeliveryGate } = await import('../src/host/delivery-gate.ts');
const { readinessGateFindings } = await import('../src/host/export-gate.ts');
const { createProjectMarker, bindSessionToProject } = await import('../src/host/project.ts');

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

check(normalizeMaxFollowups(undefined) === 1, 'N defaults to 1');
check(normalizeMaxFollowups(2) === 2 && normalizeMaxFollowups(3) === 3, 'N can be 2 or 3');
check(normalizeMaxFollowups(9) === 3 && normalizeMaxFollowups(0) === 1, 'N clamps to 1..3');
const fake = { verdict: 'blocked', blockers: [{}], score: 10 };
check(shouldAutoFollowUp(fake, 0, 1) === true, 'a blocked first pass may use the one repair turn');
check(shouldAutoFollowUp(fake, 1, 1) === false, 'after N=1 the gate stops auto-repairing');
check(shouldAutoFollowUp(fake, 2, 3) === true, 'N=3 allows a second repair turn');
check(shouldAutoFollowUp({ verdict: 'ready', blockers: [] }, 0, 1) === false, 'a ready verdict stops at once');

const readiness = await computeDeliveryReadiness(PROJ);
check(readiness.dimensions.length === 6, 'six dimensions are reported', String(readiness.dimensions.length));
check(readiness.threshold === 70, 'threshold is 70');
check(readiness.verdict === 'blocked', 'the rocket fixture is blocked', readiness.verdict);
check(readiness.blockers.length > 0, 'hard blockers are separate from the score', String(readiness.blockers.length));
check(readinessGateFindings(readiness).some((f) => f.code === 'readiness.blocked'), 'the export gate gets a blocked readiness finding');
check(formatReadinessReport(readiness, { used: 1, max: 1 }).includes('NOT DELIVERED'), 'the report says NOT DELIVERED');

await createProjectMarker(PROJ, 'readiness fixture');
const agent = {
  session: {
    header: { id: 'readiness-gate' },
    events: [{
      type: 'user/message', seq: 1,
      data: { content: [{ type: 'text', text: '交付这个项目' }], source: { kind: 'user' } },
    }],
    snapshotEvents() { return this.events; },
  },
  ctx: { on: (_name, fn) => { agent.sessionHandler = fn; } },
  followups: [],
  injects: [],
  followup(message) { this.followups.push(message); },
  inject(message) { this.injects.push(message); },
};
await bindSessionToProject({ agent }, PROJ);

const handlers = {};
applyDeliveryGate({ on: (_name, fn) => { handlers.created = fn; } }, { maxFollowups: 1 });
handlers.created({ agent });
await agent.sessionHandler(agent.session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
check(agent.followups.length === 1, 'the first failed gate issues one repair turn', String(agent.followups.length));
check(String(agent.followups[0]?.content?.[0]?.text).startsWith('[cad-delivery-gate]'), 'the repair turn is marked');

agent.session.events.push({
  type: 'user/message', seq: 2,
  data: { content: [{ type: 'text', text: '[cad-delivery-gate]\nNOT DELIVERED' }], source: { kind: 'user' } },
});
await agent.sessionHandler(agent.session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
check(agent.followups.length === 1, 'after N=1 it does not start another repair turn');
check(agent.injects.length === 1, 'the final NOT DELIVERED report is injected for the next turn');
check(existsSync(join(PROJ, 'cad-data', 'delivery-status.json')), 'the status file is written');
const status = JSON.parse(readFileSync(join(PROJ, 'cad-data', 'delivery-status.json'), 'utf8'));
check(status.verdict !== 'ready' && String(status.report).includes('NOT DELIVERED'), 'the status records the failed delivery', status.verdict);

console.log(`\naccept-readiness: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

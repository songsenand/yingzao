#!/usr/bin/env node
// Acceptance: binary delivery state + the agent-first reminder ladder.
//
//   - no score, no 70, no N: the plan's gaps are the judgement;
//   - a user turn with design/verification activity is evaluated even when the
//     user never mentioned delivery (the four-bar case);
//   - the agent is reminded first (inject by default, followup on a completion
//     claim / delivery attempt), and only an ineffective reminder escalates;
//   - `cad_deliver defer` stops the ladder for that revision.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'cad-delivery-home-'));
process.env.DSH_HOME = HOME;

const {
  computeDeliveryState, formatDeliveryReport, hasDeliverySubject, deliveryRevision,
  readDeliveryDefer, readDeliveryReceipt, readDeliveryReminder,
  writeDeliveryDefer, writeDeliveryReceipt,
} = await import('../src/host/delivery-state.ts');
const { applyDeliveryGate } = await import('../src/host/delivery-gate.ts');
const { createDeferDeliveryTool } = await import('../src/host/deliver-defer.ts');
const { createProjectMarker, bindSessionToProject, projectStores } = await import('../src/host/project.ts');
const { createPart, attachVersion } = await import('../src/host/parts.ts');
const { saveVersion } = await import('../src/host/version.ts');
const { writeBinaryStl } = await import('../src/host/mesh.ts');

// A 10 mm cube, written here so the fixture needs no runtime and no local corpus.
function cubeStl(size = 10) {
  const h = size / 2;
  const v = [[-h,-h,-h],[h,-h,-h],[h,h,-h],[-h,h,-h],[-h,-h,h],[h,-h,h],[h,h,h],[-h,h,h]];
  const vertProperties = new Float32Array(v.flat());
  const faces = [
    [0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],
    [1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7],
  ];
  return writeBinaryStl({ vertProperties, triVerts: new Uint32Array(faces.flat()) });
}

let passed = 0;
let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

let sessionNo = 0;
async function freshProject() {
  const dir = mkdtempSync(join(tmpdir(), 'cad-delivery-proj-'));
  await createProjectMarker(dir, 'delivery fixture');
  // Self-contained fixture. This used to copy examples/rocket-3part, which
  // .gitignore excludes: the corpus existed only on a developer machine, so the
  // test died in a fresh clone (CI). Delivery state needs one printed part, one
  // version and a one-part assembly — all writable here without a runtime.
  const project = projectStores(dir);
  const part = await createPart(project.partStore, 'body', 'agent');
  const versionId = await saveVersion(project.store, {
    scadCode: 'cube(10);', stl: cubeStl(10), userIntent: 'gate fixture', partId: part.id,
  });
  await attachVersion(project.partStore, part.id, versionId);
  mkdirSync(join(dir, 'assembly'), { recursive: true });
  writeFileSync(join(dir, 'assembly', 'assembly.json'), JSON.stringify({
    schemaVersion: 1,
    name: 'gate fixture',
    root: {
      kind: 'assembly', id: 'root',
      children: [{ id: 'body', kind: 'part', part: part.name, version: versionId }],
    },
  }, null, 2));
  return dir;
}

let seq = 0;
async function makeAgent(project, header = {}) {
  const agent = {
    session: {
      header: { id: `delivery-gate-${++sessionNo}`, ...header },
      events: [],
      snapshotEvents() { return this.events; },
    },
    ctx: { on: (_name, fn) => { agent.sessionHandler = fn; } },
    followups: [],
    injects: [],
    followup(message) { this.followups.push(message); },
    inject(message) { this.injects.push(message); },
  };
  await bindSessionToProject({ agent }, project);
  const handlers = {};
  applyDeliveryGate({ on: (_name, fn) => { handlers.created = fn; } });
  handlers.created({ agent });
  return agent;
}

async function runTurn(agent, turn, {
  text = '画一个四连杆，仿真，FDM 打印',
  sourceKind = 'user',
  tools = [],
  assistant = '画好了，仿真通过',
} = {}) {
  const base = ++seq;
  agent.session.events.push({ type: 'turn/start', seq: base, data: { turn } });
  agent.session.events.push({
    type: 'user/message', seq: base + 1,
    data: { content: [{ type: 'text', text }], source: { kind: sourceKind } },
  });
  for (const [index, tool] of tools.entries()) {
    agent.session.events.push({
      type: 'tool/call', seq: base + 2 + index,
      data: { turn, step: 1, name: tool.name, arguments: JSON.stringify(tool.args ?? {}) },
    });
  }
  agent.session.events.push({
    type: 'assistant/message', seq: base + 2 + tools.length,
    data: { turn, step: 2, message: { content: [{ type: 'text', text: assistant }] } },
  });
  const end = {
    type: 'turn/end', seq: base + 3 + tools.length,
    data: { turn, reason: { kind: 'completed' } },
  };
  agent.session.events.push(end);
  await agent.sessionHandler(agent.session, end);
}

const PROJ = await freshProject();
const state = await computeDeliveryState(PROJ);
check(state.verdict === 'blocked', 'a corpus with gaps is blocked', state.verdict);
check(state.warnings.length > 0 && state.blockers.length > 0, 'warnings and blockers are the report', `${state.blockers.length}+${state.warnings.length}`);
check(!Object.hasOwn(state, 'score') && !Object.hasOwn(state, 'threshold'), 'the state has no score or threshold');
check(!Object.hasOwn(state, 'planVerdict') && !Object.hasOwn(state, 'difficult'), 'difficult is not a third state');
check(Array.isArray(state.warnings), 'soft findings travel as warnings');
check(!/Score:/.test(formatDeliveryReport(state)), 'the report carries no score line');
check(/NOT DELIVERED/.test(formatDeliveryReport(state)), 'the report says NOT DELIVERED');
check(/Warnings/.test(formatDeliveryReport(state)), 'the report separates warnings from blockers');
const synthetic = {
  project: PROJ, revision: 'rev', verdict: 'blocked', blockers: [],
  warnings: [
    { id: 'thin-wall', target: 'thin-wall', check: 'delivery', why: '0.8mm' },
    { id: 'draft-angle', target: 'draft-angle', check: 'delivery', why: '1deg', exceptionId: 'ex-1' },
  ],
};
const syntheticReport = formatDeliveryReport(synthetic);
check(/UNEXPLAINED/.test(syntheticReport) && /exception ex-1/.test(syntheticReport), 'warnings report explained vs unexplained', syntheticReport);
check(typeof state.revision === 'string' && state.revision.length === 16, 'the revision is a stable 16-char hash', state.revision);

// An explained warning must keep its exception id through the delivery state:
// auditExport carries it, and dropping it here is what made every warning print
// UNEXPLAINED forever and present() refuse.
const warnCodes = [...new Set(state.warnings.map((w) => w.id))];
writeFileSync(join(PROJ, 'evidence-exceptions.json'), JSON.stringify({
  schemaVersion: 1,
  exceptions: warnCodes.map((code, i) => ({
    id: `EX-F${i + 1}`, finding: code, reason: 'fixture', expiresAt: '2030-01-01T00:00:00.000Z',
  })),
}, null, 2));
const explained = await computeDeliveryState(PROJ);
const kept = explained.warnings.filter((w) => w.exceptionId);
check(kept.length > 0, 'an explained warning keeps its exception id', JSON.stringify(explained.warnings.map((w) => [w.id, w.exceptionId])));
check(!/UNEXPLAINED/.test(formatDeliveryReport(explained)), 'the report stops calling an explained warning UNEXPLAINED');
rmSync(join(PROJ, 'evidence-exceptions.json'));

check(await hasDeliverySubject(PROJ), 'a project with printed parts has a delivery subject');
const EMPTY = mkdtempSync(join(tmpdir(), 'cad-delivery-empty-'));
check(!(await hasDeliverySubject(EMPTY)), 'an empty project has no delivery subject');

// A receipt is the proof of a delivery act; a second revision invalidates it.
const receipt = await writeDeliveryReceipt(PROJ, state.revision, 'present', { files: [{ path: 'part.stl', sha256: 'abc123' }] });
check((await readDeliveryReceipt(PROJ))?.revision === state.revision, 'the receipt records the revision');
check(receipt.channel === 'present', 'the receipt records the channel');
const warnReceipt = await writeDeliveryReceipt(PROJ, state.revision, 'export', {
  files: [{ path: 'part.stl', sha256: 'abc123' }],
  warnings: state.warnings.slice(0, 1),
});
check(warnReceipt.warnings?.[0]?.id === state.warnings[0]?.id, 'warnings are recorded in the receipt');
check((await readDeliveryReminder(PROJ)) === null, 'a receipt clears the reminder ladder');

// Defer: reason is mandatory and the record is revision-scoped.
const deferTool = createDeferDeliveryTool({}, { revision: async () => 'abc123' });
let deferError = '';
try { await deferTool.execute({}, { agent: { session: { header: { id: 'defer' } } } }); } catch (e) { deferError = String(e?.message ?? e); }
check(/reason/.test(deferError), 'defer refuses a missing reason', deferError);
await writeDeliveryDefer(PROJ, state.revision, 'still iterating');
check((await readDeliveryDefer(PROJ))?.reason === 'still iterating', 'defer records the reason');

// Deferring is allowed, but it must say plainly that nothing was delivered.
{
  const deferProject = await freshProject();
  const deferAgent = await makeAgent(deferProject);
  const deferResult = await createDeferDeliveryTool({}).execute(
    { reason: 'still iterating: linkage geometry' },
    { agent: deferAgent },
  );
  check(deferResult.delivered === false && deferResult.verdict === 'not-delivered',
    'a successful defer reports delivered:false / not-delivered',
    JSON.stringify(deferResult));
  check(/NOT DELIVERED/.test(deferResult.effect ?? '') && /not a pass/i.test(deferResult.effect ?? ''),
    'the defer result says NOT DELIVERED and not a pass', String(deferResult.effect ?? ''));
  check(/tell the user/i.test(deferResult.note ?? '') && /NOT delivered/i.test(deferResult.note ?? ''),
    'the defer result tells the agent to state that it is not delivered', String(deferResult.note ?? ''));
  check((await readDeliveryDefer(deferProject))?.reason === 'still iterating: linkage geometry',
    'the defer tool records the reason on the bound project');
}

// The four-bar case: user never said "deliver", but the turn generated and
// simulated a printed part and the assistant claimed completion.
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  await runTurn(agent, 1, {
    tools: [
      { name: 'cad_part', args: { action: 'generate', args: { part: 'link' } } },
      { name: 'cad_simulate', args: { action: 'motion', args: {} } },
    ],
    assistant: '画好了，仿真通过。',
  });
  check(agent.followups.length === 1, 'a completion claim on a design turn gets one followup', String(agent.followups.length));
  check(agent.injects.length === 0, 'the active reminder does not also inject');
  check(agent.followups[0]?.source?.kind === 'cad-delivery-gate', 'the followup is not attributed to the user');
  check(agent.followups[0]?.source?.form === 'notice', 'the followup is a notice-form context');
  const followText = String(agent.followups[0]?.content?.[0]?.text ?? '');
  check(/a check, not a work order/i.test(followText), 'the reminder frames itself as a check, not a work order');
  check(/STOP/.test(followText) && /do not re-run/i.test(followText), 'it says to stop when the gate is already done');
  check(/Re-read the CURRENT state/.test(followText), 'it tells the agent to re-read instead of trusting the snapshot');
  check(/whether the DESIGN is complete/.test(followText), 'it asks the agent to state whether the design is complete');
  check(/preflight/.test(followText) && /present/.test(followText), 'complete + undelivered sends it through the delivery gate');
  check(/defer/.test(followText), 'incomplete work defers instead of delivering');
  check((await readDeliveryReminder(project))?.remindedAt !== undefined, 'the reminder is recorded');

  await runTurn(agent, 2, {
    text: String(agent.followups[0]?.content?.[0]?.text ?? ''),
    sourceKind: 'cad-delivery-gate',
    tools: [],
    assistant: '知道了。',
  });
  check(agent.followups.length === 1, 'an ineffective reminder does not start a second followup');
  check((await readDeliveryReminder(project))?.escalatedAt !== undefined, 'an ineffective reminder escalates to the user');
}

// Ordinary iteration: the gate does NOT read the turn's text. A design turn that
// ends without claiming anything is still unfinished work, so it gets the same
// check turn; the message itself says "still iterating? defer".
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  await runTurn(agent, 1, {
    text: '把孔再调大 0.2',
    tools: [{ name: 'cad_part', args: { action: 'generate', args: { part: 'link' } } }],
    assistant: '已改，继续看下一处。',
  });
  check(agent.followups.length === 1, 'an ordinary design turn gets the check turn', String(agent.followups.length));
  check(agent.injects.length === 0, 'the check turn does not also inject');
  check((await readDeliveryReminder(project))?.remindedAt !== undefined, 'the reminder is recorded');
}

// A fresh receipt or a fresh defer means the ladder is over for this revision.
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  const revision = await deliveryRevision(project);
  await writeDeliveryReceipt(project, revision, 'present');
  await runTurn(agent, 1, { tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }] });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a fresh receipt stops the gate');
}
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  const revision = await deliveryRevision(project);
  await writeDeliveryDefer(project, revision, 'still iterating');
  await runTurn(agent, 1, { tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }] });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a fresh defer stops the gate');
}

// No design/verification activity, or a synthetic non-user turn: nothing.
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  await runTurn(agent, 1, { text: '这个机构的规格是什么？', tools: [], assistant: '这是规格说明。' });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a read-only user turn is ignored');
  await runTurn(agent, 2, {
    sourceKind: 'goal',
    tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }],
    assistant: '画好了。',
  });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a synthetic non-user turn is ignored');
}

// A subproject can be delegated to a subagent. Its only input is an
// agent-message relay, so the gate must evaluate that too — otherwise the
// subproject's design turn is never checked. A non-delegated agent-message
// relay stays ignored, and goal turns remain synthetic.
{
  const project = await freshProject();
  const agent = await makeAgent(project, { delegationDepth: 1, origin: 'subagent', parentSession: 'session-parent' });
  await runTurn(agent, 1, {
    sourceKind: 'agent-message',
    tools: [{ name: 'cad_part', args: { action: 'generate', args: { part: 'link' } } }],
    assistant: '子项目零件已生成。',
  });
  check(agent.followups.length === 1, 'a delegated subagent design turn gets a followup', String(agent.followups.length));
  check(agent.injects.length === 0, 'the subagent followup does not also inject');
  check((await readDeliveryReminder(project))?.remindedAt !== undefined, 'the subagent reminder is recorded');
}
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  await runTurn(agent, 1, {
    sourceKind: 'agent-message',
    tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }],
    assistant: '转述结果。',
  });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a non-delegated agent-message relay is ignored');
}
{
  const project = await freshProject();
  const agent = await makeAgent(project, { delegationDepth: 1, origin: 'subagent' });
  await runTurn(agent, 1, {
    sourceKind: 'agent-message',
    tools: [],
    assistant: '只读了说明。',
  });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a read-only subagent turn is ignored');
  await runTurn(agent, 2, {
    sourceKind: 'goal',
    tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }],
    assistant: '画好了。',
  });
  check(agent.followups.length === 0 && agent.injects.length === 0, 'a subagent goal turn stays synthetic');
}

// A check is not a delivery attempt: the audit already printed the same gaps, so
// a follow-up here would only repeat them.
{
  const project = await freshProject();
  const agent = await makeAgent(project);
  await runTurn(agent, 1, {
    text: '现在缺什么？',
    tools: [{ name: 'cad_deliver', args: { action: 'audit' } }],
    assistant: '审计结果如下。',
  });
  check(agent.followups.length === 0, 'an audit turn does not get a follow-up');
  check(agent.injects.length === 1, 'an audit turn gets the gaps as context');
}

// A receipt/defer from an older revision must not suppress the gate.
{
  const project = await freshProject();
  const oldRevision = await deliveryRevision(project);
  await writeDeliveryReceipt(project, oldRevision, 'present');
  const asm = join(project, 'assembly', 'assembly.json');
  writeFileSync(asm, `${readFileSync(asm, 'utf8')}\n`);
  const agent = await makeAgent(project);
  await runTurn(agent, 1, {
    tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }],
    assistant: '画好了。',
  });
  check(agent.followups.length === 1, 'a receipt from the previous revision does not suppress the gate');
}
{
  const project = await freshProject();
  const oldRevision = await deliveryRevision(project);
  await writeDeliveryDefer(project, oldRevision, 'still iterating');
  const asm = join(project, 'assembly', 'assembly.json');
  writeFileSync(asm, `${readFileSync(asm, 'utf8')}\n`);
  const agent = await makeAgent(project);
  await runTurn(agent, 1, {
    tools: [{ name: 'cad_part', args: { action: 'generate', args: {} } }],
    assistant: '画好了。',
  });
  check(agent.followups.length === 1, 'a defer from the previous revision does not suppress the gate');
}

console.log(`\naccept-delivery-gate: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

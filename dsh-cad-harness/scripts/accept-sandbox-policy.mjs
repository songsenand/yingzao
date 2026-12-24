// Acceptance: CAD tools honour the session's DSH sandbox policy.
//
// The reported hole: a session in `read-only` could still call `cad_part
// generate` because the plugin wrote through `node:fs` instead of the stock
// filesystem/shell tools. This test pins the two layers that close it:
//
//   1. the per-tool guard (`cadActionMutation` + the wrapper) denies project
//      mutations in read-only and confines them to the workspace in
//      workspace-write;
//   2. central writers (version/run/parts/project marker) refuse as a second
//      line of defence, and `ensureProjectDir` does not stamp a project in a
//      read-only session.
//
//   node scripts/accept-sandbox-policy.mjs
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'cad-sandbox-home-'));
process.env.DSH_HOME = home;

const { registerCadTools } = await import('../src/host/tools.ts');
const { registerCadToolsWithSurfaces } = await import('../src/host/register-with-surfaces.ts');
const { cadActionMutation } = await import('../src/host/sandbox-policy.ts');
const { withCadSandbox } = await import('../src/host/sandbox-context.ts');
const { ensureProjectDir, projectStores } = await import('../src/host/project.ts');
const { saveVersion } = await import('../src/host/version.ts');
const { beginRun } = await import('../src/host/runs.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (ok) console.log(`  PASS ${label}`);
  else { failures++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n--- ${title}`);

function makeProject(dir) {
  mkdirSync(join(dir, 'cad-data'), { recursive: true });
  writeFileSync(join(dir, 'cad-data', 'project.json'), JSON.stringify({
    schemaVersion: 1,
    cwd: dir,
    key: `test-${dir.split('/').pop()}`,
    title: dir.split('/').pop(),
    createdAt: new Date().toISOString(),
  }, null, 2));
  return dir;
}

function fakeCtx(policyService) {
  const tools = new Map();
  const ctx = {
    tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } },
    on: () => {},
    effect: (fn) => fn(),
    reflect: { get: (key) => (key === 'sandboxPolicy' ? policyService : undefined) },
  };
  return { ctx, tools };
}

function policyServiceFor(bySession) {
  return {
    resolve: ({ session }) => bySession.get(session.header.id),
  };
}

const execOf = (id, cwd) => ({ agent: { session: { header: { id, cwd } } } });

section('classification (unknown actions fail closed)');
{
  const table = [
    ['cad_part', 'generate', 'generate_part', {}, 'project'],
    ['cad_part', 'library', 'library_part', { op: 'list' }, 'none'],
    ['cad_part', 'library', 'library_part', { op: 'import' }, 'project'],
    ['cad_assembly', 'datums', 'set_datums', {}, 'none'],
    ['cad_assembly', 'datums', 'set_datums', { datums: [{ name: 'a', point: [0, 0, 0] }] }, 'project'],
    // check writes a run (runAssemblyCheckJob → beginRun), so it is a project write.
    ['cad_assembly', 'check', 'check_assembly', {}, 'project'],
    ['cad_session', 'info', 'project_info', {}, 'none'],
    ['cad_session', 'bind', 'bind_project', {}, 'host'],
    ['cad_session', 'agreement', 'design_agreement', { op: 'show' }, 'none'],
    ['cad_session', 'agreement', 'design_agreement', { op: 'write' }, 'project'],
    ['cad_deliver', 'plan', 'deliver', {}, 'none'],
    ['cad_deliver', 'invite', 'raise_attention', {}, 'host'],
    ['cad_deliver', 'audit', 'delivery_audit', {}, 'project'],
    ['cad_inspect', 'versions', 'list_versions', {}, 'none'],
    ['cad_inspect', 'measure', 'measure', {}, 'project'],
    ['cad_see', 'render', 'render_part', {}, 'host'],
    ['cad_see', 'assembly', 'render_assembly', {}, 'host'],
    ['cad_python', 'run', 'run_python', {}, 'unsandboxed'],
    ['cad_python', 'runtime', 'python_runtime', { action: 'status' }, 'none'],
    ['cad_python', 'runtime', 'python_runtime', { action: 'install' }, 'unsandboxed'],
    ['new_surface', 'new_action', 'new_tool', {}, 'project'],
  ];
  for (const [surface, action, tool, args, expected] of table) {
    const got = cadActionMutation(surface, action, tool, args);
    check(got === expected, `${surface}.${action} → ${expected}`, `got ${got}`);
  }
}

section('tool guard: read-only denies project writes, allows reads and host state');
{
  const workspace = join(home, 'workspace');
  const projectDir = makeProject(join(workspace, 'project-a'));
  const policies = new Map();
  const { ctx, tools } = fakeCtx(policyServiceFor(policies));
  registerCadTools(ctx, { toolScope: 'preset', presets: ['cad'] });
  const exec = execOf('s-ro', projectDir);
  policies.set('s-ro', { mode: 'read-only', workspaceRoot: workspace });

  await tools.get('bind_project').execute({ dir: projectDir }, exec);
  check(true, 'bind (host state) is allowed in read-only');

  const info = await tools.get('project_info').execute({}, exec);
  check(info?.selected === true, 'project_info (read) is allowed in read-only', JSON.stringify(info));

  let refused = '';
  try {
    await tools.get('create_part').execute({ name: '支座' }, exec);
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: read-only\]/.test(refused) && /cad_part\.create/.test(refused),
    'create_part is denied in read-only', refused);
  check(!existsSync(join(projectDir, 'cad-data', 'parts', 'manifest.json')),
    'the denied create_part wrote no parts manifest');

  refused = '';
  try {
    await tools.get('run_python').execute({ code: 'print(1)' }, exec);
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: read-only\]/.test(refused) && /cad_python\.run/.test(refused),
    'cad_python.run is denied in read-only', refused);

  // Switching the session policy flips the same call without recreating tools.
  policies.set('s-ro', { mode: 'workspace-write', workspaceRoot: workspace });
  const made = await tools.get('create_part').execute({ name: '支座' }, exec);
  check(made?.created === true, 'the same create_part succeeds after switching to workspace-write', JSON.stringify(made));
  check(existsSync(join(projectDir, 'cad-data', 'parts', 'manifest.json')),
    'workspace-write wrote the parts manifest');
}

section('tool guard: workspace-write confines the project to the workspace');
{
  const workspace = join(home, 'workspace');
  const outside = makeProject(join(home, 'outside', 'project-b'));
  const policies = new Map();
  const { ctx, tools } = fakeCtx(policyServiceFor(policies));
  registerCadTools(ctx, { toolScope: 'preset', presets: ['cad'] });
  const exec = execOf('s-out', outside);
  policies.set('s-out', { mode: 'workspace-write', workspaceRoot: workspace });

  await tools.get('bind_project').execute({ dir: outside }, exec);
  let refused = '';
  try {
    await tools.get('create_part').execute({ name: '支座' }, exec);
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: workspace-write\]/.test(refused) && /outside/.test(refused),
    'a project outside the workspace is denied in workspace-write', refused);
  check(!existsSync(join(outside, 'cad-data', 'parts', 'manifest.json')),
    'the denied outside create_part wrote no parts manifest');

  policies.set('s-out', { mode: 'danger-full-access', workspaceRoot: workspace });
  const made = await tools.get('create_part').execute({ name: '支座' }, exec);
  check(made?.created === true, 'danger-full-access allows the outside project', JSON.stringify(made));
}

section('tool guard: no sandbox service stays unrestricted');
{
  const dir = makeProject(join(home, 'no-policy', 'project-c'));
  const { ctx, tools } = fakeCtx(undefined);
  registerCadTools(ctx, { toolScope: 'preset', presets: ['cad'] });
  const exec = execOf('s-none', dir);
  await tools.get('bind_project').execute({ dir }, exec);
  const made = await tools.get('create_part').execute({ name: '支座' }, exec);
  check(made?.created === true, 'a composition without ctx.sandboxPolicy keeps the old behaviour', JSON.stringify(made));
}

section('surface path: delegated and surface-only tools are guarded too');
{
  const workspace = join(home, 'surface-workspace');
  const dir = makeProject(join(workspace, 'project-d'));
  const policies = new Map();
  const { ctx, tools } = fakeCtx(policyServiceFor(policies));
  registerCadToolsWithSurfaces(ctx, { toolSurfaces: ['part', 'deliver'] });
  const exec = execOf('s-surface', dir);
  policies.set('s-surface', { mode: 'read-only', workspaceRoot: workspace });

  // The surface delegates to the already-guarded legacy tool.
  let refused = '';
  try {
    await tools.get('cad_part').execute({ action: 'create', args: { name: '支座' } }, exec);
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: read-only\]/.test(refused) && /cad_part\.create/.test(refused),
    'cad_part surface create is denied in read-only', refused);

  // Surface-only delivery tools are wrapped by register-with-surfaces.
  refused = '';
  try {
    await tools.get('cad_deliver').execute({ action: 'defer', args: { reason: 'still iterating' } }, exec);
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: read-only\]/.test(refused) && /cad_deliver\.defer/.test(refused),
    'surface-only cad_deliver.defer is denied in read-only', refused);
}

section('central writers: defence in depth');
{
  const workspace = join(home, 'central');
  const dir = join(workspace, 'project-e');
  mkdirSync(dir, { recursive: true });
  const project = projectStores(dir);

  await withCadSandbox({ mode: 'read-only', workspaceRoot: workspace }, () => ensureProjectDir(project));
  check(!existsSync(join(dir, 'cad-data', 'project.json')),
    'ensureProjectDir does not create/stamp a project in read-only');

  let refused = '';
  try {
    await withCadSandbox({ mode: 'read-only', workspaceRoot: workspace }, () =>
      saveVersion(project.store, { scadCode: 'cube(1);', stl: new Uint8Array([1]), userIntent: 'blocked' }));
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: read-only\]/.test(refused) && /saveVersion/.test(refused),
    'saveVersion refuses in read-only', refused);

  refused = '';
  try {
    await withCadSandbox({ mode: 'read-only', workspaceRoot: workspace }, () =>
      beginRun(project.runStore, { kind: 'measure', title: 'blocked' }));
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: read-only\]/.test(refused) && /beginRun/.test(refused),
    'beginRun refuses in read-only', refused);

  const outside = join(home, 'central-outside');
  const outsideProject = projectStores(outside);
  mkdirSync(join(outside, 'cad-data'), { recursive: true });
  refused = '';
  try {
    await withCadSandbox({ mode: 'workspace-write', workspaceRoot: workspace }, () =>
      saveVersion(outsideProject.store, { scadCode: 'cube(1);', stl: new Uint8Array([1]), userIntent: 'outside' }));
  } catch (error) { refused = String(error?.message ?? error); }
  check(/\[sandbox: workspace-write\]/.test(refused) && /outside/.test(refused),
    'saveVersion refuses a project outside the workspace', refused);
}

console.log(failures ? `\naccept-sandbox-policy: ${failures} FAILURE(S)` : '\naccept-sandbox-policy: PASS');
process.exit(failures ? 1 : 0);

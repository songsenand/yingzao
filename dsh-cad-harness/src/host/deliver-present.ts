// CAD-owned model delivery channel.
//
// The model names a version and a format; the plugin generates the bytes, marks
// the exact path for a one-shot handoff, dispatches core `present`, and writes a
// receipt only after the presentation succeeded. The model never supplies a
// file path, so a `/tmp/*.stl` (or a stale project file) cannot claim delivery.

import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  computeDeliveryState, formatDeliveryReport, writeDeliveryReceiptForState,
  type DeliveryFile, type DeliveryState,
} from './delivery-state.ts';
import { consumeGeneratedDelivery, markGeneratedDelivery } from './delivery-handoff.ts';
import { projectStores, resolveProjectCwd, type ProjectStores } from './project.ts';
import { buildEvidenceClosure } from './evidence/closure.ts';
import { loadVerifyProject } from './verify/project.ts';
import { exportVersionBytes, type VersionExport } from './version-export.ts';
import type { LegacyTool } from './surface.ts';

interface PresentFile { path: string; description?: string }

export interface PresentDeliveryDeps {
  state?: (projectRoot: string, opts?: { versionId?: string }) => Promise<DeliveryState>;
  exportVersion?: (project: ProjectStores, versionId: string, format: string) => Promise<VersionExport>;
  /** The version must be the one the current assembly pins (not a fresh draft). */
  versionInProject?: (projectRoot: string, versionId: string) => Promise<boolean>;
  dispatch?: (ctx: any, files: PresentFile[], exec: any) => Promise<any>;
}

async function defaultVersionInProject(projectRoot: string, versionId: string): Promise<boolean> {
  const project = await loadVerifyProject(projectRoot);
  return project.currentVersionSet.includes(versionId);
}

async function defaultDispatch(ctx: any, files: PresentFile[], exec: any): Promise<any> {
  const batch = await ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id: randomUUID(),
      name: 'present',
      arguments: JSON.stringify({ files }),
    }],
    signal: exec.signal,
    agent: exec.agent,
  });
  const result = batch?.results?.[0]?.result;
  if (!result) throw new Error('present returned no result');
  if (result.isError) throw new Error(String(result.error?.message ?? 'present failed'));
  return result.value;
}

export function createPresentDeliveryTool(ctx: any, deps: PresentDeliveryDeps = {}): LegacyTool {
  const stateOf = deps.state ?? computeDeliveryState;
  const exportVersion = deps.exportVersion ?? exportVersionBytes;
  const versionInProject = deps.versionInProject ?? defaultVersionInProject;
  const dispatch = deps.dispatch ?? defaultDispatch;
  return {
    name: 'present_delivery',
    description:
      'Deliver a project version through the CAD delivery gate. The plugin generates the file ' +
      '(version + format), checks the delivery state, and only then presents it. Use this instead of ' +
      'calling core `present` for CAD artifacts; bare present of a CAD path is rejected because it ' +
      'cannot prove the file was gate-generated.',
    parameters: {
      versionId: {
        type: 'string', required: true,
        description: 'Version id to deliver (e.g. "v012").',
      },
      format: {
        type: 'string',
        description: 'File format: stl (default), step, 3mf, obj, off or wrl.',
      },
      description: {
        type: 'string',
        description: 'Brief description for the user.',
      },
    },
    surface: {
      id: 'cad_deliver',
      action: 'present',
      summary: 'Generate a version file through the gate and present it; blocked until ready.',
    },
    async execute(rawArgs: unknown, exec: any): Promise<any> {
      const args = (rawArgs ?? {}) as { versionId?: unknown; format?: unknown; description?: unknown };
      const versionId = String(args.versionId ?? '').trim();
      if (!versionId) throw new Error('cad_deliver present: missing required property "versionId"');
      const format = String(args.format ?? 'stl').trim().toLowerCase() || 'stl';
      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });

      const state = await stateOf(cwd, { versionId });
      if (state.verdict !== 'ready' || state.warnings.some((warning) => !warning.exceptionId)) {
        throw new Error(formatDeliveryReport(state));
      }
      if (!(await versionInProject(cwd, versionId))) {
        throw new Error(`cad_deliver present: version ${versionId} is not in the current assembly; `
          + 'present the pinned version, or write the new version into the assembly and re-run the gate.');
      }
      // The evidence closure is the hard gate's last look: every required
      // obligation must be covered, waived by an attributed evidence-exceptions
      // entry, or there must be no required obligation at all. The receipt
      // already records the closure; this makes an open closure refuse delivery
      // instead of merely travelling as a warning.
      const closure = await buildEvidenceClosure(cwd);
      if (closure.status === 'open') {
        const open = closure.obligations
          .filter((o) => o.required && o.status !== 'covered' && o.status !== 'waived')
          .slice(0, 8)
          .map((o) => `${o.id} (${o.status}${o.code ? `, ${o.code}` : ''}): ${o.why ?? 'no witness'}`);
        throw new Error(
          `cad_deliver present: the evidence closure is open (${closure.totals.open}/${closure.totals.required} required obligation(s) not closed). ` +
          `Open obligations:\n- ${open.join('\n- ')}` +
          '\nProduce the missing evidence, narrow the declared scope, or add an attributed evidence-exceptions waiver (id/finding/reason/expiresAt).',
        );
      }

      const project = projectStores(cwd);
      const exported = await exportVersion(project, versionId, format);
      const directory = join(cwd, 'cad-data', 'deliveries', randomUUID());
      await mkdir(directory, { recursive: true });
      const path = join(directory, exported.name);
      await writeFile(path, exported.bytes);

      const file: DeliveryFile = { path, sha256: exported.sha256, bytes: exported.bytes.length };
      markGeneratedDelivery(path);
      let value: any;
      try {
        value = await dispatch(ctx, [{
          path,
          ...(typeof args.description === 'string' && args.description.trim() ? { description: args.description } : {}),
        }], exec);
      } catch (error) {
        // The mark is one-shot; a failed presentation must not leave a live
        // handoff for a later bare `present`.
        consumeGeneratedDelivery(path);
        throw error;
      }
      // Receipt after the successful presentation; it is the durable proof.
      try {
        await writeDeliveryReceiptForState(state, 'cad_deliver', { files: [file] });
      } catch {
        // The file is already delivered; a receipt write failure is an audit gap,
        // not a reason to make the tool look failed.
      }
      return value;
    },
  };
}

/** Used by the surface registry to expose the action without touching tools.ts. */
export function registerPresentDelivery(tools: Map<string, LegacyTool>, ctx: any, deps: PresentDeliveryDeps = {}): void {
  tools.set('present_delivery', createPresentDeliveryTool(ctx, deps));
}

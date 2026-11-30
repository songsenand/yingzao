// CAD-owned model delivery channel.
//
// `cad_deliver({ action: "present" })` is the model-facing counterpart of the
// core `present`: it checks readiness FIRST, then dispatches the core tool as a
// nested call. The core present still delivers the files; the veto on
// `tools/pre-execute` remains the backstop if some other path calls it.

import { randomUUID } from 'node:crypto';
import {
  computeDeliveryState, formatDeliveryReport, writeDeliveryReceiptForState, type DeliveryState,
} from './delivery-state.ts';
import { resolveProjectCwd } from './project.ts';
import type { LegacyTool } from './surface.ts';

interface PresentFile { path: string; description?: string }

export interface PresentDeliveryDeps {
  state?: (projectRoot: string) => Promise<DeliveryState>;
  dispatch?: (ctx: any, files: PresentFile[], exec: any) => Promise<any>;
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
  const dispatch = deps.dispatch ?? defaultDispatch;
  return {
    name: 'present_delivery',
    description:
      'Present CAD files through the delivery gate. Checks readiness first; when the project is not ready it returns the NOT DELIVERED report and attaches nothing. When ready it dispatches the core present tool. Use this instead of calling present directly for CAD artifacts.',
    parameters: {
      files: {
        type: 'array', required: true,
        description: 'Files to present, 1-4. Same shape as the core present tool: {path, description?}.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            path: { type: 'string', required: true, description: 'Path of an existing regular file.' },
            description: { type: 'string', description: 'Brief description for the user.' },
          },
        },
      },
    },
    surface: {
      id: 'cad_deliver',
      action: 'present',
      summary: 'Gate + present CAD files; blocked until readiness is ready.',
    },
    async execute(rawArgs: unknown, exec: any): Promise<any> {
      const files = (rawArgs as { files?: unknown })?.files;
      if (!Array.isArray(files) || files.length === 0) throw new Error('cad_deliver present: missing required property "files"');
      const normalized: PresentFile[] = files.map((f: any) => ({
        path: String(f?.path ?? ''),
        ...(typeof f?.description === 'string' ? { description: f.description } : {}),
      }));
      if (normalized.some((f) => !f.path.trim())) throw new Error('cad_deliver present: every file needs a path');

      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });
      const state = await stateOf(cwd);
      if (state.verdict !== 'ready') throw new Error(formatDeliveryReport(state));
      const value = await dispatch(ctx, normalized, exec);
      // The nested core `present` also records a receipt through tools/result;
      // this write names the CAD channel and is idempotent for the same revision.
      // A receipt is an audit aid: a failed write must not turn a delivered file
      // into a tool error after the attachment already happened.
      try {
        await writeDeliveryReceiptForState(state, 'cad_deliver', { files: normalized.map((file) => file.path) });
      } catch { /* keep the delivered value */ }
      return value;
    },
  };
}

/** Used by the surface registry to expose the action without touching tools.ts. */
export function registerPresentDelivery(tools: Map<string, LegacyTool>, ctx: any, deps: PresentDeliveryDeps = {}): void {
  tools.set('present_delivery', createPresentDeliveryTool(ctx, deps));
}

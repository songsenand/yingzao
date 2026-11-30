// Veto `present` for unverified CAD deliverables (DSH `tools/pre-execute`).
//
// `present` is a DSH core tool, so the CAD plugin cannot rely on the model
// choosing `cad_deliver`. The tools service exposes a pre-execute waterfall with
// allow/deny; this gate denies a CAD file attachment until the delivery plan has
// no blockers. Non-CAD files and unbound sessions pass through.
//
// The same module records the delivery receipt on a successful CAD presentation:
// `tools/result` is the hook that observes the committed outcome, so a receipt is
// written only when the file actually went out.

import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { computeDeliveryState, formatDeliveryReport, writeDeliveryReceiptForState } from './delivery-state.ts';
import { resolveProjectCwd } from './project.ts';

const CAD_FILE_RE = /\.(stl|step|stp|3mf|dxf|obj|gcode|zip)$/i;

function filesOf(args: unknown): { path: string }[] {
  const raw = (args as { files?: unknown })?.files;
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is { path: string } => typeof (f as { path?: unknown })?.path === 'string');
}

/** Whether a present call carries a CAD artifact (extension or project data path). */
export function isCadDelivery(args: unknown, projectRoot?: string): boolean {
  for (const file of filesOf(args)) {
    if (CAD_FILE_RE.test(file.path)) return true;
    if (projectRoot) {
      const normalized = file.path.replace(/\\/g, '/');
      // Review PNGs and notes under cad-data are not CAD deliverables; only the
      // export area and the artifact extensions above are.
      if (normalized.includes('/exports/') || normalized.startsWith('exports/')) return true;
    }
  }
  return false;
}

/**
 * Content sniffing, independent of the file name. A renamed STL/STEP still gets
 * caught; a PDF or a note does not.
 */
export async function sniffCadFile(path: string): Promise<boolean> {
  let handle;
  try {
    handle = await open(path, 'r');
    const info = await handle.stat();
    if (!info.isFile() || info.size < 4) return false;
    const head = Buffer.alloc(Math.min(2048, info.size));
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (bytesRead < 4) return false;
    // ZIP container (3MF/project bundle) or STEP.
    if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return true;
    const text = head.toString('utf8', 0, bytesRead);
    if (/^\s*ISO-10303-21;/.test(text)) return true;
    if (/^\s*solid\b/i.test(text) && /facet/i.test(text)) return true;
    if (/\$ACADVER|^\s*0\s*\r?\n\s*SECTION/m.test(text)) return true;
    if (/^(?:;.*\r?\n)?\s*G0?1\b/m.test(text) && /(?:^|\n)\s*M10[49]\b/m.test(text)) return true;
    // Binary STL: 80-byte header + uint32 triangle count + 50 bytes per triangle.
    if (bytesRead >= 84) {
      const count = head.readUInt32LE(80);
      if (count > 0 && info.size === 84 + 50 * count) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function anyLooksCad(files: readonly { path: string }[], roots: readonly string[]): Promise<boolean> {
  for (const file of files) {
    const candidates = isAbsolute(file.path)
      ? [file.path]
      : roots.map((root) => join(root, file.path));
    for (const candidate of candidates) {
      if (await sniffCadFile(candidate)) return true;
    }
  }
  return false;
}

async function looksCad(args: unknown, cwd: string, sessionCwd: string): Promise<boolean> {
  return isCadDelivery(args, cwd) || (await anyLooksCad(filesOf(args), [cwd, sessionCwd]));
}

/** Record the proof of a successful CAD presentation; never let it break the turn. */
async function recordPresentReceipt(exec: any, result: any): Promise<void> {
  if (exec?.name !== 'present' || result?.isError) return;
  try {
    const { cwd } = await resolveProjectCwd({ agent: exec.agent }, { requireSelection: true });
    const sessionCwd = String(exec.agent?.session?.header?.cwd ?? cwd);
    if (!(await looksCad(exec.arguments, cwd, sessionCwd))) return;
    const state = await computeDeliveryState(cwd);
    if (state.verdict !== 'ready') return;
    await writeDeliveryReceiptForState(state, 'present', { files: filesOf(exec.arguments).map((file) => file.path) });
  } catch {
    // A receipt is an audit aid; a failed write must not change the tool outcome.
  }
}

/**
 * Register the veto. A non-CAD presentation, an unbound session, or a state
 * computation failure falls through to the normal approval policy; a CAD file
 * with a blocked project is denied with the report the model must answer.
 */
export function applyPresentGate(ctx: any): void {
  if (typeof ctx?.on !== 'function') return;
  ctx.on('tools/pre-execute', async (exec: any, next: () => Promise<any>) => {
    if (exec?.name !== 'present') return next();
    try {
      const { cwd } = await resolveProjectCwd({ agent: exec.agent }, { requireSelection: true });
      const sessionCwd = String(exec.agent?.session?.header?.cwd ?? cwd);
      if (!(await looksCad(exec.arguments, cwd, sessionCwd))) return next();
      const state = await computeDeliveryState(cwd);
      if (state.verdict === 'ready') return next();
      return {
        kind: 'deny',
        reason: formatDeliveryReport(state),
        info: { name: 'cad-delivery-gate', code: 'DELIVERY_NOT_READY' },
      };
    } catch {
      // No selected project / unreadable project: not a CAD delivery this gate owns.
      return next();
    }
  });
  // A successful CAD present becomes the delivery receipt for this revision.
  ctx.on('tools/result', (exec: any, result: any) => {
    void recordPresentReceipt(exec, result);
  });
}

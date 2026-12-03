// One error shape for the surfaces that cross a process/HTTP boundary.
//
// WHY: "export failed: ENOENT ..." makes the reader classify the failure. A
// stable code + stage + hint is the machine-readable half; `cause` keeps the
// original text so nothing is hidden.

export type ErrorCode =
  | 'timeout'
  | 'not-found'
  | 'permission'
  | 'network'
  | 'backend-not-available'
  | 'invalid-input'
  | 'brief-gate'
  | 'export-blocked'
  | 'tool-failed';

export interface ErrorEnvelope {
  code: ErrorCode;
  stage: string;
  hint: string;
  cause: string;
  message: string;
}

const HINTS: Record<ErrorCode, string> = {
  timeout: 'retry, or reduce the workload; a timeout is not a pass and not a failure of the model',
  'not-found': 'check the path/version id; the project or artifact may have moved',
  permission: 'fix permissions or choose a writable project; do not run a write from a read-only install',
  network: 'check network/proxy or the configured mirror, then retry',
  'backend-not-available': 'run npx dsh-cad-backend --show and select an available kernel',
  'invalid-input': 'read the parameter name/type in the error; the tool did not run',
  'brief-gate': 'write the kickoff brief first (cad_assembly({ action: "write" })); the tool did not run',
  'export-blocked': 'run cad_deliver({ action: "audit" }) or cad_deliver({ action: "preflight" }), or confirm the export with a reason',
  'tool-failed': 'read cause; if it repeats, include dsh-cad-doctor --json in the report',
};

/**
 * Marks an Error that already carries an envelope.
 *
 * WHY: a surface tool delegates to its legacy implementation, and BOTH layers are
 * wrapped by the output contract. Without this marker the inner text was reclassified
 * and re-prefixed ("[tool-failed] cad_python: [tool-failed] run_python: ..."), which
 * doubles the prefix and names an op the model cannot call.
 */
export const ENVELOPE = Symbol.for('dsh-cad-harness.error-envelope');

interface EnvelopeCarrier {
  [ENVELOPE]?: ErrorEnvelope;
}

/** The envelope an error already carries, when a wrapper produced it. */
export function envelopeOf(error: unknown): ErrorEnvelope | undefined {
  return (error as EnvelopeCarrier | null | undefined)?.[ENVELOPE];
}

/** Attach the envelope to its Error (the text still carries it; tests read the fields). */
export function withEnvelope(error: Error, envelope: ErrorEnvelope): Error {
  Object.assign(error, {
    [ENVELOPE]: envelope,
    code: envelope.code, stage: envelope.stage, hint: envelope.hint, cause: envelope.cause,
  });
  return error;
}

/**
 * Classify an error without hiding the original message.
 *
 * ORDER MATTERS, and so does WHERE a token is read. Two rules, both learned from
 * a red release run on 2026-12-03:
 *
 *   1. OUR OWN distinctive markers (`backend_not_available`, `export-blocked`,
 *      `BOM gate`) are checked BEFORE the fuzzy network words. They are strings
 *      this plugin writes; nothing else can produce them, so they are never a
 *      coincidence.
 *   2. The fuzzy words (`network`, `TLS`, `SSL`, `certificate`) are read from the
 *      FIRST LINE only. A multi-line cause carries filesystem paths on its later
 *      lines, and a path is not a diagnosis: the brief-gate fixture happened to
 *      be created in `/tmp/cad-brief-gate-work-udSSLL`, whose random suffix
 *      contains `SSL`, so every refusal from that project was reported as a
 *      network failure with "check network/proxy" as its hint — a wrong hint on
 *      a correct refusal. A user's project under `.../ssl-rack/` would hit the
 *      same thing on every call. Errno codes stay whole-message: `ECONNRESET` in
 *      the middle of a stack is still a network fact.
 */
export function classifyError(error: unknown, stage: string): ErrorEnvelope {
  const cause = String((error as Error)?.message ?? error);
  const head = cause.split('\n')[0] ?? cause;
  const errno = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(cause);
  const code: ErrorCode =
    /timed out|timeout|deadline/i.test(head) ? 'timeout'
    : /ENOENT|not found|no such file|unknown version|unknown project/i.test(cause) ? 'not-found'
    : /EACCES|EPERM|EROFS|permission denied|read-only/i.test(cause) ? 'permission'
    : /backend_not_available/i.test(cause) ? 'backend-not-available'
    : /export-blocked/i.test(cause) ? 'export-blocked'
    : /BOM gate/i.test(cause) ? 'brief-gate'
    : errno || /network|TLS|SSL|certificate/i.test(head) ? 'network'
    : /invalid|expected|unknown argument|missing .* required|bad request/i.test(cause) ? 'invalid-input'
    : 'tool-failed';
  return { code, stage, hint: HINTS[code], cause, message: cause };
}

/** A compact text form for logs and tool replies. */
export function envelopeText(envelope: ErrorEnvelope): string {
  return `[${envelope.code}] ${envelope.stage}: ${envelope.message}\nhint: ${envelope.hint}`;
}

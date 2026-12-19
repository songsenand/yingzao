// One browser-side capture exit: PNG download.
//
// Every viewport that can take a screenshot can also save that same frame.
// Keeping the filename rule here is what stops the six call sites from drifting
// into `machine_…`, `runId_assembly_…`, `runId_f…` and friends: callers pass
// the identity of what the image shows, and this file appends the action slug
// and one timestamp in the same grammar.

import { downloadName } from '../shared/download-name';

/** The one timestamp format used by client-side image/video downloads. */
export const captureStamp = (): string =>
  new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

/**
 * Save a canvas as a PNG. `subject` is the image's identity (part/version,
 * machine, run + frame); `action` is a stable slug such as `shot` or
 * `playback`. The result is `<subject>_<action>_<timestamp>.png`.
 */
export function downloadCanvasPng(
  canvas: HTMLCanvasElement,
  subject: readonly (string | null | undefined)[],
  action = 'shot',
): void {
  const stamp = captureStamp();
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName([...subject, action, stamp], 'png', 'cad-shot');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, 'image/png');
}

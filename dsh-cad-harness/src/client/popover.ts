// One dismissal rule for every viewport popover / anchored panel:
// a click outside its own DOM, or Escape, closes it and returns focus to the
// trigger. Native <details> stays open until clicked again, which is why the
// old 更多 drawer and the old rail menus behaved differently.

import { useEffect, useRef, type RefObject } from 'react';

export function usePopoverDismiss(
  open: boolean,
  onDismiss: () => void,
  ...inside: RefObject<HTMLElement | null>[]
): void {
  const latest = useRef({ onDismiss, inside });
  latest.current = { onDismiss, inside };
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (latest.current.inside.some((ref) => ref.current?.contains(target))) return;
      latest.current.onDismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') latest.current.onDismiss();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);
}

/**
 * Large overlay sheets (analysis, report bodies) are dialogs, not menus:
 * working in the timeline/bar while they are open must not dismiss them.
 * Escape or their own close button is the exit; outside pointerdowns are not.
 */
export function useEscapeDismiss(open: boolean, onDismiss: () => void): void {
  const latest = useRef(onDismiss);
  latest.current = onDismiss;
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);
}

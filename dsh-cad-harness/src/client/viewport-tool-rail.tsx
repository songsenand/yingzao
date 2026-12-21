// The viewport's left tool column: 截图 → 存图 first, then the view's own
// tools/mode switches. Every 3D viewport renders its left chrome through this
// component, so the two capture actions cannot go missing in one view and stay
// in another. The column is absolutely positioned and never owns layout height.

import React from 'react';
import { btn } from './controls.ts';
import { t as tr } from './i18n.ts';
import { VIEWPORT_ACTIONS } from './viewport-actions';

type DataAttrs = Record<`data-${string}`, string | undefined>;

export interface ViewportToolRailProps {
  /** Capture and send to the session. */
  onScreenshot?: () => void;
  /** Capture the same frame and download it as PNG. */
  onSaveShot?: () => void;
  /** Optional count after the 截图 label (the part viewport shows its tray size). */
  shotCount?: number;
  /** Context-specific tooltip (the generic action title applies otherwise). */
  shotTitle?: string;
  saveTitle?: string;
  /** Keep the action in its stable slot while the scene loads. */
  shotDisabled?: boolean;
  saveDisabled?: boolean;
  /** Existing test hooks for each button; data-viewport-* is always present. */
  shotData?: DataAttrs;
  saveData?: DataAttrs;
  railData?: DataAttrs;
  top?: number;
  left?: number;
  zIndex?: number;
  /** View tools / mode switches, in the order below the capture pair. */
  children?: React.ReactNode;
}

export function ViewportToolRail(props: ViewportToolRailProps): React.ReactElement | null {
  if (!props.onScreenshot && !props.onSaveShot && !props.children) return null;
  const send = VIEWPORT_ACTIONS['shot.send'];
  const save = VIEWPORT_ACTIONS['shot.save'];
  const shotLabel = tr(send.labelKey) + (props.shotCount ? ` ${props.shotCount}` : '');
  return React.createElement(
    'div',
    {
      'data-region-id': 'viewport.tools.left',
      ...props.railData,
      style: {
        position: 'absolute',
        top: props.top ?? 6,
        left: props.left ?? 6,
        zIndex: props.zIndex ?? 7,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 3,
        pointerEvents: 'none',
      },
    },
    props.onScreenshot
      ? React.createElement('button', {
          type: 'button',
          'data-viewport-shot': '1',
          ...props.shotData,
          title: props.shotTitle ?? tr(send.titleKey),
          disabled: props.shotDisabled,
          onClick: props.onScreenshot,
          ...btn({ variant: 'chip', size: 'sm', strip: true }),
        }, shotLabel)
      : null,
    props.onSaveShot
      ? React.createElement('button', {
          type: 'button',
          'data-viewport-save': '1',
          ...props.saveData,
          title: props.saveTitle ?? tr(save.titleKey),
          disabled: props.saveDisabled,
          onClick: props.onSaveShot,
          ...btn({ variant: 'chip', size: 'sm', strip: true }),
        }, tr(save.labelKey))
      : null,
    props.children,
  );
}

// Shared viewport action vocabulary.
//
// A view may expose only the tools it can actually perform, but the common
// capture actions and the wording/icon behind them live here. The same action
// id is used by the left tool rail, the transport bar and the help copy; a
// viewport never invents a second `存图`/`Save` key under its own namespace.

import type { CadKey } from './i18n.ts';

export type ViewportActionId =
  | 'shot.send'
  | 'shot.save'
  | 'export.gif'
  | 'export.webm'
  | 'analysis';

export interface ViewportActionSpec {
  labelKey: CadKey;
  titleKey: CadKey;
}

/** The base set every 3D viewport gets when it has a renderer. */
export const BASE_VIEWPORT_ACTIONS: readonly ViewportActionId[] = ['shot.send', 'shot.save'];

export const VIEWPORT_ACTIONS: Record<ViewportActionId, ViewportActionSpec> = {
  'shot.send': { labelKey: 'action.shot.send.label', titleKey: 'action.shot.send.title' },
  'shot.save': { labelKey: 'action.shot.save.label', titleKey: 'action.shot.save.title' },
  'export.gif': { labelKey: 'action.export.gif.label', titleKey: 'action.export.gif.title' },
  'export.webm': { labelKey: 'action.export.webm.label', titleKey: 'action.export.webm.title' },
  'analysis': { labelKey: 'action.analysis.label', titleKey: 'action.analysis.title' },
};

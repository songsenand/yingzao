// The viewport's right-hand chip column: 视图 / 背景 (and optional extra chips).
//
// Every 3D viewport — part, playback, machine preview, contract bench — shows
// the same two view controls with the same names, sizes and popovers. Keeping
// the column in one component is what keeps the third chip (零件) in the same
// rhythm instead of hand-positioning it 8 px lower in one view and 12 px in
// another.
import React from 'react';
import { btn as prim } from './controls.ts';
import { defaultBackgroundId, VIEWPORT_BACKGROUNDS } from './lighting';
import { isDarkTheme } from './theme.ts';
import { SCENE, T } from './tokens.ts';
import { t as tr } from './i18n.ts';
import type { AxisSnap, StandardView } from './view-orientation';
import { usePopoverDismiss } from './popover';
import type { GroundMode } from './ground.ts';

const DIRS = [
  ['front', 'ui.view.front'], ['back', 'ui.view.back'], ['left', 'ui.view.left'],
  ['right', 'ui.view.right'], ['top', 'ui.view.top'], ['bottom', 'ui.view.bottom'],
  ['iso', 'ui.view.iso'],
] as const;

export function ViewportRightRail(props: {
  /** Omit the 视图 chip (a view-locked floor plan: contract bench / assembly). */
  hideView?: boolean;
  backgroundId?: string | null;
  onPickBackground?: (id: string | null) => void;
  onLook?: (view: StandardView | AxisSnap) => void;
  onReset?: () => void;
  /** The part viewport's fuller view menu (projection / ground / grid / edges). */
  projection?: 'persp' | 'ortho';
  onProjection?: (mode: 'persp' | 'ortho') => void;
  groundMode?: GroundMode;
  onGroundMode?: (mode: GroundMode) => void;
  groundGridOn?: boolean;
  onGroundGridToggle?: () => void;
  edgesOn?: boolean;
  onEdgesToggle?: () => void;
  /** Rendered after 视图/背景 in the same flex column (e.g. the 零件 chip). */
  extra?: React.ReactNode;
}): React.ReactElement | null {
  const [viewOpen, setViewOpen] = React.useState(false);
  const [bgOpen, setBgOpen] = React.useState(false);
  const viewPanelRef = React.useRef<HTMLDivElement>(null);
  const bgPanelRef = React.useRef<HTMLDivElement>(null);
  // Same dismissal rule as the part viewport's View menu: click outside or
  // Escape closes; selection closes. The shared rail used to only close on
  // selection, so the same panel behaved differently in two places.
  usePopoverDismiss(viewOpen || bgOpen, () => { setViewOpen(false); setBgOpen(false); }, viewPanelRef, bgPanelRef);
  return React.createElement('div', {
    'data-playback-rail': '1',
    'data-region-id': 'viewport.tools.right',
    style: {
      position: 'absolute', top: 8, right: 8, zIndex: 9,
      display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4,
      pointerEvents: 'none',
    },
  },
    !props.hideView && React.createElement('div', { ref: viewPanelRef, style: { position: 'relative', pointerEvents: 'auto' } },
      React.createElement('button', {
        ...prim({ variant: 'chip', size: 'xs', on: viewOpen }),
        type: 'button',
        'data-view-menu': viewOpen ? 'open' : 'closed',
        'data-playback-view-menu': viewOpen ? 'open' : 'closed',
        'aria-haspopup': 'dialog',
        'aria-expanded': viewOpen,
        title: tr('ui.view.title'),
        onClick: () => { setViewOpen((v) => !v); setBgOpen(false); },
      }, tr('ui.view.label')),
      viewOpen && React.createElement('div', {
        'data-view-panel': '1',
        'data-playback-view-panel': '',
        role: 'dialog',
        'aria-label': tr('ui.view.title'),
        style: {
          position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 13,
          background: T.plate, border: `1px solid ${T.line}`, borderRadius: 8,
          boxShadow: T.shadowLg, padding: 8, width: 208,
          display: 'flex', flexDirection: 'column', gap: 6,
        },
      },
        React.createElement('div', { style: { fontSize: 10, color: T.muted, fontWeight: 600 } }, tr('ui.view.directions')),
        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 } },
          ...DIRS.map(([key, label]) => React.createElement('button', {
            key, type: 'button', 'data-view': key, 'data-playback-view': key,
            onClick: () => { props.onLook?.(key as StandardView | AxisSnap); setViewOpen(false); },
            ...prim({ size: 'xs' }, {
              padding: '4px 6px', textAlign: 'center',
              ...(key === 'iso' ? { gridColumn: 'span 2' } : {}),
        }),
          }, tr(label)))),
        React.createElement('div', { style: { height: 1, background: T.border, margin: '2px 0 0' } }),
        // The part viewport's fuller menu. Playback/machine/bench pass no
        // handlers, so their shared menu keeps exactly the direction + home
        // set (and cannot show a button that does nothing).
        props.onProjection ? React.createElement(React.Fragment, null,
          React.createElement('div', { style: { fontSize: 10, color: T.muted, fontWeight: 600, marginTop: 2 } }, tr('ui.view.projection')),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 } },
            ...([['persp', 'ui.view.persp'], ['ortho', 'ui.view.ortho']] as const).map(([mode, label]) => {
              const active = props.projection === mode;
              return React.createElement('button', {
                key: mode, type: 'button', 'data-projection': mode, 'aria-pressed': active,
                onClick: () => props.onProjection?.(mode),
                ...prim({ size: 'xs', on: active, accent: T.accent }, {
                  padding: '4px 6px', textAlign: 'center',
                  ...(active ? { fontWeight: 600 } : {}),
                }),
              }, tr(label));
            })))
          : null,
        props.onGroundMode ? React.createElement(React.Fragment, null,
          React.createElement('div', { style: { height: 1, background: T.border, margin: '2px 0 0' } }),
          React.createElement('div', { style: { fontSize: 10, color: T.muted, fontWeight: 600, marginTop: 2 } }, tr('ui.view.ground')),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 } },
            ...([['rig', 'ui.view.groundRig'], ['world', 'ui.view.groundWorld']] as const).map(([mode, label]) => {
              const active = props.groundMode === mode;
              return React.createElement('button', {
                key: mode, type: 'button', 'data-ground-mode': mode, 'aria-pressed': active,
                title: tr(mode === 'rig' ? 'ui.view.groundRigTitle' : 'ui.view.groundWorldTitle'),
                onClick: () => props.onGroundMode?.(mode),
                ...prim({ size: 'xs', on: active, accent: T.accent }, {
                  padding: '4px 6px', textAlign: 'center',
                  ...(active ? { fontWeight: 600 } : {}),
                }),
              }, tr(label));
            }),
            React.createElement('button', {
              type: 'button', 'data-ground-grid': props.groundGridOn ? 'on' : 'off', 'aria-pressed': !!props.groundGridOn,
              title: tr('ui.view.gridTitle'),
              onClick: () => props.onGroundGridToggle?.(),
              ...prim({ size: 'xs', on: !!props.groundGridOn, accent: T.accent }, {
                padding: '4px 6px', textAlign: 'center', gridColumn: 'span 2',
              }),
            }, `${props.groundGridOn ? '☑' : '☐'} ${tr('ui.view.grid')}`),
            React.createElement('button', {
              type: 'button', 'data-edges-toggle': props.edgesOn ? 'on' : 'off', 'aria-pressed': !!props.edgesOn,
              title: tr('ui.view.edgesTitle'),
              onClick: () => props.onEdgesToggle?.(),
              ...prim({ size: 'xs', on: !!props.edgesOn, accent: T.accent }, {
                padding: '4px 6px', textAlign: 'center', gridColumn: 'span 2',
              }),
            }, `${props.edgesOn ? '☑' : '☐'} ${tr('ui.view.edges')}`),
          ))
          : null,
        React.createElement('button', {
          type: 'button', 'data-view-home': '1', 'data-playback-view-home': '1',
          onClick: () => { props.onReset?.(); setViewOpen(false); },
          title: tr('ui.view.homeTitle'),
          ...prim({ size: 'xs' }, {
            padding: '4px 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
          }),
        },
          React.createElement('span', null, `⤾ ${tr('ui.view.home')}`),
          React.createElement('span', { style: { fontSize: 10, color: T.muted } }, 'Home')))),
    props.onPickBackground ? React.createElement('div', { ref: bgPanelRef, 'data-bg-picker': '', style: { position: 'relative', pointerEvents: 'auto' } },
      React.createElement('button', {
        ...prim({ variant: 'chip', size: 'xs', on: bgOpen }),
        type: 'button',
        'data-playback-bg-menu': bgOpen ? 'open' : 'closed',
        title: tr('ui.bg.title', { label: (VIEWPORT_BACKGROUNDS.find((b) => b.id === props.backgroundId)
          ?? VIEWPORT_BACKGROUNDS.find((b) => b.id === defaultBackgroundId(isDarkTheme())))!.label }),
        onClick: () => { setBgOpen((v) => !v); setViewOpen(false); },
      }, tr('ui.bg.label')),
      bgOpen && React.createElement('div', {
        'data-playback-bg-panel': '',
        style: {
          position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 13,
          background: T.plate, border: `1px solid ${T.line}`, borderRadius: 8,
          boxShadow: T.shadowLg, padding: 5,
          display: 'flex', flexDirection: 'column', gap: 3,
        },
      },
        ...[null, ...VIEWPORT_BACKGROUNDS.map((b) => b.id)].map((id) => {
          const option = id === null ? null : VIEWPORT_BACKGROUNDS.find((b) => b.id === id)!;
          const label = option ? option.label : tr('ui.bg.auto');
          return React.createElement('button', {
            key: id ?? 'auto', type: 'button', 'data-bg-row': id ?? 'auto', 'data-playback-bg': id ?? 'auto',
            onClick: () => { props.onPickBackground?.(id); setBgOpen(false); },
            ...prim({ variant: 'menu', size: 'xs', on: props.backgroundId === id, accent: T.accent }, {
              width: 112, padding: '0 6px', fontSize: 11,
            }),
          },
            React.createElement('span', {
              style: {
                width: 14, height: 14, borderRadius: 4, flex: 'none',
                border: `1px solid ${T.line}`,
                background: option ? option.hex
                  : `linear-gradient(135deg, ${SCENE.groundPaper} 50%, ${SCENE.groundMidnight} 50%)`,
              },
            }),
            label);
        }))) : null,
    props.extra ?? null,
  );
}

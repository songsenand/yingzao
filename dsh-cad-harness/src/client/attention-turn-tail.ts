// The chat-side carrier of an attention pin: one small bar under the turn that
// raised it.
//
// WHY A CHAT BAR AND NOT A TOOL CARD. DSH dispatches tool views by tool NAME, so
// a button inside `cad_deliver`'s card would mean re-rendering that card for all
// of its ops (the user chose C for exactly this reason). The turn tail is an
// additive list slot: it costs nothing to other tools and it is where "what did
// this turn ask of me" already belongs.
//
// WHY IT VERIFIES LIVENESS ITSELF. A past turn's tail renders on scroll, long
// after its pin may have been superseded or delivered. Showing it then would
// re-raise attention the panel already considers spent, so the bar loads the
// pin's parts (cached 15 s) and applies the same pure rule as the panel.
//
// WHY IT SHOWS ONLY ITS OWN TURN. Pins carry the session seq of the raise; the
// turn's start/end events bracket them. Without that, every historical turn
// would show the newest pin — the same notice repeated down the transcript.

import React, { useEffect, useState } from 'react';
import { attentionSnapshot, deliveredFor, projectParts, spendAttentionNow, subscribeAttention } from './attention-store';
import { liveAttentionPins, pinsOfTurn, type AttentionPartView, type AttentionPinView } from './attention-view';
import { t as tr } from './i18n.ts';

const S: Record<string, React.CSSProperties> = {
  wrap: {
    display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', margin: '2px 0',
    padding: '4px 8px', borderRadius: 6, border: '1px solid currentColor', opacity: 0.9,
    fontSize: 12, color: 'inherit', maxWidth: '100%',
  },
  text: { flex: '1 1 180px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  btn: {
    fontSize: 11, padding: '1px 8px', borderRadius: 4, border: '1px solid currentColor',
    background: 'transparent', color: 'inherit', cursor: 'pointer', flex: 'none',
  },
  list: { flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 },
  row: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
};

/** Opening a pin is the plugin owner's business; injected once from the entry. */
let opener: ((pin: AttentionPinView) => void) | null = null;

/** Wire the "open the panel on this pin" action (called from the client entry). */
export function setAttentionOpener(fn: ((pin: AttentionPinView) => void) | null): void {
  opener = fn;
}

/**
 * One turn's attention bar.
 *
 * @param props - the turn-tail owner props (`turn`, plus the session scope).
 * @returns the bar, or null when this turn raised nothing still worth showing.
 */
export function AttentionTurnTail(props: any): React.ReactElement | null {
  const [attention, setAttention] = useState(() => attentionSnapshot());
  useEffect(() => subscribeAttention(() => setAttention(attentionSnapshot())), []);
  const [parts, setParts] = useState<Record<string, readonly AttentionPartView[]>>({});
  const [delivered, setDelivered] = useState<Record<string, readonly string[]>>({});
  const [expanded, setExpanded] = useState(false);

  const start = typeof props?.turn?.start?.seq === 'number' ? props.turn.start.seq as number : undefined;
  const end = typeof props?.turn?.end?.seq === 'number' ? props.turn.end.seq as number : undefined;
  const ofTurn = pinsOfTurn(attention.pins, start, end).filter((pin) => !attention.spent.includes(pin.key));
  const projectKey = [...new Set(ofTurn.map((pin) => pin.project))].join('|');

  useEffect(() => {
    let dead = false;
    for (const project of projectKey ? projectKey.split('|') : []) {
      if (parts[project]) continue;
      void projectParts(project).then((rows) => {
        if (dead) return;
        setParts((prev) => (prev[project] ? prev : { ...prev, [project]: rows }));
      });
      if (!delivered[project]) {
        void deliveredFor(project).then((versions) => {
          if (dead) return;
          setDelivered((prev) => (prev[project] ? prev : { ...prev, [project]: versions }));
        });
      }
    }
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  const live = ofTurn.filter((pin) => {
    const rows = parts[pin.project];
    // Unknown parts = not verified yet: show nothing rather than a stale claim.
    return rows
      ? liveAttentionPins([pin], attention.spent, pin.project, rows, delivered[pin.project] ?? []).length === 1
      : false;
  });
  if (live.length === 0) return null;

  const nameOf = (pin: AttentionPinView): string =>
    (parts[pin.project] ?? []).find((part) => part.id === pin.partId)?.name ?? pin.partId ?? '';
  const newest = live[0];
  const one = live.length === 1;
  const label = one
    ? (newest.kind === 'run'
      ? tr('ui.attention.runStrip', {
        label: newest.partId ? `${nameOf(newest)} · ${newest.id}` : newest.id,
      })
      : tr('ui.attention.strip', { name: nameOf(newest), version: newest.id }))
      + (newest.note ? ` — ${newest.note}` : '')
    : tr('ui.attention.turnMany', { count: live.length });

  const row = (pin: AttentionPinView): React.ReactElement => React.createElement(
    'div',
    { key: pin.key, style: S.row },
    React.createElement('span', {
      style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    }, `${nameOf(pin)} · ${pin.id}${pin.note ? ` — ${pin.note}` : ''}`),
    React.createElement('button', {
      type: 'button', style: S.btn, onClick: () => { opener?.(pin); },
    }, tr('ui.attention.open')),
    React.createElement('button', {
      type: 'button', style: S.btn, onClick: () => { void spendAttentionNow(pin.key); },
    }, tr('ui.attention.ack')),
  );

  return React.createElement(
    'div',
    { style: S.wrap, 'data-cad-attention-tail': '' },
    React.createElement('span', { style: S.text, title: one ? (newest.note ?? '') : '' }, label),
    React.createElement('button', {
      type: 'button', style: S.btn, onClick: () => { opener?.(newest); },
    }, tr('ui.attention.open')),
    one
      ? React.createElement('button', {
        type: 'button', style: S.btn, onClick: () => { void spendAttentionNow(newest.key); },
      }, tr('ui.attention.ack'))
      : React.createElement('button', {
        type: 'button', style: S.btn, onClick: () => setExpanded((value) => !value),
      }, expanded ? '▾' : '▸'),
    expanded && !one && React.createElement('div', { style: S.list }, live.map(row)),
  );
}

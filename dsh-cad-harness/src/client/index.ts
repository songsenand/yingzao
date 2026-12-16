// Client half entry: CAD viewer lives in the right sidebar as a tab, so the
// conversation keeps the center column (classic directory-workspace-viewer
// three-column layout).
//
// Services: `connection` (RPC + fetch), `slots` (tab body registration),
// `sidebarRight` (open/focus the tab), `sidebarRightTabs` (declare the type).

import React from 'react';
import { CadPanel, setClientServices } from './panel';
import { currentSessionId, refreshProjectScope, setProjectServices } from './project';
import { subscribeProducts } from './products-store';
import { decideActivityOpen } from './activity';
import { installCadLocale, t } from './i18n.ts';
import { installCadTheme } from './theme.ts';
import { installPartMention } from './part-mention.ts';
import { AttentionTurnTail, setAttentionOpener } from './attention-turn-tail';
import { requestPanelTarget } from './panel-target';
import { attentionSnapshot, subscribeAttention } from './attention-store';
import { shouldOpenPanel } from './attention-view';

/** Required services (cordis fiber inject). */
export const inject = ['connection', 'slots', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'conversation', 'locale'];

export const name = 'cad-harness-client';

// A one-line build marker: the client bundle is served from the host's startup
// cache (dsh-client-modules), so "did the page actually load the new build?"
// is a question that must be answerable from the console alone.
const CLIENT_BUILD = '2026-12-16.assembly-view.1';

/** Tab type identity; also the slot key for the tab body. */
const TAB_ID = 'cad-harness:viewer';
const TAB_KIND = 'cad-viewer';

/** Client plugin body: declare the tab type, register the body, open it. */
export function apply(ctx: any) {
  installCadLocale(ctx);
  // The `--cad-*` stylesheet carries the light and dark palettes every inline
  // style reads. Installing it before the first panel render is what makes
  // `T.ink` mean "this theme's ink" rather than "the light hex".
  ctx.effect(() => installCadTheme(), 'cad-harness: theme tokens');
  setClientServices({ connection: ctx.connection, sessions: ctx.sessions, conversation: ctx.conversation, root: ctx });
  setProjectServices({ sessions: ctx.sessions });
  // The `@` menu's third group: one row per part, click → this same panel tab.
  // Optional on the trigger service so a host without the web pipeline loses the
  // group, not the whole panel.
  installPartMention(ctx, { tabKind: TAB_KIND });

  // The chat-side carrier of an attention pin: a bar under the turn that raised
  // it. Opening it goes through the same panel navigation as the `@` click, so a
  // cold panel (no project selected yet) still lands on the pinned version.
  setAttentionOpener((pin) => {
    // A run pin is a playback, not a part: same panel, different record.
    const target = pin.kind === 'run'
      ? { project: pin.project, ...(pin.partId ? { partId: pin.partId } : {}), runId: pin.id }
      : { project: pin.project, partId: pin.partId, versionId: pin.id };
    requestPanelTarget(target);
    ctx.sidebarRight.openTab(TAB_KIND, { params: target });
  });

  // A fresh invitation pulls the panel up and lands on the record. Two bugs
  // lived here: the pin had to be raised after this page loaded (so "invite,
  // then refresh" did nothing), and `openTabs` is a CROSS-SESSION union — a CAD
  // tab open in any other session made this session look "already open".
  ctx.effect(() => {
    const seen = new Set<string>();
    let logged = '';
    return subscribeAttention(() => {
      const snapshot = attentionSnapshot();
      // Visible in DevTools: session resolution, what the page sees, and why a
      // pin did or did not open the panel. One line per change, not per poll.
      const signature = `${snapshot.sessionId}|${snapshot.pins.map((pin) => pin.key).join(',')}|${snapshot.spent.length}|${snapshot.error ?? ''}`;
      if (signature !== logged) {
        logged = signature;
        console.info('[cad-harness] attention', signature);
      }
      for (const pin of snapshot.pins) {
        // Key alone is not enough: re-inviting the same version updates `at`,
        // and that is a new ask (the host even un-spends it). Deduping by key
        // made every retry after the first invisible.
        const stamp = `${pin.key}@${pin.at}`;
        if (seen.has(stamp)) continue;
        seen.add(stamp);
        if (!shouldOpenPanel(pin, snapshot.spent, Date.now())) continue;
        console.info('[cad-harness] attention: opening panel', pin.key, pin.project);
        requestPanelTarget({ project: pin.project, partId: pin.partId, versionId: pin.id });
        try {
          ctx.sidebarRight.openTab(TAB_KIND, {
            params: { project: pin.project, partId: pin.partId, versionId: pin.id },
          });
        } catch (e) {
          console.warn('[cad-harness] attention openTab failed:', e);
        }
      }
    });
  }, 'cad-harness: open panel on attention');
  console.info('[cad-harness] client applied', CLIENT_BUILD);
  ctx.effect(() => {
    const dispose = ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register(
      { name: 'conversation.chat.turnTail', id: 'cad-attention', order: 60 },
      AttentionTurnTail,
    ));
    return () => dispose?.();
  }, 'cad-harness: attention turn tail');

  ctx.effect(() => {
    // 1. Declare the tab type (page kind, opened by openTab).
    const disposeType = ctx.sidebarRightTabs.register({
      id: TAB_ID,
      kind: TAB_KIND,
      title: () => t('tab.title'),
    });

    // 2. Register the tab body. The body receives useTabInfo() via context;
    // the viewer does not need navigation state.
    const disposeBody = ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register(
        { name: 'sidebar.right.pane.tab', key: TAB_ID },
        CadPanel,
      ),
    );

    return () => {
      disposeBody?.();
      disposeType?.();
    };
  }, 'cad-harness: right sidebar tab');

  // 3. Deliberately NO auto-open on startup. This plugin may be installed in a
  // general-purpose workspace (a code repo, a docs project), where a preview
  // panel that pops up on every UI load is noise. Instead:
  //   - the tab is declared (step 1), so the user can click it in the right dock;
  //   - the tab is opened ON DEMAND when CAD activity is detected, i.e. when the
  //     session model actually runs a CAD tool (a new version appears).
  // The first poll only records a baseline, so loading the UI never pops it up.
  ctx.effect(() => {
    let disposed = false;
    let lastSeen: number | null = null;
    /** Session the baseline belongs to; a conversation switch re-baselines. */
    let lastSession = '';

    const openTab = (reason: string) => {
      let attempts = 0;
      const tryOpen = () => {
        attempts++;
        try {
          ctx.sidebarRight.openTab(TAB_KIND);
          console.info('[cad-harness] tab opened on', reason);
        } catch {
          // openTab before the dock exists is swallowed — retry briefly.
          if (attempts < 8 && !disposed) setTimeout(tryOpen, 1000);
        }
      };
      tryOpen();
    };

    // Activity is per project: the panel is about to open on THIS session's
    // corpus, so an old project's timestamps must not open it here — and a
    // project with no parts at all is perfectly normal. A project switch
    // re-baselines: what was "new" in the previous project says nothing here.
    //
    // It is also per CONVERSATION. The tab is per session while the corpus is
    // shared, so another running conversation writing to the same project used
    // to pop this panel open with content this conversation never asked for.
    // The host stamps `originSessionId` on each version/run and echoes the
    // newest one as `activity`; only that conversation may auto-open it.
    // Unknown provenance (older rows, HTTP imports) stays closed: the safe
    // failure is "the user clicks the tab", not "an unrelated panel appears".
    const off = subscribeProducts(({ data }) => {
      if (disposed || !data) return;
      const { switched } = refreshProjectScope();
      const sessionId = currentSessionId();
      if (switched || sessionId !== lastSession) {
        lastSession = sessionId;
        lastSeen = null;
      }
      // The whole tree, not just versions: a finished validation run is CAD
      // activity too, and it is exactly what the human wants to look at next.
      const newest = (data.parts ?? []).reduce((m, p) => {
        const own = [...(p.versions ?? []), ...(p.runs ?? [])]
          .reduce((n, r) => Math.max(n, Date.parse(r.timestamp ?? '') || 0), 0);
        return Math.max(m, own);
      }, (data.scene ?? []).reduce((m, r) => Math.max(m, Date.parse(r.timestamp ?? '') || 0), 0));
      const decision = decideActivityOpen({
        activity: data.activity,
        newestAt: newest,
        lastSeen,
        sessionId,
      });
      lastSeen = decision.lastSeen;
      if (decision.open) {
        openTab('CAD activity in this conversation');
      } else if (decision.reason === 'other-session') {
        console.info('[cad-harness] CAD activity belongs to another conversation; not opening the tab');
      }
    });

    return () => { disposed = true; off(); };
  }, 'cad-harness: open tab on CAD activity');

  // 4. Explicit one-click activation control. Declaring a tab type does NOT put
  // a visible entry in the right dock (its entries only appear inside the guide
  // picker), so contribute a small toggle to the session header utilities —
  // a *list* slot, so no shipped control is shadowed (header.corner is single
  // and owned by the sidebar-right expand button).
  ctx.effect(() => {
    const openCadTab = () => {
      try {
        ctx.sidebarRight.openTab(TAB_KIND);
      } catch (e) {
        console.warn('[cad-harness] openTab from header control failed:', e);
      }
    };
    const CadOpenControl = () => React.createElement('button', {
      type: 'button',
      title: t('action.openPanelTitle'),
      onClick: openCadTab,
      style: {
        background: 'transparent',
        border: '1px solid currentColor',
        borderRadius: 6,
        color: 'inherit',
        cursor: 'pointer',
        fontSize: 12,
        lineHeight: 1.4,
        padding: '2px 8px',
        opacity: 0.85,
      },
    }, t('action.openPanel'));
    try {
      const dispose = ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register(
        { name: 'conversation.session.header.utilities', id: 'cad-open-control', order: 50 },
        CadOpenControl,
      ));
      console.info('[cad-harness] header open control registered');
      return () => dispose?.();
    } catch (e) {
      console.warn('[cad-harness] header control registration failed:', e);
      return () => {};
    }
  }, 'cad-harness: header open control');
}

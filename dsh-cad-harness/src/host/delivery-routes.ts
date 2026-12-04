// Delivery state route: the panel's read-only view of the ladder.
//
// One request returns the live audit state (blocked / ready + warnings) plus the
// revision-scoped records
// (receipt / defer / reminder). There is no user setting here: the old N knob
// was removed with the 70-point score (DECISION-LOG 2026-11-30 evening).

import {
  computeDeliveryState,
  readDeliveryDefer,
  readDeliveryReceipt,
  readDeliveryReminder,
} from './delivery-state.ts';
import { requestStores } from './project.ts';

export function registerDeliveryRoutes(ctx: any): void {
  // The connection service may activate AFTER this plugin applies (it does on
  // the web profile). Reading it once at apply and giving up left every
  // `/api/cad/deliver/*` route 404 for the whole host run — observed in the
  // panel's console. Poll briefly, like the CAD route block does.
  const attempt = (count: number): void => {
    if (typeof ctx?.reflect?.get !== 'function') return;
    const connection = ctx.reflect.get('connection');
    if (typeof connection?.fetch?.register !== 'function') {
      if (count < 30) setTimeout(() => attempt(count + 1), 2000);
      return;
    }
    register(connection);
  };
  attempt(0);
}

function register(connection: any): void {
  connection.fetch.register({
    path: '/api/cad/deliver/state',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      try {
        const { cwd } = requestStores(request);
        const state = await computeDeliveryState(cwd);
        const [receipt, defer, reminder] = await Promise.all([
          readDeliveryReceipt(cwd),
          readDeliveryDefer(cwd),
          readDeliveryReminder(cwd),
        ]);
        const current = <T extends { revision: string }>(value: T | null): T | null =>
          value && value.revision === state.revision ? value : null;
        return new Response(JSON.stringify({
          present: true,
          revision: state.revision,
          verdict: state.verdict,
          blockers: state.blockers,
          warnings: state.warnings,
          receipt: current(receipt),
          defer: current(defer),
          reminder: current(reminder),
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      } catch {
        return new Response(JSON.stringify({ present: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    },
  });
}

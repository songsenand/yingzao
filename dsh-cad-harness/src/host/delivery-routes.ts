// Delivery state route: the panel's read-only view of the ladder.
//
// One request returns the live plan state plus the revision-scoped records
// (receipt / defer / reminder). There is no user setting here: the old N knob
// was removed with the 70-point score (DECISION-LOG 2026-11-30 evening).

import {
  computeDeliveryState,
  readDeliveryDefer,
  readDeliveryReceipt,
  readDeliveryReminder,
} from './delivery-state.ts';
import { requestStores } from './project.ts';

export function registerDeliveryRoutes(connection: any): void {
  if (typeof connection?.fetch?.register !== 'function') return;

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
          planVerdict: state.planVerdict,
          rows: state.rows,
          gaps: state.gaps,
          blockers: state.blockers,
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

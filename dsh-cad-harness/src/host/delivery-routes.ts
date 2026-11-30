// Delivery gate routes: the panel's read-only status and the user's N setting.
//
// Kept out of tools.ts so the CAD tool registrar stays one concern and parallel
// work on the tool catalog does not collide with two small HTTP routes.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requestStores } from './project.ts';

export function registerDeliveryRoutes(connection: any): void {
  if (typeof connection?.fetch?.register !== 'function') return;

  connection.fetch.register({
    path: '/api/cad/deliver/status',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      const { cwd } = requestStores(request);
      try {
        const raw = await readFile(join(cwd, 'cad-data', 'delivery-status.json'), 'utf8');
        return new Response(raw, { status: 200, headers: { 'content-type': 'application/json' } });
      } catch {
        return new Response(JSON.stringify({ present: false }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    },
  });

  connection.fetch.register({
    path: '/api/cad/deliver/settings',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      const { cwd } = requestStores(request);
      const path = join(cwd, 'cad-data', 'delivery-gate.json');
      if (request.method === 'POST') {
        try {
          const body = await request.json() as { maxFollowups?: unknown };
          const raw = Number(body?.maxFollowups);
          if (![1, 2, 3].includes(raw)) return new Response('maxFollowups must be 1, 2 or 3', { status: 400 });
          await mkdir(join(cwd, 'cad-data'), { recursive: true });
          await writeFile(path, `${JSON.stringify({ maxFollowups: raw }, null, 2)}\n`, 'utf8');
          return new Response(JSON.stringify({ maxFollowups: raw }), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (error) {
          return new Response(String((error as Error)?.message ?? error), { status: 400 });
        }
      }
      try {
        const raw = JSON.parse(await readFile(path, 'utf8')) as { maxFollowups?: unknown };
        const n = Number(raw?.maxFollowups);
        return new Response(JSON.stringify({ maxFollowups: [1, 2, 3].includes(n) ? n : 1 }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      } catch {
        return new Response(JSON.stringify({ maxFollowups: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    },
  });
}

// GET /local/health: a small answer that says the supervisor is up. It is the one route a request
// may reach without LOCAL_REQUEST_HEADER (guard.ts), so it says nothing about the device: no
// registration, no version, no path.
import { HEALTH_PATH } from './guard.ts';
import type { LocalRoute } from './routes.ts';

export const healthRoute: LocalRoute = {
  method: 'GET',
  path: HEALTH_PATH,
  name: 'health',
  body: { kind: 'none' },
  handle: async () => ({ status: 200, json: { status: 'ok' } }),
};

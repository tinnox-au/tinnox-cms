// GET /local/health: a small answer that says the supervisor is up, and when the page last said
// it was alive (alive.ts). It is the one route a request may reach without LOCAL_REQUEST_HEADER
// (guard.ts), so it says little about the device: the page's coarse state (a word of
// ALIVE_STATES), the time of its last report and, on a touch image, what the browser says of the
// page (AlivePageSchema), and no registration, no version, no path. A page
// of another origin still cannot read it: guard.ts refuses its requests and no answer carries a
// CORS header.
import type { HealthResponse } from '@tinnox/player-state/alive-route';
import type { AliveTracker } from './alive.ts';
import { HEALTH_PATH } from './guard.ts';
import type { LocalRoute } from './routes.ts';

/** The health route; with no tracker (a test server), the page has never reported. */
export function healthRoute(alive: AliveTracker | null = null): LocalRoute {
  return {
    method: 'GET',
    path: HEALTH_PATH,
    name: 'health',
    body: { kind: 'none' },
    handle: async () => {
      const page = alive?.page() ?? null;
      const json: HealthResponse = {
        status: 'ok',
        alive: alive?.last() ?? null,
        ...(page === null ? {} : { page }),
      };
      return { status: 200, json };
    },
  };
}

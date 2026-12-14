// The web window's interface: the four routes of WEB_ROUTES (@tinnox/player-state/web-routes)
// over the WebWindow (web-window.ts), under /local/web/.
//
// Like every route they sit behind every refusal of guard.ts (the Host, the Origin and
// Sec-Fetch-Site checks, the local header, no preflight), which server.ts runs before a route is
// looked up: a page in a frame, or in the web window itself, cannot call them. A route here is a
// body check and one call. Nothing of a body is answered or logged: `prepare`'s holds a web
// page's address, which is a secret (docs/portal-v2/stage-c-web-pages.md, section 2.3), and the
// server's request line names the route and the status only.
import { STATE_INVALID_REQUEST } from '@tinnox/player-state/state-routes';
import {
  WEB_REQUEST_MAX_BYTES,
  WEB_ROUTES,
  type WebRouteError,
  type WebRouteName,
} from '@tinnox/player-state/web-routes';
import type { z } from 'zod';
import type { LocalResponse, LocalRoute } from '../routes.ts';
import type { WebWindow } from './web-window.ts';

const INVALID: LocalResponse = { status: 400, json: { error: STATE_INVALID_REQUEST } };

/** The status each refusal is answered with (WEB_ROUTE_ERRORS says what each means). */
const REFUSAL_STATUS: Readonly<Record<WebRouteError, number>> = {
  address_refused: 400,
  window_unavailable: 409,
  stale_ticket: 409,
  not_ready: 409,
  emergency: 409,
};

const refusal = (error: WebRouteError): LocalResponse => ({
  status: REFUSAL_STATUS[error],
  json: { error },
});

/** The body of a route with one, parsed with the route's own schema; null when it does not fit. */
function parseBody<S extends z.ZodType>(schema: S, body: Buffer | null): z.infer<S> | null {
  let value: unknown;
  try {
    value = JSON.parse((body ?? Buffer.alloc(0)).toString('utf8'));
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const BODY = { kind: 'buffered', maxBytes: WEB_REQUEST_MAX_BYTES } as const;
const NO_BODY = { kind: 'none' } as const;

/** The routes of the web window's interface. */
export function webRoutes(window: WebWindow): LocalRoute[] {
  const routes: { readonly [K in WebRouteName]: LocalRoute } = {
    status: {
      method: WEB_ROUTES.status.method,
      path: WEB_ROUTES.status.path,
      name: 'web_status',
      body: NO_BODY,
      handle: async () => ({ status: 200, json: await window.status() }),
    },
    prepare: {
      method: WEB_ROUTES.prepare.method,
      path: WEB_ROUTES.prepare.path,
      name: 'web_prepare',
      body: BODY,
      handle: async (request) => {
        const body = parseBody(WEB_ROUTES.prepare.request, request.body);
        if (body === null) return INVALID;
        const result = await window.prepare(body);
        return result.ok ? { status: 200, json: { ticket: result.ticket } } : refusal(result.error);
      },
    },
    show: {
      method: WEB_ROUTES.show.method,
      path: WEB_ROUTES.show.path,
      name: 'web_show',
      // Sent again every WEB_SHOW_RENEW_MS for as long as a page shows: a renewal that goes well
      // writes no line (the window logs `web_shown` once, web-window.ts).
      routine: true,
      body: BODY,
      handle: async (request) => {
        const body = parseBody(WEB_ROUTES.show.request, request.body);
        if (body === null) return INVALID;
        const result = await window.show(body.ticket);
        return result.ok ? { status: 200, json: { state: result.state } } : refusal(result.error);
      },
    },
    hide: {
      method: WEB_ROUTES.hide.method,
      path: WEB_ROUTES.hide.path,
      name: 'web_hide',
      body: NO_BODY,
      handle: async () => {
        await window.hide();
        return { status: 200, json: {} };
      },
    },
  };
  return Object.values(routes);
}

// The web window's interface (CMS-18; docs/portal-v2/stage-c-web-pages.md, section 3.2): the
// device player asks the supervisor to prepare, show and hide one web page in a second browser
// under its own user (window mode), and reads which of the two web features the device's image
// has (section 3.5), whether it is a touch image (CMS-118), and whether it can play sound (CMS-242). Every route is behind every refusal of the supervisor's guard (the local
// header, the Host, Origin and Sec-Fetch-Site checks, no preflight), so a page in a frame cannot
// call them. The supervisor builds its routes from this table and the device player its client,
// as for the state interface. The handlers, the lease and the request file are the supervisor's
// (apps/player-supervisor/src/web/, build step 4); root's service, which reads that file and
// writes the state, is the image's (build step 5).
//
// The address crosses this interface in one request only, `prepare`. No answer and no error body
// carries it, and the supervisor's request log names routes, never bodies.
//
// Imported as '@tinnox/player-state/web-routes', not from the package's root: its schemas are
// built when the module loads, and the browser player, which calls no supervisor, must not carry
// them.
import { StoredWebAddressSchema, WebPageWidthSchema } from '@tinnox/contracts';
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';
import type { StateRouteDefinition } from './state-routes.ts';

/** Every route of the web window's interface is under this prefix. */
export const WEB_PATH_PREFIX = `${LOCAL_PATH_PREFIX}web/`;

/** The largest body a web route takes: an address of 2,048 characters and its JSON around it. */
export const WEB_REQUEST_MAX_BYTES = 4096;

/**
 * The image features of web pages (section 3.5), as `/opt/tinnox/image-features` names them. A
 * player release never lists either in its `imageFeatures` (a device on an older image would
 * refuse the whole release, DEC-47); the page asks the supervisor per item instead.
 */
export const WEB_IMAGE_FEATURES = ['web-window-1', 'web-frame-1'] as const;
export type WebImageFeature = (typeof WEB_IMAGE_FEATURES)[number];

/**
 * The image feature of a touch kiosk (CMS-118; docs/wayfinding-kiosk-design.md, section 13.2): the
 * image has the lockdown a page that takes touches needs. Like the two above it is never in a
 * release's `imageFeatures`. The page takes a visitor's touches on a device only when the status
 * says true; no answer means no touch.
 */
export const TOUCH_IMAGE_FEATURE = 'touch-1';

/**
 * The image feature of sound (CMS-242; docs/sound-on-screens-design.md, section 3): the image's
 * browser may play it. A page cannot see that an older image mutes its browser, so it goes by this
 * name alone. Like those above it is never in a release's `imageFeatures`. No image lists it yet.
 */
export const SOUND_IMAGE_FEATURE = 'sound-1';

/**
 * The web window's state, as root's service writes it from the unit's state (one word in a
 * root-owned file; nothing the web browser's user writes is read):
 * - `none`: no window, nothing asked;
 * - `preparing`: the launcher is checking the address and starting the browser, minimised;
 * - `ready`: the page loaded and the window is minimised, waiting for `show`;
 * - `showing`: the window is raised over the player's;
 * - `failed`: the address did not answer, the browser did not start, or the unit ended.
 */
export const WEB_WINDOW_STATES = ['none', 'preparing', 'ready', 'showing', 'failed'] as const;
export type WebWindowState = (typeof WEB_WINDOW_STATES)[number];

/** What `prepare` grants: the window is stopped if `show` does not come within this time. */
export const WEB_PREPARE_LEASE_MS = 25_000;
/** What `show` grants: the window is hidden and stopped if it is not renewed within this time. */
export const WEB_SHOW_LEASE_MS = 5_000;
/** How often the page renews a shown window's lease, by sending `show` again. */
export const WEB_SHOW_RENEW_MS = 2_000;
/** The earliest the page prepares a web item, before its turn (sections 3.1, 3.2 and 8). */
export const WEB_PRELOAD_MS = 10_000;
/** How long into its turn a web item may take to be `ready` before the fallback (section 8). */
export const WEB_READY_LIMIT_MS = 15_000;

/**
 * A preparation's number, given by `prepare` and named by `show`, so a late `show` for a page
 * the supervisor has already replaced or stopped is refused, never shown.
 */
const TicketSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/** The status of the web window, and what the page asks of the image. */
export const WebStatusResponseSchema = z
  .object({
    state: z.enum(WEB_WINDOW_STATES),
    /** The preparation the state is of; null with `none`. */
    ticket: TicketSchema.nullable(),
    /** Whether the device's image has each feature: the page chooses its mode by these. */
    features: z
      .object({
        'web-window-1': z.boolean(),
        'web-frame-1': z.boolean(),
        /** Absent from a supervisor older than the page: no touch, and the web features still count. */
        [TOUCH_IMAGE_FEATURE]: z.boolean().optional(),
        /** Absent as touch may be: no sound, and the other features still count. */
        [SOUND_IMAGE_FEATURE]: z.boolean().optional(),
      })
      .strict(),
  })
  .strict()
  .refine((status) => (status.state === 'none') === (status.ticket === null), {
    path: ['ticket'],
    message: 'a ticket is given exactly when there is a window',
  });
export type WebStatusResponse = z.infer<typeof WebStatusResponseSchema>;

/**
 * The next item's page: its canonical address (the manifest's `url`) and width. The supervisor
 * judges the address again with the shared validator under its own rules (`checkWebAddress`),
 * writes the parsed `href` to its request file, and answers 400 `address_refused` otherwise. A
 * `prepare` replaces any window there is.
 */
export const WebPrepareRequestSchema = z
  .object({ url: StoredWebAddressSchema, pageWidthPx: WebPageWidthSchema })
  .strict();
export type WebPrepareRequest = z.infer<typeof WebPrepareRequestSchema>;

export const WebPrepareResponseSchema = z.object({ ticket: TicketSchema }).strict();
export type WebPrepareResponse = z.infer<typeof WebPrepareResponseSchema>;

/** Show the prepared window, or renew the lease of the one showing. */
export const WebShowRequestSchema = z.object({ ticket: TicketSchema }).strict();
export type WebShowRequest = z.infer<typeof WebShowRequestSchema>;

/** The answer of `show`: the state after it (`showing`, or what stopped it). */
export const WebShowResponseSchema = z.object({ state: z.enum(WEB_WINDOW_STATES) }).strict();
export type WebShowResponse = z.infer<typeof WebShowResponseSchema>;

/**
 * The codes of the web routes' refusals, in StateRouteErrorSchema's `error`, besides the state
 * interface's `invalid_request`:
 * - `address_refused` (400): `prepare`'s address fails the supervisor's rules;
 * - `window_unavailable` (409): the image has no `web-window-1`;
 * - `stale_ticket` (409): `show` names a preparation that is not the current one;
 * - `not_ready` (409): `show` came before the window was `ready`;
 * - `emergency` (409): an emergency message is active (section 3.3), so nothing is prepared or
 *   shown.
 */
export const WEB_ROUTE_ERRORS = [
  'address_refused',
  'window_unavailable',
  'stale_ticket',
  'not_ready',
  'emergency',
] as const;
export type WebRouteError = (typeof WEB_ROUTE_ERRORS)[number];

const Done = z.object({}).strict();

const path = (rest: string): string => `${WEB_PATH_PREFIX}${rest}`;

/**
 * The four routes. `hide` takes no body and always succeeds: it hides and stops whatever window
 * there is, so the page, and the emergency rule, never need to know which.
 */
export const WEB_ROUTES = {
  status: { method: 'GET', path: path('status'), request: null, response: WebStatusResponseSchema },
  prepare: {
    method: 'POST',
    path: path('prepare'),
    request: WebPrepareRequestSchema,
    response: WebPrepareResponseSchema,
  },
  show: {
    method: 'POST',
    path: path('show'),
    request: WebShowRequestSchema,
    response: WebShowResponseSchema,
  },
  hide: { method: 'POST', path: path('hide'), request: null, response: Done },
} as const satisfies Record<string, StateRouteDefinition>;

export type WebRouteName = keyof typeof WEB_ROUTES;

/** The body a web route takes; null for a route with none. */
export type WebRequest<K extends WebRouteName> = (typeof WEB_ROUTES)[K]['request'] extends z.ZodType
  ? z.infer<(typeof WEB_ROUTES)[K]['request']>
  : null;

/** The body of a web route's 200 answer. */
export type WebResponse<K extends WebRouteName> = z.infer<(typeof WEB_ROUTES)[K]['response']>;

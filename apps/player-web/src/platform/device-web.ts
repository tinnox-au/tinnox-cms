// The device player's calls to the web window's interface of its supervisor (CMS-18;
// docs/portal-v2/stage-c-web-pages.md, section 3.2): `GET /local/web/status`, and `prepare`,
// `show` and `hide` (@tinnox/player-state/web-routes). Only the device build loads this file.
//
// The address of a web page crosses in one call, `prepare`'s body. Nothing here keeps it, logs
// it or puts it into an error: a failed call is a LocalFault that names the call, never its body.
import {
  SOUND_IMAGE_FEATURE,
  TOUCH_IMAGE_FEATURE,
  WEB_ROUTES,
  WebPrepareResponseSchema,
  WebShowResponseSchema,
  WebStatusResponseSchema,
  type WebPrepareRequest,
  type WebShowRequest,
} from '@tinnox/player-state/web-routes';
import type {
  PlatformWeb,
  WebFeatures,
  WebShowAnswer,
  WebWindowControl,
  WebWindowStatus,
} from '../core/web.ts';
import type { LocalTransport } from './local-transport.ts';

/** Deadline of one call: the supervisor answers from memory and one small file. */
export const WEB_CALL_TIMEOUT_MS = 5_000;
/** How long the features the supervisor named are believed before they are asked again. */
export const WEB_FEATURES_MAX_AGE_MS = 60_000;

const NO_FEATURES: WebFeatures = { window: false, frame: false, touch: null, sound: null };

/** The code of a refusal's body (`{ error }`), or null. */
function refusalOf(json: unknown): string | null {
  return typeof json === 'object' &&
    json !== null &&
    'error' in json &&
    typeof json.error === 'string'
    ? json.error
    : null;
}

/** The supervisor's web window for the page served on the transport's origin. */
export function createDeviceWeb(
  transport: LocalTransport,
  now: () => number = () => performance.now(),
): PlatformWeb {
  let known: { readonly features: WebFeatures; readonly at: number } | null = null;

  const readStatus = async (signal?: AbortSignal) => {
    const answer = await transport.json(
      'web status',
      WEB_ROUTES.status.method,
      WEB_ROUTES.status.path,
      null,
      { timeoutMs: WEB_CALL_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) },
    );
    const parsed = answer.status === 200 ? WebStatusResponseSchema.safeParse(answer.json) : null;
    if (parsed?.success !== true) return null;
    known = {
      features: {
        window: parsed.data.features['web-window-1'],
        frame: parsed.data.features['web-frame-1'],
        touch: parsed.data.features[TOUCH_IMAGE_FEATURE] === true,
        sound: parsed.data.features[SOUND_IMAGE_FEATURE] === true,
      },
      at: now(),
    };
    return parsed.data;
  };

  const window: WebWindowControl = {
    status: async (signal): Promise<WebWindowStatus> => {
      const status = await readStatus(signal);
      if (status === null) throw new Error('the web status could not be read');
      return { state: status.state, ticket: status.ticket };
    },
    prepare: async (url, pageWidthPx, signal) => {
      const body: WebPrepareRequest = { url, pageWidthPx };
      const answer = await transport.json(
        'web prepare',
        WEB_ROUTES.prepare.method,
        WEB_ROUTES.prepare.path,
        body,
        { timeoutMs: WEB_CALL_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) },
      );
      const parsed = answer.status === 200 ? WebPrepareResponseSchema.safeParse(answer.json) : null;
      return parsed?.success === true ? parsed.data.ticket : null;
    },
    show: async (ticket, signal): Promise<WebShowAnswer> => {
      const body: WebShowRequest = { ticket };
      const answer = await transport.json(
        'web show',
        WEB_ROUTES.show.method,
        WEB_ROUTES.show.path,
        body,
        { timeoutMs: WEB_CALL_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) },
      );
      if (answer.status === 200) {
        const parsed = WebShowResponseSchema.safeParse(answer.json);
        return parsed.success && parsed.data.state === 'showing' ? 'showing' : 'failed';
      }
      const refusal = refusalOf(answer.json);
      if (refusal === 'not_ready') return 'not_ready';
      if (refusal === 'stale_ticket') return 'stale';
      // `window_unavailable`, or an answer this player does not know: no window shows.
      if (answer.status === 409 || answer.status === 400) return 'failed';
      throw new Error('the web window could not be asked');
    },
    hide: async () => {
      try {
        await transport.json('web hide', WEB_ROUTES.hide.method, WEB_ROUTES.hide.path, null, {
          timeoutMs: WEB_CALL_TIMEOUT_MS,
        });
      } catch {
        // The lease ends a window nobody could tell to hide (section 3.2).
      }
    },
  };

  return {
    window,
    features: async (signal) => {
      if (known !== null && now() - known.at < WEB_FEATURES_MAX_AGE_MS) return known.features;
      try {
        await readStatus(signal);
      } catch {
        // Asked again at the next web item.
      }
      // An image's features do not change while it runs: the last answer stands when the
      // supervisor is away for a moment; before any answer the device has neither.
      return known?.features ?? NO_FEATURES;
    },
  };
}

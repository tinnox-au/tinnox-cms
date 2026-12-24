import {
  ApiErrorSchema,
  HEADERS,
  ROUTES,
  SessionResponseSchema,
  type ApiErrorCode,
  type ApiErrorDetail,
  type SessionResponse,
} from '@tinnox/contracts';
import type { z } from 'zod';
import type { ChangedFields } from '../lib/patchOf.ts';

/** Codes produced by the API, plus codes for failures the portal detects itself. */
export type ClientErrorCode =
  ApiErrorCode | 'network_error' | 'invalid_response' | 'aborted' | 'no_session';

export interface ApiRequestErrorInit {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly message: string;
  readonly details?: readonly ApiErrorDetail[];
  readonly requestId?: string | null;
  /** True when code and message come from the API's error envelope. */
  readonly fromApi: boolean;
  /** How long the server asked to wait before trying again (`Retry-After`), if it said. */
  readonly retryAfterMs?: number | null;
}

/** The one error type thrown by the API client and the upload helper. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly details: readonly ApiErrorDetail[];
  readonly requestId: string | null;
  readonly fromApi: boolean;
  /** From a `Retry-After` header (a 429 or 503 answer); null when there was none. */
  readonly retryAfterMs: number | null;

  constructor(init: ApiRequestErrorInit) {
    super(init.message);
    this.name = 'ApiRequestError';
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? [];
    this.requestId = init.requestId ?? null;
    this.fromApi = init.fromApi;
    this.retryAfterMs = init.retryAfterMs ?? null;
  }
}

/** The longest `Retry-After` taken at its word; a larger value is read as this. */
export const MAX_RETRY_AFTER_MS = 10 * 60 * 1000;

/**
 * Reads a `Retry-After` header: delay-seconds or an HTTP date (RFC 9110, 10.2.3). Null when
 * the header is missing or unreadable; a date in the past reads as 0.
 */
// It measures on the wall clock, unlike the player's gate: residual RES-66 in
// docs/security/controls.json.
export function parseRetryAfter(header: string | null, now: number = Date.now()): number | null {
  if (header === null) return null;
  const text = header.trim();
  if (/^\d{1,10}$/.test(text)) return Math.min(Number(text) * 1000, MAX_RETRY_AFTER_MS);
  if (!/[a-z]/i.test(text)) return null;
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  return Math.min(Math.max(0, at - now), MAX_RETRY_AFTER_MS);
}

export function isApiRequestError(value: unknown): value is ApiRequestError {
  return value instanceof ApiRequestError;
}

export function isAbort(value: unknown): boolean {
  return isApiRequestError(value) && value.code === 'aborted';
}

/**
 * The API refused the request because the member's role lacks its key ("Your role doesn't
 * allow this."). `csrf_failed` and `origin_not_allowed` are 403 too, but never this.
 */
export function isRoleRefusal(value: unknown): value is ApiRequestError {
  return (
    isApiRequestError(value) && value.status === 403 && value.code === 'forbidden' && value.fromApi
  );
}

/**
 * The API's 409 codes of a refusal by the organisation's licence (licence spec 6.5), and of an
 * emergency message the licence's limits refuse (docs/licence-parked-screens-design.md section
 * 3.12).
 */
const LICENCE_REFUSALS: ReadonlySet<ClientErrorCode> = new Set([
  'licence_required',
  'licence_limit_reached',
  'licence_restricted',
]);

/**
 * The API refused the request because of the organisation's licence: a 409 `licence_required`,
 * `licence_limit_reached` or `licence_restricted`, or a publish refused with 422
 * `publication_rejected` whose issues carry `licence_required` or `screen_parked`
 * (docs/licence-phase-1-build-spec.md sections 6.3 and 6.5; docs/licence-parked-screens-design.md
 * sections 3.3 and 3.12). Never a 403: the session's licence summary says why, so the portal
 * reads it again.
 */
export function isLicenceRefusal(value: unknown): value is ApiRequestError {
  return licenceRefusalOf(value) !== null;
}

/**
 * Why the licence refused the request (`isLicenceRefusal`): `licence_limit_reached` (the pairing
 * claim of an active organisation at its screen limit), `licence_restricted` (an emergency
 * message outside the licence's limits), `screen_parked` (a publish to a parked screen) or
 * `licence_required` (the organisation is in try-out or locked); null for any other answer.
 */
export function licenceRefusalOf(value: unknown): LicenceRefusal | null {
  if (!isApiRequestError(value) || !value.fromApi) return null;
  if (value.status === 409 && LICENCE_REFUSALS.has(value.code)) {
    return value.code === 'licence_limit_reached' || value.code === 'licence_restricted'
      ? value.code
      : 'licence_required';
  }
  if (value.status !== 422 || value.code !== 'publication_rejected') return null;
  if (value.details.some((detail) => detail.code === 'licence_required')) return 'licence_required';
  return value.details.some((detail) => detail.code === 'screen_parked') ? 'screen_parked' : null;
}

/**
 * A refusal that every other item and every retry would meet too: by the member's role, or by an
 * organisation that is read-only (`licence_required`). A run over many items stops at it, or
 * offers no second try.
 */
export function isRefusedForAll(value: unknown): value is ApiRequestError {
  return isRoleRefusal(value) || licenceRefusalOf(value) === 'licence_required';
}

/**
 * The code of a refusal by the licence: whether the organisation is not active, at its limit,
 * the screen is parked, or an emergency message is outside the licence's limits.
 */
export type LicenceRefusal =
  'licence_required' | 'licence_limit_reached' | 'licence_restricted' | 'screen_parked';

/**
 * True when the request may or may not have been carried out by the server:
 * no response, an unreadable response, a server fault or throttling.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  if (!isApiRequestError(error)) return true;
  if (error.code === 'network_error' || error.code === 'invalid_response') return true;
  if (error.code === 'aborted') return true;
  return error.status >= 500 || error.status === 429;
}

const MAX_ERROR_BODY_CHARS = 64 * 1024;

/** Turns a non-2xx response into an ApiRequestError, using the API's envelope when it is valid. */
export function errorFromResponse(
  status: number,
  bodyText: string,
  requestIdHeader: string | null,
  retryAfterHeader: string | null = null,
): ApiRequestError {
  const retryAfterMs = parseRetryAfter(retryAfterHeader);
  let parsed: unknown = null;
  if (bodyText.length > 0 && bodyText.length <= MAX_ERROR_BODY_CHARS) {
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      parsed = null;
    }
  }
  const envelope = ApiErrorSchema.safeParse(parsed);
  if (envelope.success) {
    const { code, message, details, requestId } = envelope.data.error;
    return new ApiRequestError({
      status,
      code,
      message,
      details: details ?? [],
      requestId: requestId ?? requestIdHeader,
      fromApi: true,
      retryAfterMs,
    });
  }
  return new ApiRequestError({
    status,
    code: status === 401 ? 'unauthenticated' : 'invalid_response',
    message:
      status === 401
        ? 'You are not signed in.'
        : `The server answered with HTTP ${status} and no readable error description.`,
    requestId: requestIdHeader,
    fromApi: false,
    retryAfterMs,
  });
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/**
 * The browser's fetch, the one place portal code reaches it for the API (SCR-01; lint,
 * eslint.config.js TRANSPORT_FILES): every request goes through the client this module makes, so
 * every retry decision and the member check on a token refresh stay in one place. Not exported
 * (SEC-2): a module that could import it would reach the network past all of that, and lint
 * looks only for the global. Uploads go through uploadMedia (upload.ts), the one XMLHttpRequest.
 */
const browserFetch: FetchLike = (input, init) => fetch(input, init);

export interface ApiClientDeps {
  /** The transport; the browser's fetch when left out. Tests pass their own. */
  readonly fetch?: FetchLike;
  /** Called when the API says the session is missing or has ended. */
  readonly onUnauthenticated: () => void;
  /** Called when the API refuses a request by role (403 `forbidden`); the session reloads. */
  readonly onForbidden?: () => void;
  /**
   * Called when the API refuses a request by the organisation's licence (`isLicenceRefusal`, or
   * a push whose screens it rejected for it), with the refusal's code; the session reloads, so
   * its licence summary, the banner and the controls it hides catch up.
   */
  readonly onLicenceRefused?: (code: LicenceRefusal) => void;
  /**
   * Called when a request made for one member met another member's session (someone signed in
   * as another person in this browser); the session reloads and the portal starts again.
   */
  readonly onSessionChanged?: () => void;
  /**
   * Called when an answer is one this build of the portal may not be able to read: a response it
   * cannot parse (`invalid_response`), or a 400 on one of the three whole-document PUTs, which a
   * tab opened before step 41c answers for want of `expectedUpdatedAt` (EAX-10). The shell then
   * looks at the page the server serves, so the notice to reload shows at the moment of failure.
   */
  readonly onUnreadableResponse?: () => void;
}

/** `/api/playlists/:id` and the other whole-document PUTs, as one pattern. */
const WHOLE_DOCUMENT_PUT = new RegExp(
  `^(?:${[ROUTES.playlistPattern, ROUTES.schedulePattern, ROUTES.layoutPattern]
    .map((pattern) => pattern.replace(':id', '[^/?]+'))
    .join('|')})$`,
);

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface RequestCommon {
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** Any request but a PATCH. */
interface OtherRequest extends RequestCommon {
  readonly method?: Exclude<HttpMethod, 'PATCH'>;
  /** Sent as JSON. */
  readonly body?: unknown;
}

/**
 * A PATCH sends only the fields that changed (EAX-07, D24): its body is a ChangedFields, which
 * only patchOf makes (lib/patchOf.ts), so an endpoint added later cannot send an object written
 * by hand either. Its method takes the ChangedFields of its route's patch type from the caller.
 */
interface PatchRequest extends RequestCommon {
  readonly method: 'PATCH';
  /** Sent as JSON. */
  readonly body: ChangedFields<Readonly<Record<PropertyKey, unknown>>>;
}

export type RequestOptions = OtherRequest | PatchRequest;

export interface ApiClient {
  /** Calls the API and validates the JSON answer with `schema`. */
  request<T>(options: RequestOptions, schema: z.ZodType<T>): Promise<T>;
  /** Calls the API and ignores any response body. */
  requestNoContent(options: RequestOptions): Promise<void>;
  /**
   * Calls the API and returns a successful body as a Blob, its bytes untouched: a file such as a
   * CSV export. An error answer is read as the API's error envelope, as for `request`.
   */
  requestBlob(options: RequestOptions): Promise<Blob>;
  /** `GET /api/session`; remembers the CSRF token in memory. */
  loadSession(signal?: AbortSignal): Promise<SessionResponse>;
  getCsrfToken(): string | null;
  /** Forgets the CSRF token (after sign-out). */
  clearSession(): void;
  /** For callers that talk to the API without `request` (uploads) and receive a 401. */
  notifyUnauthenticated(): void;
  /** For callers that talk to the API without `request` (uploads) and receive a 403 `forbidden`. */
  notifyForbidden(): void;
  /**
   * For a refusal by the licence that `request` does not see: an upload's (no `request`), and a
   * push answered 200 whose screens were rejected with `licence_required`.
   */
  notifyLicenceRefused(code: LicenceRefusal): void;
}

const STATE_CHANGING: ReadonlySet<HttpMethod> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** The CSRF token of the current session and the member and organisation it belongs to. */
interface Credential {
  readonly csrfToken: string;
  /** `<organization id>/<membership id>`. */
  readonly member: string;
}

function credentialOf(session: SessionResponse): Credential | null {
  if (!session.authenticated) return null;
  return {
    csrfToken: session.csrfToken,
    member: `${session.organization.id.toLowerCase()}/${session.user.membershipId.toLowerCase()}`,
  };
}

export function createApiClient(deps: ApiClientDeps): ApiClient {
  const transport = deps.fetch ?? browserFetch;
  // The CSRF token lives only in this closure: never in web storage, a cookie or the URL.
  let credential: Credential | null = null;

  function notifyUnauthenticated(): void {
    credential = null;
    deps.onUnauthenticated();
  }

  function notifyForbidden(): void {
    deps.onForbidden?.();
  }

  function notifyLicenceRefused(code: LicenceRefusal): void {
    deps.onLicenceRefused?.(code);
  }

  /** A 401 returns the person to sign-in; a refusal by role or by licence reloads the session. */
  function noticeRefusal(error: ApiRequestError, options: RequestOptions): void {
    const { path } = options;
    if (
      error.code === 'invalid_response' ||
      (error.status === 400 && options.method === 'PUT' && WHOLE_DOCUMENT_PUT.test(path))
    ) {
      deps.onUnreadableResponse?.();
    }
    if (error.status === 401) {
      if (path !== ROUTES.session) notifyUnauthenticated();
    } else if (isRoleRefusal(error)) {
      notifyForbidden();
    } else {
      const licence = licenceRefusalOf(error);
      if (licence !== null) notifyLicenceRefused(licence);
    }
  }

  /** Sends one request; a state-changing one carries the CSRF token of `sentWith`. */
  async function send(
    options: RequestOptions,
    sentWith: Credential | null,
    readAs: 'text' | 'blob' = 'text',
  ): Promise<{ status: number; text: string; blob: Blob | null }> {
    const method = options.method ?? 'GET';
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    // The one public write: the alert confirmation page has no session, so no CSRF token.
    if (STATE_CHANGING.has(method) && options.path !== ROUTES.alertRecipientConfirm) {
      if (sentWith === null) {
        throw new ApiRequestError({
          status: 0,
          code: 'no_session',
          message: 'There is no active session. Sign in again.',
          fromApi: false,
        });
      }
      headers[HEADERS.csrf] = sentWith.csrfToken;
    }
    const init: RequestInit = {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      // The JSON API never redirects; refusing redirects keeps credentials on this origin.
      redirect: 'error',
    };
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    if (options.signal !== undefined) init.signal = options.signal;

    let response: Response;
    let text = '';
    let blob: Blob | null = null;
    try {
      response = await transport(options.path, init);
      if (response.ok && readAs === 'blob') blob = await response.blob();
      else text = await response.text();
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted === true) {
        throw new ApiRequestError({
          status: 0,
          code: 'aborted',
          message: 'The request was cancelled.',
          fromApi: false,
        });
      }
      throw new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached. Check the connection and try again.',
        fromApi: false,
      });
    }
    if (response.ok) return { status: response.status, text, blob };
    throw errorFromResponse(
      response.status,
      text,
      response.headers.get(HEADERS.requestId),
      response.headers.get('retry-after'),
    );
  }

  async function sendWithRecovery(
    options: RequestOptions,
    readAs: 'text' | 'blob' = 'text',
  ): Promise<{ status: number; text: string; blob: Blob | null }> {
    // The member the request is made for: the one whose token it carries.
    const sentWith = credential;
    try {
      return await send(options, sentWith, readAs);
    } catch (error) {
      if (!isApiRequestError(error)) throw error;
      // A rejected CSRF token means the request was not carried out. The token may simply be
      // out of date (session renewed in another tab), so fetch it again and retry exactly once.
      if (error.code === 'csrf_failed' && error.fromApi && options.path !== ROUTES.session) {
        const session = await loadSession(options.signal);
        if (!session.authenticated) {
          notifyUnauthenticated();
          throw error;
        }
        const now = credentialOf(session);
        if (sentWith === null || now?.member !== sentWith.member) {
          // Someone signed in as another person, or in another organisation, in this browser.
          // The request was meant for the member it was made for, so it is never sent again
          // as the new one; no write goes out until the portal has started again.
          credential = null;
          deps.onSessionChanged?.();
          throw error;
        }
        try {
          return await send(options, now, readAs);
        } catch (retryError) {
          if (isApiRequestError(retryError)) noticeRefusal(retryError, options);
          throw retryError;
        }
      }
      noticeRefusal(error, options);
      throw error;
    }
  }

  /** Reads a 2xx body; one this build cannot read also asks the shell to look for a new build. */
  function parseBody<T>(text: string, schema: z.ZodType<T>, status: number): T {
    try {
      return parseBodyOf(text, schema, status);
    } catch (error) {
      if (isApiRequestError(error)) deps.onUnreadableResponse?.();
      throw error;
    }
  }

  function parseBodyOf<T>(text: string, schema: z.ZodType<T>, status: number): T {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiRequestError({
        status,
        code: 'invalid_response',
        message: 'The server sent a response that is not valid JSON.',
        fromApi: false,
      });
    }
    const result = schema.safeParse(json);
    if (!result.success) {
      throw new ApiRequestError({
        status,
        code: 'invalid_response',
        message:
          'The server sent a response this version of the portal does not understand. Nothing was assumed from it.',
        details: result.error.issues.slice(0, 5).map((issue) => ({
          path: issue.path.map(String).join('.').slice(0, 200),
          message: issue.message.slice(0, 500),
        })),
        fromApi: false,
      });
    }
    return result.data;
  }

  async function request<T>(options: RequestOptions, schema: z.ZodType<T>): Promise<T> {
    const { status, text } = await sendWithRecovery(options);
    return parseBody(text, schema, status);
  }

  async function requestNoContent(options: RequestOptions): Promise<void> {
    await sendWithRecovery(options);
  }

  async function requestBlob(options: RequestOptions): Promise<Blob> {
    const { blob } = await sendWithRecovery(options, 'blob');
    return blob ?? new Blob([]);
  }

  async function loadSession(signal?: AbortSignal): Promise<SessionResponse> {
    let session: SessionResponse;
    try {
      const options: RequestOptions =
        signal === undefined ? { path: ROUTES.session } : { path: ROUTES.session, signal };
      const { status, text } = await send(options, null);
      session = parseBody(text, SessionResponseSchema, status);
    } catch (error) {
      // Some deployments answer 401 instead of `{ authenticated: false }`; both mean signed out.
      if (isApiRequestError(error) && error.status === 401) {
        credential = null;
        return { authenticated: false };
      }
      throw error;
    }
    credential = credentialOf(session);
    return session;
  }

  return {
    request,
    requestNoContent,
    requestBlob,
    loadSession,
    getCsrfToken: () => credential?.csrfToken ?? null,
    clearSession: () => {
      credential = null;
    },
    notifyUnauthenticated,
    notifyForbidden,
    notifyLicenceRefused,
  };
}

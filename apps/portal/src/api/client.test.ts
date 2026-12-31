import { DEFAULT_LIMITS, DisplayListResponseSchema, HEADERS, ROUTES } from '@tinnox/contracts';
import { permissionsOf } from '@tinnox/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiRequestError,
  createApiClient,
  errorFromResponse,
  isOutcomeUnknown,
  isRoleRefusal,
  licenceRefusalOf,
  parseRetryAfter,
  type FetchLike,
} from './client.ts';
import { createEndpoints } from './endpoints.ts';
import { settleUpload, uploadMedia, type UploadOutcome } from './upload.ts';

const ORG = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';

const OTHER_ORG = '33333333-3333-4333-8333-333333333333';
const OTHER_MEMBER = '44444444-4444-4444-8444-444444444444';

/** The shape of `sessionFor('owner')` (session/session.test-support.tsx), as the API sends it. */
function sessionBody(csrfToken: string, as: { member?: string; org?: string } = {}) {
  return {
    authenticated: true,
    user: {
      membershipId: as.member ?? MEMBER,
      displayName: 'Test person',
      role: 'owner',
      permissions: permissionsOf('owner'),
    },
    organization: { id: as.org ?? ORG, name: 'Test Organisation' },
    csrfToken,
    expiresAt: '2026-11-14T10:00:00.000Z',
    limits: DEFAULT_LIMITS,
    features: {
      webPages: false,
      wayfinding: false,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    licence: {
      state: 'active',
      screens: { limit: 10, inUse: 0, drop: null },
      activeUntil: '2027-06-30T14:00:00.000Z',
      lockedSince: null,
      paidUntil: null,
      payInvoice: null,
      holdFrom: null,
      held: false,
      trial: false,
      licences: [
        {
          number: 'TNX-7K3M-9QWZ',
          kind: 'licence',
          plan: 'essential',
          screens: 10,
          startsAt: '2026-06-30T14:00:00.000Z',
          endsAt: '2027-06-30T14:00:00.000Z',
          status: 'current',
        },
      ],
    },
  };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function apiErrorBody(code: string, message: string) {
  return { error: { code, message } };
}

interface Call {
  readonly path: string;
  readonly init: RequestInit;
}

function harness(responder: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const onUnauthenticated = vi.fn();
  const onForbidden = vi.fn();
  const onLicenceRefused = vi.fn();
  const onSessionChanged = vi.fn();
  const onUnreadableResponse = vi.fn();
  const fetch: FetchLike = async (path, init) => {
    const call = { path, init };
    calls.push(call);
    return responder(call, calls.length - 1);
  };
  const client = createApiClient({
    fetch,
    onUnauthenticated,
    onForbidden,
    onLicenceRefused,
    onSessionChanged,
    onUnreadableResponse,
  });
  return {
    client,
    calls,
    onUnauthenticated,
    onForbidden,
    onLicenceRefused,
    onSessionChanged,
    onUnreadableResponse,
  };
}

function header(call: Call | undefined, name: string): string | undefined {
  return (call?.init.headers as Record<string, string> | undefined)?.[name];
}

async function rejection(promise: Promise<unknown>): Promise<ApiRequestError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiRequestError) return error;
    throw error;
  }
  throw new Error('expected the promise to reject');
}

const TOKEN_A = 'csrf-token-aaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'csrf-token-bbbbbbbbbbbbbbbbbbbb';

describe('api client: session and CSRF', () => {
  it('keeps the CSRF token from GET /api/session and sends it only on state-changing calls', async () => {
    const { client, calls } = harness((call) => {
      if (call.path === ROUTES.session) return json(200, sessionBody(TOKEN_A));
      if (call.init.method === 'GET') return json(200, { items: [] });
      return new Response(null, { status: 204 });
    });
    const session = await client.loadSession();
    expect(session.authenticated).toBe(true);
    expect(client.getCsrfToken()).toBe(TOKEN_A);

    await client.request({ path: ROUTES.displays }, DisplayListResponseSchema);
    expect(header(calls[1], HEADERS.csrf)).toBeUndefined();

    await client.requestNoContent({ method: 'DELETE', path: ROUTES.mediaItem(ORG) });
    expect(header(calls[2], HEADERS.csrf)).toBe(TOKEN_A);
  });

  it('always uses same-origin credentials, no caching and no redirects', async () => {
    const { client, calls } = harness(() => json(200, { items: [] }));
    await client.request({ path: ROUTES.displays }, DisplayListResponseSchema);
    expect(calls[0]?.init.credentials).toBe('same-origin');
    expect(calls[0]?.init.cache).toBe('no-store');
    expect(calls[0]?.init.redirect).toBe('error');
  });

  it('refuses a state-changing call when there is no session token, without sending it', async () => {
    const { client, calls } = harness(() => json(200, {}));
    const error = await rejection(
      client.requestNoContent({ method: 'POST', path: ROUTES.authLogout }),
    );
    expect(error.code).toBe('no_session');
    expect(calls).toHaveLength(0);
  });

  it.each([
    { what: 'alert', path: ROUTES.alertRecipientConfirm },
    { what: 'licence contact', path: ROUTES.licenceContactConfirm },
  ])(
    'sends the $what confirmation without a session and without a CSRF token',
    async ({ path }) => {
      const { client, calls } = harness(() => new Response(null, { status: 204 }));
      await client.requestNoContent({ method: 'POST', path, body: { token: 'a' } });
      expect(calls).toHaveLength(1);
      expect(header(calls[0], HEADERS.csrf)).toBeUndefined();
    },
  );

  it('treats an unauthenticated session answer as signed out and holds no token', async () => {
    const { client, onUnauthenticated } = harness(() => json(200, { authenticated: false }));
    expect(await client.loadSession()).toEqual({ authenticated: false });
    expect(client.getCsrfToken()).toBeNull();
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });

  it('treats 401 from GET /api/session as signed out rather than an error', async () => {
    const { client, onUnauthenticated } = harness(() =>
      json(401, apiErrorBody('unauthenticated', 'Sign in required')),
    );
    expect(await client.loadSession()).toEqual({ authenticated: false });
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });

  it('on 401 notifies once, forgets the token and reports the API error', async () => {
    const { client, onUnauthenticated } = harness((call) =>
      call.path === ROUTES.session
        ? json(200, sessionBody(TOKEN_A))
        : json(401, apiErrorBody('unauthenticated', 'Session expired')),
    );
    await client.loadSession();
    const error = await rejection(
      client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
    );
    expect(error.status).toBe(401);
    expect(error.code).toBe('unauthenticated');
    expect(error.message).toBe('Session expired');
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    expect(client.getCsrfToken()).toBeNull();
  });

  it('after csrf_failed fetches a fresh token and retries exactly once with it', async () => {
    let sessions = 0;
    const { client, calls } = harness((call) => {
      if (call.path === ROUTES.session) {
        sessions += 1;
        return json(200, sessionBody(sessions === 1 ? TOKEN_A : TOKEN_B));
      }
      return header(call, HEADERS.csrf) === TOKEN_B
        ? new Response(null, { status: 204 })
        : json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch'));
    });
    await client.loadSession();
    await client.requestNoContent({
      method: 'POST',
      path: ROUTES.playlistPublish(ORG),
      body: { displayId: ORG },
      headers: { [HEADERS.idempotencyKey]: 'key-0123456789abcdef' },
    });
    const posts = calls.filter((call) => call.init.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(header(posts[1], HEADERS.csrf)).toBe(TOKEN_B);
    // The retry is the same intent, so it must carry the same idempotency key.
    expect(header(posts[1], HEADERS.idempotencyKey)).toBe('key-0123456789abcdef');
  });

  it('[B9.2] never resends after csrf_failed when the session now belongs to another member', async () => {
    for (const other of [{ member: OTHER_MEMBER }, { member: OTHER_MEMBER, org: OTHER_ORG }]) {
      let sessions = 0;
      const { client, calls, onSessionChanged, onUnauthenticated } = harness((call) => {
        if (call.path === ROUTES.session) {
          sessions += 1;
          return json(200, sessions === 1 ? sessionBody(TOKEN_A) : sessionBody(TOKEN_B, other));
        }
        // The browser's cookie is the other member's now, so only their token would pass.
        return header(call, HEADERS.csrf) === TOKEN_B
          ? json(201, { id: ORG })
          : json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch'));
      });
      await client.loadSession();
      const error = await rejection(
        client.requestNoContent({ method: 'POST', path: ROUTES.invites, body: { name: 'x' } }),
      );
      expect(error.code).toBe('csrf_failed');
      expect(calls.filter((call) => call.init.method === 'POST')).toHaveLength(1);
      expect(onSessionChanged).toHaveBeenCalledTimes(1);
      expect(onUnauthenticated).not.toHaveBeenCalled();
      // No write goes out as the other member until the portal has started again.
      expect(client.getCsrfToken()).toBeNull();
    }
  });

  it('judges by the member the request was made for, even when the session reloaded meanwhile', async () => {
    let sessions = 0;
    let answerPost: (response: Response) => void = () => undefined;
    const { client, calls, onSessionChanged } = harness((call) => {
      if (call.path === ROUTES.session) {
        sessions += 1;
        return json(
          200,
          sessions === 1 ? sessionBody(TOKEN_A) : sessionBody(TOKEN_B, { member: OTHER_MEMBER }),
        );
      }
      return new Promise<Response>((resolve) => {
        answerPost = resolve;
      });
    });
    await client.loadSession();
    const pending = rejection(
      client.requestNoContent({ method: 'POST', path: ROUTES.invites, body: { name: 'x' } }),
    );
    // A focus refresh stores the other member's token while the POST, sent with the first
    // member's token, is still on its way.
    await client.loadSession();
    expect(client.getCsrfToken()).toBe(TOKEN_B);
    answerPost(json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch')));
    expect((await pending).code).toBe('csrf_failed');
    expect(calls.filter((call) => call.init.method === 'POST')).toHaveLength(1);
    expect(onSessionChanged).toHaveBeenCalledTimes(1);
  });

  it('does not loop when the CSRF token keeps being rejected', async () => {
    const { client, calls } = harness((call) =>
      call.path === ROUTES.session
        ? json(200, sessionBody(TOKEN_A))
        : json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch')),
    );
    await client.loadSession();
    const error = await rejection(
      client.requestNoContent({ method: 'POST', path: ROUTES.authLogout }),
    );
    expect(error.code).toBe('csrf_failed');
    expect(calls.filter((call) => call.init.method === 'POST')).toHaveLength(2);
  });

  it('returns to sign-in when the session is gone at the time of a CSRF failure', async () => {
    let sessions = 0;
    const { client, onUnauthenticated } = harness((call) => {
      if (call.path === ROUTES.session) {
        sessions += 1;
        return sessions === 1
          ? json(200, sessionBody(TOKEN_A))
          : json(200, { authenticated: false });
      }
      return json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch'));
    });
    await client.loadSession();
    await rejection(client.requestNoContent({ method: 'POST', path: ROUTES.authLogout }));
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    expect(client.getCsrfToken()).toBeNull();
  });
});

describe('api client: refusals by role', () => {
  const ROLE_MESSAGE = "Your role doesn't allow this.";

  it('calls onForbidden once for a 403 forbidden from the API, then rethrows', async () => {
    const { client, onForbidden, onUnauthenticated } = harness((call) =>
      call.path === ROUTES.session
        ? json(200, sessionBody(TOKEN_A))
        : json(403, apiErrorBody('forbidden', ROLE_MESSAGE)),
    );
    await client.loadSession();
    const error = await rejection(
      client.requestNoContent({ method: 'POST', path: ROUTES.playlists, body: { name: 'x' } }),
    );
    expect(error.code).toBe('forbidden');
    expect(error.message).toBe(ROLE_MESSAGE);
    expect(isRoleRefusal(error)).toBe(true);
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onUnauthenticated).not.toHaveBeenCalled();
    // The session stays: the token is kept for the next request.
    expect(client.getCsrfToken()).toBe(TOKEN_A);
  });

  it('does not call it for csrf_failed, origin_not_allowed or a 403 without an API envelope', async () => {
    for (const answer of [
      () => json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch')),
      () => json(403, apiErrorBody('origin_not_allowed', 'Origin not allowed')),
      () => new Response('<html>Forbidden</html>', { status: 403 }),
    ]) {
      const { client, onForbidden } = harness((call) =>
        call.path === ROUTES.session ? json(200, sessionBody(TOKEN_A)) : answer(),
      );
      await client.loadSession();
      const error = await rejection(
        client.requestNoContent({ method: 'POST', path: ROUTES.authLogout }),
      );
      expect(error.status).toBe(403);
      expect(isRoleRefusal(error)).toBe(false);
      expect(onForbidden).not.toHaveBeenCalled();
    }
  });

  it('handles the answer to the retry after csrf_failed like any other answer', async () => {
    let sessions = 0;
    let posts = 0;
    const { client, onForbidden } = harness((call) => {
      if (call.path === ROUTES.session) {
        sessions += 1;
        return json(200, sessionBody(sessions === 1 ? TOKEN_A : TOKEN_B));
      }
      posts += 1;
      return posts === 1
        ? json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch'))
        : json(403, apiErrorBody('forbidden', ROLE_MESSAGE));
    });
    await client.loadSession();
    const error = await rejection(
      client.requestNoContent({ method: 'POST', path: ROUTES.playlists, body: { name: 'x' } }),
    );
    expect(error.code).toBe('forbidden');
    expect(onForbidden).toHaveBeenCalledTimes(1);
  });

  it('returns to sign-in when the retry after csrf_failed answers 401', async () => {
    let sessions = 0;
    let posts = 0;
    const { client, onUnauthenticated } = harness((call) => {
      if (call.path === ROUTES.session) {
        sessions += 1;
        return json(200, sessionBody(sessions === 1 ? TOKEN_A : TOKEN_B));
      }
      posts += 1;
      return posts === 1
        ? json(403, apiErrorBody('csrf_failed', 'CSRF token mismatch'))
        : json(401, apiErrorBody('unauthenticated', 'Session expired'));
    });
    await client.loadSession();
    await rejection(client.requestNoContent({ method: 'POST', path: ROUTES.authLogout }));
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    expect(client.getCsrfToken()).toBeNull();
  });

  it('lets uploads report a refusal through notifyForbidden', () => {
    const { client, onForbidden } = harness(() => json(200, {}));
    client.notifyForbidden();
    expect(onForbidden).toHaveBeenCalledTimes(1);
  });
});

describe('api client: refusals by the licence (licence spec 6.5 and 7)', () => {
  const TRYOUT =
    'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.';
  const LIMIT = 'All 120 screen licences are in use. Ask TINNOX for more, or disconnect a screen.';
  const DISPLAY = '55555555-5555-4555-8555-555555555555';

  /** A signed-in client whose every other request is answered `answer`. */
  async function signedIn(answer: () => Response) {
    const parts = harness((call) =>
      call.path === ROUTES.session ? json(200, sessionBody(TOKEN_A)) : answer(),
    );
    await parts.client.loadSession();
    return parts;
  }

  it.each([
    ['licence_required', TRYOUT],
    ['licence_limit_reached', LIMIT],
    // An emergency message outside the licence's limits (parked screens, section 3.12).
    [
      'licence_restricted',
      'This organisation is read-only, so only an Emergency message of up to 60 minutes may be sent, at most 3 in 24 hours.',
    ],
  ])('reloads the session once for a 409 %s, then rethrows', async (code, message) => {
    const { client, onLicenceRefused, onForbidden, onUnauthenticated } = await signedIn(() =>
      json(409, apiErrorBody(code, message)),
    );
    const error = await rejection(
      client.requestNoContent({ method: 'POST', path: ROUTES.playlists, body: { name: 'x' } }),
    );
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
    expect(licenceRefusalOf(error)).toBe(code);
    expect(isRoleRefusal(error)).toBe(false);
    expect(onLicenceRefused).toHaveBeenCalledTimes(1);
    expect(onLicenceRefused).toHaveBeenCalledWith(code);
    expect(onForbidden).not.toHaveBeenCalled();
    expect(onUnauthenticated).not.toHaveBeenCalled();
    expect(client.getCsrfToken()).toBe(TOKEN_A);
  });

  it('reloads it for a publish rejected for the licence, and not for one rejected for its content', async () => {
    const rejected = (code: string) =>
      json(422, {
        error: {
          code: 'publication_rejected',
          message: 'The playlist cannot be published.',
          details: [{ path: 'playlist', message: TRYOUT, code }],
        },
      });
    const licence = await signedIn(() => rejected('licence_required'));
    const error = await rejection(
      licence.client.requestNoContent({ method: 'POST', path: ROUTES.push, body: {} }),
    );
    expect(licenceRefusalOf(error)).toBe('licence_required');
    expect(licence.onLicenceRefused).toHaveBeenCalledTimes(1);
    expect(licence.onLicenceRefused).toHaveBeenCalledWith('licence_required');

    // A publish to a parked screen (parked screens, section 3.3) reloads it too, by its own code.
    const parked = await signedIn(() => rejected('screen_parked'));
    const parkedError = await rejection(
      parked.client.requestNoContent({ method: 'POST', path: ROUTES.push, body: {} }),
    );
    expect(licenceRefusalOf(parkedError)).toBe('screen_parked');
    expect(parked.onLicenceRefused).toHaveBeenCalledWith('screen_parked');

    const content = await signedIn(() => rejected('playlist_empty'));
    const other = await rejection(
      content.client.requestNoContent({ method: 'POST', path: ROUTES.push, body: {} }),
    );
    expect(licenceRefusalOf(other)).toBeNull();
    expect(content.onLicenceRefused).not.toHaveBeenCalled();
  });

  it('does not take any other 409, or a 409 without the API envelope, for one', async () => {
    for (const answer of [
      () => json(409, apiErrorBody('playlist_in_use', 'A screen has the playlist assigned.')),
      () => json(409, apiErrorBody('stale', 'Someone saved the playlist.')),
      () => new Response('licence_required', { status: 409 }),
    ]) {
      const { client, onLicenceRefused } = await signedIn(answer);
      const error = await rejection(client.requestNoContent({ method: 'DELETE', path: '/api/x' }));
      expect(licenceRefusalOf(error)).toBeNull();
      expect(onLicenceRefused).not.toHaveBeenCalled();
    }
  });

  const PUSHED = [0, 1].map((index) => `${DISPLAY.slice(0, -1)}${String(index)}`);
  const CONTENTS = PUSHED.map((displayId) => ({
    displayId,
    kind: 'playlist' as const,
    id: DISPLAY,
  }));

  /** A push of `PUSHED` answered 200 with each screen's result. */
  const pushAnswer = (...issues: (string | null)[]) =>
    json(200, {
      results: issues.map((code, index) => ({
        displayId: PUSHED[index],
        outcome: code === null ? 'published' : 'rejected',
        publicationId: code === null ? '66666666-6666-4666-8666-666666666666' : null,
        issues: code === null ? [] : [{ path: 'playlist', message: 'Not this time.', code }],
      })),
    });

  it('reloads it once for a push whose screens were rejected for the licence (a 200)', async () => {
    const { client, onLicenceRefused } = await signedIn(() =>
      pushAnswer('licence_required', 'licence_required'),
    );
    const answer = await createEndpoints(client).push(PUSHED, 'push-attempt-0001', CONTENTS);
    expect(answer.results.map((result) => result.outcome)).toEqual(['rejected', 'rejected']);
    expect(onLicenceRefused).toHaveBeenCalledTimes(1);
    expect(onLicenceRefused).toHaveBeenCalledWith('licence_required');
  });

  it('reloads it once for a push to a parked screen, by its code, and for licence_required first', async () => {
    const parked = await signedIn(() => pushAnswer('screen_parked', null));
    await createEndpoints(parked.client).push(PUSHED, 'push-attempt-0003', CONTENTS);
    expect(parked.onLicenceRefused).toHaveBeenCalledTimes(1);
    expect(parked.onLicenceRefused).toHaveBeenCalledWith('screen_parked');
    const both = await signedIn(() => pushAnswer('screen_parked', 'licence_required'));
    await createEndpoints(both.client).push(PUSHED, 'push-attempt-0004', CONTENTS);
    expect(both.onLicenceRefused).toHaveBeenCalledWith('licence_required');
  });

  it('does not reload it for a push whose screens were rejected for their content, or pushed', async () => {
    const { client, onLicenceRefused } = await signedIn(() => pushAnswer('playlist_empty', null));
    await createEndpoints(client).push(PUSHED, 'push-attempt-0002', CONTENTS);
    expect(onLicenceRefused).not.toHaveBeenCalled();
  });

  describe('an upload (uploadMedia, which talks to the API without `request`)', () => {
    /** The answer the next upload gets. */
    let answer = { status: 200, body: '' };

    /** XMLHttpRequest as uploadMedia uses it: the body is sent, then `answer` arrives. */
    class FakeXhr {
      status = 0;
      responseText = '';
      responseType = '';
      readonly upload: { onprogress: unknown; onload: (() => void) | null } = {
        onprogress: null,
        onload: null,
      };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open(): void {}
      setRequestHeader(): void {}
      getResponseHeader(): string | null {
        return null;
      }
      send(): void {
        queueMicrotask(() => {
          this.upload.onload?.();
          this.status = answer.status;
          this.responseText = answer.body;
          this.onload?.();
        });
      }
      abort(): void {}
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    async function upload(status: number, body: unknown) {
      answer = { status, body: JSON.stringify(body) };
      vi.stubGlobal('XMLHttpRequest', FakeXhr);
      const parts = await signedIn(() => json(200, {}));
      const file = new File(['x'], 'menu.png', { type: 'image/png' });
      const outcome = await uploadMedia(parts.client, file, () => undefined).done;
      return { ...parts, outcome };
    }

    it('reloads the session once for an upload refused with 409 licence_required', async () => {
      const { outcome, onLicenceRefused, onForbidden, onUnauthenticated } = await upload(
        409,
        apiErrorBody('licence_required', TRYOUT),
      );
      expect(outcome).toMatchObject({ kind: 'refused', error: { code: 'licence_required' } });
      expect(onLicenceRefused).toHaveBeenCalledTimes(1);
      expect(onLicenceRefused).toHaveBeenCalledWith('licence_required');
      expect(onForbidden).not.toHaveBeenCalled();
      expect(onUnauthenticated).not.toHaveBeenCalled();
    });

    it('reloads it for a refusal by role through the role path, not the licence one', async () => {
      const { onLicenceRefused, onForbidden } = await upload(
        403,
        apiErrorBody('forbidden', "Your role doesn't allow this."),
      );
      expect(onForbidden).toHaveBeenCalledTimes(1);
      expect(onLicenceRefused).not.toHaveBeenCalled();
    });

    it('does not reload it for any other refusal of an upload', async () => {
      const { outcome, onLicenceRefused, onForbidden } = await upload(
        409,
        apiErrorBody('storage_quota_exceeded', 'The storage limit is reached.'),
      );
      expect(outcome.kind).toBe('refused');
      expect(onLicenceRefused).not.toHaveBeenCalled();
      expect(onForbidden).not.toHaveBeenCalled();
    });
  });
});

describe('api client: answers a release can explain (EAX-10)', () => {
  const VALIDATION = apiErrorBody('validation_failed', 'expectedUpdatedAt is required');

  it('tells the shell about a 2xx body this build cannot read', async () => {
    const { client, onUnreadableResponse } = harness(() => json(200, { unexpected: true }));
    const error = await rejection(
      client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
    );
    expect(error.code).toBe('invalid_response');
    expect(onUnreadableResponse).toHaveBeenCalledTimes(1);
  });

  it('tells the shell about an error answer with no readable envelope', async () => {
    const { client, onUnreadableResponse } = harness(
      () => new Response('<html>Bad gateway</html>', { status: 502 }),
    );
    await rejection(client.request({ path: ROUTES.displays }, DisplayListResponseSchema));
    expect(onUnreadableResponse).toHaveBeenCalledTimes(1);
  });

  it('tells the shell about the 400 of a whole-document PUT (a tab older than step 41c)', async () => {
    for (const path of [ROUTES.playlist('p1'), ROUTES.schedule('s1'), ROUTES.layout('l1')]) {
      const { client, onUnreadableResponse } = harness((call) =>
        call.path === ROUTES.session ? json(200, sessionBody(TOKEN_A)) : json(400, VALIDATION),
      );
      await client.loadSession();
      const error = await rejection(client.requestNoContent({ method: 'PUT', path, body: {} }));
      expect(error.status).toBe(400);
      expect(onUnreadableResponse).toHaveBeenCalledTimes(1);
    }
  });

  it('stays quiet for a 400 elsewhere, a 409 stale and an ordinary refusal', async () => {
    const answers: readonly [string, string, Response][] = [
      ['PUT', ROUTES.display('d1'), json(400, VALIDATION)],
      ['POST', ROUTES.playlists, json(400, VALIDATION)],
      ['PUT', ROUTES.playlist('p1'), json(409, apiErrorBody('stale', 'Saved by someone else'))],
      ['PUT', ROUTES.playlist('p1'), json(404, apiErrorBody('not_found', 'No such playlist'))],
    ];
    for (const [method, path, answer] of answers) {
      const { client, onUnreadableResponse } = harness((call) =>
        call.path === ROUTES.session ? json(200, sessionBody(TOKEN_A)) : answer.clone(),
      );
      await client.loadSession();
      await rejection(
        client.requestNoContent({ method: method as 'PUT' | 'POST', path, body: {} }),
      );
      expect(onUnreadableResponse).not.toHaveBeenCalled();
    }
  });
});

describe('api client: responses and errors', () => {
  it('surfaces the API error code, message, details and request id', async () => {
    const { client } = harness(() =>
      json(
        422,
        {
          error: {
            code: 'publication_rejected',
            message: 'The playlist cannot be published to this display.',
            details: [
              { path: 'items[1]', message: 'Media is still processing', code: 'media_not_ready' },
            ],
            requestId: 'req-42',
          },
        },
        { [HEADERS.requestId]: 'req-header' },
      ),
    );
    const error = await rejection(
      client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
    );
    expect(error.fromApi).toBe(true);
    expect(error.code).toBe('publication_rejected');
    expect(error.message).toBe('The playlist cannot be published to this display.');
    expect(error.details).toEqual([
      { path: 'items[1]', message: 'Media is still processing', code: 'media_not_ready' },
    ]);
    expect(error.requestId).toBe('req-42');
  });

  it('does not invent an API code when the error body is not the envelope', () => {
    const error = errorFromResponse(502, '<html>Bad gateway</html>', 'req-7');
    expect(error.code).toBe('invalid_response');
    expect(error.fromApi).toBe(false);
    expect(error.requestId).toBe('req-7');
    expect(error.message).toContain('502');
  });

  it('keeps the wait a throttled answer asks for', async () => {
    const { client } = harness(() =>
      json(429, apiErrorBody('rate_limited', 'Too many requests. Try again in 7 seconds.'), {
        'retry-after': '7',
      }),
    );
    const error = await rejection(
      client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
    );
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterMs).toBe(7_000);
    expect(errorFromResponse(500, '', null).retryAfterMs).toBeNull();
  });

  it('reads Retry-After as seconds or as a date', () => {
    const now = Date.parse('2026-11-16T00:00:00Z');
    expect(parseRetryAfter('0', now)).toBe(0);
    expect(parseRetryAfter(' 12 ', now)).toBe(12_000);
    expect(parseRetryAfter('Mon, 16 Nov 2026 00:00:30 GMT', now)).toBe(30_000);
    expect(parseRetryAfter('Sun, 15 Nov 2026 23:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('99999999', now)).toBe(10 * 60 * 1000);
    for (const bad of [null, '', '-3', '1.5', 'soon', '12abc']) {
      expect(parseRetryAfter(bad, now), String(bad)).toBeNull();
    }
  });

  it('rejects a 2xx body that does not match the shared schema', async () => {
    const { client } = harness(() => json(200, { items: [{ id: 'not-a-display' }] }));
    const error = await rejection(
      client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
    );
    expect(error.code).toBe('invalid_response');
    expect(error.details.length).toBeGreaterThan(0);
  });

  it('rejects unknown keys, because the shared schemas are strict', async () => {
    const { client } = harness(() => json(200, { items: [], online: true }));
    const error = await rejection(
      client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
    );
    expect(error.code).toBe('invalid_response');
  });

  it('maps a transport failure to network_error and an abort to aborted', async () => {
    const failing = harness(() => {
      throw new TypeError('fetch failed');
    });
    expect(
      (
        await rejection(
          failing.client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
        )
      ).code,
    ).toBe('network_error');

    const aborting = harness(() => {
      throw new DOMException('Aborted', 'AbortError');
    });
    expect(
      (
        await rejection(
          aborting.client.request({ path: ROUTES.displays }, DisplayListResponseSchema),
        )
      ).code,
    ).toBe('aborted');
  });

  it('classifies which failures leave the outcome unknown', () => {
    const make = (status: number, code: ApiRequestError['code']) =>
      new ApiRequestError({ status, code, message: 'x', fromApi: status !== 0 });
    expect(isOutcomeUnknown(make(0, 'network_error'))).toBe(true);
    expect(isOutcomeUnknown(make(503, 'service_unavailable'))).toBe(true);
    expect(isOutcomeUnknown(make(500, 'internal_error'))).toBe(true);
    // D9: the API's answer when COMMIT did not confirm; the dialogs that check isOutcomeUnknown reload to check.
    expect(isOutcomeUnknown(make(500, 'commit_outcome_unknown'))).toBe(true);
    expect(isOutcomeUnknown(make(429, 'rate_limited'))).toBe(true);
    expect(isOutcomeUnknown(make(200, 'invalid_response'))).toBe(true);
    expect(isOutcomeUnknown(new Error('anything else'))).toBe(true);
    expect(isOutcomeUnknown(make(422, 'publication_rejected'))).toBe(false);
    expect(isOutcomeUnknown(make(409, 'idempotency_conflict'))).toBe(false);
    expect(isOutcomeUnknown(make(404, 'not_found'))).toBe(false);
  });
});

describe('how an upload ends (UTX-04, D21)', () => {
  const media = {
    id: ORG,
    kind: 'image',
    status: 'processing',
    name: 'poster.png',
    originalName: 'poster.png',
    description: null,
    defaultDurationMs: null,
    availableFrom: null,
    availableUntil: null,
    folderId: null,
    tagIds: [],
    usageCount: 0,
    mimeType: null,
    bytes: null,
    sha256: null,
    width: null,
    height: null,
    durationMs: null,
    codec: null,
    pageCount: null,
    errorCode: null,
    errorDetail: null,
    createdAt: '2026-11-14T03:00:00.000Z',
    updatedAt: '2026-11-14T03:00:00.000Z',
  };

  const load = (status: number, body: string): UploadOutcome =>
    settleUpload({ kind: 'load', status, body, requestId: null });
  /** The kind of the outcome, with the error code when there is one. */
  const ended = (outcome: UploadOutcome): string =>
    outcome.kind === 'refused' || outcome.kind === 'unknown'
      ? `${outcome.kind} ${outcome.error.code}`
      : outcome.kind;

  it('accepts a valid upload answer', () => {
    const outcome = load(201, JSON.stringify({ media }));
    expect(outcome.kind === 'uploaded' ? outcome.media.id : null).toBe(ORG);
  });

  it('UTX-04: settles refused for any 4xx, with the API error or a proxy page alike', () => {
    const tooLarge = load(413, JSON.stringify(apiErrorBody('payload_too_large', 'Too big')));
    expect(ended(tooLarge)).toBe('refused payload_too_large');
    expect(tooLarge.kind === 'refused' ? tooLarge.error.message : '').toBe('Too big');
    expect(ended(load(413, '<html>Request Entity Too Large</html>'))).toBe(
      'refused invalid_response',
    );
    const unsupported = load(415, JSON.stringify(apiErrorBody('unsupported_media_type', 'No.')));
    expect(ended(unsupported)).toBe('refused unsupported_media_type');
  });

  it('keeps the Retry-After of a refused API 503', () => {
    const body = JSON.stringify(apiErrorBody('service_unavailable', 'Try again.'));
    const outcome = settleUpload({
      kind: 'load',
      status: 503,
      body,
      requestId: null,
      retryAfter: '2',
    });
    expect(outcome.kind).toBe('refused');
    expect(outcome.kind === 'refused' ? outcome.error.retryAfterMs : null).toBe(2000);
  });

  it('reports an API lock timeout as refused and a proxy 503 or a lost response as unknown', () => {
    const busy = JSON.stringify(
      apiErrorBody('service_unavailable', 'The upload was refused. Try again.'),
    );
    expect(ended(load(503, busy))).toBe('refused service_unavailable');
    expect(ended(load(503, '<html>Service unavailable</html>'))).toBe('unknown invalid_response');
    expect(ended(load(0, busy))).toBe('unknown network_error');
  });

  it('UTX-04: settles unknown for a lost response, an unexplained 5xx and an unreadable 2xx', () => {
    expect(ended(load(0, ''))).toBe('unknown network_error');
    expect(ended(settleUpload({ kind: 'error' }))).toBe('unknown network_error');
    expect(
      ended(load(500, JSON.stringify(apiErrorBody('commit_outcome_unknown', 'May be saved.')))),
    ).toBe('unknown commit_outcome_unknown');
    expect(ended(load(500, JSON.stringify(apiErrorBody('internal_error', 'Oops.'))))).toBe(
      'unknown internal_error',
    );
    expect(ended(load(502, '<html>Bad Gateway</html>'))).toBe('unknown invalid_response');
    const unreadable = load(200, 'OK');
    expect(ended(unreadable)).toBe('unknown invalid_response');
    expect(unreadable.kind === 'unknown' ? unreadable.error.message : '').toMatch(
      /could not be read/,
    );
  });

  it('UTX-04: a cancel after the whole file was sent is unknown; one before it is cancelled', () => {
    expect(ended(settleUpload({ kind: 'abort', bodySent: true }))).toBe('unknown aborted');
    expect(ended(settleUpload({ kind: 'abort', bodySent: false }))).toBe('cancelled');
  });
});

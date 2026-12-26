import type { SessionResponse } from '@tinnox/contracts';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError, type LicenceRefusal } from '../api/client.ts';
import { useDraftSave } from '../hooks/useDraftSave.ts';
import {
  addressNow,
  arriveAt,
  atPage,
  bindTestRouter,
  restoreAddress,
  walkBackAndForward,
} from '../lib/urlMarker.test-support.ts';
import { leaveTo } from '../lib/urlMarker.ts';
import { DraftLeaveGuard } from '../shell/DraftLeaveGuard.tsx';
import { useRefreshSession } from './AuthenticatedSession.tsx';
import { SESSION_REFRESH_MIN_MS, SessionProvider, useSessionState } from './SessionContext.tsx';
import { LOCKED_LICENCE, sessionFor, TRYOUT_LICENCE } from './session.test-support.tsx';

const {
  loadSession,
  clearSession,
  logout,
  forbiddenListeners,
  licenceRefusedListeners,
  sessionChangedListeners,
  unauthenticatedListeners,
} = vi.hoisted(() => ({
  loadSession: vi.fn<(signal: AbortSignal) => Promise<SessionResponse>>(),
  clearSession: vi.fn(),
  logout: vi.fn<() => Promise<{ redirectTo: string | null }>>(),
  forbiddenListeners: new Set<() => void>(),
  licenceRefusedListeners: new Set<(code: LicenceRefusal) => void>(),
  sessionChangedListeners: new Set<() => void>(),
  unauthenticatedListeners: new Set<() => void>(),
}));
vi.mock('../api/index.ts', () => ({
  api: { logout },
  apiClient: { loadSession, clearSession },
  onUnauthenticated: (listener: () => void) => {
    unauthenticatedListeners.add(listener);
    return () => {
      unauthenticatedListeners.delete(listener);
    };
  },
  onForbidden: (listener: () => void) => {
    forbiddenListeners.add(listener);
    return () => {
      forbiddenListeners.delete(listener);
    };
  },
  onLicenceRefused: (listener: (code: LicenceRefusal) => void) => {
    licenceRefusedListeners.add(listener);
    return () => {
      licenceRefusedListeners.delete(listener);
    };
  },
  onSessionChanged: (listener: () => void) => {
    sessionChangedListeners.add(listener);
    return () => {
      sessionChangedListeners.delete(listener);
    };
  },
}));

// The real leaveTo, watched: the sign-out tests see what it was asked and what it answered.
vi.mock(import('../lib/urlMarker.ts'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, leaveTo: vi.fn(real.leaveTo) };
});
const leaveToSpy = vi.mocked(leaveTo);

/** What the API client does after a 403 `forbidden`. */
function notifyForbidden() {
  for (const listener of forbiddenListeners) listener();
}

/** What the API client does after a refusal by the organisation's licence. */
function notifyLicenceRefused(code: LicenceRefusal = 'licence_required') {
  for (const listener of licenceRefusedListeners) listener(code);
}

/** What the API client does when a request met another member's session. */
function notifySessionChanged() {
  for (const listener of sessionChangedListeners) listener();
}

/** What the API client does after a 401 of any request but the session's own. */
function notifyUnauthenticated() {
  for (const listener of unauthenticatedListeners) listener();
}

function Probe() {
  const { state } = useSessionState();
  return (
    <p data-testid="probe">
      {state.status === 'anonymous' ? `anonymous:${state.reason}` : state.status}
    </p>
  );
}

function renderProvider() {
  return render(
    <SessionProvider>
      <Probe />
    </SessionProvider>,
  );
}

/** Where the test runner's page was before each test, restored afterwards. */
let original = '';

function address(search: string, hash = ''): string {
  return `${window.location.pathname}${search}${hash}`;
}

describe('SessionProvider after the identity-provider sign-out round trip', () => {
  beforeEach(() => {
    original = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    loadSession.mockReset();
  });

  afterEach(() => {
    window.history.replaceState(window.history.state, '', original);
  });

  it('shows the signed-out reason and removes only state=signed_out from the address', async () => {
    window.history.replaceState(null, '', address('?keep=1&state=signed_out', '#top'));
    loadSession.mockResolvedValue({ authenticated: false });
    const screen = await renderProvider();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:signed_out');
    expect(window.location.search).toBe('?keep=1');
    expect(window.location.hash).toBe('#top');
  });

  it('keeps reason none without the marker', async () => {
    window.history.replaceState(null, '', address('?keep=1'));
    loadSession.mockResolvedValue({ authenticated: false });
    const screen = await renderProvider();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:none');
    expect(window.location.search).toBe('?keep=1');
  });

  it('ignores any other state value, such as a sign-in callback state', async () => {
    window.history.replaceState(null, '', address('?state=abc123&code=xyz'));
    loadSession.mockResolvedValue({ authenticated: false });
    const screen = await renderProvider();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:none');
    expect(window.location.search).toBe('?state=abc123&code=xyz');
  });

  it('drops the marker when the session turns out authenticated', async () => {
    window.history.replaceState(null, '', address('?state=signed_out'));
    loadSession.mockResolvedValue({ authenticated: true } as SessionResponse);
    const screen = await renderProvider();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('authenticated');
    expect(window.location.search).toBe('');
  });
});

describe('SessionProvider after ?authError=', () => {
  beforeEach(() => {
    original = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    loadSession.mockReset();
  });

  afterEach(() => {
    window.history.replaceState(window.history.state, '', original);
  });

  it('keeps the sign-in failure for the sign-in screen and removes it from the address', async () => {
    window.history.replaceState(null, '', address('?keep=1&authError=no_membership'));
    loadSession.mockResolvedValue({ authenticated: false });
    const screen = await render(
      <SessionProvider>
        <AuthErrorProbe />
      </SessionProvider>,
    );
    await expect.element(screen.getByTestId('auth-error')).toHaveTextContent('no_membership');
    expect(window.location.search).toBe('?keep=1');
  });
});

/** What the sign-in screen is given: the reason and the failure code, both. */
function AnonymousProbe() {
  const { state } = useSessionState();
  return (
    <p data-testid="anonymous">
      {state.status === 'anonymous' ? `${state.reason}|${state.authError ?? 'none'}` : state.status}
    </p>
  );
}

// UTX-05 (step 42a): each marker the session load reads is acted on once, is gone from the address
// and from the router's copy of it, is not found again by a reload, and is not in the history.
describe.each([
  {
    marker: 'state=signed_out',
    arrival: '?keep=1&state=signed_out',
    cleaned: '?keep=1',
    first: 'signed_out|none',
  },
  {
    marker: 'authError=no_membership',
    arrival: '?keep=1&authError=no_membership',
    cleaned: '?keep=1',
    first: 'none|no_membership',
  },
])('SessionProvider reads ?$marker once (UTX-05)', ({ arrival, cleaned, first }) => {
  let started = '';
  let stop: (() => void) | null = null;

  beforeEach(() => {
    started = addressNow();
    loadSession.mockReset();
    loadSession.mockResolvedValue({ authenticated: false });
  });

  afterEach(async () => {
    await cleanup();
    stop?.();
    stop = null;
    restoreAddress(started);
  });

  it.each([
    { how: 'before a router exists', router: false },
    { how: 'through the router', router: true },
  ])('acts on it once and leaves no trace, $how', async ({ router }) => {
    const { before, entries } = arriveAt(atPage(arrival));
    if (router) stop = bindTestRouter().stop;

    const screen = await render(
      <SessionProvider>
        <AnonymousProbe />
      </SessionProvider>,
    );
    await expect.element(screen.getByTestId('anonymous')).toHaveTextContent(first);
    await expect.poll(addressNow).toBe(atPage(cleaned));
    expect(window.history.length).toBe(entries);

    // A reload loads the address as it is now: the marker is not acted on again.
    await cleanup();
    const reloaded = await render(
      <SessionProvider>
        <AnonymousProbe />
      </SessionProvider>,
    );
    await expect.element(reloaded.getByTestId('anonymous')).toHaveTextContent('none|none');

    expect(await walkBackAndForward()).toEqual({ back: before, forward: atPage(cleaned) });
  });
});

function AuthErrorProbe() {
  const { state } = useSessionState();
  return (
    <p data-testid="auth-error">
      {state.status === 'anonymous' ? (state.authError ?? 'none') : state.status}
    </p>
  );
}

/** The signed-in part, with a page's control that changed the screens in use. */
function Member() {
  const { state } = useSessionState();
  const refreshSession = useRefreshSession();
  return (
    <p data-testid="member">
      {state.status === 'authenticated'
        ? `${state.session.user.role}:${state.session.user.membershipId}`
        : ''}
      <button type="button" aria-label="Read again" onClick={refreshSession} />
    </p>
  );
}

/** The organisation's licence state while signed in. */
function LicenceProbe() {
  const { state } = useSessionState();
  return (
    <p data-testid="licence">
      {state.status === 'authenticated' ? state.session.licence.state : state.status}
    </p>
  );
}

/** As App.tsx's Gate: the signed-in part only while authenticated. */
function Gate() {
  const { state } = useSessionState();
  if (state.status === 'authenticated') return <Member />;
  return (
    <p data-testid="probe">
      {state.status === 'anonymous' ? `anonymous:${state.reason}` : state.status}
    </p>
  );
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const EDITOR = sessionFor('editor');
const VIEWER = sessionFor('viewer');
const OTHER_MEMBER = sessionFor('editor', {
  user: { ...EDITOR.user, membershipId: '77777777-7777-4777-8777-777777777777' },
});
const START = new Date('2026-11-20T09:00:00.000Z');

/** Lets a refresh that has its answer finish: a trigger during a refresh joins it instead. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('SessionProvider: the silent refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    loadSession.mockReset();
    clearSession.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Signed in as an Editor; the loads after that answer `next` in turn, and the call counts
   * the tests assert are of those loads only. Under StrictMode (componentTests.setup.ts) the
   * mount loads twice, as in development; the first load must have been cancelled, so one
   * session check stood.
   */
  async function signedIn(...next: (() => Promise<SessionResponse>)[]) {
    loadSession.mockResolvedValue(EDITOR);
    const screen = await render(
      <SessionProvider>
        <Gate />
      </SessionProvider>,
    );
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^editor:/);
    // Was each mount load cancelled? Only the last one may stand.
    expect(loadSession.mock.calls.map(([signal]) => signal.aborted)).toEqual([true, false]);
    loadSession.mockClear();
    for (const answer of next) loadSession.mockImplementationOnce(answer);
    return screen;
  }

  /**
   * The signed-in part's element now. The same element later means that part stayed mounted
   * (a remount builds new elements); StrictMode's extra effect pass on mount leaves it alone.
   */
  function memberElement(screen: Awaited<ReturnType<typeof signedIn>>): Element {
    return screen.getByTestId('member').element();
  }

  it('reloads the session on a refusal by role without unmounting the signed-in tree', async () => {
    const screen = await signedIn(() => Promise.resolve(VIEWER));
    const member = memberElement(screen);
    notifyForbidden();
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^viewer:/);
    expect(loadSession).toHaveBeenCalledTimes(1);
    expect(memberElement(screen)).toBe(member);
  });

  it('refreshes on focus at most every 10 seconds, but always after a refusal', async () => {
    const screen = await signedIn(
      () => Promise.resolve(EDITOR),
      () => Promise.resolve(VIEWER),
    );
    const member = memberElement(screen);
    // Within 10 s of the first load: nothing.
    window.dispatchEvent(new Event('focus'));
    expect(loadSession).toHaveBeenCalledTimes(0);

    vi.setSystemTime(START.getTime() + SESSION_REFRESH_MIN_MS + 1_000);
    window.dispatchEvent(new Event('focus'));
    expect(loadSession).toHaveBeenCalledTimes(1);
    await settle();

    // A focus 4 s after that refresh does nothing; a refusal does.
    vi.setSystemTime(START.getTime() + SESSION_REFRESH_MIN_MS + 5_000);
    window.dispatchEvent(new Event('focus'));
    expect(loadSession).toHaveBeenCalledTimes(1);
    notifyForbidden();
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^viewer:/);
    expect(loadSession).toHaveBeenCalledTimes(2);
    expect(memberElement(screen)).toBe(member);
  });

  it.each([
    { how: 'on focus', come: () => window.dispatchEvent(new Event('focus')) },
    {
      how: 'when the tab is shown',
      come: () => document.dispatchEvent(new Event('visibilitychange')),
    },
  ])('refreshes $how after the computer set its clock back', async ({ come }) => {
    await signedIn(
      () => Promise.resolve(EDITOR),
      () => Promise.resolve(EDITOR),
    );
    // The clock was an hour fast when the portal loaded, and is corrected.
    const corrected = START.getTime() - 3_600_000;
    vi.setSystemTime(corrected);
    come();
    expect(loadSession).toHaveBeenCalledTimes(1);
    await settle();
    // Every 10 s again, counted from the corrected time.
    vi.setSystemTime(corrected + SESSION_REFRESH_MIN_MS - 1_000);
    come();
    expect(loadSession).toHaveBeenCalledTimes(1);
    vi.setSystemTime(corrected + SESSION_REFRESH_MIN_MS);
    come();
    expect(loadSession).toHaveBeenCalledTimes(2);
    await settle();
  });

  it('loads it again for a page, during a refresh too: that one may be older than the change', async () => {
    const older = deferred<SessionResponse>();
    const screen = await signedIn(
      () => older.promise,
      () => Promise.resolve(VIEWER),
    );
    notifyForbidden();
    expect(loadSession).toHaveBeenCalledTimes(1);
    await screen.getByRole('button', { name: 'Read again' }).click();
    expect(loadSession).toHaveBeenCalledTimes(2);
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^viewer:/);
    older.resolve(EDITOR);
    await settle();
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^viewer:/);
  });

  it('loads the session once for several refusals during one refresh', async () => {
    const pending = deferred<SessionResponse>();
    const screen = await signedIn(() => pending.promise);
    notifyForbidden();
    notifyForbidden();
    notifyForbidden();
    expect(loadSession).toHaveBeenCalledTimes(1);
    pending.resolve(VIEWER);
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^viewer:/);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it('reloads the session once on a refusal by the licence, and not again while it stays read-only', async () => {
    const TRYOUT_EDITOR = sessionFor('editor', { licence: TRYOUT_LICENCE });
    // Every load from now on answers the try-out: a loop would keep calling it.
    loadSession.mockResolvedValue(EDITOR);
    const screen = await render(
      <SessionProvider>
        <Gate />
        <LicenceProbe />
      </SessionProvider>,
    );
    await expect.element(screen.getByTestId('licence')).toHaveTextContent('active');
    loadSession.mockClear();
    loadSession.mockResolvedValue(TRYOUT_EDITOR);
    const member = screen.getByTestId('member').element();
    notifyLicenceRefused();
    await expect.element(screen.getByTestId('licence')).toHaveTextContent('tryout');
    expect(loadSession).toHaveBeenCalledTimes(1);
    // The signed-in tree stayed mounted, and nothing asked for the session again.
    expect(screen.getByTestId('member').element()).toBe(member);
    await settle();
    await settle();
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['try-out', TRYOUT_LICENCE],
    ['locked', LOCKED_LICENCE],
  ] as const)(
    'does not load the session again for refusals that come after it already says read-only (%s)',
    async (_state, licence) => {
      // A bulk change that meets the gate: the first refusal reads the session, which then says
      // read-only; the refusals still arriving learn nothing new.
      loadSession.mockResolvedValue(EDITOR);
      const screen = await render(
        <SessionProvider>
          <Gate />
          <LicenceProbe />
        </SessionProvider>,
      );
      await expect.element(screen.getByTestId('licence')).toHaveTextContent('active');
      loadSession.mockClear();
      loadSession.mockResolvedValue(sessionFor('editor', { licence }));
      notifyLicenceRefused();
      await expect.element(screen.getByTestId('licence')).toHaveTextContent(licence.state);
      await settle();
      expect(loadSession).toHaveBeenCalledTimes(1);
      notifyLicenceRefused();
      notifyLicenceRefused();
      await settle();
      expect(loadSession).toHaveBeenCalledTimes(1);
      // A refusal at the screen limit changes the screens in use: it is always read again.
      notifyLicenceRefused('licence_limit_reached');
      await settle();
      expect(loadSession).toHaveBeenCalledTimes(2);
    },
  );

  it('loads the session once for licence and role refusals during one refresh', async () => {
    const pending = deferred<SessionResponse>();
    const screen = await signedIn(() => pending.promise);
    notifyLicenceRefused();
    notifyLicenceRefused();
    notifyForbidden();
    expect(loadSession).toHaveBeenCalledTimes(1);
    pending.resolve(sessionFor('editor', { licence: TRYOUT_LICENCE }));
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^editor:/);
    await settle();
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it('keeps the session after a network failure or an unreadable answer', async () => {
    const network = new ApiRequestError({
      status: 0,
      code: 'network_error',
      message: 'The server could not be reached.',
      fromApi: false,
    });
    const unreadable = new ApiRequestError({
      status: 200,
      code: 'invalid_response',
      message: 'Unreadable.',
      fromApi: false,
    });
    const screen = await signedIn(
      () => Promise.reject(network),
      () => Promise.reject(unreadable),
    );
    const member = memberElement(screen);
    notifyForbidden();
    expect(loadSession).toHaveBeenCalledTimes(1);
    await settle();
    notifyForbidden();
    expect(loadSession).toHaveBeenCalledTimes(2);
    await settle();
    await expect.element(screen.getByTestId('member')).toMatchTextContent(/^editor:/);
    expect(memberElement(screen)).toBe(member);
  });

  it('starts again when another member signed in meanwhile (another tab)', async () => {
    const screen = await signedIn(
      () => Promise.resolve(OTHER_MEMBER),
      () => Promise.resolve(OTHER_MEMBER),
    );
    const member = memberElement(screen);
    notifyForbidden();
    await expect
      .element(screen.getByTestId('member'))
      .toHaveTextContent(`editor:${OTHER_MEMBER.user.membershipId}`);
    // retry(): the session check ran again and the signed-in tree was mounted afresh.
    expect(loadSession).toHaveBeenCalledTimes(2);
    expect(memberElement(screen)).not.toBe(member);
    // The new member's token was dropped before the old member's tree went away.
    expect(clearSession).toHaveBeenCalledTimes(1);
  });

  it('starts again when the API client says a request met another member', async () => {
    const screen = await signedIn(
      () => Promise.resolve(OTHER_MEMBER),
      () => Promise.resolve(OTHER_MEMBER),
    );
    const member = memberElement(screen);
    notifySessionChanged();
    await expect
      .element(screen.getByTestId('member'))
      .toHaveTextContent(`editor:${OTHER_MEMBER.user.membershipId}`);
    expect(loadSession).toHaveBeenCalledTimes(2);
    expect(memberElement(screen)).not.toBe(member);
    expect(clearSession).toHaveBeenCalledTimes(1);
  });

  it('says the session has ended when the answer is unauthenticated', async () => {
    const screen = await signedIn(() => Promise.resolve({ authenticated: false }));
    notifyForbidden();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:ended');
  });
});

/** An editor page's form: `useDraftSave` with the leave guard, whose save answers when told to. */
function DraftPage({ answer }: { readonly answer: Promise<string> }) {
  const { signOut } = useSessionState();
  const [saved, setSaved] = useState('Lobby');
  const form = useDraftSave<string, string, string>({
    name: saved,
    saved,
    draftOf: (name) => name,
    isDirty: (draft, name) => draft !== name,
    save: () => answer,
    onSaved: setSaved,
    reread: () => undefined,
  });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          form.edit('Foyer');
        }}
      >
        Edit
      </button>
      <button
        type="button"
        onClick={() => {
          form.submit();
        }}
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => {
          signOut().catch(() => undefined);
        }}
      >
        Sign out
      </button>
      <p data-testid="form">{form.pending ? 'saving' : form.dirty ? 'unsaved' : 'saved'}</p>
      <DraftLeaveGuard drafts={[form]} />
    </>
  );
}

/** As App.tsx's Gate and router, so the page and its draft go when the session ends. */
function GateWithDraft({ answer }: { readonly answer: Promise<string> }) {
  const { state } = useSessionState();
  const [router] = useState(() =>
    createMemoryRouter([{ path: '/', element: <DraftPage answer={answer} /> }]),
  );
  if (state.status === 'authenticated') return <RouterProvider router={router} />;
  return (
    <p data-testid="probe">
      {state.status === 'anonymous' ? `anonymous:${state.reason}` : state.status}
    </p>
  );
}

describe('SessionProvider: the session ends while a page holds a draft', () => {
  beforeEach(() => {
    loadSession.mockReset();
    clearSession.mockReset();
  });

  const ends = {
    'a request answered 401': notifyUnauthenticated,
    'the refresh': () => {
      loadSession.mockResolvedValue({ authenticated: false });
      notifyForbidden();
    },
  };

  async function withDraft() {
    loadSession.mockResolvedValue(EDITOR);
    const save = deferred<string>();
    const screen = await render(
      <SessionProvider>
        <GateWithDraft answer={save.promise} />
      </SessionProvider>,
    );
    await expect.element(screen.getByTestId('form')).toHaveTextContent('saved');
    return { screen, save };
  }

  it.each(Object.entries(ends))('says unsaved work was open: %s', async (_how, end) => {
    const { screen } = await withDraft();
    await screen.getByRole('button', { name: 'Edit' }).click();
    await expect.element(screen.getByTestId('form')).toHaveTextContent('unsaved');
    end();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:ended_unsaved');
  });

  it('keeps the plain words when a sign-out, which asked about the draft, finds it ended', async () => {
    const { screen } = await withDraft();
    logout.mockImplementationOnce(() => {
      notifyUnauthenticated();
      return Promise.reject(new Error('401'));
    });
    await screen.getByRole('button', { name: 'Edit' }).click();
    await expect.element(screen.getByTestId('form')).toHaveTextContent('unsaved');
    await screen.getByRole('button', { name: 'Sign out' }).click();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:ended');
  });

  it.each(Object.entries(ends))('says so for a save not answered yet: %s', async (_how, end) => {
    const { screen } = await withDraft();
    await screen.getByRole('button', { name: 'Edit' }).click();
    await screen.getByRole('button', { name: 'Save' }).click();
    await expect.element(screen.getByTestId('form')).toHaveTextContent('saving');
    end();
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:ended_unsaved');
  });

  it.each(Object.entries(ends))(
    'keeps the plain words once it was saved: %s',
    async (_how, end) => {
      const { screen, save } = await withDraft();
      await screen.getByRole('button', { name: 'Edit' }).click();
      await screen.getByRole('button', { name: 'Save' }).click();
      save.resolve('Foyer');
      await expect.element(screen.getByTestId('form')).toHaveTextContent('saved');
      end();
      await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:ended');
    },
  );
});

function SignOutProbe() {
  const { state, signOut } = useSessionState();
  return (
    <>
      <p data-testid="probe">
        {state.status === 'anonymous' ? `anonymous:${state.reason}` : state.status}
      </p>
      <button
        type="button"
        onClick={() => {
          void signOut();
        }}
      >
        Sign out
      </button>
    </>
  );
}

// SEC-4: leaveTo follows only an absolute http(s) address; for any other redirectTo the person
// stays, on a cleared session, and must see the signed-out notice rather than a dead page.
describe('SessionProvider: signing out', () => {
  beforeEach(() => {
    original = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    loadSession.mockReset();
    clearSession.mockReset();
    logout.mockReset();
    leaveToSpy.mockClear();
  });

  afterEach(() => {
    window.history.replaceState(window.history.state, '', original);
  });

  async function signedInThenSignOut(redirectTo: string | null) {
    loadSession.mockResolvedValue(sessionFor('editor'));
    logout.mockResolvedValue({ redirectTo });
    const screen = await render(
      <SessionProvider>
        <SignOutProbe />
      </SessionProvider>,
    );
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('authenticated');
    await screen.getByRole('button', { name: 'Sign out' }).click();
    return screen;
  }

  it.each([
    ['a javascript: address', 'javascript:alert(1)'],
    ['a relative address', '/signed-out'],
  ])('SEC-4: stays and shows the signed-out notice for %s', async (_what, redirectTo) => {
    const before = window.location.href;
    const screen = await signedInThenSignOut(redirectTo);
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:signed_out');
    expect(leaveToSpy.mock.calls).toEqual([[redirectTo]]);
    expect(leaveToSpy.mock.results).toEqual([{ type: 'return', value: false }]);
    expect(clearSession).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(before);
  });

  it('shows the signed-out notice when the API sends no address', async () => {
    const screen = await signedInThenSignOut(null);
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:signed_out');
    expect(leaveToSpy).not.toHaveBeenCalled();
  });

  // The page is cleared then too (Michael, 2026-12-24): the browser keeps a page it leaves in
  // memory, and its Back button would show the last one again, with what it said.
  it('leaves for an address leaveTo follows, and clears the page', async () => {
    let shown: string | null | undefined;
    // Stands in for the page load, which would end the test page.
    leaveToSpy.mockImplementationOnce(() => {
      shown = document.querySelector('[data-testid="probe"]')?.textContent;
      return true;
    });
    const screen = await signedInThenSignOut('https://idp.example/logout');
    await expect.element(screen.getByTestId('probe')).toHaveTextContent('anonymous:signed_out');
    expect(leaveToSpy.mock.calls).toEqual([['https://idp.example/logout']]);
    expect(clearSession).toHaveBeenCalledTimes(1);
    // Only then: a page with files still uploading is still there to have the browser ask.
    expect(shown).toBe('authenticated');
  });
});

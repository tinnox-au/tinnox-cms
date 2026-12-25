/**
 * "Sign out" with unsaved changes on the page: the portal asks before it signs anybody out, with
 * the leave guard's own window, because after the sign-out nothing can be saved any more (Michael,
 * 2026-12-24). Runs the real shell, session and leave guard around a small editor.
 */
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render, renderHook } from 'vitest-browser-react';
import { usePortalDocument } from '../a11y.test-support.ts';
import { api, apiClient } from '../api/index.ts';
import { settle } from '../hooks/heldReads.test-support.ts';
import { useDraftSave } from '../hooks/useDraftSave.ts';
import { leaveTo } from '../lib/urlMarker.ts';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { AuthenticatedProvider } from '../session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from '../session/SessionContext.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import { AppShell } from './AppShell.tsx';
import { EditorPage } from './EditorPage.tsx';
import '../styles/index.css';

const { unauthenticated } = vi.hoisted(() => ({ unauthenticated: new Set<() => void>() }));

// Every endpoint is a mock that answers nothing until serveOrganisation says what it reads.
vi.mock('../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: (listener: () => void) => {
      unauthenticated.add(listener);
      return () => {
        unauthenticated.delete(listener);
      };
    },
    onForbidden: noUnsubscribe,
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

vi.mock(import('../lib/urlMarker.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  leaveTo: vi.fn(),
}));

const PROVIDER = 'https://idp.example/logout';

/** What the browser does before it leaves the page: true when the page has it ask. */
function browserAsks(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

interface Screen {
  readonly name: string;
}

/** The answer of the editor's save, given by the test. */
let answerSave: (screen: Screen) => void = () => undefined;

function Editor() {
  const [saved, setSaved] = useState<Screen>({ name: 'Lobby' });
  const form = useDraftSave<Screen, Screen, Screen>({
    name: saved.name,
    saved,
    draftOf: (screen) => screen,
    isDirty: (draft, screen) => draft.name !== screen.name,
    save: () =>
      new Promise<Screen>((resolve) => {
        answerSave = resolve;
      }),
    onSaved: setSaved,
    reread: () => undefined,
  });
  return (
    <EditorPage title="Screen" back={{ to: '/screens', label: 'All screens' }} drafts={[form]}>
      <label>
        Screen name
        <input
          value={form.draft.name}
          onChange={(event) => {
            form.edit({ name: event.target.value });
          }}
        />
      </label>
      <button
        type="button"
        onClick={() => {
          form.submit();
        }}
      >
        Save
      </button>
    </EditorPage>
  );
}

/** What App.tsx's Gate does: the signed-in provider and the router, or the signed-out page. */
function Gate({ router }: { readonly router: ReturnType<typeof createMemoryRouter> }) {
  const { state } = useSessionState();
  if (state.status === 'anonymous') return <p>Signed out: {state.reason}</p>;
  if (state.status !== 'authenticated') return null;
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={router} />
    </AuthenticatedProvider>
  );
}

async function open() {
  const router = createMemoryRouter(
    [
      {
        element: <AppShell />,
        children: [
          { path: '/screen', element: <Editor /> },
          { path: '/elsewhere', element: <p>Somewhere else</p> },
        ],
      },
    ],
    { initialEntries: ['/screen'] },
  );
  const screen = await render(
    <SessionProvider>
      <Gate router={router} />
    </SessionProvider>,
  );
  const { act } = await renderHook(() => undefined);
  const name = screen.getByRole('textbox', { name: 'Screen name' });
  await expect.element(name).toBeVisible();
  const window = screen.getByTestId('leave-dialog');
  return {
    router,
    screen,
    name,
    window,
    account: screen.getByTestId('account-menu'),
    stay: window.getByRole('button', { name: 'Stay on this page' }),
    leave: window.getByRole('button', { name: 'Sign out and discard changes' }),
    /** The browser's Back while the window is open: returns once the page has drawn it as held. */
    back: () => act(() => router.navigate('/elsewhere')),
    signOut: async () => {
      await screen.getByTestId('account-menu').click();
      await screen.getByRole('menuitem', { name: 'Sign out' }).click();
    },
  };
}

const logout = vi.mocked(api.logout);
/** What the browser would have asked at the moment the portal left for the provider. */
let askedWhenLeaving: boolean[] = [];

beforeEach(() => {
  usePortalDocument();
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
  logout.mockResolvedValue({ redirectTo: PROVIDER });
  askedWhenLeaving = [];
  // Stands in for the page load, which would end the test page.
  vi.mocked(leaveTo).mockImplementation(() => {
    askedWhenLeaving.push(browserAsks());
    return true;
  });
});

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('signing out from a page with unsaved changes', () => {
  it('signs out at once when nothing is unsaved', async () => {
    const { screen, window, signOut } = await open();
    await signOut();
    await expect.element(screen.getByText('Signed out: signed_out')).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(1);
    await expect.element(window).not.toBeInTheDocument();
  });

  it.each([
    ['“Stay on this page”', 'button'],
    ['Escape', 'key'],
  ])('asks first; %s keeps the session, the page and the changes', async (_what, how) => {
    const { name, window, account, stay, signOut } = await open();
    await name.fill('Foyer');
    await signOut();
    await expect.element(window.getByText('Sign out without saving?')).toBeVisible();
    await expect.element(window.getByText(/will be lost if you sign out/)).toBeVisible();

    if (how === 'button') await stay.click();
    else await userEvent.type(stay, '{Escape}', { skipClick: true });
    await expect.element(window).not.toBeVisible();
    await expect.element(name).toHaveValue('Foyer');
    await expect.element(account).toHaveFocus();
    // No state to wait on (TST-4): a sign-out that went out anyway would go out within a turn.
    await settle();
    expect(logout).not.toHaveBeenCalled();
    expect(browserAsks()).toBe(true);
  });

  it('“Sign out and discard changes” signs out, and the browser does not ask again', async () => {
    const { screen, name, leave, signOut } = await open();
    await name.fill('Foyer');
    await signOut();
    await leave.click();
    await expect.element(screen.getByText('Signed out: signed_out')).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(vi.mocked(leaveTo).mock.calls).toEqual([[PROVIDER]]);
    expect(askedWhenLeaving).toEqual([false]);
  });

  it('says that a save has not answered yet, and signs out only when told to', async () => {
    const { screen, name, window, leave, signOut } = await open();
    await name.fill('Foyer');
    await screen.getByRole('button', { name: 'Save' }).click();
    await signOut();
    await expect.element(window.getByText(/still being saved/)).toBeVisible();
    expect(logout).not.toHaveBeenCalled();
    await leave.click();
    await expect.element(screen.getByText('Signed out: signed_out')).toBeVisible();
    expect(askedWhenLeaving).toEqual([false]);
  });

  it('stops asking, and stays, when the save answers while the window is open', async () => {
    const { screen, name, window, signOut } = await open();
    await name.fill('Foyer');
    await screen.getByRole('button', { name: 'Save' }).click();
    await signOut();
    await expect.element(window.getByText(/still being saved/)).toBeVisible();
    answerSave({ name: 'Foyer' });
    await expect.element(window).not.toBeVisible();
    expect(logout).not.toHaveBeenCalled();
    // The question is over: a later edit does not bring it back.
    await name.fill('Entrance');
    // No state to wait on (TST-4): a window that came back would come with the edit's render.
    await settle();
    await expect.element(window).not.toBeVisible();
  });

  it('asks again, in the portal and in the browser, after a sign-out that failed', async () => {
    logout.mockRejectedValueOnce(new Error('Refused for the test.'));
    const { screen, name, window, leave, signOut } = await open();
    await name.fill('Foyer');
    await signOut();
    await leave.click();
    await expect.element(screen.getByText('Sign-out did not complete')).toBeVisible();
    await expect.element(name).toHaveValue('Foyer');
    expect(browserAsks()).toBe(true);
    await signOut();
    await expect.element(window.getByText(/will be lost if you sign out/)).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('signs out, and goes nowhere else, when Back was pressed while the window was open', async () => {
    const { router, screen, name, window, leave, back, signOut } = await open();
    await name.fill('Foyer');
    await signOut();
    await expect.element(window).toBeVisible();
    await back();
    await expect.element(window).toBeVisible();
    await leave.click();
    await expect.element(screen.getByText('Signed out: signed_out')).toBeVisible();
    expect(router.state.location.pathname).toBe('/screen');
  });

  it('goes nowhere when the save answers after Back was pressed while the window was open', async () => {
    const { router, screen, name, window, back, signOut } = await open();
    await name.fill('Foyer');
    await screen.getByRole('button', { name: 'Save' }).click();
    await signOut();
    await expect.element(window.getByText(/still being saved/)).toBeVisible();
    await back();
    answerSave({ name: 'Foyer' });
    await expect.element(window).not.toBeVisible();
    await expect.element(name).toHaveValue('Foyer');
    expect(router.state.location.pathname).toBe('/screen');
    expect(logout).not.toHaveBeenCalled();
  });

  it('forgets a Back pressed while the window was open when the sign-out fails', async () => {
    logout.mockRejectedValueOnce(new Error('Refused for the test.'));
    const { router, screen, name, window, leave, back, signOut } = await open();
    await name.fill('Foyer');
    await signOut();
    await expect.element(window).toBeVisible();
    await back();
    await leave.click();
    await expect.element(screen.getByText('Sign-out did not complete')).toBeVisible();
    await expect.element(window).not.toBeVisible();
    await expect.element(name).toHaveValue('Foyer');
    expect(router.state.location.pathname).toBe('/screen');
  });

  it('does not ask when the server ended the session', async () => {
    const { screen, name, window } = await open();
    await name.fill('Foyer');
    for (const listener of unauthenticated) listener();
    await expect.element(screen.getByText('Signed out: ended_unsaved')).toBeVisible();
    await expect.element(window).not.toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();
  });
});

/**
 * A list page's filter row (styles/layout.css; design-system.md, section 7.1) never makes the
 * page scroll sideways and never squeezes the search under 200 px, with the two fullest end
 * groups the portal has: Playlists in grid view (sort select, view toggle, refresh, New
 * playlist) and Users with a removed person (the Show filter beside the search; refresh and
 * Invite person at the end). Neither state is in the phone-width page scans
 * (pages.a11y.test.tsx) or the e2e phone checks, which open Playlists in list view and Users
 * with nobody removed.
 *
 * Each page is opened in the real application frame, as in pages.a11y.test.tsx, so the shell's
 * own padding counts in what fits.
 */
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { api, apiClient } from '../api/index.ts';
import { routes } from '../App.tsx';
import { MEMBER, T } from '../dialogScans.test-support.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { AuthenticatedProvider } from '../session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from '../session/SessionContext.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import '../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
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
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

/** Two phones (the narrowest the portal supports first), then where the row has two groups on a line. */
const PHONE_WIDTHS = [320, 390] as const;
const WIDER_WIDTHS = [640, 720, 768] as const;
/** The least the search keeps from 640 px up, where it shares its line (section 7.1). */
const SEARCH_FLOOR = 200;

/** What App.tsx's Gate does once the session is read: the signed-in provider, then the router. */
function SignedIn({ at }: { readonly at: string }) {
  const { state } = useSessionState();
  if (state.status !== 'authenticated') return null;
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [at] })} />
    </AuthenticatedProvider>
  );
}

function open(at: string) {
  return render(
    <SessionProvider>
      <SignedIn at={at} />
    </SessionProvider>,
  );
}

const box = (element: Element) => element.getBoundingClientRect();

function filterRow(): HTMLElement {
  const row = document.querySelector('.tx-filter-row');
  if (!(row instanceof HTMLElement)) throw new Error('no filter row');
  return row;
}

/** How far the row's controls reach past either edge of a `width` px screen, in px; 0 when all are in view. */
function cutOff(width: number): number {
  return Math.max(
    0,
    ...[...filterRow().querySelectorAll('input, select, button')].map((control) =>
      Math.max(-box(control).left, box(control).right - width),
    ),
  );
}

/** At each width: no sideways scroll, every control of the row in view, and the search's floor. */
async function expectRowFits(widths: readonly number[]): Promise<void> {
  for (const width of widths) {
    await page.viewport(width, 900);
    expect(window.innerWidth).toBe(width);
    const at = `at ${String(width)} px`;
    // Polled: what the page measures for itself (a table's columns) settles after a resize.
    await expect
      .poll(() => document.documentElement.scrollWidth, { message: `the page's width ${at}` })
      .toBeLessThanOrEqual(width);
    expect(cutOff(width), `how far a control of the row is cut off ${at}`).toBe(0);
    if (width < 640) continue;
    const search = filterRow().querySelector('.tx-search');
    if (search === null) throw new Error('no search field');
    expect(box(search).width, `the search's width ${at}`).toBeGreaterThanOrEqual(SEARCH_FLOOR);
  }
}

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  before = window.location.href;
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

describe("a list page's filter row fits the screen", () => {
  it('Playlists in grid view: sort, view toggle, refresh and New playlist stay in view', async () => {
    await page.viewport(PHONE_WIDTHS[0], 900);
    const screen = await open('/playlists');
    await expect.element(screen.getByText('Playlist 8')).toBeInTheDocument();
    await screen.getByRole('radio', { name: 'Grid' }).click();
    await expect.element(screen.getByTestId('playlists-sort')).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'New playlist' })).toBeVisible();

    await expectRowFits([...PHONE_WIDTHS, ...WIDER_WIDTHS]);
  });

  it('Users with a removed person: the Show filter, refresh and Invite person stay in view', async () => {
    vi.mocked(api.listMembers).mockResolvedValue([
      MEMBER(1, 'Olive Owner', 'owner'),
      MEMBER(2, 'Edie Editor', 'editor'),
      { ...MEMBER(3, 'Rae Removed', 'viewer'), removedAt: T },
    ]);
    await page.viewport(PHONE_WIDTHS[0], 900);
    const screen = await open('/users');
    await expect.element(screen.getByText('Edie Editor')).toBeInTheDocument();
    const show = screen.getByTestId('users-show');
    await expect.element(show).toBeVisible();
    await expect.element(screen.getByTestId('users-invite')).toBeVisible();
    // Show is a filter: it sits with the search, not among the buttons at the end.
    expect(show.element().closest('.tx-filter-row__filters')).not.toBeNull();

    await expectRowFits([...PHONE_WIDTHS, ...WIDER_WIDTHS]);
  });
});

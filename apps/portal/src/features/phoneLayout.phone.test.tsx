/**
 * Phone-width layout of four pages (CMS-96, CMS-97), which the page scans (pages.a11y.test.tsx)
 * open but do not measure:
 *
 * - Settings → Alerts: on a phone an address is broken over lines and shown whole, not drawn
 *   over Status; on a wider table a long one is cut on one line.
 * - Playback report: each screen card's last column ends on the head's 24 px line, under the
 *   total, as its first column starts on it.
 * - Playlist editor: stacked, the library follows the sequence it adds to; from 1100 px the
 *   side column is beside them.
 * - Screens: while the table is phone-narrow, from a 375 px window, it fits its card with its
 *   checkbox column and the longest report ages; the age wraps under its status. Over the screen
 *   limit, the sticky header is no taller and the warning sits in the page.
 *
 * Each page is opened in the real application frame, as in listFilterRow.phone.test.tsx.
 */
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { api, apiClient } from '../api/index.ts';
import { routes } from '../App.tsx';
import { ALERT_RECIPIENT, T } from '../dialogScans.test-support.tsx';
import { ID } from '../lib/mediaLibrary.test-support.ts';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { AuthenticatedProvider } from '../session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from '../session/SessionContext.tsx';
import { OVER_LIMIT_LICENCE, sessionFor } from '../session/session.test-support.tsx';
import { LOBBY } from './reports/playback.test-support.ts';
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
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

/** Two phones, the narrowest the portal supports first. */
const PHONE_WIDTHS = [320, 390] as const;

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

function one(selector: string, within: ParentNode = document): HTMLElement {
  const found = within.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`nothing matches ${selector}`);
  return found;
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

describe('phone-width layout', () => {
  it('Alerts: on a phone an address is shown whole within its cell; wider, a long one is cut', async () => {
    const email = 'facilities-and-operations-after-hours@regional-campus.example.edu.au';
    vi.mocked(api.listAlertRecipients).mockResolvedValue([{ ...ALERT_RECIPIENT, email }]);
    await page.viewport(PHONE_WIDTHS[0], 900);
    const screen = await open('/settings/alerts');
    // The whole address stays in the page, and in the title for a pointer.
    const address = screen.getByTitle(email);
    await expect.element(address).toHaveTextContent(email);
    const status = () =>
      one('.tx-pill', one(`[data-testid="settings-alerts-row-${ALERT_RECIPIENT.id}"]`));
    const cut = () => address.element().scrollWidth > address.element().clientWidth;

    for (const width of PHONE_WIDTHS) {
      await page.viewport(width, 900);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => box(address.element()).right, { message: `the address's end ${at}` })
        .toBeLessThanOrEqual(box(status()).left);
      expect(cut(), `the address is shown whole ${at}`).toBe(false);
      expect(box(address.element()).height, `on more than one line ${at}`).toBeGreaterThan(30);
    }

    await page.viewport(1024, 900);
    await expect.poll(cut, { message: 'the address is cut on one line at 1024 px' }).toBe(true);
    expect(box(address.element()).right).toBeLessThanOrEqual(box(status()).left);
  });

  it('Playback report: the last column ends on the head line, under the total', async () => {
    // 390 px, where the report's table fits its card (at 320 px it scrolls sideways inside it),
    // and a desktop width. At 1280 px this report's table is 1 px wider than its card, long
    // notes on one line in Time on screen, as it was before CMS-96.
    for (const width of [390, 1440]) {
      await page.viewport(width, 900);
      const screen = await open('/reports/playback');
      const card = screen.getByTestId(`playback-screen-${LOBBY.id}`);
      await expect.element(card).toBeInTheDocument();
      const at = `at ${String(width)} px`;
      const total = one('.tx-playback-screen__total', card.element());
      const head = one('.tx-card__head', card.element());
      // Polled: the table measures which columns fit after it is drawn.
      await expect
        .poll(
          () => {
            // A column dropped to fit is not drawn, and has no box.
            const drawn = [...one('.tx-table thead tr', card.element()).children].filter(
              (cell) => box(cell).width > 0,
            );
            const last = drawn[drawn.length - 1];
            if (last === undefined) return Number.NaN;
            return box(last).right - parseFloat(getComputedStyle(last).paddingInlineEnd);
          },
          { message: `the last column's end ${at}` },
        )
        .toBeCloseTo(box(head).right - parseFloat(getComputedStyle(head).paddingInlineEnd), 0);
      expect(box(total).right, `the total's end ${at}`).toBeCloseTo(
        box(head).right - parseFloat(getComputedStyle(head).paddingInlineEnd),
        0,
      );
      await cleanup();
    }
  });

  it('Playlist editor: stacked, the library follows the sequence; from 1100 px the side column is beside them', async () => {
    await page.viewport(PHONE_WIDTHS[1], 900);
    // The playlist serveOrganisation answers with (pageScans.test-support.tsx).
    const screen = await open(`/playlists/${ID(8)}`);
    const sequence = screen.getByTestId('playlist-editor-sequence');
    const library = screen.getByTestId('playlist-editor-library');
    const details = screen.getByTestId('playlist-editor-details');
    await expect.element(library).toBeInTheDocument();
    const follows = (later: Element, earlier: Element) =>
      (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // The tab order is the markup's at every width: sequence, library, Details, Push.
    expect(follows(library.element(), sequence.element())).toBe(true);
    expect(follows(details.element(), library.element())).toBe(true);

    for (const width of PHONE_WIDTHS) {
      await page.viewport(width, 900);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => box(library.element()).top, { message: `the library's top ${at}` })
        .toBeGreaterThan(box(sequence.element()).bottom);
      expect(box(details.element()).top, `Details under the library ${at}`).toBeGreaterThan(
        box(library.element()).bottom,
      );
    }

    await page.viewport(1440, 900);
    const side = one('.tx-playlist-editor__side');
    await expect
      .poll(() => box(side).left, { message: 'the side column at 1440 px' })
      .toBeGreaterThan(box(sequence.element()).right);
    expect(box(side).top, 'the side column starts level with the sequence').toBeCloseTo(
      box(sequence.element()).top,
      0,
    );
    expect(box(library.element()).left, 'the library is in the wide column').toBeCloseTo(
      box(sequence.element()).left,
      0,
    );
    expect(box(library.element()).top - box(sequence.element()).bottom, 'the gap').toBeCloseTo(
      24,
      0,
    );
  });

  it('Screens: a phone-narrow table fits its card from 375 px, the age wrapping under its status', async () => {
    // For an owner, who has the checkbox column: the longest ages the list writes, each far from
    // where its wording changes. The statuses stay as served; the age is what this is about.
    const served = await api.listDisplayStatuses();
    const ago = (seconds: number) => new Date(Date.parse(T) - seconds * 1000).toISOString();
    const ages = [2 * 60 + 30, 59 * 60 + 30];
    vi.mocked(api.listDisplayStatuses).mockResolvedValue(
      served.map((view, index) => {
        const age = ages[index];
        return age === undefined ? view : { ...view, asOf: T, lastHeartbeatAt: ago(age) };
      }),
    );
    await page.viewport(390, 900);
    const screen = await open('/screens');
    await expect.element(screen.getByText('Last report 2 minutes ago')).toBeInTheDocument();
    await expect.element(screen.getByText('Last report 59 minutes ago')).toBeInTheDocument();
    const scroller = one('.tx-screens .tx-table-scroll');

    // Page widths, as on a phone, whose scrollbar takes no room. The test browser on Linux keeps
    // a gutter for the page's scrollbar (base.css: scrollbar-gutter: stable), so the window is
    // made that much wider (the root's clientWidth leaves the unused gutter in; the body's width
    // does not). Up to the widest page whose table is phone-narrow (a 479 px card at 511 px);
    // narrower than 375 px the table scrolls sideways in its card (design-system.md, 7.9).
    const pageWidth = () => document.body.getBoundingClientRect().width;
    const gutter = window.innerWidth - pageWidth();
    for (const width of [375, 390, 412, 430, 479, 511]) {
      await page.viewport(width + gutter, 900);
      expect(pageWidth(), `the page width (gutter ${String(gutter)} px)`).toBe(width);
      await expect
        .poll(() => scroller.scrollWidth - scroller.clientWidth, {
          message: `how far the table reaches past its card at ${String(width)} px`,
        })
        .toBeLessThanOrEqual(0);
    }
  });

  it('Screens over the screen limit: the sticky header keeps one licence sentence; the warning is in the page', async () => {
    // The title's line stays as tall as an organisation within its limit sees it: the warning
    // that no other screen can be paired would otherwise ride over the list in the header.
    await page.viewport(375, 900);
    const within = await open('/screens');
    await expect.element(within.getByTestId('screens-licences')).toBeInTheDocument();
    const usual = box(one('.tx-page-header')).height;
    await cleanup();

    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('owner', { licence: OVER_LIMIT_LICENCE }),
    );
    const over = await open('/screens');
    const notice = over.getByTestId('screens-over-limit');
    await expect.element(notice).toBeVisible();
    const header = one('.tx-page-header');
    expect(header.contains(notice.element())).toBe(false);
    expect(box(header).height).toBe(usual);
    expect(box(notice.element()).top).toBeGreaterThanOrEqual(box(header).bottom);
  });
});

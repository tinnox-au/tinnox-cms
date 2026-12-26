/**
 * Phone-width layout of five pages (CMS-96, CMS-97, CMS-111), which the page scans (pages.a11y.test.tsx)
 * open but do not measure:
 *
 * - Settings → Alerts: on a phone an address is broken over lines and shown whole, not drawn
 *   over Status; on a wider table a long one is cut on one line.
 * - Playback report: each screen card's last column ends on the head's 24 px line, under the
 *   total, as its first column starts on it.
 * - Playlist editor: stacked, the library follows the sequence it adds to; from 1100 px the
 *   side column is beside them.
 * - Screens: while the table is phone-narrow, from a 320 px page, it fits its card with its
 *   checkbox column and the longest report ages; the age wraps under its status. Over the screen
 *   limit, the sticky header is no taller and the warning sits in the page.
 * - Licence: from a 320 px phone to a 1180 px tablet the licences table fits its card, its
 *   columns leaving by priority; the licence number and its status always stay.
 *
 * Each page is opened in the real application frame, as in listFilterRow.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { api, apiClient } from '../api/index.ts';
import { box, one, open } from '../appFrame.test-support.tsx';
import { ALERT_RECIPIENT, T } from '../dialogScans.test-support.tsx';
import { ID } from '../lib/mediaLibrary.test-support.ts';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { HELD_LICENCE, OVER_LIMIT_LICENCE, sessionFor } from '../session/session.test-support.tsx';
import { setPageWidth } from '../testFrame.test-support.ts';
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
    await setPageWidth(PHONE_WIDTHS[0]);
    const screen = await open('/settings/alerts');
    // The whole address stays in the page, and in the title for a pointer.
    const address = screen.getByTitle(email);
    await expect.element(address).toHaveTextContent(email);
    const status = () =>
      one('.tx-pill', one(`[data-testid="settings-alerts-row-${ALERT_RECIPIENT.id}"]`));
    const cut = () => address.element().scrollWidth > address.element().clientWidth;

    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => box(address.element()).right, { message: `the address's end ${at}` })
        .toBeLessThanOrEqual(box(status()).left);
      expect(cut(), `the address is shown whole ${at}`).toBe(false);
      expect(box(address.element()).height, `on more than one line ${at}`).toBeGreaterThan(30);
    }

    await setPageWidth(1024);
    await expect.poll(cut, { message: 'the address is cut on one line at 1024 px' }).toBe(true);
    expect(box(address.element()).right).toBeLessThanOrEqual(box(status()).left);
  });

  it('Playback report: the last column ends on the head line, under the total', async () => {
    // Two phones, where Last played has left the table and Time on screen is the last column,
    // and two desktops, where the notes in Time on screen wrap within its share of the card
    // (reports.css).
    for (const width of [320, 390, 1280, 1440]) {
      await setPageWidth(width);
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

  it('Licence: the contacts and the notices sent start on the line of their titles', async () => {
    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('owner', {
        licence: {
          ...HELD_LICENCE,
          contacts: [{ email: 'licences@example.com', confirmed: true }],
          notices: [{ kind: 'ended', sentAt: '2028-07-01T00:00:00.000Z', screens: 1 }],
        },
      }),
    );
    for (const width of [...PHONE_WIDTHS, 1280]) {
      await setPageWidth(width);
      const screen = await open('/licence');
      for (const [title, table] of [
        ['licence-contacts-title', 'licence-contacts'],
        ['licence-notices-title', 'licence-notices'],
      ] as const) {
        await expect.element(screen.getByTestId(table)).toBeInTheDocument();
        await expect
          .poll(
            () => {
              const first = one('thead th', screen.getByTestId(table).element());
              return box(first).left + parseFloat(getComputedStyle(first).paddingInlineStart);
            },
            { message: `${table} at ${String(width)} px` },
          )
          .toBeCloseTo(box(one(`#${title}`)).left, 0);
      }
      await cleanup();
    }
  });

  it('Playlist editor: stacked, the library follows the sequence; from 1100 px the side column is beside them', async () => {
    await setPageWidth(PHONE_WIDTHS[1]);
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
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => box(library.element()).top, { message: `the library's top ${at}` })
        .toBeGreaterThan(box(sequence.element()).bottom);
      expect(box(details.element()).top, `Details under the library ${at}`).toBeGreaterThan(
        box(library.element()).bottom,
      );
    }

    await setPageWidth(1440);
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

  it('Screens: a phone-narrow table fits its card from 320 px, the age wrapping under its status', async () => {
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
    await setPageWidth(390);
    const screen = await open('/screens');
    await expect.element(screen.getByText('Last report 2 minutes ago')).toBeInTheDocument();
    await expect.element(screen.getByText('Last report 59 minutes ago')).toBeInTheDocument();
    const scroller = one('.tx-screens .tx-table-scroll');

    // From the narrowest phone the portal supports up to the widest page whose table is
    // phone-narrow (a 479 px card at 511 px).
    for (const width of [320, 360, 375, 390, 412, 430, 479, 511]) {
      await setPageWidth(width);
      await expect
        .poll(() => scroller.scrollWidth - scroller.clientWidth, {
          message: `how far the table reaches past its card at ${String(width)} px`,
        })
        .toBeLessThanOrEqual(0);
    }
  });

  it('Licence: the table fits its card from a phone to a tablet, with the number and its status', async () => {
    await setPageWidth(320);
    const screen = await open('/licence');
    await expect.element(screen.getByTestId('licence-table')).toBeInTheDocument();
    const scroller = one('[data-testid="licence-table"] .tx-table-scroll');
    const shown = () =>
      [...one('thead tr', scroller).children]
        .filter((cell) => box(cell).width > 0)
        .map((cell) => cell.textContent);

    for (const width of [320, 390, 430, 768, 1024, 1180]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => scroller.scrollWidth - scroller.clientWidth, {
          message: `how far the table reaches past its card ${at}`,
        })
        .toBeLessThanOrEqual(0);
      expect(shown(), `the columns ${at}`).toEqual(
        expect.arrayContaining(['Licence number', 'Status']),
      );
    }
  });

  it('Screens over the screen limit: the sticky header keeps one licence sentence; the warning is in the page', async () => {
    // The title's line stays as tall as an organisation within its limit sees it: the warning
    // that no other screen can be paired would otherwise ride over the list in the header.
    await setPageWidth(375);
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

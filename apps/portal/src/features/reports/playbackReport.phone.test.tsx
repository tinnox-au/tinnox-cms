/**
 * Playback report on phones and tablets (reports.css, "Time on screen"): a note under a time
 * wraps inside its column instead of widening it, so no screen's table scrolls sideways in its
 * card, and every screen's card shows the same columns. With one note on a line the Lobby card
 * scrolled 15 px at 768 px, and at 1024 px it dropped Last played while the card under it kept
 * it. On a desktop too the notes keep to their share of the card. In a phone-narrow table (CMS-111)
 * the notes are a line across the row, under it, so the item names keep the width. The last column ending on the
 * head's 24 px line is held by features/phoneLayout.phone.test.tsx.
 *
 * The page is opened in the real application frame, as in features/phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../api/index.ts';
import { box, open } from '../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { setPageWidth } from '../../testFrame.test-support.ts';
import { LOBBY } from './playback.test-support.ts';
import '../../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('../../api/index.ts', () => {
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

async function openReport() {
  const screen = await open('/reports/playback');
  // The Lobby fixture has the note "Also 12 min while an emergency message was showing (not
  // counted).", and the card under it a shorter one.
  const lobby = screen.getByTestId(`playback-screen-${LOBBY.id}`);
  await expect.element(lobby).toBeInTheDocument();
  return lobby.element();
}

describe('Playback report on phones and tablets', () => {
  it('a note wraps in Time on screen: no card scrolls sideways, and every card has the same columns', async () => {
    await setPageWidth(1024);
    await openReport();
    const cards = [...document.querySelectorAll('.tx-playback-screen')];
    expect(cards.length, 'screen cards').toBeGreaterThan(1);
    const scrollers = cards.map((card) => card.querySelector('.tx-table-scroll'));
    const tables = cards.map((card) => card.querySelector('table'));

    // Not 512 to 559 px: in a 480 to 527 px card the name's least width is 240 px again, and a
    // table scrolls sideways there (design-system.md, 7.9).
    for (const width of [320, 390, 430, 560, 640, 768, 820, 1024, 1280]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      // Polled: each table measures which columns fit after it is drawn.
      await expect
        .poll(
          () => Math.max(...scrollers.map((s) => (s === null ? 0 : s.scrollWidth - s.clientWidth))),
          { message: `how far a table reaches past its card ${at}` },
        )
        .toBeLessThanOrEqual(0);
      await expect
        .poll(() => new Set(tables.map((table) => table?.dataset.drop ?? 'none')).size, {
          message: `the column sets of the cards ${at}`,
        })
        .toBe(1);
    }
  });

  it('on a phone a note is a line across its row, under it, and the item names are shown whole', async () => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    for (const width of [320, 390, 1024]) {
      await setPageWidth(width);
      const lobby = await openReport();
      const at = `at ${String(width)} px`;
      const phone = width < 1024;
      const table = lobby.querySelector('table');
      const line = lobby.querySelector('.tx-table__note-row');
      const inColumn = lobby.querySelector('.tx-playback-time__apart');
      if (!table || !line || !inColumn) throw new Error('the Lobby card has no note');
      // Polled: the table measures which columns fit after it is drawn.
      await expect.poll(() => shown(line), { message: `the line under the row ${at}` }).toBe(phone);
      expect(shown(inColumn), `the note in Time on screen ${at}`).toBe(!phone);
      await expect
        .element(page.elementLocator(line))
        .toMatchTextContent('Also 12 min while an emergency message was showing (not counted).');
      if (phone) {
        // The line takes the row's whole width, under the row it qualifies.
        expect(box(line).width, `the line's width ${at}`).toBeCloseTo(box(table).width, 0);
        expect(line.previousElementSibling?.hasAttribute('data-row')).toBe(true);
        // "Breakfast menu" and "Welcome film", the fixture's names, are not cut.
        for (const name of lobby.querySelectorAll('.tx-namecell__name')) {
          expect(name.scrollWidth, `${String(name.textContent)} ${at}`).toBeLessThanOrEqual(
            name.clientWidth,
          );
        }
        // "Time on screen" takes two lines, not three.
        const header = [...table.querySelectorAll('th')].find(
          (cell) => cell.textContent === 'Time on screen',
        );
        if (!header) throw new Error('no Time on screen header');
        const text = document.createRange();
        text.selectNodeContents(header);
        const lines = new Set([...text.getClientRects()].map((rect) => Math.round(rect.top)));
        expect(lines.size, `the header's lines ${at}`).toBe(2);
      }
      await cleanup();
    }
  });

  it('on a desktop too, a note wraps within its share of the card and does not widen the table', async () => {
    for (const width of [1280, 1440]) {
      await setPageWidth(width);
      const lobby = await openReport();
      const at = `at ${String(width)} px`;
      const card = lobby.querySelector('.tx-table-card');
      const note = lobby.querySelector('.tx-playback-time__apart');
      const time = note?.closest('.tx-playback-time');
      const scroller = card?.querySelector('.tx-table-scroll');
      if (!card || !note || !time || !scroller) throw new Error('the Lobby card has no note');
      // Polled: the table measures which columns fit after it is drawn.
      await expect
        .poll(() => scroller.scrollWidth - scroller.clientWidth, {
          message: `how far the table reaches past its card ${at}`,
        })
        .toBeLessThanOrEqual(0);
      // Time on screen is at most 36 % of the card (reports.css), its note inside it.
      expect(box(time).width, `Time on screen's width ${at}`).toBeLessThanOrEqual(
        0.36 * card.clientWidth + 0.5,
      );
      expect(box(note).right, `the note's end ${at}`).toBeLessThanOrEqual(box(time).right + 0.5);
      await cleanup();
    }
  });
});

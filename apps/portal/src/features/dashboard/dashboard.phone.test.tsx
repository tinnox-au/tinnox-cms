/**
 * The dashboard on phones and tablets (dashboard.css):
 *
 * - The screen status cards' numbers stay level across a row when one card's label wraps onto
 *   a second line ("Updating or waiting") and its neighbour's does not (subgrid rows).
 * - On a phone a card's description runs under its title and its text action, across the card,
 *   instead of in a narrow strip beside the action ("Changes waiting").
 * - On a touch screen a screen's whole row is its link, not only the line of its name; a mouse
 *   keeps the text link.
 *
 * The page is opened in the real application frame, as in features/phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../api/index.ts';
import { box, one, openPage } from '../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { withTouch } from '../../touchScreen.test-support.ts';
import { setPageWidth } from '../../testFrame.test-support.ts';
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

/** The link a tap or a click at the middle of `element` lands on, if any. */
function linkAt(element: Element) {
  element.scrollIntoView({ block: 'center' });
  const { left, top, width, height } = box(element);
  return document.elementFromPoint(left + width / 2, top + height / 2)?.closest('a') ?? null;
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

describe('dashboard on phones and tablets', () => {
  it("the status cards' numbers are level across a row when one label wraps", async () => {
    await setPageWidth(375);
    await openPage('/dashboard');
    const tiles = [...document.querySelectorAll('.tx-dashboard-counter')];
    expect(tiles.length, 'status cards').toBe(4);

    // Two by two on a phone, four across on a tablet; "Updating or waiting" wraps at both.
    for (const width of [375, 820]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      const label = one('.tx-dashboard-counter--pending .tx-dashboard-counter__label');
      await expect
        .poll(() => box(label).height, { message: `the wrapped label's height ${at}` })
        .toBeGreaterThan(30);
      // The cards of one row start on one line.
      const rows = new Map<number, Element[]>();
      for (const tile of tiles) {
        const top = Math.round(box(tile).top);
        rows.set(top, [...(rows.get(top) ?? []), tile]);
      }
      expect(rows.size, `rows ${at}`).toBe(width < 760 ? 2 : 1);
      for (const row of rows.values()) {
        const tops = row.map((tile) => box(one('.tx-dashboard-counter__count', tile)).top);
        expect(Math.max(...tops) - Math.min(...tops), `the numbers of one row ${at}`).toBeLessThan(
          1,
        );
      }
    }
  });

  it("on a phone a card's description runs under its title and its action, across the card", async () => {
    await setPageWidth(320);
    const screen = await openPage('/dashboard');
    const review = screen.getByTestId('dashboard-push-review');
    await expect.element(review).toBeInTheDocument();
    const card = one('[data-testid="dashboard-push"]');
    const header = one('.tx-card__header', card);
    const title = one('.tx-card__title', header);
    const description = one('.tx-card__description', header);

    for (const width of [320, 375, 430]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      // The action stays on the title's line.
      await expect
        .poll(() => box(review.element()).top, { message: `the action's top ${at}` })
        .toBeLessThan(box(title).bottom);
      expect(box(description).top, `the description under the action ${at}`).toBeGreaterThanOrEqual(
        box(review.element()).bottom,
      );
      expect(box(description).width, `the description's width ${at}`).toBeCloseTo(
        box(header).width,
        0,
      );
    }
  });

  it("on a touch screen a tap anywhere on a screen's row opens the screen; a mouse keeps the text link", async () => {
    await setPageWidth(390);
    await openPage('/dashboard');
    const rows = [
      ...document.querySelectorAll(
        '[data-testid^="dashboard-push-row-"], [data-testid^="dashboard-attention-row-"]',
      ),
    ];
    expect(rows.length, 'rows of Changes waiting and Needs attention').toBeGreaterThan(1);
    // The parts of a row beside its name: the caption and the status.
    const besides = (row: Element) => [
      ...row.querySelectorAll('.tx-dashboard-row__caption, .tx-dashboard-row__end'),
    ];

    for (const row of rows) {
      for (const part of besides(row)) {
        expect(linkAt(part), `a click on "${part.textContent ?? ''}"`).toBeNull();
      }
    }

    await withTouch(async () => {
      // A phone, where a row's status is under its name, and a tablet, where it is beside it.
      for (const width of [390, 820]) {
        await setPageWidth(width);
        for (const row of rows) {
          const name = one('.tx-dashboard-row__title', row);
          for (const part of besides(row)) {
            expect(
              linkAt(part),
              `a tap on "${part.textContent ?? ''}" at ${String(width)} px`,
            ).toBe(name);
          }
        }
      }
    });
  });
});

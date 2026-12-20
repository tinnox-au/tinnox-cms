/**
 * The days of a schedule event, which the page scans (pages.a11y.test.tsx) open but do not
 * measure. Flow-wrapped, the week broke after a different day at each width, the columns did
 * not line up and Sunday could be left alone on a row. The days are a grid (schedules.css):
 * one row of seven where the names fit, beside their boxes or under them, and on the narrowest
 * phone Monday to Thursday over Friday to Sunday, each day centred under the one above it.
 *
 * The editor is opened in the real application frame, as in phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../api/index.ts';
import { box, one, open } from '../../appFrame.test-support.tsx';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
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

async function dayBoxes(width: number): Promise<{ days: DOMRect[]; event: DOMRect }> {
  await setPageWidth(width);
  const screen = await open(`/schedules/${ID(1)}`);
  await expect.element(screen.getByTestId('schedule-event-0-day-6')).toBeInTheDocument();
  const days = [0, 1, 2, 3, 4, 5, 6].map((day) =>
    box(screen.getByTestId(`schedule-event-0-day-${String(day)}`).element()),
  );
  return { days, event: box(one('[data-testid="schedule-event-0"]')) };
}

/** The days' rows, top to bottom, each a list of the days' boxes on it. */
function rows(days: readonly DOMRect[]): DOMRect[][] {
  const tops = [...new Set(days.map((day) => Math.round(day.top)))].sort((a, b) => a - b);
  return tops.map((top) => days.filter((day) => Math.round(day.top) === top));
}

const centre = (day: DOMRect) => day.left + day.width / 2;

describe('schedule event days', () => {
  // The narrowest phone: two rows, Monday to Thursday over Friday to Sunday.
  it(`are four over three at ${String(PHONE_WIDTHS[0])} px`, async () => {
    const { days, event } = await dayBoxes(PHONE_WIDTHS[0]);
    for (const day of days) expect(day.right).toBeLessThanOrEqual(event.right);
    const [first = [], second = [], ...more] = rows(days);
    expect(first.map(centre)).toEqual(days.slice(0, 4).map(centre));
    expect(second.map(centre)).toEqual(days.slice(4).map(centre));
    expect(more).toEqual([]);
    for (const [at, day] of second.entries()) {
      // A day is centred in its column, so its centre is the one above it, to a fraction of a px.
      expect(centre(day), 'each day stands under the one above it').toBeCloseTo(
        centre(first[at]!),
        0,
      );
    }
  });

  // A larger phone and a laptop, where the event sits in the editor's narrower column.
  for (const width of [PHONE_WIDTHS[1], 1024, 1280]) {
    it(`are one row at ${String(width)} px`, async () => {
      const { days, event } = await dayBoxes(width);
      for (const day of days) expect(day.right).toBeLessThanOrEqual(event.right);
      expect(rows(days)).toHaveLength(1);
    });
  }
});

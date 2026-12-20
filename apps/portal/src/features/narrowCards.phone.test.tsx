/**
 * Facts and banners in a phone's narrow card or sheet (styles/surface.css, ui/Facts.tsx):
 *
 * - Facts: the label column is at most a third of the list, so a value is not squeezed into a
 *   strip about 56 px wide beside a 168 px label (the emergency message's facts at 320 px).
 * - A `time` fact keeps its date and its time each on one line: a narrow value column breaks
 *   after the comma, never inside the time (the app editor's Created and Updated).
 * - A banner's icon stays on its text's line in a 320 px phone's sheet.
 *
 * The pages are opened in the real application frame, as in features/phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { apiClient } from '../api/index.ts';
import { box, openPage } from '../appFrame.test-support.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import { Banner } from '../ui/index.ts';
import { setPageWidth } from '../testFrame.test-support.ts';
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

/** How many lines of text an element's own line boxes take. */
const lines = (element: Element) =>
  Math.round(box(element).height / parseFloat(getComputedStyle(element).lineHeight));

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

describe('facts and banners in a narrow card', () => {
  it('Facts: a short value takes one line beside its label in a 320 px phone’s card', async () => {
    await setPageWidth(320);
    const screen = await openPage('/emergency');
    const sentBy = screen.getByText('Alex Admin', { exact: true });
    await expect.element(sentBy).toBeInTheDocument();
    const facts = sentBy.element().closest('dl');
    if (facts === null) throw new Error('the message has no facts');

    for (const width of [320, 375]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      // The sender, the end time and the screens. Not the full timestamp of Sent, the one with
      // seconds: it is in the viewer's zone, so its length differs by machine ("pm AEDT", "pm
      // GMT-8").
      const values = [...facts.querySelectorAll('dd')].filter(
        (value) => !/\d:\d\d:\d\d/.test(value.textContent ?? ''),
      );
      expect(values.length, `short values ${at}`).toBe(3);
      for (const value of values) {
        expect(lines(value), `lines of "${value.textContent ?? ''}" ${at}`).toBe(1);
      }
    }
  });

  it('a time fact breaks after the comma, never inside the time', async () => {
    await setPageWidth(320);
    await openPage('/apps/:id');
    const times = [...document.querySelectorAll('.tx-facts time')];
    expect(times.length, 'Created and Updated').toBe(2);

    // The timestamp is in the viewer's zone ("pm AEDT", "am UTC"), so whether it fits on one
    // line at 375 px differs by machine. At 320 px the value column is too narrow for it in
    // every zone, though wide enough for the date and the time's first word.
    for (const width of [320, 375]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      for (const time of times) {
        const taken = expect(lines(time), `lines of ${time.textContent ?? ''} ${at}`);
        if (width === 320) taken.toBe(2);
        else taken.toBeLessThanOrEqual(2);
        for (const part of time.children) {
          expect(lines(part), `"${part.textContent ?? ''}" on one line ${at}`).toBe(1);
        }
      }
    }
  });

  it('a banner keeps its icon on the line of its text in a phone’s sheet', async () => {
    // As wide as a banner in a 320 px phone's sheet: 16 px page and 20 px sheet margins.
    const screen = await render(
      <div style={{ inlineSize: '280px' }}>
        <Banner title="What a screen can show">
          <ul>
            <li>Only public pages can be shown.</li>
          </ul>
        </Banner>
      </div>,
    );
    const title = screen.getByText('What a screen can show');
    await expect.element(title).toBeInTheDocument();
    const icon = document.querySelector('.tx-banner__icon');
    if (icon === null) throw new Error('the banner has no icon');
    expect(box(title.element()).top, 'the title beside the icon').toBeLessThan(box(icon).bottom);
    expect(box(title.element()).left, 'the title after the icon').toBeGreaterThan(box(icon).right);
  });
});

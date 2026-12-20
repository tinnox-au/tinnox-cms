/**
 * A segmented control on a phone (styles/controls.css), which the page and dialog scans open
 * but do not measure. Under 400 px each option takes the width of its label, and an option
 * left alone on a second row read as a separate control:
 *
 * - The emergency message's Severity, the most urgent choice in the portal, stays one row at
 *   320 and 390 px: an icon beside a label leaves and the options are drawn tighter.
 * - The audit log's four results do not fit one row at 320 px even so; they are two rows of
 *   two equal columns, not three and one.
 *
 * The audit log is opened in the real application frame, as in phoneLayout.phone.test.tsx; the
 * dialog is the one its dialog scan renders (dialogScans.test-support.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { apiClient } from '../api/index.ts';
import { box, openPage } from '../appFrame.test-support.tsx';
import { scanNamed } from '../dialogScans.test-support.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import { setPageWidth } from '../testFrame.test-support.ts';
import '../styles/index.css';

// Every endpoint is a mock that serveOrganisation or a scan's `serve` gives an answer (see
// pages.a11y.test.tsx).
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

/** The options of the segmented control named `name`, with the control itself. */
function segmented(name: string): { track: HTMLElement; options: HTMLElement[] } {
  const track = document.querySelector(`.tx-segmented[aria-label="${name}"]`);
  if (!(track instanceof HTMLElement)) throw new Error(`no segmented control is named ${name}`);
  return {
    track,
    options: [...track.querySelectorAll<HTMLElement>('.tx-segmented__option')],
  };
}

/** The distinct tops of the options, top to bottom. */
const rowTops = (options: readonly HTMLElement[]) =>
  [...new Set(options.map((option) => Math.round(box(option).top)))].sort((a, b) => a - b);

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  before = window.location.href;
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

describe('a segmented control on a phone', () => {
  for (const width of PHONE_WIDTHS) {
    it(`the emergency message's Severity is one row at ${String(width)} px`, async () => {
      await setPageWidth(width, 844);
      const scan = scanNamed('send emergency message dialog');
      scan.serve?.();
      const screen = await render(scan.element());
      if (scan.ready !== undefined) await expect.element(scan.ready(screen)).toBeVisible();
      const { track, options } = segmented('Severity');
      expect(options).toHaveLength(3);
      expect(rowTops(options), 'one row').toHaveLength(1);
      for (const option of options) {
        expect(box(option).right, 'inside the track').toBeLessThanOrEqual(box(track).right);
      }
    });
  }

  it(`the audit log's four results are two rows of two at ${String(PHONE_WIDTHS[0])} px`, async () => {
    await setPageWidth(PHONE_WIDTHS[0], 844);
    serveOrganisation();
    await openPage('/audit');
    const { options } = segmented('Result');
    expect(options).toHaveLength(4);
    const [first, second, third, fourth] = options.map(box);
    if (
      first === undefined ||
      second === undefined ||
      third === undefined ||
      fourth === undefined
    ) {
      throw new Error('four options');
    }
    expect(rowTops(options), 'two rows').toHaveLength(2);
    expect(second.top, 'two on the first row').toBe(first.top);
    expect(fourth.top, 'two on the second row').toBe(third.top);
    expect(third.left, 'the second row under the first').toBeCloseTo(first.left, 0);
    expect(fourth.left, 'the second row under the first').toBeCloseTo(second.left, 0);
    for (const option of [second, third, fourth]) {
      expect(option.width, 'equal columns').toBeCloseTo(first.width, 0);
    }
  });
});

/**
 * The Apps list's filter row on a phone (styles/layout.css; design-system.md, section 7.1): the
 * search has the first line to itself, and the type select shares the next with refresh and
 * Create app instead of holding a line of its own above them, wherever the three fit. At 320 px
 * they do not, and the end group wraps under the select. listFilterRow.phone.test.tsx holds what
 * every list's row keeps (no sideways scroll, the search's floor from 640 px).
 *
 * The page is opened in the real application frame, as in listFilterRow.phone.test.tsx, so the
 * shell's own padding counts in what fits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../api/index.ts';
import { box, one, open } from '../../appFrame.test-support.tsx';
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

const middle = (element: Element) => box(element).top + box(element).height / 2;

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

describe("the Apps list's filter row on a phone", () => {
  it('puts the type select on the line after the search, with refresh and Create app where they fit', async () => {
    await setPageWidth(375);
    const screen = await open('/apps');
    await expect.element(screen.getByText('Clock 1')).toBeInTheDocument();
    const search = () => one('[data-testid="apps-search"]').closest('.tx-search') ?? document.body;
    const type = () => one('select[data-testid="apps-type"]');
    const create = () => one('[data-testid="apps-create"]');

    for (const width of [375, 390, 430, 639]) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => document.documentElement.scrollWidth, { message: `the page's width ${at}` })
        .toBeLessThanOrEqual(width);
      expect(box(type()).top, `the select under the search ${at}`).toBeGreaterThan(
        box(search()).bottom,
      );
      expect(middle(create()), `Create app on the select's line ${at}`).toBeCloseTo(
        middle(type()),
        0,
      );
    }

    // Too narrow for the three: the end group takes the next line, all of it in view.
    await setPageWidth(320);
    await expect
      .poll(() => box(create()).top, { message: 'Create app at 320 px' })
      .toBeGreaterThan(box(type()).bottom);
    expect(box(create()).right).toBeLessThanOrEqual(320);
  });
});

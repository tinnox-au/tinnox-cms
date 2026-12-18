/**
 * The Add screen wizard's canvas size at phone width, which the page scans (pages.a11y.test.tsx)
 * open but do not measure: width and height are a pair and stay side by side down to 320 px, as
 * the content rectangle's fields do (wizard.css), instead of stacking with half of each line
 * empty.
 *
 * The wizard is opened in the real application frame, as in phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../../api/index.ts';
import { box, open } from '../../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../../pageScans.test-support.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { setPageWidth } from '../../../testFrame.test-support.ts';
import '../../../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('../../../api/index.ts', () => {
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

describe('Add screen: canvas size', () => {
  for (const width of PHONE_WIDTHS) {
    it(`keeps width and height side by side at ${String(width)} px`, async () => {
      await setPageWidth(width);
      const screen = await open('/screens/new');
      const across = screen.getByTestId('screen-wizard-width');
      const down = screen.getByTestId('screen-wizard-height');
      await expect.element(down).toBeInTheDocument();
      expect(Math.round(box(down.element()).top)).toBe(Math.round(box(across.element()).top));
      expect(box(across.element()).right).toBeLessThanOrEqual(box(down.element()).left);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    });
  }
});

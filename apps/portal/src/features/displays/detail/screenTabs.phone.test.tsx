/**
 * The screen page's eight settings tabs at phone width, which the page scans
 * (pages.a11y.test.tsx) open but do not measure. Wrapped onto three rows, the selection's
 * underline sat on one row and the hairline under another; in a narrow card the tabs are one
 * row that scrolls sideways in its own strip (styles/controls.css):
 *
 * - every tab is on one row, and the strip, not the page, is what scrolls, with its scrollbar
 *   left visible (FCU-04);
 * - a page opened on a later tab (`?tab=alerts`) shows that tab inside the strip;
 * - the arrow keys still move along the tabs and bring the next one into view.
 *
 * Beside the tabs, one check of the header: Mute leaves room for "Unsaved changes".
 *
 * From a tablet the card has room and the tabs keep to one row that does not scroll.
 * The page is opened in the real application frame, as in phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { api, apiClient } from '../../../api/index.ts';
import { box, one, open } from '../../../appFrame.test-support.tsx';
import { display } from '../../../dialogScans.test-support.tsx';
import { ID } from '../../../lib/mediaLibrary.test-support.ts';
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

async function openTabs(at: string): Promise<HTMLElement> {
  const screen = await open(at);
  const list = screen.getByRole('tablist', { name: 'Screen settings' });
  await expect.element(list).toBeInTheDocument();
  return list.element() as HTMLElement;
}

const tabsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[role="tab"]')];

/** The tab lies inside the strip's visible box (a pixel of rounding allowed). */
const inView = (list: HTMLElement, tab: HTMLElement) =>
  box(tab).left >= box(list).left - 1 && box(tab).right <= box(list).right + 1;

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

describe('screen settings tabs on a phone', () => {
  for (const width of PHONE_WIDTHS) {
    it(`are one row that scrolls in its own strip at ${String(width)} px`, async () => {
      await setPageWidth(width);
      const list = await openTabs(`/screens/${ID(1)}?tab=alerts`);
      const tabs = tabsOf(list);
      expect(tabs).toHaveLength(8);

      const rows = new Set(tabs.map((tab) => Math.round(box(tab).top)));
      expect(rows.size, 'every tab on one row').toBe(1);
      expect(list.scrollWidth, 'the strip has more than it shows').toBeGreaterThan(
        list.clientWidth,
      );
      const style = getComputedStyle(list);
      expect(style.overflowX).toBe('auto');
      expect(style.scrollbarWidth, 'the scrollbar is not hidden (FCU-04)').not.toBe('none');
      expect(
        document.documentElement.scrollWidth,
        'the page does not scroll sideways',
      ).toBeLessThanOrEqual(width);

      // Opened on Alerts, the seventh tab: the strip has scrolled to show it.
      const alerts = tabs[6];
      if (alerts === undefined) throw new Error('no Alerts tab');
      expect(alerts).toHaveAttribute('aria-selected', 'true');
      expect(list.scrollLeft, 'scrolled along to the selected tab').toBeGreaterThan(0);
      expect(inView(list, alerts), 'Alerts is inside the strip').toBe(true);

      // The arrow keys move along the row, and the tab they reach is scrolled into view.
      await userEvent.type(page.getByRole('tab', { name: 'Alerts' }), '{End}');
      const advanced = tabs[7];
      if (advanced === undefined) throw new Error('no Advanced tab');
      await expect.element(advanced).toHaveFocus();
      expect(advanced).toHaveAttribute('aria-disabled', 'true');
      expect(advanced).toHaveAccessibleName('Advanced . Planned. Not available yet.');
      expect(one('.tx-tab__note', advanced)).toHaveTextContent('Planned');
      await expect.poll(() => inView(list, advanced), { message: 'Advanced in view' }).toBe(true);
      await userEvent.type(page.getByRole('tab', { name: /^Advanced/ }), '{Home}');
      const overview = tabs[0];
      if (overview === undefined) throw new Error('no Overview tab');
      await expect.element(overview).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => inView(list, overview), { message: 'Overview in view' }).toBe(true);
    });
  }

  it('leaves room in the header for "Unsaved changes" beside Mute at 320 px', async () => {
    vi.mocked(api.getDisplay).mockResolvedValue(
      display(1, { name: 'Lobby', sound: { muted: false, volume: 50 } }),
    );
    await setPageWidth(320);
    await openTabs(`/screens/${ID(1)}`);
    await userEvent.type(page.getByTestId('screen-detail-name'), ' hall');
    const unsaved = page.getByTestId('screen-detail-unsaved');
    await expect.element(unsaved).toBeVisible();
    const status = one('.tx-page-header__status');
    expect(status.scrollWidth, '"Unsaved changes" is not cut').toBeLessThanOrEqual(
      status.clientWidth,
    );
    await expect.element(page.getByRole('button', { name: 'Mute this screen' })).toBeVisible();
    // Its icon alone is drawn; its name stays.
    await expect.element(page.getByRole('link', { name: 'Playback report' })).toBeVisible();
  });

  it('keep to one row that does not scroll on a tablet', async () => {
    await setPageWidth(820, 1180);
    const list = await openTabs(`/screens/${ID(1)}`);
    const rows = new Set(tabsOf(list).map((tab) => Math.round(box(tab).top)));
    expect(rows.size).toBe(1);
    expect(getComputedStyle(list).overflowX).toBe('visible');
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  });
});

/**
 * Keyboard focus is never hidden under the sticky page header (WCAG 2.4.11), measured in the real
 * application frame: the page scrolls a control that takes focus clear of the header as tall as
 * it is drawn, and of the strip of a newer build above it, while focus in the parts that stick
 * (the header itself, the sidebar) moves the page nowhere. The notice of a failed save comes into
 * view below the header in the same way, while focus stays on Save in it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { ApiRequestError } from '../api/client.ts';
import { api, apiClient } from '../api/index.ts';
import { box, one, openPage } from '../appFrame.test-support.tsx';
import { ID } from '../lib/mediaLibrary.test-support.ts';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import type { PagePath } from '../routes.manifest.ts';
import { sessionFor } from '../session/session.test-support.tsx';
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

/** The room of the focus ring outside a control (`--focus-ring`). */
const RING = 4;
const CONTROLS = 'a[href], button:not(:disabled), input:not(:disabled), select, textarea';

const FRAME = { width: window.innerWidth, height: window.innerHeight };

/** The controls of `within` that are drawn, in document order. */
const controls = (within: HTMLElement) =>
  [...within.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (control) => control.checkVisibility() && box(control).height > 1,
  );

const nameOf = ({ tagName, className, dataset, textContent }: HTMLElement) =>
  [tagName, className, dataset.testid, textContent].join(' ');

/** Focuses `control` from where its top edge is at `top`; false when the page cannot scroll so far. */
function focusFrom(control: HTMLElement, top: number): boolean {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  window.scrollTo(0, window.scrollY + box(control).top - top);
  if (Math.abs(box(control).top - top) > 1) return false;
  control.focus();
  return true;
}

const PATHS = ['/layouts/:id', '/playlists'] as const satisfies readonly PagePath[];

beforeEach(() => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
});

describe.each(PATHS)('focus on %s', (path) => {
  it.each([1280, 320])('is never hidden under the header at %d px', async (width) => {
    // Low, so both pages scroll, and made longer so every control can be above the screen.
    await setPageWidth(width, 500);
    await openPage(path);
    const main = one('#main');
    main.style.paddingBlockEnd = '1000px';
    const header = one('.tx-page-header');

    let tried = 0;
    for (const control of controls(main)) {
      for (const top of [-200, 10]) {
        if (!focusFrom(control, top)) continue;
        tried += 1;
        expect(
          box(control).top,
          `${nameOf(control)} from ${String(top)} px`,
        ).toBeGreaterThanOrEqual(box(header).bottom + RING);
      }
    }
    expect(tried).toBeGreaterThan(5);

    // Below the strip of a newer build too, whose height reaches the page the same way.
    document.documentElement.style.setProperty('--tx-notice-h', '100px');
    try {
      const last = controls(main).at(-1);
      if (last === undefined) throw new Error('no control');
      expect(focusFrom(last, 10)).toBe(true);
      expect(box(last).top).toBeGreaterThanOrEqual(100 + box(header).height + RING);
    } finally {
      document.documentElement.style.removeProperty('--tx-notice-h');
    }
  });

  it.each([1280, 320])(
    'in the header or the sidebar does not scroll the page at %d px',
    async (width) => {
      await setPageWidth(width, 500);
      await openPage(path);
      one('#main').style.paddingBlockEnd = '1000px';
      window.scrollTo(0, 400);
      const sticky = [
        ...controls(one('.tx-page-header')),
        ...(width === 1280 ? controls(one('.tx-sidebar')) : []),
      ];
      expect(sticky.length).toBeGreaterThan(1);
      for (const control of sticky) {
        control.focus();
        expect(document.activeElement).toBe(control);
        expect(window.scrollY, nameOf(control)).toBe(400);
      }
    },
  );
});

it('the header scrolls away on a small, short window, as at 200 % zoom on a laptop', async () => {
  await setPageWidth(640, 400);
  await openPage('/layouts/:id');
  window.scrollTo(0, 400);
  expect(box(one('.tx-page-header')).bottom).toBeLessThanOrEqual(0);
  // And stays where there is room for it.
  await setPageWidth(640, 700);
  window.scrollTo(0, 400);
  expect(box(one('.tx-page-header')).top).toBe(0);
});

it('focus is never hidden under a toast', async () => {
  await setPageWidth(1280, 500);
  const screen = await openPage('/layouts/:id');
  const stored = await api.getLayout(ID(1));
  vi.mocked(api.replaceLayout).mockResolvedValue({ ...stored, name: 'Lobby' });
  await screen.getByTestId('layout-name').fill('Lobby');
  await screen.getByTestId('layout-save').click();
  await expect.poll(() => one('.tx-toasts').textContent).toContain('Layout saved');
  const field = screen.getByTestId('layout-zone-0-bottom').element();
  if (!(field instanceof HTMLElement)) throw new Error('no field');
  expect(focusFrom(field, 440)).toBe(true);
  expect(box(field).bottom).toBeLessThanOrEqual(box(one('.tx-toast')).top);
});

describe('a failed save of a layout, read far down the page', () => {
  it.each([1280, 320])('shows its notice below the header at %d px', async (width) => {
    await setPageWidth(width, 500);
    const screen = await openPage('/layouts/:id');
    const lost = () =>
      Promise.reject(
        new ApiRequestError({
          status: 500,
          code: 'internal_error',
          message: 'Lost.',
          fromApi: true,
        }),
      );
    const save = screen.getByTestId('layout-save');
    // An earlier save went through: its "Layout saved" must not stand beside the failure.
    const stored = await api.getLayout(ID(1));
    vi.mocked(api.replaceLayout)
      .mockImplementation(lost)
      .mockResolvedValueOnce({ ...stored, name: 'Lobby' });
    await screen.getByTestId('layout-name').fill('Lobby');
    await save.click();
    const toasts = one('.tx-toasts');
    await expect.poll(() => toasts.textContent).toContain('Layout saved');

    await screen.getByTestId('layout-name').fill('Lobby wall');
    // Twice: the second press fails the same way, and must not pass in silence.
    for (const press of [1, 2]) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      expect(window.scrollY).toBeGreaterThan(300);
      await save.click();
      await expect.poll(() => vi.mocked(api.replaceLayout).mock.calls.length).toBe(press + 1);
      const notice = screen.getByRole('alert');
      await expect.element(notice).toMatchTextContent(/The save could not be confirmed/);
      await expect
        .poll(() => box(notice.element()).top)
        .toBeGreaterThanOrEqual(box(one('.tx-page-header')).bottom);
      await expect.element(notice).toBeInViewport({ ratio: 1 });
      await expect.element(save).toHaveFocus();
      expect(toasts.textContent).not.toContain('Layout saved');
    }
  });
});

/**
 * The page header on a phone (design-system.md, section 4), measured in the real application
 * frame, as in features/phoneLayout.phone.test.tsx:
 *
 * - Two lines at most: the menu button, the title and the global controls (account, push) on
 *   the first, all centred on the title, whether a subtitle follows it or a back link sits
 *   above it; the page's actions on the second. The organisation capsule is hidden and the
 *   account menu's heading names the organisation.
 * - A plain page's title wraps instead of being cut, and keeps its words whole on the
 *   narrowest phone; an editor's title (the object's name) takes up to two lines, then ends
 *   with an ellipsis, its whole name in `title`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { api, apiClient } from '../api/index.ts';
import { box, one, open } from '../appFrame.test-support.tsx';
import { ID, media } from '../lib/mediaLibrary.test-support.ts';
import { PAGE_SCANS, serveOrganisation } from '../pageScans.test-support.tsx';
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

/** The narrowest phone the portal supports, and a common one. */
const PHONE_WIDTHS = [320, 390] as const;

const middle = (element: Element) => box(element).top + box(element).height / 2;

/** The header's parts, once the page's title is drawn. */
function header() {
  return {
    menu: one('.tx-page-header__menu'),
    title: one('.tx-page-header__title'),
    account: one('[data-testid="account-menu"]'),
  };
}

/** How many lines of its own line height the element takes. */
function lines(element: HTMLElement): number {
  return Math.round(box(element).height / parseFloat(getComputedStyle(element).lineHeight));
}

/** The title is not cut: nothing of it is clipped on either axis. */
function whole(title: HTMLElement): boolean {
  return title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight;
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

describe('the page header on a phone', () => {
  it.each([
    ['/schedules/:id', 'schedule-name'],
    ['/playlists/:id', 'playlist-editor-name'],
    ['/layouts/:id', 'layout-name'],
    ['/apps/:id', 'app-editor-name'],
  ] as const)('keeps draft names out of the page announcement on %s', async (path, field) => {
    await setPageWidth(PHONE_WIDTHS[1], 800);
    const screen = await open(PAGE_SCANS[path].at);
    const name = screen.getByTestId(field);
    await expect.element(name).toBeInTheDocument();
    const title = header().title.textContent;
    const announcement = screen.getByRole('status').filter({ hasText: title });
    await expect.element(announcement).toBeInTheDocument();
    await name.fill('New title');
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'New title' }))
      .toBeVisible();
    await expect.element(announcement).toBeInTheDocument();
  });

  it('announces a new name once it is saved, not when the save fails', async () => {
    await setPageWidth(PHONE_WIDTHS[1], 800);
    const screen = await open(PAGE_SCANS['/playlists/:id'].at);
    const name = screen.getByTestId('playlist-editor-name');
    await expect.element(name).toBeInTheDocument();
    const old = header().title.textContent;
    const announced = (title: string) => screen.getByRole('status').filter({ hasText: title });
    const saved = await api.getPlaylist(ID(1));
    vi.mocked(api.replacePlaylist).mockRejectedValueOnce(new Error('Down'));
    await name.fill('New title');
    await screen.getByTestId('playlist-editor-save').click();
    await expect.element(screen.getByText('The draft was not saved')).toBeVisible();
    await expect.element(announced(old)).toBeInTheDocument();
    expect(announced('New title').elements()).toHaveLength(0);
    vi.mocked(api.replacePlaylist).mockResolvedValue({ ...saved, name: 'New title' });
    await screen.getByTestId('playlist-editor-save').click();
    await expect.element(announced('New title')).toBeInTheDocument();
  });

  it('Dashboard: the menu, the title and the global controls share the title line; the actions take the second', async () => {
    await setPageWidth(PHONE_WIDTHS[0], 800);
    const screen = await open('/dashboard');
    await expect.element(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    const push = screen.getByTestId('push-button');
    await expect.element(push).toBeInTheDocument();
    const actions = one('.tx-page-header__actions');

    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width, 800);
      const at = `at ${String(width)} px`;
      const { menu, title, account } = header();
      // Centred on the title, not on the title and its subtitle together.
      await expect
        .poll(() => middle(menu), { message: `the menu button on the title ${at}` })
        .toBeCloseTo(middle(title), 0);
      expect(middle(account), `the account button on the title ${at}`).toBeCloseTo(
        middle(title),
        0,
      );
      expect(middle(push.element()), `the push button on the title ${at}`).toBeCloseTo(
        middle(title),
        0,
      );
      expect(box(account).left, `the account button after the title ${at}`).toBeGreaterThan(
        box(title).right,
      );
      expect(box(actions).top, `the actions under the first line ${at}`).toBeGreaterThanOrEqual(
        Math.max(box(title).bottom, box(account).bottom, box(push.element()).bottom),
      );
      expect(whole(title), `the title is not cut ${at}`).toBe(true);
      expect(getComputedStyle(one('.tx-org-label')).display, `the capsule ${at}`).toBe('none');
    }
  });

  it('Emergency messages: the title wraps whole on the narrowest phone, in two lines at most', async () => {
    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width, 800);
      const screen = await open('/emergency');
      await expect
        .element(screen.getByRole('heading', { name: 'Emergency messages', level: 1 }))
        .toBeInTheDocument();
      const at = `at ${String(width)} px`;
      const { title, account } = header();
      expect(whole(title), `the title is not cut ${at}`).toBe(true);
      // Four lines would mean a word broken in two ("Emergen", "cy").
      expect(lines(title), `the title's lines ${at}`).toBeLessThanOrEqual(2);
      // The header's whole 8 px gap, which the hidden organisation capsule must not take.
      expect(
        box(account).left - box(title).right,
        `the gap between the title and the controls ${at}`,
      ).toBeGreaterThanOrEqual(8);
      await cleanup();
    }
  });

  it('Settings > Tags: with a back link above the title, the menu button lines up with the title', async () => {
    await setPageWidth(PHONE_WIDTHS[0], 800);
    const screen = await open('/settings/tags');
    await expect.element(screen.getByRole('heading', { name: 'Tags' })).toBeInTheDocument();
    const back = one('.tx-page-header__back');
    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width, 800);
      const at = `at ${String(width)} px`;
      const { menu, title, account } = header();
      await expect
        .poll(() => middle(menu), { message: `the menu button on the title ${at}` })
        .toBeCloseTo(middle(title), 0);
      expect(middle(account), `the account button on the title ${at}`).toBeCloseTo(
        middle(title),
        0,
      );
      expect(box(back).bottom, `the back link above the title ${at}`).toBeLessThanOrEqual(
        box(title).top,
      );
      // The back link starts on the title's edge, after the menu button.
      expect(box(back).left).toBeGreaterThan(box(menu).right);
    }
  });

  it("Media editor: the object's name takes two lines rather than being cut on the narrowest phone", async () => {
    await setPageWidth(PHONE_WIDTHS[0], 800);
    const screen = await open(PAGE_SCANS['/media/:id'].at);
    await expect
      .element(screen.getByRole('heading', { name: 'Breakfast menu', level: 1 }))
      .toBeInTheDocument();
    const { menu, title, account } = header();
    await expect.poll(() => whole(title), { message: 'the name is not cut' }).toBe(true);
    expect(lines(title)).toBeLessThanOrEqual(2);
    expect(middle(menu), 'the menu button on the title').toBeCloseTo(middle(title), 0);
    expect(middle(account), 'the account button on the title').toBeCloseTo(middle(title), 0);
    expect(box(one('.tx-page-header__actions')).top).toBeGreaterThanOrEqual(box(title).bottom);
  });

  it('Media editor: a name too long for two lines ends with an ellipsis after two, and keeps the whole in its title', async () => {
    const name = 'Breakfast menu for the lobby screens, weekdays from seven until eleven';
    vi.mocked(api.getMedia).mockResolvedValue(media(1, 'image', { name }));
    await setPageWidth(PHONE_WIDTHS[0], 800);
    const screen = await open(`/media/${ID(1)}`);
    await expect.element(screen.getByRole('heading', { name, level: 1 })).toBeInTheDocument();
    const { title } = header();
    await expect.poll(() => lines(title), { message: "the name's lines" }).toBe(2);
    expect(title.scrollHeight, 'the rest of the name is clipped').toBeGreaterThan(
      title.clientHeight,
    );
    expect(title.getAttribute('title')).toBe(name);
  });

  it("the account menu's heading names the organisation, which the phone header does not show", async () => {
    await setPageWidth(PHONE_WIDTHS[0], 800);
    const screen = await open('/dashboard');
    await expect.element(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    await screen.getByTestId('account-menu').click();
    const menu = screen.getByRole('menu');
    await expect.element(menu.getByText(/Test organisation/)).toBeVisible();
    const meta = one('.tx-account-card__meta');
    expect(box(meta).right, 'the heading fits the phone').toBeLessThanOrEqual(
      document.body.getBoundingClientRect().width,
    );
  });
});

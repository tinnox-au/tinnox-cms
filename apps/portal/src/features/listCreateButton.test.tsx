/**
 * A list page shows its create button only once its list is known. While the list loads, the
 * page draws the filter row and a busy table; an empty answer then replaces that layout with the
 * empty state and its own, larger button. A button drawn in the filter row during the load is
 * taken away with it: whoever had focused it (a keyboard user, or the e2e test "a Clock is
 * created by keyboard", which failed this way on 19 December 2026) presses Enter on nothing, and
 * focus falls back to the page.
 *
 * Each page is opened in the real application frame with its list request held open, then
 * answered with an empty list.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup } from 'vitest-browser-react';
import { api, apiClient } from '../api/index.ts';
import { open } from '../appFrame.test-support.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { sessionFor } from '../session/session.test-support.tsx';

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

/** Holds `endpoint`'s answer back; the function returned answers it with an empty list. */
function holdOpen<T>(endpoint: Mock<(...args: never[]) => Promise<T[]>>): () => void {
  let answer: (value: T[]) => void = () => undefined;
  endpoint.mockReturnValue(
    new Promise<T[]>((resolve) => {
      answer = resolve;
    }),
  );
  return () => {
    answer([]);
  };
}

const PAGES = [
  { path: '/apps', button: 'apps-create', hold: () => holdOpen(vi.mocked(api.listApps)) },
  { path: '/layouts', button: 'layouts-create', hold: () => holdOpen(vi.mocked(api.listLayouts)) },
  {
    path: '/playlists',
    button: 'playlists-new',
    hold: () => holdOpen(vi.mocked(api.listPlaylists)),
  },
  {
    path: '/schedules',
    button: 'schedules-create',
    hold: () => holdOpen(vi.mocked(api.listSchedules)),
  },
  { path: '/screens', button: 'screens-add', hold: () => holdOpen(vi.mocked(api.listDisplays)) },
  {
    path: '/media/web-pages',
    button: 'web-pages-add',
    hold: () => holdOpen(vi.mocked(api.listWebPages)),
  },
  {
    path: '/settings/tags',
    button: 'settings-tags-new',
    hold: () => holdOpen(vi.mocked(api.listTags)),
  },
  {
    path: '/settings/alerts',
    button: 'settings-alerts-add',
    hold: () => holdOpen(vi.mocked(api.listAlertRecipients)),
  },
] as const;

beforeEach(() => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(
    sessionFor('owner', {
      features: {
        webPages: true,
        wayfinding: false,
        directory: true,
        manifestV8: true,
        manifestV9: false,
      },
    }),
  );
});

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('a list page shows its create button only once its list is known', () => {
  it.each(PAGES)('$path', async ({ path, button, hold }) => {
    const answerEmpty = hold();
    const screen = await open(path);

    // The loading layout is on screen: its table says it is busy, and no create button is drawn.
    await expect.element(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId(button).elements()).toHaveLength(0);

    answerEmpty();
    // The empty state's button is the only one, and the first the page ever drew.
    await expect.element(screen.getByTestId(button)).toBeVisible();
    expect(screen.getByTestId(button).elements()).toHaveLength(1);
  });
});

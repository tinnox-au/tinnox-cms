import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup } from 'vitest-browser-react';
import { api, apiClient } from '../../api/index.ts';
import { openPage } from '../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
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

beforeEach(() => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

it('names the layout zone link with the current playlist name', async () => {
  // The saved layout calls playlist 8 “Menu”, but the current list calls it “Playlist 8”.
  const screen = await openPage('/layouts/:id');
  await expect
    .element(screen.getByTestId('layout-zone-0-open'))
    .toHaveAccessibleName('Open playlist Playlist 8, in a new tab');
});

it.each([
  ['/layouts/:id', 'layout-name'],
  ['/schedules/:id', 'schedule-name'],
] as const)(
  'on %s a playlist opens in a new tab, and what was changed there shows on the return',
  async (path, name) => {
    const screen = await openPage(path);
    await screen.getByTestId(name).fill('Not saved');
    const link = screen.getByRole('link', { name: /^Open playlist/ }).first();
    await expect.element(link).toHaveAttribute('target', '_blank');

    const lists = await api.listPlaylists();
    vi.mocked(api.listPlaylists).mockResolvedValue(
      lists.map((playlist) => ({ ...playlist, name: `${playlist.name} renamed` })),
    );
    window.dispatchEvent(new Event('focus'));
    await expect
      .element(screen.getByRole('option', { name: `${lists[0]!.name} renamed` }).first())
      .toBeInTheDocument();
    await expect.element(screen.getByTestId(name)).toHaveValue('Not saved');
  },
);

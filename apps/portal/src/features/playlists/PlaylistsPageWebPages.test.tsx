import type { PlaylistDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { PlaylistsPage } from './PlaylistsPage.tsx';

const { listPlaylists, duplicatePlaylist } = vi.hoisted(() => ({
  listPlaylists: vi.fn<() => Promise<PortalPlaylistSummary[]>>(),
  duplicatePlaylist: vi.fn<(id: string) => Promise<PlaylistDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listPlaylists, duplicatePlaylist } }));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const T = '2026-12-13T03:00:00.000Z';
const FOYER: PortalPlaylistSummary = {
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  itemCount: 1,
  totalDurationMs: 60_000,
  kinds: ['app'],
  holdsWebPage: true,
  previewMediaIds: [],
  previewFit: null,
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

async function renderPage() {
  return render(
    <AuthenticatedProvider
      session={sessionFor('editor', {
        features: {
          webPages: false,
          wayfinding: false,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
      })}
    >
      <ToastProvider>
        <PushContext value={PUSH}>
          <MemoryRouter initialEntries={['/playlists']}>
            <PlaylistsPage />
          </MemoryRouter>
        </PushContext>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('PlaylistsPage: duplicating a playlist that holds a web page (CMS-18)', () => {
  it('shows the server’s refusal plainly while web pages are switched off', async () => {
    // `POST /api/playlists/:id/duplicate` answers 409 `conflict` for such a playlist (9.3).
    const sentence =
      'This playlist holds a web page, and web pages are not switched on for this organisation, so it cannot be copied. Ask TINNOX to turn them on.';
    listPlaylists.mockResolvedValue([FOYER]);
    duplicatePlaylist.mockRejectedValue(
      new ApiRequestError({ status: 409, fromApi: true, code: 'conflict', message: sentence }),
    );
    const screen = await renderPage();
    await screen.getByRole('button', { name: 'Actions for Foyer loop' }).click();
    await screen.getByRole('menuitem', { name: 'Duplicate' }).click();
    expect(duplicatePlaylist).toHaveBeenCalledWith(FOYER.id);
    const notice = screen.getByRole('alert').filter({ hasText: '“Foyer loop” was not duplicated' });
    await expect.element(notice).toBeVisible();
    await expect.element(notice.getByText(sentence, { exact: false })).toBeVisible();
    // A refusal, not a lost answer: nothing says a copy may exist.
    expect(notice.getByText(/could not be confirmed/).query()).toBeNull();
  });
});

describe('PlaylistsPage: duplicating a playlist', () => {
  it('lists the copy and says what it is called', async () => {
    const copy: PortalPlaylistSummary = { ...FOYER, id: ID(8), name: 'Copy of Foyer loop' };
    listPlaylists.mockResolvedValue([FOYER]);
    duplicatePlaylist.mockImplementation(() => {
      listPlaylists.mockResolvedValue([FOYER, copy]);
      return Promise.resolve({
        id: copy.id,
        name: copy.name,
        description: null,
        transition: 'cut',
        shuffle: false,
        items: [],
        createdAt: T,
        updatedAt: T,
      });
    });
    const screen = await renderPage();
    await screen.getByRole('button', { name: 'Actions for Foyer loop' }).click();
    await screen.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect.element(screen.getByText('Duplicated as “Copy of Foyer loop”')).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Open copy' })).toBeVisible();
    await expect.element(screen.getByTestId(`playlists-row-${copy.id}`)).toBeVisible();
    expect(duplicatePlaylist).toHaveBeenCalledExactlyOnceWith(FOYER.id);
  });
});

import type { AppDto, MediaListResponse, Role, WebPageDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { PortalPlaylistDto } from '../../../api/webPageContract.ts';
import { ID, webPage } from '../../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';

const { listMedia, listApps, listWebPages, listTags, listFolders } = vi.hoisted(() => ({
  listMedia: vi.fn<() => Promise<MediaListResponse>>(),
  listApps: vi.fn<() => Promise<AppDto[]>>(),
  listWebPages: vi.fn<() => Promise<WebPageDto[]>>(),
  listTags: vi.fn<() => Promise<[]>>(),
  listFolders: vi.fn<() => Promise<[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({
  api: { listMedia, listApps, listWebPages, listTags, listFolders },
}));
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-13T03:00:00.000Z';
const BOARD = webPage(5, { name: 'Sales board' });
const MENU = webPage(6, { name: 'Menu board' });

const PLAYLIST: PortalPlaylistDto = {
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  items: [{ id: ID(3), position: 0, appId: BOARD.id, durationMs: 90_000, webPage: BOARD }],
  transition: 'cut',
  shuffle: false,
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

async function renderEditor(on: boolean, role: Role = 'editor') {
  listMedia.mockResolvedValue({ items: [], storage: { usedBytes: 0, limitBytes: 1_000_000 } });
  listApps.mockResolvedValue([]);
  listWebPages.mockResolvedValue([BOARD, MENU]);
  listTags.mockResolvedValue([]);
  listFolders.mockResolvedValue([]);
  const router = createMemoryRouter(
    [{ path: '/playlists/:id', element: <PlaylistEditor initial={PLAYLIST} /> }],
    { initialEntries: [`/playlists/${PLAYLIST.id}`] },
  );
  return render(
    <AuthenticatedProvider session={sessionFor(role, { features: { webPages: on } })}>
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('PlaylistEditor: a web page item (CMS-18)', () => {
  it('with the switch off offers no web page, and keeps an existing web item editable', async () => {
    const screen = await renderEditor(false);
    const tile = screen.getByTestId('playlist-editor-item');
    await expect.element(tile).toHaveAttribute('data-web-page-id', BOARD.id);
    await expect.element(tile.getByText('Web page · page-5.example.org')).toBeVisible();
    const duration = tile.getByTestId('playlist-editor-item-duration');
    await expect.element(duration).toHaveValue('90');
    await expect.element(duration).toBeEnabled();
    await duration.fill('120');
    await expect.element(duration).toHaveValue('120');
    // No fit for a web page.
    await expect.element(tile.getByTestId('playlist-editor-item-fit')).not.toBeInTheDocument();

    await expect.element(screen.getByTestId('playlist-editor-library')).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: 'Web pages', exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId('playlist-editor-library-web-page'))
      .not.toBeInTheDocument();
    expect(listWebPages).not.toHaveBeenCalled();
  });

  it('with the switch on offers the organisation’s web pages in the library', async () => {
    const screen = await renderEditor(true);
    await expect
      .element(screen.getByTestId('playlist-editor-library-web-page').nth(1))
      .toHaveAttribute('data-web-page-id', MENU.id);
    await expect
      .element(screen.getByRole('button', { name: 'Web pages', exact: true }))
      .toBeVisible();
    expect(listWebPages).toHaveBeenCalled();
  });
});

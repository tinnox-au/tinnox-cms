import type {
  AppDto,
  MediaListResponse,
  PlaylistDto,
  PlaylistInput,
  WayfindingAppDto,
  WebPageDto,
} from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { StoredVersion } from '../../../api/endpoints.ts';
import { ID } from '../../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';

const { listMedia, listApps, listWebPages, listTags, listFolders, replacePlaylist } = vi.hoisted(
  () => ({
    listMedia: vi.fn<() => Promise<MediaListResponse>>(),
    listApps: vi.fn<() => Promise<AppDto[]>>(),
    listWebPages: vi.fn<() => Promise<WebPageDto[]>>(),
    listTags: vi.fn<() => Promise<[]>>(),
    listFolders: vi.fn<() => Promise<[]>>(),
    replacePlaylist: vi.fn<(from: StoredVersion, body: PlaylistInput) => Promise<PlaylistDto>>(),
  }),
);
vi.mock('../../../api/index.ts', () => ({
  api: { listMedia, listApps, listWebPages, listTags, listFolders, replacePlaylist },
}));
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-13T03:00:00.000Z';
const MAP: WayfindingAppDto = {
  id: ID(5),
  name: 'Foyer map',
  description: null,
  mapId: ID(8),
  hereRef: 'entrance',
  facingDegrees: 90,
  categories: [],
  linkId: null,
  usageCount: 1,
  createdAt: T,
  updatedAt: T,
};

const PLAYLIST: PlaylistDto = {
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  items: [{ id: ID(3), position: 0, appId: MAP.id, durationMs: 45_000, wayfindingApp: MAP }],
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

async function renderEditor() {
  listMedia.mockResolvedValue({ items: [], storage: { usedBytes: 0, limitBytes: 1_000_000 } });
  listApps.mockResolvedValue([]);
  listWebPages.mockResolvedValue([]);
  listTags.mockResolvedValue([]);
  listFolders.mockResolvedValue([]);
  const router = createMemoryRouter(
    [{ path: '/playlists/:id', element: <PlaylistEditor initial={PLAYLIST} /> }],
    { initialEntries: [`/playlists/${PLAYLIST.id}`] },
  );
  return render(
    <AuthenticatedProvider
      session={sessionFor('editor', {
        features: { webPages: false, wayfinding: false, directory: false },
      })}
    >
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

describe('PlaylistEditor: a map item', () => {
  it('shows the map by its name and as a Map, lets its time change and removes it', async () => {
    const screen = await renderEditor();
    const tile = screen.getByTestId('playlist-editor-item');
    await expect.element(tile).toHaveAttribute('data-wayfinding-app-id', MAP.id);
    await expect.element(tile.getByText('Foyer map')).toBeVisible();
    await expect.element(tile.getByText('Map', { exact: true })).toBeVisible();
    // The icon is decoration, as an app's and a web page's: the line beside it says "Map" once.
    expect(tile.getByRole('img').elements()).toHaveLength(0);
    // Nothing of the app but its name.
    await expect.element(tile.getByText('entrance')).not.toBeInTheDocument();
    const duration = tile.getByTestId('playlist-editor-item-duration');
    await expect.element(duration).toHaveValue('45');
    await duration.fill('60');
    await expect.element(duration).toHaveValue('60');
    // No fit for a map.
    await expect.element(tile.getByTestId('playlist-editor-item-fit')).not.toBeInTheDocument();

    await tile.getByTestId('playlist-editor-item-remove').click();
    await expect.element(screen.getByTestId('playlist-editor-item')).not.toBeInTheDocument();
  });
});

import type {
  AppDto,
  Role,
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
import { ID, webPage } from '../../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';

const {
  listMedia,
  listApps,
  listWebPages,
  listWayfindingApps,
  listTags,
  listFolders,
  replacePlaylist,
} = vi.hoisted(() => ({
  listWayfindingApps: vi.fn<() => Promise<WayfindingAppDto[]>>(),
  listMedia: vi.fn<() => Promise<MediaListResponse>>(),
  listApps: vi.fn<() => Promise<AppDto[]>>(),
  listWebPages: vi.fn<() => Promise<WebPageDto[]>>(),
  listTags: vi.fn<() => Promise<[]>>(),
  listFolders: vi.fn<() => Promise<[]>>(),
  replacePlaylist: vi.fn<(from: StoredVersion, body: PlaylistInput) => Promise<PlaylistDto>>(),
}));
vi.mock('../../../api/index.ts', () => ({
  api: {
    listMedia,
    listApps,
    listWebPages,
    listWayfindingApps,
    listTags,
    listFolders,
    replacePlaylist,
  },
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
  touch: null,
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

async function renderEditor(
  wayfinding = false,
  offered: WayfindingAppDto[] = [],
  initial: PlaylistDto = PLAYLIST,
  role: Role = 'editor',
) {
  listMedia.mockResolvedValue({ items: [], storage: { usedBytes: 0, limitBytes: 1_000_000 } });
  listApps.mockResolvedValue([]);
  listWebPages.mockResolvedValue([]);
  listWayfindingApps.mockResolvedValue(offered);
  listTags.mockResolvedValue([]);
  listFolders.mockResolvedValue([]);
  const router = createMemoryRouter(
    [{ path: '/playlists/:id', element: <PlaylistEditor initial={initial} /> }],
    { initialEntries: [`/playlists/${PLAYLIST.id}`] },
  );
  return render(
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: false,
          wayfinding,
          directory: false,
          manifestV8: false,
          manifestV9: false,
        },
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
    await expect.element(tile.getByText('Wayfinding app', { exact: true })).toBeVisible();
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

const OFFERED: WayfindingAppDto = { ...MAP, id: ID(6), name: 'Lobby map', usageCount: 0 };

describe('PlaylistEditor: adding a map from the library (CMS-117, step 3.4)', () => {
  it('with wayfinding switched off offers no map, and keeps the map already in the playlist editable', async () => {
    const screen = await renderEditor(false, [OFFERED]);
    await expect.element(screen.getByTestId('playlist-editor-item')).toBeVisible();
    await expect.element(screen.getByTestId('playlist-editor-library-app')).not.toBeInTheDocument();
    expect(screen.getByTestId('playlist-editor-library-map').query()).toBeNull();
    expect(listWayfindingApps).not.toHaveBeenCalled();
  });

  it('with it on offers the organisation’s maps, and a press adds one for a minute, which a save sends', async () => {
    replacePlaylist.mockImplementation((_from, body) =>
      Promise.resolve({
        ...PLAYLIST,
        items: body.items.map((item, position) => ({
          id: ID(20 + position),
          position,
          appId: 'appId' in item ? item.appId : MAP.id,
          durationMs: 'durationMs' in item && item.durationMs !== null ? item.durationMs : 1000,
          wayfindingApp: 'appId' in item && item.appId === OFFERED.id ? OFFERED : MAP,
        })),
      }),
    );
    const screen = await renderEditor(true, [OFFERED]);
    const card = screen.getByTestId('playlist-editor-library-map');
    await expect.element(card).toHaveAccessibleName('Add Lobby map , Wayfinding app');
    await card.click();
    const tiles = screen.getByTestId('playlist-editor-item');
    await expect
      .element(tiles.nth(1).getByTestId('playlist-editor-item-duration'))
      .toHaveValue('60');
    await expect.element(tiles.nth(1).getByText('Lobby map')).toBeVisible();
    await screen.getByRole('button', { name: 'Save draft' }).click();
    await expect.poll(() => replacePlaylist.mock.calls.length).toBe(1);
    const sent = replacePlaylist.mock.calls[0]?.[1];
    expect(sent?.items).toEqual([
      { appId: MAP.id, durationMs: 45_000 },
      { appId: OFFERED.id, durationMs: 60_000 },
    ]);
  });
});

describe('PlaylistEditor: a map with touch on beside a web page (CMS-118)', () => {
  const PAGE: WebPageDto = webPage(9);
  const holding = (touch: WayfindingAppDto['touch']): PlaylistDto => ({
    ...PLAYLIST,
    items: [
      {
        id: ID(3),
        position: 0,
        appId: MAP.id,
        durationMs: 45_000,
        wayfindingApp: { ...MAP, touch },
      },
      { id: ID(4), position: 1, appId: PAGE.id, durationMs: 60_000, webPage: PAGE },
    ],
  });
  const ON = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: null };

  it('says so to every role, and stops saying it once the draft holds one of them only', async () => {
    const viewer = await renderEditor(false, [], holding(ON), 'viewer');
    await expect
      .element(viewer.getByTestId('playlist-touch-web'))
      .toHaveTextContent(
        'This playlist holds a Wayfinding app with touch on and a web page. A push is refused while it holds both.',
      );
    await viewer.unmount();
    const editor = await renderEditor(false, [], holding(ON));
    await expect.element(editor.getByTestId('playlist-touch-web')).toBeVisible();
    await editor
      .getByTestId('playlist-editor-item')
      .nth(1)
      .getByTestId('playlist-editor-item-remove')
      .click();
    await expect.element(editor.getByTestId('playlist-touch-web')).not.toBeInTheDocument();
  });

  it('says nothing with touch off', async () => {
    const screen = await renderEditor(false, [], holding(null));
    await expect.element(screen.getByTestId('playlist-editor-item').nth(1)).toBeVisible();
    expect(screen.getByTestId('playlist-touch-web').query()).toBeNull();
  });
});

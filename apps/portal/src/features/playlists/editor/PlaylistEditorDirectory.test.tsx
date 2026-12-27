import type { AppDto, MediaListResponse, PlaylistDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { app, ID } from '../../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { SQUARE_A_TO_G } from '../../apps/directoryFixtures.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';

const { listMedia, listApps, listTags, listFolders } = vi.hoisted(() => ({
  listMedia: vi.fn<() => Promise<MediaListResponse>>(),
  listApps: vi.fn<() => Promise<AppDto[]>>(),
  listTags: vi.fn<() => Promise<[]>>(),
  listFolders: vi.fn<() => Promise<[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { listMedia, listApps, listTags, listFolders } }));
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-22T03:00:00.000Z';
const directory = (n: number, name: string) =>
  app(n, { name, content: { type: 'directory', settings: SQUARE_A_TO_G } });
const CLOCK = app(1);
const HELD = directory(2, 'Held directory');
const OTHER = directory(3, 'Other directory');

const PLAYLIST: PlaylistDto = {
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  items: [{ id: ID(8), position: 0, appId: HELD.id, durationMs: 60_000, app: HELD }],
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

async function renderEditor(directoryOn: boolean) {
  listMedia.mockResolvedValue({ items: [], storage: { usedBytes: 0, limitBytes: 1_000_000 } });
  listApps.mockResolvedValue([CLOCK, HELD, OTHER]);
  listTags.mockResolvedValue([]);
  listFolders.mockResolvedValue([]);
  const router = createMemoryRouter(
    [{ path: '/playlists/:id', element: <PlaylistEditor initial={PLAYLIST} /> }],
    { initialEntries: [`/playlists/${PLAYLIST.id}`] },
  );
  return render(
    <AuthenticatedProvider
      session={sessionFor('editor', {
        features: {
          webPages: false,
          wayfinding: false,
          directory: directoryOn,
          manifestV8: true,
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

describe('PlaylistEditor: a directory (CMS-142, DIRECTORY_APPS_ENABLED)', () => {
  it.each([true, false])(
    'offers directories in the library only while the switch is on (%s), and keeps a held one',
    async (on) => {
      const screen = await renderEditor(on);
      await expect
        .element(screen.getByTestId('playlist-editor-item'))
        .toHaveAttribute('data-app-id', HELD.id);
      const library = screen.getByTestId('playlist-editor-library-app');
      await expect.element(library.first()).toHaveAttribute('data-app-id', CLOCK.id);
      const offered = library.elements().map((element) => element.getAttribute('data-app-id'));
      expect(offered).toEqual(on ? [CLOCK.id, HELD.id, OTHER.id] : [CLOCK.id]);
    },
  );
});

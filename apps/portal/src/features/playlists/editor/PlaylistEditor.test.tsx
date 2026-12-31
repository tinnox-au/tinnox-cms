import type { AppDto, MediaListResponse, PlaylistDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ID, media } from '../../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { PlaylistEditor } from './PlaylistEditor.tsx';

const { listMedia, listApps } = vi.hoisted(() => ({
  listMedia: vi.fn<() => Promise<MediaListResponse>>(),
  listApps: vi.fn<() => Promise<AppDto[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { listMedia, listApps } }));
// The page frame needs the whole shell; the test reads what the editor hands it, and the frame
// keeps the leave protection of the real one.
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-11-14T03:00:00.000Z';
const IMAGE = media(1, 'image', { name: 'Welcome' });
const VIDEO = media(2, 'video');

const PLAYLIST: PlaylistDto = {
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  items: [
    {
      id: ID(3),
      position: 0,
      mediaId: IMAGE.id,
      durationMs: 8_000,
      fit: null,
      media: IMAGE,
    },
    {
      id: ID(4),
      position: 1,
      mediaId: VIDEO.id,
      durationMs: null,
      fit: 'cover',
      media: VIDEO,
    },
  ],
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

async function renderPlaylist(role: 'viewer' | 'editor', playlist = PLAYLIST) {
  listMedia.mockResolvedValue({
    items: [IMAGE, VIDEO],
    storage: { usedBytes: 0, limitBytes: 1_000_000 },
  });
  listApps.mockResolvedValue([]);
  const router = createMemoryRouter(
    [
      { path: '/playlists/:id', element: <PlaylistEditor initial={playlist} /> },
      { path: '/playlists', element: <p>The playlists list</p> },
    ],
    { initialEntries: [`/playlists/${playlist.id}`] },
  );
  const screen = await render(
    <WithSession role={role}>
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  return { screen, router };
}

it('names every control by the current position of each copy of the same picture', async () => {
  const picture = { media: IMAGE, mediaId: IMAGE.id, fit: 'cover' } as const;
  const { screen } = await renderPlaylist('editor', {
    ...PLAYLIST,
    items: [
      { ...picture, id: ID(3), position: 0, durationMs: 8_000 },
      { ...picture, id: ID(4), position: 1, durationMs: 12_000 },
    ],
  });
  const tiles = screen.getByTestId('playlist-editor-item');
  async function checkTile(position: number, seconds: string) {
    const tile = tiles.nth(position - 1);
    const copy = `Welcome at position ${position}`;
    const field = tile.getByRole('spinbutton');
    await expect.element(tile.getByText('Seconds on screen', { exact: true })).toBeVisible();
    await expect.element(field).toHaveAccessibleName(`Seconds on screen of ${copy}`);
    await expect.element(field).toHaveValue(seconds);
    for (const name of [
      `Decrease time on screen of ${copy}`,
      `Increase time on screen of ${copy}`,
      `Fit for ${copy}: Cover`,
      `Move ${copy} earlier`,
      `Move ${copy} later`,
      `Remove Welcome from position ${position}`,
    ]) {
      await expect.element(tile.getByRole('button', { name, exact: true })).toBeVisible();
    }
  }

  await checkTile(1, '8');
  await checkTile(2, '12');
  // Match the journey's Playwright getByLabel('Seconds on screen') lookup.
  expect(screen.getByLabelText('Seconds on screen', { exact: false }).elements()).toHaveLength(2);
  const earlier = screen.getByRole('button', { name: 'Move Welcome at position 2 earlier' });
  await earlier.hover();
  await expect.element(screen.getByText('Move Welcome at position 2 earlier')).toBeVisible();
  await earlier.click();
  await checkTile(1, '12');
  await checkTile(2, '8');
});

describe('PlaylistEditor: as a Viewer', () => {
  it('says so, and offers no save bar, no library and nothing to drag, move or remove', async () => {
    const { screen } = await renderPlaylist('viewer');
    await expect
      .element(screen.getByText('You can view this playlist. Editors make changes.'))
      .toBeVisible();
    await expect.element(screen.getByTestId('playlist-editor-sequence')).toBeVisible();

    // No save bar: neither the status nor the actions reach the page frame.
    await expect.element(screen.getByTestId('editor-page-status')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('editor-page-actions')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('playlist-editor-library')).not.toBeInTheDocument();

    expect(screen.getByTestId('playlist-editor-item').elements()).toHaveLength(2);
    expect(screen.container.querySelectorAll('[draggable="true"]')).toHaveLength(0);
    expect(screen.getByTestId('playlist-editor-item-earlier').elements()).toHaveLength(0);
    expect(screen.getByTestId('playlist-editor-item-remove').elements()).toHaveLength(0);
    expect(screen.getByTestId('playlist-editor-item-fit').elements()).toHaveLength(0);
    await expect.element(screen.getByTestId('playlist-editor-item-duration')).toBeDisabled();
    await expect.element(screen.getByTestId('playlist-editor-name')).toHaveAttribute('readonly');

    // The push card lists screens only: assigning needs another key.
    await expect.element(screen.getByTestId('playlist-editor-assign')).not.toBeInTheDocument();
  });

  it('leaves without asking, whatever was typed', async () => {
    const { screen, router } = await renderPlaylist('viewer');
    const name = screen.getByTestId('playlist-editor-name');
    await name.click();
    await userEvent.type(name, 'Winter');
    await expect.element(name).toHaveValue('Foyer loop');

    await screen.getByRole('link', { name: 'All playlists' }).click();
    await expect.element(screen.getByText('The playlists list')).toBeVisible();
    expect(router.state.location.pathname).toBe('/playlists');
    await expect.element(screen.getByTestId('leave-dialog')).not.toBeInTheDocument();
  });
});

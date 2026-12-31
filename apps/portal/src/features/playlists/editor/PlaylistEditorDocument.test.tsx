import type { AppDto, MediaDto, MediaListResponse, PlaylistDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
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
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-09T03:00:00.000Z';
const BROCHURE = media(4, 'image', {
  kind: 'document',
  mimeType: 'application/pdf',
  name: 'Brochure',
  originalName: 'brochure.pdf',
  pageCount: 3,
});

const playlistFor = (brochure: MediaDto): PlaylistDto => ({
  id: ID(7),
  name: 'Foyer loop',
  description: null,
  items: [
    {
      id: ID(3),
      position: 0,
      documentId: brochure.id,
      pageDurationMs: 10_000,
      fit: 'contain',
      pageExceptions: [],
      media: brochure,
    },
  ],
  transition: 'cut',
  shuffle: false,
  createdAt: T,
  updatedAt: T,
});

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

async function renderAsEditor(brochure = BROCHURE) {
  const playlist = playlistFor(brochure);
  listMedia.mockResolvedValue({
    items: [brochure],
    storage: { usedBytes: 0, limitBytes: 1_000_000 },
  });
  listApps.mockResolvedValue([]);
  const router = createMemoryRouter(
    [{ path: '/playlists/:id', element: <PlaylistEditor initial={playlist} /> }],
    { initialEntries: [`/playlists/${playlist.id}`] },
  );
  return render(
    <WithSession role="editor">
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
}

describe('PlaylistEditor: a document item (CMS-17)', () => {
  it('shows its time per page, its pages, the expanded count and why shuffle is off', async () => {
    const screen = await renderAsEditor();
    await expect.element(screen.getByText('Time per page')).toBeVisible();
    await expect
      .element(screen.getByTestId('playlist-editor-item-pages-summary'))
      .toHaveTextContent('3 pages × 10 s = 30 s');
    await expect
      .element(screen.getByTestId('playlist-editor-expanded-count'))
      .toHaveTextContent('Plays as 3 items on screens: each page of a document counts as one.');
    await expect
      .element(
        screen.getByText(
          'Off while the playlist holds a document: shuffling would scatter its pages.',
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByTestId('playlist-editor-shuffle')).toBeDisabled();
  });

  it('names the time controls and Pages button by document and position', async () => {
    const screen = await renderAsEditor();
    const tile = screen.getByTestId('playlist-editor-item');
    await expect
      .element(tile.getByRole('spinbutton'))
      .toHaveAccessibleName('Time per page of Brochure at position 1');
    for (const name of [
      'Decrease time per page of Brochure at position 1',
      'Increase time per page of Brochure at position 1',
      'Pages of Brochure at position 1',
    ]) {
      await expect.element(tile.getByRole('button', { name, exact: true })).toBeVisible();
    }
  });

  it('skips a page and gives another its own time in the Pages panel', async () => {
    const screen = await renderAsEditor();
    await screen.getByTestId('playlist-editor-item-pages').click();
    const dialog = screen.getByTestId('playlist-editor-pages-dialog');
    await expect
      .element(dialog.getByRole('heading', { name: 'Pages of Brochure', exact: true }))
      .toBeVisible();
    expect(dialog.getByTestId('playlist-editor-page').elements()).toHaveLength(3);

    await dialog.getByRole('checkbox', { name: 'Skip page 1' }).click();
    await dialog.getByRole('textbox', { name: /Own time for page 3/ }).fill('25');
    await expect
      .element(dialog.getByTestId('playlist-editor-pages-total'))
      .toHaveTextContent('2 of 3 pages, 35 s in all');
    await dialog.getByTestId('playlist-editor-pages-apply').click();

    await expect.element(dialog).not.toBeVisible();
    await expect
      .element(screen.getByTestId('playlist-editor-item-pages-summary'))
      .toHaveTextContent('2 of 3 pages, 35 s in all');
    await expect
      .element(screen.getByTestId('playlist-editor-expanded-count'))
      .toHaveTextContent('Plays as 2 items on screens: each page of a document counts as one.');
  });

  it('distinguishes a wrong time from skipping every page and restores the total', async () => {
    const screen = await renderAsEditor();
    await screen.getByTestId('playlist-editor-item-pages').click();
    const dialog = screen.getByTestId('playlist-editor-pages-dialog');
    const total = dialog.getByTestId('playlist-editor-pages-total');
    await dialog.getByRole('textbox', { name: /Own time for page 2/ }).fill('0');
    await expect.element(total).toHaveTextContent('The total shows once every time is valid.');

    for (const page of [1, 2, 3]) {
      await dialog.getByRole('checkbox', { name: `Skip page ${String(page)}` }).click();
    }
    await expect.element(total).toHaveTextContent('0 of 3 pages');
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect
      .element(dialog.getByText('Every page is skipped. Play at least one page.'))
      .toBeVisible();
    await expect.element(total).toHaveTextContent('0 of 3 pages');
    await dialog.getByRole('checkbox', { name: 'Skip page 1' }).click();
    await expect.element(total).toHaveTextContent('1 of 3 pages, 10 s in all');
  });

  it('uses the singular total when the only page is skipped', async () => {
    const screen = await renderAsEditor({ ...BROCHURE, pageCount: 1 });
    await screen.getByTestId('playlist-editor-item-pages').click();
    const dialog = screen.getByTestId('playlist-editor-pages-dialog');
    await dialog.getByRole('checkbox', { name: 'Skip page 1' }).click();
    await expect
      .element(dialog.getByTestId('playlist-editor-pages-total'))
      .toHaveTextContent('0 of 1 page');
  });

  it('focuses the first invalid page time on Apply', async () => {
    const screen = await renderAsEditor();
    await screen.getByTestId('playlist-editor-item-pages').click();
    const dialog = screen.getByTestId('playlist-editor-pages-dialog');
    const time = dialog.getByRole('textbox', { name: /Own time for page 2/ });
    await time.fill('0');
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect.element(time).toHaveFocus();
    await expect.element(time).toHaveAttribute('aria-invalid', 'true');
  });

  it('refuses to apply a panel that skips every page', async () => {
    const screen = await renderAsEditor();
    await screen.getByTestId('playlist-editor-item-pages').click();
    const dialog = screen.getByTestId('playlist-editor-pages-dialog');
    for (const page of [1, 2, 3]) {
      await dialog.getByRole('checkbox', { name: `Skip page ${String(page)}` }).click();
    }
    await dialog.getByTestId('playlist-editor-pages-apply').click();
    await expect
      .element(dialog.getByText('Every page is skipped. Play at least one page.'))
      .toBeVisible();
    await expect.element(dialog).toBeInTheDocument();
    const first = dialog.getByRole('checkbox', { name: 'Skip page 1' });
    await expect.element(first).toHaveFocus();
    for (const page of [1, 2, 3]) {
      const skip = dialog.getByRole('checkbox', { name: `Skip page ${String(page)}` });
      await expect.element(skip).toHaveAttribute('aria-invalid', 'true');
      await expect
        .element(skip)
        .toHaveAccessibleDescription('Every page is skipped. Play at least one page.');
    }
    await first.click();
    await expect.element(first).not.toHaveAttribute('aria-invalid');
    await expect.element(first).not.toHaveAttribute('aria-describedby');
  });
});

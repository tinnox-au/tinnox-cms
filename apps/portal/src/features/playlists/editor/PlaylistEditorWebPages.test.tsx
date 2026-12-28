import type {
  AppDto,
  MediaListResponse,
  PlaylistDto,
  PlaylistInput,
  Role,
  WebPageDto,
} from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import type { StoredVersion } from '../../../api/endpoints.ts';
import { ID, webPage } from '../../../lib/mediaLibrary.test-support.ts';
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
  api: {
    listMedia,
    listApps,
    listWebPages,
    listTags,
    listFolders,
    replacePlaylist,
    listDisplays: async () => [],
    listSites: async () => [],
  },
}));
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-13T03:00:00.000Z';
const BOARD = webPage(5, { name: 'Sales board' });
const MENU = webPage(6, { name: 'Menu board' });

const PLAYLIST: PlaylistDto = {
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
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: on,
          wayfinding: false,
          directory: true,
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

describe('PlaylistEditor preview', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('previews the unsaved time, then returns to the same dirty draft without writing', async () => {
    const screen = await renderEditor(false);
    const duration = screen.getByTestId('playlist-editor-item-duration');
    await duration.fill('7.5');
    const preview = screen.getByRole('button', { name: 'Preview' });
    await preview.click();
    const dialog = screen.getByRole('dialog', { name: 'Playlist preview' });
    await expect.element(dialog.getByText('7.5 s')).toBeVisible();
    await expect.element(dialog.getByRole('status').getByText('Sales board')).toBeVisible();
    expect(dialog.element().querySelector('iframe, object, embed, [src], [href]')).toBeNull();
    expect(dialog.element().textContent).not.toContain(BOARD.url);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect.element(preview).toHaveFocus();
    await expect.element(duration).toHaveValue('7.5');
    await expect
      .element(screen.getByTestId('playlist-editor-save-state'))
      .toHaveTextContent('Unsaved changes');
    expect(replacePlaylist).not.toHaveBeenCalled();
  });

  it('offers the same preview to a Viewer', async () => {
    const screen = await renderEditor(false, 'viewer');
    await screen.getByRole('button', { name: 'Preview' }).click();
    const dialog = screen.getByRole('dialog', { name: 'Playlist preview' });
    await expect.element(dialog.getByRole('status').getByText('Sales board')).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(replacePlaylist).not.toHaveBeenCalled();
  });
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

  // The API refuses each web item a save would add while the switch is off at `items[n]`, 400
  // `validation_failed` (9.3). The editor places no server detail at an item, of any kind: the
  // save notice shows the refusal's message, code and every detail with its path, the draft stays.
  it('shows a save refused at items[n] for a web page in the save notice, and keeps the draft', async () => {
    replacePlaylist.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        fromApi: true,
        code: 'validation_failed',
        message:
          'Web pages are not switched on for this organisation, so a web page cannot be added to a playlist. Ask TINNOX to turn them on.',
        details: [
          {
            path: 'items[0]',
            message:
              'This web page cannot be added: web pages are not switched on for this organisation.',
          },
        ],
      }),
    );
    const screen = await renderEditor(false);
    const duration = screen
      .getByTestId('playlist-editor-item')
      .getByTestId('playlist-editor-item-duration');
    await duration.fill('120');
    await screen.getByTestId('playlist-editor-save').click();
    expect(replacePlaylist).toHaveBeenCalledTimes(1);
    const notice = screen.getByRole('alert').filter({ hasText: 'The draft was not saved' });
    await expect.element(notice).toBeVisible();
    await expect
      .element(notice.getByText(/a web page cannot be added to a playlist\. Ask TINNOX/))
      .toBeVisible();
    await expect.element(notice.getByText('validation_failed')).toBeVisible();
    await expect.element(notice.getByText('items[0]:', { exact: false })).toBeVisible();
    await expect
      .element(notice.getByText(/This web page cannot be added: web pages are not switched on/))
      .toBeVisible();
    // The draft is kept: the time typed is still there.
    await expect.element(duration).toHaveValue('120');
  });
});

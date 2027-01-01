import {
  DEFAULT_LIMITS,
  type FolderDto,
  type MediaDto,
  type MediaListResponse,
  type PlaylistDto,
  type PlaylistSummaryDto,
  type Role,
  type TagDto,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import type { Endpoints } from '../../../api/endpoints.ts';
import type { UploadHandle, UploadOutcome } from '../../../api/upload.ts';
import { heldReads } from '../../../hooks/heldReads.test-support.ts';
import { SHUFFLE_SCATTERS_PAGES } from '../../../lib/documentItem.ts';
import { ID, media } from '../../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { MediaLibrary } from './MediaLibrary.tsx';

const { listMedia, listFolders, listTags, deleteFolder, createFolder, uploadMedia } = vi.hoisted(
  () => ({
    listMedia: vi.fn<() => Promise<MediaListResponse>>(),
    listFolders: vi.fn<() => Promise<FolderDto[]>>(),
    listTags: vi.fn<() => Promise<TagDto[]>>(),
    deleteFolder: vi.fn<(id: string) => Promise<void>>(),
    createFolder: vi.fn<() => Promise<FolderDto>>(),
    uploadMedia: vi.fn<() => UploadHandle>(),
  }),
);
const { listPlaylists, getPlaylist, replacePlaylist } = vi.hoisted(() => ({
  listPlaylists: vi.fn<Endpoints['listPlaylists']>(),
  getPlaylist: vi.fn<Endpoints['getPlaylist']>(),
  replacePlaylist: vi.fn<Endpoints['replacePlaylist']>(),
}));
vi.mock('../../../api/upload.ts', () => ({ uploadMedia }));
vi.mock('../../../api/index.ts', () => ({
  api: {
    listMedia,
    listFolders,
    listTags,
    deleteFolder,
    createFolder,
    listPlaylists,
    getPlaylist,
    replacePlaylist,
  },
  apiClient: {},
}));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

// "Add to playlist" offers a push; nothing here pushes.
const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const folder = (n: number, name: string): FolderDto => ({ id: ID(n), name, itemCount: 0 });
const ARCHIVE = folder(1, 'Archive');
const BANNERS = folder(2, 'Banners');
const CAMPAIGNS = folder(3, 'Campaigns');

async function renderLibrary(
  folders: FolderDto[],
  chosen?: FolderDto,
  items: MediaDto[] = [media(5, 'image')],
  role: Role = 'admin',
) {
  listMedia.mockResolvedValue({
    items,
    storage: { usedBytes: 0, limitBytes: 1_000_000 },
  });
  listFolders.mockResolvedValue(folders);
  listTags.mockResolvedValue([]);
  // A data router: the library blocks leaving while files upload (useBlocker).
  const router = createMemoryRouter(
    [
      { path: '/media', element: <MediaLibrary kind="all" /> },
      { path: `/playlists/${ID(9)}`, element: <h1>Playlist editor</h1> },
    ],
    {
      initialEntries: [chosen === undefined ? '/media' : `/media?folder=${chosen.id}`],
    },
  );
  return render(
    <WithSession role={role}>
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('MediaLibrary: Add to playlist', () => {
  const image = media(3, 'image', { name: 'Banner', defaultDurationMs: 4500 });
  const video = media(1, 'video', { name: 'Ad' });
  const documentFile = media(2, 'image', {
    kind: 'document',
    name: 'Visitor guide',
    mimeType: 'application/pdf',
    pageCount: 4,
  });
  const summary: PlaylistSummaryDto = {
    id: ID(9),
    name: 'Foyer',
    description: null,
    itemCount: 1,
    totalDurationMs: 8000,
    kinds: ['image'],
    previewMediaIds: [],
    previewFit: null,
    assignedDisplayCount: 0,
    createdAt: image.createdAt,
    updatedAt: image.updatedAt,
  };
  const existing = {
    id: ID(5),
    position: 0,
    mediaId: image.id,
    durationMs: 8000,
    fit: 'cover',
    media: image,
  } as const;
  const current: PlaylistDto = {
    id: summary.id,
    name: 'Foyer loop',
    description: null,
    items: [existing],
    transition: 'cut',
    shuffle: false,
    createdAt: image.createdAt,
    updatedAt: '2026-11-15T04:00:00.000Z',
  };
  const limit = DEFAULT_LIMITS.maxPlaylistItems;

  async function selectFiles(files = [image, video]) {
    listPlaylists.mockResolvedValue([summary]);
    getPlaylist.mockResolvedValue(current);
    replacePlaylist.mockResolvedValue(current);
    const screen = await renderLibrary([], undefined, files, 'editor');
    const box = (file: MediaDto) => screen.getByRole('checkbox', { name: `Select ${file.name}` });
    await box(image).click();
    await box(video).click();
    const bar = screen.getByRole('region', { name: 'Selected files' });
    const add = bar.getByRole('button', { name: 'Add to playlist' });
    const dialog = screen.getByRole('dialog', { name: 'Add to playlist' });
    const confirm = dialog.getByRole('button', { name: 'Add to playlist' });
    const save = async () => {
      await add.click();
      await dialog.getByRole('radio', { name: /Foyer/ }).click();
      await confirm.click();
    };
    const checkSelection = async () => {
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect.element(add).toHaveFocus();
      await expect.element(box(image)).toBeChecked();
      await expect.element(box(video)).toBeChecked();
      expect(screen.getByRole('button', { name: 'Open playlist' }).query()).toBeNull();
    };
    return { screen, box, bar, add, dialog, confirm, save, checkSelection };
  }

  it('reads once and saves all three files once in sorted order across two pages, then clears and focuses the selection', async () => {
    const middle = Array.from({ length: 8 }, (_, index) =>
      media(index, 'image', {
        id: `bbbbbbb${index}-1111-4111-8111-111111111111`,
        name: `Poster ${index}`,
      }),
    );
    const { screen, box, bar, save } = await selectFiles([image, documentFile, video, ...middle]);
    // Click order is Banner, Ad, Visitor guide. Sorting puts Ad first and the document on page two.
    await screen.getByRole('button', { name: 'Name', exact: true }).click();
    expect(box(documentFile).query()).toBeNull();
    await screen.getByRole('button', { name: 'Next page' }).click();
    await box(documentFile).click();
    await expect.element(bar).toMatchTextContent('3 selected');
    const read = heldReads<PlaylistDto>();
    getPlaylist.mockImplementation(read.read);
    await save();
    const dialog = screen.getByRole('dialog');
    await expect
      .element(dialog)
      .toMatchTextContent('3 files are added at the end of the playlist in library order');
    await expect.element(dialog.getByRole('radio')).toBeDisabled();
    await userEvent.type(dialog, '{Escape}', { skipClick: true });
    await expect.element(dialog).toBeVisible();
    expect(replacePlaylist).not.toHaveBeenCalled();
    read.all()[0]?.answer(current);
    await expect.element(dialog).not.toBeInTheDocument();
    expect(getPlaylist.mock.calls).toEqual([[summary.id]]);
    expect(replacePlaylist.mock.calls).toEqual([
      [
        current,
        {
          name: current.name,
          items: [
            { mediaId: image.id, durationMs: 8000, fit: 'cover' },
            { mediaId: video.id, durationMs: null, fit: null },
            { mediaId: image.id, durationMs: 4500, fit: null },
            {
              documentId: documentFile.id,
              pageDurationMs: 10_000,
              fit: 'contain',
              pageExceptions: [],
            },
          ],
        },
      ],
    ]);
    await expect.element(bar).not.toBeInTheDocument();
    await expect.element(box(documentFile)).not.toBeChecked();
    await expect.element(box(documentFile)).toHaveFocus();
    const notices = screen.getByRole('region', { name: 'Notifications' });
    await expect.element(notices).toMatchTextContent('3 files added to Foyer loop');
    const dismiss = notices.getByRole('button', { name: /^Dismiss/ });
    expect(dismiss.elements()).toHaveLength(1);
    await expect.element(dismiss).toHaveAccessibleName('Dismiss: 3 files added to Foyer loop');
    await notices.getByRole('button', { name: 'Open playlist' }).click();
    await expect.element(screen.getByRole('heading', { name: 'Playlist editor' })).toBeVisible();
  });

  it.each(['list', 'grid'])(
    'keeps the place in a long %s, reads the list again and leaves a hidden file ticked',
    async (view) => {
      const posters = Array.from({ length: 8 }, (_, index) =>
        media(index, 'image', {
          id: `bbbbbbb${index}-1111-4111-8111-111111111111`,
          name: `Poster ${index}`,
        }),
      );
      const { screen, box, bar, save } = await selectFiles([image, video, ...posters]);
      if (view === 'grid') await screen.getByRole('radio', { name: 'Grid' }).click();
      const last = box(posters.at(-1)!);
      await last.click();
      await expect.element(bar).toMatchTextContent('3 selected');
      // The search hides Ad: it is not in the count or the save, and stays ticked.
      await screen.getByTestId('media-library-search').fill('r');
      await expect.element(bar).toMatchTextContent('2 selected');
      const page = document.querySelector('main')!;
      page.style.paddingBlockEnd = '2000px';
      last.element().scrollIntoView({ block: 'start' });
      const place = window.scrollY;
      expect(place).toBeGreaterThan(0);
      const reads = listMedia.mock.calls.length;
      await save();
      await expect.element(bar).not.toBeInTheDocument();
      await expect.element(last).toHaveFocus();
      expect(window.scrollY).toBe(place);
      await expect.poll(() => listMedia.mock.calls.length).toBeGreaterThan(reads);
      await screen.getByTestId('media-library-search').fill('');
      await expect.element(bar).toMatchTextContent('1 selected');
      await expect.element(box(video)).toBeChecked();
    },
  );

  it('explains how many files block the entire selection on the focusable button', async () => {
    const checking = media(4, 'image', { status: 'processing' });
    const failed = media(5, 'video', { status: 'failed' });
    const { box, add, bar, dialog } = await selectFiles([image, video, checking, failed]);
    await box(checking).click();
    await expect
      .element(add)
      .toHaveAccessibleDescription('1 file not ready. Select only files marked Ready.');
    await box(failed).click();
    await expect.element(add).toHaveAttribute('aria-disabled', 'true');
    await expect.element(bar.getByText('2 files not ready')).toBeVisible();
    await expect
      .element(add)
      .toHaveAccessibleDescription('2 files not ready. Select only files marked Ready.');
    add.element().focus();
    await expect.element(add).toHaveFocus();
    await userEvent.type(add, '{Enter}', { skipClick: true });
    expect(dialog.query()).toBeNull();
    expect(listPlaylists).not.toHaveBeenCalled();
    await box(checking).click();
    await expect
      .element(add)
      .toHaveAccessibleDescription('1 file not ready. Select only files marked Ready.');
    await box(failed).click();
    await expect.element(add).toBeEnabled();
    await expect.element(add).not.toHaveAttribute('aria-disabled', 'true');
    expect(getPlaylist).not.toHaveBeenCalled();
    expect(replacePlaylist).not.toHaveBeenCalled();
  });

  it('disables a playlist without enough room in the list and allows an exact fit', async () => {
    const { add, dialog, confirm } = await selectFiles();
    listPlaylists.mockResolvedValue([
      { ...summary, itemCount: limit - 1 },
      { ...summary, id: ID(8), name: 'Lobby', itemCount: limit - 2 },
    ]);
    await add.click();
    await expect
      .element(dialog.getByRole('radio', { name: /Foyer.*Only 1 more file fits/ }))
      .toBeDisabled();
    await expect.element(confirm).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByRole('radio', { name: /Lobby/ }).click();
    await expect.element(confirm).toBeEnabled();
    await expect.element(confirm).not.toHaveAttribute('aria-disabled', 'true');
    expect(getPlaylist).not.toHaveBeenCalled();
    expect(replacePlaylist).not.toHaveBeenCalled();
  });

  it('rechecks room on the fresh read and saves nothing if one file would not fit', async () => {
    const { dialog, confirm, save, checkSelection } = await selectFiles();
    getPlaylist.mockResolvedValue({
      ...current,
      items: Array.from({ length: limit - 1 }, (_, position) => ({ ...existing, position })),
    });
    await save();
    await expect.element(dialog.getByRole('alert')).toMatchTextContent('Only 1 more file fits');
    await expect
      .element(dialog.getByRole('radio', { name: /Foyer.*Only 1 more file fits/ }))
      .toBeDisabled();
    await expect.element(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(getPlaylist).toHaveBeenCalledTimes(1);
    expect(replacePlaylist).not.toHaveBeenCalled();
    await checkSelection();
  });

  it('refuses all files if even the last is a document and the playlist shuffles', async () => {
    const { box, dialog, save, checkSelection } = await selectFiles([image, video, documentFile]);
    await box(documentFile).click();
    getPlaylist.mockResolvedValue({ ...current, shuffle: true });
    await save();
    await expect.element(dialog.getByRole('alert')).toMatchTextContent(SHUFFLE_SCATTERS_PAGES);
    expect(replacePlaylist).not.toHaveBeenCalled();
    await checkSelection();
    await expect.element(box(documentFile)).toBeChecked();
  });

  it.each([
    { code: 'stale', status: 409, message: 'Version changed.', expected: 'No files were added.' },
    {
      code: 'validation_failed',
      status: 400,
      message: 'The playlist has too many items.',
      expected: 'The playlist has too many items.',
    },
    {
      code: 'network_error',
      status: 0,
      message: 'Lost.',
      expected: 'The addition could not be confirmed',
    },
  ] as const)(
    'keeps both files selected after $code and never retries automatically',
    async ({ code, status, message, expected }) => {
      const { dialog, save, checkSelection } = await selectFiles();
      const reads = listMedia.mock.calls.length;
      replacePlaylist.mockRejectedValue(
        new ApiRequestError({ code, status, message, fromApi: status !== 0 }),
      );
      await save();
      const alert = dialog.getByRole('alert');
      await expect.element(alert).toMatchTextContent(expected);
      if (status === 0) {
        await expect.element(alert).toMatchTextContent('check it before you add the files again');
        await expect.element(alert).not.toMatchTextContent('were not added');
        await expect.poll(() => listMedia.mock.calls.length).toBeGreaterThan(reads);
      }
      await checkSelection();
      expect(getPlaylist).toHaveBeenCalledTimes(1);
      expect(replacePlaylist).toHaveBeenCalledTimes(1);
    },
  );

  it('counts a single selected file but keeps the row menu name, settings and selection', async () => {
    const { screen, dialog, confirm, box, bar, save } = await selectFiles();
    await screen.getByRole('button', { name: 'Actions for Banner' }).click();
    await screen.getByRole('menuitem', { name: 'Add to playlist' }).click();
    await expect.element(dialog).toMatchTextContent('Banner is added at the end');
    await dialog.getByRole('radio', { name: /Foyer/ }).click();
    await confirm.click();
    const notices = screen.getByRole('region', { name: 'Notifications' });
    await expect.element(notices).toMatchTextContent('Banner added to Foyer loop');
    await expect.element(bar).toMatchTextContent('2 selected');
    await expect.element(box(image)).toBeChecked();
    await box(video).click();
    await save();
    await expect.element(notices).toMatchTextContent('1 file added to Foyer loop');
    await expect.element(bar).not.toBeInTheDocument();
    expect(replacePlaylist).toHaveBeenCalledTimes(2);
    expect(replacePlaylist.mock.calls[1]).toEqual(replacePlaylist.mock.calls[0]);
    expect(replacePlaylist.mock.calls[0]?.[1].items).toEqual([
      { mediaId: image.id, durationMs: 8000, fit: 'cover' },
      { mediaId: image.id, durationMs: 4500, fit: null },
    ]);
  });

  it('offers no Add to playlist to a Viewer', async () => {
    const screen = await renderLibrary([], undefined, [image, video], 'viewer');
    await expect.element(screen.getByRole('link', { name: /Banner/ })).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Select Banner' }).query()).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions for Banner' }).query()).toBeNull();
    expect(screen.getByRole('button', { name: 'Add to playlist' }).query()).toBeNull();
  });
});

it('keeps Audio disabled in Add media and says Planned once', async () => {
  const screen = await renderLibrary([]);
  await screen.getByTestId('media-library-add').click();
  const audio = screen.getByRole('dialog').getByRole('tab', { name: /^Audio/ });
  await expect.element(audio).toHaveAttribute('aria-disabled', 'true');
  await expect.element(audio.getByText('Planned', { exact: true })).toBeVisible();
  await expect.element(audio).toHaveAccessibleName('Audio. Planned. Not available yet.');
});

describe('MediaLibrary: keyboard focus', () => {
  it('returns focus to the ticked file when Clear removes the selection bar', async () => {
    const screen = await renderLibrary([]);
    await screen.getByRole('checkbox', { name: 'Select file-5.png' }).click();
    const bar = screen.getByRole('region', { name: 'Selected files' });
    await bar.getByRole('button', { name: 'Clear' }).click();
    await expect.element(bar).not.toBeInTheDocument();
    await expect.element(screen.getByRole('checkbox', { name: 'Select file-5.png' })).toHaveFocus();
  });

  it('distinguishes cancelling a new folder from cancelling Move to folder', async () => {
    const screen = await renderLibrary([ARCHIVE]);
    await screen.getByRole('checkbox', { name: 'Select file-5.png' }).click();
    await screen.getByTestId('media-library-bulk-move').click();
    const dialog = screen.getByRole('dialog', { name: 'Move to folder' });
    const add = dialog.getByRole('button', { name: 'New folder', exact: true });
    await add.click();
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
    const cancelNew = dialog.getByRole('button', { name: 'Cancel new folder', exact: true });
    expect(cancel.elements()).toHaveLength(1);
    expect(cancelNew.elements()).toHaveLength(1);
    expect(cancel.element().textContent).toBe('Cancel');
    const copy = cancelNew.element().cloneNode(true) as HTMLElement;
    copy.querySelector('.tx-visually-hidden')?.remove();
    expect(copy.textContent).toBe('Cancel');

    await cancelNew.click();
    await expect.element(dialog).toBeVisible();
    await expect.element(cancelNew).not.toBeInTheDocument();
    await expect.element(add).toHaveFocus();
    await add.click();
    await expect.element(cancelNew).toBeVisible();
    await cancel.click();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it.each(['cancel', 'create'])(
    'returns to New folder after %s in Move to folder',
    async (action) => {
      createFolder.mockResolvedValue(BANNERS);
      const screen = await renderLibrary([ARCHIVE]);
      await screen.getByRole('checkbox', { name: 'Select file-5.png' }).click();
      await screen.getByTestId('media-library-bulk-move').click();
      const dialog = screen.getByRole('dialog');
      const add = dialog.getByRole('button', { name: 'New folder' });
      await add.click();
      const name = dialog.getByRole('textbox', { name: 'Name of the new folder' });
      await expect.element(name).toHaveFocus();
      if (action === 'cancel') {
        await userEvent.type(name, '{Escape}');
      } else {
        listFolders.mockResolvedValue([ARCHIVE, BANNERS]);
        await userEvent.type(name, 'Banners{Enter}');
        await expect.element(dialog.getByRole('radio', { name: /Banners/ })).toBeChecked();
      }
      await expect.element(add).toHaveFocus();
    },
  );

  it.each(['Cancel', 'Try again for Banner.png', 'Clear finished'])(
    'keeps focus in Add media after %s',
    async (action) => {
      uploadMedia.mockImplementation(() => {
        const upload = heldReads<UploadOutcome>();
        return {
          done: upload.read(),
          cancel: () => upload.all()[0]?.answer({ kind: 'cancelled' }),
        };
      });
      const screen = await renderLibrary([]);
      await screen.getByTestId('media-library-add').click();
      const dialog = screen.getByRole('dialog');
      await userEvent.upload(
        dialog.getByTestId('media-library-file-input'),
        new File(['image'], 'Banner.png', { type: 'image/png' }),
      );
      await dialog.getByRole('button', { name: 'Cancel upload of Banner.png' }).click();
      if (action !== 'Cancel') await dialog.getByRole('button', { name: action }).click();
      await expect.element(dialog.getByRole('button', { name: 'Choose files' })).toHaveFocus();
    },
  );
});

describe('MediaLibrary: focus that is elsewhere, or on an unconfirmed upload', () => {
  it.each([
    ['Done', 'Done'],
    ['Cancel upload of Banner.png', 'Choose files'],
  ])('with focus on %s as the answer is lost, ends on %s', async (from, to) => {
    const uploads = heldReads<UploadOutcome>();
    uploadMedia.mockImplementation(() => ({ done: uploads.read(), cancel: () => undefined }));
    const screen = await renderLibrary([]);
    await screen.getByTestId('media-library-add').click();
    const dialog = screen.getByRole('dialog');
    await userEvent.upload(
      dialog.getByTestId('media-library-file-input'),
      new File(['image'], 'Banner.png', { type: 'image/png' }),
    );
    const start = dialog.getByRole('button', { name: from });
    await expect.element(start).toBeVisible();
    start.element().focus();
    uploads.all()[0]?.answer({
      kind: 'unknown',
      error: new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'Lost.',
        fromApi: false,
      }),
    });
    const again = dialog.getByRole('button', { name: /^Upload again/ });
    await expect.element(again).toBeVisible();
    await expect.element(dialog.getByRole('button', { name: to })).toHaveFocus();
    await again.click();
    await expect.element(dialog.getByRole('button', { name: 'Choose files' })).toHaveFocus();
  });

  it('leaves focus where the person went while the new folder was being created', async () => {
    const created = heldReads<FolderDto>();
    createFolder.mockImplementation(() => created.read());
    const screen = await renderLibrary([ARCHIVE]);
    await screen.getByRole('checkbox', { name: 'Select file-5.png' }).click();
    await screen.getByTestId('media-library-bulk-move').click();
    const dialog = screen.getByRole('dialog');
    await dialog.getByRole('button', { name: 'New folder' }).click();
    const name = dialog.getByRole('textbox', { name: 'Name of the new folder' });
    await userEvent.type(name, 'Banners{Enter}');
    await expect.poll(() => created.all()).toHaveLength(1);
    const elsewhere = dialog.getByRole('button', { name: 'Cancel' }).last();
    elsewhere.element().focus();
    listFolders.mockResolvedValue([ARCHIVE, BANNERS]);
    created.all()[0]?.answer(BANNERS);
    await expect.element(name).not.toBeInTheDocument();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await expect.element(elsewhere).toHaveFocus();
  });
});

describe('MediaLibrary: folders', () => {
  it('EAX-14: puts focus on the next folder after a delete, else the previous one, else New folder', async () => {
    deleteFolder.mockResolvedValue();
    const screen = await renderLibrary([ARCHIVE, BANNERS, CAMPAIGNS], BANNERS);
    const chip = (which: FolderDto) =>
      screen
        .getByTestId('media-library-folder')
        .filter({ hasText: which.name })
        .getByRole('button');
    // The chosen folder's menu offers the delete; its button leaves with the folder.
    const remove = async (which: FolderDto, after: FolderDto[]) => {
      await screen.getByRole('button', { name: `Actions for folder ${which.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Delete folder' }).click();
      listFolders.mockResolvedValue(after);
      await screen.getByRole('dialog').getByRole('button', { name: 'Delete folder' }).click();
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    };
    await remove(BANNERS, [ARCHIVE, CAMPAIGNS]);
    await expect.element(chip(CAMPAIGNS)).toHaveFocus();
    await chip(CAMPAIGNS).click();
    await remove(CAMPAIGNS, [ARCHIVE]);
    await expect.element(chip(ARCHIVE)).toHaveFocus();
    await chip(ARCHIVE).click();
    await remove(ARCHIVE, []);
    await expect.element(screen.getByTestId('media-library-folder-new')).toHaveFocus();
    expect(deleteFolder.mock.calls).toEqual([[BANNERS.id], [CAMPAIGNS.id], [ARCHIVE.id]]);
  });

  it('EAX-14: Escape and Cancel put focus back on the folder menu that asked', async () => {
    const screen = await renderLibrary([ARCHIVE, BANNERS], BANNERS);
    const actions = screen.getByRole('button', { name: 'Actions for folder Banners' });

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete folder' }).click();
    const cancel = screen.getByRole('dialog').getByRole('button', { name: 'Cancel' });
    await expect.element(cancel).toHaveFocus();
    await userEvent.type(cancel, '{Escape}');
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(actions).toHaveFocus();

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete folder' }).click();
    await cancel.click();
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(actions).toHaveFocus();
    expect(deleteFolder).not.toHaveBeenCalled();
  });
});

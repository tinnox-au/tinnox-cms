import type { FolderDto, MediaListResponse, TagDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import type { UploadHandle, UploadOutcome } from '../../../api/upload.ts';
import { heldReads } from '../../../hooks/heldReads.test-support.ts';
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
vi.mock('../../../api/upload.ts', () => ({ uploadMedia }));
vi.mock('../../../api/index.ts', () => ({
  api: { listMedia, listFolders, listTags, deleteFolder, createFolder },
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

async function renderLibrary(folders: FolderDto[], chosen?: FolderDto) {
  listMedia.mockResolvedValue({
    items: [media(5, 'image')],
    storage: { usedBytes: 0, limitBytes: 1_000_000 },
  });
  listFolders.mockResolvedValue(folders);
  listTags.mockResolvedValue([]);
  // A data router: the library blocks leaving while files upload (useBlocker).
  const router = createMemoryRouter([{ path: '/media', element: <MediaLibrary kind="all" /> }], {
    initialEntries: [chosen === undefined ? '/media' : `/media?folder=${chosen.id}`],
  });
  return render(
    <WithSession role="admin">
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

describe('MediaLibrary: keyboard focus', () => {
  it('returns focus to the ticked file when Clear removes the selection bar', async () => {
    const screen = await renderLibrary([]);
    await screen.getByRole('checkbox', { name: 'Select file-5.png' }).click();
    const bar = screen.getByRole('region', { name: 'Selected files' });
    await bar.getByRole('button', { name: 'Clear' }).click();
    await expect.element(bar).not.toBeInTheDocument();
    await expect.element(screen.getByRole('checkbox', { name: 'Select file-5.png' })).toHaveFocus();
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

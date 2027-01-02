/**
 * The media library under an open row menu (CMS-314): an answer of the 2 s poll, or an upload that
 * ends, must not put another item of the menu under a resting pointer. Measured with the real
 * stylesheet, because a longer row and the lines above the rows move the menu too.
 */
import type { FolderDto, MediaDto, MediaListResponse, TagDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import type { UploadHandle, UploadOutcome } from '../../../api/upload.ts';
import { heldReads } from '../../../hooks/heldReads.test-support.ts';
import { media } from '../../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import '../../../styles/index.css';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { MediaLibrary } from './MediaLibrary.tsx';

const { listMedia, listFolders, listTags, deleteMedia, uploadMedia } = vi.hoisted(() => ({
  listMedia: vi.fn<() => Promise<MediaListResponse>>(),
  listFolders: vi.fn<() => Promise<FolderDto[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  deleteMedia: vi.fn<(id: string) => Promise<void>>(),
  uploadMedia: vi.fn<() => UploadHandle>(),
}));
vi.mock('../../../api/upload.ts', () => ({ uploadMedia }));
vi.mock('../../../api/index.ts', () => ({
  api: {
    listMedia,
    deleteMedia,
    listFolders,
    listTags,
  },
  apiClient: {},
}));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../../shell/Page.tsx', () => ({
  Page: ({
    subtitle,
    children,
  }: {
    readonly subtitle?: ReactNode;
    readonly children: ReactNode;
  }) => (
    <main>
      <p>{subtitle}</p>
      {children}
    </main>
  ),
}));

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

/** File `n`, last changed at 03:`minute`: the list is sorted by that time, newest first. */
const file = (n: number, minute: number, change: Partial<MediaDto> = {}): MediaDto =>
  media(n, 'image', {
    updatedAt: `2026-11-14T03:${String(minute).padStart(2, '0')}:00.000Z`,
    ...change,
  });
const checking = (n: number, minute: number) =>
  file(n, minute, { status: 'processing', width: null, height: null });
const failed = (n: number, minute: number) =>
  file(n, minute, { status: 'failed', width: null, height: null, errorCode: 'inspection_failed' });

const answer = (items: MediaDto[], usedBytes = 0) => {
  listMedia.mockResolvedValue({ items, storage: { usedBytes, limitBytes: 1_000_000 } });
};
const REST = [file(4, 4), file(3, 3), file(2, 2), file(1, 1)];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await page.viewport(1280, 900);
  listFolders.mockResolvedValue([]);
  listTags.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

/** Lets an open menu follow its button, which it does once per frame (ui/usePopover.ts). */
const frames = async (count = 3) => {
  for (let i = 0; i < count; i += 1) await new Promise((done) => requestAnimationFrame(done));
};
const wait = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await frames();
};
// Browser clicks and keys can advance the fake clock too. Count from the one that closed the menu.
const now = () => Number(vi.getMockedSystemTime());
const waitUntil = (time: number) => wait(time - now());
/** The next answer of the poll, 2 s after the last one. */
const poll = async () => {
  const reads = listMedia.mock.calls.length;
  await wait(2000);
  expect(listMedia.mock.calls.length, 'reads of the list').toBe(reads + 1);
};
// A click without a pointerdown leaves an open menu open, like the browser's Back button.
const clickOnly = (target: Locator) => {
  (target.element() as HTMLElement).click();
};
/** The numbers of the files on view, in their order, from the ids of their rows or tiles. */
const order = () =>
  [...document.querySelectorAll<HTMLElement>('main [data-testid]')]
    .flatMap(
      ({ dataset }) => /^media-library-(?:row|tile)-(\d)/.exec(dataset['testid'] ?? '')?.[1] ?? [],
    )
    .join('');

// The view is named each time: the page remembers the one chosen last, also from test to test.
async function open(items: MediaDto[], address = '/media?view=list') {
  answer(items);
  const router = createMemoryRouter([{ path: '/media', element: <MediaLibrary kind="all" /> }], {
    initialEntries: [address],
  });
  const screen = await render(
    <WithSession role="admin">
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  const actions = (n: number) => screen.getByRole('button', { name: `Actions for file-${n}.png` });
  const box = (n: number) => screen.getByRole('checkbox', { name: `Select file-${n}.png` });
  /** Closes the open menu, and answers with the time of the key itself. */
  const escape = async () => {
    let key = 0;
    document.addEventListener('keydown', () => (key = now()), { capture: true, once: true });
    (screen.getByRole('menu').element() as HTMLElement).focus();
    await userEvent.type(screen.getByRole('menu'), '{Escape}', { skipClick: true });
    await frames(2);
    expect(screen.getByRole('menu').query()).toBeNull();
    return key;
  };
  await expect.element(actions(1)).toBeVisible();
  return { screen, actions, box, escape };
}

/** Rests on "Edit tags" of file 2's open menu; the answer says what is under the pointer later. */
async function rest({ screen, actions }: Awaited<ReturnType<typeof open>>) {
  await actions(2).click();
  await frames();
  const { left, top, width, height } = screen
    .getByRole('menuitem', { name: 'Edit tags' })
    .element()
    .getBoundingClientRect();
  return () =>
    document.elementFromPoint(left + width / 2, top + height / 2)?.closest('[role="menuitem"]')
      ?.textContent;
}

describe('MediaLibrary: answers while a row menu is open (CMS-314)', () => {
  const lost = new ApiRequestError({
    code: 'network_error',
    status: 0,
    message: 'Lost.',
    fromApi: false,
  });
  const changes: readonly [string, MediaDto[], () => void][] = [
    [
      'a file further down is ready and goes to the top',
      [checking(9, 9), file(4, 4), checking(3, 3), file(2, 2), file(1, 1)],
      () => answer([checking(9, 9), file(3, 10), file(4, 4), file(2, 2), file(1, 1)]),
    ],
    [
      'the last file is ready and the line about the check goes',
      [checking(9, 9), ...REST],
      () => answer([file(9, 10), ...REST]),
    ],
    [
      'a file fails its check',
      [checking(9, 9), checking(8, 8), ...REST],
      () => answer([failed(9, 10), checking(8, 8), ...REST]),
    ],
    ['the list cannot be read', [checking(9, 9), ...REST], () => listMedia.mockRejectedValue(lost)],
    [
      'the storage fills up',
      [checking(9, 9), ...REST],
      () => answer([checking(9, 9), ...REST], 990_000),
    ],
    [
      'files were deleted and added elsewhere',
      [checking(9, 9), ...REST],
      () => answer([file(7, 11), file(6, 10), checking(9, 9), ...REST.slice(1)]),
    ],
  ];

  describe.each(['list', 'grid'])('in the %s', (view) => {
    it.each(changes)('keeps the item under the pointer when %s', async (_name, items, change) => {
      const library = await open(items, `/media?view=${view}`);
      const under = await rest(library);
      const before = order();
      expect(under()).toBe('Edit tags');
      change();
      await poll();
      expect(under()).toBe('Edit tags');
      expect(order()).toBe(before);
    });
  });

  it('shows the newest answer a second after Escape, also when no other answer comes', async () => {
    const library = await open([file(4, 4), checking(3, 3), file(2, 2), file(1, 1)]);
    const { screen, actions, escape } = library;
    await actions(2).click();
    answer([file(3, 10), file(4, 4), file(2, 2), file(1, 1)]);
    await poll();
    const reads = listMedia.mock.calls.length;
    const closed = await escape();
    expect(actions(2).query()).toHaveFocus();
    await waitUntil(closed + 900);
    expect(order()).toBe('4321');
    await waitUntil(closed + 1100);
    expect(order()).toBe('3421');
    await expect.element(actions(2)).toHaveFocus();
    expect(screen.getByTestId('media-library-processing-note').query()).toBeNull();
    expect(listMedia.mock.calls.length).toBe(reads);
  });

  it('ticks the row of the press that closes the menu and of a quick second one, whenever the poll answers', async () => {
    const start = now();
    const { actions, box } = await open([checking(9, 9), checking(3, 3), file(2, 2), file(1, 1)]);
    await actions(2).click();
    await waitUntil(start + 1900);
    answer([file(3, 10), checking(9, 9), file(2, 2), file(1, 1)]);
    // The time of the press itself: the click needs a moment to reach the page.
    let press = 0;
    document.addEventListener('pointerdown', () => (press = now()), { capture: true, once: true });
    await box(9).click();
    await frames(2);
    expect(box(9).query()).toBeChecked();
    // The poll answers 0.1 s after that press.
    await waitUntil(press + 500);
    expect(order()).toBe('9321');
    await box(9).click();
    await frames(2);
    expect(box(9).query()).not.toBeChecked();
    await waitUntil(press + 900);
    expect(order()).toBe('9321');
    await waitUntil(press + 1100);
    expect(order()).toBe('3921');
  });

  it('keeps the rows from one menu to the next and while one of two menus is left', async () => {
    const { screen, actions, escape } = await open([
      checking(9, 9),
      checking(3, 3),
      file(2, 2),
      file(1, 1),
    ]);
    await actions(2).click();
    answer([file(3, 10), checking(9, 9), file(2, 2), file(1, 1)]);
    await poll();
    await actions(3).click();
    await wait(2500);
    await expect
      .element(screen.getByRole('menu', { name: 'Actions for file-3.png' }))
      .toBeVisible();
    expect(order()).toBe('9321');
    clickOnly(actions(2));
    await expect.poll(() => screen.getByRole('menu').elements().length).toBe(2);
    await userEvent.type(screen.getByRole('menu', { name: 'Actions for file-2.png' }), '{Escape}', {
      skipClick: true,
    });
    await wait(2500);
    expect(order()).toBe('9321');
    await escape();
    await wait(1100);
    expect(order()).toBe('3921');
  });

  it('counts a second from the last menu that closed', async () => {
    const { actions, escape } = await open([
      checking(9, 9),
      checking(3, 3),
      file(2, 2),
      file(1, 1),
    ]);
    await actions(2).click();
    answer([file(3, 10), checking(9, 9), file(2, 2), file(1, 1)]);
    await poll();
    await escape();
    await wait(500);
    await actions(3).click();
    const closed = await escape();
    await waitUntil(closed + 900);
    expect(order()).toBe('9321');
    await waitUntil(closed + 1100);
    expect(order()).toBe('3921');
  });

  it('shows the newest answer at once after Refresh, which stays busy until its own answer', async () => {
    const { screen, actions } = await open([file(4, 4), checking(3, 3), file(2, 2), file(1, 1)]);
    await actions(2).click();
    answer([file(3, 10), file(4, 4), file(2, 2), file(1, 1)]);
    await poll();
    const refreshed = heldReads<MediaListResponse>();
    listMedia.mockImplementation(refreshed.read);
    const refresh = screen.getByTestId('media-library-refresh');
    await refresh.click();
    await frames(2);
    expect(order()).toBe('3421');
    expect(refresh.query()).toHaveAttribute('aria-busy', 'true');
    refreshed.all()[0]?.answer({
      items: [file(1, 11), file(3, 10), file(4, 4), file(2, 2)],
      storage: { usedBytes: 0, limitBytes: 1_000_000 },
    });
    await expect.poll(order).toBe('1342');
    await expect.element(refresh).not.toHaveAttribute('aria-busy');
  });

  const LOBBY: FolderDto = {
    id: '00000000-0000-4000-8000-0000000000f1',
    name: 'Lobby',
    itemCount: 0,
  };

  const LIFTS: TagDto = {
    id: '00000000-0000-4000-8000-0000000000f2',
    name: 'Lifts',
    scope: 'media',
    colour: 'slate',
    usageCount: 0,
  };

  const NINE = Array.from({ length: 9 }, (_, n) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    name: `A rather long name ${n}`,
  }));

  it('keeps the item under the pointer when the folders answer late', async () => {
    const late = heldReads<FolderDto[]>();
    listFolders.mockImplementation(late.read);
    const library = await open(REST);
    const under = await rest(library);
    late.live()[0]?.answer(NINE.map((folder) => ({ ...folder, itemCount: 0 })));
    await frames();
    expect(under()).toBe('Edit tags');
    await library.escape();
    await wait(1100);
    expect(library.screen.getByTestId('media-library-folder').first().query()).toBeVisible();
  });

  it('keeps the item under the pointer when the tags answer late', async () => {
    const late = heldReads<TagDto[]>();
    listTags.mockImplementation(late.read);
    const library = await open(REST);
    const under = await rest(library);
    late
      .live()[0]
      ?.answer(NINE.map((tag) => ({ ...tag, scope: 'media', colour: 'slate', usageCount: 0 })));
    await frames();
    expect(under()).toBe('Edit tags');
    await library.escape();
    await wait(1100);
    expect(library.screen.getByText('A rather long name 0').query()).toBeVisible();
  });

  it('shows a later answer about the tags and folders at once', async () => {
    const { screen, actions } = await open(REST);
    const lateTags = heldReads<TagDto[]>();
    const lateFolders = heldReads<FolderDto[]>();
    listTags.mockImplementation(lateTags.read);
    listFolders.mockImplementation(lateFolders.read);
    await screen.getByTestId('media-library-refresh').click();
    await actions(2).click();
    lateTags.live()[0]?.answer([LIFTS]);
    lateFolders.live()[0]?.answer([LOBBY]);
    await frames();
    expect(screen.getByRole('menu').query()).toBeVisible();
    expect(screen.getByText('Lifts').query()).toBeVisible();
    expect(screen.getByTestId('media-library-folder').query()).toBeVisible();
  });

  it.each([
    ['Move to folder', 'radio', { name: /Lobby/, checked: true }],
    ['Edit tags', 'option', { name: /Lifts/, selected: true }],
  ] as const)(
    'opens "%s" with the newest answer about the file, not with the row as it was',
    async (action, role, chosen) => {
      listFolders.mockResolvedValue([LOBBY]);
      listTags.mockResolvedValue([LIFTS]);
      const { screen, actions } = await open([checking(9, 9), ...REST]);
      await actions(2).click();
      answer([
        file(2, 10, { folderId: LOBBY.id, tagIds: [LIFTS.id] }),
        checking(9, 9),
        file(4, 4),
        file(3, 3),
        file(1, 1),
      ]);
      await poll();
      // The chips stand still with the rows.
      expect(screen.getByTestId('media-library-folder').query()).toHaveTextContent('Lobby 0 files');
      await screen.getByRole('menuitem', { name: action }).click();
      await expect.element(screen.getByRole('dialog').getByRole(role, chosen)).toBeVisible();
    },
  );

  it('keeps the menu of a file as it opened, and offers Add to playlist when it opens again', async () => {
    const { screen, actions, escape } = await open([checking(9, 9), checking(2, 2), file(1, 1)]);
    const addTo = screen.getByRole('menuitem', { name: /^Add to playlist/ });
    const bounds = () => {
      const { x, y, width, height } = screen.getByRole('menu').element().getBoundingClientRect();
      return { x, y, width, height };
    };
    await actions(2).click();
    await frames();
    // The menu scales up as it opens. Measure it at full size.
    const menu = screen.getByRole('menu').element();
    await Promise.all(menu.getAnimations().map((animation) => animation.finished));
    const before = bounds();
    answer([checking(9, 9), file(2, 10), file(1, 1)]);
    await poll();
    expect(bounds()).toEqual(before);
    expect(addTo.query()).toHaveAttribute('aria-disabled', 'true');
    await escape();
    await wait(500);
    await actions(2).click();
    await frames(2);
    expect(addTo.query()).not.toHaveAttribute('aria-disabled');
  });

  it('lets go when the change of view takes the open menu away', async () => {
    const { screen, actions } = await open([checking(9, 9), ...REST]);
    await actions(2).click();
    clickOnly(screen.getByRole('radio', { name: 'Grid' }));
    await frames(2);
    expect(screen.getByRole('menu').query()).toBeNull();
    answer([file(3, 10), checking(9, 9), file(4, 4), file(2, 2), file(1, 1)]);
    await poll();
    await expect.poll(order).toBe('39421');
  });

  it('applies a filter at once while the menu is open', async () => {
    const { screen, actions } = await open([checking(9, 9), ...REST]);
    await actions(2).click();
    clickOnly(screen.getByTestId('media-library-status-filter').getByText('Ready'));
    await frames(2);
    expect(order()).toBe('4321');
    expect(screen.getByRole('menu').query()).toBeVisible();
  });

  it("shows the person's own delete at once and moves focus to the next file", async () => {
    const { screen, actions } = await open([file(5, 5), ...REST]);
    deleteMedia.mockResolvedValue();
    await actions(3).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    answer([file(5, 5), file(4, 4), file(2, 2), file(1, 1)]);
    // Let React paint without advancing the one-second timer.
    await screen.getByTestId('media-library-delete-confirm').click();
    await frames(2);
    expect(order()).toBe('5421');
    await expect.element(actions(2)).toHaveFocus();
  });

  /** A file from the computer let go over the page: no pointerdown, so an open menu stays. */
  const drop = () => {
    const upload = heldReads<UploadOutcome>();
    uploadMedia.mockImplementation(() => ({ done: upload.read(), cancel: () => undefined }));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['image'], 'new.png', { type: 'image/png' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer }));
    return upload;
  };

  it('keeps the item under the pointer when an upload that carried on ends', async () => {
    const library = await open(REST);
    const upload = drop();
    await library.screen.getByRole('button', { name: 'Done' }).click();
    await expect.element(library.screen.getByTestId('media-library-uploads-status')).toBeVisible();
    const under = await rest(library);
    answer([checking(9, 9), ...REST]);
    const reads = listMedia.mock.calls.length;
    upload.all()[0]?.answer({ kind: 'uploaded', media: checking(9, 9) });
    await expect.poll(() => listMedia.mock.calls.length).toBe(reads + 1);
    await frames();
    expect(under()).toBe('Edit tags');
    expect(order()).toBe('4321');
    await library.escape();
    await wait(1100);
    expect(order()).toBe('94321');
  });

  it('keeps the rows when an upload ends in the second after a menu closed', async () => {
    const library = await open(REST);
    const upload = drop();
    await library.screen.getByRole('button', { name: 'Done' }).click();
    await library.actions(2).click();
    await library.escape();
    answer([checking(9, 9), ...REST]);
    const reads = listMedia.mock.calls.length;
    upload.all()[0]?.answer({ kind: 'uploaded', media: checking(9, 9) });
    await vi.waitFor(() => expect(listMedia.mock.calls.length).toBe(reads + 1), { interval: 0 });
    await frames();
    expect(order()).toBe('4321');
    await wait(1100);
    expect(order()).toBe('94321');
  });

  it('follows a dropped file in the dialog although a menu is still open', async () => {
    const { screen, actions } = await open(REST);
    await actions(2).click();
    const upload = drop();
    answer([checking(9, 9), ...REST]);
    const row = screen.getByTestId('media-library-upload-row');
    await expect.element(row).toBeVisible();
    upload.all()[0]?.answer({ kind: 'uploaded', media: checking(9, 9) });
    await expect.element(row).toHaveAttribute('data-verdict', 'checking');
    answer([file(9, 10), ...REST]);
    await poll();
    await expect.element(row).toHaveAttribute('data-verdict', 'ready');
  });
});

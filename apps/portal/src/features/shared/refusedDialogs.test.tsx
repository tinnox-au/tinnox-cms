/**
 * What the dialogs that change many items do with a refusal that every item and every retry would
 * meet: the member's role, or an organisation that is read-only (409 `licence_required`). And a
 * refused new tag or folder stays in view: the session read again after a licence refusal takes
 * the key away, and must not take the message with it.
 */
import type { DisplayDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { display } from '../../dialogScans.test-support.tsx';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { AssignFailureNotice } from '../displays/list/ScreenNotices.tsx';
import { AssignToScreens } from './AssignToScreens.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { MoveToFolderDialog } from './MoveToFolderDialog.tsx';
import { TagsDialog } from './TagsDialog.tsx';
import type { FoldersResource } from './useFolders.ts';
import type { TagsResource } from './useTags.ts';

// Every endpoint is a mock; each test answers the ones it reads.
vi.mock('../../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
  };
});

afterEach(() => {
  vi.resetAllMocks();
});

const T = '2026-12-13T03:00:00.000Z';
const nothing = () => undefined;

const REFUSALS = [
  ['the role', 403, 'forbidden'],
  ['a read-only organisation', 409, 'licence_required'],
] as const;

const refusalOf = (status: number, code: 'forbidden' | 'licence_required' | 'not_found') =>
  new ApiRequestError({ status, code, message: 'Refused by the API.', fromApi: true });

const LICENCE_REFUSAL = refusalOf(409, 'licence_required');

const MENU_BOARD = { id: ID(30), name: 'Menu board', scope: 'media', colour: 'teal' } as const;
const TAGS: TagsResource = {
  scope: 'media',
  status: 'ready',
  tags: [{ ...MENU_BOARD, usageCount: 0 }],
  byId: new Map([[MENU_BOARD.id, { ...MENU_BOARD, usageCount: 0 }]]),
  error: null,
  refreshError: null,
  reload: nothing,
  added: nothing,
};
const FOLDERS: FoldersResource = {
  status: 'ready',
  folders: [{ id: ID(40), name: 'Menus', itemCount: 1 }],
  byId: new Map(),
  error: null,
  refreshError: null,
  reload: nothing,
  added: nothing,
};
const FILES = [
  { id: ID(1), name: 'Breakfast', folderId: null, tagIds: [] },
  { id: ID(2), name: 'Lunch', folderId: null, tagIds: [] },
];

const PLAYLIST: PlaylistSummaryDto = {
  id: ID(8),
  name: 'Foyer loop',
  description: null,
  itemCount: 2,
  totalDurationMs: 20_000,
  kinds: ['image'],
  previewMediaIds: [],
  previewFit: null,
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};

const PUSH: PushContextValue = {
  plan: { items: [], pendingCount: 0 },
  planError: null,
  pendingCount: 0,
  refresh: nothing,
  openDialog: nothing,
  openPush: nothing,
  refreshPending: nothing,
};

const tagsDialog = (allowCreate = true) => (
  <ToastProvider>
    <TagsDialog open onClose={nothing} items={FILES} tags={TAGS} allowCreate={allowCreate} />
  </ToastProvider>
);
const moveDialog = (allowCreate = true) => (
  <ToastProvider>
    <MoveToFolderDialog
      open
      onClose={nothing}
      items={FILES}
      folders={FOLDERS}
      allowCreate={allowCreate}
    />
  </ToastProvider>
);

const assignFailure = (error: ApiRequestError) => (
  <AssignFailureNotice
    failure={{
      playlist: PLAYLIST,
      failed: [{ item: display(1, { name: 'Lobby' }), error }],
      doneCount: 0,
      total: 1,
      push: false,
      unsure: false,
    }}
    retrying={false}
    onRetry={nothing}
    onDismiss={nothing}
  />
);

describe.each(REFUSALS)('refused by %s for every item', (_why, status, code) => {
  it('the tags dialog offers no second try', async () => {
    vi.mocked(api.patchMedia).mockRejectedValue(refusalOf(status, code));
    const screen = await render(tagsDialog());
    await screen.getByRole('option', { name: 'Menu board' }).click();
    await screen.getByRole('button', { name: 'Save tags' }).click();
    await expect.element(screen.getByText(/Refused by the API/).first()).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });

  it('the move dialog offers no second try', async () => {
    vi.mocked(api.patchMedia).mockRejectedValue(refusalOf(status, code));
    const screen = await render(moveDialog());
    await screen.getByRole('radio', { name: /Menus/ }).click();
    await screen.getByRole('button', { name: 'Move here' }).click();
    await expect.element(screen.getByText(/Refused by the API/).first()).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });

  it('assigning a playlist to screens offers no second try', async () => {
    const lobby: DisplayDto = display(1, { name: 'Lobby', assignedPlaylist: null });
    vi.mocked(api.listDisplays).mockResolvedValue([lobby]);
    vi.mocked(api.listDisplayStatuses).mockResolvedValue([]);
    vi.mocked(api.listTags).mockResolvedValue([]);
    vi.mocked(api.getPushPlan).mockResolvedValue({ items: [], pendingCount: 0 });
    vi.mocked(api.patchDisplay).mockRejectedValue(refusalOf(status, code));
    const screen = await render(
      <MemoryRouter>
        <WithSession role="owner">
          <ToastProvider>
            <PushContext value={PUSH}>
              <AssignToScreens
                kind="playlist"
                item={PLAYLIST}
                onClose={nothing}
                onAssigned={nothing}
              />
            </PushContext>
          </ToastProvider>
        </WithSession>
      </MemoryRouter>,
    );
    await screen.getByRole('checkbox', { name: /Lobby/ }).click();
    await screen.getByRole('button', { name: 'Push to 1 screen' }).click();
    await expect.element(screen.getByText(/Refused by the API/).first()).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });

  it('the notice of a content assignment on the Screens page offers none', async () => {
    const screen = await render(assignFailure(refusalOf(status, code)));
    await expect.element(screen.getByText(/Refused by the API/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });
});

it('the notice of a content assignment offers a second try after any other failure', async () => {
  const screen = await render(assignFailure(refusalOf(404, 'not_found')));
  await expect.element(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
});

describe('a new tag or folder refused by the licence, once the session says read-only', () => {
  it('keeps the refused tag and its message in the tags dialog', async () => {
    vi.mocked(api.createTag).mockRejectedValue(LICENCE_REFUSAL);
    const screen = await render(tagsDialog());
    await screen.getByRole('combobox').fill('Dinner');
    const create = screen.getByRole('button', { name: 'Create tag' });
    await create.click();
    await expect.element(screen.getByText(/Refused by the API/)).toBeVisible();
    await screen.rerender(tagsDialog(false));
    await expect.element(screen.getByText(/Refused by the API/)).toBeVisible();
    await expect.element(screen.getByRole('combobox')).toHaveValue('Dinner');
    await expect.element(create).toHaveFocus();
  });

  it('keeps the refused folder and its message in the move dialog', async () => {
    vi.mocked(api.createFolder).mockRejectedValue(LICENCE_REFUSAL);
    const screen = await render(moveDialog());
    await screen.getByTestId('shared-move-dialog-new').click();
    await screen.getByRole('textbox').fill('Dinner');
    const create = screen.getByRole('button', { name: 'Create folder' });
    await create.click();
    await expect.element(screen.getByText(/Refused by the API/)).toBeVisible();
    await screen.rerender(moveDialog(false));
    await expect.element(screen.getByText(/Refused by the API/)).toBeVisible();
    await expect.element(screen.getByRole('textbox')).toHaveValue('Dinner');
    // The button is still what it looks like: a press sends the folder again.
    await create.click();
    expect(api.createFolder).toHaveBeenCalledTimes(2);
  });
});

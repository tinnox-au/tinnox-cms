import type { DisplayDto, LayoutDto, PushPlanResponse, Role } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { display } from './layoutEditor.test-support.tsx';
import { LayoutsPage } from './LayoutsPage.tsx';

const {
  listLayouts,
  getLayout,
  duplicateLayout,
  deleteLayout,
  listDisplays,
  listDisplayStatuses,
  listTags,
  patchDisplay,
  getPushPlan,
} = vi.hoisted(() => ({
  listLayouts: vi.fn<() => Promise<LayoutDto[]>>(),
  getLayout: vi.fn<(id: string) => Promise<LayoutDto>>(),
  duplicateLayout: vi.fn<(layout: LayoutDto) => Promise<LayoutDto>>(),
  deleteLayout: vi.fn<(id: string) => Promise<void>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<[]>>(),
  listTags: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
  patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  getPushPlan: vi.fn<() => Promise<PushPlanResponse>>(() =>
    Promise.resolve({ items: [], pendingCount: 0 }),
  ),
}));
vi.mock('../../api/index.ts', () => ({
  api: {
    listLayouts,
    getLayout,
    duplicateLayout,
    deleteLayout,
    listDisplays,
    listDisplayStatuses,
    listTags,
    patchDisplay,
    getPushPlan,
  },
}));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const T = '2026-11-18T03:00:00.000Z';

function layout(n: number): LayoutDto {
  return {
    id: ID(n),
    name: `Layout ${String(n)}`,
    description: null,
    zones: [
      {
        playlist: { id: ID(8), name: 'Menu' },
        name: null,
        x: 0,
        y: 0,
        width: 10_000,
        height: 8500,
      },
      {
        playlist: { id: ID(9), name: 'Ticker' },
        name: null,
        x: 0,
        y: 8500,
        width: 10_000,
        height: 1500,
      },
    ],
    assignedDisplayCount: 0,
    scheduleCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

const ONE = layout(1);
/** What the screens of a push were chosen for. */
const CONTENT = { kind: 'layout', id: ONE.id } as const;
const TWO = layout(2);
const THREE = layout(3);

function Address() {
  return <output aria-label="Address">{useLocation().pathname}</output>;
}

const openDialog = vi.fn<PushContextValue['openDialog']>();
const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

async function renderPage(
  items: LayoutDto[],
  role: Role = 'admin',
  plan: PushContextValue['plan'] = null,
) {
  listLayouts.mockResolvedValue(items);
  return render(
    <WithSession role={role}>
      <ToastProvider>
        <PushContext value={{ ...PUSH, plan }}>
          <MemoryRouter initialEntries={['/layouts']}>
            <LayoutsPage />
            <Address />
          </MemoryRouter>
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('LayoutsPage', () => {
  it('EAX-14: puts focus on the next layout after a delete, else the previous one, else Create layout', async () => {
    deleteLayout.mockResolvedValue();
    const screen = await renderPage([ONE, TWO, THREE]);
    const dialog = screen.getByTestId('layouts-delete-dialog');
    const remove = async (which: LayoutDto, after: LayoutDto[]) => {
      await screen.getByRole('button', { name: `Actions for ${which.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      listLayouts.mockResolvedValue(after);
      await screen.getByTestId('layouts-delete-dialog-confirm').click();
      await expect.element(dialog).not.toBeVisible();
    };
    await remove(TWO, [ONE, THREE]);
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Layout 3' }))
      .toHaveFocus();
    await remove(THREE, [ONE]);
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Layout 1' }))
      .toHaveFocus();
    await remove(ONE, []);
    await expect.element(screen.getByTestId('layouts-create')).toHaveFocus();
  });

  it('says which layouts schedules use, beside what it says of the screens', async () => {
    const screen = await renderPage([{ ...ONE, scheduleCount: 2 }, TWO]);
    await expect
      .element(screen.getByTestId(`layouts-row-${ONE.id}`))
      .toMatchTextContent(/Not assigned.*Used by 2 schedules/);
    await expect
      .element(screen.getByTestId(`layouts-row-${TWO.id}`))
      .not.toMatchTextContent(/Used by/);
  });

  it('gives the number of zones of each layout, and sorts by it', async () => {
    const [main, band] = ONE.zones;
    if (main === undefined || band === undefined) throw new Error('two zones expected');
    const three = { ...TWO, zones: [main, band, { ...band, y: 0 }] };
    const screen = await renderPage([ONE, three, THREE]);
    const cell = (of: LayoutDto, text: string) =>
      screen.getByTestId(`layouts-row-${of.id}`).getByRole('cell', { name: text, exact: true });
    await expect.element(cell(ONE, '2')).toBeVisible();
    await expect.element(cell(three, '3')).toBeVisible();
    const sortByZones = screen.getByRole('button', { name: 'Zones' });
    const last = () => screen.getByRole('row').elements().at(-1)?.textContent;
    await sortByZones.click();
    await expect.poll(last).toContain(three.name);
    await sortByZones.click();
    await expect.poll(last).not.toContain(three.name);
  });

  it('EAX-14: Escape and Cancel put focus back on the row menu that asked', async () => {
    const screen = await renderPage([ONE, TWO]);
    const dialog = screen.getByTestId('layouts-delete-dialog');
    const actions = screen.getByRole('button', { name: 'Actions for Layout 2' });

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    const cancel = screen.getByTestId('layouts-delete-dialog-cancel');
    await expect.element(cancel).toHaveFocus();
    await userEvent.type(cancel, '{Escape}');
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await cancel.click();
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();
    expect(deleteLayout).not.toHaveBeenCalled();
  });

  it('puts focus in the search field when Clear search brings the list back', async () => {
    const screen = await renderPage([ONE, TWO]);
    const search = screen.getByTestId('layouts-search');
    await search.fill('zzzz');
    await screen.getByText('Clear search').click();
    await expect.element(screen.getByTestId(`layouts-row-${ONE.id}`)).toBeVisible();
    await expect.element(search).toHaveValue('');
    await expect.element(search).toHaveFocus();
  });
});

describe('LayoutsPage: duplicating a layout (CMS-188)', () => {
  const COPY: LayoutDto = { ...layout(4), name: 'Copy of Layout 1' };
  const lost = () =>
    new ApiRequestError({
      status: 0,
      code: 'network_error',
      message: 'The server could not be reached.',
      fromApi: false,
    });

  type Screen = Awaited<ReturnType<typeof renderPage>>;
  async function openMenu(screen: Screen) {
    await screen.getByRole('button', { name: 'Actions for Layout 1' }).click();
  }
  async function pressDuplicate(screen: Screen) {
    await openMenu(screen);
    await screen.getByRole('menuitem', { name: 'Duplicate' }).click();
  }

  it('copies the layout as it is stored now, lists the copy and offers to open it', async () => {
    const screen = await renderPage([ONE]);
    // Saved elsewhere since the list was read.
    const stored: LayoutDto = { ...ONE, zones: [...ONE.zones].reverse() };
    getLayout.mockResolvedValue(stored);
    duplicateLayout.mockImplementation(() => {
      listLayouts.mockResolvedValue([ONE, COPY]);
      return Promise.resolve(COPY);
    });
    await pressDuplicate(screen);
    await expect.element(screen.getByText('Duplicated as “Copy of Layout 1”')).toBeVisible();
    expect(getLayout).toHaveBeenCalledExactlyOnceWith(ONE.id);
    expect(duplicateLayout).toHaveBeenCalledExactlyOnceWith(stored);
    await expect.element(screen.getByTestId(`layouts-row-${COPY.id}`)).toBeVisible();
    await screen.getByRole('button', { name: 'Open copy' }).click();
    await expect.element(screen.getByLabelText('Address')).toHaveTextContent(`/layouts/${COPY.id}`);
  });

  it('makes one copy however often it is pressed before the answer', async () => {
    const screen = await renderPage([ONE]);
    let answer: (copy: LayoutDto) => void = () => undefined;
    getLayout.mockResolvedValue(ONE);
    duplicateLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await openMenu(screen);
    await screen.getByRole('menuitem', { name: 'Duplicate' }).dblClick();
    await openMenu(screen);
    const item = screen.getByRole('menuitem', { name: 'Duplicate' });
    await expect.element(item).toHaveAttribute('aria-disabled', 'true');
    await item.click({ force: true });
    expect(getLayout).toHaveBeenCalledOnce();
    expect(duplicateLayout).toHaveBeenCalledOnce();
    answer(COPY);
    await expect.element(screen.getByText('Duplicated as “Copy of Layout 1”')).toBeVisible();
  });

  it('says why a refused copy was not made, until the next press, which makes one', async () => {
    const screen = await renderPage([ONE]);
    getLayout.mockResolvedValue(ONE);
    duplicateLayout.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        fromApi: true,
        code: 'validation_failed',
        message: 'A playlist in this layout does not exist or was deleted.',
      }),
    );
    await pressDuplicate(screen);
    const notice = screen.getByRole('alert').filter({ hasText: '“Layout 1” was not duplicated' });
    await expect
      .element(notice.getByText(/A playlist in this layout does not exist/))
      .toBeVisible();
    duplicateLayout.mockResolvedValue(COPY);
    await pressDuplicate(screen);
    await expect.element(screen.getByText('Duplicated as “Copy of Layout 1”')).toBeVisible();
    await expect.element(notice).not.toBeInTheDocument();
  });

  it('says a copy may exist when the answer is lost, and reads the list again', async () => {
    const screen = await renderPage([ONE]);
    getLayout.mockResolvedValue(ONE);
    duplicateLayout.mockImplementation(() => {
      listLayouts.mockResolvedValue([ONE, COPY]);
      return Promise.reject(lost());
    });
    await pressDuplicate(screen);
    await expect
      .element(screen.getByText('Duplicating “Layout 1” could not be confirmed'))
      .toBeVisible();
    await expect.element(screen.getByText(/look for the copy there/)).toBeVisible();
    await expect.element(screen.getByTestId(`layouts-row-${COPY.id}`)).toBeVisible();
  });

  it('says no copy was made when the layout could not be read', async () => {
    const screen = await renderPage([ONE]);
    getLayout.mockRejectedValue(lost());
    await pressDuplicate(screen);
    const title = screen.getByText('“Layout 1” was not duplicated');
    await expect.element(title).toBeVisible();
    expect(duplicateLayout).not.toHaveBeenCalled();
    await screen.getByRole('button', { name: 'Dismiss' }).click();
    await expect.element(title).not.toBeInTheDocument();
  });

  it('is offered to an editor between Edit and Delete, and a Viewer has no menu', async () => {
    const editor = await renderPage([ONE], 'editor');
    await openMenu(editor);
    await expect
      .poll(() =>
        editor
          .getByRole('menuitem')
          .elements()
          .map((item) => item.textContent),
      )
      .toEqual(['Edit', 'Push this layout', 'Duplicate', 'Delete']);
    await editor.unmount();

    const viewer = await renderPage([ONE], 'viewer');
    await expect.element(viewer.getByTestId(`layouts-row-${ONE.id}`)).toBeVisible();
    expect(viewer.getByTestId('layouts-row-menu').query()).toBeNull();
  });
});

describe('LayoutsPage: "Push this layout"', () => {
  it('assigns the chosen screens one by one, says which was refused and why, and pushes to none by itself', async () => {
    const screen = await renderPage([ONE]);
    const playing = {
      ...display(11, 1920, 1080, null),
      assignedPlaylist: { id: ID(8), name: 'Menu' },
    };
    listDisplays.mockResolvedValue([
      playing,
      display(12, 1920, 1080, null),
      display(13, 1920, 1080, ONE.id),
    ]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValueOnce(display(11, 1920, 1080, ONE.id)).mockRejectedValueOnce(
      new ApiRequestError({
        status: 404,
        fromApi: true,
        code: 'not_found',
        message: 'This screen does not exist or was deleted.',
      }),
    );
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await expect.element(picker.getByText('Has this layout')).toBeVisible();
    await picker.getByRole('checkbox', { name: /^Screen 11/ }).click();
    await expect
      .element(
        picker.getByText(/A screen that has a playlist or a schedule gets this layout instead\./),
      )
      .toMatchTextContent(/Screens need player 0\.5\.0 or later to show a layout\./);
    await picker.getByRole('checkbox', { name: /^Screen 12/ }).click();
    listLayouts.mockResolvedValue([{ ...ONE, assignedDisplayCount: 1 }]);
    await picker.getByRole('checkbox', { name: /^Screen 13/ }).click();
    await picker.getByRole('button', { name: 'Push to 3 screens' }).click();

    // Of the two that lacked it; the third had it already.
    const result = screen.getByRole('dialog', { name: 'Assigned to 1 of 2 screens' });
    await expect.element(result).toBeVisible();
    await expect
      .element(result.getByText(/was assigned to 1 screen\. 1 other screen had it already\./))
      .toBeVisible();
    expect(patchDisplay.mock.calls).toEqual([
      [ID(11), { assignedLayoutId: ONE.id }],
      [ID(12), { assignedLayoutId: ONE.id }],
    ]);
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(12)}`))
      .toMatchTextContent(/This screen does not exist or was deleted\./);
    // The list counts the screen that was assigned.
    await expect
      .element(screen.getByTestId(`layouts-row-${ONE.id}`))
      .toMatchTextContent(/1 screen/);

    expect(openDialog).not.toHaveBeenCalled();
    // "Push now" is for those that have it: the one assigned now and the one that had it.
    await screen.getByTestId('layouts-assign-push').click();
    const have = [ID(11), ID(13)];
    expect(openDialog).toHaveBeenCalledExactlyOnceWith({
      only: have,
      preselect: have,
      content: CONTENT,
    });
    await expect.element(result).not.toBeInTheDocument();
  });

  it('assigns, and asks for the push in the same press, whose result the push dialog shows', async () => {
    const screen = await renderPage([ONE]);
    listDisplays.mockResolvedValue([display(11, 1920, 1080, null), display(12, 1920, 1080, null)]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay
      .mockResolvedValueOnce(display(11, 1920, 1080, ONE.id))
      .mockResolvedValueOnce(display(12, 1920, 1080, ONE.id));
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await picker.getByRole('checkbox', { name: 'All screens' }).click();
    await picker.getByRole('button', { name: 'Push to 2 screens' }).click();
    await expect.poll(() => openDialog.mock.calls).toHaveLength(1);
    const both = [ID(11), ID(12)];
    expect(openDialog).toHaveBeenCalledWith({
      only: both,
      preselect: both,
      send: { kind: 'layout', id: ONE.id },
    });
    expect(patchDisplay.mock.calls).toEqual(both.map((id) => [id, { assignedLayoutId: ONE.id }]));
    await expect.element(picker).not.toBeVisible();
    expect(screen.getByTestId('layouts-assign-result').query()).toBeNull();
  });

  it('after a failure still offers the push for the screens that have it, and "Try again" pushes nothing by itself', async () => {
    const screen = await renderPage([ONE]);
    listDisplays.mockResolvedValue([
      display(12, 1920, 1080, null),
      display(13, 1920, 1080, ONE.id),
    ]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 503,
          fromApi: true,
          code: 'service_unavailable',
          message: 'Try again in a moment.',
        }),
      )
      .mockResolvedValueOnce(display(12, 1920, 1080, ONE.id));
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await picker.getByRole('checkbox', { name: /^Screen 12/ }).click();
    await picker.getByRole('checkbox', { name: /^Screen 13/ }).click();
    await picker.getByRole('button', { name: 'Push to 2 screens' }).click();
    await expect
      .element(screen.getByTestId('layouts-assign-result').getByRole('alert'))
      .toMatchTextContent(/Nothing was pushed\./);
    // Screen 13 had the layout already and still waits for the push.
    await expect.element(screen.getByTestId('layouts-assign-push')).toHaveTextContent('Push now');

    await screen.getByTestId('layouts-assign-retry').click();
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(12)}`))
      .toHaveAttribute('data-outcome', 'assigned');
    expect(openDialog).not.toHaveBeenCalled();
    await screen.getByTestId('layouts-assign-push').click();
    const both = [ID(12), ID(13)];
    expect(openDialog).toHaveBeenCalledExactlyOnceWith({
      only: both,
      preselect: both,
      content: CONTENT,
    });
  });

  it('does not say that a screen was not assigned once its answer was lost, whatever the retry says', async () => {
    const screen = await renderPage([ONE]);
    listDisplays.mockResolvedValue([
      display(12, 1920, 1080, null),
      display(13, 1920, 1080, ONE.id),
    ]);
    listDisplayStatuses.mockResolvedValue([]);
    const failure = (status: number, code: ApiRequestError['code'], message: string) =>
      new ApiRequestError({ status, fromApi: status !== 0, code, message });
    patchDisplay
      .mockRejectedValueOnce(failure(0, 'network_error', 'No answer.'))
      .mockRejectedValueOnce(failure(404, 'not_found', 'This screen was deleted.'));
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await picker.getByRole('checkbox', { name: 'All screens' }).click();
    await picker.getByRole('button', { name: 'Push to 2 screens' }).click();
    const title = screen.getByRole('dialog', { name: 'Some changes could not be confirmed' });
    await expect.element(title).toBeVisible();
    // The one that had it is part of what was chosen, so the result names it.
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(13)}`))
      .toMatchTextContent(/Had it already/);

    await screen.getByTestId('layouts-assign-retry').click();
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(12)}`))
      .toMatchTextContent(/This screen was deleted\. An earlier answer was lost.*Not confirmed/);
    await expect.element(title).toBeVisible();
    await expect
      .element(screen.getByTestId('layouts-assign-result').getByRole('alert'))
      .toMatchTextContent(/may or may not have assigned.*Nothing was pushed\./);
  });

  it('after "Assign only" offers the push for every screen that was ticked', async () => {
    const screen = await renderPage([ONE]);
    listDisplays.mockResolvedValue([
      display(12, 1920, 1080, null),
      display(13, 1920, 1080, ONE.id),
    ]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValue(display(12, 1920, 1080, ONE.id));
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await picker.getByRole('checkbox', { name: 'All screens' }).click();
    await picker.getByRole('button', { name: 'Assign only' }).click();
    // Both are listed; only the one that was assigned is counted as that.
    await expect
      .element(screen.getByTestId('layouts-assign-result').getByRole('status'))
      .toMatchTextContent(/was assigned to 1 screen\. 1 other screen had it already\./);
    await screen.getByTestId('layouts-assign-push').click();
    expect(patchDisplay).toHaveBeenCalledOnce();
    const both = [ID(12), ID(13)];
    expect(openDialog).toHaveBeenCalledExactlyOnceWith({
      only: both,
      preselect: both,
      content: CONTENT,
    });
  });

  it('says no more of a screen the plan shows with something else than what was done', async () => {
    const row = (n: number, layout: { readonly id: string; readonly name: string }) => ({
      display: { id: ID(n), name: `Screen ${String(n)}` },
      playlist: { id: ID(8), name: 'Menu' },
      schedule: null,
      layout,
      state: 'changes' as const,
      issues: [],
      lastPushedAt: '2026-11-14T03:00:00.000Z',
    });
    const screen = await renderPage([ONE], 'admin', {
      items: [row(12, { id: ONE.id, name: ONE.name }), row(13, { id: ID(99), name: 'Other' })],
      pendingCount: 2,
    });
    listDisplays.mockResolvedValue([
      display(12, 1920, 1080, null),
      display(13, 1920, 1080, ONE.id),
    ]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValue(display(12, 1920, 1080, ONE.id));
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await picker.getByRole('checkbox', { name: 'All screens' }).click();
    await picker.getByRole('button', { name: 'Assign only' }).click();
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(12)}`))
      .toMatchTextContent(/Assigned.*Changes waiting/);
    // Not "Checking what is waiting" for ever; and the plan may be from before the assignment.
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(13)}`))
      .toHaveTextContent('Screen 13 Had it already');
  });

  it('reads the push state of the layout that was assigned, and offers no push where it is blocked', async () => {
    const screen = await renderPage([ONE], 'admin', {
      items: [
        {
          display: { id: ID(11), name: 'Screen 11' },
          playlist: { id: ID(8), name: 'Menu' },
          schedule: null,
          layout: { id: ONE.id, name: ONE.name },
          state: 'blocked',
          issues: [{ path: 'playlist', message: 'The playlist is empty.', code: 'playlist_empty' }],
          lastPushedAt: null,
        },
      ],
      pendingCount: 0,
    });
    listDisplays.mockResolvedValue([display(11, 1920, 1080, null)]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValue(display(11, 1920, 1080, ONE.id));
    await screen.getByTestId('layouts-row-menu').click();
    await screen.getByRole('menuitem', { name: 'Push this layout' }).click();
    const picker = screen.getByTestId('layouts-assign-picker');
    await picker.getByRole('checkbox', { name: /^Screen 11/ }).click();
    await picker.getByRole('button', { name: 'Assign only' }).click();
    await expect
      .element(screen.getByTestId(`layouts-assign-row-${ID(11)}`))
      .toMatchTextContent(/Blocked/);
    await expect.element(screen.getByTestId('layouts-assign-nothing-waiting')).toBeVisible();
    await expect
      .element(screen.getByTestId('layouts-assign-push'))
      .toHaveTextContent('Open Push to screens');
  });
});

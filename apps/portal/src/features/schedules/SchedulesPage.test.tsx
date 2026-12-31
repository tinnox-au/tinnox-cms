import {
  DisplayDtoSchema,
  type DisplayDto,
  type PushPlanResponse,
  type ScheduleDto,
  type ScheduleSummaryDto,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { heldReads } from '../../hooks/heldReads.test-support.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { display } from '../layouts/layoutEditor.test-support.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { SchedulesPage } from './SchedulesPage.tsx';

const {
  listSchedules,
  getSchedule,
  duplicateSchedule,
  deleteSchedule,
  listDisplays,
  listDisplayStatuses,
  listTags,
  patchDisplay,
  getPushPlan,
  push,
} = vi.hoisted(() => ({
  listSchedules: vi.fn<() => Promise<ScheduleSummaryDto[]>>(),
  getSchedule: vi.fn<(id: string) => Promise<ScheduleDto>>(),
  duplicateSchedule: vi.fn<(schedule: ScheduleDto) => Promise<ScheduleDto>>(),
  deleteSchedule: vi.fn<(id: string) => Promise<void>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
  listTags: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
  patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  getPushPlan: vi.fn<() => Promise<PushPlanResponse>>(() =>
    Promise.resolve({ items: [], pendingCount: 0 }),
  ),
  push: vi.fn(),
}));
vi.mock('../../api/index.ts', () => ({
  api: {
    listSchedules,
    getSchedule,
    duplicateSchedule,
    deleteSchedule,
    listDisplays,
    listDisplayStatuses,
    listTags,
    patchDisplay,
    getPushPlan,
    push,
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

function schedule(n: number): ScheduleSummaryDto {
  return {
    id: ID(n),
    name: `Schedule ${String(n)}`,
    description: null,
    defaultPlaylist: { id: ID(8), name: 'Lobby loop' },
    eventCount: 0,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

const ONE = schedule(1);
const TWO = schedule(2);
const THREE = schedule(3);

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

async function renderPage(items: ScheduleSummaryDto[], session = sessionFor('admin')) {
  listSchedules.mockResolvedValue(items);
  return render(
    <AuthenticatedProvider session={session}>
      <ToastProvider>
        <PushContext value={PUSH}>
          <MemoryRouter initialEntries={['/schedules']}>
            <SchedulesPage />
            <Address />
          </MemoryRouter>
        </PushContext>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('SchedulesPage', () => {
  it('EAX-14: puts focus on the next schedule after a delete, else the previous one, else Create schedule', async () => {
    deleteSchedule.mockResolvedValue();
    const screen = await renderPage([ONE, TWO, THREE]);
    const dialog = screen.getByTestId('schedules-delete-dialog');
    const remove = async (which: ScheduleSummaryDto, after: ScheduleSummaryDto[]) => {
      await screen.getByRole('button', { name: `Actions for ${which.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      listSchedules.mockResolvedValue(after);
      await screen.getByTestId('schedules-delete-dialog-confirm').click();
      await expect.element(dialog).not.toBeVisible();
    };
    await remove(TWO, [ONE, THREE]);
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Schedule 3' }))
      .toHaveFocus();
    await remove(THREE, [ONE]);
    await expect
      .element(screen.getByRole('button', { name: 'Actions for Schedule 1' }))
      .toHaveFocus();
    await remove(ONE, []);
    await expect.element(screen.getByTestId('schedules-create')).toHaveFocus();
  });

  it('EAX-14: Escape and Cancel put focus back on the row menu that asked', async () => {
    const screen = await renderPage([ONE, TWO]);
    const dialog = screen.getByTestId('schedules-delete-dialog');
    const actions = screen.getByRole('button', { name: 'Actions for Schedule 2' });

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    const cancel = screen.getByTestId('schedules-delete-dialog-cancel');
    await expect.element(cancel).toHaveFocus();
    await userEvent.type(cancel, '{Escape}');
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await cancel.click();
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();
    expect(deleteSchedule).not.toHaveBeenCalled();
  });
});

describe('SchedulesPage: "Push this schedule" (CMS-268)', () => {
  const PLAYING = {
    id: ONE.id,
    name: ONE.name,
    defaultPlaylist: { id: ID(8), name: 'Lobby loop' },
  };
  const bare = (n: number) => display(n, 1920, 1080, null);
  const withIt = (n: number): DisplayDto =>
    DisplayDtoSchema.parse({ ...bare(n), assignedSchedule: PLAYING });

  it('gives it to every ticked screen and asks for the push in the same press', async () => {
    const screen = await renderPage([ONE]);
    const looping = { ...bare(5), assignedPlaylist: { id: ID(8), name: 'Lobby loop' } };
    listDisplays.mockResolvedValue([bare(4), looping, withIt(6)]);
    patchDisplay.mockImplementation((id) => Promise.resolve({ ...withIt(4), id }));
    await screen.getByRole('button', { name: 'Actions for Schedule 1' }).click();
    await screen.getByRole('menuitem', { name: 'Push this schedule' }).click();
    await expect
      .element(screen.getByRole('dialog', { name: 'Which screens should show “Schedule 1”?' }))
      .toBeVisible();
    const picker = screen.getByTestId('schedules-assign-picker');
    await expect.element(picker.getByText('Has this schedule')).toBeVisible();
    await picker.getByRole('checkbox', { name: 'All screens' }).click();
    await expect
      .element(picker.getByText(/^Each screen you tick gets this schedule/))
      .toMatchTextContent(
        /A screen that has a playlist or a layout gets this schedule instead\. Screens need player 0\.4\.0/,
      );
    listSchedules.mockResolvedValue([{ ...ONE, assignedDisplayCount: 3 }]);
    await picker.getByRole('button', { name: 'Push to 3 screens' }).click();

    await expect.poll(() => openDialog.mock.calls).toHaveLength(1);
    const all = [ID(4), ID(5), ID(6)];
    expect(openDialog).toHaveBeenCalledWith({
      only: all,
      preselect: all,
      send: { kind: 'schedule', id: ONE.id },
    });
    await expect.element(picker).not.toBeVisible();
    // Only those that did not have it are assigned, and the list counts them.
    expect(patchDisplay.mock.calls).toEqual(
      [ID(4), ID(5)].map((id) => [id, { assignedScheduleId: ONE.id }]),
    );
    await expect
      .element(screen.getByTestId(`schedules-row-${ONE.id}`))
      .toMatchTextContent(/3 screens/);
  });
});

describe('SchedulesPage: duplicating a schedule (CMS-248)', () => {
  // Saved elsewhere since the list showed Schedule 1 with no events.
  const stored: ScheduleDto = {
    id: ONE.id,
    name: 'Library week',
    description: 'Main entrance',
    defaultPlaylist: { id: ID(5), name: 'Welcome' },
    events: [
      {
        playlist: null,
        layout: { id: ID(6), name: 'Late opening' },
        days: [false, false, false, false, true, false, false],
        start: '22:00',
        end: '02:00',
        startDate: '2024-06-01',
        endDate: '2024-06-28',
      },
    ],
    assignedDisplayCount: 2,
    createdAt: T,
    updatedAt: '2026-11-19T03:00:00.000Z',
  };
  const copy = { ...stored, id: ID(4), name: 'Copy of Library week', assignedDisplayCount: 0 };
  const { events, ...facts } = copy;
  const copyRow = { ...facts, eventCount: events.length };
  const lost = () =>
    new ApiRequestError({
      status: 0,
      code: 'network_error',
      message: 'The server could not be reached.',
      fromApi: false,
    });

  type Screen = Awaited<ReturnType<typeof renderPage>>;
  async function openMenu(screen: Screen) {
    await screen.getByRole('button', { name: 'Actions for Schedule 1' }).click();
  }
  async function pressDuplicate(screen: Screen) {
    await openMenu(screen);
    await screen.getByRole('menuitem', { name: 'Duplicate' }).click();
  }

  beforeEach(() => {
    getSchedule.mockResolvedValue(stored);
  });

  it('copies the fresh schedule, lists the unassigned copy and opens its editor', async () => {
    const screen = await renderPage([TWO, ONE]);
    duplicateSchedule.mockImplementation(() => {
      listSchedules.mockResolvedValue([TWO, ONE, copyRow]);
      return Promise.resolve(copy);
    });
    await pressDuplicate(screen);
    await expect.element(screen.getByText('Duplicated as “Copy of Library week”')).toBeVisible();
    expect(getSchedule).toHaveBeenCalledExactlyOnceWith(ONE.id);
    expect(duplicateSchedule).toHaveBeenCalledExactlyOnceWith(stored);
    expect(patchDisplay).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    await expect
      .element(screen.getByTestId(`schedules-row-${copy.id}`))
      .toMatchTextContent(/Copy of Library week.*Not assigned/);
    await screen.getByRole('button', { name: 'Open copy' }).click();
    await expect
      .element(screen.getByLabelText('Address'))
      .toHaveTextContent(`/schedules/${copy.id}`);
  });

  it('sends no copy when the fresh read fails, even on a lost answer', async () => {
    const screen = await renderPage([ONE]);
    getSchedule.mockRejectedValue(lost());
    await pressDuplicate(screen);
    const title = screen.getByText('“Schedule 1” was not duplicated');
    await expect.element(title).toBeVisible();
    expect(getSchedule).toHaveBeenCalledExactlyOnceWith(ONE.id);
    expect(duplicateSchedule).not.toHaveBeenCalled();
    await screen.getByRole('button', { name: 'Dismiss' }).click();
    await expect.element(title).not.toBeInTheDocument();
  });

  it('shows the refusal until the next press and reads the original again', async () => {
    const screen = await renderPage([ONE]);
    duplicateSchedule.mockRejectedValueOnce(
      new ApiRequestError({
        status: 400,
        fromApi: true,
        code: 'validation_failed',
        message: 'A playlist in this schedule does not exist or was deleted.',
      }),
    );
    await pressDuplicate(screen);
    const notice = screen.getByRole('alert').filter({ hasText: '“Schedule 1” was not duplicated' });
    await expect
      .element(notice.getByText(/A playlist in this schedule does not exist/))
      .toBeVisible();
    duplicateSchedule.mockResolvedValue(copy);
    await pressDuplicate(screen);
    await expect.element(screen.getByText('Duplicated as “Copy of Library week”')).toBeVisible();
    expect(getSchedule).toHaveBeenCalledTimes(2);
    await expect.element(notice).not.toBeInTheDocument();
  });

  it('warns that the copy may exist after a lost write answer and reloads the list', async () => {
    const screen = await renderPage([ONE]);
    duplicateSchedule.mockImplementation(() => {
      listSchedules.mockResolvedValue([ONE, copyRow]);
      return Promise.reject(lost());
    });
    await pressDuplicate(screen);
    await expect
      .element(screen.getByText('Duplicating “Schedule 1” could not be confirmed'))
      .toBeVisible();
    await expect.element(screen.getByText(/look for the copy there/)).toBeVisible();
    await expect.element(screen.getByTestId(`schedules-row-${copy.id}`)).toBeVisible();
    expect(duplicateSchedule).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });

  it('makes one copy on a double click and waits for both the read and the write', async () => {
    const screen = await renderPage([ONE]);
    const read = heldReads<ScheduleDto>();
    const write = heldReads<ScheduleDto>();
    getSchedule.mockImplementation(read.read);
    duplicateSchedule.mockImplementation(write.read);
    await openMenu(screen);
    const item = screen.getByRole('menuitem', { name: 'Duplicate' });
    await item.dblClick();
    await openMenu(screen);
    await expect.element(item).toHaveAttribute('aria-disabled', 'true');
    await item.click({ force: true });
    expect(getSchedule).toHaveBeenCalledOnce();
    expect(duplicateSchedule).not.toHaveBeenCalled();
    read.all()[0]!.answer(stored);
    await expect.poll(() => write.all().length).toBe(1);
    await expect.element(item).toHaveAttribute('aria-disabled', 'true');
    await item.click({ force: true });
    expect(getSchedule).toHaveBeenCalledOnce();
    expect(duplicateSchedule).toHaveBeenCalledExactlyOnceWith(stored);
    write.all()[0]!.answer(copy);
    await expect.element(screen.getByText('Duplicated as “Copy of Library week”')).toBeVisible();
  });

  const editor = sessionFor('editor');
  const writeOnly = sessionFor('editor', {
    user: { ...editor.user, permissions: ['org.read', 'content.write'] },
  });
  const deleteOnly = sessionFor('editor', {
    user: { ...editor.user, permissions: ['org.read', 'content.delete'] },
  });
  it.each([
    ['write only', writeOnly, ['Edit', 'Duplicate']],
    ['delete only', deleteOnly, ['Open', 'Delete']],
    ['every key of an Editor', editor, ['Edit', 'Push this schedule', 'Duplicate', 'Delete']],
  ] as const)('offers the permitted menu items with %s', async (_keys, session, expected) => {
    const screen = await renderPage([ONE], session);
    await openMenu(screen);
    await expect
      .poll(() =>
        screen
          .getByRole('menuitem')
          .elements()
          .map((item) => item.textContent),
      )
      .toEqual(expected);
  });

  it('gives a Viewer with neither permission no row menu', async () => {
    const screen = await renderPage([ONE], sessionFor('viewer'));
    await expect.element(screen.getByTestId(`schedules-row-${ONE.id}`)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Actions for Schedule 1' }).query()).toBeNull();
  });
});

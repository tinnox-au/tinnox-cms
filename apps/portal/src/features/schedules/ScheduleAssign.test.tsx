/**
 * "Push this schedule" on the schedule's page (CMS-268). The picker, the result and the push are the
 * playlists' and the layouts' (features/shared); here is what the schedule's own page does with them.
 */
import '../../styles/index.css';
import {
  DisplayDtoSchema,
  type DisplayDto,
  type PushPlanResponse,
  type PushPlanRow,
  type Role,
  type ScheduleDto,
  type ScheduleInput,
} from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { display } from '../layouts/layoutEditor.test-support.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { ScheduleEditor } from './ScheduleEditor.tsx';

const {
  getSchedule,
  replaceSchedule,
  listDisplays,
  listDisplayStatuses,
  listTags,
  patchDisplay,
  getPushPlan,
} = vi.hoisted(() => ({
  getSchedule: vi.fn<() => Promise<ScheduleDto>>(),
  replaceSchedule: vi.fn<(from: ScheduleDto, value: ScheduleInput) => Promise<ScheduleDto>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
  listTags: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
  patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  getPushPlan: vi.fn<() => Promise<PushPlanResponse>>(),
}));
vi.mock('../../api/index.ts', () => ({
  api: {
    getSchedule,
    replaceSchedule,
    listDisplays,
    listDisplayStatuses,
    listTags,
    patchDisplay,
    getPushPlan,
  },
}));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-01T03:00:00.000Z';
const LATER = '2026-12-01T04:00:00.000Z';
const FRAME = { width: window.innerWidth, height: window.innerHeight };
const LOOP = { id: ID(8), name: 'Lobby loop' };
const WEEK: ScheduleDto = {
  id: ID(9),
  name: 'Library week',
  description: null,
  defaultPlaylist: LOOP,
  events: [],
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};
const on = (count: number): ScheduleDto => ({ ...WEEK, assignedDisplayCount: count });
const bare = (n: number) => display(n, 1920, 1080, null);
const using = (n: number): DisplayDto =>
  DisplayDtoSchema.parse({
    ...bare(n),
    assignedSchedule: { id: WEEK.id, name: WEEK.name, defaultPlaylist: LOOP },
  });
const row = (n: number, state: PushPlanRow['state'] = 'changes'): PushPlanRow => ({
  display: { id: ID(n), name: `Screen ${String(n)}` },
  playlist: LOOP,
  schedule: { id: WEEK.id, name: WEEK.name },
  layout: null,
  state,
  issues: [],
  lastPushedAt: T,
});
const planOf = (...items: PushPlanRow[]): PushPlanResponse => ({
  items,
  pendingCount: items.filter((one) => one.state === 'changes').length,
});

const openDialog = vi.fn<PushContextValue['openDialog']>();

async function open(
  schedule = WEEK,
  { role = 'editor', ...push }: Partial<PushContextValue> & { role?: Role } = {},
) {
  const router = createMemoryRouter(
    [{ path: '/schedules/:id', element: <ScheduleEditor initial={schedule} playlists={[]} /> }],
    { initialEntries: [`/schedules/${schedule.id}`] },
  );
  const screen = await render(
    <WithSession role={role}>
      <ToastProvider>
        <PushContext
          value={{
            plan: planOf(),
            planError: null,
            pendingCount: null,
            refresh: () => undefined,
            openDialog,
            openPush: () => undefined,
            refreshPending: () => undefined,
            ...push,
          }}
        >
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByTestId('schedule-name')).toBeVisible();
  return screen;
}

afterEach(async () => {
  vi.resetAllMocks();
  await page.viewport(FRAME.width, FRAME.height);
});

describe('ScheduleEditor: "Push this schedule"', () => {
  it('assigns and asks for the push in one press, and counts the screens that have it now', async () => {
    listDisplays.mockResolvedValue([bare(1), using(2), using(3)]);
    getPushPlan.mockResolvedValue(planOf(row(2), row(3, 'up_to_date')));
    patchDisplay.mockResolvedValue(using(1));
    // Someone saved it and gave it a fourth screen meanwhile: only the count is taken from that read.
    getSchedule.mockResolvedValue({ ...on(4), name: 'Exam week', updatedAt: LATER });
    replaceSchedule.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await open(on(2));
    await screen.getByRole('button', { name: 'Push this schedule' }).click();
    const picker = screen.getByTestId('schedule-assign-picker');
    // The one with changes waiting starts ticked; one that is up to date cannot be ticked.
    await expect.element(picker.getByRole('checkbox', { name: /^Screen 2/ })).toBeChecked();
    await expect.element(picker.getByRole('checkbox', { name: /^Screen 3/ })).toBeDisabled();
    await picker.getByRole('checkbox', { name: /^Screen 1/ }).click();
    await picker.getByRole('button', { name: 'Push to 2 screens' }).click();

    await expect.poll(() => openDialog.mock.calls).toHaveLength(1);
    const chosen = [ID(2), ID(1)];
    expect(openDialog).toHaveBeenCalledWith({
      only: chosen,
      preselect: chosen,
      send: { kind: 'schedule', id: WEEK.id },
    });
    expect(patchDisplay.mock.calls).toEqual([[ID(1), { assignedScheduleId: WEEK.id }]]);
    await expect
      .element(screen.getByTestId('schedule-fact-screens'))
      .toMatchTextContent(/4 screens/);
    await expect.element(screen.getByTestId('schedule-name')).toHaveValue('Library week');
    // The next save names the version the draft was edited from, so the server refuses it as stale.
    await screen.getByTestId('schedule-name').fill('Library week 2');
    await screen.getByTestId('schedule-save').click();
    expect(replaceSchedule.mock.calls.map(([from]) => from.updatedAt)).toEqual([T]);
  });

  it('counts the screen that was assigned when the schedule cannot be read again', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    getPushPlan.mockResolvedValue(planOf());
    patchDisplay.mockResolvedValue(using(1));
    getSchedule.mockRejectedValue(new Error('offline'));
    const screen = await open();
    await screen.getByTestId('schedule-assign').click();
    const picker = screen.getByTestId('schedule-assign-picker');
    await picker.getByRole('checkbox', { name: /^Screen 1/ }).click();
    await picker.getByRole('button', { name: 'Assign only' }).click();
    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }))
      .toMatchTextContent(
        /Schedule assigned to Screen 1.*Nothing changes on a screen until you push/,
      );
    await expect
      .element(screen.getByTestId('schedule-fact-screens'))
      .toMatchTextContent(/1 screen/);
    expect(openDialog).not.toHaveBeenCalled();
  });

  it('keeps the count of a later save when the read from before it answers last', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    getPushPlan.mockResolvedValue(planOf());
    patchDisplay.mockResolvedValue(using(1));
    let answer: (read: ScheduleDto) => void = () => undefined;
    getSchedule.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    replaceSchedule.mockResolvedValue({ ...on(2), name: 'Exam week', updatedAt: LATER });
    const screen = await open();
    await screen.getByTestId('schedule-assign').click();
    const picker = screen.getByTestId('schedule-assign-picker');
    await picker.getByRole('checkbox', { name: /^Screen 1/ }).click();
    await picker.getByRole('button', { name: 'Assign only' }).click();
    await expect.poll(() => getSchedule.mock.calls).toHaveLength(1);
    await screen.getByTestId('schedule-name').fill('Exam week');
    await screen.getByTestId('schedule-save').click();
    const count = screen.getByTestId('schedule-fact-screens');
    await expect.element(count).toMatchTextContent(/2 screens/);
    answer(on(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(count).toMatchTextContent(/2 screens/);
  });

  it.each([390, 1100])(
    'is held while the schedule is unsaved, and moves nothing at %i px as it says so',
    async (width) => {
      await page.viewport(width, 900);
      const screen = await open();
      const push = screen.getByTestId('schedule-assign');
      const below = screen.getByRole('region', { name: 'Default playlist' });
      await expect.element(push).not.toHaveAttribute('aria-disabled');
      // Nothing but a screen plays a schedule, so there is nothing to say of other ways.
      expect(screen.getByTestId('schedule-push-hold').query()).toBeNull();
      // From the button: filling a field scrolls the page.
      const room = () =>
        below.element().getBoundingClientRect().top - push.element().getBoundingClientRect().top;
      const before = room();

      await screen.getByTestId('schedule-name').fill('Library week 2');
      await expect
        .element(screen.getByTestId('schedule-push-hold'))
        .toHaveTextContent('Save the draft first. Only the saved schedule can be pushed.');
      await expect.element(push).toHaveAttribute('aria-disabled', 'true');
      await push.click({ force: true });
      await expect.element(screen.getByTestId('schedule-assign-picker')).not.toBeVisible();
      expect(room()).toBe(before);
    },
  );

  it('keeps the room for a push plan that cannot be read, at 390 px', async () => {
    await page.viewport(390, 900);
    const top = async (push: Partial<PushContextValue>) => {
      const screen = await open(WEEK, push);
      const at = screen.getByRole('region', { name: 'Default playlist' }).element();
      const y = at.getBoundingClientRect().top;
      await screen.unmount();
      return y;
    };
    expect(await top({ planError: new Error('offline') })).toBe(await top({}));
  });

  it('shows a Viewer no button', async () => {
    const screen = await open(on(1), { role: 'viewer' });
    expect(screen.getByTestId('schedule-assign').query()).toBeNull();
    expect(screen.getByTestId('schedule-push-hold').query()).toBeNull();
  });
});

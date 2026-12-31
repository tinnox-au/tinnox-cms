/**
 * The first and last day of a schedule event in the editor (docs/portal-v2/schedule-event-dates.md
 * section 7). The rules and the words are tested in lib/schedules.test.ts; here is what the form
 * does with them.
 */
import type { PlaylistSummaryDto, Role, ScheduleDto, ScheduleInput } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { ScheduleEditor } from './ScheduleEditor.tsx';

const { getSchedule, replaceSchedule } = vi.hoisted(() => ({
  getSchedule: vi.fn<() => Promise<ScheduleDto>>(),
  replaceSchedule: vi.fn<(from: ScheduleDto, value: ScheduleInput) => Promise<ScheduleDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { getSchedule, replaceSchedule } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const T = '2026-12-01T03:00:00.000Z';
const playlist = (id: string, name: string): PlaylistSummaryDto => ({
  id,
  name,
  description: null,
  itemCount: 1,
  totalDurationMs: 8_000,
  kinds: ['image'],
  previewMediaIds: [],
  previewFit: null,
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
});
const LOBBY = playlist(ID(1), 'Lobby loop');
const LUNCH = playlist(ID(2), 'Lunch');
const EVERY_DAY = [true, true, true, true, true, true, true];

type Event = ScheduleDto['events'][number];
const event = (change: Partial<Event> = {}): Event => ({
  playlist: { id: LUNCH.id, name: LUNCH.name },
  layout: null,
  days: EVERY_DAY,
  start: '09:00',
  end: '17:00',
  startDate: null,
  endDate: null,
  ...change,
});
const NIGHT = event({
  start: '22:00',
  end: '02:00',
  startDate: '2026-12-24',
  endDate: '2026-12-31',
});

const scheduleOf = (...events: Event[]): ScheduleDto => ({
  id: ID(9),
  name: 'Opening hours',
  description: null,
  defaultPlaylist: { id: LOBBY.id, name: LOBBY.name },
  events,
  assignedDisplayCount: 0,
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

async function open(
  schedule: ScheduleDto,
  { role = 'editor', datesOn = true }: { role?: Role; datesOn?: boolean } = {},
) {
  const router = createMemoryRouter(
    [
      {
        path: '/schedules/:id',
        element: <ScheduleEditor initial={schedule} playlists={[LOBBY, LUNCH]} />,
      },
    ],
    { initialEntries: [`/schedules/${schedule.id}`] },
  );
  const screen = await render(
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: false,
          wayfinding: false,
          directory: true,
          manifestV8: datesOn,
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
  await expect.element(screen.getByTestId('schedule-event-0')).toBeInTheDocument();
  return screen;
}

/** The dates of each event of the one save that was sent. */
const sentDates = () => {
  expect(replaceSchedule).toHaveBeenCalledTimes(1);
  return replaceSchedule.mock.calls[0]?.[1].events.map(({ startDate, endDate }) => [
    startDate,
    endDate,
  ]);
};

/** This computer's clock, in its own zone, as the editor reads it. */
const clockAt = (day: number, hour: number, minute = 0) => {
  vi.setSystemTime(new Date(2026, 11, day, hour, minute));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clockAt(28, 12);
  replaceSchedule.mockImplementation((from) => Promise.resolve(from));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('the dates of a schedule event', () => {
  it('are typed under the times and saved, and the last run is said in words', async () => {
    const screen = await open(scheduleOf(event({ start: '22:00', end: '02:00' })));
    // By their labels: this is the one test that knows which field is which.
    const fields = screen.getByRole('group', { name: 'Event 1' });
    const last = fields.getByLabelText('Last day, Optional');
    expect(screen.getByTestId('schedule-event-0-last-run').query()).toBeNull();
    await fields.getByLabelText('First day, Optional').fill('2026-12-24');
    await last.fill('2026-12-31');
    const text = 'Last plays Thu 31 Dec 2026, 22:00, until Fri 02:00.';
    await expect.element(last).toHaveAccessibleDescription(text);
    await screen.getByTestId('schedule-save').click();
    expect(sentDates()).toEqual([['2026-12-24', '2026-12-31']]);
  });

  it('are taken away by clearing the fields', async () => {
    const screen = await open(scheduleOf(NIGHT));
    await screen.getByTestId('schedule-event-0-start-date').fill('');
    await screen.getByTestId('schedule-event-0-end-date').fill('');
    await screen.getByTestId('schedule-save').click();
    expect(sentDates()).toEqual([[null, null]]);
  });

  it.each([
    ['first day', 'start-date'],
    ['last day', 'end-date'],
  ])('are never saved with the %s half typed, and the message leads to it', async (day, part) => {
    const screen = await open(scheduleOf(event()));
    await screen.getByTestId('schedule-name').fill('Summer');
    const field = screen.getByTestId(`schedule-event-0-${part}`);
    await userEvent.type(field, '24');
    await screen.getByTestId('schedule-save').click();
    const message = `Finish the ${day}, or clear it.`;
    await screen.getByRole('link', { name: `Event 1: ${message}` }).click();
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveAccessibleDescription(message);
    expect(replaceSchedule).not.toHaveBeenCalled();
  });

  it('take the message of the last day away once the days are right', async () => {
    const screen = await open(
      scheduleOf(event({ days: [true, false, false, false, false, false, false] })),
    );
    // A Friday.
    await screen.getByTestId('schedule-event-0-start-date').fill('2027-01-01');
    await screen.getByTestId('schedule-event-0-end-date').fill('2027-01-01');
    await screen.getByTestId('schedule-save').click();
    const line =
      'Event 1: None of the chosen days is between these dates, so the event would never play.';
    await screen.getByRole('link', { name: line }).click();
    const last = screen.getByTestId('schedule-event-0-end-date');
    await expect.element(last).toHaveFocus();
    await expect.element(last).toHaveAttribute('aria-invalid', 'true');
    await screen.getByTestId('schedule-event-0-day-4').click();
    await expect.element(last).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('link', { name: line }).query()).toBeNull();
  });

  it('do not stay half typed in the field when another version is loaded', async () => {
    const theirs = {
      ...scheduleOf(event()),
      name: 'Theirs',
      updatedAt: '2026-12-02T03:00:00.000Z',
    };
    replaceSchedule.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'stale',
        message: 'Someone else saved this schedule.',
        fromApi: true,
      }),
    );
    getSchedule.mockResolvedValue(theirs);
    const screen = await open(scheduleOf(event()));
    await screen.getByTestId('schedule-name').fill('Mine');
    await screen.getByTestId('schedule-save').click();
    const first = screen.getByTestId('schedule-event-0-start-date');
    await userEvent.type(first, '24');
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByRole('button', { name: 'Discard my changes and load it' }).click();
    await expect.element(screen.getByTestId('schedule-name')).toHaveValue('Theirs');
    const input = first.element();
    if (!(input instanceof HTMLInputElement)) throw new Error('not a field');
    expect(input.validity.badInput).toBe(false);
  });

  it('show the reason of a server that has them switched off', async () => {
    replaceSchedule.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'Events cannot have dates yet.',
        fromApi: true,
        details: [{ path: 'events.0.endDate', message: 'no last day while dates are off' }],
      }),
    );
    const screen = await open(scheduleOf(event()));
    await screen.getByTestId('schedule-event-0-end-date').fill('2026-12-31');
    await screen.getByTestId('schedule-save').click();
    await expect
      .element(screen.getByTestId('schedule-event-0-end-date'))
      .toHaveAccessibleDescription(
        'The server refused this value: no last day while dates are off',
      );
  });

  it('are offered while they are switched off only where the schedule has some', async () => {
    const weekly = await open(scheduleOf(event()), { datesOn: false });
    expect(weekly.getByTestId('schedule-event-0-start-date').query()).toBeNull();
    await expect.element(weekly.getByTestId('schedule-event-0-remove')).toBeVisible();
    await weekly.unmount();

    const dated = await open(scheduleOf(NIGHT), { datesOn: false });
    await expect.element(dated.getByTestId('schedule-event-0-end-date')).toHaveValue('2026-12-31');
    await expect.element(dated.getByTestId('schedule-event-0-remove')).toBeVisible();
  });
});

describe('an event whose dates are over', () => {
  it('is marked from the end of its last run, while the page is open', async () => {
    vi.setSystemTime(new Date(2027, 0, 1, 1, 59));
    const screen = await open(scheduleOf(NIGHT));
    expect(screen.getByTestId('schedule-event-0-ended').query()).toBeNull();
    vi.setSystemTime(new Date(2027, 0, 1, 2, 0));
    await expect
      .element(screen.getByTestId('schedule-event-0-ended'))
      .toHaveTextContent(
        "Over by this computer's clock. Its files still go to the screens, and a push still checks its playlist. Remove the event if it is not needed again.",
      );
    await expect.element(screen.getByRole('group', { name: 'Event 1 Ended' })).toBeVisible();
  });

  // An accessibility scan needs a page that holds still: a clock that drew the event again each
  // second changed its fields during every scan of a slow machine (CMS-269).
  it('changes nothing on the page while it is not over', async () => {
    const screen = await open(scheduleOf(NIGHT));
    await expect.element(screen.getByTestId('schedule-event-0-end-date')).toBeVisible();
    const row = screen.getByRole('group', { name: 'Event 1' }).element();
    const changes: string[] = [];
    const observer = new MutationObserver((records) => {
      changes.push(...records.map(({ type, attributeName }) => `${type} ${attributeName ?? ''}`));
    });
    observer.observe(row, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    // Longer than two ticks of the page's clock (useNow.ts).
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    observer.disconnect();
    expect(changes).toEqual([]);
  });

  it('is over by the zone of this computer, not by UTC', async () => {
    const resolved = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...resolved,
      timeZone: 'Australia/Perth',
    });
    // 02:00 on 1 January in Perth is 18:00 on 31 December in UTC.
    vi.setSystemTime(new Date('2026-12-31T17:59:00Z'));
    const screen = await open(scheduleOf(NIGHT));
    expect(screen.getByTestId('schedule-event-0-ended').query()).toBeNull();
    vi.setSystemTime(new Date('2026-12-31T18:00:00Z'));
    await expect.element(screen.getByTestId('schedule-event-0-ended')).toBeVisible();
  });

  it('says that an event above still wins only below one, and only while it can play', async () => {
    const screen = await open(scheduleOf(NIGHT, event(), NIGHT));
    const note = (n: number) => screen.getByTestId(`schedule-event-${String(n)}-below`);
    await expect
      .element(note(2))
      .toHaveTextContent(
        'Events above this one still win at the same times. Move it up if it should replace them on these days.',
      );
    expect(note(0).query()).toBeNull();
    expect(note(1).query()).toBeNull();
    vi.setSystemTime(new Date(2027, 5, 1));
    await expect.element(screen.getByTestId('schedule-event-2-ended')).toBeVisible();
    expect(note(2).query()).toBeNull();
  });

  it('tells a Viewer the facts and nothing to do, with fields that cannot be changed', async () => {
    const screen = await open(scheduleOf(event(), NIGHT), { role: 'viewer' });
    const last = screen.getByTestId('schedule-event-1-end-date');
    await expect.element(last).toHaveAttribute('readonly');
    const textOf = (testId: string) => screen.getByTestId(testId).element().textContent;
    expect(textOf('schedule-event-1-below')).toBe(
      'Events above this one still win at the same times.',
    );
    vi.setSystemTime(new Date(2027, 5, 1));
    await expect.element(screen.getByTestId('schedule-event-1-ended')).toBeVisible();
    expect(textOf('schedule-event-1-ended')).toBe(
      "Over by this computer's clock. Its files still go to the screens, and a push still checks its playlist.",
    );
  });
});

/**
 * What a schedule event shows in the editor, a playlist or a layout (docs/portal-v2/
 * schedule-layouts.md section 6). The rules and the words are tested in lib/schedules.test.ts; here
 * is what the form does with them.
 */
import type {
  LayoutDto,
  PlaylistSummaryDto,
  Role,
  ScheduleDto,
  ScheduleInput,
} from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { presetLayout } from '../layouts/layoutEditor.test-support.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { ScheduleEditor } from './ScheduleEditor.tsx';
import '../../styles/index.css';

const { getSchedule, replaceSchedule, listLayouts } = vi.hoisted(() => ({
  getSchedule: vi.fn<() => Promise<ScheduleDto>>(),
  replaceSchedule: vi.fn<(from: ScheduleDto, value: ScheduleInput) => Promise<ScheduleDto>>(),
  listLayouts: vi.fn<() => Promise<LayoutDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { getSchedule, replaceSchedule, listLayouts } }));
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
const MENU: LayoutDto = { ...presetLayout(1, 2), id: ID(30), name: 'Menu and ticker' };
const WALL: LayoutDto = { ...presetLayout(1, 2), id: ID(31), name: 'Video wall' };

type Event = ScheduleDto['events'][number];
const ON_PLAYLIST: Event = {
  playlist: { id: LUNCH.id, name: LUNCH.name },
  layout: null,
  days: [true, true, true, true, true, true, true],
  start: '09:00',
  end: '17:00',
  startDate: null,
  endDate: null,
};
const ON_LAYOUT: Event = {
  ...ON_PLAYLIST,
  playlist: null,
  layout: { id: MENU.id, name: MENU.name },
};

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
  { role = 'editor', layoutsOn = true }: { role?: Role; layoutsOn?: boolean } = {},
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
          manifestV8: true,
          manifestV9: layoutsOn,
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
  const event = (n: number) => screen.getByRole('group', { name: `Event ${String(n + 1)}` });
  return {
    screen,
    /** The two radio buttons of an event, by the names a person reads. */
    radio: (kind: 'Playlist' | 'Layout', n = 0) =>
      event(n).getByRole('group', { name: 'Shows' }).getByRole('radio', { name: kind }),
    playlistSelect: (n = 0) => screen.getByTestId(`schedule-event-${String(n)}-playlist`),
    layoutButton: (n = 0) => screen.getByTestId(`schedule-event-${String(n)}-layout`),
    /** Chooses a layout in the open picker. */
    pick: async (name: string, n = 0) => {
      const picker = screen.getByTestId(`schedule-event-${String(n)}-layout-picker`);
      await picker.getByRole('radio', { name: new RegExp(name) }).click();
      await picker.getByRole('button', { name: 'Choose layout' }).click();
      await expect.element(picker).not.toBeVisible();
    },
    save: () => screen.getByTestId('schedule-save').click(),
  };
}

/** What each event of the one save that was sent shows. */
const sentContent = () => {
  expect(replaceSchedule).toHaveBeenCalledTimes(1);
  return replaceSchedule.mock.calls[0]?.[1].events.map(({ playlistId, layoutId }) => [
    playlistId,
    layoutId,
  ]);
};

const refuse = (path: string, message: string) => {
  replaceSchedule.mockRejectedValue(
    new ApiRequestError({
      status: 400,
      code: 'validation_failed',
      message: 'The schedule is not valid.',
      fromApi: true,
      details: [{ path, message }],
    }),
  );
};

const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  replaceSchedule.mockImplementation((from) => Promise.resolve(from));
  listLayouts.mockResolvedValue([MENU, WALL]);
});

afterEach(async () => {
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
});

describe('what a schedule event shows', () => {
  it('is changed to a layout from the library, and saved as one', async () => {
    const { screen, radio, playlistSelect, layoutButton, pick, save } = await open(
      scheduleOf(ON_PLAYLIST),
    );
    await expect.element(radio('Playlist')).toBeChecked();
    await expect.element(playlistSelect()).toBeVisible();
    await expect.element(layoutButton()).not.toBeVisible();

    await radio('Layout').click();
    await expect.element(playlistSelect()).not.toBeVisible();
    await expect.element(layoutButton()).toHaveAccessibleName('Layout: Choose a layout');
    await layoutButton().click();
    await pick('Menu and ticker');
    // Focus is back where the picker was opened.
    await expect.element(layoutButton()).toHaveFocus();
    await expect.element(layoutButton()).toHaveAccessibleName('Layout: Menu and ticker');
    await expect
      .element(layoutButton())
      .toHaveAccessibleDescription('The layout fills the whole screen for this event.');
    await expect
      .element(
        screen.getByRole('link', {
          name: 'Open layout Menu and ticker, in a new tab',
          exact: true,
        }),
      )
      .toHaveAttribute('href', `/layouts/${MENU.id}`);
    await save();
    expect(sentContent()).toEqual([[null, MENU.id]]);
  });

  it('keeps both picks while the choice goes to and fro, and sends the one it shows', async () => {
    const { radio, playlistSelect, layoutButton, pick, save, screen } = await open(
      scheduleOf(ON_LAYOUT),
    );
    await radio('Playlist').click();
    await playlistSelect().selectOptions('Lunch');
    await radio('Layout').click();
    await expect.element(layoutButton()).toHaveAccessibleName('Layout: Menu and ticker');
    // Nothing else would be sent than what is stored.
    await expect
      .element(screen.getByTestId('schedule-save-state'))
      .toHaveAttribute('data-dirty', 'false');
    await layoutButton().click();
    await pick('Video wall');
    await radio('Playlist').click();
    await expect.element(playlistSelect()).toHaveValue(LUNCH.id);
    await save();
    expect(sentContent()).toEqual([[LUNCH.id, null]]);
  });

  it('is chosen with the keyboard alone', async () => {
    const { radio, layoutButton, screen, save } = await open(scheduleOf(ON_PLAYLIST));
    const press = (at: Locator, keys: string) => userEvent.type(at, keys, { skipClick: true });
    radio('Playlist').element().focus();
    await press(radio('Playlist'), '{ArrowRight}');
    await expect.element(radio('Layout')).toBeChecked();
    await userEvent.tab();
    await expect.element(layoutButton()).toHaveFocus();
    await press(layoutButton(), '{Enter}');
    const picker = screen.getByTestId('schedule-event-0-layout-picker');
    await expect.element(picker.getByRole('radio', { name: /Menu and ticker/ })).toBeVisible();
    picker
      .getByRole('radio', { name: /Menu and ticker/ })
      .element()
      .focus();
    await press(picker.getByRole('radio', { name: /Menu and ticker/ }), ' {Enter}');
    await expect.element(layoutButton()).toHaveAccessibleName('Layout: Menu and ticker');
    await save();
    expect(sentContent()).toEqual([[null, MENU.id]]);
  });

  it('has the focus when an event is added, before the pickers', async () => {
    const { screen, radio, playlistSelect } = await open(scheduleOf(ON_LAYOUT));
    await screen.getByTestId('schedule-add-event').click();
    await expect.element(radio('Playlist', 1)).toHaveFocus();
    await expect.element(radio('Playlist', 1)).toBeChecked();
    expect(
      radio('Playlist', 1).element().compareDocumentPosition(playlistSelect(1).element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('is asked for at its field and in the summary, until the choice changes', async () => {
    const { screen, radio, layoutButton, save } = await open(scheduleOf(ON_PLAYLIST));
    await radio('Layout').click();
    await save();
    const line = screen.getByRole('link', { name: 'Event 1: Choose a layout.' });
    await line.click();
    await expect.element(layoutButton()).toHaveFocus();
    await expect
      .element(layoutButton())
      .toHaveAccessibleDescription(
        'The layout fills the whole screen for this event. Choose a layout.',
      );
    expect(replaceSchedule).not.toHaveBeenCalled();
    await radio('Playlist').click();
    expect(line.query()).toBeNull();
  });

  it.each([
    'The layout was not found.',
    'An event cannot show a layout yet: layouts in schedules are not switched on.',
  ])('shows the server’s refusal at its field and in the summary: %s', async (message) => {
    refuse('events.1.layoutId', message);
    const { screen, layoutButton, save } = await open(scheduleOf(ON_PLAYLIST, ON_LAYOUT));
    await screen.getByTestId('schedule-name').fill('Summer');
    await save();
    const said = `The server refused this value: ${message}`;
    await screen.getByRole('link', { name: `Event 2: ${said}` }).click();
    await expect.element(layoutButton(1)).toHaveFocus();
    await expect
      .element(layoutButton(1))
      .toHaveAccessibleDescription(`The layout fills the whole screen for this event. ${said}`);
  });

  it('says that a layout was deleted while the save ran, and keeps the draft', async () => {
    const message = 'A layout in this schedule was deleted meanwhile. Reload and try again.';
    replaceSchedule.mockRejectedValue(
      new ApiRequestError({ status: 409, code: 'conflict', message, fromApi: true }),
    );
    const { screen, save } = await open(scheduleOf(ON_LAYOUT));
    await screen.getByTestId('schedule-name').fill('Summer');
    await save();
    await expect.element(screen.getByRole('alert')).toMatchTextContent(new RegExp(message));
    await expect.element(screen.getByTestId('schedule-name')).toHaveValue('Summer');
  });

  it('is no choice while layouts are switched off and the schedule has none', async () => {
    const { screen, playlistSelect } = await open(scheduleOf(ON_PLAYLIST), { layoutsOn: false });
    await expect.element(playlistSelect()).toBeVisible();
    expect(screen.getByRole('group', { name: 'Shows' }).query()).toBeNull();
    expect(screen.getByTestId('schedule-event-0-layout').query()).toBeNull();
    await expect.element(screen.getByTestId('schedule-editor')).not.toMatchTextContent(/layout/i);
  });

  it('leaves the focus on the playlist of an added event where there is no choice', async () => {
    const { screen, playlistSelect } = await open(scheduleOf(ON_PLAYLIST), { layoutsOn: false });
    await screen.getByTestId('schedule-add-event').click();
    await expect.element(playlistSelect(1)).toHaveFocus();
  });

  it('can be cleared while layouts are switched off, in a schedule that has one', async () => {
    const { radio, playlistSelect, save } = await open(scheduleOf(ON_LAYOUT, ON_PLAYLIST), {
      layoutsOn: false,
    });
    await expect.element(radio('Layout')).toBeChecked();
    await radio('Playlist').click();
    await playlistSelect().selectOptions('Lobby loop');
    await save();
    expect(sentContent()).toEqual([
      [LOBBY.id, null],
      [LUNCH.id, null],
    ]);
  });

  it('is read by a Viewer, who can change none of it and can open the layout', async () => {
    const { screen, radio, layoutButton } = await open(scheduleOf(ON_LAYOUT), { role: 'viewer' });
    await expect.element(radio('Layout')).toBeChecked();
    await expect.element(radio('Playlist')).toBeDisabled();
    await expect.element(layoutButton()).toHaveAccessibleName('Layout: Menu and ticker');
    await expect.element(layoutButton()).toHaveAttribute('aria-disabled', 'true');
    await layoutButton().click({ force: true });
    await expect.element(screen.getByTestId('schedule-event-0-layout-picker')).not.toBeVisible();
    await expect
      .element(
        screen.getByRole('link', {
          name: 'Open layout Menu and ticker, in a new tab',
          exact: true,
        }),
      )
      .toBeVisible();
    expect(screen.getByTestId('schedule-editor-announcer').query()?.textContent ?? '').toBe('');
  });

  it('says of an event that is over that a push still checks its layout', async () => {
    const { screen } = await open(scheduleOf({ ...ON_LAYOUT, endDate: '2026-01-31' }));
    await expect
      .element(screen.getByTestId('schedule-event-0-ended'))
      .toMatchTextContent(/a push still checks its layout\./);
  });

  it.each([320, 390, 1280])(
    'moves nothing at %i px when the choice changes, and fits the page',
    async (width) => {
      await page.viewport(width, 900);
      const long = { id: MENU.id, name: 'A layout with a very long name '.repeat(4).trim() };
      const { screen, radio } = await open(scheduleOf({ ...ON_LAYOUT, layout: long }));
      const event = screen.getByTestId('schedule-event-0').element();
      const under = screen.getByTestId('schedule-event-0-start').element();
      // In the event, as a click may scroll the page.
      const place = () => under.getBoundingClientRect().top - event.getBoundingClientRect().top;
      const before = place();
      const fits = () => {
        expect(event.scrollWidth).toBeLessThanOrEqual(event.clientWidth);
        const right = event.getBoundingClientRect().right;
        for (const child of event.querySelectorAll('button, a, select')) {
          expect(child.getBoundingClientRect().right).toBeLessThanOrEqual(right);
        }
      };
      fits();
      await radio('Playlist').click();
      await expect.element(screen.getByTestId('schedule-event-0-playlist')).toBeVisible();
      expect(place()).toBe(before);
      fits();
    },
  );
});

describe('the schedule editor’s week calendar', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 30, 12));
    await page.viewport(1280, 900);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows Monday first and navigates across the year without changing the draft', async () => {
    const { screen } = await open(scheduleOf(ON_PLAYLIST));
    const calendar = screen.getByRole('region', { name: 'Week calendar' });
    const days = () => calendar.getByRole('heading', { level: 3 }).all();
    expect(days()).toHaveLength(7);
    await expect.element(days()[0]!).toHaveAccessibleName('Monday 28 Dec 2026');
    await expect.element(days()[6]!).toHaveAccessibleName('Sunday 3 Jan 2027');
    await calendar.getByRole('button', { name: 'Previous week' }).click();
    await expect.element(days()[0]!).toHaveAccessibleName('Monday 21 Dec 2026');
    const next = calendar.getByRole('button', { name: 'Next week' });
    await next.click();
    await userEvent.type(next, '{Enter}', { skipClick: true });
    await expect.element(days()[0]!).toHaveAccessibleName('Monday 4 Jan 2027');
    await calendar.getByRole('button', { name: 'This week' }).click();
    await expect.element(days()[0]!).toHaveAccessibleName('Monday 28 Dec 2026');
    await expect
      .element(screen.getByTestId('schedule-save-state'))
      .toHaveAttribute('data-dirty', 'false');
  });

  it('keeps every column aligned with the hour labels when a short event grows to fit its name', async () => {
    await page.viewport(768, 1024);
    const { screen } = await open(
      scheduleOf(
        {
          ...ON_LAYOUT,
          start: '08:59',
          end: '09:00',
          days: [true, false, false, false, false, false, false],
        },
        ON_PLAYLIST,
      ),
    );
    const calendar = screen.getByRole('region', { name: 'Week calendar' });
    const hour = calendar.getByText('09:00', { exact: true }).element().getBoundingClientRect();
    const blocks = calendar.getByRole('link', { name: /Playlist Lunch/ }).all();
    expect(blocks).toHaveLength(7);
    for (const block of blocks) {
      const { top } = block.element().getBoundingClientRect();
      expect(top).toBeGreaterThanOrEqual(hour.top);
      expect(top).toBeLessThanOrEqual(hour.bottom);
    }
  });

  it('follows unsaved times, priority and default playlist, and leaves out an unfinished event', async () => {
    const { screen, radio } = await open(scheduleOf(ON_LAYOUT, ON_PLAYLIST));
    const calendar = screen.getByRole('region', { name: 'Week calendar' });
    const warning = screen
      .getByTestId('schedule-event-1')
      .getByText(/plays only when they have nothing to show/);
    await expect.element(warning).toBeVisible();
    await expect
      .element(screen.getByTestId('schedule-event-1'))
      .toHaveAccessibleDescription(/plays only when they have nothing to show/);
    await expect
      .element(
        calendar.getByRole('link', {
          name: /Monday .*Layout Menu and ticker.*Hides event 2.*Playlist Lunch/,
        }),
      )
      .toBeVisible();
    await screen.getByTestId('schedule-event-0-end').fill('10:15');
    expect(warning.query()).toBeNull();
    await expect
      .element(
        calendar.getByRole('link', { name: /Monday .*Event 2, Playlist Lunch 10:15 to 17:00/ }),
      )
      .toBeVisible();
    await screen.getByTestId('schedule-event-1-up').click();
    await expect
      .element(
        calendar.getByRole('link', {
          name: /Monday .*Playlist Lunch.*Hides event 2.*Layout Menu and ticker/,
        }),
      )
      .toBeVisible();
    await radio('Layout').click();
    await expect.element(calendar.getByText(/Unfinished event 1 left out/)).toBeVisible();
    await expect
      .element(
        calendar.getByRole('link', {
          name: /Monday .*Event 2, Layout Menu and ticker 09:00 to 10:15/,
        }),
      )
      .toBeVisible();
    expect(calendar.getByRole('link', { name: /Playlist Lunch/ }).query()).toBeNull();
    await screen.getByTestId('schedule-default-playlist').selectOptions('Lunch');
    await expect
      .element(
        calendar.getByText('Monday 28 Dec 2026, 10:15 to 24:00, default playlist, Lunch.', {
          exact: true,
        }),
      )
      .toBeInTheDocument();
    expect(replaceSchedule).not.toHaveBeenCalled();
  });

  it('moves keyboard and pointer focus to the right row, including for a Viewer', async () => {
    const { screen } = await open(
      scheduleOf({ ...ON_PLAYLIST, start: '22:00', end: '02:00' }, ON_LAYOUT, {
        ...ON_LAYOUT,
        endDate: '2026-12-10',
      }),
      { role: 'viewer' },
    );
    const calendar = screen.getByRole('region', { name: 'Week calendar' });
    const night = calendar.getByRole('link', {
      name: /Monday .*Event 1, Playlist Lunch 00:00 to 02:00/,
    });
    const address = window.location.href;
    night.element().focus();
    await userEvent.type(night, '{Enter}', { skipClick: true });
    await expect.element(screen.getByTestId('schedule-event-0')).toHaveFocus();
    await calendar
      .getByRole('link', { name: /Wednesday .*Event 2, Layout Menu and ticker/ })
      .click();
    await expect.element(screen.getByTestId('schedule-event-1')).toHaveFocus();
    await calendar.getByRole('link', { name: 'Go to events' }).click();
    await expect.element(screen.getByRole('region', { name: 'Events' })).toHaveFocus();
    expect(window.location.href).toBe(address);
    await expect.element(screen.getByTestId('schedule-event-2-ended')).toBeVisible();
    expect(screen.getByText(/plays only when they have nothing to show/).query()).toBeNull();
    expect(screen.getByTestId('schedule-save').query()).toBeNull();
    await expect.element(screen.getByTestId('schedule-event-0-playlist')).toBeDisabled();
  });

  it('shows just the selected day on a phone and keeps adjacent short blocks separate', async () => {
    await page.viewport(320, 800);
    const { screen } = await open(
      scheduleOf(
        { ...ON_PLAYLIST, end: '09:01' },
        {
          ...ON_LAYOUT,
          start: '09:01',
          end: '09:02',
          layout: { id: MENU.id, name: 'L'.repeat(120) },
        },
      ),
    );
    const calendar = screen.getByRole('region', { name: 'Week calendar' });
    const blocks = () => calendar.getByRole('link', { name: /Event [12],/ }).all();
    expect(blocks()).toHaveLength(2);
    await expect.element(blocks()[0]!).toHaveAccessibleName(/Wednesday 30 Dec 2026/);
    await calendar.getByRole('button', { name: 'Sun 3 Jan 2027' }).click();
    const [first, second] = blocks();
    await expect.element(first!).toHaveAccessibleName(/Sunday 3 Jan 2027/);
    expect(first!.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      second!.element().getBoundingClientRect().top,
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
    await calendar.getByRole('button', { name: 'This week' }).click();
    await expect.element(blocks()[0]!).toHaveAccessibleName(/Wednesday 30 Dec 2026/);
  });
});

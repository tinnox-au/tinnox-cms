import {
  eventCovers,
  ScheduleInputSchema,
  type PlaylistSummaryDto,
  type ScheduleDto,
  type ScheduleSummaryDto,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { sortRows } from './listView.ts';
import { INCOMPLETE_DATE_TIME } from './mediaDetailDraft.ts';
import { ID } from './mediaLibrary.test-support.ts';
import {
  addedEventAnnouncement,
  DEFAULT_SCHEDULE_SORT,
  endsNextDay,
  EVENT_CONTENT_SLOT,
  EVENT_LAYOUT_NOTE,
  eventCountLabel,
  eventDateNotes,
  eventHasEnded,
  filterScheduleList,
  firstEventControl,
  lastRunText,
  MAX_SCHEDULE_EVENTS,
  moveEvent,
  movedEventAnnouncement,
  layoutButtonText,
  layoutHref,
  newEventDraft,
  NO_SCHEDULE_ERRORS,
  offersEventDates,
  offersEventLayouts,
  playlistsByName,
  removedEventAnnouncement,
  SCHEDULE_SORT_ACCESSORS,
  scheduleDraftFromDto,
  scheduleErrorEntries,
  scheduleErrorsFromApi,
  scheduleHelp,
  scheduleIsDirty,
  scheduleLayoutIds,
  schedulePlaylistIds,
  scheduleSummaryLabel,
  validateScheduleDraft,
  withoutEventError,
  withoutScheduleError,
  type ScheduleDraft,
  type ScheduleEventDraft,
  type ScheduleEventErrors,
} from './schedules.ts';

const T = '2026-11-14T03:00:00.000Z';
const DEFAULT = ID(1);
const LUNCH = ID(2);
const NIGHT = ID(3);
const MENU = { id: ID(4), name: 'Menu and ticker' };
const WALL = { id: ID(5), name: 'Video wall' };
const WEEKDAYS = [true, true, true, true, true, false, false];
const EVERY_DAY = [true, true, true, true, true, true, true];
const NO_DATES = { startDate: null, endDate: null };

function schedule(change: Partial<ScheduleDto> = {}): ScheduleDto {
  return {
    id: ID(9),
    name: 'Opening hours',
    description: null,
    defaultPlaylist: { id: DEFAULT, name: 'Lobby loop' },
    events: [
      {
        playlist: { id: LUNCH, name: 'Lunch' },
        layout: null,
        days: WEEKDAYS,
        start: '11:30',
        end: '14:00',
        ...NO_DATES,
      },
      {
        playlist: { id: NIGHT, name: 'Night' },
        layout: null,
        days: EVERY_DAY,
        start: '22:00',
        end: '24:00',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      },
    ],
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

function summary(n: number, change: Partial<ScheduleSummaryDto> = {}): ScheduleSummaryDto {
  return {
    id: ID(n),
    name: `Schedule ${String(n)}`,
    description: null,
    defaultPlaylist: { id: DEFAULT, name: 'Lobby loop' },
    eventCount: 0,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

function eventDraft(key: string, change: Partial<ScheduleEventDraft> = {}): ScheduleEventDraft {
  return {
    key,
    kind: 'playlist',
    playlistId: LUNCH,
    layout: null,
    days: WEEKDAYS,
    start: '09:00',
    end: '17:00',
    startDate: '',
    endDate: '',
    ...change,
  };
}

function draftOf(change: Partial<ScheduleDraft> = {}): ScheduleDraft {
  return { ...scheduleDraftFromDto(schedule()), ...change };
}

describe('the draft of a schedule', () => {
  it('holds the stored schedule, with midnight at the end shown as 00:00 and no date as empty', () => {
    expect(scheduleDraftFromDto(schedule({ description: 'Front of house' }))).toEqual({
      name: 'Opening hours',
      description: 'Front of house',
      defaultPlaylistId: DEFAULT,
      events: [
        {
          key: 'saved-0',
          kind: 'playlist',
          playlistId: LUNCH,
          layout: null,
          days: WEEKDAYS,
          start: '11:30',
          end: '14:00',
          startDate: '',
          endDate: '',
        },
        {
          key: 'saved-1',
          kind: 'playlist',
          playlistId: NIGHT,
          layout: null,
          days: EVERY_DAY,
          start: '22:00',
          end: '00:00',
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        },
      ],
    });
    expect(scheduleDraftFromDto(schedule()).description).toBe('');
  });

  it('keeps the rendering keys it is given, by position', () => {
    const keys = scheduleDraftFromDto(schedule(), ['a']).events.map((event) => event.key);
    expect(keys).toEqual(['a', 'saved-1']);
  });

  it('starts a new event with no playlist, every day, no times and no dates', () => {
    expect(newEventDraft('k')).toEqual({
      key: 'k',
      kind: 'playlist',
      playlistId: '',
      layout: null,
      days: EVERY_DAY,
      start: '',
      end: '',
      startDate: '',
      endDate: '',
    });
    expect(MAX_SCHEDULE_EVENTS).toBe(50);
  });

  it('is clean until something that would be saved differs', () => {
    const saved = schedule({ description: 'Front of house' });
    const draft = scheduleDraftFromDto(saved);
    expect(scheduleIsDirty(saved, draft)).toBe(false);
    // Spaces around the name, a CR LF and other rendering keys are not changes.
    expect(scheduleIsDirty(saved, { ...draft, name: ' Opening hours ' })).toBe(false);
    expect(scheduleIsDirty(saved, { ...draft, description: 'Front of house\r\n' })).toBe(false);
    expect(scheduleIsDirty(saved, scheduleDraftFromDto(saved, ['x', 'y']))).toBe(false);

    expect(scheduleIsDirty(saved, { ...draft, name: 'Hours' })).toBe(true);
    expect(scheduleIsDirty(saved, { ...draft, description: '' })).toBe(true);
    expect(scheduleIsDirty(saved, { ...draft, defaultPlaylistId: LUNCH })).toBe(true);
    expect(scheduleIsDirty(saved, { ...draft, events: draft.events.slice(0, 1) })).toBe(true);
    expect(
      scheduleIsDirty(saved, { ...draft, events: [...draft.events, newEventDraft('n')] }),
    ).toBe(true);
    expect(scheduleIsDirty(saved, { ...draft, events: moveEvent(draft.events, 0, 1) })).toBe(true);
    const [first, second] = draft.events;
    if (first === undefined || second === undefined) throw new Error('two events expected');
    const edits: Partial<ScheduleEventDraft>[] = [
      { playlistId: NIGHT },
      { start: '11:00' },
      { end: '14:30' },
      { days: EVERY_DAY },
      { startDate: '2026-12-01' },
      { endDate: '2026-12-31' },
      { endDate: INCOMPLETE_DATE_TIME },
    ];
    for (const change of edits) {
      expect(scheduleIsDirty(saved, { ...draft, events: [{ ...first, ...change }, second] })).toBe(
        true,
      );
    }
  });
});

/** The schedule with one event, which shows the layout MENU. */
const laidOut = () => {
  const [event] = schedule().events;
  if (event === undefined) throw new Error('an event expected');
  return schedule({ events: [{ ...event, playlist: null, layout: MENU }] });
};

describe('what an event shows', () => {
  const onlyEvent = (draft: ScheduleDraft): ScheduleEventDraft => {
    const [event] = draft.events;
    if (event === undefined) throw new Error('an event expected');
    return event;
  };

  it('is a playlist or a layout, as stored', () => {
    expect(onlyEvent(scheduleDraftFromDto(laidOut()))).toMatchObject({
      kind: 'layout',
      playlistId: '',
      layout: MENU,
    });
    expect(onlyEvent(draftOf())).toMatchObject({ kind: 'playlist', playlistId: LUNCH });
  });

  it('is sent alone, while the draft keeps the other pick', () => {
    const both = eventDraft('a', { playlistId: NIGHT, layout: MENU });
    const sent = (event: ScheduleEventDraft) => {
      const result = validateScheduleDraft(draftOf({ events: [event] }));
      if (!result.ok) throw new Error('expected a valid draft');
      expect(ScheduleInputSchema.safeParse(result.value).success).toBe(true);
      const [first] = result.value.events;
      return [first?.playlistId, first?.layoutId];
    };
    expect(sent(both)).toEqual([NIGHT, null]);
    expect(sent({ ...both, kind: 'layout' })).toEqual([null, MENU.id]);
  });

  it('is a change only where something else would be sent', () => {
    const saved = laidOut();
    const draft = scheduleDraftFromDto(saved);
    const changed = (change: Partial<ScheduleEventDraft>) =>
      scheduleIsDirty(saved, { ...draft, events: [{ ...onlyEvent(draft), ...change }] });
    expect(changed({})).toBe(false);
    expect(changed({ layout: WALL })).toBe(true);
    expect(changed({ layout: null })).toBe(true);
    expect(changed({ kind: 'playlist' })).toBe(true);
    // A playlist picked and left again, and a layout renamed meanwhile, are nothing to save.
    expect(changed({ playlistId: NIGHT })).toBe(false);
    expect(changed({ layout: { ...MENU, name: 'Menu' } })).toBe(false);
  });

  it('is asked for by its kind, and the summary leads to its control', () => {
    const draft = draftOf({
      events: [eventDraft('a'), eventDraft('b'), eventDraft('c', { kind: 'layout' })],
    });
    const result = validateScheduleDraft(draft);
    if (result.ok) throw new Error('expected errors');
    expect(result.errors.events.get('c')).toEqual({ layoutId: 'Choose a layout.' });
    expect(
      scheduleErrorEntries(result.errors, draft).map(({ text, target }) => [text, target]),
    ).toEqual([['Event 3: Choose a layout.', 'schedule-event-2-layout']]);
  });

  it('takes a refusal of either field at the control that is shown', () => {
    const draft = draftOf({
      events: [eventDraft('a'), eventDraft('b', { kind: 'layout', layout: MENU })],
    });
    for (const path of ['events.1.layoutId', 'events.1.playlistId']) {
      const errors = scheduleErrorsFromApi([{ path, message: 'The layout was not found.' }], draft);
      expect(errors.events.get('b'), path).toEqual({
        layoutId: 'The server refused this value: The layout was not found.',
      });
    }
  });

  it('drops its message when the kind changes', () => {
    const errors = { events: new Map([['a', { layoutId: 'Choose a layout.' }]]) };
    expect(withoutEventError(errors, 'a', EVENT_CONTENT_SLOT.layout).events.size).toBe(0);
  });

  it('offers layouts while they are switched on, and in a schedule that already has one', () => {
    const weekly = schedule();
    expect(offersEventLayouts(true, weekly, draftOf())).toBe(true);
    expect(offersEventLayouts(false, weekly, draftOf())).toBe(false);
    // The saved one is enough, also once the form shows a playlist in its place.
    expect(offersEventLayouts(false, laidOut(), draftOf())).toBe(true);
    // Someone else saved it without the layout: the one still chosen here stays in sight.
    expect(offersEventLayouts(false, weekly, scheduleDraftFromDto(laidOut()))).toBe(true);
  });

  it('gives every playlist the schedule can play, those of its layouts’ zones too', () => {
    const [plain] = schedule().events;
    const [shown] = laidOut().events;
    if (plain === undefined || shown === undefined) throw new Error('events expected');
    const mixed = schedule({ events: [plain, shown, { ...shown, layout: WALL }, shown] });
    expect(scheduleLayoutIds(mixed)).toEqual([MENU.id, WALL.id]);
    const zones = (...ids: string[]) => ({ zones: ids.map((id) => ({ playlist: { id } })) });
    expect(schedulePlaylistIds(mixed, [zones(ID(20), ID(21)), zones(NIGHT)])).toEqual([
      DEFAULT,
      LUNCH,
      ID(20),
      ID(21),
      NIGHT,
    ]);
  });

  it('begins with the choice of kind where there is one, otherwise with the playlist', () => {
    const added = newEventDraft('n');
    expect(firstEventControl(added, 2, true)).toBe('schedule-event-2-shows-playlist');
    expect(firstEventControl({ ...added, kind: 'layout' }, 0, true)).toBe(
      'schedule-event-0-shows-layout',
    );
    expect(firstEventControl(added, 2, false)).toBe('schedule-event-2-playlist');
  });

  it('is put in words', () => {
    expect(layoutButtonText(null)).toBe('Choose a layout');
    expect(layoutButtonText(MENU)).toBe('Menu and ticker');
    expect(layoutHref(MENU)).toBe(`/layouts/${MENU.id}`);
    expect(layoutHref(null)).toBeNull();
    expect(EVENT_LAYOUT_NOTE).toBe('The layout fills the whole screen for this event.');
    expect(scheduleHelp(true, false).join(' ')).not.toMatch(/layout/i);
    const help = scheduleHelp(false, true);
    expect(help[0]).toContain('If its playlist, or the main zone of its layout, has nothing');
    expect(help[2]).toContain('the newest player to show layouts.');
    expect(scheduleHelp(true, true)[2]).toContain('the newest player to follow dates or show');
  });
});

describe('moving an event', () => {
  const events = [eventDraft('a'), eventDraft('b'), eventDraft('c')];
  const keys = (list: readonly ScheduleEventDraft[]) => list.map((event) => event.key).join('');

  it('moves it up or down by one place', () => {
    expect(keys(moveEvent(events, 0, 1))).toBe('bac');
    expect(keys(moveEvent(events, 2, -1))).toBe('acb');
    expect(keys(moveEvent(events, 1, -1))).toBe('bac');
    expect(keys(events)).toBe('abc');
  });

  it('returns the same list when the event cannot move', () => {
    expect(moveEvent(events, 0, -1)).toBe(events);
    expect(moveEvent(events, 2, 1)).toBe(events);
    expect(moveEvent(events, 5, -1)).toBe(events);
    expect(moveEvent(events, 1, 0)).toBe(events);
  });
});

describe('schedule event announcements', () => {
  it('names the event by its original number and the content it shows', () => {
    expect(addedEventAnnouncement(3)).toBe('Added event 3.');
    expect(movedEventAnnouncement(2, 'Library events', 1, 3)).toBe(
      'Moved event 2, Library events, to position 1 of 3.',
    );
    expect(removedEventAnnouncement(2, MENU.name)).toBe('Removed event 2, Menu and ticker.');
  });

  it('omits the name and its punctuation while nothing is chosen', () => {
    expect(movedEventAnnouncement(2, undefined, 1, 3)).toBe('Moved event 2 to position 1 of 3.');
    expect(removedEventAnnouncement(2, undefined)).toBe('Removed event 2.');
  });
});

describe('an event that runs past midnight', () => {
  it('is one whose stored end is before its start', () => {
    expect(endsNextDay({ start: '22:00', end: '02:00' })).toBe(true);
    expect(endsNextDay({ start: '09:00', end: '17:00' })).toBe(false);
    // Up to midnight is the same day; 00:00 to 00:00 is the whole day.
    expect(endsNextDay({ start: '22:00', end: '00:00' })).toBe(false);
    expect(endsNextDay({ start: '00:00', end: '00:00' })).toBe(false);
    expect(endsNextDay({ start: '', end: '02:00' })).toBe(false);
    expect(endsNextDay({ start: '22:00', end: '' })).toBe(false);
  });
});

describe('the last run of an event with a last day', () => {
  const FRI_SAT = [false, false, false, false, true, true, false];

  it('is said in words, with its end, so the question past midnight does not come up', () => {
    // 31 December 2026 is a Thursday.
    const until = (start: string, end: string, change: Partial<ScheduleEventDraft> = {}) =>
      lastRunText(
        eventDraft('a', { days: EVERY_DAY, start, end, endDate: '2026-12-31', ...change }),
      );
    expect(until('09:00', '17:00')).toBe('Last plays Thu 31 Dec 2026, 09:00 to 17:00.');
    expect(until('22:00', '02:00')).toBe('Last plays Thu 31 Dec 2026, 22:00, until Fri 02:00.');
    expect(until('18:00', '00:00')).toBe('Last plays Thu 31 Dec 2026, 18:00 to midnight.');
    expect(until('00:00', '00:00')).toBe('Last plays Thu 31 Dec 2026, the whole day.');
    // The last chosen weekday on or before the last day: Saturday 26 December.
    expect(until('22:00', '02:00', { days: FRI_SAT })).toBe(
      'Last plays Sat 26 Dec 2026, 22:00, until Sun 02:00.',
    );
    // As far back as it can be: six days.
    const fridays = EVERY_DAY.map((_, day) => day === 4);
    expect(until('09:00', '17:00', { days: fridays, startDate: '2026-12-25' })).toBe(
      'Last plays Fri 25 Dec 2026, 09:00 to 17:00.',
    );
  });

  it('is not said while something it needs is missing or wrong', () => {
    const text = (change: Partial<ScheduleEventDraft>) =>
      lastRunText(eventDraft('a', { endDate: '2026-12-31', ...change }));
    expect(text({ endDate: '' })).toBeNull();
    expect(text({ startDate: '2026-12-01', endDate: '' })).toBeNull();
    expect(text({ endDate: INCOMPLETE_DATE_TIME })).toBeNull();
    expect(text({ endDate: '0026-12-31' })).toBeNull();
    expect(text({ start: '' })).toBeNull();
    expect(text({ end: '' })).toBeNull();
    expect(text({ start: '09:00', end: '09:00' })).toBeNull();
    expect(text({ startDate: '2027-01-01' })).toBeNull();
    expect(text({ days: EVERY_DAY.map(() => false) })).toBeNull();
    // It never plays.
    expect(text({ days: FRI_SAT, startDate: '2026-12-27' })).toBeNull();
  });
});

describe('an event that is over', () => {
  const at = (stamp: string) => ({
    stamp,
    day: (new Date(`${stamp}:00Z`).getUTCDay() + 6) % 7,
    time: stamp.slice(11),
  });

  it('is one whose last run has ended', () => {
    const night = eventDraft('a', {
      days: EVERY_DAY,
      start: '22:00',
      end: '02:00',
      endDate: '2026-12-31',
    });
    expect(eventHasEnded(night, at('2026-12-31T23:59'))).toBe(false);
    expect(eventHasEnded(night, at('2027-01-01T01:59'))).toBe(false);
    expect(eventHasEnded(night, at('2027-01-01T02:00'))).toBe(true);
    const evening = { ...night, end: '00:00' };
    expect(eventHasEnded(evening, at('2026-12-31T23:59'))).toBe(false);
    expect(eventHasEnded(evening, at('2027-01-01T00:00'))).toBe(true);
  });

  it('is never one with no last day, or one that cannot be read', () => {
    const now = at('2030-01-01T00:00');
    expect(eventHasEnded(eventDraft('a'), now)).toBe(false);
    expect(eventHasEnded(eventDraft('a', { startDate: '2026-12-01' }), now)).toBe(false);
    expect(eventHasEnded(eventDraft('a', { endDate: INCOMPLETE_DATE_TIME }), now)).toBe(false);
    expect(eventHasEnded(eventDraft('a', { endDate: '2026-12-31', end: '' }), now)).toBe(false);
    // As far as a date goes: the day after it has no four digit year.
    const last = eventDraft('a', { start: '22:00', end: '02:00', endDate: '9999-12-31' });
    expect(eventHasEnded(last, now)).toBe(false);
  });

  it('agrees with the rule the screens use', () => {
    const DAY = 86_400_000;
    const last = Date.UTC(2026, 11, 31);
    const wallOf = (ms: number) => at(new Date(ms).toISOString().slice(0, 16));
    for (const [start, end] of [
      ['09:00', '17:00'],
      ['22:00', '02:00'],
      ['00:00', '24:00'],
      ['23:59', '00:01'],
    ] as const) {
      for (let week = 1; week < 128; week += 9) {
        const days = EVERY_DAY.map((_, day) => (week & (1 << day)) !== 0);
        const stored = { days, start, end, startDate: '2026-12-28', endDate: '2026-12-31' };
        const draft = eventDraft('a', { ...stored, end: end === '24:00' ? '00:00' : end });
        // Nothing plays from the moment the mark appears, and up to it something still does.
        let covered = false;
        for (let at = last + 2 * DAY; at >= last - 4 * DAY; at -= 60_000) {
          const wall = wallOf(at);
          if (eventCovers(stored, wall)) covered = true;
          const playable = lastRunText(draft) !== null;
          if (playable && eventHasEnded(draft, wall) === covered) {
            throw new Error(`${JSON.stringify(stored)} at ${wall.stamp}`);
          }
          if (covered) break;
        }
        expect(covered, JSON.stringify(stored)).toBe(lastRunText(draft) !== null);
      }
    }
  });
});

describe('what the editor shows of an event’s dates', () => {
  const now = { stamp: '2026-12-27T12:00', day: 6, time: '12:00' };
  const ended = eventDraft('a', { endDate: '2026-12-24' });
  const coming = eventDraft('a', { startDate: '2026-12-28', endDate: '2027-01-03' });

  it('offers them while they are switched on, and in a schedule that already has some', () => {
    const weekly = schedule({ events: [] });
    const dated = schedule({
      events: schedule().events.map((event) => ({ ...event, startDate: null })),
    });
    const plain = draftOf({ events: [eventDraft('a')] });
    expect(offersEventDates(true, weekly, plain)).toBe(true);
    expect(offersEventDates(false, weekly, plain)).toBe(false);
    // One last day in the saved schedule is enough, also once the form has cleared it.
    expect(offersEventDates(false, dated, plain)).toBe(true);
    // Someone else saved it without dates: the ones still typed here stay in sight.
    expect(offersEventDates(false, weekly, draftOf({ events: [ended] }))).toBe(true);
  });

  it('marks an event that is over, and says when its last run is', () => {
    expect(eventDateNotes(ended, 0, now)).toEqual({
      ended: true,
      lastRun: lastRunText(ended),
      belowOthers: false,
    });
    expect(eventDateNotes(coming, 0, now)).toEqual({
      ended: false,
      lastRun: lastRunText(coming),
      belowOthers: false,
    });
    // A browser that cannot tell its own time marks nothing.
    expect(eventDateNotes(ended, 0, null).ended).toBe(false);
  });

  it('says that the events above still win, only for one with dates that can still play', () => {
    expect(eventDateNotes(coming, 1, now).belowOthers).toBe(true);
    expect(eventDateNotes(eventDraft('a', { startDate: '2026-12-01' }), 1, now)).toEqual({
      ended: false,
      lastRun: null,
      belowOthers: true,
    });
    expect(eventDateNotes(eventDraft('a'), 1, now).belowOthers).toBe(false);
    expect(eventDateNotes(ended, 1, now).belowOthers).toBe(false);
  });

  it('speaks of dates in the help only where they are offered', () => {
    expect(scheduleHelp(false, false).join(' ')).not.toMatch(/dates/i);
    expect(scheduleHelp(true, false)).toHaveLength(scheduleHelp(false, false).length);
    expect(scheduleHelp(true, false)[1]).toMatch(
      /^Dates and times follow each screen’s site time zone\./,
    );
    expect(scheduleHelp(true, false)[2]).toContain('newest player to follow dates');
  });
});

describe('validateScheduleDraft', () => {
  it('builds the whole schedule, with the description always sent', () => {
    const result = validateScheduleDraft(
      draftOf({ name: '  Opening hours ', description: ' Front of house\r\nand bar ' }),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Opening hours',
        description: 'Front of house\nand bar',
        defaultPlaylistId: DEFAULT,
        events: [
          {
            playlistId: LUNCH,
            layoutId: null,
            days: WEEKDAYS,
            start: '11:30',
            end: '14:00',
            ...NO_DATES,
          },
          {
            playlistId: NIGHT,
            layoutId: null,
            days: EVERY_DAY,
            start: '22:00',
            end: '24:00',
            startDate: '2026-12-01',
            endDate: '2026-12-31',
          },
        ],
      },
    });
    const cleared = validateScheduleDraft(draftOf({ description: '   ', events: [] }));
    expect(cleared.ok && cleared.value.description).toBeNull();
    expect(cleared.ok && cleared.value.events).toEqual([]);
  });

  it('sends what the API accepts: an end of 00:00, the whole day and an overnight event', () => {
    const result = validateScheduleDraft(
      draftOf({
        events: [
          eventDraft('a', { start: '18:00', end: '00:00' }),
          eventDraft('b', { start: '00:00', end: '00:00' }),
          eventDraft('c', { start: '22:00', end: '02:00' }),
        ],
      }),
    );
    if (!result.ok) throw new Error('expected a valid draft');
    expect(result.value.events.map((event) => `${event.start}-${event.end}`)).toEqual([
      '18:00-24:00',
      '00:00-24:00',
      '22:00-02:00',
    ]);
    expect(ScheduleInputSchema.safeParse(result.value).success).toBe(true);
  });

  it('says in plain words what is missing, at each control', () => {
    const result = validateScheduleDraft({
      name: '  ',
      description: 'a\tb',
      defaultPlaylistId: '',
      events: [
        eventDraft('ok'),
        newEventDraft('new'),
        eventDraft('none', { days: Array.from({ length: 7 }, () => false) }),
        eventDraft('same', { start: '10:00', end: '10:00' }),
        eventDraft('half', { end: '' }),
      ],
    });
    if (result.ok) throw new Error('expected errors');
    expect(result.errors.name).toBe('Enter a name.');
    expect(result.errors.description).toBe('Remove the tabs or other control characters.');
    expect(result.errors.defaultPlaylistId).toBe('Choose a default playlist.');
    expect(result.errors.form).toBeUndefined();
    expect([...result.errors.events.keys()]).toEqual(['new', 'none', 'same', 'half']);
    expect(result.errors.events.get('new')).toEqual({
      playlistId: 'Choose a playlist.',
      time: 'Enter a start and an end time.',
    });
    expect(result.errors.events.get('none')).toEqual({ days: 'Choose at least one day.' });
    expect(result.errors.events.get('same')).toEqual({
      time: 'Start and end must differ. For the whole day, set both to 00:00.',
    });
    expect(result.errors.events.get('half')).toEqual({ time: 'Enter a start and an end time.' });
  });

  it('says what is wrong with the dates of an event', () => {
    const errorsOf = (change: Partial<ScheduleEventDraft>): ScheduleEventErrors | undefined => {
      const result = validateScheduleDraft(draftOf({ events: [eventDraft('a', change)] }));
      return result.ok ? undefined : result.errors.events.get('a');
    };
    const FRIDAY = [false, false, false, false, true, false, false];
    expect(errorsOf({ startDate: '2026-12-01', endDate: '2026-12-31' })).toBeUndefined();
    expect(errorsOf({ startDate: '2026-12-25', endDate: '2026-12-25' })).toBeUndefined();
    // Half typed is never taken for "no limit", and each date has its own message.
    const startDate = 'Finish the first day, or clear it.';
    const endDate = 'Finish the last day, or clear it.';
    expect(errorsOf({ startDate: INCOMPLETE_DATE_TIME })).toEqual({ startDate });
    expect(errorsOf({ endDate: INCOMPLETE_DATE_TIME })).toEqual({ endDate });
    expect(errorsOf({ startDate: INCOMPLETE_DATE_TIME, endDate: INCOMPLETE_DATE_TIME })).toEqual({
      startDate,
      endDate,
    });
    // What a date field gives while only two digits of the year are typed.
    expect(errorsOf({ startDate: '0026-12-01', endDate: '2026-12-31' })).toEqual({
      startDate: 'Check the year of the first day: “0026” is typed here.',
    });
    expect(errorsOf({ endDate: '20261-12-01' })).toEqual({
      endDate: 'Check the year of the last day: “20261” is typed here.',
    });
    expect(errorsOf({ startDate: '2026-12-31', endDate: '2026-12-30' })).toEqual({
      dates: 'The last day is before the first day.',
    });
    // 26 December 2026 is a Saturday, and the next Friday is 1 January.
    expect(errorsOf({ days: FRIDAY, startDate: '2026-12-26', endDate: '2026-12-31' })).toEqual({
      dates: 'None of the chosen days is between these dates, so the event would never play.',
    });
    expect(
      errorsOf({ days: FRIDAY, startDate: '2026-12-26', endDate: '2027-01-01' }),
    ).toBeUndefined();
    // With no day chosen there is one message, at the days.
    const none = EVERY_DAY.map(() => false);
    expect(errorsOf({ days: none, startDate: '2026-12-26', endDate: '2026-12-31' })).toEqual({
      days: 'Choose at least one day.',
    });
  });

  it('refuses a description that is too long', () => {
    const result = validateScheduleDraft(draftOf({ description: 'x'.repeat(501) }));
    expect(!result.ok && result.errors.description).toBe('Use at most 500 characters (now 501).');
  });
});

describe('scheduleErrorsFromApi', () => {
  const draft = draftOf({ events: [eventDraft('a'), eventDraft('b'), eventDraft('c')] });

  it('puts each dotted path at its control', () => {
    const errors = scheduleErrorsFromApi(
      [
        { path: 'description', message: 'description must not contain control characters' },
        { path: 'defaultPlaylistId', message: 'The playlist was not found.' },
        { path: 'events.2.playlistId', message: 'The playlist was not found.' },
        { path: 'events.0.days', message: 'choose at least one day' },
        { path: 'events.1.start', message: 'start must be before 24:00' },
        { path: 'events.1.end', message: 'end must differ from start' },
        { path: 'events.1.endDate', message: 'the last day must not be before the first day' },
        { path: 'events.1.startDate', message: 'not a real date' },
        { path: 'name', message: '' },
      ],
      draft,
    );
    expect(errors.name).toBe('The server refused this value.');
    expect(errors.description).toBe(
      'The server refused this value: description must not contain control characters',
    );
    expect(errors.defaultPlaylistId).toBe(
      'The server refused this value: The playlist was not found.',
    );
    expect(errors.form).toBeUndefined();
    expect(errors.events.get('c')).toEqual({
      playlistId: 'The server refused this value: The playlist was not found.',
    });
    expect(errors.events.get('a')).toEqual({
      days: 'The server refused this value: choose at least one day',
    });
    // Start and end share one slot, where the first message wins; each date has its own.
    expect(errors.events.get('b')).toEqual({
      time: 'The server refused this value: start must be before 24:00',
      startDate: 'The server refused this value: not a real date',
      endDate: 'The server refused this value: the last day must not be before the first day',
    });
  });

  it('reads a bare event path as its times', () => {
    const errors = scheduleErrorsFromApi([{ path: 'events.1', message: 'bad rule' }], draft);
    expect(errors.events.get('b')).toEqual({ time: 'The server refused this value: bad rule' });
  });

  it('sends anything it cannot place to the form', () => {
    for (const path of [
      'colour',
      'events',
      'events.7.playlistId',
      'events.x.days',
      'events.0.colour',
      'name.first',
      '',
    ]) {
      const errors = scheduleErrorsFromApi([{ path, message: 'no' }], draft);
      expect(errors.form, path).toBe('The server refused this value: no');
      expect(errors.events.size, path).toBe(0);
      expect(errors.name, path).toBeUndefined();
    }
    const two = scheduleErrorsFromApi(
      [
        { path: 'colour', message: 'first' },
        { path: 'shape', message: 'second' },
      ],
      draft,
    );
    expect(two.form).toBe('The server refused this value: first');
  });
});

describe('the error summary', () => {
  it('lists the messages in the order of the form, each with the control to focus', () => {
    const draft = draftOf({ events: [eventDraft('a'), eventDraft('b'), eventDraft('c')] });
    const entries = scheduleErrorEntries(
      {
        name: 'Enter a name.',
        description: 'Too long.',
        defaultPlaylistId: 'Choose a default playlist.',
        form: 'Something else.',
        events: new Map([
          ['c', { playlistId: 'Choose a playlist.', days: 'Choose at least one day.' }],
          [
            'b',
            {
              dates: 'The last day is before the first day.',
              startDate: 'Something about the first day.',
              time: 'Enter a start and an end time.',
            },
          ],
          // An event that has since been removed is not listed.
          ['gone', { playlistId: 'Choose a playlist.' }],
        ]),
      },
      draft,
    );
    expect(entries.map((entry) => [entry.text, entry.target])).toEqual([
      ['Name: Enter a name.', 'schedule-name'],
      ['Description: Too long.', 'schedule-description'],
      ['Default playlist: Choose a default playlist.', 'schedule-default-playlist'],
      ['Event 2: Enter a start and an end time.', 'schedule-event-1-start'],
      ['Event 2: Something about the first day.', 'schedule-event-1-start-date'],
      ['Event 2: The last day is before the first day.', 'schedule-event-1-end-date'],
      ['Event 3: Choose a playlist.', 'schedule-event-2-playlist'],
      ['Event 3: Choose at least one day.', 'schedule-event-2-day-0'],
      ['Schedule: Something else.', null],
    ]);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    expect(scheduleErrorEntries(NO_SCHEDULE_ERRORS, draft)).toEqual([]);
  });

  it('drops a message once its control changes', () => {
    const errors = {
      name: 'Enter a name.',
      events: new Map([
        ['a', { playlistId: 'Choose a playlist.', time: 'Enter a start and an end time.' }],
      ]),
    };
    expect(withoutScheduleError(errors, 'name').name).toBeUndefined();
    expect(withoutScheduleError(errors, 'description')).toBe(errors);

    const withoutPlaylist = withoutEventError(errors, 'a', 'playlistId');
    expect(withoutPlaylist.events.get('a')).toEqual({ time: 'Enter a start and an end time.' });
    expect(withoutPlaylist.name).toBe('Enter a name.');
    expect(withoutEventError(withoutPlaylist, 'a', 'time').events.size).toBe(0);
    expect(withoutEventError(errors, 'a', 'days')).toBe(errors);
    expect(withoutEventError(errors, 'b', 'time')).toBe(errors);
    // The original is never changed.
    expect(errors.events.get('a')).toHaveProperty('playlistId');
  });
});

describe('a message about the dates', () => {
  const left = (change: Partial<ScheduleEventDraft>, slot: keyof ScheduleEventErrors) => {
    const result = validateScheduleDraft(draftOf({ events: [eventDraft('a', change)] }));
    if (result.ok) throw new Error('nothing is wrong');
    return withoutEventError(result.errors, 'a', slot).events.get('a');
  };

  it('about the two together goes with a change of either, or of the days', () => {
    const swapped = { startDate: '2026-12-31', endDate: '2026-12-30' };
    expect(left(swapped, 'startDate')).toBeUndefined();
    expect(left(swapped, 'endDate')).toBeUndefined();
    expect(left(swapped, 'days')).toBeUndefined();
    expect(left(swapped, 'time')).toEqual({ dates: 'The last day is before the first day.' });
  });

  it('about one of them stays until that one changes', () => {
    const halves = { startDate: INCOMPLETE_DATE_TIME, endDate: INCOMPLETE_DATE_TIME };
    const startDate = 'Finish the first day, or clear it.';
    const endDate = 'Finish the last day, or clear it.';
    expect(left(halves, 'days')).toEqual({ startDate, endDate });
    expect(left(halves, 'startDate')).toEqual({ endDate });
    expect(left(halves, 'endDate')).toEqual({ startDate });
  });
});

describe('the playlists a select lists', () => {
  it('are in order of name, whatever order the API gave', () => {
    const playlist = (n: number, name: string): PlaylistSummaryDto => ({
      id: ID(n),
      name,
      description: null,
      itemCount: 0,
      totalDurationMs: 0,
      kinds: [],
      previewMediaIds: [],
      previewFit: null,
      assignedDisplayCount: 0,
      createdAt: T,
      updatedAt: T,
    });
    const listed = [playlist(1, 'lunch'), playlist(2, 'Evening 10'), playlist(3, 'Evening 2')];
    expect(playlistsByName(listed).map((item) => item.name)).toEqual([
      'Evening 2',
      'Evening 10',
      'lunch',
    ]);
    expect(listed[0]?.name).toBe('lunch');
  });
});

describe('the schedules list', () => {
  const items = [
    summary(1, { name: 'Weekend', description: 'Saturday specials', eventCount: 3 }),
    summary(2, {
      name: 'Opening hours',
      defaultPlaylist: { id: LUNCH, name: 'Menu board' },
      assignedDisplayCount: 2,
      updatedAt: '2026-11-15T03:00:00.000Z',
    }),
    summary(3, { name: 'After hours', eventCount: 1 }),
  ];

  it('counts events in words', () => {
    expect(eventCountLabel(0)).toBe('No events');
    expect(eventCountLabel(1)).toBe('1 event');
    expect(eventCountLabel(12)).toBe('12 events');
  });

  it('describes a schedule in a picker', () => {
    expect(scheduleSummaryLabel(summary(1))).toBe('Default: Lobby loop · No events');
    expect(scheduleSummaryLabel(summary(1, { eventCount: 2 }))).toBe(
      'Default: Lobby loop · 2 events',
    );
  });

  it('searches the name, the description and the default playlist', () => {
    const names = (query: string) => filterScheduleList(items, query).map((item) => item.name);
    expect(names('')).toEqual(['Weekend', 'Opening hours', 'After hours']);
    expect(names('HOURS')).toEqual(['Opening hours', 'After hours']);
    expect(names('saturday')).toEqual(['Weekend']);
    expect(names('menu')).toEqual(['Opening hours']);
    expect(names('nothing')).toEqual([]);
  });

  it('sorts by each column, by name to start with', () => {
    const order = (columnId: string, direction: 'asc' | 'desc' = 'asc') =>
      sortRows(items, { columnId, direction }, SCHEDULE_SORT_ACCESSORS).map((item) => item.name);
    expect(sortRows(items, DEFAULT_SCHEDULE_SORT, SCHEDULE_SORT_ACCESSORS)[0]?.name).toBe(
      'After hours',
    );
    expect(order('name')).toEqual(['After hours', 'Opening hours', 'Weekend']);
    expect(order('playlist')[2]).toBe('Opening hours');
    expect(order('events', 'desc')).toEqual(['Weekend', 'After hours', 'Opening hours']);
    expect(order('screens', 'desc')[0]).toBe('Opening hours');
    expect(order('updated', 'desc')[0]).toBe('Opening hours');
  });
});

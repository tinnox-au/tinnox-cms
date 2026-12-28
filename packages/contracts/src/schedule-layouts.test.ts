// An event of a schedule shows a playlist or a layout (CMS-203,
// docs/portal-v2/schedule-layouts.md section 5.1): the request names both, exactly one is an id.
import { describe, expect, it } from 'vitest';
import {
  LayoutDtoSchema,
  ScheduleDtoSchema,
  ScheduleEventDtoSchema,
  ScheduleEventInputSchema,
  ScheduleInputSchema,
  ScheduleReplaceSchema,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rule = {
  days: [true, true, true, true, true, true, true],
  start: '09:00',
  end: '17:00',
  startDate: null,
  endDate: null,
};
const without = (value: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
/** Where the schema refuses the value, each place once. */
const issuesOf = (schema: { safeParse(v: unknown): unknown }, value: unknown): string[] => {
  const parsed = schema.safeParse(value) as {
    success: boolean;
    error?: { issues: { path: PropertyKey[] }[] };
  };
  return parsed.success ? [] : [...new Set(parsed.error?.issues.map((i) => i.path.join('.')))];
};

describe('an event of a schedule in a request', () => {
  const event = (o: Record<string, unknown>) => ({ ...rule, ...o });

  it('shows a playlist or a layout: both are named and exactly one is an id', () => {
    expect(issuesOf(ScheduleEventInputSchema, event({ playlistId: U(1), layoutId: null }))).toEqual(
      [],
    );
    expect(issuesOf(ScheduleEventInputSchema, event({ playlistId: null, layoutId: U(2) }))).toEqual(
      [],
    );
    expect(issuesOf(ScheduleEventInputSchema, event({ playlistId: null, layoutId: null }))).toEqual(
      ['playlistId'],
    );
    expect(issuesOf(ScheduleEventInputSchema, event({ playlistId: U(1), layoutId: U(2) }))).toEqual(
      ['layoutId'],
    );
  });

  it('refuses a client that does not know the layout, so it cannot turn an event into another', () => {
    // An event with a layout, sent back by a portal tab from before: its `layoutId` is missing.
    expect(issuesOf(ScheduleEventInputSchema, event({ playlistId: U(1) }))).toEqual(['layoutId']);
    expect(issuesOf(ScheduleEventInputSchema, event({ layoutId: U(2) }))).toEqual(['playlistId']);
    expect(
      issuesOf(ScheduleEventInputSchema, event({ playlistId: U(1), layoutId: 'not an id' })),
    ).toEqual(['layoutId']);
    expect(
      issuesOf(ScheduleEventInputSchema, event({ playlistId: U(1), layoutId: null, layout: U(2) })),
    ).toEqual(['']);
  });

  it('keeps the checks of the weekly rule and the dates', () => {
    const layout = { playlistId: null, layoutId: U(2) };
    expect(issuesOf(ScheduleEventInputSchema, event({ ...layout, end: '09:00' }))).toEqual(['end']);
    expect(
      issuesOf(
        ScheduleEventInputSchema,
        event({ ...layout, startDate: '2026-12-25', endDate: '2026-12-24' }),
      ),
    ).toEqual(['endDate']);
    expect(issuesOf(ScheduleEventInputSchema, without(event(layout), 'startDate'))).toEqual([
      'startDate',
    ]);
  });

  it('names the event and the field in a whole schedule, for POST and PUT alike', () => {
    const body = {
      name: 'Shop',
      defaultPlaylistId: U(1),
      events: [event({ playlistId: U(1), layoutId: null }), event({ playlistId: U(1) })],
    };
    expect(issuesOf(ScheduleInputSchema, body)).toEqual(['events.1.layoutId']);
    expect(
      issuesOf(ScheduleReplaceSchema, { ...body, expectedUpdatedAt: '2026-12-27T00:00:00.000Z' }),
    ).toEqual(['events.1.layoutId']);
  });
});

describe('an event of a schedule in an answer', () => {
  const stored = (o: Record<string, unknown>) => ({ ...rule, ...o });

  it('carries the playlist or the layout it shows, by id and name; the other is null', () => {
    const withLayout = stored({ playlist: null, layout: { id: U(2), name: 'Lobby' } });
    expect(ScheduleEventDtoSchema.parse(withLayout)).toEqual(withLayout);
    const withPlaylist = stored({ playlist: { id: U(1), name: 'Loop' }, layout: null });
    expect(ScheduleEventDtoSchema.parse(withPlaylist)).toEqual(withPlaylist);
    expect(issuesOf(ScheduleEventDtoSchema, without(withPlaylist, 'layout'))).toEqual(['layout']);
    const schedule = {
      id: U(3),
      name: 'Shop',
      description: null,
      defaultPlaylist: { id: U(1), name: 'Loop' },
      assignedDisplayCount: 0,
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
      events: [withLayout, withPlaylist],
    };
    expect(ScheduleDtoSchema.parse(schedule)).toEqual(schedule);
  });
});

describe('a layout in an answer', () => {
  it('says how many schedules name it', () => {
    const zone = (playlist: number, y: number, height: number) => ({
      playlist: { id: U(playlist), name: 'Loop' },
      name: null,
      x: 0,
      y,
      width: 10_000,
      height,
    });
    const layout = {
      id: U(2),
      name: 'Lobby',
      description: null,
      zones: [zone(1, 0, 8500), zone(1, 8500, 1500)],
      assignedDisplayCount: 1,
      scheduleCount: 2,
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    };
    expect(LayoutDtoSchema.parse(layout)).toEqual(layout);
    expect(issuesOf(LayoutDtoSchema, without(layout, 'scheduleCount'))).toEqual(['scheduleCount']);
  });
});

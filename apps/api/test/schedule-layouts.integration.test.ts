/**
 * An event of a schedule that shows a layout (CMS-203; docs/portal-v2/schedule-layouts.md sections
 * 5 and 7): saved and read back, what keeps its layout from being deleted, pushed as manifest
 * version 9, and what MANIFEST_V9_ENABLED holds back while it is off. One database, two APIs: the
 * switch on, and off. The tenant rule (another organisation's layout id) is in
 * tests/integration/cross-org.test.ts and packages/db/test/migration-0039.integration.test.ts;
 * how a player shows a scene is in apps/player-web.
 */
import { randomUUID } from 'node:crypto';
import {
  LayoutDtoSchema,
  LayoutListResponseSchema,
  ManifestSchema,
  PlayBatchResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  ROUTES,
  ScheduleDtoSchema,
  type LayoutDto,
  type PushPlanRow,
  type PushResult,
  type ScheduleDto,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assignLayout,
  assignPlaylist,
  assignSchedule,
  auditEvents,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  desiredPublicationId,
  expectError,
  imageItem,
  layoutEvent,
  layoutZones,
  pairPlayer,
  push,
  readyImage,
  replaceDocument,
  scheduleEvent,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

let on: TestApp;
let off: TestApp;
let org: TestOrg;
/** The same organisation's owner at the API with the switch on, and at the one with it off. */
let maker: Operator;
let operator: Operator;
let images: string[];
/** The default playlist, a lunch playlist, and the two playlists of the layout's zones. */
let usual: string;
let lunch: string;
let main: string;
let band: string;
let layout: LayoutDto;

beforeAll(async () => {
  on = await startTestApp({ MANIFEST_V8_ENABLED: 'true', MANIFEST_V9_ENABLED: 'true' });
  // Version 8 on, so that only version 9 is what this API holds back.
  off = await startTestApp({ MANIFEST_V8_ENABLED: 'true' });
  org = await createOrg('Schedule layouts');
  maker = await signIn(on, org);
  operator = await signIn(off, org);
  // One after the other: the pipeline gives a verdict to one upload at a time.
  images = [];
  for (let n = 0; n < 4; n += 1) images.push((await readyImage(on, maker)).id);
  const playlist = (name: string, n: number) =>
    createPlaylist(maker, name, [imageItem(images[n] ?? '')]);
  usual = await playlist('Usual loop', 0);
  lunch = await playlist('Lunch loop', 1);
  main = await playlist('Menu board', 2);
  band = await playlist('Specials ticker', 3);
  layout = await createLayout(maker, 'Menu with a ticker', layoutZones(main, band, 20));
});
afterAll(async () => {
  await on.close();
  await off.close();
});

const create = (by: Operator, events: readonly unknown[], name = 'Cafe'): Promise<Response> =>
  by.fetch(ROUTES.schedules, { method: 'POST', json: { name, defaultPlaylistId: usual, events } });
const replace = (
  by: Operator,
  id: string,
  events: readonly unknown[],
  name = 'Cafe',
): Promise<Response> =>
  replaceDocument(by, `/api/schedules/${id}`, { name, defaultPlaylistId: usual, events });
async function saved(response: Response, status = 200): Promise<ScheduleDto> {
  expect(response.status, await response.clone().text()).toBe(status);
  return ScheduleDtoSchema.parse(await response.json());
}
async function read(id: string): Promise<ScheduleDto> {
  return saved(await maker.fetch(`/api/schedules/${id}`));
}
/** What each event shows: `layout <id>` or `playlist <id>`. */
const shows = (schedule: ScheduleDto): string[] =>
  schedule.events.map((event) =>
    event.layout !== null ? `layout ${event.layout.id}` : `playlist ${event.playlist?.id ?? ''}`,
  );
async function layoutOf(id: string): Promise<LayoutDto> {
  const response = await maker.fetch(`/api/layouts/${id}`);
  expect(response.status).toBe(200);
  return LayoutDtoSchema.parse(await response.json());
}
async function planRow(by: Operator, displayId: string): Promise<PushPlanRow | undefined> {
  const plan = PushPlanResponseSchema.parse(await (await by.fetch(ROUTES.push)).json());
  return plan.items.find((row) => row.display.id === displayId);
}
async function pushed(by: Operator, displayId: string): Promise<PushResult | undefined> {
  const response = await push(by, [displayId]);
  expect(response.status, await response.clone().text()).toBe(200);
  return PushResponseSchema.parse(await response.json()).results[0];
}
/** The fields a 400 names with what it says of each, each field once. */
async function refused(response: Response): Promise<[string, string][]> {
  const error = await expectError(response, 'validation_failed');
  return [...new Map((error.details ?? []).map((d) => [d.path, d.message]))];
}
/** The schema versions of every publication the display ever had, oldest first. */
async function versionsOf(displayId: string): Promise<number[]> {
  return withOrg(on.pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<{ version: number }>(
      `SELECT (manifest ->> 'schemaVersion')::int AS version FROM publication
       WHERE display_id = $1 ORDER BY created_at`,
      [displayId],
    );
    return rows.map((row) => row.version);
  });
}

describe('an event that shows a layout, switched on', () => {
  it('is saved, read back and listed, counted on its layout, and audited as every save is', async () => {
    const events = [
      layoutEvent(layout.id.toUpperCase(), '07:00', '11:00'),
      scheduleEvent(lunch, '11:30', '14:00'),
      layoutEvent(layout.id, '17:00', '21:00'),
    ];
    const schedule = await saved(await create(maker, events), 201);
    expect(schedule.events.map(({ playlist, layout: shown }) => [playlist, shown])).toEqual([
      [null, { id: layout.id, name: 'Menu with a ticker' }],
      [{ id: lunch, name: 'Lunch loop' }, null],
      [null, { id: layout.id, name: 'Menu with a ticker' }],
    ]);
    expect(await read(schedule.id)).toEqual(schedule);

    // Two events of one schedule: the layout is used by one schedule.
    expect((await layoutOf(layout.id)).scheduleCount).toBe(1);
    const list = LayoutListResponseSchema.parse(await (await maker.fetch(ROUTES.layouts)).json());
    expect(list.items.find((item) => item.id === layout.id)?.scheduleCount).toBe(1);

    // An event may go from a layout to a playlist and back; a save that only renames keeps all.
    const swapped = await saved(
      await replace(maker, schedule.id, [scheduleEvent(lunch), layoutEvent(layout.id)]),
    );
    expect(shows(swapped)).toEqual([`playlist ${lunch}`, `layout ${layout.id}`]);
    const renamed = await saved(
      await replace(
        maker,
        schedule.id,
        [scheduleEvent(lunch), layoutEvent(layout.id)],
        'Cafe hours',
      ),
    );
    expect([renamed.name, shows(renamed)]).toEqual(['Cafe hours', shows(swapped)]);

    // Ids and a count, as before: no name, and nothing of what each event shows.
    const audited = (await auditEvents(maker, '&category=schedule')).filter(
      (event) => event.objectId === schedule.id,
    );
    expect(audited.map((event) => [event.action, event.result, event.detail])).toEqual([
      ['schedule.update', 'success', { defaultPlaylistId: usual, eventCount: 2 }],
      ['schedule.update', 'success', { defaultPlaylistId: usual, eventCount: 2 }],
      ['schedule.create', 'success', { defaultPlaylistId: usual, eventCount: 3 }],
    ]);
  });

  it('is refused by field: a layout that is not there, both or neither, or a body that does not name it', async () => {
    const { layoutId: _layout, ...fromBefore } = scheduleEvent(lunch);
    const notFound = 'The layout was not found.';
    for (const [event, paths] of [
      [layoutEvent(randomUUID()), [['events.1.layoutId', notFound]]],
      [
        { ...scheduleEvent(lunch), layoutId: layout.id },
        [['events.1.layoutId', 'An event shows a playlist or a layout, not both.']],
      ],
      [
        { ...scheduleEvent(lunch), playlistId: null },
        [['events.1.playlistId', 'An event shows a playlist or a layout: choose one.']],
      ],
      // A portal tab from before is refused: it would turn a layout's event into another.
      [fromBefore, [['events.1.layoutId', expect.any(String)]]],
    ] as const) {
      expect(await refused(await create(maker, [scheduleEvent(lunch), event]))).toEqual(paths);
    }
    // A layout that is gone and a playlist that is gone are told apart, the layout first.
    const both = [layoutEvent(randomUUID()), scheduleEvent(randomUUID())];
    expect(await refused(await create(maker, both))).toEqual([['events.0.layoutId', notFound]]);
    // No refusal writes an audit row (D3: an edit's 400).
    const audited = await auditEvents(maker, '&category=schedule');
    expect(audited.filter((event) => event.result !== 'success')).toEqual([]);
  });

  it('stays as it is when a stale save is refused', async () => {
    const schedule = await createSchedule(maker, 'Stale', usual, [layoutEvent(layout.id)]);
    await saved(await replace(maker, schedule.id, [layoutEvent(layout.id), scheduleEvent(lunch)]));
    const stale = await maker.fetch(`/api/schedules/${schedule.id}`, {
      method: 'PUT',
      json: {
        name: 'Stale',
        defaultPlaylistId: usual,
        events: [scheduleEvent(lunch)],
        expectedUpdatedAt: schedule.updatedAt,
      },
    });
    await expectError(stale, 'stale');
    expect(shows(await read(schedule.id))).toEqual([`layout ${layout.id}`, `playlist ${lunch}`]);
  });
});

describe('a layout that a schedule uses', () => {
  it('cannot be deleted, says which schedules use it, and goes once none does', async () => {
    const used = await createLayout(maker, 'Used by schedules', layoutZones(main, band));
    const names = ['Friday', 'monday', 'Saturday', 'Sunday', 'Thursday', 'Tuesday'];
    const schedules = [];
    for (const name of names) {
      schedules.push(await saved(await create(maker, [layoutEvent(used.id)], name), 201));
    }
    expect((await layoutOf(used.id)).scheduleCount).toBe(6);

    const refusedDelete = await maker.fetch(`/api/layouts/${used.id}`, { method: 'DELETE' });
    const error = await expectError(refusedDelete, 'layout_in_use');
    expect(error.message).toBe('This layout is used by a schedule. Change the schedule first.');
    // Up to five, by name without regard to case.
    expect(error.details).toEqual(
      ['Friday', 'monday', 'Saturday', 'Sunday', 'Thursday'].map((message) => ({
        path: 'schedule',
        message,
      })),
    );
    expect((await layoutOf(used.id)).id).toBe(used.id);

    // A screen that has it assigned is said first, as before.
    const display = await createDisplay(maker, org, 'Has the layout');
    await assignLayout(maker, display.id, used.id);
    const byScreen = await expectError(
      await maker.fetch(`/api/layouts/${used.id}`, { method: 'DELETE' }),
      'layout_in_use',
    );
    expect(byScreen.details).toEqual([{ path: 'display', message: 'Has the layout' }]);
    await assignPlaylist(maker, display.id, usual);

    // Deleting a schedule, or changing its event to a playlist, lets the layout go.
    for (const schedule of schedules.slice(1)) {
      const gone = await maker.fetch(`/api/schedules/${schedule.id}`, { method: 'DELETE' });
      expect(gone.status).toBe(204);
    }
    await saved(await replace(maker, schedules[0]?.id ?? '', [scheduleEvent(lunch)], 'Friday'));
    expect((await layoutOf(used.id)).scheduleCount).toBe(0);
    const deleted = await maker.fetch(`/api/layouts/${used.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    // The playlists of its zones are still used by the other layout, and stay.
    expect((await layoutOf(layout.id)).zones.map((zone) => zone.playlist.id)).toEqual([main, band]);
  });
});

describe('a push of a schedule with a layout, switched on', () => {
  it('writes version 9 with no name in it, whose files the player gets and whose plays it reports', async () => {
    const display = await createDisplay(maker, org, 'Cafe screen');
    const player = await pairPlayer(on, maker, display.id);
    const schedule = await saved(
      await create(
        maker,
        [layoutEvent(layout.id, '07:00', '11:00'), scheduleEvent(lunch, '11:30', '14:00')],
        'Cafe day',
      ),
      201,
    );
    await assignSchedule(maker, display.id, schedule.id);
    expect(await planRow(maker, display.id)).toMatchObject({ state: 'never_pushed', issues: [] });
    const result = await pushed(maker, display.id);
    expect(result).toMatchObject({ outcome: 'published', issues: [] });

    const response = await fetch(`${on.url}${ROUTES.playerManifest}`, { headers: player.headers });
    const raw = ((await response.json()) as { manifest: unknown }).manifest;
    const manifest = ManifestSchema.parse(raw);
    // The test screen is 640 by 360: the band is the lower 20 %.
    expect(manifest).toMatchObject({
      schemaVersion: 9,
      publicationId: result?.publicationId,
      schedule: {
        playlists: [{ count: 1 }, { count: 1 }, { count: 1 }, { count: 1 }],
        layouts: [
          {
            zones: [
              { rect: { x: 0, y: 0, width: 640, height: 288 }, playlist: 1 },
              { rect: { x: 0, y: 288, width: 640, height: 72 }, playlist: 2 },
            ],
          },
        ],
        events: [
          { layout: 0, start: '07:00', end: '11:00' },
          { playlist: 3, start: '11:30', end: '14:00' },
        ],
      },
    });
    expect(manifest).not.toHaveProperty('zones');
    // No name of a schedule, a layout, a zone or a playlist, and no id of a schedule or a layout.
    const text = JSON.stringify(raw);
    for (const secret of [
      'Cafe day',
      'Menu with a ticker',
      'Menu board',
      'Specials ticker',
      'Lunch loop',
      schedule.id,
      layout.id,
    ]) {
      expect(text).not.toContain(secret);
    }

    const json = { ...player.headers, 'content-type': 'application/json' };
    const urls = await fetch(`${on.url}${ROUTES.playerMediaUrls}`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ publicationId: manifest.publicationId, assetIds: images }),
    });
    expect(urls.status).toBe(200);
    // The band's item is the third of the whole list, shown in zone 1; the same item in zone 0
    // is a zone the document never puts it in.
    const record = (zone: number, secondsAgo: number) => ({
      publicationId: manifest.publicationId,
      itemIndex: 2,
      zone,
      endedAt: new Date(Date.now() - secondsAgo * 1000).toISOString(),
      durationMs: 5000,
      plays: 1,
      end: 'completed',
      obscured: 'none',
      clock: 'server',
    });
    const plays = await fetch(`${on.url}${ROUTES.playerPlays}`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        schemaVersion: 1,
        batchId: randomUUID(),
        sentAt: new Date().toISOString(),
        lost: 0,
        records: [record(1, 40), record(0, 20)],
      }),
    });
    expect(PlayBatchResponseSchema.parse(await plays.json())).toEqual({
      stored: 1,
      dropped: 1,
      duplicate: false,
    });
  });

  it('is waiting again when the layout is edited, and is version 4 again without a layout', async () => {
    const own = await createLayout(maker, 'Edited later', layoutZones(main, band, 20));
    const display = await createDisplay(maker, org, 'Changing screen');
    const schedule = await saved(await create(maker, [layoutEvent(own.id)], 'Changing'), 201);
    await assignSchedule(maker, display.id, schedule.id);
    expect(await pushed(maker, display.id)).toMatchObject({ outcome: 'published' });
    expect((await planRow(maker, display.id))?.state).toBe('up_to_date');

    // The layout itself changes; the schedule is not touched.
    const edited = await replaceDocument(maker, `/api/layouts/${own.id}`, {
      name: 'Edited later',
      zones: layoutZones(main, band, 30),
    });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect((await planRow(maker, display.id))?.state).toBe('changes');
    expect(await pushed(maker, display.id)).toMatchObject({ outcome: 'published' });

    await saved(await replace(maker, schedule.id, [scheduleEvent(lunch)], 'Changing'));
    expect((await planRow(maker, display.id))?.state).toBe('changes');
    expect(await pushed(maker, display.id)).toMatchObject({ outcome: 'published' });
    expect(await versionsOf(display.id)).toEqual([9, 9, 4]);
  });

  it('judges the layout on the screen it is pushed to: a zone too small there blocks that screen', async () => {
    // One per cent of 360 px is under the 16 px a zone needs.
    const thin = await createLayout(maker, 'Thin band', layoutZones(main, band, 1));
    const display = await createDisplay(maker, org, 'Small screen');
    const schedule = await saved(
      await create(maker, [scheduleEvent(lunch), layoutEvent(thin.id)], 'Thin'),
      201,
    );
    await assignSchedule(maker, display.id, schedule.id);
    expect(await planRow(maker, display.id)).toMatchObject({
      state: 'blocked',
      issues: [{ code: 'zone_too_small', path: 'events[1].zones[1]' }],
    });
    expect(await pushed(maker, display.id)).toMatchObject({
      outcome: 'rejected',
      publicationId: null,
    });
    expect(await versionsOf(display.id)).toEqual([]);
  });
});

describe('an event that shows a layout, switched off', () => {
  const notYet = 'An event cannot show a layout yet: layouts in schedules are not switched on.';

  it('cannot be given to a schedule that has none, new or old, and each one is named', async () => {
    const events = [scheduleEvent(lunch), layoutEvent(layout.id), layoutEvent(layout.id, '18:00')];
    const paths = [
      ['events.1.layoutId', notYet],
      ['events.2.layoutId', notYet],
    ];
    expect(await refused(await create(operator, events))).toEqual(paths);

    const schedule = await createSchedule(operator, 'Weekly', usual, [scheduleEvent(lunch)]);
    expect(await refused(await replace(operator, schedule.id, events, 'Weekly'))).toEqual(paths);
    expect(await read(schedule.id)).toEqual(schedule);
    // Before anything is asked of the layout: one that does not exist gets the same answer.
    expect(await refused(await create(operator, [layoutEvent(randomUUID())]))).toEqual([
      ['events.0.layoutId', notYet],
    ]);
    // A playlist event is saved as before.
    await saved(await replace(operator, schedule.id, [scheduleEvent(lunch)], 'Weekly'));
  });

  it('is kept, changed and taken away in a schedule that has one, until none is left', async () => {
    const schedule = await saved(await create(maker, [layoutEvent(layout.id)], 'Kept'), 201);
    const kept = await saved(
      await replace(
        operator,
        schedule.id,
        [layoutEvent(layout.id, '10:00', '12:00'), layoutEvent(layout.id, '18:00', '20:00')],
        'Kept',
      ),
    );
    expect(shows(kept)).toEqual([`layout ${layout.id}`, `layout ${layout.id}`]);
    await saved(await replace(operator, schedule.id, [scheduleEvent(lunch)], 'Kept'));
    expect(
      await refused(await replace(operator, schedule.id, [layoutEvent(layout.id)], 'Kept')),
    ).toEqual([['events.0.layoutId', notYet]]);
  });

  it('is refused by the plan and the push, by event, the screen keeps what it has, and no version 9 is written', async () => {
    const display = await createDisplay(maker, org, 'Held screen');
    const schedule = await saved(await create(maker, [scheduleEvent(lunch)], 'Held'), 201);
    await assignSchedule(maker, display.id, schedule.id);
    const shown = (await pushed(operator, display.id))?.publicationId;
    await saved(
      await replace(maker, schedule.id, [scheduleEvent(lunch), layoutEvent(layout.id)], 'Held'),
    );

    const issue = {
      code: 'schedule_layouts_not_enabled',
      path: 'events[1]',
      message:
        'Event 2 of this schedule shows a layout, and layouts in schedules are not switched on yet: screens cannot follow them until their player is updated. Change the event to a playlist, or remove it.',
    };
    expect(await planRow(operator, display.id)).toMatchObject({
      state: 'blocked',
      issues: [issue],
    });
    expect(await pushed(operator, display.id)).toMatchObject({
      outcome: 'rejected',
      publicationId: null,
      issues: [issue],
    });
    expect(await desiredPublicationId(operator, display.id)).toBe(shown);
    const [newest] = (await auditEvents(operator)).filter(
      (event) => event.action === 'publication.create',
    );
    expect(newest).toMatchObject({
      result: 'failure',
      detail: { displayId: display.id, reasons: ['schedule_layouts_not_enabled'], via: 'push' },
    });
    // A repeat of the push with the same key answers the same and writes nothing either.
    const key = randomUUID();
    for (const _ of [1, 2]) {
      const again = await push(operator, [display.id], key);
      expect(PushResponseSchema.parse(await again.json()).results[0]?.outcome).toBe('rejected');
    }
    // Assigning the schedule again, and publishing a playlist directly, write no version 9.
    await assignSchedule(operator, display.id, schedule.id);
    expect(await versionsOf(display.id)).toEqual([4]);

    // As the sentence says: with a playlist in its place it goes out again.
    await saved(await replace(operator, schedule.id, [scheduleEvent(lunch)], 'Held'));
    expect((await planRow(operator, display.id))?.state).toBe('up_to_date');
    // And with the switch on the same schedule with its layout is pushed as version 9.
    await saved(
      await replace(maker, schedule.id, [scheduleEvent(lunch), layoutEvent(layout.id)], 'Held'),
    );
    expect(await pushed(maker, display.id)).toMatchObject({ outcome: 'published' });
    expect(await versionsOf(display.id)).toEqual([4, 9]);
    // Off again: the screen keeps the version 9 it has, and nothing newer is written.
    expect((await planRow(operator, display.id))?.state).toBe('blocked');
    expect(await versionsOf(display.id)).toEqual([4, 9]);
  });
});

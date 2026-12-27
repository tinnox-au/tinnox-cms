/**
 * The first and the last day of a schedule event (CMS-199; docs/portal-v2/schedule-event-dates.md
 * sections 6 and 7): saved and read back, pushed as manifest version 8, and what
 * MANIFEST_V8_ENABLED holds back while it is off. One database, two APIs: the switch on, and off
 * (its default). How a player and the rule read the dates is in packages/contracts and
 * apps/player-web.
 */
import { randomUUID } from 'node:crypto';
import {
  ManifestSchema,
  PlayBatchResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  ROUTES,
  ScheduleDtoSchema,
  type PushPlanRow,
  type PushResult,
  type ScheduleDto,
  type ScheduleEventInput,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assignSchedule,
  auditEvents,
  createDisplay,
  createOrg,
  createPlaylist,
  createSchedule,
  desiredPublicationId,
  expectError,
  imageItem,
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

type Dates = Partial<Pick<ScheduleEventInput, 'startDate' | 'endDate'>>;
const DECEMBER = { startDate: '2026-12-01', endDate: '2026-12-24' };

let on: TestApp;
let off: TestApp;
let org: TestOrg;
/** The same organisation's owner at the API with the switch on, and at the one with it off. */
let maker: Operator;
let operator: Operator;
let images: string[];
let usual: string;
let special: string;

beforeAll(async () => {
  on = await startTestApp({ MANIFEST_V8_ENABLED: 'true' });
  off = await startTestApp();
  org = await createOrg('Schedule dates');
  maker = await signIn(on, org);
  operator = await signIn(off, org);
  images = [(await readyImage(on, maker)).id, (await readyImage(on, maker)).id];
  usual = await createPlaylist(maker, 'Usual loop', [imageItem(images[0] ?? '')]);
  special = await createPlaylist(maker, 'December loop', [imageItem(images[1] ?? '')]);
});
afterAll(async () => {
  await on.close();
  await off.close();
});

const dated = (dates: Dates, playlistId = special): ScheduleEventInput =>
  scheduleEvent(playlistId, '09:00', '17:00', undefined, dates);
const datesOf = (schedule: ScheduleDto) =>
  schedule.events.map(({ startDate, endDate }) => [startDate, endDate]);

const create = (by: Operator, events: readonly unknown[]): Promise<Response> =>
  by.fetch(ROUTES.schedules, {
    method: 'POST',
    json: { name: 'December', defaultPlaylistId: usual, events },
  });
const replace = (by: Operator, id: string, events: readonly unknown[]): Promise<Response> =>
  replaceDocument(by, `/api/schedules/${id}`, {
    name: 'December',
    defaultPlaylistId: usual,
    events,
  });
async function saved(response: Response, status = 200): Promise<ScheduleDto> {
  expect(response.status, await response.clone().text()).toBe(status);
  return ScheduleDtoSchema.parse(await response.json());
}
async function read(id: string): Promise<ScheduleDto> {
  return saved(await maker.fetch(`/api/schedules/${id}`));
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
/** The fields a 400 names, each once. */
async function refusedPaths(response: Response): Promise<string[]> {
  const error = await expectError(response, 'validation_failed');
  return [...new Set((error.details ?? []).map((detail) => detail.path))];
}

describe('the dates of an event, switched on', () => {
  it('are saved with the event, read back, moved and taken away, and audited as every save is', async () => {
    const events = [dated(DECEMBER), dated({ endDate: '2026-12-31' }), dated({})];
    const schedule = await saved(await create(maker, events), 201);
    expect(datesOf(schedule)).toEqual([
      ['2026-12-01', '2026-12-24'],
      [null, '2026-12-31'],
      [null, null],
    ]);
    expect(await read(schedule.id)).toEqual(schedule);

    // One day is a range too, and the years go as far as a date does.
    const moved = await saved(
      await replace(maker, schedule.id, [
        dated({ startDate: '2026-12-24', endDate: '2026-12-24' }),
        dated({ startDate: '1000-01-01', endDate: '9999-12-31' }),
      ]),
    );
    expect(datesOf(moved)).toEqual([
      ['2026-12-24', '2026-12-24'],
      ['1000-01-01', '9999-12-31'],
    ]);
    expect(datesOf(await saved(await replace(maker, schedule.id, [dated({})])))).toEqual([
      [null, null],
    ]);

    const audited = (await auditEvents(maker, '&category=schedule')).filter(
      (event) => event.objectId === schedule.id,
    );
    expect(audited.map((event) => [event.action, event.result, event.detail])).toEqual([
      ['schedule.update', 'success', { defaultPlaylistId: usual, eventCount: 1 }],
      ['schedule.update', 'success', { defaultPlaylistId: usual, eventCount: 2 }],
      ['schedule.create', 'success', { defaultPlaylistId: usual, eventCount: 3 }],
    ]);
  });

  it('are refused by field when they are out of order, no date, or not named at all', async () => {
    const { startDate: _start, endDate: _end, ...without } = dated({});
    for (const [event, paths] of [
      [dated({ startDate: '2026-12-24', endDate: '2026-12-23' }), ['events.1.endDate']],
      [dated({ startDate: '2026-02-30' }), ['events.1.startDate']],
      [dated({ endDate: '24.12.2026' }), ['events.1.endDate']],
      // A portal from before the dates is refused: it would delete them.
      [without, ['events.1.startDate', 'events.1.endDate']],
    ] as const) {
      expect(await refusedPaths(await create(maker, [dated({}), event]))).toEqual(paths);
    }
  });

  it('stay as they are when a stale save is refused', async () => {
    const schedule = await createSchedule(maker, 'Stale', usual, [dated(DECEMBER)]);
    await saved(await replace(maker, schedule.id, [dated(DECEMBER), dated({})]));
    const stale = await maker.fetch(`/api/schedules/${schedule.id}`, {
      method: 'PUT',
      json: {
        name: 'Stale',
        defaultPlaylistId: usual,
        events: [dated({})],
        expectedUpdatedAt: schedule.updatedAt,
      },
    });
    await expectError(stale, 'stale');
    expect(datesOf(await read(schedule.id))).toEqual([
      ['2026-12-01', '2026-12-24'],
      [null, null],
    ]);
  });
});

describe('a push of a schedule with dates, switched on', () => {
  it('writes version 8, whose files the player gets and whose plays it reports', async () => {
    const display = await createDisplay(maker, org, 'December screen');
    const player = await pairPlayer(on, maker, display.id);
    const schedule = await createSchedule(maker, 'Pushed', usual, [dated(DECEMBER)]);
    await assignSchedule(maker, display.id, schedule.id);
    const result = await pushed(maker, display.id);
    expect(result).toMatchObject({ outcome: 'published', issues: [] });

    const response = await fetch(`${on.url}${ROUTES.playerManifest}`, { headers: player.headers });
    const manifest = ManifestSchema.parse(
      ((await response.json()) as { manifest: unknown }).manifest,
    );
    expect(manifest).toMatchObject({
      schemaVersion: 8,
      publicationId: result?.publicationId,
      schedule: { events: [{ playlist: 1, start: '09:00', end: '17:00', ...DECEMBER }] },
    });

    const json = { ...player.headers, 'content-type': 'application/json' };
    const urls = await fetch(`${on.url}${ROUTES.playerMediaUrls}`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ publicationId: manifest.publicationId, assetIds: images }),
    });
    expect(urls.status).toBe(200);
    // A play of the event's playlist, the second item of the whole list.
    const plays = await fetch(`${on.url}${ROUTES.playerPlays}`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        schemaVersion: 1,
        batchId: randomUUID(),
        sentAt: new Date().toISOString(),
        lost: 0,
        records: [
          {
            publicationId: manifest.publicationId,
            itemIndex: 1,
            zone: 0,
            endedAt: new Date(Date.now() - 20_000).toISOString(),
            durationMs: 5000,
            plays: 1,
            end: 'completed',
            obscured: 'none',
            clock: 'server',
          },
        ],
      }),
    });
    expect(PlayBatchResponseSchema.parse(await plays.json())).toEqual({
      stored: 1,
      dropped: 0,
      duplicate: false,
    });
  });

  it('is waiting again when a date moves, and is version 4 again without dates', async () => {
    const display = await createDisplay(maker, org, 'Changing screen');
    const player = await pairPlayer(on, maker, display.id);
    const version = async () => {
      const response = await fetch(`${on.url}${ROUTES.playerManifest}`, {
        headers: player.headers,
      });
      return ((await response.json()) as { manifest: { schemaVersion: number } }).manifest
        .schemaVersion;
    };
    const schedule = await createSchedule(maker, 'Changing', usual, [dated(DECEMBER)]);
    await assignSchedule(maker, display.id, schedule.id);
    await pushed(maker, display.id);
    expect((await planRow(maker, display.id))?.state).toBe('up_to_date');
    expect(await version()).toBe(8);

    await saved(await replace(maker, schedule.id, [dated({ ...DECEMBER, endDate: '2026-12-26' })]));
    expect((await planRow(maker, display.id))?.state).toBe('changes');
    await saved(await replace(maker, schedule.id, [dated({})]));
    expect((await planRow(maker, display.id))?.state).toBe('changes');
    expect(await pushed(maker, display.id)).toMatchObject({ outcome: 'published' });
    expect(await version()).toBe(4);
  });
});

describe('the dates of an event, switched off', () => {
  it('cannot be given to a schedule that has none, new or old, and each one is named', async () => {
    const events = [dated({}), dated(DECEMBER), dated({ endDate: '2026-12-24' })];
    const paths = ['events.1.startDate', 'events.1.endDate', 'events.2.endDate'];
    expect(await refusedPaths(await create(operator, events))).toEqual(paths);

    const schedule = await createSchedule(operator, 'Weekly', usual, [dated({})]);
    expect(await refusedPaths(await replace(operator, schedule.id, events))).toEqual(paths);
    expect(await read(schedule.id)).toEqual(schedule);
    // A weekly event is saved as before.
    await saved(await replace(operator, schedule.id, [dated({}), dated({})]));
  });

  it('are kept, moved and taken away in a schedule that has some, until none is left', async () => {
    const schedule = await createSchedule(maker, 'Kept', usual, [dated(DECEMBER), dated({})]);
    const kept = await saved(
      await replace(operator, schedule.id, [dated({}), dated({ endDate: '2026-12-26' })]),
    );
    expect(datesOf(kept)).toEqual([
      [null, null],
      [null, '2026-12-26'],
    ]);
    await saved(await replace(operator, schedule.id, [dated({})]));
    expect(await refusedPaths(await replace(operator, schedule.id, [dated(DECEMBER)]))).toEqual([
      'events.0.startDate',
      'events.0.endDate',
    ]);
  });

  it('are refused by the plan and the push, by event, and the screen keeps what it has', async () => {
    const display = await createDisplay(maker, org, 'Held screen');
    const schedule = await createSchedule(maker, 'Held', usual, [dated({})]);
    await assignSchedule(maker, display.id, schedule.id);
    const shown = (await pushed(maker, display.id))?.publicationId;
    await saved(await replace(maker, schedule.id, [dated({}), dated(DECEMBER)]));

    const issue = {
      code: 'schedule_dates_not_enabled',
      path: 'events[1]',
      message:
        'Event 2 of this schedule has dates, and dates are not switched on yet: screens cannot follow them until their player is updated. Remove the event.',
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
      detail: { displayId: display.id, reasons: ['schedule_dates_not_enabled'], via: 'push' },
    });

    // As the sentence says: without the event it goes out again.
    await saved(await replace(operator, schedule.id, [dated({})]));
    expect((await planRow(operator, display.id))?.state).toBe('up_to_date');
  });

  it('do not hold back a schedule that only ever plays its default playlist', async () => {
    const display = await createDisplay(maker, org, 'Default screen');
    const schedule = await createSchedule(maker, 'Default only', usual, [dated(DECEMBER, usual)]);
    await assignSchedule(maker, display.id, schedule.id);
    expect(await pushed(operator, display.id)).toMatchObject({ outcome: 'published' });
  });

  it('answer another organisation as an unknown id does, with a date in the body or without', async () => {
    const other = await signIn(off, await createOrg('Schedule dates, other'));
    const schedule = await createSchedule(maker, 'Foreign', usual, [dated(DECEMBER)]);
    const theirs = await createPlaylist(other, 'Their loop', []);
    const answers = [];
    for (const id of [schedule.id, randomUUID()]) {
      for (const dates of [{}, DECEMBER]) {
        const response = await other.fetch(`/api/schedules/${id}`, {
          method: 'PUT',
          json: {
            name: 'Foreign',
            defaultPlaylistId: theirs,
            events: [dated(dates, theirs)],
            expectedUpdatedAt: schedule.updatedAt,
          },
        });
        const { error } = (await response.json()) as { error: { code: string; message: string } };
        answers.push([response.status, error.code, error.message]);
      }
    }
    expect(answers).toEqual(Array(4).fill([404, 'not_found', 'The schedule was not found.']));
  });
});

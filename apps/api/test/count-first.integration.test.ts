/**
 * Count first and refuse (CMS-203; docs/portal-v2/schedule-layouts.md section 5.6). The push plan
 * and the push count the item rows of a schedule's or a layout's playlists before they load any
 * item. Content that is over its screen's item limit is refused there, with the sentence the
 * planner would give, and its items are never read into the API: the read is open to every
 * member and every open portal tab polls it.
 */
import {
  LAYOUT_UNITS,
  PushPlanResponseSchema,
  PushResponseSchema,
  type PushPlanRow,
} from '@tinnox/contracts';
import type { Pool } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  createApp,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  layoutEvent,
  layoutZones,
  push,
  scheduleEvent,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** One statement a transaction of the app sent: its text and its values. */
interface Sent {
  readonly sql: string;
  readonly values: readonly unknown[];
}

/**
 * A pool that writes down every statement sent on a connection taken with `connect()`, which is
 * how every transaction of packages/db takes one.
 */
function recording(pool: Pool, sent: Sent[]): Pool {
  const wrap = <T extends object>(client: T): T =>
    new Proxy(client, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        const call = value as (...args: unknown[]) => unknown;
        if (key !== 'query') return call.bind(target);
        return (text: unknown, ...rest: unknown[]) => {
          const sql =
            typeof text === 'string' ? text : ((text as { text?: string } | null)?.text ?? '');
          const values =
            (Array.isArray(rest[0]) ? (rest[0] as unknown[]) : undefined) ??
            (text as { values?: unknown[] } | null)?.values ??
            [];
          sent.push({ sql, values });
          return Reflect.apply(call, target, [text, ...rest]);
        };
      },
    });
  return new Proxy(pool, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      const call = value as (...args: unknown[]) => unknown;
      if (key !== 'connect') return call.bind(target);
      return async (...args: unknown[]) =>
        wrap((await Reflect.apply(call, target, args)) as object);
    },
  });
}

/** The statement that reads playlist items: it names their columns. */
const READS_ITEMS = /SELECT playlist_id, media_id, app_id[\s\S]*FROM playlist_item/;
/** The statement that only counts them. */
const COUNTS_ITEMS = /count\(\*\)[\s\S]*FROM playlist_item[\s\S]*GROUP BY playlist_id/;

describe('count first and refuse', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;
  const sent: Sent[] = [];
  /** Playlists by what they are for; the route takes three items. */
  let big: string;
  let alsoBig: string;
  let small: string;
  let pair: string;
  let screens: { over: string; fits: string; overLayout: string; alone: string };

  beforeAll(async () => {
    t = await startTestApp({ LIMIT_MAX_PLAYLIST_ITEMS: '3' }, 1000, {
      wrapPool: (pool) => recording(pool, sent),
    });
    org = await createOrg('Count first');
    operator = await signIn(t, org);
    const clock = await createApp(operator);
    const items = (count: number) => Array.from({ length: count }, () => appItem(clock.id));
    big = await createPlaylist(operator, 'Big', items(3));
    alsoBig = await createPlaylist(operator, 'Also big', items(3));
    small = await createPlaylist(operator, 'Small', items(1));
    pair = await createPlaylist(operator, 'Pair', items(2));
    // Six item rows where three fit; three where three fit; four in a layout where three fit.
    const over = await createSchedule(operator, 'Over', big, [scheduleEvent(alsoBig)]);
    const fits = await createSchedule(operator, 'Fits', small, [scheduleEvent(pair)]);
    const overLayout = await createLayout(operator, 'Over layout', layoutZones(big, small));
    const display = async (name: string) => (await createDisplay(operator, org, name)).id;
    screens = {
      over: await display('Over'),
      fits: await display('Fits'),
      overLayout: await display('Over layout'),
      alone: await display('Alone'),
    };
    await assignSchedule(operator, screens.over, over.id);
    await assignSchedule(operator, screens.fits, fits.id);
    await assignLayout(operator, screens.overLayout, overLayout.id);
    // One playlist on its own is not totalled: its own limit is judged by the planner, as before.
    await assignPlaylist(operator, screens.alone, alsoBig);
  });
  afterAll(async () => {
    await t.close();
  });

  const plan = async (): Promise<Map<string, PushPlanRow>> => {
    const response = await operator.fetch('/api/push');
    const { items } = PushPlanResponseSchema.parse(await response.json());
    return new Map(items.map((row) => [row.display.id, row]));
  };

  it('refuses content over the limit in the push plan, at the schedule or the layout, with the total', async () => {
    const rows = await plan();
    expect(rows.get(screens.over)).toMatchObject({
      state: 'blocked',
      issues: [
        {
          code: 'too_many_items',
          path: 'schedule',
          message:
            'The playlists of this schedule hold 6 items in total; The browser player supports up to 3 (a document counts once per page).',
        },
      ],
    });
    expect(rows.get(screens.overLayout)).toMatchObject({
      state: 'blocked',
      issues: [
        {
          code: 'too_many_items',
          path: 'layout',
          message:
            'The playlists of this layout hold 4 items in total; The browser player supports up to 3 (a document counts once per page).',
        },
      ],
    });
    expect(rows.get(screens.fits)).toMatchObject({ state: 'never_pushed', issues: [] });
    expect(rows.get(screens.alone)).toMatchObject({ state: 'never_pushed', issues: [] });
  });

  it('counts once and reads no item of a playlist that only over-limit content uses', async () => {
    sent.length = 0;
    await plan();
    expect(sent.filter(({ sql }) => COUNTS_ITEMS.test(sql))).toHaveLength(1);
    const reads = sent.filter(({ sql }) => READS_ITEMS.test(sql));
    expect(reads).toHaveLength(1);
    const asked = new Set(reads[0]?.values[0] as string[]);
    // Big is in the schedule and the layout that are over, and nowhere else.
    expect(asked.has(big)).toBe(false);
    // Also big is in the schedule that is over, but one screen plays it alone.
    expect([...asked].sort()).toEqual([alsoBig, small, pair].sort());
  });

  it('refuses the same content in the push, and publishes what fits', async () => {
    const before = await plan();
    const response = await push(operator, [screens.over, screens.overLayout, screens.fits]);
    expect(response.status, await response.clone().text()).toBe(200);
    const { results } = PushResponseSchema.parse(await response.json());
    expect(results.map((r) => [r.displayId, r.outcome])).toEqual([
      [screens.over, 'rejected'],
      [screens.overLayout, 'rejected'],
      [screens.fits, 'published'],
    ]);
    expect(results[0]?.issues).toEqual(before.get(screens.over)?.issues);
    expect(results[1]?.issues).toEqual(before.get(screens.overLayout)?.issues);
  });

  it('lets content at the limit through to the planner, which judges it as before', async () => {
    // Three rows where three fit: not refused by the count, and published.
    const rows = await plan();
    expect(rows.get(screens.fits)?.state).toBe('up_to_date');
  });
});

/**
 * Denial of service by a large combination (row S4 of the same document): how many statements a
 * push plan sends does not depend on how many events, layouts and zones a schedule has. The
 * statements are compared as texts, so a new one shows in the failure by its text.
 */
describe('a push plan of a schedule with layouts (MANIFEST_V9_ENABLED)', () => {
  /** The item limit of this API: above the 37 items of the wide schedule. */
  const LIMIT = 40;
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;
  const sent: Sent[] = [];
  let clock: string;
  let usual: string;
  let screen: string;

  beforeAll(async () => {
    t = await startTestApp(
      {
        LIMIT_MAX_PLAYLIST_ITEMS: String(LIMIT),
        MANIFEST_V8_ENABLED: 'true',
        MANIFEST_V9_ENABLED: 'true',
      },
      1000,
      { wrapPool: (pool) => recording(pool, sent) },
    );
    org = await createOrg('Count first, layouts');
    operator = await signIn(t, org);
    clock = (await createApp(operator)).id;
    usual = await playlistOf('Usual', 1);
    screen = (await createDisplay(operator, org, 'One screen')).id;
  });
  afterAll(async () => {
    await t.close();
  });

  const playlistOf = (name: string, count: number): Promise<string> =>
    createPlaylist(
      operator,
      name,
      Array.from({ length: count }, () => appItem(clock)),
    );
  /** A layout of one column for each playlist. */
  async function columns(name: string, playlists: readonly string[]): Promise<string> {
    const width = Math.floor(LAYOUT_UNITS / playlists.length);
    const zones = playlists.map((playlistId, n) => ({
      playlistId,
      x: n * width,
      y: 0,
      width,
      height: LAYOUT_UNITS,
    }));
    return (await createLayout(operator, name, zones)).id;
  }
  /** The push plan's rows by screen, and every statement the request sent. */
  async function planned(): Promise<{
    rows: Map<string, PushPlanRow>;
    statements: readonly Sent[];
  }> {
    sent.length = 0;
    const response = await operator.fetch('/api/push');
    const statements = [...sent];
    const { items } = PushPlanResponseSchema.parse(await response.json());
    return { rows: new Map(items.map((row) => [row.display.id, row])), statements };
  }

  const READS_LAYOUTS = /FROM layout l\s+JOIN layout_zone/;
  /** Each read of the content, which one plan sends once. */
  const LOADERS: Readonly<Record<string, RegExp>> = {
    schedules: /FROM schedule s\s+LEFT JOIN schedule_event/,
    layouts: READS_LAYOUTS,
    playlists: /SELECT id, name, transition, shuffle FROM playlist/,
    count: COUNTS_ITEMS,
    items: READS_ITEMS,
  };

  it('sends the same statements for one event as for twelve that each show another layout of two to four zones, each read of the content once', async () => {
    const lunch = await playlistOf('Lunch', 1);
    const onePlaylist = await createSchedule(operator, 'One playlist', usual, [
      scheduleEvent(lunch),
    ]);
    const oneLayout = await createSchedule(operator, 'One layout', usual, [
      layoutEvent(await columns('Alone', [usual, lunch])),
    ]);
    const events = [];
    for (let n = 0; n < 12; n += 1) {
      const zones: string[] = [];
      for (let zone = 0; zone < 2 + (n % 3); zone += 1) {
        zones.push(await playlistOf(`Zone ${n}.${zone}`, 1));
      }
      events.push(layoutEvent(await columns(`Layout ${n}`, zones)));
    }
    const twelve = await createSchedule(operator, 'Twelve layouts', usual, events);

    const statementsFor = async (scheduleId: string): Promise<string[]> => {
      await assignSchedule(operator, screen, scheduleId);
      const { rows, statements } = await planned();
      expect(rows.get(screen)).toMatchObject({ state: 'never_pushed', issues: [] });
      return statements.map(({ sql }) => sql);
    };
    const forPlaylist = await statementsFor(onePlaylist.id);
    const forOne = await statementsFor(oneLayout.id);
    const forTwelve = await statementsFor(twelve.id);

    expect(forTwelve).toEqual(forOne);
    // A schedule with no layout sends one fewer: the read of the layouts, which has nothing to
    // ask for. It is the only difference.
    expect(forPlaylist).toEqual(forTwelve.filter((sql) => !READS_LAYOUTS.test(sql)));
    for (const [what, pattern] of Object.entries(LOADERS)) {
      expect(
        forTwelve.filter((sql) => pattern.test(sql)),
        `the read of the ${what}`,
      ).toHaveLength(1);
    }
  });

  it('refuses a schedule whose layouts’ playlists are over the limit together, and reads no item of a playlist that only it uses', async () => {
    // The default and three zones: 1 + 3 x 15 = 46 items where 40 fit; no layout is over alone.
    const [first, second, third] = [
      await playlistOf('First fifteen', 15),
      await playlistOf('Second fifteen', 15),
      await playlistOf('Third fifteen', 15),
    ];
    const over = await createSchedule(operator, 'Over by its zones', usual, [
      layoutEvent(await columns('Thirty', [first, second]), '07:00', '11:00'),
      layoutEvent(await columns('Sixteen', [usual, third]), '12:00', '16:00'),
    ]);
    const fits = await createSchedule(operator, 'Fits', usual, [scheduleEvent(third)]);
    const beside = (await createDisplay(operator, org, 'Beside it')).id;
    await assignSchedule(operator, screen, over.id);
    await assignSchedule(operator, beside, fits.id);

    const { rows, statements } = await planned();
    expect(rows.get(screen)).toMatchObject({
      state: 'blocked',
      issues: [
        {
          code: 'too_many_items',
          path: 'schedule',
          message:
            'The playlists of this schedule hold 46 items in total; The browser player supports up to 40 (a document counts once per page).',
        },
      ],
    });
    expect(rows.get(beside)).toMatchObject({ state: 'never_pushed', issues: [] });
    const reads = statements.filter(({ sql }) => READS_ITEMS.test(sql));
    expect(reads).toHaveLength(1);
    // The first and the second are in a zone of the schedule that is over, and nowhere else.
    expect([...(reads[0]?.values[0] as string[])].sort()).toEqual([usual, third].sort());
  });
});

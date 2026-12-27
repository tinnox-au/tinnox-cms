/**
 * Count first and refuse (CMS-203; docs/portal-v2/schedule-layouts.md section 5.6). The push plan
 * and the push count the item rows of a schedule's or a layout's playlists before they load any
 * item. Content that is over its screen's item limit is refused there, with the sentence the
 * planner would give, and its items are never read into the API: the read is open to every
 * member and every open portal tab polls it.
 */
import { PushPlanResponseSchema, PushResponseSchema, type PushPlanRow } from '@tinnox/contracts';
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

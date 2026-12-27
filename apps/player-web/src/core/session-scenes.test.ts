// The change of scene on the player (CMS-203, docs/portal-v2/schedule-layouts.md sections 1, 3.1,
// 3.3 and 3.4): a schedule of manifest version 9 goes from a playlist to a layout and back while
// the publication stays the same. Real loops, the real rule and the real sleep under fake timers;
// only the presenters are fakes.
import {
  isMediaItem,
  isWebItem,
  type ManifestAppItemV3,
  type ManifestItem,
  type ManifestScheduleEventV9,
  type ManifestV9,
  type Rect,
  type WorkingHours,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerFault } from './errors.ts';
import {
  EVERY_DAY,
  makeAppItem,
  makeAsset,
  makeManifestV9,
  makeWebItem,
  type TestRun,
} from './fakes.test-support.ts';
import { nextStep, peekNext, type PlaybackEvent, type ShownItem } from './playback.ts';
import type { ZonePlayEvent } from './play-recorder.ts';
import { PlaybackSession } from './session.ts';
import { sleep } from './timing.ts';
import { inLayout, viewOffset, type ZonePresenter } from './zones.ts';

const HOUR = 3_600_000;
// Melbourne is UTC+11 in November: Monday 16 November 2026, half a minute before 09:00 local.
const BEFORE_NINE = Date.parse('2026-11-15T21:59:30Z');
const MAIN: Rect = { x: 0, y: 0, width: 1920, height: 900 };
const BAND: Rect = { x: 0, y: 900, width: 1920, height: 180 };
const LEFT: Rect = { x: 0, y: 0, width: 960, height: 1080 };
const RIGHT: Rect = { x: 960, y: 0, width: 960, height: 1080 };

/** A still that holds for an hour: only a schedule edge or a wake moves a zone on before then. */
const still = (): ManifestAppItemV3 => makeAppItem(HOUR);
const one = (): TestRun => ({ items: [still()] });
const rule = (start: string, end: string) => ({
  days: EVERY_DAY,
  start,
  end,
  startDate: null,
  endDate: null,
});
const onLayout = (layout: number, start: string, end: string): ManifestScheduleEventV9 => ({
  layout,
  ...rule(start, end),
});
const onPlaylist = (playlist: number, start: string, end: string): ManifestScheduleEventV9 => ({
  playlist,
  ...rule(start, end),
});
const band = (main: number, other: number) => [
  { rect: MAIN, playlist: main },
  { rect: BAND, playlist: other },
];
const idOf = (item: ManifestItem | undefined): string =>
  item === undefined ? 'none' : isMediaItem(item) ? item.assetId : item.appId;

/** A fake presenter per zone, writing what each zone did, in order. */
function world() {
  /** What happened, in order: `show 0 <id>` when a reveal is done, `remove 1`, `clear 0`. */
  const log: string[] = [];
  const shown = new Map<
    number,
    { id: string; rect: Rect | null; inLayout: boolean; offset: number }[]
  >();
  const failing = new Set<string>();
  /** Zones whose next show takes this long before the item is on screen. */
  const slow = new Map<number, number>();
  const events: { zone: number; event: PlaybackEvent }[] = [];
  const plays: { zone: number; event: ZonePlayEvent }[] = [];
  const abort = new AbortController();
  let active: ManifestV9 | null = null;
  /** Web pages alive in each presenter: the one on screen, one loading and one loaded ahead. */
  const pages = new Map<ZonePresenter, { on: boolean; loading: boolean; ahead: string | null }>();
  let mostPages = 0;
  const count = (): void => {
    let alive = 0;
    for (const page of pages.values()) {
      alive += (page.on ? 1 : 0) + (page.loading ? 1 : 0) + (page.ahead === null ? 0 : 1);
    }
    mostPages = Math.max(mostPages, alive);
  };

  const presenterOf = (zone: number): ZonePresenter => {
    const page = { on: false, loading: false, ahead: null as string | null };
    const presenter: ZonePresenter = {
      show: async (item, view, signal): Promise<ShownItem> => {
        const id = idOf(item);
        const web = isWebItem(item);
        log.push(`prepare ${zone} ${id}`);
        // What was loaded ahead is for this item or for none.
        const taken = web && page.ahead === id;
        page.ahead = null;
        page.loading = web && !taken;
        count();
        try {
          const revealMs = slow.get(zone);
          if (revealMs !== undefined) await sleep(revealMs, signal);
          if (failing.has(id)) throw new PlayerFault('playback_error', 'injected');
        } catch (err) {
          page.loading = false;
          throw err;
        }
        page.loading = false;
        page.on = web;
        log.push(`show ${zone} ${id}`);
        shown.set(zone, [
          ...(shown.get(zone) ?? []),
          { id, rect: view.contentRect, inLayout: inLayout(view), offset: viewOffset(view) },
        ]);
        return { finished: null };
      },
      prepare: (item) => {
        page.ahead = idOf(item);
        log.push(`ahead ${zone} ${page.ahead}`);
        count();
      },
      clear: () => {
        page.on = false;
        page.ahead = null;
        log.push(`clear ${zone}`);
      },
      inUse: () => new Set(),
      remove: () => {
        pages.delete(presenter);
        log.push(`remove ${zone}`);
      },
    };
    pages.set(presenter, page);
    return presenter;
  };

  const session = new PlaybackSession({
    loadActive: async () => active,
    presenter: presenterOf(0),
    createPresenter: presenterOf,
    clock: { now: () => Date.now() },
    sleep,
    random: () => 0,
    signal: abort.signal,
    onEvent: (event) => events.push({ zone: 0, event }),
    onZoneEvent: (zone, event) => events.push({ zone, event }),
    plays: { onZoneEvent: (zone, event) => plays.push({ zone, event }) },
  });
  return {
    session,
    log,
    failing,
    slow,
    events,
    plays,
    abort,
    activate(manifest: ManifestV9 | null) {
      active = manifest;
    },
    /** What zone `zone` has shown, by item id. */
    of: (zone: number): string[] => (shown.get(zone) ?? []).map(({ id }) => id),
    /** The last item zone `zone` showed, with the view it was shown in. */
    last: (zone: number) => (shown.get(zone) ?? []).at(-1),
    removed: (): string[] => log.filter((line) => line.startsWith('remove')),
    mostPages: () => mostPages,
  };
}

describe('the change of scene (CMS-203)', () => {
  let w: ReturnType<typeof world>;
  /** Starts the session half a minute before 09:00 and lets every zone show its first item. */
  const start = async (manifest: ManifestV9): Promise<void> => {
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
  };
  /** Past 09:00, and long enough for a failed item's pause and the zones' first items. */
  const pastNine = (): Promise<unknown> => vi.advanceTimersByTimeAsync(32_000);
  const id = (manifest: ManifestV9, index: number): string => idOf(manifest.assets[index]);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_NINE);
    w = world();
  });
  afterEach(() => {
    w.abort.abort();
    vi.useRealTimers();
  });

  it('goes from a playlist to a layout on the minute, and back: the main zone leads', async () => {
    // Run 0 the default, runs 1 and 2 the layout of 09:00 to 10:00.
    const m = makeManifestV9([one(), one(), one()], [band(1, 2)], [onLayout(0, '09:00', '10:00')]);
    await start(m);
    expect(w.of(0)).toEqual([id(m, 0)]);
    expect(w.last(0)).toMatchObject({ rect: null, inLayout: false });
    expect(w.of(1)).toEqual([]);

    await pastNine();
    // The still was cut on the minute; the main zone has the layout's main box.
    expect(w.of(0)).toEqual([id(m, 0), id(m, 1)]);
    expect(w.last(0)).toMatchObject({ rect: MAIN, inLayout: true });
    // The band started only once the main zone had shown its item, in its own box.
    expect(w.of(1)).toEqual([id(m, 2)]);
    expect(w.last(1)).toMatchObject({ rect: BAND, inLayout: true, offset: 2 });
    expect(w.log.indexOf(`show 0 ${id(m, 1)}`)).toBeLessThan(
      w.log.indexOf(`prepare 1 ${id(m, 2)}`),
    );
    expect(w.removed()).toEqual([]);

    await vi.advanceTimersByTimeAsync(HOUR);
    // Back to the default on the whole screen: the band is gone once the main zone has shown it.
    expect(w.of(0)).toEqual([id(m, 0), id(m, 1), id(m, 0)]);
    expect(w.last(0)).toMatchObject({ rect: null, inLayout: false });
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.log.lastIndexOf(`show 0 ${id(m, 0)}`)).toBeLessThan(w.log.indexOf('remove 1'));
  });

  it('writes a play record of another zone by its place in the whole publication', async () => {
    const m = makeManifestV9([one(), one(), one()], [band(1, 2)], [onLayout(0, '08:00', '10:00')]);
    await start(m);
    expect(w.plays.filter(({ zone }) => zone === 1).map(({ event }) => event)).toEqual([
      { type: 'shown', publicationId: m.publicationId, itemIndex: 2, itemDurationMs: HOUR },
    ]);
    expect(w.plays.filter(({ zone }) => zone === 0).map(({ event }) => event)).toEqual([
      { type: 'shown', publicationId: m.publicationId, itemIndex: 1, itemDurationMs: HOUR },
    ]);
  });

  it('removes every other zone at a change, also one with the same number, and starts the new ones', async () => {
    // 08:00 to 09:00 layout 0 (runs 1 and 2), 09:00 to 10:00 layout 1 (runs 3 and 4).
    const m = makeManifestV9(
      [one(), one(), one(), one(), one()],
      [
        band(1, 2),
        [
          { rect: LEFT, playlist: 3 },
          { rect: RIGHT, playlist: 4 },
        ],
      ],
      [onLayout(0, '08:00', '09:00'), onLayout(1, '09:00', '10:00')],
    );
    await start(m);
    expect([w.of(0), w.of(1)]).toEqual([[id(m, 1)], [id(m, 2)]]);
    await pastNine();
    expect([w.of(0), w.of(1)]).toEqual([
      [id(m, 1), id(m, 3)],
      [id(m, 2), id(m, 4)],
    ]);
    expect(w.last(0)).toMatchObject({ rect: LEFT });
    expect(w.last(1)).toMatchObject({ rect: RIGHT, offset: 4 });
    // In one step, after the main zone's reveal: the old zone goes, then the new one starts.
    const reveal = w.log.indexOf(`show 0 ${id(m, 3)}`);
    expect(w.log.slice(reveal, reveal + 3)).toEqual([
      `show 0 ${id(m, 3)}`,
      'remove 1',
      `prepare 1 ${id(m, 4)}`,
    ]);
  });

  it('leaves the old scene whole while the first item of the new one cannot be shown', async () => {
    const m = makeManifestV9(
      [one(), one(), one(), { items: [still(), still()] }, one()],
      [band(1, 2), band(3, 4)],
      [onLayout(0, '08:00', '09:00'), onLayout(1, '09:00', '10:00')],
    );
    w.failing.add(id(m, 3));
    w.slow.set(0, 200);
    await start(m);
    // Just past 09:00: the main zone is on its first try of the new scene.
    await vi.advanceTimersByTimeAsync(29_500);
    expect(w.log).toContain(`prepare 0 ${id(m, 3)}`);
    expect(w.removed()).toEqual([]);
    expect(w.of(1)).toEqual([id(m, 2)]);
    await vi.advanceTimersByTimeAsync(2_000);
    // The scene's next item could be shown: now the screen changes.
    expect(w.of(0)).toEqual([id(m, 1), id(m, 4)]);
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.of(1)).toEqual([id(m, 2), id(m, 5)]);
  });

  it('passes a scene over when its main playlist fails as a whole: its other zones never start', async () => {
    // The layout of 09:00 lies over one that goes on all morning.
    const m = makeManifestV9(
      [one(), one(), one(), one(), one()],
      [band(1, 2), band(3, 4)],
      [onLayout(1, '09:00', '10:00'), onLayout(0, '08:00', '12:00')],
    );
    w.failing.add(id(m, 3));
    await start(m);
    await pastNine();
    expect(w.events.some(({ event }) => event.type === 'item_failed')).toBe(true);
    // The scene under it went on: its main playlist from its first item, its band untouched.
    expect(w.of(0)).toEqual([id(m, 1), id(m, 1)]);
    expect(w.of(1)).toEqual([id(m, 2)]);
    expect(w.removed()).toEqual([]);
    expect(w.log).not.toContain(`prepare 1 ${id(m, 4)}`);
    expect(w.events.some(({ event }) => event.type === 'all_failed')).toBe(false);
  });

  it('plays through two events in a row with the same layout: nothing restarts', async () => {
    const m = makeManifestV9(
      [one(), one(), one()],
      [band(1, 2)],
      [onLayout(0, '08:00', '09:00'), onLayout(0, '09:00', '10:00')],
    );
    await start(m);
    const before = [...w.log];
    await pastNine();
    expect(w.log).toEqual(before);
  });

  it('carries the main playlist on at its next item when only the scene around it changes', async () => {
    // The default playlist is also the main zone of the layout of 09:00.
    const m = makeManifestV9(
      [{ items: [still(), still()] }, one()],
      [band(0, 1)],
      [onLayout(0, '09:00', '10:00')],
    );
    await start(m);
    expect(w.last(0)).toMatchObject({ id: id(m, 0), rect: null });
    await pastNine();
    // Cut on the minute, though its own playlist may still be shown; then its next item.
    expect(w.of(0)).toEqual([id(m, 0), id(m, 1)]);
    expect(w.last(0)).toMatchObject({ rect: MAIN, inLayout: true });
    expect(w.of(1)).toEqual([id(m, 2)]);
  });

  it('stops every zone of a scheduled layout on the minute when the working hours end', async () => {
    const hours: WorkingHours = EVERY_DAY.map(() => ({ start: '08:00', end: '09:00' }));
    const m = makeManifestV9(
      [one(), one(), one()],
      [band(0, 1)],
      [onPlaylist(2, '12:00', '13:00')],
      {
        defaultLayout: 0,
        workingHours: hours,
      },
    );
    await start(m);
    expect([w.of(0), w.of(1)]).toEqual([[id(m, 0)], [id(m, 1)]]);
    await pastNine();
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.events.at(-1)).toEqual({ zone: 0, event: { type: 'no_content', reason: 'not_now' } });
  });

  it('keeps the other zones of a default layout playing while its main zone has nothing to show', async () => {
    const later = (await makeAsset(1)).asset;
    const m = makeManifestV9(
      [
        { items: [{ ...later, availableFrom: '2027-01-01T00:00', availableUntil: null }] },
        one(),
        one(),
      ],
      [band(0, 1)],
      [onPlaylist(2, '12:00', '13:00')],
      { defaultLayout: 0 },
    );
    await start(m);
    expect(w.of(0)).toEqual([]);
    expect(w.of(1)).toEqual([id(m, 1)]);
    expect(w.last(1)).toMatchObject({ rect: BAND });
  });

  it('keeps the old scene until the main zone has shown an item of a new publication', async () => {
    const make = () =>
      makeManifestV9([one(), one(), one()], [band(1, 2)], [onLayout(0, '08:00', '10:00')]);
    const first = make();
    await start(first);
    const second = make();
    w.slow.set(0, 200);
    w.activate(second);
    w.session.wake();
    await vi.advanceTimersByTimeAsync(100);
    expect(w.removed()).toEqual([]);
    await vi.advanceTimersByTimeAsync(400);
    expect(w.of(0)).toEqual([id(first, 1), id(second, 1)]);
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.of(1).at(-1)).toBe(id(second, 2));
  });

  it("keeps the files of a scheduled layout's other zones from being collected", async () => {
    const picture = (await makeAsset(7)).asset;
    const m = makeManifestV9(
      [one(), one(), { items: [picture] }],
      [band(1, 2)],
      [onLayout(0, '08:00', '10:00')],
    );
    expect(w.session.inUse().has(picture.sha256)).toBe(false);
    await start(m);
    expect(w.session.inUse().has(picture.sha256)).toBe(true);
  });
});

describe('web pages at a change of scene (section 3.4)', () => {
  let w: ReturnType<typeof world>;
  const id = (manifest: ManifestV9, index: number): string => idOf(manifest.assets[index]);
  const page = (durationMs = 60_000) => makeWebItem({ durationMs });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_NINE);
    w = world();
  });
  afterEach(() => {
    w.abort.abort();
    vi.useRealTimers();
  });

  /**
   * All morning a layout whose band plays two web pages of 35 seconds, so at 09:00 one is on
   * screen (since 08:59:30) and the next is loaded ahead (since 08:59:55); from 09:00 a playlist
   * on the whole screen that starts with a web page.
   */
  const pagesInBand = (): ManifestV9 =>
    makeManifestV9(
      [one(), one(), { items: [page(35_000), page(35_000)] }, { items: [page()] }],
      [band(1, 2)],
      [onPlaylist(3, '09:00', '10:00'), onLayout(0, '07:00', '12:00')],
    );

  it('removes the old other zones before a web page of the next scene is prepared: two alive at most', async () => {
    const m = pagesInBand();
    w.slow.set(0, 300);
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(27_000);
    expect(w.log).toContain(`ahead 1 ${id(m, 3)}`);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.of(0).at(-1)).toBe(id(m, 4));
    expect(w.log.indexOf('remove 1')).toBeLessThan(w.log.indexOf(`prepare 0 ${id(m, 4)}`));
    expect(w.mostPages()).toBe(2);
  });

  it("starts the old scene's zones again when that web page cannot be shown and the scene goes on", async () => {
    const m = pagesInBand();
    w.failing.add(id(m, 4));
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(32_000);
    // The playlist of 09:00 failed as a whole: the layout under it is on again, band and all.
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.of(0)).toEqual([id(m, 1), id(m, 1)]);
    expect(w.of(1)).toEqual([id(m, 2), id(m, 2)]);
    expect(w.mostPages()).toBe(2);
  });

  it('leaves the old zones alone when they hold no web page, or the new item is none', async () => {
    const m = makeManifestV9(
      [one(), one(), one(), { items: [page()] }],
      [band(1, 2)],
      [onPlaylist(3, '09:00', '10:00'), onLayout(0, '07:00', '12:00')],
    );
    w.slow.set(0, 300);
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(32_000);
    expect(w.of(0).at(-1)).toBe(id(m, 3));
    expect(w.log.indexOf(`show 0 ${id(m, 3)}`)).toBeLessThan(w.log.indexOf('remove 1'));
  });

  it('loads nothing ahead across a change of scene', () => {
    // The default playlist ends with nothing after it but the 09:00 scene's web page.
    const m = makeManifestV9(
      [{ items: [page()] }, { items: [page()] }, one()],
      [band(1, 2)],
      [onLayout(0, '09:00', '10:00')],
    );
    const step = nextStep(null, m, { now: BEFORE_NINE, random: () => 0 });
    if (step === null || step === 'not_now') throw new Error('a step');
    expect(step.scene).toEqual({ id: 0, layout: null, run: 0 });
    const none: ReadonlySet<number> = new Set();
    // Asked without a scene, the next item is the layout's web page; with one, there is none.
    expect(peekNext(step, BEFORE_NINE + 60_000, none)).toBe(m.assets[1]);
    expect(peekNext(step, BEFORE_NINE + 60_000, none, step.scene.id)).toBeNull();
    // Inside the scene the playlist's own next item is still loaded ahead.
    expect(peekNext(step, BEFORE_NINE + 10_000, none, step.scene.id)).toBe(m.assets[0]);
  });
});

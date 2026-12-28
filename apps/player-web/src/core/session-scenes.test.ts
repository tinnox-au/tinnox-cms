// The change of scene on the player (CMS-203, docs/portal-v2/schedule-layouts.md sections 1, 3.1,
// 3.3 and 3.4): a schedule of manifest version 9 goes from a playlist to a layout and back while
// the publication stays the same. Real loops, the real rule and the real sleep under fake timers;
// only the presenters are fakes.
import {
  isMediaItem,
  isWebItem,
  type Manifest,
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
  makeManifestV5,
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
  let active: Manifest | null = null;
  /** The zones the sound was told are on the stage, when they changed (CMS-242). */
  const stage: string[] = [];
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
        // A video plays for its manifest duration and ends.
        return { finished: item.kind === 'video' ? sleep(item.durationMs) : null };
      },
      prepare: (item, view) => {
        page.ahead = idOf(item);
        log.push(`ahead ${zone} ${page.ahead} ${inLayout(view) ? 'in a layout' : 'whole screen'}`);
        count();
      },
      dropAhead: () => {
        page.ahead = null;
        log.push(`drop ahead ${zone}`);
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
    sound: {
      adopt: (views) => {
        const now = views.map(({ assets }) => assets.map(idOf).join('+')).join(' | ');
        if (stage.at(-1) !== now) stage.push(now);
      },
    },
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
    stage,
    failing,
    slow,
    events,
    plays,
    abort,
    activate(manifest: Manifest | null) {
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
  const id = (manifest: Manifest, index: number): string => idOf(manifest.assets[index]);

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
    w.session.wake(second.publicationId);
    await vi.advanceTimersByTimeAsync(100);
    expect(w.removed()).toEqual([]);
    await vi.advanceTimersByTimeAsync(400);
    expect(w.of(0)).toEqual([id(first, 1), id(second, 1)]);
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.of(1).at(-1)).toBe(id(second, 2));
  });

  it('tells the sound which zones are on the stage: those of the scene, once the main zone has shown it', async () => {
    const make = () =>
      makeManifestV9([one(), one(), one()], [band(1, 2)], [onLayout(0, '09:00', '10:00')]);
    const m = make();
    await start(m);
    const whole = [0, 1, 2].map((index) => id(m, index)).join('+');
    expect(w.stage).toEqual([whole]);
    w.slow.set(0, 5_000);
    // The minute has come, and the layout's first item is still being prepared.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(w.stage).toEqual([whole]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.stage).toEqual([whole, `${id(m, 1)} | ${id(m, 2)}`]);

    // A new publication: the old scene is on the stage, and heard, until the new one is shown.
    const next = make();
    w.activate(next);
    w.session.wake(next.publicationId);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(w.stage).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(w.stage.at(-1)).toBe(`${id(next, 1)} | ${id(next, 2)}`);

    // The event is over, and the default playlist has the whole screen again.
    await vi.advanceTimersByTimeAsync(3_700_000);
    expect(w.stage.at(-1)).toBe([0, 1, 2].map((index) => id(next, index)).join('+'));

    w.activate(null);
    w.session.wake();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.stage.at(-1)).toBe('');
  });

  it('does not cut an item of a new publication that the main zone read before the wake for it came', async () => {
    const make = (main: TestRun) =>
      makeManifestV9([one(), main, one()], [band(1, 2)], [onLayout(0, '08:00', '10:00')]);
    const first = make({ items: [makeAppItem(5_000)] });
    await start(first);
    const second = make(one());
    w.activate(second);
    // The main zone's short item ends, and it reads the new publication by itself.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.of(0)).toEqual([id(first, 1), id(second, 1)]);
    expect(w.removed()).toEqual(['remove 1']);
    const shown = w.log.length;
    w.session.wake(second.publicationId);
    await vi.advanceTimersByTimeAsync(2_000);
    // Nothing is shown again: neither the main zone's item nor the new scene's band.
    expect(w.log.length).toBe(shown);
    expect(w.of(1).at(-1)).toBe(id(second, 2));
  });

  it("does not cut the old scene's zones for another old item when a new publication is on its way", async () => {
    const make = () =>
      makeManifestV9(
        [one(), one(), { items: [still(), still()] }],
        [band(1, 2)],
        [onLayout(0, '08:00', '10:00')],
      );
    const first = make();
    await start(first);
    w.slow.set(0, 200);
    w.activate(make());
    // A wake for every item (a repair's, or the end of an emergency message) that is still
    // pending when the main zone reads the new publication: a push's own wake names it.
    w.session.wake();
    await vi.advanceTimersByTimeAsync(100);
    // The main zone is preparing; the band still shows the item it showed.
    expect(w.of(1)).toEqual([id(first, 2)]);
  });

  it('gives way to a publication with zones of its own, and to none', async () => {
    const scheduled = makeManifestV9(
      [one(), one(), one()],
      [band(1, 2)],
      [onLayout(0, '08:00', '10:00')],
    );
    await start(scheduled);
    const assigned = makeManifestV5([
      { rect: LEFT, items: [still()] },
      { rect: RIGHT, items: [still()] },
    ]);
    w.activate(assigned);
    w.session.wake(assigned.publicationId);
    await vi.advanceTimersByTimeAsync(1_000);
    // The scene's zone went before the publication's own zone 1 was made.
    expect(w.removed()).toEqual(['remove 1']);
    expect(w.log.indexOf('remove 1')).toBeLessThan(w.log.indexOf(`prepare 1 ${id(assigned, 1)}`));
    expect([w.of(0).at(-1), w.of(1).at(-1)]).toEqual([id(assigned, 0), id(assigned, 1)]);
    expect(w.last(1)).toMatchObject({ rect: RIGHT, offset: 1 });

    // And back to the schedule: the publication's zone goes, the scene's starts at the reveal.
    w.activate(scheduled);
    w.session.wake(scheduled.publicationId);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.removed()).toEqual(['remove 1', 'remove 1']);
    expect(w.of(1).at(-1)).toBe(id(scheduled, 2));

    w.activate(null);
    w.session.wake();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.removed()).toEqual(['remove 1', 'remove 1', 'remove 1']);
  });

  it('lets a video in the main zone finish before the screen changes', async () => {
    const film = (await makeAsset(3, { kind: 'video', durationMs: 60_000 })).asset;
    const m = makeManifestV9(
      [{ items: [film] }, one(), one()],
      [band(1, 2)],
      [onLayout(0, '09:00', '10:00')],
    );
    await start(m);
    // 09:00:10: the event began, the video plays on, and nothing of the layout is there.
    await vi.advanceTimersByTimeAsync(40_000);
    expect(w.of(0)).toEqual([id(m, 0)]);
    expect(w.of(1)).toEqual([]);
    // 09:00:31: the video ended at 09:00:30.
    await vi.advanceTimersByTimeAsync(21_000);
    expect(w.of(0)).toEqual([id(m, 0), id(m, 1)]);
    expect(w.of(1)).toEqual([id(m, 2)]);
    expect(
      w.events.filter(({ zone, event }) => zone === 0 && event.type === 'item_ended'),
    ).toMatchObject([{ event: { end: 'completed' } }]);
  });

  it('removes the zones of an event that ended when the default fails as a whole', async () => {
    const m = makeManifestV9([one(), one(), one()], [band(1, 2)], [onLayout(0, '08:00', '09:00')]);
    w.failing.add(id(m, 0));
    await start(m);
    expect(w.of(1)).toEqual([id(m, 2)]);
    await pastNine();
    expect(w.events.some(({ event }) => event.type === 'all_failed')).toBe(true);
    expect(w.removed()).toEqual(['remove 1']);
  });

  it('starts the other zones of a default layout whose main playlist is broken, as an assigned layout does', async () => {
    const m = makeManifestV9(
      [one(), one(), one()],
      [band(0, 1)],
      [onPlaylist(2, '12:00', '13:00')],
      {
        defaultLayout: 0,
      },
    );
    w.failing.add(id(m, 0));
    await start(m);
    expect(w.events.some(({ event }) => event.type === 'all_failed')).toBe(true);
    expect(w.of(1)).toEqual([id(m, 1)]);
  });

  it('passes a failed layout over by its scene, though its main zone is the default playlist', async () => {
    // From 09:00 a layout whose main zone plays the default playlist; its one item is broken.
    const m = makeManifestV9([one(), one()], [band(0, 1)], [onLayout(0, '09:00', '10:00')]);
    await start(m);
    w.failing.add(id(m, 0));
    await pastNine();
    // The layout failed as a whole and was passed over without a word; then the default, the
    // same playlist on the whole screen, failed too, and only that clears the screen.
    const main = w.events.filter(({ zone }) => zone === 0).map(({ event }) => event.type);
    const afterNine = main.slice(main.indexOf('item_ended') + 1);
    expect(afterNine.slice(0, 3)).toEqual(['item_failed', 'item_failed', 'all_failed']);
    expect(w.of(1)).toEqual([]);
  });

  it('counts the failures of a scene from its start, though the playlist was already failing', async () => {
    // The default playlist is also the main zone of the 09:00 layout. Both its items are broken,
    // and the first fails a moment before 09:00.
    const m = makeManifestV9(
      [{ items: [still(), still()] }, one()],
      [band(0, 1)],
      [onLayout(0, '09:00', '10:00')],
    );
    w.failing.add(id(m, 0)).add(id(m, 1));
    vi.setSystemTime(BEFORE_NINE + 29_700);
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(5_000);
    const main = w.events
      .filter(({ zone, event }) => zone === 0 && event.type !== 'version_adopted')
      .map(({ event }) => event.type);
    // One before 09:00; then the layout's two, and it is passed over; then the default's two.
    expect(main.slice(0, main.indexOf('all_failed') + 1)).toEqual([
      'item_failed',
      'item_failed',
      'item_failed',
      'item_failed',
      'item_failed',
      'all_failed',
    ]);
  });

  it('keeps the files of the old scene until the main zone has shown the new publication', async () => {
    const picture = (await makeAsset(7)).asset;
    const first = makeManifestV9(
      [one(), one(), { items: [picture] }],
      [band(1, 2)],
      [onLayout(0, '08:00', '10:00')],
    );
    await start(first);
    w.slow.set(0, 200);
    const second = makeManifestV9(
      [one(), one(), one()],
      [band(1, 2)],
      [onLayout(0, '08:00', '10:00')],
    );
    w.activate(second);
    w.session.wake(second.publicationId);
    await vi.advanceTimersByTimeAsync(100);
    expect(w.session.inUse().has(picture.sha256)).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(w.session.inUse().has(picture.sha256)).toBe(false);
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
  const id = (manifest: Manifest, index: number): string => idOf(manifest.assets[index]);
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

  it('holds the old web zone while a web page of the next scene is prepared: its page stays on, and two are alive at most', async () => {
    const m = pagesInBand();
    w.slow.set(0, 300);
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(27_000);
    expect(w.log).toContain(`ahead 1 ${id(m, 3)} in a layout`);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.of(0).at(-1)).toBe(id(m, 4));
    // The band dropped what it had loaded ahead, and kept its box until the main zone's reveal.
    const prepared = w.log.indexOf(`prepare 0 ${id(m, 4)}`);
    expect(w.log.indexOf('drop ahead 1')).toBeLessThan(prepared);
    expect(w.log.indexOf(`show 0 ${id(m, 4)}`)).toBeLessThan(w.log.indexOf('remove 1'));
    // Held, it started nothing new: its second page never got its turn.
    expect(w.of(1)).toEqual([id(m, 2)]);
    expect(w.mostPages()).toBe(2);
  });

  it('keeps the band on the screen through a whole round of web pages that hang, and at every retry', async () => {
    // From 09:00 a playlist of three web pages lies over the layout, whose main zone plays a
    // short item. None of the pages loads: each takes the full fifteen seconds to fail.
    const m = makeManifestV9(
      [
        one(),
        { items: [makeAppItem(20_000)] },
        { items: [page(35_000), page(35_000)] },
        { items: [page(), page(), page()] },
      ],
      [band(1, 2)],
      [onPlaylist(3, '09:00', '10:00'), onLayout(0, '07:00', '12:00')],
    );
    for (const index of [4, 5, 6]) w.failing.add(id(m, index));
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    w.slow.set(0, 15_000);
    // To 09:01:30: the three pages have failed and the layout's own item is back.
    await vi.advanceTimersByTimeAsync(119_000);
    const failed = w.events.filter(({ zone, event }) => zone === 0 && event.type === 'item_failed');
    expect(failed).toHaveLength(3);
    expect(new Set(w.of(0))).toEqual(new Set([id(m, 1)]));
    // The band was never taken off: it was held for each page and played on after each failure.
    expect(w.removed()).toEqual([]);
    expect(w.log.filter((line) => line === 'drop ahead 1')).toHaveLength(3);
    const bandShows = () => w.of(1).filter((shown) => shown === id(m, 2)).length;
    expect(bandShows()).toBeGreaterThanOrEqual(4);
    expect(w.mostPages()).toBe(2);
    const before = bandShows();

    // Five minutes later the event is tried again; the band is held again for each page, never
    // removed, and plays on after each failure.
    await vi.advanceTimersByTimeAsync(400_000);
    expect(
      w.events.filter(({ zone, event }) => zone === 0 && event.type === 'item_failed'),
    ).toHaveLength(6);
    expect(w.removed()).toEqual([]);
    expect(w.log.filter((line) => line === 'drop ahead 1')).toHaveLength(6);
    expect(bandShows()).toBeGreaterThanOrEqual(before + 3);
    expect(w.mostPages()).toBe(2);
  });

  it.each([
    ['they hold no web page', () => [one(), one(), one(), { items: [page()] }]],
    ['the new item is no web page', () => [one(), one(), { items: [page(), page()] }, one()]],
  ])('leaves the old zones alone until the reveal when %s', async (_when, runs) => {
    const m = makeManifestV9(
      runs(),
      [band(1, 2)],
      [onPlaylist(3, '09:00', '10:00'), onLayout(0, '07:00', '12:00')],
    );
    w.slow.set(0, 300);
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(32_000);
    const first = idOf(m.assets.at(-1));
    expect(w.of(0).at(-1)).toBe(first);
    expect(w.log.indexOf(`show 0 ${first}`)).toBeLessThan(w.log.indexOf('remove 1'));
    // And not held either: the band's loop went on to the reveal.
    expect(w.log).not.toContain('drop ahead 1');
  });

  it("loads a page of the main zone ahead with the scene's view, so it gets a frame and the zone's box", async () => {
    const m = makeManifestV9(
      [one(), { items: [page(35_000), page(35_000)] }, one()],
      [band(1, 2)],
      [onLayout(0, '07:00', '12:00')],
    );
    w.activate(m);
    w.session.start();
    await vi.advanceTimersByTimeAsync(27_000);
    expect(w.log).toContain(`ahead 0 ${id(m, 2)} in a layout`);
  });

  it('loads nothing ahead across a change of scene that has a layout on either side', () => {
    // The default playlist ends with nothing after it but the 09:00 layout's web page.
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
    expect(peekNext(step, BEFORE_NINE + 60_000, none, step.scene)).toBeNull();
    // Inside the scene the playlist's own next item is still loaded ahead.
    expect(peekNext(step, BEFORE_NINE + 10_000, none, step.scene)).toBe(m.assets[0]);
    // And the other way, out of the layout.
    const inside = nextStep(null, m, { now: BEFORE_NINE + HOUR, random: () => 0 });
    if (inside === null || inside === 'not_now') throw new Error('a step');
    expect(inside.scene.layout).toBe(0);
    expect(peekNext(inside, BEFORE_NINE + 2 * HOUR, none, inside.scene)).toBeNull();
    expect(peekNext(inside, BEFORE_NINE + 2 * HOUR, none)).toBe(m.assets[0]);
  });

  it('still loads ahead from one playlist on the whole screen to another, as before scenes', () => {
    const m = makeManifestV9(
      [{ items: [page()] }, { items: [page()] }, one(), one()],
      [band(2, 3)],
      [onPlaylist(1, '09:00', '10:00'), onLayout(0, '20:00', '21:00')],
    );
    const step = nextStep(null, m, { now: BEFORE_NINE, random: () => 0 });
    if (step === null || step === 'not_now') throw new Error('a step');
    const none: ReadonlySet<number> = new Set();
    expect(peekNext(step, BEFORE_NINE + 60_000, none, step.scene)).toBe(m.assets[1]);
  });
});

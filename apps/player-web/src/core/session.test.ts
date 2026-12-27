import {
  isMediaItem,
  type Manifest,
  type ManifestAppItemV3,
  type ManifestItem,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerFault } from './errors.ts';
import {
  makeAppItem,
  makeAsset,
  makeManifestV5,
  makeManifestV6,
  makeWebItem,
} from './fakes.test-support.ts';
import type { PlaybackEvent, ShownItem } from './playback.ts';
import { PlayRecorder, type ZonePlayEvent } from './play-recorder.ts';
import type { PlayRecord } from '@tinnox/contracts';
import { PlaybackSession } from './session.ts';
import { sleep } from './timing.ts';
import type { ZonePresenter } from './zones.ts';

// LYX-02 (docs/reviews/2026-11-18-layouts-round-4): activating a publication wakes every zone
// loop, also for a repair of the same publication. Real loops and the real sleep under fake
// timers; only the presenters are fakes.

const HOUR = 3_600_000;
const MAIN = { x: 0, y: 0, width: 1920, height: 918 };
const BAND = { x: 0, y: 918, width: 1920, height: 162 };
const THREE = [
  { x: 0, y: 0, width: 1920, height: 756 },
  { x: 0, y: 756, width: 1920, height: 162 },
  BAND,
];

/** A still that holds for an hour: only a wake moves a zone on before then. */
const still = (): ManifestAppItemV3 => makeAppItem(HOUR);

function publication(rects: readonly (typeof MAIN)[], id?: string): Manifest {
  return makeManifestV5(
    rects.map((rect) => ({ rect, items: [still()] })),
    id === undefined ? {} : { publicationId: id },
  );
}

const itemId = (item: ManifestItem): string => (isMediaItem(item) ? item.assetId : item.appId);

/** A fake presenter per zone, writing what each zone showed; items in `failing` cannot be shown. */
function world() {
  const shown = new Map<number, string[]>();
  const failing = new Set<string>();
  /** Items whose show reveals a stand-in (a web page's fallback image), not the item. */
  const standIn = new Set<string>();
  /** Zones whose next show takes `revealMs` before the item is on screen (a prepare and a fade). */
  const slow = new Map<number, number>();
  const removed: number[] = [];
  const events: { zone: number; event: PlaybackEvent }[] = [];
  const plays: { zone: number; event: ZonePlayEvent }[] = [];
  const abort = new AbortController();
  let active: Manifest | null = null;
  /** Reads of the active version still to fail (an IndexedDB error). */
  let failReads = 0;

  const presenterOf = (zone: number): ZonePresenter => ({
    show: async (item, _manifest, signal): Promise<ShownItem> => {
      // Whether the item can be shown is settled when its prepare starts (the cache read).
      const fails = failing.has(itemId(item));
      const revealMs = slow.get(zone);
      if (revealMs !== undefined) await sleep(revealMs, signal);
      if (fails) throw new PlayerFault('storage_error', 'injected: evicted');
      shown.set(zone, [...(shown.get(zone) ?? []), itemId(item)]);
      if (standIn.has(itemId(item))) return { finished: null, substitute: true };
      // A video plays for its manifest duration and ends.
      return { finished: item.kind === 'video' ? sleep(item.durationMs) : null };
    },
    clear: () => undefined,
    inUse: () => new Set(),
    remove: () => {
      removed.push(zone);
    },
  });

  const session = new PlaybackSession({
    loadActive: async () => {
      if (failReads > 0) {
        failReads -= 1;
        throw new PlayerFault('storage_error', 'injected: read failed');
      }
      return active;
    },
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
    plays,
    shown,
    failing,
    standIn,
    slow,
    removed,
    events,
    abort,
    activate(manifest: Manifest | null) {
      active = manifest;
    },
    failNextRead() {
      failReads += 1;
    },
    /** What zone `zone` has shown, by item id. */
    of: (zone: number): string[] => shown.get(zone) ?? [],
  };
}

describe('PlaybackSession.wake (LYX-02)', () => {
  let w: ReturnType<typeof world>;

  beforeEach(() => {
    vi.useFakeTimers();
    w = world();
  });
  afterEach(() => {
    w.abort.abort();
    vi.useRealTimers();
  });

  it('LYX-02: activating a new publication moves the main zone and every band on at once', async () => {
    const first = publication([MAIN, BAND]);
    w.activate(first);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.of(0)).toEqual([itemId(first.assets[0]!)]);
    expect(w.of(1)).toEqual([itemId(first.assets[1]!)]);

    const second = publication([MAIN, BAND]);
    w.activate(second);
    w.session.wake(second.publicationId);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.of(0)).toEqual([itemId(first.assets[0]!), itemId(second.assets[0]!)]);
    expect(w.of(1)).toEqual([itemId(first.assets[1]!), itemId(second.assets[1]!)]);
  });

  it('LYX-02: a repair of the same publication wakes a band waiting out a round that failed whole', async () => {
    const manifest = publication([MAIN, BAND]);
    const band = itemId(manifest.assets[1]!);
    // The browser evicted the band's media: its one item fails, and it waits allFailedRetryMs.
    w.failing.add(band);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.of(1)).toEqual([]);
    expect(w.events).toContainEqual({
      zone: 1,
      event: { type: 'all_failed', publicationId: manifest.publicationId },
    });

    // Sync repaired the cache and activated the same publication (a fresh copy from storage).
    w.failing.delete(band);
    w.activate(structuredClone(manifest));
    w.session.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.of(1)).toEqual([band]);
  });

  it('LYX-02: a repair while the main zone plays a video wakes the band at once, and the video plays on', async () => {
    const { asset: video } = await makeAsset(1, { kind: 'video', durationMs: 60_000 });
    const manifest = makeManifestV5([
      { rect: MAIN, items: [video] },
      { rect: BAND, items: [still()] },
    ]);
    const band = itemId(manifest.assets[1]!);
    w.failing.add(band);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.of(1)).toEqual([]);

    // The main zone reads nothing until its video ends, a minute in; the band need not wait.
    w.failing.delete(band);
    w.activate(structuredClone(manifest));
    w.session.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.of(1)).toEqual([band]);
    expect(w.of(0)).toEqual([video.assetId]);
    await vi.advanceTimersByTimeAsync(58_999);
    expect(w.of(0)).toEqual([video.assetId]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.of(0)).toEqual([video.assetId, video.assetId]);
  });

  it('LYX-02: a new publication while the main zone plays a video reaches the band when the video ends, and the band does not show its old item again', async () => {
    const { asset: video } = await makeAsset(1, { kind: 'video', durationMs: 60_000 });
    const first = makeManifestV5([
      { rect: MAIN, items: [video] },
      { rect: BAND, items: [still()] },
    ]);
    w.activate(first);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const old = itemId(first.assets[1]!);
    expect(w.of(1)).toEqual([old]);

    // The band could only read the outgoing publication now: it holds its item instead.
    const second = publication([MAIN, BAND]);
    w.activate(second);
    w.session.wake(second.publicationId);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.of(1)).toEqual([old]);
    expect(w.of(0)).toEqual([video.assetId]);

    // The video ends a minute in; the main zone adopts the new publication and so does the band.
    await vi.advanceTimersByTimeAsync(58_000);
    expect(w.of(0)).toEqual([video.assetId, itemId(second.assets[0]!)]);
    expect(w.of(1)).toEqual([old, itemId(second.assets[1]!)]);
  });

  it('LYX-02: a zone added by the next publication is woken too, and a removed one is not', async () => {
    w.activate(publication([MAIN, BAND]));
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);

    // Three zones: zone 2 is new, and its one item cannot be shown yet.
    const three = publication(THREE);
    const added = itemId(three.assets[2]!);
    w.failing.add(added);
    w.activate(three);
    w.session.wake(three.publicationId);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.of(2)).toEqual([]);

    // Repaired: the wake reaches zone 2, which the session did not have when it started.
    w.failing.delete(added);
    w.activate(structuredClone(three));
    w.session.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.of(2)).toEqual([added]);

    // Back to two zones: zone 2 goes, and a wake after that shows nothing more in it.
    const two = publication([MAIN, BAND]);
    w.activate(two);
    w.session.wake(two.publicationId);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.removed).toEqual([2]);
    w.session.wake();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(w.of(2)).toEqual([added]);
    expect(w.of(1).at(-1)).toBe(itemId(two.assets[1]!));
  });

  it('LYX-02: a wake while a band is revealing its next item is kept: the reveal finishes, then the band moves on', async () => {
    const manifest = publication([MAIN, BAND]);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const band = itemId(manifest.assets[1]!);
    expect(w.of(1)).toEqual([band]);

    // From now on the band takes 500 ms to reveal an item (a prepare and a fade). A repair
    // activation ends its hold, and it starts revealing its item again.
    w.slow.set(1, 500);
    w.activate(structuredClone(manifest));
    w.session.wake();
    await vi.advanceTimersByTimeAsync(200);
    expect(w.of(1)).toEqual([band]);

    // Mid-reveal, the next publication is activated. The reveal is not cut: the item appears at
    // 500 ms, as it would have.
    const next = publication([MAIN, BAND]);
    w.activate(next);
    w.session.wake(next.publicationId);
    await vi.advanceTimersByTimeAsync(300);
    expect(w.of(1)).toEqual([band, band]);
    // And the wake was not lost: the band reads the new publication at once, not in an hour.
    await vi.advanceTimersByTimeAsync(500);
    expect(w.of(1)).toEqual([band, band, itemId(next.assets[1]!)]);
  });
  it("LYX-02: a wake whose read fails is kept for the zones: they get it at the main loop's next read, not after the retry wait", async () => {
    const manifest = makeManifestV5([
      { rect: MAIN, items: [makeAppItem(10_000)] },
      { rect: BAND, items: [still()] },
    ]);
    const band = itemId(manifest.assets[1]!);
    w.failing.add(band);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.of(1)).toEqual([]);

    // Repaired, but the read the wake starts fails: the main zone plays on with what it had.
    w.failing.delete(band);
    w.activate(structuredClone(manifest));
    w.failNextRead();
    w.session.wake();
    await vi.advanceTimersByTimeAsync(0);
    const failedReads = w.events.filter(
      ({ zone, event }) =>
        zone === 0 && event.type === 'item_failed' && event.error.code === 'storage_error',
    );
    expect(failedReads).toHaveLength(1);
    expect(w.of(1)).toEqual([]);

    // The main item's ten seconds end, its read succeeds, and the band tries again then: at
    // 11 s, not at the 30 s of allFailedRetryMs.
    await vi.advanceTimersByTimeAsync(10_500);
    expect(w.of(1)).toEqual([band]);
  });

  it("LYX-02: a wake while a band's item is failing ends the retry wait that follows: the band reads again at once", async () => {
    const manifest = publication([MAIN, BAND]);
    const band = itemId(manifest.assets[1]!);
    // The band takes 500 ms to try an item, and its one item cannot be shown.
    w.slow.set(1, 500);
    w.failing.add(band);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(200);

    // Mid-try, sync repairs the cache. The try in flight still fails at 500 ms; the wake it got
    // ends the all-failed wait at once, and the next try shows the item.
    w.failing.delete(band);
    w.activate(structuredClone(manifest));
    w.session.wake();
    await vi.advanceTimersByTimeAsync(300);
    expect(w.events).toContainEqual({
      zone: 1,
      event: { type: 'all_failed', publicationId: manifest.publicationId },
    });
    expect(w.of(1)).toEqual([]);
    await vi.advanceTimersByTimeAsync(600);
    expect(w.of(1)).toEqual([band]);
  });

  // A player with nothing to show looks every 5 s (idleRecheckMs). A look that falls between
  // storing a new publication and the wake for it reads the publication first (staging cleans up
  // files in between), and the wake then finds the first items on their way or on screen.
  it.each([
    ['while they are being revealed', 100],
    ['just after they were revealed', 518],
  ])(
    'a wake for a new publication the idle look has already read does not cut its first items: %s',
    async (_when, wakeAfter) => {
      const page1 = (await makeAsset(1, { durationMs: 4_000 })).asset;
      const page2 = (await makeAsset(2, { durationMs: 2_000 })).asset;
      const [bandFirst, bandSecond] = [makeAppItem(4_000), makeAppItem(2_000)];
      const manifest = makeManifestV5([
        { rect: MAIN, items: [page1, page2] },
        { rect: BAND, items: [bandFirst, bandSecond] },
      ]);
      w.slow.set(0, 500);
      w.slow.set(1, 500);
      w.session.start();
      await vi.advanceTimersByTimeAsync(4_900);
      w.activate(manifest);
      // The look at 5 s, then the wake. The first items are on screen from 5.5 s.
      await vi.advanceTimersByTimeAsync(100 + wakeAfter);
      w.session.wake(manifest.publicationId);
      await vi.advanceTimersByTimeAsync(4_499 - wakeAfter);
      expect(w.of(0)).toEqual([page1.assetId]);
      expect(w.of(1)).toEqual([bandFirst.appId]);
      expect(w.plays.filter(({ event }) => event.type === 'ended')).toEqual([]);

      // Their 4 s are over at 9.5 s; the next items take 500 ms to reveal.
      await vi.advanceTimersByTimeAsync(501);
      expect(w.of(0)).toEqual([page1.assetId, page2.assetId]);
      expect(w.of(1)).toEqual([bandFirst.appId, bandSecond.appId]);
    },
  );

  it("a wake for a new publication the idle look has already read does not cut a band's first item while the main zone plays a video", async () => {
    const { asset: video } = await makeAsset(1, { kind: 'video', durationMs: 10_000 });
    const [bandFirst, bandSecond] = [makeAppItem(4_000), makeAppItem(2_000)];
    const manifest = makeManifestV5([
      { rect: MAIN, items: [video] },
      { rect: BAND, items: [bandFirst, bandSecond] },
    ]);
    w.session.start();
    await vi.advanceTimersByTimeAsync(4_990);
    w.activate(manifest);
    await vi.advanceTimersByTimeAsync(28);
    w.session.wake(manifest.publicationId);
    await vi.advanceTimersByTimeAsync(3_981);
    expect(w.of(1)).toEqual([bandFirst.appId]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.of(1)).toEqual([bandFirst.appId, bandSecond.appId]);
    expect(w.of(0)).toEqual([video.assetId]);
  });

  it('a wake for every item (a repair, the end of an emergency message) is not lost to one for the new publication', async () => {
    const [first, second] = [makeAppItem(HOUR), makeAppItem(HOUR)];
    const manifest = makeManifestV5([
      { rect: MAIN, items: [first, second] },
      { rect: BAND, items: [still()] },
    ]);
    w.slow.set(0, 500);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(100);
    w.session.wake();
    w.session.wake(manifest.publicationId);
    await vi.advanceTimersByTimeAsync(900);
    expect(w.of(0)).toEqual([first.appId, second.appId]);
  });
});

describe('PlaybackSession: what play records are told (CMS-16)', () => {
  let w: ReturnType<typeof world>;

  beforeEach(() => {
    vi.useFakeTimers();
    w = world();
  });
  afterEach(() => {
    w.abort.abort();
    vi.useRealTimers();
  });

  it('gives each zone’s item its index in the publication, not in the zone’s view', async () => {
    const manifest = makeManifestV5([
      { rect: MAIN, items: [still(), still()] },
      { rect: BAND, items: [still()] },
    ]);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const id = manifest.publicationId;
    expect([...w.plays].sort((a, b) => a.zone - b.zone)).toEqual([
      {
        zone: 0,
        event: { type: 'shown', publicationId: id, itemIndex: 0, itemDurationMs: HOUR },
      },
      {
        zone: 1,
        event: { type: 'shown', publicationId: id, itemIndex: 2, itemDurationMs: HOUR },
      },
    ]);
  });

  it('tells how an item’s time ended: completed at the end of its hold, cut by a wake', async () => {
    const manifest = makeManifestV5([{ rect: MAIN, items: [makeAppItem(10_000), still()] }]);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(10_000);
    const next = publication([MAIN]);
    w.activate(next);
    w.session.wake(next.publicationId);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.plays.map((p) => (p.event.type === 'ended' ? p.event.end : p.event.type))).toEqual([
      'shown',
      'completed',
      'shown',
      'cut',
      'shown',
    ]);
  });

  it('says a zone stopped when it is removed, and every zone when the session ends', async () => {
    w.activate(publication(THREE));
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const next = publication([MAIN, BAND]);
    w.activate(next);
    w.session.wake(next.publicationId);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.plays.filter((p) => p.event.type === 'stopped').map((p) => p.zone)).toEqual([2]);
    w.abort.abort();
    expect(
      w.plays
        .filter((p) => p.event.type === 'stopped')
        .map((p) => p.zone)
        .sort(),
    ).toEqual([0, 1, 2]);
  });

  it('[B23.5] a web page that was not shown has no record: its stand-in closes the record before it and opens none', async () => {
    const page = makeWebItem({ durationMs: 5_000 });
    const manifest = makeManifestV6([makeAppItem(5_000), page, makeAppItem(5_000)]);
    w.standIn.add(page.appId);
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(15_100);
    // The page's turn ran its time (the third item starts at 10 s), with a stand-in on screen.
    expect(w.of(0)).toHaveLength(4);
    expect(
      w.plays.map((p) => (p.event.type === 'shown' ? `shown ${p.event.itemIndex}` : p.event.type)),
    ).toEqual(['shown 0', 'ended', 'cleared', 'ended', 'shown 2', 'ended', 'shown 0']);
    // `cleared` closes the record of the item before the page and opens none (play-recorder.ts),
    // and the `ended` that follows finds no record open: the page's turn leaves no record.
    expect(w.plays.some((p) => p.event.type === 'shown' && p.event.itemIndex === 1)).toBe(false);
  });

  it('tells a clear when a zone has nothing left to show', async () => {
    const manifest = publication([MAIN, BAND]);
    w.failing.add(itemId(manifest.assets[1]!));
    w.activate(manifest);
    w.session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.plays).toContainEqual({ zone: 1, event: { type: 'cleared' } });
    expect(w.plays.some((p) => p.zone === 1 && p.event.type === 'shown')).toBe(false);
  });
});

describe('PlaybackSession with the real recorder (CMS-16)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the first record after a slate as none: the slate is down before the record opens', async () => {
    // The monotonic clock moves 2 ms while the app handles the reveal (takes the slate down).
    let mono = 0;
    const records: PlayRecord[] = [];
    const recorder = new PlayRecorder({
      monotonic: { now: () => mono },
      wallTime: () => ({ ms: Date.now(), clock: 'server' }),
      setTimer: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => {
          clearTimeout(timer);
        };
      },
      onRecord: (record) => records.push(record),
    });
    // The waiting slate is up when the session starts.
    recorder.setObscured('slate');
    const abort = new AbortController();
    const manifest = publication([MAIN]);
    const presenter: ZonePresenter = {
      show: async (): Promise<ShownItem> => ({ finished: null }),
      clear: () => undefined,
      inUse: () => new Set(),
      remove: () => undefined,
    };
    const session = new PlaybackSession({
      loadActive: async () => manifest,
      presenter,
      createPresenter: () => presenter,
      clock: { now: () => Date.now() },
      sleep,
      random: () => 0,
      signal: abort.signal,
      onEvent: (event) => {
        if (event.type !== 'item_started') return;
        mono += 2;
        // What app.ts does on item_started: the slate goes, and obscured is told.
        recorder.setObscured('none');
      },
      onZoneEvent: () => undefined,
      plays: recorder,
    });
    session.start();
    await vi.advanceTimersByTimeAsync(0);
    mono += 5_000;
    abort.abort();
    expect(records.map((r) => [r.obscured, r.durationMs])).toEqual([['none', 5_000]]);
  });
});

// Web pages on screens (core/web.ts): the mode of section 3's table, the emergency rule's gate,
// the window's turn, and the playback loop's part: loading ahead, the stand-in, and errors that
// never hold an address (docs/portal-v2/stage-c-web-pages.md).
import {
  manifestZones,
  type Manifest,
  type ManifestItem,
  type ManifestV6,
} from '@tinnox/contracts';
import * as routes from '@tinnox/player-state/web-routes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerFault } from './errors.ts';
import {
  makeAppItem,
  makeAsset,
  makeManifestV4,
  makeManifestV6 as manifestV6,
  makeWebItem as webItem,
  WEB_TEST_ADDRESS as ADDRESS,
} from './fakes.test-support.ts';
import {
  peekNext,
  PlaybackLoop,
  type PlaybackEvent,
  type PlaybackPosition,
  type Presenter,
  type ShownItem,
} from './playback.ts';
import { playableIndexes, scheduleOf } from './time-rules.ts';
import { sleep } from './timing.ts';
import { manifestHashes, uniqueAssets } from './types.ts';
import {
  awaitWindowReady,
  chooseWebMode,
  keepWindowShown,
  WEB_PRELOAD_MS,
  WEB_READY_LIMIT_MS,
  WEB_SHOW_RENEW_MS,
  WebGate,
  WebWindowTurns,
  type WebShowAnswer,
  type WebWindowControl,
  type WebWindowStatus,
} from './web.ts';
import { inLayout, ZoneSet } from './zones.ts';

const ADDRESS_PARTS = ['pages.example.com', 'board', 's3cret', 'site=1', 'https'];

describe('the constants the player and the supervisor share', () => {
  it('are the web routes’', () => {
    expect(WEB_PRELOAD_MS).toBe(routes.WEB_PRELOAD_MS);
    expect(WEB_READY_LIMIT_MS).toBe(routes.WEB_READY_LIMIT_MS);
    expect(WEB_SHOW_RENEW_MS).toBe(routes.WEB_SHOW_RENEW_MS);
    // The lease outlasts two missed renewals, and a preparation its preload and the ready limit.
    expect(routes.WEB_SHOW_LEASE_MS).toBeGreaterThan(2 * WEB_SHOW_RENEW_MS);
    expect(routes.WEB_PREPARE_LEASE_MS).toBeGreaterThanOrEqual(WEB_PRELOAD_MS + WEB_READY_LIMIT_MS);
  });
});

describe('[B23.7] the mode of a web item (section 3)', () => {
  const full = { inLayout: false, contentRect: null, rotation: 0 } as const;
  const rect = { x: 0, y: 0, width: 160, height: 96 };

  it('the window for a page that fills an unturned screen of a device with the feature; a frame elsewhere', () => {
    const both = { window: true, frame: true };
    expect(chooseWebMode(both, full)).toBe('window');
    expect(chooseWebMode(both, { ...full, inLayout: true })).toBe('frame');
    expect(chooseWebMode(both, { ...full, contentRect: rect })).toBe('frame');
    for (const rotation of [90, 180, 270] as const) {
      expect(chooseWebMode(both, { ...full, rotation })).toBe('frame');
    }
    // The Chrome-tab player: a frame, always.
    expect(chooseWebMode({ window: false, frame: true }, full)).toBe('frame');
  });

  it('on an image with neither feature, never a frame', () => {
    const neither = { window: false, frame: false };
    for (const place of [full, { ...full, inLayout: true }, { ...full, rotation: 90 as const }]) {
      expect(chooseWebMode(neither, place)).toBe('none');
    }
    // An image with the window alone shows no frame where the window cannot be used.
    const windowOnly = { window: true, frame: false };
    expect(chooseWebMode(windowOnly, full)).toBe('window');
    expect(chooseWebMode(windowOnly, { ...full, inLayout: true })).toBe('none');
    expect(chooseWebMode(windowOnly, { ...full, contentRect: rect })).toBe('none');
  });

  it('a zone’s view knows it is in a layout, the main zone too; one playlist on the whole screen does not', async () => {
    const image = (await makeAsset(1, { durationMs: 1000 })).asset;
    const flat = manifestV6([image, webItem()]);
    const zoned = manifestV6([image, webItem()], {
      zones: [
        {
          rect: { x: 0, y: 0, width: 1920, height: 880 },
          count: 1,
          transition: 'cut',
          shuffle: false,
        },
        {
          rect: { x: 0, y: 880, width: 1920, height: 200 },
          count: 1,
          transition: 'cut',
          shuffle: false,
        },
      ],
    });
    const zones = (manifest: Manifest) =>
      new ZoneSet({
        createPresenter: () => ({
          show: () => new Promise<ShownItem>(() => undefined),
          clear: () => undefined,
          inUse: () => new Set<string>(),
          remove: () => undefined,
        }),
        createLoop: () => ({ start: () => undefined, wake: () => undefined }),
        signal: new AbortController().signal,
      }).adopt(manifest);
    const main = zones(zoned);
    expect(main).not.toBeNull();
    expect(inLayout(main!)).toBe(true);
    expect(inLayout(zones(flat)!)).toBe(false);
    expect(manifestZones(zoned)).toHaveLength(2);
  });
});

describe('a version 6 manifest in the player', () => {
  it('downloads and keeps a web item’s fallback image as any other file', async () => {
    const image = (await makeAsset(1, { durationMs: 1000 })).asset;
    const poster = (await makeAsset(2, { durationMs: 1000 })).asset;
    const fallback = {
      assetId: poster.assetId,
      mediaType: 'image/png' as const,
      bytes: poster.bytes,
      sha256: poster.sha256,
      fit: 'contain' as const,
      width: 640,
      height: 360,
    };
    const manifest = manifestV6([
      image,
      webItem({ fallback }),
      webItem({ fallback }),
      webItem(),
      makeAppItem(),
    ]);
    expect(uniqueAssets(manifest).map((file) => file.sha256)).toEqual([
      image.sha256,
      poster.sha256,
    ]);
    expect(manifestHashes(manifest)).toEqual(new Set([image.sha256, poster.sha256]));
  });

  it('follows its schedule as version 4 does, and a web item’s availability window', async () => {
    const day = (await makeAsset(1, { durationMs: 1000 })).asset;
    const v4 = makeManifestV4(
      [{ items: [day] }, { items: [makeAppItem()] }],
      [
        {
          playlist: 1,
          days: [true, true, true, true, true, true, true],
          start: '00:00',
          end: '24:00',
        },
      ],
    );
    const { schemaVersion: _v, ...body } = v4;
    const v6: ManifestV6 = {
      ...body,
      schemaVersion: 6,
      assets: [v4.assets[0]!, webItem({ availableFrom: '2026-12-01T00:00' })],
    };
    expect(scheduleOf(v6)).toBe(v6.schedule);
    expect(scheduleOf(manifestV6([webItem()]))).toBeNull();
    // 16 November: the event's playlist has only a web item whose window has not opened, so the
    // default playlist plays; on 2 December the web item does.
    expect(playableIndexes(v6, Date.parse('2026-11-16T02:00:00Z'))).toEqual([0]);
    expect(playableIndexes(v6, Date.parse('2026-12-02T02:00:00Z'))).toEqual([1]);
  });
});

describe('[B23.6] the emergency rule’s gate (section 3.3)', () => {
  it('hides the window first, then removes every frame, and tells the loops once the message is gone', () => {
    const order: string[] = [];
    const gate = new WebGate({
      hideWindow: () => order.push('hide'),
      onRelease: () => order.push('release'),
    });
    gate.add(() => order.push('frame 1'));
    const leave = gate.add(() => order.push('frame 2'));
    gate.add(() => {
      order.push('frame 3');
      throw new Error('a layer that cannot be removed');
    });
    gate.add(() => order.push('frame 4'));
    leave();
    expect(gate.blocked).toBe(false);

    gate.block();
    expect(order).toEqual(['hide', 'frame 1', 'frame 3', 'frame 4']);
    expect(gate.blocked).toBe(true);
    expect(gate.liveCount).toBe(0);
    // Once: a second reply that names the same message removes nothing again.
    gate.block();
    expect(order).toHaveLength(4);

    gate.unblock();
    expect(order.at(-1)).toBe('release');
    expect(gate.blocked).toBe(false);
    gate.unblock();
    expect(order.filter((step) => step === 'release')).toHaveLength(1);
  });

  it('takes off at once what is made while a message is active', () => {
    let released = 0;
    const removed: string[] = [];
    const gate = new WebGate({ hideWindow: null, onRelease: () => (released += 1) });
    gate.block();
    // A turn that was already under way when the message came mounts its frame only now.
    const leave = gate.add(() => removed.push('late frame'));
    expect(removed).toEqual(['late frame']);
    expect(gate.liveCount).toBe(0);
    leave();
    gate.unblock();
    expect(released).toBe(1);
  });

  it('wakes nothing when no web item was held back, and does when one was', () => {
    let released = 0;
    const gate = new WebGate({ hideWindow: null, onRelease: () => (released += 1) });
    gate.block();
    gate.unblock();
    expect(released).toBe(0);
    gate.block();
    gate.noteWithheld();
    gate.unblock();
    expect(released).toBe(1);
  });
});

function fakeControl() {
  const calls: string[] = [];
  let status: WebWindowStatus | Error = { state: 'none', ticket: null };
  let show: WebShowAnswer | Error = 'showing';
  let next = 7;
  const control: WebWindowControl = {
    status: () => {
      calls.push('status');
      return status instanceof Error ? Promise.reject(status) : Promise.resolve(status);
    },
    prepare: (url, width) => {
      calls.push(`prepare ${width}`);
      void url;
      next += 1;
      return Promise.resolve(next);
    },
    show: (ticket) => {
      calls.push(`show ${ticket}`);
      return show instanceof Error ? Promise.reject(show) : Promise.resolve(show);
    },
    hide: () => {
      calls.push('hide');
      return Promise.resolve();
    },
  };
  return {
    control,
    calls,
    setStatus: (value: WebWindowStatus | Error) => {
      status = value;
    },
    setShow: (value: WebShowAnswer | Error) => {
      show = value;
    },
  };
}

describe('the window’s turn', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const timers = { sleep, now: () => Date.now() };

  it('waits for the prepared window until it is ready, failed, replaced or late', async () => {
    const f = fakeControl();
    const signal = new AbortController().signal;
    const wait = (ticket: number) =>
      awaitWindowReady(f.control, ticket, Date.now() + WEB_READY_LIMIT_MS, timers, signal);

    f.setStatus({ state: 'preparing', ticket: 8 });
    let ready = wait(8);
    await vi.advanceTimersByTimeAsync(2_000);
    f.setStatus({ state: 'ready', ticket: 8 });
    await vi.advanceTimersByTimeAsync(500);
    expect(await ready).toBe(true);

    for (const status of [
      { state: 'failed', ticket: 8 },
      { state: 'none', ticket: null },
      { state: 'ready', ticket: 9 },
    ] as const) {
      f.setStatus(status);
      expect(await wait(8), JSON.stringify(status)).toBe(false);
    }

    // Still preparing at the limit; and a supervisor that cannot be asked is asked again.
    f.setStatus({ state: 'preparing', ticket: 8 });
    ready = wait(8);
    await vi.advanceTimersByTimeAsync(WEB_READY_LIMIT_MS - 1_000);
    f.setStatus(new Error('the supervisor is restarting'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await ready).toBe(false);
  });

  it('renews the lease every two seconds until the turn ends or the window is lost', async () => {
    const f = fakeControl();
    let lost = 0;
    const stop = keepWindowShown(f.control, 8, () => (lost += 1));
    await vi.advanceTimersByTimeAsync(3 * WEB_SHOW_RENEW_MS);
    expect(f.calls).toEqual(['show 8', 'show 8', 'show 8']);
    // A call that fails is only tried again: the lease itself ends a window nobody renews.
    f.setShow(new Error('unreachable'));
    await vi.advanceTimersByTimeAsync(WEB_SHOW_RENEW_MS);
    expect(lost).toBe(0);
    f.setShow('stale');
    await vi.advanceTimersByTimeAsync(WEB_SHOW_RENEW_MS);
    expect(lost).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * WEB_SHOW_RENEW_MS);
    expect(f.calls).toHaveLength(5);
    stop();

    const again = fakeControl();
    const end = keepWindowShown(again.control, 9, () => undefined);
    end();
    await vi.advanceTimersByTimeAsync(5 * WEB_SHOW_RENEW_MS);
    expect(again.calls).toEqual([]);
  });

  it('a turn that ends hides its own window, never the window of a later preparation', async () => {
    const f = fakeControl();
    const turns = new WebWindowTurns(f.control);
    const first = await turns.prepare(ADDRESS, 1920);
    const second = await turns.prepare(ADDRESS, 1280);
    expect([first, second]).toEqual([8, 9]);
    turns.end(8);
    expect(f.calls).not.toContain('hide');
    turns.end(9);
    turns.end(9);
    expect(f.calls.filter((call) => call === 'hide')).toHaveLength(1);
    turns.hideAll();
    expect(f.calls.filter((call) => call === 'hide')).toHaveLength(2);
    // A supervisor that cannot be reached prepares nothing.
    const away = new WebWindowTurns({
      ...f.control,
      prepare: () => Promise.reject(new Error('unreachable')),
    });
    expect(await away.prepare(ADDRESS, 1920)).toBeNull();
  });
});

describe('the playback loop and a web item', () => {
  let abort: AbortController;
  let events: PlaybackEvent[];

  beforeEach(() => {
    vi.useFakeTimers();
    abort = new AbortController();
    events = [];
  });
  afterEach(() => {
    abort.abort();
    vi.useRealTimers();
  });

  /** A presenter that shows at once and notes when each web item was prepared. */
  function stage(show: (item: ManifestItem) => ShownItem = () => ({ finished: null })) {
    const prepared: { at: number; item: ManifestItem }[] = [];
    const shown: { at: number; item: ManifestItem }[] = [];
    const started = Date.now();
    const presenter: Presenter = {
      show: (item) => {
        shown.push({ at: Date.now() - started, item });
        try {
          return Promise.resolve(show(item));
        } catch (err) {
          return Promise.reject(err instanceof Error ? err : new Error('x'));
        }
      },
      clear: () => undefined,
      prepare: (item) => {
        prepared.push({ at: Date.now() - started, item });
      },
    };
    return { presenter, prepared, shown };
  }
  const run = (manifest: Manifest, presenter: Presenter): void => {
    new PlaybackLoop({
      loadActive: async () => manifest,
      presenter,
      clock: { now: () => Date.now() },
      sleep,
      random: Math.random,
      signal: abort.signal,
      onEvent: (event) => events.push(event),
    }).start();
  };

  it('tells the item that plays next when that can be told, and nothing when it cannot', async () => {
    const image = (await makeAsset(1, { durationMs: 1000 })).asset;
    const web = webItem();
    const manifest = manifestV6([image, web, makeAppItem()]);
    const at = (index: number): PlaybackPosition => ({
      manifest,
      index,
      order: [0, 1, 2],
      cursor: index,
    });
    const none: ReadonlySet<number> = new Set();
    const now = Date.parse('2026-11-16T02:00:00Z');
    expect(peekNext(at(0), now, none)).toBe(manifest.assets[1]);
    expect(peekNext(at(2), now, none)).toBe(manifest.assets[0]);
    // A shuffled playlist's next round is not drawn yet.
    const shuffled = manifestV6([image, web], { shuffle: true });
    expect(
      peekNext({ manifest: shuffled, index: 1, order: [0, 1], cursor: 1 }, now, none),
    ).toBeNull();
    expect(peekNext({ manifest: shuffled, index: 0, order: [0, 1], cursor: 0 }, now, none)).toBe(
      shuffled.assets[1],
    );
  });

  it('loads a web page ahead: ten seconds before its turn, or from the start of a shorter item', async () => {
    const long = (await makeAsset(1, { durationMs: 30_000 })).asset;
    const short = (await makeAsset(2, { durationMs: 4_000 })).asset;
    const web = webItem({ durationMs: 20_000 });
    const s = stage();
    run(manifestV6([long, web, short]), s.presenter);
    await vi.advanceTimersByTimeAsync(30_000 + 20_000 + 4_000 + 30_000 + 100);
    // Before the web item's first turn (at 30 s) and its second (at 84 s); never for the others.
    expect(s.prepared.map((entry) => [entry.at, entry.item.kind])).toEqual([
      [20_000, 'web'],
      [74_000, 'web'],
    ]);
    expect(s.shown.slice(0, 4).map((entry) => entry.at)).toEqual([0, 30_000, 50_000, 54_000]);

    // After a 4 s item the page is loaded from that item's start.
    abort.abort();
    abort = new AbortController();
    const quick = stage();
    run(manifestV6([short, web]), quick.presenter);
    await vi.advanceTimersByTimeAsync(4_100);
    expect(quick.prepared.map((entry) => entry.at)).toEqual([0]);
  });

  it('a one-item playlist loads its next instance ahead of each turn, and a video ahead of its end', async () => {
    const web = webItem({ durationMs: 25_000 });
    const s = stage();
    run(manifestV6([web]), s.presenter);
    await vi.advanceTimersByTimeAsync(50_100);
    expect(s.prepared.map((entry) => entry.at)).toEqual([15_000, 40_000]);
    expect(s.shown.map((entry) => entry.at)).toEqual([0, 25_000, 50_000]);

    abort.abort();
    abort = new AbortController();
    const video = (await makeAsset(3, { kind: 'video', durationMs: 12_000 })).asset;
    const v = stage((item) =>
      item.kind === 'video' ? { finished: new Promise(() => undefined) } : { finished: null },
    );
    run(manifestV6([video, web]), v.presenter);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(v.prepared.map((entry) => entry.at)).toEqual([2_000]);
  });

  it('sleeps as it always did when no web item follows', async () => {
    const image = (await makeAsset(1, { durationMs: 30_000 })).asset;
    const delays: number[] = [];
    const counted: typeof sleep = (ms, signal) => {
      delays.push(ms);
      return sleep(ms, signal);
    };
    const s = stage();
    const manifest = manifestV6([image, makeAppItem(20_000), webItem({ durationMs: 15_000 })]);
    new PlaybackLoop({
      loadActive: async () => manifest,
      presenter: s.presenter,
      clock: { now: () => Date.now() },
      sleep: counted,
      random: Math.random,
      signal: abort.signal,
      onEvent: () => undefined,
    }).start();
    await vi.advanceTimersByTimeAsync(65_000 - 1);
    // The image's hold is one sleep; the app's is split once, for the page that follows it.
    expect(delays).toEqual([30_000, 10_000, 10_000, 15_000]);
    expect(s.prepared).toHaveLength(1);
  });

  it('says so when what was revealed stands in for the page', async () => {
    const s = stage(() => ({ finished: null, substitute: true }));
    run(manifestV6([webItem({ durationMs: 5_000 })]), s.presenter);
    await vi.advanceTimersByTimeAsync(100);
    expect(events).toContainEqual({
      type: 'item_started',
      publicationId: expect.any(String) as string,
      index: 0,
      substitute: true,
    });
  });

  it('[B23.5] reports a web item that fails by its place in the list, and never with its address', async () => {
    const image = (await makeAsset(1, { durationMs: 1_000 })).asset;
    const faults: unknown[] = [
      new PlayerFault('playback_error', 'the web page was not ready in time'),
      // What a browser or a library could throw: its text quotes the address.
      new TypeError(`Failed to load ${ADDRESS}`),
      new DOMException(
        `Refused to frame '${ADDRESS}' because it violates a directive`,
        'SecurityError',
      ),
      new PlayerFault('storage_error', 'the fallback image is missing from the local cache', {
        assetId: 'a1b2c3d4-0000-4000-8000-000000000001',
      }),
    ];
    let turn = 0;
    const s = stage((item) => {
      if (item.kind !== 'web') return { finished: null };
      const fault = faults[turn % faults.length];
      turn += 1;
      throw fault;
    });
    run(manifestV6([image, webItem()]), s.presenter);
    await vi.advanceTimersByTimeAsync(4 * 1_600);
    const failed = events.flatMap((event) => (event.type === 'item_failed' ? [event.error] : []));
    expect(failed.map((error) => [error.code, error.message])).toEqual([
      ['playback_error', 'the web page was not ready in time (item 2)'],
      ['playback_error', 'the web page could not be shown (item 2)'],
      ['playback_error', 'the web page could not be shown (item 2)'],
      ['storage_error', 'the fallback image is missing from the local cache (item 2)'],
    ]);
    expect(failed[3]?.assetId).toBe('a1b2c3d4-0000-4000-8000-000000000001');
    const text = JSON.stringify(events);
    for (const part of ADDRESS_PARTS) expect(text).not.toContain(part);
  });
});

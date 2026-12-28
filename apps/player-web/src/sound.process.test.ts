// The sound of videos (CMS-242) in the built player, in a real Chrome that refuses sound to a page
// nobody has touched, as a customer's does, and in one that allows it (the autoplay flag). Both
// are started with --mute-audio, which a page cannot see: nothing here makes a noise. Every
// answer of the supervisor and of the API is this test's own (Playwright's route); the setting
// reaches the player as a server sends it, in the reply to a version 4 heartbeat.
//
// What it does not see: a speaker, the device's image, a real output that breaks (the test stops
// one from inside the page), and a Chrome that was closed after somebody allowed it sound.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DisplaySound,
  Manifest,
  ManifestAssetV1,
  ManifestItem,
  ManifestV7,
  ReportedSound,
} from '@tinnox/contracts';
import { STATE_ROUTES } from '@tinnox/player-state/state-routes';
import { contractRegistration } from '@tinnox/player-state/testing';
import { WEB_ROUTES } from '@tinnox/player-state/web-routes';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, it, vi, type TestContext } from 'vitest';
import { makeAsset, sha256Of } from './core/fakes.test-support.ts';
import {
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  type TestMap,
} from './core/maps.test-support.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
/**
 * Two seconds of a tone, H.264 and AAC. Made with ffmpeg: `-f lavfi -i
 * testsrc2=size=64x36:rate=10:duration=2 -f lavfi -i
 * sine=frequency=440:sample_rate=16000:duration=2 -c:v libx264 -preset veryslow -crf 40 -pix_fmt
 * yuv420p -c:a aac -b:a 16k -ac 1 -shortest -movflags +faststart`.
 */
const TONE = join(APP_DIR, '../../tests/fixtures/sound/tone.mp4');
const ORIGIN = 'http://127.0.0.1:8750';
const API = 'https://api.example.test';
const PANEL = { width: 1080, height: 1920 };
/** The main zone, within a visitor's reach, under two bands. */
const MAIN = { x: 0, y: 320, width: 1080, height: 1600 };
const BANDS = [
  { x: 0, y: 0, width: 1080, height: 160 },
  { x: 0, y: 160, width: 1080, height: 160 },
] as const;
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};
const MESSAGE = {
  id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61',
  severity: 'emergency',
  content: { type: 'text', heading: 'Evacuate the building', body: 'Use the nearest exit.' },
  remainingMs: 60_000,
};

const DAY_MS = 86_400_000;
/** One pixel, as a PNG. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

type Bundle = ReadonlyMap<string, Buffer>;
type Autoplay = 'refused' | 'allowed';

const dirs: string[] = [];
let bundle: Bundle;
let browsers: Readonly<Record<Autoplay, Browser>>;
let tone: Buffer;
let video: ManifestAssetV1;
let map: TestMap;
/** An image whose file the device has lost, until the test says that it is `mended`. */
let broken: ManifestAssetV1;

async function player(): Promise<Bundle> {
  const dir = await mkdtemp(join(tmpdir(), 'player-sound-'));
  dirs.push(dir);
  await build({
    root: APP_DIR,
    configFile: join(APP_DIR, 'vite.config.ts'),
    mode: 'production',
    logLevel: 'silent',
    build: { outDir: dir, emptyOutDir: true },
  });
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${relative(dir, path)}`, await readFile(path));
  }
  return files;
}

beforeAll(async () => {
  vi.stubEnv('VITE_PLAYER_PLATFORM', 'device');
  vi.stubEnv('VITE_API_BASE_URL', API);
  tone = await readFile(TONE);
  video = {
    assetId: crypto.randomUUID(),
    mediaType: 'video/mp4',
    kind: 'video',
    bytes: tone.byteLength,
    sha256: await sha256Of(new Uint8Array(tone)),
    durationMs: 2_000,
    fit: 'contain',
    width: 64,
    height: 36,
  };
  map = await makeMap();
  broken = {
    ...(await makeAsset(2)).asset,
    durationMs: 60_000,
    bytes: PIXEL.byteLength,
    sha256: await sha256Of(new Uint8Array(PIXEL)),
  };
  const launch = (...args: string[]) => chromium.launch({ args: ['--mute-audio', ...args] });
  const [built, refused, allowed] = await Promise.all([
    player(),
    launch(),
    launch('--autoplay-policy=no-user-gesture-required'),
  ]);
  bundle = built;
  browsers = { refused, allowed };
}, 60_000);

afterAll(async () => {
  await Promise.all(Object.values(browsers ?? {}).map((browser) => browser.close()));
  vi.unstubAllEnvs();
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Opened {
  readonly page: Page;
  /** The next heartbeat replies name the emergency message. */
  emergency: boolean;
  /** The screen's setting, as the next replies carry it. */
  sound: DisplaySound;
  /** False: the API refuses version 4, as one from before it does. */
  version4: boolean;
  /** The device has the file of `broken` again. */
  mended: boolean;
  /** By how many days the server's clock is ahead, which the player follows. */
  daysOn: number;
  /** Every error the player reported. */
  readonly errors: unknown[];
  /** What the last version 4 report said of the sound. */
  readonly said: () => ReportedSound | null;
  /** What was done to the videos and what became of them, as `<where>: <what>`. */
  readonly log: () => Promise<string[]>;
  /** Waits for `line` to have been logged `times` times. */
  readonly until: (line: string, times?: number) => Promise<void>;
  /** The zones with a video on screen that is not muted, and its volume. */
  readonly heard: () => Promise<[zone: string, volume: number][]>;
  /** Runs `expression` in the page, in a way that Chrome does not take for a touch. */
  readonly ask: <T>(expression: string) => Promise<T>;
}

async function open(
  { expect, onTestFinished }: TestContext,
  autoplay: Autoplay,
  sound: DisplaySound,
  items: readonly ManifestItem[],
  over: Partial<ManifestV7> = {},
  /** The device's image can play sound. */
  image = true,
): Promise<Opened> {
  const manifest: Manifest = makeManifestV7(items, { canvas: PANEL, contentRect: null, ...over });
  const context = await browsers[autoplay].newContext({
    viewport: PANEL,
    screen: PANEL,
    hasTouch: true,
  });
  onTestFinished(() => context.close());
  const answers: Readonly<Record<string, unknown>> = {
    [STATE_ROUTES.getRegistration.path]: { registration: contractRegistration() },
    [STATE_ROUTES.getActive.path]: {
      active: { manifest, activatedAt: '2026-12-22T02:00:00.000Z' },
    },
    [STATE_ROUTES.getStaging.path]: { staging: null },
    [STATE_ROUTES.getErrors.path]: { errors: [] },
    [STATE_ROUTES.getPairing.path]: { pairing: null },
    [STATE_ROUTES.getClock.path]: { clock: null },
    [WEB_ROUTES.status.path]: {
      state: 'none',
      ticket: null,
      features: { 'web-window-1': false, 'web-frame-1': false, 'touch-1': true, 'sound-1': image },
    },
  };
  let seq = 0;
  let said: ReportedSound | null = null;
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'access-control-allow-origin': ORIGIN,
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
    };
    const json = (body: unknown) =>
      route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return json({});
      if (url.pathname.endsWith('/player/manifest')) return route.fulfill({ status: 304, headers });
      if (!url.pathname.endsWith('/player/heartbeat')) return route.abort();
      const report = request.postDataJSON() as {
        schemaVersion: number;
        errors: unknown[];
        sound?: ReportedSound;
      };
      if (report.schemaVersion >= 4 && !opened.version4)
        return route.fulfill({ status: 400, headers, contentType: 'application/json', body: '{}' });
      opened.errors.push(...report.errors);
      said = report.sound ?? null;
      return json({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: null,
        serverTime: new Date(Date.now() + opened.daysOn * DAY_MS).toISOString(),
        nextHeartbeatInMs: 1_000,
        emergency: opened.emergency ? MESSAGE : null,
        ...(report.schemaVersion >= 4 && { sound: opened.sound }),
      });
    }
    if (url.origin !== ORIGIN) return route.abort();
    if (url.pathname.startsWith('/local/')) {
      if (url.pathname === STATE_ROUTES.nextHeartbeatSeq.path) return json({ seq: (seq += 1) });
      if (request.method() === 'GET' && url.pathname in answers) return json(answers[url.pathname]);
      if (url.pathname.endsWith('/stores')) return json({ stores: [] });
      if (/\/stores\/[^/]+$/.test(url.pathname)) return json({ hashes: [] });
      const entry = [video, broken].find(({ sha256 }) => url.pathname.endsWith(`${sha256}/entry`));
      if (entry !== undefined)
        return json({ entry: { bytes: entry.bytes, mediaType: entry.mediaType } });
      if (url.pathname.endsWith(video.sha256))
        return route.fulfill({ contentType: 'video/mp4', body: tone });
      if (url.pathname.endsWith(broken.sha256))
        return opened.mended
          ? route.fulfill({ contentType: broken.mediaType, body: PIXEL })
          : route.fulfill({ status: 404 });
      if (url.pathname.endsWith(map.map.sha256))
        return route.fulfill({
          contentType: 'application/json',
          headers: { 'content-length': String(map.map.bytes) },
          body: Buffer.from(map.data),
        });
      return json({});
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = bundle.get(path);
    return file === undefined
      ? route.fulfill({ status: 404 })
      : route.fulfill({ contentType: TYPES[extname(path)] ?? 'text/plain', body: file });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  await page.addInitScript(() => {
    const log: string[] = [];
    Object.assign(globalThis, { log });
    const note = (video: Element, what: string): void => {
      const layer = video.closest<HTMLElement>('.layer');
      const zone = /^(?:zone-(\d+)-)?active-layer$/.exec(layer?.dataset['testid'] ?? '');
      log.push(`${zone === null ? 'unseen' : `zone ${zone[1] ?? '0'}`}: ${what}`);
    };
    const media = HTMLMediaElement.prototype;
    for (const name of ['muted', 'volume'] as const) {
      const { get, set } = Object.getOwnPropertyDescriptor(media, name)!;
      Object.defineProperty(media, name, {
        get,
        set(this: HTMLMediaElement, value: unknown) {
          note(this, `${name} = ${String(value)}`);
          set?.call(this, value);
        },
      });
    }
    const { play } = media;
    media.play = function (this: HTMLMediaElement) {
      note(this, 'play');
      return play.call(this);
    };
    for (const type of ['pause', 'ended'])
      document.addEventListener(
        type,
        ({ target }) => {
          // A video that ends is paused first, which says nothing.
          const ended = type === 'pause' && (target as HTMLMediaElement).ended;
          if (!ended) note(target as Element, type);
        },
        true,
      );
    // The shared output: that one is made, and one that dies without a word to the page.
    const outputs: AudioContext[] = [];
    let dead = false;
    const { suspend } = AudioContext.prototype;
    const stop = async (output: AudioContext): Promise<void> => {
      output.addEventListener('statechange', (event) => event.stopImmediatePropagation());
      Object.defineProperty(output, 'state', { get: () => 'running' });
      await suspend.call(output);
    };
    globalThis.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        log.push('output: made');
        outputs.push(this);
        const { destination } = this;
        const source = this.createMediaElementSource.bind(this);
        this.createMediaElementSource = (video) => {
          const node = source(video);
          const connect = node.connect.bind(node) as (to: AudioNode) => AudioNode;
          node.connect = ((to: AudioNode) => {
            if (to === destination) note(video, 'sent to the output');
            return connect(to);
          }) as typeof node.connect;
          return node;
        };
        if (dead) void stop(this);
      }
    };
    Object.assign(globalThis, {
      breakOutput: () => {
        dead = true;
        void Promise.all(outputs.map(stop));
      },
      mendOutput: () => {
        dead = false;
      },
    });
  });
  // Not by Playwright's evaluate: Chrome takes that for a touch of the page, and allows sound.
  const cdp = await context.newCDPSession(page);
  const ask = async <T>(expression: string): Promise<T> => {
    const answer = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (answer.exceptionDetails !== undefined) throw new Error(answer.exceptionDetails.text);
    return answer.result.value as T;
  };
  const log = () => ask<string[]>('log');
  const opened: Opened = {
    page,
    emergency: false,
    sound,
    version4: true,
    mended: false,
    daysOn: 0,
    errors: [],
    said: () => said,
    ask,
    log,
    until: (line, times = 1) =>
      expect
        .poll(async () => (await log()).filter((entry) => entry === line).length, {
          timeout: 25_000,
        })
        .toBeGreaterThanOrEqual(times),
    heard: () =>
      ask(`[...document.querySelectorAll('[data-testid$="active-layer"] video')]
        .filter((video) => !video.muted)
        .map((video) => [video.closest('.layer').dataset.testid, video.volume])`),
  };
  await page.goto(`${ORIGIN}/`);
  return opened;
}

/** Every video of the page plays in a loop, so that one turn lasts as long as the test needs. */
const LOOPED = `document.addEventListener('playing', ({ target }) => { target.loop = true; }, true);
  for (const video of document.querySelectorAll('video')) video.loop = true;`;
/** Whether the picture of the video on screen moves. */
const MOVES = `(async () => {
  const video = document.querySelector('[data-testid="active-layer"] video');
  const at = video.currentTime;
  await new Promise((done) => setTimeout(done, 400));
  return video.isConnected && video.currentTime !== at;
})()`;
const ends = async (at: Opened): Promise<number> =>
  (await at.log()).filter((entry) => entry === 'zone 0: ended').length;

const MUTED: DisplaySound = { muted: true, volume: 50 };
const ON: DisplaySound = { muted: false, volume: 50 };
const SOON = { timeout: 10_000 };

/** All that the player from before sound did to a video, and all that happened to it. */
const SILENT_TURN = ['unseen: muted = true', 'unseen: play', 'zone 0: ended'];

describe.concurrent('a Chrome where sound is refused', () => {
  it('plays every video to its end as if it had none, makes no video stop, and says that it is blocked', async (test) => {
    const { expect } = test;
    const at = await open(test, 'refused', ON, [video, video]);
    await expect.poll(at.said, SOON).toBe('blocked');
    const from = (await at.log()).filter((entry) => entry === 'zone 0: ended').length;
    await at.until('zone 0: ended', from + 3);
    const log = await at.log();
    // The output was asked for, more than once, and no video was ever touched for it.
    expect(log.filter((entry) => entry === 'output: made').length).toBeGreaterThan(1);
    const videos = log.filter((entry) => entry !== 'output: made');
    expect(videos.slice(0, 9)).toEqual([...SILENT_TURN, ...SILENT_TURN, ...SILENT_TURN]);
    expect(videos.filter((entry) => /pause|muted = false|sent to/.test(entry))).toEqual([]);
    expect(at.errors).toEqual([]);
  }, 60_000);

  it('gives the next video its sound once somebody has clicked on the page', async (test) => {
    const { expect } = test;
    const at = await open(test, 'refused', ON, [video, video]);
    await expect.poll(at.said, SOON).toBe('blocked');
    await at.page.mouse.click(500, 500);
    await expect.poll(at.heard, SOON).toEqual([['active-layer', 0.25]]);
    await expect.poll(at.said, SOON).toBe('on');
    expect(at.errors).toEqual([]);
  }, 60_000);
});

describe.concurrent.each<Autoplay>(['refused', 'allowed'])(
  'a muted screen, in a Chrome where sound is %s',
  (autoplay) => {
    it('does to a video what it did before there was sound, and opens no output', async (test) => {
      const { expect } = test;
      const at = await open(test, autoplay, MUTED, [video, video]);
      await at.until('zone 0: ended', 3);
      expect((await at.log()).slice(0, 9)).toEqual([
        ...SILENT_TURN,
        ...SILENT_TURN,
        ...SILENT_TURN,
      ]);
      expect((await at.log()).filter((entry) => entry.includes('output'))).toEqual([]);
      expect(at.said()).toBe('muted');
      expect(at.errors).toEqual([]);
    }, 60_000);
  },
);

describe.concurrent('a Chrome where sound is allowed', () => {
  it('gives each video its sound as it comes on, all through one output', async (test) => {
    const { expect } = test;
    const at = await open(test, 'allowed', ON, [video, video]);
    await expect.poll(at.said, SOON).toBe('on');
    await at.until('zone 0: muted = false', 3);
    await at.until('zone 0: ended', 5);
    const log = await at.log();
    expect(log.filter((entry) => entry === 'output: made')).toHaveLength(1);
    // The page has no other way to the speakers: a video is unmuted only once it is on this one.
    const heard = log.slice(log.indexOf('zone 0: muted = false') + 2);
    const turn = [
      'unseen: muted = true',
      'unseen: play',
      'zone 0: volume = 0.25',
      'zone 0: sent to the output',
      'zone 0: muted = false',
      'zone 0: ended',
    ];
    expect(heard.slice(0, 12)).toEqual([...turn, ...turn]);
    expect(at.errors).toEqual([]);
  }, 60_000);

  it('follows the latest reply in the middle of a video, which still comes to its end by itself', async (test) => {
    const { expect } = test;
    const at = await open(test, 'allowed', ON, [{ ...video, durationMs: 60_000 }]);
    await at.ask(LOOPED);
    await expect.poll(at.heard, SOON).toEqual([['active-layer', 0.25]]);
    at.sound = MUTED;
    await expect.poll(at.heard, SOON).toEqual([]);
    await expect.poll(at.said, SOON).toBe('muted');
    at.sound = { muted: false, volume: 100 };
    await expect.poll(at.heard, SOON).toEqual([['active-layer', 1]]);
    expect((await at.log()).filter((entry) => entry === 'unseen: play')).toHaveLength(1);
    expect((await at.log()).filter((entry) => entry.endsWith('pause'))).toEqual([]);
    await at.ask('document.querySelector("video").loop = false');
    await at.until('zone 0: ended');
    expect(at.errors).toEqual([]);
  }, 60_000);

  it('is silent, opens no output and says that it is blocked on an image that cannot play sound', async (test) => {
    const { expect } = test;
    const at = await open(test, 'allowed', ON, [video, video], {}, false);
    await expect.poll(at.said, SOON).toBe('blocked');
    await at.until('zone 0: ended', 3);
    expect((await at.log()).slice(0, 6)).toEqual([...SILENT_TURN, ...SILENT_TURN]);
    expect((await at.log()).filter((entry) => entry.includes('output'))).toEqual([]);
    expect(at.said()).toBe('blocked');
    expect(at.errors).toEqual([]);
  }, 60_000);

  it('is silent once the API no longer takes version 4', async (test) => {
    const { expect } = test;
    const at = await open(test, 'allowed', ON, [video]);
    await at.until('zone 0: muted = false');
    at.version4 = false;
    await expect.poll(at.said, SOON).toBeNull();
    const from = (await at.log()).length;
    expect(await at.heard()).toEqual([]);
    await at.until('zone 0: ended', (await ends(at)) + 2);
    expect((await at.log()).slice(from).filter((e) => e.endsWith('muted = false'))).toEqual([]);
  }, 60_000);

  it('plays the picture on when the output dies, and brings the sound back in the same video', async (test) => {
    const { expect } = test;
    const at = await open(test, 'allowed', ON, [{ ...video, durationMs: 60_000 }]);
    await at.ask(LOOPED);
    await expect.poll(at.heard, SOON).toEqual([['active-layer', 0.25]]);
    await at.ask('globalThis.first = document.querySelector("video")');
    await at.ask('breakOutput()');
    await expect.poll(at.heard, SOON).toEqual([]);
    await expect.poll(() => at.ask<boolean>(MOVES), { timeout: 5_000, interval: 300 }).toBe(true);
    // Still dead at the first new try: the picture does not pay for it.
    await expect
      .poll(async () => (await at.log()).filter((e) => e === 'output: made').length, {
        timeout: 15_000,
      })
      .toBe(2);
    for (let i = 0; i < 6; i += 1) expect(await at.ask(MOVES)).toBe(true);
    expect(await at.heard()).toEqual([]);
    // All this in the same element: muted, it does not need the output it was sent to.
    expect(await at.ask('first === document.querySelector("video")')).toBe(true);
    expect((await at.log()).filter((entry) => entry === 'unseen: play')).toHaveLength(1);
    await at.ask('mendOutput()');
    await expect.poll(at.heard, { timeout: 35_000 }).toEqual([['active-layer', 0.25]]);
    expect(at.errors).toEqual([]);
  }, 90_000);
});

describe.concurrent('a screen with zones, where sound is allowed', () => {
  const zone = (rect: typeof MAIN) =>
    ({ rect, count: 1, transition: 'cut', shuffle: false }) as const;

  it('lets the main zone be heard, and never a video that is not on screen yet', async (test) => {
    const { expect } = test;
    const at = await open(test, 'allowed', ON, [video, video], {
      zones: [zone(MAIN), zone(BANDS[0])],
    });
    await at.until('zone 0: muted = false', 2);
    await at.until('zone 1: ended', 2);
    const log = await at.log();
    expect(log.filter((entry) => entry.endsWith('muted = false'))).not.toContain(
      'unseen: muted = false',
    );
    expect(log).not.toContain('zone 1: muted = false');
    expect(log).toContain('zone 0: muted = false');
  }, 60_000);

  it('lets the first zone with a video be heard beside a map, also while a visitor uses it, and none under an emergency message', async (test) => {
    const { expect } = test;
    const touch = { idleSeconds: 60, panelDiagonalMm: 610, panelLowerEdgeMm: null };
    const at = await open(
      test,
      'allowed',
      ON,
      [makeWayfindingItem(map.map, { touch }), video, video],
      {
        zones: [zone(MAIN), zone(BANDS[0]), zone(BANDS[1])],
      },
    );
    const band = [['zone-1-active-layer', 0.25]];
    await expect.poll(at.heard, { timeout: 10_000 }).toEqual(band);

    await at.page.getByText('Touch to find your way').waitFor();
    await at.page.touchscreen.tap(540, 1300);
    await at.page.getByRole('button', { name: /^C$/ }).waitFor();
    await expect.poll(at.heard, { timeout: 10_000 }).toEqual(band);

    at.emergency = true;
    await at.page.getByText('Evacuate the building').waitFor();
    const from = (await at.log()).length;
    expect(await at.heard()).toEqual([]);
    // The videos play on under it, also into their next turn, and none is heard.
    await at.until(
      'zone 1: ended',
      (await at.log()).filter((e) => e === 'zone 1: ended').length + 2,
    );
    expect((await at.log()).slice(from).filter((e) => e.endsWith('muted = false'))).toEqual([]);

    at.emergency = false;
    await at.page.getByText('Evacuate the building').waitFor({ state: 'hidden' });
    await expect.poll(at.heard, { timeout: 10_000 }).toEqual(band);
    expect((await at.log()).filter((e) => e === 'zone 2: muted = false')).toEqual([]);
  }, 60_000);

  it.for<{ readonly until: string; readonly change: Partial<Opened> }>([
    { until: 'can be shown again', change: { mended: true } },
    { until: 'has nothing to show any more', change: { daysOn: 3 } },
  ])(
    'lets no zone be heard behind the full-screen fault screen, until the main zone $until',
    { timeout: 90_000 },
    async ({ change }, test) => {
      const { expect } = test;
      const tomorrow = new Date(Date.now() + DAY_MS).toISOString().slice(0, 16);
      const dated = { ...broken, availableFrom: null, availableUntil: tomorrow };
      const at = await open(test, 'allowed', ON, [dated, video], {
        zones: [zone(MAIN), zone(BANDS[0])],
      });
      const fault = at.page.getByText('The published content cannot be played');
      await fault.waitFor();
      await expect.poll(at.said, SOON).toBe('on');
      await at.until('output: made');
      await at.until('zone 1: ended', 3);
      expect((await at.log()).filter((entry) => entry.endsWith('muted = false'))).toEqual([]);
      // The zone looks again every 30 s.
      Object.assign(at, change);
      await fault.waitFor({ state: 'hidden', timeout: 40_000 });
      await expect.poll(at.heard, SOON).toEqual([['zone-1-active-layer', 0.25]]);
    },
  );
});

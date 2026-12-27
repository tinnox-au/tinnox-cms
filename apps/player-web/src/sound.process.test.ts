// The sound of videos (CMS-242) in the built player, in a real Chrome that refuses sound to a page
// nobody has touched, as a customer's does, and in one that allows it (the autoplay flag). Both
// are started with --mute-audio, which a page cannot see: nothing here makes a noise. Every
// answer of the supervisor and of the API is this test's own (Playwright's route).
//
// The player is built twice: as it is, with the setting fixed at muted, and with that one
// constant turned on, since nothing a customer can reach turns it on. The second build also
// hands the page its ScreenSound, for the live changes that no server sends yet.
//
// What it does not see: a speaker, the device's image, and a Chrome that was closed after
// somebody allowed it sound.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Manifest, ManifestAssetV1, ManifestItem, ManifestV7 } from '@tinnox/contracts';
import { STATE_ROUTES } from '@tinnox/player-state/state-routes';
import { contractRegistration } from '@tinnox/player-state/testing';
import { WEB_ROUTES } from '@tinnox/player-state/web-routes';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';
import { makeAppItem, sha256Of } from './core/fakes.test-support.ts';
import {
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  type TestMap,
} from './core/maps.test-support.ts';
import type { SoundSetting, SoundState } from './core/sound.ts';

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

type Bundle = ReadonlyMap<string, Buffer>;
type Autoplay = 'refused' | 'allowed';

const dirs: string[] = [];
let fixed: Bundle;
let turnedOn: Bundle;
let browsers: Readonly<Record<Autoplay, Browser>>;
let tone: Buffer;
let video: ManifestAssetV1;
let map: TestMap;

async function player(on: boolean): Promise<Bundle> {
  const dir = await mkdtemp(join(tmpdir(), 'player-sound-'));
  dirs.push(dir);
  let turned = 0;
  await build({
    root: APP_DIR,
    configFile: join(APP_DIR, 'vite.config.ts'),
    mode: 'production',
    logLevel: 'silent',
    build: { outDir: dir, emptyOutDir: true },
    plugins: [
      {
        name: 'sound-on',
        enforce: 'pre',
        transform(code, id) {
          if (!on || !id.endsWith('/src/core/sound.ts')) return null;
          return code
            .replace('{ muted: true, volume: 50 }', () => {
              turned += 1;
              return '{ muted: false, volume: 50 }';
            })
            .replace('    this.#setting = setting;\n  }\n\n  get state', (found) => {
              turned += 1;
              return `    Object.assign(globalThis, { sound: this });\n${found}`;
            });
        },
      },
    ],
  });
  expect(turned, 'the edits of core/sound.ts').toBe(on ? 2 : 0);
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
  const launch = (...args: string[]) => chromium.launch({ args: ['--mute-audio', ...args] });
  const [asItIs, on, refused, allowed] = await Promise.all([
    player(false),
    player(true),
    launch(),
    launch('--autoplay-policy=no-user-gesture-required'),
  ]);
  fixed = asItIs;
  turnedOn = on;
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
  /** Every error the player reported. */
  readonly errors: unknown[];
  /** What was done to the videos and what became of them, as `<where>: <what>`. */
  readonly log: () => Promise<string[]>;
  /** Waits for `line` to have been logged `times` times. */
  readonly until: (line: string, times?: number) => Promise<void>;
  /** The zones with a video on screen that is not muted, and its volume. */
  readonly heard: () => Promise<[zone: string, volume: number][]>;
  /** Changes the setting, as a reply of the server will. The build with sound only. */
  readonly set: (setting: SoundSetting) => Promise<void>;
  readonly state: () => Promise<SoundState>;
}

async function open(
  { expect, onTestFinished }: TestContext,
  bundle: Bundle,
  autoplay: Autoplay,
  items: readonly ManifestItem[],
  over: Partial<ManifestV7> = {},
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
      features: { 'web-window-1': false, 'web-frame-1': false, 'touch-1': true },
    },
  };
  let seq = 0;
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
      const report = request.postDataJSON() as { errors: unknown[] };
      opened.errors.push(...report.errors);
      return json({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: null,
        serverTime: new Date().toISOString(),
        nextHeartbeatInMs: 1_000,
        emergency: opened.emergency ? MESSAGE : null,
      });
    }
    if (url.origin !== ORIGIN) return route.abort();
    if (url.pathname.startsWith('/local/')) {
      if (url.pathname === STATE_ROUTES.nextHeartbeatSeq.path) return json({ seq: (seq += 1) });
      if (request.method() === 'GET' && url.pathname in answers) return json(answers[url.pathname]);
      if (url.pathname.endsWith('/stores')) return json({ stores: [] });
      if (/\/stores\/[^/]+$/.test(url.pathname)) return json({ hashes: [] });
      if (url.pathname.endsWith(`${video.sha256}/entry`))
        return json({ entry: { bytes: video.bytes, mediaType: video.mediaType } });
      if (url.pathname.endsWith(video.sha256))
        return route.fulfill({ contentType: 'video/mp4', body: tone });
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
  });
  // Not by Playwright's evaluate: Chrome takes that for a touch of the page, and allows sound.
  const cdp = await context.newCDPSession(page);
  const ask = async <T>(expression: string): Promise<T> => {
    const answer = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
    if (answer.exceptionDetails !== undefined) throw new Error(answer.exceptionDetails.text);
    return answer.result.value as T;
  };
  const log = () => ask<string[]>('log');
  const opened: Opened = {
    page,
    emergency: false,
    errors: [],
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
    set: (setting) => ask(`sound.set(${JSON.stringify(setting)})`),
    state: () => ask('sound.state'),
  };
  await page.goto(`${ORIGIN}/`);
  return opened;
}

/** All that the player from before sound did to a video, and all that happened to it. */
const SILENT_TURN = ['unseen: muted = true', 'unseen: play', 'zone 0: ended'];

describe.concurrent.each<Autoplay>(['refused', 'allowed'])(
  'a Chrome where sound is %s',
  (autoplay) => {
    it('with the setting as it is fixed, does to a video what it did before there was sound', async (test) => {
      const { expect } = test;
      const at = await open(test, fixed, autoplay, [video, video]);
      await at.until('zone 0: ended', 3);
      expect((await at.log()).slice(0, 9)).toEqual([
        ...SILENT_TURN,
        ...SILENT_TURN,
        ...SILENT_TURN,
      ]);
      expect(at.errors).toEqual([]);
    }, 60_000);

    it('with sound on, plays each video to its end and says what became of the sound', async (test) => {
      const { expect } = test;
      const at = await open(test, turnedOn, autoplay, [video, video]);
      await at.until('zone 0: ended', 2);
      const turn =
        autoplay === 'allowed'
          ? ['zone 0: volume = 0.25', 'zone 0: muted = false', 'zone 0: ended']
          : [
              'zone 0: volume = 0.25',
              'zone 0: muted = false',
              'zone 0: muted = true',
              'zone 0: play',
              'zone 0: pause',
              'zone 0: ended',
            ];
      const start = SILENT_TURN.slice(0, 2);
      expect((await at.log()).slice(0, 2 * (turn.length + 2))).toEqual([
        ...start,
        ...turn,
        ...start,
        ...turn,
      ]);
      expect(await at.state()).toBe(autoplay === 'allowed' ? 'on' : 'blocked');
      expect(at.errors).toEqual([]);
    }, 60_000);

    it('changes the video that is playing, and it still comes to its end by itself', async (test) => {
      const { expect } = test;
      const at = await open(test, turnedOn, autoplay, [video, makeAppItem(60_000)]);
      await at.until('zone 0: muted = false');
      const before = (await at.log()).length;
      await at.set({ muted: true, volume: 50 });
      expect(await at.heard()).toEqual([]);
      expect(await at.state()).toBe('muted');
      await at.set({ muted: false, volume: 100 });
      expect(await at.heard()).toEqual(autoplay === 'allowed' ? [['active-layer', 1]] : []);
      expect(await at.state()).toBe(autoplay === 'allowed' ? 'on' : 'blocked');
      // The watchdog of a frozen video takes 7.5 s and reports an error.
      await at.until('zone 0: ended');
      const pauses = (await at.log()).slice(before).filter((entry) => entry.endsWith('pause'));
      expect(pauses.length).toBeLessThanOrEqual(autoplay === 'allowed' ? 0 : 2);
      expect(at.errors).toEqual([]);
    }, 60_000);
  },
);

describe.concurrent('a screen with zones, where sound is allowed', () => {
  const zone = (rect: typeof MAIN) =>
    ({ rect, count: 1, transition: 'cut', shuffle: false }) as const;

  it('lets the main zone be heard, and never a video that is not on screen yet', async (test) => {
    const { expect } = test;
    const at = await open(test, turnedOn, 'allowed', [video, video], {
      zones: [zone(MAIN), zone(BANDS[0])],
    });
    await at.until('zone 0: ended', 2);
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
      turnedOn,
      'allowed',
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
});

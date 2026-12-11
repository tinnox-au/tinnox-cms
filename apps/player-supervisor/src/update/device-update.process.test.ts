// A whole update on a laptop (docs/linux-player-update-design.md, section 10, the first row: UPD-02,
// UPD-03 and UPD-04 as far as a laptop shows them): the device build of apps/player-web in headless
// Chromium (Playwright), served by real supervisors under a real launcher, against a fake API and
// a fake file host on loopback. The five cases run at once, each on a device of its own.
//   - UPD-02: release 12 plays; the first check fetches the pointer, release 13 downloads while
//     the page plays, the schedule asks for the trial in the window (S1), the launcher starts 13,
//     its supervisor restarts the browser, and the new page's reports confirm the trial.
//   - UPD-03: release 13's supervisor crashes at start; the launcher rolls back, the restored 12
//     restarts the browser, its page sends `r12 f13` in its heartbeat (read from
//     /local/update/status), and 13 is marked bad once 12 confirms itself.
//   - UPD-04: the power goes in 13's trial; at the next start the launcher counts a deferral, the
//     page of 12 sends `r12 i13`, and 13 waits on the spacing: the API's time has not moved the
//     short wait of design 13.4 (30 minutes), so there is no second trial yet.
//   - The short wait (design 13.4, CMS-83), twice: the launcher is stopped (SIGTERM) in 13's
//     trial, or the power goes in it. Release 12 holds on `spacing` with the short wait; the
//     display's API time moves on 30 minutes and 13 is asked for again; that trial is cut the same
//     way, and the wait is 20 hours: no request at 03:35, one a day on.
//
// What is real: the launcher (`node src/launcher/main.ts`); the supervisor, built once by esbuild
// with the release builder's options into signed releases; the device bundle, built once by vite
// with VITE_PLAYER_PLATFORM=device for the fake API's origin, with the release's sequence written
// into its page as the release builder writes it (build-device-app.sh runs the same vite
// command, but refuses an origin that is not https, and the supervisor's own requests could not
// trust a test certificate); the page in Chromium, which plays a publication of the fake API and
// reports to its supervisor as on a device; the schedule, the download, step S1, the trial and
// its verdict, the rollback.
//
// What is a stand-in:
//   - The API: one loopback server for the whole file (its origin is in the bundle), answering
//     what a paired page and its supervisor call: the manifest, media URLs and the media, the
//     heartbeat (which the test reads the version string from), and the pointer. Its `Date` is
//     02:30 in Brisbane on 5 December 2026 at the file's start, moving with the real clock, so the
//     device is inside the default window 02:00 to 05:00. A case may move its own display's time
//     forward (`offsetMs`, added to that display's `Date` only): the schedule's waits are on the
//     API's time, and the supervisor's own clock is another process's.
//   - The publication: one picture of 300 ms, shown again and again, so that the page reads it from
//     its supervisor several times a second and every switch, when no supervisor answers it for a
//     moment, falls between two of its items (a real item of 5 s or more would fall there by
//     chance only).
//   - The kiosk: the browser restart command touches a marker file, as on the device, and the test
//     closes the page and opens a fresh profile on the supervisor's origin when it changes.
//   - The schedule's times and zone: the launcher runs under its test limits and tells its child
//     so (TINNOX_UPDATE_TEST_LIMITS=1), so the supervisor runs the test schedule (TEST_SCHEDULE of
//     src/updater.ts): the first check 10 s after its start, the checks inside the window 5 s
//     apart, the window read in Brisbane. Nothing a field device can reach turns it on.
//   - The trial's limits: 75 s to be healthy and 90 s for a verdict (the design's 100 s and 120 s),
//     which four reports 10 s apart fit.
//   - A power cut: SIGKILL of the launcher, every supervisor and the page. A stop of the unit:
//     SIGTERM of the launcher, which stops its supervisor; the page stays.
//
// What this does not show: the black time and the speed on the Pi, systemd, the kiosk's own
// restart, a real time zone setting, a real CDN and API, and power.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { HeartbeatV1Schema, type ManifestV1 } from '@tinnox/contracts';
import type { RegistrationRecord } from '@tinnox/player-state';
import { RELEASE_META_NAME } from '@tinnox/player-state/update-route';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { FileStateStore, STATE_DIR_NAME } from '../file-state-store.ts';
import type { TestLimits } from '../launcher/config.ts';
import {
  event,
  launch,
  makeRig,
  writeState,
  type Launched,
  type Line,
  type Rig,
} from '../launcher/launcher.test-support.ts';
import { startFakeHost, type FakeHost } from './fake-host.test-support.ts';
import { buildSupervisor, killSupervisors, REPO_ROOT } from './process.test-support.ts';
import { releaseConfigBytes } from './release-config.ts';
import {
  keySetBody,
  releaseManifest,
  signKeySet,
  TEST_PRODUCT,
  writeReleaseTree,
  type TestFiles,
} from './release.test-support.ts';
import { readMarks, readSelection } from './selection-files.ts';
import type { ReleaseKey } from './selection.ts';

/**
 * The launcher's test limits. The page reports every 10 s and the trial needs four healthy
 * reports in a row, so the healthy window stays long: 75 s. A launcher under test limits says so
 * to its child (TINNOX_UPDATE_TEST_LIMITS=1), which turns the supervisor's test schedule on
 * (TEST_SCHEDULE of src/updater.ts).
 */
const LIMITS: TestLimits = {
  healthIntervalMs: 500,
  healthTimeoutMs: 2_000,
  hangAfterMs: 20_000,
  killGraceMs: 2_000,
  verdictPollMs: 200,
  startGapMs: 200,
  startGapMaxMs: 1_000,
  trialExitGraceMs: 300,
  verdictLimitMs: 90_000,
  healthyWithinMs: 75_000,
  demoteWindowMs: 60_000,
  writeRetryMs: 500,
};

/** The API's time at the file's start: 02:30 in Brisbane (UTC+10, no daylight saving). */
const API_START = Date.parse('2026-12-04T16:30:00.000Z');
let fileStart = Date.now();
const apiNow = (): number => API_START + (Date.now() - fileStart);

// ---------------------------------------------------------------------------------------------
// The picture the publication shows: a PNG of one colour.

function png(width: number, height: number, rgb: readonly [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------------------------
// The fake API.

interface Heartbeat {
  readonly at: number;
  readonly version: string;
  readonly state: string;
}

/** One display as the API knows it: its registration, its publication, and what it heard. */
interface ApiDisplay {
  readonly registration: RegistrationRecord;
  readonly manifest: ManifestV1;
  /** The release the pointer names; null for none. */
  pointer: ReleaseKey | null;
  /** Added to the API's time in this display's pointer answers only; 0 unless a case moves it. */
  offsetMs: number;
  readonly heartbeats: Heartbeat[];
}

interface FakeApi {
  readonly origin: string;
  add(display: ApiDisplay): void;
  close(): Promise<void>;
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (text += chunk));
    req.on('end', () => resolve(text));
    req.on('error', reject);
  });

/**
 * The player routes a paired page calls (docs/player-protocol-v1.md) and the pointer the
 * supervisor calls (design section 9), with the CORS the real API sends to a device's loopback
 * origin (apps/api/src/routes/player.ts). Displays are told apart by their device token.
 */
async function startFakeApi(): Promise<FakeApi> {
  const displays = new Map<string, ApiDisplay>();
  const media = new Map<string, Buffer>();
  const sockets = new Set<Socket>();
  let origin = '';

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://api');
    const from = req.headers.origin;
    const cors: Record<string, string> =
      typeof from === 'string' && /^http:\/\/127\.0\.0\.1:[0-9]+$/.test(from)
        ? {
            'access-control-allow-origin': from,
            'access-control-expose-headers':
              'etag, content-range, accept-ranges, content-length, retry-after',
            vary: 'origin',
          }
        : {};
    const send = (status: number, headers: Record<string, string> = {}, body?: Buffer | string) => {
      res.writeHead(status, { 'cache-control': 'no-store', ...cors, ...headers });
      res.end(body);
    };
    const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
      send(
        status,
        { 'content-type': 'application/json; charset=utf-8', ...headers },
        JSON.stringify(value),
      );

    if (req.method === 'OPTIONS') {
      send(204, {
        'access-control-allow-methods': 'GET, HEAD, POST, DELETE',
        'access-control-allow-headers':
          'authorization, content-type, if-none-match, range, if-range',
        'access-control-max-age': '600',
      });
      return;
    }
    // A signed media URL is its own authorisation: no token.
    const asset = /^\/player\/media\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1];
    if (req.method === 'GET' && asset !== undefined) {
      const bytes = media.get(asset);
      if (bytes === undefined) return send(404);
      const range = /^bytes=([0-9]+)-$/.exec(req.headers.range ?? '');
      const start = range === null ? 0 : Number(range[1]);
      const body = bytes.subarray(start);
      send(
        range === null ? 200 : 206,
        {
          'content-type': 'image/png',
          'content-length': String(body.length),
          'accept-ranges': 'bytes',
          ...(range === null
            ? {}
            : { 'content-range': `bytes ${start}-${bytes.length - 1}/${bytes.length}` }),
        },
        body,
      );
      return;
    }
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const display = token === undefined ? undefined : displays.get(token);
    if (display === undefined) return send(401);
    const { manifest } = display;
    const etag = `"${manifest.publicationId}"`;
    switch (`${req.method} ${url.pathname}`) {
      case 'GET /player/update': {
        // The pointer: its `Date` is the API's time, the only time the schedule trusts.
        res.sendDate = false;
        const target = display.pointer;
        return json(
          200,
          {
            product: TEST_PRODUCT,
            target:
              target === null
                ? null
                : { sequence: target.sequence, manifestSha256: target.manifestHash },
            keysetVersion: 1,
          },
          { date: new Date(apiNow() + display.offsetMs).toUTCString() },
        );
      }
      case 'GET /player/manifest':
        if (req.headers['if-none-match'] === etag) return send(304, { etag });
        return json(200, { manifest }, { etag });
      case 'POST /player/media-urls': {
        await readBody(req);
        const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
        return json(200, {
          publicationId: manifest.publicationId,
          urls: manifest.assets.map((item) => ({
            assetId: item.assetId,
            url: `${origin}/player/media/${item.assetId}`,
            expiresAt,
          })),
        });
      }
      case 'POST /player/heartbeat': {
        const parsed = HeartbeatV1Schema.safeParse(JSON.parse(await readBody(req)));
        if (!parsed.success) return send(400);
        display.heartbeats.push({
          at: Date.now(),
          version: parsed.data.player.version,
          state: parsed.data.playerState,
        });
        return json(200, {
          accepted: true,
          ignoredReason: null,
          desiredPublicationId: manifest.publicationId,
          serverTime: new Date().toISOString(),
          nextHeartbeatInMs: 2_000,
        });
      }
      default:
        return send(404);
    }
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => res.destroy());
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('no port');
  origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    add(display) {
      displays.set(display.registration.deviceToken ?? '', display);
      for (const item of display.manifest.assets) media.set(item.assetId, PICTURE);
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const PICTURE = png(64, 36, [0x20, 0x80, 0xc0]);

// ---------------------------------------------------------------------------------------------
// The builds, the API and the browser, once for the file.

let api: FakeApi;
let buildDir: string;
let browser: Browser;
/** The device bundle's files by path under `bundle/`, without a release's own file. */
let bundleFiles: Record<string, Buffer>;
let supervisorJs: string;

async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out.push(relative(dir, join(entry.parentPath, entry.name)));
  }
  return out;
}

beforeAll(async () => {
  fileStart = Date.now();
  api = await startFakeApi();
  buildDir = await mkdtemp(join(tmpdir(), 'device-update-build-'));
  // The device player, as build-device-app.sh builds it, for the fake API's origin.
  const player = join(buildDir, 'player');
  const vite = spawnSync(
    join(REPO_ROOT, 'node_modules/.bin/vite'),
    ['build', '--mode', 'production', '--outDir', player, '--emptyOutDir', '--logLevel', 'warn'],
    {
      cwd: join(REPO_ROOT, 'apps/player-web'),
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: process.env['HOME'] ?? '',
        TMPDIR: tmpdir(),
        NODE_ENV: 'production',
        VITE_PLAYER_PLATFORM: 'device',
        VITE_API_BASE_URL: api.origin,
      },
    },
  );
  expect(vite.status, vite.stderr).toBe(0);
  bundleFiles = {};
  for (const path of await filesUnder(player)) {
    if (!path.endsWith('.map')) bundleFiles[path] = await readFile(join(player, path));
  }
  expect(bundleFiles['index.html']?.toString('utf8')).toContain(
    `connect-src 'self' ${api.origin};`,
  );
  // The supervisor, as the release builder bundles it.
  supervisorJs = await buildSupervisor(buildDir);
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await api?.close();
  if (buildDir !== undefined) await rm(buildDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
// The kiosk: a fresh browser profile on the supervisor's origin at each browser restart.

class Kiosk {
  readonly #url: string;
  readonly #marker: string;
  #context: BrowserContext | null = null;
  #page: Page | null = null;
  #seen: number | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #queue: Promise<void> = Promise.resolve();
  /** When each page was opened (Date.now()), and each browser restart the supervisor asked. */
  readonly opened: number[] = [];
  readonly restarts: number[] = [];
  /** The pages' console warnings and errors, and their failed requests, with when (Date.now()). */
  readonly console: string[] = [];
  /** When a page's call to its supervisor got no answer or a 503: its supervisor was away. */
  readonly away: number[] = [];

  constructor(url: string, marker: string) {
    this.#url = url;
    this.#marker = marker;
  }

  /** Watches the marker the restart command touches. */
  watch(): void {
    this.#timer = setInterval(() => {
      void stat(this.#marker).then(
        (info) => {
          if (info.mtimeMs === this.#seen) return;
          this.#seen = info.mtimeMs;
          this.restarts.push(Date.now());
          void this.open();
        },
        () => undefined,
      );
    }, 50);
  }

  /** Closes the page and opens a new one with a new profile, as the device's kiosk starts. */
  open(): Promise<void> {
    this.#queue = this.#queue.then(async () => {
      await this.#context?.close().catch(() => undefined);
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      this.#context = context;
      const page = await context.newPage();
      this.#page = page;
      page.on('console', (message) => {
        if (message.type() === 'warning' || message.type() === 'error') {
          this.console.push(`${Date.now()} ${message.type()}: ${message.text()}`);
        }
      });
      page.on('requestfailed', (request) => {
        const { pathname } = new URL(request.url());
        const why = request.failure()?.errorText ?? 'failed';
        this.console.push(`${Date.now()} request: ${request.method()} ${pathname} ${why}`);
        if (pathname.startsWith('/local/')) this.away.push(Date.now());
      });
      page.on('response', (response) => {
        const { pathname } = new URL(response.url());
        if (pathname.startsWith('/local/') && response.status() === 503) this.away.push(Date.now());
      });
      this.opened.push(Date.now());
      for (let attempt = 0; ; attempt += 1) {
        try {
          await page.goto(this.#url);
          return;
        } catch (error) {
          if (attempt >= 20 || page.isClosed()) throw error;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
    });
    return this.#queue;
  }

  /** Once the page asked for last is open. */
  settled(): Promise<void> {
    return this.#queue;
  }

  /** The player's phase on the page now: `data-player-phase`, or null. */
  async phase(): Promise<string | null> {
    const page = this.#page;
    if (page === null || page.isClosed()) return null;
    return page.getAttribute('html', 'data-player-phase', { timeout: 1_000 }).catch(() => null);
  }

  /** The browser goes too: a power cut. */
  async stop(): Promise<void> {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    await this.#queue.catch(() => undefined);
    await this.#context?.close().catch(() => undefined);
    this.#context = null;
    this.#page = null;
  }
}

// ---------------------------------------------------------------------------------------------
// A device.

interface Device {
  readonly rig: Rig;
  readonly host: FakeHost;
  readonly display: ApiDisplay;
  readonly kiosk: Kiosk;
  readonly launched: Launched[];
  /** Every launcher started on the device, for a failure's report (a power cut empties `launched`). */
  readonly journals: Launched[];
}

interface Release {
  readonly key: ReleaseKey;
  readonly dir: string;
}

async function powerOff(on: Device): Promise<void> {
  const launched = on.launched.splice(0);
  for (const each of launched) each.signal('SIGKILL');
  // The launcher's supervisors too: SIGKILL of the launcher leaves its child running.
  killSupervisors(on.rig.dir);
  await on.kiosk.stop();
  await Promise.all(launched.map((each) => each.exited));
}

/**
 * The rig of the launcher's tests, with a key set for the fake API's origin, a paired state, a
 * display the API knows (its publication: one picture), and a kiosk on the supervisor's origin.
 */
async function device(test: TestContext): Promise<Device> {
  const rig = await makeRig();
  const host = await startFakeHost();
  const [first, second] = rig.trust.rootKeys;
  if (first === undefined || second === undefined) throw new Error('makeTrust gives three roots');
  await writeFile(
    join(rig.trustDir, 'keyset.json'),
    signKeySet(
      keySetBody({ version: 1, keys: [{ key: rig.trust.releaseKey, environments: [api.origin] }] }),
      [first, second],
    ),
  );
  const displayId = randomUUID();
  const registration: RegistrationRecord = {
    registrationId: randomUUID(),
    orgId: randomUUID(),
    deviceToken: randomBytes(32).toString('base64url'),
    display: {
      id: displayId,
      name: 'lobby',
      canvas: { width: 1920, height: 1080 },
      contentRect: null,
    },
    pairedAt: '2026-11-14T00:00:00.000Z',
    revokedAt: null,
  };
  const store = await FileStateStore.open(join(rig.playerDir, STATE_DIR_NAME), {
    log: () => undefined,
  });
  await store.replaceRegistration(registration);
  await store.close();
  const display: ApiDisplay = {
    registration,
    manifest: {
      schemaVersion: 1,
      publicationId: randomUUID(),
      displayId,
      createdAt: '2026-12-01T00:00:00.000Z',
      canvas: { width: 1920, height: 1080 },
      contentRect: null,
      muted: true,
      assets: [
        {
          assetId: randomUUID(),
          mediaType: 'image/png',
          kind: 'image',
          bytes: PICTURE.length,
          sha256: createHash('sha256').update(PICTURE).digest('hex'),
          durationMs: 300,
          fit: 'contain',
          width: 64,
          height: 36,
        },
      ],
    },
    pointer: null,
    offsetMs: 0,
    heartbeats: [],
  };
  api.add(display);
  const made: Device = {
    rig,
    host,
    display,
    kiosk: new Kiosk(`http://127.0.0.1:${rig.port}/`, join(rig.dir, 'browser-restarted')),
    launched: [],
    journals: [],
  };
  // What the page said, what the API last heard and what the launcher and its supervisors wrote
  // (without the route log of each request that went well), for a failure's report.
  test.onTestFailed(() => {
    const journal = made.journals.flatMap((each) =>
      each.lines.filter((l) => l['event'] !== 'request' || Number(l['status']) >= 400),
    );
    console.error(
      [
        `the page:\n${made.kiosk.console.join('\n')}`,
        `the API heard: ${JSON.stringify(display.heartbeats.slice(-5))}`,
        `the journal:\n${journal.map((l) => JSON.stringify(l)).join('\n')}`,
      ].join('\n'),
    );
  });
  test.onTestFinished(async () => {
    await powerOff(made);
    await host.close();
    await rm(rig.dir, { recursive: true, force: true });
  });
  return made;
}

/** A release's files: the device bundle with its sequence, a supervisor, the file host's base. */
function releaseFiles(on: Device, sequence: number, supervisor: string): TestFiles {
  const files: Record<string, string | Uint8Array> = {};
  for (const [path, bytes] of Object.entries(bundleFiles)) files[`bundle/${path}`] = bytes;
  // The page's release, where the release builder writes it (withReleaseMeta of
  // scripts/player-release/build.ts, which an app may not import): before the page's <title>.
  const page = bundleFiles['index.html']?.toString('utf8') ?? '';
  const title = page.indexOf('<title>');
  if (title === -1) throw new Error('the device page has no <title>');
  files['bundle/index.html'] =
    `${page.slice(0, title)}<meta name="${RELEASE_META_NAME}" content="${sequence}" />${page.slice(title)}`;
  files['supervisor/main.js'] = supervisor;
  files['supervisor/package.json'] = '{"type":"module"}\n';
  files['supervisor/release-config.json'] = releaseConfigBytes(on.host.fileBase) ?? '';
  return files;
}

const manifestOf = (on: Device, files: TestFiles, sequence: number) =>
  releaseManifest(files, { sequence, minSequence: 1, environment: api.origin });

/** Release 12, the real supervisor, installed, current and confirmed. */
async function install12(on: Device): Promise<Release> {
  const files = releaseFiles(on, 12, supervisorJs);
  const tree = await writeReleaseTree(on.rig.releasesDir, {
    signers: [on.rig.trust.releaseKey],
    files,
    manifest: manifestOf(on, files, 12),
  });
  const key = { sequence: 12, manifestHash: tree.manifestHash };
  await writeState(on.rig, { current: key }, [key]);
  return { key, dir: tree.dir };
}

/**
 * Release 13 on the file host only, in the publish layout (release.json and each file under its
 * SHA-256), and named by the API's pointer: the device must download it.
 */
async function publish13(on: Device, supervisor: string): Promise<ReleaseKey> {
  const files = releaseFiles(on, 13, supervisor);
  const tree = await writeReleaseTree(join(on.rig.dir, 'built'), {
    signers: [on.rig.trust.releaseKey],
    files,
    manifest: manifestOf(on, files, 13),
  });
  const dir = on.host.pathOf(TEST_PRODUCT, '13');
  await mkdir(dir, { recursive: true });
  for (const content of Object.values(files)) {
    const bytes = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content);
    await writeFile(join(dir, createHash('sha256').update(bytes).digest('hex')), bytes);
  }
  await writeFile(join(dir, 'release.json'), tree.releaseFile);
  await rm(join(on.rig.dir, 'built'), { recursive: true });
  const key = { sequence: 13, manifestHash: tree.manifestHash };
  on.display.pointer = key;
  return key;
}

function start(on: Device): Launched {
  const launched = launch(on.rig, {
    limits: LIMITS,
    env: {
      TINNOX_LAUNCHER_ENVIRONMENT: api.origin,
      // As on the device: the command returns at once, and the browser restarts after it.
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: JSON.stringify([
        '/usr/bin/touch',
        join(on.rig.dir, 'browser-restarted'),
      ]),
    },
  });
  on.launched.push(launched);
  on.journals.push(launched);
  return launched;
}

/** The first line `match` accepts, with the time it was written; waits up to `ms`. */
async function line(
  launched: Launched,
  match: (line: Line) => boolean,
  what: string,
  ms = 60_000,
): Promise<{ readonly line: Line; readonly at: number }> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = launched.lines.find(match);
    if (found !== undefined) return { line: found, at: Date.parse(String(found['time'])) };
    if (Date.now() > deadline) {
      // The route log of every request is left out: it would bury the events.
      const events = launched.lines.filter(
        (l) => l['event'] !== 'request' || l['route'] === 'alive',
      );
      throw new Error(
        `no ${what} within ${ms} ms:\n${events.map((l) => JSON.stringify(l)).join('\n')}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function until<T>(
  read: () => T | null | Promise<T | null>,
  what: string,
  ms = 60_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** The first heartbeat at the API at or after `since` whose version `test` accepts. */
const heartbeat = (on: Device, since: number, test: (version: string) => boolean, what: string) =>
  until(
    () => on.display.heartbeats.find((h) => h.at >= since && test(h.version)) ?? null,
    `${what} (heard: ${JSON.stringify(on.display.heartbeats.slice(-3))})`,
  );

/** When the page the kiosk opened last shows the publication. */
async function playing(on: Device): Promise<number> {
  await on.kiosk.settled();
  return until(
    async () => ((await on.kiosk.phase()) === 'playing' ? Date.now() : null),
    'a page playing',
  );
}

/**
 * Release 12 runs, its page plays the publication, and release 13 waits on the file host. Then,
 * with no help from the test: the first check fetches the pointer, the download runs while the
 * page plays, and once 13 is staged the schedule asks for the trial inside the window (S1), the
 * supervisor exits and the launcher starts the trial. The page plays on through all of it, until
 * the first browser restart (the trial's, or the restored release's when the trial cannot start),
 * also while no supervisor answers it: `awayCalls` counts its calls that went unanswered or got a
 * 503 from S1 to that restart.
 */
async function runUpToTheSwitch(on: Device, supervisor13: string, expect: TestContext['expect']) {
  await install12(on);
  const r13 = await publish13(on, supervisor13);
  const launched = start(on);
  const started = await line(launched, event('watchdog_started'), 'release 12 running', 20_000);
  on.kiosk.watch();
  await on.kiosk.open();
  await playing(on);
  await heartbeat(on, 0, (v) => / r12$/.test(v), 'a heartbeat of release 12');

  const target = await line(launched, event('update_target', { sequence: 13 }), 'the pointer');
  // The page's phase every 100 ms from the pointer to the first browser restart.
  const phases: (string | null)[] = [];
  const sampled: string[] = [];
  for (;;) {
    if (on.kiosk.restarts.length > 0) break;
    const phase = await on.kiosk.phase();
    if (on.kiosk.restarts.length > 0) break;
    phases.push(phase);
    if (phase !== sampled.at(-1)?.split(' ')[1]) sampled.push(`${Date.now()} ${phase}`);
    if (Date.now() - target.at > 60_000) throw new Error('no browser restart after the pointer');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const staged = await line(launched, event('update_staged', { sequence: 13 }), 'the staging');
  const requested = await line(launched, event('update_requested', { sequence: 13 }), 'S1');
  const trial = await line(launched, event('trial_started', { sequence: 13 }), 'the trial');
  const restart = on.kiosk.restarts[0] ?? Infinity;
  const awayCalls = on.kiosk.away.filter((at) => at >= requested.at && at <= restart).length;
  // Downloaded in the background and switched with the old page on screen. The switch is asked
  // for the moment the release is staged (design 13.3), not at the next check inside the window,
  // so from the pointer to the first browser restart is a second or two, not the five and more
  // it was while the staged release waited for that check: a few samples, each one `playing`.
  expect(phases.length).toBeGreaterThan(3);
  expect(
    phases.filter((phase) => phase !== 'playing'),
    `the page's phase from ${target.at}: ${sampled.join(', ')}`,
  ).toEqual([]);
  // The download asked the file host for release 13 only, with no token.
  expect(on.host.fileRequests().every((r) => r.authorization === null)).toBe(true);
  expect(on.host.fileRequests().every((r) => r.path.startsWith(`/${TEST_PRODUCT}/13/`))).toBe(true);
  return { launched, r13, started, target, staged, requested, trial, awayCalls };
}

// ---------------------------------------------------------------------------------------------
// The short wait (design 13.4): the display's API time, and a trial cut short.

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** The waits of design 13.4, as `update_switch_held` gives them (`waitMs`). */
const SHORT_WAIT_MS = 30 * MINUTE_MS;
const LONG_WAIT_MS = 20 * 60 * MINUTE_MS;
/** Brisbane is UTC+10 all year. */
const BRISBANE_MS = 10 * 60 * MINUTE_MS;
/** 03:35 in Brisbane on the API's first night: after the hold around the nightly restart. */
const AFTER_THE_HOLD = Date.parse('2026-12-04T17:35:00.000Z');

/** The display's API time now: the file's, and the case's moves. */
const apiTimeOf = (on: Device): number => apiNow() + on.display.offsetMs;
const brisbane = (ms: number): string => new Date(ms + BRISBANE_MS).toISOString().slice(11, 19);

/**
 * Moves the display's API time forward to `to`. It must land inside the default window (02:00 to
 * 05:00) and outside the hold around the nightly restart (03:18 to 03:31), or the next step would
 * test them and not the spacing; a minute's margin before each, since the time runs on while the
 * case waits. Throws with the reason, and does not wait.
 */
function moveApiTime(on: Device, to: number): void {
  const now = apiTimeOf(on);
  const local = (to + BRISBANE_MS) % DAY_MS;
  const where = `from ${brisbane(now)} to ${brisbane(to)} (Brisbane)`;
  if (to <= now) throw new Error(`the move goes back, ${where}: that is attempt_reset`);
  if (local < 2 * 60 * MINUTE_MS || local >= (5 * 60 - 1) * MINUTE_MS) {
    throw new Error(`the move lands outside the window, ${where}`);
  }
  if (local >= (3 * 60 + 17) * MINUTE_MS && local < (3 * 60 + 31) * MINUTE_MS) {
    throw new Error(`the move lands in the hold around the nightly restart, ${where}`);
  }
  on.display.offsetMs += to - now;
}

type Cut = 'stop' | 'power';

/**
 * Cuts release 13's trial on `launched` and starts the device again: a stop (SIGTERM of the
 * launcher, which records `trial_stopped` itself) or a power cut (SIGKILL of everything; the next
 * launcher finds the trial and records `trial_cut_off`). Returns the new launcher once release 12
 * runs again.
 */
async function cutTheTrial(on: Device, launched: Launched, how: Cut): Promise<Launched> {
  if (how === 'stop') {
    launched.signal('SIGTERM');
    await line(launched, event('trial_stopped', { sequence: 13 }), 'the stop', 20_000);
    const { code } = await launched.exited;
    if (code !== 0) throw new Error(`the stopped launcher exited with ${code}`);
  } else {
    // The trial's page is open when the power goes (a kiosk stopped in the middle of opening a
    // page would not open the next).
    await on.kiosk.settled();
    await powerOff(on);
    await launched.exited;
  }
  const again = start(on);
  if (how === 'power') {
    await line(again, event('trial_cut_off', { sequence: 13 }), 'the cut-off', 20_000);
  }
  await line(again, event('watchdog_started'), 'release 12 again', 20_000);
  if (how === 'power') {
    // The kiosk starts with the device.
    on.kiosk.watch();
    await on.kiosk.open();
  }
  return again;
}

/** Release 13's deferrals and the launcher's last result, from the selection. */
async function afterTheCut(on: Device): Promise<{ deferrals?: number; last?: string }> {
  const selection = (await readSelection(on.rig.updateDir)).selection;
  const deferrals = selection?.counts.find((c) => c.release.sequence === 13)?.deferrals;
  const last = selection?.last;
  return {
    ...(deferrals === undefined ? {} : { deferrals }),
    ...(last === null || last === undefined ? {} : { last: `${last.result} ${last.sequence}` }),
  };
}

/**
 * Design 13.4's process test: release 13's first trial is cut, 12 holds on the short wait, the
 * display's API time moves on 30 minutes and 13 is asked for again; that trial is cut too, and the
 * wait is 20 hours: no request at 03:35 (four checks), one a day on.
 */
async function theShortWait(test: TestContext, how: Cut): Promise<void> {
  const { expect, annotate } = test;
  const ended = how === 'stop' ? 'stopped' : 'cut_off';
  const on = await device(test);
  const began = Date.now();
  const { launched } = await runUpToTheSwitch(on, supervisorJs, expect);
  const switched = Date.now();

  // The first cut: a deferral, and the short wait.
  const again = await cutTheTrial(on, launched, how);
  const first = await line(
    again,
    event('update_switch_held', { reason: 'spacing' }),
    'the spacing after the first cut',
    30_000,
  );
  expect(await afterTheCut(on)).toEqual({ deferrals: 1, last: `${ended} 13` });
  const heldShort = Date.now();
  // The display's API time moves on the short wait: 13 is asked for again at the next check.
  moveApiTime(on, apiTimeOf(on) + SHORT_WAIT_MS);
  await line(
    again,
    event('update_requested', { sequence: 13 }),
    'the request after the short wait',
    30_000,
  );
  expect(first.line['waitMs']).toBe(SHORT_WAIT_MS);
  await line(again, event('trial_started', { sequence: 13 }), 'the second trial', 20_000);
  // Cut, as the first, once the trial's supervisor has restarted the browser.
  await until(
    () => on.kiosk.restarts.find((at) => at >= heldShort) ?? null,
    "the second trial's browser restart",
    20_000,
  );
  const retried = Date.now();

  // The second cut: the cap. 20 hours, whatever the API's time does short of that.
  const third = await cutTheTrial(on, again, how);
  const second = await line(
    third,
    event('update_switch_held', { reason: 'spacing' }),
    'the spacing after the second cut',
    30_000,
  );
  expect(second.line['waitMs']).toBe(LONG_WAIT_MS);
  expect(await afterTheCut(on)).toEqual({ deferrals: 2, last: `${ended} 13` });
  const heldLong = Date.now();
  moveApiTime(on, AFTER_THE_HOLD);
  await new Promise((resolve) => setTimeout(resolve, 20_000));
  expect(third.indexOf(event('update_requested'))).toBe(-1);
  // A day on (02:30 and the time the file has run, the next night): the 20 hours have passed.
  moveApiTime(on, apiNow() + DAY_MS);
  await line(third, event('update_requested', { sequence: 13 }), 'the request a day on', 30_000);
  const done = Date.now();
  await annotate(
    JSON.stringify({
      upToTheSwitchMs: switched - began,
      firstCutToShortHoldMs: heldShort - switched,
      shortHoldToSecondTrialMs: retried - heldShort,
      secondCutToLongHoldMs: heldLong - retried,
      longHoldToRequestMs: done - heldLong,
      totalMs: done - began,
    }),
  );
}

// ---------------------------------------------------------------------------------------------

describe(
  'an update in the device build, in headless Chromium',
  { timeout: 170_000, concurrent: true },
  () => {
    it('UPD-02: downloads while the page plays, switches in the window, restarts the browser, and the new page confirms the trial', async (test) => {
      const { expect, annotate } = test;
      const on = await device(test);
      const { launched, r13, started, target, staged, requested, trial, awayCalls } =
        await runUpToTheSwitch(on, supervisorJs, expect);
      const restart = await until(() => on.kiosk.restarts.at(-1) ?? null, 'a browser restart');
      const newPlaying = await playing(on);

      await line(
        launched,
        event('update_verdict', { judge: 'trial', result: 'confirmed' }),
        'the verdict',
        90_000,
      );
      const confirmed = await line(
        launched,
        event('trial_confirmed', { sequence: 13 }),
        'the confirmation',
      );
      expect((await readSelection(on.rig.updateDir)).selection?.current).toEqual(r13);
      expect(launched.indexOf(event('update_judge_answered', { answer: 'pointer' }))).not.toBe(-1);
      expect(launched.indexOf(event('update_judge_file_host', { check: 'verified' }))).not.toBe(-1);
      // The new page's heartbeat names the new release, with no result after it.
      await heartbeat(on, restart, (v) => / r13$/.test(v), 'a heartbeat of release 13');

      const timings = {
        firstCheckAfterStartMs: target.at - started.at,
        downloadMs: staged.at - target.at,
        stagedToRequestMs: requested.at - staged.at,
        requestToTrialMs: trial.at - requested.at,
        browserRestartToPlayingMs: newPlaying - restart,
        trialToConfirmedMs: confirmed.at - trial.at,
        awayCalls,
      };
      await annotate(JSON.stringify(timings));
      // The test schedule: the first check 10 s after the start. The switch is asked for when the
      // release is staged, well inside the 5 s to the next check in the window (design 13.3).
      expect(timings.firstCheckAfterStartMs).toBeGreaterThanOrEqual(9_000);
      expect(timings.stagedToRequestMs).toBeLessThan(4_000);
    });

    it('UPD-03: a release whose supervisor crashes at start is rolled back, the restored release reports it (f13) and marks it bad', async (test) => {
      const { expect, annotate } = test;
      const on = await device(test);
      const { launched, trial, awayCalls } = await runUpToTheSwitch(
        on,
        "throw new Error('this release fails at its start');\n",
        expect,
      );
      // The page played on while no supervisor answered it (the trial's crash and the restore).
      expect(awayCalls).toBeGreaterThan(0);
      const failed = await line(
        launched,
        event('trial_failed', { sequence: 13, reason: 'exited' }),
        'the rollback',
      );
      // The restored release restarts the browser; its page reports the result in its heartbeat.
      const restart = await until(
        () => on.kiosk.restarts.find((at) => at >= failed.at - 1_000) ?? null,
        "the restored release's browser restart",
      );
      const reported = await heartbeat(
        on,
        restart,
        (v) => / r12 f13$/.test(v),
        'the version string',
      );
      await annotate(
        JSON.stringify({
          trialToRollbackMs: failed.at - trial.at,
          trialToReportedMs: reported.at - trial.at,
          awayCalls,
        }),
      );
      expect(reported.version).toMatch(/^player-device\/[0-9.]+ r12 f13$/);
      await line(
        launched,
        event('update_verdict', { judge: 'restored', result: 'confirmed' }),
        'the restored verdict',
        90_000,
      );
      const bad = await line(
        launched,
        event('release_marked_bad', { sequence: 13 }),
        'release 13 marked bad',
      );
      await annotate(JSON.stringify({ trialToMarkedBadMs: bad.at - trial.at }));
      expect((await readMarks(on.rig.updateDir)).marks?.bad.map((b) => b.sequence)).toEqual([13]);
      // Restored and reported well inside UPD-03's two minutes.
      expect(reported.at - trial.at).toBeLessThan(120_000);
    });

    it('UPD-04: a power cut in the trial is a deferral, and the page reports it (i13)', async (test) => {
      const { expect, annotate } = test;
      const on = await device(test);
      const { launched } = await runUpToTheSwitch(on, supervisorJs, expect);
      // The trial's page is up when the power goes.
      await until(() => on.kiosk.restarts.at(-1) ?? null, "the trial's browser restart");
      await playing(on);
      await powerOff(on);
      await launched.exited;

      // The device starts again: the launcher finds the trial with no stop signal.
      const again = start(on);
      await line(again, event('trial_cut_off', { sequence: 13 }), 'the cut-off', 20_000);
      await line(again, event('watchdog_started'), 'release 12 again', 20_000);
      const booted = Date.now();
      await on.kiosk.open();
      on.kiosk.watch();
      await playing(on);
      const reported = await heartbeat(
        on,
        booted,
        (v) => / r12 i13$/.test(v),
        'the version string',
      );
      expect(reported.version).toMatch(/^player-device\/[0-9.]+ r12 i13$/);
      await annotate(JSON.stringify({ bootToReportedMs: reported.at - booted }));
      const selection = (await readSelection(on.rig.updateDir)).selection;
      expect(selection?.current?.sequence).toBe(12);
      expect(selection?.counts.find((c) => c.release.sequence === 13)?.deferrals).toBe(1);
      expect((await readMarks(on.rig.updateDir)).marks?.bad).toEqual([]);
      // 13 still waits, on the spacing: the API's time has not moved the short wait (design 13.4)
      // since the attempt, so no second trial. The cases below move it.
      await line(again, event('update_switch_held', { reason: 'spacing' }), 'the spacing', 60_000);
      expect(again.indexOf(event('update_requested'))).toBe(-1);
    });

    // Measured on a laptop with the five cases at once (11 December 2026): 60 s to 67 s a case,
    // two thirds of it the schedule's own fixed times (two first checks of 10 s, checks 5 s
    // apart, the 20 s with no request). Twice the longest, about.
    const SHORT_WAIT_CASE_MS = 120_000;

    it(
      'CMS-83: a trial stopped (SIGTERM) for the first time is asked for again after 30 minutes, a second stop waits 20 hours',
      { timeout: SHORT_WAIT_CASE_MS },
      async (test) => {
        await theShortWait(test, 'stop');
      },
    );

    it(
      'CMS-83: a trial cut off by the power for the first time is asked for again after 30 minutes, a second cut waits 20 hours',
      { timeout: SHORT_WAIT_CASE_MS },
      async (test) => {
        await theShortWait(test, 'power');
      },
    );
  },
);

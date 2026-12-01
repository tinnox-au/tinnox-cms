/**
 * The Linux device player end to end (docs/linux-player-build-plan.md, step 9): the device build
 * of the player, served by a real supervisor process on its loopback origin (DEVICE_URL), which
 * keeps the pairing, the publication and the media in a data directory of this run. The API takes
 * that origin as PLAYER_DEVICE_ORIGIN (support/stack.ts). The screen pairs, a publication plays,
 * and then the supervisor and the browser stop and start again with the API unreachable, as after
 * a power cut with no network: the screen must come back paired and playing from the supervisor's
 * files alone, in a browser profile that holds nothing.
 *
 * The browser profile of each start is a fresh context, as the device deletes its profile at
 * every start (plan section 2.2). The API is started again at the end, for the specs after this.
 *
 * What this does not prove: the media is one small image, so how a video of several hundred
 * megabytes, read whole through the loopback interface, behaves is measured by T4 on the Pi (plan
 * section 6); and the supervisor stops gracefully (SIGTERM), so durability after a power cut is
 * also T4's.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { encodePng } from '../support/png.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import {
  buildDevicePlayer,
  deviceHealth,
  startSupervisor,
  type RunningSupervisor,
} from './support/device.ts';
import type { MediaItem } from './support/operator.ts';
import { expectPhase, observePlayback, pairingCode, waitForLayer } from './support/player.ts';
import { cspViolations, watchCspViolations } from './support/portal.ts';
import { API_URL, DEVICE_URL, startApi, stopApi } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);

let operator: OperatorSession;
let dataDir = '';
let supervisor: RunningSupervisor | null = null;
let playerContext: BrowserContext | null = null;
let player: Page;
let image: MediaItem;
let displayId = '';
let publicationId = '';

async function apiAnswers(): Promise<boolean> {
  try {
    await fetch(`${API_URL}/healthz`, { signal: AbortSignal.timeout(1_000) });
    return true;
  } catch {
    return false;
  }
}

/** A fresh browser profile on the device's page, as at every start of the device. */
async function openDevicePage(browser: Browser): Promise<void> {
  playerContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  player = await playerContext.newPage();
  await watchCspViolations(player);
  await player.goto(`${DEVICE_URL}/`);
}

/** What the page keeps in the browser: nothing, on the device. */
function browserStorage(page: Page): Promise<{
  databases: string[];
  caches: string[];
  workers: number;
}> {
  return page.evaluate(async () => ({
    databases: (await indexedDB.databases()).map((database) => database.name ?? ''),
    caches: await caches.keys(),
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
}

/** The supervisor's media files: each store's directory and the files in it. */
function mediaFiles(): Record<string, string[]> {
  const media = join(dataDir, 'media');
  return Object.fromEntries(
    readdirSync(media).map((store) => [store, readdirSync(join(media, store)).sort()]),
  );
}

async function expectDiagnostics(label: string, expected: RegExp): Promise<void> {
  const panel = player.getByTestId('diagnostics');
  await player.keyboard.press('d');
  await expect(panel).toBeVisible();
  await expect(panel.locator(`dt:text-is("${label}") + dd`)).toHaveText(expected);
  await player.keyboard.press('d');
  await expect(panel).toBeHidden();
}

test.beforeAll(async ({ browser }) => {
  buildDevicePlayer();
  dataDir = mkdtempSync(join(tmpdir(), 'tinnox-e2e-device-'));
  supervisor = await startSupervisor(dataDir);
  operator = await operatorSession(browser, 'operator');
  // Unique bytes per run, so no store can already hold them.
  const tint = createHash('sha256').update(runId).digest();
  const png = encodePng(320, 180, (x, y) => [tint[0] ?? 0, (x ^ y) & 0xff, tint[1] ?? 0]);
  image = await operator.api.uploadReady(`ZZ device ${runId}.png`, 'image/png', png);
  const display = await operator.api.createDisplay({
    name: `ZZ device ${runId}`,
    canvas: { width: 1920, height: 1080 },
  });
  displayId = display.id;
});

test.afterAll(async () => {
  await playerContext?.close();
  await supervisor?.stop();
  // The specs after this one need the API.
  if (!(await apiAnswers())) await startApi();
  await operator.context.close();
  if (dataDir !== '') rmSync(dataDir, { recursive: true, force: true });
});

test('the device build pairs, plays a publication from the supervisor and keeps nothing in the browser', async ({
  browser,
}) => {
  await openDevicePage(browser);
  expect((await operator.api.claim(displayId, await pairingCode(player))).status()).toBe(200);
  await expectPhase(player, 'idle');

  const { id: playlistId } = await operator.api.createPlaylist(`ZZ device ${runId}`);
  await operator.api.savePlaylist(playlistId, `ZZ device ${runId}`, [
    { mediaId: image.id, durationMs: 3_000, fit: null },
  ]);
  publicationId = (await operator.api.publish(playlistId, displayId)).publicationId;
  await waitForLayer(player, 'the published image', (info) => info.assetId === image.id, 90_000);
  await expectPhase(player, 'playing');

  // The API heard the device: its heartbeats arrive from the loopback origin.
  await operator.api.waitForStatus(
    displayId,
    'the device playing the publication',
    (view) =>
      view.active?.publicationId === publicationId &&
      view.downloaded?.publicationId === publicationId &&
      view.playerState === 'playing',
  );
  await expectDiagnostics('Build', /^player-device\//);
  await expectDiagnostics('Persistent storage', /^files of the device/);

  // Everything durable is the supervisor's: no database, no cache, no service worker.
  expect(await browserStorage(player)).toEqual({ databases: [], caches: [], workers: 0 });
  const files = mediaFiles();
  expect(Object.keys(files)).toHaveLength(1);
  expect(Object.values(files)[0]).toEqual([`${image.sha256 ?? 'unknown'}.png`]);
  expect(readdirSync(join(dataDir, 'state'))).toContain('state.json');

  // The page reports that it is alive, with its phase, and the supervisor shows it.
  await expect
    .poll(async () => (await deviceHealth())?.alive?.state, { timeout: 30_000 })
    .toBe('playing');
  expect(await cspViolations(player)).toEqual([]);
});

test('after the supervisor and the browser restart with the API unreachable, the screen is still paired and playing', async ({
  browser,
}) => {
  await playerContext?.close();
  playerContext = null;
  await supervisor?.stop();
  supervisor = null;
  await stopApi();
  expect(await apiAnswers()).toBe(false);

  supervisor = await startSupervisor(dataDir);
  await openDevicePage(browser);
  // Nothing came from the old profile: this context is new.
  await waitForLayer(player, 'the published image from the device', (info) => {
    return info.assetId === image.id;
  });
  await expectPhase(player, 'playing');
  const watched = await observePlayback(player, 5_000);
  expect(watched.sequence).toEqual([image.id]);
  expect(watched.blankSamples, `blank samples of ${watched.samples}`).toBe(0);
  // Still the same registration: the pairing survived in the supervisor's state file.
  expect(await player.getByTestId('pairing-code').count()).toBe(0);
  expect(await browserStorage(player)).toEqual({ databases: [], caches: [], workers: 0 });
  expect(await apiAnswers()).toBe(false);
  await expect
    .poll(async () => (await deviceHealth())?.alive?.state, { timeout: 30_000 })
    .toBe('playing');
  expect(await cspViolations(player)).toEqual([]);
});

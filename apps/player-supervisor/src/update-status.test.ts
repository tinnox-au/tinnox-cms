// GET /local/update/status (update-status.ts) and the facts updater.ts gives it: behind every
// refusal of the guard, read-only, codes and numbers only, an answer for each mode of the updater;
// and the launcher's last result copied into update.log once per result
// (docs/linux-player-update-design.md, sections 4 and 7.4).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IMAGE_FEATURE_SKIP_REASONS,
  UPDATE_STATUS_PATH,
  type DOWNLOAD_PHASES,
  type DOWNLOAD_RESULTS,
  type LAST_RESULTS,
  type SCHEDULE_STATES,
  UpdateStatusResponseSchema,
  type UpdateStatusResponse,
} from '@tinnox/player-state/update-route';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { startSupervisorServer, type RunningSupervisor } from './server.ts';
import { sameOriginHeaders } from './state-client.test-support.ts';
import { captureLog } from './state.test-support.ts';
import { request, type RawResponse } from './test-http.test-support.ts';
import {
  SKIP_REASONS,
  type DownloadPhase,
  type DownloadStatus,
  type RefusedReason,
  type UpdateResultCode,
} from './update/download.ts';
import { releaseManifest, signRelease } from './update/release.test-support.ts';
import type { ScheduleStatus } from './update/schedule.ts';
import { writeSelection } from './update/selection-files.ts';
import { EMPTY_SELECTION, type ResultCode, type Selection } from './update/selection.ts';
import {
  buildUpdateStatus,
  updateStatusRoute,
  type UpdateProgress,
  type UpdateStatusSource,
} from './update-status.ts';
import {
  copyLastResultToLog,
  LAST_COPIED_FILE,
  readLastResult,
  readReleaseVersion,
  readUpdateEnvironment,
  updaterModeOf,
} from './updater.ts';

const HASH = 'c'.repeat(64);
const made: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const OFF: UpdateStatusSource = {
  updater: 'no_launcher',
  release: { sequence: null, version: null },
  readLast: async () => null,
  progress: () => null,
};

const DOWNLOAD: DownloadStatus = {
  phase: 'waiting',
  target: { sequence: 14, manifestHash: HASH },
  retryAt: 12_345,
  last: { result: 'staged', sequence: 14, reason: 'install' },
};

const SCHEDULE: ScheduleStatus = {
  state: 'outside_window',
  zone: 'Australia/Sydney',
  window: { start: '02:00', end: '05:00' },
};

const PROGRESS: UpdateProgress = {
  download: DOWNLOAD,
  waiting: {
    key: { sequence: 14, manifestHash: HASH },
    dir: '/data/releases/14-cccccccccccc',
    repair: false,
  },
  schedule: SCHEDULE,
};

describe('the status codes', () => {
  it('are the same lists in the supervisor and the shared schema (checked by typecheck)', () => {
    // update-status.ts fails to compile on a supervisor code the schema lacks; this fails on a
    // schema code the supervisor never gives.
    expectTypeOf<(typeof LAST_RESULTS)[number]>().toEqualTypeOf<ResultCode>();
    expectTypeOf<(typeof DOWNLOAD_PHASES)[number]>().toEqualTypeOf<DownloadPhase>();
    expectTypeOf<(typeof DOWNLOAD_RESULTS)[number]>().toEqualTypeOf<UpdateResultCode>();
    expectTypeOf<(typeof SCHEDULE_STATES)[number]>().toEqualTypeOf<ScheduleStatus['state']>();
  });

  it('names a skip for the image’s features as the page reads it (design 17.7)', () => {
    // The page tells a skip by these two reasons: one the downloader gave under another name
    // would never reach the heartbeat's version string.
    expect([...SKIP_REASONS]).toEqual([...IMAGE_FEATURE_SKIP_REASONS]);
    expect(IMAGE_FEATURE_SKIP_REASONS).toEqual(['image_feature', 'image_features_invalid']);
    // Every refusal of the decide step that is about the image's features is in the list.
    expectTypeOf<Extract<RefusedReason, `image_${string}`>>().toEqualTypeOf<
      (typeof SKIP_REASONS)[number]
    >();
  });
});

describe('the status answer', () => {
  it('says only that the updater is off when no launcher started the supervisor', () => {
    expect(buildUpdateStatus(OFF, null, null)).toEqual({
      updater: 'no_launcher',
      release: { sequence: null, version: null },
      last: null,
      download: null,
      waiting: null,
      schedule: null,
    });
  });

  it('gives the release, the last result, the download, the waiting release and the schedule', () => {
    const status = buildUpdateStatus(
      { updater: 'on', release: { sequence: 13, version: '0.5.0' } },
      { result: 'failed', sequence: 14, reason: 'no_reports' },
      PROGRESS,
    );
    expect(status).toEqual({
      updater: 'on',
      release: { sequence: 13, version: '0.5.0' },
      last: { result: 'failed', sequence: 14 },
      download: {
        phase: 'waiting',
        sequence: 14,
        last: { result: 'staged', sequence: 14, reason: 'install' },
      },
      waiting: { sequence: 14, repair: false },
      schedule: SCHEDULE,
    });
    expect(UpdateStatusResponseSchema.parse(status)).toEqual(status);
    // Codes and numbers: no directory, no manifest hash, no clock of the process.
    const text = JSON.stringify(status);
    expect(text).not.toContain('/data');
    expect(text).not.toContain(HASH.slice(0, 12));
    expect(text).not.toContain('12345');
  });

  it.each(SKIP_REASONS)(
    'a skip (%s) is a refused download with its reason, and never the feature’s name',
    (reason) => {
      const status = buildUpdateStatus(
        { updater: 'on', release: { sequence: 13, version: '0.5.0' } },
        null,
        {
          download: {
            phase: 'refused',
            target: { sequence: 14, manifestHash: HASH },
            retryAt: null,
            last: { result: 'refused', sequence: 14, reason },
          },
          waiting: null,
          schedule: { ...SCHEDULE, state: 'nothing_waiting' },
        },
      );
      expect(status.download).toEqual({
        phase: 'refused',
        sequence: 14,
        last: { result: 'refused', sequence: 14, reason },
      });
      expect(status.waiting).toBeNull();
      // The schema of every release's page takes it as it is: no new field.
      expect(UpdateStatusResponseSchema.parse(status)).toEqual(status);
    },
  );

  it('answers a reason that is not a short code as `other`, and a zone that is not a name as none', () => {
    const status = buildUpdateStatus(
      { updater: 'on', release: { sequence: 13, version: null } },
      null,
      {
        download: {
          ...DOWNLOAD,
          // Not a reason the downloader can give: the route holds its own line all the same.
          last: { result: 'failed', sequence: 14, reason: 'https://files.example.test/x' as never },
        },
        waiting: null,
        schedule: { ...SCHEDULE, zone: '../../etc/localtime' },
      },
    );
    expect(status.download?.last?.reason).toBe('other');
    expect(status.schedule?.zone).toBeNull();
    expect(UpdateStatusResponseSchema.safeParse(status).success).toBe(true);
  });

  it('refuses in the shared schema any other field, a path in a reason, or a sequence out of range', () => {
    const valid: UpdateStatusResponse = buildUpdateStatus(
      { updater: 'repair', release: { sequence: null, version: null } },
      { result: 'demoted', sequence: 14, reason: null },
      PROGRESS,
    );
    const parse = (value: unknown) => UpdateStatusResponseSchema.safeParse(value).success;
    expect(parse(valid)).toBe(true);
    expect(parse({ ...valid, token: 'x' })).toBe(false);
    expect(parse({ ...valid, release: { sequence: 0, version: null } })).toBe(false);
    expect(parse({ ...valid, last: { result: 'failed', sequence: 14, reason: 'x' } })).toBe(false);
    expect(parse({ ...valid, last: { result: 'unknown', sequence: 14 } })).toBe(false);
    expect(
      parse({
        ...valid,
        download: { ...valid.download, last: { result: 'failed', sequence: 1, reason: '/data' } },
      }),
    ).toBe(false);
    expect(parse({ ...valid, waiting: { sequence: 14, repair: false, dir: '/data' } })).toBe(false);
  });
});

describe('GET /local/update/status', () => {
  let bundleDir: string;
  let server: RunningSupervisor | null = null;
  let source: UpdateStatusSource;

  beforeEach(async () => {
    bundleDir = await tempDir('supervisor-status-');
    source = OFF;
  });

  afterEach(async () => {
    await server?.close();
    server = null;
  });

  async function listen(): Promise<number> {
    const captured = captureLog();
    server = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir,
      log: captured.log,
      // The route reads the source at each request, as main.ts gives it.
      routes: [
        updateStatusRoute({
          get updater() {
            return source.updater;
          },
          get release() {
            return source.release;
          },
          readLast: () => source.readLast(),
          progress: () => source.progress(),
        }),
      ],
      closeGraceMs: 100,
    });
    return server.port;
  }

  const get = (port: number, headers = sameOriginHeaders(port)): Promise<RawResponse> =>
    request(port, { target: UPDATE_STATUS_PATH, headers });

  it('answers the page with the status, read-only', async () => {
    const port = await listen();
    const answer = await get(port);
    expect(answer.status).toBe(200);
    expect(UpdateStatusResponseSchema.parse(JSON.parse(answer.body))).toEqual(
      buildUpdateStatus(OFF, null, null),
    );
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const refused = await request(port, {
        method,
        target: UPDATE_STATUS_PATH,
        headers: sameOriginHeaders(port),
      });
      expect(refused.status, method).toBe(405);
    }
    const withBody = await request(port, {
      target: UPDATE_STATUS_PATH,
      headers: sameOriginHeaders(port),
      body: '{}',
    });
    expect(withBody.status).toBe(413);
  });

  it('refuses a request without the local header, of another origin or site, or for another host', async () => {
    const port = await listen();
    const without = sameOriginHeaders(port).filter(([name]) => name !== 'X-Tinnox-Local');
    expect((await get(port, without)).status).toBe(403);
    const otherOrigin = sameOriginHeaders(port).map(([name, value]): [string, string] =>
      name === 'Origin' ? [name, 'http://evil.example'] : [name, value],
    );
    expect((await get(port, otherOrigin)).status).toBe(403);
    const otherSite = sameOriginHeaders(port).map(([name, value]): [string, string] =>
      name === 'Sec-Fetch-Site' ? [name, 'cross-site'] : [name, value],
    );
    expect((await get(port, otherSite)).status).toBe(403);
    const otherHost = sameOriginHeaders(port).map(([name, value]): [string, string] =>
      name === 'Host' ? [name, `evil.example:${port}`] : [name, value],
    );
    expect((await get(port, otherHost)).status).toBe(421);
    const preflight = await request(port, {
      method: 'OPTIONS',
      target: UPDATE_STATUS_PATH,
      headers: sameOriginHeaders(port),
    });
    expect(preflight.status).toBe(405);
  });

  it('answers the last result as the launcher writes it, at each request', async () => {
    const updateDir = await tempDir('supervisor-status-update-');
    source = {
      updater: 'on',
      release: { sequence: 13, version: '0.5.0' },
      readLast: () => readLastResult(updateDir),
      progress: () => PROGRESS,
    };
    const port = await listen();
    const read = async () => UpdateStatusResponseSchema.parse(JSON.parse((await get(port)).body));
    expect((await read()).last).toBeNull();
    await writeSelection(updateDir, {
      ...EMPTY_SELECTION,
      last: { result: 'confirmed', sequence: 13, reason: null },
    });
    expect((await read()).last).toEqual({ result: 'confirmed', sequence: 13 });
    // A selection that cannot be read: 503, so the page keeps its version string (an answer
    // without `last` would drop the result's letter). Nothing of the file is in the answer.
    await writeFile(join(updateDir, 'selection.json'), 'damaged');
    await rm(join(updateDir, 'selection.json.previous'), { force: true });
    const unreadable = await get(port);
    expect(unreadable.status).toBe(503);
    expect(JSON.parse(unreadable.body)).toEqual({ error: 'selection_unreadable' });
    // Read again once the launcher writes it.
    await writeSelection(updateDir, {
      ...EMPTY_SELECTION,
      last: { result: 'failed', sequence: 14, reason: 'reports' },
    });
    expect((await read()).last).toEqual({ result: 'failed', sequence: 14 });
  });

  it('reads no result, and no fault, where there is no selection at all (no launcher)', async () => {
    const updateDir = await tempDir('supervisor-status-none-');
    expect(await readLastResult(updateDir)).toBeNull();
    expect(await readLastResult(join(updateDir, 'missing'))).toBeNull();
  });

  it('answers in repair mode, with the repair download once it runs', async () => {
    let progress: UpdateProgress | null = null;
    source = {
      updater: 'repair',
      release: { sequence: null, version: null },
      readLast: async () => ({ result: 'demoted', sequence: 14, reason: null }),
      progress: () => progress,
    };
    const port = await listen();
    expect(JSON.parse((await get(port)).body)).toMatchObject({
      updater: 'repair',
      last: { result: 'demoted', sequence: 14 },
      download: null,
    });
    progress = {
      download: { ...DOWNLOAD, phase: 'working', last: null },
      waiting: null,
      schedule: null,
    };
    expect(JSON.parse((await get(port)).body)).toMatchObject({
      updater: 'repair',
      download: { phase: 'working', sequence: 14, last: null },
      schedule: null,
    });
  });

  it('answers 500 when its own answer would not fit the schema, and says nothing of it', async () => {
    source = { ...OFF, release: { sequence: 13, version: 'not a version' } };
    const port = await listen();
    const answer = await get(port);
    expect(answer.status).toBe(500);
    expect(answer.body).not.toContain('not a version');
  });
});

describe('the facts the updater gives the route', () => {
  it('names the mode of the updater', () => {
    expect(updaterModeOf({ kind: 'off', reason: 'no_launcher' }, null)).toBe('no_launcher');
    expect(updaterModeOf({ kind: 'off', reason: 'setting', name: 'X' }, null)).toBe(
      'setting_refused',
    );
    const on = readUpdateEnvironment({
      TINNOX_RELEASE_ID: `13-${HASH.slice(0, 12)}`,
      TINNOX_RELEASE_SEQUENCE: '13',
      TINNOX_RELEASE_MANIFEST_HASH: HASH,
      TINNOX_UPDATE_DIR: '/data/update',
      TINNOX_UPDATE_RELEASES_DIR: '/data/releases',
      TINNOX_UPDATE_TRUST_DIR: '/opt/tinnox/trust',
      TINNOX_UPDATE_PRODUCT: 'player-device-linux',
      TINNOX_UPDATE_ENVIRONMENT: 'https://api.example.test',
      TINNOX_UPDATE_JUDGE: 'none',
      TINNOX_UPDATE_REPAIR: '0',
      TINNOX_UPDATE_HEALTHY_WITHIN_MS: '100000',
      TINNOX_UPDATE_TEST_LIMITS: '0',
    });
    expect(on.kind).toBe('on');
    expect(updaterModeOf(on, null)).toBe('no_file_host');
    expect(updaterModeOf(on, 'https://files.example.test')).toBe('on');
    if (on.kind !== 'on') throw new Error('unreachable');
    expect(updaterModeOf({ kind: 'on', settings: { ...on.settings, repair: true } }, null)).toBe(
      'repair',
    );
  });

  it('reads the running release’s version from its release.json, for its own sequence only', async () => {
    const releaseDir = await tempDir('supervisor-status-release-');
    expect(await readReleaseVersion(releaseDir, { sequence: 12, manifestHash: HASH })).toBeNull();
    await writeFile(join(releaseDir, 'release.json'), signRelease(releaseManifest(), []));
    expect(await readReleaseVersion(releaseDir, { sequence: 12, manifestHash: HASH })).toBe(
      '0.5.0',
    );
    expect(await readReleaseVersion(releaseDir, { sequence: 13, manifestHash: HASH })).toBeNull();
    expect(await readReleaseVersion(releaseDir, null)).toBeNull();
    await writeFile(join(releaseDir, 'release.json'), 'damaged\n');
    expect(await readReleaseVersion(releaseDir, { sequence: 12, manifestHash: HASH })).toBeNull();
  });
});

describe('the last result in update.log', () => {
  let updateDir: string;
  let logDir: string;
  let lines: { event: string; fields: Record<string, unknown> }[];

  beforeEach(async () => {
    updateDir = await tempDir('supervisor-last-update-');
    logDir = await tempDir('supervisor-last-log-');
    lines = [];
  });

  const copy = (dir = logDir) =>
    copyLastResultToLog({
      updateDir,
      logDir: dir,
      record: (event, fields = {}) => lines.push({ event, fields }),
    });

  const withLast = (selection: Partial<Selection>): Promise<void> =>
    writeSelection(updateDir, { ...EMPTY_SELECTION, ...selection });

  it('copies nothing when there is no result, or no selection', async () => {
    await copy();
    await withLast({});
    await copy();
    expect(lines).toEqual([]);
  });

  it('copies each result once, however often the supervisor starts', async () => {
    await withLast({ last: { result: 'failed', sequence: 14, reason: 'no_reports' } });
    await copy();
    await copy();
    await copy();
    expect(lines).toEqual([
      {
        event: 'update_last_result',
        fields: { result: 'failed', sequence: 14, reason: 'no_reports' },
      },
    ]);
    expect(await readFile(join(logDir, LAST_COPIED_FILE), 'utf8')).not.toContain('/');
    await withLast({ last: { result: 'confirmed', sequence: 15, reason: null } });
    await copy();
    await copy();
    expect(lines.map((line) => line.fields)).toEqual([
      { result: 'failed', sequence: 14, reason: 'no_reports' },
      { result: 'confirmed', sequence: 15, reason: null },
    ]);
  });

  it('copies a second cut-off trial of the same release, told apart by its deferrals', async () => {
    const key = { sequence: 14, manifestHash: HASH };
    const last = { result: 'cut_off', sequence: 14, reason: null } as const;
    await withLast({
      last,
      counts: [{ release: key, deferrals: 1, stops: 0, demotions: 0, deviceDemotions: 0 }],
    });
    await copy();
    await copy();
    await withLast({
      last,
      counts: [{ release: key, deferrals: 2, stops: 0, demotions: 0, deviceDemotions: 0 }],
    });
    await copy();
    expect(lines).toHaveLength(2);
  });

  it('copies the result again when its note is lost, and still copies when it cannot keep one', async () => {
    await withLast({ last: { result: 'rejected', sequence: 14, reason: 'state_incompatible' } });
    await copy();
    await rm(join(logDir, LAST_COPIED_FILE));
    await copy();
    await copy(join(logDir, 'missing'));
    expect(lines).toHaveLength(3);
  });
});

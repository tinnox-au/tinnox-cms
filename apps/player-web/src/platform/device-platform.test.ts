// The heartbeat's letter for a release the supervisor skipped (docs/linux-player-update-design.md
// section 17.7, board card CMS-82): `n<sequence>`, when it stands, and that it takes the string's
// one slot over the launcher's result. The launcher's letters and the alive reports are in
// local-transport.test.ts.
import { HeartbeatV1Schema } from '@tinnox/contracts';
import { DEVICE_STORED_MANIFEST_VERSION } from '@tinnox/player-state';
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_RESULTS,
  IMAGE_FEATURE_SKIP_REASONS,
  RELEASE_SEQUENCE_MAX,
  UPDATE_STATUS_PATH,
  UpdateStatusResponseSchema,
  type UpdateStatusResponse,
} from '@tinnox/player-state/update-route';
import { describe, expect, it, vi } from 'vitest';
import { PLAYER_RELEASE } from '../release.ts';
import {
  DEVICE_PLAYER_VERSION,
  deviceVersion,
  HEARTBEAT_VERSION_MAX,
  reportedResult,
  RESULT_LETTERS,
  SKIP_LETTER,
  startStatusReads,
  UPDATE_STATUS_INTERVAL_MS,
} from './device-platform.ts';
import { LocalTransport } from './local-transport.ts';

type Download = NonNullable<UpdateStatusResponse['download']>;

/** The download of a supervisor that skipped release `sequence` for `reason`. */
const skipped = (sequence: number, reason: string = 'image_feature'): Download => ({
  phase: 'refused',
  sequence,
  last: { result: 'refused', sequence, reason },
});

/** A status answer of a supervisor that runs release `running`. */
function statusOf(
  running: number,
  last: UpdateStatusResponse['last'],
  download: UpdateStatusResponse['download'],
): UpdateStatusResponse {
  // Parsed, so every case here is an answer the route's strict schema takes.
  return UpdateStatusResponseSchema.parse({
    updater: 'on',
    release: { sequence: running, version: '1.0.0' },
    last,
    download,
    waiting: null,
    schedule: download === null ? null : { state: 'nothing_waiting', zone: null, window: null },
  });
}

const BASE = `player-device/${PLAYER_RELEASE}`;

it('stores maps on a device from release 0.11.0 and in none before it (design 7.3)', () => {
  // The supervisor's level moves with this version (state-level.test.ts): a 0.10.x that stored
  // version 7 could not be the release a device goes back to.
  const from011 = PLAYER_RELEASE.localeCompare('0.11.0', 'en', { numeric: true }) >= 0;
  expect(DEVICE_STORED_MANIFEST_VERSION).toBe(from011 ? 7 : 6);
});

describe('the letter of a skipped release (design 17.7)', () => {
  it('is n, and no launcher result has it', () => {
    expect(SKIP_LETTER).toBe('n');
    expect(Object.values(RESULT_LETTERS)).not.toContain(SKIP_LETTER);
  });

  it('writes n and the skipped sequence after the running release, for both skip reasons', () => {
    expect(IMAGE_FEATURE_SKIP_REASONS).toEqual(['image_feature', 'image_features_invalid']);
    for (const reason of IMAGE_FEATURE_SKIP_REASONS) {
      const status = statusOf(13, null, skipped(14, reason));
      expect(reportedResult(status), reason).toEqual({ letter: 'n', sequence: 14 });
      expect(deviceVersion(13, reportedResult(status)), reason).toBe(`${BASE} r13 n14`);
    }
  });

  it('takes the one slot over the launcher’s result, whatever that is', () => {
    for (const result of Object.keys(RESULT_LETTERS) as (keyof typeof RESULT_LETTERS)[]) {
      const status = statusOf(13, { result, sequence: 12 }, skipped(14));
      expect(deviceVersion(13, reportedResult(status)), result).toBe(`${BASE} r13 n14`);
    }
  });

  it('carries the launcher’s result as before when no skip stands', () => {
    const failed = { result: 'failed', sequence: 12 } as const;
    expect(reportedResult(statusOf(13, failed, null))).toEqual({ letter: 'f', sequence: 12 });
    expect(reportedResult(statusOf(13, { result: 'confirmed', sequence: 13 }, null))).toBeNull();
    expect(reportedResult(statusOf(13, null, null))).toBeNull();
    const idle: Download = { phase: 'idle', sequence: 13, last: null };
    expect(deviceVersion(13, reportedResult(statusOf(13, failed, idle)))).toBe(`${BASE} r13 f12`);
  });

  it('stands only in the phase refused: the last result outlives its pointer', () => {
    // Staff moved the channel away; `last` still holds the skip until the next result.
    for (const phase of DOWNLOAD_PHASES) {
      const status = statusOf(13, null, { ...skipped(14), phase });
      expect(reportedResult(status), phase).toEqual(
        phase === 'refused' ? { letter: 'n', sequence: 14 } : null,
      );
    }
  });

  it('stands only for a refusal, for a skip reason, about the release the API names now', () => {
    const not: Download[] = [
      // The supervisor's other refusals: no letter of the page says them.
      skipped(14, 'bad'),
      skipped(14, 'below_floor'),
      skipped(14, 'state_incompatible'),
      // A reason that only begins or ends like a skip reason.
      skipped(14, 'image_feature_x'),
      skipped(14, 'x_image_feature'),
      // Every other result of a download, though the reason is a skip's.
      ...DOWNLOAD_RESULTS.filter((result) => result !== 'refused').map((result): Download => ({
        phase: 'refused',
        sequence: 14,
        last: { result, sequence: 14, reason: 'image_feature' },
      })),
      // The API names another release now, or none; or the refusal names none.
      { ...skipped(14), sequence: 15 },
      { ...skipped(14), sequence: null },
      {
        phase: 'refused',
        sequence: 14,
        last: { result: 'refused', sequence: null, reason: 'image_feature' },
      },
      {
        phase: 'refused',
        sequence: null,
        last: { result: 'refused', sequence: null, reason: 'image_feature' },
      },
      { phase: 'refused', sequence: 14, last: null },
    ];
    for (const download of not) {
      const label = JSON.stringify(download);
      expect(reportedResult(statusOf(13, null, download)), label).toBeNull();
      // The launcher's result is carried instead.
      expect(
        reportedResult(statusOf(13, { result: 'demoted', sequence: 12 }, download)),
        label,
      ).toEqual({ letter: 'd', sequence: 12 });
    }
  });

  it('stays within the heartbeat’s 40 characters, dropping the skip first', () => {
    const version = HeartbeatV1Schema.shape.player.shape.version;
    for (const running of [1, 99_999, 999_999_999, RELEASE_SEQUENCE_MAX]) {
      for (const sequence of [1, 99_999, 999_999_999, RELEASE_SEQUENCE_MAX]) {
        const built = deviceVersion(
          running,
          reportedResult(statusOf(running, null, skipped(sequence))),
        );
        const release = `${BASE} r${running}`;
        const whole = `${release} n${sequence}`;
        expect(built, whole).toBe(
          whole.length <= HEARTBEAT_VERSION_MAX
            ? whole
            : release.length <= HEARTBEAT_VERSION_MAX
              ? release
              : BASE,
        );
        expect(version.safeParse(built).success, built).toBe(true);
      }
    }
    // A skip is as long as a launcher result: one letter and the sequence.
    expect(`${BASE} r13 n14`).toHaveLength(`${BASE} r13 f14`.length);
  });
});

describe('the status read, with a skip', () => {
  it('puts the skip in the version within a read, and drops it when the phase leaves refused', async () => {
    let status = statusOf(13, { result: 'failed', sequence: 12 }, null);
    let reads = 0;
    const transport = new LocalTransport('http://127.0.0.1:7421', (url) => {
      if (!String(url).endsWith(UPDATE_STATUS_PATH))
        throw new Error(`not the status: ${String(url)}`);
      reads += 1;
      return Promise.resolve(
        new Response(JSON.stringify(status), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    let tick = (): void => undefined;
    const versions: string[] = [];
    startStatusReads(transport, 13, (v) => versions.push(v), {
      setInterval: (run, ms) => {
        expect(ms).toBe(UPDATE_STATUS_INTERVAL_MS);
        tick = run;
      },
    });
    // Before the supervisor's first check of a run: the launcher's old result.
    await vi.waitFor(() => expect(versions).toEqual([`${DEVICE_PLAYER_VERSION} r13 f12`]));
    // The supervisor skipped release 14: the skip takes the slot.
    status = statusOf(13, { result: 'failed', sequence: 12 }, skipped(14));
    tick();
    await vi.waitFor(() => expect(versions.at(-1)).toBe(`${DEVICE_PLAYER_VERSION} r13 n14`));
    // Staff moved the channel to release 13, which runs: nothing to fetch, and the launcher's
    // result is back, since nothing replaced it.
    status = statusOf(
      13,
      { result: 'failed', sequence: 12 },
      {
        phase: 'idle',
        sequence: 13,
        last: { result: 'refused', sequence: 14, reason: 'image_feature' },
      },
    );
    tick();
    await vi.waitFor(() => expect(versions.at(-1)).toBe(`${DEVICE_PLAYER_VERSION} r13 f12`));
    expect(reads).toBe(3);
  });
});

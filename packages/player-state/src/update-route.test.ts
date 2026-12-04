// The updater's status answer and the release's meta element in the bundle's page
// (docs/linux-player-update-design.md, sections 4, 7.1 and 7.4): strict, codes and numbers only.
import { describe, expect, it } from 'vitest';
import {
  readReleaseMeta,
  RELEASE_META_NAME,
  RELEASE_SEQUENCE_MAX,
  UPDATE_STATUS_PATH,
  UpdateStatusResponseSchema,
  type UpdateStatusResponse,
} from './update-route.ts';
import { ALIVE_SEQUENCE_MAX } from './alive-route.ts';

const FULL: UpdateStatusResponse = {
  updater: 'on',
  release: { sequence: 13, version: '0.5.0+device.1' },
  last: { result: 'failed', sequence: 14 },
  download: {
    phase: 'retrying',
    sequence: 15,
    last: { result: 'failed', sequence: 15, reason: 'hash_mismatch' },
  },
  waiting: { sequence: 15, repair: false },
  schedule: {
    state: 'outside_window',
    zone: 'America/Argentina/Buenos_Aires',
    window: { start: '22:30', end: '01:00' },
  },
};

const valid = (body: unknown): boolean => UpdateStatusResponseSchema.safeParse(body).success;

describe('UpdateStatusResponseSchema', () => {
  it('is a route of the supervisor’s own interface', () => {
    expect(UPDATE_STATUS_PATH).toBe('/local/update/status');
  });

  it('takes a full answer and one with the updater off', () => {
    expect(valid(FULL)).toBe(true);
    expect(
      valid({
        updater: 'no_launcher',
        release: { sequence: null, version: null },
        last: null,
        download: null,
        waiting: null,
        schedule: null,
      }),
    ).toBe(true);
  });

  it('refuses any other field, at every level', () => {
    expect(valid({ ...FULL, host: 'files.example.test' })).toBe(false);
    expect(valid({ ...FULL, release: { ...FULL.release, manifestHash: 'ab' } })).toBe(false);
    expect(valid({ ...FULL, waiting: { sequence: 15, repair: false, dir: 'x' } })).toBe(false);
    expect(valid({ ...FULL, last: { result: 'failed', sequence: 14, reason: 'x' } })).toBe(false);
  });

  it('takes codes only where a reason or a zone goes: no path, no URL, no space', () => {
    const withReason = (reason: string) =>
      valid({
        ...FULL,
        download: { ...FULL.download, last: { result: 'failed', sequence: 15, reason } },
      });
    expect(withReason('stall')).toBe(true);
    for (const reason of ['/data/update', 'https://x.example', 'a b', '', 'A'.repeat(3)]) {
      expect(withReason(reason), reason).toBe(false);
    }
    const withZone = (zone: string) => valid({ ...FULL, schedule: { ...FULL.schedule, zone } });
    expect(withZone('UTC')).toBe(true);
    expect(withZone('Etc/GMT+10')).toBe(true);
    for (const zone of ['/etc/localtime', '../x', 'a//b', 'https://x', 'a b']) {
      expect(withZone(zone), zone).toBe(false);
    }
  });

  it('holds sequences to the release format’s range, and the window to clock times', () => {
    expect(RELEASE_SEQUENCE_MAX).toBe(ALIVE_SEQUENCE_MAX);
    expect(valid({ ...FULL, last: { result: 'failed', sequence: RELEASE_SEQUENCE_MAX } })).toBe(
      true,
    );
    for (const sequence of [0, 1.5, RELEASE_SEQUENCE_MAX + 1]) {
      expect(valid({ ...FULL, last: { result: 'failed', sequence } })).toBe(false);
    }
    expect(
      valid({ ...FULL, schedule: { ...FULL.schedule, window: { start: '24:00', end: '01:00' } } }),
    ).toBe(false);
  });
});

describe('the release meta element', () => {
  it('takes exactly the sequence the release builder writes', () => {
    expect(RELEASE_META_NAME).toBe('tinnox-release');
    expect(readReleaseMeta('7')).toBe(7);
    expect(readReleaseMeta(String(RELEASE_SEQUENCE_MAX))).toBe(RELEASE_SEQUENCE_MAX);
    for (const content of [
      null,
      undefined,
      '',
      '0',
      '07',
      '-7',
      '+7',
      ' 7',
      '7 ',
      '7.0',
      '1e3',
      'x',
    ]) {
      expect(readReleaseMeta(content), String(content)).toBeNull();
    }
    expect(readReleaseMeta(String(RELEASE_SEQUENCE_MAX + 1))).toBeNull();
  });
});

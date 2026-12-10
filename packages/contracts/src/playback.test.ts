/** Contract tests for the playback report (CMS-16, docs/portal-v2/stage-c-playback-report.md). */
import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE,
  DEFAULT_LIMITS,
  LIMIT_ENV_VARS,
  LocalDateSchema,
  PERMISSION_KEYS,
  PLAYBACK_DETAIL_CSV_COLUMNS,
  PLAYBACK_FORBIDDEN_CLAIMS,
  PLAYBACK_MAX_DAYS,
  PLAYBACK_MAX_DAYS_ONE_SCREEN,
  PLAYBACK_MAX_DISPLAYS,
  PLAYBACK_SUMMARY_CSV_COLUMNS,
  PLAYBACK_SUMMARY_MAX_ROWS,
  PLAY_BATCH_MAX_LOST,
  PLAY_BATCH_MAX_RECORDS,
  PLAY_RECORD_CLOCKS,
  PLAY_RECORD_ENDS,
  PLAY_RECORD_MAX_DURATION_MS,
  PLAY_RECORD_MAX_PLAYS,
  PLAY_RECORD_OBSCURED,
  PlayBatchEnvelopeSchema,
  PlayBatchResponseSchema,
  PlayBatchSchema,
  PlayRecordSchema,
  PlaybackExportQuerySchema,
  PlaybackItemRefSchema,
  PlaybackReportQuerySchema,
  PlaybackReportResponseSchema,
  PlaybackScreenStateSchema,
  PlaybackSummaryRowSchema,
  ROUTES,
  STATUS_OF,
  isPlayTimeUncertain,
  limitsFromEnv,
  playbackRangeDays,
  playbackTimeSourceCell,
  splitPlayRecords,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;
const without = (value: Record<string, unknown>, key: string): Record<string, unknown> => {
  const { [key]: _removed, ...rest } = value;
  return rest;
};

const RECORD = {
  publicationId: U(1),
  itemIndex: 3,
  zone: 0,
  endedAt: '2026-12-08T03:09:41.000Z',
  durationMs: 10_000,
  plays: 1,
  end: 'completed',
  obscured: 'none',
  clock: 'server',
} as const;
const BATCH = {
  schemaVersion: 1,
  batchId: U(2),
  sentAt: '2026-12-08T03:10:00.000Z',
  lost: 0,
  records: [RECORD],
} as const;

describe('PlayRecordSchema (section 2.2)', () => {
  it('accepts the record of the note', () => {
    expect(PlayRecordSchema.parse(RECORD)).toEqual(RECORD);
  });

  it('names the four ends, four obscured values and three clocks', () => {
    expect(PLAY_RECORD_ENDS).toEqual(['completed', 'running', 'cut', 'failed']);
    expect(PLAY_RECORD_OBSCURED).toEqual(['none', 'emergency', 'slate', 'hidden']);
    expect(PLAY_RECORD_CLOCKS).toEqual(['server', 'floor', 'device']);
    for (const end of PLAY_RECORD_ENDS)
      expect(ok(PlayRecordSchema, { ...RECORD, end }), end).toBe(true);
    for (const obscured of PLAY_RECORD_OBSCURED)
      expect(ok(PlayRecordSchema, { ...RECORD, obscured }), obscured).toBe(true);
    for (const clock of PLAY_RECORD_CLOCKS)
      expect(ok(PlayRecordSchema, { ...RECORD, clock }), clock).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, end: 'ended' })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, obscured: 'overlay' })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, clock: 'ntp' })).toBe(false);
  });

  it('holds durationMs to 1 to 300 000', () => {
    expect(PLAY_RECORD_MAX_DURATION_MS).toBe(300_000);
    expect(ok(PlayRecordSchema, { ...RECORD, durationMs: 1 })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, durationMs: 300_000 })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, durationMs: 0 })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, durationMs: 300_001 })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, durationMs: 1.5 })).toBe(false);
  });

  it('holds plays to 0 to 300 000, with any end', () => {
    expect(PLAY_RECORD_MAX_PLAYS).toBe(300_000);
    expect(ok(PlayRecordSchema, { ...RECORD, end: 'running', plays: 0 })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, plays: 300_000 })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, plays: 300_001 })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, plays: -1 })).toBe(false);
    for (const end of PLAY_RECORD_ENDS)
      expect(ok(PlayRecordSchema, { ...RECORD, end, plays: 0 }), end).toBe(true);
  });

  it('holds zone to 0 to 3 and itemIndex to the manifest list', () => {
    expect(ok(PlayRecordSchema, { ...RECORD, zone: 3 })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, zone: 4 })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, zone: -1 })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, itemIndex: 0 })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, itemIndex: ABSOLUTE.maxPlaylistItems - 1 })).toBe(
      true,
    );
    expect(ok(PlayRecordSchema, { ...RECORD, itemIndex: ABSOLUTE.maxPlaylistItems })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, itemIndex: -1 })).toBe(false);
  });

  it('accepts a completed fragment with no pass: the hold ended in the record before it', () => {
    // The hold ends in a record with obscured none (plays 1); an emergency message goes up while
    // the item waits for the next reveal, so the second fragment ends completed with plays 0.
    const before = { ...RECORD, end: 'running', plays: 1, obscured: 'none' };
    const after = {
      ...RECORD,
      end: 'completed',
      plays: 0,
      obscured: 'emergency',
      durationMs: 4_000,
    };
    expect(ok(PlayRecordSchema, before)).toBe(true);
    expect(ok(PlayRecordSchema, after)).toBe(true);
  });

  it('takes endedAt as bounded UTC time only', () => {
    expect(ok(PlayRecordSchema, { ...RECORD, endedAt: '2026-12-08T03:09:41Z' })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, endedAt: '2026-12-08T13:09:41+10:00' })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, endedAt: '0000-01-01T00:00:00Z' })).toBe(false);
    const ofLength = (n: number) => `2026-12-08T03:09:41.${'1'.repeat(n - 21)}Z`;
    expect(ofLength(40)).toHaveLength(40);
    expect(ok(PlayRecordSchema, { ...RECORD, endedAt: ofLength(40) })).toBe(true);
    expect(ok(PlayRecordSchema, { ...RECORD, endedAt: ofLength(41) })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, endedAt: 'yesterday' })).toBe(false);
  });

  it('refuses unknown fields and every missing field, and carries no media, name or display', () => {
    expect(ok(PlayRecordSchema, { ...RECORD, mediaId: U(9) })).toBe(false);
    expect(ok(PlayRecordSchema, { ...RECORD, displayId: U(9) })).toBe(false);
    for (const key of Object.keys(RECORD))
      expect(ok(PlayRecordSchema, without(RECORD, key)), key).toBe(false);
  });
});

describe('the batch of POST /player/plays (section 3.2)', () => {
  it('names the route', () => {
    expect(ROUTES.playerPlays).toBe('/player/plays');
    expect(ABSOLUTE.maxPlayBatchBodyBytes).toBe(32 * 1024);
  });

  it('accepts the batch of the note, whole and as an envelope', () => {
    expect(PlayBatchSchema.parse(BATCH)).toEqual(BATCH);
    expect(PlayBatchEnvelopeSchema.parse(BATCH)).toEqual(BATCH);
  });

  it('holds records to 1 to 100', () => {
    expect(PLAY_BATCH_MAX_RECORDS).toBe(100);
    const records = (n: number) => Array.from({ length: n }, () => RECORD);
    for (const schema of [PlayBatchSchema, PlayBatchEnvelopeSchema]) {
      expect(ok(schema, { ...BATCH, records: records(1) })).toBe(true);
      expect(ok(schema, { ...BATCH, records: records(100) })).toBe(true);
      expect(ok(schema, { ...BATCH, records: records(0) })).toBe(false);
      expect(ok(schema, { ...BATCH, records: records(101) })).toBe(false);
    }
  });

  it('holds lost to a PostgreSQL integer', () => {
    expect(ok(PlayBatchSchema, { ...BATCH, lost: PLAY_BATCH_MAX_LOST })).toBe(true);
    expect(ok(PlayBatchSchema, { ...BATCH, lost: PLAY_BATCH_MAX_LOST + 1 })).toBe(false);
    expect(ok(PlayBatchSchema, { ...BATCH, lost: -1 })).toBe(false);
  });

  it('takes schema version 1 only, a UUID batch id and a bounded sentAt', () => {
    expect(ok(PlayBatchEnvelopeSchema, { ...BATCH, schemaVersion: 2 })).toBe(false);
    expect(ok(PlayBatchEnvelopeSchema, { ...BATCH, schemaVersion: '1' })).toBe(false);
    expect(ok(PlayBatchEnvelopeSchema, { ...BATCH, batchId: 'batch-1' })).toBe(false);
    expect(ok(PlayBatchEnvelopeSchema, { ...BATCH, sentAt: '0000-01-01T00:00:00Z' })).toBe(false);
  });

  it('has a strict envelope: unknown and missing fields are 400', () => {
    expect(ok(PlayBatchEnvelopeSchema, { ...BATCH, displayId: U(9) })).toBe(false);
    for (const key of Object.keys(BATCH))
      expect(ok(PlayBatchEnvelopeSchema, without(BATCH, key)), key).toBe(false);
  });

  it('lets the envelope through with a bad record, which is then dropped and counted', () => {
    const bad = [
      { ...RECORD, durationMs: 300_001 },
      { ...RECORD, zone: 4 },
      { ...RECORD, extra: true },
      {},
    ];
    const body = { ...BATCH, records: [RECORD, ...bad, { ...RECORD, itemIndex: 4 }] };
    expect(ok(PlayBatchSchema, body)).toBe(false);
    const envelope = PlayBatchEnvelopeSchema.parse(body);
    const split = splitPlayRecords(envelope.records);
    expect(split.dropped).toBe(4);
    expect(split.valid.map((r) => r.itemIndex)).toEqual([3, 4]);
  });

  it('refuses an envelope whose records are not objects', () => {
    for (const record of [null, 1, 'x', [RECORD]])
      expect(
        ok(PlayBatchEnvelopeSchema, { ...BATCH, records: [record] }),
        JSON.stringify(record),
      ).toBe(false);
  });
});

describe('PlayBatchResponseSchema (section 3.2)', () => {
  it('accepts stored, dropped, a repeat and the zero answers', () => {
    expect(ok(PlayBatchResponseSchema, { stored: 98, dropped: 2, duplicate: false })).toBe(true);
    expect(ok(PlayBatchResponseSchema, { stored: 0, dropped: 0, duplicate: true })).toBe(true);
    expect(ok(PlayBatchResponseSchema, { stored: 0, dropped: 100, duplicate: false })).toBe(true);
    expect(ok(PlayBatchResponseSchema, { stored: 100, dropped: 0, duplicate: false })).toBe(true);
  });

  it('counts one batch at most, and nothing for a repeat', () => {
    expect(ok(PlayBatchResponseSchema, { stored: 100, dropped: 1, duplicate: false })).toBe(false);
    expect(ok(PlayBatchResponseSchema, { stored: 101, dropped: 0, duplicate: false })).toBe(false);
    expect(ok(PlayBatchResponseSchema, { stored: 1, dropped: 0, duplicate: true })).toBe(false);
    expect(ok(PlayBatchResponseSchema, { stored: 0, dropped: 1, duplicate: true })).toBe(false);
  });

  it('is strict', () => {
    expect(ok(PlayBatchResponseSchema, { stored: 1, dropped: 0, duplicate: false, lost: 0 })).toBe(
      false,
    );
    expect(ok(PlayBatchResponseSchema, { stored: 1, dropped: 0 })).toBe(false);
  });
});

describe('time uncertain (section 3.6)', () => {
  const at = '2026-12-08T03:10:00.000Z';
  it('marks a clock that is not the server, or a sentAt more than 2 minutes off', () => {
    expect(isPlayTimeUncertain({ clock: 'server', sentAt: at, receivedAt: at })).toBe(false);
    expect(
      isPlayTimeUncertain({ clock: 'server', sentAt: at, receivedAt: '2026-12-08T03:12:00.000Z' }),
    ).toBe(false);
    expect(
      isPlayTimeUncertain({ clock: 'server', sentAt: at, receivedAt: '2026-12-08T03:12:00.001Z' }),
    ).toBe(true);
    expect(
      isPlayTimeUncertain({ clock: 'server', sentAt: '2026-12-08T03:12:00.001Z', receivedAt: at }),
    ).toBe(true);
    expect(isPlayTimeUncertain({ clock: 'floor', sentAt: at, receivedAt: at })).toBe(true);
    expect(isPlayTimeUncertain({ clock: 'device', sentAt: at, receivedAt: at })).toBe(true);
    expect(isPlayTimeUncertain({ clock: 'server', sentAt: 'nonsense', receivedAt: at })).toBe(true);
  });

  it('writes the time_source cell', () => {
    expect(playbackTimeSourceCell('server', false)).toBe('server');
    expect(playbackTimeSourceCell('floor', true)).toBe('floor;uncertain');
  });
});

describe('play record retention (section 5.5)', () => {
  it('is 93 days by default, set by LIMIT_PLAY_RECORD_RETENTION_DAYS, more than the 8-day window', () => {
    expect(DEFAULT_LIMITS.playRecordRetentionDays).toBe(93);
    expect(LIMIT_ENV_VARS.playRecordRetentionDays).toBe('LIMIT_PLAY_RECORD_RETENTION_DAYS');
    expect(limitsFromEnv({ LIMIT_PLAY_RECORD_RETENTION_DAYS: '9' }).playRecordRetentionDays).toBe(
      9,
    );
    expect(limitsFromEnv({ LIMIT_PLAY_RECORD_RETENTION_DAYS: '366' }).playRecordRetentionDays).toBe(
      366,
    );
    expect(() => limitsFromEnv({ LIMIT_PLAY_RECORD_RETENTION_DAYS: '8' })).toThrow();
    expect(() => limitsFromEnv({ LIMIT_PLAY_RECORD_RETENTION_DAYS: '367' })).toThrow();
  });
});

describe('the report query (section 7.2, 7.3)', () => {
  const Q = { from: '2026-11-01', to: '2026-11-30' };

  it('names the routes and the permission', () => {
    expect(PERMISSION_KEYS).toContain('report.read');
    expect(ROUTES.reportsPlayback).toBe('/api/reports/playback');
    expect(ROUTES.reportsPlaybackExport).toBe('/api/reports/playback/export');
  });

  it('accepts a range for every screen, grouped by screen and item by default', () => {
    expect(PlaybackReportQuerySchema.parse(Q)).toEqual({ ...Q, groupBy: 'screen_item' });
    for (const groupBy of ['screen_item', 'item', 'day'])
      expect(ok(PlaybackReportQuerySchema, { ...Q, groupBy }), groupBy).toBe(true);
    expect(ok(PlaybackReportQuerySchema, { ...Q, groupBy: 'week' })).toBe(false);
  });

  it('takes displayId once or repeated, 1 to 100, each once', () => {
    expect(PlaybackReportQuerySchema.parse({ ...Q, displayId: U(1) }).displayId).toEqual([U(1)]);
    const ids = (n: number) => Array.from({ length: n }, (_, i) => U(i + 1));
    expect(PLAYBACK_MAX_DISPLAYS).toBe(100);
    expect(ok(PlaybackReportQuerySchema, { ...Q, displayId: ids(100) })).toBe(true);
    expect(ok(PlaybackReportQuerySchema, { ...Q, displayId: ids(101) })).toBe(false);
    expect(ok(PlaybackReportQuerySchema, { ...Q, displayId: [] })).toBe(false);
    expect(
      ok(PlaybackReportQuerySchema, {
        ...Q,
        displayId: ['0000000a-000b-4c00-8d00-00000000000e', '0000000A-000B-4C00-8D00-00000000000E'],
      }),
    ).toBe(false);
    expect(ok(PlaybackReportQuerySchema, { ...Q, displayId: 'not-a-uuid' })).toBe(false);
  });

  it('allows 93 days for one named screen and 31 days otherwise, both ends counted', () => {
    expect(PLAYBACK_MAX_DAYS_ONE_SCREEN).toBe(93);
    expect(PLAYBACK_MAX_DAYS).toBe(31);
    expect(playbackRangeDays('2026-12-01', '2026-12-31')).toBe(31);
    const one = { displayId: U(1) };
    // 2026-09-01 to 2026-12-02 is 93 days.
    expect(ok(PlaybackReportQuerySchema, { ...one, from: '2026-09-01', to: '2026-12-02' })).toBe(
      true,
    );
    expect(ok(PlaybackReportQuerySchema, { ...one, from: '2026-09-01', to: '2026-12-03' })).toBe(
      false,
    );
    expect(ok(PlaybackReportQuerySchema, { from: '2026-12-01', to: '2026-12-31' })).toBe(true);
    expect(ok(PlaybackReportQuerySchema, { from: '2026-12-01', to: '2027-01-01' })).toBe(false);
    const two = { displayId: [U(1), U(2)] };
    expect(ok(PlaybackReportQuerySchema, { ...two, from: '2026-12-01', to: '2026-12-31' })).toBe(
      true,
    );
    expect(ok(PlaybackReportQuerySchema, { ...two, from: '2026-12-01', to: '2027-01-01' })).toBe(
      false,
    );
  });

  it('allows a single day and refuses a range that ends before it starts', () => {
    expect(ok(PlaybackReportQuerySchema, { from: '2026-12-01', to: '2026-12-01' })).toBe(true);
    expect(ok(PlaybackReportQuerySchema, { from: '2026-12-02', to: '2026-12-01' })).toBe(false);
  });

  it('takes local dates only', () => {
    expect(ok(LocalDateSchema, '2026-02-28')).toBe(true);
    for (const bad of ['2026-02-30', '2026-2-28', '0999-01-01', '2026-02-28T00:00', ''])
      expect(ok(LocalDateSchema, bad), bad).toBe(false);
  });

  it('takes mediaId or appId, not both', () => {
    expect(ok(PlaybackReportQuerySchema, { ...Q, mediaId: U(5) })).toBe(true);
    expect(ok(PlaybackReportQuerySchema, { ...Q, appId: U(5) })).toBe(true);
    expect(ok(PlaybackReportQuerySchema, { ...Q, mediaId: U(5), appId: U(6) })).toBe(false);
  });

  it('is strict, and needs from and to', () => {
    expect(ok(PlaybackReportQuerySchema, { ...Q, kind: 'detail' })).toBe(false);
    expect(ok(PlaybackReportQuerySchema, without(Q, 'from'))).toBe(false);
    expect(ok(PlaybackReportQuerySchema, without(Q, 'to'))).toBe(false);
  });

  it('exports a summary or the detail with the same filters', () => {
    expect(ok(PlaybackExportQuerySchema, { ...Q, kind: 'summary' })).toBe(true);
    expect(ok(PlaybackExportQuerySchema, { ...Q, kind: 'detail', displayId: [U(1)] })).toBe(true);
    expect(ok(PlaybackExportQuerySchema, Q)).toBe(false);
    expect(ok(PlaybackExportQuerySchema, { ...Q, kind: 'pdf' })).toBe(false);
    expect(ok(PlaybackExportQuerySchema, { ...Q, kind: 'summary', groupBy: 'item' })).toBe(false);
    expect(
      ok(PlaybackExportQuerySchema, { from: '2026-12-01', to: '2027-01-01', kind: 'detail' }),
    ).toBe(false);
  });

  it('answers a too large detail export with 422 report_too_large', () => {
    expect(STATUS_OF.report_too_large).toBe(422);
  });
});

const SCREEN = { id: U(1), name: 'Foyer', deleted: false, timeZone: 'Australia/Sydney' };
const ITEM = { type: 'image', id: U(5), name: 'Welcome.jpg', deleted: false } as const;
const ROW = {
  display: SCREEN,
  item: ITEM,
  day: null,
  plays: 360,
  onScreenMs: 3_600_000,
  obscuredMs: { emergency: 720_000, slate: 0, hidden: 0 },
  firstEndedAt: '2026-12-01T22:00:10.000Z',
  lastEndedAt: '2026-12-07T06:59:50.000Z',
  uncertainRecords: 0,
};
const REPORT = {
  from: '2026-12-01',
  to: '2026-12-07',
  groupBy: 'screen_item',
  rows: [ROW],
  more: false,
  screens: [{ display: SCREEN, everReported: true, recordsLost: false, overDailyLimit: false }],
} as const;

describe('the summary response (section 7.2, 8.2)', () => {
  it('accepts a report', () => {
    expect(PlaybackReportResponseSchema.parse(REPORT)).toEqual(REPORT);
  });

  it('names items as they are now; only an item whose row is gone has no name', () => {
    expect(ok(PlaybackItemRefSchema, { type: 'app', id: U(6), name: null, deleted: true })).toBe(
      true,
    );
    expect(ok(PlaybackItemRefSchema, { ...ITEM, deleted: true })).toBe(true);
    // A media id that names no media item of the organisation (no foreign key, 0021).
    expect(ok(PlaybackItemRefSchema, { ...ITEM, name: null, deleted: true })).toBe(true);
    expect(ok(PlaybackItemRefSchema, { ...ITEM, name: null, deleted: false })).toBe(false);
    expect(ok(PlaybackItemRefSchema, { type: 'app', id: U(6), name: null, deleted: false })).toBe(
      false,
    );
    expect(ok(PlaybackItemRefSchema, { ...ITEM, type: 'audio' })).toBe(false);
    expect(
      ok(PlaybackItemRefSchema, { ...ITEM, name: 'x'.repeat(ABSOLUTE.maxOriginalNameLength) }),
    ).toBe(true);
    expect(
      ok(PlaybackItemRefSchema, { ...ITEM, name: 'x'.repeat(ABSOLUTE.maxOriginalNameLength + 1) }),
    ).toBe(false);
  });

  it('sets first and last exactly when time was counted', () => {
    const onlyObscured = {
      ...ROW,
      plays: 0,
      onScreenMs: 0,
      firstEndedAt: null,
      lastEndedAt: null,
    };
    expect(ok(PlaybackSummaryRowSchema, onlyObscured)).toBe(true);
    expect(ok(PlaybackSummaryRowSchema, { ...onlyObscured, firstEndedAt: ROW.firstEndedAt })).toBe(
      false,
    );
    expect(ok(PlaybackSummaryRowSchema, { ...onlyObscured, plays: 1 })).toBe(false);
    expect(ok(PlaybackSummaryRowSchema, { ...ROW, lastEndedAt: null })).toBe(false);
    expect(
      ok(PlaybackSummaryRowSchema, {
        ...ROW,
        firstEndedAt: ROW.lastEndedAt,
        lastEndedAt: ROW.firstEndedAt,
      }),
    ).toBe(false);
  });

  it('refuses an empty row and negative figures', () => {
    expect(
      ok(PlaybackSummaryRowSchema, {
        ...ROW,
        plays: 0,
        onScreenMs: 0,
        obscuredMs: { emergency: 0, slate: 0, hidden: 0 },
        firstEndedAt: null,
        lastEndedAt: null,
      }),
    ).toBe(false);
    expect(ok(PlaybackSummaryRowSchema, { ...ROW, plays: -1 })).toBe(false);
    expect(ok(PlaybackSummaryRowSchema, { ...ROW, obscuredMs: { emergency: 0, slate: 0 } })).toBe(
      false,
    );
  });

  it('sets display, item and day as groupBy says', () => {
    const item = { ...ROW, display: null };
    const day = { ...ROW, display: null, item: null, day: '2026-12-01' };
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, groupBy: 'item', rows: [item] })).toBe(
      true,
    );
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, groupBy: 'day', rows: [day] })).toBe(true);
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, groupBy: 'item', rows: [ROW] })).toBe(
      false,
    );
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, groupBy: 'day', rows: [item] })).toBe(
      false,
    );
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, rows: [day] })).toBe(false);
  });

  it('returns 1 000 rows at most, with more only on a full page', () => {
    const rows = (n: number) => Array.from({ length: n }, () => ROW);
    expect(PLAYBACK_SUMMARY_MAX_ROWS).toBe(1_000);
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, rows: rows(1_000), more: true })).toBe(
      true,
    );
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, rows: rows(1_001) })).toBe(false);
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, rows: rows(999), more: true })).toBe(
      false,
    );
  });

  it('states each screen, 100 at most', () => {
    const state = REPORT.screens[0];
    expect(ok(PlaybackScreenStateSchema, { ...state, display: { ...SCREEN, deleted: true } })).toBe(
      true,
    );
    expect(ok(PlaybackScreenStateSchema, without(state, 'everReported'))).toBe(false);
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, screens: Array(100).fill(state) })).toBe(
      true,
    );
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, screens: Array(101).fill(state) })).toBe(
      false,
    );
  });

  it('is strict at every level', () => {
    expect(ok(PlaybackReportResponseSchema, { ...REPORT, total: 1 })).toBe(false);
    expect(ok(PlaybackSummaryRowSchema, { ...ROW, audited: true })).toBe(false);
    expect(ok(PlaybackItemRefSchema, { ...ITEM, tags: [] })).toBe(false);
    expect(ok(PlaybackScreenStateSchema, { ...REPORT.screens[0], extra: 1 })).toBe(false);
  });
});

describe('the CSV files (section 7.4)', () => {
  it('has the detail columns of the note, in order', () => {
    expect(PLAYBACK_DETAIL_CSV_COLUMNS).toEqual([
      'reported_at_utc',
      'screen_id',
      'screen_name',
      'screen_tags',
      'item_type',
      'item_id',
      'item_name',
      'item_tags',
      'played_until_utc',
      'played_until_local',
      'time_zone',
      'duration_ms',
      'plays',
      'zone',
      'publication_id',
      'end',
      'obscured',
      'time_source',
      'evidence_type',
    ]);
  });

  it('has the summary columns, in order', () => {
    expect(PLAYBACK_SUMMARY_CSV_COLUMNS).toEqual([
      'date_local',
      'time_zone',
      'screen_id',
      'screen_name',
      'screen_tags',
      'item_type',
      'item_id',
      'item_name',
      'item_tags',
      'plays',
      'duration_ms',
      'emergency_ms',
      'slate_ms',
      'hidden_ms',
      'first_played_until_utc',
      'last_played_until_utc',
      'uncertain_records',
      'evidence_type',
    ]);
  });

  it('never claims more than the player said', () => {
    const names = [...PLAYBACK_DETAIL_CSV_COLUMNS, ...PLAYBACK_SUMMARY_CSV_COLUMNS].join(' ');
    for (const word of PLAYBACK_FORBIDDEN_CLAIMS) expect(names, word).not.toContain(word);
  });
});

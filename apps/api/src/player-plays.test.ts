/**
 * The checks of one play record, at their exact edges (CMS-16; stage-c-playback-report.md
 * sections 2.2, 3.2 and 6.2). The route's integration tests hold the same rules against the
 * database, with a margin where the clock is the database's.
 */
import {
  isPlayTimeUncertain,
  ManifestScheduleV9Schema,
  PLAY_RECORD_MAX_AGE_MS,
  PLAY_RECORD_MAX_AHEAD_MS,
  PLAY_TIME_UNCERTAIN_SKEW_MS,
  type PlayRecord,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  maxPlaysOf,
  overlappingInBatch,
  PLAY_DROP_REASONS,
  PLAY_OVERLAP_TOLERANCE_MS,
  playBatchSkewed,
  playItemFacts,
  playRecordProblem,
  playScheduleRuns,
  playTimeProblem,
  type PlayItemFacts,
  type PlayItemRow,
} from './player-plays.ts';

const MEDIA = '8f0f2c1e-3b1a-4c55-9d4e-2a6d1f0b7c11';
const APP = '1c9e7a52-6d3b-4f08-8a21-5e4b9c0d3f77';
const PUBLICATION = '5b2d4e6f-7a81-4c93-b0d2-3e4f5a6b7c8d';
const RECEIVED = Date.parse('2026-12-09T03:10:00.000Z');
const at = (ms: number): string => new Date(ms).toISOString();

const image = (durationMs = 5000) => ({ kind: 'image', assetId: MEDIA, durationMs, fit: 'cover' });
const row = (over: Partial<PlayItemRow> = {}): PlayItemRow => ({
  ord: 1,
  schema_version: 1,
  zones: null,
  schedule: null,
  item: image(),
  ...over,
});
const record = (over: Partial<PlayRecord> = {}): PlayRecord => ({
  publicationId: PUBLICATION,
  itemIndex: 0,
  zone: 0,
  endedAt: at(RECEIVED - 20_000),
  durationMs: 5000,
  plays: 1,
  end: 'completed',
  obscured: 'none',
  clock: 'server',
  ...over,
});
const facts = (over: Partial<PlayItemFacts> = {}): PlayItemFacts => ({
  zone: 0,
  durationMs: 5000,
  mediaId: MEDIA,
  appId: null,
  ...over,
});

describe('playItemFacts', () => {
  it('reads a media item: its id as the media id, its own duration, zone 0 without a layout', () => {
    for (const schema_version of [1, 2, 3, 4]) {
      expect(playItemFacts(row({ schema_version }), 0)).toEqual({
        zone: 0,
        durationMs: 5000,
        mediaId: MEDIA,
        appId: null,
      });
    }
    expect(
      playItemFacts(row({ item: { kind: 'video', assetId: MEDIA, durationMs: 7500 } }), 0),
    ).toEqual({ zone: 0, durationMs: 7500, mediaId: MEDIA, appId: null });
  });

  it('reads an app item: its app id and no media id', () => {
    expect(
      playItemFacts(row({ item: { kind: 'app', appId: APP, durationMs: 10_000, content: {} } }), 0),
    ).toEqual({ zone: 0, durationMs: 10_000, mediaId: null, appId: APP });
  });

  it('reads a web item (version 6) as its app row, never its address (CMS-18)', () => {
    const web = {
      kind: 'web',
      appId: APP,
      url: 'https://dashboard.example.com/board',
      pageWidthPx: 1920,
      durationMs: 60_000,
      fallback: null,
    };
    const read = playItemFacts(row({ schema_version: 6, item: web }), 0);
    expect(read).toEqual({ zone: 0, durationMs: 60_000, mediaId: null, appId: APP });
    expect(JSON.stringify(read)).not.toContain('example.com');
  });

  it('gives the zone of a version 6 manifest with a layout, and zone 0 without one', () => {
    const zones = [{ count: 1 }, { count: 2 }];
    const zoneOf = (itemIndex: number, z: unknown) => {
      const read = playItemFacts(row({ schema_version: 6, zones: z }), itemIndex);
      return typeof read === 'string' ? read : read.zone;
    };
    expect([0, 1, 2].map((i) => zoneOf(i, zones))).toEqual([0, 1, 1]);
    expect(zoneOf(3, zones)).toBe('manifest');
    expect([0, 5].map((i) => zoneOf(i, null))).toEqual([0, 0]);
  });

  it('reads a map (version 7) as its app row, never its map, place or link (CMS-117)', () => {
    const token = 'A'.repeat(43);
    const map = {
      kind: 'wayfinding',
      appId: APP,
      durationMs: 30_000,
      map: { assetId: MEDIA, bytes: 2048, sha256: 'cd'.repeat(32) },
      hereRef: 'main-gate',
      facingDegrees: 90,
      categories: ['food'],
      code: `https://map.example.com/#t=${token}`,
    };
    const read = playItemFacts(row({ schema_version: 7, item: map }), 0);
    // The map's own id is a map version's, not a media file's: the record names the app.
    expect(read).toEqual({ zone: 0, durationMs: 30_000, mediaId: null, appId: APP });
    expect(JSON.stringify(read)).not.toContain(token);
    expect(JSON.stringify(read)).not.toContain('main-gate');
  });

  it('reads a Directory app of version 7 as an app', () => {
    const directory = {
      kind: 'app',
      appId: APP,
      durationMs: 20_000,
      content: { type: 'directory' },
    };
    expect(playItemFacts(row({ schema_version: 7, item: directory }), 0)).toEqual({
      zone: 0,
      durationMs: 20_000,
      mediaId: null,
      appId: APP,
    });
  });

  it('gives the zone of a version 7 manifest with a layout, and zone 0 without one', () => {
    const zones = [{ count: 2 }, { count: 1 }];
    const zoneOf = (itemIndex: number, z: unknown) => {
      const read = playItemFacts(row({ schema_version: 7, zones: z }), itemIndex);
      return typeof read === 'string' ? read : read.zone;
    };
    expect([0, 1, 2].map((i) => zoneOf(i, zones))).toEqual([0, 0, 1]);
    expect(zoneOf(3, zones)).toBe('manifest');
    expect([0, 5].map((i) => zoneOf(i, null))).toEqual([0, 0]);
  });

  it('says item_index for an index past the end of the list', () => {
    expect(playItemFacts(row({ item: null }), 7)).toBe('item_index');
  });

  it('gives the zone of a version 5 manifest as the run of the list the index lies in', () => {
    const zones = [{ count: 2 }, { count: 1 }, { count: 3 }];
    const zoneOf = (itemIndex: number) => {
      const read = playItemFacts(row({ schema_version: 5, zones }), itemIndex);
      return typeof read === 'string' ? read : read.zone;
    };
    expect([0, 1, 2, 3, 4, 5].map(zoneOf)).toEqual([0, 0, 1, 2, 2, 2]);
  });

  it('puts an item of a version 8 manifest in its zone when it has zones, and in zone 0 without', () => {
    // A layout in version 8 (CMS-199): one whose text app uses what that version adds (CMS-200).
    const zones = [{ count: 2 }, { count: 1 }];
    const zoneOf = (itemIndex: number, z: unknown) => {
      const read = playItemFacts(row({ schema_version: 8, zones: z }), itemIndex);
      return typeof read === 'string' ? read : read.zone;
    };
    expect([0, 1, 2].map((i) => zoneOf(i, zones))).toEqual([0, 0, 1]);
    expect(zoneOf(3, zones)).toBe('manifest');
    expect([null, undefined].map((none) => zoneOf(2, none))).toEqual([0, 0]);
  });

  it('keeps a version 4 manifest in zone 0: its playlists are runs of the list, not zones', () => {
    expect(playItemFacts(row({ schema_version: 4, zones: null }), 3)).toMatchObject({ zone: 0 });
  });

  it('says manifest for what does not read as a stored item or as zones', () => {
    expect(playItemFacts(row({ item: { kind: 'image', durationMs: 5000 } }), 0)).toBe('manifest');
    expect(playItemFacts(row({ item: { kind: 'app', appId: 'x', durationMs: 5000 } }), 0)).toBe(
      'manifest',
    );
    expect(playItemFacts(row({ item: { ...image(), durationMs: 0 } }), 0)).toBe('manifest');
    expect(playItemFacts(row({ item: 'text' }), 0)).toBe('manifest');
    expect(playItemFacts(row({ schema_version: 5, zones: null }), 0)).toBe('manifest');
    expect(playItemFacts(row({ schema_version: 5, zones: [{ count: 1 }] }), 1)).toBe('manifest');
  });
});

describe('the zones of a version 9 schedule (CMS-203)', () => {
  const run = (count: number) => ({ count, transition: 'cut', shuffle: false });
  const rule = {
    days: [true, true, true, true, true, true, true],
    start: '09:00',
    end: '17:00',
    startDate: null,
    endDate: null,
  };
  /** A layout whose zones play these runs, side by side. */
  const layout = (...playlists: number[]) => ({
    zones: playlists.map((playlist, i) => ({
      rect: { x: i * 480, y: 0, width: 480, height: 1080 },
      playlist,
    })),
  });
  /** The zones 0 to 3 a record of the item may name, or why there is none. */
  const accepted = (schedule: unknown, itemIndex: number) => {
    const read = playItemFacts(row({ schema_version: 9 }), itemIndex, playScheduleRuns(schedule));
    if (typeof read === 'string') return read;
    return [0, 1, 2, 3].filter((zone) => {
      const problem = playRecordProblem(record({ itemIndex, zone }), read, RECEIVED);
      expect([null, 'zone']).toContain(problem);
      return problem === null;
    });
  };
  // Items 0-1: run 0. Item 2: run 1. Items 3-5: run 2. Item 6: run 3. Item 7: run 4.
  const playlists = [run(2), run(1), run(3), run(1), run(1)];
  /** The default is playlist 0; one layout, and events on the whole screen. */
  const mixed = {
    playlists,
    // Run 2 is a second zone and also an event's own; run 3 is in two zones, never the main one.
    layouts: [layout(1, 2, 3), layout(1, 3)],
    events: [
      { layout: 0, ...rule },
      { layout: 1, ...rule },
      { playlist: 2, ...rule },
      { playlist: 4, ...rule },
    ],
  };

  it('accepts a run in each zone some scene shows it in, and in no other', () => {
    expect(ManifestScheduleV9Schema.safeParse(mixed).success).toBe(true);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => accepted(mixed, i))).toEqual([
      [0], // run 0, the default on the whole screen
      [0],
      [0], // run 1, the main zone of both layouts
      [0, 1], // run 2, a second zone and an event on the whole screen
      [0, 1],
      [0, 1],
      [1, 2], // run 3, only ever beside a main zone
      [0], // run 4, only on the whole screen
    ]);
  });

  it('accepts the main zone of the default layout in zone 0, and its band only in its own', () => {
    const schedule = {
      playlists,
      layouts: [layout(0, 1), layout(2, 0, 3)],
      defaultLayout: 0,
      events: [
        { layout: 1, ...rule },
        { playlist: 4, ...rule },
      ],
    };
    expect(ManifestScheduleV9Schema.safeParse(schedule).success).toBe(true);
    expect([0, 2, 3, 6, 7].map((i) => accepted(schedule, i))).toEqual([
      [0, 1], // run 0, also the second zone of the other layout
      [1],
      [0],
      [2],
      [0],
    ]);
  });

  it('accepts run 0 in zone 0 when only the second zone of a layout names it', () => {
    const schedule = {
      playlists: [run(1), run(1)],
      layouts: [layout(1, 0)],
      events: [{ layout: 0, ...rule }],
    };
    expect(accepted(schedule, 0)).toEqual([0, 1]);
    expect(accepted(schedule, 1)).toEqual([0]);
  });

  it('judges a version 9 document without scheduled layouts as the versions before it', () => {
    const zones = [{ count: 2 }, { count: 1 }];
    const zoneOf = (itemIndex: number, z: unknown) =>
      playItemFacts(row({ schema_version: 9, zones: z }), itemIndex);
    expect([0, 1, 2].map((i) => zoneOf(i, zones))).toMatchObject([
      { zone: 0 },
      { zone: 0 },
      { zone: 1 },
    ]);
    expect(zoneOf(3, zones)).toBe('manifest');
    expect(zoneOf(5, null)).toMatchObject({ zone: 0 });
  });

  it('says manifest for a schedule that does not read as one or does not cover the index', () => {
    expect(accepted(mixed, 8)).toBe('manifest');
    expect(accepted({ ...mixed, playlists: 'text' }, 0)).toBe('manifest');
    expect(accepted({ ...mixed, layouts: [{ zones: [{ playlist: -1 }] }] }, 0)).toBe('manifest');
    // A run the list does not have.
    expect(accepted({ ...mixed, layouts: [layout(1, 5)] }, 0)).toBe('manifest');
    expect(accepted({ ...mixed, events: [{ playlist: 5, ...rule }] }, 0)).toBe('manifest');
  });

  it('says item_index past the end of the list, whatever the schedule holds', () => {
    expect(playItemFacts(row({ item: null }), 8, playScheduleRuns(mixed))).toBe('item_index');
  });
});

describe('playTimeProblem', () => {
  it('keeps both edges of the window and drops one millisecond past each', () => {
    const judged = (endedAtMs: number) => playTimeProblem({ endedAt: at(endedAtMs) }, RECEIVED);
    expect(judged(RECEIVED - PLAY_RECORD_MAX_AGE_MS)).toBeNull();
    expect(judged(RECEIVED - PLAY_RECORD_MAX_AGE_MS - 1)).toBe('too_old');
    expect(judged(RECEIVED + PLAY_RECORD_MAX_AHEAD_MS)).toBeNull();
    expect(judged(RECEIVED + PLAY_RECORD_MAX_AHEAD_MS + 1)).toBe('too_far_ahead');
    expect(judged(RECEIVED)).toBeNull();
  });

  it('is eight days back and five minutes ahead', () => {
    expect(PLAY_RECORD_MAX_AGE_MS).toBe(8 * 86_400_000);
    expect(PLAY_RECORD_MAX_AHEAD_MS).toBe(300_000);
  });

  it('never stores a time that does not read as one', () => {
    expect(playTimeProblem({ endedAt: 'yesterday' }, RECEIVED)).toBe('too_old');
  });
});

describe('maxPlaysOf', () => {
  it('is what fits in the time on screen at the item’s own duration, plus one', () => {
    expect(maxPlaysOf(5000, 5000)).toBe(2);
    expect(maxPlaysOf(4999, 5000)).toBe(1);
    expect(maxPlaysOf(1, 5000)).toBe(1);
    expect(maxPlaysOf(300_000, 1000)).toBe(301);
    expect(maxPlaysOf(300_000, 86_400_000)).toBe(1);
  });
});

describe('playRecordProblem', () => {
  it('passes a record of the item its publication holds', () => {
    expect(playRecordProblem(record(), facts(), RECEIVED)).toBeNull();
    expect(playRecordProblem(record({ plays: 0, end: 'cut' }), facts(), RECEIVED)).toBeNull();
  });

  it('gives one reason for a publication that is not this display’s, whatever else is wrong', () => {
    expect(playRecordProblem(record(), undefined, RECEIVED)).toBe('publication');
    expect(playRecordProblem(record({ zone: 3, plays: 300_000 }), undefined, RECEIVED)).toBe(
      'publication',
    );
  });

  it('passes on what the manifest read said', () => {
    expect(playRecordProblem(record(), 'item_index', RECEIVED)).toBe('item_index');
    expect(playRecordProblem(record(), 'manifest', RECEIVED)).toBe('manifest');
  });

  it('drops a zone that is not the run the index lies in', () => {
    expect(playRecordProblem(record({ zone: 1 }), facts({ zone: 0 }), RECEIVED)).toBe('zone');
    expect(playRecordProblem(record({ zone: 0 }), facts({ zone: 1 }), RECEIVED)).toBe('zone');
    expect(playRecordProblem(record({ zone: 1 }), facts({ zone: 1 }), RECEIVED)).toBeNull();
  });

  it('holds plays to the bound at its edge', () => {
    const judged = (plays: number, durationMs: number) =>
      playRecordProblem(record({ plays, durationMs }), facts({ durationMs: 5000 }), RECEIVED);
    expect(judged(2, 5000)).toBeNull();
    expect(judged(3, 5000)).toBe('plays');
    expect(judged(1, 1)).toBeNull();
    expect(judged(2, 1)).toBe('plays');
    expect(judged(61, 300_000)).toBeNull();
    expect(judged(62, 300_000)).toBe('plays');
  });

  it('judges the time first, so a record outside the window names no publication', () => {
    const old = record({ endedAt: at(RECEIVED - PLAY_RECORD_MAX_AGE_MS - 1) });
    expect(playRecordProblem(old, undefined, RECEIVED)).toBe('too_old');
    expect(playRecordProblem(old, facts(), RECEIVED)).toBe('too_old');
  });

  it('names every reason of the list but invalid, which the schema gives', () => {
    expect([...PLAY_DROP_REASONS].sort()).toEqual(
      [
        'invalid',
        'item_index',
        'manifest',
        'plays',
        'publication',
        'too_far_ahead',
        'too_old',
        'zone',
      ].sort(),
    );
  });
});

describe('overlappingInBatch', () => {
  const span = (zone: number, endMs: number, durationMs: number) => ({
    zone,
    endedAt: at(RECEIVED + endMs),
    durationMs,
  });

  it('counts none for records that follow each other in a zone', () => {
    expect(
      overlappingInBatch([span(0, 5000, 5000), span(0, 10_000, 5000), span(0, 15_000, 5000)]),
    ).toBe(0);
  });

  it('counts none for records of different zones at the same time', () => {
    expect(overlappingInBatch([span(0, 5000, 5000), span(1, 5000, 5000)])).toBe(0);
  });

  it('counts every record that shares time with another in its zone', () => {
    expect(
      overlappingInBatch([span(0, 5000, 5000), span(0, 7000, 5000), span(0, 20_000, 5000)]),
    ).toBe(2);
  });

  it('counts a hundred identical records as a hundred', () => {
    expect(overlappingInBatch(Array.from({ length: 100 }, () => span(0, 5000, 5000)))).toBe(100);
  });

  it('allows the tolerance and no more', () => {
    const second = (overlapMs: number) => [span(0, 5000, 5000), span(0, 10_000 - overlapMs, 5000)];
    expect(overlappingInBatch(second(PLAY_OVERLAP_TOLERANCE_MS))).toBe(0);
    expect(overlappingInBatch(second(PLAY_OVERLAP_TOLERANCE_MS + 1))).toBe(2);
  });

  it('counts none for one record or for none', () => {
    expect(overlappingInBatch([])).toBe(0);
    expect(overlappingInBatch([span(0, 5000, 5000)])).toBe(0);
  });
});

describe('playBatchSkewed', () => {
  it('is false up to two minutes either way and true one millisecond past, as the contract says', () => {
    expect(PLAY_TIME_UNCERTAIN_SKEW_MS).toBe(120_000);
    for (const sign of [1, -1]) {
      const at_ = (ms: number) => at(RECEIVED + sign * ms);
      expect(playBatchSkewed(at_(0), RECEIVED)).toBe(false);
      expect(playBatchSkewed(at_(PLAY_TIME_UNCERTAIN_SKEW_MS - 1), RECEIVED)).toBe(false);
      expect(playBatchSkewed(at_(PLAY_TIME_UNCERTAIN_SKEW_MS), RECEIVED)).toBe(false);
      expect(playBatchSkewed(at_(PLAY_TIME_UNCERTAIN_SKEW_MS + 1), RECEIVED)).toBe(true);
    }
  });

  it('agrees with isPlayTimeUncertain for a record on the server clock, at every edge', () => {
    for (const ms of [-120_001, -120_000, -1, 0, 1, 120_000, 120_001]) {
      const sentAt = at(RECEIVED + ms);
      expect(playBatchSkewed(sentAt, RECEIVED)).toBe(
        isPlayTimeUncertain({ clock: 'server', sentAt, receivedAt: at(RECEIVED) }),
      );
    }
  });

  it('is true for a time that does not read as one', () => {
    expect(playBatchSkewed('soon', RECEIVED)).toBe(true);
  });
});

import { testOrgId } from '@tinnox/db/testing';
import { describe, expect, it } from 'vitest';
import { mapOpenDay, MapOpenCounts } from './map-counts.ts';

const ORG_A = testOrgId('11111111-1111-4111-8111-111111111111');
const ORG_B = testOrgId('22222222-2222-4222-8222-222222222222');
const LINK_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LINK_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** What a batch holds, without the bookkeeping. */
const plain = (rows: readonly { linkId: string; day: string; opens: number }[]) =>
  rows.map(({ linkId, day, opens }) => ({ linkId, day, opens }));

describe('MapOpenCounts', () => {
  it('sums opens per organisation, link and day, and is empty once taken', () => {
    const counts = new MapOpenCounts();
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-20' });
    counts.record({ orgId: ORG_A, linkId: LINK_2, day: '2026-12-19' });
    counts.record({ orgId: ORG_B, linkId: LINK_2, day: '2026-12-19' });
    expect(counts.size).toBe(4);

    const { batches, uncounted } = counts.take();
    expect(uncounted).toBe(0);
    expect(batches.map((batch) => batch.orgId)).toEqual([ORG_A, ORG_B]);
    expect(plain(batches[0]?.rows ?? [])).toEqual([
      { linkId: LINK_1, day: '2026-12-19', opens: 2 },
      { linkId: LINK_1, day: '2026-12-20', opens: 1 },
      { linkId: LINK_2, day: '2026-12-19', opens: 1 },
    ]);
    expect(plain(batches[1]?.rows ?? [])).toEqual([
      { linkId: LINK_2, day: '2026-12-19', opens: 1 },
    ]);
    expect(counts.size).toBe(0);
    expect(counts.take()).toEqual({ batches: [], uncounted: 0 });
  });

  it('holds nothing but the organisation, the link, the day and a number', () => {
    const counts = new MapOpenCounts();
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    const row = counts.take().batches[0]?.rows[0];
    expect(Object.keys(row ?? {}).sort()).toEqual(['attempts', 'day', 'linkId', 'opens', 'orgId']);
  });

  it('refuses a day that is not a calendar day', () => {
    const counts = new MapOpenCounts();
    for (const day of ['', '2026-12-19T10:00', '19/12/2026', '2026-1-1']) {
      expect(() => counts.record({ orgId: ORG_A, linkId: LINK_1, day })).toThrow(/YYYY-MM-DD/);
    }
    expect(counts.size).toBe(0);
  });

  it('is bounded: past its size a new link-day is not counted, and says how many opens that was', () => {
    const counts = new MapOpenCounts({ maxKeys: 2 });
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    counts.record({ orgId: ORG_A, linkId: LINK_2, day: '2026-12-19' });
    // Full: a third link-day is not held, but one already held keeps counting.
    counts.record({ orgId: ORG_B, linkId: LINK_1, day: '2026-12-19' });
    counts.record({ orgId: ORG_B, linkId: LINK_1, day: '2026-12-19' });
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    expect(counts.size).toBe(2);
    const { batches, uncounted } = counts.take();
    expect(uncounted).toBe(2);
    expect(plain(batches[0]?.rows ?? [])).toEqual([
      { linkId: LINK_1, day: '2026-12-19', opens: 2 },
      { linkId: LINK_2, day: '2026-12-19', opens: 1 },
    ]);
    // Said once.
    expect(counts.take().uncounted).toBe(0);
  });

  it('puts a failed batch back beside what was counted since, and gives it up at the third failure', () => {
    const counts = new MapOpenCounts();
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });

    const first = counts.take().batches[0];
    if (first === undefined) throw new Error('no batch');
    // An open is answered while the write is failing.
    counts.record({ orgId: ORG_A, linkId: LINK_1, day: '2026-12-19' });
    expect(counts.restore(first)).toBe(0);
    expect(counts.size).toBe(1);

    const second = counts.take().batches[0];
    if (second === undefined) throw new Error('no batch');
    expect(plain(second.rows)).toEqual([{ linkId: LINK_1, day: '2026-12-19', opens: 3 }]);
    expect(counts.restore(second)).toBe(0);

    const third = counts.take().batches[0];
    if (third === undefined) throw new Error('no batch');
    // Three writes of it rolled back: the three opens are dropped, and said.
    expect(counts.restore(third)).toBe(3);
    expect(counts.size).toBe(0);
  });
});

describe('mapOpenDay', () => {
  // 13:30 UTC on 19 December 2026: already the 20th in Adelaide (UTC+10:30 in summer).
  const at = new Date('2026-12-19T13:30:00Z');

  it('is the calendar day at the map’s site', () => {
    expect(mapOpenDay(at, 'Australia/Adelaide')).toBe('2026-12-20');
    expect(mapOpenDay(at, 'Australia/Perth')).toBe('2026-12-19');
    expect(mapOpenDay(at, 'America/Los_Angeles')).toBe('2026-12-19');
    // A second before midnight in Adelaide, and midnight itself.
    expect(mapOpenDay(new Date('2026-12-19T13:29:59Z'), 'Australia/Adelaide')).toBe('2026-12-19');
    expect(mapOpenDay(new Date('2026-12-18T13:30:00Z'), 'Australia/Adelaide')).toBe('2026-12-19');
  });

  it('is the UTC day for a map with no site, or a time zone the runtime does not know', () => {
    expect(mapOpenDay(at, null)).toBe('2026-12-19');
    expect(mapOpenDay(at, 'Not/A_Zone')).toBe('2026-12-19');
    expect(mapOpenDay(at, '')).toBe('2026-12-19');
    expect(mapOpenDay(new Date('2026-12-19T23:59:59.999Z'), null)).toBe('2026-12-19');
    expect(mapOpenDay(new Date('2026-12-20T00:00:00Z'), null)).toBe('2026-12-20');
  });
});

import { describe, expect, it } from 'vitest';
import { mapOpenDay } from './map-day.ts';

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

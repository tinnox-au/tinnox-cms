import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { inWindow, parseWindow, resolveZone, type UpdateWindow } from './schedule.ts';
import { instantArb, windowArb, zoneArb } from './schedule.test-support.ts';

// The update window (docs/linux-player-update-design.md, section 5.3; schedule.ts): for any
// instant, zone and window, inWindow agrees with an oracle that reads the zone's offset instead of
// its wall clock and walks the window a minute at a time. D11: every run draws a fresh seed, and a
// failure prints the seed and the shrunk counterexample. A counterexample is committed in
// schedule.test.ts as a plain example test with its fix, never as a seed or path.

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's offset from UTC at `ms`, in minutes, read from its name ("GMT+10:30"). */
function offsetMinutes(ms: number, zone: string): number {
  let formatter = offsetFormatters.get(zone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    offsetFormatters.set(zone, formatter);
  }
  const name = formatter.formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value;
  if (name === 'GMT') return 0;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name ?? '');
  if (match === null) throw new Error(`no offset in ${String(name)}`);
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** The local minute of the day: UTC minutes plus the offset, a day at a time. */
const oracleMinute = (ms: number, zone: string): number =>
  (((Math.floor(ms / MINUTE_MS) + offsetMinutes(ms, zone)) % DAY_MINUTES) + DAY_MINUTES) %
  DAY_MINUTES;

/** Inside when the walk from the start, one minute at a time up to the end, meets the minute. */
function oracleInside(minute: number, window: UpdateWindow): boolean {
  for (let at = window.start; at !== window.end; at = (at + 1) % DAY_MINUTES) {
    if (at === minute) return true;
  }
  return false;
}

const clock = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

describe('the update window generators: self-checks', () => {
  it('every window is one the window file can hold, and every zone one the updater takes', () => {
    fc.assert(
      fc.property(windowArb, zoneArb, (window, zone) => {
        const file = { version: 1, start: clock(window.start), end: clock(window.end) };
        expect(parseWindow(Buffer.from(JSON.stringify(file)))).toEqual(window);
        // Under its own name or the one Intl prefers (Asia/Kathmandu reads as Asia/Katmandu).
        expect(resolveZone(zone).kind).toBe('zone');
      }),
    );
  });
});

describe('the update window: properties', () => {
  it('inWindow agrees with a minute-by-minute oracle for any instant, zone and window', () => {
    fc.assert(
      fc.property(instantArb, zoneArb, windowArb, (ms, zone, window) => {
        expect(inWindow(ms, zone, window)).toBe(oracleInside(oracleMinute(ms, zone), window));
      }),
      { numRuns: 1_000 },
    );
  });
});

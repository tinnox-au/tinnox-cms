// fast-check generators for the update window of schedule.ts (schedule.property.test.ts).
//
// Choosing a generator: a zone is one of a list chosen for its rules, not any zone of the
// database: whole hours with and without daylight saving, half and quarter hours, a change of
// half an hour (Lord Howe), and both hemispheres. An instant is any millisecond from 2000 to
// 2100, or one at a minute's edge, where a reading of the local minute that is out by one shows.
// A window is any the window file can hold: a start and a length of 30 minutes to a day less a
// minute, across midnight or not.
import fc from 'fast-check';
import { WINDOW_MIN_MINUTES, type UpdateWindow } from './schedule.ts';

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;

export const ZONES: readonly string[] = [
  'Australia/Sydney',
  'Australia/Perth',
  'Australia/Brisbane',
  'Australia/Adelaide',
  'Australia/Darwin',
  'Australia/Lord_Howe',
  'Pacific/Auckland',
  'Pacific/Chatham',
  'Asia/Kathmandu',
  'Asia/Kolkata',
  'America/St_Johns',
  'America/New_York',
  'Europe/London',
  'Etc/GMT-14',
];

export const zoneArb: fc.Arbitrary<string> = fc.constantFrom(...ZONES);

const FROM_MS = Date.UTC(2000, 0, 1);
const TO_MS = Date.UTC(2100, 0, 1);

export const instantArb: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: FROM_MS, max: TO_MS }),
  fc
    .tuple(
      fc.integer({ min: FROM_MS / MINUTE_MS, max: TO_MS / MINUTE_MS }),
      fc.integer({ min: -1, max: 1 }),
    )
    .map(([minute, offset]) => minute * MINUTE_MS + offset),
);

export const windowArb: fc.Arbitrary<UpdateWindow> = fc
  .tuple(
    fc.nat({ max: DAY_MINUTES - 1 }),
    fc.integer({ min: WINDOW_MIN_MINUTES, max: DAY_MINUTES - 1 }),
  )
  .map(([start, length]) => ({ start, end: (start + length) % DAY_MINUTES }));

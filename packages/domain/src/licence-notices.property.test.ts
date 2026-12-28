import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LicenceNoticeKind } from '@tinnox/contracts';
import type { LicenceGrant } from './licence.ts';
import {
  dueNotices,
  holdFromOf,
  holdOf,
  parkedRowsOf,
  startOfHoldDay,
  type NoticeRecord,
} from './licence-notices.ts';

// docs/licence-email-phase-design.md sections 4.1, 4.2, 6.1 and 6.10, and D11: every run draws a
// fresh seed. The expected days and hours come from Intl's Sydney wall clock and plain calendar
// arithmetic, not from the code under test. Days are drawn from 2026 to 2030, so many periods
// cross a change of the clocks (first Sunday of April and of October).

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const wall = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Australia/Sydney',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** Sydney's wall clock at `t`: YYYY-MM-DD HH:mm. */
function sydney(t: number): string {
  const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of wall.formatToParts(t)) p[type] = value;
  return `${p.year ?? ''}-${p.month ?? ''}-${p.day ?? ''} ${p.hour ?? ''}:${p.minute ?? ''}`;
}

const dateOf = (t: number): string => sydney(t).slice(0, 10);

const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The instant Sydney's clock reads `date` `hh`:00, found by trying both offsets. */
function wallInstant(date: string, hh: string): number {
  for (const offset of [10, 11]) {
    const t = Date.parse(`${date}T${hh}:00:00Z`) - offset * HOUR_MS;
    if (sydney(t) === `${date} ${hh}:00`) return t;
  }
  throw new Error(`no ${hh}:00 on ${date}`);
}

const dayArb = fc.integer({ min: 0, max: 4 * 365 }).map((n) => addDays('2026-01-01', n));

describe('holdFromOf: properties', () => {
  it('is 05:00 Sydney on the 31st day after the day of sending, whatever the clocks do', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.parse('2026-01-01'), max: Date.parse('2030-12-31') }),
        (sentAt) => {
          const day = dateOf(sentAt);
          const hold = holdFromOf(sentAt);
          expect(sydney(hold)).toBe(`${addDays(day, 31)} 05:00`);
          expect(startOfHoldDay(hold)).toBe(wallInstant(addDays(day, 31), '00'));
        },
      ),
    );
  });
});

/** Each rule's ending steps as the design's table gives them: kind and days before L. */
const POLICY: Record<'yearly' | 'monthly' | 'trial', [LicenceNoticeKind, number][]> = {
  yearly: [
    ['ending_60', 59],
    ['ending_14', 13],
    ['ending_1', 0],
  ],
  monthly: [['ending_7', 6]],
  trial: [
    ['ending_3', 2],
    ['ending_1', 0],
  ],
};

const coverArb = fc.oneof(
  fc.record({ rule: fc.constant('yearly' as const), days: fc.integer({ min: 60, max: 800 }) }),
  fc.record({ rule: fc.constant('monthly' as const), days: fc.integer({ min: 8, max: 59 }) }),
  fc.record({ rule: fc.constant('trial' as const), days: fc.constantFrom(7, 30) }),
);

describe('dueNotices: properties', () => {
  it('warns on the right Sydney day at 09:00, and not a millisecond before, across the clock changes', () => {
    fc.assert(
      fc.property(dayArb, coverArb, (first, { rule, days }) => {
        const grant: LicenceGrant = {
          screens: 3,
          startsAt: wallInstant(first, '00'),
          endsAt: wallInstant(addDays(first, days), '00'),
          trial: rule === 'trial',
        };
        const last = addDays(first, days - 1);
        const notices: NoticeRecord[] = [];
        for (const [kind, before] of POLICY[rule]) {
          const nine = wallInstant(addDays(last, -before), '09');
          const base = { grants: [grant], paid: [], inUse: 0, parked: new Set<string>() };
          const flags = { renewsAutomatically: false, holdsOff: false };
          expect(dueNotices({ ...base, ...flags, notices }, nine - 1)).toEqual([]);
          expect(dueNotices({ ...base, ...flags, notices }, nine).map((n) => n.kind)).toEqual([
            kind,
          ]);
          notices.push({
            kind,
            about: grant.endsAt,
            displayId: null,
            sentAt: nine,
            closedAt: null,
          });
        }
      }),
    );
  });

  it('sends ended at 09:00 on the first day of the lock, and held at 09:00 on H', () => {
    fc.assert(
      fc.property(dayArb, fc.integer({ min: 60, max: 400 }), (first, days) => {
        const grant: LicenceGrant = {
          screens: 3,
          startsAt: wallInstant(first, '00'),
          endsAt: wallInstant(addDays(first, days), '00'),
          trial: false,
        };
        const base = {
          grants: [grant],
          paid: [],
          inUse: 0,
          parked: new Set<string>(),
          renewsAutomatically: false,
          holdsOff: false,
        };
        const endedAt = wallInstant(addDays(first, days), '09');
        expect(dueNotices({ ...base, notices: [] }, endedAt - 1)).toEqual([]);
        expect(dueNotices({ ...base, notices: [] }, endedAt).map((n) => n.kind)).toEqual(['ended']);
        const ended: NoticeRecord = {
          kind: 'ended',
          about: grant.endsAt,
          displayId: null,
          sentAt: endedAt,
          closedAt: null,
        };
        const heldAt = wallInstant(addDays(first, days + 31), '09');
        const before = [
          ended,
          ...(['hold_7', 'hold_1'] as const).map((kind) => ({ ...ended, kind })),
        ];
        expect(dueNotices({ ...base, notices: before }, heldAt - 1)).toEqual([]);
        expect(dueNotices({ ...base, notices: before }, heldAt).map((n) => n.kind)).toEqual([
          'held',
        ]);
      }),
    );
  });

  it('does not depend on the order of the licences or of the notices', () => {
    const grantArb = fc
      .tuple(dayArb, fc.integer({ min: 0, max: 120 }), fc.boolean())
      .map(([first, days, trial]) => ({
        screens: 2,
        startsAt: wallInstant(first, '00'),
        endsAt: wallInstant(addDays(first, days), '00'),
        trial,
      }));
    fc.assert(
      fc.property(
        fc.array(grantArb, { maxLength: 5 }),
        // Whether each was written by a payment: then no notice went about its end.
        fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
        fc.integer({ min: Date.parse('2026-01-01'), max: Date.parse('2030-12-31') }),
        (grants, byPayment, now) => {
          const paid = grants.filter((_, i) => byPayment[i]);
          const notices: NoticeRecord[] = grants.flatMap((g, i) =>
            byPayment[i]
              ? []
              : [
                  {
                    kind: i % 2 === 0 ? 'ending_14' : 'ended',
                    about: g.endsAt,
                    displayId: null,
                    sentAt: g.endsAt - DAY_MS,
                    closedAt: null,
                  },
                ],
          );
          const facts = {
            inUse: 3,
            parked: new Set<string>(),
            renewsAutomatically: false,
            holdsOff: false,
          };
          expect(
            dueNotices(
              {
                ...facts,
                grants: [...grants].reverse(),
                paid: [...paid].reverse(),
                notices: [...notices].reverse(),
              },
              now,
            ),
          ).toEqual(dueNotices({ ...facts, grants, paid, notices }, now));
        },
      ),
    );
  });
});

describe('holdOf: properties of a parked screen', () => {
  it('holds it from 05:00 of its first licensed day with 31 licensed days before it, from the day of its e-mail', () => {
    // Licensed for the first days, then by turns not and again: the periods' lengths in days.
    const lengths = fc.array(fc.integer({ min: 1, max: 25 }), { minLength: 1, maxLength: 9 });
    fc.assert(
      fc.property(
        dayArb,
        lengths,
        fc.integer({ min: 0, max: 23 }),
        fc.nat(),
        fc.integer({ min: 0, max: 23 }),
        (start, periods, sentHour, dayPick, hour) => {
          const grants: LicenceGrant[] = [];
          const licensed: boolean[] = [];
          periods.forEach((length, i) => {
            if (i % 2 === 0) {
              grants.push({
                screens: 1,
                startsAt: wallInstant(addDays(start, licensed.length), '00'),
                endsAt: wallInstant(addDays(start, licensed.length + length), '00'),
                trial: false,
              });
            }
            licensed.push(...Array<boolean>(length).fill(i % 2 === 0));
          });
          const day = dayPick % licensed.length;
          fc.pre(licensed[day] === true && (day > 0 || hour >= sentHour));
          // 02:00 does not exist on the day the clocks go forward.
          const at = (d: number, h: number) =>
            wallInstant(addDays(start, d), String(h === 2 ? 3 : h).padStart(2, '0'));
          const holdDay = licensed.findIndex(
            (counts, d) => counts && licensed.slice(0, d).filter(Boolean).length >= 31,
          );
          const now = at(day, hour);
          const held = holdDay !== -1 && now >= at(holdDay, 5);
          const sentAt = at(0, sentHour);
          const notices: NoticeRecord[] = [
            { kind: 'parked', about: sentAt, displayId: 'a', sentAt, closedAt: null },
          ];
          expect(holdOf({ grants, notices, displayId: 'a', holdsOff: false }, now)).toBe(
            held ? 'held_while_parked' : 'not_held',
          );
        },
      ),
    );
  });
});

describe('parkedRowsOf: properties', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const always: LicenceGrant[] = [
    { screens: 1, startsAt: 0, endsAt: Date.parse('2099-01-01'), trial: false },
  ];
  it('leaves, from 09:00, exactly one open row per parked screen and none for another', () => {
    fc.assert(
      fc.property(
        fc.subarray(ids),
        fc.subarray(ids),
        dayArb,
        fc.integer({ min: 9, max: 23 }),
        (parkedIds, rowIds, day, hour) => {
          const now = wallInstant(day, String(hour).padStart(2, '0'));
          const rows: NoticeRecord[] = rowIds.map((id) => ({
            kind: 'parked',
            about: now - DAY_MS,
            displayId: id,
            sentAt: now - DAY_MS,
            closedAt: null,
          }));
          const parked = new Set(parkedIds);
          const { open, close } = parkedRowsOf({ grants: always, notices: rows, parked }, now);
          const after = new Set([...rowIds.filter((id) => !close.includes(id)), ...open]);
          expect([...after].sort()).toEqual([...parked].sort());
          expect(open.length + rowIds.length - close.length).toBe(parked.size);
        },
      ),
    );
  });
});

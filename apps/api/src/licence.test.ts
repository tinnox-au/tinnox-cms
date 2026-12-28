/**
 * The pure part of the licence service (./licence.ts): rows mapped to the domain's grants, the
 * order and cap of the session's list, the state over every row, and instants as UTC strings.
 * The rules themselves are packages/domain's and tested there; the reads on a real database are
 * apps/api/test/licence-session.integration.test.ts. Also the screen limit of a pairing claim
 * (spec 6.2 and 6.5): its rule, lock and counts on a fake connection, and its words; the claim
 * through the API is tests/integration/licence-claim.test.ts.
 */
import { LICENCE_SUMMARY_MAX, LicenceSummarySchema, UtcTimestampSchema } from '@tinnox/contracts';
import { licenceStateOf, licenceStatusOf } from '@tinnox/domain';
import { readOrg, withCountedLimit, type OrgReadTx, type OrgTx } from '@tinnox/db';
import { databaseOn, testOrgId, withOrg, type Pool } from '@tinnox/db/testing';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AppContext } from './context.ts';
import { loadStatusViews } from './display-state.ts';
import { HttpError } from './errors.ts';
import {
  licenceGrantOf,
  licenceLimitReached,
  licenceStateOfRows,
  licenceSummaryOfRows,
  newestFirst,
  readLicenceState,
  readLicenceSummary,
  readPayInvoice,
  screenLimitMessage,
  screenLimitOfClaim,
  type LicenceRow,
  type OfferRow,
  emergencyRestrictedMessage,
  emergencyRestrictionOf,
  licenceRestricted,
  parkingOf,
  restrictedMessageAllowed,
} from './licence.ts';

const DAY = 86_400_000;
const NOW = new Date('2027-03-15T02:30:00.000Z');
const at = (days: number): Date => new Date(NOW.getTime() + days * DAY);
/** No notice handed over, holds on: what the hold fields read with nothing to rest on. */
const NO_HOLD = { notices: [], holdsOff: false } as const;

let drawn = 0;
/** A licence number of its own for each row, counted (the order's last key compares it). */
function number(): string {
  drawn += 1;
  const digits = String(drawn).padStart(8, '0');
  return `TNX-${digits.slice(0, 4)}-${digits.slice(4)}`;
}

function row(o: Partial<LicenceRow> & { from: number; to: number }): LicenceRow {
  const { from, to, ...rest } = o;
  return {
    licence_number: number(),
    plan: 'professional',
    screens: 20,
    starts_at: at(from),
    ends_at: at(to),
    created_at: at(Math.min(from, 0)),
    reason: 'contract',
    offer_id: null,
    ...rest,
  };
}

describe('licenceGrantOf', () => {
  it('maps a row to epoch milliseconds and its screens', () => {
    const r = row({ from: -10, to: 20, screens: 7 });
    expect(licenceGrantOf(r)).toEqual({
      screens: 7,
      startsAt: at(-10).getTime(),
      endsAt: at(20).getTime(),
      trial: false,
    });
  });

  it('refuses a column that is not a timestamp', () => {
    const r = { ...row({ from: 0, to: 1 }), ends_at: new Date(Number.NaN) };
    expect(() => licenceGrantOf(r)).toThrow(/ends_at/);
    expect(() =>
      licenceGrantOf({ ...r, starts_at: '2027-01-01' as unknown as Date, ends_at: at(1) }),
    ).toThrow(/starts_at/);
  });
});

describe('newestFirst', () => {
  it('orders by start, then by when written, then by number, newest first', () => {
    const late = row({ from: 30, to: 60 });
    const sameStartOlder = row({ from: 10, to: 40, created_at: at(-5) });
    const sameStartNewer = row({ from: 10, to: 40, created_at: at(-1) });
    const tieA = { ...sameStartNewer, licence_number: 'TNX-AAAA-0000' };
    const tieB = { ...sameStartNewer, licence_number: 'TNX-BBBB-0000' };
    const early = row({ from: -100, to: 100 });
    const sorted = [early, tieB, sameStartOlder, late, tieA].sort(newestFirst);
    expect(sorted).toEqual([late, tieA, tieB, sameStartOlder, early]);
  });

  it('puts the later start first even when it was written earlier', () => {
    // A renewal written ahead of time, and a licence written today with an earlier --from.
    const renewal = row({ from: 30, to: 395, created_at: at(-10) });
    const backdated = row({ from: -400, to: -35, created_at: at(0) });
    expect([backdated, renewal].sort(newestFirst)).toEqual([renewal, backdated]);
    expect([renewal, backdated].sort(newestFirst)).toEqual([renewal, backdated]);
  });

  it('is a total order: any arrangement of the rows sorts the same', () => {
    const [a, b, c, d, e] = [
      row({ from: 0, to: 0 }),
      row({ from: 0, to: 0 }),
      row({ from: 5, to: 9 }),
      row({ from: -3, to: 9 }),
      row({ from: -3, to: 9, created_at: at(-4) }),
    ];
    const once = [a, b, c, d, e].sort(newestFirst);
    expect(once).toEqual([c, a, b, d, e]);
    expect([e, d, c, b, a].sort(newestFirst)).toEqual(once);
    expect([c, a, e, b, d].sort(newestFirst)).toEqual(once);
  });
});

describe('licenceSummaryOfRows', () => {
  it('lists each licence with its status and its instants as UTC strings', () => {
    const current = row({ from: -30, to: 335, plan: 'essential', screens: 12 });
    const upcoming = row({ from: 335, to: 700, plan: 'custom', screens: 30 });
    const ended = row({ from: -400, to: -30 });
    const voided = row({ from: 2, to: 2 });
    const summary = licenceSummaryOfRows([ended, current, voided, upcoming], NOW, 4, NO_HOLD, null);
    expect(summary).toEqual({
      state: 'active',
      screens: { limit: 12, inUse: 4, drop: null },
      // The upcoming licence starts where the current one ends, so the cover runs on to its end.
      activeUntil: at(700).toISOString(),
      lockedSince: null,
      paidUntil: null,
      payInvoice: null,
      trial: false,
      holdFrom: null,
      held: false,
      licences: [
        {
          number: upcoming.licence_number,
          kind: 'licence',
          plan: 'custom',
          screens: 30,
          startsAt: at(335).toISOString(),
          endsAt: at(700).toISOString(),
          status: 'upcoming',
        },
        {
          number: voided.licence_number,
          kind: 'licence',
          plan: 'professional',
          screens: 20,
          startsAt: at(2).toISOString(),
          endsAt: at(2).toISOString(),
          status: 'void',
        },
        {
          number: current.licence_number,
          kind: 'licence',
          plan: 'essential',
          screens: 12,
          startsAt: at(-30).toISOString(),
          endsAt: at(335).toISOString(),
          status: 'current',
        },
        {
          number: ended.licence_number,
          kind: 'licence',
          plan: 'professional',
          screens: 20,
          startsAt: at(-400).toISOString(),
          endsAt: at(-30).toISOString(),
          status: 'ended',
        },
      ],
    });
    expect(LicenceSummarySchema.safeParse(summary).success).toBe(true);
    for (const item of summary.licences) {
      expect(UtcTimestampSchema.safeParse(item.startsAt).success).toBe(true);
      expect(item.endsAt.endsWith('Z')).toBe(true);
    }
  });

  it("gives each listed licence the domain's status at the same now", () => {
    const rows = [row({ from: -5, to: 5 }), row({ from: -9, to: -5 }), row({ from: 9, to: 9 })];
    const summary = licenceSummaryOfRows(rows, NOW, 0, NO_HOLD, null);
    const byNumber = new Map(rows.map((r) => [r.licence_number, r]));
    for (const item of summary.licences) {
      const source = byNumber.get(item.number);
      if (source === undefined) throw new Error('a listed licence that was not given');
      expect(item.status).toBe(licenceStatusOf(licenceGrantOf(source), NOW.getTime()));
    }
  });

  it('works the state out from every row while it lists only the newest 50', () => {
    // The one licence that counts now started before every other: it is not listed.
    const counting = row({ from: -3000, to: 600, screens: 45 });
    const voids = Array.from({ length: LICENCE_SUMMARY_MAX + 5 }, (_, i) =>
      row({ from: -2000 + i, to: -2000 + i }),
    );
    const summary = licenceSummaryOfRows([counting, ...voids], NOW, 0, NO_HOLD, null);
    expect(summary.licences).toHaveLength(LICENCE_SUMMARY_MAX);
    expect(summary.licences.map((item) => item.number)).not.toContain(counting.licence_number);
    expect(summary.licences.map((item) => item.number)).toEqual(
      [...voids]
        .reverse()
        .slice(0, LICENCE_SUMMARY_MAX)
        .map((r) => r.licence_number),
    );
    expect(summary).toMatchObject({
      state: 'active',
      screens: { limit: 45 },
      activeUntil: at(600).toISOString(),
    });
    expect(LicenceSummarySchema.safeParse(summary).success).toBe(true);
  });

  it('says tryout with no licence, and locked since the latest end once all have ended', () => {
    expect(licenceSummaryOfRows([], NOW, 0, NO_HOLD, null)).toEqual({
      state: 'tryout',
      screens: { limit: 0, inUse: 0, drop: null },
      activeUntil: null,
      lockedSince: null,
      paidUntil: null,
      payInvoice: null,
      trial: false,
      holdFrom: null,
      held: false,
      licences: [],
    });
    const summary = licenceSummaryOfRows(
      [row({ from: -90, to: -10 }), row({ from: -200, to: -60 }), row({ from: 5, to: 5 })],
      NOW,
      3,
      NO_HOLD,
      null,
    );
    expect(summary).toMatchObject({
      state: 'locked',
      screens: { limit: 0, inUse: 3, drop: null },
      activeUntil: null,
      lockedSince: at(-10).toISOString(),
    });
  });

  it('announces a drop of the limit that would park screens, from 14 days before it (parked screens, section 3.10)', () => {
    const base = row({ from: -100, to: 300, screens: 20 });
    const topUp = (to: number) => row({ from: -10, to, screens: 5 });
    // 25 in use on 25 licences: the top-up's end parks 5.
    expect(licenceSummaryOfRows([base, topUp(14)], NOW, 25, NO_HOLD, null).screens).toEqual({
      limit: 25,
      inUse: 25,
      drop: { at: at(14).toISOString(), limit: 20 },
    });
    // 15 days ahead is past the notice: nothing yet.
    expect(licenceSummaryOfRows([base, topUp(15)], NOW, 25, NO_HOLD, null).screens.drop).toBeNull();
    // Screens that still fit: no drop to announce.
    expect(licenceSummaryOfRows([base, topUp(14)], NOW, 20, NO_HOLD, null).screens.drop).toBeNull();
    // The end of all cover is the lock, which activeUntil announces.
    expect(licenceSummaryOfRows([topUp(10)], NOW, 5, NO_HOLD, null).screens.drop).toBeNull();
    expect(
      LicenceSummarySchema.safeParse(
        licenceSummaryOfRows([base, topUp(14)], NOW, 25, NO_HOLD, null),
      ).success,
    ).toBe(true);
  });

  it('gives the hold day of rule A once `ended` about this lock was handed over, and held from it (e-mail phase, section 6.6)', () => {
    const rows = [row({ from: -90, to: -10 })];
    // `ended` handed over at 14:30 Friday 5 March 2027 AEDT; H is 05:00 Monday 5 April AEST.
    const H = '2027-04-04T19:00:00.000Z';
    const ended = (about: Date, sentAt: Date) =>
      ({
        kind: 'ended',
        about: about.getTime(),
        displayId: null,
        sentAt: sentAt.getTime(),
        closedAt: null,
      }) as const;
    const told = {
      notices: [ended(at(-10), new Date(at(-10).getTime() + 3_600_000))],
      holdsOff: false,
    };
    const before = licenceSummaryOfRows(rows, NOW, 2, told, null);
    expect(before).toMatchObject({ state: 'locked', holdFrom: H, held: false });
    expect(LicenceSummarySchema.safeParse(before).success).toBe(true);
    expect(licenceSummaryOfRows(rows, new Date(Date.parse(H) - 1), 2, told, null)).toMatchObject({
      held: false,
    });
    expect(licenceSummaryOfRows(rows, new Date(H), 2, told, null)).toMatchObject({
      holdFrom: H,
      held: true,
    });
    // Holds off: neither, so the banner reads as before the hold (section 6.9).
    expect(
      licenceSummaryOfRows(rows, new Date(H), 2, { ...told, holdsOff: true }, null),
    ).toMatchObject({
      holdFrom: null,
      held: false,
    });
    // An `ended` about an earlier lock, or none handed over: nothing to rest on.
    const earlier = { notices: [ended(at(-60), at(-60))], holdsOff: false };
    expect(licenceSummaryOfRows(rows, new Date(H), 2, earlier, null)).toMatchObject({
      holdFrom: null,
      held: false,
    });
    expect(licenceSummaryOfRows(rows, new Date(H), 2, NO_HOLD, null)).toMatchObject({
      holdFrom: null,
      held: false,
    });
    // Active, or try-out: no organisation hold, whatever the notices.
    const active = [row({ from: -10, to: 300 })];
    expect(licenceSummaryOfRows(active, new Date(H), 2, told, null)).toMatchObject({
      holdFrom: null,
      held: false,
    });
  });

  it('[B26.5] carries no staff field: exactly the keys of the contract', () => {
    const summary = licenceSummaryOfRows([row({ from: -1, to: 1 })], NOW, 0, NO_HOLD, null);
    expect(Object.keys(summary).sort()).toEqual([
      'activeUntil',
      'held',
      'holdFrom',
      'licences',
      'lockedSince',
      'paidUntil',
      'payInvoice',
      'screens',
      'state',
      'trial',
    ]);
    expect(Object.keys(summary.licences[0] ?? {}).sort()).toEqual([
      'endsAt',
      'kind',
      'number',
      'plan',
      'screens',
      'startsAt',
      'status',
    ]);
  });

  it('refuses a plan this build does not know rather than list it', () => {
    expect(() =>
      licenceSummaryOfRows([row({ from: -1, to: 1, plan: 'gold' })], NOW, 0, NO_HOLD, null),
    ).toThrow(/plan/);
  });
});

describe('the last day a payment bought, in the summary (docs/licence-stripe-design.md section 7.2)', () => {
  const paidUntil = (...rows: LicenceRow[]) =>
    licenceSummaryOfRows(rows, NOW, 0, NO_HOLD, null).paidUntil;
  const paid = (from: number, to: number) =>
    row({ from, to, reason: 'payment', offer_id: '00000000-0000-4000-8000-00000000000a' });

  it('is the end of the cover when a paid licence ends it, now or once it has ended', () => {
    expect(paidUntil(paid(-10, 20))).toBe(at(20).toISOString());
    // The next month, paid ahead, and a licence on paper that a paid one carries on.
    expect(paidUntil(paid(-10, 20), paid(20, 51))).toBe(at(51).toISOString());
    expect(paidUntil(row({ from: -300, to: 20 }), paid(20, 51))).toBe(at(51).toISOString());
    expect(paidUntil(paid(-40, -10))).toBe(at(-10).toISOString());
    // A licence on paper that ends then too changes nothing.
    expect(paidUntil(paid(-10, 20), row({ from: -300, to: 20 }))).toBe(at(20).toISOString());
    // Paid during the trial, which still counts alone.
    expect(paidUntil(row({ from: -2, to: 5, reason: 'trial' }), paid(5, 36))).toBe(
      at(36).toISOString(),
    );
  });

  it('is null when a licence on paper or a trial ends it, and in a try-out', () => {
    expect(paidUntil(paid(-10, 20), row({ from: -10, to: 21 }))).toBeNull();
    expect(paidUntil(paid(-40, -10), row({ from: -40, to: -9 }))).toBeNull();
    // Paid for days that nothing joins to the cover.
    expect(paidUntil(row({ from: -10, to: 20 }), paid(25, 55))).toBeNull();
    expect(paidUntil(row({ from: -10, to: 20, reason: 'trial' }))).toBeNull();
    expect(paidUntil(row({ from: -40, to: -10, reason: 'trial' }))).toBeNull();
    expect(paidUntil()).toBeNull();
    expect(paidUntil(paid(5, 35))).toBeNull();
  });

  it('passes over a void licence, also one voided at the very end of the cover', () => {
    expect(paidUntil(row({ from: -10, to: 20 }), paid(20, 20))).toBeNull();
    expect(paidUntil(row({ from: -40, to: -10 }), paid(-10, -10))).toBeNull();
  });
});

describe('a trial in the summary (docs/licence-trials-design.md section 4.2)', () => {
  it('marks a trial as a trial while it alone counts, and each item by its kind, never its reason', () => {
    const trial = row({ from: -2, to: 5, screens: 3, reason: 'trial' });
    const coming = row({ from: 5, to: 365, screens: 2 });
    const summary = licenceSummaryOfRows([trial, coming], NOW, 0, NO_HOLD, null);
    expect(summary).toMatchObject({ state: 'active', trial: true, screens: { limit: 3 } });
    expect(summary.licences.map((item) => [item.number, item.kind])).toEqual([
      [coming.licence_number, 'licence'],
      [trial.licence_number, 'trial'],
    ]);
    expect(JSON.stringify(summary)).not.toMatch(/reason|contract/);
    expect(LicenceSummarySchema.safeParse(summary).success).toBe(true);
  });

  it('is not a trial while a licence counts beside it, and is one when locked after a trial alone', () => {
    const trial = row({ from: -2, to: 5, screens: 3, reason: 'trial' });
    expect(
      licenceSummaryOfRows([trial, row({ from: -1, to: 365, screens: 2 })], NOW, 0, NO_HOLD, null),
    ).toMatchObject({ state: 'active', trial: false, screens: { limit: 5 } });
    expect(
      licenceSummaryOfRows(
        [row({ from: -40, to: -10, screens: 3, reason: 'trial' })],
        NOW,
        0,
        NO_HOLD,
        null,
      ),
    ).toMatchObject({ state: 'locked', trial: true });
    expect(licenceSummaryOfRows([], NOW, 0, NO_HOLD, null).trial).toBe(false);
    expect(licenceStateOfRows([trial], NOW)).toMatchObject({ state: 'active', trial: true });
  });
});

describe('licenceStateOfRows', () => {
  it("is the domain's state over every row, judged at the clock it is given", () => {
    const rows = [row({ from: -10, to: 1, screens: 3 }), row({ from: -4, to: 2, screens: 5 })];
    expect(licenceStateOfRows(rows, NOW)).toEqual({
      ...licenceStateOf(rows.map(licenceGrantOf), NOW.getTime()),
      trial: false,
    });
    expect(licenceStateOfRows(rows, NOW)).toMatchObject({ state: 'active', limit: 8 });
    expect(licenceStateOfRows(rows, at(3))).toEqual({
      state: 'locked',
      limit: 0,
      activeUntil: null,
      lockedSince: at(2).getTime(),
      trial: false,
    });
    expect(() => licenceStateOfRows(rows, new Date(Number.NaN))).toThrow(RangeError);
  });
});

describe('the handle the reads take (SCR-34)', () => {
  it('is the read-only one, so the session and a write both call them', () => {
    expectTypeOf(readLicenceState).parameter(0).toEqualTypeOf<OrgReadTx>();
    expectTypeOf(readLicenceSummary).parameter(0).toEqualTypeOf<OrgReadTx>();
    expectTypeOf(readPayInvoice).parameter(0).toEqualTypeOf<OrgReadTx>();
    const inAChange = async (write: OrgTx): Promise<void> => {
      await readLicenceState(write, NOW);
    };
    expect(inAChange).toBeTypeOf('function');
  });
});

describe('the reads on a connection', () => {
  const ORG = testOrgId('00000000-0000-4000-8000-000000000001');

  /**
   * A pool whose transaction answers the licence read with `rows`, the count with `inUse` and the
   * read of the offers with `offers`.
   */
  function poolAnswering(
    rows: readonly LicenceRow[],
    inUse: number,
    offers: readonly OfferRow[] = [],
  ) {
    const sent: string[] = [];
    const pool = {
      connect: () =>
        Promise.resolve({
          on: () => undefined,
          removeListener: () => undefined,
          release: () => undefined,
          query: (text: string) => {
            sent.push(text);
            if (text.includes('FROM licence_grant')) return Promise.resolve({ rows: [...rows] });
            if (text.includes('FROM licence_offer')) return Promise.resolve({ rows: [...offers] });
            if (text.includes('sec.screens_in_use'))
              return Promise.resolve({ rows: [{ in_use: inUse }] });
            return Promise.resolve({ rows: [] });
          },
        }),
    } as unknown as Pool;
    return { db: databaseOn(pool), sent };
  }

  // The licence that counts now is not the first row the database gives, nor the newest.
  const rows = [
    row({ from: -900, to: -500, screens: 2 }),
    row({ from: 400, to: 400 }),
    row({ from: -60, to: 3, screens: 9 }),
  ];
  // NOW is not the wall clock: at the wall clock (December 2026) the licence that counts at NOW
  // has not started, so a read that judged by the wall clock would not answer active.
  const later = at(5);

  it('readLicenceState judges every row by the clock it is given', async () => {
    const { db, sent } = poolAnswering(rows, 0);
    const state = await readOrg(db, ORG, (tx) => readLicenceState(tx, NOW));
    expect(state).toEqual(licenceStateOfRows(rows, NOW));
    expect(state).toMatchObject({ state: 'active', limit: 9, activeUntil: at(3).getTime() });
    expect(await readOrg(db, ORG, (tx) => readLicenceState(tx, later))).toEqual({
      state: 'locked',
      limit: 0,
      activeUntil: null,
      lockedSince: at(3).getTime(),
      trial: false,
    });
    const reads = sent.filter((text) => text.includes('licence_grant'));
    expect(reads).toHaveLength(2);
    for (const text of reads) {
      expect(text).toMatch(/WHERE org_id = app_org_id\(\)/);
      expect(text).not.toMatch(/request_ref|created_by/);
    }
  });

  it('readLicenceSummary gives the same state, the count read on the same handle, and the list', async () => {
    const { db, sent } = poolAnswering(rows, 6);
    const summary = await readOrg(db, ORG, (tx) => readLicenceSummary(tx, NOW, false));
    expect(summary).toEqual(licenceSummaryOfRows(rows, NOW, 6, NO_HOLD, null));
    expect(summary).toMatchObject({ state: 'active', screens: { limit: 9, inUse: 6 } });
    expect(sent.some((text) => text.includes('sec.screens_in_use'))).toBe(true);
    expect(sent.some((text) => text.includes('licence_notice'))).toBe(false);
    const lockedLater = await readOrg(db, ORG, (tx) => readLicenceSummary(tx, later, false));
    expect(lockedLater).toMatchObject({ state: 'locked', lockedSince: at(3).toISOString() });
    expect(lockedLater).toMatchObject({ holdFrom: null, held: false });
    // Only while locked, holds on, are the notices read, and only the organisation's own.
    const notices = sent.filter((text) => text.includes('licence_notice'));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/WHERE org_id = app_org_id\(\) AND kind = 'ended'/);
    await readOrg(db, ORG, (tx) => readLicenceSummary(tx, later, true));
    expect(sent.filter((text) => text.includes('licence_notice'))).toHaveLength(1);
  });

  /** An open monthly offer written today, which names no first day, unless `o` differs. */
  const offer = (o: Partial<OfferRow> = {}): OfferRow => ({
    id: '00000000-0000-4000-8000-00000000000a',
    interval: 'month',
    not_before: null,
    follows_offer_id: null,
    created_at: at(0),
    withdrawn_at: null,
    ...o,
  });
  const payInvoice = async (licences: readonly LicenceRow[], ...offers: OfferRow[]) => {
    const { db } = poolAnswering(licences, 0, offers);
    return readOrg(db, ORG, (tx) => readPayInvoice(tx, licences, NOW));
  };

  it('readPayInvoice hands the rule every fact it asks for (renewalByInvoice)', async () => {
    const [first, second] = [offer().id, '00000000-0000-4000-8000-00000000000b'];
    expect(await payInvoice([])).toBeNull();
    expect(await payInvoice([], offer())).toBe('month');
    expect(await payInvoice([], offer({ interval: 'year' }))).toBe('year');
    expect(await payInvoice([], offer({ withdrawn_at: at(-1) }))).toBeNull();
    // The offer of a licence, and the offer that one follows.
    const paidTo = (day: number) => row({ from: -20, to: day, reason: 'payment', offer_id: first });
    expect(await payInvoice([paidTo(5)], offer())).toBe('month');
    // Its next month is not taken yet (section 5.3).
    expect(await payInvoice([paidTo(10)], offer())).toBeNull();
    expect(await payInvoice([paidTo(5)], offer({ id: second }))).toBeNull();
    const next = { id: second, interval: 'year', follows_offer_id: first } as const;
    expect(await payInvoice([paidTo(10)], offer({ withdrawn_at: at(-1) }), offer(next))).toBe(
      'year',
    );
    // The first day.
    const paper = row({ from: -300, to: 10 });
    expect(await payInvoice([paper], offer({ not_before: at(10) }))).toBe('month');
    expect(await payInvoice([paper], offer({ not_before: at(9) }))).toBeNull();
    // When each was written: a licence that ran then makes the offer one for extra screens.
    const ended = (days: number) => row({ from: -30, to: -3, created_at: at(days) });
    expect(await payInvoice([ended(-6)], offer({ created_at: at(-5) }))).toBeNull();
    expect(await payInvoice([ended(-4)], offer({ created_at: at(-5) }))).toBe('month');
    expect(await payInvoice([ended(-6)], offer({ created_at: at(-2) }))).toBe('month');
    // A trial alone counts, which the reason says.
    expect(await payInvoice([row({ from: -2, to: 5, reason: 'trial' })], offer())).toBe('month');
    // A row the database cannot give is refused, not read as no offer.
    await expect(
      payInvoice([], offer({ created_at: new Date(Number.NaN) })),
    ).rejects.toBeInstanceOf(RangeError);
  });

  it("the session reads the organisation's offers by their interval and dates alone, and answers no offer's id", async () => {
    const paid = row({ from: -20, to: 10, reason: 'payment', offer_id: offer().id });
    const { db, sent } = poolAnswering([paid], 1, [offer({ not_before: at(10) })]);
    const summary = await readOrg(db, ORG, (tx) => readLicenceSummary(tx, NOW, false));
    expect(summary).toMatchObject({ paidUntil: at(10).toISOString(), payInvoice: 'month' });
    expect(LicenceSummarySchema.safeParse(summary).success).toBe(true);
    expect(JSON.stringify(summary)).not.toContain(offer().id);
    const reads = sent.filter((text) => text.includes('licence_offer'));
    expect(reads).toHaveLength(1);
    // Withdrawn offers too, and each of them: the rule asks what stood beside an offer.
    expect(reads[0]).toMatch(/WHERE org_id = app_org_id\(\)\s*$/);
    expect(reads[0]).not.toMatch(
      /\*|plan|screens|amount|currency|transfer|purchase|request_ref|created_by/,
    );
    // The write gate asks for no offer.
    await readOrg(db, ORG, (tx) => readLicenceState(tx, NOW));
    expect(sent.filter((text) => text.includes('licence_offer'))).toHaveLength(1);
  });

  it('the session hands the rule the licences that have ended and those that are void', async () => {
    const ended = row({ from: -30, to: -3, created_at: at(-30) });
    const voided = row({ from: -4, to: -4, created_at: at(-10) });
    for (const [licences, written] of [
      [[ended], -5],
      [[ended, voided], -2],
    ] as const) {
      const { db } = poolAnswering(licences, 0, [offer({ created_at: at(written) })]);
      const summary = await readOrg(db, ORG, (tx) => readLicenceSummary(tx, NOW, true));
      expect(summary).toMatchObject({ state: 'locked', payInvoice: null });
    }
  });

  it('the session judges the offers by the clock it is handed', async () => {
    // An offer written once the cover had ended renews it, and none does while it still runs.
    const { db } = poolAnswering([row({ from: -300, to: -1 })], 0, [offer()]);
    for (const [now, answer] of [
      [at(-2), { state: 'active', payInvoice: null }],
      [NOW, { state: 'locked', payInvoice: 'month' }],
    ] as const) {
      const summary = await readOrg(db, ORG, (tx) => readLicenceSummary(tx, now, true));
      expect(summary).toMatchObject(answer);
    }
  });

  it('loadStatusViews reads the notices only while a rule can hold: locked or a screen parked, holds on', async () => {
    const { db, sent } = poolAnswering(rows, 0);
    const views = (now: Date, licenceHoldsOff: boolean) => {
      const ctx = {
        now: () => now,
        config: { licenceHoldsOff, limits: { heartbeatStaleAfterSeconds: 60 } },
      } as unknown as AppContext;
      return readOrg(db, ORG, (tx) => loadStatusViews(tx, ctx, null));
    };
    const noticeReads = () => sent.filter((text) => text.includes('licence_notice'));
    // Active, and no screen in use (sec.displays_in_use answers none), so nothing is parked.
    await views(NOW, false);
    expect(sent.some((text) => text.includes('sec.displays_in_use'))).toBe(true);
    expect(noticeReads()).toHaveLength(0);
    // Locked, holds off: rule A could hold, but LICENCE_HOLDS_OFF reads nothing.
    await views(later, true);
    expect(noticeReads()).toHaveLength(0);
    // Locked, holds on: the one statement, the organisation's own.
    await views(later, false);
    expect(noticeReads()).toHaveLength(1);
    expect(noticeReads()[0]).toMatch(/WHERE org_id = app_org_id\(\) AND sent_at IS NOT NULL/);
  });
});

describe('the screen limit of a pairing claim (spec 6.2)', () => {
  const ORG = testOrgId('00000000-0000-4000-8000-000000000002');
  const DISPLAY = '00000000-0000-4000-8000-0000000000d1';

  /**
   * A claim of DISPLAY under `limit` on a fake connection whose count of screens in use is
   * `others` with DISPLAY left out and `all` with nothing left out (one more when DISPLAY
   * already uses a licence, and is then among the displays in use): what it decided, and the
   * statements it sent besides the transaction's own.
   */
  async function claimAt(
    others: number,
    limit: number,
    all = others,
  ): Promise<{ decided: string; sent: { text: string; values: unknown }[] }> {
    const sent: { text: string; values: unknown }[] = [];
    const pool = {
      connect: () =>
        Promise.resolve({
          on: () => undefined,
          removeListener: () => undefined,
          release: () => undefined,
          query: (text: string, values?: unknown) => {
            if (!/^(BEGIN|COMMIT|ROLLBACK)$|set_config/.test(text)) sent.push({ text, values });
            if (text.includes('AS in_org')) return Promise.resolve({ rows: [{ in_org: true }] });
            if (text.includes('sec.screens_in_use')) {
              return Promise.resolve({ rows: [{ in_use: others }] });
            }
            if (text.includes('sec.displays_in_use')) {
              return Promise.resolve({ rows: all > others ? [{ display_id: DISPLAY }] : [] });
            }
            return Promise.resolve({ rows: [] });
          },
        }),
    } as unknown as Pool;
    const decided = await withOrg(pool, ORG, (tx) =>
      withCountedLimit(
        tx,
        screenLimitOfClaim(DISPLAY, limit, (inUse) => `refused, ${String(inUse)} in use`),
        () => Promise.resolve('claimed'),
      ),
    );
    return { decided, sent };
  }

  it('claims a screen that uses no licence while one more fits under the limit, and refuses it once the screens in use fill the limit or pass it', async () => {
    expect((await claimAt(0, 1)).decided).toBe('claimed');
    expect((await claimAt(1, 1)).decided).toBe('refused, 1 in use');
    expect((await claimAt(119, 120)).decided).toBe('claimed');
    expect((await claimAt(120, 120)).decided).toBe('refused, 120 in use');
    // Over the limit: a licence ended while more screens were connected (spec section 9).
    expect((await claimAt(37, 20)).decided).toBe('refused, 37 in use');
  });

  it('never refuses a claim of a screen that already uses a licence: under, at and over the limit, it adds none', async () => {
    expect((await claimAt(0, 1, 1)).decided).toBe('claimed');
    expect((await claimAt(1, 2, 2)).decided).toBe('claimed');
    expect((await claimAt(1, 1, 2)).decided).toBe('claimed');
    expect((await claimAt(2, 1, 3)).decided).toBe('claimed');
    expect((await claimAt(36, 20, 37)).decided).toBe('claimed');
  });

  it("takes the 'screen_licence' lock, then counts with the claimed screen left out, then claims while one more fits", async () => {
    const { sent } = await claimAt(0, 1);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.text).toContain('pg_advisory_xact_lock');
    expect(sent[0]?.values).toEqual(['screen_licence']);
    expect(sent[1]).toEqual({ text: 'SELECT sec.screens_in_use($1) AS in_use', values: [DISPLAY] });
  });

  it('when one more does not fit, asks under the lock, after the count, which screens use a licence, to see whether this one already does', async () => {
    for (const [others, limit, all] of [
      [1, 1, 1],
      [2, 1, 3],
    ] as const) {
      const { sent } = await claimAt(others, limit, all);
      expect(sent.map((statement) => statement.values)).toEqual([
        ['screen_licence'],
        [DISPLAY],
        undefined,
      ]);
      expect(sent[2]?.text).toBe('SELECT display_id FROM sec.displays_in_use() AS display_id');
    }
  });

  it("says a trial's screens are in use at a trial's limit (docs/licence-trials-design.md 3.7), and keeps the licence words over it", () => {
    expect(screenLimitMessage(3, 3, true)).toBe(
      "This trial's 3 screens are in use. Ask TINNOX for a licence, or disconnect a screen.",
    );
    expect(screenLimitMessage(1, 1, true)).toBe(
      "This trial's 1 screen is in use. Ask TINNOX for a licence, or disconnect a screen.",
    );
    expect(screenLimitMessage(5, 3, true)).toBe(screenLimitMessage(5, 3, false));
    expect(licenceLimitReached(3, 3, true).message).toBe(screenLimitMessage(3, 3, true));
  });

  it('names what the customer reads (spec 6.5): at the limit that every licence is in use, over it both numbers, one licence in the singular', () => {
    expect(screenLimitMessage(120, 120, false)).toBe(
      'All 120 screen licences are in use. Ask TINNOX for more, or disconnect a screen.',
    );
    expect(screenLimitMessage(2, 2, false)).toBe(
      'All 2 screen licences are in use. Ask TINNOX for more, or disconnect a screen.',
    );
    expect(screenLimitMessage(1, 1, false)).toBe(
      "This organisation's 1 screen licence is in use. Ask TINNOX for more, or disconnect a screen.",
    );
    expect(screenLimitMessage(3, 1, false)).toBe(
      '3 screens are connected and this organisation has 1 screen licence. Ask TINNOX for more, or disconnect screens.',
    );
    expect(screenLimitMessage(3, 2, false)).toBe(
      '3 screens are connected and this organisation has 2 screen licences. Ask TINNOX for more, or disconnect screens.',
    );
    expect(screenLimitMessage(37, 20, false)).toBe(
      '37 screens are connected and this organisation has 20 screen licences. Ask TINNOX for more, or disconnect screens.',
    );
    // Under the limit no claim is refused; the words would still be the limit's, never a count
    // below it.
    expect(screenLimitMessage(0, 1, false)).toBe(screenLimitMessage(1, 1, false));
    expect(screenLimitMessage(5, 120, false)).toBe(screenLimitMessage(120, 120, false));
  });

  it('refuses with 409 licence_limit_reached and those words', () => {
    const refusal = licenceLimitReached(120, 120, false);
    expect(refusal).toBeInstanceOf(HttpError);
    expect(refusal).toMatchObject({
      statusCode: 409,
      code: 'licence_limit_reached',
      message: 'All 120 screen licences are in use. Ask TINNOX for more, or disconnect a screen.',
    });
    expect(licenceLimitReached(3, 1, false)).toMatchObject({
      statusCode: 409,
      code: 'licence_limit_reached',
      message:
        '3 screens are connected and this organisation has 1 screen licence. Ask TINNOX for more, or disconnect screens.',
    });
  });
});

/** What an Admin reads when the licence's limits refuse a message (section 3.12), written out. */
const RESTRICTED_SAYS = {
  readOnlyShape:
    'This organisation is read-only, so only an Emergency message of up to 60 minutes may be sent, at most 3 in 24 hours.',
  readOnlyCount:
    'This organisation is read-only, and 3 Emergency messages were sent in the last 24 hours, the most it may send. Please try again in about 5 hours.',
  parkedShape:
    'This message reaches a parked screen, and a parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours. Choose Emergency and 60 minutes or less, or send it only to screens that are not parked.',
  parkedCount:
    'In the last 24 hours, 3 Emergency messages were sent to every screen or to screens that are parked now, the most a parked screen may show. Send this one only to screens that are not parked, or try again in about 5 hours.',
} as const;

describe("the licence's limits on an emergency message (shared decision 5, parked screens section 3.12)", () => {
  const A = '00000000-0000-4000-8000-0000000000a1';
  const B = '00000000-0000-4000-8000-0000000000b2';
  const C = '00000000-0000-4000-8000-0000000000c3';
  const licence = (screens: number, to: number) => row({ from: -10, to, screens });
  const screens = (ids: string[]) => ({ scope: 'screens' as const, displayIds: ids });
  const all = { scope: 'all' as const };

  it('restricts every message of a try-out or locked organisation', () => {
    for (const rows of [[], [licence(5, -1)]]) {
      const parking = parkingOf(rows, [A, B], NOW);
      expect(emergencyRestrictionOf(parking, all)).toEqual({ kind: 'read_only' });
      expect(emergencyRestrictionOf(parking, screens([A]))).toEqual({ kind: 'read_only' });
    }
  });

  it("restricts an active organisation's message only when it reaches a parked screen", () => {
    // 3 in use on 2 licences: C, added last, is parked.
    const over = parkingOf([licence(2, 300)], [A, B, C], NOW);
    expect(emergencyRestrictionOf(over, all)).toEqual({ kind: 'parked', parked: [C] });
    expect(emergencyRestrictionOf(over, screens([A, C]))).toEqual({ kind: 'parked', parked: [C] });
    // Named in another letter case, as a request may send it.
    expect(emergencyRestrictionOf(over, screens([C.toUpperCase()]))).toEqual({
      kind: 'parked',
      parked: [C],
    });
    expect(emergencyRestrictionOf(over, screens([A, B]))).toBeNull();
    // Nothing parked: nothing restricted, to every screen too.
    expect(emergencyRestrictionOf(parkingOf([licence(5, 300)], [A, B, C], NOW), all)).toBeNull();
  });

  it('allows a restricted message only at the highest severity and for at most 60 minutes', () => {
    expect(restrictedMessageAllowed('emergency', 15)).toBe(true);
    expect(restrictedMessageAllowed('emergency', 60)).toBe(true);
    expect(restrictedMessageAllowed('emergency', 240)).toBe(false);
    expect(restrictedMessageAllowed('warning', 15)).toBe(false);
    expect(restrictedMessageAllowed('notice', 60)).toBe(false);
  });

  it('says which limit refused it, as a 409 licence_restricted', () => {
    const readOnly = { kind: 'read_only' } as const;
    const parked = { kind: 'parked', parked: [C] } as const;
    const fiveHours = 4 * 3600 + 1;
    expect(emergencyRestrictedMessage(readOnly, 'shape')).toBe(RESTRICTED_SAYS.readOnlyShape);
    expect(emergencyRestrictedMessage(readOnly, 'count', fiveHours)).toBe(
      RESTRICTED_SAYS.readOnlyCount,
    );
    expect(emergencyRestrictedMessage(parked, 'shape')).toBe(RESTRICTED_SAYS.parkedShape);
    expect(emergencyRestrictedMessage(parked, 'count', fiveHours)).toBe(
      RESTRICTED_SAYS.parkedCount,
    );
    // How long, in the words a person reads, and "later" when it is not known.
    for (const [seconds, words] of [
      [3600, 'an hour'],
      [3601, '2 hours'],
      [86_400, '24 hours'],
      [59 * 60 + 1, '60 minutes'],
      [60, 'a minute'],
      [1, 'a minute'],
    ] as const) {
      expect(emergencyRestrictedMessage(readOnly, 'count', seconds)).toContain(
        `try again in about ${words}.`,
      );
    }
    expect(emergencyRestrictedMessage(readOnly, 'count')).toContain('Please try again later.');
    const refusal = licenceRestricted(parked, 'shape');
    expect(refusal).toBeInstanceOf(HttpError);
    expect(refusal).toMatchObject({
      statusCode: 409,
      code: 'licence_restricted',
      message: RESTRICTED_SAYS.parkedShape,
    });
    expect(licenceRestricted(parked, 'count', 120)).toMatchObject({
      headers: { 'retry-after': '120' },
    });
  });

  it('says how many were sent when more than the limit were, before the restriction began', () => {
    const readOnly = { kind: 'read_only' } as const;
    const parked = { kind: 'parked', parked: [C] } as const;
    expect(emergencyRestrictedMessage(readOnly, 'count', 3600, 5)).toBe(
      'This organisation is read-only, and 5 Emergency messages were sent in the last 24 hours, more than the 3 it may send. Please try again in about an hour.',
    );
    expect(emergencyRestrictedMessage(parked, 'count', 3600, 4)).toBe(
      'In the last 24 hours, 4 Emergency messages were sent to every screen or to screens that are parked now, more than the 3 a parked screen may show. Send this one only to screens that are not parked, or try again in about an hour.',
    );
    // At the limit, the words of the limit.
    expect(emergencyRestrictedMessage(readOnly, 'count', 3600, 3)).toContain(
      '3 Emergency messages were sent in the last 24 hours, the most it may send.',
    );
    expect(licenceRestricted(parked, 'count', 120, 4).message).toContain('4 Emergency messages');
  });
});

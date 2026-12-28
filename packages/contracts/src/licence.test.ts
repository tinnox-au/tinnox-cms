/**
 * Contract tests for staff-approved licences (docs/licence-phase-1-build-spec.md 4.3, 6.3 and
 * 6.4).
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  PUBLISH_REJECTION_CODES,
  PublishRejectionCodeSchema,
  PushIssueSchema,
  PushResultSchema,
  type AuditEventShapes,
  LICENCE_NUMBER_PATTERN,
  LICENCE_PLANS,
  LICENCE_REASONS,
  LICENCE_STATES,
  LICENCE_STATUSES,
  LICENCE_SCREENS_MAX,
  LICENCE_TRIAL_SCREENS_MAX,
  LICENCE_TRIAL_DAYS,
  LICENCE_SUMMARY_MAX,
  LICENCE_DROP_NOTICE_DAYS,
  LICENCE_TERM_MAX_DAYS,
  LICENCE_END_HOWS,
  HOLD_AFTER_NOTICE_DAYS,
  LICENCE_DROP_NAMES_MAX,
  LICENCE_HOLD_REMINDER_DAYS,
  LICENCE_INTERVALS,
  LICENCE_STAFF_EMAILS_MAX,
  LICENCE_YEARLY_MIN_DAYS,
  LICENCE_CONFIRM_LINKS_MAX,
  LICENCE_CONFIRM_LINK_DAYS,
  LICENCE_CONTACTS_MAX,
  LICENCE_CONTACTS_MIN,
  LICENCE_NOTICE_ATTEMPT_SPACING_MS,
  LICENCE_HOLD_START_HOUR,
  LICENCE_NOTICE_DUE_HOUR,
  LICENCE_NOTICE_KINDS,
  LICENCE_NOTICE_STEPS,
  LicenceContactConfirmAuditDetailSchema,
  LicenceContactConfirmIssuedAuditDetailSchema,
  LicenceContactSetAuditDetailSchema,
  LicenceNoticeAuditDetailSchema,
  LicenceEndAuditDetailSchema,
  LicenceGrantAuditDetailSchema,
  LicenceNumberSchema,
  LicenceReasonSchema,
  LicenceSummarySchema,
  StaffLicenceReasonSchema,
  LICENCE_NOTICES_LISTED_MAX,
  STATUS_OF,
  type LicenceGrantAuditDetail,
  type LicenceInterval,
  type LicenceReason,
  type LicenceSummary,
  type StaffLicenceReason,
} from './index.ts';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

const ITEM = {
  number: 'TNX-7K3M-9QWZ',
  kind: 'licence',
  plan: 'professional',
  screens: 120,
  startsAt: '2027-06-30T14:00:00.000Z',
  endsAt: '2028-06-30T14:00:00.000Z',
  status: 'current',
} as const;

const SUMMARY: LicenceSummary = {
  state: 'active',
  screens: { limit: 120, inUse: 37, drop: null },
  activeUntil: '2028-06-30T14:00:00.000Z',
  lockedSince: null,
  paidUntil: null,
  payInvoice: null,
  trial: false,
  holdFrom: null,
  held: false,
  licences: [ITEM],
};

describe('licence lists and limits', () => {
  it('pins the closed lists', () => {
    expect(LICENCE_PLANS).toEqual(['essential', 'professional', 'custom']);
    expect(LICENCE_REASONS).toEqual([
      'contract',
      'pilot',
      'demo',
      'hardware_included',
      'staff_exception',
      'trial',
      'payment',
    ]);
    expect(LICENCE_STATES).toEqual(['tryout', 'active', 'locked']);
    expect(LICENCE_STATUSES).toEqual(['current', 'upcoming', 'ended', 'void']);
  });

  it('takes each reason and refuses any other', () => {
    for (const reason of LICENCE_REASONS)
      expect(ok(LicenceReasonSchema, reason), reason).toBe(true);
    for (const bad of ['staff_exceptions', 'Contract', ''])
      expect(ok(LicenceReasonSchema, bad), bad).toBe(false);
  });

  it('lets a staff command write every reason but payment', () => {
    expect(StaffLicenceReasonSchema.options).toEqual(
      LICENCE_REASONS.filter((reason) => reason !== 'payment'),
    );
    expect(ok(StaffLicenceReasonSchema, 'payment')).toBe(false);
    expectTypeOf<StaffLicenceReason>().toEqualTypeOf<Exclude<LicenceReason, 'payment'>>();
  });

  it('pins the limits the design sets', () => {
    expect(LICENCE_SCREENS_MAX).toBe(10_000);
    expect(LICENCE_SUMMARY_MAX).toBe(50);
    expect(LICENCE_TRIAL_SCREENS_MAX).toBe(5);
    expect([...LICENCE_TRIAL_DAYS]).toEqual([7, 30]);
  });

  // The CHECKs of licence_grant (db/migrations/0026_licence_grant.sql) hold the same values,
  // and packages/db/test/migration-0026.integration.test.ts restates them: packages/db takes
  // only types from this package (D19), so each side is pinned where it is written.
  it('pins what the database holds too: the number pattern and the longest term', () => {
    expect(LICENCE_NUMBER_PATTERN.source).toBe('^TNX-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$');
    expect(LICENCE_NUMBER_PATTERN.flags).toBe('');
    expect(LICENCE_TERM_MAX_DAYS).toBe(3660);
    // Ten years hold two or three leap days: the term is never shorter than ten years.
    expect(LICENCE_TERM_MAX_DAYS).toBeGreaterThanOrEqual(10 * 365 + 3);
  });
});

describe('licence number', () => {
  it('takes the example and every Crockford Base32 character', () => {
    expect(ok(LicenceNumberSchema, 'TNX-7K3M-9QWZ')).toBe(true);
    expect(ok(LicenceNumberSchema, 'TNX-0123-4567')).toBe(true);
    expect(ok(LicenceNumberSchema, 'TNX-89AB-CDEF')).toBe(true);
    expect(ok(LicenceNumberSchema, 'TNX-GHJK-MNPQ')).toBe(true);
    expect(ok(LicenceNumberSchema, 'TNX-RSTV-WXYZ')).toBe(true);
    expect(LICENCE_NUMBER_PATTERN.test('TNX-7K3M-9QWZ')).toBe(true);
  });

  it('refuses lower case', () => {
    for (const bad of ['tnx-7K3M-9QWZ', 'TNX-7k3m-9qwz', 'TNX-7K3M-9QWz'])
      expect(ok(LicenceNumberSchema, bad), bad).toBe(false);
  });

  it('refuses the letters I, L, O and U', () => {
    for (const letter of ['I', 'L', 'O', 'U'])
      expect(ok(LicenceNumberSchema, `TNX-7K3${letter}-9QWZ`), letter).toBe(false);
  });

  it('refuses the wrong grouping and a missing prefix', () => {
    for (const bad of [
      'TNX-7K3M9QWZ',
      'TNX-7K3-M9QWZ',
      'TNX-7K3M-9QW',
      'TNX-7K3M-9QWZ-',
      'TNX-7K3M-9QWZ0',
      'TNX_7K3M_9QWZ',
      'TNX 7K3M 9QWZ',
      ' TNX-7K3M-9QWZ',
      'TNX-7K3M-9QWZ\n',
      '7K3M-9QWZ',
      '-7K3M-9QWZ',
      'TNY-7K3M-9QWZ',
      '',
    ])
      expect(ok(LicenceNumberSchema, bad), bad).toBe(false);
  });

  it('refuses anything of 32 or more characters', () => {
    for (const length of [32, 33, 64, 1000])
      expect(ok(LicenceNumberSchema, `TNX-7K3M-${'9'.repeat(length - 9)}`), String(length)).toBe(
        false,
      );
    expect(ok(LicenceNumberSchema, `TNX-7K3M-9QWZ${'-7K3M'.repeat(4)}`)).toBe(false);
  });
});

describe('licence summary', () => {
  it('takes the shape of the session summary', () => {
    expect(ok(LicenceSummarySchema, SUMMARY)).toBe(true);
    expect(
      ok(LicenceSummarySchema, {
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
      }),
    ).toBe(true);
    expect(
      ok(LicenceSummarySchema, {
        ...SUMMARY,
        state: 'locked',
        activeUntil: null,
        lockedSince: '2028-06-30T14:00:00.000Z',
        licences: [{ ...ITEM, status: 'ended' }],
      }),
    ).toBe(true);
  });

  it('carries the hold day and whether the organisation is held (e-mail phase, section 6.6)', () => {
    const held = {
      ...SUMMARY,
      state: 'locked',
      activeUntil: null,
      lockedSince: '2028-06-30T14:00:00.000Z',
      holdFrom: '2028-07-31T14:00:00.000Z',
      held: true,
    };
    expect(ok(LicenceSummarySchema, held)).toBe(true);
    expect(ok(LicenceSummarySchema, { ...held, holdFrom: '1 August' })).toBe(false);
    expect(ok(LicenceSummarySchema, { ...held, held: 'yes' })).toBe(false);
    const { holdFrom: _from, ...withoutFrom } = held;
    const { held: _held, ...withoutHeld } = held;
    expect(ok(LicenceSummarySchema, withoutFrom)).toBe(false);
    expect(ok(LicenceSummarySchema, withoutHeld)).toBe(false);
  });

  it('carries the last day a payment bought and what the next invoice buys (payment phase, sections 7.2 and 8.2)', () => {
    const paid = { ...SUMMARY, paidUntil: SUMMARY.activeUntil, payInvoice: 'month' };
    expect(ok(LicenceSummarySchema, paid)).toBe(true);
    expect(ok(LicenceSummarySchema, { ...paid, paidUntil: '30 June' })).toBe(false);
    // An offer's interval and no other word, so neither its id nor its price fits.
    expect(LicenceSummarySchema.shape.payInvoice.unwrap().options).toEqual(LICENCE_INTERVALS);
    expectTypeOf<LicenceSummary['payInvoice']>().toEqualTypeOf<LicenceInterval | null>();
    const { paidUntil: _until, ...withoutUntil } = paid;
    const { payInvoice: _invoice, ...withoutInvoice } = paid;
    expect(ok(LicenceSummarySchema, withoutUntil)).toBe(false);
    expect(ok(LicenceSummarySchema, withoutInvoice)).toBe(false);
  });

  it("carries an Owner's or Admin's contacts and notices sent, and nothing more of either (decision 22)", () => {
    const contact = { email: 'licences@example.com', confirmed: true };
    const sent = { kind: 'parked', sentAt: '2028-07-01T00:00:00.000Z', screens: 2 };
    const full = { ...SUMMARY, contacts: [contact], notices: [sent] };
    expect(ok(LicenceSummarySchema, full)).toBe(true);
    expect(ok(LicenceSummarySchema, { ...SUMMARY, contacts: [], notices: [] })).toBe(true);
    expect(ok(LicenceSummarySchema, { ...full, notices: [{ ...sent, kind: 'unreachable' }] })).toBe(
      false,
    );
    expect(ok(LicenceSummarySchema, { ...full, notices: [{ ...sent, screens: 0 }] })).toBe(false);
    for (const extra of [{ confirmToken: 'x' }, { id: ITEM.number }]) {
      expect(ok(LicenceSummarySchema, { ...full, contacts: [{ ...contact, ...extra }] })).toBe(
        false,
      );
    }
    for (const extra of [
      { displayId: '0b9c3a3e-5b8e-4f3a-9a52-3c2d1e0f4a5b' },
      { about: sent.sentAt },
      { recipients: 1 },
    ]) {
      expect(ok(LicenceSummarySchema, { ...full, notices: [{ ...sent, ...extra }] })).toBe(false);
    }
    expect(ok(LicenceSummarySchema, { ...full, contacts: Array(6).fill(contact) })).toBe(false);
    expect(
      ok(LicenceSummarySchema, {
        ...full,
        notices: Array(LICENCE_NOTICES_LISTED_MAX + 1).fill(sent),
      }),
    ).toBe(false);
  });

  it('refuses unknown keys, at the top, in screens and in a licence', () => {
    expect(ok(LicenceSummarySchema, { ...SUMMARY, reason: 'contract' })).toBe(false);
    expect(ok(LicenceSummarySchema, { ...SUMMARY, screens: { ...SUMMARY.screens, max: 1 } })).toBe(
      false,
    );
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, requestRef: 'Q-1' }] }),
    ).toBe(false);
  });

  it('refuses a negative or fractional count', () => {
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, screens: { limit: -1, inUse: 0, drop: null } }),
    ).toBe(false);
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, screens: { limit: 1, inUse: -1, drop: null } }),
    ).toBe(false);
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, screens: { limit: 1.5, inUse: 0, drop: null } }),
    ).toBe(false);
  });

  it('refuses an unknown state, status or plan', () => {
    expect(ok(LicenceSummarySchema, { ...SUMMARY, state: 'trial' })).toBe(false);
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, status: 'expired' }] }),
    ).toBe(false);
    expect(ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, plan: 'gold' }] })).toBe(
      false,
    );
  });

  it('takes 1 to LICENCE_SCREENS_MAX screens per licence', () => {
    const withScreens = (screens: number) => ({ ...SUMMARY, licences: [{ ...ITEM, screens }] });
    expect(ok(LicenceSummarySchema, withScreens(1))).toBe(true);
    expect(ok(LicenceSummarySchema, withScreens(LICENCE_SCREENS_MAX))).toBe(true);
    expect(ok(LicenceSummarySchema, withScreens(0))).toBe(false);
    expect(ok(LicenceSummarySchema, withScreens(LICENCE_SCREENS_MAX + 1))).toBe(false);
    expect(ok(LicenceSummarySchema, withScreens(10_000))).toBe(true);
    expect(ok(LicenceSummarySchema, withScreens(10_001))).toBe(false);
  });

  it('refuses an instant that is not one', () => {
    expect(ok(LicenceSummarySchema, { ...SUMMARY, activeUntil: '2028-06-30' })).toBe(false);
    expect(ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, endsAt: 'soon' }] })).toBe(
      false,
    );
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, startsAt: 'soon' }] }),
    ).toBe(false);
    expect(
      ok(LicenceSummarySchema, {
        ...SUMMARY,
        state: 'locked',
        activeUntil: null,
        lockedSince: '2028-06-30',
      }),
    ).toBe(false);
  });

  it('refuses a licence number that is not one in a licence', () => {
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, number: 'TNX-7K3I-9QWZ' }] }),
    ).toBe(false);
    expect(
      ok(LicenceSummarySchema, { ...SUMMARY, licences: [{ ...ITEM, number: 'tnx-bad' }] }),
    ).toBe(false);
  });

  it('announces the next drop that would park screens: an instant and a limit of at least 1 (parked screens, section 3.10)', () => {
    expect(LICENCE_DROP_NOTICE_DAYS).toBe(14);
    const drop = (value: unknown) => ({
      ...SUMMARY,
      screens: { limit: 25, inUse: 25, drop: value },
    });
    expect(ok(LicenceSummarySchema, drop({ at: '2027-03-11T13:00:00.000Z', limit: 20 }))).toBe(
      true,
    );
    expect(ok(LicenceSummarySchema, drop(null))).toBe(true);
    expect(ok(LicenceSummarySchema, drop({ at: '2027-03-11T13:00:00.000Z', limit: 0 }))).toBe(
      false,
    );
    expect(ok(LicenceSummarySchema, drop({ at: 'soon', limit: 20 }))).toBe(false);
    expect(
      ok(LicenceSummarySchema, drop({ at: '2027-03-11T13:00:00.000Z', limit: 20, ids: [] })),
    ).toBe(false);
    // Required: a summary that leaves it out is refused.
    expect(ok(LicenceSummarySchema, { ...SUMMARY, screens: { limit: 25, inUse: 25 } })).toBe(false);
  });

  it(`lists at most ${LICENCE_SUMMARY_MAX} licences`, () => {
    const many = (n: number) => ({ ...SUMMARY, licences: Array.from({ length: n }, () => ITEM) });
    expect(ok(LicenceSummarySchema, many(LICENCE_SUMMARY_MAX))).toBe(true);
    expect(ok(LicenceSummarySchema, many(LICENCE_SUMMARY_MAX + 1))).toBe(false);
    expect(ok(LicenceSummarySchema, many(50))).toBe(true);
    expect(ok(LicenceSummarySchema, many(51))).toBe(false);
  });
});

describe('licence error codes', () => {
  it('answers both with 409, never 403', () => {
    expect(STATUS_OF.licence_required).toBe(409);
    expect(STATUS_OF.licence_limit_reached).toBe(409);
  });
});

describe('the licence at upload, publish and push (spec 6.3)', () => {
  const SENTENCE =
    'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.';

  it('makes licence_required a publish rejection code, before screen_parked at the end of the closed list', () => {
    expect(PUBLISH_REJECTION_CODES.slice(-2)).toEqual(['licence_required', 'screen_parked']);
    expect(ok(PublishRejectionCodeSchema, 'screen_parked')).toBe(true);
    expect(new Set(PUBLISH_REJECTION_CODES).size).toBe(PUBLISH_REJECTION_CODES.length);
    expect(ok(PublishRejectionCodeSchema, 'licence_required')).toBe(true);
    expect(ok(PublishRejectionCodeSchema, 'licence_limit_reached')).toBe(false);
  });

  it("carries it as a screen's issue of a push, at the path of what was pushed", () => {
    for (const path of ['playlist', 'schedule', 'layout']) {
      const issue = { path, message: SENTENCE, code: 'licence_required' };
      expect(ok(PushIssueSchema, issue), path).toBe(true);
      expect(
        ok(PushResultSchema, {
          displayId: '00000000-0000-4000-8000-0000000000d1',
          outcome: 'rejected',
          publicationId: null,
          issues: [issue],
        }),
        path,
      ).toBe(true);
    }
  });

  it("lets a refused upload's audit detail name it, with or without the bytes received", () => {
    type Upload = AuditEventShapes['media.upload']['detail'];
    expectTypeOf({ reason: 'licence_required' as const }).toExtend<Upload>();
    expectTypeOf({ reason: 'licence_required' as const, bytes: 1024 }).toExtend<Upload>();
    expectTypeOf({ reason: 'licence_limit_reached' as const }).not.toExtend<Upload>();
  });
});

describe('the audit details of the licence actions', () => {
  const GRANT = {
    licenceNumber: 'TNX-7K3M-9QWZ',
    plan: 'professional',
    screens: 120,
    startsAt: '2027-06-30T14:00:00.000Z',
    endsAt: '2028-06-30T14:00:00.000Z',
    reason: 'contract',
    requestRef: 'Q-2027-001',
    executedBy: 'sam.staff',
  } as const;
  const END = {
    licenceNumber: 'TNX-7K3M-9QWZ',
    previousEndsAt: '2028-06-30T14:00:00.000Z',
    endsAt: '2029-06-30T14:00:00.000Z',
    how: 'until',
    requestRef: 'Q-2027-002',
    executedBy: 'sam.staff',
  } as const;

  it('takes exactly the closed shape of each', () => {
    expect(ok(LicenceGrantAuditDetailSchema, GRANT)).toBe(true);
    expect(ok(LicenceEndAuditDetailSchema, END)).toBe(true);
    expect(LICENCE_END_HOWS).toEqual(['until', 'now', 'void']);
    for (const how of LICENCE_END_HOWS) {
      expect(ok(LicenceEndAuditDetailSchema, { ...END, how })).toBe(true);
    }
  });

  it('refuses any other field: no name, no free text', () => {
    for (const extra of [{ orgName: 'Example' }, { note: 'renewal' }, { customer: 'x' }]) {
      expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, ...extra })).toBe(false);
      expect(ok(LicenceEndAuditDetailSchema, { ...END, ...extra })).toBe(false);
    }
  });

  it('refuses a missing field, a reference with "@" or a space, and a value off its list', () => {
    for (const key of Object.keys(GRANT)) {
      const { [key as keyof typeof GRANT]: _dropped, ...rest } = GRANT;
      expect(ok(LicenceGrantAuditDetailSchema, rest), key).toBe(false);
    }
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, requestRef: 'sam@example.com' })).toBe(
      false,
    );
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, requestRef: 'Q 1' })).toBe(false);
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, executedBy: 'Sam Staff' })).toBe(false);
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, plan: 'enterprise' })).toBe(false);
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, screens: 0 })).toBe(false);
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, startsAt: '2027-07-01' })).toBe(false);
    expect(ok(LicenceEndAuditDetailSchema, { ...END, how: 'extend' })).toBe(false);
  });

  it("takes every reason a staff command may write for the grant, and refuses a paid licence's", () => {
    for (const reason of StaffLicenceReasonSchema.options)
      expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, reason }), reason).toBe(true);
    expect(ok(LicenceGrantAuditDetailSchema, { ...GRANT, reason: 'payment' })).toBe(false);
    expectTypeOf<LicenceGrantAuditDetail['reason']>().toEqualTypeOf<StaffLicenceReason>();
  });
});

describe('the e-mail phase lists and details (docs/licence-email-phase-design.md sections 3, 4 and 5)', () => {
  const uuid = '00000000-0000-4000-8000-0000000000d1';
  const at = '2027-03-01T22:00:00.000Z';

  it('keeps the closed lists and values of the design', () => {
    expect(LICENCE_NOTICE_KINDS).toEqual([
      'ending_60',
      'ending_14',
      'ending_7',
      'ending_3',
      'ending_1',
      'drop',
      'ended',
      'hold_7',
      'hold_1',
      'held',
      'renewed',
      'parked',
      'parked_hold_7',
      'parked_held',
      'unreachable',
    ]);
    expect(LICENCE_NOTICE_STEPS).toEqual(['attempt', 'sent', 'closed']);
    expect(HOLD_AFTER_NOTICE_DAYS).toBe(30);
    expect(LICENCE_HOLD_START_HOUR).toBe(5);
    expect(LICENCE_NOTICE_DUE_HOUR).toBe(9);
    expect(LICENCE_NOTICE_ATTEMPT_SPACING_MS).toBe(86_400_000);
    expect([LICENCE_CONTACTS_MIN, LICENCE_CONTACTS_MAX]).toEqual([1, 5]);
    expect([LICENCE_CONFIRM_LINK_DAYS, LICENCE_CONFIRM_LINKS_MAX]).toEqual([14, 3]);
    expect(LICENCE_HOLD_REMINDER_DAYS).toEqual([7, 1]);
    expect(LICENCE_YEARLY_MIN_DAYS).toBe(60);
    expect(LICENCE_DROP_NAMES_MAX).toBe(50);
    expect(LICENCE_STAFF_EMAILS_MAX).toBe(20);
  });

  it('closes the notice detail: no extra field, a known kind and step', () => {
    const base = { kind: 'ended', about: at, step: 'attempt', attempt: 1 };
    expect(ok(LicenceNoticeAuditDetailSchema, base)).toBe(true);
    expect(
      ok(LicenceNoticeAuditDetailSchema, { ...base, step: 'sent', recipients: 2, displayId: uuid }),
    ).toBe(true);
    expect(ok(LicenceNoticeAuditDetailSchema, { ...base, to: 'a@x.test' })).toBe(false);
    expect(ok(LicenceNoticeAuditDetailSchema, { ...base, kind: 'other' })).toBe(false);
    expect(ok(LicenceNoticeAuditDetailSchema, { ...base, step: 'later' })).toBe(false);
    expect(ok(LicenceNoticeAuditDetailSchema, { ...base, attempt: 0 })).toBe(false);
    expect(ok(LicenceNoticeAuditDetailSchema, { ...base, step: 'sent', recipients: 0 })).toBe(
      false,
    );
  });

  it('closes the contact details', () => {
    const set = {
      before: 0,
      after: 2,
      requestRef: 'REQ-1',
      confirmedWith: 'ops',
      executedBy: 'mf',
    };
    expect(ok(LicenceContactSetAuditDetailSchema, set)).toBe(true);
    // 0 is the last contact removed on request (section 3.1, 2026-12-21).
    expect(ok(LicenceContactSetAuditDetailSchema, { ...set, after: 0 })).toBe(true);
    expect(ok(LicenceContactSetAuditDetailSchema, { ...set, after: -1 })).toBe(false);
    expect(ok(LicenceContactSetAuditDetailSchema, { ...set, after: 6 })).toBe(false);
    expect(ok(LicenceContactSetAuditDetailSchema, { ...set, requestRef: 'a@x.test' })).toBe(false);
    expect(ok(LicenceContactConfirmIssuedAuditDetailSchema, { contactId: uuid, link: 3 })).toBe(
      true,
    );
    expect(ok(LicenceContactConfirmIssuedAuditDetailSchema, { contactId: uuid, link: 4 })).toBe(
      false,
    );
    expect(ok(LicenceContactConfirmAuditDetailSchema, { contactId: uuid })).toBe(true);
    expect(ok(LicenceContactConfirmAuditDetailSchema, { contactId: uuid, token: 'x' })).toBe(false);
  });
});

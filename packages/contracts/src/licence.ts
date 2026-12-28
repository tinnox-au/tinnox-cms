import { z } from 'zod';
import { UtcTimestampSchema } from './ids.ts';
import { OpaqueTokenSchema } from './pairing.ts';

// Staff-approved licences, phase 1 (docs/licence-phase-1-build-spec.md sections 4 and 6.4).

/** A label in phase 1. Twin of the `plan` list of `licence_grant` (spec 4.1). */
export const LICENCE_PLANS = ['essential', 'professional', 'custom'] as const;
export const LicencePlanSchema = z.enum(LICENCE_PLANS);
export type LicencePlan = z.infer<typeof LicencePlanSchema>;

/**
 * Why a licence was written: `payment` only by a paid Stripe invoice (0043), `trial` only by
 * `--trial` (0029), every other as staff chose. Twin of the `reason` list of `licence_grant`
 * (spec 4.1; 0026, 0029 and 0043).
 */
export const LICENCE_REASONS = [
  'contract',
  'pilot',
  'demo',
  'hardware_included',
  'staff_exception',
  'trial',
  'payment',
] as const;
export const LicenceReasonSchema = z.enum(LICENCE_REASONS);
export type LicenceReason = z.infer<typeof LicenceReasonSchema>;

/** What one payment of an offer buys (docs/licence-stripe-design.md section 4.1). */
export const LICENCE_INTERVALS = ['month', 'year'] as const;
export const LicenceIntervalSchema = z.enum(LICENCE_INTERVALS);
export type LicenceInterval = z.infer<typeof LicenceIntervalSchema>;

/**
 * The step of a customer whose next invoice continues or restarts the licence, in the place of the
 * one that asks TINNOX (docs/licence-stripe-design.md section 8.2): the last line of the notice
 * e-mails (apps/api/src/licence-notice-texts.ts) and the portal's banner
 * (apps/portal/src/lib/guidance.ts) say them word for word.
 */
export const LICENCE_PAY_TO_KEEP_GOING =
  'To keep going, pay the invoice from TINNOX. Stripe sends it. If you have not received it, ask TINNOX.';
/** Where no licence counts now. A customer who has just paid may still read it. */
export const LICENCE_PAY_TO_START =
  'Pay the invoice from TINNOX. Stripe sends it. If you have not received it, or have already paid it, ask TINNOX.';
/** Before a licence ends. `next` is what the invoice buys, which may differ from that licence. */
export const licencePayToRenew = (next: LicenceInterval): string =>
  `To renew, pay the invoice for the next ${next}. Stripe sends it for TINNOX. If you have not received it, ask TINNOX.`;

/** The reasons a staff command may write: all but `payment` (docs/licence-stripe-design.md section 4.4). */
export const StaffLicenceReasonSchema = LicenceReasonSchema.exclude(['payment']);
export type StaffLicenceReason = z.infer<typeof StaffLicenceReasonSchema>;

/**
 * An organisation's state, worked out from its licences and the clock, never stored (spec 4.2):
 * `tryout` before any licence has counted, `active` while one counts, `locked` after.
 */
export const LICENCE_STATES = ['tryout', 'active', 'locked'] as const;
export const LicenceStateSchema = z.enum(LICENCE_STATES);
export type LicenceState = z.infer<typeof LicenceStateSchema>;

/** One licence's status at a moment. `void` is a licence whose end is not after its start. */
export const LICENCE_STATUSES = ['current', 'upcoming', 'ended', 'void'] as const;
export const LicenceStatusSchema = z.enum(LICENCE_STATUSES);
export type LicenceStatus = z.infer<typeof LicenceStatusSchema>;

/**
 * The public reference of a licence (spec 4.3): `TNX-` and two groups of four Crockford Base32
 * characters (digits and capital letters without I, L, O and U), for example `TNX-7K3M-9QWZ`.
 * Not a secret, and shorter than 32 characters, so the audit scan does not read it as a token.
 */
export const LICENCE_NUMBER_PATTERN = /^TNX-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const LicenceNumberSchema = z
  .string()
  .regex(LICENCE_NUMBER_PATTERN, 'expected TNX-XXXX-XXXX in Crockford Base32');
export type LicenceNumber = z.infer<typeof LicenceNumberSchema>;

/** Most screens one licence gives; a licence gives 1 to this many. Twin of `licence_grant.screens`. */
export const LICENCE_SCREENS_MAX = 10000;

/**
 * The longest term of one licence, from its start to its end, in days of 24 hours: ten years
 * with a little room (spec 3.5, item 11). Twin of `licence_grant_term_max` (0026).
 */
export const LICENCE_TERM_MAX_DAYS = 3660;

/**
 * Most screens a trial gives; a trial gives 1 to this many (docs/licence-trials-design.md section
 * 3.2). Twin of `licence_grant_trial_screens` (0029).
 */
export const LICENCE_TRIAL_SCREENS_MAX = 5;

/**
 * The lengths of a trial staff may grant, in Sydney days after the day it starts (section 3.3).
 * The longest is also how far `licence-end --until` may move a trial's last day.
 */
export const LICENCE_TRIAL_DAYS = [7, 30] as const;

/** Most licences the session summary lists: the newest (spec 6.4). */
export const LICENCE_SUMMARY_MAX = 50;

/**
 * How many days ahead the session announces a drop of the screen limit that would park screens
 * (docs/licence-parked-screens-design.md section 3.10; shared decision 8 of the later licence
 * phases, DECIDED by Michael, 2026-12-18: "warn 14 days ahead when fewer screens are coming,
 * naming the screens that will be parked").
 */
export const LICENCE_DROP_NOTICE_DAYS = 14;

const Count = z.number().int().nonnegative();

/**
 * What a licence in the summary is (docs/licence-trials-design.md section 4.2): a trial (its
 * reason is `trial`) or any other licence. The summary carries this, never the reason.
 */
export const LICENCE_KINDS = ['licence', 'trial'] as const;
export const LicenceKindSchema = z.enum(LICENCE_KINDS);
export type LicenceKind = z.infer<typeof LicenceKindSchema>;

/**
 * One licence in the session summary. No staff id, request reference or reason (spec 6.4); only
 * whether it is a trial (`kind`).
 */
export const LicenceSummaryItemSchema = z
  .object({
    number: LicenceNumberSchema,
    kind: LicenceKindSchema,
    plan: LicencePlanSchema,
    screens: z.number().int().min(1).max(LICENCE_SCREENS_MAX),
    startsAt: UtcTimestampSchema,
    endsAt: UtcTimestampSchema,
    status: LicenceStatusSchema,
  })
  .strict();
export type LicenceSummaryItem = z.infer<typeof LicenceSummaryItemSchema>;

/**
 * How staff set a licence's end (`licence-end`, spec section 5): to the end of a Sydney day
 * (`--until`), to the moment of the command (`--now`), or to its start, so it never counted
 * (`--void`).
 */
export const LICENCE_END_HOWS = ['until', 'now', 'void'] as const;
export const LicenceEndHowSchema = z.enum(LICENCE_END_HOWS);
export type LicenceEndHow = z.infer<typeof LicenceEndHowSchema>;

// The references a staff command records, in the shapes the staff tool holds them to (REFERENCE
// for --request-ref and --confirmed-with, STAFF_ID for --executed-by): no "@" and no space, so no
// e-mail address. A name without a space (jane.smith) or a short web address still fits a
// reference: only the runbook's rule keeps them out of the append-only row (RES-157).
const RequestRef = z.string().regex(/^[A-Za-z0-9._:/-]{1,64}$/);
const StaffId = z.string().regex(/^[a-z][a-z0-9._-]{1,39}$/);

/**
 * The detail of `org.licence_grant` (packages/contracts/src/audit.ts): the licence as written,
 * its instants in UTC, the reason code and the references of the run. Closed: no free text, no
 * organisation or customer name.
 */
export const LicenceGrantAuditDetailSchema = z
  .object({
    licenceNumber: LicenceNumberSchema,
    plan: LicencePlanSchema,
    screens: z.number().int().min(1).max(LICENCE_SCREENS_MAX),
    startsAt: UtcTimestampSchema,
    endsAt: UtcTimestampSchema,
    reason: StaffLicenceReasonSchema,
    requestRef: RequestRef,
    executedBy: StaffId,
  })
  .strict();
export type LicenceGrantAuditDetail = Readonly<z.infer<typeof LicenceGrantAuditDetailSchema>>;

/**
 * The detail of `org.licence_end`: which licence, its end before and after (UTC), how staff set
 * it, and the references of the run. Closed, as the grant's.
 */
export const LicenceEndAuditDetailSchema = z
  .object({
    licenceNumber: LicenceNumberSchema,
    previousEndsAt: UtcTimestampSchema,
    endsAt: UtcTimestampSchema,
    how: LicenceEndHowSchema,
    requestRef: RequestRef,
    executedBy: StaffId,
  })
  .strict();
export type LicenceEndAuditDetail = Readonly<z.infer<typeof LicenceEndAuditDetailSchema>>;

// The e-mail phase (docs/licence-email-phase-design.md). Values are the design's; the section
// is named on each.

/**
 * The kinds of a `licence_notice` row (sections 4.2, 4.4, 5.1 and 6.10). Twin of the `kind` list
 * of `licence_notice` (slice E2).
 */
export const LICENCE_NOTICE_KINDS = [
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
] as const;
export const LicenceNoticeKindSchema = z.enum(LICENCE_NOTICE_KINDS);
export type LicenceNoticeKind = z.infer<typeof LicenceNoticeKindSchema>;

/** The steps of an `org.licence_notice` audit row (section 5.4). */
export const LICENCE_NOTICE_STEPS = ['attempt', 'sent', 'closed'] as const;
export const LicenceNoticeStepSchema = z.enum(LICENCE_NOTICE_STEPS);
export type LicenceNoticeStep = z.infer<typeof LicenceNoticeStepSchema>;

/** Days from the Sydney date of an `ended` or `parked` notice's `sent_at` to the hold day `H` minus one (sections 6.1, 10.1: "the 31st day"). */
export const HOLD_AFTER_NOTICE_DAYS = 30;

/** The hour in Sydney at which a notice is due on its day (section 4.1). */
export const LICENCE_NOTICE_DUE_HOUR = 9;

/** The hour in Sydney at which a hold starts on its hold day `H` (section 6.1): after midnight everywhere in Australia. */
export const LICENCE_HOLD_START_HOUR = 5;

/** The hold reminders go this many days before `H` (section 4.2: `hold_7`, `hold_1`). */
export const LICENCE_HOLD_REMINDER_DAYS = [7, 1] as const;

/** A notice that has no `sent_at` is tried again no sooner than this after its last attempt (section 5.2). */
export const LICENCE_NOTICE_ATTEMPT_SPACING_MS = 24 * 60 * 60 * 1000;

/** A licence other than a trial, staff's or a paid one, that is shorter than this many days follows the monthly rule; this long or longer, the yearly one (section 4.2, item 48). */
export const LICENCE_YEARLY_MIN_DAYS = 60;

/** The most screens a `drop` notice names; the rest are "and N more" (section 4.2). */
export const LICENCE_DROP_NAMES_MAX = 50;

/**
 * TINNOX's contact line (item 44; decision 23, point 1): the value of "Contact TINNOX: ⟨line⟩" in
 * every customer e-mail, the confirmation e-mail and, for Owners and Admins, the Licence page. One
 * line, no full stop at the end. Michael's value of 2026-12-26, "for now": a change is made here
 * and nowhere else.
 */
export const LICENCE_CONTACT_LINE = 'support@tinnox.com.au';

/** Licence contacts per organisation: at least 1, at most 5 (section 3.1). */
export const LICENCE_CONTACTS_MIN = 1;
export const LICENCE_CONTACTS_MAX = 5;

/** How long a confirmation link lasts, in days (section 3.2). */
export const LICENCE_CONFIRM_LINK_DAYS = 14;

/** Most confirmation links one contact is sent (section 3.2). */
export const LICENCE_CONFIRM_LINKS_MAX = 3;

/** Most addresses in `LICENCE_STAFF_EMAILS` (section 4.3). */
export const LICENCE_STAFF_EMAILS_MAX = 20;

/**
 * One licence contact as the Licence page lists it (section 6.6): the address and whether it has
 * confirmed. Never the link's hash, expiry or count.
 */
export const LicenceContactSummarySchema = z
  .object({ email: z.string().min(3).max(254), confirmed: z.boolean() })
  .strict();
export type LicenceContactSummary = z.infer<typeof LicenceContactSummarySchema>;

/** The Licence page lists at most this many notices sent, the newest (decision 22, point 2). */
export const LICENCE_NOTICES_LISTED_MAX = 50;

/**
 * One e-mail of notices handed over to the licence contacts (section 6.6; decision 22, point 2):
 * its kind, when it was handed over, and how many rows it recorded, which for `parked` is how
 * many screens it named (one row each) and otherwise 1. Never a screen, the instant it is about,
 * the recipients or the attempts. Staff's daily list (`unreachable`) is no notice to the contacts.
 */
export const LicenceNoticeSentSchema = z
  .object({
    kind: LicenceNoticeKindSchema.exclude(['unreachable']),
    sentAt: UtcTimestampSchema,
    screens: z.number().int().min(1),
  })
  .strict();
export type LicenceNoticeSent = z.infer<typeof LicenceNoticeSentSchema>;

/** The `licence` field of `GET /api/session` (spec 6.4), for every role. */
export const LicenceSummarySchema = z
  .object({
    state: LicenceStateSchema,
    screens: z
      .object({
        limit: Count,
        inUse: Count,
        /**
         * The next moment within LICENCE_DROP_NOTICE_DAYS at which a licence starts or ends and,
         * if nothing else changes, more screens would be parked than are now, with the limit
         * from then (docs/licence-parked-screens-design.md section 3.10). Null when there is
         * none, and unless active. A drop to no licence at all is the lock, which `activeUntil`
         * announces.
         */
        drop: z
          .object({ at: UtcTimestampSchema, limit: z.number().int().min(1) })
          .strict()
          .nullable(),
      })
      .strict(),
    /** When the organisation would lock if nothing changes; null unless active. */
    activeUntil: UtcTimestampSchema.nullable(),
    /** The latest end already passed; null unless locked. */
    lockedSince: UtcTimestampSchema.nullable(),
    /**
     * The end of the cover (`activeUntil`, or `lockedSince` once it has ended) when a licence that
     * a payment wrote ends then (docs/licence-stripe-design.md section 7.2). Null when none does,
     * as when a trial or a licence on paper ends the cover.
     */
    paidUntil: UtcTimestampSchema.nullable(),
    /**
     * What the next invoice buys, a month or a year, when paying one continues or restarts the
     * licence (renewalByInvoice of @tinnox/domain; section 8.2 there); null when the organisation
     * asks TINNOX instead. Never which offer, or that there is more than one.
     */
    payInvoice: LicenceIntervalSchema.nullable(),
    /**
     * The cover is a trial's alone (docs/licence-trials-design.md section 4.2; trialCoverOf):
     * while active, only trials count now; while locked, every licence that has started was a
     * trial. False in a try-out.
     */
    trial: z.boolean(),
    /**
     * The organisation's hold day `H` (docs/licence-email-phase-design.md sections 6.1 and 6.6):
     * 05:00 Sydney on the 31st day after the `ended` notice about this lock was handed over, from
     * which every screen with something published shows the holding screen. Null unless locked and that notice was handed
     * over, and while holds are off (LICENCE_HOLDS_OFF, section 6.9), so the banner reads as
     * before the hold.
     */
    holdFrom: UtcTimestampSchema.nullable(),
    /**
     * The organisation is held now (rule A): every screen of it with something published shows the
     * holding screen. False while holds are off.
     */
    held: z.boolean(),
    licences: z.array(LicenceSummaryItemSchema).max(LICENCE_SUMMARY_MAX),
    /**
     * The licence contacts, for Owners and Admins only (section 6.6; item 3, 18 Dec): the key is
     * absent, not empty, for every other role.
     */
    contacts: z.array(LicenceContactSummarySchema).max(LICENCE_CONTACTS_MAX).optional(),
    /** The notices sent, newest first, for Owners and Admins only, as `contacts` (decision 22). */
    notices: z.array(LicenceNoticeSentSchema).max(LICENCE_NOTICES_LISTED_MAX).optional(),
  })
  .strict();
export type LicenceSummary = z.infer<typeof LicenceSummarySchema>;

/**
 * The detail of `org.licence_notice` (section 5.4). Closed: no address, text or token.
 * `about` is the instant the notice is about; `displayId` only for `parked`; `recipients` only
 * for step `sent`, and never for staff's daily list record (`unreachable`), whose activity entry
 * shows no number (2026-12-21, E5b point 8).
 */
export const LicenceNoticeAuditDetailSchema = z
  .object({
    kind: LicenceNoticeKindSchema,
    about: UtcTimestampSchema,
    displayId: z.uuid().optional(),
    step: LicenceNoticeStepSchema,
    attempt: z.number().int().min(1),
    recipients: z.number().int().min(1).optional(),
  })
  .strict();
export type LicenceNoticeAuditDetail = Readonly<z.infer<typeof LicenceNoticeAuditDetailSchema>>;

/**
 * The detail of `org.licence_contact_set` (section 5.4): the counts before and after, and the
 * references of the staff run (the shapes of `LicenceGrantAuditDetailSchema`). `after` is 0 only
 * when the last contact was removed on request (`--removed-on-request`, section 3.1, 2026-12-21).
 */
export const LicenceContactSetAuditDetailSchema = z
  .object({
    before: z.number().int().min(0).max(LICENCE_CONTACTS_MAX),
    after: z.number().int().min(0).max(LICENCE_CONTACTS_MAX),
    requestRef: RequestRef,
    confirmedWith: RequestRef,
    executedBy: StaffId,
  })
  .strict();
export type LicenceContactSetAuditDetail = Readonly<
  z.infer<typeof LicenceContactSetAuditDetailSchema>
>;

/** The detail of `org.licence_contact_confirm_issued` (section 5.4): which contact, which link of at most three. */
export const LicenceContactConfirmIssuedAuditDetailSchema = z
  .object({
    contactId: z.uuid(),
    link: z.number().int().min(1).max(LICENCE_CONFIRM_LINKS_MAX),
  })
  .strict();
export type LicenceContactConfirmIssuedAuditDetail = Readonly<
  z.infer<typeof LicenceContactConfirmIssuedAuditDetailSchema>
>;

/** What the confirmation link's page posts (section 3.2): the token from the link's fragment. */
export const LicenceContactConfirmSchema = z.object({ token: OpaqueTokenSchema }).strict();
export type LicenceContactConfirm = z.infer<typeof LicenceContactConfirmSchema>;

/** The detail of `org.licence_contact_confirm` (section 5.4). */
export const LicenceContactConfirmAuditDetailSchema = z.object({ contactId: z.uuid() }).strict();
export type LicenceContactConfirmAuditDetail = Readonly<
  z.infer<typeof LicenceContactConfirmAuditDetailSchema>
>;

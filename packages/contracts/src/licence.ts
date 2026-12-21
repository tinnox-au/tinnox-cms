import { z } from 'zod';
import { UtcTimestampSchema } from './ids.ts';

// Staff-approved licences, phase 1 (docs/licence-phase-1-build-spec.md sections 4 and 6.4).

/** A label in phase 1. Twin of the `plan` list of `licence_grant` (spec 4.1). */
export const LICENCE_PLANS = ['essential', 'professional', 'custom'] as const;
export const LicencePlanSchema = z.enum(LICENCE_PLANS);
export type LicencePlan = z.infer<typeof LicencePlanSchema>;

/** Why staff granted a licence. Twin of the `reason` list of `licence_grant` (spec 4.1; 0026 and 0029). */
export const LICENCE_REASONS = [
  'contract',
  'pilot',
  'demo',
  'hardware_included',
  'staff_exception',
  'trial',
] as const;
export const LicenceReasonSchema = z.enum(LICENCE_REASONS);
export type LicenceReason = z.infer<typeof LicenceReasonSchema>;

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

// The references a staff command records: the shapes of --request-ref and --executed-by in
// scripts/lib/provision.ts (REFERENCE, STAFF_ID), which take no "@" and no space, so no e-mail
// address or name reaches an audit row.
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
    reason: LicenceReasonSchema,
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
     * The cover is a trial's alone (docs/licence-trials-design.md section 4.2; trialCoverOf):
     * while active, only trials count now; while locked, every licence that has started was a
     * trial. False in a try-out.
     */
    trial: z.boolean(),
    licences: z.array(LicenceSummaryItemSchema).max(LICENCE_SUMMARY_MAX),
  })
  .strict();
export type LicenceSummary = z.infer<typeof LicenceSummarySchema>;

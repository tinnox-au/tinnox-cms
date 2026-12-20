import { z } from 'zod';
import { DisplayIdSchema, MembershipIdSchema, UuidSchema, UtcTimestampSchema } from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { DisplayRefSchema } from './refs.ts';
import { appTextSchema } from './text.ts';

/**
 * Emergency messages (CMS-14; docs/portal-v2/stage-c-emergency.md, decisions of 6 Dec 2026).
 * The shapes here are the contract of build steps 2 to 7: the migration, the operator and
 * device routes, the player and the portal import them. Text only (decision B), required
 * expiry of at most 24 hours (decision C), delivered in the heartbeat reply (decision D,
 * `HeartbeatResponseV2Schema` in ./player.ts).
 */

/** Highest first: a screen with several active messages is told the highest, then the newest (section 1.2). */
export const EMERGENCY_SEVERITIES = ['emergency', 'warning', 'notice'] as const;
export const EmergencySeveritySchema = z.enum(EMERGENCY_SEVERITIES);
export type EmergencySeverity = z.infer<typeof EmergencySeveritySchema>;

/** The word at the top of the message (section 9: never colour alone). Sentence case. */
export const EMERGENCY_SEVERITY_LABELS: { readonly [S in EmergencySeverity]: string } =
  Object.freeze({ emergency: 'Emergency', warning: 'Warning', notice: 'Notice' });

/**
 * Length limits, in UTF-16 code units as every text limit of the contracts. Frozen by the fit
 * table of section 9 (./emergency-fit.test.ts) together with `EMERGENCY_FIT`: a change to one
 * is a change to the table. The body keeps its line feeds, at most
 * `EMERGENCY_BODY_MAX_LINE_BREAKS` of them, because each one can cost a line on the screen.
 *
 * These rules, and every other rule of `EmergencyContentSchema`, never loosen within heartbeat
 * version 2: the reply embeds the content, and a version 2 player refuses a whole reply whose
 * text breaks a rule it knows, losing the publication hint with it. Looser text is a new
 * heartbeat version.
 */
export const EMERGENCY_HEADING_MAX_LENGTH = 60;
export const EMERGENCY_BODY_MAX_LENGTH = 280;
export const EMERGENCY_BODY_MAX_LINE_BREAKS = 2;

/**
 * Font sizes the player fits the message to, as fractions of the short side of the visible
 * rectangle (section 9). It draws at the largest size that fits, never below the `*Min`
 * floors while the text fits there; only text that does not fit at them (capitals, long words,
 * a square panel) shrinks further, down to the `*Last` floors, and only what does not fit even
 * there is clipped (full-width scripts, which the fit table does not model). The `*Min` floors
 * are above the Text app's (1/12 shrinking to 1/24). The fit table (./emergency-fit.test.ts)
 * holds that the full limits fit at the `*Last` floors on every shape it sweeps.
 */
export const EMERGENCY_FIT = Object.freeze({
  headingMinFraction: 1 / 10,
  bodyMinFraction: 1 / 20,
  headingLastFraction: 1 / 16,
  bodyLastFraction: 1 / 32,
  paddingFraction: 0.04,
});

/** The durations the sender picks from (decision C). Minutes. */
export const EMERGENCY_DURATIONS_MINUTES = [15, 60, 240, 1440] as const;
export const EmergencyDurationMinutesSchema = z.literal(EMERGENCY_DURATIONS_MINUTES);
export type EmergencyDurationMinutes = (typeof EMERGENCY_DURATIONS_MINUTES)[number];
export const EMERGENCY_DEFAULT_DURATION_MINUTES: EmergencyDurationMinutes = 60;
/** Twin of the CHECK `expires_at <= created_at + 24 hours` (step 2). */
export const EMERGENCY_MAX_DURATION_MINUTES = 1440;
export const EMERGENCY_MAX_DURATION_MS = EMERGENCY_MAX_DURATION_MINUTES * 60_000;

/** Triggers per organisation per rolling hour, counted in the database (section 7). */
export const EMERGENCY_TRIGGERS_PER_HOUR = 20;

/**
 * The limits on a message the licence restricts (shared decision 5 of the later licence phases,
 * DECIDED by Michael, 2026-12-18: "In try-out, while locked, or on a parked screen, only the
 * highest severity may be sent, at most 3 messages in 24 hours, and each lasts at most 60
 * minutes"; docs/licence-parked-screens-design.md section 3.12). An active organisation's message
 * to screens that are not parked is not restricted.
 */
export const LICENCE_RESTRICTED_EMERGENCY = Object.freeze({
  severity: 'emergency',
  maxDurationMinutes: 60,
  perDay: 3,
} as const);
/** The route limit of the trigger, per client and minute, as push's (section 7). */
export const EMERGENCY_TRIGGER_ROUTE_PER_MINUTE = 30;
/** Displays named in one trigger: the limit of a push (section 2). */
export const EMERGENCY_MAX_TARGET_DISPLAYS = ABSOLUTE.maxPushDisplays;
/** Ended messages the list returns, newest first. The activity log has the rest. */
export const EMERGENCY_RECENT_LIMIT = 50;

const lineBreaks = (text: string): number => text.split('\n').length - 1;

/**
 * Characters that draw nothing on their own, which the shared text rules let through: format
 * characters (\p{Cf}: zero-width space, soft hyphen, word joiner, tag characters, the
 * interlinear annotation and deprecated format controls) except the zero-width joiner and
 * non-joiner that emoji and several scripts need, the combining grapheme joiner, and the blank
 * letters (Hangul fillers, the blank Braille pattern). With them a "required" heading could be a
 * full-screen red "Emergency" with nothing under it.
 */
const INVISIBLE = /[\p{Cf}\u034f\u115f\u1160\u3164\uffa0\u2800]/u;
const JOINERS = /[\u200c\u200d]/gu;
const hasInvisible = (text: string): boolean => INVISIBLE.test(text.replace(JOINERS, ''));
/** More than four combining marks on one character stack out of the line ("Zalgo" text). */
const STACKED_MARKS = /\p{M}{5,}/u;
/** Something a reader can see: a letter, a digit or a symbol. */
const VISIBLE = /[\p{L}\p{N}\p{S}]/u;

function emergencyText<T extends z.ZodType<string>>(schema: T, what: string) {
  return schema
    .refine((text) => !hasInvisible(text), `${what} must not contain invisible characters`)
    .refine((text) => !STACKED_MARKS.test(text), `${what} has too many accents on one character`);
}

/** The heading: one line, 1 to 60 characters, trimmed; no control or text-direction characters. */
export const EmergencyHeadingSchema = emergencyText(
  appTextSchema(EMERGENCY_HEADING_MAX_LENGTH, 'heading', { required: true }),
  'heading',
).refine((text) => VISIBLE.test(text), 'heading needs a letter, a digit or a symbol');
/** The body: 0 to 280 characters, trimmed, line feeds kept (at most two); no other control characters. */
export const EmergencyBodySchema = emergencyText(
  appTextSchema(EMERGENCY_BODY_MAX_LENGTH, 'message', { multiLine: true }),
  'message',
)
  .refine(
    (body) => body === '' || body.replace(JOINERS, '').trim() !== '',
    'message must not be only joiners',
  )
  .refine((body) => lineBreaks(body) <= EMERGENCY_BODY_MAX_LINE_BREAKS, {
    message: `message may have at most ${String(EMERGENCY_BODY_MAX_LINE_BREAKS)} line breaks`,
  });

/**
 * What is shown. A union of one member today (section 1.3): an image or a takeover is a new
 * member in a later heartbeat version, never an optional field here.
 */
export const EmergencyContentSchema = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('text'), heading: EmergencyHeadingSchema, body: EmergencyBodySchema })
    .strict(),
]);
export type EmergencyContent = z.infer<typeof EmergencyContentSchema>;

/**
 * Which screens (section 2). `all` is every screen of the organisation that is not deleted,
 * decided at each heartbeat; `screens` is fixed at the trigger. Groups and tags are resolved to
 * ids by the client.
 */
export const EMERGENCY_SCOPES = ['all', 'screens'] as const;
export const EmergencyScopeSchema = z.enum(EMERGENCY_SCOPES);
export type EmergencyScope = z.infer<typeof EmergencyScopeSchema>;

export const EmergencyTargetSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('all') }).strict(),
  z
    .object({
      scope: z.literal('screens'),
      displayIds: z
        .array(DisplayIdSchema)
        .min(1)
        .max(EMERGENCY_MAX_TARGET_DISPLAYS)
        .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
          message: 'each screen may be named once',
        }),
    })
    .strict(),
]);
export type EmergencyTarget = z.infer<typeof EmergencyTargetSchema>;

/**
 * `POST /api/emergency-messages` with a required `Idempotency-Key` header (section 7). The
 * message starts at the commit, on the server clock: there is no start time.
 */
export const EmergencyTriggerRequestSchema = z
  .object({
    severity: EmergencySeveritySchema,
    content: EmergencyContentSchema,
    durationMinutes: EmergencyDurationMinutesSchema,
    target: EmergencyTargetSchema,
  })
  .strict();
export type EmergencyTriggerRequest = z.infer<typeof EmergencyTriggerRequestSchema>;

/** `POST /api/emergency-messages/:id/clear`: no fields. Clearing an ended or unknown message is 404. */
export const EmergencyClearRequestSchema = z.object({}).strict();
export type EmergencyClearRequest = z.infer<typeof EmergencyClearRequestSchema>;

/** A message is active while it is not cleared and `now() < expires_at`; nothing flips it (section 4). */
export const EMERGENCY_STATUSES = ['active', 'cleared', 'expired'] as const;
export const EmergencyStatusSchema = z.enum(EMERGENCY_STATUSES);
export type EmergencyStatus = z.infer<typeof EmergencyStatusSchema>;

/** Who sent or cleared it. Null name until TINNOX names the member; never an e-mail address. */
export const EmergencyMemberRefSchema = z
  .object({
    id: MembershipIdSchema,
    displayName: z.string().min(1).max(ABSOLUTE.maxNameLength).nullable(),
  })
  .strict();
export type EmergencyMemberRef = z.infer<typeof EmergencyMemberRefSchema>;

const count = z.number().int().nonnegative().max(ABSOLUTE.maxListItems);

/**
 * One message in the list, the banner and the head of the detail page. Read with `org.read`:
 * every member sees that a message is up and who sent it (section 3).
 * - `screenCount`: the screens it targets now that are not deleted (for `all`, every screen of
 *   the organisation that is not deleted);
 * - `showingCount`: of those, the ones whose status is `showing` (0 once it has ended);
 * - `reportedCount`: the screens that ever reported showing it (one `emergency_delivery` row
 *   each), kept after it ends.
 * The portal words these "reported showing", never "delivered" (section 6).
 */
export const EmergencySummarySchema = z
  .object({
    id: UuidSchema,
    severity: EmergencySeveritySchema,
    content: EmergencyContentSchema,
    scope: EmergencyScopeSchema,
    status: EmergencyStatusSchema,
    createdAt: UtcTimestampSchema,
    /** Null when the sender's membership no longer exists. */
    createdBy: EmergencyMemberRefSchema.nullable(),
    expiresAt: UtcTimestampSchema,
    clearedAt: UtcTimestampSchema.nullable(),
    clearedBy: EmergencyMemberRefSchema.nullable(),
    screenCount: count,
    showingCount: count,
    reportedCount: count,
  })
  .strict()
  .superRefine((m, ctx) => {
    if ((m.status === 'cleared') !== (m.clearedAt !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['clearedAt'],
        message: 'clearedAt is set exactly when cleared',
      });
    }
    if (m.clearedAt === null && m.clearedBy !== null) {
      ctx.addIssue({ code: 'custom', path: ['clearedBy'], message: 'clearedBy needs clearedAt' });
    }
    if (m.showingCount > m.screenCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['showingCount'],
        message: 'showingCount exceeds screenCount',
      });
    }
    if (m.status !== 'active' && m.showingCount !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['showingCount'],
        message: 'an ended message shows on no screen',
      });
    }
    if (Date.parse(m.expiresAt) - Date.parse(m.createdAt) > EMERGENCY_MAX_DURATION_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['expiresAt'],
        message: 'a message lasts at most 24 hours',
      });
    }
  });
export type EmergencySummary = z.infer<typeof EmergencySummarySchema>;

/** `GET /api/emergency-messages`: every active message, and the most recent ended ones. */
export const EmergencyListResponseSchema = z
  .object({
    active: z
      .array(EmergencySummarySchema)
      .max(ABSOLUTE.maxListItems)
      .refine(
        (items) => items.every((m) => m.status === 'active'),
        'active lists active messages only',
      ),
    recent: z
      .array(EmergencySummarySchema)
      .max(EMERGENCY_RECENT_LIMIT)
      .refine(
        (items) => items.every((m) => m.status !== 'active'),
        'recent lists ended messages only',
      ),
  })
  .strict();
export type EmergencyListResponse = z.infer<typeof EmergencyListResponseSchema>;

/**
 * Per-screen status (section 6):
 * - showing: the last report, newer than `heartbeatStaleAfterSeconds`, names this message;
 * - waiting: the screen is reporting and has not named it yet;
 * - not_reporting: no accepted report within `heartbeatStaleAfterSeconds` (`lastReportAt` says since when);
 * - player_too_old: the last report was heartbeat version 1;
 * - no_player: the screen is not paired;
 * - ended: the message is cleared or expired; `firstReportedAt` says whether it showed. Every
 *   row of an ended message is `ended`, and no row of an active one.
 * For an active message the first that holds wins: no_player, player_too_old, not_reporting,
 * then showing or waiting.
 */
export const EMERGENCY_SCREEN_STATUSES = [
  'showing',
  'waiting',
  'not_reporting',
  'player_too_old',
  'no_player',
  'ended',
] as const;
export const EmergencyScreenStatusSchema = z.enum(EMERGENCY_SCREEN_STATUSES);
export type EmergencyScreenStatus = z.infer<typeof EmergencyScreenStatusSchema>;

export const EmergencyScreenRowSchema = z
  .object({
    display: DisplayRefSchema,
    status: EmergencyScreenStatusSchema,
    /** When the player first reported showing this message; kept after it ends. */
    firstReportedAt: UtcTimestampSchema.nullable(),
    /** The display's last accepted report; null when it never reported. */
    lastReportAt: UtcTimestampSchema.nullable(),
  })
  .strict()
  .superRefine((row, ctx) => {
    if (row.status === 'showing' && (row.firstReportedAt === null || row.lastReportAt === null)) {
      ctx.addIssue({ code: 'custom', path: ['status'], message: 'showing needs a report' });
    }
  });
export type EmergencyScreenRow = z.infer<typeof EmergencyScreenRowSchema>;

/**
 * `GET /api/emergency-messages/:id`, and the answer of trigger and clear. `screens` is one row
 * per screen the message targets now, so it agrees with `screenCount` and `showingCount`; not
 * with `reportedCount`, which keeps screens deleted since they reported.
 */
export const EmergencyDetailSchema = z
  .object({
    message: EmergencySummarySchema,
    screens: z.array(EmergencyScreenRowSchema).max(ABSOLUTE.maxListItems),
  })
  .strict()
  .superRefine(({ message, screens }, ctx) => {
    const active = message.status === 'active';
    if (screens.some((row) => (row.status === 'ended') === active)) {
      ctx.addIssue({
        code: 'custom',
        path: ['screens'],
        message: 'rows are ended exactly when the message has ended',
      });
    }
    if (screens.length !== message.screenCount) {
      ctx.addIssue({ code: 'custom', path: ['screens'], message: 'one row per targeted screen' });
    }
    if (screens.filter((row) => row.status === 'showing').length !== message.showingCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['message', 'showingCount'],
        message: 'showingCount counts the rows that are showing',
      });
    }
  });
export type EmergencyDetail = z.infer<typeof EmergencyDetailSchema>;

/**
 * The message as a heartbeat version 2 reply names it (section 5.2). `remainingMs` is the time
 * left on the server's clock; the player counts it down on its monotonic clock from the moment
 * it sent the heartbeat (so a slow reply ends it early, never late) and never compares a server
 * time with its own (section 4, rule 1). No
 * sender, no target, no expiry time: the player needs none of them. A reply to a report the
 * server ignored (`accepted: false`, a stale `seq`) names the current message all the same, so
 * the player's rules need no exception for it.
 */
export const EmergencyHeartbeatMessageSchema = z
  .object({
    id: UuidSchema,
    severity: EmergencySeveritySchema,
    content: EmergencyContentSchema,
    remainingMs: z.number().int().min(1).max(EMERGENCY_MAX_DURATION_MS),
  })
  .strict();
export type EmergencyHeartbeatMessage = z.infer<typeof EmergencyHeartbeatMessageSchema>;

/** What a version 2 heartbeat says the player is drawing at the moment it is sent. */
export const EmergencyHeartbeatAckSchema = z.object({ id: UuidSchema }).strict();
export type EmergencyHeartbeatAck = z.infer<typeof EmergencyHeartbeatAckSchema>;

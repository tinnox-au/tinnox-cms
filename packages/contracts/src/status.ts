import { z } from 'zod';
import {
  DisplayIdSchema,
  PublicationIdSchema,
  RegistrationIdSchema,
  UtcTimestampSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import {
  PlayerErrorSchema,
  PlayerStateSchema,
  ReportedSoundSchema,
  StagingPhaseSchema,
} from './player.ts';

/**
 * Single headline for the portal. Derived only from stored facts:
 * - held: the screen is sent the holding screen (docs/licence-email-phase-design.md sections 6.1
 *   and 6.6) and its player reports, an error included; decided after unpaired, nothing_published
 *   and awaiting_player of a player that never reported, and stale
 * - unpaired: no active player registration
 * - nothing_published: no desired publication
 * - awaiting_player: paired, but no report received since registration
 * - stale: the last report is older than the staleness threshold
 * - updating: the player reports a different (or no) active publication than desired
 * - error: the player reports an error state
 * - standing_by: the player holds the desired publication and reports nothing is due to show now
 * - in_sync: the player recently reported that it is playing the desired publication
 */
export const DELIVERY_SUMMARIES = [
  'held',
  'unpaired',
  'nothing_published',
  'awaiting_player',
  'stale',
  'updating',
  'error',
  'standing_by',
  'in_sync',
] as const;
export const DeliverySummarySchema = z.enum(DELIVERY_SUMMARIES);
export type DeliverySummary = z.infer<typeof DeliverySummarySchema>;

const PlayerReleaseSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})(?:\.(?:0|[1-9][0-9]{0,3})){2}$/, 'must be a release number');

/**
 * The player software that sent the last report, read from its version string. That string is a
 * device's own text of up to 40 characters: one of any other form is `unknown`, and the text
 * itself is never in an answer.
 */
export const PlayerSoftwareSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('browser'), version: PlayerReleaseSchema }).strict(),
  z
    .object({
      kind: z.literal('device'),
      version: PlayerReleaseSchema,
      /** The sequence of the running release (`r13`), or null when the device did not say. */
      release: z.number().int().positive().nullable(),
    })
    .strict(),
  z.object({ kind: z.literal('unknown') }).strict(),
]);
export type PlayerSoftware = z.infer<typeof PlayerSoftwareSchema>;

/** `GET /api/displays/:id/status` */
export const DeliveryStatusViewSchema = z
  .object({
    displayId: DisplayIdSchema,
    paired: z.boolean(),
    registrationId: RegistrationIdSchema.nullable(),
    /** What the operator published. */
    desired: z
      .object({ publicationId: PublicationIdSchema, publishedAt: UtcTimestampSchema })
      .strict()
      .nullable(),
    /** Last publication the player reported as fully downloaded and verified. */
    downloaded: z.object({ publicationId: PublicationIdSchema }).strict().nullable(),
    /** What the player software last reported it is rendering. */
    active: z
      .object({ publicationId: PublicationIdSchema, itemIndex: z.number().int().nonnegative() })
      .strict()
      .nullable(),
    playerState: PlayerStateSchema.nullable(),
    staging: z
      .object({
        publicationId: PublicationIdSchema,
        phase: StagingPhaseSchema,
        assetsDone: z.number().int().nonnegative(),
        assetsTotal: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    /** Server receive time of the last accepted report. */
    lastHeartbeatAt: UtcTimestampSchema.nullable(),
    /** True when there is no report, or the last one is older than `staleAfterSeconds`. */
    stale: z.boolean(),
    staleAfterSeconds: z.number().int().positive(),
    errors: z.array(PlayerErrorSchema),
    summary: DeliverySummarySchema,
    /**
     * The screen is parked now: its organisation has more screens in use than licences, and it
     * is one of those added last, so nothing new can be published or pushed to it
     * (docs/licence-parked-screens-design.md section 3.1).
     */
    parked: z.boolean(),
    /**
     * When it will be parked if nothing changes: the session's `licence.screens.drop.at`, for
     * the screens that drop would park (section 3.10). Null when it is parked already, or no
     * drop is announced.
     */
    parkedFrom: UtcTimestampSchema.nullable(),
    /**
     * The hold day `H` of the screen (docs/licence-email-phase-design.md section 6.6): when
     * the screen is held, the day the holding screen started; for a parked screen whose
     * `parked` e-mail was handed over, the day it starts if the screen is still parked then.
     * Null otherwise, for a screen with nothing published (section 6.1), and while holds are
     * off (LICENCE_HOLDS_OFF, section 6.9). A screen is held exactly when this is set and not
     * after `asOf`, whatever its `summary`: one that is unpaired, never reported or stale keeps
     * that summary while held.
     */
    holdFrom: UtcTimestampSchema.nullable(),
    /**
     * What the last report said it is. Null without a report, and once the report is older than
     * the heartbeat history is kept (`heartbeatLogRetentionHours`), although `lastHeartbeatAt`
     * still has its time.
     */
    playerSoftware: PlayerSoftwareSchema.nullable(),
    /**
     * What the current player last said of its sound (docs/sound-on-screens-design.md section 3), in
     * a heartbeat of version 4 or later. Null without a report, and for a player whose last report
     * was of an older version: it cannot take the screen's sound setting. The setting itself is
     * `sound` of the display.
     */
    reportedSound: ReportedSoundSchema.nullable(),
    /** Server time the view was computed. */
    asOf: UtcTimestampSchema,
  })
  .strict();
export type DeliveryStatusView = z.infer<typeof DeliveryStatusViewSchema>;

/**
 * `GET /api/displays/status`: the status view of every display of the
 * organisation in one call, built exactly like the single-display route.
 * One item per display, in the order of `GET /api/displays`.
 */
export const DeliveryStatusListResponseSchema = z
  .object({ items: z.array(DeliveryStatusViewSchema).max(ABSOLUTE.maxListItems) })
  .strict();
export type DeliveryStatusListResponse = z.infer<typeof DeliveryStatusListResponseSchema>;

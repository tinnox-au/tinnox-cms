import { z } from 'zod';
import { ExpectedUpdatedAtSchema, UtcTimestampSchema, UuidSchema } from './ids.ts';
import { WAYFINDING_CLOSURE_MAX_REFS, WayfindingClosureReasonSchema } from './wayfinding-map.ts';
import { wayfindingRefKey, WayfindingRefSchema } from './wayfinding-v2.ts';

/**
 * The operator routes of closures (docs/wayfinding-plan.md sections 6.2 and 9, step 5.2): a
 * member closes paths, lifts, stairs or doors of the published map for a time, and visitors'
 * phones route round them from their next open, with no publish (threat T29). So a closure
 * carries no text of the member's: references of the published public document, a reason from
 * the closed list, and two instants.
 */

/**
 * Most closures one map may have open at once, those in force and those still to come. Under
 * WAYFINDING_OPEN_MAX_CLOSURES, so an open never leaves one out, and small enough that the
 * public answer stays under a megabyte more with every one of them full.
 */
export const WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX = 50;
/** Closures one client address may add in a minute (route rate limit, per API process). */
export const WAYFINDING_CLOSURES_PER_MINUTE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest a closure may last; a change for good belongs in the map. */
export const WAYFINDING_CLOSURE_MAX_DAYS = 180;
export const WAYFINDING_CLOSURE_MAX_MS = WAYFINDING_CLOSURE_MAX_DAYS * DAY_MS;
/** The furthest ahead a closure may start. */
export const WAYFINDING_CLOSURE_MAX_AHEAD_DAYS = 180;
export const WAYFINDING_CLOSURE_MAX_AHEAD_MS = WAYFINDING_CLOSURE_MAX_AHEAD_DAYS * DAY_MS;
/** How long ago a closure may say it started: the time a member takes over the form. */
export const WAYFINDING_CLOSURE_MAX_PAST_MINUTES = 15;
export const WAYFINDING_CLOSURE_MAX_PAST_MS = WAYFINDING_CLOSURE_MAX_PAST_MINUTES * 60 * 1000;
/** How long the list still shows a closure that ended, and at most how many of them. */
export const WAYFINDING_CLOSURE_ENDED_SHOWN_DAYS = 7;
export const WAYFINDING_CLOSURE_ENDED_SHOWN_MAX = 50;
/** Most starting places the list names (the screens' and the links' of one map). */
export const WAYFINDING_CLOSURE_STARTS_MAX = 1000;

/** An instant as the database can cast it: bounded text, and no year 0. */
const InstantSchema = ExpectedUpdatedAtSchema;

/** References of one layer, each once (compared by key, as the map's own are). */
const ClosureRefsSchema = z
  .array(WayfindingRefSchema)
  .max(WAYFINDING_CLOSURE_MAX_REFS)
  .refine((refs) => new Set(refs.map(wayfindingRefKey)).size === refs.length, {
    message: 'name each only once',
  });

/**
 * `POST /api/wayfinding/maps/:id/closures` (`map.write`). `versionId` is the published version
 * the member chose from: another one published since answers 409 `stale`. `startsAt` null: now,
 * by the database's clock. `confirmsCutOff` says the member was told that places can no longer
 * be reached and closes anyway; without it a closure that cuts any off is refused.
 */
export const WayfindingClosureCreateSchema = z
  .object({
    versionId: UuidSchema.transform((id) => id.toLowerCase()),
    pathRefs: ClosureRefsSchema,
    connectorRefs: ClosureRefsSchema,
    reason: WayfindingClosureReasonSchema,
    startsAt: InstantSchema.nullable(),
    endsAt: InstantSchema,
    confirmsCutOff: z.boolean(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const named = body.pathRefs.length + body.connectorRefs.length;
    if (named < 1 || named > WAYFINDING_CLOSURE_MAX_REFS) {
      ctx.addIssue({
        code: 'custom',
        path: ['pathRefs'],
        message: `choose 1 to ${String(WAYFINDING_CLOSURE_MAX_REFS)} paths, lifts, stairs or doors`,
      });
    }
  });
export type WayfindingClosureCreate = z.infer<typeof WayfindingClosureCreateSchema>;

/** `POST /api/wayfinding/closures/:id/clear`: no fields. */
export const WayfindingClosureClearRequestSchema = z.object({}).strict();

/** Where a closure stands by the database's clock; one ended early is `ended` too. */
export const WAYFINDING_CLOSURE_STATES = ['current', 'coming', 'ended'] as const;
export const WayfindingClosureStateSchema = z.enum(WAYFINDING_CLOSURE_STATES);
export type WayfindingClosureState = z.infer<typeof WayfindingClosureStateSchema>;

export const WayfindingClosureDtoSchema = z
  .object({
    id: UuidSchema,
    mapId: UuidSchema,
    state: WayfindingClosureStateSchema,
    pathRefs: z.array(WayfindingRefSchema).max(WAYFINDING_CLOSURE_MAX_REFS),
    connectorRefs: z.array(WayfindingRefSchema).max(WAYFINDING_CLOSURE_MAX_REFS),
    reason: WayfindingClosureReasonSchema,
    startsAt: UtcTimestampSchema,
    endsAt: UtcTimestampSchema,
    createdAt: UtcTimestampSchema,
    createdBy: UuidSchema,
    /** Set when a member ended it before its time. */
    clearedAt: UtcTimestampSchema.nullable(),
    clearedBy: UuidSchema.nullable(),
  })
  .strict();
export type WayfindingClosureDto = z.infer<typeof WayfindingClosureDtoSchema>;

/**
 * `GET /api/wayfinding/maps/:id/closures` (`org.read`): those in force and to come, by their
 * start, then those that ended in the last days, the latest first. `startRefs` are the places
 * besides the entrances that visitors set out from: where the organisation's screens stand (its
 * Wayfinding apps of this map) and where the active links start, each once. The portal asks what
 * a closure cuts off from the same places the server asks from.
 */
export const WayfindingClosureListResponseSchema = z
  .object({
    items: z
      .array(WayfindingClosureDtoSchema)
      .max(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX + WAYFINDING_CLOSURE_ENDED_SHOWN_MAX),
    startRefs: z.array(WayfindingRefSchema).max(WAYFINDING_CLOSURE_STARTS_MAX),
  })
  .strict();
export type WayfindingClosureListResponse = z.infer<typeof WayfindingClosureListResponseSchema>;

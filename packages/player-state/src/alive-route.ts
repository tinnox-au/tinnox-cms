// The liveness report of the device player (docs/linux-player-build-plan.md, steps 9 and 12): the
// page tells the supervisor every ALIVE_INTERVAL_MS that it still runs, and in which coarse state.
// The supervisor records the time and the state and shows them in its health answer; the
// watchdog of step 12 restarts the browser when the reports stop. Imported as
// '@tinnox/player-state/alive-route', not from the package's root: its schemas are built when the
// module loads, and the browser player, which calls no supervisor, must not carry them.
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';

/**
 * POST: the page is alive. The body is AliveRequestSchema; the answer is `{}`, or 409 for a report
 * of another release than the supervisor's.
 */
export const ALIVE_PATH = `${LOCAL_PATH_PREFIX}alive`;

/** GET: the supervisor is up, and when the page last said it was alive. */
export const HEALTH_PATH = `${LOCAL_PATH_PREFIX}health`;

/** How often the device player reports that it is alive. */
export const ALIVE_INTERVAL_MS = 10_000;

/** The largest body the alive route takes. */
export const ALIVE_REQUEST_MAX_BYTES = 1024;

/**
 * The coarse states a report may name: the phases of the player's state machine
 * (PLAYER_PHASES of apps/player-web/src/core/machine.ts). The device platform holds every phase
 * to be a state, and its tests (local-transport.test.ts) every state to be a phase, at compile
 * time. A phase says nothing about the registration or the content.
 */
export const ALIVE_STATES = [
  'booting',
  'standby',
  'unpaired',
  'pairing',
  'idle',
  'playing',
  'faulted',
  'revoked',
  'resetting',
] as const;
export type AliveState = (typeof ALIVE_STATES)[number];

/** The one reason an `idle` report may give: the page has content, and nothing is due now. */
export const ALIVE_IDLE_REASONS = ['nothing_due'] as const;
export type AliveIdleReason = (typeof ALIVE_IDLE_REASONS)[number];

/**
 * The highest release sequence: MAX_SEQUENCE of the release format, which this package may not
 * import (apps/player-supervisor/src/update/release.test.ts holds the two equal).
 */
export const ALIVE_SEQUENCE_MAX = 999_999_999_999_999;

/**
 * What the page of a touch image says of itself (CMS-118; docs/wayfinding-kiosk-design.md 8.11):
 * facts of the browser, side by side, and no judgement of whether the page is in front, since
 * which of them changes when something covers the page is not known yet (line 20 of the note's
 * escape list). The supervisor's watchdog acts on those in its IN_FRONT_SIGNALS, which is empty
 * until then. Read when a report is sent and at no touch. The kind of the last pointer is left out:
 * it would say that somebody had touched the screen. `focused` very probably says so too, once for
 * each start of the browser, and goes before a pilot (docs/wayfinding-plan.md, 14.39).
 */
export const AlivePageSchema = z
  .object({
    /** `document.visibilityState` is `visible`. */
    visible: z.boolean(),
    /** `document.hasFocus()`. */
    focused: z.boolean(),
    /** `navigator.maxTouchPoints`. */
    touchPoints: z.number().int().min(0).max(1000),
  })
  .strict();
export type AlivePage = z.infer<typeof AlivePageSchema>;

/**
 * A report. Three fields are optional, so a page of an older build still reports
 * (docs/linux-player-update-design.md, section 7.1):
 * - `sequence`: the release the page's bundle belongs to (the meta element of its index.html). A
 *   supervisor that knows its own release's sequence answers a report with another one, or with
 *   none, 409, and neither its watchdog nor an update's trial counts it;
 * - `reason`: why an `idle` page shows nothing, for the trial's table of healthy states. Only
 *   with `idle`;
 * - `page`: from a touch image only. A supervisor of an older release refuses a report that has
 *   it (400), and the page then leaves it out (device-platform.ts). The first report of a load has
 *   none, and the watchdog takes a report without it for a new load.
 */
export const AliveRequestSchema = z
  .object({
    state: z.enum(ALIVE_STATES),
    sequence: z.number().int().min(1).max(ALIVE_SEQUENCE_MAX).optional(),
    reason: z.enum(ALIVE_IDLE_REASONS).optional(),
    page: AlivePageSchema.optional(),
  })
  .strict()
  .refine((report) => report.reason === undefined || report.state === 'idle', {
    path: ['reason'],
    message: 'only an idle report gives a reason',
  });
export type AliveRequest = z.infer<typeof AliveRequestSchema>;

/** The answer of the alive route. */
export const AliveResponseSchema = z.object({}).strict();

/** The last report, as the health answer shows it; null until the page has reported once. */
export const AliveRecordSchema = z
  .object({
    state: z.enum(ALIVE_STATES),
    /** When the report arrived, by the supervisor's wall clock. */
    at: z.iso.datetime(),
    /** How long ago it arrived, by the supervisor's monotonic clock, in whole milliseconds. */
    ageMs: z.number().int().nonnegative(),
  })
  .strict();
export type AliveRecord = z.infer<typeof AliveRecordSchema>;

/** What the page last said of itself, and when, by the supervisor's wall clock. */
export const AlivePageRecordSchema = AlivePageSchema.extend({ at: z.iso.datetime() }).strict();
export type AlivePageRecord = z.infer<typeof AlivePageRecordSchema>;

export const HealthResponseSchema = z
  .object({
    status: z.literal('ok'),
    alive: AliveRecordSchema.nullable(),
    /** Absent until a page has said it: always, on an image without touch. */
    page: AlivePageRecordSchema.optional(),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

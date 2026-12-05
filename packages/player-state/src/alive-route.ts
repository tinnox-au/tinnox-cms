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
 * A report. Two fields are optional, so a page of an older build still reports
 * (docs/linux-player-update-design.md, section 7.1):
 * - `sequence`: the release the page's bundle belongs to (the meta element of its index.html). A
 *   supervisor that knows its own release's sequence answers a report with another one, or with
 *   none, 409, and neither its watchdog nor an update's trial counts it;
 * - `reason`: why an `idle` page shows nothing, for the trial's table of healthy states. Only
 *   with `idle`.
 */
export const AliveRequestSchema = z
  .object({
    state: z.enum(ALIVE_STATES),
    sequence: z.number().int().min(1).max(ALIVE_SEQUENCE_MAX).optional(),
    reason: z.enum(ALIVE_IDLE_REASONS).optional(),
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

export const HealthResponseSchema = z
  .object({ status: z.literal('ok'), alive: AliveRecordSchema.nullable() })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

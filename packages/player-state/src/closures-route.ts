// What was closed on the maps of this screen at the server's last answer, kept by the supervisor
// for a page that starts again with no connection (docs/wayfinding-kiosk-closures-design.md 5.1).
// In the supervisor's memory only: never in a file, a log line, the health answer or a heartbeat.
// Imported as '@tinnox/player-state/closures-route', not from the package's root: the browser
// player, which has no supervisor, must not carry it.
import { PLAYER_CLOSURES_MAX_BYTES, PlayerClosuresResponseSchema } from '@tinnox/contracts';
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';

/**
 * PUT: a `KeptClosures`, answered `{}`, or 409 for a registration the device does not hold now.
 * GET: `KeptClosuresResponseSchema`; null when there is none for this registration.
 */
export const closuresPath = (registrationId: string): string =>
  `${LOCAL_PATH_PREFIX}closures/${registrationId}`;

/** The largest body either way: the server's largest answer, with its age and what is round it. */
export const KEPT_CLOSURES_MAX_BYTES = PLAYER_CLOSURES_MAX_BYTES + 100;

/** An answer of `GET /player/closures`, and how long ago the page asked for it. */
export const KeptClosuresSchema = PlayerClosuresResponseSchema.extend({ ageMs: z.number().min(0) });
export type KeptClosures = z.infer<typeof KeptClosuresSchema>;

export const KeptClosuresResponseSchema = z
  .object({ closures: KeptClosuresSchema.nullable() })
  .strict();

// What was closed on the maps of this screen at the server's last answer, kept by the supervisor
// for a page that starts again with no connection (docs/wayfinding-kiosk-closures-design.md 5.1).
// In the supervisor's memory only: never in a file, a log line, the health answer or a heartbeat.
// Imported as '@tinnox/player-state/closures-route', not from the package's root: the browser
// player, which has no supervisor, must not carry it.
import { PLAYER_CLOSURES_MAX_BYTES, PlayerClosuresResponseSchema } from '@tinnox/contracts';
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';

/**
 * GET: `KeptClosuresResponseSchema`; no `closures` when there are none for this registration.
 * PUT: `KeepClosuresRequestSchema`, answered `KeepClosuresResponseSchema`. 409 when `version` is
 * not the present one, or the registration is not the device's now: a write that was held up, or
 * comes from a page that is gone, never takes the place of a later one.
 */
export const closuresPath = (registrationId: string): string =>
  `${LOCAL_PATH_PREFIX}closures/${registrationId}`;

/** The largest body either way: the server's largest answer, with its age and what is round it. */
export const KEPT_CLOSURES_MAX_BYTES = PLAYER_CLOSURES_MAX_BYTES + 100;

/** An answer of `GET /player/closures`, and how long ago the page asked for it. */
export const KeptClosuresSchema = PlayerClosuresResponseSchema.extend({ ageMs: z.number().min(0) });
export type KeptClosures = z.infer<typeof KeptClosuresSchema>;

/** Another one after each change of what is kept. */
const version = z.number().int().min(0);
export const KeptClosuresResponseSchema = z
  .object({ version, closures: KeptClosuresSchema.nullable() })
  .strict();
export type KeptClosuresResponse = z.infer<typeof KeptClosuresResponseSchema>;
/** `version`: of what the page last saw here, which this takes the place of. */
export const KeepClosuresRequestSchema = KeptClosuresSchema.extend({ version });
export type KeepClosuresRequest = z.infer<typeof KeepClosuresRequestSchema>;
export const KeepClosuresResponseSchema = z.object({ version }).strict();

import { z } from 'zod';

/**
 * `GET /player/update`, with the device token (docs/linux-player-update-design.md, section 9):
 * which release this display should run. Answered with `Cache-Control: no-store` and no `Age`;
 * the answer's `Date` is the device's trusted time. A 404 means no updates are offered.
 *
 * **The answer never grows.** The supervisor on every device in the field reads it with this
 * strict schema (apps/player-supervisor/src/update/pointer.ts), and that reader is fixed in each
 * release already installed: a field added here would make every one of them refuse the pointer,
 * which leaves a device with no trusted time and no update until the field is taken back. A new
 * fact gets a new path, never a new field or a wider value here.
 */
export const PLAYER_UPDATE_PATH = '/player/update';

/** A product name: lower-case letters, digits and dashes (the release format's PRODUCT). */
export const PLAYER_UPDATE_PRODUCT = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The highest release sequence (the release format's MAX_SEQUENCE). */
export const PLAYER_UPDATE_MAX_SEQUENCE = 999_999_999_999_999;

export const PlayerUpdatePointerSchema = z
  .object({
    product: z.string().regex(PLAYER_UPDATE_PRODUCT),
    /** The release to run, by its sequence and the SHA-256 of its manifest; null for none. */
    target: z
      .object({
        sequence: z.number().int().min(1).max(PLAYER_UPDATE_MAX_SEQUENCE),
        manifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .nullable(),
    /** The lowest key set version the device must hold before it installs anything. */
    keysetVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export type PlayerUpdatePointer = z.infer<typeof PlayerUpdatePointerSchema>;

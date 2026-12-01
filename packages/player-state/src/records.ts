import {
  CanvasSchema,
  DisplayIdSchema,
  ManifestSchema,
  OpaqueTokenSchema,
  OrgIdSchema,
  PairingCodeSchema,
  PairingSessionIdSchema,
  PlayerErrorSchema,
  RectSchema,
  RegistrationIdSchema,
  StagingPhaseSchema,
  UtcTimestampSchema,
} from '@tinnox/contracts';
import { z } from 'zod';

/**
 * What the player keeps about its registration. `deviceToken` is the bearer
 * credential (prototype-m0.md D8); it is null once the server has rejected it.
 */
export const RegistrationRecordSchema = z
  .object({
    registrationId: RegistrationIdSchema,
    orgId: OrgIdSchema,
    deviceToken: OpaqueTokenSchema.nullable(),
    display: z
      .object({
        id: DisplayIdSchema,
        name: z.string().max(200),
        canvas: CanvasSchema,
        contentRect: RectSchema.nullable(),
      })
      .strict(),
    pairedAt: UtcTimestampSchema,
    revokedAt: UtcTimestampSchema.nullable(),
  })
  .strict();
export type RegistrationRecord = z.infer<typeof RegistrationRecordSchema>;

/** The complete, verified publication the renderer plays. */
export const ActiveVersionSchema = z
  .object({ manifest: ManifestSchema, activatedAt: UtcTimestampSchema })
  .strict();
export type ActiveVersion = z.infer<typeof ActiveVersionSchema>;

/** An update in progress or the last failed one. Never rendered. */
export const StagingRecordSchema = z
  .object({
    manifest: ManifestSchema,
    phase: StagingPhaseSchema,
    assetsDone: z.number().int().nonnegative(),
    assetsTotal: z.number().int().nonnegative(),
    startedAt: UtcTimestampSchema,
  })
  .strict();
export type StagingRecord = z.infer<typeof StagingRecordSchema>;

/** A pairing session in progress, kept so a reload shows the same code. */
export const PairingRecordSchema = z
  .object({
    pairingId: PairingSessionIdSchema,
    code: PairingCodeSchema,
    pollingToken: OpaqueTokenSchema,
    /** Server time; shown in diagnostics only, never compared with the local clock. */
    expiresAt: UtcTimestampSchema,
    /**
     * Local-clock deadline (ms since the epoch by this device's clock), computed from the
     * server's relative lifetime when the code was issued. Correct however wrong the
     * device clock is, as long as it is not changed while the code is shown.
     */
    localExpiresAtMs: z.number().int().nonnegative(),
    pollIntervalMs: z.number().int().min(1000).max(60_000),
  })
  .strict();
export type PairingRecord = z.infer<typeof PairingRecordSchema>;

export const StoredErrorsSchema = z.array(PlayerErrorSchema).max(50);

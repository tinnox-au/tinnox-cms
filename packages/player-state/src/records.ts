import {
  CanvasSchema,
  DisplayIdSchema,
  StoredManifestSchema,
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

/**
 * The highest manifest version a device stores (docs/linux-player-update-design.md section 7.3):
 * the supervisor refuses to write a record with a higher one (apps/player-supervisor/src/
 * state-routes.ts, held to the level it writes by state-level.test.ts), and the device player
 * refuses a higher one from the server as unsupported (apps/player-web/src/platform/
 * device-platform.ts). Version 6 (web items, CMS-18) is stored-state level 2, which the
 * supervisor writes from release 0.9.0; release 0.8.0 read it and still wrote level 1, with 5
 * here, so that a rollback never finds a record it cannot read. Version 7 (maps and directories,
 * CMS-117 and CMS-142) is level 3, which the supervisor writes from release 0.11.0; release
 * 0.10.0 read it and still wrote level 2, with 6 here
 * (apps/player-supervisor/src/update/state-level.ts). Version 8 (dates on events, CMS-199) will
 * be level 4; until its two releases a device refuses it. The browser player has no such rule and
 * stores what it parses (apps/player-web/src/platform/idb-store.ts).
 */
export const DEVICE_STORED_MANIFEST_VERSION = 7;

/** The complete, verified publication the renderer plays. */
export const ActiveVersionSchema = z
  .object({ manifest: StoredManifestSchema, activatedAt: UtcTimestampSchema })
  .strict();
export type ActiveVersion = z.infer<typeof ActiveVersionSchema>;

/** An update in progress or the last failed one. Never rendered. */
export const StagingRecordSchema = z
  .object({
    manifest: StoredManifestSchema,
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

/**
 * The earliest time a correct clock can read: 1 January 2026, before this code was written. The
 * player's clock never reads earlier (apps/player-web/src/core/clock.ts), and a server time or a
 * stored clock before it is refused.
 */
export const CLOCK_MIN_MS = Date.UTC(2026, 0, 1);
/** The latest time the player believes a server or a stored clock: 1 January 2100. */
export const CLOCK_MAX_MS = Date.UTC(2100, 0, 1);

/**
 * What the player keeps of its clock (OFF-06), so a restart with no network and a wrong device
 * clock still plays schedules at about the right time. Written by the player at most every
 * CLOCK_SAVE_INTERVAL_MS while it runs, and when a server time is first accepted or moves
 * (apps/player-web/src/core/clock.ts says what each field means and when it is written).
 */
export const ClockRecordSchema = z
  .object({
    /**
     * The last known good time, in ms since the epoch: a time the true time had certainly
     * reached when the record was written (a server time carried forward by the monotonic
     * clock, never the device clock). The player's clock never reads earlier after a restart.
     */
    floorMs: z.number().int().min(CLOCK_MIN_MS).max(CLOCK_MAX_MS),
    /**
     * Server time less this device's clock, in ms, from the last accepted server time (0 when
     * there has been none). Used after a restart only while it is small (the device clock was
     * right but for drift); see clock.ts.
     */
    offsetMs: z.number().int().min(-CLOCK_MAX_MS).max(CLOCK_MAX_MS),
  })
  .strict();
export type ClockRecord = z.infer<typeof ClockRecordSchema>;

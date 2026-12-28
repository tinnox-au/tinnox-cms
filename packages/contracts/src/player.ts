import { z } from 'zod';
import { DisplaySoundSchema } from './display.ts';
import {
  DisplayIdSchema,
  MediaIdSchema,
  PublicationIdSchema,
  UtcTimestampSchema,
  UuidSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { EmergencyHeartbeatAckSchema, EmergencyHeartbeatMessageSchema } from './emergency.ts';
import { ManifestSchema } from './manifest.ts';

/**
 * `GET /player/manifest`
 * - 200 with ManifestResponse and `ETag: "<publicationId>"`
 * - 304 when `If-None-Match` equals the current ETag
 * - 204 when nothing is published to the display yet
 */
export const ManifestResponseSchema = z.object({ manifest: ManifestSchema }).strict();
export type ManifestResponse = z.infer<typeof ManifestResponseSchema>;

export function manifestEtag(publicationId: string): string {
  return `"${publicationId}"`;
}

/** Extracts the publication id from an ETag / If-None-Match value; null if it is not one of ours. */
export function publicationIdFromEtag(header: string | undefined | null): string | null {
  if (header === undefined || header === null || header.length > 200) return null;
  const match = /^(?:W\/)?"([0-9a-fA-F-]{36})"$/.exec(header.trim());
  return match?.[1]?.toLowerCase() ?? null;
}

/** `POST /player/media-urls` */
export const MediaUrlsRequestSchema = z
  .object({
    publicationId: PublicationIdSchema,
    assetIds: z.array(MediaIdSchema).min(1).max(ABSOLUTE.maxPlaylistItems),
  })
  .strict();
export type MediaUrlsRequest = z.infer<typeof MediaUrlsRequestSchema>;

export const MediaUrlsResponseSchema = z
  .object({
    publicationId: PublicationIdSchema,
    urls: z.array(
      z
        .object({
          assetId: MediaIdSchema,
          /** Absolute, short-lived, bound to this registration. Never log this value. */
          url: z.url(),
          expiresAt: UtcTimestampSchema,
        })
        .strict(),
    ),
  })
  .strict();
export type MediaUrlsResponse = z.infer<typeof MediaUrlsResponseSchema>;

/** Query string of `GET /player/media/:assetId`. `reg` binds the signature to one registration. */
export const MediaUrlQuerySchema = z
  .object({
    pub: PublicationIdSchema,
    reg: z.uuid(),
    exp: z.string().regex(/^[0-9]{10,12}$/, 'exp must be a unix timestamp in seconds'),
    sig: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'malformed signature'),
  })
  .strict();
export type MediaUrlQuery = z.infer<typeof MediaUrlQuerySchema>;

/** Field names that must be redacted wherever requests are logged. */
export const REDACTED_QUERY_PARAMS = ['sig'] as const;
export const REDACTED_HEADERS = [
  'authorization',
  'cookie',
  'set-cookie',
  'x-csrf-token',
  'stripe-signature',
] as const;

export const HEARTBEAT_SCHEMA_VERSION = 1;
/** Version 2: emergency messages (CMS-14). */
export const HEARTBEAT_SCHEMA_VERSION_V2 = 2;
/** Version 3: version 2 and the page's run (docs/licence-copied-players-design.md section 6.1). */
export const HEARTBEAT_SCHEMA_VERSION_V3 = 3;
/** Version 4: version 3 and the sound of the screen (docs/sound-on-screens-design.md section 2). */
export const HEARTBEAT_SCHEMA_VERSION_V4 = 4;

export const PLAYER_STATES = ['idle', 'playing', 'error'] as const;
export const PlayerStateSchema = z.enum(PLAYER_STATES);
export type PlayerState = z.infer<typeof PlayerStateSchema>;

/**
 * What a player says of its sound (docs/sound-on-screens-design.md section 3). `on`: the setting has
 * sound on, and the browser has not refused it so far. `muted`: the setting is muted or its volume
 * is 0, or no setting has arrived yet. `blocked`: the setting has sound on, and the browser refused
 * the last try or the device's image cannot play sound. None of them says that anybody hears it.
 */
export const REPORTED_SOUNDS = ['on', 'muted', 'blocked'] as const;
export const ReportedSoundSchema = z.enum(REPORTED_SOUNDS);
export type ReportedSound = z.infer<typeof ReportedSoundSchema>;

export const STAGING_PHASES = ['downloading', 'verifying', 'ready', 'failed'] as const;
export const StagingPhaseSchema = z.enum(STAGING_PHASES);
export type StagingPhase = z.infer<typeof StagingPhaseSchema>;

export const PLAYER_ERROR_CODES = [
  'manifest_malformed',
  'manifest_unsupported_version',
  'network_error',
  'auth_rejected',
  'download_failed',
  'size_mismatch',
  'integrity_mismatch',
  'quota_exceeded',
  'storage_error',
  'unsupported_media',
  'decode_failed',
  'playback_error',
  'internal_error',
] as const;
export const PlayerErrorCodeSchema = z.enum(PLAYER_ERROR_CODES);
export type PlayerErrorCode = z.infer<typeof PlayerErrorCodeSchema>;

export const PlayerErrorSchema = z
  .object({
    code: PlayerErrorCodeSchema,
    /** Short diagnostic text. Must not contain URLs with signatures or tokens. */
    message: z.string().max(ABSOLUTE.maxErrorMessageLength),
    at: UtcTimestampSchema,
    publicationId: PublicationIdSchema.nullable(),
    assetId: MediaIdSchema.nullable(),
  })
  .strict();
export type PlayerError = z.infer<typeof PlayerErrorSchema>;

/** The fields of every heartbeat version but `schemaVersion`; not a schema of its own. */
const heartbeatFields = z.object({
  /**
   * Strictly increasing per registration. The server ignores a report whose
   * seq is not greater than the last one it stored for the same registration.
   */
  seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  /** Player clock; informational only. The server records its own receive time. */
  sentAt: UtcTimestampSchema,
  /** Must equal the display bound to the device credential, otherwise the report is rejected. */
  displayId: DisplayIdSchema,
  /** Last publication fully downloaded and verified. */
  downloadedPublicationId: PublicationIdSchema.nullable(),
  /** Publication currently being rendered. */
  activePublicationId: PublicationIdSchema.nullable(),
  /** Index into the active manifest's `assets`. Null when nothing is active. */
  activeItemIndex: z.number().int().nonnegative().max(ABSOLUTE.maxPlaylistItems).nullable(),
  playerState: PlayerStateSchema,
  /** Update in progress, if any. */
  staging: z
    .object({
      publicationId: PublicationIdSchema,
      phase: StagingPhaseSchema,
      assetsDone: z.number().int().nonnegative().max(ABSOLUTE.maxPlaylistItems),
      assetsTotal: z.number().int().nonnegative().max(ABSOLUTE.maxPlaylistItems),
    })
    .strict()
    .nullable(),
  /** Most recent problems, newest first. */
  errors: z.array(PlayerErrorSchema).max(ABSOLUTE.maxHeartbeatErrors),
  player: z
    .object({
      /** Player build identifier. */
      version: z.string().max(40),
      /** Result of navigator.storage.persisted(); null when the API is unavailable. */
      storagePersisted: z.boolean().nullable(),
      online: z.boolean(),
    })
    .strict(),
});

/** The checks across fields of every heartbeat version. */
function checkHeartbeatBody(hb: z.infer<typeof heartbeatFields>, ctx: z.RefinementCtx): void {
  if ((hb.activePublicationId === null) !== (hb.activeItemIndex === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['activeItemIndex'],
      message: 'activePublicationId and activeItemIndex must both be set or both be null',
    });
  }
  if (hb.playerState === 'playing' && hb.activePublicationId === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['playerState'],
      message: 'playing requires an active publication',
    });
  }
  if (hb.staging !== null && hb.staging.assetsDone > hb.staging.assetsTotal) {
    ctx.addIssue({
      code: 'custom',
      path: ['staging', 'assetsDone'],
      message: 'assetsDone exceeds assetsTotal',
    });
  }
}

/**
 * `POST /player/heartbeat`, version 1. A report from player software; it is
 * evidence of what the software believes, not proof of what a physical panel shows.
 */
export const HeartbeatV1Schema = z
  .object({ schemaVersion: z.literal(HEARTBEAT_SCHEMA_VERSION), ...heartbeatFields.shape })
  .strict()
  .superRefine(checkHeartbeatBody);
export type HeartbeatV1 = z.infer<typeof HeartbeatV1Schema>;

/**
 * `POST /player/heartbeat`, version 2 (CMS-14): version 1 and `emergency`, the message on the
 * screen at the moment of sending, or null. A server answers in the version it was asked in
 * (`HeartbeatResponseV2Schema`); a server without version 2 refuses it with 400, and the player
 * then sends version 1, asking in version 2 again once an hour (docs/player-protocol-v1.md
 * section 8).
 */
export const HeartbeatV2Schema = z
  .object({
    schemaVersion: z.literal(HEARTBEAT_SCHEMA_VERSION_V2),
    ...heartbeatFields.shape,
    emergency: EmergencyHeartbeatAckSchema.nullable(),
  })
  .strict()
  .superRefine(checkHeartbeatBody);
export type HeartbeatV2 = z.infer<typeof HeartbeatV2Schema>;

/**
 * `POST /player/heartbeat`, version 3: version 2 and `run`, the random id the page drew when it
 * started and keeps in memory only. Two pages that send one credential in turn show up as runs
 * that return (docs/licence-copied-players-design.md section 6). The reply is the version 2 reply.
 * A server without version 3 refuses it with 400, and the player then sends version 2, asking in
 * version 3 again once an hour.
 */
export const HeartbeatV3Schema = z
  .object({
    schemaVersion: z.literal(HEARTBEAT_SCHEMA_VERSION_V3),
    ...heartbeatFields.shape,
    emergency: EmergencyHeartbeatAckSchema.nullable(),
    run: UuidSchema,
  })
  .strict()
  .superRefine(checkHeartbeatBody);
export type HeartbeatV3 = z.infer<typeof HeartbeatV3Schema>;

/**
 * `POST /player/heartbeat`, version 4: version 3 and `sound`, what the player says of its sound
 * (docs/sound-on-screens-design.md section 2). The reply is `HeartbeatResponseV4Schema`, which
 * carries the screen's setting. A server without version 4 refuses it with 400, and the player then
 * sends version 3 and is silent, asking in version 4 again once an hour.
 */
export const HeartbeatV4Schema = z
  .object({
    schemaVersion: z.literal(HEARTBEAT_SCHEMA_VERSION_V4),
    ...heartbeatFields.shape,
    emergency: EmergencyHeartbeatAckSchema.nullable(),
    run: UuidSchema,
    sound: ReportedSoundSchema,
  })
  .strict()
  .superRefine(checkHeartbeatBody);
export type HeartbeatV4 = z.infer<typeof HeartbeatV4Schema>;

/** Any heartbeat version the contract knows. */
export const HeartbeatSchema = z.discriminatedUnion('schemaVersion', [
  HeartbeatV1Schema,
  HeartbeatV2Schema,
  HeartbeatV3Schema,
  HeartbeatV4Schema,
]);
export type Heartbeat = z.infer<typeof HeartbeatSchema>;

export const HEARTBEAT_IGNORE_REASONS = ['stale_seq'] as const;

export const HeartbeatResponseSchema = z
  .object({
    /** False when the report was valid but ignored (for example an out-of-date seq). */
    accepted: z.boolean(),
    ignoredReason: z.enum(HEARTBEAT_IGNORE_REASONS).nullable(),
    /** What the server wants this display to play. Lets a player notice a publish without a manifest poll. */
    desiredPublicationId: PublicationIdSchema.nullable(),
    serverTime: UtcTimestampSchema,
    nextHeartbeatInMs: z.number().int().min(1000).max(600_000),
  })
  .strict();
export type HeartbeatResponse = z.infer<typeof HeartbeatResponseSchema>;
/** The reply to a version 1 heartbeat: the same schema under the name of its version. */
export const HeartbeatResponseV1Schema = HeartbeatResponseSchema;
export type HeartbeatResponseV1 = HeartbeatResponse;

/**
 * The reply to a version 2 heartbeat: the version 1 reply and `emergency`, the one message this
 * display shows now (the highest severity, then the newest), or null. A reply that names no
 * message, or another one, takes the old one down; the same one refreshes its countdown
 * (stage-c-emergency.md section 4). It is the reply to a version 3 heartbeat too. Never sent to a
 * version 1 request: a version 1 player refuses an unknown field.
 */
export const HeartbeatResponseV2Schema = HeartbeatResponseSchema.extend({
  emergency: EmergencyHeartbeatMessageSchema.nullable(),
}).strict();
export type HeartbeatResponseV2 = z.infer<typeof HeartbeatResponseV2Schema>;

/**
 * The reply to a version 4 heartbeat: the version 2 reply and `sound`, the screen's setting, never
 * null. The player's videos follow the latest such reply. Only ever sent to a version 4 request: an
 * older player refuses an unknown field.
 */
export const HeartbeatResponseV4Schema = HeartbeatResponseV2Schema.extend({
  sound: DisplaySoundSchema,
}).strict();
export type HeartbeatResponseV4 = z.infer<typeof HeartbeatResponseV4Schema>;

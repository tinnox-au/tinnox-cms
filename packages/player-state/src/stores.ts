import type { Manifest, PlayerError } from '@tinnox/contracts';
import type {
  ActiveVersion,
  ClockRecord,
  PairingRecord,
  RegistrationRecord,
  StagingRecord,
} from './records.ts';

/**
 * Durable player state: IndexedDB in the browser (apps/player-web/src/platform/idb-store.ts), a
 * file the supervisor writes on the device (apps/player-supervisor/src/file-state-store.ts), a
 * fake in unit tests. The contract suite of `@tinnox/player-state/testing` runs against the first
 * two, so what is written here holds for both.
 *
 * Every method is applied whole or not at all, and what a method stored is read back after a
 * restart. A record that no longer matches its schema reads as absent (null, or no errors).
 * Whether a put of a record that does not match its schema is refused or stored is the
 * implementation's choice; a getter never returns such a record.
 */
export interface StateStore {
  getRegistration(): Promise<RegistrationRecord | null>;
  /**
   * Stores a new registration and, in the same transaction, removes every
   * trace of the previous one (active and staging versions, pairing session,
   * heartbeat sequence, errors). The clock is the device's, not the registration's: it stays. Rejects, and changes nothing, when the record does not match
   * RegistrationRecordSchema.
   */
  replaceRegistration(registration: RegistrationRecord): Promise<void>;
  /**
   * Drops the credential, both versions and the pairing session, and marks the registration
   * revoked at `at`. A registration that is already revoked keeps its first time. The errors, the
   * heartbeat sequence and the clock stay. With no registration stored there is still none afterwards.
   */
  markRevoked(at: string): Promise<void>;

  getActive(): Promise<ActiveVersion | null>;
  getStaging(): Promise<StagingRecord | null>;
  putStaging(record: StagingRecord): Promise<void>;
  /** Removes the staging record; nothing happens when there is none. */
  clearStaging(): Promise<void>;
  /**
   * Atomic activation: in ONE transaction, check that `registrationId` is still
   * the stored, unrevoked registration and that the manifest is for its display, write the
   * active version and remove the staging record. Returns false (and changes nothing) when the
   * check fails.
   */
  activate(registrationId: string, manifest: Manifest, at: string): Promise<boolean>;

  /**
   * Returns a whole number greater than every one returned before, across reloads, and never
   * less than the whole milliseconds of `nowMs` (so the sequence still moves forward if its
   * stored floor is ever lost). Calls made at the same time get different numbers. A new
   * registration starts the sequence again.
   */
  nextHeartbeatSeq(nowMs: number): Promise<number>;

  /** The stored errors; none when nothing is stored. */
  getErrors(): Promise<PlayerError[]>;
  putErrors(errors: readonly PlayerError[]): Promise<void>;

  getPairing(): Promise<PairingRecord | null>;
  putPairing(record: PairingRecord): Promise<void>;
  /** Removes the pairing session; nothing happens when there is none. */
  clearPairing(): Promise<void>;

  /**
   * The player's clock record (OFF-06); null when none is stored, as in a store written before
   * the record existed. The store keeps what it is given: whether a floor may move back is the
   * player's rule (apps/player-web/src/core/clock.ts), not the store's.
   */
  getClock(): Promise<ClockRecord | null>;
  /**
   * Replaces the clock record. Rejects, and changes nothing, when it does not match
   * ClockRecordSchema.
   */
  putClock(record: ClockRecord): Promise<void>;
}

export interface StorageEstimate {
  readonly usage: number;
  readonly quota: number;
}

/**
 * Media bytes keyed by SHA-256, private to one organisation and registration: Cache Storage in the
 * browser (apps/player-web/src/platform/cache-assets.ts), files the supervisor writes on the device
 * (apps/player-supervisor/src/file-asset-store.ts), a fake in unit tests. The contract suite of
 * `@tinnox/player-state/testing` runs against the first two. Every method rejects a hash that is
 * not 64 lower-case hex digits.
 */
export interface AssetStore {
  /** True only when an entry exists and has exactly `bytes` bytes. */
  has(sha256: string, bytes: number): Promise<boolean>;
  /**
   * Stores verified bytes. In the player, throws PlayerFault `quota_exceeded` or
   * `storage_error`. The device's store also checks the bytes against `sha256` and refuses a
   * mismatch.
   */
  put(sha256: string, mediaType: string, blob: Blob): Promise<void>;
  getBlob(sha256: string): Promise<Blob | null>;
  list(): Promise<string[]>;
  delete(sha256: string): Promise<void>;
  /** Null when the browser cannot say. */
  estimate(): Promise<StorageEstimate | null>;
}

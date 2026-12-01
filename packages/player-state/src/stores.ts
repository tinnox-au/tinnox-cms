import type { Manifest, PlayerError } from '@tinnox/contracts';
import type { ActiveVersion, PairingRecord, RegistrationRecord, StagingRecord } from './records.ts';

/** Durable player state (IndexedDB in the browser, a fake in unit tests). */
export interface StateStore {
  getRegistration(): Promise<RegistrationRecord | null>;
  /**
   * Stores a new registration and, in the same transaction, removes every
   * trace of the previous one (active and staging versions, pairing session,
   * heartbeat sequence, errors).
   */
  replaceRegistration(registration: RegistrationRecord): Promise<void>;
  /** Drops the credential and both versions, and marks the registration revoked. */
  markRevoked(at: string): Promise<void>;

  getActive(): Promise<ActiveVersion | null>;
  getStaging(): Promise<StagingRecord | null>;
  putStaging(record: StagingRecord): Promise<void>;
  clearStaging(): Promise<void>;
  /**
   * Atomic activation: in ONE transaction, check that `registrationId` is still
   * the stored, unrevoked registration, write the active version and remove the
   * staging record. Returns false (and changes nothing) when the check fails.
   */
  activate(registrationId: string, manifest: Manifest, at: string): Promise<boolean>;

  /** Returns a sequence number greater than every one returned before, across reloads. */
  nextHeartbeatSeq(nowMs: number): Promise<number>;

  getErrors(): Promise<PlayerError[]>;
  putErrors(errors: readonly PlayerError[]): Promise<void>;

  getPairing(): Promise<PairingRecord | null>;
  putPairing(record: PairingRecord): Promise<void>;
  clearPairing(): Promise<void>;
}

export interface StorageEstimate {
  readonly usage: number;
  readonly quota: number;
}

/** Media bytes keyed by SHA-256, private to one organisation and registration. */
export interface AssetStore {
  /** True only when an entry exists and has exactly `bytes` bytes. */
  has(sha256: string, bytes: number): Promise<boolean>;
  /** Stores verified bytes. Throws PlayerFault `quota_exceeded` or `storage_error`. */
  put(sha256: string, mediaType: string, blob: Blob): Promise<void>;
  getBlob(sha256: string): Promise<Blob | null>;
  list(): Promise<string[]>;
  delete(sha256: string): Promise<void>;
  /** Null when the browser cannot say. */
  estimate(): Promise<StorageEstimate | null>;
}

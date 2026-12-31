// The device's durable player state (docs/linux-player-build-plan.md, section 2.4): the
// StateStore of @tinnox/player-state over one file that state-file.ts replaces atomically. It
// holds the same named records as the browser's IdbStateStore and gives the same answers; the
// contract suite of @tinnox/player-state/testing runs against both.
//
// One writer. Every call, a read too, goes through one queue in this process and runs alone, so
// a change sees the result of every change before it and a read never sees half of one. The
// supervisor is the only process that opens the directory: main.ts opens the store only once it
// holds the loopback port, which a second supervisor cannot take.
//
// Records are checked twice. A record given to a put must match its shared schema or the call
// rejects and changes nothing. A record read from the file that no longer matches (a file written
// by a newer build, then a return to this one) reads as absent, as in IdbStateStore, and stays
// in the file until a change replaces it; at start each such record is logged by name and a copy
// of the file is kept aside, once for each distinct content of those records.
//
// The heartbeat sequence. The player asks for a number every 15 seconds or so. Writing and
// syncing the file each time would wear the storage for nothing, so the file holds a reserved
// ceiling instead of the last number: numbers up to the ceiling are handed out from memory, and
// only a number past it writes the file, with a ceiling HEARTBEAT_SEQ_RESERVE further on. After
// a restart the sequence continues above the ceiling, so it is above every number ever handed
// out, written or not. A new ceiling is written twice in a row before any number under it leaves:
// the second write makes the previous generation hold it too, so a start that falls back to that
// generation (state-file.ts) is still above every number handed out.
//
// The cost is a jump: after a restart the numbers run ahead of the clock by at most the reserve,
// then count by one until the clock passes them. The server only compares them, so a jump means
// nothing to it. Numbers come from the clock in milliseconds, so the reserve is a time: two small
// writes an hour, and two after each restart, instead of one every heartbeat.
//
// The jumps add up. A restart that comes before the clock has passed the numbers starts above a
// ceiling that was already ahead, and writes one a reserve further on: a supervisor restarted
// every few minutes runs about one reserve further ahead of the clock each time. That is harmless
// while the file lives, and a new registration starts the sequence again. It would matter only if
// the ceiling were lost and the registration kept: the numbers from the clock would then be below
// the last one the server took for as long as the lead was.
//
// One thing is kept here and never written: what was closed on the screen's maps at the server's
// last answer (docs/wayfinding-kiosk-closures-design.md 5.1). It belongs to the registration, and
// the one queue decides between an answer and a revocation that arrive together.
import { randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { UtcTimestampSchema, type Manifest, type PlayerError } from '@tinnox/contracts';
import {
  ActiveVersionSchema,
  ClockRecordSchema,
  PairingRecordSchema,
  RegistrationRecordSchema,
  StagingRecordSchema,
  StoredErrorsSchema,
  type ActiveVersion,
  type ClockRecord,
  type PairingRecord,
  type RegistrationRecord,
  type StagingRecord,
  type StateStore,
} from '@tinnox/player-state';
import type {
  KeepClosuresRequest,
  KeptClosures,
  KeptClosuresResponse,
} from '@tinnox/player-state/closures-route';
import { HEARTBEAT_NOW_MAX_MS } from '@tinnox/player-state/state-routes';
import type { z } from 'zod';
import type { Log } from './log.ts';
import {
  decodeStateFile,
  encodeStateFile,
  StateFile,
  type StateRecords,
  type WriteOptions,
  type WriteStepHook,
} from './state-file.ts';

/** The directory of the state file, inside the supervisor's data directory. */
export const STATE_DIR_NAME = 'state';

/** How far past the number that needs it the ceiling of the heartbeat sequence is written. */
export const HEARTBEAT_SEQ_RESERVE = 60 * 60 * 1000;

/**
 * The names of the records in the file. The first five and `clock` are IdbStateStore's keys. A
 * file written before a record existed simply does not hold it, and the record reads as absent:
 * adding one needs no change of the format.
 */
const RECORD = {
  registration: 'registration',
  active: 'activeVersion',
  staging: 'stagingVersion',
  errors: 'errors',
  pairing: 'pairing',
  /** No heartbeat number above this was ever handed out. */
  seqReserved: 'heartbeatSeqReserved',
  /** The player's clock (OFF-06); added by step 16 of the plan. */
  clock: 'clock',
} as const;

/** The records that are checked against a shared schema when the file is read. */
const RECORD_SCHEMAS: readonly (readonly [string, z.ZodType])[] = [
  [RECORD.registration, RegistrationRecordSchema],
  [RECORD.active, ActiveVersionSchema],
  [RECORD.staging, StagingRecordSchema],
  [RECORD.errors, StoredErrorsSchema],
  [RECORD.pairing, PairingRecordSchema],
  [RECORD.clock, ClockRecordSchema],
];

const KEEP_PREVIOUS: WriteOptions = { dropPrevious: false };
const DROP_PREVIOUS: WriteOptions = { dropPrevious: true };
/** DROP_PREVIOUS, and the copy kept before an update's trial goes too (state-file.ts). */
const DROP_PREVIOUS_AND_COPY: WriteOptions = { dropPrevious: true, dropBeforeTrial: true };

export interface FileStateStoreOptions {
  readonly log: Log;
  /** The clock for the name of a file kept aside. */
  readonly now?: () => Date;
  /** A timer the device's clock cannot move, in milliseconds. */
  readonly elapsed?: () => number;
  /** HEARTBEAT_SEQ_RESERVE unless a test names another; 0 writes the file for every number. */
  readonly heartbeatSeqReserve?: number;
  /** For the fault tests (state-file.ts). */
  readonly onWriteStep?: WriteStepHook;
}

function parseOrNull<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> | null {
  if (value === undefined || value === null) return null;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const isSeq = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const reservedOf = (records: StateRecords): number => {
  const stored = records[RECORD.seqReserved];
  return isSeq(stored) ? stored : 0;
};

/** `records` without the named ones. */
function without(records: StateRecords, ...names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(records).filter(([name]) => !names.includes(name)));
}

/**
 * A state file kept aside before an update's trial (`state.json.before-trial`, design 7.1), read
 * with this build's schemas: what an update's trial and the release restored after it compare
 * their own state with.
 */
export interface StateCopy {
  /** The registration it holds; null when it holds none, or one this build cannot read. */
  readonly registration: RegistrationRecord | null;
  /** The ceiling of the heartbeat sequence it holds (0 for none). */
  readonly seqReserved: number;
  /** It holds an active publication this build reads (an update's baseline, schedule.ts). */
  readonly active: boolean;
  /** The records it holds that do not match this build's schemas, by name. */
  readonly unreadable: readonly string[];
}

/** The records of a state file's bytes as this build reads them; null when the file is unreadable. */
export function readStateCopy(bytes: Uint8Array): StateCopy | null {
  const decoded = decodeStateFile(bytes);
  if (decoded.kind !== 'records') return null;
  const { records } = decoded;
  const unreadable = RECORD_SCHEMAS.filter(([name, schema]) => {
    const value = records[name];
    return value !== undefined && value !== null && !schema.safeParse(value).success;
  }).map(([name]) => name);
  return {
    registration: parseOrNull(RegistrationRecordSchema, records[RECORD.registration]),
    seqReserved: reservedOf(records),
    active: parseOrNull(ActiveVersionSchema, records[RECORD.active]) !== null,
    unreadable,
  };
}

export class FileStateStore implements StateStore {
  readonly #file: StateFile;
  readonly #log: Log;
  readonly #reserve: number;
  readonly #elapsed: () => number;
  /** The server's last answer about closures. Not one of `#records`: no file ever holds it. */
  #closures: {
    readonly registrationId: string;
    readonly maps: KeptClosures['maps'];
    readonly askedAtMs: number;
  } | null = null;
  /**
   * Counts the changes of `#closures`: a write names the one it saw. From a random number, so
   * that none a page learnt from the process before this one is right here.
   */
  #closuresVersion = randomInt(2 ** 40);
  /** The records as the file holds them: each is checked against its schema when it is read. */
  #records: StateRecords = {};
  /** The records as text, to notice a change that changes nothing. */
  #text = '{}';
  /** The last heartbeat number handed out, by this process or any before it. */
  #seqLast = 0;
  /**
   * Numbers up to this one may be handed out without a write: the state file and its previous
   * generation both hold a ceiling at or above it.
   */
  #seqCovered = 0;
  /**
   * A write failed: the file holds the old state or the new one, and must be read again. That
   * read comes from the system's cache; after a failed sync it can show a change the storage
   * does not hold (the README says what that means for the log).
   */
  #unsure = false;
  #closed = false;
  #queue: Promise<void> = Promise.resolve();
  /** The names of the records this build could not read when the store opened. */
  #unreadableAtOpen: readonly string[] = [];

  private constructor(file: StateFile, options: FileStateStoreOptions) {
    this.#file = file;
    this.#log = options.log;
    this.#reserve = options.heartbeatSeqReserve ?? HEARTBEAT_SEQ_RESERVE;
    if (!isSeq(this.#reserve)) throw new Error('heartbeatSeqReserve must be a whole number');
    this.#elapsed = options.elapsed ?? (() => performance.now());
  }

  /**
   * Opens the state in `dir`, which is made if it is missing (its parent must exist). A state
   * file that cannot be read is kept aside and logged, and the previous generation is used when
   * there is one (state-file.ts); the store never starts empty without a log line that says why.
   */
  static async open(dir: string, options: FileStateStoreOptions): Promise<FileStateStore> {
    const file = await StateFile.open(dir, {
      log: options.log,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.onWriteStep === undefined ? {} : { onWriteStep: options.onWriteStep }),
    });
    const store = new FileStateStore(file, options);
    await store.#load();
    // Above every number a process before this one handed out; the first number asked for
    // writes a new ceiling.
    store.#seqLast = reservedOf(store.#records);
    store.#seqCovered = store.#seqLast;

    const unusable: string[] = [];
    for (const [name, schema] of RECORD_SCHEMAS) {
      const value = store.#records[name];
      if (value === undefined || value === null || schema.safeParse(value).success) continue;
      // The name only: a record may hold the device token.
      options.log('state_record_unreadable', { record: name });
      unusable.push(name);
    }
    store.#unreadableAtOpen = unusable;
    if (unusable.length > 0) {
      // The record stays in the file until a change replaces it, so every start finds it again:
      // one copy for each distinct content of the unusable records, not one for each start.
      const records = store.#records;
      await file.keepCopy((kept) =>
        unusable.every((name) => JSON.stringify(kept[name]) === JSON.stringify(records[name])),
      );
    }
    return store;
  }

  /**
   * The names of the records the state file held that this build's schemas could not read, as the
   * store opened: the same names its log said then (`state_record_unreadable`). The trial's rule 1
   * and the baseline of step S1 take them from here; the log line is for people.
   */
  unreadableAtOpen(): readonly string[] {
    return this.#unreadableAtOpen;
  }

  /** Reads the file into memory, at start and after a failed write. */
  async #load(): Promise<void> {
    const loaded = await this.#file.load();
    if (loaded.source === 'previous') {
      // Write the recovered state back as the state file, so the next start reads it there.
      try {
        await this.#file.write(encodeStateFile(loaded.records), KEEP_PREVIOUS);
      } catch (error) {
        // A full or failing data partition must not cost the device its state: the records are
        // in memory and still in the previous generation, so the store goes on, reads answer,
        // and the player can free space. The next change that is written makes the state file;
        // until one is, each start falls back the same way.
        this.#logWriteFailed(error);
      }
    }
    this.#records = loaded.records;
    this.#text = JSON.stringify(loaded.records);
    // A file lost since then has no registration, and `#commit` sees none go.
    const now = this.#get(RECORD.registration, RegistrationRecordSchema);
    if (now?.registrationId !== this.#closures?.registrationId) this.#closures = null;
    // Which generations hold the ceiling is not known after a failed write: the next number
    // writes it again.
    this.#seqCovered = this.#seqLast;
  }

  /** Runs `task` alone, after every call made before it. */
  #alone<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(async () => {
      if (this.#closed) throw new Error('the state store is closed');
      if (this.#unsure) {
        await this.#load();
        this.#unsure = false;
      }
      return task();
    });
    this.#queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * Replaces the records, in the file first and in memory once the file is written. A change
   * that changes nothing is not written, unless `always` says so or the previous generation is
   * to be dropped.
   */
  async #commit(
    records: StateRecords,
    options: WriteOptions = KEEP_PREVIOUS,
    always = false,
  ): Promise<void> {
    // Before the write: a revocation the file cannot take still ends what belonged to the pairing.
    if (records[RECORD.registration] !== this.#records[RECORD.registration]) {
      this.#closures = null;
      this.#closuresVersion += 1;
    }
    const text = JSON.stringify(records);
    // Nothing to write, and nothing to wear the storage for.
    if (!always && !options.dropPrevious && text === this.#text) return;
    try {
      await this.#file.write(encodeStateFile(records), options);
    } catch (error) {
      this.#unsure = true;
      this.#logWriteFailed(error);
      throw error;
    }
    this.#records = records;
    this.#text = text;
  }

  /** The system's error code only (ENOSPC, EIO): a message could hold a path. */
  #logWriteFailed(error: unknown): void {
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : null;
    this.#log('state_write_failed', {
      error: error instanceof Error ? error.name : 'unknown',
      code,
    });
  }

  #get<S extends z.ZodType>(name: string, schema: S): z.infer<S> | null {
    return parseOrNull(schema, this.#records[name]);
  }

  /** Lets the calls already made finish; every later call rejects. */
  async close(): Promise<void> {
    const closed = this.#queue.then(() => {
      this.#closed = true;
    });
    this.#queue = closed;
    await closed;
  }

  getRegistration(): Promise<RegistrationRecord | null> {
    return this.#alone(async () => this.#get(RECORD.registration, RegistrationRecordSchema));
  }

  replaceRegistration(registration: RegistrationRecord): Promise<void> {
    return this.#alone(async () => {
      const record = RegistrationRecordSchema.parse(registration);
      // Nothing of the registration before it stays: not a record, not the heartbeat sequence,
      // not the previous generation of the file, and not the copy kept before an update's trial
      // (a pairing the server issued is not undone by a rollback). The clock is the device's,
      // not the registration's, and stays when it is usable.
      const clock = this.#get(RECORD.clock, ClockRecordSchema);
      await this.#commit(
        clock === null
          ? { [RECORD.registration]: record }
          : { [RECORD.registration]: record, [RECORD.clock]: clock },
        DROP_PREVIOUS_AND_COPY,
      );
      this.#seqLast = 0;
      this.#seqCovered = 0;
    });
  }

  /**
   * Not a method of StateStore: puts back the registration an update's trial lost or changed
   * (docs/linux-player-update-design.md, section 7.1), from the copy kept before it. Only the
   * registration: the other records stay as they are when the registration is the same one, and go
   * when it is another one or none, as they belong to it (the clock stays). The heartbeat ceiling
   * is the higher of the two, so no number handed out under the old registration comes again. The
   * previous generation is dropped: it holds the state that is being undone. The copy is kept: a
   * put-back cut off at any step leaves it for the next start, and settleStateCopy (trial.ts)
   * removes it once this write has committed.
   */
  restoreRegistration(copy: StateCopy): Promise<void> {
    return this.#alone(async () => {
      if (copy.registration === null) throw new Error('the copy holds no registration');
      const registration = RegistrationRecordSchema.parse(copy.registration);
      const current = this.#get(RECORD.registration, RegistrationRecordSchema);
      const ceiling = Math.max(reservedOf(this.#records), copy.seqReserved);
      const clock = this.#get(RECORD.clock, ClockRecordSchema);
      const kept =
        current !== null && current.registrationId === registration.registrationId
          ? without(this.#records, RECORD.registration, RECORD.seqReserved)
          : clock === null
            ? {}
            : { [RECORD.clock]: clock };
      await this.#commit(
        { ...kept, [RECORD.registration]: registration, [RECORD.seqReserved]: ceiling },
        DROP_PREVIOUS,
      );
      // As at a start: the next number asked for writes a new ceiling above this one.
      this.#seqLast = Math.max(this.#seqLast, ceiling);
      this.#seqCovered = this.#seqLast;
    });
  }

  markRevoked(at: string): Promise<void> {
    return this.#alone(async () => {
      const revokedAt = UtcTimestampSchema.parse(at);
      const current = this.#get(RECORD.registration, RegistrationRecordSchema);
      const rest = without(
        this.#records,
        RECORD.registration,
        RECORD.active,
        RECORD.staging,
        RECORD.pairing,
      );
      const revoked: RegistrationRecord | null =
        current === null
          ? null
          : { ...current, deviceToken: null, revokedAt: current.revokedAt ?? revokedAt };
      // The previous generation still holds the credential and the content: it goes too. The
      // copy kept before an update's trial stays: the page marks a revoke on any 401, one its own
      // bug caused included, and the release restored after a failed trial puts the copy's
      // registration back (design 7.1). A token the server did revoke is refused again.
      await this.#commit(
        revoked === null ? rest : { [RECORD.registration]: revoked, ...rest },
        DROP_PREVIOUS,
      );
    });
  }

  getActive(): Promise<ActiveVersion | null> {
    return this.#alone(async () => this.#get(RECORD.active, ActiveVersionSchema));
  }

  getStaging(): Promise<StagingRecord | null> {
    return this.#alone(async () => this.#get(RECORD.staging, StagingRecordSchema));
  }

  putStaging(record: StagingRecord): Promise<void> {
    return this.#alone(async () => {
      const staging = StagingRecordSchema.parse(record);
      await this.#commit({ ...this.#records, [RECORD.staging]: staging });
    });
  }

  clearStaging(): Promise<void> {
    return this.#alone(() => this.#commit(without(this.#records, RECORD.staging)));
  }

  activate(registrationId: string, manifest: Manifest, at: string): Promise<boolean> {
    return this.#alone(async () => {
      const active = ActiveVersionSchema.parse({ manifest, activatedAt: at });
      const registration = this.#get(RECORD.registration, RegistrationRecordSchema);
      if (
        registration === null ||
        registration.registrationId !== registrationId ||
        registration.revokedAt !== null ||
        registration.display.id !== active.manifest.displayId
      ) {
        return false;
      }
      // One write: either the new version is active and the staging record is gone, or nothing
      // changed.
      await this.#commit({ ...without(this.#records, RECORD.staging), [RECORD.active]: active });
      return true;
    });
  }

  nextHeartbeatSeq(nowMs: number): Promise<number> {
    return this.#alone(async () => {
      // A number no clock gives is refused, not followed: the sequence never goes back, so it
      // would stay there. The route refuses the same values before they reach this.
      if (!Number.isFinite(nowMs) || nowMs < 0 || nowMs > HEARTBEAT_NOW_MAX_MS) {
        throw new RangeError('nowMs must be a time in milliseconds');
      }
      // Only a file that holds such a ceiling gets here (the clock is bounded above). Rejecting
      // keeps the promise that no number is handed out twice; a new registration starts again.
      if (this.#seqLast >= Number.MAX_SAFE_INTEGER) {
        throw new RangeError('the heartbeat sequence cannot go higher');
      }
      // From the clock, above every number before it: still increases if the clock steps back.
      const next = Math.max(this.#seqLast + 1, Math.floor(nowMs));
      if (next > this.#seqCovered) {
        // The ceiling is in the file, and in its previous generation, before the number leaves
        // this function: the first write puts it in the file, the second writes the same
        // records again, which makes the first the previous generation.
        const ceiling = Math.min(next + this.#reserve, Number.MAX_SAFE_INTEGER);
        const raised = { ...this.#records, [RECORD.seqReserved]: ceiling };
        await this.#commit(raised, KEEP_PREVIOUS, true);
        await this.#commit(raised, KEEP_PREVIOUS, true);
        this.#seqCovered = ceiling;
      }
      this.#seqLast = next;
      return next;
    });
  }

  getErrors(): Promise<PlayerError[]> {
    return this.#alone(async () => this.#get(RECORD.errors, StoredErrorsSchema) ?? []);
  }

  putErrors(errors: readonly PlayerError[]): Promise<void> {
    return this.#alone(async () => {
      const stored = StoredErrorsSchema.parse([...errors]);
      await this.#commit({ ...this.#records, [RECORD.errors]: stored });
    });
  }

  getPairing(): Promise<PairingRecord | null> {
    return this.#alone(async () => this.#get(RECORD.pairing, PairingRecordSchema));
  }

  putPairing(record: PairingRecord): Promise<void> {
    return this.#alone(async () => {
      const pairing = PairingRecordSchema.parse(record);
      await this.#commit({ ...this.#records, [RECORD.pairing]: pairing });
    });
  }

  clearPairing(): Promise<void> {
    return this.#alone(() => this.#commit(without(this.#records, RECORD.pairing)));
  }

  getClock(): Promise<ClockRecord | null> {
    return this.#alone(async () => this.#get(RECORD.clock, ClockRecordSchema));
  }

  /**
   * One write of the whole file, like any change: the player calls it rarely (at most every
   * CLOCK_SAVE_INTERVAL_MS of apps/player-web/src/core/clock.ts, and when a server time is first
   * accepted or moves), not at every heartbeat.
   */
  putClock(record: ClockRecord): Promise<void> {
    return this.#alone(async () => {
      const clock = ClockRecordSchema.parse(record);
      await this.#commit({ ...this.#records, [RECORD.clock]: clock });
    });
  }

  /**
   * Not a method of StateStore, and no write: keeps what was closed at the server's last answer
   * in place of the answer of `version`, and answers the new version. Null, and nothing is
   * changed, when another took that place, or the registration is not the device's now.
   */
  keepClosures(
    registrationId: string,
    { version, ageMs, maps }: KeepClosuresRequest,
  ): Promise<number | null> {
    // Before the queue: the time the answer waits there is part of its age.
    const askedAtMs = this.#elapsed() - ageMs;
    return this.#alone(async () => {
      const now = this.#get(RECORD.registration, RegistrationRecordSchema);
      if (now?.registrationId !== registrationId || now.revokedAt !== null) return null;
      if (version !== this.#closuresVersion) return null;
      this.#closures = { registrationId, maps, askedAtMs };
      this.#closuresVersion += 1;
      return this.#closuresVersion;
    });
  }

  /** What `keepClosures` kept for this registration, with its age now, and the version. */
  keptClosures(registrationId: string): Promise<KeptClosuresResponse> {
    return this.#alone(async () => {
      const version = this.#closuresVersion;
      if (this.#closures?.registrationId !== registrationId) return { version, closures: null };
      const { maps, askedAtMs } = this.#closures;
      return { version, closures: { ageMs: this.#elapsed() - askedAtMs, maps } };
    });
  }

  /**
   * Not a method of StateStore: the device player's local reset (STATE_RESET_ROUTE). Removes
   * every record, the heartbeat sequence and the previous generation of the file, which may hold
   * the credential, so the next start finds no registration. A person at the screen asked for it:
   * the copy kept before an update's trial goes too, so a failed trial does not undo the reset.
   */
  reset(): Promise<void> {
    return this.#alone(async () => {
      // shortcut: a reset during a trial is not undone, even if the trial fails: it removes the
      // copy the restored release would put the registration back from. Only a person's gesture
      // resets, and it releases the credential on the server first.
      await this.#commit({}, DROP_PREVIOUS_AND_COPY);
      this.#seqLast = 0;
      this.#seqCovered = 0;
    });
  }
}

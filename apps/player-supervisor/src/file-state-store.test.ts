// FileStateStore: the shared StateStore contract, then what is its own: the file and its modes,
// the one writer, the heartbeat ceiling, and a start from a file that cannot be read
// (docs/linux-player-build-plan.md, section 2.4; step 7). The write protocol under failures is
// state-file.fault.test.ts, and under a writer that is killed state-file.kill.test.ts.
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  open,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  contractClock,
  contractError,
  contractManifest,
  contractPairing,
  contractRegistration,
  contractStaging,
  describeStateStoreContract,
} from '@tinnox/player-state/testing';
import { HEARTBEAT_NOW_MAX_MS } from '@tinnox/player-state/state-routes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEARTBEAT_SEQ_RESERVE, type FileStateStore } from './file-state-store.ts';
import {
  decodeStateFile,
  encodeStateFile,
  STATE_FILE,
  STATE_PREVIOUS_FILE,
  STATE_TEMP_FILE,
  STATE_UNREADABLE_KEPT,
  STATE_UNREADABLE_PREFIX,
  type WriteStep,
} from './state-file.ts';
import {
  captureLog,
  makeStateDirectory,
  snapshot,
  type CapturedLog,
  type StateDirectory,
} from './state.test-support.ts';

const REGISTRATION = contractRegistration();
const REGISTRATION_ID = REGISTRATION.registrationId;
const TOKEN = REGISTRATION.deviceToken ?? '';
const AT = '2026-11-14T03:02:00.000Z';
const T0 = 1_800_000_000_000;

function contractOver(name: string, heartbeatSeqReserve?: number): void {
  describeStateStoreContract(name, async () => {
    const directory = await makeStateDirectory();
    const stores = new Map<object, FileStateStore>();
    return {
      open: async () => {
        const store = await directory.open(
          heartbeatSeqReserve === undefined ? {} : { heartbeatSeqReserve },
        );
        stores.set(store, store);
        return store;
      },
      close: async (store) => stores.get(store)?.close(),
      dispose: () => directory.remove(),
    };
  });
}

contractOver('FileStateStore');
contractOver('FileStateStore that writes the file for every heartbeat number', 0);

// Every change is a synced write: slow on a loaded machine, never stuck.
describe('FileStateStore', { timeout: 30_000 }, () => {
  let captured: CapturedLog;
  let directory: StateDirectory;
  let store: FileStateStore;

  beforeEach(async () => {
    captured = captureLog();
    directory = await makeStateDirectory(captured.log);
    store = await directory.open();
  });

  afterEach(async () => {
    await store.close();
    await directory.remove();
  });

  async function reopen(options: Parameters<StateDirectory['open']>[0] = {}): Promise<void> {
    await store.close();
    store = await directory.open(options);
  }

  /** Changes one byte of a file in the state directory. */
  async function damage(name: string): Promise<void> {
    const path = join(directory.dir, name);
    const bytes = await readFile(path);
    const at = bytes.length - 10;
    bytes[at] = (bytes[at] ?? 0) ^ 0x01;
    await writeFile(path, bytes);
  }

  describe('what was closed at the last answer', () => {
    const LIFT = 'lift-that-is-closed';
    const MAPS = [
      {
        assetId: '6f1d0c52-6a57-4f0e-9d3b-2f0a6c1b7e11',
        kept: true,
        paths: [] as string[],
        connectors: [LIFT],
      },
    ];
    const OTHER = contractRegistration({ registrationId: 'c1d2e3f4-0a1b-4c2d-8e3f-405162738495' });
    let nowMs = 0;

    beforeEach(async () => {
      nowMs = 5_000;
      await reopen({ elapsed: () => nowMs });
      await store.replaceRegistration(REGISTRATION);
    });

    /** Leaves the answer as a page does that has just seen what is there. */
    const keep = async (registrationId = REGISTRATION_ID, ageMs = 0, maps = MAPS) => {
      const { version } = await store.keptClosures(registrationId);
      return store.keepClosures(registrationId, { version, ageMs, maps });
    };
    const kept = async (registrationId = REGISTRATION_ID) =>
      (await store.keptClosures(registrationId)).closures;

    it('[B28.8] comes back with its true age, however often it is read', async () => {
      expect(await kept()).toBeNull();
      expect(await keep(REGISTRATION_ID, 700)).not.toBeNull();
      nowMs += 60_000;
      expect(await kept()).toEqual({ ageMs: 60_700, maps: MAPS });
      nowMs += 9 * 86_400_000;
      expect(await kept()).toEqual({ ageMs: 777_660_700, maps: MAPS });
    });

    it.each([-3_600_000, 3_600_000])(
      '[B28.8] is no older and no younger when the clock of the device is moved by %i ms',
      async (by) => {
        await reopen();
        await keep();
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + by });
        try {
          const { ageMs } = (await kept())!;
          expect(ageMs).toBeGreaterThanOrEqual(0);
          expect(ageMs).toBeLessThan(60_000);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it('is the last answer whole, also when that names fewer maps', async () => {
      await keep();
      await keep(REGISTRATION_ID, 0, []);
      expect(await kept()).toEqual({ ageMs: 0, maps: [] });
    });

    it('[B28.8] is never an older answer that was held up, however young it looks', async () => {
      const { version } = await store.keptClosures(REGISTRATION_ID);
      // Both were written by who saw the same; the older one arrives last.
      const newer = await store.keepClosures(REGISTRATION_ID, { version, ageMs: 900, maps: [] });
      expect(newer).not.toBeNull();
      expect(
        await store.keepClosures(REGISTRATION_ID, { version, ageMs: 0, maps: MAPS }),
      ).toBeNull();
      expect(await kept()).toEqual({ ageMs: 900, maps: [] });
      expect(
        await store.keepClosures(REGISTRATION_ID, { version: newer!, ageMs: 0, maps: MAPS }),
      ).not.toBeNull();
    });

    it('[B28.8] is never an answer that was held up over a restart of the supervisor', async () => {
      const { version } = await store.keptClosures(REGISTRATION_ID);
      await reopen({ elapsed: () => nowMs });
      await keep(REGISTRATION_ID, 900, []);
      expect(
        await store.keepClosures(REGISTRATION_ID, { version, ageMs: 0, maps: MAPS }),
      ).toBeNull();
      expect(await kept()).toEqual({ ageMs: 900, maps: [] });
    });

    it('[B28.8] belongs to the pairing the device has now', async () => {
      expect(await keep(OTHER.registrationId)).toBeNull();
      expect(await kept()).toBeNull();
      await keep();
      expect(await kept(OTHER.registrationId)).toBeNull();
      expect(await keep(OTHER.registrationId)).toBeNull();
      expect((await kept())?.maps).toEqual(MAPS);
    });

    it.each([
      ['a revocation', () => store.markRevoked(AT)],
      ['a reset', () => store.reset()],
      ['another pairing', () => store.replaceRegistration(OTHER)],
      ['the same pairing made again', () => store.replaceRegistration(REGISTRATION)],
      [
        'an update that puts a registration back',
        () =>
          store.restoreRegistration({
            registration: REGISTRATION,
            seqReserved: 0,
            active: false,
            unreadable: [],
          }),
      ],
    ])('[B28.8] is gone after %s, also when the answer is on its way', async (_name, change) => {
      await keep();
      const { version } = await store.keptClosures(REGISTRATION_ID);
      const write = (of: number) =>
        store.keepClosures(REGISTRATION_ID, { version: of, ageMs: 0, maps: MAPS });
      const before = write(version);
      const changed = change();
      // Sent before the change, and there after it.
      const onItsWay = write(version + 1);
      const read = kept();
      expect(await before).toBe(version + 1);
      await changed;
      expect(await onItsWay).toBeNull();
      expect(await read).toBeNull();
      const now = await store.getRegistration();
      const stillPaired = now?.registrationId === REGISTRATION_ID && now.revokedAt === null;
      expect((await keep()) !== null).toBe(stillPaired);
      await change();
      await store.replaceRegistration(REGISTRATION);
      expect(await kept()).toBeNull();
    });

    it('[B28.8] is not taken from before a change of the pairing, also when nothing was kept then', async () => {
      const { version } = await store.keptClosures(REGISTRATION_ID);
      await store.replaceRegistration(REGISTRATION);
      expect(
        await store.keepClosures(REGISTRATION_ID, { version, ageMs: 0, maps: MAPS }),
      ).toBeNull();
      expect(await kept()).toBeNull();
    });

    it('[B28.8] is gone after a revocation the file could not take', async () => {
      let full = false;
      await reopen({
        onWriteStep: () => {
          if (full) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
        },
      });
      await keep();
      full = true;
      await expect(store.markRevoked(AT)).rejects.toThrow('full');
      full = false;
      expect(await store.getRegistration()).toEqual(REGISTRATION);
      expect(await kept()).toBeNull();
    });

    it('is gone with a registration the store has lost, and stays after a write that only failed', async () => {
      let full = false;
      await reopen({
        onWriteStep: () => {
          if (full) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
        },
      });
      const failedWrite = async () => {
        full = true;
        await expect(store.putErrors([contractError(1)])).rejects.toThrow('full');
        full = false;
      };
      await keep();
      await failedWrite();
      expect((await kept())?.maps).toEqual(MAPS);
      await failedWrite();
      for (const name of await directory.names()) await rm(join(directory.dir, name));
      expect(await store.getRegistration()).toBeNull();
      expect(await kept()).toBeNull();
    });

    it('is as old as it is when it waited for a slow write', async () => {
      let goOn = (): void => undefined;
      const slow = new Promise<void>((resolve) => (goOn = resolve));
      await reopen({ elapsed: () => nowMs, onWriteStep: () => slow });
      const { version } = await store.keptClosures(REGISTRATION_ID);
      const write = store.putErrors([contractError(1)]);
      const waiting = store.keepClosures(REGISTRATION_ID, { version, ageMs: 500, maps: MAPS });
      nowMs += 3_000;
      goOn();
      await write;
      await waiting;
      expect((await kept())?.ageMs).toBe(3_500);
    });

    it('stays while anything else is written', async () => {
      await keep();
      await store.putStaging(contractStaging(contractManifest(2)));
      await store.activate(REGISTRATION_ID, contractManifest(2), AT);
      await store.putErrors([contractError(1)]);
      await store.putClock(contractClock());
      await store.nextHeartbeatSeq(T0);
      expect((await kept())?.maps).toEqual(MAPS);
    });

    it('[B28.8] is in no file and no log line, and a restart forgets it', async () => {
      await keep();
      await store.putErrors([contractError(1)]);
      await store.putClock(contractClock());
      for (const name of await directory.names()) {
        expect(await readFile(join(directory.dir, name), 'utf8')).not.toContain(LIFT);
      }
      expect(captured.lines.join('')).not.toContain(LIFT);
      await reopen();
      expect(await kept()).toBeNull();
    });
  });

  describe('the files', () => {
    it('keeps one file, readable by its user only, in a directory only its user can open', async () => {
      // Nothing is written until there is something to keep.
      expect(await directory.names()).toEqual([]);
      await store.replaceRegistration(REGISTRATION);
      expect(await directory.names()).toEqual([STATE_FILE]);
      expect(await directory.mode()).toBe(0o700);
      expect(await directory.mode(STATE_FILE)).toBe(0o600);

      await store.putPairing(contractPairing());
      expect(await directory.names()).toEqual([STATE_FILE, STATE_PREVIOUS_FILE]);
      expect(await directory.mode(STATE_PREVIOUS_FILE)).toBe(0o600);
    });

    it('writes a header with the length and the SHA-256 of the records, then the records', async () => {
      await store.replaceRegistration(REGISTRATION);
      const text = await readFile(join(directory.dir, STATE_FILE), 'utf8');
      const [header = '', body = '', rest] = text.split('\n');
      expect(rest).toBe('');
      expect(JSON.parse(header)).toMatchObject({
        format: 'tinnox-player-state',
        version: 1,
        bytes: Buffer.byteLength(body),
      });
      expect(JSON.parse(body)).toEqual({ registration: REGISTRATION });
    });

    it('syncs the new file before it is renamed, and the directory after', async () => {
      // No test can see what reaches the storage; this one holds the two sync calls in place.
      const probe = await open(join(directory.dataDir, 'probe'), 'w');
      const sync = vi.spyOn(Object.getPrototypeOf(probe) as FileHandle, 'sync');
      await probe.close();
      try {
        const seen: string[] = [];
        await reopen({
          onWriteStep: (step, when) => void seen.push(`${when} ${step}: ${sync.mock.calls.length}`),
        });
        await store.replaceRegistration(REGISTRATION);
        expect(seen).toEqual([
          'before write-temp: 0',
          'after write-temp: 0',
          'before sync-temp: 0',
          'after sync-temp: 1',
          'before close-temp: 1',
          'after close-temp: 1',
          'before remove-previous: 1',
          'after remove-previous: 1',
          'before rename: 1',
          'after rename: 1',
          'before sync-directory: 1',
          'after sync-directory: 2',
        ]);
      } finally {
        sync.mockRestore();
      }
    });

    it('syncs the data directory when it makes the state directory in it, and only then', async () => {
      // The name of the state directory is held by the data directory: no write of the state
      // file would put it on the storage.
      const other = await makeStateDirectory();
      const probe = await open(join(other.dataDir, 'probe'), 'w');
      const prototype = Object.getPrototypeOf(probe) as FileHandle;
      await probe.close();
      const synced: number[] = [];
      const real = prototype.sync;
      const sync = vi.spyOn(prototype, 'sync').mockImplementation(async function (
        this: FileHandle,
      ) {
        synced.push((await this.stat()).ino);
        return real.call(this);
      });
      try {
        const first = await other.open();
        expect(synced).toEqual([(await stat(other.dataDir)).ino]);
        await first.close();
        // A later start made nothing, so it syncs nothing: it also has to work on a data
        // partition that can no longer be written.
        const second = await other.open();
        expect(synced).toHaveLength(1);
        await second.close();
      } finally {
        sync.mockRestore();
        await other.remove();
      }
    });

    it('puts the modes right at start when they were loosened', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.close();
      await chmod(directory.dir, 0o755);
      await chmod(join(directory.dir, STATE_FILE), 0o644);
      store = await directory.open();
      expect(await directory.mode()).toBe(0o700);
      expect(await directory.mode(STATE_FILE)).toBe(0o600);
      expect(captured.events().filter((e) => e.event === 'state_mode_corrected')).toEqual([
        expect.objectContaining({ what: 'directory' }),
        expect.objectContaining({ what: 'file' }),
      ]);
    });

    it('removes the files of writes that did not finish, at start', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.close();
      await writeFile(join(directory.dir, STATE_TEMP_FILE), 'half a wri');
      await writeFile(join(directory.dir, `${STATE_PREVIOUS_FILE}.tmp`), '');
      await mkdir(join(directory.dir, 'other.tmp'));
      store = await directory.open();
      expect(await directory.names()).toEqual([STATE_FILE]);
      expect(captured.events()).toContainEqual(
        expect.objectContaining({ event: 'state_temp_removed', count: 3 }),
      );
      expect(await store.getRegistration()).toEqual(REGISTRATION);
    });

    it('refuses to start on a state directory that is a link or a file', async () => {
      const other = await makeStateDirectory();
      try {
        await mkdir(join(other.dataDir, 'elsewhere'));
        await symlink(join(other.dataDir, 'elsewhere'), other.dir);
        await expect(other.open()).rejects.toThrow('the state directory is not a directory');
      } finally {
        await other.remove();
      }
    });

    it('never logs a record: not the device token, not a path', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.putPairing(contractPairing());
      await store.close();
      await damage(STATE_FILE);
      store = await directory.open();
      await store.markRevoked(AT);
      const log = captured.lines.join('');
      expect(captured.names()).toContain('state_file_unreadable');
      expect(log).not.toContain(TOKEN);
      expect(log).not.toContain(contractPairing().pollingToken);
      expect(log).not.toContain(directory.dataDir);
    });
  });

  describe('the one writer', () => {
    it('runs every write alone, in the order the calls were made', async () => {
      const steps: string[] = [];
      await reopen({ onWriteStep: (step, when) => void steps.push(`${when} ${step}`) });
      await store.replaceRegistration(REGISTRATION);
      steps.length = 0;

      const pairing = (n: number) => contractPairing({ localExpiresAtMs: n });
      const calls = Array.from({ length: 20 }, (_, n) => store.putPairing(pairing(n)));
      // Asked for before any of the writes has finished, answered after all of them.
      const read = store.getPairing();
      await Promise.all(calls);
      expect(await read).toEqual(pairing(19));

      const one = [
        'before write-temp',
        'after write-temp',
        'before sync-temp',
        'after sync-temp',
        'before close-temp',
        'after close-temp',
        'before link-previous',
        'after link-previous',
        'before rename-previous',
        'after rename-previous',
        'before rename',
        'after rename',
        'before sync-directory',
        'after sync-directory',
      ];
      expect(steps).toEqual(Array.from({ length: 20 }, () => one).flat());
      // What is on disk after each write is one whole generation.
      expect(await directory.recordsOnDisk()).toMatchObject({ pairing: pairing(19) });
      expect(await directory.recordsOnDisk(STATE_PREVIOUS_FILE)).toMatchObject({
        pairing: pairing(18),
      });
    });

    it('writes nothing for a change that changes nothing', async () => {
      let writes = 0;
      await reopen({
        onWriteStep: (step, when) => {
          if (step === 'rename' && when === 'after') writes += 1;
        },
      });
      await store.replaceRegistration(REGISTRATION);
      await store.putPairing(contractPairing());
      expect(writes).toBe(2);

      await store.putPairing(contractPairing());
      await store.clearStaging();
      await store.putErrors([]);
      expect(await store.activate('another-registration', contractManifest(1), AT)).toBe(false);
      await store.getRegistration();
      expect(writes).toBe(3);
      // The one write was the empty error list, stored where there was none.
      expect(await directory.recordsOnDisk()).toMatchObject({ errors: [] });
    });

    it('rejects every call after close, and finishes the calls made before it', async () => {
      const last = store.replaceRegistration(REGISTRATION);
      const closed = store.close();
      await expect(store.getRegistration()).rejects.toThrow('the state store is closed');
      await last;
      await closed;
      expect((await directory.recordsOnDisk())?.['registration']).toEqual(REGISTRATION);
      store = await directory.open();
    });

    it('refuses a record that does not match its schema, and writes nothing', async () => {
      await store.replaceRegistration(REGISTRATION);
      const before = await readFile(join(directory.dir, STATE_FILE));
      const staging = contractStaging(contractManifest(1));
      await expect(store.putStaging({ ...staging, assetsDone: -1 })).rejects.toThrow();
      await expect(store.putPairing({ ...contractPairing(), code: 'short' })).rejects.toThrow();
      await expect(store.markRevoked('yesterday')).rejects.toThrow();
      await expect(store.nextHeartbeatSeq(Number.NaN)).rejects.toThrow(RangeError);
      await expect(
        store.putErrors(Array.from({ length: 51 }, (_, n) => contractError(n))),
      ).rejects.toThrow();
      await expect(
        store.activate(REGISTRATION_ID, { ...contractManifest(1), assets: [] }, AT),
      ).rejects.toThrow();
      expect(await readFile(join(directory.dir, STATE_FILE))).toEqual(before);
    });
  });

  describe('the previous generation', () => {
    it('is removed by a new registration, so nothing of the old one can come back', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.activate(REGISTRATION_ID, contractManifest(1), AT);
      expect(await directory.names()).toContain(STATE_PREVIOUS_FILE);

      const other = contractRegistration({
        registrationId: '9d2c4e6f-1a3b-4c5d-8e7f-0a1b2c3d4e5f',
        deviceToken: 'B'.repeat(43),
      });
      await store.replaceRegistration(other);
      expect(await directory.names()).toEqual([STATE_FILE]);
      const bytes = await readFile(join(directory.dir, STATE_FILE), 'utf8');
      expect(bytes).not.toContain(TOKEN);
    });

    it('is removed by a revocation, so the dropped credential is in no file', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.activate(REGISTRATION_ID, contractManifest(1), AT);
      await store.markRevoked(AT);
      expect(await directory.names()).toEqual([STATE_FILE]);
      expect(await readFile(join(directory.dir, STATE_FILE), 'utf8')).not.toContain(TOKEN);
    });

    it('is removed by a local reset, which leaves no record for the next start', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.activate(REGISTRATION_ID, contractManifest(1), AT);
      await store.putPairing(contractPairing());
      await store.putErrors([contractError(1)]);
      await store.reset();
      expect(await directory.names()).toEqual([STATE_FILE]);
      expect(await readFile(join(directory.dir, STATE_FILE), 'utf8')).not.toContain(TOKEN);
      await reopen();
      expect(await snapshot(store)).toEqual({
        registration: null,
        active: null,
        staging: null,
        pairing: null,
        errors: [],
      });
      expect(await directory.recordsOnDisk()).toEqual({});
    });
  });

  describe('the heartbeat sequence', () => {
    /** Counts the writes of the state file from here on. */
    async function countWrites(heartbeatSeqReserve?: number): Promise<() => number> {
      let writes = 0;
      await reopen({
        ...(heartbeatSeqReserve === undefined ? {} : { heartbeatSeqReserve }),
        onWriteStep: (step: WriteStep, when) => {
          if (step === 'rename' && when === 'after') writes += 1;
        },
      });
      return () => writes;
    }

    const ceilingOf = async (name?: string): Promise<unknown> =>
      (await directory.recordsOnDisk(name))?.['heartbeatSeqReserved'];

    it('writes a ceiling twice, then hands out an hour of numbers with no write', async () => {
      const writes = await countWrites();
      const first = await store.nextHeartbeatSeq(T0);
      expect(first).toBe(T0);
      expect(writes()).toBe(2);
      // Both generations hold the ceiling before the number was handed out.
      expect(await ceilingOf()).toBe(T0 + HEARTBEAT_SEQ_RESERVE);
      expect(await ceilingOf(STATE_PREVIOUS_FILE)).toBe(T0 + HEARTBEAT_SEQ_RESERVE);

      // A report every 15 seconds for an hour.
      let last = first;
      for (let now = T0 + 15_000; now <= T0 + HEARTBEAT_SEQ_RESERVE; now += 15_000) {
        const next = await store.nextHeartbeatSeq(now);
        expect(next).toBe(now);
        last = next;
      }
      expect(last).toBe(T0 + HEARTBEAT_SEQ_RESERVE);
      expect(writes()).toBe(2);

      expect(await store.nextHeartbeatSeq(T0 + HEARTBEAT_SEQ_RESERVE + 15_000)).toBe(
        T0 + HEARTBEAT_SEQ_RESERVE + 15_000,
      );
      expect(writes()).toBe(4);
    });

    it('continues above the ceiling after a restart, then counts by one until the clock passes', async () => {
      const a = await store.nextHeartbeatSeq(T0);
      const b = await store.nextHeartbeatSeq(T0 + 15_000);
      expect([a, b]).toEqual([T0, T0 + 15_000]);
      await reopen();
      // The file cannot say whether T0 + 15 s was the last number, only that none was above the
      // ceiling.
      const c = await store.nextHeartbeatSeq(T0 + 30_000);
      const d = await store.nextHeartbeatSeq(T0 + 45_000);
      expect([c, d]).toEqual([T0 + HEARTBEAT_SEQ_RESERVE + 1, T0 + HEARTBEAT_SEQ_RESERVE + 2]);
      const e = await store.nextHeartbeatSeq(T0 + HEARTBEAT_SEQ_RESERVE + 60_000);
      expect(e).toBe(T0 + HEARTBEAT_SEQ_RESERVE + 60_000);
    });

    it('never hands out a number above the ceiling either generation holds', async () => {
      await store.replaceRegistration(REGISTRATION);
      let now = T0;
      for (let round = 0; round < 40; round += 1) {
        // Uneven steps, some of them longer than the reserve, with other changes between.
        now += round % 7 === 0 ? HEARTBEAT_SEQ_RESERVE + 1 : 400_000;
        if (round % 5 === 0) await store.putPairing(contractPairing({ localExpiresAtMs: round }));
        if (round % 11 === 0) await reopen();
        const seq = await store.nextHeartbeatSeq(now);
        expect(seq).toBeLessThanOrEqual(Number(await ceilingOf()));
        expect(seq).toBeLessThanOrEqual(Number(await ceilingOf(STATE_PREVIOUS_FILE)));
      }
    });

    it('gives the numbers IdbStateStore gives when it writes the file every time', async () => {
      const writes = await countWrites(0);
      const a = await store.nextHeartbeatSeq(T0);
      const b = await store.nextHeartbeatSeq(T0);
      // Two writes for each number: this is what the reserve saves.
      expect(writes()).toBe(4);
      await reopen({ heartbeatSeqReserve: 0 });
      const c = await store.nextHeartbeatSeq(1_700_000_000_000);
      const d = await store.nextHeartbeatSeq(T0 + 50_000);
      expect([a, b, c, d]).toEqual([T0, T0 + 1, T0 + 2, T0 + 50_000]);
    });

    it('starts again with a new registration, and a revocation leaves it alone', async () => {
      await store.replaceRegistration(REGISTRATION);
      expect(await store.nextHeartbeatSeq(T0)).toBe(T0);
      await store.markRevoked(AT);
      expect(await store.nextHeartbeatSeq(5)).toBe(T0 + 1);
      await store.replaceRegistration(REGISTRATION);
      expect(await ceilingOf()).toBeUndefined();
      expect(await store.nextHeartbeatSeq(5)).toBe(5);
    });

    it('refuses a clock value no clock gives, and is not moved by it', async () => {
      const writes = await countWrites();
      for (const nowMs of [
        -1,
        HEARTBEAT_NOW_MAX_MS + 1,
        Number.MAX_SAFE_INTEGER,
        1e300,
        Number.POSITIVE_INFINITY,
      ]) {
        await expect(store.nextHeartbeatSeq(nowMs), String(nowMs)).rejects.toThrow(RangeError);
      }
      expect(writes()).toBe(0);
      // The sequence is where the clock is, not where one of those would have put it.
      expect(await store.nextHeartbeatSeq(T0)).toBe(T0);
      expect(await store.nextHeartbeatSeq(HEARTBEAT_NOW_MAX_MS)).toBe(HEARTBEAT_NOW_MAX_MS);
    });

    it('rejects instead of handing out a number twice when the sequence cannot go higher', async () => {
      // Only a file can bring the sequence here: the clock is bounded far below it.
      await store.close();
      await writeFile(
        join(directory.dir, STATE_FILE),
        encodeStateFile({
          registration: REGISTRATION,
          heartbeatSeqReserved: Number.MAX_SAFE_INTEGER - 1,
        }),
        { mode: 0o600 },
      );
      store = await directory.open();
      expect(await store.nextHeartbeatSeq(T0)).toBe(Number.MAX_SAFE_INTEGER);
      await expect(store.nextHeartbeatSeq(T0)).rejects.toThrow(RangeError);
      // Not after a restart either: the ceiling in the file says the last number may be out.
      await reopen();
      await expect(store.nextHeartbeatSeq(T0)).rejects.toThrow(RangeError);
      // The store still works, and a new registration starts the sequence again.
      expect(await store.getRegistration()).toEqual(REGISTRATION);
      await store.replaceRegistration(REGISTRATION);
      expect(await store.nextHeartbeatSeq(T0)).toBe(T0);
    });
  });

  describe('a state file that cannot be read', () => {
    /** A registered store with an active version, then one more change, then closed. */
    async function twoGenerations(): Promise<Record<string, unknown>> {
      await store.replaceRegistration(REGISTRATION);
      await store.activate(REGISTRATION_ID, contractManifest(1), AT);
      const older = await snapshot(store);
      await store.putStaging(contractStaging(contractManifest(2)));
      await store.close();
      return older;
    }

    const asideNames = async (): Promise<string[]> =>
      (await directory.names()).filter((name) => name.startsWith(STATE_UNREADABLE_PREFIX));

    it('starts with no state and says so on a first start', async () => {
      expect(captured.names()).toEqual(['state_file_absent']);
      expect(await snapshot(store)).toEqual({
        registration: null,
        active: null,
        staging: null,
        pairing: null,
        errors: [],
      });
    });

    it('falls back to the previous generation, keeps the bad file aside and logs both', async () => {
      const older = await twoGenerations();
      await damage(STATE_FILE);
      captured.lines.length = 0;
      store = await directory.open();

      expect(captured.events()).toEqual([
        expect.objectContaining({ event: 'state_file_unreadable', reason: 'checksum_mismatch' }),
        expect.objectContaining({ event: 'state_previous_used', reason: 'checksum_mismatch' }),
      ]);
      // Still registered, with the state before the last change.
      expect(await snapshot(store)).toEqual(older);
      expect((await store.getRegistration())?.deviceToken).toBe(TOKEN);

      const aside = await asideNames();
      expect(aside).toHaveLength(1);
      expect(aside[0]).toMatch(/^state\.json\.unreadable-\d{8}T\d{9}Z-file$/);
      expect(await directory.mode(aside[0])).toBe(0o600);
      // The recovered state is the state file again, so the next start is an ordinary one.
      expect(await directory.recordsOnDisk()).toEqual(
        await directory.recordsOnDisk(STATE_PREVIOUS_FILE),
      );
      captured.lines.length = 0;
      await reopen();
      expect(captured.names()).toEqual([]);
      expect(await snapshot(store)).toEqual(older);
    });

    it.each([
      ['cut short', 'length_mismatch', (bytes: Buffer) => bytes.subarray(0, bytes.length - 40)],
      ['empty', 'no_header', () => Buffer.alloc(0)],
      ['not a state file', 'bad_header', () => Buffer.from('{"registration":null}\n{}\n')],
      [
        'of a format version this build does not know',
        'unknown_version',
        (bytes: Buffer) =>
          Buffer.from(bytes.toString('utf8').replace('"version":1', '"version":2')),
      ],
      [
        'longer than what was written',
        'length_mismatch',
        (bytes: Buffer) => Buffer.concat([bytes, Buffer.from('x')]),
      ],
      [
        'records that are not an object',
        'not_an_object',
        () => {
          const good = encodeStateFile({});
          const body = Buffer.from('[1,2]');
          return Buffer.from(
            good
              .toString('utf8')
              .replace('{}\n', '[1,2]\n')
              .replace(/"bytes":\d+/, `"bytes":${body.length}`)
              .replace(/"sha256":"[0-9a-f]+"/, `"sha256":"${sha256(body)}"`),
          );
        },
      ],
    ])('falls back when the file is %s (%s)', async (_what, reason, change) => {
      const older = await twoGenerations();
      const path = join(directory.dir, STATE_FILE);
      await writeFile(path, change(await readFile(path)));
      store = await directory.open();
      expect(captured.events()).toContainEqual(
        expect.objectContaining({ event: 'state_file_unreadable', reason }),
      );
      expect(await snapshot(store)).toEqual(older);
    });

    it('falls back when the state file is missing and the previous generation is there', async () => {
      const older = await twoGenerations();
      await rm(join(directory.dir, STATE_FILE));
      store = await directory.open();
      expect(captured.events()).toContainEqual(
        expect.objectContaining({ event: 'state_previous_used', reason: 'missing' }),
      );
      expect(await snapshot(store)).toEqual(older);
    });

    it('starts empty only when neither file can be read, keeps both aside and says so', async () => {
      await twoGenerations();
      await damage(STATE_FILE);
      await damage(STATE_PREVIOUS_FILE);
      captured.lines.length = 0;
      store = await directory.open();

      expect(captured.names()).toEqual([
        'state_file_unreadable',
        'state_previous_unreadable',
        'state_started_empty',
      ]);
      expect(await store.getRegistration()).toBeNull();
      expect(await store.getActive()).toBeNull();
      const aside = await asideNames();
      expect(aside.map((name) => name.replace(/^.*-/, ''))).toEqual(['file', 'previous']);
      // The files kept aside are never read again: a new start is a first start.
      captured.lines.length = 0;
      await reopen();
      expect(captured.names()).toEqual(['state_file_absent']);
      expect(await asideNames()).toEqual(aside);
    });

    it('does not bring back a registration that was replaced or revoked', async () => {
      await store.replaceRegistration(REGISTRATION);
      await store.activate(REGISTRATION_ID, contractManifest(1), AT);
      await store.markRevoked(AT);
      await store.close();
      await damage(STATE_FILE);
      store = await directory.open();
      // No previous generation to fall back to: the credential and the content stay dropped.
      expect(captured.names()).toContain('state_started_empty');
      expect(await store.getRegistration()).toBeNull();
      expect(await store.getActive()).toBeNull();
    });

    it('keeps the heartbeat sequence increasing through a fallback', async () => {
      await store.replaceRegistration(REGISTRATION);
      const seen = [await store.nextHeartbeatSeq(T0)];
      await store.putPairing(contractPairing());
      // Past the first ceiling, from the clock: the case a fallback could get wrong.
      seen.push(await store.nextHeartbeatSeq(T0 + HEARTBEAT_SEQ_RESERVE + 10));
      seen.push(await store.nextHeartbeatSeq(T0 + 2 * HEARTBEAT_SEQ_RESERVE + 5));
      await store.close();
      await damage(STATE_FILE);
      store = await directory.open();
      expect(captured.names()).toContain('state_previous_used');
      // A clock that went back to nothing, so only the file can keep the order.
      seen.push(await store.nextHeartbeatSeq(0));
      seen.push(await store.nextHeartbeatSeq(0));
      expect(seen).toEqual([...seen].sort((x, y) => x - y));
      expect(new Set(seen).size).toBe(seen.length);
    });

    it('starts from the previous generation even when it cannot write it back', async () => {
      const older = await twoGenerations();
      await damage(STATE_FILE);
      captured.lines.length = 0;
      // A data partition that is full: every write fails until there is room again.
      let full = true;
      const onWriteStep = (): void => {
        if (full) throw Object.assign(new Error('injected: no space'), { code: 'ENOSPC' });
      };
      store = await directory.open({ onWriteStep });
      expect(captured.events()).toEqual([
        expect.objectContaining({ event: 'state_file_unreadable' }),
        expect.objectContaining({ event: 'state_previous_used' }),
        expect.objectContaining({ event: 'state_write_failed', code: 'ENOSPC' }),
      ]);
      // Still registered and still playing: the reads answer from the recovered state.
      expect(await snapshot(store)).toEqual(older);
      await expect(store.putPairing(contractPairing())).rejects.toThrow('injected: no space');
      expect(await snapshot(store)).toEqual(older);

      // A start meanwhile falls back the same way: nothing was lost by going on.
      await store.close();
      store = await directory.open({ onWriteStep });
      expect(await snapshot(store)).toEqual(older);

      // With room again the next change is written, and the start after it is an ordinary one.
      full = false;
      await store.putPairing(contractPairing());
      expect(await directory.recordsOnDisk()).toMatchObject({ pairing: contractPairing() });
      captured.lines.length = 0;
      await reopen();
      expect(captured.names()).toEqual([]);
      expect(await snapshot(store)).toEqual({ ...older, pairing: contractPairing() });
    });

    it('keeps only the newest files aside', async () => {
      let tick = 0;
      const now = () => new Date(Date.UTC(2026, 11, 1, 0, 0, (tick += 1)));
      for (let round = 0; round < STATE_UNREADABLE_KEPT + 3; round += 1) {
        await store.close();
        await writeFile(join(directory.dir, STATE_FILE), `garbage ${round}`);
        store = await directory.open({ now });
        await store.replaceRegistration(REGISTRATION);
      }
      const aside = await asideNames();
      expect(aside).toHaveLength(STATE_UNREADABLE_KEPT);
      const last = await readFile(join(directory.dir, aside.at(-1) ?? ''), 'utf8');
      expect(last).toBe(`garbage ${STATE_UNREADABLE_KEPT + 2}`);
    });
  });

  describe('a record this build cannot use', () => {
    /** Writes a state file by hand, as another build might have left it. */
    async function plant(records: Record<string, unknown>): Promise<void> {
      await store.close();
      await writeFile(join(directory.dir, STATE_FILE), encodeStateFile(records), { mode: 0o600 });
      captured.lines.length = 0;
      store = await directory.open();
    }

    const NEWER_ACTIVE = { manifest: { schemaVersion: 99 }, activatedAt: AT };

    /** The names of the files kept aside of one kind, oldest first. */
    const asideOf = async (what: 'file' | 'copy'): Promise<string[]> =>
      (await directory.names()).filter(
        (name) => name.startsWith(STATE_UNREADABLE_PREFIX) && name.endsWith(`-${what}`),
      );

    it('reads as absent, is logged by name and kept aside, and leaves the rest readable', async () => {
      await plant({
        registration: REGISTRATION,
        activeVersion: NEWER_ACTIVE,
        heartbeatSeqReserved: 'NaN',
        errors: [contractError(1)],
      });
      expect(captured.events()).toEqual([
        expect.objectContaining({ event: 'state_record_unreadable', record: 'activeVersion' }),
      ]);
      // The store says the names itself, for the trial's rule 1: nobody reads them off the log.
      expect(store.unreadableAtOpen()).toEqual(['activeVersion']);
      // The device is still registered: one unusable record does not cost the pairing.
      expect(await store.getRegistration()).toEqual(REGISTRATION);
      expect(await store.getActive()).toBeNull();
      expect(await store.getErrors()).toEqual([contractError(1)]);
      expect(await store.nextHeartbeatSeq(5)).toBe(5);
      const aside = (await directory.names()).filter((n) => n.startsWith(STATE_UNREADABLE_PREFIX));
      expect(aside).toHaveLength(1);
      expect(aside[0]).toMatch(/-copy$/);
      expect(await directory.mode(aside[0])).toBe(0o600);
    });

    it('keeps one copy while the record stays the same, however often the supervisor starts', async () => {
      let tick = 0;
      const now = () => new Date(Date.UTC(2026, 11, 1, 0, 0, (tick += 1)));
      await plant({ registration: REGISTRATION, activeVersion: NEWER_ACTIVE });
      for (let start = 0; start < STATE_UNREADABLE_KEPT + 2; start += 1) {
        // The file changes between starts (each first number writes a new ceiling); the record
        // this build cannot use does not.
        await store.nextHeartbeatSeq(T0);
        captured.lines.length = 0;
        await reopen({ now });
        expect(captured.names()).toEqual(['state_record_unreadable']);
      }
      expect(await asideOf('copy')).toHaveLength(1);

      // Another content of the record is another copy.
      await plant({
        registration: REGISTRATION,
        activeVersion: { ...NEWER_ACTIVE, activatedAt: '2026-11-15T00:00:00.000Z' },
      });
      expect(await asideOf('copy')).toHaveLength(2);
    });

    it('never lets the copies push out a file that could not be read', async () => {
      let tick = 0;
      const now = () => new Date(Date.UTC(2026, 11, 1, 0, 0, (tick += 1)));
      // The evidence of a damaged file: a state file that failed its checks, kept aside.
      await store.close();
      await writeFile(join(directory.dir, STATE_FILE), 'garbage');
      store = await directory.open({ now });
      expect(await asideOf('file')).toHaveLength(1);

      // Then more distinct copies than are kept.
      for (let round = 0; round < STATE_UNREADABLE_KEPT + 2; round += 1) {
        await store.close();
        await writeFile(
          join(directory.dir, STATE_FILE),
          encodeStateFile({ activeVersion: { ...NEWER_ACTIVE, round } }),
          { mode: 0o600 },
        );
        store = await directory.open({ now });
      }
      const copies = await asideOf('copy');
      expect(copies).toHaveLength(STATE_UNREADABLE_KEPT);
      // The newest copies are the ones kept.
      const last = decodeStateFile(await readFile(join(directory.dir, copies.at(-1) ?? '')));
      expect(last).toMatchObject({
        records: { activeVersion: { round: STATE_UNREADABLE_KEPT + 1 } },
      });
      const evidence = await asideOf('file');
      expect(evidence).toHaveLength(1);
      expect(await readFile(join(directory.dir, evidence[0] ?? ''), 'utf8')).toBe('garbage');
    });

    it('stays in the file until a change replaces it, so a newer build can read it again', async () => {
      await plant({ registration: REGISTRATION, activeVersion: NEWER_ACTIVE, later: { a: 1 } });
      await store.putPairing(contractPairing());
      expect(await directory.recordsOnDisk()).toMatchObject({
        activeVersion: NEWER_ACTIVE,
        later: { a: 1 },
      });
      expect(await store.activate(REGISTRATION_ID, contractManifest(1), AT)).toBe(true);
      expect(await store.getActive()).toEqual({ manifest: contractManifest(1), activatedAt: AT });
      // A record this build has no name for is kept until a new registration clears everything.
      expect(await directory.recordsOnDisk()).toMatchObject({ later: { a: 1 } });
      await store.replaceRegistration(REGISTRATION);
      expect(await directory.recordsOnDisk()).toEqual({ registration: REGISTRATION });
    });

    it('reads a file written before the clock record existed, with no clock and nothing else lost', async () => {
      // What a device in the field holds when it first runs step 16: no migration runs.
      await plant({ registration: REGISTRATION, errors: [contractError(1)] });
      expect(captured.names()).toEqual([]);
      expect(await store.getClock()).toBeNull();
      expect(await store.getRegistration()).toEqual(REGISTRATION);
      await store.putClock(contractClock());
      await reopen();
      expect(await store.getClock()).toEqual(contractClock());
      expect(await store.getErrors()).toEqual([contractError(1)]);
    });

    it('treats a clock record that is out of range or corrupt as none, and keeps the rest', async () => {
      for (const clock of [
        { floorMs: Date.UTC(2001, 0, 1), offsetMs: 0 },
        { floorMs: 'soon', offsetMs: 0 },
        { floorMs: Date.UTC(2026, 10, 14), offsetMs: 1e300 },
      ]) {
        await plant({ registration: REGISTRATION, clock });
        expect(captured.events()).toEqual([
          expect.objectContaining({ event: 'state_record_unreadable', record: 'clock' }),
        ]);
        expect(await store.getClock()).toBeNull();
        expect(await store.getRegistration()).toEqual(REGISTRATION);
      }
      // The next write of the player replaces it.
      await store.putClock(contractClock());
      captured.lines.length = 0;
      await reopen();
      expect(captured.names()).toEqual([]);
      expect(await store.getClock()).toEqual(contractClock());
    });

    it('treats an unusable registration as none, as IdbStateStore does', async () => {
      await plant({ registration: { registrationId: 'not-a-uuid' }, pairing: contractPairing() });
      expect(captured.names()).toEqual(['state_record_unreadable']);
      expect(await store.getRegistration()).toBeNull();
      expect(await store.activate(REGISTRATION_ID, contractManifest(1), AT)).toBe(false);
      await store.markRevoked(AT);
      expect(await directory.recordsOnDisk()).toEqual({});
    });
  });

  it('reads what an earlier supervisor wrote, byte for byte', () => {
    // The format is a promise to devices in the field: a change to it needs a new version
    // number and a reader for this one.
    const bytes = encodeStateFile({ registration: { a: 'ü' }, heartbeatSeqReserved: 7 });
    // The digest is what `shasum -a 256` gives for the second line without its line end.
    const golden =
      '{"format":"tinnox-player-state","version":1,"bytes":52,' +
      '"sha256":"09b2da5941b94744f9d59014fd5da59f2d0ee4716845e71136284cf37a11c47e"}\n' +
      '{"registration":{"a":"ü"},"heartbeatSeqReserved":7}\n';
    expect(bytes.toString('utf8')).toBe(golden);
    expect(decodeStateFile(Buffer.from(golden, 'utf8'))).toEqual({
      kind: 'records',
      records: { registration: { a: 'ü' }, heartbeatSeqReserved: 7 },
    });
  });
});

function sha256(bytes: Buffer): string {
  // A second implementation of the digest would prove nothing more; Node's is the reference.
  return createHash('sha256').update(bytes).digest('hex');
}

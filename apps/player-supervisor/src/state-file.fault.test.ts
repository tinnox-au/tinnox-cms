// What the state file holds when a write does not finish (docs/linux-player-build-plan.md,
// section 2.4; step 7): every step of the write protocol, one at a time. The write stops there,
// as a process that died would leave it, or fails there, as an I/O error would; a new store on
// the same directory then reads exactly the old state or exactly the new one. A real process
// killed at random moments is state-file.kill.test.ts.
//
// What these do NOT show: that the state survives a power cut. A process that stops loses only
// what it had not yet handed to the operating system; everything it wrote is still in the
// system's cache and reaches the file. A power cut also loses the cache, and then the result
// depends on the sync calls doing what they promise on the real storage. Only the hardware test
// T4 of the plan (20 power cuts on the device) can show that.
import { cp, readFile, rm, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import type { StateStore } from '@tinnox/player-state';
import {
  contractError,
  contractManifest,
  contractPairing,
  contractRegistration,
  contractStaging,
} from '@tinnox/player-state/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { FileStateStore, HEARTBEAT_SEQ_RESERVE } from './file-state-store.ts';
import {
  decodeStateFile,
  STATE_FILE,
  STATE_TEMP_FILE,
  STATE_TEMP_SUFFIX,
  WRITE_STEPS,
  type WriteStep,
  type WriteStepHook,
} from './state-file.ts';
import {
  captureLog,
  makeStateDirectory,
  snapshot,
  STATE_TROUBLE_EVENTS,
  type StateDirectory,
} from './state.test-support.ts';

const REGISTRATION = contractRegistration();
const REGISTRATION_ID = REGISTRATION.registrationId;
const OTHER_REGISTRATION = contractRegistration({
  registrationId: '9d2c4e6f-1a3b-4c5d-8e7f-0a1b2c3d4e5f',
  orgId: '0a3e1f52-6c7d-4b18-9e2a-7f4d5c6b8a91',
  deviceToken: 'B'.repeat(43),
});
const AT = '2026-11-14T03:02:00.000Z';
const T0 = 1_800_000_000_000;

type Point = readonly [step: WriteStep, when: 'before' | 'after'];
const label = ([step, when]: Point, index: number): string => `point ${index}: ${when} ${step}`;

interface Scenario {
  readonly name: string;
  /** Brings a new store to the state the change starts from. */
  arrange(store: FileStateStore): Promise<void>;
  /** The one change under test. */
  change(store: FileStateStore): Promise<unknown>;
}

async function registeredAndPlaying(store: StateStore): Promise<void> {
  await store.replaceRegistration(REGISTRATION);
  await store.activate(REGISTRATION_ID, contractManifest(1), AT);
  await store.putStaging(contractStaging(contractManifest(2), { phase: 'ready' }));
  await store.putPairing(contractPairing());
  await store.putErrors([contractError(1)]);
}

// One scenario for each path through the write: with and without a state file to keep as the
// previous generation, and with and without dropping that generation. The activation is the
// change that must move two records at once.
const SCENARIOS: readonly Scenario[] = [
  {
    name: 'the first write of a new device',
    arrange: async () => undefined,
    change: (store) => store.putPairing(contractPairing()),
  },
  {
    name: 'a first registration',
    arrange: (store) => store.putPairing(contractPairing()),
    change: (store) => store.replaceRegistration(REGISTRATION),
  },
  {
    name: 'an activation',
    arrange: registeredAndPlaying,
    change: (store) => store.activate(REGISTRATION_ID, contractManifest(2), AT),
  },
  {
    name: 'a new registration over an old one',
    arrange: registeredAndPlaying,
    change: (store) => store.replaceRegistration(OTHER_REGISTRATION),
  },
  {
    name: 'a revocation',
    arrange: registeredAndPlaying,
    change: (store) => store.markRevoked(AT),
  },
];

/** A hook that does something at the n-th point a write passes, and nothing at the others. */
function atPoint(index: number, act: (point: Point) => void | Promise<void>): WriteStepHook {
  let seen = 0;
  return (step, when) => {
    seen += 1;
    return seen - 1 === index ? act([step, when]) : undefined;
  };
}

interface Stop {
  /** The hook to give the store. */
  readonly hook: WriteStepHook;
  /** Resolves when the write has reached the point and is held there. */
  readonly reached: Promise<void>;
  /** Lets go of the write, which then fails: nothing after the point ever runs. */
  release(): void;
}

/**
 * Holds a write at the n-th point it passes, as a process that died there would leave it: every
 * file system call before the point has finished, and none after it is made. `first` runs at the
 * point before the write is held.
 */
function stopAt(index: number, first: () => Promise<void> = async () => undefined): Stop {
  let release: () => void = () => undefined;
  const held = new Promise<never>((_resolve, reject) => {
    release = () => reject(new Error('released'));
  });
  // Released in a finally block too, where nothing may be waiting for it any more.
  held.catch(() => undefined);
  let reach: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const hook = atPoint(index, async () => {
    await first();
    reach();
    await held;
  });
  return { hook, reached, release };
}

interface Reference {
  readonly points: readonly Point[];
  readonly before: Record<string, unknown>;
  readonly after: Record<string, unknown>;
  /** The first point at which the new state is what a start reads: the rename has happened. */
  readonly committed: number;
}

/** Runs the scenario with nothing going wrong, to learn its points and its two states. */
async function reference(scenario: Scenario): Promise<Reference> {
  const directory = await makeStateDirectory();
  try {
    const arranged = await directory.open();
    await scenario.arrange(arranged);
    const before = await snapshot(arranged);
    await arranged.close();

    const points: Point[] = [];
    const store = await directory.open({
      onWriteStep: (step, when) => void points.push([step, when]),
    });
    await scenario.change(store);
    const after = await snapshot(store);
    await store.close();
    const committed = points.findIndex(([step, when]) => step === 'rename' && when === 'after');
    return { points, before, after, committed };
  } finally {
    await directory.remove();
  }
}

/** One directory per scenario in its starting state, made once and copied for each point. */
const templates = new Map<Scenario, Promise<StateDirectory>>();

/** A new directory in the scenario's starting state, with no store open on it. */
async function arranged(scenario: Scenario): Promise<StateDirectory> {
  let template = templates.get(scenario);
  if (template === undefined) {
    template = (async () => {
      const made = await makeStateDirectory();
      const store = await made.open();
      await scenario.arrange(store);
      await store.close();
      return made;
    })();
    templates.set(scenario, template);
  }
  const source = await template;
  const directory = await makeStateDirectory();
  // A copy has files of its own: the state file and its previous generation share nothing.
  await cp(source.dir, directory.dir, { recursive: true });
  return directory;
}

afterAll(async () => {
  for (const template of templates.values()) await (await template).remove();
});

/** Opens a new store, as the next start of the supervisor would, and checks the start was clean. */
async function startAfter(directory: StateDirectory, where: string): Promise<FileStateStore> {
  const captured = captureLog();
  const store = await FileStateStore.open(directory.dir, { log: captured.log });
  expect(
    captured.names().filter((name) => STATE_TROUBLE_EVENTS.includes(name)),
    where,
  ).toEqual([]);
  const names = await directory.names();
  expect(
    names.filter((name) => name.endsWith(STATE_TEMP_SUFFIX)),
    where,
  ).toEqual([]);
  for (const name of names) {
    // Every generation on disk is a whole one.
    const decoded = decodeStateFile(await readFile(join(directory.dir, name)));
    expect(decoded.kind, `${where}: ${name}`).toBe('records');
  }
  return store;
}

// Each test makes a few hundred synced writes: slow on a loaded machine, never stuck.
describe('a write that stops at any step', { timeout: 60_000 }, () => {
  it('has a test for every step of the protocol', async () => {
    const seen = new Set<WriteStep>();
    for (const scenario of SCENARIOS) {
      for (const [step] of (await reference(scenario)).points) seen.add(step);
    }
    expect([...seen].sort()).toEqual([...WRITE_STEPS].sort());
  });

  describe.each(SCENARIOS)('$name', (scenario) => {
    it('leaves the old state before the rename and the new state after it, when the process stops', async () => {
      const { points, before, after, committed } = await reference(scenario);
      expect(points.length).toBeGreaterThanOrEqual(10);
      expect(after).not.toEqual(before);

      for (const [index, point] of points.entries()) {
        const where = label(point, index);
        const directory = await arranged(scenario);
        const stopped = stopAt(index);
        try {
          const store = await directory.open({ onWriteStep: stopped.hook });
          // The write never finishes: nothing after this point runs, as in a process that died.
          const change = scenario.change(store).catch(() => 'released');
          await stopped.reached;

          const next = await startAfter(directory, where);
          expect(await snapshot(next), where).toEqual(index < committed ? before : after);
          await next.close();
          stopped.release();
          await change;
        } finally {
          stopped.release();
          await directory.remove();
        }
      }
    });

    it('leaves the old state or the new one, and a store that still works, when a step fails', async () => {
      const { points, before, after, committed } = await reference(scenario);

      for (const [index, point] of points.entries()) {
        const where = label(point, index);
        const directory = await arranged(scenario);
        try {
          const captured = captureLog();
          const store = await FileStateStore.open(directory.dir, {
            log: captured.log,
            onWriteStep: atPoint(index, () => {
              throw Object.assign(new Error('injected I/O error'), { code: 'EIO' });
            }),
          });
          await expect(scenario.change(store), where).rejects.toThrow('injected I/O error');
          expect(captured.events(), where).toContainEqual(
            expect.objectContaining({ event: 'state_write_failed', code: 'EIO' }),
          );

          // What a start reads now, and what the store that saw the failure reads: the same.
          const expected = index < committed ? before : after;
          const next = await startAfter(directory, where);
          expect(await snapshot(next), where).toEqual(expected);
          await next.close();
          expect(await snapshot(store), where).toEqual(expected);

          // It goes on working: the change can be made again, and is kept.
          await scenario.change(store);
          expect(await snapshot(store), where).toEqual(after);
          await store.close();
          const last = await startAfter(directory, where);
          expect(await snapshot(last), where).toEqual(after);
          await last.close();
        } finally {
          await directory.remove();
        }
      }
    });

    it('leaves the old state when the temporary file is only half written', async () => {
      const { points, before } = await reference(scenario);
      const written = points.findIndex(([step, when]) => step === 'write-temp' && when === 'after');
      const directory = await arranged(scenario);
      const temp = join(directory.dir, STATE_TEMP_FILE);
      // What a write that was cut off leaves: a first part of the bytes, never synced.
      const stopped = stopAt(written, async () => {
        const whole = await readFile(temp);
        await truncate(temp, Math.floor(whole.length / 2));
      });
      try {
        const store = await directory.open({ onWriteStep: stopped.hook });
        const change = scenario.change(store).catch(() => 'released');
        await stopped.reached;
        expect(decodeStateFile(await readFile(temp)).kind).toBe('unreadable');

        const next = await startAfter(directory, 'half a temporary file');
        expect(await snapshot(next)).toEqual(before);
        await next.close();
        stopped.release();
        await change;
      } finally {
        stopped.release();
        await directory.remove();
      }
    });
  });

  it('never repeats a heartbeat number, whichever write of a new ceiling stops and whichever generation the next start reads', async () => {
    // The numbers the clock gives while it is under the first ceiling.
    const handedOut = [T0, T0 + HEARTBEAT_SEQ_RESERVE / 2];
    const scenario: Scenario = {
      name: 'a heartbeat number past the ceiling',
      arrange: async (store) => {
        await store.replaceRegistration(REGISTRATION);
        for (const now of handedOut) expect(await store.nextHeartbeatSeq(now)).toBe(now);
      },
      // This number needs a new ceiling, written twice.
      change: (store) => store.nextHeartbeatSeq(T0 + HEARTBEAT_SEQ_RESERVE + 10),
    };
    const { points } = await reference(scenario);
    expect(points.filter(([step, when]) => step === 'rename' && when === 'after')).toHaveLength(2);

    for (const [index, point] of points.entries()) {
      for (const lost of [false, true]) {
        const where = `${label(point, index)}${lost ? ', state file lost afterwards' : ''}`;
        const directory = await arranged(scenario);
        const stopped = stopAt(index);
        try {
          const store = await directory.open({ onWriteStep: stopped.hook });
          const pending = scenario.change(store).catch(() => 'released');
          await stopped.reached;

          if (lost) {
            // The state file is gone: the next start reads the previous generation instead.
            await rm(join(directory.dir, STATE_FILE));
          }
          const next = await directory.open();
          // A clock of zero: only what the files hold keeps the order.
          const seq = await next.nextHeartbeatSeq(0);
          expect(seq, where).toBeGreaterThan(Math.max(...handedOut));
          expect((await next.getRegistration())?.registrationId, where).toBe(REGISTRATION_ID);
          await next.close();
          stopped.release();
          await pending;
        } finally {
          stopped.release();
          await directory.remove();
        }
      }
    }
  });
});

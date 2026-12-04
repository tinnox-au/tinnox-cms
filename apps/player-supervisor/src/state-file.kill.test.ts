// The state file under a writer that is killed (docs/linux-player-build-plan.md, section 2.4;
// step 7): a child process writes as fast as it can and is killed with SIGKILL at a random
// moment, many times over. After each kill the state file must parse, and the state must be the
// last change the child was told was stored or the one it was making. The write protocol step by
// step is state-file.fault.test.ts.
//
// What this does NOT show: that the state survives a power cut. A killed process loses only what
// it had not yet handed to the operating system; everything it wrote is still in the system's
// cache and reaches the file. A power cut also loses the cache, and then the result depends on
// the sync calls doing what they promise on the real storage. Only the hardware test T4 of the
// plan (20 power cuts on the device) can show that.
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FileStateStore } from './file-state-store.ts';
import {
  decodeStateFile,
  STATE_FILE,
  STATE_PREVIOUS_FILE,
  STATE_TEMP_SUFFIX,
} from './state-file.ts';
import {
  isRegistrationGeneration,
  KILL_TEST_SEQ_RESERVE,
  readGeneration,
} from './state-kill.test-support.ts';
import { captureLog, makeStateDirectory, STATE_TROUBLE_EVENTS } from './state.test-support.ts';

const CHILD = fileURLToPath(new URL('./state-kill.test-support.ts', import.meta.url));

/**
 * The number of kills. 200 by default, which keeps this file under the slowest files of the unit
 * project; the plan's full count is `TINNOX_STATE_KILLS=1000`, which `npm run test:state-kills`
 * sets (about half a minute alone on a laptop with eight workers, and more than a minute beside
 * the rest of the suite or on a small CI machine, which is why it is not the default). No CI job
 * runs the full count; the runs by hand are written down in the README of this workspace.
 */
const KILLS = Number(process.env['TINNOX_STATE_KILLS'] ?? 200);
const WORKERS = Math.max(1, Math.min(8, availableParallelism() - 1));

/**
 * A small generator with a fixed seed: every run draws the same waits. Where a kill lands in the
 * child's writes still differs from run to run, as it must.
 */
function randomOf(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x1_0000_0000;
  };
}

interface Killed {
  /** The generation the child found when it opened the store. */
  readonly started: number;
  /** The last generation the child was told was stored. */
  readonly confirmed: number;
  /** The last registration generation the child was told was stored; 0 for none. */
  readonly registered: number;
  /** The heartbeat numbers handed out since that registration. */
  readonly numbers: readonly number[];
}

/**
 * Starts the child on `dir`, kills it `waitMs` after its first confirmed change, and reads what it
 * said. Not `waitMs` after it says it is ready: on a busy machine a child can take longer than the
 * whole wait to reach its first write, and the kill then cuts nothing. Beside the rest of the unit
 * project on a loaded laptop, 2 kills in 200 found the state moved on, and the bound below failed.
 */
async function runAndKill(dir: string, waitMs: number, compileCache: string): Promise<Killed> {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CHILD, dir], {
    // The cache only makes the child start faster: most of a run is Node compiling the child's
    // modules again for each kill.
    env: { PATH: process.env['PATH'] ?? '', NODE_COMPILE_CACHE: compileCache },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => (err += chunk));
  const writing = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
      // `ready`, then the first change the store confirmed.
      if (out.split('\n').length > 2) resolve();
    });
    child.on('close', () => reject(new Error(`the child stopped before its first change: ${err}`)));
  });
  const closed = new Promise<void>((resolve) => child.on('close', () => resolve()));
  await writing;
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  child.kill('SIGKILL');
  // 'close' comes after the pipes are drained: every line the child wrote has been read.
  await closed;
  expect(child.signalCode, err).toBe('SIGKILL');

  // Each line is one small write to the pipe, so none is cut in two; whole lines only, all the same.
  const lines = out.slice(0, out.lastIndexOf('\n')).split('\n');
  const [first = '', ...rest] = lines;
  const started = Number(/^ready (\d+)$/.exec(first)?.[1]);
  let confirmed = started;
  let registered = 0;
  let numbers: number[] = [];
  for (const line of rest) {
    const [kind, value] = line.split(' ');
    const n = Number(value);
    if (kind === 'gen') confirmed = n;
    else if (kind === 'reg') {
      confirmed = n;
      registered = n;
      numbers = [];
    } else if (kind === 'seq') numbers.push(n);
    else throw new Error(`the child said something else: ${line}`);
  }
  return { started, confirmed, registered, numbers };
}

describe('a writer that is killed', () => {
  it(
    `leaves a state file that parses and holds the last confirmed change or the one after it (${KILLS} kills)`,
    { timeout: 30_000 + KILLS * 500 },
    async () => {
      expect(Number.isSafeInteger(KILLS) && KILLS > 0, 'TINNOX_STATE_KILLS').toBe(true);
      const random = randomOf(0x7155_10ad);
      const compileCache = await mkdtemp(join(tmpdir(), 'supervisor-kill-cache-'));
      // Node writes its compile cache when a process ends by itself, which a killed child never
      // does: one child that only loads its modules fills it for the others.
      await new Promise<void>((resolve, reject) => {
        const warm = spawn(
          process.execPath,
          ['--disable-warning=ExperimentalWarning', CHILD, '--load-only'],
          { env: { PATH: process.env['PATH'] ?? '', NODE_COMPILE_CACHE: compileCache } },
        );
        warm.on('error', reject);
        warm.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(`the child did not load: exit ${code}`)),
        );
      });
      let remaining = KILLS;
      let interrupted = 0;
      let advanced = 0;

      const worker = async (): Promise<void> => {
        const directory = await makeStateDirectory();
        try {
          let expected = 0;
          // The numbers handed out since the last registration that is known to be stored.
          let floor = 0;
          while (remaining > 0) {
            remaining -= 1;
            const killed = await runAndKill(directory.dir, random() * 50, compileCache);
            const where = `after generation ${killed.confirmed}`;
            // The child read what the test read after the kill before.
            expect(killed.started, where).toBe(expected);

            const names = await readdir(directory.dir);
            if (names.some((name) => name.endsWith(STATE_TEMP_SUFFIX))) interrupted += 1;
            // The state file itself, before anything repairs it: it always parses.
            for (const name of [STATE_FILE, STATE_PREVIOUS_FILE].filter((n) => names.includes(n))) {
              const decoded = decodeStateFile(await readFile(join(directory.dir, name)));
              expect(decoded.kind, `${where}: ${name}`).toBe('records');
            }

            const captured = captureLog();
            const store = await FileStateStore.open(directory.dir, {
              log: captured.log,
              heartbeatSeqReserve: KILL_TEST_SEQ_RESERVE,
            });
            expect(
              captured.names().filter((name) => STATE_TROUBLE_EVENTS.includes(name)),
              where,
            ).toEqual([]);

            // The last change the child was told about, or the one it was making when it died.
            const generation = await readGeneration(store);
            expect(generation, where).not.toBeNull();
            expect([killed.confirmed, killed.confirmed + 1], where).toContain(generation);
            if (generation !== killed.started) advanced += 1;

            // A registration starts the numbers again; otherwise every number the child was
            // given is below the next one.
            const reset =
              generation === killed.confirmed + 1 && isRegistrationGeneration(generation ?? 0);
            if (killed.registered > 0 || reset) floor = 0;
            if (!reset) floor = Math.max(floor, ...killed.numbers);
            const seq = await store.nextHeartbeatSeq(0);
            expect(seq, where).toBeGreaterThan(floor);
            floor = seq;

            await store.close();
            expected = generation ?? 0;
          }
        } finally {
          await directory.remove();
        }
      };
      try {
        await Promise.all(Array.from({ length: WORKERS }, worker));
      } finally {
        await rm(compileCache, { recursive: true, force: true });
      }

      // The run would prove nothing if the kills had missed the writes: a fair share of them
      // must have found a write under way (its temporary file was still there), and the state
      // must have moved on between kills, as it does once every kill waits for a confirmed change.
      // (Not asked of a run of a few kills, where chance alone could miss.)
      if (KILLS >= 50) {
        expect(interrupted).toBeGreaterThan(KILLS / 20);
        expect(advanced).toBeGreaterThan(KILLS / 10);
      }
    },
  );
});

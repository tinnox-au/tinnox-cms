// The kill test of the state file (state-file.fault.test.ts): a child process that writes
// generations of state as fast as it can, and what the test and the child share so that the test
// can tell, after it killed the child, which generation the file holds.
//
// Run as a script (`node state-kill.test-support.ts <state directory>`), it is the child. (With
// `--load-only` in place of the directory it loads its modules and stops, which fills Node's
// compile cache so the children that follow start faster.) It
// writes one line to stdout for each change the store confirmed, with a synchronous write, so
// every line the test reads is a change that had finished before the kill:
//   ready <g>   the store is open and holds generation g
//   gen <g>     generation g was stored as the error list
//   reg <g>     generation g was stored as a new registration (which removes the error list)
//   seq <n>     the heartbeat number n was handed out
// Between those it also revokes the registration now and then, which writes the file without a
// line of its own.
//
// This file imports no test runner: the child is a plain Node process.
import { writeSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import type { RegistrationRecord, StateStore } from '@tinnox/player-state';
import { FileStateStore } from './file-state-store.ts';

/** A small reserve, so the child writes a new ceiling every few numbers. */
export const KILL_TEST_SEQ_RESERVE = 2;

const GENERATION = /^generation (\d+)$/;

function registrationOf(generation: number): RegistrationRecord {
  return {
    registrationId: '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02',
    orgId: '5c0f6a11-9d57-4a36-8a9e-2d1e4c7b3a03',
    deviceToken: 'K'.repeat(43),
    display: {
      id: '0b5d7c1e-3f0a-4c58-9a51-6f2f6f3d9a01',
      name: `generation ${generation}`,
      canvas: { width: 1920, height: 1080 },
      contentRect: null,
    },
    pairedAt: '2026-11-14T00:00:00.000Z',
    revokedAt: null,
  };
}

const generationIn = (text: string | undefined): number | null => {
  const match = GENERATION.exec(text ?? '');
  return match === null ? null : Number(match[1]);
};

/** True for a generation that is stored as a new registration. */
export const isRegistrationGeneration = (generation: number): boolean => generation % 6 === 0;

/**
 * The generation a store holds: the one in its error list, else the one in its registration,
 * else 0 for a store nothing was written to. Null when the two disagree in a way no single
 * change could leave: a state that is neither an old one nor a new one.
 */
export async function readGeneration(store: StateStore): Promise<number | null> {
  const fromErrors = generationIn((await store.getErrors())[0]?.message);
  const registration = await store.getRegistration();
  const fromRegistration = generationIn(registration?.display.name);
  // Before the first registration there is only the error list, or nothing at all.
  if (registration === null) return fromErrors ?? 0;
  if (fromRegistration === null) return null;
  if (fromErrors === null) return fromRegistration;
  // The error list is always written after the registration it follows.
  return fromErrors > fromRegistration ? fromErrors : null;
}

/** Stores `generation`, as the kind of change its number says. */
async function writeGeneration(store: StateStore, generation: number): Promise<'gen' | 'reg'> {
  if (isRegistrationGeneration(generation)) {
    await store.replaceRegistration(registrationOf(generation));
    return 'reg';
  }
  await store.putErrors([
    {
      code: 'network_error',
      message: `generation ${generation}`,
      at: '2026-11-14T03:00:00.000Z',
      publicationId: null,
      assetId: null,
    },
  ]);
  return 'gen';
}

const say = (line: string): void => void writeSync(1, `${line}\n`);

async function child(dir: string): Promise<void> {
  const store = await FileStateStore.open(dir, {
    log: () => undefined,
    heartbeatSeqReserve: KILL_TEST_SEQ_RESERVE,
  });
  let generation = await readGeneration(store);
  if (generation === null) throw new Error('the state is neither an old one nor a new one');
  say(`ready ${generation}`);
  // Until it is killed.
  for (;;) {
    generation += 1;
    say(`${await writeGeneration(store, generation)} ${generation}`);
    // With a clock of zero the numbers come from the file's ceiling alone.
    if (generation % 2 === 0) say(`seq ${await store.nextHeartbeatSeq(0)}`);
    if (generation % 6 === 3) await store.markRevoked('2026-11-14T04:00:00.000Z');
  }
}

const script = process.argv[1];
if (script !== undefined && import.meta.url === pathToFileURL(script).href) {
  const dir = process.argv[2];
  if (dir === undefined) throw new Error('usage: node state-kill.test-support.ts <directory>');
  if (dir !== '--load-only') await child(dir);
}

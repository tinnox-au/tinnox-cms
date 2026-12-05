// Step S1 (trial-request.ts) over a real state store in a temporary directory: the copy, the
// baseline read from it, the request, and what each failure leaves.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AliveRecord } from '@tinnox/player-state/alive-route';
import { contractManifest, contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileStateStore, readStateCopy } from '../file-state-store.ts';
import { encodeStateFile, STATE_FILE } from '../state-file.ts';
import { captureLog } from '../state.test-support.ts';
import { readRequest, writeRequest } from './notes.ts';
import type { ReleaseKey, TrialRequest } from './selection.ts';
import {
  BEFORE_TRIAL_FILE,
  requestTrial,
  STATE_FILE_NAME,
  type TrialStateStore,
} from './trial-request.ts';

const R13: ReleaseKey = {
  sequence: 13,
  manifestHash: createHash('sha256').update('r13').digest('hex'),
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tinnox-trial-request-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('requestTrial (step S1)', () => {
  it('names the state file as state-file.ts does', () => {
    expect(STATE_FILE_NAME).toBe(STATE_FILE);
  });

  const REGISTRATION = contractRegistration();
  const ALIVE_AT = '2026-06-10T16:29:55.000Z';
  const playing = { last: (): AliveRecord => ({ state: 'playing', at: ALIVE_AT, ageMs: 5_000 }) };
  let stateDir: string;
  let updateDir: string;

  beforeEach(async () => {
    stateDir = join(dir, 'player', 'state');
    updateDir = join(dir, 'update');
    await mkdir(join(dir, 'player'));
    await mkdir(updateDir);
  });

  async function storeWith(records: Record<string, unknown> | null) {
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    if (records !== null) {
      await writeFile(join(stateDir, STATE_FILE), encodeStateFile(records), { mode: 0o600 });
    }
    const captured = captureLog();
    // The plain log: the names come from the store itself, not from what it logs.
    const store = await FileStateStore.open(stateDir, { log: captured.log });
    return { store, captured };
  }

  it('a paired device: the copy, the request with its baseline, the store closed, the exit', async () => {
    const active = { manifest: contractManifest(1), activatedAt: '2026-06-10T01:00:00.000Z' };
    const { store, captured } = await storeWith({
      registration: REGISTRATION,
      activeVersion: active,
    });
    const exit = vi.fn();
    const ok = await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit,
      log: captured.log,
    });
    expect(ok).toBe(true);
    expect(exit).toHaveBeenCalledOnce();
    expect(await readRequest(updateDir)).toEqual({
      kind: 'note',
      note: {
        release: R13,
        baseline: {
          registration: { stored: true, id: REGISTRATION.registrationId },
          publication: { stored: true },
          alive: 'playing',
          unreadable: [],
        },
      },
    });
    const [kept, current] = await Promise.all([
      stat(join(stateDir, BEFORE_TRIAL_FILE)),
      stat(join(stateDir, STATE_FILE)),
    ]);
    expect(kept.ino).toBe(current.ino);
    await expect(store.getRegistration()).rejects.toThrow('closed');
    // Codes only: no registration id, no path.
    expect(captured.lines.join('')).not.toContain(REGISTRATION.registrationId);
    expect(captured.lines.join('')).not.toContain(dir);
  });

  it('a device with no registration, a page that fell silent and a record it could not read', async () => {
    const { store, captured } = await storeWith({
      activeVersion: { manifest: { schemaVersion: 99 }, activatedAt: ALIVE_AT },
    });
    expect(store.unreadableAtOpen()).toEqual(['activeVersion']);
    const ok = await requestTrial({
      release: R13,
      store,
      alive: { last: () => ({ state: 'playing', at: ALIVE_AT, ageMs: 30_001 }) },
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: captured.log,
    });
    expect(ok).toBe(true);
    const request = await readRequest(updateDir);
    expect(request).toEqual({
      kind: 'note',
      note: {
        release: R13,
        baseline: {
          registration: { stored: false, id: null },
          publication: { stored: false },
          alive: 'silent',
          unreadable: ['activeVersion'],
        },
      },
    });
  });

  it('a page that never reported is silent', async () => {
    const { store } = await storeWith({ registration: REGISTRATION });
    await requestTrial({
      release: R13,
      store,
      alive: { last: () => null },
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline.alive).toBe('silent');
  });

  it('the hard link is made before the request is written', async () => {
    const { store } = await storeWith({ registration: REGISTRATION });
    const seen: string[] = [];
    await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => seen.push('exit'),
      log: () => undefined,
      writeRequest: async (target: string, request: TrialRequest) => {
        const [kept, current] = await Promise.all([
          stat(join(stateDir, BEFORE_TRIAL_FILE)),
          stat(join(stateDir, STATE_FILE)),
        ]);
        seen.push(kept.ino === current.ino ? 'linked' : 'not linked');
        // The store is still open while the request is written.
        seen.push((await store.getRegistration()) === null ? 'no registration' : 'open');
        await writeRequest(target, request);
        seen.push('request');
      },
    });
    expect(seen).toEqual(['linked', 'open', 'request', 'exit']);
  });

  it('a copy left by an earlier trial is replaced', async () => {
    const { store } = await storeWith({ registration: REGISTRATION });
    await writeFile(join(stateDir, BEFORE_TRIAL_FILE), 'an old copy');
    await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    expect(await readFile(join(stateDir, BEFORE_TRIAL_FILE))).toEqual(
      await readFile(join(stateDir, STATE_FILE)),
    );
  });

  it('no state file: no copy, and an old one is removed', async () => {
    const { store } = await storeWith(null);
    await writeFile(join(stateDir, BEFORE_TRIAL_FILE), 'an old copy');
    const ok = await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    expect(ok).toBe(true);
    await expect(stat(join(stateDir, BEFORE_TRIAL_FILE))).rejects.toThrow();
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline.registration).toEqual({
      stored: false,
      id: null,
    });
  });

  it('a request that cannot be written: no exit, the store stays open', async () => {
    const { store, captured } = await storeWith({ registration: REGISTRATION });
    const exit = vi.fn();
    const ok = await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit,
      log: captured.log,
      writeRequest: async () => {
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      },
    });
    expect(ok).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(await store.getRegistration()).toEqual(REGISTRATION);
    expect(captured.events().at(-1)).toEqual(
      expect.objectContaining({ event: 'update_request_failed', step: 'request', code: 'ENOSPC' }),
    );
    expect(await readRequest(updateDir)).toEqual({ kind: 'none' });
    await store.close();
  });

  it('takes only what it needs of the store', async () => {
    await mkdir(stateDir);
    const calls: string[] = [];
    const store: TrialStateStore = {
      unreadableAtOpen: () => ['clock', 'clock'],
      close: async () => {
        calls.push('close');
      },
    };
    await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => calls.push('exit'),
      log: () => undefined,
    });
    expect(calls).toEqual(['close', 'exit']);
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline.unreadable).toEqual(['clock']);
  });

  it('the baseline is the copy: a store write while S1 runs cannot split them', async () => {
    const { store } = await storeWith({ registration: REGISTRATION });
    // A store whose read of the publication is followed at once by a write of one, as a
    // publication that activates while S1 runs.
    const racing = Object.assign(Object.create(store) as FileStateStore, {
      getActive: async () => {
        const active = await store.getActive();
        await store.activate(REGISTRATION.registrationId, contractManifest(1), ALIVE_AT);
        return active;
      },
      unreadableAtOpen: () => store.unreadableAtOpen(),
      close: () => store.close(),
    });
    const ok = await requestTrial({
      release: R13,
      store: racing,
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    expect(ok).toBe(true);
    const copy = readStateCopy(await readFile(join(stateDir, BEFORE_TRIAL_FILE)));
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline).toMatchObject({
      registration: { stored: true, id: copy?.registration?.registrationId },
      publication: { stored: copy?.active },
    });
  });

  it('a copy the store cannot read: no request, and the store stays open', async () => {
    const { store, captured } = await storeWith({ registration: REGISTRATION });
    const exit = vi.fn();
    const ok = await requestTrial({
      release: R13,
      store,
      alive: playing,
      readCopy: () => null,
      stateDir,
      updateDir,
      exit,
      log: captured.log,
    });
    expect(ok).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(captured.events().at(-1)).toEqual(
      expect.objectContaining({ event: 'update_request_failed', step: 'baseline' }),
    );
    expect(await readRequest(updateDir)).toEqual({ kind: 'none' });
    expect(await store.getRegistration()).toEqual(REGISTRATION);
    await store.close();
  });
});

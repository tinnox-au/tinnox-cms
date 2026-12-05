// The trial's baseline (baseline.ts): the supervisor's own format, carried by the launcher as an
// open record. The reader is strict, and the writer gives only what the reader takes back.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BaselineRefused,
  readTrialBaseline,
  trialBaseline,
  UNREADABLE_MAX,
  type TrialBaseline,
} from './baseline.ts';
import { readRequest, writeRequest } from './notes.ts';
import { readSelection, writeSelection } from './selection-files.ts';
import { EMPTY_SELECTION, type Baseline } from './selection.ts';

const GOOD: TrialBaseline = {
  registration: { stored: true, id: '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02' },
  publication: { stored: true },
  alive: 'playing',
  unreadable: ['clock'],
};
const KEY = { sequence: 13, manifestHash: 'a'.repeat(64) };

describe('readTrialBaseline', () => {
  it('reads a baseline, and one of a device with no registration', () => {
    expect(readTrialBaseline(GOOD)).toEqual(GOOD);
    const unpaired = { ...GOOD, registration: { stored: false, id: null }, unreadable: [] };
    expect(readTrialBaseline(unpaired)).toEqual(unpaired);
  });

  it('carries no field this build does not know', () => {
    expect(readTrialBaseline({ ...GOOD, later: { anything: 1 } })).toEqual(GOOD);
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['a list', []],
    ['a missing field', { registration: GOOD.registration, publication: GOOD.publication }],
    ['a registration with a field more', { ...GOOD, registration: { ...GOOD.registration, x: 1 } }],
    ['a registration with no identifier', { ...GOOD, registration: { stored: true } }],
    [
      'a stored registration with no identifier',
      { ...GOOD, registration: { stored: true, id: null } },
    ],
    [
      'an identifier with no registration',
      { ...GOOD, registration: { stored: false, id: 'reg-1' } },
    ],
    ['an identifier with a space', { ...GOOD, registration: { stored: true, id: 'reg 1' } }],
    [
      'an identifier of 129 characters',
      { ...GOOD, registration: { stored: true, id: 'a'.repeat(129) } },
    ],
    ['stored as a word', { ...GOOD, registration: { stored: 'yes', id: 'reg-1' } }],
    ['a publication with a field more', { ...GOOD, publication: { stored: true, id: 'p' } }],
    ['a publication stored as a number', { ...GOOD, publication: { stored: 1 } }],
    ['an alive state in capitals', { ...GOOD, alive: 'Playing' }],
    ['an alive state of 33 letters', { ...GOOD, alive: 'a'.repeat(33) }],
    ['an alive state that is no text', { ...GOOD, alive: null }],
    ['unreadable names that are no list', { ...GOOD, unreadable: 'clock' }],
    ['a record name that starts with a digit', { ...GOOD, unreadable: ['1clock'] }],
    ['a record name with a dash', { ...GOOD, unreadable: ['active-version'] }],
    ['a record name that is no text', { ...GOOD, unreadable: [1] }],
    [
      'more record names than the store has records',
      { ...GOOD, unreadable: Array.from({ length: UNREADABLE_MAX + 1 }, (_, n) => `r${n}`) },
    ],
  ])('refuses %s', (_what, value) => {
    expect(readTrialBaseline(value)).toBeNull();
  });

  it('takes as many record names as the limit', () => {
    const names = Array.from({ length: UNREADABLE_MAX }, (_, n) => `r${n}`);
    expect(readTrialBaseline({ ...GOOD, unreadable: names })?.unreadable).toEqual(names);
  });
});

describe('trialBaseline, the writer', () => {
  it('builds what the reader takes back, each record name once', () => {
    const written = trialBaseline({
      registrationId: 'reg-1',
      publication: false,
      alive: 'silent',
      unreadable: ['clock', 'errors', 'clock'],
    });
    expect(written).toEqual({
      registration: { stored: true, id: 'reg-1' },
      publication: { stored: false },
      alive: 'silent',
      unreadable: ['clock', 'errors'],
    });
    expect(readTrialBaseline(written)).toEqual(written);
    expect(
      trialBaseline({ registrationId: null, publication: false, alive: 'idle', unreadable: [] }),
    ).toEqual({
      registration: { stored: false, id: null },
      publication: { stored: false },
      alive: 'idle',
      unreadable: [],
    });
  });

  it('refuses to write what a supervisor on trial could not read', () => {
    const fields = { registrationId: 'reg-1', publication: true, alive: 'playing', unreadable: [] };
    expect(() => trialBaseline({ ...fields, registrationId: 'reg 1' })).toThrow(BaselineRefused);
    expect(() => trialBaseline({ ...fields, alive: 'PLAYING' })).toThrow(BaselineRefused);
    expect(() => trialBaseline({ ...fields, unreadable: ['not a name'] })).toThrow(BaselineRefused);
  });
});

describe('through the launcher', () => {
  it('passes the request and the selection as it was written: the launcher reads none of it', async () => {
    // The launcher's own writers and readers, which carry any JSON object.
    const dir = await mkdtemp(join(tmpdir(), 'baseline-'));
    try {
      const carried: Baseline = GOOD;
      await writeRequest(dir, { release: KEY, baseline: carried });
      const request = await readRequest(dir);
      expect(request.kind).toBe('note');
      expect(readTrialBaseline(request.kind === 'note' ? request.note.baseline : null)).toEqual(
        GOOD,
      );
      await writeSelection(dir, {
        ...EMPTY_SELECTION,
        trial: { release: KEY, from: null, minSequence: 13, rules: 'all', baseline: carried },
      });
      const { selection } = await readSelection(dir);
      expect(readTrialBaseline(selection?.trial?.baseline)).toEqual(GOOD);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

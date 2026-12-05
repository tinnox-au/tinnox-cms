// The two notes from the supervisor to the launcher (notes.ts): their format, their strict
// reading, and what a note cut short reads as. Real files in a temporary directory.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readRequest,
  readRequestBody,
  readVerdict,
  readVerdictBody,
  removeNotes,
  REQUEST_FILE,
  VERDICT_FILE,
  writeRequest,
  writeVerdict,
} from './notes.ts';
import { encodeRecordFile } from './selection-files.ts';
import { FACTORY, type Baseline, type ReleaseKey, type TrialRequest } from './selection.ts';

const R13: ReleaseKey = {
  sequence: 13,
  manifestHash: createHash('sha256').update('r13').digest('hex'),
};
const BASELINE: Baseline = {
  registration: { stored: true, id: 'b9f2c7a0-1d2e-4f3a-8b4c-5d6e7f8a9b0c' },
  publication: { stored: true },
  alive: 'faulted',
  unreadable: ['clock', 'activeVersion'],
};
const REQUEST: TrialRequest = { release: R13, baseline: BASELINE };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tinnox-notes-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the request (step S1)', () => {
  it('round-trips', async () => {
    await writeRequest(dir, REQUEST);
    expect(await readRequest(dir)).toEqual({ kind: 'note', note: REQUEST });
  });

  it('no note: none', async () => {
    expect(await readRequest(dir)).toEqual({ kind: 'none' });
  });

  it('a note cut short is unreadable, never half a request', async () => {
    await writeRequest(dir, REQUEST);
    await truncate(join(dir, REQUEST_FILE), (await stat(join(dir, REQUEST_FILE))).size - 10);
    expect(await readRequest(dir)).toEqual({ kind: 'unreadable', reason: 'length_mismatch' });
  });

  const body = { critical: [], release: R13, baseline: BASELINE };
  it('ignores a field it does not know, at the top and in the baseline, and keeps the baseline whole', () => {
    const baseline = { ...BASELINE, later: { nested: true } };
    expect(readRequestBody({ ...body, baseline, laterTop: 1 })).toEqual({ release: R13, baseline });
  });

  const refused: Array<[string, unknown]> = [
    ['a critical field it does not know', { ...body, critical: ['laterTop'] }],
    ['no critical list', (({ critical: _c, ...rest }) => rest)(body)],
    ['a release with an extra field', { ...body, release: { ...R13, extra: 1 } }],
    ['a release with a bad hash', { ...body, release: { sequence: 13, manifestHash: 'XYZ' } }],
    ['no baseline', { critical: [], release: R13 }],
    ['a baseline that is a list', { ...body, baseline: [BASELINE] }],
    ['a baseline that is a text', { ...body, baseline: 'playing' }],
    ['a baseline of null', { ...body, baseline: null }],
    ['an array', [body]],
  ];
  it.each(refused)('refuses %s', (_, value) => {
    expect(readRequestBody(value)).toBeNull();
  });

  // The launcher decides nothing on the baseline, so the frozen reader checks nothing in it: a
  // supervisor of a later release, whose baseline differs, can still ask for a trial.
  const kept: Array<[string, Record<string, unknown>]> = [
    ['with none of the fields of today', { version: 2, paired: true }],
    ['with no field at all', {}],
    ['whose registration identifier has a slash', { ...BASELINE, registration: { id: 'a/b' } }],
    ['whose alive state is not a code', { ...BASELINE, alive: 'Playing!' }],
    ['whose unreadable list holds other things', { ...BASELINE, unreadable: [1, { a: 2 }] }],
    ['with forty unreadable records', { ...BASELINE, unreadable: Array(40).fill('record') }],
  ];
  it.each(kept)('takes a baseline %s, as it is given', async (_, baseline) => {
    expect(readRequestBody({ ...body, baseline })).toEqual({ release: R13, baseline });
    await writeRequest(dir, { release: R13, baseline });
    expect(await readRequest(dir)).toEqual({ kind: 'note', note: { release: R13, baseline } });
  });

  it('a note with a wrong field is unreadable, with a code and no content', async () => {
    await writeFile(
      join(dir, REQUEST_FILE),
      encodeRecordFile('tinnox-player-request', { ...body, critical: ['x'] }),
    );
    expect(await readRequest(dir)).toEqual({ kind: 'unreadable', reason: 'bad_fields' });
  });

  it('a verdict file is not a request', async () => {
    await writeVerdict(dir, { release: R13, result: 'confirmed', reason: null });
    await writeFile(join(dir, REQUEST_FILE), encodeRecordFile('tinnox-player-verdict', body));
    expect(await readRequest(dir)).toEqual({ kind: 'unreadable', reason: 'bad_header' });
  });

  it('the writer refuses a request that does not match its format, or is too large', async () => {
    await expect(
      writeRequest(dir, { ...REQUEST, release: { sequence: 0, manifestHash: R13.manifestHash } }),
    ).rejects.toThrow('does not match');
    await expect(
      writeRequest(dir, { ...REQUEST, baseline: { ...BASELINE, padding: 'x'.repeat(9000) } }),
    ).rejects.toThrow('too large');
    expect(await readdir(dir)).toEqual([]);
  });
});

describe('the verdict (step S4)', () => {
  it.each([
    { release: R13, result: 'confirmed', reason: null },
    { release: R13, result: 'inconclusive', reason: null },
    { release: R13, result: 'failed', reason: 'unpaired' },
    { release: FACTORY, result: 'confirmed', reason: null },
  ] as const)('round-trips $result for $release', async (verdict) => {
    await writeVerdict(dir, verdict);
    expect(await readVerdict(dir)).toEqual({ kind: 'note', note: verdict });
  });

  const refused: Array<[string, unknown]> = [
    ['failed without a reason', { critical: [], release: R13, result: 'failed', reason: null }],
    ['confirmed with a reason', { critical: [], release: R13, result: 'confirmed', reason: 'ok' }],
    [
      'a reason that is not a code',
      { critical: [], release: R13, result: 'failed', reason: 'Not Paired' },
    ],
    ['an unknown result', { critical: [], release: R13, result: 'great', reason: null }],
    [
      'a release named by its directory',
      { critical: [], release: '13-abcdef012345', result: 'confirmed', reason: null },
    ],
  ];
  it.each(refused)('refuses %s', (_, value) => {
    expect(readVerdictBody(value)).toBeNull();
  });

  it('a verdict over its size bound is unreadable', async () => {
    await writeFile(join(dir, VERDICT_FILE), Buffer.alloc(2048, 0x20));
    expect(await readVerdict(dir)).toEqual({ kind: 'unreadable', reason: 'too_large' });
  });
});

it('removeNotes removes both, and a missing note is no error', async () => {
  await writeRequest(dir, REQUEST);
  expect(await removeNotes(dir)).toEqual([]);
  expect(await removeNotes(dir)).toEqual([]);
  expect(await readdir(dir)).toEqual([]);
});

it('a directory in place of a note is read as unreadable, removed like a note, and written over', async () => {
  // Only something else can put one there; left in place it would refuse every later request.
  await mkdir(join(dir, REQUEST_FILE));
  await writeFile(join(dir, REQUEST_FILE, 'inside'), 'x');
  expect(await readRequest(dir)).toEqual({ kind: 'unreadable', reason: 'not_a_file' });
  await writeRequest(dir, REQUEST);
  expect(await readRequest(dir)).toEqual({ kind: 'note', note: REQUEST });

  await rm(join(dir, REQUEST_FILE));
  await mkdir(join(dir, REQUEST_FILE));
  await writeFile(join(dir, REQUEST_FILE, 'inside'), 'x');
  await writeVerdict(dir, { release: 'factory', result: 'confirmed', reason: null });
  expect(await removeNotes(dir)).toEqual([]);
  expect(await readdir(dir)).toEqual([]);
});

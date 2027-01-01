// The launcher's two files on the disk (selection-files.ts): the format, the strict reading, the
// previous generation, the union of the marks, and what a write that stopped at each of its steps
// leaves. Real files in a temporary directory. A power cut is not simulated here (design section
// 10: the crash-consistency tests of the staging code).
import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decodeRecordFile,
  encodeMarks,
  encodeRecordFile,
  encodeSelection,
  MARKS_FILE,
  openUpdateDirectory,
  PREVIOUS_SUFFIX,
  readMarks,
  readSelection,
  readSelectionBody,
  removeTempFiles,
  SELECTION_FILE,
  TEMP_SUFFIX,
  WRITE_STEPS,
  writeMarks,
  writeSelection,
  type WriteStep,
  type WriteStepHook,
} from './selection-files.ts';
import {
  EMPTY_SELECTION,
  releaseId,
  type Marks,
  type ReleaseKey,
  type Selection,
} from './selection.ts';
import { encodeStateFile } from '../state-file.ts';

const key = (sequence: number): ReleaseKey => ({
  sequence,
  manifestHash: createHash('sha256').update(`r${sequence}`).digest('hex'),
});

const FULL: Selection = {
  current: key(13),
  currentDamaged: false,
  previous: key(12),
  demoted: key(15),
  trial: {
    release: key(14),
    from: key(13),
    minSequence: 12,
    rules: 'all',
    baseline: {
      registration: { stored: true, id: 'b9f2c7a0-1d2e-4f3a-8b4c-5d6e7f8a9b0c' },
      publication: { stored: false },
      alive: 'playing',
      unreadable: ['clock'],
      laterField: [1, 2],
    },
  },
  pending: { release: key(11), reason: 'unpaired' },
  level: 2,
  ends: { release: '13-0123456789ab', count: 2, faults: 1 },
  counts: [{ release: key(11), deferrals: 3, stops: 1, demotions: 0, deviceDemotions: 2 }],
  last: { result: 'failed', sequence: 11, reason: 'unpaired' },
};

const MARKS: Marks = {
  floor: 12,
  confirmed: [
    { release: key(12), minSequence: 12 },
    { release: key(13), minSequence: 12 },
  ],
  bad: [key(11)],
  level: 2,
};

let dir: string;
beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'tinnox-selection-')), 'update');
  await openUpdateDirectory(dir);
});
afterEach(async () => {
  await rm(join(dir, '..'), { recursive: true, force: true });
});

describe('the format', () => {
  it('round-trips a selection and marks with every field', async () => {
    await writeSelection(dir, FULL);
    await writeMarks(dir, MARKS);
    expect((await readSelection(dir)).selection).toEqual(FULL);
    expect((await readMarks(dir)).marks).toEqual(MARKS);
  });

  it('makes the directory with mode 0700 and the files with mode 0600', async () => {
    await writeSelection(dir, EMPTY_SELECTION);
    expect((await lstat(dir)).mode & 0o777).toBe(0o700);
    expect((await lstat(join(dir, SELECTION_FILE))).mode & 0o777).toBe(0o600);
  });

  it('is two lines: a header with the length and checksum, then the body', () => {
    const bytes = encodeSelection(EMPTY_SELECTION);
    const [header, body, rest] = bytes.toString('utf8').split('\n');
    expect(JSON.parse(header ?? '')).toMatchObject({
      format: 'tinnox-player-selection',
      version: 1,
    });
    expect(JSON.parse(body ?? '')).toEqual(EMPTY_SELECTION);
    expect(rest).toBe('');
  });

  it('a state file is never read as a selection, nor marks as a selection', () => {
    const state = encodeStateFile(EMPTY_SELECTION as unknown as Record<string, unknown>);
    expect(decodeRecordFile('tinnox-player-selection', state, 65536)).toEqual({
      kind: 'unreadable',
      reason: 'bad_header',
    });
    expect(decodeRecordFile('tinnox-player-selection', encodeMarks(MARKS), 65536)).toMatchObject({
      reason: 'bad_header',
    });
  });

  const wrong: Array<[string, unknown]> = [
    ['an unknown field', { ...EMPTY_SELECTION, extra: 1 }],
    ['a missing field', (({ last: _last, ...rest }) => rest)(EMPTY_SELECTION)],
    ['a short manifest hash', { ...EMPTY_SELECTION, current: { sequence: 1, manifestHash: 'ab' } }],
    [
      'a sequence of 0',
      { ...EMPTY_SELECTION, current: { sequence: 0, manifestHash: key(1).manifestHash } },
    ],
    ['a fractional level', { ...EMPTY_SELECTION, level: 1.5 }],
    // The same bounds as a manifest's (release.ts): a level 1 to 10^6, a sequence of 15 digits.
    ['a level of 0', { ...EMPTY_SELECTION, level: 0 }],
    ['a level above the bound', { ...EMPTY_SELECTION, level: 1_000_001 }],
    [
      'a sequence of 16 digits',
      {
        ...EMPTY_SELECTION,
        current: { sequence: 1_000_000_000_000_000, manifestHash: key(1).manifestHash },
      },
    ],
    ['a demoted release that is not a key', { ...EMPTY_SELECTION, demoted: 'factory' }],
    [
      'an unknown result',
      { ...EMPTY_SELECTION, last: { result: 'great', sequence: 1, reason: null } },
    ],
    ['a trial below its own floor', { ...FULL, trial: { ...FULL.trial, minSequence: 15 } }],
    ['a baseline that is not an object', { ...FULL, trial: { ...FULL.trial, baseline: [1] } }],
    [
      'an ends release that is not a directory name',
      { ...EMPTY_SELECTION, ends: { release: '../x', count: 1, faults: 0 } },
    ],
    [
      'ends without their faults',
      { ...EMPTY_SELECTION, ends: { release: '13-0123456789ab', count: 1 } },
    ],
    [
      'more faults than ends',
      { ...EMPTY_SELECTION, ends: { release: '13-0123456789ab', count: 1, faults: 2 } },
    ],
    [
      'counts without the device demotions',
      {
        ...EMPTY_SELECTION,
        counts: [{ release: key(11), deferrals: 1, stops: 0, demotions: 0 }],
      },
    ],
    [
      'too many counts',
      {
        ...EMPTY_SELECTION,
        counts: Array.from({ length: 17 }, (_, i) => ({
          release: key(i + 1),
          deferrals: 1,
          stops: 0,
          demotions: 0,
          deviceDemotions: 0,
        })),
      },
    ],
  ];
  it.each(wrong)('refuses %s', (_, body) => {
    expect(readSelectionBody(body)).toBeNull();
  });

  it('keeps any object as a baseline: the launcher decides nothing on it, so it checks nothing in it', () => {
    // A check here would lock out, for good, a later supervisor whose baseline differs.
    const baselines: Record<string, unknown>[] = [
      {},
      { alive: 'playing' },
      { registration: 'display-1', alive: 7, unreadable: 'none', nested: { deep: [{ a: null }] } },
    ];
    for (const baseline of baselines) {
      const body = { ...FULL, trial: { ...FULL.trial, baseline } };
      expect(readSelectionBody(JSON.parse(JSON.stringify(body)))?.trial?.baseline).toEqual(
        baseline,
      );
    }
  });

  it('takes `factory` and a release directory name as the release of the ends, by the rule of selection.ts', () => {
    for (const release of ['factory', releaseId(key(13)), '999999999999999-0123456789ab']) {
      const body = { ...EMPTY_SELECTION, ends: { release, count: 1, faults: 0 } };
      expect(readSelectionBody(body)?.ends?.release).toBe(release);
    }
  });

  it('a body with a wrong field makes the generation unreadable', async () => {
    await writeFile(
      join(dir, SELECTION_FILE),
      encodeRecordFile('tinnox-player-selection', { ...EMPTY_SELECTION, extra: 1 }),
    );
    const read = await readSelection(dir);
    expect(read.file).toEqual({ kind: 'unreadable', reason: 'bad_fields' });
    expect(read.selection).toBeNull();
  });

  it('refuses a file over the size bound before reading it', async () => {
    await writeFile(join(dir, SELECTION_FILE), Buffer.alloc(64 * 1024 + 1, 0x20));
    expect((await readSelection(dir)).file).toEqual({ kind: 'unreadable', reason: 'too_large' });
  });

  it('a link in place of the file is not followed', async () => {
    await writeFile(join(dir, 'elsewhere'), encodeSelection(FULL));
    await symlink(join(dir, 'elsewhere'), join(dir, SELECTION_FILE));
    expect((await readSelection(dir)).file).toEqual({ kind: 'unreadable', reason: 'not_a_file' });
  });
});

describe('the selection: the file, else the previous generation', () => {
  it('neither file: lost', async () => {
    expect(await readSelection(dir)).toMatchObject({ selection: null, source: 'lost' });
  });

  it('a second write keeps the first as the previous generation', async () => {
    await writeSelection(dir, EMPTY_SELECTION);
    await writeSelection(dir, FULL);
    const previous = await readFile(join(dir, `${SELECTION_FILE}${PREVIOUS_SUFFIX}`));
    expect(previous).toEqual(encodeSelection(EMPTY_SELECTION));
  });

  it('a torn write: the file cut short reads the previous generation', async () => {
    await writeSelection(dir, EMPTY_SELECTION);
    await writeSelection(dir, FULL);
    await truncate(join(dir, SELECTION_FILE), (await lstat(join(dir, SELECTION_FILE))).size - 10);
    const read = await readSelection(dir);
    expect(read.source).toBe('previous');
    expect(read.file).toEqual({ kind: 'unreadable', reason: 'length_mismatch' });
    expect(read.selection).toEqual(EMPTY_SELECTION);
  });

  it('a changed byte is noticed', async () => {
    await writeSelection(dir, EMPTY_SELECTION);
    await writeSelection(dir, FULL);
    const bytes = await readFile(join(dir, SELECTION_FILE));
    bytes.writeUInt8(bytes.readUInt8(bytes.length - 5) ^ 0x01, bytes.length - 5);
    await writeFile(join(dir, SELECTION_FILE), bytes);
    expect((await readSelection(dir)).source).toBe('previous');
  });

  it('a temporary file left behind is ignored, and removed at start', async () => {
    await writeSelection(dir, FULL);
    await writeFile(join(dir, `${SELECTION_FILE}${TEMP_SUFFIX}`), 'half a write');
    expect((await readSelection(dir)).selection).toEqual(FULL);
    expect(await removeTempFiles(dir)).toEqual({ removed: 1, failed: [] });
    expect(await readdir(dir)).toEqual([SELECTION_FILE]);
  });

  it('a generation that cannot be read never replaces a good previous one', async () => {
    await writeSelection(dir, EMPTY_SELECTION);
    await writeSelection(dir, FULL);
    await truncate(join(dir, SELECTION_FILE), 10);
    const next = { ...FULL, level: 3 };
    await writeSelection(dir, next);
    expect((await readSelection(dir)).selection).toEqual(next);
    await truncate(join(dir, SELECTION_FILE), 10);
    // The previous generation is still the whole one from before the damaged file.
    expect((await readSelection(dir)).selection).toEqual(EMPTY_SELECTION);
  });
});

describe('a read that fails is unreadable, never an error (design section 13)', () => {
  it('a directory in place of the selection', async () => {
    await mkdir(join(dir, SELECTION_FILE));
    expect(await readSelection(dir)).toMatchObject({
      selection: null,
      file: { kind: 'unreadable', reason: 'not_a_file' },
    });
  });

  it('a file it may not read', async () => {
    await writeSelection(dir, FULL);
    await writeMarks(dir, MARKS);
    await chmod(join(dir, SELECTION_FILE), 0o000);
    await chmod(join(dir, MARKS_FILE), 0o000);
    try {
      // Root reads any file: the check means nothing then.
      if (process.getuid?.() === 0) return;
      expect((await readSelection(dir)).file).toEqual({ kind: 'unreadable', reason: 'io' });
      expect((await readMarks(dir)).file).toEqual({ kind: 'unreadable', reason: 'io' });
    } finally {
      await chmod(join(dir, SELECTION_FILE), 0o600);
      await chmod(join(dir, MARKS_FILE), 0o600);
    }
  });

  it('a directory in place of a temporary name is removed like a file', async () => {
    await mkdir(join(dir, `${SELECTION_FILE}${TEMP_SUFFIX}`));
    await writeFile(join(dir, `${SELECTION_FILE}${TEMP_SUFFIX}`, 'inside'), 'x');
    await writeFile(join(dir, `${MARKS_FILE}${TEMP_SUFFIX}`), 'half');
    expect(await removeTempFiles(dir)).toEqual({ removed: 2, failed: [] });
    expect(await readdir(dir)).toEqual([]);
  });
});

describe('a write goes on over whatever is in its way', () => {
  it('a current file that cannot be read is written over, and the good previous generation is kept', async () => {
    await writeSelection(dir, EMPTY_SELECTION);
    await writeSelection(dir, FULL);
    await writeMarks(dir, MARKS);
    await chmod(join(dir, SELECTION_FILE), 0o000);
    await chmod(join(dir, MARKS_FILE), 0o000);
    // Root reads any file: the check means nothing then.
    if (process.getuid?.() === 0) return;
    // One bad block under either file reads like this, and must not stop every later write.
    const next = { ...FULL, level: 3 };
    await writeSelection(dir, next);
    await writeMarks(dir, { ...MARKS, floor: 13 });
    expect(await readSelection(dir)).toMatchObject({ selection: next, source: 'file' });
    expect((await readMarks(dir)).marks?.floor).toBe(13);
    // The unreadable file did not become the previous generation.
    expect(await readFile(join(dir, `${SELECTION_FILE}${PREVIOUS_SUFFIX}`))).toEqual(
      encodeSelection(EMPTY_SELECTION),
    );
  });

  it.each([
    ['the temporary name', `${SELECTION_FILE}${TEMP_SUFFIX}`],
    ['the file itself', SELECTION_FILE],
    ['the previous generation', `${SELECTION_FILE}${PREVIOUS_SUFFIX}`],
    [
      'the temporary name of the previous generation',
      `${SELECTION_FILE}${PREVIOUS_SUFFIX}${TEMP_SUFFIX}`,
    ],
  ])('a directory at %s is removed by the write', async (_, name) => {
    await writeSelection(dir, EMPTY_SELECTION);
    if (name !== SELECTION_FILE) await writeSelection(dir, { ...EMPTY_SELECTION, level: 1 });
    await rm(join(dir, name), { force: true });
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, 'inside'), 'x');
    // Twice: the second write keeps the first as the previous generation.
    await writeSelection(dir, { ...FULL, level: 2 });
    await writeSelection(dir, FULL);
    expect(await readSelection(dir)).toMatchObject({ selection: FULL, source: 'file' });
    expect((await readdir(dir)).sort()).toEqual([
      SELECTION_FILE,
      `${SELECTION_FILE}${PREVIOUS_SUFFIX}`,
    ]);
    expect(await readFile(join(dir, `${SELECTION_FILE}${PREVIOUS_SUFFIX}`))).toEqual(
      encodeSelection({ ...FULL, level: 2 }),
    );
  });
});

describe('the marks: the union of both generations', () => {
  const marksAt = async (name: string, marks: Marks): Promise<void> => {
    await writeFile(join(dir, name), encodeMarks(marks));
  };

  it('neither file: null', async () => {
    expect((await readMarks(dir)).marks).toBeNull();
  });

  it('reads the highest floor and every entry of both lists', async () => {
    await marksAt(MARKS_FILE, {
      floor: 9,
      confirmed: [{ release: key(13), minSequence: 9 }],
      bad: [],
      level: 3,
    });
    await marksAt(`${MARKS_FILE}${PREVIOUS_SUFFIX}`, MARKS);
    const { marks } = await readMarks(dir);
    expect(marks?.floor).toBe(12);
    // The level is the highest of both: it never goes down either.
    expect(marks?.level).toBe(3);
    expect(marks?.confirmed).toEqual([
      { release: key(12), minSequence: 12 },
      { release: key(13), minSequence: 12 },
    ]);
    expect(marks?.bad).toEqual([key(11)]);
  });

  it('one generation cut short: the other one', async () => {
    await writeMarks(dir, MARKS);
    await writeMarks(dir, { ...MARKS, floor: 13, bad: [key(11), key(14)] });
    await truncate(join(dir, MARKS_FILE), 30);
    expect((await readMarks(dir)).marks).toEqual(MARKS);
  });

  it('the previous generation cut short: the file', async () => {
    await writeMarks(dir, MARKS);
    await writeMarks(dir, { ...MARKS, floor: 13 });
    await truncate(join(dir, `${MARKS_FILE}${PREVIOUS_SUFFIX}`), 30);
    expect((await readMarks(dir)).marks?.floor).toBe(13);
  });
});

describe('a write that stops at each step', () => {
  const stopped = new Error('stopped here');

  it.each(
    WRITE_STEPS.flatMap(
      (step) =>
        [
          [step, 'before'],
          [step, 'after'],
        ] as Array<[WriteStep, 'before' | 'after']>,
    ),
  )('stopped %s (%s): the old selection or the new one, never neither', async (stopAt, when) => {
    const old = { ...EMPTY_SELECTION, level: 1 };
    await writeSelection(dir, old);
    await writeSelection(dir, { ...old, level: 2 });
    const next = { ...old, level: 3 };
    await expect(
      writeSelection(dir, next, (step, moment) => {
        if (step === stopAt && moment === when) throw stopped;
      }),
    ).rejects.toBe(stopped);
    const { selection } = await readSelection(dir);
    expect([2, 3]).toContain(selection?.level);
    // A later start removes what is left, and the next write succeeds.
    await removeTempFiles(dir);
    await writeSelection(dir, { ...old, level: 4 });
    expect((await readSelection(dir)).selection?.level).toBe(4);
  });

  // No test can see what reaches the storage; this one holds the two sync calls in place, for the
  // state file's writer as for this one (file-state-store.test.ts).
  it.each([
    ['the selection', (hook: WriteStepHook) => writeSelection(dir, { ...FULL, level: 3 }, hook)],
    ['the marks', (hook: WriteStepHook) => writeMarks(dir, { ...MARKS, level: 3 }, hook)],
  ])(
    '%s: the new file is synced before it takes its name, and the directory after',
    async (_, write) => {
      await writeSelection(dir, FULL);
      await writeMarks(dir, MARKS);
      const probe = await open(join(dir, '..', 'probe'), 'w');
      const sync = vi.spyOn(Object.getPrototypeOf(probe) as FileHandle, 'sync');
      await probe.close();
      try {
        const seen: string[] = [];
        await write((step, when) => void seen.push(`${when} ${step}: ${sync.mock.calls.length}`));
        expect(seen).toEqual([
          'before write-temp: 0',
          'after write-temp: 0',
          'before sync-temp: 0',
          'after sync-temp: 1',
          'before close-temp: 1',
          'after close-temp: 1',
          'before link-previous: 1',
          'after link-previous: 1',
          'before rename-previous: 1',
          'after rename-previous: 1',
          'before rename: 1',
          'after rename: 1',
          'before sync-directory: 1',
          'after sync-directory: 2',
        ]);
      } finally {
        sync.mockRestore();
      }
    },
  );

  it.each(WRITE_STEPS.map((step) => [step]))(
    'marks stopped before %s keep everything they held',
    async (stopAt) => {
      await writeMarks(dir, MARKS);
      const more: Marks = { ...MARKS, floor: 14, bad: [key(11), key(15)] };
      await writeMarks(dir, more, (step, moment) => {
        if (step === stopAt && moment === 'before') throw stopped;
      }).catch(() => undefined);
      const { marks } = await readMarks(dir);
      expect(marks?.floor).toBeGreaterThanOrEqual(12);
      for (const bad of MARKS.bad) expect(marks?.bad).toContainEqual(bad);
    },
  );
});

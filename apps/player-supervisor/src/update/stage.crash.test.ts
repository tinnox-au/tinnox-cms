// Crash consistency (docs/linux-player-update-design.md, section 10, and the power-cut table of
// section 6). SIGKILL leaves the page cache whole, so it cannot show a missing fsync: here every
// file operation of a whole stage is recorded (fs-ops.test-support.ts), and at every boundary
// between two operations the disk is rebuilt from what was synced only, in both variants of the
// model (unsynced name changes kept, and dropped). On each rebuilt disk:
//   - the launcher's choice at its start (selection.ts fed with the facts of src/launcher/facts.ts,
//     as the launcher makes it) starts the current release, whole;
//   - a release under the new release's final name is whole: never half-installed (UPD-04);
//   - what was made durable before the cut is still there (design 6, rows D1 to D7): every
//     finished download whose rename and the directory sync right after it came before the cut,
//     unless the release is installed; the release itself once the rename that installs it and the
//     sync of releases/ after it came before the cut (so a stage that returned `staged` survives
//     every later cut); and a tree moved to the trash stays out of the final name: a damaged one
//     from the sync after its move, one that gives way (its key revoked, CMS-298, its release.json
//     damaged, CMS-312, or in repair mode one that cannot be read, CMS-319) from the sync after the rename that follows its move at once
//     and puts the new copy in its place. Until then a copy that gives way is there byte for byte;
//   - after the launcher's start removes the leftovers, a stage resumed from that disk finishes,
//     fetches no finished file again, and continues each part from its recorded length.
// Steps S1 to S6 write through node:fs in the frozen code (notes.ts, selection-files.ts), whose
// writes leave each name as the old file or the new one at any cut (a new file synced before the
// rename). So each name is taken as old or new, both generations of the selection and the marks
// included, in every combination, and the table's rows are asserted on the launcher's choice.
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listLeftovers, removeTree as launcherRemoveTree } from '../launcher/disk.ts';
import { realFileOps, type FileOps } from './fs-ops.ts';
import { materialize, RecordingFileOps, VARIANTS, type Op } from './fs-ops.test-support.ts';
import { encodeRequest, encodeVerdict, REQUEST_FILE, VERDICT_FILE } from './notes.ts';
import { makeKey, makeTrust, signRelease } from './release.test-support.ts';
import {
  encodeMarks,
  encodeSelection,
  MARKS_FILE,
  PREVIOUS_SUFFIX,
  SELECTION_FILE,
} from './selection-files.ts';
import {
  countsOf,
  type Decision,
  type LauncherEvent,
  type Marks,
  type Selection,
  type TrialRequest,
  type Verdict,
} from './selection.ts';
import {
  downloadDirOf,
  inspectTarget,
  installRelease,
  PART_SUFFIX,
  SYNCED_SUFFIX,
  type InstallResult,
} from './stage.ts';
import {
  CARD_DAMAGE,
  cleanup,
  decideOn,
  makeDevice,
  pathsUnder,
  replaceReleaseFile,
  sourceOf,
  type Device,
  type SourceLog,
} from './stage.test-support.ts';
import { checkReleaseTree } from './tree-check.ts';

/** The resumed stages need no durability: the syncs are skipped to keep the suite fast. */
const unsynced: FileOps = {
  ...realFileOps,
  syncFile: async () => undefined,
  syncDirectory: async () => undefined,
};

const START: LauncherEvent = { kind: 'start' };

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch {
    return [];
  }
}

/** Whether the release directory `id` under `root` passes the launcher's whole check. */
async function whole(dev: Device, root: string, id: string): Promise<boolean> {
  const tree = await checkReleaseTree(join(root, 'releases', id), dev.trust.context('start'));
  return tree.ok;
}

/** The offset a resumed stage must continue each part from: its recorded length, or 0. */
async function resumeOffsets(dev: Device, root: string): Promise<Map<string, number>> {
  const dir = downloadDirOf(pathsUnder(root), dev.next.release.manifestHash);
  const offsets = new Map<string, number>();
  for (const file of dev.next.release.manifest.files) {
    const part = join(dir, `${file.sha256}${PART_SUFFIX}`);
    const text = await readFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), 'latin1').catch(
      () => '',
    );
    const recorded = /^(0|[1-9][0-9]*)\n$/.test(text) ? Number(text.trim()) : 0;
    const size = (await exists(part)) ? (await lstat(part)).size : -1;
    offsets.set(file.sha256, size >= recorded && recorded > 0 ? recorded : 0);
  }
  return offsets;
}

/** The finished downloads on a disk: their names, when the size is right. */
async function finishedOn(dev: Device, root: string): Promise<Set<string>> {
  const dir = downloadDirOf(pathsUnder(root), dev.next.release.manifestHash);
  const finished = new Set<string>();
  for (const file of dev.next.release.manifest.files) {
    const path = join(dir, file.sha256);
    if ((await exists(path)) && (await lstat(path)).size === file.bytes) finished.add(file.sha256);
  }
  return finished;
}

interface Tally {
  cuts: number;
  newWhole: number;
  newAbsent: number;
  staging: number;
  resumedParts: number;
  keptFiles: number;
  damaged: number;
}

/**
 * Whether a tree held the new release's name before the stage: a damaged one, one that gives way, or
 * one that cannot be read, which repair mode replaces (CMS-319).
 */
type Before = boolean | 'gives_way' | 'unreadable';
/** Whether the tree that was there keeps its name until the new one is ready to take it. */
const keepsItsName = (before: Before): before is 'gives_way' | 'unreadable' =>
  before === 'gives_way' || before === 'unreadable';

/** Every file under `dir` with its bytes, or a mark for a directory: two equal trees give equal maps. */
async function contentsOf(dir: string, at = ''): Promise<Map<string, string>> {
  const contents = new Map<string, string>();
  if (!(await lstat(dir)).isDirectory()) return contents.set('', await readFile(dir, 'base64'));
  for (const entry of await readdir(join(dir, at), { withFileTypes: true })) {
    const path = join(at, entry.name);
    if (entry.isDirectory()) {
      contents.set(path, 'directory');
      for (const [name, bytes] of await contentsOf(dir, path)) contents.set(name, bytes);
    } else {
      contents.set(path, (await readFile(join(dir, path))).toString('base64'));
    }
  }
  return contents;
}

/** The page of the damaged tree the second case puts under the new release's name. */
const DAMAGED = 'damaged';

/**
 * Where in a recorded stage each thing became durable, as stage.ts promises it: a rename, then
 * the sync of its directory as the very next operation. A cut at or after `index + 2` must find it.
 */
interface Durable {
  /** Each finished download (its SHA-256): the index of its rename from `.part`. */
  readonly finished: ReadonlyMap<string, number>;
  /** The rename of the staging tree to the release's final name (D7). */
  readonly installed: number;
  /** The rename of the tree that held the final name to `.trash-*`, or -1. */
  readonly trashed: number;
}

function durableIn(dev: Device, ops: readonly Op[]): Durable {
  const download = `update/download/${dev.next.release.manifestHash}/`;
  const target = `releases/${dev.next.id}`;
  const finished = new Map<string, number>();
  let installed = -1;
  let trashed = -1;
  for (const [index, op] of ops.entries()) {
    if (op.kind !== 'rename') continue;
    if (op.from.startsWith(download) && op.from.endsWith(PART_SUFFIX)) {
      finished.set(op.to.slice(download.length), index);
    }
    if (op.to === target) installed = index;
    if (op.from === target && op.to.startsWith('releases/.trash-')) trashed = index;
  }
  return { finished, installed, trashed };
}

/** Records one whole install from the device's disk as it is, then checks every cut of it. */
async function everyCut(
  dev: Device,
  label: string,
  before: Before = false,
): Promise<{ ops: number; tally: Tally }> {
  const rec = await RecordingFileOps.over(dev.dataRoot);
  const held = keepsItsName(before)
    ? await contentsOf(join(dev.paths.releasesDir, dev.next.id))
    : null;
  let names = 0;
  const result: InstallResult = await installRelease(
    {
      fs: rec,
      paths: dev.paths,
      context: dev.context,
      source: sourceOf(dev.next, { chunk: 1500 }),
      running: dev.old.key,
      keepFreeBytes: 0,
      syncEveryBytes: 4096,
      random: () => `${label}${(names += 1)}`.padStart(16, '0'),
      replaceUnreadable: before === 'unreadable',
    },
    dev.next.release,
  );
  expect(result).toEqual({ kind: 'staged', already: false });
  const durable = durableIn(dev, rec.ops);
  expect(durable.installed).toBeGreaterThan(0);
  expect(durable.finished.size).toBeGreaterThan(0);
  if (before !== false) expect(durable.trashed).toBeGreaterThanOrEqual(0);
  if (keepsItsName(before)) {
    // The name is free between two operations and no longer: the move, then the rename of the new
    // one. Then the sync of releases/, and nothing of the old copy is touched before it.
    expect(durable.installed).toBe(durable.trashed + 1);
    expect(rec.ops[durable.installed + 1]).toEqual({ kind: 'syncDirectory', path: 'releases' });
  }
  const tally: Tally = {
    cuts: 0,
    newWhole: 0,
    newAbsent: 0,
    staging: 0,
    resumedParts: 0,
    keptFiles: 0,
    damaged: 0,
  };

  for (let cut = 0; cut <= rec.ops.length; cut += 1) {
    for (const variant of VARIANTS) {
      const root = join(dev.base, `${label}-${cut}-${variant}`);
      await materialize(rec.diskAt(cut, variant), root);
      await checkCut(
        dev,
        root,
        `${label} cut ${cut} of ${rec.ops.length} (${variant})`,
        tally,
        before,
        { cut, durable, held },
      );
      await rm(root, { recursive: true, force: true });
      tally.cuts += 1;
    }
  }
  return { ops: rec.ops.length, tally };
}

/** True once the operation at `index` and the sync right after it came before the cut. */
const durableAt = (index: number, cut: number): boolean => index >= 0 && cut >= index + 2;

async function checkCut(
  dev: Device,
  root: string,
  where: string,
  tally: Tally,
  there: Before,
  at: { cut: number; durable: Durable; held: ReadonlyMap<string, string> | null },
): Promise<void> {
  const releases = join(root, 'releases');
  // The launcher's choice: the current release, whole.
  const before = await decideOn(dev, root, START);
  expect(before.decision.action, where).toEqual({
    kind: 'start',
    plan: { release: dev.old.id, repair: false, judge: { kind: 'none' } },
  });
  expect(await whole(dev, root, dev.old.id), where).toBe(true);
  // Under its final name the new release is whole, or it is not there. The one exception is a
  // tree that was there before the stage began: a damaged one until the decide step moves it away,
  // one that gives way until the new one is ready to take its name (D7).
  const target = join(releases, dev.next.id);
  const installed = (await exists(target)) && (await whole(dev, root, dev.next.id));
  if (await exists(target)) {
    if (installed) {
      tally.newWhole += 1;
    } else {
      expect(there, `${where}: a release half-installed`).not.toBe(false);
      if (there === true) {
        expect(await readFile(join(target, 'bundle', 'index.html'), 'utf8'), where).toBe(DAMAGED);
      } else {
        expect(await inspectTarget(unsynced, pathsUnder(root), dev.next.key, dev.context)).toEqual({
          kind: there,
        });
        expect(await contentsOf(target), `${where}: the held copy was touched`).toEqual(at.held);
      }
      // The move of a copy that gives way is synced with the rename after it.
      const moved = keepsItsName(there) ? at.durable.installed : at.durable.trashed;
      expect(
        durableAt(moved, at.cut),
        `${where}: the tree before came back after its move to the trash was synced`,
      ).toBe(false);
      tally.damaged += 1;
    }
  } else {
    tally.newAbsent += 1;
  }
  // What was durable before the cut is there.
  if (durableAt(at.durable.installed, at.cut)) {
    expect(installed, `${where}: the installed release was lost`).toBe(true);
  }
  const finishedBefore = await finishedOn(dev, root);
  if (!installed) {
    for (const [sha256, index] of at.durable.finished) {
      if (!durableAt(index, at.cut)) continue;
      expect(finishedBefore.has(sha256), `${where}: a finished download was lost`).toBe(true);
    }
  }
  if ((await namesIn(releases)).some((name) => name.startsWith('.staging-'))) tally.staging += 1;

  // The launcher's start removes the leftovers; then the supervisor stages again.
  for (const path of await listLeftovers(releases)) await launcherRemoveTree(path);
  const offsets = await resumeOffsets(dev, root);
  const finished = await finishedOn(dev, root);
  const log: SourceLog = { requests: [] };
  const paths = pathsUnder(root);
  const resumed = await installRelease(
    {
      fs: unsynced,
      paths,
      context: dev.context,
      source: sourceOf(dev.next, { log }),
      running: dev.old.key,
      keepFreeBytes: 0,
      replaceUnreadable: there === 'unreadable',
    },
    dev.next.release,
  );
  expect(resumed.kind, where).toBe('staged');
  expect(await whole(dev, root, dev.next.id), where).toBe(true);
  expect(await namesIn(releases), where).toEqual([dev.old.id, dev.next.id].sort());
  expect(await namesIn(paths.downloadRoot), where).toEqual([]);
  for (const request of log.requests) {
    expect(finished.has(request.sha256), `${where}: a finished file fetched again`).toBe(false);
    expect(request.offset, `${where}: the resume offset`).toBe(offsets.get(request.sha256));
    if (request.offset > 0) tally.resumedParts += 1;
  }
  tally.keptFiles += finished.size;

  // The new release now waits; the launcher still starts the current one.
  const after = await decideOn(dev, root, START);
  expect(after.decision.action, where).toMatchObject({ plan: { release: dev.old.id } });
}

describe('[B19.4] a power cut at every operation of D1 to D7', () => {
  it('leaves the current release to start, the new one whole or absent, and a stage that finishes', async () => {
    const dev = await makeDevice();
    try {
      const { ops, tally } = await everyCut(dev, 'a');
      expect(tally.cuts).toBe((ops + 1) * VARIANTS.length);
      // Each kind of disk was met: before and after D7, a staging tree, a part continued and
      // finished files kept.
      expect(tally.newWhole).toBeGreaterThan(0);
      expect(tally.newAbsent).toBeGreaterThan(0);
      expect(tally.staging).toBeGreaterThan(0);
      expect(tally.resumedParts).toBeGreaterThan(0);
      expect(tally.keptFiles).toBeGreaterThan(0);
      expect(tally.damaged).toBe(0);
    } finally {
      await cleanup(dev);
    }
  }, 60_000);

  it('the same with a damaged directory under the final name, moved to the trash first', async () => {
    const dev = await makeDevice();
    try {
      // A tree under 13's name whose page is not the one the manifest names.
      const target = join(dev.paths.releasesDir, dev.next.id);
      await mkdir(join(target, 'bundle'), { recursive: true });
      await writeFile(join(target, 'release.json'), dev.next.release.bytes);
      await writeFile(join(target, 'bundle', 'index.html'), DAMAGED);
      const { tally } = await everyCut(dev, 'b', true);
      expect(tally.damaged).toBeGreaterThan(0);
      expect(tally.newAbsent).toBeGreaterThan(0);
      expect(tally.newWhole).toBeGreaterThan(0);
    } finally {
      await cleanup(dev);
    }
  }, 60_000);
});

/** Release 13 under its final name, each file whole, with `releaseFile` as its release.json (null: none). */
async function holdNext(dev: Device, releaseFile: Uint8Array | null): Promise<void> {
  const target = join(dev.paths.releasesDir, dev.next.id);
  for (const file of dev.next.release.manifest.files) {
    await mkdir(dirname(join(target, file.path)), { recursive: true });
    await writeFile(join(target, file.path), dev.next.bytesBySha.get(file.sha256) ?? '');
  }
  await replaceReleaseFile(target, releaseFile);
}

// CMS-298: the release signed again takes the place of the copy its revoked key refuses.
describe('a power cut while a copy whose key is revoked gives up its name', () => {
  it('leaves that copy whole, the new one whole or the name free, and a stage that finishes', async () => {
    const leaked = makeKey();
    const dev = await makeDevice(makeTrust([leaked]));
    try {
      // The same release, whole, signed by a key that the key set held revokes.
      const line2 = Buffer.from(dev.next.release.bytes).toString('utf8').split('\n')[1] ?? '';
      await holdNext(dev, signRelease(line2, [leaked]));
      const { ops, tally } = await everyCut(dev, 'c', 'gives_way');
      expect(tally.cuts).toBe((ops + 1) * VARIANTS.length);
      expect(tally.damaged).toBeGreaterThan(0);
      // One disk only, of every cut there is: the cut between the two renames, both kept so far.
      expect(tally.newAbsent).toBe(1);
      expect(tally.newWhole).toBeGreaterThan(0);
    } finally {
      await cleanup(dev);
    }
  }, 60_000);
});

// CMS-312: the same order for a copy whose release.json the card damaged or lost.
describe('a power cut while a copy whose release.json is damaged gives up its name', () => {
  it.each(['gone', 'cut short', 'a changed byte in the manifest line'])(
    '%s: that copy as it was, the new one whole or the name free, and a stage that finishes',
    async (damage) => {
      const dev = await makeDevice();
      try {
        const of = CARD_DAMAGE[damage]?.of;
        if (of === undefined) throw new Error(`no damage "${damage}"`);
        await holdNext(dev, of(Buffer.from(dev.next.release.bytes)));
        const { ops, tally } = await everyCut(dev, 'd', 'gives_way');
        expect(tally.cuts).toBe((ops + 1) * VARIANTS.length);
        expect(tally.damaged).toBeGreaterThan(0);
        // One disk only, as for a revoked key: the cut between the two renames, both kept so far.
        expect(tally.newAbsent).toBe(1);
        expect(tally.newWhole).toBeGreaterThan(0);
      } finally {
        await cleanup(dev);
      }
    },
    60_000,
  );
});

// CMS-319: the same order for a copy that cannot be read, which repair mode gave up. A file in the
// place of the directory stands for it, as the model of the disk holds no read errors; a directory that
// cannot be read takes the same steps as the two above (stage.test.ts).
describe('a power cut while a copy that cannot be read gives up its name to repair mode', () => {
  it('leaves that copy as it was, the new one whole or the name free, and a stage that finishes', async () => {
    const dev = await makeDevice();
    try {
      await writeFile(join(dev.paths.releasesDir, dev.next.id), 'not a directory');
      const { ops, tally } = await everyCut(dev, 'e', 'unreadable');
      expect(tally.cuts).toBe((ops + 1) * VARIANTS.length);
      expect(tally.damaged).toBeGreaterThan(0);
      // One disk only, as above: the cut between the two renames, both kept so far.
      expect(tally.newAbsent).toBe(1);
      expect(tally.newWhole).toBeGreaterThan(0);
    } finally {
      await cleanup(dev);
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// S1 to S6: each name old or new.

type Generation = Selection | Marks | null;

interface UpdateFiles {
  readonly selection: Selection | null;
  readonly selectionPrevious: Selection | null;
  readonly marks: Marks | null;
  readonly marksPrevious: Marks | null;
  readonly request?: TrialRequest | null;
  readonly verdict?: Verdict | null;
}

/** Every combination of the choices for each name. */
function combinations<T extends Record<string, readonly unknown[]>>(
  choices: T,
): { [K in keyof T]: T[K][number] }[] {
  let out: Record<string, unknown>[] = [{}];
  for (const [name, values] of Object.entries(choices)) {
    out = out.flatMap((partial) => values.map((value) => ({ ...partial, [name]: value })));
  }
  return out as { [K in keyof T]: T[K][number] }[];
}

describe('a power cut in S1 to S6, each file old or new', () => {
  let dev: Device;
  let request: TrialRequest;
  // The generations each step writes, as the selection logic makes them.
  let sel0: Selection;
  let marks0: Marks;
  let sel1: Selection;
  let marks1: Marks;
  let s2: Decision;
  let sel5: Selection;
  let marks5: Marks;
  let sel6: Selection;
  let marks6: Marks;
  let sel7: Selection;
  let marks7: Marks;

  beforeAll(async () => {
    dev = await makeDevice();
    const staged = await installRelease(
      {
        fs: realFileOps,
        paths: dev.paths,
        context: dev.context,
        source: sourceOf(dev.next),
        running: dev.old.key,
        keepFreeBytes: 0,
      },
      dev.next.release,
    );
    expect(staged.kind).toBe('staged');
    sel0 = dev.initialSelection;
    marks0 = dev.initialMarks;
    request = {
      release: dev.next.key,
      baseline: {
        registration: { stored: true, id: 'display-1' },
        publication: { stored: true },
        alive: 'playing',
        unreadable: [],
      },
    };
    const given = (selection: Selection, marks: Marks) => ({ selection, marks });
    // S1 then S2: the old supervisor asked and exited; the launcher writes the trial.
    s2 = (
      await decideOn(
        dev,
        dev.dataRoot,
        {
          kind: 'ended',
          child: { release: dev.old.id, repair: false, judge: { kind: 'none' } },
          ending: { kind: 'exited', code: 0 },
          ranMs: 3_600_000,
          request: { kind: 'note', note: request },
        },
        given(sel0, marks0),
      )
    ).decision;
    expect(s2.action).toMatchObject({ plan: { release: dev.next.id, judge: { kind: 'trial' } } });
    sel1 = s2.selection;
    marks1 = s2.marks;
    const trialChild = {
      release: dev.next.id,
      repair: false,
      judge: s2.action.kind === 'start' ? s2.action.plan.judge : { kind: 'none' as const },
    };
    // S5: confirmed.
    const s5 = (
      await decideOn(
        dev,
        dev.dataRoot,
        {
          kind: 'verdict',
          child: trialChild,
          verdict: {
            kind: 'note',
            note: { release: dev.next.key, result: 'confirmed', reason: null },
          },
        },
        given(sel1, marks1),
      )
    ).decision;
    expect(s5.writeMarks).toBe(true);
    sel5 = s5.selection;
    marks5 = s5.marks;
    // S5 and S6: failed, rolled back; then the restored release judges itself healthy.
    const s6 = (
      await decideOn(
        dev,
        dev.dataRoot,
        {
          kind: 'verdict',
          child: trialChild,
          verdict: {
            kind: 'note',
            note: { release: dev.next.key, result: 'failed', reason: 'no_reports' },
          },
        },
        given(sel1, marks1),
      )
    ).decision;
    expect(s6.action).toMatchObject({ plan: { release: dev.old.id, judge: { kind: 'restored' } } });
    sel6 = s6.selection;
    marks6 = s6.marks;
    const s7 = (
      await decideOn(
        dev,
        dev.dataRoot,
        {
          kind: 'verdict',
          child: { release: dev.old.id, repair: false, judge: { kind: 'restored' } },
          verdict: {
            kind: 'note',
            note: { release: dev.old.key, result: 'confirmed', reason: null },
          },
        },
        given(sel6, marks6),
      )
    ).decision;
    expect(s7.writeMarks).toBe(true);
    sel7 = s7.selection;
    marks7 = s7.marks;
    expect(marks7.bad).toEqual([dev.next.key]);
  });

  afterAll(async () => {
    await cleanup(dev);
  });

  /** Writes the update files as given (null: no such file), then decides the launcher's start. */
  async function startWith(files: UpdateFiles): Promise<Decision> {
    const write = async (name: string, bytes: Buffer | null): Promise<void> => {
      const path = join(dev.updateDir, name);
      await rm(path, { force: true });
      if (bytes !== null) await writeFile(path, bytes);
    };
    const encoded = (value: Generation, encode: (v: never) => Buffer): Buffer | null =>
      value === null ? null : encode(value as never);
    await write(SELECTION_FILE, encoded(files.selection, encodeSelection));
    await write(
      `${SELECTION_FILE}${PREVIOUS_SUFFIX}`,
      encoded(files.selectionPrevious, encodeSelection),
    );
    await write(MARKS_FILE, encoded(files.marks, encodeMarks));
    await write(`${MARKS_FILE}${PREVIOUS_SUFFIX}`, encoded(files.marksPrevious, encodeMarks));
    await write(REQUEST_FILE, files.request ? encodeRequest(files.request) : null);
    await write(VERDICT_FILE, files.verdict ? encodeVerdict(files.verdict) : null);
    const { decision } = await decideOn(dev, dev.dataRoot, START);
    // Never a mix: what starts is one whole release.
    expect(decision.action.kind).toBe('start');
    if (decision.action.kind === 'start') {
      expect(await whole(dev, dev.dataRoot, decision.action.plan.release)).toBe(true);
    }
    return decision;
  }

  const started = (decision: Decision): string =>
    decision.action.kind === 'start' ? decision.action.plan.release : 'none';
  const deferrals = (decision: Decision): number =>
    countsOf(decision.selection, dev.next.key).deferrals;

  it('S1: a request or none; the current release runs and nothing is counted', async () => {
    for (const note of [null, request]) {
      const decision = await startWith({
        selection: sel0,
        selectionPrevious: null,
        marks: marks0,
        marksPrevious: null,
        request: note,
      });
      expect(started(decision)).toBe(dev.old.id);
      expect(decision.action).toMatchObject({ plan: { judge: { kind: 'none' } } });
      expect(decision.selection.trial).toBeNull();
      expect(deferrals(decision)).toBe(0);
    }
  });

  it('S2: the old selection or the new; the current release runs; a cut trial counts only in the new', async () => {
    const cases = combinations({
      selection: [sel0, sel1],
      selectionPrevious: [null, sel0],
      request: [null, request],
    });
    for (const files of cases) {
      const decision = await startWith({ ...files, marks: marks1, marksPrevious: null });
      expect(started(decision)).toBe(dev.old.id);
      expect(decision.selection.trial).toBeNull();
      if (files.selection === sel1) {
        expect(deferrals(decision)).toBe(1);
        expect(decision.selection.last).toMatchObject({ result: 'cut_off', sequence: 13 });
      } else {
        expect(deferrals(decision)).toBe(0);
      }
    }
  });

  it('S3, S4: a trial in the selection, a verdict or none; the current release runs, a deferral', async () => {
    const verdicts: (Verdict | null)[] = [
      null,
      { release: dev.next.key, result: 'confirmed', reason: null },
      { release: dev.next.key, result: 'failed', reason: 'no_reports' },
    ];
    for (const verdict of verdicts) {
      const decision = await startWith({
        selection: sel1,
        selectionPrevious: sel0,
        marks: marks1,
        marksPrevious: null,
        verdict,
      });
      expect(started(decision)).toBe(dev.old.id);
      expect(deferrals(decision)).toBe(1);
      expect(decision.marks.bad).toEqual([]);
    }
  });

  it('S5: the marks and the selection each old or new; old selection as S3, new: the new release', async () => {
    const cases = combinations({
      selection: [sel1, sel5],
      selectionPrevious: [sel0, sel1],
      marks: [marks1, marks5],
      marksPrevious: [null, marks1],
    });
    expect(cases).toHaveLength(16);
    for (const files of cases) {
      const decision = await startWith(files);
      if (files.selection === sel1) {
        // Even when the marks already say confirmed.
        expect(started(decision)).toBe(dev.old.id);
        expect(deferrals(decision)).toBe(1);
      } else {
        expect(started(decision)).toBe(dev.next.id);
        expect(decision.action).toMatchObject({ plan: { judge: { kind: 'none' } } });
      }
    }
  });

  it('S5, failed, and S6: the selection names the current release; it runs, as recorded', async () => {
    // The rollback written over the trial.
    for (const files of combinations({
      selection: [sel1, sel6],
      selectionPrevious: [sel0, sel1],
    })) {
      const decision = await startWith({ ...files, marks: marks6, marksPrevious: null });
      expect(started(decision)).toBe(dev.old.id);
      expect(decision.marks.bad).toEqual([]);
      if (files.selection === sel6) {
        expect(decision.selection.pending).toEqual(sel6.pending);
        expect(decision.action).toMatchObject({ plan: { judge: { kind: 'restored' } } });
      }
    }
    // The bad mark, in the marks first, then the selection.
    const cases = combinations({
      selection: [sel6, sel7],
      selectionPrevious: [sel1, sel6],
      marks: [marks6, marks7],
      marksPrevious: [null, marks6],
    });
    for (const files of cases) {
      const decision = await startWith(files);
      expect(started(decision)).toBe(dev.old.id);
      if (files.marks === marks7) expect(decision.marks.bad).toEqual([dev.next.key]);
    }
  });
});

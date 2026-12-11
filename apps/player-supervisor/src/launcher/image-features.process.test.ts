// [CMS-82] The launcher as the device runs it, on releases that name image features (design
// section 17.2): a real launcher process, `node src/launcher/main.ts`, the frozen code of every
// card in the field (frozen.test.ts pins its bytes), starting fake supervisors from signed
// releases (launcher.test-support.ts).
//
// The launcher has never heard of `imageFeatures`. So each scenario is run twice, on releases
// without the field and on the same releases with it, and the launcher must do the same things
// in the same order and leave the same selection and marks: start the current release, run the
// trial it is asked for, confirm it or roll it back, and move nothing to the trash that it would
// not have moved before. The skip is the supervisor's alone (update/download.ts); a launcher
// that looked at the field in any way would show here.
import { readdir, rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { releaseManifest, writeReleaseTree } from '../update/release.test-support.ts';
import { releaseDirectoryName } from '../update/release.ts';
import { readMarks, readSelection } from '../update/selection-files.ts';
import {
  ask,
  control,
  event,
  fake,
  FAKE_FILES,
  launch,
  makeRig,
  writeState,
  type FakeControl,
  type Installed,
  type Launched,
  type Line,
  type Rig,
} from './launcher.test-support.ts';

const rigs: Rig[] = [];
const running: Launched[] = [];

afterEach(async () => {
  for (const launched of running.splice(0)) {
    launched.signal('SIGKILL');
    await launched.exited;
    // A supervisor left behind by a test that failed, or by the SIGKILL above.
    for (const line of launched.lines.filter((l) => l['fake'] === 'started')) {
      try {
        if (typeof line['pid'] === 'number') process.kill(line['pid'], 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
  }
  for (const made of rigs.splice(0)) await rm(made.dir, { recursive: true, force: true });
});

/** No field at all: the releases every launcher in the field has run. */
const NONE = Symbol('no imageFeatures field');

/**
 * A signed release of the fake supervisor; with `imageFeatures` unless it is NONE, where the
 * release tool writes the field: after `requires`, before `totalBytes`.
 */
async function install(
  rig: Rig,
  sequence: number,
  minSequence: number,
  imageFeatures: unknown,
): Promise<Installed> {
  const manifest: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(
    releaseManifest(FAKE_FILES, { sequence, minSequence }),
  )) {
    manifest[name] = value;
    if (name === 'requires' && imageFeatures !== NONE) manifest['imageFeatures'] = imageFeatures;
  }
  const tree = await writeReleaseTree(rig.releasesDir, {
    signers: [rig.trust.releaseKey],
    files: FAKE_FILES,
    manifest,
  });
  return {
    key: { sequence, manifestHash: tree.manifestHash },
    id: releaseDirectoryName(sequence, tree.manifestHash),
    dir: tree.dir,
  };
}

/** What the launcher decided, in its order: the lines that are not about time or a process id. */
const DECISIONS = new Set([
  'release_checked',
  'trial_started',
  'trial_confirmed',
  'trial_failed',
  'restored_healthy',
  'release_marked_bad',
  'release_trashed',
  'release_demoted',
]);
const decisionsOf = (lines: readonly Line[]): string[] =>
  lines
    .filter((line) => typeof line['event'] === 'string' && DECISIONS.has(line['event']))
    .map((line) =>
      [line['event'], line['sequence'], line['result'] ?? line['reason'] ?? ''].join(' '),
    );

/** A release key as its sequence: the hashes differ between the two runs, nothing else may. */
const bySequence = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_name, inner: unknown) =>
      typeof inner === 'object' && inner !== null && 'manifestHash' in inner && 'sequence' in inner
        ? `release ${String(inner.sequence)}`
        : inner,
    ),
  );

interface Outcome {
  readonly decisions: string[];
  readonly selection: unknown;
  readonly marks: unknown;
  readonly installed: string[];
  readonly started: string[];
}

/**
 * Release 12 current and confirmed, release 13 installed; the launcher starts 12, is asked for a
 * trial of 13, and runs until `until` is seen. Both releases hold `imageFeatures` (or no field).
 */
async function trialRun(
  imageFeatures: unknown,
  controls: (r12: Installed, r13: Installed) => Record<string, FakeControl>,
  until: (line: Line) => boolean,
): Promise<Outcome> {
  const on = await makeRig();
  rigs.push(on);
  const r12 = await install(on, 12, 1, imageFeatures);
  const r13 = await install(on, 13, 12, imageFeatures);
  await writeState(on, { current: r12.key }, [r12.key]);
  await control(on, controls(r12, r13));
  const launched = launch(on);
  running.push(launched);
  await launched.waitFor(fake('started', r12.id, { judge: 'none' }), 'release 12 started');
  await ask(on, r13.key);
  await launched.waitFor(event('trial_started', { sequence: 13 }), 'the trial');
  await launched.waitFor(fake('started', r13.id, { judge: 'trial' }), 'the trial child');
  await launched.waitFor(until, 'the end of the scenario');
  launched.signal('SIGTERM');
  expect(await launched.exited).toEqual({ code: 0, signal: null });
  const names = new Map([
    [r12.id, 'release 12'],
    [r13.id, 'release 13'],
  ]);
  return {
    decisions: decisionsOf(launched.lines),
    selection: bySequence((await readSelection(on.updateDir)).selection),
    marks: bySequence((await readMarks(on.updateDir)).marks),
    installed: (await readdir(on.releasesDir))
      .filter((name) => !name.startsWith('.'))
      .map((name) => names.get(name) ?? name)
      .sort(),
    started: launched.lines
      .filter((line) => line['fake'] === 'started')
      .map(
        (line) => `${names.get(String(line['id'])) ?? String(line['id'])} ${String(line['judge'])}`,
      ),
  };
}

/** Lists a supervisor would act on, and lists it would call malformed: the launcher reads none. */
const FIELDS: readonly (readonly [string, unknown])[] = [
  ['the names of the image batch', ['display-mode-1', 'fetcher-1']],
  ['a name no image has', ['hologram-7']],
  ['a malformed list', { fetcher: 'yes' }],
];

describe(
  '[CMS-82] the launcher process and releases that name image features',
  { timeout: 40_000 },
  () => {
    it.each(FIELDS)(
      'starts, trials and confirms releases with %s exactly as releases without the field',
      async (_what, imageFeatures) => {
        const confirmed = (_r12: Installed, r13: Installed) => ({
          [r13.id]: { trialVerdict: 'confirmed', verdictAfterMs: 200 } as const,
        });
        const until = event('trial_confirmed', { sequence: 13 });
        const before = await trialRun(NONE, confirmed, until);
        const naming = await trialRun(imageFeatures, confirmed, until);
        expect(naming).toEqual(before);
        // And what "before" is: each release checked `ok` (release 12 at the start, and again as
        // the one to go back to), the trial confirmed, nothing in the trash.
        expect(naming.decisions).toEqual([
          'release_checked 12 ok',
          'release_checked 13 ok',
          'release_checked 12 ok',
          'trial_started 13 ',
          'trial_confirmed 13 ',
        ]);
        expect(naming.selection).toMatchObject({
          current: 'release 13',
          previous: 'release 12',
          trial: null,
          last: { result: 'confirmed', sequence: 13, reason: null },
        });
        expect(naming.installed).toEqual(['release 12', 'release 13']);
        expect(naming.started).toEqual(['release 12 none', 'release 13 trial']);
      },
    );

    it('rolls back a failed trial of a release that names image features exactly as one without the field', async () => {
      const failing = (r12: Installed, r13: Installed) => ({
        [r13.id]: { trialVerdict: 'failed', verdictAfterMs: 100 } as const,
        [r12.id]: { restoredVerdict: 'confirmed', verdictAfterMs: 100 } as const,
      });
      const until = event('release_trashed', { sequence: 13 });
      const before = await trialRun(NONE, failing, until);
      const naming = await trialRun(['display-mode-1', 'fetcher-1'], failing, until);
      expect(naming).toEqual(before);
      expect(naming.decisions).toContain('release_marked_bad 13 test');
      expect(naming.selection).toMatchObject({
        current: 'release 12',
        last: { result: 'failed', sequence: 13 },
      });
      // The release that failed its trial is gone; the one that names its needs and runs is not.
      expect(naming.installed).toEqual(['release 12']);
      expect(naming.started).toEqual([
        'release 12 none',
        'release 13 trial',
        'release 12 restored',
      ]);
    });
  },
);

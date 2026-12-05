// The launcher as the device runs it (docs/linux-player-update-design.md, section 10, the process
// tests): a real launcher process, `node src/launcher/main.ts`, over a data root, a trust
// directory and a factory release in a temporary directory, starting fake supervisors from
// releases signed as the test runs (launcher.test-support.ts). The limits are shortened by the
// launcher's test configuration, which it takes because the rig's roots include a development
// root.
//
// What this does not show: systemd (its restart, its stop of the control group), a power cut, the
// Pi's speed, and a real supervisor's verdict. The selection logic itself is tested row by row in
// src/update/selection.test.ts; this file shows the process carries it out.
import { readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeKey, rootsJson } from '../update/release.test-support.ts';
import { readMarks, readSelection } from '../update/selection-files.ts';
import {
  ask,
  control,
  event,
  fake,
  fakeStart,
  FAST_LIMITS,
  install,
  launch,
  makeRig,
  writeDataKeySet,
  writeState,
  type Installed,
  type Launched,
  type Rig,
} from './launcher.test-support.ts';

const pidOf = (line: Record<string, unknown>): number => {
  const pid = line['pid'];
  if (typeof pid !== 'number') throw new Error('a fake line names its pid');
  return pid;
};

const rigs: Rig[] = [];
const running: Launched[] = [];

async function rig(): Promise<Rig> {
  const made = await makeRig();
  rigs.push(made);
  return made;
}

function start(on: Rig, options: Parameters<typeof launch>[1] = {}): Launched {
  const launched = launch(on, options);
  running.push(launched);
  return launched;
}

afterEach(async () => {
  for (const launched of running.splice(0)) {
    launched.signal('SIGKILL');
    await launched.exited;
    // A supervisor left behind by a test that failed, or by the SIGKILL above.
    for (const line of launched.lines.filter((l) => l['fake'] === 'started')) {
      try {
        process.kill(pidOf(line), 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
  }
  for (const made of rigs.splice(0)) await rm(made.dir, { recursive: true, force: true });
});

/** SIGTERM, and the launcher's orderly exit. */
async function stopLauncher(launched: Launched): Promise<void> {
  launched.signal('SIGTERM');
  expect(await launched.exited).toEqual({ code: 0, signal: null });
}

/** Release 12 current and confirmed, release 13 installed, and the launcher running 12. */
async function withTrialReady(
  controls: (r12: Installed, r13: Installed) => Parameters<typeof control>[1] = () => ({}),
  limits = FAST_LIMITS,
): Promise<{ on: Rig; r12: Installed; r13: Installed; launched: Launched }> {
  const on = await rig();
  const r12 = await install(on, 12);
  const r13 = await install(on, 13, { minSequence: 12 });
  await writeState(on, { current: r12.key }, [r12.key]);
  await control(on, controls(r12, r13));
  const launched = start(on, { limits });
  await launched.waitFor(fake('started', r12.id, { judge: 'none' }), 'release 12 started');
  return { on, r12, r13, launched };
}

/** Asks the running release 12 for a trial of 13, and waits for it to start as a trial. */
async function trialOf(
  setup: Awaited<ReturnType<typeof withTrialReady>>,
): Promise<Record<string, unknown>> {
  await ask(setup.on, setup.r13.key);
  await setup.launched.waitFor(event('trial_started', { sequence: 13 }), 'the trial');
  return setup.launched.waitFor(
    fake('started', setup.r13.id, { judge: 'trial' }),
    'the trial child',
  );
}

describe('the launcher process', { timeout: 20_000 }, () => {
  it('starts the current release with only the named settings in its environment', async () => {
    const on = await rig();
    const r12 = await install(on, 12);
    await writeState(on, { current: r12.key }, [r12.key]);
    const launched = start(on, {
      env: {
        TINNOX_SUPERVISOR_LOG_DIR: join(on.dir, 'log'),
        TINNOX_SUPERVISOR_SOMETHING_NEW: '1',
        UNRELATED_SECRET: 'not for the child',
      },
    });
    const started = await launched.waitFor(fake('started', r12.id), 'release 12');
    expect(started).toMatchObject({ judge: 'none', repair: '0' });
    expect(
      launched.indexOf(event('setting_not_passed', { name: 'TINNOX_SUPERVISOR_SOMETHING_NEW' })),
    ).not.toBe(-1);
    expect(launched.indexOf(event('test_limits_in_force'))).not.toBe(-1);

    const seen = await fakeStart(on, pidOf(started));
    // Not the release: a file the child writes where it runs must not land in the release tree.
    expect(seen.cwd).toBe(await realpath(on.playerDir));
    // macOS adds this one to every process it starts.
    delete seen.env['__CF_USER_TEXT_ENCODING'];
    expect(seen.env).toEqual({
      PATH: process.env['PATH'] ?? '',
      TINNOX_SUPERVISOR_PORT: String(on.port),
      TINNOX_SUPERVISOR_LOG_DIR: join(on.dir, 'log'),
      TINNOX_SUPERVISOR_DATA_DIR: on.playerDir,
      TINNOX_SUPERVISOR_BUNDLE_DIR: join(r12.dir, 'bundle'),
      TINNOX_RELEASE_ID: r12.id,
      TINNOX_RELEASE_SEQUENCE: '12',
      TINNOX_RELEASE_MANIFEST_HASH: r12.key.manifestHash,
      TINNOX_UPDATE_DIR: on.updateDir,
      TINNOX_UPDATE_RELEASES_DIR: on.releasesDir,
      TINNOX_UPDATE_TRUST_DIR: on.trustDir,
      TINNOX_UPDATE_PRODUCT: 'player-device-linux',
      TINNOX_UPDATE_ENVIRONMENT: 'https://api.example.test',
      TINNOX_UPDATE_JUDGE: 'none',
      TINNOX_UPDATE_REPAIR: '0',
      TINNOX_UPDATE_HEALTHY_WITHIN_MS: String(FAST_LIMITS.healthyWithinMs),
      TINNOX_UPDATE_TEST_LIMITS: '1',
    });

    await stopLauncher(launched);
    expect(launched.indexOf(fake('stopping', r12.id))).not.toBe(-1);
    // No line carries a path of the data partition.
    for (const line of launched.lines.filter((l) => l['event'] !== undefined)) {
      expect(JSON.stringify(line)).not.toContain(on.dir);
    }
  });

  it('falls back from a damaged current release to the previous one, then to the factory release', async () => {
    const on = await rig();
    const r12 = await install(on, 12);
    const r13 = await install(on, 13);
    await writeState(on, { current: r13.key, previous: r12.key }, [r12.key, r13.key]);
    await writeFile(join(r13.dir, 'bundle', 'index.html'), '<!doctype html><title>fakE</title>');

    const first = start(on);
    await first.waitFor(fake('started', r12.id), 'the previous release');
    expect(
      first.indexOf(event('release_checked', { sequence: 13, result: 'hash_mismatch' })),
    ).not.toBe(-1);
    await first.waitFor(event('release_trashed', { sequence: 13 }), 'release 13 in the trash');
    await stopLauncher(first);
    expect((await readSelection(on.updateDir)).selection).toMatchObject({
      current: r13.key,
      currentDamaged: true,
      previous: r12.key,
    });
    expect((await readdir(on.releasesDir)).filter((name) => !name.startsWith('.'))).toEqual([
      r12.id,
    ]);

    // Now the previous release is damaged too: only the factory release is left.
    await writeFile(join(r12.dir, 'supervisor', 'package.json'), '{}\n');
    const second = start(on);
    await second.waitFor(fake('started', 'factory', { judge: 'none', repair: '0' }), 'the factory');
    expect(
      second.indexOf(event('release_checked', { sequence: 12, result: 'size_mismatch' })),
    ).not.toBe(-1);
    await stopLauncher(second);
    expect((await readSelection(on.updateDir)).selection).toMatchObject({
      current: r13.key,
      currentDamaged: true,
      previous: null,
    });
  });

  it('confirms a trial on its verdict and keeps it running', async () => {
    const setup = await withTrialReady((_, r13) => ({
      [r13.id]: { trialVerdict: 'confirmed', verdictAfterMs: 300 },
    }));
    const trial = await trialOf(setup);
    const seen = await fakeStart(setup.on, pidOf(trial));
    expect(seen.env).toMatchObject({
      TINNOX_UPDATE_JUDGE: 'trial',
      TINNOX_UPDATE_TRIAL_RULES: 'all',
    });
    await setup.launched.waitFor(event('trial_confirmed', { sequence: 13 }), 'the confirmation');

    expect((await readSelection(setup.on.updateDir)).selection).toMatchObject({
      current: setup.r13.key,
      previous: setup.r12.key,
      trial: null,
      last: { result: 'confirmed', sequence: 13, reason: null },
    });
    const marks = (await readMarks(setup.on.updateDir)).marks;
    expect(marks?.floor).toBe(12);
    expect(marks?.confirmed.map((mark) => mark.release.sequence)).toEqual([12, 13]);
    // The trial child is the one that runs on: it was not started again.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(setup.launched.lines.filter(fake('started', setup.r13.id))).toHaveLength(1);
    await stopLauncher(setup.launched);
  });

  it('rolls a trial with no verdict back at the limit, and marks it bad only once the restored release is healthy', async () => {
    const setup = await withTrialReady((r12) => ({
      [r12.id]: { restoredVerdict: 'confirmed', verdictAfterMs: 600 },
    }));
    await trialOf(setup);
    const { launched } = setup;
    await launched.waitFor(
      event('trial_failed', { sequence: 13, reason: 'no_verdict' }),
      'the rollback',
    );
    await launched.waitFor(
      fake('started', setup.r12.id, { judge: 'restored' }),
      'release 12 restored',
    );
    // Until the restored release has judged itself (600 ms after its start), release 13 is
    // pending, not bad.
    const pending = await readSelection(setup.on.updateDir);
    expect(pending.selection?.pending).toEqual({ release: setup.r13.key, reason: 'no_verdict' });
    expect((await readMarks(setup.on.updateDir)).marks?.bad).toEqual([]);
    expect(launched.indexOf(event('release_marked_bad'))).toBe(-1);
    await launched.waitFor(event('release_marked_bad', { sequence: 13 }), 'release 13 marked bad');

    const order = [
      launched.indexOf(event('trial_failed')),
      launched.indexOf(fake('started', setup.r12.id, { judge: 'restored' })),
      launched.indexOf(fake('verdict', setup.r12.id)),
      launched.indexOf(event('restored_healthy', { sequence: 13 })),
      launched.indexOf(event('release_marked_bad', { sequence: 13 })),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect((await readMarks(setup.on.updateDir)).marks?.bad).toEqual([setup.r13.key]);
    await launched.waitFor(event('release_trashed', { sequence: 13 }), 'release 13 in the trash');
    await stopLauncher(launched);
    expect((await readSelection(setup.on.updateDir)).selection).toMatchObject({
      current: setup.r12.key,
      pending: null,
      last: { result: 'failed', sequence: 13, reason: 'no_verdict' },
    });
  });

  it('rolls back a trial whose supervisor exits at start', async () => {
    const setup = await withTrialReady((r12, r13) => ({
      [r13.id]: { exitAfterMs: 0 },
      [r12.id]: { restoredVerdict: 'confirmed' },
    }));
    await trialOf(setup);
    const { launched } = setup;
    await launched.waitFor(
      event('trial_failed', { sequence: 13, reason: 'exited' }),
      'the rollback',
    );
    await launched.waitFor(
      event('release_marked_bad', { sequence: 13, reason: 'exited' }),
      'marked bad',
    );
    await stopLauncher(launched);
  });

  it('kills a trial supervisor that listens and then hangs, and rolls it back', async () => {
    const setup = await withTrialReady(
      (r12, r13) => ({
        [r13.id]: { hangAfterMs: 200, ignoreSigterm: true },
        [r12.id]: { restoredVerdict: 'confirmed' },
      }),
      { ...FAST_LIMITS, verdictLimitMs: 5_000 },
    );
    await trialOf(setup);
    const { launched } = setup;
    await launched.waitFor(event('child_hung'), 'the hang');
    await launched.waitFor(fake('sigterm_ignored', setup.r13.id), 'SIGTERM ignored');
    await launched.waitFor(event('child_exited', { signal: 'SIGKILL', hung: true }), 'SIGKILL');
    await launched.waitFor(event('trial_failed', { sequence: 13, reason: 'hung' }), 'the rollback');
    await launched.waitFor(
      event('release_marked_bad', { sequence: 13, reason: 'hung' }),
      'marked bad',
    );
    await stopLauncher(launched);
  });

  it('demotes a current release that ends a short while into every run, and marks nothing bad', async () => {
    const on = await rig();
    const r12 = await install(on, 12);
    const r13 = await install(on, 13);
    await writeState(on, { current: r13.key, previous: r12.key }, [r12.key, r13.key]);
    await control(on, { [r13.id]: { exitAfterMs: 150 } });
    const launched = start(on);
    await launched.waitFor(event('release_demoted', { sequence: 13, count: 1 }), 'the demotion');
    await launched.waitFor(fake('started', r12.id), 'release 12');
    expect(launched.lines.filter(fake('started', r13.id))).toHaveLength(3);
    expect(launched.indexOf(event('ends_counted', { count: 3 }))).not.toBe(-1);
    await stopLauncher(launched);

    const { selection } = await readSelection(on.updateDir);
    expect(selection).toMatchObject({
      current: r12.key,
      previous: null,
      last: { result: 'demoted', sequence: 13, reason: null },
    });
    expect(selection?.counts).toEqual([
      { release: r13.key, deferrals: 0, stops: 0, demotions: 1, deviceDemotions: 0 },
    ]);
    expect((await readMarks(on.updateDir)).marks?.bad).toEqual([]);
    expect(await readdir(on.releasesDir)).toContain(r13.id);
  });

  it('demotes a current release that hangs in every run as a device fault, which never marks it bad', async () => {
    const on = await rig();
    const r12 = await install(on, 12);
    const r13 = await install(on, 13);
    await writeState(on, { current: r13.key, previous: r12.key }, [r12.key, r13.key]);
    await control(on, { [r13.id]: { hangAfterMs: 50 } });
    const launched = start(on);
    await launched.waitFor(
      event('release_demoted', { sequence: 13, count: 1, reason: 'device_fault' }),
      'the device-fault demotion',
    );
    await launched.waitFor(fake('started', r12.id), 'release 12');
    expect(launched.lines.filter(event('child_hung'))).toHaveLength(3);
    expect(launched.indexOf(event('ends_counted', { count: 3, reason: 'hung' }))).not.toBe(-1);
    await stopLauncher(launched);

    const { selection } = await readSelection(on.updateDir);
    expect(selection).toMatchObject({
      current: r12.key,
      demoted: r13.key,
      last: { result: 'demoted', sequence: 13, reason: 'device_fault' },
    });
    expect(selection?.counts).toEqual([
      { release: r13.key, deferrals: 0, stops: 0, demotions: 0, deviceDemotions: 1 },
    ]);
    expect((await readMarks(on.updateDir)).marks?.bad).toEqual([]);
    expect(await readdir(on.releasesDir)).toContain(r13.id);
  });

  it('defers a trial stopped by SIGTERM, and never marks it bad for a stop', async () => {
    const setup = await withTrialReady();
    await trialOf(setup);
    await stopLauncher(setup.launched);
    expect(setup.launched.indexOf(event('trial_stopped', { sequence: 13 }))).not.toBe(-1);
    expect(setup.launched.indexOf(fake('stopping', setup.r13.id))).not.toBe(-1);
    const once = (await readSelection(setup.on.updateDir)).selection;
    expect(once).toMatchObject({
      current: setup.r12.key,
      trial: null,
      last: { result: 'stopped' },
    });
    expect(once?.counts).toEqual([
      { release: setup.r13.key, deferrals: 1, stops: 1, demotions: 0, deviceDemotions: 0 },
    ]);
    expect((await readMarks(setup.on.updateDir)).marks?.bad).toEqual([]);

    const again = start(setup.on);
    await again.waitFor(fake('started', setup.r12.id, { judge: 'none' }), 'release 12 again');
    await trialOf({ ...setup, launched: again });
    await stopLauncher(again);
    expect(again.indexOf(event('release_marked_bad'))).toBe(-1);
    expect((await readMarks(setup.on.updateDir)).marks?.bad).toEqual([]);
    expect((await readSelection(setup.on.updateDir)).selection?.counts).toEqual([
      { release: setup.r13.key, deferrals: 2, stops: 2, demotions: 0, deviceDemotions: 0 },
    ]);
  });

  it('records a trial cut off by a launcher that was killed, as a deferral, at the next start', async () => {
    const setup = await withTrialReady();
    const trial = await trialOf(setup);
    setup.launched.signal('SIGKILL');
    expect(await setup.launched.exited).toEqual({ code: null, signal: 'SIGKILL' });
    // The orphaned trial supervisor holds the port; the unit's stop would have killed it.
    process.kill(pidOf(trial), 'SIGKILL');
    await new Promise((resolve) => setTimeout(resolve, 100));

    const again = start(setup.on);
    await again.waitFor(event('trial_cut_off', { sequence: 13 }), 'the cut-off trial');
    await again.waitFor(fake('started', setup.r12.id, { judge: 'none' }), 'release 12');
    await stopLauncher(again);
    const { selection } = await readSelection(setup.on.updateDir);
    expect(selection).toMatchObject({
      current: setup.r12.key,
      trial: null,
      last: { result: 'cut_off', sequence: 13, reason: null },
    });
    expect(selection?.counts).toEqual([
      { release: setup.r13.key, deferrals: 1, stops: 0, demotions: 0, deviceDemotions: 0 },
    ]);
    expect((await readMarks(setup.on.updateDir)).marks?.bad).toEqual([]);
  });

  it('refuses at start a release whose key the key set held now revokes', async () => {
    const on = await rig();
    const leaked = makeKey();
    // Key set 2 adds a second release key; key set 3 revokes it.
    await writeDataKeySet(on, 2, [{ key: on.trust.releaseKey }, { key: leaked }]);
    const r12 = await install(on, 12);
    const r13 = await install(on, 13, { signer: leaked });
    await writeState(on, { current: r13.key, previous: r12.key }, [r12.key, r13.key]);

    const before = start(on);
    await before.waitFor(fake('started', r13.id), 'release 13 under key set 2');
    await stopLauncher(before);

    await writeDataKeySet(on, 3, [
      { key: on.trust.releaseKey },
      { key: leaked, status: 'revoked' },
    ]);
    const after = start(on);
    await after.waitFor(fake('started', r12.id), 'the previous release');
    expect(after.indexOf(event('keyset_in_use', { source: 'data', version: 3 }))).not.toBe(-1);
    expect(
      after.indexOf(event('release_checked', { sequence: 13, result: 'key_revoked' })),
    ).not.toBe(-1);
    expect(after.indexOf(event('release_skipped', { sequence: 13, reason: 'revoked' }))).not.toBe(
      -1,
    );
    await stopLauncher(after);
    // Refused, not trashed: only a confirmed release that replaces it takes its place.
    expect(await readdir(on.releasesDir)).toContain(r13.id);
    expect((await readSelection(on.updateDir)).selection).toMatchObject({
      current: r13.key,
      currentDamaged: false,
    });
  });

  it('a release revoked while it runs may ask for the release that replaces it', async () => {
    const on = await rig();
    const leaked = makeKey();
    await writeDataKeySet(on, 2, [{ key: on.trust.releaseKey }, { key: leaked }]);
    const r13 = await install(on, 13, { signer: leaked });
    const r14 = await install(on, 14);
    await writeState(on, { current: r13.key }, [r13.key]);
    const launched = start(on);
    await launched.waitFor(fake('started', r13.id), 'release 13');
    // The supervisor installs key set 3, which revokes the key that signed 13, then asks for 14.
    await writeDataKeySet(on, 3, [
      { key: on.trust.releaseKey },
      { key: leaked, status: 'revoked' },
    ]);
    await ask(on, r14.key);
    await launched.waitFor(event('trial_started', { sequence: 14 }), 'the trial of 14');
    await launched.waitFor(fake('started', r14.id, { judge: 'trial' }), 'the trial child');
    expect(launched.indexOf(event('request_refused'))).toBe(-1);
    await stopLauncher(launched);
  });

  it('starts the factory release in repair mode when it cannot read the stored level', async () => {
    const on = await rig();
    const r13 = await install(on, 13);
    // Release 13 wrote level 5 and is gone; the factory release reads level 1 only.
    await writeState(on, { current: r13.key, level: 5 }, [r13.key]);
    await rm(r13.dir, { recursive: true });
    const launched = start(on);
    const started = await launched.waitFor(fake('started', 'factory'), 'the factory release');
    expect(started).toMatchObject({ judge: 'none', repair: '1' });
    expect(launched.indexOf(event('repair_mode', { count: 5 }))).not.toBe(-1);
    await stopLauncher(launched);
  });

  it('keeps the design limits when the image has no development root', async () => {
    const on = await rig();
    await writeFile(join(on.trustDir, 'roots.json'), rootsJson(on.trust.rootKeys, 2));
    const launched = start(on);
    await launched.waitFor(fake('started', 'factory'), 'the factory release');
    expect(
      launched.indexOf(event('test_limits_ignored', { reason: 'no_development_root' })),
    ).not.toBe(-1);
    expect(launched.indexOf(event('test_limits_in_force'))).toBe(-1);
    const seen = await fakeStart(on, pidOf(launched.lines.find(fake('started', 'factory')) ?? {}));
    expect(seen.env['TINNOX_UPDATE_HEALTHY_WITHIN_MS']).toBe('100000');
    expect(seen.env['TINNOX_UPDATE_TEST_LIMITS']).toBe('0');
    await stopLauncher(launched);
  });
});

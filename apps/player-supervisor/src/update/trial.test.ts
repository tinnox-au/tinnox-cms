// The trial's rules (docs/linux-player-update-design.md, section 7.1): the table of healthy states
// row by row, each bullet under it, rule 1, the verdicts and their timing on a manual clock, and the
// copy of the state kept before the trial, against a real state file.
import { link, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RegistrationRecord } from '@tinnox/player-state';
import { ALIVE_STATES, type AliveState } from '@tinnox/player-state/alive-route';
import { afterEach, describe, expect, it } from 'vitest';
import type { AliveReport } from '../alive.ts';
import { FileStateStore, readStateCopy, STATE_DIR_NAME } from '../file-state-store.ts';
import { encodeStateFile, STATE_BEFORE_TRIAL_FILE, STATE_FILE } from '../state-file.ts';
import { captureLog } from '../state.test-support.ts';
import type { PointerResult } from './pointer.ts';
import { makeKey, releaseManifest, signRelease } from './release.test-support.ts';
import { BEFORE_TRIAL_FILE } from './trial-request.ts';
import type { TrialBaseline } from './baseline.ts';
import { FACTORY, type ReleaseKey, type Verdict } from './selection.ts';
import {
  baselineOfCopy,
  HEALTHY_IN_A_ROW,
  judgeReport,
  judgeState,
  rowOf,
  settleStateCopy,
  TrialJudge,
  verifyFileHost,
  type FileHostCheck,
  type JudgeTimers,
  type Row,
  type TrialJudgeParts,
} from './trial.ts';

const KEY: ReleaseKey = { sequence: 13, manifestHash: 'a'.repeat(64) };

function registration(id = '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02'): RegistrationRecord {
  return {
    registrationId: id,
    orgId: '5c0f6a11-9d57-4a36-8a9e-2d1e4c7b3a03',
    deviceToken: 'K'.repeat(43),
    display: {
      id: '0b5d7c1e-3f0a-4c58-9a51-6f2f6f3d9a01',
      name: 'lobby',
      canvas: { width: 1920, height: 1080 },
      contentRect: null,
    },
    pairedAt: '2026-11-14T00:00:00.000Z',
    revokedAt: null,
  };
}

const REG = registration();

function baseline(fields: Partial<TrialBaseline> = {}): TrialBaseline {
  return {
    registration: { stored: true, id: REG.registrationId },
    publication: { stored: true },
    alive: 'playing',
    unreadable: [],
    ...fields,
  };
}

const report = (state: AliveState, reason: AliveReport['reason'] = null): AliveReport => ({
  state,
  reason,
});

const FACTS = { accepted: false, activeUnchanged: true };

describe('the row of the table', () => {
  it.each<[string, TrialBaseline | null, RegistrationRecord | null, Row]>([
    ['paired, page playing', baseline(), REG, 'paired_playing'],
    ['paired, page idle', baseline({ alive: 'idle' }), REG, 'paired_idle'],
    ['paired, page faulted', baseline({ alive: 'faulted' }), REG, 'paired_faulted'],
    ['paired, page silent', baseline({ alive: 'silent' }), REG, 'paired_silent'],
    ['paired, page booting', baseline({ alive: 'booting' }), REG, 'paired_silent'],
    [
      'not paired',
      baseline({ registration: { stored: false, id: null }, alive: 'unpaired' }),
      null,
      'not_paired',
    ],
    ['a revoked registration, by the page', baseline({ alive: 'revoked' }), REG, 'revoked'],
    [
      'a revoked registration, by the store',
      baseline(),
      { ...REG, deviceToken: null, revokedAt: '2026-12-01T00:00:00.000Z' },
      'revoked',
    ],
    ['no baseline, a registration stored', null, REG, 'paired_silent'],
    ['no baseline, none stored', null, null, 'not_paired'],
  ])('%s', (_name, given, stored, row) => {
    expect(rowOf(given, stored)).toBe(row);
  });
});

describe('the table of healthy states', () => {
  const HEALTHY: Record<Row, readonly AliveState[]> = {
    paired_playing: ['playing'],
    paired_idle: ['idle', 'playing'],
    paired_faulted: ['playing', 'idle', 'faulted'],
    paired_silent: ['playing', 'idle'],
    not_paired: ['unpaired', 'pairing', 'idle', 'playing'],
    revoked: ['revoked', 'unpaired', 'pairing'],
  };
  const cases = (Object.keys(HEALTHY) as Row[]).flatMap((row) =>
    ALIVE_STATES.map((state) => [row, state] as const),
  );

  it.each(cases)('%s: %s', (row, state) => {
    const judged = judgeReport(row, report(state), FACTS);
    const paired = row.startsWith('paired_');
    if (paired && (state === 'unpaired' || state === 'pairing')) {
      expect(judged).toEqual({ fail: 'unpaired' });
    } else if (paired && state === 'revoked') {
      // Never healthy, and not a failure with no pointer.
      expect(judged).toBe('revoked');
    } else {
      expect(judged).toBe(HEALTHY[row].includes(state) ? 'healthy' : 'not_healthy');
    }
  });

  it('never counts booting, standby or resetting', () => {
    for (const row of Object.keys(HEALTHY) as Row[]) {
      for (const state of ['booting', 'standby', 'resetting'] as const) {
        expect(judgeReport(row, report(state), { ...FACTS, accepted: true })).toBe('not_healthy');
      }
    }
  });

  it('takes idle after playing only with nothing_due and the active record unchanged', () => {
    expect(judgeReport('paired_playing', report('idle', 'nothing_due'), FACTS)).toBe('healthy');
    expect(judgeReport('paired_playing', report('idle'), FACTS)).toBe('not_healthy');
    expect(
      judgeReport('paired_playing', report('idle', 'nothing_due'), {
        ...FACTS,
        activeUnchanged: false,
      }),
    ).toBe('not_healthy');
  });

  it('never takes revoked on a paired device, and fails it after a pointer', () => {
    const revoked = report('revoked');
    for (const row of [
      'paired_playing',
      'paired_idle',
      'paired_faulted',
      'paired_silent',
    ] as const) {
      expect(judgeReport(row, revoked, FACTS)).toBe('revoked');
      // A pointer: the server took the token the supervisor read.
      expect(judgeReport(row, revoked, { ...FACTS, accepted: true })).toEqual({ fail: 'revoked' });
    }
    // On a device revoked before the trial it is what the page should show.
    expect(judgeReport('revoked', revoked, FACTS)).toBe('healthy');
  });
});

describe('rule 1, the state', () => {
  it('holds when every record the old supervisor read is read, and the registration kept', () => {
    expect(judgeState(baseline({ unreadable: ['clock'] }), ['clock'], REG)).toBeNull();
    expect(judgeState(baseline(), [], REG)).toBeNull();
  });

  it('fails on a record the old supervisor could read and this one cannot', () => {
    expect(judgeState(baseline(), ['clock'], REG)).toBe('state_unreadable');
    // With no baseline, every record must read.
    expect(judgeState(null, ['errors'], null)).toBe('state_unreadable');
  });

  it('fails when the registration is gone or another one', () => {
    expect(judgeState(baseline(), [], null)).toBe('registration_lost');
    expect(judgeState(baseline(), [], registration('another-registration'))).toBe(
      'registration_lost',
    );
    expect(judgeState(baseline({ registration: { stored: false, id: null } }), [], null)).toBe(
      null,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The judge on a manual clock.

class ManualTimers implements JudgeTimers {
  now = 0;
  #next = 1;
  readonly #due = new Map<number, { at: number; run: () => void }>();
  set(run: () => void, ms: number): unknown {
    const id = this.#next++;
    this.#due.set(id, { at: this.now + ms, run });
    return id;
  }
  clear(handle: unknown): void {
    this.#due.delete(handle as number);
  }
  /** Moves the time and runs every timer now due, in order. */
  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (;;) {
      const due = [...this.#due.entries()]
        .filter(([, t]) => t.at <= this.now)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      this.#due.delete(due[0]);
      due[1].run();
      await flush();
    }
    await flush();
  }
}

/** Lets the judge's queue run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

interface Rig {
  readonly judge: TrialJudge;
  readonly timers: ManualTimers;
  readonly verdicts: Verdict[];
  readonly store: { registration: RegistrationRecord | null; active: unknown };
  pointer: PointerResult;
  fileHost: FileHostCheck;
  writeFails: number;
  readonly log: ReturnType<typeof captureLog>;
}

const POINTER: PointerResult = {
  kind: 'pointer',
  pointer: { product: 'player-device-linux', target: null, keysetVersion: 1 },
  time: null,
};
const NOT_OFFERED: PointerResult = { kind: 'not_offered', time: null };
const REFUSED: PointerResult = { kind: 'refused', time: null };
const NETWORK: PointerResult = { kind: 'failed', reason: 'network', status: null, cause: null };

function rig(parts: Partial<TrialJudgeParts> = {}, start: Partial<Rig> = {}): Rig {
  const timers = new ManualTimers();
  const verdicts: Verdict[] = [];
  const log = captureLog();
  const store = { registration: REG as RegistrationRecord | null, active: { v: 1 } as unknown };
  const state: Rig = {
    judge: null as unknown as TrialJudge,
    timers,
    verdicts,
    store,
    pointer: POINTER,
    fileHost: 'verified',
    writeFails: 0,
    log,
    ...start,
  };
  const judge = new TrialJudge({
    kind: 'trial',
    rules: 'all',
    baseline: baseline(),
    release: KEY,
    store: {
      getRegistration: async () => store.registration,
      getActive: async () => store.active,
    },
    unreadable: [],
    withinMs: 1_000,
    elapsed: () => timers.now,
    askPointer: async () => state.pointer,
    askFileHost: async () => state.fileHost,
    writeVerdict: async (verdict) => {
      if (state.writeFails > 0) {
        state.writeFails -= 1;
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      }
      verdicts.push(verdict);
    },
    log: log.log,
    timers,
    ...parts,
  });
  return Object.assign(state, { judge });
}

async function reports(on: Rig, ...states: AliveState[]): Promise<void> {
  for (const state of states) {
    on.judge.report(report(state));
    await flush();
  }
}

describe('the judge', () => {
  it('confirms once four reports in a row are healthy, the API answered and the file host served', async () => {
    const on = rig();
    expect(await on.judge.start()).toBe(true);
    await flush();
    await reports(on, 'booting', 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([]);
    await reports(on, 'playing');
    expect(on.verdicts).toEqual([{ release: KEY, result: 'confirmed', reason: null }]);
    expect(HEALTHY_IN_A_ROW).toBe(4);
  });

  it('needs the four in a row at the moment rule 3 is met: a later bad report clears them', async () => {
    const on = rig({}, { fileHost: 'unreachable' });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing', 'booting');
    on.fileHost = 'verified';
    await on.timers.advance(100);
    expect(on.verdicts).toEqual([]);
    await reports(on, 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([]);
    await reports(on, 'playing');
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
  });

  it('fails on reports when the run of healthy ones was broken before the deadline', async () => {
    const on = rig({}, { fileHost: 'unreachable' });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing', 'faulted');
    await on.timers.advance(1_000);
    expect(on.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'reports' }]);
  });

  it('starts the count again after a report that is not healthy', async () => {
    const on = rig();
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'faulted', 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([]);
    await reports(on, 'playing');
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
  });

  it('waits for the file host as well as the API (rule 3)', async () => {
    const on = rig({}, { fileHost: 'unreachable' });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([]);
    on.fileHost = 'verified';
    await on.timers.advance(100);
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
  });

  it.each<FileHostCheck>(['differs', 'missing'])(
    'fails with file_host when the API answers and the file host says %s',
    async (fileHost) => {
      const on = rig({}, { fileHost });
      await on.judge.start();
      await reports(on, 'playing', 'playing', 'playing', 'playing');
      await on.timers.advance(1_000);
      expect(on.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'file_host' }]);
    },
  );

  it.each<FileHostCheck>(['status', 'unreachable'])(
    'is inconclusive when the file host only says %s: an outage, not the release',
    async (fileHost) => {
      const on = rig({}, { fileHost });
      await on.judge.start();
      await reports(on, 'playing', 'playing', 'playing', 'playing');
      await on.timers.advance(1_000);
      expect(on.verdicts).toEqual([{ release: KEY, result: 'inconclusive', reason: null }]);
    },
  );

  it('judges the file host by its last answer: a 404 that turned into an outage defers', async () => {
    const on = rig({}, { fileHost: 'missing' });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    on.fileHost = 'unreachable';
    await on.timers.advance(1_000);
    expect(on.verdicts.map((v) => v.result)).toEqual(['inconclusive']);
  });

  it('is inconclusive when only the network is missing: no answer from the API', async () => {
    const on = rig({}, { pointer: NETWORK, fileHost: 'unreachable' });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    await on.timers.advance(999);
    expect(on.verdicts).toEqual([]);
    await on.timers.advance(1);
    expect(on.verdicts).toEqual([{ release: KEY, result: 'inconclusive', reason: null }]);
  });

  it('takes only a pointer as the API answer: a 404 alone is inconclusive', async () => {
    const on = rig({}, { pointer: NOT_OFFERED });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([]);
    await on.timers.advance(1_000);
    expect(on.verdicts).toEqual([{ release: KEY, result: 'inconclusive', reason: null }]);
  });

  it('asks again after a 404, and takes a pointer that comes later', async () => {
    const on = rig({}, { pointer: NOT_OFFERED });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    on.pointer = POINTER;
    await on.timers.advance(100);
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
  });

  const NO_TOKEN: PointerResult = { kind: 'failed', reason: 'no_token', status: null, cause: null };
  const REVOKED_REGISTRATION: RegistrationRecord = {
    ...REG,
    deviceToken: null,
    revokedAt: '2026-12-01T00:00:00.000Z',
  };

  it('a device revoked before the trial has no token to ask with: the API half holds without a request', async () => {
    // What the store holds after a revoke, and what the pointer request then says (pointer.ts).
    const revokedRow = rig({ baseline: baseline({ alive: 'revoked' }) }, { pointer: NO_TOKEN });
    revokedRow.store.registration = REVOKED_REGISTRATION;
    await revokedRow.judge.start();
    await reports(revokedRow, 'revoked', 'revoked', 'revoked', 'revoked');
    expect(revokedRow.verdicts.map((v) => v.result)).toEqual(['confirmed']);
    expect(
      revokedRow.log
        .events()
        .filter((e) => e.event === 'update_judge_answered')
        .map((e) => e['answer']),
    ).toEqual(['no_token']);
  });

  it('a missing token on a paired device is no answer: the release may have lost it', async () => {
    const paired = rig({}, { pointer: NO_TOKEN });
    await paired.judge.start();
    await reports(paired, 'playing', 'playing', 'playing', 'playing');
    await paired.timers.advance(1_000);
    expect(paired.verdicts.map((v) => v.result)).toEqual(['inconclusive']);
  });

  it('takes a 401 as the API answer only on a revoked device', async () => {
    // A paired page that keeps playing: the 401 may be the release's own fault.
    const paired = rig({}, { pointer: REFUSED });
    await paired.judge.start();
    await reports(paired, 'playing', 'playing', 'playing', 'playing');
    await paired.timers.advance(1_000);
    expect(paired.verdicts.map((v) => v.result)).toEqual(['inconclusive']);

    // A revoked row that still held a token the API refuses: the same answer.
    const revokedRow = rig({ baseline: baseline({ alive: 'revoked' }) }, { pointer: REFUSED });
    revokedRow.store.registration = REVOKED_REGISTRATION;
    await revokedRow.judge.start();
    await reports(revokedRow, 'revoked', 'revoked', 'revoked', 'revoked');
    expect(revokedRow.verdicts.map((v) => v.result)).toEqual(['confirmed']);
  });

  it('a trial on all three rules with no baseline is inconclusive at once, before anything is asked', async () => {
    const asked: string[] = [];
    const none = rig({
      baseline: null,
      askPointer: async () => {
        asked.push('pointer');
        return POINTER;
      },
    });
    expect(await none.judge.start()).toBe(false);
    expect(none.verdicts).toEqual([{ release: KEY, result: 'inconclusive', reason: null }]);
    expect(asked).toEqual([]);
    expect(none.log.events().map((e) => e.event)).toContain('update_judge_no_baseline');
    // The trial of the lost-marks case has none by design, and is judged on rules 1 and 2.
    const lostMarks = rig({ baseline: null, rules: 'state_and_reports' });
    expect(await lostMarks.judge.start()).toBe(true);
    await reports(lostMarks, 'playing', 'playing', 'playing', 'playing');
    expect(lostMarks.verdicts.map((v) => v.result)).toEqual(['confirmed']);
    // A restored release has the copy or nothing, and is judged all the same.
    const restored = rig({ baseline: null, kind: 'restored' });
    expect(await restored.judge.start()).toBe(true);
  });

  it('fails when the reports do not hold in the window, failed rather than inconclusive', async () => {
    const none = rig({}, { pointer: NETWORK });
    await none.judge.start();
    await none.timers.advance(1_000);
    expect(none.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'no_reports' }]);

    const some = rig();
    await some.judge.start();
    await reports(some, 'playing', 'booting');
    await some.timers.advance(1_000);
    expect(some.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'reports' }]);
  });

  it('counts the window from the supervisor start, not from the judge', async () => {
    const on = rig();
    on.timers.now = 600;
    await on.judge.start();
    await on.timers.advance(399);
    expect(on.verdicts).toEqual([]);
    await on.timers.advance(1);
    expect(on.verdicts.map((v) => v.reason)).toEqual(['no_reports']);
  });

  it('fails at once on the pairing screen of a paired device', async () => {
    const on = rig();
    await on.judge.start();
    await reports(on, 'playing', 'pairing');
    expect(on.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'unpaired' }]);
  });

  it('fails at once when the registration disappears or changes during the trial', async () => {
    const gone = rig();
    await gone.judge.start();
    gone.store.registration = null;
    await reports(gone, 'playing');
    expect(gone.verdicts.map((v) => v.reason)).toEqual(['registration_lost']);

    const changed = rig();
    await changed.judge.start();
    changed.store.registration = registration('another-registration');
    await reports(changed, 'playing');
    expect(changed.verdicts.map((v) => v.reason)).toEqual(['registration_lost']);
  });

  it('never confirms revoked on a paired device, even after a 401: inconclusive, or failed after a pointer', async () => {
    // A release whose token path is broken for the page and the supervisor alike: both get 401.
    // The page marks the registration revoked (same identifier, so still kept) and reports it.
    const refused = rig({}, { pointer: REFUSED });
    await refused.judge.start();
    await reports(refused, 'playing', 'playing', 'playing');
    refused.store.registration = {
      ...REG,
      deviceToken: null,
      revokedAt: '2026-12-01T00:00:00.000Z',
    };
    await reports(refused, 'revoked');
    // Settled at once after the 401: later reports and the deadline change nothing.
    expect(refused.verdicts).toEqual([{ release: KEY, result: 'inconclusive', reason: null }]);
    expect(refused.log.names()).toContain('update_judge_revoked');
    await reports(refused, 'revoked', 'revoked', 'revoked', 'revoked');
    await refused.timers.advance(1_000);
    expect(refused.verdicts).toHaveLength(1);

    // A pointer before the report: the server took the token.
    const answered = rig();
    await answered.judge.start();
    await reports(answered, 'revoked');
    expect(answered.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'revoked' }]);

    // A pointer after it (the request was on its way): failed too.
    const late = rig({}, { pointer: NETWORK });
    await late.judge.start();
    await reports(late, 'revoked');
    expect(late.verdicts).toEqual([]);
    late.pointer = POINTER;
    await late.timers.advance(100);
    expect(late.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'revoked' }]);

    // A 401 after it: inconclusive.
    const lateRefusal = rig({}, { pointer: NETWORK });
    await lateRefusal.judge.start();
    await reports(lateRefusal, 'revoked');
    lateRefusal.pointer = REFUSED;
    await lateRefusal.timers.advance(100);
    expect(lateRefusal.verdicts.map((v) => v.result)).toEqual(['inconclusive']);

    // No answer, or only a 404, to the end of the window: inconclusive, not a failure of the
    // reports, however few were healthy.
    for (const pointer of [NOT_OFFERED, NETWORK]) {
      const on = rig({}, { pointer });
      await on.judge.start();
      await reports(
        on,
        'playing',
        'revoked',
        'revoked',
        'playing',
        'playing',
        'playing',
        'playing',
      );
      await on.timers.advance(999);
      expect(on.verdicts).toEqual([]);
      await on.timers.advance(1);
      expect(on.verdicts).toEqual([{ release: KEY, result: 'inconclusive', reason: null }]);
    }
  });

  it('asks again after a 401 on a paired device, and takes a pointer that comes later', async () => {
    const on = rig({}, { pointer: REFUSED });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([]);
    on.pointer = POINTER;
    await on.timers.advance(100);
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
    expect(
      on.log
        .events()
        .filter((e) => e.event === 'update_judge_answered')
        .map((e) => e['answer']),
    ).toEqual(['refused', 'pointer']);
  });

  it('takes idle after playing with nothing_due only while the active record is unchanged', async () => {
    const on = rig();
    await on.judge.start();
    for (let i = 0; i < 3; i += 1) on.judge.report(report('idle', 'nothing_due'));
    await flush();
    on.store.active = null;
    on.judge.report(report('idle', 'nothing_due'));
    await flush();
    expect(on.verdicts).toEqual([]);
    await on.timers.advance(1_000);
    expect(on.verdicts.map((v) => v.reason)).toEqual(['reports']);
  });

  it('fails rule 1 at the start, before any report, and starts no window', async () => {
    const on = rig({ unreadable: ['clock'] });
    expect(await on.judge.start()).toBe(false);
    expect(on.verdicts).toEqual([{ release: KEY, result: 'failed', reason: 'state_unreadable' }]);
  });

  it('fails when the browser restart of S3 failed', async () => {
    const on = rig();
    await on.judge.start();
    on.judge.restartFailed();
    await flush();
    expect(on.verdicts.map((v) => v.reason)).toEqual(['browser_restart']);
  });

  it('judges a trial of the lost-marks case on rules 1 and 2 only', async () => {
    const on = rig({ rules: 'state_and_reports', baseline: null }, { pointer: NETWORK });
    await on.judge.start();
    await reports(on, 'playing', 'idle', 'playing', 'idle');
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
  });

  it('judges a restored release on rules 1 and 2 and names it, the factory release too', async () => {
    const on = rig(
      { kind: 'restored', rules: 'state_and_reports', release: FACTORY, baseline: null },
      { pointer: NETWORK, fileHost: 'unreachable' },
    );
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    expect(on.verdicts).toEqual([{ release: FACTORY, result: 'confirmed', reason: null }]);
  });

  it('writes the verdict again when a write fails', async () => {
    const on = rig({}, { writeFails: 2 });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    expect(on.judge.written()).toBeNull();
    await on.timers.advance(500);
    await on.timers.advance(500);
    expect(on.verdicts.map((v) => v.result)).toEqual(['confirmed']);
    expect(on.log.names().filter((n) => n === 'update_verdict_write_failed')).toHaveLength(2);
    expect(on.judge.written()).toEqual({ release: KEY, result: 'confirmed', reason: null });
  });

  it('says a verdict no write took was never written', async () => {
    const on = rig({}, { writeFails: 10 });
    await on.judge.start();
    await reports(on, 'playing', 'playing', 'playing', 'playing');
    for (let i = 0; i < 4; i += 1) await on.timers.advance(500);
    await on.judge.done();
    expect(on.judge.verdict()?.result).toBe('confirmed');
    expect(on.judge.written()).toBeNull();
  });

  it('ignores everything after its verdict', async () => {
    const on = rig();
    await on.judge.start();
    await reports(on, 'playing', 'pairing', 'playing', 'playing', 'playing', 'playing');
    await on.timers.advance(2_000);
    expect(on.verdicts.map((v) => v.reason)).toEqual(['unpaired']);
  });
});

// ---------------------------------------------------------------------------------------------
// The file host.

describe("the release's own file host", () => {
  let server: Server | null = null;
  const made: string[] = [];
  afterEach(async () => {
    await new Promise((resolve) => (server === null ? resolve(null) : server.close(resolve)));
    server = null;
    for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  async function host(
    serve: (path: string) => { status: number; body: Buffer | string },
  ): Promise<string> {
    server = createServer((req, res) => {
      const answer = serve(req.url ?? '');
      res.writeHead(answer.status, { 'content-length': Buffer.byteLength(answer.body) });
      res.end(answer.body);
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}/files`;
  }

  async function releaseDir(file: Uint8Array | string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'trial-host-'));
    made.push(dir);
    await writeFile(join(dir, 'release.json'), file);
    return dir;
  }

  // One manifest signed twice, as a key rotation signs a published release again (design 3.2):
  // line 2 is the same, line 1 (the signatures) is not. And another release.
  const manifest = releaseManifest(undefined, { sequence: 13 });
  const SIGNED = signRelease(manifest, [makeKey()]);
  const SIGNED_AGAIN = signRelease(manifest, [makeKey(), makeKey()]);
  const OTHER = signRelease(releaseManifest(undefined, { sequence: 13, version: 'other' }), [
    makeKey(),
  ]);

  it("is verified by this release's manifest at its place under the base, whoever signed the copy the host serves", async () => {
    const asked: string[] = [];
    let served: Buffer | string = SIGNED;
    const fileBase = await host((path) => {
      asked.push(path);
      return { status: 200, body: served };
    });
    const parts = {
      fileBase,
      product: 'player-device-linux',
      sequence: 13,
      releaseDir: await releaseDir(SIGNED),
    };
    expect(await verifyFileHost(parts)).toBe('verified');
    expect(asked).toEqual(['/files/player-device-linux/13/release.json']);
    // Signed again since this device staged it: other bytes, the same release. A trial that
    // failed on this would mark the release bad on every device that staged it before.
    served = SIGNED_AGAIN;
    expect(SIGNED_AGAIN.equals(SIGNED)).toBe(false);
    expect(await verifyFileHost(parts)).toBe('verified');
  });

  it.each<[string, Buffer | string]>([
    ['another manifest', OTHER],
    ['a file that is not a signed file', 'manifest\n'],
    ['nothing', ''],
  ])('differs when the host serves %s', async (_what, served) => {
    const fileBase = await host(() => ({ status: 200, body: served }));
    expect(
      await verifyFileHost({
        fileBase,
        product: 'player-device-linux',
        sequence: 13,
        releaseDir: await releaseDir(SIGNED),
      }),
    ).toBe('differs');
  });

  it("says nothing of the host when the release's own file does not read", async () => {
    const fileBase = await host(() => ({ status: 200, body: SIGNED }));
    expect(
      await verifyFileHost({
        fileBase,
        product: 'player-device-linux',
        sequence: 13,
        releaseDir: await releaseDir('not a signed file\n'),
      }),
    ).toBe('unreachable');
  });

  it('tells a definite 404 or 410 from another status (a 403 among them) and from no answer', async () => {
    let status = 404;
    const fileBase = await host(() => ({ status, body: '' }));
    const dir = await releaseDir(SIGNED);
    const parts = { product: 'player-device-linux', sequence: 13, releaseDir: dir };
    for (const [given, check] of [
      [404, 'missing'],
      [410, 'missing'],
      // A bucket policy or a CDN that refuses every object: no answer about this release.
      [403, 'status'],
      [500, 'status'],
      [503, 'status'],
      [429, 'status'],
    ] as const) {
      status = given;
      expect(await verifyFileHost({ ...parts, fileBase })).toBe(check);
    }
    expect(await verifyFileHost({ ...parts, fileBase: 'http://127.0.0.1:1/files' })).toBe(
      'unreachable',
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The copy of the state before the trial, against a real state file.

describe('the copy of the state before the trial', () => {
  const made: string[] = [];
  afterEach(async () => {
    for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  /** A state directory holding `records`, and its copy made as step S1 makes it (a hard link). */
  async function withCopy(records: Record<string, unknown>): Promise<string> {
    const data = await mkdtemp(join(tmpdir(), 'trial-copy-'));
    made.push(data);
    const dir = join(data, STATE_DIR_NAME);
    const store = await FileStateStore.open(dir, { log: () => undefined });
    await store.close();
    await writeFile(join(dir, STATE_FILE), encodeStateFile(records), { mode: 0o600 });
    await link(join(dir, STATE_FILE), join(dir, BEFORE_TRIAL_FILE));
    return dir;
  }

  /** What a trial's build leaves in state.json, by a write that keeps the copy. */
  const trialWrites = (dir: string, records: Record<string, unknown>) =>
    writeFile(join(dir, `${STATE_FILE}.new`), encodeStateFile(records), { mode: 0o600 }).then(() =>
      rename(join(dir, `${STATE_FILE}.new`), join(dir, STATE_FILE)),
    );

  async function settle(dir: string, confirmed = false) {
    const log = captureLog();
    const store = await FileStateStore.open(dir, { log: () => undefined });
    const found = await settleStateCopy({
      stateDir: dir,
      store,
      readCopy: readStateCopy,
      confirmed,
      log: log.log,
    });
    const after = await store.getRegistration();
    await store.close();
    return { found, after, events: log.events(), names: await readdir(dir) };
  }

  it('is the same name in the state file and in step S1', () => {
    expect(STATE_BEFORE_TRIAL_FILE).toBe(BEFORE_TRIAL_FILE);
  });

  it('puts back a registration the trial lost, keeps the higher ceiling, then removes the copy', async () => {
    const dir = await withCopy({ registration: REG, heartbeatSeqReserved: 5_000 });
    await trialWrites(dir, { heartbeatSeqReserved: 7_000 });
    const { found, after, events, names } = await settle(dir);
    expect(after).toEqual(REG);
    expect(names).not.toContain(BEFORE_TRIAL_FILE);
    expect(events.map((e) => [e.event, e['reason']])).toEqual([
      ['update_registration_put_back', 'gone'],
      ['update_state_copy_removed', 'settled'],
    ]);
    // No line holds the registration or its token.
    expect(JSON.stringify(events)).not.toContain(REG.registrationId);
    expect(found.kind).toBe('read');
    const store = await FileStateStore.open(dir, { log: () => undefined });
    // Above the higher ceiling of the two.
    expect(await store.nextHeartbeatSeq(1)).toBeGreaterThan(7_000);
    await store.close();
  });

  it('puts back a registration the trial changed, and keeps the records of the same one', async () => {
    const dir = await withCopy({ registration: REG, errors: [] });
    await trialWrites(dir, { registration: { ...REG, deviceToken: 'L'.repeat(43) }, errors: [] });
    const { after, events } = await settle(dir);
    expect(after).toEqual(REG);
    expect(events[0]).toMatchObject({ event: 'update_registration_put_back', reason: 'changed' });
  });

  it('leaves an unchanged registration alone and removes the copy', async () => {
    const dir = await withCopy({ registration: REG });
    const { after, events, names } = await settle(dir);
    expect(after).toEqual(REG);
    expect(events.map((e) => e.event)).toEqual(['update_state_copy_removed']);
    expect(names).not.toContain(BEFORE_TRIAL_FILE);
  });

  it("removes the copy of this release's confirmed trial and puts nothing back", async () => {
    const dir = await withCopy({ registration: REG });
    await trialWrites(dir, {});
    const { after, events } = await settle(dir, true);
    expect(after).toBeNull();
    expect(events).toEqual([expect.objectContaining({ reason: 'confirmed' })]);
  });

  it('never puts back a registration a local reset or a new pairing dropped during the trial', async () => {
    const ISSUED = '3a1c9e47-5b2d-4f60-9c8e-1d7a2b4c6e05';
    for (const drop of ['reset', 'pairing'] as const) {
      const dir = await withCopy({ registration: REG });
      const trial = await FileStateStore.open(dir, { log: () => undefined });
      if (drop === 'reset') await trial.reset();
      else await trial.replaceRegistration(registration(ISSUED));
      await trial.close();
      // The store's write took the copy with it.
      expect(await readdir(dir)).not.toContain(BEFORE_TRIAL_FILE);
      const { found, after } = await settle(dir);
      expect(found).toEqual({ kind: 'none' });
      expect(after?.registrationId ?? null).toBe(drop === 'reset' ? null : ISSUED);
    }
  });

  it('puts back a registration the page marked revoked during the trial (a 401 of its own bug)', async () => {
    const dir = await withCopy({ registration: REG, errors: [] });
    const trial = await FileStateStore.open(dir, { log: () => undefined });
    await trial.markRevoked('2026-12-01T00:00:00.000Z');
    await trial.close();
    // A revoke keeps the copy, though it drops the previous generation.
    expect(await readdir(dir)).toContain(BEFORE_TRIAL_FILE);
    const { found, after, events, names } = await settle(dir);
    expect(found.kind).toBe('read');
    expect(after).toEqual(REG);
    expect(events[0]).toMatchObject({ event: 'update_registration_put_back', reason: 'changed' });
    expect(names).not.toContain(BEFORE_TRIAL_FILE);
  });

  it.each([
    ['remove-previous', 'after'],
    ['rename', 'before'],
    ['sync-directory', 'before'],
  ] as const)(
    'keeps the copy when the put-back fails at %s (%s the step), and the next start puts it back',
    async (failAt, failWhen) => {
      const dir = await withCopy({ registration: REG });
      await trialWrites(dir, {});
      const log = captureLog();
      const failing = await FileStateStore.open(dir, {
        log: () => undefined,
        onWriteStep: (step, when) => {
          if (step === failAt && when === failWhen) throw new Error('cut');
        },
      });
      await settleStateCopy({
        stateDir: dir,
        store: failing,
        readCopy: readStateCopy,
        confirmed: false,
        log: log.log,
      });
      await failing.close();
      expect(log.events()).toEqual([
        expect.objectContaining({ event: 'update_state_copy_failed', step: 'put_back' }),
      ]);
      expect(await readdir(dir)).toContain(BEFORE_TRIAL_FILE);
      const { after, names } = await settle(dir);
      expect(after).toEqual(REG);
      expect(names).not.toContain(BEFORE_TRIAL_FILE);
    },
  );

  it('removes a copy it cannot read, and puts nothing back', async () => {
    const dir = await withCopy({ registration: REG });
    await rm(join(dir, BEFORE_TRIAL_FILE));
    await writeFile(join(dir, BEFORE_TRIAL_FILE), 'not a state file');
    await trialWrites(dir, {});
    const { found, after, names } = await settle(dir);
    expect(found).toEqual({ kind: 'unreadable' });
    expect(after).toBeNull();
    expect(names).not.toContain(BEFORE_TRIAL_FILE);
  });

  it("gives a restored release its baseline: the copy's registration and unreadable records", async () => {
    const dir = await withCopy({ registration: REG, clock: { floorMs: 'not a clock' } });
    const { found } = await settle(dir);
    expect(found.kind).toBe('read');
    if (found.kind !== 'read') return;
    expect(baselineOfCopy(found.copy)).toEqual({
      registration: { stored: true, id: REG.registrationId },
      publication: { stored: false },
      alive: 'silent',
      unreadable: ['clock'],
    });
    expect(baselineOfCopy(null)).toBeNull();
  });
});

import type { DeliveryStatusView } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  soundCaseOf,
  soundIsOn,
  soundProvenFrom,
  soundReport,
  soundSavedText,
} from './screenSound.ts';

const T = '2026-12-28T03:00:00.000Z';
const ID = '00000000-0000-4000-8000-000000000001';

/** A paired screen that reports now. */
function view(change: Partial<DeliveryStatusView> = {}): DeliveryStatusView {
  return {
    displayId: ID,
    paired: true,
    registrationId: ID,
    desired: null,
    downloaded: null,
    active: null,
    playerState: 'playing',
    staging: null,
    lastHeartbeatAt: T,
    stale: false,
    staleAfterSeconds: 90,
    errors: [],
    summary: 'in_sync',
    parked: false,
    parkedFrom: null,
    holdFrom: null,
    playerSoftware: null,
    reportedSound: null,
    asOf: T,
    ...change,
  };
}

const ON = { muted: false, volume: 50 };
const MUTED = { muted: true, volume: 50 };
const AT_ZERO = { muted: false, volume: 0 };
/** An editor's page that has changed nothing itself. */
const EDITOR = { provenFrom: null, mayAct: true };

describe('soundIsOn', () => {
  it('counts volume 0 as muted (design section 3)', () => {
    expect(soundIsOn(ON)).toBe(true);
    expect(soundIsOn(MUTED)).toBe(false);
    expect(soundIsOn(AT_ZERO)).toBe(false);
  });
});

describe('soundCaseOf: the first case of the design’s table that fits', () => {
  it.each([
    ['no player', ON, view({ paired: false, reportedSound: null, stale: true }), 'no_player'],
    ['no report yet', ON, view({ lastHeartbeatAt: null, stale: true }), 'no_report'],
    ['stopped, took the setting', ON, view({ stale: true, reportedSound: 'on' }), 'not_reporting'],
    // Muted here is no promise either: the mute may not have reached it.
    ['stopped, muted since', MUTED, view({ stale: true, reportedSound: 'on' }), 'not_reporting'],
    ['stopped, took none', ON, view({ stale: true }), 'not_reporting_silent'],
    ['takes no setting', ON, view(), 'too_old'],
    ['takes no setting, muted', MUTED, view(), 'too_old'],
    ['on, reported muted', ON, view({ reportedSound: 'muted' }), 'waiting'],
    ['muted, reported on', MUTED, view({ reportedSound: 'on' }), 'waiting'],
    ['muted, reported blocked', MUTED, view({ reportedSound: 'blocked' }), 'waiting'],
    ['volume 0, reported on', AT_ZERO, view({ reportedSound: 'on' }), 'waiting'],
    ['volume 0, reported muted', AT_ZERO, view({ reportedSound: 'muted' }), 'muted'],
    ['refused by the browser', ON, view({ reportedSound: 'blocked' }), 'blocked'],
    ['muted, as set', MUTED, view({ reportedSound: 'muted' }), 'muted'],
    ['on, as set', ON, view({ reportedSound: 'on' }), 'on'],
  ] as const)('%s', (_name, sound, status, expected) => {
    expect(soundCaseOf(sound, status, null)).toBe(expected);
  });
});

describe('soundProvenFrom: when a report proves that the player follows a change', () => {
  const change = (sound: typeof ON) => ({ sound, updatedAt: T });
  const at = (seconds: number) => new Date(Date.parse(T) + seconds * 1000).toISOString();
  const caseAt = (seconds: number, reportedSound: 'on' | 'muted', from: number | null) =>
    soundCaseOf(MUTED, view({ reportedSound, lastHeartbeatAt: at(seconds) }), from);

  it('takes the first report after the change that says so, when the one before said otherwise', () => {
    const from = soundProvenFrom(ON, change(MUTED), view({ reportedSound: 'on' }));
    expect(caseAt(5, 'on', from)).toBe('waiting');
    expect(caseAt(15, 'muted', from)).toBe('muted');
  });

  it('never takes a report from before the change', () => {
    const from = soundProvenFrom(ON, change(MUTED), view({ reportedSound: 'on' }));
    expect(caseAt(-1, 'muted', from)).toBe('waiting');
  });

  it('turned on and muted at once: "muted" from before the player heard of either is no proof', () => {
    const from = soundProvenFrom(ON, change(MUTED), view({ reportedSound: 'muted' }));
    // The heartbeat whose reply mutes the player says what it did before that reply.
    expect(caseAt(16, 'muted', from)).toBe('waiting');
    expect(caseAt(18, 'muted', from)).toBe('muted');
    // The same while the last report is not known.
    expect(soundProvenFrom(ON, change(MUTED), null)).toBe(from);
  });

  it('is not asked for when the sound stays on or stays off', () => {
    expect(soundProvenFrom(ON, change({ muted: false, volume: 80 }), view())).toBeNull();
    expect(soundProvenFrom(MUTED, change(AT_ZERO), view())).toBeNull();
    expect(soundProvenFrom(AT_ZERO, change(ON), view())).not.toBeNull();
  });
});

describe('soundReport', () => {
  it('says of every player that takes no setting yet that it plays without sound, whatever is set', () => {
    for (const sound of [ON, MUTED, AT_ZERO]) {
      const report = soundReport(sound, view(), EDITOR);
      expect(report.title).toBe('This player cannot take a sound setting yet');
      expect(report.text).toMatch(/^It plays videos without sound/);
      expect(report.text).toMatch(/starts by itself after a player update\.$/i);
    }
    // Somebody who turned it on must not think that it can be heard.
    expect(soundReport(ON, view(), EDITOR).tone).toBe('warn');
    expect(soundReport(MUTED, view(), EDITOR).tone).toBe('info');
  });

  it('never says that a screen that stopped before it could take a setting may play sound', () => {
    expect(soundReport(ON, view({ stale: true }), EDITOR).text).not.toMatch(/may still play sound/);
    expect(soundReport(ON, view({ stale: true, reportedSound: 'on' }), EDITOR).text).toMatch(
      /may still play sound/,
    );
  });

  it('claims only what the player reports, never that anybody hears it', () => {
    const on = soundReport(ON, view({ reportedSound: 'on' }), EDITOR);
    expect(on.title).toBe('The player reports that sound is on');
    expect(on.text).toMatch(/cannot tell whether anybody hears it\. Check the screen’s speakers/);
    // Who cannot change the sound is told what is true, not what to do.
    const viewer = soundReport(ON, view({ reportedSound: 'on' }), {
      provenFrom: null,
      mayAct: false,
    });
    expect(viewer.text).toBe('TINNOX CMS cannot tell whether anybody hears it.');
  });
});

describe('soundSavedText', () => {
  it('names the setting, and a volume that keeps it silent', () => {
    expect(soundSavedText(ON)).toBe('Sound setting saved: on');
    expect(soundSavedText(MUTED)).toBe('Sound setting saved: muted');
    expect(soundSavedText(AT_ZERO)).toBe('Sound setting saved: on, at volume 0');
  });
});

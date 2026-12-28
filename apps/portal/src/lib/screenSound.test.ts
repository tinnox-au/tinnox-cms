import type { DeliveryStatusView } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { soundCaseOf, soundIsOn, soundReport, soundSavedText } from './screenSound.ts';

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
    expect(soundCaseOf(sound, status)).toBe(expected);
  });
});

describe('soundReport', () => {
  it('says of every player that takes no setting yet that it plays without sound, whatever is set', () => {
    for (const sound of [ON, MUTED, AT_ZERO]) {
      const report = soundReport(sound, view());
      expect(report.title).toBe('This player cannot take a sound setting yet');
      expect(report.text).toMatch(/^It plays videos without sound/);
      expect(report.text).toMatch(/starts by itself after a player update\.$/i);
    }
    // Somebody who turned it on must not think that it can be heard.
    expect(soundReport(ON, view()).tone).toBe('warn');
    expect(soundReport(MUTED, view()).tone).toBe('info');
  });

  it('never says that a screen that stopped before it could take a setting may play sound', () => {
    expect(soundReport(ON, view({ stale: true })).text).not.toMatch(/may still play sound/);
    expect(soundReport(ON, view({ stale: true, reportedSound: 'on' })).text).toMatch(
      /may still play sound/,
    );
  });

  it('claims only what the player reports, never that anybody hears it', () => {
    const on = soundReport(ON, view({ reportedSound: 'on' }));
    expect(on.title).toBe('The player reports that sound is on');
    expect(on.text).toMatch(/cannot tell whether anybody hears it/);
  });
});

describe('soundSavedText', () => {
  it('names the setting, with volume 0 as muted', () => {
    expect(soundSavedText(ON)).toBe('Sound setting saved: on');
    expect(soundSavedText(MUTED)).toBe('Sound setting saved: muted');
    expect(soundSavedText(AT_ZERO)).toBe('Sound setting saved: muted');
  });
});

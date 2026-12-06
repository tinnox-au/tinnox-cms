import { describe, expect, it } from 'vitest';
import { isAlertCode, parseUpdateResult } from './update-result.ts';

describe('parseUpdateResult (design 14.4)', () => {
  it.each([
    ['player-device/0.5.0 r12 f13', { running: 12, code: 'f', sequence: 13 }],
    ['player-device/0.5.0 r12 d13', { running: 12, code: 'd', sequence: 13 }],
    ['player-device/0.5.0 r12 x13', { running: 12, code: 'x', sequence: 13 }],
    ['player-device/0.5.0 r12 i13', { running: 12, code: 'i', sequence: 13 }],
    ['player-device/0.5.0 r12 e13', { running: 12, code: 'e', sequence: 13 }],
    ['player-device/1 r1 f1', { running: 1, code: 'f', sequence: 1 }],
    [
      'player-device/9 r999999999999999 x999999999999999',
      { running: 999999999999999, code: 'x', sequence: 999999999999999 },
    ],
  ])('reads %s', (version, result) => {
    expect(parseUpdateResult(version)).toEqual(result);
  });

  it.each([
    ['null', null],
    ['empty', ''],
    ['no release or result', 'player-device/0.5.0'],
    ['no result', 'player-device/0.5.0 r12'],
    ['no running release', 'player-device/0.5.0 f13'],
    ['a leading zero in the running release', 'player-device/0.5.0 r012 f13'],
    ['a leading zero in the result sequence', 'player-device/0.5.0 r12 f013'],
    ['a zero sequence', 'player-device/0.5.0 r12 f0'],
    ['a 16-digit running release', 'player-device/0.5.0 r1000000000000000 f13'],
    ['a 16-digit result sequence', 'player-device/0.5.0 r12 f1000000000000000'],
    ['no result sequence', 'player-device/0.5.0 r12 f'],
    ['another letter', 'player-device/0.5.0 r12 c13'],
    ['an upper-case letter', 'player-device/0.5.0 r12 F13'],
    ['another prefix', 'player-web/0.5.0 r12 f13'],
    ['a prefix in front', 'x player-device/0.5.0 r12 f13'],
    ['text after', 'player-device/0.5.0 r12 f13 extra'],
    ['text after the digits', 'player-device/0.5.0 r12 f13x'],
    ['a trailing newline', 'player-device/0.5.0 r12 f13\n'],
    ['two spaces', 'player-device/0.5.0  r12 f13'],
    ['an empty version', 'player-device/ r12 f13'],
  ])('raises nothing for %s', (_why, version) => {
    expect(parseUpdateResult(version)).toBeNull();
  });

  it('alerts for f, d and x only', () => {
    expect(['f', 'd', 'x', 'i', 'e'].map((c) => isAlertCode(c as 'f'))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { isAlertCode, parseUpdateResult } from './update-result.ts';

describe('parseUpdateResult (design 14.4 and 17.7)', () => {
  it.each([
    ['player-device/0.5.0 r12 f13', { running: 12, code: 'f', sequence: 13 }],
    ['player-device/0.5.0 r12 d13', { running: 12, code: 'd', sequence: 13 }],
    ['player-device/0.5.0 r12 x13', { running: 12, code: 'x', sequence: 13 }],
    ['player-device/0.5.0 r12 i13', { running: 12, code: 'i', sequence: 13 }],
    ['player-device/0.5.0 r12 e13', { running: 12, code: 'e', sequence: 13 }],
    // A skip (CMS-82): release 14 needs an image feature the display lacks, and 13 runs on.
    ['player-device/0.5.0 r13 n14', { running: 13, code: 'n', sequence: 14 }],
    [
      'player-device/9 r999999999999999 n999999999999999',
      { running: 999999999999999, code: 'n', sequence: 999999999999999 },
    ],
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
    ['an upper-case skip letter', 'player-device/0.5.0 r13 N14'],
    ['a skip with no sequence', 'player-device/0.5.0 r13 n'],
    ['a skip of sequence zero', 'player-device/0.5.0 r13 n0'],
    ['a skip with a feature name after it', 'player-device/0.5.0 r13 n14 fetcher-1'],
    ['two results', 'player-device/0.5.0 r13 f13 n14'],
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

  it('alerts for f, d, x and n only', () => {
    expect(['f', 'd', 'x', 'i', 'e', 'n'].map((c) => isAlertCode(c as 'f'))).toEqual([
      true,
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  it('claims only what the CHECK display_update_alerted_shape takes since the skip migration', async () => {
    // The claim stores `<code><sequence>` in display_update.alerted_result. A letter the CHECK
    // does not take would fail the organisation's whole update-claim transaction at every run.
    // Found by its name, not its number, which is assigned at merge.
    const migrations = new URL('../../../db/migrations/', import.meta.url);
    const file = (await readdir(migrations)).find((n) =>
      n.endsWith('_player_update_skip_alert.sql'),
    );
    if (file === undefined) throw new Error('the skip alert migration is missing');
    const migration = await readFile(new URL(file, migrations), 'utf8');
    const pattern = /alerted_result ~ '(\^\[[a-z]+\]\[1-9\]\[0-9\]\{0,14\}\$)'/.exec(
      migration,
    )?.[1];
    expect(pattern).toBe('^[fdxen][1-9][0-9]{0,14}$');
    const check = new RegExp(pattern ?? '');
    for (const code of ['f', 'd', 'x', 'i', 'e', 'n'] as const) {
      const result = parseUpdateResult(`player-device/0.5.0 r13 ${code}14`);
      if (result === null) throw new Error(`${code} was not parsed`);
      const claim = `${result.code}${result.sequence}`;
      if (isAlertCode(result.code)) expect(check.test(claim), claim).toBe(true);
    }
    expect(check.test(`n${'9'.repeat(15)}`)).toBe(true);
    expect(check.test('i14')).toBe(false);
  });
});

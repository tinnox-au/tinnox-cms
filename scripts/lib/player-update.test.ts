import { termsOfStatement } from '@tinnox/db';
import { describe, expect, it } from 'vitest';
import {
  PLAYER_UPDATE_COMMANDS,
  UsageError,
  parseInvocation,
  playerUpdateStatement,
  type PlayerUpdateCommand,
} from './player-update.ts';

const DISPLAY = '3f9a12c4-1111-4222-8333-444455556666';
const SHA = 'ab'.repeat(32);
const BY = ['--executed-by', 'sam.staff'];

function usage(argv: string[]): string {
  try {
    parseInvocation(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(UsageError);
    return (error as Error).message;
  }
  throw new Error(`accepted: ${argv.join(' ')}`);
}

describe('player-update arguments (design 14.2)', () => {
  it('parses every command', () => {
    expect(
      parseInvocation([
        'release-publish',
        '--product',
        'tinnox-player-linux',
        '--sequence',
        '99999999',
        '--manifest-sha256',
        SHA,
        '--keyset-version',
        '2',
        ...BY,
      ]),
    ).toEqual({
      command: 'release-publish',
      args: {
        product: 'tinnox-player-linux',
        sequence: 99_999_999,
        manifestSha256: SHA,
        keysetVersion: 2,
        executedBy: 'sam.staff',
      },
    });
    expect(
      parseInvocation(['channel-move', '--product', 'p', '--channel', 'pilot', '--none', ...BY]),
    ).toEqual({
      command: 'channel-move',
      args: {
        product: 'p',
        channel: 'pilot',
        sequence: null,
        firstChannel: false,
        keysetVersion: null,
        confirmKeysetRaise: false,
        executedBy: 'sam.staff',
      },
    });
    expect(
      parseInvocation([
        'channel-move',
        '--product',
        'p',
        '--channel',
        'pilot',
        '--sequence',
        '4',
        '--keyset-version',
        '3',
        '--confirm-keyset-raise',
        ...BY,
      ]).args,
    ).toMatchObject({
      sequence: 4,
      firstChannel: false,
      keysetVersion: 3,
      confirmKeysetRaise: true,
    });
    expect(
      parseInvocation([
        'display-assign',
        '--display',
        DISPLAY,
        '--product',
        'p',
        '--channel',
        'c',
        ...BY,
      ]).args,
    ).toEqual({ displayId: DISPLAY, product: 'p', channel: 'c', executedBy: 'sam.staff' });
    expect(
      parseInvocation(['display-pin', '--display', DISPLAY, '--sequence', '1', ...BY]).args,
    ).toEqual({ displayId: DISPLAY, sequence: 1, executedBy: 'sam.staff' });
    expect(parseInvocation(['display-unpin', '--display', DISPLAY, ...BY]).args).toEqual({
      displayId: DISPLAY,
      executedBy: 'sam.staff',
    });
  });

  it('--first-channel confirms a sequence and cannot be used with --none', () => {
    const move = ['channel-move', '--product', 'p', '--channel', 'pilot', '--first-channel', ...BY];
    expect(parseInvocation([...move, '--sequence', '1']).args).toMatchObject({
      sequence: 1,
      firstChannel: true,
      confirmKeysetRaise: false,
    });
    expect(usage([...move, '--none'])).toMatch(/--first-channel requires --sequence/);
  });

  it('refuses every value outside the limits, before anything is read', () => {
    const publish = (product: string, sequence: string, sha: string, keyset: string) => [
      'release-publish',
      '--product',
      product,
      '--sequence',
      sequence,
      '--manifest-sha256',
      sha,
      '--keyset-version',
      keyset,
      ...BY,
    ];
    // A product of 32 or more characters would be a token-shaped run in the audit row.
    expect(usage(publish('a'.repeat(32), '1', SHA, '1'))).toMatch(/--product must be a product/);
    expect(parseInvocation(publish('a'.repeat(31), '1', SHA, '1')).command).toBe('release-publish');
    for (const product of ['', 'Upper', '-dash', 'a_b', 'a/b'])
      expect(usage(publish(product, '1', SHA, '1')), product).toMatch(/--product/);
    for (const sequence of ['0', '-1', '01', '1e3', '1.5', '1000000000000000', ' 1'])
      expect(usage(publish('p', sequence, SHA, '1')), sequence).toMatch(/--sequence/);
    // The contract allows 15 digits; the heartbeat's version string carries two of 8 (RES-117).
    for (const sequence of ['100000000', '999999999999999'])
      expect(usage(publish('p', sequence, SHA, '1')), sequence).toMatch(
        /--sequence must be at most 99999999 \(8 digits\): the heartbeat's 40-character version string/,
      );
    expect(
      usage(['channel-move', '--product', 'p', '--channel', 'c', '--sequence', '100000000', ...BY]),
    ).toMatch(/--sequence must be at most 99999999/);
    expect(usage(['display-pin', '--display', DISPLAY, '--sequence', '100000000', ...BY])).toMatch(
      /--sequence must be at most 99999999/,
    );
    for (const sha of ['AB'.repeat(32), 'ab'.repeat(31), `${'ab'.repeat(32)}0`, 'g'.repeat(64)])
      expect(usage(publish('p', '1', sha, '1')), sha).toMatch(/--manifest-sha256/);
    for (const keyset of ['0', '2147483648', 'x'])
      expect(usage(publish('p', '1', SHA, keyset)), keyset).toMatch(/--keyset-version/);

    const channelMove = (...rest: string[]) => ['channel-move', '--product', 'p', ...rest, ...BY];
    expect(usage(channelMove('--channel', 'c'))).toMatch(/exactly one of --sequence <n> or --none/);
    expect(usage(channelMove('--channel', 'c', '--sequence', '1', '--none'))).toMatch(
      /exactly one/,
    );
    expect(usage(channelMove('--channel', 'a'.repeat(32), '--none'))).toMatch(/--channel must be/);
    expect(usage(channelMove('--channel', 'Pilot', '--none'))).toMatch(/--channel must be/);
    expect(usage(channelMove('--channel', 'c', '--none', '--confirm-keyset-raise'))).toMatch(
      /--confirm-keyset-raise confirms a --keyset-version/,
    );

    expect(
      usage(['display-pin', '--display', DISPLAY.toUpperCase(), '--sequence', '1', ...BY]),
    ).toMatch(/--display must be a lower-case UUID/);
    expect(usage(['display-unpin', '--display', DISPLAY])).toMatch(/--executed-by is required/);
    expect(usage(['display-unpin', '--display', DISPLAY, '--executed-by', 'Sam'])).toMatch(
      /--executed-by must be a staff id/,
    );
    expect(usage(['display-unpin', '--display', DISPLAY, '--sequence', '1', ...BY])).toMatch(
      /Unknown option/,
    );
    expect(usage(['display-unpin', 'extra', '--display', DISPLAY, ...BY])).toMatch(/no positional/);
    expect(usage(['unassign', ...BY])).toMatch(/unknown command/);
  });
});

describe('playerUpdateStatement', () => {
  it('is the one audit action of its row in PLAYER_UPDATE_COMMANDS, for every command', () => {
    for (const [command, row] of Object.entries(PLAYER_UPDATE_COMMANDS)) {
      const statement = termsOfStatement(
        'a test',
        playerUpdateStatement(command as PlayerUpdateCommand),
      );
      expect(statement.stated, command).toEqual({ actions: row.audits });
      expect(row.audits).toHaveLength(1);
      expect(statement.grants).toBeUndefined();
    }
  });

  it('refuses a command that has no row', () => {
    expect(() => playerUpdateStatement('display-unassign' as PlayerUpdateCommand)).toThrow(
      /no player-update command is called display-unassign/,
    );
  });
});

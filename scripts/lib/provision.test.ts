import type * as crypto from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { drawLicenceNumber, settle, termsOfStatement } from '@tinnox/db';
import { withOrg, testOrgId, type Pool } from '@tinnox/db/testing';
import { describe, expect, it, vi } from 'vitest';
import { keycloakDirectory } from './idp.ts';
import { LICENCE_NUMBER_PATTERN, LicenceGrantAuditDetailSchema } from '@tinnox/contracts';
import { endOfSydneyDay, startOfSydneyDay, sydneyDateOf, type LicenceGrant } from '@tinnox/domain';
import {
  READ_ONLY_PROVISION_COMMANDS,
  RefusedError,
  UsageError,
  USAGE,
  dollars,
  parseInvocation,
  reference,
  staffId,
} from './provision-args.ts';
import {
  LICENCE_TERM_MAX_MS,
  licencePeriod,
  plannedEnd,
  trialLatestEnd,
  trialPeriod,
} from './licence-terms.ts';
import { placeOfOffer, refuseMonthBesideGrant } from './licence-offers.ts';
import { trialNotes } from './licence-records.ts';
import {
  OUTCOME_UNKNOWN,
  PROVISION_COMMANDS,
  provisionStatement,
  reportEnd,
  type Result,
} from './provision.ts';

// node:crypto's randomBytes, watched but unchanged: the licence number's default source is pinned.
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof crypto>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

const INVITE = '3f9a12c4-1111-4222-8333-444455556666';
const MEMBER = '0b7e1a2c-aaaa-4bbb-8ccc-dddddddddddd';

function usage(argv: string[]): string {
  try {
    parseInvocation(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(UsageError);
    return (error as Error).message;
  }
  throw new Error(`accepted: ${argv.join(' ')}`);
}

describe('provision-member arguments', () => {
  it('parses every command', () => {
    expect(parseInvocation(['pending', '--executed-by', 'sam.staff'])).toEqual({
      command: 'pending',
      args: { executedBy: 'sam.staff' },
    });
    expect(
      parseInvocation([
        'fulfil',
        INVITE,
        '--username',
        'alex',
        '--confirmed-with',
        'TICKET-12',
        '--executed-by',
        'sam',
      ]),
    ).toEqual({
      command: 'fulfil',
      args: { inviteId: INVITE, username: 'alex', confirmedWith: 'TICKET-12', executedBy: 'sam' },
    });
    expect(
      parseInvocation([
        'org-create',
        '--org-name',
        ' Example Signage ',
        '--timezone',
        'Australia/Sydney',
        '--owner',
        'alex=Alex Example',
        '--owner',
        'kim=Kim Sample',
        '--request-ref',
        'REQ-1',
        '--executed-by',
        'sam',
        '--try-out',
      ]),
    ).toEqual({
      command: 'org-create',
      args: {
        orgName: 'Example Signage',
        timezone: 'Australia/Sydney',
        siteName: 'Main site',
        owners: [
          { username: 'alex', name: 'Alex Example' },
          { username: 'kim', name: 'Kim Sample' },
        ],
        requestRef: 'REQ-1',
        executedBy: 'sam',
        licence: 'try-out',
        contacts: null,
      },
    });
    expect(
      parseInvocation([
        'set-name',
        '--membership',
        MEMBER,
        '--name',
        'Alex Example',
        '--request-ref',
        'REQ-2',
        '--executed-by',
        'sam',
      ]).args,
    ).toEqual({
      target: { membershipId: MEMBER },
      name: 'Alex Example',
      requestRef: 'REQ-2',
      executedBy: 'sam',
    });
    expect(
      parseInvocation([
        'mfa-reset',
        '--username',
        'alex',
        '--request-ref',
        'REQ-3',
        '--executed-by',
        'sam',
      ]).args,
    ).toEqual({ username: 'alex', requestRef: 'REQ-3', executedBy: 'sam', confirmedWith: null });
    const approval = ['--request-ref', 'REQ-4', '--executed-by', 'sam', '--approved-by', 'lee'];
    expect(parseInvocation(['restore-owner', ...approval, '--promote', MEMBER]).args).toEqual({
      requestRef: 'REQ-4',
      executedBy: 'sam',
      approvedBy: 'lee',
      usedRecently: [],
      mode: 'promote',
      membershipId: MEMBER,
    });
    const used = (...ids: string[]) => [
      'restore-owner',
      ...approval,
      '--promote',
      MEMBER,
      ...ids.flatMap((id) => ['--used-recently', id]),
    ];
    // One person named twice is one person.
    expect(parseInvocation(used(INVITE, MEMBER, INVITE)).args).toMatchObject({
      mode: 'promote',
      usedRecently: [INVITE, MEMBER],
    });
    expect(usage(used('alex'))).toBe('--used-recently must be a lower-case UUID');
    expect(usage([...used(), '--used-recently'])).toMatch(/--used-recently <value>/);
    expect(USAGE).toContain('[--used-recently <membershipId> ...]');
    expect(
      parseInvocation([
        'restore-owner',
        ...approval,
        '--successor',
        'kim=Kim Sample',
        '--replaces',
        MEMBER,
        '--replaces',
        INVITE,
      ]).args,
    ).toEqual({
      requestRef: 'REQ-4',
      executedBy: 'sam',
      approvedBy: 'lee',
      usedRecently: [],
      mode: 'successor',
      successor: { username: 'kim', name: 'Kim Sample' },
      replaces: [MEMBER, INVITE],
    });
  });

  it('refuses a staff id that is not a plain id', () => {
    for (const id of ['sam@example.com', 'sam staff', 'Sam', 's', '1sam', 'x'.repeat(41)]) {
      expect(usage(['pending', '--executed-by', id])).toMatch(/--executed-by/);
    }
    expect(usage(['pending'])).toBe('--executed-by is required');
  });

  it('refuses a reference with an "@" or a space, or over 64 characters', () => {
    const base = ['mfa-reset', '--username', 'alex', '--executed-by', 'sam', '--request-ref'];
    expect(parseInvocation([...base, 'ticket:42/a_b.c-d']).command).toBe('mfa-reset');
    for (const ref of ['alex@example.com', 'REQ 1', 'R'.repeat(65), '']) {
      expect(usage([...base, ref])).toMatch(/--request-ref/);
    }
    expect(
      usage([...base.slice(0, -1), '--request-ref', 'REQ-1', '--confirmed-with', 'a b']),
    ).toMatch(/--confirmed-with/);
    const fulfil = ['fulfil', INVITE, '--username', 'alex', '--executed-by', 'sam'];
    expect(usage([...base, 'PO#17'])).toBe(
      '--request-ref must be the quote, order or ticket number, up to 64 letters, digits and . _ : / - (no spaces, no @); not a web address',
    );
    expect(usage([...fulfil, '--confirmed-with', 'alex@example.com'])).toBe(
      '--confirmed-with must be the ticket or reply number, up to 64 letters, digits and . _ : / - (no spaces, no @); not a web address',
    );
    expect(USAGE).toContain(
      'References: a quote, order, ticket or reply number, 1 to 64 letters, digits and . _ : / - ; not a web address.',
    );
  });

  it('takes exactly the references and the staff ids that a licence audit row allows', () => {
    const { requestRef, executedBy } = LicenceGrantAuditDetailSchema.shape;
    const takes = (parser: typeof reference, value: string): boolean => {
      try {
        return parser(value, '--option') === value;
      } catch {
        return false;
      }
    };
    const printable = Array.from({ length: 95 }, (_, n) => String.fromCharCode(0x20 + n));
    for (const value of [
      ...printable.flatMap((c) => [c, `a${c}`]),
      'a'.repeat(40),
      'a'.repeat(41),
    ]) {
      expect(takes(staffId, value), value).toBe(executedBy.safeParse(value).success);
    }
    for (const value of [...printable, '', 'R'.repeat(64), 'R'.repeat(65)]) {
      expect(takes(reference, value), value).toBe(requestRef.safeParse(value).success);
    }
  });

  it('refuses a name the API would refuse', () => {
    const base = ['set-name', '--username', 'alex', '--request-ref', 'R', '--executed-by', 'sam'];
    for (const name of ['', '   ', 'x'.repeat(121), 'Alex\u0007', 'Alex\u202eExample']) {
      expect(usage([...base, '--name', name])).toMatch(/--name/);
    }
    expect(usage(['set-name', '--membership', MEMBER, ...base.slice(1), '--name', 'A'])).toMatch(
      /exactly one/,
    );
  });

  it('refuses equal --executed-by and --approved-by', () => {
    expect(
      usage([
        'restore-owner',
        '--request-ref',
        'REQ-4',
        '--executed-by',
        'sam',
        '--approved-by',
        'sam',
        '--promote',
        MEMBER,
      ]),
    ).toMatch(/second person/);
  });

  it('refuses an unknown command, an unknown option and a misplaced one', () => {
    expect(usage([])).toBe('name a command');
    expect(usage(['delete-everything', '--executed-by', 'sam'])).toMatch(/unknown command/);
    expect(usage(['--executed-by', 'sam'])).toMatch(/unknown command/);
    expect(usage(['pending', '--executed-by', 'sam', '--force'])).toMatch(/--force/);
    // --approved-by belongs to restore-owner only.
    expect(usage(['pending', '--executed-by', 'sam', '--approved-by', 'lee'])).toMatch(
      /--approved-by/,
    );
    expect(usage(['pending', 'extra', '--executed-by', 'sam'])).toMatch(/positional/);
  });

  it('checks ids, owners, time zones and the restore-owner modes', () => {
    const fulfil = ['--username', 'alex', '--confirmed-with', 'T', '--executed-by', 'sam'];
    expect(usage(['fulfil', ...fulfil])).toMatch(/one invite id/);
    expect(usage(['fulfil', INVITE.toUpperCase(), ...fulfil])).toMatch(/lower-case UUID/);
    const org = ['org-create', '--org-name', 'Org', '--request-ref', 'R', '--executed-by', 'sam'];
    expect(usage([...org, '--timezone', 'Australia/Sydney'])).toMatch(/one or two --owner/);
    expect(usage([...org, '--timezone', 'Mars/Olympus', '--owner', 'a=A'])).toMatch(/--timezone/);
    expect(usage([...org, '--timezone', 'UTC', '--owner', 'alex'])).toMatch(/<username>=<name>/);
    const three = ['--owner', 'a=A', '--owner', 'b=B', '--owner', 'c=C'];
    expect(usage([...org, '--timezone', 'UTC', ...three])).toMatch(/one or two/);
    expect(usage([...org, '--timezone', 'UTC', '--owner', 'a=A', '--owner', 'A=B'])).toMatch(
      /usernames/,
    );
    expect(usage([...org, '--timezone', 'UTC', '--owner', 'a=Kim', '--owner', 'b=KIM'])).toMatch(
      /names/,
    );
    const approval = ['--request-ref', 'R', '--executed-by', 'sam', '--approved-by', 'lee'];
    expect(usage(['restore-owner', ...approval])).toMatch(/either --promote/);
    expect(
      usage(['restore-owner', ...approval, '--promote', MEMBER, '--replaces', MEMBER]),
    ).toMatch(/either --promote/);
    expect(usage(['restore-owner', ...approval, '--successor', 'kim=Kim'])).toMatch(
      /either --promote/,
    );
    expect(
      usage(['restore-owner', ...approval, '--promote', MEMBER, '--successor', 'kim=Kim']),
    ).toMatch(/either --promote/);
    const successor = ['restore-owner', ...approval, '--successor', 'kim=Kim'];
    expect(usage([...successor, '--replaces', MEMBER, '--replaces', 'kim'])).toMatch(
      /--replaces must be a lower-case UUID/,
    );
    expect(usage([...successor, '--replaces', MEMBER, '--replaces', MEMBER])).toBe(
      `--replaces names ${MEMBER} twice`,
    );
  });

  it('takes UTC or a name with a slash as the time zone, never a short name or an Etc/ name', () => {
    const org = ['org-create', '--org-name', 'Org', ...OWNER, '--try-out', '--timezone'];
    for (const zone of ['UTC', 'Australia/Lord_Howe', 'America/Argentina/Buenos_Aires']) {
      expect(parseInvocation([...org, zone]).args).toMatchObject({ timezone: zone });
    }
    // Each is a zone Intl knows, hours from what an Australian reads in it, or UTC's other names.
    for (const zone of ['EST', 'CST', 'ACT', 'Etc/GMT+10', 'etc/gmt+10', 'Etc/UTC', 'GMT', 'utc']) {
      expect(() => new Intl.DateTimeFormat('en-AU', { timeZone: zone }), zone).not.toThrow();
      expect(usage([...org, zone]), zone).toBe(
        '--timezone must be UTC or a name from the IANA time zone list, such as Australia/Sydney or Australia/Brisbane; many towns are not on it. Short names and Etc/ names are refused: EST, for example, is 5 hours behind UTC',
      );
    }
    for (const zone of [
      'Mars/Olympus',
      'Australia/Cairns',
      'Australia/',
      '/Sydney',
      'Australia/Sydney ',
      '',
    ]) {
      expect(usage([...org, zone]), zone).toMatch(
        /^--timezone must be UTC or a name from the IANA time zone list/,
      );
    }
  });

  it('takes the name of the first site from --site-name', () => {
    expect(
      parseInvocation([...ORG_CREATE, '--try-out', '--site-name', 'Depot']).args,
    ).toMatchObject({ siteName: 'Depot' });
  });
});

describe('a username that is an e-mail address', () => {
  // Against a Cognito user pool the username is the person's address (scripts/lib/idp.ts).
  const mfaReset = (username: string) =>
    parseInvocation([
      'mfa-reset',
      '--username',
      username,
      '--request-ref',
      'R-1',
      '--executed-by',
      'sam',
    ]);

  it('is accepted in the forms an invite can carry', () => {
    for (const address of [
      'alex@example.com',
      "o'brien@firm.example",
      '_ops@firm.example',
      'a&b+tag@sub.firm.example',
    ]) {
      expect(() => mfaReset(address)).not.toThrow();
    }
  });

  it('is refused with a space, a control character or an "="', () => {
    for (const address of ['a b@firm.example', 'a\u0007b@firm.example', 'a=b@firm.example']) {
      expect(() => mfaReset(address)).toThrow(UsageError);
    }
  });
});

describe('the identity-provider reader', () => {
  const options = { clientId: 'tinnox-provisioning', clientSecret: 'reader-secret' };

  it('reads exactly one account by username with a client_credentials token', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fake: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push({ url, init });
      return Promise.resolve(
        url.endsWith('/token')
          ? Response.json({ access_token: 'reader-token' })
          : Response.json([
              { id: 'sub-alex', username: 'alex', email: 'alex@example.com', enabled: true },
              { id: 'sub-alexis', username: 'alexis', email: 'alexis@example.com', enabled: false },
            ]),
      );
    };
    const idp = keycloakDirectory({
      ...options,
      issuer: 'http://localhost:8080/realms/tinnox-dev',
      fetch: fake,
    });
    expect(await idp.findByUsername('Alex')).toEqual({
      subject: 'sub-alex',
      email: 'alex@example.com',
      enabled: true,
    });
    expect(calls.map((call) => call.url)).toEqual([
      'http://localhost:8080/realms/tinnox-dev/protocol/openid-connect/token',
      'http://localhost:8080/admin/realms/tinnox-dev/users?username=Alex&exact=true',
    ]);
    expect(new Headers(calls[1]?.init?.headers).get('authorization')).toBe('Bearer reader-token');
    // The search answers prefixes too; only an exact username counts.
    expect(await idp.findByUsername('ale')).toBeNull();
  });

  it('refuses an issuer that would send the secret in clear text to another machine', () => {
    expect(() =>
      keycloakDirectory({ ...options, issuer: 'http://idp.example.com/realms/tinnox' }),
    ).toThrow(/https/);
    expect(() => keycloakDirectory({ ...options, issuer: 'https://idp.example.com/' })).toThrow(
      /realm URL/,
    );
  });
});

// Adoption plan step 20 (review): a provisioning change is held to its row, never to a statement
// the command wrote in place.
describe('the audit statement of a provisioning command', () => {
  it('is the audits of its row in PROVISION_COMMANDS, for every command', () => {
    for (const [command, row] of Object.entries(PROVISION_COMMANDS)) {
      const statement = termsOfStatement(
        'a test',
        provisionStatement(command as keyof typeof PROVISION_COMMANDS),
      );
      expect(statement.stated, command).toEqual({ actions: row.audits });
      expect(statement.statedIn).toBe(
        `the audits of ${command} in PROVISION_COMMANDS (scripts/lib/provision.ts)`,
      );
      expect(statement.grants).toBeUndefined();
    }
  });

  it('refuses a command that has no row', () => {
    expect(() => provisionStatement('org-delete' as never)).toThrow(
      'no provisioning command is called org-delete: a command gets its row in PROVISION_COMMANDS (scripts/lib/provision.ts) with the audit actions it writes, and each its case in tests/integration/provision-member.test.ts',
    );
  });
});

// The CLI prints and exits by how the command's one transaction ended (adoption plan step 27,
// SCX-03): scripts/provision-member.ts hands settle(runInvocation(...)) to reportEnd.
describe('what the CLI reports for how a command ended (step 27)', () => {
  function terminal() {
    const out: string[] = [];
    const err: unknown[] = [];
    return {
      out,
      err,
      log: (line: string) => out.push(line),
      error: (line: unknown) => err.push(line),
    };
  }
  const DONE: Result = { lines: ['invite fulfilled', 'member 0b7e1a2c'] };

  it('committed: prints the lines and exits 0', async () => {
    const t = terminal();
    expect(reportEnd(await settle(Promise.resolve(DONE)), t)).toBe(0);
    expect(t.out).toEqual(DONE.lines);
    expect(t.err).toEqual([]);
  });

  it('rolled back: says refused, or the failure, and exits 1', async () => {
    const refused = terminal();
    const refusal = Promise.reject<Result>(new RefusedError('this invite was cancelled'));
    expect(reportEnd(await settle(refusal), refused)).toBe(1);
    expect(refused.err).toEqual(['refused: this invite was cancelled']);
    expect(refused.out).toEqual([]);

    const failed = terminal();
    const failure = Promise.reject<Result>(new Error('connect ECONNREFUSED'));
    expect(reportEnd(await settle(failure), failed)).toBe(1);
    expect(failed.err).toEqual([
      'connect ECONNREFUSED',
      'Nothing was written. Running it again is safe.',
    ]);
  });

  it('unknown: says so with exit 1, never as a refusal or a failure that invites a second run', async () => {
    // A transaction whose COMMIT is sent and answered with a lost connection.
    const pool = {
      connect: () =>
        Promise.resolve({
          on: () => undefined,
          removeListener: () => undefined,
          release: () => undefined,
          query: (text: string) =>
            text === 'COMMIT'
              ? Promise.reject(new Error('Connection terminated unexpectedly'))
              : Promise.resolve({ rows: [] }),
        }),
    } as unknown as Pool;
    const ended = await settle(
      withOrg(pool, testOrgId('00000000-0000-4000-8000-000000000001'), () => Promise.resolve(DONE)),
    );
    expect(ended.end).toBe('unknown');
    const t = terminal();
    expect(reportEnd(ended, t)).toBe(1);
    expect(t.err).toEqual([OUTCOME_UNKNOWN]);
    expect(OUTCOME_UNKNOWN).toBe(
      'outcome unknown: read the audit log, or run `pending` or `licence-list --org <id>`, before running again; licence-grant, licence-end, licence-contact, licence-offer, licence-offer-withdraw and licence-customer may be run again unchanged (a repeat that finds its change made writes nothing)',
    );
    // The lines of a command that may not have been applied are not printed as done.
    expect(t.out).toEqual([]);
  });
});

// Staff-approved licences (docs/licence-phase-1-build-spec.md sections 4.3, 4.4 and 5; approvals
// 8 to 13 of section 10).
const ORG = '7c1d2e3f-4a5b-4c6d-8e7f-901234567890';
const GRANT = [
  'licence-grant',
  '--org',
  ORG,
  '--org-name',
  'Example Signage',
  '--plan',
  'professional',
  '--screens',
  '120',
  '--until',
  '2028-06-30',
  '--reason',
  'contract',
  '--request-ref',
  'Q-2027-001',
  '--executed-by',
  'sam',
];
const OWNER = ['--owner', 'alex=Alex Example', '--request-ref', 'REQ-1', '--executed-by', 'sam'];
const ORG_CREATE = ['org-create', '--org-name', 'Org', '--timezone', 'UTC', ...OWNER];
const LICENCE = [
  '--plan',
  'essential',
  '--screens',
  '5',
  '--until',
  '2027-12-31',
  '--reason',
  'pilot',
];
/** The licence contact every licence is recorded with (licence e-mail design section 3.1). */
const CONTACT = ['--contact', 'licences@example.com', '--confirmed-with', 'T-9'];
const END = [
  'licence-end',
  '--org',
  ORG,
  '--org-name',
  'Example Signage',
  '--licence',
  'TNX-7K3M-9QWZ',
  '--request-ref',
  'Q-2027-002',
  '--executed-by',
  'sam',
];

/** `argv` without the option `name` and its value. */
function without(argv: readonly string[], name: string): string[] {
  const at = argv.indexOf(name);
  return at < 0 ? [...argv] : [...argv.slice(0, at), ...argv.slice(at + 2)];
}

/** `argv` with the value of `name` replaced. */
function withValue(argv: readonly string[], name: string, value: string): string[] {
  const at = argv.indexOf(name);
  return [...argv.slice(0, at + 1), value, ...argv.slice(at + 2)];
}

function refusal(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(RefusedError);
    return (error as Error).message;
  }
  throw new Error('not refused');
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** 2027-01-15 14:00 in Sydney (daylight time). */
const NOW = Date.parse('2027-01-15T03:00:00.000Z');

describe('the licence commands: arguments', () => {
  it('parses licence-grant, with and without --from', () => {
    expect(parseInvocation(GRANT)).toEqual({
      command: 'licence-grant',
      args: {
        orgId: ORG,
        orgName: 'Example Signage',
        plan: 'professional',
        screens: 120,
        from: null,
        until: '2028-06-30',
        reason: 'contract',
        requestRef: 'Q-2027-001',
        executedBy: 'sam',
        contacts: null,
      },
    });
    expect(parseInvocation([...GRANT, '--from', '2027-07-01']).args).toMatchObject({
      from: '2027-07-01',
    });
  });

  it('takes --org-name exactly as typed: no trimming, so it is compared with the stored name as is', () => {
    expect(
      parseInvocation(withValue(GRANT, '--org-name', ' Example  Signage ')).args,
    ).toMatchObject({
      orgName: ' Example  Signage ',
    });
    expect(usage(withValue(GRANT, '--org-name', ''))).toMatch(/--org-name/);
  });

  it('parses each form of licence-end, and licence-list', () => {
    expect(parseInvocation([...END, '--until', '2028-12-31'])).toEqual({
      command: 'licence-end',
      args: {
        orgId: ORG,
        orgName: 'Example Signage',
        licenceNumber: 'TNX-7K3M-9QWZ',
        end: { how: 'until', until: '2028-12-31' },
        requestRef: 'Q-2027-002',
        executedBy: 'sam',
      },
    });
    expect(parseInvocation([...END, '--now']).args).toMatchObject({ end: { how: 'now' } });
    expect(parseInvocation([...END, '--void']).args).toMatchObject({ end: { how: 'void' } });
    expect(parseInvocation(['licence-list', '--org', ORG])).toEqual({
      command: 'licence-list',
      args: { orgId: ORG },
    });
  });

  it('refuses every missing option', () => {
    for (const option of [
      '--org',
      '--org-name',
      '--plan',
      '--screens',
      '--until',
      '--reason',
      '--request-ref',
      '--executed-by',
    ]) {
      expect(usage(without(GRANT, option)), option).toBe(`${option} is required`);
    }
    for (const option of ['--org', '--org-name', '--licence', '--request-ref', '--executed-by']) {
      expect(usage([...without(END, option), '--now']), option).toBe(`${option} is required`);
    }
    expect(usage(['licence-list'])).toBe('--org is required');
  });

  it('refuses a request reference that is an e-mail address or holds a space, in every command that records one', () => {
    const by = ['--request-ref', 'REQ-1', '--executed-by', 'sam'];
    for (const argv of [
      GRANT,
      [...END, '--now'],
      [...ORG_CREATE, '--try-out'],
      ['set-name', '--username', 'alex', '--name', 'Alex Example', ...by],
      ['mfa-reset', '--username', 'alex', ...by],
      ['restore-owner', '--promote', MEMBER, '--approved-by', 'lee', ...by],
      CONTACT_SET,
      OFFER,
      OFFER_WITHDRAW,
      LINK_CUSTOMER,
    ]) {
      expect(parseInvocation(argv).command).toBe(argv[0]);
      for (const ref of ['alex@example.com', 'REQ 1']) {
        expect(usage(withValue(argv, '--request-ref', ref)), argv[0]).toMatch(
          /--request-ref must be the quote, order or ticket number/,
        );
      }
    }
  });

  it('refuses an option given twice, even with the same value', () => {
    expect(usage([...GRANT, '--plan', 'professional'])).toBe('--plan is given more than once');
    expect(usage([...GRANT, '--from', '2027-07-01', '--from', '2027-07-02'])).toBe(
      '--from is given more than once',
    );
    expect(usage([...ORG_CREATE, '--try-out', '--try-out'])).toBe(
      '--try-out is given more than once',
    );
    expect(usage([...END, '--now', '--now'])).toBe('--now is given more than once');
    expect(usage(['licence-list', '--org', ORG, '--org', ORG])).toBe(
      '--org is given more than once',
    );
    expect(usage([...OFFER, '--amount', '1.00'])).toBe('--amount is given more than once');
    expect(usage([...OFFER, '--adds-screens', '--adds-screens'])).toBe(
      '--adds-screens is given more than once',
    );
    // --owner is the one option that may repeat.
    expect(
      parseInvocation([...ORG_CREATE, '--owner', 'kim=Kim Sample', '--try-out']).args,
    ).toMatchObject({ owners: [{ username: 'alex' }, { username: 'kim' }] });
  });

  it('org-create takes exactly one of --try-out and the first licence (approval 13)', () => {
    expect(parseInvocation([...ORG_CREATE, '--try-out']).args).toMatchObject({
      licence: 'try-out',
    });
    expect(
      parseInvocation([...ORG_CREATE, ...LICENCE, ...CONTACT, '--from', '2027-02-01']).args,
    ).toMatchObject({
      licence: {
        plan: 'essential',
        screens: 5,
        from: '2027-02-01',
        until: '2027-12-31',
        reason: 'pilot',
      },
    });
    expect(usage(ORG_CREATE)).toMatch(/give --try-out .* or its first licence/);
    expect(usage([...ORG_CREATE, '--try-out', ...LICENCE])).toMatch(/not more than one/);
    // Any one licence option is the licence form: the rest are then required.
    expect(usage([...ORG_CREATE, '--try-out', '--from', '2027-02-01'])).toMatch(
      /not more than one/,
    );
    expect(usage([...ORG_CREATE, '--plan', 'essential'])).toBe('--screens is required');
    expect(usage([...ORG_CREATE, '--try-out=yes'])).toMatch(/--try-out/);
  });

  it('refuses a plan or a reason outside the closed lists', () => {
    for (const plan of ['Professional', 'enterprise', '', 'essential ']) {
      expect(usage(withValue(GRANT, '--plan', plan)), plan).toBe(
        '--plan must be one of essential, professional, custom',
      );
    }
    for (const reason of ['Contract', 'hardware-included', '']) {
      expect(usage(withValue(GRANT, '--reason', reason)), reason).toBe(
        '--reason must be one of contract, pilot, demo, hardware_included, staff_exception',
      );
    }
    // 'trial' is a reason since 0029, but only --trial gives it (docs/licence-trials-design.md 3.8).
    expect(usage(withValue(GRANT, '--reason', 'trial'))).toBe(
      "--reason trial is not taken: a trial is granted with --trial 7 or --trial 30, so it gets the trial's rules",
    );
    // 'payment' is one since 0043, but only a paid invoice gives it (docs/licence-stripe-design.md 4.4).
    expect(usage(withValue(GRANT, '--reason', 'payment'))).toBe(
      '--reason payment is not taken: only a paid Stripe invoice writes a licence with that reason',
    );
  });

  it('takes every other reason, and names no other in the usage', () => {
    const reasons = ['contract', 'pilot', 'demo', 'hardware_included', 'staff_exception'];
    for (const reason of reasons) {
      expect(parseInvocation(withValue(GRANT, '--reason', reason)).args, reason).toMatchObject({
        reason,
      });
    }
    expect(USAGE).toContain(`--reason ${reasons.join(', ')};`);
  });

  it('takes 1 to 10000 screens in plain digits, and nothing else', () => {
    for (const [value, count] of [
      ['1', 1],
      ['10000', 10000],
      ['37', 37],
    ] as const) {
      expect(parseInvocation(withValue(GRANT, '--screens', value)).args).toMatchObject({
        screens: count,
      });
    }
    for (const value of ['0', '10001', '1.5', '1e3', ' 5', '5 ', '+5', '05', '0x10', '', '99999']) {
      expect(usage(withValue(GRANT, '--screens', value)), value).toBe(
        '--screens must be a whole number from 1 to 10000, written in digits',
      );
    }
    // A leading dash is read as a missing value; refused all the same.
    expect(usage(withValue(GRANT, '--screens', '-1'))).toMatch(/--screens/);
  });

  it('takes a staff date only as a real calendar day YYYY-MM-DD', () => {
    for (const value of [
      '2027-02-30',
      '2027-13-01',
      '2027-2-3',
      '27-02-03',
      '2027-02-28T00:00',
      '2027/02/28',
      ' 2027-02-28',
      '',
    ]) {
      expect(usage(withValue(GRANT, '--until', value)), value).toBe(
        '--until must be a real calendar day written YYYY-MM-DD',
      );
      expect(usage([...GRANT, '--from', value]), value).toBe(
        '--from must be a real calendar day written YYYY-MM-DD',
      );
    }
    expect(usage([...END, '--until', '2028-02-30'])).toBe(
      '--until must be a real calendar day written YYYY-MM-DD',
    );
    expect(parseInvocation(withValue(GRANT, '--until', '2028-02-29')).args).toMatchObject({
      until: '2028-02-29',
    });
  });

  it('licence-end takes exactly one of --until, --now and --void', () => {
    for (const extra of [
      [],
      ['--now', '--void'],
      ['--until', '2028-01-01', '--now'],
      ['--until', '2028-01-01', '--void'],
    ]) {
      expect(usage([...END, ...extra]), extra.join(' ')).toBe(
        'give exactly one of --until <date>, --now or --void',
      );
    }
    expect(usage([...END, '--void=1'])).toMatch(/--void/);
  });

  it('takes a licence number only in its own shape, and an organisation id only as a UUID', () => {
    for (const number of [
      'tnx-7k3m-9qwz',
      'TNX-7K3M-9QWI',
      'TNX-7K3M9QWZ',
      'TNX-7K3M-9QWZ-',
      '7K3M-9QWZ',
    ]) {
      expect(usage([...withValue(END, '--licence', number), '--now']), number).toMatch(
        /--licence must be a licence number/,
      );
    }
    expect(usage(withValue(GRANT, '--org', ORG.toUpperCase()))).toMatch(
      /--org must be a lower-case UUID/,
    );
    expect(usage(['licence-list', '--org', 'Example'])).toMatch(/--org must be a lower-case UUID/);
  });

  it('licence-list takes --org alone: no staff id, reference or licence option', () => {
    expect(usage(['licence-list', '--org', ORG, '--executed-by', 'sam'])).toMatch(/--executed-by/);
    expect(usage(['licence-list', '--org', ORG, '--plan', 'essential'])).toMatch(/--plan/);
    expect(usage(['licence-list', ORG])).toMatch(/positional/);
  });

  it('says "licence" and "licence number" in its usage, never "key" (approval 20)', () => {
    expect(USAGE).toMatch(/licence-grant/);
    expect(USAGE).toMatch(/licence number/);
    expect(USAGE).not.toMatch(/\bkey\b/i);
    expect(OUTCOME_UNKNOWN).not.toMatch(/\bkey\b/i);
  });
});

/** licence-grant of a 30-day trial of 3 screens. */
const TRIAL_GRANT = [
  ...without(without(withValue(GRANT, '--screens', '3'), '--until'), '--reason'),
  '--trial',
  '30',
];

describe('a trial: arguments (docs/licence-trials-design.md section 3.8)', () => {
  it('takes --trial 7 or 30 with --plan and --screens, in licence-grant and org-create', () => {
    expect(parseInvocation(TRIAL_GRANT).args).toEqual({
      orgId: ORG,
      orgName: 'Example Signage',
      plan: 'professional',
      screens: 3,
      trial: 30,
      requestRef: 'Q-2027-001',
      executedBy: 'sam',
      contacts: null,
    });
    expect(parseInvocation(withValue(TRIAL_GRANT, '--trial', '7')).args).toMatchObject({
      trial: 7,
    });
    const created = parseInvocation([
      ...ORG_CREATE,
      '--trial',
      '7',
      '--plan',
      'essential',
      '--screens',
      '2',
      ...CONTACT,
    ]);
    expect(created.command === 'org-create' && created.args.licence).toEqual({
      plan: 'essential',
      screens: 2,
      trial: 7,
    });
  });

  it('refuses --until, --from and --reason beside --trial: a trial gets its own rules', () => {
    for (const extra of [
      ['--until', '2027-02-14'],
      ['--from', '2027-02-01'],
      ['--reason', 'pilot'],
    ]) {
      expect(usage([...TRIAL_GRANT, ...extra]), extra[0]).toBe(
        `--trial takes no ${extra[0] ?? ''}: a trial starts now, its reason is trial, and its last day follows from the number`,
      );
    }
  });

  it('takes no length but 7 and 30', () => {
    for (const value of ['14', '1', '31', '07', '7.0', '30d', '']) {
      expect(usage(withValue(TRIAL_GRANT, '--trial', value)), value).toBe(
        '--trial must be 7 or 30 (days)',
      );
    }
  });

  it('[B26.7] gives 1 to 5 screens, and refuses 6 with the reason', () => {
    expect(parseInvocation(withValue(TRIAL_GRANT, '--screens', '5')).args).toMatchObject({
      screens: 5,
    });
    expect(usage(withValue(TRIAL_GRANT, '--screens', '6'))).toBe(
      'a trial gives 1 to 5 screens, not 6: a larger evaluation is a licence with --reason pilot',
    );
    expect(usage(withValue(TRIAL_GRANT, '--screens', '0'))).toBe(
      '--screens must be a whole number from 1 to 10000, written in digits',
    );
    expect(usage(without(TRIAL_GRANT, '--plan'))).toBe('--plan is required');
  });

  it('org-create takes exactly one of --try-out, a trial and a licence', () => {
    const trial = ['--trial', '7', '--plan', 'essential', '--screens', '2'];
    expect(usage([...ORG_CREATE, '--try-out', ...trial])).toMatch(/not more than one/);
    expect(usage([...ORG_CREATE, ...trial, '--until', '2027-12-31'])).toMatch(
      /--trial takes no --until/,
    );
    expect(usage(ORG_CREATE)).toMatch(/--try-out .*a trial \(--trial 7\|30/);
  });

  it('says in the usage when a licence without --from starts during a trial', () => {
    expect(USAGE.replace(/\n/g, ' ')).toContain(
      "--from starts at its first instant (without --from, now, or the day after a running trial's last day; never before today)",
    );
  });

  it('names --trial in the usage', () => {
    expect(USAGE).toMatch(/--trial 7\|30/);
    expect(USAGE).toMatch(/1 to 5 screens, one per\norganisation, only while it is in try-out/);
  });
});

/** licence-contact with a list of two. */
const CONTACT_SET = [
  'licence-contact',
  '--org',
  ORG,
  '--org-name',
  'Example Signage',
  '--set',
  'Ops@Example.com,billing@example.com',
  '--request-ref',
  'Q-2027-003',
  '--confirmed-with',
  'T-9',
  '--executed-by',
  'sam',
];

describe('licence contacts: arguments (docs/licence-email-phase-design.md section 3.1)', () => {
  it('licence-contact takes the list as alert addresses are taken: trimmed and lower-cased', () => {
    expect(parseInvocation(CONTACT_SET)).toEqual({
      command: 'licence-contact',
      args: {
        orgId: ORG,
        orgName: 'Example Signage',
        emails: ['ops@example.com', 'billing@example.com'],
        removedOnRequest: false,
        requestRef: 'Q-2027-003',
        confirmedWith: 'T-9',
        executedBy: 'sam',
      },
    });
    expect(
      parseInvocation(withValue(CONTACT_SET, '--set', ' ops@example.com ')).args,
    ).toMatchObject({ emails: ['ops@example.com'] });
  });

  it('takes 1 to 5 addresses, and none only with --removed-on-request, which takes none', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((n) => `${n}@example.com`);
    expect(parseInvocation(withValue(CONTACT_SET, '--set', five.join(','))).args).toMatchObject({
      emails: five,
    });
    expect(usage(withValue(CONTACT_SET, '--set', [...five, 'f@example.com'].join(',')))).toBe(
      '--set names 6 addresses: an organisation has 1 to 5 licence contacts',
    );
    expect(usage(withValue(CONTACT_SET, '--set', ''))).toMatch(
      /^--set names no address: .* --set "" --removed-on-request$/,
    );
    expect(
      parseInvocation([...withValue(CONTACT_SET, '--set', ''), '--removed-on-request']).args,
    ).toMatchObject({ emails: [], removedOnRequest: true });
    expect(usage([...CONTACT_SET, '--removed-on-request'])).toBe(
      '--removed-on-request goes only with --set "": it removes the last licence contact',
    );
  });

  it('refuses an address an alert address could not be, and one address twice', () => {
    for (const bad of [
      'not-an-address',
      'Ops <ops@example.com>',
      'ops@example.com;billing@example.com',
      '"ops"@example.com',
      'ops@example.com,',
      'a@b',
    ]) {
      expect(usage(withValue(CONTACT_SET, '--set', bad)), bad).toMatch(/^--set, address \d: /);
    }
    expect(usage(withValue(CONTACT_SET, '--set', 'ops@example.com,OPS@example.com'))).toBe(
      '--set names one address twice (compared in lower case)',
    );
  });

  it('refuses an address that carries an invisible character or starts or ends with a stray one, as a pasted address can', () => {
    const UNSEEN =
      'the contact address has a character in it that cannot be seen. Type the address again by hand instead of pasting it';
    const ENDS =
      'the contact address must start with a letter, a digit or _ and end with a letter or a digit. Type it without the full stop, or without the quotes or other marks around it';
    const PLAIN = 'the contact address must be a plain address like name@example.com';
    const refused = (characters: string) =>
      `TINNOX does not accept these characters in an address: ${characters}. Check the address against the request, or ask the customer for another one.`;
    for (const [bad, why] of [
      ['ops@example.com\u200b', UNSEEN],
      ['o\u00adps@example.com', UNSEEN],
      ['\u2060ops@example.com', UNSEEN],
      ['ops\u3164@example.com', UNSEEN],
      ['\ufe0fops@example.com', UNSEEN],
      ['ops@example.com.', ENDS],
      ["'ops@example.com'", ENDS],
      ['"ops@example.com"', ENDS],
      ['\u201cops@example.com', ENDS],
      ["'ops@example.com", ENDS],
      ['<ops@example.com>', refused('< >')],
      ['(ops@example.com)', refused('( )')],
      ...[...'$`;|&<>(){}\\"!'].map(
        (character) => [`r${character}d@example.com`, refused(character)] as const,
      ),
      ['$ops@example.com', refused('$')],
      // Each character once, in the order they stand in.
      ['r&d!&x@exa$mple.com', refused('& ! $')],
      // Wrong in another way, with such a character or without one.
      ['ops:x@example.com', PLAIN],
      ['r&d:x@example.com', PLAIN],
      ['r&d', 'work e-mail address must look like name@example.com'],
      ['r&d @example.com', 'work e-mail address must look like name@example.com'],
      // The words of the invite's own check stay.
      ['Ops <ops@example.com>', 'work e-mail address must look like name@example.com'],
      ['ops@example.com;pat@example.com', 'work e-mail address must look like name@example.com'],
      ['<ops', 'work e-mail address must look like name@example.com'],
      ['ops\u202e@example.com', 'work e-mail address must not contain text-direction characters'],
      ['ops\u0007@example.com', 'work e-mail address must not contain control characters'],
    ] as const) {
      expect(
        usage(withValue(CONTACT_SET, '--set', `billing@example.com,${bad}`)),
        JSON.stringify(bad),
      ).toBe(`--set, address 2: ${why}`);
    }
    // Letters of any script stay as they are taken now; the second ends in a combining vowel sign.
    for (const taken of [
      'josé@bücher.example',
      'ops@example.இந்தியா',
      '_ops@example.com',
      '1@example.com',
    ]) {
      expect(parseInvocation(withValue(CONTACT_SET, '--set', taken)).args).toMatchObject({
        emails: [taken],
      });
    }
  });

  it('refuses every missing option of licence-contact', () => {
    for (const option of [
      '--org',
      '--org-name',
      '--set',
      '--request-ref',
      '--confirmed-with',
      '--executed-by',
    ]) {
      expect(usage(without(CONTACT_SET, option)), option).toBe(`${option} is required`);
    }
    expect(usage(withValue(CONTACT_SET, '--confirmed-with', 'ops@example.com'))).toMatch(
      /--confirmed-with must be the ticket or reply number/,
    );
  });

  it('licence-grant takes --contact, repeated or as a comma list, with --confirmed-with', () => {
    expect(parseInvocation([...GRANT, ...CONTACT]).args).toMatchObject({
      contacts: { emails: ['licences@example.com'], confirmedWith: 'T-9' },
    });
    expect(
      parseInvocation([
        ...GRANT,
        '--contact',
        'a@example.com,b@example.com',
        '--contact',
        'C@example.com',
        '--confirmed-with',
        'T-9',
      ]).args,
    ).toMatchObject({
      contacts: { emails: ['a@example.com', 'b@example.com', 'c@example.com'] },
    });
    expect(usage([...GRANT, '--contact', 'licences@example.com'])).toBe(
      '--confirmed-with is required',
    );
    expect(
      usage([...GRANT, ...withValue(CONTACT, '--confirmed-with', 'licences@example.com')]),
    ).toMatch(/--confirmed-with must be the ticket or reply number/);
    expect(usage([...GRANT, '--confirmed-with', 'T-9'])).toBe(
      '--confirmed-with goes with --contact, which names the licence contacts',
    );
    expect(usage([...GRANT, '--contact', '', '--confirmed-with', 'T-9'])).toBe(
      '--contact must name an address',
    );
    expect(
      usage([...GRANT, '--contact', 'a@example.com,a@example.com', '--confirmed-with', 'T-9']),
    ).toBe('--contact names one address twice (compared in lower case)');
  });

  it('org-create needs --contact with a licence or a trial, and takes none with --try-out', () => {
    expect(usage([...ORG_CREATE, ...LICENCE])).toBe(
      '--contact and --confirmed-with are required with a licence or a trial: every licence leaves at least one licence contact',
    );
    expect(usage([...ORG_CREATE, '--trial', '7', '--plan', 'essential', '--screens', '2'])).toBe(
      '--contact and --confirmed-with are required with a licence or a trial: every licence leaves at least one licence contact',
    );
    expect(usage([...ORG_CREATE, '--try-out', ...CONTACT])).toMatch(
      /^--try-out takes no --contact/,
    );
    expect(parseInvocation([...ORG_CREATE, ...LICENCE, ...CONTACT]).args).toMatchObject({
      contacts: { emails: ['licences@example.com'], confirmedWith: 'T-9' },
    });
  });

  it('names licence-contact and --removed-on-request in the usage', () => {
    expect(USAGE).toMatch(/licence-contact --org <id> --org-name <name> --set <address>/);
    expect(USAGE).toMatch(/--set "" --removed-on-request/);
  });
});

/** Invented, with the length of a real one. */
const CUSTOMER = 'cus_TestCustomer01';
const OFFER_ID = '5e6f7a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
const OFFER = [
  'licence-offer',
  '--org',
  ORG,
  '--org-name',
  'Example Signage',
  '--plan',
  'professional',
  '--screens',
  '12',
  '--interval',
  'year',
  '--amount',
  '5280.00',
  '--request-ref',
  'Q-2027-010',
  '--executed-by',
  'sam',
];
const OFFER_WITHDRAW = [
  'licence-offer-withdraw',
  '--org',
  ORG,
  '--org-name',
  'Example Signage',
  '--offer',
  OFFER_ID,
  '--request-ref',
  'Q-2027-011',
  '--executed-by',
  'sam',
];
const LINK_CUSTOMER = [
  'licence-customer',
  '--org',
  ORG,
  '--org-name',
  'Example Signage',
  '--stripe-customer',
  CUSTOMER,
  '--request-ref',
  'T-2027-012',
  '--executed-by',
  'sam',
];

describe('offers and the Stripe customer: arguments (docs/licence-stripe-design.md section 9)', () => {
  it('parses licence-offer with what every offer names, and nothing it was not given', () => {
    expect(parseInvocation(OFFER)).toEqual({
      command: 'licence-offer',
      args: {
        orgId: ORG,
        orgName: 'Example Signage',
        plan: 'professional',
        screens: 12,
        interval: 'year',
        amountCents: 528_000,
        bankTransfer: false,
        purchaseOrder: null,
        start: null,
        stripeCustomer: null,
        requestRef: 'Q-2027-010',
        executedBy: 'sam',
      },
    });
    expect(
      parseInvocation([
        ...OFFER,
        '--bank-transfer',
        '--po',
        ' PO 17/b ',
        '--stripe-customer',
        CUSTOMER,
      ]).args,
    ).toMatchObject({ bankTransfer: true, purchaseOrder: 'PO 17/b', stripeCustomer: CUSTOMER });
  });

  it('takes each plan, and from 1 to 10000 screens', () => {
    for (const plan of ['essential', 'professional', 'custom']) {
      expect(parseInvocation(withValue(OFFER, '--plan', plan)).args).toMatchObject({ plan });
    }
    for (const screens of ['0', '10001', '1.5', '012']) {
      expect(usage(withValue(OFFER, '--screens', screens)), screens).toBe(
        '--screens must be a whole number from 1 to 10000, written in digits',
      );
    }
  });

  it('refuses a bank transfer by the month beside a start option too', () => {
    const monthly = [...withValue(OFFER, '--interval', 'month'), '--bank-transfer'];
    for (const start of [
      ['--from', '2027-02-01'],
      ['--follows', OFFER_ID],
    ]) {
      expect(usage([...monthly, ...start])).toMatch(
        /^--bank-transfer goes only with --interval year/,
      );
    }
  });

  it('takes at most one of --from, --follows and --adds-screens', () => {
    const from = ['--from', '2027-02-01'];
    const follows = ['--follows', OFFER_ID];
    const adds = ['--adds-screens'];
    const start = (option: string[]) => parseInvocation([...OFFER, ...option]).args;
    expect(start(from)).toMatchObject({ start: { how: 'from', from: '2027-02-01' } });
    expect(start(follows)).toMatchObject({ start: { how: 'follows', offerId: OFFER_ID } });
    expect(start(adds)).toMatchObject({ start: { how: 'adds-screens' } });
    for (const several of [
      [...from, ...follows],
      [...from, ...adds],
      [...follows, ...adds],
      [...from, ...follows, ...adds],
    ]) {
      expect(usage([...OFFER, ...several]), several.join(' ')).toBe(
        'give at most one of --from <date>, --follows <offer id> and --adds-screens',
      );
    }
  });

  it('parses licence-offer-withdraw and licence-customer', () => {
    expect(parseInvocation(OFFER_WITHDRAW)).toEqual({
      command: 'licence-offer-withdraw',
      args: {
        orgId: ORG,
        orgName: 'Example Signage',
        offerId: OFFER_ID,
        requestRef: 'Q-2027-011',
        executedBy: 'sam',
      },
    });
    expect(parseInvocation(LINK_CUSTOMER)).toEqual({
      command: 'licence-customer',
      args: {
        orgId: ORG,
        orgName: 'Example Signage',
        stripeCustomer: CUSTOMER,
        requestRef: 'T-2027-012',
        executedBy: 'sam',
      },
    });
  });

  it('refuses every missing option', () => {
    for (const [argv, options] of [
      [OFFER, ['--plan', '--screens', '--interval', '--amount']],
      [OFFER_WITHDRAW, ['--offer']],
      [LINK_CUSTOMER, ['--stripe-customer']],
    ] as const) {
      for (const option of ['--org', '--org-name', ...options, '--request-ref', '--executed-by']) {
        expect(usage(without(argv, option)), `${argv[0]} ${option}`).toBe(`${option} is required`);
      }
    }
  });

  it('takes an amount as dollars, a dot and two digits of cents, from 0.01 to 1000000.00, exactly', () => {
    const amount = (value: string) => parseInvocation(withValue(OFFER, '--amount', value)).args;
    for (const [value, amountCents] of [
      ['0.01', 1],
      ['0.50', 50],
      ['440.00', 44_000],
      // Products that a float gets wrong: 1.15 * 100 is 114.99999999999999.
      ['1.15', 115],
      ['4.35', 435],
      ['999999.99', 99_999_999],
      ['1000000.00', 100_000_000],
    ] as const) {
      expect(amount(value), value).toMatchObject({ amountCents });
      // And back, as every line of the tool prints it.
      expect(dollars(amountCents), value).toBe(value);
    }
    for (const value of [
      '0.00',
      '1000000.01',
      '440',
      '440.0',
      '440.005',
      '4e2',
      '4e2.00',
      '+440.00',
      '1,440.00',
      'A$440.00',
      '440,00',
      ' 440.00',
      '440.00\n',
      '.50',
      '',
      `${'9'.repeat(400)}.00`,
    ]) {
      expect(usage(withValue(OFFER, '--amount', value)), value).toBe(
        '--amount must be the price of one month or year in dollars, GST included, as digits, a dot and two digits of cents, from 0.01 to 1000000.00: for example 440.00',
      );
    }
    // A leading dash is read as a missing value; with "=" it is the value, and refused as one.
    expect(usage(withValue(OFFER, '--amount', '-1.00'))).toMatch(/--amount/);
    expect(usage([...without(OFFER, '--amount'), '--amount=-1.00'])).toMatch(/^--amount must be/);
  });

  it('takes --interval month or year, and a bank transfer or more screens beside others by the year alone', () => {
    const monthly = withValue(OFFER, '--interval', 'month');
    expect(parseInvocation(monthly).args).toMatchObject({ interval: 'month' });
    for (const interval of ['monthly', 'Year', '', 'week']) {
      expect(usage(withValue(OFFER, '--interval', interval)), interval).toBe(
        '--interval must be one of month, year',
      );
    }
    expect(usage([...monthly, '--bank-transfer'])).toBe(
      '--bank-transfer goes only with --interval year: a monthly offer is paid by card',
    );
    expect(usage([...monthly, '--adds-screens'])).toBe(
      '--adds-screens goes only with --interval year: a second licence that ends each month would bring the customer an e-mail every month that screens will be parked. Write one monthly offer for all the screens, with --follows <the running offer>: it starts when the paid month ends. Screens needed before that day go on by hand, with licence-grant',
    );
  });

  it('takes a purchase order number of 1 to 64 characters, with no control or text-direction character', () => {
    const po = (value: string) => [...OFFER, '--po', value];
    expect(parseInvocation(po('P'.repeat(64))).args).toMatchObject({
      purchaseOrder: 'P'.repeat(64),
    });
    expect(usage(po('P'.repeat(65)))).toMatch(/^--po: /);
    expect(usage(po('  '))).toBe('--po: purchase order number is required');
    for (const value of ['PO\u001b[2J1', 'PO\n1', 'PO\u00851']) {
      expect(usage(po(value))).toBe(
        '--po: purchase order number must not contain control characters',
      );
    }
    for (const value of ['PO\u202e1', 'PO\u20661', 'PO\u200f1']) {
      expect(usage(po(value))).toBe(
        '--po: purchase order number must not contain text-direction characters',
      );
    }
  });

  it('takes ids only in their own shape, and a first day only as a real calendar day', () => {
    for (const argv of [OFFER, LINK_CUSTOMER]) {
      const base = without(argv, '--stripe-customer');
      for (const id of [
        'cus_',
        'CUS_TestCustomer01',
        'TestCustomer01',
        'in_TestInvoice0000000000001',
        'cus_Test-Customer1',
        ' cus_TestCustomer01',
        `cus_${'a'.repeat(252)}`,
        'ops@example.com',
        '',
      ]) {
        expect(usage([...base, '--stripe-customer', id]), `${argv[0]} ${id}`).toBe(
          '--stripe-customer must be the id of a customer in Stripe: cus_ and then letters and digits',
        );
      }
    }
    for (const id of [OFFER_ID.toUpperCase(), 'offer 1', '']) {
      expect(usage([...OFFER, '--follows', id]), id).toBe('--follows must be a lower-case UUID');
      expect(usage(withValue(OFFER_WITHDRAW, '--offer', id)), id).toBe(
        '--offer must be a lower-case UUID',
      );
    }
    expect(usage([...OFFER, '--from', '2027-02-30'])).toBe(
      '--from must be a real calendar day written YYYY-MM-DD',
    );
  });

  it('never repeats what was typed in a refusal: a slip may put an address or a name there', () => {
    const typed = 'marked.person@example.com';
    for (const argv of [OFFER, OFFER_WITHDRAW, LINK_CUSTOMER]) {
      for (const option of argv.filter((word) => word.startsWith('--'))) {
        // Any text may be a name, and the organisation's name is compared, not judged.
        if (option === '--org-name') continue;
        expect(usage(withValue(argv, option, typed)), `${argv[0]} ${option}`).not.toMatch(/marked/);
      }
    }
    for (const option of ['--from', '--follows', '--stripe-customer']) {
      expect(usage([...OFFER, option, typed]), option).not.toMatch(/marked/);
    }
    expect(usage([...OFFER, '--po', `${typed}\n`.padEnd(80, 'x')])).not.toMatch(/marked/);
  });

  it('names the three commands in the usage, with what each option means', () => {
    expect(USAGE).toMatch(/licence-offer --org <id> --org-name <name> --plan <plan>/);
    expect(USAGE).toMatch(/licence-offer-withdraw --org <id> --org-name <name> --offer <offer id>/);
    expect(USAGE).toMatch(/licence-customer --org <id> --org-name <name> --stripe-customer <cus_/);
    expect(USAGE).toMatch(/\[--from <date> \| --follows <offer id> \| --adds-screens\]/);
  });
});

it('extra screens during a trial are pointed to --from with the day in Sydney', () => {
  const now = Date.parse('2026-01-01T20:00:00Z');
  const running = { licenceNumber: 'L', screens: 3, endsAt: now + 5 * 86_400_000, others: [] };
  expect(() =>
    placeOfOffer(
      { interval: 'year', start: { how: 'adds-screens' } },
      { offers: [], licences: [], running, now },
    ),
  ).toThrow('Give --from 2026-01-02 instead of --adds-screens');
});

it('only a licence granted by hand keeps an offer by the month away: no trial that outlasts a short month, and no paid one', () => {
  // 14:00 on 1 February 2027 in Sydney: a month paid now ends with 1 March, a trial of 30 days on 3 March.
  const now = Date.parse('2027-02-01T03:00:00Z');
  const row = {
    licence_number: 'L',
    plan: 'professional',
    screens: 3,
    starts_at: new Date(now),
    ends_at: new Date('2027-03-03T13:00:00Z'),
    reason: 'contract',
    offer_id: null,
    request_ref: 'R',
  };
  const refuse = (over: Partial<typeof row>) => () => {
    refuseMonthBesideGrant(
      'month',
      { follows: null, notBefore: now },
      { offers: [], licences: [{ ...row, ...over }], running: undefined, now },
    );
  };
  expect(refuse({})).toThrow('licence L (professional, 3 screens, last day 2027-03-03 in Sydney)');
  expect(refuse({ reason: 'trial' })).not.toThrow();
  expect(refuse({ reason: 'payment' })).not.toThrow();
});

describe('the period of a trial (docs/licence-trials-design.md section 3.3)', () => {
  it('[B26.7] runs from now to the end of the 7th or 30th Sydney day after today', () => {
    // NOW is 14:00 on 15 January 2027 in Sydney (UTC+11).
    expect(trialPeriod(7, NOW)).toEqual({
      startsAt: NOW,
      endsAt: Date.parse('2027-01-22T13:00:00.000Z'), // 00:00 on 23 January, Sydney
    });
    expect(trialPeriod(30, NOW).endsAt).toBe(Date.parse('2027-02-14T13:00:00.000Z'));
    expect(sydneyDateOf(trialPeriod(30, NOW).endsAt - 1)).toBe('2027-02-14');
  });

  it('[B26.7] ends at midnight in Sydney across the end and the start of daylight time', () => {
    // Granted 10:00 on 28 March 2027 (UTC+11); daylight time ends on 4 April.
    const april = Date.parse('2027-03-27T23:00:00.000Z');
    expect(trialPeriod(7, april).endsAt).toBe(Date.parse('2027-04-04T14:00:00.000Z'));
    // Granted 23:30 on 30 September 2027 (UTC+10); daylight time starts on 3 October.
    const october = Date.parse('2027-09-30T13:30:00.000Z');
    expect(trialPeriod(7, october).endsAt).toBe(Date.parse('2027-10-07T13:00:00.000Z'));
  });

  it('stays within the database cap of 32 days of 24 hours at its longest', () => {
    // Granted at the first instant of 10 March 2027 in Sydney: a full first day, 30 more, and the
    // hour daylight time gives back on 4 April.
    const start = Date.parse('2027-03-09T13:00:00.000Z');
    const { endsAt } = trialPeriod(30, start);
    expect(endsAt - start).toBe(31 * DAY + HOUR);
    expect(endsAt - start).toBeLessThanOrEqual(32 * DAY);
  });
});

describe('the end of a trial moved by licence-end (docs/licence-trials-design.md section 3.3)', () => {
  const trial = { ...trialPeriod(7, NOW), trial: true };

  it('[B26.7] moves a 7-day trial up to the 30th day after its first, and no further', () => {
    expect(trialLatestEnd(NOW)).toBe(Date.parse('2027-02-14T13:00:00.000Z'));
    expect(plannedEnd(trial, { how: 'until', until: '2027-02-14' }, NOW + HOUR)).toEqual({
      change: true,
      endsAt: Date.parse('2027-02-14T13:00:00.000Z'),
    });
    expect(
      refusal(() => plannedEnd(trial, { how: 'until', until: '2027-02-15' }, NOW + HOUR)),
    ).toBe(
      "--until 2027-02-15 is past a trial's longest: its last day can be 2027-02-14 (Sydney) at the latest, the 30th day after its first; nothing was written. More than that is a licence",
    );
  });

  it('counts the 30 days in Sydney days across the end of daylight time', () => {
    // Granted 10:00 on 20 March 2027 (UTC+11); its 30th day after, 19 April, is in UTC+10.
    const march = Date.parse('2027-03-19T23:00:00.000Z');
    const autumn = { ...trialPeriod(7, march), trial: true };
    expect(trialLatestEnd(march)).toBe(Date.parse('2027-04-19T14:00:00.000Z'));
    expect(plannedEnd(autumn, { how: 'until', until: '2027-04-19' }, march + HOUR)).toEqual({
      change: true,
      endsAt: Date.parse('2027-04-19T14:00:00.000Z'),
    });
    expect(
      refusal(() => plannedEnd(autumn, { how: 'until', until: '2027-04-20' }, march + HOUR)),
    ).toMatch(/its last day can be 2027-04-19 \(Sydney\) at the latest/);
  });

  it('leaves a licence that is not a trial to the licence bound', () => {
    const licence = { ...trial, trial: false };
    expect(plannedEnd(licence, { how: 'until', until: '2027-02-15' }, NOW + HOUR)).toMatchObject({
      change: true,
    });
    expect(
      plannedEnd(
        { startsAt: trial.startsAt, endsAt: trial.endsAt },
        { how: 'until', until: '2027-12-31' },
        NOW + HOUR,
      ),
    ).toMatchObject({ change: true });
  });

  it('still ends a trial now, or earlier', () => {
    expect(plannedEnd(trial, { how: 'now' }, NOW + HOUR)).toEqual({
      change: true,
      endsAt: NOW + HOUR,
    });
    expect(plannedEnd(trial, { how: 'until', until: '2027-01-16' }, NOW + HOUR)).toMatchObject({
      change: true,
    });
  });
});

describe('the period of a new licence', () => {
  it('ends after the last instant of --until in Sydney: the day is included', () => {
    const period = licencePeriod({ from: null, until: '2028-06-30' }, NOW);
    expect(period).toEqual({ startsAt: NOW, endsAt: Date.parse('2028-06-30T14:00:00.000Z') });
    // 2027-12-31 is in daylight time: the next day begins at 13:00 UTC.
    expect(licencePeriod({ from: null, until: '2027-12-31' }, NOW).endsAt).toBe(
      Date.parse('2027-12-31T13:00:00.000Z'),
    );
    expect(sydneyDateOf(period.endsAt - 1)).toBe('2028-06-30');
    expect(sydneyDateOf(period.endsAt)).toBe('2028-07-01');
  });

  it('starts at now without --from, and at the first instant of --from in Sydney with it', () => {
    expect(licencePeriod({ from: '2027-07-01', until: '2028-06-30' }, NOW)).toEqual({
      startsAt: Date.parse('2027-06-30T14:00:00.000Z'),
      endsAt: Date.parse('2028-06-30T14:00:00.000Z'),
    });
  });

  it('takes --from today in Sydney, and refuses any earlier day (the history reads as it happened)', () => {
    // NOW is 14:00 on 2027-01-15 in Sydney, and still 2027-01-15 03:00 in UTC.
    expect(licencePeriod({ from: '2027-01-15', until: '2027-06-30' }, NOW).startsAt).toBe(
      startOfSydneyDay('2027-01-15'),
    );
    expect(refusal(() => licencePeriod({ from: '2027-01-14', until: '2027-06-30' }, NOW))).toMatch(
      /--from 2027-01-14 is before today in Sydney \(2027-01-15\)/,
    );
    // Just after midnight in Sydney the day before is past, although UTC still calls it today.
    const justAfterMidnight = startOfSydneyDay('2027-01-16') + 1;
    expect(new Date(justAfterMidnight).toISOString().slice(0, 10)).toBe('2027-01-15');
    expect(() =>
      licencePeriod({ from: '2027-01-15', until: '2027-06-30' }, justAfterMidnight),
    ).toThrow(RefusedError);
  });

  it('refuses an end at or before the start', () => {
    expect(refusal(() => licencePeriod({ from: '2027-07-01', until: '2027-06-30' }, NOW))).toMatch(
      /at or before its start .* licence-end --void/,
    );
    // Without --from the start is now: an --until of yesterday ends before it.
    expect(() => licencePeriod({ from: null, until: '2027-01-14' }, NOW)).toThrow(RefusedError);
    // --until today ends tonight, after now.
    expect(licencePeriod({ from: null, until: '2027-01-15' }, NOW).endsAt).toBe(
      endOfSydneyDay('2027-01-15'),
    );
  });

  it('bounds the term in elapsed time, as the database CHECK does, also across a change of clocks', () => {
    // Daylight time at the start, standard time at the end: 3660 calendar days are an hour more
    // than 3660 days of 24 hours, which the database would refuse, so the tool refuses first.
    const longer = { from: '2027-03-30', until: '2037-04-05' };
    const daysLonger = licencePeriodUnjudged(longer);
    expect(daysLonger.endsAt - daysLonger.startsAt).toBe(LICENCE_TERM_MAX_MS + HOUR);
    expect(refusal(() => licencePeriod(longer, NOW))).toMatch(/more than 3660 days of 24 hours/);
    // One calendar day fewer is inside the bound.
    expect(() => licencePeriod({ from: '2027-03-30', until: '2037-04-04' }, NOW)).not.toThrow();
    // Standard time at the start, daylight time at the end: 3660 calendar days are an hour less.
    const shorter = { from: '2027-09-30', until: '2037-10-06' };
    const daysShorter = licencePeriodUnjudged(shorter);
    expect(daysShorter.endsAt - daysShorter.startsAt).toBe(LICENCE_TERM_MAX_MS - HOUR);
    expect(() => licencePeriod(shorter, NOW)).not.toThrow();
    expect(() => licencePeriod({ from: '2027-09-30', until: '2037-10-07' }, NOW)).toThrow(
      /more than 3660 days/,
    );
    // Exactly the bound is accepted, as the database CHECK accepts it (both in standard time).
    const exact = licencePeriod({ from: '2027-05-01', until: '2037-05-07' }, NOW);
    expect(exact.endsAt - exact.startsAt).toBe(LICENCE_TERM_MAX_MS);
    // Without --from the bound runs from now, to the millisecond.
    const limit = NOW + LICENCE_TERM_MAX_MS;
    expect(sydneyDateOf(limit)).toBe('2037-01-22');
    expect(() => licencePeriod({ from: null, until: '2037-01-21' }, NOW)).not.toThrow();
    expect(() => licencePeriod({ from: null, until: '2037-01-22' }, NOW)).toThrow(RefusedError);
  });
});

describe('a licence granted while a trial counts (docs/licence-trials-design.md section 3.6)', () => {
  // A 7-day trial of 3 screens granted at NOW: its last day is 22 January 2027 in Sydney.
  const running = {
    licenceNumber: 'TNX-TR1A-0001',
    screens: 3,
    endsAt: trialPeriod(7, NOW).endsAt,
    others: [],
  };
  const org = { id: '0b7e1a2c-aaaa-4bbb-8ccc-dddddddddddd', name: "Sam's Cafe" };

  it('starts when the trial ends without --from, and the report names the trial and the first day', () => {
    const period = licencePeriod({ from: null, until: '2028-01-22' }, NOW + HOUR, running);
    expect(period).toEqual({ startsAt: running.endsAt, endsAt: endOfSydneyDay('2028-01-22') });
    expect(trialNotes({ ...period, screens: 2 }, running, org, NOW + HOUR)).toEqual([
      "The licence starts when trial TNX-TR1A-0001 ends: the trial's last day is 2027-01-22 and the licence's first day is 2027-01-23 (Sydney).",
    ]);
  });

  it('starts on --from when staff give one, today included, and the report says the two add up and how to end the trial', () => {
    const period = licencePeriod({ from: '2027-01-15', until: '2028-01-14' }, NOW + HOUR, running);
    expect(period.startsAt).toBe(startOfSydneyDay('2027-01-15'));
    expect(trialNotes({ ...period, screens: 2 }, running, org, NOW + HOUR)).toEqual([
      "The licence and trial TNX-TR1A-0001 add up from 2027-01-15 until the trial's last day, 2027-01-22 (Sydney): this licence's 2 screens and the trial's 3. To end the trial now, run this the way you ran this command:",
      // The name is one word of the command line, whatever it holds.
      `  licence-end --org ${org.id} --org-name 'Sam'\\''s Cafe' --licence TNX-TR1A-0001 --now --request-ref <ref> --executed-by <staff>`,
    ]);
    // A first day after the trial's last adds nothing up; no trial, nothing to say.
    const later = licencePeriod({ from: '2027-02-01', until: '2028-01-14' }, NOW + HOUR, running);
    expect(trialNotes({ ...later, screens: 2 }, running, org, NOW + HOUR)).toEqual([]);
    expect(trialNotes({ ...period, screens: 2 }, undefined, org, NOW + HOUR)).toEqual([]);
  });

  it('offers the end of the trial on the day before the licence starts, when that is a later day: never a day with no licence', () => {
    const later = licencePeriod({ from: '2027-01-18', until: '2028-01-14' }, NOW + HOUR, running);
    expect(trialNotes({ ...later, screens: 2 }, running, org, NOW + HOUR)).toEqual([
      "The licence and trial TNX-TR1A-0001 add up from 2027-01-18 until the trial's last day, 2027-01-22 (Sydney): this licence's 2 screens and the trial's 3. To end the trial the day before the licence starts, run this the way you ran this command:",
      `  licence-end --org ${org.id} --org-name 'Sam'\\''s Cafe' --licence TNX-TR1A-0001 --until 2027-01-17 --request-ref <ref> --executed-by <staff>`,
    ]);
    // The end it names is the licence's own start, and licence-end takes it.
    const trial = { ...trialPeriod(7, NOW), trial: true };
    expect(plannedEnd(trial, { how: 'until', until: '2027-01-17' }, NOW + HOUR)).toEqual({
      change: true,
      endsAt: later.startsAt,
    });
  });

  it('warns before either command when the licence ends before the trial and no other licence counts then', () => {
    const notes = (from: string, others: readonly LicenceGrant[] = []): string[] => {
      const short = licencePeriod({ from, until: '2027-01-20' }, NOW + HOUR, running);
      return trialNotes({ ...short, screens: 2 }, { ...running, others }, org, NOW + HOUR);
    };
    const warning =
      "Ending the trial early leaves the organisation locked after the licence's last day, 2027-01-20 (Sydney): the trial would have run until 2027-01-22.";
    expect(notes('2027-01-18')).toEqual([
      warning,
      "The licence and trial TNX-TR1A-0001 add up from 2027-01-18 until the licence's last day, 2027-01-20 (Sydney): this licence's 2 screens and the trial's 3. To end the trial the day before the licence starts, run this the way you ran this command:",
      expect.stringContaining(' --until 2027-01-17 '),
    ]);
    expect(notes('2027-01-15')).toEqual([
      warning,
      expect.stringContaining('To end the trial now, run this the way you ran this command:'),
      expect.stringContaining(' --now '),
    ]);
    const other = (from: string, until: string): LicenceGrant[] => [
      { screens: 1, ...licencePeriodUnjudged({ from, until }), trial: false },
    ];
    expect(notes('2027-01-18', other('2027-01-21', '2027-12-31'))).toHaveLength(2);
    // One that has ended by then, or starts only after a day with none, keeps nothing open.
    expect(notes('2027-01-18', other('2027-01-15', '2027-01-20'))[0]).toBe(warning);
    expect(notes('2027-01-18', other('2027-01-22', '2027-12-31'))[0]).toBe(warning);
  });

  it("cleans control and text-direction characters from the organisation's name in the command to copy", () => {
    const period = licencePeriod({ from: '2027-01-15', until: '2028-01-14' }, NOW + HOUR, running);
    const named = { ...org, name: 'A\u001b[2J\u202eB' };
    expect(trialNotes({ ...period, screens: 2 }, running, named, NOW + HOUR)[1]).toContain(
      "--org-name 'A?[2J?B' --licence",
    );
  });

  it("judges the moved start by the licence's own refusals", () => {
    // --until inside the trial: the licence would end before it starts.
    expect(
      refusal(() => licencePeriod({ from: null, until: '2027-01-20' }, NOW + HOUR, running)),
    ).toMatch(
      /--until 2027-01-20 ends the licence at or before its start \(2027-01-22T13:00:00.000Z\): without --from it starts when trial TNX-TR1A-0001 ends; nothing was written/,
    );
    // With --from the trial moved nothing, and the refusal does not name it.
    expect(
      refusal(() =>
        licencePeriod({ from: '2027-01-20', until: '2027-01-18' }, NOW + HOUR, running),
      ),
    ).toMatch(/ends the licence at or before its start \(2027-01-19T13:00:00.000Z\); nothing/);
    // The term runs from the trial's end: exactly the bound is taken, a day more is refused.
    expect(sydneyDateOf(running.endsAt + LICENCE_TERM_MAX_MS)).toBe('2037-01-30');
    expect(() =>
      licencePeriod({ from: null, until: '2037-01-29' }, NOW + HOUR, running),
    ).not.toThrow();
    expect(
      refusal(() => licencePeriod({ from: null, until: '2037-01-30' }, NOW + HOUR, running)),
    ).toMatch(/more than 3660 days of 24 hours/);
    // The same dates from now, with no trial, are over the bound: the start did move.
    expect(() => licencePeriod({ from: null, until: '2037-01-29' }, NOW + HOUR)).toThrow(
      RefusedError,
    );
  });
});

function licencePeriodUnjudged(dates: { from: string; until: string }) {
  return { startsAt: startOfSydneyDay(dates.from), endsAt: endOfSydneyDay(dates.until) };
}

describe('the new end of a licence', () => {
  const current = { startsAt: NOW - 30 * DAY, endsAt: NOW + 300 * DAY };
  const upcoming = { startsAt: NOW + 10 * DAY, endsAt: NOW + 300 * DAY };
  const ended = { startsAt: NOW - 300 * DAY, endsAt: NOW - DAY };
  const voided = { startsAt: NOW - 30 * DAY, endsAt: NOW - 30 * DAY };

  it('--until extends and shortens, to the end of the Sydney day', () => {
    expect(plannedEnd(current, { how: 'until', until: '2028-06-30' }, NOW)).toEqual({
      change: true,
      endsAt: endOfSydneyDay('2028-06-30'),
    });
    expect(plannedEnd(current, { how: 'until', until: '2027-02-28' }, NOW)).toEqual({
      change: true,
      endsAt: endOfSydneyDay('2027-02-28'),
    });
    expect(plannedEnd(upcoming, { how: 'until', until: '2027-06-30' }, NOW)).toMatchObject({
      change: true,
    });
  });

  it('--until that is already the end changes nothing', () => {
    const atEnd = { startsAt: current.startsAt, endsAt: endOfSydneyDay('2027-06-30') };
    expect(plannedEnd(atEnd, { how: 'until', until: '2027-06-30' }, NOW)).toMatchObject({
      change: false,
    });
    // Also once that day has passed: a command whose outcome was unknown may be run again.
    expect(
      plannedEnd(atEnd, { how: 'until', until: '2027-06-30' }, atEnd.endsAt + DAY),
    ).toMatchObject({ change: false });
  });

  it('--until refuses an end at or before the start, before now, or over the bound, and an ended licence', () => {
    expect(
      refusal(() =>
        plannedEnd(upcoming, { how: 'until', until: sydneyDateOf(upcoming.startsAt - DAY) }, NOW),
      ),
    ).toMatch(/at or before its start.*--void/);
    // The day before a licence's first day ends at its very start: a void, which is never undone.
    const july = { startsAt: startOfSydneyDay('2027-07-01'), endsAt: endOfSydneyDay('2028-06-30') };
    expect(refusal(() => plannedEnd(july, { how: 'until', until: '2027-06-30' }, NOW))).toMatch(
      /at or before its start.*--void/,
    );
    expect(refusal(() => plannedEnd(current, { how: 'until', until: '2026-12-01' }, NOW))).toMatch(
      /at or before its start.*use --now/,
    );
    expect(refusal(() => plannedEnd(current, { how: 'until', until: '2027-01-14' }, NOW))).toMatch(
      /before now.*--now/,
    );
    expect(refusal(() => plannedEnd(current, { how: 'until', until: '2037-12-31' }, NOW))).toMatch(
      /more than 3660 days/,
    );
    expect(refusal(() => plannedEnd(ended, { how: 'until', until: '2028-06-30' }, NOW))).toMatch(
      /ended licence is not given a new end.*new licence/,
    );
  });

  it('--until takes a term of exactly the bound, and refuses one a millisecond longer', () => {
    const target = endOfSydneyDay('2037-05-07');
    const atBound = { startsAt: target - LICENCE_TERM_MAX_MS, endsAt: NOW + 300 * DAY };
    expect(plannedEnd(atBound, { how: 'until', until: '2037-05-07' }, NOW)).toEqual({
      change: true,
      endsAt: atBound.startsAt + LICENCE_TERM_MAX_MS,
    });
    const overBound = { ...atBound, startsAt: atBound.startsAt - 1 };
    expect(
      refusal(() => plannedEnd(overBound, { how: 'until', until: '2037-05-07' }, NOW)),
    ).toMatch(/more than 3660 days of 24 hours/);
  });

  it('--now ends a current licence now, refuses one that has not started, and leaves an ended one', () => {
    expect(plannedEnd(current, { how: 'now' }, NOW)).toEqual({ change: true, endsAt: NOW });
    expect(refusal(() => plannedEnd(upcoming, { how: 'now' }, NOW))).toMatch(
      /has not started.*use --void/,
    );
    expect(plannedEnd(ended, { how: 'now' }, NOW)).toMatchObject({ change: false });
  });

  it('[B26.7] --void sets the end to the start; a void licence is never changed again', () => {
    expect(plannedEnd(upcoming, { how: 'void' }, NOW)).toEqual({
      change: true,
      endsAt: upcoming.startsAt,
    });
    // Only a licence that never counted: one that has started is ended, not voided (shared
    // decision 2, docs/licence-trials-design.md section 3.5), from its first instant on.
    expect(refusal(() => plannedEnd(current, { how: 'void' }, NOW))).toBe(
      `the licence has started (it started ${new Date(current.startsAt).toISOString()}): only a licence that never counted may be voided; end it with --now`,
    );
    expect(refusal(() => plannedEnd(ended, { how: 'void' }, NOW))).toMatch(
      /has started .*: only a licence that never counted may be voided; it ended at /,
    );
    const startsNow = { startsAt: NOW, endsAt: NOW + 300 * DAY };
    expect(refusal(() => plannedEnd(startsNow, { how: 'void' }, NOW))).toMatch(
      /only a licence that never counted may be voided/,
    );
    expect(plannedEnd(startsNow, { how: 'void' }, NOW - 1)).toMatchObject({ change: true });
    // A trial starts the moment it is granted, so it can never be voided back into try-out.
    expect(
      refusal(() => plannedEnd({ ...trialPeriod(7, NOW), trial: true }, { how: 'void' }, NOW)),
    ).toMatch(/only a licence that never counted may be voided; end it with --now/);
    expect(plannedEnd(voided, { how: 'void' }, NOW)).toMatchObject({ change: false });
    for (const end of [{ how: 'now' }, { how: 'until', until: '2028-06-30' }] as const) {
      expect(refusal(() => plannedEnd(voided, end, NOW))).toMatch(/void.*never changed again/);
    }
  });
});

describe('the licence number', () => {
  it('is TNX-XXXX-XXXX in Crockford Base32, over many draws, from every character', () => {
    const seen = new Set<string>();
    for (let draw = 0; draw < 4000; draw += 1) {
      const number = drawLicenceNumber();
      expect(number).toMatch(LICENCE_NUMBER_PATTERN);
      for (const character of number.slice(4).replace('-', '')) seen.add(character);
    }
    expect([...seen].sort().join('')).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
  });

  it("takes each byte's low five bits, so every character is equally likely (32 divides 256)", () => {
    const sizes: number[] = [];
    const bytes = (values: number[]) => (size: number) => {
      sizes.push(size);
      return Uint8Array.from(values);
    };
    expect(drawLicenceNumber(bytes([0, 1, 31, 32, 33, 63, 224, 255]))).toBe('TNX-01Z0-1Z0Z');
    expect(drawLicenceNumber(bytes([18, 19, 20, 21, 22, 23, 24, 25]))).toBe('TNX-JKMN-PQRS');
    expect(sizes).toEqual([8, 8]);
    // Each of the 32 characters takes exactly 8 of the 256 byte values.
    const counts = new Map<string, number>();
    for (let byte = 0; byte < 256; byte += 1) {
      const character = drawLicenceNumber(() => Uint8Array.from(new Array(8).fill(byte))).charAt(4);
      counts.set(character, (counts.get(character) ?? 0) + 1);
    }
    expect([...counts.values()]).toEqual(new Array(32).fill(8));
  });

  it("draws its bytes from node:crypto's randomBytes, never another source", () => {
    // The overload drawLicenceNumber calls: a size in, a Buffer out.
    const source = vi.mocked(randomBytes as (size: number) => Buffer);
    source.mockClear();
    source.mockReturnValueOnce(Buffer.from([18, 19, 20, 21, 22, 23, 24, 25]));
    expect(drawLicenceNumber()).toBe('TNX-JKMN-PQRS');
    expect(source.mock.calls).toEqual([[8]]);
  });
});

describe('the commands that only read', () => {
  it('are licence-list alone, and state no audit action; every other command states one', () => {
    expect(READ_ONLY_PROVISION_COMMANDS).toEqual(['licence-list']);
    const silent = Object.entries(PROVISION_COMMANDS)
      .filter(([, row]) => row.audits.length === 0)
      .map(([command]) => command);
    expect(silent).toEqual([...READ_ONLY_PROVISION_COMMANDS]);
    expect(termsOfStatement('a test', provisionStatement('licence-list')).stated).toEqual({
      actions: [],
    });
  });

  it('pins the actions of the commands that write a licence, its contacts, an offer or the Stripe customer', () => {
    expect(PROVISION_COMMANDS['org-create'].audits).toEqual([
      'membership.create',
      'org.licence_grant',
      'org.licence_contact_set',
    ]);
    expect(PROVISION_COMMANDS['licence-grant'].audits).toEqual([
      'org.licence_grant',
      'org.licence_contact_set',
    ]);
    expect(PROVISION_COMMANDS['licence-contact'].audits).toEqual(['org.licence_contact_set']);
    expect(PROVISION_COMMANDS['licence-end'].audits).toEqual(['org.licence_end']);
    expect(PROVISION_COMMANDS['licence-offer'].audits).toEqual([
      'org.licence_offer',
      'org.licence_offer_withdraw',
    ]);
    expect(PROVISION_COMMANDS['licence-offer-withdraw'].audits).toEqual([
      'org.licence_offer_withdraw',
    ]);
    expect(PROVISION_COMMANDS['licence-customer'].audits).toEqual(['org.licence_customer']);
  });
});

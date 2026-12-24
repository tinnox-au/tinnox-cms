/**
 * TINNOX's membership and licence provisioning (docs/portal-v2/stage-c.md section 8.2;
 * docs/licence-phase-1-build-spec.md section 5): one exported function per `provision-member`
 * command, and the argument parser the CLI (scripts/provision-member.ts) uses. TINNOX staff run
 * it from a controlled host, never from the API's host or container.
 *
 * Every command:
 * - runs only as tinnox_migrator: it takes the MigratorPool that connectMigrator
 *   (@tinnox/db/migrate) returns after checking current_user and session_user. The 0013
 *   exemptions test session_user, and the superuser, whose writes they would not cover, is refused;
 * - reads the identity provider (the member commands) before BEGIN and checks the database facts
 *   again inside one transaction, which also holds its audit rows (actor 'system', no time
 *   passed): the command returns them as { value, audit }, and changePreOrg (or, for org-create,
 *   changeOrgAsMigrator) writes them before COMMIT and holds them to the command's row in
 *   PROVISION_COMMANDS. licence-list only reads: its row states no action, and it writes nothing;
 * - reads across organisations only inside asDefiner (@tinnox/db/migrate), which runs its work
 *   between SET LOCAL ROLE tinnox_definer and RESET ROLE: a member or invite, or, for the licence
 *   commands, the one organization row they name. It writes membership, member_invite and
 *   licence_grant as the migrator with app.org_id taken from a row, never from an argument (the
 *   three tables force row-level security on their owner). Exception: pending's expiry and its
 *   audit rows, which run as the definer, in one statement;
 * - except pending, takes the organisation's membership lock (lockOrgMembership) before it
 *   touches membership or member_invite, as the API's member changes do. The licence commands
 *   touch neither.
 * Output goes to the staff terminal only; only pending prints people's names and e-mail
 * addresses. The licence commands print the organisation's name and its licences; set-name,
 * mfa-reset and restore-owner print its name too.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import {
  ABSOLUTE,
  COMMAND_CHARACTERS,
  LICENCE_NUMBER_PATTERN,
  LICENCE_PLANS,
  LICENCE_REASONS,
  LICENCE_SCREENS_MAX,
  LICENCE_TERM_MAX_DAYS,
  LICENCE_TRIAL_DAYS,
  LICENCE_TRIAL_SCREENS_MAX,
  LicencePlanSchema,
  LicenceReasonSchema,
  MemberNameSchema,
  RoleSchema,
  inviteReference,
  labelSchema,
  type AuditEventOf,
  type LicencePlan,
  type LicenceReason,
  type Role,
} from '@tinnox/contracts';
import {
  STAGE_C_CONSTRAINTS,
  changePreOrg,
  issueAuditStatement,
  lockOrgMembership,
  sessionRevokeMembership,
  sql,
  unaudited,
  violatedConstraint,
  type AuditInput,
  type AuditStatement,
  type OrgId,
  type OrgTx,
  type PreOrgTx,
  type TxEnd,
} from '@tinnox/db';
import {
  asDefiner,
  auditedInSql,
  changeOrgAsMigrator,
  newOrgId,
  type MigratorPool,
} from '@tinnox/db/migrate';
import {
  ROLE_LABELS,
  counts,
  endOfSydneyDay,
  grantableRoles,
  lastSydneyDayOf,
  licenceStateOf,
  licenceStatusOf,
  limitDropsOf,
  startOfSydneyDay,
  type LicenceGrant,
} from '@tinnox/domain';
import type { IdpAccount, IdpDirectory } from './idp.ts';

/** A wrong invocation. Nothing was read or written; the CLI prints the usage and exits 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** A refusal. Nothing was written (the transaction rolled back); the CLI exits 1. */
export class RefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefusedError';
  }
}

/**
 * The reasons staff give with --reason: every reason but `trial`, which only --trial gives, so
 * every trial gets the trial's rules (docs/licence-trials-design.md section 3.8).
 */
const STAFF_REASONS = LICENCE_REASONS.filter((reason) => reason !== 'trial');

export const USAGE = `Usage: npm run provision -- <command> [options]
  org-create --org-name <name> --timezone <IANA zone> [--site-name <name>]
             --owner <username>=<name> [--owner <username>=<name>] --request-ref <ref> --executed-by <staff>
             (--try-out | --plan <plan> --screens <n> --until <date> [--from <date>] --reason <reason>
              | --trial 7|30 --plan <plan> --screens <n>)
  licence-grant --org <id> --org-name <name> --plan <plan> --screens <n>
                (--until <date> [--from <date>] --reason <reason> | --trial 7|30)
                --request-ref <ref> --executed-by <staff>
  licence-end --org <id> --org-name <name> --licence <licence number> (--until <date> | --now | --void)
              --request-ref <ref> --executed-by <staff>
  licence-list --org <id>
  pending --executed-by <staff>
  fulfil <inviteId> --username <username> --confirmed-with <ref> --executed-by <staff>
  set-name (--membership <id> | --username <username>) --name <name> --request-ref <ref> --executed-by <staff>
  mfa-reset --username <username> --request-ref <ref> --executed-by <staff> [--confirmed-with <ref>]
  restore-owner --request-ref <ref> --executed-by <staff> --approved-by <other staff>
                (--promote <membershipId> | --successor <username>=<name> --replaces <membershipId>)
Staff ids: a-z, 0-9, ".", "_", "-" (2 to 40). References: no "@" or space (1 to 64).
Licences: --plan ${LICENCE_PLANS.join(', ')}; --reason ${STAFF_REASONS.join(', ')}; --screens 1 to ${String(LICENCE_SCREENS_MAX)}.
A date is YYYY-MM-DD, a day in Sydney time: --from starts at its first instant (without --from,
now, or the day after a running trial's last day; never before today), --until ends after its
last. --trial ${LICENCE_TRIAL_DAYS.join(' or ')} grants a trial: from now to the end of the 7th or
30th Sydney day after today, 1 to ${String(LICENCE_TRIAL_SCREENS_MAX)} screens, one per
organisation, only while it is in try-out. --org is the organisation's id, and
--org-name its name exactly as stored. A licence number looks like TNX-7K3M-9QWZ.`;

// ---------------------------------------------------------------- arguments

export interface Person {
  readonly username: string;
  readonly name: string;
}
/**
 * A licence as staff give it (spec 4.1 and 4.4). The dates are Sydney calendar days, YYYY-MM-DD:
 * `until` is the last day it counts (inclusive); `from` the first, or null for "from now".
 */
export interface LicenceTerms {
  readonly plan: LicencePlan;
  readonly screens: number;
  readonly from: string | null;
  readonly until: string;
  readonly reason: LicenceReason;
}
/** The lengths of a trial staff may grant, in Sydney days after the day it starts. */
export type TrialDays = (typeof LICENCE_TRIAL_DAYS)[number];
/**
 * A trial as staff give it (docs/licence-trials-design.md section 3.8): it starts now, its reason is
 * `trial`, and its last day follows from `trial`, so it has no --from, --until or --reason.
 */
export interface TrialTerms {
  readonly plan: LicencePlan;
  readonly screens: number;
  readonly trial: TrialDays;
}
export interface OrgCreateArgs {
  readonly orgName: string;
  readonly timezone: string;
  readonly siteName: string;
  readonly owners: readonly Person[];
  readonly requestRef: string;
  readonly executedBy: string;
  /** The first licence, a trial, or 'try-out' for none: one of the three is always named (approval 13). */
  readonly licence: LicenceTerms | TrialTerms | 'try-out';
}
/** The organisation a licence command names twice: by id, and by its name exactly as stored. */
export interface NamedOrg {
  readonly orgId: string;
  readonly orgName: string;
}
export type LicenceGrantArgs = NamedOrg &
  (LicenceTerms | TrialTerms) & { readonly requestRef: string; readonly executedBy: string };
/** The new end: the end of a Sydney day, now, or the licence's start (void). */
export type LicenceEnd =
  | { readonly how: 'until'; readonly until: string }
  | { readonly how: 'now' }
  | { readonly how: 'void' };
export type LicenceEndArgs = NamedOrg & {
  readonly licenceNumber: string;
  readonly end: LicenceEnd;
  readonly requestRef: string;
  readonly executedBy: string;
};
export interface LicenceListArgs {
  readonly orgId: string;
}
export interface PendingArgs {
  readonly executedBy: string;
}
export interface FulfilArgs {
  readonly inviteId: string;
  readonly username: string;
  readonly confirmedWith: string;
  readonly executedBy: string;
}
export interface SetNameArgs {
  readonly target: { readonly membershipId: string } | { readonly username: string };
  readonly name: string;
  readonly requestRef: string;
  readonly executedBy: string;
}
export interface MfaResetArgs {
  readonly username: string;
  readonly requestRef: string;
  readonly executedBy: string;
  readonly confirmedWith: string | null;
}
interface Approval {
  readonly requestRef: string;
  readonly executedBy: string;
  readonly approvedBy: string;
}
export type RestoreOwnerArgs = Approval &
  (
    | { readonly mode: 'promote'; readonly membershipId: string }
    | { readonly mode: 'successor'; readonly successor: Person; readonly replaces: string }
  );

/** The arguments of each command, as parseInvocation gives them. */
interface CommandArgs {
  readonly 'org-create': OrgCreateArgs;
  readonly 'licence-grant': LicenceGrantArgs;
  readonly 'licence-end': LicenceEndArgs;
  readonly 'licence-list': LicenceListArgs;
  readonly pending: PendingArgs;
  readonly fulfil: FulfilArgs;
  readonly 'set-name': SetNameArgs;
  readonly 'mfa-reset': MfaResetArgs;
  readonly 'restore-owner': RestoreOwnerArgs;
}
interface InvocationOf<C extends Command> {
  readonly command: C;
  readonly args: CommandArgs[C];
}
export type Invocation = { readonly [C in Command]: InvocationOf<C> }[Command];

const COMMANDS = [
  'org-create',
  'licence-grant',
  'licence-end',
  'licence-list',
  'pending',
  'fulfil',
  'set-name',
  'mfa-reset',
  'restore-owner',
] as const;
type Command = (typeof COMMANDS)[number];
export type ProvisionCommand = Command;

/**
 * The commands that only read: they write nothing, so they write no audit row, and their row of
 * PROVISION_COMMANDS states no action (licence-list: Michael's approval of 16 December 2026,
 * docs/licence-phase-1-build-spec.md section 10, item 9). Every other command states at least one.
 */
export const READ_ONLY_PROVISION_COMMANDS = ['licence-list'] as const;
type ReadOnlyCommand = (typeof READ_ONLY_PROVISION_COMMANDS)[number];

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const LICENCE_OPTIONS = {
  plan: text,
  screens: text,
  until: text,
  from: text,
  reason: text,
  trial: text,
} as const;
const OPTIONS: { readonly [C in Command]: ParseArgsOptionsConfig } = {
  'org-create': {
    'org-name': text,
    timezone: text,
    'site-name': text,
    owner: { type: 'string', multiple: true },
    'request-ref': text,
    'executed-by': text,
    'try-out': flag,
    ...LICENCE_OPTIONS,
  },
  'licence-grant': {
    org: text,
    'org-name': text,
    ...LICENCE_OPTIONS,
    'request-ref': text,
    'executed-by': text,
  },
  'licence-end': {
    org: text,
    'org-name': text,
    licence: text,
    until: text,
    now: flag,
    void: flag,
    'request-ref': text,
    'executed-by': text,
  },
  'licence-list': { org: text },
  pending: { 'executed-by': text },
  fulfil: { username: text, 'confirmed-with': text, 'executed-by': text },
  'set-name': {
    membership: text,
    username: text,
    name: text,
    'request-ref': text,
    'executed-by': text,
  },
  'mfa-reset': { username: text, 'request-ref': text, 'executed-by': text, 'confirmed-with': text },
  'restore-owner': {
    'request-ref': text,
    'executed-by': text,
    'approved-by': text,
    promote: text,
    successor: text,
    replaces: text,
  },
};
type Values = Readonly<Record<string, string | boolean | (string | boolean)[] | undefined>>;

/** Typed, not proven: one person could type two ids (T14). */
const STAFF_ID = /^[a-z][a-z0-9._-]{1,39}$/;
/** No "@" and no space, so no e-mail address or name reaches audit_event.detail. */
const REFERENCE = /^[A-Za-z0-9._:/-]{1,64}$/;
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * An identity-provider username. Never written to the database or the audit log. Against a
 * Cognito user pool the username is the person's e-mail address (scripts/lib/idp.ts), so the
 * second form takes any address in printable ASCII: an invite may carry "o'brien@firm.example",
 * which the first form refuses. No space, no control character and no "=", which separates the
 * username from the name in --owner and --successor.
 */
const USERNAME =
  /^(?:[A-Za-z0-9][A-Za-z0-9._@+-]{0,254}|[\x21-\x3c\x3e\x3f\x41-\x7e]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)$/;
const OrgNameSchema = labelSchema(ABSOLUTE.maxNameLength, 'organisation name');
const SiteNameSchema = labelSchema(ABSOLUTE.maxNameLength, 'site name');

function matching(pattern: RegExp, what: string) {
  return (value: string, option: string): string => {
    if (!pattern.test(value)) throw new UsageError(`${option} must be ${what}`);
    return value;
  };
}
export const staffId = matching(STAFF_ID, 'a staff id: a-z first, then a-z, 0-9, ".", "_", "-"');
export const reference = matching(REFERENCE, 'a reference without "@" or spaces, up to 64');
export const lowerUuid = matching(LOWER_UUID, 'a lower-case UUID');
const username = matching(USERNAME, 'an identity-provider username');

/** A member's display name, as the API checks it (MemberNameSchema): trimmed, 1 to 120. */
export function memberName(value: string, option: string): string {
  const parsed = MemberNameSchema.safeParse(value);
  if (!parsed.success) throw new UsageError(`${option}: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

function label(schema: typeof OrgNameSchema, value: string, option: string): string {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UsageError(`${option}: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

function timeZone(value: string): string {
  let known = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value) && value.length <= 64;
  try {
    if (known) new Intl.DateTimeFormat('en-AU', { timeZone: value });
  } catch {
    known = false;
  }
  if (!known) throw new UsageError('--timezone must be an IANA time zone such as Australia/Sydney');
  return value;
}

/** `<username>=<name>`, split at the first "=". */
function person(value: string, option: string): Person {
  const at = value.indexOf('=');
  if (at < 0) throw new UsageError(`${option} must look like <username>=<name>`);
  return {
    username: username(value.slice(0, at), option),
    name: memberName(value.slice(at + 1), option),
  };
}

export const licenceNumber = matching(
  LICENCE_NUMBER_PATTERN,
  'a licence number such as TNX-7K3M-9QWZ (capital letters)',
);

/** A count of screens in plain digits, 1 to LICENCE_SCREENS_MAX: no sign, point, exponent or space. */
export function screenCount(value: string, option: string): number {
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > LICENCE_SCREENS_MAX) {
    throw new UsageError(
      `${option} must be a whole number from 1 to ${String(LICENCE_SCREENS_MAX)}, written in digits`,
    );
  }
  return Number(value);
}

/** A staff date: YYYY-MM-DD, a real calendar day, read as that day in Sydney (spec 4.4). */
export function staffDate(value: string, option: string): string {
  try {
    startOfSydneyDay(value);
  } catch {
    throw new UsageError(`${option} must be a real calendar day written YYYY-MM-DD`);
  }
  return value;
}

function closed<T extends string>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  list: readonly T[],
  value: string,
  option: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UsageError(`${option} must be one of ${list.join(', ')}`);
  return parsed.data;
}

/** --org-name of a licence command: compared with the stored name exactly, so taken as typed. */
function storedName(value: string, option: string): string {
  if (value === '') throw new UsageError(`${option} must be the organisation's name`);
  return value;
}

function licenceTerms(values: Values): LicenceTerms {
  const from = optional(values, 'from');
  return {
    plan: closed(LicencePlanSchema, LICENCE_PLANS, required(values, 'plan'), '--plan'),
    screens: screenCount(required(values, 'screens'), '--screens'),
    from: from === undefined ? null : staffDate(from, '--from'),
    until: staffDate(required(values, 'until'), '--until'),
    reason: staffReason(required(values, 'reason')),
  };
}

function staffReason(value: string): LicenceReason {
  if (value === 'trial') {
    throw new UsageError(
      "--reason trial is not taken: a trial is granted with --trial 7 or --trial 30, so it gets the trial's rules",
    );
  }
  return closed(LicenceReasonSchema, STAFF_REASONS, value, '--reason');
}

/**
 * A trial's terms (docs/licence-trials-design.md section 3.8): --trial 7 or 30 with --plan and
 * --screens, 1 to LICENCE_TRIAL_SCREENS_MAX, and none of --until, --from and --reason, which the
 * trial's own rules take the place of.
 */
function trialTerms(values: Values, days: string): TrialTerms {
  const beside = (['until', 'from', 'reason'] as const).filter((o) => values[o] !== undefined);
  if (beside.length > 0) {
    throw new UsageError(
      `--trial takes no ${beside.map((o) => `--${o}`).join(', ')}: a trial starts now, its reason is trial, and its last day follows from the number`,
    );
  }
  const trial = LICENCE_TRIAL_DAYS.find((d) => String(d) === days);
  if (trial === undefined) {
    throw new UsageError(`--trial must be ${LICENCE_TRIAL_DAYS.join(' or ')} (days)`);
  }
  const screens = screenCount(required(values, 'screens'), '--screens');
  if (screens > LICENCE_TRIAL_SCREENS_MAX) {
    throw new UsageError(
      `a trial gives 1 to ${String(LICENCE_TRIAL_SCREENS_MAX)} screens, not ${String(screens)}: a larger evaluation is a licence with --reason pilot`,
    );
  }
  return {
    plan: closed(LicencePlanSchema, LICENCE_PLANS, required(values, 'plan'), '--plan'),
    screens,
    trial,
  };
}

/** licence-grant's terms: a trial (--trial) or a licence. */
function grantTerms(values: Values): LicenceTerms | TrialTerms {
  const days = optional(values, 'trial');
  return days === undefined ? licenceTerms(values) : trialTerms(values, days);
}

/**
 * org-create's licence: exactly one of --try-out, a trial (--trial) and the licence options
 * (approval 13), so an organisation is never a try-out, or a trial, by oversight.
 */
function firstLicence(values: Values): LicenceTerms | TrialTerms | 'try-out' {
  const tryOut = values['try-out'] === true;
  const given = Object.keys(LICENCE_OPTIONS).some((option) => values[option] !== undefined);
  if (tryOut && given) {
    throw new UsageError(
      'give either --try-out, a trial (--trial, --plan, --screens) or the first licence (--plan, --screens, --until, [--from], --reason), not more than one',
    );
  }
  if (!tryOut && !given) {
    throw new UsageError(
      'give --try-out for an organisation with no licence yet, a trial (--trial 7|30, --plan, --screens), or its first licence: --plan, --screens, --until, [--from], --reason',
    );
  }
  return tryOut ? 'try-out' : grantTerms(values);
}

function newEnd(values: Values): LicenceEnd {
  const until = optional(values, 'until');
  const now = values['now'] === true;
  const voided = values['void'] === true;
  if ([until !== undefined, now, voided].filter(Boolean).length !== 1) {
    throw new UsageError('give exactly one of --until <date>, --now or --void');
  }
  if (until !== undefined) return { how: 'until', until: staffDate(until, '--until') };
  return now ? { how: 'now' } : { how: 'void' };
}

function namedOrg(values: Values): NamedOrg {
  return {
    orgId: lowerUuid(required(values, 'org'), '--org'),
    orgName: storedName(required(values, 'org-name'), '--org-name'),
  };
}

function optional(values: Values, option: string): string | undefined {
  const value = values[option];
  return typeof value === 'string' ? value : undefined;
}

function required(values: Values, option: string): string {
  const value = optional(values, option);
  if (value === undefined) throw new UsageError(`--${option} is required`);
  return value;
}

/** Parses `provision-member` arguments (after the script name). Throws UsageError. */
export function parseInvocation(argv: readonly string[]): Invocation {
  const command = argv[0];
  if (command === undefined || !(COMMANDS as readonly string[]).includes(command)) {
    throw new UsageError(
      command === undefined ? 'name a command' : `unknown command ${JSON.stringify(command)}`,
    );
  }
  const options = OPTIONS[command as Command];
  let values: Values;
  let positionals: string[];
  try {
    const parsed = parseArgs({
      args: [...argv],
      options,
      strict: true,
      allowPositionals: true,
      tokens: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
    // parseArgs keeps the last of a repeated option: which one staff meant is not ours to guess.
    const seen = new Set<string>();
    for (const token of parsed.tokens) {
      if (token.kind !== 'option' || options[token.name]?.multiple === true) continue;
      if (seen.has(token.name)) throw new UsageError(`--${token.name} is given more than once`);
      seen.add(token.name);
    }
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const expected = command === 'fulfil' ? 2 : 1;
  if (positionals.length !== expected) {
    throw new UsageError(
      command === 'fulfil' ? 'fulfil takes one invite id' : `${command} takes no positional value`,
    );
  }
  // The one command with no staff id: it changes nothing, and so records nothing.
  if (command === 'licence-list') {
    return {
      command: 'licence-list',
      args: { orgId: lowerUuid(required(values, 'org'), '--org') },
    };
  }
  const executedBy = staffId(required(values, 'executed-by'), '--executed-by');

  switch (command as Exclude<Command, 'licence-list'>) {
    case 'licence-grant':
      return {
        command: 'licence-grant',
        args: {
          ...namedOrg(values),
          ...grantTerms(values),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
        },
      };
    case 'licence-end':
      return {
        command: 'licence-end',
        args: {
          ...namedOrg(values),
          licenceNumber: licenceNumber(required(values, 'licence'), '--licence'),
          end: newEnd(values),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
        },
      };
    case 'org-create': {
      const raw = values['owner'];
      const owners = (Array.isArray(raw) ? raw : []).map((v) => person(String(v), '--owner'));
      if (owners.length < 1 || owners.length > 2) {
        throw new UsageError('name one or two --owner <username>=<name>');
      }
      const distinct = (key: keyof Person) =>
        new Set(owners.map((o) => o[key].toLowerCase())).size === owners.length;
      if (!distinct('username')) throw new UsageError('the two owners need different usernames');
      if (!distinct('name')) throw new UsageError('the two owners need different names');
      return {
        command: 'org-create',
        args: {
          orgName: label(OrgNameSchema, required(values, 'org-name'), '--org-name'),
          timezone: timeZone(required(values, 'timezone')),
          siteName: label(
            SiteNameSchema,
            optional(values, 'site-name') ?? 'Main site',
            '--site-name',
          ),
          owners,
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
          licence: firstLicence(values),
        },
      };
    }
    case 'pending':
      return { command: 'pending', args: { executedBy } };
    case 'fulfil':
      return {
        command: 'fulfil',
        args: {
          inviteId: lowerUuid(positionals[1] ?? '', 'the invite id'),
          username: username(required(values, 'username'), '--username'),
          confirmedWith: reference(required(values, 'confirmed-with'), '--confirmed-with'),
          executedBy,
        },
      };
    case 'set-name': {
      const membership = optional(values, 'membership');
      const user = optional(values, 'username');
      if ((membership === undefined) === (user === undefined)) {
        throw new UsageError('name the member with exactly one of --membership or --username');
      }
      return {
        command: 'set-name',
        args: {
          target:
            membership !== undefined
              ? { membershipId: lowerUuid(membership, '--membership') }
              : { username: username(user ?? '', '--username') },
          name: memberName(required(values, 'name'), '--name'),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
        },
      };
    }
    case 'mfa-reset': {
      const confirmedWith = optional(values, 'confirmed-with');
      return {
        command: 'mfa-reset',
        args: {
          username: username(required(values, 'username'), '--username'),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
          confirmedWith:
            confirmedWith === undefined ? null : reference(confirmedWith, '--confirmed-with'),
        },
      };
    }
    case 'restore-owner': {
      const approvedBy = staffId(required(values, 'approved-by'), '--approved-by');
      if (approvedBy === executedBy) {
        throw new UsageError('--approved-by must name a second person, not --executed-by');
      }
      const approval = {
        requestRef: reference(required(values, 'request-ref'), '--request-ref'),
        executedBy,
        approvedBy,
      };
      const promote = optional(values, 'promote');
      const successor = optional(values, 'successor');
      const replaces = optional(values, 'replaces');
      if (promote !== undefined && successor === undefined && replaces === undefined) {
        return {
          command: 'restore-owner',
          args: { ...approval, mode: 'promote', membershipId: lowerUuid(promote, '--promote') },
        };
      }
      if (promote === undefined && successor !== undefined && replaces !== undefined) {
        return {
          command: 'restore-owner',
          args: {
            ...approval,
            mode: 'successor',
            successor: person(successor, '--successor'),
            replaces: lowerUuid(replaces, '--replaces'),
          },
        };
      }
      throw new UsageError('name either --promote, or both --successor and --replaces');
    }
  }
}

// ----------------------------------------------------------------- commands

export interface Result {
  /** What the CLI prints, line by line. */
  readonly lines: readonly string[];
}

async function enabledAccount(idp: IdpDirectory, name: string): Promise<IdpAccount> {
  const account = await idp.findByUsername(name);
  if (account === null) throw new RefusedError('no identity-provider account has this username');
  if (!account.enabled) throw new RefusedError('the identity-provider account is disabled');
  return account;
}

async function subjectOf(idp: IdpDirectory, name: string): Promise<string> {
  const account = await idp.findByUsername(name);
  if (account === null) throw new RefusedError('no identity-provider account has this username');
  return account.subject;
}

function first<R>(rows: readonly R[]): R {
  const row = rows[0];
  if (row === undefined) throw new Error('the statement returned no row');
  return row;
}

function parseRole(value: string): Role | null {
  const parsed = RoleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** 23505 from 0001's UNIQUE (oidc_sub): one organisation per person, removed rows included. */
// Its own literal and violatedConstraint, not the registry's answer: residual RES-83 in
// docs/security/controls.json.
const SUBJECT_TAKEN = 'membership_oidc_sub_key';

/**
 * A display-name clash (membership_org_display_name_key) becomes a refusal staff can act on, and
 * so does a subject another run added in another organisation after this run's definer read
 * (the membership lock covers one organisation only).
 */
async function named<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const constraint = violatedConstraint(error);
    if (constraint === STAGE_C_CONSTRAINTS.memberNameTaken) {
      throw new RefusedError(
        'Name in use in this organisation; agree a different name with the requester.',
      );
    }
    if (constraint === SUBJECT_TAKEN) {
      throw new RefusedError(
        'this account already has a membership, removed or not (one organisation per person)',
      );
    }
    throw error;
  }
}

/** The audit actions provisioning writes; the last column of PROVISION_COMMANDS names them. */
export type ProvisionAuditAction =
  | 'invite.cancel'
  | 'membership.create'
  | 'membership.update'
  | 'membership.role_change'
  | 'membership.remove'
  | 'membership.mfa_reset'
  | 'org.licence_grant'
  | 'org.licence_end';

/** What a command says about one change; `systemEvent` adds the actor (system) and the result. */
type ProvisionAudit = {
  readonly [A in ProvisionAuditAction]: Pick<
    AuditEventOf<A>,
    'action' | 'objectType' | 'objectId' | 'detail'
  >;
}[ProvisionAuditAction];

/**
 * The audit event of one change, for the command to return: changePreOrg and changeOrgAsMigrator
 * write it on the transaction of the change, before COMMIT.
 */
function systemEvent(event: ProvisionAudit): AuditInput {
  return { actorType: 'system', actorId: null, result: 'success', ...event };
}

// eslint-disable-next-line no-control-regex -- removing control characters is the purpose of this pattern
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** Customer text on a staff terminal: no control or text-direction characters. */
const printable = (value: string): string => value.replace(UNPRINTABLE, '?');

// ------------------------------------------------------------------ licences

/** The longest term of one licence in milliseconds: LICENCE_TERM_MAX_DAYS days of 24 hours. */
export const LICENCE_TERM_MAX_MS = LICENCE_TERM_MAX_DAYS * 86_400_000;

/**
 * The Crockford Base32 alphabet of a licence number (spec 4.3): the digits and the capital
 * letters without I, L, O and U, 32 characters in all.
 */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Draws one licence number. Injectable, so a test can force a collision. */
export type LicenceNumberDraw = () => string;

/**
 * A fresh licence number, `TNX-XXXX-XXXX`: eight characters from eight bytes of node:crypto's
 * random source, each byte's low five bits naming one of the 32 characters. 256 is a multiple
 * of 32, so every character is equally likely (no modulo bias). About 40 bits: enough for
 * uniqueness, which the database holds (licence_grant_number_key); the number is not a secret.
 */
export function drawLicenceNumber(random: (size: number) => Uint8Array = randomBytes): string {
  const characters = Array.from(random(8), (byte) => CROCKFORD.charAt(byte & 31)).join('');
  return `TNX-${characters.slice(0, 4)}-${characters.slice(4)}`;
}

/** How many numbers one licence draws before the command gives up. */
const LICENCE_NUMBER_DRAWS = 5;

const iso = (at: number): string => new Date(at).toISOString();

/** The Sydney calendar day of the instant `at`, YYYY-MM-DD. */
export function sydneyDateOf(at: number): string {
  return lastSydneyDayOf(at + 1);
}

/** Where a licence starts and ends, in epoch milliseconds. */
export interface LicencePeriod {
  readonly startsAt: number;
  readonly endsAt: number;
}

/**
 * A trial that counts now (docs/licence-trials-design.md section 3.6): a licence granted without
 * --from starts at its end, so the customer keeps the rest of the trial and the cover runs on.
 */
export interface RunningTrial {
  readonly licenceNumber: string;
  readonly screens: number;
  readonly endsAt: number;
  /** The organisation's other licences. */
  readonly others: readonly LicenceGrant[];
}

/**
 * The period the dates name, before it is judged: a repeat is compared on this. Without --from it
 * starts at `start`: now, or the end of the trial that counts now.
 */
function periodNamed(terms: Pick<LicenceTerms, 'from' | 'until'>, start: number): LicencePeriod {
  return {
    startsAt: terms.from === null ? start : startOfSydneyDay(terms.from),
    endsAt: endOfSydneyDay(terms.until),
  };
}

function refuseTerm(startsAt: number, endsAt: number): void {
  // In milliseconds, as the database's licence_grant_term_max compares two instants: a term
  // that crosses a change of Sydney's clocks is an hour longer or shorter than its calendar days.
  if (endsAt - startsAt > LICENCE_TERM_MAX_MS) {
    throw new RefusedError(
      `the licence would run from ${iso(startsAt)} to ${iso(endsAt)}, more than ${String(LICENCE_TERM_MAX_DAYS)} days of 24 hours; nothing was written`,
    );
  }
}

/** The Sydney calendar day `days` after the Sydney day of `at`, YYYY-MM-DD. */
function sydneyDayAfter(at: number, days: number): string {
  const [year, month, day] = sydneyDateOf(at).split('-').map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 0) + days))
    .toISOString()
    .slice(0, 10);
}

/** The longest trial, in Sydney days after its first day: also how far its end may move. */
const TRIAL_DAYS_MAX = Math.max(...LICENCE_TRIAL_DAYS);

/**
 * The latest end of a trial that starts at `startsAt` (docs/licence-trials-design.md section 3.3):
 * the end of the 30th Sydney day after its first day. No trial is longer, extended or not.
 */
export function trialLatestEnd(startsAt: number): number {
  return endOfSydneyDay(sydneyDayAfter(startsAt, TRIAL_DAYS_MAX));
}

/**
 * The period of a trial granted at the database's `now` (docs/licence-trials-design.md section
 * 3.3): from now to the end of the 7th or 30th Sydney day after today, so the customer has every
 * day in full and the rest of today besides. Within licence_grant_trial_term's 32 days of 24
 * hours (0029), across a change of Sydney's clocks too.
 */
export function trialPeriod(days: TrialDays, now: number): LicencePeriod {
  return { startsAt: now, endsAt: endOfSydneyDay(sydneyDayAfter(now, days)) };
}

/**
 * The period of a new licence at the database's `now` (spec 4.4): from the first instant of
 * --from in Sydney, or from now, to the first instant of the day after --until. Without --from
 * while `trial` counts, it starts when that trial ends instead (docs/licence-trials-design.md
 * section 3.6), and the refusals below judge that start. Refuses a --from before today in Sydney
 * (the history must read as it happened, spec 4.1), an end at or before the start (a licence that
 * never counts is made with licence-end --void), and a term over LICENCE_TERM_MAX_DAYS days of 24
 * hours.
 */
export function licencePeriod(
  terms: Pick<LicenceTerms, 'from' | 'until'>,
  now: number,
  trial?: RunningTrial,
): LicencePeriod {
  if (terms.from !== null && endOfSydneyDay(terms.from) <= now) {
    throw new RefusedError(
      `--from ${terms.from} is before today in Sydney (${sydneyDateOf(now)}): a licence starts today or later, so its history reads as it happened; nothing was written`,
    );
  }
  const period = periodNamed(terms, trial?.endsAt ?? now);
  if (period.endsAt <= period.startsAt) {
    const moved =
      terms.from === null && trial !== undefined
        ? `: without --from it starts when trial ${trial.licenceNumber} ends`
        : '';
    throw new RefusedError(
      `--until ${terms.until} ends the licence at or before its start (${iso(period.startsAt)})${moved}; nothing was written. To undo a licence that has not started, use licence-end --void`,
    );
  }
  refuseTerm(period.startsAt, period.endsAt);
  return period;
}

/** What licence-end does: set the end, or nothing because it is already so. */
export type PlannedEnd =
  | { readonly change: true; readonly endsAt: number }
  | { readonly change: false; readonly why: string };

/**
 * The new end of a licence at the database's `now` (spec section 5), or why nothing changes.
 * Refuses, before anything is written: a void licence, which is never changed again; --void for a
 * licence that has started (its start at or before `now`: a licence that counted is ended, never
 * undone, so a used trial cannot be voided back into try-out, docs/licence-trials-design.md
 * section 3.5); --now for a licence that has not started (it must never count: --void); --until
 * for a licence that has already ended (a renewal is a new licence, spec 3.5 item 12, so the
 * history reads as it happened), or for an end at or before its start (--void) or before now
 * (--now); and a term over the bound.
 */
export function plannedEnd(
  licence: LicencePeriod & { readonly trial?: boolean },
  end: LicenceEnd,
  now: number,
): PlannedEnd {
  const { startsAt, endsAt } = licence;
  const isVoid = endsAt <= startsAt;
  if (end.how === 'void') {
    if (isVoid) return { change: false, why: 'is already void: it never counted' };
    if (startsAt <= now) {
      throw new RefusedError(
        `the licence has started (it started ${iso(startsAt)}): only a licence that never counted may be voided; ${endsAt <= now ? `it ended at ${iso(endsAt)}` : 'end it with --now'}`,
      );
    }
    return { change: true, endsAt: startsAt };
  }
  if (isVoid) {
    throw new RefusedError(
      'the licence is void: it never counted, and a void licence is never changed again. Grant a new licence instead',
    );
  }
  if (end.how === 'now') {
    if (startsAt >= now) {
      throw new RefusedError(
        `the licence has not started (it starts ${iso(startsAt)}), so it cannot end now: use --void, so it never counts`,
      );
    }
    if (endsAt <= now) return { change: false, why: `already ended at ${iso(endsAt)}` };
    return { change: true, endsAt: now };
  }
  const target = endOfSydneyDay(end.until);
  if (target === endsAt) {
    return {
      change: false,
      why: `already ends at ${iso(endsAt)} (last day ${end.until}, Sydney)`,
    };
  }
  if (endsAt <= now) {
    throw new RefusedError(
      `the licence ended at ${iso(endsAt)}: an ended licence is not given a new end, so its history reads as it happened. Grant a new licence for the new period`,
    );
  }
  if (target <= startsAt) {
    throw new RefusedError(
      `--until ${end.until} would end the licence at or before its start (${iso(startsAt)}): ${startsAt <= now ? 'use --now to end it now' : 'use --void, so it never counts'}`,
    );
  }
  if (target <= now) {
    throw new RefusedError(
      `--until ${end.until} would end the licence before now (${iso(now)}): use --now to end it now`,
    );
  }
  // A trial's last day moves up to the 30th day after its first, and no further: more is a
  // licence (docs/licence-trials-design.md section 3.3).
  if (licence.trial === true && target > trialLatestEnd(startsAt)) {
    throw new RefusedError(
      `--until ${end.until} is past a trial's longest: its last day can be ${lastSydneyDayOf(trialLatestEnd(startsAt))} (Sydney) at the latest, the ${String(TRIAL_DAYS_MAX)}th day after its first; nothing was written. More than that is a licence`,
    );
  }
  refuseTerm(startsAt, target);
  return { change: true, endsAt: target };
}

/** One licence of the organisation, as the tool reads it inside the organisation. */
interface LicenceRow {
  readonly licence_number: string;
  readonly plan: string;
  readonly screens: number;
  readonly starts_at: Date;
  readonly ends_at: Date;
  readonly reason: string;
}

const LICENCE_COLUMNS = 'licence_number, plan, screens, starts_at, ends_at, reason';

/** The database's clock, to the millisecond: the instants this tool writes carry no finer part. */
async function databaseNow(tx: OrgTx): Promise<number> {
  return first(
    (await tx.query<{ now: Date }>("SELECT date_trunc('milliseconds', now()) AS now")).rows,
  ).now.getTime();
}

/** The licence of the organisation recorded under this request reference, if any. */
async function licenceOfRequest(tx: OrgTx, requestRef: string): Promise<LicenceRow | undefined> {
  return (
    await tx.query<LicenceRow>(
      `SELECT ${LICENCE_COLUMNS} FROM licence_grant
       WHERE org_id = app_org_id() AND request_ref = $1`,
      [requestRef],
    )
  ).rows[0];
}

/** The organisation's licences, in the order the report prints them. */
async function licenceRows(tx: OrgTx): Promise<LicenceRow[]> {
  return (
    await tx.query<LicenceRow>(
      `SELECT ${LICENCE_COLUMNS} FROM licence_grant
       WHERE org_id = app_org_id() ORDER BY starts_at, licence_number`,
    )
  ).rows;
}

/** A licence row as the state rules read it. */
const grantOf = (row: LicenceRow): LicenceGrant => ({
  screens: row.screens,
  startsAt: row.starts_at.getTime(),
  endsAt: row.ends_at.getTime(),
  trial: row.reason === 'trial',
});

/**
 * The organisation's trial that is not void, if any: the row licence_grant_one_trial (0029)
 * allows one of, by that index's own predicate, so what the index refuses is what this finds.
 */
async function trialOf(tx: OrgTx): Promise<LicenceRow | undefined> {
  return (
    await tx.query<LicenceRow>(
      `SELECT ${LICENCE_COLUMNS} FROM licence_grant
       WHERE org_id = app_org_id() AND reason = 'trial' AND ends_at > starts_at`,
    )
  ).rows[0];
}

/** One trial per organisation, ended or not (docs/licence-trials-design.md section 3.5). */
function secondTrial(trial: LicenceRow): RefusedError {
  return new RefusedError(
    `the organisation already has a trial, licence ${describeLicence(trial)}: an organisation has one trial, ended or not; nothing was written. A further evaluation is a licence with --reason pilot`,
  );
}

interface NewLicence extends LicencePeriod {
  readonly plan: LicencePlan;
  readonly screens: number;
  readonly reason: LicenceReason;
  readonly requestRef: string;
  readonly executedBy: string;
}

/**
 * The licence a command writes at the database's `now`: a trial's own period and reason, or the
 * licence's, which without --from starts at the end of `running`, the trial that counts now.
 */
function newLicence(
  terms: LicenceTerms | TrialTerms,
  now: number,
  running: RunningTrial | undefined,
  by: { readonly requestRef: string; readonly executedBy: string },
): NewLicence {
  return {
    ...('trial' in terms ? trialPeriod(terms.trial, now) : licencePeriod(terms, now, running)),
    plan: terms.plan,
    screens: terms.screens,
    reason: 'trial' in terms ? 'trial' : terms.reason,
    requestRef: by.requestRef,
    executedBy: by.executedBy,
  };
}

/**
 * Inserts one licence in the organisation of `tx`, under a fresh number. One statement that
 * skips a conflicting row instead of failing (a failed statement would end the transaction): when
 * it inserts nothing, a concurrent run committed a row after this run looked, or the number is
 * taken. In this order: the organisation already has a licence under this request reference,
 * which is returned (a repeat); a trial meets the organisation's trial that is not void
 * (licence_grant_one_trial, 0029), which is refused as the check before the insert refuses it,
 * never as a fault; else another number is drawn, LICENCE_NUMBER_DRAWS times at most. The clause
 * names no target, so each of the three is skipped, not raised.
 */
async function insertLicence(
  tx: OrgTx,
  licence: NewLicence,
  draw: LicenceNumberDraw,
): Promise<{ readonly inserted: string } | { readonly existing: LicenceRow }> {
  for (let attempt = 0; attempt < LICENCE_NUMBER_DRAWS; attempt += 1) {
    const number = draw();
    if (!LICENCE_NUMBER_PATTERN.test(number)) {
      throw new Error(
        `the licence number draw gave ${JSON.stringify(number)}, not a licence number`,
      );
    }
    const inserted = await tx.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
       VALUES (app_org_id(), $1, $2, $3, $4::timestamptz, $5::timestamptz, $6, $7, $8)
       ON CONFLICT DO NOTHING`,
      [
        number,
        licence.plan,
        licence.screens,
        iso(licence.startsAt),
        iso(licence.endsAt),
        licence.reason,
        licence.requestRef,
        licence.executedBy,
      ],
    );
    if (inserted.rowCount === 1) return { inserted: number };
    const existing = await licenceOfRequest(tx, licence.requestRef);
    if (existing !== undefined) return { existing };
    if (licence.reason === 'trial') {
      const trial = await trialOf(tx);
      if (trial !== undefined) throw secondTrial(trial);
    }
  }
  throw new Error(
    `no free licence number after ${String(LICENCE_NUMBER_DRAWS)} draws; nothing was written. Run the command again`,
  );
}

function grantEvent(orgId: string, number: string, licence: NewLicence): AuditInput {
  return systemEvent({
    action: 'org.licence_grant',
    objectType: 'organization',
    objectId: orgId,
    detail: {
      licenceNumber: number,
      plan: licence.plan,
      screens: licence.screens,
      startsAt: iso(licence.startsAt),
      endsAt: iso(licence.endsAt),
      reason: licence.reason,
      requestRef: licence.requestRef,
      executedBy: licence.executedBy,
    },
  });
}

const plural = (count: number, one: string): string =>
  `${String(count)} ${one}${count === 1 ? '' : 's'}`;

function describeLicence(row: LicenceRow): string {
  return `${row.licence_number} (${row.plan}, ${plural(row.screens, 'screen')}, ${iso(row.starts_at.getTime())} to ${iso(row.ends_at.getTime())}, reason ${row.reason})`;
}

/** `value` as one word of a POSIX shell command line. */
const shellWord = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

type Organisation = { readonly id: string; readonly name: string };

/**
 * How to end the trial `running`, which `licence` runs into: the day before the licence starts, or
 * now when it counts already, so no day before the licence is left without one. When the licence
 * ends before the trial and no other counts then, a warning comes first. `lead` begins the line
 * above the command. The command has no `npm run`: on AWS staff start it another way.
 */
function endOfTrial(
  licence: LicencePeriod,
  running: RunningTrial,
  org: Organisation,
  now: number,
  lead = '',
): string[] {
  const [when, end] =
    licence.startsAt > now
      ? ['the day before the licence starts', `--until ${lastSydneyDayOf(licence.startsAt)}`]
      : ['now', '--now'];
  const locks =
    licence.endsAt < running.endsAt &&
    !running.others.some((other) => counts(other, licence.endsAt));
  return [
    ...(locks
      ? [
          `Ending the trial early leaves the organisation locked after the licence's last day, ${lastSydneyDayOf(licence.endsAt)} (Sydney): the trial would have run until ${lastSydneyDayOf(running.endsAt)}.`,
        ]
      : []),
    `${lead}To end the trial ${when}, run this the way you ran this command:`,
    `  licence-end --org ${org.id} --org-name ${shellWord(printable(org.name))} --licence ${running.licenceNumber} ${end} --request-ref <ref> --executed-by <staff>`,
  ];
}

/**
 * What licence-grant says of a licence written while the trial `running` counts
 * (docs/licence-trials-design.md section 3.6): that it starts when the trial ends, with its first
 * day, or, when it starts earlier, that the two add up until the earlier of their last days, with
 * the command that ends the trial (endOfTrial). Nothing when no trial counts or the licence starts
 * later.
 */
export function trialNotes(
  licence: Pick<NewLicence, 'startsAt' | 'endsAt' | 'screens'>,
  running: RunningTrial | undefined,
  org: Organisation,
  now: number,
): string[] {
  if (running === undefined || licence.startsAt > running.endsAt) return [];
  const last = lastSydneyDayOf(running.endsAt);
  if (licence.startsAt === running.endsAt) {
    return [
      `The licence starts when trial ${running.licenceNumber} ends: the trial's last day is ${last} and the licence's first day is ${sydneyDateOf(licence.startsAt)} (Sydney).`,
    ];
  }
  const until =
    licence.endsAt < running.endsAt
      ? `the licence's last day, ${lastSydneyDayOf(licence.endsAt)}`
      : `the trial's last day, ${last}`;
  return endOfTrial(
    licence,
    running,
    org,
    now,
    `The licence and trial ${running.licenceNumber} add up from ${sydneyDateOf(licence.startsAt)} until ${until} (Sydney): this licence's ${plural(licence.screens, 'screen')} and the trial's ${String(running.screens)}. `,
  );
}

/**
 * What staff read after every licence change and for licence-list (spec section 5): the
 * organisation, each of its licences with its Sydney days and its instants in UTC, its state
 * from licenceStateOf at the database's clock, a warning when more screens are connected than the
 * limit (saying, while active, how many of those added last are parked), and a warning when a
 * coming start or end of a licence would park more screens than now, one line for each, with its
 * Sydney day (limitDropsOf; docs/licence-parked-screens-design.md section 3.10). Connected screens are
 * live player registrations, which the migrator reads: no new grant, and no screen is named.
 * Every read is inside the organisation, under row-level security.
 */
async function licenceReport(
  tx: OrgTx,
  org: { readonly id: string; readonly name: string },
): Promise<string[]> {
  const now = await databaseNow(tx);
  const rows = await licenceRows(tx);
  const connected = first(
    (
      await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM player_registration
         WHERE org_id = app_org_id() AND revoked_at IS NULL`,
      )
    ).rows,
  ).n;
  const grants = rows.map(grantOf);
  const state = licenceStateOf(grants, now);
  const lines = [
    `Organisation ${JSON.stringify(printable(org.name))} (${org.id}): ${plural(rows.length, 'licence')}.`,
  ];
  for (const [index, row] of rows.entries()) {
    const grant = grants[index] ?? { screens: row.screens, startsAt: 0, endsAt: 0, trial: false };
    const status = licenceStatusOf(grant, now);
    const days =
      status === 'void'
        ? 'never counted'
        : `first day ${sydneyDateOf(grant.startsAt)}, last day ${lastSydneyDayOf(grant.endsAt)} (Sydney)`;
    lines.push(
      `  ${row.licence_number}  ${row.plan}${row.reason === 'trial' ? '  trial' : ''}  ${plural(row.screens, 'screen')}  ${status}  ${days}  ${iso(grant.startsAt)} to ${iso(grant.endsAt)} (UTC)`,
    );
  }
  if (state.state === 'active' && state.activeUntil !== null) {
    lines.push(
      `State: active, limit ${plural(state.limit, 'screen')}, active until ${iso(state.activeUntil)} (last day ${lastSydneyDayOf(state.activeUntil)}, Sydney).`,
    );
  } else if (state.state === 'locked' && state.lockedSince !== null) {
    lines.push(
      `State: locked since ${iso(state.lockedSince)} (last day ${lastSydneyDayOf(state.lockedSince)}, Sydney), limit 0 screens.`,
    );
  } else {
    lines.push('State: try-out (no licence has counted yet), limit 0 screens.');
  }
  lines.push(`Screens connected: ${String(connected)}.`);
  if (connected > state.limit) {
    // While active, the screens over the limit are parked: the ones added last
    // (docs/licence-parked-screens-design.md section 3.10). In try-out or locked nothing is.
    const parked =
      state.state === 'active' ? `: ${addedLast(connected - state.limit, 'is', 'are')} parked` : '';
    lines.push(
      `WARNING: ${plural(connected, 'screen')} connected, more than the limit of ${String(state.limit)}${parked}.`,
    );
  }
  // Every coming drop of the limit that would park more screens, at any distance (shared
  // decision 3: staff's tool warns whenever a change leaves the customer over the limit, now or
  // later), so a change that causes a later drop shows even while an earlier one is pending.
  for (const drop of limitDropsOf(grants, now, connected)) {
    lines.push(
      `WARNING: from ${sydneyDateOf(drop.at)} (Sydney) the limit will be ${plural(drop.limit, 'screen')} and ${String(connected)} are connected: ${addedLast(connected - drop.limit, 'will be', 'will be')} parked then, unless screens are disconnected or another licence is granted.`,
    );
  }
  return lines;
}

/** "the one added last is" or "the 5 added last are", for the warning lines. */
function addedLast(count: number, one: string, many: string): string {
  return count === 1 ? `the one added last ${one}` : `the ${String(count)} added last ${many}`;
}

/**
 * Reads the organisation a licence command names, as tinnox_definer (D25): by its id and its
 * name exactly as stored, compared in the statement, so a name that does not match never leaves
 * the database. An unknown id and a wrong name get the same refusal, which names neither the
 * organisation the id belongs to nor its name: a mistyped id must not show another customer's.
 */
async function namedOrganisation(pool: MigratorPool, pre: PreOrgTx, args: NamedOrg) {
  const org = await asDefiner(
    pool,
    pre,
    async (definer) =>
      (
        await definer.query<{ org_id: string; name: string }>(
          'SELECT o.id AS org_id, o.name FROM public.organization o WHERE o.id = $1 AND o.name = $2',
          [args.orgId, args.orgName],
        )
      ).rows[0],
  );
  if (org === undefined) {
    throw new RefusedError(
      'the organisation id and name do not match: no organisation has this id with this name. Nothing was written; check both against the request',
    );
  }
  return org;
}

export interface OrgCreateResult extends Result {
  readonly orgId: OrgId;
  readonly siteId: string;
  /** In the order of --owner. */
  readonly ownerIds: readonly string[];
  /** The first licence's number; null for a try-out. */
  readonly licenceNumber: string | null;
}

/**
 * A new customer: the organisation, its site, one or two Owners and, unless it is a try-out, its
 * first licence or its trial, all in one transaction with their audit rows. A new organisation is
 * in try-out and has no trial, so its trial needs none of licence-grant's checks.
 */
export async function orgCreate(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: OrgCreateArgs,
  draw: LicenceNumberDraw = drawLicenceNumber,
): Promise<OrgCreateResult> {
  const subjects: string[] = [];
  for (const owner of args.owners)
    subjects.push((await enabledAccount(idp, owner.username)).subject);
  // The one organisation id that no lookup returns: this command creates the organisation (D25).
  const orgId = newOrgId();
  return changeOrgAsMigrator(pool, orgId, provisionStatement('org-create'), async (tx) => {
    await lockOrgMembership(tx);
    const taken = await asDefiner(pool, tx, (definer) =>
      definer.query('SELECT 1 FROM public.membership WHERE oidc_sub = ANY($1::text[])', [subjects]),
    );
    if (taken.rows.length > 0) {
      throw new RefusedError(
        'an owner account already has a membership, removed or not (one organisation per person)',
      );
    }
    // Judged before anything is written; the instants are the database's (spec 3.5, item 8).
    const licence =
      args.licence === 'try-out'
        ? null
        : newLicence(args.licence, await databaseNow(tx), undefined, args);
    await tx.query('INSERT INTO organization (id, name) VALUES (app_org_id(), $1)', [args.orgName]);
    // display.site_id is NOT NULL and no route creates sites.
    const site = first(
      (
        await tx.query<{ id: string }>(
          'INSERT INTO site (org_id, name, timezone) VALUES (app_org_id(), $1, $2) RETURNING id',
          [args.siteName, args.timezone],
        )
      ).rows,
    );
    const ownerIds: string[] = [];
    const created: AuditInput[] = [];
    for (const [index, owner] of args.owners.entries()) {
      const { id } = first(
        (
          await named(
            tx.query<{ id: string }>(
              `INSERT INTO membership (org_id, oidc_sub, role, display_name)
               VALUES (app_org_id(), $1, 'owner', $2) RETURNING id`,
              [subjects[index], owner.name],
            ),
          )
        ).rows,
      );
      ownerIds.push(id);
      created.push(
        systemEvent({
          action: 'membership.create',
          objectType: 'membership',
          objectId: id,
          detail: {
            role: 'owner',
            inviteId: null,
            reactivated: false,
            requestRef: args.requestRef,
            executedBy: args.executedBy,
            reason: 'org_create',
          },
        }),
      );
    }
    let licenceNumber: string | null = null;
    if (licence !== null) {
      const written = await insertLicence(tx, licence, draw);
      // The organisation is new: no licence of it can hold this request reference.
      if (!('inserted' in written)) throw new Error('a new organisation already had a licence');
      licenceNumber = written.inserted;
      created.push(grantEvent(orgId, licenceNumber, licence));
    }
    return {
      value: {
        orgId,
        siteId: site.id,
        ownerIds,
        licenceNumber,
        lines: [
          `Organisation ${orgId} created with site ${site.id}.`,
          ...ownerIds.map((id, index) => `Owner ${index + 1}: membership ${id}`),
          licenceNumber === null
            ? 'A try-out: no licence was written.'
            : `Licence ${licenceNumber} written.`,
          ...(await licenceReport(tx, { id: orgId, name: args.orgName })),
        ],
      },
      audit: created,
    };
  });
}

/**
 * licence-grant's refusal of a repeat whose request reference already holds a licence that
 * differs from the command: a RefusedError, so the CLI answers it as any other. `endOnly` when
 * the two differ in the end alone, the one thing licence-end changes: the command's own licence,
 * ended, voided or extended since. The development seed leaves such a licence as it is.
 */
export class LicenceDiffersError extends RefusedError {
  readonly licenceNumber: string;
  readonly endOnly: boolean;

  constructor(message: string, licenceNumber: string, endOnly: boolean) {
    super(message);
    this.licenceNumber = licenceNumber;
    this.endOnly = endOnly;
  }
}

export interface LicenceResult extends Result {
  readonly licenceNumber: string;
  /** False when the run found its change already made and wrote nothing. */
  readonly written: boolean;
}

/**
 * Gives an organisation one more licence (spec section 5), or its trial
 * (docs/licence-trials-design.md sections 3.5, 3.6 and 4.5): a trial only while the organisation
 * is in try-out and has no trial that is not void; a licence without --from while a trial counts
 * starts when the trial ends. Safe to run again: a licence already
 * recorded under the request reference is answered, not written twice. It reads no identity
 * provider: the command's table lists it with the others, and `grantLicence` is what the
 * development seed calls (scripts/seed.ts), so the seed's licences are written, audited and
 * repeated exactly as staff's are.
 */
export async function licenceGrant(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceGrantArgs,
  draw: LicenceNumberDraw = drawLicenceNumber,
): Promise<LicenceResult> {
  return grantLicence(pool, args, draw);
}

/** licence-grant without the identity-provider directory it never reads. */
export async function grantLicence(
  pool: MigratorPool,
  args: LicenceGrantArgs,
  draw: LicenceNumberDraw = drawLicenceNumber,
): Promise<LicenceResult> {
  return changePreOrg<LicenceResult>(
    pool,
    provisionStatement('licence-grant'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      // The organisation's own id, from its row: never the argument (D25).
      const tx = await enterOrg(org.org_id);
      const now = await databaseNow(tx);
      const report = () => licenceReport(tx, { id: args.orgId, name: org.name });

      // A repeat (the same request reference) writes nothing. It is the same licence when what
      // this command names is what was written. With no --from the start was the earlier run's
      // (its now, or the end of the trial that counted then), and a trial's end follows from it.
      const repeat = async (earlier: LicenceRow) => {
        const start = earlier.starts_at.getTime();
        const asked =
          'trial' in args
            ? { reason: 'trial', ...trialPeriod(args.trial, start) }
            : { reason: args.reason, ...periodNamed(args, start) };
        const sameButEnd =
          earlier.plan === args.plan &&
          earlier.screens === args.screens &&
          earlier.reason === asked.reason &&
          start === asked.startsAt;
        if (!sameButEnd || earlier.ends_at.getTime() !== asked.endsAt) {
          throw new LicenceDiffersError(
            `request reference ${args.requestRef} already has licence ${describeLicence(earlier)}, which differs from this command; nothing was written. A new licence needs its own request reference; licence-end changes an end`,
            earlier.licence_number,
            sameButEnd,
          );
        }
        return {
          value: {
            licenceNumber: earlier.licence_number,
            written: false,
            lines: [
              `Licence ${earlier.licence_number} was already written for request reference ${args.requestRef}; nothing changed.`,
              ...(await report()),
            ],
          },
          audit: unaudited('nothing_changed'),
        };
      };

      const earlier = await licenceOfRequest(tx, args.requestRef);
      if (earlier !== undefined) return repeat(earlier);
      const trial = await trialOf(tx);
      let running: RunningTrial | undefined;
      if ('trial' in args) {
        // Judged inside the organisation, before anything is written (design section 4.5). No
        // lock is held (RES-145): a trial another run commits after this look meets
        // licence_grant_one_trial, which insertLicence answers with the same refusal.
        if (trial !== undefined) throw secondTrial(trial);
        const { state } = licenceStateOf((await licenceRows(tx)).map(grantOf), now);
        if (state !== 'tryout') {
          throw new RefusedError(
            `the organisation is not in try-out (${state === 'active' ? 'a licence counts now' : 'its licence has ended'}): a trial is only for an organisation no licence has counted for yet; nothing was written. A further evaluation is a licence with --reason pilot`,
          );
        }
      } else if (trial !== undefined && counts(grantOf(trial), now)) {
        running = {
          licenceNumber: trial.licence_number,
          screens: trial.screens,
          endsAt: trial.ends_at.getTime(),
          others: (await licenceRows(tx))
            .filter((row) => row.licence_number !== trial.licence_number)
            .map(grantOf),
        };
      }
      const licence = newLicence(args, now, running, args);
      const written = await insertLicence(tx, licence, draw);
      if ('existing' in written) return repeat(written.existing);
      return {
        value: {
          licenceNumber: written.inserted,
          written: true,
          lines: [
            `Licence ${written.inserted} written.`,
            ...trialNotes(licence, running, { id: args.orgId, name: org.name }, now),
            ...(await report()),
          ],
        },
        audit: grantEvent(args.orgId, written.inserted, licence),
      };
    },
  );
}

/**
 * Sets a licence's end again (spec section 5): to the end of a Sydney day, to now, or to its
 * start (void). One conditional UPDATE that names the organisation, the licence and the end this
 * run read, so a change another run made in between is never overwritten.
 */
export async function licenceEnd(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceEndArgs,
): Promise<LicenceResult> {
  return changePreOrg<LicenceResult>(
    pool,
    provisionStatement('licence-end'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      const tx = await enterOrg(org.org_id);
      const now = await databaseNow(tx);
      // Under row-level security: another organisation's licence is not found, as one never issued.
      const licence = (
        await tx.query<LicenceRow & { readonly ends_exact: string }>(
          `SELECT ${LICENCE_COLUMNS},
                to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact
         FROM licence_grant WHERE org_id = app_org_id() AND licence_number = $1`,
          [args.licenceNumber],
        )
      ).rows[0];
      if (licence === undefined) {
        throw new RefusedError(
          `the organisation has no licence numbered ${args.licenceNumber}; nothing was written (licence-list --org lists its licences)`,
        );
      }
      const startsAt = licence.starts_at.getTime();
      const endsAt = licence.ends_at.getTime();
      const plan = plannedEnd(
        { startsAt, endsAt, trial: licence.reason === 'trial' },
        args.end,
        now,
      );
      if (!plan.change) {
        return {
          value: {
            licenceNumber: args.licenceNumber,
            written: false,
            lines: [
              `Licence ${args.licenceNumber} ${plan.why}; nothing changed.`,
              ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
            ],
          },
          audit: unaudited('nothing_changed'),
        };
      }
      // --void sets the end to the stored start, to the microsecond; the others to an instant of
      // this tool's, to the millisecond. The end this run read is compared exactly, as text.
      const changed = await tx.query(
        `UPDATE licence_grant SET ends_at = coalesce($3::timestamptz, starts_at)
       WHERE org_id = app_org_id() AND licence_number = $1 AND ends_at = $2::timestamptz`,
        [args.licenceNumber, licence.ends_exact, args.end.how === 'void' ? null : iso(plan.endsAt)],
      );
      if (changed.rowCount !== 1) {
        throw new RefusedError(
          `another change to licence ${args.licenceNumber} got there first: its end is no longer the one this run read (${iso(endsAt)}). Nothing was written; run licence-list and decide again`,
        );
      }
      return {
        value: {
          licenceNumber: args.licenceNumber,
          written: true,
          lines: [
            `Licence ${args.licenceNumber} now ends at ${iso(plan.endsAt)} (was ${iso(endsAt)}).`,
            ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
          ],
        },
        audit: systemEvent({
          action: 'org.licence_end',
          objectType: 'organization',
          objectId: args.orgId,
          detail: {
            licenceNumber: args.licenceNumber,
            previousEndsAt: iso(endsAt),
            endsAt: iso(plan.endsAt),
            how: args.end.how,
            requestRef: args.requestRef,
            executedBy: args.executedBy,
          },
        }),
      };
    },
  );
}

/**
 * Prints an organisation's licences and state (spec section 5). Reads only: it writes nothing,
 * so no audit row (approval 9). It reads as every licence command does: the organization row as
 * tinnox_definer, then the licences inside the organisation, as the migrator under row-level
 * security.
 */
export async function licenceList(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceListArgs,
): Promise<Result> {
  return changePreOrg(pool, provisionStatement('licence-list'), async (pre, enterOrg) => {
    const org = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (
          await definer.query<{ org_id: string; name: string }>(
            'SELECT o.id AS org_id, o.name FROM public.organization o WHERE o.id = $1',
            [args.orgId],
          )
        ).rows[0],
    );
    if (org === undefined) throw new RefusedError('no organisation has this id');
    const tx = await enterOrg(org.org_id);
    return {
      value: { lines: await licenceReport(tx, { id: args.orgId, name: org.name }) },
      audit: unaudited('nothing_changed'),
    };
  });
}

export interface PendingInvite {
  readonly id: string;
  readonly reference: string;
  readonly orgId: OrgId;
  readonly orgName: string;
  readonly role: string;
  readonly name: string;
  readonly email: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}
export interface PendingResult extends Result {
  readonly expired: number;
  readonly invites: readonly PendingInvite[];
}

/** Text a customer typed, as `pending` shows it: "?" also for what a command line would run. */
const uncommanded = (value: string): string => printable(value).replace(COMMAND_CHARACTERS, '?');
const holdsCommand = (value: string): boolean => value.search(COMMAND_CHARACTERS) !== -1;

/**
 * The daily run: expires every invite past its date (the guard deletes its name and e-mail
 * address), then lists the pending invites of every organisation.
 */
export async function pending(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: PendingArgs,
): Promise<PendingResult> {
  return changePreOrg(pool, provisionStatement('pending'), async (tx) => {
    // As the definer throughout: there is no organisation context, and the expiry and its audit
    // rows span every organisation (its 0013 UPDATE (status) on member_invite, its INSERT on
    // audit_event). No membership lock: only member_invite rows change, and an invite a
    // concurrent fulfil or cancel holds FOR UPDATE is skipped by the READ COMMITTED re-check.
    // The one statement in the TypeScript tree that inserts into audit_event outside sec.ts (D25):
    // the statement below is named, whole, in RAW_AUDIT_INSERTS of eslint.config.js, so a change to it is a
    // change to that entry, and its row has the shape AuditEventShapes gives invite.cancel.
    // So this change returns no event (changePreOrg would write the rows a second time): it
    // returns the statement's own result, below.
    const { expired, rows } = await asDefiner(pool, tx, async (definer) => {
      const expired = await definer.query(
        `WITH closed AS (
         UPDATE public.member_invite i SET status = 'expired'
         WHERE i.status = 'pending' AND i.expires_at <= now()
         RETURNING i.id, i.org_id, i.role
       )
       INSERT INTO public.audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result, detail)
       SELECT closed.org_id, 'system', NULL, 'invite.cancel', 'invite', closed.id::text, 'success',
              jsonb_build_object('role', closed.role, 'reason', 'expired', 'executedBy', $1::text)
       FROM closed`,
        [args.executedBy],
      );
      const { rows } = await definer.query<{
        id: string;
        org_id: string;
        org_name: string;
        role: string;
        name: string;
        email: string;
        created_at: Date;
        expires_at: Date;
      }>(
        `SELECT i.id, i.org_id, o.name AS org_name, i.role, i.name, i.email, i.created_at, i.expires_at
       FROM public.member_invite i JOIN public.organization o ON o.id = i.org_id
       WHERE i.status = 'pending'
       ORDER BY i.created_at, i.id`,
      );
      return { expired, rows };
    });
    const invites = rows.map((r) => ({
      id: r.id,
      reference: inviteReference(r.id),
      orgId: r.org_id,
      orgName: r.org_name,
      role: r.role,
      name: r.name,
      email: r.email,
      createdAt: r.created_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
    }));
    const count = expired.rowCount ?? 0;
    return {
      value: {
        expired: count,
        invites,
        lines: [
          `Expired ${count} invite(s); their names and e-mail addresses are deleted.`,
          `Pending invites: ${invites.length}`,
          ...invites.flatMap((i) => [
            `  ${i.reference}  ${i.role}  ${uncommanded(i.name)} <${uncommanded(i.email)}>  ` +
              `${printable(i.orgName)}  requested ${i.createdAt}  expires ${i.expiresAt}  invite ${i.id}`,
            ...(holdsCommand(i.email)
              ? [
                  '    This address holds characters that a command line would run. Do not type or paste it into a command. Ask the customer to cancel this invite and send a new one with a plain address.',
                ]
              : holdsCommand(i.name)
                ? [
                    '    This name holds characters that a command line would run; they are shown as ?. Do not type or paste it into a command.',
                  ]
                : []),
          ]),
        ],
      },
      // One audit row per expired invite, written by the expiry statement itself: changePreOrg
      // takes the database's count of them, and refuses the run if it is none. With nothing
      // past its date the statement changed no invite and wrote no row.
      audit: count > 0 ? auditedInSql(expired, 'invite.cancel') : unaudited('nothing_changed'),
    };
  });
}

export interface FulfilResult extends Result {
  readonly membershipId: string;
  readonly orgId: OrgId;
  readonly role: Role;
  readonly reactivated: boolean;
}

/**
 * Completes an invite with the identity-provider account staff created for it. Refuses, leaving
 * the invite pending and writing nothing, when the invite is closed or expired, the account's
 * e-mail address differs from the invite's, the inviter was removed or can no longer give the
 * role, the account belongs to another organisation, or it is already an active member here.
 */
export async function fulfil(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: FulfilArgs,
): Promise<FulfilResult> {
  const account = await enabledAccount(idp, args.username);
  const accountEmail = account.email?.trim().toLowerCase() ?? '';
  if (accountEmail === '') {
    throw new RefusedError('the identity-provider account has no e-mail address');
  }
  return changePreOrg(pool, provisionStatement('fulfil'), async (pre, enterOrg) => {
    const found = await asDefiner(pool, pre, async (definer) => ({
      invite: (
        await definer.query<{ org_id: string }>(
          'SELECT org_id FROM public.member_invite WHERE id = $1',
          [args.inviteId],
        )
      ).rows[0],
      orgs: (
        await definer.query<{ org_id: string }>(
          'SELECT org_id FROM public.membership WHERE oidc_sub = $1',
          [account.subject],
        )
      ).rows.map((r) => r.org_id),
    }));
    if (found.invite === undefined) throw new RefusedError('no invite has this id');
    const orgId = found.invite.org_id;
    // UNIQUE (oidc_sub): removed rows are never deleted, so one organisation per person.
    if (found.orgs.some((org) => org !== orgId)) {
      throw new RefusedError(
        'this account has a membership in another organisation, removed or not; the invite stays pending (tell only TINNOX staff)',
      );
    }
    const tx = await enterOrg(orgId);
    await lockOrgMembership(tx);

    const invite = (
      await tx.query<{
        role: string;
        name: string | null;
        email: string | null;
        status: string;
        invited_by: string;
        expired: boolean;
      }>(
        `SELECT role, name, email, status, invited_by, expires_at <= now() AS expired
         FROM member_invite WHERE id = $1 AND org_id = app_org_id() FOR UPDATE`,
        [args.inviteId],
      )
    ).rows[0];
    if (invite === undefined || invite.status !== 'pending' || invite.name === null) {
      throw new RefusedError(`the invite is not pending (${invite?.status ?? 'gone'})`);
    }
    if (invite.expired) throw new RefusedError('the invite has expired; ask for a new one');
    if ((invite.email ?? '').trim().toLowerCase() !== accountEmail) {
      throw new RefusedError(
        "the account's e-mail address differs from the invite's; confirm the person with the requester",
      );
    }
    const role = parseRole(invite.role);
    const inviter = (
      await tx.query<{ role: string; removed: boolean }>(
        `SELECT role, removed_at IS NOT NULL AS removed
         FROM membership WHERE id = $1 AND org_id = app_org_id()`,
        [invite.invited_by],
      )
    ).rows[0];
    const inviterRole = inviter === undefined ? null : parseRole(inviter.role);
    if (
      role === null ||
      inviter === undefined ||
      inviter.removed ||
      inviterRole === null ||
      !grantableRoles(inviterRole, 'invite').includes(role)
    ) {
      throw new RefusedError(
        'the person who requested the invite was removed or can no longer give this role; the organisation requests it again',
      );
    }

    const here = (
      await tx.query<{ id: string; removed: boolean }>(
        `SELECT id, removed_at IS NOT NULL AS removed FROM membership
         WHERE oidc_sub = $1 AND org_id = app_org_id() FOR NO KEY UPDATE`,
        [account.subject],
      )
    ).rows[0];
    if (here !== undefined && !here.removed) {
      throw new RefusedError('this account is already an active member of the organisation');
    }
    let membershipId: string;
    if (here !== undefined) {
      // The person comes back: the invite's role and name, signed in "never", and the cut-off
      // (sessions_valid_after) kept, so their old sessions stay ended.
      await named(
        tx.query(
          `UPDATE membership
           SET role = $2, display_name = $3, removed_at = NULL, removed_by = NULL,
               first_signed_in_at = NULL
           WHERE id = $1 AND org_id = app_org_id()`,
          [here.id, role, invite.name],
        ),
      );
      membershipId = here.id;
    } else {
      membershipId = first(
        (
          await named(
            tx.query<{ id: string }>(
              `INSERT INTO membership (org_id, oidc_sub, role, display_name)
               VALUES (app_org_id(), $1, $2, $3) RETURNING id`,
              [account.subject, role, invite.name],
            ),
          )
        ).rows,
      ).id;
    }
    // The guard deletes the invite's name and e-mail address and stamps closed_at.
    await tx.query(
      `UPDATE member_invite SET status = 'fulfilled', fulfilled_membership_id = $2
       WHERE id = $1 AND org_id = app_org_id()`,
      [args.inviteId, membershipId],
    );
    const reactivated = here !== undefined;
    const org = first(
      (await tx.query<{ name: string }>('SELECT name FROM organization WHERE id = app_org_id()'))
        .rows,
    );
    return {
      value: {
        membershipId,
        orgId,
        role,
        reactivated,
        lines: [
          `Invite ${inviteReference(args.inviteId)} fulfilled${reactivated ? ' (removed member reactivated)' : ''}.`,
          `Membership ${membershipId} in ${printable(org.name)} (${orgId}) as ${ROLE_LABELS[role]}.`,
        ],
      },
      audit: systemEvent({
        action: 'membership.create',
        objectType: 'membership',
        objectId: membershipId,
        detail: {
          role,
          inviteId: args.inviteId,
          reactivated,
          requestRef: inviteReference(args.inviteId),
          confirmedWith: args.confirmedWith,
          executedBy: args.executedBy,
        },
      }),
    };
  });
}

/**
 * The organisation of `tx`, `"<name>" (<id>)`, read inside it. The commands that find a member by a
 * username or an id name it first: a mistyped one may be another customer's.
 */
async function organisationOf(tx: OrgTx): Promise<string> {
  const { id, name } = first(
    (
      await tx.query<{ id: string; name: string }>(
        'SELECT id, name FROM organization WHERE id = app_org_id()',
      )
    ).rows,
  );
  return `${JSON.stringify(printable(name))} (${id})`;
}

export interface MembershipResult extends Result {
  readonly membershipId: string;
}

/** Names an active member (once for every member from before 0013, D4 a). */
export async function setName(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: SetNameArgs,
): Promise<MembershipResult> {
  const lookup =
    'username' in args.target
      ? {
          sql: sql`SELECT id, org_id FROM public.membership WHERE oidc_sub = $1`,
          value: await subjectOf(idp, args.target.username),
        }
      : {
          sql: sql`SELECT id, org_id FROM public.membership WHERE id = $1`,
          value: args.target.membershipId,
        };
  return changePreOrg(pool, provisionStatement('set-name'), async (pre, enterOrg) => {
    const member = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (await definer.query<{ id: string; org_id: string }>(lookup.sql, [lookup.value])).rows[0],
    );
    if (member === undefined) throw new RefusedError('no membership matches');
    const tx = await enterOrg(member.org_id);
    await lockOrgMembership(tx);
    const current = (
      await tx.query<{ display_name: string | null }>(
        `SELECT display_name FROM membership
         WHERE id = $1 AND org_id = app_org_id() AND removed_at IS NULL FOR NO KEY UPDATE`,
        [member.id],
      )
    ).rows[0];
    if (current === undefined) throw new RefusedError('the member was removed');
    const heading = `Organisation ${await organisationOf(tx)}:`;
    // As PATCH /api/members/:id: the same name again (a repeated run) writes no row and no audit.
    if (current.display_name === args.name) {
      return {
        value: {
          membershipId: member.id,
          lines: [heading, `Membership ${member.id} already has this name; nothing changed.`],
        },
        audit: unaudited('nothing_changed'),
      };
    }
    // As PATCH /api/members/:id: a pending invite keeps its name until it is fulfilled with it,
    // so taking the name would leave the invite stuck. Checked under the membership lock.
    const invited = await tx.query(
      `SELECT 1 FROM member_invite
       WHERE org_id = app_org_id() AND status = 'pending' AND lower(name) = lower($1)
       LIMIT 1`,
      [args.name],
    );
    if (invited.rows.length > 0) {
      throw new RefusedError(
        'an invite waiting for TINNOX uses this name; fulfil or cancel it first, or agree a different name',
      );
    }
    await named(
      tx.query('UPDATE membership SET display_name = $2 WHERE id = $1 AND org_id = app_org_id()', [
        member.id,
        args.name,
      ]),
    );
    return {
      value: {
        membershipId: member.id,
        lines: [heading, `Name set for membership ${member.id}.`],
      },
      audit: systemEvent({
        action: 'membership.update',
        objectType: 'membership',
        objectId: member.id,
        detail: {
          fields: ['displayName'],
          requestRef: args.requestRef,
          executedBy: args.executedBy,
        },
      }),
    };
  });
}

export interface MfaResetResult extends MembershipResult {
  readonly sessionsEnded: number;
}

/**
 * Ends the member's sessions and sets the cut-off, so the next sign-in asks for the password and
 * one-time code. Staff run it before they reset the account at the identity provider, to read whose
 * customer it is, and again after it.
 */
export async function mfaReset(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: MfaResetArgs,
): Promise<MfaResetResult> {
  const subject = await subjectOf(idp, args.username);
  return changePreOrg(pool, provisionStatement('mfa-reset'), async (pre, enterOrg) => {
    const member = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (
          await definer.query<{ id: string; org_id: string }>(
            'SELECT id, org_id FROM public.membership WHERE oidc_sub = $1 AND removed_at IS NULL',
            [subject],
          )
        ).rows[0],
    );
    if (member === undefined) throw new RefusedError('this account has no active membership');
    const tx = await enterOrg(member.org_id);
    await lockOrgMembership(tx);
    const target = await tx.query(
      `SELECT 1 FROM membership WHERE id = $1 AND org_id = app_org_id() AND removed_at IS NULL
       FOR NO KEY UPDATE`,
      [member.id],
    );
    if (target.rows.length === 0) throw new RefusedError('the member was removed');
    const organisation = await organisationOf(tx);
    const others = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM membership
       WHERE org_id = app_org_id() AND id <> $1 AND removed_at IS NULL AND role IN ('owner', 'admin')`,
      [member.id],
    );
    if ((others.rows[0]?.n ?? 0) > 0 && args.confirmedWith === null) {
      throw new RefusedError(
        `organisation ${organisation} has another active Owner or Admin: confirm the reset with them first, then pass --confirmed-with <ref>`,
      );
    }
    // The definer owns sec.session_revoke_membership; the migrator gets no EXECUTE grant.
    const sessionsEnded = await asDefiner(pool, tx, () => sessionRevokeMembership(tx, member.id));
    return {
      value: {
        membershipId: member.id,
        sessionsEnded,
        lines: [
          `Organisation ${organisation}:`,
          `Membership ${member.id}: ${sessionsEnded} session(s) ended; the next sign-in asks for the password and one-time code.`,
          'Sign the user out at the identity provider too.',
        ],
      },
      audit: systemEvent({
        action: 'membership.mfa_reset',
        objectType: 'membership',
        objectId: member.id,
        detail: {
          requestRef: args.requestRef,
          executedBy: args.executedBy,
          ...(args.confirmedWith === null ? {} : { confirmedWith: args.confirmedWith }),
          sessionsEnded,
        },
      }),
    };
  });
}

export interface RestoreOwnerResult extends Result {
  readonly ownerId: string;
  /** The replaced Owner (successor path only). */
  readonly removedId: string | null;
  readonly sessionsEnded: number;
  readonly invitesCancelled: number;
}

/**
 * Lost-owner break-glass, on a written request approved by a second staff member: promote an
 * active member who has signed in, or put a successor in place of the only active member.
 */
export async function restoreOwner(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: RestoreOwnerArgs,
): Promise<RestoreOwnerResult> {
  const approval = {
    requestRef: args.requestRef,
    executedBy: args.executedBy,
    approvedBy: args.approvedBy,
  };
  const statement = provisionStatement('restore-owner');
  if (args.mode === 'promote') {
    return changePreOrg(pool, statement, async (pre, enterOrg) => {
      const member = await asDefiner(
        pool,
        pre,
        async (definer) =>
          (
            await definer.query<{ org_id: string }>(
              'SELECT org_id FROM public.membership WHERE id = $1',
              [args.membershipId],
            )
          ).rows[0],
      );
      if (member === undefined) throw new RefusedError('no membership has this id');
      const tx = await enterOrg(member.org_id);
      await lockOrgMembership(tx);
      const target = first(
        (
          await tx.query<{ role: string; removed: boolean; signed_in: boolean }>(
            `SELECT role, removed_at IS NOT NULL AS removed, first_signed_in_at IS NOT NULL AS signed_in
             FROM membership WHERE id = $1 AND org_id = app_org_id() FOR NO KEY UPDATE`,
            [args.membershipId],
          )
        ).rows,
      );
      if (target.removed) throw new RefusedError('the member was removed; use --successor');
      if (!target.signed_in) {
        throw new RefusedError('only someone who has signed in at least once can be made an Owner');
      }
      if (target.role === 'owner') throw new RefusedError('the member is already an Owner');
      // The audit row names the role the member had, from the closed list.
      const from = parseRole(target.role);
      if (from === null) throw new RefusedError('the member has a role this tool does not know');
      await tx.query(
        "UPDATE membership SET role = 'owner' WHERE id = $1 AND org_id = app_org_id()",
        [args.membershipId],
      );
      return {
        value: {
          ownerId: args.membershipId,
          removedId: null,
          sessionsEnded: 0,
          invitesCancelled: 0,
          lines: [
            `Organisation ${await organisationOf(tx)}:`,
            `Membership ${args.membershipId} is now an Owner.`,
          ],
        },
        audit: systemEvent({
          action: 'membership.role_change',
          objectType: 'membership',
          objectId: args.membershipId,
          detail: {
            from,
            to: 'owner',
            sessionsEnded: 0,
            invitesCancelled: 0,
            reason: 'owner_recovery',
            ...approval,
          },
        }),
      };
    });
  }

  const { successor, replaces } = args;
  const account = await enabledAccount(idp, successor.username);
  return changePreOrg(pool, statement, async (pre, enterOrg) => {
    const found = await asDefiner(pool, pre, async (definer) => ({
      old: (
        await definer.query<{ org_id: string }>(
          'SELECT org_id FROM public.membership WHERE id = $1',
          [replaces],
        )
      ).rows[0],
      taken:
        (
          await definer.query('SELECT 1 FROM public.membership WHERE oidc_sub = $1', [
            account.subject,
          ])
        ).rows.length > 0,
    }));
    if (found.old === undefined) throw new RefusedError('no membership has the --replaces id');
    if (found.taken) {
      throw new RefusedError(
        'the successor account already has a membership, removed or not (one organisation per person)',
      );
    }
    const tx = await enterOrg(found.old.org_id);
    await lockOrgMembership(tx);
    const active = (
      await tx.query<{ id: string; role: string }>(
        `SELECT id, role FROM membership WHERE org_id = app_org_id() AND removed_at IS NULL
         FOR NO KEY UPDATE`,
      )
    ).rows;
    if (active.length !== 1 || active[0]?.id !== replaces || active[0].role !== 'owner') {
      throw new RefusedError(
        '--replaces must be the active Owner and the only active member; otherwise use --promote',
      );
    }
    // First, so the last-owner trigger finds an Owner when the old one is removed.
    const { id: ownerId } = first(
      (
        await named(
          tx.query<{ id: string }>(
            `INSERT INTO membership (org_id, oidc_sub, role, display_name)
             VALUES (app_org_id(), $1, 'owner', $2) RETURNING id`,
            [account.subject, successor.name],
          ),
        )
      ).rows,
    );
    await tx.query(
      'UPDATE membership SET removed_at = now() WHERE id = $1 AND org_id = app_org_id()',
      [replaces],
    );
    const cancelled = await tx.query<{ id: string; role: string }>(
      `UPDATE member_invite SET status = 'cancelled'
       WHERE org_id = app_org_id() AND invited_by = $1 AND status = 'pending'
       RETURNING id, role`,
      [replaces],
    );
    const sessionsEnded = await asDefiner(pool, tx, () => sessionRevokeMembership(tx, replaces));
    return {
      value: {
        ownerId,
        removedId: replaces,
        sessionsEnded,
        invitesCancelled: cancelled.rows.length,
        lines: [
          `Organisation ${await organisationOf(tx)}:`,
          `Owner membership ${ownerId} created; membership ${replaces} removed (${sessionsEnded} session(s) ended, ${cancelled.rows.length} invite(s) cancelled).`,
          "Disable the old Owner's identity-provider account.",
        ],
      },
      // In the order they were written before the wrapper wrote them: each cancelled invite,
      // the new Owner, the removed one.
      audit: [
        ...cancelled.rows.map((invite) =>
          systemEvent({
            action: 'invite.cancel',
            objectType: 'invite',
            objectId: invite.id,
            detail: {
              role: invite.role,
              reason: 'inviter_removed',
              executedBy: args.executedBy,
            },
          }),
        ),
        systemEvent({
          action: 'membership.create',
          objectType: 'membership',
          objectId: ownerId,
          detail: {
            role: 'owner',
            inviteId: null,
            reactivated: false,
            reason: 'owner_recovery',
            ...approval,
          },
        }),
        systemEvent({
          action: 'membership.remove',
          objectType: 'membership',
          objectId: replaces,
          detail: {
            previousRole: 'owner',
            sessionsEnded,
            invitesCancelled: cancelled.rows.length,
            reason: 'owner_recovery',
            ...approval,
          },
        }),
      ],
    };
  });
}

/**
 * Every provision-member command: the function the CLI runs for it, and each audit action the
 * command can write. tests/integration/provision-member.test.ts goes through this table and
 * fails each of those actions in turn, so a new command, or a new audit row in an old one,
 * needs a case there that shows nothing is committed (SCR-09). A command of
 * READ_ONLY_PROVISION_COMMANDS states no action, and the type allows that to it alone.
 */
export const PROVISION_COMMANDS = {
  'org-create': { run: orgCreate, audits: ['membership.create', 'org.licence_grant'] },
  'licence-grant': { run: licenceGrant, audits: ['org.licence_grant'] },
  'licence-end': { run: licenceEnd, audits: ['org.licence_end'] },
  // Reads only (READ_ONLY_PROVISION_COMMANDS): no action, and nothing written.
  'licence-list': { run: licenceList, audits: [] },
  // The one audit row no helper writes: the expiry and its rows are one statement (see pending).
  pending: { run: pending, audits: ['invite.cancel'] },
  fulfil: { run: fulfil, audits: ['membership.create'] },
  'set-name': { run: setName, audits: ['membership.update'] },
  'mfa-reset': { run: mfaReset, audits: ['membership.mfa_reset'] },
  'restore-owner': {
    run: restoreOwner,
    audits: ['membership.role_change', 'invite.cancel', 'membership.create', 'membership.remove'],
  },
} as const satisfies ProvisionCommandTable;

/**
 * The statement a change of `command` is held to: the audits of its row in PROVISION_COMMANDS,
 * which changePreOrg and changeOrgAsMigrator of @tinnox/db compare with what the change recorded
 * before COMMIT (adoption plan step 20). They take no statement written in place, so a command
 * gets its statement here, from the table the audit-failure test goes through.
 */
export function provisionStatement(command: ProvisionCommand): AuditStatement {
  // A name the type checker did not read reaches no row.
  if (!Object.hasOwn(PROVISION_COMMANDS, command)) {
    throw new Error(
      `no provisioning command is called ${String(command)}: a command gets its row in PROVISION_COMMANDS (scripts/lib/provision.ts) with the audit actions it writes, and each its case in tests/integration/provision-member.test.ts`,
    );
  }
  const row: { readonly audits: readonly ProvisionAuditAction[] } = PROVISION_COMMANDS[command];
  return issueAuditStatement({
    stated: { actions: row.audits },
    statedIn: `the audits of ${command} in PROVISION_COMMANDS (scripts/lib/provision.ts)`,
  });
}

type ProvisionCommandTable = {
  readonly [C in Command]: {
    readonly run: (pool: MigratorPool, idp: IdpDirectory, args: CommandArgs[C]) => Promise<Result>;
    // At least one: every command that changes tenant or security state, which D3 audits. Only
    // the seed's statement (seedStatement of @tinnox/db/migrate) and the commands that only read
    // (READ_ONLY_PROVISION_COMMANDS, which change nothing) state none (step 20).
    readonly audits: C extends ReadOnlyCommand
      ? readonly []
      : readonly [ProvisionAuditAction, ...ProvisionAuditAction[]];
  };
};

function runCommand<C extends Command>(
  pool: MigratorPool,
  idp: IdpDirectory,
  call: InvocationOf<C>,
): Promise<Result> {
  // Typed as the mapped table, so the command's own run takes the command's own arguments.
  const table: ProvisionCommandTable = PROVISION_COMMANDS;
  return table[call.command].run(pool, idp, call.args);
}

/**
 * Runs one parsed invocation through PROVISION_COMMANDS: the CLI (scripts/provision-member.ts)
 * has no dispatch of its own, so the table the audit-failure test goes through is the one the
 * CLI runs (SCR-09).
 */
export function runInvocation(
  pool: MigratorPool,
  idp: IdpDirectory,
  call: Invocation,
): Promise<Result> {
  return runCommand(pool, idp, call);
}

/** Where the CLI prints: the staff terminal. */
export interface StaffTerminal {
  log(line: string): void;
  error(line: unknown): void;
}

/**
 * What a run that did not confirm tells staff: the command may or may not have been applied.
 * licence-grant and licence-end may be run again as they were: a repeat that finds its change
 * made writes nothing.
 */
export const OUTCOME_UNKNOWN =
  'outcome unknown: read the audit log, or run `pending` or `licence-list --org <id>`, before running again; licence-grant and licence-end may be run again unchanged (a repeat that finds its change made writes nothing)';

/**
 * Prints how a command ended and returns the exit code: 0 done, 1 refused, failed or unknown.
 * `ended` is settle(runInvocation(...)): each command is one transaction, so its three outcomes
 * are the three reports. A COMMIT that did not confirm is never reported as a refusal or a
 * failure, either of which would tell staff to run the command again (SCX-03).
 */
export function reportEnd(ended: TxEnd<Result>, terminal: StaffTerminal): 0 | 1 {
  switch (ended.end) {
    case 'committed':
      for (const line of ended.value.lines) terminal.log(line);
      return 0;
    case 'rolled_back':
      if (ended.error instanceof RefusedError) terminal.error(`refused: ${ended.error.message}`);
      else terminal.error(ended.error instanceof Error ? ended.error.message : ended.error);
      return 1;
    case 'unknown':
      terminal.error(OUTCOME_UNKNOWN);
      return 1;
  }
}

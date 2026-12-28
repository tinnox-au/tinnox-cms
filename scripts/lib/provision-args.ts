/**
 * What staff type: the command line of the provisioning tool (./provision.ts), parsed and checked
 * before anything is read. The two errors a command answers staff with are here too, because the
 * parser throws the first and every later module throws the second.
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import {
  ABSOLUTE,
  AlertEmailSchema,
  COMMAND_CHARACTERS,
  InviteEmailSchema,
  LICENCE_CONTACTS_MAX,
  LICENCE_CONTACTS_MIN,
  LICENCE_INTERVALS,
  LICENCE_NUMBER_PATTERN,
  LICENCE_OFFER_AMOUNT_MAX_CENTS,
  LICENCE_PLANS,
  LICENCE_SCREENS_MAX,
  LICENCE_TRIAL_DAYS,
  LICENCE_TRIAL_SCREENS_MAX,
  LicenceIntervalSchema,
  LicenceOfferAmountSchema,
  LicencePlanSchema,
  LicencePurchaseOrderSchema,
  MemberNameSchema,
  StaffLicenceReasonSchema,
  StripeCustomerIdSchema,
  labelSchema,
  type LicenceInterval,
  type LicencePlan,
  type StaffLicenceReason,
} from '@tinnox/contracts';
import { startOfSydneyDay } from '@tinnox/domain';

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
 * The reasons staff give with --reason: every reason but `payment`, which only a paid Stripe
 * invoice gives (docs/licence-stripe-design.md section 4.4), and `trial`, which only --trial gives,
 * so every trial gets the trial's rules (docs/licence-trials-design.md section 3.8).
 */
const ReasonOptionSchema = StaffLicenceReasonSchema.exclude(['trial']);
const STAFF_REASONS = ReasonOptionSchema.options;

/** An amount in cents as staff type it and read it: dollars, a dot and two digits of cents. */
export function dollars(cents: number): string {
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
const AMOUNT_MAX = dollars(LICENCE_OFFER_AMOUNT_MAX_CENTS);

export const USAGE = `Usage: npm run provision -- <command> [options]
  org-create --org-name <name> --timezone <IANA zone> [--site-name <name>]
             --owner <username>=<name> [--owner <username>=<name>] --request-ref <ref> --executed-by <staff>
             (--try-out | --plan <plan> --screens <n> --until <date> [--from <date>] --reason <reason>
              | --trial 7|30 --plan <plan> --screens <n>)
             with a licence or a trial: --contact <address>[,<address>] --confirmed-with <ref>
  licence-grant --org <id> --org-name <name> --plan <plan> --screens <n>
                (--until <date> [--from <date>] --reason <reason> | --trial 7|30)
                [--contact <address>[,<address>] --confirmed-with <ref>]
                --request-ref <ref> --executed-by <staff>
  licence-contact --org <id> --org-name <name> --set <address>[,<address>]
                  --request-ref <ref> --confirmed-with <ref> --executed-by <staff>
  licence-contact --org <id> --org-name <name> --set "" --removed-on-request
                  --request-ref <ref> --confirmed-with <ref> --executed-by <staff>
  licence-end --org <id> --org-name <name> --licence <licence number> (--until <date> | --now | --void)
              --request-ref <ref> --executed-by <staff>
  licence-offer --org <id> --org-name <name> --plan <plan> --screens <n> --interval month|year
                --amount <dollars.cents> [--bank-transfer] [--po <purchase order number>]
                [--from <date> | --follows <offer id> | --adds-screens]
                [--stripe-customer <cus_...>] --request-ref <ref> --executed-by <staff>
  licence-offer-withdraw --org <id> --org-name <name> --offer <offer id>
                         --request-ref <ref> --executed-by <staff>
  licence-customer --org <id> --org-name <name> --stripe-customer <cus_...>
                   --request-ref <ref> --executed-by <staff>
  licence-list --org <id>
  pending --executed-by <staff>
  fulfil <inviteId> --username <username> --confirmed-with <ref> --executed-by <staff>
  set-name (--membership <id> | --username <username>) --name <name> --request-ref <ref> --executed-by <staff>
  mfa-reset --username <username> --request-ref <ref> --executed-by <staff> [--confirmed-with <ref>]
  restore-owner --request-ref <ref> --executed-by <staff> --approved-by <other staff>
                (--promote <membershipId> | --successor <username>=<name>
                 --replaces <membershipId> [--replaces <membershipId> ...])
                [--used-recently <membershipId> ...]
Staff ids: a-z, 0-9, ".", "_", "-" (2 to 40).
References: a quote, order, ticket or reply number, 1 to 64 letters, digits and . _ : / - ; not a web address.
Licences: --plan ${LICENCE_PLANS.join(', ')}; --reason ${STAFF_REASONS.join(', ')}; --screens 1 to ${String(LICENCE_SCREENS_MAX)}.
A date is YYYY-MM-DD, a day in Sydney time: --from starts at its first instant (without --from,
now, or the day after a running trial's last day; never before today), --until ends after its
last. --trial ${LICENCE_TRIAL_DAYS.join(' or ')} grants a trial: from now to the end of the 7th or
30th Sydney day after today, 1 to ${String(LICENCE_TRIAL_SCREENS_MAX)} screens, one per
organisation, only while it is in try-out. --org is the organisation's id, and
--org-name its name exactly as stored. A licence number looks like TNX-7K3M-9QWZ.
Licence contacts: ${String(LICENCE_CONTACTS_MIN)} to ${String(LICENCE_CONTACTS_MAX)} work e-mail addresses, which replace the list (--contact may repeat); --confirmed-with is
a ticket or reply reference, never a name or an address.
licence-grant needs --contact when the organisation has none. Only --removed-on-request leaves none.
Offers: licence-offer writes what the customer agreed to pay, and switches nothing on: each paid
Stripe invoice that names the offer writes one licence. It needs a licence contact who has
confirmed the address. --amount is the price of one month or year, GST included, up to
${AMOUNT_MAX}. A card always pays; --bank-transfer allows a transfer too, by the year only.
--stripe-customer goes with the organisation's first offer; licence-customer corrects a wrong one.
Beside another open offer or a licence that has not ended, give one of: --follows (a new price or
new terms: starts where that offer's licences end, and withdraws it), --adds-screens (more screens
from the day they are paid, by the year only) or --from (a first day). Without --from, and while
a trial runs, the licence starts the day after the trial's last day.`;

interface Person {
  readonly username: string;
  readonly name: string;
}
/**
 * A licence as staff give it (spec 4.1 and 4.4). The dates are Sydney calendar days, YYYY-MM-DD:
 * `until` is the last day it counts (inclusive); `from` the first, or null for no --from: it
 * starts now, or when the trial that counts now ends.
 */
export interface LicenceTerms {
  readonly plan: LicencePlan;
  readonly screens: number;
  readonly from: string | null;
  readonly until: string;
  readonly reason: StaffLicenceReason;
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
/**
 * The licence contacts a licence command records with its licence (--contact, design section
 * 3.1): the new list, which replaces the organisation's, and how staff confirmed it.
 */
export interface ContactsGiven {
  /** Lower-cased, distinct, LICENCE_CONTACTS_MIN to LICENCE_CONTACTS_MAX of them. */
  readonly emails: readonly string[];
  readonly confirmedWith: string;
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
  /** Required with a licence or a trial, which never leaves the organisation without a contact. */
  readonly contacts: ContactsGiven | null;
}
/** The organisation a licence command names twice: by id, and by its name exactly as stored. */
export interface NamedOrg {
  readonly orgId: string;
  readonly orgName: string;
}
export type LicenceGrantArgs = NamedOrg &
  (LicenceTerms | TrialTerms) & {
    readonly requestRef: string;
    readonly executedBy: string;
    /** Null keeps the organisation's contacts, which it must then have. */
    readonly contacts: ContactsGiven | null;
  };
/**
 * licence-contact (design section 3.1): the organisation's new list of licence contacts, which
 * replaces the old one. Empty only with `removedOnRequest`: the customer asked to remove the last.
 */
export type LicenceContactArgs = NamedOrg & {
  readonly emails: readonly string[];
  readonly removedOnRequest: boolean;
  readonly requestRef: string;
  readonly confirmedWith: string;
  readonly executedBy: string;
};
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
/**
 * When an offer's licence starts, beside what the organisation has (docs/licence-stripe-design.md
 * section 9): not before the Sydney day `from`; where the licences of another offer end, which it
 * replaces; or, for more screens beside the others, on the day it is paid.
 */
export type OfferStart =
  | { readonly how: 'from'; readonly from: string }
  | { readonly how: 'follows'; readonly offerId: string }
  | { readonly how: 'adds-screens' };
/** An offer as staff give it (design section 4.1): what the customer agreed to pay, and for what. */
export type LicenceOfferArgs = NamedOrg & {
  readonly plan: LicencePlan;
  readonly screens: number;
  readonly interval: LicenceInterval;
  /** The price of one interval, GST included. */
  readonly amountCents: number;
  readonly bankTransfer: boolean;
  readonly purchaseOrder: string | null;
  /** Null when none of the three options is given. */
  readonly start: OfferStart | null;
  /** Null leaves the organisation's customer as it is linked, which it must then be. */
  readonly stripeCustomer: string | null;
  readonly requestRef: string;
  readonly executedBy: string;
};
export type LicenceOfferWithdrawArgs = NamedOrg & {
  readonly offerId: string;
  readonly requestRef: string;
  readonly executedBy: string;
};
export type LicenceCustomerArgs = NamedOrg & {
  readonly stripeCustomer: string;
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
  /** Who signed in within the last 7 days and, staff say, is really gone. */
  readonly usedRecently: readonly string[];
}
export type RestoreOwnerArgs = Approval &
  (
    | { readonly mode: 'promote'; readonly membershipId: string }
    | {
        readonly mode: 'successor';
        readonly successor: Person;
        /** Everyone who is gone: the command holds them to the active members. */
        readonly replaces: readonly string[];
      }
  );

/** The arguments of each command, as parseInvocation gives them. */
export interface CommandArgs {
  readonly 'org-create': OrgCreateArgs;
  readonly 'licence-grant': LicenceGrantArgs;
  readonly 'licence-end': LicenceEndArgs;
  readonly 'licence-contact': LicenceContactArgs;
  readonly 'licence-offer': LicenceOfferArgs;
  readonly 'licence-offer-withdraw': LicenceOfferWithdrawArgs;
  readonly 'licence-customer': LicenceCustomerArgs;
  readonly 'licence-list': LicenceListArgs;
  readonly pending: PendingArgs;
  readonly fulfil: FulfilArgs;
  readonly 'set-name': SetNameArgs;
  readonly 'mfa-reset': MfaResetArgs;
  readonly 'restore-owner': RestoreOwnerArgs;
}
export interface InvocationOf<C extends Command> {
  readonly command: C;
  readonly args: CommandArgs[C];
}
export type Invocation = { readonly [C in Command]: InvocationOf<C> }[Command];

const COMMANDS = [
  'org-create',
  'licence-grant',
  'licence-end',
  'licence-contact',
  'licence-offer',
  'licence-offer-withdraw',
  'licence-customer',
  'licence-list',
  'pending',
  'fulfil',
  'set-name',
  'mfa-reset',
  'restore-owner',
] as const;
export type Command = (typeof COMMANDS)[number];
export type ProvisionCommand = Command;

/**
 * The commands that only read: they write nothing, so they write no audit row, and their row of
 * PROVISION_COMMANDS states no action (licence-list: Michael's approval of 16 December 2026,
 * docs/licence-phase-1-build-spec.md section 10, item 9). Every other command states at least one.
 */
export const READ_ONLY_PROVISION_COMMANDS = ['licence-list'] as const;
export type ReadOnlyCommand = (typeof READ_ONLY_PROVISION_COMMANDS)[number];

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
/** The contacts that go with a licence; --contact may repeat, and each may be a comma list. */
const CONTACT_OPTIONS = {
  contact: { type: 'string', multiple: true },
  'confirmed-with': text,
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
    ...CONTACT_OPTIONS,
  },
  'licence-grant': {
    org: text,
    'org-name': text,
    ...LICENCE_OPTIONS,
    ...CONTACT_OPTIONS,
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
  'licence-contact': {
    org: text,
    'org-name': text,
    set: text,
    'removed-on-request': flag,
    'request-ref': text,
    'confirmed-with': text,
    'executed-by': text,
  },
  'licence-offer': {
    org: text,
    'org-name': text,
    plan: text,
    screens: text,
    interval: text,
    amount: text,
    'bank-transfer': flag,
    po: text,
    from: text,
    follows: text,
    'adds-screens': flag,
    'stripe-customer': text,
    'request-ref': text,
    'executed-by': text,
  },
  'licence-offer-withdraw': {
    org: text,
    'org-name': text,
    offer: text,
    'request-ref': text,
    'executed-by': text,
  },
  'licence-customer': {
    org: text,
    'org-name': text,
    'stripe-customer': text,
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
    replaces: { type: 'string', multiple: true },
    'used-recently': { type: 'string', multiple: true },
  },
};
type Values = Readonly<Record<string, string | boolean | (string | boolean)[] | undefined>>;

/** Typed, not proven: one person could type two ids (T14). */
const STAFF_ID = /^[a-z][a-z0-9._-]{1,39}$/;
/**
 * No "@" and no space, so no e-mail address or full name reaches audit_event.detail; a one-word
 * name still fits, and only the runbook keeps it out (docs/security/controls.json).
 */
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
export function reference(value: string, option: string): string {
  const number =
    option === '--confirmed-with' ? 'ticket or reply number' : 'quote, order or ticket number';
  return matching(
    REFERENCE,
    `the ${number}, up to 64 letters, digits and . _ : / - (no spaces, no @); not a web address`,
  )(value, option);
}
export const lowerUuid = matching(LOWER_UUID, 'a lower-case UUID');
const username = matching(USERNAME, 'an identity-provider username');

/** A member's display name, as the API checks it (MemberNameSchema): trimmed, 1 to 120. */
function memberName(value: string, option: string): string {
  const parsed = MemberNameSchema.safeParse(value);
  if (!parsed.success) throw new UsageError(`${option}: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

function label(schema: typeof OrgNameSchema, value: string, option: string): string {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UsageError(`${option}: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

/**
 * `UTC`, or an IANA place name. A runtime knows short names and Etc/ names too, and they mislead:
 * EST is 5 hours behind UTC, ACT is Darwin's time, and Etc/GMT+10 is 10 hours behind UTC.
 */
function timeZone(value: string): string {
  let known =
    value === 'UTC' ||
    (/^(?!etc\/)[a-z][a-z0-9_+-]*(\/[a-z0-9_+-]+)+$/i.test(value) && value.length <= 64);
  try {
    if (known) new Intl.DateTimeFormat('en-AU', { timeZone: value });
  } catch {
    known = false;
  }
  if (!known) {
    throw new UsageError(
      '--timezone must be UTC or a name from the IANA time zone list, such as Australia/Sydney or Australia/Brisbane; many towns are not on it. Short names and Etc/ names are refused: EST, for example, is 5 hours behind UTC',
    );
  }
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

const licenceNumber = matching(
  LICENCE_NUMBER_PATTERN,
  'a licence number such as TNX-7K3M-9QWZ (capital letters)',
);

/** A count of screens in plain digits, 1 to LICENCE_SCREENS_MAX: no sign, point, exponent or space. */
function screenCount(value: string, option: string): number {
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > LICENCE_SCREENS_MAX) {
    throw new UsageError(
      `${option} must be a whole number from 1 to ${String(LICENCE_SCREENS_MAX)}, written in digits`,
    );
  }
  return Number(value);
}

/** A staff date: YYYY-MM-DD, a real calendar day, read as that day in Sydney (spec 4.4). */
function staffDate(value: string, option: string): string {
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

function staffReason(value: string): StaffLicenceReason {
  if (value === 'trial') {
    throw new UsageError(
      "--reason trial is not taken: a trial is granted with --trial 7 or --trial 30, so it gets the trial's rules",
    );
  }
  if (value === 'payment') {
    throw new UsageError(
      '--reason payment is not taken: only a paid Stripe invoice writes a licence with that reason',
    );
  }
  return closed(ReasonOptionSchema, STAFF_REASONS, value, '--reason');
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

/** A comma list as typed: the empty string is no address at all. */
const commaList = (value: string): string[] => (value === '' ? [] : value.split(','));

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]/u;
const ENDS_PLAIN = /^[\p{L}\p{N}_].*[\p{L}\p{M}\p{N}]$/u;

/**
 * A licence contact's address, or what staff read when it cannot be one: an alert address without
 * what a paste can add unseen (an invisible character, a quote before it, or a full stop or a quote
 * after it). The tool prints counts only, so staff would not see that the contact's e-mail goes
 * nowhere.
 */
function contactAddress(value: string): { readonly email: string } | { readonly problem: string } {
  const typed = value.trim();
  // The characters no address may hold have the words below: the other steps judge the rest.
  const rest = typed.replace(COMMAND_CHARACTERS, '_');
  const shape = InviteEmailSchema.safeParse(rest);
  if (!shape.success) return { problem: shape.error.issues[0]?.message ?? '' };
  if (INVISIBLE.test(typed)) {
    return {
      problem:
        'the contact address has a character in it that cannot be seen. Type the address again by hand instead of pasting it',
    };
  }
  if (!ENDS_PLAIN.test(rest) && !/[<>()[\]{}]/.test(typed)) {
    return {
      problem:
        'the contact address must start with a letter, a digit or _ and end with a letter or a digit. Type it without the full stop, or without the quotes or other marks around it',
    };
  }
  const alert = AlertEmailSchema.safeParse(typed);
  if (alert.success) return { email: alert.data };
  // Named only when the address would be taken without them, as in the portal.
  return {
    problem: AlertEmailSchema.safeParse(rest).success
      ? `TINNOX does not accept these characters in an address: ${[...new Set(typed.match(COMMAND_CHARACTERS))].join(' ')}. Check the address against the request, or ask the customer for another one.`
      : 'the contact address must be a plain address like name@example.com',
  };
}

/**
 * Licence contact addresses as staff give them (design section 3.1): each parsed as an alert
 * address is (AlertEmailSchema: trimmed, lower-cased, no RFC 5322 name, group, list or quoted
 * form), which is what licence_contact_email_length and _shape of 0035 hold; no address twice,
 * and at most LICENCE_CONTACTS_MAX. The caller says whether none is allowed.
 */
function contactAddresses(values: readonly string[], option: string): string[] {
  const emails = values.map((value, index) => {
    const read = contactAddress(value);
    if ('problem' in read) {
      throw new UsageError(`${option}, address ${String(index + 1)}: ${read.problem}`);
    }
    return read.email;
  });
  if (new Set(emails).size !== emails.length) {
    throw new UsageError(`${option} names one address twice (compared in lower case)`);
  }
  if (emails.length > LICENCE_CONTACTS_MAX) {
    throw new UsageError(
      `${option} names ${String(emails.length)} addresses: an organisation has ${String(LICENCE_CONTACTS_MIN)} to ${String(LICENCE_CONTACTS_MAX)} licence contacts`,
    );
  }
  return emails;
}

/** --contact and --confirmed-with of org-create and licence-grant: both, or neither. */
function contactsGiven(values: Values): ContactsGiven | null {
  const raw = values['contact'];
  const given = Array.isArray(raw) ? raw.map(String) : [];
  if (given.length === 0) {
    if (values['confirmed-with'] !== undefined) {
      throw new UsageError(
        '--confirmed-with goes with --contact, which names the licence contacts',
      );
    }
    return null;
  }
  const emails = contactAddresses(given.flatMap(commaList), '--contact');
  if (emails.length < LICENCE_CONTACTS_MIN) throw new UsageError('--contact must name an address');
  return {
    emails,
    confirmedWith: reference(required(values, 'confirmed-with'), '--confirmed-with'),
  };
}

/** --set of licence-contact: none only with --removed-on-request, which takes none. */
function contactSet(values: Values): {
  readonly emails: string[];
  readonly removedOnRequest: boolean;
} {
  const emails = contactAddresses(commaList(required(values, 'set')), '--set');
  const removedOnRequest = values['removed-on-request'] === true;
  if (emails.length === 0 && !removedOnRequest) {
    throw new UsageError(
      `--set names no address: an organisation keeps ${String(LICENCE_CONTACTS_MIN)} to ${String(LICENCE_CONTACTS_MAX)} licence contacts. Only when the customer asked to remove the last one: --set "" --removed-on-request`,
    );
  }
  if (emails.length > 0 && removedOnRequest) {
    throw new UsageError(
      '--removed-on-request goes only with --set "": it removes the last licence contact',
    );
  }
  return { emails, removedOnRequest };
}

/**
 * A price in whole cents: the digits as typed, never through a fraction, which a float cannot
 * hold exactly.
 */
function amountCents(value: string, option: string): number {
  const typed = /^([0-9]+)\.([0-9]{2})$/.exec(value);
  const parsed = LicenceOfferAmountSchema.safeParse(
    typed === null ? null : Number(`${typed[1]}${typed[2]}`),
  );
  if (!parsed.success) {
    throw new UsageError(
      `${option} must be the price of one month or year in dollars, GST included, as digits, a dot and two digits of cents, from 0.01 to ${AMOUNT_MAX}: for example 440.00`,
    );
  }
  return parsed.data;
}

function stripeCustomer(value: string, option: string): string {
  const parsed = StripeCustomerIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new UsageError(
      `${option} must be the id of a customer in Stripe: cus_ and then letters and digits`,
    );
  }
  return parsed.data;
}

function offerStart(values: Values): OfferStart | null {
  const from = optional(values, 'from');
  const follows = optional(values, 'follows');
  const addsScreens = values['adds-screens'] === true;
  if ([from !== undefined, follows !== undefined, addsScreens].filter(Boolean).length > 1) {
    throw new UsageError(
      'give at most one of --from <date>, --follows <offer id> and --adds-screens',
    );
  }
  if (from !== undefined) return { how: 'from', from: staffDate(from, '--from') };
  if (follows !== undefined) return { how: 'follows', offerId: lowerUuid(follows, '--follows') };
  return addsScreens ? { how: 'adds-screens' } : null;
}

/**
 * The terms of an offer (docs/licence-stripe-design.md sections 4.1 and 9). Two go with a year
 * alone: a bank transfer, which nobody waits for every month; and more screens beside the others,
 * whose licence would end each month, so that the e-mail on parked screens, sent 14 days before an
 * end, came every month before the next one could be paid.
 */
function offerTerms(values: Values) {
  const interval = closed(
    LicenceIntervalSchema,
    LICENCE_INTERVALS,
    required(values, 'interval'),
    '--interval',
  );
  const bankTransfer = values['bank-transfer'] === true;
  const start = offerStart(values);
  if (interval === 'month' && bankTransfer) {
    throw new UsageError(
      '--bank-transfer goes only with --interval year: a monthly offer is paid by card',
    );
  }
  if (interval === 'month' && start?.how === 'adds-screens') {
    throw new UsageError(
      '--adds-screens goes only with --interval year: a second licence that ends each month would bring the customer an e-mail every month that screens will be parked. Write one monthly offer for all the screens, with --follows <the running offer>: it starts when the paid month ends. Screens needed before that day go on by hand, with licence-grant',
    );
  }
  const po = optional(values, 'po');
  const customer = optional(values, 'stripe-customer');
  return {
    plan: closed(LicencePlanSchema, LICENCE_PLANS, required(values, 'plan'), '--plan'),
    screens: screenCount(required(values, 'screens'), '--screens'),
    interval,
    amountCents: amountCents(required(values, 'amount'), '--amount'),
    bankTransfer,
    purchaseOrder: po === undefined ? null : label(LicencePurchaseOrderSchema, po, '--po'),
    start,
    stripeCustomer: customer === undefined ? null : stripeCustomer(customer, '--stripe-customer'),
  };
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

/** The membership ids of an option that may repeat; none when it is not given. */
function membershipIds(values: Values, option: string): string[] {
  const raw = values[option];
  return (Array.isArray(raw) ? raw : []).map((id) => lowerUuid(String(id), `--${option}`));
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
          contacts: contactsGiven(values),
        },
      };
    case 'licence-contact':
      return {
        command: 'licence-contact',
        args: {
          ...namedOrg(values),
          ...contactSet(values),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          confirmedWith: reference(required(values, 'confirmed-with'), '--confirmed-with'),
          executedBy,
        },
      };
    case 'licence-offer':
      return {
        command: 'licence-offer',
        args: {
          ...namedOrg(values),
          ...offerTerms(values),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
        },
      };
    case 'licence-offer-withdraw':
      return {
        command: 'licence-offer-withdraw',
        args: {
          ...namedOrg(values),
          offerId: lowerUuid(required(values, 'offer'), '--offer'),
          requestRef: reference(required(values, 'request-ref'), '--request-ref'),
          executedBy,
        },
      };
    case 'licence-customer':
      return {
        command: 'licence-customer',
        args: {
          ...namedOrg(values),
          stripeCustomer: stripeCustomer(required(values, 'stripe-customer'), '--stripe-customer'),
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
      const args = {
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
        contacts: contactsGiven(values),
      };
      if (args.licence === 'try-out' && args.contacts !== null) {
        throw new UsageError(
          '--try-out takes no --contact: the contacts are recorded with the first licence or trial, or with licence-contact',
        );
      }
      if (args.licence !== 'try-out' && args.contacts === null) {
        throw new UsageError(
          '--contact and --confirmed-with are required with a licence or a trial: every licence leaves at least one licence contact',
        );
      }
      return { command: 'org-create', args };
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
        usedRecently: [...new Set(membershipIds(values, 'used-recently'))],
      };
      const promote = optional(values, 'promote');
      const successor = optional(values, 'successor');
      const replaces = membershipIds(values, 'replaces');
      if (promote !== undefined && successor === undefined && replaces.length === 0) {
        return {
          command: 'restore-owner',
          args: { ...approval, mode: 'promote', membershipId: lowerUuid(promote, '--promote') },
        };
      }
      if (promote === undefined && successor !== undefined && replaces.length > 0) {
        const twice = replaces.find((id, index) => replaces.indexOf(id) !== index);
        if (twice !== undefined) throw new UsageError(`--replaces names ${twice} twice`);
        return {
          command: 'restore-owner',
          args: {
            ...approval,
            mode: 'successor',
            successor: person(successor, '--successor'),
            replaces,
          },
        };
      }
      throw new UsageError('name either --promote, or both --successor and --replaces');
    }
  }
}

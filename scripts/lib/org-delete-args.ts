/**
 * What staff type for org-delete (docs/customer-deletion-design.md section 2), parsed and checked
 * before anything is read. The exact name of the organisation is not here: it is typed at a
 * prompt, so it stays out of the shell's history.
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import {
  DELETION_BASES,
  DELETION_REF_PATTERN,
  DELETION_WITHDRAWALS,
  parseFilesResultLine,
  type DeletionBasis,
  type DeletionWithdrawal,
  type FilesResult,
} from '@tinnox/contracts';
import { UsageError, lowerUuid, staffId } from './provision-args.ts';

export { UsageError };

export const USAGE = `Usage: npm run org-delete -- <mode> --org <organisation id> --request-ref DEL-<n> --executed-by <staff>
  plan [--request-ref DEL-<n>]       what a deletion would do, and what stands in its way; changes nothing
  notice                             record that the notice was sent today
  withdraw-notice --reason ${DELETION_WITHDRAWALS.join('|')}
  start --basis ${DELETION_BASES.join('|')} --approved-by <other staff>
        [--started-on <time of the first start>]   with --basis restore only, on a restored copy
  accounts                           the sign-in ids of all members; only after the start
  run [--files-result '<line of the server>'] [--accounts-handled <n>]
                                     carry on from the first step not done
Deletes a departed customer. It cannot be undone. Follow the runbook in infra/aws/README.md.
The tool asks for the organisation's exact name; it is never an argument.
--request-ref is the case number: DEL- and up to nine digits. --executed-by and --approved-by are
two different people's staff codes: a-z, 0-9, ".", "_", "-" (2 to 40).`;

interface Target {
  readonly orgId: string;
}
interface Case extends Target {
  readonly requestRef: string;
  readonly executedBy: string;
}
export interface PlanCall extends Target {
  readonly mode: 'plan';
  readonly requestRef: string | null;
}
export interface NoticeCall extends Case {
  readonly mode: 'notice';
}
export interface WithdrawCall extends Case {
  readonly mode: 'withdraw-notice';
  readonly reason: DeletionWithdrawal;
}
export interface StartCall extends Case {
  readonly mode: 'start';
  readonly approvedBy: string;
  readonly basis: DeletionBasis;
  readonly startedOn: number | null;
}
export interface AccountsCall extends Case {
  readonly mode: 'accounts';
}
export interface RunCall extends Case {
  readonly mode: 'run';
  readonly files: FilesResult | null;
  readonly accountsHandled: number | null;
}
export type Invocation = PlanCall | NoticeCall | WithdrawCall | StartCall | AccountsCall | RunCall;
export type Mode = Invocation['mode'];

const text = { type: 'string' } as const;
const TARGET: ParseArgsOptionsConfig = { org: text, 'request-ref': text };
const CASE: ParseArgsOptionsConfig = { ...TARGET, 'executed-by': text };
/** Each mode with the only options it takes. */
const OPTIONS: Readonly<Record<Mode, ParseArgsOptionsConfig>> = {
  plan: TARGET,
  notice: CASE,
  'withdraw-notice': { ...CASE, reason: text },
  start: { ...CASE, 'approved-by': text, basis: text, 'started-on': text },
  accounts: CASE,
  run: { ...CASE, 'files-result': text, 'accounts-handled': text },
};

function oneOf<const T extends string>(value: string, list: readonly T[], option: string): T {
  const found = list.find((item) => item === value);
  if (found === undefined) throw new UsageError(`${option} is one of ${list.join(', ')}`);
  return found;
}

function caseNumber(value: string): string {
  if (!DELETION_REF_PATTERN.test(value)) {
    throw new UsageError('--request-ref is the case number: DEL- and up to nine digits');
  }
  return value;
}

/** The time as `start` prints it. */
function startTime(value: string): number {
  const time = new Date(value);
  if (Number.isNaN(time.getTime()) || time.toISOString() !== value) {
    throw new UsageError(
      '--started-on is the start time from the register, as start printed it: 2027-01-31T02:03:04.567Z',
    );
  }
  return time.getTime();
}

function filesResult(value: string): FilesResult {
  const result = parseFilesResultLine(value);
  if (result === null) {
    throw new UsageError(
      '--files-result is the whole line org-files-delete printed on the server, in quotes',
    );
  }
  return result;
}

function count(value: string): number {
  if (!/^[0-9]{1,6}$/.test(value)) throw new UsageError('--accounts-handled is a number');
  return Number(value);
}

/** Parses `org-delete` arguments (after the script name). Throws UsageError. */
export function parseInvocation(argv: readonly string[]): Invocation {
  const [typed, ...rest] = argv;
  if (typed === undefined) throw new UsageError('name a mode');
  if (!Object.hasOwn(OPTIONS, typed)) throw new UsageError(`unknown mode ${JSON.stringify(typed)}`);
  const mode = typed as Mode;
  let values: Readonly<Record<string, unknown>>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: rest,
      options: OPTIONS[mode],
      strict: true,
      allowPositionals: true,
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (positionals.length > 0) throw new UsageError('name one mode, and nothing else');
  const optional = (option: string): string | null => {
    const value = values[option];
    return typeof value === 'string' ? value : null;
  };
  const required = (option: string): string => {
    const value = optional(option);
    if (value === null) throw new UsageError(`--${option} is required`);
    return value;
  };

  const orgId = lowerUuid(required('org'), '--org');
  if (mode === 'plan') {
    const ref = optional('request-ref');
    return { mode, orgId, requestRef: ref === null ? null : caseNumber(ref) };
  }
  const at: Case = {
    orgId,
    requestRef: caseNumber(required('request-ref')),
    executedBy: staffId(required('executed-by'), '--executed-by'),
  };
  switch (mode) {
    case 'notice':
    case 'accounts':
      return { mode, ...at };
    case 'withdraw-notice':
      return { mode, ...at, reason: oneOf(required('reason'), DELETION_WITHDRAWALS, '--reason') };
    case 'start': {
      const approvedBy = staffId(required('approved-by'), '--approved-by');
      if (approvedBy === at.executedBy) {
        throw new UsageError('--executed-by and --approved-by are two different people');
      }
      const basis = oneOf(required('basis'), DELETION_BASES, '--basis');
      const startedOn = optional('started-on');
      if ((basis === 'restore') !== (startedOn !== null)) {
        throw new UsageError('--started-on goes with --basis restore, and only with it');
      }
      return {
        mode,
        ...at,
        approvedBy,
        basis,
        startedOn: startedOn === null ? null : startTime(startedOn),
      };
    }
    case 'run': {
      const line = optional('files-result');
      const handled = optional('accounts-handled');
      return {
        mode,
        ...at,
        files: line === null ? null : filesResult(line),
        accountsHandled: handled === null ? null : count(handled),
      };
    }
  }
}

/**
 * The licence rows of one organisation: read, inserted under a fresh number, and reported to
 * staff. Every function that reads or writes takes the OrgTx a command of ./provision.ts opened,
 * so it sees that organisation's rows alone, and none opens a transaction or writes an audit row:
 * the command returns that.
 */
import { randomBytes } from 'node:crypto';
import { LICENCE_NUMBER_PATTERN, type LicencePlan, type LicenceReason } from '@tinnox/contracts';
import type { OrgTx } from '@tinnox/db';
import {
  counts,
  lastSydneyDayOf,
  licenceStateOf,
  licenceStatusOf,
  limitDropsAcrossGaps,
  sydneyDateOf,
  type LicenceGrant,
} from '@tinnox/domain';
import { RefusedError, type LicenceTerms, type TrialTerms } from './provision-args.ts';
import {
  iso,
  licencePeriod,
  trialPeriod,
  type LicencePeriod,
  type RunningTrial,
} from './licence-terms.ts';

export function first<R>(rows: readonly R[]): R {
  const row = rows[0];
  if (row === undefined) throw new Error('the statement returned no row');
  return row;
}

// eslint-disable-next-line no-control-regex -- removing control characters is the purpose of this pattern
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** Customer text on a staff terminal: no control or text-direction characters. */
export const printable = (value: string): string => value.replace(UNPRINTABLE, '?');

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

/** One licence of the organisation, as the tool reads it inside the organisation. */
export interface LicenceRow {
  readonly licence_number: string;
  readonly plan: string;
  readonly screens: number;
  readonly starts_at: Date;
  readonly ends_at: Date;
  readonly reason: string;
}

export const LICENCE_COLUMNS = 'licence_number, plan, screens, starts_at, ends_at, reason';

/** The database's clock, to the millisecond: the instants this tool writes carry no finer part. */
export async function databaseNow(tx: OrgTx): Promise<number> {
  return first(
    (await tx.query<{ now: Date }>("SELECT date_trunc('milliseconds', now()) AS now")).rows,
  ).now.getTime();
}

/** The licence of the organisation recorded under this request reference, if any. */
export async function licenceOfRequest(
  tx: OrgTx,
  requestRef: string,
): Promise<LicenceRow | undefined> {
  return (
    await tx.query<LicenceRow>(
      `SELECT ${LICENCE_COLUMNS} FROM licence_grant
       WHERE org_id = app_org_id() AND request_ref = $1`,
      [requestRef],
    )
  ).rows[0];
}

/** The organisation's licences, in the order the report prints them. */
export async function licenceRows(tx: OrgTx): Promise<LicenceRow[]> {
  return (
    await tx.query<LicenceRow>(
      `SELECT ${LICENCE_COLUMNS} FROM licence_grant
       WHERE org_id = app_org_id() ORDER BY starts_at, licence_number`,
    )
  ).rows;
}

/** A licence row as the state rules read it. */
export const grantOf = (row: LicenceRow): LicenceGrant => ({
  screens: row.screens,
  startsAt: row.starts_at.getTime(),
  endsAt: row.ends_at.getTime(),
  trial: row.reason === 'trial',
});

/**
 * The organisation's trial that is not void, if any: the row licence_grant_one_trial (0029)
 * allows one of, by that index's own predicate, so what the index refuses is what this finds.
 */
export async function trialOf(tx: OrgTx): Promise<LicenceRow | undefined> {
  return (
    await tx.query<LicenceRow>(
      `SELECT ${LICENCE_COLUMNS} FROM licence_grant
       WHERE org_id = app_org_id() AND reason = 'trial' AND ends_at > starts_at`,
    )
  ).rows[0];
}

/** The trial that counts at `now`, with the organisation's other licences, if any. */
export function runningTrial(rows: readonly LicenceRow[], now: number): RunningTrial | undefined {
  const trial = rows.find((row) => row.reason === 'trial' && counts(grantOf(row), now));
  return (
    trial && {
      licenceNumber: trial.licence_number,
      screens: trial.screens,
      endsAt: trial.ends_at.getTime(),
      others: rows.filter((row) => row !== trial).map(grantOf),
    }
  );
}

/** One trial per organisation, ended or not (docs/licence-trials-design.md section 3.5). */
export function secondTrial(trial: LicenceRow): RefusedError {
  return new RefusedError(
    `the organisation already has a trial, licence ${describeLicence(trial)}: an organisation has one trial, ended or not; nothing was written. A further evaluation is a licence with --reason pilot`,
  );
}

export interface NewLicence extends LicencePeriod {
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
export function newLicence(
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
export async function insertLicence(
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
  throw new Error(`no free licence number after ${String(LICENCE_NUMBER_DRAWS)} draws`);
}

const plural = (count: number, one: string): string =>
  `${String(count)} ${one}${count === 1 ? '' : 's'}`;

export function describeLicence(row: LicenceRow): string {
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

/** One line for each time, now or later, in which two or more licences count at once. */
function overlapLines(licences: readonly LicenceRow[], now: number): string[] {
  // A void licence counts at no time, so its dates cut no other time in two.
  const rows = licences.filter((row) => row.ends_at > row.starts_at);
  const changes = rows.flatMap((row) => [row.starts_at.getTime(), row.ends_at.getTime()]);
  const instants = [...new Set(changes)].sort((a, b) => a - b);
  return instants.flatMap((to, index) => {
    const from = instants[index - 1];
    if (from === undefined || to <= now) return [];
    const counting = rows.filter((row) => counts(grantOf(row), from));
    const numbers = counting.map((row) => row.licence_number);
    const last = numbers.pop();
    if (last === undefined || numbers.length === 0) return [];
    const screens = counting.reduce((sum, row) => sum + row.screens, 0);
    return [
      `From ${sydneyDateOf(from)} to ${lastSydneyDayOf(to)} (Sydney) the limit is ${String(screens)} screens, because licences ${numbers.join(', ')} and ${last} ${numbers.length === 1 ? 'both' : 'all'} count.`,
    ];
  });
}

/**
 * What staff read after every licence change and for licence-list (spec section 5): the
 * organisation, each of its licences with its Sydney days and its instants in UTC, its state
 * from licenceStateOf at the database's clock, each time in which two or more licences count at
 * once, with the command that ends a trial which runs into a licence (unless `trialSaid`: the
 * command that asked has printed it), a warning when more screens are connected than the
 * limit (saying, while active, how many of those added last are parked), and a warning when a
 * coming start or end of a licence would park more screens than now, one line for each, with its
 * Sydney day, also after days with no licence, which the customer's own pages do not announce
 * (limitDropsAcrossGaps; docs/licence-parked-screens-design.md section 3.10). Connected screens are
 * live player registrations, which the migrator reads: no new grant, and no screen is named.
 * Every read is inside the organisation, under row-level security.
 */
export async function licenceReport(
  tx: OrgTx,
  org: Organisation,
  { trialSaid = false } = {},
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
  lines.push(...overlapLines(rows, now));
  const running = trialSaid ? undefined : runningTrial(rows, now);
  // The first licence the trial runs into: the rows are in the order they start.
  const next = running?.others.find(
    (other) => other.endsAt > Math.max(now, other.startsAt) && other.startsAt < running.endsAt,
  );
  if (running !== undefined && next !== undefined)
    lines.push(...endOfTrial(next, running, org, now));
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
  for (const drop of limitDropsAcrossGaps(grants, now, connected)) {
    lines.push(
      `WARNING: from ${sydneyDateOf(drop.at)} (Sydney) the limit will be ${plural(drop.limit, 'screen')} and ${String(connected)} are connected: ${addedLast(connected - drop.limit, 'will be', 'will be')} parked then, unless screens are disconnected or another licence is granted.`,
    );
  }
  return lines;
}

/**
 * The copied players of the organisation recorded or still seen in the last 30 days, oldest first,
 * from the audit rows of the copy_episodes job (docs/licence-copied-players-design.md section 6.4),
 * or one line that says there are none. "Recorded" is when the job wrote the row, normally up to a
 * minute after the first sign. "Last seen" is on the display's row, which holds one episode, so
 * only the display's newest line has it, and only while that episode is the one the row holds.
 */
export async function copiedPlayerLines(tx: OrgTx): Promise<string[]> {
  const { rows } = await tx.query<{
    display_id: string;
    screen_name: string;
    site_name: string;
    recorded_at: Date;
    last_seen_at: Date | null;
  }>(
    `WITH episode AS (
       SELECT ae.id, d.id AS display_id, d.name AS screen_name, s.name AS site_name,
              ae.occurred_at AS recorded_at,
              CASE WHEN dd.copies_recorded_for = dd.copies_first_seen_at
                    AND ae.id = max(ae.id) OVER (PARTITION BY ae.object_id)
                   THEN dd.copies_last_seen_at END AS last_seen_at
       FROM audit_event ae
       JOIN display d ON d.id::text = ae.object_id AND d.org_id = ae.org_id
       JOIN site s ON s.id = d.site_id AND s.org_id = d.org_id
       LEFT JOIN display_delivery dd ON dd.display_id = d.id AND dd.org_id = d.org_id
       WHERE ae.org_id = app_org_id() AND ae.category = 'org'
         AND ae.action = 'org.licence_copies_seen'
     )
     SELECT display_id, screen_name, site_name, recorded_at, last_seen_at FROM episode
     WHERE recorded_at > now() - interval '30 days' OR last_seen_at > now() - interval '30 days'
     ORDER BY id`,
  );
  const text = (value: string): string => JSON.stringify(printable(value));
  return [
    `Episodes of copied players recorded or still seen in the last 30 days: ${rows.length === 0 ? 'none' : String(rows.length)}.`,
    ...rows.map(
      (row) =>
        `  display ${row.display_id}  ${text(row.screen_name)} at ${text(row.site_name)}  recorded ${row.recorded_at.toISOString()} (UTC)${row.last_seen_at === null ? '' : `  last seen ${row.last_seen_at.toISOString()} (UTC)`}`,
    ),
  ];
}

/** "the one added last is" or "the 5 added last are", for the warning lines. */
function addedLast(count: number, one: string, many: string): string {
  return count === 1 ? `the one added last ${one}` : `the ${String(count)} added last ${many}`;
}

/**
 * TINNOX's staff tool that deletes a departed customer's data (CMS-195;
 * docs/customer-deletion-design.md, the note; the runbook is in infra/aws/README.md). The CLI is
 * scripts/org-delete.ts; what staff type is in ./org-delete-args.ts, the dates and refusals in
 * ./org-delete-clock.ts and the tables in ./org-delete-tables.ts.
 *
 * `start` closes the customer in one transaction. `run` then deletes in small transactions and
 * keeps no list of what it did: it always goes through every step from the first, and a step
 * whose rows are gone finds nothing. So after a crash, a lost answer or beside a second run, the
 * same command carries on. Each transaction locks the organisation row first and reads the marks
 * on it again (0044), so nothing here is decided on what an earlier transaction saw.
 *
 * Every transaction writes the audit rows of its own change and no other. They hold the case,
 * staff codes, times, the step and counts: never a name, an address or a path.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  AuditAction,
  AuditEventOf,
  DeletionBasis,
  DeletionStep,
  FilesResult,
} from '@tinnox/contracts';
import {
  changePreOrg,
  classifyDbError,
  isStatementTimeout,
  issueAuditStatement,
  lockOrgMembership,
  sql,
  unaudited,
  type AuditInput,
  type AuditStatement,
  type Change,
  type OrgId,
  type OrgTx,
  type TxEnd,
} from '@tinnox/db';
import { asDefiner, changeOrgAsMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type {
  AccountsCall,
  Invocation,
  Mode,
  NoticeCall,
  PlanCall,
  RunCall,
  StartCall,
  WithdrawCall,
} from './org-delete-args.ts';
import {
  clockOf,
  datesOf,
  filesTimeProblem,
  noticeProblems,
  processingProblem,
  startProblems,
  type Facts,
  type Notice,
} from './org-delete-clock.ts';
import {
  ACCESS,
  COUNTS,
  DECIDED_AT,
  DEFINER_COUNTS,
  DELETED,
  GROUPS,
  KEPT,
  MEMBERS,
  NOT_TOUCHED,
  START,
  type Deletion,
  type Group,
} from './org-delete-tables.ts';
import {
  databaseNow,
  first,
  grantOf,
  licenceRows,
  linkedCustomer,
  offerRows,
  printable,
  takeLicenceTurn,
} from './licence-records.ts';
import { iso } from './licence-terms.ts';
import { RefusedError } from './provision-args.ts';

export { RefusedError };

/** The person at the terminal, and what the tool tells them about where it is. */
export interface Desk {
  ask(question: string): Promise<string>;
  log(line: string): void;
  /** The environment infra/aws/provision.sh was started for. */
  readonly environment: string;
  readonly databaseHost: string;
}

/** The name the end leaves on the row, as organization_deletion_guard has it (0044). */
const DELETED_NAME = 'Deleted organisation';

// ------------------------------------------------------------- the statements

/** Every mode with the audit actions it may write, which its transactions are held to. */
export const ORG_DELETE_AUDITS = {
  plan: [],
  notice: ['org.deletion_notice'],
  'withdraw-notice': ['org.deletion_notice_withdrawn'],
  start: ['org.deletion_started', 'org.deletion_step'],
  accounts: [],
  run: ['org.deletion_step', 'org.deletion_files', 'org.deleted'],
} as const satisfies Record<Mode, readonly AuditAction[]>;
type DeletionAction = (typeof ORG_DELETE_AUDITS)[Mode][number];

function statementOf(mode: Mode): AuditStatement {
  return issueAuditStatement({
    stated: { actions: ORG_DELETE_AUDITS[mode] },
    statedIn: `the audits of ${mode} in ORG_DELETE_AUDITS (scripts/lib/org-delete.ts)`,
  });
}

function event<A extends DeletionAction>(
  action: A,
  orgId: OrgId,
  detail: AuditEventOf<A>['detail'],
): AuditInput {
  return {
    actorType: 'system',
    actorId: null,
    result: 'success',
    action,
    objectType: 'organization',
    objectId: orgId,
    detail,
  } as AuditInput;
}

// ------------------------------------------------------------- what is read

/** The mark of a started deletion on the organisation row. */
interface Started {
  readonly requestRef: string;
  readonly basis: DeletionBasis;
  readonly startedAt: number;
  readonly filesAt: number | null;
  readonly doneAt: number | null;
}
interface Marks {
  readonly name: string;
  readonly createdAt: number;
  /** How many of the two feature switches are on. */
  readonly featuresOn: number;
  readonly notice: Notice | null;
  readonly deletion: Started | null;
}

const NO_LOCK = sql``;
/** Never FOR UPDATE: that would block each insert that refers to the organisation. */
const LOCK = sql` FOR NO KEY UPDATE`;

async function readMarks(tx: OrgTx, lock = NO_LOCK): Promise<Marks> {
  const row = first(
    (
      await tx.query<{
        name: string;
        created_at: Date;
        features_on: number;
        deletion_notice_ref: string | null;
        deletion_notice_at: Date | null;
        deletion_notice_lock_at: Date | null;
        deletion_ref: string | null;
        deletion_basis: DeletionBasis | null;
        deletion_started_at: Date | null;
        deletion_files_at: Date | null;
        deletion_done_at: Date | null;
      }>(
        `SELECT name, created_at, web_pages_enabled::int + wayfinding_enabled::int AS features_on,
                deletion_notice_ref, deletion_notice_at, deletion_notice_lock_at, deletion_ref,
                deletion_basis, deletion_started_at, deletion_files_at, deletion_done_at
         FROM organization WHERE id = app_org_id()${lock}`,
      )
    ).rows,
  );
  const time = (value: Date | null): number | null => value?.getTime() ?? null;
  const noticeAt = time(row.deletion_notice_at);
  const clockFrom = time(row.deletion_notice_lock_at);
  const startedAt = time(row.deletion_started_at);
  return {
    name: row.name,
    createdAt: row.created_at.getTime(),
    featuresOn: row.features_on,
    // 0044 holds the columns of a notice, and those of a start, together.
    notice:
      row.deletion_notice_ref === null || noticeAt === null || clockFrom === null
        ? null
        : { requestRef: row.deletion_notice_ref, at: noticeAt, clockFrom },
    deletion:
      row.deletion_ref === null || row.deletion_basis === null || startedAt === null
        ? null
        : {
            requestRef: row.deletion_ref,
            basis: row.deletion_basis,
            startedAt,
            filesAt: time(row.deletion_files_at),
            doneAt: time(row.deletion_done_at),
          },
  };
}

async function processingMedia(tx: OrgTx): Promise<number> {
  return first(
    (
      await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM media WHERE org_id = app_org_id() AND status = 'processing'",
      )
    ).rows,
  ).n;
}

/** What the dates and refusals rest on, read after the locks of the caller. */
async function readFacts(tx: OrgTx, marks: Marks, requestRef: string | null): Promise<Facts> {
  const audit = first(
    (
      await tx.query<{ last_sign_in: Date | null; newest: Date | null }>(
        `SELECT max(occurred_at) FILTER (WHERE action = 'auth.login' AND result = 'success')
                  AS last_sign_in,
                max(occurred_at) FILTER (WHERE NOT (
                    action IN ('org.licence_end', 'org.licence_offer_withdraw')
                    AND detail ->> 'requestRef' IS NOT DISTINCT FROM $1::text)) AS newest
         FROM audit_event WHERE org_id = app_org_id()`,
        [requestRef],
      )
    ).rows,
  );
  return {
    now: await databaseNow(tx),
    createdAt: marks.createdAt,
    lastSignIn: audit.last_sign_in?.getTime() ?? null,
    licences: (await licenceRows(tx)).map(grantOf),
    openOffers: (await offerRows(tx)).filter((o) => o.withdrawn_at === null).map((o) => o.id),
    processingMedia: await processingMedia(tx),
    newestAudit: audit.newest?.getTime() ?? null,
    notice: marks.notice,
  };
}

/** The rows of the customer in every deleted table, and in the kept ones. */
async function countRows(
  pool: MigratorPool,
  tx: OrgTx,
  orgId: OrgId,
): Promise<ReadonlyMap<string, number>> {
  interface Count {
    readonly name: string;
    readonly rows: number;
  }
  const own = (await tx.query<Count>(COUNTS)).rows;
  // These have forced row-level security and no policy: the migrator's own count proves nothing.
  const unseen = await asDefiner(
    pool,
    tx,
    async (definer) => (await definer.query<Count>(DEFINER_COUNTS, [orgId])).rows,
  );
  return new Map([...own, ...unseen].map(({ name, rows }) => [name, rows]));
}

/** Refuses a schema that holds a table nobody decided about, or that this tool does not know. */
async function checkSchema(tx: OrgTx): Promise<void> {
  const newest = first(
    (await tx.query<{ name: string | null }>('SELECT max(name) AS name FROM schema_migrations'))
      .rows,
  ).name;
  if (newest !== DECIDED_AT) {
    throw new RefusedError(
      `this database is at ${newest ?? 'no migration'}, and this tool knows ${DECIDED_AT}. Use the tool of the released commit; an older restored copy is migrated first`,
    );
  }
  const { rows } = await tx.query<{ name: string }>(
    `SELECT CASE n.nspname WHEN 'public' THEN '' ELSE n.nspname || '.' END || c.relname AS name
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`,
  );
  const decided = new Set<string>([...DELETED, ...KEPT, ...NOT_TOUCHED]);
  const found = new Set(rows.map(({ name }) => name));
  const wrong = [
    ...[...found].filter((name) => !decided.has(name)),
    ...[...decided].filter((name) => !found.has(name)),
  ];
  if (wrong.length > 0) {
    throw new RefusedError(
      `the tables of this database are not the ones this tool decided about: ${wrong.sort().join(', ')} (scripts/lib/org-delete-tables.ts)`,
    );
  }
}

/** One answer for a wrong name and for an id that does not exist. */
const NOT_FOUND =
  'no organisation has this id and this exact name. For one that is already deleted, give its case with --request-ref';

interface Found<T> {
  readonly orgId: OrgId;
  readonly value: T;
}

/**
 * Finds the organisation by its id and the exact name staff type, checks the schema, and reads.
 * The transaction is read only from the moment the organisation is entered, so PostgreSQL refuses
 * a write in it. After the end the name is replaced, and the id and the case are enough.
 */
async function look<T>(
  pool: MigratorPool,
  call: Invocation,
  desk: Desk,
  read: (tx: OrgTx, orgId: OrgId) => Promise<T>,
): Promise<Found<T>> {
  const name = await desk.ask(
    'Exact name of the organisation, as stored (empty when it is already deleted): ',
  );
  return changePreOrg(pool, statementOf(call.mode), async (pre, enterOrg) => {
    const org = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (
          await definer.query<{ org_id: string }>(
            `SELECT o.id AS org_id FROM public.organization o
             WHERE o.id = $1 AND CASE WHEN o.deletion_done_at IS NULL THEN o.name = $2
                                      ELSE o.deletion_ref = $3 END`,
            [call.orgId, name, call.requestRef],
          )
        ).rows[0],
    );
    if (org === undefined) throw new RefusedError(NOT_FOUND);
    const tx = await enterOrg(org.org_id);
    await tx.query("SELECT set_config('transaction_read_only', 'on', true)");
    await checkSchema(tx);
    return {
      value: { orgId: org.org_id, value: await read(tx, org.org_id) },
      audit: unaudited('nothing_changed'),
    };
  });
}

// ------------------------------------------------------------- refusals

const refuse = (problems: readonly string[]): never => {
  throw new RefusedError(problems.join('; '));
};

const anotherCase = (deletion: Started, requestRef: string): RefusedError =>
  new RefusedError(
    `the deletion of this organisation has started under case ${deletion.requestRef}, not ${requestRef}. One deletion has one case`,
  );

/** The started deletion of this case, or a refusal. */
function startedUnder({ deletion }: Marks, requestRef: string): Started {
  if (deletion === null) {
    throw new RefusedError('the deletion of this organisation has not started');
  }
  if (deletion.requestRef !== requestRef) throw anotherCase(deletion, requestRef);
  return deletion;
}

/** For what comes before a start alone: refuses once there is one, of any case. */
function notStarted({ deletion }: Marks): void {
  if (deletion === null) return;
  throw new RefusedError(
    deletion.doneAt === null
      ? `the deletion of this organisation has already started, under case ${deletion.requestRef}`
      : `this organisation is already deleted, under case ${deletion.requestRef}`,
  );
}

// ------------------------------------------------------------- plan

/** Section 6 of the note: what this tool cannot reach, which the case stays open for. */
const OPEN_PLACES = [
  'the sign-in accounts in Cognito, disabled and not deleted',
  'screens that were offline, and copied players: list those not seen since the start',
  'Stripe: the customer, its invoices and payments',
  'server logs, until they expire',
  "e-mails already sent, in TINNOX's own mailboxes",
  'automatic database backups and nightly disk snapshots, until they expire',
  'final and hand-made snapshots, exports and copies: each has a person and a delete-by date',
  'the case and its register entry',
] as const;

async function plan(pool: MigratorPool, call: PlanCall, desk: Desk): Promise<void> {
  const { orgId, value } = await look(pool, call, desk, async (tx, id) => {
    const marks = await readMarks(tx);
    return {
      marks,
      facts: await readFacts(tx, marks, call.requestRef),
      counts: await countRows(pool, tx, id),
      customer: await linkedCustomer(tx),
      screens: (
        await tx.query<{ id: string; name: string; live: boolean; last: Date | null }>(
          `SELECT d.id, d.name, s.last_heartbeat_at AS last,
                  EXISTS (SELECT 1 FROM player_registration r
                          WHERE r.display_id = d.id AND r.revoked_at IS NULL) AS live
           FROM display d LEFT JOIN display_delivery s ON s.display_id = d.id
           WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL ORDER BY d.name, d.id`,
        )
      ).rows,
      done: await readEnd(tx),
    };
  });
  const { marks, facts, counts, customer, screens, done } = value;
  const { deletion, notice } = marks;
  desk.log(`Plan for ${orgId} (${JSON.stringify(printable(marks.name))}). Nothing is changed.`);
  desk.log(`Environment ${desk.environment}, database host ${desk.databaseHost}`);
  if (deletion !== null && deletion.doneAt !== null) {
    for (const line of endLines(orgId, done)) desk.log(line);
    return;
  }
  if (deletion === null) {
    const clock = clockOf(facts);
    const { noticeFrom, startFrom } = datesOf(facts);
    desk.log(
      clock === null
        ? 'State: a licence runs, so no clock does'
        : `State: ${clock.kind === 'locked' ? 'locked' : 'try-out, last used'} since ${iso(clock.from)}`,
    );
    if (noticeFrom !== null) desk.log(`Notice possible from: ${iso(noticeFrom)}`);
    desk.log(
      notice === null
        ? 'Notice: none recorded'
        : `Notice: recorded ${iso(notice.at)} under ${notice.requestRef}`,
    );
    desk.log(
      `Earliest start on the notice route: ${startFrom === null ? 'not known before a notice' : iso(startFrom)}`,
    );
    const problems = startProblems(facts, {
      requestRef: call.requestRef ?? notice?.requestRef ?? '',
      basis: 'notice',
      startedOn: null,
    });
    desk.log(problems.length === 0 ? 'Nothing blocks the start.' : 'What blocks the start:');
    for (const problem of problems) desk.log(`  ${problem}`);
  } else {
    desk.log(
      `Deletion: started ${iso(deletion.startedAt)} under ${deletion.requestRef}, basis ${deletion.basis}; files ${deletion.filesAt === null ? 'due' : `recorded ${iso(deletion.filesAt)}`}. Carry on with run.`,
    );
  }
  desk.log('Rows to delete:');
  for (const name of DELETED) desk.log(`  ${name}: ${String(counts.get(name) ?? 0)}`);
  desk.log('Kept:');
  desk.log('  organization: 1, its name replaced at the end');
  for (const name of KEPT.slice(1)) desk.log(`  ${name}: ${String(counts.get(name) ?? 0)}`);
  desk.log('The media files are on the server and cannot be seen from here.');
  desk.log(`Stripe customer: ${customer ?? 'none linked'}`);
  desk.log(
    facts.openOffers.length === 0
      ? 'Open offers: none'
      : `Open offers: ${facts.openOffers.join(', ')}`,
  );
  desk.log('Screens, with their last report:');
  for (const { id, name, live, last } of screens) {
    desk.log(
      `  ${id} ${JSON.stringify(printable(name))}: ${last === null ? 'never' : last.toISOString()}${live ? '' : ', not connected'}`,
    );
  }
}

// ------------------------------------------------------------- notice

async function notice(pool: MigratorPool, call: NoticeCall, desk: Desk): Promise<void> {
  const { orgId } = await look(pool, call, desk, () => Promise.resolve());
  const line = await changeOrgAsMigrator(pool, orgId, statementOf('notice'), async (tx) => {
    await takeLicenceTurn(tx);
    const marks = await readMarks(tx, LOCK);
    notStarted(marks);
    const facts = await readFacts(tx, marks, call.requestRef);
    const problems = noticeProblems(facts, call.requestRef);
    const clock = clockOf(facts);
    if (problems.length > 0 || clock === null) return refuse(problems);
    if (marks.notice !== null) {
      return {
        value: `The notice is already recorded, ${iso(marks.notice.at)}; nothing changed.`,
        audit: unaudited('nothing_changed'),
      };
    }
    await tx.query(
      `UPDATE organization SET deletion_notice_ref = $1, deletion_notice_at = $2,
              deletion_notice_lock_at = $3
       WHERE id = app_org_id()`,
      [call.requestRef, new Date(facts.now), new Date(clock.from)],
    );
    const { startFrom } = datesOf({
      ...facts,
      notice: { requestRef: call.requestRef, at: facts.now, clockFrom: clock.from },
    });
    return {
      value: `Notice recorded ${iso(facts.now)} under ${call.requestRef}. The earliest start is ${iso(startFrom ?? facts.now)}.`,
      audit: event('org.deletion_notice', orgId, {
        requestRef: call.requestRef,
        executedBy: call.executedBy,
        clock: clock.kind,
        clockFrom: iso(clock.from),
      }),
    };
  });
  desk.log(line);
}

async function withdrawNotice(pool: MigratorPool, call: WithdrawCall, desk: Desk): Promise<void> {
  const { orgId } = await look(pool, call, desk, () => Promise.resolve());
  const line = await changeOrgAsMigrator(pool, orgId, statementOf(call.mode), async (tx) => {
    await takeLicenceTurn(tx);
    const marks = await readMarks(tx, LOCK);
    notStarted(marks);
    if (marks.notice === null) {
      return {
        value: 'No notice is recorded; nothing changed.',
        audit: unaudited('nothing_changed'),
      };
    }
    if (marks.notice.requestRef !== call.requestRef) {
      return refuse([
        `the recorded notice is of case ${marks.notice.requestRef}: name that case to withdraw it`,
      ]);
    }
    await tx.query(
      `UPDATE organization SET deletion_notice_ref = NULL, deletion_notice_at = NULL,
              deletion_notice_lock_at = NULL
       WHERE id = app_org_id()`,
    );
    return {
      value: `The notice of ${call.requestRef} is withdrawn.`,
      audit: event('org.deletion_notice_withdrawn', orgId, {
        requestRef: call.requestRef,
        executedBy: call.executedBy,
        reason: call.reason,
      }),
    };
  });
  desk.log(line);
}

// ------------------------------------------------------------- start

/** Runs one deletion of a group and says how many rows went. */
async function remove(
  pool: MigratorPool,
  tx: OrgTx,
  orgId: OrgId,
  { text, limit, counted, definer }: Deletion,
): Promise<number> {
  const { rows, rowCount } =
    definer === true
      ? await asDefiner(pool, tx, async (as) => as.query<{ rows?: number }>(text, [orgId]))
      : await tx.query<{ rows?: number }>(text, limit === null ? [] : [limit]);
  return counted === true ? (rows[0]?.rows ?? 0) : (rowCount ?? 0);
}

async function confirmStart(
  call: StartCall,
  desk: Desk,
  counts: ReadonlyMap<string, number>,
): Promise<void> {
  const questions = [
    'Is there no dispute with this customer? (yes/no) ',
    'Is there no legal hold on its data? (yes/no) ',
    'Is no invoice open and no payment on its way? (yes/no) ',
  ];
  for (const question of questions) {
    if ((await desk.ask(question)).trim().toLowerCase() !== 'yes') {
      throw new RefusedError('not confirmed. Settle it first, then start again');
    }
  }
  desk.log(`Environment: ${desk.environment}`);
  desk.log(`Database host: ${desk.databaseHost}`);
  desk.log('Rows that will be deleted:');
  for (const name of DELETED) desk.log(`  ${name}: ${String(counts.get(name) ?? 0)}`);
  desk.log('All media files of this organisation will be deleted too.');
  desk.log('This cannot be undone.');
  if ((await desk.ask('Type the id of the organisation again to start: ')).trim() !== call.orgId) {
    throw new RefusedError('the id is not the same');
  }
}

const alreadyStarted = (deletion: Started): string =>
  `The deletion already started, ${iso(deletion.startedAt)}; nothing changed. Carry on with run.`;

async function start(pool: MigratorPool, call: StartCall, desk: Desk): Promise<void> {
  const { orgId, value } = await look(pool, call, desk, async (tx, id) => {
    const marks = await readMarks(tx);
    return {
      marks,
      facts: await readFacts(tx, marks, call.requestRef),
      counts: await countRows(pool, tx, id),
    };
  });
  const begun = (marks: Marks): Started | null => {
    if (marks.deletion?.requestRef !== call.requestRef) notStarted(marks);
    if (marks.deletion !== null && marks.deletion.doneAt !== null) notStarted(marks);
    return marks.deletion;
  };
  const before = begun(value.marks);
  if (before !== null) return desk.log(alreadyStarted(before));
  // Judged here so that nobody answers questions for nothing; what counts is judged below.
  const problems = startProblems(value.facts, call);
  if (problems.length > 0) return refuse(problems);
  await confirmStart(call, desk, value.counts);

  const lines = await changeOrgAsMigrator(pool, orgId, statementOf('start'), (tx) =>
    close(pool, tx, orgId, call, value.marks.name, begun),
  );
  for (const line of lines) desk.log(line);
}

/** The start's one transaction (section 4): everything that lets anybody in closes together. */
async function close(
  pool: MigratorPool,
  tx: OrgTx,
  orgId: OrgId,
  call: StartCall,
  name: string,
  begun: (marks: Marks) => Started | null,
): Promise<Change<readonly string[]>> {
  await takeLicenceTurn(tx);
  await lockOrgMembership(tx);
  const marks = await readMarks(tx, LOCK);
  const deletion = begun(marks);
  if (deletion !== null) {
    return { value: [alreadyStarted(deletion)], audit: unaudited('nothing_changed') };
  }
  if (marks.name !== name) return refuse([NOT_FOUND]);
  // A sign-in holds its member row until its audit row is committed: waited for here, so that a
  // try-out's clock is read after it.
  await tx.query(
    'SELECT 1 FROM membership WHERE org_id = app_org_id() ORDER BY id FOR NO KEY UPDATE',
  );
  const facts = await readFacts(tx, marks, call.requestRef);
  // The media are judged last, after the doors are closed.
  const problems = startProblems({ ...facts, processingMedia: 0 }, call);
  if (problems.length > 0) return refuse(problems);

  await openStep(tx, call.requestRef, 'start');
  const { started_at } = first(
    (
      await tx.query<{ started_at: Date }>(
        `UPDATE organization
         SET deletion_ref = $1, deletion_basis = $2, deletion_started_at = transaction_timestamp(),
             web_pages_enabled = false, wayfinding_enabled = false
         WHERE id = app_org_id() RETURNING deletion_started_at AS started_at`,
        [call.requestRef, call.basis],
      )
    ).rows,
  );
  const steps: [DeletionStep, number][] = [['features_off', marks.featuresOn]];
  const members = await tx.query(
    `UPDATE membership SET removed_at = transaction_timestamp()
     WHERE org_id = app_org_id() AND removed_at IS NULL`,
  );
  steps.push(['members_removed', members.rowCount ?? 0]);
  const screens = await tx.query(
    `UPDATE player_registration SET revoked_at = now(), revoked_reason = 'operator'
     WHERE org_id = app_org_id() AND revoked_at IS NULL`,
  );
  steps.push(['screens_revoked', screens.rowCount ?? 0]);
  for (const { step, deletion: rows } of START) {
    steps.push([step, await remove(pool, tx, orgId, rows)]);
  }
  // A running upload holds its member row, so it committed before the members were marked, or it
  // is refused: what is still in processing now is all there will be.
  if (call.basis === 'restore') {
    const failed = await tx.query(
      `UPDATE media SET status = 'failed', error_code = 'inspection_failed'
       WHERE org_id = app_org_id() AND status = 'processing'`,
    );
    steps.push(['media_failed', failed.rowCount ?? 0]);
  } else {
    const processing = await processingMedia(tx);
    if (processing > 0) return refuse([processingProblem(processing)]);
  }

  const run = { requestRef: call.requestRef, executedBy: call.executedBy };
  return {
    value: [
      `Deletion started ${started_at.toISOString()} under ${call.requestRef}. Write this time in the register now.`,
      ...steps.map(([step, count]) => `  ${step}: ${String(count)}`),
      'The customer is closed: nobody can sign in, and its screens and map links are refused.',
      'Next: open one of its map codes, which must not open. Then: run',
    ],
    audit: [
      event('org.deletion_started', orgId, {
        ...run,
        approvedBy: call.approvedBy,
        basis: call.basis,
        noDispute: true,
        noLegalHold: true,
        noOpenPayment: true,
        ...(call.startedOn === null ? {} : { firstStartedAt: iso(call.startedOn) }),
      }),
      ...steps
        .filter(([, count]) => count > 0)
        .map(([step, count]) => event('org.deletion_step', orgId, { ...run, step, count })),
    ],
  };
}

/** Names the case and the step to the two guards of 0044, for this transaction alone. */
async function openStep(
  tx: OrgTx,
  requestRef: string,
  step: 'start' | 'publications',
): Promise<void> {
  await tx.query(
    `SELECT set_config('tinnox.deletion_ref', $1, true), set_config('tinnox.deletion_step', $2, true)`,
    [requestRef, step],
  );
}

// ------------------------------------------------------------- accounts

async function accounts(pool: MigratorPool, call: AccountsCall, desk: Desk): Promise<void> {
  const { value } = await look(pool, call, desk, async (tx) => {
    startedUnder(await readMarks(tx), call.requestRef);
    return (
      await tx.query<{ oidc_sub: string }>(
        'SELECT oidc_sub FROM membership WHERE org_id = app_org_id() ORDER BY oidc_sub',
      )
    ).rows;
  });
  for (const { oidc_sub } of value) desk.log(printable(oidc_sub));
  desk.log(
    `${String(value.length)} sign-in accounts. Disable each, or note why it stays. Write only the number in the register, then: run --accounts-handled ${String(value.length)}`,
  );
}

// ------------------------------------------------------------- run

/** One run of `run`: what every step needs. */
interface Run {
  readonly pool: MigratorPool;
  readonly orgId: OrgId;
  readonly call: RunCall;
  readonly desk: Desk;
}

/**
 * One transaction of the run: the locks, the organisation row last of them, and its marks read
 * again. A second operator may have finished meanwhile: then `work` is not called.
 */
async function inStep<T>(
  { pool, orgId, call }: Run,
  work: (tx: OrgTx, deletion: Started) => Promise<Change<T>>,
  options: { readonly memberLocks?: boolean } = {},
): Promise<T | 'already done'> {
  return changeOrgAsMigrator<T | 'already done'>(pool, orgId, statementOf('run'), async (tx) => {
    if (options.memberLocks === true) {
      await takeLicenceTurn(tx);
      await lockOrgMembership(tx);
    }
    const deletion = startedUnder(await readMarks(tx, LOCK), call.requestRef);
    if (deletion.doneAt !== null) {
      return { value: 'already done', audit: unaudited('nothing_changed') };
    }
    return work(tx, deletion);
  });
}

const stepEvent = (
  { orgId, call }: Run,
  step: DeletionStep,
  count: number,
  accountsHandled?: number,
): AuditInput =>
  event('org.deletion_step', orgId, {
    requestRef: call.requestRef,
    executedBy: call.executedBy,
    step,
    count,
    ...(accountsHandled === undefined ? {} : { accounts: accountsHandled }),
  });

/** One round of a group: every table in order, up to the first that may hold more. */
async function round(run: Run, group: Group): Promise<number | 'already done'> {
  try {
    return await inStep(run, async (tx) => {
      if (group.statementLimit !== undefined) await tx.query(group.statementLimit);
      if (group.opens !== undefined) await openStep(tx, run.call.requestRef, group.opens);
      let count = 0;
      for (const deletion of group.deletions) {
        const gone = await remove(run.pool, tx, run.orgId, deletion);
        count += gone;
        if (deletion.limit !== null && gone >= deletion.limit) break;
      }
      return {
        value: count,
        audit: count === 0 ? unaudited('nothing_changed') : stepEvent(run, group.step, count),
      };
    });
  } catch (error) {
    if (!isStatementTimeout(classifyDbError(error))) throw error;
    throw new RefusedError(
      `a round of ${group.step} ran into its time limit and was rolled back; the rounds before it stand. Run the same command again, later if an old transaction is still open`,
    );
  }
}

/** The rounds of a group until one finds nothing. */
async function empty(run: Run, group: Group): Promise<void> {
  for (;;) {
    const count = await round(run, group);
    if (count === 'already done' || count === 0) return;
    run.desk.log(`${group.step}: ${String(count)} rows deleted`);
  }
}

const CLEAN_UPS = 5;
const CLEAN_UP_PAUSE_MS = 2_000;

/**
 * VACUUM and ANALYZE of the play tables (step 6b): each publication deleted looks for its plays
 * among every customer's, which is slow while the entries of the plays just deleted stand in the
 * index. Neither statement can carry a value or run in a transaction, and neither changes data.
 *
 * Gives the deleted rows that VACUUM had to leave, and tries a few times first: an automatic
 * ANALYZE holds rows back for a moment only, and the statistics can get this connection's last
 * deletes after the VACUUM that cleared them.
 */
async function cleanUpPlays(run: Run): Promise<number> {
  let left = 0;
  for (let times = 1; times <= CLEAN_UPS; times += 1) {
    if (times > 1) await sleep(CLEAN_UP_PAUSE_MS);
    await run.pool.query(
      'VACUUM public.play_record, public.play_batch, public.play_quarter, public.play_day',
    );
    left = await leftPlays(run);
    if (left === 0) break;
  }
  await run.pool.query(
    'ANALYZE public.play_record, public.play_batch, public.play_quarter, public.play_day',
  );
  return left;
}

/** Rows whose delete looks into the play tables. */
const holdsPublications = (run: Run): Promise<boolean | 'already done'> =>
  inStep(run, async (tx) => ({
    value: first(
      (
        await tx.query<{ left: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM publication WHERE org_id = app_org_id())
               OR EXISTS (SELECT 1 FROM player_registration WHERE org_id = app_org_id()) AS left`,
        )
      ).rows,
    ).left,
    audit: unaudited('nothing_changed'),
  }));

/**
 * As the last VACUUM counted them: what it could not clear. ANALYZE would add the markers VACUUM
 * leaves on purpose, with their index entries, when they stand on under 2% of a table's pages.
 */
async function leftPlays(run: Run): Promise<number> {
  const dead = await inStep(run, async (tx) => ({
    value: first(
      (
        await tx.query<{ dead: number }>(
          `SELECT coalesce(sum(n_dead_tup), 0)::int AS dead FROM pg_stat_user_tables
           WHERE relid IN ('public.play_record'::regclass, 'public.play_batch'::regclass)`,
        )
      ).rows,
    ).dead,
    audit: unaudited('nothing_changed'),
  }));
  return dead === 'already done' ? 0 : dead;
}

/** Why the server's line does not fit this run, whatever the database says; null when it does. */
function lineProblem(files: FilesResult, call: RunCall, desk: Desk): string | null {
  if (files.host.toLowerCase() !== desk.databaseHost.toLowerCase()) {
    return "the server's line names another database host: it is of another environment";
  }
  if (files.orgId !== call.orgId) return "the server's line is of another organisation";
  if (files.requestRef !== call.requestRef) return "the server's line is of another case";
  if (!files.absent) return "the server's line says that the media folder is still there";
  return null;
}

const filesDetail = ({ call }: Run, files: FilesResult) => ({
  requestRef: call.requestRef,
  executedBy: call.executedBy,
  filesAbsentAt: files.at,
  filesRemoved: files.removed,
  oldSharedEntries: files.oldSharedEntries,
});

/** Step 5: the media folder is gone. */
async function recordFiles(run: Run, files: FilesResult): Promise<void> {
  const recorded = await inStep(run, async (tx, deletion) => {
    if (deletion.filesAt !== null) return { value: false, audit: unaudited('nothing_changed') };
    const problem = filesTimeProblem(
      Date.parse(files.at),
      deletion.startedAt,
      await databaseNow(tx),
    );
    if (problem !== null) return refuse([problem]);
    await tx.query('UPDATE organization SET deletion_files_at = now() WHERE id = app_org_id()');
    return { value: true, audit: event('org.deletion_files', run.orgId, filesDetail(run, files)) };
  });
  if (recorded === true) run.desk.log(`files: recorded as gone, ${files.at}`);
}

const memberCount = async (tx: OrgTx): Promise<number> =>
  first(
    (
      await tx.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM membership WHERE org_id = app_org_id()',
      )
    ).rows,
  ).n;

/** Step 8. Returns false when staff have not said yet that the sign-in accounts are handled. */
async function deleteMembers(run: Run): Promise<boolean> {
  const { accountsHandled } = run.call;
  const count = await inStep<number | 'not confirmed'>(
    run,
    async (tx) => {
      const members = await memberCount(tx);
      if (members === 0) return { value: 0, audit: unaudited('nothing_changed') };
      if (accountsHandled === null) {
        return { value: 'not confirmed', audit: unaudited('nothing_changed') };
      }
      if (accountsHandled !== members) {
        return refuse([
          `${String(accountsHandled)} accounts were confirmed, and there are ${String(members)} member records: run accounts and count again`,
        ]);
      }
      for (const deletion of MEMBERS.deletions) await remove(run.pool, tx, run.orgId, deletion);
      return { value: members, audit: stepEvent(run, MEMBERS.step, members, accountsHandled) };
    },
    { memberLocks: true },
  );
  if (count === 'not confirmed') return false;
  if (count !== 'already done' && count > 0) {
    run.desk.log(`${MEMBERS.step}: ${String(count)} rows deleted`);
  }
  return true;
}

/** What the end wrote, for a run that asks again. */
interface End {
  readonly filesAbsentAt: string;
  readonly oldSharedEntries: number;
}

async function readEnd(tx: OrgTx): Promise<End | null> {
  const { rows } = await tx.query<{ detail: End }>(
    `SELECT detail FROM audit_event
     WHERE org_id = app_org_id() AND action = 'org.deleted' ORDER BY id LIMIT 1`,
  );
  return rows[0]?.detail ?? null;
}

function endLines(orgId: OrgId, end: End | null): string[] {
  return [
    `DATABASE DONE for ${orgId}. The whole deletion is not finished.`,
    `The media folder was last found absent: ${end?.filesAbsentAt ?? 'not known'}`,
    'Still open, for a person to close in the register, each with its date:',
    ...(end !== null && end.oldSharedEntries > 0
      ? [
          `  ${String(end.oldSharedEntries)} old entries in the folders all customers share: look again with org-files-delete, two hours later and with the API running, until it reports none`,
        ]
      : []),
    ...OPEN_PLACES.map((place) => `  ${place}`),
  ];
}

/** Step 10: only kept rows are left and the folder was found absent after the last of them went. */
async function finish(run: Run, files: FilesResult): Promise<readonly string[]> {
  const lines = await inStep(run, async (tx, deletion) => {
    const counts = await countRows(run.pool, tx, run.orgId);
    const left = DELETED.filter((name) => (counts.get(name) ?? 0) > 0);
    if (left.length > 0) {
      return refuse([`rows are left in ${left.join(', ')}. Run the same command again`]);
    }
    const at = Date.parse(files.at);
    const problem = filesTimeProblem(at, deletion.startedAt, await databaseNow(tx));
    if (problem !== null) return refuse([problem]);
    const { newest } = first(
      (
        await tx.query<{ newest: Date | null }>(
          `SELECT max(occurred_at) AS newest FROM audit_event
           WHERE org_id = app_org_id() AND action IN ('org.deletion_files', 'org.deletion_step')
             AND detail ->> 'requestRef' = $1`,
          [run.call.requestRef],
        )
      ).rows,
    );
    if (newest !== null && at <= newest.getTime()) {
      return refuse([
        "the server's line was taken before the last step of this deletion: run org-files-delete on the server again and give its new line",
      ]);
    }
    await tx.query(
      'UPDATE organization SET name = $1, deletion_done_at = now() WHERE id = app_org_id()',
      [DELETED_NAME],
    );
    const detail = filesDetail(run, files);
    return {
      value: endLines(run.orgId, detail),
      audit: event('org.deleted', run.orgId, detail),
    };
  });
  // Another run ended it meanwhile: what that one wrote is the result.
  return lines === 'already done' ? endLines(run.orgId, await endOf(run)) : lines;
}

const endOf = ({ pool, orgId }: Run): Promise<End | null> =>
  changeOrgAsMigrator(pool, orgId, statementOf('run'), async (tx) => ({
    value: await readEnd(tx),
    audit: unaudited('nothing_changed'),
  }));

const FILES_NEXT = (call: RunCall): string =>
  `Next, on the server: org-files-delete ${call.orgId} ${call.requestRef} delete. Then: run --files-result '<its line>'`;

async function carryOn(pool: MigratorPool, call: RunCall, desk: Desk): Promise<void> {
  const { orgId, value } = await look(pool, call, desk, async (tx) => ({
    deletion: startedUnder(await readMarks(tx), call.requestRef),
    now: await databaseNow(tx),
    end: await readEnd(tx),
  }));
  const run: Run = { pool, orgId, call, desk };
  const { deletion } = value;
  if (deletion.doneAt !== null) {
    for (const line of endLines(orgId, value.end)) desk.log(line);
    return;
  }
  // Before anything is changed: a line that cannot fit is refused with nothing done.
  let files = call.files;
  if (files !== null) {
    const problem =
      lineProblem(files, call, desk) ??
      filesTimeProblem(Date.parse(files.at), deletion.startedAt, value.now);
    if (problem !== null) return refuse([problem]);
  }

  await empty(run, ACCESS);
  if (deletion.filesAt === null) {
    if (files === null) return desk.log(FILES_NEXT(call));
    await recordFiles(run, files);
    // Spent: the end wants a look after the last row went.
    files = null;
  }
  for (const group of GROUPS) {
    if (group.step === 'publications' && (await holdsPublications(run)) === true) {
      const left = await cleanUpPlays(run);
      if (left > 0) {
        desk.log(
          `${String(left)} deleted rows still stand in the play tables, held back by an old open transaction or written meanwhile. The next step may be slow; if it stops at its time limit, run again later`,
        );
      }
    }
    await empty(run, group);
  }
  if (!(await deleteMembers(run))) {
    return desk.log(
      'Next: accounts. Disable each sign-in account, then: run --accounts-handled <n>',
    );
  }
  if (files === null) return desk.log(FILES_NEXT(call));
  for (const line of await finish(run, files)) desk.log(line);
}

// ------------------------------------------------------------- the CLI's side

/** Runs one parsed invocation. It prints as it goes: what was printed was committed. */
export function runInvocation(pool: MigratorPool, call: Invocation, desk: Desk): Promise<void> {
  switch (call.mode) {
    case 'plan':
      return plan(pool, call, desk);
    case 'notice':
      return notice(pool, call, desk);
    case 'withdraw-notice':
      return withdrawNotice(pool, call, desk);
    case 'start':
      return start(pool, call, desk);
    case 'accounts':
      return accounts(pool, call, desk);
    case 'run':
      return carryOn(pool, call, desk);
  }
}

/** Prints how a command ended and returns the exit code: 0 done, 1 refused, failed or unknown. */
export function reportEnd(ended: TxEnd<void>, error: (line: string) => void): 0 | 1 {
  switch (ended.end) {
    case 'committed':
      return 0;
    case 'rolled_back':
      if (ended.error instanceof RefusedError) error(`refused: ${ended.error.message}`);
      else {
        error(ended.error instanceof Error ? ended.error.message : String(ended.error));
        error(
          'The last step was rolled back; the steps printed above stand. plan says what was committed. Then run the same command again, with the same case.',
        );
      }
      return 1;
    case 'unknown':
      error(
        'outcome unknown: the last step may have been committed. plan says so. Then run the same command again, with the same case.',
      );
      return 1;
  }
}

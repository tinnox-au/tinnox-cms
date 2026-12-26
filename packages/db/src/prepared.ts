/**
 * Prepared statements: a statement sent with a name is parsed and planned once for each
 * connection, and PostgreSQL then reuses it. Without a name every send is parsed and planned
 * again, which was about half of the database's work for a player heartbeat.
 *
 * A statement opts in where it is sent: `tx.query(text, values, { prepared: true })`. It is for
 * fixed text that runs often, since every connection of the pool keeps each such statement until
 * it closes. Lint (tinnox/sql-fragments) refuses the option for text put together at run time,
 * whose variants would each be kept. The name is a hash of the text, so two texts never share one.
 *
 * - Row-level security: the policies read `app.org_id` through app_org_id() as the statement
 *   runs, so one plan serves every organisation and shows each only its own rows
 *   (packages/db/test/prepared.integration.test.ts).
 * - One plan also serves every size: PostgreSQL chooses it by averages and by the organisation
 *   it was made for. A statement that names a row by id and also gives its organisation and
 *   display may then go by those two and read a whole history, so find the row by id first, as
 *   PLAY_ITEMS_SQL does (apps/api/test/prepared-statements.integration.test.ts).
 * - A migration that changes the type of a column the statement returns or compares makes
 *   PostgreSQL refuse the kept statement on every connection that holds it, until that connection
 *   closes. A release stops the API before it migrates (infra/deploy/release.sh), so none
 *   outlives one. For a migration run any other way, isStalePlan has the connection destroyed:
 *   each fails at most one request, with a 500. Nothing is sent again by itself, since a callback
 *   may not be safe to run twice.
 * - A connection pooler in transaction mode has to carry names from one server connection to
 *   another: PgBouncer does from 1.21, with max_prepared_statements above 0. Without that,
 *   statements fail with 26000 or 42P05. Session locks (./session-lock.ts) and the start-up
 *   settings of createPool have to be settled for a pooler too.
 */
import { createHash } from 'node:crypto';
import { errorField } from './error-field.ts';

/** The third argument of a handle's `query`. */
export interface QueryOptions {
  /** Keep the statement and its plan on the connection: for fixed text that runs often. */
  readonly prepared: true;
}

const names = new Map<string, string>();

/** `text` as pg is to send it: with a name when it is prepared, one that fits 63 bytes. */
export function asSent(
  text: string,
  options: QueryOptions | undefined,
): string | { readonly name: string; readonly text: string } {
  if (options?.prepared !== true) return text;
  let name = names.get(text);
  if (name === undefined) {
    name = `tinnox_${createHash('sha256').update(text).digest('hex').slice(0, 32)}`;
    names.set(text, name);
  }
  return { name, text };
}

/**
 * True when a kept statement no longer fits the schema, of an error of a prepared statement:
 * - "cached plan must not change result type". SQLSTATE 0A000 covers every unsupported feature
 *   and the message follows the server's language, so the routine tells it;
 * - class 42, such as 42883 for a compared column whose type changed: the types of the values
 *   were settled when the statement was prepared. A statement that is itself wrong is of this
 *   class too, and then only costs a new connection.
 */
export function isStalePlan(error: unknown): boolean {
  const code = errorField(error, 'code');
  if (code === '0A000') return errorField(error, 'routine') === 'RevalidateCachedQuery';
  return typeof code === 'string' && code.startsWith('42');
}

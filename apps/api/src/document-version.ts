/**
 * The version check of the whole-document PUTs (playlist, schedule, layout) and of an app's content
 * (D24, adoption plan step 41c). Each replaces a whole set of rows, so a save from a stale
 * tab would silently drop another person's whole edit: the request names the version its edit
 * started from (`expectedUpdatedAt`), and the save goes ahead only while the row still has it.
 */
import { sql, type OrgTx, type SqlFragment } from '@tinnox/db';
import { HttpError } from './errors.ts';

export type WholeDocument = 'playlist' | 'schedule' | 'layout' | 'app';

/**
 * Whether the row's version is `$2`, at millisecond precision. PostgreSQL keeps `updated_at` in
 * microseconds; the DTO's `updatedAt` is node-postgres's Date of it (`iso`, db-helpers.ts), which
 * drops the microseconds the same way `date_trunc` does, so a value the API itself returned
 * always matches its row. The request's side is cut too, so a client that sends more digits is
 * compared on the same milliseconds.
 * Two saves in one millisecond cannot be told apart: residual RES-58 in
 * docs/security/controls.json.
 */
const SAME_VERSION = sql`date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $2::timestamptz)`;

/**
 * Locks the document's row FOR UPDATE and reads its version under that lock, in one statement:
 * a second save of the same document waits here for the first to commit and then compares with
 * the version the first one wrote. Row-level security and `org_id = app_org_id()` hide another
 * organisation's row, so its id finds nothing here, exactly as an id never issued: the caller
 * answers 404 before any version is compared, and a 409 never says that an id exists elsewhere.
 */
const LOCK_AT_VERSION: Readonly<Record<WholeDocument, SqlFragment>> = {
  // A deleted playlist keeps its row (deleted_at) and is answered as not found.
  playlist: sql`SELECT ${SAME_VERSION} AS current FROM playlist
             WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR UPDATE`,
  schedule: sql`SELECT ${SAME_VERSION} AS current FROM schedule
             WHERE id = $1 AND org_id = app_org_id() FOR UPDATE`,
  layout: sql`SELECT ${SAME_VERSION} AS current FROM layout
           WHERE id = $1 AND org_id = app_org_id() FOR UPDATE`,
  app: sql`SELECT ${SAME_VERSION} AS current FROM app
        WHERE id = $1 AND org_id = app_org_id() FOR UPDATE`,
};

const THIS: Readonly<Record<WholeDocument, string>> = {
  playlist: 'This playlist',
  schedule: 'This schedule',
  layout: 'This layout',
  app: 'This app',
};

/**
 * 409 `stale`: the document was saved after the version the request names. Only the code and a
 * message: never the current document or its version, which the client reads again itself. The
 * message does not say who saved it: an earlier request of the same person whose answer was lost
 * is answered the same way (BEH-2 of the group E review).
 */
const stale = (document: WholeDocument): HttpError =>
  new HttpError(
    'stale',
    `${THIS[document]} was saved after the version this change was made on. Load the current version and make again any change it does not show.`,
  );

/**
 * Takes the document's row lock, held until commit, and checks its version. False when the
 * caller's organisation has no such document (the caller answers 404). Throws 409 `stale` when
 * the stored version is not `expectedUpdatedAt`: the change then rolls back having written
 * nothing, and, as a business-rule refusal, writes no audit row (AGENTS.md section 3).
 */
export async function lockAtVersion(
  tx: OrgTx,
  document: WholeDocument,
  id: string,
  expectedUpdatedAt: string,
): Promise<boolean> {
  const locked = await tx.query<{ current: boolean }>(LOCK_AT_VERSION[document], [
    id,
    expectedUpdatedAt,
  ]);
  const row = locked.rows[0];
  if (row === undefined) return false;
  if (!row.current) throw stale(document);
  return true;
}

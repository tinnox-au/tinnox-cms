/**
 * A per-organisation ceiling on something counted (adoption plan step 22, section 2.5; SCX-05 of
 * review round 3): the organisation's lock for that thing, then the count, then the refusal or
 * the insert, in that order, in the caller's transaction. A count read without the lock lets two
 * transactions both see one below the ceiling and both insert; under the lock the second one
 * counts after the first has committed. Every counted ceiling of the API goes through here, so a
 * count cannot be written apart from its lock.
 */
import { lockOrgMembership } from './members.ts';
import type { OrgTx } from './tx.ts';

/**
 * The per-organisation lock of each counted thing, hashtextextended('tinnox.<name>:' || org, 0).
 * The names are the keys the routes took before this helper existed, so an API process of the
 * previous release, still serving during a deploy, waits on the same locks. 'membership' is the
 * member-management lock of lockOrgMembership, which the 0013 trigger also takes.
 * 'emergency_trigger_count' is the limits on sending emergency messages (CMS-14).
 * 'screen_licence' is the screen limit of an organisation's licences, for the pairing claim
 * (docs/licence-phase-1-build-spec.md section 6.2), which a revocation also takes
 * (lockScreenLicences): no older release took it. 'wayfinding_count' is the ceilings on an
 * organisation's wayfinding maps, versions, links and open closures (CMS-116), one lock for all
 * four, since none of them is written often: no older release took it either. 'licence_payment'
 * counts nothing here: sec.licence_grant_paid (0043) takes the key itself, and lockLicencePayments
 * takes it for the staff commands a payment must not cross (docs/licence-stripe-design.md section
 * 5.2). No older release took it either.
 */
export type CountedLock =
  | 'folder_count'
  | 'tag_count'
  | 'alert_recipient_count'
  | 'media_quota'
  | 'membership'
  | 'emergency_trigger_count'
  | 'screen_licence'
  | 'wayfinding_count'
  | 'licence_payment';

export interface CountedLimit<T> {
  readonly lock: CountedLock;
  /**
   * What is counted, read under the lock: rows, or bytes in use. It may throw a refusal that has
   * to come before the ceiling's (an address already on the list).
   */
  readonly count: (tx: OrgTx) => Promise<number>;
  /** How much the change adds to the count: 1 for a row (the default), the size of a file. */
  readonly adding?: number;
  /** The most the organisation may have. */
  readonly max: number;
  /**
   * Optional, for a change that may add nothing to the count: asked under the lock, after the
   * count (`counted`, what `count` gave) and only when the change would not fit, whether it adds
   * nothing after all (a new player for a screen that already uses a licence). A change that
   * adds nothing does not raise the count, so it is never refused, even when the count is already
   * past `max` (a ceiling lowered under it). Without it every change adds `adding`, as before.
   */
  readonly addsNothing?: (tx: OrgTx, counted: number) => Promise<boolean>;
  /**
   * Runs instead of the insert when the change would pass `max`, with the count: it throws the
   * refusal, or returns it when the refusal has an audit row to commit.
   */
  readonly whenFull: (counted: number) => T;
}

/**
 * Takes `limit.lock` for the transaction's organisation, counts, and runs `insert` only when the
 * change still fits under `limit.max` (the count plus what it adds is at most `max`) or, when it
 * does not, `limit.addsNothing` says it adds nothing; otherwise `limit.whenFull`. It runs on the
 * transaction of a change and opens none. The lock is held until that transaction ends, so the
 * insert has to be made inside `insert`.
 */
export async function withCountedLimit<T>(
  tx: OrgTx,
  limit: CountedLimit<T>,
  insert: (counted: number) => Promise<T>,
): Promise<T> {
  await lockCounted(tx, limit.lock);
  const counted = await limit.count(tx);
  if (
    counted + (limit.adding ?? 1) > limit.max &&
    (limit.addsNothing === undefined || !(await limit.addsNothing(tx, counted)))
  ) {
    return limit.whenFull(counted);
  }
  return insert(counted);
}

/**
 * The organisation's 'screen_licence' lock alone, counting nothing, for a change that can stop a
 * screen using a licence: a player revoked (revokeDisplayPlayer, which a screen's delete also
 * runs) or reset by itself. A pairing claim decides under this lock whether its screen already
 * uses a licence, and so adds none even over the limit (screenLimitOfClaim of the API), and acts
 * on the screen before its transaction ends. Such a change taken first is in the claim's count;
 * taken second, it waits until the claim has committed. Without it, a revocation committed in
 * between would let the claim connect, over the limit, a screen that no longer uses a licence.
 * Taken first in the change's transaction, as the claim takes it before the screen's locks.
 */
export async function lockScreenLicences(tx: OrgTx): Promise<void> {
  await lockCounted(tx, 'screen_licence');
}

/**
 * The organisation's 'licence_payment' lock alone, counting nothing, for a staff command that
 * writes a licence, an offer or the Stripe customer (docs/licence-stripe-design.md section 5.2, and
 * item 35 of its section 13). sec.licence_grant_paid (0043) takes the same key before it reads any of them, so a
 * payment and such a command take turns, and the second reads what the first committed. Taken as
 * the command's first statement inside the organisation: after the plain read of the organisation's
 * own row, and before the clock, every other read and every row lock. The clock is read after it,
 * with clock_timestamp(): now() is the start of the transaction, which lies before the wait.
 */
export async function lockLicencePayments(tx: OrgTx): Promise<void> {
  await lockCounted(tx, 'licence_payment');
}

async function lockCounted(tx: OrgTx, lock: CountedLock): Promise<void> {
  // Taken again when the change already holds it (changeAsOperator's lockMembership): a second
  // request for an advisory lock a transaction holds succeeds at once.
  if (lock === 'membership') return lockOrgMembership(tx);
  const { rows } = await tx.query<{ in_org: boolean }>(
    `SELECT app_org_id() IS NOT NULL AS in_org,
            pg_advisory_xact_lock(hashtextextended('tinnox.' || $1::text || ':' || app_org_id()::text, 0))`,
    [lock],
  );
  // As in lockOrgMembership: pg_advisory_xact_lock(NULL) takes no lock and says nothing.
  if (rows[0]?.in_org !== true) {
    throw new Error(
      'withCountedLimit (and lockScreenLicences, lockLicencePayments) requires an organisation context: call it on the tx of changeAsOperator (apps/api/src/auth/permissions.ts) or of changeOrg (@tinnox/db), or in an offline tool on that of changeOrgAsMigrator (@tinnox/db/migrate)',
    );
  }
}

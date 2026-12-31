/**
 * The one check that keeps staff commands off an organisation that is deleted or being deleted
 * (CMS-195; docs/customer-deletion-design.md section 3). A command calls it inside the
 * organisation, after the lock it takes first: the licence turn or the membership lock, which the
 * start of a deletion takes too, or with `lock` the organisation row itself. So a command either
 * commits before the start, which then sees what it wrote, or finds the mark here.
 * tests/integration/org-closed.test.ts runs every staff command against a closed organisation.
 */
import { sql, type OrgTx } from '@tinnox/db';
import { RefusedError } from './provision-args.ts';

export const CLOSED = 'this organisation is deleted or being deleted';

export async function isClosed(
  tx: OrgTx,
  options: { readonly lock?: true } = {},
): Promise<boolean> {
  const { rows } = await tx.query<{ closed: boolean }>(
    `SELECT deletion_started_at IS NOT NULL AS closed FROM organization
     WHERE id = app_org_id()${options.lock === true ? sql` FOR NO KEY UPDATE` : sql``}`,
  );
  return rows[0]?.closed === true;
}

export async function refuseClosed(
  tx: OrgTx,
  options: { readonly lock?: true } = {},
): Promise<void> {
  if (await isClosed(tx, options)) throw new RefusedError(CLOSED);
}

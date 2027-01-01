/**
 * The tags of one media item or one display, written by the media and display routes
 * inside their own transaction. Outside routes/ because both route files share it
 * (decision D6); the tag routes themselves are in routes/tags.ts.
 */
import { ABSOLUTE, type TagScope, type TagDelta } from '@tinnox/contracts';
import { sql, type OrgTx } from '@tinnox/db';
import type { ConstraintAnswers } from './auth/permissions.ts';
import { bigintToNumber } from './db-helpers.ts';
import { HttpError, notFound } from './errors.ts';

/** The join table of each scope. Fixed text: nothing here comes from a request. */
const TAG_JOIN = {
  media: { table: sql`media_tag`, target: sql`media_id` },
  display: { table: sql`display_tag`, target: sql`display_id` },
} as const satisfies Record<TagScope, unknown>;

/**
 * Both routes keep the foreign keys as a last line of defence. A missing tag answers 404
 * whether the locked check below or the database constraint catches it.
 */
export const UNKNOWN_TAG = {
  media_tag_tag_fk: () => notFound('The tag'),
  display_tag_tag_fk: () => notFound('The tag'),
} as const satisfies ConstraintAnswers;

/**
 * Replaces the tags or applies the requested additions and removals in
 * the caller's transaction. The caller has locked the item. A tag to set or add that does not
 * exist in this organisation, or belongs to the other scope, answers 404, the same as an id
 * that was never issued. A tag to remove is not checked: one that is unknown, of the other
 * scope or of another organisation matches no row, so removing a tag deleted meanwhile is not
 * an error. Answers whether a row of the join table was deleted or inserted.
 */
export async function updateTags(
  tx: OrgTx,
  scope: TagScope,
  targetId: string,
  update: string[] | TagDelta,
): Promise<boolean> {
  const join = TAG_JOIN[scope];
  const replace = Array.isArray(update);
  const add = replace ? update : update.add;
  if (add.length > 0) {
    // Tag deletion locks the tag before cascading to its joins. Take the insert's
    // foreign-key lock here, before deleting any joins, in the same order.
    const known = await tx.query(
      `SELECT 1 FROM tag
       WHERE org_id = app_org_id() AND scope = $1 AND id = ANY($2::uuid[])
       ORDER BY id FOR KEY SHARE`,
      [scope, add],
    );
    if (known.rowCount !== add.length) throw notFound('The tag');
  }
  const remove = replace ? sql`NOT (tag_id = ANY($2::uuid[]))` : sql`tag_id = ANY($2::uuid[])`;
  const deleted = await tx.query(
    `DELETE FROM ${join.table}
     WHERE ${join.target} = $1 AND org_id = app_org_id() AND ${remove}`,
    [targetId, replace ? update : update.remove],
  );
  let inserted = 0;
  if (add.length > 0) {
    const result = await tx.query(
      `INSERT INTO ${join.table} (${join.target}, tag_id, org_id)
       SELECT $1, t.tag_id, app_org_id() FROM unnest($2::uuid[]) AS t(tag_id)
       ON CONFLICT DO NOTHING`,
      [targetId, add],
    );
    inserted = result.rowCount ?? 0;
  }
  if (!replace && inserted > 0) {
    const count = await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${join.table} WHERE ${join.target} = $1 AND org_id = app_org_id()`,
      [targetId],
    );
    if (bigintToNumber(count.rows[0]?.n ?? 0) > ABSOLUTE.maxTagsPerItem) {
      throw new HttpError(
        'validation_failed',
        `An item may have at most ${ABSOLUTE.maxTagsPerItem} tags.`,
      );
    }
  }
  return (deleted.rowCount ?? 0) + inserted > 0;
}

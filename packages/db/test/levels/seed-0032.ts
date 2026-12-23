// Level 0032, the totals of play records: in 0004's first organisation, one batch from the paired
// player of its published display with two records of the image of its first publication, either
// side of a UTC midnight, the second under an emergency message. Only the records are planted:
// 0032's trigger writes their totals, as it does for a player's batch. The times are fixed, and
// earlier than any seed-0021 can now plant, so no record of that level falls in the same block.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0032';

export const PLAYS = {
  batch: id(L, 1),
  /** The last seconds of a UTC day: counted. */
  before: '2026-08-31T23:59:55.000Z',
  /** The first seconds of the next: not counted, so its totals have no first and no last. */
  after: '2026-09-01T00:00:05.000Z',
} as const;

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, A.org, async () => {
    await client.query(
      `WITH stored AS (
         INSERT INTO play_batch
           (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
         VALUES ($1, $2, $3, $4, now(), 2, 0, 0)
         RETURNING id
       )
       INSERT INTO play_record
         (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
          duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
       SELECT $1, $2, stored.id, $5, 0, 0, $6, r.ended_at, r.duration_ms, 1, 'completed',
              r.obscured, 'server', false, 'logged'
       FROM stored, (VALUES ($7::timestamptz, 5000, 'none'), ($8::timestamptz, 7000, 'emergency'))
         AS r (ended_at, duration_ms, obscured)`,
      [
        A.org,
        A.published,
        A.registration,
        PLAYS.batch,
        A.publication1,
        A.media,
        PLAYS.before,
        PLAYS.after,
      ],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: a play batch from the player of its published display with two records of one image, either side of a UTC midnight, the second under an emergency message; the trigger of 0032 writes their totals",
  seed,
};

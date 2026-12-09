// Level 0021, play records: in 0004's first organisation, two batches from the paired player of
// its published display. One received now, with one record of the image of its first
// publication; one received 100 days ago, past the 93 days records are kept, with its record.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0021';

export const BATCHES = { recent: id(L, 1), expired: id(L, 2) } as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  await inOrg(client, A.org, async () => {
    for (const [batchId, age] of [
      [BATCHES.recent, '0 days'],
      [BATCHES.expired, '100 days'],
    ] as const) {
      await q(
        `WITH stored AS (
           INSERT INTO play_batch
             (org_id, display_id, registration_id, batch_id, sent_at, received_at, records,
              dropped, lost)
           VALUES ($1, $2, $3, $4, now() - $7::interval, now() - $7::interval, 1, 0, 0)
           RETURNING id, received_at
         )
         INSERT INTO play_record
           (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
            received_at, duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
         SELECT $1, $2, stored.id, $5, 0, 0, $6, stored.received_at - interval '20 seconds',
                stored.received_at, 5000, 1, 'completed', 'none', 'server', false, 'logged'
         FROM stored`,
        [A.org, A.published, A.registration, batchId, A.publication1, A.media, age],
      );
    }
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: two play batches from the player of its published display, each with one record of the image of its first publication; one received now, one 100 days ago",
  seed,
};

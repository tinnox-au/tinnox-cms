// Level 0018, which release a Linux player runs: two published releases, a channel that offers
// the newer one, and the display of 0013's first organisation assigned to it and pinned to the
// older one, with an alert already raised for a failed trial.
import { asDefiner, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';

const L = '0018';

export const PRODUCT = 'player-device-linux';
export const CHANNEL = 'pilot';
export const RELEASES = {
  older: { sequence: 12, manifestSha256: 'c'.repeat(64), keysetVersion: 1 },
  newer: { sequence: 13, manifestSha256: 'd'.repeat(64), keysetVersion: 2 },
} as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  // The two tables have no organisation and no policy: only tinnox_definer writes them.
  await asDefiner(client, async () => {
    for (const release of Object.values(RELEASES)) {
      await q(
        `INSERT INTO player_release (product, sequence, manifest_sha256, keyset_version)
         VALUES ($1, $2, $3, $4)`,
        [PRODUCT, release.sequence, release.manifestSha256, release.keysetVersion],
      );
    }
    await q('INSERT INTO player_channel (product, name, sequence) VALUES ($1, $2, $3)', [
      PRODUCT,
      CHANNEL,
      RELEASES.newer.sequence,
    ]);
  });
  await inOrg(client, BEFORE_ALERTS_A.org, async () => {
    await q(
      `INSERT INTO display_update
         (display_id, org_id, product, channel, pinned_sequence, alerted_result, alerted_at)
       VALUES ($1, $2, $3, $4, $5, 'f13', now())`,
      [BEFORE_ALERTS_A.display, BEFORE_ALERTS_A.org, PRODUCT, CHANNEL, RELEASES.older.sequence],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "two releases, a channel that offers the newer one, and 0013's first display assigned to it, pinned to the older one, with one update alert raised",
  seed,
};

// Level 0036, copied players: the display of 0013's first organisation, whose last report seed-0020
// planted, has an episode of copies: two runs in turn and a report without a run between them, and
// the episode recorded.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';

const L = '0036';

export const COPIES = {
  runs: [id(L, 1), null, id(L, 2)],
  /** In the same order, newest first. */
  runsAt: ['2026-12-26T03:00:30.000Z', '2026-12-26T03:00:15.000Z', '2026-12-26T03:00:00.000Z'],
  returns: 12,
  since: '2026-12-26T02:58:00.000Z',
  firstSeenAt: '2026-12-26T02:59:30.000Z',
  lastSeenAt: '2026-12-26T03:00:30.000Z',
} as const;

async function seed(client: SqlClient): Promise<void> {
  const { org, display } = BEFORE_ALERTS_A;
  await inOrg(client, org, async () => {
    await client.query(
      `UPDATE display_delivery
       SET recent_runs = $2, recent_runs_at = $3, run_returns = $4, run_returns_since = $5,
           copies_first_seen_at = $6, copies_last_seen_at = $7, copies_recorded_for = $6
       WHERE display_id = $1`,
      [
        display,
        COPIES.runs,
        COPIES.runsAt,
        COPIES.returns,
        COPIES.since,
        COPIES.firstSeenAt,
        COPIES.lastSeenAt,
      ],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "on the display of 0013's first organisation: two runs in turn and a report without one, twelve returns, and a recorded episode of copies",
  seed,
};

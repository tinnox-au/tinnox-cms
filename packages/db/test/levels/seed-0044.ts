// Level 0044, the deletion of a departed customer: what the staff tool org-delete could have left
// on an organisation's row by then. One organisation with a recorded notice, and one whose deletion
// has started and whose files are recorded as gone, with its last Owner removed by the start.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';

const L = '0044';

export const NOTIFIED = { org: id(L, 1), owner: id(L, 2), ref: 'DEL-441' } as const;
export const STARTED = { org: id(L, 11), owner: id(L, 12), ref: 'DEL-442' } as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  for (const [o, name] of [
    [NOTIFIED, 'Level 0044 notified'],
    [STARTED, 'Level 0044 started'],
  ] as const) {
    await inOrg(client, o.org, async () => {
      await q('INSERT INTO organization (id, name) VALUES ($1, $2)', [o.org, name]);
      await q("INSERT INTO membership (id, org_id, oidc_sub, role) VALUES ($1, $2, $3, 'owner')", [
        o.owner,
        o.org,
        `level-0044-${o.owner}`,
      ]);
      await q(
        `UPDATE organization SET deletion_notice_ref = $2, deletion_notice_at = now() - interval '91 days',
                deletion_notice_lock_at = now() - interval '200 days'
         WHERE id = $1`,
        [o.org, o.ref],
      );
    });
  }
  await inOrg(client, STARTED.org, async () => {
    await q("SELECT set_config('tinnox.deletion_ref', $1, true)", [STARTED.ref]);
    await q("SELECT set_config('tinnox.deletion_step', 'start', true)");
    await q(
      `UPDATE organization SET deletion_ref = $2, deletion_basis = 'notice', deletion_started_at = now()
       WHERE id = $1`,
      [STARTED.org, STARTED.ref],
    );
    await q('UPDATE membership SET removed_at = now() WHERE org_id = $1', [STARTED.org]);
  });
  await inOrg(client, STARTED.org, async () => {
    await q('UPDATE organization SET deletion_files_at = now() WHERE id = $1', [STARTED.org]);
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    'an organisation with a recorded deletion notice, and one whose deletion has started, with its last Owner removed and its files recorded as gone',
  seed,
};

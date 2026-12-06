// Level 0020, emergency messages: in 0013's first organisation, a message for all screens that
// is still active, and a cleared one for its one display, which that display's player reported
// showing; the display's last report is a version 2 heartbeat that names the active message.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';

const L = '0020';

export const MESSAGES = {
  active: { id: id(L, 1), heading: 'Level 0020 evacuation', key: 'level-0020-active-key' },
  cleared: { id: id(L, 2), heading: 'Level 0020 lift fault', key: 'level-0020-cleared-key' },
} as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  const { org, owner, editor, display } = BEFORE_ALERTS_A;
  await inOrg(client, org, async () => {
    await q(
      `INSERT INTO emergency_message
         (id, org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
       VALUES ($1, $2, 'emergency', $3, E'Leave by the nearest exit.\\nDo not use the lifts.',
               'all', $4, now() + interval '24 hours', $5)`,
      [MESSAGES.active.id, org, MESSAGES.active.heading, owner, MESSAGES.active.key],
    );
    // Sent two hours ago for four hours, cleared after one. The clear names another member than
    // the sender: whoever holds the key may clear (the Editor of 0013 stands in as a member row).
    await q(
      `INSERT INTO emergency_message
         (id, org_id, severity, heading, body, scope, created_at, created_by, expires_at,
          cleared_at, cleared_by, idempotency_key)
       VALUES ($1, $2, 'notice', $3, '', 'screens', now() - interval '2 hours', $4,
               now() + interval '2 hours', now() - interval '1 hour', $5, $6)`,
      [MESSAGES.cleared.id, org, MESSAGES.cleared.heading, owner, editor, MESSAGES.cleared.key],
    );
    await q('INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, $3)', [
      MESSAGES.cleared.id,
      display,
      org,
    ]);
    await q(
      `INSERT INTO emergency_delivery (emergency_id, display_id, org_id, first_reported_at)
       VALUES ($1, $2, $3, now() - interval '90 minutes'), ($4, $2, $3, now())`,
      [MESSAGES.cleared.id, display, org, MESSAGES.active.id],
    );
    await q(
      `INSERT INTO display_delivery
         (display_id, org_id, last_heartbeat_at, reported_emergency_id, reported_schema_version)
       VALUES ($1, $2, now(), $3, 2)`,
      [display, org, MESSAGES.active.id],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0013's first organisation: an active message for all screens, a cleared one for its display with its target, both acknowledged by that display, and the display's last report as a version 2 heartbeat naming the active one",
  seed,
};

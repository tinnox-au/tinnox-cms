// Level 0035, licence notices: what the staff tool and the notice job could have written by
// then. In 0004's first organisation, which has a licence that counts (seed-0026): a confirmed
// licence contact, one with its first link out, and the 'ending_60' notice the job sent.
import { bytes32, id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0035';

export const CONTACTS = {
  confirmed: { id: id(L, 1), email: 'licences@level-0035.example' },
  waiting: { id: id(L, 2), email: 'accounts@level-0035.example', tokenHash: bytes32('30') },
} as const;

export const NOTICE = { id: id(L, 3), org: A.org, kind: 'ending_60', recipients: 1 } as const;

async function seed(client: SqlClient): Promise<void> {
  // As the staff tool writes a contact, and with the columns the API then sets: as the
  // migrator, inside the organisation.
  await inOrg(client, A.org, async () => {
    await client.query(
      `INSERT INTO licence_contact
         (id, org_id, email, confirmed_at, confirm_token_hash, confirm_expires_at, confirm_links)
       VALUES ($1, $3, $4, now() - interval '20 days', NULL, NULL, 1),
              ($2, $3, $5, NULL, $6, now() + interval '13 days', 1)`,
      [
        CONTACTS.confirmed.id,
        CONTACTS.waiting.id,
        A.org,
        CONTACTS.confirmed.email,
        CONTACTS.waiting.email,
        CONTACTS.waiting.tokenHash,
      ],
    );
    await client.query(
      `INSERT INTO licence_notice
         (id, org_id, kind, about, first_attempt_at, last_attempt_at, attempts, sent_at, recipients)
       VALUES ($1, $2, $3, now() + interval '59 days', now() - interval '1 day',
               now() - interval '1 day', 1, now() - interval '1 day', $4)`,
      [NOTICE.id, NOTICE.org, NOTICE.kind, NOTICE.recipients],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: a confirmed licence contact, one with its first link out, and a sent 'ending_60' notice",
  seed,
};

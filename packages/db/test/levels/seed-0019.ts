// Level 0019: no rows of its own.
import type { Seeder } from './sql.ts';

export const seeder: Seeder = {
  level: '0019',
  reason:
    '0019 only revokes three unused tinnox_definer grants (SELECT (invited_by) on member_invite, UPDATE on login_state and on pairing_claim_failure); no table, column or constraint changes.',
};

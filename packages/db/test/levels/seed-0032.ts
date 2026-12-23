// Level 0032: no rows of its own.
import type { Seeder } from './sql.ts';

export const seeder: Seeder = {
  level: '0032',
  reason:
    '0032 only grants tinnox_app INSERT on eight columns of wayfinding_closure and UPDATE on the clearing pair, and changes no table, column, check or row, so a 0032 installation holds no closure that seed-0027 did not already plant in both shapes (in force and cleared). What the grants let the runtime role write on those rows is held in migration-0032.integration.test.ts.',
};

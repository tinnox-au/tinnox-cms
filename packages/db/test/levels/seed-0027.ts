// Level 0027: no rows of its own.
import type { Seeder } from './sql.ts';

export const seeder: Seeder = {
  level: '0027',
  reason:
    '0027 only adds a read-only function, sec.displays_in_use(), and changes no table, column, constraint or grant on a table, so a 0027 installation holds nothing an earlier level could not. What the function returns for the rows the earlier levels planted is held in migration-0027.integration.test.ts.',
};

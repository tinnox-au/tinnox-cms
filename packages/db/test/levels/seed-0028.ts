// Level 0028: no rows of its own.
import type { Seeder } from './sql.ts';

export const seeder: Seeder = {
  level: '0028',
  reason:
    '0028 only adds a read-only function, sec.displays_in_use(), and changes no table, column, constraint or grant on a table, so a 0028 installation holds nothing an earlier level could not. What the function returns for the rows the earlier levels planted is held in migration-0028.integration.test.ts.',
};

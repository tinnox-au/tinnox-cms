// Level 0025: replaces public.publication_asset_guard() so that a web item's fallback image may
// have its publication_asset row. No table or column changes, so there is nothing to plant.
import type { Seeder } from './sql.ts';

export const seeder: Seeder = {
  level: '0025',
  reason:
    'only replaces public.publication_asset_guard(), which judges rows inserted after it; no table, column or row changes',
};

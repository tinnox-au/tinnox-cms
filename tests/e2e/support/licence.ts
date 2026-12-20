// Test-only licence moves for the browser suite (tests/e2e/25-licence-journey.spec.ts).
import { expect } from '@playwright/test';
import pg from 'pg';
import { e2eUrls } from './database.ts';

/**
 * Test only: makes a licence that has started never count (ends_at = starts_at), so that the
 * seeded organisation is back in try-out. The staff tool refuses that: since the licence trials
 * build, only a licence that has not started may be voided (shared decision 2 of the later licence
 * phases, DECIDED by Michael on 2026-12-18; docs/licence-trials-design.md section 3.5), and the
 * seed's licence has started. Michael chose this helper for the journey on 2026-12-20 ("Yes,
 * both"). As the migrator, which owns the table (the runtime role cannot write it), under the
 * organisation's row-level security; built like `expireIn` (support/emergency.ts). It writes no
 * audit row: a test's own move, as RES-03 records for the test helpers.
 */
export async function voidStartedLicence(orgId: string, licenceNumber: string): Promise<void> {
  const client = new pg.Client({ connectionString: e2eUrls().migrator });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const updated = await client.query(
      `UPDATE licence_grant SET ends_at = starts_at
       WHERE org_id = app_org_id() AND licence_number = $1 AND starts_at <= now()
         AND ends_at > starts_at`,
      [licenceNumber],
    );
    expect(updated.rowCount).toBe(1);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
}

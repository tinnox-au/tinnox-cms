// The staff tool, and test-only licence and member moves, for the browser suite
// (tests/e2e/25-licence-journey.spec.ts, tests/e2e/30-licence-hold.spec.ts).
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { devUser } from '../../support/dev-identity.ts';
import { e2eUrls } from './database.ts';
import { asMigrator } from './playback.ts';
import { repoRoot } from './stack.ts';
import { FIRST_ORG_ID } from './web-fixtures.ts';

/**
 * Runs one command of TINNOX's staff tool, as staff do from a controlled host, against the run's
 * own database (as support/web-fixtures.ts runs scripts/org-feature.ts). The licence commands read
 * no identity provider. Returns what it printed; a refusal or a failure throws with its message.
 */
export function staffTool(args: readonly string[]): string {
  try {
    return execFileSync(
      process.execPath,
      ['--import', 'tsx', join(repoRoot, 'scripts', 'provision-member.ts'), ...args],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        // The run's own database, never the development one the root .env names.
        env: { ...process.env, DATABASE_MIGRATOR_URL: e2eUrls().migrator },
      },
    );
  } catch (error) {
    const failed = error as { status?: number | null; stdout?: string; stderr?: string };
    throw new Error(
      `provision-member ${args[0] ?? ''} exited ${String(failed.status)}: ${failed.stderr ?? ''}${failed.stdout ?? ''}`,
      { cause: error },
    );
  }
}

/**
 * Test only: makes a licence that has started never count (ends_at = starts_at), so that the
 * seeded organisation is back in try-out. The staff tool refuses that: since the licence trials
 * build, only a licence that has not started may be voided (shared decision 2 of the later licence
 * phases, DECIDED by Michael on 2026-12-18; docs/licence-trials-design.md section 3.5), and the
 * seed's licence has started. Michael chose this helper for the journey on 2026-12-20 ("Yes,
 * both"). As the migrator, which owns the table (the runtime role cannot write it), under the
 * organisation's row-level security. It writes no audit row: a test's own move, as RES-03 records
 * for the test helpers.
 */
export async function voidStartedLicence(orgId: string, licenceNumber: string): Promise<void> {
  await asMigrator(orgId, async (client) => {
    const updated = await client.query(
      `UPDATE licence_grant SET ends_at = starts_at
       WHERE org_id = app_org_id() AND licence_number = $1 AND starts_at <= now()
         AND ends_at > starts_at`,
      [licenceNumber],
    );
    expect(updated.rowCount).toBe(1);
  });
}

/**
 * Test only: leaves the organisation one licence, from `startsAt` to `endsAt`, both of which may
 * be past: the newest one is moved there and every other one never counts. The staff tool has the
 * real clock and writes no past period, so 30-licence-hold.spec.ts, whose API lives in the past,
 * sets its yearly licence here. As the migrator and with no audit row, as voidStartedLicence.
 */
export async function setOnlyLicence(orgId: string, startsAt: Date, endsAt: Date): Promise<void> {
  await asMigrator(orgId, async (client) => {
    await client.query(
      'UPDATE licence_grant SET ends_at = starts_at WHERE org_id = app_org_id() AND ends_at > starts_at',
    );
    const moved = await client.query(
      `UPDATE licence_grant SET starts_at = $1, ends_at = $2
       WHERE id = (SELECT id FROM licence_grant WHERE org_id = app_org_id()
                   ORDER BY created_at DESC, id LIMIT 1)`,
      [startsAt, endsAt],
    );
    expect(moved.rowCount).toBe(1);
  });
}

/**
 * Test only: makes the first organisation's Editor an Editor of `orgId` until the returned
 * function is called. The seed gives the second organisation an Owner alone, and an identity has
 * one membership (membership.oidc_sub is unique), so its own row lets go of the identity
 * meanwhile. The borrowed row is then removed as a member is, which ends its sessions.
 */
export async function lendEditor(orgId: string): Promise<() => Promise<void>> {
  const { oidcSub } = devUser('editor');
  const aside = `${oidcSub}-lent`;
  const rename = async (org: string, from: string, to: string, removed: boolean): Promise<void> => {
    await asMigrator(org, async (client) => {
      const moved = await client.query(
        `UPDATE membership SET oidc_sub = $2${removed ? ', removed_at = now()' : ''}
         WHERE org_id = app_org_id() AND oidc_sub = $1`,
        [from, to],
      );
      expect(moved.rowCount).toBe(1);
    });
  };
  await rename(FIRST_ORG_ID, oidcSub, aside, false);
  try {
    await asMigrator(orgId, (client) =>
      client.query(
        `INSERT INTO membership (org_id, oidc_sub, role, display_name)
         VALUES (app_org_id(), $1, 'editor', 'ZZ lent Editor')`,
        [oidcSub],
      ),
    );
  } catch (error) {
    await rename(FIRST_ORG_ID, aside, oidcSub, false);
    throw error;
  }
  return async () => {
    await rename(orgId, oidcSub, `${oidcSub}-returned`, true);
    await rename(FIRST_ORG_ID, aside, oidcSub, false);
  };
}

export interface AuditRow {
  readonly id: string;
  readonly actor_id: string | null;
  readonly action: string;
  readonly object_id: string | null;
  readonly result: string;
  readonly detail: Readonly<Record<string, unknown>>;
}

/** The organisation's audit rows after the row `after` ('0' for all), oldest first. */
export function auditRows(orgId: string, after = '0'): Promise<AuditRow[]> {
  return asMigrator(orgId, async (client) => {
    const { rows } = await client.query<AuditRow>(
      `SELECT id, actor_id, action, object_id, result, detail FROM audit_event
       WHERE org_id = app_org_id() AND id > $1::bigint ORDER BY id`,
      [after],
    );
    return rows;
  });
}

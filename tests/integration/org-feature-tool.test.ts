/**
 * scripts/org-feature.ts (CMS-18; docs/portal-v2/stage-c-web-pages.md sections 4.2, 7 and 9.3):
 * TINNOX's staff tool for the per-organisation switch, against the real schema as
 * tinnox_migrator, and the API reading the flag it wrote. That the flag and its audit row commit
 * together or not at all is shown by tests/integration/audit-failure.test.ts; here, that a
 * switch writes exactly its one row in the organisation it names and in no other, that a run
 * which changes nothing writes none, that the tool refuses any login but the migrator's, and
 * that the runtime role cannot write the flag at all.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { SessionResponseSchema } from '@tinnox/contracts';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RefusedError, setFeature, type SetArgs } from '../../scripts/lib/org-feature.ts';
import {
  appClient,
  auditEvents,
  createOrg,
  migratorUrl,
  repoRoot,
  signIn,
  startTestApp,
  webPageBody,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const STAFF = 'sam.staff';

let t: TestApp;
let pool: MigratorPool;

beforeAll(async () => {
  t = await startTestApp({ WEB_PAGES_ENABLED: 'true' });
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-feature' });
});
afterAll(async () => {
  await pool.end();
  await t.close();
});

/** One read as the database administrator, who sees every organisation's rows. */
async function administrator<R extends pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  const url = new URL(migratorUrl());
  url.username = 'postgres';
  url.password = encodeURIComponent(process.env['POSTGRES_SUPERUSER_PASSWORD'] ?? '');
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query<R>(text, [...values])).rows;
  } finally {
    await client.end();
  }
}

const flagOf = async (org: TestOrg): Promise<boolean | undefined> =>
  (
    await administrator<{ web_pages_enabled: boolean }>(
      'SELECT web_pages_enabled FROM organization WHERE id = $1',
      [org.orgId],
    )
  )[0]?.web_pages_enabled;

/** Every org.feature_set row, in whatever organisation, about one organisation. */
const rowsAbout = (org: TestOrg): Promise<Record<string, unknown>[]> =>
  administrator<Record<string, unknown>>(
    `SELECT org_id, actor_type, actor_id, action, object_type, object_id, result, detail
     FROM audit_event WHERE action = 'org.feature_set' AND object_id = $1 ORDER BY id`,
    [org.orgId],
  );

const set = (org: TestOrg, enabled: boolean, requestRef = 'REQ-2041') =>
  setFeature(pool, {
    feature: 'web-pages',
    enabled,
    orgId: org.orgId,
    requestRef,
    executedBy: STAFF,
  } satisfies SetArgs);

const featuresOf = async (operator: Operator): Promise<unknown> => {
  const session = SessionResponseSchema.parse(await (await operator.fetch('/api/session')).json());
  return session.authenticated ? session.features : null;
};

describe('org-feature set web-pages', () => {
  it('switches one organisation on with one audit row, and the API reads it with no restart', async () => {
    const org = await createOrg('Switched on');
    const neighbour = await createOrg('Not switched');
    const owner = await signIn(t, org);
    const other = await signIn(t, neighbour);
    expect(await featuresOf(owner)).toEqual({
      webPages: false,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    const refused = await owner.fetch('/api/web-pages', { method: 'POST', json: webPageBody() });
    expect(refused.status).toBe(409);

    const result = await set(org, true);
    expect(result.lines).toEqual([
      `Web pages switched on for organisation ${org.orgId} ("Switched on").`,
      'The API reads the flag on each request: no release is needed.',
    ]);
    expect(await flagOf(org)).toBe(true);
    expect(await flagOf(neighbour)).toBe(false);
    expect(await rowsAbout(org)).toEqual([
      {
        org_id: org.orgId,
        actor_type: 'system',
        actor_id: null,
        action: 'org.feature_set',
        object_type: 'organization',
        object_id: org.orgId,
        result: 'success',
        detail: {
          feature: 'web_pages',
          enabled: true,
          requestRef: 'REQ-2041',
          executedBy: STAFF,
        },
      },
    ]);

    // The same API process, the next request.
    expect(await featuresOf(owner)).toEqual({
      webPages: true,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    expect(await featuresOf(other)).toEqual({
      webPages: false,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    const created = await owner.fetch('/api/web-pages', { method: 'POST', json: webPageBody() });
    expect(created.status).toBe(201);
    expect(
      (await other.fetch('/api/web-pages', { method: 'POST', json: webPageBody() })).status,
    ).toBe(409);

    // The organisation's Owner reads the row in its audit log; the neighbour's log has none.
    const seen = (await auditEvents(owner, '&category=org')).map((e) => [e.action, e.detail]);
    expect(seen).toEqual([
      [
        'org.feature_set',
        { feature: 'web_pages', enabled: true, requestRef: 'REQ-2041', executedBy: STAFF },
      ],
    ]);
    expect(await auditEvents(other, '&category=org')).toEqual([]);
  });

  it('[B24] writes no row and changes nothing when the flag is already so', async () => {
    const org = await createOrg('Already so');
    expect((await set(org, false)).lines).toEqual([
      `Web pages are already off for organisation ${org.orgId} ("Already so"); nothing changed.`,
    ]);
    expect(await rowsAbout(org)).toEqual([]);

    await set(org, true, 'REQ-1');
    expect((await set(org, true, 'REQ-2')).lines).toEqual([
      `Web pages are already on for organisation ${org.orgId} ("Already so"); nothing changed.`,
    ]);
    expect(await flagOf(org)).toBe(true);
    expect((await rowsAbout(org)).map((row) => row['detail'])).toEqual([
      { feature: 'web_pages', enabled: true, requestRef: 'REQ-1', executedBy: STAFF },
    ]);
  });

  it('switches off again with its own row; stored pages stay listed and can be deleted', async () => {
    const org = await createOrg('Switched off');
    const owner = await signIn(t, org);
    await set(org, true, 'REQ-10');
    const made = await owner.fetch('/api/web-pages', { method: 'POST', json: webPageBody() });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };

    const result = await set(org, false, 'REQ-11');
    expect(result.lines).toEqual([
      `Web pages switched off for organisation ${org.orgId} ("Switched off").`,
      'Stored web pages stay listed and can be deleted. Now push to every screen of this organisation that shows a web page.',
    ]);
    expect(await flagOf(org)).toBe(false);
    expect((await rowsAbout(org)).map((row) => row['detail'])).toEqual([
      { feature: 'web_pages', enabled: true, requestRef: 'REQ-10', executedBy: STAFF },
      { feature: 'web_pages', enabled: false, requestRef: 'REQ-11', executedBy: STAFF },
    ]);

    expect(await featuresOf(owner)).toEqual({
      webPages: false,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    expect(
      (await owner.fetch('/api/web-pages', { method: 'POST', json: webPageBody() })).status,
    ).toBe(409);
    const list = (await (await owner.fetch('/api/web-pages')).json()) as {
      items: { id: string }[];
    };
    expect(list.items.map((item) => item.id)).toEqual([id]);
    expect((await owner.fetch(`/api/web-pages/${id}`, { method: 'DELETE' })).status).toBe(204);
  });

  it('refuses an organisation that does not exist, and writes nothing', async () => {
    const before = await administrator<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit_event WHERE action = 'org.feature_set'",
    );
    const error = await set({ orgId: randomUUID() } as TestOrg, true).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RefusedError);
    expect((error as Error).message).toBe('no organisation has this id');
    expect(
      await administrator<{ n: number }>(
        "SELECT count(*)::int AS n FROM audit_event WHERE action = 'org.feature_set'",
      ),
    ).toEqual(before);
  });
});

describe('org-feature set wayfinding (CMS-116, W16)', () => {
  const wayfindingOf = async (org: TestOrg): Promise<boolean | undefined> =>
    (
      await administrator<{ wayfinding_enabled: boolean }>(
        'SELECT wayfinding_enabled FROM organization WHERE id = $1',
        [org.orgId],
      )
    )[0]?.wayfinding_enabled;
  const setWayfinding = (org: TestOrg, enabled: boolean, requestRef: string) =>
    setFeature(pool, {
      feature: 'wayfinding',
      enabled,
      orgId: org.orgId,
      requestRef,
      executedBy: STAFF,
    } satisfies SetArgs);
  const newMap = (operator: Operator): Promise<Response> =>
    operator.fetch('/api/wayfinding/maps', {
      method: 'POST',
      json: { name: 'Campus', publicTitle: 'Campus', siteId: null },
    });

  it('switches wayfinding on and off for one organisation, each with its audit row, and the API reads it with no restart', async () => {
    const org = await createOrg('Wayfinding switch');
    const other = await createOrg('Wayfinding switch, another');
    const owner = await signIn(t, org);
    const neighbour = await signIn(t, other);
    expect(await wayfindingOf(org)).toBe(false);
    expect(await featuresOf(owner)).toEqual({
      webPages: false,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    expect((await newMap(owner)).status).toBe(409);

    const on = await setWayfinding(org, true, 'REQ-3001');
    expect(on.lines).toEqual([
      `Wayfinding switched on for organisation ${org.orgId} ("Wayfinding switch").`,
      'The API reads the flag on each request: no release is needed. Links published before a switch-off answer again.',
    ]);
    expect(await wayfindingOf(org)).toBe(true);
    expect(await wayfindingOf(other)).toBe(false);
    // The session says so on the next request, for the portal's Apps › Wayfinding (step 2.4).
    expect(await featuresOf(owner)).toEqual({
      webPages: false,
      wayfinding: true,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    expect(await featuresOf(neighbour)).toEqual({
      webPages: false,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    expect((await newMap(owner)).status).toBe(201);

    const again = await setWayfinding(org, true, 'REQ-3002');
    expect(again.lines).toEqual([
      `Wayfinding is already on for organisation ${org.orgId} ("Wayfinding switch"); nothing changed.`,
    ]);
    const off = await setWayfinding(org, false, 'REQ-3003');
    expect(off.lines[0]).toBe(
      `Wayfinding switched off for organisation ${org.orgId} ("Wayfinding switch").`,
    );
    expect((await newMap(owner)).status).toBe(409);
    expect(await featuresOf(owner)).toEqual({
      webPages: false,
      wayfinding: false,
      directory: false,
      manifestV8: false,
      manifestV9: false,
    });
    // Web pages were not touched.
    expect(await flagOf(org)).toBe(false);
    expect((await rowsAbout(org)).map((row) => row['detail'])).toEqual([
      { feature: 'wayfinding', enabled: true, requestRef: 'REQ-3001', executedBy: STAFF },
      { feature: 'wayfinding', enabled: false, requestRef: 'REQ-3003', executedBy: STAFF },
    ]);
    expect(await rowsAbout(other)).toEqual([]);
  });
});

describe('who may write the flag', () => {
  it('[B24] is never the runtime role: tinnox_app is refused the write, in its own organisation or any', async () => {
    const org = await createOrg('Runtime role');
    const client = await appClient(
      'a write of the flag as the runtime role, which must be refused',
    );
    try {
      for (const statement of [
        'UPDATE organization SET web_pages_enabled = true WHERE id = app_org_id()',
        'UPDATE organization SET web_pages_enabled = true',
      ]) {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
        const refused = await client.query(statement).then(
          () => null,
          (caught: unknown) => caught as { code?: string; message?: string },
        );
        await client.query('ROLLBACK');
        // 42501: insufficient_privilege. The role holds no UPDATE on the table.
        expect(refused?.code, statement).toBe('42501');
        expect(refused?.message).toMatch(/permission denied for table organization/);
      }
      // Nor may it become the role that can.
      const become = await client.query('SET ROLE tinnox_migrator').then(
        () => null,
        (caught: unknown) => caught as { code?: string },
      );
      expect(become?.code).toBe('42501');
    } finally {
      await client.end();
    }
    expect(await flagOf(org)).toBe(false);
  });
});

describe('org-feature, the command line', () => {
  const run = (args: readonly string[], env: Record<string, string> = {}) =>
    promisify(execFile)(
      join(repoRoot, 'node_modules', '.bin', 'tsx'),
      ['scripts/org-feature.ts', ...args],
      {
        cwd: repoRoot,
        env: { ...process.env, DATABASE_MIGRATOR_URL: migratorUrl(), ...env },
      },
    ).then(
      ({ stdout }) => ({ code: 0, stdout, stderr: '' }),
      (error: { code?: number; stdout?: string; stderr?: string }) => ({
        code: error.code,
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
      }),
    );

  it('runs the command, refuses a wrong argument before it connects, and refuses a login other than the migrator', async () => {
    const org = await createOrg('Command line');
    const rest = ['--org', org.orgId, '--request-ref', 'REQ-77', '--executed-by', STAFF];

    const on = await run(['set', 'web-pages', 'on', ...rest]);
    expect(on).toMatchObject({
      code: 0,
      stdout: `Web pages switched on for organisation ${org.orgId} ("Command line").\nThe API reads the flag on each request: no release is needed.\n`,
    });
    expect(await flagOf(org)).toBe(true);
    const again = await run(['set', 'web-pages', 'on', ...rest]);
    expect(again).toMatchObject({ code: 0 });
    expect(again.stdout).toMatch(/already on .* nothing changed\.\n$/);
    expect(await rowsAbout(org)).toHaveLength(1);

    const wrong = await run(['set', 'web-pages', 'maybe', ...rest]);
    expect(wrong.code).toBe(2);
    expect(wrong.stderr).toMatch(/the state must be exactly "on" or "off"/);
    const unknown = await run(['set', 'web-pages', 'off', '--org', randomUUID(), ...rest.slice(2)]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toBe('refused: no organisation has this id\n');

    // The runtime role's connection string in the migrator's place: refused before the command.
    const runtime = await run(['set', 'web-pages', 'off', ...rest], {
      DATABASE_MIGRATOR_URL: process.env['TEST_DATABASE_URL'] ?? '',
    });
    expect(runtime.code).toBe(1);
    expect(runtime.stderr).toMatch(/must log in and act as role tinnox_migrator/);
    expect(await flagOf(org)).toBe(true);
    expect(await rowsAbout(org)).toHaveLength(1);
  });
});

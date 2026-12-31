/**
 * An organisation whose deletion has started (docs/customer-deletion-design.md section 3): every
 * staff command refuses it, every job passes over it, and what it once held answers like something
 * that never existed. The tables below have a row for every command: a command without one fails.
 *
 * The first two parts close an organisation that still has everything, which the start never
 * leaves, so that each refusal and each skip is the check's own and not that of a missing row.
 */
import { randomUUID } from 'node:crypto';
import { ROUTES } from '@tinnox/contracts';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IdpDirectory } from '../../scripts/lib/idp.ts';
import {
  ORG_FEATURE_COMMANDS,
  parseInvocation as parseOrgFeature,
  runInvocation as runOrgFeature,
  type OrgFeatureCommand,
} from '../../scripts/lib/org-feature.ts';
import {
  parseInvocation as parsePlayerUpdate,
  PLAYER_UPDATE_COMMANDS,
  runInvocation as runPlayerUpdate,
  type PlayerUpdateCommand,
} from '../../scripts/lib/player-update.ts';
import { parseInvocation, type ProvisionCommand } from '../../scripts/lib/provision-args.ts';
import { PROVISION_COMMANDS, runInvocation } from '../../scripts/lib/provision.ts';
import {
  administrator,
  fullOrg,
  snapshot,
  startNow,
  type FullOrg,
} from './org-delete.test-support.ts';
import {
  checkAlerts,
  checkCopyEpisodes,
  checkLicenceNotices,
  createDisplay,
  createOrg,
  fixtureLicenceNumber,
  migratorUrl,
  pairPlayer,
  publicMapLink,
  publishImages,
  readyImage,
  signedMediaUrl,
  signIn,
  startTestApp,
  switchWayfinding,
  type TestApp,
} from './support.ts';

const CLOSED = 'this organisation is deleted or being deleted';
let t: TestApp;
let pool: MigratorPool;
let admin: pg.Client;

beforeAll(async () => {
  t = await startTestApp();
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
});
afterAll(async () => {
  await admin.end();
  await pool.end();
  await t.close();
});

/** Closes an organisation and leaves everything it has: the state a missing check would act on. */
const close = (org: FullOrg): Promise<unknown> =>
  admin.query(
    `UPDATE organization SET deletion_ref = 'DEL-1', deletion_basis = 'written_request',
       deletion_started_at = now(), web_pages_enabled = false, wayfinding_enabled = false
     WHERE id = $1`,
    [org.orgId],
  );

describe('[B31.5] the staff commands', () => {
  let org: FullOrg;
  let ids: { invite: string; email: string; licence: string };
  const idp: IdpDirectory = {
    findByUsername: (username) =>
      Promise.resolve({
        subject: username === 'owner' ? org.oidcSub : `closed-${randomUUID()}`,
        email: ids.email,
        enabled: true,
      }),
  };

  beforeAll(async () => {
    org = await fullOrg(admin, 'Closed commands');
    const one = async (text: string): Promise<string> =>
      (await admin.query<{ id: string }>(text, [org.orgId])).rows[0]?.id ?? '';
    ids = {
      invite: await one('SELECT id FROM member_invite WHERE org_id = $1'),
      email: await one('SELECT email AS id FROM member_invite WHERE org_id = $1'),
      licence: await one('SELECT licence_number AS id FROM licence_grant WHERE org_id = $1'),
    };
    await close(org);
  });

  const staff = ['--request-ref', 'REQ-1', '--executed-by', 'sam.staff'];
  const named = (): string[] => ['--org', org.orgId, '--org-name', org.name];
  const by = ['--executed-by', 'sam.staff'];

  /** The options of each command for the closed organisation, or why it names none. */
  const provision: Record<ProvisionCommand, (() => string[]) | string> = {
    'org-create': 'makes a new organisation',
    pending: 'lists the open invites, which the start deletes',
    'licence-list': 'reads: its own test below',
    'licence-grant': () => [
      ...named(),
      '--plan',
      'custom',
      '--screens',
      '5',
      '--until',
      '2030-01-01',
      '--reason',
      'staff_exception',
      ...staff,
    ],
    'licence-end': () => [...named(), '--licence', ids.licence, '--now', ...staff],
    'licence-contact': () => [
      ...named(),
      '--set',
      'new.contact@example.test',
      '--confirmed-with',
      'T-1',
      ...staff,
    ],
    'licence-offer': () => [
      ...named(),
      '--plan',
      'custom',
      '--screens',
      '5',
      '--interval',
      'year',
      '--amount',
      '10.00',
      ...staff,
    ],
    'licence-offer-withdraw': () => [...named(), '--offer', org.offerId, ...staff],
    'licence-customer': () => [...named(), '--stripe-customer', 'cus_closed1', ...staff],
    fulfil: () => [ids.invite, '--username', 'someone', '--confirmed-with', 'T-1', ...by],
    'set-name': () => ['--membership', org.membershipId, '--name', 'New Name', ...staff],
    'mfa-reset': () => ['--username', 'owner', ...staff],
    'restore-owner': () => ['--approved-by', 'lee.staff', '--promote', org.membershipId, ...staff],
  };
  const feature: Record<OrgFeatureCommand, () => string[]> = {
    set: () => ['wayfinding', 'on', '--org', org.orgId, ...staff],
  };
  const playerUpdate: Record<PlayerUpdateCommand, (() => string[]) | string> = {
    'release-publish': 'names a product, and no organisation',
    'channel-move': 'names a product, and no organisation',
    'display-assign': () => [
      '--display',
      org.displayId,
      '--product',
      'org-delete-test',
      '--channel',
      'stable',
      ...by,
    ],
    'display-pin': () => ['--display', org.displayId, '--sequence', '1', ...by],
    'display-unpin': () => ['--display', org.displayId, ...by],
  };

  const TOOLS: readonly (readonly [
    string,
    object,
    Record<string, (() => string[]) | string>,
    (argv: string[]) => Promise<unknown>,
  ])[] = [
    [
      'provision',
      PROVISION_COMMANDS,
      provision,
      (argv) => runInvocation(pool, idp, parseInvocation(argv)),
    ],
    ['org-feature', ORG_FEATURE_COMMANDS, feature, (a) => runOrgFeature(pool, parseOrgFeature(a))],
    [
      'player-update',
      PLAYER_UPDATE_COMMANDS,
      playerUpdate,
      (a) => runPlayerUpdate(pool, parsePlayerUpdate(a)),
    ],
  ];

  it.each(TOOLS)('of %s each have a case here', (_tool, commands, cases) => {
    expect(Object.keys(cases).sort()).toEqual(Object.keys(commands).sort());
  });

  it.each(
    TOOLS.flatMap(([tool, , cases, run]) =>
      Object.entries(cases).flatMap(([command, options]) =>
        typeof options === 'string' ? [] : [{ name: `${tool} ${command}`, command, options, run }],
      ),
    ),
  )('$name refuses it and writes nothing', async ({ command, options, run }) => {
    const before = await snapshot(admin, org.orgId);
    await expect(run([command, ...options()])).rejects.toThrow(CLOSED);
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });

  it('licence-list says so first, prints what is kept and writes nothing', async () => {
    const before = await snapshot(admin, org.orgId);
    const { lines } = await runInvocation(
      pool,
      idp,
      parseInvocation(['licence-list', '--org', org.orgId]),
    );
    expect(lines[0]).toBe(`${CLOSED}. What is kept of it:`);
    expect(lines.join('\n')).toContain(ids.licence);
    expect(lines.join('\n')).toContain(org.offerId);
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });
});

describe('the hourly jobs', () => {
  it('[B31.5] act for an open organisation and pass over a closed one that has the same rows', async () => {
    const open = await fullOrg(admin, 'Open jobs', { lockedDays: null });
    const closed = await fullOrg(admin, 'Closed jobs', { lockedDays: null });
    for (const org of [open, closed]) {
      // Something for each job: a screen not seen for a day, a failed update, copies, and a
      // licence that ends in five days.
      const q = (text: string, ...more: unknown[]) => admin.query(text, [org.orgId, ...more]);
      await q('DELETE FROM display_alert WHERE org_id = $1');
      await q('UPDATE display SET alert_offline_minutes = 60 WHERE org_id = $1');
      await q(
        `UPDATE display_delivery SET last_heartbeat_at = now() - interval '1 day', run_returns = 10,
           copies_first_seen_at = now(), copies_last_seen_at = now() WHERE org_id = $1`,
      );
      await q(
        `UPDATE heartbeat_log SET payload = '{"player":{"version":"player-device/1.0 r12 f13"}}'
         WHERE org_id = $1`,
      );
      await q('DELETE FROM licence_notice WHERE org_id = $1');
      await q(
        `INSERT INTO licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
         VALUES ($1, $2, 'custom', 5, now() - interval '100 days', now() + interval '5 days',
                 'staff_exception', $2, 'sam.staff')`,
        fixtureLicenceNumber(),
      );
    }
    await close(closed);

    const before = await snapshot(admin, closed.orgId);
    const audits = async (org: FullOrg): Promise<string[]> =>
      (
        await admin.query<{ action: string }>(
          `SELECT action FROM audit_event WHERE org_id = $1 AND actor_type = 'system' ORDER BY action`,
          [org.orgId],
        )
      ).rows.map((row) => row.action);

    await checkAlerts(t, { playerUpdateAlertEmails: ['staff@example.com'] });
    await checkCopyEpisodes(t, { staffEmails: ['staff@example.com'] });
    await checkLicenceNotices(t, { staffEmails: ['staff@example.com'] });

    // The same rows did make each job act, for the organisation that is open.
    expect(await audits(open)).toEqual(
      expect.arrayContaining([
        'display.offline_alert',
        'org.licence_copies_seen',
        'player_update.alert',
      ]),
    );
    const about = (org: FullOrg) =>
      t.sentMail.filter((m) => `${m.subject} ${m.text}`.includes(org.name));
    expect(about(open).length).toBeGreaterThanOrEqual(4);

    expect(await audits(closed)).toEqual([]);
    expect(about(closed)).toEqual([]);
    expect(await snapshot(admin, closed.orgId)).toEqual(before);
  });
});

describe('what a closed organisation once held', () => {
  it('[B31.5] answers like something that never existed: screens, files, map links and people', async () => {
    const name = `Closed answers ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name);
    const owner = await signIn(t, org);
    const display = await createDisplay(owner, org);
    const image = await readyImage(t, owner);
    const player = await pairPlayer(t, owner, display.id);
    const { publicationId } = await publishImages(owner, display.id, [image.id]);
    await switchWayfinding(org, true);
    const link = await publicMapLink(t, org);

    const media = (): Promise<Response> =>
      fetch(
        signedMediaUrl(t, {
          registrationId: player.registrationId,
          publicationId,
          assetId: image.id,
        }),
      );
    const map = (token: string): Promise<Response> =>
      fetch(`${t.url}${ROUTES.mapOpen}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
    const screen = (): Promise<Response> =>
      fetch(`${t.url}/player/manifest`, { headers: player.headers });
    const answer = async (response: Promise<Response>): Promise<unknown> => {
      const { status, headers, text } = await response.then(async (r) => ({
        status: r.status,
        headers: r.headers,
        text: await r.text(),
      }));
      return [status, text.replaceAll(headers.get('x-request-id') ?? '', '')];
    };
    // Each of them works while the organisation is open.
    expect((await media()).status).toBe(200);
    expect((await map(link.token)).status).toBe(200);
    expect((await screen()).status).toBe(200);
    expect((await owner.fetch(`/api/displays/${display.id}`)).status).toBe(200);

    await admin.query('UPDATE licence_grant SET ends_at = clock_timestamp() WHERE org_id = $1', [
      org.orgId,
    ]);
    await startNow(pool, { orgId: org.orgId, name });

    const neverIssued = signedMediaUrl(t, {
      registrationId: randomUUID(),
      publicationId: randomUUID(),
      assetId: randomUUID(),
    });
    expect(await answer(media())).toEqual(await answer(fetch(neverIssued)));
    expect(await answer(map(link.token))).toEqual(await answer(map('A'.repeat(43))));
    expect(await answer(screen())).toEqual(
      await answer(
        fetch(`${t.url}/player/manifest`, {
          headers: { authorization: `Bearer ${'A'.repeat(43)}` },
        }),
      ),
    );
    expect((await owner.fetch(`/api/displays/${display.id}`)).status).toBe(401);
    await expect(signIn(t, org)).rejects.toThrow('could not sign in');

    // Another customer's member asks for its old ids.
    const other = await signIn(t, await createOrg('Closed answers: another'));
    for (const path of [`/api/displays/`, `/api/media/`]) {
      const old = path.includes('media') ? image.id : display.id;
      const got = await other.fetch(`${path}${old}`);
      expect(got.status).toBe(404);
      const unknown = await other.fetch(`${path}${randomUUID()}`);
      const code = async (r: Response) => ((await r.json()) as { error: { code: string } }).error;
      expect((await code(got)).code).toBe((await code(unknown)).code);
    }
  });
});

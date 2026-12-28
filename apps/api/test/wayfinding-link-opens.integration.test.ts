import {
  PLAYBACK_CSV_CONTENT_TYPE,
  WAYFINDING_LINK_OPENS_MAX_ROWS,
  WayfindingLinkDtoSchema,
  WayfindingLinkOpensResponseSchema,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  asMigratorIn,
  auditEvents,
  createOrg,
  createWayfindingLink,
  createWayfindingMap,
  expectError,
  signIn,
  startTestApp,
  switchWayfinding,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

let t: TestApp;
let org: TestOrg;
let owner: Operator;
let viewer: Operator;
let mapId: string;

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN: 'https://map.tinnox.example' }, 1);
  org = await createOrg('Link opens');
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
  viewer = await signIn(t, await addMember(org, 'viewer'));
  mapId = await createWayfindingMap(owner);
});
afterAll(async () => {
  await t.close();
});

const report = (id: string) => `/api/wayfinding/maps/${id}/link-opens`;

describe('daily opens of a map’s links', () => {
  it('gives a Viewer both endpoints, including a revoked link, only this map and no secrets or audit', async () => {
    const active = await createWayfindingLink(owner, mapId);
    const made = await owner.fetch(`/api/wayfinding/maps/${mapId}/links`, {
      method: 'POST',
      json: { label: '=West, "Gate"', startRef: null },
    });
    expect(made.status).toBe(201);
    const old = WayfindingLinkDtoSchema.parse(await made.json());
    const other = await createWayfindingLink(
      owner,
      await createWayfindingMap(owner, { name: 'Other' }),
    );
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `INSERT INTO wayfinding_link_day (org_id, link_id, day, opens) VALUES
           ($1, $2, '2026-09-30', 100), ($1, $2, '2026-10-01', 2),
           ($1, $2, '2026-12-31', 7), ($1, $2, '2027-01-01', 200),
           ($1, $3, '2026-12-31', 5), ($1, $4, '2026-10-01', 300)`,
        [org.orgId, active.id, old.id, other.id],
      ),
    );
    expect(
      (await owner.fetch(`/api/wayfinding/links/${old.id}/revoke`, { method: 'POST', json: {} }))
        .status,
    ).toBe(200);
    const before = await auditEvents(owner);
    const range = '?from=2026-10-01&to=2026-12-31'; // 92 days inclusive.
    const response = await viewer.fetch(report(mapId) + range);
    expect(response.status).toBe(200);
    const text = await response.text();
    const csv = await viewer.fetch(report(mapId) + '/export' + range);
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toBe(PLAYBACK_CSV_CONTENT_TYPE);
    expect(csv.headers.get('content-disposition')).toBe(
      'attachment; filename="link-opens-2026-10-01-to-2026-12-31.csv"',
    );
    expect(csv.headers.get('cache-control')).toBe('no-store');
    const bytes = Buffer.from(await csv.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = bytes.toString('utf8', 3);
    for (const body of [text, lines]) {
      expect(body).not.toContain(active.token);
      expect(body).not.toContain(old.token);
      expect(body).not.toContain('https://map.tinnox.example');
    }
    expect(WayfindingLinkOpensResponseSchema.parse(JSON.parse(text)).rows).toEqual([
      { day: '2026-12-31', linkId: old.id, label: old.label, opens: 5 },
      { day: '2026-12-31', linkId: active.id, label: 'Lobby screen', opens: 7 },
      { day: '2026-10-01', linkId: active.id, label: 'Lobby screen', opens: 2 },
    ]);
    expect(lines).toBe(
      '"Date","Link","Opens"\r\n' +
        `"2026-12-31","'=West, ""Gate""",5\r\n` +
        '"2026-12-31","Lobby screen",7\r\n' +
        '"2026-10-01","Lobby screen",2\r\n',
    );
    expect(await auditEvents(owner)).toEqual(before);
  });

  it('returns no rows and a header-only file for a day without opens', async () => {
    const range = '?from=2026-11-01&to=2026-11-01';
    expect(await (await viewer.fetch(report(mapId) + range)).json()).toEqual({ rows: [] });
    expect(await (await viewer.fetch(report(mapId) + '/export' + range)).text()).toBe(
      '"Date","Link","Opens"\r\n',
    );
  });

  it.each(['', '/export'])(
    'refuses invalid, extra, missing, reversed and 93-day queries on link-opens%s',
    async (suffix) => {
      for (const query of [
        'from=2026-02-29&to=2026-03-01',
        'from=2026-12-01&to=2026-12-1',
        'from=2026-12-01&to=2026-12-31&extra=1',
        'from=2026-12-01&from=2026-12-02&to=2026-12-31',
        'from=2026-12-01',
        'to=2026-12-31',
        'from=2026-12-02&to=2026-12-01',
        'from=2026-09-30&to=2026-12-31',
      ]) {
        await expectError(
          await viewer.fetch(`${report(mapId)}${suffix}?${query}`),
          'validation_failed',
        );
      }
    },
  );

  it('limits each member to 30 requests a minute per format, as for playback', async () => {
    const member = await signIn(t, await addMember(org, 'viewer'));
    for (const suffix of ['', '/export']) {
      const path = `${report(mapId)}${suffix}?from=2026-11-01&to=2026-11-01`;
      for (let i = 0; i < 30; i += 1) {
        const response = await member.fetch(path);
        expect(response.status).toBe(200);
        await response.body?.cancel();
      }
      await expectError(await member.fetch(path), 'rate_limited');
      expect((await viewer.fetch(path)).status).toBe(200);
    }
  });

  it('allows exactly the cap and refuses both formats before sending any partial report', async () => {
    const full = await createWayfindingMap(owner, { name: 'Busy' });
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `WITH links AS (
           INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by)
           SELECT $1, $2::uuid, 'Door', translate(encode(sha256(($2::text || n)::bytea), 'base64'), '+/=', '-_'), $3
           FROM generate_series(1, 100) n RETURNING id)
         INSERT INTO wayfinding_link_day (org_id, link_id, day, opens)
         SELECT $1, id, date '2026-01-01' + d, 1 FROM links CROSS JOIN generate_series(0, 49) d`,
        [org.orgId, full, org.membershipId],
      ),
    );
    const range = '?from=2026-01-01&to=2026-02-20';
    const atLimit = await viewer.fetch(report(full) + range);
    expect(WayfindingLinkOpensResponseSchema.parse(await atLimit.json()).rows).toHaveLength(
      WAYFINDING_LINK_OPENS_MAX_ROWS,
    );
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `INSERT INTO wayfinding_link_day (org_id, link_id, day, opens)
         SELECT org_id, id, '2026-02-20', 1 FROM wayfinding_link
         WHERE org_id = app_org_id() AND map_id = $1 LIMIT 1`,
        [full],
      ),
    );
    for (const suffix of ['', '/export']) {
      const response = await viewer.fetch(report(full) + suffix + range);
      expect(response.headers.has('content-disposition')).toBe(false);
      expect((await expectError(response, 'report_too_large')).message).toMatch(
        /shorter date range/,
      );
    }
  });
});

/**
 * The public map route, `POST /map/v1/open` (docs/wayfinding-plan.md sections 6.3 and 7.3; step
 * 2.3 of its section 9), against the real application and database.
 *
 * No route writes maps, versions or links until step 2.2 merges, so each test arranges them
 * itself, as the runtime role would write them (`publicMapLink` of the API's test support, as
 * packages/db/test/sec.integration.test.ts does). TINNOX staff switch wayfinding on, and
 * closures have no writer before phase 5: both are arranged as the migrator.
 *
 * Every map here is INVENTED. No real map may enter the repository.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { ROUTES } from '@tinnox/contracts';
import { sha256 } from '@tinnox/db';
import { withOrg, type Pool } from '@tinnox/db/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  capturedLogs,
  createOrg,
  migratorUrl,
  PLAYER_ORIGIN,
  PORTAL_ORIGIN,
  publicMapLink,
  startTestApp,
  statementHolds,
  switchWayfinding,
  testPublicMapDocument,
  writeMapCounts,
  type LoggedLine,
  type TestApp,
  type TestAppOptions,
  type TestOrg,
} from './support.ts';

const MAP_ORIGIN = 'http://localhost:5175';

const publicDocument = testPublicMapDocument;

const newToken = (): string => randomBytes(32).toString('base64url');

/** Every token a test sent, answered or not: none may be in a log line or an audit row. */
const sentTokens = new Set<string>();

function open(
  app: TestApp,
  token: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  if (typeof token === 'string' && token.length >= 20) sentTokens.add(token);
  return fetch(`${app.url}${ROUTES.mapOpen}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ token }),
  });
}

/** One read as the database administrator, who also sees the audit rows with no organisation. */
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

const address = publicMapLink;

/** One statement as the runtime role inside the organisation: what an operator route will do. */
const inOrg = (t: TestApp, org: TestOrg, text: string, values: unknown[]): Promise<unknown> =>
  withOrg(
    t.testSql('changes a map or a link as the operator routes of wayfinding step 2.2 will'),
    org.orgId,
    (tx) => tx.query(text, values),
  );

/** The rows of wayfinding_link_day of an organisation, as the runtime role reads them. */
async function countsOf(
  t: TestApp,
  org: TestOrg,
): Promise<{ link_id: string; day: string; opens: number }[]> {
  const { rows } = await withOrg(t.testSql('reads the counts of map link opens'), org.orgId, (tx) =>
    tx.query<{ link_id: string; day: string; opens: number }>(
      'SELECT link_id, day::text AS day, opens FROM wayfinding_link_day ORDER BY link_id, day',
    ),
  );
  return rows;
}

/** The calendar day in `timeZone` now: the test's own reading of the calendar. */
const dayIn = (timeZone: string, at: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);

/**
 * Headers that differ from one request to the next and say nothing about the token: the date,
 * the request id, and the global limiter's count for the client address.
 */
const PER_REQUEST = new Set(['date', 'x-request-id', 'x-ratelimit-remaining', 'x-ratelimit-reset']);

/**
 * An answer as the client gets it, whole: the status, every other header, and the body's text
 * with the request id (which the error envelope repeats) replaced.
 */
async function wholeAnswer(response: Response): Promise<{
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly text: string;
}> {
  const requestId = response.headers.get('x-request-id') ?? '';
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  const headers = [...response.headers.entries()]
    .filter(([name]) => !PER_REQUEST.has(name))
    .sort(([a], [b]) => a.localeCompare(b));
  return {
    status: response.status,
    headers,
    text: (await response.text()).replaceAll(requestId, '<request id>'),
  };
}

const NOT_ANSWERING = {
  error: { code: 'not_found', message: 'This link does not open a map.' },
};

/** What every application of this file logged, for the last test: each has the production logger. */
const logged: LoggedLine[][] = [];

/** An application whose log lines are kept, with the production logger and its redaction. */
function startLogged(
  env: Record<string, string> = {},
  rateLimitScale = 1000,
  options: TestAppOptions = {},
): Promise<TestApp> {
  const logs = capturedLogs();
  logged.push(logs.lines);
  return startTestApp(env, rateLimitScale, { ...options, logger: logs.logger });
}

let t: TestApp;

beforeAll(async () => {
  t = await startLogged({ MAP_ORIGIN });
});
afterAll(async () => {
  await t.close();
});

describe('POST /map/v1/open: a link that answers', () => {
  it('sends the closures of the link’s own map, never those of another map of the organisation', async () => {
    const org = await createOrg('Map open: two maps');
    await switchWayfinding(org, true);
    const north = await address(t, org, { marker: 'North campus' });
    const south = await address(t, org, { marker: 'South campus' });
    await asMigratorIn(org.orgId, async (client) => {
      for (const [mapId, path] of [
        [north.mapId, 'north-path'],
        [south.mapId, 'south-path'],
      ]) {
        await client.query(
          `INSERT INTO wayfinding_closure
             (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
           VALUES ($1, $2, $3, '{}', 'works', now() - interval '1 hour', now() + interval '1 hour', $4)`,
          [org.orgId, mapId, [path], org.membershipId],
        );
      }
    });
    for (const [link, path] of [
      [north, 'north-path'],
      [south, 'south-path'],
    ] as const) {
      const response = await open(t, link.token);
      expect(response.status).toBe(200);
      const { closures } = (await response.json()) as { closures: { pathRefs: string[] }[] };
      expect(closures.map((closure) => closure.pathRefs)).toEqual([[path]]);
    }
  });

  it('answers with the public title, the starting place, the closures in force and the public document, and nothing else', async () => {
    const org = await createOrg('Map open: answers');
    await switchWayfinding(org, true);
    const link = await address(t, org, { marker: 'Answering campus', startRef: 'gate-3' });
    // Four closures, of which one is in force now: the others are cleared, not yet started and
    // already ended.
    await asMigratorIn(org.orgId, async (client) => {
      const closure = (
        paths: string[],
        connectors: string[],
        reason: string,
        from: string,
        to: string,
        cleared: boolean,
      ) =>
        client.query(
          `INSERT INTO wayfinding_closure
             (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by,
              cleared_at, cleared_by)
           VALUES ($1, $2, $3, $4, $5, now() + $6::interval, now() + $7::interval, $8,
                   CASE WHEN $9 THEN now() END, CASE WHEN $9 THEN $8::uuid END)`,
          [org.orgId, link.mapId, paths, connectors, reason, from, to, org.membershipId, cleared],
        );
      await closure(['path-in-force'], ['lift-a'], 'works', '-1 hour', '1 hour', false);
      await closure(['path-cleared'], [], 'cleaning', '-1 hour', '1 hour', true);
      await closure(['path-later'], [], 'event', '1 hour', '2 hours', false);
      await closure(['path-ended'], [], 'hazard', '-2 hours', '-1 hour', false);
    });

    const response = await open(t, link.token, { origin: MAP_ORIGIN });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    // No cookie, and nothing that would let another origin read the answer.
    expect(response.headers.get('set-cookie')).toBeNull();
    for (const [name] of response.headers.entries()) {
      expect(name.startsWith('access-control-'), name).toBe(false);
    }

    const text = await response.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['closures', 'map', 'publicTitle', 'startRef']);
    expect(body['publicTitle']).toBe('Invented Campus');
    expect(body['startRef']).toBe('gate-3');
    expect(body['map']).toEqual(JSON.parse(publicDocument('Answering campus')));
    // The public document goes out as the bytes that were published.
    expect(text.endsWith(`,"map":${publicDocument('Answering campus')}}`)).toBe(true);
    const closures = body['closures'] as Record<string, unknown>[];
    expect(closures).toHaveLength(1);
    expect(Object.keys(closures[0] ?? {}).sort()).toEqual([
      'connectorRefs',
      'endsAt',
      'pathRefs',
      'reason',
    ]);
    expect(closures[0]).toMatchObject({
      pathRefs: ['path-in-force'],
      connectorRefs: ['lift-a'],
      reason: 'works',
    });
    expect(Date.parse(String(closures[0]?.['endsAt']))).toBeGreaterThan(Date.now());

    // Nothing of the organisation but its public map: no id, no member, no label, no name for
    // members, nothing of the whole document, and not the token.
    for (const secret of [
      link.linkId,
      link.mapId,
      link.versionId,
      org.orgId,
      org.membershipId,
      org.siteId,
      'Gate 3 screen label',
      'Internal name of the map',
      'plant-room',
      link.token,
      'path-cleared',
      'path-later',
      'path-ended',
    ]) {
      expect(text.includes(secret), secret).toBe(false);
    }
  });

  it('answers a request with no Origin header (not a browser), and a link with no starting place', async () => {
    const org = await createOrg('Map open: no origin');
    await switchWayfinding(org, true);
    const link = await address(t, org);
    const response = await open(t, link.token);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ startRef: null, closures: [] });
  });

  it('reads no cookie and sets none: a session cookie changes nothing', async () => {
    const org = await createOrg('Map open: cookie');
    await switchWayfinding(org, true);
    const link = await address(t, org);
    const response = await open(t, link.token, {
      origin: MAP_ORIGIN,
      cookie: '__Host-tinnox_session=not-a-session; other=1',
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});

describe('POST /map/v1/open: one answer for every address that does not answer (T25)', () => {
  it('[B27.2] answers unknown, malformed, revoked, deleted, withdrawn, never published and switched-off alike, byte for byte', async () => {
    const reference = await wholeAnswer(await open(t, newToken()));
    expect(reference.status).toBe(404);
    expect(JSON.parse(reference.text)).toMatchObject(NOT_ANSWERING);
    expect(reference.headers).toContainEqual(['cache-control', 'no-store']);
    expect(reference.headers).toContainEqual(['x-content-type-options', 'nosniff']);
    expect(reference.headers.find(([name]) => name === 'content-security-policy')?.[1]).toContain(
      "default-src 'none'",
    );
    expect(reference.headers.some(([name]) => name.startsWith('access-control-'))).toBe(false);
    expect(reference.headers.some(([name]) => name === 'set-cookie')).toBe(false);

    const cases: [string, string][] = [];
    cases.push(['another token never issued', newToken()]);
    // Malformed: the wrong length, the wrong alphabet, empty, long, and not ASCII.
    cases.push(['a token one character short', newToken().slice(1)]);
    cases.push(['a token one character long', `${newToken()}A`]);
    cases.push(['a token with a character outside base64url', `${newToken().slice(1)}!`]);
    cases.push(['an empty token', '']);
    cases.push(['a long token', 'x'.repeat(900)]);
    cases.push(['a token that is not ASCII', `${newToken().slice(2)}é`]);
    cases.push(['a token with a NUL', `${newToken().slice(1)}\u0000`]);

    const org = await createOrg('Map open: not answering');
    await switchWayfinding(org, true);

    const revoked = await address(t, org);
    expect((await open(t, revoked.token)).status).toBe(200);
    await inOrg(
      t,
      org,
      'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1',
      [revoked.linkId, org.membershipId],
    );
    cases.push(['a revoked link', revoked.token]);

    const deleted = await address(t, org);
    expect((await open(t, deleted.token)).status).toBe(200);
    await inOrg(t, org, 'UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [
      deleted.mapId,
    ]);
    cases.push(['a link of a deleted map', deleted.token]);

    const withdrawn = await address(t, org);
    expect((await open(t, withdrawn.token)).status).toBe(200);
    await inOrg(t, org, 'UPDATE wayfinding_map SET published_version_id = NULL WHERE id = $1', [
      withdrawn.mapId,
    ]);
    cases.push(['a link of a map whose version was withdrawn', withdrawn.token]);

    const unpublished = await address(t, org, { publish: false });
    cases.push(['a link of a map that was never published', unpublished.token]);

    const off = await createOrg('Map open: switched off');
    const never = await address(t, off);
    cases.push(['a link of an organisation never switched on', never.token]);

    const other = await createOrg('Map open: switched off again');
    await switchWayfinding(other, true);
    const stopped = await address(t, other);
    expect((await open(t, stopped.token)).status).toBe(200);
    await switchWayfinding(other, false);
    cases.push(['a link of an organisation switched off', stopped.token]);

    for (const [what, token] of cases) {
      const answer = await wholeAnswer(await open(t, token, { origin: MAP_ORIGIN }));
      expect(answer, what).toEqual(reference);
    }
    // And switching on again brings the link back (W16).
    await switchWayfinding(other, true);
    expect((await open(t, stopped.token)).status).toBe(200);
  });
});

describe('POST /map/v1/open: the Origin refusal', () => {
  it('refuses any other origin before the body is read, the same for a link that answers and a token never issued', async () => {
    const org = await createOrg('Map open: origin');
    await switchWayfinding(org, true);
    const link = await address(t, org);

    const answers = [];
    for (const origin of ['https://attacker.example', PORTAL_ORIGIN, PLAYER_ORIGIN, 'null']) {
      for (const token of [link.token, newToken()]) {
        const answer = await wholeAnswer(await open(t, token, { origin }));
        expect(answer.status, origin).toBe(403);
        expect(JSON.parse(answer.text), origin).toMatchObject({
          error: { code: 'origin_not_allowed' },
        });
        expect(answer.headers.some(([name]) => name.startsWith('access-control-'))).toBe(false);
        answers.push(answer);
      }
    }
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    // Refused before the body is read: a body that would be a 400 is the same 403.
    const malformed = await fetch(`${t.url}${ROUTES.mapOpen}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
      body: '{"not":"the body"',
    });
    expect(malformed.status).toBe(403);

    // Nothing was counted: the link that answers has no open to its name. That nothing was
    // looked up either is the next block's, which counts the lookups.
    await writeMapCounts(t);
    expect(await countsOf(t, org)).toEqual([]);
    // The map page's own origin opens it.
    expect((await open(t, link.token, { origin: MAP_ORIGIN })).status).toBe(200);
  });

  it('grants no preflight: a cross-origin page cannot send the JSON request at all', async () => {
    const preflight = await fetch(`${t.url}${ROUTES.mapOpen}`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://attacker.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(preflight.status).toBe(404);
    for (const [name] of preflight.headers.entries()) {
      expect(name.startsWith('access-control-'), name).toBe(false);
    }
    // Nor to the map origin itself: the page is on the same origin as the route.
    const own = await fetch(`${t.url}${ROUTES.mapOpen}`, {
      method: 'OPTIONS',
      headers: { origin: MAP_ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(own.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('accepts no Origin at all when MAP_ORIGIN is not set', async () => {
    const unset = await startLogged();
    try {
      expect(unset.config.mapOrigin).toBeNull();
      const org = await createOrg('Map open: no map origin');
      await switchWayfinding(org, true);
      const link = await address(unset, org);
      for (const origin of [MAP_ORIGIN, PORTAL_ORIGIN, 'https://attacker.example']) {
        expect((await open(unset, link.token, { origin })).status, origin).toBe(403);
      }
      expect((await open(unset, link.token)).status).toBe(200);
    } finally {
      await unset.close();
    }
  });
});

describe('POST /map/v1/open: the lookup, the read and the kept document', () => {
  // The lookup runs on the pool itself, outside any transaction; the reads run in one.
  const LOOKUP = 'sec.wayfinding_link_by_token_hash';
  let lookups = 0;
  const countingLookups = (pool: Pool): Pool =>
    new Proxy(pool, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        const method = value as (...args: unknown[]) => unknown;
        return (...args: unknown[]): unknown => {
          if (key === 'query' && typeof args[0] === 'string' && args[0].includes(LOOKUP)) {
            lookups += 1;
          }
          return method.apply(target, args);
        };
      },
    });
  const holds = statementHolds();
  let watched: TestApp;
  let org: TestOrg;

  beforeAll(async () => {
    watched = await startLogged({ MAP_ORIGIN }, 1000, {
      wrapPool: (pool) => countingLookups(holds.wrapPool(pool)),
    });
    org = await createOrg('Map open: watched');
    await switchWayfinding(org, true);
  });
  afterAll(async () => {
    holds.disarmAll();
    await watched.close();
  });

  it('looks nothing up for a request it refuses by its Origin, and looks every other token up once', async () => {
    const link = await address(watched, org);
    lookups = 0;
    for (const origin of ['https://attacker.example', PORTAL_ORIGIN, 'null']) {
      for (const token of [link.token, newToken(), 'short']) {
        expect((await open(watched, token, { origin })).status, origin).toBe(403);
      }
    }
    expect(lookups).toBe(0);
    // The counter does see a lookup: every token that is judged is looked up, whatever its shape.
    expect((await open(watched, link.token, { origin: MAP_ORIGIN })).status).toBe(200);
    expect(lookups).toBe(1);
    expect((await open(watched, newToken())).status).toBe(404);
    expect((await open(watched, 'short')).status).toBe(404);
    expect((await open(watched, '')).status).toBe(404);
    expect(lookups).toBe(4);
  });

  // The map host's edge forwards every path under /map/v1/ as written, odd ones included
  // (docs/wayfinding-plan.md section 14.11): the API must answer each as any unknown address,
  // reaching neither the open nor anything under /api or /player. Sent as raw bytes, since
  // fetch would resolve the dots and the doubled slashes before they left.
  it('answers the odd paths the edge forwards as written like any unknown address, and reaches nothing through them', async () => {
    const link = await address(watched, org);
    const { port } = new URL(watched.url);
    const raw = (path: string): Promise<Response> =>
      new Promise((resolve, reject) => {
        const body = JSON.stringify({ token: link.token });
        const sent = httpRequest(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path,
            headers: {
              'content-type': 'application/json',
              'content-length': String(Buffer.byteLength(body)),
              origin: MAP_ORIGIN,
            },
          },
          (answer) => {
            const chunks: Buffer[] = [];
            answer.on('data', (chunk: Buffer) => chunks.push(chunk));
            answer.on('end', () => {
              const headers = new Headers();
              for (const [name, value] of Object.entries(answer.headers)) {
                if (typeof value === 'string') headers.set(name, value);
              }
              resolve(
                new Response(Buffer.concat(chunks), { status: answer.statusCode ?? 0, headers }),
              );
            });
          },
        );
        sent.on('error', reject);
        sent.end(body);
      });
    const unknown = await wholeAnswer(await raw('/there-is-nothing-here'));
    expect(unknown.status).toBe(404);
    expect(JSON.parse(unknown.text)).toMatchObject({
      error: { code: 'not_found', message: 'There is nothing at this address.' },
    });
    // The four the plan names, and the same tricks aimed at routes that would answer
    // otherwise: the open itself, the session (401 without a cookie), the start of pairing.
    const odd = [
      '//map/v1/open',
      '/map//v1/open',
      '/map/v1/..%5c..%5capi/x',
      '/map/v1/open/..;/../../api/x',
      '/map/v1/..%5c..%5capi/session',
      '/map/v1/..%2f..%2fapi/session',
      '/map/v1/open/..;/../../player/pairing',
      '/map/v1/open;/',
      '/map/v1/./open',
    ];
    lookups = 0;
    for (const path of odd) {
      expect(await wholeAnswer(await raw(path)), path).toEqual(unknown);
    }
    expect(lookups).toBe(0);
    // The same client still opens the link at its own address: nothing above was throttled.
    expect((await raw(ROUTES.mapOpen)).status).toBe(200);
    expect(lookups).toBe(1);
  });

  it('[B27.2] answers a link revoked between the lookup and the read exactly like a token never issued', async () => {
    const reference = await wholeAnswer(await open(watched, newToken()));
    expect(reference.status).toBe(404);
    const cases: [string, (link: Awaited<ReturnType<typeof address>>) => Promise<unknown>][] = [
      [
        'revoked',
        (link) =>
          inOrg(
            watched,
            org,
            'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1',
            [link.linkId, org.membershipId],
          ),
      ],
      [
        'withdrawn',
        (link) =>
          inOrg(
            watched,
            org,
            'UPDATE wayfinding_map SET published_version_id = NULL WHERE id = $1',
            [link.mapId],
          ),
      ],
      [
        'deleted',
        (link) =>
          inOrg(watched, org, 'UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [
            link.mapId,
          ]),
      ],
      // Last: the links made before it would stop answering too.
      ['switched off', () => switchWayfinding(org, false)],
    ];
    const refused: string[] = [];
    for (const [what, change] of cases) {
      const link = await address(watched, org);
      refused.push(link.linkId);
      // The lookup has named the link; the route's first read under row-level security is held
      // until the link has stopped answering.
      const before = lookups;
      const hold = holds.hold((text) => /FROM wayfinding_link l\b/.test(text));
      const pending = open(watched, link.token);
      await hold.reached;
      expect(lookups, what).toBe(before + 1);
      await change(link);
      hold.release();
      expect(await wholeAnswer(await pending), what).toEqual(reference);
    }
    await switchWayfinding(org, true);
    // Not counted, either: the opens were not answered.
    await writeMapCounts(watched);
    const counted = (await countsOf(watched, org)).map((row) => row.link_id);
    for (const linkId of refused) expect(counted).not.toContain(linkId);
  });

  it('reads a published document from the database once, and still asks at every open which version is shown', async () => {
    let documentReads = 0;
    holds.hold((text) => {
      if (/SELECT public_document\s+FROM wayfinding_map_version/.test(text)) documentReads += 1;
      return false;
    });
    const link = await address(watched, org, { marker: 'First version' });
    const bodyOf = async (): Promise<{ status: number; text: string }> => {
      const response = await open(watched, link.token);
      return { status: response.status, text: await response.text() };
    };
    for (let i = 0; i < 3; i += 1) {
      const answer = await bodyOf();
      expect(answer.status).toBe(200);
      expect(answer.text.endsWith(`,"map":${publicDocument('First version')}}`)).toBe(true);
    }
    expect(documentReads).toBe(1);

    // A second link of the same map is served from the same kept document.
    const second = await withOrg(
      watched.testSql('makes a second link of a map, as the operator routes of step 2.2 will'),
      org.orgId,
      async (tx) => {
        const token = newToken();
        await tx.query(
          `INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by)
           VALUES (app_org_id(), $1, 'Second label', $2, $3)`,
          [link.mapId, token, org.membershipId],
        );
        return token;
      },
    );
    expect((await open(watched, second)).status).toBe(200);
    expect(documentReads).toBe(1);

    // A new publish acts at the next open: the kept document is never what decides.
    const newer = await withOrg(
      watched.testSql('imports and publishes a second version, as the operator routes will'),
      org.orgId,
      async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO wayfinding_map_version
             (org_id, map_id, document, checker_version, warning_codes, imported_by)
           VALUES (app_org_id(), $1, $2, 1, '{}', $3) RETURNING id`,
          [link.mapId, Buffer.from('{"format":2,"name":"whole"}'), org.membershipId],
        );
        const id = rows[0]?.id ?? '';
        await tx.query(
          `UPDATE wayfinding_map_version
           SET public_document = $2, published_by = $3, published_at = now(),
               publish_confirmation = 'public_and_safe_1'
           WHERE id = $1 AND published_at IS NULL`,
          [id, Buffer.from(publicDocument('Second version')), org.membershipId],
        );
        await tx.query('UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
          link.mapId,
          id,
        ]);
        return id;
      },
    );
    const afterPublish = await bodyOf();
    expect(afterPublish.text.endsWith(`,"map":${publicDocument('Second version')}}`)).toBe(true);
    expect(afterPublish.text.includes('First version')).toBe(false);
    expect(documentReads).toBe(2);

    // A withdrawal stops the link at once, kept document or not; showing the first version
    // again serves it, from memory.
    await inOrg(
      watched,
      org,
      'UPDATE wayfinding_map SET published_version_id = NULL WHERE id = $1',
      [link.mapId],
    );
    expect((await bodyOf()).status).toBe(404);
    await inOrg(watched, org, 'UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
      link.mapId,
      link.versionId,
    ]);
    const shownAgain = await bodyOf();
    expect(shownAgain.text.endsWith(`,"map":${publicDocument('First version')}}`)).toBe(true);
    expect(documentReads).toBe(2);
    expect(newer).not.toBe(link.versionId);

    // And the switch stops it at once too.
    await switchWayfinding(org, false);
    expect((await bodyOf()).status).toBe(404);
    await switchWayfinding(org, true);
    expect((await bodyOf()).status).toBe(200);
    expect(documentReads).toBe(2);
  });

  it('[B27.4] never serves one organisation a document kept for another', async () => {
    const other = await createOrg('Map open: watched, another organisation');
    await switchWayfinding(other, true);
    const mine = await address(watched, org, { marker: 'Kept for the first' });
    const theirs = await address(watched, other, { marker: 'Kept for the other' });
    // Both documents are in memory after the first round; the second round is served from it.
    for (let round = 0; round < 2; round += 1) {
      const fromMine = await (await open(watched, mine.token)).text();
      const fromTheirs = await (await open(watched, theirs.token)).text();
      expect(fromMine).toContain('Kept for the first');
      expect(fromMine.includes('Kept for the other')).toBe(false);
      expect(fromTheirs).toContain('Kept for the other');
      expect(fromTheirs.includes('Kept for the first')).toBe(false);
    }
    // The other organisation switched off: its kept document answers nobody.
    await switchWayfinding(other, false);
    expect((await open(watched, theirs.token)).status).toBe(404);
    expect((await open(watched, mine.token)).status).toBe(200);
  });
});

describe('POST /map/v1/open: the body', () => {
  const post = (body: string, contentType = 'application/json'): Promise<Response> =>
    fetch(`${t.url}${ROUTES.mapOpen}`, {
      method: 'POST',
      headers: { 'content-type': contentType, origin: MAP_ORIGIN },
      body,
    });
  const codeOf = async (response: Response): Promise<unknown> =>
    ((await response.json()) as { error?: { code?: unknown } }).error?.code;

  it('refuses a body over 1 KiB before it is parsed', async () => {
    const token = newToken();
    sentTokens.add(token);
    // 1024 bytes are read; one more is refused.
    const fits = JSON.stringify({ token });
    const padded = (bytes: number): string => `${fits}${' '.repeat(bytes - fits.length)}`;
    expect((await post(padded(1024))).status).toBe(404);
    const large = await post(padded(1025));
    expect(large.status).toBe(413);
    expect(await codeOf(large)).toBe('payload_too_large');
    const huge = await post(JSON.stringify({ token: 'x'.repeat(100_000) }));
    expect(huge.status).toBe(413);
  });

  it('takes exactly { token: string }: any other shape is a 400 that does not repeat the token', async () => {
    const token = newToken();
    sentTokens.add(token);
    const shapes = [
      JSON.stringify({ token, extra: true }),
      JSON.stringify({ token, linkId: randomUUID() }),
      JSON.stringify({}),
      JSON.stringify({ token: 42 }),
      JSON.stringify({ token: null }),
      JSON.stringify({ token: [token] }),
      JSON.stringify({ token: { value: token } }),
      JSON.stringify([token]),
      JSON.stringify(token),
      'null',
    ];
    for (const shape of shapes) {
      const response = await post(shape);
      expect(response.status, shape).toBe(400);
      const text = await response.text();
      expect(JSON.parse(text), shape).toMatchObject({ error: { code: 'validation_failed' } });
      expect(text.includes(token), shape).toBe(false);
    }
    const notJson = await post(`{"token":"${token}"`);
    expect(notJson.status).toBe(400);
    expect((await notJson.text()).includes(token)).toBe(false);
    // Only JSON is read.
    expect((await post(`token=${token}`, 'application/x-www-form-urlencoded')).status).toBe(415);
    expect((await post(JSON.stringify({ token }), 'text/plain')).status).toBe(415);
  });

  it('answers only POST', async () => {
    const response = await fetch(`${t.url}${ROUTES.mapOpen}`);
    expect(response.status).toBe(404);
  });
});

describe('POST /map/v1/open: the limits (real rate limits)', () => {
  it('[B27.3] throttles failed lookups per client address, lets a recently verified link through, and audits per address, not per token', async () => {
    const real = await startLogged({ MAP_ORIGIN }, 1);
    try {
      const org = await createOrg('Map open: failure guard');
      await switchWayfinding(org, true);
      const verified = await address(real, org);
      const unseen = await address(real, org);
      // A visitor opened this link before the probing starts.
      expect((await open(real, verified.token)).status).toBe(200);

      const before = await administrator<{ id: string }>(
        "SELECT id::text AS id FROM audit_event WHERE action = 'wayfinding.link_rejected'",
      );
      const statuses: Record<number, number> = {};
      for (let i = 0; i < 45; i += 1) {
        const response = await open(real, newToken());
        statuses[response.status] = (statuses[response.status] ?? 0) + 1;
        if (response.status === 429) {
          expect(await response.json()).toMatchObject({ error: { code: 'rate_limited' } });
          expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
          expect(Number(response.headers.get('retry-after'))).toBeLessThanOrEqual(600);
        } else {
          expect(await response.json()).toMatchObject(NOT_ANSWERING);
        }
      }
      // Thirty failures are answered, then the address is refused with no lookup.
      expect(statuses).toEqual({ 404: 30, 429: 15 });

      // The link verified a short time before still opens from the throttled address; one that
      // was never opened does not, though it would answer: it is not looked up.
      expect((await open(real, verified.token)).status).toBe(200);
      expect((await open(real, unseen.token)).status).toBe(429);
      // A malformed token and a wrong shape get no further either way than their own answer.
      expect((await open(real, 'short')).status).toBe(429);

      // Two rows for the address: the first failure of the window, and the one that used up
      // the budget. Unscoped, anonymous, and with nothing of any token.
      const rows = await administrator<{
        id: string;
        org_id: string | null;
        actor_type: string;
        actor_id: string | null;
        object_type: string | null;
        object_id: string | null;
        result: string;
        detail: Record<string, unknown>;
      }>(
        `SELECT id::text AS id, org_id, actor_type, actor_id, object_type, object_id, result, detail
         FROM audit_event WHERE action = 'wayfinding.link_rejected' ORDER BY id`,
      );
      const written = rows.filter((row) => !before.some((old) => old.id === row.id));
      expect(written).toHaveLength(2);
      for (const row of written) {
        expect(row).toMatchObject({
          org_id: null,
          actor_type: 'anonymous',
          actor_id: null,
          object_type: null,
          object_id: null,
          result: 'denied',
        });
        expect(Object.keys(row.detail).sort()).toEqual(['client', 'failuresInWindow', 'throttled']);
        expect(row.detail['client']).toMatch(/^[A-Za-z0-9_-]{16}$/);
      }
      expect(
        written.map((row) => [row.detail['failuresInWindow'], row.detail['throttled']]),
      ).toEqual([
        [1, false],
        [30, true],
      ]);
      expect(written[0]?.detail['client']).toBe(written[1]?.detail['client']);

      // The window ends: the address is judged afresh.
      real.advanceClock(10 * 60 * 1000 + 1);
      expect((await open(real, unseen.token)).status).toBe(200);
      expect((await open(real, newToken())).status).toBe(404);
    } finally {
      await real.close();
    }
  });

  it('a link that fails after it was verified loses the exception', async () => {
    const real = await startLogged({ MAP_ORIGIN }, 1);
    try {
      const org = await createOrg('Map open: verified then revoked');
      await switchWayfinding(org, true);
      const link = await address(real, org);
      expect((await open(real, link.token)).status).toBe(200);
      await inOrg(
        real,
        org,
        'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1',
        [link.linkId, org.membershipId],
      );
      // Its own failure is one of the thirty, and forgets it.
      expect((await open(real, link.token)).status).toBe(404);
      for (let i = 0; i < 29; i += 1) expect((await open(real, newToken())).status).toBe(404);
      expect((await open(real, link.token)).status).toBe(429);
    } finally {
      await real.close();
    }
  });

  it('[B27.3] holds one link to its ceiling of opens a minute, and counts only the opens it answered', async () => {
    const capped = await startLogged({ MAP_ORIGIN, LIMIT_WAYFINDING_LINK_OPENS_PER_MINUTE: '3' });
    try {
      const org = await createOrg('Map open: ceiling');
      await switchWayfinding(org, true);
      const busy = await address(capped, org);
      const quiet = await address(capped, org);
      for (let i = 0; i < 3; i += 1) expect((await open(capped, busy.token)).status).toBe(200);
      for (let i = 0; i < 2; i += 1) {
        const over = await open(capped, busy.token);
        expect(over.status).toBe(429);
        expect(await over.json()).toMatchObject({ error: { code: 'rate_limited' } });
        const retry = Number(over.headers.get('retry-after'));
        expect(retry).toBeGreaterThan(0);
        expect(retry).toBeLessThanOrEqual(60);
      }
      // The ceiling is the link's own: another link of the same map owner still opens.
      expect((await open(capped, quiet.token)).status).toBe(200);
      // The minute ends.
      capped.advanceClock(60 * 1000);
      expect((await open(capped, busy.token)).status).toBe(200);

      await writeMapCounts(capped);
      const counts = await countsOf(capped, org);
      expect(counts.map((row) => [row.link_id, row.opens]).sort()).toEqual(
        [
          [busy.linkId, 4],
          [quiet.linkId, 1],
        ].sort(),
      );
    } finally {
      await capped.close();
    }
  });
});

describe('POST /map/v1/open: tenant isolation (T26)', () => {
  it('[B27.4] an open in one organisation only ever returns that organisation’s public document', async () => {
    const a = await createOrg('Map open: organisation A');
    const b = await createOrg('Map open: organisation B');
    await switchWayfinding(a, true);
    await switchWayfinding(b, true);
    const ofA = await address(t, a, { marker: 'Document of A', publicTitle: 'Campus A' });
    const ofB = await address(t, b, { marker: 'Document of B', publicTitle: 'Campus B' });

    const fromA = await (await open(t, ofA.token)).text();
    const fromB = await (await open(t, ofB.token)).text();
    expect(fromA).toContain('Document of A');
    expect(fromA).toContain('Campus A');
    expect(fromB).toContain('Document of B');
    for (const ofOther of ['Document of B', 'Campus B', b.orgId, ofB.mapId, ofB.linkId]) {
      expect(fromA.includes(ofOther), ofOther).toBe(false);
    }
    for (const ofOther of ['Document of A', 'Campus A', a.orgId, ofA.mapId, ofA.linkId]) {
      expect(fromB.includes(ofOther), ofOther).toBe(false);
    }

    // The same statements the route runs, inside A, asked for B's link and map: row-level
    // security shows A nothing of B, whatever ids the lookup were to name.
    const crossed = await withOrg(
      t.testSql('runs the open’s read in one organisation with another organisation’s ids'),
      a.orgId,
      (tx) =>
        tx.query(
          `SELECT v.public_document
           FROM wayfinding_link l
           JOIN wayfinding_map m ON m.id = l.map_id AND m.org_id = l.org_id
           JOIN wayfinding_map_version v ON v.id = m.published_version_id AND v.org_id = m.org_id
           WHERE l.id = $1 AND l.map_id = $2`,
          [ofB.linkId, ofB.mapId],
        ),
    );
    expect(crossed.rowCount).toBe(0);

    // One organisation switched off stops its own links and no one else's.
    await switchWayfinding(b, false);
    expect((await open(t, ofB.token)).status).toBe(404);
    expect((await open(t, ofA.token)).status).toBe(200);

    // The counts land in the organisation of the link, and nowhere else.
    await writeMapCounts(t);
    expect((await countsOf(t, a)).map((row) => row.link_id)).toEqual([ofA.linkId]);
    expect((await countsOf(t, b)).map((row) => row.link_id)).toEqual([ofB.linkId]);
  });
});

describe('the count of map link opens (W8, b)', () => {
  it('adds the opens of a link to its row of the day, and a later run to the same row', async () => {
    const org = await createOrg('Map counts: two opens');
    await switchWayfinding(org, true);
    const link = await address(t, org);
    const other = await address(t, org);
    await writeMapCounts(t); // what earlier tests counted
    const auditRowsOfOrg = async (): Promise<number | undefined> =>
      (
        await administrator<{ n: number }>(
          'SELECT count(*)::int AS n FROM audit_event WHERE org_id = $1',
          [org.orgId],
        )
      )[0]?.n;
    const auditedBefore = await auditRowsOfOrg();
    // No site: the UTC day (read before and after, for a run that crosses midnight).
    const before = new Date().toISOString().slice(0, 10);

    expect((await open(t, link.token)).status).toBe(200);
    expect((await open(t, link.token, { origin: MAP_ORIGIN })).status).toBe(200);
    expect((await open(t, other.token)).status).toBe(200);
    // Nothing is written by the route itself.
    expect(await countsOf(t, org)).toEqual([]);

    const first = await writeMapCounts(t);
    expect(first).toEqual({ organisations: 1, linkDays: 2, opens: 3, failed: 0, lost: 0 });
    const opensOf = async (): Promise<Record<string, number>> => {
      const rows = await countsOf(t, org);
      for (const row of rows) {
        expect([before, new Date().toISOString().slice(0, 10)]).toContain(row.day);
      }
      return Object.fromEntries(rows.map((row) => [row.link_id, row.opens]));
    };
    expect(await opensOf()).toEqual({ [link.linkId]: 2, [other.linkId]: 1 });

    // A run with nothing counted writes nothing; a later open is added to the day's row.
    expect(await writeMapCounts(t)).toMatchObject({ organisations: 0, opens: 0 });
    expect((await open(t, link.token)).status).toBe(200);
    await writeMapCounts(t);
    const rows = await countsOf(t, org);
    if (rows.length === 2) {
      expect(await opensOf()).toEqual({ [link.linkId]: 3, [other.linkId]: 1 });
    } else {
      // The run crossed midnight: the third open has the new day's row.
      expect(rows.map((row) => row.opens).sort()).toEqual([1, 1, 2]);
    }

    // A count is a number: no audit row of the organisation says a link was opened.
    expect(await auditRowsOfOrg()).toBe(auditedBefore);
  });

  it('counts for the day at the map’s site, which is not always the UTC day', async () => {
    const org = await createOrg('Map counts: site day');
    await switchWayfinding(org, true);
    await writeMapCounts(t);
    // At every moment the date on Kiritimati (UTC+14) or in Pago Pago (UTC-11) is not UTC's.
    const now = new Date();
    const utcDay = now.toISOString().slice(0, 10);
    const zone =
      dayIn('Pacific/Kiritimati', now) !== utcDay ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
    await asMigratorIn(org.orgId, (client) =>
      client.query('UPDATE site SET timezone = $2 WHERE id = $1', [org.siteId, zone]),
    );
    const atSite = await address(t, org, { siteId: org.siteId });
    const noSite = await address(t, org);
    expect((await open(t, atSite.token)).status).toBe(200);
    expect((await open(t, noSite.token)).status).toBe(200);
    const after = new Date();
    await writeMapCounts(t);

    const counts = await countsOf(t, org);
    const dayOf = (linkId: string): string | undefined =>
      counts.find((row) => row.link_id === linkId)?.day;
    expect([dayIn(zone, now), dayIn(zone, after)]).toContain(dayOf(atSite.linkId));
    expect([utcDay, after.toISOString().slice(0, 10)]).toContain(dayOf(noSite.linkId));
    if (dayIn(zone, now) === dayIn(zone, after) && utcDay === after.toISOString().slice(0, 10)) {
      expect(dayOf(atSite.linkId)).not.toBe(dayOf(noSite.linkId));
    }

    // A site whose time zone the runtime does not know counts in UTC, and still answers.
    await asMigratorIn(org.orgId, (client) =>
      client.query('UPDATE site SET timezone = $2 WHERE id = $1', [org.siteId, 'Not/A_Zone']),
    );
    const odd = await address(t, org, { siteId: org.siteId });
    expect((await open(t, odd.token)).status).toBe(200);
    await writeMapCounts(t);
    expect(
      [utcDay, new Date().toISOString().slice(0, 10)].includes(
        (await countsOf(t, org)).find((row) => row.link_id === odd.linkId)?.day ?? '',
      ),
    ).toBe(true);
  });

  it('still writes an answered open when the organisation is switched off, or the link revoked, before the write', async () => {
    const org = await createOrg('Map counts: switched off before the write');
    await switchWayfinding(org, true);
    await writeMapCounts(t);
    const link = await address(t, org);
    const revoked = await address(t, org);
    expect((await open(t, link.token)).status).toBe(200);
    expect((await open(t, revoked.token)).status).toBe(200);

    await switchWayfinding(org, false);
    await inOrg(
      t,
      org,
      'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1',
      [revoked.linkId, org.membershipId],
    );
    // Refused from now on, and a refused open is not counted.
    expect((await open(t, link.token)).status).toBe(404);
    expect((await open(t, revoked.token)).status).toBe(404);

    expect(await writeMapCounts(t)).toEqual({
      organisations: 1,
      linkDays: 2,
      opens: 2,
      failed: 0,
      lost: 0,
    });
    expect((await countsOf(t, org)).map((row) => [row.link_id, row.opens]).sort()).toEqual(
      [
        [link.linkId, 1],
        [revoked.linkId, 1],
      ].sort(),
    );
  });

  it('keeps the counts of a write that failed for the next runs, then gives them up, and still writes the other organisations', async () => {
    const good = await createOrg('Map counts: written');
    const bad = await createOrg('Map counts: failing');
    await switchWayfinding(good, true);
    await writeMapCounts(t);
    const link = await address(t, good);
    expect((await open(t, link.token)).status).toBe(200);
    // A count for a link that does not exist: the foreign key refuses the organisation's write.
    // No open can make one (the lookup names only links that exist, and none is ever deleted).
    const today = new Date().toISOString().slice(0, 10);
    t.ctx.mapOpens.record({ orgId: bad.orgId, linkId: randomUUID(), day: today });

    const errors: unknown[] = [];
    const first = await writeMapCounts(t, (error) => errors.push(error));
    expect(first).toEqual({ organisations: 1, linkDays: 1, opens: 1, failed: 1, lost: 0 });
    expect(errors).toHaveLength(1);
    expect((await countsOf(t, good)).map((row) => row.opens)).toEqual([1]);
    expect(t.ctx.mapOpens.size).toBe(1);

    expect(await writeMapCounts(t)).toMatchObject({ organisations: 0, failed: 1, lost: 0 });
    // The third failure gives the count up: nothing is left in memory.
    expect(await writeMapCounts(t)).toMatchObject({ organisations: 0, failed: 1, lost: 1 });
    expect(t.ctx.mapOpens.size).toBe(0);
    expect(await writeMapCounts(t)).toEqual({
      organisations: 0,
      linkDays: 0,
      opens: 0,
      failed: 0,
      lost: 0,
    });
    expect(await countsOf(t, bad)).toEqual([]);
  });
});

// Last in the file: it reads what every test above logged and audited. It is for a run of the
// whole file: run alone it has too few applications and requests to read, and says so by
// failing on their numbers.
describe('the token of a map link stays out of the logs and the audit trail', () => {
  it('no log line and no audit row holds a token, whole, in part or as its hash', async () => {
    // One more of each kind, sent last.
    const org = await createOrg('Map open: logs');
    await switchWayfinding(org, true);
    const link = await address(t, org);
    expect((await open(t, link.token, { origin: MAP_ORIGIN })).status).toBe(200);
    expect((await open(t, newToken(), { origin: MAP_ORIGIN })).status).toBe(404);
    expect((await open(t, link.token, { origin: 'https://attacker.example' })).status).toBe(403);
    await writeMapCounts(t);

    expect(sentTokens.size).toBeGreaterThan(20);
    // The requests were logged: the lines are there to be read.
    // Every application of this file: the shared one, the ones with real limits (the guard's
    // and the ceiling's 429s, the audit rows) and the watched one.
    expect(logged.length).toBeGreaterThanOrEqual(6);
    const lines = logged.flat();
    const opens = lines.filter(
      (line) => (line['req'] as { path?: string } | undefined)?.path === ROUTES.mapOpen,
    );
    expect(opens.length).toBeGreaterThan(150);
    for (const line of opens) {
      // The request line holds the id, the method and the path, and nothing of the body.
      expect(Object.keys(line['req'] as object).sort()).toEqual(['id', 'method', 'path']);
    }

    const forms = (token: string): string[] => [
      token,
      token.slice(0, 16),
      token.slice(-16),
      sha256(token).toString('hex'),
      sha256(token).toString('base64url'),
      sha256(token).toString('base64'),
    ];
    const logText = lines.map((line) => JSON.stringify(line)).join('\n');
    const auditText = (
      await administrator<{ row: string }>('SELECT to_jsonb(a)::text AS row FROM audit_event a')
    )
      .map((row) => row.row)
      .join('\n');
    expect(auditText).toContain('wayfinding.link_rejected');
    for (const token of sentTokens) {
      for (const form of forms(token)) {
        expect(logText.includes(form), 'a token in a log line').toBe(false);
        expect(auditText.includes(form), 'a token in an audit row').toBe(false);
      }
    }
  });
});

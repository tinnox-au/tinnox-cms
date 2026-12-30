/**
 * The statements players send all day are prepared (packages/db/src/prepared.ts), so PostgreSQL
 * plans each once for a connection. After a few runs it may keep one plan for every value and
 * every organisation, so what is held here is that such a plan reads by an index and never by
 * organisation alone, finds a publication by its id, and still filters by the organisation of
 * the transaction, whichever organisation it was made for. The routes a screen uses only to
 * fetch the files of a new publication are not prepared.
 */
import { randomUUID } from 'node:crypto';
import { ROUTES } from '@tinnox/contracts';
import { withOrg, type Pool } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  asMigratorIn,
  assignPlaylist,
  createDisplay,
  createOrg,
  createPlaylist,
  createWayfindingApp,
  desiredPublicationId,
  imageItem,
  pairPlayer,
  publishedWayfindingMap,
  push,
  readyImage,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingClosureBody,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** What run() of packages/db/src/tx.ts sends around every transaction: nothing to plan. */
const AROUND = ['BEGIN', 'BEGIN READ ONLY', "SELECT set_config('app.org_id', $1, true)", 'COMMIT'];

/** The tables read whole for one organisation, which holds only a few rows of each. */
const FEW_PER_ORGANISATION = ['licence_grant', 'licence_notice', 'emergency_message'];
const BY_ORG = /org_id = /;
/** By a value of the statement or a column of the row it joins, so never by organisation alone. */
const BY_ROW = /\$\d|= \w+\.\w+/;
/** By its own id: a display's publications are never deleted, so a read by display grows for ever. */
const BY_ID = /\(id = /;
/** Tables read only so. The organisation's own row has the organisation for its id. */
const ONLY_BY_ID = ['publication', 'organization'];

interface PlanNode {
  readonly 'Node Type': string;
  readonly 'Relation Name'?: string;
  readonly 'Index Name'?: string;
  readonly 'Index Cond'?: string;
  readonly Plans?: readonly PlanNode[];
}
/** Every node with the table it reads: a bitmap index scan names its index only. */
function nodesOf(node: PlanNode, table?: string): (PlanNode & { readonly on?: string })[] {
  const on =
    node['Relation Name'] ??
    (node['Node Type'] === 'Bitmap Index Scan' ? table : undefined) ??
    node['Index Name'];
  const below = (node.Plans ?? []).flatMap((child) => nodesOf(child, on));
  return [on === undefined ? node : { ...node, on }, ...below];
}

describe('the statements of a player', () => {
  /** What the application sent without a name since it was last emptied. */
  const unnamed: string[] = [];
  let t: TestApp;
  let org: TestOrg;
  /** Sends one of each request a screen repeats: heartbeat, one that is ignored, manifest, closures, plays. */
  let round: () => Promise<void>;

  beforeAll(async () => {
    t = await startTestApp({}, 1000, {
      wrapPool: (pool: Pool) => {
        pool.on('connect', (client) => {
          const query = client.query.bind(client) as (...sent: unknown[]) => unknown;
          client.query = ((...sent: unknown[]) => {
            if (typeof sent[0] === 'string') unnamed.push(sent[0]);
            return query(...sent);
          }) as typeof client.query;
        });
        return pool;
      },
    });
    org = await createOrg('Prepared statements');
    const operator = await signIn(t, org);
    const image = await readyImage(t, operator);
    const display = await createDisplay(operator, org);
    const player = await pairPlayer(t, operator, display.id);
    await switchWayfinding(org, true);
    const map = await publishedWayfindingMap(operator);
    const app = await createWayfindingApp(operator, map, { linkId: null });
    const playlistId = await createPlaylist(operator, 'An image and a map', [
      imageItem(image.id),
      appItem(app.id),
    ]);
    await assignPlaylist(operator, display.id, playlistId);
    expect((await push(operator, [display.id])).status).toBe(200);
    const publicationId = await desiredPublicationId(operator, display.id);
    const closed = await operator.fetch(ROUTES.wayfindingMapClosures(map.mapId), {
      method: 'POST',
      json: wayfindingClosureBody(map.versionId),
    });
    expect(closed.status).toBe(201);
    let seq = 0;
    const send = async (status: number, path: string, json?: unknown): Promise<void> => {
      const response = await fetch(`${t.url}${path}`, {
        method: json === undefined ? 'GET' : 'POST',
        headers: { ...player.headers, 'content-type': 'application/json' },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
      expect(response.status, `${path}: ${await response.text()}`).toBe(status);
    };
    round = async () => {
      seq += 1;
      const now = new Date().toISOString();
      await send(200, ROUTES.playerHeartbeat, {
        schemaVersion: 2,
        seq,
        sentAt: now,
        displayId: display.id,
        downloadedPublicationId: publicationId,
        activePublicationId: publicationId,
        activeItemIndex: 0,
        playerState: 'playing',
        staging: null,
        errors: [],
        player: { version: 'test', storagePersisted: null, online: true },
        emergency: null,
      });
      // The same seq again is ignored, as every report of a copied player can be all day.
      await send(200, ROUTES.playerHeartbeat, {
        schemaVersion: 3,
        seq,
        sentAt: now,
        displayId: display.id,
        downloadedPublicationId: publicationId,
        activePublicationId: publicationId,
        activeItemIndex: 0,
        playerState: 'playing',
        staging: null,
        errors: [],
        player: { version: 'test', storagePersisted: null, online: true },
        emergency: null,
        run: randomUUID(),
      });
      // Version 4 also reads the screen's sound.
      seq += 1;
      await send(200, ROUTES.playerHeartbeat, {
        schemaVersion: 4,
        seq,
        sentAt: now,
        displayId: display.id,
        downloadedPublicationId: publicationId,
        activePublicationId: publicationId,
        activeItemIndex: 0,
        playerState: 'playing',
        staging: null,
        errors: [],
        player: { version: 'test', storagePersisted: null, online: true },
        emergency: null,
        run: randomUUID(),
        sound: 'muted',
      });
      await send(200, ROUTES.playerManifest);
      await send(200, ROUTES.playerClosures);
      await send(200, ROUTES.playerPlays, {
        schemaVersion: 1,
        batchId: randomUUID(),
        sentAt: now,
        lost: 0,
        records: [
          {
            publicationId,
            itemIndex: 0,
            zone: 0,
            endedAt: new Date(Date.now() - 20_000).toISOString(),
            durationMs: 5000,
            plays: 1,
            end: 'completed',
            obscured: 'none',
            clock: 'server',
          },
        ],
      });
    };
  });
  afterAll(async () => {
    await t.close();
  });

  it('are all prepared, but for what opens and ends a transaction', async () => {
    unnamed.length = 0;
    await round();
    expect(unnamed.filter((text) => !AROUND.includes(text))).toEqual([]);
  });

  it('find their rows by index and filter by organisation in the plan kept for every value', async () => {
    // One screen published to 200 times among 1000 published to once: the statistics then promise
    // one row for a display, and a plan that goes by the display reads all 200.
    await asMigratorIn(org.orgId, async (db) => {
      await db.query(
        `WITH other AS (
           INSERT INTO display (org_id, site_id, name, canvas_width, canvas_height)
           SELECT app_org_id(), $1, 'Published once ' || g, 640, 360 FROM generate_series(1, 1000) g
           RETURNING id
         ), p AS (
           SELECT * FROM publication WHERE org_id = app_org_id()
         ), n AS (
           SELECT gen_random_uuid() AS id, other.id AS display_id FROM other
           UNION ALL
           SELECT gen_random_uuid(), p.display_id FROM p, generate_series(1, 200)
         )
         INSERT INTO publication
           (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
         SELECT n.id, p.org_id, n.display_id, p.playlist_id,
                p.manifest || jsonb_build_object('publicationId', n.id, 'displayId', n.display_id),
                n.id::text, p.created_by
         FROM n, p`,
        [org.siteId],
      );
      // A closure that ended is kept, so a read of all an organisation's closures grows for ever.
      await db.query(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         SELECT org_id, map_id, path_refs, connector_refs, reason, now() - interval '2 hours',
                now() - interval '1 hour', created_by
         FROM wayfinding_closure, generate_series(1, 1000) WHERE org_id = app_org_id()`,
      );
      await db.query(
        `ANALYZE public.display, public.publication, public.licence_grant,
                 public.wayfinding_map, public.wayfinding_map_version, public.wayfinding_closure`,
      );
    });
    await round();
    const client = await t.pool.connect();
    try {
      const { rows: kept } = await client.query<{ name: string; text: string; values: number }>(
        `SELECT name, statement AS text, cardinality(parameter_types) AS values
         FROM pg_prepared_statements WHERE NOT from_sql ORDER BY prepare_time`,
      );
      // The requests above run one after another, so they share the pool's one connection.
      expect(kept.length).toBeGreaterThanOrEqual(15);
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
      await client.query("SET LOCAL plan_cache_mode = 'force_generic_plan'");
      // The tables of a test are small enough to read whole: this asks whether an index can serve.
      await client.query('SET LOCAL enable_seqscan = off');
      // A plan kept by the rounds above was made without the setting: each is planned again.
      await client.query('DISCARD PLANS');
      for (const { name, text, values } of kept) {
        const none = Array.from({ length: values }, () => 'NULL').join(', ');
        const { rows } = await client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
          `EXPLAIN (FORMAT JSON) EXECUTE ${name}${none === '' ? '' : `(${none})`}`,
        );
        const plan = rows[0]?.['QUERY PLAN'][0].Plan;
        if (plan === undefined) throw new Error('EXPLAIN returned no plan');
        for (const { on, ...node } of nodesOf(plan)) {
          if (on === undefined || node['Node Type'] === 'ModifyTable') continue;
          const read = `${node['Node Type']} on ${on} in ${text}`;
          if (node['Node Type'] !== 'Bitmap Index Scan') {
            expect(JSON.stringify(node), read).toContain('app.org_id');
          }
          // The condition of a bitmap scan is on the index scan below it.
          if (node['Node Type'] !== 'Bitmap Heap Scan') {
            const few = FEW_PER_ORGANISATION.includes(on);
            const by = ONLY_BY_ID.includes(on) ? BY_ID : few ? BY_ORG : BY_ROW;
            expect(node['Index Cond'] ?? 'no index condition', read).toMatch(by);
          }
        }
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('store the runs of two organisations’ copied players each in its own row, from one kept plan', async () => {
    const screens = await Promise.all(
      ['Prepared runs A', 'Prepared runs B'].map(async (name) => {
        const own = await createOrg(name);
        const operator = await signIn(t, own);
        const { id } = await createDisplay(operator, own);
        const player = await pairPlayer(t, operator, id);
        return { own, operator, id, player, runs: [randomUUID(), randomUUID()] as const };
      }),
    );
    type Screen = (typeof screens)[number];
    const beat = async (s: Screen, seq: number, run: string): Promise<unknown> => {
      const response = await fetch(`${t.url}${ROUTES.playerHeartbeat}`, {
        method: 'POST',
        headers: { ...s.player.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          schemaVersion: 3,
          seq,
          sentAt: new Date().toISOString(),
          displayId: s.id,
          downloadedPublicationId: null,
          activePublicationId: null,
          activeItemIndex: null,
          playerState: 'idle',
          staging: null,
          errors: [],
          player: { version: 'test', storagePersisted: null, online: true },
          emergency: null,
          run,
        }),
      });
      expect(response.status).toBe(200);
      return ((await response.json()) as { accepted: unknown }).accepted;
    };
    const stored = (s: Screen) =>
      withOrg(t.testSql('reads what the heartbeats stored'), s.own.orgId, async (tx) => {
        const { rows } = await tx.query<Record<string, unknown>>(
          `SELECT last_seq, recent_runs, cardinality(recent_runs_at) AS times, run_returns,
                  copies_first_seen_at IS NOT NULL AS copies,
                  copies_recorded_for IS NOT NULL AS recorded
           FROM display_delivery WHERE display_id = $1`,
          [s.id],
        );
        return rows[0];
      });
    // Every connection so far is closed: pairing in parallel opened more, and the test above left
    // plans on one. Every request below then shares one new connection, whose plans start at none.
    const used = await Promise.all(
      Array.from({ length: t.pool.totalCount }, () => t.pool.connect()),
    );
    for (const old of used) old.release(true);
    const client = await t.pool.connect();
    await client.query("SET plan_cache_mode = 'force_generic_plan'");
    client.release();

    // In turn by organisation, and one of each screen's two copies is ignored every time.
    for (let i = 0; i < 6; i += 1) {
      for (const s of screens) expect(await beat(s, 1000 + i, s.runs[0])).toBe(true);
      for (const s of screens) expect(await beat(s, 1 + i, s.runs[1])).toBe(false);
    }
    const seen = { last_seq: '1005', times: 2, run_returns: 10, copies: true };
    for (const s of screens) {
      expect(await stored(s)).toEqual({
        ...seen,
        recent_runs: [s.runs[1], s.runs[0]],
        recorded: false,
      });
      await asMigratorIn(s.own.orgId, (db) =>
        db.query(
          'UPDATE display_delivery SET copies_recorded_for = copies_first_seen_at WHERE display_id = $1',
          [s.id],
        ),
      );
    }

    // The CASE parameters: a new pairing clears the mark of its own screen and of no other.
    const [again, kept] = screens;
    if (again === undefined || kept === undefined) throw new Error('two screens are needed');
    const player = await pairPlayer(t, again.operator, again.id);
    const run = randomUUID();
    expect(await beat({ ...again, player }, 1, run)).toBe(true);
    expect(await beat(kept, 1006, kept.runs[0])).toBe(true);
    expect(await stored(again)).toEqual({
      last_seq: '1',
      recent_runs: [run],
      times: 1,
      run_returns: 0,
      copies: false,
      recorded: false,
    });
    expect(await stored(kept)).toEqual({
      ...seen,
      last_seq: '1006',
      run_returns: 11,
      recent_runs: [kept.runs[0], kept.runs[1]],
      recorded: true,
    });

    // All of it on one connection, from plans made for no values: 14 accepted, 12 ignored.
    const { rows } = await t.pool.query<{ generic: number }>(
      `SELECT generic_plans::int AS generic FROM pg_prepared_statements
       WHERE statement ~ '^UPDATE display_delivery\\s+SET (reporting_registration_id|recent_runs)'
       ORDER BY generic_plans DESC`,
    );
    expect(rows).toEqual([{ generic: 14 }, { generic: 12 }]);
  });
});

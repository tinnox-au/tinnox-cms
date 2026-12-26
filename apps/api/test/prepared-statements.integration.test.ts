/**
 * The statements players send all day are prepared (packages/db/src/prepared.ts), so PostgreSQL
 * plans each once for a connection. After a few runs it may keep one plan for every value and
 * every organisation, so what is held here is that such a plan reads by an index, by a condition
 * that names a row and not a whole history, and still filters by the organisation of the
 * transaction, whichever organisation it was made for.
 */
import { randomUUID } from 'node:crypto';
import { ROUTES } from '@tinnox/contracts';
import type { Pool } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  createDisplay,
  createOrg,
  pairPlayer,
  publishImages,
  readyImage,
  signedMediaUrl,
  signIn,
  startTestApp,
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
  /** Sends one of each request a screen repeats: heartbeat, manifest, media URLs, media, plays. */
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
    const { publicationId } = await publishImages(operator, display.id, [image.id]);
    let seq = 0;
    const send = async (status: number, path: string, json?: unknown): Promise<void> => {
      const response = await fetch(path.startsWith('http') ? path : `${t.url}${path}`, {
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
      await send(200, ROUTES.playerManifest);
      await send(200, ROUTES.playerMediaUrls, { publicationId, assetIds: [image.id] });
      const claims = { registrationId: player.registrationId, publicationId, assetId: image.id };
      await send(200, signedMediaUrl(t, claims));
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
    // One screen published to 500 times among 500 published to once: the statistics then promise
    // a row or two for a display, and a plan that goes by the display reads all 500.
    await asMigratorIn(org.orgId, async (db) => {
      await db.query(
        `WITH other AS (
           INSERT INTO display (org_id, site_id, name, canvas_width, canvas_height)
           SELECT app_org_id(), $1, 'Published once ' || g, 640, 360 FROM generate_series(1, 500) g
           RETURNING id
         ), p AS (
           SELECT * FROM publication WHERE org_id = app_org_id()
         ), n AS (
           SELECT gen_random_uuid() AS id, other.id AS display_id FROM other
           UNION ALL
           SELECT gen_random_uuid(), p.display_id FROM p, generate_series(1, 500)
         )
         INSERT INTO publication
           (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
         SELECT n.id, p.org_id, n.display_id, p.playlist_id,
                p.manifest || jsonb_build_object('publicationId', n.id, 'displayId', n.display_id),
                n.id::text, p.created_by
         FROM n, p`,
        [org.siteId],
      );
      await db.query('ANALYZE public.display, public.publication');
    });
    await round();
    const client = await t.pool.connect();
    try {
      const { rows: kept } = await client.query<{ name: string; text: string; values: number }>(
        `SELECT name, statement AS text, cardinality(parameter_types) AS values
         FROM pg_prepared_statements WHERE NOT from_sql ORDER BY prepare_time`,
      );
      // The requests above run one after another, so they share the pool's one connection.
      expect(kept.length).toBeGreaterThanOrEqual(17);
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
      await client.query("SET LOCAL plan_cache_mode = 'force_generic_plan'");
      // The tables of a test are small enough to read whole: this asks whether an index can serve.
      await client.query('SET LOCAL enable_seqscan = off');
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
            const by = on === 'publication' ? BY_ID : few ? BY_ORG : BY_ROW;
            expect(node['Index Cond'] ?? 'no index condition', read).toMatch(by);
          }
        }
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

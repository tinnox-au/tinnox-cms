/**
 * The writes of a wayfinding map against each other, with real transactions (CMS-156;
 * docs/wayfinding-plan.md section 14.49): the publish, the withdrawal, the deletion, the import,
 * a new link, a revocation and the ceilings, each pair that meets on a lock, and two edits of one
 * Wayfinding app. One side is stopped
 * before its COMMIT, the other is sent, and the server is asked (pg_locks) whether it waits; then
 * the first commits and both answers, the rows and the audit rows are read.
 *
 * What holds them apart (apps/api/src/routes/wayfinding.ts):
 *  - A publish, a withdrawal, a deletion and an edit of the map lock its row FOR UPDATE; an
 *    import and a new link lock it FOR SHARE. So of two writers of the map the second reads what
 *    the first left, and nothing is added to a map deleted meanwhile.
 *    What shows the share lock is the addition that comes second (it waits for a deletion or a
 *    publish and reads the row again). An addition that comes first also holds the row through
 *    its insert's foreign key (FOR KEY SHARE), which a FOR UPDATE waits for with or without the
 *    share lock: those races show the order of the two, not the share lock.
 *  - Maps, versions and links are counted under the organisation's 'wayfinding_count' lock.
 *  - A revocation is one conditional statement: the second waits for the row and finds it revoked.
 *
 * The races of a map on a screen (a push or a save of its Wayfinding app against these changes)
 * are in ./races.integration.test.ts.
 */
import { WAYFINDING_MAPS_PER_ORG_MAX } from '@tinnox/contracts';
import type { Pool } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  createOrg,
  createWayfindingApp,
  createWayfindingMap,
  expectError,
  faultHarness,
  importWayfindingVersion,
  publishedWayfindingMap,
  reachedBefore,
  signIn,
  startTestApp,
  switchWayfinding,
  waitForLockWaiters,
  wayfindingTestMap,
  type Operator,
  type PublishedWayfindingMap,
  type TestApp,
  type TestOrg,
} from './support.ts';

const CONFIRMED = 'public_and_safe_1';

/** The audit row of a change: the last statement before its COMMIT. */
const AT_AUDIT = (text: string): boolean => /^\s*INSERT INTO audit_event \(org_id/.test(text);

const faults = faultHarness();
let t: TestApp;
let org: TestOrg;
let owner: Operator;
/** The test's own statements, never wrapped: it reads pg_locks. */
let sql: Pool;

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN: 'https://map.tinnox.example' }, 1000, {
    wrapPool: faults.wrapPool,
  });
  org = await createOrg('Wayfinding races');
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
  sql = t.testSql('reading pg_locks for the races of the wayfinding map routes');
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await t.close();
});

const send = (operator: Operator, method: string, path: string, json?: unknown) =>
  operator.fetch(path, json === undefined ? { method } : { method, json });

/**
 * Races two requests: `winner` is stopped before the COMMIT of its change (the first COMMIT after
 * its audit row), `loser` is sent, and once the server shows a backend waiting for a lock the
 * winner holds, the winner commits. Fails when the winner answers before that COMMIT, or the
 * loser ends without having waited.
 */
async function race(
  winner: () => Promise<Response>,
  loser: () => Promise<Response>,
  locktype?: string,
): Promise<{ won: Response; lost: Response }> {
  let written = false;
  const held = faults.hold((text) => {
    if (AT_AUDIT(text)) written = true;
    return written && text === 'COMMIT';
  });
  const winning = winner();
  const winnerPid = await reachedBefore(held, winning, 'the winner');
  const losing = loser();
  try {
    await waitForLockWaiters(sql, winnerPid, 1, 'the loser never waited for a lock of the winner', {
      waiter: losing,
      ...(locktype === undefined ? {} : { locktype }),
    });
  } finally {
    held.release();
  }
  return { won: await winning, lost: await losing };
}

/** The rows of one read as the migrator inside `organisation`. */
async function rowsIn<R>(organisation: TestOrg, text: string, values: unknown[]): Promise<R[]> {
  let rows: R[] = [];
  await asMigratorIn(organisation.orgId, async (client) => {
    rows = (await client.query(text, values)).rows as R[];
  });
  return rows;
}

/** The id of the organisation's newest audit row. */
async function auditMark(organisation: TestOrg = org): Promise<string> {
  const rows = await rowsIn<{ id: string }>(
    organisation,
    'SELECT coalesce(max(id), 0)::text AS id FROM audit_event WHERE org_id = $1',
    [organisation.orgId],
  );
  return rows[0]?.id ?? '0';
}

/** The organisation's audit rows after `mark`, oldest first: `action:result[:reason]`. */
async function auditAfter(mark: string, organisation: TestOrg = org): Promise<string[]> {
  const rows = await rowsIn<{ action: string; result: string; reason: string | null }>(
    organisation,
    `SELECT action, result, detail->>'reason' AS reason FROM audit_event
      WHERE org_id = $1 AND id > $2::bigint ORDER BY id`,
    [organisation.orgId, mark],
  );
  return rows.map(
    (row) => `${row.action}:${row.result}${row.reason === null ? '' : `:${row.reason}`}`,
  );
}

interface MapState {
  readonly published: string | null;
  readonly deleted: boolean;
  readonly versions: number;
  readonly links: number;
}

/** What the database holds of a map: read as the migrator, so a deleted map is seen too. */
async function stateOf(mapId: string, organisation: TestOrg = org): Promise<MapState> {
  const rows = await rowsIn<MapState>(
    organisation,
    `SELECT m.published_version_id AS published, m.deleted_at IS NOT NULL AS deleted,
            (SELECT count(*)::int FROM wayfinding_map_version v WHERE v.map_id = m.id) AS versions,
            (SELECT count(*)::int FROM wayfinding_link l
              WHERE l.map_id = m.id AND l.revoked_at IS NULL) AS links
       FROM wayfinding_map m WHERE m.id = $1`,
    [mapId],
  );
  const [row] = rows;
  if (row === undefined) throw new Error(`no map ${mapId}`);
  return row;
}

const mapPath = (mapId: string): string => `/api/wayfinding/maps/${mapId}`;
const publish = (mapId: string, versionId: string, replacesVersionId: string | null) => () =>
  send(owner, 'POST', `${mapPath(mapId)}/publish`, {
    versionId,
    replacesVersionId,
    confirmation: CONFIRMED,
  });
const withdraw = (mapId: string, versionId: string) => () =>
  send(owner, 'POST', `${mapPath(mapId)}/withdraw`, { versionId });
const remove = (mapId: string) => () => send(owner, 'DELETE', mapPath(mapId));
const importVersion = (mapId: string) => () =>
  send(owner, 'POST', `${mapPath(mapId)}/versions`, wayfindingTestMap());
const link = (mapId: string, startRef: string | null) => () =>
  send(owner, 'POST', `${mapPath(mapId)}/links`, { label: 'Raced link', startRef });
const revoke = (linkId: string) => () =>
  send(owner, 'POST', `/api/wayfinding/links/${linkId}/revoke`, {});

/** wayfindingTestMap with the public place `desk` hidden. */
function mapWithoutDesk(): unknown {
  const map = wayfindingTestMap() as unknown as {
    places: { features: { properties: { ref: string; audience: string } }[] };
  };
  for (const { properties } of map.places.features) {
    if (properties.ref === 'desk') properties.audience = 'hidden';
  }
  return map;
}

/** A published map with one link, and a second version imported and not published. */
async function mapWithNext(
  name: string,
  next: unknown = wayfindingTestMap(),
): Promise<PublishedWayfindingMap & { readonly nextId: string }> {
  const map = await publishedWayfindingMap(owner, name);
  return { ...map, nextId: await importWayfindingVersion(owner, map.mapId, next) };
}

describe('two writers of one map (its row FOR UPDATE)', () => {
  it('two publishes that name the same version to replace: the second waits, reads the first one’s publish and answers 409 stale with its denied row', async () => {
    const m = await mapWithNext('Published twice');
    const third = await importWayfindingVersion(owner, m.mapId);
    const mark = await auditMark();
    const { won, lost } = await race(
      publish(m.mapId, m.nextId, m.versionId),
      publish(m.mapId, third, m.versionId),
    );
    expect(won.status).toBe(200);
    await expectError(lost, 'stale');
    expect(faults.databaseErrors()).toEqual([]);
    expect((await stateOf(m.mapId)).published).toBe(m.nextId);
    expect(await auditAfter(mark)).toEqual([
      'wayfinding.publish:success',
      'wayfinding.publish:denied:stale',
    ]);
  });

  it('a withdrawal against a publish that is committing: it waits, finds another version published and answers 409 stale; the new version stays up and no row is written for it', async () => {
    const m = await mapWithNext('Withdrawn late');
    const mark = await auditMark();
    const { won, lost } = await race(
      publish(m.mapId, m.nextId, m.versionId),
      withdraw(m.mapId, m.versionId),
    );
    expect(won.status).toBe(200);
    await expectError(lost, 'stale');
    expect(faults.databaseErrors()).toEqual([]);
    expect((await stateOf(m.mapId)).published).toBe(m.nextId);
    expect(await auditAfter(mark)).toEqual(['wayfinding.publish:success']);
  });

  it('a publish against a withdrawal that is committing: it waits, finds nothing published where it named a version, and answers 409 stale; the map stays withdrawn', async () => {
    const m = await mapWithNext('Published late');
    const mark = await auditMark();
    const { won, lost } = await race(
      withdraw(m.mapId, m.versionId),
      publish(m.mapId, m.nextId, m.versionId),
    );
    expect(won.status).toBe(200);
    await expectError(lost, 'stale');
    expect(faults.databaseErrors()).toEqual([]);
    expect((await stateOf(m.mapId)).published).toBeNull();
    expect(await auditAfter(mark)).toEqual([
      'wayfinding.withdraw:success',
      'wayfinding.publish:denied:stale',
    ]);
  });

  it('two deletions at once: the second waits and answers 404; one deletion, one audit row', async () => {
    const m = await publishedWayfindingMap(owner, 'Deleted twice');
    const mark = await auditMark();
    const { won, lost } = await race(remove(m.mapId), remove(m.mapId));
    expect(won.status).toBe(204);
    await expectError(lost, 'not_found');
    expect(faults.databaseErrors()).toEqual([]);
    expect(await auditAfter(mark)).toEqual(['wayfinding.map_delete:success']);
  });
});

describe('a write to a map against its deletion that is committing', () => {
  // Each waits for the map's row, reads it again deleted and answers 404: nothing is added to a
  // deleted map or changed on it, the database's guard (wayfinding_map_guard) never has to
  // refuse, and a 404 writes no audit row (D3).
  const WRITES: readonly {
    readonly what: string;
    send(m: PublishedWayfindingMap & { readonly nextId: string }): () => Promise<Response>;
  }[] = [
    { what: 'a publish', send: (m) => publish(m.mapId, m.nextId, m.versionId) },
    { what: 'a withdrawal', send: (m) => withdraw(m.mapId, m.versionId) },
    { what: 'an import', send: (m) => importVersion(m.mapId) },
    { what: 'a new link', send: (m) => link(m.mapId, null) },
    {
      what: 'a rename',
      send: (m) => () => send(owner, 'PATCH', mapPath(m.mapId), { name: 'Renamed late' }),
    },
  ];

  it.each(WRITES)('$what waits and answers 404; the map keeps what it had', async (write) => {
    const m = await mapWithNext(`Deleted under ${write.what}`);
    const before = await stateOf(m.mapId);
    const mark = await auditMark();
    const { won, lost } = await race(remove(m.mapId), write.send(m));
    expect(won.status).toBe(204);
    await expectError(lost, 'not_found');
    expect(faults.databaseErrors()).toEqual([]);
    expect(await stateOf(m.mapId)).toEqual({ ...before, deleted: true });
    expect(await auditAfter(mark)).toEqual(['wayfinding.map_delete:success']);
  });
});

// The deletion waits for the map's row, which the addition holds twice: by its share lock and by
// the key lock of its insert's foreign key. Either alone would make it wait, so these do not show
// the share lock; the additions that come second, above, do.
describe('a deletion against an addition that is committing', () => {
  it('an import: the deletion waits for it; the version is kept on the deleted map, and both are audited', async () => {
    const m = await publishedWayfindingMap(owner, 'Imported, then deleted');
    const mark = await auditMark();
    const { won, lost } = await race(importVersion(m.mapId), remove(m.mapId));
    expect(won.status).toBe(201);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await stateOf(m.mapId)).toMatchObject({ deleted: true, versions: 2 });
    expect(await auditAfter(mark)).toEqual([
      'wayfinding.version_import:success',
      'wayfinding.map_delete:success',
    ]);
  });

  it('a new link: the deletion waits for it, and its audit row counts the link it stopped', async () => {
    const m = await publishedWayfindingMap(owner, 'Linked, then deleted');
    const mark = await auditMark();
    const { won, lost } = await race(link(m.mapId, 'desk'), remove(m.mapId));
    expect(won.status).toBe(201);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await auditAfter(mark)).toEqual([
      'wayfinding.link_create:success',
      'wayfinding.map_delete:success',
    ]);
    const [deleted] = await rowsIn<{ links: number }>(
      org,
      `SELECT (detail->>'activeLinks')::int AS links FROM audit_event
        WHERE org_id = $1 AND action = 'wayfinding.map_delete' AND object_id = $2`,
      [org.orgId, m.mapId],
    );
    expect(deleted?.links).toBe(2);
  });
});

describe('a link’s starting place against a publish that hides it', () => {
  // The open sends a link's starting place to visitors as stored, so a link must never start at
  // a place the published version hides. Whichever of the two comes second is the one refused.
  // The publish waits for the link's insert, whose foreign key holds the map's row, and then reads
  // the link; the link's share lock is what the other order shows.
  it('the link is committing: the publish comes after it, reads the new link and is refused with its denied row; the place stays shown', async () => {
    const m = await mapWithNext('Linked first', mapWithoutDesk());
    const mark = await auditMark();
    const { won, lost } = await race(
      link(m.mapId, 'desk'),
      publish(m.mapId, m.nextId, m.versionId),
    );
    expect(won.status).toBe(201);
    await expectError(lost, 'conflict');
    expect(faults.databaseErrors()).toEqual([]);
    expect((await stateOf(m.mapId)).published).toBe(m.versionId);
    expect(await auditAfter(mark)).toEqual([
      'wayfinding.link_create:success',
      'wayfinding.publish:denied:link_start_hidden',
    ]);
  });

  it('the publish is committing: the link waits for it and is refused for the place the new version hides; no link is made', async () => {
    const m = await mapWithNext('Published first', mapWithoutDesk());
    const mark = await auditMark();
    const { won, lost } = await race(
      publish(m.mapId, m.nextId, m.versionId),
      link(m.mapId, 'desk'),
    );
    expect(won.status).toBe(200);
    const refused = await expectError(lost, 'validation_failed');
    expect(refused.details).toEqual([
      { path: 'startRef', message: 'Choose a place visitors can see on the published map.' },
    ]);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await stateOf(m.mapId)).toMatchObject({ published: m.nextId, links: 1 });
    expect(await auditAfter(mark)).toEqual(['wayfinding.publish:success']);
  });
});

describe('two revocations of one link at once', () => {
  it('the second waits for the link’s row and answers 404; the link is revoked once, with one audit row', async () => {
    const m = await publishedWayfindingMap(owner, 'Revoked twice');
    const mark = await auditMark();
    const { won, lost } = await race(revoke(m.linkId), revoke(m.linkId));
    expect(won.status).toBe(200);
    await expectError(lost, 'not_found');
    expect(faults.databaseErrors()).toEqual([]);
    expect((await stateOf(m.mapId)).links).toBe(0);
    expect(await auditAfter(mark)).toEqual(['wayfinding.link_revoke:success']);
  });
});

describe('two edits of one Wayfinding app at once (its row FOR UPDATE)', () => {
  it('the second waits for the first and edits what it left: the place of one and the direction of the other are both kept', async () => {
    const m = await publishedWayfindingMap(owner, 'Edited twice');
    const app = await createWayfindingApp(owner, m, { name: 'Edited twice', hereRef: 'entry' });
    const edit = (patch: Record<string, unknown>) => () =>
      send(owner, 'PATCH', `/api/wayfinding/apps/${app.id}`, patch);
    const mark = await auditMark();
    const { won, lost } = await race(edit({ hereRef: 'desk' }), edit({ facingDegrees: 270 }));
    expect(won.status).toBe(200);
    expect(lost.status).toBe(200);
    expect(faults.databaseErrors()).toEqual([]);
    const stored = await send(owner, 'GET', `/api/wayfinding/apps/${app.id}`);
    expect(await stored.json()).toMatchObject({ hereRef: 'desk', facingDegrees: 270 });
    expect(await auditAfter(mark)).toEqual(['app.update:success', 'app.update:success']);
  });
});

describe('the ceilings under the organisation’s count lock', () => {
  it(`two maps that would each be the last of ${String(WAYFINDING_MAPS_PER_ORG_MAX)}: the second waits for the count lock and finds the organisation full`, async () => {
    const capped = await createOrg('Wayfinding races, at the ceiling');
    await switchWayfinding(capped, true);
    const cappedOwner = await signIn(t, capped);
    await asMigratorIn(capped.orgId, async (client) => {
      await client.query(
        `INSERT INTO wayfinding_map (org_id, name, public_title)
         SELECT $1, 'Map ' || n, 'Campus' FROM generate_series(1, $2::int) n`,
        [capped.orgId, WAYFINDING_MAPS_PER_ORG_MAX - 1],
      );
    });
    const create = (name: string) => () =>
      send(cappedOwner, 'POST', '/api/wayfinding/maps', { name, publicTitle: 'x', siteId: null });
    const mark = await auditMark(capped);
    const { won, lost } = await race(create('The last'), create('One too many'), 'advisory');
    expect(won.status).toBe(201);
    const refused = await expectError(lost, 'conflict');
    expect(refused.message).toMatch(/deleted ones included/);
    expect(faults.databaseErrors()).toEqual([]);
    const [count] = await rowsIn<{ n: number }>(
      capped,
      'SELECT count(*)::int AS n FROM wayfinding_map WHERE org_id = $1',
      [capped.orgId],
    );
    expect(count?.n).toBe(WAYFINDING_MAPS_PER_ORG_MAX);
    expect(await auditAfter(mark, capped)).toEqual(['wayfinding.map_create:success']);
  });

  it('two imports into one map at once: the second is refused as already importing, with its denied row, and one version is added', async () => {
    // Not a lock of the database: one import in flight per map, per API process (plan 7.3,
    // item 6). The first is stopped at its COMMIT, so the second meets it in flight.
    const mapId = await createWayfindingMap(owner, { name: 'Imported twice' });
    const mark = await auditMark();
    let written = false;
    const held = faults.hold((text) => {
      if (AT_AUDIT(text)) written = true;
      return written && text === 'COMMIT';
    });
    const first = importVersion(mapId)();
    await reachedBefore(held, first, 'the first import');
    let second: Response;
    try {
      second = await importVersion(mapId)();
    } finally {
      held.release();
    }
    expect((await first).status).toBe(201);
    const refused = await expectError(second, 'conflict');
    expect(refused.message).toBe('This map is already being imported. Wait for it.');
    expect((await stateOf(mapId)).versions).toBe(1);
    expect((await auditAfter(mark)).sort()).toEqual([
      'wayfinding.version_import:denied:not_checked',
      'wayfinding.version_import:success',
    ]);
  });
});

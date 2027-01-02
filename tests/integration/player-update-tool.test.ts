/**
 * scripts/player-update.ts (docs/linux-player-update-design.md section 14.2): TINNOX's staff
 * tool for Linux player updates against the real schema, as tinnox_migrator, and the pointer
 * route reading what it wrote (UPD-01, UPD-05). That each command's change and its audit row
 * commit together or not at all is shown per action by tests/integration/audit-failure.test.ts;
 * here, that a success writes exactly its one row and a refusal writes nothing.
 *
 * Each test uses a product of its own, so the shared database's rows of other runs never meet it.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PLAYER_UPDATE_PATH, PlayerUpdatePointerSchema, type Role } from '@tinnox/contracts';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { backendPid, waitForLockWaiters } from '@tinnox/db/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RefusedError,
  channelMove,
  displayAssign,
  displayPin,
  displayUnpin,
  releasePublish,
  type ChannelMoveArgs,
} from '../../scripts/lib/player-update.ts';
import {
  addMember,
  auditEvents,
  createDisplay,
  createOrg,
  migratorUrl,
  pairPlayer,
  repoRoot,
  signIn,
  startTestApp,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const STAFF = 'sam.staff';
const SHA = (c: string): string => c.repeat(64);

let t: TestApp;
let org: TestOrg;
let owner: Operator;
let pool: MigratorPool;

beforeAll(async () => {
  t = await startTestApp();
  org = await createOrg('Player update tool');
  owner = await signIn(t, org);
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-player-update' });
});
afterAll(async () => {
  await pool.end();
  await t.close();
});

const newProduct = (): string => `pu-${randomUUID().slice(0, 8)}`;

/** One read as the database administrator, who sees every organisation's rows and the ones with none. */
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

/** The audit rows of the tool about one object: its organisation, actor, detail. */
const auditsOf = (objectId: string) =>
  administrator(
    `SELECT org_id, actor_type, actor_id, action, object_type, result, detail FROM audit_event
     WHERE object_id = $1 ORDER BY id`,
    [objectId],
  );

const channelOf = async (product: string, name: string) =>
  (
    await administrator(
      'SELECT sequence::int, keyset_version FROM player_channel WHERE product = $1 AND name = $2',
      [product, name],
    )
  )[0] ?? null;

const updateRowOf = async (displayId: string) =>
  (
    await administrator(
      'SELECT org_id, product, channel, pinned_sequence::int FROM display_update WHERE display_id = $1',
      [displayId],
    )
  )[0] ?? null;

/** Runs a command that must refuse; returns the message. */
async function refusal(work: () => Promise<unknown>): Promise<string> {
  const error = await work().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(RefusedError);
  return (error as Error).message;
}

const publish = (product: string, sequence: number, keysetVersion = 1) =>
  releasePublish(pool, {
    product,
    sequence,
    manifestSha256: SHA(String(sequence % 10)),
    keysetVersion,
    executedBy: STAFF,
  });
const move = (
  product: string,
  channel: string,
  sequence: number | null,
  options: Partial<
    Pick<ChannelMoveArgs, 'firstChannel' | 'keysetVersion' | 'confirmKeysetRaise'>
  > = {},
) =>
  channelMove(pool, {
    product,
    channel,
    sequence,
    firstChannel: false,
    keysetVersion: null,
    confirmKeysetRaise: false,
    ...options,
    executedBy: STAFF,
  });
const assign = (displayId: string, product: string, channel: string) =>
  displayAssign(pool, { displayId, product, channel, executedBy: STAFF });
const pin = (displayId: string, sequence: number) =>
  displayPin(pool, { displayId, sequence, executedBy: STAFF });
const unpin = (displayId: string) => displayUnpin(pool, { displayId, executedBy: STAFF });

describe('player-update release-publish and channel-move', () => {
  it('records a release once, with one audit row with no organisation and no manifest hash', async () => {
    const product = newProduct();
    await publish(product, 7, 3);
    expect(
      await administrator(
        'SELECT manifest_sha256, keyset_version FROM player_release WHERE product = $1',
        [product],
      ),
    ).toEqual([{ manifest_sha256: SHA('7'), keyset_version: 3 }]);
    expect(await auditsOf(`${product}/7`)).toEqual([
      {
        org_id: null,
        actor_type: 'system',
        actor_id: null,
        action: 'player_release.publish',
        object_type: 'player_release',
        result: 'success',
        detail: { keysetVersion: 3, executedBy: STAFF },
      },
    ]);
    // A record is never changed: the same sequence again is refused and writes nothing, and the
    // refusal says whether the recorded hash is the one given.
    expect(await refusal(() => publish(product, 7, 5))).toMatch(
      /already recorded with the same hash: nothing to do/,
    );
    expect(
      await refusal(() =>
        releasePublish(pool, {
          product,
          sequence: 7,
          manifestSha256: SHA('e'),
          keysetVersion: 3,
          executedBy: STAFF,
        }),
      ),
    ).toMatch(/already recorded with a different hash, and a record is never changed/);
    expect(
      await administrator('SELECT keyset_version FROM player_release WHERE product = $1', [
        product,
      ]),
    ).toEqual([{ keyset_version: 3 }]);
    expect(await auditsOf(`${product}/7`)).toHaveLength(1);
  });

  it('a channel with no screens needs confirmation and its offer then counts for another channel', async () => {
    const product = newProduct();
    await publish(product, 1);
    await move(product, 'pilot', null);
    expect(await refusal(() => move(product, 'pilot', 1))).toContain('--first-channel');
    const raise = { keysetVersion: 3, confirmKeysetRaise: true };
    expect(await refusal(() => move(product, 'pilot', 1, raise))).toContain('--first-channel');
    expect(await channelOf(product, 'pilot')).toEqual({ sequence: null, keyset_version: 1 });
    expect(await auditsOf(`${product}/pilot`)).toHaveLength(1);

    await move(product, 'pilot', 1, { firstChannel: true });
    expect((await move(product, 'stable', 1)).lines).toEqual([
      `Channel ${product}/stable offers release 1, key set version 1 (a new channel).`,
    ]);
    expect(await channelOf(product, 'stable')).toEqual({ sequence: 1, keyset_version: 1 });
    expect(await auditsOf(`${product}/stable`)).toHaveLength(1);
  });

  it('a repeat and a key set raise need no --first-channel when the channel keeps its release', async () => {
    const product = newProduct();
    await publish(product, 1);
    await publish(product, 2);
    await move(product, 'pilot', 2, { firstChannel: true });
    await move(product, 'stable', 1, { firstChannel: true });

    expect((await move(product, 'stable', 1)).lines).toEqual([
      `Channel ${product}/stable already offers release 1, key set version 1; nothing changed.`,
    ]);
    expect(await auditsOf(`${product}/stable`)).toHaveLength(1);
    expect((await move(product, 'stable', 1, { keysetVersion: 2 })).lines).toEqual([
      `Channel ${product}/stable offers release 1, key set version 2 (was 1).`,
    ]);
    expect(await channelOf(product, 'stable')).toEqual({ sequence: 1, keyset_version: 2 });
    expect(await auditsOf(`${product}/stable`)).toHaveLength(2);
  });

  it('reports --first-channel only when it confirmed a first offer', async () => {
    const product = newProduct();
    await publish(product, 1);
    const flag = { firstChannel: true };
    expect((await move(product, 'pilot', 1, flag)).lines[0]).toContain(
      'Confirmed with --first-channel.',
    );
    expect((await move(product, 'pilot', 1, flag)).lines).toEqual([
      `Channel ${product}/pilot already offers release 1, key set version 1; nothing changed.`,
    ]);
    expect((await move(product, 'pilot', 1, { ...flag, keysetVersion: 2 })).lines).toEqual([
      `Channel ${product}/pilot offers release 1, key set version 2 (was 1).`,
    ]);
    expect((await move(product, 'stable', 1, flag)).lines).toEqual([
      `Channel ${product}/stable offers release 1, key set version 2 (a new channel).`,
    ]);
  });

  it('a promotion waits for the pilot to withdraw its offer and then refuses without writing', async () => {
    const product = newProduct();
    await publish(product, 1);
    await move(product, 'pilot', 1, { firstChannel: true });

    // Each tool command has a pool of one. Hold the pilot row until both commands are queued.
    const other = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-player-update' });
    const holder = new pg.Client({ connectionString: migratorUrl() });
    const locks = t.testSql('reads the lock waits of the two channel moves');
    let withdrawal: Promise<unknown> | undefined;
    let promotion: Promise<string> | undefined;
    try {
      await holder.connect();
      await holder.query('BEGIN');
      await holder.query('SET LOCAL ROLE tinnox_definer');
      await holder.query(
        "SELECT 1 FROM player_channel WHERE product = $1 AND name = 'pilot' FOR UPDATE",
        [product],
      );
      withdrawal = move(product, 'pilot', null);
      const [pilot = 0] = await waitForLockWaiters(
        locks,
        backendPid(holder),
        1,
        'pilot withdrawal',
        { waiter: withdrawal },
      );
      // The old offer is still visible. Stable must wait for the withdrawal before checking it.
      promotion = refusal(() =>
        channelMove(other, {
          product,
          channel: 'stable',
          sequence: 1,
          firstChannel: false,
          keysetVersion: null,
          confirmKeysetRaise: false,
          executedBy: STAFF,
        }),
      );
      await waitForLockWaiters(locks, pilot, 1, 'stable promotion behind the pilot withdrawal', {
        locktype: 'advisory',
        waiter: promotion,
      });
      await holder.query('ROLLBACK');
      await withdrawal;
      expect(await promotion).toContain('--first-channel');
      expect(await channelOf(product, 'pilot')).toEqual({ sequence: null, keyset_version: 1 });
      expect(await channelOf(product, 'stable')).toBeNull();
      expect(await auditsOf(`${product}/stable`)).toEqual([]);
    } finally {
      await holder.end();
      await Promise.allSettled([withdrawal, promotion]);
      await other.end();
    }
  });

  it('the same sequence on another product does not count as an offer', async () => {
    const product = newProduct();
    const other = newProduct();
    await publish(product, 1);
    await publish(other, 1);
    await move(other, 'pilot', 1, { firstChannel: true });
    expect(await refusal(() => move(product, 'stable', 1))).toContain('--first-channel');
    expect(await channelOf(product, 'stable')).toBeNull();
    expect(await auditsOf(`${product}/stable`)).toEqual([]);
  });

  it('moving back needs confirmation once the other channel stops offering the old release', async () => {
    const product = newProduct();
    await publish(product, 1);
    await publish(product, 2);
    await move(product, 'pilot', 1, { firstChannel: true });
    await move(product, 'stable', 1);
    await move(product, 'pilot', 2, { firstChannel: true });
    await move(product, 'stable', 2);
    expect(await refusal(() => move(product, 'stable', 1))).toContain('--first-channel');
    expect(await channelOf(product, 'stable')).toEqual({ sequence: 2, keyset_version: 1 });
    expect(await auditsOf(`${product}/stable`)).toHaveLength(2);
    await move(product, 'stable', 1, { firstChannel: true });
    expect(await channelOf(product, 'stable')).toEqual({ sequence: 1, keyset_version: 1 });
  });

  it('[B19.8] creates and moves a channel, never lowers its key set version, and audits each move', async () => {
    const product = newProduct();
    await publish(product, 1);
    await publish(product, 2);
    await move(product, 'pilot', 1, { firstChannel: true, keysetVersion: 2 });
    expect(await channelOf(product, 'pilot')).toEqual({ sequence: 1, keyset_version: 2 });
    // A lower key set version is kept at the higher; --none offers no release.
    await move(product, 'pilot', null, { keysetVersion: 1 });
    expect(await channelOf(product, 'pilot')).toEqual({ sequence: null, keyset_version: 2 });
    const confirmed = { firstChannel: true, keysetVersion: 3 };
    expect((await move(product, 'pilot', 2, confirmed)).lines).toEqual([
      `Channel ${product}/pilot offers release 2, key set version 3 (was 2). Confirmed with --first-channel.`,
    ]);
    expect(await channelOf(product, 'pilot')).toEqual({ sequence: 2, keyset_version: 3 });
    // The same release again, with that key set version or a lower one, changes nothing and
    // writes no row.
    expect((await move(product, 'pilot', 2, confirmed)).lines[0]).toMatch(/nothing changed/);
    expect(
      (await move(product, 'pilot', 2, { firstChannel: true, keysetVersion: 1 })).lines[0],
    ).toMatch(/nothing changed/);
    const rows = await auditsOf(`${product}/pilot`);
    expect(rows.map((row) => (row as { detail: unknown }).detail)).toEqual([
      {
        sequence: 1,
        previousSequence: null,
        keysetVersion: 2,
        previousKeysetVersion: null,
        executedBy: STAFF,
      },
      {
        sequence: null,
        previousSequence: 1,
        keysetVersion: 2,
        previousKeysetVersion: 2,
        executedBy: STAFF,
      },
      {
        sequence: 2,
        previousSequence: null,
        keysetVersion: 3,
        previousKeysetVersion: 2,
        executedBy: STAFF,
      },
    ]);
    expect(rows.every((row) => (row as { org_id: unknown }).org_id === null)).toBe(true);
    expect(new Set(rows.map((row) => (row as { action: string }).action))).toEqual(
      new Set(['player_channel.move']),
    );
  });

  it("starts a new channel at the product's highest key set version, and refuses a raise of more than 1 unless it is confirmed", async () => {
    const product = newProduct();
    await publish(product, 1, 2);
    // No --keyset-version: a new channel starts at the product's highest, here its release's.
    expect((await move(product, 'pilot', 1, { firstChannel: true })).lines).toEqual([
      `Channel ${product}/pilot offers release 1, key set version 2 (a new channel). Confirmed with --first-channel.`,
    ]);
    await move(product, 'pilot', 1, { keysetVersion: 3 });
    // ...and here the other channel's.
    await move(product, 'stable', null);
    expect(await channelOf(product, 'stable')).toEqual({ sequence: null, keyset_version: 3 });
    // A lower --keyset-version does not start a new channel below the product's highest either.
    expect((await move(product, 'trial', null, { keysetVersion: 1 })).lines).toEqual([
      `Channel ${product}/trial offers no release, key set version 3 (a new channel: --keyset-version 1 raised to the product's highest).`,
    ]);
    expect(await channelOf(product, 'trial')).toEqual({ sequence: null, keyset_version: 3 });
    // 5 is more than 1 above 3, the higher of the channel's and the release's: refused, unchanged.
    const raise = { firstChannel: true, keysetVersion: 5 };
    expect(await refusal(() => move(product, 'pilot', 1, raise))).toMatch(
      /--keyset-version 5 is more than 1 above 3 .*--confirm-keyset-raise/,
    );
    expect(await channelOf(product, 'pilot')).toEqual({ sequence: 1, keyset_version: 3 });
    expect((await move(product, 'pilot', 1, { ...raise, confirmKeysetRaise: true })).lines).toEqual(
      [`Channel ${product}/pilot offers release 1, key set version 5 (was 3).`],
    );
    expect(
      (await auditsOf(`${product}/pilot`)).map(
        (row) => (row as { detail: { keysetVersion: number } }).detail.keysetVersion,
      ),
    ).toEqual([2, 3, 5]);
  });

  it('refuses a channel on a release that is not recorded, and writes nothing', async () => {
    const product = newProduct();
    expect(await refusal(() => move(product, 'pilot', 9))).toMatch(/no release .*\/9 is recorded/);
    expect(await refusal(() => move(product, 'pilot', 9, { firstChannel: true }))).toMatch(
      /no release .*\/9 is recorded/,
    );
    expect(await channelOf(product, 'pilot')).toBeNull();
    expect(await auditsOf(`${product}/pilot`)).toEqual([]);
  });
});

describe('player-update display-assign, display-pin and display-unpin', () => {
  it("assigns, pins and unpins a display, each with one row in the display's organisation", async () => {
    const product = newProduct();
    await publish(product, 1);
    await publish(product, 2);
    await move(product, 'pilot', 2, { firstChannel: true });
    await move(product, 'stable', 1, { firstChannel: true });
    const display = await createDisplay(owner, org, 'Tool screen');
    // Each result line says whose screen it is.
    const named = `Display ${display.id} ("Tool screen" of "Player update tool")`;
    expect((await assign(display.id, product, 'pilot')).lines).toEqual([
      `${named} follows ${product}/pilot.`,
    ]);
    expect((await pin(display.id, 1)).lines).toEqual([`${named} pinned to ${product}/1.`]);
    // A move keeps the pin; the same assignment, pin or no pin again changes nothing.
    await assign(display.id, product, 'stable');
    await assign(display.id, product, 'stable');
    await pin(display.id, 1);
    expect(await updateRowOf(display.id)).toEqual({
      org_id: org.orgId,
      product,
      channel: 'stable',
      pinned_sequence: 1,
    });
    expect((await unpin(display.id)).lines).toEqual([`${named} follows ${product}/stable again.`]);
    await unpin(display.id);
    expect(await updateRowOf(display.id)).toMatchObject({ pinned_sequence: null });
    const system = { org_id: org.orgId, actor_type: 'system', actor_id: null };
    const row = (action: string, detail: unknown) => ({
      ...system,
      action,
      object_type: 'display',
      result: 'success',
      detail,
    });
    expect(await auditsOf(display.id)).toEqual([
      expect.objectContaining({ action: 'display.create' }),
      row('player_update.assign', { product, channel: 'pilot', executedBy: STAFF }),
      row('player_update.pin', { sequence: 1, executedBy: STAFF }),
      row('player_update.assign', { product, channel: 'stable', executedBy: STAFF }),
      row('player_update.unpin', { executedBy: STAFF }),
    ]);
  });

  it('refuses an unknown or deleted display, an unknown channel, an unassigned display, and a pin to a release of another product, writing nothing', async () => {
    const product = newProduct();
    const other = newProduct();
    await publish(product, 1);
    await publish(other, 5);
    await move(product, 'pilot', 1, { firstChannel: true });
    await move(other, 'pilot', 5, { firstChannel: true });

    expect(await refusal(() => assign(randomUUID(), product, 'pilot'))).toMatch(
      /no display has this id, or it is deleted/,
    );
    const deleted = await createDisplay(owner, org, 'Deleted screen');
    expect((await owner.fetch(`/api/displays/${deleted.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect(await refusal(() => assign(deleted.id, product, 'pilot'))).toMatch(/or it is deleted/);
    expect(await refusal(() => pin(deleted.id, 1))).toMatch(/or it is deleted/);

    const display = await createDisplay(owner, org, 'Refused screen');
    expect(await refusal(() => assign(display.id, product, 'nowhere'))).toMatch(
      /no channel .*\/nowhere/,
    );
    expect(await refusal(() => pin(display.id, 1))).toMatch(/is not assigned/);
    expect(await refusal(() => unpin(display.id))).toMatch(/is not assigned/);
    expect(await updateRowOf(display.id)).toBeNull();

    await assign(display.id, product, 'pilot');
    // Release 5 is recorded, but of the other product.
    expect(await refusal(() => pin(display.id, 5))).toMatch(/no release .*\/5 is recorded/);
    await pin(display.id, 1);
    // A pinned display cannot move to another product until it is unpinned.
    expect(await refusal(() => assign(display.id, other, 'pilot'))).toMatch(/display-unpin/);
    expect(await updateRowOf(display.id)).toMatchObject({ product, pinned_sequence: 1 });

    const actions = async (id: string) =>
      (await auditsOf(id)).map((row) => (row as { action: string }).action);
    expect(await actions(display.id)).toEqual([
      'display.create',
      'player_update.assign',
      'player_update.pin',
    ]);
    expect((await actions(deleted.id)).filter((a) => a.startsWith('player_update.'))).toEqual([]);
  });

  it('shows its rows in GET /api/audit to an Admin only, never to an Editor or a Viewer', async () => {
    const product = newProduct();
    await publish(product, 1);
    await move(product, 'pilot', 1, { firstChannel: true });
    const display = await createDisplay(owner, org, 'Audience screen');
    await assign(display.id, product, 'pilot');
    const seen = async (role: Role, filter: string) =>
      (await auditEvents(await signIn(t, await addMember(org, role)), filter))
        .filter((e) => e.objectId === display.id)
        .map((e) => e.action);
    // The unfiltered read shows the display's own row to every role, so an empty list is the filter.
    expect(await seen('admin', '')).toEqual(['player_update.assign', 'display.create']);
    expect(await seen('editor', '')).toEqual(['display.create']);
    expect(await seen('viewer', '')).toEqual(['display.create']);
    expect(await seen('admin', '&category=player_update')).toEqual(['player_update.assign']);
    expect(await seen('editor', '&category=player_update')).toEqual([]);
    expect(await seen('viewer', '&category=player_update')).toEqual([]);
  });
});

describe('player-update and GET /player/update, end to end (UPD-01, UPD-05)', () => {
  const ask = async (player: PairedPlayer): Promise<Response> =>
    fetch(`${t.url}${PLAYER_UPDATE_PATH}`, { headers: player.headers });
  const offered = async (player: PairedPlayer) => {
    const response = await ask(player);
    expect(response.status).toBe(200);
    return PlayerUpdatePointerSchema.parse(await response.json()).target?.sequence;
  };
  const paired = async (name: string) => {
    const display = await createDisplay(owner, org, name);
    return { id: display.id, player: await pairPlayer(t, owner, display.id) };
  };

  it('a channel move reaches the displays that follow it, not a pinned one or an unassigned one', async () => {
    const product = newProduct();
    await publish(product, 1);
    await publish(product, 2);
    await move(product, 'pilot', 1, { firstChannel: true });
    const a = await paired('Follows the channel');
    const b = await paired('Pinned to 1');
    const c = await paired('Never assigned');
    await assign(a.id, product, 'pilot');
    await assign(b.id, product, 'pilot');
    await pin(b.id, 1);
    expect(await offered(a.player)).toBe(1);

    expect(await refusal(() => move(product, 'pilot', 2))).toContain('--first-channel');
    expect(await offered(a.player)).toBe(1);
    await move(product, 'pilot', 2, { firstChannel: true });
    expect(await offered(a.player)).toBe(2);
    expect(await offered(b.player)).toBe(1);
    expect((await ask(c.player)).status).toBe(404);
  });
});

describe('player-update, the command line', () => {
  const run = (args: readonly string[], env: Record<string, string> = {}) =>
    promisify(execFile)(
      join(repoRoot, 'node_modules', '.bin', 'tsx'),
      ['scripts/player-update.ts', ...args],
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

  it('refuses the first release without writing and prints the confirmation when retried with --first-channel', async () => {
    const product = newProduct();
    await publish(product, 1);
    const args = [
      'channel-move',
      '--product',
      product,
      '--channel',
      'pilot',
      '--sequence',
      '1',
      '--executed-by',
      STAFF,
    ];
    const refused = await run(args);
    expect(refused.code).toBe(1);
    expect(refused.stderr.trim()).toBe(
      `refused: no other channel offers release ${product}/1 in this environment. Every unpinned screen on pilot will take it at its next check. Move a small channel first. Add --first-channel to confirm this first offer.`,
    );
    expect(refused.stdout).toBe('');
    expect(await channelOf(product, 'pilot')).toBeNull();
    expect(await auditsOf(`${product}/pilot`)).toEqual([]);

    const confirmed = await run([...args, '--first-channel']);
    expect(confirmed.code).toBe(0);
    expect(confirmed.stdout.trim()).toBe(
      `Channel ${product}/pilot offers release 1, key set version 1 (a new channel). Confirmed with --first-channel.`,
    );
    expect(await channelOf(product, 'pilot')).toEqual({ sequence: 1, keyset_version: 1 });
    expect(await auditsOf(`${product}/pilot`)).toHaveLength(1);
  });

  it('runs a command, refuses a wrong argument before it connects, and refuses a login other than the migrator', async () => {
    const product = newProduct();
    const published = await run([
      'release-publish',
      '--product',
      product,
      '--sequence',
      '3',
      '--manifest-sha256',
      SHA('c'),
      '--keyset-version',
      '1',
      '--executed-by',
      STAFF,
    ]);
    expect(published).toMatchObject({ code: 0, stdout: `Release ${product}/3 recorded.\n` });

    const wrong = await run([
      'display-pin',
      '--display',
      'not-a-uuid',
      '--sequence',
      '1',
      '--executed-by',
      STAFF,
    ]);
    expect(wrong.code).toBe(2);
    expect(wrong.stderr).toMatch(/--display must be a lower-case UUID/);

    const runtime = await run(
      [
        'channel-move',
        '--product',
        product,
        '--channel',
        'pilot',
        '--none',
        '--executed-by',
        STAFF,
      ],
      { DATABASE_MIGRATOR_URL: process.env['TEST_DATABASE_URL'] ?? '' },
    );
    expect(runtime.code).toBe(1);
    expect(runtime.stderr).toMatch(/must log in and act as role tinnox_migrator/);
    expect(await channelOf(product, 'pilot')).toBeNull();
  });
});

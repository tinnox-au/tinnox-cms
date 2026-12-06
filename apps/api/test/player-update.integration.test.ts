/**
 * `GET /player/update`: which release a Linux device should run (docs/linux-player-update-design.md
 * section 14.3; UPD-01, UPD-05). No route writes the release, channel and assignment tables, so
 * they are arranged here as TINNOX's staff tool writes them (14.2): releases and channels as
 * tinnox_definer, an assignment as the migrator inside the display's organisation. Each test uses
 * a product of its own, so the shared database's rows of other runs never meet it.
 *
 * The device's reader (apps/player-supervisor/src/update/pointer.ts) is outside the boundary of
 * these tests (IMPORT_LAYERS in eslint.config.js), so its rules are checked here by hand: 200
 * with exactly PlayerUpdatePointerSchema, `application/json`, `no-store`, no `Age`, a `Date` in
 * IMF-fixdate; 401 refused; 404 not offered.
 */
import { randomUUID } from 'node:crypto';
import { PLAYER_UPDATE_PATH, PlayerUpdatePointerSchema } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  createDisplay,
  createOrg,
  pairPlayer,
  PLAYER_ORIGIN,
  signIn,
  startTestApp,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const SHA = (c: string) => c.repeat(64);

let t: TestApp;
let orgA: TestOrg;
let orgB: TestOrg;
let operatorA: Operator;
let operatorB: Operator;

beforeAll(async () => {
  t = await startTestApp();
  orgA = await createOrg('Updates A');
  orgB = await createOrg('Updates B');
  operatorA = await signIn(t, orgA);
  operatorB = await signIn(t, orgB);
});
afterAll(async () => {
  await t.close();
});

/** A product no other test or run uses. */
const newProduct = () => `t-${randomUUID().slice(0, 8)}`;

/** As the staff tool's release-publish and channel-move: tinnox_definer, no organisation. */
async function asStaff(text: string, values: readonly unknown[]): Promise<void> {
  await asMigratorIn(orgA.orgId, async (client) => {
    await client.query('SET LOCAL ROLE tinnox_definer');
    await client.query(text, [...values]);
  });
}

const publish = (product: string, sequence: number, sha: string, keysetVersion = 1) =>
  asStaff(
    `INSERT INTO player_release (product, sequence, manifest_sha256, keyset_version)
     VALUES ($1, $2, $3, $4)`,
    [product, sequence, sha, keysetVersion],
  );

const moveChannel = (product: string, name: string, sequence: number | null, keysetVersion = 1) =>
  asStaff(
    `INSERT INTO player_channel (product, name, sequence, keyset_version) VALUES ($1, $2, $3, $4)
     ON CONFLICT (product, name) DO UPDATE SET sequence = $3, keyset_version = $4`,
    [product, name, sequence, keysetVersion],
  );

/** As display-assign and display-pin: the migrator, inside the display's organisation. */
const assign = (
  org: TestOrg,
  displayId: string,
  product: string,
  channel: string,
  pinnedSequence: number | null = null,
) =>
  asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO display_update (display_id, org_id, product, channel, pinned_sequence)
       VALUES ($1, $2, $3, $4, $5)`,
      [displayId, org.orgId, product, channel, pinnedSequence],
    ),
  );

async function pairedDisplay(
  operator: Operator,
  org: TestOrg,
  name: string,
): Promise<{ id: string; player: PairedPlayer }> {
  const display = await createDisplay(operator, org, name);
  return { id: display.id, player: await pairPlayer(t, operator, display.id) };
}

const ask = (player: PairedPlayer, headers: Record<string, string> = {}) =>
  fetch(`${t.url}${PLAYER_UPDATE_PATH}`, { headers: { ...player.headers, ...headers } });

/** The pointer of a 200, read as strictly as the device reads it. */
async function pointerOf(response: Response) {
  expect(response.status).toBe(200);
  return PlayerUpdatePointerSchema.parse(await response.json());
}

describe('GET /player/update', () => {
  it('answers 404 to a display staff never assigned (UPD-01)', async () => {
    const display = await pairedDisplay(operatorA, orgA, 'unassigned');
    const response = await ask(display.player);
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('not_found');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers a null target to a display whose channel offers no release, with its key set version', async () => {
    const product = newProduct();
    await moveChannel(product, 'held', null, 4);
    const display = await pairedDisplay(operatorA, orgA, 'held');
    await assign(orgA, display.id, product, 'held');
    expect(await pointerOf(await ask(display.player))).toEqual({
      product,
      target: null,
      keysetVersion: 4,
    });
  });

  it('offers what the channel offers, follows it when it moves, and offers nothing to an unassigned display of the same organisation (UPD-01)', async () => {
    const product = newProduct();
    await publish(product, 12, SHA('a'));
    await publish(product, 13, SHA('b'));
    await moveChannel(product, 'pilot', 12);
    const assigned = await pairedDisplay(operatorA, orgA, 'follows pilot');
    const other = await pairedDisplay(operatorA, orgA, 'not assigned');
    await assign(orgA, assigned.id, product, 'pilot');
    expect(await pointerOf(await ask(assigned.player))).toEqual({
      product,
      target: { sequence: 12, manifestSha256: SHA('a') },
      keysetVersion: 1,
    });
    await moveChannel(product, 'pilot', 13);
    expect(await pointerOf(await ask(assigned.player))).toEqual({
      product,
      target: { sequence: 13, manifestSha256: SHA('b') },
      keysetVersion: 1,
    });
    expect((await ask(other.player)).status).toBe(404);
  });

  it('keeps a pinned display on its pin when the channel moves (UPD-05)', async () => {
    const product = newProduct();
    await publish(product, 12, SHA('a'));
    await publish(product, 13, SHA('b'));
    await moveChannel(product, 'stable', 12);
    const pinned = await pairedDisplay(operatorA, orgA, 'pinned');
    await assign(orgA, pinned.id, product, 'stable', 12);
    await moveChannel(product, 'stable', 13);
    expect(await pointerOf(await ask(pinned.player))).toEqual({
      product,
      target: { sequence: 12, manifestSha256: SHA('a') },
      keysetVersion: 1,
    });
  });

  it("answers the higher of the channel's and the release's key set version", async () => {
    const product = newProduct();
    await publish(product, 5, SHA('c'), 3);
    await moveChannel(product, 'low', 5, 2);
    await moveChannel(product, 'high', 5, 7);
    const low = await pairedDisplay(operatorA, orgA, 'channel below release');
    const high = await pairedDisplay(operatorA, orgA, 'channel above release');
    await assign(orgA, low.id, product, 'low');
    await assign(orgA, high.id, product, 'high');
    expect((await pointerOf(await ask(low.player))).keysetVersion).toBe(3);
    expect((await pointerOf(await ask(high.player))).keysetVersion).toBe(7);
  });

  it('refuses a revoked and an unknown token alike with 401 device_revoked', async () => {
    const product = newProduct();
    await moveChannel(product, 'held', null);
    const display = await pairedDisplay(operatorA, orgA, 'revoked');
    await assign(orgA, display.id, product, 'held');
    expect((await ask(display.player)).status).toBe(200);
    const revoke = await operatorA.fetch(`/api/displays/${display.id}/revoke-player`, {
      method: 'POST',
    });
    expect(revoke.status).toBe(200);
    const unknown = await fetch(`${t.url}${PLAYER_UPDATE_PATH}`, {
      headers: { authorization: `Bearer ${'z'.repeat(43)}` },
    });
    for (const response of [await ask(display.player), unknown]) {
      expect(response.status).toBe(401);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'device_revoked',
      );
    }
  });

  // The route reads by the credential's own display id, so no case here can fail without row-level
  // security on display_update: this one shows the route answers per display, not per channel.
  // The table's isolation is proved by packages/db/test/migration-0018.integration.test.ts ("is
  // read only inside its own organisation"), its entry in packages/db/test/rls.integration.test.ts
  // and the rows tests/integration/cross-org.test.ts seeds for it.
  it("answers from the credential's own display only: a display of A is not offered the assignment of B's display", async () => {
    const product = newProduct();
    await publish(product, 9, SHA('d'));
    await moveChannel(product, 'pilot', 9);
    const inB = await pairedDisplay(operatorB, orgB, 'assigned in B');
    const inA = await pairedDisplay(operatorA, orgA, 'unassigned in A');
    await assign(orgB, inB.id, product, 'pilot');
    expect((await pointerOf(await ask(inB.player))).target).toEqual({
      sequence: 9,
      manifestSha256: SHA('d'),
    });
    // A's display has no row of its own, so it is offered nothing while B's row exists.
    expect((await ask(inA.player)).status).toBe(404);
  });

  it('answers with the headers the device takes its trusted time from, also with no Origin header (14.3)', async () => {
    const product = newProduct();
    await moveChannel(product, 'held', null);
    const display = await pairedDisplay(operatorA, orgA, 'headers');
    await assign(orgA, display.id, product, 'held');
    // fetch sends no Origin on a same-origin GET from Node: the supervisor's request.
    const noOrigin = await ask(display.player);
    const fromPlayer = await ask(display.player, { origin: PLAYER_ORIGIN });
    for (const response of [noOrigin, fromPlayer]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/^application\/json\s*(;|$)/i);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('age')).toBeNull();
      const date = response.headers.get('date') ?? '';
      expect(date).toMatch(
        /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/,
      );
      expect(new Date(Date.parse(date)).toUTCString()).toBe(date);
      await pointerOf(response);
    }
    expect(noOrigin.headers.get('access-control-allow-origin')).toBeNull();
    expect(fromPlayer.headers.get('access-control-allow-origin')).toBe(PLAYER_ORIGIN);
  });
});

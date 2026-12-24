/**
 * The screen limit at the pairing claim (docs/licence-phase-1-build-spec.md sections 6.2 and
 * 6.5; ENT-03 of its section 9), through the API. Before the code is looked at, the claim finds
 * the screen under row-level security (404 first, with no row), refuses a try-out or locked
 * organisation with 409 licence_required, and refuses an active one with 409
 * licence_limit_reached when the screen uses no licence yet and the screens in use already fill
 * its licences. A screen that already uses one (a live player, or a claim no player has
 * collected) adds none, so a new player for it is never refused for the limit, over it too.
 * Each refusal commits one `pairing.claim` denied row naming its reason, uses no wrong-code
 * attempt, and leaves the code claimable. "In use" is sec.screens_in_use: live players, and
 * claims no player has collected yet, so holding players off the network does not stretch the
 * last licence. Two claims for the last licence are put in order by the 'screen_licence' lock.
 *
 * The read-only rule of the other writes is licence-gate.test.ts; the count itself is
 * packages/db/test/sec.integration.test.ts. Organisations are put in each state as TINNOX's
 * staff tool would leave them, by their licence rows written as the migrator.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  arrangeAsDefiner,
  asMigratorIn,
  auditEvents,
  createDisplay,
  createOrg,
  expectError,
  fixtureLicenceNumber,
  newPairing,
  pairPlayer,
  pollPairing,
  reachedBefore,
  signIn,
  startTestApp,
  statementHolds,
  waitForLockWaiters,
  type Operator,
  type Pairing,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** What the customer reads (spec 6.5), written out: the API's own words would test themselves. */
const SAYS = {
  tryout: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
  locked: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
  oneInUse:
    "This organisation's 1 screen licence is in use. Ask TINNOX for more, or disconnect a screen.",
  twoInUse: 'All 2 screen licences are in use. Ask TINNOX for more, or disconnect a screen.',
  threeOverOne:
    '3 screens are connected and this organisation has 1 screen licence. Ask TINNOX for more, or disconnect screens.',
  threeOverTwo:
    '3 screens are connected and this organisation has 2 screen licences. Ask TINNOX for more, or disconnect screens.',
} as const;

/** Where the race holds its first claim: at the code, after its lock and its count. */
const isClaimOfCode = (text: string): boolean => text.includes('FROM sec.pairing_claim(');

const holds = statementHolds();
let t: TestApp;

beforeAll(async () => {
  t = await startTestApp({}, 1000, { wrapPool: holds.wrapPool });
});
afterEach(() => {
  holds.disarmAll();
});
afterAll(async () => {
  await t.close();
});

function claim(operator: Operator, displayId: string, code: string): Promise<Response> {
  return operator.fetch(`/api/displays/${displayId}/claim`, { method: 'POST', json: { code } });
}

/** An active organisation with its Owner signed in and `screens` new screens. */
async function licensed(
  name: string,
  licenceScreens: number,
  screens: number,
): Promise<{ org: TestOrg; owner: Operator; displayIds: string[] }> {
  const org = await createOrg(name, { licenceScreens });
  const owner = await signIn(t, org);
  const displayIds: string[] = [];
  for (let n = 1; n <= screens; n += 1) {
    displayIds.push((await createDisplay(owner, org, `${name} ${String(n)}`)).id);
  }
  return { org, owner, displayIds };
}

/**
 * Arranging only: the organisation's licences as staff's tool leaves them, as the migrator. `void`
 * sets each end to its start, so none ever counted (try-out); `end` ends each an hour ago by the
 * database's clock (locked).
 */
async function moveLicences(org: TestOrg, to: 'void' | 'end'): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      to === 'void'
        ? 'UPDATE licence_grant SET ends_at = starts_at WHERE org_id = $1'
        : "UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1",
      [org.orgId],
    ),
  );
}

/**
 * Arranging only: one more licence of `screens` screens, counting from `from` to `to` (SQL
 * intervals from the database's now()), written as the migrator with a request reference of its
 * own (licence_grant_org_request_ref_key).
 */
async function addLicence(
  org: TestOrg,
  screens: number,
  from = '-1 day',
  to = '3000 days',
): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'custom', $3, now() + $4::interval, now() + $5::interval,
               'staff_exception', $6, 'api-test')`,
      [org.orgId, fixtureLicenceNumber(), screens, from, to, `claim-${randomUUID()}`],
    ),
  );
}

/**
 * The member's wrong codes that count against its budget, read as tinnox_definer, the role of
 * sec.pairing_claim, which alone reads and writes the counter (tinnox_app cannot).
 */
async function wrongCodesOf(member: TestOrg): Promise<number> {
  let count = -1;
  await asMigratorIn(member.orgId, async (client) => {
    await client.query('SET LOCAL ROLE tinnox_definer');
    const { rows } = await client.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM pairing_claim_failure WHERE membership_id = $1',
      [member.membershipId],
    );
    count = rows[0]?.n ?? -1;
  });
  return count;
}

/** The `pairing.claim` rows of a screen, newest first: result and detail. */
async function claimRows(
  owner: Operator,
  displayId: string,
): Promise<{ result: string; detail: Record<string, unknown> | null }[]> {
  return (await auditEvents(owner))
    .filter((row) => row.action === 'pairing.claim' && row.objectId === displayId)
    .map((row) => ({ result: row.result, detail: row.detail }));
}

/** What the player that asked for `pairing` reads: pending while no one claimed its code. */
async function statusOf(pairing: Pairing): Promise<string> {
  const answer = await pollPairing(t, pairing);
  expect(answer.status).toBe(200);
  return ((await answer.json()) as { status: string }).status;
}

/** The session's screen limit and screens in use (its `drop` is licence-parked.test.ts's). */
async function screensOf(owner: Operator): Promise<{ limit: number; inUse: number }> {
  const session = (await (await owner.fetch('/api/session')).json()) as {
    licence: { screens: { limit: number; inUse: number } };
  };
  const { limit, inUse } = session.licence.screens;
  return { limit, inUse };
}

/** The answer without its request id: what must not depend on the id. */
async function answerOf(response: Response): Promise<unknown> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  return { status: response.status, error: { ...body.error, requestId: null } };
}

/** Codes no player was given: one more than needed, in case one is a real code. */
const WRONG_CODES = ['22222222', '33333333', '44444444', '55555555', '66666666'];

describe('the screen limit at the pairing claim (licence spec 6.2)', () => {
  it.each(['tryout', 'locked'] as const)(
    '[B26.2] refuses a claim of a %s organisation with licence_required and one denied row, before the code: no wrong-code attempt is used and the code stays claimable',
    async (state) => {
      const org = await createOrg(`Licence claim, ${state}`);
      const owner = await signIn(t, org);
      const display = await createDisplay(owner, org, 'Claim screen');
      const gone = await createDisplay(owner, org, 'Deleted screen');
      await moveLicences(org, state === 'tryout' ? 'void' : 'end');
      // Deleting a screen is never refused for a licence (spec 6.1, 'always').
      expect((await owner.fetch(`/api/displays/${gone.id}`, { method: 'DELETE' })).status).toBe(
        204,
      );
      const pairing = await newPairing(t);
      const before = await wrongCodesOf(org);

      const refused = await expectError(
        await claim(owner, display.id, pairing.code),
        'licence_required',
      );
      expect(refused.message).toBe(SAYS[state]);
      expect(await claimRows(owner, display.id)).toEqual([
        { result: 'denied', detail: { reason: 'licence_required' } },
      ]);
      // A wrong code would have answered pairing_code_invalid and been counted: this one never
      // reached the code.
      expect(await wrongCodesOf(org)).toBe(before);
      expect(await statusOf(pairing)).toBe('pending');

      // The screen is looked up first: a screen never issued, another organisation's and one of
      // its own that was deleted answer 404, the same answer, with no row; the licence is never
      // named for an id the caller chose or a screen that is gone.
      const other = await createOrg(`Licence claim, ${state}, other`);
      const theirs = await createDisplay(await signIn(t, other), other, 'Their screen');
      const unknown = await claim(owner, randomUUID(), pairing.code);
      const foreign = await claim(owner, theirs.id, pairing.code);
      const deleted = await claim(owner, gone.id, pairing.code);
      expect(unknown.status).toBe(404);
      const unknownAnswer = await answerOf(unknown);
      expect(await answerOf(foreign)).toEqual(unknownAnswer);
      expect(await answerOf(deleted)).toEqual(unknownAnswer);
      expect(
        (await auditEvents(owner)).filter((row) => row.action === 'pairing.claim'),
      ).toHaveLength(1);

      // Licensed again, the same code connects the screen.
      await addLicence(org, 1000);
      const claimed = await claim(owner, display.id, pairing.code);
      expect(claimed.status).toBe(200);
      expect(await wrongCodesOf(org)).toBe(before);
    },
  );

  it('[B26.2] connects screens up to the limit and refuses the next with licence_limit_reached, a denied row and a message that names the limit', async () => {
    const { owner, displayIds } = await licensed('Licence claim, one screen', 1, 3);
    const [first = '', second = '', gone = ''] = displayIds;
    expect((await owner.fetch(`/api/displays/${gone}`, { method: 'DELETE' })).status).toBe(204);
    await pairPlayer(t, owner, first);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });

    const pairing = await newPairing(t);
    const refused = await expectError(
      await claim(owner, second, pairing.code),
      'licence_limit_reached',
    );
    expect(refused.message).toBe(SAYS.oneInUse);
    expect(await claimRows(owner, second)).toEqual([
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
    ]);
    expect(await statusOf(pairing)).toBe('pending');
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });

    // At the limit a screen never issued, and one that was deleted, are still not found, the
    // same answer, with no row.
    const neverIssued = randomUUID();
    const unknown = await answerOf(await claim(owner, neverIssued, pairing.code));
    expect(unknown).toMatchObject({ status: 404, error: { code: 'not_found' } });
    expect(await answerOf(await claim(owner, gone, pairing.code))).toEqual(unknown);
    expect(await claimRows(owner, neverIssued)).toEqual([]);
    expect(await claimRows(owner, gone)).toEqual([]);

    // A screen disconnected, the same code connects the other one.
    const revoked = await owner.fetch(`/api/displays/${first}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    expect((await claim(owner, second, pairing.code)).status).toBe(200);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });
  });

  it('[B26.2] counts a claim no player has collected: the last licence is not passed by holding players off the network', async () => {
    const { owner, displayIds } = await licensed('Licence claim, uncollected', 1, 2);
    const [first = '', second = ''] = displayIds;
    // Claimed, and its player never collects its credential.
    const held = await newPairing(t);
    expect((await claim(owner, first, held.code)).status).toBe(200);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });

    const next = await newPairing(t);
    await expectError(await claim(owner, second, next.code), 'licence_limit_reached');
    expect(await claimRows(owner, second)).toEqual([
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
    ]);

    // The same screen claimed again before its player collected is not counted against itself:
    // the newer claim passes and cancels the older one, as any second claim of a screen does.
    const again = await newPairing(t);
    expect((await claim(owner, first, again.code)).status).toBe(200);
    expect((await claimRows(owner, first))[0]).toEqual({
      result: 'success',
      detail: { pairingId: again.pairingId, cancelledPairingIds: [held.pairingId] },
    });
    expect(await statusOf(held)).toBe('expired');
    expect(await statusOf(next)).toBe('pending');
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });
  });

  it('[B26.2] lets a new player replace a broken one at the limit: the screen is left out of its own count, and the old player is revoked as before', async () => {
    const { owner, displayIds } = await licensed('Licence claim, replacement', 1, 2);
    const [screen = '', spare = ''] = displayIds;
    const broken = await pairPlayer(t, owner, screen);
    await expectError(
      await claim(owner, spare, (await newPairing(t)).code),
      'licence_limit_reached',
    );

    const replacement = await newPairing(t);
    const claimed = await claim(owner, screen, replacement.code);
    expect(claimed.status).toBe(200);
    expect(
      ((await claimed.json()) as { replacedRegistrationId: string | null }).replacedRegistrationId,
    ).toBe(broken.registrationId);
    const old = await fetch(`${t.url}/player/manifest`, { headers: broken.headers });
    await expectError(old, 'device_revoked');
    const collected = (await (await pollPairing(t, replacement)).json()) as { status: string };
    expect(collected.status).toBe('claimed');
    const revocations = (await auditEvents(owner)).filter(
      (row) => row.action === 'player.revoke' && row.objectId === broken.registrationId,
    );
    expect(revocations.map((row) => row.detail)).toEqual([
      { reason: 'replaced', displayId: screen },
    ]);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });
  });

  it('over the limit, gives a screen that already uses a licence a new player and refuses a screen that uses none, with a message that names both numbers, until enough screens are disconnected', async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, over the limit', 3, 4);
    const [screen = '', second = '', third = '', spare = ''] = displayIds;
    const broken = await pairPlayer(t, owner, screen);
    await pairPlayer(t, owner, second);
    // Claimed, and its player never collects its credential: it uses a licence all the same.
    const held = await newPairing(t);
    expect((await claim(owner, third, held.code)).status).toBe(200);
    // Staff end the licence of three screens and grant one of one (spec section 9: "37 of 20").
    await moveLicences(org, 'end');
    await addLicence(org, 1);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 3 });

    // A screen that uses no licence: the three in use already pass the one licence.
    const pairing = await newPairing(t);
    const refused = await expectError(
      await claim(owner, spare, pairing.code),
      'licence_limit_reached',
    );
    expect(refused.message).toBe(SAYS.threeOverOne);
    expect(await claimRows(owner, spare)).toEqual([
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
    ]);
    expect(await statusOf(pairing)).toBe('pending');

    // A new player for a screen with a live player adds no screen (spec 6.2, "Yes, allow it"):
    // it passes and revokes the broken player, as any replacement does.
    const replacement = await newPairing(t);
    const claimed = await claim(owner, screen, replacement.code);
    expect(claimed.status).toBe(200);
    expect(
      ((await claimed.json()) as { replacedRegistrationId: string | null }).replacedRegistrationId,
    ).toBe(broken.registrationId);
    await expectError(
      await fetch(`${t.url}/player/manifest`, { headers: broken.headers }),
      'device_revoked',
    );
    expect(
      (await auditEvents(owner))
        .filter((row) => row.action === 'player.revoke' && row.objectId === broken.registrationId)
        .map((row) => row.detail),
    ).toEqual([{ reason: 'replaced', displayId: screen }]);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 3 });
    const collected = (await (await pollPairing(t, replacement)).json()) as { status: string };
    expect(collected.status).toBe('claimed');
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 3 });

    // A screen claimed again before its player collected adds none either: the newer claim
    // passes and cancels the older one.
    const again = await newPairing(t);
    expect((await claim(owner, third, again.code)).status).toBe(200);
    expect((await claimRows(owner, third))[0]).toEqual({
      result: 'success',
      detail: { pairingId: again.pairingId, cancelledPairingIds: [held.pairingId] },
    });
    expect(await statusOf(held)).toBe('expired');
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 3 });

    // With two licences of one screen the message names the licences in the plural.
    await addLicence(org, 1);
    expect(
      (await expectError(await claim(owner, spare, pairing.code), 'licence_limit_reached')).message,
    ).toBe(SAYS.threeOverTwo);

    // One screen disconnected, the organisation is at its limit, and the words are the limit's.
    const revoked = await owner.fetch(`/api/displays/${second}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    expect(await screensOf(owner)).toEqual({ limit: 2, inUse: 2 });
    expect(
      (await expectError(await claim(owner, spare, pairing.code), 'licence_limit_reached')).message,
    ).toBe(SAYS.twoInUse);
    expect(await claimRows(owner, spare)).toEqual([
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
    ]);

    // Another one disconnected, the same code connects the spare screen.
    const cancelled = await owner.fetch(`/api/displays/${third}/revoke-player`, {
      method: 'POST',
    });
    expect(cancelled.status).toBe(200);
    expect((await claim(owner, spare, pairing.code)).status).toBe(200);
    expect(await screensOf(owner)).toEqual({ limit: 2, inUse: 2 });
  });

  it('adds up the licences that count: two licences of one screen connect two screens, and the message names both', async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, two licences', 1, 3);
    await addLicence(org, 1);
    const [first = '', second = '', third = ''] = displayIds;
    await pairPlayer(t, owner, first);
    await pairPlayer(t, owner, second);
    const refused = await expectError(
      await claim(owner, third, (await newPairing(t)).code),
      'licence_limit_reached',
    );
    expect(refused.message).toBe(SAYS.twoInUse);
    expect(await screensOf(owner)).toEqual({ limit: 2, inUse: 2 });
  });

  it('uses no wrong-code attempt for a claim refused at the limit', async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, attempts', 1, 2);
    const [screen = '', spare = ''] = displayIds;
    await pairPlayer(t, owner, screen);
    const real = await newPairing(t);
    // Four wrong codes for the paired screen, which its own count leaves out, so each reaches
    // the code and is counted: one short of the five that lock the member out.
    for (const code of WRONG_CODES.filter((wrong) => wrong !== real.code).slice(0, 4)) {
      await expectError(await claim(owner, screen, code), 'pairing_code_invalid');
    }
    expect(await wrongCodesOf(org)).toBe(4);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expectError(await claim(owner, spare, real.code), 'licence_limit_reached');
    }
    expect(await wrongCodesOf(org)).toBe(4);
    // Had any refusal counted, this claim would be the member's sixth attempt or later, and
    // would answer 429 pairing_locked.
    const revoked = await owner.fetch(`/api/displays/${screen}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    expect((await claim(owner, spare, real.code)).status).toBe(200);
    expect(await wrongCodesOf(org)).toBe(4);
  });

  it("[B26.2] puts two claims for the last licence in order: the second waits for the first one's screen_licence lock, counts it, and is refused", async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, race', 2, 3);
    const [paired = '', mine = '', theirs = ''] = displayIds;
    await pairPlayer(t, owner, paired);
    // Another member and other screens: the two claims share neither of the locks
    // sec.pairing_claim takes (per member, per screen), so only 'screen_licence' can hold one up.
    const colleague = await signIn(t, await addMember(org, 'editor'));
    const [first, second] = [await newPairing(t), await newPairing(t)];

    // The first is held at its code: after its lock and its count, before it claims.
    const held = holds.hold(isClaimOfCode);
    const one = claim(owner, mine, first.code);
    const holder = await reachedBefore(held, one, 'the first claim');
    const two = claim(colleague, theirs, second.code);
    let waiters: readonly number[] | undefined;
    let notWaited: unknown;
    try {
      waiters = await waitForLockWaiters(
        t.testSql('reads which backends wait for the first claim, as a test of the lock'),
        holder,
        1,
        "the second claim never waited for the first one's screen_licence lock",
        { locktype: 'advisory', waiter: two },
      );
    } catch (error) {
      notWaited = error;
    } finally {
      held.release();
    }
    const [won, lost] = await Promise.all([one, two]);
    // Reported once both are answered, so a failure leaves no request open behind it.
    if (waiters === undefined) throw notWaited;
    expect(waiters).toHaveLength(1);
    expect(won.status).toBe(200);
    const refused = await expectError(lost, 'licence_limit_reached');
    expect(refused.message).toBe(SAYS.twoInUse);
    expect(await claimRows(owner, theirs)).toEqual([
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
    ]);
    expect(await statusOf(second)).toBe('pending');
    expect(await screensOf(owner)).toEqual({ limit: 2, inUse: 2 });
  });

  it('puts a new player for a screen at the limit and a claim of a new screen in order: the new player passes, the new screen waits for its lock and is refused', async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, replacement race', 2, 3);
    const [screen = '', other = '', spare = ''] = displayIds;
    const broken = await pairPlayer(t, owner, screen);
    await pairPlayer(t, owner, other);
    const colleague = await signIn(t, await addMember(org, 'editor'));
    const [replacement, next] = [await newPairing(t), await newPairing(t)];

    // The new player's claim is held at its code: after its lock and its count.
    const held = holds.hold(isClaimOfCode);
    const one = claim(owner, screen, replacement.code);
    const holder = await reachedBefore(held, one, 'the replacement claim');
    const two = claim(colleague, spare, next.code);
    let waiters: readonly number[] | undefined;
    let notWaited: unknown;
    try {
      waiters = await waitForLockWaiters(
        t.testSql('reads which backends wait for the replacement claim, as a test of the lock'),
        holder,
        1,
        "the new screen's claim never waited for the replacement's screen_licence lock",
        { locktype: 'advisory', waiter: two },
      );
    } catch (error) {
      notWaited = error;
    } finally {
      held.release();
    }
    const [replaced, lost] = await Promise.all([one, two]);
    if (waiters === undefined) throw notWaited;
    expect(waiters).toHaveLength(1);
    expect(replaced.status).toBe(200);
    expect(
      ((await replaced.json()) as { replacedRegistrationId: string | null }).replacedRegistrationId,
    ).toBe(broken.registrationId);
    const refused = await expectError(lost, 'licence_limit_reached');
    expect(refused.message).toBe(SAYS.twoInUse);
    expect(await claimRows(owner, spare)).toEqual([
      { result: 'denied', detail: { reason: 'licence_limit_reached' } },
    ]);
    expect(await statusOf(next)).toBe('pending');
    expect(await screensOf(owner)).toEqual({ limit: 2, inUse: 2 });
  });

  it('over the limit, gives a screen that uses a licence a new player also when the claim of another screen ends while it is judged', async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, another ends', 2, 2);
    const [screen = '', other = ''] = displayIds;
    await pairPlayer(t, owner, screen);
    const uncollected = await newPairing(t);
    expect((await claim(owner, other, uncollected.code)).status).toBe(200);
    await moveLicences(org, 'end');
    await addLicence(org, 1);

    // Held at its second look at the screens in use. The first counted the other screen.
    let looks = 0;
    const held = holds.hold((text) => text.includes('s_in_use(') && ++looks === 2);
    const replacement = claim(owner, screen, (await newPairing(t)).code);
    await reachedBefore(held, replacement, 'the new player');
    try {
      // The other claim ends without the claim's lock: its player polls after the expiry.
      await arrangeAsDefiner(
        "UPDATE pairing_session SET expires_at = now() - interval '5 seconds' WHERE id = $1",
        [uncollected.pairingId],
      );
      expect(await statusOf(uncollected)).toBe('expired');
    } finally {
      held.release();
    }
    expect((await replacement).status).toBe(200);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 1 });
  });

  it('over the limit, puts a revocation, a reset and a delete of the screen a new player is claimed for after the claim: each waits for its screen_licence lock, so the claim never connects a screen that uses no licence any more', async () => {
    const { org, owner, displayIds } = await licensed('Licence claim, ending race', 4, 4);
    const [revokedScreen = '', resetScreen = '', deletedScreen = '', fourth = ''] = displayIds;
    const first = await pairPlayer(t, owner, revokedScreen);
    const resetting = await pairPlayer(t, owner, resetScreen);
    const deleting = await pairPlayer(t, owner, deletedScreen);
    await pairPlayer(t, owner, fourth);
    await moveLicences(org, 'end');
    await addLicence(org, 1);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 4 });
    const colleague = await signIn(t, await addMember(org, 'editor'));

    /**
     * The claim of a new player for `screen` is held at its code, after it decided under the
     * lock that the screen uses a licence; `end` then tries to stop the screen using one, and
     * has to wait for the claim. Had it ended first, the claim would have been refused: in
     * every order one after the other the count does not go back up.
     */
    async function claimAgainst(
      screen: string,
      end: () => Promise<Response>,
    ): Promise<[Response, Response]> {
      const held = holds.hold(isClaimOfCode);
      const claiming = claim(owner, screen, (await newPairing(t)).code);
      const holder = await reachedBefore(held, claiming, 'the new player claim');
      const ending = end();
      let waiters: readonly number[] | undefined;
      let notWaited: unknown;
      try {
        waiters = await waitForLockWaiters(
          t.testSql('reads which backends wait for the new player claim, as a test of the lock'),
          holder,
          1,
          "the screen's end never waited for the claim's screen_licence lock",
          { locktype: 'advisory', waiter: ending },
        );
      } catch (error) {
        notWaited = error;
      } finally {
        held.release();
      }
      const answers = await Promise.all([claiming, ending]);
      if (waiters === undefined) throw notWaited;
      expect(waiters).toHaveLength(1);
      return answers;
    }

    // An operator ends the screen's player while its new player is claimed: the claim replaces
    // the old player first, and the revocation then cancels the new claim.
    const [replaced, revoked] = await claimAgainst(revokedScreen, () =>
      colleague.fetch(`/api/displays/${revokedScreen}/revoke-player`, { method: 'POST' }),
    );
    expect(replaced.status).toBe(200);
    expect(
      ((await replaced.json()) as { replacedRegistrationId: string | null }).replacedRegistrationId,
    ).toBe(first.registrationId);
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({ revokedRegistrationId: null, cancelledPairingCount: 1 });
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 3 });

    // The screen's own player resets itself while its new player is claimed: the claim replaces
    // it first, and the reset then finds its registration revoked already.
    const [again, reset] = await claimAgainst(resetScreen, () =>
      fetch(`${t.url}/player/registration`, { method: 'DELETE', headers: resetting.headers }),
    );
    expect(again.status).toBe(200);
    expect(
      ((await again.json()) as { replacedRegistrationId: string | null }).replacedRegistrationId,
    ).toBe(resetting.registrationId);
    expect(reset.status).toBe(204);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 3 });

    // The screen is deleted while its new player is claimed: the delete ends the screen's
    // player as a revocation does, after the claim.
    const [beforeDelete, deleted] = await claimAgainst(deletedScreen, () =>
      owner.fetch(`/api/displays/${deletedScreen}`, { method: 'DELETE' }),
    );
    expect(beforeDelete.status).toBe(200);
    expect(
      ((await beforeDelete.json()) as { replacedRegistrationId: string | null })
        .replacedRegistrationId,
    ).toBe(deleting.registrationId);
    expect(deleted.status).toBe(204);
    expect(await screensOf(owner)).toEqual({ limit: 1, inUse: 2 });
  });

  it('judges by the API clock: a licence that ends while the organisation works stops new screens then', async () => {
    const org = await createOrg('Licence claim, ending', { tryOut: true });
    await addLicence(org, 10, '-1 day', '1 hour');
    const owner = await signIn(t, org);
    const first = await createDisplay(owner, org, 'Ending first');
    const second = await createDisplay(owner, org, 'Ending second');
    expect((await claim(owner, first.id, (await newPairing(t)).code)).status).toBe(200);

    const pairing = await newPairing(t);
    t.advanceClock(2 * 60 * 60 * 1000);
    try {
      const refused = await expectError(
        await claim(owner, second.id, pairing.code),
        'licence_required',
      );
      expect(refused.message).toBe(SAYS.locked);
      expect(await claimRows(owner, second.id)).toEqual([
        { result: 'denied', detail: { reason: 'licence_required' } },
      ]);
    } finally {
      t.advanceClock(-2 * 60 * 60 * 1000);
    }
    // Back before the end, the same code connects the screen.
    expect((await claim(owner, second.id, pairing.code)).status).toBe(200);
  });
});

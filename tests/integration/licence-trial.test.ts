/**
 * Licence trials, through the API (docs/licence-trials-design.md sections 3.7, 4.2 and 4.4; slice
 * T4). A trial is a licence row with the reason `trial` (0029): it counts as any licence does,
 * and the API reads the reason only to tell the customer so:
 * - the session's `licence.trial` is true while only a trial counts, and after a trial alone
 *   ended; each listed licence says its `kind`, never its reason;
 * - after the trial, a write is refused with the trial's own sentence;
 * - at a trial's screen limit, the claim reads the trial's words;
 * - "trial 5, buy 2": a licence that follows the trial with fewer screens is announced in the
 *   session, and on its first day the 3 screens added last are parked.
 * Every licence is written as the migrator, as the staff tool writes it (scripts/lib/provision.ts
 * holds the tool's own rules, tests/integration/provision-member.test.ts its tests).
 */
import { randomUUID } from 'node:crypto';
import type { DeliveryStatusListResponse, LicenceSummary } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  createDisplay,
  createOrg,
  expectError,
  fixtureLicenceNumber,
  newPairing,
  pairPlayer,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** What the customer reads (design section 3.7), written out: the API's words would test themselves. */
const TRIAL_ENDED_SAYS =
  "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence.";
const LOCKED_SAYS =
  "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.";

const DAY = 86_400_000;

let t: TestApp;

beforeAll(async () => {
  t = await startTestApp({}, 1000);
});
afterAll(async () => {
  await t.close();
});

interface Grant {
  readonly screens: number;
  readonly reason: 'trial' | 'contract';
  /** SQL intervals from the database's now() to the start and to the end. */
  readonly from: string;
  readonly to: string;
}

/** Arranging only: the licences, written in one transaction, so `now()` is one instant for all. */
async function grant(org: TestOrg, ...grants: readonly Grant[]): Promise<void> {
  await asMigratorIn(org.orgId, async (client) => {
    for (const g of grants) {
      await client.query(
        `INSERT INTO licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
            created_by)
         VALUES ($1, $2, 'professional', $3, now() + $4::interval, now() + $5::interval, $6, $7,
                 'api-test')`,
        [
          org.orgId,
          fixtureLicenceNumber(),
          g.screens,
          g.from,
          g.to,
          g.reason,
          `trial-${randomUUID()}`,
        ],
      );
    }
  });
}

const trial = (screens: number, to = '7 days'): Grant => ({
  screens,
  reason: 'trial',
  from: '-1 hour',
  to,
});

async function json<T>(operator: Operator, path: string): Promise<T> {
  const response = await operator.fetch(path);
  expect(response.status, path).toBe(200);
  return (await response.json()) as T;
}

const licenceOf = async (operator: Operator): Promise<LicenceSummary> =>
  (await json<{ licence: LicenceSummary }>(operator, '/api/session')).licence;

/** A write the read-only rule judges: adding a screen. */
const addScreen = (operator: Operator, org: TestOrg): Promise<Response> =>
  operator.fetch('/api/displays', {
    method: 'POST',
    json: {
      siteId: org.siteId,
      name: `Trial gate ${randomUUID().slice(0, 8)}`,
      canvas: { width: 640, height: 360 },
    },
  });

async function trialOrg(label: string, ...grants: readonly Grant[]) {
  const org = await createOrg(`${label} ${randomUUID().slice(0, 8)}`, { tryOut: true });
  await grant(org, ...grants);
  return { org, owner: await signIn(t, org) };
}

describe('licence trials, through the API', () => {
  it('[B26.7] the session marks a trial as a trial while it alone counts, and each licence by its kind; a licence beside it is not a trial', async () => {
    const { org, owner } = await trialOrg('Trial session', trial(3));
    const during = await licenceOf(owner);
    expect(during).toMatchObject({ state: 'active', trial: true, screens: { limit: 3 } });
    expect(during.licences.map((item) => item.kind)).toEqual(['trial']);
    // The reason itself never reaches the session.
    expect(JSON.stringify(during)).not.toMatch(/reason|contract/);

    // Staff start a licence early: the two add up, and the organisation reads a licence's words.
    await grant(org, { screens: 2, reason: 'contract', from: '-1 minute', to: '365 days' });
    const together = await licenceOf(owner);
    expect(together).toMatchObject({ state: 'active', trial: false, screens: { limit: 5 } });
    expect(together.licences.map((item) => item.kind).sort()).toEqual(['licence', 'trial']);
  });

  it('[B26.7] after a trial alone, the organisation is locked and a write is refused with the trial sentence; after a licence, with the licence one', async () => {
    const { org, owner } = await trialOrg('Trial ended', trial(3, '2 days'));
    const response = () => addScreen(owner, org);
    t.advanceClock(3 * DAY);
    try {
      expect(await licenceOf(owner)).toMatchObject({ state: 'locked', trial: true });
      expect((await expectError(await response(), 'licence_required')).message).toBe(
        TRIAL_ENDED_SAYS,
      );
    } finally {
      t.advanceClock(-3 * DAY);
    }

    // A trial followed by a licence that has ended too: the licence's words.
    const { org: laterOrg, owner: later } = await trialOrg(
      'Licence ended after trial',
      { screens: 2, reason: 'trial', from: '-40 days', to: '-20 days' },
      { screens: 2, reason: 'contract', from: '-20 days', to: '-1 hour' },
    );
    expect(await licenceOf(later)).toMatchObject({ state: 'locked', trial: false });
    const refused = await addScreen(later, laterOrg);
    expect((await expectError(refused, 'licence_required')).message).toBe(LOCKED_SAYS);
  });

  it("refuses the claim at a trial's screen limit with the trial's words", async () => {
    const { org, owner } = await trialOrg('Trial claim', trial(1));
    await pairPlayer(t, owner, (await createDisplay(owner, org, 'Trial first')).id);
    const second = await createDisplay(owner, org, 'Trial second');
    const pairing = await newPairing(t);
    const refused = await owner.fetch(`/api/displays/${second.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    expect((await expectError(refused, 'licence_limit_reached')).message).toBe(
      "This trial's 1 screen is in use. Ask TINNOX for a licence, or disconnect a screen.",
    );
  });

  it("trial 5, buy 2: the session announces the drop, and on the licence's first day the 3 screens added last are parked", async () => {
    const { org, owner } = await trialOrg('Trial five buy two', trial(5, '3 days'), {
      screens: 2,
      reason: 'contract',
      from: '3 days',
      to: '365 days',
    });
    const ids: string[] = [];
    for (let n = 1; n <= 5; n += 1) {
      const display = await createDisplay(owner, org, `Trial screen ${String(n)}`);
      ids.push(display.id);
      await pairPlayer(t, owner, display.id);
    }
    const during = await licenceOf(owner);
    expect(during).toMatchObject({ state: 'active', trial: true });
    expect(during.screens).toMatchObject({ limit: 5, inUse: 5, drop: { limit: 2 } });
    const trialEnd = during.licences.find((item) => item.kind === 'trial')?.endsAt;
    expect(during.screens.drop?.at).toBe(trialEnd);

    t.advanceClock(4 * DAY);
    try {
      const after = await licenceOf(owner);
      expect(after).toMatchObject({ state: 'active', trial: false, screens: { limit: 2 } });
      const { items } = await json<DeliveryStatusListResponse>(owner, '/api/displays/status');
      expect(items.filter((view) => view.parked).map((view) => view.displayId)).toEqual(
        ids.slice(2),
      );
    } finally {
      t.advanceClock(-4 * DAY);
    }
  });
});

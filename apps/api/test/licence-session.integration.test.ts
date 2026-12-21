/**
 * The licence summary of `GET /api/session` (docs/licence-phase-1-build-spec.md section 6.4;
 * apps/api/src/licence.ts): read through the API as each role, from rows the migrator arranges
 * inside the organisation, under the API's clock. The state is worked out over every row, the
 * list holds the newest 50, the screens in use come from sec.screens_in_use, and nothing of
 * another organisation or of the staff columns reaches the answer.
 */
import { randomUUID } from 'node:crypto';
import {
  LICENCE_SUMMARY_MAX,
  ROLES,
  SessionResponseSchema,
  type LicencePlan,
  type LicenceReason,
  type LicenceSummary,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_LICENCE_SCREENS,
  addMember,
  asMigratorIn,
  createDisplay,
  createOrg,
  fixtureLicenceNumber,
  pairPlayer,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MINUTE = 60_000;
const DAY = 86_400_000;

let t: TestApp;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.close();
});

interface Arranged {
  readonly number: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly screens?: number;
  readonly plan?: LicencePlan;
  readonly reason?: LicenceReason;
  readonly requestRef?: string;
  readonly createdBy?: string;
}

/** A licence from `from` to `to`, in milliseconds from `base`, with a number of its own. */
const licence = (base: number, from: number, to: number, o: Partial<Arranged> = {}): Arranged => ({
  number: fixtureLicenceNumber(),
  startsAt: new Date(base + from),
  endsAt: new Date(base + to),
  ...o,
});

/**
 * Arranging only: writes the licences as the migrator inside the organisation, as staff's tool
 * would (no audit row: arranged data, as createOrg's own licence). Every CHECK of 0026 holds:
 * the end is not before the start, the term is at most 3,660 days, the request reference is
 * unique in the organisation.
 */
async function arrange(org: TestOrg, licences: readonly Arranged[]): Promise<void> {
  await asMigratorIn(org.orgId, async (client) => {
    for (const l of licences) {
      await client.query(
        `INSERT INTO licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          org.orgId,
          l.number,
          l.plan ?? 'professional',
          l.screens ?? 10,
          l.startsAt,
          l.endsAt,
          l.reason ?? 'contract',
          l.requestRef ?? `api-test-${randomUUID()}`,
          l.createdBy ?? 'api-test',
        ],
      );
    }
  });
}

async function sessionText(operator: Operator): Promise<string> {
  const response = await operator.fetch('/api/session');
  expect(response.status).toBe(200);
  return response.text();
}

async function licenceOf(operator: Operator): Promise<LicenceSummary> {
  const session = SessionResponseSchema.parse(JSON.parse(await sessionText(operator)));
  if (!session.authenticated) throw new Error('the session answered signed out');
  return session.licence;
}

const iso = (at: Date): string => at.toISOString();

describe('GET /api/session: the licence summary', () => {
  it('says active for a licensed organisation, with its one current licence', async () => {
    const org = await createOrg('Licence summary, active');
    const response = await (await signIn(t, org)).fetch('/api/session');
    const session = SessionResponseSchema.parse(await response.json());
    if (!session.authenticated) throw new Error('signed out');
    const { licence: summary } = session;
    expect(summary).toMatchObject({
      state: 'active',
      screens: { limit: FIXTURE_LICENCE_SCREENS, inUse: 0, drop: null },
      lockedSince: null,
    });
    expect(summary.licences).toHaveLength(1);
    const [only] = summary.licences;
    expect(only).toMatchObject({ plan: 'custom', screens: FIXTURE_LICENCE_SCREENS });
    expect(only?.status).toBe('current');
    // The cover ends where the one licence ends.
    expect(summary.activeUntil).toBe(only?.endsAt);
    expect(Date.parse(summary.activeUntil ?? '')).toBeGreaterThan(Date.now() + 2_900 * DAY);
  });

  it('says tryout with no licence', async () => {
    const org = await createOrg('Licence summary, try-out', { tryOut: true });
    expect(await licenceOf(await signIn(t, org))).toEqual({
      state: 'tryout',
      screens: { limit: 0, inUse: 0, drop: null },
      activeUntil: null,
      lockedSince: null,
      trial: false,
      licences: [],
    });
  });

  it('says locked since the last end, and lists an upcoming and a void licence with their statuses', async () => {
    const org = await createOrg('Licence summary, locked', { tryOut: true });
    const now = Date.now();
    const ended = licence(now, -30 * DAY, -5 * DAY, { plan: 'essential', screens: 4 });
    const voided = licence(now, -3 * DAY, -3 * DAY);
    const upcoming = licence(now, 10 * DAY, 40 * DAY, { plan: 'custom', screens: 25 });
    await arrange(org, [ended, voided, upcoming]);
    expect(await licenceOf(await signIn(t, org))).toEqual({
      state: 'locked',
      screens: { limit: 0, inUse: 0, drop: null },
      activeUntil: null,
      lockedSince: iso(ended.endsAt),
      trial: false,
      licences: [
        {
          number: upcoming.number,
          kind: 'licence',
          plan: 'custom',
          screens: 25,
          startsAt: iso(upcoming.startsAt),
          endsAt: iso(upcoming.endsAt),
          status: 'upcoming',
        },
        {
          number: voided.number,
          kind: 'licence',
          plan: 'professional',
          screens: 10,
          startsAt: iso(voided.startsAt),
          endsAt: iso(voided.endsAt),
          status: 'void',
        },
        {
          number: ended.number,
          kind: 'licence',
          plan: 'essential',
          screens: 4,
          startsAt: iso(ended.startsAt),
          endsAt: iso(ended.endsAt),
          status: 'ended',
        },
      ],
    });
  });

  it("judges by the API's clock: moved past the end, the organisation is locked since it", async () => {
    const org = await createOrg('Licence summary, clock', { tryOut: true });
    const only = licence(Date.now(), -DAY, 5 * MINUTE);
    await arrange(org, [only]);
    const operator = await signIn(t, org);
    expect(await licenceOf(operator)).toMatchObject({
      state: 'active',
      activeUntil: iso(only.endsAt),
      lockedSince: null,
      licences: [{ number: only.number, status: 'current' }],
    });
    // The database's clock does not move: only the API's says the licence has ended.
    t.advanceClock(10 * MINUTE);
    try {
      expect(await licenceOf(operator)).toEqual({
        state: 'locked',
        screens: { limit: 0, inUse: 0, drop: null },
        activeUntil: null,
        lockedSince: iso(only.endsAt),
        trial: false,
        licences: [
          {
            number: only.number,
            kind: 'licence',
            plan: 'professional',
            screens: 10,
            startsAt: iso(only.startsAt),
            endsAt: iso(only.endsAt),
            status: 'ended',
          },
        ],
      });
    } finally {
      t.advanceClock(-10 * MINUTE);
    }
  });

  it('counts a paired screen as in use, in its own organisation only', async () => {
    const paired = await createOrg('Licence summary, paired screen');
    const other = await createOrg('Licence summary, the other organisation');
    const owner = await signIn(t, paired);
    const display = await createDisplay(owner, paired);
    await pairPlayer(t, owner, display.id);
    const own = await licenceOf(owner);
    expect(own.screens).toEqual({ limit: FIXTURE_LICENCE_SCREENS, inUse: 1, drop: null });

    const theirs = await licenceOf(await signIn(t, other));
    expect(theirs.screens).toEqual({ limit: FIXTURE_LICENCE_SCREENS, inUse: 0, drop: null });
    const ownNumbers = own.licences.map((item) => item.number);
    const theirNumbers = theirs.licences.map((item) => item.number);
    expect(ownNumbers).toHaveLength(1);
    expect(theirNumbers).toHaveLength(1);
    expect(theirNumbers).not.toContain(ownNumbers[0]);
  });

  it('lists the newest 50 and works the state out from every licence', async () => {
    const org = await createOrg('Licence summary, many licences', { tryOut: true });
    const now = Date.now();
    // The one licence that counts now started before all the others, so it is not listed.
    const counting = licence(now, -2000 * DAY, 1000 * DAY, { screens: 7 });
    const voids = Array.from({ length: LICENCE_SUMMARY_MAX + 1 }, (_, i) =>
      licence(now, -1000 * DAY + i * MINUTE, -1000 * DAY + i * MINUTE),
    );
    await arrange(org, [counting, ...voids]);
    const summary = await licenceOf(await signIn(t, org));
    expect(summary).toMatchObject({
      state: 'active',
      screens: { limit: 7, inUse: 0, drop: null },
      activeUntil: iso(counting.endsAt),
      lockedSince: null,
    });
    expect(summary.licences).toHaveLength(LICENCE_SUMMARY_MAX);
    expect(summary.licences.map((item) => item.number)).toEqual(
      [...voids]
        .reverse()
        .slice(0, LICENCE_SUMMARY_MAX)
        .map((item) => item.number),
    );
    expect(summary.licences.every((item) => item.status === 'void')).toBe(true);
  });

  it('gives every role the same licence field', async () => {
    const org = await createOrg('Licence summary, roles');
    const fields: LicenceSummary[] = [];
    for (const role of ROLES) {
      const member = role === 'owner' ? org : await addMember(org, role);
      fields.push(await licenceOf(await signIn(t, member)));
    }
    expect(fields).toHaveLength(4);
    for (const field of fields) expect(field).toEqual(fields[0]);
    expect(fields[0]?.state).toBe('active');
  });

  it('[B26.5] carries no staff column: exactly the keys of the contract', async () => {
    const org = await createOrg('Licence summary, staff columns', { tryOut: true });
    const now = Date.now();
    await arrange(org, [
      licence(now, -DAY, 30 * DAY, {
        reason: 'hardware_included',
        requestRef: 'REQ-HIDDEN-4471',
        createdBy: 'sam.hidden',
      }),
    ]);
    const text = await sessionText(await signIn(t, org));
    for (const hidden of ['hardware_included', 'REQ-HIDDEN-4471', 'sam.hidden']) {
      expect(text).not.toContain(hidden);
    }
    const summary = (JSON.parse(text) as { licence: LicenceSummary }).licence;
    expect(Object.keys(summary).sort()).toEqual([
      'activeUntil',
      'licences',
      'lockedSince',
      'screens',
      'state',
      'trial',
    ]);
    expect(Object.keys(summary.screens).sort()).toEqual(['drop', 'inUse', 'limit']);
    expect(summary.licences).toHaveLength(1);
    for (const item of summary.licences) {
      expect(Object.keys(item).sort()).toEqual([
        'endsAt',
        'kind',
        'number',
        'plan',
        'screens',
        'startsAt',
        'status',
      ]);
    }
  });

  it('answers a browser with no session as before, with no licence', async () => {
    const response = await fetch(`${t.url}/api/session`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ authenticated: false });
  });
});

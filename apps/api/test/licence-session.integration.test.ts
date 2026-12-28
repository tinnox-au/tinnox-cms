/**
 * The licence summary of `GET /api/session` (docs/licence-phase-1-build-spec.md section 6.4;
 * apps/api/src/licence.ts): read through the API as each role, from rows the migrator arranges
 * inside the organisation, under the API's clock. The state is worked out over every row, the
 * list holds the newest 50, the screens in use come from sec.screens_in_use, and nothing of
 * another organisation or of the staff columns reaches the answer. Owners and Admins, and no
 * other role, also get the licence contacts and the notices sent (docs/licence-email-phase-
 * design.md section 6.6; decision 22, points 2 and 4). Every role reads until when a payment bought
 * cover and what the next invoice buys (docs/licence-stripe-design.md sections 7.2 and 8.2), and
 * nothing else of an offer.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  LICENCE_CONTACTS_MAX,
  LICENCE_NOTICES_LISTED_MAX,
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
  offeredLicence,
  pairPlayer,
  signIn,
  startTestApp,
  stripeId,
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
  /** The offer whose invoice paid for it: then its reason is `payment`. */
  readonly offerId?: string;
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
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by,
            offer_id, stripe_invoice_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          org.orgId,
          l.number,
          l.plan ?? 'professional',
          l.screens ?? 10,
          l.startsAt,
          l.endsAt,
          l.reason ?? (l.offerId === undefined ? 'contract' : 'payment'),
          l.requestRef ?? `api-test-${randomUUID()}`,
          l.createdBy ?? 'api-test',
          l.offerId ?? null,
          l.offerId === undefined ? null : stripeId('in_'),
        ],
      );
    }
  });
}

/**
 * Arranging only: licence contacts as TINNOX's staff tool records them, confirmed or not, and,
 * with `link`, one confirmation link out (its hash, expiry and count), as the notice job leaves
 * it. Written as the migrator inside the organisation.
 */
async function arrangeContacts(
  org: TestOrg,
  contacts: readonly { email: string; confirmed: boolean; link?: boolean }[],
): Promise<void> {
  await asMigratorIn(org.orgId, async (client) => {
    for (const c of contacts) {
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO licence_contact (org_id, email, confirmed_at) VALUES ($1, $2, $3) RETURNING id',
        [org.orgId, c.email, c.confirmed ? new Date() : null],
      );
      if (c.link === true) {
        await client.query(
          `UPDATE licence_contact
           SET confirm_token_hash = $2, confirm_expires_at = $3, confirm_links = confirm_links + 1
           WHERE id = $1`,
          [rows[0]?.id, randomBytes(32), new Date(Date.now() + 14 * DAY)],
        );
      }
    }
  });
}

/** The hex and base64 forms of each contact's link hash, and its expiry: never in a session. */
async function contactColumns(org: TestOrg): Promise<string[]> {
  const found: string[] = [];
  await asMigratorIn(org.orgId, async (client) => {
    const { rows } = await client.query<{ hash: Buffer | null; expires: Date | null }>(
      'SELECT confirm_token_hash AS hash, confirm_expires_at AS expires FROM licence_contact WHERE org_id = $1',
      [org.orgId],
    );
    for (const row of rows) {
      if (row.hash !== null) found.push(row.hash.toString('hex'), row.hash.toString('base64'));
      if (row.expires !== null) found.push(row.expires.toISOString());
    }
  });
  expect(found.length).toBeGreaterThan(0);
  return found;
}

/**
 * Arranging only: a licence_notice row as the notice job leaves it, first tried at `about` (an
 * hour before it was handed over, unless given), handed over at `sentAt` or not yet (null), a
 * `parked` row closed at once with `closed`. Written as the migrator inside the organisation.
 */
async function arrangeNotice(
  org: TestOrg,
  n: {
    kind: string;
    sentAt: Date | null;
    displayId?: string | undefined;
    about?: Date;
    closed?: boolean;
  },
): Promise<void> {
  const about = n.about ?? new Date((n.sentAt ?? new Date()).getTime() - 60 * MINUTE);
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO licence_notice
         (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts, sent_at,
          recipients, closed_at)
       VALUES ($1, $2, $3, $4, $4, $4, 1, $5, $6, $7)`,
      [
        org.orgId,
        n.kind,
        n.displayId ?? null,
        about,
        n.sentAt,
        n.sentAt === null ? null : 2,
        n.closed === true ? n.sentAt : null,
      ],
    ),
  );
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
      paidUntil: null,
      payInvoice: null,
      trial: false,
      holdFrom: null,
      held: false,
      // The Owner reads them (decision 22), none recorded here.
      contacts: [],
      notices: [],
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
      paidUntil: null,
      payInvoice: null,
      trial: false,
      holdFrom: null,
      held: false,
      // The Owner reads them (decision 22), none recorded here.
      contacts: [],
      notices: [],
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
        paidUntil: null,
        payInvoice: null,
        trial: false,
        holdFrom: null,
        held: false,
        // The Owner reads them (decision 22), none recorded here.
        contacts: [],
        notices: [],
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

  it('says until when a payment bought cover and what the next invoice buys, the same for every role, and nothing of it to another organisation', async () => {
    const org = await createOrg('Licence summary, paid', { tryOut: true });
    const other = await createOrg('Licence summary, on paper');
    const { offerId } = await offeredLicence(org, { interval: 'month' });
    const answers = async () => {
      const read = new Map<string, unknown>();
      for (const role of ROLES) {
        const member = role === 'owner' ? org : await addMember(org, role);
        const { state, paidUntil, payInvoice } = await licenceOf(await signIn(t, member));
        read.set(role, { state, paidUntil, payInvoice });
      }
      return Object.fromEntries(read);
    };
    const everyRole = (answer: object) =>
      Object.fromEntries(ROLES.map((role) => [role, answer] as const));
    expect(await answers()).toEqual(
      everyRole({ state: 'tryout', paidUntil: null, payInvoice: 'month' }),
    );

    const paid = licence(Date.now(), -DAY, 5 * MINUTE, { offerId });
    await arrange(org, [paid]);
    const paidUntil = iso(paid.endsAt);
    expect(await answers()).toEqual(everyRole({ state: 'active', paidUntil, payInvoice: 'month' }));
    t.advanceClock(10 * MINUTE);
    try {
      // The cover has ended: the last day it was paid until stays.
      expect(await answers()).toEqual(
        everyRole({ state: 'locked', paidUntil, payInvoice: 'month' }),
      );
    } finally {
      t.advanceClock(-10 * MINUTE);
    }
    expect(await licenceOf(await signIn(t, other))).toMatchObject({
      state: 'active',
      paidUntil: null,
      payInvoice: null,
    });

    // A licence on paper that ends later: nothing is paid until that day, and TINNOX renews it.
    await arrange(org, [licence(Date.now(), -DAY, 30 * DAY)]);
    expect(await answers()).toEqual(
      everyRole({ state: 'active', paidUntil: null, payInvoice: null }),
    );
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

  it('[B26.8] gives Owners and Admins the licence contacts and notices sent, and Editors and Viewers neither key, by role name', async () => {
    const org = await createOrg('Licence summary, roles');
    await arrangeContacts(org, [{ email: 'licences@example.com', confirmed: true }]);
    await arrangeNotice(org, { kind: 'ending_60', sentAt: new Date(Date.now() - DAY) });
    const fields = new Map<string, LicenceSummary>();
    for (const role of ROLES) {
      const member = role === 'owner' ? org : await addMember(org, role);
      fields.set(role, await licenceOf(await signIn(t, member)));
    }
    expect([...fields.keys()].sort()).toEqual(['admin', 'editor', 'owner', 'viewer']);
    // item 3 (18 Dec): Owners and Admins, who deal with TINNOX; decision 22, point 4.
    for (const role of ['owner', 'admin']) {
      expect(fields.get(role)?.contacts, role).toEqual([
        { email: 'licences@example.com', confirmed: true },
      ]);
      expect(
        fields.get(role)?.notices?.map((n) => n.kind),
        role,
      ).toEqual(['ending_60']);
    }
    for (const role of ['editor', 'viewer']) {
      const field = fields.get(role) ?? {};
      expect(Object.keys(field), role).not.toContain('contacts');
      expect(Object.keys(field), role).not.toContain('notices');
    }
    // The rest of the field is the same for every role.
    const rest = (field: LicenceSummary | undefined) => {
      const { contacts: _c, notices: _n, ...others } = field ?? ({} as LicenceSummary);
      return others;
    };
    for (const role of ROLES)
      expect(rest(fields.get(role)), role).toEqual(rest(fields.get('owner')));
    expect(fields.get('owner')?.state).toBe('active');
  });

  it("[B26.8] lists only the notices handed over to the contacts, one line per e-mail, newest first, at most 50, and never staff's daily list", async () => {
    const org = await createOrg('Licence summary, notices sent');
    const operator = await signIn(t, org);
    const now = Date.now();
    const at = (daysAgo: number) => new Date(now - daysAgo * DAY);
    const [a, b, c] = [
      await createDisplay(operator, org, 'Notices A'),
      await createDisplay(operator, org, 'Notices B'),
      await createDisplay(operator, org, 'Notices C'),
    ];
    // One parked e-mail naming two screens (one row each, one sent_at), and a later one naming one.
    await arrangeNotice(org, { kind: 'parked', sentAt: at(10), displayId: a?.id });
    await arrangeNotice(org, { kind: 'parked', sentAt: at(10), displayId: b?.id });
    await arrangeNotice(org, { kind: 'parked', sentAt: at(9), displayId: c?.id, closed: true });
    // Staff's daily list, and a notice tried but never handed over: neither is listed.
    await arrangeNotice(org, { kind: 'unreachable', sentAt: at(8) });
    await arrangeNotice(org, { kind: 'ended', sentAt: null, about: at(7) });
    await arrangeNotice(org, { kind: 'drop', sentAt: at(11) });
    // Two e-mails of one kind handed over in the same millisecond stay two lines: only a parked
    // e-mail's rows are one e-mail.
    await arrangeNotice(org, { kind: 'drop', sentAt: at(12), about: at(13) });
    await arrangeNotice(org, { kind: 'drop', sentAt: at(12), about: at(14) });
    const summary = await licenceOf(operator);
    expect(summary.notices).toEqual([
      { kind: 'parked', sentAt: at(9).toISOString(), screens: 1 },
      { kind: 'parked', sentAt: at(10).toISOString(), screens: 2 },
      { kind: 'drop', sentAt: at(11).toISOString(), screens: 1 },
      { kind: 'drop', sentAt: at(12).toISOString(), screens: 1 },
      { kind: 'drop', sentAt: at(12).toISOString(), screens: 1 },
    ]);

    // The newest 50 e-mails, of more.
    for (let i = 0; i < LICENCE_NOTICES_LISTED_MAX; i += 1) {
      await arrangeNotice(org, { kind: 'renewed', sentAt: new Date(now - (i + 1) * MINUTE) });
    }
    const capped = (await licenceOf(operator)).notices ?? [];
    expect(capped).toHaveLength(LICENCE_NOTICES_LISTED_MAX);
    expect(capped.every((n) => n.kind === 'renewed')).toBe(true);
    expect(capped[0]?.sentAt).toBe(new Date(now - MINUTE).toISOString());
    const times = capped.map((n) => Date.parse(n.sentAt));
    expect(times).toEqual([...times].sort((x, y) => y - x));
  });

  it('[B26.8] lists every contact with whether it confirmed, ordered by address, and an empty list for none', async () => {
    const org = await createOrg('Licence summary, contacts');
    const owner = await signIn(t, org);
    expect(await licenceOf(owner)).toMatchObject({ contacts: [], notices: [] });
    await arrangeContacts(org, [
      { email: 'zed@example.com', confirmed: false, link: true },
      { email: 'amy@example.com', confirmed: true },
    ]);
    expect((await licenceOf(owner)).contacts).toEqual([
      { email: 'amy@example.com', confirmed: true },
      { email: 'zed@example.com', confirmed: false },
    ]);

    // The staff tool holds the five, not the database: a sixth row written by hand still gives
    // a session the strict schema takes, with the first five by address.
    await arrangeContacts(
      org,
      ['bea', 'cal', 'dee', 'eve'].map((name) => ({
        email: `${name}@example.com`,
        confirmed: false,
      })),
    );
    expect((await licenceOf(owner)).contacts?.map((c) => c.email)).toEqual(
      ['amy', 'bea', 'cal', 'dee', 'eve'].map((name) => `${name}@example.com`),
    );
    expect(LICENCE_CONTACTS_MAX).toBe(5);
  });

  it('[B26.5] carries no staff column: exactly the keys of the contract', async () => {
    const org = await createOrg('Licence summary, staff columns', { tryOut: true });
    const now = Date.now();
    // One on paper that has ended: while it counted, the next invoice would not renew it.
    await arrange(org, [
      licence(now, -60 * DAY, -30 * DAY, {
        reason: 'hardware_included',
        requestRef: 'REQ-HIDDEN-4471',
        createdBy: 'sam.hidden',
      }),
    ]);
    // A paid licence, its withdrawn offer and the one that follows it.
    const terms = {
      plan: 'custom',
      screens: 4871,
      interval: 'year',
      amount_cents: 7_731_900,
      bank_transfer: true,
      purchase_order: 'PO-HIDDEN-9917',
      created_by: 'kim.hidden',
    };
    const first = await offeredLicence(org, { ...terms, withdrawn_at: new Date(now - 5 * DAY) });
    const { customerId } = await offeredLicence(org, {
      ...terms,
      follows_offer_id: first.offerId,
      not_before: new Date(now + 3 * DAY),
    });
    const paid = licence(now, -DAY, 31 * DAY, { offerId: first.offerId });
    await arrange(org, [paid]);
    const operator = await signIn(t, org);
    const display = await createDisplay(operator, org, 'Hidden display 7731');
    // A contact with a link out (its hash, expiry and count) and one confirmed; a sent parked
    // notice (its screen, its instant, recipients and attempts), and staff's daily list.
    await arrangeContacts(org, [
      { email: 'linked@example.com', confirmed: false, link: true },
      { email: 'done@example.com', confirmed: true },
    ]);
    const about = new Date(now - 3 * DAY);
    await arrangeNotice(org, {
      kind: 'parked',
      sentAt: new Date(now - 2 * DAY),
      displayId: display?.id,
      about,
    });
    await arrangeNotice(org, { kind: 'unreachable', sentAt: new Date(now - DAY) });
    const text = await sessionText(operator);
    const hiddenToken = await contactColumns(org);
    await asMigratorIn(org.orgId, async (client) => {
      const { rows } = await client.query<Record<string, unknown>>('SELECT * FROM licence_offer');
      expect(rows).toHaveLength(2);
      for (const [column, value] of rows.flatMap((row) => Object.entries(row))) {
        // The interval is answered and the organisation is the session's own; a yes or a no and an
        // empty column are words the answer has elsewhere, and its keys are held below.
        if (column === 'interval' || column === 'org_id') continue;
        if (value === null || typeof value === 'boolean') continue;
        expect(text, column).not.toContain(JSON.stringify(value));
      }
      const invoices = await client.query<{ id: string }>(
        'SELECT stripe_invoice_id AS id FROM licence_grant WHERE stripe_invoice_id IS NOT NULL',
      );
      expect(invoices.rows).toHaveLength(1);
      expect(text).not.toContain(invoices.rows[0]?.id);
    });
    for (const hidden of [
      customerId,
      'payment',
      'hardware_included',
      'REQ-HIDDEN-4471',
      'sam.hidden',
      display?.id ?? 'no display',
      about.toISOString(),
      'unreachable',
      ...hiddenToken,
    ]) {
      expect(text).not.toContain(hidden);
    }
    const summary = (JSON.parse(text) as { licence: LicenceSummary }).licence;
    expect(Object.keys(summary).sort()).toEqual([
      'activeUntil',
      'contacts',
      'held',
      'holdFrom',
      'licences',
      'lockedSince',
      'notices',
      'paidUntil',
      'payInvoice',
      'screens',
      'state',
      'trial',
    ]);
    expect(summary).toMatchObject({ paidUntil: iso(paid.endsAt), payInvoice: 'year' });
    expect(summary.contacts).toHaveLength(2);
    for (const contact of summary.contacts ?? []) {
      expect(Object.keys(contact).sort()).toEqual(['confirmed', 'email']);
    }
    expect(summary.notices).toHaveLength(1);
    for (const notice of summary.notices ?? []) {
      expect(Object.keys(notice).sort()).toEqual(['kind', 'screens', 'sentAt']);
    }
    expect(Object.keys(summary.screens).sort()).toEqual(['drop', 'inUse', 'limit']);
    expect(summary.licences).toHaveLength(2);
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

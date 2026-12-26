/**
 * The staff e-mail after each emergency message sent under the licence's limits
 * (docs/licence-email-phase-design.md sections 4.3 and 7; decision 21, 2026-12-22, "Take all
 * four"), through the API on the real database with only the mailer replaced:
 * - a message that commits in try-out, while locked, or reaching a parked screen e-mails each
 *   address of LICENCE_STAFF_EMAILS once, after the commit, with why it was limited, and the
 *   organisation's alert addresses still get their own e-mail;
 * - none for a message the limits do not apply to, a refused one, a repeat by its
 *   Idempotency-Key, a clear, an empty staff list or a server with no mailer;
 * - a refused staff e-mail is logged with the ids and the error code alone.
 * The text's own rules (fixed subject, one labelled line each) are apps/api/src/emergency-mail.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  asMigratorIn,
  auditEvents,
  capturedLogs,
  createDisplay,
  createOrg,
  expectError,
  fixtureLicenceNumber,
  lockedOrg,
  pairPlayer,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const STAFF = ['staff-a@tinnox.example', 'staff-b@tinnox.example'];
const SUBJECT = 'TINNOX CMS emergency message sent under the licence limits';
const HEADING = 'Leave the building';
const DAY = 24 * 60 * 60 * 1000;

type MailMessage = TestApp['sentMail'][number];

type Target = { scope: 'all' } | { scope: 'screens'; displayIds: string[] };
const ALL: Target = { scope: 'all' };
const screens = (...displayIds: string[]): Target => ({ scope: 'screens', displayIds });

function send(
  operator: Operator,
  target: Target,
  options: { severity?: 'emergency' | 'warning'; minutes?: number; key?: string } = {},
): Promise<Response> {
  return operator.fetch('/api/emergency-messages', {
    method: 'POST',
    json: {
      severity: options.severity ?? 'emergency',
      content: { type: 'text', heading: HEADING, body: 'Use the stairs.' },
      durationMinutes: options.minutes ?? 15,
      target,
    },
    headers: { 'idempotency-key': options.key ?? randomUUID() },
  });
}

async function sent(response: Response, status = 201): Promise<string> {
  expect(response.status, await response.clone().text()).toBe(status);
  return ((await response.json()) as { message: { id: string } }).message.id;
}

/** Arranging only: a confirmed alert address of the organisation. */
async function alertAddress(org: TestOrg, email: string): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO alert_recipient (org_id, email, created_by, confirmed_at)
       VALUES ($1, $2, $3, now())`,
      [org.orgId, email, org.membershipId],
    ),
  );
}

/** Arranging only: staff end every licence and grant one of `limit` screens, so the rest park. */
async function shrinkTo(org: TestOrg, limit: number): Promise<void> {
  await asMigratorIn(org.orgId, async (client) => {
    await client.query(
      "UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1",
      [org.orgId],
    );
    await client.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', $3, now() - interval '1 day', now() + interval '3000 days',
               'contract', $4, 'api-test')`,
      [org.orgId, fixtureLicenceNumber(), limit, `staff-mail-${randomUUID()}`],
    );
  });
}

const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));

describe('the staff e-mail after a message sent under the licence limits', () => {
  let t: TestApp;
  const logs = capturedLogs();
  const refusing = new Set<string>();
  /** The text of each refusal the mailer gave, as the server's reply would quote the address. */
  const refusals: string[] = [];

  beforeAll(async () => {
    t = await startTestApp({ LICENCE_STAFF_EMAILS: STAFF.join(',') }, 1000, {
      logger: logs.logger,
      mail: {
        send(message: MailMessage) {
          if (refusing.has(message.to)) {
            const error = Object.assign(new Error(`550 mailbox ${message.to} unavailable`), {
              code: 'EENVELOPE',
            });
            refusals.push(error.message);
            return Promise.reject(error);
          }
          t.sentMail.push(message);
          return Promise.resolve();
        },
      },
    });
  });
  afterAll(async () => {
    await t.close();
  });

  const staffMailOf = (id: string): MailMessage[] =>
    t.sentMail.filter((m) => m.subject === SUBJECT && m.text.includes(`Message id: ${id}\n`));
  const mailTo = (address: string): MailMessage[] => t.sentMail.filter((m) => m.to === address);
  /** Waits for one staff e-mail per address about `id`, and for nothing more. */
  const staffMailed = async (id: string): Promise<MailMessage[]> => {
    await vi.waitFor(() => expect(staffMailOf(id)).toHaveLength(STAFF.length));
    await quiet();
    const mails = staffMailOf(id);
    expect(mails.map((m) => m.to)).toEqual(STAFF);
    return mails;
  };
  const allStaffMail = (): MailMessage[] => t.sentMail.filter((m) => m.subject === SUBJECT);

  /** An active organisation licensed for 2 screens, both in use, then cut to 1: the second parks. */
  async function parkedOrg(name: string) {
    const org = await createOrg(name, { licenceScreens: 2 });
    const owner = await signIn(t, org);
    const ids: string[] = [];
    for (const n of [1, 2]) {
      const display = await createDisplay(owner, org, `${name} ${String(n)}`);
      await pairPlayer(t, owner, display.id);
      ids.push(display.id);
    }
    await shrinkTo(org, 1);
    const [live = '', parked = ''] = ids;
    return { org, owner, live, parked };
  }

  it('[B26.8] e-mails each staff address once for try-out, locked, a named parked screen and all screens with one parked, and the alert addresses still get theirs', async () => {
    const tryOut = await createOrg('Staff mail: try-out', { tryOut: true });
    const tryOutOwner = await signIn(t, tryOut);
    await alertAddress(tryOut, 'tryout-alerts@example.com');
    const locked = await lockedOrg('Staff mail: locked', new Date(Date.now() - DAY));
    const lockedOwner = await signIn(t, locked);
    await alertAddress(locked, 'locked-alerts@example.com');
    const parked = await parkedOrg('Staff mail: parked');
    await alertAddress(parked.org, 'parked-alerts@example.com');

    const cases = [
      {
        org: tryOut,
        owner: tryOutOwner,
        id: await sent(await send(tryOutOwner, ALL, { minutes: 60 })),
        why: 'in try-out',
        screens: '0 (all screens)',
        minutes: 60,
        alerts: 'tryout-alerts@example.com',
      },
      {
        org: locked,
        owner: lockedOwner,
        id: await sent(await send(lockedOwner, ALL)),
        why: 'locked',
        screens: '0 (all screens)',
        minutes: 15,
        alerts: 'locked-alerts@example.com',
      },
      {
        org: parked.org,
        owner: parked.owner,
        id: await sent(await send(parked.owner, screens(parked.parked))),
        why: 'it reaches a parked screen',
        screens: '1',
        minutes: 15,
        alerts: 'parked-alerts@example.com',
      },
      {
        org: parked.org,
        owner: parked.owner,
        id: await sent(await send(parked.owner, ALL, { minutes: 60 })),
        why: 'it reaches a parked screen',
        screens: '2 (all screens)',
        minutes: 60,
        alerts: 'parked-alerts@example.com',
      },
    ];
    for (const c of cases) {
      const [first] = await staffMailed(c.id);
      const lines = first?.text.split('\n') ?? [];
      expect(lines).toContain(`Organisation id: ${c.org.orgId}`);
      expect(lines).toContain(`Why: ${c.why}`);
      expect(lines).toContain(`Screens: ${c.screens}`);
      // The number is the audit row's own, so the e-mail matches the records.
      const [row] = (await auditEvents(c.owner)).filter(
        (r) => r.action === 'emergency.trigger' && r.result === 'success' && r.objectId === c.id,
      );
      expect(String(row?.detail?.['screens'])).toBe(c.screens.split(' ')[0]);
      expect(lines).toContain(`Duration: ${String(c.minutes)} minutes`);
      expect(lines).toContain(`Heading: ${HEADING}`);
      expect(lines.some((line) => /^Sent: .+, Sydney time$/.test(line))).toBe(true);
      expect(lines.filter((line) => line.startsWith('Organisation: Staff mail: '))).toHaveLength(1);
      // The customer's own alert e-mail of the same message.
      await vi.waitFor(() =>
        expect(
          mailTo(c.alerts).filter((m) => m.subject.startsWith('Emergency message sent')),
        ).not.toHaveLength(0),
      );
    }
    expect(mailTo('parked-alerts@example.com')).toHaveLength(2);
  });

  it('[B26.8] sends staff nothing for an unlimited message, a refused one, a repeat by its key or a clear', async () => {
    const { owner, live } = await parkedOrg('Staff mail: none');
    const active = await createOrg('Staff mail: active, nothing parked');
    const activeOwner = await signIn(t, active);
    await createDisplay(activeOwner, active, 'Only screen');
    const before = allStaffMail().length;

    // Not limited: an active organisation's message to its licensed screens, of any kind, and
    // one to every screen while none is parked.
    await sent(await send(owner, screens(live), { severity: 'warning', minutes: 1440 }));
    await sent(await send(activeOwner, ALL, { minutes: 60 }));
    // Refused by the limits: the wrong type, too long.
    await expectError(
      await send(owner, ALL, { severity: 'warning', minutes: 15 }),
      'licence_restricted',
    );
    await expectError(await send(owner, ALL, { minutes: 240 }), 'licence_restricted');
    await quiet();
    expect(allStaffMail()).toHaveLength(before);

    // A repeat by its Idempotency-Key answers the first message and mails nothing again.
    const key = randomUUID();
    const id = await sent(await send(owner, ALL, { key }));
    await staffMailed(id);
    expect(await sent(await send(owner, ALL, { key }), 200)).toBe(id);
    // The clear mails the alert addresses (none here), never staff.
    expect(
      (await owner.fetch(`/api/emergency-messages/${id}/clear`, { method: 'POST' })).status,
    ).toBe(200);
    await quiet();
    expect(staffMailOf(id)).toHaveLength(STAFF.length);

    // The fourth in 24 hours is refused, and mails staff nothing.
    await sent(await send(owner, ALL));
    await sent(await send(owner, ALL));
    await vi.waitFor(() => expect(allStaffMail()).toHaveLength(before + 3 * STAFF.length));
    await expectError(await send(owner, ALL), 'licence_restricted');
    await quiet();
    expect(allStaffMail()).toHaveLength(before + 3 * STAFF.length);
  });

  it('logs a refused staff address by the ids and its error code alone, and still mails the rest', async () => {
    const org = await createOrg('Staff mail: refused', { tryOut: true });
    const owner = await signIn(t, org);
    await alertAddress(org, 'refused-alerts@example.com');
    logs.lines.length = 0;
    refusals.length = 0;
    refusing.add(STAFF[0] ?? '');
    let id: string;
    try {
      id = await sent(await send(owner, ALL));
      await vi.waitFor(() =>
        expect(
          logs.lines.filter((l) => l.msg === 'emergency staff e-mail was not sent'),
        ).toHaveLength(1),
      );
      await vi.waitFor(() => expect(staffMailOf(id).map((m) => m.to)).toEqual([STAFF[1]]));
    } finally {
      refusing.clear();
    }
    // The server's reply named the address; the log line does not.
    expect(refusals.some((text) => text.includes(STAFF[0] ?? '?'))).toBe(true);
    const [line] = logs.lines.filter((l) => l.msg === 'emergency staff e-mail was not sent');
    expect(line).toMatchObject({
      level: 50,
      mail: 'emergency',
      orgId: org.orgId,
      emergencyId: id,
      errorCode: 'EENVELOPE',
    });
    const everything = JSON.stringify(logs.lines);
    expect(everything).not.toContain('@');
    expect(everything).not.toContain(HEADING);
    expect(everything).not.toContain('Staff mail: refused');
    // The customer's alert e-mail went, and logged nothing.
    await vi.waitFor(() => expect(mailTo('refused-alerts@example.com')).toHaveLength(1));
    expect(logs.lines.filter((l) => /emergency trigger e-mail/.test(l.msg))).toHaveLength(0);
  });
});

describe('no staff e-mail with no staff list or no mailer', () => {
  it('sends the alert e-mail and no staff e-mail while LICENCE_STAFF_EMAILS is empty', async () => {
    const t = await startTestApp({}, 1000);
    try {
      const org = await createOrg('Staff mail: no staff list', { tryOut: true });
      const owner = await signIn(t, org);
      await alertAddress(org, 'no-staff-list@example.com');
      await sent(await send(owner, ALL));
      await vi.waitFor(() => expect(t.sentMail).toHaveLength(1));
      await quiet();
      expect(t.sentMail.map((m) => m.to)).toEqual(['no-staff-list@example.com']);
    } finally {
      await t.close();
    }
  });

  it('sends nothing, and fails nothing, on a server with no mailer', async () => {
    const t = await startTestApp({ LICENCE_STAFF_EMAILS: STAFF.join(',') }, 1000, { mail: null });
    try {
      const org = await createOrg('Staff mail: no mailer', { tryOut: true });
      const owner = await signIn(t, org);
      await sent(await send(owner, ALL));
      await quiet();
      expect(t.sentMail).toHaveLength(0);
    } finally {
      await t.close();
    }
  });
});

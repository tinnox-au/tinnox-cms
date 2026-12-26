/**
 * The confirmation of a licence contact, through the API
 * (docs/licence-email-phase-design.md sections 3.2 and 5.4; e-mail phase slice E4). The core
 * property of the public route POST /api/licence-contacts/confirm:
 * - a live link confirms its contact exactly once, with one `org.licence_contact_confirm` row
 *   written on the change's own transaction (that the two commit or roll back together is
 *   audit-failure.test.ts's case for the action);
 * - an unknown link, a used one, an expired one and another organisation's used one all get the
 *   same 404, byte for byte but for the request's own id, and change and record nothing, also when only the API's clock has
 *   passed the link's expiry;
 * - the token is in no audit row and no log line.
 *
 * Contacts and links are arranged as the staff tool and the notice job leave them
 * (licenceContactWithLink).
 */
import { createHash, randomBytes } from 'node:crypto';
import { ROUTES } from '@tinnox/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  backendPid,
  capturedLogs,
  confirmLicenceContact,
  createOrg,
  expectError,
  licenceContactWithLink,
  startTestApp,
  type LoggedLine,
  type TestApp,
  type TestOrg,
  waitForLockWaiters,
} from './support.ts';

const HOUR_MS = 60 * 60 * 1000;

let t: TestApp;
let lines: LoggedLine[];
let org: TestOrg;
let other: TestOrg;
/** Every token this file posted: none may reach an audit row or a log line. */
const posted: string[] = [];

beforeAll(async () => {
  const logs = capturedLogs();
  lines = logs.lines;
  t = await startTestApp({}, 1000, { logger: logs.logger });
  org = await createOrg('Licence contact confirmation');
  other = await createOrg('Licence contact confirmation, another organisation');
});

afterAll(async () => {
  await t.close();
});

function confirm(token: string): Promise<Response> {
  posted.push(token);
  return confirmLicenceContact(t, token);
}

/** Rows of one organisation, read as the migrator inside it. */
async function readIn<R>(orgId: string, text: string): Promise<R[]> {
  let rows: R[] = [];
  await asMigratorIn(orgId, async (migrator) => {
    rows = (await migrator.query(text)).rows as R[];
  });
  return rows;
}

/** Every licence contact and every audit row of both organisations, as text. */
async function everything(): Promise<{ contacts: string[]; audit: string[] }> {
  const contacts: string[] = [];
  const audit: string[] = [];
  for (const { orgId } of [org, other]) {
    const c = await readIn<{ row: string }>(
      orgId,
      'SELECT to_jsonb(c)::text AS row FROM licence_contact c ORDER BY c.id',
    );
    const a = await readIn<{ row: string }>(
      orgId,
      'SELECT to_jsonb(a)::text AS row FROM audit_event a ORDER BY a.id',
    );
    contacts.push(...c.map((r) => r.row));
    audit.push(...a.map((r) => r.row));
  }
  return { contacts, audit };
}

interface AuditRow {
  org_id: string;
  actor_type: string;
  actor_id: string | null;
  object_type: string | null;
  object_id: string | null;
  result: string;
  detail: unknown;
}

const confirmations = (orgId: string): Promise<AuditRow[]> =>
  readIn<AuditRow>(
    orgId,
    `SELECT org_id, actor_type, actor_id, object_type, object_id, result, detail
     FROM audit_event WHERE action = 'org.licence_contact_confirm' ORDER BY id`,
  );

interface ContactRow {
  id: string;
  confirmed_at: Date | null;
  confirm_token_hash: Buffer | null;
  confirm_expires_at: Date | null;
  confirm_links: number;
}

const contactsOf = (orgId: string): Promise<ContactRow[]> =>
  readIn<ContactRow>(
    orgId,
    `SELECT id, confirmed_at, confirm_token_hash, confirm_expires_at, confirm_links
     FROM licence_contact ORDER BY email`,
  );

/**
 * Forces a race with the confirmation's UPDATE: a migrator transaction in the organisation locks
 * the contact's row FOR UPDATE, `start` sends the requests, which pass the lookup (a plain read)
 * and stop at the UPDATE, and once `waiting` of them are seen waiting behind that lock
 * (pg_locks), `act` runs in the same transaction, which then commits. Returns the answers.
 */
async function whileRowHeld(
  contactId: string,
  waiting: number,
  start: () => Promise<Response>[],
  act: (migrator: pg.Client) => Promise<unknown> = () => Promise.resolve(),
): Promise<Response[]> {
  let answers: Promise<Response[]> = Promise.resolve([]);
  await asMigratorIn(org.orgId, async (migrator) => {
    const locked = await migrator.query('SELECT 1 FROM licence_contact WHERE id = $1 FOR UPDATE', [
      contactId,
    ]);
    expect(locked.rowCount).toBe(1);
    answers = Promise.all(start());
    await waitForLockWaiters(
      t.testSql('reads which backends wait for the held licence contact row'),
      backendPid(migrator),
      waiting,
      'the confirmation never waited for the held licence contact row',
      { waiter: answers },
    );
    await act(migrator);
  });
  return answers;
}

/** A raw POST, as a link's page or anyone else might send it, with no session. */
function post(path: string, init: { contentType?: string; body?: string }): Promise<Response> {
  return fetch(`${t.url}${path}`, {
    method: 'POST',
    headers: init.contentType === undefined ? {} : { 'content-type': init.contentType },
    body: init.body,
  });
}

/** A refusal less the request's own id: its status and the error's code, message and details. */
async function refusalOf(response: Response): Promise<unknown> {
  const { error } = (await response.json()) as { error: object };
  return { status: response.status, error: { ...error, requestId: '' } };
}

/**
 * Sends one body to this route and to the alert confirmation, which takes the same `{ token }`
 * (packages/contracts/src/alerts.ts), and returns this route's refusal, which must be the alert
 * route's, and its body's text, which must not hold `secret`.
 */
async function refusedAsTheAlertRoute(
  init: { contentType?: string; body?: string },
  secret?: string,
): Promise<{ status: number }> {
  const ours = await post(ROUTES.licenceContactConfirm, init);
  const text = await ours.clone().text();
  if (secret !== undefined) expect(text).not.toContain(secret);
  const alert = await post(ROUTES.alertRecipientConfirm, init);
  expect(await refusalOf(ours)).toEqual(await refusalOf(alert));
  return { status: ours.status };
}

/** The headers that differ between any two answers: the clock, the request and the rate window. */
const PER_REQUEST = /^(date|x-request-id|x-ratelimit-(remaining|reset))$/;

/** The request's own id, which every error body carries: a random UUID the server made. */
const REQUEST_ID = /"requestId":"[0-9a-f-]{36}"/;

/**
 * The whole answer: status, every header that is not per request, and the body's bytes with
 * the request's id, which must be there, blanked.
 */
async function answerOf(response: Response): Promise<string> {
  const headers = [...response.headers.entries()]
    .filter(([name]) => !PER_REQUEST.test(name))
    .sort(([a], [b]) => a.localeCompare(b));
  const text = await response.text();
  expect(text).toMatch(REQUEST_ID);
  const body = text.replace(REQUEST_ID, '"requestId":""');
  return JSON.stringify({ status: response.status, headers, body });
}

describe('POST /api/licence-contacts/confirm', () => {
  it('confirms a live link exactly once; unknown, used, expired and foreign used links get one identical 404 and write nothing', async () => {
    const live = await licenceContactWithLink(org, 'live@example.com');
    const expired = await licenceContactWithLink(
      org,
      'expired@example.com',
      new Date(Date.now() - 1000),
    );
    const theirs = await licenceContactWithLink(other, 'theirs@example.com');

    // The other organisation's contact confirms from its own link, which is then used.
    expect((await confirm(theirs.token)).status).toBe(204);
    expect((await confirmations(other.orgId)).map((row) => row.detail)).toEqual([
      { contactId: theirs.id },
    ]);
    expect(await confirmations(org.orgId)).toEqual([]);

    // The live link: 204 with no body, the contact confirmed at the API's time, its link
    // cleared and still counted, and one audit row that names the contact and no address.
    const before = t.ctx.now().getTime();
    const confirmed = await confirm(live.token);
    const after = t.ctx.now().getTime();
    expect(confirmed.status).toBe(204);
    expect(await confirmed.text()).toBe('');
    const [expiredRow, liveRow] = await contactsOf(org.orgId);
    expect(liveRow).toMatchObject({
      id: live.id,
      confirm_token_hash: null,
      confirm_expires_at: null,
      confirm_links: 1,
    });
    expect(liveRow?.confirmed_at?.getTime()).toBeGreaterThanOrEqual(before);
    expect(liveRow?.confirmed_at?.getTime()).toBeLessThanOrEqual(after);
    expect(await confirmations(org.orgId)).toEqual([
      {
        org_id: org.orgId,
        actor_type: 'anonymous',
        actor_id: null,
        object_type: 'organization',
        object_id: org.orgId,
        result: 'success',
        detail: { contactId: live.id },
      },
    ]);
    // The expired contact is as it was arranged: unconfirmed, its link still on the row.
    expect(expiredRow).toMatchObject({ id: expired.id, confirmed_at: null, confirm_links: 1 });
    expect(expiredRow?.confirm_token_hash).not.toBeNull();

    // The four links that confirm nothing: one answer, and nothing written anywhere.
    const settled = await everything();
    const answers: string[] = [];
    for (const token of [
      live.token,
      expired.token,
      randomBytes(32).toString('base64url'),
      theirs.token,
    ]) {
      const response = await confirm(token);
      expect(response.status).toBe(404);
      answers.push(await answerOf(response));
    }
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0] ?? '{}')).toMatchObject({
      status: 404,
      body: JSON.stringify({
        error: { code: 'not_found', message: 'This link is not valid any more.', requestId: '' },
      }),
    });
    expect(await everything()).toEqual(settled);
  });

  it('confirms and audits once when a link is posted twice at the same moment', async () => {
    const twice = await licenceContactWithLink(org, 'twice@example.com');
    const both = await Promise.all([confirm(twice.token), confirm(twice.token)]);
    expect(both.map((response) => response.status).sort()).toEqual([204, 404]);
    const rows = (await confirmations(org.orgId)).filter(
      (row) => (row.detail as { contactId: string }).contactId === twice.id,
    );
    expect(rows).toHaveLength(1);
  });

  it('answers the 404 of an unknown token, and writes nothing, when staff delete the contact while it waits', async () => {
    const removed = await licenceContactWithLink(org, 'removed-while-waiting@example.com');
    const settled = await everything();
    const [answer] = await whileRowHeld(
      removed.id,
      1,
      () => [confirm(removed.token)],
      (migrator) => migrator.query('DELETE FROM licence_contact WHERE id = $1', [removed.id]),
    );
    expect(await answerOf(answer ?? new Response())).toBe(
      await answerOf(await confirm(randomBytes(32).toString('base64url'))),
    );
    expect(await everything()).toEqual({
      contacts: settled.contacts.filter((row) => !row.includes(removed.id)),
      audit: settled.audit,
    });
  });

  it('confirms and audits once when two posts of one link both pass the lookup and wait', async () => {
    const raced = await licenceContactWithLink(org, 'raced@example.com');
    const answers = await whileRowHeld(raced.id, 2, () => [
      confirm(raced.token),
      confirm(raced.token),
    ]);
    expect(answers.map((response) => response.status).sort()).toEqual([204, 404]);
    const rows = (await confirmations(org.orgId)).filter(
      (row) => (row.detail as { contactId: string }).contactId === raced.id,
    );
    expect(rows).toHaveLength(1);
    const [row] = (await contactsOf(org.orgId)).filter((contact) => contact.id === raced.id);
    expect(row?.confirmed_at).not.toBeNull();
  });

  it('answers the 404 of an unknown token for a link replaced while it waits, and confirms nothing', async () => {
    const replaced = await licenceContactWithLink(org, 'replaced-while-waiting@example.com');
    const newer = randomBytes(32).toString('base64url');
    const settled = await everything();
    // What the notice job does when it sends the next link: the hash, the expiry and the count
    // in one UPDATE (design section 3.2).
    const [answer] = await whileRowHeld(
      replaced.id,
      1,
      () => [confirm(replaced.token)],
      (migrator) =>
        migrator.query(
          `UPDATE licence_contact
           SET confirm_token_hash = $2, confirm_expires_at = now() + interval '14 days',
               confirm_links = confirm_links + 1
           WHERE id = $1`,
          [replaced.id, createHash('sha256').update(newer).digest()],
        ),
    );
    expect(await answerOf(answer ?? new Response())).toBe(
      await answerOf(await confirm(randomBytes(32).toString('base64url'))),
    );
    const [row] = (await contactsOf(org.orgId)).filter((contact) => contact.id === replaced.id);
    expect(row).toMatchObject({ confirmed_at: null, confirm_links: 2 });
    expect((await everything()).audit).toEqual(settled.audit);
  });

  it('refuses a body that is not `{ token }` with the alert route’s 400, and writes nothing', async () => {
    const valid = randomBytes(32).toString('base64url');
    posted.push(valid);
    const settled = await everything();
    const bodies: { what: string; status: number; contentType?: string; body?: string }[] = [
      { what: 'no body', status: 400 },
      { what: 'an empty JSON body', status: 400, contentType: 'application/json', body: '' },
      {
        what: 'JSON that does not parse',
        status: 400,
        contentType: 'application/json',
        body: '{"token":',
      },
      { what: 'an empty object', status: 400, contentType: 'application/json', body: '{}' },
      { what: 'an array', status: 400, contentType: 'application/json', body: '[]' },
      {
        what: 'a bare string',
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify(valid),
      },
      { what: 'a number', status: 400, contentType: 'application/json', body: '{"token":123}' },
      { what: 'null', status: 400, contentType: 'application/json', body: '{"token":null}' },
      {
        what: 'a field more',
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ token: valid, orgId: org.orgId }),
      },
      {
        what: 'form data',
        status: 415,
        contentType: 'application/x-www-form-urlencoded',
        body: `token=${valid}`,
      },
    ];
    for (const { what, status, ...init } of bodies) {
      expect((await refusedAsTheAlertRoute(init, valid)).status, what).toBe(status);
    }
    expect(await everything()).toEqual(settled);
  });

  it('refuses a token of the wrong length or alphabet with 400 before any lookup, and the link still works', async () => {
    const linked = await licenceContactWithLink(org, 'near-miss@example.com');
    const bytes = Buffer.from(linked.token, 'base64url');
    const nearMisses = [
      linked.token.slice(0, 42),
      `${linked.token}A`,
      ` ${linked.token}`,
      bytes.toString('base64'),
      `${linked.token.slice(0, 42)}+`,
      bytes.toString('hex'),
      '',
    ];
    posted.push(...nearMisses.filter((token) => token !== ''), linked.token);
    const settled = await everything();
    for (const token of nearMisses) {
      const { status } = await refusedAsTheAlertRoute(
        { contentType: 'application/json', body: JSON.stringify({ token }) },
        token === '' ? undefined : token,
      );
      expect(status, JSON.stringify(token.length)).toBe(400);
    }
    expect(await everything()).toEqual(settled);
    expect((await confirmLicenceContact(t, linked.token)).status).toBe(204);
  });

  // The lookup judges a link's expiry by the database's clock, the statement by the API's
  // (design section 4.1). It moves the application's clock, as the test after it does: no test
  // after these two depends on that clock.
  it('answers the same 404, and writes nothing, for a link only the API’s clock has passed', async () => {
    const used = await licenceContactWithLink(org, 'used-later@example.com');
    expect((await confirm(used.token)).status).toBe(204);
    const late = await licenceContactWithLink(
      org,
      'late@example.com',
      new Date(Date.now() + HOUR_MS),
    );
    t.advanceClock(2 * HOUR_MS);
    const settled = await everything();

    const answer = await answerOf(await confirm(late.token));
    expect(answer).toBe(await answerOf(await confirm(used.token)));
    expect(JSON.parse(answer)).toMatchObject({ status: 404 });
    expect(await everything()).toEqual(settled);
    expect(settled.contacts.find((row) => row.includes(late.id))).toContain('"confirmed_at": null');
  });

  // Also moves the application's clock: the confirmation is stamped with the API's time, the one
  // the statement judged the expiry by, and not the database's (design section 4.1).
  it('stamps the confirmation with the API’s clock, also when it runs ahead of the database’s', async () => {
    t.advanceClock(2 * HOUR_MS);
    const ahead = await licenceContactWithLink(
      org,
      'ahead@example.com',
      new Date(t.ctx.now().getTime() + HOUR_MS),
    );
    const before = t.ctx.now().getTime();
    expect((await confirm(ahead.token)).status).toBe(204);
    const after = t.ctx.now().getTime();
    const row = (await contactsOf(org.orgId)).find((contact) => contact.id === ahead.id);
    const at = row?.confirmed_at?.getTime() ?? Number.NaN;
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(after);
    // The database's clock is two hours behind: its now() would be before `before`.
    expect(before - Date.now()).toBeGreaterThan(HOUR_MS);
  });

  it('puts no token, and no hash of one, in an audit row or a log line', async () => {
    expect(posted.length).toBeGreaterThan(8);
    const { audit } = await everything();
    const written = audit.join('\n');
    const loggedText = lines.map((line) => JSON.stringify(line)).join('\n');
    // Both were written to: the check below is not of two empty texts.
    expect(written).toContain('org.licence_contact_confirm');
    expect(loggedText).toContain('/api/licence-contacts/confirm');
    for (const token of posted) {
      const hash = createHash('sha256').update(token).digest();
      for (const secret of [token, hash.toString('hex'), hash.toString('base64')]) {
        expect(written).not.toContain(secret);
        expect(loggedText).not.toContain(secret);
      }
    }
  });
});

// The route's own limit, at its real value: 10 posts a minute from one address
// (apps/api/src/routes/licence-contacts.ts), on an application of its own with the scale at 1.
describe('POST /api/licence-contacts/confirm, rate limit', () => {
  it('answers the 11th post in a minute with 429 rate_limited', async () => {
    const limited = await startTestApp({}, 1);
    try {
      for (let i = 0; i < 10; i += 1) {
        const response = await confirmLicenceContact(
          limited,
          randomBytes(32).toString('base64url'),
        );
        await expectError(response, 'not_found');
      }
      const refused = await confirmLicenceContact(limited, randomBytes(32).toString('base64url'));
      await expectError(refused, 'rate_limited');
      expect(refused.headers.get('retry-after')).not.toBeNull();
    } finally {
      await limited.close();
    }
  });
});

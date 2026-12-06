/**
 * The e-mail of an emergency message's trigger and clear (CMS-14 step 7,
 * docs/portal-v2/stage-c-emergency.md section 7), sent through CMS-15's mailer to the
 * organisation's confirmed alert addresses: who is told, when nobody is, and that a mail
 * failure neither fails nor undoes the message and never puts an address in a log.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { EmergencyDetailSchema } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MailMessage } from '../src/mail.ts';
import {
  addMember,
  asMigratorIn,
  capturedLogs,
  createDisplay,
  createOrg,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const HEADING = 'Leave the building now';
const BODY = 'Use the stairs.\nSubject: not a header\nMeet at the north car park.';

async function addAddress(org: TestOrg, email: string, confirmed: boolean): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      confirmed
        ? `INSERT INTO alert_recipient (org_id, email, created_by, confirmed_at)
           VALUES ($1, $2, $3, now())`
        : `INSERT INTO alert_recipient
             (org_id, email, created_by, confirm_token_hash, confirm_expires_at)
           VALUES ($1, $2, $3, $4, now() + interval '1 day')`,
      confirmed
        ? [org.orgId, email, org.membershipId]
        : [org.orgId, email, org.membershipId, randomBytes(32)],
    ),
  );
}

function trigger(
  operator: Operator,
  options: { key?: string; heading?: string; body?: string } = {},
): Promise<Response> {
  return operator.fetch('/api/emergency-messages', {
    method: 'POST',
    json: {
      severity: 'emergency',
      content: { type: 'text', heading: options.heading ?? HEADING, body: options.body ?? BODY },
      durationMinutes: 60,
      target: { scope: 'all' },
    },
    headers: { 'idempotency-key': options.key ?? randomUUID() },
  });
}

const clear = (operator: Operator, id: string): Promise<Response> =>
  operator.fetch(`/api/emergency-messages/${id}/clear`, { method: 'POST' });

async function idOf(response: Response, status = 201): Promise<string> {
  expect(response.status).toBe(status);
  return EmergencyDetailSchema.parse(await response.json()).message.id;
}

describe('emergency messages: e-mail on trigger and clear', () => {
  let t: TestApp;
  let org: TestOrg;
  let owner: Operator;
  let admin: Operator;
  let editor: Operator;
  let other: TestOrg;
  let otherOwner: Operator;
  const failing = { on: false };
  const logs = capturedLogs();

  /** Mail is sent after the answer, so a test waits for it. */
  const mailed = (n: number): Promise<void> =>
    vi.waitFor(() => expect(t.sentMail.length).toBeGreaterThanOrEqual(n));
  /** For "nothing was sent": long enough for a detached send to have happened. */
  const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));
  const mailTo = (address: string): MailMessage[] => t.sentMail.filter((m) => m.to === address);

  beforeAll(async () => {
    t = await startTestApp({}, 1000, {
      logger: logs.logger,
      mail: {
        async send(message) {
          if (failing.on) {
            throw Object.assign(new Error(`refused for ${message.to}`), { code: 'EENVELOPE' });
          }
          t.sentMail.push(message);
        },
      },
    });
    org = await createOrg('Emergency mail', { displayName: 'Olive Owner' });
    owner = await signIn(t, org);
    const adminMember = await addMember(org, 'admin', 'Ada Admin');
    admin = await signIn(t, adminMember);
    editor = await signIn(t, await addMember(org, 'editor'));
    await createDisplay(owner, org, 'Atrium');
    await createDisplay(owner, org, 'Bay 2');
    await addAddress(org, 'confirmed-one@example.com', true);
    await addAddress(org, 'confirmed-two@example.com', true);
    await addAddress(org, 'waiting@example.com', false);
    other = await createOrg('Emergency mail, another organisation');
    otherOwner = await signIn(t, other);
    await addAddress(other, 'elsewhere@example.com', true);
  });
  afterAll(async () => {
    await t.close();
  });

  it('mails each confirmed address once on a trigger, and no unconfirmed or foreign one', async () => {
    t.sentMail.length = 0;
    const id = await idOf(await trigger(admin));
    await mailed(2);
    await quiet();
    expect(t.sentMail.map((m) => m.to).sort()).toEqual([
      'confirmed-one@example.com',
      'confirmed-two@example.com',
    ]);
    const mail = mailTo('confirmed-one@example.com')[0];
    expect(mail?.subject).toBe('Emergency message sent to your screens (emergency)');
    // Who, severity, heading, body, screens, expiry and the status page.
    expect(mail?.text).toContain('Ada Admin');
    expect(mail?.text).toContain('Severity: emergency');
    expect(mail?.text).toContain(`Heading: ${HEADING}`);
    expect(mail?.text).toContain('  Meet at the north car park.');
    expect(mail?.text).toContain('Screens: 2 (all screens)');
    expect(mail?.text).toMatch(/Expires: .*\(UTC\)/);
    expect(mail?.text).toContain(`${t.config.portalOrigin}/emergency`);
    // A body line cannot pass for a labelled line or a header.
    expect(mail?.text).not.toMatch(/^Subject:/m);
    expect(mail?.text).not.toContain('Olive Owner');
    expect(mailTo('waiting@example.com')).toHaveLength(0);
    expect(mailTo('elsewhere@example.com')).toHaveLength(0);

    // The clear is mailed to the same people, naming who cleared it.
    t.sentMail.length = 0;
    expect(await clear(owner, id).then((r) => r.status)).toBe(200);
    await mailed(2);
    await quiet();
    expect(t.sentMail.map((m) => m.to).sort()).toEqual([
      'confirmed-one@example.com',
      'confirmed-two@example.com',
    ]);
    const cleared = mailTo('confirmed-two@example.com')[0];
    expect(cleared?.subject).toBe('Emergency message cleared (emergency)');
    expect(cleared?.text).toContain('Cleared by: Olive Owner');
    expect(cleared?.text).toContain('Sent by: Ada Admin');
    expect(cleared?.text).toContain(`${t.config.portalOrigin}/emergency`);
    expect(mailTo('waiting@example.com')).toHaveLength(0);
  });

  it('keeps the heading and the names out of the subject and on one line each', async () => {
    t.sentMail.length = 0;
    const id = await idOf(
      await trigger(owner, { heading: 'Evacuate', body: 'Now\nBcc: attacker@example.com' }),
    );
    await mailed(2);
    const mail = mailTo('confirmed-one@example.com')[0];
    expect(mail?.subject).not.toContain('Evacuate');
    expect(mail?.subject).not.toMatch(/[\r\n]/);
    expect(mail?.text).not.toMatch(/^Bcc:/m);
    await clear(owner, id);
  });

  it('sends nothing for a replayed trigger, a refused one or one that changed nothing', async () => {
    t.sentMail.length = 0;
    const key = randomUUID();
    const id = await idOf(await trigger(owner, { key }));
    await mailed(2);
    expect(t.sentMail).toHaveLength(2);
    // The same key again answers the first message (200) and sends no second e-mail.
    expect(await idOf(await trigger(owner, { key }), 200)).toBe(id);
    await quiet();
    expect(t.sentMail).toHaveLength(2);
    // A role that may not send: refused, nothing mailed.
    expect((await trigger(editor)).status).toBe(403);
    // A clear of a message that is not there or already cleared: 404, nothing mailed.
    expect(await clear(owner, id).then((r) => r.status)).toBe(200);
    await mailed(4);
    t.sentMail.length = 0;
    expect(await clear(owner, id).then((r) => r.status)).toBe(404);
    expect(await clear(owner, randomUUID()).then((r) => r.status)).toBe(404);
    await quiet();
    expect(t.sentMail).toHaveLength(0);
  });

  it("never reaches another organisation's message or addresses", async () => {
    t.sentMail.length = 0;
    const id = await idOf(await trigger(otherOwner));
    await mailed(1);
    await quiet();
    expect(t.sentMail.map((m) => m.to)).toEqual(['elsewhere@example.com']);
    t.sentMail.length = 0;
    // This organisation cannot clear it: 404, and nothing is mailed to either side.
    expect(await clear(owner, id).then((r) => r.status)).toBe(404);
    await quiet();
    expect(t.sentMail).toHaveLength(0);
    await clear(otherOwner, id);
    await mailed(1);
  });

  it('leaves a message in place, with its answer, when the mail cannot be sent, and logs no address', async () => {
    logs.lines.length = 0;
    failing.on = true;
    let id: string;
    try {
      id = await idOf(await trigger(owner));
      const list = (await (await owner.fetch('/api/emergency-messages')).json()) as {
        active: { id: string }[];
      };
      expect(list.active.map((m) => m.id)).toContain(id);
      expect(await clear(owner, id).then((r) => r.status)).toBe(200);
      await vi.waitFor(() =>
        expect(logs.lines.filter((l) => /e-mail was not sent/.test(l.msg)).length).toBe(4),
      );
    } finally {
      failing.on = false;
    }
    const failures = logs.lines.filter((l) => /e-mail was not sent/.test(l.msg));
    expect(failures.length).toBe(4);
    expect(failures[0]).toMatchObject({ errorCode: 'EENVELOPE' });
    const everything = JSON.stringify(logs.lines);
    expect(everything).not.toContain('example.com');
    expect(everything).not.toContain('@');
  });

  it('sends nothing, and fails nothing, on a server with no mailer', async () => {
    const bare = await startTestApp({}, 1000, { mail: null });
    try {
      const bareOrg = await createOrg('Emergency, no mailer');
      const op = await signIn(bare, bareOrg);
      await addAddress(bareOrg, 'quiet@example.com', true);
      const id = await idOf(await trigger(op));
      expect(await clear(op, id).then((r) => r.status)).toBe(200);
      await quiet();
      expect(bare.sentMail).toHaveLength(0);
    } finally {
      await bare.close();
    }
  });
});

/**
 * The e-mail of an emergency message's trigger and clear (CMS-14 step 7,
 * docs/portal-v2/stage-c-emergency.md section 7): the organisation's confirmed alert addresses
 * (CMS-15's `alert_recipient`) are told by CMS-15's mailer (`ctx.mail`, mail.ts), so a message
 * sent from a taken-over account is noticed. Where there is no mailer (no SMTP_HOST; production
 * until a host passes the review, config.ts REVIEWED_SMTP_HOSTS) nothing is sent.
 *
 * The addresses are read inside the change (two indexed reads of at most 20 rows; a failure of
 * them would roll the change back, which is accepted) (row-level security: this organisation's only) and
 * mailed after it committed, one message to each address. Nothing here can fail the request:
 * a refusal by the server is logged as its error code only, never an address (logger.ts).
 *
 * A message sent under the licence's limits (in try-out, locked, or reaching a parked screen;
 * shared decision 5) also e-mails TINNOX staff (LICENCE_STAFF_EMAILS, read at start-up; RES-82's
 * exception) after the commit: `sendEmergencyStaffMail`, tried once, with nothing recorded
 * (docs/licence-email-phase-design.md sections 4.3 and 7; decision 21, 2026-12-22).
 */
import { type EmergencyDetail } from '@tinnox/contracts';
import { type OrgTx } from '@tinnox/db';
import { mailErrorCode, siteTime } from './alerts.ts';
import { oneLine, STAFF_FOOTER, unlinked } from './licence-notice-texts.ts';
import type { MailMessage, Mailer } from './mail.ts';

/** Who to tell and for which organisation: read in the change, used after its commit. */
export interface EmergencyMailTarget {
  readonly orgName: string;
  readonly to: readonly string[];
}

export type EmergencyMailEvent = 'trigger' | 'clear';

/**
 * The organisation's name and confirmed alert addresses, or no address when there is no mailer
 * (so nothing is read for nothing). At most MAX_ALERT_RECIPIENTS (20) rows.
 */
export async function readEmergencyMailTarget(
  tx: OrgTx,
  mail: Mailer | null,
): Promise<EmergencyMailTarget> {
  if (mail === null) return { orgName: '', to: [] };
  const org = await tx.query<{ name: string }>(
    'SELECT name FROM organization WHERE id = app_org_id()',
  );
  const recipients = await tx.query<{ email: string }>(
    `SELECT email FROM alert_recipient
     WHERE org_id = app_org_id() AND confirmed_at IS NOT NULL ORDER BY email`,
  );
  return { orgName: org.rows[0]?.name ?? '', to: recipients.rows.map((r) => r.email) };
}

/** The name as the portal shows it, on one line; a member with none is "A member". */
const nameOf = (ref: { readonly displayName: string | null } | null): string =>
  ref === null || ref.displayName === null ? 'A member' : oneLine(ref.displayName);

/**
 * The message. The subject is fixed text: the heading, the sender's name and the organisation's
 * name are customer text and stay in the labelled lines of the body (as the player update alert
 * does), so no customer text reaches a header. The body text is indented, so none of its lines
 * can pass for a labelled line. A web address is left whole: this e-mail repeats the message as it
 * was sent.
 */
export function emergencyEmail(
  event: EmergencyMailEvent,
  detail: EmergencyDetail,
  orgName: string,
  portalOrigin: string,
): Omit<MailMessage, 'to'> {
  const { message } = detail;
  const who = nameOf(event === 'trigger' ? message.createdBy : message.clearedBy);
  const screens =
    message.scope === 'all'
      ? `${String(message.screenCount)} (all screens)`
      : String(message.screenCount);
  const lines =
    event === 'trigger'
      ? [
          `${who} sent an emergency message to the screens of ${oneLine(orgName)}.`,
          '',
          `Severity: ${message.severity}`,
          `Heading: ${oneLine(message.content.heading)}`,
          'Text:',
          ...message.content.body.split(/\r\n|\r|\n/).map((line) => `  ${line}`),
          `Screens: ${screens}`,
          `Sent by: ${who}`,
          `Expires: ${siteTime(new Date(message.expiresAt), 'UTC')}`,
          '',
          'If nobody expected this message, clear it now from the status page and sign the',
          'sender out everywhere (Users, an Admin).',
        ]
      : [
          `${who} cleared an emergency message on the screens of ${oneLine(orgName)}.`,
          '',
          `Severity: ${message.severity}`,
          `Heading: ${oneLine(message.content.heading)}`,
          'Text:',
          ...message.content.body.split(/\r\n|\r|\n/).map((line) => `  ${line}`),
          `Screens: ${screens}`,
          `Sent by: ${nameOf(message.createdBy)}`,
          `Cleared by: ${who}`,
          `Cleared: ${siteTime(new Date(message.clearedAt ?? message.expiresAt), 'UTC')}`,
        ];
  return {
    subject:
      event === 'trigger'
        ? `Emergency message sent to your screens (${message.severity})`
        : `Emergency message cleared (${message.severity})`,
    text: [
      ...lines,
      '',
      `Status page: ${portalOrigin}/emergency`,
      '',
      `You receive this because this address is on the alert list of ${oneLine(orgName)} in TINNOX CMS. ` +
        'To stop, ask an Admin of that organisation to remove it.',
      '',
    ].join('\n'),
  };
}

/**
 * Mails each address once the change committed. Callers do not wait for it (`void`): the answer
 * to a trigger or a clear must not wait on an SMTP timeout. Never throws: an address the server refuses is
 * logged as the error code (no address), and the others are still tried.
 */
export async function sendEmergencyMail(
  deps: {
    readonly mail: Mailer | null;
    readonly portalOrigin: string;
    readonly log: { error(obj: object, msg: string): void };
  },
  event: EmergencyMailEvent,
  detail: EmergencyDetail,
  target: EmergencyMailTarget,
): Promise<void> {
  if (deps.mail === null || target.to.length === 0) return;
  try {
    const content = emergencyEmail(event, detail, target.orgName, deps.portalOrigin);
    // In parallel (at most 20): one slow or down server costs one timeout, not twenty.
    await Promise.allSettled(
      target.to.map(async (to) => {
        try {
          await deps.mail?.send({ to, ...content });
        } catch (error) {
          deps.log.error(mailErrorCode(error), `emergency ${event} e-mail was not sent`);
        }
      }),
    );
  } catch (error) {
    deps.log.error(mailErrorCode(error), `emergency ${event} e-mail could not be made`);
  }
}

/** Why a message was sent under the licence's limits: only one applies (shared decision 5). */
export type EmergencyLimit = 'tryout' | 'locked' | 'parked';

/** What the staff e-mail says that the message's detail does not. */
export interface EmergencyLimitFacts {
  readonly why: EmergencyLimit;
  /** The audit row's `screens`: every screen of the organisation for "all screens". */
  readonly screens: number;
  readonly durationMinutes: number;
}

const WHY_TEXT: { readonly [W in EmergencyLimit]: string } = {
  tryout: 'in try-out',
  locked: 'locked',
  parked: 'it reaches a parked screen',
};

// Decision 21's words, final with item 45 (decision 23, 2026-12-22).
const STAFF_SUBJECT = 'TINNOX CMS emergency message sent under the licence limits';

/** Decision 4's "Sent: <date and time>, Sydney time", for example "22 Dec 2026, 10:30 am". */
const SYDNEY_TIME = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  dateStyle: 'medium',
  timeStyle: 'short',
});

/**
 * The staff e-mail of a message sent under the licence's limits (decision 21, 2026-12-22): one
 * labelled line per fact, the subject fixed text, and the organisation's name and the heading each
 * on one line after its label. The heading is customer text, so a web address in it is broken up.
 * A blank name gives the id alone. Never the body, the sender or the screens' names.
 */
export function emergencyStaffEmail(
  orgId: string,
  orgName: string,
  detail: EmergencyDetail,
  limit: EmergencyLimitFacts,
): Omit<MailMessage, 'to'> {
  const { message } = detail;
  const name = oneLine(orgName);
  const screens =
    message.scope === 'all' ? `${String(limit.screens)} (all screens)` : String(limit.screens);
  return {
    subject: STAFF_SUBJECT,
    text: [
      'An emergency message was sent under the licence limits:',
      '',
      `Organisation: ${name === '' ? orgId : name}`,
      `Organisation id: ${orgId}`,
      `Message id: ${message.id}`,
      `Why: ${WHY_TEXT[limit.why]}`,
      `Screens: ${screens}`,
      `Duration: ${String(limit.durationMinutes)} minutes`,
      `Sent: ${SYDNEY_TIME.format(new Date(message.createdAt))}, Sydney time`,
      `Heading: ${unlinked(message.content.heading)}`,
      '',
      STAFF_FOOTER,
      '',
    ].join('\n'),
  };
}

/**
 * Mails each staff address once the message committed, tried once: nothing is recorded or tried
 * again (decision 21 point 1). Callers do not wait for it (`void`), and it never throws. A refusal,
 * or a text that could not be made, logs one line per address with the ids and the error code
 * only (decision 21 point 2): never an address, the heading, the name or the server's reply.
 *
 * One address after another, as the notice job sends to staff: this runs beside up to 20 alert
 * sends in parallel (sendEmergencyMail) on a transport with no pool, so adding the staff list in
 * parallel risks the provider's throttling. The cost is a longer window a stop can cut, over a
 * list of at most 20 that is normally one or two.
 */
export async function sendEmergencyStaffMail(
  deps: {
    readonly mail: Mailer | null;
    readonly staffEmails: readonly string[];
    readonly log: { error(obj: object, msg: string): void };
  },
  orgId: string,
  orgName: string,
  detail: EmergencyDetail,
  limit: EmergencyLimitFacts,
): Promise<void> {
  const { mail, staffEmails } = deps;
  if (mail === null || staffEmails.length === 0) return;
  const refused = (error: unknown): void => {
    deps.log.error(
      { mail: 'emergency', orgId, emergencyId: detail.message.id, ...mailErrorCode(error) },
      'emergency staff e-mail was not sent',
    );
  };
  let content: Omit<MailMessage, 'to'>;
  try {
    content = emergencyStaffEmail(orgId, orgName, detail, limit);
  } catch (error) {
    for (let n = 0; n < staffEmails.length; n += 1) refused(error);
    return;
  }
  for (const to of staffEmails) {
    try {
      await mail.send({ to, ...content });
    } catch (error) {
      refused(error);
    }
  }
}

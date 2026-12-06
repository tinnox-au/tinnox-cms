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
 */
import { type EmergencyDetail } from '@tinnox/contracts';
import { type OrgTx } from '@tinnox/db';
import { mailErrorCode, siteTime } from './alerts.ts';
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

/** One line: customer text must not start a line of its own in the labelled lines below. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The name as the portal shows it, on one line; a member with none is "A member". */
const nameOf = (ref: { readonly displayName: string | null } | null): string =>
  ref === null || ref.displayName === null ? 'A member' : oneLine(ref.displayName);

/**
 * The message. The subject is fixed text: the heading, the sender's name and the organisation's
 * name are customer text and stay in the labelled lines of the body (as the player update alert
 * does), so no customer text reaches a header. The body text is indented, so none of its lines
 * can pass for a labelled line.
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

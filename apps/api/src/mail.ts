/**
 * Outgoing e-mail (CMS-15): plain text over SMTP to any provider. Callers never log the
 * addresses, the message or the transport options.
 */
import { isLoopbackAddress } from '@tinnox/contracts';
import { createTransport } from 'nodemailer';
import type { AppConfig } from './config.ts';

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface Mailer {
  /** Rejects when the server does not accept the message, or not in time. */
  send(message: MailMessage): Promise<void>;
}

/** The configured server's mailer, which can also say whether that server takes our sign-in. */
export interface SmtpMailer extends Mailer {
  /**
   * Rejects when the server cannot be reached or signed in to, at the latest after
   * MAIL_VERIFY_LIMIT_MS. It sends nothing, and does not say whether the server will take a
   * message from our sender to a given address.
   */
  verify(): Promise<void>;
}

/**
 * The longest a sign-in check and one message last. The timeouts of the transport do not bound
 * them: each byte from the server starts socketTimeout again, and the jobs send under a lock.
 */
export const MAIL_VERIFY_LIMIT_MS = 30_000;
export const MAIL_SEND_LIMIT_MS = 60_000;

/** `work`, or after `limitMs` a rejection with the code ETIMEDOUT and then `giveUp`. */
async function within(limitMs: number, work: Promise<unknown>, giveUp?: () => void): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error('the mail server took too long'), { code: 'ETIMEDOUT' }));
      giveUp?.();
    }, limitMs);
  });
  try {
    await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** The SMTP sender of the configuration, or null when SMTP_HOST is unset (no alerts). */
export function createMailer(config: AppConfig['mail']): SmtpMailer | null {
  if (config === null) return null;
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    // Never plain text over a network: STARTTLS or implicit TLS, except to a loopback address
    // (Mailpit in development). Not a name, even localhost: Nodemailer resolves names through
    // DNS, which may answer with another machine.
    requireTLS: !config.secure && !isLoopbackAddress(config.host),
    // With a sign-in set, a server that offers none is a fault: without forceAuth the check of
    // verify() passes there, and the messages are then refused one by one.
    ...(config.user === null || config.password === null
      ? {}
      : { auth: { user: config.user, pass: config.password }, forceAuth: true }),
    // A hung server must not hold the alert check for long.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(message) {
      // The abort closes the connection, so a message given up on is not handed over afterwards.
      // One the server already has in full may still arrive, as after a socket timeout.
      const abort = new AbortController();
      await within(
        MAIL_SEND_LIMIT_MS,
        transport.sendMail({ from: config.from, ...message, signal: abort.signal }),
        () => abort.abort(),
      );
    },
    async verify() {
      // Nodemailer has no abort for this one. After the limit its connection stays until the
      // sign-in ends, the server closes it, or socketTimeout passes without a byte.
      await within(MAIL_VERIFY_LIMIT_MS, transport.verify());
    },
  };
}

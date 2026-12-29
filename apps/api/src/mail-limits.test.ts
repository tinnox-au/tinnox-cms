/**
 * The overall time limits of the mailer: the sign-in check before a licence notice run (design
 * section 5.2) and one message. Both run under a job's session lock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verify, sendMail } = vi.hoisted(() => ({
  verify: vi.fn<() => Promise<unknown>>(),
  sendMail: vi.fn<() => Promise<unknown>>(),
}));
vi.mock('nodemailer', () => ({ createTransport: () => ({ verify, sendMail }) }));

const { createMailer, MAIL_SEND_LIMIT_MS, MAIL_VERIFY_LIMIT_MS } = await import('./mail.ts');

const mailer = createMailer({
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  user: 'u',
  password: 'p',
  from: 'alerts@example.com',
  replyTo: null,
});

describe.each([
  ['the sign-in check', verify, () => mailer?.verify(), MAIL_VERIFY_LIMIT_MS],
  [
    'one message',
    sendMail,
    () => mailer?.send({ to: 'ops@example.com', subject: 'S', text: 'T' }),
    MAIL_SEND_LIMIT_MS,
  ],
] as const)('%s', (_name, server, call, limit) => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves when the server accepts it, and leaves no timer behind', async () => {
    server.mockResolvedValueOnce({});
    await expect(call()).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects with the server's own failure, and leaves no timer behind", async () => {
    const refused = Object.assign(new Error('535'), { code: 'EAUTH' });
    server.mockRejectedValueOnce(refused);
    await expect(call()).rejects.toBe(refused);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects at its own limit when the server never finishes: one that sends a byte now and then never meets the socket timeout', async () => {
    server.mockReturnValueOnce(new Promise(() => undefined));
    const ended = vi.fn();
    const pending = call()?.catch(ended);
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(ended).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'ETIMEDOUT', message: 'the mail server took too long' }),
    );
  });
});

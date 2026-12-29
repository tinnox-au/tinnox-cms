/** The mailer in a real SMTP conversation with a server on this machine; no mail leaves it. */
import { once } from 'node:events';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMailer, MAIL_SEND_LIMIT_MS } from './mail.ts';

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/**
 * A server that answers EHLO with `ehlo` and a sign-in with `auth`; the port it listens on.
 * `other` answers a line instead of the server when it returns true.
 */
async function smtpServer(
  ehlo: string,
  auth: string,
  other: (socket: Socket, line: string) => boolean = () => false,
): Promise<number> {
  const answer = (socket: Socket, line: string): void => {
    if (other(socket, line)) return;
    if (line.startsWith('EHLO')) socket.write(ehlo);
    else if (line.startsWith('AUTH')) socket.write(auth);
    else if (line === 'QUIT') socket.end('221 bye\r\n');
    else socket.write('250 ok\r\n');
  };
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (data) => {
      for (const line of data.toString().split('\r\n').filter(Boolean)) answer(socket, line);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}
const mailerAt = (port: number, user: string | null) =>
  createMailer({
    host: '127.0.0.1',
    port,
    secure: false,
    user,
    password: user === null ? null : 'test-only',
    from: 'alerts@tinnox.test',
    replyTo: null,
  });
const check = (port: number, user: string | null = 'alerts') => mailerAt(port, user)?.verify();

const OFFERS = '250-test\r\n250 AUTH PLAIN\r\n';
const OFFERS_NONE = '250 test\r\n';

describe('the sign-in check of the mail server', () => {
  it('passes when the server takes the sign-in, and with none set when the server needs none', async () => {
    await expect(check(await smtpServer(OFFERS, '235 ok\r\n'))).resolves.toBeUndefined();
    await expect(check(await smtpServer(OFFERS_NONE, ''), null)).resolves.toBeUndefined();
    await expect(check(await smtpServer(OFFERS, ''), null)).resolves.toBeUndefined();
  });

  it.each([
    ['refuses the sign-in', OFFERS, '535 no\r\n'],
    ['offers none though one is set (a wrong port or relay)', OFFERS_NONE, '503 no\r\n'],
  ])('fails when the server %s', async (_name, ehlo, auth) => {
    await expect(check(await smtpServer(ehlo, auth))).rejects.toMatchObject({ code: 'EAUTH' });
  });
});

describe('a message given up on', () => {
  afterEach(() => vi.useRealTimers());

  it('is not handed over afterwards: the connection closes when the time is up', async () => {
    const lines: string[] = [];
    let hold: (socket: Socket) => void;
    const held = new Promise<Socket>((resolve) => {
      hold = resolve;
    });
    // It takes the sender, then says nothing to the recipient until the time is up.
    const port = await smtpServer(OFFERS_NONE, '', (socket, line) => {
      lines.push(line);
      if (!line.startsWith('RCPT')) return false;
      hold(socket);
      return true;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const sent = mailerAt(port, null)
      ?.send({ to: 'ops@tinnox.test', subject: 'S', text: 'T' })
      .catch((error: unknown) => error);
    const socket = await held;
    const closed = once(socket, 'close');
    vi.advanceTimersByTime(MAIL_SEND_LIMIT_MS);
    expect(await sent).toMatchObject({ code: 'ETIMEDOUT' });
    // Too late: before the fix, the client went on with DATA here and the message was taken.
    socket.write('250 ok\r\n');
    await closed;
    expect(lines.map((line) => line.split(' ')[0])).toEqual(['EHLO', 'MAIL', 'RCPT']);
  });
});

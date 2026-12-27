// Local fixtures that play the outside world for the data fetcher's tests: an HTTPS server with a
// certificate made for the run, and a DNS server that answers what a test tells it to. Both
// listen on loopback only. No private key is committed: `openssl` makes one per call, as the
// end-to-end web fixtures do (tests/e2e/support/web-fixtures.ts).
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Certificate {
  readonly key: string;
  readonly cert: string;
}

export function makeCertificate(host: string): Certificate {
  const dir = mkdtempSync(join(tmpdir(), 'tinnox-fetcher-cert-'));
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
        '-days',
        '2',
        '-subj',
        `/CN=${host}`,
        '-addext',
        `subjectAltName=DNS:${host}`,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    return {
      key: readFileSync(join(dir, 'key.pem'), 'utf8'),
      cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface SeenRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
}
export interface Provider {
  readonly port: number;
  readonly requests: SeenRequest[];
  /** TLS connections that finished their handshake. */
  connections(): number;
  close(): Promise<void>;
}

/** An HTTPS server on loopback. `handler` answers; every request is recorded first. */
export async function startProvider(
  certificate: Certificate,
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<Provider> {
  const requests: SeenRequest[] = [];
  let connections = 0;
  const server = createServer({ key: certificate.key, cert: certificate.cert }, (req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  server.on('secureConnection', () => {
    connections += 1;
  });
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    connections: () => connections,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface DnsQuestion {
  readonly name: string;
  /** 1 is A, 28 is AAAA. */
  readonly type: number;
}
export interface Dns {
  readonly server: string;
  readonly questions: DnsQuestion[];
  close(): Promise<void>;
}

/**
 * A DNS server on loopback UDP. `answer` gets each question and how many came before it, and
 * returns the IPv4 addresses to answer with, 'none' for "no such name", or 'silence'.
 */
export async function startDns(
  answer: (question: DnsQuestion, index: number) => readonly string[] | 'none' | 'silence',
): Promise<Dns> {
  const questions: DnsQuestion[] = [];
  const socket = createSocket('udp4');
  socket.on('message', (message, from) => {
    const labels: string[] = [];
    let at = 12;
    for (let length = message[at] ?? 0; length > 0; length = message[at] ?? 0) {
      labels.push(message.subarray(at + 1, at + 1 + length).toString('ascii'));
      at += 1 + length;
    }
    const end = at + 5; // the root label, then type and class
    const question = { name: labels.join('.'), type: message.readUInt16BE(at + 1) };
    const decided = answer(question, questions.length);
    questions.push(question);
    if (decided === 'silence') return;
    const addresses = decided === 'none' || question.type !== 1 ? [] : decided;
    const header = Buffer.alloc(12);
    message.copy(header, 0, 0, 2);
    header.writeUInt16BE(decided === 'none' ? 0x8183 : 0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(addresses.length, 6);
    const records = addresses.map((address) =>
      Buffer.concat([
        Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4]),
        Buffer.from(address.split('.').map(Number)),
      ]),
    );
    socket.send(
      Buffer.concat([header, message.subarray(12, end), ...records]),
      from.port,
      from.address,
    );
  });
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
  return {
    server: `127.0.0.1:${socket.address().port}`,
    questions,
    close: () => new Promise<void>((resolve) => socket.close(() => resolve())),
  };
}

/** A loopback port with nothing listening on it (it was just closed). */
export async function closedPort(): Promise<number> {
  const server = createTcpServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

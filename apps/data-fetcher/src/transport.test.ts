// The transport against hostile hosts (section 5.4 rules 1 to 9; threats O1 to O4, O7 to O9, O11,
// O21). A local HTTPS server and a local DNS server play the outside world; nothing leaves the
// machine, because a transport with a fixture connects only to the fixture's address.
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  closedPort,
  makeCertificate,
  startDns,
  startProvider,
  type Certificate,
  type Dns,
  type Provider,
} from './fixtures.test-support.ts';
import {
  createLocator,
  createTransport,
  isHostName,
  probeOutcomeOf,
  type Fixture,
} from './transport.ts';

const HOST = 'weather.test';
const MAX = 64 * 1024;
let certificate: Certificate;
let other: Certificate;
/** For the name the lookup tests resolve: the certificate is checked against it. */
let named: Certificate;
beforeAll(() => {
  certificate = makeCertificate(HOST);
  other = makeCertificate('other.test');
  named = makeCertificate('feeds.example');
});

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((it) => it.close()));
});
async function provider(
  handler: Parameters<typeof startProvider>[1] = (_req, res) => res.end('{"ok":true}'),
  cert: Certificate = certificate,
): Promise<Provider> {
  const started = await startProvider(cert, handler);
  open.push(started);
  return started;
}
async function dns(answer: Parameters<typeof startDns>[0]): Promise<Dns> {
  const started = await startDns(answer);
  open.push(started);
  return started;
}
const fixture = (port: number, over: Partial<Fixture> = {}): Fixture => ({
  host: HOST,
  reach: { address: '127.0.0.1', port },
  ca: certificate.cert,
  ...over,
});

describe('a request', () => {
  it('is one plain GET for the name, asking for no compression and carrying nothing else', async () => {
    const server = await provider();
    const result = await createTransport({ fixture: fixture(server.port) }).get(
      HOST,
      '/v1/x?key=k&q=1,2',
      MAX,
    );
    expect(result).toEqual({ ok: true, status: 200, body: Buffer.from('{"ok":true}') });
    expect(server.requests).toHaveLength(1);
    const [seen] = server.requests;
    expect(seen?.method).toBe('GET');
    expect(seen?.url).toBe('/v1/x?key=k&q=1,2');
    expect(seen?.headers).toEqual({
      host: HOST,
      accept: 'application/json',
      'accept-encoding': 'identity',
      'user-agent': 'weather-client',
      connection: 'close',
    });
  });

  it('checks the certificate against the name, although it connects to an address', async () => {
    const wrongName = await provider(undefined, other);
    const transport = createTransport({ fixture: fixture(wrongName.port, { ca: other.cert }) });
    expect(await transport.get(HOST, '/', MAX)).toEqual({ ok: false, code: 'not_reachable' });
    expect(await transport.handshake(HOST)).toBe('not_reachable');
    expect(wrongName.requests).toHaveLength(0);
  });

  it('trusts no certificate it was not told to', async () => {
    const server = await provider();
    const transport = createTransport({ fixture: fixture(server.port, { ca: other.cert }) });
    expect(await transport.get(HOST, '/', MAX)).toEqual({ ok: false, code: 'not_reachable' });
    expect(server.requests).toHaveLength(0);
  });

  it('does not follow a redirect: it hands the status back and asks nothing more', async () => {
    const server = await provider((_req, res) => {
      res.writeHead(302, { Location: 'https://127.0.0.1/latest/meta-data/' });
      res.end();
    });
    const result = await createTransport({ fixture: fixture(server.port) }).get(HOST, '/', MAX);
    expect(result).toMatchObject({ ok: true, status: 302 });
    expect(server.requests).toHaveLength(1);
  });

  it('refuses a compressed answer it did not ask for, and decompresses nothing', async () => {
    const server = await provider((_req, res) => {
      res.writeHead(200, { 'Content-Encoding': 'gzip' });
      res.end(gzipSync(Buffer.alloc(8 * 1024 * 1024)));
    });
    const result = await createTransport({ fixture: fixture(server.port) }).get(HOST, '/', MAX);
    expect(result).toEqual({ ok: false, code: 'compressed' });
  });

  it('refuses a body longer than the limit, by its declared length and while reading', async () => {
    // The length is declared and no byte of the body follows: only the declared length can refuse.
    const declared = await provider((_req, res) => {
      res.writeHead(200, { 'Content-Length': String(MAX + 1) });
      res.flushHeaders();
    });
    const transport = (port: number) => createTransport({ fixture: fixture(port) });
    expect(await transport(declared.port).get(HOST, '/', MAX)).toEqual({
      ok: false,
      code: 'too_large',
    });

    let written = 0;
    const endless = await provider((_req, res) => {
      res.writeHead(200);
      const more = (): void => {
        written += 16 * 1024;
        if (!res.destroyed && res.write(Buffer.alloc(16 * 1024))) setImmediate(more);
      };
      res.on('drain', more);
      more();
    });
    expect(await transport(endless.port).get(HOST, '/', MAX)).toEqual({
      ok: false,
      code: 'too_large',
    });
    expect(written).toBeLessThan(64 * MAX);

    const exact = await provider((_req, res) => res.end(Buffer.alloc(MAX)));
    expect(await transport(exact.port).get(HOST, '/', MAX)).toMatchObject({ ok: true });
  });

  it.each([1, 4096, 64 * 1024])(
    'holds the limit to the byte for a body that comes in chunks of %i with no declared length',
    async (chunk) => {
      // One byte over would be copied into a buffer of the limit's size and lose its last byte.
      const streamed = (bytes: number) =>
        provider((_req, res) => {
          res.writeHead(200);
          const whole = Buffer.alloc(bytes, 'abc');
          for (let at = 0; at < bytes; at += chunk) res.write(whole.subarray(at, at + chunk));
          res.end();
        });
      const get = async (bytes: number) =>
        createTransport({ fixture: fixture((await streamed(bytes)).port) }).get(HOST, '/', MAX);
      const exact = await get(MAX);
      expect(exact.ok && exact.body.equals(Buffer.alloc(MAX, 'abc'))).toBe(true);
      expect(await get(MAX + 1)).toEqual({ ok: false, code: 'too_large' });
      expect(await get(MAX + 2)).toEqual({ ok: false, code: 'too_large' });
    },
  );

  it('gives up on a host that never answers, one that drips, and one that hangs up early', async () => {
    const limits = { connectMs: 300, headersMs: 300, totalMs: 600 };
    const silent = await provider(() => undefined);
    const transport = (port: number) => createTransport({ fixture: fixture(port), limits });
    const started = Date.now();
    expect(await transport(silent.port).get(HOST, '/', MAX)).toEqual({
      ok: false,
      code: 'not_reachable',
    });
    expect(Date.now() - started).toBeLessThan(1500);

    const dripping = await provider((_req, res) => {
      res.writeHead(200);
      const timer = setInterval(() => res.write('x'), 50);
      res.on('close', () => clearInterval(timer));
    });
    expect(await transport(dripping.port).get(HOST, '/', MAX)).toEqual({
      ok: false,
      code: 'not_reachable',
    });

    const cut = await provider((_req, res) => {
      res.writeHead(200, { 'Content-Length': '100' });
      res.write('half');
      setTimeout(() => res.destroy(), 20);
    });
    expect(await transport(cut.port).get(HOST, '/', MAX)).toEqual({
      ok: false,
      code: 'not_reachable',
    });
  });

  it('holds each time limit by itself: to connect, to the headers, and for a handshake', async () => {
    // A server that takes the TCP connection and never speaks TLS.
    const held: Socket[] = [];
    const mute = createTcpServer((socket) => held.push(socket));
    await new Promise<void>((resolve) => mute.listen(0, '127.0.0.1', resolve));
    open.push({
      close: () =>
        new Promise<void>((resolve) => {
          for (const socket of held) socket.destroy();
          mute.close(() => resolve());
        }),
    });
    const { port } = mute.address() as AddressInfo;
    const long = { connectMs: 30_000, headersMs: 30_000, totalMs: 30_000 };
    const within = async (ms: number, attempt: Promise<unknown>): Promise<unknown> => {
      const started = Date.now();
      const result = await attempt;
      expect(Date.now() - started).toBeLessThan(ms);
      return result;
    };
    const connect = createTransport({
      fixture: fixture(port),
      limits: { ...long, connectMs: 300 },
    });
    expect(await within(3000, connect.get(HOST, '/', MAX))).toEqual({
      ok: false,
      code: 'not_reachable',
    });
    expect(await within(3000, connect.handshake(HOST))).toBe('not_reachable');

    const silent = await provider(() => undefined);
    const headers = createTransport({
      fixture: fixture(silent.port),
      limits: { ...long, headersMs: 300 },
    });
    expect(await within(3000, headers.get(HOST, '/', MAX))).toEqual({
      ok: false,
      code: 'not_reachable',
    });
  });

  it('never rejects: a path Node refuses is one more failure word', async () => {
    const server = await provider();
    const transport = createTransport({ fixture: fixture(server.port) });
    const refused = { ok: false, code: 'not_reachable' };
    expect(await transport.get(HOST, '/a path with spaces', MAX)).toEqual(refused);
    expect(await transport.get(HOST, '/line\nbreak', MAX)).toEqual(refused);
    expect(server.requests).toHaveLength(0);
  });

  it('says nothing about where it went or what it sent when it fails', async () => {
    const port = await closedPort();
    const result = await createTransport({ fixture: fixture(port) }).get(
      HOST,
      '/v1/x?key=SECRETKEY',
      MAX,
    );
    expect(result).toEqual({ ok: false, code: 'not_reachable' });
    expect(JSON.stringify(result)).not.toMatch(/SECRETKEY|127\.0\.0\.1|weather\.test/);
  });
});

describe('a handshake', () => {
  it('proves the host is there and sends no request', async () => {
    const server = await provider();
    expect(await createTransport({ fixture: fixture(server.port) }).handshake(HOST)).toBeNull();
    // The server finishes its side of the handshake a moment after the client has hung up.
    await vi.waitFor(() => expect(server.connections()).toBe(1));
    expect(server.requests).toHaveLength(0);
  });
});

describe('the name as text (rule 1)', () => {
  it('accepts host names and nothing else', () => {
    for (const name of [
      'api.weatherapi.com',
      'weather.test',
      'a-b.c0.example',
      'xn--bcher-kva.example',
    ]) {
      expect(isHostName(name), name).toBe(true);
    }
    for (const name of [
      '',
      'localhost',
      'api',
      '127.0.0.1',
      '2130706433',
      '0x7f.0.0.1',
      '169.254.169.254',
      '10.0.0.5',
      '::1',
      '[::1]',
      '::ffff:127.0.0.1',
      'example.com.',
      'Example.com',
      'example.com:22',
      'user@example.com',
      'example.com/path',
      'exa mple.com',
      'example.com\n',
      'ex_ample.com',
      '-a.example.com',
      'a-.example.com',
      'example.123',
      'a..example.com',
      `${'a'.repeat(64)}.example.com`,
      `${'a.'.repeat(127)}com`,
      'bücher.example',
    ]) {
      expect(isHostName(name), JSON.stringify(name)).toBe(false);
    }
  });

  it('connects to nothing and asks no resolver for a name that is refused', async () => {
    const server = await provider();
    const resolver = await dns(() => ['93.184.216.34']);
    const transport = createTransport({
      fixture: fixture(server.port),
      dnsServers: [resolver.server],
    });
    for (const name of ['127.0.0.1', 'localhost', 'example.com:8443', '[::1]', 'Weather.test']) {
      expect(await transport.get(name, '/', MAX), name).toEqual({ ok: false, code: 'bad_host' });
      expect(await transport.handshake(name), name).toBe('bad_host');
    }
    expect(resolver.questions).toHaveLength(0);
    expect(server.connections()).toBe(0);
  });
});

describe('the lookup (rules 2 to 4)', () => {
  const NAME = 'feeds.example';
  async function ask(answer: Parameters<typeof startDns>[0], limits = {}) {
    const server = await provider(undefined, named);
    const resolver = await dns(answer);
    const transport = createTransport({
      fixture: fixture(server.port, { ca: named.cert }),
      dnsServers: [resolver.server],
      limits,
    });
    return { server, resolver, result: await transport.get(NAME, '/', MAX) };
  }

  it('asks once, for the absolute name, for IPv4 only, and then connects', async () => {
    const { server, resolver, result } = await ask(() => ['93.184.216.34']);
    expect(result).toMatchObject({ ok: true, status: 200 });
    expect(resolver.questions).toEqual([{ name: NAME, type: 1 }]);
    expect(server.requests[0]?.headers.host).toBe(NAME);
  });

  it('with no fixture, the place to connect to is the checked address itself, on port 443', async () => {
    // Nothing is connected here: this is the production path up to the connection, which is
    // then the same code the fixture tests drive (the address and port go to Node as they are).
    const resolver = await dns((_question, index) =>
      index === 0 ? ['93.184.216.34'] : ['10.0.0.5'],
    );
    const { locate } = createLocator({ dnsServers: [resolver.server] });
    expect(await locate(NAME)).toEqual({ ok: true, address: '93.184.216.34', port: 443 });
    expect(resolver.questions).toEqual([{ name: NAME, type: 1 }]);
    // The next question gets the private answer, and nothing to connect to.
    expect(await locate(NAME)).toEqual({ ok: false, code: 'not_public' });
    expect(await locate('localhost')).toEqual({ ok: false, code: 'bad_host' });
    expect(await locate('169.254.169.254')).toEqual({ ok: false, code: 'bad_host' });
  });

  it('connects to nothing when the name answers with an address that is not public', async () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.5',
      '172.30.0.3',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
    ]) {
      const { server, result } = await ask(() => [address]);
      expect(result, address).toEqual({ ok: false, code: 'not_public' });
      expect(server.connections(), address).toBe(0);
    }
  });

  it('connects to nothing when only one of several addresses is not public', async () => {
    const first = await ask(() => ['93.184.216.34', '10.0.0.5']);
    expect(first.result).toEqual({ ok: false, code: 'not_public' });
    const last = await ask(() => ['169.254.169.254', '93.184.216.34']);
    expect(last.result).toEqual({ ok: false, code: 'not_public' });
    expect(first.server.connections() + last.server.connections()).toBe(0);
  });

  it('leaves DNS rebinding no second question: the answer that was checked is the one used', async () => {
    // Public the first time, private every time after.
    const { server, resolver, result } = await ask((_question, index) =>
      index === 0 ? ['93.184.216.34'] : ['169.254.169.254'],
    );
    expect(result).toMatchObject({ ok: true });
    expect(resolver.questions).toHaveLength(1);
    expect(server.connections()).toBe(1);
  });

  it('gives up on a resolver that does not answer, and on a name that does not exist', async () => {
    const started = Date.now();
    const silent = await ask(() => 'silence', { resolveMs: 300 });
    expect(silent.result).toEqual({ ok: false, code: 'not_resolved' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect((await ask(() => 'none')).result).toEqual({ ok: false, code: 'not_resolved' });
    expect((await ask(() => [])).result).toEqual({ ok: false, code: 'not_resolved' });
    expect(silent.server.connections()).toBe(0);
  });
});

describe('a probe', () => {
  it('counts a connection and a refusal as an answer', async () => {
    const server = await provider();
    const transport = createTransport({ limits: { probeMs: 500 } });
    expect(await transport.probe({ host: '127.0.0.1', port: server.port })).toBe('answered');
    expect(await transport.probe({ host: '127.0.0.1', port: await closedPort() })).toBe('answered');
    // A probe sends no byte: the TLS server saw a connection open and close, and no handshake.
    expect(server.connections()).toBe(0);
  });

  it('counts only silence and "no route" as silent', () => {
    expect(probeOutcomeOf('ETIMEDOUT')).toBe('silent');
    expect(probeOutcomeOf('EHOSTUNREACH')).toBe('silent');
    expect(probeOutcomeOf('ENETUNREACH')).toBe('silent');
    for (const code of ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'EACCES', 'EPERM', undefined]) {
      expect(probeOutcomeOf(code), String(code)).toBe('answered');
    }
  });

  it('tries every address of a name: one that answers is an answer', async () => {
    const server = await provider();
    // Nothing listens on 127.0.0.2 at that port; the second address is the one that answers.
    const resolver = await dns(() => ['127.0.0.2', '127.0.0.1']);
    const transport = createTransport({ dnsServers: [resolver.server], limits: { probeMs: 500 } });
    expect(await transport.probe({ host: 'database.example', port: server.port })).toBe('answered');
  });

  it('proves nothing for a name that does not resolve', async () => {
    const resolver = await dns(() => 'none');
    const server = await provider();
    const transport = createTransport({
      fixture: fixture(server.port),
      dnsServers: [resolver.server],
    });
    expect(await transport.probe({ host: 'database.example', port: 5432 })).toBe('unresolved');
    expect(await transport.probe({ host: 'not a name', port: 5432 })).toBe('unresolved');
  });
});

describe('the fixture', () => {
  it('cannot name a real host or a public address', () => {
    const base = fixture(8443);
    expect(() => createTransport({ fixture: { ...base, host: 'api.weatherapi.com' } })).toThrow();
    expect(() => createTransport({ fixture: { ...base, host: 'test' } })).toThrow();
    for (const address of ['93.184.216.34', '8.8.8.8', 'weather.test', '::1', '']) {
      expect(
        () => createTransport({ fixture: { ...base, reach: { address, port: 8443 } } }),
        address,
      ).toThrow();
    }
    expect(() =>
      createTransport({ fixture: { ...base, reach: { address: '127.0.0.1', port: 0 } } }),
    ).toThrow();
    expect(() => createTransport({ fixture: base })).not.toThrow();
  });
});

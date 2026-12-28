// Run by transport-memory.process.test.ts in a Node of its own with a small heap: a local HTTPS
// server answers with a body of one-byte chunks, as many as the limit allows, and the transport
// fetches it. It prints the size it got, or dies of memory.
//   node --max-old-space-size=<MB> transport-memory.test-support.ts <key.pem> <cert.pem> <bytes>
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { createTransport } from './transport.ts';

const [keyFile = '', certFile = '', bytes = '0'] = process.argv.slice(2);
const total = Number(bytes);
const cert = readFileSync(certFile, 'utf8');
const server = createServer({ key: readFileSync(keyFile), cert }, (_req, res) => {
  // No Content-Length, so the body is chunked: every write is a chunk of its own on the wire.
  res.writeHead(200);
  let sent = 0;
  const more = (): void => {
    while (sent < total) {
      sent += 1;
      if (!res.write('x')) {
        res.once('drain', more);
        return;
      }
    }
    res.end();
  };
  more();
});
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  const transport = createTransport({
    fixture: { host: 'weather.test', reach: { address: '127.0.0.1', port }, ca: cert },
    limits: { totalMs: 120_000, headersMs: 60_000, connectMs: 60_000 },
  });
  void transport.get('weather.test', '/', total).then((result) => {
    process.stdout.write(result.ok ? `ok ${result.body.length}\n` : `failed ${result.code}\n`);
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
});

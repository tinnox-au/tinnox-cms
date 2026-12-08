// The build's smoke run of the fetcher (README.md 19.7 and 19.11): postbuild20-check-supervisor
// starts the image's fetcher with the image's own Node, as its unit does but on a socket in a
// temporary directory, and this asks it as the user it is run as. Not installed in the image.
// node:http only, and no request that would leave the machine: what it asks for is refused before
// any connection, or is the fetcher's own answer.
//
//   node fetcher-smoke.mjs <socket> asks <API origin> <file base>
//       as the supervisor's user in the fetcher's group: the fetcher says what it is and names
//       these two addresses, refuses an address under neither, and refuses a token for the file
//       host
//   node fetcher-smoke.mjs <socket> shut
//       as any other user: the socket cannot be opened
//   node fetcher-smoke.mjs <socket> relays <port>
//       against a second fetcher whose two addresses are http://127.0.0.1:<port> and
//       http://127.0.0.1:<port>/releases (plain http is taken on loopback only): this script is
//       that host, and asks through the fetcher. The built program then really relays, on the
//       image's own Node: a body of 3 MiB byte for byte, a range, the token to the API and its
//       Date back, a redirect handed back and not followed, a body that breaks off, and several
//       requests written on one connection, after which a request is still taken. No TLS: nothing
//       here can make a certificate.
import { createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';

const [socketPath, phase, apiOrigin, fileBase] = process.argv.slice(2);
let failed = 0;

function ask(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ socketPath, path, method: 'GET', agent: false, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
      // After 'end' this changes nothing; before it, the answer broke off.
      res.on('close', () => reject(new Error('the answer broke off')));
    });
    r.on('error', reject);
    r.end();
  });
}

function check(name, ok, detail = '') {
  if (!ok) {
    failed += 1;
    process.stdout.write(`fetcher smoke: FAIL ${name} ${detail}\n`);
  }
}

if (phase === 'asks') {
  const about = await ask('/v1/about');
  const said = about.status === 200 ? JSON.parse(about.body) : null;
  check(
    'about: the fetcher, protocol 1, with the two addresses of its unit',
    said !== null &&
      said.format === 'tinnox-fetcher' &&
      said.version === 1 &&
      said.apiOrigin === apiOrigin &&
      said.fileBase === fileBase,
    about.body,
  );
  const elsewhere = await ask('/v1/get', {
    'tinnox-fetch-url': 'https://elsewhere.invalid/player/update',
  });
  check(
    'an address under neither base is refused',
    elsewhere.status === 403 && elsewhere.headers['tinnox-fetcher-failure'] === 'destination',
    `${elsewhere.status} ${elsewhere.headers['tinnox-fetcher-failure']}`,
  );
  const loopback = await ask('/v1/get', {
    'tinnox-fetch-url': 'http://127.0.0.1:7421/local/health',
  });
  check(
    "the supervisor's own port is refused",
    loopback.status === 403 && loopback.headers['tinnox-fetcher-failure'] === 'destination',
    `${loopback.status} ${loopback.headers['tinnox-fetcher-failure']}`,
  );
  const token = await ask('/v1/get', {
    'tinnox-fetch-url': `${fileBase}/player-device-linux/keyset-1`,
    authorization: `Bearer ${'A'.repeat(43)}`,
  });
  check(
    'a token for the file host is refused',
    token.status === 403 && token.headers['tinnox-fetcher-failure'] === 'authorization',
    `${token.status} ${token.headers['tinnox-fetcher-failure']}`,
  );
  const post = await new Promise((resolve, reject) => {
    const r = http.request({ socketPath, path: '/v1/get', method: 'POST', agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
    });
    r.on('error', reject);
    r.end('x');
  });
  check('a POST is refused', post.statusCode === 405, post.statusCode);
} else if (phase === 'shut') {
  const opened = await ask('/v1/about').then(
    () => 'opened',
    (error) => error.code,
  );
  check('the socket is shut to this user', opened === 'EACCES', opened);
} else if (phase === 'relays') {
  const port = Number(apiOrigin);
  const origin = `http://127.0.0.1:${port}`;
  const file = Buffer.alloc(3 * 1024 * 1024);
  for (let i = 0; i < file.length; i += 1) file[i] = (i * 31 + (i >> 8)) & 0xff;
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const date = 'Tue, 08 Dec 2026 03:00:00 GMT';
  const seen = [];
  const host = http.createServer((req, res) => {
    seen.push({ url: req.url, authorization: req.headers.authorization ?? null });
    res.sendDate = false;
    if (req.url === '/player/update') {
      res.writeHead(200, { date, 'cache-control': 'no-store', 'content-type': 'application/json' });
      res.end('{"pointer":true}');
    } else if (req.url === '/releases/p/1/file') {
      const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0);
      res.writeHead(from > 0 ? 206 : 200, {
        'content-length': String(file.length - from),
        ...(from > 0 ? { 'content-range': `bytes ${from}-${file.length - 1}/${file.length}` } : {}),
      });
      res.end(file.subarray(from));
    } else if (req.url === '/releases/p/1/moved') {
      res.writeHead(302, { location: `${origin}/releases/p/1/file` });
      res.end();
    } else if (req.url === '/releases/p/1/broken') {
      res.writeHead(200, { 'content-length': String(file.length) });
      res.write(file.subarray(0, 100_000), () => res.destroy());
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => host.listen(port, '127.0.0.1', resolve));
  const get = (url, headers = {}) => ask('/v1/get', { 'tinnox-fetch-url': url, ...headers });
  const status = (answer) => answer.headers['tinnox-fetcher-status'];

  const whole = await get(`${origin}/releases/p/1/file`);
  check(
    'a body of 3 MiB, byte for byte',
    status(whole) === '200' && sha(whole.body) === sha(file),
    `${status(whole)} ${whole.body.length}`,
  );
  const part = await get(`${origin}/releases/p/1/file`, { range: 'bytes=3000000-' });
  check(
    'a range passed on and its part handed back',
    status(part) === '206' &&
      part.headers['content-range'] === `bytes 3000000-${file.length - 1}/${file.length}` &&
      sha(part.body) === sha(file.subarray(3_000_000)),
    `${status(part)} ${part.headers['content-range']}`,
  );
  const token = `Bearer ${'A'.repeat(43)}`;
  const pointer = await get(`${origin}/player/update`, {
    authorization: token,
    accept: 'application/json',
  });
  check(
    "the token to the API, and the API's own Date back",
    status(pointer) === '200' &&
      pointer.headers.date === date &&
      pointer.body.toString() === '{"pointer":true}' &&
      seen.at(-1).authorization === token,
    `${status(pointer)} ${pointer.headers.date}`,
  );
  const moved = await get(`${origin}/releases/p/1/moved`);
  check(
    'a redirect handed back, not followed',
    status(moved) === '302' && seen.at(-1).url === '/releases/p/1/moved',
    `${status(moved)} ${seen.at(-1).url}`,
  );
  const broken = await get(`${origin}/releases/p/1/broken`).then(
    (answer) => `ended cleanly with ${answer.body.length} bytes`,
    () => 'broke off',
  );
  check('a body that breaks off breaks the answer off', broken === 'broke off', broken);
  // Nine requests written at once on one connection: the first is answered, the rest never taken.
  const before = seen.length;
  const one = `GET /v1/get HTTP/1.1\r\nhost: x\r\ntinnox-fetch-url: ${origin}/player/update\r\n\r\n`;
  await new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    socket.once('error', reject);
    socket.once('close', resolve);
    socket.resume();
    socket.write(one.repeat(9));
  });
  check(
    'one request on one connection: the host was asked once',
    seen.length - before === 1,
    seen.length - before,
  );
  for (let i = 0; i < 9; i += 1) {
    const again = await get(`${origin}/player/update`);
    check(
      'a request is still taken after it',
      status(again) === '200',
      `${again.status} ${again.headers['tinnox-fetcher-failure']}`,
    );
  }
  await new Promise((resolve) => host.close(resolve));
} else {
  process.stdout.write(
    'usage: fetcher-smoke.mjs <socket> asks <API origin> <file base> | shut | relays <port>\n',
  );
  process.exit(64);
}

if (failed > 0) process.exit(1);
process.stdout.write(`fetcher smoke: ${phase} ok\n`);

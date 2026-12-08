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
import http from 'node:http';

const [socketPath, phase, apiOrigin, fileBase] = process.argv.slice(2);
let failed = 0;

function ask(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ socketPath, path, method: 'GET', agent: false, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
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
} else {
  process.stdout.write('usage: fetcher-smoke.mjs <socket> asks <API origin> <file base> | shut\n');
  process.exit(64);
}

if (failed > 0) process.exit(1);
process.stdout.write(`fetcher smoke: ${phase} ok\n`);

// The build's smoke run of the supervisor (README.md sections 17.6 and 19.4):
// postbuild20-check-supervisor starts the launcher with the image's own Node 20, as its unit does
// but on a temporary data root, the launcher starts the factory release's supervisor, and this
// runs against it. Not installed in the image. node:http only.
//
//   node build-smoke.mjs <port> write   the bundle, the refusals and every route family; leaves a
//                                       state record and an asset
//   node build-smoke.mjs <port> read    after a restart of the launcher: both are still there
// Both phases also ask the update status: the updater on, the running release the page's own.
import { createHash } from 'node:crypto';
import http from 'node:http';

const port = Number(process.argv[2]);
const phase = process.argv[3];
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
let failed = 0;

function req(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { Host: host, ...headers },
        setHost: false,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    r.on('error', reject);
    r.end(body);
  });
}

function check(name, ok, detail = '') {
  if (!ok) {
    failed += 1;
    process.stdout.write(`smoke: FAIL ${name} ${detail}\n`);
  }
}

const local = { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-Tinnox-Local': '1' };
const json = { ...local, 'Content-Type': 'application/json' };
const store = '11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222';
const clock = { floorMs: Date.UTC(2026, 11, 3, 4, 0, 0), offsetMs: 1234 };
const media = Buffer.alloc(3 * 1024 * 1024, 7);
const sha = createHash('sha256').update(media).digest('hex');
const put = (hash, bytes) =>
  req('PUT', `/local/assets/stores/${store}/${hash}?bytes=${bytes.length}`, {
    headers: { ...local, 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length) },
    body: bytes,
  });

// The release the page belongs to, from the element the release builder writes into it; the
// supervisor answers an alive report for another release, or for none, with 409.
const page = await req('GET', '/');
const meta = /<meta name="tinnox-release" content="([0-9]+)" \/>/.exec(page.body.toString());
const sequence = meta === null ? null : Number(meta[1]);
check('the page names its release', sequence !== null, page.body.length);

const status = await req('GET', '/local/update/status', { headers: local });
const update = status.status === 200 ? JSON.parse(status.body) : null;
check(
  'update status: the updater on, this release',
  update !== null && update.updater === 'on' && update.release.sequence === sequence,
  status.body,
);

if (phase === 'write') {
  let r = page;
  check('GET /', r.status === 200 && r.body.toString().startsWith('<!doctype html>'), r.status);
  check('security headers', r.headers['x-frame-options'] === 'DENY');
  check('no CORS header', !Object.keys(r.headers).some((h) => h.startsWith('access-control-')));
  r = await req('HEAD', '/');
  check('HEAD /', r.status === 200, r.status);
  r = await req('GET', '/%2e%2e/%2e%2e/etc/passwd');
  check('traversal refused', r.status !== 200, r.status);
  r = await req('GET', '/', { headers: { Host: `localhost:${port}` } });
  check('foreign Host refused', r.status === 421, r.status);
  r = await req('GET', '/local/state/clock', {
    headers: { ...local, Origin: 'http://evil.example' },
  });
  check('cross-origin refused', r.status === 403, r.status);
  r = await req('GET', '/local/state/clock', { headers: { Origin: origin } });
  check('no local header refused', r.status === 403, r.status);
  r = await req('POST', '/local/alive', {
    headers: json,
    body: JSON.stringify({ state: 'playing', sequence }),
  });
  check('alive', r.status === 200, r.status);
  r = await req('GET', '/local/health');
  check('health with alive', r.status === 200 && /"playing"/.test(r.body.toString()), r.body);
  r = await req('PUT', '/local/state/clock', { headers: json, body: '{not json' });
  check('bad JSON refused', r.status === 400, r.status);
  r = await req('PUT', '/local/state/clock', { headers: json, body: JSON.stringify({ clock }) });
  check('state write', r.status === 200, r.status);
  r = await req('POST', '/local/state/heartbeat-seq', { headers: json, body: '{"nowMs":1}' });
  check('heartbeat sequence', r.status === 200, r.status);
  r = await req('GET', '/local/state/registration', { headers: local });
  check('registration read', r.status === 200, r.status);
  r = await put(sha, media);
  check('3 MiB asset write', r.status === 200, r.status);
  r = await put('0'.repeat(64), media);
  check('wrong hash refused', r.status === 422, r.status);
  r = await req('GET', `/local/assets/stores/${store}/${sha}/entry`, { headers: local });
  check('asset entry', r.status === 200, r.status);
  r = await req('GET', '/local/assets/stores', { headers: local });
  check('store list', r.status === 200 && r.body.toString().includes(store), r.status);
  r = await req('GET', '/local/assets/estimate', { headers: local });
  // The supervisor answers {"estimate":null} when the file system cannot say: here it must say.
  const estimate = r.status === 200 ? JSON.parse(r.body).estimate : null;
  check('estimate', estimate !== null && estimate.usage >= media.length, r.body);
}

let r = await req('GET', '/local/state/clock', { headers: local });
check(
  'state read',
  r.status === 200 && JSON.stringify(JSON.parse(r.body).clock) === JSON.stringify(clock),
  r.body,
);
r = await req('GET', `/local/assets/stores/${store}/${sha}`, {
  headers: { ...local, Range: `bytes=${media.length - 10}-` },
});
check('asset range read', r.status === 206 && r.body.length === 10, r.status);
r = await req('GET', `/local/assets/stores/${store}/${sha}`, { headers: local });
check('asset whole read', createHash('sha256').update(r.body).digest('hex') === sha, r.status);

if (phase === 'read') {
  r = await req('DELETE', `/local/assets/stores/${store}`, { headers: local });
  check('store delete', r.status === 200, r.status);
  r = await req('POST', '/local/state/reset', { headers: local });
  check('state reset', r.status === 200, r.status);
}

process.stdout.write(
  failed === 0 ? `smoke: ${phase} passed\n` : `smoke: ${phase}: ${failed} failed\n`,
);
process.exit(failed === 0 ? 0 : 1);

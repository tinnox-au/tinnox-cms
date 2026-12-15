// Local server for the CMS-18 web page fixtures ("web pages on screens").
// Zero dependencies: node:http and node:https only. Usage:
//   node serve.mjs [--port 8090] [--host 127.0.0.1] [--port2 8091] [--tls-cert c.pem --tls-key k.pem]
// --port2 serves the same pages on a second port (0 turns it off), so a test harness and the page
// it frames can sit on different origins. --tls-cert and --tls-key (both or neither) serve https
// instead of http, as the end-to-end stack does (tests/e2e/support/web-fixtures.ts). stdout carries
// one JSON line per request (and one per /report body); the start-up banner goes to stderr.
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PAGES_DIR = join(ROOT, 'pages');
const STATIC_DIR = join(ROOT, 'static');

const { values: args } = parseArgs({
  options: {
    port: { type: 'string', default: '8090' },
    host: { type: 'string', default: '127.0.0.1' },
    port2: { type: 'string' },
    'tls-cert': { type: 'string' },
    'tls-key': { type: 'string' },
  },
});
const port = Number(args.port);
const port2 = args.port2 === undefined ? port + 1 : Number(args.port2);
if (!Number.isInteger(port) || !Number.isInteger(port2) || port < 1 || port2 < 0) {
  console.error('--port and --port2 must be whole numbers (--port2 0 turns the second port off)');
  process.exit(1);
}
if ((args['tls-cert'] === undefined) !== (args['tls-key'] === undefined)) {
  console.error('--tls-cert and --tls-key go together');
  process.exit(1);
}
const tls =
  args['tls-cert'] === undefined
    ? null
    : { cert: readFileSync(args['tls-cert']), key: readFileSync(args['tls-key']) };
const scheme = tls === null ? 'http' : 'https';

// Pages are the .html files in pages/, served at /<name>. Per-page extras:
// headers (response headers), status (response status).
const PAGE_OPTIONS = {
  'refuse-xfo': { headers: { 'X-Frame-Options': 'DENY' } },
  'refuse-csp': { headers: { 'Content-Security-Policy': "frame-ancestors 'none'" } },
  'error-404': { status: 404 },
  'error-500': { status: 500 },
};
const pageNames = new Set(
  readdirSync(PAGES_DIR)
    .filter((f) => f.endsWith('.html'))
    .map((f) => f.slice(0, -'.html'.length)),
);
// Pages that the server fills in or answers in its own way are not plain files.
const SPECIAL = new Set(['slow']);

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));
const header = (req, name) => req.headers[name] ?? null;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(body);
}
const sendJson = (res, status, value, extra) =>
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value), extra);

// Replaces {{key}} in a page with an escaped value.
function fill(html, values) {
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => escapeHtml(values[key] ?? ''));
}
const readPage = (name) => readFileSync(join(PAGES_DIR, `${name}.html`), 'utf8');

let seq = 0;
function apiData() {
  const t = Date.now() / 1000;
  seq += 1;
  return {
    seq,
    time: new Date().toISOString(),
    value: Math.round(50 + 40 * Math.sin(t / 7) + 8 * Math.sin(t * 1.7)),
  };
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
    });
    req.on('end', () =>
      resolve({ text: Buffer.concat(chunks).toString('utf8'), truncated: size > limit }),
    );
    req.on('error', () => resolve({ text: '', truncated: false }));
  });
}

async function handleReport(req, res) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (req.method === 'OPTIONS') return send(res, 204, 'text/plain', '', cors);
  if (req.method !== 'POST') return send(res, 405, 'text/plain', 'POST only', { Allow: 'POST' });
  const { text, truncated } = await readBody(req);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { unparsed: text.slice(0, 2000) };
  }
  log({ type: 'report', port: req.socket.localPort, truncated, body });
  return send(res, 204, 'text/plain', '', cors);
}

function handleSlow(res, url) {
  const asked = Number(url.searchParams.get('ms'));
  const ms = Number.isFinite(asked) && asked >= 0 ? Math.min(asked, 600_000) : 20_000;
  const requestedAt = new Date().toISOString();
  const timer = setTimeout(() => {
    const html = fill(readPage('slow'), { ms, requestedAt, answeredAt: new Date().toISOString() });
    send(res, 200, 'text/html; charset=utf-8', html);
  }, ms);
  res.on('close', () => clearTimeout(timer));
}

function handleStatic(res, name) {
  const file = join(STATIC_DIR, name);
  if (!/^[\w][\w.-]*$/.test(name) || !existsSync(file))
    return send(res, 404, 'text/plain', 'Not found');
  const type = MIME[extname(name)] ?? 'application/octet-stream';
  return send(res, 200, type, readFileSync(file));
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://fixture.invalid');
  const path = url.pathname;
  log({
    type: 'request',
    port: req.socket.localPort,
    method: req.method,
    path: path + url.search,
    referer: header(req, 'referer'),
    origin: header(req, 'origin'),
    userAgent: header(req, 'user-agent'),
    secFetchSite: header(req, 'sec-fetch-site'),
    secFetchDest: header(req, 'sec-fetch-dest'),
    secFetchMode: header(req, 'sec-fetch-mode'),
    cookie: req.headers.cookie ? 'yes' : 'no',
  });

  if (path === '/report') return handleReport(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // The fake sign-in form posts here. The body is never read or kept.
    if (req.method === 'POST' && path === '/login') {
      req.resume();
      const html = fill(readPage('login'), {
        note: 'Nothing was sent anywhere and nothing was stored.',
      });
      return send(res, 200, 'text/html; charset=utf-8', html);
    }
    return send(res, 405, 'text/plain', 'Method not allowed', { Allow: 'GET, HEAD' });
  }

  if (path === '/favicon.ico') return send(res, 204, 'text/plain', ''); // keeps browser consoles quiet
  if (path === '/') return send(res, 302, 'text/plain', '', { Location: '/index' });
  if (path === '/api/data') return sendJson(res, 200, apiData());
  if (path === '/api/data-cors') {
    return sendJson(res, 200, apiData(), { 'Access-Control-Allow-Origin': '*' });
  }
  if (path === '/login-wall') return send(res, 302, 'text/plain', '', { Location: '/login' });
  if (path === '/hang') return; // accept the request and never answer
  if (path === '/slow') return handleSlow(res, url);
  if (path === '/download.txt') {
    return send(
      res,
      200,
      'text/plain; charset=utf-8',
      'Synthetic download from the hostile fixture.\n',
      {
        'Content-Disposition': 'attachment; filename="fixture-download.txt"',
      },
    );
  }
  if (path.startsWith('/static/')) return handleStatic(res, path.slice('/static/'.length));

  const name = path.slice(1);
  if (name === 'frame-host') {
    // The harness learns the two ports from this JSON element.
    const config = `<script id="config" type="application/json">${JSON.stringify({ port, port2 })}</script>`;
    const html = readFileSync(join(ROOT, 'frame-host.html'), 'utf8');
    return send(
      res,
      200,
      'text/html; charset=utf-8',
      html.replace(/<script id="config"[^>]*>[\s\S]*?<\/script>/, config),
    );
  }
  if (pageNames.has(name) && !SPECIAL.has(name)) {
    const options = PAGE_OPTIONS[name] ?? {};
    return send(
      res,
      options.status ?? 200,
      'text/html; charset=utf-8',
      fill(readPage(name), {}),
      options.headers,
    );
  }
  return send(res, 404, 'text/plain', 'Not found');
}

function start(listenPort) {
  const listener = (req, res) => {
    handle(req, res).catch((error) => {
      log({ type: 'server-error', message: String(error) });
      if (!res.headersSent) send(res, 500, 'text/plain', 'Server error');
    });
  };
  const server = tls === null ? createServer(listener) : createTlsServer(tls, listener);
  server.listen(listenPort, args.host);
  return server;
}

const servers = [start(port)];
if (port2 > 0) servers.push(start(port2));

const addresses = [args.host];
if (args.host === '0.0.0.0') {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) addresses.push(a.address);
  }
}
for (const address of addresses) {
  const ports = port2 > 0 ? `${port} and ${port2}` : `${port}`;
  console.error(
    `fixtures at ${scheme}://${address}:${port}/index (ports ${ports}); harness at /frame-host`,
  );
}

function stop() {
  for (const server of servers) {
    server.close();
    server.closeAllConnections(); // frees requests held open by /hang and /slow
  }
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Build helper for the wayfinding phone page. Plain Node code; no dependencies beyond Vite.
import { constants, existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The synthetic site the page loads in `vite dev` and `vite preview` when nothing else is named. */
export const DEFAULT_DEV_MAP_DIR = join(APP_DIR, 'dev-map');

/** The three files of a format 1 map, by their fixed names. */
export const MAP_FILE_NAMES = Object.freeze(['roads.geojson', 'places.geojson', 'areas.geojson']);

/**
 * The one more name served under /map/: a format 2 map, one file. It is served from this name
 * inside the directory WAYFINDING_DEV_SITE_DIR names (resolveDevSiteDir), never from a path in a
 * request, and is a 404 when that is not set. infra/dev/Caddyfile.wayfinding serves it the same
 * way from the same variable.
 */
export const SITE_FILE_NAME = 'site.json';

// Matched against the raw request path, before any decoding, so `%2e%2e` or `%2f` cannot name
// another file: anything that is not exactly one of these three paths is refused.
const MAP_PATH = /^\/map\/(?:(roads|places|areas)\.geojson|(site)\.json)$/;

/**
 * The page's Content-Security-Policy, word for word. index.html carries it in a <meta> element
 * (assertPolicyMeta) and every response carries it as a header (HEADER_POLICY).
 */
export const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'";

/**
 * The policy as a response header: POLICY, and frame-ancestors, which a <meta> policy cannot
 * set. The header is what holds MapLibre's worker: a worker started from a same-origin URL takes
 * its policy from its own response, not from the page that starts it, so without the header the
 * worker would run with no script-src and no connect-src at all.
 */
export const HEADER_POLICY = `${POLICY}; frame-ancestors 'none'`;

/**
 * Response headers of every response of `vite dev` and `vite preview`
 * (infra/dev/Caddyfile.wayfinding sends the same; src/build-checks.test.ts reads both).
 */
export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': HEADER_POLICY,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // The page asks for the position on its own origin only; nothing may use camera or microphone.
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
});

/**
 * The directory the dev and preview servers serve /map/* from: WAYFINDING_DEV_MAP_DIR when it is
 * set, which must be an absolute path to a directory, and otherwise the synthetic dev-map/.
 */
export function resolveDevMapDir(value) {
  if (value === undefined || value === '') return DEFAULT_DEV_MAP_DIR;
  if (!isAbsolute(value)) {
    throw new Error('WAYFINDING_DEV_MAP_DIR must be an absolute path');
  }
  let isDirectory;
  try {
    isDirectory = statSync(value).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new Error('WAYFINDING_DEV_MAP_DIR is not a directory');
  return value;
}

/**
 * The directory the dev and preview servers serve /map/site.json from (the file `site.json` in
 * it): WAYFINDING_DEV_SITE_DIR when it is set, which must be an absolute path to a directory with
 * a regular file called site.json in it, not a symbolic link; and otherwise none (then
 * /map/site.json is a 404 and the page falls back to the three format 1 files). Checked here, at
 * start-up, so a link is refused with a clear error and not by a 404 on every request. The
 * messages name the variable and never repeat what it holds.
 */
export function resolveDevSiteDir(value) {
  if (value === undefined || value === '') return null;
  if (!isAbsolute(value)) {
    throw new Error('WAYFINDING_DEV_SITE_DIR must be an absolute path');
  }
  let isDirectory;
  try {
    isDirectory = statSync(value).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new Error('WAYFINDING_DEV_SITE_DIR is not a directory');
  let entry;
  try {
    entry = lstatSync(join(value, SITE_FILE_NAME));
  } catch {
    throw new Error(`WAYFINDING_DEV_SITE_DIR has no ${SITE_FILE_NAME}`);
  }
  if (entry.isSymbolicLink()) {
    throw new Error(
      `The ${SITE_FILE_NAME} in WAYFINDING_DEV_SITE_DIR is a symbolic link, which is refused`,
    );
  }
  if (!entry.isFile()) {
    throw new Error(`The ${SITE_FILE_NAME} in WAYFINDING_DEV_SITE_DIR is not a regular file`);
  }
  return value;
}

/** The API's public map prefix (MAP_PREFIX of the contracts), the one thing forwarded to an API. */
const API_PREFIX = '/map/v1';

/**
 * The API the dev and preview servers forward `/map/v1/*` to, from WAYFINDING_DEV_API: a local
 * address only (`http://127.0.0.1:<port>`, `http://localhost:<port>` or `http://[::1]:<port>`,
 * nothing after the port), and null when it is unset, when no request is forwarded and a link
 * does not open. Only that prefix is forwarded, never a map file, and never to another host.
 */
export function resolveDevApiOrigin(value) {
  if (value === undefined || value === '') return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('WAYFINDING_DEV_API must be an address such as http://127.0.0.1:4000');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    url.protocol !== 'http:' ||
    !local ||
    url.port === '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== '' ||
    value !== `http://${url.host}`
  ) {
    throw new Error('WAYFINDING_DEV_API must be a local address such as http://127.0.0.1:4000');
  }
  return url.origin;
}

/** The proxy option of Vite's dev and preview servers for that API: only `/map/v1`. */
export function devApiProxy(origin) {
  return origin === null
    ? undefined
    : { [API_PREFIX]: { target: origin, changeOrigin: false, secure: false } };
}

/**
 * What the /map/* handler answers for a raw request path, or null when the path is not under
 * /map/ (the server then goes on as usual). The file name comes from MAP_FILE_NAMES, never from
 * the request.
 */
export function mapFileFor(rawUrl) {
  const path = (rawUrl ?? '').split(/[?#]/, 1)[0] ?? '';
  if (path !== '/map' && !path.startsWith('/map/')) return null;
  // The public route of the API: the page's POST of a link's token. Left to the server, which
  // forwards it to WAYFINDING_DEV_API when that is set (vite.config.ts) and answers 404 otherwise.
  if (path.startsWith(`${API_PREFIX}/`)) return null;
  const match = MAP_PATH.exec(path);
  if (match === null) return { status: 404 };
  if (match[2] !== undefined) return { status: 200, name: SITE_FILE_NAME };
  const name = MAP_FILE_NAMES.find((file) => file === `${match[1]}.geojson`);
  return name === undefined ? { status: 404 } : { status: 200, name };
}

/** The most a served map file may be: the largest format 2 document (the page's own limit). */
export const MAX_SERVED_BYTES = 8 * 1024 * 1024;

/**
 * The bytes of a map file, or null when it is missing, is not a regular file, or is larger than
 * MAX_SERVED_BYTES. The file is opened without following a link (O_NOFOLLOW) and without blocking (O_NONBLOCK, so a named pipe under a map name cannot hang a request, and is refused as not a regular file), and what is checked
 * (`fstat`) and read is that open file, so nothing can be put in its place between the check and
 * the read: a symbolic link, which could point at any file this user can read, is refused.
 * Only the file itself is looked at: a map directory that is a link, or is under one, is
 * followed, since the person who starts the server names it.
 */
async function readMapFile(path) {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_SERVED_BYTES) return null;
    return await handle.readFile();
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * A connect middleware that sets SECURITY_HEADERS on every response of the server, the ones the
 * server answers itself included (the page, its scripts, MapLibre's worker, a 404), and serves
 * the three map files of `dir`, and `site.json` of `siteDir` as /map/site.json, with Cache-Control: no-store.
 */
function wayfindingMiddleware(dir, siteDir) {
  return (req, res, next) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    const answer = mapFileFor(req.url);
    if (answer === null) {
      next();
      return;
    }
    const send = (status, type, body) => {
      res.statusCode = status;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', type);
      res.end(body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(405, 'text/plain; charset=utf-8', 'Method not allowed\n');
      return;
    }
    if (answer.status !== 200) {
      send(404, 'text/plain; charset=utf-8', 'Not found\n');
      return;
    }
    const isSite = answer.name === SITE_FILE_NAME;
    const path = isSite
      ? siteDir === null
        ? null
        : join(siteDir, SITE_FILE_NAME)
      : join(dir, answer.name);
    if (path === null) {
      send(404, 'text/plain; charset=utf-8', 'Not found\n');
      return;
    }
    void readMapFile(path).then((bytes) => {
      if (bytes === null) send(404, 'text/plain; charset=utf-8', 'Not found\n');
      else {
        send(
          200,
          isSite ? 'application/json' : 'application/geo+json',
          req.method === 'HEAD' ? '' : bytes,
        );
      }
    });
  };
}

// The two checks below read HTML with patterns, not with a parser, so each accepts one plain way
// of writing what it allows and refuses everything else: a page written another way fails the
// build, and nothing is accepted because a pattern and a browser read it differently.

// name="value" attributes, double-quoted, with no quote or angle bracket inside a value.
const ATTRIBUTES = String.raw`(?:[\t\n\f\r ]+[a-zA-Z][a-zA-Z0-9-]*="[^"<>]*")*`;
// A comment as a browser ends it: at the first --> or --!>, and <!--> and <!---> are whole
// comments. Only one that ends with --> is taken as a comment.
const COMMENT = String.raw`<!--(?!-?>)(?:(?!--!?>)[^])*-->`;
const GAP = new RegExp(String.raw`(?:[\t\n\f\r ]|${COMMENT})*`, 'y');
const OPENING = [
  /<!doctype html>/iy,
  new RegExp(String.raw`<html${ATTRIBUTES}[\t\n\f\r ]*>`, 'y'),
  /<head>/y,
];
const META = new RegExp(String.raw`<meta${ATTRIBUTES}[\t\n\f\r ]*/?>`, 'y');
const POLICY_META =
  /<meta[\t\n\f\r ]+http-equiv="Content-Security-Policy"[\t\n\f\r ]+content="([^"<>]*)"[\t\n\f\r ]*\/?>/y;
const POLICY_META_FORM = '<meta http-equiv="Content-Security-Policy" content="..." />';

/**
 * Throws unless the HTML carries the policy where a browser applies it to the whole page:
 * exactly one Content-Security-Policy meta element, whose content is POLICY word for word, in
 * <head>, with nothing before it but comments and other <meta> elements, so no script, link or
 * style element comes first and no element can hold it as text. A policy in a comment, in
 * <body> or after a script is not one; a second policy element anywhere is refused too.
 */
export function assertPolicyMeta(html) {
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const match = pattern.exec(html);
    if (match !== null) at = pattern.lastIndex;
    return match;
  };
  const found = () => JSON.stringify(html.slice(at, at + 60));
  for (const pattern of OPENING) {
    take(GAP);
    if (take(pattern) === null) {
      throw new Error(
        `index.html must open with <!doctype html>, <html ...> and <head>, in lower case with name="value" attributes, so that the place of its Content-Security-Policy meta element can be checked; found ${found()}`,
      );
    }
  }
  for (;;) {
    take(GAP);
    const policy = take(POLICY_META);
    if (policy !== null) {
      if (policy[1] === POLICY) break;
      throw new Error(
        `The Content-Security-Policy meta element of index.html must carry POLICY of build/wayfinding-plugin.mjs word for word; found ${JSON.stringify(policy[1])}`,
      );
    }
    const meta = take(META);
    if (meta === null) {
      throw new Error(
        `index.html must carry ${POLICY_META_FORM} in <head>, with only comments and other <meta name="value" ...> elements before it (no script, link, style or title); found ${found()}`,
      );
    }
    if (/content-security-policy/i.test(meta[0])) {
      throw new Error(
        `Write the Content-Security-Policy meta element of index.html as ${POLICY_META_FORM}: these two attributes, in this order; found ${JSON.stringify(meta[0])}`,
      );
    }
  }
  const rest = html.slice(at).replace(new RegExp(COMMENT, 'g'), '');
  if (/http-equiv\s*=\s*["']?\s*content-security-policy/i.test(rest)) {
    throw new Error('index.html must contain exactly one Content-Security-Policy meta element');
  }
}

const EXTERNAL_SCRIPT =
  /<script((?:[\t\n\f\r ]+[a-zA-Z][a-zA-Z0-9-]*(?:="[^"<>]*")?)*)[\t\n\f\r ]*><\/script>/iy;

/**
 * Throws when the HTML holds a script that is not an external one. Wherever the text "<script"
 * stands, a comment included, it must begin an empty element written
 * <script ... src="..."></script>, with one src attribute that names a file: a script with no
 * src, with an attribute that only looks like one (x-src), or with code inside it is refused.
 * The policy (script-src 'self') would block an inline script anyway; the build refuses it so
 * that the policy never has to be loosened to make one work. Not seen: an event handler
 * attribute (onclick="..."), which the policy blocks as well.
 */
export function assertNoInlineScript(html) {
  for (const { index } of html.matchAll(/<script/gi)) {
    EXTERNAL_SCRIPT.lastIndex = index;
    const attributes = EXTERNAL_SCRIPT.exec(html)?.[1] ?? '';
    const sources = [
      ...attributes.matchAll(/[\t\n\f\r ]+([a-zA-Z][a-zA-Z0-9-]*)(?:="([^"<>]*)")?/g),
    ]
      .filter(([, name]) => name.toLowerCase() === 'src')
      .map(([, , value]) => value ?? '');
    if (sources.length !== 1 || sources[0] === '') {
      throw new Error(
        `index.html must not contain an inline script: write every script as <script type="module" src="..."></script>, with nothing inside it; found ${JSON.stringify(html.slice(index, index + 60))}`,
      );
    }
  }
}

/**
 * Throws when a built file is a map file. A deployed stage 1A does not exist: the map is served
 * only by the dev and preview servers and the development Caddy edge, so a .geojson in the build
 * output would mean a map was bundled by mistake.
 */
export function assertNoMapFile(files) {
  const found = files.filter((file) => /\.(geo)?json$/i.test(file));
  if (found.length > 0) {
    throw new Error(`The build output must not contain map files: ${found.join(', ')}`);
  }
}

/**
 * Text of the page's developer paths, each written once in src/: the class of the list of the
 * checker's findings, the warning count's words, and two sentences of the files mode. The public
 * build holds none of them (assertBuildText); src/build-checks.test.ts holds that each is still
 * in the source, so a sentence reworded there cannot slip past this list.
 */
export const DEVELOPER_TEXT_MARKERS = Object.freeze([
  'finding-list',
  ' about the map',
  'The map files could not be read',
  'Export it again',
]);

/**
 * A finding of the format 1 checker alone (packages/domain/src/wayfinding-import.ts). Format 1
 * comes only through the files mode, so the public build holds none of that checker or of the
 * converter behind it: a visitor's phone does not download what it cannot reach.
 */
export const FORMAT_1_MARKERS = Object.freeze(['roads_cross_without_junction']);

/**
 * Text of tables the page has no use for: an API route of the portal or the player, and a
 * permission key of the roles (packages/domain/src/permissions.ts). No build holds any.
 */
export const FOREIGN_TABLE_MARKERS = Object.freeze(['/api/', '/player/', 'content.write']);

/**
 * Throws when a script or page of the build holds a foreign table, or, in the public build
 * (`developerText` false), any developer text or any of the format 1 checker. `read` gives a
 * built file's text by its name.
 */
export function assertBuildText(files, read, developerText) {
  const markers = developerText
    ? FOREIGN_TABLE_MARKERS
    : [...FOREIGN_TABLE_MARKERS, ...DEVELOPER_TEXT_MARKERS, ...FORMAT_1_MARKERS];
  const found = files
    .filter((file) => /\.(?:m?js|html)$/.test(file))
    .flatMap((file) => {
      const text = read(file);
      return markers.filter((marker) => text.includes(marker)).map((m) => `${file}: "${m}"`);
    });
  if (found.length > 0) {
    throw new Error(
      `The ${developerText ? 'files' : 'public'} build holds text it must not (README.md, "The public build and the files build"): ${found.join(', ')}`,
    );
  }
}

/**
 * The licences of the libraries the page's script carries, shipped beside the page under these
 * names (MapLibre's BSD-3 notice asks for it; zod's MIT notice too).
 */
export const LICENCE_FILES = Object.freeze({
  'licences/maplibre-gl.txt': ['maplibre-gl', 'LICENSE.txt'],
  'licences/zod.txt': ['zod', 'LICENSE'],
});

/** A file of an installed package, found as Node finds the package: up from this app. */
function packageFile(name, file) {
  for (let dir = APP_DIR; ; dir = dirname(dir)) {
    const path = join(dir, 'node_modules', name, file);
    if (existsSync(path)) return path;
    if (dirname(dir) === dir) throw new Error(`${name}/${file} is not installed`);
  }
}

function listFiles(dir, root = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, root));
    else out.push(relative(root, full).split(sep).join('/'));
  }
  return out;
}

/**
 * `developerText`: true for `vite dev` and the files build, false for the public build
 * (vite.config.ts), which closeBundle then checks for developer text.
 */
export function wayfindingPlugin({ mapDir, siteDir = null, developerText = false }) {
  let outDir = join(APP_DIR, 'dist');
  let isBuild = false;
  return {
    name: 'tinnox-wayfinding',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    // Added before Vite's own middlewares, so the headers are on every response and /map/* never
    // reaches Vite's static file serving.
    configureServer(server) {
      server.middlewares.use(wayfindingMiddleware(mapDir, siteDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(wayfindingMiddleware(mapDir, siteDir));
    },
    transformIndexHtml: {
      // Before Vite's own changes: in `vite dev` it puts its client script first in <head>, so
      // index.html is checked as it is written. The built page is checked in closeBundle.
      order: 'pre',
      handler(html) {
        assertPolicyMeta(html);
        assertNoInlineScript(html);
        return html;
      },
    },
    generateBundle() {
      for (const [fileName, [name, file]] of Object.entries(LICENCE_FILES)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(packageFile(name, file)) });
      }
    },
    closeBundle() {
      if (!isBuild) return;
      const files = listFiles(outDir);
      if (!files.includes('index.html')) throw new Error('build produced no index.html');
      const html = readFileSync(join(outDir, 'index.html'), 'utf8');
      assertPolicyMeta(html);
      assertNoInlineScript(html);
      assertNoMapFile(files);
      assertBuildText(files, (file) => readFileSync(join(outDir, file), 'utf8'), developerText);
      const missing = Object.keys(LICENCE_FILES).filter((file) => !files.includes(file));
      if (missing.length > 0) throw new Error(`The build must ship ${missing.join(', ')}`);
    },
  };
}

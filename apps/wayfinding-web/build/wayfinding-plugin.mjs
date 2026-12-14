// Build helper for the wayfinding phone page. Plain Node code; no dependencies beyond Vite.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The synthetic site the page loads in `vite dev` and `vite preview` when nothing else is named. */
export const DEFAULT_DEV_MAP_DIR = join(APP_DIR, 'dev-map');

/** The only files served under /map/: the three files of a map, by their fixed names. */
export const MAP_FILE_NAMES = Object.freeze(['roads.geojson', 'places.geojson', 'areas.geojson']);

// Matched against the raw request path, before any decoding, so `%2e%2e` or `%2f` cannot name
// another file: anything that is not exactly one of these three paths is refused.
const MAP_PATH = /^\/map\/(roads|places|areas)\.geojson$/;

/** Response headers for `vite dev` and `vite preview` (infra/dev/Caddyfile.wayfinding sends the same). */
export const SECURITY_HEADERS = Object.freeze({
  // frame-ancestors cannot be set from a <meta> policy; this header adds only that directive,
  // so it never loosens the meta policy.
  'Content-Security-Policy': "frame-ancestors 'none'",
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
    throw new Error(`WAYFINDING_DEV_MAP_DIR must be an absolute path, not ${value}`);
  }
  let isDirectory;
  try {
    isDirectory = statSync(value).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new Error(`WAYFINDING_DEV_MAP_DIR is not a directory: ${value}`);
  return value;
}

/**
 * What the /map/* handler answers for a raw request path, or null when the path is not under
 * /map/ (the server then goes on as usual). The file name comes from MAP_FILE_NAMES, never from
 * the request.
 */
export function mapFileFor(rawUrl) {
  const path = (rawUrl ?? '').split(/[?#]/, 1)[0] ?? '';
  if (path !== '/map' && !path.startsWith('/map/')) return null;
  const match = MAP_PATH.exec(path);
  if (match === null) return { status: 404 };
  const name = MAP_FILE_NAMES.find((file) => file === `${match[1]}.geojson`);
  return name === undefined ? { status: 404 } : { status: 200, name };
}

/** A connect middleware that serves the three map files of `dir` with Cache-Control: no-store. */
function mapFilesMiddleware(dir) {
  return (req, res, next) => {
    const answer = mapFileFor(req.url);
    if (answer === null) {
      next();
      return;
    }
    const send = (status, type, body) => {
      res.statusCode = status;
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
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
    readFile(join(dir, answer.name)).then(
      (bytes) => send(200, 'application/geo+json', req.method === 'HEAD' ? '' : bytes),
      () => send(404, 'text/plain; charset=utf-8', 'Not found\n'),
    );
  };
}

/**
 * Throws when the HTML contains a script element without a src attribute. The page's
 * Content-Security-Policy (script-src 'self') would block it anyway; the build refuses it so the
 * policy never has to be loosened to make one work.
 */
export function assertNoInlineScript(html) {
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
    throw new Error('The built index.html must not contain an inline script');
  }
}

/** Throws when the HTML has no Content-Security-Policy meta element. */
export function assertPolicyMeta(html) {
  if (!/<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]+"/i.test(html)) {
    throw new Error('index.html must contain the Content-Security-Policy meta element');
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

function listFiles(dir, root = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, root));
    else out.push(relative(root, full).split(sep).join('/'));
  }
  return out;
}

export function wayfindingPlugin({ mapDir }) {
  let outDir = join(APP_DIR, 'dist');
  let isBuild = false;
  return {
    name: 'tinnox-wayfinding',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    // Added before Vite's own middlewares, so /map/* never reaches its static file serving.
    configureServer(server) {
      server.middlewares.use(mapFilesMiddleware(mapDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(mapFilesMiddleware(mapDir));
    },
    transformIndexHtml(html) {
      assertPolicyMeta(html);
      return html;
    },
    closeBundle() {
      if (!isBuild) return;
      const files = listFiles(outDir);
      if (!files.includes('index.html')) throw new Error('build produced no index.html');
      const html = readFileSync(join(outDir, 'index.html'), 'utf8');
      assertPolicyMeta(html);
      assertNoInlineScript(html);
      assertNoMapFile(files);
    },
  };
}

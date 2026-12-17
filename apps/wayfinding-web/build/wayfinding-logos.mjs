// The logos of the demo shopping centre, served by `vite dev` and `vite preview` as
// /map/logos/<ref>.svg from the folder `logos` inside WAYFINDING_DEV_SITE_DIR, the folder
// /map/site.json comes from (wayfinding-plugin.mjs). A plain Node helper with no dependencies.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { SECURITY_HEADERS } from './wayfinding-plugin.mjs';

/** The most a logo may be: they are small marks, not pictures. */
export const MAX_LOGO_BYTES = 16 * 1024;

// Matched against the raw request path, before any decoding: a reference is letters, digits,
// dots, hyphens and underscores, starting with a letter or a digit, so no slash, no `%` and no
// `..` at the start can name another file.
const LOGO_PATH = /^\/map\/logos\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})\.svg$/;

/** The reference a raw request path asks a logo for, or null when it is not a logo path. */
export function logoRefFor(rawUrl) {
  const path = (rawUrl ?? '').split(/[?#]/, 1)[0] ?? '';
  return LOGO_PATH.exec(path)?.[1] ?? null;
}

/**
 * The bytes of a logo file, or null when it is missing, is not a regular file (a link, a named
 * pipe, a folder), or is larger than MAX_LOGO_BYTES. Opened without following a link and without
 * blocking, and what is checked is the open file, as the map files are.
 */
async function readLogo(path) {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_LOGO_BYTES) return null;
    return await handle.readFile();
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * A connect middleware for /map/logos/<ref>.svg, to be added before the wayfinding plugin's own
 * (which answers every other /map/ path). Anything else, and every path when `siteDir` is null,
 * is left to the next one.
 */
export function logosMiddleware(siteDir) {
  return (req, res, next) => {
    const ref = siteDir === null ? null : logoRefFor(req.url);
    if (ref === null) {
      next();
      return;
    }
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Method not allowed\n');
      return;
    }
    void readLogo(join(siteDir, 'logos', `${ref}.svg`)).then((bytes) => {
      res.statusCode = bytes === null ? 404 : 200;
      res.setHeader('Content-Type', bytes === null ? 'text/plain; charset=utf-8' : 'image/svg+xml');
      res.end(bytes === null ? 'Not found\n' : req.method === 'HEAD' ? '' : bytes);
    });
  };
}

/** A Vite plugin that serves the logos; list it before `wayfindingPlugin`. */
export function wayfindingLogosPlugin({ siteDir = null }) {
  return {
    name: 'tinnox-wayfinding-logos',
    configureServer(server) {
      server.middlewares.use(logosMiddleware(siteDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(logosMiddleware(siteDir));
    },
  };
}

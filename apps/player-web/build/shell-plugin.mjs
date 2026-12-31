// Build helper for the browser player. Plain Node code; no dependencies beyond Vite.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = resolve(APP_DIR, '..', '..');
const DEFAULT_API_ORIGIN = 'http://localhost:4000';
const HTML_PLACEHOLDER = '__API_ORIGIN__';
const HTML_ROOT = '<html lang="en-AU">';
const SW_PLACEHOLDER = '__TINNOX_SHELL_MANIFEST__';
const SW_FILE = 'sw.js';

/**
 * Reads VITE_API_BASE_URL (process environment or apps/player-web/.env*) and returns
 * its origin. Refuses anything that is not a plain http(s) origin, because the value
 * is written into the Content-Security-Policy.
 */
export function resolveApiOrigin(mode) {
  const env = loadEnv(mode, APP_DIR, 'VITE_');
  const raw = env.VITE_API_BASE_URL ?? DEFAULT_API_ORIGIN;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`VITE_API_BASE_URL is not a URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('VITE_API_BASE_URL must use http or https');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('VITE_API_BASE_URL must not contain credentials');
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error(
      'VITE_API_BASE_URL must be an origin only, for example https://api.example.test',
    );
  }
  if (mode === 'production' && url.protocol === 'http:' && !isLoopback(url.hostname)) {
    throw new Error('VITE_API_BASE_URL must use https unless it is a loopback address');
  }
  return url.origin;
}

function isLoopback(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * The platform the bundle is built for (docs/linux-player-build-plan.md, step 9), from
 * VITE_PLAYER_PLATFORM (process environment or apps/player-web/.env*): `browser` when it is unset,
 * or `device` for the Linux device, whose supervisor serves the page and keeps its state and
 * media. Anything else is refused.
 */
export function resolvePlayerPlatform(mode) {
  const env = loadEnv(mode, APP_DIR, 'VITE_');
  const value = env.VITE_PLAYER_PLATFORM ?? '';
  if (value === '' || value === 'browser') return 'browser';
  if (value === 'device') return 'device';
  throw new Error('VITE_PLAYER_PLATFORM must be browser, device or unset');
}

/** Where each platform's build goes: the browser's stays in dist, which the web image copies. */
export function outDirFor(platform) {
  return platform === 'device' ? 'dist-device' : 'dist';
}

// The module the player's wiring imports its platform from, and the one the device build loads in
// its place (src/platform/selected.ts says why).
const SELECTED = join(APP_DIR, 'src', 'platform', 'selected.ts');
const SELECTED_DEVICE = join(APP_DIR, 'src', 'platform', 'selected-device.ts');

/** Swaps src/platform/selected.ts for selected-device.ts in the device build. */
export function platformPlugin(platform) {
  return {
    name: 'tinnox-player-platform',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (platform !== 'device') return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved !== null && resolved.id === SELECTED ? SELECTED_DEVICE : null;
    },
  };
}

// The modules only one platform may hold, as repository paths (build checks below). The device
// build's modules: its platform, its transport and stores, and the supervisor's route tables. The
// browser build's: IndexedDB (idb-store.ts and the idb package), Cache Storage (cache-assets.ts),
// the service worker's registration, and its platform.
const DEVICE_ONLY_MODULES = [
  /^apps\/player-web\/src\/platform\/(selected-device|device-[a-z-]+|local-transport)\.ts$/,
  /^packages\/player-state\/src\/(state-routes|asset-routes|alive-route|update-route|web-routes|closures-route)\.ts$/,
];
const BROWSER_ONLY_MODULES = [
  /^apps\/player-web\/src\/platform\/(selected|browser-platform|idb-store|cache-assets|sw-register)\.ts$/,
  /(^|\/)node_modules\/idb\//,
];

/**
 * Throws when a bundle built for `platform` holds a module only the other platform may hold, so
 * the browser build provably carries no device code and the device build no IndexedDB, Cache
 * Storage or service worker code. `moduleIds` are the absolute ids of every chunk's modules.
 */
export function assertPlatformModules(platform, moduleIds) {
  const refused = platform === 'device' ? BROWSER_ONLY_MODULES : DEVICE_ONLY_MODULES;
  const found = moduleIds
    .map((id) =>
      relative(REPO_DIR, id.split('?')[0] ?? id)
        .split(sep)
        .join('/'),
    )
    .filter((path) => refused.some((pattern) => pattern.test(path)));
  if (found.length > 0) {
    throw new Error(
      `the ${platform} build must not hold ${found.join(', ')}: each build holds the code of its own platform only (src/platform/selected.ts)`,
    );
  }
}

/** The ids of the modules of every chunk of a bundle. */
function bundleModuleIds(bundle) {
  return Object.values(bundle).flatMap((item) => (item.type === 'chunk' ? item.moduleIds : []));
}

/**
 * Throws when the HTML contains a script element without a src attribute. The player's
 * Content-Security-Policy (script-src 'self') would block it anyway; the build refuses it
 * so the policy never has to be loosened to make one work.
 */
export function assertNoInlineScript(html) {
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
    throw new Error('The built index.html must not contain an inline script');
  }
}

/**
 * Throws when the built worker chunk imports another chunk. The worker is registered as a
 * classic script (src/platform/sw-register.ts), which cannot import, so sw.js must hold all its
 * code: a helper in sw/ imported by the page as well would become a shared chunk.
 */
export function assertSelfContainedWorker(chunk) {
  if (chunk === undefined || chunk.type !== 'chunk') {
    throw new Error(`the build produced no ${SW_FILE} chunk`);
  }
  const imported = [...chunk.imports, ...chunk.dynamicImports];
  if (imported.length > 0) {
    throw new Error(
      `${SW_FILE} must be one self-contained script, but it imports ${imported.join(', ')}. Import the helpers of sw/ from sw/sw.ts only, so the build inlines them.`,
    );
  }
}

/** The one directive of the page's policy that lets it make a frame (CMS-18, section 3.1). */
export const FRAME_POLICY = 'frame-src https:';

/**
 * Throws unless the page's Content-Security-Policy lets it frame exactly `https:` and connect to
 * exactly 'self' and `apiOrigin`. Web pages on screens widened the policy by that one directive
 * (docs/portal-v2/stage-c-web-pages.md, section 3.1): a wider `frame-src` would let the page
 * frame the device's own http origin or a `data:` document, and `connect-src` must not have
 * grown with it.
 */
export function assertFramePolicy(html, apiOrigin) {
  const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1];
  if (policy === undefined) throw new Error('the page has no Content-Security-Policy');
  const directives = policy.split(';').map((directive) => directive.trim());
  const named = (name) => directives.filter((directive) => directive.split(/\s+/)[0] === name);
  const frames = named('frame-src');
  if (frames.length !== 1 || frames[0] !== FRAME_POLICY) {
    throw new Error(`the page's Content-Security-Policy must hold exactly "${FRAME_POLICY}"`);
  }
  if (named('child-src').length > 0) {
    throw new Error("the page's Content-Security-Policy must not hold child-src");
  }
  const connects = named('connect-src');
  if (connects.length !== 1 || connects[0] !== `connect-src 'self' ${apiOrigin}`) {
    throw new Error(
      "the page's Content-Security-Policy must let it connect to 'self' and the API origin only",
    );
  }
  if (!directives.includes("default-src 'self'")) {
    throw new Error("the page's Content-Security-Policy must hold default-src 'self'");
  }
}

/** Response headers for `vite dev` and `vite preview` (a production proxy must send the same). */
export const SECURITY_HEADERS = Object.freeze({
  // frame-ancestors cannot be set from a <meta> policy; this header adds only that directive,
  // so it never loosens the meta policy.
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
});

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
 * The page's build checks and, for the browser, the service worker's file list. The device build
 * has no service worker: its page is served by the supervisor on the device.
 */
export function shellPlugin({ apiOrigin, platform = 'browser' }) {
  let outDir = join(APP_DIR, outDirFor(platform));
  let isBuild = false;
  // Set once the bundle passed generateBundle: a build that failed there writes nothing, and
  // closeBundle, which still runs, must not hide the failure behind a missing index.html.
  let generated = false;
  return {
    name: 'tinnox-player-shell',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    transformIndexHtml(html) {
      if (!html.includes(HTML_PLACEHOLDER)) {
        throw new Error(
          `index.html must contain ${HTML_PLACEHOLDER} in its Content-Security-Policy`,
        );
      }
      const page = html.replaceAll(HTML_PLACEHOLDER, apiOrigin);
      if (platform !== 'device') return page;
      // The device's page holds the input rules' styles before any script runs: a pinch in that
      // moment would stay, since the rules then stop the one that undoes it (CMS-118, I1).
      if (!page.includes(HTML_ROOT)) throw new Error(`index.html must begin with ${HTML_ROOT}`);
      return page.replace(HTML_ROOT, '<html lang="en-AU" class="input-held">');
    },
    generateBundle(_options, bundle) {
      assertPlatformModules(platform, bundleModuleIds(bundle));
      if (platform === 'device') {
        if (bundle[SW_FILE] !== undefined)
          throw new Error(`the device build must not hold ${SW_FILE}`);
      } else {
        assertSelfContainedWorker(bundle[SW_FILE]);
      }
      generated = true;
    },
    closeBundle() {
      if (!isBuild || !generated) return;
      const files = listFiles(outDir).filter((file) => file !== SW_FILE && !file.endsWith('.map'));
      if (!files.includes('index.html')) throw new Error('build produced no index.html');
      const page = readFileSync(join(outDir, 'index.html'), 'utf8');
      assertNoInlineScript(page);
      assertFramePolicy(page, apiOrigin);
      if (platform === 'device') return;
      const hash = createHash('sha256');
      for (const file of files) {
        hash.update(file);
        hash.update('\0');
        hash.update(readFileSync(join(outDir, file)));
        hash.update('\0');
      }
      const swPath = join(outDir, SW_FILE);
      const source = readFileSync(swPath, 'utf8');
      const occurrences = source.split(SW_PLACEHOLDER).length - 1;
      if (occurrences !== 1) {
        throw new Error(
          `expected exactly one ${SW_PLACEHOLDER} in ${SW_FILE}, found ${occurrences}`,
        );
      }
      hash.update(source);
      const manifest = {
        version: hash.digest('hex').slice(0, 16),
        files: files.map((file) => `/${file}`),
      };
      writeFileSync(
        swPath,
        source.replace(SW_PLACEHOLDER, encodeURIComponent(JSON.stringify(manifest))),
      );
    },
  };
}

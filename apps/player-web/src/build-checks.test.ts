import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertNoInlineScript,
  assertPlatformModules,
  assertSelfContainedWorker,
  resolvePlayerPlatform,
} from '../build/shell-plugin.mjs';
import config from '../vite.config.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const REPO_DIR = join(APP_DIR, '..', '..');

describe('[B9.2] player build checks', () => {
  it('refuses an inline script in the built page, and accepts external ones', () => {
    expect(() => {
      assertNoInlineScript('<html><script>alert(1)</script></html>');
    }).toThrow(/inline script/);
    expect(() => {
      assertNoInlineScript('<script type="module">import "./x.js"</script>');
    }).toThrow(/inline script/);
    expect(() => {
      assertNoInlineScript(
        '<script type="module" crossorigin src="/assets/index-abc.js"></script>',
      );
    }).not.toThrow();
  });

  it('refuses a worker bundle that imports a chunk, since the worker is a classic script', () => {
    expect(() => {
      assertSelfContainedWorker({
        type: 'chunk',
        imports: ['assets/deadline-abc.js'],
        dynamicImports: [],
      });
    }).toThrow(/sw\.js must be one self-contained script, but it imports assets\/deadline-abc\.js/);
    expect(() => {
      assertSelfContainedWorker({ type: 'chunk', imports: [], dynamicImports: ['assets/x.js'] });
    }).toThrow(/self-contained/);
    expect(() => {
      assertSelfContainedWorker(undefined);
    }).toThrow(/no sw\.js chunk/);
    expect(() => {
      assertSelfContainedWorker({ type: 'chunk', imports: [], dynamicImports: [] });
    }).not.toThrow();
  });

  // What `vite` (development) and `vite preview` (a production build) are configured to send,
  // read from the configuration they load, not from the constant it spreads (SEC-5 of the group F
  // review): a server line without its headers fails here.
  it('[S25.2] serves anti-framing and no-sniff headers in dev and preview', () => {
    const expected = {
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    };
    const dev = config({ command: 'serve', mode: 'development' });
    const preview = config({ command: 'serve', mode: 'production', isPreview: true });
    expect(dev.server?.headers).toMatchObject(expected);
    expect(preview.preview?.headers).toMatchObject(expected);
  });
});

// docs/linux-player-build-plan.md, step 9: one source, two builds. Each holds the code of its own
// platform only, and the device flag changes nothing in the browser build.
describe('the browser and device builds', () => {
  const at = (path: string): string => join(REPO_DIR, path);

  it('refuses device code in the browser build', () => {
    for (const path of [
      'apps/player-web/src/platform/selected-device.ts',
      'apps/player-web/src/platform/device-platform.ts',
      'apps/player-web/src/platform/device-state-store.ts',
      'apps/player-web/src/platform/local-transport.ts',
      'packages/player-state/src/state-routes.ts',
      'packages/player-state/src/asset-routes.ts',
      'packages/player-state/src/alive-route.ts',
      'packages/player-state/src/update-route.ts',
    ]) {
      expect(() => {
        assertPlatformModules('browser', [at('apps/player-web/src/app.ts'), at(path)]);
      }, path).toThrow(/the browser build must not hold/);
    }
    expect(() => {
      assertPlatformModules('browser', [
        at('apps/player-web/src/platform/idb-store.ts'),
        at('packages/player-state/src/records.ts'),
        at('node_modules/idb/build/index.js'),
      ]);
    }).not.toThrow();
  });

  it('refuses IndexedDB, Cache Storage and service worker code in the device build', () => {
    for (const path of [
      'apps/player-web/src/platform/selected.ts',
      'apps/player-web/src/platform/browser-platform.ts',
      'apps/player-web/src/platform/idb-store.ts',
      'apps/player-web/src/platform/cache-assets.ts',
      'apps/player-web/src/platform/sw-register.ts',
      'node_modules/idb/build/index.js',
    ]) {
      expect(() => {
        assertPlatformModules('device', [at(path)]);
      }, path).toThrow(/the device build must not hold/);
    }
    expect(() => {
      assertPlatformModules('device', [
        at('apps/player-web/src/platform/device-platform.ts'),
        at('packages/player-state/src/state-routes.ts'),
      ]);
    }).not.toThrow();
  });

  it('reads the platform from VITE_PLAYER_PLATFORM and refuses any other value', () => {
    try {
      vi.stubEnv('VITE_PLAYER_PLATFORM', '');
      expect(resolvePlayerPlatform('production')).toBe('browser');
      vi.stubEnv('VITE_PLAYER_PLATFORM', 'browser');
      expect(resolvePlayerPlatform('production')).toBe('browser');
      vi.stubEnv('VITE_PLAYER_PLATFORM', 'device');
      expect(resolvePlayerPlatform('production')).toBe('device');
      vi.stubEnv('VITE_PLAYER_PLATFORM', 'android');
      expect(() => resolvePlayerPlatform('production')).toThrow(/VITE_PLAYER_PLATFORM/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  describe('built for real', { timeout: 60_000 }, () => {
    let dir: string;

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), 'player-builds-'));
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    });

    /** Builds the player with VITE_PLAYER_PLATFORM set to `flag` into `name`; its files by path. */
    async function buildWith(flag: string, name: string): Promise<Map<string, Buffer>> {
      vi.stubEnv('VITE_PLAYER_PLATFORM', flag);
      vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test');
      const outDir = join(dir, name);
      await build({
        root: APP_DIR,
        configFile: join(APP_DIR, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true },
      });
      const files = new Map<string, Buffer>();
      const walk = async (at: string): Promise<void> => {
        for (const entry of await readdir(at, { withFileTypes: true })) {
          const path = join(at, entry.name);
          if (entry.isDirectory()) await walk(path);
          else files.set(relative(outDir, path), await readFile(path));
        }
      };
      await walk(outDir);
      return files;
    }

    const scripts = (files: Map<string, Buffer>): string =>
      [...files]
        .filter(([path]) => path.endsWith('.js'))
        .map(([, bytes]) => bytes.toString('utf8'))
        .join('\n');

    it('builds the browser player byte for byte the same with the flag unset or browser', async () => {
      const unset = await buildWith('', 'unset');
      const browser = await buildWith('browser', 'browser');
      expect([...unset.keys()].sort()).toEqual([...browser.keys()].sort());
      for (const [path, bytes] of unset) expect(browser.get(path)?.equals(bytes), path).toBe(true);
      expect(unset.has('sw.js')).toBe(true);
      const code = scripts(unset);
      expect(code).not.toContain('/local/');
      expect(code).not.toContain('player-device/');
    });

    it('builds the device player with no service worker, IndexedDB or Cache Storage', async () => {
      const device = await buildWith('device', 'device');
      expect(device.has('index.html')).toBe(true);
      expect(device.has('sw.js')).toBe(false);
      const code = scripts(device);
      expect(code).toContain('player-device/');
      for (const word of ['indexedDB', 'caches.', 'serviceWorker']) {
        expect(code, word).not.toContain(word);
      }
    });
  });
});

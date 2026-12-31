import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertFramePolicy,
  assertNoInlineScript,
  assertPlatformModules,
  FRAME_POLICY,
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

// Web pages on screens (CMS-18; docs/portal-v2/stage-c-web-pages.md, section 3.1): the page's
// policy lets it frame `https:` addresses and nothing else, in both builds, and `connect-src` did
// not grow with it. On the device that is what keeps the page from framing its own http origin.
describe('[B23.7] the page’s policy for frames', () => {
  const ORIGIN = 'https://api.example.test';
  const pageWith = async (change: (policy: string) => string = (policy) => policy) => {
    const html = (await readFile(join(APP_DIR, 'index.html'), 'utf8')).replaceAll(
      '__API_ORIGIN__',
      ORIGIN,
    );
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(policy).not.toBe('');
    return html.replace(policy, change(policy));
  };

  it('the page both builds are made from frames https: only, and connects to itself and the API only', async () => {
    const html = await pageWith();
    expect(FRAME_POLICY).toBe('frame-src https:');
    expect(html).toContain(
      "connect-src 'self' https://api.example.test; frame-src https:; worker-src",
    );
    expect(() => {
      assertFramePolicy(html, ORIGIN);
    }).not.toThrow();
  });

  it('refuses a page that may frame more, or connect to more', async () => {
    const wider: readonly (readonly [string, (policy: string) => string, RegExp])[] = [
      ['any address', (p) => p.replace('frame-src https:', 'frame-src *'), /frame-src https:/],
      [
        'http too',
        (p) => p.replace('frame-src https:', 'frame-src https: http:'),
        /frame-src https:/,
      ],
      [
        'data: too',
        (p) => p.replace('frame-src https:', 'frame-src https: data:'),
        /frame-src https:/,
      ],
      [
        'the device’s own origin',
        (p) => p.replace('frame-src https:', "frame-src https: 'self'"),
        /frame-src https:/,
      ],
      ['no directive', (p) => p.replace(' frame-src https:;', ''), /frame-src https:/],
      ['a second directive', (p) => `${p}; frame-src *`, /frame-src https:/],
      ['child-src', (p) => `${p}; child-src *`, /child-src/],
      [
        'a wider connect-src',
        (p) => p.replace(`connect-src 'self' ${ORIGIN}`, `connect-src 'self' ${ORIGIN} https:`),
        /connect to 'self' and the API origin only/,
      ],
      ['no default-src', (p) => p.replace("default-src 'self'; ", ''), /default-src 'self'/],
    ];
    for (const [what, change, message] of wider) {
      const html = await pageWith(change);
      expect(() => {
        assertFramePolicy(html, ORIGIN);
      }, what).toThrow(message);
    }
    expect(() => {
      assertFramePolicy('<!doctype html><title>x</title>', ORIGIN);
    }).toThrow(/no Content-Security-Policy/);
  });
});

// The release tool (scripts/player-release/build.ts), build-device-app.sh and the image guard
// read the built page as text, comments included, and refuse it unless the frame directive is
// there exactly once. Vite keeps the page's comments, so a comment that names the directive
// would make all three refuse every build (the review of CMS-18 step 4 found one).
describe('the page as the release tool and the image read it', () => {
  it('names the frame directive once, in the policy, in the source and in both builds', async () => {
    const asText = (html: string): string[] => html.match(/frame-src[^;"]*/g) ?? [];
    expect(asText(await readFile(join(APP_DIR, 'index.html'), 'utf8'))).toEqual([
      'frame-src https:',
    ]);
    for (const platform of ['browser', 'device'] as const) {
      const outDir = await mkdtemp(join(tmpdir(), `player-frame-policy-${platform}-`));
      try {
        vi.stubEnv('VITE_PLAYER_PLATFORM', platform === 'device' ? 'device' : '');
        await build({
          root: APP_DIR,
          mode: 'production',
          logLevel: 'silent',
          build: { outDir, emptyOutDir: true },
        });
        expect(asText(await readFile(join(outDir, 'index.html'), 'utf8')), platform).toEqual([
          'frame-src https:',
        ]);
      } finally {
        vi.unstubAllEnvs();
        await rm(outDir, { recursive: true, force: true });
      }
    }
  }, 120_000);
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
      'packages/player-state/src/web-routes.ts',
      'packages/player-state/src/closures-route.ts',
      'apps/player-web/src/platform/device-web.ts',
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
      expect(unset.get('index.html')?.toString()).not.toContain('input-held');
      const code = scripts(unset);
      expect(code).not.toContain('/local/');
      expect(code).not.toContain('player-device/');
    });

    it('builds the device player with no service worker, IndexedDB or Cache Storage', async () => {
      const device = await buildWith('device', 'device');
      expect(device.has('index.html')).toBe(true);
      expect(device.has('sw.js')).toBe(false);
      // The input rules' styles hold before any script runs (docs/wayfinding-kiosk-design.md, I1).
      expect(device.get('index.html')?.toString()).toContain(
        '<html lang="en-AU" class="input-held">',
      );
      const code = scripts(device);
      expect(code).toContain('player-device/');
      // The image build deletes the maps (infra/player-image/build-device-app.sh).
      expect(code).not.toContain('sourceMappingURL=');
      for (const word of ['indexedDB', 'caches.', 'serviceWorker']) {
        expect(code, word).not.toContain(word);
      }
    });
  });
});

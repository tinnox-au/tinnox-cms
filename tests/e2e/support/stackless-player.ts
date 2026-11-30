/**
 * The player's own page with no service behind it: its index.html and stylesheet, read from
 * apps/player-web, and in place of its module script a bundle of the player's information
 * screens (player-screens.ts), the app renderer and the measurements of rendering-probes.ts.
 * Request interception serves the files, so nothing is started. Used by the stackless checks of
 * tests/playwright.layout.config.ts.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { buildSync } from 'esbuild';
import type * as StacklessBrowser from './stackless-browser.ts';

/** What the bundle puts on `globalThis.Stackless`; page.evaluate reaches it through this type. */
export type StacklessModule = typeof StacklessBrowser;

// Not stack.ts's repoRoot: that module loads the API's configuration, which these checks need not.
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const ORIGIN = 'http://player.test';

let bundle: string | null = null;

function playerBundle(): string {
  bundle ??=
    buildSync({
      entryPoints: [join(repoRoot, 'tests', 'e2e', 'support', 'stackless-browser.ts')],
      bundle: true,
      format: 'iife',
      globalName: 'Stackless',
      // A module script's top-level names are not global; the tests reach it here.
      footer: { js: 'globalThis.Stackless = Stackless;' },
      write: false,
      logLevel: 'silent',
    }).outputFiles[0]?.text ?? '';
  return bundle;
}

/** Opens the player's index.html on `page`, with the bundle as its module script. */
export async function openPlayerPage(page: Page): Promise<void> {
  const served: Record<string, { body: string; contentType: string }> = {
    '/': {
      body: readFileSync(join(repoRoot, 'apps', 'player-web', 'index.html'), 'utf8'),
      contentType: 'text/html',
    },
    '/src/styles.css': {
      body: readFileSync(join(repoRoot, 'apps', 'player-web', 'src', 'styles.css'), 'utf8'),
      contentType: 'text/css',
    },
    '/src/index.ts': { body: playerBundle(), contentType: 'text/javascript' },
  };
  await page.route(`${ORIGIN}/**`, (route) => {
    const file = served[new URL(route.request().url()).pathname];
    return file === undefined ? route.abort() : route.fulfill(file);
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => 'Stackless' in globalThis);
}

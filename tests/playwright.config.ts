import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { API_URL, MAP_URL, PLAYER_URL, PORTAL_URL } from './e2e/support/urls.ts';

/**
 * End-to-end tests: real Keycloak sign-in, real API process, real media worker
 * container, production builds of the portal and the player (the player's service
 * worker only exists in a build). Needs `npm run infra:up`, `db:migrate`, `db:seed -- --second-org`.
 * The API, portal (5173), player (5174) and map page (5177) are started here and must not
 * already run.
 *
 * Traces and videos are off: they would record the sign-in form.
 */

// The builds must be production builds even when the shell has exported the repository
// .env (NODE_ENV=development). With NODE_ENV=development, `vite build` sets
// import.meta.env.PROD to false: the player then never registers its service worker (no
// offline reload) and the portal bundle keeps its development-only /styleguide page.
const BUILD_ENV = { NODE_ENV: 'production' };

// The player build writes its API origin into the bundle and its Content-Security-Policy, and
// reads it from VITE_API_BASE_URL in the shell or in apps/player-web/.env* (shell-plugin.mjs).
// Set here, it wins over both, so the browser player sends its device token to the E2E API only;
// global set-up checks API_URL is loopback (EAX-09), which it could not do for a value the
// build reads before global set-up runs.
const PLAYER_BUILD_ENV = { ...BUILD_ENV, VITE_API_BASE_URL: API_URL };

/**
 * With E2E_PART=<n>, only the spec files tests/e2e-parts.json lists in part n: CI runs each part
 * on a runner of its own (.github/workflows/e2e.yml), and the End-to-end job merges the parts'
 * result files (npm run e2e:merge-parts) before the results gate reads the whole suite. The part
 * goes into the report's metadata, so the merge can tell the parts apart. Unset, the whole suite.
 */
function partOfSuite(): { testMatch?: string[]; metadata?: Record<string, number> } {
  const part = process.env['E2E_PART'];
  if (part === undefined || part === '') return {};
  const { parts } = JSON.parse(
    readFileSync(new URL('./e2e-parts.json', import.meta.url), 'utf8'),
  ) as { parts: string[][] };
  const files = /^[1-9]\d*$/.test(part) ? parts[Number(part) - 1] : undefined;
  if (files === undefined) {
    throw new Error(`E2E_PART=${part}: tests/e2e-parts.json has parts 1 to ${parts.length}`);
  }
  return {
    testMatch: files.map((file) => `**/${file}`),
    metadata: { e2ePart: Number(part), e2eParts: parts.length },
  };
}

export default defineConfig({
  ...partOfSuite(),
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['json', { outputFile: './.run/e2e-results.json' }]],
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  use: {
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm run build -w @tinnox/portal && npm run preview -w @tinnox/portal',
      cwd: '..',
      env: BUILD_ENV,
      url: `${PORTAL_URL}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run build -w @tinnox/player-web && npm run preview -w @tinnox/player-web',
      cwd: '..',
      env: PLAYER_BUILD_ENV,
      url: `${PLAYER_URL}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    // The map page's public build on its own origin, MAP_URL, which is the API's MAP_ORIGIN
    // (27-wayfinding-journey.spec.ts). Its preview server forwards only /map/v1/* to the API,
    // as the map host's edge does, and sends the edge's headers (apps/wayfinding-web/README.md).
    {
      command: `npm run build -w @tinnox/wayfinding-web && npm run preview -w @tinnox/wayfinding-web -- --host ${new URL(MAP_URL).hostname} --port ${new URL(MAP_URL).port}`,
      cwd: '..',
      env: { ...BUILD_ENV, WAYFINDING_DEV_API: API_URL },
      url: `${MAP_URL}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});

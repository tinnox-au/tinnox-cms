import { playwright } from '@vitest/browser-playwright';
import { configDefaults, defineConfig } from 'vitest/config';
import {
  CI_RETRIES,
  VITEST_PROJECT_FILES,
  type VitestProject,
} from './scripts/lib/vitest-projects.ts';
import { INTEGRATION_PART_ONE, partSequencer } from './scripts/lib/integration-parts.ts';
import { componentAxeCommands } from './tests/support/component-axe.ts';

/**
 * Four projects:
 * - unit: pure tests, no services. `npm test`, which runs the process project after it.
 * - process: the tests that start and kill real processes (*.process.test.ts, *.kill.test.ts),
 *   after the unit project and one file at a time. `npm test`. One file drives the device player
 *   in headless Chromium (apps/player-supervisor/src/update/device-update.process.test.ts), so it
 *   needs `npx playwright install chromium` once too.
 * - component: portal components rendered in headless Chromium (the portal relies on browser
 *   features such as the popover attribute, so no simulated DOM). `npm run test:component`;
 *   needs `npx playwright install chromium` once.
 * - integration: needs PostgreSQL from infra/docker-compose.yml. `npm run test:integration`
 *   Files run one at a time because they share one test database.
 * Browser end-to-end tests are Playwright tests under tests/e2e (`npm run test:e2e`).
 * The files each project runs are listed in scripts/lib/vitest-projects.ts, which check:controls
 * and npm run mutations read too.
 *
 * In CI (CI set, as GitHub Actions sets it) the unit, process and component projects try a failed
 * test again (CI_RETRIES in scripts/lib/vitest-projects.ts), so a flaky test shows as flaky, not
 * as a failure; the results reporter fails it unless tests/skip-allowlist.json quarantines it.
 * `CI=true npm test` does the same locally.
 *
 * A part of a run split across runners also writes its blob report to .vitest/blob, so that
 * `npx vitest --merge-reports` checks the parts together: CI runs the integration tests in two
 * parts so (.github/workflows/ci.yml). VITEST_SHARD names the part as `<index>/<count>` and
 * turns the blob report on; Vitest's --shard, given the same value, picks the part's files:
 * `VITEST_SHARD=1/2 npm run test:integration -- --shard=1/2`. The integration files are split by
 * run time (scripts/lib/integration-parts.ts: part 1 the slowest files it lists, part 2 the rest);
 * any other project's by Vitest's hash of each path.
 */
const inCi = (process.env['CI'] ?? '') !== '' && process.env['CI'] !== 'false';
const retry = (project: VitestProject): number => (inCi ? CI_RETRIES[project] : 0);
const inPart = (process.env['VITEST_SHARD'] ?? '') !== '';

export default defineConfig({
  test: {
    // Vitest's own reporters, then the results check: a test skipped or todo at run time, or
    // never started, or a full project below its floor in tests/test-counts.json, fails the run
    // of any project (U-15, scripts/vitest-results-reporter.ts). A part (VITEST_SHARD) also
    // writes its blob report.
    reporters: [
      ...configDefaults.reporters,
      './scripts/vitest-results-reporter.ts',
      ...(inPart ? ['blob'] : []),
    ],
    // Vitest's own sequencer, but for --shard, which splits the integration files by run time.
    sequence: { sequencer: partSequencer('integration', INTEGRATION_PART_ONE) },
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          retry: retry('unit'),
          include: [...VITEST_PROJECT_FILES.unit.include],
          exclude: [...VITEST_PROJECT_FILES.unit.exclude],
        },
      },
      {
        // The tests that start and kill real processes (scripts/lib/vitest-projects.ts): after the
        // unit project (groupOrder), one file at a time, so a launcher, its supervisors and a
        // browser, or a writer killed at random, have the machine to themselves and their bounds
        // of time measure the code, not the rest of the suite. `npm test` runs both projects.
        test: {
          name: 'process',
          environment: 'node',
          retry: retry('process'),
          include: [...VITEST_PROJECT_FILES.process.include],
          exclude: [...VITEST_PROJECT_FILES.process.exclude],
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
      {
        // The player's IndexedDB library, loaded by PlayerApp's test (apps/player-web), and the
        // phone page's map (apps/wayfinding-web): optimised before the run, or Vite reloads the
        // page in the middle of it when it first meets one.
        optimizeDeps: { include: ['idb', 'maplibre-gl'] },
        test: {
          name: 'component',
          retry: retry('component'),
          include: [...VITEST_PROJECT_FILES.component.include],
          setupFiles: VITEST_PROJECT_FILES.component.setupFiles.map((path) => `./${path}`),
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: 'chromium' }],
            // The accessibility scan of the shell screens (axeScan, emulateColorScheme): it runs
            // in Node with the e2e scans' rule set and allow-list (adoption plan section 4.5).
            commands: componentAxeCommands,
          },
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          retry: retry('integration'),
          include: [...VITEST_PROJECT_FILES.integration.include],
          exclude: [...VITEST_PROJECT_FILES.integration.exclude],
          globalSetup: VITEST_PROJECT_FILES.integration.globalSetup.map((path) => `./${path}`),
          // The audit-debt guard for every file (scripts/lib/vitest-projects.ts says why).
          setupFiles: VITEST_PROJECT_FILES.integration.setupFiles.map((path) => `./${path}`),
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});

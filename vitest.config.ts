import { playwright } from '@vitest/browser-playwright';
import { configDefaults, defineConfig } from 'vitest/config';
import { VITEST_PROJECT_FILES } from './scripts/lib/vitest-projects.ts';
import { componentAxeCommands } from './tests/support/component-axe.ts';

/**
 * Three projects:
 * - unit: pure tests, no services. `npm test`
 * - component: portal components rendered in headless Chromium (the portal relies on browser
 *   features such as the popover attribute, so no simulated DOM). `npm run test:component`;
 *   needs `npx playwright install chromium` once.
 * - integration: needs PostgreSQL from infra/docker-compose.yml. `npm run test:integration`
 *   Files run one at a time because they share one test database.
 * Browser end-to-end tests are Playwright tests under tests/e2e (`npm run test:e2e`).
 * The files each project runs are listed in scripts/lib/vitest-projects.ts, which check:controls
 * and npm run mutations read too.
 */
export default defineConfig({
  test: {
    // Vitest's own reporters, then the results check: a test skipped or todo at run time, or
    // never started, or a full project below its floor in tests/test-counts.json, fails the run
    // of any project (U-15, scripts/vitest-results-reporter.ts).
    reporters: [...configDefaults.reporters, './scripts/vitest-results-reporter.ts'],
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: [...VITEST_PROJECT_FILES.unit.include],
          exclude: [...VITEST_PROJECT_FILES.unit.exclude],
        },
      },
      {
        test: {
          name: 'component',
          include: [...VITEST_PROJECT_FILES.component.include],
          setupFiles: ['./apps/portal/src/componentTests.setup.ts'],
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
          include: [...VITEST_PROJECT_FILES.integration.include],
          exclude: [...VITEST_PROJECT_FILES.integration.exclude],
          globalSetup: ['./scripts/vitest-integration-setup.ts'],
          // Keeps the audit-debt guard installed for every file and fails a test with the
          // guard's message when it refused a commit (adoption plan section 2.1 C).
          setupFiles: ['./scripts/vitest-integration-file-setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});

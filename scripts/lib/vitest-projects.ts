// The files each Vitest project runs, and its set-up files: vitest.config.ts builds its projects
// from these lists, and check:controls and npm run mutations read them to know whether a test that carries a control id
// runs at all (adoption plan section 4.8, step 46). One list for both, so a test placed where no
// project includes it (a .test.mjs, a test at a package root, an *.integration.test.ts under src)
// proves nothing to the rules either.

export type VitestProject = 'unit' | 'process' | 'component' | 'integration';

export interface ProjectFiles {
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  /** The project's setupFiles, as repository paths: they run before each test file. */
  readonly setupFiles: readonly string[];
  /** The project's globalSetup, as repository paths: they run once before the project. */
  readonly globalSetup: readonly string[];
}

export const VITEST_PROJECT_FILES: Readonly<Record<VitestProject, ProjectFiles>> = {
  unit: {
    include: [
      'packages/*/src/**/*.test.ts',
      'packages/*/test/**/*.test.ts',
      'apps/*/src/**/*.test.ts',
      // The player's service worker sits beside src (it is built as its own script).
      'apps/player-web/sw/**/*.test.ts',
      'scripts/**/*.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      '**/*.integration.test.ts',
      '**/*.browser.test.ts',
      // The process project's.
      '**/*.process.test.ts',
      '**/*.kill.test.ts',
    ],
    setupFiles: [],
    globalSetup: [],
  },
  // The tests that start and kill real processes, and hold bounds of time on what they see: a
  // launcher with its supervisors, a browser, a writer killed at random. Run after the unit
  // project and one file at a time (vitest.config.ts), so the rest of the suite does not starve
  // them of the machine.
  process: {
    include: ['apps/*/src/**/*.process.test.ts', 'apps/*/src/**/*.kill.test.ts'],
    exclude: ['**/node_modules/**'],
    setupFiles: [],
    globalSetup: [],
  },
  component: {
    include: [
      'apps/portal/src/**/*.test.tsx',
      // The player's tests that need a real browser API Node does not have (Cache Storage).
      'apps/player-web/src/**/*.browser.test.ts',
      // The map page's start-up needs a document (apps/wayfinding-web/src/app.browser.test.ts).
      'apps/wayfinding-web/src/**/*.browser.test.ts',
      // The wayfinding screen's drawing needs a document and layout (packages/app-render).
      'packages/app-render/src/**/*.browser.test.ts',
    ],
    // Vitest's default excludes, which name nothing under either directory.
    exclude: [],
    setupFiles: ['apps/portal/src/componentTests.setup.ts'],
    globalSetup: [],
  },
  integration: {
    include: [
      'packages/*/test/**/*.integration.test.ts',
      'apps/*/test/**/*.integration.test.ts',
      'tests/integration/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**'],
    // Keeps the audit-debt guard installed for every file and fails a test with the guard's
    // message when it refused a commit (adoption plan section 2.1 C).
    setupFiles: ['scripts/vitest-integration-file-setup.ts'],
    globalSetup: ['scripts/vitest-integration-setup.ts'],
  },
};

/**
 * How many times each project tries a failed test again in CI (vitest.config.ts, when CI is set;
 * none outside CI). A test that passes only on a retry is flaky, which the results reporter fails
 * unless tests/skip-allowlist.json quarantines it (U-15, vitestFlakyVerdict in
 * scripts/lib/test-results-check.ts): the retries tell a flaky test from a failing one, so no one
 * has to run the job again to find out. Integration runs once: its files share one database, so a
 * second try would start from what the first left behind.
 */
export const CI_RETRIES: Readonly<Record<VitestProject, number>> = {
  unit: 2,
  process: 2,
  component: 2,
  integration: 0,
};

/** A glob of the forms these lists use (`*`, `**`, `**\/`) as a pattern over a whole path. */
export function globPattern(glob: string): RegExp {
  let source = '';
  for (let at = 0; at < glob.length; at += 1) {
    const char = glob.charAt(at);
    if (glob.startsWith('**/', at)) {
      source += '(?:.*/)?';
      at += 2;
    } else if (glob.startsWith('**', at)) {
      source += '.*';
      at += 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}

const NAMES: readonly VitestProject[] = ['unit', 'process', 'component', 'integration'];
const PROJECTS = NAMES.map((name) => ({
  name,
  include: VITEST_PROJECT_FILES[name].include.map(globPattern),
  exclude: VITEST_PROJECT_FILES[name].exclude.map(globPattern),
}));

/**
 * The Vitest project that runs a repository path, by the include and exclude lists of
 * vitest.config.ts, or undefined when none does: a browser spec, a source file, or a test file
 * placed where no project looks.
 */
export function projectOf(path: string): VitestProject | undefined {
  return PROJECTS.find(
    (project) =>
      project.include.some((p) => p.test(path)) && !project.exclude.some((p) => p.test(path)),
  )?.name;
}

// The routing of /review-change (.claude/commands/review-change.md, SAST plan step 11, CMS-151):
// for the paths a change touches, the local checks to run, the sections of AGENTS.md to review
// it against, and the judgements no check makes. It routes only: AGENTS.md stays the one place
// the rules are written, and its tests (review-change.test.ts) fail when a section it names is
// no longer a heading there, a script is gone from package.json or a command is no longer a
// workflow step. Server CI stays the source of truth; the plan says what CI alone runs.
import packageJson from '../../package.json' with { type: 'json' };

export interface Rule {
  /** What the matching paths are. */
  readonly name: string;
  readonly paths: readonly RegExp[];
  /** Commands to run on this machine, as the workflow runs them. */
  readonly checks?: readonly string[];
  /** Unit tests to run individually by hand. CI runs them together in npm test. */
  readonly unitTests?: readonly string[];
  /** What only CI runs, or what needs a database or browser this command does not start. */
  readonly ciOnly?: readonly string[];
  /** Headings of AGENTS.md to review the change against. */
  readonly sections?: readonly string[];
  readonly judgements?: readonly string[];
  readonly warnings?: readonly string[];
}

const SKILLS = '6. Skills for each kind of round';
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const WIRE_PINS = /^packages\/contracts\/src\/wire-pins(\/|\.test\.ts$)/;

/** The script and its CI step can land on either side of the router change. */
export function shellRules(scripts: Readonly<Record<string, string>>): readonly Rule[] {
  // Hooks have no .sh suffix. The installed helpers in libexec mix shell and Python.
  const recipe = [
    /^infra\/player-image\/recipe\/(.*\/)?hooks\/(.*\/)?[^/.]+$/,
    /^infra\/player-image\/recipe\/.*\/initramfs-tools\/scripts\/init-bottom\/[^/.]+$/,
    /^infra\/player-image\/recipe\/.*\/libexec\/tinnox\/(browser-nightly-restart|device-setup|grow-data-partition|kiosk-browser|nm-known-profiles|trim-journal|web-memory|web-window|wifi-backstop|wifi-driver)$/,
  ];
  const shell: Rule = {
    name: 'Shell scripts, image hooks and deployment',
    paths: [/\.sh$/, /^infra\/deploy\//, ...recipe],
    judgements: [
      'Can a guard pass when the command that feeds it fails, even after producing output?',
    ],
  };
  if (!Object.hasOwn(scripts, 'check:shell')) {
    return [
      {
        ...shell,
        warnings: [
          'Run ShellCheck by hand on the changed shell scripts. CI has no check:shell step.',
        ],
      },
    ];
  }
  return [
    { ...shell, checks: ['npm run check:shell'] },
    {
      name: 'Image scripts outside check:shell',
      paths: [/^infra\/player-image\/(?!build-device-app\.sh$).*\.sh$/, ...recipe],
      warnings: [
        'Run ShellCheck by hand on the changed image scripts and hooks. Until the image shrink (CMS-164) lands, check:shell skips everything under infra/player-image except build-device-app.sh.',
      ],
    },
  ];
}

export const RULES: readonly Rule[] = [
  {
    name: 'TypeScript and JavaScript',
    paths: [/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/],
    checks: ['npm run typecheck', 'npm run check:shortcuts'],
    judgements: [
      'A new `// shortcut:` comment: is the limit acceptable, who may accept it, and has it an owner and a date?',
    ],
  },
  {
    name: 'Tests',
    paths: [TEST_FILE, /\.test-support\.(ts|tsx)$/, /^tests\//],
    // A recorded mutation's digest covers the test's code (docs/security/mutations.json).
    checks: ['npm run check:controls'],
    judgements: [
      'If a test edit only removes or loosens an expectation, which fault can now pass?',
      'Does a changed test still fail when the safeguard it proves is taken out? A test that carries a control id needs its mutation recorded again (npm run mutations -- --record <id>).',
    ],
  },
  {
    name: 'Device player, release tool and image',
    paths: [
      /^apps\/player-supervisor\//,
      /^scripts\/player-release\//,
      /^packages\/player-state\//,
      /^infra\/player-image\//,
      /^\.github\/workflows\/player-image\.yml$/,
    ],
    checks: [
      'npx vitest run --project unit --project process apps/player-supervisor scripts/player-release packages/player-state',
    ],
    unitTests: ['scripts/lib/player-image-workflow.test.ts'],
    ciOnly: [
      'Player image (.github/workflows/player-image.yml) repeats the device suites on arm64 with the image’s Node, including scripts/player-release/build.test.ts for build-device-app.sh.',
      'The image build exercises test-guards.sh, test-boot.sh, test-kiosk.sh, test-wifi-backstop.sh and test-web-units.sh.',
    ],
    judgements: [
      'Does a frozen file change (apps/player-supervisor/src/launcher/frozen.test.ts)? Does this need a new device image? What happens on a device that already holds the old version?',
    ],
  },
  {
    name: 'Updater and launcher',
    paths: [/^apps\/player-supervisor\/src\/(update|launcher)\//],
    checks: ['npm run test:updater-search'],
  },
  {
    name: 'Frozen device pins',
    paths: [/^apps\/player-supervisor\/src\/launcher\/frozen\.test\.ts$/],
    judgements: [
      'Which decision does each moved pin record on LAUNCHER_PROTOCOL (launcher and frozen updater files) or FETCHER_PROTOCOL (fetcher)? Is every device with the old image being reflashed?',
    ],
  },
  {
    name: 'Player wire pins',
    paths: [WIRE_PINS],
    judgements: [
      'Which decision on the wire version does the pin record? Is this a new version or an edit to an existing pin? Can every released player still read its answer? Is every device with the old image being reflashed?',
    ],
  },
  {
    name: 'Portal, players and app rendering',
    paths: [/^apps\/(portal|player-web|wayfinding-web)\//, /^packages\/app-render\//],
    checks: ['npm run test:component'],
    ciOnly: [
      'The browser suite (.github/workflows/e2e.yml) and the stackless layout checks of the quality job',
    ],
    sections: ['5. Frontend', SKILLS],
    judgements: [
      'Is a new role-dependent sentence, a new notice, or a form whose checks look at more than the changed fields right?',
    ],
  },
  {
    name: 'API',
    paths: [/^apps\/api\/src\//],
    ciOnly: [
      'The integration tests against PostgreSQL (npm run test:integration needs a database: tests/README.md), tests/integration/cross-org.test.ts and tests/integration/roles-matrix.test.ts among them',
    ],
    sections: ['2. Tenant isolation', '3. Audit record in the same transaction as the change'],
    judgements: [
      "A new 403: is it decided before any lookup, the caller's own row included, or is it one of the people-route rules?",
      "Does another organisation's id get exactly the answer an id never issued gets?",
      'A new kind of audit event: is it security-relevant, and could a new detail field carry content, a secret, a token, a signed URL or a query string?',
    ],
  },
  {
    name: 'Database package',
    paths: [/^packages\/db\//],
    ciOnly: ['The integration tests against PostgreSQL, the catalogue test among them'],
    sections: ['1. Three database roles', '2. Tenant isolation', SKILLS],
    judgements: [
      'A new or changed sec.* function: does it take only what it needs and return the minimum? A new cross-organisation read is High until justified, with its reason in the register.',
      'A new connection inside packages/db/src that bypasses createPool or connectMigrator?',
    ],
  },
  {
    name: 'Migrations',
    paths: [/^db\/migrations\//, /^db\/upgrade-tests\.json$/],
    checks: ['npm run check:migrations'],
    ciOnly: ['Every migration applied to a fresh database, and the upgrade tests (integration)'],
    sections: ['4. Migration history', '1. Three database roles', SKILLS],
    judgements: [
      'Locks: a table rewrite or a long ACCESS EXCLUSIVE lock on a large table, whatever the -- Locks: line says?',
      'For a migration that upgrades existing data: does its db/upgrade-tests.json entry name a test of that data, or a reason that holds?',
      'A role switch the check does not read (in a DO block, or by set_config), or a data statement inside a switch?',
    ],
  },
  {
    name: 'Grants and the sec.* register',
    paths: [/^packages\/db\/test\/catalogue\//],
    judgements: [
      'Is a new or wider grant to tinnox_app or tinnox_definer more than the feature needs? One on a view or function no limit judges.',
    ],
  },
  {
    name: 'Audit details',
    paths: [/^packages\/contracts\/src\/audit\.ts$/],
    sections: ['3. Audit record in the same transaction as the change'],
    judgements: [
      'Could a new detail field carry content, a secret, a token, a signed URL, a query string or a name?',
    ],
  },
  {
    name: 'Roles, credentials and offline tools',
    paths: [
      /^infra\/(postgres|aws|deploy)\//,
      /^apps\/api\/src\/config\.ts$/,
      /^scripts\/(seed|provision-member|player-update|org-feature|org-delete|migrate)\.ts$/,
    ],
    sections: ['1. Three database roles'],
    judgements: [
      "Does the migrator's connection string or the provisioning reader secret reach the API, the media worker, the player, a browser bundle, or any container but the release one?",
      'Does a tool connect as tinnox_migrator only from a controlled host?',
    ],
  },
  ...shellRules(packageJson.scripts),
  {
    name: 'Release switches and data fetcher',
    paths: [/^infra\/deploy\/release\.sh$/],
    unitTests: ['scripts/lib/release-switches.test.ts', 'scripts/lib/release-data-fetcher.test.ts'],
  },
  {
    name: 'Release cleanup',
    paths: [/^infra\/deploy\/release\.sh$/, /^scripts\/image-check\.sh$/],
    unitTests: ['scripts/lib/release-cleanup.test.ts'],
  },
  {
    name: 'Provisioning script',
    paths: [/^infra\/aws\/provision\.sh$/],
    unitTests: ['scripts/lib/provision-shell.test.ts'],
  },
  {
    name: 'Map host in deployment',
    paths: [/^infra\/aws\/bootstrap\.sh$/, /^infra\/deploy\/(release\.sh|compose\.yml)$/],
    unitTests: ['apps/wayfinding-web/src/build-checks.test.ts'],
  },
  {
    name: 'Data fetcher deployment',
    paths: [/^infra\/deploy\/(data-fetcher\/|compose(\.data-fetcher)?\.yml$)/],
    unitTests: ['apps/data-fetcher/src/deploy-files.test.ts'],
  },
  {
    name: 'Backup and restore script',
    paths: [/^scripts\/backup-restore-check\.sh$/],
    ciOnly: ['tests/integration/backup-restore-check.test.ts needs PostgreSQL and Docker.'],
  },
  {
    name: 'Database role setup',
    paths: [/^infra\/postgres\/init\/01-roles\.sh$/],
    ciOnly: ['packages/db/test/catalogue.integration.test.ts checks the roles in PostgreSQL.'],
  },
  {
    name: 'Checks, baselines, allow-lists and registers',
    paths: [
      TEST_FILE,
      /^eslint\.config\.js$/,
      /^scripts\/eslint-rules\//,
      /^scripts\/lib\/(deploy-guard|review-change|[^/]+-(check|lint|scan))\.ts$/,
      /^scripts\/(check-[^/]+|deploy-guard)\.ts$/,
      /^apps\/player-supervisor\/src\/update\/state-level-pins\//,
      WIRE_PINS,
      /^infra\/player-image\/recipe\/policy\//,
      /\.pin$/,
      /^docs\/shortcuts\.json$/,
      /^docs\/security\/(controls|mutations|sast-baseline)\.json$/,
      /^scripts\/audit-exceptions\.json$/,
      /^tests\/test-counts\.json$/,
      /(^|\/)[^/]*allow-?list\.json$/,
      /^packages\/db\/test\/catalogue\/grants\.json$/,
      /^\.github\/codeql\//,
      /^\.claude\//,
    ],
    judgements: [
      'What did the check hold before the change and what does it hold now? Does it now hold less? When a check is red, fix the code, not the check. For a new entry, name who accepted it, its owner and the date.',
    ],
  },
  {
    name: 'Security documents',
    paths: [/^docs\/security\//],
    checks: ['npm run check:controls'],
  },
  {
    name: 'Documents',
    paths: [/\.md$/, /^docs\//, /^\.github\//],
    checks: ['npm run check:docs'],
  },
  {
    name: 'The rule file',
    paths: [/^AGENTS\.md$/, /^\.cursor\/BUGBOT\.md$/],
    warnings: [
      'AGENTS.md changed: .cursor/BUGBOT.md must be regenerated with npm run check:docs -- --write, and AGENTS.md stays under 16 KiB.',
    ],
  },
  {
    name: 'Workflows',
    paths: [/^\.github\/workflows\//],
    checks: ['npm run check:controls'],
    unitTests: ['scripts/lib/deploy-guard.test.ts', 'scripts/lib/setup-node-cache.test.ts'],
    judgements: [
      'Does each required check keep its name and run on every pull request with no filter, and does each job get only the permissions and secrets it needs?',
    ],
  },
  {
    name: 'Semantic SAST',
    paths: [/^\.github\/codeql\//, /^docs\/security\/sast-baseline\.json$/],
    unitTests: ['scripts/lib/sast-baseline.test.ts'],
    ciOnly: [
      'The Semantic SAST job of ci.yml: the CodeQL analysis, check:sast against the baseline and the tests of TINNOX queries',
    ],
  },
  {
    name: 'Dependencies',
    paths: [/(^|\/)package\.json$/, /^package-lock\.json$/],
    checks: ['npm run audit'],
    unitTests: ['scripts/lib/workspace-deps.test.ts'],
    judgements: [
      'A new dependency: is it needed, pinned exactly, and maintained? npm audit only knows published advisories.',
    ],
  },
  {
    name: 'The status board',
    paths: [/^STATUS\.md$/],
    checks: ['npm run check:board'],
    warnings: [
      'STATUS.md changed: the board changes only through the status CLI, and check:board fails this pull request.',
    ],
  },
];

/** Past this many changed code files, the plan lints the whole repository. */
export const LINT_FILE_LIMIT = 40;

const CODE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const ALWAYS_CHECKS = ['npm run format:check'];
const ALWAYS_SECTIONS = ['Code Review Rules'];

export interface ReviewPlan {
  readonly files: readonly string[];
  readonly matched: readonly { readonly rule: string; readonly files: readonly string[] }[];
  readonly unmatched: readonly string[];
  readonly checks: readonly string[];
  readonly ciOnly: readonly string[];
  readonly sections: readonly string[];
  readonly judgements: readonly string[];
  readonly warnings: readonly string[];
}

/** The plan for `files` (paths from the repository root); `exists` tells a deleted file apart. */
export function planReview(
  files: readonly string[],
  options: { readonly exists?: (path: string) => boolean } = {},
  rules: readonly Rule[] = RULES,
): ReviewPlan {
  const exists = options.exists ?? (() => true);
  const sorted = [...new Set(files)].sort();
  const checks = new Set(ALWAYS_CHECKS);
  const ciOnly = new Set<string>();
  const sections = new Set(ALWAYS_SECTIONS);
  const judgements = new Set<string>();
  const warnings = new Set<string>();
  const matched: { rule: string; files: string[] }[] = [];
  const named = new Set<string>();

  for (const rule of rules) {
    const hits = sorted.filter((file) => rule.paths.some((pattern) => pattern.test(file)));
    if (hits.length === 0) continue;
    matched.push({ rule: rule.name, files: hits });
    for (const hit of hits) named.add(hit);
    for (const c of rule.checks ?? []) checks.add(c);
    for (const file of rule.unitTests ?? []) {
      checks.add(`npx vitest run --project unit ${file}`);
      warnings.add(
        'Run the named unit files by hand for a focused result. CI runs them together in `npm test`.',
      );
    }
    for (const c of rule.ciOnly ?? []) ciOnly.add(c);
    for (const s of rule.sections ?? []) sections.add(s);
    for (const j of rule.judgements ?? []) judgements.add(j);
    for (const w of rule.warnings ?? []) warnings.add(w);
  }

  // Commands that take the changed files themselves: only files still on disk.
  const code = sorted.filter((file) => CODE_FILE.test(file) && exists(file));
  if (code.length > LINT_FILE_LIMIT) checks.add('npm run lint');
  else if (code.length > 0) checks.add(`npx eslint --max-warnings=0 ${code.join(' ')}`);
  if (code.length > 0) checks.add(`npx vitest related --run --project unit ${code.join(' ')}`);

  return {
    files: sorted,
    matched,
    unmatched: sorted.filter((file) => !named.has(file)),
    checks: [...checks],
    ciOnly: [...ciOnly],
    sections: [...sections],
    judgements: [...judgements],
    warnings: [...warnings],
  };
}

function list(items: readonly string[]): string {
  return items.length === 0 ? '- none\n' : items.map((item) => `- ${item}\n`).join('');
}

/** The plan as the command reads it. */
export function formatPlan(plan: ReviewPlan, base: string): string {
  return [
    `# Review plan: ${plan.files.length} changed files against ${base}\n\n`,
    '## What changed\n',
    plan.matched.map((m) => `- ${m.rule}: ${m.files.length} file(s)\n`).join('') || '- nothing\n',
    '\n## Checks to run here\n',
    list(plan.checks.map((c) => `\`${c}\``)),
    '\n## Checks only CI runs\n',
    list(plan.ciOnly),
    '\n## AGENTS.md sections to apply\n',
    list(plan.sections),
    '\n## Judgements no check makes\n',
    list(plan.judgements),
    '\n## Warnings\n',
    list(plan.warnings),
    '\n## Files no rule names\n',
    list(plan.unmatched),
  ].join('');
}

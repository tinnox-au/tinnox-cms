// The routing of /review-change (.claude/commands/review-change.md, SAST plan step 11, CMS-151):
// for the paths a change touches, the local checks to run, the sections of AGENTS.md to review
// it against, and the judgements no check makes. It routes only: AGENTS.md stays the one place
// the rules are written, and its tests (review-change.test.ts) fail when a section it names is
// no longer a heading there or a script it names is gone from package.json. Server CI stays the
// source of truth; the plan says what CI alone runs.

export interface Rule {
  /** What the matching paths are. */
  readonly name: string;
  readonly paths: readonly RegExp[];
  /** Commands to run on this machine. */
  readonly checks?: readonly string[];
  /** What only CI runs, or what needs a database or browser this command does not start. */
  readonly ciOnly?: readonly string[];
  /** Headings of AGENTS.md to review the change against. */
  readonly sections?: readonly string[];
  readonly judgements?: readonly string[];
  readonly warnings?: readonly string[];
}

const SKILLS = '6. Skills for each kind of round';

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
    paths: [/\.test\.(ts|tsx)$/, /\.test-support\.(ts|tsx)$/, /^tests\//],
    // A recorded mutation's digest covers the test's code (docs/security/mutations.json).
    checks: ['npm run check:controls'],
    judgements: [
      'Does a changed test still fail when the safeguard it proves is taken out? A test that carries a control id needs its mutation recorded again (npm run mutations -- --record <id>).',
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
  {
    name: 'Checks, baselines, allow-lists and registers',
    paths: [
      /^eslint\.config\.js$/,
      /^scripts\/eslint-rules\//,
      /^docs\/shortcuts\.json$/,
      /^docs\/security\/(controls|mutations|sast-baseline)\.json$/,
      /^scripts\/audit-exceptions\.json$/,
      /^tests\/(test-counts|skip-allowlist)\.json$/,
      /^packages\/db\/test\/catalogue\/grants\.json$/,
      /^\.github\/codeql\//,
    ],
    judgements: [
      'A check, baseline, allow-list or register changed: does it now hold less? When a check is red, fix the code, not the check; a new entry needs who accepted it, an owner and a date.',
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
    checks: [
      'npm run check:controls',
      'npx vitest run --project unit scripts/lib/deploy-guard.test.ts',
      'npx vitest run --project unit scripts/lib/setup-node-cache.test.ts',
    ],
    judgements: [
      'Does each required check keep its name and run on every pull request with no filter, and does each job get only the permissions and secrets it needs?',
    ],
  },
  {
    name: 'Semantic SAST',
    paths: [/^\.github\/codeql\//, /^docs\/security\/sast-baseline\.json$/],
    checks: ['npx vitest run --project unit scripts/lib/sast-baseline.test.ts'],
    ciOnly: [
      'The Semantic SAST job of ci.yml: the CodeQL analysis, check:sast against the baseline and the tests of TINNOX queries',
    ],
  },
  {
    name: 'Dependencies',
    paths: [/(^|\/)package\.json$/, /^package-lock\.json$/],
    checks: ['npm run audit', 'npx vitest run --project unit scripts/lib/workspace-deps.test.ts'],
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

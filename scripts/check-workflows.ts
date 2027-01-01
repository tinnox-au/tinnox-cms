// npm run check:workflows (CI-5). With no file arguments actionlint checks every .yml and
// .yaml under .github/workflows. It needs a .git entry to find the root and load its config.
import { spawnSync } from 'node:child_process';
import { repoRoot } from './lib/env.ts';
import { ACTIONLINT_IMAGE, checkedWorkflows } from './lib/workflow-lint.ts';

const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--network',
    'none',
    '--read-only',
    // Mount only the repository's .github tree and an empty .git, keeping local credentials,
    // .env and generated secrets outside the container.
    '--mount',
    `type=bind,source=${repoRoot}/.github,target=/repo/.github,readonly`,
    '--tmpfs',
    '/repo/.git:ro',
    '--workdir',
    '/repo',
    ACTIONLINT_IMAGE,
    '-verbose',
    '-pyflakes=',
  ],
  { encoding: 'utf8' },
);
if (result.error) {
  console.error(`Could not run Docker: ${result.error.message}`);
  process.exit(1);
}
const checked = checkedWorkflows(result.status, result.stderr);
if (checked === 0) {
  // Put findings after the verbose log so they are visible at the end of the CI step.
  process.stderr.write(result.stderr);
  process.stderr.write(result.stdout);
  console.error(
    result.status === 0
      ? 'check:workflows failed. No complete scan with ShellCheck found in the actionlint log.'
      : `check:workflows failed. Docker or actionlint exited with ${result.status ?? result.signal}.`,
  );
  process.exit(1);
}
console.log(
  `check:workflows passed: actionlint with ShellCheck checked ${checked} workflow file${checked === 1 ? '' : 's'}.`,
);

// npm run check:workflows (CI-5). With no file arguments actionlint checks every .yml and
// .yaml under .github/workflows. It needs a .git entry to find the root and load its config.
import { spawnSync } from 'node:child_process';
import { repoRoot } from './lib/env.ts';
import { checkedWorkflows } from './lib/workflow-lint.ts';

// The multi-platform index of the release tag.
const IMAGE =
  'docker.io/rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667';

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
    IMAGE,
    '-verbose',
    '-shellcheck=',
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
      ? 'check:workflows failed. No complete scan found in the actionlint log.'
      : `check:workflows failed. Docker or actionlint exited with ${result.status ?? result.signal}.`,
  );
  process.exit(1);
}
console.log(
  `check:workflows passed: actionlint checked ${checked} workflow file${checked === 1 ? '' : 's'}.`,
);

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';

// The real builder resolves its tools relative to itself. Give it a tiny checkout with
// stand-ins for the two bundlers, including the CSP it checks before inspecting the tree.
function build(fault: 'none' | 'link' | 'read error' | 'broken pipe') {
  const root = mkdtempSync(join(tmpdir(), 'build-device-app-'));
  const script = 'infra/player-image/build-device-app.sh';
  const bin = join(root, 'node_modules/.bin');
  const tool = (name: string, body: string) =>
    writeFileSync(join(bin, name), `#!/bin/sh\nset -eu\n${body}\n`, { mode: 0o755 });
  try {
    for (const path of ['infra/player-image', 'apps/player-web', 'node_modules/.bin']) {
      mkdirSync(join(root, path), { recursive: true });
    }
    copyFileSync(join(repoRoot, script), join(root, script));
    for (const name of ['vite', 'esbuild']) {
      mkdirSync(join(root, 'node_modules', name));
      writeFileSync(join(root, 'node_modules', name, 'package.json'), '{"version":"fixture"}');
    }
    tool(
      'vite',
      `while [ "$1" != --outDir ]; do shift; done
mkdir -p "$2"
echo "connect-src 'self' $VITE_API_BASE_URL; frame-src https:;" >"$2/index.html"
${fault === 'link' ? 'ln -s index.html "$2/link"' : ''}`,
    );
    tool(
      'esbuild',
      `echo 'console.log(JSON.stringify({event:"start_refused"})); process.exit(1)' >out/supervisor/supervisor.mjs`,
    );
    if (fault === 'read error' || fault === 'broken pipe') {
      // The first find removes source maps. Fail only the subsequent file-type check.
      tool(
        'find',
        `if [ "$2" = '!' ]; then
  ${fault === 'broken pipe' ? 'echo "$1/link"; exit 141' : 'exit 42'}
fi
exec /usr/bin/find "$@"`,
      );
    }
    const run = spawnSync('bash', [script, join(root, 'out'), 'https://api.example'], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: root },
    });
    return {
      status: run.status,
      stderr: run.stderr,
      bundled: existsSync(join(root, 'out/supervisor/supervisor.mjs')),
      finished: existsSync(join(root, 'out/BUILD-INFO')),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it.each(['read error', 'broken pipe'] as const)(
  'stops before bundling the supervisor when find fails with a %s',
  (fault) => {
    const run = build(fault);
    expect(run).toMatchObject({ status: 1, bundled: false, finished: false });
    expect(run.stderr).toContain('could not inspect the player build');
  },
);

it('refuses a symbolic link in the player build before bundling the supervisor', () => {
  const run = build('link');
  expect(run.stderr).toContain('not a file or a directory');
  expect(run).toMatchObject({ status: 1, bundled: false, finished: false });
});

it('finishes the build when the player contains only files and directories', () => {
  const run = build('none');
  expect(run, run.stderr).toMatchObject({ status: 0, bundled: true, finished: true });
});

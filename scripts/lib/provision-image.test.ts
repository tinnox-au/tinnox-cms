// The provisioning image names each script it copies (apps/api/Dockerfile, target provision), and
// no job builds that image: a module the tools import and the stage leaves out would be met first
// by staff, whose command then cannot start.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';

const read = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');

/** `path` and every script it imports by a relative path, however far. */
function closure(path: string, seen = new Set<string>()): Set<string> {
  if (seen.has(path)) return seen;
  seen.add(path);
  for (const [, target] of read(path).matchAll(/(?:from|import\(|import) ?'(\.{1,2}\/[^']+)'/g)) {
    closure(posix.join(posix.dirname(path), target ?? ''), seen);
  }
  return seen;
}

it('the provisioning image copies exactly the scripts its tools import', () => {
  const stage = /^FROM base AS provision$([\s\S]*?)^ENTRYPOINT/m.exec(read('apps/api/Dockerfile'));
  // Where each file lands: the folder a COPY line ends with, and the file's own name.
  const copied = [...(stage?.[1] ?? '').matchAll(/^COPY (.+) \.\/(\S+)\/$/gm)].flatMap(
    ([, files = '', folder = '']) =>
      files.split(' ').map((file) => posix.join(folder, posix.basename(file))),
  );
  const tools = copied.filter((path) => posix.dirname(path) === 'scripts');
  expect(tools).toContain('scripts/provision-member.ts');
  const needed = new Set(tools.flatMap((tool) => [...closure(tool)]));
  expect([...copied].sort()).toEqual([...needed].sort());
});

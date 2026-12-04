// The pin on the frozen files (docs/linux-player-update-design.md, sections 11 and 13): the
// launcher and the six modules of src/update/ it imports go into the device image and can never be
// fixed without a visit. A later change to the supervisor's copy of them would leave launchers in
// the field running the old one, with readers of the selection that disagree. So each file's
// SHA-256 is pinned here; a change fails this test until the pin is updated in the same change,
// with the decision it needs.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// Hash first, then the file: a hash beside a name with "key" in it reads to the secret scan as
// a key assignment.
const PINNED_ROWS: readonly (readonly [sha256: string, file: string])[] = [
  ['db10774cfb8735def72ac8588859cd143c2065eb11d76d0ea241115043e15033', 'launcher/child.ts'],
  ['5bd394430a2c0b5b8ed7dc955abb938ff6d8ed37646d430eeae449a995a6c5e6', 'launcher/config.ts'],
  ['1a96157de5c5d73d429fa9a80a0d7bdde301b2121c21eb39044ecf819083c34d', 'launcher/disk.ts'],
  ['c5ca495e757cebbc2f719a10d11b90c7ffd90291ee093379e9a0476a4a816f26', 'launcher/facts.ts'],
  ['6ed71608e109fd1a59df2d6a63673632ff97db89c933e60a2ff1dd2220762898', 'launcher/launcher.ts'],
  ['ac1ccdc1d86a8c4acbd0a4d75cf701eef9f9342eec1bdf887311e23791db5c2e', 'launcher/log.ts'],
  ['1283b2b66a68f43fb899817a71da9fa39c315c3f1a5c53172f55af4d753db370', 'launcher/main.ts'],
  ['142565b50b2a373c760b605ae50c4585cc2d7ba9ce001ada003ce58b99d30a29', 'update/keyset.ts'],
  ['3e2cf14189e1ac8c1a61295bfc6454202721fe8da575687f350e5e94c42bb2ca', 'update/notes.ts'],
  ['865992b800c88a87a262bed52f353ef079b255fba4e6be21432b1e3b4fe3fa88', 'update/release.ts'],
  ['e3c5151e447902c876c80c85729fd5fa550b947a57718be1d11848889033ee57', 'update/selection-files.ts'],
  ['a7809996674068451e4917480e2d16a88f20bfe92a4db98e35284dc36fb66022', 'update/selection.ts'],
  ['772980c8f96827f5c0c0f613c18262e1992fc34624ae32bb92a61afdc1f0e901', 'update/tree-check.ts'],
];
const PINNED: Readonly<Record<string, string>> = Object.fromEntries(
  PINNED_ROWS.map(([hash, file]) => [file, hash]),
);

const MESSAGE =
  'This file is frozen into the device image with the launcher. A change to it needs a decision on LAUNCHER_PROTOCOL (src/update/release.ts) and a new device image, since launchers in the field keep the old one: record both in the pull request, then update its hash in src/launcher/frozen.test.ts.';

const sha256 = async (path: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(new URL(`../${path}`, import.meta.url)))
    .digest('hex');

describe('[B19.3] the frozen files', () => {
  it.each(Object.keys(PINNED))('%s is as pinned', async (path) => {
    expect(await sha256(path), `${path}: ${MESSAGE}`).toBe(PINNED[path]);
  });
});

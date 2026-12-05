// The pin on the frozen files (docs/linux-player-update-design.md, sections 11 and 13): the
// launcher and the six modules of src/update/ it imports go into the device image and can never be
// fixed without a visit. A later change to the supervisor's copy of them would leave launchers in
// the field running the old one, with readers of the selection that disagree. So each file's
// SHA-256 is pinned here; a change fails this test until the pin is updated in the same change,
// with the decision it needs. The pin is on the source bytes, comments included.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// Hash first, then the file: a hash beside a name with "key" in it reads to the secret scan as
// a key assignment.
const PINNED_ROWS: readonly (readonly [sha256: string, file: string])[] = [
  ['240c176256d2e7b9bf0f86b412a606abd7b53e22106079663d7752cda738d2e4', 'launcher/child.ts'],
  ['88fa781736dc5933448c1f89efa61abe4eb505c24a6667d6a0f324c68486fc77', 'launcher/config.ts'],
  ['409a1731fab71f318524a3ab49a7b5cdb2216fc8cabf1e3921ea0abdfbca2705', 'launcher/disk.ts'],
  ['bd598ec98ebdb0d41e9e902fe46a76d268c9e4bb237f94dcc3829ff5623d9558', 'launcher/facts.ts'],
  ['70eb0b459f6c0f23c852e4de1aab8dc16be51feb1fbb8dfdda8c3c68e787ae84', 'launcher/launcher.ts'],
  ['ac1ccdc1d86a8c4acbd0a4d75cf701eef9f9342eec1bdf887311e23791db5c2e', 'launcher/log.ts'],
  ['125b593690fa903add2981633dbdfb95156d97f2a88d347c96e91513123481da', 'launcher/main.ts'],
  ['9618c9c83f0a919469a7356474db8f9a230e378bbc3887eba710c2ae2727772c', 'update/keyset.ts'],
  ['54d2e32a94c1fc61ef43d9dc88bfdb5579997b0283563b614bf1c03685087304', 'update/notes.ts'],
  ['082421862b193a26d6d30ca1259cce8a1e352c122ea3a581d50cdb0153fe5778', 'update/release.ts'],
  ['ab1a7a05f502a354ac009b2db0897eddee8af29e7e573579de5a4cc3fb8289f8', 'update/selection-files.ts'],
  ['664a3ef0f10c5ca3109ca271ee891fb21943d2e0c192409753e5198935dcfc8d', 'update/selection.ts'],
  ['420c87c81aa20b9c27db36b030b4e9bd0fadcd006a6d4298ad32ad065e657e4d', 'update/tree-check.ts'],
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

/** The frozen modules of src/update/, as the lint rule that holds their imports names them. */
async function frozenUpdateModules(): Promise<string[]> {
  const config = await readFile(new URL('../../../../eslint.config.js', import.meta.url), 'utf8');
  const list = /const FROZEN_UPDATE_MODULES = \[([^\]]*)\];/.exec(config)?.[1];
  if (list === undefined) throw new Error('eslint.config.js no longer names FROZEN_UPDATE_MODULES');
  return [...list.matchAll(/'([a-z-]+)'/g)].map((match) => `update/${match[1]}.ts`);
}

/** Every file of src/launcher/ that is not a test or test support: all of it runs on the device. */
async function launcherFiles(): Promise<string[]> {
  const names = await readdir(new URL('.', import.meta.url));
  return names
    .filter((name) => name.endsWith('.ts') && !/\.(test|test-support)\.ts$/.test(name))
    .map((name) => `launcher/${name}`);
}

describe('[B19.3] the frozen files', () => {
  it.each(Object.keys(PINNED))('%s is as pinned', async (path) => {
    expect(await sha256(path), `${path}: ${MESSAGE}`).toBe(PINNED[path]);
  });

  it('are every file of the launcher and every frozen module of src/update/, and no other', async () => {
    // A new file in src/launcher/ passes the lint rule on the launcher's imports (its own
    // folder), and a new name in FROZEN_UPDATE_MODULES may be imported by the launcher: either
    // goes into the image, so either must be pinned.
    const frozen = [...(await launcherFiles()), ...(await frozenUpdateModules())];
    expect(Object.keys(PINNED).sort()).toEqual(frozen.sort());
  });
});

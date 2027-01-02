// The pin on the frozen files (docs/linux-player-update-design.md, sections 11, 13 and 15): the
// launcher, the six modules of src/update/ it imports and the fetcher go into the device image and
// can never be fixed without a visit. A later change to the supervisor's copy of them would leave
// launchers in the field running the old one, with readers of the selection that disagree, and a
// change to the fetcher's request or answer would leave releases asking a fetcher that does not
// understand them. So each file's SHA-256 is pinned here; a change fails this test until the pin
// is updated in the same change, with the decision it needs. The pin is on the source bytes,
// comments included.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// Hash first, then the file: a hash beside a name with "key" in it reads to the secret scan as
// a key assignment.
const PINNED_ROWS: readonly (readonly [sha256: string, file: string])[] = [
  ['8001c53bd722b0c977331036a593e6da4999b4a0a07b3883e89fa0983eb84022', 'fetcher/config.ts'],
  ['d6b907e8b10b57c37524ab1135e48159fc0c30517218a2f739c78fe2d66e094b', 'fetcher/main.ts'],
  ['db383c0173c5b1f77dac9512176ba283f02a6c4ded7406decc651426ebb25bee', 'fetcher/relay.ts'],
  ['240c176256d2e7b9bf0f86b412a606abd7b53e22106079663d7752cda738d2e4', 'launcher/child.ts'],
  // Changed with the fetcher (board card CMS-63): the launcher passes one more setting of its unit
  // on, TINNOX_SUPERVISOR_FETCHER_SOCKET. No file's format and no decision of the launcher's
  // changed, so LAUNCHER_PROTOCOL stays 1; a launcher on a pilot image does not pass the setting
  // on, and no pilot image sets it.
  ['ac42ea75dde6f432ac406bc61797db93e6beb486c1166e9c5cb207e2750e3f7b', 'launcher/config.ts'],
  ['409a1731fab71f318524a3ab49a7b5cdb2216fc8cabf1e3921ea0abdfbca2705', 'launcher/disk.ts'],
  ['bd598ec98ebdb0d41e9e902fe46a76d268c9e4bb237f94dcc3829ff5623d9558', 'launcher/facts.ts'],
  ['e0bc74fb25966ba01ebd961c73da69cf82e2d26f302296c668f220abe3d63f2e', 'launcher/launcher.ts'],
  ['ac1ccdc1d86a8c4acbd0a4d75cf701eef9f9342eec1bdf887311e23791db5c2e', 'launcher/log.ts'],
  ['125b593690fa903add2981633dbdfb95156d97f2a88d347c96e91513123481da', 'launcher/main.ts'],
  ['9618c9c83f0a919469a7356474db8f9a230e378bbc3887eba710c2ae2727772c', 'update/keyset.ts'],
  ['54d2e32a94c1fc61ef43d9dc88bfdb5579997b0283563b614bf1c03685087304', 'update/notes.ts'],
  ['4e9e98fd52b0456f8b8a612027b697032da7d66aff506ca2a0e2fb3dc0973138', 'update/release.ts'],
  ['ab1a7a05f502a354ac009b2db0897eddee8af29e7e573579de5a4cc3fb8289f8', 'update/selection-files.ts'],
  ['dd10cfb472f7ac4301598da48dbebe29ad9b245114228fdf9cc3099a50fec020', 'update/selection.ts'],
  ['420c87c81aa20b9c27db36b030b4e9bd0fadcd006a6d4298ad32ad065e657e4d', 'update/tree-check.ts'],
];
// launcher/config.ts, 14 December 2026 (CMS-18 step 5): the web window's four settings joined the
// list the launcher passes on. LAUNCHER_PROTOCOL is unchanged: a supervisor without them answers
// that the image has no window, and a player relies on the image's feature list, not on this.
//
// launcher/launcher.ts, update/selection.ts and update/release.ts, 1 January 2027 (CMS-301, the fix
// of CMS-296): four ways into repair mode with nothing to fetch are closed, and the release reader
// takes `supervisor/main.js` and `supervisor/package.json` in exactly these letters.
//   launcher.ts   a trial that could not be written still raises the state level the launcher holds;
//   selection.ts  the start after lost marks is done again when the marks name no confirmed release
//                 that is not bad; a release's own healthy verdict never marks that release bad; a
//                 current release that the marks call bad gives its place to the one before it; and
//                 a request is judged by the level of the marks too, which alone hold it after a
//                 trial that could not be written where there was no selection (found in review);
//   release.ts    the letter case of the two required files.
// Michael decided all of it, and that LAUNCHER_PROTOCOL stays 1: no file's format and no note
// changed. That holds only because every device that carries the old launcher is reflashed
// (CMS-302), since no release can ask which of the two launchers started it. The rulings are in
// section 1 of the design. The fix reaches a device with a new image only.
//
// update/selection.ts, 1 January 2027 (CMS-311): where a release no trial confirmed runs as the
// current one after lost files, the next installed release that passes the same checks is now named
// as the previous one. This is so in both starts: with no marks, and with marks that name no
// confirmed release that is not bad. Before, a release that never works was started for good there,
// with a good one on the disk. Michael agreed it on 1 January 2027, knowing that it goes past the
// words of the ruling above: that one let one release no trial confirmed run as the current one, and
// now a second one may run later, as the fallback. What it costs is RES-182. LAUNCHER_PROTOCOL stays
// 1 on the same condition as before: every device with an older launcher is reflashed (CMS-302).
//
// update/selection.ts, 2 January 2027 (CMS-313): no decision starts, as the fallback, a release below
// the floor in force, the higher of the marks' and the key set's. The release before the current one
// is dropped, and its directory goes, when a confirmed release raises the floor above it, and
// wherever it could start or become the current one. A selection whose current release is below the
// marks' floor is older than the marks and counts as lost. The factory release still runs, and so
// does the current release where only a key set raised the floor over it.
// On 1 January 2027 Michael was asked to choose between leaving the code and correcting the documents,
// and this change: "When a confirmed release raises the floor above the release before it, that one is
// dropped. If the new release later fails, the device keeps restarting it, or shows the holding page
// while it fetches it again. 'Withdrawn' then means it never runs again on that device." The change was
// recommended, and he answered: "for other stuff, I agree with your recommendations".
// LAUNCHER_PROTOCOL stays 1 on the same condition as before: no file's format and no note changed, and
// every device with an older launcher is reflashed (CMS-302).
const PINNED: Readonly<Record<string, string>> = Object.fromEntries(
  PINNED_ROWS.map(([hash, file]) => [file, hash]),
);

const MESSAGE =
  'This file is frozen into the device image with the launcher and the fetcher. A change to it needs a new device image, since devices in the field keep the old one, and a decision: on LAUNCHER_PROTOCOL (src/update/release.ts) for the launcher and the modules of src/update/, on FETCHER_PROTOCOL (src/fetcher/relay.ts) for the fetcher, whose request and answer every installed release relies on. Record both in the pull request, then update its hash in src/launcher/frozen.test.ts.';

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

/**
 * Every file of src/launcher/ or src/fetcher/ that is not a test or test support: all of it runs
 * on the device.
 */
async function programFiles(folder: 'launcher' | 'fetcher'): Promise<string[]> {
  const names = await readdir(new URL(`../${folder}/`, import.meta.url));
  return names
    .filter((name) => name.endsWith('.ts') && !/\.(test|test-support)\.ts$/.test(name))
    .map((name) => `${folder}/${name}`);
}

describe('[B19.3] the frozen files', () => {
  it.each(Object.keys(PINNED))('%s is as pinned', async (path) => {
    expect(await sha256(path), `${path}: ${MESSAGE}`).toBe(PINNED[path]);
  });

  it('are every file of the launcher and of the fetcher and every frozen module of src/update/, and no other', async () => {
    // A new file in src/launcher/ or src/fetcher/ passes the lint rule on that program's imports
    // (its own folder), and a new name in FROZEN_UPDATE_MODULES may be imported by the launcher:
    // each goes into the image, so each must be pinned.
    const frozen = [
      ...(await programFiles('launcher')),
      ...(await programFiles('fetcher')),
      ...(await frozenUpdateModules()),
    ];
    expect(Object.keys(PINNED).sort()).toEqual(frozen.sort());
  });
});

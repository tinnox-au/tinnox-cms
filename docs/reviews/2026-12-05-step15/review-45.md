## Review of commit f38550e (pieces 4 and 5)

I made no edits in the worktree. I ran the tests and mutations on a `git archive f38550e` copy at `/private/tmp/claude-501/s/381143882734/scratchpad/review-45/repo` (node_modules linked from the worktree; mutation script in `review-45/bin/mutate.sh`). In that copy the stage, fs-ops and player-release tests give 111 passed and 3 failed out of 114. All 3 failures are in `keys.test.ts`, because the copy has no `.git`, so the git-tree guard has nothing to find (see L7). I confirmed two of the builder's mutation claims: removing the part's sync before its rename (`stage.ts:368`) fails the crash suite, and so does removing the `release.json` sync (`stage.ts:461`). Nothing was run on Linux, ext4, the Pi or Node 20.19: every durability statement below is unverified pending runtime.

### Medium

**M1. `prepareTarget` deletes a good release that the launcher may start.** `apps/player-supervisor/src/update/stage.ts:147-153`
- **What it does:** it checks the existing target with `purpose: 'install'` and trashes on every failure except `io`. That includes failures with `signed: false`, such as `key_retired`, `key_revoked` and `signature` (an unknown key).
- **What the launcher does:** it trashes only on `signed && DAMAGE` (`launcher/facts.ts:160`), and it checks requests with `purpose: 'start'` (`facts.ts:143`). Design 13 says only damage is trashed.
- **Concrete failure:** the design expects releases to be re-signed after a rotation (3.2). Take release P, on disk and signed by K1, with K1 now retired, and the pointer naming P re-signed by K2 with the same manifest hash. This happens for pinning back to the previous release (UPD-05), or for the demoted release in repair mode. P passes the fetched check, `prepareTarget` trashes the on-disk P, and the selection's previous or demoted entry names nothing until the download finishes.
- **No test pins it:** changing line 149 to also return `unreadable` when `!tree.signed` passes all 44 tests.
- **Smallest fix:** check the target with `purpose: 'start'`, as the launcher does. Same hash and ok means `staged`; `io` means `unreadable`; trash only otherwise.

**M2. Nothing removes a staged release that a newer target replaced, and `checkSpace` counts it for good.** `stage.ts:190-209`, budget at `stage.ts:63`
- **What happens:** the launcher trashes only ids that its selection or bad marks name (`selection.ts:629, 695, 784, 931, 1090`). A release that was staged and never requested is never named.
- **Concrete failure:** a device with no time zone (5.3: never switches) still downloads and stages every new target. Each superseded one stays under `releases/`. The 256 MiB budget then shrinks for good, and `no_space` (`budget`) is returned on every attempt. That is after about 230 releases at today's 1.1 MiB, or after 2 releases near 64 MiB. Recovering needs a visit, which breaks design 13's rule.
- **Smallest fix:** in `installRelease`, before `checkSpace`, trash every `<seq>-<hash12>` that is not the target and that neither generation of `selection.json` names (current, previous, trial, demoted). Otherwise give the job to piece 6 in writing.

### Low

**L1. The crash test does not hold "finished files are kept and the download goes on" (design 6, row D1 to D6).** `stage.crash.test.ts:224-233`
- These mutations all pass every test:
  - removing the `releases/` sync after the D7 rename (`stage.ts:494`);
  - removing the download dir sync after a part's rename (`stage.ts:370`);
  - removing the trash-rename sync (`stage.ts:152`);
  - moving `removeDownload` before the D7 rename.
- Each only loses progress under the model, but the test also accepts a cut that loses every finished file. It also never asserts that a stage which returned `staged` survives a later cut.
- **Fix:** at each cut, assert that every file whose rename and directory sync came before the cut is still present, or that the release is under its final name. At the last cut, assert that the release is present.

**L2. The budget is exactly 4 × 64 MiB, but each `release.json` adds up to about 260 KiB.** `stage.ts:63`, `stage.ts:199`
- With three releases at the maximum size, a fourth maximum-size release is refused as `budget`.
- **Fix:** `4 * (MAX_RELEASE_BYTES + maxSignedFileBytes(RELEASE_KIND))`.

**L3. `checkSpace` undercounts the need when a part is longer than its record.** `stage.ts:198-200`
- `here` counts the part's current size, but the part is cut back to its recorded length on resume. The need is low by up to 4 MiB.
- **Fix:** count `min(part size, recorded length)` for parts.

**L4. A record or temp file that is not a regular file blocks the download.** `stage.ts:257-266`, `stage.ts:271`
- A `.synced` that is a directory or a link makes `read` throw `EISDIR` or `ELOOP`, and `fetchFile` throws on every attempt.
- **Fix:** treat any record read error as "no record" and remove it with `removeTree`.

**L5. A D6 hash mismatch loses the card-versus-host distinction.** `stage.ts:477-484`
- A finished download is reused on its size alone (`stage.ts:324`). If the card damaged it, D6 deletes it, but `stage_failed` carries no `resumed` flag. Piece 6 will then count card damage as a host hash failure, against design 5.2.
- **Fix:** add `resumed: true` (or a "card" marker) to D6 file-damage results.

**L6. `keyset` checks revocations only when `--held` is given.** `scripts/player-release/trust.ts:136-143`, `cli.ts:126,136`
- Without it, a set that drops a revoked key or root, or lowers `minSequence`, is signed and published. Devices refuse it (`revocation_dropped`), and every update in the fleet stops until a corrected set is published.
- **Fix:** require `--held` for every version above 1.

**L7. The key guard is only "a `.git` ancestor".** `scripts/player-release/keys.ts:25-33`
- A source export or tarball checkout without `.git` is not refused; this copy shows it.
- Key file permissions are not checked on read (`keys.ts:80-83`).
- **Fix:** refuse a key file that group or others can read.

**L8. The import check leaves a few routes open.** `scripts/player-release/tree.ts:105-128`
- It does not see these ways of loading code from outside the release:
  - `process.getBuiltinModule('node:module')`, which gets around the `node:module` refusal;
  - `new Worker(path)`, `child_process.fork` or `spawn(process.execPath, …)`;
  - `eval` or `new Function`;
  - `require` called through an alias or `(0, __require)(…)`.
- Whether a built-in exists is judged by the host's Node (22.18 or later), not 20.19 (`tree.ts:120`). For example, `node:sqlite` passes the build and then crashes on the device.
- None of these routes is in the supervisor today (I checked by grep).
- **Fix:** refuse `getBuiltinModule` calls, and check `node:` names against a fixed 20.19 list.

**L9. `publish` refuses a re-signed `release.json` at the same sequence path.** `scripts/player-release/publish.ts:22-31`
- Design 3.2 expects a re-signed release to keep its hash, so the tool cannot publish one.
- **Fix:** allow a new `release.json` whose line 2 is identical.

**L10. `assembleRelease` does not check the bundle against the environment.** `scripts/player-release/build.ts:131-171`
- It is exported for other callers (piece 12), and nothing ties `environment` to the bundle's origin. A `playerDir` built for another origin gets a manifest for this one.
- **Fix:** repeat build-device-app.sh's `connect-src` check against `input.environment`.

### Observations

- **Durability model:** for ext4 `data=ordered`, `kept`-at-every-prefix is right, and `dropped` is the stricter case. Two gaps:
  - ext4 `fast_commit` changes fsync scope, and the launcher's mount check (`launcher/disk.ts:39-59`) does not look for it. Unverified pending runtime.
  - Under `dropped`, the D3 `chmod 0444` (`stage.ts:452`) is never fsynced, so installed files can come back 0600. The launcher does not check modes, so this is harmless.
- **Running release:** `prepareTarget` and `installRelease` trust the caller never to pass the running release (`stage.ts:129`). Passing it would trash the supervisor's own tree. A guard costs one line.
- **Node version:** the builder's `IMAGE_NODE = '20.19'` (`build.ts:41`) follows build-device-app.sh. Design sections 3.1 and 12 say 22.18; piece 11 should correct the design.
- **Boundary changes:** the new `exports` (`apps/player-supervisor/package.json:6-11`), the `scripts` layer opening them (`eslint.config.js:1650-1661`) and the root devDependency are acceptable. The modules are node-only and the tool must use the device's own readers. The tool checks against the repository's current readers, not the frozen launcher in the field. I did not run `npm ci` against the hand-edited lock (unverified pending runtime).

### Builders' decisions I disagree with

- **Piece 4, #2 (`minSequence` default 0, `build.ts:84`):** make `--min-sequence` required. A silent 0 leaves every older signed release installable (design section 4, replay).
- **Piece 4, #3 (built-ins judged by the host's Node):** pin the check to Node 20.19's list (L8).
- **Piece 4, #4 (key set check optional, `sign.ts:162`, `cli.ts:103-109`):** require `--roots` and `--keyset` unless `--unsigned`, and refuse a root key used as a release key.
- **Piece 4, #5 (BUILD-INFO dropped):** right inside the tree, but write it beside the tree so the image's factory release keeps its provenance (piece 12).
- **Piece 4, #7 (key file permissions not checked):** refuse a file that group or others can read.
- **Piece 5, #3 (trash everything but `io`):** too wide; see M1.
- **Piece 5, #7 (crash tests use the selection logic, not the Launcher class):** acceptable. Note that the launcher's `emptyTrash` runs while the child stages, and no test covers that.

I agree with the rest: piece 4 #1 and #6, and piece 5 #1, #2, #4, #5, #6 and #8.

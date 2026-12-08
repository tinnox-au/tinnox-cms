# Review of PR 124: Linux player image on Node 24.23.0, pinned by checksum (CMS-73)

**Verdict: approve with one Medium to settle before the pin next moves; no Critical or High. The pin, the download checks and the guard hold. 1 Medium, 6 Low, 7 Observations.**

Reviewed `git diff origin/main...HEAD` (289c5bb on 2b7e390) by reading, plus:

- `npm run check:docs`, `check:controls`, `check:shortcuts`: all pass.
- `npx vitest run --project unit scripts/player-release`: 137 tests pass (Node 23.10, macOS).
- The cached archive `infra/player-image/out/.downloads/node-v24.23.0-linux-arm64.tar.xz` hashes to `2887a787…7d7b`, which is `node.pin`'s `archive_sha256` and the line in `https://nodejs.org/dist/v24.23.0/SHASUMS256.txt` fetched today over TLS. Its `bin/node` hashes to `ebaf02f4…2580`, which is `node_sha256` and the `node: sha256` line of `out/field/inspection.txt`.
- The built-ins list in `scripts/player-release/tree.ts` (72 names) equals Node 23.10's `builtinModules` exactly, and is the old Node 20.19 list plus `node:sqlite`.

I did not run `build.sh`, `ci.sh` or `test-guards.sh`. The PR's GitHub checks were still pending when I looked.

## Findings

### Medium

**M1. A minor move of the pin cuts every fielded device off from releases, and the README says the move is three lines.**
`scripts/player-release/build.test.ts:524-531`, `scripts/player-release/build.ts:164-167`, `scripts/player-release/tree.ts:112`, `infra/player-image/README.md:752` (last sentence), `infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin:12-13`.

- The new test holds `IMAGE_NODE` equal to `node.pin`'s `<major>.<minor>`. `IMAGE_NODE` is also the default `requires.node`, and `--node` below it is now refused.
- So moving the pin to 24.24.x (or 24.25.x) forces every later release to require 24.24. Every device flashed with 24.23.0 then rejects it (`requires_unmet`, `x<sequence>`, the staff alert), exactly as the Node 20 cards do today.
- Node ships security fixes only on the newest minor of an LTS line, so the first security-driven pin move will almost certainly be a minor move.
- DEC-41 accepts this for the 20 to 24 jump. It does not say it recurs inside Node 24, and README 17.1 ("Moving the pin is `node.pin`'s three lines, the list of built-ins when the minor changes, and both builds") reads as if it were free.
- A newer image takes a lower `requires.node` (`requirementsMet`, `apps/player-supervisor/src/update/release.ts:539-545`), so nothing on the device needs the coupling.
- Smallest fix now: say it in README 17.1 and in `node.pin`'s "To move it" comment. Better, before the first pin move: let `IMAGE_NODE` (the release floor, target and built-ins list) stay at the lowest Node in the field, and make the test require `node.pin >= IMAGE_NODE` instead of equality.

### Low

**L1. `node.pin` names the wrong workflow.**
`infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin:7` says `ci.sh, .github/workflows/ci.yml`. The job that reads the pin is in `.github/workflows/player-image.yml:114-134`; `ci.yml` does not read it. Fix: change the file name.

**L2. README 17.6 still describes the old inspection line.**
`infra/player-image/README.md:809` says the `== supervisor` section prints "the `nodejs` package's version from the manifest". `inspect-image.sh:101-103` now prints `node: sha256 <hash>` and `nodejs package: none`, and `ci.sh:298` requires both. Fix: reword that clause.

**L3. README section 12 does not describe the new job that 17.1 and 17.10 point to.**
`infra/player-image/README.md:752` and the 17.10 risk row cite "the player image workflow's job on arm64 (section 12)". Section 12.1 (`README.md:204-212`) lists only `ci.sh check` and still says "The pull-request job" in the singular. Fix: one row or sentence in 12.1, including that it is not a required check.

**L4. The Debian-Node check can pass without having looked.**
`hooks/customize05-node:34-37` and `hooks/postbuild20-check-supervisor:54-57`.

- `dpkg-query … 2> /dev/null || true` hides every failure, not only "no package matches". If `chroot` or `dpkg-query` cannot run, the answer is empty and the check passes.
- The match is `' install ok installed$'` only. A package in `hold ok installed`, `install ok unpacked` or `half-configured` passes.
- Bounded: the guard's SHA-256 of `/usr/bin/node` is the real control, and `ci.sh:298` reads the manifest independently. `test-guards.sh:60` shows the positive case works.
- Smallest fix: match `ok (installed|unpacked|half-configured|triggers-)` or anything but `not-installed` and `config-files`, and fail when `dpkg-query`'s exit status is neither 0 nor 1.

**L5. The CI job trusts setup-node for "the image's Node" by version string only.**
`.github/workflows/player-image.yml:125-130`.

- Line 130 compares `node --version`. Nothing holds the runner's binary to `node_sha256`, so the claim "tests run on the image's Node" is by version, not by pin. A line `sha256sum "$(command -v node)"` against `node_sha256` would close it (unverified pending runtime: whether setup-node's copy is byte-identical to the official `bin/node`; it should be).
- `${{ steps.pin.outputs.node }}` is pasted into a `run:` line, and the `pin` step does not check the format. The job has `contents: read`, no secrets and is `pull_request`, so there is nothing to gain; pass it through `env:` anyway, as the `check` job does for its value.

**L6. Reflash path: a new card takes the channel's old release unless someone changes it.**
`infra/player-image/README.md:754`, case (3).

- A Node 24 card starts factory sequence 1 (`build.sh:123`) and its channel on the test site may still offer release 3 (built for 20.19, before CMS-62 and CMS-63). It will download and switch to it: an older supervisor and page than the image's own factory release.
- The README says "check its display's channel", which is true but does not say what to check for. Fix: say "point the channel at a release built after this change, or at none, before pairing".

### Observations

**O1. Supply chain: pinned and checked at every point I could find.**
- Host: `build.sh:173-199` validates the pin's format, checks the SHA-256 at every use (cached or fresh), deletes on mismatch, and copies only after the check. `--proto '=https'` also bounds redirects.
- Container: `customize05-node:26-45` requires the directory to hold exactly the one archive, not a link, re-checks the archive hash, then checks `bin/node` against `node_sha256` before installing. It refuses an existing `/usr/bin/node`.
- Guard: `postbuild20-check-supervisor:46-59` requires a regular file, root 0755, the pinned hash and the pinned version. The unit's `ExecStart=/usr/bin/node` is a reviewed line.
- Finished image: `inspect-image.sh:102` hashes the file read back from the image and `ci.sh:298` compares it to the pin.
- I found no path by which a cached or swapped archive or binary reaches an image without failing one of these. `curl` has no `--retry`, so a nodejs.org hiccup fails a CI build; README section 1's internet-access bullet (`README.md:15`) does not list `nodejs.org` though the bullet above it does.

**O2. Trust root.** The SHASUMS256 signature was checked once, by hand, with no evidence in the repository. The hash matches nodejs.org's published file today. Consider recording the releaser's key fingerprint in `node.pin`.

**O3. Image check's seventh argument does not weaken the in-image run.** The guard calls it with six (`postbuild20-check-supervisor:83`), so `process.versions.node` decides there. Only `build.sh:203,276` pass the pinned version, on the host. The format is checked (`image-check.ts:153`).

**O4. Removing `ca-certificates` from the layer is sound.** The only device reader of `/etc/ssl/certs` was Debian's Node. `wget` is used for `http://127.0.0.1` only (`kiosk-browser:128`), Chromium uses its own store and NSS, timesyncd uses plain NTP, the unit sets no `NODE_EXTRA_CA_CERTS` or `NODE_OPTIONS`. The package is still in the manifest (`out/field/manifest:16`). This reverses the fix of L1 in `docs/reviews/2026-12-05-step15/fable-review-95.md:41-45`, for a reason that holds.

**O5. Mixed-version claims in README 17.1 match the code.**
- Rejected at the manifest step, before any file is fetched: `download.ts:725`, `release.ts:666-668`.
- Logged as `update_rejected`, retried with the back-off to 6 hours: `download.ts:1227-1248`, `download.ts:137,945`.
- Reported as `x<sequence>`: `apps/player-web/src/platform/device-platform.ts:80`.
- Launcher keeps such a release as a device fault: `launcher/facts.ts:106`. (Review-second of step 15 had it trashed as damaged; that is no longer so.)
- No rollback to an unrunnable release: a flash wipes `/data`, and a Node 24 image only ever installs what it accepted.
- `requires.node` is a floor only; nothing stops a 20.19 release on Node 24, which is what the container run showed. The API cannot tell a Node 20 card from a Node 24 one (both report `r1` from the factory), so "offer 24.23 only once it is flashed" is a manual rule.

**O6. CI wiring.** `REQUIRED_JOBS` (`scripts/lib/deploy-guard.ts:25-29`) names `ci.yml` jobs only and is unaffected. The new job is not a required check, like the image build beside it, so a red run does not block a merge. Its vitest filter matches `npm test`'s two projects. `node:quic` is refused by the list though the binary can load it: the conservative side.

**O7. Evidence builds.** `out/field/inspection.txt:373` shows the cited builds were made from a dirty tree at `c20552e`, before the commit. CI's run of 289c5bb is the first build of the committed tree. `apps/player-supervisor/README.md:229` now says "Nothing ran on Linux … (since CMS-73 the tests also run on … Linux)", which contradicts itself in one sentence.

## Docs (item 7)

Every live statement I found that said Node 20.19 is now changed or dated. The remaining mentions are records: `infra/player-image/README.md:839,853` and `docs/linux-player-build-plan.md:367-418` (step reports; 368 and 381 carry a forward note). The false or missing live claims are L1, L2 and L3.

## Unverified pending runtime

- Node 24.23.0 on the Pi: the image's kernel is `rpi-2712` (16K pages), and every build-time run of the binary is on a 4K-page host (Docker Desktop, GitHub's arm runners). Debian's Node 20 was shown on the Pi; this binary has not been. The README says "Not shown: Node 24 on the Pi".
- Node 24 under the real unit (systemd sandbox, `SocketBindAllow`, `ProtectSystem=strict`): the smoke run is a chroot with `setpriv`.
- TLS from the bundled authority list to the real API and file host: the smoke run makes no TLS request, and the guard only counts the list.
- The new CI job: pending when I looked. That includes `setup-node` finding 24.23.0 for arm64, Playwright's Chromium on `ubuntu-24.04-arm`, and the process tests passing there.
- The `check` job builds bundles for `node24.23` and runs them on `.nvmrc`'s Node 22 (`node --check`, `start_refused`, the host image check): passes on Node 23.10 here, pending on 22.
- The built-ins list against the pinned binary itself (I compared it with Node 23.10's, not 24.23.0's).
- The GPG signature on `SHASUMS256.txt`.
- The container run of `main`'s 20.19 factory release on Node 24.23.0, and the 1,616-test run on Node 24.23.0: reported, not repeated.
- `test-guards.sh`'s 99 planted faults and `ci.sh check` on the committed tree.

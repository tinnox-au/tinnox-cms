Review of PR 95 (claude/cms-59-step15-trial → claude/cms-59-step15-image): the device image and the release tool's image commands. Read only. I ran only `image.test.ts` and `image-check.test.ts` (32 pass) and never an image build. Paths are relative to `/private/tmp/claude-501/s/381143882734/scratchpad/wt-image`.

No Critical or High finding remains by reading. I walked the unit's sandbox against what the launcher and supervisor do (the one `/data` mount, link and rename, spawn, the runtime directory, name lookup without `AF_NETLINK`, `SocketBindDeny=any` against outbound connects, the output chain's loopback and `meta skuid` behaviour) and found no second fault like the earlier cross-device one. All of that is unverified pending runtime.

## Medium

**M1. solid. Nothing of step 15 has run under systemd, and no repeatable check covers the sandbox or the network path.** `infra/player-image/README.md:1001`, `:1092`, `:1116`.
- This is a documented limit, not a new finding; I list it because it is the gate.
- The previous Critical (three `ReadWritePaths=` mounts) was found only by reading. The guard's smoke run uses chroot and setpriv, not the unit's mounts, filters or the firewall chain.
- An image flashed before Pi checks 1 and 4 to 7 of 19.9 pass could be one that never updates, which only a reflash fixes.
- Smallest fix: make those checks a script, for example `infra/player-image/pi-checks.sh` run over SSH against the test image, printing pass or fail per check. Record its output for the exact commit before any card is flashed. Step 11 booted its image in QEMU; the same boot would cover checks 1, 4, 5 and 6.

**M2. maintainable. The guards' own tests are not in the repository.**
- `postbuild20-check-supervisor` (377 lines), `postbuild30-check-setup` and `postbuild10-check-variant` are the image's only check.
- Their evidence is 84 planted faults run once from a harness in the session scratchpad (`fix12/harness.sh`, `faults.txt`), described in prose at `README.md:1102` and `:1104`. A reboot clears that scratchpad.
- The next edit of a guard regex has nothing to rerun, so a loosened check passes unnoticed.
- Smallest fix: commit the harness and the fault list as `infra/player-image/test-guards.sh`, run by hand at first.

**M3. solid. The factory supervisor cannot say why a request failed, and the README says it can.**
- `apps/player-supervisor/src/update/http.ts:210-213` turns every `fetch` error into `network`, and `download.ts:846` logs only that.
- A DNS failure, a TLS failure (CA store, clock), a refused connection and a sandbox refusal all log the same line. Only a firewall drop differs (`stall` or `deadline`).
- `README.md:1116` (check 7) says "the journal line says how".
- This supervisor is frozen as the factory release, and it matters exactly when updates cannot arrive to fix it.
- Smallest fix: carry the bounded cause code (`error.cause?.code`, matched against `^[A-Z0-9_]{1,48}$`) into `update_pointer_failed` and the download failures. Otherwise correct the README line.

**M4. maintainable. Every reviewed unit line exists in five places.**
- The copies: the unit; the guard's list (`postbuild20-check-supervisor:232-242`); the inspection's key filter (`build.sh:335`); `ci.sh:211-228`; and the README 19.2 table.
- The key set and roots have three readers: `keyset.ts`, the Python in `build.sh:369-406`, and the node one-liner at `ci.sh:109`.
- The API-port parser is copied in `build.sh:143`, `tinnox-hardening.yaml:101`, `postbuild10-check-variant` and `build.sh:593`.
- Each copy fails closed, so drift is caught. The cost is a five-file edit for one setting, and `ci.sh` re-asserts lines the guard already required inside the same build.
- Smallest fix: one `reviewed-unit.lines` file read by both the guard and `ci.sh`. Let the inspection print the image check's own lines instead of re-deriving the key set in Python.

**M5. maintainable. `build.sh:197-625` is one single-quoted `bash -c` string of about 430 lines.**
- This PR adds about 110 lines to it, including a Python program in a heredoc.
- An apostrophe in a comment ends the string; the comments already avoid them (`build.sh:363` says "the code of the device itself").
- No shellcheck runs in CI at all, and it could not see inside the string anyway.
- Smallest fix: move the body to `inspect-image.sh` and `inspect-updates.py`, mounted read-only like the recipe.

## Low

**L1. solid. `ca-certificates` is neither named nor guarded.**
- Debian's Node reads the system CA store (unverified pending runtime).
- The recipe installs without recommends and names no `ca-certificates`. It is in today's manifest only because another package depends on it.
- An image without it fails every pointer and download request with the opaque `network` of M3, and the build's smoke run makes no TLS request.
- Smallest fix: add `ca-certificates` to `tinnox-supervisor.yaml:75` and a guard line that `/etc/ssl/certs/ca-certificates.crt` is not empty.

**L2. solid. Forms of the unit the guard does not see.** `postbuild20-check-supervisor:248-252`, `:295-302`.
- systemd accepts leading white space and `Key = value`. The once-only count (`^$key=`) and the `Environment=` name list miss a second line written that way, such as `ProtectSystem = no`.
- The drop-in list covers `tinnox-supervisor.service.d/` only. systemd also applies `service.d/*.conf` and `tinnox-.service.d/*.conf`.
- Smallest fix: refuse any unit or drop-in line that is not `^(#.*|\[[A-Za-z]+\]|[A-Za-z]+=.*)?$`, and refuse those two directories.

**L3. solid. `TINNOX_TIMEZONE=localtime` passes the parser and breaks the zone.** `device-setup:111-123`, `:253-255`. Unverified pending runtime: it needs Debian's `/usr/share/zoneinfo/localtime -> /etc/localtime` link.
- `realpath` resolves it to the image's zone, so it reads as valid.
- The script then links `/etc/localtime` to the name, not the resolved file, which makes a loop.
- The device then runs on UTC: `zone_not_set`, no update ever switches, and the 03:30 browser restart lands mid-afternoon.
- Smallest fix: link to the resolved `$zone`.

**L4. clean. `BUILD-INFO` in the image lists files that are not there.**
- `customize10-supervisor:55` copies `factory.BUILD-INFO` whole. Its `files:` section names `player/...` and `supervisor/supervisor.mjs` with hashes.
- The image holds `bundle/...` and `supervisor/main.js`, and `index.html` differs after the release meta is written. Nothing checks those hashes.
- `README.md:746` still says the hook "checks every file against `BUILD-INFO`".
- Smallest fix: drop `files:` when `build.ts` copies the record, since the manifest lists every file, and correct 17.1.

**L5. clean. Frozen sources say a field image never holds a development root.**
- `apps/player-supervisor/src/launcher/main.ts:43-44`, `launcher/config.ts:24-26`, `update/keyset.ts:9-10` and `:158`, `scripts/player-release/trust.ts:38`.
- This PR's switch makes that false for every pilot field image. On those, the launcher's own gate for `TINNOX_LAUNCHER_TEST_LIMITS` is open and only the build guard holds it (RES-111 documents the latter).
- Smallest fix: correct the five comments.

**L6. clean. README contradictions.**
- `README.md:771` still says `KillMode=control-group` and `TimeoutStopSec=20`, under a preface (`:736`) that says "the rest holds as written". The unit has `mixed` and `30`.
- `README.md:31` says the file host is "signed with" the release; the factory release is unsigned.
- `README.md:1098` says 22 tests; there are 32.
- Section 17 mixes step 11's text with "since step 15" inserts, and the x.8 sections are dated evidence logs inside the reference text. Moving them under `docs/reviews/` would let each section state only what holds now.

**L7. clean. Citations to a review that is not in the repository.**
- "review of piece 12, C1/L1/L3/H2/M1" appears in `tinnox-supervisor.service:74` (frozen onto cards), `device-setup:300`, `image.ts:38`, `postbuild30-check-setup:133`, `stage.test.ts:710`, `image.test.ts:40`, README 19.2, 19.8 and 19.10, and RES-113's reason.
- The report exists only in the session scratchpad; `docs/reviews/` has nothing for step 15.
- Smallest fix: commit the report under `docs/reviews/2026-12-05-step15-piece12/`, or drop the identifiers, since the reasons are already written out.

**L8. clean. `usage()` prints `set -euo pipefail`.** `build.sh:30` (`2,28p`; the header ends at line 26) and `ci.sh:35` (`2,32p`; it ends at 31). Print up to the first line that is not a comment instead of a fixed range.

**L9. maintainable. Brittle couplings, each failing closed.**
- `image.ts:105-111` lifts the `fork` refusal by matching the tail of `tree.ts`'s message text. Return a structured problem instead.
- `checkImage` and `image-check.mjs` take six positional arguments, four of them strings in a row (`image-check.ts:45-53`, `build.sh:177`, guard `:65`).
- The guard greps the JSON key order of the launcher's log (`postbuild20:165-167`).
- `postbuild30-check-setup:135-150` cuts device-setup's window block out by text and `eval`s it with stubbed functions. A `device-setup --write-window DIR WINDOW` mode would test the same behaviour.
- `image.test.ts:97` names a parameter `variantOrProduct` that is always the variant.

**L10. maintainable. Rules that live only in the release path or in prose.**
- `ci.sh release` (`ci.sh:75-120`, `:260-263`, `:426-428`) has never run end to end (`README.md:1104`). Its first run is the real tag.
- The file-host port rule is in `build.sh:141-148` for the factory release only. A later release built for port 8443 is signed and published, then stalls on every device, and only `README.md:1015` says so. Move the rule into the release tool's `build`.
- Release mode refuses `.invalid` but takes `http://localhost`, which the tool allows.
- `TINNOX_FACTORY_SEQUENCE` must be set, but nothing compares it with the last image's, so two images can still both be `r1`.

**L11. clean. RES-113 and RES-110's switch carry `acceptedOn` dates while `acceptedBy` says nobody accepted them.** `docs/security/controls.json:2476`, `:2524-2525`.
- Both have an owner and a review date.
- My judgement: RES-113 is acceptable for a supervised pilot. Its egress is narrowed to ports 443 and 53, and the listener is behind the firewall alone.
- Only Michael can accept either, and he should before a pilot card is flashed.

## Observations

- The unit's sandbox is frozen with the image: loopback 7421, TCP 443 and 53 out, `/data`, no devices, no capability. A later release that needs anything else, such as display power over CEC, another port or the device's own addresses, needs a reflash. Check this against the pilot's feature list before cards are written.
- Every image from CI talks to the test environment's API. Moving pilot devices to production is a reflash, as 17.2 and 17.11 already say.
- A hand-built `build.sh field` takes a dirty tree, a default sequence of 1 and any file host. Only `ci.sh release` refuses those.

## Verdict

**Ready to merge after named fixes: L4, L5, L6 and L8 (wrong statements, small edits) and M2 (commit the harness).** Nothing found by reading would force a reflash. No card should be flashed from it until M1's checks have passed on a device and Michael has decided L11; M3 and L1 are best fixed before then, because they sit in what gets frozen.
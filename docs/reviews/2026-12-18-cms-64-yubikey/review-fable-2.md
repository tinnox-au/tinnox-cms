# Review: CMS-64, a root key on a YubiKey (second pass)

Reviewer: Fable 5.2, independent (built none of it), read-only, after the fixes of the first pass. The report is kept as it was written; its line numbers are of the code before the fixes of its own findings (`README.md`).

## Verdict

All eight first-round findings are fixed or fixed as far as the builder chose. I found no integrity problem and no way a refusal line carries the PIN. Four Low findings and some doc overclaims are new. `npx vitest run scripts/player-release` passes: 14 files, 307 tests. Nothing in the repository was changed.

## Findings

**YK2-01, Low. `scripts/player-release/cli.ts:233-240`**
- The `--out` check uses `stat` and only refuses an existing path. A missing or unwritable parent directory, or a dangling symlink at `--out`, passes.
- Scenario: `--out ~/missing-dir/keyset.json` takes two PINs and two touches, then `writeNewFile` fails with a raw ENOENT/EEXIST and the signed set is lost.
- Fix: before any YubiKey is read, use `lstat` and check the parent is a writable directory; or create the file with `wx` first and remove it on failure.

**YK2-02, Low (tests and B19.11 proof). `scripts/player-release/yubikey-sign.test-support.py:163,171`**
- The driver replaces both `open_terminal` and `ask_pin`, so no test runs the real terminal code (`yubikey-sign.py:84-120`): `/dev/tty` rather than stdin, echo off, echo restored, the `stop` handler.
- The exact YK-01 bug would still pass the suite. The B19.11 title's "the PIN goes from the terminal to the YubiKey" has proof `test` but is held only by the hand run.
- Fix: a pty test. My scratch script does it in about 30 lines with `pty.fork` (`/private/tmp/claude-501/s/802997708468/scratchpad/fable2/ptytest.py`). Otherwise narrow the title.

**YK2-03, Low (docs). Design 18.5, trust README last paragraph, `scripts/player-release/yubikey.ts:29`**
- "About 14 key records" is high for production. With product `player-device-linux`, origin `https://app.tinnox-one.com.au` and `sequences.to` of 1000000, I measured line 2 at 2915 bytes for 13 records and 3130 for 14.
- So the limit is 13 records, fewer with revoked roots or a second environment per record.
- Fix: say "13 with the production origin".

**YK2-04, Low (docs). `docs/security/control-matrix.md:43`**
- "The roots that sign key sets are Ed25519 keys made on three YubiKeys" is present tense. `infra/player-image/trust/roots.json` still holds one development root with threshold 1 (RES-110 is open; design 18 says so).
- Fix: "will be, once roots.json lists them".

**Observations**
- **Echo on other signals.** SIGQUIT (Ctrl-\) and SIGKILL still leave echo off; confirmed in a pty. Design 18.4's "Echo is restored on every exit" overclaims; say "on return, Ctrl-C, SIGTERM and SIGHUP".
- **Timeout message.** The five-minute limit shows as "YubiKey: stopped", not as a timeout (`yubikey-sign.py:120`).
- **Interpreter resolved twice.** `cli.ts:244` resolves the Python again for printing, separately from each run (`yubikey.ts:123,170`). The `realpath` target and the shebang path are not checked for `node_modules`. Both fall under residual (b).
- **Non-UTF-8 PIN.** A non-UTF-8 byte typed as the PIN gives a `UnicodeDecodeError` line that names that one byte and its position (`yubikey-sign.py:109,258`). Negligible.
- **Wording.** Design 18.6 row 1 and the matrix list "a signature that does not verify" under "refused before any signature/before any YubiKey signs". It is refused after signing, before writing.
- **`check:controls` has 18 findings now.**
  - Ten are `failedOn` missing, and four are "[B19.11] … no mutation names it"; I expect both to clear once the mutations are recorded, but did not confirm.
  - One is RES-139 cited at design line 1155 but not registered.
  - Three are row shapes in `docs/reviews/2026-12-18-cms-64-yubikey/README.md:24,27,28`.
- **NFC, unverified pending runtime.** The 5C NFC keys still answer PIV over NFC, where a tap may stand for the touch. The tool refuses NFC but the key does not; consider `ykman config nfc --disable-all`.

## Per-finding verdicts

| Id | Verdict | Where |
|---|---|---|
| YK-01 | Fixed. The open works in a pty; hardware run is the builder's | `yubikey-sign.py:92-95` |
| YK-02 | Fixed. Bound checked before any signer; 3045 passes and 3046 is refused at all three places | `common.ts:206-213`, `yubikey.ts:35,251`, `yubikey-sign.py:40,79,178` |
| YK-03 | Fixed, except YK2-01 | `trust.ts:193-211`, `cli.ts:233-240` |
| YK-04 | Fixed. Pty run: echo off while asking, back on after SIGTERM and SIGHUP | `yubikey-sign.py:117-120,232-233` |
| YK-05 | Fixed | `yubikey-sign.py:201-205` |
| YK-06 | Partly, by design. `node_modules`, relative entries and directories are skipped, env is `{LANG}`, the path is printed. No known-prefix rule; the rest is residual (b) | `yubikey.ts:83-91,128`, `cli.ts:243-245` |
| YK-07 | Fixed | `yubikey-sign.py:139-141` |
| YK-08 | Partly. Tags, env test and driver are there; the terminal, signals, timeout and output cap are untested (YK2-02) | `yubikey.test.ts:104,248,350,377,451` |
| Extras | Done. Policy recheck and touch mapping | `yubikey-sign.py:185-192,220-223` |

## The stand-in check

- **Equivalence.** I read `verifyKeySet` and `acceptKeySet` (`apps/player-supervisor/src/update/keyset.ts:346-384`). The roots enter only through the signer count. Body rules, `followsHeld` and the version rules do not depend on which roots signed.
- **Threshold.** The real count is covered by `counted` (`trust.ts:182-192`), which matches the device: held-revoked and self-revoked roots are taken out.
- **Result.** The stand-in refuses exactly what the device would refuse, and accepts nothing the device refuses apart from a bad signature, which `signFile` and `judgeKeySet` catch.
- **Determinism and leaks.** The outcome is deterministic; only the throwaway keys are random. Nothing leaks: the stand-in keys and file are never written.
- **Bound ordering.** The `signFile` bound runs after `checkSignable` and before the first `sign`, for mixed signers too.
- **Reduced env.** macOS is shown by the builder's hardware run. Linux with a non-default pcscd socket is unverified pending runtime.

## Mutations

All ten should fail their named block for the right reason. I simulated only `yubikey-pin-before-key-check` (in scratch); the rest is reasoning.

| Id | Fails? | Why |
|---|---|---|
| `yubikey-imported-key` | Yes, both blocks | The imported key resolves instead of being refused |
| `yubikey-policy-not-always` | Yes | The ONCE and CACHED cases resolve |
| `yubikey-not-ed25519` | Yes | The ECCP256 case resolves |
| `yubikey-same-key-twice` | Yes | The message becomes "the same key is given twice". The description should say the key-id check of `yubikeySigners` (`yubikey.ts:281`) is what remains |
| `yubikey-signs-before-threshold` | Yes | The message becomes "signed", from `judgeKeySet` |
| `yubikey-signs-for-non-root` | Yes | A threshold refusal replaces "not one of the roots" |
| `yubikey-signature-unchecked` | Yes, both blocks | A threshold refusal replaces "does not verify" |
| `yubikey-not-isolated` | Yes | The argument list lacks `-I` |
| `yubikey-full-env` | Yes | HOME and TINNOX_SECRET reach the helper |
| `yubikey-pin-before-key-check` | Yes, simulated | The helper asks the PIN and signs; the test sees no refusal |

Safeguards that are tested but have no mutation; worth adding:
- the stand-in check (caught only by the final `signCalls` assertion, since the refusal text is the same);
- the `signFile` bound;
- the PIN length check;
- the USB check;
- the helper's policy recheck;
- the `node_modules` skip;
- the `--out` check.

## Doc overclaims

- YK2-03 and YK2-04 above.
- Design 18.4 "every exit" (see Observations).
- B19.11 title "from the terminal" with proof `test` (YK2-02).
- Design 18.7's RES-139 list lacks the POSIX terminal item and carries the "about 14" figure.
- The trust README says to check the attestation is signed by F9 but gives no command.
- The rest of design 18 and the trust README matches the code.

## Residual RES-139: suggested edits

The draft is accurate. Changes I would make:
- **Date.** Add one; AGENTS.md asks for an owner and a date.
- **(a)** Add: there is no backup of any key. Two YubiKeys lost, or blocked on both PIN and PUK, leaves no quorum, and only a new image gives new roots.
- **(b)** Add three things:
  - such code also learns the PIN;
  - it can substitute the message for a touch the owner gives and report a failure;
  - it can read the PIN-protected management key and overwrite slot 9c, which loses a root but forges nothing.
  
  Name `PATH` and `TINNOX_YKMAN_PYTHON` as what chooses the interpreter.
- **(c)** Add: a counterfeit or altered device could report falsely. The attestations and F9 certificates exist in one place, `~/tinnox-keys/roots/` on the same Mac.
- **(d)** Add: the 3045-byte bound is yubikit 5.9.2's and may move with another version.
- **(e)** Change to "at most 13 records with the production origin (line 2 at most 3021 bytes), fewer with revoked roots".
- **(f)** Add: the terminal handling has no automated test, and SIGQUIT or SIGKILL leaves echo off.
- **New (g).** Not yet run on hardware: two YubiKeys signing one set, B and C through the tool, a wrong PIN, a missed touch. Close these before acceptance rather than accept them.
- **New (h).** Until `roots.json` changes and devices are reflashed, the development root file still signs (RES-110). `--root-key-file` may be mixed with `--root-yubikey`.
- **New (i), unverified.** The NFC interface is still enabled on the keys.

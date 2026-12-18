# Review of board card CMS-64: a root key on a YubiKey

Date: 18 December 2026, Australia/Melbourne (UTC+11).

The change lets the release tool sign a player key set with a root key that never leaves a YubiKey (`keyset --root-yubikey`, `yubikey-key`, the helper `scripts/player-release/yubikey-sign.py`), and checks every rule a device applies before any PIN is asked. Opus 5.5 built it. Fable 5.2, which built none of it, reviewed it read-only before the fixes (`review-fable.md`), and again after them (`review-fable-2.md`). The reports are kept as they were written.

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Branch `claude/production-key-setup-959f93`, on `main` at `d32de416` |
| Reviewers | `review-fable.md`: Fable 5.2, the whole change and yubikit's own code. `review-fable-2.md`: Fable 5.2, the fixes, the mutations and the documents |
| Finding IDs | `YK-01` to `YK-08`, `YK2-01` to `YK2-04`, and `RES-139` |
| Hardware | YubiKey 5C NFC, firmware 5.8.0, through YubiKey Manager 5.9.2 (Homebrew) on macOS, 18 December 2026 (design 18.7) |

## Outcomes

| ID | Reviewers | Our severity | Outcome |
|---|---|---|---|
| YK-01 | `review-fable.md` | High | Fixed: the helper opens `/dev/tty` with `os.open` and `io.FileIO`, as `getpass` does, and narrows the error it reports. Shown on hardware: the PIN was asked, the touch taken and the set signed. A test now runs the terminal code on a pseudo-terminal (YK2-02) |
| YK-02 | `review-fable.md` | Medium | Fixed: a YubiKey signs at most 3045 bytes. A signer says the most it signs (`maxMessageBytes`), and `signFile` refuses a longer message before any signer is asked. The helper refuses one too. Shown on hardware at 3045 and 3046 bytes. Design 18.5 and the trust README give the bound: 12 or 13 records (YK2-03) |
| YK-03 | `review-fable.md` | Low | Fixed: `prepareKeySet` signs line 2 with throwaway keys under throwaway roots of the same threshold, and reads that set with `verifyKeySet` or `acceptKeySet` before any root is asked. Every rule of the body and of the held set is therefore judged first. `keyset` checks `--out` before it reads any YubiKey (YK2-01) |
| YK-04 | `review-fable.md` | Low | Fixed: SIGTERM and SIGHUP raise `SystemExit` in the helper, so echo is restored by its `finally`. Tested on a pseudo-terminal since YK2-02 |
| YK-05 | `review-fable.md` | Low | Fixed: a PIN that is not 6 to 8 characters is refused before it is sent, and the refusal says that no try was used |
| YK-06 | `review-fable.md` | Low | Fixed: PATH entries that are relative or under `node_modules`, and a `ykman` that is not a file, are skipped. The helper's environment is `LANG` alone. The interpreter that is given the PIN is printed before any PIN. Signing worked on hardware with that environment. That the interpreter is chosen by the PATH or `TINNOX_YKMAN_PYTHON`, unpinned, is part of RES-139 |
| YK-07 | `review-fable.md` | Low | Fixed: the helper uses only a YubiKey on USB. NFC was turned off on the three keys the same day, at Michael's choice (design 18.7) |
| YK-08 | `review-fable.md` | Low | Fixed: all four describe blocks carry `[B19.11]`. A test gives the helper a full environment and sees none of it. `yubikey-sign.test-support.py` runs the helper's own code with yubikit and the terminal replaced, and `yubikey-terminal.test-support.py` runs its terminal code on a pseudo-terminal. The five-minute limit and the output cap have no test: a test of the limit would wait five minutes |
| YK2-01 | `review-fable-2.md` | Low | Fixed: before any YubiKey is read, `keyset` refuses an `--out` that exists, a link that leads nowhere included (`lstat`), and one whose directory is missing or not writable. The test covers both, with no YubiKey asked |
| YK2-02 | `review-fable-2.md` | Low | Fixed: `yubikey-terminal.test-support.py` runs the helper's `open_terminal` and `ask_pin` on a pseudo-terminal, with standard input on `/dev/null`: echo is off when the prompt shows, the PIN is read from the terminal and not echoed, and echo is back after SIGTERM and SIGHUP. It passed on macOS and on Linux (Ubuntu 24.04 with Python 3.12, Debian with Python 3.13, in Docker). The helper now turns echo off before it shows the prompt, so the test does not race it. Mutations `yubikey-pin-from-stdin` and `yubikey-echo-left-off` |
| YK2-03 | `review-fable-2.md` | Low | Fixed: measured, line 2 holds 13 records that name the production origin and 12 that name the test origin. Design 18.5, the trust README and `yubikey.ts` now say so |
| YK2-04 | `review-fable-2.md` | Low | Fixed: the control matrix and threat T18 say that the YubiKey roots are to replace the development root once `roots.json` lists them, with (2026-12-05-step15, RES-110) until then |
| RES-139 | Both reports | Medium | Accepted by Michael on 18 December 2026 ("Accept"), to be reviewed by 18 March 2027: what the hardware roots leave, worded with both reports' notes (design 18.7). NFC was turned off on the three keys the same day, at his choice, and he chose to find a USB setup that sees two YubiKeys at once before the real key set is signed |

Also from the reports:

- **Observations of `review-fable.md`.** The helper's `sign` now checks again, before the PIN, that the key was made on the YubiKey and that both policies are ALWAYS, not only that it is the expected key. A missed touch is reported as such. The others hold as the reviewer found them, or are part of RES-139.
- **Observations of `review-fable-2.md`.**
  - Design 18.4 no longer says that echo is restored on every exit: SIGQUIT and SIGKILL leave it off.
  - The five-minute limit is reported as no answer in time, not as "stopped".
  - Design 18.6 and the matrix now say that a signature that does not verify is refused before anything is written, not before any YubiKey signs.
  - The trust README gives the `openssl` commands that check an attestation.
  - The PATH test's `node_modules` case is now a real `ykman` file, so it fails without the skip. Before, it was a directory, which the check for a file skipped anyway.
  - The safeguards it listed as tested but with no mutation each have one now: the stand-in set, the bound, the `--out` check, the `node_modules` skip, the PIN length, USB only and the helper's policy check. That makes 19 `yubikey-*` mutations.
  - The other observations are part of RES-139.

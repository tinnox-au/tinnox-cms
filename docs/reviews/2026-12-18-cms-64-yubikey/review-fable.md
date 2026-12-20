# Review: CMS-64, a root key on a YubiKey (first pass)

Reviewer: Fable 5.2, independent (built none of it), read-only. Base: `main` at `d32de416`, with the change uncommitted in the worktree. The report is kept as it was written; its line numbers are of the code before the fixes of `README.md`.

## Verdict

No way was found to make the tool write a key set signed by anything other than a listed root. The `sign` form cannot work as written, though: the helper's terminal open fails on this Mac (YK-01), so the hardware test will stop there before any PIN. Three smaller things should be fixed before the first real signing: a roughly 3 KB message ceiling that surfaces only after the PIN (YK-02), pre-sign checks that miss most body rules (YK-03), and echo left off when the helper is killed (YK-04). All 293 unit tests in `scripts/player-release/` pass. The integrity path holds because every signature is verified against the key the YubiKey reported, that key must be in `roots.json`, and the whole file is then judged by the device's `verifyKeySet`/`acceptKeySet`.

## Findings

**YK-01, High (functional blocker, fails closed). `scripts/player-release/yubikey-sign.py:78`**
- **Wrong:** `open("/dev/tty", "r+", encoding="utf-8")` raises `io.UnsupportedOperation: File or stream is not seekable`. That is an `OSError` subclass, so line 79 turns it into "the PIN is asked on a terminal, and there is none".
- **Evidence:** reproduced under a pty (`script -q /dev/null`) with ykman's Python 3.15.3 and with the helper's own `open_terminal()`.
- **Scenario:** every `keyset --root-yubikey` run ends with that refusal after the `public` calls; no PIN is asked and nothing is signed.
- **Fix:** open as `getpass` does: `fd = os.open('/dev/tty', os.O_RDWR | os.O_NOCTTY)`, then `io.TextIOWrapper(io.FileIO(fd, 'w+'), encoding='utf-8')`. I confirmed this opens in the same pty. Turn echo off before writing the prompt.

**YK-02, Medium. `scripts/player-release/yubikey-sign.py:32,175`; `scripts/player-release/trust.ts:151` (`prepareKeySet`)**
- **Wrong:** over USB, yubikit sends one extended APDU capped at 3062 bytes (`yubikit/core/smartcard/__init__.py:184`, `_MaxApduSize.YK4_3`). With 7 bytes of APDU header and 10 of TLV, the message tops out at 3045 bytes, so line 2 at 3021 bytes. The helper's `MESSAGE_MAX_BYTES` of 64 KiB + 64 promises more.
- **Scenario:** a key set of roughly 14 to 16 keys (about 195 bytes per record), or fewer with several environments or revoked roots, passes every check. The PIN is typed, then `NotSupportedError: APDU length exceeds YubiKey capability` is raised inside `piv.sign`. No PIN try is burnt, but a rotation or revocation set of that size cannot be signed by the hardware roots at all.
- **Purity:** the signing itself is pure Ed25519 by reading. `_pad_message` returns the message unchanged for ED25519 (`piv.py:546-548`) and it goes whole into tag 0x81 of GENERAL AUTHENTICATE (`piv.py:1476-1492`).
- **Fix:** set the helper's limit to the real one and refuse before the PIN. Have the YubiKey signer expose a maximum message size that `prepareKeySet` or `signKeySet` checks. Record the ceiling in design 3.3 and the trust README.

**YK-03, Low. `scripts/player-release/trust.ts:151-197`; `scripts/player-release/cli.ts:236-237`**
- **Wrong:** the comment at `trust.ts:146-150`, `signKeySet`'s doc and USAGE say the PIN is asked only after every check that needs no signature. `prepareKeySet` checks only root membership, duplicates, held verification, version and root count.
- **Missed until `judgeKeySet`, after both PINs and touches:**
  - every body rule of `readKeySetBody` (bad `status`, `sequences`, `products`, `environments`, `limits`, `minSequence`, `revokedRoots` shape, more than 16 keys, duplicate keys);
  - all of `followsHeld` (`revocation_dropped`, `key_unrevoked`, `min_sequence_lowered`);
  - `--out` already existing (`writeNewFile` runs after signing).
- **Scenario:** a spec with `"status":"actve"`, or one that drops a held revocation, gets two root signatures made and then discarded.
- **Fix:** before signing, sign the body with throwaway in-process keys under a shadow `Roots` of the same threshold and run it through `verifyKeySet`/`acceptKeySet` with `held`. That surfaces every body and held refusal without touching the frozen device code. Also check `--out` is absent before signing.
- **Old behaviour:** no accepted set is newly refused. Only refusal texts and their order changed: a same-version set now gets the "does not follow" message instead of `(version_not_newer)`, and the threshold message says "given".

**YK-04, Low. `scripts/player-release/yubikey-sign.py:92-98`; `scripts/player-release/yubikey.ts:99`**
- **Wrong:** echo is restored only through `finally`. Python's default SIGTERM and SIGHUP handling skips `finally`, and Node's `timeout: HELPER_TIMEOUT_MS` sends SIGTERM.
- **Evidence:** reproduced in a pty: after SIGTERM during the PIN read, ECHO stays off.
- **Scenario:** the PIN prompt is left for 5 minutes, or the helper is killed; the shell is left without echo. Ctrl-C is fine, since it raises `KeyboardInterrupt` and `finally` runs.
- **Fix:** install SIGTERM and SIGHUP handlers that raise `SystemExit` before changing termios.

**YK-05, Low. `scripts/player-release/yubikey-sign.py:94-99,166`**
- **Wrong:** an empty line or Ctrl-D gives `pin == ""`. `_pin_bytes("")` pads it to eight 0xFF bytes (`piv.py:353-357`) and `verify_pin` sends it as a real attempt. Any PIN under 6 characters is sent the same way.
- **Scenario:** pressing Enter by accident burns one of three tries.
- **Fix:** refuse a PIN outside 6 to 8 bytes before `verify_pin`, saying no try was used. An over-long PIN already fails harmlessly with a `ValueError` that does not contain the PIN.

**YK-06, Low (and a residual). `scripts/player-release/yubikey.ts:62-86,100`**
- **Wrong:** the interpreter that will see the PIN and drive the YubiKey is whatever the first `ykman` on PATH names. Under `npm run`, PATH starts with the `node_modules/.bin` directories, so a dependency's `ykman` bin is consulted before Homebrew's. Nothing checks the file or interpreter location or permissions, and nothing shows the operator which one was chosen.
- **Scenario:** in practice this needs code execution as the user, which already owns the ceremony. A hostile interpreter can take the PIN and, with the two touches the owner gives anyway, get two root signatures over its own key set. `signFile` would refuse the tool's file, but the signatures already exist.
- **Fix:** skip PATH entries under `node_modules`. Print the resolved interpreter and yubikit version before the first PIN. Preferably require `TINNOX_YKMAN_PYTHON` or a known prefix (`/opt/homebrew/Cellar/ykman/`) for a non-development `roots.json`. Do not pass `PATH` to the child; it does not need it.
- **Also:** a directory named `ykman` on PATH passes `access(X_OK)` and gives a raw EISDIR error rather than a `ToolError` (`yubikey.ts:66-70`).

**YK-07, Low, unverified pending runtime. `scripts/player-release/yubikey-sign.py:107-117`**
- **Wrong:** `list_all_devices([SmartCardConnection])` also returns a YubiKey on an NFC reader. Whether touch ALWAYS is enforced over NFC is not something I could confirm. Over NFC, yubikit also uses short-APDU chaining, so the size limit moves to the firmware.
- **Fix:** refuse a connection whose `transport` is not USB.

**YK-08, Low (tests). `scripts/player-release/yubikey.test.ts:297`**
- The third describe block, which holds the `-I` and helper-argument tests, has no `[B19.11]` tag.
- Nothing tests the reduced environment. Deleting `env:` at `yubikey.ts:100` survives.
- Nothing tests the timeout or the output cap.
- Nothing exercises the helper's `sign()`: expected-key check before the PIN, PIN from the terminal only, no retry, echo restore. YK-01 passed the suite for that reason.
- **Fix:** add a pty test that loads the helper with stub `ykman`/`yubikit` modules in `sys.modules` and drives `sign()`. Add a fake-python test that dumps its environment.

**Observations**
- **Integrity checks hold.**
  - Serial aliases such as `037008955` and `37008955` pass the serial check but are caught by the key-id duplicate check (`yubikey.ts:246`, `common.ts:137`, `trust.ts:161`).
  - A key file and a YubiKey holding the same key are caught at `trust.ts:161`.
  - Revoked roots are counted as the device counts them (`trust.ts:182-187` against `keyset.ts:350-360`).
  - The `trust.ts:161` duplicate check is redundant with `checkSignable`.
- **PIN exposure.** The PIN is not in argv, the environment, stdout or stderr, and never reaches Node. Refusal lines carry no PIN. `pin = None` does not wipe memory.
- **Type-ahead.** Between the first YubiKey's touch and the second prompt, echo is on. A PIN typed early is shown on screen and then discarded by `TCSAFLUSH`.
- **Wrong device gets the PIN.** `sign()` re-checks only key type and public key, not the policies (`yubikey-sign.py:153`). A device that claims the serial and reports the root's public key would be sent the PIN. This is a physical attack and yields no signature.
- **Touch timeout.** Unverified: an `ApduError` on touch timeout would go through the catch-all at `yubikey-sign.py:207-208` as a raw line. If so, map it to "no touch in time; run again".
- **Wasted signature.** A wrong PIN on the second YubiKey discards the first one's signature. The rerun asks the first again; no tries are lost.

## Unverified pending runtime

- That a 5.8.0 YubiKey's slot 9c signature is plain RFC 8032 over the whole message and verifies with Node's `verify(null, ...)`.
- The firmware's own maximum message size; only the client's 3045-byte cap was read.
- Touch behaviour over NFC, and how a touch timeout is reported.
- That pyscard/PCSC needs nothing beyond `PATH`, `HOME` and `LANG` on macOS (probably yes) and on Linux (`PCSCLITE_CSOCK_NAME` if non-default). `C.UTF-8` exists on this Mac.
- That `get_slot_metadata` reports `generated`, PIN and touch policy as the attestation does.
- That `/dev/tty` and Ctrl-C behave the same under `npm run player-release` (same foreground process group) once YK-01 is fixed.

## Suggested mutations for B19.11

Each fails a test today unless noted.

| Id | Safeguard removed | Edit | Caught by |
|---|---|---|---|
| `yubikey-imported-key` | key must be made on the YubiKey | `yubikey.ts`: `about['generated'] !== true` to `=== null` | "[B19.11] a root key on a YubiKey" |
| `yubikey-policy-not-always` | PIN and touch at every use | `yubikey.ts`: `!== 'ALWAYS' \|\| about['touchPolicy']` to `&&` | same |
| `yubikey-not-ed25519` | Ed25519 only | `yubikey.ts`: drop the `keyType` refusal | same |
| `yubikey-same-key-twice` | one key cannot count twice | `yubikey.ts:246`: drop the key-id duplicate refusal | same |
| `yubikey-signs-before-threshold` | no PIN for a set short of roots | `trust.ts`: `counted < read.roots.threshold` to `counted < 0` | same (message "given", and `signCalls` empty) |
| `yubikey-signs-for-non-root` | no PIN for a key that is not a root | `trust.ts`: drop the `roots.has(key.keyId)` refusal | same |
| `yubikey-signature-unchecked` | signature verified before use | reuse the edit of `kms-signature-unchecked` | add `yubikey.test.ts` "[B19.11] keyset --root-yubikey and yubikey-key" to its tests |
| `yubikey-not-isolated` | `-I` | `yubikey.ts`: `['-I', YUBIKEY_HELPER, ...args]` to `[YUBIKEY_HELPER, ...args]` | caught only once the third describe is tagged |
| `yubikey-full-env` | reduced environment | `yubikey.ts`: drop `env:` | survives today; needs the test from YK-08 |
| `yubikey-pin-before-key-check` | expected key checked before the PIN | `yubikey-sign.py`: `or raw != expected` to `or False` | survives today; needs the stub test from YK-08 |

The B19.11 title should name only what the tests hold: Ed25519, generated on the device, PIN and touch ALWAYS, no signature written that does not verify with the reported key, no signature asked before the pre-sign checks, and `-I`.

## Doc and residual notes

Each needs an owner and a date.

1. **One holder.** The owner holds all three YubiKeys and all PINs. Two of three guards against loss and single-device theft, not against the holder or coercion. Record where the keys are kept and that the PINs differ.
2. **The signing Mac is trusted.** A YubiKey has no display, so PIN plus touch authorises whatever bytes the host sends. Malware as the user at ceremony time can obtain two root signatures over its own key set. This covers Node, npm dependencies, ykman's Python and yubikit, Homebrew, and the PATH choice of YK-06. `signFile` protects the file written, not what the key signed. Mitigation to record: a clean checkout, `npm ci`, a printed body hash, and the tool printing the interpreter path.
3. **Attestation.** It was checked by hand and not to Yubico's root, and the tool does not check it. `generated` and the policies are the device's own report through `get_slot_metadata`, so a counterfeit or modified device could lie. Say whether the attestation certificates are archived and who verifies the chain.
4. **Firmware and library.** Firmware 5.8.0 cannot be updated; a firmware flaw means replacing the roots through a new image. The ykman and yubikit version is unpinned, outside the lockfile, as the AWS CLI is for KMS.
5. **Other credentials on the keys.** PIN retry count, PUK and management key handling are unstated: a default management key lets anyone with the YubiKey overwrite slot 9c (a loss of the root, not a forgery), and a blocked PIN plus blocked PUK loses that root. Three wrong PINs on two YubiKeys leaves no quorum until the PUK is used.
6. **Message ceiling.** State the roughly 3 KB limit of YK-02 in design 3.3 and the trust README: at most about 14 key records for a hardware-signed set.
7. **Development root.** RES-110 ends only when `roots.json` no longer lists it and devices are reflashed. Pilot images keep trusting the key file. The tool still accepts `--root-key-file` beside `--root-yubikey` by design; `prepareKeySet` only requires each to be a listed root.
8. **Platform.** The helper needs a POSIX terminal: no Windows and no CI. Say so in USAGE or the README.

Files reviewed: `/Users/michael/Documents/github/tinnox-cms/.claude/worktrees/pairing-tab-scroll-issue-b0d0c4/scripts/player-release/{yubikey-sign.py,yubikey.ts,yubikey.test.ts,trust.ts,trust.test.ts,cli.ts,common.ts}`, `apps/player-supervisor/src/update/keyset.ts`, `docs/reviews/2026-12-09-cms-68-kms/README.md`, `docs/security/{controls.json,mutations.json}`, and `/opt/homebrew/Cellar/ykman/5.9.2/libexec/lib/python3.15/site-packages/yubikit/{piv.py,core/smartcard/__init__.py}`. Nothing in the repository was changed; the probe scripts are in the session scratchpad.

# Trust files of the player image

What the device trusts to sign its updates (`docs/linux-player-update-design.md`, section 3.3; `infra/player-image/README.md`, section 19.4). `build.sh` copies the two files of this directory into the image as `/opt/tinnox/trust/`, unless `TINNOX_TRUST_DIR` names another directory:

| File | What |
|---|---|
| `roots.json` | The root public keys and how many of them must sign a key set. A root marked development is refused by a field build |
| `keyset.json` | The first key set, signed by the roots: the release keys, their sequences, products and environments |

Both hold public keys only. **No private key is ever in this repository**: the release tool's `keygen` refuses to write one inside any git working tree, and refuses to read one from there.

Until the files exist, `build.sh` stops with a message that names this page. A build that must not trust a real key (CI, or a test on the Mac) uses `infra/player-image/make-throwaway-trust.sh` instead, whose private keys are deleted before it ends: such an image can never take an update.

## The key set and the release keys

`keyset.json` is version 1, signed on 19 December 2026 by the roots on YubiKeys A and B (below), from the spec `~/tinnox-keys/keyset-1-hardware.json`:

```json
{"version":1,"keys":[
  {"key":"<release-1>","status":"active","sequences":{"from":1,"to":999999},"products":["player-device-linux"],"environments":["https://app.test.tinnox-one.com.au"]},
  {"key":"<the KMS key>","status":"active","sequences":{"from":1000000,"to":1999999},"products":["player-device-linux"],"environments":["https://app.tinnox-one.com.au"]}]}
```

- `release-1.pem` is the test site's key (U6): a file in `~/tinnox-keys`, made with `keygen` on 6 December 2026, that signs releases for the test API's origin only (`tinnox.api_origin` in `recipe/config/tinnox-common.yaml`): `npm run player-release -- sign <tree> --roots infra/player-image/trust/roots.json --keyset infra/player-image/trust/keyset.json --key-file ~/tinnox-keys/release-1.pem`.
- Production releases are signed by a key that never leaves AWS KMS (`docs/linux-player-update-design.md` section 16, `infra/aws/README.md`, the production release key), key id `5c8ef53280076e70`, for the production API's origin only. `npm run player-release -- kms-key --kms-key <its alias ARN>` prints its public half; the key set is published to the production file host once that exists.
- A range bounds what a leaked key can sign. A new key's range starts above every other key's: 2000000 for the next. Such a key cannot sign a release that exists already: `sign` and the device both refuse it (`out_of_range`).

Commit `roots.json` and `keyset.json`, never a `.pem`. The next key set is version 2, signed with `--held infra/player-image/trust/keyset.json`.

## Replacing and revoking a release key

Retire the key first. Revoke it only when **every screen reports a release whose first published `release.json` was signed by a key the new set keeps, active or retired** (`docs/linux-player-update-design.md`, 3.3).

| Status in the key set | Installs a release it signed | Starts a release it signed that the device holds |
|---|---|---|
| `retired` | No | Yes |
| `revoked` | No | No |

So retiring already stops a leaked key from putting anything new on a device that holds the new set. Revoking adds one thing: a release that key signed, already on a device, no longer starts. That matters if the thief's release may already be on a device. If not, the last step can wait for the slowest screen.

**The order.** To raise only the key set version, keep the current `--sequence` or `--none`. Neither needs `--first-channel`. When moving to a release that no channel of the same product in this environment currently offers, start with a small channel and confirm with `--first-channel`.

1. **Add the new key and retire the old one.** In the next version's spec, the new key is `active`, the old one is `retired`, and every other record stays. Never leave a key out: a device then refuses its releases at start as if it were revoked, and the tool treats it so (the remedy is below). Never narrow a key's sequences, products or environments either: releases outside them stop starting too, and the tool does not check for that. Sign the set with `--held`, publish it (`infra/aws/README.md`, the release file host, step 4), and raise every channel to it with `npm run player-update -- channel-move ... --keyset-version <n>`. From here a device cannot install, or fetch again, a release only the old key signed.
2. **Ship a release under the new key.** Sign it with `--keyset <the new set>`, publish it, record it and move every channel to it (design 14.2). Move or remove every pin that names an older release.
3. **Wait for the screens.** The newest row of `heartbeat_log` of each display names the release it runs, `r<sequence>` (design 14.4). A trial reports its own sequence too, so read it after the update window has closed. A screen that is off or offline reports nothing, and it is not done: wait for it, or accept that it may need a visit.
4. **Revoke.** In the next version's spec the old key is `revoked`. A release under another key that is only retired still starts, so a screen on it need not move first. Sign it with one `--first-published <release.json>` for each release the screens report, then publish it and raise the channels as in step 1. Give the file kept from the release's own signing run, not a copy signed again later.

**What the tool checks.** `keyset` refuses a set that newly revokes a key, or leaves one out, without those files. It refuses a file a device would not start under the new set by a key that is active or retired in both sets: a key the new set brings in has signed nothing a device holds. It judges the files given, not the copies on devices: it cannot know which releases the screens report, and a release signed again passes although the copy on a device is still refused (for a revoked key on an image with CMS-298, until repair mode has replaced it). Step 3 is the safeguard; the tool catches a release you believed was under a key the set keeps and is not.

**Signing an old release again does not replace the wait of step 3.** A device keeps the copy it has, with the old signature, for as long as that copy starts. What happens once the key is revoked depends on the device's image:

- An image from before CMS-298: the refused copy stays, and the new signature never reaches the device. It reaches only a device that no longer has that release.
- An image with CMS-298: a device in repair mode fetches the release signed again and puts it in the place of the refused copy. The screen shows the holding page until the download is done.

Either way the key that signs again must be active and its range must cover the release's sequence. The next key's range starts above every release that exists, so it cannot sign an old one.

**Which image a device carries.** Nothing a screen reports says so: a heartbeat names the release, not the image. So keep a record of the image tag each card was flashed with. The first `player-image-v*` tag is the dividing line: none was pushed before CMS-298, and the first is to be made with the change in it. To check a tag or a commit, run `git grep -c KEY_REFUSED <tag or commit> -- apps/player-supervisor/src/update/stage.ts`: it prints a count when the image has the change, and nothing when it does not. Take a card whose image you cannot name as one from before CMS-298.

**What a device does after step 4, if it still holds a release only the revoked key signed.** It plays on until its next start, and can still move to the new release. At a start it refuses that release and tries the previous one, then the factory release. The factory release takes over if it can read the stored state. If it cannot, the screen shows "This screen is being repaired. It comes back by itself.", and the journal has `release_skipped` with `revoked`, then `repair_mode`. It is stranded unless one of the ways below helps. A device that did move has lost its way back too: a previous release under the revoked key no longer starts.

**Repairing a stranded screen today.** Any one of these:

- Nothing to do, if the device once confirmed another release that is no longer on its disk, that an active key signed, that reads the stored state and that is on the file host. Repair mode fetches it by itself.
- On an image with CMS-298, for a revoked key: put the release the device holds on the file host, signed again by an active key whose range covers its sequence. **The normal upload does not do it:** it skips a file the bucket holds (`--no-overwrite`), so the old signature stays and the screen stays dark. Upload that one `release.json` on its own and invalidate its path (`infra/aws/README.md`, the release file host, the end of step 4), then check with `curl` that the host serves the new first line. Repair mode fetches it at its next try, at most 6 hours later or at a restart.
- For a key that a set left out, on any image: publish a next key set that lists the key again as `retired`, with the same sequences, products and environments as before, and raise every channel to it, as in step 1: a screen that fell back to another release, or that is still playing, learns of a new set only from its channel. The copy on the device then starts again, and no release is signed again. Repair mode looks for the next set by itself, at its next try, when the `release.json` on the file host is refused under the set it holds. So that file must be **the one first published, signed by the left-out key only**. If it was replaced by one signed again, put the first one back (the bucket keeps every version) and invalidate its path. A copy under a left-out key is never replaced by one signed again, on any image, unless its own `release.json` no longer frames or its manifest line changed (design 5.1, step 3).
- Flash the card again.
- On a test image from before CMS-298 only, since a field image has no login: remove the release's directory under `/data/releases`, with that release signed again on the file host by an active key whose range covers its sequence. The device fetches it at its next try, at most 6 hours later or at a restart.

**`--strand-devices`** signs a set that revokes or leaves out a key with no file checked, and is refused for any other set, so it cannot stay in a command line unnoticed. Only the owner may decide to use it, and only for a leaked key whose releases may already be on devices, when a screen that goes dark until someone visits it is better than one that runs them.

## The pilot's development root (DEC-39), retired

From 6 to 19 December 2026 the committed files were one development root, whose private key was the file `~/tinnox-keys/pilot-root.pem`, and a key set signed by it that named release key 1 for the test site. On 20 December 2026 the bench Pi 5, the only device whose image trusted that root, was reflashed with an image built from the files above, and `pilot-root.pem` was destroyed; no other copy was found on the Mac that held it (`docs/linux-player-update-design.md` 18.7). The build switch `tinnox.trust_development_root`, which let a field image trust that root, was removed the same day: a field build refuses any development root.

Its key set stays on the test file host as `player-device-linux/keyset-1`, because a published file never changes. It is not the version 1 the images now carry: a device never fetches the version it holds, and the version it fetches next, 2, follows the hardware set. **Never a test build at a site**: it has SSH, sudo without a password and WPA2-only Wi-Fi (`infra/player-image/README.md` section 7).

## The roots of the hardware keys (U2)

Since 19 December 2026 `roots.json` holds three roots, any two needed, and no development root: `roots` with three `--root <ROOT>` and `--threshold 2`.

Each root is an Ed25519 key made inside a YubiKey 5 (firmware 5.7 or later), in the PIV slot 9c, that needs the PIN and a touch at every signature. It is never exported and has no backup: any two of the three keys sign, so the third is the backup (`docs/linux-player-update-design.md` section 18). Michael holds all three, each in a separate place, with their PINs kept apart from them. The three were made on 18 December 2026 (board card CMS-64).

**Making a root on a new YubiKey** (also the way to replace a lost one). On the Mac, with YubiKey Manager (`brew install ykman`), and only that YubiKey plugged in. Its serial number is printed on it and by `ykman list`. Each command asks for what it needs on the terminal; nothing is typed on the command line.

```sh
ykman --device <serial> config nfc --disable-all                            # USB only: the root never answers a tap
ykman --device <serial> config usb --disable OTP                            # a touch when no signature is asked types no one-time code
ykman --device <serial> piv access change-pin                               # from the factory PIN, 6 to 8 characters
ykman --device <serial> piv access change-puk                               # the PUK unblocks a PIN typed wrong three times
ykman --device <serial> piv access change-management-key --generate --protect   # a new random management key, kept on the YubiKey behind the PIN
ykman --device <serial> piv keys generate --algorithm ed25519 --pin-policy always --touch-policy always 9c ~/tinnox-keys/roots/root-<X>.pub.pem
ykman --device <serial> piv keys attest 9c ~/tinnox-keys/roots/root-<X>.attest.pem
ykman --device <serial> piv certificates export f9 ~/tinnox-keys/roots/root-<X>.f9.pem
npm run player-release -- yubikey-key --yubikey <serial>                    # prints "public key: <ROOT>" and its key id
```

The attestation certificate says the YubiKey made the key, and with which PIN and touch policy. It is signed by the YubiKey's own certificate in slot F9. Before the root goes into `roots.json`, check three things in `~/tinnox-keys/roots`:

```sh
openssl verify -partial_chain -CAfile root-<X>.f9.pem root-<X>.attest.pem         # "OK": the YubiKey's F9 certificate signed it
openssl x509 -in root-<X>.attest.pem -noout -pubkey | diff - root-<X>.pub.pem      # no output: the attested key is the exported one
openssl asn1parse -in root-<X>.attest.pem | grep -A1 41482.3.8                     # HEX DUMP 0302: PIN always (03), touch always (02)
```

Also check that the public key is the one `yubikey-key` printed. This check stops at the YubiKey's own F9 certificate, not at Yubico's root (design 18.7). `yubikey-key` refuses a key that was imported, that is not Ed25519, or that a signature can use without the PIN or a touch. It reads the YubiKey with no PIN.

**Signing a key set with two YubiKeys.** In a terminal, never through a pipe or a script, because the PIN is asked on the terminal:

```sh
npm run player-release -- keyset --spec ~/tinnox-keys/keyset-<N>.json --roots infra/player-image/trust/roots.json \
  [--held <the set devices hold now>] --root-yubikey <serial A> --root-yubikey <serial B> --out <new key set>
```

The tool reads every file, and the key on each YubiKey, with no PIN. It refuses an `--out` that exists or that cannot be written. It checks the set as a device would, before any PIN: a key that is not a root, too few roots, a version that does not follow, and a record the device would not read. It then prints the Python of YubiKey Manager, which is the program given the PIN. For each YubiKey in turn, it asks for that key's PIN and then a touch (its light blinks), and checks the signature before it writes the set. The PIN goes from the terminal to the YubiKey through YubiKey Manager's own Python, not through Node, the command line or the environment. A wrong PIN is tried once and the tool stops, saying how many tries are left. A PIN that is not 6 to 8 characters is not sent at all. Three wrong PINs in a row lock the PIN until the PUK unblocks it.

A YubiKey signs at most 3045 bytes, so line 2 of a key set may be at most 3021 bytes: 13 key records with the production origin, 12 with the test origin. `keyset` refuses a longer set before it asks for any PIN. A YubiKey must be plugged in by USB; the tool refuses one on an NFC reader.

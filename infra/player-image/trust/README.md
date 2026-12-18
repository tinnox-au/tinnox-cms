# Trust files of the player image

What the device trusts to sign its updates (`docs/linux-player-update-design.md`, section 3.3; `infra/player-image/README.md`, section 19.4). `build.sh` copies the two files of this directory into the image as `/opt/tinnox/trust/`, unless `TINNOX_TRUST_DIR` names another directory:

| File | What |
|---|---|
| `roots.json` | The root public keys and how many of them must sign a key set. A root marked development is refused by a field build unless it is built with `tinnox.trust_development_root: y` (RES-110) |
| `keyset.json` | The first key set, signed by the roots: the release keys, their sequences, products and environments |

Both hold public keys only. **No private key is ever in this repository**: the release tool's `keygen` refuses to write one inside any git working tree, and refuses to read one from there.

Until the files exist, `build.sh` stops with a message that names this page. A build that must not trust a real key (CI, or a test on the Mac) uses `infra/player-image/make-throwaway-trust.sh` instead, whose private keys are deleted before it ends: such an image can never take an update.

## The pilot's development root (DEC-39)

Until the hardware root keys of U2 exist, the pilot's images trust one development root, whose private key is a file Michael keeps offline. That is accepted for the pilot only (RES-110, `infra/player-image/README.md` 19.10): no field image goes to a site beyond the pilot until the roots of the hardware keys, below, replace it here (board card CMS-64). A field build refuses it unless built with the switch `tinnox.trust_development_root: y`, so **the pilot's sites get field builds with the switch**: `TINNOX_TRUST_DEVELOPMENT_ROOT=y TINNOX_FILE_HOST=<the file host> infra/player-image/build.sh field`, which `ci.sh release` does by itself while `roots.json` lists a development root. Their inspection says `build switch trust_development_root: y`, and their release notes say that whoever holds the root's key file can sign updates for them. **Never a test build at a site**: it has SSH, sudo without a password and WPA2-only Wi-Fi (`infra/player-image/README.md` section 7). From the repository root, on the Mac, with a directory outside the repository for the private keys (an encrypted volume or a removable drive is better than the home directory):

```sh
mkdir -m 700 ~/tinnox-keys
npm run player-release -- keygen --out ~/tinnox-keys/pilot-root.pem      # prints "public key: <ROOT>"
npm run player-release -- keygen --out ~/tinnox-keys/release-1.pem       # prints "public key: <RELEASE>"
npm run player-release -- roots --development-root <ROOT> --threshold 1 --out infra/player-image/trust/roots.json
```

Then the key set's spec, `~/tinnox-keys/keyset-1.json`, with the release key's public half and the test environment's origin (`tinnox.api_origin` in `recipe/config/tinnox-common.yaml`):

```json
{"version":1,"keys":[{"key":"<RELEASE>","status":"active","sequences":{"from":1,"to":999999},"products":["player-device-linux"],"environments":["https://app.test.tinnox-one.com.au"]}]}
```

```sh
npm run player-release -- keyset --spec ~/tinnox-keys/keyset-1.json --roots infra/player-image/trust/roots.json \
  --root-key-file ~/tinnox-keys/pilot-root.pem --out infra/player-image/trust/keyset.json
```

Commit `roots.json` and `keyset.json`, never a `.pem`. `release-1.pem` signs releases (`sign`), where signing happens (U1); `pilot-root.pem` signs only key sets, a few times in the product's life, and stays offline. The sequences 1 to 999999 bound what a leaked release key can sign; the next key's range starts above it.

`release-1.pem` is the test site's key (U6). Production releases are signed by a key that never leaves AWS KMS (`docs/linux-player-update-design.md` section 16, `infra/aws/README.md`, the production release key): print its public half with `npm run player-release -- kms-key --kms-key <its ARN>`, and name it in a key set with the production API's origin as its only environment and a range above every other key's.

## The roots of the hardware keys (U2)

Three roots, any two needed: `roots` with three `--root <ROOT>` (no `--development-root`) and `--threshold 2`, and a key set signed by two of them. Field images are then built without the switch, which the build refuses once the roots list no development root.

Each root is an Ed25519 key made inside a YubiKey 5 (firmware 5.7 or later), in the PIV slot 9c, that needs the PIN and a touch at every signature. It is never exported and has no backup: any two of the three keys sign, so the third is the backup (`docs/linux-player-update-design.md` section 18). Michael holds all three, each in a separate place, with their PINs kept apart from them. The three were made on 18 December 2026 (board card CMS-64).

**Making a root on a new YubiKey** (also the way to replace a lost one). On the Mac, with YubiKey Manager (`brew install ykman`), and only that YubiKey plugged in. Its serial number is printed on it and by `ykman list`. Each command asks for what it needs on the terminal; nothing is typed on the command line.

```sh
ykman --device <serial> config nfc --disable-all                            # USB only: the root never answers a tap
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

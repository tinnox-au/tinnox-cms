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

Three roots, any two needed: `roots` with three `--root <ROOT>` (no `--development-root`) and `--threshold 2`, and a key set signed by two of them. Field images are then built without the switch, which the build refuses once the roots list no development root. The release tool signs with key files only (`--root-key-file`); signing with a key that never leaves a hardware token is not built yet.

# Every field of a signed release and of a key set: its limits and its refusal (board card CMS-336)

The specification of line 2 of a `release.json` and of a key set, written on 2 January 2027 from the text of `docs/linux-player-update-design.md` (sections 3.1 to 3.3, 13, 14.2 and 17.2; the numbers below are its sections). Only the last column is from the readers, `release.ts` and `keyset.ts`, which are frozen into the device image. It says what a device does with a body that is signed correctly and wrong, which only the signing side or a leaked key can produce.

`release.fields.test.ts` holds the readers to it: every field removed, given twice and replaced by each of 18 odd values, and the limits and the forms of text from both sides. A change here is a change there. The test compares the two: the fields, whether they are required, the reasons, which fields leave something open, and each limit given as a number, which a case must name. It does not read the rest of the words.

The names of a key set's fields are in no part of the design. They are from the published set (`infra/player-image/trust/keyset.json`), and those of `limits` from `keyset.ts`, as the published set has none.

- **The last column is not a decision.** It holds what the design does not say, with what the readers do today. They are frozen, so a device in the field does it until its next image.
- **The reasons** are the readers' codes; the design names none. A file that breaks two rules gives the reason of one of them.
- **Two values under one key:** the device goes by the last one (3.2).
- **A body that is not JSON**, or not UTF-8, is refused as line 2 is, whatever field is at fault.
- **Unknown fields** are ignored, unless `critical` names them or the table says otherwise.

## The manifest of a release

| Field | Required | Type, and the limits the design states | Refused as | Left open: what the reader does |
|---|---|---|---|---|
| `line 2` | yes | One JSON object, at most 256 KiB (above it: `too_large`). `critical` names a field in it that the reader does not know: `critical` | `manifest` | |
| `format` | yes | `tinnox-player-release` | `manifest` | |
| `formatVersion` | yes | The number 1 | `format_version` | |
| `critical` | yes | A list of names; it may be empty | `manifest` | At most 32 names; a name may be there twice |
| `critical[]` | yes | The name of a field the reader knows. Another name: `critical` | `manifest` | A field inside another is named `state.reads`. Text that is no such name (letters, digits and dots, a letter first, at most 64) is `manifest` |
| `product` | yes | The image's product (another: `wrong_product`), which the key may sign for (`key_product`) | `manifest` | Lower-case letters, digits and hyphens, no hyphen first, at most 64; other text is `manifest` |
| `environment` | yes | The device's API origin (another: `wrong_environment`), which the key may sign for (`key_environment`) | `manifest` | Printable ASCII with no space, at most 256. That it is an origin is not checked, only that it is the device's |
| `sequence` | yes | A whole number of at most 15 digits, in the key's range (outside: `out_of_range`) | `manifest` | From 1 |
| `version` | yes | Text, for people | `manifest` | Letters, digits, `.`, `+` and `-`, a letter or a digit first, at most 64. Not checked to be a version |
| `issuedAt` | yes | Text, for people | `manifest` | Letters, digits, `:`, `.`, `+` and `-`, at most 64. Not checked to be a date |
| `minSequence` | yes | A whole number, at most the release's own `sequence` (above: `min_sequence`) | `manifest` | 0 is taken: no floor |
| `state` | yes | An object | `state` | |
| `state.reads` | yes | A list of levels | `state` | 1 to 16 levels, none twice, the one it writes among them |
| `state.reads[]` | yes | A whole number | `state` | 1 to 1,000,000 |
| `state.writes` | yes | A whole number | `state` | 1 to 1,000,000 |
| `requires` | yes | An object with its two fields and no other (3.1) | `requires` | |
| `requires.node` | yes | A Node version as text. Above the image's: `requires_unmet` | `requires` | One to three numbers of at most 4 digits |
| `requires.launcher` | yes | A whole number. Above the image's protocol: `requires_unmet` | `requires` | 1 to 1,000,000 |
| `totalBytes` | yes | The sum of the files, at most 64 MiB | `total_bytes` | |
| `files` | yes | At most 200, no path twice, `supervisor/main.js` and `supervisor/package.json` among them in these letters | `files` | Nor a path twice in other letter cases, nor one that is a file and a directory |
| `files[]` | yes | An object | `files` | |
| `files[].path` | yes | Relative, under `bundle/` or `supervisor/`, each segment matching `FILE_SEGMENT` | `files` | At most 512 characters and 16 segments |
| `files[].bytes` | yes | A whole number, at most 64 MiB. Another than the file's own changes the sum: `total_bytes` | `files` | 0 is taken: an empty file |
| `files[].sha256` | yes | 64 hex characters | `files` | Lower case only |
| `imageFeatures` | no | Dropped, whatever it holds (17.2), so never refused. Named in `critical`: `critical` | `taken` | |

## A key set

| Field | Required | Type, and the limits the design states | Refused as | Left open: what the reader does |
|---|---|---|---|---|
| `line 2` | yes | One JSON object, at most 64 KiB (above it: `too_large`). `critical` names a field in it that the reader does not know: `critical` | `keyset` | |
| `format` | yes | `tinnox-player-keyset` | `keyset` | |
| `formatVersion` | yes | The number 1 | `format_version` | |
| `critical` | yes | As in a release | `keyset` | At most 32 names; a name may be there twice |
| `critical[]` | yes | As in a release. Another name: `critical` | `keyset` | The form of a name as in a release |
| `version` | yes | A whole number. Fetched: above the one held (`version_not_newer`), by at most 64 (`version_step`) | `keyset` | From 1 |
| `minSequence` | yes | A whole number of at most 15 digits. Below the one held: `min_sequence_lowered` | `keyset` | |
| `revokedRoots` | yes | A list; it may be empty. Without one the held set revokes: `revocation_dropped`. A root it names does not count as a signer (`threshold`) | `keyset` | At most 16. A root twice, or one the image does not have, is taken |
| `revokedRoots[]` | yes | A key identifier: 16 hex characters | `keyset` | Lower case only |
| `keys` | yes | At most 16. Without a key the held set revokes: `revocation_dropped` | `keyset` | At least one, and no key twice |
| `keys[]` | yes | An object | `keyset` | |
| `keys[].key` | yes | 32 bytes in base64 | `keyset` | With padding, in the form Node writes. Any 32 bytes are taken, be they no point of the curve, or one of small order (below) |
| `keys[].algorithm` | yes | `ed25519` is the one that verifies | `keyset` | Another name (lower-case letters, digits and hyphens, at most 32) is taken, with a key of at most 1,024 bytes: the record is kept and verifies nothing |
| `keys[].status` | yes | `active`, `retired` or `revoked`. Another than `revoked` for a key the held set revokes: `key_unrevoked` | `keyset` | |
| `keys[].sequences` | yes | An object; its end is not below its start | `keyset` | An unknown field in it refuses the set |
| `keys[].sequences.from` | yes | A whole number of at most 15 digits | `keyset` | From 1. Not a name the reader knows in `critical`: `critical` |
| `keys[].sequences.to` | yes | A whole number of at most 15 digits | `keyset` | Not a name the reader knows in `critical`: `critical` |
| `keys[].products` | yes | A list of products | `keyset` | 1 to 16; one may be there twice |
| `keys[].products[]` | yes | A product | `keyset` | The form of a release's `product` |
| `keys[].environments` | yes | A list of environments | `keyset` | 1 to 16; one may be there twice |
| `keys[].environments[]` | yes | An environment | `keyset` | The form of a release's `environment`: not checked to be an origin |
| `limits` | no | An object. Each limit at least the design's value and at most five times it (13) | `keyset` | Any of the three may be left out, and is then the design's value. The verdict limit must be at least 20 s above the healthy window |
| `limits.healthyWithinMs` | no | 100,000 to 500,000 | `keyset` | |
| `limits.verdictLimitMs` | no | 120,000 to 600,000 | `keyset` | Left out of a set that raises the healthy window, it refuses the set |
| `limits.hangAfterMs` | no | 60,000 to 300,000 | `keyset` | |

## Where the readers and the design differ

The readers take none of the test's bodies that the design forbids, and throw on none. In two places they refuse what it allows:

- A set that raises the healthy window alone is inside the bounds of section 13 and is refused: the verdict limit must stay 20 s above it. Raise both.
- "Any other unknown field is ignored" (3.1) does not hold for `requires` (3.1 says so of `imageFeatures`) nor for `sequences` of a key record. So no later key set may add a field there while a device of this image is in use.

## A key that is no key

The design asks for 32 bytes and not for a sound key. The reader takes any 32 bytes as the key of a record, and as a root of `roots.json`. What a signature under such a key is worth depends on the Node that runs the reader:

| The 32 bytes | Node with the check | Node without it |
|---|---|---|
| One of the 14 encodings of a point of small order, 32 zero bytes among them | Nothing verifies under it | Anybody can make a signature for any release, with no private key |
| No point of the curve | Nothing verifies under it | Nothing verifies under it |

- **With the check:** Node 24 from 24.19.0 and Node 26 from 26.5.0 (<https://github.com/nodejs/node/pull/64026>). The image's Node is 24.23.0 (`node.pin`), since 8 December 2026. So no device with a later image takes a release forged under such a key, and nothing in a frozen file has to change for it.
- **Without it:** Node 20, 22 and 25, 24 before 24.19.0 and 26 before 26.5.0. That is an image from before 8 December 2026 (Node 20.19.2), and the repository's own Node 22, on which the release tool runs.
- **How it could happen:** two roots must sign the set that names such a key, and roots can name any key. So it is a mistake to guard against and not a way in. The release tool does not refuse such a key, nor say that one that is no point of the curve can never verify.

`release.small-order.test.ts` holds both columns for the 14: on a Node with the check a forged release is refused as `signature` and a forged key set as `threshold`, on another both are taken. It also holds the image's Node to one with the check.

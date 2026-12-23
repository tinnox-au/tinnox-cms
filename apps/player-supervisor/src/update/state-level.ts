// The stored-state level of this supervisor (docs/linux-player-update-design.md, section 7.3):
// the level it writes, and the levels it can read. The release builder
// (scripts/player-release/) copies both into the `state` field of every release manifest, and the
// launcher compares them across releases so a rollback never leaves state the older release
// cannot read. The level covers every byte the supervisor keeps: the records of state.json, the
// layout of media/, watchdog/ladder.json and its own files under /data/update.
//
// The fingerprint test (state-level.test.ts) holds these numbers to the formats: a change to a stored record, the
// state file's format, the media layout or the ladder file without a new level fails it. A new
// format takes two releases: the first adds the new level to STATE_READS and still writes the old
// one; the second writes it.
//
// Level 2 (CMS-18, web pages on screens): the active and the staging record may hold a manifest
// of version 6, with web items. Release 0.8.0 was the first of the two: it read level 2 and still
// wrote level 1. This is the second, from release 0.9.0: it writes level 2, so the state routes
// store a manifest of version 6 and the device player takes one from the server
// (DEVICE_STORED_MANIFEST_VERSION of @tinnox/player-state is 6; state-level.test.ts holds the two
// numbers together). A device takes this release only from one that reads level 2, and goes back
// from it only to one: 0.8.0, never a release before it (state_incompatible).
//
// Level 3 (CMS-117 and CMS-142, maps and directories on screens): the active and the staging
// record may hold a manifest of version 7, and a media store may hold a map's public document as
// `<sha256>.json`. This is the first of its two releases, 0.10.0: it reads level 3 and still
// writes level 2, so the state routes store no manifest above version 6
// (DEVICE_STORED_MANIFEST_VERSION stays 6, and the device player still reports version 7 as
// unsupported) and a store keeps no map (file-asset-store.ts, writableType). The second, 0.11.0,
// changes STATE_WRITES to 3 and
// DEVICE_STORED_MANIFEST_VERSION to 7, with its own folder of pins
// (docs/wayfinding-plan.md section 14.22 lists all it changes).
export const STATE_WRITES = 2;
export const STATE_READS = [1, 2, 3] as const;

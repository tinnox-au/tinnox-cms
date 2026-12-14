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
// of version 6, with web items. This release is the first of the two: it reads level 2 and still
// writes level 1 (the state routes refuse a manifest above DEVICE_STORED_MANIFEST_VERSION of
// @tinnox/player-state, and the device player refuses version 6 from the server). The next
// release sets STATE_WRITES to 2 and DEVICE_STORED_MANIFEST_VERSION to 6, with its own folder of
// pins; state-level.test.ts holds the two numbers together.
export const STATE_WRITES = 1;
export const STATE_READS = [1, 2] as const;

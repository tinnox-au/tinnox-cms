# Player supervisor

The service that runs on a Linux player device beside the kiosk browser (`docs/linux-player-build-plan.md`, sections 2.2 and 2.3). It listens on `127.0.0.1` only and serves, on one origin (`http://127.0.0.1:7421` by default, `DEVICE_LOOPBACK_ORIGIN` of `@tinnox/player-state`):

- the files of a built player bundle, with the player's security headers (`PLAYER_SECURITY_HEADERS`, held equal to the Vite server's by `apps/player-web/src/security-headers.test.ts`);
- its own interface under `/local/`: `GET /local/health`, the state interface under `/local/state/`, the asset interface under `/local/assets/` and the page's alive report, `POST /local/alive` (all below).

It refuses:

- any request whose `Host` is not exactly `127.0.0.1:<port>` (DNS rebinding);
- a `/local/` request with an `Origin` other than its own or a `Sec-Fetch-Site` other than `same-origin`, and every `/local/` request but `GET /local/health` without the header `X-Tinnox-Local: 1` (`LOCAL_REQUEST_HEADER`);
- every `OPTIONS` request, every method but `GET`, `HEAD`, `PUT`, `POST` and `DELETE`, a body larger than its route allows, and any path outside the bundle directory or under `/local/` in it, and anything in the bundle that is not a regular file (a directory, a link, a named pipe).

It never sends an `Access-Control-*` header. The refusals are in `src/guard.ts`; a route is added to the list given to `startSupervisorServer` (`src/server.ts`) and cannot skip them.

**What the refusals do not cover.** They are written against a hostile web page in the kiosk browser (plan section 2.3), not against other programs on the device:

- There is no caller authentication. `Origin` and `Sec-Fetch-Site` are checked only when a request has them, so any local process, under any user, that sends the right `Host` and `X-Tinnox-Local: 1` is accepted, and can read the state (the device token with it) and the media. The state file itself is readable by the supervisor's user only; the interface is not. This is a limit of the design: the device runs no other user's programs.
- A hard link inside the bundle directory to a file outside it is served: it is that file. Only someone who can write to the bundle directory can make one, and on the device it is on the read-only root.
- Answers Node sends before the supervisor's handler runs carry no security headers and pass no refusal: `100 Continue` to a request with `Expect: 100-continue` (a browser cannot send it), the `400` to a request Node cannot parse, and the `431` to headers that are too large. None has content.
- A whole request may take half an hour (`requestTimeout`, for the largest upload on a slow card). The bound is the server's, so it applies to every request; the headers must still arrive within 10 seconds.

## Configuration

Read once from the environment at start (`src/config.ts`). A wrong value stops the supervisor with a `start_refused` log line that names the variable.

| Variable | Default | What |
|---|---|---|
| `TINNOX_SUPERVISOR_DATA_DIR` | required | Absolute path of an existing directory. The state file lives in its `state/` directory and the media files in its `media/` directory, which the supervisor makes. It must be on a file system with hard links and an atomic rename (ext4 on the device). It must not be the bundle directory, inside it or around it, compared by their real paths: every bundle file is served without the `/local/` refusals |
| `TINNOX_SUPERVISOR_BUNDLE_DIR` | required | Absolute path of the built player bundle. It may be a link; it is resolved on each request |
| `TINNOX_SUPERVISOR_PORT` | `7421` | The port on `127.0.0.1` |
| `TINNOX_SUPERVISOR_HOST` | `127.0.0.1` | Only `127.0.0.1` is accepted; any other value stops the supervisor |
| `TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES` | `1073741824` (1 GiB) | The free space the media files must leave on the data partition, for the state file, the log and the browser profile. A whole number of bytes |
| `TINNOX_SUPERVISOR_LOG_DIR` | `log` in the data directory | Absolute path of the persistent log's directory (the watchdog, below). Made with mode 0700 if it is missing; one that cannot be made does not stop the supervisor. It must not be the bundle directory, inside it or around it |
| `TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND` | unset: off | The command the watchdog runs to restart the browser, as a JSON array of strings: an absolute program, then at most 15 arguments, for example `["/usr/bin/systemctl","restart","tinnox-kiosk.service"]`. Unset, the watchdog restarts nothing and logs what it would have done |
| `TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND` | unset: off | The same for a device restart, for example `["/usr/bin/systemctl","reboot"]`. Refused without the browser command: the ladder would count three browser restarts that never ran and restart the device at the fourth silence |

## The player state

The device's durable player state (plan section 2.4) is one file, `state/state.json` in the data directory, behind the `StateStore` interface of `@tinnox/player-state`: the registration with the device token, the active and staging versions, the pairing session, the stored errors, the ceiling of the heartbeat sequence and the player's clock. `src/file-state-store.ts` holds what the records mean; `src/state-file.ts` holds the format and the write.

**The state interface.** One route per `StateStore` method, under `/local/state/`, and `POST /local/state/reset` (`STATE_RESET_ROUTE`), the device player's local reset, which removes every record and the previous generation of the file so the next start pairs again. The paths, the methods and the JSON bodies are the table `STATE_ROUTES` of `@tinnox/player-state/state-routes` (`packages/player-state/src/state-routes.ts`), which the device player's client reads too (step 9). A body that is not JSON or does not match its schema is answered `400 {"error":"invalid_request"}` and changes nothing; a failed write is answered `500`, after which the change may or may not have been applied and the next read says which. Every route is behind the refusals above.

**One writer.** Every call, a read too, goes through one queue in the supervisor and runs alone. The supervisor listens before it opens the state directory, so a second supervisor started by mistake on the same port stops before it touches the directory. Two supervisors on different ports must never share a data directory. At a stop the port is released first and the last writes finish after it (at most a few seconds), so a supervisor must not be started on the same data directory until the one before it has exited. A service manager that restarts the unit waits for that; the device's unit does (`infra/player-image/README.md`, section 17.3: systemd starts a unit's new process only when every process of the old one has exited), and a start by hand must wait for the `stopped` log line. If two did overlap, the checksum would notice a state file made of both and the next start would fall back to the previous generation: noticed and logged, not silent.

**The write.** Each change writes the whole state to `state.json.tmp`, syncs it, keeps the current file as `state.json.previous` (a hard link), renames the new file over `state.json` and syncs the directory. A process that stops at any point leaves the old state or the new one. The start that makes the `state/` directory also syncs the data directory, which holds its name. The file has mode 0600 and its directory 0700; both are put right at start. The token and the records are not encrypted (plan section 2.4).

**The format.** Two lines: a JSON header with the length and the SHA-256 of the second line, and the records as one JSON object. A file that is cut short, has a changed byte or has another format version is noticed instead of being read as a state. The file is not meant to be edited by hand: an edit breaks the checksum.

**A state file that cannot be read.** At start, each of these writes a log line and none is silent:

| Log event | What happened | What the supervisor does |
|---|---|---|
| `state_file_absent` | No state file and no previous generation: a first start | Starts with no registration |
| `state_file_unreadable` (with `reason`) then `state_previous_used` | The state file failed its checks | Renames it to `state.json.unreadable-<time>-file`, and continues from `state.json.previous`: still paired, with the state before the last change |
| `state_previous_used` with `reason: missing` | The state file is gone and the previous generation is there | Continues from the previous generation |
| `state_previous_unreadable`, `state_started_empty` | Neither file can be read | Keeps both aside and starts with no registration: the device must be paired again |
| `state_record_unreadable` (with `record`) | The file is whole, but one record does not match this build's schema (a file from a newer build) | Reads that record as absent, as the browser player does, leaves it in the file until a change replaces it, and keeps a copy of the file as `state.json.unreadable-<time>-copy`. The line is written at every start while the record is there; the copy is made once for each distinct content of the records that cannot be used, not at every start |
| `state_previous_used` then `state_write_failed` (with `code`) | The recovered state could not be written back as the state file (a full or failing data partition) | Starts all the same, from the previous generation, which is still there: reads answer, changes are answered `500` until a write succeeds, and each start falls back again until one does |
| `state_temp_removed`, `state_mode_corrected` | A leftover of a write that did not finish; a mode that was loosened | Removes it; sets the mode |

`state_write_failed` (with the system's `code`) is also written when a change cannot be written while the supervisor runs. The store then reads the directory again before its next call, and that read comes from the operating system's cache: after a failed sync it can show a change that the storage does not hold, and a power cut would then bring back the state before it. Every such line is therefore a change that may be lost, whatever the next read says.

At most four files that could not be read are kept (`-file` and `-previous`), the newest, and, counted apart so that a copy never pushes one of those out, at most four copies (`-copy`). None is ever used as the state again; they are there for a person. They may hold a device token, and a revocation, a new registration and a local reset do not remove them: such a file can hold a dropped credential until newer ones push it out. That is part of the limit the plan records in section 2.4 (the token is not encrypted at rest, and wiping a revoked device is phase 4); whether those three changes should delete the files, at the price of the evidence, is not decided. A change that replaces or revokes the registration removes `state.json.previous` before it is written, so a fallback never brings back a registration or a credential that was dropped. A fallback can bring back the publication that was active before the last activation; the player then syncs as after any restart.

**The heartbeat sequence.** The player asks for a number about every 15 seconds. The file holds a ceiling, not the last number: numbers under the ceiling are handed out from memory, and a number past it writes a new ceiling one hour of clock time further on (twice in a row, so the previous generation holds it too). After a restart the sequence continues above the ceiling. So the storage sees two small writes an hour instead of one every heartbeat, and the price is a jump: after a restart the numbers run up to an hour ahead of the clock, then count by one until the clock passes them. The server only compares them. The jumps add up: a supervisor that restarts again before the clock has passed the numbers (a restart loop) starts above a ceiling that was already ahead, so it runs about one more hour ahead of the clock at each such restart. That is harmless while the state file lives, and a new registration starts the sequence again; only a state that lost the ceiling and kept the registration would send numbers below the last one the server took, for as long as that lead.

The clock value of a request is taken from 0 to the first moment of the year 3000 (`HEARTBEAT_NOW_MAX_MS`); any other is answered `400` and moves nothing, because the sequence never goes back and one such number would hold it. A sequence that a file has put at the largest whole number is answered `500` instead of the same number twice, until a new registration.

**The clock (step 16, OFF-06).** The record `clock` holds `floorMs`, the last known good time (a server time the player accepted, carried forward by its monotonic clock; never the device clock), and `offsetMs`, server time less the device clock at the last accepted server time (`ClockRecordSchema` of `@tinnox/player-state`). The Pi has no clock battery, so after a power cut its clock can read 2001 or a stale time until the network is up; the player then starts its playback clock from the floor instead, and schedules play at about the right time (late by however long the device was off). The page writes the record (`GET` and `PUT /local/state/clock`), the supervisor only keeps it: when the player first accepts a server time in a run and the stored record does not already match it (offset within 30 s, floor at most 15 minutes behind), when the offset moves by more than 30 s from the stored one, otherwise every 15 minutes while it runs, with or without a network, and, best effort, when the page is hidden or unloaded (`pagehide`) if the floor moved by more than 30 s since the last write. That is about four writes of the state file an hour on top of the heartbeat ceiling's two; a restart writes nothing until the player has run 15 minutes, its floor has moved 15 minutes past the stored one, or its offset no longer matches, so a restart loop, with or without a network, does not wear the card.

The known limit against OFF-06, which asks for "the last-known-good time persisted at the last shutdown": the supervisor does not write the clock itself before it restarts the browser or the device, and the page's write at `pagehide` is a `PUT` the browser may cancel as the page goes; a frozen page killed by the watchdog and a power cut write nothing. After such a stop the floor is up to 15 minutes old, so a restart offline plays up to 15 minutes late on top of the downtime (a 09:00 to 17:00 playlist can run to about 17:15). A final write by the supervisor before its own restarts would close most of it; it is not built, and T4 or OFF-06 on the hardware shows how often it matters. A server whose time walks by under 30 s per heartbeat moves the clock and the stored floor without the two-answer hold; the server is the trust root, so that is accepted (the top of `clock.ts`). What the player does with the record, and the bounds on a server time, are at the top of `apps/player-web/src/core/clock.ts`.

The route takes a floor from 1 January 2026 to 1 January 2100 and an offset of at most that size in either direction, whole milliseconds; anything else is answered `400` and changes nothing. A record in the file that does not match (corrupt, or out of range) reads as none, is logged as `state_record_unreadable` with `record: clock`, and a copy of the file is kept aside, as for any other record; the player then starts its clock as at a first start. A state file written before step 16 has no `clock` record and loads as it did: nothing migrates. The clock belongs to the device, not to a registration: a new registration and a revocation keep it; a local reset removes it with every other record.

**What is not proved here.** The tests stop and kill the writer at every step; they cannot cut the power. Whether a synced write survives a power cut depends on the storage, and only the hardware test T4 of the plan shows it. T4 should also read the log for `state_previous_used`: a fallback hides a lost write from the screen, not from the log.

## The media files

The device's media (plan sections 2.3 and 2.4) are plain files in the `media/` directory of the data directory, behind the `AssetStore` interface of `@tinnox/player-state`. `src/file-asset-store.ts` holds the files; `src/asset-routes.ts` the routes.

**One store per registration.** A store is a directory named `<orgId>_<registrationId>` (`assetStoreName` of `@tinnox/player-state/asset-routes`, as the browser player names its media cache `mediaCacheName`). A hash is only ever looked up in the store the request names, so content never crosses an organisation or a registration. The supervisor deletes no store by itself: the player lists the stores and deletes every one but its own, at start and when it pairs, as the browser player does with its caches (step 9).

**One file per hash.** A stored file is named `<sha256>.<png|jpg|mp4>`: the hash in lower-case hex and the extension of its media type, so the bytes and their type arrive in one rename. Its mode is 0400; the directories are 0700. When the same bytes are stored again with another media type, the new name is renamed in before the old one is removed; a supervisor stopped between the two leaves both names, with the same checked bytes, and a read may then send the older media type.

**The write.** The bytes go to `.partial-<sha256>-<random>` in the store's directory while they are hashed and counted. Only when their count is the declared count and their SHA-256 is the one in the path is the file synced, renamed to its final name and the directory synced. A mismatch, a failed write or an upload that stops removes the temporary file at once; a start removes any that a stopped supervisor left (`media_partial_removed`, with the count). A final name therefore only ever holds whole, checked bytes. A delete is not synced: a power cut can bring back a deleted file, which is whole and which the player deletes again.

**Free space.** A write is refused (`quota_exceeded`) before it starts when it would leave less free space than the reserve, and when the file system fills while it runs. The estimate's `usage` is the bytes of every store; its `quota` is that plus the free space less the reserve, so `quota - usage` is what the player may still download, as with the browser's estimate. The free space is read once, before a write starts, so two writes at the same time can each pass and together use the reserve; the player downloads one file at a time, and a file system that fills is still answered `quota_exceeded`.

**The asset interface.** Under `/local/assets/`, from the table `ASSET_ROUTES` of `@tinnox/player-state/asset-routes`, which the device player's client reads too (step 9). Every route is behind the refusals above.

| Route | What |
|---|---|
| `GET /local/assets/stores` | The stores on the device: `{"stores":[...]}` |
| `DELETE /local/assets/stores/<store>` | Removes a store and everything in it |
| `GET /local/assets/stores/<store>` | The hashes in a store: `{"hashes":[...]}` |
| `GET /local/assets/stores/<store>/<sha256>/entry` | `{"entry":{"bytes":n,"mediaType":"..."}}`, or `{"entry":null}` |
| `PUT /local/assets/stores/<store>/<sha256>?bytes=<n>` | Stores the body. `Content-Type` is the media type (`image/jpeg`, `image/png` or `video/mp4`); `bytes` is the count the manifest declares, at most 2 GiB. A `Content-Length` other than `bytes` is refused before a byte is read; a larger body is refused with 413 by the size limit of the server |
| `GET /local/assets/stores/<store>/<sha256>` | The bytes, with their media type and `Accept-Ranges: bytes`. One `Range` is served with 206 (the unit `bytes` in any case); a range that starts past the end is answered 416 with `Content-Range: bytes */<size>`; several ranges, or one that cannot be read (a last byte before the first among them), get the whole file |
| `DELETE /local/assets/stores/<store>/<sha256>` | Removes one file |
| `GET /local/assets/estimate` | `{"estimate":{"usage":n,"quota":n}}`, or `{"estimate":null}` when the file system cannot say |

Every other answer is a JSON object `{"error":"<code>"}`: `invalid_request` (400: a store name, a hash, a count or a media type that is not well formed), `not_found` (404), `range_not_satisfiable` (416), `length_mismatch` and `hash_mismatch` (422: nothing was stored), `quota_exceeded` (507). A request may take up to half an hour, for the largest asset on a slow card.

**What is not proved here.** As for the state file, the tests stop writes and uploads at every point, and kill a supervisor in the middle of an upload, but cannot cut the power: T4 of the plan does. A file whose bytes the storage damaged after the rename is noticed by its size only, not its hash; the player checks every file of a publication before it activates it.

## The alive report

The device player sends `POST /local/alive` with `{"state":"<phase>"}` every 10 seconds (`ALIVE_INTERVAL_MS` of `@tinnox/player-state/alive-route`); the state is one of the player's phases (`ALIVE_STATES`). The route is behind every refusal above, the local header included. The supervisor keeps the last report in memory only (`src/alive.ts`), writes a `player_state` log line when the state changes, and shows the report in the health answer: `{"status":"ok","alive":{"state":"playing","at":"<time>","ageMs":<n>}}`, where `at` is its wall clock and `ageMs` is measured on its monotonic clock. The health answer is the one route reachable without the local header, so it shows this coarse state and time and nothing about the registration or the content. Each accepted report also reaches the watchdog (below); a refused one does not. Under the launcher a report also names the page's release, and one of another release is refused with 409 ("Updates", below).

## The watchdog

Step 12 of the plan, acceptance test OFF-08 (`src/watchdog.ts`). It acts on the page's alive reports and on nothing else the page sends: no route, header or body changes it, and the reports sit behind every refusal of `src/guard.ts`.

**The ladder.** Times are on the supervisor's monotonic clock, never the wall clock.

| When | What the watchdog does |
|---|---|
| The watchdog starts (after the state and media directories are open), or a restart it asked for has settled | Gives the browser 120 s (`START_GRACE_MS`) before a missing report counts. The first report of a run is never counted from the boot, the process start or a wall-clock time |
| No report for 60 s (`SILENCE_MS`), once the grace is over | Restarts the browser (`watchdog_silence`, then `watchdog_browser_restart`) |
| A silence after three browser restarts in ten minutes, while armed | Disarms, writes the disarm to the data partition and waits for it, writes the `watchdog_device_restart` line and waits for it (at most 5 s), then restarts the device |
| The same while not armed, or when the disarm cannot be written within 5 s | Restarts the browser instead, with `deviceRestartHeld: "not_armed"` or `"store_failed"` on the line |
| An hour of reports with no gap of 60 s, in one run of the supervisor (`REARM_MS`) | Arms again and writes it (`watchdog_rearmed`; `watchdog_rearm_failed` when the write fails, and it tries again after another hour) |

A frozen page's restart is asked 60 s after its last report (the tick adds up to 1 s), so 50 to 61 s after it froze, or at the end of the 120 s grace if it froze inside it; how long Chromium then takes to show the player again is measured on the device (the freeze test). The device run of that test (OFF-08) needs the ladder armed first: the player plays for an hour since its last boot, with no gap of 60 s in its reports, before the renderer is frozen; earlier, the watchdog only ever restarts the browser (`deviceRestartHeld: "not_armed"`).

**The bound.** The watchdog asks for at most one device restart per re-arm, and a re-arm needs an hour of alive reports with no silence, in one run of the supervisor. So between two device restarts it asks for, the player has reported for at least an hour, and a device that has never done so (a new one included) is never restarted by it: on a device that never reaches an hour of reports, the ladder only ever restarts the browser. `src/watchdog.test.ts` drives 24 random days of frozen, flaky, healthy and fatal pages, failing and half-failing writes of the flag, damaged and deleted flags, failing restart commands, and restarts of the supervisor and the device, and checks the bound at every device restart.

**The armed flag.** `watchdog/ladder.json` in the data directory, beside `state/`, written as the state file is (a temporary file, synced, renamed, the directory synced; mode 0600, directory 0700). Only the exact armed file reads as armed: a missing file, a file that does not parse, and any other content read as not armed, so a lost or damaged flag gives fewer device restarts, never more. It has no lock: like the state file, it needs one supervisor per data directory (R7-5), or two could each spend the same arming on a device restart. It holds no time. Writes are applied in the order asked, so a slow write of "armed" never lands after a later "disarmed". The limit: a storage that loses a synced write in a power cut could bring back an "armed" flag the ladder had just replaced; that is the storage question of T4, as for the state file.

**N2, a page on a fatal screen.** It sends one `booting` report and then nothing, by design (`PlayerPlatform.start`). The watchdog restarts its browser about every two minutes for as long as it lasts, and logs each restart; after the one device restart it may have spent, it holds every further one (`deviceRestartHeld: "not_armed"`), because such a page never reports for an hour. The browser restarts go on at the same pace: nothing backs them off.

**The actions.** Each is the configured argv run with `execFile`: no shell, an empty environment, the output buffered up to 64 KiB and never read (`src/restart-command.ts`, the one file of the supervisor that lint lets start a process, and only through `execFile`). Nothing the page sent is ever part of a command. The watchdog does not wait for a command; one still running after 30 s is killed, a second ask while one runs is refused as `busy`, and a command that fails writes `watchdog_action_failed` with `reason` (`exit`, `signal`, `timeout`, `output` for one killed for writing more than 64 KiB, `spawn`, `busy`) and the exit code, signal or system code. None of this stops the watchdog or the server. Unset, an action is off: the watchdog runs the same ladder, writes `"action":"off"` on each restart line and runs nothing. That is the default for a laptop, the tests and the end-to-end run in CI.

**The persistent log.** `watchdog.log` in the log directory: one JSON object per line with `time` (wall clock), `elapsedMs` (monotonic clock of this run: it starts again at each boot) and the event's fields, which are short codes and numbers; never a token, a registration, a path or content. Each line is synced. After the file is opened (it may be new) or rotated, the directory is synced once too, so the new file's name survives a power cut with its first line. Before a line would take the file past 256 KiB it is renamed to `watchdog.log.1` (replacing the one before), so the log never holds more than about 512 KiB. Every event also goes to the journal. A log that cannot be written stops nothing: the trouble is written once to the journal (`watchdog_log_failed` with the system's code, `watchdog_log_recovered` when a line succeeds again). Events: `watchdog_started` (with `armed` and why not), `watchdog_silence`, `watchdog_browser_restart`, `watchdog_device_restart`, `watchdog_rearmed`, `watchdog_rearm_failed`, `watchdog_action_failed`, `watchdog_stopped`.

**At a stop.** The watchdog stops first: its timer ends and it decides nothing more, so a page whose reports fail while the server closes is not restarted. A restart already decided but not yet asked (one waiting for the disarm or its line) is cancelled; a disarm already written stays, which only means fewer device restarts. That takes no time, so the port is released as soon as before (finding R7-5 is unchanged: a supervisor must still not start on the same data directory until the one before it has exited). The last lines are written after the state file is closed, before `stopped`; the wait for them is bounded at 5 s, and a log still stuck after that writes `watchdog_log_close_timed_out`, then `stopped`, and the process exits without it.

**What the image wires (step 11).** The device image (`infra/player-image/README.md`, section 17.4) sets the two commands to `["/usr/bin/touch","/run/tinnox-watchdog/restart-browser"]` and `["/usr/bin/touch","/run/tinnox-watchdog/restart-device"]`: files in the supervisor's own runtime directory, which two path units of root's turn into `systemctl restart tinnox-browser.service` and `systemctl --no-block reboot`. The supervisor's user gets no polkit rule, no sudo grant and no capability. A command therefore succeeds once the file exists; a restart that then fails shows in the journal (`tinnox-watchdog-browser.service`, `tinnox-watchdog-reboot.service`), not as `watchdog_action_failed`. The kiosk unit stops within 10 s. The log directory is `/data/log/supervisor`.

**Not built.** OFF-08 ends with "raises an alert": the server learns of a restart only through heartbeat version 2, which is deferred to phase 4 (plan section 2.5), so the watchdog raises none; a person reads the persistent log. The health answer does not show the ladder's state.

## Updates (step 15)

The supervisor and the device bundle update themselves without a visit: `docs/linux-player-update-design.md`, decided by Michael on 4 December 2026 (board card CMS-55), with what the build changed and left open in its sections 13.1 and 13.2. A **release** is one directory: `release.json` (a signed manifest of every file), `bundle/` and `supervisor/`. A small **launcher**, frozen into the device image, picks the release to run, checks it whole at every start, starts its supervisor as a child and takes back a release that fails its first run, its **trial**. The supervisor downloads the next release in the background, stages it beside the running one, and asks the launcher to try it inside the update window.

Started without the launcher (today's unit, `npm start`), the supervisor has no `TINNOX_UPDATE_*` setting: it writes `update_off` once and runs as before. Run from its source it has no `release-config.json` either; under a launcher it then downloads nothing, but its trial is still judged.

**The launcher** (`src/launcher/`). It imports only `node:` modules and the six frozen modules of `src/update/` (`release.ts`, `keyset.ts`, `tree-check.ts`, `selection.ts`, `selection-files.ts`, `notes.ts`), which lint holds (`FROZEN_UPDATE_MODULES` in `eslint.config.js`), and `src/launcher/frozen.test.ts` pins the SHA-256 of every one of those files and its own: a change fails until it records a decision on `LAUNCHER_PROTOCOL` and a new device image. It reads its configuration once, from the unit's environment (`src/launcher/config.ts`):

| Variable | Default | What |
|---|---|---|
| `TINNOX_LAUNCHER_DATA_ROOT` | required | The data partition, `/data` on a device. The launcher uses `releases/`, `update/` and `player/` below it, made with mode 0700 when missing |
| `TINNOX_LAUNCHER_TRUST_DIR` | required | The image's trust files: `roots.json` (the root public keys and how many must sign a key set) and the first `keyset.json` |
| `TINNOX_LAUNCHER_FACTORY_DIR` | required | The release the image was built with, unsigned, on the read-only root: the last fallback, checked for damage only |
| `TINNOX_LAUNCHER_PRODUCT` | required | The image's product (`player-device-linux`); a release for another is refused |
| `TINNOX_LAUNCHER_ENVIRONMENT` | required | The API origin the device talks to; a release for another is refused |
| `TINNOX_LAUNCHER_TEST_LIMITS` | unset | Shortened time limits for the tests, a JSON object of milliseconds, each no longer than the design's; never a count. Taken only when the image's `roots.json` holds a development root (`test_limits_in_force`), otherwise ignored (`test_limits_ignored`) |
| `TINNOX_SUPERVISOR_PORT` | `7421` | The child's port, which the launcher asks `GET /local/health` on every 10 s (60 s with no answer is a hang); also passed to the child |

A wrong value stops the launcher with `start_refused`, which names the variable and never its value, and so does any other `TINNOX_LAUNCHER_` name. The supervisor's own settings of the configuration table above, but its data and bundle directories, and `PATH`, are passed to the child as they are; any other `TINNOX_SUPERVISOR_` setting is logged as `setting_not_passed` and dropped. The child runs on the launcher's own Node, with `<data root>/player` as its working directory, and with nothing else of the launcher's environment but what it sets itself (`src/launcher/child.ts`):

| Variable | What |
|---|---|
| `TINNOX_SUPERVISOR_DATA_DIR` | `<data root>/player` |
| `TINNOX_SUPERVISOR_BUNDLE_DIR` | `<release>/bundle` |
| `TINNOX_RELEASE_ID` | The release's directory name, or `factory` |
| `TINNOX_RELEASE_SEQUENCE`, `TINNOX_RELEASE_MANIFEST_HASH` | From its checked manifest; unset when the factory manifest cannot be read |
| `TINNOX_UPDATE_DIR`, `TINNOX_UPDATE_RELEASES_DIR`, `TINNOX_UPDATE_TRUST_DIR` | `<data root>/update`, `<data root>/releases` and the trust directory |
| `TINNOX_UPDATE_PRODUCT`, `TINNOX_UPDATE_ENVIRONMENT` | The image's product and the device's API origin |
| `TINNOX_UPDATE_JUDGE` | `none`, `trial` (judge yourself and write a verdict) or `restored` (a failed trial waits on your own verdict) |
| `TINNOX_UPDATE_TRIAL_RULES` | `all` or `state_and_reports`, for a trial only |
| `TINNOX_UPDATE_REPAIR` | `1` in repair mode (no state store, a holding page), else `0` |
| `TINNOX_UPDATE_HEALTHY_WITHIN_MS` | The time a trial's rules must hold within: 100 s on a device, up to five times that when the key set raises it |
| `TINNOX_UPDATE_TEST_LIMITS` | `1` when the launcher runs under its test limits, so the supervisor may run its test schedule; `0` on every field device |

This environment is frozen with the launcher: a later release cannot get a new setting this way, so what a release needs beyond it is a file of its own (the file host's address, `supervisor/release-config.json`) or a file on `/data` (the window). `src/updater.test.ts` keeps a table of what the launcher of protocol 1 hands over for each kind of start, and reads each row with the supervisor's own reader: a later supervisor must still read what the launcher on the cards writes.

**The files on `/data`.** Every write is the state file's: a temporary file, synced, renamed, the directory synced.

| Path | What | Written by |
|---|---|---|
| `releases/<sequence>-<hash12>/` | One installed release: `release.json`, `bundle/`, `supervisor/`; files 0444. `hash12` is the start of the manifest's SHA-256 | The supervisor, once, by renaming a whole staged tree |
| `releases/.staging-*`, `releases/.trash-*` | A release being put together; one on its way out | The supervisor; the launcher removes both at start |
| `update/selection.json` | The current, previous and trial release, each release's counts, the last result, the stored-state level | The launcher only |
| `update/marks.json` | The confirmed releases, the bad ones, the floor and the highest level; values only grow | The launcher only |
| `update/request.json`, `update/verdict.json` | The two notes: a request to try a release (step S1) and the verdict on a trial | The supervisor; the launcher removes them before every start |
| `update/keyset.json` | The newest key set the supervisor took, signed by the roots | The supervisor |
| `update/download/<manifest hash>/` | One download: `<sha256>.part` with its synced length in `<sha256>.synced`, then `<sha256>` | The supervisor |
| `update/window.json` | The update window, `{"version":1,"start":"HH:MM","end":"HH:MM"}` in local time; none means 02:00 to 05:00 | Step 14's setup, from its key `TINNOX_UPDATE_WINDOW` (`infra/player-image/README.md` 19.5) |
| `update/attempt.json` | The API time of the last request for a trial, so the next waits 20 hours | The supervisor |
| `player/state/state.json.before-trial` | The state as it was before a trial, for the release restored after a failed one to put the registration back | The supervisor (step S1). Removed by a confirmed trial, by the release restored after a failed one once it has compared the registration, and by a new pairing or a local reset |
| `update.log`, `update-last.json` in the log directory | The update events (below), and the last launcher result already copied into them | The supervisor |

The levels and formats of everything a supervisor keeps, these files included, are pinned by `src/update/state-level.test.ts`, as text, one file for each format under `src/update/state-level-pins/<levels>/`: a change fails with a diff of what changed, until `STATE_WRITES` or `STATE_READS` in `src/update/state-level.ts` moves (design 7.3).

**The routes.**

- `GET /local/update/status`, read-only, behind every refusal above: whether the updater runs (`no_launcher`, `setting_refused`, `no_file_host`, `on`, `repair`), the running release's sequence and version, the launcher's last result, the download, the release that waits and the schedule's state. Codes and numbers only, never a path, a host or the token (`UpdateStatusResponseSchema` of `@tinnox/player-state/update-route`). It answers `503 {"error":"selection_unreadable"}` when the selection cannot be read, so the page keeps the version string it has.
- `POST /local/alive` takes two more optional fields: `sequence`, the release the page belongs to, which it reads from the `<meta name="tinnox-release">` element the release builder writes into `bundle/index.html`, and `reason: "nothing_due"` with `idle`. A supervisor that knows its own sequence answers a report with another one, or with none, `409 {"error":"other_release"}` (logged once as `alive_other_release`): it reaches neither the watchdog nor a trial, and the page stops reporting.
- A judged supervisor (a trial or a restored release) answers every `/local/` request but `GET /local/health` with `503 {"error":"starting"}` until the browser restart it orders has returned. On a device that command only touches a file, so this gate lasts milliseconds; the 409 is the guard.
- In repair mode (`src/update/repair.ts`) the supervisor serves only a holding page at `/` and `/index.html`, the health route and the status route. It fetches the repair target, then each confirmed release in turn, with no token; a release gives way to the next when it is refused or rejected, when the host answers anything but 200 for its `release.json`, or after three failures of any kind. A release rejected for its key gets one more try after the supervisor has asked the file host for the next key sets (`keyset-<held + 1>` and on, root-signed, so no token and no pointer are needed). Every hold is tried again 6 hours later; only a release with no file host is held for good.

**The log.** Update events go to the journal and to `update.log` beside `watchdog.log`, through the same `EventLog` with the same bound (256 KiB, then `update.log.1`) and the same rule: codes and numbers, never a token, a path or a host (`src/update/download.test.ts` checks the download's lines for them). The supervisor's events: `update_off`; the download's `update_target`, `update_keyset_installed`, `update_staged`, `update_refused`, `update_rejected`, `update_failed` (with `retryInMs`), `update_backoff`, `update_not_offered`, `update_token_refused`, `update_pointer_failed`, `update_job_failed` and `update_outcome_handler_failed`; the schedule's `update_switch_held` (with its `reason`), `update_check_failed`, `update_schedule_failed`, `update_requested`, `update_request_failed` and `update_schedule_test`; the judge's `update_judging`, `update_judge_answered`, `update_judge_file_host`, `update_judge_revoked`, `update_judge_no_baseline`, `update_judge_failed`, `update_verdict` and `update_verdict_write_failed`, `update_browser_restart`, `update_browser_restart_failed`, `update_registration_put_back`, `update_state_copy_removed` and `update_state_copy_failed`; repair mode's `update_repair_started`, `update_repair_requested`, `update_repair_next`, `update_repair_keyset_probe`, `update_repair_failed` and `update_repair_held` (with `retryInMs`: it reads the list and tries again 6 hours later); `update_start_failed`, when the updater could not be started and the supervisor runs on without it; and `update_last_result`, the launcher's last result, copied once per result at the start. A failed step carries its `step` and a `reason` from a closed list for that step (`AttemptFailure` in `src/update/download.ts`). A request that got no answer says `network` and, when Node's network stack gave one, its short code as `cause` (`ENOTFOUND` for a name that does not resolve, `ECONNREFUSED`, `CERT_HAS_EXPIRED` and the like), on `update_pointer_failed` and `update_failed`; an error no step expected carries its name as `error`. The launcher writes to the journal only: `launcher_started`, `child_started`, `child_exited`, `child_hung`, `trial_started`, `trial_confirmed`, `trial_failed`, `trial_inconclusive`, `trial_stopped`, `trial_cut_off`, `release_damaged`, `release_marked_bad`, `release_demoted`, `release_deferred`, `request_refused`, `repair_mode`, `data_mount_unsafe` and `launcher_failed` among them.

**The heartbeat's version.** The device page writes `player-device/<version> r<sequence>`, then, after a result, one letter and a sequence: `f` failed and rolled back, `i` cut off, stopped or inconclusive, `e` a fault of the device, `d` demoted, `x` rejected, as in `player-device/0.5.0 r12 f13` (`deviceVersion` in `apps/player-web/src/platform/device-platform.ts`, at most 40 characters). It reads the status every 60 s.

**The release tool** (`scripts/player-release/`), from the repository root: `npm run player-release -- <command>`. No private key is ever in git: `keygen` and every key read refuse a path inside the repository or any git working tree, and a key file that group or others can read.

| Command | What |
|---|---|
| `build --origin <API origin> --file-host <base> --sequence <n> --min-sequence <n> --version <v> --out <new dir>` | Runs `infra/player-image/build-device-app.sh`, then writes the release tree with an unsigned `release.json`, the meta element and `supervisor/release-config.json`; checks the limits (200 files, 64 MiB), the paths and the supervisor's imports (`node:` built-ins of Node 20.19 and its own files only); writes `<new dir>.BUILD-INFO` beside the tree. `--node` (default 20.19) and `--issued-at` are optional |
| `sign <tree> --roots <roots.json> --keyset <key set> --key-file <pem>...` | Signs the manifest; the release must verify under the key set devices will hold, and no key may be a root. `sign <tree> --unsigned` writes the factory form |
| `keyset --spec <spec.json> --roots <roots.json> --root-key-file <pem>... --out <file> [--held <key set>]` | Signs a key set; `--held`, the set devices hold now, is required above version 1, so no revocation is dropped and the floor is not lowered. The version must be the held one plus 1: devices ask the file host for every number on the way |
| `roots --root <base64>... [--development-root <base64>]... --threshold <n> --out <file>` | Writes `roots.json` from public keys |
| `keygen --out <new file>` | Makes an Ed25519 key pair, writes the private key with mode 0600 and prints the public key and its id |
| `publish --base <dir> [--tree <signed tree>]... [--keyset <key set>]...` | Copies signed releases and key sets into the file host's layout: `<product>/<sequence>/release.json`, `<product>/<sequence>/<sha256>`, `<product>/keyset-<version>` |

**Tests.** `npm test` runs them: the unit project, then the `process` project, which holds every `*.process.test.ts` and `*.kill.test.ts` and runs one file at a time after the unit project, so their timings do not depend on the load of the rest. `src/update/release.test.ts` (the format, keys and the whole-tree check), `selection.test.ts` and `selection.property.test.ts` (the launcher's decisions), `stage.test.ts` and `stage.crash.test.ts` (staging, and a cut at every recorded file operation, with unsynced renames kept or dropped), `download.test.ts` and `pointer.test.ts` against a fake API and file host (`src/update/fake-host.test-support.ts`), `schedule.test.ts`, `trial-request.test.ts` (step S1), `trial.test.ts`, `repair.test.ts`, `state-level.test.ts` and the frozen pin. Three suites start real processes: `src/launcher/launcher.process.test.ts` (the launcher with fake supervisors), `src/update/trial.process.test.ts` (the real launcher, the supervisor built by esbuild and a page that reports) and `src/update/device-update.process.test.ts`, the laptop acceptance test: the device bundle in headless Chromium (Playwright, installed once with `npx playwright install chromium`), real launcher and supervisors, a fake API and file host, through UPD-02 (a confirmed update), UPD-03 (a crash at start, restored and reported as `r12 f13`) and UPD-04 (a cut during a trial, reported as `r12 i13`). It uses the launcher's test limits; the launcher then sets `TINNOX_UPDATE_TEST_LIMITS=1` for its child, which turns on the schedule's test mode (`TEST_SCHEDULE` in `src/updater.ts`: the first check at 10 s, the checks inside the window every 5 s, the window read in `Australia/Brisbane`). The two process suites of `src/update/` share `process.test-support.ts` (the supervisor's build and the clean-up of supervisors a killed launcher leaves).

**What is not proved here.** Nothing ran on Linux, on a Raspberry Pi, on Node 20.19 or under systemd: the unit, its `KillMode`, the path unit that restarts the browser, the mount options of `/data` and ext4's handling of a synced rename are piece 12 and 13 of the design. The crash tests rebuild a disk from a record of the file operations; no power was cut. The black time of a switch (UPD-02 asks for under 30 s) and whether 100 s is enough for a healthy trial with Chromium on the Pi are measured on the device. No real file host or CDN, and no API route: `GET /player/update` is not built (U10), so a device in the field is offered nothing, and the tests use a fake API. The image holds the launcher, the trust files and the factory release since piece 12 (`infra/player-image/README.md` section 19), not yet run on a Pi.

## Run it against a built player bundle

From the repository root, with Node 22.18 or later:

```sh
npm run build -w @tinnox/player-web          # writes apps/player-web/dist
mkdir -p /tmp/supervisor-data
TINNOX_SUPERVISOR_BUNDLE_DIR="$PWD/apps/player-web/dist" \
TINNOX_SUPERVISOR_DATA_DIR=/tmp/supervisor-data \
npm start -w @tinnox/player-supervisor
```

For the device's own player, serve its build instead: `npm run build:device -w @tinnox/player-web` writes `apps/player-web/dist-device`, which keeps its state and media here and registers no service worker (`apps/player-web/README.md`, "The device build"). The API must accept the page's origin: `PLAYER_DEVICE_ORIGIN=http://127.0.0.1:7421` in its configuration.

Then open http://127.0.0.1:7421/. `curl http://127.0.0.1:7421/local/health` answers `{"status":"ok","alive":null}` until the page has reported; `curl -H 'Host: localhost:7421' http://127.0.0.1:7421/` is refused with 421.

The supervisor writes one JSON object per line to stdout (`src/log.ts`): the route's name, the status and a refusal's code, never a URL, a header value or a body. `SIGTERM` or `SIGINT` stops it after open requests finish (at most five seconds). With no restart command configured, the watchdog writes its events to `log/watchdog.log` in the data directory and restarts nothing.

## Tests

`npm test` runs `src/*.test.ts` in the unit project. `src/server.test.ts` starts a real server on a free port and sends each refused request byte for byte (`src/test-http.test-support.ts`); `src/main.test.ts` starts the process and stops it with `SIGTERM`; it also kills one with `SIGKILL` in the middle of a media upload, at several points, and checks that no final name holds part of a file and that the next start removes the temporary one.

The state file has four test files:

- `src/file-state-store.test.ts` runs the `StateStore` contract suite of `@tinnox/player-state/testing`, which `apps/player-web/src/platform/idb-store.contract.test.ts` runs against the browser's IndexedDB store, and then what only the file has: the modes, the one writer, the heartbeat ceiling, and each kind of unreadable file.
- `src/state-routes.test.ts` runs the same contract through real HTTP requests, and sends every refused request to every state route.
- `src/state-file.fault.test.ts` stops a write, and fails it, at every step of the protocol and checks that the next start reads the old state or the new one.
- `src/state-file.kill.test.ts` kills a writing child process (`src/state-kill.test-support.ts`) with `SIGKILL` at random moments and checks after each kill that the state file parses and holds the last change the child was told was stored or the one after it. `npm test` kills 200 times (in the `process` project), which keeps the unit run short. The plan's full count (step 7: 1,000 killed writes) is `npm run test:state-kills` from the repository root, which is `TINNOX_STATE_KILLS=1000 npx vitest run --project process apps/player-supervisor/src/state-file.kill.test.ts` (about half a minute on a laptop). No CI job runs the full count: run it by hand after a change to `src/state-file.ts` or `src/file-state-store.ts`, and write the run down here. Last run: 1 December 2026, on a macOS laptop (APFS), after the review fixes to both files: 1,000 kills, passed in 24 seconds.

The watchdog has four: `src/watchdog.test.ts` (the ladder on a fake clock, the watchdog with its store, actions and log held in memory, and the random runs of the bound), `src/watchdog-store.test.ts` (the flag on disk), `src/event-log.test.ts` (the persistent log, its bound and its failures) and `src/restart-command.test.ts` (the commands, run as Node with a short script: no test restarts anything).

The media files have three:

- `src/file-asset-store.test.ts` runs the `AssetStore` contract suite of `@tinnox/player-state/testing`, which `apps/player-web/src/platform/cache-assets.contract.browser.test.ts` runs against the browser's Cache Storage in headless Chromium (`npm run test:component`), and then what only the files have: a wrong hash, a wrong length, a transfer that stops, the temporary name, the reserve, the stores and the modes.
- `src/asset-routes.test.ts` runs the same contract through real requests, then the ranges of a read, every refused upload, an upload whose connection drops, a hash that is not well formed on every route, and every refused request on every asset route.
- `src/range.test.ts` holds the `Range` header to one range.

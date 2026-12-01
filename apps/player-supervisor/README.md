# Player supervisor

The service that runs on a Linux player device beside the kiosk browser (`docs/linux-player-build-plan.md`, sections 2.2 and 2.3). It listens on `127.0.0.1` only and serves, on one origin (`http://127.0.0.1:7421` by default, `DEVICE_LOOPBACK_ORIGIN` of `@tinnox/player-state`):

- the files of a built player bundle, with the player's security headers (`PLAYER_SECURITY_HEADERS`, held equal to the Vite server's by `apps/player-web/src/security-headers.test.ts`);
- its own interface under `/local/`: `GET /local/health`, and the state interface under `/local/state/` (below). The media files (step 8) add their routes here.

It refuses:

- any request whose `Host` is not exactly `127.0.0.1:<port>` (DNS rebinding);
- a `/local/` request with an `Origin` other than its own or a `Sec-Fetch-Site` other than `same-origin`, and every `/local/` request but `GET /local/health` without the header `X-Tinnox-Local: 1` (`LOCAL_REQUEST_HEADER`);
- every `OPTIONS` request, every method but `GET`, `HEAD`, `PUT`, `POST` and `DELETE`, a body larger than its route allows, and any path outside the bundle directory or under `/local/` in it.

It never sends an `Access-Control-*` header. The refusals are in `src/guard.ts`; a route is added to the list given to `startSupervisorServer` (`src/server.ts`) and cannot skip them.

## Configuration

Read once from the environment at start (`src/config.ts`). A wrong value stops the supervisor with a `start_refused` log line that names the variable.

| Variable | Default | What |
|---|---|---|
| `TINNOX_SUPERVISOR_DATA_DIR` | required | Absolute path of an existing directory. The state file lives in its `state/` directory, which the supervisor makes; the media files follow in step 8. It must be on a file system with hard links and an atomic rename (ext4 on the device) |
| `TINNOX_SUPERVISOR_BUNDLE_DIR` | required | Absolute path of the built player bundle. It may be a link; it is resolved on each request |
| `TINNOX_SUPERVISOR_PORT` | `7421` | The port on `127.0.0.1` |
| `TINNOX_SUPERVISOR_HOST` | `127.0.0.1` | Only `127.0.0.1` is accepted; any other value stops the supervisor |

## The player state

The device's durable player state (plan section 2.4) is one file, `state/state.json` in the data directory, behind the `StateStore` interface of `@tinnox/player-state`: the registration with the device token, the active and staging versions, the pairing session, the stored errors and the ceiling of the heartbeat sequence. `src/file-state-store.ts` holds what the records mean; `src/state-file.ts` holds the format and the write.

**The state interface.** One route per `StateStore` method, under `/local/state/`. The paths, the methods and the JSON bodies are the table `STATE_ROUTES` of `@tinnox/player-state/state-routes` (`packages/player-state/src/state-routes.ts`), which the device player's client reads too (step 9). A body that is not JSON or does not match its schema is answered `400 {"error":"invalid_request"}` and changes nothing; a failed write is answered `500`, after which the change may or may not have been applied and the next read says which. Every route is behind the refusals above.

**One writer.** Every call, a read too, goes through one queue in the supervisor and runs alone. The supervisor listens before it opens the state directory, so a second supervisor started by mistake on the same port stops before it touches the directory. Two supervisors on different ports must never share a data directory.

**The write.** Each change writes the whole state to `state.json.tmp`, syncs it, keeps the current file as `state.json.previous` (a hard link), renames the new file over `state.json` and syncs the directory. A process that stops at any point leaves the old state or the new one. The file has mode 0600 and its directory 0700; both are put right at start. The token and the records are not encrypted (plan section 2.4).

**The format.** Two lines: a JSON header with the length and the SHA-256 of the second line, and the records as one JSON object. A file that is cut short, has a changed byte or has another format version is noticed instead of being read as a state. The file is not meant to be edited by hand: an edit breaks the checksum.

**A state file that cannot be read.** At start, each of these writes a log line and none is silent:

| Log event | What happened | What the supervisor does |
|---|---|---|
| `state_file_absent` | No state file and no previous generation: a first start | Starts with no registration |
| `state_file_unreadable` (with `reason`) then `state_previous_used` | The state file failed its checks | Renames it to `state.json.unreadable-<time>-file`, and continues from `state.json.previous`: still paired, with the state before the last change |
| `state_previous_used` with `reason: missing` | The state file is gone and the previous generation is there | Continues from the previous generation |
| `state_previous_unreadable`, `state_started_empty` | Neither file can be read | Keeps both aside and starts with no registration: the device must be paired again |
| `state_record_unreadable` (with `record`) | The file is whole, but one record does not match this build's schema (a file from a newer build) | Reads that record as absent, as the browser player does, leaves it in the file until a change replaces it, and keeps a copy of the file as `state.json.unreadable-<time>-copy` |
| `state_temp_removed`, `state_mode_corrected` | A leftover of a write that did not finish; a mode that was loosened | Removes it; sets the mode |

At most four `state.json.unreadable-*` files are kept, the newest. They are never read again; they are there for a person, and they may hold a device token. A change that replaces or revokes the registration removes `state.json.previous` before it is written, so a fallback never brings back a registration or a credential that was dropped. A fallback can bring back the publication that was active before the last activation; the player then syncs as after any restart.

**The heartbeat sequence.** The player asks for a number about every 15 seconds. The file holds a ceiling, not the last number: numbers under the ceiling are handed out from memory, and a number past it writes a new ceiling one hour of clock time further on (twice in a row, so the previous generation holds it too). After a restart the sequence continues above the ceiling. So the storage sees two small writes an hour instead of one every heartbeat, and the price is a jump: after a restart the numbers run up to an hour ahead of the clock, then count by one until the clock passes them. The server only compares them.

**What is not proved here.** The tests stop and kill the writer at every step; they cannot cut the power. Whether a synced write survives a power cut depends on the storage, and only the hardware test T4 of the plan shows it. T4 should also read the log for `state_previous_used`: a fallback hides a lost write from the screen, not from the log.

## Run it against a built player bundle

From the repository root, with Node 22.18 or later:

```sh
npm run build -w @tinnox/player-web          # writes apps/player-web/dist
mkdir -p /tmp/supervisor-data
TINNOX_SUPERVISOR_BUNDLE_DIR="$PWD/apps/player-web/dist" \
TINNOX_SUPERVISOR_DATA_DIR=/tmp/supervisor-data \
npm start -w @tinnox/player-supervisor
```

Then open http://127.0.0.1:7421/. Until step 9 builds the device version of the player, the bundle is the browser player: it still keeps its state in the browser and registers its service worker, and nothing calls the state interface yet. `curl http://127.0.0.1:7421/local/health` answers `{"status":"ok"}`; `curl -H 'Host: localhost:7421' http://127.0.0.1:7421/` is refused with 421.

The supervisor writes one JSON object per line to stdout (`src/log.ts`): the route's name, the status and a refusal's code, never a URL, a header value or a body. `SIGTERM` or `SIGINT` stops it after open requests finish (at most five seconds).

## Tests

`npm test` runs `src/*.test.ts` in the unit project. `src/server.test.ts` starts a real server on a free port and sends each refused request byte for byte (`src/test-http.test-support.ts`); `src/main.test.ts` starts the process and stops it with `SIGTERM`.

The state file has three test files:

- `src/file-state-store.test.ts` runs the `StateStore` contract suite of `@tinnox/player-state/testing`, which `apps/player-web/src/platform/idb-store.contract.test.ts` runs against the browser's IndexedDB store, and then what only the file has: the modes, the one writer, the heartbeat ceiling, and each kind of unreadable file.
- `src/state-routes.test.ts` runs the same contract through real HTTP requests, and sends every refused request to every state route.
- `src/state-file.fault.test.ts` stops a write, and fails it, at every step of the protocol and checks that the next start reads the old state or the new one; then it kills a writing child process with `SIGKILL`, 200 times by default. `TINNOX_STATE_KILLS=1000 npx vitest run --project unit apps/player-supervisor/src/state-file.fault.test.ts` runs the full count of the plan (about half a minute on a laptop).

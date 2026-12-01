# Player supervisor

The service that runs on a Linux player device beside the kiosk browser (`docs/linux-player-build-plan.md`, sections 2.2 and 2.3). It listens on `127.0.0.1` only and serves, on one origin (`http://127.0.0.1:7421` by default, `DEVICE_LOOPBACK_ORIGIN` of `@tinnox/player-state`):

- the files of a built player bundle, with the player's security headers (`PLAYER_SECURITY_HEADERS`, held equal to the Vite server's by `apps/player-web/src/security-headers.test.ts`);
- its own interface under `/local/`. Today that is `GET /local/health` only. The state file (step 7) and the media files (step 8) add their routes here.

It refuses:

- any request whose `Host` is not exactly `127.0.0.1:<port>` (DNS rebinding);
- a `/local/` request with an `Origin` other than its own or a `Sec-Fetch-Site` other than `same-origin`, and every `/local/` request but `GET /local/health` without the header `X-Tinnox-Local: 1` (`LOCAL_REQUEST_HEADER`);
- every `OPTIONS` request, every method but `GET`, `HEAD`, `PUT`, `POST` and `DELETE`, a body larger than its route allows, and any path outside the bundle directory or under `/local/` in it.

It never sends an `Access-Control-*` header. The refusals are in `src/guard.ts`; a route is added to the list given to `startSupervisorServer` (`src/server.ts`) and cannot skip them.

## Configuration

Read once from the environment at start (`src/config.ts`). A wrong value stops the supervisor with a `start_refused` log line that names the variable.

| Variable | Default | What |
|---|---|---|
| `TINNOX_SUPERVISOR_DATA_DIR` | required | Absolute path of an existing directory for the state and media files (used from step 7) |
| `TINNOX_SUPERVISOR_BUNDLE_DIR` | required | Absolute path of the built player bundle. It may be a link; it is resolved on each request |
| `TINNOX_SUPERVISOR_PORT` | `7421` | The port on `127.0.0.1` |
| `TINNOX_SUPERVISOR_HOST` | `127.0.0.1` | Only `127.0.0.1` is accepted; any other value stops the supervisor |

## Run it against a built player bundle

From the repository root, with Node 22.18 or later:

```sh
npm run build -w @tinnox/player-web          # writes apps/player-web/dist
mkdir -p /tmp/supervisor-data
TINNOX_SUPERVISOR_BUNDLE_DIR="$PWD/apps/player-web/dist" \
TINNOX_SUPERVISOR_DATA_DIR=/tmp/supervisor-data \
npm start -w @tinnox/player-supervisor
```

Then open http://127.0.0.1:7421/. Until step 9 builds the device version of the player, the bundle is the browser player: it still keeps its state in the browser and registers its service worker. `curl http://127.0.0.1:7421/local/health` answers `{"status":"ok"}`; `curl -H 'Host: localhost:7421' http://127.0.0.1:7421/` is refused with 421.

The supervisor writes one JSON object per line to stdout (`src/log.ts`): the route's name, the status and a refusal's code, never a URL, a header value or a body. `SIGTERM` or `SIGINT` stops it after open requests finish (at most five seconds).

## Tests

`npm test` runs `src/*.test.ts` in the unit project. `src/server.test.ts` starts a real server on a free port and sends each refused request byte for byte (`src/test-http.test-support.ts`); `src/main.test.ts` starts the process and stops it with `SIGTERM`.

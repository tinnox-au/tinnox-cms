# Review: CMS-63 fetcher and the staged-switch fix (`c20552e..a687e39`)

Reviewer: independent, read-only. I read the diff, the residuals in `docs/security/controls.json` (RES-113, RES-120), `docs/reviews/2026-12-05-step15/` (README, review-12 M1) and design section 15. I checked Node's behaviour (v23.10 here, not the device's 20.19) with throwaway scripts in the scratchpad only.

AGENTS.md sections 1 to 4 (database roles, tenant isolation, audit, migrations) and 5 (frontend): the change touches no migration, no `packages/db`, no API route, no audit write and no portal code, so none of them applies.

Known residuals, not reported again as findings: RES-113 (pilot images without a fetcher), RES-120 (fetcher_out lets uid 943 reach any host on 53/443/API port and fails open; a taken-over supervisor can use the API as the device, fetch any file-host file, and hold the fetcher's 8 slots; nothing has run on a Pi), RES-104 (token held by the supervisor), and the design 15.3 cost that a release built for another file host fails its trial.

## Findings

### 1. Medium: the build guard does not hold the fetcher's unit to an allow-list, so an edit that swaps the fetcher's code, or opens its socket by number, passes
`infra/player-image/recipe/layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor:358-377`, and `infra/player-image/ci.sh` (fetcher block).

The guard needs the 21 reviewed lines and refuses a fixed list of other keys (`writes=` at :370, `filters=` at :368). Every other key is allowed. The smoke run starts the fetcher with `setpriv` and not through its unit (:178), so it never sees what the unit adds. Two edits pass the guard, ci.sh and every planted fault in `test-guards.sh`:
- **The code is swapped.** `BindReadOnlyPaths=/data/update/f.mjs:/opt/tinnox/fetcher/fetcher.mjs` puts a file the supervisor can write (and `chmod 0644`) where the fetcher's code should be. The same works with `RootDirectory=`/`RootImage=`/`ExtensionDirectories=`/`TemporaryFileSystem=/opt` and a bind. `ExecCondition=+…` runs anything as root first. Any of these defeats B19.9 outright: a program the supervisor controls then has the fetcher's network access. `BindReadOnlyPaths` is not in the `writes` list. The supervisor's `mounts=` check at :365 only looks at the supervisor's unit, and only at `/data`.
- **The socket is opened by number.** The `joined` check at :375 greps for the name `tinnox-fetcher` only. A drop-in such as `tinnox-browser.service.d/60-x.conf` with `SupplementaryGroups=943` (or `User=943` / `Group=943` on any unit) gives the kiosk, or anything else, the socket, and systemd takes numeric IDs. The smoke "shut" check (:191) uses `--init-groups`, which reads `/etc/group`, so it does not see a unit's groups either. The planted fault "the browser's unit in its group" uses the name only.

Smallest fix:
- Replace the deny lists for `tinnox-fetcher.service` with an allow-list. The set of keys in the unit must equal exactly the keys present today; the unit is small and frozen, so any new key becomes a reviewed change.
- In `joined`, match `tinnox-fetcher|943` as a whole word.
- Add planted faults for `BindReadOnlyPaths=` onto `fetcher.mjs` and for `SupplementaryGroups=943` in the browser's drop-in.

### 2. Low: a host that answers `101` leaves the relay's request open past its own outer bounds
`apps/player-supervisor/src/fetcher/relay.ts:264-306`.

I checked this on Node 23. If a `101 Switching Protocols` answers a request that asked for no upgrade, `ClientRequest` emits only `close`: no `response` and no `error`. The relay listens for neither `close` nor `upgrade`. When `headersMs` (120 s) runs out, `stall()` calls `upstream.destroy(new Error('stall'))` on a request that is already destroyed. That call does nothing and emits no error (also checked). So `res` is never answered and `active` is not given back until the supervisor gives up (its 60 s stall or its deadline closes the socket, and `res` `close` then calls `done()`). The comment at :72-76 says the relay's own limits catch "a supervisor that never does"; they do not catch this case.

Scenario: a file host or CDN that is compromised or misconfigured answers 101. A supervisor that does give up still releases the slot, so this is bounded today. A supervisor that never gives up holds the slot indefinitely, not for 120 s.

Fix: add `upstream.on('close', () => { if (!res.headersSent && !res.destroyed) refuse(res, 502, stalled ? 'stall' : 'network'); done(); })`. Alternatively, have `stall()` destroy `res` itself when no response has arrived.

### 3. Low: a release staged in the gap after a decision ends still waits for the next check in the window
`apps/player-supervisor/src/update/schedule.ts:652-663` (`#decide`), `:620-635` (`#wake`), `:548-565` (`replan`).

`#decide` re-checks `#staged` only synchronously, right after `#trySwitch` resolves. Between that test and the caller's `finally { this.#running = false }`, the `await this.#decide()` resumption takes microtask hops. A `replan()` that runs in those hops sees `#running === true`, sets `#staged = true` and returns. Nothing reads the flag again: `#place()` then arms the 15-minute window check, which is the behaviour from before the fix.

Whether a downloader continuation can actually land in that gap depends on how the two promise chains interleave: unverified pending runtime. It is narrow, and the cost is the old delay, not a missed switch.

Fix: after `#running = false`, in both `#wake` and `replan`, add `if (this.#staged && !this.#stopped) { void this.replan(); return; }`. This is safe because `replan` itself places the wake.

### 4. Low: the test that claims a vanished supervisor's slot is given back does not exercise the counter
`apps/player-supervisor/src/fetcher/relay.test.ts:412-414`.

After the client goes away, the test asks `ABOUT_PATH` to show "nothing was left counted as under way". `/v1/about` is answered before the `maxActive` check (`relay.ts:241-249` against `:257`), so it succeeds even when `active` leaks. No mutation in `docs/security/mutations.json` covers `done()` on `res` `close`.

Fix: run that test with `{ maxActive: 1 }` and make the follow-up request a `/v1/get` to the API host.

### 5. Low: the documents say the fetcher sends nothing on loopback; the firewall lets it send to ports 53, 443 and the API port there
`infra/player-image/recipe/layer/tinnox-hardening.d/.../usr/share/tinnox/nftables.conf:62-73`, `tinnox-fetcher.service:64-66`, design 15.5 table ("loopback included"), and `inspect-image.sh`'s line "the rest dropped and counted, loopback too".

`fetcher_out` accepts `udp/tcp dport 53`, `tcp dport 443` and `$tinnox_api_port` on every interface, including `lo`. Today this is harmless: postbuild10 refuses systemd-resolved, dnsmasq and web servers on the field build, so nothing listens on `lo:53/443`. The text is still wrong. The planted fault "the fetcher may send on loopback" only proves that an explicit `oif lo accept` is caught.

Fix: put `oif lo counter drop` first in `fetcher_out` (and in postbuild10's expected rules and the inspection), or correct the four texts.

### 6. Observation: the claim "no request can leave any other way" is held by the unit, not by the module or by lint
`apps/player-supervisor/src/update/http.ts:21-23, 237-248`; `eslint.config.js` (SUPERVISOR_HTTP_FILE facet).

`routeThroughFetcher(null)` is exported and any supervisor file may import and call it. `http.ts` may also take `request` from `node:http` with any host; the lint comment admits it does not see that. On an image with the fetcher, the packet filter (finding 1 aside) is what makes the claim true. On a pilot image (RES-113) nothing changes.

Fix: restrict the import of `routeThroughFetcher` to `src/main.ts` and tests (`no-restricted-imports` `importNames`), and reword the comment to name the unit as the guarantee.

### 7. Observation: RES-120 records an acceptance date with no acceptance
`docs/security/controls.json:2645-2646`.

`acceptedBy` says "nobody has accepted it" while `acceptedOn` is `2026-12-08`. Anyone reading only the dates would take it as accepted. If the schema forces the field, say so in the reason. Either way it stays an open item for Michael (owner, review by 2027-03-08).

### 8. Observation: `active` is counted before `send()` can throw
`apps/player-supervisor/src/fetcher/relay.ts:259-264`.

If `httpsRequest` threw synchronously, the counter would leak and the exception would leave the request listener. That would crash the process, which `Restart=always` brings back. I found no input that reaches it, because the headers are validated first. Fix: increment after `send()` returns.

### 9. Observation: the tightened acceptance bound may flake on a slow runner
`apps/player-supervisor/src/update/device-update.process.test.ts:820`.

`stagedToRequestMs < 2_500` is a wall-clock bound on a multi-process laptop test; before the fix it was 15 s. It does prove the fix (it fails at 5 s). If CI flakes, prefer the event order that `updater.staged.test.ts` already proves on a virtual clock.

## What holds (checked, no finding)
- **`targetOf`.** Because `href === value` and the check is a prefix of `base + '/'`, a user, another port, IPv6, `@`-tricks, `..`, backslash, tab and capitals are all refused. A duplicate `tinnox-fetch-url` is joined with ", " by Node, so the ASCII rule refuses it.
- **Headers.** A duplicate `authorization` is cut to the first by Node, and a duplicate `range`/`accept` is joined and then refused. A token goes only to `url.origin === apiOrigin`, and nothing else of the request is passed on.
- **Truncated bodies.** With the host's `Content-Length` passed on, or chunked, the relay's `res.destroy()` makes the supervisor's async iterator throw (`ECONNRESET`, checked for both forms). An abort after the response also throws, and `failure()` maps it to `stall`, `deadline` or `aborted`.
- **The direct path.** The refactor of `openDirect` behaves as before for redirect, encoding, stall, deadline, abort and body errors. Through the fetcher, the catch at `http.ts:322-327` keeps the fetcher's own word (`network`+cause, `stall`, `fetcher`+`FETCHER_*`) unless this side ended the request first.
- **`not_the_images`.** It fails a trial only on `FETCHER_DESTINATION`, which the relay gives only when the address is under neither base; `busy` and `request` stay `unreachable`, which is inconclusive.
- **The schedule.** `replan` and `#wake` exclude each other through `#running`. A switch requested twice is held by the last attempt written before `requestTrial`. A timer that fires during a `replan` is re-armed by `#place` with `nextCheck` already past, so there is no dead end. A switch without a fresh pointer is the same rule the wake already applied (pointer at most 15 minutes old). `Downloader.offer` clears `waiting` and aborts the old job, so `waiting` always matches the latest pointer. The three schedule tests and `updater.staged.test.ts` fail on the old `replan`, which never decided.
- **The units.** The fetcher's unit uses the sandbox the step-15 supervisor fetched under on a Pi (same `RestrictAddressFamilies`, `SocketBindDeny=any`), so names and TLS should work. `AI_ADDRCONFIG` without `AF_NETLINK` falls back in glibc. The supervisor reaching a socket under `ProtectSystem=strict` is the usual case (D-Bus works the same way).

## Could not verify
- Everything under systemd and on the Pi: the fetcher unit's sandbox, `RuntimeDirectory` with `SupplementaryGroups` under `ProtectSystem=strict`, `IPAddressDeny` in force, the two nft chains, a real DNS lookup and TLS handshake from uid 943, and an update fetched end to end. All unverified pending runtime; pi-checks.sh check 7 is not run.
- pi-checks.sh check 7 on Debian 13 / systemd 257. The commands look right: `systemctl show -p IPAddressDeny --value` should print `0.0.0.0/0 ::/0`, a root shell can join the unit's leaf cgroup through `cgroup.procs`, and `wget`, `setpriv --groups` and `ps -o uid=,args=` are all present. The exact `systemctl show` formatting is unverified pending runtime.
- Node 20.19's behaviour for the cases I checked on Node 23.10: a premature close making the `IncomingMessage` iterator throw, a `101` emitting only `close`, and a second `destroy()` being silent. I expect the same; unverified pending runtime.
- Whether a downloader continuation can actually interleave in finding 3's microtask gap. Unverified pending runtime.
- The claims in README 19.11 and build-plan 15 that both images were built, `ci.sh check` passed and `test-guards.sh` planted 146 faults. I was not allowed to run them (an image build was in progress).

## Verdict
The relay is small, strict and right on every point that decides where a request can go: the address rule, the token rule, duplicate headers, redirects and truncated bodies all hold, and the supervisor's side keeps the direct path's rules. The schedule fix is correct, and its tests would fail on the old code. The weakest part is the image guard, which is the only thing standing between the source and a device. It judges the fetcher's unit with a list of forbidden keys, so a `BindReadOnlyPaths=` onto `fetcher.mjs`, or a numeric `SupplementaryGroups=943` on another unit, defeats B19.9 and passes every check and planted fault (Medium, finding 1). Fix that with an allow-list of keys and a numeric match before the first field image. The rest is Low: the relay leaves a `101` answer open past its own limits, a narrow staged-flag gap, a test that does not exercise the counter, and loopback wording. Nothing here changes RES-113/RES-120 as documented, and nothing has run on a Pi, as the documents say.

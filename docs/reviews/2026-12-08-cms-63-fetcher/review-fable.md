# Review of the fetcher (CMS-63): what is frozen, and is it right

Reviewed: `git diff c20552e..a687e39`, read-only. All `path:line` references are to the files **as committed at a687e39** (`git show a687e39:<path>`).

Two things to know before reading:

- **The working tree changed under me.** While I worked, someone edited uncommitted files (`relay.ts`, `relay.test.ts`, `http.ts`, `eslint.config.js`, the fetcher unit, `nftables.conf`, the build guard and others). I reviewed the commit, not those edits. Where an edit already answers a finding I say so. Finding 1 and finding 2 are **not** answered by the working tree as it stood when I finished (checked by running finding 1's script against it, and by `grep -n "maxRequestsPerSocket\|autoSelectFamily\|req.socket" apps/player-supervisor/src/fetcher/*.ts`, which printed nothing).
- **Every experiment ran on Node v23.10.0 on macOS**, the only Node on this machine. The image runs Debian's Node 20.19.2 on arm64. Nothing below was run on that Node, under systemd, or on a Pi. The scripts are in `/private/tmp/claude-501/s/016777304793/scratchpad/fable-scratch/`; `commit/` there holds the four fetcher files extracted from a687e39, which the scripts import.

## Summary

| # | Severity | Group | What |
|---|---|---|---|
| 1 | High | (i) must fix | One write to the socket takes all eight places for good: every later request is `busy` until the fetcher's process restarts, which only a reboot does |
| 2 | High | (i) must fix | On a site without IPv6, to a host that publishes both address families, each IPv4 connection attempt is given 250 ms. A slow or lossy link then never connects |
| 3 | Medium | (ii) should fix | A host that answers `101` gets no answer handed back and neither 120 s limit ends it (an uncommitted edit in the working tree fixes this) |
| 4 | Medium | (ii) should fix | RES-120 and design 15.6 leave out two things a taken-over supervisor can do, and one sentence of 15.6 is not true as written |
| 5 | Medium | (ii) should fix | Room in protocol 1 that costs nothing now and a new image later: query length, conditional request headers |
| 6 | Medium | (ii) should fix | The most valuable missing check: the built fetcher has never relayed one request on the image's Node, and no test anywhere uses TLS |
| 7 | Low | (ii) should fix | The supervisor cannot tell "no fetcher" from "the host refused the connection" (release code, so fixable later) |
| 8 | Low | (ii) should fix | Two comments say the fetcher's user is dropped on loopback; the rules let ports 53 and 443 out there (the working tree corrects the comments) |
| 9 | Low | (ii) should fix | No test for pipelined requests, a client that stops reading, or a client that half-closes |
| 10 to 17 | Observation | (iii) | The decision of 15.3, the frozen trust store, and the limits a later release must live with |

---

## (i) Must fix before this is frozen into any image

### 1. High. One connection with several requests takes every place for good

`apps/player-supervisor/src/fetcher/relay.ts:259-281` and `:301-304`; `apps/player-supervisor/src/fetcher/main.ts:69-70`.

**What is wrong.** A place (`active`) is given back by `done()`, which is reached from `res` closing, from an upstream error, or from the pipeline's callback. Node's HTTP server accepts several requests sent on one connection before the first is answered (pipelining) and calls the listener for each at once. Only the first answer gets the connection; the others wait in a queue. Every answer here says `connection: close`, so when the first answer ends Node closes the connection and the queued answers never get one. For those, `res` never emits `close` or `finish`, so:

- the upstream request runs to its end (the host is asked, the body is read into a buffer);
- `pipeline(answer, res)` calls `res.end()`, but its callback never comes, because `res` never finishes;
- the headers timer was cleared at `response` (`relay.ts:289`) and the upstream socket is closed, so neither 120 s limit is left to fire.

`done()` is never called. The place is gone until the process ends.

**Shown.** `fable-scratch/wedge2-commit.mjs` writes this once to the socket, with limits of 1 s, then waits 5 s:

```
sock.write('GET /v1/about HTTP/1.1\r\nhost: x\r\n\r\n' + 'GET /v1/get HTTP/1.1\r\nhost: x\r\ntinnox-fetch-url: <origin>/a\r\n\r\n'.repeat(8));
```

Output of `node wedge2-commit.mjs` (files of a687e39):

```
one connection (GET /v1/about, then 8 x GET /v1/get, in one write) was made and is closed; upstream saw 1
5 s later (limits 1 s), one ordinary request -> 503 busy
5 s later (limits 1 s), one ordinary request -> 503 busy
5 s later (limits 1 s), one ordinary request -> 503 busy
about -> 200 {"format":"tinnox-fetcher","version":1,...}
```

A trace of the same run (a copy of `relay.ts` with log lines) shows each of the eight with `res.socket=null`, `upstream response`, `upstream close`, and never `res close` or the pipeline's callback. A random abuse run (`fuzz2.mjs`, 132 connections) reached the same state by itself and ended with seven of eight ordinary requests `busy`.

**When it bites.** A supervisor never sends two requests on one connection, so this needs hostile code in the supervisor (uid 942, group 943). But it is exactly the case the design says is bounded. Design 15.6 (`docs/linux-player-update-design.md:634`) and RES-120 say a taken-over supervisor can keep the eight places busy "until the launcher takes the release back or it is restarted". That is not true at a687e39: the places stay taken after the supervisor is restarted, rolled back, or its attacker is gone. Nothing restarts the fetcher (it has not crashed, so `Restart=always` does not act); the nightly restart is the browser's only. So code that ran once in a supervisor can stop the device from ever fetching the release that fixes the hole it came through, with one write and nothing left on the disk. The cure is a reboot, which on an unattended screen means a phone call or a visit. A later release cannot cure it either, because it cannot arrive.

**Smallest fix.** Two lines, either of which closed it in my copies; I would take both, since one is in each frozen file:

- `main.ts`, after line 70: `server.maxRequestsPerSocket = 1;`. Node then answers a second request on a connection with 503 itself and never calls the listener (`fable-scratch/fixa/`).
- `relay.ts`, beside the `res.on('close')` at line 278: give the place back when the connection closes, whatever became of `res`: `req.socket.once('close', () => { upstream.destroy(); done(); });` (`fable-scratch/fixb/`). This also covers any other way a response could fail to emit `close` that I did not find.

Output of the same script against each fix:

```
== fixa
5 s later (limits 1 s), one ordinary request -> 200 undefined   (three times)
== fixb
5 s later (limits 1 s), one ordinary request -> 200 undefined   (three times)
```

Add the script as a test in `relay.test.ts` and as a mutation for B19.9. **Unverified pending runtime:** shown on Node 23.10 only; I believe Node 20.19's server queues pipelined answers the same way but did not run it.

### 2. High. Each IPv4 attempt gets 250 ms when the host also has IPv6 addresses

`apps/player-supervisor/src/fetcher/relay.ts:264`.

**What is wrong.** The request is made with Node's defaults. Since Node 20 the default is to try a host's addresses one after another ("autoSelectFamily"), and to give every attempt but the last 250 ms before it is **abandoned** (not left running, as browsers do) and the next is tried:

```
$ node -p "require('net').getDefaultAutoSelectFamily() + ' ' + require('net').getDefaultAutoSelectFamilyAttemptTimeout()"
true 250
```

On a site with no IPv6 route, glibc sorts a dual-stack host's addresses IPv4 first and its IPv6 addresses last (they have no source address). The fetcher's unit has no `AF_NETLINK`, so glibc cannot see that the device has no IPv6 and returns the AAAA records regardless. So every IPv4 address gets 250 ms, and the last address is an IPv6 one that fails at once. A TCP handshake that takes longer than 250 ms (a satellite link is about 600 ms; a weak mobile link; any lost SYN, which is resent after 1 s) fails every time.

**Shown.** `fable-scratch/asf3.mjs` gives `http.request` a lookup that returns one IPv4 address that does not answer (198.51.100.7) and then `::1` with nothing listening:

```
A (slow) then AAAA (no route/refused), Node defaults  -> 260 ms AggregateError ETIMEDOUT  [ETIMEDOUT 198.51.100.7; ECONNREFUSED ::1]
A (slow) only, Node defaults                          -> 3005 ms Error  still connecting after 3 s (stopped by this test)
A (slow) then AAAA, autoSelectFamilyAttemptTimeout 2 s -> 2003 ms AggregateError ETIMEDOUT  [ETIMEDOUT 198.51.100.7; ECONNREFUSED ::1]
A (slow), A (slow): two A records, Node defaults       -> 3004 ms Error  still connecting after 3 s (stopped by this test)
```

Line 1 is the fault: given up after 260 ms. Line 2 shows a single address is not limited. Line 3 shows the option reaches the connection through `http.request`.

**When it bites.** A regional site on satellite or a poor mobile link, with no IPv6, and the API or the file host behind a CDN or load balancer that publishes AAAA records. The screen plays (Chromium races its attempts properly) and the device never updates; the supervisor logs `network` with cause `ETIMEDOUT`. The step 15 supervisor had the same default through `fetch`, but there a release could change it. Here it is frozen.

It is not a dead end in the strict sense: TINNOX can remove the AAAA records of both hosts, and the last IPv4 address then gets unlimited time. That is a constraint on hosting that nobody would remember in two years, so I put the fix in this group: it is one option now.

**Smallest fix.** At `relay.ts:264`, add `autoSelectFamilyAttemptTimeout` of a few seconds to the options (I would take 3,000 to 5,000 ms: long enough for one resent SYN, short enough that eight dead IPv6 addresses still end inside the supervisor's 60 s). Record the number in design 15.4 as part of protocol 1's behaviour. **Unverified pending runtime:** the address order glibc gives inside the unit's sandbox on the Pi, and that Node 20.19.2 and Node 24 behave as 23.10 does (to my knowledge the option is in Node 20 and the default has been 250 ms throughout; I did not run either).

---

## (ii) Should fix

### 3. Medium. A `101` from the host is never handed back, and no limit ends it

`apps/player-supervisor/src/fetcher/relay.ts:265-269, 282-288`.

Node's client emits neither `response` nor `error` for a `101` it did not ask for: it closes the connection and marks the request destroyed. The headers timer then calls `upstream.destroy(...)`, which does nothing to a destroyed request, so no `error` follows and nothing answers the supervisor. `fable-scratch/odd-commit.mjs`, limits 1.5 s:

```
101         6002ms NO ANSWER AT ALL after 6 s (relay limits are 1.5 s)
```

The place is given back only when the supervisor hangs up (its own 60 s stall does that), so this is bounded by the supervisor, not by the fetcher, which contradicts `relay.ts:72-76` ("These catch a supervisor that never does"). Only one of TINNOX's own two hosts can cause it. The uncommitted edit in the working tree (an `upstream.on('close')` that refuses with 502) answers it: the same script against the working tree printed `101  9ms 502 ... failure=network`. With finding 1's `req.socket` line the place is safe either way.

The same script's other rows, for the record, all behaved: `100` and `103` before a `200` are passed over; garbage, a control character in a header, and `Content-Length` with `Transfer-Encoding` are `502 network` with the parser's code; a body shorter than its declared length breaks the answer off (`REJECTED aborted`); a header named `__proto__` is dropped without harm.

### 4. Medium. RES-120 and design 15.6 are incomplete, and one sentence is not true

`docs/linux-player-update-design.md:634` (15.6), `:424` (13.2), `docs/security/controls.json:2643` (RES-120). This is a new finding against the residual's completeness, not the residual itself.

- **"until the launcher takes the release back or it is restarted"** is false at a687e39 (finding 1). True once finding 1 is fixed.
- **"It cannot reach or be reached by any other host"** is true of the supervisor's own packets only. A taken-over supervisor serves the page the kiosk's Chromium runs, and so writes that page's script and its Content-Security-Policy. Chromium's user is not limited by the unit's filter or by the firewall (`infra/player-image/recipe/layer/tinnox-hardening.d/customize.overlay/usr/share/tinnox/nftables.conf:48-49` jumps only for uids 942 and 943), and the kiosk's policy file filters navigation, not a page's own requests (the comment at `infra/player-image/recipe/layer/tinnox-supervisor.d/hooks/customize10-supervisor:97-100` says exactly that for the API). So the supervisor can still send anything, with any method, to any host and port, through the browser, including the device token. I did not run this; it follows from the files. **Unverified pending runtime.**
- Not listed: the fetcher has no rate limit of its own, so a taken-over supervisor can pull the file host's largest file eight at a time without pause. On a metered link that is a cost. RES-113 allowed the same.

What the change really closes, against RES-113: the supervisor is no longer reachable from the network whatever it binds, without relying on the firewall; its own process can no longer open a connection to an arbitrary host (the local network's other devices on other protocols, above all); and what it can ask the API through the fetcher is a GET with a bearer token. What is left: the API as the device (RES-104), the file host, the browser as a way out to anywhere, and the denial of updates. The destination rule itself held against everything I tried (finding 12 lists it).

**Fix:** correct the two sentences and add the browser path to RES-120, so that whoever accepts the residual accepts the true one.

### 5. Medium. Room in protocol 1 that is free today

`apps/player-supervisor/src/fetcher/relay.ts:86-87` and `:132-156`.

- **Query 1,024 characters, address 2,048** (`relay.ts:86-87`). A signed address from AWS made with a role's temporary credentials carries a security token of 1,000 to 1,500 characters in its query alone. If the file host or the API ever hands out such addresses, the fetcher refuses them as `request`, and the only cure is a new image. The query's alphabet already allows what such addresses need (`%`, `&`, `=`, `-`, `_`, `.`, `~`, `+`). Raise the query to 4,096 and the address to 8,192; Node's own limit on a request's headers (16 KiB) still bounds it.
- **No conditional request headers** (`relay.ts:132-156`). `If-Range` is what makes a resumed download safe when the file changed; `If-None-Match` and `If-Modified-Since` would let the hourly check cost nothing. Today a later release that sends them is silently given the unconditional answer. The hash check catches a wrong resume, so nothing breaks; it is capacity that cannot be added later. Passing these three on, each under a strict pattern like `RANGE`'s, is a few lines.

Not asking for: POST, other methods, or arbitrary headers. A query on a GET to a new API path is enough of an escape for what a later supervisor has to tell the server.

### 6. Medium. The most valuable missing check

`infra/player-image/recipe/layer/tinnox-supervisor.d/fetcher-smoke.mjs:1-5`; `infra/player-image/recipe/layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor:62, 138` onwards.

The build's smoke run starts the built `fetcher.mjs` on the image's Node and asks it only for things it refuses or answers itself ("no request that would leave the machine"). So the part that matters, the request to a host and the body handed back, has run only from TypeScript source on a developer's Node. On the image's Node 20.19.2 it has never run. And no test in the repository makes a TLS request (design 15.8 says so), so `node:https` with the system's certificate store has never been exercised by this code at all.

Everything else is well held: the pin on the three files and on `launcher/config.ts`, the import rules, the bundle's six modules, the reviewed unit lines, and about thirty planted faults for the fetcher in `test-guards.sh`. Those catch a careless change. They do not show that the frozen program works on the frozen Node.

**The check I would add:** in the build guard, on the image's Node, start a second copy of the built `fetcher.mjs` whose two addresses are a loopback host (the code allows `http` on loopback for this), and relay through it: a body of a few MiB, a range, a body that breaks off, the pipelined write of finding 1, and one `https` request to a loopback host with a certificate made for the run (`NODE_EXTRA_CA_CERTS` for that run only). That is the one place the exact bytes and the exact Node meet before a Pi does.

### 7. Low. The supervisor cannot tell a missing fetcher from a host that refuses

`apps/player-supervisor/src/update/http.ts:232` and `:322-326`. A failed connection to the socket becomes `network` with the socket's code, the same failure a host's refusal gives. `ENOENT` and `EACCES` can only be the socket; `ECONNREFUSED` is either. Someone reading `update_failed ... network ECONNREFUSED` in two years cannot tell which. It is release code, so it can be fixed later: map an error of the connection to the socket to `fetcher` with its own cause (`FETCHER_UNREACHABLE`). The fetcher's own vocabulary is enough otherwise: `destination` (built for another host), `network` with a cause (name, certificate, refusal, timeout), `busy`, `request` with 400, 404 or 405 apart.

### 8. Low. Two comments describe a rule that is not there

`infra/player-image/recipe/layer/tinnox-hardening.d/customize.overlay/usr/share/tinnox/nftables.conf:64` ("the loopback interface included") and `.../tinnox-fetcher.service:66` ("nothing on the loopback interface"). The chain at `nftables.conf:67-73` accepts ports 53 and 443 on any interface, loopback too. That is harmless (nothing listens there, and the fetcher cannot be asked for a loopback address on a field image) and is in fact what keeps a local name server working should one ever be added. The working tree's uncommitted edit rewrites both comments to say so. Keep the rules as they are.

### 9. Low. Three behaviours with no test

`apps/player-supervisor/src/fetcher/relay.test.ts`. No case for several requests on one connection (finding 1), for a client that stops reading (finding 14), or for a client that shuts its sending side (finding 15). Each is frozen behaviour.

---

## (iii) Observations, and things to decide

### 10. The decision of 15.3: I would take (a) too, with one addition

Option (b) puts the release format and key rules into frozen code, and (c) gives back RES-113. (a) is right. Its cost is stated honestly in the design: the file host's name joins the API origin as something only a new image changes.

What I would add before freezing: **a reserve.** One name is one point of failure for the whole fleet for the life of the image: a lapsed registration, a dispute, a change of provider that cannot keep the name, a rebrand. A second file base in the unit (a name TINNOX registers now and points nowhere), accepted by `targetOf` beside the first, costs three lines and lets a release move the fleet once without a visit. The same could be said of the API origin, but that was frozen at step 11 with the launcher's environment and is not this change's to reopen.

Also for the owner: if the image's file base has a path, the fetcher holds releases to that path prefix, not only to the host (`relay.ts:118`). A later reorganisation of the host's paths then needs an image. A bare origin as the file base avoids it.

### 11. The trust store and the clock are frozen with the image

`relay.ts:262-264`; `postbuild20-check-supervisor:60-66`. Debian's Node reads `/etc/ssl/certs`, which is the image's. Until this change a release could, if it ever had to, carry its own certificate authorities for its requests. Now every updater request is verified against the 2026 store and nothing a release does can change that. If either host's certificate chain ever ends in a root the image does not hold, no device updates. This is an operating duty with no owner written down: both hosts must stay on chains to roots in the image's `ca-certificates` package (20250419 in the test build's manifest under `infra/player-image/out/test/`) for the life of every image. The same goes for the clock: TLS needs it inside the certificate's dates, and design section 4 already lists the time sync as unverified.

### 12. The destination rule: what I tried

`relay.ts:105-126`. I could not make it name another host. `fable-scratch/logs.mjs` and a `new URL` one-liner:

```
"https://API.example.com/a"                -> https://api.example.com/a (rewritten: refused)
"https://api.example.com:443/a"            -> https://api.example.com/a (rewritten: refused)
"https://api.example.com/a/%2e%2e/b"       -> https://api.example.com/b (rewritten: refused)
"https://api.example.com\\@evil.example/a" -> https://api.example.com/@evil.example/a (rewritten: refused)
"https://api.example.com/a\tb"             -> https://api.example.com/ab (rewritten: refused)
"https://аpple.example/a"                  -> https://xn--pple-43d.example/a (rewritten: refused)
"https://0x7f.1/a"                         -> https://127.0.0.1/a (rewritten: refused)
"https://api.example.com./a"               -> same (passes the form rule, then fails the prefix: destination)
```

Through the relay: user info, a spelled-out default port, upper case, a backslash, dot segments plain and encoded, an encoded slash, a fragment, two question marks, `@` and `:` in a query, an empty query, a trailing slash and the bare base are all `400 request`; another host is `403 destination`. Node joins a repeated `tinnox-fetch-url`, `range` or `accept` with ", " and keeps the first `authorization`:

```
{"host":"x","tinnox-fetch-url":"https://a.example/x, https://b.example/y","authorization":"Bearer one","range":"bytes=0-1, bytes=2-3","accept":"a, b"}
```

so a repeated address or range is refused by its pattern. No carriage return or line feed can reach the upstream request: every value passed on is matched against printable ASCII first. The device token's form (`[A-Za-z0-9_-]{43}`, `packages/contracts/src/pairing.ts:39`) fits `AUTHORIZATION`.

One consequence to know: an address that is both in the wrong form and for the wrong host is `request`, not `destination`. The trial reads only `destination` as definite, so such a release is deferred every night and never marked bad. No dead end; a release nobody can confirm.

### 13. Memory, limits and the log held up

- **A slow reader does not fill memory.** `fable-scratch/bp.mjs`, a host that offers 400 MiB and a client that reads nothing: `the host has handed over 2.0 MiB of 400; process RSS grew by 1.5 MiB`.
- **The 120 s limits do not cut a slow transfer.** Same script, headers limit 2 s, a body read slowly for 4 s: still open. The headers timer is cleared at the answer's headers (`relay.ts:289`); the idle limit restarts with every byte. A 64 MiB file at 512 KiB/s is safe. There is no total limit and no size limit, as designed.
- **No crash found.** 132 hostile connections against odd hosts (`fuzz2.mjs`): `uncaught exceptions in the relay process: 0`. A crash would be covered by `Restart=always` with `StartLimitIntervalSec=0` in any case.
- **The log limiter is as described.** Only the four reasons that go through `refused()` are logged, each at most once in ten minutes: under 600 lines a day at worst. `network` and `stall` are never logged by the fetcher.

### 14. The idle limit is also a limit on the reader

`relay.ts:276`. The idle timer is the upstream socket's, and that socket is paused when the supervisor does not read. `bp.mjs` with an idle limit of 300 ms and a client that reads nothing: `the relay closed its connection to the host at 309 ms`. So protocol 1 has a rule nobody wrote down: a reader that takes no byte for 120 s (less what the buffers hold) loses the request. Today's supervisor stalls itself at 60 s, so it never meets this. A later release that pauses a download on purpose (for media, for a window) would. Write it into 15.4.

### 15. A client must keep its sending side open

`fable-scratch/half.mjs`: a client that shuts its sending side after the request gets the connection closed with nothing sent. Node's own client never does this, so every release built as today's is fine. Anything else that ever speaks to the socket (a shell tool on the bench, a different client) will see silence. One line in 15.4.

### 16. Other limits of protocol 1 a later release must live with

For the record, each only curable by an image: GET only; one range of the form `bytes=a-[b]`; `Bearer` only, to the API origin only; path segments of letters, digits, `.`, `_`, `-`, at most 128 characters and 16 deep; HTTP/1.1 with one new connection (and one TLS handshake) per request; the fixed user agent `tinnox-fetcher/1`; no compression ever; a host's headers at most Node's 16 KiB; eight requests at once; no proxy (CMS-76, already recorded); two hosts and no redirect off them. I think each is a reasonable price. The version mechanism (`/v1/about`, 404 for another path) is workable: a later release asks `/v2/...` and falls back on 404, provided every later fetcher keeps serving `/v1/get` unchanged.

### 17. The launcher's line, and the route in `http.ts`

`apps/player-supervisor/src/launcher/config.ts:109-111`; `apps/player-supervisor/src/main.ts:438` (the route is set there; repair mode starts at `:467`).

- **A unit that names a socket with no fetcher behind it:** every request fails with the socket's code; no update, the screen unaffected. There is rightly no fallback to the supervisor's own requests: on such an image they would be dropped anyway.
- **A release built before this change, on a new image:** it ignores the setting and its packets are dropped. It cannot be confirmed (rule 3 needs a pointer answer it can never get), so a trial of one is deferred and the release before it runs on. As a factory release the build refuses it (the guard requires `update_network` with `through: fetcher`). The one way I see to end up running one for good is a new image written over the system partitions of a device whose `/data` already names an older release as current. Flashing a whole card writes a new `/data` from the image (by my reading of `customize10-supervisor`; I did not check the flashing steps), so this is for phase 4's system updates to remember, not for now.
- **A pilot image with a new release:** no setting, so the release asks the network itself, as before.
- **The module-level route** is sound for its purpose (no caller can forget), and it is set before repair mode, which matters because the factory release in repair mode is frozen too. It is not what guarantees that nothing leaves another way: the unit's packet filter is. The working tree's edit to the comment in `http.ts` now says this.
- **The firewall and the filter:** I found nothing the launcher or the supervisor does that the loopback-only filter breaks. The health probe and the page use `127.0.0.1`; the restart commands only touch a file in the unit's own runtime directory; the fetcher's socket and the journal are Unix sockets, which the filter does not see; and the supervisor resolves no name.

---

## Could not verify (needs a real Pi under systemd)

1. Finding 1's and finding 3's behaviour on Node 20.19.2 (shown on 23.10 only).
2. Finding 2: the order glibc returns addresses in inside the fetcher's sandbox (no `AF_NETLINK`), and Node 20.19.2's and Node 24's attempt timeout.
3. The fetcher's unit starting at all: `SystemCallFilter=@system-service`, `ProtectSystem=strict`, `PrivateTmp`, `ProtectProc=invisible` with this Node. The supervisor's unit has the same lines and ran on the Pi through step 15, which is good evidence but not this unit.
4. Name lookups under `SocketBindDeny=any`. By reading, the kernel's bind filter sees only an explicit `bind()`, which neither glibc's resolver nor Node's client makes; and the step 15 supervisor resolved names under `SocketBindDeny=any` with one port allowed. Not seen for the fetcher.
5. The supervisor's unit reaching `/run/tinnox-fetcher/fetcher.sock` through `SupplementaryGroups=` under its own `ProtectSystem=strict`, including after the fetcher restarts and systemd removes and remakes the directory. By reading it works (a read-only mount does not stop a connect to a socket, and the directory is on the same file system in both units' views).
6. That `IPAddressDeny=any` is in force on the Pi's kernel for the supervisor's unit (systemd ignores it with a warning where the kernel lacks the support).
7. The firewall's two chains, and that the fetcher's user reaches the name server DHCP gave.
8. A real TLS handshake from the fetcher against the system store; nothing in the repository has made one.
9. An update fetched end to end through the fetcher, and a download resumed with a range through it.
10. Finding 4's browser path (a page served by the supervisor asking another host).
11. Memory and file descriptors over months. By reading nothing accumulates once finding 1 is fixed.

## Verdict

What can never be fixed without a visit is the relay's handling of a request and its answer, the two host names, the trust store, and the units and firewall around them. Most of it is right: the destination rule held against every address trick I tried, the token rule is sound, the fetcher holds no state on disk and judges nothing, memory is bounded, a crash restarts it, and the build's guards are thorough about the image's configuration. Two things are not right and are cheap to put right today: one write to the socket takes every place for good (finding 1), which turns a passing compromise of the supervisor into a device that cannot receive its fix until someone reboots it; and Node's default of 250 ms per connection attempt (finding 2), which on a slow link to a dual-stack host means no update ever. I would not freeze a687e39 into an image. With findings 1 and 2 fixed, the working tree's fix for finding 3 kept, the query limit widened, and one relayed request added to the build's smoke run on the image's own Node, I would, subject to the checks on the Pi listed above, none of which has run.

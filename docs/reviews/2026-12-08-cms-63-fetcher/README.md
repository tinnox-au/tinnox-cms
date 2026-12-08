# Review of board card CMS-63: the update fetcher, and the switch that waited

Date: 8 December 2026, Australia/Melbourne (UTC+11). Pull request 126.

The fetcher is frozen into the device image and can never be fixed without a visit, so the change was read by two agents that had built none of it before any image carrying it was flashed. Each read commit `a687e39` and wrote its report read-only; both reports are kept here as they were written. Their line numbers are of that commit; paths under `fable-scratch/` are the reviewer's scratch files, not part of the repository.

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Pull request 126, commits `3563c8d` to `a687e39` (branch `claude/cms-63-update-fetcher-47ca18`) |
| Reviewers | `review-opus.md`: Opus 5.5, the whole change. `review-fable.md`: Fable 5.2, the frozen parts, with experiments on Node 23.10 |
| Finding IDs | `FET-01` to `FET-15`, and `RES-120` |

The reports number their own findings; the table maps each to an id of this round. Every fix is in the commit after `a687e39` on the same branch, and has a test, a build guard check or a planted fault that fails without it, but FET-11, whose window no test can place a call in.

## Outcomes

| ID | Reviewers | Our severity | Outcome |
|---|---|---|---|
| FET-01 | `review-fable.md` 1 | High | Fixed: one write of several requests on one connection took every place of the fetcher until its process ended. Node now takes one request per connection (`server.maxRequestsPerSocket = 1`), and a connection that closes gives its place back whatever became of the answer. Tests in `relay.test.ts` and `fetcher.process.test.ts`, a mutation in `docs/security/mutations.json` that drops the close, and the build's relay smoke run |
| FET-02 | `review-fable.md` 2 | High | Fixed: each address of a host is tried for 5 s before the next (`attemptMs`), not Node's 250 ms, which gave up every IPv4 attempt to a dual-stack host on a site with no IPv6. Design 15.4 |
| FET-03 | `review-opus.md` 1 | Medium | Fixed: the fetcher's unit must be exactly its reviewed lines (`reviewed-fetcher-unit.lines` now holds every setting), in the build guard and in `ci.sh`, and its group is matched by number too. Six new planted faults in `test-guards.sh`, among them a path bound over its program and the browser's unit in its group by number |
| FET-04 | `review-opus.md` 2, `review-fable.md` 3 | Medium | Fixed: a host that ends the request with no answer (a `101` it was not asked for) is answered `502 network` and its place given back. Test in `relay.test.ts` |
| FET-05 | `review-fable.md` 4 | Medium | Fixed: design 13.2 and 15.6 and the reason of RES-120 now say that a taken-over supervisor still reaches any host through the page it serves the kiosk browser, has no rate limit at the fetcher, and keeps its places only while it runs |
| FET-06 | `review-fable.md` 5 | Medium | Fixed: a query of up to 4,096 characters and an address of up to 8,192, room for a signed address; `if-range`, `if-none-match` and `if-modified-since` are passed on, each printable and at most 256 characters. Design 15.4, tests in `relay.test.ts` |
| FET-07 | `review-fable.md` 6 | Medium | Fixed: the build guard starts a second copy of the built fetcher on the image's Node with a host on loopback, and relays through it (`fetcher-smoke.mjs relays`). That no request over TLS is tested anywhere is part of RES-120 |
| FET-08 | `review-fable.md` 7 | Low | Fixed: a socket that cannot be reached is the failure `fetcher` with the socket's code (`FETCHER_ENOENT`, `FETCHER_EACCES`), never a host's `network`. Test in `http.fetcher.test.ts` |
| FET-09 | `review-opus.md` 5, `review-fable.md` 8 | Low | Fixed: the firewall's comment, the unit's, the inspection's line, `ci.sh` and design 15.5 now say that the fetcher's three ports are let out on any interface; the rules are unchanged |
| FET-10 | `review-opus.md` 4, `review-fable.md` 9 | Low | Fixed: the test of a place given back now asks with one place and a real request; new tests for several requests on one connection, a reader that stops and a client that shuts its sending side, the last two also written into design 15.4 as rules of the protocol |
| FET-11 | `review-opus.md` 3 | Low | Fixed: a release staged in the moment between a decision's last look and its end now decides once more (`#settle` in `schedule.ts`); found by reading, and no test can place a call in that moment |
| FET-12 | `review-opus.md` 6 | Observation | Fixed: only `src/main.ts` may import `routeThroughFetcher` (`eslint.config.js`); the comment in `http.ts` names the unit's packet filter as what makes the route certain |
| FET-13 | `review-opus.md` 7 | Observation | Fixed: `acceptedBy` of RES-120 says that its date is the day it was left open, not an acceptance; the register requires the field |
| FET-14 | `review-opus.md` 8 | Observation | Fixed: a place is counted only once the request to the host exists |
| FET-15 | `review-opus.md` 9 | Observation | Fixed: the acceptance test allows 4 s from the staging to the switch, not 2.5 s; the code before the fix took 5 s there |
| RES-120 | Both reports | Medium | No change: what the fetcher leaves, now worded with both reports' findings, is left open for Michael (`infra/player-image/README.md` 19.11, "For the owner") |

## Not given an id: for the owner

`review-fable.md` observations 10 to 17 are things to decide, not defects. Three are in `infra/player-image/README.md` 19.11, "For the owner": a second file host name in the image as a reserve, the image's certificate store as an operating duty for the life of every image, and (with RES-120) that no request over TLS is tested. The others (a file base with a path holds releases to that path; an address both malformed and for another host is a refused request, so such a release is deferred rather than marked bad; the limits protocol 1 sets for a later release) are recorded in design section 15.

## Not shown by any of it

Nothing of the fetcher has run on a Raspberry Pi, under systemd, through the firewall or over TLS. `infra/player-image/pi-checks.sh` check 7 is written and not run.

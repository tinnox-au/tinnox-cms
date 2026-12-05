Review of piece 12 (HEAD e5f6806). Read only; nothing was edited or run except git and grep. The most severe finding comes first.

**Critical**

C1. **No update can ever install under the unit's sandbox.** At `infra/player-image/recipe/layer/tinnox-supervisor.d/customize.overlay/usr/lib/systemd/system/tinnox-supervisor.service:71` the unit sets `ProtectSystem=strict` with `ReadWritePaths=/data/releases /data/update /data/player`. systemd turns each of those paths into its own bind mount inside the service's namespace. Staging (`apps/player-supervisor/src/update/stage.ts:609`) makes each file of the staging tree a hard link from `/data/update/download/<hash>/<sha256>` into `/data/releases/.staging-*/`. Linux refuses `link()` (and `rename()`) between two different mounts with EXDEV, even when they are the same file system. Nothing handles EXDEV (a grep of `src/` finds nothing).
   - So every staging fails at D3, the device stays on the factory release, and only a new image and a reflash fixes it, which is the visit step 15 exists to remove.
   - Nothing sees it: the guard's smoke run (`postbuild20-check-supervisor:136-139`) uses chroot and setpriv without the sandbox; the laptop tests use one directory; Pi check 6 only expects `update_not_offered`.
   - README 19.2 (`README.md:1040`) says configuration faults "are found by the build, which starts the launcher … with the unit's own environment". That is the environment, not the sandbox.
   - Unverified pending runtime, but it follows from the kernel's `link`/`rename` rules and systemd's handling of `ReadWritePaths`. To show it on the Pi: `sudo nsenter -t <launcher pid> -m -S 942 -G 942 sh -c 'touch /data/update/.t && ln /data/update/.t /data/releases/.t'` should print "Invalid cross-device link".
   - Smallest fix: one writable root for all three directories. Either `ReadWritePaths=/data` (the supervisor's user cannot write anything else on `/data` anyway: `/data` is root's 0755, the other directories belong to other users), or move the data root to one directory such as `/data/sv`. Then make the guard require a single `ReadWritePaths` entry that contains both `releases/` and `update/`, and add the `nsenter` link test to 19.9 before check 6.

**High**

H1. **`ci.sh release` cannot build an image in any trust state.** Release mode always builds `field` (`ci.sh:100`) from the committed `trust/`.
   - During the pilot `trust/` holds a development root (DEC-39, `trust/README.md`), so the image check refuses the field build and the tag job fails.
   - Once the hardware roots exist, the test variant fails on the unconditional `expect test 'trust roots: 1, threshold 1, development roots: 1'` (`ci.sh:233`).
   - README 19.4 (`README.md:1060`) says a tag's build "fails until it exists". It keeps failing afterwards, and README 12.3 (`README.md:243`) promises tag images that carry the committed trust files.
   - Fix: make the `1, 1, 1` expectation check-mode only; in release mode, build `test` only (and say so in the notes) while `roots.json` lists a development root, or decide H2 first.

H2. **Decision 3 ("pilot images are test builds") puts SSH, passwordless `sudo` and WPA2-only on pilot sites.**
   - Section 7 says the test build is for "Development, on our own network" and the field build is for "Sites; never with SSH" (`README.md:122`). `ci.sh:386` writes "never at a site" into a test image's release notes. `README.md:1117` and `trust/README.md` now say pilot sites run test builds.
   - DEC-39 (design line 132) says a "development build" trusts the development root; it does not say an SSH build.
   - Together with H1, pilot images can only be built by hand on the Mac, outside `ci.sh`'s inspection expectations.
   - I disagree with the decision as built. Smallest fix: a field-build switch (for example `tinnox.trust_development_root: y`) that lets a field build accept a development root. It should be printed in the inspection and the release notes, held by RES-110, and refused once `trust/` holds no development root. The owner decides.

**Medium**

M1. **The network change overstates what still keeps port 7421 off the network, and records no residual.**
   - `README.md:1039` and `README.md:1119` say the listener stays loopback-only "by three other means and the firewall". Of those, `SocketBindAllow=ipv4:tcp:7421` limits the port, not the address, and the martian filter only drops packets addressed to 127.0.0.0/8.
   - A supervisor that binds `0.0.0.0:7421` is now kept off the network only by its own bind address, which since step 15 is code in an updatable release, and by the firewall, which fails open (16.12). Step 11 showed in QEMU that the cgroup filter stopped exactly that case (`README.md:846`).
   - Outbound traffic is now open to any address and port, the LAN included. That covers the launcher, every release's supervisor and anything they start.
   - T18 lists "the supervisor's new outbound requests" as part of the threat but names no residual for unrestricted egress, so README's "which the update design accepted" is not borne out by the record.
   - What a field device exposes now, compared with before:
     - Listening: unchanged. 127.0.0.1:7421 only; IPv6 binds and every other port are refused by the bind filter.
     - Defence in depth against a misbound listener: was the firewall plus the cgroup filter, is now the firewall only.
     - Egress: was none, is everything.
   - Narrower options:
     - An `IPAddressAllow=` list is not workable. It cannot name hosts, and it must include the DHCP-given DNS server, which is often an RFC 1918 or link-local IPv6 address. For the same reason, denying private ranges breaks name lookup.
     - An nftables output rule matched on the user (`meta skuid 942`, or `socket cgroupv2 … tinnox-supervisor.service`) is cheap and fits the reviewed rule set: allow `lo`, port 53, and TCP to the origin's port and 443; drop the rest. It still fails open with the firewall.
     - A separate frozen fetcher process, with the supervisor back under `IPAddressDeny=any`, is the right long-term shape but changes the frozen design.
   - Fix now: correct the two README lines and 17.3's sandboxing bullet (it still says `AF_UNIX AF_INET`, "only its two directories writable" and the 1.3 rating). Record a residual for unrestricted egress and the lost listener filter, and add the nftables egress rule or schedule it.
   - Note: the guard's blanket refusal of any `IPAddress*=` line (`postbuild20-check-supervisor:249`) also forbids partial narrowing such as `IPAddressDeny=multicast`.

**Low**

L1. **A compromised supervisor can stall or exhaust memory in the next boot's setup.** In `device-setup:298`, `$(cat "$window_file")` runs before the `-f`/`! -L` tests. `/data/update` is the supervisor's directory, so it can plant a FIFO there (setup hangs until the start timeout, and NetworkManager, the supervisor and the kiosk wait for it) or a link to `/dev/urandom` (bash reads until memory runs out). Fix: test `-f && ! -L` first and read with `head -c 256`.

L2. **The guard's "once" list misses keys a later line could override** (`postbuild20-check-supervisor:232`). It omits `ProtectSystem`, `NoNewPrivileges`, `SocketBindDeny`, `CapabilityBoundingSet`, `TimeoutStopSec`, `RestartSec` and `StartLimitIntervalSec`. A second line such as `ProtectSystem=no`, `SocketBindDeny=` (an empty value resets the list) or `TimeoutStopSec=5` overrides the reviewed one and passes. This is the same pattern step 11 had; piece 12 grew the list without adding these.

L3. **The stricter launcher import check only sees top-level import declarations** (`scripts/player-release/image.ts:44-64`). `NAMED_ONLY` and the `fork` exemption miss a literal `import('node:child_process')`, which `importProblems` accepts as a built-in, and `export { fork } from 'node:child_process'`. So `(await import('node:child_process')).fork` would pass. ESLint and the frozen pin still cover the sources. Fix: apply `NAMED_ONLY` to `import()` and export-from, and refuse `import()` of those two modules.

L4. **Release mode accepts the CI placeholder file host.** `ci.sh:90` requires `TINNOX_FILE_HOST` to be set but would take `https://player-releases.invalid`. Fix: refuse `*.invalid` in release mode.

L5. **Stale documents:**
   - `docs/linux-player-build-plan.md:420` still lists piece 12 as waiting.
   - RES-110's `acceptedBy` (`docs/security/controls.json:2476`) still says "the build check it relies on is not built".
   - README 17.3 (see M1).

**Observations**

- `TINNOX_FACTORY_SEQUENCE` defaults to 1 in every image, so "r1" will name different trees in different images. Consider requiring it explicitly in release mode.
- No guard checks that the image's default zone (`tinnox-common.yaml` `timezone`) is not UTC.
- The factory tree is not kept as a build artefact outside the image, which matters only if anyone wants to sign those exact bytes later. `build` followed by `sign --unsigned` is the release tool's own path, so the manifest line, and with it the hash, stay the same when signed.

**Decisions**

- I disagree with decision 3 (H2).
- Decision 1: the filter had to go, but the remaining controls are overstated and no residual was recorded (M1).
- I agree with decision 2, no second path. `Restart=always` never reaches the failed state, as design 13 line 381 already says. But the README's claim that the build finds start faults does not cover sandbox faults (C1).
- I agree with decisions 4 to 7, with L3 and L4 as limits on 5 and 4.
- The unit itself checks out:
  - `KillMode=mixed` with `TimeoutStopSec=30` covers the launcher's 10 s plus 10 s. After a launcher crash systemd kills the leftover child at once, and a restart still waits for an empty cgroup, so R7-5 holds.
  - The trust files and the launcher are root's, 0644 and 0755, on the read-only root.
  - I found nothing beyond RES-106 that lets the supervisor's user change what the launcher runs at the next boot.
  - On `/data`, U9 needs no migration: a flash rewrites the data partition, so the old directories go with it.
  - The window parser and the written file match `parseWindow`, which accepts the trailing newline.
  - The UTC refusal by name and by file comparison is sound; `realpath` resolves aliases to `Etc/UTC`.
- The throwaway trust cannot reach a tag's build: `ci.sh` unsets `TINNOX_TRUST_DIR`, and an empty value falls back to `trust/`.
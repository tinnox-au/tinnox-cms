# Review of board card CMS-68: the production release key in AWS KMS

Date: 9 December 2026, Australia/Melbourne (UTC+11). Pull request 133.

The change gives production releases of the Linux player a signing key that never leaves AWS KMS, a template for the key and its role, and the workflow that alone may use them. One agent that built none of it reviewed it read-only. A second review, on Fable 5.2, stopped at the start on a usage limit and wrote nothing. The report is kept here as it was written. Its line numbers are of commit `226c097`, which was squashed into `6ce1e5f` with the same tree.

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Pull request 133, commit `6ce1e5f` (branch `claude/cms-68-kms-signing`) |
| Reviewer | `review-opus.md`: Opus 5.5, the whole change, with the AWS pages it names |
| Finding IDs | `KMS-01` to `KMS-12`, and `RES-121` |

Each fix is in the commit after `6ce1e5f` on the same branch.

## Outcomes

| ID | Reviewers | Our severity | Outcome |
|---|---|---|---|
| KMS-01 | `review-opus.md` | Medium | Fixed: the workflow now has three jobs. `build` has no `id-token` permission, so the toolchain it runs cannot take the role. Only `sign`, after the owner's approval, may ask for a token. `scripts/player-release/workflow.test.ts` fails if any other job may ask. Design 16.4 says so |
| KMS-02 | `review-opus.md` | Medium | Fixed: a `ci-guard` job runs Deploy's own guard (`scripts/deploy-guard.ts`, CMS-66) before the build, so a commit whose code has not passed CI is refused |
| KMS-03 | `review-opus.md` | Low | Fixed: the check that the commit is `main`'s newest is gone. The guard takes its place and lets a board commit on top through |
| KMS-04 | `review-opus.md` | Low | Fixed: RES-121, design 16.6 and the AWS README now name every path the account's administrators have: the role's trust as well as the key's policy, disabling the key or scheduling its deletion, and that nothing alerts on any of them |
| KMS-05 | `review-opus.md` | Low | Fixed: each input is held to `^[0-9]{1,15}$` by the shell's own pattern match, which a value with a line break fails, in both jobs that use it. `keyset-version` is among them |
| KMS-06 | `review-opus.md` | Low | Fixed: control B19.10 now names what its tests hold: Sydney only, plain Ed25519 over the raw message, no signature written that does not verify, and only the sign job naming the environment |
| KMS-07 | `review-opus.md` | Observation | Fixed: the comment in `kms.ts` now gives the real reason for printing only the error code. The code is all a person needs, and the CLI's message would add the caller's identity and the request. The key's ARN is not secret |
| KMS-08 | `review-opus.md` | Observation | Fixed: a new test calls `signFile` directly with a signer whose signature does not verify. The mutation `kms-signature-unchecked` now fails it by what `signFile` returns, not by the wording of a message |
| KMS-09 | `review-opus.md` | Observation | Fixed: the template's comment says that an update changing the key's spec or use fails, rather than replacing it. The README says what to do if KMS does not yet see the new role at the first creation. Design 16.6 lists the template as read by no linter or AWS validation |
| KMS-10 | `review-opus.md` | Observation | Fixed: `scripts/player-release/workflow.test.ts` holds that no other workflow names the environment or the role. It also holds that the signing workflow starts by hand only. The template's comment remains as the reason |
| KMS-11 | `review-opus.md` | Observation | Fixed: the threat model's T13 row now names where signing happens, design 16.2 says "at most 4071 bytes", and design 16.4 says the role is taken for 15 minutes by the sign job only |
| KMS-12 | `review-opus.md` | Observation | Refuted: the check before signing asks whether a key set the roots signed admits the release. Which version a device holds is set by the pointer (design 3.3), not by the release, so any key set the roots signed is the right test. The reviewer reached the same conclusion |
| RES-121 | `review-opus.md` | Medium | Accepted by Michael on 9 December 2026 ("accept"): what the key's administration leaves, as worded with KMS-04 (`infra/aws/README.md`, the production release key) |

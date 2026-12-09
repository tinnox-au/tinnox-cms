# Review: CMS-68, production release key in AWS KMS (branch `claude/cms-68-kms-signing`)

Reviewer: independent (built none of it). Base: `origin/main` at `92e9d3e`; head `226c097`.
Scope: `git diff origin/main...HEAD` (18 files). Read first: DEC-39 (`docs/decisions-2026-11.md:54`), the residuals in `docs/security/controls.json` (RES-106, RES-109, RES-114 and the new RES-121), `infra/aws/delivery.yml`, `.github/workflows/deploy.yml`, `.github/workflows/player-image.yml`, and the earlier rounds under `docs/reviews/`. None of the findings below is an existing documented residual, except where a finding says it extends RES-121.

Ran: `npx vitest run --project unit scripts/player-release` (10 files, 167 tests, all pass), `npm run check:controls` (passes), `npm run check:docs` (passes). Read these AWS pages on 2026-12-09: CloudFormation `AWS::KMS::Key`, KMS `Sign` API, KMS grants, KMS policy evaluation, KMS condition keys, and the CloudTrail `Sign` event. Nothing was run against AWS or GitHub Actions.

## Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 2 |
| Low | 4 |
| Observation | 6 |

| ID | Severity | One line |
|---|---|---|
| KMS-01 | Medium | `id-token: write` is set on the whole job, so the build step can assume the signing role itself. "Built before the role is taken" does not isolate anything. |
| KMS-02 | Medium | The production signing job has no CI-green guard, which `deploy.yml` has for the test environment (CMS-66). |
| KMS-03 | Low | The "main's newest" check fails a run whenever a STATUS.md board commit lands between dispatch and approval. |
| KMS-04 | Low | RES-121 names only the PutKeyPolicy path. It leaves out rewriting the role's trust, and disabling or deleting the key, which the policy does not deny. |
| KMS-05 | Low | The workflow's input check passes a multi-line value. `keyset-version` has no second check, despite the header's claim. |
| KMS-06 | Low | Control B19.10 says "signed **only** through the KMS key". No test or check enforces "only". |
| KMS-07 | Observation | The reason given for hiding the CLI's errors (the logs would name the account and role) does not hold. The public log already prints both from `vars`, and the tool's own errors print the ARN. |
| KMS-08 | Observation | Mutation `kms-signature-unchecked` is caught only by the wording of the error message. The signature check in `sign.ts` would refuse it anyway. |
| KMS-09 | Observation | Unverified pending runtime: a new role may not be visible to KMS when the key is created. The template comment on replacement is inexact. |
| KMS-10 | Observation | The role trust cannot pin the workflow file. "No pull_request_target workflow may name the environment" is a rule no check holds. |
| KMS-11 | Observation | Docs: threat-model T13 is stale; "under 4071 bytes" should be "at most 4071"; "a session lasts 15 minutes" ignores KMS-01. |
| KMS-12 | Observation | The key-set pre-flight accepts any root-signed key set the host serves, whatever version was asked for. That is acceptable: it gates only. |

## What I checked and found sound

- **Byte compatibility (question 1).**
  - The device verifies with `verify(null, signedMessage(kind, body), key, sig)` (`apps/player-supervisor/src/update/release.ts:171`, `:273-275`).
  - The KMS signer asks for `ED25519_SHA_512` with `--message-type RAW` over exactly `signedMessage(RELEASE_KIND, body)` (`scripts/player-release/common.ts:205-208`, `scripts/player-release/kms.ts:177-197`).
  - AWS's `Sign` page says `ED25519_SHA_512` requires `RAW` and is the un-prehashed algorithm. It also documents that `ED25519_PH_SHA_512` over `DIGEST` hashes twice.
  - Whether KMS's output is RFC 8032 Ed25519 is unverified pending runtime. The defence is sound anyway:
    - `signFile` refuses any signature that is not 64 bytes or does not verify under the public key read from `GetPublicKey` (`common.ts:209-211`).
    - `signRelease` then runs the device's own `verifyRelease` per key (`scripts/player-release/sign.ts:171-176`), and `checkTrust` against the roots and key set (`sign.ts:177`).
    - Only after all of that does it call `replaceFile` (`sign.ts:179`). The post-write tree check restores the old file on failure (`sign.ts:186-189`, unchanged).
  - Nothing is written before the checks. The key ID comes from the KMS public key. A wrong public key would fail the key-set check, because the roots must name the key.
- **The key policy's Deny (question 2).**
  - For an assumed-role session, `aws:PrincipalArn` is the role's ARN, not the session's. So `ArnNotEquals aws:PrincipalArn: !GetAtt SigningRole.Arn` (`infra/aws/release-signing.yml:104-111`) exempts exactly that role. The role has no path, so the ARN forms match.
  - The account root's `aws:PrincipalArn` is `…:root`, so root is denied too.
  - For a principal with no `aws:PrincipalArn`, the negated operator evaluates true and denies. That fails safe.
  - **Grants:** KMS's evaluation flowchart starts with an explicit-deny check across the key policy, IAM policies and grants ("a caller can be denied access by an explicit DENY statement … in the key policy, IAM policy, or grant"). So a grant that root's `kms:*` lets an admin create (`kms:CreateGrant`) still cannot sign. A grant's grantee is never the role unless the role is the grantee.
- **Conditions.** `kms:SigningAlgorithm` and `kms:MessageType` are real KMS condition keys for `Sign`, and `MessageType` takes `RAW`, `DIGEST` or `EXTERNAL_MU`. The pair at `release-signing.yml:120-123` is correct. `RAW` is redundant, since `ED25519_SHA_512` already requires it, but harmless.
- **The template's key settings.**
  - `RetainExceptOnCreate` on `AWS::KMS::Key` is valid. The repository already uses it on a deployed key (`infra/aws/environment.yml:298-301`).
  - The CloudFormation reference lists `ECC_NIST_EDWARDS25519` among the allowed `KeySpec` values.
- **The role's trust (question 3)** matches `delivery.yml:127-132`: the same federated provider, `aud = sts.amazonaws.com`, and the `sub` compared whole with `StringEquals` against the ID-based prefix and the environment. The default `GitHubSubjectPrefix` is identical in both files.
- **CloudTrail records `Sign`.** The account trail uses `ReadWriteType: All` with management events (`infra/aws/account.yml:146-148`). KMS `Sign` is a read-only management event, so the claim at design `:692` holds.
- **The 4096-byte bound (question 5).**
  - `signedMessage(RELEASE_KIND, body).length` is the 25-byte prefix plus the body's UTF-8 bytes. That is exactly what KMS receives (`scripts/player-release/build.ts:346-351`). The signer checks again at `kms.ts:172-176`.
  - The image workflow is not at risk today. `apps/player-web/dist-device` holds 3 shipped files plus a source map, and the design says release 4 is 6 files in about 1100 bytes, leaving about 3000 bytes of headroom.
  - `image-check` does not bundle `build.ts`, so importing `kms.ts` adds no `child_process` to an image bundle (`scripts/player-release/image-check.ts:21-37`).
- **The AWS CLI on `ubuntu-24.04-arm`.** `deploy.yml:97-101` already runs `aws` on that runner. Botocore does not validate enum values on the client, so an older bundled CLI would still pass `ED25519_SHA_512` through. The runner's CLI version is unverified pending runtime.
- **Artifact contents.** `signRelease` refuses a tree whose files differ from the manifest (`sign.ts:162-167`). The key set is written to `$RUNNER_TEMP/keyset`, outside `release/`. So the artifact is the release and nothing else.

## Findings

### KMS-01 (Medium): the build step can take the signing role; the "no credential while building" separation does not exist

`.github/workflows/player-release.yml:48-50` grants `id-token: write` to the whole job. GitHub then puts `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` into the environment of every step, including `npm ci` (`:91`) and the build (`:95-99`). The build runs `build-device-app.sh`, Vite, esbuild and the rest of the dev toolchain.

Once the environment is approved, any of that code can request a token with `aud=sts.amazonaws.com`. Its subject is `…:environment:player-release-signing`, which `release-signing.yml:68-71` trusts. With it, the code can call `AssumeRoleWithWebIdentity` and `kms:Sign` any message, for as long as the job runs (30 minutes, `:46`). The 900-second session (`:114`) does not limit this, because a fresh token can be requested at any time.

The comments say the opposite:
- `player-release.yml:93-94`: "Built before the role is taken: the build … holds no credential while it does".
- `docs/linux-player-update-design.md:695`: "It builds the release before it takes the role".
- `:693`: "a session lasts 15 minutes".

**Impact.** A compromised build dependency already yields one malicious release, because whatever it builds is signed. With the role it gets more: it can sign any number of manifests, for any sequence in the key's range (for example the top of the range, which raises the devices' floor), and take the signatures away to use later. Under the existing "leaked release key plus control of the pointer" residual, that is code on production devices.

**Fix.**
- Split the workflow into two jobs:
  - a `build` job with `contents: read` only, no environment, uploading the unsigned tree;
  - a `sign` job with `needs: build`, `environment: player-release-signing` and `id-token: write`, which downloads the tree and runs only `sign`.
- The sign job then runs the release tool and its imports, not Vite or esbuild.
- If the job stays as one, correct the three sentences above.

### KMS-02 (Medium): no CI-green guard before a production signing

`deploy.yml:36-56` refuses to release unless `ci.yml` is green for the newest code commit. The reason given is that board commits skip CI, so main's head often has no run (`scripts/lib/deploy-guard.ts:1-10`, CMS-66).

The production signing job checks only `github.ref == main` (`player-release.yml:44`) and "HEAD is origin/main" (`:84-85`). It signs whatever is on main, whether or not CI ran or passed. A release signed with the production key is harder to undo than a deploy to test: devices keep any signed release above the floor. On-device trials and rollback limit the damage of a broken build, but not of an untested one that passes its trial.

**Fix.** Add the same `ci-guard` job (`node scripts/deploy-guard.ts`, `actions: read`) as `needs:` of the signing job. That also settles KMS-03.

### KMS-03 (Low): the newest-commit check races the status board

`player-release.yml:84-85` compares `GITHUB_SHA`, fixed at dispatch, with `origin/main`, fetched after the owner approves. The board CLI pushes STATUS.md-only commits to main often (for example `92e9d3e` "status(CMS): card note …"). Any such commit between dispatch and approval fails the run. The approval cannot be reused, and the run must be started again.

This is safe, but it will fail often in practice. `scripts/lib/deploy-guard.ts` already accepts a head that differs from the code commit in STATUS.md only. Reusing it (KMS-02) fixes both. Unverified pending runtime: how often this happens.

### KMS-04 (Low): RES-121 understates who can sign or stop signing

RES-121 (`docs/security/controls.json:2679`) and `infra/aws/README.md:338-341` name one path: an AWS administrator rewrites the key policy (`PutKeyPolicy`), then signs. There are others.

- **Rewriting the role's trust.** An administrator with `iam:UpdateAssumeRolePolicy` (or `cloudformation:UpdateStack` with IAM rights) can make the signing role trust themselves. The Deny exempts the role by ARN, so they can then sign without touching the key policy. CloudTrail records `UpdateAssumeRolePolicy`, `AssumeRole` and `Sign`, and nothing alerts. The statement "which only a job naming the GitHub environment … can take" is true only while the trust is unchanged.
- **Availability.** Root's `kms:*` leaves `DisableKey`, `ScheduleKeyDeletion` and `UpdateAlias` open to any administrator. Nothing denies them. A disabled or deleted key means a new key set from the offline roots before the next production release. The README covers deletion through the 30-day wait (`README.md:345-348`), but the residual does not.

**Fix.** Extend RES-121's reason to cover both paths. The owner can then accept or refuse them knowingly. As a cheaper mitigation, consider an EventBridge rule on `PutKeyPolicy`, `UpdateAssumeRolePolicy` for this role, `DisableKey` and `ScheduleKeyDeletion`.

### KMS-05 (Low): the input check passes multi-line values; `keyset-version` has no second check

`player-release.yml:71-75` checks `printf '%s\n' "${!name}" | grep -Eqx '[0-9]{1,15}'`. `grep -x` succeeds if **any** line matches. With `SEQUENCE=$'5\n../x'` it passes; I checked this locally. A `workflow_dispatch` string input sent through the API can contain a newline.

- `sequence` and `min-sequence` are also checked by the tool: `wholeNumber` uses a JavaScript `^\d{1,15}$` without the `m` flag (`scripts/player-release/cli.ts:79-83`).
- `keyset-version` reaches only the curl URL (`player-release.yml:104-106`) and has no second check.

The header claim "the release tool refuses anything but a whole number" (`:13-14`) is therefore not true for `keyset-version`. The impact is small: the URL stays under `FILE_HOST`, curl refuses a URL with a control character, the key set is verified under the roots, and only people with write access can dispatch, behind the owner's approval.

**Fix.** Use `[[ ${!name} =~ ^[0-9]{1,15}$ ]]`, which tests the whole value.

### KMS-06 (Low): B19.10 claims "only through the KMS key"; nothing holds the "only"

The title at `docs/security/controls.json:274-276` is "a production release is signed **only** through the release key in AWS KMS in Sydney …", with `proof: test`. The tests (`scripts/player-release/kms.test.ts`) show that the KMS path signs correctly and refuses bad answers.

Nothing stops a key file from signing a production release if a key set names that file key for the production origin. The real control is procedural: the key-set spec gives the production environment only to the KMS key (`infra/player-image/trust/README.md:38`, README step 4).

**Fix.** Either reword the title to what is tested, or add a check. For example, `keyset` could refuse a spec that admits a non-KMS key for the production origin. That would mean recording the production origin, so it is probably not worth it now. Rewording is enough.

### KMS-07 (Observation): the reason for hiding CLI errors does not hold; the tool's own errors print the ARN

The reason is given at `scripts/player-release/kms.ts:14-15` and `docs/linux-player-update-design.md:685`: the CLI's message "names the account and the role" and the logs are public. The repository is public (`gh repo view`: PUBLIC). But the same log already prints both:

- `KMS_KEY` and `SIGNING_ROLE` come from `vars` (`player-release.yml:59-60`). `vars` are not masked, so they appear in every step's env block and in the `role-to-assume` input of `configure-aws-credentials` (`:111`).
- The tool's own errors print the reference ARN, which contains the account ID (`kms.ts:150`, `:154`, `:164`, `:168`, `:202`).

This matches `deploy.yml:72-73`, where the deploy role's ARN is a `var`. So the account ID is already treated as not secret. Hiding the CLI's message costs diagnosability: "no error code; run it by hand" cannot be run by hand inside the job, and gains nothing.

**Fix.** Either say the reason is noise reduction, or print the CLI's message with the account ID redacted.

### KMS-08 (Observation): mutation `kms-signature-unchecked` is caught only by the message wording

`docs/security/mutations.json:3334-3350` changes `||` to `&&` at `common.ts:209`. With a 64-byte signature from another key, `signFile` no longer refuses. `signRelease` still refuses at `sign.ts:171-176`, with "the signature of key … does not verify (signature)". The test fails only because its regex expects "does not verify with its key" (`kms.test.ts:223`).

So the check is defence in depth, and the mutation does not show that it carries B19.10. That is acceptable. The record overstates it, though.

**Fix.** Assert that `signer.sign` itself is refused by `signFile` on its own, without `signRelease`. Or describe the mutation as covering the message only.

### KMS-09 (Observation): template behaviour unverified pending runtime

- **Principal visibility.** The key policy names `!GetAtt SigningRole.Arn` (`release-signing.yml:111`, `:117`, `:127`). The CloudFormation `AWS::KMS::Key` page warns that "the principals in the key policy must exist and be visible to AWS KMS" and that a new role "might not be immediately visible". The first create may fail with `MalformedPolicyDocumentException`. The README's "created without `--disable-rollback`" means it would roll back cleanly, after which you retry. Unverified pending runtime.
- **Replacement.** The comment at `release-signing.yml:76-78` says a replacement would be retained. The CloudFormation page says a change to `KeySpec`, `KeyUsage`, `Origin` or `MultiRegion` makes the **update fail**, whatever `UpdateReplacePolicy` says. So replacement cannot happen through those properties. The outcome is the same (the key is kept), but the wording is inexact.
- **Untested template.** No linter or AWS validation has read the template, as design `:707` says. Running `cfn-lint` would be cheap.

### KMS-10 (Observation): the trust cannot pin the workflow; the `pull_request_target` rule is held by no check

The subject proves the repository and the environment (`release-signing.yml:47-52`). Any workflow file on main that names `player-release-signing` gets the role after approval. A `pull_request_target` workflow would pass the environment's main-only branch rule, because it runs in the base branch's context. `release-signing.yml:52` forbids that in a comment only, as `delivery.yml:115-116` does for `test`.

AGENTS.md prefers a check to a sentence. For example, a test that only `.github/workflows/player-release.yml` names the environment, and only under `workflow_dispatch`. The required reviewer limits the risk today. This extends RES-121's "GitHub settings, outside git" and is not a new class.

### KMS-11 (Observation): documentation details

- `docs/security/threat-model.md:241` (T13 history row) still says "Where release signing happens is U1 of the design (a GitHub Actions environment secret now, a cloud key service before an unattended site); none is set up yet". It does not mention the KMS design.
- `docs/linux-player-update-design.md:679` says "must stay under 4071 bytes". The code allows exactly 4071 (25 + 4071 = 4096 ≤ 4096), so it should say "at most 4071 bytes".
- `docs/linux-player-update-design.md:693` says "a session lasts 15 minutes". See KMS-01: fresh sessions can be taken for the job's whole 30 minutes.

### KMS-12 (Observation): the key-set pre-flight does not tie to the requested version

`player-release.yml:103-106` fetches `keyset-$KEYSET_VERSION`. The tool calls `verifyKeySet(trust.keySet, roots, null)` (`sign.ts:146`). That accepts any key set signed by a threshold of the roots, whatever its version.

A file host that serves an older, still root-signed set can make the pre-flight pass where devices that hold a newer set would refuse the release. It cannot widen what gets signed: the key set only gates, and devices verify again. So it is safe to trust the key set for its purpose.

**Optional fix.** Have the tool compare the set's version with the requested one.

## Not verifiable by reading (unverified pending runtime)

- That Sydney creates an `ECC_NIST_EDWARDS25519` key. The announcement says all Regions; the template's Rules block holds Sydney.
- That KMS's `ED25519_SHA_512` output verifies under Node's `verify(null, …)`. The tool refuses it if not.
- The key policy and trust as AWS evaluates them.
- The first-create principal visibility (KMS-09).
- The runner's AWS CLI version.
- How often KMS-03 fires.
- That `npm run player-release -- build` succeeds on a fresh `ubuntu-24.04-arm` checkout with only `npm ci --ignore-scripts`. `player-image.yml` does the same steps.

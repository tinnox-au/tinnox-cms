# AWS infrastructure for a deployed environment

Eight CloudFormation templates, in Sydney (ap-southeast-2): four that create what stage 0
of `docs/deployment-plan-2026-11-24.md` runs on, `account.yml` for the account as a
whole, `release-files.yml`, the file host of the Linux device player's updates,
`release-signing.yml`, the key that signs that player's production releases, and
`data-key.yml`, the key that encrypts the database and the disks of every environment
but the test one. They create infrastructure only. They start no container, hold no
secret and run no migration: `bootstrap.sh` and a release do that (section 4).

**Status, 26 November 2026.** Five stacks exist in Sydney, created and updated from
CloudShell: `tinnox-account` from `account.yml` (the trail is recording, the budget warns
at US$250 a month), `tinnox-cms-test` from `environment.yml` (server, release document),
`tinnox-cms-test-database` from `database.yml` (PostgreSQL 17.9),
`tinnox-cms-test-identity` from `identity.yml` (an empty user pool) and
`tinnox-cms-delivery` from `delivery.yml` (four empty image repositories; five once the stack is updated for the data fetcher, section 6; the GitHub
identity provider, the deploy role). Stack termination protection is on for all five, and
the server's termination protection too. `bootstrap.sh test` has run: the three database
roles and the database `tinnox` exist, and the settings are in Parameter Store. The
GitHub deployment environment `test` exists (main branch only, one required reviewer;
repository administrators can bypass it) and has its three variables. The first
release ran on 25 November, from the Deploy workflow, and succeeded at the first attempt:
four images pushed, sixteen migrations applied on RDS, three containers healthy, and both
host names answer over https with Let's Encrypt certificates. The organisation "TINNOX Internal" and its first Owner exist (created with
`provision.sh` on 25 November); the Owner has signed in. `release-files.yml` was written on
6 December (board card CMS-69); its stack `tinnox-cms-test-release-files` was created the
same day, and `https://player-releases.test.tinnox-one.com.au` serves release 2 and key set 1. That key set is the pilot's development root's; the images built since 19 December 2026 carry the hardware roots' own version 1 instead (`infra/player-image/trust/README.md`), which is not published there, since a published file never changes. Section 9 lists what is unverified pending runtime.

## 1. The account

Stage 0 goes into the existing account "Tinnox Production" (Michael, 25 Nov), which also
runs an unrelated server. The account began as a _project_ of the AWS sign-up experience
launched in September 2026, with AWS managing its organisation. On 25 November Michael
activated "advanced features", which cannot be undone. TINNOX now administers the
organisation: the management account, "Tinnox Production" and "Tinnox Identity Delegated
Admin", which AWS added for sign-in administration. As read in the console that day:

| Fact | Consequence |
| --- | --- |
| The organisation's policies are TINNOX's own ("customer managed") | Nobody else maintains them. A change to them is a change to every account |
| The region policy is attached to the whole organisation: Sydney only, plus the global services that answer from two US Regions | This is the "Australia only" lock. Melbourne is refused until the policy names it. It does not bind the management account, so nothing is built there |
| Identity providers are no longer forbidden | `delivery.yml` can be created: GitHub takes a role with no stored key |
| Roles under the IAM path `/managed/` are protected | The templates use no such path |
| The CloudFormation console may attach a role of its own to a stack ("role manager") | That role may be unable to create IAM roles, and a stack keeps its role for life. See step 0 in section 3. Role manager can now be turned off per account |
| Another system shares the account | Own network, own security groups, own roles, own key for secrets. The server's role is denied every Parameter Store parameter outside its own path |

On 25 November the account had 13 IAM roles, all of them AWS's own; the other server has
no role. So today only the people who administer the account can read what the templates
protect. The protections matter once another system's role exists.

Spend limits ended with activation. A budget warning by e-mail takes their place
(`account.yml`); it stops nothing.

## 2. The templates

| Template | Stack name | Creates | About, per month |
| --- | --- | --- | --- |
| `environment.yml` | `tinnox-cms-test` | Network, the server with its fixed address and data disk, its role, log group, nightly disk snapshots, weekly patching, the key for secrets, the release document, the upload alarm (section 6), optional DNS records | US$26 |
| `database.yml` | `tinnox-cms-test-database` | RDS PostgreSQL 17, one zone (the server's), 7 days of backups, in subnets with no route to the internet | US$21 |
| `identity.yml` | `tinnox-cms-test-identity` | Cognito user pool with an authenticator app required, the sign-in pages, the API's app client | US$0 |
| `delivery.yml` | `tinnox-cms-delivery` | Five image repositories (the fifth, for the data fetcher, exists once the stack is updated: section 6), the GitHub identity provider, the deploy role | under US$1 |
| `account.yml` | `tinnox-account` | For the whole account, not the CMS alone: a CloudTrail trail of management events from every Region into its own bucket (kept a year), and a monthly budget that e-mails a warning | cents |
| `release-files.yml` | `tinnox-cms-test-release-files` | The Linux device player's file host (DEC-39, U4): a private, versioned bucket and a CloudFront distribution on `player-releases.test.tinnox-one.com.au`, with a function that refuses a listing | cents |
| `release-signing.yml` | `tinnox-cms-production-release-signing` | The Linux device player's production release key (DEC-39, U1, U6; CMS-68): an Ed25519 key in KMS that never leaves it, and the role the signing workflow takes, the only principal that may sign with it. Created on 9 December 2026 | about US$1 |
| `data-key.yml` | `tinnox-cms-production-data-key` | For every environment but `test` (CMS-192): one KMS key for the database, the server's two disks, their backups and snapshots and the master password's secret, and an e-mail when the key is disabled, its deletion is scheduled or its policy is changed. Created before that environment's other stacks (section 3, "The data key"). Not created yet | US$1, later US$3 |

The costs are estimates from the prices of 24 November 2026: server US$15.50 (t4g.small),
disks US$4.40, public address US$3.65, key US$1, snapshots and logs about US$1; database
US$18.25, its disk US$2.76, the master password's secret US$0.40. Together about US$47,
A$71 at the plan's rate. Two things can add to it: an RDS t4g instance bills CPU used above
its daily allowance (about US$0.075 for each vCPU-hour, and RDS cannot turn that off), and
the key costs US$1 more a month after each of its first two yearly rotations. That key is
the one for the secrets. An environment with a data key pays for that key as well, the
same way: US$1 a month, US$2 after its first yearly rotation and US$3 after its second,
and no more after that (`https://aws.amazon.com/kms/pricing/`, read on 29 December 2026).

The release file host costs cents while it stays inside CloudFront's always-free tier (1 TB
out and 10 million requests a month, 2 million function invocations; read on 6 December
2026 at `https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/`): a release is at most
64 MiB, so a thousand device updates a month fit many times over. Past the free terabyte,
transfer out from Australian edges is US$0.114 a GB. S3 storage in Sydney is about US$0.025
a GB-month, so a hundred releases, earlier versions included, are cents; so are the bucket
requests CloudFront makes on a cache miss. The spend is not capped: the host is public and
needs no token, so anyone can download a 64 MiB release over and over (the free terabyte
is about 16,000 of them), and past it every GB is billed. The budget of `account.yml` only
e-mails. A cap would be an AWS WAF web ACL on the distribution with a rate-based rule per
address (about US$6 a month and a charge per million requests); it is not built
(section 7).

They are separate stacks because they live and die separately. The user pool must never
be deleted with a server; the database may have to be removed again (section 5); the
delivery stack cannot exist yet.

**Where this differs from the plan.** Container logs go to CloudWatch Logs, not to files
on the server: at this volume it costs cents and the logs survive the server. The disk is
two disks, 16 GB for the system and 30 GB for data, so the server can be replaced without
losing data. The account's CloudTrail trail and budget warning are in `account.yml`. DNS records
are only created when the domain's zone is in Route 53 in this account, which it is not.

## 3. Creating the stacks

In Sydney, in this order. For every stack:

- Add the tags `project` = `tinnox-cms` and `environment` = `test`. Stack tags are copied to
  every resource that takes tags; the plan relies on the first to tell the CMS's
  resources and costs from the other system's.
- For the first creation choose **Stack failure options: Preserve successfully provisioned
  resources**. A failed stack then stops as it is, and what went wrong can be read
  before it is deleted.
- Turn on **stack termination protection** after the stack is complete, not in the wizard:
  a failed stack must be deleted before its name can be used again.

0. **Create the stacks from CloudShell, not from the console's wizard.** While role
   manager is on in this account (it is), the wizard's "Permissions" section creates an
   IAM role and attaches it to the stack; it offers an existing role or a new one, but
   not your own session. A role attached to a stack cannot be removed, and everyone who
   may update the stack can use it. CloudShell runs the stack as you. The wizard is
   still useful for one thing: uploading the template on its first page stores it in
   the bucket `cf-templates-…-ap-southeast-2` and shows its URL; then cancel the wizard.

   ```bash
   aws cloudformation create-stack --stack-name tinnox-cms-test --template-url https://s3.ap-southeast-2.amazonaws.com/cf-templates-…/…-environment.yml --capabilities CAPABILITY_IAM --disable-rollback --tags Key=project,Value=tinnox-cms Key=environment,Value=test --parameters ParameterKey=ImageId,ParameterValue=ami-…
   ```

   `--disable-rollback` is the wizard's "Preserve successfully provisioned resources".
   Afterwards the stack's "IAM role" must be empty (`RoleARN` in `describe-stacks`).

1. **`environment.yml`** as `tinnox-cms-test`. It creates an IAM role, hence
   `--capabilities CAPABILITY_IAM`.
   - `ImageId`: the current Amazon Linux 2023 arm64 image. In the console: Systems Manager,
     Parameter Store, Public parameters, service `ami-amazon-linux-latest`, parameter
     `al2023-ami-kernel-default-arm64`; copy its value (`ami-…`). An x86 image fails at
     once, because the instance types are arm64.
   - `HostedZoneId`: empty unless the domain's DNS is in Route 53 in this account.
   - Leave `DataVolumeAttached` true, `DataVolumeSnapshotId` empty and
     `TerminationProtection` false.
   - The stack waits up to 30 minutes for the server to report how its set-up ended. While
     it waits, the set-up can be watched in a Session Manager session:
     `sudo tail -f /var/log/tinnox-bootstrap.log`.
   - If it fails: read that log, then delete the stack. The server must be stopped first
     (EC2 console, Instance state, Stop), or the data disk may refuse to detach.
   - `AlarmEmail` receives upload alerts and, with a data key, snapshot and low-space alerts (sections 6 and 10).
   - `DataKeyArn`: empty for `test`, which the template enforces. For any other
     environment, the `DataKeyArn` output of its data key stack, which is created first
     ("The data key" below); `AlarmEmail` is then required.
   - When it is complete: update the stack with `TerminationProtection` true and every other parameter at `UsePreviousValue=true`.
2. **DNS**, if `HostedZoneId` was empty: three A records, `app.test.tinnox-one.com.au`,
   `player.test.tinnox-one.com.au` and `map.test.tinnox-one.com.au` (the public map page,
   `MapHostName`; docs/wayfinding-plan.md section 6.6), to the `ServerPublicIp` output. Optionally a CAA record
   `0 issue "letsencrypt.org"` on each. Caddy can only get certificates once these resolve.
3. **`database.yml`** as `tinnox-cms-test-database`. `EnvironmentStackName` is the name
   from step 1; a wrong name fails at once ("No export named …"). About 10 minutes.
   `DataKeyArn` as in step 1: empty for `test`, the same key as the environment stack for
   any other environment.
4. **`identity.yml`** as `tinnox-cms-test-identity`. `DomainPrefix` must be unused by any
   AWS customer in the Region. If the stack fails on the domain, update the failed stack
   with another prefix; do not delete and re-create it, which would leave an empty user
   pool behind each time.
5. **`delivery.yml`** as `tinnox-cms-delivery`. First create the
   GitHub deployment environment `test`, limited to the main branch and with required
   reviewers: GitHub creates a missing environment, unprotected, for the first job that
   names it. It needs `--capabilities CAPABILITY_IAM`, as step 1 does.

6. **`account.yml`** as `tinnox-account`, once for the account. It needs no
   `--capabilities`, and two parameters: `MonthlyLimitUsd` and `AlertEmail`. It is not
   tagged `project` = `tinnox-cms`: it covers the other system too, and that tag is what
   tells the CMS's costs apart. Before creating it, check that no trail already covers
   the account (`aws cloudtrail describe-trails --include-shadow-trails`): a second copy
   of management events is charged. If the creation fails, update the failed stack
   rather than delete it, or an empty bucket stays behind each time.

### The release file host (`release-files.yml`)

The Linux device player downloads its releases and key sets from a static https host with
no token (`docs/linux-player-update-design.md`, U4 and section 9). The host name is written
into every signed release (`--file-host`) and into the image (`TINNOX_FILE_HOST`,
`infra/player-image/README.md` 19.1), so it is chosen once per environment and never moved.
One stack per environment; for the test site, as below. The stack creates no upload role:
uploads are made with a person's own AWS session. The signing workflow's role (board card
CMS-68) only signs and cannot upload.

**How it answers.** HTTPS only (an `http://` request gets 403, never a redirect, which the
device would refuse anyway), TLS 1.2 at least, GET and HEAD only, nothing forwarded but the
path, no compression (the device asks for `identity` and refuses any other encoding,
because its `Range` and its hash count the file's own bytes). A missing file answers 404,
not 403: CloudFront may list the bucket for that reason. The device takes a 404 or 410 for
a release's own `release.json` at the end of a trial as a definite "not held here", which
fails the trial, and a 403 as saying nothing, which only defers it (design 13.1); a host
that answered 403 for every missing file would blur the two. A request for the root, any
path ending in `/` and any path with a segment that starts with a dot (`/..`, a stray
`.DS_Store`) gets 404 from a CloudFront function, so the bucket is never listed. Error
answers are kept at the edge for about 10 seconds. The price class is `PriceClass_All`, the only one with edge locations in
Australia. The template's comments give each reason in full.

**Files never change.** The publish tool refuses other bytes at a path the bucket holds,
the upload below skips any path that exists, and a read-back shows the bucket holds what
was published. Nothing in the bucket itself refuses an overwrite. A fix is a new sequence; a key set is a
new version (the tool refuses a gap). The one file that may be replaced is a `release.json`
signed again after a key rotation, whose manifest line stays the same: upload it on its own
and invalidate its path (step 4). It reaches a device that does not hold that release. On an image with CMS-298 it also reaches a device in repair mode whose copy of that release has a revoked key (`infra/player-image/trust/README.md`). So the edge may keep files as long as it likes (a day,
by the managed cache policy). The bucket keeps every earlier version, so a file
overwritten or deleted by mistake can be put back from the S3 console (Show versions).

1. **The certificate, in us-east-1.** CloudFront takes certificates from N. Virginia only.
   In the ACM console, switch the Region to US East (N. Virginia), Request, a public
   certificate for `player-releases.test.tinnox-one.com.au`, DNS validation, and the tags
   `project` = `tinnox-cms`, `environment` = `test`. ACM shows one CNAME (a name starting
   `_` and a value ending `.acm-validations.aws.`): add it at the domain's DNS provider (the
   domain is not in Route 53 in this account) and keep it, because ACM renews the
   certificate through it. If the domain has CAA records, one must allow `amazon.com`
   first. Wait until the status is "Issued" and copy the ARN
   (`arn:aws:acm:us-east-1:…:certificate/…`). If the request is refused, the
   organisation's region policy (section 1) does not exempt ACM in us-east-1; it then
   needs that exemption, which changes it for every account.
2. **The stack, in Sydney**, from CloudShell as in step 0 of this section, as
   `tinnox-cms-test-release-files`. It creates no IAM resource, so no `--capabilities`:

   ```bash
   aws cloudformation create-stack --stack-name tinnox-cms-test-release-files --template-url https://s3.ap-southeast-2.amazonaws.com/cf-templates-…/…-release-files.yml --tags Key=project,Value=tinnox-cms Key=environment,Value=test --parameters ParameterKey=CertificateArn,ParameterValue=arn:aws:acm:us-east-1:…:certificate/…
   ```

   Unlike the other stacks, this one is created without `--disable-rollback`: a failed
   first creation is rolled back, which also removes the new, empty bucket
   (`RetainExceptOnCreate`), and the stack's events still name the cause. A failed stack
   kept with `--disable-rollback` and then deleted would leave an empty bucket each time.
   `EnvironmentName` (`test`) and `HostName` (`player-releases.test.tinnox-one.com.au`)
   keep their defaults. The distribution takes some minutes. Then turn on termination
   protection, and read the outputs: `BucketName`, `DistributionDomainName`,
   `DistributionId`, `FileHost`.
3. **DNS.** At the domain's DNS provider, a CNAME from
   `player-releases.test.tinnox-one.com.au` to the `DistributionDomainName` output
   (`d….cloudfront.net`). Until it resolves the host name answers nothing.
4. **Publishing a release or a key set**, from a machine with the checkout, the signed
   files and the AWS CLI. First check that `aws s3 cp help` lists `--no-overwrite` (a
   recent AWS CLI version 2; CloudShell's copy is unverified). If it does not, update the
   CLI: there is no upload without it. Each publish starts from a new, empty directory:

   ```bash
   b=<BucketName>; p=player-device-linux; n=<sequence>; v=<key set version>
   d=$(mktemp -d); c=$(mktemp -d)
   aws s3 cp "s3://$b/$p/$n/" "$d/$p/$n/" --recursive
   aws s3 cp "s3://$b/$p/" "$d/$p/" --recursive --exclude '*' --include "keyset-$v"
   npm run player-release -- publish --base "$d" --tree <signed tree> [--keyset <key set file>]
   aws s3 cp "$d/$p/$n/" "s3://$b/$p/$n/" --recursive --no-overwrite --exclude '.*' --exclude '*/.*'
   aws s3 cp "$d/$p/keyset-$v" "s3://$b/$p/keyset-$v" --no-overwrite
   aws s3 cp "s3://$b/$p/$n/" "$c/$n/" --recursive && diff -r "$d/$p/$n" "$c/$n"
   aws s3 cp "s3://$b/$p/keyset-$v" - | cmp - "$d/$p/keyset-$v"
   ```

   The lines with `$n` are for a release, the lines with `$v` for a key set; leave out
   the ones that do not apply. The first two copy the bucket's own copy of exactly the
   paths this publish writes into the empty directory (nothing, if they are new), so the
   publish tool compares against the bucket and refuses a sequence or a key set version
   that is published with other bytes. The uploads send only that release's directory and
   that key set, skip any path the bucket holds (`--no-overwrite`), and never send a dot
   file (a `.DS_Store`, or a temporary file the tool left when it was stopped). The last
   two read the bucket back and must print nothing; anything they name was not uploaded.
   Never `--delete`, and never `aws s3 sync` towards the bucket: it overwrites a file whose
   size or time differs. The upload's order is not fixed, so name a release to devices
   only after the commands have ended. A device that asked for a path before it existed
   may see the 404 for about 10 seconds more (CloudFront keeps error answers that long by
   default).

   A `release.json` signed again after a key rotation is the one file the check names on
   purpose: `publish` replaces it in `$d` when its manifest line is the same as the
   bucket's, and `--no-overwrite` leaves the bucket's. Upload it on its own, then drop the
   cached copy, and run the check again:

   ```bash
   aws s3 cp "$d/$p/$n/release.json" "s3://$b/$p/$n/release.json"
   aws cloudfront create-invalidation --distribution-id <DistributionId> --paths "/$p/$n/release.json"
   ```

5. **Checks**, after the first release is published (`<sha256>` is the name of one of the
   release's files):

   ```bash
   h=https://player-releases.test.tinnox-one.com.au
   curl -sSI "$h/$p/$n/release.json"
   curl -sS -o /dev/null -D - -H 'Range: bytes=0-99' "$h/$p/$n/<sha256>"
   curl -sSI "http://player-releases.test.tinnox-one.com.au/$p/$n/release.json"
   curl -sSI "https://$b.s3.ap-southeast-2.amazonaws.com/$p/$n/release.json"
   for u in "/$p/999999/release.json" / // /%2F '/?list-type=2' /. /.. "/$p/.." "/$p/$n/.."; do
     curl -sS --path-as-is -o /dev/null -w "%{http_code} $u\n" "$h$u"
   done
   ```

   Expected: 200 with no `content-encoding`; 206 with
   `content-range: bytes 0-99/<the file's size>`; 403 (http refused); 403 (the bucket is
   not public); and 404 for every path of the loop (a listing would be a 200), except
   `/..`, which CloudFront refuses with 400 before the function runs (no listing either).
   Seen so on 6 December 2026 for the test host, with release 2: every line as expected,
   `content-range: bytes 0-99/1041308`, a downloaded file's SHA-256 equal to its name, and
   no `content-encoding` with `Accept-Encoding: gzip, br`.
6. **The host name in the builds.** The `FileHost` output
   (`https://player-releases.test.tinnox-one.com.au`) is the file host to give every build
   for this environment: `--file-host` of `npm run player-release -- build`,
   `TINNOX_FILE_HOST` of a bench image build, and the variable `PLAYER_IMAGE_FILE_HOST` of
   the GitHub deployment environment `player-image-release`, which a tag's image build
   reads (`infra/player-image/README.md` 19.1).

**For production** (board card CMS-79) the host is `player-releases.tinnox-one.com.au` and the
stack `tinnox-cms-production-release-files`. The steps are the ones above, run from the
checkout on a Mac after `aws login --profile tinnox`: the CLI runs the stack as you, as
CloudShell does, and the template is small enough to go with the call. The certificate:

```bash
export AWS_PROFILE=tinnox; h=player-releases.tinnox-one.com.au
cert=$(aws acm request-certificate --region us-east-1 --domain-name "$h" --validation-method DNS --key-algorithm EC_prime256v1 --tags Key=project,Value=tinnox-cms Key=environment,Value=production --query CertificateArn --output text)
aws acm describe-certificate --region us-east-1 --certificate-arn "$cert" --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
```

If the last line prints `null`, run that line again, not the request. Add the CNAME it
prints at the DNS provider; GoDaddy takes the name without the domain
(`_….player-releases`). Then the stack. The first wait gives up after about 5 minutes and
stops the rest: run the block again until the certificate is issued.

```bash
s=tinnox-cms-production-release-files
aws acm wait certificate-validated --region us-east-1 --certificate-arn "$cert" &&
aws cloudformation create-stack --region ap-southeast-2 --stack-name "$s" --template-body file://infra/aws/release-files.yml --tags Key=project,Value=tinnox-cms Key=environment,Value=production --parameters ParameterKey=EnvironmentName,ParameterValue=production ParameterKey=HostName,ParameterValue="$h" ParameterKey=CertificateArn,ParameterValue="$cert" &&
aws cloudformation wait stack-create-complete --region ap-southeast-2 --stack-name "$s" &&
aws cloudformation update-termination-protection --region ap-southeast-2 --stack-name "$s" --enable-termination-protection &&
aws cloudformation describe-stacks --region ap-southeast-2 --stack-name "$s" --query 'Stacks[0].{Role:RoleARN,Outputs:Outputs[].[OutputKey,OutputValue]}'
```

`Role` must be `null`. Add the CNAME from the host name (`player-releases` at GoDaddy) to
`DistributionDomainName`, and publish the committed key set, with `BucketName`:

```bash
b=<BucketName>; p=player-device-linux; v=1; d=$(mktemp -d)
aws s3 cp "s3://$b/$p/" "$d/$p/" --recursive --exclude '*' --include "keyset-$v" --region ap-southeast-2
npm run player-release -- publish --base "$d" --keyset infra/player-image/trust/keyset.json
aws s3 cp "$d/$p/keyset-$v" "s3://$b/$p/keyset-$v" --no-overwrite --region ap-southeast-2
aws s3 cp "s3://$b/$p/keyset-$v" - --region ap-southeast-2 | cmp - infra/player-image/trust/keyset.json
```

### The production release key (`release-signing.yml`)

Written on 9 December 2026 (board card CMS-68). **Created the same day** from CloudShell as
`tinnox-cms-production-release-signing`, from the template of pull request 133, with no role
attached to the stack, and termination protection on (what it showed is below the steps).
The GitHub environment `player-release-signing` was created the same day with `gh api`, as
step 1 says (main only; the owner as required reviewer, who may approve his own run;
administrators may not bypass), with its two variables of step 3. The repository's two
variables of step 3 were set on 26 December 2026, and the same day the production file host
was created, key set 1 published there and the first signing run made, as a rehearsal
(what it showed is below the steps). The production releases of
the Linux device player are signed with an Ed25519 key that never leaves KMS
(`docs/linux-player-update-design.md` section 16), by the job of
`.github/workflows/player-release.yml` and nothing else. The test site's release key stays
a key file (U6). The roots that sign key sets are not here (U2, CMS-64). The key costs about
US$1 a month, like the secrets key; a few `Sign` calls per release cost fractions of a cent
(not read from a price list on the day: confirm in the KMS pricing page).

1. **The GitHub environment, first.** In the repository's settings, Environments, create
   `player-release-signing`: deployment branches `main` only, the owner as required
   reviewer, and "Allow administrators to bypass" off (as `player-image-release`, CMS-48).
   It must exist with these before the stack: GitHub creates a missing environment,
   unprotected, for the first job that names it, and the role trusts whatever job names it.
2. **The stack, in Sydney**, from CloudShell as in step 0 of this section, as
   `tinnox-cms-production-release-signing`. It creates a role, so `--capabilities
   CAPABILITY_IAM`. `GitHubProviderArn` is the identity provider `delivery.yml` created (IAM,
   Identity providers; an account holds one):

   ```bash
   aws cloudformation create-stack --stack-name tinnox-cms-production-release-signing --template-url https://s3.ap-southeast-2.amazonaws.com/cf-templates-…/…-release-signing.yml --capabilities CAPABILITY_IAM --tags Key=project,Value=tinnox-cms Key=environment,Value=production --parameters ParameterKey=GitHubProviderArn,ParameterValue=arn:aws:iam::…:oidc-provider/token.actions.githubusercontent.com
   ```

   If the creation fails with `MalformedPolicyDocumentException` naming the role, KMS did not
   see the new role yet: the rollback removes what was made, and creating the stack again
   usually passes. Created without `--disable-rollback`, like the file host: if Sydney refuses the key spec
   `ECC_NIST_EDWARDS25519`, the stack's events say so and the rollback removes what it made
   (the key is kept only once a creation has succeeded, `RetainExceptOnCreate`). Then
   turn on termination protection and read the outputs `ReleaseKeyArn`,
   `ReleaseKeyAliasArn` and `SigningRoleArn`.
3. **The variables.** Of the environment `player-release-signing`:
   `PLAYER_RELEASE_KMS_KEY` (`ReleaseKeyArn`) and `PLAYER_RELEASE_SIGNING_ROLE`
   (`SigningRoleArn`). Of the repository, because the build job names no environment:
   `PLAYER_RELEASE_API_ORIGIN` (`https://app.tinnox-one.com.au`) and
   `PLAYER_RELEASE_FILE_HOST` (`https://player-releases.tinnox-one.com.au`, the production
   file host above). None is a secret.
4. **The key set.** From the checkout, with an AWS session that may read the key (an
   administrator of the account): `npm run player-release -- kms-key --kms-key
   <ReleaseKeyAliasArn>` prints the public key and key id. Put that public key in a key
   set's spec with the production API's origin as its only environment, a range of
   sequences that starts above every other key's, and sign the set with the roots, offline
   (`infra/player-image/trust/README.md`). Publish the set to the production file host.
   **Done on 19 December 2026**, except the publishing: `kms-key` printed key id
   `5c8ef53280076e70`, the one seen on 9 December, and `infra/player-image/trust/keyset.json`
   is version 1, signed by two of the YubiKey roots, naming this key for
   `https://app.tinnox-one.com.au` only, sequences 1000000 to 1999999. Publish it as
   `keyset-1` once the production file host exists; the run of step 5 then takes key set
   version 1 and a sequence in that range.
5. **The first signing run.** Actions, Player release, Run workflow on `main`, with the
   sequence, the oldest sequence devices may go back to, and the key set's version. The
   run refuses a commit whose code has not passed CI, builds with no credential, then waits
   for your approval at the environment. Approve it within a day: the unsigned tree is kept no
   longer, and a later approval fails before anything is signed (start a new run, with the
   same sequence). It then signs through KMS and keeps the
   signed tree as the artifact `player-release-signed` for 7 days. Publish it as step 4 of the file host
   above. A refusal of the tool prints the AWS error code only. The rehearsal (CMS-79) was
   this same run with sequence 1000000, its signed tree checked and not published. The
   workflow takes only the committed roots and the key set on the production file host, so
   what it signed is a real production release: its sequence is spent, and the first
   published release takes a higher one.

**Seen on 9 December 2026**, from CloudShell as the account's administrator, after the
stack completed: the stack's `RoleARN` is empty and termination protection is on; the key
is `ECC_NIST_EDWARDS25519` for `SIGN_VERIFY` with `ED25519_SHA_512` (and
`ED25519_PH_SHA_512`, which the key's policy allows nobody), so Sydney offers it; its key
id is `5c8ef53280076e70`, the same by the CLI and by the device's `keyIdOf`; and
`aws kms sign` with `ED25519_SHA_512` over a `RAW` message, as that administrator, was
refused with `AccessDeniedException`, so the key's Deny holds for an administrator who has
not changed the policy.

**Seen on 26 December 2026** (board card CMS-79). The production file host: the stack's
`RoleARN` is empty and termination protection is on; `keyset-1` is served byte for byte as
committed; `http://` and the bucket's own address answer 403; and the listing paths and a
key set that is not there answer 404 (`/..` answers 400). The rehearsal, sequence 1000000
from `main` at `3191a191`: the run waited for the approval, took the role, and KMS signed.
Read from the artifact on a Mac: the signature is plain Ed25519 (64 bytes) and verifies
with the public key KMS gives, by Node's own crypto; the device's own check
(`checkReleaseTree`), under the committed roots and the key set the host serves, accepts
the tree, and refuses it unsigned, with a file or the manifest changed, or for another
environment. Nothing was published. Not seen: a device installing a release this key
signed, and AWS refusing the role another algorithm or message type.

What holds, and what does not:

- `kms:Sign` is denied to every principal but the role by the key's own policy, and the
  role may sign only plain Ed25519 over the raw message. The account's administrators keep
  the key's administration, as every KMS key needs, so an administrator can change the
  key's policy, or the role's trust, and then sign, and can disable the key or schedule its
  deletion: CloudTrail records each, and nothing alerts on any (RES-121, accepted by Michael on 9
  December 2026).
- The role trusts a GitHub subject that proves the repository and the environment, not the
  branch or the event; the environment's branch rule and reviewer, set in GitHub, do the
  rest. AWS cannot tell which workflow file asked, so no other workflow may name the
  environment or the role (`scripts/player-release/workflow.test.ts`).
- The stack keeps the key when the stack is deleted or the key replaced, because the key
  set names its public half: a lost key means a new key set signed by the roots before
  another release can install. To retire it for good, schedule its deletion in the KMS
  console (30 days) once no device's key set needs a release it signs.

### The data key (`data-key.yml`)

Written on 29 December 2026 (board card CMS-192). **Not created yet. Nothing in this
section has run in AWS**: the templates were read by `cfn-lint` and by the tests of
`scripts/lib/data-key.test.ts` only, and the owner's checks at the end of this section are
open. Each statement about AWS below names the page of AWS's documentation it was read
from, on 29 December 2026; "not verified" marks what that documentation does not say.

One stack per environment makes one key of our own, for four things: the database with its
backups and snapshots, the data disk with its nightly snapshots, the server's system disk
(which holds the API's settings file and the swap file), and the Secrets Manager secret
with the database's master password. It is a key apart from the one for the secrets
(`SecretsKey` of `environment.yml`). It is an ordinary key of one Region; Melbourne gets a
key of its own when backup copies start, and nothing is built for that. KMS makes new key
material once a year; the key and its ARN stay the same and KMS keeps the old material, so
what was encrypted before stays readable
(`https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html`).

**The test environment has no data key and never gets one.** Its database and disks stay
under the account's own keys. The key of an existing database cannot be changed
(`https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html`), and
CloudFormation cannot change the key of an existing disk: for the data disk the update is
not supported, and for the system disk it replaces the server
(`https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ec2-volume.html`,
`https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-ec2-instance-ebs.html`).
So `environment.yml` and `database.yml` refuse a `DataKeyArn` for the environment `test`,
and refuse every other environment without one. With `DataKeyArn` empty, each of the four
properties and the snapshot role's policy are left out of the template altogether, and the
alarms for the nightly snapshot and low database space are omitted. The two test stacks
therefore resolve to what they are today.

**`DataKeyArn` is never changed, added or left out on an existing stack**, in
`environment.yml` and in `database.yml` alike. A parameter that an update does not name
takes the template's default
(`https://docs.aws.amazon.com/AWSCloudFormation/latest/APIReference/API_Parameter.html`),
which here is empty: for a stack with a key, leaving it out is a change of key. So every
update of such a stack names **every** parameter of the stack, each as
`ParameterKey=…,UsePreviousValue=true` but the one being changed, and `DataKeyArn` always
so. The rule stops the two mistakes it can see, a key on `test` and no key anywhere else.
It does not help when `EnvironmentName` is left out too: that also goes back to its
default, `test`, for which an empty key is right. And it cannot see another key in place of
the right one. So make a change set first and read it, as for the upload alarm (section 6);
if it replaces or changes `Database`, `Server` or `DataVolume`, do not run it. For the
database stack, with one parameter changed:

```bash
aws cloudformation create-change-set --stack-name tinnox-cms-production-database --change-set-name bigger-disk --use-previous-template --parameters ParameterKey=EnvironmentName,UsePreviousValue=true ParameterKey=EnvironmentStackName,UsePreviousValue=true ParameterKey=InstanceClass,UsePreviousValue=true ParameterKey=StorageGiB,ParameterValue=… ParameterKey=MaxStorageGiB,UsePreviousValue=true ParameterKey=MultiAZ,UsePreviousValue=true ParameterKey=BackupRetentionDays,UsePreviousValue=true ParameterKey=DeletionProtection,UsePreviousValue=true ParameterKey=DataKeyArn,UsePreviousValue=true
```

**The order**, for an environment that gets a key:

1. **`account.yml` exists in the account this environment is created in**, and its trail is
   logging (`aws cloudtrail get-trail-status --name <the trail>`: `IsLogging` true). The
   account of the test environment has it since 26 November. A new account for production
   (deployment plan, section 9) has none until it is created there. The alert below is made of what
   the account's trail records: EventBridge gets a call from CloudTrail only while a trail
   is logging, so without the trail the alert never fires
   (`https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-service-event-cloudtrail.html`).
2. **The stack, in Sydney**, from CloudShell as in step 0 of this section, as
   `tinnox-cms-<environment>-data-key`. It creates no IAM resource, so no
   `--capabilities`, and it is created without `--disable-rollback`, like the file host:
   a failed first creation is rolled back, which also removes the new key
   (`RetainExceptOnCreate`). `EnvironmentName` is the environment's name and has no
   default; `AlertEmail` is required.

   ```bash
   aws cloudformation create-stack --stack-name tinnox-cms-production-data-key --template-url https://s3.ap-southeast-2.amazonaws.com/cf-templates-…/…-data-key.yml --tags Key=project,Value=tinnox-cms Key=environment,Value=production --parameters ParameterKey=EnvironmentName,ParameterValue=production ParameterKey=AlertEmail,ParameterValue=…
   ```

   Then turn on termination protection and read the output `DataKeyArn`.
3. **Confirm the address, before anything uses the key.** AWS sends a link to `AlertEmail`
   and nothing else until the address is confirmed. Do not open the link: every alert
   carries an unsubscribe link, and after a confirmation by link anyone who holds the mail
   can use it to switch the alert off without signing in. Copy the link, take the value of
   `Token` out of it, and confirm from CloudShell, so that unsubscribing takes a sign-in to
   AWS (`https://docs.aws.amazon.com/sns/latest/api/API_ConfirmSubscription.html`):

   ```bash
   aws sns confirm-subscription --topic-arn … --token … --authenticate-on-unsubscribe true
   ```

   If the 48 hours have passed, make the subscription again by hand (SNS console, the
   topic, Create subscription, Email, the same address) and confirm that one. The rest
   of the step holds either way: a subscription not confirmed within 48 hours is
   deleted (`https://docs.aws.amazon.com/sns/latest/dg/sns-email-notifications.html`). In the SNS
   console, Subscriptions, the subscription of the topic `tinnox-cms-<environment>-data-key`
   must show "Confirmed". An alert to an address that was never confirmed reaches nobody.
4. **The checks on a throwaway key** (the list at the end of this section), in the same
   account and Region.
5. **`environment.yml`, then `database.yml`**, as steps 1 and 3 of this section, each with
   `DataKeyArn` set to the output of step 2, and `environment.yml` with `AlarmEmail`. The
   person who creates the database stack must be allowed `kms:DescribeKey`, `kms:Decrypt`,
   `kms:GenerateDataKey` and `kms:CreateGrant` on the key
   (`https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html`); an
   administrator of the account is, through IAM. `bootstrap.sh` reads the master password
   as the person who runs it, which with a key of our own also takes `kms:Decrypt` on it
   (`https://docs.aws.amazon.com/secretsmanager/latest/userguide/security-encryption.html`).
6. **The checks after creation** (the same list).

**What it costs.** US$1 a month, US$2 after the first yearly rotation, US$3 after the
second and no more after that; a key that waits for its deletion costs nothing
(`https://aws.amazon.com/kms/pricing/`). The requests that EBS, RDS and Secrets Manager
make to the key, the rule and the e-mails were not priced: not verified, expected to be
cents.

**The key's policy** has two statements and no more. The first is the one `SecretsKey`
has: the account administers the key, and IAM policies decide who may use it
(`https://docs.aws.amazon.com/kms/latest/developerguide/key-policy-default.html`). The
second refuses everyone a `kms:ScheduleKeyDeletion` whose waiting period is under 30 days,
with the condition key AWS gives for it
(`https://docs.aws.amazon.com/kms/latest/developerguide/conditions-kms.html#conditions-kms-schedule-key-deletion-pending-window-in-days`).
KMS takes 7 to 30 days and waits 30 when a request names none
(`https://docs.aws.amazon.com/kms/latest/APIReference/API_ScheduleKeyDeletion.html`).
Whether the condition key is present in a request that names no period is not verified;
such a request waits 30 days either way. The template never turns off the check that keeps
a policy from locking the account out of its own key.

**The alert.** An EventBridge rule takes three calls on this key out of what CloudTrail
records, `DisableKey`, `ScheduleKeyDeletion` and `PutKeyPolicy`, and hands each to an SNS
topic of the stack's own, which mails `AlertEmail`. The calls do not name the key in the
same place: the request holds what the caller typed, the key's id or its ARN, and the
answer is empty for `PutKeyPolicy`
(`https://docs.aws.amazon.com/kms/latest/developerguide/ct-put-key-policy.html`). The rule
takes a call that names the key in its request, in either form, or in the list of
resources CloudTrail adds. The test runs that pattern against AWS's three sample entries;
what EventBridge itself makes of the pattern is one of the owner's checks. The topic is
not encrypted with a key of ours, so that the alert still arrives when the key is what is
broken. Its policy lets the rule publish and refuses every person and role
(`https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-use-resource-based.html#eb-sns-permissions`,
`https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html#condition-keys-principalisawsservice`).
The e-mail is the recorded call as JSON: `eventName` is what was done, `userIdentity` who
did it. The rule does not look at whether the call succeeded; whether a call that AWS
refused mails too, and how long after a call the e-mail arrives, is not verified. An
update of the data key stack that changes the key's policy raises the alert too:
CloudFormation then calls `PutKeyPolicy` itself.

**When the alert arrives**, act at once and in this order. A key that is disabled or
waits for deletion can be used for nothing from that moment
(`https://docs.aws.amazon.com/kms/latest/developerguide/unusable-kms-keys.html`), and how
long the database and the server then keep running is not something to count on.

1. Read `eventName` in the e-mail. For `ScheduleKeyDeletion`, cancel the deletion: KMS
   console, the key, Key actions, Cancel key deletion, or
   `aws kms cancel-key-deletion --key-id <DataKeyArn>`.
2. Enable the key, after a `DisableKey` and after a cancelled deletion alike: cancelling
   alone leaves the key disabled
   (`https://docs.aws.amazon.com/kms/latest/APIReference/API_CancelKeyDeletion.html`). KMS
   console, Key actions, Enable, or `aws kms enable-key --key-id <DataKeyArn>`.
3. Look at the database in the RDS console. **There are seven days, not thirty.** With
   backups on, RDS stops the database 2 hours after it notices that the key is gone, and it
   can be started again for seven days only; after that it must be restored. A database
   with a read replica gets no such days. If RDS has stopped it (status
   `inaccessible-encryption-credentials-recoverable`), start it, which works only once the
   key is enabled: `aws rds start-db-instance --db-instance-identifier tinnox-cms-<environment>`.
   In the status `inaccessible-encryption-credentials` it cannot be started any more and
   is restored from a backup or from the final snapshot RDS then takes ("Restoring the
   database", section 6), which also needs the key enabled
   (`https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html`).
4. **Do not stop or replace the server, and do not detach its data disk, until the key is
   enabled again.** A running server goes on working, because the host keeps each disk's
   own key while the disk is attached; a disk that was detached cannot be attached again
   without the KMS key
   (`https://docs.aws.amazon.com/kms/latest/developerguide/unusable-kms-keys.html`).
   Whether a stop and start alone, or the weekly update's restart, needs the key is not
   verified: leave the server as it is.
5. For `PutKeyPolicy`, read the key's policy in the KMS console. If it is not the two
   statements of `data-key.yml`, put them back there (Key policy, Edit), which raises the
   alert once more.
6. Then find out who did it and why: `userIdentity` in the e-mail, and CloudTrail's event
   history for what else that identity did.

While the key cannot be used, every request to it fails. So expect the nightly snapshot
to fail, the master password to be unreadable and unchanged by RDS, and a new server or
disk to be refused.

**What the key does not do** is in section 7.

**Checks for the owner in AWS. Not yet done (29 December 2026).** None of them can be run
from this repository. Tick each here, with the date and what was seen, when it is done.

- [ ] **Before any update of the two test stacks with these templates**: a change set for
      `tinnox-cms-test` and one for `tinnox-cms-test-database`, made as for the upload alarm
      (section 6), with `DataKeyArn` left out: these stacks do not have the parameter yet,
      and its default is the empty value they must keep. The change sets must show no
      change to `Server`, `DataVolume`, `DataVolumeAttachment`, `SnapshotRole` or
      `Database`. If one of the five is listed, do not run the change set, and report it.
- [ ] **On a throwaway key with the same policy, never on the real one**: a second stack
      from the same template, for example `tinnox-cms-keycheck-data-key` with
      `EnvironmentName` `keycheck`, its address confirmed as in step 3. Then, each as the
      account's administrator:
  - `aws kms schedule-key-deletion --key-id … --pending-window-in-days 7` is refused
    (`AccessDeniedException`).
  - `aws kms disable-key --key-id …` with the key's id is followed by an e-mail. Enable the
    key again, repeat it with the key's ARN, which must mail too, and enable it again.
  - `aws kms get-key-policy --key-id … --policy-name default --query Policy --output text > policy.json`,
    then `aws kms put-key-policy --key-id … --policy-name default --policy file://policy.json`,
    which changes nothing, is followed by an e-mail.
  - `aws sns publish --topic-arn … --message test` is refused.
  - Last, because the key cannot be used after it:
    `aws kms schedule-key-deletion --key-id … --pending-window-in-days 30` is accepted and
    followed by an e-mail.
  - Note whether the refused deletion of the first line mailed as well.

  Leave the throwaway key waiting for its deletion and delete its stack: the stack keeps
  the key, which is then deleted when the 30 days are over.
- [ ] **After the environment's stacks are created**: the key shown for both volumes of
      the server (EC2 console, Volumes, "KMS key ID"), for the database (RDS console, the
      instance, Configuration, "AWS KMS key") and for the master password's secret
      (Secrets Manager, the secret of the `MasterUserSecretArn` output, "Encryption key")
      is the data key, not `aws/ebs`, `aws/rds` or `aws/secretsmanager`.
- [ ] **Before the first customer**: one nightly snapshot of the data disk has completed
      under the key (EC2 console, Snapshots, after 16:30 UTC: status "Completed", the
      data key as its KMS key), and the alarm `tinnox-cms-<environment>-snapshot-failed`
      mails `AlarmEmail` when it is set off by hand (as step 3 of "The upload alarm",
      with this alarm's name; it mails once, not twice). The alarm
      `tinnox-cms-<environment>-snapshot-missing`, which is on from the stack's creation, has
      gone back to OK.

## 4. Before the first release, and what a release does

**`bootstrap.sh`**, once per environment, by a person in CloudShell with their own rights:

```bash
git clone https://github.com/tinnox-au/tinnox-cms.git && cd tinnox-cms && infra/aws/bootstrap.sh test
```

It creates the three database roles and the database `tinnox` (`rds-roles.sql`, the RDS
form of `infra/postgres/init/01-roles.sh`), and writes the settings below to Parameter
Store under `/tinnox-cms/test/`, the secrets as SecureString with the key
`alias/tinnox-cms-test-secrets`. It may be run again: it keeps every secret that exists,
and changes the database passwords only with `--rotate-database-passwords`, after which a
release is needed so the API reads its new one.

| Parameter | Kind | Value |
| --- | --- | --- |
| `api/DATABASE_URL` | secret | `postgresql://tinnox_app:…@<DatabaseHost>:5432/tinnox?sslmode=verify-full&sslrootcert=/etc/ssl/rds/ap-southeast-2-bundle.pem` |
| `api/SESSION_SECRET`, `api/MEDIA_URL_HMAC_SECRET`, `api/PAIRING_CLIENT_KEY_SECRET` | secret | 256 random bits each, made once |
| `api/OIDC_CLIENT_SECRET` | secret | the app client's secret, read from Cognito |
| `api/OIDC_ISSUER`, `api/OIDC_CLIENT_ID` | plain | the `Issuer` and `ClientId` outputs |
| `api/API_PUBLIC_ORIGIN`, `api/PORTAL_ORIGIN` | plain | the `PortalOrigin` output |
| `api/PLAYER_ORIGIN` | plain | the `PlayerOrigin` output |
| `api/MAP_ORIGIN` | plain | the `MapOrigin` output: the public map page's origin, which the API compares with a map open's `Origin` and builds link addresses on |
| `api/PLAYER_DEVICE_ORIGIN` | plain | optional, not written by the script: the Linux device player's loopback origin, `http://127.0.0.1:7421` (`docs/linux-player-build-plan.md`, section 2.5). Put it by hand, as a plain `String`, before a device is tried against this environment; without it `/player` accepts the `PlayerOrigin` alone |
| `api/PLAYER_UPDATE_ALERT_EMAILS` | plain | optional, not written by the script: the TINNOX staff addresses that get the Linux player update alert (`docs/linux-player-update-design.md`, section 14.4), comma separated with **no spaces** (the release refuses a space and fails). Without it no alert is recorded or mailed, and the API's log says that one waits; nothing is recorded until `api/SMTP_HOST` is set either (design 14.4) |
| `api/SMTP_HOST`, `api/SMTP_PORT`, `api/SMTP_SECURE`, `api/SMTP_USER`, `api/MAIL_FROM`, `api/MAIL_REPLY_TO` | plain | optional, not written by the script: the mail server, the sender's address and, when replies are read elsewhere, the address a reply goes to. In production only a host in `REVIEWED_SMTP_HOSTS`; with any other, a host without `api/MAIL_FROM`, or a user without a password the release is refused before it stops anything, and an API that is started some other way does not start. Required once the `STRIPE_` settings are set. Follow the go-live order in section 8.5 of `docs/security/operations-and-release-checklist.md` |
| `api/SMTP_PASSWORD` | secret | optional, not written by the script: together with `api/SMTP_USER`; a SecureString with the key `alias/tinnox-cms-test-secrets`, as the script's own secrets; only the characters the release can carry (letters, digits and `_ . : / @ ? & = % + , ~ -`) |
| `api/LICENCE_STAFF_EMAILS` | plain | optional, not written by the script: the TINNOX staff addresses for every licence e-mail to staff (`docs/licence-email-phase-design.md`, section 4.3) and for the three about a paid Stripe invoice that switched no licence on: refused, of a customer linked to no organisation, or without an offer id (`docs/licence-stripe-design.md`, sections 5.2 and 6.3), comma separated with **no spaces**, at most 20 addresses; takes effect at the next release. Without it the licence notice job sends nothing and only closes parked notices, in every AWS environment, test included, limited emergency messages and copied players are not e-mailed to staff, and nobody is told of such a payment. Required once the `STRIPE_` settings are set: without it, or without `api/SMTP_HOST`, the release is refused before it stops anything |
| `api/LICENCE_HOLDS_OFF` | plain | optional, not written by the script: `true` turns every holding screen off and holds back the `held` and `parked_held` e-mails (design section 6.9); `false`, the default, leaves holds on; the release refuses any other value before it stops the API. It takes a release, not a restart |
| `api/STRIPE_SECRET_KEY` | secret | optional, not written by the script: a key of Stripe with limited permissions, the right to read invoices (`invoice_read`) and no other (`docs/licence-stripe-design.md`, section 13, item 14); a SecureString with the key `alias/tinnox-cms-test-secrets`, as the script's own secrets. It comes together with `api/STRIPE_WEBHOOK_SECRET` and `api/STRIPE_MODE`: only some of the three, a key with full access (`sk_`) or a key of the other mode is refused by the release before it stops anything |
| `api/STRIPE_WEBHOOK_SECRET` | secret | optional, not written by the script: the signing secret of Stripe's webhook endpoint, `whsec_` and at least 24 more characters; a SecureString with the key `alias/tinnox-cms-test-secrets`, as the script's own secrets |
| `api/STRIPE_WEBHOOK_SECRET_NEXT` | secret | optional, not written by the script: the endpoint's next signing secret, only while the secret is rolled (design section 6.2); a SecureString with the key `alias/tinnox-cms-test-secrets`, as the script's own secrets |
| `api/STRIPE_MODE` | plain | optional, not written by the script: `test`, the mode of this environment's Stripe sandbox (design section 10.1). `live` is for real payments, and the API cannot refuse it here, because every image runs in production mode. Set the `STRIPE_` settings last, on the test server too: the release takes them only with a mail server and a staff list, and so only once e-mail is on. The order is in section 8.13 of `docs/security/operations-and-release-checklist.md` |
| `api/OIDC_REDIRECT_URI` | plain | `<PortalOrigin>/api/auth/callback` |
| `api/OIDC_POST_LOGOUT_REDIRECT_URI` | plain | `<PortalOrigin>/` |
| `api/OIDC_MFA_AMR_VALUES` | plain | `mfa`, until a real token has been read (section 5) |
| `migrator/DATABASE_MIGRATOR_URL` | secret | as the first row, with `tinnox_migrator` |

Every parameter directly under `api/` becomes a setting of the API at the next release,
under the parameter's last name. A value may contain letters, digits and
`_ . : / @ ? & = % + , ~ -` only; the release refuses anything else by name, because the
settings file would change it on the way. A value of more than one line is refused too, without
its name or its text. So are `api/API_HOST`, `api/API_PORT`, `api/MEDIA_ROOT`,
`api/MEDIA_JOBS_DIR` and `api/NODE_ENV`, which the image sets itself: remove the parameter. The
script's own secrets are hexadecimal.

How the script handles secrets: database passwords are made in CloudShell and go only
into the two connection strings; the database gets SCRAM verifiers, so no password is in
the SQL, the server's command history or the database's log. Parameter Store is the
truth: a new password is stored first, and every run sets the database's passwords to
what is stored, so a run that stops half way is repaired by running the script again.
The master password is copied to `/tinnox-cms/test/tmp/master-password` for the minutes
the server needs it and deleted again, also when the script fails. If the CloudShell
session itself dies, nothing deletes it: the script warns when it could not, and the
parameter is then deleted by hand. On the server the master password is a file in `/run`
(memory) for psql, never an environment variable.

**A release** is started from GitHub: Actions, Deploy, Run workflow, on `main`
(`.github/workflows/deploy.yml`). First its `ci-guard` job (`scripts/deploy-guard.ts`,
CMS-66) refuses the run unless the code has passed CI: it takes the newest commit on
`main`, at the commit being released, that changed more than `STATUS.md` (board pushes
skip CI); the commit being released may differ from it in `STATUS.md` only; and every run
of `ci.yml` (by path, not name) on `main` for that code, from a push or a run by hand in
this repository, must be finished with all four jobs green, and there must be at least
one. A missing, unfinished, skipped, cancelled or failed run refuses, naming the commit.
After a refusal for a missing run, run CI on `main` by hand (Actions, CI, Run workflow),
or re-run the failed jobs, then start Deploy again. Beside it, the job `release-sweep` stops the
commit's `release.sh` at every command it runs, on stand-ins for the server, and releases again
after each stop (`scripts/lib/release-sweep.test.ts`); a promise of this section that does not hold
there ends the run before the build. Then a reviewer of the deployment
environment `test` approves it. The job builds four images for the commit, and a fifth, the data fetcher's, once its repository exists (API, web, media worker and the release
image, which is the API's code with the migrations, `infra/deploy/compose.yml` and
`infra/deploy/release.sh`) with `infra/deploy/build-image.sh`, the command CI's shipped-image
job uses for the API, release and worker images it tests on arm64 (CMS-39), pushes them, and starts the release document
`tinnox-cms-test-release` on the server with the commit id. On the server, `release.sh`
of that commit pulls the images, writes the API's settings file, stops the API, runs the
migrations, starts everything, waits for `/readyz` and requires that the media worker can
confine its parsers. Before anything stops, the new API checks all of its settings as its own
start does and, when the Stripe settings are set, that a staff address and a mail server are
too: a wrong one ends the release with everything still running, and the output names the setting, never its value.
The check opens no connection and no file, so a database that does not answer, a wrong database password or a
missing certificate file still shows only when the new API starts.

Next, still before anything stops, the release image's migration runner checks the database and applies nothing
(`scripts/migrate.ts --check`). It refuses what a real run refuses before its first file: a connection or a role that is
not the migrator's, an applied migration that this commit lacks (an older commit than the database) or has changed, a
new one numbered too low, another run that holds the runner's lock, and, with no migration pending, a schema changed
outside the migrations. It also refuses when it has no answer within two minutes. The release then fails with the reason
in the output, and the API and the data fetcher run on. When the schema breaks an invariant and a migration is pending,
the check writes a `WARNING:` and passes, because that migration may be the repair; if it is not, it fails with the API
stopped. **It does not try the pending migrations**: one that fails on this database's rows, waits too long for a lock
or breaks a schema invariant still fails with the API stopped. A migration that could do so is rehearsed on a copy of
the data first, as section 8.1 of `docs/security/operations-and-release-checklist.md` asks for migration 0016.

**The check protects only a release whose own commit has it.** The server runs the `release.sh` of the commit being
released. One from before CMS-325, which is every commit whose last migration is below 0044, stops the API first; the
runner then refuses the database, and no API runs until a release that has every migration succeeds.

If a migration fails the API stays stopped until a release succeeds. The run of the migrations has no time limit of its
own: a database that takes the connection and never answers holds it, with the API stopped, until Systems Manager ends
the release after 25 minutes. A `TERM` or `HUP` between the stop of the API and the new API's first answer ends the
release with exit 143 once the command that is running has returned, and the output says whether an API container runs
then; the next release can start at once, and puts right what the stopped one left. One case is wrong for a moment: when
the stop also ends the `docker stop` of the API, Docker finishes it all the same, so the log can say `an API container
is running` up to 20 seconds before the API goes down. After `SIGKILL` or a power loss nothing is logged, and the next
release puts that right too; it refuses to go on while a migration of the killed one still runs. If only the worker's
check fails, the new release is live and the worker probably refuses every upload: the output says what did not hold.
Its output is in the workflow run and in `/var/log/tinnox-release.log`.
After `SIGKILL` or a power loss, a partial `/etc/tinnox/api.env.XXXXXX` containing API secrets can remain
on disk across restarts until a later release reaches the step that writes the API settings.

The GitHub deployment environment needs three variables, none of them secret:
`AWS_REGION` (`ap-southeast-2`), `AWS_DEPLOY_ROLE_ARN` (the `DeployRoleArn` output) and
`API_PUBLIC_ORIGIN` (the `PortalOrigin` output).

**The migrator's connection string** must never reach the API, which refuses to start with it
(`apps/api/src/config.ts`). Only the migration container (release image) gets it as a file in
`/run` (memory), once for the check and once for the migrations. `release.sh` removes the file when
the container ends or in its exit trap on failure.
After `SIGKILL`, the next release to reach the check or a server restart removes it. The string
stays out of the environment because Docker stores container environments on the data disk.
The server's role can read the whole path, `migrator/` included, because the migrations
run on the server; containers cannot use the server's role (metadata hop limit of 1).

The database's master password is not among the parameters. RDS keeps it in Secrets
Manager (`MasterUserSecretArn` output) and changes it every seven days. The server's role
cannot read it; anyone whose own policy allows `secretsmanager:GetSecretValue` on it can.
In an environment with a data key (section 3) the secret is encrypted with that key, and
reading it also takes `kms:Decrypt` on the key.

**What is on the data disk.** Docker keeps each container's settings, the API's secrets
among them, in plain text in its own directory, which is on the data disk, beside Caddy's
certificate keys. The nightly snapshots and the final snapshot contain them. In the test
environment the disk and its snapshots are encrypted with the account's EBS key, so anyone
in the account who may create and attach a volume from a snapshot can read them. In an
environment with a data key (section 3) they are encrypted with that key, and that person
must also be allowed to use the key
(`https://docs.aws.amazon.com/ebs/latest/userguide/ebs-encryption-requirements.html`,
read on 29 December 2026).

**Reaching the database.** Only the server can (security group). A person runs `psql`
from a container on the server, in a Session Manager session, or forwards a port through
the server with the `AWS-StartPortForwardingSessionToRemoteHost` document.

**The incident scripts** (`scripts/revoke-all-sessions.sql`,
`scripts/revoke-subject-sessions.sql`) run as `tinnox_migrator` on RDS, with the
connection string in `migrator/DATABASE_MIGRATOR_URL`. There is no superuser, and the
master user cannot take `tinnox_definer`: it created the roles but holds no `SET` on
them, and `rds-roles.sql` takes its `SET` on `tinnox_migrator` away again.

**TLS to the database.** RDS refuses connections without TLS. The API image and the
release image carry the certificate authorities of RDS in Sydney at
`/etc/ssl/rds/ap-southeast-2-bundle.pem`, pinned by checksum in `apps/api/Dockerfile`;
the connection strings name that file with `sslmode=verify-full`. When AWS changes the
bundle the image build fails until the checksum is updated, in the Dockerfile and in
`bootstrap.sh`.

**People.** Users are created in the Cognito console (or with `AdminCreateUser`, with
`DesiredDeliveryMediums EMAIL`). A person signs in with the e-mail address and sets up
an authenticator app at the first sign-in.

**Forgotten password, lost authenticator.** A person resets a forgotten password
themselves: "Forgot your password?" on the sign-in pages sends a code to their e-mail
address (`AccountRecoverySetting` in `identity.yml`). Cognito sends it only to a verified
address, so an account created with `AdminCreateUser` needs `email_verified` set to
`true`. The reset leaves the authenticator in place, so the one-time code is still
asked for. A lost authenticator is never reset on the person's own request: they ask
the Owner or an Admin of their organisation, who asks TINNOX, and staff remove the
authenticator and send a new temporary password, as
`docs/security/operations-and-release-checklist.md` section 7 says. A temporary
password, at the invitation or after such a reset, lasts one day. The portal's sign-in page
says both under "Trouble signing in?". Update this stack before the portal release that
carries that text, or the page names a link Cognito does not show yet.

## 5. Open before the first deployment

1. **RDS and the `BYPASSRLS` role: settled, RDS accepts it.** Tested on 25 November on
   the new instance (PostgreSQL 17.9) as the master user, from the server, over TLS 1.3
   with `sslmode=verify-full` and the RDS bundle: `CREATE ROLE … NOLOGIN BYPASSRLS` with
   the same attributes as `infra/postgres/init/01-roles.sh` succeeded and the role had
   `rolbypassrls`, although the master user itself has neither superuser nor `BYPASSRLS`.
   The grant `WITH INHERIT FALSE, SET TRUE` and the role's `lock_timeout` succeeded too.
   One difference from the local script: `CREATE DATABASE … OWNER tinnox_migrator` is
   refused ("must be able to SET ROLE") until
   `GRANT tinnox_migrator TO CURRENT_USER WITH SET TRUE` has run. The test used throwaway
   roles and dropped them; the real roles and databases are not created yet. Still: do
   not grant `rds_superuser` to anything.
2. **Sign-out.** The pool's discovery document names an `end_session_endpoint`, but
   Cognito's `/logout` does not take the standard parameters: the first sign-out (25
   November) ended on Cognito's "Invalid request" page, although the CMS session had
   ended. It takes `client_id` and `logout_uri`, and returns only to a sign-out URL
   registered with the app client, passing no `state` on. The API now sends those for a
   Cognito issuer (`apps/api/src/auth/oidc.ts`), and the app client has a second sign-out
   URL that carries the portal's "signed out" marker. Asked directly, `/logout` redirects
   to the registered URL. The identity stack is updated before the API release that
   needs it: the new API with the old app client would fail every sign-out the same
   way. The API refuses to start with a post-logout URI other than `<portal>/` against a
   Cognito pool. Seen in a browser on 25 November, after the release: sign-out returns to the portal
   with its notice, and the next sign-in asks for the password and the code.
3. **Proof of the second factor: settled for `amr`.** The API runs with
   `OIDC_MFA_AMR_VALUES=mfa` and refuses every sign-in whose token lacks it. The first
   sign-in through Cognito's managed login, with a password and an authenticator code,
   was accepted (25 November), so the ID token's `amr` contains `mfa`. Not read: the
   token's other `amr` values and its `acr`; and a sign-in that Cognito lets through
   without a second factor cannot happen while the pool requires one.
4. **Provisioning.** `infra/aws/provision.sh <environment> <command …>` runs
   `provision-member` from a person's CloudShell, never on the server: it builds a small
   image from the checkout (CloudShell is an Intel machine, so the server's ARM images do
   not run there), opens a Session Manager port forward to the database through the
   server, and gives the tool the migrator's connection string and the person's temporary
   AWS credentials for as long as it runs. Against a Cognito pool the tool makes one
   `AdminGetUser` call (`scripts/lib/idp.ts`), and the username of a command is the
   person's e-mail address; the account is created first, in the Cognito console or with
   `aws cognito-idp admin-create-user`. `infra/aws/provision.sh <environment> player-update
   <command …>` runs TINNOX's player-update tool (`scripts/player-update.ts`,
   `docs/linux-player-update-design.md` section 14.2) the same way, from the same image, and
   `infra/aws/provision.sh <environment> org-feature set web-pages on|off --org <id> …` the
   per-organisation feature switch (`scripts/org-feature.ts`, CMS-18,
   `docs/portal-v2/stage-c-web-pages.md` section 4.2; the checklists are in
   `docs/security/operations-and-release-checklist.md`).
5. **Checking the sign-in again.** `infra/aws/verify-identity.sh <environment>`, from
   CloudShell, is the deployed counterpart of `npm run verify:oidc`. It changes nothing
   and signs nobody in: it compares the pool, the app client and the API's settings with
   what this directory sets up, and asks the API and the pool the questions that need no
   account (what a sign-in starts with, that an unregistered return address is refused,
   that sign-out returns to the portal). Run it after any change to `identity.yml`, to the
   API's sign-in code or to the settings. It passed on 26 November, and a copy with two
   expectations made wrong failed as it should. It does not read a real token: the
   claims (`auth_time`, `amr`, `acr`) and a forced re-authentication (`prompt=login`)
   need a signed-in person, and only the first sign-in by hand has shown them so far.

## 6. Running it

- **Signing in to the server**: Systems Manager, Session Manager. There is no SSH and no
  key pair.
- **Logs**: CloudWatch Logs group `/tinnox-cms/test`, one stream per container, kept 30
  days. `docker logs` on the server shows the latest lines.
- **Updates**: operating system updates install on Saturday at 18:30 UTC, which is Sunday
  04:30 in Sydney and 05:30 in summer, with a restart when one needs it; the containers
  come back by themselves. RDS has its own window, 17:00 to 18:00 UTC the same day, and
  backs up at 16:00. Whether the weekly run installs anything newer than the image's own
  release is not yet known (section 9).
- **A larger disk**: raise `DataVolumeSizeGiB`, then on the server `xfs_growfs /var/lib/tinnox`.
- **Compose** is pinned to 2.40.3 in the server set-up, with its checksum. To change it
  later, install the new file by hand on the server; changing the template alone does not
  rerun the set-up.
- **Before weather is switched on in an environment** (CMS-3;
  `docs/portal-v2/stage-c-outside-data-apps.md` sections 5.4 and 6), once per server, again
  after the server is replaced, and again for a release that changes the firewall's files
  (step 2 and "Weather, once it is on"). **Only with a release that has
  `data-fetcher/tinnox-data-fetcher.service` in its release directory.** The first release
  that carried the data fetcher did not: with it, Docker itself restarted the container, also
  on a replaced server before any firewall was there. With such a release
  `WEATHER_APP_ENABLED` must not be set on any server, the test server included.
  1. Update the delivery stack (`delivery.yml`), which adds the `tinnox-cms/data-fetcher`
     repository; the next Deploy run then pushes the image.
  2. On the server, as root, run `data-fetcher/install.sh` from the newest release directory
     under `/var/lib/tinnox/releases/`. It installs nftables, loads the firewall around the data
     fetcher and installs the unit that starts the data fetcher's container. It does not touch
     Docker, and nothing of Docker or the CMS depends on what it installs.
  3. Store the provider's key as the SecureString parameter
     `/tinnox-cms/<environment>/data-fetcher/WEATHER_API_KEY`, encrypted with the key
     `alias/tinnox-cms-<environment>-secrets` like every other secret here. It is the data
     fetcher's only parameter and never goes under `.../api/`. In CloudShell, so that the value
     is in no command line and no history:
     ```
     read -rs VALUE
     aws ssm put-parameter --name /tinnox-cms/<environment>/data-fetcher/WEATHER_API_KEY \
       --type SecureString --key-id alias/tinnox-cms-<environment>-secrets --value "$VALUE"
     unset VALUE
     ```
     Without `--key-id` AWS encrypts with the account's default key, which is not the key
     that protects this environment's secrets in the shared account. With any other key the
     server cannot read the parameter, and the release stops after it has removed the data
     fetcher and before anything else stops.
  4. Set `WEATHER_APP_ENABLED=true` under `.../api/` and release. The release refuses to go on,
     before anything stops, if the environment is not `test`, or if the rules loaded in the
     server's firewall are not this release's. Every release first removes the data fetcher.
     After everything else is up it makes the container anew, runs the data fetcher's own
     self-test in a one-off container, and only then has the server's unit start it. If the
     test fails, the container is removed and the release ends with an error; the API and the
     rest stay up.
  The test server is the only environment where this is done until the firewall is proven
  there and Michael has seen the result: `release.sh` refuses the switch anywhere else
  (`WEATHER_ENVIRONMENTS`).
- **Weather, once it is on:**
  - **After a release**, a place shows weather again when its turn in the rota comes: up to
    30 minutes. Every release removes the data fetcher and makes it anew, with no readings.
  - **To switch it off**, set the parameter to exactly `false` or delete it, and release: the
    unit is disabled and the container removed. Any other value (`off`, `False`) refuses the
    release and leaves the data fetcher running as it was.
  - **To change the provider's key** (after a leak or for the paid plan), repeat step 3 with `--overwrite` and
    `--key-id alias/tinnox-cms-<environment>-secrets`, then **release**. The same commit works. A restart keeps the old key.
    `release.sh` renames `/etc/tinnox/data-fetcher.env.XXXXXX` to `data-fetcher.env` on success and removes the
    temporary file on a write failure, `TERM` or `HUP` if `mktemp` returned its name. After `SIGKILL` or power loss it can
    survive a restart until a release reaches the data fetcher's settings step, even if weather is then off.
  - **A release that changes the firewall's files.** A release with weather on compares seven
    files of its `data-fetcher/` folder with the server's copies (`firewall.nft`,
    `addresses.sh`, `loaded-rules.sh` and the four unit files), and refuses if one differs,
    also in a comment only. By then it has removed the data fetcher; the API and the rest stay
    on the old release, and there is no weather. As the message says, run this release's
    `data-fetcher/install.sh` on the server (step 2), then release again. The installer runs
    the two-minute job once to start a stopped fetcher if its unit is enabled. CMS-322 changes
    `addresses.sh`, so repeat step 2 before deploying that release with weather on.
  - **To go back to a release from before the data fetcher had a unit of the server** (before
    pull request 392), first switch weather off with the release that is running now
    (`WEATHER_APP_ENABLED=false`, release), and only then release the older commit. The older
    release does not know `tinnox-data-fetcher.service`: released directly, it leaves that
    unit enabled with no container, trying a start every half minute until a newer release
    disables it. That is noise in the journal only, and nothing runs unproved, but with
    weather still on the older release also refuses, after it has removed the data fetcher.
    `systemctl disable --now tinnox-data-fetcher.service` ends the noise by hand.
  - **Docker never starts the data fetcher by itself.** Only `tinnox-data-fetcher.service`
    does, after it has compared the firewall's loaded rules with their file; it starts it again
    after a crash, and at a boot. `systemctl status tinnox-data-fetcher` says how it is, and
    `journalctl -u tinnox-data-fetcher` why a start was refused: the rule comparison's one
    sentence, or Docker's "No such container". Nothing the container itself prints is there
    (`docker logs tinnox-cms-data-fetcher` has that).
  - **The firewall unit** (`tinnox-data-fetcher-firewall`) can be reloaded, restarted or
    stopped without touching Docker or the CMS: stopping it stops the data fetcher only, and
    restarting it restarts the data fetcher. To load the rules again,
    `systemctl reload tinnox-data-fetcher-firewall` or run `install.sh` again. Every two
    minutes a job (`tinnox-data-fetcher-addresses`) compares the loaded rules with their file
    and loads them again if they differ; if it cannot, it stops the data fetcher. The same job
    brings a stopped firewall unit back, and starts the data fetcher again when its unit is
    enabled and not running and the rules hold. So a firewall stopped by hand is back within
    about two minutes, with the data fetcher; to keep both down, switch weather off by a
    release. `journalctl -u tinnox-data-fetcher-addresses` says what the job did. The job runs
    also when the firewall unit has failed, and it never starts Docker: while
    `docker.service` is stopped by a person it starts and stops nothing.
  - **To take the firewall away**, switch weather off by a release first, then
    `systemctl disable --now tinnox-data-fetcher.service tinnox-data-fetcher-addresses.timer tinnox-data-fetcher-firewall.service`.
- **Never change on an existing stack**: `EnvironmentName`, `VpcCidr`,
  `DataVolumeSnapshotId`, `DomainPrefix`; and `HostName` of the release file host once a
  release or an image names it. `DataKeyArn` is never changed, added or left out, in the
  environment stack and the database stack alike (section 3, "The data key").

### The upload alarm

The media worker refuses every upload while it cannot start the sandbox its parsers run in.
A release checks that. The alarm `tinnox-cms-<environment>-uploads-refused` tells of a worker
that starts to refuse later, for example when the weekly update brought another kernel. It
goes off within about 15 minutes and clears by itself about as long after the worker has
recovered. An e-mail goes to `AlarmEmail` both times.

**To switch it on for an environment that exists**, add its address to the stack. Upload the
template as in section 3, then make a change set in CloudShell first, because the template may
hold other changes since the stack's last update:

```bash
aws cloudformation create-change-set --stack-name tinnox-cms-test --change-set-name upload-alarm --template-url https://s3.ap-southeast-2.amazonaws.com/cf-templates-…/…-environment.yml --capabilities CAPABILITY_IAM --parameters ParameterKey=AlarmEmail,ParameterValue=… ParameterKey=EnvironmentName,UsePreviousValue=true ParameterKey=PortalHostName,UsePreviousValue=true ParameterKey=PlayerHostName,UsePreviousValue=true ParameterKey=MapHostName,UsePreviousValue=true ParameterKey=HostedZoneId,UsePreviousValue=true ParameterKey=ImageId,UsePreviousValue=true ParameterKey=InstanceType,UsePreviousValue=true ParameterKey=DataVolumeSizeGiB,UsePreviousValue=true ParameterKey=DataVolumeSnapshotId,UsePreviousValue=true ParameterKey=DataVolumeAttached,UsePreviousValue=true ParameterKey=TerminationProtection,UsePreviousValue=true ParameterKey=VpcCidr,UsePreviousValue=true ParameterKey=LogRetentionDays,UsePreviousValue=true
```

Leave out a parameter that the stack does not have yet; its default is used. A parameter left
out by mistake goes back to its default. For a stack with a data key that must not happen to
`DataKeyArn`: add `ParameterKey=DataKeyArn,UsePreviousValue=true` (section 3, "The data key").
The test stack has no key, so the command above is right for it as it is. Look at the change
set in the CloudFormation console:
it should add `WorkerRefusingFilter`, `WorkerRefusingAlarm`, `AlarmTopic` and
`AlarmTopicEmail`, and `ServerToMail`, the outbound rule for mail, if the stack does not have it
yet. **Do not run it if it replaces or changes `Server` or `DataVolume`**; see
"Replacing the server". After it has run:

1. Open the link in the e-mail that AWS sends to the address, within two days. Until then AWS
   sends it nothing else, and after that the link is dead: empty `AlarmEmail`, then set it again.
   With a data key `AlarmEmail` may not be empty: make the subscription again by hand in the
   SNS console instead (the topic, Create subscription, Email).
2. Release, if the running release is older than the alarm: its worker does not write the line
   that the alarm counts.
3. Test it, which does not touch the worker. Two e-mails must arrive: this one, and a second
   when the alarm goes back to OK at its next check. Without them the alarm tells nobody.

   ```bash
   aws cloudwatch set-alarm-state --alarm-name tinnox-cms-test-uploads-refused --state-value ALARM --state-reason test
   ```

**When it goes off**, every upload is refused with "The server could not check this file when
it was uploaded". Nothing else is affected, and files that were refused must be uploaded again.

1. In the log group, search for `worker_mode`. The latest line lists what did not hold, in
   `failures`.
2. `the probe ended with 122`: the sandbox's Landlock step failed, most likely because the
   running kernel does not have it switched on. On the server,
   `cat /sys/kernel/security/lsm` must name `landlock`. If it does not, go back to the kernel
   from before the update: `ls /boot/vmlinuz-*`, `sudo grubby --set-default /boot/vmlinuz-…`,
   then restart the server. `Landlock is not available` without the 122 does not mean this: it
   follows whenever the probe gave no answer.
3. Only `the document canary` is named: PDFs fail and the rest would work. Set
   `MEDIA_DOCUMENTS_ENABLED` to `false` among the API's parameters and release again.
4. `did not run to its end` or `ran out of time`: the server was too busy. It clears by itself,
   because the worker tests itself again every minute; if it does not, look at what keeps the
   server busy.
5. Anything else: the line names the step of the self-test that failed.

There is no switch that runs the worker without its sandbox, on purpose.

### The sign-in pages' style

Cognito's managed login pages are styled to match the portal: `ApiClientBranding` in
`identity.yml` holds the settings (colours copied from the portal's tokens, so a token
change is repeated there) and the images, each the base64 of a file in `branding/` (the
wordmark for light and dark mode, the favicon). The wording is Cognito's. To change the
style, edit those files and the settings, re-encode a changed file into its `Bytes`
(`base64 < branding/<file>.svg | tr -d '\n'`, one line on macOS and Linux; `npm test`
fails while they differ), then upload the template as in section 3 and update the
identity stack from CloudShell, keeping the parameters:

```bash
aws cloudformation update-stack --stack-name tinnox-cms-test-identity --template-url https://s3.ap-southeast-2.amazonaws.com/cf-templates-…/…-identity.yml --parameters ParameterKey=EnvironmentName,UsePreviousValue=true ParameterKey=PortalOrigin,UsePreviousValue=true ParameterKey=DomainPrefix,UsePreviousValue=true
```

Then run `infra/aws/verify-identity.sh test`, and look at the sign-in page in light and dark
mode. The console's branding editor is for trying things only: what it saves is not in the
template, and the next update of the style sends the template's over it.

### Backups

The database keeps 7 days and can be restored to any minute of them. The data disk is
snapshotted every night, 7 kept, while the server runs: the file system recovers as after
a power cut. The two are not taken at the same moment, so a restore of both can leave
media rows without files or files without rows. Neither has been restored yet; the plan's
restore drill is in month two.

In an environment with a data key (section 3) every one of these is encrypted with that
one key: the database's backups and snapshots, because a snapshot of an encrypted database
has the database's key, and the disk's snapshots, because a snapshot has its disk's key
(`https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html`,
`https://docs.aws.amazon.com/ebs/latest/userguide/how-ebs-encryption-works.html`, read on
29 December 2026). None can be read without the key.

**A failed nightly snapshot.** With a data key, the alarm
`tinnox-cms-<environment>-snapshot-failed` mails `AlarmEmail` when Data Lifecycle Manager
counts a snapshot of the `DailySnapshots` policy that it could not create: the metric
`SnapshotsCreateFailed` in `AWS/EBS`, by `DLMPolicyId`, which includes the retries of the
first hour
(`https://docs.aws.amazon.com/ebs/latest/userguide/monitor-dlm-cw-metrics.html`, read on
29 December 2026). The test stack has no such alarm. It mails once, and does not say when
a later night went well.

A second alarm, `tinnox-cms-<environment>-snapshot-missing`, mails when no snapshot of that
policy was completed for 28 hours (`SnapshotsCreateCompleted`). It is there because the
first may stay silent: a policy that is disabled starts nothing, and one whose role lacks a
right may stop in an error state, which AWS reports as an event and not certainly as a
count (`https://docs.aws.amazon.com/ebs/latest/userguide/monitor-cloudwatch-events.html`).
A new stack is in this alarm until its first night's snapshot is made. The mail can come
some hours later than the 28. When either arrives:

1. Look at the data key first: KMS console, the key, its status must be "Enabled". If it
   is not, go to "When the alert arrives" in section 3.
2. EC2 console, Lifecycle Manager: the policy must be enabled and show no error. Look in
   CloudTrail's event history for what the snapshot role was refused that night.
3. Once the cause is gone, take that night's snapshot by hand: EC2 console, Volumes, the
   data disk (`DataVolumeId` output), Actions, Create snapshot.

What they do not tell: a snapshot that was made and later deleted; and a failed backup of
the database, which nothing here watches.

### Replacing the server

A new image id (`ImageId`) replaces the server. CloudFormation creates the new server
before it removes the old one, and the data disk cannot be attached to both, so:

1. Stop the server (EC2 console, Instance state, Stop). A disk detaches cleanly from a
   stopped server and can hang on a running one.
2. Update the stack with `DataVolumeAttached` false and `TerminationProtection` false.
3. Update the stack with the new `ImageId` and `DataVolumeAttached` true. The new server
   waits for the disk, keeps its contents and starts Docker on it.
4. Check `/var/log/tinnox-bootstrap.log` on the new server: on a replacement the stack
   does not wait for the set-up.
5. Deploy again. The new server has an empty `/etc/tinnox`, and the old containers are
   still defined on the data disk with the settings of the last deployment. Docker starts
   them again by itself, all but the data fetcher: its unit and its firewall were on the old
   system disk, and without them it stays stopped. Where weather is on, run
   `data-fetcher/install.sh` on the new server before this deploy ("Before weather is switched
   on", step 2), or the deploy refuses to go on.
6. Update the stack with `TerminationProtection` true.

The fixed address moves to the new server. Certificates and media are on the data disk.

With a data key (section 3): every one of these updates names
`ParameterKey=DataKeyArn,UsePreviousValue=true`, and the key must be enabled before step 1.
The new system disk is made under the key and the data disk is attached again with it, so
with a key that is disabled or waits for deletion, expect the old server to be stopped and
no new one to come up. Never do this while an alert about the key is open.

### Going back to a snapshot of the data disk

CloudFormation cannot change where an existing disk came from, so this is done beside the
stack:

1. In the EC2 console create a volume from the snapshot, in the server's zone, and attach
   it to the server as `/dev/sdg`.
2. On the server: `mkdir /mnt/restore && mount -o ro,nouuid /dev/sdg /mnt/restore`.
3. Stop the containers and copy back what is needed from `/mnt/restore`. **Before you start
   them**, work through "After a restore of the disk" in "Deleting a departed customer's
   data" below: the snapshot may bring back the files of a customer that was deleted.
4. `umount /mnt/restore`, then detach and delete the volume.

To rebuild a whole environment from a snapshot instead, create a new environment stack
with `DataVolumeSnapshotId` set and `DataVolumeSizeGiB` at least the snapshot's size.

With a data key (section 3) a snapshot is encrypted with the key its disk had, and so is a
volume made from it: **the old key must still be usable**, enabled and not waiting for
deletion, or the volume of step 1 cannot be made or attached
(`https://docs.aws.amazon.com/ebs/latest/userguide/how-ebs-encryption-works.html`, read on
29 December 2026). A new environment stack built from such a snapshot takes the same
`DataKeyArn`. Building it under another key needs the old key as well, to read the
snapshot; that path is not written or tried.

### Restoring the database

A restore, to a point in time or from a snapshot, always makes a new instance outside the
stack. Give it the stack's subnet group and the security group
`tinnox-cms-test-database`, or the server cannot reach it. Then put the new host name
into `DATABASE_URL` and `DATABASE_MIGRATOR_URL`. **Do not deploy yet**: a release starts the
API, and the copy may hold a customer that was deleted since. Work through "After a restore
of the database" in "Deleting a departed customer's data" below, then deploy. RDS does not manage the
restored instance's master password until it is told to (Modify, "Manage master
credentials in AWS Secrets Manager"). Bringing the restored instance under the stack
(CloudFormation's "Import resources into stack") is not written yet.

With a data key (section 3), two things more. **The old key must still be usable**: a
backup or snapshot is encrypted with the key of the database it came from, and RDS cannot
restore it while that key is disabled or waits for deletion
(`https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html`, read
on 29 December 2026). And **the master password's key must be named again**: for
PostgreSQL the restore itself cannot hand the password to Secrets Manager, so it is done
afterwards as above, and that Modify must name the data key for the secret ("Encryption
key" in the console, or
`aws rds modify-db-instance --db-instance-identifier … --manage-master-user-password --master-user-secret-kms-key-id <DataKeyArn>`).
Left out, the new secret is encrypted with the account's Secrets Manager key, and the key
of a secret that RDS manages cannot be changed afterwards
(`https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html`, read
on 29 December 2026).

With payments through Stripe in use (built, not released), a restore also takes back licences,
offers and Stripe customers that were written after the restore point. Stripe does not go back.
Right after the restore, staff compare every invoice paid in Stripe since that point with the
licences. The steps are in section 7.8 of `docs/security/operations-and-release-checklist.md`
("After the database is restored to an earlier moment"). Do it within 15 days: by Stripe's
documentation, its Dashboard sends a message again only that long.

In a drill, leave the running environment on its own database. If you start a second API
on the restored database, give it its own media and jobs volumes, no `SMTP_HOST` and none of the
`STRIPE_` settings: with a mail server it would send the alerts and licence notices of the copy to
real customers, and with the shared jobs volume it would delete real uploads that are still
waiting. The `STRIPE_` settings are for the running environment alone. No script does this yet.

### Deleting a departed customer's data

One customer's data, with the staff command `org-delete` (`scripts/org-delete.ts`) and the file
command `apps/api/src/org-files-delete.ts` (CMS-195). What they do and why is in
`docs/customer-deletion-design.md`. **A start cannot be undone.**

**No real customer is deleted until** the lawyer has answered (section 10 of that note), a
restore drill has been done with the tool, a restored database can be updated without starting
the service (a card of its own), Michael has named the place of the register of deletions, and
he has looked at the limits again (section 11 of that note).

The command runs from CloudShell. Each mode asks for the customer's exact name; `start` also
asks for the id again. For a customer that is already deleted give the case, as in the last
line, because its name is gone:

```
infra/aws/provision.sh <environment> org-delete --help
infra/aws/provision.sh <environment> org-delete plan --org <id>
infra/aws/provision.sh <environment> org-delete plan --org <id> --request-ref <case>
```

The file command runs on the server (Session Manager), in the API's running container:

```
api=$(docker ps -q --filter label=com.docker.compose.project=tinnox-cms-deploy \
  --filter label=com.docker.compose.service=api)
docker exec "$api" node --disable-warning=ExperimentalWarning \
  apps/api/src/org-files-delete.ts <id> <case> look
```

`look` counts and changes nothing; `delete` in its place removes the customer's media folder.
Either prints one line, which `run --files-result '<line>'` takes for an hour.

**Before**

1. Open a case and its register entry: case number (`DEL-` and digits), environment, id, exact
   name, basis, both people. The entry is written before the first row goes.
2. On the ordinary route, run `plan`. When the first 90 days have passed, send the notice and
   record it the same day with `notice`, under this case. If it bounces or the customer objects,
   run `withdraw-notice`. If no address works, stop: the data stays until the lawyer has named
   another proof. Go on when `plan` shows that the start is allowed.
3. For an early request, check the Owner through a second channel. Then end the licence:
   `licence-end --now` if it has started, `licence-end --void` if not. A refund is Michael's
   decision (operations checklist, section 7.8).
4. Void open invoices in Stripe, but never one that was paid and opened again. Withdraw each
   offer that is not withdrawn yet, paid ones too, with `licence-offer-withdraw`. Wait for money
   that is on its way.
5. Ask about a copy of the data, and record the answer.
6. Run `plan`. Save the list of screens with their last report, and the Stripe customer id, in
   the register. The second person checks the id, the name and the dates.
7. Tell the customer what its screens will show, and ask it to switch them off or reset them.
   Pick a time outside its opening hours.
8. Look at the customer in Stripe once more, directly before the start.

**During**

1. Write "start tried" and the date in the register. Then `start`. It prints the start time:
   write that in the register at once, because a restore needs it. If the answer was lost,
   `plan` prints it again. Open one of the customer's map codes: it must not open.
2. `run`, which removes the last access rows and then asks for the files.
3. The file command with `delete`; give its line to `run`.
4. `accounts`, which lists the sign-in ids. In the Cognito console (User pools, the
   environment's pool, Users) search each one under `sub`, compare the e-mail address with the
   case, and choose "Disable user access". Do not delete the account. Note why one stays enabled
   (a TINNOX person's own, for example). Write only the number in the register, never the list,
   and give it to `run --accounts-handled <n>`: it is the number `accounts` printed, those that
   stay included.
5. The file command again, then `run` with its new line, until it prints `DATABASE DONE`.

**After.** Work through the open places that `run` prints under its last line (section 6 of the
note) and enter each date. If it counted old shared entries, use `look` again some hours later,
until the count is 0. List the screens not seen since the start and every final or hand-made
snapshot that still holds the customer. Close the case when all are closed, with the date and a
second name; before that nobody tells the customer "finished". A case that is withdrawn or
cancelled before the start is closed as "never started".

**After a crash or a lost connection.** `plan` says what was committed. Run `run` with the same
case. Never open a second case for the same deletion.

**After a restore of the database**

1. Keep the API, the worker and the edge stopped. The restored copy may hold a customer that was
   deleted, with an old licence and no notice.
2. Put the new host in both connection strings, but do not deploy: a release starts the API.
   Reach the copy with `infra/aws/provision.sh <environment> org-delete --restored-host <host> …`,
   which refuses unless the migrator's connection string names that host. The licence commands of
   step 3 take the option in the same place, directly after the command. A copy older than the
   last migration must first be migrated without starting the API. No script does that yet, and
   the tool refuses such a copy: stop there.
3. Run `plan`, with its case, for every register entry with a start time. An entry without one is
   never started with `restore`: its notice and dates count in the ordinary way. If such an entry
   says "start tried", stop and ask Michael.
   - The start is missing: `start --basis restore --started-on <time from the register>`. It
     needs two people. It skips the two waits and the notice, marks media still in processing as
     failed, and changes no other rule. If the copy shows a licence that runs or starts later, or
     an open offer, end, void or withdraw it first, with this case number as `--request-ref`.
   - The start is there and the end is not: `run`.
   - The end is there: only the file command.
   - The organisation is not there at all, because the copy is older than the customer: stop.
     Keep the media disk apart and ask for help. The file command refuses, because no row
     records the deletion.
4. Run each to its end, files included. The API is stopped, so the file command runs in a
   container of its own, with the database address from Parameter Store: the server's settings
   file still names the old database. As root on the server:

   ```
   export AWS_DEFAULT_REGION=<region>
   export DATABASE_URL=$(aws ssm get-parameter --name /tinnox-cms/<environment>/api/DATABASE_URL \
     --with-decryption --query Parameter.Value --output text)
   image=$(docker inspect --format '{{.Image}}' $(docker ps -aq \
     --filter label=com.docker.compose.project=tinnox-cms-deploy \
     --filter label=com.docker.compose.service=api))
   docker run --rm --read-only --user 10002:10002 --cap-drop ALL \
     --security-opt no-new-privileges:true --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
     --env-file /etc/tinnox/api.env --env TRUST_PROXY=172.30.0.2 --env DATABASE_URL \
     --volume tinnox-cms-deploy_media:/data/media --volume tinnox-cms-deploy_jobs:/data/jobs \
     --entrypoint node "$image" --disable-warning=ExperimentalWarning \
     apps/api/src/org-files-delete.ts <id> <case> delete
   unset DATABASE_URL
   ```

   When there is no API container any more, set `image` by hand: `docker images` lists it as
   `…/tinnox-cms/api` with the tag that is the first word of `/var/lib/tinnox/releases/current`.
5. Only then release, which starts the service. Then settle the payments (operations checklist,
   section 7.8). Two hours or more later, look once more with the file command for each case,
   until it reports no old shared entries.

**After a restore of the disk.** The same with the API stopped: the file command, in a container of
its own as in step 4, for every register entry with a start time. It accepts a finished case.
Then start the API.

None of the server steps has been tried on a server (section 9).

### Deleting

1. Remove the A and CAA records of the three host names if they were made by hand, and switch
   off or unpair the test players. The fixed address is released with the stack, and
   another AWS customer may later receive it.
2. Stop the server (EC2 console).
3. Update each stack with its protection parameter false and every other parameter at
   `UsePreviousValue=true`, and turn off stack termination protection.
4. Delete the database stack, then the environment stack (the database uses the
   environment's network). Leave the data key stack, if there is one: see below.

What stays behind on purpose, and keeps costing until removed by hand:

- the data key of an environment that has one (US$1 a month, US$3 after two yearly
  rotations), **for as long as any backup or snapshot under it is wanted**: the final
  database snapshot and the disk snapshots below cannot be read without it. Keep its
  stack too. Deleting the stack keeps the key but removes its alias and its alert, and a
  key without the alert can be disabled or scheduled for deletion with nobody told. Only
  when nothing encrypted under the key is wanted any more: delete the stack, then schedule
  the key's deletion in the KMS console (30 days; the key's policy refuses less);
- the final database snapshot;
- the trail's bucket (`account.yml`), with its files, which its own rule expires;
- the final data disk snapshot and the last nightly ones (cents each);
- the secrets key (US$1 a month), until its deletion is scheduled in the KMS console;
- the parameters under `/tinnox-cms/test/` (free). They stay encrypted with the old key:
  if the environment is created again, write each of them again with the new key;
- the user pool (free). A new identity stack makes a new, empty pool, in which every
  person is a new subject; to use the old pool again it must be imported into the new
  stack;
- for the delivery stack: every image repository must be emptied before it can be deleted
  (five once the stack is updated: `api`, `web`, `media-worker`, `release`, `data-fetcher`);
- for the production release key: the KMS key (US$1 a month) and its alias, until its
  deletion is scheduled in the KMS console;
- for the release file host: the bucket, with every version of every file. Deleting the
  stack removes the distribution, so every device whose releases name the host name can
  no longer update or repair until the name answers again. Remove the CNAME of the host
  name before the stack, so it never points at a distribution that is gone, and the
  certificate's validation record and the certificate after it.

## 7. Limits of what these templates protect

- One server in one zone. If the server's hardware fails, AWS restarts it on other
  hardware with the same disks and address. If the zone is lost, the service is down until
  the zone returns, or until a new environment is built from the last snapshots in the
  other zone, by hand. The plan accepts this for stage 0.
- The snapshot role carries AWS's managed policy, which can snapshot and delete snapshots
  of any volume in the account. Only the schedule is limited to this environment's disk.
  That policy holds no KMS right
  (`https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AWSDataLifecycleManagerServiceRole.html`,
  read on 29 December 2026), so in an environment with a data key the role also gets the
  rights to use that one key, and no other key of ours.
- The limits of the data key (section 3, CMS-192), in this point and the three after it, are
  RES-165, accepted by Michael on 29 December 2026.
  The key does not keep out an administrator of the account.
  Its first statement leaves the key to IAM, as every key here, so whoever holds `kms:*`
  can use the key, and so read a disk, a snapshot or a backup; can disable it; can
  schedule its deletion, 30 days ahead; and can rewrite its policy, the 30 days included.
  The alert tells of the last three after they happened. Nothing prevents them, and
  nothing tells of a use of the key.
- A key that is disabled or waits for deletion stops working at once. The 30 days protect
  the data, not the service: RDS stops the database after about 2 hours, and after seven
  more days it can only be restored from a backup or snapshot.
- Until copies under another key exist (Melbourne, not built), **every backup of an
  environment with a data key depends on that one key**: the database's backups and
  snapshots, the disk's snapshots and both final snapshots. A deleted key takes all of
  them with it, together with the live data
  (`https://docs.aws.amazon.com/kms/latest/developerguide/deleting-keys.html`, read on
  29 December 2026).
- The alert is only as good as its parts: the account's trail, the rule, the topic and one
  confirmed address. If the address was confirmed by opening the link, anyone who holds an
  alert mail can unsubscribe it. An administrator can remove any of them, and CloudTrail records that
  without telling anyone. It does not tell of a grant that is retired or revoked, or of a
  change to an IAM policy that takes a service's or a person's right to the key away.
- The two alarms for the nightly snapshot see that none was completed, or that one failed,
  and nothing else (section 6, "Backups").
- The deploy role trusts a GitHub subject that proves the repository and the deployment
  environment, not the branch or the event. The branch rule and the reviewers are set in
  GitHub.
- Whoever can push an image and start the release document controls the server and the
  database: the release script comes from the image and runs as root, and the migration
  container is given the migrator's connection string. That is the deploy role, which
  only a run of this repository in the GitHub environment `test` can take, after a
  reviewer approves it, from `main`. Repository administrators can bypass the reviewer.
- The deploy role can read the output of every Systems Manager command in the account and
  Region, not only its own: AWS offers no narrower permission. The release prints no
  secret; do not print one in any other command either.
- A release has a short outage: the API is stopped while the migrations run. The check before it
  does not try a migration (section 5), so a failed one makes the outage last until a release
  succeeds.
- The sign-in pages are Cognito's and are served through AWS's own edge network. The pool,
  its users and its tokens are in Sydney.
- The release file host trusts nothing it serves to be right: the device checks every file
  against the signed manifest. What it can do is withhold. Whoever may write the bucket (an
  administrator of the account today) can delete or replace files, which the device
  refuses or reports, and stop updates; the bucket's versions keep what was there. Edge
  locations everywhere may hold a copy (`PriceClass_All`; there is no Australia-only
  class), which is fine for public software and would not be for customer data (DEC-13).
  No access logs are kept.
- The release file host's spend is not capped. Anyone may download its files as often as
  they like, with no token, and every GB past CloudFront's free terabyte is billed; the
  budget warning only e-mails. A WAF rate-based rule would cap it and is not built;
  whether the test site needs one is Michael's call.

## 8. Not in these templates

- A budget for the CMS alone. `account.yml` warns about the whole account's bill; one for
  the CMS needs its tag activated for cost allocation, which is done in the
  organisation's management account.
- A record of data events (each object or parameter read). The trail records management
  events only.
- Dashboards, VPC flow logs and alarms other than the upload alarm and, with a data key,
  the two nightly snapshot alarms (section 6) and the database low-space alarm (section 10).
  Further monitoring is left out of stage 0 on purpose. Nothing tells of a server, a
  database, an API or a media worker that is not running at all.
- S3 for media (month two), e-mail (off), a second zone, Melbourne.

## 9. Unverified pending runtime

- Deleting a departed customer's data (CMS-195, section 6): the command, the file command and
  the choice of the host in `provision.sh` were tested on a developer's machine with invented
  organisations. Open until the test server: the wrapper with a real port forward, the file
  command in the running container and in one of its own, a restored database reached with
  `--restored-host`, the search for an account by `sub` in Cognito, and the time a large
  deletion takes on RDS.
- The data fetcher's firewall (CMS-3) has run in a sandbox of network namespaces on a
  developer's machine and on GitHub's Linux runner (`infra/deploy/data-fetcher/firewall-check.sh`),
  never on a server. Open until the test server: that Amazon Linux 2023 has `nftables` to
  install and loads these rules; that they stand beside Docker's own rules as in the sandbox;
  that Docker leaves a container with restart "no" stopped when the daemon or the server
  starts, and that `tinnox-data-fetcher.service` starts it after the firewall; whether
  Docker carries a published port to the server itself or rewrites it to the edge's container
  (the self-test tries a port published for nobody as well, so either way is judged); from
  which address Docker's resolver sends a container's DNS questions on; how many addresses
  the weather provider's name answers with and how often they change; what the distribution's
  own `nftables.service` does if somebody starts it; and the memory the four containers
  really use together on a 2 GiB server.
- The CI guard of Deploy (CMS-66) has run against the real API from a developer's
  machine (a green commit with board commits on top passed; a red commit and another ref
  were refused), not yet inside a Deploy run: the job's token with `actions: read`, and
  what the jobs list of a run whose failed jobs were re-run contains (a job missing from
  it refuses).
- Limits of that guard: Deploy runs from before it can still be re-run without it
  (a re-run uses its own commit's workflow) until they are deleted or 30 days pass; a red
  CI run that is deleted no longer refuses beside a green run of the same code; and the
  commit being released brings its own `deploy.yml`, guard and `ci.yml`, so a direct push
  to `main` can weaken them, behind the environment's reviewer only.
- The release path has been rehearsed on a developer's machine, not on AWS (25 November):
  the role script against PostgreSQL 17.12 with a master user that is not a superuser;
  the four images built; and the release document's script with `release.sh` run in an
  Amazon Linux 2023 container with Compose 2.40.3 against that database, with a stand-in
  for the AWS CLI. The migrations applied, the three containers came up healthy, a
  repeated release kept them, and the failure cases stopped where they should (a value
  the settings file cannot carry, Parameter Store unreachable, a migration that cannot
  connect, a second release started while one runs). The role script refused a role with
  the wrong attributes and a role with an unexpected membership. `bootstrap.sh` then ran
  against AWS once and succeeded; RDS accepts SCRAM verifiers.
- The first release (25 November) settled: GitHub takes the deploy role (the subject
  `…:environment:test` is right), pushes to the repositories (four then; five once the data fetcher's is added) and may start the
  release document on the tagged server; the document and `release.sh` run under Systems
  Manager; the migrations and the `sec.*` functions apply on RDS; the API connects with
  its stored password over verified TLS and reports ready; Caddy obtains certificates.
  Not settled by it: a second release over a running one on the server, a failed
  migration on the server, and the weekly image clean-up. Nor are the check of the migrations
  before the API stops and a stop in the middle of a release (CMS-325): both were tried with
  stand-ins for Docker and AWS, and the check also against PostgreSQL and in CI's release image.
- `account.yml` was created on 26 November: the trail records with no delivery error, a
  write to its bucket by a person is refused while the trail's own files arrive, and the
  budget holds its three warnings. Not seen yet: a warning e-mail, and a forecast, which
  AWS makes only after about five weeks of history.
- Creating the four stacks on 25 November showed: the organisation's policies allow
  their resource types, including the IAM roles and the identity provider; the data disk
  appears under the by-id name the set-up waits for; the set-up's report reaches the
  stack; and `EngineVersion: '17'` is accepted (it gave 17.9).
- The organisation's resource control policy was not read.
- The database low-space alarm (CMS-193) has not been created on any stack. Neither the
  `ALARM` nor the `OK` e-mail has been tested in AWS.
  With `StorageGiB` unchanged, the [CloudFormation provider](https://github.com/aws-cloudformation/aws-cloudformation-resource-providers-rds/pull/598)
  sends the larger of that value and the actual disk size (untested on our stack), but if
  the change set in section 10 fails with "Invalid storage size", set `StorageGiB` to the
  current allocated size and review a new change set.
- The upload alarm (27 December 2026) has not been created on any stack: CloudFormation has not
  read this version of `environment.yml` (`cfn-lint` 1.64.0 passed it on 29 December 2026,
  with the data key's changes), and whether the organisation's policies allow an SNS topic
  and an alarm is not known.
- The data key (CMS-192, 29 December 2026): nothing of it exists in AWS, and the owner's
  checks in section 3 are open. `cfn-lint` 1.64.0 passed `data-key.yml`, `environment.yml`
  and `database.yml`; `SnapshotMissingAlarm` of `environment.yml` was added after that run
  and `cfn-lint` has not read it. And `scripts/lib/data-key.test.ts` reads the three as they are
  written; CloudFormation has read none of them. Not verified, by AWS's documentation or
  by a run:
  - that EventBridge matches `resources.ARN` inside CloudTrail's list of resources. Its
    documentation describes lists of values, not lists of objects; the rule also matches
    on the request, and the test's own reading of a pattern is not EventBridge's;
  - that EventBridge's publish to the topic counts as a call by an AWS service
    (`aws:PrincipalIsAWSService`), which the topic's Deny relies on: AWS's example is
    CloudTrail writing to S3. If it does not, no alert arrives, and the check on the
    throwaway key shows it;
  - whether a call that AWS refused raises the alert, and how soon an e-mail follows a call;
  - which KMS actions Data Lifecycle Manager needs: its documentation says the role needs
    permission to use the key and does not list them
    (`https://docs.aws.amazon.com/ebs/latest/userguide/dlm-prerequisites.html`). The
    role's are the ones EBS lists for a user
    (`https://docs.aws.amazon.com/ebs/latest/userguide/ebs-encryption-requirements.html`);
  - whether Data Lifecycle Manager counts a failed snapshot when the key cannot be used (the
    alarm for a missing snapshot does not depend on it);
  - whether the key's Deny sees a deletion request that names no waiting period;
  - whether a stop and start of the server, or the weekly update's restart, needs the key;
  - whether the organisation's policies allow an EventBridge rule, an SNS topic with a
    policy, and a key of our own on RDS and EBS;
  - in Melbourne, which the template's rule allows and the organisation's region policy
    does not yet: whether the trail in Sydney feeds a rule there;
  - what the requests to the key, the rule and the e-mails cost.
- The outbound rule for mail, port 587 (29 December 2026), has not been applied to any stack, and
  `cfn-lint` has not read it.
- `release-files.yml`: created for the test site on 6 December 2026 (validated by
  CloudFormation; `cfn-lint` still not run). Seen then: the region policy allowed ACM in
  us-east-1 and the CloudFront function; a missing file answers 404; `Range` gives 206
  with the right `Content-Range`; the root, `//`, `%2F`, `?list-type=2` and the dot paths
  give 404 (`/..` 400). Not seen: `--no-overwrite` skipping a path the bucket holds (the
  first publish went to an empty bucket, with AWS CLI 2.43.3 from Homebrew on a Mac, whose
  help lists the flag), whether it sends a file's bytes before S3 refuses them, and
  CloudShell's copy of the CLI.
- What the server looks like from inside: nobody has opened a session on it yet. The
  set-up checks the mount, Docker and Compose before it reports success, and it did.
- That a metadata hop limit of 1 keeps containers from the server's credentials.
- `AWS-RunPatchBaseline` on Amazon Linux 2023. An instance stays on the release its image
  was built with unless told otherwise, so the weekly run may install nothing newer. Check
  after the first Sunday with `dnf check-release-update`.
- The sign-in pages' style (section 6), deployed to the test environment on 13 December
  2026. Seen that day on its first page, in light and dark mode: Cognito kept every setting
  and image as sent; `DYNAMIC` follows the device; the card's radius is 24, the button's
  22 and the fields' 10; the wordmark is drawn 60 px high and the SVG favicon is served.
  The first attempt was refused, a wordmark at 6:1 (a logo must be 1:1 to 4:1), and a
  dark-mode colour equal to its light one came out as Cognito's default (the comment
  above `ApiClientBranding` says how that is avoided); the unit test now refuses both.
  Not yet seen, because they need a sign-in or a particular browser: the later steps
  (one-time code, its set-up, errors) and whether Cognito's step illustrations still show
  there, the disabled button's label on its grey fill (`e8e8edff` light, `3a3a3cff` dark;
  the settings have no key for that colour), and the tab icon in a browser without SVG
  favicons (the template ships no `.ico`; add a `FAVICON_ICO` asset if it is missing).
  Check by eye, and with `aws cognito-idp describe-managed-login-branding-by-client
  --user-pool-id … --client-id … --return-merged-resources`, which shows what Cognito
  kept.
- Managed login with only `ALLOW_REFRESH_TOKEN_AUTH` among the explicit flows, the first
  sign-in of a user created by an administrator, and what the ID token then contains.
- Password reset by e-mail and the reset of a lost authenticator were tried on the test
  pool on 21 December 2026, with a throwaway account that is no member of the CMS, after
  the stack was updated to `verified_email` and a one-day temporary password
  (`verify-identity.sh test` passed). Seen: the sign-in page shows "Forgot your
  password?"; the code arrives by e-mail and the new password is accepted; the next
  sign-in still asks for the authenticator's code and shows no set-up; an address with no
  account gets the same "we have sent a code" page. For the lost authenticator:
  `admin-delete-software-token` works; `admin-create-user --message-action RESEND` is
  refused for an account that has signed in (`UnsupportedUserStateException`, "status is
  not FORCE_CHANGE_PASSWORD") and accepted after `admin-set-user-password` without
  `--permanent`; the new temporary password arrives by e-mail, the passwords before it
  are refused, and the sign-in asks for a new password and then the authenticator's
  set-up. While the account was on the temporary password, "Forgot your password?"
  showed its usual page and no code arrived within a few minutes. The e-mails come from
  Cognito's own sender (`no-reply` at `verificationemail.com`). The three commands
  were then run again in the runbook's order (password made temporary first) and all
  succeeded, at 07:42 UTC. That temporary password was left unused and tried at
  about 07:54 UTC on 22 December, a day and some minutes later: the sign-in page
  refused it ("Temporary password has expired and must be reset by an administrator"),
  and the account was still in `FORCE_CHANGE_PASSWORD`, last changed at 07:42 UTC on
  the 21st. The throwaway account was then deleted. `admin-get-user` showed no `UserMFASettingList` for the account at any
  point, enrolled or not, so that field does not say whether a person has an
  authenticator.
- Seen in the same trial, and older than this change: after the portal answers "no
  access" to an account that is no member, "Sign in" does not show the sign-in form
  again. Cognito still has that account's session and returns it at once, so the person
  cannot sign in with another account until that session ends or they open Cognito's
  `/logout` address. Since CMS-138 the portal's Sign in button after that answer
  asks for a new sign-in (`prompt=login`, which managed login honours by AWS's
  documentation); not yet tried on the test pool.

## 10. The database low-space alarm

An `ALARM` e-mail for `tinnox-cms-<environment>-database-low-space` means the database
averaged less than 5 GiB free in each of three consecutive five-minute periods.

1. In the RDS console, open Databases and choose `tinnox-cms-<environment>`. Check
   `FreeStorageSpace` under Monitoring. Under Configuration, compare allocated storage
   with the maximum storage threshold (50 GiB by default).
2. If the disk is at its limit or the next increase (at least 10 GiB) would exceed it,
   raise the limit as in step 3. Otherwise the warning may be early. If free space
   stays at or below 10% of allocated storage for five minutes and the disk does not
   grow, check the database's status and events. RDS cannot grow it again while it
   optimises the last increase or after four storage changes in 24 hours.
3. Adapt the database stack change set in section 3, "The data key". Set `MaxStorageGiB`
   at least 26% and at least 10 GiB above the allocated size from step 1. Set
   `UsePreviousValue=true` for every other parameter, including `DataKeyArn` and
   `StorageGiB`. Keep the old `StorageGiB` even if RDS has grown the disk. The disk
   cannot shrink and RDS refuses a new value below its actual size. Execute only if
   the sole change is an increase to `MaxAllocatedStorage` on `Database` without
   replacement. If that fails, see section 9.

An `OK` after an `ALARM` means the alarm has cleared. An `OK` without a prior `ALARM`
is normal when the first figures arrive or reporting resumes after a gap. It shows
that the alarm sees the database. Once CloudWatch has no readings left to evaluate,
the alarm shows "Insufficient data" and sends no e-mail.

# TINNOX CMS: deployment plan (draft)

**Prepared:** 24 November 2026
**Card:** CMS-37
**Status:** DRAFT for Michael's review. Nothing here is provisioned or approved.
**Currency:** provider rates are USD; AUD uses the planning rate of US$1 = A$1.50 from
`deployment-cost-comparison-2026-11-15.md`. Figures exclude GST. Prices were checked on
24 November 2026 from third-party price trackers and AWS pages; confirm them in the AWS
pricing calculator before committing.

## 1. Decisions this plan rests on

| Decision | Choice | Source |
| --- | --- | --- |
| Data location | Australia only | DEC-13, decided by the client |
| Provider and region | AWS Sydney (`ap-southeast-2`); Melbourne (`ap-southeast-4`) for backup copies later | Proposed in DEC-13; taken as the working choice here |
| AWS account, stage 0 | The existing account "Tinnox Production", beside an unrelated server | Decided (Michael, 25 Nov), against the recommendation of a new member account; see section 3.4 |
| AWS account, production | A new account of its own, from the first pilot customer on | Decided (Michael, 26 Dec); section 9 |
| Host names, encryption key, sign-in address, retention, play records | See section 9 | Decided (Michael, 26 Dec), DEC-55 |
| Media delivery | Direct from Sydney, no CDN | Michael, 24 Nov |
| Identity provider | Amazon Cognito in Sydney, after a short trial; Keycloak on the host if the trial fails | Michael accepted the recommendation, 24 Nov |
| E-mail | Amazon SES Sydney, when alerts are switched on | Michael accepted the recommendation, 24 Nov |
| Logs and monitoring | AWS CloudWatch first; a hosted product with an Australian region later | Michael accepted the recommendation, 24 Nov |
| Outside checks and paging | Better Stack, when there is a customer | Michael accepted the recommendation, 24 Nov |
| Availability target | 99.9%, at most 5 to 15 minutes of data lost, restore in 4 hours: for paying customers, not for stage 0 | Recommended, 24 Nov |
| Incident owner | Michael | Michael, 24 Nov |
| Native players | Linux only for now | Michael, 24 Nov |

DEC-13 and acceptance test NF-07 still name CloudFront and must be amended when this plan is
agreed.

## 2. Three stages

The system is single-host today: media is on local disk, the API and the media worker exchange
jobs through a shared folder, rate limits are in memory, and only one worker can run. Stage 0
deploys it with the production building blocks that work today. Stages 1 and 2 need code
changes first.

| Stage | When | Who uses it | Shape | Monthly cost |
| --- | --- | --- | --- | --- |
| 0. Internal test environment | Now, for about 2 months | TINNOX only, synthetic data | One small server, managed database, Cognito sign-in; S3 media in the second month | About A$70 |
| 1. Pilot | Before the first external customer | A few supervised customers | Stage 0 plus Melbourne backups, monitoring, e-mail and the security gates | About A$255 at 25 players (cost study, option A) |
| 2. Production | Before an uptime promise | Paying customers | Two API copies in two data centres, database with failover | About A$620 to A$870 at 25 to 100 players (cost study, option C) |

Stage 0 is not thrown away: it becomes the staging environment that every release passes
through first. Stage 1 is built beside it from the same templates and pipeline, with the
missing parts added, in an AWS account of its own (Michael, 26 Dec; section 9). Until that day
this section said that stage 0 would grow into stage 1 in the same account, against section 3.3.

## 3. Stage 0: internal test environment

### 3.1 Why deploy now

Production mode has never run. The API has start-up rules that only apply with
`NODE_ENV=production` (https origins, no development secrets, no development sign-in realm,
proof of MFA), and none of the following has been exercised: TLS, secure cookies, real
hostnames, the reverse-proxy headers, a deploy pipeline, migrations against a database that
keeps its data between releases, a managed database, or any sign-in provider other than the
local Keycloak. No container image exists for the API.

Each of these is an unknown that is cheap to find now and expensive to find the week before a
customer. Stage 0 also gives the Raspberry Pi check (CMS-4) and the Linux player a real HTTPS
server in place of an SSH tunnel to a laptop.

### 3.2 What runs

One EC2 instance in Sydney, running three containers:

- Caddy: TLS with free Let's Encrypt certificates; serves the portal and player bundles on two
  hostnames; forwards `/api` and `/player` on the portal hostname to the API; sends the security headers
  listed in `apps/portal/README.md`.
- The API (a new image).
- The media worker (the existing image, still with no network).

Beside the instance:

- PostgreSQL 17 on RDS, one zone, smallest size, not reachable from the internet, with the
  three roles and 7 days of automatic backups.
- A Cognito user pool in Sydney for sign-in.
- Media: on the instance's disk for the first month. In the second month an S3 adapter is
  written and media moves to a private Sydney bucket.

### 3.3 Stage 0 compared with production

| Part | Stage 0 | Production (stage 2) | Same building block? |
| --- | --- | --- | --- |
| AWS account, network, region lock | The existing account, shared with another server; Sydney only | An account of its own; Sydney, and Melbourne for backup copies only | Partly: the network is the same, the account is not, and the lock must name Melbourne |
| Hostnames and TLS | Real hostnames, https | The same hostnames pattern | Yes; the certificate holder changes from Caddy to a load balancer |
| Production mode | `NODE_ENV=production`, all start-up rules on | The same | Yes |
| API | One copy, the production image | Two copies of the same image | Yes, but one copy |
| Portal and player bundles | Production builds | The same builds | Yes |
| Media worker | The production image, one copy | The same | Yes |
| Database | RDS PostgreSQL 17, one zone, smallest size | RDS PostgreSQL 17, two zones, larger | Yes; only size and failover differ |
| Encryption of the database and the server's disks | AWS's default key | A key of our own (section 9) | Partly: the templates take such a key (`DataKeyArn`, `infra/aws/data-key.yml`), and the test environment stays under AWS's default key |
| Database backups | Automatic, 7 days, restore to any minute | The same, plus copies in Melbourne | Yes, without Melbourne |
| Media storage | Disk first, then a private S3 bucket | Private S3 bucket | Yes from the second month |
| Sign-in | Cognito, MFA required | The same | Yes |
| Secrets | Parameter Store | The same | Yes |
| Deploy pipeline | GitHub Actions: build, migrate, release, health check | The same, releasing to staging first and then production | Yes |
| Job hand-off, API to worker | Shared folder on the one server | Redesigned for two servers | No |
| Logs and monitoring | Container logs in CloudWatch, kept 30 days; no metrics, no paging | Central logs, metrics, paging | Partly: the logs are already central |
| E-mail | Off | SES Sydney | No |
| Load balancer and firewall | None | Both | No |

What stage 0 teaches:

- running in production mode, with TLS, real hostnames and the proxy headers;
- building, releasing and rolling back through a pipeline, including migrations on a database
  that keeps its data;
- whether managed PostgreSQL accepts the three roles (unverified today), and how to work
  without a database superuser;
- restoring the database from a backup: one timed drill costs cents;
- Cognito sign-in, MFA and member provisioning;
- secrets handling, the region lock, and the AWS bill;
- S3 media storage, once the adapter is written;
- the Linux player against a real server.

What stage 0 does not teach, because the parts are absent:

- behaviour with two API copies, and failover;
- performance under load (that needs its own test, a stage 1 gate);
- monitoring and being paged;
- e-mail delivery;
- the load balancer and firewall.

### 3.4 Cost

| Item | USD a month | AUD a month |
| --- | ---: | ---: |
| EC2 `t4g.small` (2 vCPU, 2 GB), on demand, US$0.0212 an hour | 15.50 | 23.20 |
| Server disk, 40 GB gp3 | 3.90 | 5.90 |
| Public IPv4 address | 3.65 | 5.50 |
| Daily disk snapshots, 7 kept | 1.00 | 1.50 |
| RDS `db.t4g.micro`, one zone, US$0.025 an hour, with 20 GB of storage | 21.00 | 31.50 |
| Container registry (ECR), about 1 GB | 0.10 | 0.15 |
| DNS zone in Route 53 | 0.50 | 0.75 |
| S3 media, second month, a few GB | under 1 | under 1.50 |
| Cognito, Parameter Store, IAM, Organizations, Budgets, one CloudTrail trail, Let's Encrypt, the first 100 GB of outbound traffic | 0 | 0 |
| **Total** | **about 46** | **about 70** |

Two months is about A$140. TINNOX's AWS account already exists, so the new-customer credits
do not apply. If 2 GB of memory proves tight, the server can be resized to a `t4g.medium`
(4 GB) in a few minutes for A$23 more a month.

Not in the table: a domain name (about A$20 a year). GitHub costs nothing while the
repository is public (section 8).

Stage 0 runs in the existing account "Tinnox Production" (Michael, 25 Nov), which also runs
an unrelated server. The recommendation was a member account of its own: it keeps the CMS
apart from whatever else TINNOX runs and gives it its own bill, and it costs nothing.
Production gets one (Michael, 26 Dec; section 9); staging stays here. In the shared account the
CMS has its own network, roles and key, and its resources carry the tag `project` =
`tinnox-cms`.

The account was a _project_ of AWS's sign-up experience of September 2026: AWS managed the
organisation and its policies. On 25 November Michael activated "advanced features", which
cannot be undone. TINNOX now administers the organisation (management account, "Tinnox
Production" and an identity administration account that AWS added), and the organisation's
policies are TINNOX's to keep or change. As read that day:

- The region policy is attached to the whole organisation and allows Sydney only, plus the
  global services that answer from two US regions. Melbourne is refused until the policy
  names it. An organisation policy does not bind the management account, so nothing is
  built there.
- Identity providers are no longer forbidden, so GitHub can take a role with no stored key
  (item 6 below).
- New accounts are created as member accounts in AWS Organizations.

### 3.5 Work to build it

The money is small. The cost of stage 0 is engineering time: my estimate is two to three weeks
of focused work for the first month's list, and about a week for the S3 adapter.

First month:

1. AWS account baseline: the existing account "Tinnox Production" (section 3.4), a root
   password and MFA on the management account, the organisation's region policy kept as it
   is (Sydney only), a budget alert, CloudTrail.
2. An image for the API, running the TypeScript source on Node itself, as the media worker's
   image does (section 8.3), on the worker's pinned Node 24 (CI uses 22).
3. A compose file for the server, and the Caddy configuration.
4. A database bootstrap for RDS: the three roles without the `tinnox_test` database and
   without a superuser, passwords from Parameter Store. RDS accepts the `BYPASSRLS` role
   (tested 25 Nov on the stage 0 instance; see `infra/aws/README.md`, section 5).
5. Cognito: a Sydney user pool with TOTP required; confirm it sends `auth_time`, honours
   `prompt=login` and proves MFA through `acr` or `amr`; a Cognito reader for
   `scripts/lib/idp.ts`; a replacement for `verify:oidc` (`infra/aws/verify-identity.sh`:
   settings and endpoints, without a scripted sign-in).
6. A deploy workflow in GitHub Actions: short-lived AWS credentials through OIDC (no stored
   keys), build and push images, then on the server stop the API, run migrations, start the
   API, check `/readyz`. Started by hand from `main` first; automatic on merge once trusted.
7. Secrets in Parameter Store. The migrator password is given to the migration step only; the
   API refuses to start if it sees it.
8. Create the first organisation and members with `provision-member`.
9. Point the Raspberry Pi at the real player hostname.

Second month:

10. An S3 implementation of the `ObjectStorage` interface in `packages/storage`, and the move
    of media to a private Sydney bucket.
11. One timed database restore drill.

### 3.6 Rules for stage 0

- Synthetic and internal data only. No customer data until the stage 1 gates pass.
- E-mail stays off. Production mode runs without it.
- The deploy workflow never runs for pull requests from forks and holds no long-lived keys.

## 4. What is needed now, and what waits

"Extra now" is the added monthly cost of doing a later item during stage 0.

| Item | Needed now? | Cost now | If deferred: when, and extra cost to do it now |
| --- | --- | --- | --- |
| Server, disk, IP address | Yes | A$35 | |
| Managed database (RDS, one zone) with automatic backups | Yes | A$32 | |
| TLS certificates | Yes | Free | |
| CI/CD and auto-deployment | Yes | Free while the repository is public (section 8) | |
| Cognito sign-in | Yes | Free | |
| Secrets store (Parameter Store) | Yes | Free | |
| Account baseline, region lock, budget alert | Yes | Free | |
| Daily disk snapshots | Yes | A$1.50 | |
| S3 media storage | Second month | Under A$1.50 | Needs the adapter written first |
| One database restore drill | Second month | Cents, once | |
| One outside uptime check (Better Stack or UptimeRobot free tier) | Optional | Free | |
| Container logs in CloudWatch (built that way on 25 Nov, instead of files on the instance) | Yes | Free under 5 GB a month | |
| Central logs and metrics (CloudWatch) | No | | Stage 1. Free under 5 GB a month, then about A$1 per GB |
| Paging (Better Stack paid) | No | | Stage 1. About A$45 |
| E-mail (SES Sydney) | No | | Stage 1. Under A$1; switched on in the order of section 8.5 of the operations checklist (CMS-35, CMS-27) |
| Backup copies in Melbourne | No | | Stage 1. A few dollars |
| Threat detection (GuardDuty) | No | | Stage 1. About A$5 to A$10 |
| Load balancer | No | | Stage 2. Extra now: about A$35 |
| Web application firewall | No | | Stage 2. Extra now: about A$15 |
| Second API copy, database failover | No | | Stage 2. Extra now: about A$350 or more, and it needs code changes |
| Datadog or Grafana Cloud | No | | Stage 2, if CloudWatch is not enough |
| Support-access feature (reason and audit row per access) | No | | Stage 1. Engineering only |
| Penetration test | No | | Before the first external customer. One-off, typically A$8,000 to A$20,000 (my estimate, not a quote) |
| Privacy statement, breach plan, customer terms | No | | Before the first external customer. Lawyer's fee |

## 5. Stage 1 gates: before the first external customer

- Backup copies in Melbourne, and a restore drill from them: the database, and the disk or bucket
  that holds the media.
- Central logs with a retention period, outside health checks, paging to a phone.
- E-mail through a reviewed Australian endpoint (CMS-35, CMS-27).
- The support-access feature (DEC-17).
- The 16-item pre-customer checklist in `docs/security/operations-and-release-checklist.md`,
  including the independent penetration test.
- The retention period for audit rows agreed, with the lawyer's answer, and the deletion of a
  departed customer built. The tool that deletes old audit rows may come later, on the terms of
  section 9.1 (Michael, 26 Dec).
- The choices of section 9 in place: the account, the encryption key, the sign-in address, the
  database's disk limit and its low-space warning, and the check of the domain's registration.
- A load test at the 500-screen target and a 24-hour soak.
- The ruleset on `main` (CMS-26) and end-to-end tests as a required check.
- The repository private, on the GitHub Team or Enterprise plan, and only once the conditions of
  section 8.2 are met: the owner's approval of release signing and of the production deploy
  survives the switch, and the required code scan can still run.
- The API image tested in CI as it is built (section 8.3; CMS-39, built 8 Dec).
- The production hostnames on the product's own domain (section 8).

## 6. Stage 2 gates: before an uptime promise

- The job hand-off between API and worker redesigned so it does not need a shared folder.
- Rate limits shared between API copies, or the per-copy limits accepted in writing.
- The alert check moved off the in-process timer, or its lock proven with the chosen pooler.
- A pooler, if one is chosen, carries prepared statements between server connections
  (PgBouncer from 1.21 with `max_prepared_statements` above 0; `packages/db/src/prepared.ts`)
  and the start-up settings of `createPool`.
- Two API copies in two zones behind a load balancer; database with automatic failover.
- Releases without a stop (expand-then-contract migrations), if daytime releases are needed.

## 7. The Poteto refactor

No conflict in substance. The refactor changes how application code is written; this plan adds
files that do not exist yet. The two meet in a few places:

| Where they meet | Poteto work | Deployment work | How to avoid a clash |
| --- | --- | --- | --- |
| `.github/workflows/` | Steps 36 and 37 add end-to-end workflows | A new deploy workflow | Separate files; do not edit `ci.yml` |
| `apps/api/src/config.ts` | Step 22 changes the loopback rule | New environment names for S3 (second month), the SMTP host list later | The first month needs no change here; the S3 names go in after group B merges |
| Job folder between API and worker | Step 22 adds a file-mode helper (CU-02), in progress | The server mounts this folder | Build the compose file after step 22 merges, or follow its modes |
| Sign-in code | Step 26 touches the callback's error handling | The Cognito reader is in `scripts/lib/idp.ts` | Different files; rebase whichever lands second |
| Migrations | Steps 22 and 31 and CMS-29 add migrations | The pipeline applies whatever is merged | No clash: this is the pipeline's job, and stage 0 data is disposable |
| Build id and reload notice | Step 44a | Useful after each deploy | Deployment does not depend on it |

Stage 0 does not have to wait for the refactor. Steps that add migrations or change the player
contract (22, 24, 31, 32, 38, 43, CMS-29) should land before stage 1, while there is no
customer data and no fielded player.

## 8. Open points, with a recommendation for each

### 8.1 Domain

A domain is required: production mode refuses plain http, a certificate needs a hostname, and
the session cookie is bound to it.

Decided (Michael, 25 Nov): the products use their own domain, `tinnox-one.com.au`, already
bought, and do not go under `tinnox.com.au`.

- Isolation: browsers treat every subdomain of `tinnox.com.au` as one site. A weakness in the
  company website, or in any other tool hosted under that name, would sit on the same site as
  the customer portal. A separate domain removes that exposure.
- Changing later is costly: a paired screen stores its credential under the player hostname,
  so moving the player to another hostname means pairing every screen again.

Layout, decided (Michael, 25 Nov):

| Hostname | Use |
| --- | --- |
| `app.test.tinnox-one.com.au`, `player.test.tinnox-one.com.au` | Stage 0, later the staging environment |
| `map.test.tinnox-one.com.au` | The public wayfinding map page of the test environment (`docs/wayfinding-plan.md` section 6.6, decision W10) |
| `player-releases.test.tinnox-one.com.au` | The file host that test devices download releases from |
| `auth.test.tinnox-one.com.au` | The sign-in pages of the test environment, once CMS-107 tries them (section 9.4) |
| `app.tinnox-one.com.au`, `player.tinnox-one.com.au` | Production |
| `map.tinnox-one.com.au` | Production: the public map page, printed in QR codes (Michael, 26 Dec; section 9) |
| `player-releases.tinnox-one.com.au` | Production: the file host built into every Linux device image (Michael, 26 Dec; section 9) |
| `auth.tinnox-one.com.au` | Production: the sign-in pages (Michael, 26 Dec; section 9) |
| `tinnox-one.com.au`, `www.tinnox-one.com.au` | No application. A redirect to the company website for now, a product page later |

The portal does not go on the bare domain: a cookie or a script on the bare domain can reach
every subdomain, and the bare domain is where a product page belongs.

### 8.2 Repository visibility

Decided (Michael, 24 Nov): the repository stays public and on the Free plan through stage 0.
CI and the ruleset on `main` are free while it is public. It goes private on the GitHub Team
plan before the first external customer; the points below are the reasons and the cost then.

- The repository holds commercial product code, and it also publishes the threat model and
  the lists of open review findings.
- Everything pushed so far has already been public, and going private does not withdraw
  copies anyone has taken. The secret scan in CI has kept credentials out.
- Cost on the Free plan: private repositories include about 2,000 CI minutes a month. The
  repository used about 10 minutes a run over about 22 runs a day in the last five days, or
  roughly 6,500 minutes a month at that pace. The excess is about US$27 (A$40) a month.
- Cost on the Team plan: US$4 a seat a month for 4 seats, with about 3,000 minutes included;
  at the same pace about US$37 (A$55) a month in total. GitHub's plan page lists protected
  branches for private repositories under Team, so the ruleset on `main` (CMS-26) needs it.
- The pace above is an unusually busy week. Cancelling superseded runs and skipping CI for
  board-only commits would cut it.
- An approval step on deployments ("required reviewers") is not available for private
  repositories below GitHub Enterprise. The deploy workflow is started by hand from `main`
  instead, which gives the same control only while one person can start it. That is not so today:
  three accounts have write access.
- **Going private would remove the owner's approval of three workflows** (Michael's review of 26
  December 2026, and the two reviews after it). On the Free, Pro and Team plans, required reviewers
  and wait timers work for public repositories only (GitHub's documentation, read on 26 December
  2026). Today only that reviewer holds:
  - **release signing**, whose every run needs Michael's approval (DEC-39 U1). The signing role in AWS
    trusts any job that names the environment `player-release-signing`
    (`infra/aws/release-signing.yml`);
  - **the deploy**, whose role trusts its environment in the same way (`infra/aws/delivery.yml`) and
    controls the server and the customer database;
  - **the player image release** (`player-image-release`), whose tag rules stay.
- **So the repository does not go private until** the approval of signing and of the production deploy
  is held by GitHub Enterprise, which keeps required reviewers for private repositories, or is
  enforced outside GitHub, for example by a condition on who started the run in the AWS roles' trust.
- **The rehearsal must run without GitHub's reviewer.** While the repository is public, that reviewer
  makes every run wait, so a rehearsal here would pass whatever was built. It runs in a private test
  repository on the chosen plan, or through an environment with no reviewer and a test role that can
  sign and deploy nothing. It includes a run started by another writer and a re-run by another
  writer, because a re-run keeps the name of whoever started the first. `player-release.yml` has no
  run that stops before signing, so it is not used for this. The rehearsal is repeated right after
  the switch, with the real roles closed until it passes (CMS-191).
- **The required code scan needs a paid licence on a private repository.** The CI job "Semantic SAST"
  uploads to GitHub code scanning, which a private repository has only with GitHub Code Security
  (US$30 a month for each active committer). The ruleset on `main` and the guard of Deploy and
  Player release require that job, so without the licence nothing could be merged, deployed or
  signed. Buy it before the switch, or decide first what replaces the job. Secret scanning and push
  protection stop as well without GitHub Secret Protection (US$19); the gitleaks job stays.
- **The cost figures above are out of date.** In the week of 19 to 25 December the repository had
  430 CI runs and 326 end-to-end runs, at roughly 50 billed minutes each. One of the reviews
  estimates US$373 to US$994 a month on Team against US$159 to US$780 on Enterprise at the pace of
  the last two weeks, because Enterprise includes US$300 of runner time a month and Team US$18.
  Measure again before choosing the plan, and compare the totals.

### 8.3 How the API image runs: `tsx` or a compiled build

The API is written in TypeScript, and Node runs JavaScript, so the code has to be converted.
There are two ways:

- `tsx` converts it in memory each time the API starts. This is how the API runs today in
  development and in every test. It needs no build step, but it puts a development tool and
  all development dependencies into the production image, and start-up takes a few seconds
  longer.
- A compiled build converts it once, in CI, and the image holds only JavaScript and the
  production dependencies. The image is smaller, starts faster and has less in it to attack.
  It needs a build set up for the monorepo's shared packages, which does not exist yet.

Decided (Michael, 25 Nov): no compiled build for stage 0; a compiled build before stage 1.

As built (25 Nov): the stage 0 image needs neither. Node 24 runs the TypeScript source
directly by removing the types as it loads each file, which the repository's settings allow
and the media worker's image already does. So the image holds production dependencies only
and no development tool. What remains for stage 1: CI tests the API through `tsx` on Node 22,
so either CI tests the image as it is built, or the compiled build replaces it.

As built (8 Dec, CMS-39): CI tests the image as it is built. The CI job "Shipped API image"
builds the API, release and worker images with the command Deploy uses
(`infra/deploy/build-image.sh`), on arm64 as Deploy does, migrates a database with the release
image, requires the API image to refuse development settings in production mode, starts the
API image with the container options of the server's compose file (read from it) and the
worker through that file, and runs the live check (`apps/api/scripts/live-check.mjs`) through
them (`scripts/image-check.sh`). Deploy's guard requires that job green on `main`. What it does
not cover: the API runs with development settings (plain http, no TLS to the database, so the
RDS trust bundle is unused), on the runner's network rather than the server's bridge, and
the provision target and the web image are tested by no job. A compiled build was not added: it would need an emitting
build for the API and the five packages (their `exports` point at TypeScript source), a
second set of package entry points, and tests run against the output, and would still leave
the image itself untested.

### 8.4 Settled

- The AWS account exists and has an organisation; people sign in through Google (Michael,
  24 Nov).

## 9. Choices that are hard to change after launch

Michael answered these on 26 December 2026, each from written options with a recommendation
and the cost of changing later. The words in quotation marks are the option chosen. The
register row is DEC-55. Opus 5.6 checked the recommendations against the code and templates
before the answers. Fable 5.2 did not (its usage limit). Michael reviewed the pull request the
same day, and two more reviews, by Opus 5.6 and Opus 5.5 at maximum effort, read it after that.
Where a finding touched an answer, Michael was asked again, and the table holds the later answer.

### 9.1 What is decided

| Topic | Decided | What changing it later costs |
| --- | --- | --- |
| Domain and host names | "Yes, check holder first". `tinnox-one.com.au` is kept for good. `map.` and `player-releases.` are final beside `app.` and `player.` (25 Nov). Before the first printed code or production device image, Michael checks that the company is the registered holder, under the name and ABN the registry holds (a mismatch makes a .com.au renewal fail), that automatic renewal is on with a payment method that will not lapse, and that the name is protected against a transfer: Registry Lock where the registrar offers it, otherwise two-step sign-in on the registrar account, a short named list of who can open it and a company mailbox as the contact ("Lock, or safeguards"; .com.au names generally have no ordinary transfer lock). The registrar and DNS account can also repoint every name, so its sign-in matters whichever applies | The old name must stay alive. **`map.`:** for as long as any sign hangs. The part of the address after `#` survives a redirect, but neither the edge nor the API serves a second map name today (`apps/api/src/routes/map.ts`), so it is a small build job. **`player-releases.` and `app.`:** built into each device image; the server behind the name can move by DNS, but a new name needs a new image on every device. **`player.`:** every browser screen is paired again (section 8.1) |
| AWS account | "Its own new account", from the first pilot customer on. The test environment stays. The release signing key may stay in the existing account, as long as that account is never closed, the owner's approval of each signing run is kept (section 8.2), and only people trusted to sign production releases are administrators there ("Limit administrators"): an administrator can rewrite the key's rules (RES-121) | The database, media and secrets are copied with an outage, and e-mail sending is approved again. A Cognito pool cannot be moved: it stays behind, or everyone sets up their sign-in again, and each person's row must be linked to the new identity by a tool that does not exist |
| Encryption key | "Our own key" for the database and "every disk" of the server: the data disk, and the system disk, which holds the API's settings file with the database password, and the swap file. Apart from the key that protects the secrets, with a 30-day wait before deletion. US$1 a month at first, US$3 after two yearly rotations. The wait protects the data, not the service: a key that is disabled or waiting for deletion stops working at once | The key of an existing database or disk cannot be changed. The data disk is made again from a snapshot copied under the new key, and the system disk by replacing the server. A new database is built from a copy, with an outage, and then brought back under the template by hand. Under the default key, automatic backups cannot be copied to another account |
| Sign-in address | "auth.tinnox-one.com.au", tried on the test environment first and in place before the first person outside TINNOX signs in. Sign-in traffic passes through AWS's worldwide network. The user pool is in Sydney; that does not show where sign-in is processed (section 9.5) | Cheap until the first company sign-in (SSO), Google sign-in or passkey. After that, each of them is set up again |
| A customer who leaves for good | "90 + 90, started by staff": 90 days locked, a notice, at least 90 more days, or sooner on written request. A TINNOX person starts the deletion and switches the public maps off in the same step. No contract promises it until the tool exists and the lawyer has read the wording | Deleted data cannot be recovered, and a promise in a contract is hard to take back |
| Audit records | "Keep all until lawyer answers": nothing deleted, no write-once storage switched on. The period is needed before the first customer. The tool that deletes old rows may come later: Michael owns it ("6 months ahead, you own it"), and it is built and tested at least 6 months before the oldest production row reaches the period, or before the first customer if the period is under 12 months | Deleted rows are gone. Write-once storage in its strict mode cannot be shortened |
| Daily play totals | "25 months for everyone"; which plan may see how much is decided later. Play records stay at 93 days, and so do today's 15-minute and UTC-day totals. For older days: "B: local-day totals" (27 Dec), one total per screen, item and day on the screen's own clock. About 1.6 GB, or US$0.20 a month, for 100 ordinary screens once 25 months has built up | Deleted totals cannot be rebuilt once the records are gone. The time within an old day is gone too, so finer totals chosen later would cover only the last 93 days. An old day keeps the zone it was counted in, when the site's zone is changed later |
| Play records table | "Later, at 100 million rows": about 250 ordinary screens, or about 31 screens with four zones running all day | Small while the table is small; see 9.2 |

Already right in the templates and not asked again: people sign in with their e-mail address,
upper and lower case are the same, and the pool does not require an e-mail attribute (DEC-44).
Cognito fixes these three when the pool is created. The authenticator app, passkeys and Google
sign-in can be added later. That covers what CMS-107 needs from the pool.

Fixed when the environment is created, with no real choice to make: its short name is
`production`, which the signing stack already uses, and its network range must differ from
stage 0's `10.64.0.0/16` so that the two can be joined later, for example `10.65.0.0/16`.

### 9.2 The play records figure

- **402 million rows at 1,000 screens is right as arithmetic.** One zone with 10-second items for
  12 hours a day gives 4,320 records a day; times 93 days and 1,000 screens is 401.8 million. It
  is derived, not measured. Four zones for 24 hours give 8 times as many.
- **The disk is larger than the design says.** With the report index and the totals tables the
  estimate is 200 to 270 GB at 1,000 screens, not 108 GB. At 250 screens it is about 50 to 68 GB,
  and `MaxStorageGiB` defaults to 50, so the disk would fill before 100 million rows. The
  25-month totals add about 16 GB at 1,000 screens and 4 GB at 250, scaled from the size of
  `play_day` measured for 93 days.
- **Partitioning later works.** Tried on 26 December 2026 on PostgreSQL 17 with a simplified copy of
  the table holding 2 million rows: a check constraint validated and a unique index built while
  the table stays in use, then the old table attached as the first partition in one transaction
  of about 30 ms. Inserts, the totals trigger and row-level security were in place afterwards.
  The migration runner refuses `CREATE INDEX CONCURRENTLY`, so the index needs a step of its own,
  and `tinnox_app` cannot create partitions, so a scheduled job must.

### 9.3 Questions for the lawyer

These wait for legal advice. This plan takes no position on them.

1. Does the Privacy Act bind TINNOX, and in which role for the customers' data (Q20)?
2. What are the shortest and longest periods for audit records, support-access records, billing and
   licence records? Is there a basis for the proposed 24 months and 7 years (DEC-18)?
3. What may a contract and the privacy statement promise about deletion, and how do they describe
   backups? Final and manual database snapshots do not expire by themselves.
4. How long may the name of a removed member be kept? The row and the name stay today.
5. Must a published picture be removable when a person in it asks? No role can delete a publication
   today.
6. How long may the keyed address fingerprint of a failed map link be kept
   (`docs/wayfinding-privacy-draft.md` section 4)?
7. May, or must, a departed customer's audit rows be kept after the rest of their data is deleted, and
   for how long? The database ties every audit row to the organisation's own row, so while one stays,
   the organisation's row and name stay too.

### 9.4 Work that follows

Michael agreed these six on 26 December 2026 ("OK, approved"). The board says where each stands.

| Card | Work | Needed before |
| --- | --- | --- |
| CMS-191 | The production account: people's access, `infra/aws/account.yml` first (the action record starts only then), the region policy to name Melbourne, and Melbourne switched on for the account (AWS leaves it off in a new one; the management account switches it on), the image and deploy stack, and a deploy workflow that can release to a second environment (it is written for `test` only). Before the repository goes private (section 8.2): the owner's approval of release signing and of the production deploy, held without GitHub's reviewer, with its rehearsal; until then a first step in the sign job and in the production deploy that fails when the repository is private; and the code scan's licence or its replacement | The production environment is created; the second part, before the repository goes private |
| CMS-192 | An encryption key setting in `infra/aws/database.yml`, and in `infra/aws/environment.yml` for the data disk and the system disk. The nightly snapshot role needs the right to use the key, which AWS's managed policy does not give it (AWS documents this; not tried here). A failed snapshot raises no alert today. The key's policy refuses a deletion wait under 30 days, and an alert fires when the key is disabled or its deletion is scheduled. Settle at the same time the key of the database's master password and the key in Melbourne for the copies | The production environment stack is created: it makes the disks, and the database stack comes after it. Then check the key ids of both disks and the database, and see one nightly snapshot completed under the key before the first customer |
| CMS-107 | The sign-in address. First on the test pool, as `auth.test.tinnox-one.com.au`, which needs an address record on `test.tinnox-one.com.au`. It is not a trial beside the old address: from the API's next restart every test sign-in uses the new one, so its DNS and certificate come first. Then production, with an address record on the bare domain. Each needs a certificate in AWS's US East region. In the same step: the setting and the `SignInPages` output of `infra/aws/identity.yml`, and `infra/aws/verify-identity.sh`, which compares with AWS's address | The first person outside TINNOX signs in |
| CMS-193 | Production's own numbers: the database's disk limit and a low-space warning, the days of backups, and the days of server logs (30 today; DEC-18 proposes 90) | The first external customer |
| CMS-194 | Play totals kept 25 months, one per screen, item and day on the screen's own clock: a new table (a migration), a job that fills it before the 15-minute totals of that day are removed, and a setting of its own, because today one setting covers the play records too and stops at 366 days. A short design first: when a day is closed (a record may arrive 8 days late), which zone a day gets, and how a report across the 93-day edge counts each day once. 93 days (31 for several screens) limits how long a report's period is, not how old it may be, so a period of any age can be asked for today. In the same release, the report, both exports and the portal's form refuse or clearly mark a period older than what is kept for it: 25 months for the summary, 93 days for the detail file. Tests: the Melbourne case of the review, a daylight-saving change, a late record, a changed zone, and a period across the edge | About 90 days after the first customer's first play |
| CMS-195 | The tool that deletes a departed customer: a design first. It says what stays while the audit rows must stay (those rows, and the organisation's row they refer to), where the deletion's own audit row is written, and that the contract's wording matches | The first external customer |

For the Linux player's own plan, not listed as work here: the production file host's stack was
created on 26 December 2026 in the existing account, beside the signing key (CMS-79), and may stay
there on the same terms, or move later by DNS; no production device image
exists, since CI builds images for the test address only; and a device trusts only the certificate
authorities built into its image, so a later certificate for `app.` or `player-releases.` must
come from one of those.

### 9.5 Where sign-in is processed

Corrected on 26 December 2026 after Michael's review. The option chosen said that accounts and
passwords stay in Sydney. That was too strong. What is known:

- The user pool, which holds the accounts, is in Sydney.
- The sign-in pages on an address of our own are served through CloudFront, AWS's worldwide
  network, which ends the encrypted connection at its edge. So what a person types there, the
  password included, may be handled outside Sydney on its way to the pool.
- AWS's page on custom sign-in addresses does not say where those requests are processed.

So no document, contract or privacy statement may say that sign-in is processed only in Sydney
until AWS has confirmed it. The question is part of the provider review
(`docs/security/operations-and-release-checklist.md` sections 4 and 5, item 4).

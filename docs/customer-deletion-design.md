# Deleting a departed customer's data (CMS-195)

29 December 2026 · Part 1 · **Proposal awaiting the owner's answers** · Checked against
`5c66dd693`, through migration 0043. No part of this note authorises a deletion.

**Staff cannot undo a deletion once the start transaction commits.** Recording a notice leaves
the service running. Starting deletion closes the customer's public map links, ends access
and records the target in one transaction. If work stops after that, the organisation stays
closed. Staff resume the same case and check both the database and the disk before recording
completion.

[DEC-55 E and F](decisions-2026-11.md) and the [deployment plan, §§9.1, 9.3 and 9.4](deployment-plan-2026-11-24.md)
settle the policy. After 90 days locked, give notice, then wait at least another 90 days. A
written customer request can bring deletion forward. A TINNOX person starts it. No timer,
portal control or self-service. Publications go. Every audit row and its organisation row stay.
Audit expiry belongs to another card. No contract promises deletion yet.

## 1. Decisions for the owner

Each recommendation below is open. Record a dated answer **in this table on main** for every
row, including any changes to the proposal. Part 2 also needs an explicit instruction to start.
A recommendation, comment or merge supplies no answer.

| # | Question | Recommendation and consequence | Owner's answer |
| --- | --- | --- | --- |
| 1 | How do staff prove the two waits and the notice? | Count full 24-hour periods on the database clock. Staff send the notice to a verified authorised contact, keep delivery evidence in the case, then record it with this command. Start the second wait at recording. A missed or failed notice delays deletion. | Open |
| 2 | Who can ask for earlier deletion, including in try-out? | Verify a written request from an authorised customer representative independently. It waives both waits and the notice only. Require this route for an organisation that has never had cover. Refuse active or future cover on either route. | Open |
| 3 | Who checks the target and starts the work? | Two different TINNOX staff check the environment, id, exact name, authority, dates, billing and holds. One runs it. Record both work ids and one opaque case number. Typed ids alone cannot prove two people approved. | Open |
| 4 | What stays identifiable? | Subject to §8, replace the organisation name with “Deleted organisation” at completion. Keep the original id, creation time, disabled switches and minimum deletion record. Delete even removed members and their names. Old audit ids will no longer resolve to names. | Open |
| 5 | What happens to billing and a late payment? | Clear open invoices, renewals, disputes and outstanding payments with staff first. Remove the CMS billing link at the first commit and the other CMS licence and offer rows in the purge, subject to legal clearance. Reconcile late money by hand. Never reopen the old id. | Open |
| 6 | May all customers have a maintenance pause? | Announce a pause to drain uploads, requests and jobs and close access, then reopen for everyone else before the large deletes. Screens can keep cached content. If uninterrupted service is required, design per-organisation draining before building. | Open |
| 7 | Which people and machines get the exceptional access? | Keep the migrator in CloudShell. Approve only the scoped trigger exceptions in §4, the existing definer rights in §5 and a fixed, staff-only file operation on the server in §6. No new database grant. | Open |
| 8 | What proves completion, including after a restore? | Require a fresh result from the correct disk, zero remaining in-scope rows and one final audit event. Keep the case register separately from both backups. Block reopening after a restore until all affected cases have been reconciled. | Open |
| 9 | Who follows up copies and accepts the remaining risks? | Assign the case owner to track identity accounts, devices, providers and snapshots separately. Have the TINNOX owner decide the limits in §8 and assign a dated review before use. | Open |

## 2. One command and one runbook

Staff run `org-delete` through `infra/aws/provision.sh` from the released checkout. The
runbook belongs in `infra/aws/README.md`. There is no bulk selector, name search, force
option or hand-written SQL step.

| Mode | What staff do and what the command returns |
| --- | --- |
| Plan (default, also `--dry-run`) | Supply one environment, canonical lower-case organisation UUID and exact name. Show state, lock and notice instants, earliest permitted instant, blockers, counts by table, processing jobs and media bytes. Mark file facts unchecked unless inspected read-only on the correct volume. No changes, notices, audit writes, service stops or file creation. |
| Record notice (`--record-notice`) | After confirming delivery, give the case reference and staff id. Recheck the first wait. Stamp the current lock and database time with an audit event. Repeating the same case for the same lock keeps its original time. |
| Apply (`--apply`) | Require the same target, case, executor and different approver. Choose exactly one basis, `--after-notice` or `--written-request`. Read the name privately and require re-entry of the target id after showing the environment, counts and irreversible effect. Never take a path or a list of ids. |
| Resume (`--resume`) | Run the same command with the same id and case, fresh staff checks and explicit confirmation. Read the committed state. Continue from the first outstanding check. Never start a second case or ask staff to undo the first. |

Use `--org`, `--request-ref`, `--executed-by` and `--approved-by` as in the other staff
tools. Restrict the case number to a fixed non-secret format such as `DEL-123456` and staff
ids to short assigned codes. Reject duplicate or conflicting options and missing evidence.
Keep the correspondence, recipient, approval, billing checks and reason outside the CMS. No
names in shell history, job output or logs. A wrong name and a missing id give the same refusal,
without echoing the stored name. A completed case is looked up by id and case alone, since its
name may have gone. It cannot authorise work on a new organisation with the same name.

**Eligibility.** Use `licenceStateOf` in `packages/domain/src/licence.ts:99` over all grants,
including trials. Cover includes its start and excludes its end. Ignore void periods. Check
separately for any non-void future grant, even during a gap. Without one, the ordinary route
requires `locked`. Its start is the latest end of started, non-void cover. No such cover means
`tryout`, however old the account. The deletion record takes precedence once started, even
after every grant is gone.

A notice is valid only for the same case and uninterrupted lock. The ended and parked e-mails
in `licence_notice` concern playback, so neither starts this clock
(`db/migrations/0035_licence_notices.sql:214`). No backdating. The notice time must be at
least 90 full days after that lock began. Deletion must be at least 90 full days after the
recorded time. For example, a notice recorded on day 110 makes day 200 the earliest start.
A renewal invalidates the notice. A new lock needs both waits again. A bounce or doubt about
the recipient closes that case. A fresh notice under a new case replaces the previous notice
before deletion starts and resets the second wait. A written request needs its own evidence
even for a trial. An unverified request, missing reference, unresolved hold or
payment uncertainty stops both routes. These human checks cannot be inferred from row counts.

## 3. Closing access without a race

The licence gate still allows reads, removals and some emergency writes
(`apps/api/src/auth/permissions.ts:71`). A signed-in member, a player past its credential
check, an upload being inspected or a queued mail can outlive a licence check. A plan is never
permission to apply.

1. **Before any change**, check the case against the customer record and record the intended
   action outside the restore set (§7). Resolve any return of data first. Reconcile Stripe
   against the grants, close payment routes and confirm there is no unsettled invoice. Stop on
   doubt. Do a fresh plan and compare the live schema with §5. An unclassified table or
   unexpected schema version blocks the start. Arrange exclusive maintenance with no deploy,
   restore or competing staff work on the target.
2. **Drain.** Hold new traffic at the edge, including player, map and webhook requests. Finish
   in-flight work, let validation finish and flush map counts. Stop all API processes, including
   one-off jobs, and the worker. Check the correct host, mounts, stopped writers and empty
   exchange (§6). A timeout, an unknown writer or any processing row for the target stops the
   start. A licence lock alone cannot drain a file write or a cached response.
3. **Decide again in the first transaction.** Resolve the exact target as in §4. At
   `READ COMMITTED` take `takeLicenceTurn` first, then `lockOrgMembership`, then lock and
   re-read the organisation row. Use `databaseNow` after the wait. Re-read name, case, flags,
   notices, grants, pending work and eligibility before changing anything. Use the same payment
   lock for recording notice. See `scripts/lib/licence-records.ts:89` and
   `db/migrations/0043_licence_payment.sql:293`. A payment or staff grant committed first now
   blocks deletion if it adds current or future cover. A timeout rolls the transaction back.
4. **In that transaction**, mark the case started, switch off wayfinding and web pages, remove
   the billing link, mark every active member removed, revoke every live player registration
   with the existing `operator` reason and remove the access rows in §5. Leave earlier
   revocations intact. Commit with the audit events in §7. There is no interval
   in which deletion has begun but a public code still opens. The public lookup already requires
   the switch (`db/migrations/0027_wayfinding_maps.sql:569`). An old map already on a phone
   is a separate copy.
5. **Before reopening**, check those effects and complete the file step. Leave the target closed
   on any interruption. Reopen the other customers after proving the target has no live way in,
   no processing row or pending file and the release understands the marker. A failed start
   with confirmed rollback leaves the customer unchanged. An unknown commit needs a fresh read
   before any restart decision.

If deletion wins the lock, a waiting payment can no longer add a licence. A duplicate may
find its earlier grant, and a new payment finds no matching `billing_account`
(`db/migrations/0043_licence_payment.sql:298`–318). A later webhook finds no organisation
(`apps/api/src/routes/stripe-webhook.ts:259`). Reconcile delayed messages and money
with billing staff under [the operations checklist, §7.8](security/operations-and-release-checklist.md).
Never transfer the old customer id to someone else. A payment made externally but still unknown
to the database is a real limit (RES-164).

Every staff writer must recheck the marker **under the lock it shares with the start**. Licence,
offer and billing commands check after the payment lock, people and owner recovery after the
membership lock, contacts, feature switches and display assignments under the organisation row
lock before their own writes. Remove pending invites at start, including any personal fields.
Keep the closed id out of ordinary licence lists and provisioning. A returning customer needs
a new id. The alert, licence-notice and copied-player jobs must skip marked rows before doing
any work, including building staff mail. All three currently enumerate organisations
(`apps/api/src/alerts.ts:100`, `apps/api/src/licence-notices.ts:283`,
`apps/api/src/copy-episodes.ts:64`). Keep the pre-start drain for work already in memory,
including `apps/api/src/map-counts.ts:14`. No old release may be restarted over a deletion.

## 4. Database authority and migration

**One new migration**, next free number on main (0044 at this review). Do not edit history.
Add nullable fields on `organization` for the notice reference, recording time and lock it
covered, then the deletion reference, basis, start, file verification and completion times.
Only the notice route must match the notice reference. A notice alone leaves access unchanged.
Constrain the pairs, order of times and both switches off from start onwards. A small invoker trigger
prevents clearing or changing a started case, reversing a stage, or changing the closed row.
Allow the neutral name only at completion. Keep evidence out of those columns. The existing
table-wide reads by the app and definer include new columns. Store only facts suitable for that
visibility. A marker written only by the migrator is authoritative. The app can insert an
audit row, so an audit action alone can never authorise deletion.

| Boundary | Required behaviour |
| --- | --- |
| Login | `connectMigrator` checks both session and effective user (`packages/db/src/migrate.ts:90`). Refuse a superuser, role substitution and runtime login. Check again after a reconnect. Keep the migrator connection in CloudShell over the port forward (`infra/aws/provision.sh:21`). Never pass it to the server, API, worker, player or file helper. |
| Target | Follow `scripts/lib/provision.ts:266`. Inside `changePreOrg`, use `asDefiner` for one parameterised id **and** exact-name match. Return the row's own id as `org_id`. Enter that `OrgId` once. No cast, `newOrgId`, free-form SQL or id from a file. Use `changeOrgAsMigrator` for subsequent steps with the resolved id. |
| Plan | `readOrg` requires an existing `OrgId` and its handle cannot switch roles. Use the database package's existing transaction machinery (`packages/db/src/tx.ts:197`) to provide a migrator-only read-only lookup and exceptional counts, then `readOrg` for ordinary counts. No new opener in the runtime entry. Prove the plan refuses an attempted write. |
| Scope | Keep forced row security and existing policies. Every tenant statement uses the scoped handle and its own organisation predicate. Each changing transaction locks the organisation, verifies the id, case and expected stage again, and stops on any mismatch. Acquire any payment and membership locks first in §3 order. No network or human wait inside a transaction. |
| Publication exception | Point only the three immutability row triggers on `publication`, `publication_asset` and `publication_map_asset` at a dedicated invoker function. Permit **DELETE only** during the publication step, after file verification. Still reject all updates and truncates. Keep the insert guards intact (`db/migrations/0001_schema.sql:310`, `db/migrations/0030_wayfinding_on_screens.sql:137`). |
| Last active Owner | In `membership_guard` preserve the organisation check, isolation check, lock, count and removed-member protections (`db/migrations/0013_roles_and_members.sql:96`). Permit only the start step setting that Owner's removal time to the recorded start, without changing role or other fields. No demotion, reactivation or direct deletion of the last active Owner. Later delete only already removed rows. |
| Audit | Leave `public.reject_change`, `audit_event_no_update`, the database stamp, grants and policies untouched. The audit trigger shares that function today (`db/migrations/0001_schema.sql:386`). No deletion step targets audit data. The owner retains existing administrative power to delete rows for retention or alter DDL. The tool cannot protect against a malicious schema owner (T14). |

Both exceptions require **all** of the following, checked inside the trigger. The login and
current role are both `tinnox_migrator`. The old row, transaction organisation and explicit
transaction-local deletion target agree. The matching organisation has started that same case,
has not finished and is at the right stage. The tool sets the target, case and step locally
only for that transaction. Fail closed on null, missing, invalid or stale values. The command
sets the start step only when it first marks the row and the publication step only after
checking the preceding groups. A custom setting can be copied by the app. It proves no
identity. A marked organisation alone grants no exception to an ordinary migrator session.
Keep functions schema-qualified with a fixed
search path and no public execute. No disabling triggers, changing replication mode, role-wide
switch, cascade truncate or bypass of foreign keys.

**No new role, database grant, policy or `sec.*` function.** Every `sec.*` function must be
executable by the app (`packages/db/src/schema-invariants.ts:119`). A privileged delete there
would hand it to the API. A blanket maintenance switch would reach other customers. The
exception instead checks each row. The owner can deliberately reproduce the approved path,
so protect and review access to the controlled host.

The migration's locks line must cover the exclusive lock and validation of the organisation
table and the locks to replace the row triggers. Use nullable columns without a rewrite,
change no historical data and take no index-build lock on play records. Run while quiet,
under the runner's timeout. Apply before deploying the compatible release and enabling the
command. Test the upgrade with existing rows and the new state entirely unset.

## 5. What goes, in dependency order

Inventory through 0043. Read each line left to right. A row includes soft-deleted, failed,
expired, revoked and historical instances. A group may take many transactions. No table is
emptied globally. The same inventory drives the plan, remaining counts and final check.

| Step | Rows of this organisation | Reason or check |
| --- | --- | --- |
| Start, §3 | `session`, `pairing_session`, `pairing_claim_failure`, `member_invite`, `alert_recipient`, `licence_contact`, `billing_account` | End sessions, pairing, invites, confirmation links and payment routing. Keep the member and registration rows for their dependants. |
| Files, §6 | All objects under the verified organisation directory | Includes files for which no row remains. |
| Plays | `play_record` then `play_batch`, then `play_quarter`, `play_day` | Both totals are independent of record deletion. Count empty batches too. |
| Screens and messages | `heartbeat_log`, `display_delivery`, `display_alert`, `display_update`, `emergency_delivery`, `emergency_target`, `emergency_message`, `licence_notice` | Delivery refers to publications, registrations and emergencies. Licence notices can refer to screens. Copied-player state in delivery goes with it. |
| Publications | `publication_map_asset`, `publication_asset`, `publication` | Remove both kinds of binding before the manifest, and before map versions, screens or media. |
| Screen records | `player_registration`, `display_tag`, `display` | Include parked and deleted screens. Remove assignments before their content. |
| Content | `schedule_event`, `schedule`, `layout_zone`, `layout`, `playlist_item`, `playlist`, `app`, `media_tag`, `tag`, `media`, `folder` | Includes scheduled layouts, directories, web addresses, fallback images and document pages. Delete pages before parents and apps before fallback media. |
| Maps and sites | `wayfinding_link_day`, `wayfinding_closure`, `wayfinding_link`, then **together** `wayfinding_map_version` and `wayfinding_map`, then `site` | Includes drafts, hidden content, published and already deleted maps. |
| Licences and people | `licence_grant`, `licence_offer`, `membership` | Grants refer to offers. Delete each organisation's offer chain together, likewise members referring to their removers. Check for failed claims before losing the member ids. |
| Retain | `organization`, `audit_event` | Keep every original audit event unchanged, including unscoped events. Only the organisation id is a foreign key. Member and player ids survive as values (`db/migrations/0001_schema.sql:367`). |
| Outside the target | `login_state`, unassigned pairings, `player_release`, `player_channel`, `schema_migrations` | No customer key for login state or pending anonymous pairings. Leave normal expiry alone. Releases, channels and schema history are shared. Never infer ownership from an address, token or time. |

**Rows the table owner cannot see.** The four pre-organisation tables have forced row security
and no policies (`db/migrations/0001_schema.sql:446`). A zero as migrator proves nothing
([PostgreSQL 17 row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)).
For plan, deletion and verification use the existing `asDefiner` switch on the **same**
transaction (`packages/db/src/definer.ts:111`, grants in 0001:494 and 0019). Limit session and
pairing-session operations to the resolved org id, including completed and expired pairings.
A pairing still naming a display blocks its deletion. For claim failures use only membership
ids joined to that organisation. Count and remove them before members, verify zero while the
join still works and retain the cascade as a backstop. Ignore `login_state` entirely. No
selection or deletion by guesswork if an association is inconsistent. Reset the role before
tenant work or audit. Never return tokens, names or fingerprints.

**The map cycle.** A published map points to one of its own versions and each version points
back. Both foreign keys are immediate. Clearing the pointer fails on a deleted map
(`db/migrations/0027_wayfinding_maps.sql:169`, 262, 314). Delete a selected map and *all* of
its versions in a single statement using two data-changing common table expressions over the
same preselected organisation and map ids. Neither depends on which executes first. Check
both returned counts. The [statement boundary](https://www.postgresql.org/docs/17/sql-set-constraints.html)
and [shared snapshot](https://www.postgresql.org/docs/17/queries-with.html#QUERIES-WITH-MODIFYING)
matter. Separate statements in one transaction are insufficient. Keep the map guards and
foreign keys unchanged.

**Large customers.** Work screen by screen, selecting up to 500 remaining batches by receive
time and id, deleting their records by batch key, then those batches, committing with actual
counts. That is normally at most 50,000 records. The batch's declared size alone cannot prove
its child count. Bound the child selection too, leaving a non-empty batch for the next pass.
Use bounded key selections for totals, heartbeats, assets and publications. No offsets or
persistent physical row addresses. Repeat from remaining rows and check for zero even after
a short round. The hourly cross-organisation purges are unsuitable (RES-122). If housekeeping
wins a row, count only what this command removed.

The key from plays to publications contains organisation and display as well as publication.
Empty plays **before** deleting any publication. The report index starts with organisation
and display, the batch index with batch. There is deliberately no publication-first index
(`db/migrations/0021_play_records.sql:211`–239). Foreign-key probes can still scan the other
customers' records for each parent. Test the actual deletes after repeated executions, when
the plan can change. Try discouraging sequential scans **only inside the parent-delete
transaction** if needed, never globally. This [planner setting](https://www.postgresql.org/docs/17/runtime-config-query.html#RUNTIME-CONFIG-QUERY-ENABLE)
cannot guarantee an index scan. Bound statement time, pause on pressure or lock failures,
check disk headroom, WAL and vacuum progress. If the measured plan remains unsafe, stop and
bring a separately costed index proposal back for review.

## 6. The file operation

The server holds the media and job volumes (`infra/deploy/compose.yml:66`). CloudShell can
reach the database but has no mount. Scanning media keys misses abandoned objects (RES-46,
also [round 1](reviews/2026-11-16-backend-round-1/README.md)). Putting the migrator into the
API or a general-purpose deletion endpoint on the server would put both powers in one place.

1. Have the staff wrapper invoke **one fixed, non-listening operation** on the selected server,
   using the released image and a restricted Systems Manager command separate from deployment.
   The wrapper keeps the operator's rights outside the database container, as for the
   existing feature switch. Limit any new permission to initiating this operation and reading
   its result on that instance. Do not reuse or broaden the release document.
   Allow only the intended staff, document and instance. No caller-supplied shell, host, mount,
   image or path. Check environment, database endpoint, release, existing volume identities
   and the maintenance lock. A missing or newly created empty volume is a failure. The server
   process runs unprivileged with only the runtime database connection, the media mount and
   read-only access to the job exchange. No migrator, provisioning secret or staff credentials.
   No new power for the deploy role. The hosting permission and packaging require review.
   The initial inspection of the host, volumes and shared directories is read-only. It can
   run before the start transaction and cannot remove anything.
2. The helper uses `createDatabase` and `assertRuntimeRole` as `tinnox_app`. From the existing
   `displayAlertOrgs` id list take only the exact target's database-issued `OrgId`, then
   `readOrg` to verify the matching started case and stage. The list continues to include
   closed ids, with the three jobs skipping them under their scoped reads (§3). Do not expose
   the list, take an id on faith or use an audit row as the marker. Require the live marker
   **before** any removal, even if the directory appears absent. A database error fails closed.
3. With writers stopped, check the shared `.tmp`, job inbox and outbox, including partial
   uploads, verdicts, thumbnails and document pages. Only known service metadata may remain.
   Their names need not identify a tenant (`packages/storage/src/local.ts:37`,
   `apps/api/src/media/pipeline.ts:4`). Never sweep another customer's work to make this pass.
   Let normal processing and stale-file cleanup finish before starting, or investigate and
   retry. A leftover hard link can keep the bytes alive.
4. Only operate under the fixed media root's `objects/<org uuid>`. Open and pin each directory
   component without following links. Check mount, type and identity. Inspect the flat entries
   before deletion. Refuse symlinks, subdirectories, mount crossings, unexpected names, multiple
   links or non-regular files. Unlink plain object UUIDs relative to the pinned directory.
   Never recurse, follow a link or rely on a string prefix or an earlier realpath check.
   Recheck identity before removing the empty directory, sync the parent and verify absence.
   Only a missing target under the proven parent counts as already clear. These are requirements
   on the Linux implementation, including a [directory-relative unlink](https://man7.org/linux/man-pages/man2/unlink.2.html).
5. Receive the matching fresh invocation result directly through the trusted channel. Bind it
   to environment, instance, volume, organisation, case and attempt. Refuse stale or incomplete
   output, a manually typed success, timeouts or an unexpected exit. The command records the
   verification time and audit row together in the database. Before final completion get a
   fresh, read-only absence check on that same disk. This check needs only the target
   directory and the committed marker. Other customers' jobs may be running again.
   If bytes return, stop and investigate under the maintenance procedure. A missing media
   row says nothing about the file.

A filesystem unlink cannot commit with PostgreSQL. The first transaction records the intent
before removal. A crash halfway leaves that intent open. Retry the operation, even if all files
have gone. The next database transaction records only what was verified. Never claim an
exact total of previously unacknowledged unlinks. No change to the runtime storage API grants
a customer this operation.

## 7. Evidence, retries and recovery

Write all events under the retained organisation in `audit_event`. Return them as
`{ value, audit }` through the change wrappers. Use system actor, organisation object and
its id, success and the database stamp. Use closed details with the case number, staff codes,
basis, relevant instants, step code and actual counts only where needed. No personal names,
addresses, free text, correspondence, paths, tokens, URLs, queries or credentials. Accept
only the assigned codes and case format in §2 (RES-157).

| Durable fact | Event committed with it | What a retry does |
| --- | --- | --- |
| A notice was recorded for this lock | `org.deletion_notice` | Keep its time. A fresh valid notice supersedes an invalid one, leaving its evidence. |
| The customer is closed and files are due | `org.deletion_started` plus separate `org.deletion_step` events for each access change, including revocations, removals and disconnection from billing | Verify the same case and closed state. Never recompute eligibility from deleted licences. |
| The correct directory is absent | `org.deletion_files` with the verification marker | Recheck the disk if the result or commit was lost. Never skip based on a staff assertion. |
| A group or round committed | `org.deletion_step` for each changed set, identifying its operation and number removed | Work only on what remains. An empty pass changes nothing and earns no event. |
| All live checks succeeded | `org.deleted` in the transaction that sets the completion time and neutral name | Reverify and report the existing result. Never append a second completion for the case. |

Recheck every in-scope table with the appropriate role, the pre-membership claim check,
both switches, the stopped access paths and fresh disk result. Compare the actual table
catalogue with the reviewed inventory and refuse unknown tables or missing checks. Under the
same row lock, only the transition from started and files verified to complete can emit
`org.deleted`. A concurrent runner must re-read after waiting. No credentials, receipts or
progress flags supplied by the caller can take the place of this state. Failure, lost commit
reply or a missing verification returns a non-success status naming the outstanding stage.
Reconnect, re-resolve and read committed facts. Never retry blindly or announce success from
the last line of output. A failed audit insertion rolls back its entire database step. The
file retry above covers the separate disk.

**A restore must not resurrect a customer.** The database can roll back both the tombstone
and the deletion audit. The disk can roll back independently. Automatic database recovery
covers seven days and seven nightly disk snapshots are kept in today's setup. Final and manual
snapshots need explicit disposal. Include copies in other regions and any exports. See
`infra/aws/README.md:1054`, 1122, 1146 and 1195. Never delete a shared backup for one case.

- Before starting, record the case, environment, organisation id, basis, evidence references
  and approval in an access-controlled register outside both restore sets. Track intent,
  confirmed start, progress and completion with times and snapshot follow-up. Resolve any
  uncertain start manually. An intention alone is never authority to delete a restored customer.
- After **any** database or disk restore, isolate the replacement before routing traffic or
  starting jobs, mail or Stripe replay. Apply the compatible schema and compare **every**
  affected case with both restored stores, including cases already complete in one of them.
  A stale database may show old cover, a different name or no notice. Require both staff to
  reconcile against the original authority and intervening payments. If the ordinary route's
  notice is lost, use a reconciled copy that includes it or the start, or obtain fresh
  authority under §2. Keep the restore isolated meanwhile. No backdating or override of
  the live licence checks.
- Resume a restored partial case. For a verified earlier copy, replay only that recorded
  deletion under the same controls, recording the recovery in the register and restored
  audit. Recheck the disk even for a completed database. A matched completed marker allows
  a restore-only file pass under isolation, with a recovery step event and no second
  `org.deleted`. If the database predates the organisation, the ordinary file helper must
  refuse. Keep mismatched media isolated and rebuild from a reconciled copy. Missing evidence,
  conflicting ids, live cover or any unresolved bytes block reopening. Verify unaffected
  customers too, then reconcile unrelated payments and reopen.

## 8. Limits and legal questions

Completion describes the live CMS stores checked here. Deleting a row or unlinking a file
does not establish physical overwrite. An offline or copied player can still show cached
media. Arrange reset or return and track what could not be verified. Membership deletion
frees the unique identity subject. Check the provider account separately before any reuse,
and handle disablement and removal under the identity runbook. No automatic Cognito or
Keycloak deletion. Previously downloaded maps, browser caches, exports, mailboxes, provider
records, Stripe invoices, support cases, application and infrastructure logs and backups
require separate follow-up. Existing audit details can still contain identifiers, payment
facts and staff references. Name replacement alone cannot anonymise them.

Carry forward SCR-26 (staff authority), RES-03 and RES-04 (audit test limits), RES-33
(signed addresses), RES-46 (orphan bytes), RES-136 (unlocked licence reads), RES-157
(references) and RES-164 (paid without cover). None authorises a new exception. Proposed
additional limits are the maintenance interruption, trusted host and staff attestations,
the gap between disk and database and the dependence on the external restore register.
Proposed risk owner and approver is the TINNOX owner, review by 15 March 2027 or before
first use, whichever comes first. No acceptance is recorded here.

**Questions for counsel**, including all of [plan §9.3](deployment-plan-2026-11-24.md#93-questions-for-the-lawyer).
These are open. Resolve applicable restrictions before running on customer data.

1. Does the Privacy Act apply, in what role, and what customer, sector and other obligations apply?
2. What minimum and maximum periods apply to audit, support access, licence, offer, billing,
   invoice and payment evidence, including the proposed 24 months and seven years? What holds
   suspend disposal?
3. What can the contract and privacy statement say about timing, scope, evidence, backups,
   manual snapshots, restored copies, devices, logs, providers and overseas copies? Who may
   request early deletion and what proof of notice or authority is needed?
4. How long may removed members' names, identity subjects and provider accounts remain?
5. Must a published picture be removable sooner on an individual's request?
6. How long may the keyed address fingerprint of a failed map link be kept?
7. After departure may or must audit events stay, for how long, and what organisation and
   actor identifiers, name, case evidence and recovery record must or may remain with them?

## 9. Evidence and the Part 2 review

**Local observations, 29 December 2026.** The earlier scratch experiment used PostgreSQL
17.12 and two invented organisations. Its logs show a pairing blocking a display delete,
both orders of separate map deletes failing, and the deleted-map update refused. Its final
state has no target maps or publications and retains the other customer's published map,
1,000 publications, 101,400 batches and 10,140,000 play records. That disposable copy included
experimental guards. The released schema has no deletion path. The catalogue check against
§5 covered 51 public tables and 113 foreign keys, including the map cycle and self-references
on media, offers and membership.

The second customer's log covers 12 groups of 100 reports, each storing 100 plays. Mean
time per report within a group ranged from 9.9 to 12.1 ms. The slowest write took 46.2 ms
and the slowest pair of report queries took 11.3 ms. These figures describe that local
workload only. There is no matched baseline here to measure the cost to another customer.

On that remaining data a read-only probe of the three play-record foreign-key columns for an
absent target used `play_record_report_idx` (four shared-buffer hits, 0.072 ms execution in
one warm run). A generic plan for the corresponding key-share lookup chose a sequential
scan. Locally discouraging sequential scans produced a bitmap scan on the same report index.
These probes give no end-to-end purge timing or production estimate. The command, host
handoff, outage length, complete recovery and deletion time are **unverified pending runtime**.

**What the build must prove**, on invented data only.

- Populate two organisations across the inventory, including removed people, sessions, bad
  claims, unassigned and claimed pairings, soft deletes, document pages, live and deleted maps,
  both publication bindings, offers and plays. Preserve all unrelated rows, files and shared
  data and every prior audit row. Fail the test on an unclassified new table.
- Try the app with copied settings, a wrong login, an ordinary migrator, the wrong organisation
  and the approved path. Check all publication operations, last-Owner protections and audit
  immutability. Exercise rollback, stale settings on a reused connection and trigger bodies.
- Prove no side effects for a plan or refusal. Test name, reference, staff, hold, request,
  exact time boundaries, void and future grants, renewal, late payment on both sides of the
  lock, competing staff tools, active uploads and in-flight jobs. Confirm the old sign-in
  fails, a credential gets 401, map opens match unknown links and old ids and media addresses
  match never-issued equivalents. A correctly signed, unexpired URL for a revoked or missing
  registration gets 401. Signature and expiry checks still run first
  (`apps/api/src/routes/player.ts:720`).
- Interrupt after each commit and during each file phase, lose the result, run two copies,
  fail every audit insert and rerun. Verify no false completion or duplicate final event.
  Include a wrong mount, wrong or absent marker, link swaps, directories, hard links, orphans,
  unrelated uploads, a partial unlink, missing receipt and database-only and disk-only restores.
- Time large play sets beside another active customer's writes and reads. Report distribution,
  batch and total times, parent-key checks and bystander impact in the build PR. No elapsed-time
  assertion. Break each protection once, observe its test fail and restore it.

**Build checklist.** Keep the changes together in Part 2 only.

| Area | Registers and checks to revisit |
| --- | --- |
| Staff boundary | Root `package.json`, `infra/aws/provision.sh`, `apps/api/Dockerfile` provision and isolated helper packaging, server document and access controls, `scripts/lib/review-change.ts`, `packages/db/src/definer.ts`. In `eslint.config.js` justify the individual `MIGRATOR_URL_READERS`, `PRE_ORG_CHANGE_FILES`, `STATEMENT_ISSUERS` and helper-only `UNSCOPED_HELPER_FILES` entries and test their boundaries. Preserve `DB_ENTRIES` and the credential bans. |
| Staff checks | `scripts/lib/provision-image.test.ts`, `scripts/lib/db-access-lint.test.ts`, `scripts/lib/banned-patterns-lint.test.ts` and `scripts/lib/legacy-transaction-lint.test.ts`. Exercise the tool and the refusal of the same powers elsewhere. Check the helper cannot import a migrator entry or receive administrator settings. |
| Database | Next migration, `db/upgrade-tests.json`, upgrade and RLS tests, `packages/db/test/catalogue.integration.test.ts`, `packages/db/src/constraints.ts`, `packages/db/test/catalogue/never-mapped.ts`, `packages/db/test/catalogue/null-passing-checks.ts`, `packages/db/test/catalogue/grants.json` reasons and `packages/db/test/catalogue/sec-functions.ts` caller reasons. Verify no wider privileges. |
| Evidence | Command-to-action table, `packages/contracts/src/audit.ts`, `OFF_ROUTE_AUDIT` in `apps/api/src/route-audit.ts`, `apps/api/src/route-audit.test.ts`, `apps/portal/src/lib/activity.ts`, `scripts/lib/audit-row-scan.ts`, `tests/integration/audit-failure.test.ts`, `tests/integration/cross-org.test.ts` and `tests/integration/backup-restore-check.test.ts`. The test audit-debt guard does not judge migrator writes. |
| Operations and security | One runbook and restore gate in `infra/aws/README.md`, retention in [operations §3](security/operations-and-release-checklist.md#3-retention), threat model, control matrix (especially B4, B11, B13, F6 and P8), `docs/security/controls.json` and `docs/security/mutations.json`. Register only approved risks with evidence, owner and date. Name the tool and limited definer use in `AGENTS.md`, shortening elsewhere without losing a rule. Regenerate `.cursor/BUGBOT.md`. Keep the 16,384-byte limit. |

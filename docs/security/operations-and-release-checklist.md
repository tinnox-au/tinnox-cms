# Operations and release checklist: TINNOX CMS prototype M0

Date: 2026-11-14. Companion to `docs/security/threat-model.md` and `docs/security/control-matrix.md`.

Status of this page: procedures written on 2026-11-14. **The backup and restore procedure (section 2) was executed on 2026-11-14 (twice) and on 2026-11-18** with `npm run backup:verify` (results in section 2.4). The incident runbook has not been rehearsed. The release-checklist statuses in section 5 were updated by the integration step. This page states no legal conclusion; where the law is mentioned, it is OAIC's published description, and whether it applies to TINNOX is for TINNOX and its advisers to determine (`docs/security/control-matrix.md` section 6).

Dated snapshots: every section whose heading ends in a date in brackets is a record of that date, corrected only by a dated line or a later dated section, never rewritten; everything else on this page must be true now, and a hand-typed count of tests, cases, routes, tables or `sec` functions carries a date or run link in its own sentence (`npm run check:docs` finds dated sections and holds the count rule; that a dated section is not rewritten is a review rule; DEC-38, D17).

Contents: 1 incident response; 2 backup and restore; 3 retention; 4 data locations; 5 pre-customer-release checklist; 6 dependency updates; 7 membership operations; 8 migrating and starting the services.

## 1. Incident-response runbook

Scope: any suspected loss of confidentiality, integrity or availability of the CMS, its data, its credentials or its build pipeline. For the M0 prototype (local, synthetic data) the realistic incidents are a leaked development secret, a compromised dependency or developer account, and a defect that crosses the organisation boundary. The same steps are the starting point for a hosted service.

### 1.1 Roles (NEEDS TINNOX INPUT)

| Role | Responsibility | Named person |
|---|---|---|
| Incident owner | Runs the response, keeps the timeline, decides containment | _to be named_ |
| Technical lead | Investigates, contains, restores | _to be named_ |
| Privacy and legal contact | Decides whether a data breach assessment is needed, and on notification, with legal advice | _to be named_ |
| Executive sponsor | Accepts risk; approves external communication | _to be named_ |
| Customer contact | Tells affected customers as contracts require | _to be named_ |

### 1.2 Detection

Sources available in M0: `audit_event` rows (failed sign-ins, pairing failures and lockouts, revocations, publishes); API logs (rate-limit hits, 401, 403 and 404 bursts, start-up refusals); delivery status in the portal (unexpected active publication, heartbeats from a revoked registration being refused); `npm run audit` and `npm run scan:secrets` results in CI; a report from a person.

Not available in M0: central log collection, alerting, intrusion detection. Until these exist, detection depends on someone looking.

Anyone who suspects an incident tells the incident owner at once. Do not wait to be sure.

### 1.3 Containment (do first; do not wait for the assessment)

Pick what fits; record the time of each action in UTC.

| Situation | Action |
|---|---|
| Player device lost, cloned or token suspected stolen | Portal: revoke the player for that display (`POST /api/displays/:id/revoke-player`). Re-pair a trusted device. Revocation does not erase content already cached on the old device. |
| Member account or session suspected stolen | First, in the portal: an Owner or Admin of the organisation uses "Sign out everywhere" on the Users page, or removes the person. Either ends every session of that member and sets their cut-off, so a browser still signed in at the identity provider must enter the password and one-time code again. Identity provider: end the user's sessions, reset credentials and the second factor (section 7, identity check), disable the account if needed. When nobody in the customer can act (for example the stolen account is their only Owner), the database administrator runs: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres psql -U postgres -d tinnox -v ON_ERROR_STOP=1 -v subject='<oidc subject>' < scripts/revoke-subject-sessions.sql`. It first prints `member_found` with one row: no row means no membership has that subject, so nothing is revoked (check the subject; if TINNOX is provisioning that person right now, finish that and run the script again). If it stops with `session_revoke_membership requires an organisation context`, that person was provisioned while the script ran and nothing was changed: run it again. It revokes that subject's live sessions (the rows stay as evidence) and sets the member's cut-off, and writes a `membership.sessions_end` audit event per membership and an `auth.logout` event per membership that had a live session (actor `system`, `reason: incident_revocation`) in the same transaction. Tested by `tests/integration/session-revoke-all.test.ts`. |
| Every operator session must end (stolen cookies suspected at scale, host or environment compromised) | Database, as administrator: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres psql -U postgres -d tinnox -v ON_ERROR_STOP=1 < scripts/revoke-all-sessions.sql`. It revokes every live session in every organisation and writes one `auth.logout` audit event per organisation (actor `system`, `reason: global_revocation`, `sessions: n`) in the same transaction. Check that `... psql -U postgres -d tinnox -At -c "SELECT count(*) FROM public.session WHERE revoked_at IS NULL AND expires_at > now()"` prints `0`. Sessions at the identity provider are separate: end them there too, or users sign straight back in. Tested by `tests/integration/session-revoke-all.test.ts`. |
| Upgrading a database that served real players on a version before migration 0010 | Once, after the migrations have run. Before 0010, a pairing code an operator had accepted stayed valid when the screen's player was revoked or another code was accepted for the screen, and a player that collected it afterwards got a credential that is still active. Migration 0012 cancels codes not yet collected; it cannot judge credentials already collected. List them, as administrator: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres psql -U postgres -d tinnox -v ON_ERROR_STOP=1 < scripts/find-suspect-registrations.sql`. It changes nothing. Each row is an active credential whose screen had its player revoked, or another code accepted, between the acceptance of its code and its collection. Decide for each row and revoke in the portal ("Revoke player" on that screen). It reads the audit trail, so it reaches as far back as that is kept. No row means nothing to do. Tested by `tests/integration/suspect-registrations.test.ts`. |
| Server secret exposed (`SESSION_SECRET`, `MEDIA_URL_HMAC_SECRET`, `PAIRING_CLIENT_KEY_SECRET`, `OIDC_CLIENT_SECRET`, a database password) | Replace the secret and restart. Rotating `SESSION_SECRET` only cancels sign-ins in progress (it keys the login state); it does **not** end established sessions, which are stored as an unkeyed SHA-256 of a random id. To sign everyone out, also use the row above. Rotating the HMAC secret invalidates outstanding media URLs (players request new ones). Development: `npm run setup -- --force`, then `npm run reset -- --yes` and start again (`docs/dev-handoff.md` section 8). Remove the secret from Git history if it was committed and treat it as exposed regardless. |
| Wrong or hostile content on a screen | Publish a known-good playlist to the display, or revoke the player. Keep the offending publication row: it is immutable and is evidence. |
| Cross-organisation exposure suspected | Take the affected route or the whole API offline until understood. Preserve logs first. |
| Malicious upload suspected | Stop the media worker container; keep the job files; do not open the file on a workstation. |
| Compromised dependency or CI | Freeze merges and deployments; pin to the last known-good lockfile; rotate any secret the pipeline could read. |

### 1.4 Evidence preservation

Before restarting, resetting or cleaning anything:

1. Record the timeline so far: who noticed what, when (UTC), and each action taken.
2. Export `audit_event` for the period (as a database administrator, so events with no organisation are included).
3. Save API, PostgreSQL, Keycloak and media-worker container logs (`npm run infra:logs` shows only recent lines; copy the full logs).
4. Take a database dump and a copy of the media and jobs directories using section 2, into a separate location with restricted access.
5. Record the Git commit, lockfile hash and container image identifiers that were running.
6. **Do not run `npm run reset`** until evidence is copied: it deletes the database volume, the Keycloak container and `./data`.

Evidence may contain personal information and secrets. Limit access and keep it only as long as the investigation and any legal hold need.

### 1.5 Assessment

Answer, in writing:

1. What happened, when, and is it still happening?
2. Which organisations, displays, media and accounts are affected?
3. Was any **personal information** involved (member names and identifiers, work e-mail addresses on pending invites, addresses in logs, people shown in media)? Whose, how much, how sensitive?
4. Who obtained or could have obtained it, and what protection (hashing, expiry, revocation) still stands?
5. What harm is likely, and to whom?
6. What remedial action has been or can be taken to prevent that harm?

Start the assessment when the suspicion arises, in parallel with containment.

### 1.6 Escalation

- Immediately to the incident owner and technical lead.
- To the privacy and legal contact as soon as personal information may be involved, or a customer's data or screen was affected.
- To the executive sponsor for anything affecting a customer, anything that may need notification, or any incident still uncontained after one working day.
- Obtain legal advice before deciding that notification is or is not required.

### 1.7 Notification responsibilities

Who decides and who sends (NEEDS TINNOX INPUT: names, and customer contract terms):

| Audience | Trigger | Owner |
|---|---|---|
| Affected customers | As each contract requires, and in any case when their content, screens or accounts were affected | Customer contact, approved by executive sponsor |
| Affected individuals and the Australian Information Commissioner | Where the Notifiable Data Breaches scheme applies to TINNOX and an eligible data breach is established (below) | Privacy and legal contact |
| Other regulators, insurers, police, the Australian Signals Directorate's reporting channel | As advised | Executive sponsor with legal advice |
| Suppliers (hosting, identity provider) | When their service is involved | Technical lead |

**Notifiable Data Breaches (NDB) scheme: two different duties. Applicability to TINNOX is to be determined by TINNOX with counsel.** As OAIC's guidance (Part 4, updated February 2025; accessed 2026-11-14) describes the scheme:

1. **Assessment duty, when a breach is only suspected.** If an entity is aware of reasonable grounds to *suspect* that there may have been an eligible data breach, it must carry out a reasonable and expeditious assessment, and take all reasonable steps to complete it within 30 calendar days after becoming aware of those grounds. OAIC expects 30 days to be treated as a maximum and the assessment to be completed much sooner wherever possible, because the risk of serious harm often grows with time. If it cannot reasonably be finished in 30 days, document the steps taken, the reasons and that the assessment was reasonable and expeditious.
2. **Notification duty, once an eligible breach is established.** As soon as the entity has reasonable grounds to *believe* there has been an eligible data breach, whether part-way through an assessment or at its end, it must promptly prepare a statement for the Commissioner and notify the individuals at risk, as soon as practicable.

**Thirty days is not a grace period.** It is the outer limit for finishing an assessment of a suspicion. It never delays containment, it never delays notification once the belief is formed, and an assessment that reaches its conclusion on day 3 leads to notification then, not on day 30.

OAIC describes an eligible data breach as one where: there is unauthorised access to, unauthorised disclosure of, or loss of personal information the entity holds; this is likely to result in serious harm to one or more individuals; and the entity has not been able to prevent the likely risk of serious harm with remedial action. OAIC also notes that successful remedial action can mean notification is not required, which is one more reason to contain first. The statement to the Commissioner must include the entity's identity and contact details, a description of the breach, the kinds of information involved, and recommended steps for individuals. Use OAIC's current guidance and form at the time; do not rely on this summary.

Even where the scheme does not apply, tell affected customers and people when they need to act to protect themselves.

### 1.8 Afterwards

Root cause, fix, a regression test, an update to the threat model and control matrix, and a short written review. Record the incident and the decisions made, including a decision not to notify and its reasons.

## 2. Backup and restore procedure (database plus media references)

Purpose: prove that a database backup and a media backup taken together restore to a consistent state, where every `ready` media row has its file with the recorded size and SHA-256, and every publication's assets resolve.

The steps below are automated, with stricter checks, by `scripts/backup-restore-check.sh` (`npm run backup:verify`): it refuses to run while the API listens on port 4000 and the database to back up is the API's (the one in `DATABASE_URL`), verifies every media item of every publication against the SHA-256 and size frozen in the immutable manifest (not only the media row; app items have no file and are only counted), checks that every thumbnail a media row names was restored as a non-empty file (no thumbnail hash is stored), and also checks that the restored database still hides rows from `tinnox_app` without an organisation context (in every table that role may read) and still refuses changes to publications. It also compares the number of `ready` media rows as a cross-check. A database with no ready media (only apps) or with no publications yet is valid, and the result says when no file was compared; a database with no organisation is empty and fails as "nothing to verify". The immutability check runs in a transaction that is rolled back and counts only the `publication` trigger's own refusal: an update when publications exist (otherwise the row trigger must be present and enabled), and a `TRUNCATE` (statement trigger) always. The number of tables `tinnox_app` may read must match the source, and the scratch database and directory are removed even when a step aborts. `tests/integration/backup-restore-check.test.ts`, part of the integration suite (`npm run test:integration`, which CI runs), runs the unchanged script against its own `_test` databases through the `BACKUP_SOURCE_DB`, `BACKUP_RESTORE_DB` and `BACKUP_MEDIA_ROOT` overrides: valid databases must pass; a changed or missing file, a missing thumbnail, an empty database, a dropped publication trigger, lost forced row-level security and a leaking policy must fail. The manual commands remain as the reference procedure; the script is what was run.

Facts the procedure relies on:

- The host has no `psql`; database tools run inside the `postgres` container.
- Every tenant table has forced row-level security, so a dump must be taken by the PostgreSQL superuser (`postgres`). `pg_dump` run as `tinnox_app` or `tinnox_migrator` is expected to fail or omit rows. This is the database-administrator residual access recorded as T14.
- Media objects are at `<MEDIA_ROOT>/objects/<org uuid>/<object uuid>`; `media.storage_key` is `<org uuid>/<object uuid>`; `media.sha256` is lower-case hex.
- Roles (`tinnox_migrator`, `tinnox_app`, `tinnox_definer`) are cluster-level and are created by `infra/postgres/init/01-roles.sh`, not by the dump.
- Keycloak's development database is inside its container and is rebuilt from the realm import; it is not part of this backup. A hosted identity provider needs its own backup arrangement.

### 2.1 Take the backup

Run from the repository root. Keep backups outside the repository and outside `./data` (which `npm run reset` deletes).

```sh
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="$HOME/tinnox-backups/$STAMP"
mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
DC="docker compose --env-file .env -f infra/docker-compose.yml"

# 1. Stop writers so the database and the files agree (stop `npm run dev` and the media worker).

# 2. Database, custom format, as the superuser inside the container.
$DC exec -T postgres pg_dump -U postgres -d tinnox --format=custom > "$BACKUP_DIR/tinnox.dump"

# 3. Media objects (not the .tmp directory).
tar -C ./data/media -cf "$BACKUP_DIR/media-objects.tar" objects

# 4. Integrity record for the backup set itself.
( cd "$BACKUP_DIR" && shasum -a 256 tinnox.dump media-objects.tar > SHA256SUMS )

# 5. Record what was running.
git rev-parse HEAD > "$BACKUP_DIR/git-commit.txt"
```

If `MEDIA_ROOT` in `.env` is not `./data/media`, use its value in step 3.

### 2.2 Restore into a scratch target (never over the working database)

```sh
RESTORE_ROOT="$BACKUP_DIR/restore-check"
mkdir -p "$RESTORE_ROOT"
( cd "$BACKUP_DIR" && shasum -a 256 -c SHA256SUMS )

# Database into a new database in the same cluster.
$DC exec -T postgres dropdb -U postgres --if-exists tinnox_restore
$DC exec -T postgres createdb -U postgres -O tinnox_migrator tinnox_restore
$DC exec -T postgres pg_restore -U postgres -d tinnox_restore --exit-on-error < "$BACKUP_DIR/tinnox.dump"

# Media into a scratch directory.
tar -C "$RESTORE_ROOT" -xf "$BACKUP_DIR/media-objects.tar"
```

### 2.3 Verify

```sh
# a. Row counts match the source for the main tables (run the same query against tinnox and tinnox_restore).
Q="SELECT 'organization', count(*) FROM organization UNION ALL SELECT 'display', count(*) FROM display
   UNION ALL SELECT 'media', count(*) FROM media UNION ALL SELECT 'playlist', count(*) FROM playlist
   UNION ALL SELECT 'publication', count(*) FROM publication UNION ALL SELECT 'publication_asset', count(*) FROM publication_asset
   UNION ALL SELECT 'audit_event', count(*) FROM audit_event ORDER BY 1"
$DC exec -T postgres psql -U postgres -d tinnox         -At -c "$Q" > "$RESTORE_ROOT/counts-source.txt"
$DC exec -T postgres psql -U postgres -d tinnox_restore -At -c "$Q" > "$RESTORE_ROOT/counts-restore.txt"
diff "$RESTORE_ROOT/counts-source.txt" "$RESTORE_ROOT/counts-restore.txt" && echo "counts match"

# b. Every ready media row has its file with the recorded hash and size.
$DC exec -T postgres psql -U postgres -d tinnox_restore -At -F ' ' \
  -c "SELECT sha256, storage_key, bytes FROM media WHERE status = 'ready' AND storage_key IS NOT NULL ORDER BY storage_key" \
  > "$RESTORE_ROOT/media-expected.txt"
FAIL=0
while read -r SHA KEY BYTES; do
  F="$RESTORE_ROOT/objects/$KEY"
  if [ ! -f "$F" ]; then echo "MISSING $KEY"; FAIL=1; continue; fi
  [ "$(shasum -a 256 "$F" | cut -d' ' -f1)" = "$SHA" ] || { echo "HASH MISMATCH $KEY"; FAIL=1; }
  [ "$(wc -c < "$F" | tr -d ' ')" = "$BYTES" ] || { echo "SIZE MISMATCH $KEY"; FAIL=1; }
done < "$RESTORE_ROOT/media-expected.txt"
echo "media check failures: $FAIL; rows checked: $(wc -l < "$RESTORE_ROOT/media-expected.txt")"

# c. Every publication asset points at a media row that is in the restored set (expect 0).
#    Adjust the column name if publication_asset differs from the handoff description.
$DC exec -T postgres psql -U postgres -d tinnox_restore -At \
  -c "SELECT count(*) FROM publication_asset pa LEFT JOIN media m ON m.id = pa.media_id AND m.org_id = pa.org_id WHERE m.id IS NULL"

# d. Controls survived the restore: forced row-level security and the immutability triggers.
$DC exec -T postgres psql -U postgres -d tinnox_restore -At \
  -c "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity"
$DC exec -T postgres psql -U postgres -d tinnox_restore -At \
  -c "SELECT tgrelid::regclass, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2"
```

A fuller check, if time allows: point a second API instance at `tinnox_restore` and the restored media directory and play a publication end to end.

### 2.4 Clean up and record

```sh
$DC exec -T postgres dropdb -U postgres tinnox_restore
rm -rf "$RESTORE_ROOT"
```

#### Record: first runs (2026-11-14)

| Field | Result of the run on 2026-11-14 (11:26 UTC) |
|---|---|
| Date and operator | 2026-11-14, integration step, local development machine (macOS 26.6.2, PostgreSQL 17.12 container). Data: the development database after a full end-to-end run (synthetic). |
| Command | `BACKUP_ROOT=<scratch directory> npm run backup:verify` with the API stopped (the default `BACKUP_ROOT` is `~/tinnox-backups`) |
| Git commit | `1d3f220` (the M0 code is uncommitted on `feat/prototype-m0`, so the commit does not identify the code) |
| Dump size; media archive size; number of media objects | 123,006 bytes; 193,536 bytes; 8 objects |
| Restore completed without error | Yes: `SHA256SUMS` verified, `pg_restore --exit-on-error` into the new database `tinnox_restore`, media into a new directory |
| Counts match (2.3 a) | Yes, 11 tables: organization 2, membership 2, display 7, player_registration 4, media 9, playlist 6, playlist_item 7, publication 8, publication_asset 18, display_delivery 5, audit_event 78 |
| Media rows checked; missing; hash mismatches; size mismatches (2.3 b) | 8 ready media rows; 0 missing; 0 hash mismatches; 0 size mismatches |
| Unresolved publication assets (2.3 c) | 18 manifest assets of 8 publications checked against the restored files (SHA-256 and size from the manifest): 0 missing, 0 mismatches; 0 manifest assets without a stored object; 0 `publication_asset` rows without media |
| Tables with forced row-level security; triggers present (2.3 d) | 17 of 17 data tables in `public` (all except the migration bookkeeping table); 10 triggers; 16 `sec` functions owned by `tinnox_definer`; `tinnox_app` sees 0 media rows with no organisation context; a publication update is refused |
| Time to back up; time to restore | under 1 s; about 1 s (small synthetic data set) |
| Deviations from this procedure | Restored into a new database in the same PostgreSQL cluster and a new directory, not onto a separate host or volume. The scratch database and directory were removed afterwards; the backup set was kept outside the repository. |

Re-run on 2026-11-14 at 12:48 UTC by the review-fix step, after migration 0004, with the API stopped: `RESULT: restore verified`. 11 table counts matched (organization 2, membership 2, display 28, player_registration 18, media 42, playlist 30, playlist_item 21, publication 33, publication_asset 72, display_delivery 20, audit_event 1,461); 39 ready media rows and 72 publication assets of 33 publications matched by SHA-256 and size, with nothing missing; 17 of 17 tables with forced row-level security, 12 triggers (including the publication-asset guard and the audit time stamp from 0004) and 17 `sec` functions owned by `tinnox_definer`; a publication update was refused. The new insert triggers did not hinder the restore, because `pg_restore` creates triggers after loading data. The backup set was deleted afterwards.

#### Record: runs on realistic data (2026-11-18)

Runs on 2026-11-18 (local development machine, PostgreSQL 17.12 container, API stopped), on realistic synthetic data created through the portal API with real Keycloak sign-ins: two organisations, four screens, eight apps, and two paired browser players. Backend review round 1 (CU-01) was reproduced and its fix confirmed:

| Data | Script | Result |
|---|---|---|
| Apps only: 4 publications with 11 app items, no media | as merged after review round 1 (`fix/verification-r1-r2`) | `RESULT: restore verified`; "media rows: none ready, nothing to check" |
| The same backup | as before that fix | `RESULT: FAILED`, only on "media rows: nothing to check (empty database?)" |
| Media added: 3 ready media (2 with thumbnails), 6 publications with 3 media and 16 app items | both versions | `RESULT: restore verified`, every file matched |
| The same data | as changed on `fix/backup-check-gaps` | `RESULT: restore verified`: 25 tables (24 data tables and `schema_migrations`) and the ready-media count match; 3 media rows, 2 thumbnails and 3 publication assets matched; 24 of 24 tables with forced row-level security, 20 triggers, 18 `sec` functions; `tinnox_app` sees 0 of 98 rows in the 20 tables it may read; publication update and truncate refused by the `publication` triggers |

### 2.5 What this exercise does not establish

It is a manual, local, same-machine exercise. It does not establish scheduled backups, off-site or cross-region copies, encryption of backups, point-in-time recovery, recovery-time or recovery-point objectives, or identity-provider recovery. A backup holds every organisation's data and bypasses row-level security; treat backup access as administrator access. Deletion requests and retention limits must also reach backups (section 3).

## 3. Retention

Principles for M0 and for the design of a hosted service:

1. **Configurable.** Each period is a setting, not a constant in code.
2. **Justified.** Each period has a written reason: an operational need, a customer contract term, or a legal requirement identified by TINNOX's advisers. The older documents' proposals of 24 months and 7 years are proposals only; they are not treated as legal obligations (`docs/prototype-m0.md` section 9).
3. **Minimal.** Do not collect what is not needed; keep personal information out of telemetry and audit rows; delete or de-identify when the reason ends. (OAIC's APP 11 guidance describes a destroy-or-de-identify step for personal information that is no longer needed, where APP 11 applies.)

| Data | Personal information? | M0 behaviour (as built, checked 2026-11-14) | Proposed basis for a period | Decision |
|---|---|---|---|---|
| Sessions, login state | Operator identifier (and an ID token without names, for the provider's logout) | Expire by `SESSION_TTL_SECONDS` and idle timeout; the API runs `sessionPurgeExpired` hourly, which removes the stored ID token of every ended session and deletes rows a day after they end | Operational: no need beyond expiry | Engineering default |
| Pairing sessions and claim failures | Hashed client address | 10-minute life; the API runs `pairingPurge` hourly for rows older than 24 hours | Operational | Engineering default |
| Heartbeat log | None intended (device and publication identifiers, states, error codes) | Accepted reports only, at most one per display per 10 s; the hourly housekeeping deletes rows older than `LIMIT_HEARTBEAT_LOG_RETENTION_HOURS` (default 24) in every organisation (changed 2026-11-14; before, pruning depended on the player's `seq`) | Operational troubleshooting; a short window is enough | NEEDS TINNOX INPUT (period) |
| Audit events | Member identifier (rows carry no names; names come from `membership` when the log is read) | Append-only; no deletion path in M0 | Security investigation and customer accountability | NEEDS TINNOX INPUT (period, and who may purge) |
| Media | Possibly (people in images or video) | Soft delete (`deleted_at`); files referenced by a publication cannot be hard-deleted | Customer's choice while a customer; then contract term | NEEDS TINNOX INPUT |
| Publications | Indirectly (references media) | Immutable; no deletion for any role | Evidence of what was sent to a screen | NEEDS TINNOX INPUT; a migrator-run purge procedure must be designed |
| Screens (`display`, CMS-41) | None intended (name, description, site, canvas, tags) | Since 2026-11-27 an Editor, Admin or Owner can delete a screen. The row is kept, marked deleted (`deleted_at`), with its assigned content cleared and its screen tags removed; it leaves every list, counter and push plan, and its id answers 404 like an unknown one. In the same transaction its player registration is revoked (reason `operator`, the row kept) and its claimed pairings are cancelled. Its publications stay (above), its heartbeat log ages out as above, and an open alert episode closes on the next alert run without an e-mail. Deleting a screen frees no storage: media its publications reference can only be soft-deleted, and soft-deleted media still counts against the organisation's quota | Evidence of what was sent to a screen; the audit trail names the screen by id only | NEEDS TINNOX INPUT; a migrator-run purge of deleted screens, with their publications, must be designed |
| Organisation, membership | Member identifier and display name | No deletion path; a removed member's row and name stay, so old activity stays readable (stage C) | Life of the customer relationship | NEEDS TINNOX INPUT; off-boarding procedure must be designed; the period for a removed member's name (DEC-18) |
| Invite requests (`member_invite`, stage C) | Name and work e-mail address of the person invited | Held only while the invite is pending; cleared by a trigger when it is fulfilled, cancelled or expired (14 days; `provision-member pending` expires them daily). The row stays with its role and status | Needed only until TINNOX sets the person up | Engineering default |
| Alert addresses (`alert_recipient`, CMS-15) | E-mail address, possibly of a person outside the organisation | Kept until an Admin or Owner removes the address (DEC-37); removal deletes the row. An address not confirmed within 7 days shows as "Expired: remove and add again" and is not deleted. Audit rows carry the recipient id, never the address | Needed while the organisation wants alerts sent there | NEEDS TINNOX INPUT (whether expired unconfirmed addresses should be deleted after a period) |
| Open alert episodes (`display_alert`, CMS-15) | None (display id and the report time that went stale) | Deleted when the screen reports again or stops being eligible (unpaired, re-paired, alerts off) | Operational | Engineering default |
| Sent alert e-mails | E-mail address, screen, site and organisation names | Not stored by TINNOX after sending; held by the e-mail provider and the recipients' mailboxes. In development Mailpit keeps them until its container is removed | Provider configuration | Decide with the e-mail provider |
| Application logs | Addresses, request identifiers | Console only; nothing retained by the application | Short operational window | Decide with the hosting design |
| Identity-provider records | Names, usernames, credentials, events | Held by Keycloak; lost when the development container is removed | Provider configuration | Decide with the production provider |
| Backups | Everything above | None scheduled | Must not outlive the longest period above without reason | NEEDS TINNOX INPUT |
| Player cache | Media | Until replaced, reset or evicted; revocation does not erase an offline device | Operational | Documented limit |

Only the heartbeat-history period is a setting so far; the session and pairing periods are fixed in `sec` functions. Known gap: M0 cannot delete an organisation or a publication, and has no purge job for audit events, soft-deleted media files or deleted screens. These need a designed procedure before external use.

## 4. Data-location inventory

TINNOX prefers Australian hosting; that is a product requirement (D18, `docs/decisions-2026-11.md` DEC-13 as corrected). Two cautions: local development with synthetic data is **not** evidence of hosted data residency, and Australian hosting alone does not discharge privacy or security responsibilities.

The right-hand column describes an intended future deployment. **Nothing in it has been provisioned, reviewed or approved.** Each row needs a provider and data-flow review before use.

| Data | Local prototype now | Intended deployment (described only) |
|---|---|---|
| Application data (organisations, displays, playlists, publications, delivery state, audit) | PostgreSQL 17 container on the developer's machine, bound to 127.0.0.1; Docker volume `tinnox_pgdata`. Synthetic. | Managed PostgreSQL in AWS Asia Pacific (Sydney), `ap-southeast-2`, private subnets, encrypted at rest. |
| Media | Local filesystem under `MEDIA_ROOT` (`./data/media`), gitignored. Synthetic samples. | Private S3 bucket in Sydney behind the `packages/storage` interface; access by short-lived authorised URLs issued by the API; no public bucket. See the CDN note below. |
| Identity (accounts, credentials, MFA secrets, sign-in events) | Keycloak 26 container on the developer's machine; development realm; generated test users. | Not selected. Must be a reviewed provider or self-hosted service whose data location and administrative access are known; the OIDC integration is replaceable (D5). NEEDS TINNOX INPUT. |
| Logs | Process and container output on the developer's machine. | Log service in Sydney with defined retention and restricted access. Redaction (D16) applies before shipping. |
| Backups | None scheduled. The manual exercise (`npm run backup:verify`) writes to `BACKUP_ROOT`, default `~/tinnox-backups` (section 2). | Automated database backups and versioned media in Sydney, with **optional** copies in AWS Asia Pacific (Melbourne), `ap-southeast-4`. Same access restrictions as production; encryption keys held in Australia. |
| Analytics | None. No third-party analytics (D18). | None by default. Any product analytics needs a separate decision and data-flow review. |
| Error reporting | None. No external error-reporting service (D18). | None by default. If added, self-hosted or an Australian-region service after review; no request bodies, tokens or signed URLs. |
| Support access | None. No support impersonation or remote access feature exists. | Not designed. Before any is built: who may access customer data, from where (staff location matters as much as server location), with what approval and audit. NEEDS TINNOX INPUT. |
| Player cache | Browser storage (IndexedDB, Cache Storage) on the device running the player. | On the player device at the customer's site. |
| E-mail (alert addresses and alert e-mails, CMS-15) | Sent over SMTP to Mailpit, a container bound to 127.0.0.1 that keeps messages until it is removed; nothing leaves the machine. Synthetic addresses. | Amazon SES in Asia Pacific (Sydney), `ap-southeast-2`, through its SMTP interface (planned, not provisioned). Production refuses any `SMTP_HOST` that is not in `REVIEWED_SMTP_HOSTS` (`apps/api/src/config.ts`), and the list stays empty until this review (item 4 of section 5) names the endpoint, so production sends no e-mail until then (D23 of the poteto pyramid plan). The recipients' mailboxes are wherever their own providers are, outside TINNOX's control. NEEDS TINNOX INPUT (provider review). |
| Vendor clouds (LED controller vendors) | Not used. | Excluded unless separately reviewed (`docs/decisions-2026-11.md` DEC-15). |

**Build-time services, separate from run-time data flows.** Development and CI download packages from the npm registry; container images from Docker Hub (`node`, `postgres`, `axllent/mailpit`), quay.io (Keycloak) and ghcr.io (the gitleaks image used by `npm run scan:secrets`); Alpine Linux packages from the Alpine package repository while building the worker image (`ffmpeg`, pinned to `8.1.4-r0`; Alpine removes superseded builds, so the pin must be updated deliberately when it stops resolving); and Playwright's Chromium build from Playwright's download host (`npx playwright install chromium`). CI runs on GitHub Actions. Source code and synthetic test data pass through these services; no customer data should. They are not Australian-hosted and are not part of the residency requirement, but they are part of the supply-chain risk (threat model T13).

**Correction: CloudFront price classes.** An earlier decision record said media would be served through "CloudFront limited to the Australia price class". That is wrong. The CloudFront API reference lists the valid `PriceClass` values as `PriceClass_100`, `PriceClass_200`, `PriceClass_All` and `None`, and describes the field as the price class corresponding to the maximum price to pay for the service (AWS, *DistributionConfig*, accessed 2026-11-14). There is no Australia-only price class, and a price class is a pricing and edge-selection setting, not a data-residency control. M0 therefore starts with private local storage and a documented path to regional S3 delivery from Sydney. Any later CDN, or any offshore provider, needs its own data-flow review.

**On APP 8.** OAIC's chapter 8 describes APP 8 as a framework for cross-border *disclosure* of personal information, with accountability for the disclosing entity. It is not a general rule that Australian software must store all data in Australia. Whether a given provider arrangement is a disclosure, and what follows, is a question for TINNOX and its advisers.

## 5. Pre-customer-release checklist

These items gate use by an external customer. They do **not** gate completion of the local prototype.

Status values: **implemented** (exists in the build), **tested** (verified, with evidence in the control matrix), **deferred** (deliberately not in M0), **needs TINNOX input** (a decision or a named owner is required). The right-hand column was filled by the integration step after the test runs recorded in `docs/prototype-validation.md`.

| # | Item | What "done" means | Status as first written | Status after the integration step (2026-11-14) |
|---|---|---|---|---|
| 1 | Applicable obligations | TINNOX has determined, with advice, whether the Privacy Act, the APPs and the NDB scheme apply, plus customer contract terms and any sector or state requirements | needs TINNOX input | needs TINNOX input |
| 2 | Privacy notice and collection practices | A notice covering member accounts and names, invite e-mail addresses, alert e-mail addresses (CMS-15), audit records and customer media; agreed handling of personal information in customer content | needs TINNOX input | needs TINNOX input |
| 3 | Retention | A period and reason for every row in section 3; purge and off-boarding procedures built and tested, including backups | needs TINNOX input (periods); deferred (procedures) | needs TINNOX input (periods); deferred (purge and off-boarding procedures do not exist) |
| 4 | Provider and location review | Every row of section 4 confirmed for the real deployment, including support-staff location and any sub-processors | needs TINNOX input; deferred | needs TINNOX input; deferred |
| 5 | Production identity and MFA | A reviewed identity provider; MFA enforced and verifiable by the API (for example through `acr` or `amr`); account recovery and administrator access defined; no development realm. For the pilot, recovery is `provision-member mfa-reset` and `restore-owner` (section 7) | deferred (design uses a local development provider; MFA not verifiable from claims) | deferred. Implemented and tested: production start-up refuses the development realm and requires `OIDC_MFA_ACR_VALUES` or `OIDC_MFA_AMR_VALUES` (`tests/integration/production-refusal.test.ts`). The development realm cannot prove MFA in claims |
| 6 | TLS | HTTPS everywhere outside loopback development; `Secure` cookies; HSTS; certificate management | deferred (production-mode refusal of HTTP is designed, D19) | deferred. Implemented and tested: production refusal of `http://` origins and issuer; `Secure` and `__Host-` cookies and HSTS when the portal origin is https (implemented, not exercised: no TLS set-up exists) |
| 7 | Infrastructure security | Network design, secret management, least-privilege access, patching, logging and alerting, encryption at rest, rate limiting at the edge; the edge sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY` and `nosniff` for portal and player pages; `TRUST_PROXY` lists the edge proxies' addresses; the media job directory uses a group shared only by the API user and the worker uid (no world-readable or world-writable modes) | deferred | deferred. The page headers are sent by the local dev and preview servers only; `TRUST_PROXY=true` is refused at start-up (2026-11-14) |
| 8 | Restore testing | Section 2 executed with recorded results, then repeated on the real backup system on a schedule | deferred (procedure written, not executed) | tested once locally (section 2.4, 2026-11-14); deferred for the real backup system and a schedule |
| 9 | Incident ownership | Names in section 1.1; contact route; one rehearsal | needs TINNOX input | needs TINNOX input |
| 10 | Independent security review | Code review and penetration test by a party independent of the builders; findings tracked to closure | deferred | deferred |
| 11 | Application controls verified | Every row of `docs/security/control-matrix.md` section 1 has evidence; open exceptions accepted by a named owner | pending integration evidence | tested: every row of control-matrix section 1 has evidence (B12 partial: the CI and push secret scan follow S14; since 29 November 2026 the browser suite runs on every pull request and nightly through `.github/workflows/e2e.yml` ([runs](https://github.com/tinnox-au/tinnox-cms/actions/workflows/e2e.yml)), not yet as a required check). Open exceptions still need acceptance by a named owner (needs TINNOX input) |
| 12 | Vulnerability handling | Disclosure contact, `security.txt`, dependency-update process operating, CI and push scanning as specified in S14 | deferred (process written in section 6; CI never executed) | deferred (process written. Full CI runs on every pull request and every push to `main` that changes a file other than `STATUS.md`. Every branch push runs the secret scan. Since 29 November 2026 the browser suite runs on every pull request and nightly through `.github/workflows/e2e.yml` ([runs](https://github.com/tinnox-au/tinnox-cms/actions/workflows/e2e.yml)), not yet a required check; no disclosure contact) |
| 13 | Tenant off-boarding and deletion | Organisation deletion and data return designed and tested | deferred | deferred |
| 14 | Malicious-content scanning of uploads | Decision recorded: add scanning, or accept the exception | needs TINNOX input | needs TINNOX input (no scanning in M0; structural inspection only) |
| 15 | Hardware claims | No NovaStar, Huidu or kiosk compatibility claimed without the tests in `docs/hardware-next-step.md` | deferred | deferred (no hardware tested; no compatibility claimed) |
| 16 | Spam Act check for alert e-mails (CMS-15) | TINNOX has determined, with advice, whether screen alert e-mails and the confirmation e-mail are commercial electronic messages under the Spam Act 2003, and so whether they need an unsubscribe facility. Today each e-mail's footer says who to ask (an Admin of the organisation) and there is no unsubscribe link | needs TINNOX input (open, 2026-11-21) | needs TINNOX input (open) |

## 6. Dependency-update process

Tooling facts (from `docs/dev-handoff.md`): exact versions, committed `package-lock.json`, `npm ci` for installs; the lockfile must be changed with npm 11 (`npx npm@11.21.2 install <pkg>@<exact version> -w <workspace>`) because the host's npm 10.9.2 fails on `npm install`; container images are pinned by tag and digest in `infra/docker-compose.yml`. A refresh of `package-lock.json` that only follows edited manifests may be written with the host's npm 10.9.2 (`npm install --package-lock-only`), as was done on 2026-11-22; the committed lockfile carries 32 `"peer": true` flags that npm 11.21.2 drops (found on 2026-11-22), so the first lockfile write with npm 11 should drop them in a commit of its own.

Routine, at least monthly, and whenever an advisory arrives:

1. `npm run audit` and review. High and critical findings in run-time dependencies are fixed or mitigated before the next release; anything left open is recorded in the table below with an owner and a review date. Do not use `npm audit fix --force`.
   `npm run audit` (`scripts/audit.ts`, run in CI) fails on any high or critical advisory. The one way to let such an advisory pass is a dated exception, for a development-only advisory with no fixed release: list it in `scripts/audit-exceptions.json` (advisory id, package, reason, owner, review date at most 90 days ahead) and in the table below. The check fails again after the review date (upgrade, or renew the entry with a new date at most 90 days ahead), once the advisory is no longer reported (remove the entry: a new date does not help), and as soon as the advisory reaches a run-time dependency in `npm audit --omit=dev` (no exception applies there: upgrade or mitigate).
2. `npm outdated` to list available updates. Group them: security fixes first, then run-time, then development tooling.
3. Update one group at a time with exact versions. Read the changelog for anything touching authentication, sessions, parsing, multipart upload, image or video handling, the database driver or the web framework.
4. Review the lockfile diff: new transitive packages, changed registries or integrity hashes, new install scripts.
5. Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:integration`, `npm run build`, `npm run test:e2e`, `npm run audit`, `npm run scan:secrets`. All must pass; do not weaken a test to pass an upgrade.
6. Container images (PostgreSQL, Keycloak, gitleaks, the media-worker base image including ffprobe): check for new patch releases on the same schedule; change the tag and its digest in one commit (`docker buildx imagetools inspect <image>:<tag>` prints the digest; `npm run check:docs` refuses an image pinned by tag only); re-run `npm run verify:oidc` after a Keycloak change (import format and token claims can change) and the integration tests after a PostgreSQL change.
7. Node.js: stay on a supported release line within `engines`; CI uses Node 22.
8. Merge through a reviewed pull request with CI green.

Urgent path: for an actively exploited vulnerability in a run-time dependency, do steps 3 to 5 for that package alone the same day, or apply a mitigation (disable the affected feature) and record it.

Open exceptions (keep current):

| Finding | Where | Severity | Why open | Owner | Review by |
|---|---|---|---|---|---|
| Host Node 23.10 is outside the supported engine ranges of eslint 10 and vitest 5 | Development machine | Low | CI uses Node 22 | _to be named_ | _to be set_ |

Not in place: a software bill of materials, licence checks, image scanning. Add these before external release (checklist items 7 and 12). In place since December 2026: automated update pull requests (Dependabot, `.github/dependabot.yml`) and static analysis (Semantic SAST, a job of `.github/workflows/ci.yml`; control matrix S20.1 to S20.6).

## 7. Membership operations

Stage C (CMS-13, DEC-35). For the pilot, TINNOX completes the invites customers request in the portal and handles lost sign-ins and lost Owners with `npm run provision -- <command>` (`scripts/provision-member.ts`; `--help` lists the commands). Every change is audited as `system` with the staff id, in the same transaction as the change. Every command except the daily `pending` also records a request reference.

- **Controlled host only.** Run it from a controlled TINNOX host, never from the API's host or container. It needs `DATABASE_MIGRATOR_URL` and the provisioning reader (`PROVISION_IDP_CLIENT_ID`, `PROVISION_IDP_CLIENT_SECRET`, a client that can only read accounts). Neither reaches the API, the media worker or the player: the API and the alert job read only their own variables (`RUNTIME_ENV_NAMES` in `apps/api/src/config.ts`), and in every mode refuse to start when a migrator, superuser, Keycloak-administrator or provisioning variable is in their environment, so a deployment sets their own variables for them and none of the administrator ones. Like the migration runner and the seed, it connects through `connectMigrator` (`packages/db/src/migrate.ts`), which refuses any database login or role but `tinnox_migrator`, the superuser acting as it included.
- **Update the checkout first.** The tool applies the rules of the checkout it is started from, so an old checkout applies old licence rules. Before the first command in CloudShell, check out the released commit: the newest Deploy run on GitHub whose log has the line `released <commit> to <environment>` names it, also when that run ended red afterwards. Then run `infra/aws/provision.sh <environment> --help`, which writes nothing, and compare that commit with the one it prints (`Environment <environment>, commit <short commit>`). If they differ, update the checkout again before any other command: the script does not compare them.
- **Clear the shell's history when you are done.** On AWS a username is the person's e-mail address, and a command with an address in it stays in the shell's history. In CloudShell, run `history -c && history -w` in every tab you used.
- **A customer's words in a command.** Read every address and every name a customer gave you before you put it in a command: a command line can run a command that is hidden in it. This holds for every command that takes one, and for creating the account. Never use an address that holds any of `` $ ` ; | & < > ( ) { } \ " `` or `!`: ask for a plain one (for an invite, the customer cancels it and sends a new one). Put every name and every address between single quotes. If it holds an apostrophe, put it between double quotes instead, and stop if it also holds any of `` $ ` \ " `` or `!`. For an invite, keep the person's name out of commands: `fulfil` takes it from the invite.
- **Daily: `pending`.** `provision-member pending --executed-by <staff id>` expires invites past their 14 days (their name and e-mail address are deleted) and lists the pending invites of every organisation.
- **Fulfil an invite.** First read the address, as the point "A customer's words in a command" says. Then create the identity-provider account with the required actions "set password" and "configure one-time code". Confirm the person with the requester, then send the username and the temporary password by different channels. Then run `provision-member fulfil <invite id> --username <username> --confirmed-with <reference of the confirmation> --executed-by <staff id>`. It takes the role and the name from the invite only, and refuses an account whose e-mail address differs from the invite's.
- **Weekly: removed members.** Compare the members with `removed_at` set against the identity-provider accounts that are still enabled, and disable each account that should not be.
- **Forgotten password.** Not a staff task since 21 December 2026: the person chooses "Forgot your password?" on the identity provider's sign-in pages and gets a code at their verified e-mail address (`infra/aws/identity.yml`). The reset leaves the authenticator in place. The development realm has no such link; reset a password there in Keycloak's console.
- **Lost authenticator.** Never by a link the person asks for themselves. The account is recovered, not replaced: the same account and the same membership, with a new password and a new authenticator, as at the first sign-in.
  1. *The request* comes from the Owner or an Admin of the person's organisation, as the portal's sign-in page tells people ("Trouble signing in?"); a request from the person alone is sent back to them. Only an organisation's sole Owner asks TINNOX directly, and then the identity check goes through a contact TINNOX already holds for that organisation (for example a call back to a known number), never a reply to the request itself. When the organisation has another active Owner or Admin, that person's confirmation is the `--confirmed-with` reference below.

     *Before step 2.* Run the command of step 3 without `--confirmed-with` and read the organisation it names. If it is not the organisation the request came from, stop: do nothing at the identity provider. If the organisation has another active Owner or Admin, the command refuses and changes nothing. If not, it goes through: it ends the person's sessions and writes its audit row. Run it again after step 2; the audit log then has two `membership.mfa_reset` rows for this reset.
  2. *At the identity provider* (Cognito, from CloudShell), three commands on the person's account: make the password temporary (`admin-set-user-password` without `--permanent`, with a random value nobody is told; the old password stops working), remove the authenticator (`admin-delete-software-token`), then re-send the invitation (`admin-create-user --message-action RESEND --desired-delivery-mediums EMAIL`), which e-mails a new temporary password. Cognito refuses the re-send to an account that is not on a temporary password ("Resend not possible"), so the first command is not optional.
  3. *In the CMS*: `provision-member mfa-reset --username <username> --request-ref <ref> --executed-by <staff id> [--confirmed-with <ref>]`, which ends the member's CMS sessions, sets their cut-off and writes `membership.mfa_reset`.
  4. *The person* signs in with the temporary password, chooses a new password and sets up the authenticator app. The temporary password lasts one day (`TemporaryPasswordValidityDays`); unused, it stops working, and the Owner or Admin asks again.

  Until the person has signed in, their mailbox alone is the way into the account, for a day at most (threat model section 24). While the account is on a temporary password Cognito sends no "Forgot your password?" code for it, so the temporary password is the only way in. Tried on the test pool with a throwaway account on 21 December 2026, in this order (`infra/aws/README.md` section 9); the order matters, because removing the authenticator first leaves the account with its old password and no authenticator until the next command. In the development realm, reset both credentials in Keycloak's console.
- **Names.** `provision-member set-name (--membership <id> | --username <username>) --name <name> --request-ref <ref> --executed-by <staff id>`, once for every member who existed before stage C (they show as "Unnamed person" with a short reference until then).
- **Lost Owner (break-glass).** Only on a written request from the customer, and with two different staff ids: `provision-member restore-owner --request-ref <ref> --executed-by <staff id> --approved-by <another staff id>`, with `--promote <membership id>` (a member who has signed in) or, when nobody active is left, `--successor <username>=<name> --replaces <membership id>`. The command checks that the two ids differ; it cannot prove that two people ran it. When neither form fits, for example when both Owners are gone and no other active member has ever signed in, stop and call Michael: nobody edits the database by hand.

### 7.1 Web pages: switching an organisation on or off

CMS-18 (DEC-49; `docs/portal-v2/stage-c-web-pages.md` sections 4.2, 7 and 9.3). A web page puts a third party's page on a customer's screens, so two switches gate it: `WEB_PAGES_ENABLED` for the environment (an API setting; `infra/deploy/release.sh` says in the release log which way it is), and a flag per organisation, which only TINNOX staff set, on the organisation's written request, with `npm run org-feature -- set web-pages on|off --org <organisation id> --request-ref <ref> --executed-by <staff id>` (`scripts/org-feature.ts`; against a deployed environment, `infra/aws/provision.sh <environment> org-feature set …`). It runs from a controlled host as section 7's tool does, needs only `DATABASE_MIGRATOR_URL`, and writes the flag and its audit row (`org.feature_set`, actor `system`, with the request reference and the staff id) in one transaction. A run that finds the flag already so changes nothing and writes no row. No release is needed: the API reads the flag on each request.

**Before a switch-on**, every line, in this order:

1. The organisation's written request is on file, and its reference is what `--request-ref` will carry.
2. The organisation has been given the limits (public `https` pages only; a page behind a log-in shows its log-in screen; cookie banners stay on the sign; a page in a layout zone, on a rotated screen or on a screen with a content area must allow being shown inside another page) and the privacy text of RES-131: a screen that shows a web page sends its public address, browser version and timing to that page's host and to whatever the page loads, possibly overseas.
3. TINNOX's written answer on DEC-13 (decision H of the design note) is on file.
4. Every device that is to show a web page is a supervised pilot device, on an image with the features `web-window-1` and `web-frame-1`. A device that showed web pages on an older image is flashed again and paired again first.
5. Every Chrome-tab player that is to show one runs in a Chrome profile of its own, with nothing signed in, on a Chrome no older than the age limit set at the acceptance of RES-128.
6. Every screen that is to show one is on a player release that reads manifest version 6 (the screen's Overview tab says so when it is not).
7. `WEB_PAGES_ENABLED=true` is among the environment's API parameters, and the last release's log says "web pages are switched on for this environment". With it off the organisation's flag does nothing.
8. Run the tool. Then read the organisation's audit log for the `org.feature_set` row (category "Organisation features") with this request's reference, and ask the organisation's Owner to confirm that the Web pages page no longer says that web pages are not switched on (the session reports `features.webPages`).

**Switch-off**, at the organisation's request or TINNOX's own decision (the reference is then the ticket that records why):

1. Run the tool with `off` and check its `org.feature_set` row.
2. Push to every screen of the organisation that shows a web page: a publication is immutable, so a screen keeps showing the web items it holds until its next push. Until build step 6 lands there is no such publication, and this line has nothing to do.
3. Look at what is stored: the Web pages page still lists the organisation's web pages (and so does `GET /api/web-pages`), each with its address, and a member with `content.delete` can remove them; playlists keep the web items they hold and can drop them, and no web page can be added to one. A write that was in flight at the switch-off may have committed just after it (the API reads the flag without a lock): if the list or a playlist holds a web page the organisation did not have before, it was that write.
4. To switch web pages off for every organisation at once, set `WEB_PAGES_ENABLED=false` (or delete the parameter) and release: the flags stay as they are and do nothing.

### 7.2 Licences: grant, extend, add screens, end, void and list

Licence phase 1 (board card CMS-105; `docs/licence-phase-1-build-spec.md` sections 4 and 5; control matrix B26). A licence is a row that TINNOX staff write for one customer organisation: a plan, a number of screens, a first day and a last day. Nobody types a key. The licence number (`TNX-XXXX-XXXX`) is a reference for support and invoices and authorises nothing. An organisation is in try-out until a licence counts, active while one counts, and locked once none counts; try-out and locked are read-only ("look and remove"), and screens keep playing in every state. Staff use the provisioning tool of section 7, `npm run provision -- <command>` (`scripts/lib/provision.ts`; against a deployed environment, `infra/aws/provision.sh <environment> <command> …`), from a controlled host as section 7 says, never from the API's host. Each change writes the licence and its audit row (`org.licence_grant` or `org.licence_end`, actor `system`, with the request reference and the staff id) in one transaction. The organisation's Owners and Admins see those rows, request reference and staff id included, in their activity log (Michael, 2026-12-17, spec 6.4).

**Who.** For now Michael runs the licence commands and the monthly check (his answer to approval 19 of the spec's section 10 on 2026-12-17: "For now, Michael will do it"). The recommendation of two named operators stays open for when a second person joins (NEEDS TINNOX INPUT then).

| Role | Responsibility | Named person |
|---|---|---|
| Licence operator | Holds the migrator's sign-in on the controlled host and runs the commands below, each against a written request or order | Michael, for now; a second operator _to be named_ when a second person joins |
| Licence checker | Runs the monthly check of licences against orders, below, and raises what differs | Michael, for now |

**Rules for every command.**

- **The organisation is named twice** by every `licence-grant` and `licence-end`. `--org` is its id and `--org-name` its name exactly as stored; when the two do not name the same organisation, the command writes nothing, and its refusal names neither. Copy both from the order and from what `org-create` printed, never from memory.
- **A request reference, never a customer's name.** `--request-ref` is the reference of the written request or order (a quote, order or ticket number), unique per organisation, with no `@` or space. It never carries a customer's or a person's name: it is in the `org.licence_grant` and `org.licence_end` audit rows, which the customer's Owners and Admins read in the activity log and any API process can read for every organisation (spec 3.6); the licence rows' own request reference column is kept from the API, but the audit rows are not. `--executed-by` is the operator's work handle, never an e-mail address.
- **Dates are Sydney days.** `YYYY-MM-DD`: `--until` is the last day that counts, in full; `--from` the first (without it, from now, or from the day after a running trial's last day; never before today).
- **The closed lists.** `--plan` is `essential`, `professional` or `custom` (a label in phase 1); `--reason` is `contract`, `pilot`, `demo`, `hardware_included` or `staff_exception`, the five staff reasons (`trial` is never given with `--reason`: only `--trial 7` or `--trial 30` writes it, with 1 to 5 screens); `--screens` is 1 to 10,000, and a licence lasts at most 10 years. `npm run provision -- --help` prints them.

**The commands.**

| Task | Command | Notes |
|---|---|---|
| A new customer, try-out | `org-create --org-name <name> --timezone <IANA zone> [--site-name <name>] --owner <username>=<name> [--owner …] --request-ref <ref> --executed-by <staff id> --try-out` | Writes no licence: the organisation is read-only and the try-out never ends. Without `--try-out` the licence options are required, so no organisation is a try-out by oversight |
| A new customer, licensed | The same, with `--plan <plan> --screens <n> --until <date> [--from <date>] --reason <reason>` instead of `--try-out` | Writes the first licence and its audit row in the same transaction |
| A new customer, trial | The same as try-out, with `--trial 7\|30 --plan <plan> --screens <1 to 5>` instead of `--try-out` | Only while the organisation is in try-out (no licence has counted yet; one on file to start later is fine), and one per organisation ever. The trial starts now, and its last day is the 7th or 30th Sydney day after today. It counts to that day: when a licence on file starts before that, the two add up. To prevent it, run `licence-end --until <the day before the licence's first day>` on the trial. Do this only when the licence runs at least as long as the trial, or another licence counts then; otherwise the organisation locks after the licence's last day. Before granting one, look for an earlier organisation of the same customer in TINNOX's order book and in the audit export of section 1.4 (`org.licence_grant` rows with the reason `trial`): the limit is one trial per organisation, not per customer (design item 21 of `docs/licence-trials-design.md`) |
| Grant a trial | `licence-grant --org <id> --org-name <name> --trial 7\|30 --plan <plan> --screens <1 to 5> --request-ref <ref> --executed-by <staff id>` | The same rules as a new customer's trial: only while the organisation is in try-out, one per organisation ever, it starts now and its last day is the 7th or 30th Sydney day after today. Look for an earlier organisation of the same customer first. It takes no `--until`, `--from` or `--reason` |
| Grant: switch on, renew, or add screens | `licence-grant --org <id> --org-name <name> --plan <plan> --screens <n> --until <date> [--from <date>] --reason <reason> --request-ref <ref> --executed-by <staff id>` | Licences add up: 20 more screens from March is a second licence of 20 screens with its own request reference, never a change to the first. A grant without `--from` starts now and adds to every licence that still counts, so a renewal granted while the current licence still runs takes `--from <the day after the current licence's last day>`. A renewal after a licence has ended is a new licence. A licence granted during a trial without `--from` starts the day after the trial's last day, and the tool says so; an earlier `--from` adds the two up until the earlier of their last days, and the tool prints the command that ends the trial: with `--now` when the licence starts today, and with `--until <the day before the licence's first day>` when it starts later |
| Extend | `licence-end --org <id> --org-name <name> --licence TNX-… --until <later date> --request-ref <ref> --executed-by <staff id>` | A later last day extends a licence that has not ended. An ended licence is not given a new end: grant a new one. A trial's last day moves to the 30th day after its first at most; more is a licence |
| Fewer screens | From a later day: `licence-end` on the licence `--until <its new last day>`, then `licence-grant` with the new number of screens and `--from <the day after that last day>`. From now: `licence-grant` with the new number and `--from <today>` first, then `licence-end` on the old licence or trial `--now` | Nothing overwrites a count, so the history reads as it happened. A grant without `--from` overlaps the old licence, and the two add up until the earlier of their last days; during a trial it starts the day after the trial's last day instead. Ending the old licence before the new one is granted locks an organisation that had only that licence until the grant runs |
| End | `licence-end --org <id> --org-name <name> --licence TNX-… --now --request-ref <ref> --executed-by <staff id>`, or `--until <date>` for a last day of today or later | A licence that has not started cannot end now: void it. A licence that has started, a trial included, is ended with `--now` |
| Void a mistake | `licence-end --org <id> --org-name <name> --licence TNX-… --void --request-ref <ref> --executed-by <staff id>` | Only a licence that has not started may be voided (shared decision 2, 2026-12-18); a licence that has started is ended with `--now`, and a trial can never be voided. Sets the end to the start, so the licence never counted: voiding a wrong first licence that has not started returns the organisation to try-out. Once a first licence has started, ending it leaves the organisation locked until a licence is granted. A void licence never changes again |
| List | `licence-list --org <id>` | Reads only, and writes no audit row (approval 9) |

**What each prints.** After every change and for `licence-list`: the organisation's name and id; each licence with its number, plan, screens, status (current, upcoming, ended or void), first and last day in Sydney time and its instants in UTC; the state (`State: active, limit … screens, active until …`, `State: locked since …` or `State: try-out …`); `Screens connected: …`; and a `WARNING:` line when more screens are connected than licensed. A grant first prints `Licence TNX-… written.` and an end `Licence TNX-… now ends at … (was …).` The same grant or end run again prints `nothing changed` and writes no audit row; a grant whose request reference already holds a different licence is refused, and so is an end when another run changed that licence's end first (run `licence-list` and decide again). `outcome unknown` means the commit was not confirmed: run `licence-list` before running the command again, unchanged.

**After every change.** Check the printed state, limit and last day against the order, and every `WARNING:` line: a change that parks screens, now or on a later day, says so (parked screens, step 4 below). Ask the organisation's Owner to reload the portal: the banner, the Licence page and the Screens page's "N of M in use" follow the session.

**After any trial or licence grant**, once every grant for that organisation has finished, run `licence-list --org <id>` and read it (RES-145: the tool takes no lock, so two runs at once for one organisation can both commit, and a licence granted without `--from` starts at the trial's end that the run read; the list a command prints is read inside its own transaction, so it does not show a run that committed after it). Fix an overlap of a trial and a licence that counts now with `licence-end --now` on the trial; when the licence starts only at the trial's end (the trial was extended meanwhile), use `licence-end --until <the day before the licence's first day>` on the trial instead, since ending it now would lock the organisation until the licence starts. Fix a late start with `licence-end --void` on the licence that has not started, then a new grant with `--from` under a new request reference (the order's reference already holds the voided licence).

To start a licence today for an organisation on a trial: grant with `--from <today>`, then end the trial `--now`. When the order names a later first day, give it with `--from` (the Grant row). When it names none, leave out `--from`: the licence starts the day after the trial's last day and the trial runs on. Never follow a grant without `--from` with `--now` on the trial: that locks the organisation until the licence starts.

**After a licence-end that takes effect now** (`--now`). The API reads the licence without a lock (RES-136), so a write that read "active" just before the end committed may itself commit just after it. Look at what changed around that moment: the organisation's audit rows from a minute before the `org.licence_end` row to a minute after it (the database administrator exports them from the controlled host as in section 1.4, or the organisation's Owner or Admin reads the activity log). A row's time is when its transaction started, not when it committed, and the activity log lists rows in the order they were inserted, not committed: a write that read "active" before the end committed started before it, so its row is stamped before the end row, often before the end's own time. So every successful write row in that window, on both sides of the end row (an upload, a publication, a screen paired, an edit), is a candidate; one stamped after the end row that the read-only rule refuses (anything but a removal, a sign-out, clearing an emergency message, or sending one within DEC-51's limit) can only be such a write. Each is what the organisation could have done a moment earlier, and a read-only organisation can still remove it; judge each candidate against the order, record what was found under the request reference, and raise it with the customer only when the order says the organisation must not have it. A screen claimed before the end whose player has not collected its credential can still connect afterwards (`sec.pairing_complete` checks no licence): it was counted against the limit in force when it was claimed, so after an end that locks the organisation or lowers its limit its collection can take the screens connected above the new limit; the next `licence-list` shows it on the `WARNING:` line.

**Monthly: licences against orders** (the licence checker).

1. List the organisations: every customer in TINNOX's order book, and every organisation with an `org.licence_grant` row in the audit export (the database administrator exports `audit_event` as in section 1.4). No command lists every organisation's licences at once: that is a read across organisations, which the e-mail phase brings (spec section 2).
2. For each, run `licence-list --org <id>` and compare every licence's plan, screens, first and last day with its order, and the state with what the customer was promised.
3. Check that every licence the list shows has its `org.licence_grant` row, with the request reference of an order or a ticket and the staff id of a licence operator, and that every end has its `org.licence_end` row. A licence or an end without its row was written without the tool, which only the migrator's sign-in can do (spec 3.6): treat it as an incident (section 1).
4. Note every `WARNING:` line and every licence whose last day is within 60 days, and give each to the customer contact. A `WARNING:` line that says more screens are connected than the limit (0 in try-out and locked): beside an active state, the screens added last are parked, keep playing what they have and take nothing new (`docs/licence-parked-screens-design.md`), so tell the customer which to disconnect or what to order; beside a try-out or locked state the organisation publishes nothing, and its screens keep playing what they hold. A `WARNING: from <day> (Sydney) the limit will be …` line is a coming drop that will park screens on that day, one line for each: the customer's Screens page names them from 14 days before, and staff correct a change they did not mean before the day (a licence that has not started may be voided; once it has started it is ended with `--now`, or a licence is granted).
5. Record the day, who checked, and what differed.

### 7.3 Directories: switching an environment on or off

CMS-142 (the Directory plan, section 11, decided by Michael on 2026-12-22). A directory needs manifest version 7, and a screen whose player reads less refuses a publication that holds one and keeps its old content. So one switch per environment, `DIRECTORY_APPS_ENABLED` (an API setting, `true` or `false`; any other value stops the API at start and `infra/deploy/release.sh` refuses it before anything stops), gates three things, as the web pages switch does: creating a directory, adding one to a playlist, and publishing or pushing content that holds one. There is no flag per organisation. With it off, `POST /api/apps` refuses a directory (409) and the Apps page does not offer one to create; a playlist save that adds a directory is refused (400), while one already held may be kept, moved, retimed or removed, and a playlist that holds one cannot be copied (409); publish, the push plan and push refuse content that holds one (`directory_not_enabled`). Directories already stored stay listed, editable and deletable.

**Before a switch-on**, every line, in this order:

1. Every screen of the environment that is to show a directory runs a player release that reads manifest version 7. That is 0.10.0 for a Chrome-tab player and 0.11.0 for a Linux device; until its screens run them, an environment's switch stays off.
2. Set `DIRECTORY_APPS_ENABLED=true` among the environment's API parameters and release. The release log says "directories are switched on for this environment".
3. Check that the portal's Create app dialog offers Directory (the session reports `features.directory`).

**Switch-off:**

1. Set `DIRECTORY_APPS_ENABLED=false` (or delete the parameter) and release. The release log says "directories are switched off for this environment".
2. Open the push plan. A screen whose content holds a directory shows as blocked (`directory_not_enabled`). For each, take the directory out of its playlists, layouts and schedules, then push. Not urgent: these screens already run players that read version 7 and keep playing what they hold until the push.

## 8. Migrating and starting the services

Before approving a deployment, the deploy reviewer confirms that full CI passed on the newest commit on `main` that changed any file other than `STATUS.md`. The tip of `main` is often a board-only commit with only a secret scan.

Written 2026-11-23, after step 12 of the poteto pyramid plan (`docs/coding_guide/poteto_pyramid/adoption-plan.md`) and the review fixes after it. Three behaviours an operator meets on a deployment; each is said here once.

- **`npm run db:migrate` also checks the schema, and exits 1 on a database changed outside the migrations.** The runner checks the invariants of `packages/db/src/schema-invariants.ts` after each file and before that file's COMMIT, and once when no file is pending. They cover every schema but PostgreSQL's own: forced row-level security on every table, exactly the one tenant policy on every table `tinnox_app` can use, no trigger outside its ordinary enabled state, no `SECURITY DEFINER` function outside `sec`, nothing owned by `tinnox_app`, and the pinned, `tinnox_app`-only `sec.*` functions. A file that breaks one is rolled back with its history row. With nothing pending, the run changes nothing and stops, so a deploy that runs `db:migrate` before it starts the services stops there until the database is put right. The error names every object and what to do. A problem that is older than the run refuses every pending file too, unless the first pending file repairs it: repair it by hand as the database administrator, or in a migration that is the first one pending (a repair that sorts behind another pending file is never reached), then run again. The application database takes no extension that creates tables or `SECURITY DEFINER` functions (for example PostGIS or `pg_cron`): the runner refuses them in any schema, and no migration can repair an object an extension owns, so the administrator removes the extension from this database (`DROP EXTENSION`). Whether to exempt extension objects is to be decided with the first extension. Not yet tried on a hosted database: none exists.
- **The API and the alert job exit 1 when the database does not answer at start-up.** Before they listen or run, they connect and read the session and role from the catalogue (`assertRuntimeRole` in `packages/db/src/pool.ts`). A database that is down or slower than the pool's 5 second connect timeout gives "could not check its database role" and exit 1, as a wrong role does; before 2026-11-22 (step 12) the API started and reported not ready until the database came back. Start them after PostgreSQL is ready, or run them under a supervisor that restarts them (`apps/api/src/main.ts`). An instance that is already running is unaffected by a later outage: its requests fail and its readiness check reports it.
- **Until `REVIEWED_SMTP_HOSTS` names a host, production sends no alert e-mail, and `alerts:once` exits 1 there with or without `SMTP_HOST`.** With `SMTP_HOST` set, `loadConfig` refuses any host that is not listed (`apps/api/src/config.ts`, section 4, D23); with it unset, the job stops with "e-mail alerts are off". Do not schedule `alerts:once` in production before the provider review (item 4 of section 5). The API in production with `SMTP_HOST` unset starts and runs without e-mail alerts.

### 8.1 Next release — Poteto contract and deploy checks (2026-12-02)

- **PRA-07 — Preserve drafts and reload editors before Save.** Before release, tell operators to copy any unsaved playlist, schedule, layout or app edits (an app's since 2026-12-24). Once the new portal is live, reload those open tabs, reapply the edits to the current version, then save. Update any external client that PUTs one of them, or PATCHes an app's `content`, to send the `updatedAt` of the version it edited as `expectedUpdatedAt`. An old tab that omits the field gets HTTP 400 until reloaded, even if nobody else has edited the document. If the supplied version differs from the stored one, the API returns HTTP 409 (`stale`). POST is unchanged. The PUT schemas require the field, and `lockAtVersion` checks the supplied version. [playlist.ts:167](../../packages/contracts/src/playlist.ts#L167), [schedule.ts:181](../../packages/contracts/src/schedule.ts#L181), [layout.ts:103](../../packages/contracts/src/layout.ts#L103), [document-version.ts:67–81](../../apps/api/src/document-version.ts#L67-L81).
- **PRA-07a — Reload open tabs before changing working hours, tags or categories (2026-12-25, D24).** In a portal tab opened before this release, saving a screen's working hours gets HTTP 400 until the tab is reloaded, and nothing is changed. Saving the tags of a screen on its Tags tab, the tags of a media file on its details page, or the categories of a Wayfinding app still goes through from such a tab and still replaces the whole set, so it can overwrite a colleague's change until the tab is reloaded. Update any external client that PATCHes a screen's `workingHours` to send the hours it read as `expectedWorkingHours`; while other hours are stored the API answers HTTP 409 (`stale`).
- **PRA-08 — Preflight migration 0016 before stopping the production API.** Before invoking the release that runs 0016, run `npm run db:migrate` against a recent copy of real production data with 0016 pending. Use the same PostgreSQL major version if possible. The migration holds `ACCESS EXCLUSIVE` on `member_invite`, `alert_recipient` and `media` until commit. It scans each table twice, first to find invalid rows and again to validate its new constraint. Lock waits are 5 s for the application pool and 30 s for the migrator. [0016_twin_guards.sql:35–40](../../db/migrations/0016_twin_guards.sql#L35-L40), [pool.ts:71](../../packages/db/src/pool.ts#L71), [migrate.ts:192](../../packages/db/src/migrate.ts#L192).

  If an existing e-mail address or media availability year fails the new checks, 0016 aborts, reports the table and row IDs, and changes nothing. Resolve those rows with their organisation and repeat the preflight on a fresh copy. Record a passing run before cutover. The release script calls `stop_api` before `run_migrations`, so a failed migration leaves the API down until a release succeeds. [0016_twin_guards.sql:53–68](../../db/migrations/0016_twin_guards.sql#L53-L68), [release.sh:205–209](../../infra/deploy/release.sh#L205-L209), [release.sh:62–69](../../infra/deploy/release.sh#L62-L69).
- **PRA-09 — Check SMTP before start-up.** Until `REVIEWED_SMTP_HOSTS` lists an approved host, leave `SMTP_HOST` unset in production and in the matching staging configuration. In staging, use `NODE_ENV=production` for both checks because only that mode enforces the host list. Confirm the API starts with alert e-mail off. For one start only, supply `SMTP_HOST=unreviewed.invalid` and a valid `MAIL_FROM`. Confirm the refusal includes `SMTP_HOST is not a reviewed mail host`, then restart with `SMTP_HOST` unset. Keep `alerts:once` unscheduled in production until the provider review, as set out in [section 8](#8-migrating-and-starting-the-services) and [section 5, item 4](#5-pre-customer-release-checklist).

### 8.2 Next release — licences, phase 1 (2026-12-17)

- **Licences before the gate.** The release adds migration 0026 and an API that refuses every change of an organisation with no licence that counts. Every organisation that exists is a try-out, and so read-only, from the moment that API starts until staff grant its licence (section 7.2). The spec's order is: deploy the table and the commands, write a licence for each organisation that exists, then deploy the gate (`docs/licence-phase-1-build-spec.md` section 8); a single release instead needs the grants straight after its migrations, before anyone is told it is live. Production has no customers yet.
- **Reload open portal tabs** (residual EAX-10). The session gains its `licence` field and publish and push gain the rejection code `licence_required`, and the portal reads both answers strictly. A tab built before the release keeps its last session; a fresh load of an old build shows the "newer version" notice or an error, and the first push that answers `licence_required` gets `invalid_response`, until the tab is reloaded. Tell operators to reload every open tab once the release is live.
- **To lift the limits, release forward, never an older commit.** The normal deploy (`infra/deploy/release.sh`) cannot start a commit that lacks a migration this database has: it stops the API, the migration runner refuses the database, and no API runs until a release that has every migration succeeds. To take a rule out, release a new commit that removes the rule and keeps every migration file. Without the screen limit (slice S7) screens are claimed without being counted, and without the read-only rule (slice S6) a try-out or locked organisation can change anything, for as long as that release serves. The licences stay in their table. The normal deploy stops the API before it starts the new one, so two releases never serve at once. After the release that brings the rule back, run `licence-list` for each organisation and read its `WARNING:` lines (section 7.2).
- **The seed's licence and the clock, for whoever runs the browser suite.** The development seed's licences start at the database's `now()`, and the API judges them by its host's clock. When the database's clock runs ahead (a Docker VM after the machine sleeps), writes made straight after seeding answer `409 licence_required` as a try-out until the host's clock passes the licence's start: wait a moment, or check the Docker VM's clock against the host's (Michael accepted this as a caveat on 2026-12-17; `tests/README.md` and `docs/dev-handoff.md` say the same).

### 8.3 Next release — parked screens (licence slice S10)

`docs/licence-parked-screens-design.md`, approved by Michael on 2026-12-18; decision DEC-51 (`docs/decisions-2026-11.md`, 2026-12-20).

- **Migration 0028 first.** It adds one read-only function, `sec.displays_in_use()`, and changes no table. An API from before 0028 never calls it, so migrate, then start the new API.
- **Reload open portal tabs, once for the grouped release** (shared decision 13). The session's `licence.screens` gains `drop`, the screen status view gains `parked` and `parkedFrom`, publish and push gain the rejection code `screen_parked`, and an emergency message can be refused with 409 `licence_restricted`. The portal reads them strictly, so a tab from before the release cannot read the new answers until it is reloaded.
- **An organisation already over its limit is parked at once.** On the first request after the release, its screens added last, as many as it is over, take no new publication. Before deploying, run `licence-list` for each active organisation: a `WARNING: … connected, more than the limit` line names how many will be parked, and the customer should hear it first.
- **Emergency messages while read-only change too.** A try-out or locked organisation, and a message to a parked screen, may send only the highest severity, at most 60 minutes, at most 3 Emergency messages in 24 hours (shared decision 5).
- **Tell each customer, once, what to do in an emergency while screens are parked.** While any of its screens is parked, a message to every screen must be an Emergency of at most 60 minutes, at most 3 in 24 hours, so a Warning to All screens is refused (DEC-51). The line for staff to give: "In an emergency while screens are parked, send to the screens that are not parked." A message to named screens that are not parked is not limited.
- **To lift parking and the emergency limits, release forward too** (section 8.2): a new commit that removes the rule and keeps every migration file. RES-138 is open again until a release brings the rule back.

### 8.4 Next release — licence trials

`docs/licence-trials-design.md`, approved by Michael on 2026-12-18; decision DEC-52 (`docs/decisions-2026-11.md`).

- **Migration 0029 first.** It adds the reason `trial`, two checks and one index to `licence_grant`, and lets the API read a licence's reason; no row changes. An API from before 0029 keeps working, so migrate, then start the new API.
- **Reload open portal tabs, once for the grouped release** (shared decision 13). The session's licence summary gains `trial`, and each licence its `kind`.

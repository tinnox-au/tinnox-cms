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
| Player device lost, cloned or token suspected stolen | Portal: revoke the player for that display (`POST /api/displays/:id/revoke-player`). Re-pair a trusted device. Revocation does not erase content already cached on the old device. TINNOX staff cannot revoke: an Owner, Admin or Editor of the customer does it. For a copy without theft, read section 7.6 first: nothing has to stop at once, and a revoked screen may be refused a new pairing. |
| Member account or session suspected stolen | First, in the portal: an Owner or Admin of the organisation uses "Sign out everywhere" on the Users page, or removes the person. Either ends every session of that member and sets their cut-off, so a browser still signed in at the identity provider must enter the password and one-time code again. Identity provider: end the user's sessions, reset credentials and the second factor (section 7, identity check), disable the account if needed. When nobody in the customer can act (for example the stolen account is their only Owner), the database administrator runs: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres psql -U postgres -d tinnox -v ON_ERROR_STOP=1 -v subject='<oidc subject>' < scripts/revoke-subject-sessions.sql`. It first prints `member_found` with one row: no row means no membership has that subject, so nothing is revoked (check the subject; if TINNOX is provisioning that person right now, finish that and run the script again). If it stops with `session_revoke_membership requires an organisation context`, that person was provisioned while the script ran and nothing was changed: run it again. It revokes that subject's live sessions (the rows stay as evidence) and sets the member's cut-off, and writes a `membership.sessions_end` audit event per membership and an `auth.logout` event per membership that had a live session (actor `system`, `reason: incident_revocation`) in the same transaction. Tested by `tests/integration/session-revoke-all.test.ts`. |
| Every operator session must end (stolen cookies suspected at scale, host or environment compromised) | Database, as administrator: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres psql -U postgres -d tinnox -v ON_ERROR_STOP=1 < scripts/revoke-all-sessions.sql`. It revokes every live session in every organisation and writes one `auth.logout` audit event per organisation (actor `system`, `reason: global_revocation`, `sessions: n`) in the same transaction. Check that `... psql -U postgres -d tinnox -At -c "SELECT count(*) FROM public.session WHERE revoked_at IS NULL AND expires_at > now()"` prints `0`. Sessions at the identity provider are separate: end them there too, or users sign straight back in. Tested by `tests/integration/session-revoke-all.test.ts`. |
| Upgrading a database that served real players on a version before migration 0010 | Once, after the migrations have run. Before 0010, a pairing code an operator had accepted stayed valid when the screen's player was revoked or another code was accepted for the screen, and a player that collected it afterwards got a credential that is still active. Migration 0012 cancels codes not yet collected; it cannot judge credentials already collected. List them, as administrator: `docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres psql -U postgres -d tinnox -v ON_ERROR_STOP=1 < scripts/find-suspect-registrations.sql`. It changes nothing. Each row is an active credential whose screen had its player revoked, or another code accepted, between the acceptance of its code and its collection. Decide for each row and revoke in the portal ("Revoke player" on that screen). It reads the audit trail, so it reaches as far back as that is kept. No row means nothing to do. Tested by `tests/integration/suspect-registrations.test.ts`. |
| Server secret exposed (`SESSION_SECRET`, `MEDIA_URL_HMAC_SECRET`, `PAIRING_CLIENT_KEY_SECRET`, `OIDC_CLIENT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_SECRET_NEXT`, a database password) | Replace the secret and restart. On AWS a restart is not enough: a new value counts from the next release. Rotating `SESSION_SECRET` only cancels sign-ins in progress (it keys the login state); it does **not** end established sessions, which are stored as an unkeyed SHA-256 of a random id. To sign everyone out, also use the row above. Rotating the HMAC secret invalidates outstanding media URLs (players request new ones). Development: `npm run setup -- --force`, then `npm run reset -- --yes` and start again (`docs/dev-handoff.md` section 8). Remove the secret from Git history if it was committed and treat it as exposed regardless. For a database password, first close the way the secret got out; after the change the database administrator also ends the sessions that role still has open, because a changed password does not close a session that is already open. The command that ends them is in step 4 under this table. How the Stripe key and the two webhook secrets are replaced: section 7.8. If somebody may control the API itself, follow all the steps under this table. |
| Somebody may control the API, or a staff licence command stops a second time with "another change of this organisation's licences is still running" | The steps under this table, in their order. |
| Wrong or hostile content on a screen | Publish a known-good playlist to the display, or revoke the player. Keep the offending publication row: it is immutable and is evidence. |
| Cross-organisation exposure suspected | Take the affected route or the whole API offline until understood. Preserve logs first. |
| Malicious upload suspected | Stop the media worker container; keep the job files; do not open the file on a workstation. |
| Compromised dependency or CI | Freeze merges and deployments; pin to the last known-good lockfile; rotate any secret the pipeline could read. |

**When somebody may control the API** (on AWS). Do the steps in this order and write down the time of each in UTC. The portal is down for every customer from step 2, or from step 1 if you close the ports, until the next release that succeeds.

*A staff licence command that stops a second time* can be a sign of it. The licence commands and the payments of one organisation take turns, and a command waits 30 seconds for its turn. A colleague's command, or a payment, holds a turn for a moment only. So first ask whether a colleague is running a licence command at that moment. If nobody is, the database administrator reads who holds the turn of this organisation, the way section 7.4 runs a query on AWS, with this one as the query's file:

```sql
SELECT a.pid, a.usename, a.state FROM pg_locks l JOIN pg_stat_activity a USING (pid)
WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
  AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('tinnox.licence_payment:<organisation id>', 0);
```

- No line: nobody holds it now. Run the command again.
- `tinnox_migrator`: a run of the staff tool that hangs. End it the same way with `SELECT pg_terminate_backend(<pid>);`, with the number from the answer, and run the command again.
- `tinnox_app`, and still there a minute later: treat it as this case. Somebody who controls the API can hold a turn for as long as one of its connections to the database stands (RES-162).

*What the screens do meanwhile.* They play on from what they have stored, by their schedules, also after a restart of the player. Nothing new reaches them: no push and no emergency message. An emergency message that shows already stays until its countdown ends or the player restarts. No e-mail of the CMS goes, screen alerts and licence notices included. A phone cannot open a wayfinding map. Stripe sends a message that got no answer again, for three days.

1. **Close their way into the server** (whoever does the releases). How they got in decides how. A stolen AWS sign-in or access key: switch it off in AWS. A hole in the API, or a dependency that was taken over: in the EC2 console, take the two inbound rules, for ports 80 and 443, off the server's security group, the one named `tinnox-cms-<environment>-server`. Leave its outbound rules: steps 2 to 4 need them. If you do not know how they got in, do both. The portal's address then no longer answers in a browser. This stops new visits only: a connection that is already open stays open, so it is step 2, stopping the server program, that puts an intruder out. Do steps 1 and 2 back to back, both before step 3, because the new password of step 3 is kept where the server can read it. Neither step removes somebody who has got out of the CMS program onto the server itself: these steps do not cover that case. Closing the ports was not tried yet (item 18 of section 5).
2. **Stop the API** (the same person), in a Session Manager session on the server:

   ```bash
   sudo docker stop --time 20 $(sudo docker ps -q --filter label=com.docker.compose.project=tinnox-cms-deploy --filter label=com.docker.compose.service=api)
   sudo docker ps --filter label=com.docker.compose.project=tinnox-cms-deploy --filter label=com.docker.compose.service=api
   ```

   It worked when the second command prints its line of headings and nothing under it. The API then stays stopped, also when the server restarts, until the next release. Let no release run before step 6. The API's log is kept for 30 days in the log group `/tinnox-cms/<environment>`; save the rest of the evidence (section 1.4) before that release, which replaces the container.
3. **Change the password of the API's database user** (the same person), in CloudShell, from a checkout of the released commit: `infra/aws/bootstrap.sh <environment> --rotate-database-passwords`. It changes both database passwords together, the API's and that of the staff tools. The staff tools read theirs again at every run, so their commands go on working. The script also puts the database's master password on the server for some minutes, which is one more reason for step 1. It worked when it prints "Stored new connection strings for tinnox_migrator and tinnox_app." and ends without a line that begins with "FAILED". Its last line says to start a release now. Do not do that yet.
4. **End the sessions that are still open** (the database administrator). A new password does not close them. Only the database's master user can end them: the database refuses it to `tinnox_migrator`, the user of the staff tools. In CloudShell, open the port forward of section 7.4 ("Running it on AWS, in CloudShell", step 2) in a first tab. In a second tab, run the two blocks below. Go on past the first only when it prints `OK`.

   ```bash
   env=<environment>
   output_of() { aws cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }
   database_host=$(output_of "tinnox-cms-$env-database" DatabaseHost)
   database_port=$(output_of "tinnox-cms-$env-database" DatabasePort)
   master_secret=$(output_of "tinnox-cms-$env-database" MasterUserSecretArn)
   work=$(mktemp -d)
   curl -fsS -m 60 -o "$work/ca.pem" 'https://truststore.pki.rds.amazonaws.com/ap-southeast-2/ap-southeast-2-bundle.pem'
   echo "d73890748b5a95551800df8a6f07c9c800e32ed34da7e6c9505918bf8ac2398b  $work/ca.pem" | sha256sum -c -
   ```

   ```bash
   chmod 755 "$work"; chmod 644 "$work/ca.pem"
   PGPASSWORD=$(aws secretsmanager get-secret-value --secret-id "$master_secret" --query SecretString --output text | jq -r .password)
   export PGPASSWORD
   docker run --rm --network host \
     --add-host "$database_host:127.0.0.1" \
     --read-only --user 70:70 --cap-drop ALL --security-opt no-new-privileges:true \
     --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
     --volume "$work/ca.pem:/ca.pem:ro" \
     --env PGPASSWORD \
     --entrypoint psql \
     'postgres:17.12-alpine3.24@sha256:d3244e8ce3f165ee3c93d9c4a4b1d0fe48b3a89e2287b717fdcbbde92d405065' \
     "host=$database_host port=$database_port dbname=postgres user=tinnox_master sslmode=verify-full sslrootcert=/ca.pem" \
     -X -v ON_ERROR_STOP=1 \
     -c "SELECT pid, pg_terminate_backend(pid, 10000) AS ended FROM pg_stat_activity WHERE usename = 'tinnox_app'" \
     -c "SELECT count(*) AS still_open FROM pg_stat_activity WHERE usename = 'tinnox_app'"
   unset PGPASSWORD
   rm -rf -- "$work"
   ```

   It worked when every line of the first answer says `t` and `still_open` is 0. No line at all means that no session was left. If `still_open` is not 0, run both blocks again. If sessions keep coming back, somebody has the new password: go back to step 1. On 28 December 2026 the two statements were tried on a local database, with a user made for the trial. They have not been tried on AWS yet (item 18 of section 5).
5. **Withdraw the offers and look at the licences** (the licence operator). The database administrator lists every offer, the withdrawn ones too. That is the block of step 1 of the monthly check (section 7.2), with this statement in place of its last `SELECT`: `SELECT org_id, id, withdrawn_at FROM licence_offer ORDER BY org_id;`. Keep the other four lines of the block. The answer counts only when it prints `tinnox_definer`. Without the line `SET LOCAL ROLE` it is empty whatever the table holds, which looks like "none". Then close the port forward (Ctrl-C in the first tab): the staff commands open their own, and stop when the port is taken. Step 6 needs it again. Withdraw each that has no `withdrawn_at` with `licence-offer-withdraw` (section 7.2) and void its open invoices in Stripe, but not one that was paid and then opened again: for it, do what the end of "A refund" in section 7.8 says. Then match every paid licence to its invoice in Stripe, as step 5 of the monthly check says, for every organisation on that list. Do not trust the audit rows of payments for this: the API writes them itself. End a paid licence that has no paid invoice with `licence-end`, with the same exception. The exception holds only when Stripe or the bank statement shows that the payment came. The invoice's number on a licence does not show it here: whoever controlled the API could write that number. If neither shows a payment, the invoice was never paid: void it and end the licence.
6. **Before the next release,** work through the rows "Every operator session must end" and "Server secret exposed" above, for every secret the API held. On AWS the first of the two runs otherwise than its row says: run `scripts/revoke-all-sessions.sql` as section 7.4 says ("Running it on AWS, in CloudShell"), copied to `~/query.sql`. It runs as `tinnox_migrator`, never as the master user of step 4. Check it the same way, with `BEGIN TRANSACTION READ ONLY; SET LOCAL ROLE tinnox_definer; SELECT current_user; SELECT count(*) FROM public.session WHERE revoked_at IS NULL AND expires_at > now(); COMMIT;`: it has to print `tinnox_definer` and then 0. The 0 counts only with that name: without the `SET LOCAL ROLE` it prints 0 whatever the table holds. Close the hole they came through. If you took the two rules of step 1 away, put them back by hand in the EC2 console: TCP 80 and TCP 443, each with the source 0.0.0.0/0. AWS does not put them back by itself. Then release.
7. **After the release,** open the portal and sign in, and run `licence-list` for one organisation. A withdrawn offer never opens again: write the offers that still stand as new ones, and send new invoices (section 7.8).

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
| Suppliers (hosting, identity provider, payment provider) | When their service is involved, and Stripe also when its key or a webhook secret got out | Technical lead |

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

A fuller check, if time allows: point a second API instance at `tinnox_restore` and the restored media directory and play a publication end to end. Start that second API with `SMTP_HOST=` (empty) and with its own `MEDIA_JOBS_DIR`, `MEDIA_ROOT` and `API_PORT` in its environment, because it also reads the root `.env`. With a mail server it would send the alerts and licence notices of the copy to real customers. With the shared jobs directory it would delete real uploads that are still waiting.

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
| Audit events | Member identifier (rows carry no names; names come from `membership` when the log is read) | Append-only; no deletion path in M0 | Security investigation and customer accountability | Nothing is deleted until the lawyer has answered (DEC-55 F, 2026-12-26). The tool that deletes old rows is the one exception to item 3 of section 5: Michael owns it, and it is due at least 6 months before the oldest production row reaches the period, or before the first customer if the period is under 12 months. NEEDS TINNOX INPUT (period, before the first external customer, and who may purge) |
| Media | Possibly (people in images or video) | Soft delete (`deleted_at`); files referenced by a publication cannot be hard-deleted | Customer's choice while a customer; then contract term | NEEDS TINNOX INPUT |
| Publications | Indirectly (references media) | Immutable; no deletion for any role | Evidence of what was sent to a screen | Deleted with a departed customer's data (DEC-55 E, 2026-12-26). NEEDS TINNOX INPUT (whether a published picture must be removable sooner, for example when a person in it asks: a question for the lawyer); a migrator-run purge procedure must be designed |
| Screens (`display`, CMS-41) | None intended (name, description, site, canvas, tags) | Since 2026-11-27 an Editor, Admin or Owner can delete a screen. The row is kept, marked deleted (`deleted_at`), with its assigned content cleared and its screen tags removed; it leaves every list, counter and push plan, and its id answers 404 like an unknown one. In the same transaction its player registration is revoked (reason `operator`, the row kept) and its claimed pairings are cancelled. Its publications stay (above), its heartbeat log ages out as above, and an open alert episode closes on the next alert run without an e-mail. Deleting a screen frees no storage: media its publications reference can only be soft-deleted, and soft-deleted media still counts against the organisation's quota | Evidence of what was sent to a screen; the audit trail names the screen by id only | NEEDS TINNOX INPUT; a migrator-run purge of deleted screens, with their publications, must be designed |
| Organisation, membership | Member identifier and display name | No deletion path; a removed member's row and name stay, so old activity stays readable (stage C) | Life of the customer relationship | A customer who leaves for good: 90 days locked, a notice, at least 90 more days, or sooner on written request, then a deletion that TINNOX staff start (DEC-55 E, 2026-12-26; built on 2026-12-31 as the staff command `org-delete`, CMS-195, with its runbook in `infra/aws/README.md` section 6; no real customer is deleted until the conditions there are met, and no contract promises it yet). All member rows go, and the organisation's name becomes "Deleted organisation". While the customer's audit rows must stay, the organisation's row stays with them, because the database ties each audit row to it (plan section 9.3, question 7). NEEDS TINNOX INPUT; the period for a removed member's name (DEC-18) |
| Play records and play totals (`play_record`, `play_batch`, `play_quarter`, `play_day`; CMS-16, CMS-78) | None intended (screen, item and publication identifiers, times) | All kept 93 days (`LIMIT_PLAY_RECORD_RETENTION_DAYS`), then removed by the hourly housekeeping | Proof of what played, for the customer's own reports | Records 93 days (DEC-42 C). Totals per screen, item and local day 25 months for every customer; the finer totals 93 days (DEC-55 G, 2026-12-27; not built, CMS-194) |
| Invite requests (`member_invite`, stage C) | Name and work e-mail address of the person invited | Held only while the invite is pending; cleared by a trigger when it is fulfilled, cancelled or expired (14 days; `provision-member pending` expires them daily). The row stays with its role and status | Needed only until TINNOX sets the person up | Engineering default |
| Alert addresses (`alert_recipient`, CMS-15) | E-mail address, possibly of a person outside the organisation | Kept until an Admin or Owner removes the address (DEC-37); removal deletes the row. An address not confirmed within 7 days shows as "Expired: remove and add again" and is not deleted. Audit rows carry the recipient id, never the address | Needed while the organisation wants alerts sent there | NEEDS TINNOX INPUT (whether expired unconfirmed addresses should be deleted after a period) |
| Licence contacts (`licence_contact`) | E-mail address of a person the customer named | Kept while the organisation has a licence or its data is kept; removed when the customer asks or staff remove it, which deletes the row (when the customer asks, the last contact too: `--removed-on-request`, design section 3.1); an unconfirmed contact stays and is listed to staff. The contact who gets a customer's invoices also stands at Stripe as its billing e-mail address (built, not in use yet): removing the contact here changes nothing there, so staff change it there too (section 7.8), and an invoice already issued keeps the address | Needed to send licence notices | NEEDS TINNOX INPUT (how long after the last licence ends) |
| Licence notice records (`licence_notice`) | None (the kind of notice, the day or screen it is about, when it was tried and handed over, and for how many addresses; no address, name or text) | Kept; no deletion path: the API cannot delete a row, and no job or tool does | The hold, the notice job and the Licence page read them: a hold rests on the `ended` or `parked` record, and a renewal is judged against every end e-mailed about, so a record cannot go while a rule can still read it | NEEDS TINNOX INPUT (period, and which other records may go); the records of staff's daily list, and of each day a parked-screen reminder failed, are never deleted (accepted by Michael on 2026-12-21) |
| Licence offers (`licence_offer`; licence payments, built, not released) | None intended: plan, screens, price, days, the staff reference and the work handle of who ran the command. The purchase order number is the customer's own text, so a name can stand in it by mistake | Kept; no deletion path. A withdrawn offer stays, with the time it was withdrawn. No command changes a purchase order number. The API cannot read the price or the purchase order number in this table; the price also stands in the offer's audit row, the purchase order number does not | Evidence of what was agreed; a paid licence points to its offer | NEEDS TINNOX INPUT (period) |
| Stripe's ids of a customer and its invoices (`billing_account`, and the paid licences in `licence_grant`; built, not released) | Not by themselves: the customer's id, the invoice's id and its number. In Stripe each leads to the customer's name and address | Kept; no deletion path. `licence-customer` replaces a wrong customer id, and its audit row keeps the old one. A payment's audit row also holds the amount and whether it came by card or bank transfer | Needed to find the organisation of a payment, and so that one invoice gives one licence | NEEDS TINNOX INPUT (period) |
| What Stripe holds of a customer (nothing yet: there is no Stripe account) | Business name, ABN, address, the billing e-mail address, purchase order number, invoices and payments, the CMS ids of the organisation and its offers; the card details, network address and device details of whoever pays. No card detail is stored, logged or e-mailed by the CMS | Held by Stripe, outside Australia too (section 4). TINNOX can change a customer's record for later invoices. An issued invoice keeps its name, address and e-mail address, and TINNOX cannot remove it there. As a rule Stripe keeps what it gets from a business for five years or more after that business stops using Stripe or makes its last transaction, whichever is later (`docs/licence-stripe-data-location-review.md` section 4) | Set by Stripe, not by TINNOX | A customer who leaves is told so (section 7.8). NEEDS TINNOX INPUT (what TINNOX may promise to remove: a question for the lawyer) |
| Open alert episodes (`display_alert`, CMS-15) | None (display id and the report time that went stale) | Deleted when the screen reports again or stops being eligible (unpaired, re-paired, alerts off) | Operational | Engineering default |
| Sent e-mails: alerts, emergency messages (to alert addresses and to TINNOX staff), and licence e-mails (to licence contacts and to TINNOX staff) | E-mail address; organisation, screen and site names; an emergency message's heading, and to alert addresses its text and the sender's name; to TINNOX staff the organisation's and message's ids; to licence contacts the licence's last day and number of screens; to TINNOX staff about a payment that switched no licence on, the organisation's name and id, the offer's id, the Stripe invoice's id and number, and Stripe's id of the customer when it is linked to no organisation: no amount, and nothing else of who paid | Not stored by TINNOX after sending; held by the e-mail provider and the recipients' mailboxes, TINNOX staff mailboxes included, which TINNOX CMS cannot delete and which may be outside Australia (DEC-13). In development Mailpit keeps them until its container is removed | Provider configuration | Decide with the e-mail provider |
| Application logs | Addresses, request identifiers; Stripe's ids of an invoice and its customer when a payment switched nothing on | Console only; nothing retained by the application | Short operational window | Decide with the hosting design |
| Identity-provider records | Names, usernames, credentials, events | Held by Keycloak; lost when the development container is removed | Provider configuration | Decide with the production provider |
| Backups | Everything above | None scheduled | Must not outlive the longest period above without reason | NEEDS TINNOX INPUT |
| Player cache | Media | Until replaced, reset or evicted; revocation does not erase an offline device | Operational | Documented limit |

Only the heartbeat-history period is a setting so far; the session and pairing periods are fixed in `sec` functions. A departed customer's data goes as a whole, with `org-delete` (CMS-195): every row but its organisation, audit, licence and offer rows, and its media files. Known gap: while an organisation is a customer nothing deletes a publication, and there is no purge job for audit events, licence notice records, licence offers, Stripe's ids, soft-deleted media files or deleted screens. These need a designed procedure before external use.

## 4. Data-location inventory

TINNOX prefers Australian hosting; that is a product requirement (D18, `docs/decisions-2026-11.md` DEC-13 as corrected). Two cautions: local development with synthetic data is **not** evidence of hosted data residency, and Australian hosting alone does not discharge privacy or security responsibilities.

The right-hand column describes an intended future deployment. **Nothing in it has been provisioned, reviewed or approved.** Each row needs a provider and data-flow review before use.

| Data | Local prototype now | Intended deployment (described only) |
|---|---|---|
| Application data (organisations, displays, playlists, publications, delivery state, audit) | PostgreSQL 17 container on the developer's machine, bound to 127.0.0.1; Docker volume `tinnox_pgdata`. Synthetic. | Managed PostgreSQL in AWS Asia Pacific (Sydney), `ap-southeast-2`, private subnets, encrypted at rest. |
| Media | Local filesystem under `MEDIA_ROOT` (`./data/media`), gitignored. Synthetic samples. | Private S3 bucket in Sydney behind the `packages/storage` interface; access by short-lived authorised URLs issued by the API; no public bucket. See the CDN note below. |
| Identity (accounts, credentials, MFA secrets, sign-in events) | Keycloak 26 container on the developer's machine; development realm; generated test users. | Amazon Cognito, user pool in Sydney (`docs/deployment-plan-2026-11-24.md`). The sign-in pages are served through AWS's worldwide edge network, so the pool's location does not show where a typed password is processed (its section 9.5). The OIDC integration is replaceable (D5). Not reviewed: where the managed sign-in pages process a request, and administrative access. NEEDS TINNOX INPUT. |
| Logs | Process and container output on the developer's machine. | Log service in Sydney with defined retention and restricted access. Redaction (D16) applies before shipping. |
| Backups | None scheduled. The manual exercise (`npm run backup:verify`) writes to `BACKUP_ROOT`, default `~/tinnox-backups` (section 2). | Automated database backups and versioned media in Sydney, with copies in AWS Asia Pacific (Melbourne), `ap-southeast-4`: a gate before the first external customer, with a restore drill (`docs/deployment-plan-2026-11-24.md` section 5). Same access restrictions as production; encryption keys held in Australia. |
| Analytics | None. No third-party analytics (D18). | None by default. Any product analytics needs a separate decision and data-flow review. |
| Error reporting | None. No external error-reporting service (D18). | None by default. If added, self-hosted or an Australian-region service after review; no request bodies, tokens or signed URLs. |
| Support access | None. No support impersonation or remote access feature exists. | Not designed. Before any is built: who may access customer data, from where (staff location matters as much as server location), with what approval and audit. NEEDS TINNOX INPUT. |
| Player cache | Browser storage (IndexedDB, Cache Storage) on the device running the player. | On the player device at the customer's site. |
| E-mail (alert addresses and alert e-mails, CMS-15) | Sent over SMTP to Mailpit, a container bound to 127.0.0.1 that keeps messages until it is removed; nothing leaves the machine. Synthetic addresses. | Amazon SES in Asia Pacific (Sydney), `ap-southeast-2`, through its SMTP interface (planned, not provisioned). Production refuses any `SMTP_HOST` that is not in `REVIEWED_SMTP_HOSTS` (`apps/api/src/config.ts`; D23 of the poteto pyramid plan) and sends no e-mail until `SMTP_HOST` is set there (section 8.5). The review of this row is item 4 of section 5. The recipients' mailboxes are wherever their own providers are, outside TINNOX's control; DEC-13 allows that (2026-12-29). NEEDS TINNOX INPUT (provider review). |
| Payments (customers who are invoiced through Stripe) | None. There is no Stripe account and no key, nothing calls Stripe, and the tests use a stand-in with invented customers. | Stripe, outside Australia too. The exception of DEC-13 names what may go there; section 7.8 lists it for staff. TINNOX staff enter a customer's billing details on Stripe's website, and whoever pays by card enters the card details on Stripe's own page. The API only reads an invoice, by the id Stripe sent it. The review is `docs/licence-stripe-data-location-review.md`. It is not approved, and no real customer goes into Stripe before the conditions of its section 6 are met. NEEDS TINNOX INPUT (approval of that review). |
| Vendor clouds (LED controller vendors) | Not used. | Excluded unless separately reviewed (`docs/decisions-2026-11.md` DEC-15). |

**Build-time services, separate from run-time data flows.** Development and CI download packages from the npm registry; container images from Docker Hub (`node`, `postgres`, `axllent/mailpit`), quay.io (Keycloak) and ghcr.io (the gitleaks image used by `npm run scan:secrets`); Alpine Linux packages from the Alpine package repository while building the worker image (Alpine removes superseded builds, so an exact pin must be updated deliberately when it stops resolving) and the image that makes the tests' sample videos (`apps/api/test-fixtures/Dockerfile`); the source releases of poppler (poppler.freedesktop.org) and ffmpeg (ffmpeg.org), by checksum, for every build of the worker image (Deploy's too, so a release needs both sites to be up); ffmpeg.org's list of releases for the worker scan; the grype image from Docker Hub and its data from grype.anchore.io for the worker scan; and Playwright's Chromium build from Playwright's download host (`npx playwright install chromium`). CI runs on GitHub Actions. Source code and synthetic test data pass through these services; no customer data should. They are not Australian-hosted and are not part of the residency requirement, but they are part of the supply-chain risk (threat model T13).

**Correction: CloudFront price classes.** An earlier decision record said media would be served through "CloudFront limited to the Australia price class". That is wrong. The CloudFront API reference lists the valid `PriceClass` values as `PriceClass_100`, `PriceClass_200`, `PriceClass_All` and `None`, and describes the field as the price class corresponding to the maximum price to pay for the service (AWS, *DistributionConfig*, accessed 2026-11-14). There is no Australia-only price class, and a price class is a pricing and edge-selection setting, not a data-residency control. M0 therefore starts with private local storage and a documented path to regional S3 delivery from Sydney. Any later CDN, or any offshore provider, needs its own data-flow review.

**On APP 8.** OAIC's chapter 8 describes APP 8 as a framework for cross-border *disclosure* of personal information, with accountability for the disclosing entity. It is not a general rule that Australian software must store all data in Australia. Whether a given provider arrangement is a disclosure, and what follows, is a question for TINNOX and its advisers.

## 5. Pre-customer-release checklist

These items gate use by an external customer. They do **not** gate completion of the local prototype.

Status values: **implemented** (exists in the build), **tested** (verified, with evidence in the control matrix), **deferred** (deliberately not in M0), **needs TINNOX input** (a decision or a named owner is required). The right-hand column was filled by the integration step after the test runs recorded in `docs/prototype-validation.md`.

| # | Item | What "done" means | Status as first written | Status after the integration step (2026-11-14) |
|---|---|---|---|---|
| 1 | Applicable obligations | TINNOX has determined, with advice, whether the Privacy Act, the APPs and the NDB scheme apply, plus customer contract terms and any sector or state requirements | needs TINNOX input | needs TINNOX input |
| 2 | Privacy notice and collection practices | A notice covering member accounts and names, invite e-mail addresses, alert e-mail addresses (CMS-15), audit records and customer media; before a customer is invoiced through Stripe, also what goes to Stripe, as the exception of DEC-13 names it, and that a licence contact's e-mail address may go there; that e-mails go to the mailbox the customer named, wherever it is hosted (DEC-13); agreed handling of personal information in customer content | needs TINNOX input | needs TINNOX input |
| 3 | Retention | A period and reason for every row in section 3; purge and off-boarding procedures built and tested, including backups. One exception (DEC-55 F, 2026-12-26): the tool that deletes old audit rows may come later, on the terms of the audit row of section 3; the audit period itself, backups and off-boarding stay required | needs TINNOX input (periods); deferred (procedures) | needs TINNOX input (periods); deferred (purge and off-boarding procedures do not exist) |
| 4 | Provider and location review | Every row of section 4 confirmed for the real deployment, including support-staff location, any sub-processors, and where Cognito's sign-in pages process a request | needs TINNOX input; deferred | needs TINNOX input; deferred. Amazon SES in Sydney is listed as the mail host on Michael's decision of 2026-12-29 (CMS-35); its contract, sub-processors and support location are not answered in writing yet |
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
| 17 | Payments through Stripe | Every line of "Before the first real customer" in section 8.13 is met, each with its day and who confirmed it | not in M0 (item added 2026-12-28) | needs TINNOX input; deferred. Built, not released |
| 18 | Ending the API's database sessions, tried on AWS | Steps 1 to 4 of "When somebody may control the API" (section 1.3) were run once on the test site, the ports included, no session was left, and putting the ports back and a release brought the portal back. The day and who did it are recorded | not in M0 (item added 2026-12-28) | deferred. The statements were tried on a local database only (2026-12-28) |

## 6. Dependency-update process

Tooling facts (from `docs/dev-handoff.md`): exact versions, committed `package-lock.json`, `npm ci` for installs; the lockfile must be changed with npm 11 (`npx npm@11.21.2 install <pkg>@<exact version> -w <workspace>`) because the host's npm 10.9.2 fails on `npm install`; container images are pinned by tag and digest in `infra/docker-compose.yml`. A refresh of `package-lock.json` that only follows edited manifests may be written with the host's npm 10.9.2 (`npm install --package-lock-only`), as was done on 2026-11-22; the committed lockfile carries 32 `"peer": true` flags that npm 11.21.2 drops (found on 2026-11-22), so the first lockfile write with npm 11 should drop them in a commit of its own.

Routine, at least monthly, and whenever an advisory arrives:

1. `npm run audit` and review. High and critical findings in run-time dependencies are fixed or mitigated before the next release; anything left open is recorded in the table below with an owner and a review date. Do not use `npm audit fix --force`.
   `npm run audit` (`scripts/audit.ts`, run in CI) fails on any high or critical advisory. The one way to let such an advisory pass is a dated exception, for a development-only advisory with no fixed release: list it in `scripts/audit-exceptions.json` (advisory id, package, reason, owner, review date at most 90 days ahead) and in the table below. The check fails again after the review date (upgrade, or renew the entry with a new date at most 90 days ahead), once the advisory is no longer reported (remove the entry: a new date does not help), and as soon as the advisory reaches a run-time dependency in `npm audit --omit=dev` (no exception applies there: upgrade or mitigate).
2. `npm outdated` to list available updates. Group them: security fixes first, then run-time, then development tooling.
3. Update one group at a time with exact versions. Read the changelog for anything touching authentication, sessions, parsing, multipart upload, image or video handling, the database driver or the web framework.
4. Review the lockfile diff: new transitive packages, changed registries or integrity hashes, new install scripts.
5. Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:integration`, `npm run build`, `npm run test:e2e`, `npm run audit`, `npm run scan:secrets`. All must pass; do not weaken a test to pass an upgrade.
6. Container images (PostgreSQL, Keycloak, gitleaks, the media-worker base image, and the poppler and ffmpeg releases the worker's Dockerfile builds, https://poppler.freedesktop.org and https://ffmpeg.org, which Dependabot does not see, and grype in `scripts/image-scan.sh`): check for new patch releases on the same schedule; change the tag and its digest in one commit (`docker buildx imagetools inspect <image>:<tag>` prints the digest; `npm run check:docs` refuses an image pinned by tag only); re-run `npm run verify:oidc` after a Keycloak change (import format and token claims can change) and the integration tests after a PostgreSQL change.
7. Node.js: stay on a supported release line within `engines`; CI uses Node 22.
8. Merge through a reviewed pull request with CI green.

When the weekly `.github/workflows/worker-scan.yml` is red, `scripts/image-scan.sh` names the flaw and the version that fixes it. For poppler, change the version and checksum in `apps/media-worker/Dockerfile`; when Debian has a fix the script does not know, find the first release of poppler with it and add it to the script's list (Debian may be first: the scan then stays red until poppler releases its fix). For Node, change the base image's digest; for an npm package, the lockfile. An Alpine package's fix is taken by every new build, so it is red only while Alpine has not published the build its own list names. The packages that the Dockerfile pins to one build are the exception (poppler-data and the two fonts; and for the build gcc, g++, musl-dev and linux-headers): when Alpine replaces one, the image no longer builds, so the job is red before the scan starts and Deploy fails too. Raise the pin in `apps/media-worker/Dockerfile` and re-run the worker's integration tests. The scan also prints what has no fix to take, which fails nothing: poppler's flaws that Debian has not fixed (look in poppler's release notes for those) and the packages' without a fix. Of ffmpeg's flaws it can say nothing: NVD's and Debian's data name the 9.x release with a fix, or no fix at all, and ffmpeg puts most of its fixes into 8.1.x too. So it compares versions instead, and is red when ffmpeg has released a later 8.1.x than the `ffprobe` the Dockerfile builds, whatever that release fixes, or when it cannot read ffmpeg's list of releases. It only reminds. Michael (named on 27 December 2026) reads the Changelog of that release, compares the new checksum with the release's signature (the key is in the Dockerfile), changes both there and re-runs the worker's integration tests. It also prints ffmpeg's newer lines (9.x), which fails nothing. That 8.1 is no longer maintained, no check sees: Michael looks now and then on https://ffmpeg.org/download.html, which lists the lines ffmpeg still maintains, and moves the Dockerfile to a newer line when 8.1 is gone from it. A new line can change verdicts: compare them on the sample files first, as CMS-205 did.

The scan builds the image anew and does not look at the one a server runs. That image keeps the Alpine packages of the day it was built, and Deploy does not build a commit's image twice, so a server gets Alpine's fixes with the release of a new commit.

Urgent path: for an actively exploited vulnerability in a run-time dependency, do steps 3 to 5 for that package alone the same day, or apply a mitigation (disable the affected feature) and record it.

Open exceptions (keep current):

| Finding | Where | Severity | Why open | Owner | Review by |
|---|---|---|---|---|---|
| Host Node 23.10 is outside the supported engine ranges of eslint 10 and vitest 5 | Development machine | Low | CI uses Node 22 | _to be named_ | _to be set_ |

Not in place: a software bill of materials, licence checks, scanning of the deployed images (the media worker's is scanned when it is built for the check, above; the other three are not). Add these before external release (checklist items 7 and 12). In place since December 2026: automated update pull requests (Dependabot, `.github/dependabot.yml`) and static analysis (Semantic SAST, a job of `.github/workflows/ci.yml`; control matrix S20.1 to S20.6).

## 7. Membership operations

Stage C (CMS-13, DEC-35). For the pilot, TINNOX completes the invites customers request in the portal and handles lost sign-ins and lost Owners with `npm run provision -- <command>` (`scripts/provision-member.ts`; `--help` lists the commands). Every change is audited as `system` with the staff id, in the same transaction as the change. Every command except the daily `pending` also records a request reference.

- **Controlled host only.** Run it from a controlled TINNOX host, never from the API's host or container. It needs `DATABASE_MIGRATOR_URL` and the provisioning reader (`PROVISION_IDP_CLIENT_ID`, `PROVISION_IDP_CLIENT_SECRET`, a client that can only read accounts). Neither reaches the API, the media worker or the player: the API and the alert job read only their own variables (`RUNTIME_ENV_NAMES` in `apps/api/src/config.ts`), and in every mode refuse to start when a migrator, superuser, Keycloak-administrator or provisioning variable is in their environment, so a deployment sets their own variables for them and none of the administrator ones. Like the migration runner and the seed, it connects through `connectMigrator` (`packages/db/src/migrate.ts`), which refuses any database login or role but `tinnox_migrator`, the superuser acting as it included.
- **Update the checkout first.** The tool applies the rules of the checkout it is started from, so an old checkout applies old licence rules. Before the first command in CloudShell, check out the released commit: the newest Deploy run on GitHub whose log has the line `released <commit> to <environment>` names it, also when that run ended red afterwards. Then run `infra/aws/provision.sh <environment> --help`, which writes nothing, and compare that commit with the one it prints (`Environment <environment>, commit <short commit>`). If they differ, update the checkout again before any other command: the script does not compare them.
- **Clear the shell's history when you are done.** On AWS a username is the person's e-mail address, and a command with an address in it stays in the shell's history. In CloudShell, run `history -c && history -w` in every tab you used.
- **A customer's words in a command.** Read every address and every name a customer gave you before you put it in a command: a command line can run a command that is hidden in it. This holds for every command that takes one, and for creating the account. Never use an address that holds any of `` $ ` ; | & < > ( ) { } \ " `` or `!`: ask for a plain one (for an invite, the customer cancels it and sends a new one). Put every name and every address between single quotes. If it holds an apostrophe, put it between double quotes instead, and stop if it also holds any of `` $ ` \ " `` or `!`. For an invite, keep the person's name out of commands: `fulfil` takes it from the invite.
- **Daily: `pending`.** `provision-member pending --executed-by <staff id>` expires invites past their 14 days (their name and e-mail address are deleted) and lists the pending invites of every organisation.
- **Fulfil an invite.** First read the address, as the point "A customer's words in a command" says. Then create the identity-provider account with the required actions "set password" and "configure one-time code". Confirm the person with the requester, then send the username and the temporary password by different channels. Then run `provision-member fulfil <invite id> --username <username> --confirmed-with <reference of the confirmation> --executed-by <staff id>`. It takes the role and the name from the invite only, and refuses an account whose e-mail address differs from the invite's.
- **Weekly: removed members.** Compare the members with `removed_at` set against the identity-provider accounts that are still enabled, and disable each account that should not be. The people of a deleted customer no longer show here, because their rows are gone: their accounts are handled during the deletion (`infra/aws/README.md` section 6). An enabled account with no member row at all is one that was missed.
- **Forgotten password.** Not a staff task since 21 December 2026: the person chooses "Forgot your password?" on the identity provider's sign-in pages and gets a code at their verified e-mail address (`infra/aws/identity.yml`). The reset leaves the authenticator in place. The development realm has no such link; reset a password there in Keycloak's console.
- **Lost authenticator.** Never by a link the person asks for themselves. The account is recovered, not replaced: the same account and the same membership, with a new password and a new authenticator, as at the first sign-in.
  1. *The request* comes from the Owner or an Admin of the person's organisation, as the portal's sign-in page tells people ("Trouble signing in?"); a request from the person alone is sent back to them. Only an organisation's sole Owner asks TINNOX directly, and then the identity check goes through a contact TINNOX already holds for that organisation (for example a call back to a known number), never a reply to the request itself. When the organisation has another active Owner or Admin, that person's confirmation is the `--confirmed-with` reference below.

     *Before step 2.* Run the command of step 3 without `--confirmed-with` and read the organisation it names. If it is not the organisation the request came from, stop: do nothing at the identity provider. If the organisation has another active Owner or Admin, the command refuses and changes nothing. If not, it goes through: it ends the person's sessions and writes its audit row. Run it again after step 2; the audit log then has two `membership.mfa_reset` rows for this reset.
  2. *At the identity provider* (Cognito, from CloudShell), three commands on the person's account: make the password temporary (`admin-set-user-password` without `--permanent`, with a random value nobody is told; the old password stops working), remove the authenticator (`admin-delete-software-token`), then re-send the invitation (`admin-create-user --message-action RESEND --desired-delivery-mediums EMAIL`), which e-mails a new temporary password. Cognito refuses the re-send to an account that is not on a temporary password ("Resend not possible"), so the first command is not optional.
  3. *In the CMS*: `provision-member mfa-reset --username <username> --request-ref <ref> --executed-by <staff id> [--confirmed-with <ref>]`, which ends the member's CMS sessions, sets their cut-off and writes `membership.mfa_reset`.
  4. *The person* signs in with the temporary password, chooses a new password and sets up the authenticator app. The temporary password lasts one day (`TemporaryPasswordValidityDays`); unused, it stops working, and the Owner or Admin asks again.

  Until the person has signed in, their mailbox alone is the way into the account, for a day at most (threat model section 24). While the account is on a temporary password Cognito sends no "Forgot your password?" code for it, so the temporary password is the only way in. Tried on the test pool with a throwaway account on 21 December 2026, in this order (`infra/aws/README.md` section 9); the order matters, because removing the authenticator first leaves the account with its old password and no authenticator until the next command. In the development realm, reset both credentials in Keycloak's console.
- **Names.** `provision-member set-name (--membership <id> | --username <username>) --name <name> --request-ref <ref> --executed-by <staff id>`, once for every member who existed before stage C (they show as "Unnamed person" with a short reference until then).
- **Lost Owner (break-glass).** Only on a written request from the customer, and with two different staff ids: `provision-member restore-owner --request-ref <ref> --executed-by <staff id> --approved-by <another staff id>`, with `--promote <membership id>` (a member who has signed in) or, when everyone is gone, `--successor <username>=<name>` with `--replaces <membership id>` once for each active member, someone who never signed in included. The written request names each of them. The ids are those `org-create`, `fulfil` and an earlier `restore-owner --successor` printed; the audit export of section 1.4 has them too (`membership.create` and `membership.remove` rows). If the newest of these rows for an id is `membership.remove`, that member is no longer active: leave the id out. Those rows hold no name: match each id to a person by the request or ticket reference in its row, and stop if an id matches nobody the request names. The command refuses unless they are exactly the active members, so nobody you did not name is removed. It does not check that a named person is really gone: check that first. If someone who is still there has never signed in, do not replace anybody: ask them to sign in once. If they are not an Owner, then use `--promote`. When the list is right, the command removes them all, cancels the invites they requested and ends their sessions. It stops first, and writes nothing, when one of them signed in within the last 7 days; with `--promote` it stops when an active Owner did. Check with each person it names. Only when that person is really gone, run it again with `--used-recently <membership id>`, once for each of them. Give it only for an id the command named: it refuses any other. It does not stop for somebody who last signed in more than 7 days ago, or who never did: check that yourself. The command checks that the two staff ids differ; it cannot prove that two people ran it. When neither form fits, stop and call Michael: nobody edits the database by hand.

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

Licence phase 1 (board card CMS-105; `docs/licence-phase-1-build-spec.md` sections 4 and 5; control matrix B26). A licence is a row for one customer organisation: a plan, a number of screens, a first day and a last day. TINNOX staff write it. One kind is written without them: the licence of a paid Stripe invoice, on the terms of an offer that staff wrote before (section 7.8; built, not released). Nobody types a key. The licence number (`TNX-XXXX-XXXX`) is a reference for support and invoices and authorises nothing. An organisation is in try-out until a licence counts, active while one counts, and locked once none counts; try-out and locked are read-only ("look and remove"). Screens keep playing in try-out and while active. A locked organisation's screens, and a parked screen, keep playing for at least 30 full days after the e-mail that says so, then show a holding screen (section 7.4). That is built and not yet live: until e-mail is switched on there (section 8.5; RES-114), production sends no such e-mail and holds no screen. Staff use the provisioning tool of section 7, `npm run provision -- <command>` (`scripts/lib/provision.ts`; against a deployed environment, `infra/aws/provision.sh <environment> <command> …`), from a controlled host as section 7 says, never from the API's host. Each change by staff writes the licence and its audit row (`org.licence_grant` or `org.licence_end`, actor `system`, with the request reference and the staff id) in one transaction. A payment writes its licence and an `org.licence_paid` row the same way, with the offer, the invoice's number, the amount and how it was paid. The organisation's Owners and Admins see those rows, request reference and staff id included, in their activity log (Michael, 2026-12-17, spec 6.4).

**Who.** For now Michael runs the licence commands and the monthly check (his answer to approval 19 of the spec's section 10 on 2026-12-17: "For now, Michael will do it"). The recommendation of two named operators stays open for when a second person joins (NEEDS TINNOX INPUT then).

| Role | Responsibility | Named person |
|---|---|---|
| Licence operator | Holds the migrator's sign-in on the controlled host and runs the commands below, each against a written request or order | Michael, for now; a second operator _to be named_ when a second person joins |
| Licence checker | Runs the monthly check of licences against orders, below, and the weekly check of payments (section 7.8), and raises what differs | Michael, for now |

**Rules for every command.**

- **The organisation is named twice** by every `licence-grant`, `licence-end`, `licence-contact`, `licence-offer`, `licence-offer-withdraw` and `licence-customer`. `--org` is its id and `--org-name` its name exactly as stored; when the two do not name the same organisation, the command writes nothing, and its refusal names neither. Copy both from the order and from what `org-create` printed, never from memory.
- **A request reference, never a customer's name.** `--request-ref` is the reference of the written request or order (a quote, order or ticket number), unique per organisation, with no `@` or space. It never carries a customer's or a person's name, nor a web address, and neither does `--confirmed-with`: they are in the `org.licence_grant`, `org.licence_end`, `org.licence_contact_set`, `org.licence_offer`, `org.licence_offer_withdraw` and `org.licence_customer` audit rows, which are kept for good and never edited, and which the customer's Owners and Admins read in the activity log and any API process can read for every organisation (spec 3.6); the licence rows' own request reference column is kept from the API, but the audit rows are not. The tool refuses `@` and spaces, but not a one-word name such as a username, nor a web address: this rule alone keeps them out (RES-157). `--executed-by` is the operator's work handle, never an e-mail address.
- **A purchase order number is no place for a name.** `--po` of `licence-offer` is the customer's own text, at most 64 characters, and it goes on the customer's invoice. Give the number alone. If the customer's text holds a person's name, an address or anything else, ask for the plain number. No command changes it on an offer already written; it stands in no audit row.
- **Dates are Sydney days.** `YYYY-MM-DD`: `--until` is the last day that counts, in full; `--from` the first (without it, from now, or from the day after a running trial's last day; never before today).
- **The closed lists.** `--plan` is `essential`, `professional` or `custom` (a label in phase 1); `--reason` is `contract`, `pilot`, `demo`, `hardware_included` or `staff_exception`, the five staff reasons (`trial` is never given with `--reason`: only `--trial 7` or `--trial 30` writes it, with 1 to 5 screens; `payment` is never given either: only a paid Stripe invoice writes a licence with that reason); `--screens` is 1 to 10,000, and a licence lasts at most 10 years. `npm run provision -- --help` prints them.

**The commands.**

| Task | Command | Notes |
|---|---|---|
| A new customer, try-out | `org-create --org-name <name> --timezone <IANA zone> [--site-name <name>] --owner <username>=<name> [--owner …] --request-ref <ref> --executed-by <staff id> --try-out` | `--timezone` is `UTC` or a place name such as `Australia/Sydney`. Choose the zone by the customer's place, not by the time: Sydney and Brisbane show the same time in winter and not in summer. The command prints the zone with its present time. If the place or the time is not the customer's, stop and call Michael before anybody uses the organisation, because no command changes a zone. Writes no licence: the organisation is read-only and the try-out never ends. It takes no `--contact`: the contacts are recorded with the first licence or trial, or later with `licence-contact`. Without `--try-out` the licence options are required, so no organisation is a try-out by oversight |
| A new customer, licensed | The same, with `--plan <plan> --screens <n> --until <date> [--from <date>] --reason <reason>` instead of `--try-out`, and `--contact <address>[,<address>] --confirmed-with <ref>` | Writes the first licence, its licence contacts and their audit rows in the same transaction. A licensed or trial organisation is never created without a contact: the command refuses before it writes anything |
| A new customer, trial | The same as try-out, with `--trial 7\|30 --plan <plan> --screens <1 to 5>` instead of `--try-out`, and `--contact <address>[,<address>] --confirmed-with <ref>` | Only while the organisation is in try-out (no licence has counted yet; one on file to start later is fine), and one per organisation ever. The trial starts now, and its last day is the 7th or 30th Sydney day after today. It counts to that day: when a licence on file starts before that, the two add up. To prevent it, run `licence-end --until <the day before the licence's first day>` on the trial. Do this only when the licence runs at least as long as the trial, or another licence counts then; otherwise the organisation locks after the licence's last day. Before granting one, look for an earlier organisation of the same customer in TINNOX's order book and in the audit export of section 1.4 (`org.licence_grant` rows with the reason `trial`): the limit is one trial per organisation, not per customer (design item 21 of `docs/licence-trials-design.md`) |
| Grant a trial | `licence-grant --org <id> --org-name <name> --trial 7\|30 --plan <plan> --screens <1 to 5> [--contact <address>[,<address>] --confirmed-with <ref>] --request-ref <ref> --executed-by <staff id>` | The same rules as a new customer's trial: only while the organisation is in try-out, one per organisation ever, it starts now and its last day is the 7th or 30th Sydney day after today. Look for an earlier organisation of the same customer first. It takes no `--until`, `--from` or `--reason`. Leave out `--contact` only when the organisation already has a licence contact: without one the command is refused. If the organisation has an offer, finish by reading the lines that begin with "Open offer" (section 7.8) |
| Grant: switch on, renew, or add screens | `licence-grant --org <id> --org-name <name> --plan <plan> --screens <n> --until <date> [--from <date>] --reason <reason> --request-ref <ref> --executed-by <staff id>` | Licences add up: 20 more screens from March is a second licence of 20 screens with its own request reference, never a change to the first. A grant without `--from` starts now and adds to every licence that still counts, so a renewal granted while the current licence still runs takes `--from <the day after the current licence's last day>`. A renewal after a licence has ended is a new licence. A licence granted during a trial without `--from` starts the day after the trial's last day, and the tool says so; an earlier `--from` adds the two up until the earlier of their last days, and the tool prints the command that ends the trial: with `--now` when the licence starts today, and with `--until <the day before the licence's first day>` when it starts later. Leave out `--contact` on a renewal to keep the contacts. A customer who pays through Stripe is renewed by its next invoice and not by this command (section 7.8). If the organisation has an offer, finish by reading the lines that begin with "Open offer" (section 7.8) |
| Extend | `licence-end --org <id> --org-name <name> --licence TNX-… --until <later date> --request-ref <ref> --executed-by <staff id>` | A later last day extends a licence that has not ended. An ended licence is not given a new end: grant a new one. A trial's last day moves to the 30th day after its first at most; more is a licence. For a licence that a payment wrote, read "Staff move the last day of a paid licence" in section 7.8 first. If the organisation has an offer, finish by reading the lines that begin with "Open offer" (section 7.8) |
| Fewer screens | From a later day: `licence-grant` with the new number of screens and `--from <the day after the old licence's new last day>` first, then `licence-end` on the old licence `--until <its new last day>`. From now: `licence-grant` with the new number and `--from <today>` first, then `licence-end` on the old licence or trial `--now`. | Nothing overwrites a count, so the history reads as it happened. A grant without `--from` overlaps the old licence, and the two add up until the earlier of their last days; during a trial it starts the day after the trial's last day instead. Ending the old licence before the new one is granted locks an organisation that had only that licence until the grant runs. A customer who pays through Stripe gets a new offer instead (section 7.8, "Fewer screens") |
| End | `licence-end --org <id> --org-name <name> --licence TNX-… --now --request-ref <ref> --executed-by <staff id>`, or `--until <date>` for a last day of today or later | A licence that has not started cannot end now: void it. A licence that has started, a trial included, is ended with `--now`. If the organisation has an offer, finish by reading the lines that begin with "Open offer" (section 7.8) |
| Void a mistake | `licence-end --org <id> --org-name <name> --licence TNX-… --void --request-ref <ref> --executed-by <staff id>` | Only a licence that has not started may be voided (shared decision 2, 2026-12-18); a licence that has started is ended with `--now`, and a trial can never be voided. Sets the end to the start, so the licence never counted: voiding a wrong first licence that has not started returns the organisation to try-out. Once a first licence has started, ending it leaves the organisation locked until a licence is granted. A void licence never changes again. If the organisation has an offer, finish by reading the lines that begin with "Open offer" (section 7.8) |
| Record or change the licence contacts | `licence-contact --org <id> --org-name <name> --set <address>[,<address>] --request-ref <ref> --confirmed-with <ref> --executed-by <staff id>` | One to five work e-mail addresses (lower case, no name or list form, none twice). It replaces the list: an address that stays keeps its confirmation, a new one starts unconfirmed, a removed one is deleted. `--confirmed-with` is how you confirmed the addresses with the customer (a ticket or a reply), a reference like `--request-ref` and never a name or an address. Writes one `org.licence_contact_set` row of counts, never an address; run again with the same list it writes nothing. An address removed and recorded again is a new contact: it starts unconfirmed and may be sent three new links, so record it again only on a new reference from the customer. `licence-grant` also takes `--contact … --confirmed-with …`, which sets the list in the same transaction as the licence; without `--contact` it is refused when the organisation has no contact. When an address you change also gets the customer's invoices, change it in Stripe too (section 7.8) |
| Remove the last licence contact | `licence-contact --org <id> --org-name <name> --set "" --removed-on-request --request-ref <ref> --confirmed-with <ref> --executed-by <staff id>` | Only when the customer asked for it. The organisation then has no licence contact: it gets no new licence notices; a hold already announced still starts on its day; and where the daily staff e-mail is switched on (the daily list, `docs/licence-email-phase-design.md` section 4.4), it names this customer once a licence has started, until a contact is recorded. Record one again with `licence-contact --set`. When the address also gets the customer's invoices, change it in Stripe too, before the next invoice (section 7.8) |
| Write an offer, for a customer who pays through Stripe | `licence-offer --org <id> --org-name <name> --plan <plan> --screens <n> --interval month\|year --amount <dollars.cents> [--bank-transfer] [--po <purchase order number>] [--from <date> \| --follows <offer id> \| --adds-screens] [--stripe-customer <cus_...>] --request-ref <ref> --executed-by <staff id>` | Writes no licence: the paid invoice does that. `--amount` is the whole price of one month or one year, GST included, for example `440.00`. `--bank-transfer` and `--adds-screens` go with `--interval year` only. Every offer needs a licence contact who has confirmed the address, and an organisation's first one also `--stripe-customer`. When the command refuses, nothing was written: do what its message says. Section 7.8 says when to use which option |
| Withdraw an offer | `licence-offer-withdraw --org <id> --org-name <name> --offer <offer id> --request-ref <ref> --executed-by <staff id>` | From then on a payment of the offer switches nothing on and has to be refunded, so void its open invoices in Stripe first, but not one whose number a licence has (the rule about voiding in section 7.8). Licences already paid stay as they are. A withdrawn offer never opens again: write a new one, under its own request reference |
| Correct the Stripe customer | `licence-customer --org <id> --org-name <name> --stripe-customer <cus_...> --request-ref <ref> --executed-by <staff id>` | Only when the organisation is linked to a wrong one. It changes no licence and no offer. The steps before and after it: section 7.8, "A wrong Stripe customer" |
| List | `licence-list --org <id>` | Reads only, and writes no audit row (approval 9). Shows the licences, the offers and the Stripe customer |

**What each prints.** `licence-contact` prints the organisation's name and id and how many contacts it had, has now, kept, added and removed, never an address. After every change and for `licence-list`: the organisation's name and id; each licence with its number, plan, screens, status (current, upcoming, ended or void), first and last day in Sydney time and its instants in UTC; the state (`State: active, limit … screens, active until …`, `State: locked since …` or `State: try-out …`); one line for each time, now or later, in which two or more licences count at once; when a trial that counts now runs into a licence, the command that ends the trial, with a warning before it when that licence ends before the trial and no other licence counts right after it; `Screens connected: …`; and a `WARNING:` line when more screens are connected than licensed. After the licences come the organisation's offers and its Stripe customer, when it has any. A paid licence's line has the reason `payment`, `offer <offer id>` and `invoice <number>`, or the invoice's `in_...` id when it has no usable number. An offer's line has its id, plan, screens, `monthly` or `yearly`, the price, `card only` or `card or bank transfer`, its first day, the offer it follows and the purchase order number when it has them, and `open` or `withdrawn <day> (Sydney)`. Then `Stripe customer: cus_...`. A grant first prints `Licence TNX-… written.` and an end `Licence TNX-… now ends at … (was …).` The same grant or end run again prints `nothing changed` and writes no audit row; a grant whose request reference already holds a different licence is refused, and so is an end when another run changed that licence's end first (run `licence-list` and decide again). `outcome unknown` means the commit was not confirmed: run `licence-list` before running the command again, unchanged. `licence-list` also prints the episodes of copied players recorded or still seen in the last 30 days, or `none` (section 7.6). "Another change of this organisation's licences is still running" means that the command waited 30 seconds for its turn, stopped and wrote nothing: run it again, and if it stops a second time go to "When somebody may control the API" in section 1.3.

What the three commands for payments print first:

- `licence-offer`: `Offer <offer id> written: essential, 5 screens, yearly, A$440.00 including GST, by card only.` Then the block "For the invoice in Stripe:", with the customer, the amount, the purchase order number when there is one, and `Metadata: licence_offer_id = <offer id>`: copy these to the invoice. Then `If this offer is paid now, its licence runs from <day> to <day> (Sydney).`, the limit that follows from it, a `WARNING:` line when screens would be parked, and what to do with a trial or another licence that runs beside it. Compare the days, the price, the screens, the way of paying and the purchase order number with the order before you make the invoice.
- `licence-offer-withdraw`: `Offer <offer id> is withdrawn.`, and that open invoices of it must be voided, but not one whose number a licence has.
- `licence-customer`: `Stripe customer of "<name>" corrected: <old> is now <new>.`, and the two things to do next in Stripe.

Run again unchanged after an answer was lost, each says that nothing changed and prints its steps again.

**After every change.** Check the printed state, limit and last day against the order, and every `WARNING:` line: a change that parks screens, now or on a later day, says so (parked screens, step 4 below). Ask the organisation's Owner to reload the portal: the banner, the Licence page and the Screens page's "N of M in use" follow the session.

**After any trial or licence grant**, once every command for that organisation has finished, run `licence-list --org <id>` and read it. Every command that writes or ends a licence, writes or withdraws an offer or corrects the Stripe customer takes the organisation's turn before it reads a licence, and so does a payment, so none of them works from licences that another is changing. But the list a command prints is read inside its own turn, so a payment that came just after it is not in it. What is left of RES-145 is the licence contact: a grant without `--contact`, and `licence-offer`, look for a contact with a read that locks nothing, so a removal on request at the same moment can leave a licence or an offer with no contact. That fails safe: no new notices; a hold already announced still starts on its day; and the daily list names the organisation once a licence has started. Two contact changes at once run one after the other. Fix an overlap of a trial and a licence that counts now with `licence-end --now` on the trial; when the licence starts only at the trial's end (the trial was extended after the grant), use `licence-end --until <the day before the licence's first day>` on the trial instead, since ending it now would lock the organisation until the licence starts. Fix a late start with `licence-end --void` on the licence that has not started, then a new grant with `--from` under a new request reference (the order's reference already holds the voided licence).

To start a licence today for an organisation on a trial: grant with `--from <today>`, then end the trial `--now`. When the order names a later first day, give it with `--from` (the Grant row). When it names none, leave out `--from`: the licence starts the day after the trial's last day and the trial runs on. Never follow a grant without `--from` with `--now` on the trial: that locks the organisation until the licence starts.

**After a licence-end that takes effect now** (`--now`). The API reads the licence without a lock (RES-136), so a write that read "active" just before the end committed may itself commit just after it. Look at what changed around that moment: the organisation's audit rows from a minute before the `org.licence_end` row to a minute after it (the database administrator exports them from the controlled host as in section 1.4, or the organisation's Owner or Admin reads the activity log). A row's time is when its transaction started, not when it committed, and the activity log lists rows in the order they were inserted, not committed: a write that read "active" before the end committed started before it, so its row is stamped before the end row, often before the end's own time. So every successful write row in that window, on both sides of the end row (an upload, a publication, a screen paired, an edit), is a candidate; one stamped after the end row that the read-only rule refuses (anything but a removal, a sign-out, clearing an emergency message, or sending one within DEC-51's limit) can only be such a write. Each is what the organisation could have done a moment earlier, and a read-only organisation can still remove it; judge each candidate against the order, record what was found under the request reference, and raise it with the customer only when the order says the organisation must not have it. A screen claimed before the end whose player has not collected its credential can still connect afterwards (`sec.pairing_complete` checks no licence): it was counted against the limit in force when it was claimed, so after an end that locks the organisation or lowers its limit its collection can take the screens connected above the new limit; the next `licence-list` shows it on the `WARNING:` line.

**After a licence is ended early, shortened or voided, tell the customer yourself.** A "renewed" e-mail goes only when cover runs past the latest last day the licence contacts were ever e-mailed about. A day they were e-mailed about still counts after its licence is voided or shortened. So:
- after `licence-end --now`, `--until` an earlier day, or `--void`, with or without a replacement licence, write to the customer contact with the last day (in Sydney time) and the number of screens that now apply, under the request reference;
- after correcting the screens of a licence on file for a day whose "will be parked" e-mail may have gone, write to the customer contact with the number of screens that now apply from that day (in Sydney time). The e-mail may have gone if a `WARNING: from <day>` line was printed 14 days or less before that day. This includes a correction by void and re-grant, as step 4 says;
- do the same after each later `licence-grant`, and each later `licence-end --until` that moves a last day later (a trial's included), for that organisation. Keep doing so until a licence's last day is later than every last day the organisation has had on file, voided and shortened licences included. If unsure, write: a second message does no harm;
- after `licence-end --until` on a licence that a payment wrote, earlier or later, for the reason in section 7.8 ("Staff move the last day of a paid licence").

A payment that carries a running licence on sends no "renewed" e-mail either: the customer paid, so it knows. A payment that comes after a time without a licence does send one, by the rule above.

These still go by themselves:
- the e-mail for screens that a lower number parks;
- the ending warnings of the new last day, the first when it is due, which can be weeks away;
- "has ended" at every end.

**Grant first, then end.** Ending first leaves a shorter cover, or a locked organisation, until the grant runs. If the notice job runs in between (every 15 minutes), the contacts get an "ends in N days" or "has ended" e-mail about a state that lasted minutes. A "renewed" e-mail corrects it only if cover then runs past the latest last day they were e-mailed about. Otherwise nothing does until the next ending warning, which can be months away.

If you ended first, tell the customer:
- Staff's copy e-mail shows any "has ended" that went.
- An "ends in N days" e-mail shows only as an `org.licence_notice` row (kind `ending_…`, step `sent`), in the audit export of section 1.4 or in the organisation's activity log.
- If unsure, write.

**Monthly: licences against orders** (the licence checker).

1. List the organisations: every customer in TINNOX's order book, every organisation with an `org.licence_grant` row in the audit export (the database administrator exports `audit_event` as in section 1.4), and every organisation that has an offer. No command lists every organisation's licences at once: that is a read across organisations, which no command does; the daily list of section 7.4 names only the organisations no notice can reach. The database administrator reads the organisations with an offer from the table itself, never from the audit rows of payments: the API writes those rows, so somebody who controls the API could leave one out. A paid licence cannot exist without an offer of its organisation, so this list misses none.

   ```sql
   BEGIN TRANSACTION READ ONLY;
   SET LOCAL ROLE tinnox_definer;
   SELECT current_user;
   SELECT DISTINCT org_id FROM licence_offer ORDER BY org_id;
   COMMIT;
   ```

   On AWS, run it as section 7.4 says ("Running it on AWS, in CloudShell"), with these five lines as the query's file. The answer counts only when it prints `tinnox_definer`. Without the line `SET LOCAL ROLE` it is empty whatever the table holds, because row-level security hides every row, and that looks like "none". Then close the port forward (Ctrl-C in the first tab): the staff commands open their own, and stop when the port is taken.
2. For each, run `licence-list --org <id>` and compare every licence's plan, screens, first and last day with its order, and the state with what the customer was promised.
3. Check that every licence the list shows has its audit row. For a licence that staff wrote it is an `org.licence_grant` row, with the request reference of an order or a ticket and the staff id of a licence operator. For one with the reason `payment` it is an `org.licence_paid` row with the result `success`. Every end has its `org.licence_end` row. A licence of staff or an end without its row was written without the tool, which only the migrator's sign-in can do (spec 3.6): treat it as an incident (section 1). A paid licence without its row is an incident too: go to "When somebody may control the API" in section 1.3.
4. For each screen under "Episodes of copied players", do as section 7.6 says. Note every `WARNING:` line and every licence whose last day is within 60 days, and give each to the customer contact. One exception: a licence of an offer that is still open goes on the invoice list instead (section 7.8, "Who to invoice, and when"), because its next invoice renews it. A `WARNING:` line that says more screens are connected than the limit (0 in try-out and locked): beside an active state, the screens added last are parked, keep playing what they have (until a holding screen starts, section 7.4) and take nothing new (`docs/licence-parked-screens-design.md`), so tell the customer which to disconnect or what to order; beside a try-out or locked state the organisation publishes nothing. In try-out its screens keep playing what they hold; locked, they do until the holding screen starts (section 7.4). A `WARNING: from <day> (Sydney) the limit will be …` line is a coming drop that will park screens on that day, one line for each: the customer's Screens page names them from 14 days before. It does not when the organisation has no licence on the days before that day (a gap between two licences, or locked or in try-out now): then no page and no e-mail says in advance that screens will be parked (DEC-51), so tell the customer yourself, with the day and the number of screens. Staff correct a change they did not mean before the day (a licence that has not started may be voided; once it has started it is ended with `--now`, or a licence is granted).
5. Match the paid licences to Stripe. Start from the licences that `licence-list` shows and never from the audit rows of payments.
   - Each paid licence has an invoice of its own. Open it in the Stripe Dashboard and tick it off there, by the invoice and not by the text in the list. Two licences on one invoice are an incident, also when the list names it once by its number and once by its `in_...` id, and also when staff granted one of the two by hand. One exception: a ticket says that the first one was written in the wrong organisation and was ended ("A wrong Stripe customer" in section 7.8, step 7).
   - That invoice is paid, at the offer's price, and its `licence_offer_id` is the offer on the licence's line. It is of this organisation's customer, or of an earlier one when a ticket of staff and an `org.licence_customer` row in the audit export both name the change. It has not been refunded since, and it is not open or void now. (A paid invoice cannot be voided: it has to be opened again first.) A paid licence with no paid invoice is an incident (section 1.3, "When somebody may control the API"), unless its invoice was paid and then opened again. Stripe or the bank statement has to show that payment; the number on the licence does not. If neither shows it, and nobody marked the invoice as paid by mistake, it is an incident. When the invoice was refunded or opened again, nothing in the CMS ended the licence or told anybody. This check finds it, and so does step 6 of the weekly check for an invoice that was opened again. Refunded: end the licence as step 3 of "A refund" in section 7.8 says. Opened again: do what the end of "A refund" says. An invoice whose payment was put back is paid again, and is not named here any more.
   - Each invoice that was marked as paid by bank transfer: the money is on TINNOX's bank statement (RES-163). If it is not, stop and find out who marked it.
   - The other way round, each paid invoice in Stripe that names an offer has its licence, or it was refunded or explained.
6. Record the day, who checked, and what differed.

### 7.3 Directories: switching an environment on or off

CMS-142 (the Directory plan, section 11, decided by Michael on 2026-12-22). A directory needs manifest version 7, and a screen whose player reads less refuses a publication that holds one and keeps its old content. So one switch per environment, `DIRECTORY_APPS_ENABLED` (an API setting, `true` or `false`; any other value stops the API at start and `infra/deploy/release.sh` refuses it before anything stops), gates three things, as the web pages switch does: creating a directory, adding one to a playlist, and publishing or pushing content that holds one. There is no flag per organisation. With it off, `POST /api/apps` refuses a directory (409) and the Apps page does not offer one to create; a playlist save that adds a directory is refused (400), while one already held may be kept, moved, retimed or removed, and a playlist that holds one cannot be copied (409); publish, the push plan and push refuse content that holds one (`directory_not_enabled`). Directories already stored stay listed, editable and deletable.

**Before a switch-on**, every line, in this order:

1. Every screen of the environment that is to show a directory runs a player release that reads manifest version 7. That is 0.10.0 for a Chrome-tab player and 0.11.0 for a Linux device; until its screens run them, an environment's switch stays off.
2. Set `DIRECTORY_APPS_ENABLED=true` among the environment's API parameters and release. The release log says "directories are switched on for this environment".
3. Check that the portal's Create app dialog offers Directory (the session reports `features.directory`).

**Switch-off:**

1. Set `DIRECTORY_APPS_ENABLED=false` (or delete the parameter) and release. The release log says "directories are switched off for this environment".
2. Open the push plan. A screen whose content holds a directory shows as blocked (`directory_not_enabled`). For each, take the directory out of its playlists, layouts and schedules, then push. Not urgent: these screens already run players that read version 7 and keep playing what they hold until the push.

### 7.4 Licence e-mails and the holding screen

The e-mail phase (`docs/licence-email-phase-design.md`; control matrix B26). Built, not yet live: production sends no e-mail and holds no screen until e-mail is switched on there (section 8.5). The job runs every 15 minutes from the API, and once per `alerts:once`.

**Contacts.** Only confirmed contacts get notices. Record the contacts of every licensed organisation right after the migration, before the first 09:00 list (`licence-contact`, section 7.2): from then the list names every organisation with a licence and no contact, every day. A contact confirms from a link that works for 14 days. A link e-mail that was refused is not sent again by itself: the link is stored and counted before it is sent, so the contact gets the next one only when that one has expired, and three at most.

When you remove or replace the contacts of a locked organisation, or of one with a parked screen, check its hold day and ask for a new contact. A hold already announced still starts on its day, with no reminder while no contact is confirmed. The hold day is the 31st day after the day the "has ended" or "parked" e-mail went, and the hold starts at 05:00 Sydney that day. Staff read that day from the `org.licence_notice` rows with step `sent` in the audit export of section 1.4; the customer's portal shows the hold day itself. For a parked screen, add the days without a licence between the day its "parked" e-mail went and its hold day; the query below gives the day.

The tool prints no address. Take the addresses from the ticket or reply named by `confirmedWith` in the organisation's latest `org.licence_contact_set` audit row (read for that one organisation as in section 1.4; an Owner or Admin sees the same row in their activity log). Each change replaces the whole list; if that ticket names only the change, read the earlier rows too. If no ticket can be found, write to the customer contact of the order. No command is added.

**E-mails to TINNOX staff** go to `LICENCE_STAFF_EMAILS`. Each is tried once; a refusal is logged and it is not sent again.

| E-mail (subject) | What it is | What staff do |
|---|---|---|
| `TINNOX CMS licence notices sent` | The copies: one line per organisation for each "has ended", "screens now show a holding screen" and "parked screens now show a holding screen" e-mail handed over in the run. Where payments through Stripe are set up, also one line for the first "licence or trial ends" e-mail about an end date: "If it pays through Stripe, send its next invoice now (by the month: not before the last 7 days of the licence it has paid for; licence-list shows its last day)" | Check each against what you expect. For a line about the next invoice, see "Who to invoice, and when" in section 7.8. A second copy follows when the "sent" record failed and the customer got the e-mail again |
| `TINNOX CMS licence notice not recorded` | Notices still not recorded as sent after their second attempt, or, for a daily reminder of parked screens, two days running | Read in the API log why the send or the record failed, and fix the cause. The next attempt is a day later |
| `TINNOX CMS licence notices: organisations nobody can warn` (the daily list, from 09:00 Sydney, normally once a day) | The organisations no licence notice can reach, each with why: `no contact`, `none confirmed`, `three links unanswered`, `not handed over`, or `not checked: the notice job failed for this organisation` | `no contact`: record one. `none confirmed`: first search the last 14 days of the API log for "licence contact confirmation e-mail was not sent" with this organisation's id. If there is none, ask the customer to open the link; if the customer says that no e-mail came, do as for a refused link. If there is one, that contact has no link to open. The next link goes 14 days after the refused one, and each contact gets three at most (`link` in that contact's newest `org.licence_contact_confirm_issued` audit row, section 1.4, says which it was). If it was the third, or the customer cannot wait, ask the customer for one more address, and run `licence-contact --set` with every address the organisation has now and the new one: an address you leave out is removed. Five is the most: with five already, ask which one the new address replaces. Remove an address and record it again only while another contact stays, and only when the customer has asked for it in writing: the tool refuses an empty list. `three links unanswered`: no more links go to these contacts; record another address on a new reference. `not handed over` and `not checked`: read the API log. An organisation listed gets no new hold from a notice that was not handed over; a hold already announced still starts |
| `Copied player: display …` | A sign that copies of one screen's player are running, so one licence may be showing content on more than one screen. Sent once for each episode; a new one starts when copies are seen again after 24 hours without | Section 7.6 |
| `TINNOX CMS emergency message sent under the licence limits` | Sent right after each emergency message sent in try-out, while locked, or to a parked screen. Nothing records it, so a lost one is on no list | Nothing as a rule. If one organisation keeps sending these, contact its licence contacts about a licence. For a parked screen, tell them to send to the screens that are not parked |
| `TINNOX CMS payment refused` | A customer paid a Stripe invoice and no licence was written, with the reason in words | The customer has paid and may have no licence, so act the same day: section 7.8, "A refused payment" |
| `TINNOX CMS paid invoice with no organisation` | A paid invoice names an offer, but no organisation is linked to its Stripe customer. No licence was written | The same day: section 7.8, "A payment by a customer linked to no organisation" |
| `TINNOX CMS paid Stripe invoice without an offer id` | A paid invoice of a linked customer names no offer. No licence was written | The same day: section 7.8, "An invoice without an offer id" |

The three about payments are sent when Stripe's message about the invoice came, not by the notice job. Each names the invoice by Stripe's id and its number, and the organisation when one is known, and never the amount or who paid. A lost one is found by the weekly check of section 7.8.

**Weekly: is the notice job running?** (the licence checker, for now Michael; from the day `api/LICENCE_STAFF_EMAILS` is set.)

1. Open the environment's log group in CloudWatch Logs, `/tinnox-cms/<environment>` (`/tinnox-cms/test` for the test environment). Lines are kept 30 days. Show the times in Sydney time, and search the last seven days for "licence notice job finished", in double quotes.
2. Every Sydney day has at least one line, the first soon after midnight. In the newest line `refused` is null and `failed` is 0. Look at the earlier lines of the week too: where `refused` is null and `failed` is above 0, read the errors that begin with "licence" shortly before that line. Most name the organisation and an error code.
3. A line with `mail_unreachable` means that the run could not sign in to the mail server. It is written every 15 minutes while the fault lasts. No customer's try is used up, and the notices go afterwards. Two reminders can be missed: the one on the last day, when the fault lasts from 09:00 to midnight, and the one on the day before the holding screen, when it lasts from 09:00 to 09:00 the next morning. In a longer fault, a later reminder replaces an earlier one. If the newest line still says it, have the mail server or its password put right the same day. `no_mailer` or `no_staff_list` means that a setting is missing: tell whoever does the releases.
4. On a day with a line whose `listed` is above 0, check that the e-mail "organisations nobody can warn" of that day is in the staff mailbox. `listed` is above 0 also when the mail server refused that e-mail. The log cannot show that the mailbox works.
5. A day with no line is a day on which no run finished. Read the errors and warnings of that day. If today has no line either, tell whoever does the releases at once, and say what today's log has. "licence notice job failed" (without "for an organisation"): the runs fail, and a release alone may not repair that. "licence notice job keeps skipping": another process holds the job's lock. Neither: the job hangs or has stopped, and a new release starts it again. Once it runs, check the open parked notices ("After a fault of the notice job is fixed", below).
6. Record the day, who checked, and what was wrong.

**The switch that turns every hold off.** `LICENCE_HOLDS_OFF=true` holds no screen, and the "screens now show a holding screen" e-mails (`held`, `parked_held`) wait; every other notice still goes and still names a hold day. It is read at start. On AWS, set the parameter `api/LICENCE_HOLDS_OFF` and run a release: a restart does not read the parameter. The value is exactly `true`, lower case. The release refuses any other value but `false`, before it stops anything. Turned off again, screens past their day are held at their next poll. To release one organisation only, staff write a short licence, as for any grant (section 7.2).

**Before you turn holds back on,** choose the day of the release. Make a list of who will be held on that day:
- the customers still locked whose newest "has ended" line in the staff mailbox ("TINNOX CMS licence notices sent") will be 31 days old or more on that day. A copy that was refused is only in the log; if unsure, read the `org.licence_notice` rows of kind `ended` and step `sent` (section 1.4);
- the parked screens whose `hold_day` is that day or earlier, from the query below, run for every licensed customer.

Tell each of these customers the day on which their screens will change, then release on that day. The e-mails that go then say "Since <day>" with the day first announced, not the day of your release. A customer who had the "now show a holding screen" e-mail before the switch was turned on gets no new one: your message is the only warning.

**After a fault of the notice job is fixed**, check the open `parked` notices. A row is closed only by a run that finishes for its organisation, so a screen that stopped being parked and was parked again while the job was stopped or failing keeps its sent e-mail and its date, and can be held with no new e-mail and no new 30 days. The database administrator reads the rows from the controlled host, read-only, after the job has run again, one organisation at a time: row-level security shows `tinnox_migrator` no row of this table until the organisation is set, so an empty answer without the `set_config` line proves nothing. On AWS it runs as `tinnox_migrator` with psql from a person's CloudShell, through a Session Manager port forward opened by hand (`infra/aws/provision.sh` opens one only for its own tools and cannot run SQL); never on the API's host, and the connection string is read into a variable, never pasted or echoed. The steps under "Running it on AWS, in CloudShell" were run once, on the test site on 2026-12-29, with two differences: another read-only query, and the port forward in the background of the same script instead of in a tab of its own. The query below has been run on a development database only.

```sql
BEGIN TRANSACTION READ ONLY;
SELECT set_config('app.org_id', '<organisation id>', true);
SELECT id, name FROM organization WHERE id = app_org_id();
WITH cover AS ( -- covered_to: how far the licences before this one reach
  SELECT starts_at,
         max(ends_at) OVER (ORDER BY starts_at, ends_at
                            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS covered_to
    FROM licence_grant
   WHERE org_id = app_org_id() AND ends_at > starts_at AND starts_at <= now()
)
SELECT n.display_id, d.name, n.about, n.sent_at, sent.day + 31 + without.days AS hold_day
  FROM licence_notice n
  JOIN display d ON d.id = n.display_id AND d.org_id = n.org_id
 CROSS JOIN LATERAL (SELECT (n.sent_at AT TIME ZONE 'Australia/Sydney')::date AS day) sent
 CROSS JOIN LATERAL (
   SELECT coalesce(
            min(before) FILTER (WHERE covered_to >=
              (sent.day + 31 + before + time '05:00') AT TIME ZONE 'Australia/Sydney'),
            sum(days), 0)::int AS days
     -- before: the days of the earlier periods without a licence
     FROM (SELECT covered_to, days, (sum(days) OVER (ORDER BY starts_at) - days)::int AS before
             FROM (SELECT starts_at, covered_to,
                          (starts_at AT TIME ZONE 'Australia/Sydney')::date
                          - (greatest(covered_to, n.sent_at) AT TIME ZONE 'Australia/Sydney')::date
                            AS days
                     FROM cover
                    WHERE covered_to < starts_at AND starts_at > n.sent_at) gap) gaps
 ) without
 WHERE n.org_id = app_org_id() AND n.kind = 'parked' AND n.closed_at IS NULL
 ORDER BY n.about;
COMMIT;
```

One row with the organisation's name proves the id is right; no row means the id is wrong and the answer below proves nothing. `hold_day` is a Sydney date: the holding screen starts at 05:00 Sydney that day, which is after midnight everywhere in Australia. While the organisation is locked, the days since the lock are not in it yet: they are added once a licence counts again, and no row is closed before that. A screen in the middle of a video changes when that video ends: up to 10 minutes later with the default limit, about 13 if the video has stalled. Times in the audit export are UTC: take their Sydney date first.

**Running it on AWS, in CloudShell.** Nothing below needs a host name, a password or a connection string typed in: each is read from the stacks or Parameter Store into a shell variable. Replace `<environment>` with the environment's name (for example `test`).

1. **The query's file.** Save the query above as query.sql in the CloudShell home directory, with the organisation's id in place of `<organisation id>`. For another organisation, change the id and repeat step 3.
2. **First tab: the port forward**, as `infra/aws/provision.sh` opens it. It passes through the server and runs nothing on it. It is ready when it says "Waiting for connections". Leave it open until the last organisation is done, then press Ctrl-C.

   ```bash
   env=<environment>
   output_of() { aws cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }
   instance=$(output_of "tinnox-cms-$env" ServerInstanceId)
   database_host=$(output_of "tinnox-cms-$env-database" DatabaseHost)
   database_port=$(output_of "tinnox-cms-$env-database" DatabasePort)
   aws ssm start-session --target "$instance" \
     --document-name AWS-StartPortForwardingSessionToRemoteHost \
     --parameters "host=$database_host,portNumber=$database_port,localPortNumber=$database_port"
   ```

3. **Second tab: the query.** Open it with Actions, New tab, in the same CloudShell. Go on past the `sha256sum` line only when it prints `OK`; if it prints `FAILED`, run `rm -rf -- "$work"`, stop and report it: the bundle and its checksum are the ones of `infra/aws/bootstrap.sh` and `apps/api/Dockerfile`, and so is the image's, from `infra/aws/bootstrap.sh`. The container has no capability and a read-only file system, and gets the connection string by name only, so it is on no command line you type and in no history; inside the container psql's own argument holds it while the query runs, where only this CloudShell user can see it.

   ```bash
   env=<environment>
   output_of() { aws cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }
   database_host=$(output_of "tinnox-cms-$env-database" DatabaseHost)
   work=$(mktemp -d)
   curl -fsS -m 60 -o "$work/ca.pem" 'https://truststore.pki.rds.amazonaws.com/ap-southeast-2/ap-southeast-2-bundle.pem'
   echo "d73890748b5a95551800df8a6f07c9c800e32ed34da7e6c9505918bf8ac2398b  $work/ca.pem" | sha256sum -c -
   ```

   ```bash
   cp ~/query.sql "$work/query.sql"
   chmod 755 "$work"; chmod 644 "$work/ca.pem" "$work/query.sql"
   DATABASE_MIGRATOR_URL=$(aws ssm get-parameter --name "/tinnox-cms/$env/migrator/DATABASE_MIGRATOR_URL" \
     --with-decryption --query Parameter.Value --output text)
   export DATABASE_MIGRATOR_URL
   docker run --rm --network host \
     --add-host "$database_host:127.0.0.1" \
     --read-only --user 70:70 --cap-drop ALL --security-opt no-new-privileges:true \
     --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
     --volume "$work/ca.pem:/etc/ssl/rds/ap-southeast-2-bundle.pem:ro" \
     --volume "$work/query.sql:/query.sql:ro" \
     --env DATABASE_MIGRATOR_URL \
     --entrypoint sh \
     'postgres:17.12-alpine3.24@sha256:d3244e8ce3f165ee3c93d9c4a4b1d0fe48b3a89e2287b717fdcbbde92d405065' \
     -c 'psql "$DATABASE_MIGRATOR_URL" -X -v ON_ERROR_STOP=1 -f /query.sql'
   unset DATABASE_MIGRATOR_URL
   rm -rf -- "$work"
   ```

   If you stop it early, run its last two lines by hand. If the tab closes between the two blocks, start step 3 again. An error changes nothing in the database: the query only reads.

The log names each organisation whose run failed. If the whole job was stopped, run the query for every licensed customer in TINNOX's order book. A row does not show whether its screen was unparked in between. For each row with a `sent_at`, look in the organisation's audit rows (section 1.4) for a licence granted or ended, or a screen deleted or disconnected, while the job was not finishing. Also run `licence-list` and look for a licence whose first or last day fell in that time: a licence that starts or ends by date writes no audit row then.

**What to do with such a screen.** No command closes its notice, and nothing closes it while the screen stays parked. It keeps its old hold day. It may get no more e-mail: a 7-day reminder or a "now shows a holding screen" e-mail is skipped when one already went for the organisation after that screen's own date. Write to the organisation's licence contacts yourself. Give the screen's name and its hold day, or say that it already shows the holding screen. Say that the hold stops once the organisation is back within its licensed number of screens, by disconnecting screens or ordering more.

If Michael agrees to give a new 30 days, grant a short licence for the parked screens: `licence-grant` as in section 7.2, with no `--from` (while a trial counts, give `--from <today's date>`: without it the licence starts when the trial ends), `--reason staff_exception`, `--screens <the number parked now>`, and `--until` tomorrow or later but not after the last day of the licence it adds to, under its own request reference. It unparks them at once. After the job's next run, run the query again and check that the rows have gone, before that licence ends. When it ends, each of those screens is parked again and gets a new "parked" e-mail and a new 30 days. The grant also sends the contacts the "will be parked" e-mail at once, and it shows as a licence in the customer's activity log and on their Licence page. A last day after the licence it adds to would also send "has been renewed" and the short licence's own ending warning.

### 7.5 Manifest version 8: switching an environment on or off

CMS-199 (`docs/portal-v2/schedule-event-dates.md` section 6, decided by Michael on 2026-12-26). Two features need manifest version 8: the first and last day of a schedule event (CMS-199) and the text app's new settings (CMS-200). A screen whose player reads less refuses such a publication and keeps its old content. So one switch per environment, `MANIFEST_V8_ENABLED` (an API setting, `true` or `false`; any other value stops the API at start and `infra/deploy/release.sh` refuses it before anything stops), holds both back. It is a release switch, not a security control. **What it gates of the dates:** while it is off, the portal offers no dates on a schedule that has none, the API refuses to save a schedule's first date, and a push of a schedule whose dates need version 8 is refused and names each event that has one. **What it gates of the text app:** the size, weight and side of a text. While it is off, the app editor shows no such choices on a text app that has none, the API refuses to save the first one, and a push or publish of content that holds a text app with one is refused and names each.

**Before a switch-on**, every line, in this order:

1. The release that completes version 8 is live: the one with the last part of CMS-200. In production do not switch on before it. On the test site, which has only browser screens, the switch may go on with the first feature; then do step 2 again after that release.
2. Every browser screen was reloaded once after that release, while it was online, and so was every open portal tab. A page from before it reads some of version 8 and refuses the rest as malformed; the screen then keeps its old content, and its Overview tab shows the error without the advice to reload. "Build" in the player's diagnostics overlay does not show a missed reload while the player number is still 0.12.0: pages from before and after version 8 both carry it. Look for a higher number if that release has one; otherwise see each screen reload.
3. Every Linux device that is to show a dated schedule or a styled text runs the player release that stores version 8 (stored-state level 4, the second of its two releases). None does yet.
4. No such screen is on "Screen paused" (section 7.4) while its player is too old: after the hold it stays there until its player can read the publication, or something it can read is pushed.
5. Set `MANIFEST_V8_ENABLED=true` among the environment's API parameters and release. The release log says "manifest version 8 is switched on for this environment".

A device paired later must run a player that reads version 8 before a dated schedule or a styled text is pushed to it. One that was missed keeps its old content, or its waiting slate when it has none, and its Overview tab says that its player is too old.

**Switch-off:**

1. Know what stops: from then on every push to a screen whose schedule has an event with a date is refused, an urgent change too, until that event is removed (unless the schedule only ever plays its default playlist). Taking away only its dates makes it play every week again. The same for a screen whose content holds a text app with a size, weight or side of its own, until that app is set back to Auto, Bold and Centre (its editor still shows the choices). So have those events removed and those apps set back first, or tell the customers.
2. Set `MANIFEST_V8_ENABLED=false` (or delete the parameter) and release. The release log says "manifest version 8 is switched off for this environment". If version 9 is on (section 7.7), switch it off first or in the same release: the API does not start with version 9 on and version 8 off, and the release refuses it.
3. Screens keep what they show. The API must still read version 8 while any screen holds a publication of it, so never release an older commit that does not.

### 7.6 Copied players

`docs/licence-copied-players-design.md`; control matrix B26.9, residual RES-137. The API records each episode of copies of one screen's player about a minute after the first sign, with or without a mail server.

**Where staff see it.** In the `licence-list` of the organisation (episodes recorded or still seen in the last 30 days, a screen that has been paired again since included; copies that go on stay on the list), in the API log, and by e-mail to `LICENCE_STAFF_EMAILS` once production sends mail (RES-114). The system tells the customer nothing: the audit row `org.licence_copies_seen` is left out of the activity log.

**Weekly** (the licence checker, for now Michael), also once production sends mail, since each e-mail is tried once: search the last seven days of the API log for "copies of one player", for "copied player" and for "copy episodes job", each in double quotes. The log is kept 30 days.

| Line | What it means |
|---|---|
| "copies of one player were seen" | An episode, recorded. It names the organisation and the display. Do as "What to do" says |
| "copies of one player are reporting in turn" | The start of an episode, from the heartbeat itself. A line of the first kind follows within a few minutes. If none does, the episode was not recorded: the player was revoked or paired again first, or the job is not running. Read the errors after it, and if other episodes have no line either, tell whoever does the releases |
| "copied player …" or "copied players …" | An error of the job: an e-mail was refused or not sent, or an episode was not recorded or not confirmed. Run `licence-list` for the organisation, where the line names one; for a line that names displays only, find each in the "were seen" lines |
| "copy episodes job failed", "… stopped" or "… keeps skipping" | The job did not run or did not finish, so an episode may be missing. Tell whoever does the releases. "copy episodes job finished" is normal after an episode |

**What to do.** An episode is a sign of copies, not proof, and a copy can be an honest mistake, such as a cloned browser profile or a copied memory card. So ask the customer, and do not accuse. Staff have no command that revokes a player: an Owner, Admin or Editor of the customer does it in the portal.

- **The customer did not make the copy, or a player may have been stolen:** stop it now, and do not wait for a licence. If the organisation is active and somebody is at the screen with another player, they pair that one for the screen (next point): it stops the old player just as surely and needs no free licence. Otherwise ask one of them to open the screen and choose "Revoke player" at once (section 1.3). In try-out or while locked, the screen then stays without content until a licence counts. If nobody there can sign in, an Owner can be restored on a written request (section 7, "Lost Owner"); tell Michael.
- **Otherwise nothing has to stop at once.** What to advise depends on the state `licence-list` shows:
  - **Active, at or over the limit too:** pair a new player for the same screen, without revoking first (the screen's Pairing tab, "Pair a different player"). When the code is accepted, the old player is revoked, and no free licence is needed. The code must come from a browser profile or a device that does not hold the old pairing. Do not press "Reset this player" on a player that is still paired: that revokes it first. When only the paired device is at hand, as with a Linux player, first pair the player page in any browser to the screen. The device then says "This player was unregistered". Reset it there, and pair its new code to the same screen.
  - **Try-out or locked:** every pairing is refused, so do not advise revoking. Help with the licence first.
- **After a revocation, pairing the screen again needs a free licence.** Over the limit it is refused, and at the limit another screen could take the one the revocation freed.

**What revoking or pairing again does.** Each copy stops the next time it reaches the server. One that stays offline keeps playing what it has.

**During the pilot: how near do ordinary screens come?** The API logs one line for each return, "a player start reported again after another start", with the organisation, the display and `runReturns`, the count in the current ten minutes. It stops at ten, where an episode begins. For each display, note the highest `runReturns` before the lines are 30 days old, and whether anything explains it, such as restarts. A screen with one player should show none, or a few after a restart. Screens with an episode show up to ten again in every ten minutes while the copies run, so leave them out. These lines are for judging the threshold before step 2; one alone is no sign of a copy.

**What is not shown.** `last seen` is printed only for the episode still on the screen's record. RES-137 lists the copies that are not seen at all, so "no episode" does not mean "no copies".

### 7.7 Manifest version 9: switching an environment on or off

CMS-203 (`docs/portal-v2/schedule-layouts.md` section 5.3, decided by Michael on 2026-12-27). An event of a schedule that shows a layout needs manifest version 9. A screen whose player reads less refuses such a publication and keeps its old content. So one switch per environment, `MANIFEST_V9_ENABLED` (an API setting, `true` or `false`; any other value stops the API at start and `infra/deploy/release.sh` refuses it before anything stops), holds it back. It is a release switch, not a security control. **It needs the version 8 switch** (section 7.5): the API does not start with version 9 on and version 8 off, and the release refuses it too. While it is off, the portal offers no layout in a schedule that has none, the API refuses to save a schedule's first layout, and a push of a schedule that shows a layout is refused and names each such event.

**Before a switch-on**, every line, in this order:

1. The release of section 8.11 is live, and `MANIFEST_V8_ENABLED` is `true` for this environment, with every line of section 7.5 done.
2. Every browser screen was reloaded once after that release, while it was online, and so was every open portal tab. A page from before it reports `manifest_unsupported_version`, keeps its old content, and its Overview tab says that its player is too old.
3. Every Linux device that is to show a layout in a schedule runs the player release that writes version 9. The release before it must read version 9 first (`docs/portal-v2/schedule-layouts.md` section 3.8). Neither release exists yet.
4. No such screen is on "Screen paused" (section 7.4) while its player is too old: after the hold it stays there until its player can read the publication, or something it can read is pushed.
5. Set `MANIFEST_V9_ENABLED=true` among the environment's API parameters and release. The release log says "manifest version 9 is switched on for this environment".

A device paired later must run a player that reads version 9 before a schedule with a layout is pushed to it.

**Switch-off:**

1. Know what stops: from then on every push to a screen whose schedule shows a layout in an event is refused, an urgent change too, until each such event is changed to a playlist or removed. So have those events changed first, or tell the customers.
2. Set `MANIFEST_V9_ENABLED=false` (or delete the parameter) and release. The release log says "manifest version 9 is switched off for this environment". Switch version 9 off before version 8, or both in one release.
3. Screens keep what they show. The API must still read version 9 while any screen holds a publication of it, so never release an older commit that does not.

### 7.8 Payments through Stripe: the work of staff

The licence payment phase (`docs/licence-stripe-design.md`, its smaller version S; control matrix B26, B26.10). Built, not released: there is no Stripe account and no key, and nothing calls Stripe. Section 8.13 says what has to happen first.

**How it goes.** Staff write an offer: a plan, a number of screens and the price of one month or one year. In Stripe, staff make an invoice that carries the offer's id. The customer pays it by card on Stripe's page, or by bank transfer when the offer allows one. Stripe tells the API, the API reads the invoice back from Stripe, and when it matches the offer the licence is written. One paid invoice gives one licence of one whole month or year. It starts where the offer's last licence ends, or on the day of the payment when that is later. An offer with no licence yet starts on the day of the payment, or later: on its `--from` day, the day after a trial, or where the licences of the offer it follows end.

**"In the Stripe Dashboard"** means Stripe's website, signed in to TINNOX's account. The steps say what to enter and not which button to press. They come from Stripe's documentation, because nobody has seen these pages with our account. A step marked (sandbox) is tried in Stripe's test area before the release, and is corrected here if Stripe does something else.

**Who.** Michael, for now, does every step. He alone is in the Stripe account, with two-step sign-in, because whoever can mark an invoice as paid there can switch an offer on without money (RES-163).

**Rules for every step.**

- **What may go into Stripe** is the list in the exception of DEC-13 and nothing else: the customer's business name, ABN and address, the billing e-mail address, the purchase order number, the invoice, and the CMS ids of the organisation and its offers. This holds for a customer's record, an invoice, a question to Stripe's support and an answer to a dispute. No content, no media, no sites, no names of members, no play records, no remarks about a person.
- **Card details go from the customer to Stripe's page and nowhere else.** Nobody at TINNOX asks for them, takes them by telephone or e-mail, writes them down or types them in. If a customer sends them all the same, delete the message, do not forward it, and point the customer to Stripe's page.
- **No real customer goes into Stripe** before every line of "Before the first real customer" in section 8.13 is met.
- **One offer for the same screens at a time.** Never write one by the month and one by the year for the customer to choose from. A customer who pays by the month has one offer for all its screens.
- **One open invoice for each offer.** An old unpaid invoice still buys a whole month or year whenever it is paid, so void it before you send another.
- **Before you void an invoice, look in `licence-list`.** When a licence has its number, the invoice was paid and opened again: do not void it, and do what the end of "A refund" says. If neither Stripe nor the bank statement shows that a payment came, and nobody marked the invoice as paid by mistake, it is an incident: go to "When somebody may control the API" in section 1.3.
- **Money goes back only with a credit note** ("A refund", below, which names the one exception).
- **To send a message again:** in the Stripe Dashboard, find the `invoice.paid` message of that invoice and send it to the CMS again. Stripe allows this for 15 days (sandbox). Never do it for a payment that was or will be refunded in full (giving back the difference of an invoice made out for too much, below, is another matter): one that was refused because it came too early is taken when its message comes again later.
- **From an invoice to `licence-list`:** the invoice's customer in Stripe has the organisation's id in its metadata.

**A new customer.**

1. Create the organisation with `org-create ... --try-out` (section 7.2). Its people can look and remove, and change nothing else, until the first invoice is paid.
2. Record its licence contact with `licence-contact --set <address> --confirmed-with <ref>` (section 7.2). Ask the contact to open the link in the e-mail and press "Confirm this address". Until one contact has done that, `licence-offer` refuses and says so.
3. Ask the customer in writing which of its confirmed licence contacts is to get the invoices. Say four things: Stripe, a company outside Australia, sends them; the address stands on each invoice; it cannot be removed from an issued invoice later; and the customer can refuse Stripe (then follow "A customer who refuses Stripe"). Keep the answer with the order. If the customer names a shared accounts mailbox, record that one as a licence contact first (`--set` replaces the list, so give every address that stays) and wait until it is confirmed. The e-mail with the link goes within 15 minutes. `licence-offer` does not check this address, and no command shows it: ask an Owner or Admin of the customer to read it on the portal's Licence page, where it has to say "Confirmed". Tell the customer that this mailbox then gets the licence notices too. Go on to step 4 only when you have the customer's answer.
4. In the Stripe Dashboard, make one customer: the legal name, the ABN, the address, the contact's address as the billing e-mail address, and the organisation's id in the customer's metadata. Note Stripe's id of the customer, `cus_...`.
5. Write the offer: `licence-offer` with `--stripe-customer <that id>` (section 7.2). Compare the price, the screens and the two days it prints with the order.
6. Ask for payment, as the next steps say. When the invoice is paid, ask the organisation's Owner to reload the portal.

**Asking for payment.**

1. Choose the day. The first invoice of an offer may be paid at any time, also when the offer follows another. The next invoice of an offer by the month may be paid only in the last 7 days of the paid month, and of an offer by the year only in the last 60 days of the paid year. Do not send it before that: a payment that comes sooner is refused and has to be refunded.
2. Run `licence-list --org <id>`. The offer is `open`. Note its price and whether it says `card only` or `card or bank transfer`.
3. In the Stripe Dashboard, look for an unpaid invoice of the same offer and void it.
4. Make the new invoice there, for the customer that the block "For the invoice in Stripe:" names (`licence-offer` prints it, and prints it again when you run the same command again):
   - one line, at the offer's price, with the GST rate that is included in the price. A rate that is added on top makes the total 10% more, and the payment is refused;
   - in the invoice's metadata, the key `licence_offer_id` with the offer's id as its value. Copy the id, never type it;
   - the invoice's number as Stripe gives it. If you set a number or its first part by hand, it is a number and never a name or a web address: it goes into the activity log for good;
   - the purchase order number as a custom field, when the block has one;
   - a due day before the running licence ends. For a first invoice: 14 days, or the last day of the trial or licence the customer has now, when that is sooner. An invoice paid late still switches the licence on, from the day it is paid; the customer is locked from the end of the trial or licence until then. So void an unpaid invoice once it is clear that the customer will not pay. For a bank transfer, ask for the money a few working days before that last day. The CMS does not look at the due day;
   - payment by card, and no other way of paying switched on. A bank debit would pass as a card payment (section 8.13);
   - only when the offer says `card or bank transfer` and the customer wants to pay that way: TINNOX's bank details on this one invoice, and the link to the payment page left out of its e-mail (sandbox). Never put the bank details into the account's default footer: they would then stand on invoices whose offer takes no transfer.
5. Before you send it, compare the total with the offer's price to the cent, and check the customer, the metadata and the due day. Then send it.
6. When it is paid, the licence switches on by itself. `licence-list` then shows a line with `payment`, the offer's id and the invoice's number. If the invoice is paid in Stripe and there is no such line, look for a staff e-mail about it, then for a line in the API's log (step 5 of the weekly check). If there is neither, look in Stripe at this invoice's `invoice.paid` message, as step 2 of the weekly check says. If it cannot be put right the same day, grant by hand.
7. Write the day of the next invoice in the list of the next point.

**Who to invoice, and when.** Staff keep a dated list by hand, because no command lists the licences of all organisations.

1. For each open offer with a paid licence, take the last day from `licence-list` and write down the first day on which the next invoice may be paid. By the month it is the first of the last 7 days: for a last day of 30 April, 24 April. By the year it is the first of the last 60 days; the monthly check (section 7.2) finds these.
2. Take the last day from `licence-list` every time, never from the month before. When a paid month starts near the end of a calendar month, the later ones can end up to 3 days earlier in the month, and it stays so. Example: paid on 30 January 2027, the last day is 27 February; the next ones are 27 March and 27 April. A payment that comes after the licence has ended buys a whole month or year from the day it is paid.
3. Send each invoice on its day. Paid in time, the next licence starts where the running one ends, and no day is lost.
4. The staff e-mail "TINNOX CMS licence notices sent" reminds you: "If it pays through Stripe, send its next invoice now (by the month: not before the last 7 days of the licence it has paid for; licence-list shows its last day)". It is no more than a reminder. You get it once, and it can be lost. You get it only when the customer's own warning was sent. You do not get it when another licence of the customer runs on after that day. Look at `licence-list` before you act on it. It can come up to 60 days ahead when a licence of 60 days or more ends on the same day as a paid month, or when staff have made a paid month 60 days or longer. Then wait for the last 7 days. A payment after the paid month has ended is taken too.
5. When `licence-offer`, `licence-grant` or `licence-end` printed "keep those dates yourself", neither that reminder nor the customer's e-mail comes. Such an offer has to be on the list.

**A bank transfer arrives.**

1. Find the invoice in Stripe by the number in the transfer's text. The money has to be the whole amount: if it is not, do not go on, and call the customer.
2. Run `licence-list`. The invoice's offer is `open` and says `card or bank transfer`. If it says `card only` or `withdrawn`, do not mark the invoice as paid: call the customer, or pay the money back from the bank.
3. In the Stripe Dashboard, mark the invoice as paid outside Stripe (sandbox). Never do this before the money is in TINNOX's account.
4. Run `licence-list` again: the licence is there.
5. Note the day of the bank statement beside the invoice's number, for the monthly check.

**A refund.** Michael decides that money goes back. Nobody promises it before the payment terms exist (section 8.13).

1. In the Stripe Dashboard, make a credit note on the paid invoice for the whole amount. Read the invoice's number and the amount twice: a credit note on a paid invoice cannot be taken back.
2. For a card payment, choose the option that also returns the money to the card. A credit note alone does not send it (sandbox). Never choose the option that leaves the money as a credit with Stripe. For a bank transfer, pay the money back from the bank and record the credit note as refunded outside Stripe.
3. The same day, run `licence-list` and end the licence that has the invoice's number, with `licence-end` (section 7.2): `--void` when it has never started, `--now` in every other case. A payment that was refused has no licence, so there is nothing to end.
4. Write to the customer with the last day and the number of screens that now apply (section 7.2, "tell the customer yourself").
5. If the customer stops for good, go on with "A customer leaves".

Never give money back without a credit note, but for the one case below: the API cannot see such a refund, so a message that comes again could still switch the licence on, and only the monthly check finds it. Never put a credit note on an open invoice: void the invoice. Stripe also lets you take the payment off a paid invoice, which opens the invoice again. The money is not given back by it: it stays with TINNOX, attached to no invoice. The invoice can then be voided, or paid a second time. None of this ends anything in the CMS or tells anybody, and a second payment writes nothing. If you did that, or find it in the weekly or the monthly check, do not end the licence and do not void the invoice yet: TINNOX may still hold the customer's money, and an ended licence does not come back when the same invoice is paid again. The same day, find out where the money is. For an invoice that was marked as paid by hand, look at the bank statement. Michael decides where the money goes.

- **TINNOX still holds the payment.** As a rule, put it back on the same invoice first (sandbox), and not on another one, which the CMS would take for a new payment. If it is on another one already, move it back. Then nothing has changed, and the licence runs on. If the customer is to get the money back, follow "A refund" from step 1 once the payment is back on the invoice.
- **TINNOX holds it, but it cannot be put back,** because the invoice is void or other money has paid it. Refund the payment that was taken off, itself and without a credit note.
- **No money pays for the licence any more.** Then, and only then, end it (steps 3 and 4), and void the invoice if it is open: paid later, it would take the money and switch nothing on. If the customer is to stay, send a new invoice, and see "An exception before the payment" below before you end the licence.

**A refused payment** (the staff e-mail "TINNOX CMS payment refused"). The customer has paid and may have no licence, so act the same day.

1. First open the invoice in Stripe and see that its customer's record carries this organisation's id. The e-mail names the organisation the Stripe customer is linked to, which after a wrong link is not the one that paid: then follow "A wrong Stripe customer". Read "Why:" in the e-mail and run `licence-list` for the organisation. Its activity log has the same refusal, with the invoice's number. One exception: when the organisation has no offer with this id, the entry holds the reason alone, and only the e-mail and the API's log name the invoice.
2. Do what the table says for that reason.
3. When the money goes back, follow "A refund". When the customer is to have the licence all the same, follow "A grant by hand for a paid invoice".

| "Why:" in the e-mail | What happened | What to do |
|---|---|---|
| a licence already has this invoice's number or id as its reference | Staff granted a licence by hand under this invoice's number or id before Stripe's message came | Do not refund yet. Compare that licence with the offer. If it is for this payment, nothing more is needed for this invoice. Before the next invoice goes out, withdraw the offer and write it again with `--from` the day after that licence ends, unless you did so when you granted it. One exception, for an offer by the month: if `licence-list` shows another licence granted by hand (not a trial) whose last day is more than a month after that licence's last day, do not withdraw the offer, because it could not be written again. Leave it open and send its next invoice on the day after that licence ends, not before. If the licence is for something else, the customer has paid and has nothing for it: call the customer, and grant by hand under the invoice's other name (its `in_...` id when the number is taken, its number when the id is taken) |
| the invoice's Stripe customer is not the organisation's | The organisation's Stripe customer was changed at the very moment of the payment | Look at `Stripe customer:` in `licence-list`. If it is the invoice's customer now, send the message again. If not, follow "A wrong Stripe customer" |
| the organisation has no offer with this id | The id in the invoice's metadata is wrong, or it is the id of another organisation's offer | If the customer's link was corrected, see first whether this invoice has its licence in another organisation. If it has, follow step 7 of "A wrong Stripe customer" and refund nothing. Otherwise find the right offer in `licence-list`. If it is open and has exactly this price, put its id into the invoice's metadata and send the message again (sandbox: whether a paid invoice still takes a change of its metadata). Otherwise grant by hand or refund |
| the offer is withdrawn | An invoice of a withdrawn offer was still open, and was paid | Refund it, or grant by hand when the customer is to have the licence |
| the amount or currency is not the offer's, or the invoice has a credit note | Often a GST rate was added on top, so the total is 10% more; or the invoice was made at another price or in another currency | **Paid too much** (sandbox): Staff give the difference back with a credit note in Stripe, then have Stripe send its "paid" message again. Stripe allows that for 15 days from the day of the payment. The licence then switches on at the right price, from the day the message is sent again. A credit note on a paid invoice cannot be taken back, so staff read the amount twice. If the licence is still refused, or the 15 days are over, staff switch it on by hand. The credit note has to leave exactly the offer's price, with the money returned to the customer as step 2 of "A refund" says. **Paid too little:** call the customer. Then either refund it all and send a right invoice, or, once the customer has paid the rest, grant by hand. The second invoice, for the rest, brings a staff e-mail of its own: expect it, and refund nothing for it. In every other case, refund it. If the credit note is there because staff had refunded the invoice, there is nothing to do |
| Stripe did not take the money by card, and the offer allows no bank transfer | The invoice was marked as paid by hand, but its offer takes cards only; or it was settled, in part or whole, from a credit the customer has with Stripe | Look at the bank statement. If the money came, pay it back and make the credit note, or grant by hand when Michael agrees. If no money came, look first at the customer's credit in Stripe (sandbox): if that paid it, grant by hand. Otherwise find out who marked the invoice (RES-163) |
| the period would end too far ahead: it was paid too early, or twice | The next invoice was paid before the last 7 days of the month or the last 60 days of the year, or two invoices were paid for one period | Refund it. If it was paid too early, send a new invoice in time. Do not send the message of the refunded one again |

**A grant by hand for a paid invoice:** when a payment was refused and is not paid back, or its message was lost.

1. Run `licence-list` and see that no licence has the invoice's number or its `in_...` id.
2. Find the two days. `--from` is the day after the last day of the offer's last licence, or of the offer it follows, or after a trial that still runs, or the offer's own first day when that is later. `--until` is the day before the same date one month or one year later. Example, by the month: `--from 2027-03-10 --until 2027-04-09`. When that first day is today or has passed, or there is none, leave `--from` out: the licence starts now, and `--until` is today's date one month or one year later, as a payment would give. For an open offer that nobody has paid yet, the same `licence-offer` command run again prints both days.
3. Run `licence-grant` (section 7.2) with these days, the offer's plan and screens, `--reason contract`, and the invoice's number as `--request-ref`. When the invoice has no number, or one with a space or another sign that a reference cannot hold, use its `in_...` id. The staff e-mail names both; it says "Invoice number: none" when a reference cannot hold the number. No other grant ever uses an invoice's number or id. If Stripe's message still comes later, it is refused, because the number is taken, and the money buys no second licence.
4. Read the lines that begin with "Open offer". A licence by hand does not move the offer on, so its next payment would start too soon. The lines say what to do: withdraw the offer and write it again with `--from` the day after this licence ends, or leave it open and send its next invoice on the day they name and not before.

**A payment by a customer linked to no organisation** (the staff e-mail "TINNOX CMS paid invoice with no organisation").

1. Open the Stripe customer that the e-mail names in the Stripe Dashboard. Its name, and the organisation's id in its metadata, say whose it is.
2. Run `licence-list` for that organisation and read `Stripe customer:`.
3. If another customer stands there, one of the two is wrong: follow "A wrong Stripe customer".
4. If none stands there, the organisation has no offer yet, so the id on the invoice is wrong. Write the offer with `--stripe-customer`, put its id into the invoice's metadata and send the message again (sandbox), or refund the invoice.
5. If it belongs to no organisation at all, refund it.

**An invoice without an offer id** (the staff e-mail "TINNOX CMS paid Stripe invoice without an offer id").

1. Look at the invoice in the Stripe Dashboard. If it is not for a licence, there is nothing to do.
2. If it is for a licence, find the open offer with exactly this price in `licence-list`, and add its id to the invoice in Stripe: the metadata key `licence_offer_id` (sandbox).
3. Send the invoice's message again. `licence-list` then shows the licence.
4. If Stripe takes no change, or the 15 days are over, grant by hand.

When the invoice's customer is linked to no organisation either, no e-mail goes: only a line in the API's log and the weekly check show it.

**A wrong Stripe customer.**

1. Run `licence-list` and note the customer that is linked now. Look at both customers in the Stripe Dashboard, their names and the organisation ids in their metadata, until you are sure which is right. Do this too before you repeat an older correction: run after a later one, it puts the older customer back.
2. Run `licence-customer --stripe-customer <the right one>` (section 7.2).
3. If it says that the customer is linked to another organisation, nothing was written. The database administrator finds that organisation. That is the block of step 1 of the monthly check (section 7.2), with this statement in place of its last `SELECT`: `SELECT org_id FROM billing_account WHERE stripe_customer_id = '<cus_...>';`. Keep the other four lines of the block. The answer counts only when it prints `tinnox_definer`. Without the line `SET LOCAL ROLE` it is empty whatever the table holds, which looks like "none". Correct that organisation's link first, to its own customer in Stripe, or to one you make for it if it has none. Then do step 2 again.
4. If the two organisations each have the other's customer, every correction is refused. Make a spare, empty customer in Stripe and send it no invoice. Then three runs: link the first organisation to the spare one, the second to its own, and the first to its own.
5. If step 3 or 4 applied, do step 7 first. Never send the message of an invoice that has its licence in the other organisation, although the command says to send it. Then do the two things the command prints. If the right customer has already paid an invoice of an offer, send its message again; after 15 days, grant by hand. Void the open invoices of the wrong customer and send new ones to the right one. Void only an invoice whose `licence_offer_id` is an offer of this organisation, as `licence-list` shows them: the wrong customer may be another organisation's right one.
6. If the answer of the command was lost, run it again with the same request reference: it names the earlier customer and prints both things again. If it says only that nothing changed, the organisation's `org.licence_customer` audit row names the earlier customer (section 1.4, or the activity log).
7. If step 3 or 4 applied, look in Stripe at what the right customer has paid. When `licence-list` of the other organisation shows a licence with the number of one of those invoices, the payment switched on a licence in the wrong place. Put it right by hand:
   - Do not send the invoice's message again: it never moves the licence.
   - In the right organisation, grant by hand under the invoice's number. That the other organisation has the same number as a reference is no obstacle.
   - Only when that licence runs, end the wrong one with `licence-end`: `--void` when it has not started, `--now` otherwise. If the other organisation is a real customer whose screens live on that licence, first see that it has its own.
   - Refund nothing: the customer paid once and has its licence.
   - Write to the customer contact of each organisation whose licences changed.
   - While the link was wrong, a payment of the right customer that was taken in the other organisation, or refused there although the invoice names an offer of that organisation, left the invoice's number, the amount and how it was paid in that organisation's activity log, where its Owners and Admins can read them. The entries of staff's own commands keep the right customer's Stripe id. None of them can be removed. If you find one there, Michael decides whether the customer is told.

**A customer who refuses Stripe.** Make no Stripe customer and no offer. TINNOX sends its own invoice, not through Stripe. When the money is in the bank, run `licence-grant --reason contract` with the order's reference (section 7.2). It is renewed the same way.

**When something changes for a customer who pays through Stripe.** After each new offer, ask for payment as above. A new offer takes nothing over from the old one: give `--bank-transfer` and `--po` again when they still hold.

- **More screens, by the year.** `licence-offer --interval year --adds-screens` for the extra screens, at their own price. Their licence runs beside the other from the day it is paid.
- **More screens, by the month.** One new offer for all the screens, `--follows <old offer id>`. Extra screens needed before it starts: `licence-grant --reason staff_exception` for those screens, until the last day of the running month.
- **Fewer screens.** `licence-offer --follows <old offer id>` with the new number. The same day, tell the customer in writing from which day and how many screens are parked, and that the screens added last are the ones parked unless it disconnects others before that day. Send the new offer's first invoice at least 14 days before the old licence ends: until it is paid, no page and no e-mail says that screens will be parked.
- **A new price, or from month to year or back.** Void the old offer's open invoice, then `licence-offer --follows <old offer id>`. It withdraws the old offer itself. If the old offer was never paid, the command refuses: withdraw it, then write the new one as you wrote the first.
- **An exception before the payment.** `licence-grant --reason staff_exception --until <day>`, and the offer with `--from` the day after. If the offer is already written and has an open invoice, write no second offer: grant the exception, and end it with `licence-end --now` once the payment has come.
- **A trial that still runs.** Without `--from`, the paid licence starts the day after the trial's last day. Once the payment has come, do not end or move the trial: ending it locks the organisation until the licence starts. With `--from <today>` the two run side by side: end the trial after the payment has come, never before it.
- **Staff move the last day of a paid licence** (`licence-end --until`). The customer gets no "renewed" e-mail about it, and after a later day an invoice already sent may be paid too early and be refused. So void its open invoices, write to the customer with the new last day, and send a new invoice in the last 7 days of a month or the last 60 days of a year. Never lengthen a licence paid by the month to 60 days or more: the portal then says 60 days ahead that it ends, and a payment is taken only in the last 7.
- **A licence contact changes or is removed.** When that address also gets the invoices, change the billing e-mail address in Stripe before the next invoice, to another confirmed contact, and ask the customer in writing as for a new customer (step 3). An invoice already issued keeps the old address.
- **A customer leaves.** Void its open invoices in Stripe, then withdraw each of its offers. Otherwise an invoice paid later switches a licence on again. Tell the customer that Stripe keeps the invoices already issued, with the name and the address on them, and that TINNOX cannot remove them there.

**After the database is restored to an earlier moment.** The licences that payments wrote after that moment are gone, and Stripe counts their messages as delivered.

1. Make one list, by time, of every invoice paid since that moment (in the Stripe Dashboard) and every licence command run since then (from the tickets). Go through it from the top, because the order matters: an offer that was withdrawn since then is open again, and a corrected Stripe customer is the old one again.
2. An invoice whose offer is there: send its message again, within 15 days. After that, grant by hand. Two invoices of one offer paid since then are more than three weeks apart, so the older one is past the 15 days: grant by hand for both, the newer one from the day after the first licence ends. Do not send the newer one's message, and refund neither.
3. An invoice whose offer is gone: the offer was written after that moment, and a new one gets another id. Grant by hand with the invoice's number, then write the offer again with `--from` the day after that licence ends.
4. A command: run it again. Leave out a `--from` that has passed, and for a `licence-end` take the licence's new number from `licence-list`. A `licence-offer` whose invoice was paid since then belongs to step 3.
5. A licence written again starts today when its old first day has passed. So make the dated list of invoices anew.
6. A copy of the database that is started for a drill gets none of the `STRIPE_` settings.

**A card payment is disputed.** The customer's bank asks for the money back. Stripe writes to the account, and TINNOX usually has 7 to 21 days to answer. Stripe's message names the day.

1. Stripe's e-mail is forwarded from Michael's mailbox to a second person, whose only task is to reach Michael at once. That person: _to be named by the owner before the first real customer_. Michael alone is in the account.
2. Void the customer's open invoices, and decide whether to answer and whether to end the licence. A dispute ends no licence by itself: `licence-end --now` does (section 7.2).
3. To answer, send only the invoice, the offer, the parts of the e-mails that are about them, and the dates on which the licence ran. Black out every name in the e-mails but that of the person who wrote to TINNOX. No logs, no content, no names of members. Stripe passes the answer on to the card scheme and the customer's bank.
4. Answer once, complete, before the last day. Stripe charges a second fee for an answer that staff write, and gives it back only if TINNOX wins.
5. Stripe's automatic answers stay off.

**Weekly: payments** (the licence checker, for now Michael; from the day the `STRIPE_` settings are set).

1. In the Stripe Dashboard, see that the endpoint for the CMS is still switched on. Stripe's support page says it switches one off after several days of errors. While it is off, Stripe takes every payment and no licence switches on by itself: switch it on again, then send the missed messages again as step 2 says.
2. Look at the messages that failed since the last check. Put the cause right, then send each again, within 15 days. Not one whose payment is refunded, and not one whose invoice is really unpaid: it stays on Stripe's list as failed for up to three days, and needs nothing.
3. List every invoice paid since the last check, with or without an offer id, whoever the customer is. Each has a licence with its number (or its `in_...` id) in `licence-list`, or it was refunded, or you can say what it was for. A refused payment's entry in the activity log names the invoice the same way, but for one whose offer id is of no offer of that organisation: the staff e-mail and the API's log name that one.
4. In the same `licence-list`, read the `WARNING:` lines and the lines on licences that count at once: no command ran at the payment that could have said so.
5. In the environment's log group in CloudWatch Logs, `/tinnox-cms/<environment>`, search the days since the last check for each of these texts, in double quotes:
   - "paid Stripe invoice refused: no licence written"
   - "paid Stripe invoice of no organisation: no licence written"
   - "paid Stripe invoice without an offer id: no licence written"
   - "Stripe invoice not read: Stripe is asked to send its message again". Look whether a later message about the same invoice went through. If the line comes again and again, the key or the way to Stripe is broken: tell whoever does the releases
   - "Stripe invoice not paid when it was read back, after a message that it was: no licence written". The API asked Stripe to send the message again, for three days at most, so the line can come several times for one invoice. Look at the invoice in Stripe: if it is paid and has no licence after that time, send its message again. A void invoice can never be paid, so for one the API told Stripe that all was well and Stripe does not send the message again. Its message said that it was paid, so its payment was taken off it before it was voided, and TINNOX may still hold the money: go on with step 6
   - "Stripe message with an invoice id of an unknown form: not judged". Tell whoever does the releases
6. In the Stripe Dashboard, look at Stripe's own list of payments taken off invoices: the messages `invoice_payment.detached`, which Stripe keeps for 30 days (sandbox). The CMS hears nothing of them (RES-163). What to do stands at the end of "A refund".
7. Look at the dated list: every invoice that was due has gone out.
8. Record the day, who checked, and what was wrong.

**Replacing the Stripe key or a webhook secret.** The values are the parameters `api/STRIPE_SECRET_KEY`, `api/STRIPE_WEBHOOK_SECRET` and `api/STRIPE_WEBHOOK_SECRET_NEXT`, each a SecureString with the key `alias/tinnox-cms-<environment>-secrets`. Enter them in the Systems Manager console and not in a command, so that they are in no shell history. Never send one by e-mail or chat, and never paste one into a ticket. A new value counts from the next release, not from a restart.

*The key.*

1. If the old key got out, delete it in the Stripe Dashboard first, at once. Until step 3 is done the API cannot read an invoice; Stripe then sends its messages again, for three days.
2. Make a new key as section 8.13 says ("The key").
3. Put it into `api/STRIPE_SECRET_KEY` and release.
4. See that it works: send the message of an invoice that has its licence again. Stripe shows it as delivered, nothing changes in `licence-list`, and the log has no line "Stripe invoice not read". If the old key is still there, delete it now.
5. If the old key got out: with it somebody could read TINNOX's invoices, with the names, addresses and e-mail addresses on them. Start the assessment of section 1.5, and tell Stripe (section 1.7).

*The webhook secret, planned.* The API accepts two at a time, so no message is lost.

1. In the Stripe Dashboard, make a new signing secret for the endpoint and let the old one stay valid for some days, 7 at most (sandbox).
2. Put the new one into `api/STRIPE_WEBHOOK_SECRET_NEXT` and release.
3. When the old one is no longer valid, put the new one into `api/STRIPE_WEBHOOK_SECRET`, delete `api/STRIPE_WEBHOOK_SECRET_NEXT` and release.
4. See that a message sent again after each release is shown as delivered in Stripe.

*A webhook secret that got out.*

1. Make a new one and let the old one end at once. Put the new one into `api/STRIPE_WEBHOOK_SECRET`, delete `api/STRIPE_WEBHOOK_SECRET_NEXT` if it is there, and release. Messages that failed until then come again by themselves, for three days. See that it works: send the message of an invoice that has its licence again. Stripe shows it as delivered.
2. Match the paid licences to Stripe as step 5 of the monthly check says (section 7.2). With the secret alone nobody can switch a licence on, because the API reads each invoice back from Stripe with its own key. The match is the proof. Look also for many staff e-mails, or many refusals in one organisation's activity log, about the same invoice: with the secret somebody can make those.

## 8. Migrating and starting the services

Before approving a deployment, the deploy reviewer confirms that full CI passed on the newest commit on `main` that changed any file other than `STATUS.md`. The tip of `main` is often a board-only commit with only a secret scan.

Written 2026-11-23, after step 12 of the poteto pyramid plan (`docs/coding_guide/poteto_pyramid/adoption-plan.md`) and the review fixes after it. Three behaviours an operator meets on a deployment; each is said here once.

- **`npm run db:migrate` also checks the schema, and exits 1 on a database changed outside the migrations.** The runner checks the invariants of `packages/db/src/schema-invariants.ts` after each file and before that file's COMMIT, and once when no file is pending. They cover every schema but PostgreSQL's own: forced row-level security on every table, exactly the one tenant policy on every table `tinnox_app` can use, no trigger outside its ordinary enabled state, no `SECURITY DEFINER` function outside `sec`, nothing owned by `tinnox_app`, and the pinned, `tinnox_app`-only `sec.*` functions. A file that breaks one is rolled back with its history row. With nothing pending, the run changes nothing and stops, so a deploy that runs `db:migrate` before it starts the services stops there until the database is put right. The error names every object and what to do. A problem that is older than the run refuses every pending file too, unless the first pending file repairs it: repair it by hand as the database administrator, or in a migration that is the first one pending (a repair that sorts behind another pending file is never reached), then run again. The application database takes no extension that creates tables or `SECURITY DEFINER` functions (for example PostGIS or `pg_cron`): the runner refuses them in any schema, and no migration can repair an object an extension owns, so the administrator removes the extension from this database (`DROP EXTENSION`). Whether to exempt extension objects is to be decided with the first extension. Not yet tried on a hosted database: none exists.
- **The API and the alert job exit 1 when the database does not answer at start-up.** Before they listen or run, they connect and read the session and role from the catalogue (`assertRuntimeRole` in `packages/db/src/pool.ts`). A database that is down or slower than the pool's 5 second connect timeout gives "could not check its database role" and exit 1, as a wrong role does; before 2026-11-22 (step 12) the API started and reported not ready until the database came back. Start them after PostgreSQL is ready, or run them under a supervisor that restarts them (`apps/api/src/main.ts`). An instance that is already running is unaffected by a later outage: its requests fail and its readiness check reports it.
- **Until `SMTP_HOST` is set, production sends no alert e-mail, and `alerts:once` exits 1 there.** With `SMTP_HOST` set, `loadConfig` refuses any host that is not listed (`apps/api/src/config.ts`, section 4, D23); with it unset, `alerts:once` logs "e-mail alerts are off" (in production with `LICENCE_STAFF_EMAILS` empty, that error too), does not run the alert check, runs the licence notice job close-only (it closes the parked licence notices of screens no longer parked, each with its audit row, and sends nothing), and exits 1, as the API's main loop also runs the licence job without a mailer (`docs/licence-email-phase-design.md` section 4.3). Do not schedule `alerts:once` in production before `SMTP_HOST` and `LICENCE_STAFF_EMAILS` are set there. The API in production with `SMTP_HOST` unset starts and runs without e-mail alerts.

### 8.1 Next release — Poteto contract and deploy checks (2026-12-02)

- **PRA-07 — Preserve drafts and reload editors before Save.** Before release, tell operators to copy any unsaved playlist, schedule, layout or app edits (an app's since 2026-12-24). Once the new portal is live, reload those open tabs, reapply the edits to the current version, then save. Update any external client that PUTs one of them, or PATCHes an app's `content`, to send the `updatedAt` of the version it edited as `expectedUpdatedAt`. An old tab that omits the field gets HTTP 400 until reloaded, even if nobody else has edited the document. If the supplied version differs from the stored one, the API returns HTTP 409 (`stale`). POST is unchanged. The PUT schemas require the field, and `lockAtVersion` checks the supplied version. [playlist.ts:167](../../packages/contracts/src/playlist.ts#L167), [schedule.ts:181](../../packages/contracts/src/schedule.ts#L181), [layout.ts:103](../../packages/contracts/src/layout.ts#L103), [document-version.ts:67–81](../../apps/api/src/document-version.ts#L67-L81).
- **PRA-07a — Reload open tabs before changing working hours, tags or categories (2026-12-25, D24).** In a portal tab opened before this release, saving a screen's working hours gets HTTP 400 until the tab is reloaded, and nothing is changed. Saving the tags of a screen on its Tags tab, the tags of a media file on its details page, or the categories of a Wayfinding app still goes through from such a tab and still replaces the whole set, so it can overwrite a colleague's change until the tab is reloaded. Update any external client that PATCHes a screen's `workingHours` to send the hours it read as `expectedWorkingHours`; while other hours are stored the API answers HTTP 409 (`stale`).
- **PRA-08 — Preflight migration 0016 before stopping the production API.** Before invoking the release that runs 0016, run `npm run db:migrate` against a recent copy of real production data with 0016 pending. Use the same PostgreSQL major version if possible. The migration holds `ACCESS EXCLUSIVE` on `member_invite`, `alert_recipient` and `media` until commit. It scans each table twice, first to find invalid rows and again to validate its new constraint. Lock waits are 5 s for the application pool and 30 s for the migrator. [0016_twin_guards.sql:35–40](../../db/migrations/0016_twin_guards.sql#L35-L40), [pool.ts:71](../../packages/db/src/pool.ts#L71), [migrate.ts:192](../../packages/db/src/migrate.ts#L192).

  If an existing e-mail address or media availability year fails the new checks, 0016 aborts, reports the table and row IDs, and changes nothing. Resolve those rows with their organisation and repeat the preflight on a fresh copy. Record a passing run before cutover. The check before `stop_api` (`check_migrations`) does not try a pending migration, and the release script calls `stop_api` before `run_migrations`, so a failed migration leaves the API down until a release succeeds. [0016_twin_guards.sql:53–68](../../db/migrations/0016_twin_guards.sql#L53-L68), [release.sh:205–209](../../infra/deploy/release.sh#L205-L209), [release.sh:62–69](../../infra/deploy/release.sh#L62-L69).
- **PRA-09 — Check SMTP before start-up.** Until e-mail is switched on in the order of section 8.5, leave `SMTP_HOST` unset in production and in the matching staging configuration. In staging, use `NODE_ENV=production` for both checks because only that mode enforces the host list. Confirm the API starts with alert e-mail off. For one start only, supply `SMTP_HOST=unreviewed.invalid` and a valid `MAIL_FROM`. Confirm the refusal includes `SMTP_HOST is not a reviewed mail host`, then restart with `SMTP_HOST` unset. Keep `alerts:once` unscheduled in production until `SMTP_HOST` and `LICENCE_STAFF_EMAILS` are set there, as set out in [section 8](#8-migrating-and-starting-the-services).

### 8.2 Next release — licences, phase 1 (2026-12-17)

- **Licences before the gate.** The release adds migration 0026 and an API that refuses every change of an organisation with no licence that counts. Every organisation that exists is a try-out, and so read-only, from the moment that API starts until staff grant its licence (section 7.2). The spec's order is: deploy the table and the commands, write a licence for each organisation that exists, then deploy the gate (`docs/licence-phase-1-build-spec.md` section 8); a single release instead needs the grants straight after its migrations, before anyone is told it is live. Production has no customers yet.
- **Reload open portal tabs** (residual EAX-10). The session gains its `licence` field and publish and push gain the rejection code `licence_required`, and the portal reads both answers strictly. A tab built before the release keeps its last session; a fresh load of an old build shows the "newer version" notice or an error, and the first push that answers `licence_required` gets `invalid_response`, until the tab is reloaded. Tell operators to reload every open tab once the release is live.
- **To lift the limits, release forward, never an older commit.** The normal deploy (`infra/deploy/release.sh`) cannot start a commit that lacks a migration this database has: it stops the API, the migration runner refuses the database, and no API runs until a release that has every migration succeeds. A commit that has the check of CMS-325 (`check_migrations` in its own `release.sh`) is refused before the API stops; a commit from before it, which is every commit whose last migration is below 0044, is not. To take a rule out, release a new commit that removes the rule and keeps every migration file. Without the screen limit (slice S7) screens are claimed without being counted, and without the read-only rule (slice S6) a try-out or locked organisation can change anything, for as long as that release serves. The licences stay in their table. The normal deploy stops the API before it starts the new one, so two releases never serve at once. After the release that brings the rule back, run `licence-list` for each organisation and read its `WARNING:` lines (section 7.2).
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

### 8.5 Next release — licence e-mails and the holding screen

`docs/licence-email-phase-design.md`, approved by Michael on 2026-12-18. Built, not yet live.

- **Migration 0035 first.** It adds two tables, `licence_contact` and `licence_notice`, and one function, `sec.licence_contact_by_token_hash`, and alters no existing table. It holds `SHARE ROW EXCLUSIVE` on `organization` and `display` until it commits, so writes to `display` wait for it. An API from before 0035 never reads them, so migrate, then start the new API.
- **Contacts right after it.** Record the licence contacts of every licensed organisation, before the first 09:00 daily list (section 7.4). From this release `licence-grant` for an organisation with no contact is refused unless it names one with `--contact`.
- **`LICENCE_STAFF_EMAILS`.** In production the job sends nothing while it is empty: no notices, so no new holds (`infra/aws/README.md`).
- **Reload open portal tabs, once for the grouped release** (shared decision 13). Three answers the portal reads strictly change: the session (the licence's `holdFrom` and `held`, and for Owners and Admins `contacts` and `notices`), the screen status (`held`, `holdFrom`) and the overview (the held count).
- **Days without a licence do not count towards a parked screen's 30 days** (section 7.4).
- **TINNOX staff are e-mailed after each limited emergency message**, tried once (section 7.4).
- **The switch.** `LICENCE_HOLDS_OFF=true` turns every hold off (section 7.4).
- **No roll-back past this release with the normal deploy.** A release from before it has no file for migration 0035: the migration runner refuses the database after `infra/deploy/release.sh` has stopped the API, and the API stays stopped until a release with the file succeeds. To stop holds, use `LICENCE_HOLDS_OFF` (section 7.4). A later commit that takes the hold out must still accept version 8 ids in the heartbeat. An API that does not know them refuses the report of a held screen before it reads the emergency message, so that screen gets no emergency message until it shows its own content again. The rows stay, so a notice already sent keeps its date, and parked notices are not closed meanwhile: check them afterwards as section 7.4 says. A player showing the holding screen may have its heartbeats refused by the older API until it has taken its publication again (unverified pending runtime).
- **Bring every screen onto this release's player before the first hold.** From this release a player keeps the customer's files while it shows "Screen paused". Once the screen is no longer held, an online player learns it within about 20 seconds. It opens every file once to see that it still plays, downloads only what it does not have, and then shows the customer's content. A screen with many or large videos takes longer. A player from 0.3.0 to 0.11.0 deletes the files when the hold starts and downloads everything again afterwards. A player before 0.3.0 never shows "Screen paused" and keeps its last content. Nothing reloads a running browser player: reload the player page once on every browser screen. Linux players get the player update. A Linux player on a release before 0.10.0 refuses 0.12.0: give it 0.10.0 first. One before 0.8.0 needs 0.8.0 before that. The first hold can start 30 full days after the first "has ended" or parked e-mail, so do it before then.
- **Switch the e-mails on in this order.** Go to the next step only when the one before it has worked; only step 4 may finish later.
  1. **Before any release.** The host is listed (Gates, below); the provider's review, item 4 of section 5, is still open. Until it is finished, only TINNOX's own test site may send, and only to TINNOX's own addresses: no customer's address, and no customer's screen held (RES-114, second condition; no check holds it). The provider has confirmed that our account may write to any address: a new account may be limited to addresses it has checked. The server can reach the host's mail port: `infra/aws/environment.yml` lets out port 587, but a stack has that rule only after it is updated from the template, so update the environment's stack.
  2. **Mail on, notices still off.** Create the parameters `api/SMTP_HOST` (exactly the listed host; leave `api/SMTP_PORT` and `api/SMTP_SECURE` out, because the server lets out port 587 only), `api/SMTP_USER` and `api/SMTP_PASSWORD` (both or neither; the password as a SecureString with the key `alias/tinnox-cms-<environment>-secrets`, never the account's default key) and `api/MAIL_FROM` (the address only). Replies to the licence e-mails go to `api/MAIL_REPLY_TO`, or to `api/MAIL_FROM` without it: that address must be a mailbox that exists and that a person reads. `api/LICENCE_STAFF_EMAILS` must not exist yet: delete it if it does. Neither may the `STRIPE_` settings (section 8.13): with them and no staff list the release is refused, so they come only after step 5. Check all of them twice, then release. With a host that is not listed, no `api/MAIL_FROM`, or a user without a password the release is refused before it stops anything: it prints "TINNOX API configuration is not acceptable:" with a line for each problem, and the running API goes on. A wrong password or port passes that check and shows in step 3. In production no licence notice and no confirmation link can go yet, and the API logs that `LICENCE_STAFF_EMAILS` is empty, which is right for now. From this release customers can add alert addresses, and confirmed ones get screen alerts and emergency e-mails; `PLAYER_UPDATE_ALERT_EMAILS` gets the player update alerts.
  3. **One real test.** In an organisation that TINNOX owns and that has a licence that counts, add an alert address at a mailbox outside TINNOX's domain (portal, Settings, Alerts). The portal says so at once if the mail server refused the e-mail. See the e-mail arrive in that mailbox.
  4. **Players.** Reload every browser screen once while it is online, and look at "Build" in the player's diagnostics overlay: it must say player-web/0.12.0 or later. A reload that gets no answer keeps the old player, and nothing else on the screen says so, so reload again. Check that every Linux player has its update (the point on this release's player). This may finish after step 5, but before the first hold day. The first hold can start 30 full days after the first notice.
  5. **Notices on.** Create `api/LICENCE_STAFF_EMAILS` (addresses separated by commas, no spaces, at most 20) and check it twice: with an entry that is not an e-mail address the release is refused, and the running API goes on. Then release again. The first run sends a confirmation link to every recorded contact. A notice already due goes to a customer at the first run after one of its contacts has confirmed (Gates, below). Read the first run's line in the API log, "licence notice job finished": `refused` is null, `failed` is 0, and `links` is the number of recorded contacts.
- **Gates.** The listed host is `email-smtp.ap-southeast-2.amazonaws.com`. Production sends no e-mail until `api/SMTP_HOST` is set, and holds nothing until `api/LICENCE_STAFF_EMAILS` is set too (RES-114). TINNOX's contact line has its value, `LICENCE_CONTACT_LINE` in `packages/contracts/src/licence.ts`; a guard test, licence-contact-line.test.ts beside it, refuses a placeholder. Replies will be read (Michael, 2026-12-26), so the address they go to must be a mailbox that a person reads. The sender's address and name are raised with the mail provider review (section 5, item 4; item 42). Listing another host in `REVIEWED_SMTP_HOSTS` is a code change and a release. From the first run of the notice job after a release that sends mail through it, with `LICENCE_STAFF_EMAILS` set, every notice already due goes out: for each organisation that has a confirmed contact, the `ended` e-mail if it is already locked, and the `parked` e-mail of each screen already parked if it is active. Their 30 days start then.

### 8.6 Next release — manifest version 8, the base

`docs/portal-v2/schedule-event-dates.md`, agreed by Michael on 2026-12-26. Nothing on a screen changes.

- **Migration 0036 first.** It lets a publication be manifest version 8 and changes no row. It holds `ACCESS EXCLUSIVE` on `publication` until it commits, while it reads each publication once, so players' requests and pages that read one wait for it. An API from before 0036 never writes version 8, so migrate, then start the new API.
- **Reload open portal tabs once.** The session gains `features.manifestV8`, which the portal reads strictly.
- **Reload the browser screens once**, at any time after the release: from then on they read version 8. Until then they play as before. "Build" says 0.12.0 before and after, so it does not show whether a screen was reloaded.
- **The switch** `MANIFEST_V8_ENABLED` stays off (section 7.5).

### 8.7 Next release — first and last day of a schedule event

`docs/portal-v2/schedule-event-dates.md`, step 2. It needs the release of section 8.6 and may be the same one. With the switch off, nobody sees a difference.

- **Migration 0037 first.** It adds two empty columns and two checks to `schedule_event` and changes no row. It holds `ACCESS EXCLUSIVE` on that table until it commits, while it reads each event once, so the schedule pages and pushes wait for it.
- **Reload open portal tabs once.** The answers about schedules have two new fields, which the portal reads strictly, and the API refuses a schedule with events saved by a tab from before the release.
- **No older commit after it.** The migration runner refuses a release without file 0037. Do not go around it: an API that does not know the dates pushes a dated event as one that plays every week, and saving its schedule deletes the dates.
- **The switch.** In production it stays off until version 8 is complete and every line of section 7.5 is done. On the test site it may go on with this release, once the browser screens were reloaded.

### 8.8 Next release — the look of a text app, which completes manifest version 8

CMS-200. It needs the release of section 8.6 and may be the same one. No migration, and no stored row changes. With the switch off nobody sees a difference: every text app is drawn as before, and the editor offers nothing new for an app without a look.

- **Reload every browser screen and every open portal tab once, after this release and before the switch goes on**, also when they were reloaded for section 8.6. A page from before this release refuses a text app with a look as malformed: a screen keeps its old content, and the portal cannot read that app, nor a push plan that names the new reason.
- **Where the switch is already on** (the test site may have it on for the dates, section 8.7), this release offers the look at once. Reload every browser screen and every open portal tab straight after it, before anyone gives a text a size, weight or side.
- **No older commit once a text app has a look.** No migration stops such a release, so check first. An API from before this one cannot read such an app: the whole Apps page of its organisation fails, not only that app, and so does every playlist that holds it, so it cannot be taken out there; a screen whose current publication holds one gets no manifest. Count both, the apps and the screens, as the database's superuser:

  ```sql
  BEGIN;
  SET LOCAL row_security = off;
  SELECT count(*) AS apps FROM app
   WHERE type = 'text' AND settings ?| ARRAY['textSize', 'textWeight', 'textAlign'];
  SELECT count(*) AS screens FROM display_delivery d
    JOIN publication p ON p.id = d.desired_publication_id AND p.org_id = d.org_id
   WHERE p.manifest @? '$.assets[*].content ? (@.type == "text").settings
     ? (exists(@.textSize) || exists(@.textWeight) || exists(@.textAlign))';
  ROLLBACK;
  ```

  Release the older commit only when both are 0. Otherwise set those apps back to Auto, Bold and Centre first, then push every screen that shows one: a screen keeps its last publication until then, also when its app was set back or deleted. The second line makes a role that cannot see every organisation stop with an error instead of answering 0. On RDS that is every role, so there go by the switch: while it was never on with this release, no app has a look.
- **The switch.** In production it stays off until every line of section 7.5 is done.

### 8.9 Next release — the sound of each screen

`docs/sound-on-screens-design.md`, pull request 1. No player receives the setting, so nothing on a screen changes, and the portal has no control for it yet.

- **Migration 0039 first.** It adds two columns with constant defaults and one check to `display`: every screen starts muted at 50. No row is rewritten. It holds `ACCESS EXCLUSIVE` on that table until it commits, while it reads each screen once, so heartbeats and the screen pages wait for it. An API from before 0039 names its columns and keeps working, so migrate, then start the new API.
- **Reload open portal tabs once, first those of the people who send emergency messages.** Every answer about a screen has a new field, which the portal reads strictly. In a tab from before the release no list of screens loads until it is reloaded: the screen pages, the dashboard, the screen picker, and Send emergency message, which then says "The screens are not loaded yet." and sends nothing, also for All screens.
- **No older commit after it.** The migration runner refuses a release without file 0039. The way back is a new commit that keeps the file.

### 8.10 Next release — copied players

`docs/licence-copied-players-design.md`, step 1, approved by Michael on 2026-12-18.

- **Migration 0040 with the API stopped.** It adds eight columns, two checks and a partial index to `display_delivery`, the table every heartbeat writes, and holds `ACCESS EXCLUSIVE` on it until it commits. `infra/deploy/release.sh` stops the API before it migrates, which is right for this one.
- **No roll-back past this release with the normal deploy.** A release from before it has no file for migration 0040: the migration runner refuses the database after `infra/deploy/release.sh` has stopped the API, and the API stays stopped until a release with the file succeeds. An older API started some other way would leave the run columns as they were while it stores its own reports, so do not run one after the new one has written.
- **The API first, then the player.** The normal deploy keeps this order by itself for browser players; only the device release is a later step of its own. The API must take heartbeat version 3 before player-web/0.13.0 is served and before a device release that contains it. A player that meets an older API falls back to version 2 and asks again once an hour.
- **Nothing for a customer to see, and no portal tab to reload.**
- **Bring every screen onto 0.13.0** (player-web/0.13.0 in a browser, player-device/0.13.0 on a Linux player). Copies are seen only when at least one of them runs it (RES-137), so until then silence says nothing. Nothing reloads a running browser player: reload the player page once on every browser screen while it is online, and check "Build" in its diagnostics overlay. Linux players get the player update, one on an older release by the steps in section 8.5.
- **After the release,** read the API log for "copy episodes job": the job runs about once a minute, and logs only when it recorded something or failed. No line is normal, and does not prove that the job runs. What staff do with an episode is in section 7.6.
- **There is no switch.** To take it out, release a new commit that keeps migration 0040 and still clears the run columns when another registration reports; otherwise a screen paired in between would start with the old player's runs once the feature returns. Such an API may refuse heartbeat version 3: the players then report in version 2.

### 8.11 Next release — layouts in schedules

`docs/portal-v2/schedule-layouts.md`. An event of a schedule can show a layout. With the switch off, no screen shows anything new.

- **Migrations 0038 and 0041 first, then start the new API.** 0038 lets a publication be manifest version 9 and changes no row. It holds `ACCESS EXCLUSIVE` on `publication` until it commits, while it reads each publication once, so players' requests and pages that read one wait for it. 0041 lets an event of a schedule name a layout instead of a playlist. It holds `ACCESS EXCLUSIVE` on `schedule_event` and `SHARE ROW EXCLUSIVE` on `layout` until it commits, so reads and saves of schedules and layouts, the push plan, pushes and the delete of a playlist wait for it.
- **Reload open portal tabs once.** The portal reads the API's answers strictly, and the answers about schedules and layouts have new fields. The API refuses a schedule with events saved by a tab from before the release.
- **No older commit after it.** The migration runner refuses a release without files 0038 and 0041, and the API then stays stopped. Do not go around it, and do not start an older API by hand: it reads an event with a layout as no event, so a push sends the schedule without it, and saving the schedule deletes it.
- **Reload the browser screens once**, at any time after the release: from then on they read version 9.
- **Linux screens** read version 9 only after their two releases (section 7.7, line 3).
- **The switch** `MANIFEST_V9_ENABLED` stays off until every line of section 7.7 is done.

### 8.12 Next release — the sound setting in the heartbeat

`docs/sound-on-screens-design.md`, pull request 2. The API takes heartbeat version 4 and answers it with the screen's sound setting. Player 0.14.0 (pull request 5) sends that version and follows the setting; every screen is muted until somebody turns its sound on.

- **Migration 0042 with the API stopped.** It adds one nullable column and one check to `display_delivery`, the table every heartbeat writes, and holds `ACCESS EXCLUSIVE` on it until it commits. No row is rewritten. `infra/deploy/release.sh` stops the API before it migrates, which is right for this one.
- **Reload open portal tabs once**, for the reason and in the order of section 8.9: every status of a screen has a new field, which the portal reads strictly. One reload after this release serves every section that asks for one.
- **The API first, then player 0.14.0.** The normal deploy keeps this order by itself for browser players; only the device release is a later step of its own. A player that meets an older API falls back to version 3, keeps emergency messages, is silent, and asks again once an hour.
- **Bring a screen onto 0.14.0 before its sound is turned on.** Nothing reloads a running browser player: reload the player page once on every browser screen while it is online. An older player stays silent whatever the setting is. On a Linux player the page reports `blocked` until its system image lists `sound-1`, which no image does yet.
- **Before anybody turns sound on at a customer's screen,** add the AAC decoder back to the media worker's `ffprobe` (`apps/media-worker/Dockerfile`): without it a damaged AAC header goes unnoticed.
- **No older commit after it.** The migration runner refuses a release without file 0042. The way back is a new commit that keeps the file.

### 8.13 Next release — licence payments

`docs/licence-stripe-design.md`, version S, approved by Michael on 2026-12-18. Built, not released: there is no Stripe account and no key, and nothing calls Stripe. Without the `STRIPE_` settings the address for Stripe's messages answers like one that does not exist, and a customer without an offer sees no difference. What staff do afterwards: section 7.8.

- **The payment migration first.** It adds the tables `licence_offer` and `billing_account` and lets a licence name the offer and the Stripe invoice it was paid by. No row is rewritten. It holds `ACCESS EXCLUSIVE` on `licence_grant` until it commits, so the API's reads of a licence wait for it. An API from before it names none of this and keeps working, so migrate, then start the new API.
- **Reload open portal tabs once.** The licence summary of the session gains `paidUntil` and `payInvoice`, and the portal reads that answer strictly. A tab from before the release keeps its old words until it is reloaded (residual EAX-10).
- **Update every checkout of the staff tool with the release** (section 7, "Update the checkout first"). An older one takes no turn with payments, so it could work from licences that a payment is changing at that moment (RES-145).
- **No older commit after it.** The migration runner refuses a release without the payment migration's file. The way back is under "Switch payments off", below.
- **The release checks the settings before it stops anything.** With a wrong one it ends with "TINNOX API configuration is not acceptable:", a line for each problem and "Nothing was stopped", and the running API goes on. It refuses the key, the webhook secret or `STRIPE_MODE` without the other two, a key of the other mode than `STRIPE_MODE`, and the `STRIPE_` settings without a mail server and `LICENCE_STAFF_EMAILS`. So on every server, the test site included, they wait until e-mail is on and the staff list is set (section 8.5). The check opens no connection: a wrong database password, a missing certificate file, or a key or webhook secret that Stripe does not know still shows only afterwards.

**Before the first real customer.** Every line, each with the day and who confirmed it.

1. Every place where the code or section 7.8 rests on Stripe's documentation alone was tried in Stripe's test area (design section 12), the steps marked (sandbox) were corrected and the marks taken off. (The builders.)
2. A mail host is listed (RES-114), e-mail is on in the order of section 8.5, and `api/LICENCE_STAFF_EMAILS` is set. (Whoever does the releases.)
3. The privacy statement says what goes to Stripe, and that a licence contact's e-mail address may go there. (Michael, with the lawyer.)
4. The lawyer has given the payment terms and the refund policy, has made the assessment on sending personal details abroad, and has answered the questions of `docs/licence-stripe-data-location-review.md` section 5. (Michael asks.)
5. The accountant has confirmed prices with GST included, TINNOX's ABN on the invoice, and what an invoice of A$1,000 or more has to name. (Michael asks.)
6. Michael has approved the data-location review.
7. Michael has named the second person who gets Stripe's two e-mails with a time limit, on disputes and on new service providers. The forward from his mailbox was tried once in Stripe's test area.
8. Michael has given the bank details for invoices.
9. Michael has approved the words of the staff e-mails about payments and, in section 7.8, the rule on card details, what to do when too much or too little was paid, and the days until a first invoice is due. (Done: Michael, 28 December 2026.)
10. The end of the API's database sessions was tried once on the test site (item 18 of section 5).
11. Everybody who runs a licence command has read the rules of section 7.8 and has updated the checkout.

**The Stripe account** (Michael; in the test area first, then the same for real payments).

1. Two-step sign-in is on, and nobody else is in the account.
2. Only cards are switched on for invoices, in the setting that Stripe's documentation calls "Invoice default payment methods" (sandbox). A bank debit or PayTo would count as a card payment in the CMS, and nobody would see it. Each of the two needs a decision of its own.
3. Saving a card on Stripe's page is set to never.
4. Automatic answers to disputes are off.
5. The default footer of invoices holds no bank details.
6. There is one GST rate, 10%, included in the price.
7. TINNOX is subscribed to Stripe's e-mails about new service providers. They come 30 days ahead, and only to a business that subscribes.
8. The endpoint for the CMS has the portal's address with `/api/billing/stripe-webhook` behind it, the one event `invoice.paid`, and full messages (Stripe calls them "snapshot"). Not "thin" ones: the API cannot read those and refuses them like a wrong signature. Stripe's list of failed messages shows that; the API's log has no error line for it. The endpoint's signing secret goes into `api/STRIPE_WEBHOOK_SECRET`.
9. Which of Stripe's own reminders to a customer are switched on is settled here, and the choice is written into section 7.8.

**The key** (Michael).

1. In the Stripe Dashboard, make a new key with custom permissions. Stripe now calls such a key a "secret key" too.
2. Set every permission to none, but for invoices: read (`invoice_read`). Never take a full-access option.
3. The key starts with `rk_test_` or `rk_live_`. The API refuses one that starts with `sk_`, but it cannot see what an `rk_` key may do. So read the permissions of the finished key back in the Dashboard: invoices, read, and nothing else. Only then does it go into `api/STRIPE_SECRET_KEY`, entered as section 7.8 says ("Replacing the Stripe key or a webhook secret").
4. Bind the key for real payments to the server's address with an access policy (https://docs.stripe.com/keys) (sandbox). The server has one fixed outgoing address: the output `ServerPublicIp` of the stack `tinnox-cms-<environment>`. If that address ever changes, change the policy with it, or the API can read no invoice.

**Switch payments on, in this order.** Go to the next step only when the one before it has worked.

1. Release without the `STRIPE_` settings. Reload the portal and run `licence-list` for one organisation.
2. Do steps 1 to 5 of section 8.5 ("Switch the e-mails on in this order"): the review, e-mail, the test, the players, the staff list.
3. On the test site, set `api/STRIPE_SECRET_KEY`, `api/STRIPE_WEBHOOK_SECRET` and `api/STRIPE_MODE` (`test`), with the values of Stripe's test area. Release.
4. Check there that a payment works, below.
5. In production, when every line of "Before the first real customer" is met: the same three with the values for real payments and `api/STRIPE_MODE` `live`. Release. Never set `live` anywhere else: every server runs in production mode, so the API cannot tell the test site from production.
6. Watch the first real invoice. When it is paid in Stripe, run `licence-list` the same hour. The weekly check of section 7.8 starts that week.

**Check that a payment works** (on the test site, in an organisation of TINNOX with a confirmed licence contact, with an invented customer in Stripe's test area).

1. Write an offer by the month and ask for payment, as section 7.8 says. Pay the invoice on Stripe's page with one of Stripe's test cards. `licence-list` shows the licence with the invoice's number, and the organisation's activity log shows the payment.
2. Send the same message again in Stripe. Nothing changes.
3. Write another offer that allows a bank transfer, for another organisation of TINNOX, and mark its invoice as paid. `licence-list` shows the licence.
4. Pay an invoice whose total is one dollar more than its offer's price. No licence is written, and the staff mailbox gets "TINNOX CMS payment refused".
5. Refund one of the paid invoices and end its licence, as "A refund" in section 7.8 says.

**Switch payments off.**

1. In the Stripe Dashboard, void every open invoice of an offer, but not one whose number a licence has (the rule about voiding in section 7.8). One that is paid while payments are off gives no licence: grant it by hand (section 7.8).
2. Delete all of the `STRIPE_` parameters and release. With only some of them deleted the release is refused. It worked when the message of an invoice that has its licence, sent again in Stripe, is answered with 404.
3. Switch the endpoint off in the Stripe Dashboard. Until then Stripe sends each message again for three days.
4. Go through the dated list. While an offer is open, the portal and the e-mails go on telling its customer to pay an invoice from Stripe, and the staff reminder no longer comes. For each open offer whose licence ends before payments are back: write to the customer, withdraw the offer, send TINNOX's own invoice, and grant by hand when the money is there.

Licences already paid stay and end on their own days. The offers you did not withdraw stay too, and can be paid again once payments are back on.

### 8.14 Next release — more about each playlist in the list

`docs/portal-v2/layout-canvas-editor-plan.md`, section 4.14 (CMS-258), and `docs/portal-v2/stage-a.md` (CMS-257). There is no migration and no new setting, and nothing on a screen changes.

- **Reload open portal tabs once** (residual EAX-10), and ask people to save their work before the release. Every playlist in the list has two new fields, `previewFit` and `displayCount`, which the portal reads strictly. In a tab from before the release the Playlists page, the playlist pickers and the layout editor say that they could not load, until it is reloaded. One reload after this release serves every section that asks for one.

### 8.15 Next release — play totals, zone names and closures

Three migrations that belong between sections 8.4 and 8.5. The runner applies files in the order of their numbers, so a release that has them runs them before 0035. The test site has all three; an environment that does not have them yet gets them with its next release.

- **Migration 0032 while the API is quiet** (`docs/portal-v2/stage-c-playback-report.md` section 5.7). It adds two tables, `play_quarter` and `play_day`, a trigger on `play_record` that keeps them and the function `sec.play_total_purge` that removes old totals, and it fills the tables from the play records already stored. It holds `SHARE ROW EXCLUSIVE` on `play_record` until it commits, and on `organization` and `display` at its end. The time grows with the stored records: seconds for a pilot's, 195 s measured for 40 million. `infra/deploy/release.sh` stops the API before it migrates, so every request to the API fails for that time: the portal's pages, the players' heartbeats, new emergency messages and visitors' maps. A player keeps the records that were not stored and sends them again, unless its page or device restarts first. No setting, and no portal tab to reload.
- **Migration 0033 first, then the new API** (`docs/portal-v2/layout-canvas-editor-plan.md` section 11, question 7). It adds one empty column and two checks to `layout_zone` and changes no row. It holds `ACCESS EXCLUSIVE` on that table until it commits, while it reads each zone once, so the pages of layouts, screens and playlists, and pushes of a screen that has a layout, wait for it if an API is running.
- **Reload open portal tabs once** for 0033 (residual EAX-10). Each zone in an answer about a layout has a new field, `name`, which the portal reads strictly. In a tab from before the release the layouts do not load until it is reloaded, and a save that was stored can look failed. No zone name is lost: a save over a layout that was changed since is refused (409).
- **Migration 0034 first, then the new API** (`docs/wayfinding-plan.md` section 14.42). It lets the API add and end closures of wayfinding maps: two grants to `tinnox_app` on `wayfinding_closure`, and no change to a table or a row. Nothing waits for it. A tab from before the release does not show closures, and it cannot publish a map that has one in force or to come (409) until it is reloaded.
- **No older commit after them.** The migration runner refuses a release without any one of the three files, after `infra/deploy/release.sh` has stopped the API. The way back is a new commit that keeps the files.

### 8.16 Next release — screens go round what is closed

`docs/wayfinding-kiosk-closures-design.md`, step 5 (CMS-168). Player 0.15.0 asks `GET /player/closures` about once a minute while its content holds a map. There is no migration and no new setting.

- **The API that answers first, then player 0.15.0.** The normal deploy keeps this order by itself for browser players: each has the new player from its next reload on. A player that meets an older API gets no answer, and says on every map that it may not know which paths are closed.
- **Reload open portal tabs once** (residual EAX-10), for step 4, which goes out with it or before it. The answer about a map's screens has a new field, `screens`, which the portal reads strictly: a tab from before the release no longer shows which screens have an older map. The portal and the browser player are in one image, so their order needs nothing else.
- **Push the screens that the portal lists with an older map first.** Else they say from their next reload on that they may not know which paths are closed.
- **Browser screens change at that reload.** Every map on them can then carry the line "Some paths are closed for now. Follow the signs." or "This screen may not know which paths are closed. Follow the signs." The second shows after a publish of the map until its screens are pushed.
- **Linux screens** take it with their device release, which waits for step 7 of the design. With it the supervisor keeps the last answer in its memory over a restart of the page (step 6); a restart of the device, or of the supervisor, forgets it.

### 8.17 Next release — deleting a departed customer's data

`docs/customer-deletion-design.md` (CMS-195). The staff command `org-delete` and the file command on the server. Nothing in the portal or on a screen changes, there is no new setting, and nothing is deleted by the release.

- **Migration 0044 first, then the new API.** It adds eight empty columns to `organization`, and the rules that let the published content and the last Owner of a customer go while its deletion runs. It changes no row. It holds `ACCESS EXCLUSIVE` on `organization` until it commits and reads that table once, one row for each customer, and `SHARE ROW EXCLUSIVE` on the three tables of published content, which it does not read. `infra/deploy/release.sh` stops the API before it migrates.
- **No older commit after it.** The migration runner refuses a release without file 0044, and an older API does not pass over a customer that is being deleted. The way back is a new commit that keeps the file.
- **Do not run it on a real customer** until the five conditions at the head of the runbook (`infra/aws/README.md` section 6) are met. The first run on the test site, with an invented customer, is the first run on a server.

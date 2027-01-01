# Deleting a departed customer's data (CMS-195)

Part 1, the design. Decided by Michael on 30 December 2026 (section 1). Checked against the
code through migration 0043. Part 2 built it (section 13; migration 0044): the command and the
file command are tested with invented organisations and have never run on a server. No part of
this note orders a deletion.

A TINNOX person runs one command, `org-delete`, and follows one runbook (section 9). The command
closes the customer first: its map links, sign-ins, screens and invites stop in one transaction.
Then its data is deleted in small steps. After a crash the same command carries on.

**What it cannot do.** It cannot undo a start. It cannot reach copies outside the live database
and the media folder (section 6). It cannot prove that two people really looked. It never says
that the whole deletion is finished: a person records that.

**Settled before this note** ([DEC-55 E and F](decisions-2026-11.md), [deployment
plan](deployment-plan-2026-11-24.md) sections 9.1, 9.3 and 9.4): 90 days locked, a notice, then at
least 90 more days, or sooner on a written request. Staff start it; there is no timer, portal page
or self-service. Publications go. Every audit row stays, and so does the organisation row it needs.
No contract promises deletion yet.

**No real customer is deleted** until five things are done. The lawyer has answered (section 10). A restore
drill has been done with the tool. A restored database can be updated without starting the service
(the separate card of decision 14). Michael has named the place of the register (decision 15), and
has looked at the limits again (decision 16). Building does not wait for any of them.

## 1. What Michael decided

Michael answered "Yes, agreed" to all sixteen recommendations on 30 December 2026. The third
column is what he agreed to give up, with its cost.

| # | Decided | The other choice, and what it costs |
| --- | --- | --- |
| 1 | **Two different TINNOX people** start a deletion. One is enough to record a notice or to resume | One person: faster now; later one mistake or misused login loses a customer for good |
| 2 | **Staff send the notice and record it with the command.** The database keeps the date and the second 90 days run from the recording. It can be withdrawn. A deletion can be cancelled until the start, never after | A date typed at the start: less to build; later a typing mistake shortens the wait and nothing notices |
| 3 | **Early deletion:** an active Owner asks in writing, and staff check it through a second channel. It skips both waits and the notice, nothing else. Staff end any licence first; a refund is Michael's decision | Also other contacts: easier now; later a wrong person can end a customer |
| 4 | **A customer that only tried the product:** the first 90 days run from the last sign-in, or from its creation when nobody signed in. Then the notice and 90 more days | Written request only: nothing to build; an abandoned try-out, with its people's names, stays for ever |
| 5 | **When no address works, nothing counts as notice** until the lawyer names another proof. The data stays | Name a proof now: a deletion that cannot be undone, on a proof nobody has confirmed |
| 6 | **Before the start staff confirm** no dispute, legal hold, open invoice or payment on its way. Late money is settled by hand. A returning customer starts empty, under a new id | Let the tool read Stripe: it would need access it does not have. Reopen the old id: needs a second tool, for data that is gone |
| 7 | **No export tool in this card.** Staff ask the customer about a copy and record the answer. An export gets its own card when a customer first needs one | Build it now: weeks before any deletion tool exists |
| 8 | **All member records go, and the name becomes "Deleted organisation".** Licence and offer records stay until the lawyer has answered | Delete licence records now: simpler, cannot be undone. Keep names: they stay in the database and in each new backup |
| 9 | **Staff disable the sign-in accounts** before the member records go. Deleting the accounts waits for the lawyer | Leave them: people's e-mail addresses stay in Cognito, with nothing that points to them |
| 10 | **Each final or hand-made snapshot gets a delete-by date and a named person.** None is deleted for one customer alone | Delete them all at once: every customer may lose its last way back |
| 11 | **No pause for other customers.** If the build's race test finds anything left behind, one short API restart is the fallback | A full pause: no sign-in, phone map or emergency message for anyone, and false "screen offline" e-mails after 30 minutes |
| 12 | **Staff run one fixed command on the server for the files.** The two database rules open for that one customer only (section 5) | A new AWS remote command: no result passed by hand, but a new command that starts as root, a stack update and more work |
| 13 | **Screens:** the customer is asked to switch them off first, and staff list any not seen since the start | Wait for every screen: one lost screen blocks the deletion for ever |
| 14 | **After a restore two people may repeat a recorded deletion** without new waits, and the service stays closed until that is done. This card lets the tool reach a restored database. Updating such a database without starting the service is a card of its own, due before the first real deletion | A new notice: the customer is back for at least 90 days, and staff are pushed towards hand-written SQL |
| 15 | **A register of deletions outside AWS and GitHub**, in a restricted document that at least two people can open. The tool says only "database done"; a person records the whole deletion as finished. **Still to be named by Michael before the first real deletion:** the place | A list inside AWS: simpler, but lost or rolled back together with it |
| 16 | **Michael owns the limits of section 11** and looks at them again by 15 March 2027, or before the first use if that is earlier | Refuse one: more has to be built first |

**Not asked separately; it follows from decisions 6 and 8.** Two more records go. `billing_account`, the
link to the customer in Stripe, goes because a late payment must find nobody. `licence_notice`, the
list of licence e-mails sent, goes because its rows can point at screens. The kept audit rows still
show both. Staff write the Stripe customer id in the register first.

## 2. The command

It runs from CloudShell through `infra/aws/provision.sh`, like the other staff tools, and connects
with `connectMigrator`. It has no bulk mode, no search by name and no force option.

`org-delete <mode> --org <id> [--request-ref DEL-<n>] [--executed-by <code>] [--approved-by <code>]`,
with the mode's own arguments from the table.

| Mode | What it does |
| --- | --- |
| `plan` | The dry run. Read only. Shows the state, the dates, the earliest day, what blocks the start, the counts per table, the open offers, the screens with their last report, and the kept tables. The files are not visible from here, and it says so |
| `notice` | Records that the notice was sent: case, database time and the start of the clock it covers. The same case for the same clock keeps the first time |
| `withdraw-notice --reason bounced\|objected\|sent-in-error\|overtaken` | Clears the recorded notice. "Overtaken": a new licence, or for a try-out a new sign-in, has ended its clock. Refused once the deletion has started |
| `start --basis notice\|written_request\|restore` | Closes the customer (section 4, step 2). `restore` also needs `--started-on <time from the register>` and is for a restored copy only (section 9) |
| `accounts` | Prints the sign-in id of every member, removed ones too, on the operator's own terminal and nowhere else. Works only after the start |
| `run` | Carries on from the first step not done, until it prints its last line. Takes the server's line with `--files-result`, and `--accounts-handled <n>` |

`--executed-by` and `--approved-by` are short staff codes, `--request-ref` is the case number. The
exact name is typed at a prompt, never as an argument, so it stays out of the shell's history. A
wrong name and an unknown id get one answer. Once the name has been replaced, the id and the case
are enough, and only to read the result or to finish a restore.

**The clock.** Full 24-hour periods on the database's clock. The state comes from `licenceStateOf`
(`packages/domain/src/licence.ts`), which stores nothing.

- *Locked:* the first 90 days run from the end of the latest licence that had started.
- *Try-out* (no licence ever started): they run from the newest `auth.login` audit row with result
  `success` in that organisation, or from `organization.created_at` when there is none. No new
  column is needed: each sign-in writes that row (`apps/api/src/routes/auth.ts`).
- The notice is recorded after those 90 days, and the start comes at least 90 days after that. A
  notice recorded on day 110 makes day 200 the earliest start.
- A notice holds for one clock. A new licence ends it; for a try-out, so does a new sign-in.
- The licence e-mails in `licence_notice` are about playback and do not start this clock
  (`db/migrations/0035_licence_notices.sql`).

**What is refused, with nothing changed.** x: refused. "shown": the plan prints it.

| Case | plan | notice | start | run |
| --- | --- | --- | --- | --- |
| The login is not `tinnox_migrator` | x | x | x | x |
| Id and name do not match | x | x | x | x, until the name is replaced |
| A table nobody decided about, or a schema version the tool does not know | x | x | x | x |
| No case number, or not `DEL-` and digits; no staff code | - | x | x | x |
| No second person, or the same one | - | - | x | - |
| A licence that runs now or starts later | shown | x | x | - |
| Under 90 days on the clock | shown | x | basis `notice` | - |
| No notice, one for another clock or case, or under 90 days old | shown | - | basis `notice` | - |
| Another notice is still recorded, for another case or clock: withdraw it first | shown | x | - | - |
| An offer that is not withdrawn, paid or not: withdraw it with `licence-offer-withdraw`, which leaves paid licences as they are | shown | - | x | - |
| `--started-on` in the future, or not later than this customer's newest audit row. Rows `org.licence_end` and `org.licence_offer_withdraw` whose `requestRef` is this case do not count: staff write them on the restored copy just before the start | - | - | basis `restore` | - |
| Media still being checked | shown | - | x; basis `restore` marks it failed instead (section 4) | - |
| Another case has started | shown | x | x | x |
| Already finished | shown | x | x | prints the result again |
| No fitting result from the server; for the end, one taken after the last deletion step (section 8) | - | - | - | before the purge, and before the end |
| Accounts not confirmed, or another number than there are member rows | - | - | - | before the members |
| Rows left in a table marked "deleted" | - | - | - | before the end; it names the tables |

`withdraw-notice` and `accounts` have the checks on login, target, case and staff code. The database
does not know of a dispute, a hold or an open invoice. `start` asks for each of them and records
the yes. It then shows the environment, which `infra/aws/provision.sh` passes to it, the database
host, the counts and the words "this cannot be undone", and the
operator types the id again.

**The last line** is `DATABASE DONE for <id>. The whole deletion is not finished.` Under it stand the
time the media folder was last found absent and the open places of section 6. The case owner records
the finish in the register, with the date and a second name, once every place is closed or marked
"cannot be removed". The earliest day is when the last automatic backup, nightly disk snapshot and
server log that hold the customer are gone. Nobody tells the customer "finished" before that.
Nothing in the CMS says it: the audit event `org.deleted` means the database and the media folder.

## 3. What a closed customer looks like

**On the day.** On the ordinary route the customer has been locked for at least 180 days, so most
of its connected screens already show "Screen paused".

| Where | After the start | Until |
| --- | --- | --- |
| A screen that is online | At its next answered call (heartbeats are at most 60 seconds apart) it gets 401. It stops, deletes its credential and stored media, and shows "This player was unregistered" with the screen's name and a reset button (`apps/player-web/src/ui/screens.ts`) | Somebody resets it or switches it off. After a reset it shows a pairing code |
| A screen that is offline, or a copied one | It keeps playing what it stored, also after a restart, with no time limit. TINNOX cannot reach it. A Linux player's stored media is not encrypted (RES-104) | It is online again (then as above), or it is reset or returned |
| A web page on a screen | It is loaded from its own site, so it stops when the player stops | As above |
| A printed map code | "This link does not open a map", as for a code that never existed | For good |
| A map already open on a phone | The map | The page is loaded again |
| A signed media address | 401, and 403 once it has expired | For good. Bytes already fetched stay |
| The portal | The person is signed out and cannot sign in | For good |

These were read in the code, not tried.

**The kept row.** `organization` has five columns today: `id`, `name`, `created_at`,
`web_pages_enabled` and `wayfinding_enabled`. The new columns of section 5 mark it as closed.

| Who meets the row | What happens |
| --- | --- |
| Alerts, licence notices and copied players (`apps/api/src/alerts.ts`, `apps/api/src/licence-notices.ts`, `apps/api/src/copy-episodes.ts`): each lists every organisation | They skip a row whose deletion has started |
| The media pipeline | It does **not** skip it: it finishes or refuses the rows in processing. The start is refused while there are any, except on basis `restore` (section 4) |
| The hourly purges | They work by age. No change |
| Licence, offer and billing commands; people, invites and owner recovery | They refuse: "this organisation is deleted or being deleted". Checked after the licence or membership lock they already take |
| `licence-contact`, `org-feature set`, `display-assign`, `display-pin`, `display-unpin` | They refuse as well. `licence-contact` already locks the organisation row `FOR NO KEY UPDATE` (`replaceContacts` in `scripts/lib/provision.ts`) and checks after that. The other four do not lock it before they decide today. They must take it first, before any other row, and then check |
| `licence-list` | It takes one organisation id. For a closed one it first says that the organisation is deleted or being deleted, then prints the kept licences and offers. It writes nothing |
| The development seed | Refuses it |
| A late payment | It finds no `billing_account` and switches nothing on (`apps/api/src/routes/stripe-webhook.ts`). When the invoice names an offer, staff get an e-mail. When it names none there is only a log line, which the weekly check of payments finds (operations checklist, section 7.8). They settle it by hand. An invoice paid outside our knowledge stays a limit (RES-164) |
| A former member | No member row, so the sign-in is refused. The same account may later join another customer, once staff have enabled it again |

One helper does the check, and a test runs every staff command against a closed organisation. A
command without a case fails that test.

## 4. The steps

| Step | Transaction | Locks, in this order | Audit rows, in the same transaction | After a crash right after it | A second run |
| --- | --- | --- | --- | --- | --- |
| 0. Register entry | By hand | - | - | An intention; nothing changed | Carries on |
| 1. Notice, or its withdrawal | One | Licence turn, organisation row | `org.deletion_notice` or `org.deletion_notice_withdrawn` | A working customer | Keeps the first time; a withdrawal finds nothing to do |
| 2. **Start** | One | Licence turn, membership lock, organisation row, members, registrations, then the rest | `org.deletion_started`, and one `org.deletion_step` per kind of change | Maps closed, nobody signed in, every screen refused, no invite, no open offer, no payment link. All content still there | Sees the case and goes on. It never judges the dates again |
| 3. The remaining access rows: `pairing_session`, `alert_recipient` | One | Organisation row, then the rows | `org.deletion_step` | As above | Takes what is left |
| 4. Files, on the server | None: a disk cannot join a transaction | - | None yet | Some or all files gone; the database says "files due" | Runs again; an absent folder is the goal |
| 5. Files recorded | One | Organisation row | `org.deletion_files` | Files gone, all rows there | Goes on |
| 6. Plays, in rounds | One per round | Organisation row, the round's rows | `org.deletion_step` with the count | Fewer plays | Takes what is left |
| 6b. `VACUUM` and `ANALYZE` of the play tables | None: `VACUUM` cannot run in one | Neither blocks reads or writes | None: no data changes | Plays gone | Runs again |
| 7. The other groups of section 7, in order | One per group or round | Organisation row, the rows | `org.deletion_step` with the count | Later groups still there | Takes what is left |
| 8. Accounts, then members | One | Licence turn, membership lock, organisation row, the rows | `org.deletion_step`, with the count of accounts staff confirmed | Only kept rows, no end mark | Counts again |
| 9. Files again, on the server | None | - | - | As above | Runs again |
| 10. End | One | Organisation row | `org.deleted` | Done | Prints the result, writes nothing |

**Audit** (AGENTS.md section 3). Each transaction writes the row for its own change and commits with
it. No row speaks for another transaction's change. A round that finds nothing writes none. The
rows hold the case, the staff codes, the basis, times, the step and counts: no name, address, free
text or path. A large customer leaves about 20 small rows per million plays, for good.

**The start in detail.** At `READ COMMITTED`: `takeLicenceTurn`, then `lockOrgMembership`, then the
organisation row `FOR NO KEY UPDATE`, as `scripts/lib/provision.ts` takes it. Never `FOR UPDATE`: that
would block each insert that refers to the organisation, audit rows included. Then the command
reads name, case, notice, licences and clock again, with the database's time after the wait, and
decides. It marks the start, switches both features off, marks every active member removed, revokes
every live registration with the existing reason `operator`, and deletes `session`,
`pairing_claim_failure`, `member_invite`, `licence_contact` and `billing_account`. Last it counts the
media rows in processing. If there is one, everything rolls back. On basis `restore` the API is stopped
and nothing would ever finish them. There the start sets them to `failed` with the existing error
code `inspection_failed`, in the same transaction, with an `org.deletion_step` row for the count.

A payment that commits first blocks the start, because it adds a licence. A payment that comes
second finds no `billing_account` (`db/migrations/0043_licence_payment.sql`).

**Why no pause is needed.** Once the start has committed, the doors are closed by the checks that
exist. Each change by a member reads the member again in its own transaction
(`apps/api/src/auth/permissions.ts`). An upload also needs an active licence, and a start is refused
when there is one. Players and pairing need a live registration or a live member. The order in the
start matters: a running upload or pairing holds its member row, so it commits before the later
statements look, or it is refused. The step for the last access rows is separate because two public
routes lock those rows before the member row. A deadlock or a lock timeout rolls the step back;
run it again. What a refused upload leaves in the shared folders is removed by the hourly clean-up.
The build must prove this with an upload, a file check and a pairing that race the start. If
anything is left behind, the fallback is one API restart after the start, as in a release.

## 5. The two rules, and the migration

Two database rules refuse any deletion today, for the table owner too. Published content can never be
changed or deleted (`reject_change` on `publication`, `publication_asset` and
`publication_map_asset`). An organisation always keeps an active Owner (`membership_guard`).

**Published content**

| Way | Locks | Risk to other customers | What the rule says afterwards |
| --- | --- | --- | --- |
| **A, decided.** A trigger function of its own lets a DELETE through for this login, this organisation, this case and this step | `SHARE ROW EXCLUSIVE` on the three tables, once, in the migration. At run time only the rows | None: it reads the deleted row's own organisation | Never changed. Deleted only while its organisation is being deleted |
| B. The rule refuses only UPDATE | The same | Any staff command could delete any customer's publications by mistake | Never changed; staff may delete |
| C. Drop and make the triggers again in each deletion | `ACCESS EXCLUSIVE` on the three tables each time | Everybody's publishing waits | Ruled out by the task |

**The last active Owner**

| Way | Locks | Risk to other customers | What the rule says afterwards |
| --- | --- | --- | --- |
| **A, decided.** One more branch in `membership_guard`, for the start only | None on the table, in the migration | None: it reads the row's own organisation | At least one active Owner, except in an organisation whose deletion starts in this same transaction |
| B. Leave the rule alone and keep one emptied member record | None | None | Unchanged, but each deleted customer keeps an "active Owner" who is nobody, and the account could sign in until its id is overwritten |

**What the exceptions check.** Session user and current user are `tinnox_migrator`. The row, the
transaction's organisation, the case and the step agree with the started, unfinished organisation
row. `tinnox_app` can copy a setting, so a setting proves nothing: the marker in `organization` does,
and the app may only read that table. An ordinary staff command on a closed organisation gets no
exception, because it does not set the step.

- The trigger names, the message `<operation> on table <table> is not allowed: rows are immutable` and
  SQLSTATE 23001 stay the same. `scripts/backup-restore-check.sh` reads the message and the name
  `publication_immutable`, for `publication` only. The new tests hold the code and the other two
  tables.
- `reject_change` and the three TRUNCATE triggers are not touched. `reject_change` also guards
  `audit_event`. No step of this tool changes an audit row.
- `membership_guard` also runs as `tinnox_app`, which may not execute the new helper. So the helper is
  called only inside an `IF` on the session user, and the app still gets 23001 with the constraint
  `membership_last_owner`.
- No new role, grant, policy or `sec.*` function: a `sec.*` function must be executable by the app
  (`packages/db/src/schema-invariants.ts`), so one that deletes would hand that power to the API.

**Proposed text**, one migration with the next free number. This text ran on PostgreSQL 17.12 after migrations 0001 to
0043, as `tinnox_migrator` (section 12). The migration runner and its checks have not seen it. The 90-day
waits are not in the database: the command checks them. A recorded notice is never rewritten: staff
withdraw it and record a new one, also after a renewal has ended it. The command sets
`tinnox.deletion_ref` and `tinnox.deletion_step` with `SET LOCAL` only, because a setting left on the
session would stay in force for the next transaction.

```sql
-- 0044: the record of a customer's deletion on its organisation row, and the two exceptions the
-- deletion tool needs (docs/customer-deletion-design.md, section 5): publications of a started
-- organisation may be deleted in their step, and the start may remove its last active Owner.
--
-- Locks: organization, ACCESS EXCLUSIVE to commit: nullable columns, no rewrite; the CHECKs scan one row per customer.
-- Locks: publication, SHARE ROW EXCLUSIVE to commit, to replace a row trigger: publishing waits, reads do not; no scan, no rewrite.
-- Locks: publication_asset, SHARE ROW EXCLUSIVE to commit, for the same reason; no scan, no rewrite.
-- Locks: publication_map_asset, SHARE ROW EXCLUSIVE to commit, for the same reason; no scan, no rewrite.
-- membership: no table lock; only the body of membership_guard is replaced.

-- ------------------------------------------------------------ 1. the record

ALTER TABLE public.organization
  ADD COLUMN deletion_notice_ref     text,
  ADD COLUMN deletion_notice_at      timestamptz,
  -- The start of the lock, or of the try-out clock, that the notice covered.
  ADD COLUMN deletion_notice_lock_at timestamptz,
  ADD COLUMN deletion_ref            text,
  ADD COLUMN deletion_basis          text,
  ADD COLUMN deletion_started_at     timestamptz,
  ADD COLUMN deletion_files_at       timestamptz,
  ADD COLUMN deletion_done_at        timestamptz,
  ADD CONSTRAINT organization_deletion_notice_ref_format CHECK (deletion_notice_ref ~ '^DEL-[0-9]{1,9}$'),
  ADD CONSTRAINT organization_deletion_ref_format CHECK (deletion_ref ~ '^DEL-[0-9]{1,9}$'),
  ADD CONSTRAINT organization_deletion_basis_known
    CHECK (deletion_basis IN ('notice', 'written_request', 'restore')),
  -- num_nonnulls and IS NULL are never NULL, so no half-filled row passes (0008).
  ADD CONSTRAINT organization_deletion_notice CHECK (
    num_nonnulls(deletion_notice_ref, deletion_notice_at, deletion_notice_lock_at) IN (0, 3)
    AND (deletion_notice_at IS NULL OR deletion_notice_lock_at <= deletion_notice_at)),
  ADD CONSTRAINT organization_deletion_start CHECK (
    num_nonnulls(deletion_ref, deletion_basis, deletion_started_at) IN (0, 3)),
  -- A start on the notice route names the case of the recorded notice.
  ADD CONSTRAINT organization_deletion_notice_route CHECK (
    deletion_basis IS DISTINCT FROM 'notice'
    OR (deletion_notice_ref IS NOT DISTINCT FROM deletion_ref AND deletion_notice_ref IS NOT NULL
        AND deletion_notice_at <= deletion_started_at)),
  ADD CONSTRAINT organization_deletion_order CHECK (
    (deletion_files_at IS NULL
     OR (deletion_started_at IS NOT NULL AND deletion_files_at >= deletion_started_at))
    AND (deletion_done_at IS NULL
     OR (deletion_files_at IS NOT NULL AND deletion_done_at >= deletion_files_at))),
  ADD CONSTRAINT organization_deletion_closed CHECK (
    deletion_started_at IS NULL OR (NOT wayfinding_enabled AND NOT web_pages_enabled));

-- ------------------------------------------------- 2. the record only goes forward

CREATE FUNCTION public.organization_deletion_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  allowed public.organization;
BEGIN
  IF OLD.deletion_done_at IS NOT NULL THEN
    RAISE EXCEPTION 'a deleted organisation cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
  END IF;

  IF OLD.deletion_started_at IS NOT NULL THEN
    -- The one row this update may leave: the old one with its next step, and nothing else. A
    -- column added to this table later is closed here too.
    allowed := OLD;
    IF OLD.deletion_files_at IS NULL THEN
      allowed.deletion_files_at := NEW.deletion_files_at;
    ELSIF NEW.deletion_done_at IS NOT NULL THEN
      allowed.deletion_done_at := NEW.deletion_done_at;
      IF NEW.name = 'Deleted organisation' THEN
        allowed.name := NEW.name;
      END IF;
    END IF;
    IF NEW IS DISTINCT FROM allowed THEN
      RAISE EXCEPTION 'a started deletion only goes forward, one step at a time'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
    END IF;
    RETURN NEW;
  END IF;

  -- Not started. A start is one step, and it leaves a recorded notice as it is.
  IF NEW.deletion_started_at IS NOT NULL
     AND (num_nonnulls(NEW.deletion_files_at, NEW.deletion_done_at) > 0
          OR (NEW.deletion_notice_ref, NEW.deletion_notice_at, NEW.deletion_notice_lock_at)
             IS DISTINCT FROM
             (OLD.deletion_notice_ref, OLD.deletion_notice_at, OLD.deletion_notice_lock_at)) THEN
    RAISE EXCEPTION 'a deletion starts with the notice as recorded and no later step'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
  END IF;

  -- A recorded notice is withdrawn (all three cleared) or left alone, never rewritten.
  IF OLD.deletion_notice_ref IS NOT NULL AND NEW.deletion_notice_ref IS NOT NULL
     AND (NEW.deletion_notice_ref, NEW.deletion_notice_at, NEW.deletion_notice_lock_at)
         IS DISTINCT FROM
         (OLD.deletion_notice_ref, OLD.deletion_notice_at, OLD.deletion_notice_lock_at) THEN
    RAISE EXCEPTION 'a recorded deletion notice is withdrawn, not changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.organization_deletion_guard() FROM PUBLIC;

CREATE TRIGGER organization_deletion_guard BEFORE UPDATE ON public.organization
  FOR EACH ROW EXECUTE FUNCTION public.organization_deletion_guard();

-- --------------------------------------------- 3. is this row's organisation at this step

-- True only for the login tinnox_migrator, in a transaction of that organisation which names its
-- case and its step (SET LOCAL). The settings prove nothing by themselves: the row must agree.
CREATE FUNCTION public.org_deletion_at(p_org uuid, p_step text) RETURNS boolean
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT session_user = 'tinnox_migrator' AND current_user = 'tinnox_migrator'
    AND p_step IN ('start', 'publications')
    AND public.app_org_id() IS NOT DISTINCT FROM p_org
    AND current_setting('tinnox.deletion_step', true) IS NOT DISTINCT FROM p_step
    AND EXISTS (
      SELECT 1 FROM public.organization o
      WHERE o.id = p_org
        AND o.deletion_done_at IS NULL
        AND o.deletion_ref = current_setting('tinnox.deletion_ref', true)
        AND CASE p_step
              WHEN 'start' THEN o.deletion_files_at IS NULL
                AND o.deletion_started_at = transaction_timestamp()
              ELSE o.deletion_files_at IS NOT NULL
            END)
$$;
REVOKE ALL ON FUNCTION public.org_deletion_at(uuid, text) FROM PUBLIC;

-- ------------------------------------------------------------- 4. publications

CREATE FUNCTION public.publication_reject_change() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  -- Two IFs: tinnox_app may not execute org_deletion_at, and gets the refusal below.
  IF TG_OP = 'DELETE' AND session_user = 'tinnox_migrator' THEN
    IF public.org_deletion_at(OLD.org_id, 'publications') THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% on table % is not allowed: rows are immutable', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;
REVOKE ALL ON FUNCTION public.publication_reject_change() FROM PUBLIC;

-- The names stay, and so do reject_change and the three TRUNCATE triggers.
CREATE OR REPLACE TRIGGER publication_immutable BEFORE UPDATE OR DELETE ON public.publication
  FOR EACH ROW EXECUTE FUNCTION public.publication_reject_change();
CREATE OR REPLACE TRIGGER publication_asset_immutable BEFORE UPDATE OR DELETE ON public.publication_asset
  FOR EACH ROW EXECUTE FUNCTION public.publication_reject_change();
CREATE OR REPLACE TRIGGER publication_map_asset_immutable BEFORE UPDATE OR DELETE ON public.publication_map_asset
  FOR EACH ROW EXECUTE FUNCTION public.publication_reject_change();

-- ------------------------------------------------------------- 5. the last Owner

-- As in 0013, with one exception inside 'IF others = 0'.
CREATE OR REPLACE FUNCTION public.membership_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  others integer;
BEGIN
  -- Fails closed outside the row's organisation, for every role and whether or not
  -- row-level security applies (a script without app.org_id, a superuser, FORCE lifted).
  IF public.app_org_id() IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'a membership is changed only inside its own organisation'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- A removal is final: removed_at and removed_by are set once and never changed or cleared,
  -- and a removed member's role stays as it was. Only TINNOX's provisioning scripts, logged in
  -- as tinnox_migrator, reactivate a removed member (see the file header).
  IF TG_OP = 'UPDATE' AND OLD.removed_at IS NOT NULL AND session_user <> 'tinnox_migrator'
     AND (NEW.removed_at IS DISTINCT FROM OLD.removed_at
          OR NEW.removed_by IS DISTINCT FROM OLD.removed_by
          OR NEW.role IS DISTINCT FROM OLD.role) THEN
    RAISE EXCEPTION 'a removed member cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'membership_removed_final';
  END IF;

  -- An organisation always keeps an active Owner. One check at a time per organisation (the
  -- lock the API and the scripts also take first); at READ COMMITTED each count takes a fresh
  -- snapshot, so the second of two concurrent demotions sees the first one's commit. Under
  -- REPEATABLE READ both would count the other as active, so any other level is refused.
  -- Rows changed earlier by the same statement are visible here, so a multi-row demotion
  -- fails on its last owner.
  IF OLD.role = 'owner' AND OLD.removed_at IS NULL
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL) THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'membership changes run at READ COMMITTED'
        USING ERRCODE = 'invalid_transaction_state';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('tinnox.membership:' || OLD.org_id::text, 0));
    SELECT count(*) INTO others
    FROM public.membership m
    WHERE m.org_id = OLD.org_id AND m.id <> OLD.id AND m.role = 'owner' AND m.removed_at IS NULL;
    IF others = 0 THEN
      -- The start of a deletion removes every active member, the last Owner too. Nested IFs:
      -- tinnox_app may not execute org_deletion_at, and gets the refusal below.
      IF TG_OP = 'UPDATE' AND session_user = 'tinnox_migrator' THEN
        IF NEW.role = OLD.role AND NEW.removed_at = transaction_timestamp()
           AND public.org_deletion_at(OLD.org_id, 'start') THEN
          RETURN NEW;
        END IF;
      END IF;
      RAISE EXCEPTION 'an organisation keeps at least one active owner'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'membership_last_owner';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
```

**How the tool reads and writes.** `changePreOrg` with `asDefiner` finds the row by id and exact name
and returns its own id as `org_id`; the later steps use `changeOrgAsMigrator` with it. There is no
cast and no `newOrgId`. `plan` runs in `changePreOrg`, as `licence-list` does, and returns
`unaudited('nothing_changed')`. `readOrg` cannot be used, because `asDefiner` does not take its handle.
The first statement after `enterOrg` is `SELECT set_config('transaction_read_only', 'on', true)`, so
PostgreSQL refuses each write after it. `session`, `pairing_session`,
`pairing_claim_failure` and `login_state` have forced row security and no policy, so the migrator
sees no rows there and its count of 0 proves nothing. For the first three the tool uses `asDefiner`,
whose role already holds the rights, limited to this organisation (for claim failures, to its
members). Claim failures are counted before the members go: afterwards nothing links them.

`VACUUM` cannot run on a transaction handle. So step 6b sends two fixed statements on the pool of
`connectMigrator`, one `VACUUM` and one `ANALYZE`, each naming `public.play_record`, `public.play_batch`,
`public.play_quarter` and `public.play_day`. `QUERY_OFF_TRANSACTION` in `eslint.config.js` is empty today. It
gets one entry, for this file and exactly these two statements, with the reason.

## 6. Places outside the database

| Place | Who removes it | When | What cannot be removed |
| --- | --- | --- | --- |
| Media files, thumbnails and document pages: `objects/<org id>` | Staff, with the file command (section 8) | After the start, checked again at the end | Old blocks on the disk until they are written over |
| Uploads in progress: `.tmp`, the job inbox and outbox | The API's own hourly clean-up | Usually within two hours of the start | - |
| Screens that are online | The player itself | At its next answered call | The screen's name stays on its page until a reset |
| Screens that are offline, and copied players | The customer, or staff who take the device back | At a reset, or when it is next online | Everything on it, if it is never seen again |
| Maps open on phones, downloaded reports | Nobody | - | Outside our reach |
| Sign-in accounts (Cognito) | Staff disable them, from the list of `accounts` | Before the member rows go | The account itself, until the lawyer has answered |
| Stripe: customer, invoices, payments | Billing staff | Open invoices are voided before the start. The rest waits for the lawyer | Issued invoices |
| Server logs (CloudWatch) | They expire | 30 days, or the environment's `LogRetentionDays` | One customer's lines alone |
| E-mails already sent | Nobody for other mailboxes; staff for TINNOX's own | At the end of the case | Mail in other people's mailboxes |
| Automatic database backups | They expire | 7 days by default | One customer alone |
| Nightly disk snapshots | They expire | When seven newer ones exist | One customer alone |
| Final and hand-made snapshots, exports, copies made for a drill | The person named for each in the register | By its delete-by date | One customer alone: each holds every customer |
| The case and its register entry | Its owner | After the period the lawyer names | - |

Only the member record leads to a sign-in account, so the list is made before those rows go. The
weekly check of removed members (operations checklist, section 7) no longer sees these people
afterwards. If the list was missed, an enabled account with no member row in the CMS is a candidate.

The kept audit rows still hold Stripe customer ids and invoice numbers, which lead to the name in
Stripe, and member and screen ids, address fingerprints and staff references (RES-157). They cannot
be changed.

## 7. What goes, table by table

The inventory covers all 51 tables. The order below follows the foreign keys. The command reads the
table list from the database and refuses to work when it holds a table that this list does not.

| Order | Tables |
| --- | --- |
| Start | `session`, `pairing_claim_failure`, `member_invite`, `licence_contact`, `billing_account` |
| Right after it | `pairing_session`, `alert_recipient` |
| Plays | `play_record`, `play_batch`, `play_quarter`, `play_day` |
| Screens and messages | `heartbeat_log`, `display_delivery`, `display_alert`, `display_update`, `emergency_delivery`, `emergency_target`, `emergency_message`, `licence_notice` |
| Publications | `publication_map_asset`, `publication_asset`, `publication` |
| Screens | `player_registration`, `display_tag`, `display` |
| Content | `schedule_event`, `schedule`, `layout_zone`, `layout`, `playlist_item`, `playlist`, `app`, `media_tag`, `tag`, `media` (pages before their document), `folder` |
| Maps and sites | `wayfinding_link_day`, `wayfinding_closure`, `wayfinding_link`, then `wayfinding_map` and `wayfinding_map_version` in one statement, then `site` |
| People | `membership`, after the accounts are confirmed |

| Table | Decision | Data about people | Why |
| --- | --- | --- | --- |
| `organization` | **Kept**, name replaced | The name, until the end | Audit rows point at it |
| `audit_event` | **Kept**, unchanged | Member and Stripe ids, staff references, address fingerprints | DEC-55 F |
| `licence_grant` | **Kept** until the lawyer has answered | Staff code, reference, invoice id | Evidence of what was paid |
| `licence_offer` | **Kept** with it: a paid licence points at its offer | Purchase order text in the customer's words, staff code | Evidence of what was agreed |
| `membership` | Deleted | Name, sign-in id | Decision 8 |
| `session` | Deleted at the start | Sign-in id, identity token | Ends access |
| `member_invite` | Deleted at the start | Name and e-mail while pending | Ends access |
| `pairing_session` | This customer's deleted | Address fingerprint | It blocks its screen |
| `pairing_claim_failure` | Deleted at the start | Member id | Belongs to a member |
| `alert_recipient` | Deleted | E-mail | Stops mail |
| `licence_contact` | Deleted at the start | E-mail | Stops mail |
| `billing_account` | Deleted at the start | Stripe customer id | A late payment must find nobody |
| `licence_notice` | Deleted | None | Points at screens |
| `site` | Deleted | Free text | Customer content |
| `folder` | Deleted | Free text | Customer content |
| `tag` | Deleted | Free text | Customer content |
| `media` | Deleted | People in pictures, file names | Customer content |
| `media_tag` | Deleted | None | Belongs to media |
| `app` | Deleted | Names in a directory, web addresses | Customer content |
| `playlist` | Deleted | Free text | Customer content |
| `playlist_item` | Deleted | None | Belongs to a playlist |
| `schedule` | Deleted | Free text | Customer content |
| `schedule_event` | Deleted | None | Belongs to a schedule |
| `layout` | Deleted | Free text | Customer content |
| `layout_zone` | Deleted | None | Belongs to a layout |
| `publication` | Deleted | What was shown | DEC-55 E |
| `publication_asset` | Deleted | None | Points at media |
| `publication_map_asset` | Deleted | None | Points at map versions |
| `display` | Deleted | Free text | Customer content |
| `display_tag` | Deleted | None | Belongs to a screen |
| `display_delivery` | Deleted | None | State of a screen |
| `display_alert` | Deleted | None | State of a screen |
| `display_update` | Deleted | None | State of a screen |
| `heartbeat_log` | Deleted | None | State of a screen |
| `player_registration` | Revoked at the start, deleted later | None | Plays point at it |
| `emergency_message` | Deleted | Free text | Customer content |
| `emergency_target` | Deleted | None | Belongs to a message |
| `emergency_delivery` | Deleted | None | Belongs to a message |
| `play_record` | Deleted | None | Points at publications |
| `play_batch` | Deleted | None | Groups the records |
| `play_quarter` | Deleted | None | Totals |
| `play_day` | Deleted | None | Totals |
| `wayfinding_map` | Deleted | Free text | Customer content |
| `wayfinding_map_version` | Deleted | Names of tenants and places | Customer content |
| `wayfinding_link` | Deleted | Free text | Closes the codes |
| `wayfinding_link_day` | Deleted | None | Belongs to a link |
| `wayfinding_closure` | Deleted | Reason, member ids | Customer content |
| `login_state` | Not touched; it expires | None that names a customer | No customer in the row |
| `player_release` | Not touched | None | Shared by all |
| `player_channel` | Not touched | None | Shared by all |
| `schema_migrations` | Not touched | None | The schema's own history |

"Free text" may name a person. Many rows also hold the id of the member who made them; without the
member row that id names nobody. Pairings with no organisation are not touched. When the lawyer has
answered, removing the kept licence records is a small change of its own.

**Maps.** A published map points at its version and each version at its map, and a deleted map may not
be updated (`db/migrations/0027_wayfinding_maps.sql`). One statement with two deleting common table
expressions removes maps and versions together. Two statements fail in either order.

**Large customers.** Plays go in rounds of up to 500 batches, about 50,000 records. Other tables with
many rows go in rounds too. Each round starts from what is left, with no offsets. The hourly
purges are not used for this (RES-122).

**Checks that touch other customers' rows.** PostgreSQL looks for rows that point at each deleted row. For
two parent tables that is slow, because the largest tables point at them and have no index made for it:

- `publication`: no index of `play_record` starts with the publication, on purpose
  (`db/migrations/0021_play_records.sql`). The report index is used instead. It is quick for a screen
  without plays, but not while millions of just-deleted entries still stand in it. So the command
  runs `VACUUM` and then `ANALYZE` on the play tables after the plays step, and deletes the publications
  with the default planner settings. `enable_seqscan = off` is not a safeguard: it was slower
  without the `VACUUM` (section 12).
- `player_registration`: no index of `play_batch` or `heartbeat_log` starts with the registration.
  That migration assumes registrations are never deleted. Each one deleted reads every
  customer's heartbeats of the last day and walks an index of all batches.

A few smaller tables have no index for such a check either; nothing special is done for them.
Publications and registrations go in small rounds, committed one by one, with a statement limit. A round that runs into the limit
stops the command with a plain message, and a second run carries on. An old open transaction can
hold `VACUUM` back: the command tries a few times, then says how many deleted rows are left.
If the build's measurement is not acceptable, an index comes back to Michael as a costed proposal.

## 8. The file command

One file of the released API image, `org-files-delete` beside `apps/api/src/main.ts`. A person signs in
to the server with Session Manager, as staff do today, and runs it in the running API container. If
the API is stopped, it runs in a one-off container of the same image with the same settings and both
volumes of the API, `media` and `jobs`. It gets no new login, AWS permission, document or role. It has the settings the API has,
which include the API's other secrets, and no migrator login.

1. Arguments: the organisation id, the case, and whether to delete or only to look. No path.
2. It connects as `tinnox_app`, takes the `OrgId` from the database's own list of organisations, and
   reads the marker under `readOrg`. It refuses unless the deletion of this organisation has started
   under this case, and while a media row of it is in processing. A database error is a refusal.
3. The path is the fixed media root, `objects` and the id the database returned. The root,
   `objects`, `.tmp` and the job folder's inbox and outbox must exist, so a missing or empty volume is
   a failure. The command never creates them. The folder must be a real
   directory whose real path is the path itself, as `packages/storage/src/local.ts` checks today.
4. It lists the folder. An entry that is not a plain file with a lower-case UUID as its name stops
   it before anything is deleted. A file with a second link is allowed: an interrupted upload can
   leave one in `.tmp`.
5. It unlinks each file by its name, which never follows a link, removes the empty folder without
   recursion and checks that it is gone. It can be run again.
6. It never deletes from `.tmp`, the inbox or the outbox. It counts the entries there that are older
   than an hour, without the worker's own marker `.worker-alive`. A second link there would keep the
   bytes. The end does not wait for them, because only a running API cleans these folders. `run`
   prints a count above zero as an open place under its last line, and the case is not closed until a
   later look, with the API running, reports none.
7. It prints one line: database host, organisation, case, files removed, folder absent, old shared
   entries, and the database's time, read before it looks at the folder. The host tells the
   environments apart; the API has no setting that names its environment.

The person gives that line to `org-delete run --files-result`. The command refuses another
database host, organisation or case, a time before the start, and one older than an hour. For the
end it also refuses a line that is not later than the newest `org.deletion_files` or
`org.deletion_step` row of this case, so the line of the first pass never serves twice. The line passes through a person's hands and could be typed by hand. That is an accepted
limit (section 11). The second look after the last row is the check on it.

Deleting by the media rows' keys would leave files behind that have no row (RES-46). That is why the
whole folder goes.

## 9. The runbook

It goes into `infra/aws/README.md`.

**Before**

1. Open a case and its register entry: case number, environment, id, exact name, basis, both people. The
   entry is written before the first row goes.
2. On the ordinary route, run `plan`. When the first 90 days have passed, send the notice and record it
   the same day with `notice`, under this case. If it bounces or the customer objects, run
   `withdraw-notice`. If no address works, stop: the data stays until the lawyer has named another
   proof (decision 5). Go on when `plan` shows that the start is allowed.
3. For an early request, check the Owner through a second channel. Then end the licence: `licence-end --now` if it has started,
   `licence-end --void` if not. A refund is Michael's decision (operations checklist, section 7.8).
4. Void open invoices in Stripe, but never one that was paid and opened again. Withdraw each offer that is not withdrawn yet, paid ones too,
   with `licence-offer-withdraw`. Wait for money that is on its way.
5. Ask about a copy of the data, and record the answer.
6. Run `plan`. Save the list of screens with their last report, and the Stripe customer id, in the
   register. The second person checks the id, the name and the dates.
7. Tell the customer what its screens will show, and ask it to switch them off or reset them. Pick a
   time outside its opening hours.
8. Look at the customer in Stripe once more, directly before the start.

**During**

1. Write "start tried" and the date in the register. Then `start`. It prints the start time: write that in
   the register at once, because a restore needs it. If the answer was lost, `plan` prints it again.
   Open one of its map codes: it must not open.
2. `run`, which removes the last access rows and then asks for the files.
3. The file command on the server; give its line to `run`.
4. `accounts`. Disable each account in Cognito, or note why it stays (a TINNOX person's own, for
   example). Write only the number in the register. Give it to `run`.
5. The file command again, then `run` until it prints `DATABASE DONE`.

**After.** Work through section 6 and enter each date. List the screens not seen since the start and
every final or hand-made snapshot that still holds the customer. Close the case when all are
closed. A case that is withdrawn or cancelled before the start is closed as "never started".

**After a crash or a lost connection.** `plan` says what was committed. Run `run` with the same case.
Never open a second case for the same deletion.

**After a restore of the database**

1. Keep the API, the worker and the edge stopped. The restored copy may hold a customer that was
   deleted, with an old licence and no notice.
2. Put the new host in both connection strings, but do not deploy: a release starts the API.
3. Run `plan` against the restored database for every register entry with a start time. An entry without
   one is never started with `restore`: its notice and dates count in the ordinary way. If such an entry
   says "start tried", stop and ask Michael.
   - The start is missing: `start --basis restore --started-on <time from the register>`. It skips the
     two waits and the notice, marks media still in processing as failed, and changes no other rule.
     It needs two people. If the copy shows a licence that runs or starts later, or an open offer,
     end, void or withdraw it first, with this case number as `--request-ref`.
   - The start is there and the end is not: `run`.
   - The end is there: only the file command.
   - The organisation is not there at all, because the copy is older than the customer: stop. Keep the
     media disk apart and ask for help. The file command refuses, because no row records it.
4. Run each to its end, files included. The file command runs in a one-off container and takes
   `DATABASE_URL` from Parameter Store, because the server's settings file still names the old
   database.
5. Only then release, which starts the service. Then settle the payments of the operations checklist,
   section 7.8. Two hours or more later, look once more with the file command for each case, until it
   reports no old shared entries.

**After a restore of the disk.** The same with the API stopped: the file command for every register
entry. It accepts a finished case. Then start the API.

**What the scripts cannot do today, and who closes it.** `infra/aws/provision.sh` reaches only the
database of the stack, and a restore always makes a new one outside it. This card gives it the
restored host as an argument, and it refuses unless that host is the one in the migrator's connection
string. A restored copy older than the last migration must first be migrated without starting the
API. `infra/deploy/release.sh` does both in one run, so a migrate-only release is the card of its own
from decision 14. Until it exists the tool refuses such a copy, because it does not know the schema.
The two restore sections of `infra/aws/README.md` say "deploy" and "start them"; both must point here first.

## 10. Questions for the lawyer

The numbers are those of section 9.3 of the deployment plan. This note takes no position on them.

| Question | What waits for it | What the tool does until then |
| --- | --- | --- |
| 1. The Privacy Act, and in which role | Use on a real customer | - |
| 2. Periods for audit, support, billing and licence records, and what suspends disposal | Decisions 6 and 8 | Keeps every audit row, and the licence and offer records. No option deletes them |
| 3. What may be promised, how backups are described, who may ask for an early deletion, and what proves a notice | Decisions 3, 5, 7, 10 and 15 | Nothing is promised. Only an active Owner may ask. Without a working address the data stays |
| 4. The name of a removed member | Decisions 8 and 9 | A deletion removes every member record with its name, removed members too. A name can still stand by mistake in the purchase order text of a kept offer, or in a staff reference in an audit row (RES-157). Accounts are disabled, not deleted |
| 5. One published picture on a person's request | Nothing here | This tool deletes whole customers only |
| 6. The fingerprint of a failed map link | Nothing here | It stands in audit rows that name no organisation, so the tool leaves it |
| 7. A departed customer's audit rows, and for how long | Decision 8 | Keeps them and the organisation row |
| New: how long the register may keep the name and the letters | Decision 15 | Keeps them |

## 11. Limits Michael accepted

- **RES-175.** Two typed staff codes do not prove that two people looked. This includes the basis `restore`: the
  tool cannot prove that it runs on a restored copy.
- **RES-176.** The server's line passes through a person's hands.
- **RES-177.** Files and database cannot be deleted in one step. A crash leaves a closed customer until staff
  resume.
- **RES-178.** Offline screens and copies outside TINNOX cannot be reached.
- **RES-179.** After a restore everything depends on the register.
- **RES-180.** A person who holds the staff database login can repeat the approved path by hand (SCR-26, T14).

Owner: Michael. Review: 15 March 2027, or before the first use if that is earlier. They are in
`docs/security/controls.json` with this owner and date.

Known residuals that also apply: RES-33, RES-46, RES-104, RES-136, RES-157, RES-164.

## 12. What was tried

On 30 December 2026, in a throwaway PostgreSQL 17.12 with invented organisations, by hand in SQL. One
laptop container with 2 GB: the times say nothing about production.

| Tried | Result |
| --- | --- |
| The whole order, with the text of section 5, for an organisation with rows in every table that can hold one | It ran to the end. Left: the organisation row, its audit rows, `licence_grant` and `licence_offer`. No kept row blocked a delete. The other organisation was identical, by checksum of every table |
| A start with a media row in processing | Rolled back; nothing had changed |
| Does deleting a member remove its sessions under forced row security? | Yes, and its claim failures, though the migrator sees none of them |
| Can one statement delete maps and their versions? | Yes: published, deleted and draft maps. Two statements fail in either order |
| 1,000 publications beside 8.2 million plays of another customer, for a target that never had plays | 0.19 s in rounds of 100. With a forced generic plan the whole table was read: about 0.4 s for each |
| The same after 2 million plays of the target were deleted | Without a clean-up 0.4 s for each, and 2.3 s with `enable_seqscan = off`. After `VACUUM` (1.6 s) and `ANALYZE` (0.2 s): 800 in 0.14 s |
| 50 registrations beside 2.4 million batches and 2 million heartbeats | 3.4 s in rounds of 10, nearly all of it reading `heartbeat_log` |
| Publications by the migrator with no step, a wrong case, files not recorded, after the end, or for another organisation; UPDATE and TRUNCATE inside the path | Refused with today's text and code, or no row found |
| The last Owner: by `tinnox_app` with copied settings, for another organisation, with a wrong case, by a demotion, or after the start | Refused: `membership_last_owner` |
| Changing or deleting audit rows as `tinnox_app`; changing them as the migrator | Refused |
| Clearing, changing, skipping or reversing a step on the organisation row, a switch turned on, a new name | Refused |

The migrator can still delete audit rows, as today, for a later retention tool. This command does not.

**Only read, not tried on 30 December:** the wrapper and the server steps, the screens and phone pages
after a start, the payment race, the restore steps.

**Since part 2** tests hold the command, its races with uploads, pairings, sign-ins and payments, two
operators at once, plays deleted in rounds, and the restore steps on a local database.

**Still not tried:** the wrapper and the server steps on a server, what a real screen and an open phone
page show after a start, the time a large deletion takes in production, a restore drill.

## 13. The build (part 2)

Keep it in one pull request. A migration, grant, trigger change or residual that this note does not name
goes back to Michael first.

**What the tests must prove**, all with invented organisations:

- Two organisations with a row in every table. After one is deleted, the other is the same row for row,
  and so are its files. The table list comes from the database: a new table, or a new column of
  `organization` or `audit_event`, fails the test until somebody decides about it.
- Publications and the last Owner stay protected from `tinnox_app` with copied settings, from an
  ordinary staff command, for another organisation, with a wrong case, before the files are recorded
  and after the end. Audit rows cannot be changed on this path. The refusals keep their text and code.
- Each refusal of section 2, with nothing changed. Dates to the second. A renewal, and for a try-out a
  sign-in, after the notice. A withdrawn notice. A payment on both sides of the start.
- An upload, a file check and a pairing that race the start leave no row, no file and no live player.
- A stop after each step, a lost answer, a failed audit insert and two runs at once: the next run
  finishes, writes one `org.deleted`, and never says "done" while something is left. The first file line,
  given again at the end, is refused.
- `plan` changes nothing. Every staff command refuses a closed organisation, except `licence-list`, which
  only reads and says so; each hourly job skips it.
- Afterwards old ids and media addresses answer like ids that never existed, the map link is closed, a
  screen's credential gets 401 and its members cannot sign in.
- The file command: no marker, a wrong case, a missing volume, a link in place of the folder or of a
  file, an unexpected entry, a file with no row, a stop halfway, a second run.
- The basis `restore`: a copy with an old licence that is ended there first under the same case, without the
  notice, with media in processing, with an old file in `.tmp`, half deleted, and finished; a restore of
  the disk alone.
- Many plays beside another customer's: the time of the rounds, of the `VACUUM`, of the publications and
  of the registrations goes in the pull request. No time limit in the test.

Break each protection once, see a test fail, and restore it.

| Area | Files and registers |
| --- | --- |
| The command | A script beside `scripts/org-feature.ts` with its library and its table list in `scripts/lib`; `package.json`; the provision image in `apps/api/Dockerfile`; `infra/aws/provision.sh` (the new tool, the restored host); `scripts/lib/provision-image.test.ts`; `scripts/lib/review-change.ts` |
| The file command | A file in `apps/api/src`; `packages/storage/src/local.ts` only if its check is shared |
| Closed organisation | `apps/api/src/alerts.ts`, `apps/api/src/licence-notices.ts`, `apps/api/src/copy-episodes.ts`, `scripts/lib/provision.ts`, `scripts/lib/licence-records.ts`, `scripts/lib/licence-offers.ts`, `scripts/lib/org-feature.ts`, `scripts/lib/player-update.ts`, `scripts/seed.ts` |
| Database | The migration; `db/upgrade-tests.json`; the seed of the new level in `packages/db/test/levels`; `packages/db/test/catalogue.integration.test.ts`; `packages/db/src/constraints.ts`; `packages/db/test/catalogue/never-mapped.ts` (an `UNNAMED_GUARDS` entry, and the reason of `reject_change`); `packages/db/test/catalogue/null-passing-checks.ts`; the reasons in `packages/db/test/catalogue/grants.json` and `packages/db/test/catalogue/sec-functions.ts`; `CHECK_TWINS` in `tests/integration/twins-registers.ts` |
| Access lint | `eslint.config.js`: `MIGRATOR_URL_READERS`, `PRE_ORG_CHANGE_FILES`, `STATEMENT_ISSUERS`, `UNSCOPED_HELPER_FILES`, and `QUERY_OFF_TRANSACTION` for the two statements of step 6b, each with its reason; `scripts/lib/db-access-lint.test.ts` (it expects that last list to be empty today), `scripts/lib/banned-patterns-lint.test.ts`, `scripts/lib/legacy-transaction-lint.test.ts` |
| Evidence | The closed audit details in `packages/contracts/src/audit.ts`; `OFF_ROUTE_AUDIT` in `apps/api/src/route-audit.ts` and its test; `apps/portal/src/lib/activity.ts`; `scripts/lib/audit-row-scan.ts`; `tests/integration/audit-failure.test.ts`; `tests/integration/cross-org.test.ts`; `tests/integration/backup-restore-check.test.ts`, with `scripts/backup-restore-check.sh` unchanged; `tests/test-counts.json` |
| Documents | `infra/aws/README.md`: this runbook, the steps for Cognito accounts, and the two restore sections; `docs/security/operations-and-release-checklist.md` sections 3 and 7; the threat model, `docs/security/control-matrix.md`, `docs/security/controls.json` and `docs/security/mutations.json`; `AGENTS.md`, which is at its limit of 16,384 bytes, and `.cursor/BUGBOT.md` generated from it |

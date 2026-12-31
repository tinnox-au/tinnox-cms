/**
 * Register of the constraint names that product code deliberately never maps to an answer, read
 * by catalogue.integration.test.ts (adoption plan section 3.6, step 25, U-9). Every foreign key,
 * unique or primary key, exclusion constraint, unique index and named guard of the migrated
 * schema is either in the registry `CONSTRAINTS` (packages/db/src/constraints.ts), which a route
 * may map, or here with the reason no write of ours can trip it, or none should be answered as
 * anything but a 500. A violation of one of these is `unmapped_constraint` (classifyDbError)
 * and is logged by name.
 *
 * Keyed by the name PostgreSQL reports in the error's `constraint` field. The reasons are shared
 * where many names have the same one; each name is still listed, so a new constraint fails the
 * test until someone decides.
 * "Never deleted" in a reason below means by product code. The staff tool org-delete deletes the
 * rows of an organisation it has closed first (0044; docs/customer-deletion-design.md); a
 * violation there is a bug in its order, named to staff and rolled back.
 * The reasons rest on reading: residual RES-30 in docs/security/controls.json.
 *
 * CHECK constraints are not enumerated here: tests/integration/twins.test.ts owns them (plan
 * step 31), each compared with its contract rule or registered with why it has none in
 * CHECK_TWINS (tests/integration/twins-registers.ts), so a violation is a bug. One that a caller maps is in the registry
 * (media_default_duration_images_only), which the test checks exists.
 */

const ORG_ONLY =
  "A key on org_id alone into organization: a tenant write sets org_id to its own transaction's organisation (app_org_id(), which row-level security checks), and no organisation is ever deleted: tinnox_app holds no DELETE on organization (grants.json).";
const ACTOR =
  'Points at a member: the acting member of the session, or the member provisioning names. Membership rows are never deleted (removal is a status, 0013; tinnox_app holds no DELETE on membership), so the row exists.';
const DISPLAY =
  'Points at a display that the same transaction has read or locked. Displays are never deleted: a deleted screen keeps its row (deleted_at, 0017), and tinnox_app holds no DELETE on display (grants.json).';
const SITE =
  'Points at a site of the organisation, which the display was created under. Sites are never deleted: tinnox_app holds no DELETE on site (grants.json).';
const PUBLICATION =
  'Points at a publication that the same transaction inserted, or found for this display before the write (the heartbeat, routes/player.ts). Publications are never deleted: tinnox_app holds no DELETE on publication, and publication_immutable refuses a change.';
const REGISTRATION =
  'Points at the player registration of the verified device credential. Registrations are never deleted (a revocation is a status): tinnox_app holds no DELETE on player_registration.';
const CASCADE_CHILD =
  'A child row written in the transaction that writes or locks its parent; deleting the parent cascades to it (ON DELETE CASCADE), so neither direction is refused.';
const PLAYLIST_KEPT =
  'Points at a playlist the publish has just read. A deleted playlist keeps its row (deleted_at, routes/playlists.ts): no product code deletes a playlist row, so a publication never loses it.';
const COMPOSITE_TARGET =
  'Exists only as the target of composite foreign keys that carry the organisation (AG-2.6); its id is already the primary key, which fails first.';
const GENERATED_ID =
  'A primary key over an id the database generates (gen_random_uuid() or an identity column); no write of ours supplies one.';
const SERVER_UUID =
  'The server supplies a fresh random UUID (node:crypto randomUUID()), so a collision is a bug, a 500.';
const UPSERT =
  'Written with ON CONFLICT on this key (apps/api/src/tags.ts, alerts.ts, publishing.ts, routes/player.ts), so a repeat is absorbed, not refused.';
const POSITIONS =
  'Positions numbered by the server (WITH ORDINALITY) in the transaction that replaces every child of a locked or new parent row, so no two collide.';
const RANDOM =
  'A hash of random bytes, or a key built from a random UUID by the server (media_storage_key_in_own_org): a collision is a bug or an attack, a 500.';
const STAFF_ONLY =
  "No route can trip it: only TINNOX's staff update tool writes this (docs/linux-player-update-design.md section 14.1). tinnox_app has no rights on player_release and player_channel, and on display_update only SELECT and UPDATE of the two alert columns, which no key reads (grants.json). When that tool answers a violation by name, the name moves to CONSTRAINTS.";
const LICENCE_WRITERS =
  "Neither of licence_grant's two writers trips it; tinnox_app itself holds SELECT on ten of its columns and no other right (grants.json). sec.licence_grant_paid (0043; docs/licence-stripe-design.md section 5.2), which the API calls for a paid Stripe invoice, writes nothing and says so when another licence has the number (ON CONFLICT on that key alone), so the API draws again; it looks for the request reference first, under the organisation's payment lock, which the staff commands that write a licence take too, and refuses one that is taken; and it writes only in its caller's organisation, and never a trial. TINNOX's staff licence commands (scripts/lib/provision.ts; 0026; docs/licence-phase-1-build-spec.md sections 4.1 and 5) trip none of them either: their insert skips a conflicting row (ON CONFLICT DO NOTHING), then the tool answers a repeated request reference as already written and draws another number when one is taken, and it inserts only into the organisation it entered. A second trial that is not void (licence_grant_one_trial, 0029) is skipped the same way, so nothing is written and nothing is raised: the tool refuses it inside the organisation before the insert (also unless the organisation is in try-out), and when a writer that takes no turn commits a trial between that check and the insert, the insert writes nothing and the tool looks the trial up and answers the same refusal (the organisation already has a trial), after the request reference (a repeat) and before it draws another number (docs/licence-trials-design.md section 4.5; tests/integration/provision-member.test.ts, a trial that a writer with no turn commits). When one of the two answers a violation by name, the name moves to CONSTRAINTS.";
const LICENCE_PAID =
  "Only sec.licence_grant_paid writes a licence's offer and invoice (0043; docs/licence-stripe-design.md section 5.2): the staff licence commands leave both out, and tinnox_app may read the offer, not the invoice, and write neither (grants.json). It names the offer it has just read in the same organisation, and no offer is ever deleted. An invoice that has its licence in that organisation is answered as already written, after a look under the organisation's payment lock. One that has its licence in another organisation is a bug, a 500 that names neither licence nor organisation: an invoice has one Stripe customer, and a customer one organisation.";
const LICENCE_PAYMENT_STAFF_ONLY =
  "No route can trip it: only TINNOX's staff tool may write licence_offer and billing_account (docs/licence-stripe-design.md sections 4.1 and 4.2), and tinnox_app may read an offer's ids, interval and dates and a customer's organisation, and write neither (grants.json). licence-offer (scripts/lib/licence-offers.ts) looks for its request reference, and for the organisation's customer, under the organisation's payment lock, and meets a taken key with ON CONFLICT DO NOTHING and an answer in words; the offer that a new one follows is one it has just read in the same organisation, and no offer is ever deleted.";
const LICENCE_CONTACT_STAFF_ONLY =
  "No route can trip it: only TINNOX's staff commands (licence-contact, and --contact of org-create and licence-grant) add or remove a contact (0035; docs/licence-email-phase-design.md section 3.1), through replaceContacts (scripts/lib/provision.ts), whose insert skips an address the organisation already has (ON CONFLICT (org_id, email) DO NOTHING) after refusing one given twice. tinnox_app holds SELECT and UPDATE of the four confirmation columns, which the key does not read, and no INSERT (grants.json). When that tool answers a violation by name, the name moves to CONSTRAINTS.";
const LICENCE_NOTICE_JOB =
  "No request can trip it, and no user would see it: only the licence notice job (apps/api/src/licence-notices.ts; docs/licence-email-phase-design.md section 5.2) writes licence_notice (0035), and it has no caller to answer. The job decides what is due from the organisation's existing rows and runs under its own session lock (licence_notices), and its claim inserts with ON CONFLICT DO NOTHING, then adds an attempt only to that notice's own row while it is unsent and open; so a notice already claimed, or a second open row for a parked screen, writes nothing and is not raised. A violation that did reach it would fail that organisation's claim, which commits nothing and sends nothing: a bug, logged with its error.";
const EMERGENCY_MESSAGE =
  'Points at an emergency message with the organisation in the key. The trigger (apps/api/src/routes/emergency.ts) inserts targets only for the message it has just inserted in the same transaction, and the heartbeat (apps/api/src/player-emergency.ts) names only a message it has just read under row-level security. Messages are never deleted: tinnox_app holds no DELETE on emergency_message (grants.json).';
const EMERGENCY_TRIGGER =
  'No request can trip it. The trigger (apps/api/src/routes/emergency.ts) inserts its targets by a SELECT from display under row-level security, so every row it writes is a screen of the organisation, each once (the contract refuses a screen named twice, and ids are compared in lower case), and it answers 404 when a named screen is not among them. Screens are never deleted, only marked (0017).';
const EMERGENCY_KEY =
  'The trigger (apps/api/src/routes/emergency.ts) takes an advisory lock on the organisation and the Idempotency-Key, then looks the key up, before it inserts: a second request with the same key waits for the first and answers its message, so the insert never meets the key. A violation would be a bug, answered with a 500.';
const EMERGENCY_HEARTBEAT =
  "Written by the heartbeat (step 4 of CMS-14; apps/api/src/player-emergency.ts, routes/player.ts) for the display of the verified device credential, which the same transaction has read, and only for a message it has just found under row-level security to target that display, or the one already stored for it. Messages and displays are never deleted (grants.json; deleted_at, 0017). The first report's row is written with ON CONFLICT on its key, so a repeat is absorbed, not refused.";
const PLAY_NOT_BUILT =
  'No route writes play batches or records yet (0021 is step 2 of CMS-16; docs/portal-v2/stage-c-playback-report.md section 11). POST /player/plays of step 3 will write a batch and its records in one statement, for the display and registration of the verified device credential, and only records it has joined to a publication of that display under row-level security, with the item read from the stored manifest (section 5.2). Displays and publications are never deleted (grants.json; deleted_at, 0017). The step that adds the write confirms this, or moves the name to CONSTRAINTS.';
const PLAY_BATCH_ONCE =
  'The idempotency key of a play batch (0021; docs/portal-v2/stage-c-playback-report.md section 3.2). No route writes it yet: POST /player/plays of step 3 (CMS-16) will answer a second batch with the same id for the display as a duplicate with 200, by ON CONFLICT on this key or a lookup under a lock, never as a refusal. The step that adds the write confirms this, or moves the name to CONSTRAINTS.';
const PLAY_TOTALS =
  'Written only by sec.play_totals_add, the trigger of play_record (0032), from rows play_record has just taken: they passed its own keys to the organisation and the display, neither of which is ever deleted (grants.json; deleted_at, 0017). The insert is ON CONFLICT on the unique key, so a second record of a block is added to it, not refused.';
const WAYFINDING_MAP_HELD =
  'Points at a wayfinding map with the organisation in the key. The operator routes (apps/api/src/routes/wayfinding.ts, CMS-116 step 2.2; wayfinding-closures.ts, step 5.2) write a version, a link or a closure only for a map they have locked FOR SHARE in the same transaction WHERE deleted_at IS NULL under row-level security, and answer 404 for a map that is not there, so the map exists; a deletion, which updates the row, waits for that lock. Maps are never deleted: tinnox_app holds no DELETE on wayfinding_map (grants.json).';
const WAYFINDING_PUBLISH =
  'The publish (apps/api/src/routes/wayfinding.ts, CMS-116 step 2.2) sets published_version_id only to a version of that map that is published, in the same transaction: it locks the map FOR UPDATE WHERE deleted_at IS NULL, locks the version FOR UPDATE WHERE map_id is that map, and either sets its publish columns WHERE published_at IS NULL before it names it, or, for an earlier version published again (step 5.3), names one whose publish columns are already set and leaves them as they are; one already published is refused without that request, so the key holds. The withdrawal sets it to NULL, which the key does not check (MATCH SIMPLE).';
const DOCUMENT_PAGES_NOT_BUILT =
  'No route writes page rows yet (0022 is step 3 of CMS-17; docs/portal-v2/stage-c-documents.md sections 3.1 and 3.2): the API refuses application/pdf. Step 4 inserts the pages of a document with its verdict, in the transaction that reads and updates that document row, numbered 1 to page_count by the server, once each; deleting a document row cascades to its pages (ON DELETE CASCADE). The step that adds the write confirms this, or moves the name to CONSTRAINTS.';

export const NEVER_MAPPED: Readonly<Record<string, string>> = {
  // Foreign keys on the organisation alone.
  alert_recipient_org_id_fkey: ORG_ONLY,
  app_org_id_fkey: ORG_ONLY,
  audit_event_org_id_fkey: ORG_ONLY,
  display_delivery_org_id_fkey: ORG_ONLY,
  display_org_id_fkey: ORG_ONLY,
  display_tag_org_id_fkey: ORG_ONLY,
  folder_org_id_fkey: ORG_ONLY,
  heartbeat_log_org_id_fkey: ORG_ONLY,
  layout_org_id_fkey: ORG_ONLY,
  layout_zone_org_id_fkey: ORG_ONLY,
  media_org_id_fkey: ORG_ONLY,
  media_tag_org_id_fkey: ORG_ONLY,
  member_invite_org_id_fkey: ORG_ONLY,
  membership_org_id_fkey: ORG_ONLY,
  player_registration_org_id_fkey: ORG_ONLY,
  playlist_item_org_id_fkey: ORG_ONLY,
  playlist_org_id_fkey: ORG_ONLY,
  publication_asset_org_id_fkey: ORG_ONLY,
  publication_map_asset_org_fk: ORG_ONLY,
  publication_org_id_fkey: ORG_ONLY,
  schedule_event_org_id_fkey: ORG_ONLY,
  schedule_org_id_fkey: ORG_ONLY,
  site_org_id_fkey: ORG_ONLY,
  tag_org_id_fkey: ORG_ONLY,

  // Foreign keys to a member.
  alert_recipient_created_by_fk: ACTOR,
  media_created_by_org_id_fkey: ACTOR,
  member_invite_closed_by_fk: ACTOR,
  member_invite_fulfilled_fk:
    'Set by provisioning (scripts/lib/provision.ts) to the membership it has just created or reactivated in the same transaction. Membership rows are never deleted.',
  member_invite_invited_by_fk: ACTOR,
  membership_removed_by_fk: ACTOR,
  publication_created_by_org_id_fkey: ACTOR,
  pairing_claim_failure_membership_id_fkey:
    'Written only by sec.pairing_claim, for the member it has just checked belongs to the current organisation; membership rows are never deleted, and this key cascades if one were.',
  session_membership_id_org_id_fkey:
    'Written only by sec.session_create, for the membership the sign-in has just read; membership rows are never deleted, and this key cascades if one were.',

  // Foreign keys to a display, a site, a publication or a registration.
  display_alert_display_fk: DISPLAY,
  display_delivery_display_id_org_id_fkey: DISPLAY,
  heartbeat_log_display_id_org_id_fkey: DISPLAY,
  pairing_session_display_id_org_id_fkey:
    'Written only by sec.pairing_claim, after it has found the display in the current organisation. Displays are never deleted (a delete is deleted_at, 0017).',
  player_registration_display_id_org_id_fkey:
    'Written only by sec.pairing_complete, for the display its claim named. Displays are never deleted (a delete is deleted_at, 0017).',
  publication_display_id_org_id_fkey: DISPLAY,
  display_site_id_org_id_fkey: SITE,
  display_delivery_active_publication_id_org_id_display_id_fkey: PUBLICATION,
  display_delivery_desired_publication_id_org_id_display_id_fkey: PUBLICATION,
  display_delivery_downloaded_publication_id_org_id_display__fkey: PUBLICATION,
  publication_asset_publication_id_org_id_fkey: PUBLICATION,
  publication_map_asset_publication_fk: PUBLICATION,
  display_delivery_reporting_registration_id_org_id_fkey: REGISTRATION,
  heartbeat_log_registration_id_org_id_fkey: REGISTRATION,

  // Children of a parent row the same transaction holds.
  layout_zone_layout_fk: CASCADE_CHILD,
  playlist_item_playlist_id_org_id_fkey: CASCADE_CHILD,
  schedule_event_schedule_fk: CASCADE_CHILD,
  publication_playlist_id_org_id_fkey: PLAYLIST_KEPT,

  // A page of a document (0022), which no route writes yet.
  media_document_fk: DOCUMENT_PAGES_NOT_BUILT,
  media_document_page_key: DOCUMENT_PAGES_NOT_BUILT,

  // A web page's fallback image (0024), which no route writes yet.

  // (id, org_id) and (id, org_id, ...) keys that composite foreign keys point at.
  alert_recipient_id_org_id_key: COMPOSITE_TARGET,
  app_id_org_id_key: COMPOSITE_TARGET,
  display_id_org_id_key: COMPOSITE_TARGET,
  folder_id_org_id_key: COMPOSITE_TARGET,
  layout_id_org_id_key: COMPOSITE_TARGET,
  media_id_org_id_key: COMPOSITE_TARGET,
  media_id_org_id_is_page_key: COMPOSITE_TARGET,
  member_invite_id_org_id_key: COMPOSITE_TARGET,
  membership_id_org_id_key: COMPOSITE_TARGET,
  player_registration_id_org_id_key: COMPOSITE_TARGET,
  playlist_id_org_id_key: COMPOSITE_TARGET,
  publication_id_org_id_display_id_key: COMPOSITE_TARGET,
  publication_id_org_id_key: COMPOSITE_TARGET,
  schedule_id_org_id_key: COMPOSITE_TARGET,
  site_id_org_id_key: COMPOSITE_TARGET,
  tag_id_org_id_key: COMPOSITE_TARGET,
  tag_id_org_id_scope_key: COMPOSITE_TARGET,

  // Primary keys.
  alert_recipient_pkey: GENERATED_ID,
  app_pkey: GENERATED_ID,
  audit_event_pkey: GENERATED_ID,
  display_pkey: GENERATED_ID,
  folder_pkey: GENERATED_ID,
  heartbeat_log_pkey: GENERATED_ID,
  layout_pkey: GENERATED_ID,
  media_pkey: `${SERVER_UUID} It is the upload's job id (media/pipeline.ts), inserted by routes/media.ts.`,
  member_invite_pkey: GENERATED_ID,
  membership_pkey: GENERATED_ID,
  organization_pkey:
    "Provisioning's org-create supplies the id: a fresh random UUID from newOrgId() (scripts/lib/provision.ts), so a collision is a bug, a 500. The development seed's fixed ids are written with ON CONFLICT DO NOTHING. tinnox_app creates no organisation.",
  pairing_claim_failure_pkey: GENERATED_ID,
  pairing_session_pkey: GENERATED_ID,
  player_registration_pkey: GENERATED_ID,
  playlist_item_pkey: GENERATED_ID,
  playlist_pkey: GENERATED_ID,
  publication_pkey: `${SERVER_UUID} createPublication (publishing.ts) draws it before it builds the manifest.`,
  schedule_pkey: GENERATED_ID,
  site_pkey:
    'The database generates the id (gen_random_uuid()) for every write of the API and provisioning; only the development seed supplies fixed site ids, with ON CONFLICT DO NOTHING.',
  tag_pkey: GENERATED_ID,
  display_alert_pkey: UPSERT,
  display_delivery_pkey: UPSERT,
  display_tag_pkey: UPSERT,
  media_tag_pkey: UPSERT,
  layout_zone_pkey: POSITIONS,
  publication_asset_pkey: POSITIONS,
  publication_map_asset_pkey:
    "One row per wayfinding item of a new publication, at the item's index in the manifest the same transaction wrote (0030), so no two collide.",
  schedule_event_pkey: POSITIONS,
  login_state_pkey: RANDOM,
  session_pkey: RANDOM,

  // Other unique keys and unique indexes.
  playlist_item_playlist_id_position_key: `${POSITIONS} Deferred to COMMIT, where its refusal rolls the transaction back (the real refusal at COMMIT of packages/db/test/commit-outcome.integration.test.ts).`,
  alert_recipient_org_id_email_key:
    'POST /api/alert-recipients checks for the address under the per-organisation lock of withCountedLimit before it inserts, and answers 409 itself (routes/alert-recipients.ts).',
  alert_recipient_token_key: RANDOM,
  media_storage_key_key: RANDOM,
  media_thumb_storage_key_key: RANDOM,
  pairing_session_polling_token_hash_key: RANDOM,
  player_registration_token_hash_key: RANDOM,
  pairing_session_pending_code:
    'Written only by sec.pairing_create, which catches the unique violation and answers code_collision itself.',
  player_registration_one_active_per_display:
    'Written only by sec.pairing_complete, which revokes the active registration of the display (replaced) under the pairing lock of the display before it inserts the new one.',

  // The player update tables (0018), which no route writes.
  display_update_channel_fk: STAFF_ONLY,
  display_update_display_fk: STAFF_ONLY,
  display_update_pin_fk: STAFF_ONLY,
  display_update_pkey: STAFF_ONLY,
  player_channel_pkey: STAFF_ONLY,
  player_channel_release_fk: STAFF_ONLY,
  player_release_pkey: STAFF_ONLY,

  // Licences (0026), written by the staff tool and, for a paid invoice, by sec.licence_grant_paid.
  licence_grant_id_org_id_key: COMPOSITE_TARGET,
  licence_grant_number_key: LICENCE_WRITERS,
  licence_grant_org_id_fkey: LICENCE_WRITERS,
  licence_grant_org_request_ref_key: LICENCE_WRITERS,
  licence_grant_pkey: GENERATED_ID,
  // Licence trials (0029): one trial that is not void per organisation.
  licence_grant_one_trial: LICENCE_WRITERS,
  // Paid licences (0043): the offer and the invoice of one, and what staff agreed before it.
  licence_grant_invoice_key: LICENCE_PAID,
  licence_grant_offer_fkey: LICENCE_PAID,
  licence_offer_follows_fkey: LICENCE_PAYMENT_STAFF_ONLY,
  licence_offer_id_org_id_key: COMPOSITE_TARGET,
  licence_offer_org_id_fkey: ORG_ONLY,
  licence_offer_org_request_ref_key: LICENCE_PAYMENT_STAFF_ONLY,
  licence_offer_pkey: GENERATED_ID,
  billing_account_org_id_fkey: ORG_ONLY,
  billing_account_pkey: LICENCE_PAYMENT_STAFF_ONLY,

  // Licence contacts and notices (0035), written by the staff tool and the notice job (E3-E5).
  licence_contact_guard:
    "Refuses a change of a licence contact's id, organisation or address; a confirmed_at that is set a second time, cleared, set with no link out or set at or after the link's expiry; a change of the link (confirm_token_hash, confirm_expires_at) that is neither a new hash with confirm_links one higher in the same statement nor both cleared in the statement that confirms, with confirm_links as it was; and a change of confirm_links with no new link (0035). tinnox_app holds no UPDATE on id, org_id or email (grants.json), so that branch is beyond its grant; the confirmation route (apps/api/src/routes/licence-contacts.ts; docs/licence-email-phase-design.md section 3.2) sets confirmed_at and clears the link in one statement WHERE confirmed_at IS NULL and the link has not expired by the API host's clock, the time it writes, and the notice job (apps/api/src/licence-notices.ts) stores each link's hash and expiry and adds one to confirm_links in one statement WHERE the contact is unconfirmed, has had fewer than three links and its last has expired, so neither reaches a refusal. The staff tool (scripts/lib/provision.ts) adds and removes rows and updates none. When one of them answers a violation by name, the name moves to CONSTRAINTS.",
  licence_contact_org_email_key: LICENCE_CONTACT_STAFF_ONLY,
  licence_contact_org_id_fkey: ORG_ONLY,
  licence_contact_pkey: GENERATED_ID,
  licence_contact_token_key: RANDOM,
  licence_notice_display_fk:
    "Points at a display with the organisation in the key. Only the licence notice job (apps/api/src/licence-notices.ts) writes licence_notice, and it names a screen only in a 'parked' row, for a screen it has just read as parked in that organisation under row-level security. Displays are never deleted: a deleted screen keeps its row (deleted_at, 0017), and tinnox_app holds no DELETE on display (grants.json).",
  licence_notice_once: LICENCE_NOTICE_JOB,
  licence_notice_open_parked: LICENCE_NOTICE_JOB,
  licence_notice_org_id_fkey: ORG_ONLY,
  licence_notice_pkey: GENERATED_ID,
  licence_notice_guard:
    "Refuses a change of what a licence notice is about or of its first attempt, fewer attempts, an earlier last_attempt_at, and a second setting of sent_at, recipients or closed_at (0035). No route writes licence_notice. tinnox_app holds UPDATE on last_attempt_at, attempts, sent_at, recipients and closed_at alone (grants.json), and the notice job (apps/api/src/licence-notices.ts; docs/licence-email-phase-design.md section 5.2) adds an attempt only WHERE the last one is at least a day before the run's time of the API host's clock, which it writes, and sets sent_at with recipients WHERE sent_at IS NULL and closed_at WHERE closed_at IS NULL, so it never reaches a set value.",

  // Emergency messages (0020).
  display_delivery_reported_emergency_fk: EMERGENCY_HEARTBEAT,
  emergency_delivery_display_fk: EMERGENCY_HEARTBEAT,
  emergency_delivery_message_fk: EMERGENCY_HEARTBEAT,
  emergency_delivery_pkey: EMERGENCY_HEARTBEAT,
  emergency_message_cleared_by_fk: ACTOR,
  emergency_message_created_by_fk: ACTOR,
  emergency_message_id_org_id_key: COMPOSITE_TARGET,
  emergency_message_idempotency: EMERGENCY_KEY,
  emergency_message_org_id_fkey: ORG_ONLY,
  emergency_message_pkey: GENERATED_ID,
  emergency_target_display_fk: EMERGENCY_TRIGGER,
  emergency_target_message_fk: EMERGENCY_MESSAGE,
  emergency_target_pkey: EMERGENCY_TRIGGER,

  // Play records (0021).
  play_batch_display_fk: PLAY_NOT_BUILT,
  play_batch_id_org_id_display_id_key: COMPOSITE_TARGET,
  play_batch_once: PLAY_BATCH_ONCE,
  play_batch_org_id_fkey: ORG_ONLY,
  play_batch_pkey: GENERATED_ID,
  play_batch_registration_fk: REGISTRATION,
  play_record_batch_fk: PLAY_NOT_BUILT,
  play_record_display_fk: PLAY_NOT_BUILT,
  play_record_org_id_fkey: ORG_ONLY,
  play_record_pkey: GENERATED_ID,
  play_record_publication_fk: PLAY_NOT_BUILT,

  // Their totals (0032).
  play_day_display_fk: PLAY_TOTALS,
  play_day_key: PLAY_TOTALS,
  play_day_org_id_fkey: PLAY_TOTALS,
  play_quarter_display_fk: PLAY_TOTALS,
  play_quarter_key: PLAY_TOTALS,
  play_quarter_org_id_fkey: PLAY_TOTALS,

  // Wayfinding maps (0027): the operator routes of step 2.2 write maps, versions and links.
  wayfinding_closure_cleared_by_fk: ACTOR,
  wayfinding_closure_created_by_fk: ACTOR,
  wayfinding_closure_id_org_id_key: COMPOSITE_TARGET,
  wayfinding_closure_map_fk: WAYFINDING_MAP_HELD,
  wayfinding_closure_pkey: GENERATED_ID,
  wayfinding_link_created_by_fk: ACTOR,
  wayfinding_link_day_link_fk:
    'Points at a link, with the organisation in the key. Only the count of map link opens writes this table (apps/api/src/map-counts.ts, wayfinding step 2.3), and only for a link and organisation that sec.wayfinding_link_by_token_hash named when the open was answered (apps/api/src/routes/map.ts), inside that organisation. Links are never deleted: tinnox_app holds no DELETE on wayfinding_link (grants.json). A violation is a bug: the job logs it, tries the count twice more and gives it up (tests/integration/map-open.test.ts).',
  wayfinding_link_day_pkey:
    'Written with ON CONFLICT on this key by the count of map link opens (apps/api/src/map-counts.ts, wayfinding step 2.3): a second count of a link and day is added to the first, not refused, and one run names each link and day once (tests/integration/map-open.test.ts).',
  wayfinding_link_id_org_id_key: COMPOSITE_TARGET,
  wayfinding_link_map_fk: WAYFINDING_MAP_HELD,
  wayfinding_link_pkey: GENERATED_ID,
  wayfinding_link_revoked_by_fk: ACTOR,
  wayfinding_link_token_key: RANDOM,
  wayfinding_map_id_org_id_key: COMPOSITE_TARGET,
  wayfinding_map_org_id_fkey: ORG_ONLY,
  wayfinding_map_pkey: GENERATED_ID,
  wayfinding_map_published_version_fk: WAYFINDING_PUBLISH,
  wayfinding_map_site_fk:
    'Points at a site of the organisation with the organisation in the key. The create and edit routes (apps/api/src/routes/wayfinding.ts, CMS-116 step 2.2) read the site named under row-level security in the same transaction and answer 404 when it is not one of the organisation, as the screen create does; sites are never deleted (tinnox_app holds no DELETE on site).',
  wayfinding_map_version_id_org_id_key: COMPOSITE_TARGET,
  wayfinding_map_version_imported_by_fk: ACTOR,
  wayfinding_map_version_map_fk: WAYFINDING_MAP_HELD,
  publication_map_asset_version_fk:
    'Points at the published map version a push has just read, with the organisation in the key (0030). Version rows are never deleted: tinnox_app holds no DELETE on wayfinding_map_version (grants.json) and wayfinding_map_version_guard refuses a change, so the row exists; the key is there to refuse a later removal of a version a screen still shows.',
  wayfinding_map_version_pkey: GENERATED_ID,
  wayfinding_map_version_published_by_fk: ACTOR,
  wayfinding_map_version_published_key: COMPOSITE_TARGET,

  // Named guards.
  organization_deletion_guard:
    'Refuses a step back, a skipped step or any other change in the record of a deletion on organization, and every change to a deleted organisation (0044). tinnox_app holds no UPDATE on organization (grants.json). Of the staff tools only org-delete (scripts/lib/org-delete.ts) writes the record, after it has read it again under the row lock, and every other staff command refuses a closed organisation before it writes, so a violation is a bug, a 500.',
  wayfinding_closure_guard:
    'Refuses any change to a cleared closure (0027). The clear (apps/api/src/routes/wayfinding-closures.ts) writes WHERE cleared_at IS NULL and answers 404 for a closure already cleared or ended, so it never reaches a cleared row.',
  wayfinding_link_guard:
    'Refuses any change to a revoked link, and a change of the token or the map of any link (0027). tinnox_app holds UPDATE on revoked_at and revoked_by alone (grants.json), and the revocation (apps/api/src/routes/wayfinding.ts) writes WHERE revoked_at IS NULL and answers 404 for a link already revoked, so it never reaches a revoked row.',
  wayfinding_map_guard:
    'Refuses any change to a deleted map (0027). Every write of the operator routes (apps/api/src/routes/wayfinding.ts) names a map WHERE deleted_at IS NULL, locking it first, and answers 404 when it is gone, as the display routes do (display_deleted_guard), so none reaches a deleted row.',
  wayfinding_map_version_guard:
    'Refuses any change to a published version, and a change of anything but the publish columns of any version (0027). tinnox_app holds UPDATE on the four publish columns alone (grants.json), and the publish (apps/api/src/routes/wayfinding.ts) locks the version, writes WHERE published_at IS NULL, and writes nothing to the row of one already published: it answers 409 (audited as already_published), or, when an earlier version is published again (step 5.3), changes the map alone. So it never reaches a published row.',
  emergency_message_guard:
    'Refuses any change to a cleared emergency message (0020). The clear (apps/api/src/routes/emergency.ts) writes WHERE cleared_at IS NULL and answers 404 for a message that has ended, so it never reaches a cleared row.',
  display_deleted_guard:
    'Refuses any change to a deleted display (0017). Every write of the API locks the display with deleted_at IS NULL first and answers 404 when it is gone (routes/displays.ts, publishing.ts), so none reaches a deleted row.',
};

/**
 * Functions that raise an integrity violation (class 23) and name no constraint, so a caller
 * cannot tell their refusal from any other: each is a bug if reached, answered with a 500. Keyed
 * by the function as regprocedure prints it.
 */
export const UNNAMED_GUARDS: Readonly<Record<string, string>> = {
  'public.reject_change()':
    'Refuses every change to rows that never change: UPDATE and DELETE of audit_event, and TRUNCATE of audit_event, publication, publication_asset and publication_map_asset. No product code does either.',
  'public.publication_reject_change()':
    'Refuses UPDATE and DELETE of publication, publication_asset and publication_map_asset, as reject_change did before 0044, but lets org-delete delete the rows of the organisation whose deletion has started, under its case and in its publications step (docs/customer-deletion-design.md, section 5). No other product code changes or deletes them.',
  'public.player_registration_guard()':
    "Refuses a change to a revoked registration or to a registration's identity; the API and sec.pairing_complete only ever revoke a registration that is still active.",
  'public.publication_map_asset_guard()':
    'Refuses a map row added outside the transaction of its publication, or one whose version, size or hash differs from the manifest and the stored public document (0030); the push inserts the rows with their publication, from the same manifest, which it builds from the version row.',
  'public.publication_asset_guard()':
    'Refuses an asset added outside the transaction of its publication, or one that differs from the manifest; publishing.ts inserts the assets with their publication, from the same manifest.',
};

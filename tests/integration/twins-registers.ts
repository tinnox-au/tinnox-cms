/**
 * Registers of twins.test.ts (adoption plan section 4.4 and step 31, D7, U-13).
 *
 * A twin is a database CHECK and the contract rule that the API applies to the same value first.
 * The test compares the two by data: for generated input, the contract's parsed output against
 * whether an INSERT as tinnox_app succeeds.
 *
 * `TWIN_ALLOW_LIST` holds the mismatches that are kept, each with its reason. Only two kinds may
 * be kept (D7):
 * - cross-row: a rule over several rows (zone overlap, zone count). Rows are replaced as a set,
 *   so a database guard would need EXCLUDE and a deferred trigger; the code holds it (the
 *   planner, step 29, and property 5).
 * - database looser on character class: the database stores a character the contract refuses.
 * Is a newly found twin row-local or cross-row? Row-local (a rule on one row's own columns): fix
 * it with a new migration in the same pull request. Cross-row: add an entry here and a property
 * test. A mismatch the other way, where the contract accepts and the database refuses, is never
 * kept: the API would answer 500. Fix whichever side is wrong.
 *
 * `CHECK_TWINS` names every CHECK constraint of the schema, which the constraint registry rule of
 * packages/db/test/catalogue.integration.test.ts leaves out (step 25): either the pair of the test that compares
 * it, or why it has no pair. A new CHECK fails the test until someone decides which.
 */

export const TWIN_PAIRS = [
  'invite address',
  'alert address',
  'media window',
  'schedule events',
  'layout zones',
  'offline delay',
] as const;
export type TwinPair = (typeof TWIN_PAIRS)[number];

export interface AllowListEntry {
  readonly kind: 'cross-row' | 'database looser on character class';
  readonly pairs: readonly TwinPair[];
  readonly reason: string;
}

/**
 * Keyed by name; the test decides which entry explains a mismatch (twins.test.ts,
 * `allowedBy`) and prints the name.
 */
export const TWIN_ALLOW_LIST = {
  'whitespace only JavaScript calls whitespace': {
    kind: 'database looser on character class',
    pairs: ['invite address', 'alert address'],
    reason:
      "U+00A0, U+1680, U+2007, U+202F and U+FEFF are in JavaScript's \\s, which the contract refuses in an address, and not in PostgreSQL's [:space:] (musl's iswspace, PostgreSQL 17 on Alpine; probed 2026-11-25). U+0085 is the other way round, and the contract refuses it as a control character, so the database is never the stricter side.",
  },
  'control and text-direction characters': {
    kind: 'database looser on character class',
    pairs: ['invite address', 'alert address'],
    reason:
      'The contract refuses C0 and C1 control characters and the text-direction marks in every label an Owner or TINNOX staff read (SINGLE_LINE, NO_DIRECTION_CONTROLS); the address checks of the database name only whitespace. NUL never reaches a CHECK: PostgreSQL text cannot hold it (22021).',
  },
  'characters a command line would run': {
    kind: 'database looser on character class',
    pairs: ['invite address', 'alert address'],
    reason:
      'The contract refuses COMMAND_CHARACTERS (packages/contracts/src/members.ts) in an address since 24 December 2026, because TINNOX staff copy addresses into commands; the address checks of the database do not name them (alert_recipient_email_shape names < > ( ) \\ ; and the double quote). Addresses stored before stay, and `provision-member pending` shows these characters as "?".',
  },
  'zone count below two': {
    kind: 'cross-row',
    pairs: ['layout zones'],
    reason:
      'Two to four zones is a rule over the rows of one layout. layout_zone_position_range bounds each row at position 3, so five never store; zero or one zone does, and the planner refuses it (zone_count_out_of_range, step 29, LYX-03).',
  },
  'overlapping zones': {
    kind: 'cross-row',
    pairs: ['layout zones'],
    reason:
      'Overlap is a rule between two rows of one layout, replaced as a set (0011); the planner refuses it (zone_overlap, step 29, LYX-03).',
  },
} as const satisfies Record<string, AllowListEntry>;
export type AllowListName = keyof typeof TWIN_ALLOW_LIST;

export type CheckTwin = { readonly pair: TwinPair } | { readonly reason: string };

const LABEL =
  'Twin of a label or description rule of packages/contracts (labelSchema, DescriptionInputSchema and the limits of ABSOLUTE), which the API parses before it writes. Not one of the pairs adoption plan section 4.4 names, so not compared here.';
const CLOSED_LIST =
  'Twin of a closed list of packages/contracts (roles, kinds, fits, rotations, transitions, colours, scopes, app types), which the API parses before it writes. Not one of the pairs adoption plan section 4.4 names, so not compared here.';
const BOUND =
  'Twin of a bound of packages/contracts (canvas, content rectangle, working hours, sound volume, durations, app settings, time zone, the pairing client key, the idempotency key), which the API parses before it writes. Not one of the pairs adoption plan section 4.4 names, so not compared here.';
const DIRECTORY_SIZE =
  'Twin of DIRECTORY_SETTINGS_MAX_BYTES of packages/contracts/src/directory.ts (0031), which DirectorySettingsSchema holds inside AppContentSchema; the apps routes (apps/api/src/routes/apps.ts) parse every create and edit with it (AppCreateSchema, AppPatchSchema) before they write. The contract counts the bytes of the JSON text and stops 2,048 under the database, which counts the bytes of the jsonb, so the database is never the stricter. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0031.integration.test.ts measures the margin on the largest directory the contract takes.';
const SERVER_VALUE =
  'Holds what the server, the media worker or the identity provider produces (a hash, token, code, key, size, status, sequence number, position or manifest), never a request field that a contract parses; a violation is a bug in that code, a 500.';
const WEB_ADDRESS =
  "The scheme part of the web page address rule of packages/contracts/src/web-page.ts (checkWebAddress, StoredWebAddressSchema: https only, stored as its canonical href), which the API applies to every write (CMS-18 step 3; no route writes a web page yet). The database checks only that a web row's url is a string beginning with https://, so it is never the stricter side of a canonical address. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0024.integration.test.ts holds the database side.";
const ROW_STATE =
  'Ties columns of one row together as the server writes them (a pair set together, a status and the fields it needs); no contract parses that combination.';
const PLAYER_UPDATE =
  "Holds what TINNOX's staff update tool writes (a product, a channel, a release's sequence, manifest hash and key set version; docs/linux-player-update-design.md section 14.1), or what the alert check stores after it parsed a heartbeat's version string (display_update_alerted_shape): never a request field that a contract parses for a route. The product, sequence and hash rules are those of packages/contracts/src/player-update.ts, which the API's pointer answer is parsed with. A violation is refused to staff by the tool, or is a bug, a 500.";
const EMERGENCY =
  'Twin of a rule of packages/contracts/src/emergency.ts (EMERGENCY_SEVERITIES, EMERGENCY_SCOPES, the heading and body limits, EMERGENCY_MAX_DURATION_MINUTES), which the trigger route of step 3 (CMS-14; no route writes these tables yet) will parse before it writes. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0020.integration.test.ts holds the same limits on the database side, restated there and pinned in packages/contracts/src/emergency.test.ts. The contract counts UTF-16 code units and the database characters, so the database is never the stricter.';
const PLAY_RECORD =
  'Twin of a bound or closed list of packages/contracts/src/playback.ts (PlayRecordSchema: the item index, zone, duration and plays bounds, PLAY_RECORD_ENDS, PLAY_RECORD_OBSCURED, PLAY_RECORD_CLOCKS; PLAYBACK_EVIDENCE_TYPES), which POST /player/plays of step 3 (CMS-16; no route writes these tables yet) will check for each record before it writes, dropping and counting a record that fails. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0021.integration.test.ts holds the same bounds on the database side, restated there and pinned in packages/contracts/src/playback.test.ts.';
const PLAY_BATCH =
  'Holds the counts the server writes for a stored play batch (records stored, records dropped, whether the display was over its daily limit), or the bound of the batch contract of packages/contracts/src/playback.ts (PLAY_BATCH_MAX_RECORDS; `lost` from zero), which POST /player/plays of step 3 (CMS-16; no route writes these tables yet) will parse before it writes. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0021.integration.test.ts holds the same bounds on the database side.';
const LICENCE =
  "Holds what the two writers of licence_grant write: TINNOX's staff licence commands (0026; docs/licence-phase-1-build-spec.md sections 4.1 and 5; written by scripts/lib/licence-records.ts and the licence-end command), and sec.licence_grant_paid, which the API calls for a paid Stripe invoice and which takes the plan and the screens from the offer staff wrote and works the period out itself (0043; docs/licence-stripe-design.md section 5.2). Never a request field that a contract parses for a route: tinnox_app cannot write licence_grant. The number's shape, the plan and reason lists, the screens bound and the longest term are those of packages/contracts/src/licence.ts (LICENCE_NUMBER_PATTERN, LICENCE_PLANS, LICENCE_REASONS, LICENCE_SCREENS_MAX, LICENCE_TERM_MAX_DAYS); 0029 adds the trial's reason and caps (LICENCE_TRIAL_SCREENS_MAX and LICENCE_TRIAL_DAYS of the same file; the 32 days are 30 days after the start day plus the rest of the first day and a clock change, docs/licence-trials-design.md section 4.1), held on the database side by packages/db/test/migration-0029.integration.test.ts; the two lengths are those of --request-ref and --executed-by in scripts/lib/provision-args.ts, and the first is StripeInvoiceNumberSchema's too (packages/contracts/src/licence-payment.ts); an end before its start is refused, and an end at its start is a void licence. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0026.integration.test.ts holds the same limits on the database side, restated there and pinned in packages/contracts/src/licence.test.ts. A violation is refused to staff by the tool, or is a bug, a 500.";
const LICENCE_PAYMENT =
  "Holds what staff agreed with an organisation and its customer in Stripe, which only TINNOX's staff tool may write (0043; docs/licence-stripe-design.md sections 4.1 and 4.2; its commands are licence-offer, licence-offer-withdraw and licence-customer of scripts/lib/provision.ts), or the id of the Stripe invoice that paid for a licence, which only sec.licence_grant_paid writes (section 4.4): never a request field that a contract parses for a route. The interval, amount, currency, purchase order and bank transfer rules and the shapes of the two Stripe ids are those of packages/contracts/src/licence-payment.ts (LICENCE_INTERVALS, LicenceOfferAmountSchema, LICENCE_OFFER_CURRENCY, LICENCE_PURCHASE_ORDER_MAX, LicenceOfferAuditDetailSchema, StripeCustomerIdSchema, StripeInvoiceIdSchema); the plan list, the screens bound and the two lengths are licence_grant's. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0043.integration.test.ts holds the same lists and limits on the database side, restated there and pinned in packages/contracts/src/licence-payment.test.ts and licence.test.ts. A violation is refused to staff by the tool, or is a bug, a 500.";
const DELETION =
  "Holds the case number and the basis of a customer's deletion (0044; docs/customer-deletion-design.md, section 5), which only TINNOX's staff tool org-delete writes, after its own parse of the arguments (scripts/lib/org-delete-args.ts): never a request field that a contract parses for a route. The same shape and list stand in packages/contracts/src/deletion.ts, which closes the audit details; packages/db/test/migration-0044.integration.test.ts holds the database side. A violation is a bug in the tool.";
const LICENCE_NOTICE =
  'Holds what the licence notice job writes as the server decides it (0035; docs/licence-email-phase-design.md sections 3.2 and 5.1; written by apps/api/src/licence-notices.ts), never a request field that a contract parses for a route: the kind of a notice is one of LICENCE_NOTICE_KINDS of packages/contracts/src/licence.ts, and the links a contact has been sent are at most LICENCE_CONFIRM_LINKS_MAX of the same file. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/contracts/src/licence.test.ts pins the list and the limit, and packages/db/test/migration-0035.integration.test.ts holds the two CHECKs to the same values. A violation is a bug in the job, a 500.';
const LICENCE_CONTACT_ADDRESS =
  "Holds the address of a licence contact, which only TINNOX's staff commands write (0035; docs/licence-email-phase-design.md section 3.1; licence-contact and --contact of org-create and licence-grant): tinnox_app cannot insert a contact or change its address (grants.json), so no route parses one. The staff command parses each address with AlertEmailSchema (contactAddresses, scripts/lib/provision-args.ts), the twin of alert_recipient's same CHECKs (0014), which the pair 'alert address' compares; a pair here would need a store as tinnox_migrator, which this test does not have.";
const WAYFINDING_MAP =
  'Twin of a limit, pattern or closed list of packages/contracts/src/wayfinding-map.ts (WAYFINDING_MAP_NAME_MAX_LENGTH, WAYFINDING_PUBLIC_TITLE_MAX_LENGTH, WAYFINDING_LINK_LABEL_MAX_LENGTH, WAYFINDING_PUBLISH_CONFIRMATIONS) or of the reference rule of packages/contracts/src/wayfinding-v2.ts (WayfindingRefSchema), which the operator routes (apps/api/src/routes/wayfinding.ts; CMS-116 step 2.2) parse before they write, with the schemas of packages/contracts/src/wayfinding-operator.ts built on them. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0027.integration.test.ts holds the same limits on the database side, restated there and pinned in packages/contracts/src/wayfinding-map.test.ts. The contract counts UTF-16 code units and the database characters, and the trimmed rules of the database name only the space, so the database is never the stricter.';
const WAYFINDING_DOCUMENT =
  "Holds what the server produces from an import, never a request field stored as it came: the normalised document the checker passed and the public document derived from it, as JSON text of at most WAYFINDING_V2_LIMITS.maxDocumentBytes (packages/contracts/src/wayfinding-v2.ts) in which no object has a key twice and no string holds a NUL escape or half a surrogate pair (the label rules of packages/contracts/src/wayfinding.ts refuse both, so no checked map holds either; packages/contracts/src/wayfinding-v2.test.ts pins that); the checker's version; and the codes of its warnings (WAYFINDING_V2_WARNING_CODES of packages/domain, held to WAYFINDING_WARNING_CODE_PATTERN and WAYFINDING_VERSION_MAX_WARNING_CODES by packages/domain/src/wayfinding-check-v2.test.ts). The import route (apps/api/src/routes/wayfinding.ts; CMS-116 step 2.2) refuses an upload over the limit before it reads it whole, measures its nesting before it parses it, checks it in a worker (apps/api/src/wayfinding-documents.ts), and holds the normalised text and the public document to the limit again; the publish sets the four publish columns together. A violation is a bug in that code, a 500.";
const WAYFINDING_CLOSURE =
  'Twin of WayfindingClosureCreateSchema of packages/contracts/src/wayfinding-closure.ts, the request of the one route that writes a closure (apps/api/src/routes/wayfinding-closures.ts, 0034): lists of references (WayfindingRefSchema of packages/contracts/src/wayfinding-v2.ts), WAYFINDING_CLOSURE_REASONS and WAYFINDING_CLOSURE_MAX_REFS of packages/contracts/src/wayfinding-map.ts; the route itself refuses an end that is not after the start, by the clock of the database. Not one of the pairs adoption plan section 4.4 names, so not compared here; packages/db/test/migration-0027.integration.test.ts holds the database side, and packages/contracts/src/wayfinding-closure.test.ts and wayfinding-map.test.ts the contract.';

const AUDIT =
  'An audit_event field, written by the audit writer from the closed shapes of packages/contracts (AuditEventShapes), never from a request.';

/** Keyed by schema, table and constraint name, as packages/db/test/catalogue.integration.test.ts keys its registers. */
export const CHECK_TWINS: Readonly<Record<string, CheckTwin>> = {
  'public.alert_recipient.alert_recipient_confirmation': { reason: ROW_STATE },
  'public.alert_recipient.alert_recipient_email_length': { pair: 'alert address' },
  'public.alert_recipient.alert_recipient_email_shape': { pair: 'alert address' },
  'public.alert_recipient.alert_recipient_token_length': { reason: SERVER_VALUE },

  'public.app.app_description_length': { reason: LABEL },
  'public.app.app_directory_settings_size': { reason: DIRECTORY_SIZE },
  'public.app.app_fallback_not_a_page': { reason: ROW_STATE },
  'public.app.app_fallback_web_only': { reason: ROW_STATE },
  'public.app.app_name_length': { reason: LABEL },
  'public.app.app_name_trimmed': { reason: LABEL },
  'public.app.app_settings_shape': { reason: BOUND },
  'public.app.app_type_known': { reason: CLOSED_LIST },
  'public.app.app_web_url_https': { reason: WEB_ADDRESS },

  'public.audit_event.audit_event_action_check': { reason: AUDIT },
  'public.audit_event.audit_event_actor_id_check': { reason: AUDIT },
  'public.audit_event.audit_event_actor_type_check': { reason: AUDIT },
  'public.audit_event.audit_event_detail_check': { reason: AUDIT },
  'public.audit_event.audit_event_object_id_check': { reason: AUDIT },
  'public.audit_event.audit_event_object_type_check': { reason: AUDIT },
  'public.audit_event.audit_event_result_check': { reason: AUDIT },

  'public.billing_account.billing_account_customer_shape': { reason: LICENCE_PAYMENT },

  'public.display.display_alert_offline_minutes_range': { pair: 'offline delay' },
  'public.display.display_canvas_height_check': { reason: BOUND },
  'public.display.display_canvas_width_check': { reason: BOUND },
  'public.display.display_content_rect_all_or_none': { reason: ROW_STATE },
  'public.display.display_content_rect_in_canvas': { reason: BOUND },
  'public.display.display_default_fit_check': { reason: CLOSED_LIST },
  'public.display.display_deleted_unassigned': { reason: ROW_STATE },
  'public.display.display_description_length': { reason: LABEL },
  'public.display.display_name_check': { reason: LABEL },
  'public.display.display_one_assignment': { reason: ROW_STATE },
  'public.display.display_rotation_known': { reason: CLOSED_LIST },
  'public.display.display_route_check': { reason: CLOSED_LIST },
  // SoundVolumeSchema of packages/contracts/src/display.ts
  'public.display.display_sound_volume_range': { reason: BOUND },
  'public.display.display_working_hours_shape': { reason: BOUND },

  // heartbeat body activeItemIndex (nonnegative, max playlist items)
  'public.display_delivery.display_delivery_active_item_index_check': { reason: BOUND },
  'public.display_delivery.display_delivery_active_pair': { reason: ROW_STATE },
  // heartbeat body errors (array, max heartbeat errors)
  'public.display_delivery.display_delivery_last_errors_check': { reason: BOUND },
  'public.display_delivery.display_delivery_last_seq_check': { reason: SERVER_VALUE },
  // heartbeat body playerState (PlayerStateSchema)
  'public.display_delivery.display_delivery_player_state_check': { reason: CLOSED_LIST },
  // the runs and their count, as reduceRuns (packages/domain) works them out (0040)
  'public.display_delivery.display_delivery_recent_runs_shape': { reason: SERVER_VALUE },
  'public.display_delivery.display_delivery_reported_emergency_needs_v2': { reason: ROW_STATE },
  'public.display_delivery.display_delivery_reported_schema_version_range': { reason: BOUND },
  // heartbeat body sound (ReportedSoundSchema, version 4)
  'public.display_delivery.display_delivery_reported_sound_known': { reason: CLOSED_LIST },
  'public.display_delivery.display_delivery_run_returns_range': { reason: SERVER_VALUE },
  'public.display_delivery.display_delivery_staging_check': { reason: SERVER_VALUE },
  'public.display_tag.display_tag_scope_fixed': { reason: SERVER_VALUE },
  'public.display_update.display_update_alerted_pair': { reason: ROW_STATE },
  'public.display_update.display_update_alerted_shape': { reason: PLAYER_UPDATE },

  'public.emergency_message.emergency_message_body_length': { reason: EMERGENCY },
  'public.emergency_message.emergency_message_body_line_breaks': { reason: EMERGENCY },
  'public.emergency_message.emergency_message_clear_before_expiry': { reason: ROW_STATE },
  'public.emergency_message.emergency_message_clear_pair': { reason: ROW_STATE },
  'public.emergency_message.emergency_message_expiry_window': { reason: EMERGENCY },
  'public.emergency_message.emergency_message_heading_length': { reason: EMERGENCY },
  'public.emergency_message.emergency_message_heading_one_line': { reason: EMERGENCY },
  'public.emergency_message.emergency_message_idempotency_key_shape': { reason: BOUND },
  'public.emergency_message.emergency_message_scope_known': { reason: EMERGENCY },
  'public.emergency_message.emergency_message_severity_known': { reason: EMERGENCY },

  'public.folder.folder_name_length': { reason: LABEL },
  'public.folder.folder_name_trimmed': { reason: LABEL },

  // heartbeat body size
  'public.heartbeat_log.heartbeat_log_payload_check': { reason: BOUND },
  'public.heartbeat_log.heartbeat_log_seq_check': { reason: SERVER_VALUE },

  'public.layout.layout_description_length': { reason: LABEL },
  'public.layout.layout_name_length': { reason: LABEL },
  'public.layout.layout_name_trimmed': { reason: LABEL },
  'public.layout_zone.layout_zone_in_bounds': { pair: 'layout zones' },
  'public.layout_zone.layout_zone_name_length': { reason: LABEL },
  'public.layout_zone.layout_zone_name_trimmed': { reason: LABEL },
  'public.layout_zone.layout_zone_position_range': { pair: 'layout zones' },

  'public.licence_grant.licence_grant_created_by_length': { reason: LICENCE },
  'public.licence_grant.licence_grant_invoice_shape': { reason: LICENCE_PAYMENT },
  'public.licence_grant.licence_grant_number_shape': { reason: LICENCE },
  'public.licence_grant.licence_grant_payment': { reason: ROW_STATE },
  'public.licence_grant.licence_grant_period_order': { reason: LICENCE },
  'public.licence_grant.licence_grant_plan_known': { reason: LICENCE },
  'public.licence_grant.licence_grant_reason_known': { reason: LICENCE },
  'public.licence_grant.licence_grant_request_ref_length': { reason: LICENCE },
  'public.licence_grant.licence_grant_screens_range': { reason: LICENCE },
  'public.licence_grant.licence_grant_term_max': { reason: LICENCE },
  'public.licence_grant.licence_grant_trial_screens': { reason: LICENCE },
  'public.licence_grant.licence_grant_trial_term': { reason: LICENCE },
  'public.licence_offer.licence_offer_amount_range': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_created_by_length': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_currency_aud': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_follows_another': { reason: ROW_STATE },
  'public.licence_offer.licence_offer_interval_known': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_plan_known': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_purchase_order_length': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_request_ref_length': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_screens_range': { reason: LICENCE_PAYMENT },
  'public.licence_offer.licence_offer_transfer_yearly': { reason: LICENCE_PAYMENT },

  'public.licence_contact.licence_contact_confirmation': { reason: ROW_STATE },
  'public.licence_contact.licence_contact_email_length': { reason: LICENCE_CONTACT_ADDRESS },
  'public.licence_contact.licence_contact_email_shape': { reason: LICENCE_CONTACT_ADDRESS },
  'public.licence_contact.licence_contact_links_range': { reason: LICENCE_NOTICE },
  'public.licence_contact.licence_contact_token_length': { reason: SERVER_VALUE },
  'public.licence_notice.licence_notice_attempt_order': { reason: ROW_STATE },
  'public.licence_notice.licence_notice_attempts_range': { reason: SERVER_VALUE },
  'public.licence_notice.licence_notice_closed_order': { reason: ROW_STATE },
  'public.licence_notice.licence_notice_closed_parked': { reason: ROW_STATE },
  'public.licence_notice.licence_notice_display_parked': { reason: ROW_STATE },
  'public.licence_notice.licence_notice_kind_known': { reason: LICENCE_NOTICE },
  'public.licence_notice.licence_notice_recipients_range': { reason: SERVER_VALUE },
  'public.licence_notice.licence_notice_sent': { reason: ROW_STATE },
  'public.licence_notice.licence_notice_sent_order': { reason: ROW_STATE },

  'public.login_state.login_state_code_verifier_check': { reason: SERVER_VALUE },
  'public.login_state.login_state_nonce_check': { reason: SERVER_VALUE },
  // returnTo query, .max(200)
  'public.login_state.login_state_return_to_check': { reason: BOUND },
  'public.login_state.login_state_state_hash_check': { reason: SERVER_VALUE },

  'public.media.media_availability_order': { pair: 'media window' },
  'public.media.media_availability_year': { pair: 'media window' },
  'public.media.media_bytes_check': { reason: SERVER_VALUE },
  'public.media.media_codec_check': { reason: SERVER_VALUE },
  'public.media.media_default_duration_images_only': { reason: ROW_STATE },
  'public.media.media_default_duration_range': { reason: BOUND },
  'public.media.media_description_length': { reason: LABEL },
  'public.media.media_document_pages': { reason: ROW_STATE },
  'public.media.media_document_type': { reason: ROW_STATE },
  'public.media.media_duration_ms_check': { reason: SERVER_VALUE },
  'public.media.media_error_code_check': { reason: SERVER_VALUE },
  'public.media.media_error_detail_check': { reason: SERVER_VALUE },
  'public.media.media_failed_has_code': { reason: ROW_STATE },
  'public.media.media_height_check': { reason: SERVER_VALUE },
  'public.media.media_kind_check': { reason: SERVER_VALUE },
  'public.media.media_mime_type_check': { reason: SERVER_VALUE },
  'public.media.media_name_length': { reason: LABEL },
  // upload file name, 1 to 255 characters
  'public.media.media_original_name_check': { reason: BOUND },
  'public.media.media_page_shape': { reason: ROW_STATE },
  'public.media.media_ready_is_complete': { reason: ROW_STATE },
  'public.media.media_sha256_check': { reason: SERVER_VALUE },
  'public.media.media_status_check': { reason: SERVER_VALUE },
  'public.media.media_storage_key_in_own_org': { reason: SERVER_VALUE },
  'public.media.media_thumb_storage_key_in_own_org': { reason: SERVER_VALUE },
  'public.media.media_width_check': { reason: SERVER_VALUE },
  'public.media_tag.media_tag_scope_fixed': { reason: SERVER_VALUE },

  'public.member_invite.member_invite_email_length': { pair: 'invite address' },
  'public.member_invite.member_invite_email_shape': { pair: 'invite address' },
  'public.member_invite.member_invite_fulfilled': { reason: ROW_STATE },
  'public.member_invite.member_invite_name_length': { reason: LABEL },
  'public.member_invite.member_invite_name_trimmed': { reason: LABEL },
  'public.member_invite.member_invite_open': { reason: ROW_STATE },
  'public.member_invite.member_invite_role_known': { reason: CLOSED_LIST },
  'public.member_invite.member_invite_status_known': { reason: SERVER_VALUE },

  'public.membership.membership_display_name_length': { reason: LABEL },
  'public.membership.membership_display_name_trimmed': { reason: LABEL },
  'public.membership.membership_not_removed_by_self': { reason: ROW_STATE },
  'public.membership.membership_oidc_sub_check': { reason: SERVER_VALUE },
  'public.membership.membership_removed_pair': { reason: ROW_STATE },
  'public.membership.membership_role_known': { reason: CLOSED_LIST },

  'public.organization.organization_deletion_basis_known': { reason: DELETION },
  'public.organization.organization_deletion_closed': { reason: ROW_STATE },
  'public.organization.organization_deletion_notice': { reason: ROW_STATE },
  'public.organization.organization_deletion_notice_ref_format': { reason: DELETION },
  'public.organization.organization_deletion_notice_route': { reason: ROW_STATE },
  'public.organization.organization_deletion_order': { reason: ROW_STATE },
  'public.organization.organization_deletion_ref_format': { reason: DELETION },
  'public.organization.organization_deletion_start': { reason: ROW_STATE },
  'public.organization.organization_name_check': { reason: LABEL },

  'public.pairing_session.pairing_session_claim_fields': { reason: ROW_STATE },
  'public.pairing_session.pairing_session_client_key_check': { reason: BOUND },
  'public.pairing_session.pairing_session_code_check': { reason: SERVER_VALUE },
  'public.pairing_session.pairing_session_completed_fields': { reason: ROW_STATE },
  'public.pairing_session.pairing_session_failed_attempts_check': { reason: SERVER_VALUE },
  'public.pairing_session.pairing_session_polling_token_hash_check': { reason: SERVER_VALUE },
  'public.pairing_session.pairing_session_status_check': { reason: SERVER_VALUE },

  'public.play_batch.play_batch_dropped_range': { reason: PLAY_BATCH },
  'public.play_batch.play_batch_lost_range': { reason: PLAY_BATCH },
  'public.play_batch.play_batch_over_limit_stores_nothing': { reason: ROW_STATE },
  'public.play_batch.play_batch_records_range': { reason: PLAY_BATCH },
  'public.play_batch.play_batch_size': { reason: PLAY_BATCH },
  'public.play_day.play_day_aligned': { reason: SERVER_VALUE },
  'public.play_day.play_day_counted': { reason: ROW_STATE },
  'public.play_day.play_day_figures': { reason: SERVER_VALUE },
  'public.play_day.play_day_one_item': { reason: SERVER_VALUE },
  'public.play_quarter.play_quarter_aligned': { reason: SERVER_VALUE },
  'public.play_quarter.play_quarter_counted': { reason: ROW_STATE },
  'public.play_quarter.play_quarter_figures': { reason: SERVER_VALUE },
  'public.play_quarter.play_quarter_one_item': { reason: SERVER_VALUE },
  'public.play_record.play_record_clock_known': { reason: PLAY_RECORD },
  'public.play_record.play_record_duration_range': { reason: PLAY_RECORD },
  'public.play_record.play_record_end_reason_known': { reason: PLAY_RECORD },
  'public.play_record.play_record_evidence_type_known': { reason: PLAY_RECORD },
  'public.play_record.play_record_item_index_range': { reason: PLAY_RECORD },
  'public.play_record.play_record_obscured_known': { reason: PLAY_RECORD },
  'public.play_record.play_record_one_item': { reason: SERVER_VALUE },
  'public.play_record.play_record_plays_range': { reason: PLAY_RECORD },
  'public.play_record.play_record_time_uncertain_clock': { reason: ROW_STATE },
  'public.play_record.play_record_zone_range': { reason: PLAY_RECORD },

  'public.player_channel.player_channel_keyset_range': { reason: PLAYER_UPDATE },
  'public.player_channel.player_channel_name_shape': { reason: PLAYER_UPDATE },
  'public.player_channel.player_channel_product_shape': { reason: PLAYER_UPDATE },

  'public.player_registration.player_registration_revocation_pair': { reason: ROW_STATE },
  'public.player_registration.player_registration_revoked_reason_check': { reason: SERVER_VALUE },
  'public.player_registration.player_registration_token_hash_check': { reason: SERVER_VALUE },

  'public.player_release.player_release_keyset_range': { reason: PLAYER_UPDATE },
  'public.player_release.player_release_manifest_shape': { reason: PLAYER_UPDATE },
  'public.player_release.player_release_product_shape': { reason: PLAYER_UPDATE },
  'public.player_release.player_release_sequence_range': { reason: PLAYER_UPDATE },

  'public.playlist.playlist_description_length': { reason: LABEL },
  'public.playlist.playlist_name_check': { reason: LABEL },
  'public.playlist.playlist_transition_known': { reason: CLOSED_LIST },
  'public.playlist_item.playlist_item_app_shape': { reason: ROW_STATE },
  'public.playlist_item.playlist_item_duration_ms_check': { reason: BOUND },
  'public.playlist_item.playlist_item_fit_check': { reason: CLOSED_LIST },
  'public.playlist_item.playlist_item_not_a_page': { reason: ROW_STATE },
  'public.playlist_item.playlist_item_one_source': { reason: ROW_STATE },
  'public.playlist_item.playlist_item_page_exceptions_shape': { reason: BOUND },
  'public.playlist_item.playlist_item_position_check': { reason: SERVER_VALUE },

  'public.publication.publication_idempotency_key_check': { reason: BOUND },
  'public.publication.publication_manifest_shape': { reason: SERVER_VALUE },
  'public.publication_asset.publication_asset_position_check': { reason: SERVER_VALUE },
  'public.publication_map_asset.publication_map_asset_position_range': { reason: SERVER_VALUE },

  'public.schedule.schedule_description_length': { reason: LABEL },
  'public.schedule.schedule_name_length': { reason: LABEL },
  'public.schedule.schedule_name_trimmed': { reason: LABEL },
  'public.schedule_event.schedule_event_dates_order': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_dates_year': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_days_shape': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_end_format': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_not_empty': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_one_content': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_position_range': { pair: 'schedule events' },
  'public.schedule_event.schedule_event_start_format': { pair: 'schedule events' },

  'public.session.session_csrf_token_check': { reason: SERVER_VALUE },
  'public.session.session_id_hash_check': { reason: SERVER_VALUE },
  'public.session.session_id_token_check': { reason: SERVER_VALUE },

  'public.site.site_name_check': { reason: LABEL },
  'public.site.site_timezone_check': { reason: BOUND },

  'public.tag.tag_colour_known': { reason: CLOSED_LIST },
  'public.tag.tag_name_length': { reason: LABEL },
  'public.tag.tag_name_trimmed': { reason: LABEL },
  'public.tag.tag_scope_known': { reason: CLOSED_LIST },

  'public.wayfinding_closure.wayfinding_closure_clear_pair': { reason: ROW_STATE },
  'public.wayfinding_closure.wayfinding_closure_cleared_after_creation': { reason: ROW_STATE },
  'public.wayfinding_closure.wayfinding_closure_connector_refs_shape': {
    reason: WAYFINDING_CLOSURE,
  },
  'public.wayfinding_closure.wayfinding_closure_path_refs_shape': { reason: WAYFINDING_CLOSURE },
  'public.wayfinding_closure.wayfinding_closure_period_order': { reason: WAYFINDING_CLOSURE },
  'public.wayfinding_closure.wayfinding_closure_reason_known': { reason: WAYFINDING_CLOSURE },
  'public.wayfinding_closure.wayfinding_closure_refs_count': { reason: WAYFINDING_CLOSURE },

  'public.wayfinding_link.wayfinding_link_label_length': { reason: WAYFINDING_MAP },
  'public.wayfinding_link.wayfinding_link_label_trimmed': { reason: WAYFINDING_MAP },
  'public.wayfinding_link.wayfinding_link_revoke_pair': { reason: ROW_STATE },
  'public.wayfinding_link.wayfinding_link_revoked_after_creation': { reason: ROW_STATE },
  'public.wayfinding_link.wayfinding_link_start_ref_shape': { reason: WAYFINDING_MAP },
  'public.wayfinding_link.wayfinding_link_token_shape': { reason: SERVER_VALUE },

  'public.wayfinding_link_day.wayfinding_link_day_opens_positive': { reason: SERVER_VALUE },

  'public.wayfinding_map.wayfinding_map_name_length': { reason: WAYFINDING_MAP },
  'public.wayfinding_map.wayfinding_map_name_trimmed': { reason: WAYFINDING_MAP },
  'public.wayfinding_map.wayfinding_map_public_title_length': { reason: WAYFINDING_MAP },
  'public.wayfinding_map.wayfinding_map_public_title_one_line': { reason: WAYFINDING_MAP },
  'public.wayfinding_map.wayfinding_map_public_title_trimmed': { reason: WAYFINDING_MAP },

  'public.wayfinding_map_version.wayfinding_map_version_checker_version_range': {
    reason: WAYFINDING_DOCUMENT,
  },
  'public.wayfinding_map_version.wayfinding_map_version_document_json': {
    reason: WAYFINDING_DOCUMENT,
  },
  'public.wayfinding_map_version.wayfinding_map_version_document_size': {
    reason: WAYFINDING_DOCUMENT,
  },
  'public.wayfinding_map_version.wayfinding_map_version_public_document_json': {
    reason: WAYFINDING_DOCUMENT,
  },
  'public.wayfinding_map_version.wayfinding_map_version_public_document_size': {
    reason: WAYFINDING_DOCUMENT,
  },
  'public.wayfinding_map_version.wayfinding_map_version_publish_confirmation_known': {
    reason: WAYFINDING_MAP,
  },
  'public.wayfinding_map_version.wayfinding_map_version_publish_together': { reason: ROW_STATE },
  'public.wayfinding_map_version.wayfinding_map_version_published_after_import': {
    reason: ROW_STATE,
  },
  'public.wayfinding_map_version.wayfinding_map_version_warning_codes_shape': {
    reason: WAYFINDING_DOCUMENT,
  },
};

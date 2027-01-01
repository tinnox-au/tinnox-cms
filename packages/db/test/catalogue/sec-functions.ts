/**
 * Register of the functions in schema `sec`, read by catalogue.integration.test.ts, which fails
 * when it differs from the migrated schema (AG-1.16). A new or changed function is added here
 * with its result type and one line saying why it must run as tinnox_definer; whether the reason
 * is good stays with the reviewer (a new cross-organisation read is High until justified).
 */
export interface SecFunction {
  /**
   * `pg_get_function_result`: what the function hands back to tinnox_app. Pinned so that a wider
   * result is a visible diff here, not only a line in a migration (AG-1.14, AG-1.20, EAX-11).
   */
  readonly returns: string;
  /**
   * True when it reads or writes rows that `app.org_id` does not select: rows of any
   * organisation, or of a table that has no organisation. False when it refuses to run without
   * an organisation context and stays inside it. catalogue.integration.test.ts calls every
   * function: one marked true must not refuse a call with no organisation, and one marked false
   * must, and must answer as if no other organisation had any row. secInsideProblems there lists
   * what those calls do not see, so a reviewer still reads the body of a function marked false.
   */
  readonly crossOrg: boolean;
  /** Why it runs as tinnox_definer, and what keeps it narrow. */
  readonly why: string;
}

const DEVICE = 'TABLE(registration_id uuid, org_id uuid, display_id uuid)';

/** Keyed by `regprocedure`: schema, name and argument types. */
export const SEC_FUNCTIONS: Readonly<Record<string, SecFunction>> = {
  'sec.alert_recipient_by_token_hash(bytea)': {
    returns: 'TABLE(org_id uuid, recipient_id uuid)',
    crossOrg: true,
    why: 'A confirmation link is opened by someone with no session, so the organisation is unknown until the token is found. Returns the organisation and id of an unexpired, unconfirmed address, never the address.',
  },
  'sec.audit_unscoped(text,text,text,text,text,text,jsonb)': {
    returns: 'void',
    crossOrg: true,
    why: 'An event before the organisation is known (a sign-in with no membership, a rejected device token) has no org_id, and the tenant policy refuses such a row to tinnox_app. Inserts one row and returns nothing.',
  },
  'sec.billing_org_by_customer(text)': {
    returns: 'TABLE(org_id uuid)',
    crossOrg: true,
    why: 'A message from Stripe names a customer and no organisation, so the organisation is unknown until the customer is found (0043; docs/licence-stripe-design.md section 6.3, step 4, item 9). A cross-organisation read of ids only: takes a Stripe customer id and returns the one organisation that staff linked it to, or no row. The id is no secret and proves nothing by itself: the route calls this with the customer of an invoice it has read back from Stripe.',
  },
  'sec.device_by_registration_id(uuid)': {
    returns: DEVICE,
    crossOrg: true,
    why: 'A signed player media URL names a registration and carries no credential; the API calls this after it has verified the signature. Returns the ids of an active registration only.',
  },
  'sec.device_by_token_hash(bytea)': {
    returns: DEVICE,
    crossOrg: true,
    why: 'A player request carries only its device token: the organisation comes from the registration the hash finds. Returns the ids of an active registration only.',
  },
  'sec.display_alert_orgs()': {
    returns: 'TABLE(org_id uuid)',
    crossOrg: true,
    why: "The alert check, the licence notice job (0035; docs/licence-email-phase-design.md section 5.2) and the copy episodes job (0040; docs/licence-copied-players-design.md section 6.4) run with no session and visit every organisation; the file command org-files-delete (apps/api/src/org-files-delete.ts, CMS-195) looks up in it the one organisation a person named on the server; organization is under the tenant policy. Returns ids only; every read and write of tenant data then runs inside that organisation's own transaction.",
  },
  'sec.displays_in_use()': {
    returns: 'SETOF uuid',
    crossOrg: false,
    why: "Refuses to run without an organisation context and returns only ids of that organisation's displays: those with a player registration that is not revoked, or with a claimed pairing session that has not been past its expiry for a minute, each once, by the definition of sec.screens_in_use. It takes nothing from its caller and returns no other column. A sec function because tinnox_app has no rights on pairing_session, where a claim whose player has not collected its credential is: the parked screens are the screens in use after the first as many as the licences give, in the Screens list's order, and without the claims a parked screen would move up into a live screen's slot while that screen's replacement player waits to collect (0028; docs/licence-parked-screens-design.md section 3.6).",
  },
  'sec.heartbeat_log_purge(integer)': {
    returns: 'integer',
    crossOrg: true,
    why: 'Housekeeping removes heartbeat history of every organisation by age (at least one hour). Returns a count.',
  },
  'sec.licence_contact_by_token_hash(bytea)': {
    returns: 'TABLE(org_id uuid, contact_id uuid)',
    crossOrg: true,
    why: 'A licence contact confirms its address from a link opened by someone with no session, so the organisation is unknown until the token is found (0035; docs/licence-email-phase-design.md section 5.3, item 22). A cross-organisation read of ids only: takes the SHA-256 of the token and returns the organisation and contact id of an unconfirmed contact whose link has not expired, never the address; unknown, used and expired tokens return no row.',
  },
  'sec.licence_grant_paid(uuid,text,text,text,bigint,text,text,text)': {
    returns:
      'TABLE(outcome text, refusal text, licence_number text, plan text, screens integer, starts_at timestamp with time zone, ends_at timestamp with time zone)',
    crossOrg: false,
    why: "Refuses to run without an organisation context, takes no organisation from its caller and names the context's own in every statement. A sec function because tinnox_app holds no write on licence_grant and reads nothing of an offer's terms: it writes the licence of one paid Stripe invoice, once, from an offer that staff wrote for that organisation and have not withdrawn, on the offer's plan and screens, never further ahead than its limit (0043; docs/licence-stripe-design.md sections 5.1 to 5.3, item 8). It takes the API's word that the invoice is paid: what a compromised API process could switch on with it is in section 10.2 (item 28). Returns the licence it wrote, the number of the one the invoice already has, or why it wrote none.",
  },
  'sec.login_state_put(bytea,text,text,text,integer)': {
    returns: 'void',
    crossOrg: true,
    why: 'A sign-in that has not finished has no organisation, and tinnox_app has no rights on login_state. Stores one state under its hash.',
  },
  'sec.login_state_take(bytea)': {
    returns: 'TABLE(code_verifier text, nonce text, return_to text)',
    crossOrg: true,
    why: 'The sign-in callback redeems its state before the subject, and so the organisation, is known. Returns and deletes the one unexpired row with this hash.',
  },
  'sec.media_processing_jobs(integer)': {
    returns: 'TABLE(media_id uuid, org_id uuid, created_at timestamp with time zone)',
    crossOrg: true,
    why: 'After a restart the API must find the media still waiting for the worker in every organisation. Returns ids and the upload time; every change to a row then runs inside withOrg.',
  },
  'sec.membership_by_oidc_sub(text)': {
    returns: 'TABLE(membership_id uuid, org_id uuid, role text, org_name text)',
    crossOrg: true,
    why: 'The organisation of a verified subject is the thing being looked up. Returns that one active member, or no row.',
  },
  'sec.pairing_cancel_claims(uuid)': {
    returns: 'uuid[]',
    crossOrg: false,
    why: 'Refuses to run without an organisation context and touches only claims of a display of that organisation. A sec function because tinnox_app has no rights on pairing_session.',
  },
  'sec.pairing_claim(text,uuid,uuid,integer,integer)': {
    returns:
      'TABLE(outcome text, pairing_id uuid, replaced_registration_id uuid, cancelled_pairing_ids uuid[])',
    crossOrg: false,
    why: 'Refuses to run without an organisation context; the member and the display must belong to it, and the display must not be deleted. A sec function because a pending code belongs to no organisation yet and tinnox_app has no rights on pairing_session or pairing_claim_failure.',
  },
  'sec.pairing_complete(uuid,bytea,bytea)': {
    returns: 'TABLE(outcome text, registration_id uuid, org_id uuid, display_id uuid)',
    crossOrg: true,
    why: 'The player has no credential yet: the organisation comes from the claimed pairing session, found by its id and polling-token hash. Creates the one registration of that claim.',
  },
  'sec.pairing_create(text,bytea,text,integer,integer,integer)': {
    returns: 'TABLE(outcome text, pairing_id uuid, expires_at timestamp with time zone)',
    crossOrg: true,
    why: 'An unpaired player asks for a code before any organisation is involved. Inserts one pending session, rate-limited per client key.',
  },
  'sec.pairing_poll(uuid,bytea,integer)': {
    returns: 'TABLE(outcome text, expires_at timestamp with time zone)',
    crossOrg: true,
    why: 'The waiting player polls with its polling token only. Returns the state of its own session and nothing of the organisation that claimed it.',
  },
  'sec.pairing_purge(integer)': {
    returns: 'integer',
    crossOrg: true,
    why: 'Housekeeping removes pairing sessions of every organisation, and of none, by age (at least one hour). Returns a count.',
  },
  'sec.play_record_purge(integer,integer)': {
    returns: 'TABLE(batches integer, records integer)',
    crossOrg: true,
    why: "Housekeeping removes the play batches of every organisation, and their records with them, by the age of the server's own receive time (at least nine days, so a replayed batch is still refused by the 8-day window), never by anything a player sent; at most the number of batches asked for (1 to 10 000) a call. It reads only play_batch.id and received_at and play_record.batch, and returns two counts (docs/portal-v2/stage-c-playback-report.md section 5.2). What a compromised runtime role could remove with it is residual RES-122.",
  },
  'sec.play_total_purge(integer,integer)': {
    returns: 'TABLE(quarters integer, days integer)',
    crossOrg: true,
    why: 'Housekeeping removes the running totals of the play records of every organisation by the age of their block (at least nine days, so a block that a record back-dated 8 days could still add to is never removed), at most the number of rows asked for (1 to 100 000) of each table a call. It reads only starts_at of play_quarter and play_day, and returns two counts (docs/portal-v2/stage-c-playback-report.md section 5.7). What a compromised runtime role could remove with it is residual RES-122.',
  },
  'sec.play_totals_add()': {
    returns: 'trigger',
    crossOrg: true,
    why: 'The trigger that adds the play records a statement stored to their totals (play_quarter, play_day), so that tinnox_app needs no INSERT or UPDATE on a total and cannot write a false one apart from a record. It takes the organisation and the screen from the stored rows, which passed the tenant policy and the keys of play_record, reads no table but the two totals, and returns nothing. PostgreSQL runs it only from a trigger, never by a call, and tinnox_app owns no table to put one on.',
  },
  'sec.player_update_target(text,text,bigint)': {
    returns: 'TABLE(sequence bigint, manifest_sha256 text, keyset_version integer)',
    crossOrg: true,
    why: "player_release and player_channel are TINNOX's own rollout state, the same for every organisation: they have no organisation column and no policy, so tinnox_app has no rights on them. Reads no organisation's rows: it takes the product, channel and pin the pointer route read from the display's own display_update row and returns the one release that channel or pin names and a key set version. A caller that invents the pin can read the manifest hash and key set version of every recorded release of a product that has a channel: nothing of an organisation, and what the public file host shows once the release's files are there, so staff record a release only after they are.",
  },
  'sec.screens_in_use(uuid)': {
    returns: 'integer',
    crossOrg: false,
    why: 'Refuses to run without an organisation context and counts only displays of that organisation: those with a player registration that is not revoked, or with a claimed pairing session that has not been past its expiry for a minute (a collection that began before the expiry may still commit), each once, leaving out the one display its caller names. It takes no organisation from its caller and returns one integer. A sec function because tinnox_app has no rights on pairing_session, where a claim whose player has not collected its credential is: without that half, claims would pass on the last licence while the players are held off the network (0026; docs/licence-phase-1-build-spec.md section 6.2).',
  },
  'sec.session_by_id_hash(bytea,integer)': {
    returns:
      'TABLE(membership_id uuid, org_id uuid, oidc_sub text, role text, org_name text, csrf_token text, created_at timestamp with time zone, expires_at timestamp with time zone)',
    crossOrg: true,
    why: 'Every operator request arrives with a session cookie only: the organisation comes from the session row. Returns the one live session with this hash.',
  },
  'sec.session_create(bytea,text,text,integer,text,timestamp with time zone)': {
    returns:
      'TABLE(outcome text, membership_id uuid, org_id uuid, role text, expires_at timestamp with time zone)',
    crossOrg: true,
    why: 'Sign-in: the organisation comes from the member row of the verified subject and from nowhere else. Creates one session for that member.',
  },
  'sec.session_purge_expired()': {
    returns: 'integer',
    crossOrg: true,
    why: 'Housekeeping clears the ID token of ended sessions and removes old ones in every organisation. Returns a count.',
  },
  'sec.session_revoke(bytea)': {
    returns: 'TABLE(membership_id uuid, org_id uuid, id_token text)',
    crossOrg: true,
    why: "Sign-out ends the session named by the caller's own cookie hash, and tinnox_app has no rights on session. Returns that session's member, organisation and, once, its ID token for the identity provider's logout.",
  },
  'sec.session_revoke_membership(uuid)': {
    returns: 'integer',
    crossOrg: false,
    why: 'Refuses to run without an organisation context and changes only a member of that organisation. A sec function because tinnox_app has no rights on session and no UPDATE on sessions_valid_after.',
  },
  'sec.wayfinding_link_by_token_hash(bytea)': {
    returns: 'TABLE(org_id uuid, link_id uuid, map_id uuid)',
    crossOrg: true,
    why: "A visitor's phone opens a map's public address with the link's token and no session, so the organisation is unknown until the token's hash is found (0027; docs/wayfinding-plan.md sections 6.3 and 7.3). Takes only the SHA-256 of a 256-bit token and returns the organisation, link and map of the one link with that hash, and only while the link is not revoked, its map is not deleted and has a published version, and the organisation's wayfinding is switched on: every other case returns no row, so the route answers them all alike (threat T25). It reads five columns of wayfinding_link and four of wayfinding_map, never the token, a label, a title or a document; the API then reads the public document under row-level security inside the organisation named.",
  },
};

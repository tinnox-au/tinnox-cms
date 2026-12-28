/**
 * Typed wrappers for the SECURITY DEFINER functions in schema `sec`
 * (db/migrations/0002_security_functions.sql; sessions and members changed by
 * 0013_roles_and_members.sql). They take hashes, never raw secrets: hash a token
 * with `sha256` before calling.
 */
import { createHash } from 'node:crypto';
// Types only (D19): the audit vocabulary has one source, packages/contracts/src/audit.ts. Lint
// refuses a value import here, so nothing of that package, zod included, loads with this one.
import type {
  AuditAction,
  AuditEventOf,
  LicencePaymentMethod,
  LicencePaymentRefusal,
  LicencePlan,
} from '@tinnox/contracts';
import { noteAuditRow } from './audit-note.ts';
import {
  drawLicenceNumber,
  LICENCE_NUMBER_DRAWS,
  type LicenceNumberDraw,
} from './licence-number.ts';
import { listingOf, type Listing } from './listing.ts';
import { mintOrgId } from './org-id.ts';
import type { Database } from './database.ts';
import { statementsOf } from './pre-org.ts';
import {
  poolAsTx,
  type Autocommit,
  type OrgId,
  type OrgReadTx,
  type OrgTx,
  type PreOrgTx,
} from './tx.ts';

/**
 * What a lookup takes: any handle. It reads before the organisation is known, or its one
 * statement is complete by itself, so the handle of `poolAsTx` will do, and so will a
 * transaction of either kind.
 * The cross-organisation wrappers take it too; lint holds them (residual RES-08 in
 * docs/security/controls.json).
 */
export type AnyScope = Autocommit | PreOrgTx;

/** SHA-256 digest as a Buffer, the form stored in *_hash columns. */
export function sha256(value: string | Uint8Array): Buffer {
  return createHash('sha256').update(value).digest();
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  throw new Error('expected a timestamp from the database');
}

function only<R>(rows: R[]): R | null {
  return rows[0] ?? null;
}

export interface MembershipLookup {
  readonly membershipId: string;
  /**
   * A plain string, not an `OrgId`: the subject is whatever the caller passed, so this lookup
   * proves no credential, and nothing enters an organisation on its word.
   */
  readonly orgId: string;
  readonly role: string;
  readonly orgName: string;
}

export async function membershipByOidcSub(
  db: AnyScope,
  oidcSub: string,
): Promise<MembershipLookup | null> {
  const { rows } = await statementsOf(db).query<{
    membership_id: string;
    org_id: string;
    role: string;
    org_name: string;
  }>('SELECT membership_id, org_id, role, org_name FROM sec.membership_by_oidc_sub($1)', [oidcSub]);
  const r = only(rows);
  return r === null
    ? null
    : { membershipId: r.membership_id, orgId: r.org_id, role: r.role, orgName: r.org_name };
}

export interface LoginState {
  readonly codeVerifier: string;
  readonly nonce: string;
  readonly returnTo: string | null;
}

export async function loginStatePut(
  db: AnyScope,
  input: {
    stateHash: Buffer;
    codeVerifier: string;
    nonce: string;
    returnTo: string | null;
    ttlSeconds: number;
  },
): Promise<void> {
  await statementsOf(db).query('SELECT sec.login_state_put($1, $2, $3, $4, $5)', [
    input.stateHash,
    input.codeVerifier,
    input.nonce,
    input.returnTo,
    input.ttlSeconds,
  ]);
}

/** One-time: a second call with the same hash returns null. */
export async function loginStateTake(db: AnyScope, stateHash: Buffer): Promise<LoginState | null> {
  const { rows } = await statementsOf(db).query<{
    code_verifier: string;
    nonce: string;
    return_to: string | null;
  }>('SELECT code_verifier, nonce, return_to FROM sec.login_state_take($1)', [stateHash]);
  const r = only(rows);
  return r === null
    ? null
    : { codeVerifier: r.code_verifier, nonce: r.nonce, returnTo: r.return_to };
}

/**
 * Outcome of `sec.session_create`. `role` stays a plain string here: at run time this package
 * depends only on `pg`, and from `@tinnox/contracts` it takes types alone, for the audit
 * events (D19). The API narrows the role.
 */
export type SessionCreateResult =
  | {
      readonly outcome: 'created';
      readonly membershipId: string;
      readonly orgId: OrgId;
      readonly role: string;
      readonly expiresAt: string;
    }
  /** The member's sessions were ended after this sign-in was authenticated: sign in again. */
  | { readonly outcome: 'reauth'; readonly membershipId: string; readonly orgId: OrgId }
  /** No member with this subject, or a removed one: the sign-in is refused. */
  | { readonly outcome: 'no_membership' };

/** sec.session_create (0013). authTime: the ID token's auth_time; null when the token has none. */
export async function sessionCreate(
  tx: PreOrgTx,
  input: {
    idHash: Buffer;
    oidcSub: string;
    csrfToken: string;
    ttlSeconds: number;
    idToken: string | null;
    authTime: Date | null;
  },
): Promise<SessionCreateResult> {
  const { rows } = await statementsOf(tx).query<{
    outcome: string;
    membership_id: string | null;
    org_id: string | null;
    role: string | null;
    expires_at: Date | null;
  }>(
    'SELECT outcome, membership_id, org_id, role, expires_at FROM sec.session_create($1, $2, $3, $4, $5, $6)',
    [input.idHash, input.oidcSub, input.csrfToken, input.ttlSeconds, input.idToken, input.authTime],
  );
  if (rows.length !== 1 || rows[0] === undefined) {
    throw new Error('sec.session_create did not return exactly one row');
  }
  const r = rows[0];
  if (r.outcome === 'created' && r.membership_id !== null && r.org_id !== null && r.role !== null) {
    return {
      outcome: 'created',
      membershipId: r.membership_id,
      orgId: mintOrgId(r.org_id),
      role: r.role,
      expiresAt: iso(r.expires_at),
    };
  }
  if (r.outcome === 'reauth' && r.membership_id !== null && r.org_id !== null) {
    return { outcome: 'reauth', membershipId: r.membership_id, orgId: mintOrgId(r.org_id) };
  }
  if (r.outcome === 'no_membership') return { outcome: 'no_membership' };
  throw new Error(`unexpected session_create outcome ${r.outcome}`);
}

export interface SessionLookup {
  readonly membershipId: string;
  readonly orgId: OrgId;
  readonly oidcSub: string;
  readonly role: string;
  readonly orgName: string;
  readonly csrfToken: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/** Returns the live session and records activity, or null when missing, expired, idle or revoked. */
export async function sessionByIdHash(
  db: AnyScope,
  idHash: Buffer,
  idleTimeoutSeconds: number,
): Promise<SessionLookup | null> {
  const { rows } = await statementsOf(db).query<{
    membership_id: string;
    org_id: string;
    oidc_sub: string;
    role: string;
    org_name: string;
    csrf_token: string;
    created_at: Date;
    expires_at: Date;
  }>(
    'SELECT membership_id, org_id, oidc_sub, role, org_name, csrf_token, created_at, expires_at FROM sec.session_by_id_hash($1, $2)',
    [idHash, idleTimeoutSeconds],
    { prepared: true },
  );
  const r = only(rows);
  return r === null
    ? null
    : {
        membershipId: r.membership_id,
        orgId: mintOrgId(r.org_id),
        oidcSub: r.oidc_sub,
        role: r.role,
        orgName: r.org_name,
        csrfToken: r.csrf_token,
        createdAt: iso(r.created_at),
        expiresAt: iso(r.expires_at),
      };
}

/** Ends the session. Returns null when there was no live session. */
export async function sessionRevoke(
  tx: PreOrgTx,
  idHash: Buffer,
): Promise<{ membershipId: string; orgId: OrgId; idToken: string | null } | null> {
  const { rows } = await statementsOf(tx).query<{
    membership_id: string;
    org_id: string;
    id_token: string | null;
  }>('SELECT membership_id, org_id, id_token FROM sec.session_revoke($1)', [idHash]);
  const r = only(rows);
  return r === null
    ? null
    : { membershipId: r.membership_id, orgId: mintOrgId(r.org_id), idToken: r.id_token };
}

/**
 * Ends the session in a statement of its own, with no audit row. The one accepted exception
 * to "a revocation commits with its audit row" (CX-01 residual): the sign-out fallback, when
 * the audited transaction failed and ending the session is still the safe direction. Every
 * other revocation uses `sessionRevoke` on the transaction that also writes the audit row. Returns
 * null when no live session was left to end; otherwise the ID token the session held, which
 * sec.session_revoke gives up once, so the sign-out can still hand it to the identity provider.
 */
export async function sessionRevokeUnaudited(
  db: Database,
  idHash: Buffer,
): Promise<{ idToken: string | null } | null> {
  const { rows } = await poolAsTx(db, {
    opener: 'sessionRevokeUnaudited',
    instead:
      'End the session on the outer tx with sessionRevoke(tx, idHash), and write its audit row on the same tx.',
  }).query<{ id_token: string | null }>('SELECT id_token FROM sec.session_revoke($1)', [idHash]);
  const r = only(rows);
  return r === null ? null : { idToken: r.id_token };
}

/**
 * sec.session_revoke_membership (0013, 0015): ends every live session of the member and sets the
 * member's cut-off, so older sessions and sign-ins authenticated before it are refused. The
 * function locks the member row itself and takes the cut-off once it holds it (never earlier
 * than it was), so a caller need not lock first: a wait for the row is covered (RCX-02). Takes
 * an `OrgTx`: a member of another organisation raises 42501, and so would no organisation
 * context. Returns the number of sessions ended (already expired ones are not).
 */
export async function sessionRevokeMembership(tx: OrgTx, membershipId: string): Promise<number> {
  const { rows } = await tx.query<{ n: number }>('SELECT sec.session_revoke_membership($1) AS n', [
    membershipId,
  ]);
  return rows[0]?.n ?? 0;
}

export async function sessionPurgeExpired(db: AnyScope): Promise<number> {
  const { rows } = await statementsOf(db).query<{ n: number }>(
    'SELECT sec.session_purge_expired() AS n',
  );
  return rows[0]?.n ?? 0;
}

export type PairingCreateResult =
  | { readonly outcome: 'created'; readonly pairingId: string; readonly expiresAt: string }
  | { readonly outcome: 'rate_limited' }
  | { readonly outcome: 'code_collision' };

export async function pairingCreate(
  tx: PreOrgTx,
  input: {
    code: string;
    pollingTokenHash: Buffer;
    /** Opaque rate-limit key, for example an HMAC of the client address. */
    clientKey: string;
    ttlSeconds: number;
    maxSessionsPerClient: number;
    windowSeconds: number;
  },
): Promise<PairingCreateResult> {
  const { rows } = await statementsOf(tx).query<{
    outcome: string;
    pairing_id: string | null;
    expires_at: Date | null;
  }>('SELECT outcome, pairing_id, expires_at FROM sec.pairing_create($1, $2, $3, $4, $5, $6)', [
    input.code,
    input.pollingTokenHash,
    input.clientKey,
    input.ttlSeconds,
    input.maxSessionsPerClient,
    input.windowSeconds,
  ]);
  const r = only(rows);
  if (r === null) throw new Error('sec.pairing_create returned no row');
  if (r.outcome === 'created' && r.pairing_id !== null) {
    return { outcome: 'created', pairingId: r.pairing_id, expiresAt: iso(r.expires_at) };
  }
  if (r.outcome === 'rate_limited' || r.outcome === 'code_collision') return { outcome: r.outcome };
  throw new Error(`unexpected pairing_create outcome ${r.outcome}`);
}

/**
 * `wrong_token_locked` is the wrong token that locked the session (once per session):
 * audit it in the same transaction as the poll. Later polls answer `locked`.
 */
export const PAIRING_POLL_OUTCOMES = [
  'pending',
  'claimed',
  'completed',
  'expired',
  'locked',
  'not_found',
  'wrong_token',
  'wrong_token_locked',
] as const;
export type PairingPollOutcome = (typeof PAIRING_POLL_OUTCOMES)[number];

export async function pairingPoll(
  tx: PreOrgTx,
  input: { pairingId: string; pollingTokenHash: Buffer; maxWrongAttempts: number },
): Promise<{ outcome: PairingPollOutcome; expiresAt: string | null }> {
  const { rows } = await statementsOf(tx).query<{ outcome: string; expires_at: Date | null }>(
    'SELECT outcome, expires_at FROM sec.pairing_poll($1, $2, $3)',
    [input.pairingId, input.pollingTokenHash, input.maxWrongAttempts],
  );
  const r = only(rows);
  if (r === null || !(PAIRING_POLL_OUTCOMES as readonly string[]).includes(r.outcome)) {
    throw new Error('unexpected pairing_poll result');
  }
  return {
    outcome: r.outcome as PairingPollOutcome,
    expiresAt: r.expires_at === null ? null : iso(r.expires_at),
  };
}

export type PairingClaimResult =
  | {
      readonly outcome: 'claimed';
      readonly pairingId: string;
      readonly replacedRegistrationId: string | null;
      /** Older claims of the display, never collected, that this claim cancelled. */
      readonly cancelledPairingIds: readonly string[];
    }
  | { readonly outcome: 'invalid_code' | 'display_not_found' | 'rate_limited' };

/** Takes an `OrgTx`: the organisation of the claim is the one of the transaction. */
export async function pairingClaim(
  tx: OrgTx,
  input: {
    code: string;
    displayId: string;
    membershipId: string;
    maxFailures: number;
    windowSeconds: number;
  },
): Promise<PairingClaimResult> {
  const { rows } = await tx.query<{
    outcome: string;
    pairing_id: string | null;
    replaced_registration_id: string | null;
    cancelled_pairing_ids: string[] | null;
  }>(
    'SELECT outcome, pairing_id, replaced_registration_id, cancelled_pairing_ids FROM sec.pairing_claim($1, $2, $3, $4, $5)',
    [input.code, input.displayId, input.membershipId, input.maxFailures, input.windowSeconds],
  );
  const r = only(rows);
  if (r === null) throw new Error('sec.pairing_claim returned no row');
  if (r.outcome === 'claimed' && r.pairing_id !== null) {
    return {
      outcome: 'claimed',
      pairingId: r.pairing_id,
      replacedRegistrationId: r.replaced_registration_id,
      cancelledPairingIds: r.cancelled_pairing_ids ?? [],
    };
  }
  if (
    r.outcome === 'invalid_code' ||
    r.outcome === 'display_not_found' ||
    r.outcome === 'rate_limited'
  ) {
    return { outcome: r.outcome };
  }
  throw new Error(`unexpected pairing_claim outcome ${r.outcome}`);
}

/**
 * Cancels the display's claims that its player has not collected yet, so none of them
 * can complete. Takes an `OrgTx`, and is called before the transaction touches
 * the display or its registrations. Returns the ids of the cancelled pairing sessions.
 */
export async function pairingCancelClaims(tx: OrgTx, displayId: string): Promise<string[]> {
  const { rows } = await tx.query<{ ids: string[] }>(
    'SELECT sec.pairing_cancel_claims($1) AS ids',
    [displayId],
  );
  return rows[0]?.ids ?? [];
}

/**
 * How many displays of the transaction's organisation use a licence now (0026;
 * docs/licence-phase-1-build-spec.md section 6.2): those with a live player, and those that
 * were claimed and whose player has not collected its credential yet, each once. A claim is
 * counted until a minute after its expiry: a collection that began before the expiry may still
 * commit, and a count in between would otherwise see neither the claim nor the registration.
 * `exceptDisplayId` is left out of the count: the display a claim is for, so that replacing its
 * player is not counted against it. Null leaves nothing out.
 *
 * It needs the organisation and only reads, so it takes the handle of a read, which the handle
 * of a change also is. It takes no lock and does not see a claim that has not committed: a
 * caller that holds a limit to this count takes the 'screen_licence' lock first
 * (withCountedLimit, ./counted-limit.ts). It throws when the function returns no count, so a
 * missing answer is never read as "none in use".
 */
export async function screensInUse(tx: OrgReadTx, exceptDisplayId: string | null): Promise<number> {
  const { rows } = await tx.query<{ in_use: number | null }>(
    'SELECT sec.screens_in_use($1) AS in_use',
    [exceptDisplayId],
  );
  const inUse = rows[0]?.in_use;
  if (typeof inUse !== 'number') throw new Error('sec.screens_in_use returned no count');
  return inUse;
}

/**
 * Which displays of the transaction's organisation use a licence now (0028;
 * docs/licence-parked-screens-design.md section 3.6): the ids screensInUse counts, by the same
 * definition (a live player, or a claim no player has collected yet, until a minute after its
 * expiry), each once and in no order, with nothing left out. The parked screens are worked out
 * from these (apps/api/src/licence.ts), so a screen whose replacement player has not collected
 * yet keeps its place; a pairing claim at the limit asks whether its screen is one of them.
 *
 * It needs the organisation and only reads, so it takes the handle of a read, which the handle
 * of a change also is. It takes no lock and does not see a claim that has not committed.
 */
export async function displaysInUse(tx: OrgReadTx): Promise<string[]> {
  const { rows } = await tx.query<{ display_id: string }>(
    'SELECT display_id FROM sec.displays_in_use() AS display_id',
  );
  return rows.map((row) => row.display_id);
}

export type PairingCompleteResult =
  | {
      readonly outcome: 'completed';
      readonly registrationId: string;
      readonly orgId: OrgId;
      readonly displayId: string;
    }
  | { readonly outcome: 'not_claimable' };

/**
 * Succeeds once per pairing session. Pass the hash of a freshly generated device token.
 * Never replaces an active registration: if the display has one, a newer claim owns it,
 * and this pairing is cancelled and answers `not_claimable`.
 */
export async function pairingComplete(
  tx: PreOrgTx,
  input: { pairingId: string; pollingTokenHash: Buffer; deviceTokenHash: Buffer },
): Promise<PairingCompleteResult> {
  const { rows } = await statementsOf(tx).query<{
    outcome: string;
    registration_id: string | null;
    org_id: string | null;
    display_id: string | null;
  }>('SELECT outcome, registration_id, org_id, display_id FROM sec.pairing_complete($1, $2, $3)', [
    input.pairingId,
    input.pollingTokenHash,
    input.deviceTokenHash,
  ]);
  const r = only(rows);
  if (r === null) throw new Error('sec.pairing_complete returned no row');
  if (
    r.outcome === 'completed' &&
    r.registration_id !== null &&
    r.org_id !== null &&
    r.display_id !== null
  ) {
    return {
      outcome: 'completed',
      registrationId: r.registration_id,
      orgId: mintOrgId(r.org_id),
      displayId: r.display_id,
    };
  }
  if (r.outcome === 'not_claimable') return { outcome: 'not_claimable' };
  throw new Error(`unexpected pairing_complete outcome ${r.outcome}`);
}

export async function pairingPurge(db: AnyScope, olderThanSeconds: number): Promise<number> {
  const { rows } = await statementsOf(db).query<{ n: number }>(
    'SELECT sec.pairing_purge($1) AS n',
    [olderThanSeconds],
  );
  return rows[0]?.n ?? 0;
}

/** Removes heartbeat history older than `olderThanSeconds` (at least 3600) in every organisation. */
export async function heartbeatLogPurge(db: AnyScope, olderThanSeconds: number): Promise<number> {
  const { rows } = await statementsOf(db).query<{ n: number }>(
    'SELECT sec.heartbeat_log_purge($1) AS n',
    [olderThanSeconds],
  );
  return rows[0]?.n ?? 0;
}

export interface PlayRecordPurgeResult {
  /** Batch rows removed; less than `maxBatches` when nothing that old is left. */
  readonly batches: number;
  /** Record rows removed with them. */
  readonly records: number;
}

/**
 * Removes the oldest play batches received more than `olderThanSeconds` ago (at least nine
 * days), and their records with them, in every organisation: at most `maxBatches` (1 to 10 000)
 * batches a call, so at most 101 rows for each. A caller goes on while `batches` equals what it
 * asked for, each call on a handle that commits it by itself (apps/api/src/housekeeping.ts).
 */
export async function playRecordPurge(
  db: AnyScope,
  olderThanSeconds: number,
  maxBatches: number,
): Promise<PlayRecordPurgeResult> {
  const { rows } = await statementsOf(db).query<{ batches: number; records: number }>(
    'SELECT batches, records FROM sec.play_record_purge($1, $2)',
    [olderThanSeconds, maxBatches],
  );
  const r = only(rows);
  if (r === null) throw new Error('sec.play_record_purge returned no row');
  return { batches: r.batches, records: r.records };
}

export interface PlayTotalPurgeResult {
  /** Rows of play_quarter removed. */
  readonly quarters: number;
  /** Rows of play_day removed. */
  readonly days: number;
}

/**
 * Removes the oldest play totals whose block started more than `olderThanSeconds` ago (at least
 * nine days), in every organisation: at most `maxRows` (1 to 100 000) of each table a call.
 * Nothing that old is left when both counts are below what it asked for. Called as
 * `playRecordPurge` is, each call on a handle that commits it by itself.
 */
export async function playTotalPurge(
  db: AnyScope,
  olderThanSeconds: number,
  maxRows: number,
): Promise<PlayTotalPurgeResult> {
  const { rows } = await statementsOf(db).query<{ quarters: number; days: number }>(
    'SELECT quarters, days FROM sec.play_total_purge($1, $2)',
    [olderThanSeconds, maxRows],
  );
  const r = only(rows);
  if (r === null) throw new Error('sec.play_total_purge returned no row');
  return { quarters: r.quarters, days: r.days };
}

export interface DeviceLookup {
  readonly registrationId: string;
  readonly orgId: OrgId;
  readonly displayId: string;
}

/** Null for an unknown or revoked token. */
export async function deviceByTokenHash(
  db: AnyScope,
  tokenHash: Buffer,
): Promise<DeviceLookup | null> {
  const { rows } = await statementsOf(db).query<{
    registration_id: string;
    org_id: string;
    display_id: string;
  }>('SELECT registration_id, org_id, display_id FROM sec.device_by_token_hash($1)', [tokenHash], {
    prepared: true,
  });
  const r = only(rows);
  return r === null
    ? null
    : { registrationId: r.registration_id, orgId: mintOrgId(r.org_id), displayId: r.display_id };
}

/**
 * The organisation and display of an active registration, by the registration id a signed media
 * URL names (0003); null for an unknown or revoked one. The media route verifies the signature
 * first, then reads in the organisation with readOrg.
 */
export async function deviceByRegistrationId(
  db: AnyScope,
  registrationId: string,
): Promise<{ orgId: OrgId; displayId: string } | null> {
  const { rows } = await statementsOf(db).query<{ org_id: string; display_id: string }>(
    'SELECT org_id, display_id FROM sec.device_by_registration_id($1)',
    [registrationId],
  );
  const r = only(rows);
  return r === null ? null : { orgId: mintOrgId(r.org_id), displayId: r.display_id };
}

export interface MediaProcessingJob {
  readonly mediaId: string;
  readonly orgId: OrgId;
  readonly createdAt: Date;
}

/** sec.media_processing_jobs never returns more rows than this, and never fewer than one (0003). */
// Written twice, here and as a literal in the function; residual RES-06 in
// docs/security/controls.json.
export const MEDIA_PROCESSING_JOBS_CAP = 5000;

/**
 * The oldest `limit` media rows still waiting for validation, in every organisation (0003): the
 * media pipeline's queue. It then enters each row's organisation with readOrg and changeAsJob
 * (apps/api/src/jobs.ts). The list is `complete` only when it is shorter than the limit the
 * function applied (`limit` clamped to 1 to MEDIA_PROCESSING_JOBS_CAP); a full list may be cut
 * off, and clean-up must not treat it as the set of all pending jobs (SCX-02).
 */
export async function mediaProcessingJobs(
  db: AnyScope,
  limit: number,
): Promise<Listing<MediaProcessingJob>> {
  const { rows } = await statementsOf(db).query<{
    media_id: string;
    org_id: string;
    created_at: Date;
  }>('SELECT media_id, org_id, created_at FROM sec.media_processing_jobs($1)', [limit]);
  const jobs = rows.map((r) => ({
    mediaId: r.media_id,
    orgId: mintOrgId(r.org_id),
    createdAt: r.created_at,
  }));
  return listingOf(jobs, Math.max(1, Math.min(limit, MEDIA_PROCESSING_JOBS_CAP)));
}

/**
 * Every organisation's id, for the alert check (0014) and the licence notice job
 * (docs/licence-email-phase-design.md section 5.3); each job then enters every organisation with readOrg and
 * changeAsJob. Not to be narrowed to organisations with paired screens: an organisation with none
 * can still be due a licence notice (SH-48).
 */
export async function displayAlertOrgs(db: AnyScope): Promise<OrgId[]> {
  const { rows } = await statementsOf(db).query<{ org_id: string }>(
    'SELECT org_id FROM sec.display_alert_orgs()',
  );
  return rows.map((r) => mintOrgId(r.org_id));
}

export interface AlertRecipientLookup {
  readonly orgId: OrgId;
  readonly recipientId: string;
}

/** The unconfirmed, unexpired recipient a confirmation link names; null otherwise (0014). */
export async function alertRecipientByTokenHash(
  db: AnyScope,
  tokenHash: Buffer,
): Promise<AlertRecipientLookup | null> {
  const { rows } = await statementsOf(db).query<{ org_id: string; recipient_id: string }>(
    'SELECT org_id, recipient_id FROM sec.alert_recipient_by_token_hash($1)',
    [tokenHash],
  );
  const r = only(rows);
  return r === null ? null : { orgId: mintOrgId(r.org_id), recipientId: r.recipient_id };
}

export interface LicenceContactLookup {
  readonly orgId: OrgId;
  readonly contactId: string;
}

/**
 * The unconfirmed licence contact whose unexpired confirmation link carries the token with this
 * SHA-256; null otherwise (0035; docs/licence-email-phase-design.md section 3.2). Expiry is
 * judged here by the database's clock; the route's own statement judges it again by the API's.
 */
export async function licenceContactByTokenHash(
  db: AnyScope,
  tokenHash: Buffer,
): Promise<LicenceContactLookup | null> {
  const { rows } = await statementsOf(db).query<{ org_id: string; contact_id: string }>(
    'SELECT org_id, contact_id FROM sec.licence_contact_by_token_hash($1)',
    [tokenHash],
  );
  const r = only(rows);
  return r === null ? null : { orgId: mintOrgId(r.org_id), contactId: r.contact_id };
}

export interface WayfindingLinkLookup {
  readonly orgId: OrgId;
  readonly linkId: string;
  readonly mapId: string;
}

/**
 * The organisation, link and map of the public address whose token has this SHA-256 (0027;
 * docs/wayfinding-plan.md sections 6.3 and 7.3): `sha256(token)` of the token as the visitor's
 * phone sent it. Null for every address that does not answer now, all alike: an unknown token, a
 * revoked link, a deleted map, a map with nothing published, and an organisation whose
 * wayfinding is switched off. The public route then reads the map in the organisation with
 * readOrg, and answers every null the same way (threat T25).
 *
 * The token is an address printed on a code, not a credential, and the OrgId returned here is
 * the ordinary one: readOrg with it reads anything of that organisation. So only the public map
 * route may call this, and it reads the published public document and nothing else: lint holds
 * the caller (CROSS_ORG_WRAPPERS and UNSCOPED_HELPER_FILES in eslint.config.js), and what the
 * route reads is its review's to hold.
 */
export async function wayfindingLinkByTokenHash(
  db: AnyScope,
  tokenHash: Buffer,
): Promise<WayfindingLinkLookup | null> {
  const { rows } = await statementsOf(db).query<{
    org_id: string;
    link_id: string;
    map_id: string;
  }>('SELECT org_id, link_id, map_id FROM sec.wayfinding_link_by_token_hash($1)', [tokenHash]);
  const r = only(rows);
  return r === null ? null : { orgId: mintOrgId(r.org_id), linkId: r.link_id, mapId: r.map_id };
}

/**
 * The organisation whose Stripe customer this is (0043; docs/licence-stripe-design.md section 6.3,
 * step 4); null for a customer no organisation has.
 *
 * A customer id is a name, not a credential: whoever sends one has shown nothing by it, and the
 * OrgId returned here is the ordinary one, so readOrg with it reads anything of that organisation.
 * So only the route that takes Stripe's messages may call this, with the customer of an invoice it
 * has read back from Stripe with the API's own key, never with one a message names: lint holds the
 * caller (CROSS_ORG_WRAPPERS and UNSCOPED_HELPER_FILES in eslint.config.js), and where the route
 * takes the id from is its review's to hold.
 */
export async function billingOrgByCustomer(
  db: AnyScope,
  customerId: string,
): Promise<OrgId | null> {
  const { rows } = await statementsOf(db).query<{ org_id: string }>(
    'SELECT org_id FROM sec.billing_org_by_customer($1)',
    [customerId],
  );
  const r = only(rows);
  return r === null ? null : mintOrgId(r.org_id);
}

/** A paid Stripe invoice, as the API read it back from Stripe. */
export interface PaidInvoice {
  /** The offer its metadata names; null when it names nothing that can be an offer's id. */
  readonly offerId: string | null;
  readonly customerId: string;
  readonly invoiceId: string;
  /**
   * The licence's request reference: the invoice's number, or its id when it has none that a
   * reference can hold.
   */
  readonly requestRef: string;
  /** The invoice's total less its credit notes. */
  readonly amountCents: number;
  readonly currency: string;
  readonly method: LicencePaymentMethod;
}

export type PaidLicence =
  | {
      readonly outcome: 'written';
      readonly licenceNumber: string;
      readonly plan: LicencePlan;
      readonly screens: number;
      readonly startsAt: string;
      readonly endsAt: string;
    }
  | { readonly outcome: 'already'; readonly licenceNumber: string }
  | { readonly outcome: 'refused'; readonly refusal: LicencePaymentRefusal };

// The contract's list, written out because this package takes only types from it (D19): the
// mapped type holds the two together.
const PAYMENT_REFUSALS: Readonly<Record<LicencePaymentRefusal, true>> = {
  reference_taken: true,
  customer_mismatch: true,
  offer_unknown: true,
  offer_withdrawn: true,
  amount_mismatch: true,
  method_not_allowed: true,
  too_far_ahead: true,
};

/**
 * Writes the licence a paid Stripe invoice buys, in the organisation of `tx`, or says why it buys
 * none (0043; docs/licence-stripe-design.md sections 5.2 and 5.3): `written`, with the licence as
 * it was stored; `already`, when this invoice has its licence, void or not; or `refused`. The last
 * two write nothing. The plan, the screens and the price are the offer's.
 *
 * The database cannot see Stripe and takes the caller's word for every fact of `invoice`, so each
 * is one the API has read back from Stripe with its own key, never one that a message names
 * (section 6.3). Only the route that takes Stripe's messages may call this: it is the one way in
 * which the API has a licence written.
 *
 * The organisation's 'licence_payment' lock is held from this call until the transaction ends, so a
 * second payment waits here; a lock timeout (55P03) is thrown as the pg error. A drawn number that
 * another licence has is drawn again, LICENCE_NUMBER_DRAWS times at most, as the staff tool does.
 * An answer this code does not know is thrown, so what it wrote is rolled back.
 */
export async function licenceGrantPaid(
  tx: OrgTx,
  invoice: PaidInvoice,
  draw: LicenceNumberDraw = drawLicenceNumber,
): Promise<PaidLicence> {
  for (let attempt = 0; attempt < LICENCE_NUMBER_DRAWS; attempt += 1) {
    const { rows } = await tx.query<{
      outcome: string;
      refusal: string | null;
      licence_number: string | null;
      // licence_offer_plan_known (0043) holds it to the contract's list.
      plan: LicencePlan | null;
      screens: number | null;
      starts_at: Date | null;
      ends_at: Date | null;
    }>(
      'SELECT outcome, refusal, licence_number, plan, screens, starts_at, ends_at FROM sec.licence_grant_paid($1, $2, $3, $4, $5, $6, $7, $8)',
      [
        invoice.offerId,
        invoice.customerId,
        invoice.invoiceId,
        invoice.requestRef,
        invoice.amountCents,
        invoice.currency,
        invoice.method,
        draw(),
      ],
    );
    const r = only(rows);
    if (r === null) throw new Error('sec.licence_grant_paid returned no row');
    if (
      r.outcome === 'written' &&
      r.licence_number !== null &&
      r.plan !== null &&
      r.screens !== null
    ) {
      return {
        outcome: 'written',
        licenceNumber: r.licence_number,
        plan: r.plan,
        screens: r.screens,
        startsAt: iso(r.starts_at),
        endsAt: iso(r.ends_at),
      };
    }
    if (r.outcome === 'already' && r.licence_number !== null) {
      return { outcome: 'already', licenceNumber: r.licence_number };
    }
    if (
      r.outcome === 'refused' &&
      r.refusal !== null &&
      Object.hasOwn(PAYMENT_REFUSALS, r.refusal)
    ) {
      return { outcome: 'refused', refusal: r.refusal as LicencePaymentRefusal };
    }
    if (r.outcome !== 'number_taken') {
      throw new Error(
        `unexpected licence_grant_paid answer: outcome ${r.outcome}, refusal ${String(r.refusal)}`,
      );
    }
  }
  throw new Error(`no free licence number after ${String(LICENCE_NUMBER_DRAWS)} draws`);
}

export interface PlayerUpdateTarget {
  /** The release offered, by its sequence and the SHA-256 of its manifest in hex; null for none. */
  readonly target: { readonly sequence: number; readonly manifestSha256: string } | null;
  /** The lowest key set version the device must hold before it installs anything. */
  readonly keysetVersion: number;
}

/**
 * What a display that follows `channel` of `product`, with this pin, is offered (0018;
 * docs/linux-player-update-design.md section 14): the pinned release, else the channel's; null
 * when there is no such channel. The three values come from the display's own display_update
 * row, read under row-level security; this reads TINNOX's release and channel tables, which hold
 * no organisation's data.
 */
export async function playerUpdateTarget(
  db: AnyScope,
  follows: {
    readonly product: string;
    readonly channel: string;
    readonly pinnedSequence: number | null;
  },
): Promise<PlayerUpdateTarget | null> {
  // sequence is a bigint, which arrives as text; its CHECK keeps it a safe integer.
  const { rows } = await statementsOf(db).query<{
    sequence: string | null;
    manifest_sha256: string | null;
    keyset_version: number;
  }>('SELECT sequence, manifest_sha256, keyset_version FROM sec.player_update_target($1, $2, $3)', [
    follows.product,
    follows.channel,
    follows.pinnedSequence,
  ]);
  const r = only(rows);
  if (r === null) return null;
  return {
    target:
      r.sequence === null || r.manifest_sha256 === null
        ? null
        : { sequence: Number(r.sequence), manifestSha256: r.manifest_sha256 },
    keysetVersion: r.keyset_version,
  };
}

/**
 * An audit event: one member per `AuditAction`, each with the actor kinds, the object kind and
 * the closed `detail` shape that `AuditEventShapes` of `@tinnox/contracts` gives the action
 * (AG-3.3, AG-3.4). So an action outside the list, a detail field nobody declared and an event
 * without actor, object or result do not compile, nor does an operator or player actor, or a
 * named kind of object, without its id. The organisation is not a field: the database
 * takes it from the transaction (`app_org_id()`), and it stamps the time itself.
 */
export type AuditInput = AuditEventOf<AuditAction>;

/** Appends an audit event for the organisation of the transaction: it takes an `OrgTx`. */
export async function auditScoped(tx: OrgTx, event: AuditInput): Promise<void> {
  await tx.query(
    `INSERT INTO audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result, detail)
     VALUES (app_org_id(), $1, $2, $3, $4, $5, $6, $7)`,
    [
      event.actorType,
      event.actorId,
      event.action,
      event.objectType,
      event.objectId,
      event.result,
      event.detail === null ? null : JSON.stringify(event.detail),
    ],
  );
  noteAuditRow(tx, event.action);
}

function writeUnscoped(handle: Autocommit, event: AuditInput): Promise<unknown> {
  return handle.query('SELECT sec.audit_unscoped($1, $2, $3, $4, $5, $6, $7)', [
    event.actorType,
    event.actorId,
    event.action,
    event.objectType,
    event.objectId,
    event.result,
    event.detail === null ? null : JSON.stringify(event.detail),
  ]);
}

/**
 * Appends an audit event that has no organisation (a sign-in by nobody's member, a pairing
 * attempt), on the transaction of what it records: a `PreOrgTx`, the handle from before any
 * organisation is entered.
 */
export async function auditUnscoped(tx: PreOrgTx, event: AuditInput): Promise<void> {
  await writeUnscoped(statementsOf(tx), event);
  noteAuditRow(tx, event.action);
}

/** The event of `action`, narrowed to no actor id and no object: nothing it could name changed. */
type Refusal<A extends AuditAction> = AuditEventOf<A> & {
  readonly actorId: null;
  readonly objectType: null;
  readonly objectId: null;
};

/**
 * What `auditStandalone` may record: a refusal with no change to commit with, so there is no
 * transaction to write it on (D2). A closed list with no `success` member and no actor or
 * object id, so a change can never be recorded this way. A sign-in refused at or after the
 * provider call has already had its one-time login state consumed by `loginStateTake`, in an
 * earlier statement of its own. That is the only change on these paths, and it is not audited
 * by itself (D3).
 *
 * Does a new kind of refusal belong here? Only when it comes before the organisation is
 * known, nothing but the login state was changed and nothing was issued on its path, and no
 * transaction is open to carry the row. A refusal inside an organisation is a scoped
 * audit-only transaction instead: `recordRefusal` of apps/api/src/auth/refusal.ts, a `changeOrg`
 * given the refusal event and nothing else, as the permission, CSRF and upload refusals do
 * (SCR-32).
 */
export type StandaloneAuditEvent =
  /** A sign-in that was refused, or that failed, before any session existed. */
  | (Refusal<'auth.login'> & {
      readonly actorType: 'anonymous';
      readonly result: 'denied' | 'failure';
    })
  /** A device credential the API did not accept. */
  | (Refusal<'player.auth_rejected'> & {
      readonly actorType: 'player';
      readonly result: 'denied';
    })
  /** A public map address the API did not answer: no link was named, so no organisation. */
  | (Refusal<'wayfinding.link_rejected'> & {
      readonly actorType: 'anonymous';
      readonly result: 'denied';
    })
  /** A message to the Stripe webhook that is not Stripe's: it names no organisation. */
  | (Refusal<'org.licence_webhook_refused'> & {
      readonly actorType: 'anonymous';
      readonly result: 'denied';
    });

/**
 * Appends an unscoped audit event in a statement of its own. For the refusals of
 * `StandaloneAuditEvent` only; every other event is returned from its change, and `changeOrg`
 * or `changePreOrg` writes it with `auditScoped` or `auditUnscoped` on that change's
 * transaction.
 */
export async function auditStandalone(db: Database, event: StandaloneAuditEvent): Promise<void> {
  await writeUnscoped(
    poolAsTx(db, {
      opener: 'auditStandalone',
      instead:
        'Return the event from the outer change as { value, audit }: changeOrg and changePreOrg, and the wrappers built on them (changeAsOperator, changeAsDevice, changeAsJob, changeOrgAsMigrator), write it on that transaction.',
    }),
    event,
  );
}

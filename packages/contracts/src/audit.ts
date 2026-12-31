import type { DeletionBasis, DeletionStep, DeletionWithdrawal } from './deletion.ts';
import { z } from 'zod';
import type { AppType } from './app.ts';
import type { EmergencyScope, EmergencySeverity } from './emergency.ts';
import { UtcTimestampSchema } from './ids.ts';
import type {
  LicenceContactConfirmAuditDetail,
  LicenceContactConfirmIssuedAuditDetail,
  LicenceContactSetAuditDetail,
  LicenceEndAuditDetail,
  LicenceGrantAuditDetail,
  LicenceNoticeAuditDetail,
} from './licence.ts';
import type {
  LicenceCustomerAuditDetail,
  LicenceOfferAuditDetail,
  LicenceOfferWithdrawAuditDetail,
  LicencePaidAuditDetail,
  LicenceWebhookRefusedAuditDetail,
} from './licence-payment.ts';
import type { Transition } from './manifest.ts';
import type { MediaErrorCode } from './media.ts';
import type { PermissionKey, Role } from './session.ts';
import type { TagScope } from './tag.ts';
import type { WayfindingMapField } from './wayfinding-operator.ts';
import type { WayfindingClosureReason, WayfindingPublishConfirmation } from './wayfinding-map.ts';
import type { WayfindingAppType } from './wayfinding-screen.ts';
import type { WebAppType, WebPageField } from './web-page.ts';

/**
 * Actions recorded in `audit_event.action`: the one closed list. `AuditAction` types the audit
 * writers of `@tinnox/db` (D19), `AuditEventShapes` below says what each action records, and
 * tests/integration/audit-failure.test.ts needs a case for every member that shows the change
 * rolling back when the audit row cannot be written, so an action nothing writes cannot stay
 * here (D3).
 */
export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.logout',
  'display.create',
  'display.update',
  'display.sound',
  'display.delete',
  'display.offline_alert',
  'display.online_alert',
  'pairing.create',
  'pairing.claim',
  'pairing.complete',
  'pairing.lock',
  'pairing.cancel',
  'player.revoke',
  'player.auth_rejected',
  'media.upload',
  'media.validate',
  'media.update',
  'media.delete',
  'tag.create',
  'tag.update',
  'tag.delete',
  'folder.create',
  'folder.update',
  'folder.delete',
  'app.create',
  'app.update',
  'app.delete',
  'playlist.create',
  'playlist.update',
  'playlist.delete',
  'schedule.create',
  'schedule.update',
  'schedule.delete',
  'layout.create',
  'layout.update',
  'layout.delete',
  'publication.create',
  'player_release.publish',
  'player_channel.move',
  'player_update.alert',
  'player_update.assign',
  'player_update.pin',
  'player_update.unpin',
  'invite.create',
  'invite.cancel',
  'membership.create',
  'membership.role_change',
  'membership.update',
  'membership.remove',
  'membership.sessions_end',
  'membership.mfa_reset',
  'alert_recipient.add',
  'alert_recipient.remove',
  'alert_recipient.confirm',
  'emergency.trigger',
  'emergency.clear',
  'wayfinding.map_create',
  'wayfinding.map_update',
  'wayfinding.map_delete',
  'wayfinding.version_import',
  'wayfinding.publish',
  'wayfinding.withdraw',
  'wayfinding.link_create',
  'wayfinding.link_revoke',
  'wayfinding.closure_add',
  'wayfinding.closure_clear',
  'org.feature_set',
  'org.licence_grant',
  'org.licence_end',
  'org.licence_contact_set',
  'org.licence_contact_confirm',
  'org.licence_contact_confirm_issued',
  'org.licence_notice',
  'org.licence_copies_seen',
  'org.licence_offer',
  'org.licence_offer_withdraw',
  'org.licence_customer',
  'org.licence_paid',
  'org.licence_webhook_refused',
  'org.deletion_notice',
  'org.deletion_notice_withdrawn',
  'org.deletion_started',
  'org.deletion_step',
  'org.deletion_files',
  'org.deleted',
  'security.csrf_rejected',
  'security.permission_denied',
  'wayfinding.link_rejected',
] as const;
export const AuditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof AuditActionSchema>;

/**
 * Why a route writes no audit row at all (D3). Closed: a new reason is a decision, recorded
 * here. A route gives one in the tables of apps/api/src/route-audit.ts: it is the route's
 * statement, true of every request. What one run of a change says when it records nothing is
 * the other list, `UNAUDITED_REASONS` below, which also says how the two relate.
 */
export const NO_AUDIT_REASONS = {
  read_only:
    'the route only reads. The session activity or the device lookup behind it is not audited (D3)',
  telemetry:
    'what the route stores is telemetry: a heartbeat and the delivery state it reports (D3)',
  login_state:
    'the route stores pre-sign-in login state, which grants nothing; the outcome of the sign-in it belongs to is audited at the callback (D3)',
} as const;
export type NoAuditReason = keyof typeof NO_AUDIT_REASONS;

/**
 * Why one run of a change commits with no audit row (D3; adoption plan section 2.1 B). Closed: a
 * new reason is a decision, recorded here. A change gives one to `unaudited` of `@tinnox/db`,
 * which takes this type (D19: types only).
 *
 * How this list and `NO_AUDIT_REASONS` relate, which `changeOrg` and `changePreOrg` hold when
 * the change runs:
 *  - a reason in both lists (`telemetry`) says what the route stores on every request. A change
 *    may give it only when its route, job or tool states the same reason;
 *  - a reason in this list alone is what one run found. A change may give `nothing_changed` or
 *    `idempotent_replay` whatever its route states, because a route that audits its changes
 *    still has runs that change nothing;
 *  - a reason of GRANTED_UNAUDITED_REASONS is a run that did change something and is
 *    deliberately not audited, so a change may give it only where it is granted: the `grants`
 *    of a route's entry in OTHER_ROUTE_AUDIT or of a job's row in JOB_AUDIT
 *    (apps/api/src/route-audit.ts), or, for `development_seed`, the permit of the offline tools
 *    (`changeOrgAsMigrator` of @tinnox/db/migrate), which grants it to the seed's statement
 *    (`seedStatement`) alone;
 *  - a reason in `NO_AUDIT_REASONS` alone (`read_only`, `login_state`) is never given by a
 *    change, and `unaudited` does not take it: a route that only reads opens `readOrg`, whose
 *    transaction refuses a write, and the login state is stored through the sec.* wrappers
 *    that take an `Autocommit`, outside any change (D2).
 *
 * Five reasons say "this was changed and deliberately not audited" because D3 says so
 * (telemetry, a counter under its threshold) or exempts the write: `alert_closed_silently`,
 * `pairing_expired_by_time` and `development_seed`, kept unaudited as built at adoption plan
 * step 20 and exempted by Michael on 2026-12-09 (status card CMS-36). A decision to audit one
 * deletes its reason here, and its job or route states the action instead. Any other path like
 * that has no reason to give until it is decided: it is audited, or this list gains its reason.
 */
export const UNAUDITED_REASONS = {
  nothing_changed:
    'this run found nothing to change, so no row was written, updated or deleted: the conditional statement matched no row, the values were the ones already stored, or a refusal that is not audited was decided without a write (D3, SCR-14)',
  idempotent_replay:
    'this run repeated a request that an earlier one already carried out under the same Idempotency-Key: it returns what that one made and writes nothing; the earlier run wrote the audit row',
  telemetry: NO_AUDIT_REASONS.telemetry,
  counter_under_threshold:
    'this run only counted a wrong polling token of a pairing poll that did not lock the session (counted only: a session that is already expired, completed or cancelled is counted too, without ever being locked). The attempt that reaches the threshold on a pending or claimed session locks it and is audited as pairing.lock (D3)',
  // Exempt under D3 (CMS-36). One reason per write, not one for "ended by time or by no one", so a search for either
  // finds that write alone and a decision to audit one deletes only its own reason.
  alert_closed_silently:
    'this run of the alert check closed an offline episode without an e-mail (the screen reports again with the back-online e-mail off, alerts were switched off, or the screen was unpaired or re-paired): the DELETE on display_alert, with no actor. Exempt under D3: its cause, a heartbeat or an audited change, is recorded, and the opening of the episode wrote display.offline_alert (docs/portal-v2/stage-c-alerts.md section 9 rows 7 and 22; decided on CMS-36)',
  // Exempt under D3 (CMS-36).
  pairing_expired_by_time:
    'this run may have marked expired a pairing session whose time had passed (the run can have found none): sec.pairing_create does it for every pending session, sec.pairing_poll for the one it polls. Only the status changes, by the passing of time and with no actor; the creation of the session wrote pairing.create. Exempt under D3 (decided on CMS-36)',
  // Exempt under D3 (CMS-36).
  development_seed:
    'this run of the development seed (scripts/seed.ts) wrote synthetic development data: its organisations, sites and members, under fixed ids. It is meant for a development or test database, as tinnox_migrator; nothing checks the target, so it must not be pointed at production (RES-11). Exempt under D3 (decided on CMS-36)',
} as const;
export type UnauditedReason = keyof typeof UNAUDITED_REASONS;

/**
 * The reasons of both lists: a change gives one only under a statement that gives the same.
 * `satisfies` refuses a key the two tables do not share, and ./audit.test.ts a shared one that
 * is missing.
 */
export const STATED_UNAUDITED_REASONS = ['telemetry'] as const satisfies readonly (UnauditedReason &
  NoAuditReason)[];
export type StatedUnauditedReason = UnauditedReason & NoAuditReason;

/**
 * The reasons of this list alone that are still a write left unaudited: a change gives one only
 * where it is granted (see `UNAUDITED_REASONS`), so a route, job or tool that does not make
 * that write cannot use it to skip an audit row. ./audit.test.ts pins it, and
 * apps/api/src/route-audit.test.ts which statement grants which.
 */
export const GRANTED_UNAUDITED_REASONS = [
  'counter_under_threshold',
  'alert_closed_silently',
  'pairing_expired_by_time',
  'development_seed',
] as const satisfies readonly Exclude<UnauditedReason, NoAuditReason>[];
export type GrantedUnauditedReason = (typeof GRANTED_UNAUDITED_REASONS)[number];

/**
 * The references and staff ids a provisioning run records. The reference format keeps out an
 * address and a full name ("@" and spaces), not a one-word name: only the runbook's rule does that
 * (RES-157).
 */
interface ProvisioningRun {
  readonly requestRef?: string;
  readonly executedBy?: string;
  readonly approvedBy?: string;
  readonly confirmedWith?: string;
}

/** The case and the staff code of one run of org-delete (docs/customer-deletion-design.md). */
interface DeletionRun {
  /** The case number, DEL- and digits. */
  readonly requestRef: string;
  readonly executedBy: string;
}

/** What the server's line said (section 8): times by the database, and counts. */
interface DeletionFiles {
  readonly filesAbsentAt: string;
  readonly filesRemoved: number;
  /** Entries older than an hour in the folders all customers share: an open place of the case. */
  readonly oldSharedEntries: number;
}

/**
 * What each action records: who its actor may be, the kind of object it names, and the closed
 * shape of its `detail` (AG-3.3, AG-3.4). The audit writers of `@tinnox/db` take exactly this
 * (`AuditInput`), so a new action, object kind or detail field is added here first, where a
 * reviewer judges it. Whether the actor and the object must be named by id follows from their
 * kinds (`AuditEventOf`); an entry with its own `actorId` or `objectId` says why it differs.
 *
 * These are the shapes of the TypeScript writers. SQL that writes audit rows itself (migration
 * 0012 and the incident scripts scripts/revoke-*-sessions.sql, which ESLint does not read, D25)
 * is held by review; where it writes another shape, the entry says so.
 *
 * A `detail` holds ids, counts, flags, field names and codes from closed lists. Never content
 * (a name, a file, the text of a setting), a secret, a token, a signed URL or a query string:
 * the types cannot see what a `string` holds, so that judgment stays with the reviewer, and the
 * integration suite scans every row its tests write (scripts/lib/audit-row-scan.ts).
 */
export interface AuditEventShapes {
  'auth.login': {
    readonly actorType: 'anonymous' | 'operator';
    readonly objectType: 'membership' | null;
    readonly detail:
      | {
          readonly reason:
            | 'unknown_or_expired_state'
            | 'provider_unavailable'
            | 'provider_rejected'
            | 'no_membership'
            | 'member_locked'
            | 'database_error'
            | 'server_error'
            | 'reauth_failed'
            | 'reauth_required';
        }
      | {
          readonly reason: 'mfa_evidence_missing';
          readonly acr: string | null;
          readonly amr: readonly string[];
        }
      | {
          readonly acr: string | null;
          readonly amr: readonly string[];
          readonly mfaVerifiedFromClaims: boolean;
        };
  };
  /**
   * As the API writes it. The incident scripts write it too, in SQL, in another shape: actor
   * `system` with no id, object `session` with no id (scripts/revoke-all-sessions.sql) or the
   * `membership`, and detail `{ reason: 'global_revocation' | 'incident_revocation', sessions }`
   * (scripts/revoke-subject-sessions.sql). A reader of stored rows must expect both.
   */
  'auth.logout': {
    readonly actorType: 'operator';
    readonly objectType: 'membership';
    readonly detail: null;
  };
  'display.create': {
    readonly actorType: 'operator';
    readonly objectType: 'display';
    readonly detail: {
      readonly canvas: { readonly width: number; readonly height: number };
      readonly contentRect?: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
      } | null;
    };
  };
  'display.update': {
    readonly actorType: 'operator';
    readonly objectType: 'display';
    readonly detail: {
      readonly fields: readonly string[];
      readonly assignedPlaylistId?: string | null;
      readonly assignedScheduleId?: string | null;
      readonly assignedLayoutId?: string | null;
    };
  };
  /** A screen's sound setting changed (CMS-242): the values after the change. */
  'display.sound': {
    readonly actorType: 'operator';
    readonly objectType: 'display';
    readonly detail: { readonly muted: boolean; readonly volume: number };
  };
  /**
   * A screen deleted by an operator (CMS-41): the row is kept with `deleted_at`. Its active
   * registration, if any, is revoked and its claimed pairings cancelled in the same change,
   * so the player answers to `device_revoked` like a revoked one. `tagCount` is the number of
   * tags taken off it.
   */
  'display.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'display';
    readonly detail: {
      readonly revokedRegistrationId: string | null;
      readonly cancelledPairingIds: readonly string[];
      readonly tagCount: number;
    };
  };
  'display.offline_alert': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: { readonly recipients: number };
  };
  'display.online_alert': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: { readonly recipients: number };
  };
  /**
   * A Linux player reported that a release did not run on it (design 14.4 and 17.7): `f` failed
   * and was rolled back, `d` demoted, `x` rejected, `n` skipped because the display's image lacks
   * a feature the release needs or the release's list of needs could not be read, for release
   * `sequence`, while `running` was the release it runs. `recipients` is the TINNOX staff list's
   * length. No names, no hashes, and no feature name: the heartbeat carries none.
   */
  'player_update.alert': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: {
      readonly code: 'f' | 'd' | 'x' | 'n';
      readonly sequence: number;
      readonly running: number;
      readonly recipients: number;
    };
  };
  /**
   * The player-update tool (scripts/lib/player-update.ts, design 14.2): TINNOX staff put a
   * display on a channel, pin it to a release or take the pin away. Written in the display's
   * organisation; `executedBy` is the staff id.
   */
  'player_update.assign': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: {
      readonly product: string;
      readonly channel: string;
      readonly executedBy: string;
    };
  };
  'player_update.pin': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: { readonly sequence: number; readonly executedBy: string };
  };
  'player_update.unpin': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: { readonly executedBy: string };
  };
  'pairing.create': {
    readonly actorType: 'anonymous';
    readonly objectType: 'pairing_session';
    readonly detail: null;
  };
  /**
   * A refusal names its reason only, never the code. `licence_required` and
   * `licence_limit_reached` are the screen limit of the organisation's licences, decided before
   * the code is checked (docs/licence-phase-1-build-spec.md section 6.2), so neither uses a
   * wrong-code attempt.
   */
  'pairing.claim': {
    readonly actorType: 'operator';
    readonly objectType: 'display';
    readonly detail:
      | { readonly pairingId: string; readonly cancelledPairingIds: readonly string[] }
      | {
          readonly reason:
            | 'invalid_code'
            | 'display_not_found'
            | 'rate_limited'
            | 'licence_required'
            | 'licence_limit_reached';
        };
  };
  'pairing.complete': {
    readonly actorType: 'anonymous' | 'player';
    readonly objectType: 'pairing_session' | 'player_registration';
    readonly detail:
      | { readonly reason: 'not_claimable' }
      | { readonly displayId: string; readonly pairingId: string };
  };
  'pairing.lock': {
    readonly actorType: 'anonymous';
    readonly objectType: 'pairing_session';
    /** `client` is a keyed fingerprint of the address, never the address. */
    readonly detail: { readonly reason: 'wrong_polling_token'; readonly client: string };
  };
  /** Written once, by migration 0012, for claims from before migration 0010; no code writes it. */
  'pairing.cancel': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: {
      readonly reason: 'upgrade';
      readonly cancelledPairingIds: readonly string[];
    };
  };
  'player.revoke': {
    readonly actorType: 'operator' | 'player';
    readonly objectType: 'player_registration' | 'display';
    readonly detail:
      | { readonly reason: 'replaced' | 'player_reset'; readonly displayId: string }
      | {
          readonly reason: 'operator';
          readonly displayId: string;
          readonly hadActiveRegistration: boolean;
          readonly cancelledPairingIds: readonly string[];
        };
  };
  'player.auth_rejected': {
    readonly actorType: 'player';
    /** The credential was not accepted, so no registration is known to name. */
    readonly actorId: null;
    readonly objectType: null;
    /** `route` is the route pattern; `client` a keyed fingerprint of the address. */
    readonly detail: {
      readonly route: string;
      readonly client: string;
      readonly failuresInWindow: number;
      readonly throttled: boolean;
    };
  };
  /**
   * A client address whose opens of public map links are failing (`POST /map/v1/open`;
   * docs/wayfinding-plan.md section 6.3, threat T25): one row when an address starts failing in
   * a window and one when it is throttled, never one per token, as `player.auth_rejected`.
   * Unscoped: a token that names no link names no organisation.
   */
  'wayfinding.link_rejected': {
    /** A visitor, or a prober: nobody the API knows. */
    readonly actorType: 'anonymous';
    readonly objectType: null;
    /** `client` is a keyed fingerprint of the address. Never the token, whole or in part. */
    readonly detail: {
      readonly client: string;
      readonly failuresInWindow: number;
      readonly throttled: boolean;
    };
  };
  /**
   * `licence_required`: the organisation is in try-out or its licences have ended
   * (docs/licence-phase-1-build-spec.md section 6.3), refused before the body is read and again
   * in the change that would write the row, as the storage limit is.
   */
  'media.upload': {
    readonly actorType: 'operator';
    readonly objectType: 'media';
    /** A refused upload made no media row, so it has no id to name. */
    readonly objectId: string | null;
    readonly detail:
      | { readonly bytes: number; readonly sniffedType: string }
      | {
          readonly reason:
            | 'storage_quota_exceeded'
            | 'too_large'
            | 'empty_file'
            | 'unrecognised_type'
            | 'licence_required';
          readonly bytes?: number;
          readonly declaredBytes?: number;
        };
  };
  'media.validate': {
    readonly actorType: 'system';
    readonly objectType: 'media';
    readonly detail:
      | {
          readonly mimeType: string;
          readonly bytes: number;
          readonly width: number | null;
          readonly height: number | null;
          readonly durationMs: number | null;
          readonly codec: string | null;
          /** Documents only: how many pages were stored with it. A number, never content. */
          readonly pageCount?: number;
        }
      | { readonly errorCode: MediaErrorCode };
  };
  'media.update': {
    readonly actorType: 'operator';
    readonly objectType: 'media';
    readonly detail: { readonly fields: readonly string[] };
  };
  'media.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'media';
    /** True when a publication still needs the file, so its bytes stay in storage. */
    readonly detail: {
      readonly bytesRetainedForPublications: boolean;
      /** Documents only: how many pages were deleted with it, in the same change. */
      readonly pageCount?: number;
    };
  };
  'tag.create': {
    readonly actorType: 'operator';
    readonly objectType: 'tag';
    readonly detail: { readonly scope: TagScope; readonly colour: string };
  };
  'tag.update': {
    readonly actorType: 'operator';
    readonly objectType: 'tag';
    readonly detail: { readonly fields: readonly string[] };
  };
  'tag.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'tag';
    readonly detail: { readonly scope: string; readonly removedFrom: number };
  };
  'folder.create': {
    readonly actorType: 'operator';
    readonly objectType: 'folder';
    readonly detail: null;
  };
  'folder.update': {
    readonly actorType: 'operator';
    readonly objectType: 'folder';
    readonly detail: { readonly fields: readonly string[] };
  };
  'folder.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'folder';
    readonly detail: { readonly movedToRoot: number };
  };
  // A web page (CMS-18) is an app row of the type `web`, written through the same three actions
  // by routes/web-pages.ts with the details of WebAppAuditDetails below: the type and field
  // names, never the address or its host.
  // The Wayfinding app (CMS-117) is an app row of the type `wayfinding`, written through the
  // same three actions by routes/wayfinding-apps.ts (WayfindingAppAuditDetails).
  'app.create': {
    readonly actorType: 'operator';
    readonly objectType: 'app';
    readonly detail: { readonly type: AppType | WebAppType | WayfindingAppType };
  };
  'app.update': {
    readonly actorType: 'operator';
    readonly objectType: 'app';
    readonly detail: { readonly fields: readonly string[] };
  };
  'app.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'app';
    readonly detail: { readonly type: string };
  };
  'playlist.create': {
    readonly actorType: 'operator';
    readonly objectType: 'playlist';
    readonly detail: { readonly duplicatedFrom: string; readonly itemCount: number } | null;
  };
  'playlist.update': {
    readonly actorType: 'operator';
    readonly objectType: 'playlist';
    readonly detail: {
      readonly itemCount: number;
      readonly transition?: Transition;
      readonly shuffle?: boolean;
    };
  };
  'playlist.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'playlist';
    readonly detail: { readonly itemCount: number };
  };
  'schedule.create': {
    readonly actorType: 'operator';
    readonly objectType: 'schedule';
    readonly detail: { readonly defaultPlaylistId: string; readonly eventCount: number };
  };
  'schedule.update': {
    readonly actorType: 'operator';
    readonly objectType: 'schedule';
    readonly detail: { readonly defaultPlaylistId: string; readonly eventCount: number };
  };
  'schedule.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'schedule';
    readonly detail: { readonly eventCount: number };
  };
  'layout.create': {
    readonly actorType: 'operator';
    readonly objectType: 'layout';
    readonly detail: { readonly mainPlaylistId: string | null; readonly zoneCount: number };
  };
  'layout.update': {
    readonly actorType: 'operator';
    readonly objectType: 'layout';
    readonly detail: { readonly mainPlaylistId: string | null; readonly zoneCount: number };
  };
  'layout.delete': {
    readonly actorType: 'operator';
    readonly objectType: 'layout';
    readonly detail: { readonly zoneCount: number };
  };
  'publication.create': {
    readonly actorType: 'operator';
    /** A refused push names what was pushed: the layout, the schedule or the playlist. */
    readonly objectType: 'publication' | 'layout' | 'schedule' | 'playlist';
    readonly detail:
      | {
          readonly displayId: string;
          readonly playlistId: string;
          readonly scheduleId?: string;
          readonly layoutId?: string;
          readonly assignedScheduleId?: null;
          readonly assignedLayoutId?: null;
          readonly items: number;
          readonly route: string;
          readonly via: 'publish' | 'push';
        }
      | {
          readonly displayId: string;
          /** Rejection codes of the domain's publish check, never its sentences. */
          readonly reasons: readonly string[];
          readonly via: 'publish' | 'push';
        };
  };
  /**
   * The player-update tool records a release (design 14.2), in SQL with no organisation: only
   * the database administrator reads it. The object id is `<product>/<sequence>`. Never the
   * manifest hash, which is a token-shaped run (scripts/lib/audit-row-scan.ts).
   */
  'player_release.publish': {
    readonly actorType: 'system';
    readonly objectType: 'player_release';
    readonly detail: { readonly keysetVersion: number; readonly executedBy: string };
  };
  /**
   * The player-update tool creates or moves a channel (design 14.2), in SQL with no
   * organisation. The object id is `<product>/<channel>`; `sequence` null offers no release, and
   * `previousSequence` is null for a new channel too. `keysetVersion` is the channel's after the
   * move, never lower than before, and `previousKeysetVersion` the one before (null for a new
   * channel): a raise is the revocation event, so the row says it whole.
   */
  'player_channel.move': {
    readonly actorType: 'system';
    readonly objectType: 'player_channel';
    readonly detail: {
      readonly sequence: number | null;
      readonly previousSequence: number | null;
      readonly keysetVersion: number;
      readonly previousKeysetVersion: number | null;
      readonly executedBy: string;
    };
  };
  'invite.create': {
    readonly actorType: 'operator';
    readonly objectType: 'invite';
    readonly detail: { readonly role: Role };
  };
  'invite.cancel': {
    readonly actorType: 'operator' | 'system';
    readonly objectType: 'invite';
    readonly detail: {
      readonly role: string;
      readonly reason: 'cancelled' | 'expired' | 'inviter_demoted' | 'inviter_removed';
      readonly executedBy?: string;
    };
  };
  /**
   * Written by provisioning only (scripts/lib/provision.ts): the API adds no member. `usedRecently`,
   * also in the role change and the removal: the membership ids `restore-owner` was given with
   * --used-recently, by which staff say that these people, who signed in within the last 7 days,
   * are really gone.
   */
  'membership.create': {
    readonly actorType: 'system';
    readonly objectType: 'membership';
    readonly detail: ProvisioningRun & {
      readonly role: Role;
      readonly inviteId: string | null;
      readonly reactivated: boolean;
      readonly reason?: 'org_create' | 'owner_recovery';
      readonly usedRecently?: readonly string[];
    };
  };
  'membership.role_change': {
    readonly actorType: 'operator' | 'system';
    readonly objectType: 'membership';
    readonly detail: ProvisioningRun & {
      readonly from: Role;
      readonly to: Role;
      readonly sessionsEnded: number;
      readonly invitesCancelled: number;
      readonly reason?: 'owner_recovery';
      readonly usedRecently?: readonly string[];
    };
  };
  'membership.update': {
    readonly actorType: 'operator' | 'system';
    readonly objectType: 'membership';
    readonly detail: ProvisioningRun & { readonly fields: readonly string[] };
  };
  'membership.remove': {
    readonly actorType: 'operator' | 'system';
    readonly objectType: 'membership';
    readonly detail: ProvisioningRun & {
      readonly previousRole: Role;
      readonly sessionsEnded: number;
      readonly invitesCancelled: number;
      readonly reason?: 'owner_recovery';
      readonly usedRecently?: readonly string[];
    };
  };
  /**
   * As the API writes it. scripts/revoke-subject-sessions.sql writes it too, in SQL, with actor
   * `system` and no actor id, and detail `{ reason: 'incident_revocation' }`. A reader of stored
   * rows must expect both.
   */
  'membership.sessions_end': {
    readonly actorType: 'operator';
    readonly objectType: 'membership';
    readonly detail: { readonly sessions: number };
  };
  /** Written by provisioning only. */
  'membership.mfa_reset': {
    readonly actorType: 'system';
    readonly objectType: 'membership';
    readonly detail: ProvisioningRun & { readonly sessionsEnded: number };
  };
  'alert_recipient.add': {
    readonly actorType: 'operator';
    readonly objectType: 'alert_recipient';
    readonly detail: null;
  };
  'alert_recipient.remove': {
    readonly actorType: 'operator';
    readonly objectType: 'alert_recipient';
    readonly detail: null;
  };
  'alert_recipient.confirm': {
    readonly actorType: 'anonymous';
    readonly objectType: 'alert_recipient';
    readonly detail: null;
  };
  /**
   * Emergency messages (CMS-14; docs/portal-v2/stage-c-emergency.md section 7). Both actions are
   * in the class "every attempt, whatever its result" (D3). Never the heading or the body: the
   * text is in the `emergency_message` row the event names.
   * - success: the severity, the scope, the number of screens it targets at the trigger (for
   *   `all`, the organisation's screens that are not deleted) and the expiry.
   * - refused by the hourly limit: `{ reason: 'rate_limited' }` and no object id, because no
   *   message row was made; written as the value of its own change, as a refused publish
   *   (`auditRejectedPublication`).
   * - refused by the licence's limits on a message (in try-out, while locked, or to a parked
   *   screen: shared decision 5; docs/licence-parked-screens-design.md section 3.12):
   *   `{ reason: 'licence_restricted' }` and no object id, the same way.
   * A role refusal stays `security.permission_denied`; an unknown screen or message is a 404
   * with no row.
   */
  'emergency.trigger': {
    readonly actorType: 'operator';
    readonly objectType: 'emergency_message';
    /** Null when the trigger was refused before a message row existed. */
    readonly objectId: string | null;
    readonly detail:
      | {
          readonly severity: EmergencySeverity;
          readonly scope: EmergencyScope;
          readonly screens: number;
          /** UTC timestamp, the message's `expires_at`. */
          readonly expiresAt: string;
        }
      | { readonly reason: 'rate_limited' | 'licence_restricted' };
  };
  /** No detail (null, as every action with none), only the message it names. */
  'emergency.clear': {
    readonly actorType: 'operator';
    readonly objectType: 'emergency_message';
    readonly detail: null;
  };
  /**
   * Wayfinding maps (CMS-116; docs/wayfinding-plan.md section 7.3, item 3), written by
   * apps/api/src/routes/wayfinding.ts on the transaction of each change. Ids, counts and closed
   * codes only: never a name, a public title, a label, a starting place, a token, an address, a
   * document or a hash of one (a SHA-256 is a token-shaped run to scripts/lib/audit-row-scan.ts).
   * The map is named by `siteId`, a row id, and by the object id.
   */
  'wayfinding.map_create': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_map';
    readonly detail: { readonly siteId: string | null };
  };
  /** The fields that changed, by name (WAYFINDING_MAP_FIELDS), never a value but the site's id. */
  'wayfinding.map_update': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_map';
    readonly detail: {
      readonly fields: readonly WayfindingMapField[];
      readonly siteId?: string | null;
    };
  };
  /** Hides the map: what was published on it and how many links stopped answering with it. */
  'wayfinding.map_delete': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_map';
    readonly detail: {
      readonly publishedVersionId: string | null;
      readonly activeLinks: number;
    };
  };
  /**
   * An import, in the class "every attempt at an upload, whatever its result" (D3).
   * - success: the object is the new version; its map, the size of its normalised document,
   *   which checker passed it and how many warning codes it kept.
   * - refused (`denied`): the object is the map; why, from a closed list, and for `faults` how
   *   many findings the answer listed (at most WAYFINDING_IMPORT_MAX_FAULTS). Never a finding's
   *   text, a path or a name from the document. `not_json`, `too_deep`, `faults` and
   *   `too_large` (the checked text over the limit) are the document's; `full` a ceiling of
   *   versions; `stale` an edited map whose map got another version since the editor read the list
   *   (WayfindingImportQuerySchema); `not_checked` an import that could not be checked then (another import of the map
   *   in flight, every check slot taken, or the time budget spent). Committed as the value of a
   *   change of its own (the route's), as a refused publish is.
   * Not in the class, and written by no row: an unknown map (404), the switch and the read-only
   * rule (409s decided before the attempt, as for a publish's 404), a request the framework
   * refuses before the route runs (no body or another content type, 400 and 415, and a declared
   * or read length over the limit, 413), and a role refusal (security.permission_denied).
   */
  'wayfinding.version_import': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_map_version' | 'wayfinding_map';
    readonly detail:
      | {
          readonly mapId: string;
          readonly bytes: number;
          readonly checkerVersion: number;
          readonly warningCodes: number;
        }
      | {
          readonly mapId: string;
          readonly reason:
            'not_json' | 'too_deep' | 'too_large' | 'faults' | 'full' | 'stale' | 'not_checked';
          readonly faults?: number;
        };
  };
  /**
   * In the class "every attempt, whatever its result" (D3; plan section 7.3, item 3): a publish
   * refused because another came first (`stale`), because the version is already published (or was,
   * and the request does not say `again`), because the stored document no longer passes the
   * checker or today's rules would show visitors something else than the public part stored when
   * it was published before (`check_failed`) or because its
   * public part lacks the starting place of an active link (`link_start_hidden`), because a closure
   * in force or to come is not among those the member was shown (`closure_unseen`) or closes
   * something the public part lacks or draws differently and was not accepted (`closure_reopened`),
   * because the member did not confirm a way newly free of steps (`step_free_unconfirmed`) or what
   * happens to an emergency place, its closed ways included (`emergency_unconfirmed`), or because
   * one would have no way on foot, or nobody could work out whether it has (`emergency_no_way`;
   * DEC-63), commits its row
   * as the value of its change, as a refused playlist publish does; so does one refused by the
   * read-only rule (`licence_required`: the route decides it, as the playlist publish does) or
   * while the organisation's wayfinding is switched off (`switched_off`), each after the map and
   * the version were found, and one that could not be checked then (`not_checked`: every check
   * slot taken, or the time budget spent). A role refusal stays `security.permission_denied`; an unknown map or
   * version answers 404 and writes none.
   * - success: the version, the one it replaced (null for none), the sentence confirmed (W4) and
   *   the size of the public document, and how many closures the member accepted it may open again.
   */
  'wayfinding.publish': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_map';
    readonly detail:
      | {
          readonly versionId: string;
          readonly replacedVersionId: string | null;
          readonly confirmation: WayfindingPublishConfirmation;
          readonly publicBytes: number;
          readonly closuresReopened: number;
        }
      | {
          readonly versionId: string;
          readonly reason:
            | 'stale'
            | 'already_published'
            | 'check_failed'
            | 'link_start_hidden'
            | 'closure_unseen'
            | 'closure_reopened'
            | 'step_free_unconfirmed'
            | 'emergency_unconfirmed'
            | 'emergency_no_way'
            | 'licence_required'
            | 'switched_off'
            | 'not_checked';
        };
  };
  /** The version taken down. */
  'wayfinding.withdraw': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_map';
    readonly detail: { readonly versionId: string };
  };
  /** A link made: its map and whether it names a starting place, never which. */
  'wayfinding.link_create': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_link';
    readonly detail: { readonly mapId: string; readonly hasStart: boolean };
  };
  /**
   * A link revoked (D3: every attempt at a revocation). A link that is unknown, already revoked
   * or of a deleted map answers 404 and writes none, as the emergency clear does: one
   * conditional statement, so no attempt can fail after its lookup.
   */
  'wayfinding.link_revoke': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_link';
    readonly detail: { readonly mapId: string };
  };
  /**
   * A closure of paths and connectors of the published map (step 5.2, threat T29): how many it
   * names, never which; why, from the closed list; when; and what the route finder said it cuts
   * off, with every other closure of that time: the public places reached from no entrance,
   * screen or link start any more, for each way of travelling (null when it could not say).
   * `confirmed`: the member was told and closed anyway. Its refusals write no row.
   */
  'wayfinding.closure_add': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_closure';
    readonly detail: {
      readonly mapId: string;
      readonly versionId: string;
      readonly paths: number;
      readonly connectors: number;
      readonly reason: WayfindingClosureReason;
      readonly startsAt: string;
      readonly endsAt: string;
      readonly cutOff: {
        readonly walk: number;
        readonly stepFree: number;
        readonly vehicle: number;
      } | null;
      /** The public places with no way out to an entrance any more, counted as `cutOff` is. */
      readonly noWayOut: {
        readonly walk: number;
        readonly stepFree: number;
        readonly vehicle: number;
      } | null;
      readonly confirmed: boolean;
    };
  };
  /** A closure ended before its time; `inForce` false: before it had begun. */
  'wayfinding.closure_clear': {
    readonly actorType: 'operator';
    readonly objectType: 'wayfinding_closure';
    readonly detail: {
      readonly mapId: string;
      readonly paths: number;
      readonly connectors: number;
      readonly inForce: boolean;
    };
  };
  /**
   * The per-organisation switch (CMS-18 section 4.2). Written by the offline tool alone
   * (`scripts/org-feature.ts`, scripts/lib/org-feature.ts), in the transaction that sets the
   * flag, for every run that changes it (a run that finds the flag already so writes none:
   * `nothing_changed`). The object is the organisation. The detail is the feature and its new
   * value, and the references a provisioning run records; never a name or an address.
   */
  'org.feature_set': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: ProvisioningRun & {
      readonly feature: OrgFeature;
      readonly enabled: boolean;
    };
  };
  /**
   * A licence TINNOX staff gave the organisation (docs/licence-phase-1-build-spec.md sections 4
   * and 5). Written by provisioning alone (`org-create` with the licence options, and
   * `licence-grant`; scripts/lib/provision.ts), in the transaction that inserts the licence. The
   * object is the organisation, as for `org.feature_set`. The detail is closed and strict
   * (LicenceGrantAuditDetailSchema): the public licence number, plan, screens, the instants it
   * counts between, the reason code and the run's references; never a name, no free text.
   */
  'org.licence_grant': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceGrantAuditDetail;
  };
  /**
   * A licence's end set again by `licence-end` (scripts/lib/provision.ts), in the transaction of
   * its one conditional UPDATE; a run that finds the end already so writes none
   * (`nothing_changed`). The detail (LicenceEndAuditDetailSchema) names the licence, its end
   * before and after, how it was set and the run's references.
   */
  'org.licence_end': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceEndAuditDetail;
  };
  /**
   * The organisation's licence contacts set by TINNOX staff (docs/licence-email-phase-design.md
   * sections 3.1 and 5.4): `licence-contact`, and `org-create` and `licence-grant` with
   * `--contact` (scripts/lib/provision.ts), in the transaction that writes the list; a run that
   * finds the list already so writes none (`nothing_changed`). The detail
   * (LicenceContactSetAuditDetailSchema) holds the counts before and after and the run's
   * references, never an address; `after` is 0 only for `--removed-on-request`.
   */
  'org.licence_contact_set': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceContactSetAuditDetail;
  };
  /**
   * A licence contact confirmed its address from the link it was sent
   * (docs/licence-email-phase-design.md sections 3.2 and 5.4), written by the public route
   * `POST /api/licence-contacts/confirm` in the transaction of its one conditional UPDATE; an
   * unknown, used or expired link changes nothing and writes none. The detail
   * (LicenceContactConfirmAuditDetailSchema) names the contact, never the address, the token
   * or its hash.
   */
  'org.licence_contact_confirm': {
    readonly actorType: 'anonymous';
    readonly objectType: 'organization';
    readonly detail: LicenceContactConfirmAuditDetail;
  };
  /**
   * The notice job stored the hash and expiry of a confirmation link for a licence contact
   * (docs/licence-email-phase-design.md sections 3.2 and 5.4), in the transaction of that one
   * UPDATE; the e-mail goes out after the commit, so "issued", not "sent". The detail
   * (LicenceContactConfirmIssuedAuditDetailSchema) names the contact and which of its at most
   * three links, never the address, the token or its hash.
   */
  'org.licence_contact_confirm_issued': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceContactConfirmIssuedAuditDetail;
  };
  /**
   * A step of a licence notice (docs/licence-email-phase-design.md sections 5.2 and 5.4), written
   * by the notice job in the transaction of the step: `attempt` when it claims the notice before
   * sending, `sent` when it records that the mail provider took it, `closed` when a parked
   * screen's row closes. The detail (LicenceNoticeAuditDetailSchema) holds no address and no text.
   */
  'org.licence_notice': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceNoticeAuditDetail;
  };
  /**
   * Copies of one player reported in turn (docs/licence-copied-players-design.md section 6.4),
   * written by the copy_episodes job, once an episode, in the transaction of its claim. `staff` is
   * how many TINNOX staff addresses are mailed, 0 without a mail server. The customer's activity log
   * leaves the row out until step 2 of the design (apps/api/src/routes/audit.ts).
   */
  'org.licence_copies_seen': {
    readonly actorType: 'system';
    readonly objectType: 'display';
    readonly detail: { readonly staff: number };
  };
  /**
   * An offer TINNOX staff wrote for the organisation (docs/licence-stripe-design.md sections 4.1
   * and 9). Written by `licence-offer` alone (scripts/lib/provision.ts), in the transaction that
   * inserts the offer; a repeat writes none (`nothing_changed`). The detail
   * (LicenceOfferAuditDetailSchema) holds the terms with the price, the Stripe customer when this
   * run linked it, and the run's references; never the purchase order number.
   */
  'org.licence_offer': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceOfferAuditDetail;
  };
  /**
   * An offer withdrawn, so that it can no longer be paid (docs/licence-stripe-design.md sections
   * 4.1 and 9): by `licence-offer-withdraw`, or by `licence-offer` for the offer its new one
   * follows (scripts/lib/provision.ts), in the transaction of its one conditional UPDATE; an offer
   * already withdrawn writes none. The detail (LicenceOfferWithdrawAuditDetailSchema) names the
   * offer and the run's references.
   */
  'org.licence_offer_withdraw': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceOfferWithdrawAuditDetail;
  };
  /**
   * The organisation's Stripe customer corrected by `licence-customer`
   * (docs/licence-stripe-design.md section 9; scripts/lib/provision.ts), in the transaction of its
   * one UPDATE; a run that finds the customer already linked writes none. The first link is in the
   * row of the organisation's first offer. The detail (LicenceCustomerAuditDetailSchema) holds the
   * old and the new customer id and the run's references, and nothing of the customer itself.
   */
  'org.licence_customer': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicenceCustomerAuditDetail;
  };
  /**
   * A paid Stripe invoice of the organisation (docs/licence-stripe-design.md sections 5.2 and 6.3),
   * written by the route that takes Stripe's messages: `success` with the licence it bought, in the
   * transaction that inserts it, or `denied` with the reason no licence was written. A message sent
   * again about an invoice that has its licence writes none. The detail
   * (LicencePaidAuditDetailSchema) holds what the invoice came to and its number, or the reason alone
   * when the organisation has no such offer, and nothing of who paid it.
   */
  'org.licence_paid': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: LicencePaidAuditDetail;
  };
  /**
   * A client address whose messages to the Stripe webhook fail the signature check
   * (docs/licence-stripe-design.md section 6.2): one row when an address starts failing in a window
   * and one when it reaches the limit, never one per message, as `wayfinding.link_rejected`.
   * Unscoped: a message that is not Stripe's names no organisation.
   */
  'org.licence_webhook_refused': {
    readonly actorType: 'anonymous';
    readonly objectType: null;
    readonly detail: LicenceWebhookRefusedAuditDetail;
  };
  /**
   * The six actions of a customer's deletion (docs/customer-deletion-design.md sections 2 and 4),
   * written by org-delete alone (scripts/lib/org-delete.ts), each in the transaction of the change
   * it records. They hold the case, staff codes, codes of ./deletion.ts, times and counts: no name,
   * address, free text or path. This one: staff sent the notice; `clockFrom` is the start of the
   * lock, or of the try-out clock, that it covers.
   */
  'org.deletion_notice': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: DeletionRun & {
      readonly clock: 'locked' | 'tryout';
      readonly clockFrom: string;
    };
  };
  /** A recorded notice withdrawn before any start; `requestRef` is the case it was recorded under. */
  'org.deletion_notice_withdrawn': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: DeletionRun & { readonly reason: DeletionWithdrawal };
  };
  /**
   * The start, which closes the organisation. The three answers are what staff confirmed;
   * `firstStartedAt` is the time of the first start, from the register, on basis `restore` alone.
   */
  'org.deletion_started': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: DeletionRun & {
      readonly approvedBy: string;
      readonly basis: DeletionBasis;
      readonly noDispute: true;
      readonly noLegalHold: true;
      readonly noOpenPayment: true;
      readonly firstStartedAt?: string;
    };
  };
  /**
   * One kind of change of the start, or one round of a later step, with the number of rows (of
   * switches, for `features_off`). `accounts`, on `members` alone: how many sign-in accounts staff
   * confirmed as handled. A round that finds nothing writes no row.
   */
  'org.deletion_step': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: DeletionRun & {
      readonly step: DeletionStep;
      readonly count: number;
      readonly accounts?: number;
    };
  };
  /** The media folder found absent by org-files-delete on the server, at `filesAbsentAt`. */
  'org.deletion_files': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: DeletionRun & DeletionFiles;
  };
  /** The end: only kept rows are left, and the folder was found absent again. Written once. */
  'org.deleted': {
    readonly actorType: 'system';
    readonly objectType: 'organization';
    readonly detail: DeletionRun & DeletionFiles;
  };
  'security.csrf_rejected': {
    readonly actorType: 'operator';
    readonly objectType: null;
    /** `route` is the route pattern, never the address that was asked for. */
    readonly detail: {
      readonly reason: string;
      readonly method: string;
      readonly route: string | null;
    };
  };
  'security.permission_denied': {
    readonly actorType: 'operator';
    readonly objectType: 'route' | 'membership' | 'invite';
    readonly detail: {
      readonly permission: readonly PermissionKey[];
      readonly method: string;
      readonly route: string;
      readonly reason:
        'role' | 'role_changed' | 'rank' | 'self' | 'grant' | 'last_owner' | 'not_signed_in';
      readonly refusalsInWindow?: number;
      readonly throttled?: boolean;
    };
  };
}

/**
 * The features TINNOX staff switch on per organisation (CMS-18 section 4.2; wayfinding maps,
 * CMS-116 decision W16). Closed: a new feature is a decision, recorded here.
 */
export const ORG_FEATURES = ['web_pages', 'wayfinding'] as const;
export type OrgFeature = (typeof ORG_FEATURES)[number];

/**
 * The details of the `app.*` actions for a web page (CMS-18 section 4.3), which build step 3
 * writes through the existing actions: the type and the names of the fields that changed, never
 * a value. The address and its host are never in a detail (section 2.3): no field of these types
 * can hold one, and `WebPageField` is a closed list of names.
 */
export interface WebAppAuditDetails {
  readonly 'app.create': { readonly type: WebAppType };
  readonly 'app.update': { readonly fields: readonly WebPageField[] };
  readonly 'app.delete': { readonly type: WebAppType };
}

type Shaped<A extends keyof AuditEventShapes> = A;
type Listed<A extends AuditAction> = A;
/**
 * The actions and the shapes are the same list. A compile error on the first line names an
 * action of AUDIT_ACTIONS that has no entry in AuditEventShapes: add the entry. One on the
 * second names an entry whose action is not in AUDIT_ACTIONS: remove it, or add the action.
 */
export type ShapedAuditAction = Shaped<AuditAction>;
export type ListedAuditShape = Listed<keyof AuditEventShapes>;

/**
 * The actor of a row and its id (AG-3.3): an operator is named by the membership id and a player
 * by its registration id, so neither may be left out; the system and an anonymous caller have no
 * id. An action whose actor may be unknown says so with its own `actorId` in AuditEventShapes.
 */
type ActorOf<T> = T extends 'operator' | 'player'
  ? { readonly actorType: T; readonly actorId: string }
  : { readonly actorType: T; readonly actorId: null };

/**
 * The object of a row and its id (AG-3.3): an action that names a kind of object names the
 * object too, and one that names no kind names nothing. An action whose object may not exist yet
 * (a refused upload) says so with its own `objectId` in AuditEventShapes.
 */
type ObjectOf<T> = T extends null
  ? { readonly objectType: null; readonly objectId: null }
  : { readonly objectType: T; readonly objectId: string };

type ActorFieldsOf<S extends { readonly actorType: AuditActorType }> = S extends {
  readonly actorId: infer I;
}
  ? { readonly actorType: S['actorType']; readonly actorId: I }
  : ActorOf<S['actorType']>;

type ObjectFieldsOf<S extends { readonly objectType: string | null }> = S extends {
  readonly objectId: infer I;
}
  ? { readonly objectType: S['objectType']; readonly objectId: I }
  : ObjectOf<S['objectType']>;

/**
 * One audit event as the writers take it: the action picks the actor, the object kind and the
 * detail it may carry, and the actor and object kinds pick whether an id must be given. Ids are
 * membership, registration and row ids: never a name, an e-mail address or a token. No time:
 * the database stamps `occurred_at`. The organisation is not a field either: the database takes
 * it from the transaction.
 */
export type AuditEventOf<A extends AuditAction> = {
  readonly [K in A & keyof AuditEventShapes]: {
    readonly action: K;
    readonly result: AuditResult;
    readonly detail: AuditEventShapes[K]['detail'];
  } & ActorFieldsOf<AuditEventShapes[K]> &
    ObjectFieldsOf<AuditEventShapes[K]>;
}[A & keyof AuditEventShapes];

/** The part of an action before its first dot; what the audit log can be filtered by. */
export const AUDIT_CATEGORIES = [
  'auth',
  'display',
  'pairing',
  'player',
  'media',
  'tag',
  'folder',
  'app',
  'playlist',
  'schedule',
  'layout',
  'publication',
  'player_release',
  'player_channel',
  'player_update',
  'invite',
  'membership',
  'alert_recipient',
  'emergency',
  'wayfinding',
  'org',
  'security',
] as const;
export const AuditCategorySchema = z.enum(AUDIT_CATEGORIES);
export type AuditCategory = z.infer<typeof AuditCategorySchema>;

/** Category of a stored action: everything before the first dot. */
export function auditCategoryOf(action: string): string {
  const dot = action.indexOf('.');
  return dot === -1 ? action : action.slice(0, dot);
}

export const AUDIT_ACTOR_TYPES = ['operator', 'player', 'system', 'anonymous'] as const;
export const AuditActorTypeSchema = z.enum(AUDIT_ACTOR_TYPES);
export type AuditActorType = z.infer<typeof AuditActorTypeSchema>;

export const AUDIT_RESULTS = ['success', 'failure', 'denied'] as const;
export const AuditResultSchema = z.enum(AUDIT_RESULTS);
export type AuditResult = z.infer<typeof AuditResultSchema>;

export const AuditEventDtoSchema = z
  .object({
    id: z.string().regex(/^[0-9]+$/),
    occurredAt: UtcTimestampSchema,
    actorType: AuditActorTypeSchema,
    /** Membership id, registration id, or null. Never a name, email or token. */
    actorId: z.string().max(100).nullable(),
    action: z.string().max(80),
    objectType: z.string().max(40).nullable(),
    objectId: z.string().max(100).nullable(),
    result: AuditResultSchema,
    /** Small structured context. Never file content, secrets or signed URLs. */
    detail: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();
export type AuditEventDto = z.infer<typeof AuditEventDtoSchema>;

/** Query of `GET /api/audit`. The filters combine; paging with `before` keeps them. */
export const AuditListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    /** Return events with id lower than this (newest first paging). */
    before: z
      .string()
      .regex(/^[0-9]{1,18}$/)
      .optional(),
    /** Only events whose action starts with this category, for example `media`. */
    category: AuditCategorySchema.optional(),
    /** Only events with this result. */
    result: AuditResultSchema.optional(),
  })
  .strict();
export type AuditListQuery = z.infer<typeof AuditListQuerySchema>;

export const AuditListResponseSchema = z
  .object({
    items: z.array(AuditEventDtoSchema),
    nextBefore: z.string().nullable(),
  })
  .strict();
export type AuditListResponse = z.infer<typeof AuditListResponseSchema>;

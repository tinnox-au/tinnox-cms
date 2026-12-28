/**
 * A display's content rectangle and its delivery state: what was published to it and what
 * its player last reported. Shared by the display routes, the player routes, the dashboard
 * and publishing, so it lives outside routes/ (decision D6).
 */
import {
  ABSOLUTE,
  HEARTBEAT_SCHEMA_VERSION_V4,
  PlayerErrorSchema,
  PlayerStateSchema,
  ReportedSoundSchema,
  StagingPhaseSchema,
  type DeliveryStatusView,
  type Rect,
} from '@tinnox/contracts';
import type { OrgReadTx } from '@tinnox/db';
import {
  buildDeliveryStatusView,
  holdDayOf,
  holdOfDay,
  type LicenceGrant,
  type NoticeRecord,
  type ReportedState,
  type RunState,
} from '@tinnox/domain';
import { z } from 'zod';
import type { AppContext } from './context.ts';
import { bigintToNumber, iso, isoOrNull } from './db-helpers.ts';
import { readLicencesAndParking, type Parking } from './licence.ts';

export function contentRectOf(row: {
  content_x: number | null;
  content_y: number | null;
  content_width: number | null;
  content_height: number | null;
}): Rect | null {
  if (
    row.content_x === null ||
    row.content_y === null ||
    row.content_width === null ||
    row.content_height === null
  ) {
    return null;
  }
  return {
    x: row.content_x,
    y: row.content_y,
    width: row.content_width,
    height: row.content_height,
  };
}

const StoredStagingSchema = z
  .object({
    publicationId: z.uuid(),
    phase: StagingPhaseSchema,
    assetsDone: z.number().int().nonnegative(),
    assetsTotal: z.number().int().nonnegative(),
  })
  .strict();

interface DeliveryRow {
  desired_publication_id: string | null;
  desired_at: Date | null;
  reporting_registration_id: string | null;
  last_seq: string | null;
  downloaded_publication_id: string | null;
  active_publication_id: string | null;
  active_item_index: number | null;
  player_state: string | null;
  staging: unknown;
  last_errors: unknown;
  reported_schema_version: number | null;
  reported_sound: string | null;
  last_heartbeat_at: Date | null;
}

export const DELIVERY_COLUMNS = `desired_publication_id, desired_at, reporting_registration_id, last_seq,
  downloaded_publication_id, active_publication_id, active_item_index, player_state, staging,
  last_errors, reported_schema_version, reported_sound, last_heartbeat_at`;

/** Maps a display_delivery row onto the domain's ReportedState, re-validating stored JSON. */
export function reportedStateOf(row: DeliveryRow | undefined): ReportedState {
  if (row === undefined) {
    return {
      registrationId: null,
      lastSeq: null,
      downloadedPublicationId: null,
      activePublicationId: null,
      activeItemIndex: null,
      playerState: null,
      staging: null,
      errors: [],
      sound: null,
      lastHeartbeatAt: null,
    };
  }
  const staging = StoredStagingSchema.safeParse(row.staging);
  const errors = z.array(PlayerErrorSchema).safeParse(row.last_errors);
  const state = PlayerStateSchema.safeParse(row.player_state);
  // Only beside the version that carries it: an API from before 0042 leaves the column as it was.
  const saysSound = (row.reported_schema_version ?? 1) >= HEARTBEAT_SCHEMA_VERSION_V4;
  const sound = ReportedSoundSchema.safeParse(saysSound ? row.reported_sound : null);
  return {
    registrationId: row.reporting_registration_id,
    lastSeq: row.last_seq === null ? null : bigintToNumber(row.last_seq),
    downloadedPublicationId: row.downloaded_publication_id,
    activePublicationId: row.active_publication_id,
    activeItemIndex: row.active_item_index,
    playerState: state.success ? state.data : null,
    staging: staging.success ? staging.data : null,
    errors: errors.success ? errors.data : [],
    sound: sound.success ? sound.data : null,
    lastHeartbeatAt: isoOrNull(row.last_heartbeat_at),
  };
}

export type { DeliveryRow };

/** What the heartbeat reads and writes of a display's runs (0040), beside DELIVERY_COLUMNS. */
export interface RunRow {
  reporting_registration_id: string | null;
  recent_runs: (string | null)[] | null;
  recent_runs_at: Date[] | null;
  run_returns: number;
  run_returns_since: Date | null;
  copies_first_seen_at: Date | null;
  copies_last_seen_at: Date | null;
}

export const RUN_COLUMNS = `recent_runs, recent_runs_at, run_returns, run_returns_since,
  copies_first_seen_at, copies_last_seen_at`;

/** Maps a display_delivery row onto the domain's RunState (docs/licence-copied-players-design.md 6.3). */
export function runStateOf(row: RunRow): RunState {
  return {
    registrationId: row.reporting_registration_id,
    recentRuns: row.recent_runs ?? [],
    recentRunsAt: row.recent_runs_at ?? [],
    runReturns: row.run_returns,
    runReturnsSince: row.run_returns_since,
    copiesFirstSeenAt: row.copies_first_seen_at,
    copiesLastSeenAt: row.copies_last_seen_at,
  };
}

/** The values of RUN_COLUMNS, in their order. */
export function runValues(runs: RunState): unknown[] {
  return [
    runs.recentRuns,
    runs.recentRunsAt,
    runs.runReturns,
    runs.runReturnsSince,
    runs.copiesFirstSeenAt,
    runs.copiesLastSeenAt,
  ];
}

type StatusRow = DeliveryRow & {
  display_id: string;
  registration_id: string | null;
  reported_version: string | null;
};

/**
 * The delivery status view of one display (`displayId`) or of every display of
 * the organisation (null), in the order of the display list. One query either
 * way; a display that never had a publication or a report simply has no
 * delivery columns. The player's version is only in the heartbeat history, so it is null once the
 * last report is older than that history is kept. At most `ABSOLUTE.maxListItems` displays are returned.
 * Each view also says whether the display is parked, and from when a coming drop of the
 * organisation's limit will park it (readParking; docs/licence-parked-screens-design.md sections
 * 3.7 and 3.10), and whether it is held and its hold day (readHolds;
 * docs/licence-email-phase-design.md section 6.6).
 */
export async function loadStatusViews(
  tx: OrgReadTx,
  ctx: AppContext,
  displayId: string | null,
): Promise<DeliveryStatusView[]> {
  const { rows } = await tx.query<StatusRow>(
    `SELECT d.id AS display_id, pr.id AS registration_id,
            dd.desired_publication_id, dd.desired_at, dd.reporting_registration_id, dd.last_seq,
            dd.downloaded_publication_id, dd.active_publication_id, dd.active_item_index,
            dd.player_state, dd.staging, dd.last_errors, dd.reported_schema_version,
            dd.reported_sound, dd.last_heartbeat_at,
            h.version AS reported_version
     FROM display d
     LEFT JOIN player_registration pr
       ON pr.display_id = d.id AND pr.org_id = d.org_id AND pr.revoked_at IS NULL
     LEFT JOIN display_delivery dd ON dd.display_id = d.id AND dd.org_id = d.org_id
     LEFT JOIN LATERAL (
       SELECT hl.payload->'player'->>'version' AS version FROM heartbeat_log hl
       WHERE hl.display_id = d.id AND hl.org_id = d.org_id AND hl.registration_id = pr.id
       ORDER BY hl.received_at DESC, hl.id DESC LIMIT 1
     ) h ON true
     WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
       AND ($1::uuid IS NULL OR d.id = $1::uuid)
     ORDER BY d.created_at, d.id
     LIMIT $2`,
    [displayId, ABSOLUTE.maxListItems],
  );
  const now = ctx.now();
  const { grants, parking } = await readLicencesAndParking(tx, now);
  const holdOfDisplay = await readHolds(tx, grants, parking, now, ctx.config.licenceHoldsOff);
  return rows.map((row) =>
    buildDeliveryStatusView({
      displayId: row.display_id,
      activeRegistrationId: row.registration_id,
      desired:
        row.desired_publication_id === null || row.desired_at === null
          ? null
          : { publicationId: row.desired_publication_id, publishedAt: iso(row.desired_at) },
      reported: reportedStateOf(row),
      now,
      staleAfterSeconds: ctx.config.limits.heartbeatStaleAfterSeconds,
      parked: parking.parked.has(row.display_id),
      parkedFrom: parkedFromOf(parking, row.display_id),
      // A screen with nothing published is never held (section 6.1).
      ...(row.desired_publication_id === null ? NOT_HELD : holdOfDisplay(row.display_id)),
      reportedVersion: row.reported_version,
    }),
  );
}

const NOT_HELD = { held: false, holdFrom: null } as const;

/**
 * Whether each screen of the organisation of `tx` is held at `now`, and its hold day, as its
 * status view says them (docs/licence-email-phase-design.md section 6.6), by the rule of the
 * manifest route (holdDayOf, holdOfDay; section 6.1): held under rule A, or under rule B while it
 * is parked now (`parking`, read from the same licences, `grants`). The hold day is given once the
 * screen is held, and for a parked screen once its `parked` e-mail was handed over. The notices
 * are read only when a rule can apply: the organisation is locked, or a screen is parked; then one
 * statement reads the `ended` notices handed over and the open `parked` rows handed over of the
 * screens parked now. With `holdsOff` (LICENCE_HOLDS_OFF, section 6.9) nothing is read or held.
 */
async function readHolds(
  tx: OrgReadTx,
  grants: readonly LicenceGrant[],
  parking: Parking,
  now: Date,
  holdsOff: boolean,
): Promise<(displayId: string) => { held: boolean; holdFrom: string | null }> {
  if (holdsOff || (parking.state.state !== 'locked' && parking.parked.size === 0)) {
    return () => NOT_HELD;
  }
  const { rows } = await tx.query<{
    kind: 'ended' | 'parked';
    about: Date;
    display_id: string | null;
    sent_at: Date;
  }>(
    `SELECT kind, about, display_id, sent_at FROM licence_notice
     WHERE org_id = app_org_id() AND sent_at IS NOT NULL
       AND (kind = 'ended'
            OR (kind = 'parked' AND closed_at IS NULL AND display_id = ANY($1::uuid[])))`,
    [[...parking.parked]],
  );
  const notices = rows.map((row): NoticeRecord => ({
    kind: row.kind,
    about: row.about.getTime(),
    displayId: row.display_id,
    sentAt: row.sent_at.getTime(),
    closedAt: null,
  }));
  const at = now.getTime();
  return (displayId) => {
    const facts = { grants, notices, displayId, holdsOff };
    const parkedNow = parking.parked.has(displayId);
    const day = holdDayOf(facts, at);
    const hold = holdOfDay(day, at);
    const held = hold === 'held' || (hold === 'held_while_parked' && parkedNow);
    const told = held || (day?.rule === 'parked' && parkedNow);
    return { held, holdFrom: day !== null && told ? iso(new Date(day.from)) : null };
  };
}

/** When `displayId` will be parked if nothing changes, as the status view says it, or null. */
function parkedFromOf(parking: Parking, displayId: string): string | null {
  const from = parking.parkedFrom.get(displayId);
  return from === undefined ? null : iso(new Date(from));
}

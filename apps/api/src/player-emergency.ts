/**
 * The device side of emergency messages (CMS-14, DEC-40; docs/portal-v2/stage-c-emergency.md
 * sections 4 to 7): what a heartbeat version 2 reply names, and what a report may acknowledge.
 * Every statement runs on the device's own organisation handle and is filtered by the
 * credential's display, so a player learns only of a message that targets its display, never
 * another screen's, even inside its organisation. The operator side (trigger, clear, list, status) is in the operator routes.
 */
import {
  EMERGENCY_MAX_DURATION_MS,
  EMERGENCY_SEVERITIES,
  EmergencyHeartbeatMessageSchema,
  type EmergencyHeartbeatMessage,
} from '@tinnox/contracts';
import type { OrgTx } from '@tinnox/db';

/** "The message targets this display" (section 2): scope `all`, or a target row for it. */
const TARGETS_DISPLAY = `(m.scope = 'all' OR EXISTS (
    SELECT 1 FROM emergency_target et
    WHERE et.emergency_id = m.id AND et.org_id = app_org_id() AND et.display_id = $1))`;

export interface ActiveEmergencyRead {
  /** The one message this display shows now, or null. */
  readonly message: EmergencyHeartbeatMessage | null;
  /** The id of a stored message this API will not send (it breaks the contract's rules); else null. */
  readonly unsendableId: string | null;
}

/**
 * The message a version 2 reply names for this display: active (not cleared, and the database's
 * clock before its expiry), targeting the display; of several, the highest severity, then the
 * newest (section 1.2). One statement.
 *
 * - The clock is the database's, read as this statement starts (`statement_timestamp()`), not as
 *   the transaction started: the heartbeat may have waited for its row lock since then, and a
 *   message that ran out meanwhile must not be named. It is stable within the statement, so the
 *   partial index on (org_id, expires_at) is still used.
 * - Nothing is returned unless the credential's registration is still the active one of this
 *   display as the statement runs. A request past its credential lookup finishes (D8), so the
 *   registration may have been revoked since; a revoked credential learns nothing here. A deleted
 *   screen has no active registration, so `all` never reaches it.
 * - `remainingMs` is bounded to what the contract allows: a message committed by a transaction
 *   that started after this statement can be a few milliseconds over 24 hours.
 * - The text was checked by the same contract when the message was sent. It is checked again
 *   because a version 2 player refuses a whole reply whose text breaks a rule it knows, and
 *   loses the publication hint with it: such a row names no message and is reported, so the
 *   heartbeat itself keeps working.
 */
export async function activeEmergencyForDisplay(
  tx: OrgTx,
  device: { readonly displayId: string; readonly registrationId: string },
): Promise<ActiveEmergencyRead> {
  const { rows } = await tx.query<{
    id: string;
    severity: string;
    heading: string;
    body: string;
    remaining_ms: number;
  }>(
    `SELECT m.id, m.severity, m.heading, m.body,
            ceil(extract(epoch FROM (m.expires_at - statement_timestamp())) * 1000)::float8
              AS remaining_ms
     FROM emergency_message m
     WHERE m.org_id = app_org_id()
       AND m.cleared_at IS NULL AND m.expires_at > statement_timestamp()
       AND ${TARGETS_DISPLAY}
       AND EXISTS (
         SELECT 1 FROM player_registration pr
         WHERE pr.id = $2 AND pr.org_id = app_org_id() AND pr.display_id = $1
           AND pr.revoked_at IS NULL)
     ORDER BY array_position($3::text[], m.severity), m.created_at DESC, m.id DESC
     LIMIT 1`,
    [device.displayId, device.registrationId, [...EMERGENCY_SEVERITIES]],
  );
  const row = rows[0];
  if (row === undefined) return { message: null, unsendableId: null };
  const parsed = EmergencyHeartbeatMessageSchema.safeParse({
    id: row.id,
    severity: row.severity,
    content: { type: 'text', heading: row.heading, body: row.body },
    remainingMs: Math.min(EMERGENCY_MAX_DURATION_MS, Math.max(1, row.remaining_ms)),
  });
  return parsed.success
    ? { message: parsed.data, unsendableId: null }
    : { message: null, unsendableId: row.id };
}

/**
 * Whether a message of this organisation targets the display, active or not: a cleared or
 * expired message still counts, because that is how a player names it one last time (section 6).
 * Another organisation's id finds no row under row-level security, as an id never issued.
 */
export async function emergencyTargetsDisplay(
  tx: OrgTx,
  displayId: string,
  emergencyId: string,
): Promise<boolean> {
  const { rowCount } = await tx.query(
    `SELECT 1 FROM emergency_message m
     WHERE m.id = $2 AND m.org_id = app_org_id() AND ${TARGETS_DISPLAY}`,
    [displayId, emergencyId],
  );
  return rowCount === 1;
}

/**
 * The record that the display's player reported showing the message: one row per screen and
 * message, kept after the message ends, with the database's time of the first report (section
 * 6). A repeat is absorbed, so the first time stays. It is the player's word, not proof of the
 * panel.
 */
export async function recordEmergencyFirstReport(
  tx: OrgTx,
  displayId: string,
  emergencyId: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO emergency_delivery (emergency_id, display_id, org_id)
     VALUES ($2, $1, app_org_id())
     ON CONFLICT (emergency_id, display_id) DO NOTHING`,
    [displayId, emergencyId],
  );
}

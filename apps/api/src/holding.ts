/**
 * The holding id and the holding manifest with it (docs/licence-email-phase-design.md section
 * 6.3), for the manifest and heartbeat routes (slice E6). The body is packages/domain's
 * (holdingManifest); only the id needs a hash, so it is worked out here, with node:crypto. Pure
 * and synchronous: nothing is stored, and the same screen always gets the same id, so 304 keeps
 * working and any change of what it shows gives a new id.
 *
 * Below them, the one read of those routes (sections 6.4 and 6.5): the screen the holding manifest
 * is built from while it is held (readHeldDisplay; the rule is packages/domain's holdOf). It reads
 * on the handle it is given, for the organisation of the device credential, by row-level security
 * and `app_org_id()`.
 */
import { createHash } from 'node:crypto';
import { ManifestV3Schema, type ManifestV3 } from '@tinnox/contracts';
import type { OrgReadTx } from '@tinnox/db';
import {
  holdOf,
  holdingManifest,
  type HoldingDisplay,
  type HoldingManifestBody,
  type NoticeRecord,
} from '@tinnox/domain';
import { contentRectOf } from './display-state.ts';
import { licenceGrantOf, readParkingOfRows, type GrantRow } from './licence.ts';
import { DISPLAY_PLAN_COLUMNS, type DisplayPlanRow } from './publishing.ts';

/** The prefix of what the id hashes: a new holding version changes it. */
const HOLDING_ID_PREFIX = 'tinnox-holding/1';

/** JSON with every object's keys in code-point order and no white space. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * The first 128 bits of the SHA-256 of `HOLDING_ID_PREFIX`, the display id and the canonical JSON
 * of the body, joined by line feeds, as an RFC 9562 version 8 UUID: never equal to a stored
 * publication's version 4 id.
 */
function idOf(body: HoldingManifestBody): string {
  const bytes = createHash('sha256')
    .update([HOLDING_ID_PREFIX, body.displayId, canonicalJson(body)].join('\n'), 'utf8')
    .digest()
    .subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The holding id of `display`: the `publicationId` of its holding manifest. */
export function holdingIdOf(display: HoldingDisplay): string {
  return idOf(holdingManifest(display));
}

/**
 * The holding manifest of `display` with its id. Throws when it fails ManifestV3Schema (a screen
 * row no manifest can carry) or names a zone the runtime does not know, as buildManifest does.
 */
export function holdingManifestOf(display: HoldingDisplay): ManifestV3 {
  new Intl.DateTimeFormat('en', { timeZone: display.timeZone });
  const body = holdingManifest(display);
  const parsed = ManifestV3Schema.safeParse({ ...body, publicationId: idOf(body) });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `holding manifest failed schema validation: ${first ? `${first.path.join('.')}: ${first.message}` : 'unknown'}`,
    );
  }
  return parsed.data;
}

/** One row of readHeldDisplay's read: a licence, or a notice a hold rests on. */
interface HoldRow {
  source: 'licence' | 'ended' | 'parked';
  screens: number | null;
  starts_at: Date | null;
  ends_at: Date | null;
  reason: string | null;
  about: Date | null;
  sent_at: Date | null;
}

const isLicence = (row: HoldRow): row is HoldRow & GrantRow =>
  row.source === 'licence' &&
  row.screens !== null &&
  row.starts_at !== null &&
  row.ends_at !== null &&
  row.reason !== null;

/**
 * The screen `displayId` of the organisation of `tx`, as its holding manifest and id are built from
 * it, while it shows the holding screen at `now` (holdOf; sections 6.1 and 6.4), else null: by the
 * API's clock, as the read-only gate judges the licence, if it has something published. A screen
 * with nothing published is never held, which each caller checks before it asks.
 * One statement reads what the rule needs: every licence, the `ended` notices handed over (one
 * per lock, of which the rule takes the current lock's), and this screen's open `parked` row if
 * it was handed over. Only when that row has passed its hold day is the screen's parking read
 * (readParkingOfRows): it is held while it is parked now, so it is released at its next poll,
 * without waiting for the job to close the row. With `holdsOff` (LICENCE_HOLDS_OFF, section 6.9)
 * nothing is held and nothing is read. No lock, as readParking takes none. The screen's row is read
 * only while it is held.
 */
export async function readHeldDisplay(
  tx: OrgReadTx,
  displayId: string,
  now: Date,
  holdsOff: boolean,
): Promise<HoldingDisplay | null> {
  if (holdsOff) return null;
  const { rows } = await tx.query<HoldRow>(
    `SELECT 'licence' AS source, screens, starts_at, ends_at, reason,
            NULL::timestamptz AS about, NULL::timestamptz AS sent_at
     FROM licence_grant WHERE org_id = app_org_id()
     UNION ALL
     SELECT kind, NULL, NULL, NULL, NULL, about, sent_at
     FROM licence_notice
     WHERE org_id = app_org_id() AND sent_at IS NOT NULL
       AND (kind = 'ended' OR (kind = 'parked' AND display_id = $1 AND closed_at IS NULL))`,
    [displayId],
    { prepared: true },
  );
  const licences = rows.filter(isLicence);
  const notices = rows.flatMap((row): NoticeRecord[] =>
    row.source === 'licence' || row.about === null || row.sent_at === null
      ? []
      : [
          {
            kind: row.source,
            about: row.about.getTime(),
            displayId: row.source === 'parked' ? displayId : null,
            sentAt: row.sent_at.getTime(),
            closedAt: null,
          },
        ],
  );
  const hold = holdOf(
    { grants: licences.map(licenceGrantOf), notices, displayId, holdsOff },
    now.getTime(),
  );
  const held =
    hold === 'held_while_parked'
      ? (await readParkingOfRows(tx, licences, now)).parked.has(displayId)
      : hold === 'held';
  return held ? readHoldingDisplay(tx, displayId) : null;
}

/**
 * The row of the screen `displayId` as the holding manifest and its id read it, or null when the
 * organisation of `tx` has no such screen.
 */
async function readHoldingDisplay(
  tx: OrgReadTx,
  displayId: string,
): Promise<HoldingDisplay | null> {
  const { rows } = await tx.query<DisplayPlanRow>(
    `SELECT ${DISPLAY_PLAN_COLUMNS} FROM display d WHERE d.id = $1 AND d.org_id = app_org_id()`,
    [displayId],
  );
  const row = rows[0];
  if (row === undefined) return null;
  return {
    id: row.id,
    canvas: { width: row.canvas_width, height: row.canvas_height },
    contentRect: contentRectOf(row),
    rotation: row.rotation,
    workingHours: row.working_hours,
    timeZone: row.site_timezone,
  };
}

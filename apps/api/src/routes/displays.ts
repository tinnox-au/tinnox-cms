/**
 * Sites, displays, their sound, pairing claim, player revocation and delivery status.
 * Every read runs inside readOrg with the organisation of the verified session; every write
 * runs inside changeAsOperator, which checks the member's role again first and writes the audit
 * rows the change returns on its transaction (auth/permissions.ts).
 */
import {
  ABSOLUTE,
  ASSIGNMENT_KEYS,
  CanvasSpecSchema,
  DisplayCreateSchema,
  DisplayPatchSchema,
  DisplaySoundPatchSchema,
  IdParamSchema,
  PairingClaimRequestSchema,
  ROUTES,
  type AssignmentKey,
  type Canvas,
  type DeliveryStatusListResponse,
  type DeliveryStatusView,
  type DisplayDto,
  type DisplayListResponse,
  type DisplayPatch,
  type DisplaySoundPatch,
  type Limits,
  type PairingClaimResponse,
  type RevokePlayerResponse,
  type Rotation,
  type SiteListResponse,
  type WorkingHours,
} from '@tinnox/contracts';
import {
  revokeDisplayPlayer,
  softDeleteDisplay,
  pairingClaim,
  readOrg,
  unaudited,
  withCountedLimit,
  type AuditInput,
  type Change,
  type OrgReadTx,
  type OrgTx,
} from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { isDeepStrictEqual } from 'node:util';
import { changeAsOperator, licenceRequired, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import { perMinute, type AppContext } from '../context.ts';
import { accept, iso, refuse, type Decision } from '../db-helpers.ts';
import { contentRectOf, loadStatusViews } from '../display-state.ts';
import { found, HttpError, notFound, parseInput } from '../errors.ts';
import { licenceLimitReached, readLicenceState, screenLimitOfClaim } from '../licence.ts';
import { updateTags, UNKNOWN_TAG } from '../tags.ts';

interface DisplayRow {
  id: string;
  site_id: string;
  name: string;
  description: string | null;
  canvas_width: number;
  canvas_height: number;
  content_x: number | null;
  content_y: number | null;
  content_width: number | null;
  content_height: number | null;
  default_fit: 'contain' | 'cover';
  route: 'browser';
  rotation: Rotation;
  working_hours: WorkingHours | null;
  alert_offline_minutes: number | null;
  alert_back_online: boolean;
  sound_muted: boolean;
  sound_volume: number;
  created_at: Date;
  updated_at: Date;
  registration_id: string | null;
  registered_at: Date | null;
  tag_ids: string[];
  assigned_playlist_id: string | null;
  /** Null when nothing is assigned. A deleted playlist cannot be assigned. */
  assigned_playlist_name: string | null;
  /** The four schedule columns are set together, or all null (a playlist or nothing assigned). */
  assigned_schedule_id: string | null;
  assigned_schedule_name: string | null;
  assigned_schedule_playlist_id: string | null;
  assigned_schedule_playlist_name: string | null;
  /** The four layout columns are set together, or all null; the playlist is the main zone's. */
  assigned_layout_id: string | null;
  assigned_layout_name: string | null;
  assigned_layout_playlist_id: string | null;
  assigned_layout_playlist_name: string | null;
}

const DISPLAY_SELECT = `
  SELECT d.id, d.site_id, d.name, d.description, d.canvas_width, d.canvas_height,
         d.content_x, d.content_y, d.content_width, d.content_height,
         d.default_fit, d.route, d.rotation, d.working_hours, d.alert_offline_minutes,
         d.alert_back_online, d.sound_muted, d.sound_volume, d.created_at, d.updated_at,
         pr.id AS registration_id, pr.created_at AS registered_at,
         ARRAY(SELECT dt.tag_id FROM display_tag dt
               WHERE dt.display_id = d.id AND dt.org_id = d.org_id
               ORDER BY dt.created_at, dt.tag_id)::text[] AS tag_ids,
         ap.id AS assigned_playlist_id, ap.name AS assigned_playlist_name,
         asch.id AS assigned_schedule_id, asch.name AS assigned_schedule_name,
         asp.id AS assigned_schedule_playlist_id, asp.name AS assigned_schedule_playlist_name,
         lay.id AS assigned_layout_id, lay.name AS assigned_layout_name,
         lmp.id AS assigned_layout_playlist_id, lmp.name AS assigned_layout_playlist_name
  FROM display d
  LEFT JOIN player_registration pr
    ON pr.display_id = d.id AND pr.org_id = d.org_id AND pr.revoked_at IS NULL
  LEFT JOIN playlist ap
    ON ap.id = d.assigned_playlist_id AND ap.org_id = d.org_id AND ap.deleted_at IS NULL
  LEFT JOIN schedule asch ON asch.id = d.assigned_schedule_id AND asch.org_id = d.org_id
  LEFT JOIN playlist asp ON asp.id = asch.default_playlist_id AND asp.org_id = asch.org_id
  LEFT JOIN layout lay ON lay.id = d.assigned_layout_id AND lay.org_id = d.org_id
  LEFT JOIN layout_zone lz ON lz.layout_id = lay.id AND lz.org_id = lay.org_id AND lz.position = 0
  LEFT JOIN playlist lmp ON lmp.id = lz.playlist_id AND lmp.org_id = lz.org_id
  WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL`;

function toDisplayDto(row: DisplayRow): DisplayDto {
  return {
    id: row.id,
    siteId: row.site_id,
    name: row.name,
    description: row.description,
    canvas: { width: row.canvas_width, height: row.canvas_height },
    contentRect: contentRectOf(row),
    defaultFit: row.default_fit,
    rotation: row.rotation,
    workingHours: row.working_hours,
    alertOfflineMinutes: row.alert_offline_minutes,
    alertBackOnline: row.alert_back_online,
    sound: { muted: row.sound_muted, volume: row.sound_volume },
    route: row.route,
    player:
      row.registration_id === null || row.registered_at === null
        ? null
        : { registrationId: row.registration_id, registeredAt: iso(row.registered_at) },
    tagIds: row.tag_ids.slice(0, ABSOLUTE.maxTagsPerItem),
    assignedPlaylist:
      row.assigned_playlist_id === null || row.assigned_playlist_name === null
        ? null
        : { id: row.assigned_playlist_id, name: row.assigned_playlist_name },
    assignedSchedule:
      row.assigned_schedule_id === null ||
      row.assigned_schedule_name === null ||
      row.assigned_schedule_playlist_id === null ||
      row.assigned_schedule_playlist_name === null
        ? null
        : {
            id: row.assigned_schedule_id,
            name: row.assigned_schedule_name,
            defaultPlaylist: {
              id: row.assigned_schedule_playlist_id,
              name: row.assigned_schedule_playlist_name,
            },
          },
    assignedLayout:
      row.assigned_layout_id === null ||
      row.assigned_layout_name === null ||
      row.assigned_layout_playlist_id === null ||
      row.assigned_layout_playlist_name === null
        ? null
        : {
            id: row.assigned_layout_id,
            name: row.assigned_layout_name,
            mainPlaylist: {
              id: row.assigned_layout_playlist_id,
              name: row.assigned_layout_playlist_name,
            },
          },
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

const ASSIGNMENT_COLUMNS = {
  assignedPlaylistId: 'assigned_playlist_id',
  assignedScheduleId: 'assigned_schedule_id',
  assignedLayoutId: 'assigned_layout_id',
} as const satisfies Record<AssignmentKey, string>;

/**
 * The assignment columns as the one UPDATE writes them: a key the patch names takes its
 * value; a key it does not name is cleared when another key is set to an id, and otherwise
 * keeps the stored value. The contract refuses two ids; the database refuses a row with two.
 */
function assignmentAfter(
  current: Readonly<Record<(typeof ASSIGNMENT_COLUMNS)[AssignmentKey], string | null>>,
  patch: DisplayPatch,
): Record<AssignmentKey, string | null> {
  const assigning = ASSIGNMENT_KEYS.some((key) => typeof patch[key] === 'string');
  const after = (key: AssignmentKey): string | null =>
    patch[key] !== undefined ? patch[key] : assigning ? null : current[ASSIGNMENT_COLUMNS[key]];
  return {
    assignedPlaylistId: after('assignedPlaylistId'),
    assignedScheduleId: after('assignedScheduleId'),
    assignedLayoutId: after('assignedLayoutId'),
  };
}

async function loadDisplay(tx: OrgReadTx, id: string): Promise<DisplayRow | null> {
  const { rows } = await tx.query<DisplayRow>(`${DISPLAY_SELECT} AND d.id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Writes the named part of a screen's sound setting. The other part is read under the row's lock,
 * so a volume saved while somebody mutes the screen leaves it muted. No key changes, so a row that
 * only refers to the screen does not wait. A setting that is already as asked for writes nothing.
 */
async function changeSound(
  tx: OrgTx,
  membershipId: string,
  id: string,
  patch: DisplaySoundPatch,
): Promise<Change<DisplayDto>> {
  const locked = await tx.query<{ sound_muted: boolean; sound_volume: number }>(
    `SELECT d.sound_muted, d.sound_volume FROM display d
     WHERE d.id = $1 AND d.org_id = app_org_id() AND d.deleted_at IS NULL FOR NO KEY UPDATE`,
    [id],
  );
  const current = found(locked.rows[0], 'The screen');
  const muted = patch.muted ?? current.sound_muted;
  const volume = patch.volume ?? current.sound_volume;
  const changed = muted !== current.sound_muted || volume !== current.sound_volume;
  if (changed) {
    await tx.query(
      `UPDATE display SET sound_muted = $2, sound_volume = $3
       WHERE id = $1 AND org_id = app_org_id()`,
      [id, muted, volume],
    );
  }
  const row = await loadDisplay(tx, id);
  if (row === null) throw new Error('locked display is not visible');
  return {
    value: toDisplayDto(row),
    audit: changed
      ? {
          actorType: 'operator',
          actorId: membershipId,
          action: 'display.sound',
          objectType: 'display',
          objectId: id,
          result: 'success',
          detail: { muted, volume },
        }
      : unaudited('nothing_changed'),
  };
}

/** Configured limits may be tighter than the schema's absolute bounds. */
function assertCanvasWithinLimits(canvas: Canvas, limits: Limits): void {
  for (const [side, value] of [
    ['width', canvas.width],
    ['height', canvas.height],
  ] as const) {
    if (value < limits.minCanvasSidePx || value > limits.maxCanvasSidePx) {
      throw new HttpError('validation_failed', 'The canvas size is outside the allowed range.', {
        details: [
          {
            path: `canvas.${side}`,
            message: `must be between ${limits.minCanvasSidePx} and ${limits.maxCanvasSidePx} pixels`,
          },
        ],
      });
    }
  }
}

/**
 * The edit locks a playlist, schedule or layout before assigning it and the tags it sets
 * or removes before changing the joins. If a constraint still refuses a reference, give
 * the same answer as for an unknown id.
 */
const ASSIGNMENT_GONE = {
  display_assigned_playlist_fk: () => notFound('The playlist'),
  display_assigned_playlist_guard: () => notFound('The playlist'),
  display_assigned_schedule_fk: () => notFound('The schedule'),
  display_assigned_layout_fk: () => notFound('The layout'),
  ...UNKNOWN_TAG,
} as const satisfies ConstraintAnswers;

export function registerDisplayRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  app.get(ROUTES.sites, async (request): Promise<SiteListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<{ id: string; name: string; timezone: string }>(
        'SELECT id, name, timezone FROM site WHERE org_id = app_org_id() ORDER BY name, id',
      );
      return { items: rows.map((r) => ({ id: r.id, name: r.name, timezone: r.timezone })) };
    });
  });

  app.get(ROUTES.displays, async (request): Promise<DisplayListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<DisplayRow>(`${DISPLAY_SELECT} ORDER BY d.created_at, d.id`);
      return { items: rows.map(toDisplayDto) };
    });
  });

  app.post(ROUTES.displays, async (request, reply): Promise<DisplayDto> => {
    const session = operatorOf(request);
    const input = parseInput(DisplayCreateSchema, request.body, 'display');
    assertCanvasWithinLimits(input.canvas, config.limits);
    const created = await changeAsOperator(ctx, request, async (tx) => {
      const site = await tx.query('SELECT 1 FROM site WHERE id = $1 AND org_id = app_org_id()', [
        input.siteId,
      ]);
      if (site.rowCount !== 1) throw notFound('The site');
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO display (org_id, site_id, name, canvas_width, canvas_height,
                              content_x, content_y, content_width, content_height, default_fit)
         VALUES (app_org_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          input.siteId,
          input.name,
          input.canvas.width,
          input.canvas.height,
          input.contentRect?.x ?? null,
          input.contentRect?.y ?? null,
          input.contentRect?.width ?? null,
          input.contentRect?.height ?? null,
          input.defaultFit,
        ],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) throw new Error('display insert returned no row');
      const row = await loadDisplay(tx, id);
      if (row === null) throw new Error('created display is not visible');
      return {
        value: toDisplayDto(row),
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'display.create',
          objectType: 'display',
          objectId: id,
          result: 'success',
          detail: { canvas: input.canvas, contentRect: input.contentRect },
        },
      };
    });
    void reply.code(201);
    return created;
  });

  app.get(ROUTES.displayPattern, async (request): Promise<DisplayDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const row = found(await loadDisplay(tx, id), 'The screen');
      return toDisplayDto(row);
    });
  });

  /**
   * Partial update. Assigning a playlist, a schedule or a layout changes nothing on
   * the display: what it plays stays its current publication until a push (decision
   * P2-05). A display has at most one of the three: assigning one takes the others
   * off the display.
   * The working hours are replaced whole, so a patch of them names the hours it was edited from,
   * and answers 409 `stale` while others are stored (D24). The other fields have no
   * precondition: same-field edits are last-writer-wins (residual RES-55 in
   * docs/security/controls.json).
   */
  app.patch(ROUTES.displayPattern, async (request): Promise<DisplayDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const { expectedWorkingHours, ...patch } = parseInput(
      DisplayPatchSchema,
      request.body,
      'display',
    );
    return changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query<{
          name: string;
          description: string | null;
          canvas_width: number;
          canvas_height: number;
          content_x: number | null;
          content_y: number | null;
          content_width: number | null;
          content_height: number | null;
          default_fit: 'contain' | 'cover';
          assigned_playlist_id: string | null;
          assigned_schedule_id: string | null;
          assigned_layout_id: string | null;
          rotation: Rotation;
          working_hours: WorkingHours | null;
          alert_offline_minutes: number | null;
          alert_back_online: boolean;
        }>(
          `SELECT d.name, d.description, d.canvas_width, d.canvas_height,
                  d.content_x, d.content_y, d.content_width, d.content_height,
                  d.default_fit, d.assigned_playlist_id, d.assigned_schedule_id,
                  d.assigned_layout_id, d.rotation, d.working_hours,
                  d.alert_offline_minutes, d.alert_back_online
           FROM display d
           WHERE d.id = $1 AND d.org_id = app_org_id() AND d.deleted_at IS NULL FOR UPDATE`,
          [id],
        );
        const current = found(locked.rows[0], 'The screen');
        // Hours already stored as asked for are no conflict: a save sent again after a lost answer.
        if (
          patch.workingHours !== undefined &&
          !isDeepStrictEqual(current.working_hours, expectedWorkingHours) &&
          !isDeepStrictEqual(current.working_hours, patch.workingHours)
        ) {
          throw new HttpError(
            'stale',
            'These working hours were saved after the version this change was made on. Load the current version and make again any change they do not show.',
          );
        }
        // The combined result is re-checked: a canvas change can push an existing rectangle out of bounds.
        const spec = parseInput(
          CanvasSpecSchema,
          {
            canvas: patch.canvas ?? { width: current.canvas_width, height: current.canvas_height },
            contentRect:
              patch.contentRect === undefined ? contentRectOf(current) : patch.contentRect,
          },
          'display',
        );
        assertCanvasWithinLimits(spec.canvas, config.limits);

        const assign = patch.assignedPlaylistId;
        if (assign !== undefined && assign !== null) {
          // Held until commit, so the playlist cannot be deleted under the assignment.
          const playlist = await tx.query(
            `SELECT 1 FROM playlist
             WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR SHARE`,
            [assign],
          );
          if (playlist.rowCount !== 1) throw notFound('The playlist');
        }
        const assignSchedule = patch.assignedScheduleId;
        if (assignSchedule !== undefined && assignSchedule !== null) {
          // Held until commit, so the schedule cannot be deleted under the assignment.
          const schedule = await tx.query(
            'SELECT 1 FROM schedule WHERE id = $1 AND org_id = app_org_id() FOR SHARE',
            [assignSchedule],
          );
          if (schedule.rowCount !== 1) throw notFound('The schedule');
        }
        const assignLayout = patch.assignedLayoutId;
        if (assignLayout !== undefined && assignLayout !== null) {
          // Held until commit, so the layout cannot be deleted under the assignment.
          const layout = await tx.query(
            'SELECT 1 FROM layout WHERE id = $1 AND org_id = app_org_id() FOR SHARE',
            [assignLayout],
          );
          if (layout.rowCount !== 1) throw notFound('The layout');
        }
        const after = assignmentAfter(current, patch);

        // A change of tags alone leaves the row, and so its updated_at, as it is.
        const { tagIds, tagChanges, ...columns } = patch;
        if (Object.keys(columns).length > 0) {
          // Stringified, as node-postgres would send a JS array as a PostgreSQL
          // array; null stays SQL NULL (always on), never the jsonb 'null'.
          const hours =
            patch.workingHours === undefined ? current.working_hours : patch.workingHours;
          await tx.query(
            `UPDATE display
             SET name = $2, canvas_width = $3, canvas_height = $4,
                 content_x = $5, content_y = $6, content_width = $7, content_height = $8,
                 default_fit = $9, description = $10, assigned_playlist_id = $11,
                 rotation = $12, working_hours = $13::jsonb, assigned_schedule_id = $14,
                 assigned_layout_id = $15, alert_offline_minutes = $16, alert_back_online = $17
             WHERE id = $1 AND org_id = app_org_id()`,
            [
              id,
              patch.name ?? current.name,
              spec.canvas.width,
              spec.canvas.height,
              spec.contentRect?.x ?? null,
              spec.contentRect?.y ?? null,
              spec.contentRect?.width ?? null,
              spec.contentRect?.height ?? null,
              patch.defaultFit ?? current.default_fit,
              patch.description === undefined ? current.description : patch.description,
              after.assignedPlaylistId,
              patch.rotation ?? current.rotation,
              hours === null ? null : JSON.stringify(hours),
              after.assignedScheduleId,
              after.assignedLayoutId,
              patch.alertOfflineMinutes === undefined
                ? current.alert_offline_minutes
                : patch.alertOfflineMinutes,
              patch.alertBackOnline ?? current.alert_back_online,
            ],
          );
        }
        const tags = tagIds ?? tagChanges;
        const tagsChanged = tags !== undefined && (await updateTags(tx, 'display', id, tags));
        // A patch of tags alone that changed no tag wrote no row: nothing to audit.
        if (Object.keys(columns).length === 0 && !tagsChanged) {
          const unchanged = await loadDisplay(tx, id);
          if (unchanged === null) throw new Error('locked display is not visible');
          return { value: toDisplayDto(unchanged), audit: unaudited('nothing_changed') };
        }

        // The values written, in lower case as the database stores them: one spelling per
        // object in the trail. A key is recorded when the patch named it, and also when
        // assigning another kind took a stored assignment off the display, so the trail says
        // so without the reader knowing the "one of three" rule.
        const assignments: { [K in AssignmentKey]?: string | null } = {};
        for (const key of ASSIGNMENT_KEYS) {
          if (
            patch[key] !== undefined ||
            (current[ASSIGNMENT_COLUMNS[key]] !== null && after[key] === null)
          ) {
            assignments[key] = after[key]?.toLowerCase() ?? null;
          }
        }
        const row = await loadDisplay(tx, id);
        if (row === null) throw new Error('updated display is not visible');
        return {
          value: toDisplayDto(row),
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'display.update',
            objectType: 'display',
            objectId: id,
            result: 'success',
            detail: { fields: Object.keys(patch).sort(), ...assignments },
          },
        };
      },
      { constraints: ASSIGNMENT_GONE },
    );
  });

  /**
   * Deletes a screen (CMS-41). The row is kept with `deleted_at` (its publications are
   * immutable and refer to it) and every later request for it answers 404. In the order of
   * revoke-player: the 'screen_licence' lock, claims cancelled before the row is locked
   * (SCX-01), then the active registration revoked, so the player answers to `device_revoked`;
   * its tags and assignments are taken off, so tag counts and playlist, schedule and layout
   * deletes no longer see it.
   * Its open alert episode, if any, is closed by the next alert check (alerts.ts).
   */
  app.delete(ROUTES.displayPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(ctx, request, async (tx) => {
      const deleted = await softDeleteDisplay(tx, id);
      if (deleted === null) throw notFound('The screen');
      return {
        value: undefined,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'display.delete',
          objectType: 'display',
          objectId: id,
          result: 'success',
          detail: {
            revokedRegistrationId: deleted.revokedRegistrationId,
            cancelledPairingIds: deleted.cancelledPairingIds,
            tagCount: deleted.tagCount,
          },
        },
      };
    });
    return reply.code(204).send();
  });

  /**
   * D9: the operator claims a pairing code for one of the organisation's displays. Before the
   * code, the organisation's licences decide (docs/licence-phase-1-build-spec.md section 6.2), in
   * this order, inside the claim's own change:
   * 1. The screen, read under row-level security and with no lock: an unknown, another
   *    organisation's or a deleted id answers 404 and writes no row, so a refusal row below only
   *    ever names a screen of this organisation. sec.pairing_claim reads it again under the
   *    screen's pairing lock, so a delete that commits in between still answers 404.
   * 2. Not active, by the API's clock, as the session and the read-only gate judge it: 409
   *    licence_required and a `pairing.claim` denied row.
   * 3. Active: under the 'screen_licence' lock, the claim, when it fits under the screen limit or
   *    adds no screen (screenLimitOfClaim says what is counted, and why a new player for a screen
   *    that uses a licence is never refused); else 409 licence_limit_reached and a denied row.
   *    The state is read before the lock, with none (RES-136): no licence write takes it (neither
   *    staff's tool, which writes licence_grant as the migrator, nor sec.licence_grant_paid, for a
   *    paid invoice), so a read after it would not order a claim against a licence change either.
   * Both refusals come before pairingClaim, which is where wrong codes are counted, so neither
   * uses a wrong-code attempt and the code stays claimable.
   */
  app.post(
    ROUTES.displayClaimPattern,
    { config: { rateLimit: perMinute(ctx, 20) } },
    async (request): Promise<PairingClaimResponse> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      const { code } = parseInput(PairingClaimRequestSchema, request.body, 'pairing code');
      const denied = (
        reason: 'invalid_code' | 'rate_limited' | 'licence_required' | 'licence_limit_reached',
      ): AuditInput => ({
        actorType: 'operator',
        actorId: session.membershipId,
        action: 'pairing.claim',
        objectType: 'display',
        objectId: id,
        result: 'denied',
        // The code itself is never written to the audit trail.
        detail: { reason },
      });
      // The code, once the screen and the licences allow one more (step 3's insert).
      const claimCode = async (tx: OrgTx): Promise<Change<Decision<PairingClaimResponse>>> => {
        const result = await pairingClaim(tx, {
          code,
          displayId: id,
          membershipId: session.membershipId,
          maxFailures: config.limits.pairingMaxWrongAttempts,
          windowSeconds: config.limits.pairingSessionWindowSeconds,
        });
        if (result.outcome === 'display_not_found') throw notFound('The screen');
        if (result.outcome === 'claimed') {
          const claimed: AuditInput = {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'pairing.claim',
            objectType: 'display',
            objectId: id,
            result: 'success',
            // Older claims of this screen that were never collected; they can no longer complete.
            detail: {
              pairingId: result.pairingId,
              cancelledPairingIds: result.cancelledPairingIds,
            },
          };
          return {
            value: accept({
              displayId: id,
              pairingId: result.pairingId,
              replacedRegistrationId: result.replacedRegistrationId,
            }),
            audit:
              result.replacedRegistrationId === null
                ? claimed
                : [
                    claimed,
                    {
                      actorType: 'operator',
                      actorId: session.membershipId,
                      action: 'player.revoke',
                      objectType: 'player_registration',
                      objectId: result.replacedRegistrationId,
                      result: 'success',
                      detail: { reason: 'replaced', displayId: id },
                    },
                  ],
          };
        }
        if (result.outcome === 'rate_limited') {
          return {
            value: refuse(
              new HttpError(
                'pairing_locked',
                'Too many incorrect pairing codes. Wait a few minutes before trying again.',
              ),
            ),
            audit: denied(result.outcome),
          };
        }
        return {
          value: refuse(
            new HttpError(
              'pairing_code_invalid',
              'That pairing code is not valid. It may have expired or already been used; ask the player for a new code.',
            ),
          ),
          audit: denied(result.outcome),
        };
      };
      // A refused claim is a decision, not a throw, so its audit row (and a wrong code's count)
      // commits with it; the refusal is thrown once the transaction has committed.
      const decision = await changeAsOperator<Decision<PairingClaimResponse>>(
        ctx,
        request,
        async (tx) => {
          const { rows: screens } = await tx.query<{ id: string }>(
            `SELECT id FROM display
             WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
            [id],
          );
          found(screens[0], 'The screen');
          const { state, limit, trial } = await readLicenceState(tx, ctx.now());
          if (state !== 'active') {
            return {
              value: refuse(licenceRequired(state, trial)),
              audit: denied('licence_required'),
            };
          }
          return withCountedLimit(
            tx,
            screenLimitOfClaim(id, limit, (inUse): Change<Decision<PairingClaimResponse>> => ({
              value: refuse(licenceLimitReached(inUse, limit, trial)),
              audit: denied('licence_limit_reached'),
            })),
            () => claimCode(tx),
          );
        },
      );
      if (!decision.ok) throw decision.error;
      return decision.value;
    },
  );

  app.post(ROUTES.displayRevokePlayerPattern, async (request): Promise<RevokePlayerResponse> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return changeAsOperator(ctx, request, async (tx) => {
      // After the role check: the 'screen_licence' lock, the claims, then the row, then the
      // registration (revokeDisplayPlayer, SCX-01). An unknown, foreign or deleted id changes
      // nothing: 404.
      const revoked = await revokeDisplayPlayer(tx, id);
      if (revoked === null) throw notFound('The screen');
      const { cancelledPairingIds } = revoked;
      const registrationId = revoked.revokedRegistrationId;
      return {
        value: {
          revokedRegistrationId: registrationId,
          cancelledPairingCount: cancelledPairingIds.length,
        },
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'player.revoke',
          objectType: registrationId === null ? 'display' : 'player_registration',
          objectId: registrationId ?? id,
          result: 'success',
          detail: {
            reason: 'operator',
            displayId: id,
            hadActiveRegistration: registrationId !== null,
            cancelledPairingIds,
          },
        },
      };
    });
  });

  app.patch(ROUTES.displaySoundPattern, async (request): Promise<DisplayDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const patch = parseInput(DisplaySoundPatchSchema, request.body, 'sound setting');
    return changeAsOperator(ctx, request, (tx) => changeSound(tx, session.membershipId, id, patch));
  });

  /** Mute has a route of its own because it must work after a licence has lapsed (permissions.ts). */
  app.post(ROUTES.displayMutePattern, async (request): Promise<DisplayDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return changeAsOperator(ctx, request, (tx) =>
      changeSound(tx, session.membershipId, id, { muted: true }),
    );
  });

  // Desired vs downloaded vs reported-playing. Built from stored facts and the clock only.
  app.get(ROUTES.displayStatusPattern, async (request): Promise<DeliveryStatusView> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const [view] = await loadStatusViews(tx, ctx, id);
      if (view === undefined) throw notFound('The screen');
      return view;
    });
  });

  // The same view for every display, in the order of the display list.
  app.get(ROUTES.displaysStatus, async (request): Promise<DeliveryStatusListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => ({
      items: await loadStatusViews(tx, ctx, null),
    }));
  });
}

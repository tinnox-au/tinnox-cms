/**
 * Layouts (stage B, slice 4): a named split of a screen into two to four zones, each a
 * rectangle in basis points of the screen's content area with its own playlist; zone 0
 * is the main zone. A layout is an editable draft, as a playlist is: a push copies every
 * zone into an immutable publication (../publishing.ts, manifest version 5 or later), so editing
 * or deleting a layout never changes what a display is playing.
 */
import {
  ABSOLUTE,
  IdParamSchema,
  LayoutInputSchema,
  LayoutReplaceSchema,
  ROUTES,
  type LayoutDto,
  type LayoutInput,
  type LayoutListResponse,
} from '@tinnox/contracts';
import { readOrg, type Change, type OrgReadTx, type OrgTx } from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { changeAsOperator, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf, type OperatorSession } from '../auth/session.ts';
import type { AppContext } from '../context.ts';
import { bigintToNumber, iso } from '../db-helpers.ts';
import { lockAtVersion } from '../document-version.ts';
import { HttpError, notFound, parseInput } from '../errors.ts';

interface LayoutZoneRow {
  id: string;
  name: string;
  description: string | null;
  created_at: Date;
  updated_at: Date;
  assigned_display_count: string;
  schedule_count: string;
  playlist_id: string;
  playlist_name: string;
  zone_name: string | null;
  x_bp: number;
  y_bp: number;
  width_bp: number;
  height_bp: number;
}

/**
 * Every layout of the organisation (`id` null) or one, with its zones, in one statement:
 * one snapshot, so the DTO never sees a zone set half replaced by a PUT. Inner joins: a
 * layout written through the API always has two to four zones and a zone's playlist cannot
 * be deleted; a layout without zones (direct SQL only) is left out.
 */
async function loadLayouts(tx: OrgReadTx, id: string | null): Promise<LayoutDto[]> {
  const { rows } = await tx.query<LayoutZoneRow>(
    `WITH l AS (
       SELECT l.id, l.name, l.description, l.created_at, l.updated_at,
              (SELECT count(*) FROM display d
               WHERE d.assigned_layout_id = l.id AND d.org_id = l.org_id) AS assigned_display_count,
              (SELECT count(DISTINCT e.schedule_id) FROM schedule_event e
               WHERE e.layout_id = l.id AND e.org_id = l.org_id) AS schedule_count
       FROM layout l
       WHERE l.org_id = app_org_id() AND ($2::uuid IS NULL OR l.id = $2::uuid)
       ORDER BY lower(l.name), l.id
       LIMIT $1
     )
     SELECT l.id, l.name, l.description, l.created_at, l.updated_at, l.assigned_display_count,
            l.schedule_count, p.id AS playlist_id, p.name AS playlist_name, z.name AS zone_name,
            z.x_bp, z.y_bp, z.width_bp, z.height_bp
     FROM l
     JOIN layout_zone z ON z.layout_id = l.id AND z.org_id = app_org_id()
     JOIN playlist p ON p.id = z.playlist_id AND p.org_id = z.org_id
     ORDER BY lower(l.name), l.id, z.position`,
    [ABSOLUTE.maxListItems, id],
  );
  const layouts: LayoutDto[] = [];
  for (const row of rows) {
    const zone = {
      playlist: { id: row.playlist_id, name: row.playlist_name },
      name: row.zone_name,
      x: row.x_bp,
      y: row.y_bp,
      width: row.width_bp,
      height: row.height_bp,
    };
    const last = layouts.at(-1);
    if (last?.id === row.id) {
      last.zones.push(zone);
    } else {
      layouts.push({
        id: row.id,
        name: row.name,
        description: row.description,
        zones: [zone],
        assignedDisplayCount: bigintToNumber(row.assigned_display_count),
        scheduleCount: bigintToNumber(row.schedule_count),
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
      });
    }
  }
  return layouts;
}

/** The layout a PUT replaces, and the version its edit started from (D24). */
interface Replacing {
  readonly id: string;
  readonly expectedUpdatedAt: string;
}

/**
 * Writes the whole layout: a new one (`replacing` null) or a replacement of `replacing.id`,
 * refused with 404 when there is no such layout and with 409 stale when the stored version is
 * not the one it names.
 */
async function saveLayout(
  tx: OrgTx,
  session: OperatorSession,
  replacing: Replacing | null,
  input: LayoutInput,
): Promise<Change<LayoutDto>> {
  if (replacing !== null) {
    // Held until commit, and the version read under it, before the zones are touched. A push
    // takes a share lock on the same row before it reads the zones (loadLayoutDrafts), so it
    // publishes this edit whole or not at all; a second save waits here and then finds the
    // version this one writes.
    if (!(await lockAtVersion(tx, 'layout', replacing.id, replacing.expectedUpdatedAt))) {
      throw notFound('The layout');
    }
  }

  // Identifiers compare without regard to letter case and the database answers in
  // lower case. Lowered once here; only these values are used from here on.
  const zones = input.zones.map((zone) => ({ ...zone, playlistId: zone.playlistId.toLowerCase() }));

  // Every playlist must be live. Held until commit, so none can be deleted under the write.
  // Another organisation's playlist is invisible here, so it is answered as an unknown one.
  const live = await tx.query<{ id: string }>(
    `SELECT id FROM playlist
     WHERE org_id = app_org_id() AND deleted_at IS NULL AND id = ANY($1::uuid[]) FOR SHARE`,
    [[...new Set(zones.map((zone) => zone.playlistId))]],
  );
  const known = new Set(live.rows.map((row) => row.id));
  // Dotted paths, as parseInput names every other field of this body (LayoutInputSchema).
  const missing = zones.flatMap((zone, n) =>
    known.has(zone.playlistId) ? [] : [`zones.${n}.playlistId`],
  );
  if (missing.length > 0) {
    throw new HttpError(
      'validation_failed',
      'A playlist in this layout does not exist or was deleted.',
      { details: missing.map((path) => ({ path, message: 'The playlist was not found.' })) },
    );
  }

  let layoutId: string;
  if (replacing === null) {
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO layout (org_id, name, description)
       VALUES (app_org_id(), $1, $2) RETURNING id`,
      [input.name, input.description ?? null],
    );
    const created = inserted.rows[0]?.id;
    if (created === undefined) throw new Error('layout insert returned no row');
    layoutId = created;
  } else {
    layoutId = replacing.id;
    // Zone rows are replaced as a set: they have no UPDATE grant (migration 0011).
    await tx.query('DELETE FROM layout_zone WHERE layout_id = $1 AND org_id = app_org_id()', [
      layoutId,
    ]);
    // Always touches the row, so updated_at reflects zone changes too.
    await tx.query(
      `UPDATE layout
       SET name = $2, description = CASE WHEN $3::boolean THEN $4::text ELSE description END
       WHERE id = $1 AND org_id = app_org_id()`,
      [layoutId, input.name, input.description !== undefined, input.description ?? null],
    );
  }
  // Position 0 is the main zone.
  await tx.query(
    `INSERT INTO layout_zone (layout_id, position, org_id, playlist_id, name, x_bp, y_bp, width_bp, height_bp)
     SELECT $1, (t.ordinal - 1)::int, app_org_id(), t.playlist_id, t.name, t.x_bp, t.y_bp, t.width_bp, t.height_bp
     FROM unnest($2::uuid[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[])
          WITH ORDINALITY AS t(playlist_id, name, x_bp, y_bp, width_bp, height_bp, ordinal)`,
    [
      layoutId,
      zones.map((zone) => zone.playlistId),
      zones.map((zone) => zone.name ?? null),
      zones.map((zone) => zone.x),
      zones.map((zone) => zone.y),
      zones.map((zone) => zone.width),
      zones.map((zone) => zone.height),
    ],
  );
  const [dto] = await loadLayouts(tx, layoutId);
  if (dto === undefined) throw new Error('saved layout is not visible');
  return {
    value: dto,
    audit: {
      actorType: 'operator',
      actorId: session.membershipId,
      action: replacing === null ? 'layout.create' : 'layout.update',
      objectType: 'layout',
      objectId: layoutId,
      result: 'success',
      // Ids and a count, never names.
      detail: { mainPlaylistId: zones[0]?.playlistId ?? null, zoneCount: zones.length },
    },
  };
}

/**
 * The last line behind the FOR SHARE of `saveLayout`, which keeps every playlist live until
 * commit: without it, a zone's foreign key or its guard refuses a playlist deleted meanwhile.
 */
const playlistDeletedMeanwhile = (): HttpError =>
  new HttpError(
    'conflict',
    'A playlist in this layout was deleted meanwhile. Reload and try again.',
  );
const PLAYLIST_GONE = {
  layout_zone_playlist_fk: playlistDeletedMeanwhile,
  layout_zone_playlist_guard: playlistDeletedMeanwhile,
} as const satisfies ConstraintAnswers;

const layoutInUse = (message: string, details?: { path: string; message: string }[]): HttpError =>
  new HttpError('layout_in_use', message, details === undefined ? {} : { details });

/** The last line behind the delete's FOR UPDATE, which an assignment's FOR SHARE waits for. */
const ASSIGNED_MEANWHILE = {
  display_assigned_layout_fk: () =>
    layoutInUse('This layout has just been assigned to a screen. Try again.'),
  // A schedule took the layout in an event between the check of the delete and the DELETE
  // (CMS-203). The save's share lock on the layout makes one wait for the other, so this is the
  // last line; without it the foreign key would answer 500.
  schedule_event_layout_fk: () =>
    layoutInUse('This layout has just been added to a schedule. Try again.'),
} as const satisfies ConstraintAnswers;

export function registerLayoutRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  // shortcut: no pagination, the list is capped at ABSOLUTE.maxListItems; page it when an organisation has more layouts than that.
  app.get(ROUTES.layouts, async (request): Promise<LayoutListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => ({ items: await loadLayouts(tx, null) }));
  });

  app.post(ROUTES.layouts, async (request, reply): Promise<LayoutDto> => {
    const session = operatorOf(request);
    const input = parseInput(LayoutInputSchema, request.body, 'layout');
    const dto = await changeAsOperator(ctx, request, (tx) => saveLayout(tx, session, null, input), {
      constraints: PLAYLIST_GONE,
    });
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.layoutPattern, async (request): Promise<LayoutDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const [dto] = await loadLayouts(tx, id);
      if (dto === undefined) throw notFound('The layout');
      return dto;
    });
  });

  // Replaces the whole document: the name and every zone, in one transaction, from the version
  // the request names (D24): another stored version answers 409 stale. The description is
  // replaced only when the request carries it (null clears it), as the schedule PUT does.
  app.put(ROUTES.layoutPattern, async (request): Promise<LayoutDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const input = parseInput(LayoutReplaceSchema, request.body, 'layout');
    const replacing = { id, expectedUpdatedAt: input.expectedUpdatedAt };
    return changeAsOperator(ctx, request, (tx) => saveLayout(tx, session, replacing, input), {
      constraints: PLAYLIST_GONE,
    });
  });

  // Refused while a display has the layout assigned: the operator assigns other
  // content first, so no display is left pointing at nothing by accident.
  // Publications hold a copy of everything, so they are not affected.
  app.delete(ROUTES.layoutPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query(
          'SELECT 1 FROM layout WHERE id = $1 AND org_id = app_org_id() FOR UPDATE',
          [id],
        );
        if (locked.rowCount !== 1) throw notFound('The layout');
        const assigned = await tx.query<{ name: string }>(
          `SELECT d.name FROM display d
           WHERE d.assigned_layout_id = $1 AND d.org_id = app_org_id()
           ORDER BY lower(d.name), d.id LIMIT 5`,
          [id],
        );
        if (assigned.rows.length > 0) {
          throw layoutInUse(
            'This layout is assigned to a screen. Assign other content to the screen first.',
            assigned.rows.map((r) => ({ path: 'display', message: r.name })),
          );
        }
        // A layout that an event of a schedule names stays (CMS-203): the schedule is changed
        // first. Read after the lock, which a save of such a schedule waits for (it takes the
        // layout FOR SHARE), so each of the two sees the other's result.
        const scheduled = await tx.query<{ name: string }>(
          `SELECT s.name FROM schedule s
           WHERE s.org_id = app_org_id()
             AND EXISTS (SELECT 1 FROM schedule_event e
                         WHERE e.schedule_id = s.id AND e.org_id = s.org_id AND e.layout_id = $1)
           ORDER BY lower(s.name), s.id LIMIT 5`,
          [id],
        );
        if (scheduled.rows.length > 0) {
          throw layoutInUse(
            'This layout is used by a schedule. Change the schedule first.',
            scheduled.rows.map((r) => ({ path: 'schedule', message: r.name })),
          );
        }
        // Counted after the lock: a count read in the locking statement would be the one
        // from before a PUT this delete waited for.
        const zones = await tx.query(
          'DELETE FROM layout_zone WHERE layout_id = $1 AND org_id = app_org_id()',
          [id],
        );
        await tx.query('DELETE FROM layout WHERE id = $1 AND org_id = app_org_id()', [id]);
        return {
          value: undefined,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'layout.delete',
            objectType: 'layout',
            objectId: id,
            result: 'success',
            detail: { zoneCount: zones.rowCount ?? 0 },
          },
        };
      },
      { constraints: ASSIGNED_MEANWHILE },
    );
    return reply.code(204).send();
  });
}

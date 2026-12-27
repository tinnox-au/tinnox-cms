/**
 * Schedules (stage B, slice 3): a named timetable with a default playlist and an
 * ordered list of weekly events, each of which shows a playlist or a layout (CMS-203). A schedule is an editable draft, as a playlist
 * is: a push copies everything a player needs into an immutable publication
 * (../publishing.ts), so editing or deleting a schedule never changes what a
 * display is playing.
 *
 * Events are checked from the top and the first one that covers a moment wins,
 * so overlapping events are allowed: the order of the list decides.
 */
import {
  ABSOLUTE,
  IdParamSchema,
  ROUTES,
  ScheduleInputSchema,
  ScheduleReplaceSchema,
  type ScheduleDto,
  type ScheduleInput,
  type ScheduleListResponse,
  type ScheduleSummaryDto,
} from '@tinnox/contracts';
import { readOrg, type Change, type OrgReadTx, type OrgTx } from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { changeAsOperator, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf, type OperatorSession } from '../auth/session.ts';
import type { AppContext } from '../context.ts';
import { bigintToNumber, iso } from '../db-helpers.ts';
import { lockAtVersion } from '../document-version.ts';
import { found, HttpError, parseInput } from '../errors.ts';

interface ScheduleRow {
  id: string;
  name: string;
  description: string | null;
  created_at: Date;
  updated_at: Date;
  default_playlist_id: string;
  default_playlist_name: string;
  event_count: string;
  assigned_display_count: string;
}

/** Select list for `SCHEDULE_FROM`. A playlist that a schedule uses cannot be deleted (0009). */
const SCHEDULE_COLUMNS = `s.id, s.name, s.description, s.created_at, s.updated_at,
  dp.id AS default_playlist_id, dp.name AS default_playlist_name,
  (SELECT count(*) FROM schedule_event e
   WHERE e.schedule_id = s.id AND e.org_id = s.org_id) AS event_count,
  (SELECT count(*) FROM display d
   WHERE d.assigned_schedule_id = s.id AND d.org_id = s.org_id) AS assigned_display_count`;

const SCHEDULE_FROM = `schedule s
  JOIN playlist dp ON dp.id = s.default_playlist_id AND dp.org_id = s.org_id`;

/** The fields a schedule and its list row share. */
function scheduleFacts(row: ScheduleRow): Omit<ScheduleSummaryDto, 'eventCount'> {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    defaultPlaylist: { id: row.default_playlist_id, name: row.default_playlist_name },
    assignedDisplayCount: bigintToNumber(row.assigned_display_count),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function loadScheduleDto(tx: OrgReadTx, id: string): Promise<ScheduleDto | null> {
  const schedule = await tx.query<ScheduleRow>(
    `SELECT ${SCHEDULE_COLUMNS} FROM ${SCHEDULE_FROM}
     WHERE s.id = $1 AND s.org_id = app_org_id()`,
    [id],
  );
  const row = schedule.rows[0];
  if (row === undefined) return null;
  // node-postgres returns boolean[] as a JavaScript array.
  // An event shows a playlist or a layout, exactly one (schedule_event_one_content): the other
  // side of each LEFT JOIN is null. Both are read under the tenant policy.
  const events = await tx.query<{
    playlist_id: string | null;
    playlist_name: string | null;
    layout_id: string | null;
    layout_name: string | null;
    days: boolean[];
    start_time: string;
    end_time: string;
    start_date: string | null;
    end_date: string | null;
  }>(
    `SELECT e.playlist_id, p.name AS playlist_name, e.layout_id, l.name AS layout_name,
            e.days, e.start_time, e.end_time,
            to_char(e.start_date, 'YYYY-MM-DD') AS start_date,
            to_char(e.end_date, 'YYYY-MM-DD') AS end_date
     FROM schedule_event e
     LEFT JOIN playlist p ON p.id = e.playlist_id AND p.org_id = e.org_id
     LEFT JOIN layout l ON l.id = e.layout_id AND l.org_id = e.org_id
     WHERE e.schedule_id = $1 AND e.org_id = app_org_id()
     ORDER BY e.position`,
    [id],
  );
  return {
    ...scheduleFacts(row),
    events: events.rows.map((event) => ({
      playlist:
        event.playlist_id === null || event.playlist_name === null
          ? null
          : { id: event.playlist_id, name: event.playlist_name },
      layout:
        event.layout_id === null || event.layout_name === null
          ? null
          : { id: event.layout_id, name: event.layout_name },
      days: event.days,
      start: event.start_time,
      end: event.end_time,
      startDate: event.start_date,
      endDate: event.end_date,
    })),
  };
}

/**
 * Refuses dates on events while MANIFEST_V8_ENABLED is off (CMS-199), unless the schedule to
 * replace already holds some: then the save may keep, move or remove them. Read under the lock the
 * replacement holds.
 */
async function assertDatesAllowed(
  tx: OrgTx,
  replacingId: string | null,
  events: ScheduleInput['events'],
): Promise<void> {
  const details = events.flatMap((event, n) =>
    (['startDate', 'endDate'] as const)
      .filter((field) => event[field] !== null)
      .map((field) => ({
        path: `events.${n}.${field}`,
        message: `An event cannot have a ${field === 'startDate' ? 'first' : 'last'} day yet: dates are not switched on.`,
      })),
  );
  if (details.length === 0) return;
  if (replacingId !== null) {
    const { rows } = await tx.query<{ dated: boolean }>(
      `SELECT EXISTS (SELECT FROM schedule_event
                      WHERE schedule_id = $1 AND org_id = app_org_id()
                        AND num_nonnulls(start_date, end_date) > 0) AS dated`,
      [replacingId],
    );
    if (rows[0]?.dated === true) return;
  }
  throw new HttpError(
    'validation_failed',
    'Events cannot have dates yet: they will be switched on once the players are updated.',
    { details },
  );
}

/**
 * Refuses a layout in an event while MANIFEST_V9_ENABLED is off (CMS-203), unless the schedule to
 * replace already holds one: then the save may keep, change or remove it. Read under the lock the
 * replacement holds. The push is the gate that matters (the planner, and createPublication behind
 * it); this keeps a schedule nobody can push from being made.
 */
async function assertLayoutsAllowed(
  tx: OrgTx,
  replacingId: string | null,
  events: ScheduleInput['events'],
): Promise<void> {
  const details = events.flatMap((event, n) =>
    event.layoutId === null
      ? []
      : [
          {
            path: `events.${n}.layoutId`,
            message:
              'An event cannot show a layout yet: layouts in schedules are not switched on.',
          },
        ],
  );
  if (details.length === 0) return;
  if (replacingId !== null) {
    const { rows } = await tx.query<{ held: boolean }>(
      `SELECT EXISTS (SELECT FROM schedule_event
                      WHERE schedule_id = $1 AND org_id = app_org_id()
                        AND layout_id IS NOT NULL) AS held`,
      [replacingId],
    );
    if (rows[0]?.held === true) return;
  }
  throw new HttpError(
    'validation_failed',
    'Events cannot show a layout yet: layouts in schedules will be switched on once the players are updated.',
    { details },
  );
}

/** The two release switches a save asks: MANIFEST_V8_ENABLED and MANIFEST_V9_ENABLED. */
interface SaveSwitches {
  readonly dates: boolean;
  readonly layouts: boolean;
}

/** The schedule a PUT replaces, and the version its edit started from (D24). */
interface Replacing {
  readonly id: string;
  readonly expectedUpdatedAt: string;
}

/**
 * Writes the whole schedule: a new one (`replacing` null) or a replacement of `replacing.id`,
 * refused with 409 stale when the stored version is not the one it names.
 * Returns null when the schedule to replace does not exist. The audit event travels with the
 * DTO, so the caller returns it as the change.
 */
async function saveSchedule(
  tx: OrgTx,
  session: OperatorSession,
  replacing: Replacing | null,
  input: ScheduleInput,
  switches: SaveSwitches,
): Promise<Change<ScheduleDto> | null> {
  const id = replacing?.id ?? null;
  if (replacing !== null) {
    // Held until commit, and the version read under it. A push takes a share lock on the same
    // row before it reads the events (loadScheduleDrafts), so it publishes this edit whole or
    // not at all; a second save waits here and then finds the version this one writes.
    const live = await lockAtVersion(tx, 'schedule', replacing.id, replacing.expectedUpdatedAt);
    if (!live) return null;
  }
  if (!switches.layouts) await assertLayoutsAllowed(tx, id, input.events);
  if (!switches.dates) await assertDatesAllowed(tx, id, input.events);

  // Identifiers compare without regard to letter case and the database answers in
  // lower case. Lowered once here; only these values are used from here on.
  const defaultPlaylistId = input.defaultPlaylistId.toLowerCase();
  const events = input.events.map((event) => ({
    ...event,
    playlistId: event.playlistId?.toLowerCase() ?? null,
    layoutId: event.layoutId?.toLowerCase() ?? null,
  }));

  // Every layout must exist, in this organisation: the tenant policy hides every other one, so
  // another organisation's id reads exactly as an id that was never issued (DEC-35). Held until
  // commit, so none can be deleted under the write. Before the playlists: every path takes
  // rows in the order schedule, layout, playlist (docs/portal-v2/schedule-layouts.md 4.4).
  const layoutIds = [...new Set(events.flatMap((event) => event.layoutId ?? []))];
  if (layoutIds.length > 0) {
    const found = await tx.query<{ id: string }>(
      'SELECT id FROM layout WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) FOR SHARE',
      [layoutIds],
    );
    const seen = new Set(found.rows.map((row) => row.id));
    const gone = events.flatMap((event, n) =>
      event.layoutId === null || seen.has(event.layoutId) ? [] : [`events.${n}.layoutId`],
    );
    if (gone.length > 0) {
      throw new HttpError(
        'validation_failed',
        'A layout in this schedule does not exist or was deleted.',
        { details: gone.map((path) => ({ path, message: 'The layout was not found.' })) },
      );
    }
  }

  // Every playlist must be live. Held until commit, so none can be deleted under the write.
  const live = await tx.query<{ id: string }>(
    `SELECT id FROM playlist
     WHERE org_id = app_org_id() AND deleted_at IS NULL AND id = ANY($1::uuid[]) FOR SHARE`,
    [[...new Set([defaultPlaylistId, ...events.flatMap((event) => event.playlistId ?? [])])]],
  );
  const known = new Set(live.rows.map((row) => row.id));
  // Dotted paths, as parseInput names every other field of this body (ScheduleInputSchema).
  const missing = [
    ...(known.has(defaultPlaylistId) ? [] : ['defaultPlaylistId']),
    ...events.flatMap((event, n) =>
      event.playlistId === null || known.has(event.playlistId) ? [] : [`events.${n}.playlistId`],
    ),
  ];
  if (missing.length > 0) {
    throw new HttpError(
      'validation_failed',
      'A playlist in this schedule does not exist or was deleted.',
      { details: missing.map((path) => ({ path, message: 'The playlist was not found.' })) },
    );
  }

  let scheduleId: string;
  if (id === null) {
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO schedule (org_id, name, description, default_playlist_id)
       VALUES (app_org_id(), $1, $2, $3) RETURNING id`,
      [input.name, input.description ?? null, defaultPlaylistId],
    );
    const created = inserted.rows[0]?.id;
    if (created === undefined) throw new Error('schedule insert returned no row');
    scheduleId = created;
  } else {
    scheduleId = id;
    // Event rows are replaced as a set: they have no UPDATE grant (migration 0009).
    await tx.query('DELETE FROM schedule_event WHERE schedule_id = $1 AND org_id = app_org_id()', [
      id,
    ]);
    // Always touches the row, so updated_at reflects event changes too.
    await tx.query(
      `UPDATE schedule
       SET name = $2, description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
           default_playlist_id = $5
       WHERE id = $1 AND org_id = app_org_id()`,
      [
        id,
        input.name,
        input.description !== undefined,
        input.description ?? null,
        defaultPlaylistId,
      ],
    );
  }
  if (events.length > 0) {
    // A two-dimensional array cannot go through unnest, so the days travel as text literals.
    await tx.query(
      `INSERT INTO schedule_event
         (schedule_id, position, org_id, playlist_id, layout_id, days, start_time, end_time,
          start_date, end_date)
       SELECT $1, (t.ordinal - 1)::int, app_org_id(), t.playlist_id, t.layout_id,
              t.days::boolean[], t.start_time, t.end_time, t.start_date, t.end_date
       FROM unnest($2::uuid[], $8::uuid[], $3::text[], $4::text[], $5::text[], $6::date[],
                   $7::date[])
            WITH ORDINALITY AS t(playlist_id, layout_id, days, start_time, end_time, start_date,
                                 end_date, ordinal)`,
      [
        scheduleId,
        events.map((event) => event.playlistId),
        events.map((event) => `{${event.days.map((d) => (d ? 't' : 'f')).join(',')}}`),
        events.map((event) => event.start),
        events.map((event) => event.end),
        events.map((event) => event.startDate),
        events.map((event) => event.endDate),
        events.map((event) => event.layoutId),
      ],
    );
  }
  const dto = await loadScheduleDto(tx, scheduleId);
  if (dto === null) throw new Error('saved schedule is not visible');
  return {
    value: dto,
    audit: {
      actorType: 'operator',
      actorId: session.membershipId,
      action: id === null ? 'schedule.create' : 'schedule.update',
      objectType: 'schedule',
      objectId: scheduleId,
      result: 'success',
      // Ids and a count, never names.
      detail: { defaultPlaylistId, eventCount: events.length },
    },
  };
}

/**
 * A playlist went away between the check in `saveSchedule` and the write: its foreign key or its
 * guard refuses.
 */
const playlistDeletedMeanwhile = (): HttpError =>
  new HttpError(
    'conflict',
    'A playlist in this schedule was deleted meanwhile. Reload and try again.',
  );
/**
 * A layout went away between the check in `saveSchedule` and the write. The share lock taken at
 * the check makes that impossible; the foreign key is the last line behind it, and answers as a
 * conflict instead of a 500.
 */
const layoutDeletedMeanwhile = (): HttpError =>
  new HttpError('conflict', 'A layout in this schedule was deleted meanwhile. Reload and try again.');
const CONTENT_GONE = {
  schedule_default_playlist_fk: playlistDeletedMeanwhile,
  schedule_default_playlist_guard: playlistDeletedMeanwhile,
  schedule_event_playlist_fk: playlistDeletedMeanwhile,
  schedule_event_playlist_guard: playlistDeletedMeanwhile,
  schedule_event_layout_fk: layoutDeletedMeanwhile,
} as const satisfies ConstraintAnswers;

const scheduleInUse = (message: string, details?: { path: string; message: string }[]): HttpError =>
  new HttpError('schedule_in_use', message, details === undefined ? {} : { details });

/** A display took the schedule between the check of its delete and the DELETE. */
const ASSIGNED_MEANWHILE = {
  display_assigned_schedule_fk: () =>
    scheduleInUse('This schedule has just been assigned to a screen. Try again.'),
} as const satisfies ConstraintAnswers;

export function registerScheduleRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;
  const switches: SaveSwitches = {
    dates: ctx.config.manifestV8Enabled,
    layouts: ctx.config.manifestV9Enabled,
  };

  // shortcut: no pagination, the list is capped at ABSOLUTE.maxListItems; page it when an organisation has more schedules than that.
  app.get(ROUTES.schedules, async (request): Promise<ScheduleListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<ScheduleRow>(
        `SELECT ${SCHEDULE_COLUMNS} FROM ${SCHEDULE_FROM}
         WHERE s.org_id = app_org_id()
         ORDER BY lower(s.name), s.id
         LIMIT $1`,
        [ABSOLUTE.maxListItems],
      );
      return {
        items: rows.map((row) => ({
          ...scheduleFacts(row),
          eventCount: bigintToNumber(row.event_count),
        })),
      };
    });
  });

  app.post(ROUTES.schedules, async (request, reply): Promise<ScheduleDto> => {
    const session = operatorOf(request);
    const input = parseInput(ScheduleInputSchema, request.body, 'schedule');
    const dto = await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const saved = await saveSchedule(tx, session, null, input, switches);
        if (saved === null) throw new Error('created schedule is not visible');
        return saved;
      },
      { constraints: CONTENT_GONE },
    );
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.schedulePattern, async (request): Promise<ScheduleDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const dto = found(await loadScheduleDto(tx, id), 'The schedule');
      return dto;
    });
  });

  // Replaces the whole document: the name, the default playlist and every event, in
  // one transaction, from the version the request names (D24): another stored version answers
  // 409 stale. The description is replaced only when the request carries it (null clears it),
  // as the playlist PUT does.
  app.put(ROUTES.schedulePattern, async (request): Promise<ScheduleDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const input = parseInput(ScheduleReplaceSchema, request.body, 'schedule');
    const replacing = { id, expectedUpdatedAt: input.expectedUpdatedAt };
    return changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const saved = found(
          await saveSchedule(tx, session, replacing, input, switches),
          'The schedule',
        );
        return saved;
      },
      { constraints: CONTENT_GONE },
    );
  });

  // Refused while a display has the schedule assigned: the operator assigns other
  // content first, so no display is left pointing at nothing by accident.
  // Publications hold a copy of everything, so they are not affected.
  app.delete(ROUTES.schedulePattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query<{ event_count: string }>(
          `SELECT (SELECT count(*) FROM schedule_event e
                   WHERE e.schedule_id = s.id AND e.org_id = s.org_id) AS event_count
           FROM schedule s WHERE s.id = $1 AND s.org_id = app_org_id() FOR UPDATE`,
          [id],
        );
        const current = found(locked.rows[0], 'The schedule');
        const assigned = await tx.query<{ name: string }>(
          `SELECT d.name FROM display d
           WHERE d.assigned_schedule_id = $1 AND d.org_id = app_org_id()
           ORDER BY lower(d.name), d.id LIMIT 5`,
          [id],
        );
        if (assigned.rows.length > 0) {
          throw scheduleInUse(
            'This schedule is assigned to a screen. Assign other content to the screen first.',
            assigned.rows.map((r) => ({ path: 'display', message: r.name })),
          );
        }
        // The events go with it (ON DELETE CASCADE).
        await tx.query('DELETE FROM schedule WHERE id = $1 AND org_id = app_org_id()', [id]);
        return {
          value: undefined,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'schedule.delete',
            objectType: 'schedule',
            objectId: id,
            result: 'success',
            detail: { eventCount: bigintToNumber(current.event_count) },
          },
        };
      },
      { constraints: ASSIGNED_MEANWHILE },
    );
    return reply.code(204).send();
  });
}

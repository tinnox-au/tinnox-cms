/**
 * Closures of a wayfinding map, operator side (docs/wayfinding-plan.md sections 6.2 and 9, step
 * 5.2; threat T29): a member (map.write) closes paths, lifts, stairs or doors for a time, and
 * the public open (./map.ts) sends the closure from then on, with no publish. So:
 *
 * - Nothing a member typed reaches visitors: the references are looked up in the public
 *   document published then and kept as it writes them, the reason is a code, and the times are
 *   instants. A version published later may lack one of them (the member accepted that, or the
 *   publish is refused): the closure is still sent with it until it ends or is ended, and a
 *   phone says that something is closed that it cannot place.
 * - What it cuts off is worked out here by the route finder, in a worker, with every other
 *   closure of the same time, whatever the portal said: a closure that takes places away, or
 *   whose effect nobody can say, is refused until the member confirms it.
 * - It is ended in one action by any holder of map.write, also while the organisation is
 *   read-only or its wayfinding is switched off. It is added while read-only too, not while
 *   switched off: a way that cannot be used is closed whatever the licence.
 *
 * Times are judged by the database's clock, which the open reads too. Every write names a map
 * that is not deleted, under its lock, and another organisation's map or closure answers 404 as
 * an id never issued (DEC-35). Each add and clear writes its audit row on its own transaction
 * (D3), with ids, counts and codes and never a name or a reference; a refusal is a business
 * rule's and writes none.
 */
import {
  IdParamSchema,
  ROUTES,
  WAYFINDING_CLOSURE_ENDED_SHOWN_DAYS,
  WAYFINDING_CLOSURE_ENDED_SHOWN_MAX,
  WAYFINDING_CLOSURE_MAX_AHEAD_DAYS,
  WAYFINDING_CLOSURE_MAX_AHEAD_MS,
  WAYFINDING_CLOSURE_MAX_DAYS,
  WAYFINDING_CLOSURE_MAX_MS,
  WAYFINDING_CLOSURE_MAX_PAST_MINUTES,
  WAYFINDING_CLOSURE_MAX_PAST_MS,
  WAYFINDING_CLOSURE_STARTS_MAX,
  WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX,
  WAYFINDING_CLOSURES_PER_MINUTE,
  WayfindingClosureClearRequestSchema,
  WayfindingClosureCreateSchema,
  WayfindingClosureReasonSchema,
  WayfindingClosureStateSchema,
  type ApiErrorDetail,
  type WayfindingClosureCreate,
  type WayfindingClosureDto,
  type WayfindingClosureListResponse,
} from '@tinnox/contracts';
import { readOrg, withCountedLimit, type Change, type OrgReadTx } from '@tinnox/db';
import { closureNeedsConfirmation, type WayfindingClosureEffect } from '@tinnox/domain';
import type { FastifyInstance } from 'fastify';
import { changeAsOperator } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import { perMinute, type AppContext } from '../context.ts';
import { iso, isoOrNull } from '../db-helpers.ts';
import { found, HttpError, parseInput } from '../errors.ts';
import { IS_WAYFINDING_APP } from '../wayfinding-app-rows.ts';
import { checkClosureInWorker } from '../wayfinding-check.ts';
import type { WayfindingClosureResult } from '../wayfinding-documents.ts';
import { IS_OPEN_CLOSURE, lockLiveMap, preCheck } from '../wayfinding-map-rows.ts';
import { requireSwitchedOn } from '../wayfinding-switch.ts';

const MAP = 'The map';
const CLOSURE = 'The closure';

interface ClosureRow {
  id: string;
  map_id: string;
  state: string;
  path_refs: string[];
  connector_refs: string[];
  reason: string;
  starts_at: Date;
  ends_at: Date;
  created_at: Date;
  created_by: string;
  cleared_at: Date | null;
  cleared_by: string | null;
}

/** Select list for `wayfinding_closure c`; where it stands is by the database's clock. */
const CLOSURE_COLUMNS = `c.id, c.map_id,
  CASE WHEN c.cleared_at IS NOT NULL OR c.ends_at <= now() THEN 'ended'
       WHEN c.starts_at <= now() THEN 'current'
       ELSE 'coming' END AS state,
  c.path_refs, c.connector_refs, c.reason, c.starts_at, c.ends_at,
  c.created_at, c.created_by, c.cleared_at, c.cleared_by`;

function toClosureDto(row: ClosureRow): WayfindingClosureDto {
  return {
    id: row.id,
    mapId: row.map_id,
    state: WayfindingClosureStateSchema.parse(row.state),
    pathRefs: row.path_refs,
    connectorRefs: row.connector_refs,
    reason: WayfindingClosureReasonSchema.parse(row.reason),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    createdAt: iso(row.created_at),
    createdBy: row.created_by,
    clearedAt: isoOrNull(row.cleared_at),
    clearedBy: row.cleared_by,
  };
}

/**
 * Where visitors set out from besides the map's entrances: the places the organisation's screens
 * stand at (its Wayfinding apps of this map) and those its active links start at, each once.
 */
async function readStartRefs(tx: OrgReadTx, mapId: string): Promise<string[]> {
  const { rows } = await tx.query<{ ref: string }>(
    `SELECT min(s.ref) AS ref FROM (
       SELECT a.settings ->> 'hereRef' AS ref FROM app a
       WHERE a.org_id = app_org_id() AND ${IS_WAYFINDING_APP}
         AND lower(a.settings ->> 'mapId') = $1
       UNION ALL
       SELECT l.start_ref FROM wayfinding_link l
       WHERE l.org_id = app_org_id() AND l.map_id = $1::uuid AND l.revoked_at IS NULL
     ) s
     WHERE s.ref IS NOT NULL
     GROUP BY lower(s.ref) ORDER BY lower(s.ref) LIMIT $2`,
    [mapId, WAYFINDING_CLOSURE_STARTS_MAX],
  );
  return rows.map((row) => row.ref);
}

interface OtherClosure {
  readonly id: string;
  readonly path_refs: string[];
  readonly connector_refs: string[];
}

/** The map's open closures that share any time with the one asked for. */
async function readOverlapping(
  tx: OrgReadTx,
  mapId: string,
  input: WayfindingClosureCreate,
): Promise<OtherClosure[]> {
  const { rows } = await tx.query<OtherClosure>(
    `SELECT c.id, c.path_refs, c.connector_refs FROM wayfinding_closure c
     WHERE c.map_id = $1 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE}
       AND c.starts_at < $3::timestamptz AND c.ends_at > coalesce($2::timestamptz, now())`,
    [mapId, input.startsAt, input.endsAt],
  );
  return rows;
}

/** Refuses a time out of the limits, judged by the database's clock. */
async function requireSanePeriod(tx: OrgReadTx, input: WayfindingClosureCreate): Promise<void> {
  const { rows } = await tx.query<{ now: Date }>('SELECT now() AS now');
  const now = rows[0]?.now.getTime();
  if (now === undefined) throw new Error('the database gave no time');
  const starts = input.startsAt === null ? now : Date.parse(input.startsAt);
  const ends = Date.parse(input.endsAt);
  const details: ApiErrorDetail[] = [];
  const refuse = (path: 'startsAt' | 'endsAt', message: string): void => {
    details.push({ path, message });
  };
  if (starts < now - WAYFINDING_CLOSURE_MAX_PAST_MS) {
    refuse(
      'startsAt',
      `Choose a start that is not more than ${String(WAYFINDING_CLOSURE_MAX_PAST_MINUTES)} minutes ago.`,
    );
  }
  if (starts > now + WAYFINDING_CLOSURE_MAX_AHEAD_MS) {
    refuse(
      'startsAt',
      `Choose a start within ${String(WAYFINDING_CLOSURE_MAX_AHEAD_DAYS)} days from now.`,
    );
  }
  if (ends <= starts) refuse('endsAt', 'Choose an end after the start.');
  else if (ends <= now) refuse('endsAt', 'Choose an end that is still to come.');
  else if (ends - starts > WAYFINDING_CLOSURE_MAX_MS) {
    refuse(
      'endsAt',
      `A closure lasts at most ${String(WAYFINDING_CLOSURE_MAX_DAYS)} days. For longer, change the map.`,
    );
  }
  if (details.length > 0) {
    throw new HttpError('validation_failed', 'The closure is not valid.', { details });
  }
}

const stale = (): HttpError =>
  new HttpError(
    'stale',
    'The map or its closures changed after this page was loaded. Load the map again and check what is closed.',
  );

/** What a check that found the closure wanting answers; nothing is written. */
function checkRefused(result: Extract<WayfindingClosureResult, { ok: false }>): HttpError {
  if (result.reason === 'not_on_map') {
    const message = 'This is not on the published map visitors see.';
    return new HttpError('validation_failed', 'The closure is not valid.', {
      details: [
        ...result.paths.map((n) => ({ path: `pathRefs.${String(n)}`, message })),
        ...result.connectors.map((n) => ({ path: `connectorRefs.${String(n)}`, message })),
      ].slice(0, 50),
    });
  }
  return new HttpError(
    'conflict',
    'The published version no longer passes the map checker. Import the map again and publish it.',
  );
}

function notConfirmed(effect: WayfindingClosureEffect | null): HttpError {
  return new HttpError(
    'conflict',
    effect === null
      ? 'What this closure cuts off cannot be worked out for this map. Confirm it to close anyway.'
      : 'With this closure, some places can no longer be reached, or have no way out any more. Check them and confirm it to close anyway.',
    { details: [{ path: 'confirmsCutOff', message: 'Confirm this to close anyway.' }] },
  );
}

/** The counts an audit row keeps of an effect: places nobody gets to, or out of, any more. */
function countsOf(effect: WayfindingClosureEffect | null, what: 'cutOff' | 'noWayOut') {
  if (effect === null) return null;
  const of = (profile: 'walk' | 'step_free' | 'vehicle') =>
    effect.losses.find((loss) => loss.profile === profile)?.[what].length ?? 0;
  return { walk: of('walk'), stepFree: of('step_free'), vehicle: of('vehicle') };
}

export function registerWayfindingClosureRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get(
    ROUTES.wayfindingMapClosuresPattern,
    async (request): Promise<WayfindingClosureListResponse> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      return readOrg(db, session.orgId, async (tx) => {
        const map = await tx.query(
          `SELECT 1 FROM wayfinding_map
           WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
          [id],
        );
        found(map.rows[0], MAP);
        const open = await tx.query<ClosureRow>(
          `SELECT ${CLOSURE_COLUMNS} FROM wayfinding_closure c
           WHERE c.map_id = $1 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE}
           ORDER BY c.starts_at, c.id LIMIT $2`,
          [id, WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX],
        );
        const ended = await tx.query<ClosureRow>(
          `SELECT ${CLOSURE_COLUMNS} FROM wayfinding_closure c
           WHERE c.map_id = $1 AND c.org_id = app_org_id() AND NOT (${IS_OPEN_CLOSURE})
             AND least(c.cleared_at, c.ends_at) > now() - make_interval(days => $2)
           ORDER BY least(c.cleared_at, c.ends_at) DESC, c.id LIMIT $3`,
          [id, WAYFINDING_CLOSURE_ENDED_SHOWN_DAYS, WAYFINDING_CLOSURE_ENDED_SHOWN_MAX],
        );
        return {
          items: [...open.rows, ...ended.rows].map(toClosureDto),
          startRefs: await readStartRefs(tx, id),
        };
      });
    },
  );

  /**
   * Closes paths and connectors for a time. The published public document is read and the effect
   * worked out in a worker before the write; the write then decides again under the map's lock
   * and the organisation's 'wayfinding_count' lock that the version, and what else is closed
   * meanwhile, are what the check judged: a version published since, or a closure added since,
   * answers 409 `stale`. One ended since only means less is cut off than was confirmed.
   */
  app.post(
    ROUTES.wayfindingMapClosuresPattern,
    { config: { rateLimit: perMinute(ctx, WAYFINDING_CLOSURES_PER_MINUTE) } },
    async (request, reply): Promise<WayfindingClosureDto> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      const input = parseInput(WayfindingClosureCreateSchema, request.body, 'closure');

      const seen = await readOrg(db, session.orgId, async (tx) => {
        // Whatever the licence: a closure is added while read-only too (its row in ROUTE_PERMISSIONS).
        await preCheck(ctx, tx, id, 'always');
        await requireSanePeriod(tx, input);
        const { rows } = await tx.query<{ public_document: Buffer }>(
          `SELECT v.public_document FROM wayfinding_map m
           JOIN wayfinding_map_version v
             ON v.id = m.published_version_id AND v.org_id = m.org_id
           WHERE m.id = $1 AND m.org_id = app_org_id() AND m.deleted_at IS NULL AND v.id = $2`,
          [id, input.versionId],
        );
        const published = rows[0];
        if (published === undefined) throw stale();
        return {
          text: published.public_document.toString('utf8'),
          startRefs: await readStartRefs(tx, id),
          others: await readOverlapping(tx, id, input),
        };
      });
      const checked = await checkClosureInWorker(session.orgId, seen.text, {
        pathRefs: input.pathRefs,
        connectorRefs: input.connectorRefs,
        startRefs: seen.startRefs,
        alsoClosed: {
          paths: seen.others.flatMap((other) => other.path_refs),
          connectors: seen.others.flatMap((other) => other.connector_refs),
        },
      });
      if (!checked.ok) throw checkRefused(checked);
      const { effect } = checked;
      const mustConfirm = closureNeedsConfirmation(effect);
      if (mustConfirm && !input.confirmsCutOff) throw notConfirmed(effect);

      const dto = await changeAsOperator(ctx, request, async (tx) => {
        await requireSwitchedOn(tx);
        const map = await lockLiveMap(tx, id, 'share');
        if (map.published_version_id !== input.versionId) throw stale();
        await requireSanePeriod(tx, input);
        return withCountedLimit<Change<WayfindingClosureDto>>(
          tx,
          {
            lock: 'wayfinding_count',
            count: async (counting) =>
              (
                await counting.query<{ n: number }>(
                  `SELECT count(*)::int AS n FROM wayfinding_closure c
                   WHERE c.map_id = $1 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE}`,
                  [id],
                )
              ).rows[0]?.n ?? 0,
            max: WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX,
            whenFull: () => {
              throw new HttpError(
                'conflict',
                `This map has ${String(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX)} closures in force or to come. End one first.`,
              );
            },
          },
          async () => {
            const known = new Set(seen.others.map((other) => other.id));
            const now = await readOverlapping(tx, id, input);
            if (now.some((other) => !known.has(other.id))) throw stale();
            const { rows } = await tx.query<ClosureRow>(
              `WITH c AS (
                 INSERT INTO wayfinding_closure
                   (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at,
                    created_by)
                 VALUES (app_org_id(), $1, $2::text[], $3::text[], $4,
                         coalesce($5::timestamptz, now()), $6, $7)
                 RETURNING *)
               SELECT ${CLOSURE_COLUMNS} FROM c`,
              [
                id,
                checked.pathRefs,
                checked.connectorRefs,
                input.reason,
                input.startsAt,
                input.endsAt,
                session.membershipId,
              ],
            );
            const row = rows[0];
            if (row === undefined) throw new Error('closure insert returned no row');
            const closure = toClosureDto(row);
            return {
              value: closure,
              audit: {
                actorType: 'operator',
                actorId: session.membershipId,
                action: 'wayfinding.closure_add',
                objectType: 'wayfinding_closure',
                objectId: closure.id,
                result: 'success',
                detail: {
                  mapId: id,
                  versionId: input.versionId,
                  paths: closure.pathRefs.length,
                  connectors: closure.connectorRefs.length,
                  reason: closure.reason,
                  startsAt: closure.startsAt,
                  endsAt: closure.endsAt,
                  cutOff: countsOf(effect, 'cutOff'),
                  noWayOut: countsOf(effect, 'noWayOut'),
                  confirmed: mustConfirm,
                },
              },
            };
          },
        );
      });
      void reply.code(201);
      return dto;
    },
  );

  /**
   * Ends a closure before its time, or takes back one to come. One conditional statement by the
   * database's clock, so a closure that is unknown, another organisation's, ended already or of a
   * deleted map answers the same 404 and writes nothing, and two at once end (and audit) once.
   */
  app.post(ROUTES.wayfindingClosureClearPattern, async (request): Promise<WayfindingClosureDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    parseInput(WayfindingClosureClearRequestSchema, request.body ?? {}, 'request');
    return changeAsOperator(ctx, request, async (tx) => {
      const { rows } = await tx.query<ClosureRow>(
        `UPDATE wayfinding_closure c SET cleared_at = now(), cleared_by = $2
           WHERE c.id = $1 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE}
             AND EXISTS (SELECT 1 FROM wayfinding_map m
                         WHERE m.id = c.map_id AND m.org_id = c.org_id AND m.deleted_at IS NULL)
           RETURNING ${CLOSURE_COLUMNS}`,
        [id, session.membershipId],
      );
      const closure = toClosureDto(found(rows[0], CLOSURE));
      return {
        value: closure,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'wayfinding.closure_clear',
          objectType: 'wayfinding_closure',
          objectId: id,
          result: 'success',
          detail: {
            mapId: closure.mapId,
            paths: closure.pathRefs.length,
            connectors: closure.connectorRefs.length,
            inForce: Date.parse(closure.startsAt) <= Date.parse(closure.clearedAt ?? ''),
          },
        },
      };
    });
  });
}

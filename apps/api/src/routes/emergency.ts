/**
 * Emergency messages, operator side (CMS-14, DEC-40; docs/portal-v2/stage-c-emergency.md
 * sections 2, 3, 4, 6 and 7; step 3 of its build plan).
 *
 * - Sending and clearing need `emergency.trigger` (Admin and Owner), decided by the role guard
 *   before any lookup and again as the first statement of the write. Reading needs `org.read`.
 * - A message never touches a publication or an assignment: it is one row, and the heartbeat
 *   (step 4) names it to the screens it targets.
 * - Every time is the database's: the start is the row's `created_at`, the expiry is written as
 *   `now()` plus the chosen minutes in the same statement, the clear as `now()`, and "active" is
 *   read as `cleared_at IS NULL AND now() < expires_at`. Only the licence is judged by `ctx.now()`.
 * - Every trigger and clear writes its audit row on its own transaction (D3: every attempt). A
 *   trigger refused by the hourly limit commits its row as the value of its change, as a refused
 *   publish does. An unknown screen or message answers 404 and writes none. The audit rows never
 *   hold the heading or the body.
 * - Nothing here asks for a second person or a fresh sign-in before a message goes out: a
 *   taken-over Admin or Owner account can send one (RES-119 in docs/security/controls.json).
 */
import {
  ABSOLUTE,
  EMERGENCY_RECENT_LIMIT,
  EMERGENCY_TRIGGER_ROUTE_PER_MINUTE,
  EMERGENCY_TRIGGERS_PER_HOUR,
  LICENCE_RESTRICTED_EMERGENCY,
  EmergencyClearRequestSchema,
  EmergencyScopeSchema,
  EmergencyScreenStatusSchema,
  EmergencySeveritySchema,
  EmergencyStatusSchema,
  EmergencyTriggerRequestSchema,
  IdParamSchema,
  ROUTES,
  type EmergencyDetail,
  type EmergencyListResponse,
  type EmergencyMemberRef,
  type EmergencyScreenRow,
  type EmergencySummary,
} from '@tinnox/contracts';
import {
  readOrg,
  unaudited,
  withCountedLimit,
  type Change,
  type OrgReadTx,
  type OrgTx,
} from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { changeAsOperator } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import { perMinute, type AppContext } from '../context.ts';
import { accept, iso, isoOrNull, refuse, type Decision } from '../db-helpers.ts';
import { HttpError, notFound, parseInput } from '../errors.ts';
import {
  readEmergencyMailTarget,
  sendEmergencyMail,
  sendEmergencyStaffMail,
  type EmergencyLimitFacts,
  type EmergencyMailTarget,
} from '../emergency-mail.ts';
import {
  emergencyRestrictionOf,
  licenceRestricted,
  readParking,
  restrictedMessageAllowed,
  type EmergencyRestriction,
} from '../licence.ts';
import { idempotencyKeyOf } from '../publishing.ts';

const MESSAGE = 'The emergency message';

/**
 * How many messages of the highest severity that count against the licence's limit were sent in
 * the last 24 hours, by the database's clock, as the hourly limit counts (shared decision 5:
 * "only the highest severity may be sent, at most 3 messages in 24 hours";
 * docs/licence-parked-screens-design.md section 3.12): of a read-only organisation, every one;
 * while active, every one to all screens and every one to a screen that is parked now. Only the
 * highest severity counts, because only it may be sent while restricted: routine notices and
 * warnings sent before do not use up the day. Nothing is stored about why a message was
 * restricted, so an Emergency message sent before a screen was parked counts too, and so does a
 * cleared one: the strict direction. With the count, how many seconds until one more may be sent:
 * until the count falls below the limit, when the (n - perDay + 1)th oldest counted message leaves
 * the 24 hours (the oldest when n is the limit; a later one when more were sent before the
 * restriction began).
 */
async function restrictedSentToday(
  tx: OrgTx,
  restriction: EmergencyRestriction,
): Promise<{ readonly n: number; readonly retryAfterSeconds: number }> {
  const { rows } = await tx.query<{ n: number; retry_after: number | null }>(
    `SELECT count(*)::int AS n,
            ceil(extract(epoch FROM
              (max(c.created_at) FILTER (WHERE c.pos = greatest(1, c.total - $4::int + 1))
               + interval '24 hours' - now())))::int AS retry_after
     FROM (SELECT m.created_at,
                  row_number() OVER (ORDER BY m.created_at, m.id) AS pos,
                  count(*) OVER () AS total
     FROM emergency_message m
     WHERE m.org_id = app_org_id() AND m.severity = $3
       AND m.created_at > now() - interval '24 hours'
       AND ($1::boolean OR m.scope = 'all' OR EXISTS (
         SELECT 1 FROM emergency_target t
         WHERE t.emergency_id = m.id AND t.org_id = m.org_id
           AND t.display_id = ANY($2::uuid[])))) c`,
    [
      restriction.kind === 'read_only',
      restriction.kind === 'parked' ? restriction.parked : [],
      LICENCE_RESTRICTED_EMERGENCY.severity,
      LICENCE_RESTRICTED_EMERGENCY.perDay,
    ],
  );
  return {
    n: rows[0]?.n ?? 0,
    retryAfterSeconds: Math.min(86_400, Math.max(1, rows[0]?.retry_after ?? 86_400)),
  };
}
const NO_MAIL: EmergencyMailTarget = { orgName: '', to: [] };

interface MessageRow {
  id: string;
  severity: string;
  heading: string;
  body: string;
  scope: string;
  status: string;
  created_at: Date;
  expires_at: Date;
  cleared_at: Date | null;
  created_by_id: string | null;
  created_by_name: string | null;
  cleared_by_id: string | null;
  cleared_by_name: string | null;
  reported_count: number;
}

interface ScreenColumns {
  display_id: string | null;
  display_name: string | null;
  first_reported_at: Date | null;
  last_report_at: Date | null;
  screen_status: string | null;
}

/** What a trigger answers: the message, and whether this request made it or an earlier one did. */
interface Sent {
  readonly detail: EmergencyDetail;
  readonly made: boolean;
  /** Who to e-mail after the commit; empty for a replay, which sends nothing. */
  readonly mail: EmergencyMailTarget;
  /**
   * Why this request's message was sent under the licence's limits, for the staff e-mail after
   * the commit; null for a message the limits did not apply to, and for a replay.
   */
  readonly limited: EmergencyLimitFacts | null;
}

/**
 * The message's own columns. The status is read by the database clock, the one the expiry was
 * written with. `reported_count` keeps screens deleted since they reported. $2 is the most rows.
 */
const MESSAGE_COLUMNS = `m.id, m.severity, m.heading, m.body, m.scope, m.created_at, m.expires_at,
  m.cleared_at,
  CASE WHEN m.cleared_at IS NOT NULL THEN 'cleared'
       WHEN m.expires_at > now() THEN 'active'
       ELSE 'expired' END AS status,
  sender.id AS created_by_id, sender.display_name AS created_by_name,
  clearer.id AS cleared_by_id, clearer.display_name AS cleared_by_name,
  (SELECT least(count(*), $2)::int FROM emergency_delivery reported
   WHERE reported.org_id = app_org_id() AND reported.emergency_id = m.id) AS reported_count`;

const MESSAGE_FROM = `emergency_message m
  LEFT JOIN membership sender ON sender.id = m.created_by AND sender.org_id = m.org_id
  LEFT JOIN membership clearer ON clearer.id = m.cleared_by AND clearer.org_id = m.org_id`;

/**
 * The screens the message `m` targets now, one row each with its status (section 6), for a
 * LATERAL join: every screen of the organisation that is not deleted for scope `all`, the named
 * ones that are not deleted for `screens`. $2 is the most rows, $3 the seconds after which a
 * report is stale.
 *
 * A report counts only when the screen's current player sent it (as the screens list reads it),
 * so `cur` is empty for a screen that was paired again since. The first that holds wins:
 * ended, no_player, player_too_old, not_reporting, then showing or waiting. A stored report with
 * no schema version is from before heartbeat version 2 (migration 0020), so it is too old.
 */
const SCREENS = `SELECT d.id AS display_id, d.name AS display_name,
    shown.first_reported_at, cur.last_heartbeat_at AS last_report_at,
    CASE
      WHEN m.cleared_at IS NOT NULL OR m.expires_at <= now() THEN 'ended'
      WHEN pr.id IS NULL THEN 'no_player'
      WHEN cur.last_heartbeat_at IS NOT NULL AND coalesce(cur.reported_schema_version, 1) < 2
        THEN 'player_too_old'
      WHEN cur.last_heartbeat_at IS NULL
        OR cur.last_heartbeat_at < now() - make_interval(secs => $3::int) THEN 'not_reporting'
      WHEN cur.reported_emergency_id = m.id AND shown.first_reported_at IS NOT NULL THEN 'showing'
      ELSE 'waiting'
    END AS screen_status
  FROM display d
  LEFT JOIN player_registration pr
    ON pr.display_id = d.id AND pr.org_id = d.org_id AND pr.revoked_at IS NULL
  LEFT JOIN display_delivery cur
    ON cur.display_id = d.id AND cur.org_id = d.org_id AND cur.reporting_registration_id = pr.id
  LEFT JOIN emergency_delivery shown
    ON shown.emergency_id = m.id AND shown.display_id = d.id AND shown.org_id = d.org_id
  WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
    AND (m.scope = 'all' OR EXISTS (
      SELECT 1 FROM emergency_target target
      WHERE target.org_id = d.org_id AND target.emergency_id = m.id AND target.display_id = d.id))
  ORDER BY d.name, d.id
  LIMIT $2`;

function memberRef(id: string | null, displayName: string | null): EmergencyMemberRef | null {
  if (id === null) return null;
  return { id, displayName: displayName === null || displayName === '' ? null : displayName };
}

function toSummary(
  row: MessageRow,
  counts: { readonly screens: number; readonly showing: number },
): EmergencySummary {
  return {
    id: row.id,
    severity: EmergencySeveritySchema.parse(row.severity),
    content: { type: 'text', heading: row.heading, body: row.body },
    scope: EmergencyScopeSchema.parse(row.scope),
    status: EmergencyStatusSchema.parse(row.status),
    createdAt: iso(row.created_at),
    createdBy: memberRef(row.created_by_id, row.created_by_name),
    expiresAt: iso(row.expires_at),
    clearedAt: isoOrNull(row.cleared_at),
    clearedBy: memberRef(row.cleared_by_id, row.cleared_by_name),
    screenCount: counts.screens,
    showingCount: counts.showing,
    reportedCount: row.reported_count,
  };
}

/**
 * One message with its screens, or null when the organisation has none with this id (another
 * organisation's is invisible here, so it reads as an id never issued). One statement, so the
 * message's status, its counts and its rows are of one moment.
 */
async function loadDetail(
  tx: OrgReadTx,
  ctx: AppContext,
  id: string,
): Promise<EmergencyDetail | null> {
  const { rows } = await tx.query<MessageRow & ScreenColumns>(
    `SELECT ${MESSAGE_COLUMNS}, s.display_id, s.display_name, s.first_reported_at,
            s.last_report_at, s.screen_status
     FROM ${MESSAGE_FROM}
     LEFT JOIN LATERAL (${SCREENS}) s ON true
     WHERE m.org_id = app_org_id() AND m.id = $1
     ORDER BY s.display_name, s.display_id`,
    [id, ABSOLUTE.maxListItems, ctx.config.limits.heartbeatStaleAfterSeconds],
  );
  const first = rows[0];
  if (first === undefined) return null;
  const screens: EmergencyScreenRow[] = [];
  for (const row of rows) {
    // A message none of whose screens is left has one row, with no screen in it.
    if (row.display_id === null || row.display_name === null) continue;
    screens.push({
      display: { id: row.display_id, name: row.display_name },
      status: EmergencyScreenStatusSchema.parse(row.screen_status),
      firstReportedAt: isoOrNull(row.first_reported_at),
      lastReportAt: isoOrNull(row.last_report_at),
    });
  }
  return {
    message: toSummary(first, {
      screens: screens.length,
      showing: screens.filter((screen) => screen.status === 'showing').length,
    }),
    screens,
  };
}

/**
 * Serialises every trigger of one organisation under one Idempotency-Key until the transaction
 * ends, so exactly one of them makes the message: the sibling of `lockPublishKey`
 * (../publishing.ts), over `emergency_message.idempotency_key`.
 *
 * Lock order of the two writes here, for the heartbeat that stores an acknowledgement (step 4,
 * which takes FOR KEY SHARE on the message and the display through its foreign keys): the
 * trigger takes this lock, then the organisation's count lock, and after them only the KEY SHARE
 * locks of its own inserts; the clear takes the message row FOR NO KEY UPDATE (it changes no key
 * column), which a KEY SHARE does not wait for. Neither locks a display row for update, nor
 * writes display_delivery, so neither can wait for a heartbeat that waits for it.
 */
async function lockTriggerKey(tx: OrgTx, key: string): Promise<void> {
  const { rows } = await tx.query<{ in_org: boolean }>(
    `SELECT app_org_id() IS NOT NULL AS in_org,
            pg_advisory_xact_lock(
              hashtextextended('tinnox.emergency_key:' || app_org_id()::text || ':' || $1::text, 0))`,
    [key],
  );
  // pg_advisory_xact_lock(NULL) takes no lock and says nothing.
  if (rows[0]?.in_org !== true) throw new Error('an emergency trigger ran outside an organisation');
}

export function registerEmergencyRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  /** Every active message, and the most recent ended ones, each newest first. */
  app.get(ROUTES.emergencyMessages, async (request): Promise<EmergencyListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      // One statement, so no message is read as active and as ended.
      const { rows } = await tx.query<MessageRow & { screen_count: number; showing_count: number }>(
        `SELECT ${MESSAGE_COLUMNS}, c.screen_count, c.showing_count
         FROM ${MESSAGE_FROM}
         CROSS JOIN LATERAL (
           SELECT count(*)::int AS screen_count,
                  (count(*) FILTER (WHERE s.screen_status = 'showing'))::int AS showing_count
           FROM (${SCREENS}) s) c
         WHERE m.org_id = app_org_id() AND m.id IN (
           (SELECT a.id FROM emergency_message a
            WHERE a.org_id = app_org_id() AND a.cleared_at IS NULL AND a.expires_at > now()
            ORDER BY a.created_at DESC, a.id LIMIT $2)
           UNION ALL
           (SELECT e.id FROM emergency_message e
            WHERE e.org_id = app_org_id() AND (e.cleared_at IS NOT NULL OR e.expires_at <= now())
            ORDER BY e.created_at DESC, e.id LIMIT $1))
         ORDER BY m.created_at DESC, m.id`,
        [
          EMERGENCY_RECENT_LIMIT,
          ABSOLUTE.maxListItems,
          ctx.config.limits.heartbeatStaleAfterSeconds,
        ],
      );
      const items = rows.map((row) =>
        toSummary(row, { screens: row.screen_count, showing: row.showing_count }),
      );
      return {
        active: items.filter((item) => item.status === 'active'),
        recent: items.filter((item) => item.status !== 'active'),
      };
    });
  });

  app.get(ROUTES.emergencyMessagePattern, async (request): Promise<EmergencyDetail> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'emergency message');
    const detail = await readOrg(db, session.orgId, (tx) => loadDetail(tx, ctx, id));
    if (detail === null) throw notFound(MESSAGE);
    return detail;
  });

  /**
   * Sends a message. In one transaction, in this order: the role again (changeAsOperator); the
   * key's lock and the message the key already made, which is answered as the first call was;
   * the named screens, each one of this organisation and not deleted, or 404; the licence's
   * limits on a message, in try-out, while locked, or to a parked screen (shared decision 5;
   * docs/licence-parked-screens-design.md section 3.12): the highest severity and at most 60
   * minutes, or 409 licence_restricted with its audit row; the organisation's trigger lock and the
   * count of the last hour, or the refusal with its audit row; under that lock, for a restricted
   * message, the count of the last 24 hours' Emergency messages that count against the limit,
   * at most 3, or 409 licence_restricted with its audit row and a Retry-After; the message, its
   * targets and its audit row. The
   * licence is read without a lock (RES-136): a message already showing when its screens were
   * parked runs to its own end, at most 24 hours (RES-138).
   */
  app.post(
    ROUTES.emergencyMessages,
    { config: { rateLimit: perMinute(ctx, EMERGENCY_TRIGGER_ROUTE_PER_MINUTE) } },
    async (request, reply): Promise<EmergencyDetail> => {
      const session = operatorOf(request);
      const body = parseInput(EmergencyTriggerRequestSchema, request.body, 'emergency message');
      const key = idempotencyKeyOf(request, 'send an emergency message');
      // Identifiers compare without regard to letter case; the database returns lower case.
      const displayIds =
        body.target.scope === 'screens'
          ? body.target.displayIds.map((id) => id.toLowerCase())
          : null;

      const decision = await changeAsOperator<Decision<Sent>>(ctx, request, async (tx) => {
        await lockTriggerKey(tx, key);
        // Looked up before anything else, so a repeat answers as the first call did: it sends
        // nothing, counts nothing and writes no second audit row.
        const previous = await tx.query<{ id: string; own: boolean }>(
          `SELECT id, created_by = $2 AS own FROM emergency_message
           WHERE org_id = app_org_id() AND idempotency_key = $1`,
          [key, session.membershipId],
        );
        const previousId = previous.rows[0]?.id;
        if (previousId !== undefined) {
          // A repeat is the sender's own. Another member with the same key is not repeating a
          // request: it is refused, so no trigger attempt of theirs is answered without a row
          // of their own (a 409 writes none, D3). Decided inside the caller's organisation.
          if (previous.rows[0]?.own !== true) {
            throw new HttpError(
              'conflict',
              'This Idempotency-Key was already used for another message. Send again with a new one.',
            );
          }
          const detail = await loadDetail(tx, ctx, previousId);
          if (detail === null) throw new Error('a message found by its key was not read');
          return {
            value: accept({ detail, made: false, mail: NO_MAIL, limited: null }),
            audit: unaudited('idempotent_replay'),
          };
        }

        // Every id must be a screen of this organisation before anything is written. Another
        // organisation's screen is invisible here, so it answers like an id never issued; so
        // does a deleted one. A 404 writes no audit row (section 7), as push.
        if (displayIds !== null) {
          const known = await tx.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM display
             WHERE org_id = app_org_id() AND deleted_at IS NULL AND id = ANY($1::uuid[])`,
            [displayIds],
          );
          if (known.rows[0]?.n !== displayIds.length) throw notFound('The screen');
        }

        // The licence's limits, after the screens were found (404 first) and with no lock on the
        // licence (RES-136): try-out and locked restrict every message, an active organisation a
        // message that reaches a parked screen.
        const parking = await readParking(tx, ctx.now());
        const restriction = emergencyRestrictionOf(parking, body.target);
        // A decision, not a throw, so its audit row commits; thrown after the commit.
        const denied = (
          reason: 'licence_restricted' | 'rate_limited',
          error: HttpError,
        ): Change<Decision<Sent>> => ({
          value: refuse(error),
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'emergency.trigger',
            objectType: 'emergency_message',
            objectId: null,
            result: 'denied',
            detail: { reason },
          },
        });
        if (
          restriction !== null &&
          !restrictedMessageAllowed(body.severity, body.durationMinutes)
        ) {
          return denied('licence_restricted', licenceRestricted(restriction, 'shape'));
        }

        let retryAfterSeconds = 3600;
        return withCountedLimit<Change<Decision<Sent>>>(
          tx,
          {
            // Serialises the organisation's triggers, so requests sent together cannot each
            // count one below the limit.
            lock: 'emergency_trigger_count',
            count: async (counting) => {
              const sent = await counting.query<{ n: number; retry_after: number | null }>(
                `SELECT count(*)::int AS n,
                        ceil(extract(epoch FROM
                          (min(created_at) + interval '1 hour' - now())))::int AS retry_after
                 FROM emergency_message
                 WHERE org_id = app_org_id() AND created_at > now() - interval '1 hour'`,
              );
              retryAfterSeconds = Math.min(3600, Math.max(1, sent.rows[0]?.retry_after ?? 3600));
              return sent.rows[0]?.n ?? 0;
            },
            max: EMERGENCY_TRIGGERS_PER_HOUR,
            whenFull: () =>
              denied(
                'rate_limited',
                new HttpError(
                  'rate_limited',
                  `This organisation has sent ${String(EMERGENCY_TRIGGERS_PER_HOUR)} emergency messages in the last hour. Try again later.`,
                  { headers: { 'retry-after': String(retryAfterSeconds) } },
                ),
              ),
          },
          async () => {
            // Under the trigger lock, so two restricted messages sent together cannot both be
            // the third of the day.
            if (restriction !== null) {
              const today = await restrictedSentToday(tx, restriction);
              if (today.n >= LICENCE_RESTRICTED_EMERGENCY.perDay) {
                return denied(
                  'licence_restricted',
                  licenceRestricted(restriction, 'count', today.retryAfterSeconds, today.n),
                );
              }
            }
            // The expiry is the database's clock plus the chosen minutes, beside created_at's
            // own now(): the CHECK of 0020 holds both to at most 24 hours apart.
            const inserted = await tx.query<{ id: string; expires_at: Date; screens: number }>(
              `INSERT INTO emergency_message
                 (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
               VALUES (app_org_id(), $1, $2, $3, $4, $5, now() + make_interval(mins => $6::int), $7)
               RETURNING id, expires_at,
                 (SELECT count(*)::int FROM display
                  WHERE org_id = app_org_id() AND deleted_at IS NULL) AS screens`,
              [
                body.severity,
                body.content.heading,
                body.content.body,
                body.target.scope,
                session.membershipId,
                body.durationMinutes,
                key,
              ],
            );
            const message = inserted.rows[0];
            if (message === undefined) throw new Error('emergency message insert returned no row');
            if (displayIds !== null) {
              // The same test as above, so a screen deleted meanwhile answers 404 too.
              const targets = await tx.query(
                `INSERT INTO emergency_target (emergency_id, display_id, org_id)
                 SELECT $1, d.id, app_org_id() FROM display d
                 WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
                   AND d.id = ANY($2::uuid[])`,
                [message.id, displayIds],
              );
              if (targets.rowCount !== displayIds.length) throw notFound('The screen');
            }
            const detail = await loadDetail(tx, ctx, message.id);
            if (detail === null) throw new Error('the message just sent was not read');
            const screens = displayIds === null ? message.screens : displayIds.length;
            return {
              value: accept({
                detail,
                made: true,
                mail: await readEmergencyMailTarget(tx, ctx.mail),
                // Kept in memory for the staff e-mail: nothing about it is written or audited.
                limited:
                  restriction === null
                    ? null
                    : {
                        why:
                          restriction.kind === 'parked'
                            ? 'parked'
                            : parking.state.state === 'tryout'
                              ? 'tryout'
                              : 'locked',
                        screens,
                        durationMinutes: body.durationMinutes,
                      },
              }),
              audit: {
                actorType: 'operator',
                actorId: session.membershipId,
                action: 'emergency.trigger',
                objectType: 'emergency_message',
                objectId: message.id,
                result: 'success',
                detail: {
                  severity: body.severity,
                  scope: body.target.scope,
                  screens,
                  expiresAt: iso(message.expires_at),
                },
              },
            };
          },
        );
      });
      // The refusal committed with its audit row, and no message.
      if (!decision.ok) throw decision.error;
      if (decision.value.made) {
        void reply.code(201);
        // After the commit, not waited for, and never a reason to fail it (emergency-mail.ts).
        void sendEmergencyMail(
          { mail: ctx.mail, portalOrigin: ctx.config.portalOrigin, log: request.log },
          'trigger',
          decision.value.detail,
          decision.value.mail,
        );
        // Staff are told of a message sent under the licence's limits: a call of its own, so
        // neither e-mail can stop the other, tried once and never failing the request.
        if (decision.value.limited !== null) {
          void sendEmergencyStaffMail(
            { mail: ctx.mail, staffEmails: ctx.config.licenceStaffEmails, log: request.log },
            session.orgId,
            decision.value.mail.orgName,
            decision.value.detail,
            decision.value.limited,
          );
        }
      }
      return decision.value.detail;
    },
  );

  /**
   * Clears an active message: any holder of the key may, not only the sender. One conditional
   * statement by the database clock, so a message that is unknown, another organisation's,
   * already cleared or expired answers the same 404 and writes nothing, and two clears at once
   * clear (and audit) once.
   */
  app.post(
    ROUTES.emergencyMessageClearPattern,
    { config: { rateLimit: perMinute(ctx, EMERGENCY_TRIGGER_ROUTE_PER_MINUTE) } },
    async (request): Promise<EmergencyDetail> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'emergency message');
      // The route takes no fields; a request with no body at all is the same request.
      parseInput(EmergencyClearRequestSchema, request.body ?? {}, 'request');
      const done = await changeAsOperator(ctx, request, async (tx) => {
        const cleared = await tx.query(
          `UPDATE emergency_message SET cleared_at = now(), cleared_by = $2
           WHERE id = $1 AND org_id = app_org_id() AND cleared_at IS NULL AND expires_at > now()
           RETURNING id`,
          [id, session.membershipId],
        );
        if (cleared.rowCount !== 1) throw notFound(MESSAGE);
        const detail = await loadDetail(tx, ctx, id);
        if (detail === null) throw new Error('the message just cleared was not read');
        return {
          value: { detail, mail: await readEmergencyMailTarget(tx, ctx.mail) },
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'emergency.clear',
            objectType: 'emergency_message',
            objectId: id,
            result: 'success',
            detail: null,
          },
        };
      });
      // After the commit, not waited for, and never a reason to fail it (emergency-mail.ts).
      void sendEmergencyMail(
        { mail: ctx.mail, portalOrigin: ctx.config.portalOrigin, log: request.log },
        'clear',
        done.detail,
        done.mail,
      );
      return done.detail;
    },
  );
}

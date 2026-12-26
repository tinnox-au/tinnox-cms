/**
 * The public map API (docs/wayfinding-plan.md sections 6.3 and 7.3; step 2.3 of its section 9):
 * `POST /map/v1/open`, which a visitor's phone calls with the token of the link it scanned.
 *
 * Visitors are anonymous and untrusted. The route reads no cookie, no session and no device
 * credential, and sends no CORS header: it is registered under its own prefix, which only the
 * map host's edge forwards (plan 6.6).
 *
 * The organisation is not known until the token's hash is found
 * (`wayfindingLinkByTokenHash`, which this file alone may call: UNSCOPED_HELPER_FILES in
 * eslint.config.js). The OrgId it names would read anything of that organisation, so what is
 * read with it is written out here, in one place, and is exactly: the link's starting place,
 * the map's public title, the published public document, and the closures in force now (plus
 * the time zone of the map's site, which names the day an open is counted for and is never
 * sent, and the id of the version shown, which is the key the document is kept in memory
 * under and is never sent either). Each statement names its columns. `document`, the whole map with its hidden features,
 * is in no statement of this file.
 *
 * One answer for every address that does not answer (threat T25): a token never issued, of the
 * wrong shape, of a revoked link, of a deleted map, of a map with nothing published or of an
 * organisation whose wayfinding is switched off all throw the one error `notAnswering` makes,
 * from the one place below, and nothing before it tells them apart: every token is hashed and
 * looked up the same way, whatever its shape.
 *
 * Nothing here writes the token anywhere: not to a log line (the request serializer writes the
 * id, method and path, never a body; ../logger.ts), not to an error and not to an audit row.
 * Its hash stays in memory for the failure guard's exception and goes nowhere else.
 */
import {
  MAP_PREFIX,
  ROUTES,
  WAYFINDING_OPEN_FAILURE_WINDOW_MS,
  WAYFINDING_OPEN_FAILURES_PER_WINDOW,
  WAYFINDING_OPEN_MAX_BODY_BYTES,
  WAYFINDING_OPEN_MAX_CLOSURES,
  WayfindingOpenRequestSchema,
  type WayfindingOpenClosure,
} from '@tinnox/contracts';
import {
  auditStandalone,
  poolAsTx,
  readOrg,
  sha256,
  wayfindingLinkByTokenHash,
  type WayfindingLinkLookup,
} from '@tinnox/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AuthFailureGuard, clientKeyOf } from '../auth/failure-guard.ts';
import { mapOriginNotAllowed } from '../auth/map-refusals.ts';
import type { AppContext } from '../context.ts';
import { HttpError, parseInput } from '../errors.ts';
import { mapOpenDay } from '../map-day.ts';
import { publicDocumentsOf, type PublicDocumentCache } from '../map-documents.ts';
import { clientFingerprint } from '../security.ts';

const LINK_WINDOW_MS = 60 * 1000;
/**
 * Links whose opens are being counted against the ceiling at once. Only a link that answers
 * gets an entry, and a full table drops its oldest, so the memory is bounded.
 */
const MAX_TRACKED_LINKS = 10_000;

/** Path of a contract route relative to the /map/v1 prefix. */
function local(path: string): string {
  if (!path.startsWith(MAP_PREFIX)) throw new Error(`${path} is not a map route`);
  return path.slice(MAP_PREFIX.length);
}

/**
 * The one answer of every address that does not answer. A function, so that each call site
 * throws the same code, status, message and headers.
 */
const notAnswering = (): HttpError => new HttpError('not_found', 'This link does not open a map.');

/**
 * The ceiling on answered opens of one link (the limit wayfindingLinkOpensPerMinute): a fixed window
 * of a minute per link. In memory and per process, like the other rate limits.
 */
class LinkOpenCeiling {
  readonly #max: number;
  readonly #now: () => number;
  readonly #links = new Map<string, { start: number; count: number }>();

  constructor(max: number, now: () => number) {
    this.#max = Math.max(1, Math.floor(max));
    this.#now = now;
  }

  /** Counts one open of the link; false when the link has had its minute's opens. */
  take(linkId: string): boolean {
    const now = this.#now();
    let entry = this.#links.get(linkId);
    if (entry !== undefined && now - entry.start >= LINK_WINDOW_MS) {
      this.#links.delete(linkId);
      entry = undefined;
    }
    if (entry === undefined) {
      if (this.#links.size >= MAX_TRACKED_LINKS) {
        const oldest = this.#links.keys().next();
        if (oldest.done !== true) this.#links.delete(oldest.value);
      }
      entry = { start: now, count: 0 };
      this.#links.set(linkId, entry);
    }
    if (entry.count >= this.#max) return false;
    entry.count += 1;
    return true;
  }

  /** Seconds until the link's minute ends (for Retry-After). */
  retryAfterSeconds(linkId: string): number {
    const entry = this.#links.get(linkId);
    if (entry === undefined) return 1;
    return Math.max(1, Math.ceil((entry.start + LINK_WINDOW_MS - this.#now()) / 1000));
  }
}

interface OpenedRow {
  public_title: string;
  start_ref: string | null;
  version_id: string;
  site_timezone: string | null;
}

interface ClosureRow {
  path_refs: string[];
  connector_refs: string[];
  reason: WayfindingOpenClosure['reason'];
  ends_at: Date;
}

/** What an open sends, and the time zone that names its day (never sent). */
interface Opened {
  readonly body: Buffer;
  readonly timeZone: string | null;
}

const MAP_FIELD = Buffer.from(',"map":');
const END = Buffer.from('}');

/**
 * Everything the route reads of the organisation the lookup named, under row-level security:
 * null when the link does not answer after all.
 *
 * The first statement holds every condition of the lookup again, in the organisation and in
 * one snapshot: the link is not revoked, its map is not deleted and shows a published version,
 * and the organisation's wayfinding is on. So a link revoked between the lookup and this read
 * gets the same answer as one revoked a day ago. The lookup only names the organisation.
 *
 * That statement also says which version the map shows now. Its public document is taken from
 * `documents` when it is held there, and read from the database otherwise (../map-documents.ts
 * says why a kept document is the stored one). The document is never chosen by anything but
 * this read.
 */
async function readOpened(
  ctx: AppContext,
  documents: PublicDocumentCache,
  link: WayfindingLinkLookup,
): Promise<Opened | null> {
  return readOrg(ctx.db, link.orgId, async (tx) => {
    const opened = await tx.query<OpenedRow>(
      `SELECT m.public_title, l.start_ref, v.id AS version_id, s.timezone AS site_timezone
       FROM wayfinding_link l
       JOIN organization o ON o.id = l.org_id AND o.wayfinding_enabled
       JOIN wayfinding_map m ON m.id = l.map_id AND m.org_id = l.org_id
       JOIN wayfinding_map_version v
         ON v.id = m.published_version_id AND v.map_id = m.id AND v.org_id = m.org_id
       LEFT JOIN site s ON s.id = m.site_id AND s.org_id = m.org_id
       WHERE l.id = $1 AND l.map_id = $2 AND l.org_id = app_org_id()
         AND l.revoked_at IS NULL AND m.deleted_at IS NULL AND v.published`,
      [link.linkId, link.mapId],
    );
    const row = opened.rows[0];
    if (row === undefined) return null;
    // In force now, by the database's clock, which stamped them. Time passing writes nothing,
    // so "now" is asked at every open.
    const closures = await tx.query<ClosureRow>(
      `SELECT path_refs, connector_refs, reason, ends_at
       FROM wayfinding_closure
       WHERE map_id = $1 AND org_id = app_org_id()
         AND cleared_at IS NULL AND starts_at <= now() AND now() < ends_at
       ORDER BY ends_at, id
       LIMIT $2`,
      [link.mapId, WAYFINDING_OPEN_MAX_CLOSURES],
    );
    let document = documents.get(row.version_id);
    if (document === undefined) {
      const stored = await tx.query<{ public_document: Buffer }>(
        `SELECT public_document
         FROM wayfinding_map_version
         WHERE id = $1 AND map_id = $2 AND org_id = app_org_id() AND published`,
        [row.version_id, link.mapId],
      );
      document = stored.rows[0]?.public_document;
      // The first statement has just seen this version published, and a published version is
      // never changed or deleted by the runtime role: no row here means the same as none there.
      if (document === undefined) return null;
      documents.put(row.version_id, document);
    }
    const head = JSON.stringify({
      publicTitle: row.public_title,
      startRef: row.start_ref,
      closures: closures.rows.map((closure): WayfindingOpenClosure => ({
        pathRefs: closure.path_refs,
        connectorRefs: closure.connector_refs,
        reason: closure.reason,
        endsAt: closure.ends_at.toISOString(),
      })),
    });
    // The public document goes out as the bytes that were stored at the publish: it is one
    // JSON object in UTF-8 (wayfinding_map_version_public_document_json), so it is placed in
    // the answer as it is, and is never parsed or filtered here (plan 7.3, item 5).
    return {
      body: Buffer.concat([Buffer.from(head.slice(0, -1)), MAP_FIELD, document, END]),
      timeZone: row.site_timezone,
    };
  });
}

export function registerMapRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const unscoped = poolAsTx(db);
  const scale = ctx.rateLimitScale ?? 1;
  const clock = (): number => ctx.now().getTime();

  // Failed lookups are counted per client address. An address over its budget is refused
  // before the database is asked, unless it sends a token that was verified a short time
  // before: so a prober behind a campus's shared address does not lock out the visitors who
  // open a link that was opened lately in this process. A visitor behind that address whose
  // link nobody opened in that time waits out the window, as a player behind a throttled
  // address does (docs/wayfinding-plan.md section 6.3; residual RES-140). The audit trail gets
  // one row when an address starts failing and one when it is throttled, never one per token.
  const failures = new AuthFailureGuard({
    maxFailures: Math.ceil(WAYFINDING_OPEN_FAILURES_PER_WINDOW * scale),
    windowMs: WAYFINDING_OPEN_FAILURE_WINDOW_MS,
    now: clock,
  });
  const ceiling = new LinkOpenCeiling(config.limits.wayfindingLinkOpensPerMinute, clock);
  // The public documents of the versions being opened, so a busy link costs one small read.
  const documents = publicDocumentsOf(ctx);

  async function auditRejected(
    request: FastifyRequest,
    record: { count: number; crossedLimit: boolean },
  ): Promise<void> {
    await auditStandalone(db, {
      actorType: 'anonymous',
      actorId: null,
      action: 'wayfinding.link_rejected',
      objectType: null,
      objectId: null,
      result: 'denied',
      detail: {
        client: clientFingerprint(config.pairingClientKeySecret, clientKeyOf(request.ip)),
        failuresInWindow: record.count,
        throttled: record.crossedLimit,
      },
    });
  }

  // A browser names the page a request came from. One that names any origin but the map page's
  // is refused here, before the body is read and before any lookup, the same for every token.
  // A request with no Origin header is not a browser's page and is judged by its token alone.
  app.addHook('onRequest', async (request) => {
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== config.mapOrigin) throw mapOriginNotAllowed();
  });

  app.addHook('onSend', async (_request, reply) => {
    if (reply.getHeader('cache-control') === undefined)
      void reply.header('cache-control', 'no-store');
  });

  app.post(
    local(ROUTES.mapOpen),
    { bodyLimit: WAYFINDING_OPEN_MAX_BODY_BYTES },
    async (request, reply) => {
      const { token } = parseInput(WayfindingOpenRequestSchema, request.body, 'request');
      const tokenHash = sha256(token);
      const credential = tokenHash.toString('base64url');
      if (failures.isBlocked(request.ip, credential)) {
        throw new HttpError(
          'rate_limited',
          'Too many links that do not open a map. Wait and try again.',
          {
            headers: { 'retry-after': String(failures.retryAfterSeconds(request.ip)) },
          },
        );
      }

      const link = await wayfindingLinkByTokenHash(unscoped, tokenHash);
      // The ceiling comes before the reads. Only a link that answers reaches it, so it tells a
      // caller nothing the open did not. It is set well above what one client address may send
      // (the API's global limit), so that one address cannot use up a link by itself; about ten
      // client keys at that limit still can, for the rest of the link's minute (residual RES-141).
      if (link !== null && !ceiling.take(link.linkId)) {
        failures.recordSuccess(credential);
        throw new HttpError(
          'rate_limited',
          'This map is being opened very often. Try again shortly.',
          {
            headers: { 'retry-after': String(ceiling.retryAfterSeconds(link.linkId)) },
          },
        );
      }
      const opened = link === null ? null : await readOpened(ctx, documents, link);
      if (link === null || opened === null) {
        const record = failures.recordFailure(request.ip, credential);
        if (record.first || record.crossedLimit) {
          await auditRejected(request, record).catch((error: unknown) =>
            request.log.error({ err: error }, 'failed to audit a rejected map link'),
          );
        }
        throw notAnswering();
      }
      failures.recordSuccess(credential);
      ctx.mapOpens.record({
        orgId: link.orgId,
        linkId: link.linkId,
        day: mapOpenDay(ctx.now(), opened.timeZone),
      });
      return reply.type('application/json; charset=utf-8').send(opened.body);
    },
  );
}

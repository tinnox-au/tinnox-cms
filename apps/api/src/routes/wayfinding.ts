/**
 * Wayfinding maps, operator side (CMS-116; docs/wayfinding-plan.md sections 6.1, 6.2 and 7.3;
 * step 2.2 of its section 9): maps, their versions, the import, the publish, the withdrawal and
 * links. Migration 0027 holds the tables; its header names what the application must hold, which
 * this file does:
 *
 * - Every write names a map `WHERE deleted_at IS NULL` and answers 404 otherwise, so nothing is
 *   added to a deleted map. Another organisation's map, version or link is invisible under
 *   row-level security, so its id gets the answer of an id never issued (DEC-35).
 * - The publish, the withdrawal, the revocation and the deletion stamp their times with the
 *   database's clock (`now()`); no time of the request is written.
 * - No list reads a document: the version list names its columns, and the sizes and hashes are
 *   columns of their own.
 * - The import checks its upload in a worker thread before any transaction opens
 *   (../wayfinding-check.ts): the size before the text is read (the route's body limit), the
 *   nesting before it is parsed, then the format 2 checker. The browser's check is never trusted.
 * - The publish derives the public document from the stored one at the publish, never at an
 *   open, names the version it replaces (409 `stale` otherwise, D24), and records the sentence
 *   confirmed (W4). It never changes a screen by itself (DEC-33). A version published before is
 *   published again (step 5.3) by naming it once more, with the publish of it the member saw
 *   last, so a request sent twice never undoes a withdrawal: its row never changes (0027), so its
 *   stored public document is shown, and only where today's rules would derive the same one.
 * - A link's starting place is sent to visitors as stored (step 2.3) and cannot be changed, so a
 *   link may name only a place of the published public part, and a publish whose public part
 *   lacks the starting place of an active link is refused (audited) until that link is revoked.
 * - Nothing is ever deleted (tinnox_app holds no DELETE on these tables), so the maps, versions
 *   and links of an organisation are counted under one lock ('wayfinding_count') and capped.
 * - The switch (W16, organization.wayfinding_enabled, which only scripts/org-feature.ts writes):
 *   while it is off, creating, editing, importing, publishing and making links answer 409, the
 *   same for every id, as web pages do; reading, deleting, withdrawing and revoking still answer,
 *   so an organisation switched off can still see and take down what it has.
 *
 * Audit (D3; plan 7.3, item 3): every change writes its row on its own transaction through
 * changeAsOperator, with ids, counts and codes only. A publish refused because another came
 * first, because the version is already published or because the checker no longer passes it
 * commits its row as the value of its change, as a refused playlist publish does.
 */
import {
  IdParamSchema,
  ROUTES,
  WAYFINDING_IMPORTS_PER_MINUTE,
  WayfindingImportQuerySchema,
  WAYFINDING_LINKS_PER_MINUTE,
  WAYFINDING_LINKS_PER_ORG_MAX,
  WAYFINDING_MAP_FIELDS,
  WAYFINDING_MAPS_PER_ORG_MAX,
  WAYFINDING_OLDER_SCREENS_LISTED,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_VERSIONS_PER_MAP_MAX,
  WAYFINDING_VERSIONS_PER_ORG_MAX,
  WayfindingLinkCreateSchema,
  WayfindingLinkRevokeRequestSchema,
  wayfindingLinkAddress,
  WayfindingMapCreateSchema,
  WayfindingMapPatchSchema,
  WayfindingPublishConfirmationSchema,
  WayfindingPublishRequestSchema,
  WayfindingVersionParamsSchema,
  WayfindingVersionStatusSchema,
  WayfindingWithdrawRequestSchema,
  wayfindingRefKey,
  type ApiErrorDetail,
  type WayfindingLinkDto,
  type WayfindingLinkListResponse,
  type WayfindingMapDto,
  type WayfindingMapField,
  type WayfindingMapListResponse,
  type WayfindingMapScreensResponse,
  type WayfindingVersionDto,
  type WayfindingVersionListResponse,
} from '@tinnox/contracts';
import { readOrg, withCountedLimit, type Change, type OrgReadTx, type OrgTx } from '@tinnox/db';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { changeAsOperator, licenceRequired } from '../auth/permissions.ts';
import { readLicenceState } from '../licence.ts';
import { operatorOf } from '../auth/session.ts';
import { perMinute, type AppContext } from '../context.ts';
import { accept, bigintToNumber, iso, isoOrNull, refuse, type Decision } from '../db-helpers.ts';
import { found, HttpError, notFound, parseInput } from '../errors.ts';
import { createInFlightLimit } from '../in-flight.ts';
import { randomToken } from '../security.ts';
import { checkImportInWorker, derivePublicInWorker } from '../wayfinding-check.ts';
import { IS_OPEN_CLOSURE, lockLiveMap, openClosures, preCheck } from '../wayfinding-map-rows.ts';
import type {
  WayfindingDocumentRefusal,
  WayfindingImportResult,
  WayfindingPublishResult,
} from '../wayfinding-documents.ts';
import {
  requireSwitchedOn,
  WAYFINDING_OFF_MESSAGE,
  wayfindingSwitchedOn,
} from '../wayfinding-switch.ts';

const MAP = 'The map';
const VERSION = 'The map version';
const LINK = 'The link';
const SITE = 'The site';

// --------------------------------------------------------------------------------- reading

interface MapRow {
  id: string;
  name: string;
  public_title: string;
  site_id: string | null;
  published_version_id: string | null;
  created_at: Date;
  updated_at: Date;
  version_count: number;
  active_link_count: number;
}

/** Select list for `wayfinding_map m`. */
const MAP_COLUMNS = `m.id, m.name, m.public_title, m.site_id, m.published_version_id,
  m.created_at, m.updated_at,
  (SELECT count(*)::int FROM wayfinding_map_version v
   WHERE v.map_id = m.id AND v.org_id = m.org_id) AS version_count,
  (SELECT count(*)::int FROM wayfinding_link l
   WHERE l.map_id = m.id AND l.org_id = m.org_id AND l.revoked_at IS NULL) AS active_link_count`;

function toMapDto(row: MapRow): WayfindingMapDto {
  return {
    id: row.id,
    name: row.name,
    publicTitle: row.public_title,
    siteId: row.site_id,
    publishedVersionId: row.published_version_id,
    versionCount: row.version_count,
    activeLinkCount: row.active_link_count,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** One map that is not deleted, or null (another organisation's reads as never issued). */
async function loadMap(tx: OrgReadTx, id: string): Promise<WayfindingMapDto | null> {
  const { rows } = await tx.query<MapRow>(
    `SELECT ${MAP_COLUMNS} FROM wayfinding_map m
     WHERE m.id = $1 AND m.org_id = app_org_id() AND m.deleted_at IS NULL`,
    [id],
  );
  const row = rows[0];
  return row === undefined ? null : toMapDto(row);
}

interface VersionRow {
  id: string;
  map_id: string;
  status: string;
  checker_version: number;
  warning_codes: string[];
  document_sha256: string;
  document_bytes: number;
  imported_at: Date;
  imported_by: string;
  published_at: Date | null;
  published_by: string | null;
  publish_confirmation: string | null;
  public_sha256: string | null;
  public_bytes: number | null;
}

/**
 * Select list for `wayfinding_map_version v` joined to its map `m`: every column but the two
 * documents, which no list reads.
 */
const VERSION_COLUMNS = `v.id, v.map_id,
  CASE WHEN v.published_at IS NULL THEN 'draft'
       WHEN v.id = m.published_version_id THEN 'published'
       ELSE 'earlier' END AS status,
  v.checker_version, v.warning_codes, encode(v.document_sha256, 'hex') AS document_sha256,
  v.document_bytes, v.imported_at, v.imported_by, v.published_at, v.published_by,
  v.publish_confirmation, encode(v.public_sha256, 'hex') AS public_sha256, v.public_bytes`;

interface LastPublish {
  readonly occurred_at: Date;
  readonly actor_id: string;
}

/**
 * The last successful publish of each version of a map, by the version's id. A version's row
 * keeps its first publish and never changes (0027), so the last is read from the audit row each
 * publish commits with. A version whose row retention has removed is not in the answer: its own
 * columns are what is left.
 */
async function lastPublishes(tx: OrgReadTx, mapId: string): Promise<Map<string, LastPublish>> {
  const { rows } = await tx.query<LastPublish & { readonly version_id: string }>(
    `SELECT DISTINCT ON (detail ->> 'versionId')
            detail ->> 'versionId' AS version_id, occurred_at, actor_id
     FROM audit_event
     WHERE org_id = app_org_id() AND category = 'wayfinding'
       AND action = 'wayfinding.publish' AND result = 'success' AND object_id = $1::text
     ORDER BY detail ->> 'versionId', id DESC`,
    [mapId],
  );
  return new Map(rows.map((row) => [row.version_id, row]));
}

function toVersionDto(row: VersionRow): WayfindingVersionDto {
  return {
    id: row.id,
    mapId: row.map_id,
    status: WayfindingVersionStatusSchema.parse(row.status),
    checkerVersion: row.checker_version,
    warningCodes: row.warning_codes,
    documentSha256: row.document_sha256,
    documentBytes: row.document_bytes,
    importedAt: iso(row.imported_at),
    importedBy: row.imported_by,
    publishedAt: isoOrNull(row.published_at),
    publishedBy: row.published_by,
    publishConfirmation:
      row.publish_confirmation === null
        ? null
        : WayfindingPublishConfirmationSchema.parse(row.publish_confirmation),
    publicSha256: row.public_sha256,
    publicBytes: row.public_bytes,
  };
}

interface LinkRow {
  id: string;
  map_id: string;
  label: string;
  start_ref: string | null;
  token: string;
  created_at: Date;
  created_by: string;
  revoked_at: Date | null;
  revoked_by: string | null;
  opens: string;
}

/**
 * Select list for `wayfinding_link l`. The opens of the last 30 days by the database's calendar;
 * the counting job keeps each day by the map's site (step 2.3), so a day at either end may be cut.
 */
const LINK_COLUMNS = `l.id, l.map_id, l.label, l.start_ref, l.token, l.created_at, l.created_by,
  l.revoked_at, l.revoked_by,
  (SELECT coalesce(sum(d.opens), 0)::bigint FROM wayfinding_link_day d
   WHERE d.org_id = l.org_id AND d.link_id = l.id AND d.day > current_date - 30) AS opens`;

function toLinkDto(ctx: AppContext, row: LinkRow): WayfindingLinkDto {
  const { mapOrigin } = ctx.config;
  return {
    id: row.id,
    mapId: row.map_id,
    label: row.label,
    startRef: row.start_ref,
    token: row.token,
    address: mapOrigin === null ? null : wayfindingLinkAddress(mapOrigin, row.token),
    createdAt: iso(row.created_at),
    createdBy: row.created_by,
    revokedAt: isoOrNull(row.revoked_at),
    revokedBy: row.revoked_by,
    opensLast30Days: bigintToNumber(row.opens),
  };
}

async function loadLink(ctx: AppContext, tx: OrgReadTx, id: string): Promise<WayfindingLinkDto> {
  const { rows } = await tx.query<LinkRow>(
    `SELECT ${LINK_COLUMNS} FROM wayfinding_link l WHERE l.id = $1 AND l.org_id = app_org_id()`,
    [id],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('a link just written is not visible');
  return toLinkDto(ctx, row);
}

// --------------------------------------------------------------------------------- writing

/**
 * A site of the caller's organisation, or 404: another organisation's site is invisible here, so
 * it answers like an id never issued. Not locked: sites are never deleted (tinnox_app holds no
 * DELETE on site), as the screen's create reads it (routes/displays.ts).
 */
async function requireSite(tx: OrgTx, siteId: string | null | undefined): Promise<void> {
  if (siteId === null || siteId === undefined) return;
  const site = await tx.query('SELECT 1 FROM site WHERE id = $1 AND org_id = app_org_id()', [
    siteId,
  ]);
  if (site.rowCount !== 1) throw notFound(SITE);
}

const full = (message: string): HttpError => new HttpError('conflict', message);

/** Why an import was refused, as its denied audit row says (packages/contracts/src/audit.ts). */
type ImportRefusal =
  'not_json' | 'too_deep' | 'too_large' | 'faults' | 'full' | 'stale' | 'not_checked';

/** Why a publish was refused, as its denied audit row says (packages/contracts/src/audit.ts). */
type PublishRefusal =
  | 'stale'
  | 'already_published'
  | 'check_failed'
  | 'link_start_hidden'
  | 'closure_unseen'
  | 'closure_reopened'
  | 'licence_required'
  | 'switched_off'
  | 'not_checked';

/**
 * A link's starting place must be a place of the published public part: the open sends it to
 * visitors as stored (step 2.3), so a hidden place's reference must never be one. Read in the
 * database from the published version's public document, references compared by key (they are
 * ASCII, so `lower` is `wayfindingRefKey`). A map with nothing published yet takes any reference;
 * its first publish then refuses a public part that lacks one (the publish route).
 */
async function requireShownStart(
  tx: OrgTx,
  publishedVersionId: string | null,
  startRef: string | null,
): Promise<void> {
  if (startRef === null || publishedVersionId === null) return;
  const { rows } = await tx.query<{ shown: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM wayfinding_map_version v
       CROSS JOIN LATERAL jsonb_array_elements(
         convert_from(v.public_document, 'UTF8')::jsonb -> 'places' -> 'features') f
       WHERE v.id = $1 AND v.org_id = app_org_id()
         AND lower(f -> 'properties' ->> 'ref') = lower($2)) AS shown`,
    [publishedVersionId, startRef],
  );
  if (rows[0]?.shown !== true) {
    throw new HttpError('validation_failed', 'The link is not valid.', {
      details: [
        { path: 'startRef', message: 'Choose a place visitors can see on the published map.' },
      ],
    });
  }
}

/** The fields a patch names, in the closed list's order: names only, never a value. */
function changedFields(patch: object): WayfindingMapField[] {
  return WAYFINDING_MAP_FIELDS.filter((field) => Object.hasOwn(patch, field));
}

/** What a refused document answers: 400, with the checker's findings as details. */
function documentRefused(refusal: WayfindingDocumentRefusal): HttpError {
  const details: ApiErrorDetail[] =
    refusal.reason === 'faults'
      ? refusal.faults.map((fault) => ({ path: fault.path, message: fault.message }))
      : [
          {
            path: 'document',
            message: {
              not_json: 'The file is not JSON. Export the map again from the tool that made it.',
              too_deep: 'The file nests deeper than any map does. Export the map again.',
              too_large: `The map is larger than ${String(WAYFINDING_V2_LIMITS.maxDocumentBytes / 1024 / 1024)} MiB once checked.`,
            }[refusal.reason],
          },
        ];
  return new HttpError('validation_failed', 'The map is not valid.', { details });
}

/** The body of an import: its JSON text as it came (the route's own parser keeps it as text). */
function importText(request: FastifyRequest): string {
  if (typeof request.body === 'string') return request.body;
  throw new HttpError('validation_failed', 'The map is not valid.', {
    details: [{ path: 'document', message: 'Send the map as a JSON file.' }],
  });
}

export function registerWayfindingRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;
  /** One import in flight per map, per API process (plan 7.3, item 6). */
  const importing = createInFlightLimit(1);

  app.get(ROUTES.wayfindingMaps, async (request): Promise<WayfindingMapListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<MapRow>(
        `SELECT ${MAP_COLUMNS} FROM wayfinding_map m
         WHERE m.org_id = app_org_id() AND m.deleted_at IS NULL
         ORDER BY m.created_at, m.id
         LIMIT $1`,
        [WAYFINDING_MAPS_PER_ORG_MAX],
      );
      return { items: rows.map(toMapDto) };
    });
  });

  app.post(ROUTES.wayfindingMaps, async (request, reply): Promise<WayfindingMapDto> => {
    const session = operatorOf(request);
    const input = parseInput(WayfindingMapCreateSchema, request.body, 'map');
    const dto = await changeAsOperator(ctx, request, async (tx) => {
      await requireSwitchedOn(tx);
      await requireSite(tx, input.siteId);
      return withCountedLimit<Change<WayfindingMapDto>>(
        tx,
        {
          lock: 'wayfinding_count',
          // Deleted maps too: each keeps its row and its versions.
          count: async (counting) =>
            (
              await counting.query<{ n: number }>(
                'SELECT count(*)::int AS n FROM wayfinding_map WHERE org_id = app_org_id()',
              )
            ).rows[0]?.n ?? 0,
          max: WAYFINDING_MAPS_PER_ORG_MAX,
          whenFull: () => {
            throw full(
              `This organisation has ${String(WAYFINDING_MAPS_PER_ORG_MAX)} maps, deleted ones included. Ask TINNOX to remove old ones.`,
            );
          },
        },
        async () => {
          const inserted = await tx.query<{ id: string }>(
            `INSERT INTO wayfinding_map (org_id, name, public_title, site_id)
             VALUES (app_org_id(), $1, $2, $3) RETURNING id`,
            [input.name, input.publicTitle, input.siteId],
          );
          const id = inserted.rows[0]?.id;
          if (id === undefined) throw new Error('map insert returned no row');
          const created = await loadMap(tx, id);
          if (created === null) throw new Error('a map just created is not visible');
          return {
            value: created,
            audit: {
              actorType: 'operator',
              actorId: session.membershipId,
              action: 'wayfinding.map_create',
              objectType: 'wayfinding_map',
              objectId: id,
              result: 'success',
              detail: { siteId: input.siteId },
            },
          };
        },
      );
    });
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.wayfindingMapPattern, async (request): Promise<WayfindingMapDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return found(await readOrg(db, session.orgId, (tx) => loadMap(tx, id)), MAP);
  });

  app.patch(ROUTES.wayfindingMapPattern, async (request): Promise<WayfindingMapDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const patch = parseInput(WayfindingMapPatchSchema, request.body, 'map');
    return changeAsOperator(ctx, request, async (tx) => {
      await requireSwitchedOn(tx);
      await lockLiveMap(tx, id, 'update');
      await requireSite(tx, patch.siteId);
      await tx.query(
        `UPDATE wayfinding_map
         SET name = COALESCE($2, name),
             public_title = COALESCE($3, public_title),
             site_id = CASE WHEN $4::boolean THEN $5::uuid ELSE site_id END
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
        [
          id,
          patch.name ?? null,
          patch.publicTitle ?? null,
          patch.siteId !== undefined,
          patch.siteId ?? null,
        ],
      );
      const dto = await loadMap(tx, id);
      if (dto === null) throw new Error('a map just updated is not visible');
      return {
        value: dto,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'wayfinding.map_update',
          objectType: 'wayfinding_map',
          objectId: id,
          result: 'success',
          detail: {
            fields: changedFields(patch),
            ...(patch.siteId === undefined ? {} : { siteId: patch.siteId }),
          },
        },
      };
    });
  });

  // Not gated by the switch, and allowed while read-only: a removal. The map's links stop
  // answering at once (sec.wayfinding_link_by_token_hash finds no link of a deleted map).
  app.delete(ROUTES.wayfindingMapPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(ctx, request, async (tx) => {
      const map = await lockLiveMap(tx, id, 'update');
      const links = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM wayfinding_link
         WHERE map_id = $1 AND org_id = app_org_id() AND revoked_at IS NULL`,
        [id],
      );
      await tx.query(
        `UPDATE wayfinding_map SET deleted_at = now()
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
        [id],
      );
      return {
        value: undefined,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'wayfinding.map_delete',
          objectType: 'wayfinding_map',
          objectId: id,
          result: 'success',
          detail: {
            publishedVersionId: map.published_version_id,
            activeLinks: links.rows[0]?.n ?? 0,
          },
        },
      };
    });
    return reply.code(204).send();
  });

  app.get(
    ROUTES.wayfindingMapVersionsPattern,
    async (request): Promise<WayfindingVersionListResponse> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      return readOrg(db, session.orgId, async (tx) => {
        found(await loadMap(tx, id), MAP);
        const { rows } = await tx.query<VersionRow>(
          `SELECT ${VERSION_COLUMNS}
           FROM wayfinding_map_version v
           JOIN wayfinding_map m ON m.id = v.map_id AND m.org_id = v.org_id
           WHERE v.map_id = $1 AND v.org_id = app_org_id()
           ORDER BY v.imported_at DESC, v.id
           LIMIT $2`,
          [id, WAYFINDING_VERSIONS_PER_MAP_MAX],
        );
        const published = await lastPublishes(tx, id);
        return {
          items: rows.map((row) => {
            const again = published.get(row.id);
            return toVersionDto(
              again === undefined
                ? row
                : { ...row, published_at: again.occurred_at, published_by: again.actor_id },
            );
          }),
        };
      });
    },
  );

  // A version's stored document as the bytes kept (map.write: it holds hidden features), for the
  // portal's publish preview and a link's starting places. A read: no audit row. Answered with the
  // API's default no-store; the document is never logged.
  app.get(ROUTES.wayfindingMapVersionDocumentPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id, versionId } = parseInput(WayfindingVersionParamsSchema, request.params, 'address');
    const document = await readOrg(db, session.orgId, async (tx) => {
      found(await loadMap(tx, id), MAP);
      const { rows } = await tx.query<{ document: Buffer }>(
        `SELECT document FROM wayfinding_map_version
         WHERE id = $1 AND map_id = $2 AND org_id = app_org_id()`,
        [versionId, id],
      );
      return found(rows[0], VERSION).document;
    });
    return reply.type('application/json; charset=utf-8').send(document);
  });

  // The import: the body is the document itself. Its own parser keeps the JSON as text, so the
  // nesting is measured before anything parses it, and its own body limit refuses an upload
  // over the document limit (413) before it is read whole.
  void app.register(async (imports) => {
    imports.removeContentTypeParser('application/json');
    imports.addContentTypeParser(
      'application/json',
      { parseAs: 'string', bodyLimit: WAYFINDING_V2_LIMITS.maxDocumentBytes },
      (_request, body, done) => {
        done(null, body);
      },
    );
    imports.post(
      ROUTES.wayfindingMapVersionsPattern,
      {
        bodyLimit: WAYFINDING_V2_LIMITS.maxDocumentBytes,
        config: { rateLimit: perMinute(ctx, WAYFINDING_IMPORTS_PER_MINUTE) },
      },
      async (request, reply): Promise<WayfindingVersionDto> => {
        const session = operatorOf(request);
        const { id } = parseInput(IdParamSchema, request.params, 'address');
        const { versionsSeen } = parseInput(WayfindingImportQuerySchema, request.query, 'query');
        const text = importText(request);
        // Decided before the attempt, and written by no row: an unknown map (404), the switch
        // and the read-only rule (409s), as for a publish's 404.
        await readOrg(db, session.orgId, (tx) => preCheck(ctx, tx, id));

        // Every refused attempt from here on commits its denied row (D3: every attempt at an
        // upload), as the value of a change of its own, as a refused publish does.
        const importDenied = (
          reason: ImportRefusal,
          error: HttpError,
          faults?: number,
        ): Change<Decision<never>> => ({
          value: refuse(error),
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'wayfinding.version_import',
            objectType: 'wayfinding_map',
            objectId: id,
            result: 'denied',
            detail: faults === undefined ? { mapId: id, reason } : { mapId: id, reason, faults },
          },
        });
        const refused = async (
          reason: ImportRefusal,
          error: HttpError,
          faults?: number,
        ): Promise<never> => {
          const decision = await changeAsOperator<Decision<never>>(ctx, request, () =>
            Promise.resolve(importDenied(reason, error, faults)),
          );
          throw decision.ok ? new Error('a refused import was accepted') : decision.error;
        };

        const release = importing.acquire(`${session.orgId}:${id}`);
        if (release === null) {
          return refused(
            'not_checked',
            new HttpError('conflict', 'This map is already being imported. Wait for it.'),
          );
        }
        try {
          let checked: WayfindingImportResult;
          try {
            checked = await checkImportInWorker(session.orgId, text);
          } catch (error) {
            // Every slot taken, or the time budget spent: the 503 the worker runner answers.
            if (error instanceof HttpError && error.code === 'service_unavailable') {
              return await refused('not_checked', error);
            }
            throw error;
          }
          if (!checked.ok) {
            return await refused(
              checked.reason,
              documentRefused(checked),
              checked.reason === 'faults' ? checked.faults.length : undefined,
            );
          }
          const document = Buffer.from(checked.document, 'utf8');
          const decision = await changeAsOperator<Decision<WayfindingVersionDto>>(
            ctx,
            request,
            async (tx) => {
              await requireSwitchedOn(tx);
              await lockLiveMap(tx, id, 'share');
              // The map's own ceiling is read under the same lock as the organisation's; a full
              // map counts as a full organisation, so both refuse through whenFull.
              let inMap = 0;
              let mapFull = false;
              return withCountedLimit<Change<Decision<WayfindingVersionDto>>>(
                tx,
                {
                  lock: 'wayfinding_count',
                  count: async (counting) => {
                    const { rows } = await counting.query<{ in_map: number; in_org: number }>(
                      `SELECT count(*) FILTER (WHERE map_id = $1)::int AS in_map,
                              count(*)::int AS in_org
                       FROM wayfinding_map_version WHERE org_id = app_org_id()`,
                      [id],
                    );
                    inMap = rows[0]?.in_map ?? 0;
                    mapFull = inMap >= WAYFINDING_VERSIONS_PER_MAP_MAX;
                    return mapFull ? WAYFINDING_VERSIONS_PER_ORG_MAX : (rows[0]?.in_org ?? 0);
                  },
                  max: WAYFINDING_VERSIONS_PER_ORG_MAX,
                  whenFull: () =>
                    importDenied(
                      'full',
                      full(
                        mapFull
                          ? `This map has ${String(WAYFINDING_VERSIONS_PER_MAP_MAX)} versions. Ask TINNOX to remove old ones.`
                          : `This organisation's maps have ${String(WAYFINDING_VERSIONS_PER_ORG_MAX)} versions. Ask TINNOX to remove old ones.`,
                      ),
                    ),
                },
                async () => {
                  // Under the lock every import takes, so of two editors the second always sees
                  // the first one's version here.
                  if (versionsSeen !== undefined && versionsSeen !== inMap) {
                    return importDenied(
                      'stale',
                      new HttpError(
                        'stale',
                        'Another version of this map was added after you opened it. Nothing was saved.',
                      ),
                    );
                  }
                  const inserted = await tx.query<VersionRow>(
                    `WITH v AS (
                       INSERT INTO wayfinding_map_version
                         (org_id, map_id, document, checker_version, warning_codes, imported_by)
                       VALUES (app_org_id(), $1, $2, $3, $4::text[], $5)
                       RETURNING *)
                     SELECT ${VERSION_COLUMNS}
                     FROM v JOIN wayfinding_map m ON m.id = v.map_id AND m.org_id = v.org_id`,
                    [
                      id,
                      document,
                      checked.checkerVersion,
                      checked.warningCodes,
                      session.membershipId,
                    ],
                  );
                  const row = inserted.rows[0];
                  if (row === undefined) throw new Error('version insert returned no row');
                  return {
                    value: accept(toVersionDto(row)),
                    audit: {
                      actorType: 'operator',
                      actorId: session.membershipId,
                      action: 'wayfinding.version_import',
                      objectType: 'wayfinding_map_version',
                      objectId: row.id,
                      result: 'success',
                      detail: {
                        mapId: id,
                        bytes: row.document_bytes,
                        checkerVersion: row.checker_version,
                        warningCodes: row.warning_codes.length,
                      },
                    },
                  };
                },
              );
            },
          );
          // A refused attempt committed with its audit row, and stored nothing.
          if (!decision.ok) throw decision.error;
          void reply.code(201);
          return decision.value;
        } finally {
          release();
        }
      },
    );
  });

  /**
   * Publishes a version of the map (map.publish, W4). The stored document is read and checked
   * again, and its public part derived, in a worker before the write; the write then decides
   * under the map's lock. A map or version not there answers 404 and writes nothing. Every other
   * refusal is an attempt at publishing and commits its denied row (D3): the read-only rule
   * (`licence_required`; ROUTE_PERMISSIONS gives this route the `route` rule, so it decides it
   * here, after the lookup, as the playlist publish does), the switch (`switched_off`), and then
   * `already_published`, `stale`, `not_checked`, `check_failed`, `link_start_hidden`,
   * `closure_unseen` and `closure_reopened` (step 5.2: a closure in force or to come was not shown
   * to the member, or closes something this version lacks or draws differently and the member did
   * not accept that; T29). A
   * version published before goes through the same checks when the request says `again`, and is
   * `already_published` when it does not or when it is the one published now; `stale` when it was
   * published since the member saw it, also if that publish has been withdrawn.
   */
  app.post(ROUTES.wayfindingMapPublishPattern, async (request): Promise<WayfindingMapDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const body = parseInput(WayfindingPublishRequestSchema, request.body, 'publish');

    const denied = (reason: PublishRefusal, error: HttpError): Change<Decision<never>> => ({
      value: refuse(error),
      audit: {
        actorType: 'operator',
        actorId: session.membershipId,
        action: 'wayfinding.publish',
        objectType: 'wayfinding_map',
        objectId: id,
        result: 'denied',
        detail: { versionId: body.versionId, reason },
      },
    });

    // The document of a version that can be published, or null when the write refuses it
    // whatever the check would say: already published, the organisation read-only, or wayfinding
    // switched off. An unknown map or version is 404 here, as in the write.
    const stored = await readOrg(db, session.orgId, async (tx) => {
      const map = await tx.query<{ published_version_id: string | null }>(
        `SELECT published_version_id FROM wayfinding_map
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
        [id],
      );
      const current = found(map.rows[0], MAP).published_version_id;
      const { rows } = await tx.query<{ document: Buffer | null }>(
        `SELECT CASE WHEN published_at IS NULL OR $3 THEN document END AS document
         FROM wayfinding_map_version
         WHERE id = $1 AND map_id = $2 AND org_id = app_org_id()`,
        [body.versionId, id, body.again !== undefined && current !== body.versionId],
      );
      const document = found(rows[0], VERSION).document;
      if (document === null) return null;
      const { state } = await readLicenceState(tx, ctx.now());
      if (state !== 'active' || !(await wayfindingSwitchedOn(tx))) return null;
      // What visitors have now is compared only when a closure depends on it, and only when it is
      // what the request replaces: the write refuses any other, or finds no closure unchanged.
      const published = await tx.query<{ document: Buffer }>(
        `SELECT v.public_document AS document FROM wayfinding_map_version v
         WHERE v.id = $1 AND v.id = $2 AND v.map_id = $3 AND v.org_id = app_org_id()
           AND EXISTS (SELECT FROM wayfinding_closure c
                       WHERE c.map_id = $3 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE})`,
        [current, body.replacesVersionId, id],
      );
      return { document, published: published.rows[0]?.document.toString('utf8') ?? null };
    });
    let derived: WayfindingPublishResult | null = null;
    if (stored !== null) {
      try {
        derived = await derivePublicInWorker(
          session.orgId,
          stored.document.toString('utf8'),
          stored.published,
        );
      } catch (error) {
        // Every slot taken, or the time budget spent: a failed attempt, with its row.
        if (!(error instanceof HttpError) || error.code !== 'service_unavailable') throw error;
        const failed = await changeAsOperator<Decision<never>>(ctx, request, () =>
          Promise.resolve(denied('not_checked', error)),
        );
        throw failed.ok ? new Error('a refused publish was accepted') : failed.error;
      }
    }

    const decision = await changeAsOperator<Decision<WayfindingMapDto>>(
      ctx,
      request,
      async (tx) => {
        const map = await lockLiveMap(tx, id, 'update');
        const version = await tx.query<{
          public_sha256: string | null;
          public_bytes: number | null;
          published_at: Date | null;
        }>(
          `SELECT encode(public_sha256, 'hex') AS public_sha256, public_bytes, published_at
           FROM wayfinding_map_version
           WHERE id = $1 AND map_id = $2 AND org_id = app_org_id() FOR UPDATE`,
          [body.versionId, id],
        );
        // Both null until its first publish, which sets them (0027).
        const before = found(version.rows[0], VERSION);
        // By the API's clock, as the read-only gate reads it (assertLicenceAllows).
        const { state, trial } = await readLicenceState(tx, ctx.now());
        if (state !== 'active') return denied('licence_required', licenceRequired(state, trial));
        if (!(await wayfindingSwitchedOn(tx))) {
          return denied('switched_off', new HttpError('conflict', WAYFINDING_OFF_MESSAGE));
        }
        if (
          before.public_sha256 !== null &&
          (body.again === undefined || map.published_version_id === body.versionId)
        ) {
          return denied(
            'already_published',
            new HttpError(
              'conflict',
              'This version has been published already. Load the map again to see what is published now.',
            ),
          );
        }
        // A request sent twice names the same `replacesVersionId`, and finds it again when a
        // colleague has withdrawn the map in between. So a publish again also names the last
        // publish the member saw: read under the map's lock, which every publish holds.
        const lastPublish =
          body.again === undefined
            ? null
            : ((await lastPublishes(tx, id)).get(body.versionId)?.occurred_at ??
              before.published_at);
        if (
          map.published_version_id !== body.replacesVersionId ||
          (body.again !== undefined &&
            lastPublish?.getTime() !== Date.parse(body.again.publishedAt))
        ) {
          return denied(
            'stale',
            new HttpError(
              'stale',
              'Another version was published or withdrawn after this page was loaded. Load the map again and check what visitors see now.',
            ),
          );
        }
        // Not checked before the write because the organisation was read-only or switched off
        // then, or this version was the one published, and is not now: nothing is refused, so
        // nothing is recorded; the member sends it again.
        if (derived === null) {
          throw new HttpError(
            'service_unavailable',
            'The map changed while it was being published. Try again.',
            { headers: { 'retry-after': '2' } },
          );
        }
        if (!derived.ok) {
          const refusal = documentRefused(derived);
          return denied(
            'check_failed',
            new HttpError(
              'conflict',
              'This version no longer passes the map checker. Import the map again.',
              refusal.details === undefined ? {} : { details: refusal.details },
            ),
          );
        }
        // Published before: visitors get the public part stored then, which never changes. Where
        // today's rules would leave something else out, it is not shown again.
        if (
          before.public_sha256 !== null &&
          before.public_sha256 !==
            createHash('sha256').update(derived.publicDocument, 'utf8').digest('hex')
        ) {
          return denied(
            'check_failed',
            new HttpError(
              'conflict',
              'The rules for what visitors may see have changed since this version was published. Download it, import it again and publish the new version.',
            ),
          );
        }
        // The open sends a link's starting place to visitors as it is stored (step 2.3), and
        // tinnox_app cannot change it (it holds UPDATE on revoked_at and revoked_by alone), so a
        // version whose public part lacks the starting place of an active link is refused: the
        // reference would name a place visitors must not see, or one they cannot find. Links are
        // made under the map's share lock, which this publish's update lock excludes.
        const starts = await tx.query<{ id: string; start_ref: string }>(
          `SELECT id, start_ref FROM wayfinding_link
           WHERE map_id = $1 AND org_id = app_org_id() AND revoked_at IS NULL
             AND start_ref IS NOT NULL
           ORDER BY created_at, id`,
          [id],
        );
        const shown = new Set(derived.publicPlaceKeys);
        const stranded = starts.rows.filter((link) => !shown.has(wayfindingRefKey(link.start_ref)));
        if (stranded.length > 0) {
          return denied(
            'link_start_hidden',
            new HttpError(
              'conflict',
              'Some links start at a place visitors would not see on this version. Revoke or replace those links first.',
              {
                details: stranded.slice(0, 50).map((link) => ({
                  path: 'links',
                  message: `The link ${link.id} starts at a place this version does not show.`,
                })),
              },
            ),
          );
        }
        // Every closure in force or to come was on the member's screen, so none added since is
        // passed over. One whose path was renamed, split, hidden or drawn anew no longer closes
        // all it did, so visitors may be sent that way again: the member accepted that (T29).
        const accepted = new Set(body.reopensClosures);
        const seen = new Set([...(body.closuresSeen ?? []), ...accepted]);
        const closures = await openClosures(tx, id, derived.sameWays);
        const unseen = closures.filter((closure) => !seen.has(closure.id));
        if (unseen.length > 0) {
          return denied(
            'closure_unseen',
            new HttpError(
              'conflict',
              'This map has closures you were not shown: they were added after you opened the publish. Look at them, then publish again.',
              {
                details: unseen.map((closure) => ({
                  path: 'closuresSeen',
                  message: `The closure ${closure.id} is not among those you were shown.`,
                })),
              },
            ),
          );
        }
        const reopened = closures.filter((closure) => closure.reopened);
        const unconfirmed = reopened.filter((closure) => !accepted.has(closure.id));
        if (unconfirmed.length > 0) {
          return denied(
            'closure_reopened',
            new HttpError(
              'conflict',
              'Some closures close something this version lacks or draws differently, so visitors may be sent that way again. Check them and confirm each one, or go back.',
              {
                details: unconfirmed.map((closure) => ({
                  path: 'reopensClosures',
                  message: `The closure ${closure.id} closes something this version lacks or draws differently.`,
                })),
              },
            ),
          );
        }
        let publicBytes = before.public_bytes;
        if (publicBytes === null) {
          const set = await tx.query<{ public_bytes: number }>(
            `UPDATE wayfinding_map_version
             SET public_document = $3, published_by = $4, published_at = now(),
                 publish_confirmation = $5
             WHERE id = $1 AND map_id = $2 AND org_id = app_org_id() AND published_at IS NULL
             RETURNING public_bytes`,
            [
              body.versionId,
              id,
              Buffer.from(derived.publicDocument, 'utf8'),
              session.membershipId,
              body.confirmation,
            ],
          );
          const row = set.rows[0];
          if (row === undefined) throw new Error('a version locked unpublished was not set');
          publicBytes = row.public_bytes;
        }
        await tx.query(
          `UPDATE wayfinding_map SET published_version_id = $2
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
          [id, body.versionId],
        );
        const dto = await loadMap(tx, id);
        if (dto === null) throw new Error('a map just published is not visible');
        return {
          value: accept(dto),
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'wayfinding.publish',
            objectType: 'wayfinding_map',
            objectId: id,
            result: 'success',
            detail: {
              versionId: body.versionId,
              replacedVersionId: map.published_version_id,
              confirmation: body.confirmation,
              publicBytes,
              closuresReopened: reopened.length,
            },
          },
        };
      },
    );
    // A refused attempt committed with its audit row, and changed nothing.
    if (!decision.ok) throw decision.error;
    return decision.value;
  });

  // Not gated by the switch, and allowed while read-only: it takes the map off the public host.
  app.post(ROUTES.wayfindingMapWithdrawPattern, async (request): Promise<WayfindingMapDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const body = parseInput(WayfindingWithdrawRequestSchema, request.body, 'withdrawal');
    return changeAsOperator(ctx, request, async (tx) => {
      const map = await lockLiveMap(tx, id, 'update');
      if (map.published_version_id !== body.versionId) {
        // A business-rule refusal: nothing changed and no row is written (D3).
        throw new HttpError(
          'stale',
          'The version named is not the one published now. Load the map again and check what visitors see now.',
        );
      }
      await tx.query(
        `UPDATE wayfinding_map SET published_version_id = NULL
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
        [id],
      );
      const dto = await loadMap(tx, id);
      if (dto === null) throw new Error('a map just withdrawn is not visible');
      return {
        value: dto,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'wayfinding.withdraw',
          objectType: 'wayfinding_map',
          objectId: id,
          result: 'success',
          detail: { versionId: body.versionId },
        },
      };
    });
  });

  app.get(
    ROUTES.wayfindingMapLinksPattern,
    async (request): Promise<WayfindingLinkListResponse> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      return readOrg(db, session.orgId, async (tx) => {
        found(await loadMap(tx, id), MAP);
        const { rows } = await tx.query<LinkRow>(
          `SELECT ${LINK_COLUMNS} FROM wayfinding_link l
         WHERE l.map_id = $1 AND l.org_id = app_org_id()
         ORDER BY l.created_at, l.id
         LIMIT $2`,
          [id, WAYFINDING_LINKS_PER_ORG_MAX],
        );
        return { items: rows.map((row) => toLinkDto(ctx, row)) };
      });
    },
  );

  // The screens that show a version of the map (step 3.4): the ones whose current publication
  // (`display_delivery.desired_publication_id`) holds a row of `publication_map_asset` for one of
  // the map's versions. Read under row-level security like every read here, so another
  // organisation's map is 404 as an id never issued and only the caller's own screens are named.
  app.get(
    ROUTES.wayfindingMapScreensPattern,
    async (request): Promise<WayfindingMapScreensResponse> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      return readOrg(db, session.orgId, async (tx) => {
        found(await loadMap(tx, id), MAP);
        // A deleted screen keeps its last publication (the delete is soft) but is in no list and
        // no push, so nothing could clear a notice about it: it is left out. A screen once,
        // whatever it holds of the map; current only when every version of the map
        // it holds is the published one. A map with nothing published has no current screen.
        const { rows } = await tx.query<{ id: string; name: string; current: boolean }>(
          `SELECT d.id, d.name, COALESCE(bool_and(v.id = m.published_version_id), false) AS current
           FROM wayfinding_map m
           JOIN wayfinding_map_version v ON v.map_id = m.id AND v.org_id = m.org_id
           JOIN publication_map_asset a ON a.map_version_id = v.id AND a.org_id = v.org_id
           JOIN display_delivery dd
             ON dd.desired_publication_id = a.publication_id AND dd.org_id = a.org_id
           JOIN display d
             ON d.id = dd.display_id AND d.org_id = dd.org_id AND d.deleted_at IS NULL
           WHERE m.id = $1 AND m.org_id = app_org_id()
           GROUP BY d.id, d.name
           ORDER BY lower(d.name), d.id`,
          [id],
        );
        const older = rows.filter((row) => !row.current);
        return {
          current: rows.length - older.length,
          older: older.length,
          olderScreens: older
            .slice(0, WAYFINDING_OLDER_SCREENS_LISTED)
            .map(({ id: displayId, name }) => ({ id: displayId, name })),
        };
      });
    },
  );

  app.post(
    ROUTES.wayfindingMapLinksPattern,
    { config: { rateLimit: perMinute(ctx, WAYFINDING_LINKS_PER_MINUTE) } },
    async (request, reply): Promise<WayfindingLinkDto> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      const input = parseInput(WayfindingLinkCreateSchema, request.body, 'link');
      const dto = await changeAsOperator(ctx, request, async (tx) => {
        await requireSwitchedOn(tx);
        const map = await lockLiveMap(tx, id, 'share');
        await requireShownStart(tx, map.published_version_id, input.startRef);
        return withCountedLimit<Change<WayfindingLinkDto>>(
          tx,
          {
            lock: 'wayfinding_count',
            // Revoked links too: each keeps its row.
            count: async (counting) =>
              (
                await counting.query<{ n: number }>(
                  'SELECT count(*)::int AS n FROM wayfinding_link WHERE org_id = app_org_id()',
                )
              ).rows[0]?.n ?? 0,
            max: WAYFINDING_LINKS_PER_ORG_MAX,
            whenFull: () => {
              throw full(
                `This organisation has ${String(WAYFINDING_LINKS_PER_ORG_MAX)} links, revoked ones included. Ask TINNOX to remove old ones.`,
              );
            },
          },
          async () => {
            // 32 random bytes as base64url (WAYFINDING_LINK_TOKEN_PATTERN). A collision of its
            // hash, across every organisation, would be refused by wayfinding_link_token_key.
            // Kept readable, unlike a device token: the screens' push writes it into their codes,
            // so tinnox_app and every member read it (plan 7.3, item 4; residual RES-143).
            const inserted = await tx.query<{ id: string }>(
              `INSERT INTO wayfinding_link (org_id, map_id, label, start_ref, token, created_by)
               VALUES (app_org_id(), $1, $2, $3, $4, $5) RETURNING id`,
              [id, input.label, input.startRef, randomToken(), session.membershipId],
            );
            const linkId = inserted.rows[0]?.id;
            if (linkId === undefined) throw new Error('link insert returned no row');
            return {
              value: await loadLink(ctx, tx, linkId),
              audit: {
                actorType: 'operator',
                actorId: session.membershipId,
                action: 'wayfinding.link_create',
                objectType: 'wayfinding_link',
                objectId: linkId,
                result: 'success',
                detail: { mapId: id, hasStart: input.startRef !== null },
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
   * Revokes a link: any holder of map.link may, not only its maker. One conditional statement by
   * the database clock, so a link that is unknown, another organisation's, already revoked or of
   * a deleted map answers the same 404 and writes nothing, and two revocations at once revoke
   * (and audit) once. Not gated by the switch, and allowed while read-only.
   */
  app.post(ROUTES.wayfindingLinkRevokePattern, async (request): Promise<WayfindingLinkDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    // The route takes no fields; a request with no body at all is the same request.
    parseInput(WayfindingLinkRevokeRequestSchema, request.body ?? {}, 'request');
    return changeAsOperator(ctx, request, async (tx) => {
      const revoked = await tx.query<{ map_id: string }>(
        `UPDATE wayfinding_link l SET revoked_at = now(), revoked_by = $2
         WHERE l.id = $1 AND l.org_id = app_org_id() AND l.revoked_at IS NULL
           AND EXISTS (SELECT 1 FROM wayfinding_map m
                       WHERE m.id = l.map_id AND m.org_id = l.org_id AND m.deleted_at IS NULL)
         RETURNING l.map_id`,
        [id, session.membershipId],
      );
      const mapId = found(revoked.rows[0], LINK).map_id;
      return {
        value: await loadLink(ctx, tx, id),
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'wayfinding.link_revoke',
          objectType: 'wayfinding_link',
          objectId: id,
          result: 'success',
          detail: { mapId },
        },
      };
    });
  });
}

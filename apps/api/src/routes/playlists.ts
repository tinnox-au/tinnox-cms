/**
 * Playlists (one level, ordered) and publishing (D12).
 *
 * A playlist is an editable draft. Publishing copies everything a player needs
 * into an immutable `publication` row, so later edits to the playlist or the
 * display never change what was published.
 *
 * A deleted playlist keeps its row (`deleted_at`), because its publications
 * refer to it for good, but nothing else: its items are removed with it, so it
 * no longer uses any media, and every query below leaves deleted rows out.
 */
import {
  IdParamSchema,
  ManifestSchema,
  PLAYLIST_ITEM_KINDS,
  PLAYLIST_PREVIEW_COUNT,
  PlaylistCreateSchema,
  PlaylistReplaceSchema,
  PublishRequestSchema,
  ROUTES,
  duplicatePlaylistName,
  type AppDto,
  type FitMode,
  type PlaylistDto,
  type PlaylistItemDto,
  type PlaylistItemKind,
  type PlaylistDuplicateResponse,
  type PlaylistListResponse,
  type PublishResponse,
  type Transition,
  type WayfindingAppDto,
  type WebPageDto,
} from '@tinnox/contracts';
import { readOrg, unaudited, type Change, type OrgReadTx } from '@tinnox/db';
import {
  draftMediaId,
  isAppDraftItem,
  isDirectoryRecord,
  isDocumentDraftItem,
  isWayfindingAppRecord,
  isWebPageRecord,
  validatePlaylist,
  type PublishIssue,
} from '@tinnox/domain';
import type { FastifyInstance } from 'fastify';
import { APP_COLUMNS, directoriesOff, toAppDto, type AppRow } from '../app-rows.ts';
import { changeAsOperator, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import { perMinute, type AppContext } from '../context.ts';
import { accept, bigintToNumber, iso, refuse, type Decision } from '../db-helpers.ts';
import { lockAtVersion } from '../document-version.ts';
import { found, HttpError, notFound, parseInput } from '../errors.ts';
import { MEDIA_COLUMNS, toMediaDto, type MediaRow } from '../media/rows.ts';
import {
  IS_BUILT_IN_APP,
  IS_WEB_PAGE,
  toWebPageDto,
  WEB_PAGE_COLUMNS,
  webPagesOff,
  webPagesSwitchedOn,
  type WebPageRow,
} from '../web-page-rows.ts';
import {
  IS_TOUCH_MAP,
  IS_WAYFINDING_APP,
  toWayfindingAppDto,
  WAYFINDING_APP_COLUMNS,
  type WayfindingAppRow,
} from '../wayfinding-app-rows.ts';
import { wayfindingSwitchedOn } from '../wayfinding-switch.ts';
import {
  auditRejectedPublication,
  changeOncePerKey,
  createPublication,
  draftItemOf,
  idempotencyKeyOf,
  issueDetails,
  itemRefs,
  loadAppRecords,
  loadMediaRecords,
  loadPlaylistDrafts,
  lockDisplayForPublish,
  planDraft,
  publicationRejected,
  readLicenceIssuesFor,
  webPagesEnabledFor,
  type PublicationRow,
} from '../publishing.ts';

/** A file or an app of a playlist being saved was deleted between the check and the write. */
const itemDeletedMeanwhile = (): HttpError =>
  new HttpError(
    'conflict',
    'A file or app in this playlist was deleted meanwhile. Reload and try again.',
  );
const ITEM_GONE = {
  playlist_item_media_id_org_id_fkey: itemDeletedMeanwhile,
  playlist_item_app_fk: itemDeletedMeanwhile,
} as const satisfies ConstraintAnswers;

/** A playlist save that adds a web page while web pages are switched off (CMS-18 section 4.2). */
const WEB_ITEMS_REFUSED =
  'Web pages are not switched on for this organisation, so a web page cannot be added to a playlist. Ask TINNOX to turn them on.';
const WEB_ITEM_REFUSED =
  'This web page cannot be added: web pages are not switched on for this organisation.';
const MAX_WEB_ITEM_DETAILS = 50;
/** The same refusal for maps while wayfinding is switched off (W16). */
const MAP_ITEMS_REFUSED =
  'Wayfinding is not switched on for this organisation, so no Wayfinding app can be added to a playlist. Ask TINNOX to turn it on.';
const MAP_ITEM_REFUSED = 'This item is a Wayfinding app, and wayfinding is not switched on.';
/** A playlist save that adds a directory while DIRECTORY_APPS_ENABLED is off (CMS-142). */
const DIRECTORY_ITEMS_REFUSED =
  'Directories are not switched on yet, so a directory cannot be added to a playlist: screens cannot show one until their player is updated.';
const DIRECTORY_ITEM_REFUSED =
  'This directory cannot be added: directories are not switched on yet.';

/**
 * A publish: a file of the playlist, or the playlist the display is given, went away between
 * the plan and the write. A concurrent request with the same key that won is answered by
 * `changeOncePerKey`, which runs the publish again and returns the winner's publication.
 */
const publishChangedMeanwhile = (): HttpError =>
  new HttpError(
    'conflict',
    'A file, app or screen used by this playlist changed meanwhile. Try again.',
  );
const PUBLISH_RACES = {
  publication_asset_media_id_org_id_fkey: publishChangedMeanwhile,
  display_assigned_playlist_fk: publishChangedMeanwhile,
} as const satisfies ConstraintAnswers;

interface PlaylistRow {
  id: string;
  name: string;
  description: string | null;
  created_at: Date;
  updated_at: Date;
}

interface SummaryRow extends PlaylistRow {
  item_count: string;
  total_duration_ms: string;
  has_image: boolean;
  has_video: boolean;
  has_document: boolean;
  has_app: boolean;
  has_web: boolean;
  has_wayfinding: boolean;
  has_touch_map: boolean;
  preview_media_ids: string[];
  preview_fit: FitMode | null;
  assigned_display_count: string;
  indirect_display_count: string;
}

/** The media columns are all null on an app item (`app_id` set): read them only for media. */
interface ItemRow {
  item_id: string;
  position: number;
  media_id: string;
  app_id: string | null;
  item_duration_ms: number | null;
  fit: FitMode | null;
  page_exceptions: unknown;
}

async function loadPlaylistDto(tx: OrgReadTx, id: string): Promise<PlaylistDto | null> {
  const playlist = await tx.query<PlaylistRow & { transition: Transition; shuffle: boolean }>(
    `SELECT id, name, description, transition, shuffle, created_at, updated_at FROM playlist
     WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
    [id],
  );
  const row = playlist.rows[0];
  if (row === undefined) return null;
  const items = await tx.query<ItemRow & MediaRow>(
    `SELECT i.id AS item_id, i.position, i.media_id, i.app_id,
            i.duration_ms AS item_duration_ms, i.fit, i.page_exceptions, ${MEDIA_COLUMNS}
     FROM playlist_item i
     LEFT JOIN media m ON m.id = i.media_id AND m.org_id = i.org_id
     WHERE i.playlist_id = $1 AND i.org_id = app_org_id()
     ORDER BY i.position`,
    [id],
  );
  // A second query rather than a second join: APP_COLUMNS and MEDIA_COLUMNS share column names.
  const appIds = items.rows.flatMap((item) => (item.app_id === null ? [] : [item.app_id]));
  const apps = new Map<string, AppDto>();
  // A web page (CMS-18) is an app row of its own type and its own DTO: read apart from the
  // built-in apps, whose content schema does not know it.
  const webPages = new Map<string, WebPageDto>();
  const wayfindingApps = new Map<string, WayfindingAppDto>();
  if (appIds.length > 0) {
    const ids = [...new Set(appIds)];
    const appRows = await tx.query<AppRow>(
      `SELECT ${APP_COLUMNS} FROM app a
       WHERE a.org_id = app_org_id() AND a.id = ANY($1::uuid[]) AND ${IS_BUILT_IN_APP}`,
      [ids],
    );
    for (const app of appRows.rows) apps.set(app.id, toAppDto(app));
    const webRows = await tx.query<WebPageRow>(
      `SELECT ${WEB_PAGE_COLUMNS} FROM app a
       WHERE a.org_id = app_org_id() AND a.id = ANY($1::uuid[]) AND ${IS_WEB_PAGE}`,
      [ids],
    );
    for (const row of webRows.rows) webPages.set(row.id, toWebPageDto(row));
    // A Wayfinding app (CMS-117) too: its own type and its own DTO.
    const mapRows = await tx.query<WayfindingAppRow>(
      `SELECT ${WAYFINDING_APP_COLUMNS} FROM app a
       WHERE a.org_id = app_org_id() AND a.id = ANY($1::uuid[]) AND ${IS_WAYFINDING_APP}`,
      [ids],
    );
    for (const row of mapRows.rows) wayfindingApps.set(row.id, toWayfindingAppDto(row));
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    items: items.rows.map((item): PlaylistItemDto => {
      if (item.app_id === null) {
        // Read as publishing reads it: a document item is the one with page exceptions.
        const draft = draftItemOf({
          media_id: item.media_id,
          app_id: null,
          duration_ms: item.item_duration_ms,
          fit: item.fit,
          page_exceptions: item.page_exceptions,
        });
        if (isDocumentDraftItem(draft)) {
          return {
            id: item.item_id,
            position: item.position,
            documentId: draft.documentId,
            pageDurationMs: draft.pageDurationMs,
            fit: draft.fit,
            pageExceptions: [...draft.pageExceptions],
            media: toMediaDto(item),
          };
        }
        return {
          id: item.item_id,
          position: item.position,
          mediaId: item.media_id,
          durationMs: item.item_duration_ms,
          fit: item.fit,
          media: toMediaDto(item),
        };
      }
      const webPage = webPages.get(item.app_id);
      if (webPage !== undefined) {
        return {
          id: item.item_id,
          position: item.position,
          appId: item.app_id,
          durationMs: item.item_duration_ms ?? 0,
          webPage,
        };
      }
      const wayfindingApp = wayfindingApps.get(item.app_id);
      if (wayfindingApp !== undefined) {
        return {
          id: item.item_id,
          position: item.position,
          appId: item.app_id,
          durationMs: item.item_duration_ms ?? 0,
          wayfindingApp,
        };
      }
      const app = apps.get(item.app_id);
      // The foreign key keeps the app while an item refers to it (migration 0007).
      if (app === undefined) throw new Error('playlist item refers to a missing app');
      return {
        id: item.item_id,
        position: item.position,
        appId: item.app_id,
        durationMs: item.item_duration_ms ?? 0,
        app,
      };
    }),
    transition: row.transition,
    shuffle: row.shuffle,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** What one attempt to publish answers: the publication, and whether this request made it. */
interface PublishOutcome {
  readonly response: PublishResponse;
  readonly created: boolean;
}

function toPublishResponse(row: PublicationRow, replayed: boolean): PublishResponse {
  const manifest = ManifestSchema.safeParse(row.manifest);
  if (!manifest.success) throw new Error('stored manifest failed schema validation');
  return {
    publicationId: row.id,
    displayId: row.display_id,
    playlistId: row.playlist_id,
    createdAt: iso(row.created_at),
    replayed,
    manifest: manifest.data,
  };
}

/**
 * One pass through a document item (`i`, of document `m`) in milliseconds, as `documentPagePlan`
 * reckons it and the editor shows it: every page at the item's time per page, except the pages
 * its exceptions name, at their own time (0 skips one). Zero while the document has no page
 * count, when an exception is past its last page (the item cannot be published then), and when
 * a stored exception is not the contract's shape, which only a write outside the API could make
 * (`draftItemOf` refuses that item at publish): the list never fails on one row. Each cast is
 * behind a CASE on the value's JSON type, so it runs only on a number. Summed as numeric: 200
 * pages at 24 hours is past an integer.
 */
const DOCUMENT_ITEM_LENGTH_SQL = `CASE
  WHEN m.page_count IS NULL OR i.page_exceptions IS NULL OR i.duration_ms IS NULL
    OR jsonb_typeof(i.page_exceptions) IS DISTINCT FROM 'array' THEN 0
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(i.page_exceptions) e
               WHERE CASE WHEN jsonb_typeof(e->'page') = 'number'
                           AND jsonb_typeof(e->'durationMs') = 'number'
                          THEN (e->>'page')::numeric > m.page_count
                          ELSE true END) THEN 0
  ELSE (m.page_count::numeric * i.duration_ms
        + COALESCE((SELECT sum((e->>'durationMs')::numeric - i.duration_ms)
                    FROM jsonb_array_elements(i.page_exceptions) e), 0))::bigint
  END`;

export function registerPlaylistRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const limits = config.limits;

  /**
   * One row per live playlist. The loop length adds each image's, app's and web page's time
   * on screen, each video's own length, and each page a document item plays at its time
   * (`DOCUMENT_ITEM_LENGTH_SQL`); an item with no length yet counts as zero.
   *
   * The screens of a playlist are those that have it assigned and those whose schedule or layout
   * plays it. `plays` holds each playlist of a schedule or a layout once, and a display has one of
   * the three assigned (`display_one_assignment`), so no display counts twice. It reaches events
   * and zones through their schedule or layout: neither has an index on `org_id`, and by that alone
   * PostgreSQL reads the rows of every organisation.
   */
  app.get(ROUTES.playlists, async (request): Promise<PlaylistListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<SummaryRow>(
        `WITH plays AS (
           SELECT s.org_id, s.id AS content_id, s.default_playlist_id AS playlist_id
           FROM schedule s WHERE s.org_id = app_org_id()
           UNION
           SELECT s.org_id, s.id, e.playlist_id
           FROM schedule s
           JOIN schedule_event e ON e.schedule_id = s.id AND e.org_id = s.org_id
           WHERE s.org_id = app_org_id() AND e.playlist_id IS NOT NULL
           UNION
           SELECT s.org_id, s.id, z.playlist_id
           FROM schedule s
           JOIN schedule_event e ON e.schedule_id = s.id AND e.org_id = s.org_id
           JOIN layout l ON l.id = e.layout_id AND l.org_id = e.org_id
           JOIN layout_zone z ON z.layout_id = l.id AND z.org_id = l.org_id
           WHERE s.org_id = app_org_id()
           UNION
           SELECT l.org_id, l.id, z.playlist_id
           FROM layout l
           JOIN layout_zone z ON z.layout_id = l.id AND z.org_id = l.org_id
           WHERE l.org_id = app_org_id()
         )
         SELECT p.id, p.name, p.description, p.created_at, p.updated_at,
                COALESCE(s.item_count, 0) AS item_count,
                COALESCE(s.total_duration_ms, 0) AS total_duration_ms,
                COALESCE(s.has_image, false) AS has_image,
                COALESCE(s.has_video, false) AS has_video,
                COALESCE(s.has_document, false) AS has_document,
                COALESCE(s.has_app, false) AS has_app,
                COALESCE(s.has_web, false) AS has_web,
                COALESCE(s.has_wayfinding, false) AS has_wayfinding,
                COALESCE(s.has_touch_map, false) AS has_touch_map,
                ARRAY(SELECT f.media_id
                      FROM (SELECT i.media_id, min(i.position) AS first_position
                            FROM playlist_item i
                            WHERE i.playlist_id = p.id AND i.org_id = p.org_id
                              AND i.media_id IS NOT NULL
                            GROUP BY i.media_id) f
                      ORDER BY f.first_position
                      LIMIT $1)::text[] AS preview_media_ids,
                (SELECT i.fit FROM playlist_item i
                 WHERE i.playlist_id = p.id AND i.org_id = p.org_id AND i.media_id IS NOT NULL
                 ORDER BY i.position
                 LIMIT 1) AS preview_fit,
                (SELECT count(*) FROM display d
                 WHERE d.assigned_playlist_id = p.id AND d.org_id = p.org_id)
                  AS assigned_display_count,
                COALESCE(u.display_count, 0) AS indirect_display_count
         FROM playlist p
         LEFT JOIN LATERAL (
           SELECT count(*) AS item_count,
                  sum(CASE WHEN i.app_id IS NOT NULL THEN i.duration_ms
                           WHEN m.kind = 'image' THEN COALESCE(i.duration_ms, 0)
                           WHEN m.kind = 'document' THEN ${DOCUMENT_ITEM_LENGTH_SQL}
                           ELSE COALESCE(m.duration_ms, 0) END) AS total_duration_ms,
                  bool_or(m.kind = 'image') AS has_image,
                  bool_or(m.kind = 'video') AS has_video,
                  bool_or(m.kind = 'document') AS has_document,
                  bool_or(i.app_id IS NOT NULL AND ${IS_BUILT_IN_APP}) AS has_app,
                  bool_or(${IS_WEB_PAGE}) AS has_web,
                  bool_or(${IS_WAYFINDING_APP}) AS has_wayfinding,
                  bool_or(${IS_TOUCH_MAP}) AS has_touch_map
           FROM playlist_item i
           LEFT JOIN media m ON m.id = i.media_id AND m.org_id = i.org_id
           LEFT JOIN app a ON a.id = i.app_id AND a.org_id = i.org_id
           WHERE i.playlist_id = p.id AND i.org_id = p.org_id
         ) s ON true
         LEFT JOIN (
           SELECT plays.playlist_id, count(*) AS display_count
           FROM display d
           JOIN plays ON plays.org_id = d.org_id
             AND plays.content_id = COALESCE(d.assigned_schedule_id, d.assigned_layout_id)
           GROUP BY plays.playlist_id
         ) u ON u.playlist_id = p.id
         WHERE p.org_id = app_org_id() AND p.deleted_at IS NULL
         ORDER BY p.created_at, p.id`,
        [PLAYLIST_PREVIEW_COUNT],
      );
      return {
        items: rows.map((r) => {
          const present: Record<PlaylistItemKind, boolean> = {
            image: r.has_image,
            video: r.has_video,
            document: r.has_document,
            app: r.has_app,
            web: r.has_web,
            wayfinding: r.has_wayfinding,
          };
          return {
            id: r.id,
            name: r.name,
            description: r.description,
            itemCount: bigintToNumber(r.item_count),
            totalDurationMs: bigintToNumber(r.total_duration_ms),
            kinds: PLAYLIST_ITEM_KINDS.filter((kind) => present[kind]),
            ...(r.has_touch_map ? { holdsTouchMap: true as const } : {}),
            previewMediaIds: r.preview_media_ids,
            previewFit: r.preview_fit,
            assignedDisplayCount: bigintToNumber(r.assigned_display_count),
            displayCount:
              bigintToNumber(r.assigned_display_count) + bigintToNumber(r.indirect_display_count),
            createdAt: iso(r.created_at),
            updatedAt: iso(r.updated_at),
          };
        }),
      };
    });
  });

  app.post(ROUTES.playlists, async (request, reply): Promise<PlaylistDto> => {
    const session = operatorOf(request);
    const input = parseInput(PlaylistCreateSchema, request.body, 'playlist');
    const dto = await changeAsOperator(ctx, request, async (tx) => {
      const inserted = await tx.query<{ id: string }>(
        'INSERT INTO playlist (org_id, name) VALUES (app_org_id(), $1) RETURNING id',
        [input.name],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) throw new Error('playlist insert returned no row');
      const created = await loadPlaylistDto(tx, id);
      if (created === null) throw new Error('created playlist is not visible');
      return {
        value: created,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'playlist.create',
          objectType: 'playlist',
          objectId: id,
          result: 'success',
          detail: null,
        },
      };
    });
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.playlistPattern, async (request): Promise<PlaylistDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const dto = found(await loadPlaylistDto(tx, id), 'The playlist');
      return dto;
    });
  });

  // Replaces the name and the whole ordered item list in one transaction, from the version the
  // request names (D24): another stored version answers 409 stale. The description, transition
  // and shuffle are replaced only when the request carries them (a null description clears it).
  app.put(ROUTES.playlistPattern, async (request): Promise<PlaylistDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const input = parseInput(PlaylistReplaceSchema, request.body, 'playlist');
    const items = input.items;
    return changeAsOperator(
      ctx,
      request,
      async (tx) => {
        // Held until commit, before anything is checked or written: a second save waits here.
        if (!(await lockAtVersion(tx, 'playlist', id, input.expectedUpdatedAt))) {
          throw notFound('The playlist');
        }
        const stored = await tx.query<{ shuffle: boolean }>(
          'SELECT shuffle FROM playlist WHERE id = $1 AND org_id = app_org_id()',
          [id],
        );
        const wasShuffled = stored.rows[0]?.shuffle ?? false;

        const refs = itemRefs(items);
        const mediaById = await loadMediaRecords(tx, refs.mediaIds, true);
        const appsById = await loadAppRecords(ctx, tx, refs.appIds, true);
        // A playlist that plays in random order holds no document (CMS-17 section 6).
        const issues = validatePlaylist(items, mediaById, appsById, limits, {
          mode: 'draft',
          shuffle: input.shuffle ?? wasShuffled,
          shuffleTurnedOn: input.shuffle === true && !wasShuffled,
        });
        if (issues.length > 0) {
          throw new HttpError('validation_failed', 'The playlist has items that cannot be saved.', {
            details: issueDetails(issues),
          });
        }
        // The two switches (CMS-18 section 4.2): with either off, a save may hold each web page
        // at most as often as the stored playlist does, so one already there can be kept, moved,
        // retimed or removed, and none can be added. Read only when the save names a web page.
        const webIds = new Set(
          [...appsById.values()].filter(isWebPageRecord).map((record) => record.id),
        );
        if (webIds.size > 0 && !(await webPagesSwitchedOn(ctx, tx))) {
          const held = await tx.query<{ app_id: string; n: string }>(
            `SELECT i.app_id, count(*) AS n FROM playlist_item i
             JOIN app a ON a.id = i.app_id AND a.org_id = i.org_id
             WHERE i.playlist_id = $1 AND i.org_id = app_org_id() AND ${IS_WEB_PAGE}
             GROUP BY i.app_id`,
            [id],
          );
          const allowance = new Map(held.rows.map((row) => [row.app_id, bigintToNumber(row.n)]));
          const added: { path: string; message: string }[] = [];
          items.forEach((item, index) => {
            if (!isAppDraftItem(item) || !webIds.has(item.appId)) return;
            const left = allowance.get(item.appId) ?? 0;
            if (left > 0) allowance.set(item.appId, left - 1);
            else added.push({ path: `items[${index}]`, message: WEB_ITEM_REFUSED });
          });
          if (added.length > 0) {
            throw new HttpError('validation_failed', WEB_ITEMS_REFUSED, {
              details: added.slice(0, MAX_WEB_ITEM_DETAILS),
            });
          }
        }
        // The same for maps while wayfinding is switched off (W16): one already there can be
        // kept, moved, retimed or removed, and none can be added. Read only when the save names
        // a Wayfinding app.
        const mapIds = new Set(
          [...appsById.values()].filter(isWayfindingAppRecord).map((record) => record.id),
        );
        if (mapIds.size > 0 && !(await wayfindingSwitchedOn(tx))) {
          const held = await tx.query<{ app_id: string; n: string }>(
            `SELECT i.app_id, count(*) AS n FROM playlist_item i
             JOIN app a ON a.id = i.app_id AND a.org_id = i.org_id
             WHERE i.playlist_id = $1 AND i.org_id = app_org_id() AND ${IS_WAYFINDING_APP}
             GROUP BY i.app_id`,
            [id],
          );
          const allowance = new Map(held.rows.map((row) => [row.app_id, bigintToNumber(row.n)]));
          const added: { path: string; message: string }[] = [];
          items.forEach((item, index) => {
            if (!isAppDraftItem(item) || !mapIds.has(item.appId)) return;
            const left = allowance.get(item.appId) ?? 0;
            if (left > 0) allowance.set(item.appId, left - 1);
            else added.push({ path: `items[${index}]`, message: MAP_ITEM_REFUSED });
          });
          if (added.length > 0) {
            throw new HttpError('validation_failed', MAP_ITEMS_REFUSED, {
              details: added.slice(0, MAX_WEB_ITEM_DETAILS),
            });
          }
        }
        // The directory switch (CMS-142), by the same rule: with it off, a save may hold each
        // directory at most as often as the stored playlist does, and none can be added.
        const directoryIds = [...appsById.values()].filter(isDirectoryRecord).map((r) => r.id);
        if (directoryIds.length > 0 && !ctx.config.directoryAppsEnabled) {
          const held = await tx.query<{ app_id: string; n: string }>(
            `SELECT app_id, count(*) AS n FROM playlist_item
             WHERE playlist_id = $1 AND org_id = app_org_id() AND app_id = ANY($2::uuid[])
             GROUP BY app_id`,
            [id, directoryIds],
          );
          const allowance = new Map(held.rows.map((row) => [row.app_id, bigintToNumber(row.n)]));
          const added: { path: string; message: string }[] = [];
          items.forEach((item, index) => {
            if (!isAppDraftItem(item) || !directoryIds.includes(item.appId)) return;
            const left = allowance.get(item.appId) ?? 0;
            if (left > 0) allowance.set(item.appId, left - 1);
            else added.push({ path: `items[${index}]`, message: DIRECTORY_ITEM_REFUSED });
          });
          if (added.length > 0) {
            throw new HttpError('validation_failed', DIRECTORY_ITEMS_REFUSED, {
              details: added.slice(0, MAX_WEB_ITEM_DETAILS),
            });
          }
        }

        await tx.query(
          'DELETE FROM playlist_item WHERE playlist_id = $1 AND org_id = app_org_id()',
          [id],
        );
        if (items.length > 0) {
          // A document item (CMS-17): its document in media_id, its time per page in
          // duration_ms, its fit in fit, and its exceptions in page_exceptions, which marks it
          // (`draftItemOf`, ../publishing.ts).
          await tx.query(
            `INSERT INTO playlist_item
               (org_id, playlist_id, position, media_id, app_id, duration_ms, fit, page_exceptions)
             SELECT app_org_id(), $1, (t.ordinal - 1)::int, t.media_id, t.app_id, t.duration_ms,
                    t.fit, t.page_exceptions::jsonb
             FROM unnest($2::uuid[], $3::uuid[], $4::int[], $5::text[], $6::text[])
                  WITH ORDINALITY AS t(media_id, app_id, duration_ms, fit, page_exceptions, ordinal)`,
            [
              id,
              items.map(draftMediaId),
              items.map((item) => (isAppDraftItem(item) ? item.appId : null)),
              items.map((item) =>
                isDocumentDraftItem(item) ? item.pageDurationMs : item.durationMs,
              ),
              items.map((item) => (isAppDraftItem(item) ? null : item.fit)),
              items.map((item) =>
                isDocumentDraftItem(item) ? JSON.stringify(item.pageExceptions) : null,
              ),
            ],
          );
        }
        // Always touches the row, so updated_at reflects item changes too.
        await tx.query(
          `UPDATE playlist
           SET name = $2, description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
               transition = COALESCE($5::text, transition), shuffle = COALESCE($6::boolean, shuffle)
           WHERE id = $1 AND org_id = app_org_id()`,
          [
            id,
            input.name,
            input.description !== undefined,
            input.description ?? null,
            input.transition ?? null,
            input.shuffle ?? null,
          ],
        );
        const dto = await loadPlaylistDto(tx, id);
        if (dto === null) throw new Error('updated playlist is not visible');
        return {
          value: dto,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'playlist.update',
            objectType: 'playlist',
            objectId: id,
            result: 'success',
            // An option left out is undefined and so absent from the stored JSON.
            detail: {
              itemCount: input.items.length,
              transition: input.transition,
              shuffle: input.shuffle,
            },
          },
        };
      },
      { constraints: ITEM_GONE },
    );
  });

  /**
   * Copies a playlist: its description, playback options and every item, under the name "Copy of X".
   * The copy is assigned to no display.
   */
  app.post(
    ROUTES.playlistDuplicatePattern,
    async (request, reply): Promise<PlaylistDuplicateResponse> => {
      const session = operatorOf(request);
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      const dto = await changeAsOperator(ctx, request, async (tx) => {
        // Held until commit, so the items copied below are the items of one moment.
        const source = await tx.query<{
          name: string;
          description: string | null;
          transition: Transition;
          shuffle: boolean;
        }>(
          `SELECT name, description, transition, shuffle FROM playlist
           WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR SHARE`,
          [id],
        );
        const original = found(source.rows[0], 'The playlist');
        // A copy puts every item of the source into a new playlist: with web pages switched off
        // that would add web pages (CMS-18 section 4.2). After the lookup, so another
        // organisation's id and an unknown one are both 404 before this is judged.
        const holdsWebPage = await tx.query(
          `SELECT 1 FROM playlist_item i
           JOIN app a ON a.id = i.app_id AND a.org_id = i.org_id
           WHERE i.playlist_id = $1 AND i.org_id = app_org_id() AND ${IS_WEB_PAGE} LIMIT 1`,
          [id],
        );
        if (holdsWebPage.rows.length > 0 && !(await webPagesSwitchedOn(ctx, tx))) {
          throw webPagesOff(
            'This playlist holds a web page, and web pages are not switched on for this organisation, so it cannot be copied. Ask TINNOX to turn them on.',
          );
        }
        // The same for a map while wayfinding is switched off (W16).
        const holdsMap = await tx.query(
          `SELECT 1 FROM playlist_item i
           JOIN app a ON a.id = i.app_id AND a.org_id = i.org_id
           WHERE i.playlist_id = $1 AND i.org_id = app_org_id() AND ${IS_WAYFINDING_APP} LIMIT 1`,
          [id],
        );
        if (holdsMap.rows.length > 0 && !(await wayfindingSwitchedOn(tx))) {
          throw new HttpError(
            'conflict',
            'This playlist holds a Wayfinding app, and wayfinding is not switched on for this organisation, so it cannot be copied. Ask TINNOX to turn it on.',
          );
        }
        // A copy would add directories while their switch is off (CMS-142); also after the lookup.
        if (!ctx.config.directoryAppsEnabled) {
          const holdsDirectory = await tx.query(
            `SELECT 1 FROM playlist_item i
             JOIN app a ON a.id = i.app_id AND a.org_id = i.org_id
             WHERE i.playlist_id = $1 AND i.org_id = app_org_id() AND a.type = 'directory' LIMIT 1`,
            [id],
          );
          if (holdsDirectory.rows.length > 0) {
            throw directoriesOff(
              'This playlist holds a directory, and directories are not switched on yet, so it cannot be copied.',
            );
          }
        }
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO playlist (org_id, name, description, transition, shuffle)
           VALUES (app_org_id(), $1, $2, $3, $4)
           RETURNING id`,
          [
            duplicatePlaylistName(original.name),
            original.description,
            original.transition,
            original.shuffle,
          ],
        );
        const copyId = inserted.rows[0]?.id;
        if (copyId === undefined) throw new Error('playlist insert returned no row');
        const copied = await tx.query(
          `INSERT INTO playlist_item
             (org_id, playlist_id, position, media_id, app_id, duration_ms, fit, page_exceptions)
           SELECT app_org_id(), $2, i.position, i.media_id, i.app_id, i.duration_ms, i.fit,
                  i.page_exceptions
           FROM playlist_item i
           WHERE i.playlist_id = $1 AND i.org_id = app_org_id()`,
          [id, copyId],
        );
        const created = await loadPlaylistDto(tx, copyId);
        if (created === null) throw new Error('duplicated playlist is not visible');
        return {
          value: created,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'playlist.create',
            objectType: 'playlist',
            objectId: copyId,
            result: 'success',
            detail: { duplicatedFrom: id.toLowerCase(), itemCount: copied.rowCount ?? 0 },
          },
        };
      });
      void reply.code(201);
      return dto;
    },
  );

  /**
   * Deletes a playlist. Refused while a display has it assigned: the operator
   * assigns something else first, so no display is left pointing at nothing by
   * accident. Refused while a schedule uses it, as its default or in an event,
   * or a layout uses it in a zone, for the same reason. Otherwise the row is kept
   * but hidden (`deleted_at`), because its publications refer to it for good, and
   * its items are removed, so the media it used is free to be deleted. What
   * displays are playing is not affected: a publication is a snapshot.
   */
  app.delete(ROUTES.playlistPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const inUse = (message: string, details?: { path: string; message: string }[]): HttpError =>
      new HttpError('playlist_in_use', message, details === undefined ? {} : { details });
    await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query(
          `SELECT 1 FROM playlist
           WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR UPDATE`,
          [id],
        );
        if (locked.rowCount !== 1) throw notFound('The playlist');
        const assigned = await tx.query<{ name: string }>(
          `SELECT d.name FROM display d
           WHERE d.assigned_playlist_id = $1 AND d.org_id = app_org_id()
           ORDER BY lower(d.name), d.id LIMIT 5`,
          [id],
        );
        if (assigned.rows.length > 0) {
          throw inUse(
            'This playlist is assigned to a screen. Assign other content to the screen first.',
            assigned.rows.map((r) => ({ path: 'display', message: r.name })),
          );
        }
        const scheduled = await tx.query<{ name: string }>(
          `SELECT s.name FROM schedule s
           WHERE s.org_id = app_org_id()
             AND (s.default_playlist_id = $1
                  OR EXISTS (SELECT 1 FROM schedule_event e
                             WHERE e.schedule_id = s.id AND e.org_id = s.org_id
                               AND e.playlist_id = $1))
           ORDER BY lower(s.name), s.id LIMIT 5`,
          [id],
        );
        if (scheduled.rows.length > 0) {
          throw inUse(
            'This playlist is used by a schedule. Choose another playlist in the schedule first.',
            scheduled.rows.map((r) => ({ path: 'schedule', message: r.name })),
          );
        }
        const zoned = await tx.query<{ name: string }>(
          `SELECT l.name FROM layout l
           WHERE l.org_id = app_org_id()
             AND EXISTS (SELECT 1 FROM layout_zone z
                         WHERE z.layout_id = l.id AND z.org_id = l.org_id AND z.playlist_id = $1)
           ORDER BY lower(l.name), l.id LIMIT 5`,
          [id],
        );
        if (zoned.rows.length > 0) {
          throw inUse(
            'This playlist is used by a layout. Choose another playlist in the layout first.',
            zoned.rows.map((r) => ({ path: 'layout', message: r.name })),
          );
        }
        const removed = await tx.query(
          'DELETE FROM playlist_item WHERE playlist_id = $1 AND org_id = app_org_id()',
          [id],
        );
        await tx.query(
          'UPDATE playlist SET deleted_at = now() WHERE id = $1 AND org_id = app_org_id()',
          [id],
        );
        return {
          value: undefined,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'playlist.delete',
            objectType: 'playlist',
            objectId: id,
            result: 'success',
            detail: { itemCount: removed.rowCount ?? 0 },
          },
        };
      },
      {
        // A display was given this playlist, or a schedule or a layout took it, between
        // the checks above and the delete; the database guard refuses.
        constraints: {
          playlist_delete_guard: () =>
            inUse(
              'This playlist has just been assigned to a screen or added to a schedule or a layout. Try again.',
            ),
        },
      },
    );
    return reply.code(204).send();
  });

  /**
   * Publish. Idempotency: the key is unique per display. Concurrent requests with
   * the same key are serialised by a transaction-level advisory lock, so exactly
   * one creates the publication and the others return it with `replayed: true`
   * (`changeOncePerKey`, ../publishing.ts).
   *
   * Publishing a playlist to a display also assigns it to that display, in the
   * same transaction (decision P2-05), so "assigned" never lags behind what an
   * operator last published there. A schedule or a layout the display had assigned
   * is taken off it: a display has one of a playlist, a schedule or a layout.
   *
   * While the organisation is in try-out or its licences have ended (licence spec 6.3), a new
   * publish is rejected (422 publication_rejected, the one issue `licence_required`) after the
   * screen and the playlist were found, so another organisation's id still answers the 404 of an
   * unknown one; a repeat of a publication already made under the key is replayed as before. A
   * publish to a parked screen is rejected the same way with the one issue `screen_parked`
   * (docs/licence-parked-screens-design.md section 3.3), and nothing is assigned.
   */
  app.post(
    ROUTES.playlistPublishPattern,
    { config: { rateLimit: perMinute(ctx, 60) } },
    async (request, reply): Promise<PublishResponse> => {
      const session = operatorOf(request);
      const params = parseInput(IdParamSchema, request.params, 'address');
      const body = parseInput(PublishRequestSchema, request.body, 'publish request');
      const key = idempotencyKeyOf(request, 'publish');
      // Identifiers compare without regard to letter case; the database returns lower case.
      const playlistId = params.id.toLowerCase();
      const displayId = body.displayId.toLowerCase();

      // A refusal is a decision, not a throw: a rejected publication is an attempt, so its audit
      // row commits with the decision (D3), and the refusal is thrown once the transaction has
      // committed.
      const rejected = (issues: readonly PublishIssue[]): Change<Decision<never>> => ({
        value: refuse(publicationRejected(issues)),
        audit: auditRejectedPublication({
          membershipId: session.membershipId,
          playlistId,
          scheduleId: null,
          layoutId: null,
          displayId,
          issues,
          via: 'publish',
        }),
      });
      const decision = await changeOncePerKey<Decision<PublishOutcome>>(ctx, request, {
        displayId,
        key,
        constraints: PUBLISH_RACES,
        replay: (previous) => {
          // A push of a schedule or a layout records its default or main-zone playlist;
          // one that can play other playlists (a `schedule` block, or `zones`) is not
          // what publishing this playlist made.
          const container =
            typeof previous.manifest === 'object' &&
            previous.manifest !== null &&
            ('schedule' in previous.manifest || 'zones' in previous.manifest);
          if (previous.playlist_id !== playlistId || container) {
            // Refused before anything was written; no audit row, as before this move (a 409
            // business-rule refusal).
            return {
              value: refuse(
                new HttpError(
                  'idempotency_conflict',
                  'This Idempotency-Key was already used to publish a different playlist to this screen.',
                ),
              ),
              audit: unaudited('nothing_changed'),
            };
          }
          return {
            value: accept({ response: toPublishResponse(previous, true), created: false }),
            audit: unaudited('idempotent_replay'),
          };
        },
        publish: async (tx) => {
          const display = found(await lockDisplayForPublish(tx, displayId), 'The screen');
          const playlist = found(
            (await loadPlaylistDrafts(tx, [playlistId], true)).get(playlistId),
            'The playlist',
          );
          // Once both were found (404 first), and before the content is judged.
          const refusedByLicence = await readLicenceIssuesFor(tx, ctx, displayId, 'playlist');
          if (refusedByLicence.length > 0) {
            return rejected(refusedByLicence);
          }
          const refs = itemRefs(playlist.items);
          const mediaById = await loadMediaRecords(tx, refs.mediaIds, true);
          const appsById = await loadAppRecords(ctx, tx, refs.appIds, true);

          const plan = planDraft(
            ctx,
            display,
            playlist,
            mediaById,
            appsById,
            await webPagesEnabledFor(ctx, tx, appsById),
          );
          if (!plan.ok) {
            return rejected(plan.issues);
          }

          const made = await createPublication(tx, ctx, {
            display,
            playlistId,
            scheduleId: null,
            layoutId: null,
            draft: plan.draft,
            idempotencyKey: key,
            membershipId: session.membershipId,
            via: 'publish',
          });
          if (!made.value.ok) {
            return { value: refuse(publicationRejected(made.value.issues)), audit: made.audit };
          }
          // With a schedule or a layout assigned the playlist column is null, so the row matches.
          await tx.query(
            `UPDATE display
             SET assigned_playlist_id = $2::uuid, assigned_schedule_id = NULL,
                 assigned_layout_id = NULL
             WHERE id = $1 AND org_id = app_org_id()
               AND assigned_playlist_id IS DISTINCT FROM $2::uuid`,
            [displayId, playlistId],
          );
          return {
            value: accept({ response: toPublishResponse(made.value.row, false), created: true }),
            audit: made.audit,
          };
        },
      });
      if (!decision.ok) throw decision.error;
      const outcome = decision.value;
      void reply.code(outcome.created ? 201 : 200);
      return outcome.response;
    },
  );
}

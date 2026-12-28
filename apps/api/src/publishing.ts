/**
 * Publishing, shared by `POST /api/playlists/:id/publish`, the push plan
 * (`GET /api/push`), `POST /api/push` and the dashboard numbers.
 *
 * There is one way to build a publication: load the display, the playlist's
 * items and their media and apps, run `planPublication` against the display's delivery
 * route, and hand the resulting draft to `createPublication`. A display with a
 * schedule assigned (stage B, slice 3) plans every playlist of the schedule the
 * same way and joins the results (`planSchedulePublication`), and a display with a
 * layout (slice 4) plans every zone's playlist the same way (`planLayoutPublication`).
 * Deciding whether a display has changes waiting (portal v2 decision P2-05: assign,
 * then push) runs the same plan and compares its draft with the manifest of the
 * display's current publication, so "what a push would do" and "what a push does"
 * cannot drift apart.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  ABSOLUTE,
  AppContentSchema,
  WAYFINDING_APP_TYPE,
  WEB_APP_TYPE,
  DocumentPageExceptionsSchema,
  HEADERS,
  IdempotencyKeySchema,
  MANIFEST_SCHEMA_VERSION_V8,
  MANIFEST_SCHEMA_VERSION_V9,
  ManifestSchema,
  MediaMimeTypeSchema,
  WebPageSettingsSchema,
  type FitMode,
  type LayoutRef,
  type LicenceState,
  type Manifest,
  type PlaylistRef,
  type PushIssue,
  type PushState,
  type Rotation,
  type ScheduleRef,
  type Transition,
  type WorkingHours,
  isMediaItem,
  isPushPending,
  isWayfindingItem,
  isWebItem,
} from '@tinnox/contracts';
import { settle, sql, type AuditInput, type Change, type OrgReadTx, type OrgTx } from '@tinnox/db';
import {
  buildManifest,
  contentTotalMessage,
  decidePushState,
  draftMediaId,
  expandedItemCount,
  isAppDraftItem,
  isWebPageRecord,
  MAX_MANIFEST_BYTES,
  manifestBytesBound,
  manifestSizeIssues,
  planLayoutPublication,
  planPublication,
  planSchedulePublication,
  type AppRecord,
  type DocumentPageRecord,
  type DraftItem,
  type MediaRecord,
  type PlanPlaylist,
  type PlanPublicationResult,
  type PlannedPublication,
  type PublishIssue,
} from '@tinnox/domain';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import {
  changeAsOperator,
  licenceRequiredMessage,
  type ConstraintAnswers,
} from './auth/permissions.ts';
import type { AppContext } from './context.ts';
import { bigintToNumber } from './db-helpers.ts';
import { HttpError, parseInput } from './errors.ts';
import { contentRectOf } from './display-state.ts';
import { readParking, screenParkedMessage, type Parking } from './licence.ts';
import { MEDIA_WINDOW_COLUMNS } from './media/rows.ts';
import { loadWayfindingAppRecords } from './wayfinding-app-records.ts';
import { webPagesSwitchedOn } from './web-page-rows.ts';

/** The columns of `display` that planning a publication needs. */
export interface DisplayPlanRow {
  id: string;
  name: string;
  canvas_width: number;
  canvas_height: number;
  content_x: number | null;
  content_y: number | null;
  content_width: number | null;
  content_height: number | null;
  default_fit: FitMode;
  route: 'browser';
  assigned_playlist_id: string | null;
  /** A display has one of a playlist, a schedule or a layout assigned (migration 0011). */
  assigned_schedule_id: string | null;
  assigned_layout_id: string | null;
  rotation: Rotation;
  working_hours: WorkingHours | null;
  site_timezone: string;
}

/** Select list for `display d` that yields a `DisplayPlanRow`. */
export const DISPLAY_PLAN_COLUMNS = `d.id, d.name, d.canvas_width, d.canvas_height,
  d.content_x, d.content_y, d.content_width, d.content_height,
  d.default_fit, d.route, d.assigned_playlist_id, d.assigned_schedule_id, d.assigned_layout_id,
  d.rotation, d.working_hours,
  (SELECT s.timezone FROM site s WHERE s.id = d.site_id AND s.org_id = d.org_id) AS site_timezone`;

export interface PublicationRow {
  id: string;
  display_id: string;
  playlist_id: string;
  manifest: unknown;
  created_at: Date;
}

const PUBLICATION_COLUMNS = 'id, display_id, playlist_id, manifest, created_at';

/**
 * Whether a loader may be asked to lock what it reads, by the handle it is given: yes inside a
 * change (an `OrgTx`), never on the read-only handle of `readOrg` (an `OrgReadTx`), where the
 * database refuses a row lock with SQLSTATE 25006 (SCR-34). So a read handler passes `false`,
 * and `true` there does not compile.
 */
export type LockOn<T extends OrgReadTx> = T extends OrgTx ? boolean : false;

// The row lock a read takes when its caller asks for one, and the text when it asks for none.
const FOR_SHARE = sql`FOR SHARE`;
const FOR_KEY_SHARE = sql`FOR KEY SHARE`;
const NO_LOCK = sql``;

/** A live playlist as publishing sees it: its items in play order. */
export interface PlaylistDraft {
  readonly id: string;
  readonly name: string;
  readonly transition: Transition;
  readonly shuffle: boolean;
  readonly items: readonly DraftItem[];
}

/**
 * A schedule as publishing sees it: its default playlist and its events in priority order. An
 * event shows a playlist or a layout, exactly one (schedule_event_one_content).
 */
export interface ScheduleDraft {
  readonly id: string;
  readonly name: string;
  readonly defaultPlaylistId: string;
  readonly events: readonly {
    readonly playlistId: string | null;
    readonly layoutId: string | null;
    readonly days: boolean[];
    readonly start: string;
    readonly end: string;
    readonly startDate: string | null;
    readonly endDate: string | null;
  }[];
}

/** A layout as publishing sees it: its zones in position order; [0] is the main zone. */
export interface LayoutDraft {
  readonly id: string;
  readonly name: string;
  readonly zones: readonly {
    readonly playlistId: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }[];
}

/** The publication a display was last given (`display_delivery.desired_publication_id`). */
export interface CurrentPublication {
  readonly publicationId: string;
  readonly createdAt: Date;
}

/** A current publication with its stored document, while the two are being compared. */
interface LoadedPublication extends CurrentPublication {
  /** Null when it was not loaded, or when the stored document no longer parses. */
  readonly manifest: Manifest | null;
}

/** Where one display stands between its assigned content and its current publication. */
export interface DisplayAssessment {
  readonly display: DisplayPlanRow;
  /**
   * The assigned playlist, the default playlist of the assigned schedule, or the main
   * zone's playlist of the assigned layout; null exactly when `state` is `nothing_assigned`.
   */
  readonly playlist: PlaylistRef | null;
  /** The assigned schedule; null for a display with a playlist, a layout or nothing assigned. */
  readonly schedule: ScheduleRef | null;
  /** The assigned layout; null otherwise. */
  readonly layout: LayoutRef | null;
  readonly state: PushState;
  /**
   * What a push would publish now, for `never_pushed`, `changes` and `up_to_date`.
   * Always null when the caller did not ask to keep drafts (`keepDraft`).
   */
  readonly draft: PlannedPublication | null;
  /**
   * Why the content cannot be published. Non-empty exactly when `state` is `blocked`.
   * Complete when the caller keeps drafts; otherwise the first `MAX_ISSUE_DETAILS`.
   */
  readonly issues: readonly PublishIssue[];
  readonly current: CurrentPublication | null;
}

/** How many issues an answer carries for one playlist; the same ceiling as `error.details`. */
export const MAX_ISSUE_DETAILS = 100;

/**
 * Displays whose current manifests are in memory at the same time while many
 * displays are assessed. A manifest may be 1 MiB; without this bound the push
 * plan of an organisation with thousands of displays would hold all of them at once.
 */
export const MANIFEST_BATCH_SIZE = 100;

/**
 * Publish issues in the shape of `error.details` of a `publication_rejected`
 * answer and of `PushIssue`: `path` is `playlist` or `items[n]`, or the path a
 * schedule's issue carries (`default.items[n]`, `events[n].playlist`, `events[n]`, `schedule`),
 * or a layout's (`zones[n]`, `zones[n].playlist`, `zones[n].items[k]`, `layout`).
 */
export function issueDetails(issues: readonly PublishIssue[]): PushIssue[] {
  return issues.slice(0, MAX_ISSUE_DETAILS).map((issue) => ({
    path: issue.path ?? (issue.index === null ? 'playlist' : `items[${issue.index}]`),
    message: issue.message.slice(0, 500),
    code: issue.code,
  }));
}

/** The 422 answer for a playlist that cannot be published. */
export function publicationRejected(issues: readonly PublishIssue[]): HttpError {
  const first = issues[0];
  return new HttpError(
    'publication_rejected',
    issues.length === 1 && first !== undefined
      ? first.message
      : `The playlist cannot be published: ${issues.length} problems were found.`,
    { details: issueDetails(issues) },
  );
}

/** Reads and validates the `Idempotency-Key` header; `action` completes "is required to ...". */
export function idempotencyKeyOf(request: FastifyRequest, action: string): string {
  const raw = request.headers[HEADERS.idempotencyKey];
  if (typeof raw !== 'string') {
    throw new HttpError('bad_request', `The Idempotency-Key header is required to ${action}.`);
  }
  return parseInput(IdempotencyKeySchema, raw, 'Idempotency-Key header');
}

/**
 * A concurrent request with the same Idempotency-Key created the publication first (the unique
 * index `publication_idempotency` refused this one), a race the key lock should already
 * prevent. Private to `changeOncePerKey`, which maps the constraint to it and runs the keyed
 * change once more: no route can throw it, catch it or test for it.
 */
class PublishRaceLost extends Error {
  constructor() {
    super('a concurrent request with the same Idempotency-Key published first');
    this.name = 'PublishRaceLost';
  }
}

/**
 * Serialises every attempt to publish to one display under one Idempotency-Key
 * until the transaction ends, so exactly one of them creates the publication.
 */
export async function lockPublishKey(tx: OrgTx, displayId: string, key: string): Promise<void> {
  await tx.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('tinnox.publish:' || $1 || ':' || $2, 0))",
    [displayId.toLowerCase(), key],
  );
}

/** The publication already made for this display under this key, if any. */
export async function findPublicationByKey(
  tx: OrgReadTx,
  displayId: string,
  key: string,
): Promise<PublicationRow | null> {
  const { rows } = await tx.query<PublicationRow>(
    `SELECT ${PUBLICATION_COLUMNS} FROM publication
     WHERE org_id = app_org_id() AND display_id = $1 AND idempotency_key = $2`,
    [displayId, key],
  );
  return rows[0] ?? null;
}

/** A change that makes at most one publication for a display under an Idempotency-Key. */
export interface KeyedPublish<T> {
  /** The display, as the database spells its id (lower case). */
  readonly displayId: string;
  /** The request's Idempotency-Key (`idempotencyKeyOf`). */
  readonly key: string;
  /** The registered constraints the route answers. The key's own is answered here. */
  readonly constraints?: Omit<ConstraintAnswers, 'publication_idempotency'>;
  /**
   * The key already made a publication for this display: what to answer, with no statement of
   * its own. `unaudited('idempotent_replay')` when it answers as the first call did.
   */
  replay(previous: PublicationRow): Change<T>;
  /**
   * No publication exists under the key: the change, which gives `createPublication` this key
   * if it publishes.
   */
  publish(tx: OrgTx): Promise<Change<T>>;
}

/**
 * The one way to publish under an Idempotency-Key (adoption plan section 2.3, step 27), on
 * `changeAsOperator`:
 *
 *   the role check; the key lock; the publication the key already made ? replay : publish
 *
 * So a repeat of the request, by the client or here, finds what the first one made and creates
 * nothing: the lookup is the first thing every run does, under the lock, and no route writes
 * that order itself. The change runs once more only when it is known to have rolled back
 * because a concurrent request with the same key won (`publication_idempotency`); that second
 * run finds the winner's publication and replays it. A COMMIT that did not confirm is not run
 * again: it is thrown (500 `commit_outcome_unknown`, D9), and the client's repeat with the same
 * key replays or publishes, whichever the database holds.
 */
export async function changeOncePerKey<T>(
  ctx: AppContext,
  request: FastifyRequest,
  keyed: KeyedPublish<T>,
): Promise<T> {
  const attempt = (): Promise<T> =>
    changeAsOperator(
      ctx,
      request,
      async (tx) => {
        // After the role check, which every attempt repeats first: a demoted member's repeat of
        // the same key is refused too.
        await lockPublishKey(tx, keyed.displayId, keyed.key);
        // Checked before anything else, so a repeat answers as the first call did.
        const previous = await findPublicationByKey(tx, keyed.displayId, keyed.key);
        return previous === null ? keyed.publish(tx) : keyed.replay(previous);
      },
      {
        constraints: {
          ...keyed.constraints,
          publication_idempotency: () => new PublishRaceLost(),
        },
      },
    );
  const first = await settle(attempt());
  switch (first.end) {
    case 'committed':
      return first.value;
    case 'rolled_back':
      if (!(first.error instanceof PublishRaceLost)) throw first.error;
      // Lost a race the key lock should already prevent; the winner's row is replayed.
      return attempt();
    case 'unknown':
      throw first.unconfirmed;
  }
}

/**
 * Loads a display for publishing and holds it until commit: two publications to
 * one display are made one after the other, and the canvas cannot change under
 * the plan. `FOR NO KEY UPDATE` is what a later UPDATE of the row needs, so
 * recording the assignment never has to upgrade the lock, and it does not hold
 * up rows that merely reference the display (heartbeats, registrations). A deleted display is
 * not found, also when the delete commits while this waits for the lock.
 */
export async function lockDisplayForPublish(
  tx: OrgTx,
  displayId: string,
): Promise<DisplayPlanRow | null> {
  const { rows } = await tx.query<DisplayPlanRow>(
    `SELECT ${DISPLAY_PLAN_COLUMNS} FROM display d
     WHERE d.id = $1 AND d.org_id = app_org_id() AND d.deleted_at IS NULL FOR NO KEY UPDATE`,
    [displayId],
  );
  return rows[0] ?? null;
}

/** The columns of `playlist_item` a draft item is read from. */
export interface StoredItemRow {
  playlist_id: string;
  media_id: string | null;
  app_id: string | null;
  duration_ms: number | null;
  fit: FitMode | null;
  page_exceptions: unknown;
}

/**
 * A stored item as the playlist rules read it. The database guarantees exactly one source, and a
 * duration for an app (migration 0007). A document item (CMS-17) is the one with
 * `page_exceptions`, which the API writes for a document item only, with its time per page in
 * `duration_ms` and its fit in `fit`. Stored exceptions that no longer parse, or a document item
 * missing either column, are read as a media item naming the document, which the rules refuse
 * ("add it to the playlist as a document item") rather than fail the whole push plan.
 */
export function draftItemOf(row: Omit<StoredItemRow, 'playlist_id'>): DraftItem {
  if (row.app_id !== null) return { appId: row.app_id, durationMs: row.duration_ms ?? 0 };
  const mediaId = row.media_id ?? '';
  if (row.page_exceptions !== null) {
    const exceptions = DocumentPageExceptionsSchema.safeParse(row.page_exceptions);
    if (exceptions.success && row.duration_ms !== null && row.fit !== null) {
      return {
        documentId: mediaId,
        pageDurationMs: row.duration_ms,
        fit: row.fit,
        pageExceptions: exceptions.data,
      };
    }
  }
  return { mediaId, durationMs: row.duration_ms, fit: row.fit };
}

/** What count first knows of a playlist: its item rows, and whether a document is among them. */
interface CountedItems {
  readonly item_rows: number;
  /** A document is one row and counts once for each page it plays: the rows are a lower bound. */
  readonly has_document: boolean;
}

/**
 * Live (not deleted) playlists with their items, keyed by id. Two round trips
 * for any number of playlists, three with `wanted`. With `lock`, the playlists cannot be edited or
 * deleted until the transaction ends.
 *
 * With `wanted`, count first (CMS-203; docs/portal-v2/schedule-layouts.md section 5.6): one more
 * round trip counts the item rows of each playlist, `wanted` says from those counts whose items
 * to load, and a playlist it leaves out comes back with no items. The count is taken after the
 * lock, as the items are: taken with it, a count that waited for an edit would be the one from
 * before the edit.
 */
export async function loadPlaylistDrafts<T extends OrgReadTx>(
  tx: T,
  playlistIds: readonly string[],
  lock: LockOn<T>,
  wanted?: (itemRows: ReadonlyMap<string, CountedItems>) => ReadonlySet<string>,
): Promise<Map<string, PlaylistDraft>> {
  const drafts = new Map<string, PlaylistDraft>();
  const ids = [...new Set(playlistIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0) return drafts;
  const playlists = await tx.query<{
    id: string;
    name: string;
    transition: Transition;
    shuffle: boolean;
  }>(
    `SELECT id, name, transition, shuffle FROM playlist
     WHERE org_id = app_org_id() AND deleted_at IS NULL AND id = ANY($1::uuid[])
     ${lock ? FOR_SHARE : NO_LOCK}`,
    [ids],
  );
  const itemsByPlaylist = new Map<string, DraftItem[]>();
  for (const row of playlists.rows) itemsByPlaylist.set(row.id, []);
  let load = [...itemsByPlaylist.keys()];
  if (wanted !== undefined) {
    const counted = await tx.query<CountedItems & { playlist_id: string }>(
      `SELECT playlist_id, count(*)::int AS item_rows,
         bool_or(page_exceptions IS NOT NULL) AS has_document
       FROM playlist_item
       WHERE org_id = app_org_id() AND playlist_id = ANY($1::uuid[])
       GROUP BY playlist_id`,
      [load],
    );
    const keep = wanted(new Map(counted.rows.map((row) => [row.playlist_id, row])));
    load = load.filter((id) => keep.has(id));
  }
  const items = await tx.query<StoredItemRow>(
    `SELECT playlist_id, media_id, app_id, duration_ms, fit, page_exceptions FROM playlist_item
     WHERE org_id = app_org_id() AND playlist_id = ANY($1::uuid[])
     ORDER BY playlist_id, position`,
    [load],
  );
  for (const row of items.rows) itemsByPlaylist.get(row.playlist_id)?.push(draftItemOf(row));
  for (const row of playlists.rows) {
    drafts.set(row.id, {
      id: row.id,
      name: row.name,
      transition: row.transition,
      shuffle: row.shuffle,
      items: itemsByPlaylist.get(row.id) ?? [],
    });
  }
  return drafts;
}

/**
 * Schedules with their events, keyed by id. With `lock`, the schedules cannot be
 * edited or deleted until the transaction ends.
 *
 * Two statements when locking, as `loadPlaylistDrafts` does. `changeOrg` runs at
 * READ COMMITTED: one `FOR SHARE OF s` join that waits for an edit took its
 * snapshot before that edit, and after the wait PostgreSQL re-reads only the
 * locked schedule row, so the events would still be the old ones. With the lock
 * taken first, the second statement takes its snapshot while the lock is held,
 * and an edit or a delete locks the schedule row before it touches the events.
 * Without `lock` (the push plan) the one statement is one snapshot.
 */
export async function loadScheduleDrafts<T extends OrgReadTx>(
  tx: T,
  scheduleIds: readonly string[],
  lock: LockOn<T>,
): Promise<Map<string, ScheduleDraft>> {
  const drafts = new Map<string, ScheduleDraft>();
  const ids = [...new Set(scheduleIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0) return drafts;
  if (lock) {
    await tx.query(
      'SELECT id FROM schedule WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) FOR SHARE',
      [ids],
    );
  }
  const { rows } = await tx.query<{
    id: string;
    name: string;
    default_playlist_id: string;
    playlist_id: string | null;
    layout_id: string | null;
    days: boolean[] | null;
    start_time: string | null;
    end_time: string | null;
    start_date: string | null;
    end_date: string | null;
  }>(
    `SELECT s.id, s.name, s.default_playlist_id, e.playlist_id, e.layout_id, e.days,
            e.start_time, e.end_time,
            to_char(e.start_date, 'YYYY-MM-DD') AS start_date,
            to_char(e.end_date, 'YYYY-MM-DD') AS end_date
     FROM schedule s
     LEFT JOIN schedule_event e ON e.schedule_id = s.id AND e.org_id = s.org_id
     WHERE s.org_id = app_org_id() AND s.id = ANY($1::uuid[])
     ORDER BY s.id, e.position`,
    [ids],
  );
  const eventsBySchedule = new Map<string, ScheduleDraft['events'][number][]>();
  for (const row of rows) {
    let events = eventsBySchedule.get(row.id);
    if (events === undefined) {
      events = [];
      eventsBySchedule.set(row.id, events);
      drafts.set(row.id, {
        id: row.id,
        name: row.name,
        defaultPlaylistId: row.default_playlist_id,
        events,
      });
    }
    // A schedule without events is one row whose event columns are all null. An event's dates
    // may be null, and so may its playlist (it then shows a layout, CMS-203), so they do not tell
    // the two apart: its days and times do.
    if (row.days !== null && row.start_time !== null && row.end_time !== null) {
      events.push({
        playlistId: row.playlist_id,
        layoutId: row.layout_id,
        days: row.days,
        start: row.start_time,
        end: row.end_time,
        startDate: row.start_date,
        endDate: row.end_date,
      });
    }
  }
  return drafts;
}

/**
 * Layouts with their zones, keyed by id. With `lock`, the layouts cannot be edited or
 * deleted until the transaction ends.
 *
 * Two statements when locking, as `loadScheduleDrafts` does. `changeOrg` runs at READ
 * COMMITTED: one `FOR SHARE OF l` join that waits for a PUT's `FOR UPDATE` took its
 * snapshot before the PUT, and after the wait PostgreSQL re-reads only the locked layout
 * row, so the zones (child rows) would still be the old ones. With the lock taken first,
 * the second statement takes its snapshot while the share lock is held, and a PUT or a
 * delete locks the layout row before it touches the zones. Without `lock` (the push plan)
 * the second statement alone is one snapshot.
 */
export async function loadLayoutDrafts<T extends OrgReadTx>(
  tx: T,
  layoutIds: readonly string[],
  lock: LockOn<T>,
): Promise<Map<string, LayoutDraft>> {
  const drafts = new Map<string, LayoutDraft>();
  const ids = [...new Set(layoutIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0) return drafts;
  if (lock) {
    await tx.query(
      'SELECT id FROM layout WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) FOR SHARE',
      [ids],
    );
  }
  const { rows } = await tx.query<{
    id: string;
    name: string;
    playlist_id: string;
    x_bp: number;
    y_bp: number;
    width_bp: number;
    height_bp: number;
  }>(
    `SELECT l.id, l.name, z.playlist_id, z.x_bp, z.y_bp, z.width_bp, z.height_bp
     FROM layout l
     JOIN layout_zone z ON z.layout_id = l.id AND z.org_id = l.org_id
     WHERE l.org_id = app_org_id() AND l.id = ANY($1::uuid[])
     ORDER BY l.id, z.position`,
    [ids],
  );
  const zonesByLayout = new Map<string, LayoutDraft['zones'][number][]>();
  for (const row of rows) {
    let zones = zonesByLayout.get(row.id);
    if (zones === undefined) {
      zones = [];
      zonesByLayout.set(row.id, zones);
      drafts.set(row.id, { id: row.id, name: row.name, zones });
    }
    zones.push({
      playlistId: row.playlist_id,
      x: row.x_bp,
      y: row.y_bp,
      width: row.width_bp,
      height: row.height_bp,
    });
  }
  return drafts;
}

interface MediaRecordRow {
  id: string;
  kind: 'image' | 'video' | 'document';
  status: 'processing' | 'ready' | 'failed';
  mime_type: string | null;
  bytes: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  codec: string | null;
  available_from: string | null;
  available_until: string | null;
  page_count: number | null;
}

interface PageRecordRow {
  id: string;
  document_id: string;
  page_number: number;
  mime_type: string | null;
  bytes: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
}

/**
 * The facts about media that the playlist and publishing rules need, keyed by
 * id. Deleted media and a document's pages (CMS-17: a page id is refused like an unknown id)
 * are left out, so the rules report them as missing. A ready document carries its page count
 * and its page rows in page order, which publishing expands it into (one more round trip, only
 * when there is one); its pages are read through the document, so they are its organisation's.
 * With `lock`, the rows, pages included, cannot be deleted until the transaction ends.
 */
export async function loadMediaRecords<T extends OrgReadTx>(
  tx: T,
  ids: readonly string[],
  lock: LockOn<T>,
): Promise<Map<string, MediaRecord>> {
  const byId = new Map<string, MediaRecord>();
  if (ids.length === 0) return byId;
  const { rows } = await tx.query<MediaRecordRow>(
    `SELECT m.id, m.kind, m.status, m.mime_type, m.bytes, m.sha256, m.width, m.height,
            m.duration_ms, m.codec, ${MEDIA_WINDOW_COLUMNS}, m.page_count
     FROM media m
     WHERE m.org_id = app_org_id() AND m.deleted_at IS NULL AND m.document_id IS NULL
       AND m.id = ANY($1::uuid[])
     ${lock ? FOR_KEY_SHARE : NO_LOCK}`,
    [[...new Set(ids)]],
  );
  const documentIds = rows.flatMap((row) =>
    row.kind === 'document' && row.status === 'ready' ? [row.id] : [],
  );
  const pagesByDocument = new Map<string, DocumentPageRecord[]>();
  if (documentIds.length > 0) {
    const pages = await tx.query<PageRecordRow>(
      `SELECT p.id, p.document_id, p.page_number, p.mime_type, p.bytes, p.sha256, p.width, p.height
       FROM media p
       WHERE p.org_id = app_org_id() AND p.deleted_at IS NULL
         AND p.document_id = ANY($1::uuid[])
       ORDER BY p.document_id, p.page_number
       ${lock ? FOR_KEY_SHARE : NO_LOCK}`,
      [documentIds],
    );
    for (const page of pages.rows) {
      const mime = MediaMimeTypeSchema.safeParse(page.mime_type);
      let list = pagesByDocument.get(page.document_id);
      if (list === undefined) {
        list = [];
        pagesByDocument.set(page.document_id, list);
      }
      list.push({
        id: page.id,
        pageNumber: page.page_number,
        mimeType: mime.success ? mime.data : null,
        bytes: page.bytes === null ? null : bigintToNumber(page.bytes),
        sha256: page.sha256,
        width: page.width,
        height: page.height,
      });
    }
  }
  for (const row of rows) {
    const mime = MediaMimeTypeSchema.safeParse(row.mime_type);
    byId.set(row.id, {
      id: row.id,
      kind: row.kind,
      status: row.status,
      mimeType: mime.success ? mime.data : null,
      bytes: row.bytes === null ? null : bigintToNumber(row.bytes),
      sha256: row.sha256,
      width: row.width,
      height: row.height,
      durationMs: row.duration_ms,
      codec: row.codec,
      availableFrom: row.available_from,
      availableUntil: row.available_until,
      ...(row.kind === 'document'
        ? { pageCount: row.page_count, pages: pagesByDocument.get(row.id) ?? [] }
        : {}),
    });
  }
  return byId;
}

/** The media ids (a document item's document among them) and the app ids of draft items. */
export function itemRefs(items: readonly DraftItem[]): { mediaIds: string[]; appIds: string[] } {
  const mediaIds: string[] = [];
  const appIds: string[] = [];
  for (const item of items) {
    const mediaId = draftMediaId(item);
    if (mediaId !== null) mediaIds.push(mediaId);
    else if (isAppDraftItem(item)) appIds.push(item.appId);
  }
  return { mediaIds, appIds };
}

/**
 * The apps and web pages the playlist rules need, keyed by id. A row whose stored settings no
 * longer parse is left out, so it surfaces as `app_missing` on that playlist
 * rather than failing the whole push plan. With `lock`, the rows cannot be
 * deleted until the transaction ends.
 *
 * A web page (CMS-18) carries its stored address and width, which publishing writes into
 * manifest version 6 and nowhere else (section 2.3): nothing here logs or throws them, and a
 * parser's error, which could quote the address, is dropped. Its fallback image is read with
 * `loadMediaRecords` (one more round trip, only when a web page names one), under the same lock:
 * a deleted image or a document's page is not found.
 */
export async function loadAppRecords<T extends OrgReadTx>(
  ctx: AppContext,
  tx: T,
  ids: readonly string[],
  lock: LockOn<T>,
): Promise<Map<string, AppRecord>> {
  const byId = new Map<string, AppRecord>();
  if (ids.length === 0) return byId;
  const { rows } = await tx.query<{
    id: string;
    type: string;
    settings: unknown;
    fallback_media_id: string | null;
  }>(
    `SELECT id, type, settings, fallback_media_id FROM app
     WHERE org_id = app_org_id() AND id = ANY($1::uuid[])
     ${lock ? FOR_KEY_SHARE : NO_LOCK}`,
    [[...new Set(ids)]],
  );
  const webRows: {
    id: string;
    url: string;
    pageWidthPx: number;
    fallbackMediaId: string | null;
  }[] = [];
  // A Wayfinding app (CMS-117) is judged where its record is made (wayfinding-app-records.ts).
  const wayfindingRows = rows.filter((row) => row.type === WAYFINDING_APP_TYPE);
  for (const record of await loadWayfindingAppRecords(
    tx,
    wayfindingRows,
    lock,
    ctx.config.mapOrigin,
  )) {
    byId.set(record.id, record);
  }
  for (const row of rows) {
    if (row.type === WAYFINDING_APP_TYPE) continue;
    if (row.type === WEB_APP_TYPE) {
      const settings = WebPageSettingsSchema.safeParse(row.settings);
      if (settings.success) {
        webRows.push({
          id: row.id,
          url: settings.data.url,
          pageWidthPx: settings.data.pageWidthPx,
          fallbackMediaId: row.fallback_media_id,
        });
      }
      continue;
    }
    const content = AppContentSchema.safeParse({ type: row.type, settings: row.settings });
    if (content.success) byId.set(row.id, { id: row.id, content: content.data });
  }
  const fallbacks = await loadMediaRecords(
    tx,
    webRows.flatMap((row) => (row.fallbackMediaId === null ? [] : [row.fallbackMediaId])),
    lock,
  );
  for (const row of webRows) {
    byId.set(row.id, {
      ...row,
      webPage: true,
      fallback: row.fallbackMediaId === null ? null : (fallbacks.get(row.fallbackMediaId) ?? null),
    });
  }
  return byId;
}

/**
 * Whether web pages may be published for these records' organisation (CMS-18 section 4.2): both
 * switches on. The flag is read only when a record is a web page.
 */
export async function webPagesEnabledFor(
  ctx: AppContext,
  tx: OrgReadTx,
  appsById: ReadonlyMap<string, AppRecord>,
): Promise<boolean> {
  if (![...appsById.values()].some(isWebPageRecord)) return false;
  return webPagesSwitchedOn(ctx, tx);
}

/** The publishing rule (D12, D15): the domain rule plus the target route's capability profile. */
export function planDraft(
  ctx: AppContext,
  display: DisplayPlanRow,
  playlist: PlaylistDraft,
  mediaById: ReadonlyMap<string, MediaRecord>,
  appsById: ReadonlyMap<string, AppRecord>,
  webPagesEnabled: boolean,
): PlanPublicationResult {
  return planPublication({
    display: {
      id: display.id,
      canvas: { width: display.canvas_width, height: display.canvas_height },
      contentRect: contentRectOf(display),
      defaultFit: display.default_fit,
      route: display.route,
      rotation: display.rotation,
      workingHours: display.working_hours,
      timeZone: display.site_timezone,
    },
    items: playlist.items,
    mediaById,
    appsById,
    limits: ctx.config.limits,
    playback: { transition: playlist.transition, shuffle: playlist.shuffle },
    route: ctx.delivery.get(display.route),
    webPagesEnabled,
    directoryEnabled: ctx.config.directoryAppsEnabled,
    textLookEnabled: ctx.config.manifestV8Enabled,
  });
}

/**
 * The current publication of each display that has one, keyed by display id.
 * The manifest (up to 1 MiB each) is fetched only for `manifestFor`.
 */
async function loadCurrentPublications(
  tx: OrgReadTx,
  displayIds: readonly string[],
  manifestFor: readonly string[],
): Promise<Map<string, LoadedPublication>> {
  const current = new Map<string, LoadedPublication>();
  if (displayIds.length === 0) return current;
  const { rows } = await tx.query<{
    display_id: string;
    id: string;
    created_at: Date;
    manifest: unknown;
  }>(
    `SELECT dd.display_id, p.id, p.created_at,
            CASE WHEN dd.display_id = ANY($2::uuid[]) THEN p.manifest END AS manifest
     FROM display_delivery dd
     JOIN publication p
       ON p.id = dd.desired_publication_id AND p.org_id = dd.org_id
      AND p.display_id = dd.display_id
     WHERE dd.org_id = app_org_id() AND dd.display_id = ANY($1::uuid[])`,
    [displayIds, manifestFor],
  );
  for (const row of rows) {
    const manifest = ManifestSchema.safeParse(row.manifest);
    current.set(row.display_id, {
      publicationId: row.id,
      createdAt: row.created_at,
      manifest: manifest.success ? manifest.data : null,
    });
  }
  return current;
}

/**
 * The size of a manifest document as `publication_manifest_shape` measures it: the database's
 * `pg_column_size` of the text cast to jsonb, before any compression.
 */
async function measureManifest(tx: OrgReadTx, document: string): Promise<number> {
  const { rows } = await tx.query<{ bytes: number }>('SELECT pg_column_size($1::jsonb) AS bytes', [
    document,
  ]);
  const bytes = rows[0]?.bytes;
  if (bytes === undefined) throw new Error('pg_column_size returned no row');
  return bytes;
}

/**
 * What one push plan shares while it judges manifest sizes: its log, one stand-in id and time,
 * and the sizes the database measured, by the SHA-256 of the document.
 */
interface PlanSizing {
  readonly log: FastifyBaseLogger;
  readonly id: string;
  readonly at: Date;
  readonly measured: Map<string, number>;
}

/**
 * A push plan's assessment without its draft, `blocked` with the one issue `manifest_too_large`
 * when the manifest a push would store is over the database's cap (CMS-142). Only a pending
 * display is judged: one up to date already holds its manifest. The manifest is built as a push
 * builds it; the database measures it only when `manifestBytesBound` cannot clear it.
 * The display id, publication id and time are one plan-wide stand-in of the same length, so the
 * size is a push's, and screens given the same content give the same text, measured once.
 */
async function judgeManifestSize(
  tx: OrgReadTx,
  sizing: PlanSizing,
  assessment: DisplayAssessment,
): Promise<DisplayAssessment> {
  const judged = { ...assessment, draft: null };
  if (assessment.draft === null || !isPushPending(assessment.state)) return judged;
  let document: string;
  try {
    document = JSON.stringify(
      buildManifest(
        { ...assessment.draft, displayId: sizing.id },
        { publicationId: sizing.id, createdAt: sizing.at },
      ),
    );
  } catch (error) {
    // A draft the builder refuses (an unknown site time zone, say) stays pending, and its push
    // fails as before; the rest of the plan still answers.
    sizing.log.warn(
      {
        displayId: assessment.display.id,
        errorKind: error instanceof Error ? error.name : typeof error,
      },
      'push plan: manifest not built',
    );
    return judged;
  }
  if (manifestBytesBound(document) <= MAX_MANIFEST_BYTES) return judged;
  const key = createHash('sha256').update(document).digest('hex');
  const bytes = sizing.measured.get(key) ?? (await measureManifest(tx, document));
  sizing.measured.set(key, bytes);
  const tooLarge = manifestSizeIssues(bytes, contentPathOf(judged));
  return tooLarge.length > 0 ? { ...judged, state: 'blocked', issues: tooLarge } : judged;
}

/**
 * Decides, for each display, what a push would do now: nothing is assigned, the
 * assigned content cannot be published (blocked), the display has no
 * publication yet, the publication that would be built differs from the current
 * one, or equals it. One round trip for the schedules and one for the layouts (two
 * each inside a push), three for the playlists (the assigned ones and those of the
 * schedules and layouts, in one batch: the playlists, the count of their items, the items),
 * one for their media and one for their apps,
 * whatever the number of displays, then one for every `MANIFEST_BATCH_SIZE` displays
 * to compare with what they were last given. The push plan adds one for each distinct
 * manifest of a pending display that is too large for `manifestBytesBound` to clear
 * (`judgeManifestSize`).
 *
 * - `lock` (inside a push): the schedule or the layout, the playlists and their media
 *   are held until the transaction ends, as publishing holds them.
 * - `keepDraft` (inside a push): the answer carries the draft to publish and
 *   every issue. Without it (the push plan) a draft and the manifest built from it
 *   do not outlive their display's assessment, and the current manifests their
 *   batch, so memory does not grow with displays times items. The push plan judges
 *   each pending display's manifest size with `log` (`judgeManifestSize`).
 */
export async function assessDisplays<T extends OrgReadTx>(
  tx: T,
  ctx: AppContext,
  displays: readonly DisplayPlanRow[],
  options:
    | { readonly lock: LockOn<T>; readonly keepDraft: true }
    | { readonly lock: LockOn<T>; readonly keepDraft: false; readonly log: FastifyBaseLogger },
): Promise<DisplayAssessment[]> {
  const schedules = await loadScheduleDrafts(
    tx,
    displays.flatMap((d) => (d.assigned_schedule_id === null ? [] : [d.assigned_schedule_id])),
    options.lock,
  );
  // The layouts the screens have assigned, and those the loaded schedules name in an event
  // (CMS-203): in a push all of them are held with a share lock, so that the publication holds
  // each layout as it was before an edit or as it is after, never half of one.
  const layouts = await loadLayoutDrafts(
    tx,
    [
      ...displays.flatMap((d) => (d.assigned_layout_id === null ? [] : [d.assigned_layout_id])),
      ...[...schedules.values()].flatMap((schedule) =>
        schedule.events.flatMap((event) => event.layoutId ?? []),
      ),
    ],
    options.lock,
  );
  /** Every playlist a schedule can show: its default's, its events', and their layouts' zones. */
  const playlistsOf = (schedule: ScheduleDraft): string[] => [
    schedule.defaultPlaylistId,
    ...schedule.events.flatMap((event) =>
      event.layoutId === null
        ? (event.playlistId ?? [])
        : (layouts.get(event.layoutId)?.zones.map((zone) => zone.playlistId) ?? []),
    ),
  ];
  /**
   * The playlists whose items the planner will total for the display's content, as it totals
   * them: a layout's zone by zone (a playlist in two zones counts twice), a schedule's each once.
   * Null for one playlist, which is not totalled: its own limit is the planner's to judge.
   */
  const totalled = (display: DisplayPlanRow): readonly string[] | null => {
    if (display.assigned_layout_id !== null) {
      return layouts.get(display.assigned_layout_id)?.zones.map((zone) => zone.playlistId) ?? null;
    }
    if (display.assigned_schedule_id !== null) {
      const schedule = schedules.get(display.assigned_schedule_id);
      if (schedule === undefined) return null;
      const ids = new Set(playlistsOf(schedule));
      return ids.size > 1 ? [...ids] : null;
    }
    return null;
  };
  /**
   * Count first and refuse (section 5.6 of the design): the displays whose content holds more
   * item rows than their route takes. Their items are not loaded, unless content that fits uses
   * the same playlist. A row is never more than the planner's count (a document counts once for
   * each page there), so this refuses only what the planner would. The planner still gives the
   * answer, from `itemRows`, so what it says before the total (a switch that is off, a layout
   * that does not fit the screen, a playlist that is gone) is still said first.
   */
  const over = new Set<string>();
  let itemRows: ReadonlyMap<string, CountedItems> = new Map();
  const drafts = await loadPlaylistDrafts(
    tx,
    [
      ...displays.flatMap((d) => (d.assigned_playlist_id === null ? [] : [d.assigned_playlist_id])),
      ...[...schedules.values()].flatMap((schedule) => playlistsOf(schedule)),
      ...[...layouts.values()].flatMap((layout) => layout.zones.map((zone) => zone.playlistId)),
    ],
    options.lock,
    (counted) => {
      itemRows = counted;
      const keep = new Set<string>();
      for (const display of displays) {
        const ids = totalled(display);
        if (ids === null) {
          // One playlist: the display's own, or a schedule's default.
          const one =
            display.assigned_playlist_id ??
            (display.assigned_schedule_id === null
              ? undefined
              : schedules.get(display.assigned_schedule_id)?.defaultPlaylistId);
          if (one !== undefined) keep.add(one);
          continue;
        }
        const total = ids.reduce((sum, id) => sum + (counted.get(id)?.item_rows ?? 0), 0);
        if (total > ctx.delivery.get(display.route).capabilities().maxItems) {
          over.add(display.id);
        } else {
          for (const id of ids) keep.add(id);
        }
      }
      return keep;
    },
  );
  /**
   * What the display has assigned: its playlist, its schedule with the schedule's
   * default playlist, or its layout with the main zone's playlist. Undefined when
   * nothing is assigned.
   *
   * Also undefined when a schedule or a layout is not in its map, or its default or
   * main-zone playlist is not in `drafts`: the push plan reads without locks, so an
   * edit can land between its reads. The row then says "nothing assigned" for this
   * one answer, with no schedule and no layout, because a plan row with either must
   * carry a playlist. Neither can happen inside a push (`lock`): the display's
   * foreign key keeps the schedule or the layout and the delete guard keeps their
   * playlists. A missing event playlist, or a missing playlist of another zone, is
   * reported by `planSchedulePublication` or `planLayoutPublication` as an issue instead.
   */
  const contentOf = (
    display: DisplayPlanRow,
  ):
    | { playlist: PlaylistDraft; schedule: ScheduleDraft | null; layout: LayoutDraft | null }
    | undefined => {
    if (display.assigned_layout_id !== null) {
      const layout = layouts.get(display.assigned_layout_id);
      const main = layout?.zones[0];
      const playlist = main === undefined ? undefined : drafts.get(main.playlistId);
      return layout === undefined || playlist === undefined
        ? undefined
        : { playlist, schedule: null, layout };
    }
    if (display.assigned_schedule_id !== null) {
      const schedule = schedules.get(display.assigned_schedule_id);
      const playlist = schedule === undefined ? undefined : drafts.get(schedule.defaultPlaylistId);
      return schedule === undefined || playlist === undefined
        ? undefined
        : { playlist, schedule, layout: null };
    }
    const playlist =
      display.assigned_playlist_id === null ? undefined : drafts.get(display.assigned_playlist_id);
    return playlist === undefined ? undefined : { playlist, schedule: null, layout: null };
  };
  const refs = itemRefs([...drafts.values()].flatMap((draft) => draft.items));
  const mediaById = await loadMediaRecords(tx, refs.mediaIds, options.lock);
  const appsById = await loadAppRecords(ctx, tx, refs.appIds, options.lock);
  const webPagesEnabled = await webPagesEnabledFor(ctx, tx, appsById);

  const assess = (display: DisplayPlanRow, loaded: LoadedPublication | null): DisplayAssessment => {
    const content = contentOf(display);
    const current =
      loaded === null ? null : { publicationId: loaded.publicationId, createdAt: loaded.createdAt };
    if (content === undefined) {
      return {
        display,
        playlist: null,
        schedule: null,
        layout: null,
        state: 'nothing_assigned',
        draft: null,
        issues: [],
        current,
      };
    }
    const { playlist, schedule, layout } = content;
    const counted = over.has(display.id);
    const planPlaylist: PlanPlaylist = (id) => {
      const used = drafts.get(id);
      if (used === undefined) return undefined;
      // Over the limit by its rows: none of its items was loaded, so the planner gets the row
      // count and nothing to plan. With every playlist found it refuses the total before it
      // would plan one; with one gone it names that one, as it always did. With a document among
      // the rows the count is a lower bound, which the planner's sentence then says.
      if (counted) {
        const rows = itemRows.get(id);
        return {
          name: used.name,
          itemCount: rows?.item_rows ?? 0,
          ...(rows?.has_document === true ? { atLeast: true } : {}),
          plan: () => ({ ok: false, issues: [] }),
        };
      }
      return {
        name: used.name,
        // The route's item limit counts each page a document plays (CMS-17 section 6).
        itemCount: expandedItemCount(used.items, mediaById),
        plan: () => planDraft(ctx, display, used, mediaById, appsById, webPagesEnabled),
      };
    };
    const route = ctx.delivery.get(display.route);
    const planned: PlanPublicationResult =
      layout !== null
        ? planLayoutPublication({
            canvas: { width: display.canvas_width, height: display.canvas_height },
            contentRect: contentRectOf(display),
            zones: layout.zones,
            planPlaylist,
            route,
          })
        : schedule !== null
          ? planSchedulePublication({
              defaultPlaylistId: schedule.defaultPlaylistId,
              events: schedule.events,
              datesEnabled: ctx.config.manifestV8Enabled,
              layoutsEnabled: ctx.config.manifestV9Enabled,
              // The layouts were loaded above for every schedule that names one. One that is
              // not there was deleted between two reads of a push plan (`layout_missing`).
              layouts: {
                canvas: { width: display.canvas_width, height: display.canvas_height },
                contentRect: contentRectOf(display),
                zonesOf: (layoutId) => layouts.get(layoutId)?.zones,
              },
              planPlaylist,
              route,
            })
          : planDraft(ctx, display, playlist, mediaById, appsById, webPagesEnabled);
    // Unreachable: the rows of content that is over the limit make the planner refuse it. Without
    // its items it must never be published, so a plan that passed is refused here all the same;
    // the plan can lack items that were not loaded, so its number is a lower bound.
    const owner = layout !== null ? 'layout' : 'schedule';
    const profile = route.capabilities();
    const plan: PlanPublicationResult =
      counted && planned.ok
        ? {
            ok: false,
            issues: [
              {
                index: null,
                code: 'too_many_items',
                path: owner,
                message: contentTotalMessage(
                  owner,
                  planned.draft.items.length,
                  profile.label,
                  profile.maxItems,
                  true,
                ),
              },
            ],
          }
        : planned;
    const decided = decidePushState({ plan, currentManifest: loaded?.manifest ?? null });
    // A stored manifest that no longer parses cannot be compared with anything;
    // the display has a publication, and a push would replace it.
    const state = decided === 'never_pushed' && loaded !== null ? 'changes' : decided;
    return {
      display,
      playlist: { id: playlist.id, name: playlist.name },
      schedule: schedule === null ? null : { id: schedule.id, name: schedule.name },
      layout: layout === null ? null : { id: layout.id, name: layout.name },
      state,
      // The push plan's size judgement drops it (judgeManifestSize).
      draft: plan.ok ? plan.draft : null,
      issues: plan.ok
        ? []
        : options.keepDraft
          ? plan.issues
          : plan.issues.slice(0, MAX_ISSUE_DETAILS),
      current,
    };
  };

  const sizing: PlanSizing | null = options.keepDraft
    ? null
    : { log: options.log, id: randomUUID(), at: ctx.now(), measured: new Map() };
  const assessments: DisplayAssessment[] = [];
  for (let start = 0; start < displays.length; start += MANIFEST_BATCH_SIZE) {
    const batch = displays.slice(start, start + MANIFEST_BATCH_SIZE);
    const loaded = await loadCurrentPublications(
      tx,
      batch.map((d) => d.id),
      batch.filter((d) => contentOf(d) !== undefined).map((d) => d.id),
    );
    for (const display of batch) {
      const assessment = assess(display, loaded.get(display.id) ?? null);
      // Inside a push, createPublication measures the manifest it builds.
      assessments.push(
        sizing === null ? assessment : await judgeManifestSize(tx, sizing, assessment),
      );
    }
  }
  return assessments;
}

/**
 * The push plan of the organisation: one assessment per display, in the order
 * of the display list. At most `ABSOLUTE.maxListItems` displays are assessed. A parked screen
 * with content assigned is `blocked` with the one issue `screen_parked`, so it is not pending
 * (parkAssessment; docs/licence-parked-screens-design.md section 3.3).
 */
export async function loadPushPlan(
  tx: OrgReadTx,
  ctx: AppContext,
  log: FastifyBaseLogger,
): Promise<DisplayAssessment[]> {
  const { rows } = await tx.query<DisplayPlanRow>(
    `SELECT ${DISPLAY_PLAN_COLUMNS} FROM display d
     WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
     ORDER BY d.created_at, d.id
     LIMIT $1`,
    [ABSOLUTE.maxListItems],
  );
  const assessments = await assessDisplays(tx, ctx, rows, { lock: false, keepDraft: false, log });
  const parking = await readParking(tx, ctx.now());
  return assessments.map((assessment) => parkAssessment(assessment, parking));
}

/** Where the one licence issue of a screen's content is reported: what is assigned, as a whole. */
export function contentPathOf(assessment: {
  readonly schedule: unknown;
  readonly layout: unknown;
}): 'playlist' | 'schedule' | 'layout' {
  return assessment.layout !== null
    ? 'layout'
    : assessment.schedule !== null
      ? 'schedule'
      : 'playlist';
}

/**
 * A display's assessment as the push plan shows it while it is parked (section 3.3): `blocked`
 * with the one issue `screen_parked`, and no draft, whatever the content would have made; a
 * screen with nothing assigned stays `nothing_assigned`. Any other display is returned as it is.
 */
export function parkAssessment(assessment: DisplayAssessment, parking: Parking): DisplayAssessment {
  if (assessment.state === 'nothing_assigned') return assessment;
  const issues = parkedIssues(parking, assessment.display.id, contentPathOf(assessment));
  return issues.length === 0
    ? assessment
    : { ...assessment, state: 'blocked', draft: null, issues };
}

/** How many displays a push would act on: the rows in `never_pushed` or `changes`. */
export function pendingCount(assessments: readonly DisplayAssessment[]): number {
  return assessments.filter((assessment) => isPushPending(assessment.state)).length;
}

export interface NewPublication {
  readonly display: DisplayPlanRow;
  /**
   * The published playlist, the default playlist of the published schedule, or the main
   * zone's playlist of the published layout.
   */
  readonly playlistId: string;
  /** The schedule the draft was built from; null for a playlist. Recorded in the audit event. */
  readonly scheduleId: string | null;
  /** The layout the draft was built from; null otherwise. Recorded in the audit event. */
  readonly layoutId: string | null;
  /**
   * The accepted plan (`planDraft(...).draft`, or the plan of a schedule or a layout). Only a
   * planner returns a `PlannedPublication`, so the route's capability check has run (DEC-23).
   */
  readonly draft: PlannedPublication;
  readonly idempotencyKey: string;
  readonly membershipId: string;
  /** Which route asked: recorded in the audit event. */
  readonly via: 'publish' | 'push';
}

/** What `createPublication` made: the publication, or the issues that refused it before the insert. */
export type CreatedPublication =
  | { readonly ok: true; readonly row: PublicationRow }
  | { readonly ok: false; readonly issues: readonly PublishIssue[] };

/**
 * Creates the immutable publication for an accepted plan and makes it the
 * display's desired one, in the caller's transaction. Its audit event travels with the
 * row, so the caller returns it as the audit of its change and it commits with the publication.
 * A built manifest over the database's cap writes nothing: it is refused with
 * `manifest_too_large` and its failed `publication.create` event instead (CMS-142).
 * A manifest of a version whose switch is off (MANIFEST_V8_ENABLED, MANIFEST_V9_ENABLED) is a
 * programming error: it throws.
 * The caller holds the publish key lock and the display (see above).
 */
export async function createPublication(
  tx: OrgTx,
  ctx: AppContext,
  input: NewPublication,
): Promise<Change<CreatedPublication>> {
  const { display, playlistId } = input;
  const publicationId = randomUUID();
  const createdAt = ctx.now();
  const manifest = buildManifest(input.draft, { publicationId, createdAt });
  // A person reads the planner's refusal. This holds for every route to here, because no other
  // code writes a publication (scripts/lib/publication-writer-check.ts; CMS-203). Version 9 needs
  // both switches.
  const version = manifest.schemaVersion;
  const { manifestV8Enabled, manifestV9Enabled } = ctx.config;
  const off =
    version >= MANIFEST_SCHEMA_VERSION_V8 && !manifestV8Enabled
      ? 'MANIFEST_V8_ENABLED'
      : version >= MANIFEST_SCHEMA_VERSION_V9 && !manifestV9Enabled
        ? 'MANIFEST_V9_ENABLED'
        : null;
  if (off !== null) {
    throw new Error(
      `a manifest of version ${String(version)} may not be stored while ${off} is off`,
    );
  }
  const document = JSON.stringify(manifest);
  // The database measures the same text cast to jsonb that publication_manifest_shape measures in
  // the insert below, so a manifest accepted here is never refused there.
  const tooLarge = manifestSizeIssues(
    await measureManifest(tx, document),
    contentPathOf({ schedule: input.scheduleId, layout: input.layoutId }),
  );
  if (tooLarge.length > 0) {
    return {
      value: { ok: false, issues: tooLarge },
      audit: auditRejectedPublication({
        membershipId: input.membershipId,
        playlistId,
        scheduleId: input.scheduleId,
        layoutId: input.layoutId,
        displayId: display.id,
        issues: tooLarge,
        via: input.via,
      }),
    };
  }
  // The browser route is pull-based: preparing has no side effect. A later
  // push route would hand `prepared` to its target after the commit.
  ctx.delivery.get(display.route).prepare(manifest);

  const inserted = await tx.query<PublicationRow>(
    `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by, created_at)
     VALUES ($1, app_org_id(), $2, $3, $4::jsonb, $5, $6, $7)
     RETURNING ${PUBLICATION_COLUMNS}`,
    [
      publicationId,
      display.id,
      playlistId,
      document,
      input.idempotencyKey,
      input.membershipId,
      createdAt,
    ],
  );
  const row = inserted.rows[0];
  if (row === undefined) throw new Error('publication insert returned no row');
  // One row per file, at its item's position: a media item's own, and a web item's fallback image
  // (CMS-18; migration 0025 lets the guard take it). An app item, and a web item without a
  // fallback, have no file. The guard (0004, 0025) checks each row against the manifest.
  const media = manifest.assets.flatMap((asset, i) =>
    isMediaItem(asset)
      ? [{ position: i, mediaId: asset.assetId }]
      : isWebItem(asset) && asset.fallback !== null
        ? [{ position: i, mediaId: asset.fallback.assetId }]
        : [],
  );
  await tx.query(
    `INSERT INTO publication_asset (publication_id, position, org_id, media_id)
     SELECT $1, t.position, app_org_id(), t.media_id
     FROM unnest($2::int[], $3::uuid[]) AS t(position, media_id)`,
    [publicationId, media.map((m) => m.position), media.map((m) => m.mediaId)],
  );
  // One row per map, at its item's position (migration 0030): the guard takes it only for the
  // version the manifest names, with the stored document's own size and hash. The player's file
  // routes read it, so this screen alone downloads that version's public document.
  const maps = manifest.assets.flatMap((asset, i) =>
    isWayfindingItem(asset) ? [{ position: i, versionId: asset.map.assetId }] : [],
  );
  if (maps.length > 0) {
    await tx.query(
      `INSERT INTO publication_map_asset (publication_id, position, org_id, map_version_id)
       SELECT $1, t.position, app_org_id(), t.version_id
       FROM unnest($2::int[], $3::uuid[]) AS t(position, version_id)`,
      [publicationId, maps.map((m) => m.position), maps.map((m) => m.versionId)],
    );
  }
  await tx.query(
    `INSERT INTO display_delivery (display_id, org_id, desired_publication_id, desired_at)
     VALUES ($1, app_org_id(), $2, $3)
     ON CONFLICT (display_id) DO UPDATE
       SET desired_publication_id = EXCLUDED.desired_publication_id,
           desired_at = EXCLUDED.desired_at`,
    [display.id, publicationId, createdAt],
  );
  return {
    value: { ok: true, row },
    audit: {
      actorType: 'operator',
      actorId: input.membershipId,
      action: 'publication.create',
      objectType: 'publication',
      objectId: publicationId,
      result: 'success',
      detail: {
        displayId: display.id,
        playlistId,
        // A schedule has no column on the publication: it can be deleted, a publication cannot.
        ...(input.scheduleId === null ? {} : { scheduleId: input.scheduleId }),
        // A layout has none either, for the same reason.
        ...(input.layoutId === null ? {} : { layoutId: input.layoutId }),
        // Publishing a playlist takes the display's schedule or layout off it (not
        // `scheduleId` or `layoutId`, which say what the publication was built from).
        ...(input.via === 'publish' && display.assigned_schedule_id !== null
          ? { assignedScheduleId: null }
          : {}),
        ...(input.via === 'publish' && display.assigned_layout_id !== null
          ? { assignedLayoutId: null }
          : {}),
        items: manifest.assets.length,
        route: display.route,
        via: input.via,
      },
    },
  };
}

/**
 * What a publication is refused for by the organisation's licence state
 * (docs/licence-phase-1-build-spec.md section 6.3): nothing while the organisation is active, and
 * otherwise one issue, `licence_required` with the read-only rule's sentence for its state. A
 * try-out or locked organisation publishes nothing whatever its content, so the content is not
 * judged and this is the only issue. The state alone decides here; over the screen limit, a
 * parked screen is refused by parkedIssues (docs/licence-parked-screens-design.md section 3.3).
 * `path` names what was to be published, a playlist, or a schedule or a layout as a whole (the
 * paths of PushIssueSchema).
 */
export function licenceIssuesOf(
  state: LicenceState,
  trial: boolean,
  path: 'playlist' | 'schedule' | 'layout',
): PublishIssue[] {
  if (state === 'active') return [];
  return [
    {
      index: null,
      code: 'licence_required',
      message: licenceRequiredMessage(state, trial),
      path,
    },
  ];
}

/**
 * What a publication to `displayId` is refused for because the screen is parked
 * (docs/licence-parked-screens-design.md section 3.3): nothing unless it is, and otherwise one
 * issue, `screen_parked`, with the numbers that park it. No fault of the content, so it is the
 * only issue, at `path`, as `licence_required` is.
 */
export function parkedIssues(
  parking: Parking,
  displayId: string,
  path: 'playlist' | 'schedule' | 'layout',
): PublishIssue[] {
  if (!parking.parked.has(displayId)) return [];
  return [
    {
      index: null,
      code: 'screen_parked',
      message: screenParkedMessage(parking.inUse.length, parking.state.limit),
      path,
    },
  ];
}

/**
 * What a publication to `displayId` is refused for by the organisation's licences, by the API's
 * clock, as the read-only gate and the pairing claim judge them: licenceIssuesOf for a try-out or
 * locked organisation, else parkedIssues for a parked screen, else nothing. Read inside the
 * publication's own change, after the key's replay (a repeat of a publication already made
 * answers as before) and after the display and its content were found under row-level security
 * (404 first, so a refusal row names only the organisation's own objects). No lock (RES-136,
 * accepted for upload, publish, push and the parked decision by Michael on 2026-12-18): tinnox_app
 * holds SELECT alone on licence_grant (0026).
 */
export async function readLicenceIssuesFor(
  tx: OrgReadTx,
  ctx: AppContext,
  displayId: string,
  path: 'playlist' | 'schedule' | 'layout',
): Promise<PublishIssue[]> {
  const parking = await readParking(tx, ctx.now());
  const refused = licenceIssuesOf(parking.state.state, parking.state.trial, path);
  return refused.length > 0 ? refused : parkedIssues(parking, displayId, path);
}

/**
 * The audit event of a playlist, or a schedule or a layout (then the object of the event),
 * that was refused for a display. The caller returns it as the audit of its change, with the
 * refusal as the value, so it commits with the caller's transaction (D3: a publishing attempt
 * is audited whatever its result).
 */
export function auditRejectedPublication(input: {
  readonly membershipId: string;
  readonly playlistId: string;
  readonly scheduleId: string | null;
  readonly layoutId: string | null;
  readonly displayId: string;
  readonly issues: readonly PublishIssue[];
  readonly via: 'publish' | 'push';
}): AuditInput {
  return {
    actorType: 'operator',
    actorId: input.membershipId,
    action: 'publication.create',
    objectType: contentPathOf({ schedule: input.scheduleId, layout: input.layoutId }),
    objectId: input.layoutId ?? input.scheduleId ?? input.playlistId,
    result: 'failure',
    detail: {
      displayId: input.displayId,
      reasons: [...new Set(input.issues.map((issue) => issue.code))].slice(0, 20),
      via: input.via,
    },
  };
}

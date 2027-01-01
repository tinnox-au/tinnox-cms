/**
 * Real requests meeting in PostgreSQL (adoption plan section 4.2, step 33, TST-9).
 * In `race` the winner pauses just before COMMIT. It resumes once `waitForLockWaiters`
 * sees the loser waiting for one of its locks. A loser that finishes without waiting fails
 * the test immediately. No race relies on a guessed delay.
 *
 *  1. One race per constraint a route maps to an answer (CONSTRAINTS of @tinnox/db, step 26).
 *     For each, the request that maps the constraint is the loser, and the test pins who
 *     decided its answer: PostgreSQL, refusing with that constraint (`refusedBy`, read from the
 *     errors the server raised on the application's connections), or the route's own lock and
 *     check, which made the loser wait and then see the winner's change, so that the constraint
 *     never fired (`refusedBy: null`). Most mapped constraints are of the second kind: the row
 *     locks the routes take (FOR SHARE on a playlist, FOR KEY SHARE on a media item, the
 *     membership lock) leave the constraint as the last line behind them. Removing such a lock
 *     turns `refusedBy` from null to the constraint's name, and the row fails. The first test
 *     holds the table to the registry: a registered constraint with no race, and no reason for
 *     having none, fails there. The last-Owner trigger has a describe of its own: its race
 *     needs an organisation with two Owners.
 *  2. The Idempotency-Key of publish and push: two requests with one key at once, the unique
 *     index `publication_idempotency` really refusing a request (a rival that did not take the
 *     key lock), and the keyed re-run's answer to a media foreign key (TST-9), which only an
 *     injected error can reach: the test says why.
 *  3. The pairs section 4.2 lists as not covered: a revoke against a revoke, against a player's
 *     reset and against a claim, and a single-session sign-out against a request in flight.
 *  4. A screen deleted (DELETE /api/displays/:id, CMS-41, migration 0017) while it is being
 *     edited, published or pushed to, paired, revoked, reset by its player or reported on, in
 *     both orders: the request that comes second waits, and then either answers 404 or the
 *     delete undoes what the first one did to the screen's player. No constraint and no guard
 *     is raised. The describe's comment says why the alert check has no race there.
 *  5. Two saves of one playlist, schedule, layout or app from the same version (D24, step 41c): the
 *     second waits for the first one's row lock and answers 409 stale, in both orders; one person's
 *     two in a row go through; versions compare by the millisecond. The same for a screen's working
 *     hours; for a Wayfinding app's categories both changes stay. A layout's save and deletion.
 *  6. A push of a Wayfinding app, and an edit of one, against each change to what they read: a
 *     publish of its map (one that keeps the screen's place and one that hides it), a withdrawal
 *     and a deletion of the map, and a revocation of its link, in both orders
 *     (docs/wayfinding-plan.md sections 14.19 and 14.20). The describe's comment says which
 *     locks decide, and why an edit and a revocation do not meet.
 *  7. A closure of a map's paths (step 5.2) against a publish and a deletion of the map and
 *     against another closure, also at the ceiling, and two that end one closure.
 *  8. A layout that an event of a schedule shows (CMS-203; docs/portal-v2/schedule-layouts.md
 *     section 4.4 and row S6): a save of the schedule against the layout's deletion, in both
 *     orders, and a push of the schedule against an edit of the layout, in both orders, against
 *     a save of the schedule and against a save of a zone's playlist. These are held before a
 *     write, not before the COMMIT: the describe's comment says why. With them, what the routes
 *     answer when the foreign key does refuse, which only an injected error can reach.
 *  9. Screen edits that swap or remove tags against tag deletes, edits and renames (CMS-327).
 *
 * Rule 2 (AGENTS.md): three of the races have a bystander in another organisation, sent while the
 * winner still holds its locks; it must answer without waiting, and as if it were alone.
 */
import { randomUUID } from 'node:crypto';
import {
  ManifestSchema,
  PushPlanResponseSchema,
  ROUTES,
  type DisplayPatch,
} from '@tinnox/contracts';
import { CONSTRAINTS, type ConstraintName } from '@tinnox/db';
import type { Pool, PoolClient } from '@tinnox/db/testing';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  appItem,
  asMigratorIn,
  assignPlaylist,
  assignSchedule,
  AT_AUDIT,
  CLOCK,
  createApp,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  createWayfindingApp,
  expectError,
  faultHarness,
  imageItem,
  importWayfindingVersion,
  layoutEvent,
  layoutZones,
  pairPlayer,
  publishedWayfindingMap,
  push,
  racer,
  reachedBefore,
  readyImage,
  replaceDocument,
  scheduleEvent,
  signIn,
  startTestApp,
  switchWayfinding,
  switchWebPages,
  versionOf,
  waitForLockWait,
  waitForLockWaiters,
  wayfindingClosureBody,
  wayfindingTestMap,
  webPageBody,
  withoutWaitingFor,
  type AnsweredErrorCode,
  type Operator,
  type PairedPlayer,
  type PublishedWayfindingMap,
  type TestApp,
  type TestOrg,
} from './support.ts';

const HERE = 'apps/api/test/races.integration.test.ts';

const faults = faultHarness();
let t: TestApp;
let org: TestOrg;
let owner: Operator;
/** Another organisation, for the bystanders. */
let otherOrg: TestOrg;
let otherOwner: Operator;
/** The test's own statements, never wrapped. */
let sql: Pool;
const race = racer(faults, () => sql);
let admin: pg.Client;

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

/** One read as the database administrator, who sees every organisation's rows. */
async function administrator<R extends pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  return (await admin.query<R>(text, [...values])).rows;
}

/** How many rows of `table` have `column` = `value`, and `more` if given. */
async function countOf(table: string, column: string, value: string, more = ''): Promise<number> {
  if (!/^[a-z_]+$/.test(table) || !/^[a-z_]+$/.test(column)) throw new Error('unexpected name');
  const rows = await administrator<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.${table} x WHERE x.${column} = $1 ${more}`,
    [value],
  );
  return rows[0]?.n ?? 0;
}

/** The id of the newest audit row, in any organisation or none. */
async function newestAuditRow(): Promise<string> {
  const rows = await administrator<{ id: string }>(
    'SELECT coalesce(max(id), 0)::text AS id FROM public.audit_event',
  );
  return rows[0]?.id ?? '0';
}

/** The audit rows written after row `id`, oldest first, as `action:result` or `action:result:reason`. */
async function auditRowsAfter(id: string): Promise<string[]> {
  const rows = await administrator<{ action: string; result: string; reason: string | null }>(
    `SELECT action, result, detail->>'reason' AS reason
       FROM public.audit_event WHERE id > $1::bigint ORDER BY id`,
    [id],
  );
  return rows.map(
    (row) => `${row.action}:${row.result}${row.reason === null ? '' : `:${row.reason}`}`,
  );
}

const send = (
  operator: Operator,
  method: string,
  path: string,
  json?: unknown,
): Promise<Response> => operator.fetch(path, json === undefined ? { method } : { method, json });

/** The id of a row a POST created. */
async function created(response: Promise<Response>): Promise<string> {
  const answer = await response;
  const text = await answer.text();
  if (answer.status !== 201) throw new Error(`arranging failed: ${String(answer.status)} ${text}`);
  return (JSON.parse(text) as { id: string }).id;
}

/** What a request answered, for one comparison of everything at once. */
type Answered =
  { readonly status: number } | { readonly error: AnsweredErrorCode; readonly message: string };

async function answered(response: Response): Promise<Answered> {
  if (response.status < 400) {
    await response.arrayBuffer();
    return { status: response.status };
  }
  const body = (await response.json()) as { error: { code: AnsweredErrorCode; message: string } };
  return { error: body.error.code, message: body.error.message };
}

/** One row of the constraint table: a pair of requests, and what must come of it. */
interface ConstraintRace {
  /** The registered constraints this pair is the race of. */
  readonly constraints: readonly ConstraintName[];
  /** The route that maps them, the loser. */
  readonly loser: string;
  /** The request that wins. */
  readonly winner: string;
  arrange(): Promise<{
    winner(): Promise<Response>;
    loser(): Promise<Response>;
    /** How many of the thing the pair fights over exist afterwards: one change, not two. */
    changes(): Promise<number>;
  }>;
  /** The winner's status and its one audit row. */
  readonly won: { readonly status: number; readonly audit: string };
  /** The loser's answer. */
  readonly lost: { readonly error: AnsweredErrorCode; readonly message: string };
  /**
   * Who refused the loser: the constraint PostgreSQL raised, or null when the route's own lock
   * made it wait and its own check then saw the winner's change (the constraint did not fire).
   */
  readonly refusedBy: ConstraintName | null;
  /** The audit rows the loser wrote: none unless rule 3 says its refusal is audited. */
  readonly lostAudit?: readonly string[];
  /** `changes()` afterwards: 1 unless given. */
  readonly changes?: number;
  /** The same request in another organisation, sent while the winner holds its locks. */
  bystander?(): Promise<Response>;
}

const PLAYLIST_GONE_FROM_SCHEDULE = 'A playlist in this schedule does not exist or was deleted.';
const PLAYLIST_GONE_FROM_LAYOUT = 'A playlist in this layout does not exist or was deleted.';
const ITEMS_NOT_SAVED = 'The playlist has items that cannot be saved.';

const deletePlaylist = (id: string) => (): Promise<Response> =>
  send(owner, 'DELETE', `/api/playlists/${id}`);
const playlistDeleted = (id: string) => (): Promise<number> =>
  countOf('playlist', 'id', id, 'AND x.deleted_at IS NOT NULL');

/**
 * Every constraint a route maps to an answer (step 26), each with the race of the two requests
 * that could meet at it.
 */
const CONSTRAINT_RACES: readonly ConstraintRace[] = [
  {
    constraints: ['folder_org_name_key'],
    winner: 'POST /api/folders',
    loser: 'POST /api/folders with the same name',
    arrange: () => {
      const name = `Raced folder ${randomUUID()}`;
      const create = (as: Operator) => (): Promise<Response> =>
        send(as, 'POST', '/api/folders', { name });
      CONSTRAINT_BYSTANDERS.set('folder_org_name_key', create(otherOwner));
      return Promise.resolve({
        winner: create(owner),
        loser: create(owner),
        changes: () => countOf('folder', 'name', name, `AND x.org_id = '${org.orgId}'`),
      });
    },
    won: { status: 201, audit: 'folder.create:success' },
    lost: { error: 'conflict', message: 'Another folder already has that name.' },
    refusedBy: 'folder_org_name_key',
    bystander: () => bystanderOf('folder_org_name_key'),
  },
  {
    constraints: ['tag_org_scope_name_key'],
    winner: 'POST /api/tags',
    loser: 'POST /api/tags with the same scope and name',
    arrange: () => {
      const name = `raced-${randomUUID().slice(0, 8)}`;
      const create = (): Promise<Response> =>
        send(owner, 'POST', '/api/tags', { scope: 'media', name });
      return Promise.resolve({
        winner: create,
        loser: create,
        changes: () => countOf('tag', 'name', name),
      });
    },
    won: { status: 201, audit: 'tag.create:success' },
    lost: { error: 'conflict', message: 'Another tag of this kind already has that name.' },
    refusedBy: 'tag_org_scope_name_key',
  },
  {
    constraints: ['media_folder_fk'],
    winner: 'DELETE /api/folders/:id',
    loser: 'PATCH /api/media/:id into that folder',
    arrange: async () => {
      const folder = await created(send(owner, 'POST', '/api/folders', { name: randomUUID() }));
      const image = await readyImage(t, owner);
      return {
        winner: () => send(owner, 'DELETE', `/api/folders/${folder}`),
        loser: () => send(owner, 'PATCH', `/api/media/${image.id}`, { folderId: folder }),
        changes: async () => 1 - (await countOf('folder', 'id', folder)),
      };
    },
    won: { status: 204, audit: 'folder.delete:success' },
    lost: { error: 'not_found', message: 'The folder was not found.' },
    refusedBy: 'media_folder_fk',
  },
  // From here on the route's own lock decides: the loser waits for it, and its own check then
  // sees what the winner did. The constraint stays behind the lock and does not fire.
  {
    constraints: ['media_tag_tag_fk'],
    winner: 'DELETE /api/tags/:id',
    loser: 'PATCH /api/media/:id with that tag',
    arrange: async () => {
      const tag = await created(
        send(owner, 'POST', '/api/tags', { scope: 'media', name: randomUUID().slice(0, 12) }),
      );
      const image = await readyImage(t, owner);
      return {
        winner: () => send(owner, 'DELETE', `/api/tags/${tag}`),
        loser: () => send(owner, 'PATCH', `/api/media/${image.id}`, { tagIds: [tag] }),
        changes: async () => 1 - (await countOf('tag', 'id', tag)),
      };
    },
    won: { status: 204, audit: 'tag.delete:success' },
    lost: { error: 'not_found', message: 'The tag was not found.' },
    refusedBy: null,
  },
  {
    constraints: ['display_tag_tag_fk'],
    winner: 'DELETE /api/tags/:id',
    loser: 'PATCH /api/displays/:id with that tag',
    arrange: async () => {
      const tag = await created(
        send(owner, 'POST', '/api/tags', { scope: 'display', name: randomUUID().slice(0, 12) }),
      );
      const display = await createDisplay(owner, org, 'Tagged meanwhile');
      return {
        winner: () => send(owner, 'DELETE', `/api/tags/${tag}`),
        loser: () => send(owner, 'PATCH', `/api/displays/${display.id}`, { tagIds: [tag] }),
        changes: async () => 1 - (await countOf('tag', 'id', tag)),
      };
    },
    won: { status: 204, audit: 'tag.delete:success' },
    lost: { error: 'not_found', message: 'The tag was not found.' },
    refusedBy: null,
  },
  {
    // The display's FOR SHARE on the playlist waits for the delete, then finds it deleted.
    constraints: ['display_assigned_playlist_fk', 'display_assigned_playlist_guard'],
    winner: 'DELETE /api/playlists/:id',
    loser: 'PATCH /api/displays/:id assigning that playlist',
    arrange: async () => {
      const playlist = await createPlaylist(owner, 'Deleted under an assignment');
      const display = await createDisplay(owner, org, 'Assigned meanwhile');
      return {
        winner: deletePlaylist(playlist),
        loser: () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedPlaylistId: playlist }),
        changes: playlistDeleted(playlist),
      };
    },
    won: { status: 204, audit: 'playlist.delete:success' },
    lost: { error: 'not_found', message: 'The playlist was not found.' },
    refusedBy: null,
  },
  {
    // The delete's FOR UPDATE on the playlist waits for the assignment's FOR SHARE.
    constraints: ['playlist_delete_guard'],
    winner: 'PATCH /api/displays/:id assigning the playlist',
    loser: 'DELETE /api/playlists/:id',
    arrange: async () => {
      const playlist = await createPlaylist(owner, 'Assigned under a delete');
      const display = await createDisplay(owner, org, 'Raced assignment');
      return {
        winner: () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedPlaylistId: playlist }),
        loser: deletePlaylist(playlist),
        changes: () => countOf('display', 'assigned_playlist_id', playlist),
      };
    },
    won: { status: 200, audit: 'display.update:success' },
    lost: {
      error: 'playlist_in_use',
      message: 'This playlist is assigned to a screen. Assign other content to the screen first.',
    },
    refusedBy: null,
  },
  {
    // The publish's FOR SHARE on the playlist (loadPlaylistDrafts) waits for the delete, then
    // finds no live playlist.
    constraints: ['display_assigned_playlist_fk'],
    winner: 'DELETE /api/playlists/:id',
    loser: 'POST /api/playlists/:id/publish, which assigns the playlist',
    arrange: async () => {
      const image = await readyImage(t, owner);
      const playlist = await createPlaylist(owner, 'Deleted under a publish', [
        imageItem(image.id),
      ]);
      const display = await createDisplay(owner, org, 'Published meanwhile');
      return {
        winner: deletePlaylist(playlist),
        loser: () =>
          owner.fetch(`/api/playlists/${playlist}/publish`, {
            method: 'POST',
            json: { displayId: display.id },
            headers: { 'idempotency-key': randomUUID() },
          }),
        changes: playlistDeleted(playlist),
      };
    },
    won: { status: 204, audit: 'playlist.delete:success' },
    lost: { error: 'not_found', message: 'The playlist was not found.' },
    refusedBy: null,
  },
  {
    // The display's FOR SHARE on the schedule waits for the delete, then finds no row.
    constraints: ['display_assigned_schedule_fk'],
    winner: 'DELETE /api/schedules/:id',
    loser: 'PATCH /api/displays/:id assigning that schedule',
    arrange: async () => {
      const playlist = await createPlaylist(owner, 'Under a raced schedule');
      const schedule = await createSchedule(owner, 'Deleted under an assignment', playlist);
      const display = await createDisplay(owner, org, 'Scheduled meanwhile');
      return {
        winner: () => send(owner, 'DELETE', `/api/schedules/${schedule.id}`),
        loser: () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedScheduleId: schedule.id }),
        changes: async () => 1 - (await countOf('schedule', 'id', schedule.id)),
      };
    },
    won: { status: 204, audit: 'schedule.delete:success' },
    lost: { error: 'not_found', message: 'The schedule was not found.' },
    refusedBy: null,
  },
  {
    // The delete's FOR UPDATE on the schedule waits for the assignment's FOR SHARE, then finds
    // the screen that has it.
    constraints: ['display_assigned_schedule_fk'],
    winner: 'PATCH /api/displays/:id assigning the schedule',
    loser: 'DELETE /api/schedules/:id',
    arrange: async () => {
      const playlist = await createPlaylist(owner, 'Under an assigned schedule');
      const schedule = await createSchedule(owner, 'Assigned under a delete', playlist);
      const display = await createDisplay(owner, org, 'Raced schedule');
      return {
        winner: () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedScheduleId: schedule.id }),
        loser: () => send(owner, 'DELETE', `/api/schedules/${schedule.id}`),
        changes: () => countOf('display', 'assigned_schedule_id', schedule.id),
      };
    },
    won: { status: 200, audit: 'display.update:success' },
    lost: {
      error: 'schedule_in_use',
      message: 'This schedule is assigned to a screen. Assign other content to the screen first.',
    },
    refusedBy: null,
  },
  {
    // The display's FOR SHARE on the layout waits for the delete, then finds no row.
    constraints: ['display_assigned_layout_fk'],
    winner: 'DELETE /api/layouts/:id',
    loser: 'PATCH /api/displays/:id assigning that layout',
    arrange: async () => {
      const main = await createPlaylist(owner, 'Main of a raced layout');
      const band = await createPlaylist(owner, 'Band of a raced layout');
      const layout = await createLayout(
        owner,
        'Deleted under an assignment',
        layoutZones(main, band),
      );
      const display = await createDisplay(owner, org, 'Laid out meanwhile');
      return {
        winner: () => send(owner, 'DELETE', `/api/layouts/${layout.id}`),
        loser: () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedLayoutId: layout.id }),
        changes: async () => 1 - (await countOf('layout', 'id', layout.id)),
      };
    },
    won: { status: 204, audit: 'layout.delete:success' },
    lost: { error: 'not_found', message: 'The layout was not found.' },
    refusedBy: null,
  },
  {
    // The delete's FOR UPDATE on the layout waits for the assignment's FOR SHARE, then finds
    // the screen that has it.
    constraints: ['display_assigned_layout_fk'],
    winner: 'PATCH /api/displays/:id assigning the layout',
    loser: 'DELETE /api/layouts/:id',
    arrange: async () => {
      const main = await createPlaylist(owner, 'Main of an assigned layout');
      const band = await createPlaylist(owner, 'Band of an assigned layout');
      const layout = await createLayout(owner, 'Assigned under a delete', layoutZones(main, band));
      const display = await createDisplay(owner, org, 'Raced layout');
      return {
        winner: () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedLayoutId: layout.id }),
        loser: () => send(owner, 'DELETE', `/api/layouts/${layout.id}`),
        changes: () => countOf('display', 'assigned_layout_id', layout.id),
      };
    },
    won: { status: 200, audit: 'display.update:success' },
    lost: {
      error: 'layout_in_use',
      message: 'This layout is assigned to a screen. Assign other content to the screen first.',
    },
    refusedBy: null,
  },
  {
    // The save's FOR SHARE on every playlist it names (saveSchedule) waits for the delete, then
    // finds the default playlist not live.
    constraints: ['schedule_default_playlist_fk', 'schedule_default_playlist_guard'],
    winner: 'DELETE /api/playlists/:id',
    loser: 'POST /api/schedules with that default playlist',
    arrange: async () => {
      const playlist = await createPlaylist(owner, 'Deleted under a schedule');
      const name = `Raced schedule ${randomUUID()}`;
      return {
        winner: deletePlaylist(playlist),
        loser: () =>
          send(owner, 'POST', '/api/schedules', { name, defaultPlaylistId: playlist, events: [] }),
        changes: async () =>
          (await playlistDeleted(playlist)()) + (await countOf('schedule', 'name', name)),
      };
    },
    won: { status: 204, audit: 'playlist.delete:success' },
    lost: { error: 'validation_failed', message: PLAYLIST_GONE_FROM_SCHEDULE },
    refusedBy: null,
  },
  {
    // The same FOR SHARE of saveSchedule, for the playlist of an event.
    constraints: ['schedule_event_playlist_fk', 'schedule_event_playlist_guard'],
    winner: 'DELETE /api/playlists/:id',
    loser: 'POST /api/schedules with an event for that playlist',
    arrange: async () => {
      const kept = await createPlaylist(owner, 'Default of a raced schedule');
      const playlist = await createPlaylist(owner, 'Deleted under an event');
      const name = `Raced events ${randomUUID()}`;
      return {
        winner: deletePlaylist(playlist),
        loser: () =>
          send(owner, 'POST', '/api/schedules', {
            name,
            defaultPlaylistId: kept,
            events: [scheduleEvent(playlist)],
          }),
        changes: async () =>
          (await playlistDeleted(playlist)()) + (await countOf('schedule', 'name', name)),
      };
    },
    won: { status: 204, audit: 'playlist.delete:success' },
    lost: { error: 'validation_failed', message: PLAYLIST_GONE_FROM_SCHEDULE },
    refusedBy: null,
  },
  {
    // The save's FOR SHARE on every playlist of its zones (saveLayout) waits for the delete,
    // then finds one not live.
    constraints: ['layout_zone_playlist_fk', 'layout_zone_playlist_guard'],
    winner: 'DELETE /api/playlists/:id',
    loser: 'POST /api/layouts with a zone for that playlist',
    arrange: async () => {
      const kept = await createPlaylist(owner, 'Main of a raced layout');
      const playlist = await createPlaylist(owner, 'Deleted under a zone');
      const name = `Raced layout ${randomUUID()}`;
      return {
        winner: deletePlaylist(playlist),
        loser: () =>
          send(owner, 'POST', '/api/layouts', { name, zones: layoutZones(kept, playlist) }),
        changes: async () =>
          (await playlistDeleted(playlist)()) + (await countOf('layout', 'name', name)),
      };
    },
    won: { status: 204, audit: 'playlist.delete:success' },
    lost: { error: 'validation_failed', message: PLAYLIST_GONE_FROM_LAYOUT },
    refusedBy: null,
  },
  {
    // The save's FOR KEY SHARE on the media row waits for the delete, then finds no row.
    constraints: ['playlist_item_media_id_org_id_fkey'],
    winner: 'DELETE /api/media/:id',
    loser: 'PUT /api/playlists/:id with that file',
    arrange: async () => {
      const image = await readyImage(t, owner);
      const playlist = await createPlaylist(owner, 'Saved under a media delete');
      const expectedUpdatedAt = await versionOf(owner, `/api/playlists/${playlist}`);
      return {
        winner: () => send(owner, 'DELETE', `/api/media/${image.id}`),
        loser: () =>
          send(owner, 'PUT', `/api/playlists/${playlist}`, {
            name: 'Saved under a media delete',
            items: [imageItem(image.id)],
            expectedUpdatedAt,
          }),
        changes: async () =>
          1 -
          (await countOf('media', 'id', image.id)) +
          (await countOf('playlist_item', 'playlist_id', playlist)),
      };
    },
    won: { status: 204, audit: 'media.delete:success' },
    lost: { error: 'validation_failed', message: ITEMS_NOT_SAVED },
    refusedBy: null,
  },
  {
    // The delete's FOR UPDATE on the media row waits for the save's FOR KEY SHARE, then finds
    // the playlist that uses the file.
    constraints: ['playlist_item_media_id_org_id_fkey'],
    winner: 'PUT /api/playlists/:id with the file',
    loser: 'DELETE /api/media/:id',
    arrange: async () => {
      const image = await readyImage(t, owner);
      const playlist = await createPlaylist(owner, 'Saved before a media delete');
      const expectedUpdatedAt = await versionOf(owner, `/api/playlists/${playlist}`);
      return {
        winner: () =>
          send(owner, 'PUT', `/api/playlists/${playlist}`, {
            name: 'Saved before a media delete',
            items: [imageItem(image.id)],
            expectedUpdatedAt,
          }),
        loser: () => send(owner, 'DELETE', `/api/media/${image.id}`),
        changes: () => countOf('playlist_item', 'media_id', image.id),
      };
    },
    won: { status: 200, audit: 'playlist.update:success' },
    lost: {
      error: 'media_in_use',
      message: 'This file is used in a playlist. Remove it from the playlist first.',
    },
    refusedBy: null,
  },
  {
    // The save's FOR KEY SHARE on the app row (loadAppRecords) waits for the delete, then finds
    // no row.
    constraints: ['playlist_item_app_fk'],
    winner: 'DELETE /api/apps/:id',
    loser: 'PUT /api/playlists/:id with that app',
    arrange: async () => {
      const app = await createApp(owner, CLOCK, `Raced clock ${randomUUID().slice(0, 8)}`);
      const playlist = await createPlaylist(owner, 'Saved under an app delete');
      const expectedUpdatedAt = await versionOf(owner, `/api/playlists/${playlist}`);
      return {
        winner: () => send(owner, 'DELETE', `/api/apps/${app.id}`),
        loser: () =>
          send(owner, 'PUT', `/api/playlists/${playlist}`, {
            name: 'Saved under an app delete',
            items: [appItem(app.id)],
            expectedUpdatedAt,
          }),
        changes: async () =>
          1 -
          (await countOf('app', 'id', app.id)) +
          (await countOf('playlist_item', 'playlist_id', playlist)),
      };
    },
    won: { status: 204, audit: 'app.delete:success' },
    lost: { error: 'validation_failed', message: ITEMS_NOT_SAVED },
    refusedBy: null,
  },
  {
    // The delete's FOR UPDATE on the app row waits for the save's FOR KEY SHARE, then finds the
    // playlist that uses the app.
    constraints: ['playlist_item_app_fk'],
    winner: 'PUT /api/playlists/:id with the app',
    loser: 'DELETE /api/apps/:id',
    arrange: async () => {
      const app = await createApp(owner, CLOCK, `Used clock ${randomUUID().slice(0, 8)}`);
      const playlist = await createPlaylist(owner, 'Saved before an app delete');
      const expectedUpdatedAt = await versionOf(owner, `/api/playlists/${playlist}`);
      return {
        winner: () =>
          send(owner, 'PUT', `/api/playlists/${playlist}`, {
            name: 'Saved before an app delete',
            items: [appItem(app.id)],
            expectedUpdatedAt,
          }),
        loser: () => send(owner, 'DELETE', `/api/apps/${app.id}`),
        changes: () => countOf('playlist_item', 'app_id', app.id),
      };
    },
    won: { status: 200, audit: 'playlist.update:success' },
    lost: {
      error: 'app_in_use',
      message: 'This app is used in a playlist. Remove it from the playlist first.',
    },
    refusedBy: null,
  },
  {
    // A web page's fallback image (CMS-18, 0024). The create's FOR KEY SHARE on the image waits
    // for the delete, then finds no row: the one answer every fallback that is not a ready image
    // of the caller's library gets.
    constraints: ['app_fallback_media_fk'],
    winner: 'DELETE /api/media/:id',
    loser: 'POST /api/web-pages with that image as its fallback',
    arrange: async () => {
      const image = await readyImage(t, owner);
      const name = `Raced web page ${randomUUID()}`;
      return {
        winner: () => send(owner, 'DELETE', `/api/media/${image.id}`),
        loser: () =>
          send(owner, 'POST', '/api/web-pages', webPageBody({ name, fallbackMediaId: image.id })),
        changes: async () =>
          1 - (await countOf('media', 'id', image.id)) + (await countOf('app', 'name', name)),
      };
    },
    won: { status: 204, audit: 'media.delete:success' },
    lost: { error: 'validation_failed', message: 'The web page is not valid.' },
    refusedBy: null,
  },
  {
    // The delete's FOR UPDATE on the image waits for the create's FOR KEY SHARE, then finds the
    // web page that falls back to it.
    constraints: ['app_fallback_media_fk'],
    winner: 'POST /api/web-pages with the image as its fallback',
    loser: 'DELETE /api/media/:id',
    arrange: async () => {
      const image = await readyImage(t, owner);
      const name = `Web page before a media delete ${randomUUID()}`;
      return {
        winner: () =>
          send(owner, 'POST', '/api/web-pages', webPageBody({ name, fallbackMediaId: image.id })),
        loser: () => send(owner, 'DELETE', `/api/media/${image.id}`),
        changes: () => countOf('app', 'fallback_media_id', image.id),
      };
    },
    won: { status: 201, audit: 'app.create:success' },
    lost: {
      error: 'media_in_use',
      message:
        'This image is the fallback image of a web page. Choose another fallback image for the web page first.',
    },
    refusedBy: null,
  },
  {
    // The media side of the publication's key. The publish holds FOR KEY SHARE on the file, so
    // the delete waits, and then the playlist that was published still uses the file. The
    // publish side of this key has no second request that could meet it (a file in a playlist
    // cannot be deleted): see the keyed re-run below.
    constraints: ['publication_asset_media_id_org_id_fkey'],
    winner: 'POST /api/playlists/:id/publish',
    loser: 'DELETE /api/media/:id of a file it publishes',
    arrange: async () => {
      const image = await readyImage(t, owner);
      const playlist = await createPlaylist(owner, 'Published before a media delete', [
        imageItem(image.id),
      ]);
      const display = await createDisplay(owner, org, 'Published under a delete');
      return {
        winner: () =>
          owner.fetch(`/api/playlists/${playlist}/publish`, {
            method: 'POST',
            json: { displayId: display.id },
            headers: { 'idempotency-key': randomUUID() },
          }),
        loser: () => send(owner, 'DELETE', `/api/media/${image.id}`),
        changes: () => countOf('publication_asset', 'media_id', image.id),
      };
    },
    won: { status: 201, audit: 'publication.create:success' },
    lost: {
      error: 'media_in_use',
      message: 'This file is used in a playlist. Remove it from the playlist first.',
    },
    refusedBy: null,
  },
  {
    // Two member changes serialise on the membership lock; the second rename then meets the
    // unique key, which has no check before it.
    constraints: ['membership_org_display_name_key'],
    winner: 'PATCH /api/members/:id with a name',
    loser: 'PATCH /api/members/:id of another member with the same name',
    arrange: async () => {
      const first = await addMember(org, 'viewer', `First ${randomUUID().slice(0, 8)}`);
      const second = await addMember(org, 'viewer', `Second ${randomUUID().slice(0, 8)}`);
      const displayName = `Raced name ${randomUUID().slice(0, 8)}`;
      return {
        winner: () => send(owner, 'PATCH', `/api/members/${first.membershipId}`, { displayName }),
        loser: () => send(owner, 'PATCH', `/api/members/${second.membershipId}`, { displayName }),
        changes: () => countOf('membership', 'display_name', displayName),
      };
    },
    won: { status: 200, audit: 'membership.update:success' },
    lost: {
      error: 'conflict',
      message: 'Another person in this organisation has, or had, this name.',
    },
    refusedBy: 'membership_org_display_name_key',
  },
  {
    // The membership lock (lockMembership) makes the second invite wait; its own check of the
    // address then sees the first.
    constraints: ['member_invite_pending_email_key'],
    winner: 'POST /api/invites',
    loser: 'POST /api/invites for the same address',
    arrange: () => {
      const email = `raced-${randomUUID().slice(0, 8)}@example.com`;
      const invite = (name: string) => (): Promise<Response> =>
        send(owner, 'POST', '/api/invites', { name, email, role: 'viewer' });
      return Promise.resolve({
        winner: invite(`Ida ${randomUUID().slice(0, 8)}`),
        loser: invite(`Ivo ${randomUUID().slice(0, 8)}`),
        changes: () => countOf('member_invite', 'email', email),
      });
    },
    won: { status: 201, audit: 'invite.create:success' },
    lost: { error: 'conflict', message: 'An invite for this address is already waiting.' },
    refusedBy: null,
  },
  {
    // The same membership lock (lockMembership), then the second invite's own check of the name.
    constraints: ['member_invite_pending_name_key'],
    winner: 'POST /api/invites',
    loser: 'POST /api/invites with the same name',
    arrange: () => {
      const name = `Nia ${randomUUID().slice(0, 8)}`;
      const invite = (): Promise<Response> =>
        send(owner, 'POST', '/api/invites', {
          name,
          email: `named-${randomUUID().slice(0, 8)}@example.com`,
          role: 'viewer',
        });
      return Promise.resolve({
        winner: invite,
        loser: invite,
        changes: () => countOf('member_invite', 'name', name),
      });
    },
    won: { status: 201, audit: 'invite.create:success' },
    lost: { error: 'conflict', message: 'Another person in this organisation has this name.' },
    refusedBy: null,
  },
];

/** The bystander of a row, set by its arrange step (it needs the row's own values). */
const CONSTRAINT_BYSTANDERS = new Map<ConstraintName, () => Promise<Response>>();
function bystanderOf(name: ConstraintName): Promise<Response> {
  const request = CONSTRAINT_BYSTANDERS.get(name);
  if (request === undefined) throw new Error(`the row of ${name} arranged no bystander`);
  return request();
}

/**
 * The registered constraints with no row above, and why. A name is here for one of three
 * reasons: no route maps it (nothing answers it, so there is no documented answer to lose a
 * race for); or its race is in another describe of this file; or in another test.
 */
const RACED_ELSEWHERE_OR_NOT: { readonly [Name in ConstraintName]?: string } = {
  billing_account_customer_key:
    'no route maps it: only the staff tool links a Stripe customer (scripts/lib/licence-offers.ts maps it there, tested by tests/integration/provision-member.test.ts)',
  publication_idempotency:
    'the describe "one Idempotency-Key, two requests" below: the key lock decides between two requests, and the index refuses a rival that did not take the lock',
  membership_last_owner:
    'the describe "the last two Owners" below: it needs an organisation of its own, and its loser is refused before the route\'s check or the trigger is reached',
  schedule_event_layout_fk:
    'the describe "a layout in a schedule, against a change to either" below: a save and a deletion in both orders, each held before the write that would take the lock of the key itself',
  display_tag_display_fk:
    'no route maps it: PATCH /api/displays/:id holds the live display FOR UPDATE before it writes its tags, and a deleted screen keeps its row (deleted_at, 0017), so the key cannot fire; the edit that loses to a delete, in the describe "a screen deleted while something else happens to it" below, answers 404',
  media_tag_media_fk:
    'no route maps it: PATCH /api/media/:id holds the media row FOR UPDATE before it writes its tags, so a delete of the file waits for it',
  media_default_duration_images_only:
    'no route maps it: PATCH /api/media/:id checks the kind of the row it holds locked, and a kind never changes',
  member_invite_guard:
    'no route maps it: the cancel route reads the invite under the membership lock; the guard is the last line for SQL of another origin',
  membership_oidc_sub_key:
    'no route maps it: only provisioning inserts a member (scripts/lib/provision.ts maps it there, tested by tests/integration/provision-member.test.ts)',
  membership_removed_final:
    'no route maps it: lockTarget refuses a removed member under the row lock before any write',
};

beforeAll(async () => {
  // Web pages on (CMS-18), for the two races of a web page's fallback image; a map host and
  // wayfinding on (CMS-117), for the races of a map on a screen; manifest version 9, which needs
  // version 8, for the races of a layout in a schedule (CMS-203).
  t = await startTestApp(
    {
      WEB_PAGES_ENABLED: 'true',
      MAP_ORIGIN: 'https://map.tinnox.example',
      MANIFEST_V8_ENABLED: 'true',
      MANIFEST_V9_ENABLED: 'true',
    },
    1000,
    { wrapPool: faults.wrapPool },
  );
  org = await createOrg('Races', { displayName: 'Rae Racer' });
  await switchWebPages(org, true);
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
  otherOrg = await createOrg('Races, the bystander', { displayName: 'Bea Bystander' });
  otherOwner = await signIn(t, otherOrg);
  sql = t.testSql('reading pg_locks and pg_stat_activity, and the rival of a race lost on purpose');
  const url = new URL(need('TEST_DATABASE_MIGRATOR_URL'));
  url.username = 'postgres';
  url.password = encodeURIComponent(need('POSTGRES_SUPERUSER_PASSWORD'));
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await admin.end();
  await t.close();
});

describe('one lost race per constraint a route maps to an answer (step 33, step 26)', () => {
  it('has a race for every registered constraint, or the reason it has none', () => {
    const raced = new Set(CONSTRAINT_RACES.flatMap((row) => row.constraints));
    const missing = Object.keys(CONSTRAINTS)
      .filter((name) => !raced.has(name as ConstraintName))
      .filter((name) => !Object.hasOwn(RACED_ELSEWHERE_OR_NOT, name))
      .map(
        (name) =>
          `No race for the constraint ${name}: when a route maps it to an answer (the constraints option of changeAsOperator), add a row for the two requests that can meet at it to CONSTRAINT_RACES in ${HERE}; when no route maps it, add it to RACED_ELSEWHERE_OR_NOT there with the reason`,
      );
    expect(missing).toEqual([]);
    const both = Object.keys(RACED_ELSEWHERE_OR_NOT).filter((name) =>
      raced.has(name as ConstraintName),
    );
    expect(both, 'a constraint with a row needs no reason for having none').toEqual([]);
    const unknown = Object.keys(RACED_ELSEWHERE_OR_NOT).filter(
      (name) => !Object.hasOwn(CONSTRAINTS, name),
    );
    expect(unknown, 'not a registered constraint any more').toEqual([]);
  });

  for (const row of CONSTRAINT_RACES) {
    const by =
      row.refusedBy === null
        ? 'its own lock and check decide, the constraint does not fire'
        : `PostgreSQL refuses it with ${row.refusedBy}`;
    it(`${row.constraints.join(', ')}: ${row.loser} loses to ${row.winner} and answers ${row.lost.error}: ${by}`, async () => {
      const pair = await row.arrange();
      const mark = await newestAuditRow();
      let bystander: Answered | undefined;
      const { won, lost } = await race(pair.winner, pair.loser, {
        meanwhile: async (winnerPid) => {
          if (row.bystander === undefined) return;
          bystander = await answered(
            await withoutWaitingFor(
              sql,
              winnerPid,
              row.bystander(),
              'another organisation’s request was held up by this organisation’s transaction',
              // The loser.
              { already: 1 },
            ),
          );
        },
      });
      expect({
        won: await answered(won),
        lost: await answered(lost),
        // Every constraint PostgreSQL refused a statement with during the race.
        refusedBy: faults.databaseErrors().map((seen) => seen.constraint),
        audit: await auditRowsAfter(mark),
        changes: await pair.changes(),
      }).toEqual({
        won: { status: row.won.status },
        lost: row.lost,
        refusedBy: row.refusedBy === null ? [] : [row.refusedBy],
        // The winner's row, the bystander's, and nothing of the loser's unless the row says so.
        audit: [
          row.won.audit,
          ...(row.bystander === undefined ? [] : [row.won.audit]),
          ...(row.lostAudit ?? []),
        ],
        changes: row.changes ?? 1,
      });
      // Rule 2: the other organisation answered as if it were alone, while the lock was held.
      if (row.bystander !== undefined) expect(bystander).toEqual({ status: row.won.status });
    });
  }
});

describe('the last two Owners demote each other at once (membership_last_owner)', () => {
  it('the second waits for the first, which ends its sessions, and answers 401: one role change, the organisation keeps an Owner, and the trigger never has to refuse', async () => {
    const pairOrg = await createOrg('Races, two Owners', { displayName: 'Ona First' });
    const first = await signIn(t, pairOrg);
    const other = await addMember(pairOrg, 'owner', 'Otto Second');
    const second = await signIn(t, other);
    const mark = await newestAuditRow();
    // The demotion ends the second Owner's sessions (stage-c.md 1.6), and holds those session
    // rows until it commits: the second Owner's request waits for its own session row at the
    // guard's lookup, before it reaches the membership lock, and then has no session.
    const { won, lost } = await race(
      () => send(first, 'PATCH', `/api/members/${other.membershipId}`, { role: 'admin' }),
      () => send(second, 'PATCH', `/api/members/${pairOrg.membershipId}`, { role: 'admin' }),
    );
    expect(won.status).toBe(200);
    // Not the 409 last_owner of the route's check or of the trigger: neither is reached.
    await expectError(lost, 'unauthenticated');
    expect(faults.databaseErrors()).toEqual([]);
    expect(await auditRowsAfter(mark)).toEqual(['membership.role_change:success']);
    expect(
      await administrator(
        'SELECT role FROM public.membership WHERE org_id = $1 AND removed_at IS NULL ORDER BY role',
        [pairOrg.orgId],
      ),
    ).toEqual([{ role: 'admin' }, { role: 'owner' }]);
  });
});

/** A display with a ready image in a playlist assigned to it: what a publish or a push needs. */
async function publishable(
  as: Operator,
  inOrg: TestOrg,
  name: string,
): Promise<{ displayId: string; playlistId: string; mediaId: string }> {
  const display = await createDisplay(as, inOrg, name);
  const image = await readyImage(t, as);
  const playlistId = await createPlaylist(as, `${name} loop`, [imageItem(image.id)]);
  await assignPlaylist(as, display.id, playlistId);
  return { displayId: display.id, playlistId, mediaId: image.id };
}

const publish = (as: Operator, playlistId: string, displayId: string, key: string) => () =>
  as.fetch(`/api/playlists/${playlistId}/publish`, {
    method: 'POST',
    json: { displayId },
    headers: { 'idempotency-key': key },
  });

const publicationsOf = (displayId: string): Promise<number> =>
  countOf('publication', 'display_id', displayId);

/** The key lock of changeOncePerKey, the first statement of every keyed attempt. */
const AT_KEY_LOCK = (text: string): boolean => text.includes("'tinnox.publish:'");
const AT_PUBLICATION = /^\s*INSERT INTO publication \(/;
const AT_PUBLICATION_ASSET = /^\s*INSERT INTO publication_asset /;

/**
 * A transaction of the test's own that has inserted a publication for `displayId` under `key`
 * without taking the key lock, and has not committed: what the unique index exists to refuse.
 * The row is a copy of the display's publication `like`, under an id of its own.
 */
async function rivalPublication(
  inOrg: TestOrg,
  like: string,
  key: string,
): Promise<{ rival: PoolClient; id: string }> {
  const id = randomUUID();
  const rival = await sql.connect();
  try {
    await rival.query('BEGIN');
    await rival.query("SELECT set_config('app.org_id', $1, true)", [inOrg.orgId]);
    await rival.query(
      `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
       SELECT $2::uuid, org_id, display_id, playlist_id,
              jsonb_set(manifest, '{publicationId}', to_jsonb($2::uuid::text)), $3, created_by
         FROM publication WHERE id = $1 AND org_id = app_org_id()`,
      [like, id, key],
    );
  } catch (error) {
    await rival.query('ROLLBACK').catch(() => undefined);
    rival.release();
    throw error;
  }
  return { rival, id };
}

describe('one Idempotency-Key, two requests (publication_idempotency; TST-9)', () => {
  it('two publishes with one key at once: the second waits for the key lock and replays the first; one publication, one audit row, and another organisation with the same key is not held up', async () => {
    const mine = await publishable(owner, org, 'Keyed publish');
    const theirs = await publishable(otherOwner, otherOrg, 'Keyed publish, bystander');
    const key = randomUUID();
    const mark = await newestAuditRow();
    let bystander: Response | undefined;
    const { won, lost } = await race(
      publish(owner, mine.playlistId, mine.displayId, key),
      publish(owner, mine.playlistId, mine.displayId, key),
      {
        locktype: 'advisory',
        // Rule 2: the same key in another organisation is another key.
        meanwhile: async (winnerPid) => {
          bystander = await withoutWaitingFor(
            sql,
            winnerPid,
            publish(otherOwner, theirs.playlistId, theirs.displayId, key)(),
            'another organisation’s publish under the same Idempotency-Key was held up',
            // The loser.
            { already: 1 },
          );
        },
      },
    );
    expect(won.status).toBe(201);
    const first = (await won.json()) as { publicationId: string; replayed: boolean };
    expect(first.replayed).toBe(false);
    expect(lost.status).toBe(200);
    expect(await lost.json()).toEqual({ ...first, replayed: true });
    expect(bystander?.status).toBe(201);
    const other = (await bystander?.json()) as { publicationId: string; replayed: boolean };
    expect(other.replayed).toBe(false);
    expect(other.publicationId).not.toBe(first.publicationId);
    expect(await publicationsOf(mine.displayId)).toBe(1);
    expect(await publicationsOf(theirs.displayId)).toBe(1);
    // The lock decided: the index refused nobody.
    expect(faults.databaseErrors()).toEqual([]);
    expect(await auditRowsAfter(mark)).toEqual([
      'publication.create:success',
      'publication.create:success',
    ]);
  });

  it('two pushes with one key at once: the second waits for the key lock and returns the first one’s publication; one publication, one audit row', async () => {
    const mine = await publishable(owner, org, 'Keyed push');
    const key = randomUUID();
    const mark = await newestAuditRow();
    const { won, lost } = await race(
      () => push(owner, [mine.displayId], key),
      () => push(owner, [mine.displayId], key),
      { locktype: 'advisory' },
    );
    expect(won.status).toBe(200);
    expect(lost.status).toBe(200);
    const first = (await won.json()) as { results: { publicationId: string; outcome: string }[] };
    expect(first.results).toMatchObject([{ displayId: mine.displayId, outcome: 'published' }]);
    expect(await lost.json()).toEqual(first);
    expect(await publicationsOf(mine.displayId)).toBe(1);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await auditRowsAfter(mark)).toEqual(['publication.create:success']);
  });

  it.each([
    [
      'publish',
      (p: { playlistId: string; displayId: string }, key: string) =>
        publish(owner, p.playlistId, p.displayId, key)(),
    ],
    [
      'push',
      (p: { playlistId: string; displayId: string }, key: string) =>
        push(owner, [p.displayId], key),
    ],
  ] as const)(
    'a %s that really loses the key’s unique index to a rival that took no key lock runs once more and replays the rival’s publication: nothing of its own is stored or audited',
    async (_, request) => {
      const mine = await publishable(owner, org, 'Lost key race');
      const before = (await (
        await publish(owner, mine.playlistId, mine.displayId, randomUUID())()
      ).json()) as { publicationId: string };
      // The playlist changes after that publication, so a push has something to publish too.
      const edited = await replaceDocument(owner, `/api/playlists/${mine.playlistId}`, {
        name: 'Lost key race loop',
        items: [imageItem(mine.mediaId, 7)],
      });
      expect(edited.status).toBe(200);
      const key = randomUUID();
      const { rival, id } = await rivalPublication(org, before.publicationId, key);
      const mark = await newestAuditRow();
      let response: Response;
      try {
        const fault = faults.arm({ mode: 'unique-violation', at: AT_PUBLICATION, rival });
        response = await request(mine, key);
        // A fault that never struck shows nothing: the request did not reach the insert.
        fault.disarm();
        expect(await fault.delivered).toMatchObject({ sqlstate: '23505' });
      } finally {
        await rival.query('ROLLBACK').catch(() => undefined);
        rival.release();
      }
      // PostgreSQL refused the first attempt with the key's index, and nothing else.
      expect(faults.databaseErrors().map((seen) => seen.constraint)).toEqual([
        'publication_idempotency',
      ]);
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        publicationId?: string;
        replayed?: boolean;
        results?: { publicationId: string; outcome: string }[];
      };
      expect(body.publicationId ?? body.results?.[0]?.publicationId).toBe(id);
      if (body.results === undefined) expect(body.replayed).toBe(true);
      // The earlier publication and the rival's: the request made none.
      expect(await publicationsOf(mine.displayId)).toBe(2);
      expect(await auditRowsAfter(mark)).toEqual([]);
    },
  );

  // TST-9, the answer of the keyed re-run to a media foreign key (BEH-5 of the group C review:
  // the second attempt carries the route's constraint map, where it once answered a raw 500).
  // PINNED BY INJECTION, because the 409 this mapping gives is unreachable: no requests, in any
  // order, make PostgreSQL raise the media foreign key on the re-run. (1) The re-run runs
  // because the key's index refused the first attempt, so a publication with the key is
  // committed, and a publication is immutable for every role (publication_immutable): the re-run
  // finds it and replays, and inserts no asset row. (2) Were it to publish, it holds FOR KEY
  // SHARE on every file it publishes, so no transaction can delete one under it. (3) An asset
  // row for any other file is refused first by publication_asset_guard (23001, no constraint
  // name). So both errors below are the test's own, sent in place of the statement
  // (`never-sent`) with the SQLSTATE and constraint name PostgreSQL would give them. What this
  // pins is only that the second attempt applies the map; it is not evidence that the answer
  // can occur. The plan asks for this violation "driven through PostgreSQL" (step 33, inherited
  // from group C), which cannot be done; whether the mapping stays is Michael's to decide.
  it.each([
    [
      'publish',
      'A file, app or screen used by this playlist changed meanwhile. Try again.',
      (p: { playlistId: string; displayId: string }, key: string) =>
        publish(owner, p.playlistId, p.displayId, key)(),
    ],
    [
      'push',
      "Something used by a screen's assigned content changed meanwhile. Nothing is lost: try again.",
      (p: { playlistId: string; displayId: string }, key: string) =>
        push(owner, [p.displayId], key),
    ],
  ] as const)(
    // Unreachable through PostgreSQL; Michael decides whether it stays: residual RES-45 in
    // docs/security/controls.json.
    'pins by injection: a %s whose keyed re-run meets the media foreign key answers 409 conflict, and stores and audits nothing (TST-9)',
    async (_, message, request) => {
      const mine = await publishable(owner, org, 'Keyed re-run');
      const mark = await newestAuditRow();
      const violation = (code: string, constraint: string): Error =>
        Object.assign(new pg.DatabaseError('a refusal the test made up', 0, 'error'), {
          code,
          constraint,
        });
      const lostKey = faults.arm({
        mode: 'never-sent',
        at: AT_PUBLICATION,
        error: violation('23505', 'publication_idempotency'),
      });
      let keyLocks = 0;
      const rerun = faults.hold((text) => AT_KEY_LOCK(text) && ++keyLocks === 2);
      const answering = request(mine, randomUUID());
      // The second attempt has begun: only now is the foreign key armed, for its asset rows.
      await reachedBefore(rerun, answering, 'the keyed request');
      await lostKey.delivered;
      const gone = faults.arm({
        mode: 'never-sent',
        at: AT_PUBLICATION_ASSET,
        error: violation('23503', 'publication_asset_media_id_org_id_fkey'),
      });
      rerun.release();
      const response = await answering;
      gone.disarm();
      await gone.delivered;
      expect((await expectError(response, 'conflict')).message).toBe(message);
      expect(keyLocks).toBe(2);
      expect(await publicationsOf(mine.displayId)).toBe(0);
      expect(await auditRowsAfter(mark)).toEqual([]);
    },
  );
});

interface Pairing {
  readonly pairingId: string;
  readonly code: string;
  readonly pollingToken: string;
}
async function newPairing(): Promise<Pairing> {
  const response = await fetch(`${t.url}/player/pairing`, { method: 'POST' });
  if (response.status !== 201) throw new Error(`pairing create failed: ${response.status}`);
  return (await response.json()) as Pairing;
}
const poll = async (pairing: Pairing): Promise<{ status: string }> =>
  (await (
    await fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
      headers: { authorization: `Bearer ${pairing.pollingToken}` },
    })
  ).json()) as { status: string };

async function pairedDisplay(name: string): Promise<{ id: string; player: PairedPlayer }> {
  const display = await createDisplay(owner, org, name);
  return { id: display.id, player: await pairPlayer(t, owner, display.id) };
}
const revoke = (displayId: string) => (): Promise<Response> =>
  send(owner, 'POST', `/api/displays/${displayId}/revoke-player`);
const reset = (player: PairedPlayer) => (): Promise<Response> =>
  fetch(`${t.url}/player/registration`, { method: 'DELETE', headers: player.headers });
const claim = (displayId: string, pairing: Pairing) => (): Promise<Response> =>
  send(owner, 'POST', `/api/displays/${displayId}/claim`, { code: pairing.code });
/** The display's registrations: how many are active, and why the others ended. */
const registrations = (displayId: string): Promise<{ active: boolean; reason: string | null }[]> =>
  administrator(
    `SELECT revoked_at IS NULL AS active, revoked_reason AS reason
       FROM public.player_registration WHERE display_id = $1 ORDER BY created_at, id`,
    [displayId],
  );
const manifestStatus = async (player: PairedPlayer): Promise<number> =>
  (await fetch(`${t.url}/player/manifest`, { headers: player.headers })).status;

describe('revocations that meet (section 4.2: revoke against revoke, against a reset, against a claim)', () => {
  it('two operator revokes of one screen at once: the second waits and finds no player; one registration ended once, and each attempt has its audit row (D3)', async () => {
    const display = await pairedDisplay('Revoked twice');
    const mark = await newestAuditRow();
    const { won, lost } = await race(revoke(display.id), revoke(display.id));
    expect(won.status).toBe(200);
    expect(await won.json()).toMatchObject({
      revokedRegistrationId: display.player.registrationId,
    });
    expect(lost.status).toBe(200);
    expect(await lost.json()).toMatchObject({ revokedRegistrationId: null });
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'player.revoke:success:operator',
      'player.revoke:success:operator',
    ]);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('an operator revoke against a player’s reset that is committing: the revoke waits, finds the registration ended and ends nothing; the reason stays player_reset', async () => {
    const display = await pairedDisplay('Reset, then revoked');
    const mark = await newestAuditRow();
    const { won, lost } = await race(reset(display.player), revoke(display.id));
    expect(won.status).toBe(204);
    expect(lost.status).toBe(200);
    expect(await lost.json()).toMatchObject({ revokedRegistrationId: null });
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'player_reset' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'player.revoke:success:player_reset',
      'player.revoke:success:operator',
    ]);
  });

  it('a player’s reset against an operator revoke that is committing: the reset waits, finds itself revoked, answers 204 and writes nothing; one audit row', async () => {
    const display = await pairedDisplay('Revoked, then reset');
    const mark = await newestAuditRow();
    const { won, lost } = await race(revoke(display.id), reset(display.player));
    expect(won.status).toBe(200);
    expect(lost.status).toBe(204);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual(['player.revoke:success:operator']);
  });

  it('an operator revoke against a claim that is committing: the revoke waits and then cancels that claim, so the new player collects nothing and the screen has no active registration', async () => {
    const display = await pairedDisplay('Claimed, then revoked');
    const pairing = await newPairing();
    const mark = await newestAuditRow();
    const { won, lost } = await race(claim(display.id, pairing), revoke(display.id));
    expect(won.status).toBe(200);
    expect(await won.json()).toMatchObject({
      replacedRegistrationId: display.player.registrationId,
    });
    expect(lost.status).toBe(200);
    // The claim had already ended the old player; the revoke ended the claim.
    expect(await lost.json()).toEqual({ revokedRegistrationId: null, cancelledPairingCount: 1 });
    expect(await poll(pairing)).toEqual({ status: 'expired' });
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'replaced' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'pairing.claim:success',
      'player.revoke:success:replaced',
      'player.revoke:success:operator',
    ]);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('a claim against an operator revoke that is committing: the claim waits and then pairs a screen that has no player; never a second active registration', async () => {
    const display = await pairedDisplay('Revoked, then claimed');
    const pairing = await newPairing();
    const mark = await newestAuditRow();
    const { won, lost } = await race(revoke(display.id), claim(display.id, pairing));
    expect(won.status).toBe(200);
    expect(await won.json()).toMatchObject({
      revokedRegistrationId: display.player.registrationId,
    });
    expect(lost.status).toBe(200);
    // Nothing left for the claim to replace.
    expect(await lost.json()).toMatchObject({ replacedRegistrationId: null });
    expect(await poll(pairing)).toMatchObject({ status: 'claimed' });
    expect(await registrations(display.id)).toEqual([
      { active: false, reason: 'operator' },
      { active: true, reason: null },
    ]);
    expect(await auditRowsAfter(mark)).toEqual([
      'player.revoke:success:operator',
      'pairing.claim:success',
      'pairing.complete:success',
    ]);
  });
});

describe('a single-session sign-out against a request in flight (section 4.2)', () => {
  const folders = (name: string): Promise<number> => countOf('folder', 'name', name);

  // An Observation for review: residual RES-42 in docs/security/controls.json.
  it('a write already past its role check finishes after the sign-out has committed, which did not wait for it; the next request with that session answers 401 (RES-42)', async () => {
    const member = await addMember(org, 'editor', `Flo ${randomUUID().slice(0, 8)}`);
    const session = await signIn(t, member);
    const name = `In flight ${randomUUID()}`;
    const mark = await newestAuditRow();
    // The write is stopped before its audit row: its role check is done, its folder inserted.
    const held = faults.hold(AT_AUDIT);
    const writing = send(session, 'POST', '/api/folders', { name });
    const writer = await reachedBefore(held, writing, 'the write in flight');
    const signedOut = await withoutWaitingFor(
      sql,
      writer,
      send(session, 'POST', '/api/auth/logout'),
      'the sign-out waited for the member’s request in flight',
    );
    expect(signedOut.status).toBe(200);
    held.release();
    // The stated window, as for a device (D8): a request past its check finishes its one
    // transaction; nothing reads the session again inside it.
    expect((await writing).status).toBe(201);
    expect(await folders(name)).toBe(1);
    await expectError(
      await send(session, 'POST', '/api/folders', { name: randomUUID() }),
      'unauthenticated',
    );
    expect(await auditRowsAfter(mark)).toEqual(['auth.logout:success', 'folder.create:success']);
  });

  it('a write sent while the sign-out is committing waits at the session lookup and answers 401: nothing is written', async () => {
    const member = await addMember(org, 'editor', `Sol ${randomUUID().slice(0, 8)}`);
    const session = await signIn(t, member);
    const name = `After the sign-out ${randomUUID()}`;
    const mark = await newestAuditRow();
    const { won, lost } = await race(
      () => send(session, 'POST', '/api/auth/logout'),
      () => send(session, 'POST', '/api/folders', { name }),
    );
    expect(won.status).toBe(200);
    await expectError(lost, 'unauthenticated');
    expect(await folders(name)).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual(['auth.logout:success']);
  });
});

/** A fresh display tag for each race in the shared organisation. */
const displayTag = (): Promise<string> =>
  created(send(owner, 'POST', '/api/tags', { scope: 'display', name: randomUUID().slice(0, 12) }));

/** What is left of a screen: whether it is deleted, and what it still has assigned or tagged. */
async function screen(
  displayId: string,
): Promise<{ deleted: boolean; assigned: number; tags: number } | undefined> {
  const rows = await administrator<{ deleted: boolean; assigned: number; tags: number }>(
    `SELECT d.deleted_at IS NOT NULL AS deleted,
            num_nonnulls(d.assigned_playlist_id, d.assigned_schedule_id, d.assigned_layout_id) AS assigned,
            (SELECT count(*)::int FROM public.display_tag dt WHERE dt.display_id = d.id) AS tags
       FROM public.display d WHERE d.id = $1`,
    [displayId],
  );
  return rows[0];
}
/** A deleted screen: the row kept, nothing assigned to it, no tag on it (0017). */
const DELETED = { deleted: true, assigned: 0, tags: 0 };
const LIVE = { deleted: false };
const SCREEN_GONE = { error: 'not_found', message: 'The screen was not found.' };

/** What the screen's delete recorded: the claims it cancelled and the registration it revoked. */
async function deleteRecorded(displayId: string): Promise<unknown> {
  const rows = await administrator<{ detail: unknown }>(
    `SELECT detail FROM public.audit_event
      WHERE action = 'display.delete' AND object_id::text = $1 ORDER BY id`,
    [displayId],
  );
  return rows.map((row) => row.detail);
}

/*
 * Left out on purpose: the e-mail alert check (apps/api/src/alerts.ts) against a delete. Its
 * insert of an episode takes a share of the display row, so it would wait for a delete that is
 * committing and then open an episode for the deleted screen: the stray e-mail its stated
 * shortcut accepts for any revocation that commits during a run ("settings and the active
 * registration are read once per organisation per run"), and the next run closes that episode
 * silently (display-alerts.test.ts, "closes the open episode of a deleted screen silently"). No
 * race is written because the check runs over every organisation of the shared test database
 * and a hold cannot tell its transactions apart by statement text, so the winner could be
 * another file's organisation.
 */
describe('a screen deleted while something else happens to it (CMS-41, migration 0017)', () => {
  const remove = (displayId: string) => (): Promise<Response> =>
    send(owner, 'DELETE', `/api/displays/${displayId}`);
  /** The poll of the player that asked for `pairing`: for a claimed session, the collection. */
  const collect = (pairing: Pairing) => (): Promise<Response> =>
    fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
      headers: { authorization: `Bearer ${pairing.pollingToken}` },
    });
  /**
   * A report of a player. The first inserts the screen's delivery row, whose foreign key takes a
   * share of the display row; a later one inserts no delivery row, and meets the display row only
   * when its history row is kept (one per display in ten seconds), whose foreign key takes that
   * share. That share is where a report meets a delete, which holds the row FOR UPDATE.
   */
  const heartbeat =
    (displayId: string, player: PairedPlayer, seq = 1) =>
    (): Promise<Response> =>
      fetch(`${t.url}/player/heartbeat`, {
        method: 'POST',
        headers: { ...player.headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          schemaVersion: 1,
          seq,
          sentAt: new Date().toISOString(),
          displayId,
          downloadedPublicationId: null,
          activePublicationId: null,
          activeItemIndex: null,
          playerState: 'idle',
          staging: null,
          errors: [],
          player: { version: 'integration-test', storagePersisted: null, online: true },
        }),
      });
  /** The heartbeat's history row, its last write. */
  const AT_HEARTBEAT_LOG = /^\s*INSERT INTO heartbeat_log/;
  /** What the screen's player last reported, as stored. */
  const reported = (
    displayId: string,
  ): Promise<{ registration: string | null; seq: string | null; desired: string | null }[]> =>
    administrator(
      `SELECT reporting_registration_id AS registration, last_seq::text AS seq,
              desired_publication_id AS desired
         FROM public.display_delivery WHERE display_id = $1`,
      [displayId],
    );

  it('two deletes of one screen at once: the second waits for the screen’s pairing lock and answers 404; one delete, one audit row', async () => {
    const display = await pairedDisplay('Deleted twice');
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), remove(display.id), {
      locktype: 'advisory',
    });
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual(SCREEN_GONE);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('an edit that is committing against a delete: the delete waits for the display row, then takes off the tag the edit put on', async () => {
    const display = await createDisplay(owner, org, 'Edited, then deleted');
    const tag = await displayTag();
    const mark = await newestAuditRow();
    const { won, lost } = await race(
      () => send(owner, 'PATCH', `/api/displays/${display.id}`, { name: 'Renamed', tagIds: [tag] }),
      remove(display.id),
    );
    expect(won.status).toBe(200);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await deleteRecorded(display.id)).toMatchObject([{ tagCount: 1 }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'display.update:success',
      'display.delete:success',
    ]);
  });

  it('an edit against a delete that is committing: the edit waits for the display row and answers 404; no tag is written, and neither display_tag_display_fk nor display_deleted_guard has to refuse it', async () => {
    const display = await createDisplay(owner, org, 'Deleted, then edited');
    const tag = await displayTag();
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), () =>
      send(owner, 'PATCH', `/api/displays/${display.id}`, { name: 'Back again', tagIds: [tag] }),
    );
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual(SCREEN_GONE);
    // The edit's own lock and check decided: PostgreSQL refused nothing.
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await countOf('display', 'name', 'Back again', `AND x.id = '${display.id}'`)).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
  });

  // Its keyed repeat answers replayed, where a keyed push repeat answers 404: residual RES-43
  // in docs/security/controls.json.
  it('a publish that is committing against a delete: the delete waits for the display row; the publication stays, as publications do, and the screen is deleted with nothing assigned (RES-43)', async () => {
    const mine = await publishable(owner, org, 'Published, then deleted');
    const key = randomUUID();
    const mark = await newestAuditRow();
    const { won, lost } = await race(
      publish(owner, mine.playlistId, mine.displayId, key),
      remove(mine.displayId),
    );
    expect(won.status).toBe(201);
    const { publicationId } = (await won.json()) as { publicationId: string };
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(mine.displayId)).toEqual(DELETED);
    expect(await publicationsOf(mine.displayId)).toBe(1);
    // The delete does not touch the pointer (U-14): it still names what was published.
    expect(await reported(mine.displayId)).toMatchObject([{ desired: publicationId }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'publication.create:success',
      'display.delete:success',
    ]);
    // PINNED, as found (Observation), not decided: a repeat of that publish, with its key,
    // replays the publication of a screen that is now deleted, where every other request for
    // the screen answers 404. changeOncePerKey looks the key up before it locks the display; a
    // push looks its screens up first, and its repeat answers 404 (the next test).
    const repeat = await publish(owner, mine.playlistId, mine.displayId, key)();
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toMatchObject({ publicationId, replayed: true });
    expect(
      await answered(await publish(owner, mine.playlistId, mine.displayId, randomUUID())()),
    ).toEqual(SCREEN_GONE);
    // The playlist the screen had is free to go.
    expect((await deletePlaylist(mine.playlistId)()).status).toBe(204);
  });

  it('a push that is committing against a delete: the delete waits for the display row; the publication stays, and a repeat of the push with its key answers 404', async () => {
    const mine = await publishable(owner, org, 'Pushed, then deleted');
    const key = randomUUID();
    const mark = await newestAuditRow();
    const { won, lost } = await race(
      () => push(owner, [mine.displayId], key),
      remove(mine.displayId),
    );
    expect(won.status).toBe(200);
    expect(await won.json()).toMatchObject({
      results: [{ displayId: mine.displayId, outcome: 'published' }],
    });
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(mine.displayId)).toEqual(DELETED);
    expect(await publicationsOf(mine.displayId)).toBe(1);
    expect(await auditRowsAfter(mark)).toEqual([
      'publication.create:success',
      'display.delete:success',
    ]);
    // The push reads its screens before the key: the repeat does not replay.
    expect(await answered(await push(owner, [mine.displayId], key))).toEqual(SCREEN_GONE);
  });

  it('a publish against a delete that is committing: the publish waits for the display row and answers 404; nothing is published or audited', async () => {
    const mine = await publishable(owner, org, 'Deleted, then published');
    const mark = await newestAuditRow();
    const { won, lost } = await race(
      remove(mine.displayId),
      publish(owner, mine.playlistId, mine.displayId, randomUUID()),
    );
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual(SCREEN_GONE);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(mine.displayId)).toEqual(DELETED);
    expect(await publicationsOf(mine.displayId)).toBe(0);
    expect(await reported(mine.displayId)).toEqual([]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
  });

  it('a push of two screens against a delete of the second that is committing: the push waits at the second and answers 404 without results; the first stays published (the stated shortcut of routes/push.ts)', async () => {
    const kept = await publishable(owner, org, 'Pushed and kept');
    const gone = await publishable(owner, org, 'Deleted under a push');
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(gone.displayId), () =>
      push(owner, [kept.displayId, gone.displayId], randomUUID()),
    );
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual(SCREEN_GONE);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(gone.displayId)).toEqual(DELETED);
    expect(await publicationsOf(gone.displayId)).toBe(0);
    // Each screen is a transaction of its own: the first had committed before the push waited.
    expect(await screen(kept.displayId)).toMatchObject(LIVE);
    expect(await publicationsOf(kept.displayId)).toBe(1);
    // The delete's row was written first; it committed after the first screen's publication.
    expect(await auditRowsAfter(mark)).toEqual([
      'display.delete:success',
      'publication.create:success',
    ]);
  });

  it('a claim that is committing against a delete: the delete waits for the pairing lock and then cancels that claim, so the new player collects nothing', async () => {
    const display = await pairedDisplay('Claimed, then deleted');
    const pairing = await newPairing();
    const mark = await newestAuditRow();
    const { won, lost } = await race(claim(display.id, pairing), remove(display.id), {
      locktype: 'advisory',
    });
    expect(won.status).toBe(200);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    // The claim had ended the old player; the delete ended the claim.
    expect(await deleteRecorded(display.id)).toMatchObject([
      { cancelledPairingIds: [pairing.pairingId], revokedRegistrationId: null },
    ]);
    expect(await poll(pairing)).toEqual({ status: 'expired' });
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'replaced' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'pairing.claim:success',
      'player.revoke:success:replaced',
      'display.delete:success',
    ]);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('a claim against a delete that is committing: the claim waits for the pairing lock, reads the screen again and answers 404; the code is not used up and no wrong attempt is counted', async () => {
    const display = await pairedDisplay('Deleted, then claimed');
    const other = await createDisplay(owner, org, 'Claimed instead');
    const pairing = await newPairing();
    const wrongAttempts = (): Promise<number> =>
      countOf('pairing_claim_failure', 'membership_id', org.membershipId);
    const wrongBefore = await wrongAttempts();
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), claim(display.id, pairing), {
      locktype: 'advisory',
    });
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual(SCREEN_GONE);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await wrongAttempts()).toBe(wrongBefore);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    // The code still pairs another screen.
    expect(await poll(pairing)).toMatchObject({ status: 'pending' });
    expect((await claim(other.id, pairing)()).status).toBe(200);
  });

  it('a collection that is committing against a delete: the delete waits for the pairing session row and then revokes the registration the collection made; the credential the player was given answers 401', async () => {
    const display = await createDisplay(owner, org, 'Collected, then deleted');
    const pairing = await newPairing();
    expect((await claim(display.id, pairing)()).status).toBe(200);
    const mark = await newestAuditRow();
    const { won, lost } = await race(collect(pairing), remove(display.id));
    expect(won.status).toBe(200);
    const collected = (await won.json()) as {
      status: string;
      deviceToken: string;
      registrationId: string;
    };
    expect(collected.status).toBe('claimed');
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    // Nothing was left to cancel: the claim was collected. The registration it made is ended.
    expect(await deleteRecorded(display.id)).toMatchObject([
      { cancelledPairingIds: [], revokedRegistrationId: collected.registrationId },
    ]);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'pairing.complete:success',
      'display.delete:success',
    ]);
    const manifest = await fetch(`${t.url}/player/manifest`, {
      headers: { authorization: `Bearer ${collected.deviceToken}` },
    });
    await expectError(manifest, 'device_revoked');
  });

  it('a collection against a delete that is committing: the poll waits for the pairing session row the delete cancelled and answers expired; no player is made', async () => {
    const display = await createDisplay(owner, org, 'Deleted, then collected');
    const pairing = await newPairing();
    expect((await claim(display.id, pairing)()).status).toBe(200);
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), collect(pairing));
    expect(won.status).toBe(204);
    expect(lost.status).toBe(200);
    expect(await lost.json()).toEqual({ status: 'expired' });
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await deleteRecorded(display.id)).toMatchObject([
      { cancelledPairingIds: [pairing.pairingId], revokedRegistrationId: null },
    ]);
    expect(await registrations(display.id)).toEqual([]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
  });

  it('an operator revoke that is committing against a delete: the delete waits for the pairing lock and finds no player left to end; the registration is ended once', async () => {
    const display = await pairedDisplay('Revoked, then deleted');
    const mark = await newestAuditRow();
    const { won, lost } = await race(revoke(display.id), remove(display.id), {
      locktype: 'advisory',
    });
    expect(won.status).toBe(200);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await deleteRecorded(display.id)).toMatchObject([{ revokedRegistrationId: null }]);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'player.revoke:success:operator',
      'display.delete:success',
    ]);
  });

  it('an operator revoke against a delete that is committing: the revoke waits for the pairing lock and answers 404; the delete had ended the player, and the revoke writes nothing', async () => {
    const display = await pairedDisplay('Deleted, then revoked');
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), revoke(display.id), {
      locktype: 'advisory',
    });
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual(SCREEN_GONE);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('a player’s reset that is committing against a delete: the delete waits for the registration row the reset ended, finds no player left to end and deletes the screen; the reason stays player_reset', async () => {
    const display = await pairedDisplay('Reset, then deleted');
    const mark = await newestAuditRow();
    const { won, lost } = await race(reset(display.player), remove(display.id));
    expect(won.status).toBe(204);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await deleteRecorded(display.id)).toMatchObject([{ revokedRegistrationId: null }]);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'player_reset' }]);
    expect(await auditRowsAfter(mark)).toEqual([
      'player.revoke:success:player_reset',
      'display.delete:success',
    ]);
  });

  it('a player’s reset against a delete that is committing: past its credential lookup, the reset waits for the registration row the delete ended, finds itself revoked, answers 204 and writes nothing', async () => {
    const display = await pairedDisplay('Deleted, then reset');
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), reset(display.player));
    expect(won.status).toBe(204);
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await deleteRecorded(display.id)).toMatchObject([
      { revokedRegistrationId: display.player.registrationId },
    ]);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  // Rows nothing reads, left for a deleted screen: residual RES-44 in docs/security/controls.json.
  it('a player’s first report that is committing against a delete: the delete waits for the display row; the report is stored for a screen that is then deleted, and the player’s next request answers 401 (RES-44)', async () => {
    const display = await pairedDisplay('Reported, then deleted');
    const mark = await newestAuditRow();
    const { won, lost } = await race(heartbeat(display.id, display.player), remove(display.id), {
      wrote: AT_HEARTBEAT_LOG,
    });
    expect(won.status).toBe(200);
    expect(await won.json()).toMatchObject({ accepted: true, ignoredReason: null });
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await reported(display.id)).toEqual([
      { registration: display.player.registrationId, seq: '1', desired: null },
    ]);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    // A heartbeat is telemetry (D3): only the delete is audited.
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('a player’s first report against a delete that is committing: past its credential lookup, it waits for the display row, stores nothing of a revoked registration and still answers accepted (D8; Michael, 25 Nov 2026); the next request answers 401', async () => {
    const display = await pairedDisplay('Deleted, then reported');
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), heartbeat(display.id, display.player));
    expect(won.status).toBe(204);
    expect(lost.status).toBe(200);
    expect(await lost.json()).toMatchObject({ accepted: true, ignoredReason: null });
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    // The delivery row the report made holds no report: its registration was no longer active.
    expect(await reported(display.id)).toEqual([{ registration: null, seq: null, desired: null }]);
    expect(await countOf('heartbeat_log', 'display_id', display.id)).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    await expectError(await heartbeat(display.id, display.player)(), 'device_revoked');
  });

  /**
   * A screen whose player has reported once, with that report's history row made older than the
   * sampling interval, so that the next report keeps a history row: the write by which a later
   * report meets the display row. Within the interval a later report keeps none, takes no lock a
   * delete holds and commits without waiting, as the D8 window allows.
   */
  async function reportedOnce(name: string): Promise<{ id: string; player: PairedPlayer }> {
    const display = await pairedDisplay(name);
    expect((await heartbeat(display.id, display.player)()).status).toBe(200);
    await admin.query(
      `UPDATE public.heartbeat_log SET received_at = received_at - interval '1 minute'
        WHERE display_id = $1`,
      [display.id],
    );
    return display;
  }

  it('a player’s later report that is committing against a delete: the delete waits for the display row the report’s history row shares; the report is stored for a screen that is then deleted, and the player’s next request answers 401', async () => {
    const display = await reportedOnce('Reported again, then deleted');
    const mark = await newestAuditRow();
    const { won, lost } = await race(heartbeat(display.id, display.player, 2), remove(display.id), {
      wrote: AT_HEARTBEAT_LOG,
    });
    expect(won.status).toBe(200);
    expect(await won.json()).toMatchObject({ accepted: true, ignoredReason: null });
    expect(lost.status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    expect(await reported(display.id)).toEqual([
      { registration: display.player.registrationId, seq: '2', desired: null },
    ]);
    expect(await countOf('heartbeat_log', 'display_id', display.id)).toBe(2);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    expect(await manifestStatus(display.player)).toBe(401);
  });

  it('a player’s later report against a delete that is committing: past its credential lookup, it stores its report before it waits for the display row at its history row, and answers accepted (D8); the next request answers 401', async () => {
    const display = await reportedOnce('Deleted, then reported again');
    const mark = await newestAuditRow();
    const { won, lost } = await race(remove(display.id), heartbeat(display.id, display.player, 2));
    expect(won.status).toBe(204);
    expect(lost.status).toBe(200);
    expect(await lost.json()).toMatchObject({ accepted: true, ignoredReason: null });
    expect(faults.databaseErrors()).toEqual([]);
    expect(await screen(display.id)).toEqual(DELETED);
    // PINNED, as found (Observation), not decided: unlike a first report, which waits before its
    // conditional UPDATE and then reads the revocation, a later report has made that UPDATE
    // before it waits, while the revocation was not yet committed, so it is stored with the
    // revoked registration. That is the window D8 states (a request past its credential lookup
    // finishes its transaction), and nothing reads it: the status view and the alert check count
    // only a report from the active registration.
    expect(await reported(display.id)).toEqual([
      { registration: display.player.registrationId, seq: '2', desired: null },
    ]);
    expect(await countOf('heartbeat_log', 'display_id', display.id)).toBe(2);
    expect(await registrations(display.id)).toEqual([{ active: false, reason: 'operator' }]);
    expect(await auditRowsAfter(mark)).toEqual(['display.delete:success']);
    await expectError(await heartbeat(display.id, display.player, 3)(), 'device_revoked');
  });
});

/**
 * Two saves of one whole document (D24, adoption plan step 41c; section 4.2's "two saves of one
 * playlist, schedule or layout"). Each PUT replaces the document's child rows as a set, and an
 * app's PATCH its content, so the second of two people saving from the same version must be told,
 * not silently replace the first one's edit. Both name the version they started from
 * (`expectedUpdatedAt`); the first holds the document's row lock until its COMMIT, the second is seen waiting for that lock, then reads
 * the version the first wrote and answers 409 stale: one change, one audit row, the stored
 * document the first one's, and no constraint has to refuse anything. Then one person's two
 * saves in a row, the second naming the version the first answered, and the precision of the
 * comparison on a stored version with microseconds.
 */
describe('two saves of one playlist, schedule, layout or app (D24, step 41c)', () => {
  /** The two people of a race, each with a save of their own. */
  const PEOPLE = ['Ann', 'Ben'] as const;
  type Person = 0 | 1;

  interface Arranged {
    readonly id: string;
    readonly path: string;
    /** PUT, but for an app, whose PATCH sends its content whole. */
    readonly method?: 'PATCH';
    /** The version both people opened. */
    readonly version: string;
    /** The save of `person`, without its version. */
    body(person: Person): Record<string, unknown>;
  }
  interface WholeDocument {
    readonly kind: 'playlist' | 'schedule' | 'layout' | 'app';
    arrange(): Promise<Arranged>;
    /** What tells the two saves apart in the stored document: its name and its child rows. */
    shown(dto: Record<string, unknown>): unknown;
  }

  const DOCUMENTS: readonly WholeDocument[] = [
    {
      kind: 'playlist',
      arrange: async () => {
        const image = await readyImage(t, owner);
        const id = await createPlaylist(owner, 'Saved twice loop');
        const path = `/api/playlists/${id}`;
        return {
          id,
          path,
          version: await versionOf(owner, path),
          body: (person) => ({
            name: `${PEOPLE[person]}’s loop`,
            items: [imageItem(image.id, person === 0 ? 5 : 9)],
          }),
        };
      },
      shown: (dto) => ({
        name: dto['name'],
        items: (dto['items'] as { durationMs: number }[]).map((item) => item.durationMs),
      }),
    },
    {
      kind: 'schedule',
      arrange: async () => {
        const playlist = await createPlaylist(owner, 'Under a schedule saved twice');
        const schedule = await createSchedule(owner, 'Saved twice hours', playlist);
        return {
          id: schedule.id,
          path: `/api/schedules/${schedule.id}`,
          version: schedule.updatedAt,
          body: (person) => ({
            name: `${PEOPLE[person]}’s hours`,
            defaultPlaylistId: playlist,
            events: [scheduleEvent(playlist, person === 0 ? '09:00' : '10:00', '18:00')],
          }),
        };
      },
      shown: (dto) => ({
        name: dto['name'],
        events: (dto['events'] as { start: string }[]).map((event) => event.start),
      }),
    },
    {
      kind: 'layout',
      arrange: async () => {
        const main = await createPlaylist(owner, 'Main of a layout saved twice');
        const band = await createPlaylist(owner, 'Band of a layout saved twice');
        const layout = await createLayout(owner, 'Saved twice split', layoutZones(main, band));
        return {
          id: layout.id,
          path: `/api/layouts/${layout.id}`,
          version: layout.updatedAt,
          body: (person) => ({
            name: `${PEOPLE[person]}’s split`,
            zones: layoutZones(main, band, person === 0 ? 15 : 25),
          }),
        };
      },
      shown: (dto) => ({
        name: dto['name'],
        zones: (dto['zones'] as { height: number }[]).map((zone) => zone.height),
      }),
    },
    {
      kind: 'app',
      arrange: async () => {
        const app = await createApp(owner, CLOCK, 'Saved twice clock');
        return {
          id: app.id,
          path: `/api/apps/${app.id}`,
          method: 'PATCH',
          version: app.updatedAt,
          body: (person) => ({
            name: `${PEOPLE[person]}’s clock`,
            content: {
              type: 'clock',
              settings: { ...CLOCK.settings, hourCycle: person === 0 ? '12' : '24' },
            },
          }),
        };
      },
      shown: (dto) => ({ name: dto['name'], content: dto['content'] }),
    },
  ];

  /** The stored version of storeVersionWithMicroseconds, as the API answers it: cut to .123. */
  const CUT = '2026-11-30T01:02:03.123Z';
  /**
   * Stores the version 01:02:03.123987 on the document: .123 cut to milliseconds, .124 rounded.
   * Written as the administrator with triggers off, since set_updated_at would put now() there.
   */
  async function storeVersionWithMicroseconds(
    kind: WholeDocument['kind'],
    id: string,
  ): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query("SET LOCAL session_replication_role = 'replica'");
      await admin.query(
        `UPDATE public.${kind} SET updated_at = '2026-11-30 01:02:03.123987+00' WHERE id = $1`,
        [id],
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  const save = (doc: Arranged, person: Person, version: string) => (): Promise<Response> =>
    send(owner, doc.method ?? 'PUT', doc.path, {
      ...doc.body(person),
      expectedUpdatedAt: version,
    });
  const stored = async (path: string): Promise<Record<string, unknown>> =>
    (await (await owner.fetch(path)).json()) as Record<string, unknown>;
  const STALE = (kind: WholeDocument['kind']): Answered => ({
    error: 'stale',
    message: `This ${kind} was saved after the version this change was made on. Load the current version and make again any change it does not show.`,
  });

  describe.each(DOCUMENTS)('$kind', (document) => {
    it.each([
      { first: 0, second: 1, who: 'Ann’s first' },
      { first: 1, second: 0, who: 'Ben’s first' },
    ] as const)(
      'two saves from one version at once, $who: the second waits for the first one’s row lock, then answers 409 stale; one change, one audit row',
      async ({ first, second }) => {
        const doc = await document.arrange();
        const mark = await newestAuditRow();
        const { won, lost } = await race(
          save(doc, first, doc.version),
          save(doc, second, doc.version),
        );
        const winner = (await won.json()) as Record<string, unknown>;
        expect({
          won: won.status,
          lost: await answered(lost),
          // The version check under the lock decided: PostgreSQL refused nothing.
          refusedBy: faults.databaseErrors().map((seen) => seen.constraint),
          audit: await auditRowsAfter(mark),
        }).toEqual({
          won: 200,
          lost: STALE(document.kind),
          refusedBy: [],
          audit: [`${document.kind}.update:success`],
        });
        // The first one's document, whole: its name and its child rows, none of the second's.
        const now = await stored(doc.path);
        expect(now['name']).toBe(doc.body(first)['name']);
        expect(document.shown(now)).toEqual(document.shown(winner));
        // Its answer carries the new version, the one the next save must name.
        expect(winner['updatedAt']).not.toBe(doc.version);
      },
    );

    it('one person’s two saves in a row: the second names the version the first answered and goes through; a save naming an older version answers 409 stale and writes nothing', async () => {
      const doc = await document.arrange();
      const mark = await newestAuditRow();
      const first = await save(doc, 0, doc.version)();
      expect(first.status).toBe(200);
      const afterFirst = ((await first.json()) as { updatedAt: string }).updatedAt;
      const second = await save(doc, 1, afterFirst)();
      expect(second.status).toBe(200);
      const afterSecond = (await second.json()) as Record<string, unknown>;
      for (const older of [doc.version, afterFirst]) {
        expect(await answered(await save(doc, 0, older)())).toEqual(STALE(document.kind));
      }
      expect(document.shown(await stored(doc.path))).toEqual(document.shown(afterSecond));
      expect(await auditRowsAfter(mark)).toEqual([
        `${document.kind}.update:success`,
        `${document.kind}.update:success`,
      ]);
    });

    it('compares at millisecond precision: a stored version with microseconds is answered cut to its milliseconds, not rounded, and the version the API returned matches it (RES-58)', async () => {
      const doc = await document.arrange();
      await storeVersionWithMicroseconds(document.kind, doc.id);
      const returned = ((await stored(doc.path)) as { updatedAt: string }).updatedAt;
      expect(returned).toBe(CUT);
      const mark = await newestAuditRow();
      // Rounded, the stored version would be .124: another version.
      expect(await answered(await save(doc, 0, '2026-11-30T01:02:03.124Z')())).toEqual(
        STALE(document.kind),
      );
      expect(await answered(await save(doc, 0, returned)())).toEqual({ status: 200 });
      expect(await answered(await save(doc, 1, returned)())).toEqual(STALE(document.kind));
      expect(await auditRowsAfter(mark)).toEqual([`${document.kind}.update:success`]);
      // A version sent with more digits than the API gives is cut the same way.
      const other = await document.arrange();
      await storeVersionWithMicroseconds(document.kind, other.id);
      expect(await answered(await save(other, 0, '2026-11-30T01:02:03.123987Z')())).toEqual({
        status: 200,
      });
    });
  });
});

/**
 * Two saves of one set that is a field of its row (D24): each person changes another part of what
 * both opened, and the second waits for the first one's row lock.
 */
describe('two saves of one set, each from what both people opened (D24)', () => {
  it('a screen’s working hours: the second answers 409 stale and writes nothing, its audit row included', async () => {
    const { id } = await createDisplay(owner, org, 'Hours saved at once');
    const path = `/api/displays/${id}`;
    const day = { start: '09:00', end: '17:00' };
    const weekdays = [day, day, day, day, day, null, null];
    const weekend = [null, null, null, null, null, day, day];
    const save = (workingHours: unknown) => () =>
      send(owner, 'PATCH', path, { workingHours, expectedWorkingHours: null });
    const mark = await newestAuditRow();
    const { won, lost } = await race(save(weekdays), save(weekend));
    expect(won.status).toBe(200);
    expect(await answered(lost)).toEqual({
      error: 'stale',
      message:
        'These working hours were saved after the version this change was made on. Load the current version and make again any change they do not show.',
    });
    expect(await auditRowsAfter(mark)).toEqual(['display.update:success']);
    expect(await (await owner.fetch(path)).json()).toMatchObject({ workingHours: weekdays });
  });

  it('the categories of a Wayfinding app: both people’s stay', async () => {
    const map = await publishedWayfindingMap(owner, 'Categories saved at once');
    const { id } = await createWayfindingApp(owner, map, { categories: ['food'] });
    const path = `/api/wayfinding/apps/${id}`;
    const add = (category: string) => () =>
      send(owner, 'PATCH', path, { categoryChanges: { add: [category], remove: [] } });
    const { won, lost } = await race(add('health'), add('services'));
    expect([won.status, lost.status]).toEqual([200, 200]);
    expect(await (await owner.fetch(path)).json()).toMatchObject({
      categories: ['food', 'health', 'services'],
    });
  });
});

describe('a save of a layout against its deletion', () => {
  /** A layout of two zones, a save that gives it three, and its deletion. */
  async function savedAndDeleted() {
    const main = await createPlaylist(owner, 'Main of a layout saved and deleted');
    const band = await createPlaylist(owner, 'Band of a layout saved and deleted');
    const layout = await createLayout(owner, 'Two zones, then three', layoutZones(main, band));
    const path = `/api/layouts/${layout.id}`;
    const zones = [0, 1, 2].map((n) => ({
      playlistId: n === 0 ? main : band,
      x: n * 3000,
      y: 0,
      width: 3000,
      height: 10_000,
    }));
    return {
      id: layout.id,
      save: () =>
        send(owner, 'PUT', path, {
          name: 'Three zones',
          zones,
          expectedUpdatedAt: layout.updatedAt,
        }),
      remove: () => send(owner, 'DELETE', path),
    };
  }

  it('the save first: the deletion waits, and records the three zones it deleted, not the two it would have found', async () => {
    const layout = await savedAndDeleted();
    const mark = await newestAuditRow();
    const { won, lost } = await race(layout.save, layout.remove);
    expect([won.status, lost.status]).toEqual([200, 204]);
    const rows = await administrator<{ action: string; zones: number }>(
      `SELECT action, (detail->>'zoneCount')::int AS zones
         FROM public.audit_event WHERE id > $1::bigint ORDER BY id`,
      [mark],
    );
    expect(rows).toEqual([
      { action: 'layout.update', zones: 3 },
      { action: 'layout.delete', zones: 3 },
    ]);
    expect(await countOf('layout_zone', 'layout_id', layout.id)).toBe(0);
  });

  it('the deletion first: the save waits, then answers 404 and writes nothing', async () => {
    const layout = await savedAndDeleted();
    const mark = await newestAuditRow();
    const { won, lost } = await race(layout.remove, layout.save);
    expect(won.status).toBe(204);
    expect(await answered(lost)).toEqual({
      error: 'not_found',
      message: 'The layout was not found.',
    });
    expect(await auditRowsAfter(mark)).toEqual(['layout.delete:success']);
    expect(await countOf('layout_zone', 'layout_id', layout.id)).toBe(0);
  });
});

/**
 * Stop the first request just before it sends the statement matching `at`. Send the second,
 * then let the first go once the server shows the second waiting for one of its locks.
 */
async function meet(
  first: () => Promise<Response>,
  at: RegExp,
  second: () => Promise<Response>,
  what = 'the second request never waited for a lock the first one holds',
): Promise<readonly [Response, Response]> {
  const held = faults.hold((text) => at.test(text));
  const going = first();
  const holder = await reachedBefore(held, going, 'the first request');
  const waiting = second();
  try {
    await waitForLockWaiters(sql, holder, 1, what, { waiter: waiting });
  } finally {
    held.release();
    // Also when the wait was not seen: neither request may run on into the next test.
    await Promise.allSettled([going, waiting]);
  }
  return [await going, await waiting];
}

describe('screen edits and tag deletes (CMS-327)', () => {
  const edit = (id: string, patch: DisplayPatch) =>
    send(owner, 'PATCH', `/api/displays/${id}`, patch);
  const remove = (tag: string) => send(owner, 'DELETE', `/api/tags/${tag}`);

  async function taggedScreen(tagIds: string[]) {
    const { id } = await createDisplay(owner, org, 'Tag race');
    expect((await edit(id, { tagIds })).status).toBe(200);
    return id;
  }

  async function holdRequest(at: string, start: () => Promise<Response>) {
    const held = faults.hold((text) => text.includes(at));
    const request = start();
    const pid = await reachedBefore(held, request, `the request before ${at}`);
    return { request, pid, release: held.release };
  }
  type HeldRequest = Awaited<ReturnType<typeof holdRequest>>;

  // Both edits can hold both tags. PostgreSQL can report the same blocker for both
  // deletes, so check each delete's own backend before letting the screens go.
  async function deleteBoth(a: string, b: string, one: HeldRequest, two: HeldRequest) {
    const deleting: Promise<Response>[] = [];
    try {
      for (const tag of [a, b]) {
        const { request, pid, release } = await holdRequest('FOR UPDATE OF t', () => remove(tag));
        deleting.push(request);
        release();
        await waitForLockWait(sql, pid, 'each tag delete must wait for a screen request', {
          waiter: request,
        });
        const [row] = await administrator<{ blocked: boolean }>(
          'SELECT pg_blocking_pids($1) && $2::int[] AS blocked',
          [pid, [one.pid, two.pid]],
        );
        expect(row?.blocked, 'a screen request must be blocking the tag delete').toBe(true);
      }
    } finally {
      one.release();
      two.release();
      await Promise.allSettled([one.request, two.request, ...deleting]);
    }
    const answers = await Promise.all([one.request, two.request, ...deleting] as const);
    expect(
      faults.databaseErrors().map((error) => error.sqlstate),
      'the four requests must avoid deadlock (40P01) and lock timeout (55P03)',
    ).toEqual([]);
    expect(answers.slice(2).map((answer) => answer.status)).toEqual([204, 204]);
    for (const tag of [a, b]) expect(await countOf('tag', 'id', tag)).toBe(0);
    return [answers[0], answers[1]] as const;
  }

  it('two screens swap tags while both tags are deleted and all four requests finish without a deadlock', async () => {
    const a = await displayTag();
    const b = await displayTag();
    const first = await taggedScreen([a]);
    const second = await taggedScreen([b]);

    // Both old joins are locked. Without the earlier tag locks, each cascade waits for
    // an old join while holding the tag the opposite INSERT needs. Release closes the cycle.
    const one = await holdRequest('INSERT INTO display_tag', () =>
      edit(first, { tagChanges: { add: [b], remove: [a] } }),
    );
    const two = await holdRequest('INSERT INTO display_tag', () =>
      edit(second, { tagChanges: { add: [a], remove: [b] } }),
    );
    const [x, y] = await deleteBoth(a, b, one, two);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(await x.json()).toMatchObject({ tagIds: [b] });
    expect(await y.json()).toMatchObject({ tagIds: [a] });
    for (const id of [first, second]) {
      expect(await screen(id)).toMatchObject({ deleted: false, tags: 0 });
    }
  });

  for (const deletingScreen of [false, true]) {
    const other = deletingScreen ? 'is deleted' : 'clears its tags';
    it(`both tag deletes wait while one screen drops both tags and the other ${other}`, async () => {
      // Insert X/B, Y/B, Y/A, X/A. An index scan of X can take A first while a
      // heap scan of Y takes B first, with a tag cascade between them each way.
      const tags: [string, string] = [await displayTag(), await displayTag()];
      const [a, b] = tags.sort();
      const first = await taggedScreen([b]);
      const second = await taggedScreen([b, a]);
      expect((await edit(first, { tagIds: [a, b] })).status).toBe(200);

      // Stop before either plan locks its first row, whatever plan PostgreSQL chose.
      const one = await holdRequest('DELETE FROM display_tag', () =>
        edit(first, { tagChanges: { add: [], remove: [a, b] } }),
      );
      const two = await holdRequest('DELETE FROM display_tag', () =>
        deletingScreen
          ? send(owner, 'DELETE', `/api/displays/${second}`)
          : edit(second, { tagIds: [] }),
      );
      const [x, y] = await deleteBoth(a, b, one, two);
      expect([x.status, y.status]).toEqual([200, deletingScreen ? 204 : 200]);
      expect(await screen(first)).toMatchObject({ deleted: false, tags: 0 });
      expect(await screen(second)).toMatchObject({ deleted: deletingScreen, tags: 0 });
    });
  }

  it('a removal waits for a tag delete only if the screen carries the tag', async () => {
    const tag = await displayTag();
    const first = await taggedScreen([tag]);
    const second = await createDisplay(owner, org, 'Untagged screen');
    // Stop before the cascade can make the removal wait on the join itself.
    const held = await holdRequest('DELETE FROM tag WHERE', () => remove(tag));
    const absent = edit(second.id, { tagChanges: { add: [], remove: [tag] } });
    const requests = [held.request, absent];
    try {
      const ignored = await withoutWaitingFor(
        sql,
        held.pid,
        absent,
        'an absent tag must not block',
      );
      expect(ignored.status).toBe(200);
      const clearing = edit(first, { tagIds: [] });
      requests.push(clearing);
      await waitForLockWaiters(sql, held.pid, 1, 'clearing the tag must wait for its delete', {
        waiter: clearing,
      });
    } finally {
      held.release();
      await Promise.allSettled(requests);
    }
    expect((await Promise.all(requests)).map((r) => r.status)).toEqual([204, 200, 200]);
    expect(await screen(first)).toMatchObject({ tags: 0 });
    expect(faults.databaseErrors()).toEqual([]);
  });

  it('another screen can add the same tag and a rename can finish without waiting for the first edit', async () => {
    const tag = await displayTag();
    const first = await createDisplay(owner, org, 'First screen');
    const second = await createDisplay(owner, org, 'Second screen');
    const held = await holdRequest('INSERT INTO display_tag', () =>
      edit(first.id, { tagIds: [tag] }),
    );
    const requests = [held.request];
    try {
      const adding = edit(second.id, { tagIds: [tag] });
      requests.push(adding);
      const added = await withoutWaitingFor(sql, held.pid, adding, 'the second edit must not wait');
      expect(added.status).toBe(200);
      expect(await added.json()).toMatchObject({ tagIds: [tag] });

      const name = randomUUID().slice(0, 12);
      const renaming = send(owner, 'PATCH', `/api/tags/${tag}`, { name });
      requests.push(renaming);
      const renamed = await withoutWaitingFor(sql, held.pid, renaming, 'the rename must not wait');
      expect(renamed.status).toBe(200);
      expect(await renamed.json()).toMatchObject({ name });
    } finally {
      held.release();
      await Promise.allSettled(requests);
    }
    expect((await held.request).status).toBe(200);
    expect(faults.databaseErrors()).toEqual([]);
  });

  it('one tag delete waits for one screen edit that removes, adds or keeps that tag', async () => {
    // A tag cannot be in both lists. A replacement also excludes its requested tags
    // from removal. Only one side waits in each of these six pairs.
    for (const mode of ['delta', 'replacement']) {
      for (const target of ['removed', 'added', 'kept']) {
        const a = await displayTag();
        const b = await displayTag();
        const id = await taggedScreen(target === 'kept' ? [a, b] : [a]);
        const patch =
          mode === 'delta' ? { tagChanges: { add: [b], remove: [a] } } : { tagIds: [b] };
        // Even a tag that is leaving the screen must be locked before the first write.
        const [edited, deleted] = await meet(
          () => edit(id, patch),
          /DELETE FROM display_tag/,
          () => remove(target === 'removed' ? a : b),
          `deleting the ${target} tag must wait for the ${mode} edit`,
        );
        expect([edited.status, deleted.status], `${mode}, ${target}`).toEqual([200, 204]);
        expect(await edited.json()).toMatchObject({ tagIds: [b] });
        const current = await owner.fetch(`/api/displays/${id}`);
        expect(await current.json()).toMatchObject({ tagIds: target === 'removed' ? [b] : [] });
      }
    }
    expect(faults.databaseErrors()).toEqual([]);
  });
});

/**
 * A layout that an event of a schedule shows (CMS-203; docs/portal-v2/schedule-layouts.md section
 * 4.4 and row S6). Every path takes the schedule, then its layouts, then their playlists.
 *
 * The first request is held before a write in the middle of its transaction, not before its
 * COMMIT as in `race`. A save that has written its events holds the layout by the foreign key as
 * well, so a deletion would wait for it without the save's own FOR SHARE; and an edit held
 * between the DELETE and the INSERT of its zones is the moment at which half a layout could be
 * read.
 */
describe('a layout in a schedule, against a change to either (CMS-203)', () => {
  /** The bands of 20 % and 30 % on the 640 by 360 test screen, the main zone first. */
  const BAND_20 = [
    { x: 0, y: 0, width: 640, height: 288 },
    { x: 0, y: 288, width: 640, height: 72 },
  ];
  const BAND_30 = [
    { x: 0, y: 0, width: 640, height: 252 },
    { x: 0, y: 252, width: 640, height: 108 },
  ];

  /** The playlists the layouts and schedules below are made of; no test changes them. */
  let usual: string;
  let main: string;
  let band: string;
  beforeAll(async () => {
    const clock = await createApp(owner, CLOCK, `Clock in a layout ${randomUUID().slice(0, 8)}`);
    const playlist = (name: string) => createPlaylist(owner, name, [appItem(clock.id)]);
    usual = await playlist('Usual loop');
    main = await playlist('Main zone');
    band = await playlist('Band');
  });

  const layoutOf = (name: string, bandPercent = 20) =>
    createLayout(owner, name, layoutZones(main, band, bandPercent));
  const removeLayout = (id: string) => () => send(owner, 'DELETE', `/api/layouts/${id}`);

  /** A screen whose schedule shows a layout with a band of 20 %, and an edit to one of 30 %. */
  async function screenWithLayout(name: string) {
    const layout = await layoutOf(name);
    const schedule = await createSchedule(owner, name, usual, [layoutEvent(layout.id)]);
    const { id: displayId } = await createDisplay(owner, org, name);
    await assignSchedule(owner, displayId, schedule.id);
    return {
      displayId,
      schedule,
      push: () => push(owner, [displayId]),
      edit: () =>
        send(owner, 'PUT', `/api/layouts/${layout.id}`, {
          name,
          zones: layoutZones(main, band, 30),
          expectedUpdatedAt: layout.updatedAt,
        }),
    };
  }
  /** What the push published: its outcome, and the zones of every layout in each publication. */
  async function published(response: Response, displayId: string) {
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ results: [{ displayId, outcome: 'published' }] });
    const rows = await administrator<{ manifest: unknown }>(
      'SELECT manifest FROM public.publication WHERE display_id = $1 ORDER BY created_at',
      [displayId],
    );
    return rows.map((row) => {
      const manifest = ManifestSchema.parse(row.manifest);
      if (manifest.schemaVersion !== 9) {
        throw new Error(`version ${String(manifest.schemaVersion)} was published, not 9`);
      }
      return manifest.schedule?.layouts?.map((layout) => layout.zones.map((zone) => zone.rect));
    });
  }
  async function planStateOf(displayId: string): Promise<string | undefined> {
    const plan = PushPlanResponseSchema.parse(await (await owner.fetch(ROUTES.push)).json());
    return plan.items.find((row) => row.display.id === displayId)?.state;
  }

  it('a save that names the layout, then its deletion: the deletion waits for the save’s share lock, finds the schedule and answers 409 with its name; the layout stays', async () => {
    const layout = await layoutOf('Saved, then deleted');
    const name = `Raced schedule ${randomUUID()}`;
    const mark = await newestAuditRow();
    const [saved, deleted] = await meet(
      () =>
        send(owner, 'POST', '/api/schedules', {
          name,
          defaultPlaylistId: usual,
          events: [layoutEvent(layout.id)],
        }),
      /INSERT INTO schedule_event/,
      removeLayout(layout.id),
    );
    expect(saved.status).toBe(201);
    expect(await saved.json()).toMatchObject({ events: [{ layout: { id: layout.id } }] });
    // The deletion's own check, not the foreign key's "just been added to a schedule".
    const error = await expectError(deleted, 'layout_in_use');
    expect(error.message).toBe('This layout is used by a schedule. Change the schedule first.');
    expect(error.details).toEqual([{ path: 'schedule', message: name }]);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await countOf('layout', 'id', layout.id)).toBe(1);
    expect(await countOf('layout_zone', 'layout_id', layout.id)).toBe(2);
    expect(await auditRowsAfter(mark)).toEqual(['schedule.create:success']);
  });

  it('a deletion of the layout, then a save that names it: the save waits for the deletion’s lock and answers 400 at the event; the schedule keeps what it had, and the foreign key never has to refuse', async () => {
    const layout = await layoutOf('Deleted, then saved');
    const name = 'Saved under a layout delete';
    const schedule = await createSchedule(owner, name, usual, [scheduleEvent(main)]);
    const path = `/api/schedules/${schedule.id}`;
    const mark = await newestAuditRow();
    const [deleted, saved] = await meet(removeLayout(layout.id), /DELETE FROM layout_zone/, () =>
      send(owner, 'PUT', path, {
        name,
        defaultPlaylistId: usual,
        events: [scheduleEvent(main), layoutEvent(layout.id)],
        expectedUpdatedAt: schedule.updatedAt,
      }),
    );
    expect(deleted.status).toBe(204);
    const error = await expectError(saved, 'validation_failed');
    expect(error.details).toEqual([
      { path: 'events.1.layoutId', message: 'The layout was not found.' },
    ]);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await countOf('schedule_event', 'layout_id', layout.id)).toBe(0);
    expect(await (await owner.fetch(path)).json()).toEqual(schedule);
    expect(await auditRowsAfter(mark)).toEqual(['layout.delete:success']);
  });

  it('an edit of the layout, then a push: the push waits for the edit, whose old zones are deleted and new ones not yet written, and publishes the new layout whole', async () => {
    const screen = await screenWithLayout('Edited, then pushed');
    const [edited, pushed] = await meet(screen.edit, /INSERT INTO layout_zone/, screen.push);
    expect(edited.status).toBe(200);
    expect(await published(pushed, screen.displayId)).toEqual([[BAND_30]]);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await planStateOf(screen.displayId)).toBe('up_to_date');
  });

  it('a push, then an edit of the layout: the edit waits for the push, which publishes the old layout whole; the screen then has changes to push', async () => {
    const screen = await screenWithLayout('Pushed, then edited');
    const [pushed, edited] = await meet(screen.push, /INSERT INTO publication \(/, screen.edit);
    expect(await published(pushed, screen.displayId)).toEqual([[BAND_20]]);
    expect(edited.status).toBe(200);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await planStateOf(screen.displayId)).toBe('changes');
  });

  // Which layouts a push has to hold is read from the schedule's events, so it must read them
  // after the save it waited for, and not hold and publish the layouts of the old events.
  it('a save that changes which layout the schedule shows, then a push: the push waits for the save, whose events are deleted and not yet written, and publishes the layout the schedule shows now', async () => {
    const screen = await screenWithLayout('Changed, then pushed');
    const other = await layoutOf('The other layout', 30);
    const [saved, pushed] = await meet(
      () =>
        send(owner, 'PUT', `/api/schedules/${screen.schedule.id}`, {
          name: screen.schedule.name,
          defaultPlaylistId: usual,
          events: [layoutEvent(other.id)],
          expectedUpdatedAt: screen.schedule.updatedAt,
        }),
      /INSERT INTO schedule_event/,
      screen.push,
    );
    expect(saved.status).toBe(200);
    expect(await published(pushed, screen.displayId)).toEqual([[BAND_30]]);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await planStateOf(screen.displayId)).toBe('up_to_date');
  });

  // The push locks the playlists, then counts their items, then reads them. A count that waited
  // together with the lock would be the one from before the save, and refuse content that fits.
  it('a save that takes items off a playlist only a zone uses, then a push that was over the limit: the push waits for the save, counts what is stored now and publishes the new items', async () => {
    const small = await startTestApp(
      { LIMIT_MAX_PLAYLIST_ITEMS: '3', MANIFEST_V8_ENABLED: 'true', MANIFEST_V9_ENABLED: 'true' },
      1000,
      { wrapPool: faults.wrapPool },
    );
    try {
      const operator = await signIn(small, org);
      const clock = await createApp(owner, CLOCK, `Clock of a full zone ${randomUUID()}`);
      const name = 'Emptied under a push';
      // One item in the default, one in the main zone and three here: five where three fit.
      const playlist = await createPlaylist(
        owner,
        name,
        [1, 2, 3].map(() => appItem(clock.id, 10)),
      );
      const path = `/api/playlists/${playlist}`;
      const layout = await createLayout(owner, name, layoutZones(main, playlist));
      const schedule = await createSchedule(owner, name, usual, [layoutEvent(layout.id)]);
      const { id: displayId } = await createDisplay(owner, org, name);
      await assignSchedule(owner, displayId, schedule.id);
      const before = await push(operator, [displayId]);
      expect(await before.json()).toMatchObject({
        results: [{ outcome: 'rejected', issues: [{ code: 'too_many_items', path: 'schedule' }] }],
      });

      const expectedUpdatedAt = await versionOf(owner, path);
      const [saved, pushed] = await meet(
        () =>
          send(operator, 'PUT', path, {
            name,
            items: [appItem(clock.id, 7)],
            expectedUpdatedAt,
          }),
        /INSERT INTO playlist_item/,
        () => push(operator, [displayId]),
      );
      expect(saved.status).toBe(200);
      expect(await pushed.json()).toMatchObject({
        results: [{ displayId, outcome: 'published', issues: [] }],
      });
      const rows = await administrator<{ manifest: unknown }>(
        'SELECT manifest FROM public.publication WHERE display_id = $1',
        [displayId],
      );
      // The default's item, the main zone's, and the one the save put in the band.
      expect(
        rows.map((row) => ManifestSchema.parse(row.manifest).assets.map((item) => item.durationMs)),
      ).toEqual([[10_000, 10_000, 7000]]);
      expect(faults.databaseErrors()).toEqual([]);
    } finally {
      faults.disarmAll();
      await small.close();
    }
  });

  // Rule 2: the wait itself would tell another organisation that the id exists.
  it('another organisation’s save that names the layout while it is being deleted: it does not wait, and is answered as for an id that was never issued', async () => {
    const layout = await layoutOf('Deleted beside a bystander');
    const theirs = await createPlaylist(otherOwner, 'The bystander’s loop');
    const save = (layoutId: string) =>
      send(otherOwner, 'POST', '/api/schedules', {
        name: 'The bystander’s schedule',
        defaultPlaylistId: theirs,
        events: [scheduleEvent(theirs), layoutEvent(layoutId)],
      });
    const mark = await newestAuditRow();
    const held = faults.hold((text) => /DELETE FROM layout_zone/.test(text));
    const deleting = removeLayout(layout.id)();
    try {
      const holder = await reachedBefore(held, deleting, 'the deletion');
      const [foreign, unknown] = await withoutWaitingFor(
        sql,
        holder,
        Promise.all([save(layout.id), save(randomUUID())]),
        'another organisation’s save was held up by the deletion',
      );
      const bodies = [];
      for (const answer of [foreign, unknown]) {
        const error = await expectError(answer, 'validation_failed');
        expect(error.details).toEqual([
          { path: 'events.1.layoutId', message: 'The layout was not found.' },
        ]);
        bodies.push({ ...error, requestId: null });
      }
      expect(bodies[0]).toEqual(bodies[1]);
      // The deletion was still held when both were answered: its zones are there.
      expect(await countOf('layout_zone', 'layout_id', layout.id)).toBe(2);
    } finally {
      held.release();
      await Promise.allSettled([deleting]);
    }
    expect((await deleting).status).toBe(204);
    expect(faults.databaseErrors()).toEqual([]);
    expect(await auditRowsAfter(mark)).toEqual(['layout.delete:success']);
  });

  // PINNED BY INJECTION: the locks the tests above prove keep the foreign key from ever refusing,
  // so its error is the test's own, sent in place of the statement (`never-sent`) as PostgreSQL
  // would give it. This pins that both routes map the key, not that the answer can occur.
  describe('when the foreign key does refuse (pinned by injection)', () => {
    const refuseAt = (at: RegExp) =>
      faults.arm({
        mode: 'never-sent',
        at,
        error: Object.assign(new pg.DatabaseError('a refusal the test made up', 0, 'error'), {
          code: '23503',
          constraint: 'schedule_event_layout_fk',
        }),
      });

    it('at a save: 409 conflict, and nothing is stored or audited', async () => {
      const layout = await layoutOf('Gone at the save');
      const name = `Refused schedule ${randomUUID()}`;
      const mark = await newestAuditRow();
      const refusal = refuseAt(/INSERT INTO schedule_event/);
      const response = await send(owner, 'POST', '/api/schedules', {
        name,
        defaultPlaylistId: usual,
        events: [layoutEvent(layout.id)],
      });
      const error = await expectError(response, 'conflict');
      await refusal.delivered;
      expect(error.message).toBe(
        'A layout in this schedule was deleted meanwhile. Reload and try again.',
      );
      expect(await countOf('schedule', 'name', name)).toBe(0);
      expect(await countOf('schedule_event', 'layout_id', layout.id)).toBe(0);
      expect(await auditRowsAfter(mark)).toEqual([]);
    });

    it('at a deletion of the layout: 409 layout_in_use, and the layout and its zones stay, with no audit row', async () => {
      const layout = await layoutOf('Taken at the deletion');
      const mark = await newestAuditRow();
      const refusal = refuseAt(/DELETE FROM layout WHERE/);
      const error = await expectError(await removeLayout(layout.id)(), 'layout_in_use');
      await refusal.delivered;
      expect(error.message).toBe('This layout has just been added to a schedule. Try again.');
      expect(await countOf('layout', 'id', layout.id)).toBe(1);
      expect(await countOf('layout_zone', 'layout_id', layout.id)).toBe(2);
      expect(await auditRowsAfter(mark)).toEqual([]);
    });
  });
});

/**
 * A Wayfinding app names a map, a place and a link, none of them by a foreign key (0030): a push
 * and a save of the app each read them again, under locks (docs/wayfinding-plan.md sections 14.19
 * and 14.20). Here each meets every change to what it read, in both orders.
 *
 *  - The push (`loadWayfindingAppRecords`) holds the map and the link FOR SHARE until it commits.
 *    A change that comes second waits, and the publication holds what was published, and a link
 *    that was live, when it committed. A change that is committing makes the push wait, and the
 *    push then pins the version published now, or is refused.
 *  - The save (`requireFit`) holds the map FOR SHARE and reads the link without a lock, so a save
 *    and a revocation never wait for each other: whichever commits first, the app is saved with a
 *    revoked link, which its next push refuses.
 */
describe('a map on a screen, against a change to its map or its link (CMS-117)', () => {
  interface MapScreen {
    readonly displayId: string;
    readonly appId: string;
    readonly mapId: string;
    /** The version published when the races start. */
    readonly versionId: string;
    /** A version imported and not published yet, which the `publish` changes publish. */
    readonly nextId: string;
    readonly linkId: string;
    readonly token: string;
  }

  /** A screen, not pushed yet, whose playlist holds a Wayfinding app standing at `desk`. */
  async function mapScreen(name: string, hideDesk: boolean): Promise<MapScreen> {
    const map = await publishedWayfindingMap(owner, name);
    const next = wayfindingTestMap() as unknown as {
      places: { features: { properties: { ref: string; audience: string } }[] };
    };
    for (const { properties } of next.places.features) {
      if (hideDesk && properties.ref === 'desk') properties.audience = 'hidden';
    }
    const nextId = await importWayfindingVersion(owner, map.mapId, next);
    const app = await createWayfindingApp(owner, map, { name, hereRef: 'desk' });
    const display = await createDisplay(owner, org, name);
    await assignPlaylist(
      owner,
      display.id,
      await createPlaylist(owner, `${name} loop`, [appItem(app.id, 60)]),
    );
    return { ...map, nextId, appId: app.id, displayId: display.id };
  }

  /** What the push refused the screen for, or null when it published. */
  async function pushAnswer(response: Response): Promise<string | null> {
    expect(response.status).toBe(200);
    const { results } = (await response.json()) as {
      results: { outcome: string; issues: { code: string }[] }[];
    };
    expect(results).toHaveLength(1);
    const [result] = results;
    if (result?.outcome === 'published') return null;
    expect(result?.outcome).toBe('rejected');
    expect(result?.issues).toHaveLength(1);
    return result?.issues[0]?.code ?? 'no code';
  }

  /** Every map the screen's publications hold: the version of the row, and the item's code. */
  const pinned = (displayId: string): Promise<{ version: string; code: string | null }[]> =>
    administrator(
      `SELECT a.map_version_id AS version, p.manifest->'assets'->a.position->>'code' AS code
         FROM public.publication p
         JOIN public.publication_map_asset a ON a.publication_id = p.id
        WHERE p.display_id = $1 ORDER BY p.created_at, a.position`,
      [displayId],
    );
  const codeOf = (s: MapScreen): string => `https://map.tinnox.example/#t=${s.token}`;

  const saved = async (appId: string): Promise<string | undefined> =>
    (await administrator<{ name: string }>('SELECT name FROM public.app WHERE id = $1', [appId]))[0]
      ?.name;
  const save = (s: MapScreen) => (): Promise<Response> =>
    send(owner, 'PATCH', `/api/wayfinding/apps/${s.appId}`, { name: 'Saved' });

  interface MapChange {
    readonly what: string;
    readonly hideDesk?: boolean;
    send(s: MapScreen): Promise<Response>;
    readonly status: number;
    readonly audit: string;
    /** What a push that comes second is refused for; null when it pins the new version. */
    readonly pushRefused: string | null;
    /** The field a save that comes second is refused at; null when it is saved. */
    readonly saveRefused: { readonly path: string; readonly message: string } | null;
  }
  const publishNext = (s: MapScreen): Promise<Response> =>
    send(owner, 'POST', `/api/wayfinding/maps/${s.mapId}/publish`, {
      versionId: s.nextId,
      replacesVersionId: s.versionId,
      confirmation: 'public_and_safe_1',
    });
  const NO_MAP = { path: 'mapId', message: 'Choose one of your maps that is published.' };

  const MAP_CHANGES: readonly MapChange[] = [
    {
      what: 'a publish of a new version of its map',
      send: publishNext,
      status: 200,
      audit: 'wayfinding.publish:success',
      pushRefused: null,
      saveRefused: null,
    },
    {
      what: 'a publish that hides the place it stands at',
      hideDesk: true,
      send: publishNext,
      status: 200,
      audit: 'wayfinding.publish:success',
      pushRefused: 'wayfinding_place_hidden',
      saveRefused: {
        path: 'hereRef',
        message: 'Choose a place visitors can see on the published map.',
      },
    },
    {
      what: 'a withdrawal of its map',
      send: (s) =>
        send(owner, 'POST', `/api/wayfinding/maps/${s.mapId}/withdraw`, { versionId: s.versionId }),
      status: 200,
      audit: 'wayfinding.withdraw:success',
      pushRefused: 'wayfinding_map_unavailable',
      saveRefused: NO_MAP,
    },
    {
      what: 'a deletion of its map',
      send: (s) => send(owner, 'DELETE', `/api/wayfinding/maps/${s.mapId}`),
      status: 204,
      audit: 'wayfinding.map_delete:success',
      pushRefused: 'wayfinding_map_unavailable',
      saveRefused: NO_MAP,
    },
  ];
  const REVOCATION: MapChange = {
    what: 'a revocation of its link',
    send: (s) => send(owner, 'POST', `/api/wayfinding/links/${s.linkId}/revoke`, {}),
    status: 200,
    audit: 'wayfinding.link_revoke:success',
    pushRefused: 'wayfinding_link_unavailable',
    // A save that comes after it has committed; one that meets it is saved (below).
    saveRefused: { path: 'linkId', message: 'Choose a link of this map that is not revoked.' },
  };

  describe.each([...MAP_CHANGES, REVOCATION])('[B28.1] a push against $what', (change) => {
    it('that comes second: the change waits for the push, whose publication holds what was published and live when it committed', async () => {
      const s = await mapScreen('Pushed first', change.hideDesk === true);
      const mark = await newestAuditRow();
      const { won, lost } = await race(
        () => push(owner, [s.displayId]),
        () => change.send(s),
      );
      expect(await pushAnswer(won)).toBeNull();
      expect(lost.status).toBe(change.status);
      expect(faults.databaseErrors()).toEqual([]);
      expect(await pinned(s.displayId)).toEqual([{ version: s.versionId, code: codeOf(s) }]);
      expect(await auditRowsAfter(mark)).toEqual(['publication.create:success', change.audit]);
      // The screen keeps its last push; the next one is judged by what holds now.
      expect(await pushAnswer(await push(owner, [s.displayId]))).toBe(change.pushRefused);
    });

    it('that is committing: the push waits for it, and pins the version published now or is refused', async () => {
      const s = await mapScreen('Pushed second', change.hideDesk === true);
      const mark = await newestAuditRow();
      const { won, lost } = await race(
        () => change.send(s),
        () => push(owner, [s.displayId]),
      );
      expect(won.status).toBe(change.status);
      expect(await pushAnswer(lost)).toBe(change.pushRefused);
      // The push's own locks and checks decided: PostgreSQL refused nothing.
      expect(faults.databaseErrors()).toEqual([]);
      expect(await pinned(s.displayId)).toEqual(
        change.pushRefused === null ? [{ version: s.nextId, code: codeOf(s) }] : [],
      );
      expect(await publicationsOf(s.displayId)).toBe(change.pushRefused === null ? 1 : 0);
      expect(await auditRowsAfter(mark)).toEqual([
        change.audit,
        `publication.create:${change.pushRefused === null ? 'success' : 'failure'}`,
      ]);
    });
  });

  describe.each(MAP_CHANGES)('[B28.2] an edit of the app against $what', (change) => {
    it('that comes second: the change waits for the edit, and the app’s next push is judged by the change', async () => {
      const s = await mapScreen('Saved first', change.hideDesk === true);
      const mark = await newestAuditRow();
      const { won, lost } = await race(save(s), () => change.send(s));
      expect(won.status).toBe(200);
      expect(lost.status).toBe(change.status);
      expect(faults.databaseErrors()).toEqual([]);
      expect(await saved(s.appId)).toBe('Saved');
      expect(await auditRowsAfter(mark)).toEqual(['app.update:success', change.audit]);
      expect(await pushAnswer(await push(owner, [s.displayId]))).toBe(change.pushRefused);
    });

    it('that is committing: the edit waits for it, and is judged against the map as it is now', async () => {
      const s = await mapScreen('Saved second', change.hideDesk === true);
      const mark = await newestAuditRow();
      const { won, lost } = await race(() => change.send(s), save(s));
      expect(won.status).toBe(change.status);
      if (change.saveRefused === null) expect(lost.status).toBe(200);
      else {
        expect(await expectError(lost, 'validation_failed')).toMatchObject({
          details: [change.saveRefused],
        });
      }
      expect(faults.databaseErrors()).toEqual([]);
      expect(await saved(s.appId)).toBe(change.saveRefused === null ? 'Saved' : 'Saved second');
      expect(await auditRowsAfter(mark)).toEqual([
        change.audit,
        ...(change.saveRefused === null ? ['app.update:success'] : []),
      ]);
    });
  });

  describe('an edit of the app against a revocation of its link', () => {
    /** Runs `second` to its end while `first` is stopped before its COMMIT. */
    async function unhindered(
      first: () => Promise<Response>,
      second: () => Promise<Response>,
    ): Promise<{ first: Response; second: Response }> {
      let written = false;
      const held = faults.hold((text) => {
        if (AT_AUDIT(text)) written = true;
        return written && text === 'COMMIT';
      });
      const holding = first();
      const pid = await reachedBefore(held, holding, 'the first');
      try {
        const answer = await withoutWaitingFor(sql, pid, second(), 'the second waited');
        held.release();
        return { first: await holding, second: answer };
      } finally {
        held.release();
      }
    }

    it.each([
      ['the edit first', true],
      ['the revocation first', false],
    ])(
      '%s: neither waits, the app is saved, and its next push and its next edit are refused',
      async (_order, editFirst) => {
        const s = await mapScreen('Link revoked meanwhile', false);
        const revoking = (): Promise<Response> => REVOCATION.send(s);
        const answers = editFirst
          ? await unhindered(save(s), revoking)
          : await unhindered(revoking, save(s));
        expect([answers.first.status, answers.second.status]).toEqual([200, 200]);
        expect(faults.databaseErrors()).toEqual([]);
        expect(await saved(s.appId)).toBe('Saved');
        expect(await pushAnswer(await push(owner, [s.displayId]))).toBe(REVOCATION.pushRefused);
        expect(await publicationsOf(s.displayId)).toBe(0);
        expect(await expectError(await save(s)(), 'validation_failed')).toMatchObject({
          details: [REVOCATION.saveRefused],
        });
      },
    );
  });
});

describe('a closure of a wayfinding map against another change (step 5.2)', () => {
  const add = (
    map: PublishedWayfindingMap,
    changes: Readonly<Record<string, unknown>> = {},
  ): Promise<Response> =>
    send(
      owner,
      'POST',
      ROUTES.wayfindingMapClosures(map.mapId),
      wayfindingClosureBody(map.versionId, changes),
    );
  const publishNext = (
    map: PublishedWayfindingMap,
    versionId: string,
    more: object = {},
  ): Promise<Response> =>
    send(owner, 'POST', ROUTES.wayfindingMapPublish(map.mapId), {
      versionId,
      replacesVersionId: map.versionId,
      confirmation: 'public_and_safe_1',
      ...more,
    });
  const closuresOf = async (map: PublishedWayfindingMap): Promise<number> =>
    (
      await administrator<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.wayfinding_closure WHERE map_id = $1',
        [map.mapId],
      )
    )[0]?.n ?? 0;

  it('[B27.9] a publish that is committing: the closure waits, and is refused as stale', async () => {
    const map = await publishedWayfindingMap(owner, 'Closed while published');
    const next = await importWayfindingVersion(owner, map.mapId);
    const { won, lost } = await race(
      () => publishNext(map, next),
      () => add(map),
    );
    expect(won.status).toBe(200);
    await expectError(lost, 'stale');
    expect(await closuresOf(map)).toBe(0);
  });

  it('[B27.9] a closure that is committing: a publish that did not know of it waits, and is refused', async () => {
    const map = await publishedWayfindingMap(owner, 'Published while closed');
    // What it closes is on this version too: only the member who publishes does not know of it.
    const next = await importWayfindingVersion(owner, map.mapId);
    const { won, lost } = await race(
      () => add(map),
      () => publishNext(map, next, { closuresSeen: [] }),
    );
    expect(won.status).toBe(201);
    const closure = (await won.json()) as { id: string };
    expect((await expectError(lost, 'conflict')).details).toMatchObject([{ path: 'closuresSeen' }]);
    // Shown it, the member publishes: the way stays closed, so there is nothing to accept.
    const again = await publishNext(map, next, { closuresSeen: [closure.id] });
    expect(again.status).toBe(200);
  });

  it('a deletion of the map that is committing: the closure waits, and answers 404', async () => {
    const map = await publishedWayfindingMap(owner, 'Closed while deleted');
    const { won, lost } = await race(
      () => send(owner, 'DELETE', ROUTES.wayfindingMap(map.mapId)),
      () => add(map),
    );
    expect(won.status).toBe(204);
    await expectError(lost, 'not_found');
    expect(await closuresOf(map)).toBe(0);
  });

  it('another closure of the same time that is committing: the second is judged with it, so it is stale', async () => {
    const map = await publishedWayfindingMap(owner, 'Closed twice');
    const { won, lost } = await race(
      () => add(map),
      () => add(map, { reason: 'event' }),
      { locktype: 'advisory' },
    );
    expect(won.status).toBe(201);
    await expectError(lost, 'stale');
    expect(await closuresOf(map)).toBe(1);
  });

  it('two that would each be the last allowed: one is added, the other finds the map full', async () => {
    const map = await publishedWayfindingMap(owner, 'Closed fifty times');
    const inHours = (from: number) => ({
      startsAt: new Date(Date.now() + from * 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + (from + 1) * 3_600_000).toISOString(),
    });
    await asMigratorIn(org.orgId, async (client) => {
      await client.query(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         SELECT $1, $2, '{corridor}', '{}', 'works', now() + interval '20 days',
                now() + interval '21 days', $3 FROM generate_series(1, 49)`,
        [org.orgId, map.mapId, org.membershipId],
      );
    });
    const { won, lost } = await race(
      () => add(map, inHours(1)),
      () => add(map, inHours(5)),
      { locktype: 'advisory' },
    );
    expect(won.status).toBe(201);
    expect((await expectError(lost, 'conflict')).message).toContain('50 closures');
    expect(await closuresOf(map)).toBe(50);
  });

  it('two that end the same closure: one ends it, the other answers 404, one audit row', async () => {
    const map = await publishedWayfindingMap(owner, 'Ended twice');
    const id = await created(add(map));
    const mark = await newestAuditRow();
    const end = (): Promise<Response> => send(owner, 'POST', ROUTES.wayfindingClosureClear(id));
    const { won, lost } = await race(end, end);
    expect(won.status).toBe(200);
    await expectError(lost, 'not_found');
    expect(await auditRowsAfter(mark)).toEqual(['wayfinding.closure_clear:success']);
  });
});

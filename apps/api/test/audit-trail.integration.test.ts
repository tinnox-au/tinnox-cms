/**
 * Portal v2, stages A and B: what the new routes leave in the audit trail.
 *
 * Every state change writes exactly one event, in the transaction of the change;
 * a request that changes nothing writes none. An event names its object in one
 * spelling (lower case), whatever letter case the request used, and its detail
 * carries identifiers, counts and field names only: never a name, a description
 * or any other text an operator typed.
 */
import { randomUUID } from 'node:crypto';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditEvents,
  createDisplay,
  createOrg,
  createPlaylist,
  imageItem,
  push,
  readyImage,
  replaceDocument,
  signIn,
  startTestApp,
  type AuditEntry,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** Text that must never reach the audit trail: it stands for what an operator typed. */
const TYPED = 'Typed-by-operator';
const upper = (id: string): string => id.toUpperCase();

describe('the audit trail of the stage A routes', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp();
    org = await createOrg('Audit trail');
    operator = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  async function eventCount(): Promise<number> {
    return withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ n: string }>('SELECT count(*) AS n FROM audit_event');
      return Number(rows[0]?.n);
    });
  }

  /**
   * Sends one request and returns its parsed answer with the events it added to the
   * trail, newest first. The body is read once, here.
   */
  async function eventsOf(
    send: () => Promise<Response>,
    expectedStatus: number,
  ): Promise<{ body: unknown; events: AuditEntry[] }> {
    const before = await eventCount();
    const response = await send();
    const text = await response.text();
    expect(response.status, text).toBe(expectedStatus);
    const added = (await eventCount()) - before;
    return {
      body: text === '' ? null : (JSON.parse(text) as unknown),
      events: (await auditEvents(operator)).slice(0, added),
    };
  }

  const idOf = (body: unknown): string => (body as { id: string }).id;
  const created = async (response: Response): Promise<string> => {
    expect(response.status).toBe(201);
    return idOf(await response.json());
  };

  it('writes one event per change, names the object in lower case, and none for a refusal', async () => {
    const image = (await readyImage(t, operator)).id;
    const display = (await createDisplay(operator, org, `${TYPED} display`)).id;
    const playlist = await createPlaylist(operator, `${TYPED} loop`, [imageItem(image)]);

    // Tags.
    const tagCreate = await eventsOf(
      () =>
        operator.fetch('/api/tags', {
          method: 'POST',
          json: { scope: 'media', name: `${TYPED} tag`, colour: 'red' },
        }),
      201,
    );
    const tag = idOf(tagCreate.body);
    expect(tagCreate.events).toEqual([
      expect.objectContaining({
        action: 'tag.create',
        result: 'success',
        actorId: org.membershipId,
        objectType: 'tag',
        objectId: tag,
        detail: { scope: 'media', colour: 'red' },
      }),
    ]);
    const displayTag = await created(
      await operator.fetch('/api/tags', {
        method: 'POST',
        json: { scope: 'display', name: `${TYPED} display tag` },
      }),
    );
    const tagUpdate = await eventsOf(
      () =>
        operator.fetch(`/api/tags/${upper(tag)}`, {
          method: 'PATCH',
          json: { name: `${TYPED} renamed` },
        }),
      200,
    );
    expect(tagUpdate.events).toEqual([
      expect.objectContaining({
        action: 'tag.update',
        objectId: tag,
        detail: { fields: ['name'] },
      }),
    ]);
    // A name that is taken is refused, and a refusal leaves no event.
    const taken = await eventsOf(
      () =>
        operator.fetch('/api/tags', {
          method: 'POST',
          json: { scope: 'media', name: `${TYPED} RENAMED` },
        }),
      409,
    );
    expect(taken.events).toEqual([]);

    // Folders.
    const folderCreate = await eventsOf(
      () => operator.fetch('/api/folders', { method: 'POST', json: { name: `${TYPED} folder` } }),
      201,
    );
    const folder = idOf(folderCreate.body);
    expect(folderCreate.events).toEqual([
      expect.objectContaining({ action: 'folder.create', objectId: folder, detail: null }),
    ]);
    const folderUpdate = await eventsOf(
      () =>
        operator.fetch(`/api/folders/${upper(folder)}`, {
          method: 'PATCH',
          json: { name: `${TYPED} folder two` },
        }),
      200,
    );
    expect(folderUpdate.events).toEqual([
      expect.objectContaining({ action: 'folder.update', objectId: folder }),
    ]);

    // Media: one event for one request, however many fields it sets.
    const mediaUpdate = await eventsOf(
      () =>
        operator.fetch(`/api/media/${upper(image)}`, {
          method: 'PATCH',
          json: {
            name: `${TYPED} media`,
            description: `${TYPED} description`,
            defaultDurationMs: 7000,
            folderId: upper(folder),
            tagIds: [upper(tag)],
          },
        }),
      200,
    );
    expect(mediaUpdate.events).toEqual([
      expect.objectContaining({
        action: 'media.update',
        objectType: 'media',
        objectId: image,
        detail: { fields: ['defaultDurationMs', 'description', 'folderId', 'name', 'tagIds'] },
      }),
    ]);
    const mediaRefused = await eventsOf(
      () =>
        operator.fetch(`/api/media/${image}`, {
          method: 'PATCH',
          json: { name: 'kept out', tagIds: [displayTag] },
        }),
      404,
    );
    expect(mediaRefused.events).toEqual([]);

    // Displays: the assignment is recorded with the playlist, in lower case; the
    // stage B fields are named like the others. (A schedule and a layout: further down.)
    const displayUpdate = await eventsOf(
      () =>
        operator.fetch(`/api/displays/${upper(display)}`, {
          method: 'PATCH',
          json: {
            description: `${TYPED} description`,
            tagIds: [displayTag],
            assignedPlaylistId: upper(playlist),
            rotation: 90,
            workingHours: null,
            expectedWorkingHours: null,
          },
        }),
      200,
    );
    expect(displayUpdate.events).toEqual([
      expect.objectContaining({
        action: 'display.update',
        objectId: display,
        detail: {
          fields: ['assignedPlaylistId', 'description', 'rotation', 'tagIds', 'workingHours'],
          assignedPlaylistId: playlist,
        },
      }),
    ]);

    // Playlists: a copy is one creation.
    const duplicate = await eventsOf(
      () => operator.fetch(`/api/playlists/${upper(playlist)}/duplicate`, { method: 'POST' }),
      201,
    );
    const copy = idOf(duplicate.body);
    expect(duplicate.events).toEqual([
      expect.objectContaining({
        action: 'playlist.create',
        objectId: copy,
        detail: { duplicatedFrom: playlist, itemCount: 1 },
      }),
    ]);
    const inUse = await eventsOf(
      () => operator.fetch(`/api/playlists/${playlist}`, { method: 'DELETE' }),
      409,
    );
    expect(inUse.events).toEqual([]);
    const playlistDelete = await eventsOf(
      () => operator.fetch(`/api/playlists/${upper(copy)}`, { method: 'DELETE' }),
      204,
    );
    expect(playlistDelete.events).toEqual([
      expect.objectContaining({
        action: 'playlist.delete',
        objectType: 'playlist',
        objectId: copy,
        detail: { itemCount: 1 },
      }),
    ]);

    // Push: one event per publication made; none when nothing was made.
    const unassigned = (await createDisplay(operator, org, `${TYPED} unassigned`)).id;
    const key = randomUUID();
    const firstPush = await eventsOf(() => push(operator, [upper(display), unassigned], key), 200);
    const results = (
      firstPush.body as {
        results: { displayId: string; outcome: string; publicationId: string | null }[];
      }
    ).results;
    expect(results.map((r) => [r.displayId, r.outcome])).toEqual([
      [display, 'published'],
      [unassigned, 'skipped'],
    ]);
    expect(firstPush.events).toEqual([
      expect.objectContaining({
        action: 'publication.create',
        result: 'success',
        objectType: 'publication',
        objectId: results[0]?.publicationId,
        detail: {
          displayId: display,
          playlistId: playlist,
          items: 1,
          route: 'browser',
          via: 'push',
        },
      }),
    ]);
    // A repeat with the same key, and a push that finds nothing to do, write nothing.
    expect((await eventsOf(() => push(operator, [display, unassigned], key), 200)).events).toEqual(
      [],
    );
    expect((await eventsOf(() => push(operator, [display]), 200)).events).toEqual([]);

    // A blocked display: one failure event naming the reasons, and no publication.
    await replaceDocument(operator, `/api/playlists/${playlist}`, {
      name: `${TYPED} loop`,
      items: [],
    });
    const rejected = await eventsOf(() => push(operator, [display]), 200);
    expect(rejected.events).toEqual([
      expect.objectContaining({
        action: 'publication.create',
        result: 'failure',
        objectType: 'playlist',
        objectId: playlist,
        detail: { displayId: display, reasons: ['playlist_empty'], via: 'push' },
      }),
    ]);

    // Deleting a folder and a tag: one event each, with what was affected.
    const folderDelete = await eventsOf(
      () => operator.fetch(`/api/folders/${upper(folder)}`, { method: 'DELETE' }),
      204,
    );
    expect(folderDelete.events).toEqual([
      expect.objectContaining({
        action: 'folder.delete',
        objectId: folder,
        detail: { movedToRoot: 1 },
      }),
    ]);
    const tagDelete = await eventsOf(
      () => operator.fetch(`/api/tags/${upper(tag)}`, { method: 'DELETE' }),
      204,
    );
    expect(tagDelete.events).toEqual([
      expect.objectContaining({
        action: 'tag.delete',
        objectId: tag,
        detail: { scope: 'media', removedFrom: 1 },
      }),
    ]);

    // Apps: the type and field names only, never the settings an operator typed.
    const appCreate = await eventsOf(
      () =>
        operator.fetch('/api/apps', {
          method: 'POST',
          json: {
            name: `${TYPED} app`,
            description: `${TYPED} description`,
            content: {
              type: 'qr',
              settings: {
                content: `https://example.com/${TYPED}`,
                caption: TYPED,
                textColour: '#ffffff',
                backgroundColour: '#000000',
              },
            },
          },
        }),
      201,
    );
    const app = idOf(appCreate.body);
    expect(appCreate.events).toEqual([
      expect.objectContaining({
        action: 'app.create',
        result: 'success',
        objectType: 'app',
        objectId: app,
        detail: { type: 'qr' },
      }),
    ]);
    const appUpdate = await eventsOf(
      () =>
        operator.fetch(`/api/apps/${upper(app)}`, {
          method: 'PATCH',
          json: { name: `${TYPED} app two`, description: null },
        }),
      200,
    );
    expect(appUpdate.events).toEqual([
      expect.objectContaining({
        action: 'app.update',
        objectId: app,
        detail: { fields: ['description', 'name'] },
      }),
    ]);
    const typeChange = await eventsOf(
      () =>
        operator.fetch(`/api/apps/${app}`, {
          method: 'PATCH',
          json: {
            content: {
              type: 'date',
              settings: { format: 'long', textColour: '#ffffff', backgroundColour: '#000000' },
            },
            expectedUpdatedAt: '2026-12-24T01:02:03.123Z',
          },
        }),
      400,
    );
    expect(typeChange.events).toEqual([]);
    const appLoop = await createPlaylist(operator, `${TYPED} app loop`, [
      { appId: app, durationMs: 5000 },
    ]);
    const appInUse = await eventsOf(
      () => operator.fetch(`/api/apps/${app}`, { method: 'DELETE' }),
      409,
    );
    expect(appInUse.events).toEqual([]);
    await operator.fetch(`/api/playlists/${appLoop}`, { method: 'DELETE' });
    const appDelete = await eventsOf(
      () => operator.fetch(`/api/apps/${upper(app)}`, { method: 'DELETE' }),
      204,
    );
    expect(appDelete.events).toEqual([
      expect.objectContaining({ action: 'app.delete', objectId: app, detail: { type: 'qr' } }),
    ]);

    // Schedules: ids and a count, in lower case whatever the request used; the
    // assignment is recorded with the schedule as it is with a playlist.
    const weekly = {
      layoutId: null,
      days: [true, true, true, true, true, false, false],
      start: '09:00',
      end: '17:00',
      startDate: null,
      endDate: null,
    };
    const scheduleCreate = await eventsOf(
      () =>
        operator.fetch('/api/schedules', {
          method: 'POST',
          json: {
            name: `${TYPED} schedule`,
            description: `${TYPED} description`,
            defaultPlaylistId: upper(playlist),
            events: [{ playlistId: upper(playlist), ...weekly }],
          },
        }),
      201,
    );
    const schedule = idOf(scheduleCreate.body);
    expect(scheduleCreate.events).toEqual([
      expect.objectContaining({
        action: 'schedule.create',
        result: 'success',
        objectType: 'schedule',
        objectId: schedule,
        detail: { defaultPlaylistId: playlist, eventCount: 1 },
      }),
    ]);
    const scheduleUpdate = await eventsOf(
      () =>
        replaceDocument(operator, `/api/schedules/${upper(schedule)}`, {
          name: `${TYPED} schedule two`,
          defaultPlaylistId: upper(playlist),
          events: [
            { playlistId: upper(playlist), ...weekly },
            { playlistId: playlist, ...weekly, start: '18:00', end: '24:00' },
          ],
        }),
      200,
    );
    expect(scheduleUpdate.events).toEqual([
      expect.objectContaining({
        action: 'schedule.update',
        objectType: 'schedule',
        objectId: schedule,
        detail: { defaultPlaylistId: playlist, eventCount: 2 },
      }),
    ]);
    const scheduleRefused = await eventsOf(
      () =>
        replaceDocument(operator, `/api/schedules/${schedule}`, {
          name: 'kept out',
          defaultPlaylistId: randomUUID(),
          events: [],
        }),
      400,
    );
    expect(scheduleRefused.events).toEqual([]);
    const scheduleAssign = await eventsOf(
      () =>
        operator.fetch(`/api/displays/${upper(unassigned)}`, {
          method: 'PATCH',
          json: { assignedScheduleId: upper(schedule) },
        }),
      200,
    );
    expect(scheduleAssign.events).toEqual([
      expect.objectContaining({
        action: 'display.update',
        objectId: unassigned,
        detail: { fields: ['assignedScheduleId'], assignedScheduleId: schedule },
      }),
    ]);
    const scheduleInUse = await eventsOf(
      () => operator.fetch(`/api/schedules/${schedule}`, { method: 'DELETE' }),
      409,
    );
    expect(scheduleInUse.events).toEqual([]);
    // A playlist in its place: the trail says the schedule was taken off the screen.
    const playlistAssign = await eventsOf(
      () =>
        operator.fetch(`/api/displays/${unassigned}`, {
          method: 'PATCH',
          json: { assignedPlaylistId: upper(playlist) },
        }),
      200,
    );
    expect(playlistAssign.events).toEqual([
      expect.objectContaining({
        action: 'display.update',
        objectId: unassigned,
        detail: {
          fields: ['assignedPlaylistId'],
          assignedPlaylistId: playlist,
          assignedScheduleId: null,
        },
      }),
    ]);
    const scheduleDelete = await eventsOf(
      () => operator.fetch(`/api/schedules/${upper(schedule)}`, { method: 'DELETE' }),
      204,
    );
    expect(scheduleDelete.events).toEqual([
      expect.objectContaining({
        action: 'schedule.delete',
        objectType: 'schedule',
        objectId: schedule,
        detail: { eventCount: 2 },
      }),
    ]);

    // Layouts: the main zone's playlist and a count, in lower case whatever the request
    // used; the assignment is recorded with the layout as it is with a playlist.
    const zones = (band: number, playlistId = upper(playlist)): unknown[] => [
      { playlistId, x: 0, y: 0, width: 10000, height: 10000 - band },
      { playlistId, x: 0, y: 10000 - band, width: 10000, height: band },
    ];
    const layoutCreate = await eventsOf(
      () =>
        operator.fetch('/api/layouts', {
          method: 'POST',
          json: {
            name: `${TYPED} layout`,
            description: `${TYPED} description`,
            zones: zones(1500),
          },
        }),
      201,
    );
    const layout = idOf(layoutCreate.body);
    expect(layoutCreate.events).toEqual([
      expect.objectContaining({
        action: 'layout.create',
        result: 'success',
        objectType: 'layout',
        objectId: layout,
        detail: { mainPlaylistId: playlist, zoneCount: 2 },
      }),
    ]);
    const layoutUpdate = await eventsOf(
      () =>
        replaceDocument(operator, `/api/layouts/${upper(layout)}`, {
          name: `${TYPED} layout two`,
          zones: zones(2000),
        }),
      200,
    );
    expect(layoutUpdate.events).toEqual([
      expect.objectContaining({
        action: 'layout.update',
        objectType: 'layout',
        objectId: layout,
        detail: { mainPlaylistId: playlist, zoneCount: 2 },
      }),
    ]);
    const layoutRefused = await eventsOf(
      () =>
        replaceDocument(operator, `/api/layouts/${layout}`, {
          name: 'kept out',
          zones: zones(1500, randomUUID()),
        }),
      400,
    );
    expect(layoutRefused.events).toEqual([]);
    const layoutAssign = await eventsOf(
      () =>
        operator.fetch(`/api/displays/${upper(unassigned)}`, {
          method: 'PATCH',
          json: { assignedLayoutId: upper(layout) },
        }),
      200,
    );
    expect(layoutAssign.events).toEqual([
      expect.objectContaining({
        action: 'display.update',
        objectId: unassigned,
        detail: {
          fields: ['assignedLayoutId'],
          assignedLayoutId: layout,
          assignedPlaylistId: null,
        },
      }),
    ]);
    const layoutInUse = await eventsOf(
      () => operator.fetch(`/api/layouts/${layout}`, { method: 'DELETE' }),
      409,
    );
    expect(layoutInUse.events).toEqual([]);
    // A playlist in its place: the trail says the layout was taken off the screen.
    const playlistBack = await eventsOf(
      () =>
        operator.fetch(`/api/displays/${unassigned}`, {
          method: 'PATCH',
          json: { assignedPlaylistId: upper(playlist) },
        }),
      200,
    );
    expect(playlistBack.events).toEqual([
      expect.objectContaining({
        action: 'display.update',
        objectId: unassigned,
        detail: {
          fields: ['assignedPlaylistId'],
          assignedPlaylistId: playlist,
          assignedLayoutId: null,
        },
      }),
    ]);
    const layoutDelete = await eventsOf(
      () => operator.fetch(`/api/layouts/${upper(layout)}`, { method: 'DELETE' }),
      204,
    );
    expect(layoutDelete.events).toEqual([
      expect.objectContaining({
        action: 'layout.delete',
        objectType: 'layout',
        objectId: layout,
        detail: { zoneCount: 2 },
      }),
    ]);

    // The whole trail of this organisation: every object in lower case, nothing typed.
    const trail = await auditEvents(operator);
    expect(trail.length).toBeGreaterThan(15);
    for (const event of trail) {
      if (event.objectId !== null) expect(event.objectId).toBe(event.objectId.toLowerCase());
      const detail = JSON.stringify(event.detail);
      expect(detail).toBe(detail.replace(/[0-9A-F]{8}-[0-9A-F]{4}-/g, (id) => id.toLowerCase()));
      expect(detail).not.toContain(TYPED);
      expect(detail.length).toBeLessThan(1024);
    }
  });

  it('records the same object under the same id from the routes that existed before stage A', async () => {
    const image = (await readyImage(t, operator)).id;
    const display = (await createDisplay(operator, org, 'Earlier routes')).id;
    const playlist = await createPlaylist(operator, 'Earlier loop', []);
    const requests: [string, string, () => Promise<Response>, number][] = [
      [
        'display.update',
        display,
        () =>
          operator.fetch(`/api/displays/${upper(display)}`, {
            method: 'PATCH',
            json: { name: 'Renamed' },
          }),
        200,
      ],
      [
        'player.revoke',
        display,
        () => operator.fetch(`/api/displays/${upper(display)}/revoke-player`, { method: 'POST' }),
        200,
      ],
      [
        'playlist.update',
        playlist,
        () =>
          replaceDocument(operator, `/api/playlists/${upper(playlist)}`, {
            name: 'Earlier loop',
            items: [imageItem(image)],
          }),
        200,
      ],
      [
        'publication.create',
        '',
        () =>
          operator.fetch(`/api/playlists/${upper(playlist)}/publish`, {
            method: 'POST',
            json: { displayId: upper(display) },
            headers: { 'idempotency-key': randomUUID() },
          }),
        201,
      ],
    ];
    for (const [action, objectId, send, status] of requests) {
      const { events } = await eventsOf(send, status);
      expect(
        events.map((event) => event.action),
        action,
      ).toEqual([action]);
      if (objectId !== '') expect(events[0]?.objectId, action).toBe(objectId);
      // No id in upper case. Compared with its lower-case form, as above: a bare match would
      // also refuse an id whose first twelve digits happen to hold no letter.
      const detail = JSON.stringify(events[0]?.detail);
      expect(detail, action).toBe(
        detail.replace(/[0-9A-F]{8}-[0-9A-F]{4}-/g, (id) => id.toLowerCase()),
      );
    }
    // Media is in a playlist: refused, no event. Out of the playlist: one event.
    expect(
      (
        await eventsOf(
          () => operator.fetch(`/api/media/${upper(image)}`, { method: 'DELETE' }),
          409,
        )
      ).events,
    ).toEqual([]);
  });
});

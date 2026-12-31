/**
 * Portal v2, stage A: assign, then push (decision P2-05).
 *
 * Assigning a playlist and editing it change nothing on a display. The push plan
 * says what a push would do for each display, and a push builds one immutable
 * publication per chosen display through the same code as publishing.
 */
import { randomUUID } from 'node:crypto';
import {
  ABSOLUTE,
  DisplayDtoSchema,
  ManifestSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  isMediaItem,
  type DisplayDto,
  type Manifest,
  type PushContent,
  type PushPlanResponse,
  type PushPlanRow,
  type PushResult,
} from '@tinnox/contracts';
import { waitForLockWaiters, withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MANIFEST_BATCH_SIZE } from '../src/publishing.ts';
import {
  CLOCK,
  appItem,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  auditEvents,
  createApp,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  desiredPublicationId,
  expectError,
  faultyPool,
  imageItem,
  layoutZones,
  pairPlayer,
  pngBytes,
  push,
  readyImage,
  replaceDocument,
  scheduleEvent,
  signIn,
  startTestApp,
  uploadBytes,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

interface ErrorBody {
  error: { code: string; message: string; details?: { path: string; code?: string }[] };
}

describe('assign, then push', () => {
  let t: TestApp;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let alice: Operator;
  let bob: Operator;
  /** Ready images of organisation A, reused by tests that do not delete them. */
  let imageA: string;
  let imageB: string;

  beforeAll(async () => {
    t = await startTestApp();
    orgA = await createOrg('Push A');
    orgB = await createOrg('Push B');
    alice = await signIn(t, orgA);
    bob = await signIn(t, orgB);
    imageA = (await readyImage(t, alice)).id;
    imageB = (await readyImage(t, alice, { width: 20, height: 40 })).id;
  });
  afterAll(async () => {
    await t.close();
  });

  async function plan(operator: Operator): Promise<PushPlanResponse> {
    const response = await operator.fetch('/api/push');
    expect(response.status).toBe(200);
    return PushPlanResponseSchema.parse(await response.json());
  }

  async function planRow(operator: Operator, displayId: string): Promise<PushPlanRow> {
    const row = (await plan(operator)).items.find((item) => item.display.id === displayId);
    if (row === undefined) throw new Error('the display is not in the push plan');
    return row;
  }

  async function pushed(
    operator: Operator,
    displayIds: readonly string[],
    key?: string,
    contents?: readonly PushContent[],
  ): Promise<PushResult[]> {
    const response = await push(operator, displayIds, key, contents);
    expect(response.status, await response.clone().text()).toBe(200);
    return PushResponseSchema.parse(await response.json()).results;
  }

  async function publications(
    org: TestOrg,
    displayId: string,
  ): Promise<{ id: string; playlistId: string; manifest: Manifest }[]> {
    return withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ id: string; playlist_id: string; manifest: unknown }>(
        'SELECT id, playlist_id, manifest FROM publication WHERE display_id = $1 ORDER BY created_at',
        [displayId],
      );
      return rows.map((row) => ({
        id: row.id,
        playlistId: row.playlist_id,
        manifest: ManifestSchema.parse(row.manifest),
      }));
    });
  }

  async function getDisplay(operator: Operator, id: string): Promise<DisplayDto> {
    const response = await operator.fetch(`/api/displays/${id}`);
    expect(response.status).toBe(200);
    return DisplayDtoSchema.parse(await response.json());
  }

  function savePlaylist(
    operator: Operator,
    id: string,
    items: readonly unknown[],
    name = 'Loop',
  ): Promise<Response> {
    return replaceDocument(operator, `/api/playlists/${id}`, { name, items });
  }

  /** A display with a publishable playlist assigned to it. Nothing is pushed. */
  async function assigned(
    operator: Operator,
    org: TestOrg,
    mediaIds: readonly string[],
    name = 'Assigned display',
  ): Promise<{ displayId: string; playlistId: string }> {
    const display = await createDisplay(operator, org, name);
    const playlistId = await createPlaylist(
      operator,
      'Loop',
      mediaIds.map((id) => imageItem(id)),
    );
    await assignPlaylist(operator, display.id, playlistId);
    return { displayId: display.id, playlistId };
  }

  /** Media positions recorded for a publication, as [position, media id]. */
  async function publicationFiles(publicationId: string | null | undefined): Promise<unknown[]> {
    return withOrg(t.pool, orgA.orgId, async (tx) => {
      const { rows } = await tx.query<{ position: number; media_id: string }>(
        'SELECT position, media_id FROM publication_asset WHERE publication_id = $1 ORDER BY position',
        [publicationId],
      );
      return rows.map((row) => [row.position, row.media_id]);
    });
  }

  /** Sets a display's canvas, with no content rectangle. */
  async function setCanvas(displayId: string, width: number, height: number): Promise<void> {
    const response = await alice.fetch(`/api/displays/${displayId}`, {
      method: 'PATCH',
      json: { canvas: { width, height } },
    });
    expect(response.status, await response.clone().text()).toBe(200);
  }

  describe('assigning', () => {
    it('records the playlist on the display and changes nothing on the display itself', async () => {
      const display = await createDisplay(alice, orgA, 'Reception');
      const player = await pairPlayer(t, alice, display.id);
      const playlistId = await createPlaylist(alice, 'Reception loop', [imageItem(imageA)]);
      expect((await getDisplay(alice, display.id)).assignedPlaylist).toBeNull();

      const response = await alice.fetch(`/api/displays/${display.id}`, {
        method: 'PATCH',
        json: { assignedPlaylistId: playlistId, description: 'Front desk, left of the door' },
      });
      expect(response.status).toBe(200);
      const dto = DisplayDtoSchema.parse(await response.json());
      expect(dto.assignedPlaylist).toEqual({ id: playlistId, name: 'Reception loop' });
      expect(dto.description).toBe('Front desk, left of the door');
      const listed = (await (await alice.fetch('/api/displays')).json()) as { items: DisplayDto[] };
      expect(listed.items.find((item) => item.id === display.id)).toEqual(dto);

      // Nothing was published: the display has no desired publication and its player gets none.
      expect(await desiredPublicationId(alice, display.id)).toBeNull();
      expect(await publications(orgA, display.id)).toEqual([]);
      expect((await fetch(`${t.url}/player/manifest`, { headers: player.headers })).status).toBe(
        204,
      );
      expect(await planRow(alice, display.id)).toEqual({
        display: { id: display.id, name: 'Reception' },
        playlist: { id: playlistId, name: 'Reception loop' },
        schedule: null,
        layout: null,
        state: 'never_pushed',
        issues: [],
        lastPushedAt: null,
      });

      const [event] = (await auditEvents(alice, '&category=display')).filter(
        (e) => e.action === 'display.update' && e.objectId === display.id,
      );
      expect(event?.detail).toEqual({
        fields: ['assignedPlaylistId', 'description'],
        assignedPlaylistId: playlistId,
      });

      // Removing the assignment is as quiet.
      await assignPlaylist(alice, display.id, null);
      expect((await getDisplay(alice, display.id)).assignedPlaylist).toBeNull();
      expect((await planRow(alice, display.id)).state).toBe('nothing_assigned');
    });

    it('answers 404 for an unknown playlist and for a playlist of another organisation', async () => {
      const display = await createDisplay(alice, orgA, 'Unassigned');
      const foreign = await createPlaylist(bob, 'Theirs');
      for (const playlistId of [randomUUID(), foreign]) {
        const response = await alice.fetch(`/api/displays/${display.id}`, {
          method: 'PATCH',
          json: { name: 'Renamed', assignedPlaylistId: playlistId },
        });
        expect(response.status).toBe(404);
        expect(((await response.json()) as ErrorBody).error.message).toBe(
          'The playlist was not found.',
        );
      }
      // The rename sent with the refused assignment was not saved.
      expect(await getDisplay(alice, display.id)).toMatchObject({
        name: 'Unassigned',
        assignedPlaylist: null,
      });
    });

    it('sets a description and display tags, refuses media tags, and leaves updatedAt alone for tags', async () => {
      const display = await createDisplay(alice, orgA, 'Tagged');
      const tag = async (scope: string, name: string): Promise<string> =>
        (
          (await (
            await alice.fetch('/api/tags', {
              method: 'POST',
              json: { scope, name: `${name} ${randomUUID().slice(0, 8)}` },
            })
          ).json()) as { id: string }
        ).id;
      const floor = await tag('display', 'Ground floor');
      const mediaTag = await tag('media', 'Campaign');
      const before = await getDisplay(alice, display.id);
      expect(before).toMatchObject({ description: null, tagIds: [] });

      const tagged = await alice.fetch(`/api/displays/${display.id}`, {
        method: 'PATCH',
        json: { tagIds: [floor] },
      });
      const afterTags = DisplayDtoSchema.parse(await tagged.json());
      expect(afterTags.tagIds).toEqual([floor]);
      expect(afterTags.updatedAt).toBe(before.updatedAt);

      for (const [what, tagIds] of [
        ['a media tag', [floor, mediaTag]],
        ['an unknown tag', [randomUUID()]],
      ] as const) {
        const response = await alice.fetch(`/api/displays/${display.id}`, {
          method: 'PATCH',
          json: { description: 'Changed', tagIds },
        });
        expect(response.status, what).toBe(404);
        expect(((await response.json()) as ErrorBody).error.message).toBe('The tag was not found.');
      }
      expect(await getDisplay(alice, display.id)).toMatchObject({
        description: null,
        tagIds: [floor],
      });

      const cleared = await alice.fetch(`/api/displays/${display.id}`, {
        method: 'PATCH',
        json: { description: '', tagIds: [] },
      });
      expect(DisplayDtoSchema.parse(await cleared.json())).toMatchObject({
        description: null,
        tagIds: [],
      });
      const tooLong = await alice.fetch(`/api/displays/${display.id}`, {
        method: 'PATCH',
        json: { description: 'd'.repeat(501) },
      });
      expect(tooLong.status).toBe(400);
    });

    it('round-trips rotation and working hours, keeps them when absent, and clears hours with null', async () => {
      const display = await createDisplay(alice, orgA, 'Turned');
      expect(await getDisplay(alice, display.id)).toMatchObject({
        rotation: 0,
        workingHours: null,
      });
      const hours = [
        { start: '09:00', end: '17:00' },
        null,
        null,
        null,
        null,
        null,
        { start: '10:00', end: '24:00' },
      ];
      const patch = (json: unknown): Promise<Response> =>
        alice.fetch(`/api/displays/${display.id}`, { method: 'PATCH', json });

      const set = await patch({ rotation: 90, workingHours: hours, expectedWorkingHours: null });
      expect(set.status).toBe(200);
      expect(DisplayDtoSchema.parse(await set.json())).toMatchObject({
        rotation: 90,
        workingHours: hours,
      });
      await patch({ name: 'Turned, renamed' });
      expect(await getDisplay(alice, display.id)).toMatchObject({
        rotation: 90,
        workingHours: hours,
      });
      const cleared = await patch({ workingHours: null, expectedWorkingHours: hours });
      expect(DisplayDtoSchema.parse(await cleared.json())).toMatchObject({
        rotation: 90,
        workingHours: null,
      });
      const noDay = Array<null>(7).fill(null);
      for (const bad of [
        { rotation: 45 },
        { workingHours: noDay, expectedWorkingHours: null },
        // The hours the edit started from go with new hours, and only with them (D24).
        { workingHours: hours },
        { expectedWorkingHours: null },
        { name: 'Turned', expectedWorkingHours: null },
      ]) {
        expect((await patch(bad)).status, JSON.stringify(bad)).toBe(400);
      }
    });

    it('refuses hours edited from hours that are no longer stored with 409 stale, and changes nothing (D24)', async () => {
      const { id } = await createDisplay(alice, orgA, 'Hours of two people');
      const patch = (json: unknown): Promise<Response> =>
        alice.fetch(`/api/displays/${id}`, { method: 'PATCH', json });
      const day = { start: '09:00', end: '17:00' };
      const week = [day, day, day, day, day, null, null];
      const noMonday = [null, ...week.slice(1)];
      const withSaturday = [...week.slice(0, 5), day, null];
      const set = await patch({ workingHours: week, expectedWorkingHours: null });
      expect(set.status).toBe(200);

      // Both opened `week`. One closes Monday; the other opens Saturday, and renames the screen.
      const first = { workingHours: noMonday, expectedWorkingHours: week };
      expect((await patch(first)).status).toBe(200);
      const second = await patch({
        name: 'Renamed with it',
        workingHours: withSaturday,
        expectedWorkingHours: week,
      });
      await expectError(second, 'stale');
      expect(await getDisplay(alice, id)).toMatchObject({
        name: 'Hours of two people',
        workingHours: noMonday,
      });

      // The first save again, as after a lost answer: what it asks for is already stored.
      expect((await patch(first)).status).toBe(200);
      // Only the hours are compared: a rename since they were read refuses nothing.
      expect((await patch({ name: 'Renamed since' })).status).toBe(200);
      const next = await patch({ workingHours: null, expectedWorkingHours: noMonday });
      expect(next.status).toBe(200);
      expect(await getDisplay(alice, id)).toMatchObject({
        name: 'Renamed since',
        workingHours: null,
      });
    });
  });

  describe('GET /api/push', () => {
    it('reports where every display stands, in display order, with the pending count', async () => {
      const org = await createOrg('Push plan');
      const carol = await signIn(t, org);
      const image = (await readyImage(t, carol)).id;
      const upload = await uploadBytes(carol, await pngBytes());
      const processing = ((await upload.json()) as { media: { id: string } }).media.id;

      const nothing = await createDisplay(carol, org, 'Nothing assigned');
      const never = await assigned(carol, org, [image], 'Never pushed');
      const current = await assigned(carol, org, [image], 'Up to date');
      const changed = await assigned(carol, org, [image], 'Changes waiting');
      const empty = await assigned(carol, org, [], 'Blocked, empty');
      const stuck = await assigned(carol, org, [image], 'Blocked, was pushed');
      await pushed(carol, [current.displayId, changed.displayId, stuck.displayId]);
      await savePlaylist(carol, changed.playlistId, [imageItem(image, 9)]);
      await savePlaylist(carol, stuck.playlistId, [imageItem(image), imageItem(processing)]);

      const result = await plan(carol);
      expect(result.items.map((row) => [row.display.name, row.state])).toEqual([
        ['Nothing assigned', 'nothing_assigned'],
        ['Never pushed', 'never_pushed'],
        ['Up to date', 'up_to_date'],
        ['Changes waiting', 'changes'],
        ['Blocked, empty', 'blocked'],
        ['Blocked, was pushed', 'blocked'],
      ]);
      // Pending is what a push would act on: never pushed and changes. Blocked is not.
      expect(result.pendingCount).toBe(2);

      const row = (displayId: string): PushPlanRow | undefined =>
        result.items.find((item) => item.display.id === displayId);
      expect(row(nothing.id)).toMatchObject({ playlist: null, issues: [], lastPushedAt: null });
      expect(row(never.displayId)).toMatchObject({
        playlist: { id: never.playlistId, name: 'Loop' },
        issues: [],
        lastPushedAt: null,
      });
      expect(row(current.displayId)?.lastPushedAt).not.toBeNull();
      expect(row(changed.displayId)?.lastPushedAt).not.toBeNull();
      // The same shape as the details of a refused publish.
      expect(row(empty.displayId)).toMatchObject({
        issues: [{ path: 'playlist', code: 'playlist_empty' }],
        lastPushedAt: null,
      });
      expect(row(stuck.displayId)?.issues).toEqual([
        expect.objectContaining({ path: 'items[1]', code: 'media_not_ready' }),
      ]);
      expect(row(stuck.displayId)?.lastPushedAt).not.toBeNull();

      // The plan is a read: asking for it wrote nothing.
      expect(await desiredPublicationId(carol, never.displayId)).toBeNull();
      expect(await publications(org, never.displayId)).toEqual([]);
    });

    it('compares content, not timestamps: a change shows up and a reverted change goes away', async () => {
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA, imageB], 'Compared');
      const original = [imageItem(imageA), imageItem(imageB)];
      await pushed(alice, [displayId]);
      const state = async (): Promise<string> => (await planRow(alice, displayId)).state;
      expect(await state()).toBe('up_to_date');
      const patch = (json: unknown): Promise<Response> =>
        alice.fetch(`/api/displays/${displayId}`, { method: 'PATCH', json });

      const playlistChanges: [string, unknown[]][] = [
        ['a different duration', [imageItem(imageA, 6), imageItem(imageB)]],
        ['a different order', [imageItem(imageB), imageItem(imageA)]],
        ['one item fewer', [imageItem(imageA)]],
        ['one item more', [...original, imageItem(imageA)]],
        ['another fit', [{ ...imageItem(imageA), fit: 'cover' }, imageItem(imageB)]],
      ];
      for (const [what, items] of playlistChanges) {
        expect((await savePlaylist(alice, playlistId, items)).status, what).toBe(200);
        expect(await state(), what).toBe('changes');
        await savePlaylist(alice, playlistId, original);
        expect(await state(), `${what}, reverted`).toBe('up_to_date');
      }

      const displayChanges: [string, unknown, unknown][] = [
        ['another default fit', { defaultFit: 'cover' }, { defaultFit: 'contain' }],
        [
          'another canvas',
          { canvas: { width: 1920, height: 1080 } },
          { canvas: { width: 640, height: 360 } },
        ],
        [
          'a content rectangle',
          { contentRect: { x: 0, y: 0, width: 320, height: 180 } },
          { contentRect: null },
        ],
      ];
      for (const [what, change, revert] of displayChanges) {
        expect((await patch(change)).status, what).toBe(200);
        expect(await state(), what).toBe('changes');
        await patch(revert);
        expect(await state(), `${what}, reverted`).toBe('up_to_date');
      }

      // What a player is not given is not a change: names, descriptions, an explicit
      // fit equal to the default, tags.
      await savePlaylist(
        alice,
        playlistId,
        [{ ...imageItem(imageA), fit: 'contain' }, imageItem(imageB)],
        'Renamed loop',
      );
      await patch({ name: 'Renamed display', description: 'Moved to the foyer' });
      expect(await planRow(alice, displayId)).toMatchObject({
        state: 'up_to_date',
        display: { name: 'Renamed display' },
        playlist: { name: 'Renamed loop' },
      });

      // Another playlist with different content is a change; with the same content it is not.
      const different = await createPlaylist(alice, 'Different', [imageItem(imageB, 7)]);
      const twin = await createPlaylist(alice, 'Twin', original);
      await assignPlaylist(alice, displayId, different);
      expect(await state()).toBe('changes');
      await assignPlaylist(alice, displayId, twin);
      expect(await state()).toBe('up_to_date');
      await assignPlaylist(alice, displayId, null);
      const unassigned = await planRow(alice, displayId);
      expect(unassigned.state).toBe('nothing_assigned');
      // It still has the publication it was given.
      expect(unassigned.lastPushedAt).not.toBeNull();
      expect(await publications(orgA, displayId)).toHaveLength(1);
    });

    it('sees an app settings edit as a change, pushes it once, and offers a push back when the app is removed', async () => {
      const app = await createApp(alice, CLOCK, 'Push clock');
      const display = await createDisplay(alice, orgA, 'Clock display');
      const playlistId = await createPlaylist(alice, 'Clock loop', [
        appItem(app.id),
        imageItem(imageA),
      ]);
      await assignPlaylist(alice, display.id, playlistId);
      const state = async (): Promise<string> => (await planRow(alice, display.id)).state;
      expect(await state()).toBe('never_pushed');
      await pushed(alice, [display.id]);
      expect((await publications(orgA, display.id))[0]?.manifest.schemaVersion).toBe(3);
      expect(await state()).toBe('up_to_date');

      const settings = { ...CLOCK.settings, showSeconds: false };
      const edit = await alice.fetch(`/api/apps/${app.id}`, {
        method: 'PATCH',
        json: { content: { type: 'clock', settings }, expectedUpdatedAt: app.updatedAt },
      });
      expect(edit.status).toBe(200);
      expect(await state()).toBe('changes');
      const [result] = await pushed(alice, [display.id]);
      expect(result?.outcome).toBe('published');
      expect(await state()).toBe('up_to_date');
      const latest = (await publications(orgA, display.id)).at(-1)?.manifest;
      expect(latest?.assets[0]).toMatchObject({ kind: 'app', content: { settings } });
      // Pushing again changes nothing.
      expect((await pushed(alice, [display.id]))[0]?.outcome).toBe('unchanged');
      expect(await publications(orgA, display.id)).toHaveLength(2);

      // Without the app the draft is v1 again: a change, then up to date.
      expect((await savePlaylist(alice, playlistId, [imageItem(imageA)])).status).toBe(200);
      expect(await state()).toBe('changes');
      await pushed(alice, [display.id]);
      expect((await publications(orgA, display.id)).at(-1)?.manifest.schemaVersion).toBe(1);
      expect(await state()).toBe('up_to_date');
    });

    it('sees rotation, working hours, transition and a media window as changes', async () => {
      const image = (await readyImage(t, alice)).id;
      const { displayId, playlistId } = await assigned(alice, orgA, [image], 'Playback options');
      await pushed(alice, [displayId]);
      // A publication made at the default options is v1, and it matches them.
      expect((await publications(orgA, displayId))[0]?.manifest.schemaVersion).toBe(1);
      const state = async (): Promise<string> => (await planRow(alice, displayId)).state;
      expect(await state()).toBe('up_to_date');
      const hours = [{ start: '08:00', end: '18:00' }, null, null, null, null, null, null];

      const changes: [string, () => Promise<Response>, () => Promise<Response>][] = [
        [
          'a rotation',
          () =>
            alice.fetch(`/api/displays/${displayId}`, { method: 'PATCH', json: { rotation: 180 } }),
          () =>
            alice.fetch(`/api/displays/${displayId}`, { method: 'PATCH', json: { rotation: 0 } }),
        ],
        [
          'working hours',
          () =>
            alice.fetch(`/api/displays/${displayId}`, {
              method: 'PATCH',
              json: { workingHours: hours, expectedWorkingHours: null },
            }),
          () =>
            alice.fetch(`/api/displays/${displayId}`, {
              method: 'PATCH',
              json: { workingHours: null, expectedWorkingHours: hours },
            }),
        ],
        [
          'a transition',
          () =>
            replaceDocument(alice, `/api/playlists/${playlistId}`, {
              name: 'Loop',
              transition: 'fade',
              items: [imageItem(image)],
            }),
          () =>
            replaceDocument(alice, `/api/playlists/${playlistId}`, {
              name: 'Loop',
              transition: 'cut',
              items: [imageItem(image)],
            }),
        ],
        [
          'a media window',
          () =>
            alice.fetch(`/api/media/${image}`, {
              method: 'PATCH',
              json: { availableFrom: '2026-12-01T09:00', availableUntil: null },
            }),
          () =>
            alice.fetch(`/api/media/${image}`, {
              method: 'PATCH',
              json: { availableFrom: null, availableUntil: null },
            }),
        ],
      ];
      for (const [what, change, revert] of changes) {
        expect((await change()).status, what).toBe(200);
        expect(await state(), what).toBe('changes');
        expect((await revert()).status, `${what}, reverted`).toBe(200);
        expect(await state(), `${what}, reverted`).toBe('up_to_date');
      }

      // Pushed with hours, the display is up to date against its v2 publication.
      await alice.fetch(`/api/displays/${displayId}`, {
        method: 'PATCH',
        json: { workingHours: hours, expectedWorkingHours: null },
      });
      const [result] = await pushed(alice, [displayId]);
      expect(result?.outcome).toBe('published');
      const stored = (await publications(orgA, displayId)).at(-1)?.manifest;
      expect(stored).toMatchObject({ schemaVersion: 2, workingHours: hours });
      expect(await state()).toBe('up_to_date');
    });

    it('assesses more displays than one batch of manifests, each against its own publication', async () => {
      // The plan compares in batches so that it never holds every manifest at once
      // (publishing.ts). Two full batches and a part of a third: every third display
      // has nothing assigned, the others alternate between two playlists.
      const org = await createOrg('Push batches');
      const dana = await signIn(t, org);
      const image = (await readyImage(t, dana)).id;
      const loops = [
        await createPlaylist(dana, 'Loop one', [imageItem(image, 4)]),
        await createPlaylist(dana, 'Loop two', [imageItem(image, 6)]),
      ] as const;
      const total = MANIFEST_BATCH_SIZE * 2 + 5;
      expect(total).toBeLessThanOrEqual(ABSOLUTE.maxPushDisplays * 2);
      await withOrg(t.testSql('adds screens in bulk, more than one push batch'), org.orgId, (tx) =>
        tx.query(
          `INSERT INTO display (org_id, site_id, name, canvas_width, canvas_height, assigned_playlist_id)
           SELECT app_org_id(), $1, 'Batch ' || g, 640, 360,
                  CASE WHEN g % 3 = 0 THEN NULL WHEN g % 2 = 0 THEN $2::uuid ELSE $3::uuid END
           FROM generate_series(1, $4::int) g`,
          [org.siteId, loops[0], loops[1], total],
        ),
      );
      const listed = (await (await dana.fetch('/api/displays')).json()) as { items: DisplayDto[] };
      expect(listed.items).toHaveLength(total);
      const expectedLoop = (display: DisplayDto): string | null =>
        display.assignedPlaylist?.id ?? null;
      const assignedCount = listed.items.filter((d) => expectedLoop(d) !== null).length;
      expect(assignedCount).toBeGreaterThan(MANIFEST_BATCH_SIZE);

      const before = await plan(dana);
      expect(before.items.map((row) => row.display.id)).toEqual(listed.items.map((d) => d.id));
      expect(before.items.map((row) => row.state)).toEqual(
        listed.items.map((d) => (expectedLoop(d) === null ? 'nothing_assigned' : 'never_pushed')),
      );
      expect(before.pendingCount).toBe(assignedCount);

      // Push everything, at most 200 displays a request.
      const ids = listed.items.map((d) => d.id);
      const results: PushResult[] = [];
      for (let start = 0; start < ids.length; start += ABSOLUTE.maxPushDisplays) {
        results.push(...(await pushed(dana, ids.slice(start, start + ABSOLUTE.maxPushDisplays))));
      }
      expect(results.map((r) => r.outcome)).toEqual(
        listed.items.map((d) => (expectedLoop(d) === null ? 'skipped' : 'published')),
      );

      const after = await plan(dana);
      expect(
        after.items.map((row) => [row.display.id, row.playlist?.id ?? null, row.state]),
      ).toEqual(
        listed.items.map((d) => [
          d.id,
          expectedLoop(d),
          expectedLoop(d) === null ? 'nothing_assigned' : 'up_to_date',
        ]),
      );
      expect(after.pendingCount).toBe(0);

      // Change one of the two playlists: exactly its displays have changes, in every batch.
      await savePlaylist(dana, loops[1], [imageItem(image, 7)], 'Loop two');
      const changed = await plan(dana);
      expect(changed.items.map((row) => row.state)).toEqual(
        listed.items.map((d) =>
          expectedLoop(d) === null
            ? 'nothing_assigned'
            : expectedLoop(d) === loops[1]
              ? 'changes'
              : 'up_to_date',
        ),
      );
      const waiting = listed.items.filter((d) => expectedLoop(d) === loops[1]).length;
      expect(waiting).toBeGreaterThan(MANIFEST_BATCH_SIZE / 2);
      expect(changed.pendingCount).toBe(waiting);
      const overview = (await (await dana.fetch('/api/overview')).json()) as {
        pendingPushCount: number;
      };
      expect(overview.pendingPushCount).toBe(waiting);
    });

    it('lists only the displays of the caller’s organisation', async () => {
      const mine = await assigned(alice, orgA, [imageA], 'Mine');
      const theirs = await createDisplay(bob, orgB, 'Theirs');
      const text = await (await bob.fetch('/api/push')).text();
      expect(text).toContain(theirs.id);
      expect(text).not.toContain(mine.displayId);
      expect(text).not.toContain(mine.playlistId);
      expect((await plan(alice)).items.map((row) => row.display.id)).not.toContain(theirs.id);
    });
  });

  describe('POST /api/push', () => {
    it('publishes the assigned playlist, makes it desired, and answers unchanged the next time', async () => {
      const display = await createDisplay(alice, orgA, 'Lobby');
      await alice.fetch(`/api/displays/${display.id}`, {
        method: 'PATCH',
        json: { defaultFit: 'cover' },
      });
      const playlistId = await createPlaylist(alice, 'Lobby loop', [
        imageItem(imageA, 4),
        { mediaId: imageB, durationMs: 9000, fit: 'contain' },
      ]);
      await assignPlaylist(alice, display.id, playlistId);
      const player = await pairPlayer(t, alice, display.id);

      const [first] = await pushed(alice, [display.id]);
      expect(first).toMatchObject({ displayId: display.id, outcome: 'published', issues: [] });
      const publicationId = first?.publicationId;
      expect(await desiredPublicationId(alice, display.id)).toBe(publicationId);

      // One publication, of the assigned playlist, built as publishing builds it.
      const stored = await publications(orgA, display.id);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ id: publicationId, playlistId });
      expect(stored[0]?.manifest).toMatchObject({
        publicationId,
        displayId: display.id,
        canvas: { width: 640, height: 360 },
        contentRect: null,
        muted: true,
      });
      expect(
        stored[0]?.manifest.assets
          .filter(isMediaItem)
          .map((asset) => [asset.assetId, asset.durationMs, asset.fit]),
      ).toEqual([
        [imageA, 4000, 'cover'],
        [imageB, 9000, 'contain'],
      ]);
      // The player is served it.
      const manifest = await fetch(`${t.url}/player/manifest`, { headers: player.headers });
      expect(((await manifest.json()) as { manifest: unknown }).manifest).toEqual(
        stored[0]?.manifest,
      );

      const events = (await auditEvents(alice, '&category=publication')).filter(
        (e) => e.objectId === publicationId,
      );
      expect(events).toEqual([
        expect.objectContaining({
          action: 'publication.create',
          result: 'success',
          actorId: orgA.membershipId,
          objectType: 'publication',
          detail: { displayId: display.id, playlistId, items: 2, route: 'browser', via: 'push' },
        }),
      ]);
      expect(await planRow(alice, display.id)).toMatchObject({ state: 'up_to_date' });

      // A new push, with a new key, has nothing to do: no second publication.
      const [second] = await pushed(alice, [display.id]);
      expect(second).toEqual({
        displayId: display.id,
        outcome: 'unchanged',
        publicationId,
        issues: [],
      });
      expect(await publications(orgA, display.id)).toHaveLength(1);
      expect(await desiredPublicationId(alice, display.id)).toBe(publicationId);
    });

    it('creates nothing new when a push is repeated with the same Idempotency-Key', async () => {
      const one = await assigned(alice, orgA, [imageA], 'Replay one');
      const two = await assigned(alice, orgA, [imageB], 'Replay two');
      const ids = [one.displayId, two.displayId];
      const key = randomUUID();

      const first = await pushed(alice, ids, key);
      expect(first.map((r) => r.outcome)).toEqual(['published', 'published']);
      const replay = await pushed(alice, ids, key);
      expect(replay).toEqual(first);

      // Even after the playlist changed, the repeat answers with what the first call made.
      await savePlaylist(alice, one.playlistId, [imageItem(imageA, 30)]);
      expect((await planRow(alice, one.displayId)).state).toBe('changes');
      const late = await pushed(alice, ids, key);
      expect(late).toEqual(first);
      for (const [index, displayId] of ids.entries()) {
        const stored = await publications(orgA, displayId);
        expect(stored.map((p) => p.id)).toEqual([first[index]?.publicationId]);
        expect(await desiredPublicationId(alice, displayId)).toBe(first[index]?.publicationId);
      }
      const created = (await auditEvents(alice, '&category=publication')).filter(
        (e) => e.result === 'success' && ids.includes(String(e.detail?.['displayId'])),
      );
      expect(created).toHaveLength(2);

      // The waiting change goes out with a new key, and only for the display that has one.
      const next = await pushed(alice, ids);
      expect(next.map((r) => r.outcome)).toEqual(['published', 'unchanged']);
      expect(next[0]?.publicationId).not.toBe(first[0]?.publicationId);
      expect(next[1]?.publicationId).toBe(first[1]?.publicationId);
      expect(await publications(orgA, one.displayId)).toHaveLength(2);
      expect(await publications(orgA, two.displayId)).toHaveLength(1);
    });

    it('answers commit_outcome_unknown when the COMMIT of a pushed display does not confirm, and repeats with the same key publish nothing twice (SCX-03, D9)', async () => {
      const one = await assigned(alice, orgA, [imageA], 'Unconfirmed one');
      const two = await assigned(alice, orgA, [imageB], 'Unconfirmed two');
      const ids = [one.displayId, two.displayId];
      // Every publication of this app commits for real, and the answer to its COMMIT is lost.
      const lossy = await startTestApp({}, 1000, {
        wrapPool: (pool) =>
          faultyPool(pool, { mode: 'lost-commit-answer', at: /INSERT INTO publication \(id/ }),
      });
      try {
        const operator = await signIn(lossy, orgA);
        const key = randomUUID();
        // The first display is published and its answer lost: the push stops there, and the
        // server does not run it again by itself.
        const first = await push(operator, ids, key);
        expect(first.headers.get('retry-after')).toBeNull();
        await expectError(first, 'commit_outcome_unknown');
        expect(await publications(orgA, one.displayId)).toHaveLength(1);
        expect(await publications(orgA, two.displayId)).toHaveLength(0);
        // The repeat replays the first display and publishes the second, whose answer is lost too.
        await expectError(await push(operator, ids, key), 'commit_outcome_unknown');
        // Both exist now, so a third repeat only replays.
        const done = await push(operator, ids, key);
        expect(done.status, await done.clone().text()).toBe(200);
        const results = PushResponseSchema.parse(await done.json()).results;
        expect(results.map((r) => r.outcome)).toEqual(['published', 'published']);
        for (const [index, displayId] of ids.entries()) {
          const stored = await publications(orgA, displayId);
          expect(stored.map((p) => p.id)).toEqual([results[index]?.publicationId]);
          expect(await desiredPublicationId(alice, displayId)).toBe(results[index]?.publicationId);
        }
        // One audit row per publication, none for a replay.
        const created = (await auditEvents(alice, '&category=publication')).filter(
          (e) => e.result === 'success' && ids.includes(String(e.detail?.['displayId'])),
        );
        expect(created).toHaveLength(2);
      } finally {
        await lossy.close();
      }
    });

    it('creates one publication per display for many concurrent pushes with the same key', async () => {
      const one = await assigned(alice, orgA, [imageA], 'Burst one');
      const two = await assigned(alice, orgA, [imageA, imageB], 'Burst two');
      const ids = [one.displayId, two.displayId];
      const key = randomUUID();
      const responses = await Promise.all(Array.from({ length: 8 }, () => push(alice, ids, key)));
      expect(responses.map((r) => r.status)).toEqual(Array<number>(8).fill(200));
      const bodies = await Promise.all(
        responses.map(async (r) => PushResponseSchema.parse(await r.json()).results),
      );
      for (const results of bodies) expect(results).toEqual(bodies[0]);
      expect(bodies[0]?.map((r) => r.outcome)).toEqual(['published', 'published']);
      for (const displayId of ids) expect(await publications(orgA, displayId)).toHaveLength(1);
    });

    it('reports rejected for a blocked display and leaves its previous publication desired', async () => {
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA], 'Was fine');
      const player = await pairPlayer(t, alice, displayId);
      const [first] = await pushed(alice, [displayId]);
      const previous = first?.publicationId;
      expect(previous).not.toBeNull();

      // The playlist can no longer be published.
      await savePlaylist(alice, playlistId, []);
      expect((await planRow(alice, displayId)).state).toBe('blocked');
      const key = randomUUID();
      const [rejected] = await pushed(alice, [displayId], key);
      expect(rejected).toEqual({
        displayId,
        outcome: 'rejected',
        publicationId: null,
        issues: [expect.objectContaining({ path: 'playlist', code: 'playlist_empty' })],
      });

      // Nothing changed for the display or its player.
      expect(await desiredPublicationId(alice, displayId)).toBe(previous);
      expect((await publications(orgA, displayId)).map((p) => p.id)).toEqual([previous]);
      const manifest = await fetch(`${t.url}/player/manifest`, { headers: player.headers });
      expect(
        ((await manifest.json()) as { manifest: { publicationId: string } }).manifest.publicationId,
      ).toBe(previous);
      // The assignment is still there for the operator to fix.
      expect((await getDisplay(alice, displayId)).assignedPlaylist?.id).toBe(playlistId);

      const [event] = (await auditEvents(alice, '&category=publication&result=failure')).filter(
        (e) => e.objectId === playlistId,
      );
      expect(event).toMatchObject({
        action: 'publication.create',
        result: 'failure',
        objectType: 'playlist',
        detail: { displayId, reasons: ['playlist_empty'], via: 'push' },
      });

      // Once the playlist is fixed, the same key that was rejected can publish.
      await savePlaylist(alice, playlistId, [imageItem(imageB)]);
      const [fixed] = await pushed(alice, [displayId], key);
      expect(fixed?.outcome).toBe('published');
      expect(await desiredPublicationId(alice, displayId)).toBe(fixed?.publicationId);
    });

    it('answers per display, in request order, when the outcomes differ', async () => {
      const blocked = await assigned(alice, orgA, [], 'Mixed blocked');
      const unassigned = await createDisplay(alice, orgA, 'Mixed unassigned');
      const fresh = await assigned(alice, orgA, [imageA], 'Mixed fresh');
      const done = await assigned(alice, orgA, [imageB], 'Mixed done');
      const [already] = await pushed(alice, [done.displayId]);

      const results = await pushed(alice, [
        blocked.displayId,
        unassigned.id,
        fresh.displayId,
        done.displayId,
      ]);
      expect(results.map((r) => [r.displayId, r.outcome])).toEqual([
        [blocked.displayId, 'rejected'],
        [unassigned.id, 'skipped'],
        [fresh.displayId, 'published'],
        [done.displayId, 'unchanged'],
      ]);
      expect(results[1]).toMatchObject({ publicationId: null, issues: [] });
      expect(results[3]?.publicationId).toBe(already?.publicationId);
      // The rejection in front did not stop the display behind it.
      expect(await desiredPublicationId(alice, fresh.displayId)).toBe(results[2]?.publicationId);
      expect(await desiredPublicationId(alice, blocked.displayId)).toBeNull();
      expect(await desiredPublicationId(alice, unassigned.id)).toBeNull();
    });

    it('answers 404 for the whole request when a display is unknown or belongs to another organisation, and writes nothing', async () => {
      const mine = await assigned(alice, orgA, [imageA], 'Not pushed');
      const imageOfB = (await readyImage(t, bob)).id;
      const theirs = await assigned(bob, orgB, [imageOfB], 'Foreign');
      const auditBefore = (await auditEvents(alice, '&category=publication')).length;

      for (const [what, other] of [
        ['an unknown display', randomUUID()],
        ['a display of another organisation', theirs.displayId],
      ] as const) {
        for (const ids of [
          [mine.displayId, other],
          [other, mine.displayId],
        ]) {
          const response = await push(alice, ids);
          expect(response.status, what).toBe(404);
          const body = (await response.json()) as ErrorBody;
          expect(body.error.code).toBe('not_found');
          expect(body.error.message).toBe('The screen was not found.');
        }
      }
      expect(await publications(orgA, mine.displayId)).toEqual([]);
      expect(await desiredPublicationId(alice, mine.displayId)).toBeNull();
      expect(await publications(orgB, theirs.displayId)).toEqual([]);
      expect(await desiredPublicationId(bob, theirs.displayId)).toBeNull();
      expect(await auditEvents(alice, '&category=publication')).toHaveLength(auditBefore);
      expect((await planRow(bob, theirs.displayId)).state).toBe('never_pushed');
    });

    it('requires an Idempotency-Key and a list of 1 to 200 different displays', async () => {
      const { displayId } = await assigned(alice, orgA, [imageA], 'Validated');
      const send = (json: unknown, headers: Record<string, string>): Promise<Response> =>
        alice.fetch('/api/push', { method: 'POST', json, headers });
      const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });

      const withoutKey = await send({ displayIds: [displayId] }, {});
      expect(withoutKey.status).toBe(400);
      expect(((await withoutKey.json()) as ErrorBody).error.code).toBe('bad_request');
      const shortKey = await send({ displayIds: [displayId] }, { 'idempotency-key': 'short' });
      expect(shortKey.status).toBe(400);

      const bodies: [string, unknown][] = [
        ['no list', {}],
        ['an empty list', { displayIds: [] }],
        ['the same display twice', { displayIds: [displayId, displayId.toUpperCase()] }],
        ['an id that is not a UUID', { displayIds: ['all'] }],
        ['201 displays', { displayIds: Array.from({ length: 201 }, () => randomUUID()) }],
        ['an unknown field', { displayIds: [displayId], playlistId: randomUUID() }],
      ];
      for (const [what, body] of bodies) {
        const response = await send(body, key());
        expect(response.status, what).toBe(400);
        expect(((await response.json()) as ErrorBody).error.code, what).toBe('validation_failed');
      }
      expect(await publications(orgA, displayId)).toEqual([]);
      // An id in upper case is the same display.
      const [result] = await pushed(alice, [displayId.toUpperCase()]);
      expect(result).toMatchObject({ displayId, outcome: 'published' });
    });
  });

  describe('POST /api/push for named content (CMS-268)', () => {
    const named = (
      displayId: string,
      id: string,
      kind: PushContent['kind'] = 'playlist',
    ): PushContent => ({ displayId, kind, id });

    it('publishes to a display that has what the push names, and leaves out one that was given something else', async () => {
      const kept = await assigned(alice, orgA, [imageA], 'Named kept');
      const moved = await assigned(alice, orgA, [imageA], 'Named moved');
      const other = await createPlaylist(alice, 'Named other', [imageItem(imageB)]);
      const [before] = await pushed(alice, [moved.displayId]);
      await assignPlaylist(alice, moved.displayId, other);
      const contents = [
        named(moved.displayId.toUpperCase(), moved.playlistId),
        named(kept.displayId, kept.playlistId.toUpperCase()),
      ];
      const events = (await auditEvents(alice, '&category=publication')).length;

      const key = randomUUID();
      const results = await pushed(alice, [moved.displayId, kept.displayId], key, contents);
      expect(results).toEqual([
        { displayId: moved.displayId, outcome: 'reassigned', publicationId: null, issues: [] },
        {
          displayId: kept.displayId,
          outcome: 'published',
          publicationId: expect.any(String) as string,
          issues: [],
        },
      ]);
      // It keeps what it was last given, and what it was given since still waits.
      expect(await desiredPublicationId(alice, moved.displayId)).toBe(before?.publicationId);
      expect(await publications(orgA, moved.displayId)).toHaveLength(1);
      expect(await planRow(alice, moved.displayId)).toMatchObject({
        state: 'changes',
        playlist: { id: other },
      });
      // One row, for the publication: nothing changed on the other.
      expect(await auditEvents(alice, '&category=publication')).toHaveLength(events + 1);

      // The key made nothing for it, so once it has that playlist again a repeat publishes it.
      await savePlaylist(alice, moved.playlistId, [imageItem(imageA, 20)]);
      await assignPlaylist(alice, moved.displayId, moved.playlistId);
      const again = await pushed(alice, [moved.displayId, kept.displayId], key, contents);
      expect(again.map((r) => r.outcome)).toEqual(['published', 'published']);
      expect(again[1]?.publicationId).toBe(results[1]?.publicationId);
      // And a repeat after that answers as it did, whatever is assigned by then.
      await assignPlaylist(alice, moved.displayId, other);
      expect(await pushed(alice, [moved.displayId, kept.displayId], key, contents)).toEqual(again);
    });

    it('tells a schedule and a layout from the playlist they show', async () => {
      const usual = await createPlaylist(alice, 'Named usual', [imageItem(imageA)]);
      const week = await createSchedule(alice, 'Named week', usual, []);
      const split = await createLayout(alice, 'Named split', layoutZones(usual, usual));
      const scheduled = await createDisplay(alice, orgA, 'Named scheduled');
      await assignSchedule(alice, scheduled.id, week.id);
      const zoned = await createDisplay(alice, orgA, 'Named zoned');
      await assignLayout(alice, zoned.id, split.id);
      const both = [scheduled.id, zoned.id];
      const outcomes = async (contents: readonly PushContent[]) =>
        (await pushed(alice, both, undefined, contents)).map((r) => r.outcome);

      expect(await outcomes([named(scheduled.id, usual), named(zoned.id, usual)])).toEqual([
        'reassigned',
        'reassigned',
      ]);
      expect(
        await outcomes([
          named(scheduled.id, week.id, 'layout'),
          named(zoned.id, split.id, 'schedule'),
        ]),
      ).toEqual(['reassigned', 'reassigned']);
      expect(await publications(orgA, scheduled.id)).toEqual([]);
      expect(await publications(orgA, zoned.id)).toEqual([]);
      expect(
        await outcomes([
          named(scheduled.id, week.id, 'schedule'),
          named(zoned.id, split.id, 'layout'),
        ]),
      ).toEqual(['published', 'published']);
    });

    it('says reassigned, not what became of the other content: blocked, or up to date', async () => {
      const chosen = await createPlaylist(alice, 'Named chosen', [imageItem(imageA)]);
      const blocked = await assigned(alice, orgA, [], 'Named blocked');
      const done = await assigned(alice, orgA, [imageB], 'Named done');
      await pushed(alice, [done.displayId]);
      const bare = await createDisplay(alice, orgA, 'Named bare');
      const failures = (await auditEvents(alice, '&category=publication&result=failure')).length;
      const ids = [blocked.displayId, done.displayId, bare.id];
      const results = await pushed(
        alice,
        ids,
        undefined,
        ids.map((id) => named(id, chosen)),
      );
      // Nothing assigned is skipped, as in a push that names no content.
      expect(results.map((r) => r.outcome)).toEqual(['reassigned', 'reassigned', 'skipped']);
      expect(await auditEvents(alice, '&category=publication&result=failure')).toHaveLength(
        failures,
      );
    });

    it('answers for another organisation’s playlist as for one that was never issued', async () => {
      const { displayId } = await assigned(alice, orgA, [imageA], 'Named foreign');
      const theirs = await createPlaylist(bob, 'Theirs', []);
      const [real] = await pushed(alice, [displayId], undefined, [named(displayId, theirs)]);
      const [never] = await pushed(alice, [displayId], undefined, [named(displayId, randomUUID())]);
      expect(real).toEqual({ displayId, outcome: 'reassigned', publicationId: null, issues: [] });
      expect(real).toEqual(never);
    });

    it('requires the content of every listed display, once each', async () => {
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA], 'Named validated');
      const mine = named(displayId, playlistId);
      for (const contents of [[], [mine, mine], [named(randomUUID(), playlistId)]]) {
        const response = await push(alice, [displayId], undefined, contents);
        expect(response.status).toBe(400);
        expect(((await response.json()) as ErrorBody).error.code).toBe('validation_failed');
      }
      expect(await publications(orgA, displayId)).toEqual([]);
    });
  });

  describe('layouts', () => {
    it('publishes every zone of a layout as one version 5 publication, then follows edits', async () => {
      const main = await createPlaylist(alice, 'Main zone loop', [imageItem(imageA, 4)]);
      // Zone 1's first image is in no other zone.
      const band = await createPlaylist(alice, 'Band zone loop', [
        imageItem(imageB, 6),
        imageItem(imageA, 3),
      ]);
      const layout = await createLayout(alice, 'Window split', layoutZones(main, band));
      const display = await createDisplay(alice, orgA, 'Split window');
      await assignLayout(alice, display.id, layout.id);

      // The row names the layout, and its main zone's playlist as the playlist.
      expect(await planRow(alice, display.id)).toEqual({
        display: { id: display.id, name: 'Split window' },
        playlist: { id: main, name: 'Main zone loop' },
        schedule: null,
        layout: { id: layout.id, name: 'Window split' },
        state: 'never_pushed',
        issues: [],
        lastPushedAt: null,
      });

      const [first] = await pushed(alice, [display.id]);
      expect(first).toMatchObject({ outcome: 'published', issues: [] });
      const publicationId = first?.publicationId;
      expect(await desiredPublicationId(alice, display.id)).toBe(publicationId);
      const [stored] = await publications(orgA, display.id);
      // The publication's playlist is the main zone's.
      expect(stored).toMatchObject({ id: publicationId, playlistId: main });
      const manifest = stored?.manifest;
      if (manifest?.schemaVersion !== 5) throw new Error('expected a version 5 manifest');
      // One flat list, main zone first; each zone's rectangle in whole pixels of 640 x 360.
      expect(manifest.assets.map((asset) => asset.durationMs)).toEqual([4000, 6000, 3000]);
      expect(manifest.zones).toEqual([
        {
          rect: { x: 0, y: 0, width: 640, height: 306 },
          count: 1,
          transition: 'cut',
          shuffle: false,
        },
        {
          rect: { x: 0, y: 306, width: 640, height: 54 },
          count: 2,
          transition: 'cut',
          shuffle: false,
        },
      ]);
      // Media of every zone is recorded at its position in the flat list.
      expect(await publicationFiles(publicationId)).toEqual([
        [0, imageA],
        [1, imageB],
        [2, imageA],
      ]);
      const [created] = (await auditEvents(alice, '&category=publication')).filter(
        (e) => e.objectId === publicationId,
      );
      expect(created).toMatchObject({
        action: 'publication.create',
        result: 'success',
        objectType: 'publication',
        detail: {
          displayId: display.id,
          playlistId: main,
          layoutId: layout.id,
          items: 3,
          route: 'browser',
          via: 'push',
        },
      });
      expect(created?.detail).not.toHaveProperty('scheduleId');

      // Equal to what would be built now: nothing to push. A new name is not part of it.
      expect(await planRow(alice, display.id)).toMatchObject({ state: 'up_to_date' });
      const renamed = await replaceDocument(alice, `/api/layouts/${layout.id}`, {
        name: 'Window split two',
        zones: layoutZones(main, band),
      });
      expect(renamed.status).toBe(200);
      expect(await planRow(alice, display.id)).toMatchObject({
        layout: { name: 'Window split two' },
        state: 'up_to_date',
      });
      expect((await pushed(alice, [display.id]))[0]).toMatchObject({
        outcome: 'unchanged',
        publicationId,
      });

      // A new band height moves the rectangles: a change, published once.
      const taller = await replaceDocument(alice, `/api/layouts/${layout.id}`, {
        name: 'Window split two',
        zones: layoutZones(main, band, 20),
      });
      expect(taller.status).toBe(200);
      expect(await planRow(alice, display.id)).toMatchObject({ state: 'changes' });
      expect((await pushed(alice, [display.id]))[0]?.outcome).toBe('published');
      const edited = (await publications(orgA, display.id)).at(-1)?.manifest;
      if (edited?.schemaVersion !== 5) throw new Error('expected a version 5 manifest');
      expect(edited.zones.map((zone) => zone.rect)).toEqual([
        { x: 0, y: 0, width: 640, height: 288 },
        { x: 0, y: 288, width: 640, height: 72 },
      ]);

      // A playlist in place of the layout offers a push back to a version every player takes.
      await assignPlaylist(alice, display.id, main);
      expect(await planRow(alice, display.id)).toMatchObject({ layout: null, state: 'changes' });
      expect((await pushed(alice, [display.id]))[0]?.outcome).toBe('published');
      const plain = (await publications(orgA, display.id)).at(-1)?.manifest;
      expect(plain?.schemaVersion).toBe(1);
      expect(plain).not.toHaveProperty('zones');
    });

    it('blocks a screen on which a zone would be under 16 px, and pushes the others', async () => {
      const main = await createPlaylist(alice, 'Thin main', [imageItem(imageA)]);
      const band = await createPlaylist(alice, 'Thin band', [imageItem(imageB)]);
      const layout = await createLayout(alice, 'Ten per cent', layoutZones(main, band, 10));
      const large = await createDisplay(alice, orgA, 'Large split');
      const small = await createDisplay(alice, orgA, 'Small split');
      await setCanvas(large.id, 1920, 1080);
      await setCanvas(small.id, 192, 96);
      await assignLayout(alice, large.id, layout.id);
      await assignLayout(alice, small.id, layout.id);

      expect(await planRow(alice, large.id)).toMatchObject({ state: 'never_pushed', issues: [] });
      const row = await planRow(alice, small.id);
      expect(row).toMatchObject({
        playlist: { id: main },
        layout: { id: layout.id },
        state: 'blocked',
      });
      expect(row.issues).toEqual([
        {
          path: 'zones[1]',
          code: 'zone_too_small',
          message:
            'On this screen zone 2 of the layout is 192 × 10 px; a zone needs at least 16 px each way. Make it larger in the layout, or assign other content.',
        },
      ]);

      const results = await pushed(alice, [large.id, small.id]);
      expect(results.map((r) => r.outcome)).toEqual(['published', 'rejected']);
      expect(results[1]?.issues).toEqual(row.issues);
      expect(await desiredPublicationId(alice, small.id)).toBeNull();
      const manifest = (await publications(orgA, large.id))[0]?.manifest;
      if (manifest?.schemaVersion !== 5) throw new Error('expected a version 5 manifest');
      expect(manifest.zones.map((zone) => zone.rect)).toEqual([
        { x: 0, y: 0, width: 1920, height: 972 },
        { x: 0, y: 972, width: 1920, height: 108 },
      ]);
      // The failure is recorded against the layout.
      const [event] = (await auditEvents(alice, '&category=publication&result=failure')).filter(
        (e) => e.objectId === layout.id,
      );
      expect(event).toMatchObject({
        action: 'publication.create',
        result: 'failure',
        objectType: 'layout',
        detail: { displayId: small.id, reasons: ['zone_too_small'], via: 'push' },
      });
    });

    it('LYX-03: blocks a stored layout of overlapping zones or one zone, which the schema refuses, instead of a 500', async () => {
      const main = await createPlaylist(alice, 'Planted main', [imageItem(imageA)]);
      const band = await createPlaylist(alice, 'Planted band', [imageItem(imageB)]);
      const overlapping = await createLayout(alice, 'Planted overlap', layoutZones(main, band));
      const single = await createLayout(alice, 'Planted single', layoutZones(main, band));
      // layout_zone holds any count and overlap (D7: cross-row, so the planner holds it). Its
      // rows are replaced, never updated: the band moves up into the main zone.
      await withOrg(
        t.testSql('plants zone sets the layout API refuses'),
        orgA.orgId,
        async (tx) => {
          await tx.query(
            'DELETE FROM layout_zone WHERE layout_id = ANY($1::uuid[]) AND position = 1 AND org_id = app_org_id()',
            [[overlapping.id, single.id]],
          );
          await tx.query(
            `INSERT INTO layout_zone
               (layout_id, position, org_id, playlist_id, x_bp, y_bp, width_bp, height_bp)
             VALUES ($1, 1, app_org_id(), $2, 0, 8000, 10000, 1500)`,
            [overlapping.id, band],
          );
        },
      );
      const first = await createDisplay(alice, orgA, 'Overlap screen');
      const second = await createDisplay(alice, orgA, 'Single-zone screen');
      await assignLayout(alice, first.id, overlapping.id);
      await assignLayout(alice, second.id, single.id);

      const overlapRow = await planRow(alice, first.id);
      expect(overlapRow).toMatchObject({ layout: { id: overlapping.id }, state: 'blocked' });
      expect(overlapRow.issues).toEqual([
        {
          path: 'zones[1]',
          code: 'zone_overlap',
          message:
            'Zone 2 of the layout overlaps zone 1. Open the layout and save it again so that no zones overlap, or assign other content.',
        },
      ]);
      const singleRow = await planRow(alice, second.id);
      expect(singleRow).toMatchObject({ layout: { id: single.id }, state: 'blocked' });
      expect(singleRow.issues).toEqual([
        {
          path: 'layout',
          code: 'zone_count_out_of_range',
          message:
            'This layout has 1 zone; a layout needs 2 to 4. Open the layout and save it with 2 to 4 zones, or assign other content.',
        },
      ]);

      const results = await pushed(alice, [first.id, second.id]);
      expect(results.map((r) => r.outcome)).toEqual(['rejected', 'rejected']);
      expect(results.map((r) => r.issues)).toEqual([overlapRow.issues, singleRow.issues]);
      expect(await desiredPublicationId(alice, first.id)).toBeNull();
      expect(await desiredPublicationId(alice, second.id)).toBeNull();
      const failures = await auditEvents(alice, '&category=publication&result=failure');
      expect(failures.find((e) => e.objectId === overlapping.id)).toMatchObject({
        action: 'publication.create',
        objectType: 'layout',
        detail: { displayId: first.id, reasons: ['zone_overlap'], via: 'push' },
      });
      expect(failures.find((e) => e.objectId === single.id)).toMatchObject({
        action: 'publication.create',
        objectType: 'layout',
        detail: { displayId: second.id, reasons: ['zone_count_out_of_range'], via: 'push' },
      });
    });
  });

  describe('POST /api/playlists/:id/publish', () => {
    function publish(playlistId: string, displayId: string, key = randomUUID()): Promise<Response> {
      return alice.fetch(`/api/playlists/${playlistId}/publish`, {
        method: 'POST',
        json: { displayId },
        headers: { 'idempotency-key': key },
      });
    }

    it('assigns the playlist to the display in the same step', async () => {
      const display = await createDisplay(alice, orgA, 'Published to');
      const first = await createPlaylist(alice, 'First', [imageItem(imageA)]);
      const second = await createPlaylist(alice, 'Second', [imageItem(imageB)]);

      const key = randomUUID();
      const response = await publish(first, display.id, key);
      expect(response.status).toBe(201);
      const { publicationId } = (await response.json()) as { publicationId: string };
      expect((await getDisplay(alice, display.id)).assignedPlaylist).toEqual({
        id: first,
        name: 'First',
      });
      // Published and assigned agree, so there is nothing waiting.
      expect(await planRow(alice, display.id)).toMatchObject({ state: 'up_to_date' });
      const [unchanged] = await pushed(alice, [display.id]);
      expect(unchanged).toMatchObject({ outcome: 'unchanged', publicationId });
      const [event] = (await auditEvents(alice, '&category=publication')).filter(
        (e) => e.objectId === publicationId,
      );
      expect(event?.detail).toMatchObject({ via: 'publish', playlistId: first });
      // The display had no schedule, so the event says nothing about one.
      expect(event?.detail).not.toHaveProperty('assignedScheduleId');
      expect(event?.detail).not.toHaveProperty('scheduleId');

      // Publishing another playlist moves the assignment with it.
      expect((await publish(second, display.id)).status).toBe(201);
      expect((await getDisplay(alice, display.id)).assignedPlaylist?.id).toBe(second);
      expect(await planRow(alice, display.id)).toMatchObject({ state: 'up_to_date' });

      // A repeat of the first publish answers as before and assigns nothing.
      const replay = await publish(first, display.id, key);
      expect(replay.status).toBe(200);
      expect(((await replay.json()) as { replayed: boolean }).replayed).toBe(true);
      expect((await getDisplay(alice, display.id)).assignedPlaylist?.id).toBe(second);
    });

    it('takes a schedule off the display it publishes a playlist to', async () => {
      const display = await createDisplay(alice, orgA, 'Scheduled, then published to');
      const usual = await createPlaylist(alice, 'Usual', [imageItem(imageA)]);
      const other = await createPlaylist(alice, 'Other', [imageItem(imageB)]);
      const schedule = await createSchedule(alice, 'Week', usual, [scheduleEvent(other)]);
      await assignSchedule(alice, display.id, schedule.id);
      expect((await pushed(alice, [display.id]))[0]?.outcome).toBe('published');

      const published = await publish(other, display.id);
      expect(published.status).toBe(201);
      const { publicationId } = (await published.json()) as { publicationId: string };
      expect(await getDisplay(alice, display.id)).toMatchObject({
        assignedPlaylist: { id: other, name: 'Other' },
        assignedSchedule: null,
      });
      // One event for the publish, and it says the schedule was taken off.
      const events = (await auditEvents(alice, '&category=publication')).filter(
        (e) => e.objectId === publicationId,
      );
      expect(events).toHaveLength(1);
      expect(events[0]?.detail).toMatchObject({
        via: 'publish',
        playlistId: other,
        assignedScheduleId: null,
      });
      expect(events[0]?.detail).not.toHaveProperty('scheduleId');
      // The playlist is what the display has now, so nothing is waiting.
      expect(await planRow(alice, display.id)).toMatchObject({
        playlist: { id: other },
        schedule: null,
        state: 'up_to_date',
      });
      expect((await publications(orgA, display.id)).map((p) => p.manifest.schemaVersion)).toEqual([
        4, 1,
      ]);
      // And the schedule is free to be deleted.
      expect(
        (await alice.fetch(`/api/schedules/${schedule.id}`, { method: 'DELETE' })).status,
      ).toBe(204);
    });

    it('takes a layout off the display it publishes a playlist to', async () => {
      const display = await createDisplay(alice, orgA, 'Split, then published to');
      const usual = await createPlaylist(alice, 'Usual', [imageItem(imageA)]);
      const other = await createPlaylist(alice, 'Other', [imageItem(imageB)]);
      const layout = await createLayout(alice, 'Split', layoutZones(usual, other));
      await assignLayout(alice, display.id, layout.id);
      expect((await pushed(alice, [display.id]))[0]?.outcome).toBe('published');

      const published = await publish(other, display.id);
      expect(published.status).toBe(201);
      const { publicationId } = (await published.json()) as { publicationId: string };
      expect(await getDisplay(alice, display.id)).toMatchObject({
        assignedPlaylist: { id: other, name: 'Other' },
        assignedLayout: null,
      });
      // One event for the publish, and it says the layout was taken off.
      const events = (await auditEvents(alice, '&category=publication')).filter(
        (e) => e.objectId === publicationId,
      );
      expect(events).toHaveLength(1);
      expect(events[0]?.detail).toMatchObject({
        via: 'publish',
        playlistId: other,
        assignedLayoutId: null,
      });
      expect(events[0]?.detail).not.toHaveProperty('layoutId');
      expect(events[0]?.detail).not.toHaveProperty('assignedScheduleId');
      expect(await planRow(alice, display.id)).toMatchObject({
        playlist: { id: other },
        layout: null,
        state: 'up_to_date',
      });
      expect((await publications(orgA, display.id)).map((p) => p.manifest.schemaVersion)).toEqual([
        5, 1,
      ]);
      // And the layout is free to be deleted.
      expect((await alice.fetch(`/api/layouts/${layout.id}`, { method: 'DELETE' })).status).toBe(
        204,
      );
    });

    it('keeps the assignment and the desired publication in step under concurrent publishes', async () => {
      // Two playlists published to one display at the same moment, with a push in between.
      // Whichever order they commit in, none fails on a lock, and the playlist the display
      // ends up assigned is the playlist of the publication it ends up with.
      const display = await createDisplay(alice, orgA, 'Contended');
      const first = await createPlaylist(alice, 'Contender one', [imageItem(imageA)]);
      const second = await createPlaylist(alice, 'Contender two', [imageItem(imageB)]);
      for (let round = 0; round < 5; round += 1) {
        const responses = await Promise.all([
          publish(first, display.id),
          publish(second, display.id),
          push(alice, [display.id]),
          publish(first, display.id),
          publish(second, display.id),
        ]);
        expect(
          responses.map((r) => r.status),
          `round ${round}`,
        ).toEqual([201, 201, 200, 201, 201]);
        const desired = await desiredPublicationId(alice, display.id);
        const stored = await publications(orgA, display.id);
        const last = stored.find((p) => p.id === desired);
        expect(last).toBeDefined();
        expect((await getDisplay(alice, display.id)).assignedPlaylist?.id).toBe(last?.playlistId);
        expect((await planRow(alice, display.id)).state).toBe('up_to_date');
      }
    });

    it('does not assign a playlist whose publish is refused', async () => {
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA], 'Keeps assignment');
      const empty = await createPlaylist(alice, 'Empty');
      const refused = await publish(empty, displayId);
      expect(refused.status).toBe(422);
      expect(((await refused.json()) as ErrorBody).error.code).toBe('publication_rejected');
      expect((await getDisplay(alice, displayId)).assignedPlaylist?.id).toBe(playlistId);
      expect(await desiredPublicationId(alice, displayId)).toBeNull();
    });

    // A publishing attempt is audited whatever its result. The refusal is the value of the
    // change, so its audit row has committed by the time the route answers 422.
    it('D3: leaves the failure audit row of a refused publish, and still answers 422 with the reasons', async () => {
      const display = await createDisplay(alice, orgA, 'Refused publish');
      const empty = await createPlaylist(alice, 'Empty, refused');
      const refused = await publish(empty, display.id);
      expect(refused.status).toBe(422);
      const body = (await refused.json()) as ErrorBody;
      expect(body.error.code).toBe('publication_rejected');
      expect(body.error.details).toEqual([
        expect.objectContaining({ path: 'playlist', code: 'playlist_empty' }),
      ]);
      const events = (await auditEvents(alice, '&category=publication&result=failure')).filter(
        (e) => e.objectId === empty,
      );
      expect(events).toEqual([
        expect.objectContaining({
          action: 'publication.create',
          result: 'failure',
          objectType: 'playlist',
          detail: { displayId: display.id, reasons: ['playlist_empty'], via: 'publish' },
        }),
      ]);
      expect(await publications(orgA, display.id)).toEqual([]);
    });

    it('shares its Idempotency-Key space with push, per display', async () => {
      // A key used to publish to a display names that publication for a push as well.
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA], 'Shared key');
      const key = randomUUID();
      const response = await publish(playlistId, displayId, key);
      const { publicationId } = (await response.json()) as { publicationId: string };
      await savePlaylist(alice, playlistId, [imageItem(imageA, 20)]);
      const [result] = await pushed(alice, [displayId], key);
      expect(result).toMatchObject({ outcome: 'published', publicationId });
      expect(await publications(orgA, displayId)).toHaveLength(1);
    });

    it('does not replay a pushed schedule as a publish of its default playlist', async () => {
      const display = await createDisplay(alice, orgA, 'Scheduled key');
      const usual = await createPlaylist(alice, 'Usual key', [imageItem(imageA)]);
      const other = await createPlaylist(alice, 'Other key', [imageItem(imageB)]);
      const week = await createSchedule(alice, 'Week key', usual, [scheduleEvent(other)]);
      await assignSchedule(alice, display.id, week.id);
      const key = randomUUID();
      expect((await pushed(alice, [display.id], key))[0]?.outcome).toBe('published');
      // The publication records the default playlist, but it can play another one.
      const refused = await publish(usual, display.id, key);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as ErrorBody).error.code).toBe('idempotency_conflict');
      expect((await getDisplay(alice, display.id)).assignedSchedule?.id).toBe(week.id);
      expect(await publications(orgA, display.id)).toHaveLength(1);

      // A schedule that can only play its default is that playlist's publication: it replays.
      const plain = await createDisplay(alice, orgA, 'Collapsed key');
      const quiet = await createSchedule(alice, 'Quiet key', usual, []);
      await assignSchedule(alice, plain.id, quiet.id);
      const again = randomUUID();
      const [result] = await pushed(alice, [plain.id], again);
      expect(result?.outcome).toBe('published');
      const replay = await publish(usual, plain.id, again);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({
        publicationId: result?.publicationId,
        replayed: true,
      });
    });

    it('does not replay a pushed layout as a publish of its main playlist', async () => {
      const display = await createDisplay(alice, orgA, 'Split key');
      const usual = await createPlaylist(alice, 'Usual key', [imageItem(imageA)]);
      const layout = await createLayout(alice, 'Split key', layoutZones(usual, usual));
      await assignLayout(alice, display.id, layout.id);
      const key = randomUUID();
      expect((await pushed(alice, [display.id], key))[0]?.outcome).toBe('published');
      // The publication records the main zone's playlist, but it plays a band too.
      const refused = await publish(usual, display.id, key);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as ErrorBody).error.code).toBe('idempotency_conflict');
      expect((await getDisplay(alice, display.id)).assignedLayout?.id).toBe(layout.id);
      expect(await publications(orgA, display.id)).toHaveLength(1);
    });
  });

  /**
   * The locks of publishing.ts, tested by holding the other side of each one open. A
   * concurrent edit is started in a transaction and left uncommitted; a push to the display
   * must then wait for it (a lock request that is not granted shows in `pg_locks`) and, once
   * the edit commits, build its publication from the committed state. Without the lock the
   * push reads the old row from its snapshot and publishes what was there before the edit.
   */
  describe('publishing locks', () => {
    async function pushAgainstHeldEdit(
      displayId: string,
      edit: (tx: {
        query: (text: string, values?: unknown[]) => Promise<unknown>;
      }) => Promise<void>,
      contents?: readonly PushContent[],
    ): Promise<{ waited: boolean; results: PushResult[] }> {
      const started: { push?: Promise<Response> } = {};
      let waited = false;
      // The edit is the test's own SQL, not a route's, so it runs on the test's pool.
      await withOrg(
        t.testSql('the concurrent edit the test makes under a push'),
        orgA.orgId,
        async (tx) => {
          await edit(tx);
          const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
          const holder = rows[0]?.pid;
          if (holder === undefined) throw new Error('no backend pid');
          const pushing = push(alice, [displayId], undefined, contents);
          started.push = pushing;
          // Answered below; a failure here must not leave it unhandled meanwhile.
          void pushing.catch(() => undefined);
          // Only a wait for this edit's locks counts, not one elsewhere on the server (TST-3).
          await waitForLockWaiters(t.pool, holder, 1, 'the push never waited for the held edit');
          waited = true;
          // Returning commits the edit and lets the push go on.
        },
      );
      if (started.push === undefined) throw new Error('the push was not started');
      const response = await started.push;
      expect(response.status, await response.clone().text()).toBe(200);
      return { waited, results: PushResponseSchema.parse(await response.json()).results };
    }

    it('holds the display row, so a canvas edit cannot change under the plan', async () => {
      const { displayId } = await assigned(alice, orgA, [imageA], 'Canvas under push');
      // As PATCH /api/displays/:id does: lock the row, then change the canvas.
      const { waited, results } = await pushAgainstHeldEdit(displayId, async (tx) => {
        await tx.query('SELECT 1 FROM display WHERE id = $1 AND org_id = app_org_id() FOR UPDATE', [
          displayId,
        ]);
        await tx.query(
          'UPDATE display SET canvas_width = 1280, canvas_height = 720 WHERE id = $1 AND org_id = app_org_id()',
          [displayId],
        );
      });
      expect(waited).toBe(true);
      expect(results[0]?.outcome).toBe('published');
      const [publication] = await publications(orgA, displayId);
      expect(publication?.id).toBe(results[0]?.publicationId);
      expect(publication?.manifest.canvas).toEqual({ width: 1280, height: 720 });
    });

    it('compares what the push names with the row it holds, not with what was there when it began', async () => {
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA], 'Moved under push');
      const other = await createPlaylist(alice, 'Given meanwhile', [imageItem(imageB)]);
      const { waited, results } = await pushAgainstHeldEdit(
        displayId,
        async (tx) => {
          await tx.query(
            'UPDATE display SET assigned_playlist_id = $2 WHERE id = $1 AND org_id = app_org_id()',
            [displayId, other],
          );
        },
        [{ displayId, kind: 'playlist', id: playlistId }],
      );
      expect(waited).toBe(true);
      expect(results).toEqual([
        { displayId, outcome: 'reassigned', publicationId: null, issues: [] },
      ]);
      expect(await publications(orgA, displayId)).toEqual([]);
    });

    it('holds the playlist, so its items cannot change between reading the row and the items', async () => {
      const { displayId, playlistId } = await assigned(alice, orgA, [imageA], 'Items under push');
      // As PUT /api/playlists/:id does: lock the playlist, then replace its items.
      const { waited, results } = await pushAgainstHeldEdit(displayId, async (tx) => {
        await tx.query(
          'SELECT 1 FROM playlist WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR UPDATE',
          [playlistId],
        );
        await tx.query(
          'DELETE FROM playlist_item WHERE playlist_id = $1 AND org_id = app_org_id()',
          [playlistId],
        );
        await tx.query(
          `INSERT INTO playlist_item (org_id, playlist_id, position, media_id, duration_ms, fit)
           VALUES (app_org_id(), $1, 0, $2, 7000, NULL), (app_org_id(), $1, 1, $3, 4000, NULL)`,
          [playlistId, imageB, imageA],
        );
      });
      expect(waited).toBe(true);
      expect(results[0]?.outcome).toBe('published');
      const [publication] = await publications(orgA, displayId);
      expect(
        publication?.manifest.assets.filter(isMediaItem).map((asset) => asset.assetId),
      ).toEqual([imageB, imageA]);
      expect(publication?.manifest.assets.map((asset) => asset.durationMs)).toEqual([7000, 4000]);
    });

    it('holds the schedule, so its events cannot change between reading the row and the events', async () => {
      const display = await createDisplay(alice, orgA, 'Schedule under push');
      const usual = await createPlaylist(alice, 'Usual', [imageItem(imageA)]);
      const other = await createPlaylist(alice, 'Other', [imageItem(imageB)]);
      const schedule = await createSchedule(alice, 'Before the edit', usual, [
        scheduleEvent(other, '09:00', '17:00'),
      ]);
      await assignSchedule(alice, display.id, schedule.id);
      const weekend = [false, false, false, false, false, true, true];
      // As PUT /api/schedules/:id does: lock the schedule, replace its events, then
      // write the row. A push that read the schedule and its events in one locking
      // statement would publish the new name's schedule with the old events.
      const { waited, results } = await pushAgainstHeldEdit(display.id, async (tx) => {
        await tx.query(
          'SELECT 1 FROM schedule WHERE id = $1 AND org_id = app_org_id() FOR UPDATE',
          [schedule.id],
        );
        await tx.query(
          'DELETE FROM schedule_event WHERE schedule_id = $1 AND org_id = app_org_id()',
          [schedule.id],
        );
        await tx.query(
          `INSERT INTO schedule_event
             (schedule_id, position, org_id, playlist_id, days, start_time, end_time)
           VALUES ($1, 0, app_org_id(), $2, $3, '10:00', '11:00'),
                  ($1, 1, app_org_id(), $2, $3, '20:00', '02:00')`,
          [schedule.id, other, weekend],
        );
        await tx.query(
          "UPDATE schedule SET name = 'After the edit' WHERE id = $1 AND org_id = app_org_id()",
          [schedule.id],
        );
      });
      expect(waited).toBe(true);
      expect(results[0]?.outcome).toBe('published');
      const [publication] = await publications(orgA, display.id);
      expect(publication?.id).toBe(results[0]?.publicationId);
      const manifest = publication?.manifest;
      if (manifest?.schemaVersion !== 4) throw new Error('expected a version 4 manifest');
      expect(manifest.schedule.events).toEqual([
        { playlist: 1, days: weekend, start: '10:00', end: '11:00' },
        { playlist: 1, days: weekend, start: '20:00', end: '02:00' },
      ]);
      // What was published is what the plan now compares with: the committed schedule.
      expect(await planRow(alice, display.id)).toMatchObject({
        schedule: { id: schedule.id, name: 'After the edit' },
        state: 'up_to_date',
      });
    });

    it('holds the layout, so its zones cannot change between reading the row and the zones', async () => {
      const display = await createDisplay(alice, orgA, 'Layout under push');
      const usual = await createPlaylist(alice, 'Usual', [imageItem(imageA)]);
      const band = await createPlaylist(alice, 'Band', [imageItem(imageB)]);
      const layout = await createLayout(alice, 'Before the edit', layoutZones(usual, band));
      await assignLayout(alice, display.id, layout.id);
      // As PUT /api/layouts/:id does: lock the layout, replace its zones (a band of 25 %
      // in place of 15 %), then write the row.
      const { waited, results } = await pushAgainstHeldEdit(display.id, async (tx) => {
        await tx.query('SELECT 1 FROM layout WHERE id = $1 AND org_id = app_org_id() FOR UPDATE', [
          layout.id,
        ]);
        await tx.query('DELETE FROM layout_zone WHERE layout_id = $1 AND org_id = app_org_id()', [
          layout.id,
        ]);
        await tx.query(
          `INSERT INTO layout_zone
             (layout_id, position, org_id, playlist_id, x_bp, y_bp, width_bp, height_bp)
           VALUES ($1, 0, app_org_id(), $2, 0, 0, 10000, 7500),
                  ($1, 1, app_org_id(), $3, 0, 7500, 10000, 2500)`,
          [layout.id, usual, band],
        );
        await tx.query(
          "UPDATE layout SET name = 'After the edit' WHERE id = $1 AND org_id = app_org_id()",
          [layout.id],
        );
      });
      expect(waited).toBe(true);
      expect(results[0]?.outcome).toBe('published');
      const [publication] = await publications(orgA, display.id);
      expect(publication?.id).toBe(results[0]?.publicationId);
      const manifest = publication?.manifest;
      if (manifest?.schemaVersion !== 5) throw new Error('expected a version 5 manifest');
      expect(manifest.zones.map((zone) => zone.rect)).toEqual([
        { x: 0, y: 0, width: 640, height: 270 },
        { x: 0, y: 270, width: 640, height: 90 },
      ]);
      // What was published is what the plan now compares with: the committed layout.
      expect(await planRow(alice, display.id)).toMatchObject({
        layout: { id: layout.id, name: 'After the edit' },
        state: 'up_to_date',
      });
    });
  });
});

describe('push rate limit at its real value', () => {
  it('answers 429 after 30 pushes a minute', async () => {
    const t = await startTestApp({}, 1);
    try {
      const org = await createOrg('Push rate limit');
      const operator = await signIn(t, org);
      const statuses: number[] = [];
      for (let i = 0; i < 33; i += 1) {
        const response = await push(operator, [randomUUID()]);
        statuses.push(response.status);
        if (response.status === 429) {
          const body = (await response.json()) as ErrorBody;
          expect(body.error.code).toBe('rate_limited');
          expect(response.headers.get('retry-after')).not.toBeNull();
        }
      }
      expect(statuses.slice(0, 30).every((s) => s === 404)).toBe(true);
      expect(statuses.slice(30).every((s) => s === 429)).toBe(true);
      // Reading the plan is not held to the push limit.
      expect((await operator.fetch('/api/push')).status).toBe(200);
    } finally {
      await t.close();
    }
  });
});

describe('the item total of a layout', () => {
  it('blocks a layout whose zones together hold more items than the route takes', async () => {
    const t = await startTestApp({ LIMIT_MAX_PLAYLIST_ITEMS: '3' });
    try {
      const org = await createOrg('Layout total');
      const operator = await signIn(t, org);
      const clock = await createApp(operator);
      // Each playlist fits on its own; the four items of the two do not.
      const main = await createPlaylist(operator, 'Main', [appItem(clock.id), appItem(clock.id)]);
      const band = await createPlaylist(operator, 'Band', [appItem(clock.id), appItem(clock.id)]);
      const layout = await createLayout(operator, 'Total', layoutZones(main, band));
      const display = await createDisplay(operator, org, 'Total screen');
      await assignLayout(operator, display.id, layout.id);
      const row = PushPlanResponseSchema.parse(await (await operator.fetch('/api/push')).json())
        .items[0];
      expect(row?.state).toBe('blocked');
      expect(row?.issues).toEqual([
        expect.objectContaining({ path: 'layout', code: 'too_many_items' }),
      ]);
      expect(row?.issues[0]?.message).toContain(
        'The playlists of this layout hold 4 items in total',
      );
      const response = await push(operator, [display.id]);
      expect(PushResponseSchema.parse(await response.json()).results).toEqual([
        { displayId: display.id, outcome: 'rejected', publicationId: null, issues: row?.issues },
      ]);
    } finally {
      await t.close();
    }
  });
});

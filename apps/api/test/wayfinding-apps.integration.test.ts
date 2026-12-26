/**
 * A map on a screen (CMS-117 step 3.1; docs/wayfinding-plan.md section 6.5): the five routes of
 * the Wayfinding app, what its map, place and link must be, the switch over create and edit, the
 * delete rule, that the built-in Apps routes and the web page routes never see the row, and that
 * no answer or audit row carries the link's token. Roles are in
 * tests/integration/roles-matrix.test.ts and other organisations' ids in
 * tests/integration/cross-org.test.ts. Publishing one is the push's test.
 */
import { randomUUID } from 'node:crypto';
import {
  AppListResponseSchema,
  WayfindingAppDtoSchema,
  WayfindingAppListResponseSchema,
  type WayfindingAppDto,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WAYFINDING_OFF_MESSAGE } from '../src/wayfinding-switch.ts';
import {
  appItem,
  asMigratorIn,
  auditEvents,
  createApp,
  createOrg,
  createPlaylist,
  createWayfindingApp,
  createWayfindingLink,
  createWayfindingMap,
  createWebPage,
  expectError,
  importWayfindingVersion,
  publishedWayfindingMap,
  replaceDocument,
  signIn,
  startTestApp,
  switchWayfinding,
  switchWebPages,
  wayfindingAppBody,
  type Operator,
  type PublishedWayfindingMap,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MAP_ORIGIN = 'https://map.tinnox.example';
const apps = '/api/wayfinding/apps';
const appPath = (id: string): string => `${apps}/${id}`;

let t: TestApp;
let org: TestOrg;
let alice: Operator;
let other: TestOrg;
let bob: Operator;

let campus: PublishedWayfindingMap;
let annex: PublishedWayfindingMap;
let theirs: PublishedWayfindingMap;

/** A valid body for `campus`: the screen stands at the public place `entry`. */
const body = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> =>
  wayfindingAppBody(campus, overrides);

const create = (
  operator: Operator,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<WayfindingAppDto> => createWayfindingApp(operator, campus, overrides);

/** The error a refused create answers, without its request id. */
async function refusal(overrides: Readonly<Record<string, unknown>>): Promise<unknown> {
  const response = await alice.fetch(apps, { method: 'POST', json: body(overrides) });
  const error = await expectError(response, 'validation_failed');
  const { requestId: _requestId, ...rest } = error as { requestId?: string };
  return rest;
}

const refused = (path: string, message: string) => ({
  code: 'validation_failed',
  message: 'The Wayfinding app is not valid.',
  details: [{ path, message }],
});
const MAP_REFUSED = refused('mapId', 'Choose one of your maps that is published.');
const PLACE_REFUSED = refused('hereRef', 'Choose a place visitors can see on the published map.');
const LINK_REFUSED = refused('linkId', 'Choose a link of this map that is not revoked.');

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN, WEB_PAGES_ENABLED: 'true' });
  org = await createOrg('Maps on screens');
  await switchWayfinding(org, true);
  alice = await signIn(t, org);
  other = await createOrg('Maps on screens, another organisation');
  await switchWayfinding(other, true);
  bob = await signIn(t, other);
  campus = await publishedWayfindingMap(alice, 'Campus');
  annex = await publishedWayfindingMap(alice, 'Annex');
  theirs = await publishedWayfindingMap(bob, 'Their campus');
});
afterAll(async () => {
  await t.close();
});

describe('the Wayfinding app', () => {
  it('is created, listed and read, with its settings and never the link’s token', async () => {
    const created = await create(alice);
    expect(created).toMatchObject({
      name: 'Lobby map',
      description: null,
      mapId: campus.mapId,
      hereRef: 'entry',
      facingDegrees: 90,
      categories: ['food'],
      linkId: campus.linkId,
      usageCount: 0,
    });
    const listed = await alice.fetch(apps);
    expect(listed.status).toBe(200);
    const listText = await listed.text();
    const list = WayfindingAppListResponseSchema.parse(JSON.parse(listText));
    expect(list.items.map((item) => item.id)).toContain(created.id);
    const one = await alice.fetch(appPath(created.id));
    expect(one.status).toBe(200);
    const oneText = await one.text();
    expect(WayfindingAppDtoSchema.parse(JSON.parse(oneText))).toEqual(created);
    for (const text of [JSON.stringify(created), listText, oneText]) {
      expect(text).not.toContain(campus.token);
    }
  });

  it('takes no link, no category and any whole direction', async () => {
    const created = await create(alice, { linkId: null, categories: [], facingDegrees: 359 });
    expect(created).toMatchObject({ linkId: null, categories: [], facingDegrees: 359 });
  });

  it('[B28.2] refuses a map that is not a published map of the organisation, with one answer', async () => {
    const draftOnly = await createWayfindingMap(alice, { name: 'Draft only' });
    await importWayfindingVersion(alice, draftOnly);
    const deleted = await publishedWayfindingMap(alice, 'Deleted');
    expect(
      (await alice.fetch(`/api/wayfinding/maps/${deleted.mapId}`, { method: 'DELETE' })).status,
    ).toBe(204);
    // Never issued, another organisation's, the caller's own with nothing published, and the
    // caller's own deleted one: the same sentence, so none says that an id exists elsewhere.
    for (const mapId of [randomUUID(), theirs.mapId, draftOnly, deleted.mapId]) {
      expect(await refusal({ mapId, linkId: null }), mapId).toEqual(MAP_REFUSED);
    }
  });

  it('[B28.2] refuses a place that is hidden or unknown, so no hidden reference is stored for a screen', async () => {
    // `store` is a hidden place of the test map; `nowhere` is no place at all.
    expect(await refusal({ hereRef: 'store' })).toEqual(PLACE_REFUSED);
    expect(await refusal({ hereRef: 'nowhere' })).toEqual(PLACE_REFUSED);
    // Found by key, as a link's starting place is, and stored as the map spells it, so whoever
    // draws the map finds the place letter for letter.
    expect((await create(alice, { hereRef: 'ENTRY' })).hereRef).toBe('entry');
    const edited = await alice.fetch(appPath((await create(alice)).id), {
      method: 'PATCH',
      json: { hereRef: 'Desk' },
    });
    expect(WayfindingAppDtoSchema.parse(await edited.json()).hereRef).toBe('desk');
  });

  it('[B28.2] refuses a link that is not a live link of the same map, with one answer', async () => {
    const revoked = await createWayfindingLink(alice, campus.mapId);
    const revoke = await alice.fetch(`/api/wayfinding/links/${revoked.id}/revoke`, {
      method: 'POST',
      json: {},
    });
    expect(revoke.status).toBe(200);
    for (const linkId of [randomUUID(), theirs.linkId, annex.linkId, revoked.id]) {
      expect(await refusal({ linkId }), linkId).toEqual(LINK_REFUSED);
    }
  });

  it('refuses a body the contract does not take', async () => {
    for (const bad of [
      { hereRef: 'main gate' },
      { facingDegrees: 360 },
      { facingDegrees: 90.5 },
      { categories: ['food', 'food'] },
      { categories: ['weapons'] },
      { mapId: 'campus' },
      { token: campus.token },
      { name: '' },
    ]) {
      await expectError(
        await alice.fetch(apps, { method: 'POST', json: body(bad) }),
        'validation_failed',
      );
    }
  });

  it('is edited field by field, judged again as the edit leaves it', async () => {
    const created = await create(alice);
    const renamed = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { name: 'Lobby map, north door' },
    });
    expect(renamed.status).toBe(200);
    const moved = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { hereRef: 'desk', facingDegrees: 180, linkId: null, description: 'By the desk' },
    });
    expect(moved.status).toBe(200);
    expect(WayfindingAppDtoSchema.parse(await moved.json())).toMatchObject({
      name: 'Lobby map, north door',
      description: 'By the desk',
      mapId: campus.mapId,
      hereRef: 'desk',
      facingDegrees: 180,
      categories: ['food'],
      linkId: null,
    });
    // Another map with a place of that name and its own link; not the first map's link.
    const toAnnex = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { mapId: annex.mapId, linkId: campus.linkId },
    });
    expect(
      ((await expectError(toAnnex, 'validation_failed')) as { details?: unknown }).details,
    ).toEqual(LINK_REFUSED.details);
    for (const patch of [{ hereRef: 'store' }, { mapId: theirs.mapId }, {}]) {
      await expectError(
        await alice.fetch(appPath(created.id), { method: 'PATCH', json: patch }),
        'validation_failed',
      );
    }
    // Nothing of a refused edit was stored.
    const after = WayfindingAppDtoSchema.parse(
      await (await alice.fetch(appPath(created.id))).json(),
    );
    expect(after).toMatchObject({ mapId: campus.mapId, hereRef: 'desk', linkId: null });
    // To the other map with that map's own link, the ids in capitals: taken, and stored in
    // lower case. A null description clears it.
    const onAnnex = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: {
        mapId: annex.mapId.toUpperCase(),
        linkId: annex.linkId.toUpperCase(),
        description: null,
      },
    });
    expect(onAnnex.status).toBe(200);
    expect(WayfindingAppDtoSchema.parse(await onAnnex.json())).toMatchObject({
      mapId: annex.mapId,
      linkId: annex.linkId,
      hereRef: 'desk',
      description: null,
    });
  });

  it('keeps the categories two people added and took off, each from the version both opened (D24)', async () => {
    const created = await create(alice, { categories: ['food', 'leisure'] });
    const edit = (json: unknown) => alice.fetch(appPath(created.id), { method: 'PATCH', json });
    const changed = (add: string[], remove: string[]) => ({ categoryChanges: { add, remove } });
    expect((await edit(changed(['health'], ['leisure']))).status).toBe(200);
    const second = await edit(changed(['services'], ['leisure']));
    expect(second.status).toBe(200);
    const { categories } = WayfindingAppDtoSchema.parse(await second.json());
    expect([...categories].sort()).toEqual(['food', 'health', 'services']);

    // The row says the categories changed, by the field's one name.
    const [update] = (await auditEvents(alice, '&category=app')).filter(
      (e) => e.objectId === created.id,
    );
    expect(update).toMatchObject({ action: 'app.update', detail: { fields: ['categories'] } });

    for (const bad of [
      changed([], []),
      changed(['food'], ['food']),
      changed(['weapons'], []),
      { ...changed(['food'], []), categories: ['food'] },
    ]) {
      await expectError(await edit(bad), 'validation_failed');
    }
    // A tab opened before the release sends the whole list, which is still taken.
    const whole = await edit({ categories: ['food'] });
    expect(WayfindingAppDtoSchema.parse(await whole.json()).categories).toEqual(['food']);
  });

  it('finds, at an edit of the name alone, a map withdrawn or deleted since the app was saved', async () => {
    for (const end of ['withdraw', 'delete'] as const) {
      const map = await publishedWayfindingMap(alice, `To ${end}`);
      const created = await createWayfindingApp(alice, map, { linkId: null });
      const ended =
        end === 'withdraw'
          ? await alice.fetch(`/api/wayfinding/maps/${map.mapId}/withdraw`, {
              method: 'POST',
              json: { versionId: map.versionId },
            })
          : await alice.fetch(`/api/wayfinding/maps/${map.mapId}`, { method: 'DELETE' });
      expect(ended.status, end).toBe(end === 'withdraw' ? 200 : 204);
      for (const patch of [{ name: 'Renamed' }, { description: 'Still there' }]) {
        const answer = await alice.fetch(appPath(created.id), { method: 'PATCH', json: patch });
        expect(
          ((await expectError(answer, 'validation_failed')) as { details?: unknown }).details,
          end,
        ).toEqual(MAP_REFUSED.details);
      }
      // It is still read, and removed.
      expect((await alice.fetch(appPath(created.id))).status).toBe(200);
      expect((await alice.fetch(appPath(created.id), { method: 'DELETE' })).status).toBe(204);
    }
  });

  it('finds, at an edit of the name alone, a link revoked since the app was saved', async () => {
    const fresh = await createWayfindingLink(alice, campus.mapId);
    const created = await create(alice, { linkId: fresh.id });
    await alice.fetch(`/api/wayfinding/links/${fresh.id}/revoke`, { method: 'POST', json: {} });
    const renamed = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { name: 'Renamed' },
    });
    expect(
      ((await expectError(renamed, 'validation_failed')) as { details?: unknown }).details,
    ).toEqual(LINK_REFUSED.details);
    // Taking the link off is the way on.
    const cleared = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { name: 'Renamed', linkId: null },
    });
    expect(cleared.status).toBe(200);
  });

  it('writes app.create, app.update and app.delete with the type and field names only', async () => {
    const created = await create(alice);
    await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { name: 'Audited', hereRef: 'desk', linkId: null },
    });
    expect((await alice.fetch(appPath(created.id), { method: 'DELETE' })).status).toBe(204);
    const events = (await auditEvents(alice, '&category=app')).filter(
      (e) => e.objectId === created.id,
    );
    expect(events.map((e) => [e.action, e.result, e.objectType, e.detail])).toEqual([
      ['app.delete', 'success', 'app', { type: 'wayfinding' }],
      ['app.update', 'success', 'app', { fields: ['name', 'hereRef', 'linkId'] }],
      ['app.create', 'success', 'app', { type: 'wayfinding' }],
    ]);
    // The app's own rows name no map, link or place; the token is in no row of any kind.
    const own = JSON.stringify(events);
    for (const needle of [campus.mapId, campus.linkId, 'entry', 'desk']) {
      expect(own, needle).not.toContain(`"${needle}"`);
    }
    const all = JSON.stringify(await auditEvents(alice));
    expect(all).toContain('wayfinding.link_create');
    expect(all).not.toContain(campus.token);
    await expectError(await alice.fetch(appPath(created.id)), 'not_found');
  });

  it('has touch off until it is switched on with the panel’s size, and an edit that does not name it leaves it', async () => {
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    const created = await create(alice);
    expect(created.touch).toBeNull();
    const patch = (json: Readonly<Record<string, unknown>>) =>
      alice.fetch(appPath(created.id), { method: 'PATCH', json });
    const stored = async () =>
      WayfindingAppDtoSchema.parse(await (await alice.fetch(appPath(created.id))).json()).touch;

    expect((await patch({ touch })).status).toBe(200);
    expect(await stored()).toEqual(touch);
    expect((await patch({ name: 'Kiosk' })).status).toBe(200);
    expect(await stored()).toEqual(touch);

    // The API judges it, whatever a form did: no size, a size or a time out of bounds, a fact
    // nobody knows. Each is refused at its field and changes nothing.
    for (const [bad, path] of [
      [{ idleSeconds: 60, panelLowerEdgeMm: null }, 'touch.panelDiagonalMm'],
      [{ idleSeconds: 60, panelDiagonalMm: 1092 }, 'touch.panelLowerEdgeMm'],
      [{ ...touch, panelLowerEdgeMm: 2001 }, 'touch.panelLowerEdgeMm'],
      [{ ...touch, panelDiagonalMm: null }, 'touch.panelDiagonalMm'],
      [{ ...touch, panelDiagonalMm: 100 }, 'touch.panelDiagonalMm'],
      [{ ...touch, idleSeconds: 29 }, 'touch.idleSeconds'],
      [{ ...touch, idleSeconds: 181 }, 'touch.idleSeconds'],
      [{ ...touch, speech: true }, 'touch'],
    ] as const) {
      for (const response of [
        await patch({ touch: bad }),
        await alice.fetch(apps, { method: 'POST', json: body({ touch: bad }) }),
      ]) {
        const error = (await expectError(response, 'validation_failed')) as {
          details?: { path: string }[];
        };
        expect(error.details?.map((detail) => detail.path)).toEqual([path]);
      }
    }
    expect(await stored()).toEqual(touch);

    expect((await patch({ touch: null })).status).toBe(200);
    expect(await stored()).toBeNull();
    const kiosk = await create(alice, { touch: { ...touch, panelLowerEdgeMm: null } });
    expect(kiosk.touch).toEqual({ ...touch, panelLowerEdgeMm: null });

    // The audit rows name the field and no value.
    const events = (await auditEvents(alice, '&category=app')).filter(
      (e) => e.objectId === created.id && e.action === 'app.update',
    );
    expect(events.map((e) => e.detail)).toEqual([
      { fields: ['touch'] },
      { fields: ['name'] },
      { fields: ['touch'] },
    ]);
  });

  it('reads an app stored before the touch setting existed as touch off, with no migration', async () => {
    const created = await create(alice);
    await asMigratorIn(org.orgId, (c) =>
      c.query(`UPDATE app SET settings = settings - 'touch' WHERE id = $1`, [created.id]),
    );
    const read = await alice.fetch(appPath(created.id));
    expect(WayfindingAppDtoSchema.parse(await read.json()).touch).toBeNull();
    const renamed = await alice.fetch(appPath(created.id), {
      method: 'PATCH',
      json: { name: 'Older app' },
    });
    expect(renamed.status).toBe(200);
    expect(WayfindingAppDtoSchema.parse(await renamed.json())).toMatchObject({
      name: 'Older app',
      touch: null,
    });
  });

  it('stores no touch key for an app with touch off, so that the version before can read it', async () => {
    const hasKey = async (id: string) => {
      let has: boolean | undefined;
      await asMigratorIn(org.orgId, async (c) => {
        const { rows } = await c.query<{ has: boolean }>(
          `SELECT settings ? 'touch' AS has FROM app WHERE id = $1`,
          [id],
        );
        has = rows[0]?.has;
      });
      return has;
    };
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: null };
    const app = await create(alice);
    expect(await hasKey(app.id)).toBe(false);
    for (const [value, has] of [
      [touch, true],
      [null, false],
    ] as const) {
      const saved = await alice.fetch(appPath(app.id), { method: 'PATCH', json: { touch: value } });
      expect(saved.status).toBe(200);
      expect(await hasKey(app.id)).toBe(has);
    }
  });

  it('is refused its delete while a playlist holds it, and deleted once none does', async () => {
    const created = await create(alice);
    // In a playlist as the playlist route puts it there.
    const playlistId = await createPlaylist(alice, 'Lobby loop', [appItem(created.id, 60)]);
    const inUse = await expectError(
      await alice.fetch(appPath(created.id), { method: 'DELETE' }),
      'app_in_use',
    );
    expect((inUse as { details?: unknown }).details).toEqual([
      { path: 'playlist', message: 'Lobby loop' },
    ]);
    const read = WayfindingAppDtoSchema.parse(
      await (await alice.fetch(appPath(created.id))).json(),
    );
    expect(read.usageCount).toBe(1);
    const emptied = await replaceDocument(alice, `/api/playlists/${playlistId}`, {
      name: 'Lobby loop',
      items: [],
    });
    expect(emptied.status).toBe(200);
    expect((await alice.fetch(appPath(created.id), { method: 'DELETE' })).status).toBe(204);
  });
});

describe('the Wayfinding app and the other app routes', () => {
  it('is not a built-in app: the Apps routes neither list, read, edit nor delete it', async () => {
    const created = await create(alice);
    const clock = await createApp(alice);
    const list = AppListResponseSchema.parse(await (await alice.fetch('/api/apps')).json());
    expect(list.items.map((item) => item.id)).toContain(clock.id);
    expect(list.items.map((item) => item.id)).not.toContain(created.id);
    await expectError(await alice.fetch(`/api/apps/${created.id}`), 'not_found');
    await expectError(
      await alice.fetch(`/api/apps/${created.id}`, { method: 'PATCH', json: { name: 'Taken' } }),
      'not_found',
    );
    await expectError(
      await alice.fetch(`/api/apps/${created.id}`, { method: 'DELETE' }),
      'not_found',
    );
    // Still there, unchanged.
    const read = WayfindingAppDtoSchema.parse(
      await (await alice.fetch(appPath(created.id))).json(),
    );
    expect(read.name).toBe('Lobby map');
  });

  it('is not a web page, and a built-in app or a web page is not a Wayfinding app', async () => {
    await switchWebPages(org, true);
    const created = await create(alice);
    const clock = await createApp(alice);
    const page = await createWebPage(alice);
    await expectError(await alice.fetch(`/api/web-pages/${created.id}`), 'not_found');
    await expectError(
      await alice.fetch(`/api/web-pages/${created.id}`, { method: 'DELETE' }),
      'not_found',
    );
    for (const id of [clock.id, page.id]) {
      await expectError(await alice.fetch(appPath(id)), 'not_found');
      await expectError(
        await alice.fetch(appPath(id), { method: 'PATCH', json: { name: 'Taken' } }),
        'not_found',
      );
      await expectError(await alice.fetch(appPath(id), { method: 'DELETE' }), 'not_found');
    }
    const listed = WayfindingAppListResponseSchema.parse(await (await alice.fetch(apps)).json());
    expect(listed.items.map((item) => item.id)).not.toContain(clock.id);
    expect(listed.items.map((item) => item.id)).not.toContain(page.id);
  });
});

describe('the Wayfinding app while wayfinding is switched off', () => {
  it('[B28.2] refuses create and edit with one answer for every id, and still lists, reads and deletes', async () => {
    const off = await createOrg('Maps on screens, switched off');
    await switchWayfinding(off, true);
    const carol = await signIn(t, off);
    const map = await publishedWayfindingMap(carol, 'Before the switch-off');
    const made = await carol.fetch(apps, {
      method: 'POST',
      json: body({ mapId: map.mapId, linkId: map.linkId }),
    });
    expect(made.status).toBe(201);
    const stored = WayfindingAppDtoSchema.parse(await made.json());
    await switchWayfinding(off, false);

    const answers: unknown[] = [];
    for (const response of [
      await carol.fetch(apps, { method: 'POST', json: body({ mapId: map.mapId, linkId: null }) }),
      await carol.fetch(apps, {
        method: 'POST',
        json: body({ mapId: randomUUID(), linkId: null }),
      }),
      await carol.fetch(appPath(stored.id), { method: 'PATCH', json: { name: 'Edited' } }),
      await carol.fetch(appPath(randomUUID()), { method: 'PATCH', json: { name: 'Edited' } }),
    ]) {
      const error = await expectError(response, 'conflict');
      expect(error.message).toBe(WAYFINDING_OFF_MESSAGE);
      const { requestId: _requestId, ...rest } = error as { requestId?: string };
      answers.push(rest);
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);

    const listed = WayfindingAppListResponseSchema.parse(await (await carol.fetch(apps)).json());
    expect(listed.items.map((item) => item.id)).toEqual([stored.id]);
    expect((await carol.fetch(appPath(stored.id))).status).toBe(200);
    expect((await carol.fetch(appPath(stored.id), { method: 'DELETE' })).status).toBe(204);
  });
});

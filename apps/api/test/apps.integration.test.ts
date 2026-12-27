/**
 * Stage B, slice 2: built-in apps. Create, read, change and delete, the fixed
 * type, the refusal while a playlist uses an app, and the audit trail.
 */
import { randomUUID } from 'node:crypto';
import {
  AppDtoSchema,
  AppListResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  SessionResponseSchema,
  type AppContent,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLOCK,
  addMember,
  appItem,
  assignPlaylist,
  auditEvents,
  createApp,
  createDisplay,
  createOrg,
  createPlaylist,
  desiredPublicationId,
  push,
  replaceDocument,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

interface ErrorBody {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
}

const TICKER: AppContent = {
  type: 'ticker',
  settings: {
    text: 'Secret sale text',
    speed: 'fast',
    textColour: '#ffff00',
    backgroundColour: '#000000',
  },
};

const TEXT: Extract<AppContent, { type: 'text' }> = {
  type: 'text',
  settings: {
    heading: 'Lift closed',
    body: 'Use lift 3',
    textColour: '#ffffff',
    backgroundColour: '#000000',
  },
};

const DIRECTORY: AppContent = {
  type: 'directory',
  settings: {
    title: 'Level 2 tenants',
    columns: [
      { kind: 'arrow', header: '' },
      { kind: 'text', header: 'Tenant' },
    ],
    rows: [
      ['left', 'Harbour Coffee'],
      ['right', 'Quill Books'],
    ],
    sort: 'manual',
    textColour: '#ffffff',
    backgroundColour: '#000000',
    titleBarColour: '#111111',
    titleTextColour: '#ffffff',
    headerRowColour: '#222222',
    headerTextColour: '#ffffff',
    rowStripeColour: '#181818',
    rowSlots: 'auto',
    textSize: 'auto',
    pageSeconds: 10,
  },
};

describe('apps', () => {
  let t: TestApp;
  let org: TestOrg;
  let alice: Operator;

  beforeAll(async () => {
    t = await startTestApp({ DIRECTORY_APPS_ENABLED: 'true', MANIFEST_V8_ENABLED: 'true' });
    org = await createOrg('Apps A');
    alice = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  it('creates, lists by name, reads and changes an app', async () => {
    const zulu = await createApp(alice, TICKER, 'zulu ticker');
    const alpha = await createApp(alice, CLOCK, 'Alpha clock');
    expect(alpha).toMatchObject({
      name: 'Alpha clock',
      description: null,
      content: CLOCK,
      usageCount: 0,
    });

    const list = await alice.fetch('/api/apps');
    expect(list.status).toBe(200);
    const items = AppListResponseSchema.parse(await list.json()).items;
    expect(items.map((a) => a.id)).toEqual([alpha.id, zulu.id]);

    const read = await alice.fetch(`/api/apps/${alpha.id.toUpperCase()}`);
    expect(read.status).toBe(200);
    expect(AppDtoSchema.parse(await read.json())).toEqual(alpha);

    const settings = { ...CLOCK.settings, hourCycle: '12', showSeconds: false };
    const patched = await alice.fetch(`/api/apps/${alpha.id}`, {
      method: 'PATCH',
      json: {
        description: 'Front desk',
        content: { type: 'clock', settings },
        expectedUpdatedAt: alpha.updatedAt,
      },
    });
    expect(patched.status).toBe(200);
    const after = AppDtoSchema.parse(await patched.json());
    expect(after).toMatchObject({
      name: 'Alpha clock',
      description: 'Front desk',
      content: { type: 'clock', settings },
    });

    // A name alone leaves the rest; an empty description clears it.
    const renamed = await alice.fetch(`/api/apps/${alpha.id}`, {
      method: 'PATCH',
      json: { name: 'Desk clock', description: '' },
    });
    expect(AppDtoSchema.parse(await renamed.json())).toMatchObject({
      name: 'Desk clock',
      description: null,
      content: { type: 'clock', settings },
    });
  });

  it('creates, reads, edits one cell of and deletes a directory, auditing the type and field names only', async () => {
    const created = await createApp(alice, DIRECTORY, 'Level 2 directory');
    expect(created.content).toEqual(DIRECTORY);
    const read = AppDtoSchema.parse(await (await alice.fetch(`/api/apps/${created.id}`)).json());
    expect(read.content).toEqual(DIRECTORY);

    // An edit sends the whole settings object; one cell differs.
    const rows = [...DIRECTORY.settings.rows];
    rows[1] = ['right', 'Quill Stationery'];
    const patched = await alice.fetch(`/api/apps/${created.id}`, {
      method: 'PATCH',
      json: {
        content: { type: 'directory', settings: { ...DIRECTORY.settings, rows } },
        expectedUpdatedAt: created.updatedAt,
      },
    });
    expect(patched.status).toBe(200);
    const after = AppDtoSchema.parse(await patched.json());
    expect(after.content).toMatchObject({ type: 'directory', settings: { rows } });

    expect((await alice.fetch(`/api/apps/${created.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await alice.fetch(`/api/apps/${created.id}`)).status).toBe(404);

    const events = (await auditEvents(alice, '&category=app')).filter(
      (e) => e.objectId === created.id,
    );
    expect(events.map((e) => [e.action, e.result, e.objectType, e.detail])).toEqual([
      ['app.delete', 'success', 'app', { type: 'directory' }],
      ['app.update', 'success', 'app', { fields: ['content'] }],
      ['app.create', 'success', 'app', { type: 'directory' }],
    ]);
    const text = JSON.stringify(events);
    for (const cell of ['Harbour Coffee', 'Quill Books', 'Quill Stationery', 'Level 2 tenants']) {
      expect(text).not.toContain(cell);
    }
  });

  it('D24: refuses content that names no version, so a save made on an old copy never replaces the rows saved since; a name needs none', async () => {
    const created = await createApp(alice, DIRECTORY, 'Shared directory');
    const patch = (json: object) =>
      alice.fetch(`/api/apps/${created.id}`, { method: 'PATCH', json });
    const content = {
      type: 'directory',
      settings: { ...DIRECTORY.settings, rows: [['left', 'Saved on an old copy']] },
    };

    // A tab opened before the release sends the content alone.
    const refused = await patch({ content });
    expect(refused.status).toBe(400);
    const { error } = (await refused.json()) as ErrorBody;
    expect(error.code).toBe('validation_failed');
    expect(error.details?.map((detail) => detail.path)).toEqual(['expectedUpdatedAt']);
    // The version belongs to the content: alone, or beside a name, it is refused.
    const expectedUpdatedAt = created.updatedAt;
    expect((await patch({ expectedUpdatedAt })).status).toBe(400);
    expect((await patch({ name: 'Renamed', expectedUpdatedAt })).status).toBe(400);

    const renamed = await patch({ name: 'Renamed' });
    expect(renamed.status).toBe(200);
    expect(AppDtoSchema.parse(await renamed.json())).toMatchObject({
      name: 'Renamed',
      content: DIRECTORY,
    });
  });

  it('refuses settings outside the contract and fields it does not know', async () => {
    const bad = [
      {
        name: 'x',
        content: { type: 'clock', settings: { ...CLOCK.settings, textColour: '#FFFFFF' } },
      },
      { name: 'x', content: { type: 'clock', settings: TICKER.settings } },
      {
        name: 'x',
        content: {
          type: 'text',
          settings: { heading: '', body: '', textColour: '#ffffff', backgroundColour: '#000000' },
        },
      },
      { name: 'x', content: CLOCK, orgId: randomUUID() },
      { name: ' ', content: CLOCK },
    ];
    for (const json of bad) {
      const response = await alice.fetch('/api/apps', { method: 'POST', json });
      expect(response.status, JSON.stringify(json)).toBe(400);
      expect(((await response.json()) as ErrorBody).error.code).toBe('validation_failed');
    }
    const empty = await alice.fetch(`/api/apps/${(await createApp(alice)).id}`, {
      method: 'PATCH',
      json: {},
    });
    expect(empty.status).toBe(400);
  });

  it('keeps the size, weight and side chosen for a text app, and adds none to one that has none (CMS-200)', async () => {
    const plain = await createApp(alice, TEXT, 'Lift notice');
    // As text, so that a key added with no value or a default would show.
    expect(JSON.stringify(plain.content)).toBe(JSON.stringify(TEXT));

    const settings = { ...TEXT.settings, textSize: 'large', textWeight: 'normal' };
    const save = (json: object, expectedUpdatedAt: string) =>
      alice.fetch(`/api/apps/${plain.id}`, {
        method: 'PATCH',
        json: { ...json, expectedUpdatedAt },
      });
    const chosen = await save({ content: { type: 'text', settings } }, plain.updatedAt);
    expect(chosen.status).toBe(200);
    const after = AppDtoSchema.parse(await chosen.json());
    expect(after.content).toEqual({ type: 'text', settings });
    const read = AppDtoSchema.parse(await (await alice.fetch(`/api/apps/${plain.id}`)).json());
    expect(read.content).toEqual({ type: 'text', settings });

    // A save made on the copy before the choice is refused, so it never puts the old look back.
    const stale = await save({ content: TEXT }, plain.updatedAt);
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as ErrorBody).error.code).toBe('stale');

    const back = await save({ content: TEXT }, after.updatedAt);
    expect(JSON.stringify(AppDtoSchema.parse(await back.json()).content)).toBe(
      JSON.stringify(TEXT),
    );

    const events = (await auditEvents(alice, '&category=app')).filter(
      (e) => e.objectId === plain.id,
    );
    expect(events.map((e) => [e.action, e.detail])).toEqual([
      ['app.update', { fields: ['content'] }],
      ['app.update', { fields: ['content'] }],
      ['app.create', { type: 'text' }],
    ]);
  });

  it('refuses a look a text app does not have, the names of the defaults included, and any look on another app (CMS-200)', async () => {
    const app = await createApp(alice, TEXT, 'Refused looks');
    for (const [key, value] of [
      ['textSize', 'auto'],
      ['textSize', '72px'],
      ['textSize', null],
      ['textWeight', 'bold'],
      ['textWeight', 700],
      ['textAlign', 'centre'],
      ['textAlign', 'center'],
      ['textAlign', 'left; color: red'],
    ] as const) {
      const content = { type: 'text', settings: { ...TEXT.settings, [key]: value } };
      const response = await alice.fetch(`/api/apps/${app.id}`, {
        method: 'PATCH',
        json: { content, expectedUpdatedAt: app.updatedAt },
      });
      expect(response.status, `${key} ${String(value)}`).toBe(400);
      const { error } = (await response.json()) as ErrorBody;
      expect(error.details?.map((detail) => detail.path)).toEqual([`content.settings.${key}`]);
    }
    const ticker = { ...TICKER, settings: { ...TICKER.settings, textAlign: 'left' } };
    const other = await alice.fetch('/api/apps', {
      method: 'POST',
      json: { name: 'x', content: ticker },
    });
    expect(other.status).toBe(400);
    const read = AppDtoSchema.parse(await (await alice.fetch(`/api/apps/${app.id}`)).json());
    expect(read).toEqual(app);
  });

  it('lets an editor choose the look of a text app, and a viewer only read it (CMS-200)', async () => {
    const [editor, viewer] = [
      await signIn(t, await addMember(org, 'editor')),
      await signIn(t, await addMember(org, 'viewer')),
    ];
    const app = await createApp(editor, TEXT, 'Editor notice');
    const content: AppContent = { type: 'text', settings: { ...TEXT.settings, textAlign: 'left' } };
    const save = (operator: Operator) =>
      operator.fetch(`/api/apps/${app.id}`, {
        method: 'PATCH',
        json: { content, expectedUpdatedAt: app.updatedAt },
      });
    expect((await save(viewer)).status).toBe(403);
    expect((await save(editor)).status).toBe(200);
    const read = AppDtoSchema.parse(await (await viewer.fetch(`/api/apps/${app.id}`)).json());
    expect(read.content).toEqual(content);
  });

  it("refuses to change an app's type", async () => {
    const clock = await createApp(alice);
    const response = await alice.fetch(`/api/apps/${clock.id}`, {
      method: 'PATCH',
      json: { content: TICKER, expectedUpdatedAt: clock.updatedAt },
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as ErrorBody;
    expect(body.error).toMatchObject({
      code: 'validation_failed',
      message: "An app's type cannot be changed.",
    });
    expect(body.error.details?.[0]?.path).toBe('content.type');
    const read = AppDtoSchema.parse(await (await alice.fetch(`/api/apps/${clock.id}`)).json());
    expect(read.content).toEqual(CLOCK);
  });

  it('answers 404 for an unknown app', async () => {
    const id = randomUUID();
    expect((await alice.fetch(`/api/apps/${id}`)).status).toBe(404);
    const patch = await alice.fetch(`/api/apps/${id}`, { method: 'PATCH', json: { name: 'x' } });
    expect(patch.status).toBe(404);
    expect(((await patch.json()) as ErrorBody).error.message).toBe('The app was not found.');
    expect((await alice.fetch(`/api/apps/${id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('refuses to delete an app a playlist uses, naming the playlists, then deletes it once removed', async () => {
    const app = await createApp(alice, TICKER, 'Sale ticker');
    const first = await createPlaylist(alice, 'Window loop', [appItem(app.id)]);
    const second = await createPlaylist(alice, 'Counter loop', [appItem(app.id), appItem(app.id)]);
    const used = AppDtoSchema.parse(await (await alice.fetch(`/api/apps/${app.id}`)).json());
    expect(used.usageCount).toBe(2);

    const refused = await alice.fetch(`/api/apps/${app.id}`, { method: 'DELETE' });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as ErrorBody;
    expect(body.error.code).toBe('app_in_use');
    expect(body.error.message).toBe(
      'This app is used in a playlist. Remove it from the playlist first.',
    );
    expect(body.error.details).toEqual([
      { path: 'playlist', message: 'Counter loop' },
      { path: 'playlist', message: 'Window loop' },
    ]);

    // A deleted playlist no longer counts (its items go with it), nor one that dropped the app.
    expect((await alice.fetch(`/api/playlists/${first}`, { method: 'DELETE' })).status).toBe(204);
    const cleared = await replaceDocument(alice, `/api/playlists/${second}`, {
      name: 'Counter loop',
      items: [],
    });
    expect(cleared.status).toBe(200);

    expect((await alice.fetch(`/api/apps/${app.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await alice.fetch(`/api/apps/${app.id}`)).status).toBe(404);
  });

  it('records create, update and delete with the type and field names only', async () => {
    const app = await createApp(alice, TICKER, 'Audited ticker');
    const save = (json: object) =>
      alice.fetch(`/api/apps/${app.id}`, {
        method: 'PATCH',
        json: { ...json, expectedUpdatedAt: app.updatedAt },
      });
    expect((await save({ name: 'Audited ticker 2', content: TICKER })).status).toBe(200);
    // A refused change writes nothing: another type, and a version saved over since.
    expect((await save({ content: CLOCK })).status).toBe(400);
    expect((await save({ content: TICKER })).status).toBe(409);
    await alice.fetch(`/api/apps/${app.id}`, { method: 'DELETE' });

    const events = (await auditEvents(alice, '&category=app')).filter((e) => e.objectId === app.id);
    expect(events.map((e) => [e.action, e.result, e.objectType, e.detail])).toEqual([
      ['app.delete', 'success', 'app', { type: 'ticker' }],
      ['app.update', 'success', 'app', { fields: ['content', 'name'] }],
      ['app.create', 'success', 'app', { type: 'ticker' }],
    ]);
    expect(JSON.stringify(events)).not.toContain('Secret sale text');
  });
});

describe('the manifest version switches (MANIFEST_V8_ENABLED, CMS-199; MANIFEST_V9_ENABLED, CMS-203)', () => {
  it('are manifestV8 and manifestV9 in the session, and no switch turns another on', async () => {
    const org = await createOrg('Version switches');
    for (const [settings, expected] of [
      [['MANIFEST_V8_ENABLED'], { directory: false, manifestV8: true, manifestV9: false }],
      // Version 9 needs version 8 (config.ts).
      [
        ['MANIFEST_V8_ENABLED', 'MANIFEST_V9_ENABLED'],
        { directory: false, manifestV8: true, manifestV9: true },
      ],
      [['DIRECTORY_APPS_ENABLED'], { directory: true, manifestV8: false, manifestV9: false }],
    ] as const) {
      const api = await startTestApp(
        Object.fromEntries(settings.map((setting) => [setting, 'true'])),
      );
      try {
        const operator = await signIn(api, org);
        const session = SessionResponseSchema.parse(
          await (await operator.fetch('/api/session')).json(),
        );
        expect(session.authenticated && session.features, settings.join()).toMatchObject(expected);
      } finally {
        await api.close();
      }
    }
  });
});

describe('the directory switch (DIRECTORY_APPS_ENABLED, CMS-142)', () => {
  // One database, two APIs: the environment's switch on, and off (its default).
  let on: TestApp;
  let off: TestApp;
  let org: TestOrg;

  beforeAll(async () => {
    on = await startTestApp({ DIRECTORY_APPS_ENABLED: 'true' });
    off = await startTestApp();
    org = await createOrg('Directory switch');
  });
  afterAll(async () => {
    await on.close();
    await off.close();
  });

  const directoryFeature = async (operator: Operator): Promise<boolean | null> => {
    const session = SessionResponseSchema.parse(
      await (await operator.fetch('/api/session')).json(),
    );
    return session.authenticated ? session.features.directory : null;
  };

  it('says directory in the session only while the switch is on', async () => {
    expect(await directoryFeature(await signIn(on, org))).toBe(true);
    expect(await directoryFeature(await signIn(off, org))).toBe(false);
  });

  it('refuses to create a directory while it is off, writing nothing, and leaves the other types and stored directories alone', async () => {
    const stored = await createApp(await signIn(on, org), DIRECTORY, 'Made while on');
    const operator = await signIn(off, org);
    const auditBefore = (await auditEvents(operator)).length;

    const refused = await operator.fetch('/api/apps', {
      method: 'POST',
      json: { name: 'Made while off', content: DIRECTORY },
    });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as ErrorBody;
    expect(body.error.code).toBe('conflict');
    const list = AppListResponseSchema.parse(await (await operator.fetch('/api/apps')).json());
    expect(list.items.map((a) => a.name)).toEqual(['Made while on']);
    // A business-rule refusal writes no audit row (D3).
    expect((await auditEvents(operator)).length).toBe(auditBefore);

    // Every other type is still created.
    await createApp(operator, CLOCK, 'Clock while off');
    // A directory already stored is still edited and deleted.
    const patched = await operator.fetch(`/api/apps/${stored.id}`, {
      method: 'PATCH',
      json: { name: 'Renamed while off' },
    });
    expect(patched.status).toBe(200);
    expect((await operator.fetch(`/api/apps/${stored.id}`, { method: 'DELETE' })).status).toBe(204);
  });

  it('refuses a playlist save that adds a directory while it is off, keeps one already held, and refuses a copy', async () => {
    const maker = await signIn(on, org);
    const held = await createApp(maker, DIRECTORY, 'Held directory');
    const spare = await createApp(maker, DIRECTORY, 'Never in the playlist');
    const clock = await createApp(maker, CLOCK, 'Held clock');
    const playlistId = await createPlaylist(maker, 'Held playlist', [
      appItem(held.id, 60),
      appItem(clock.id, 10),
      appItem(held.id, 30),
    ]);
    const operator = await signIn(off, org);
    const path = `/api/playlists/${playlistId}`;

    // Held directory items may be kept, moved, retimed or removed.
    const unchanged = await replaceDocument(operator, path, {
      name: 'Held playlist',
      items: [appItem(held.id, 60), appItem(clock.id, 10), appItem(held.id, 30)],
    });
    expect(unchanged.status).toBe(200);
    const moved = await replaceDocument(operator, path, {
      name: 'Held playlist',
      items: [appItem(clock.id, 10), appItem(held.id, 45)],
    });
    expect(moved.status).toBe(200);

    // None may be added: a second showing of the held one now, and one never held.
    const more = await replaceDocument(operator, path, {
      name: 'Held playlist',
      items: [appItem(clock.id, 10), appItem(held.id, 45), appItem(held.id, 20)],
    });
    expect(more.status).toBe(400);
    expect(((await more.json()) as ErrorBody).error).toMatchObject({
      code: 'validation_failed',
      message:
        'Directories are not switched on yet, so a directory cannot be added to a playlist: screens cannot show one until their player is updated.',
      details: [
        {
          path: 'items[2]',
          message: 'This directory cannot be added: directories are not switched on yet.',
        },
      ],
    });
    const another = await replaceDocument(operator, path, {
      name: 'Held playlist',
      items: [appItem(spare.id, 60), appItem(held.id, 45)],
    });
    expect(another.status).toBe(400);
    expect(((await another.json()) as ErrorBody).error.details?.map((d) => d.path)).toEqual([
      'items[0]',
    ]);

    // A copy would put the directory into a new playlist; an unknown id is still 404.
    const copied = await operator.fetch(`${path}/duplicate`, { method: 'POST' });
    expect(copied.status).toBe(409);
    expect(((await copied.json()) as ErrorBody).error.code).toBe('conflict');
    const unknown = await operator.fetch(`/api/playlists/${randomUUID()}/duplicate`, {
      method: 'POST',
    });
    expect(unknown.status).toBe(404);

    // Switched on, the same save and the copy go through.
    const onAgain = await replaceDocument(maker, path, {
      name: 'Held playlist',
      items: [appItem(clock.id, 10), appItem(held.id, 45), appItem(spare.id, 20)],
    });
    expect(onAgain.status).toBe(200);
    expect((await maker.fetch(`${path}/duplicate`, { method: 'POST' })).status).toBe(201);
  });

  it('refuses publish, the plan and push of a directory while it is off, and publishes once it is on', async () => {
    const maker = await signIn(on, org);
    const directory = await createApp(maker, DIRECTORY, 'Lobby directory');
    const clock = await createApp(maker, CLOCK, 'Lobby clock');
    const playlistId = await createPlaylist(maker, 'Lobby loop', [
      appItem(clock.id, 10),
      appItem(directory.id, 60),
    ]);
    const display = await createDisplay(maker, org, 'Lobby screen');
    await assignPlaylist(maker, display.id, playlistId);
    const sentence =
      'Item 2 is a directory, and directories are not switched on yet: screens cannot show one until their player is updated.';

    const operator = await signIn(off, org);
    const published = await operator.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId: display.id },
    });
    expect(published.status).toBe(422);
    expect(((await published.json()) as { error: unknown }).error).toMatchObject({
      code: 'publication_rejected',
      message: sentence,
      details: [{ path: 'items[1]', message: sentence, code: 'directory_not_enabled' }],
    });
    const plan = PushPlanResponseSchema.parse(await (await operator.fetch('/api/push')).json());
    expect(plan.items.find((row) => row.display.id === display.id)).toMatchObject({
      state: 'blocked',
      issues: [{ code: 'directory_not_enabled' }],
    });
    const refused = PushResponseSchema.parse(await (await push(operator, [display.id])).json());
    expect(refused.results).toMatchObject([
      { outcome: 'rejected', publicationId: null, issues: [{ code: 'directory_not_enabled' }] },
    ]);
    expect(await desiredPublicationId(operator, display.id)).toBeNull();
    // Audited as every publish refusal is: one failure row per attempt, with the code.
    const rejected = (await auditEvents(operator)).filter(
      (e) => e.action === 'publication.create' && e.objectId === playlistId,
    );
    expect(rejected.map((e) => [e.result, e.detail])).toEqual([
      ['failure', { displayId: display.id, reasons: ['directory_not_enabled'], via: 'push' }],
      ['failure', { displayId: display.id, reasons: ['directory_not_enabled'], via: 'publish' }],
    ]);

    const pushed = PushResponseSchema.parse(await (await push(maker, [display.id])).json());
    expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
    expect(await desiredPublicationId(maker, display.id)).not.toBeNull();
  });
});

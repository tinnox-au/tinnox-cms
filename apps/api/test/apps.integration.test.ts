/**
 * Stage B, slice 2: built-in apps. Create, read, change and delete, the fixed
 * type, the refusal while a playlist uses an app, and the audit trail.
 */
import { randomUUID } from 'node:crypto';
import {
  AppDtoSchema,
  AppListResponseSchema,
  SessionResponseSchema,
  type AppContent,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLOCK,
  appItem,
  auditEvents,
  createApp,
  createOrg,
  createPlaylist,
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
    t = await startTestApp({ DIRECTORY_APPS_ENABLED: 'true' });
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
      json: { description: 'Front desk', content: { type: 'clock', settings } },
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
      json: { content: { type: 'directory', settings: { ...DIRECTORY.settings, rows } } },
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

  it("refuses to change an app's type", async () => {
    const clock = await createApp(alice);
    const response = await alice.fetch(`/api/apps/${clock.id}`, {
      method: 'PATCH',
      json: { content: TICKER },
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
    await alice.fetch(`/api/apps/${app.id}`, {
      method: 'PATCH',
      json: { name: 'Audited ticker 2', content: TICKER },
    });
    // A refused change writes nothing.
    await alice.fetch(`/api/apps/${app.id}`, { method: 'PATCH', json: { content: CLOCK } });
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
});

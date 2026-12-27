/**
 * A text app with a size, weight or side of its own (CMS-200): pushed as manifest version 8, also
 * in a layout, and what MANIFEST_V8_ENABLED holds back while it is off
 * (docs/portal-v2/schedule-event-dates.md section 6). One database, two APIs: the switch on, and
 * off (its default). How such an app is saved and read back is in apps.integration.test.ts; how a
 * player draws it is in packages/app-render.
 */
import { randomUUID } from 'node:crypto';
import {
  AppDtoSchema,
  ManifestSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  ROUTES,
  type AppContent,
  type AppDto,
  type Manifest,
  type PushPlanRow,
  type PushResult,
  type TextSettings,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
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
  layoutZones,
  pairPlayer,
  push,
  scheduleEvent,
  signIn,
  startTestApp,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

type Look = Pick<TextSettings, 'textSize' | 'textWeight' | 'textAlign'>;
const text = (look: Look = {}): AppContent => ({
  type: 'text',
  settings: {
    heading: 'Lift closed',
    body: 'Use lift 3',
    textColour: '#ffffff',
    backgroundColour: '#000000',
    ...look,
  },
});
const LARGE: Look = { textSize: 'large' };

let on: TestApp;
let off: TestApp;
let org: TestOrg;
/** The same organisation's owner at the API with the switch on, and at the one with it off. */
let maker: Operator;
let operator: Operator;
/** A playlist with one plain text app, for the other places of a schedule or a layout. */
let plainLoop: string;

beforeAll(async () => {
  on = await startTestApp({ MANIFEST_V8_ENABLED: 'true' });
  off = await startTestApp();
  org = await createOrg('Text look');
  maker = await signIn(on, org);
  operator = await signIn(off, org);
  const plain = await createApp(maker, text(), 'Plain notice');
  plainLoop = await createPlaylist(maker, 'Plain loop', [appItem(plain.id)]);
});
afterAll(async () => {
  await on.close();
  await off.close();
});

const create = (by: Operator, content: AppContent): Promise<Response> =>
  by.fetch(ROUTES.apps, { method: 'POST', json: { name: 'Notice', content } });
const patch = (by: Operator, app: AppDto, json: object): Promise<Response> =>
  by.fetch(`/api/apps/${app.id}`, {
    method: 'PATCH',
    json: 'content' in json ? { ...json, expectedUpdatedAt: app.updatedAt } : json,
  });
async function saved(response: Response): Promise<AppDto> {
  expect(response.status, await response.clone().text()).toBe(200);
  return AppDtoSchema.parse(await response.json());
}
/** The fields a 400 names. */
async function refusedPaths(response: Response): Promise<string[]> {
  const error = await expectError(response, 'validation_failed');
  return (error.details ?? []).map((detail) => detail.path);
}
async function planRow(by: Operator, displayId: string): Promise<PushPlanRow | undefined> {
  const plan = PushPlanResponseSchema.parse(await (await by.fetch(ROUTES.push)).json());
  return plan.items.find((row) => row.display.id === displayId);
}
async function pushed(by: Operator, displayId: string): Promise<PushResult | undefined> {
  const response = await push(by, [displayId]);
  expect(response.status, await response.clone().text()).toBe(200);
  return PushResponseSchema.parse(await response.json()).results[0];
}
async function manifestOf(player: PairedPlayer): Promise<Manifest> {
  const response = await fetch(`${on.url}${ROUTES.playerManifest}`, { headers: player.headers });
  return ManifestSchema.parse(((await response.json()) as { manifest: unknown }).manifest);
}

describe('a push of a text app with a look, switched on', () => {
  it('writes version 8, waits again for another look, and is version 3 again without one', async () => {
    const display = await createDisplay(maker, org, 'Changing screen');
    const player = await pairPlayer(on, maker, display.id);
    let app = await createApp(maker, text(), 'Changing notice');
    await assignPlaylist(
      maker,
      display.id,
      await createPlaylist(maker, 'Changing loop', [appItem(app.id)]),
    );
    const versions: number[] = [];
    for (const look of [{}, LARGE, { textSize: 'small', textAlign: 'left' } as const, {}]) {
      app = await saved(await patch(maker, app, { content: text(look) }));
      if (versions.length > 0) expect((await planRow(maker, display.id))?.state).toBe('changes');
      expect(await pushed(maker, display.id)).toMatchObject({ outcome: 'published' });
      expect((await planRow(maker, display.id))?.state).toBe('up_to_date');
      const manifest = await manifestOf(player);
      versions.push(manifest.schemaVersion);
      expect(manifest.assets).toMatchObject([{ kind: 'app', content: text(look) }]);
    }
    expect(versions).toEqual([3, 8, 8, 3]);
  });

  it('writes version 8 with the zones of a layout and with the events of a schedule', async () => {
    const app = await createApp(maker, text(LARGE), 'Large notice');
    const largeLoop = await createPlaylist(maker, 'Large loop', [appItem(app.id)]);

    const split = await createDisplay(maker, org, 'Split screen');
    const layout = await createLayout(maker, 'Split', layoutZones(plainLoop, largeLoop));
    await assignLayout(maker, split.id, layout.id);
    const splitPlayer = await pairPlayer(on, maker, split.id);
    expect(await pushed(maker, split.id)).toMatchObject({ outcome: 'published' });
    const zoned = await manifestOf(splitPlayer);
    expect(zoned).toMatchObject({
      schemaVersion: 8,
      assets: [{ content: text() }, { content: text(LARGE) }],
      zones: [{ count: 1 }, { count: 1 }],
    });
    expect('schedule' in zoned).toBe(false);

    const timed = await createDisplay(maker, org, 'Timed screen');
    const schedule = await createSchedule(maker, 'Timed', plainLoop, [scheduleEvent(largeLoop)]);
    await assignSchedule(maker, timed.id, schedule.id);
    const timedPlayer = await pairPlayer(on, maker, timed.id);
    expect(await pushed(maker, timed.id)).toMatchObject({ outcome: 'published' });
    expect(await manifestOf(timedPlayer)).toMatchObject({
      schemaVersion: 8,
      assets: [{ content: text() }, { content: text(LARGE) }],
      schedule: { events: [{ playlist: 1, startDate: null, endDate: null }] },
    });
  });
});

describe('the look of a text app, switched off', () => {
  it('cannot be given to an app that has none, new or old, and each choice is named', async () => {
    const auditBefore = (await auditEvents(operator)).length;
    const all: Look = { textSize: 'small', textWeight: 'normal', textAlign: 'right' };
    expect(await refusedPaths(await create(operator, text(all)))).toEqual([
      'content.settings.textSize',
      'content.settings.textWeight',
      'content.settings.textAlign',
    ]);
    // A business-rule refusal writes no audit row (D3).
    expect((await auditEvents(operator)).length).toBe(auditBefore);

    const app = await createApp(operator, text(), 'Plain, made while off');
    expect(await refusedPaths(await patch(operator, app, { content: text(LARGE) }))).toEqual([
      'content.settings.textSize',
    ]);
    const read = await saved(await operator.fetch(`/api/apps/${app.id}`));
    expect(read).toEqual(app);
    // A text app without one is saved as before.
    const words: AppContent = {
      type: 'text',
      settings: {
        heading: 'Lift open',
        body: '',
        textColour: '#ffffff',
        backgroundColour: '#000000',
      },
    };
    expect((await saved(await patch(operator, app, { content: words }))).content).toEqual(words);
  });

  it('is kept, changed and taken away in an app that has one, until none is left', async () => {
    let app = await createApp(maker, text(LARGE), 'Large, made while on');
    app = await saved(await patch(operator, app, { name: 'Renamed while off' }));
    expect(app.content).toEqual(text(LARGE));
    const other: Look = { textSize: 'small', textAlign: 'left' };
    app = await saved(await patch(operator, app, { content: text(other) }));
    expect(app.content).toEqual(text(other));
    app = await saved(await patch(operator, app, { content: text() }));
    expect(await refusedPaths(await patch(operator, app, { content: text(LARGE) }))).toEqual([
      'content.settings.textSize',
    ]);
  });

  it('is refused by the plan, the push and a direct publish, and the screen keeps what it has', async () => {
    const display = await createDisplay(maker, org, 'Held screen');
    let app = await createApp(maker, text(), 'Held notice');
    const playlistId = await createPlaylist(maker, 'Held loop', [appItem(app.id)]);
    await assignPlaylist(maker, display.id, playlistId);
    const shown = (await pushed(maker, display.id))?.publicationId;
    app = await saved(await patch(maker, app, { content: text(LARGE) }));

    const message =
      'Item 1 is a text app with a size, weight or alignment of its own, and those are not switched on yet: screens cannot show them until their player is updated. Set the app back to Auto, Bold and Centre.';
    const issue = { code: 'text_look_not_enabled', path: 'items[0]', message };
    expect(await planRow(operator, display.id)).toMatchObject({
      state: 'blocked',
      issues: [issue],
    });
    expect(await pushed(operator, display.id)).toMatchObject({
      outcome: 'rejected',
      publicationId: null,
      issues: [issue],
    });
    const published = await operator.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId: display.id },
    });
    expect(published.status).toBe(422);
    expect(((await published.json()) as { error: unknown }).error).toMatchObject({
      code: 'publication_rejected',
      message,
      details: [issue],
    });
    expect(await desiredPublicationId(operator, display.id)).toBe(shown);
    // Audited as every publish refusal is: one failure row per attempt, with the code.
    const attempts = (await auditEvents(operator)).filter(
      (event) => event.action === 'publication.create' && event.objectId === playlistId,
    );
    expect(attempts.slice(0, 2).map((event) => [event.result, event.detail])).toEqual([
      ['failure', { displayId: display.id, reasons: ['text_look_not_enabled'], via: 'publish' }],
      ['failure', { displayId: display.id, reasons: ['text_look_not_enabled'], via: 'push' }],
    ]);

    // As the sentence says: set back, there is nothing left to push.
    await saved(await patch(operator, app, { content: text() }));
    expect((await planRow(operator, display.id))?.state).toBe('up_to_date');
  });

  it('is named by its place in a schedule and in a layout', async () => {
    const app = await createApp(maker, text(LARGE), 'Placed notice');
    const loop = await createPlaylist(maker, 'Placed loop', [appItem(app.id)]);
    const timed = await createDisplay(maker, org, 'Placed in a schedule');
    const schedule = await createSchedule(maker, 'Placed', plainLoop, [scheduleEvent(loop)]);
    await assignSchedule(maker, timed.id, schedule.id);
    const split = await createDisplay(maker, org, 'Placed in a layout');
    const layout = await createLayout(maker, 'Placed', layoutZones(plainLoop, loop));
    await assignLayout(maker, split.id, layout.id);
    expect((await planRow(operator, timed.id))?.issues).toMatchObject([
      { code: 'text_look_not_enabled', path: 'events[0].items[0]' },
    ]);
    expect((await planRow(operator, split.id))?.issues).toMatchObject([
      { code: 'text_look_not_enabled', path: 'zones[1].items[0]' },
    ]);
  });

  it('answers another organisation as an unknown id does, with a look in the body or without', async () => {
    const other = await signIn(off, await createOrg('Text look, other'));
    const app = await createApp(maker, text(LARGE), 'Foreign notice');
    const answers = [];
    for (const id of [app.id, randomUUID()]) {
      for (const look of [{}, LARGE]) {
        const response = await patch(other, { ...app, id }, { content: text(look) });
        const { error } = (await response.json()) as { error: { code: string; message: string } };
        answers.push([response.status, error.code, error.message]);
      }
    }
    expect(answers).toEqual(Array(4).fill([404, 'not_found', 'The app was not found.']));
  });
});

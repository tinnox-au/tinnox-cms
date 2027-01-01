/**
 * Brief section 8 item 4: a second organisation with its own member and its own session
 * (and its own paired player) gets nothing from the first organisation, through direct
 * API requests with known ids and, underneath, through the database policies.
 */
import { wayfindingConfirms } from '../support/wayfinding-confirms.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  appClient,
  appItem,
  asMigratorIn,
  assignPlaylist,
  checkAlerts,
  CLOCK,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  createWayfindingMap,
  ERROR_STATUS,
  expectError,
  fixtureLicenceNumber,
  heartbeatBody,
  importWayfindingVersion,
  licenceContact,
  layoutEvent,
  layoutZones,
  newPairing,
  offeredLicence,
  pairPlayer,
  publishImages,
  push,
  readyDocument,
  readyImage,
  registeredRoutes,
  replaceDocument,
  requestMediaUrls,
  scheduleEvent,
  sendHeartbeat,
  sendPlayRecord,
  signedMediaUrl,
  signIn,
  startTestApp,
  stripeId,
  switchWayfinding,
  switchWebPages,
  versionOf,
  wayfindingClosureBody,
  wayfindingTestMap,
  type AnsweredErrorCode,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';
import { allowed, licenceRule, OPERATOR_ROUTE_PATTERNS } from './routes.ts';

/** A random licence number in the shape licence_grant takes (0026): TNX-XXXX-XXXX, Crockford Base32. */
function licenceNumber(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const eight = Array.from(randomBytes(8), (byte) => alphabet[byte % alphabet.length]).join('');
  return `TNX-${eight.slice(0, 4)}-${eight.slice(4)}`;
}

describe('organisation isolation through the API', () => {
  let t: TestApp;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let alice: Operator;
  let bob: Operator;
  interface World {
    displayId: string;
    mediaId: string;
    /** A ready PDF document (CMS-17) and the row of its first page. */
    documentId: string;
    pageId: string;
    playlistId: string;
    publicationId: string;
    folderId: string;
    mediaTagId: string;
    displayTagId: string;
    appId: string;
    /** A directory (CMS-142): a built-in app of its own type, with the cells a tenant typed. */
    directoryAppId: string;
    /** A web page (CMS-18): an app row of its own type, with routes of its own. */
    webPageId: string;
    scheduleId: string;
    layoutId: string;
    inviteId: string;
    recipientId: string;
    emergencyId: string;
    /** A wayfinding map (CMS-116) with a published version and a link. */
    wayfindingMapId: string;
    wayfindingVersionId: string;
    wayfindingLinkId: string;
    /** A closure in force on that map (step 5.2). */
    wayfindingClosureId: string;
    /** A Wayfinding app (CMS-117) on that map, standing at its public place `entry`. */
    wayfindingAppId: string;
    player: PairedPlayer;
  }
  let a: World;
  let b: World;

  /** A trigger request for the named screens: a notice of fifteen minutes. */
  const emergencyFor = (displayIds: readonly string[]): unknown => ({
    severity: 'notice',
    content: { type: 'text', heading: 'Isolation notice', body: '' },
    durationMinutes: 15,
    target: { scope: 'screens', displayIds },
  });

  async function created(response: Response): Promise<string> {
    if (response.status !== 201) throw new Error(`arranging failed: ${response.status}`);
    return ((await response.json()) as { id: string }).id;
  }

  /**
   * One of everything an organisation can own: a display with a paired player, ready
   * media in a folder, a playlist published and so assigned to the display, and a tag
   * of each scope put on the media item and on the display, an app, a web page, a schedule
   * with one event on the playlist and a layout with the playlist in both zones (both
   * assigned to no display), a pending invite, an alert address waiting for confirmation and an
   * active emergency message that names the display.
   */
  async function world(operator: Operator, org: TestOrg): Promise<World> {
    const display = await createDisplay(operator, org, 'Isolation display');
    const media = await readyImage(t, operator);
    const document = await readyDocument(t, operator, org, 2);
    const published = await publishImages(operator, display.id, [media.id]);
    const player = await pairPlayer(t, operator, display.id);
    const folderId = await created(
      await operator.fetch('/api/folders', { method: 'POST', json: { name: 'Isolation folder' } }),
    );
    const tag = (scope: string): Promise<Response> =>
      operator.fetch('/api/tags', { method: 'POST', json: { scope, name: 'Isolation tag' } });
    const mediaTagId = await created(await tag('media'));
    const displayTagId = await created(await tag('display'));
    const filed = await operator.fetch(`/api/media/${media.id}`, {
      method: 'PATCH',
      json: { folderId, tagIds: [mediaTagId] },
    });
    const tagged = await operator.fetch(`/api/displays/${display.id}`, {
      method: 'PATCH',
      json: { tagIds: [displayTagId] },
    });
    if (filed.status !== 200 || tagged.status !== 200) throw new Error('arranging failed');
    const appId = await created(
      await operator.fetch('/api/apps', {
        method: 'POST',
        json: {
          name: 'Isolation clock',
          content: {
            type: 'clock',
            settings: {
              hourCycle: '12',
              showSeconds: false,
              textColour: '#ffffff',
              backgroundColour: '#000000',
            },
          },
        },
      }),
    );
    const directoryAppId = await created(
      await operator.fetch('/api/apps', {
        method: 'POST',
        json: {
          name: 'Isolation directory',
          content: {
            type: 'directory',
            settings: {
              title: 'Isolation tenants',
              columns: [
                { kind: 'arrow', header: '' },
                { kind: 'text', header: 'Tenant' },
              ],
              rows: [['left', 'Harbour Coffee']],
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
          },
        },
      }),
    );
    const webPageId = await created(
      await operator.fetch('/api/web-pages', {
        method: 'POST',
        json: {
          name: 'Isolation web page',
          url: `https://boards.customer-site.com/${org.orgId}`,
          pageWidthPx: 1920,
          fallbackMediaId: null,
        },
      }),
    );
    const layout = await createLayout(
      operator,
      'Isolation split',
      layoutZones(published.playlistId, published.playlistId),
    );
    // The schedule names the layout in an event (CMS-203), so every probe of this file that
    // asks for another organisation's layout asks for one that is in use.
    const schedule = await createSchedule(operator, 'Isolation week', published.playlistId, [
      scheduleEvent(published.playlistId),
      layoutEvent(layout.id, '18:00', '20:00'),
    ]);
    const inviteId = await created(
      await operator.fetch('/api/invites', {
        method: 'POST',
        json: { name: 'Isolation invitee', email: 'isolation@example.com', role: 'viewer' },
      }),
    );
    const recipientId = await created(
      await operator.fetch('/api/alert-recipients', {
        method: 'POST',
        json: { email: `isolation-${org.orgId}@example.com` },
      }),
    );
    const sent = await operator.fetch('/api/emergency-messages', {
      method: 'POST',
      json: emergencyFor([display.id]),
      headers: { 'idempotency-key': randomUUID() },
    });
    if (sent.status !== 201) throw new Error(`arranging failed: ${sent.status}`);
    const emergencyId = ((await sent.json()) as { message: { id: string } }).message.id;
    const wayfindingMapId = await createWayfindingMap(operator, { name: 'Isolation map' });
    const wayfindingVersionId = await importWayfindingVersion(operator, wayfindingMapId);
    const mapPublished = await operator.fetch(`/api/wayfinding/maps/${wayfindingMapId}/publish`, {
      method: 'POST',
      json: {
        versionId: wayfindingVersionId,
        replacesVersionId: null,
        confirmation: 'public_and_safe_1',
        confirms: wayfindingConfirms(wayfindingTestMap()),
      },
    });
    if (mapPublished.status !== 200) throw new Error(`arranging failed: ${mapPublished.status}`);
    const wayfindingLinkId = await created(
      await operator.fetch(`/api/wayfinding/maps/${wayfindingMapId}/links`, {
        method: 'POST',
        json: { label: 'Isolation link', startRef: null },
      }),
    );
    const wayfindingClosureId = await created(
      await operator.fetch(`/api/wayfinding/maps/${wayfindingMapId}/closures`, {
        method: 'POST',
        json: wayfindingClosureBody(wayfindingVersionId),
      }),
    );
    const wayfindingAppId = await created(
      await operator.fetch('/api/wayfinding/apps', {
        method: 'POST',
        json: {
          name: 'Isolation map app',
          mapId: wayfindingMapId,
          hereRef: 'entry',
          facingDegrees: 0,
          categories: [],
          linkId: wayfindingLinkId,
        },
      }),
    );
    return {
      displayId: display.id,
      mediaId: media.id,
      documentId: document.id,
      pageId: document.pageIds[0] ?? '',
      playlistId: published.playlistId,
      publicationId: published.publicationId,
      folderId,
      mediaTagId,
      displayTagId,
      appId,
      directoryAppId,
      webPageId,
      scheduleId: schedule.id,
      layoutId: layout.id,
      inviteId,
      recipientId,
      emergencyId,
      wayfindingMapId,
      wayfindingVersionId,
      wayfindingLinkId,
      wayfindingClosureId,
      wayfindingAppId,
      player,
    };
  }

  beforeAll(async () => {
    // Documents on (CMS-17), so each organisation has a document and its pages to protect, and
    // web pages on for both (CMS-18), so each has a web page.
    t = await startTestApp({
      MEDIA_DOCUMENTS_ENABLED: 'true',
      WEB_PAGES_ENABLED: 'true',
      DIRECTORY_APPS_ENABLED: 'true',
      MANIFEST_V8_ENABLED: 'true',
      MANIFEST_V9_ENABLED: 'true',
      // The map host, which the push of an app with a link writes into the screen's code.
      MAP_ORIGIN: 'https://map.tinnox.example',
    });
    orgA = await createOrg('Isolation A');
    orgB = await createOrg('Isolation B');
    await switchWebPages(orgA, true);
    await switchWebPages(orgB, true);
    // Wayfinding on for both (CMS-116), so each has a map, a version, a link and an app (CMS-117).
    await switchWayfinding(orgA, true);
    await switchWayfinding(orgB, true);
    alice = await signIn(t, orgA);
    bob = await signIn(t, orgB);
    a = await world(alice, orgA);
    b = await world(bob, orgB);
    // Give A's display some reported state and an audit trail to protect.
    const report = await sendHeartbeat(
      t,
      a.player,
      heartbeatBody(a.displayId, 10, {
        downloadedPublicationId: a.publicationId,
        activePublicationId: a.publicationId,
        activeItemIndex: 0,
        playerState: 'playing',
      }),
    );
    expect(report.status).toBe(200);
  });
  afterAll(async () => {
    await t.close();
  });

  it('[B4][P4] answers every read of another organisation’s object like an unknown id', async () => {
    const unknown = randomUUID();
    const paths = (ids: {
      displayId: string;
      mediaId: string;
      documentId: string;
      playlistId: string;
      appId: string;
      directoryAppId: string;
      webPageId: string;
      wayfindingAppId: string;
      scheduleId: string;
      layoutId: string;
      emergencyId: string;
    }): string[] => [
      `/api/displays/${ids.displayId}`,
      `/api/displays/${ids.displayId}/status`,
      `/api/media/${ids.mediaId}`,
      `/api/media/${ids.mediaId}/preview`,
      `/api/media/${ids.mediaId}/thumbnail`,
      `/api/media/${ids.mediaId}/usage`,
      `/api/media/${ids.documentId}`,
      `/api/media/${ids.documentId}/pages/1`,
      `/api/media/${ids.documentId}/pages/1/thumbnail`,
      `/api/playlists/${ids.playlistId}`,
      `/api/apps/${ids.appId}`,
      `/api/apps/${ids.directoryAppId}`,
      `/api/web-pages/${ids.webPageId}`,
      `/api/wayfinding/apps/${ids.wayfindingAppId}`,
      `/api/schedules/${ids.scheduleId}`,
      `/api/layouts/${ids.layoutId}`,
      `/api/emergency-messages/${ids.emergencyId}`,
    ];
    const foreign = paths(a);
    const missing = paths({
      displayId: unknown,
      mediaId: unknown,
      documentId: unknown,
      playlistId: unknown,
      appId: unknown,
      directoryAppId: unknown,
      webPageId: unknown,
      wayfindingAppId: unknown,
      scheduleId: unknown,
      layoutId: unknown,
      emergencyId: unknown,
    });
    for (let i = 0; i < foreign.length; i += 1) {
      const real = await bob.fetch(foreign[i] ?? '');
      const none = await bob.fetch(missing[i] ?? '');
      expect(real.status, foreign[i]).toBe(404);
      expect(none.status).toBe(404);
      const realBody = (await real.json()) as { error: { code: string; message: string } };
      const noneBody = (await none.json()) as { error: { code: string; message: string } };
      // Same code and same message: the response does not confirm that the object exists.
      expect(realBody.error.code).toBe(noneBody.error.code);
      expect(realBody.error.message).toBe(noneBody.error.message);
      // The owner still reads it.
      expect((await alice.fetch(foreign[i] ?? '')).status).toBe(200);
    }
  });

  it('D24: answers a whole-document save without its version with the same 400 for every id, and another organisation’s id with 404 whatever version it names', async () => {
    const unknown = randomUUID();
    const documents = [
      ['playlists', a.playlistId, b.playlistId, { name: 'taken', items: [] }],
      [
        'schedules',
        a.scheduleId,
        b.scheduleId,
        { name: 'taken', defaultPlaylistId: b.playlistId, events: [] },
      ],
      [
        'layouts',
        a.layoutId,
        b.layoutId,
        { name: 'taken', zones: layoutZones(b.playlistId, b.playlistId) },
      ],
      // An app's content is replaced whole too, by its PATCH.
      ['apps', a.appId, b.appId, { name: 'taken', content: CLOCK }],
    ] as const;
    const put = (kind: string, id: string, json: object): Promise<Response> =>
      bob.fetch(`/api/${kind}/${id}`, { method: kind === 'apps' ? 'PATCH' : 'PUT', json });
    const withoutReference = async (response: Response, code: AnsweredErrorCode) => {
      const { requestId: _requestId, ...error } = await expectError(response, code);
      return error;
    };
    for (const [kind, foreignId, ownId, body] of documents) {
      // A client of before D24: refused by the schema before any lookup, so the answer is the
      // same for B's own document, A's and an id never issued, and names the missing field.
      const own = await withoutReference(await put(kind, ownId, body), 'validation_failed');
      expect(own.details, kind).toEqual([
        { path: 'expectedUpdatedAt', message: expect.any(String) as unknown },
      ]);
      expect(await withoutReference(await put(kind, foreignId, body), 'validation_failed')).toEqual(
        own,
      );
      expect(await withoutReference(await put(kind, unknown, body), 'validation_failed')).toEqual(
        own,
      );
      // Year 0000 is ISO 8601 but not PostgreSQL, and neither is a fraction longer than
      // PostgreSQL's parse buffer (SEC-1): refused by the schema like a missing version, with
      // the same answer for every id, never a 500 at the cast. Year 0001 is a version the row
      // does not have.
      for (const unparsable of [
        '0000-01-01T00:00:00Z',
        `2026-11-30T01:02:03.${'1'.repeat(300)}Z`,
      ]) {
        const answers: Awaited<ReturnType<typeof withoutReference>>[] = [];
        for (const id of [ownId, foreignId, unknown]) {
          answers.push(
            await withoutReference(
              await put(kind, id, { ...body, expectedUpdatedAt: unparsable }),
              'validation_failed',
            ),
          );
        }
        expect(answers[0]?.details, `${kind} ${unparsable.slice(0, 24)}`).toEqual([
          { path: 'expectedUpdatedAt', message: expect.any(String) as unknown },
        ]);
        expect(answers.slice(1)).toEqual([answers[0], answers[0]]);
      }
      await expectError(
        await put(kind, ownId, { ...body, expectedUpdatedAt: '0001-01-01T00:00:00Z' }),
        'stale',
      );
      // A's document under its real current version, and under one it never had: 404 exactly as
      // an id never issued, since the version is compared only on a row B's organisation sees.
      const current = await versionOf(alice, `/api/${kind}/${foreignId}`);
      for (const expectedUpdatedAt of [current, '2026-01-01T00:00:00.000Z']) {
        const foreign = await put(kind, foreignId, { ...body, expectedUpdatedAt });
        const none = await put(kind, unknown, { ...body, expectedUpdatedAt });
        expect(await withoutReference(foreign, 'not_found'), kind).toEqual(
          await withoutReference(none, 'not_found'),
        );
      }
      expect(await versionOf(alice, `/api/${kind}/${foreignId}`)).toBe(current);
    }
  });

  it('[B4] keeps lists, storage totals and the audit trail to the caller’s organisation', async () => {
    for (const path of [
      '/api/sites',
      '/api/displays',
      '/api/displays/status',
      '/api/media',
      `/api/media/${b.mediaId}/usage`,
      '/api/tags',
      '/api/tags?scope=media',
      '/api/tags?scope=display',
      '/api/folders',
      '/api/apps',
      '/api/web-pages',
      '/api/wayfinding/apps',
      '/api/schedules',
      '/api/layouts',
      '/api/playlists',
      '/api/push',
      '/api/overview',
      '/api/audit?limit=200',
      '/api/audit?limit=200&category=tag',
      '/api/members',
      '/api/members/names',
      '/api/invites',
      '/api/alert-recipients',
      '/api/emergency-messages',
      '/api/reports/playback?from=2026-11-01&to=2026-11-30',
    ]) {
      const response = await bob.fetch(path);
      expect(response.status, path).toBe(200);
      const text = await response.text();
      for (const id of [
        orgA.orgId,
        orgA.siteId,
        orgA.membershipId,
        a.displayId,
        a.mediaId,
        a.playlistId,
        a.publicationId,
        a.folderId,
        a.mediaTagId,
        a.displayTagId,
        a.appId,
        a.directoryAppId,
        a.webPageId,
        a.wayfindingAppId,
        a.scheduleId,
        a.layoutId,
        a.inviteId,
        a.recipientId,
        a.emergencyId,
        `isolation-${orgA.orgId}@example.com`,
        a.player.registrationId,
      ]) {
        expect(text, `${path} leaks ${id}`).not.toContain(id);
      }
    }
    // Each organisation's lists and numbers describe exactly its own world: both
    // have the same things, so any row of the other would show up as a wrong count.
    for (const operator of [alice, bob]) {
      const json = async <T>(path: string): Promise<T> =>
        (await (await operator.fetch(path)).json()) as T;
      for (const path of [
        '/api/displays',
        '/api/displays/status',
        '/api/push',
        // One web page and one Wayfinding app each: no list holds another's kind of row
        // (CMS-18, CMS-117). The Apps list holds two, below.
        '/api/web-pages',
        '/api/wayfinding/apps',
        '/api/schedules',
        '/api/layouts',
        '/api/members',
        '/api/members/names',
        '/api/invites',
        '/api/alert-recipients',
      ]) {
        expect((await json<{ items: unknown[] }>(path)).items, path).toHaveLength(1);
      }
      // A clock and a directory each.
      expect((await json<{ items: unknown[] }>('/api/apps')).items, '/api/apps').toHaveLength(2);
      expect((await json<{ items: unknown[] }>('/api/tags')).items).toHaveLength(2);
      // The image and the document, and none of the document's pages (CMS-17).
      const own = operator === alice ? a : b;
      expect(
        (await json<{ items: { id: string }[] }>('/api/media')).items.map((item) => item.id).sort(),
      ).toEqual([own.mediaId, own.documentId].sort());
      expect(await json('/api/emergency-messages')).toMatchObject({
        active: [{ screenCount: 1 }],
        recent: [],
      });
      expect(await json('/api/folders')).toMatchObject({ items: [{ itemCount: 1 }] });
      expect(await json('/api/tags?scope=media')).toMatchObject({ items: [{ usageCount: 1 }] });
      expect(await json('/api/overview')).toMatchObject({
        displays: { total: 1, paired: 1 },
        media: { total: 2, ready: 2 },
        pendingPushCount: 0,
      });
    }
    const audit = (await (await bob.fetch('/api/audit?limit=200')).json()) as {
      items: { actorId: string | null }[];
    };
    expect(audit.items.length).toBeGreaterThan(0);
    for (const event of audit.items) {
      expect([orgB.membershipId, b.player.registrationId, null]).toContain(event.actorId);
    }
  });

  // After the audit check above: the Viewer's refusals are audited with the Viewer's id.
  it('[B16] refuses a role the same way for its own, another organisation’s and an unknown id', async () => {
    const viewer = await signIn(t, await addMember(orgB, 'viewer'));
    const answers = [];
    for (const id of [b.displayId, a.displayId, randomUUID()]) {
      const response = await viewer.fetch(`/api/displays/${id}`, {
        method: 'PATCH',
        json: { name: 'taken' },
      });
      expect(response.status, id).toBe(403);
      answers.push(((await response.json()) as { error: { code: string; message: string } }).error);
    }
    expect(answers).toEqual(
      Array.from({ length: 3 }, () => ({
        code: 'forbidden',
        message: "Your role doesn't allow this.",
        requestId: expect.any(String) as unknown,
      })),
    );
    expect(
      ((await (await bob.fetch(`/api/displays/${b.displayId}`)).json()) as { name: string }).name,
    ).toBe('Isolation display');
  });

  it('[B4] answers a change to another organisation’s member, invite or alert address like an unknown id', async () => {
    const unknown = randomUUID();
    const changes = (
      memberId: string,
      inviteId: string,
      recipientId: string,
    ): [string, RequestInit & { json?: unknown }][] => [
      [`/api/members/${memberId}`, { method: 'PATCH', json: { displayName: 'Taken' } }],
      [`/api/members/${memberId}`, { method: 'PATCH', json: { role: 'viewer' } }],
      [`/api/members/${memberId}/remove`, { method: 'POST' }],
      [`/api/members/${memberId}/sign-out`, { method: 'POST' }],
      [`/api/invites/${inviteId}/cancel`, { method: 'POST' }],
      [`/api/alert-recipients/${recipientId}`, { method: 'DELETE' }],
    ];
    const foreign = changes(orgA.membershipId, a.inviteId, a.recipientId);
    const missing = changes(unknown, unknown, unknown);
    for (let i = 0; i < foreign.length; i += 1) {
      const [path, init] = foreign[i] ?? ['', {}];
      const [unknownPath, unknownInit] = missing[i] ?? ['', {}];
      const real = await bob.fetch(path, init);
      const none = await bob.fetch(unknownPath, unknownInit);
      expect(real.status, path).toBe(404);
      expect(none.status, unknownPath).toBe(404);
      const realBody = (await real.json()) as { error: { code: string; message: string } };
      const noneBody = (await none.json()) as { error: { code: string; message: string } };
      expect(realBody.error.code).toBe(noneBody.error.code);
      expect(realBody.error.message).toBe(noneBody.error.message);
    }
    // Alice is still a signed-in Owner with her name unchanged, and A's invite is still waiting.
    const members = (await (await alice.fetch('/api/members')).json()) as { items: unknown[] };
    expect(members.items).toEqual([
      {
        id: orgA.membershipId,
        displayName: null,
        role: 'owner',
        firstSignedInAt: expect.any(String) as unknown,
        removedAt: null,
      },
    ]);
    const invites = (await (await alice.fetch('/api/invites')).json()) as {
      items: { id: string }[];
    };
    expect(invites.items.map((item) => item.id)).toEqual([a.inviteId]);
    const recipients = (await (await alice.fetch('/api/alert-recipients')).json()) as {
      items: { id: string }[];
    };
    expect(recipients.items.map((item) => item.id)).toEqual([a.recipientId]);
  });

  it('[B4] refuses every mutation of another organisation’s object and leaves it unchanged', async () => {
    const snapshot = async (): Promise<Record<string, string>> => ({
      display: await (await alice.fetch(`/api/displays/${a.displayId}`)).text(),
      playlist: await (await alice.fetch(`/api/playlists/${a.playlistId}`)).text(),
      playlists: await (await alice.fetch('/api/playlists')).text(),
      media: await (await alice.fetch(`/api/media/${a.mediaId}`)).text(),
      tags: await (await alice.fetch('/api/tags')).text(),
      folders: await (await alice.fetch('/api/folders')).text(),
      apps: await (await alice.fetch('/api/apps')).text(),
      webPages: await (await alice.fetch('/api/web-pages')).text(),
      schedule: await (await alice.fetch(`/api/schedules/${a.scheduleId}`)).text(),
      schedules: await (await alice.fetch('/api/schedules')).text(),
      layout: await (await alice.fetch(`/api/layouts/${a.layoutId}`)).text(),
      layouts: await (await alice.fetch('/api/layouts')).text(),
      push: await (await alice.fetch('/api/push')).text(),
      status: JSON.stringify({
        ...((await (await alice.fetch(`/api/displays/${a.displayId}/status`)).json()) as object),
        asOf: null,
      }),
    });
    // A's documents as they are stored now: B's save names each one's real current version and
    // still finds nothing, as for an id never issued (D24; AGENTS.md rule 2).
    const versionsOfA = {
      playlist: await versionOf(alice, `/api/playlists/${a.playlistId}`),
      schedule: await versionOf(alice, `/api/schedules/${a.scheduleId}`),
      layout: await versionOf(alice, `/api/layouts/${a.layoutId}`),
    };
    const before = await snapshot();
    const ownBefore = (await (
      await bob.fetch(`/api/displays/${b.displayId}/status`)
    ).json()) as object;
    const attempts: [string, Promise<Response>][] = [
      [
        'PATCH display',
        bob.fetch(`/api/displays/${a.displayId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      [
        'PATCH media',
        bob.fetch(`/api/media/${a.mediaId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      [
        'PATCH tag',
        bob.fetch(`/api/tags/${a.mediaTagId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      ['DELETE media tag', bob.fetch(`/api/tags/${a.mediaTagId}`, { method: 'DELETE' })],
      ['DELETE display tag', bob.fetch(`/api/tags/${a.displayTagId}`, { method: 'DELETE' })],
      [
        'PATCH folder',
        bob.fetch(`/api/folders/${a.folderId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      ['DELETE folder', bob.fetch(`/api/folders/${a.folderId}`, { method: 'DELETE' })],
      [
        'PATCH app',
        bob.fetch(`/api/apps/${a.appId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      ['DELETE app', bob.fetch(`/api/apps/${a.appId}`, { method: 'DELETE' })],
      [
        'PATCH directory',
        bob.fetch(`/api/apps/${a.directoryAppId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      ['DELETE directory', bob.fetch(`/api/apps/${a.directoryAppId}`, { method: 'DELETE' })],
      [
        'PATCH web page',
        bob.fetch(`/api/web-pages/${a.webPageId}`, {
          method: 'PATCH',
          json: { name: 'taken', url: 'https://taken.customer-site.com/' },
        }),
      ],
      ['DELETE web page', bob.fetch(`/api/web-pages/${a.webPageId}`, { method: 'DELETE' })],
      // A web page is no app to the Apps routes, in its own organisation or another.
      [
        'PATCH web page as an app',
        bob.fetch(`/api/apps/${a.webPageId}`, { method: 'PATCH', json: { name: 'taken' } }),
      ],
      ['DELETE web page as an app', bob.fetch(`/api/apps/${a.webPageId}`, { method: 'DELETE' })],
      [
        'PUT schedule',
        bob.fetch(`/api/schedules/${a.scheduleId}`, {
          method: 'PUT',
          json: {
            name: 'taken',
            defaultPlaylistId: b.playlistId,
            events: [],
            expectedUpdatedAt: versionsOfA.schedule,
          },
        }),
      ],
      ['DELETE schedule', bob.fetch(`/api/schedules/${a.scheduleId}`, { method: 'DELETE' })],
      [
        'PUT layout',
        bob.fetch(`/api/layouts/${a.layoutId}`, {
          method: 'PUT',
          json: {
            name: 'taken',
            zones: layoutZones(b.playlistId, b.playlistId),
            expectedUpdatedAt: versionsOfA.layout,
          },
        }),
      ],
      ['DELETE layout', bob.fetch(`/api/layouts/${a.layoutId}`, { method: 'DELETE' })],
      ['DELETE playlist', bob.fetch(`/api/playlists/${a.playlistId}`, { method: 'DELETE' })],
      [
        'duplicate playlist',
        bob.fetch(`/api/playlists/${a.playlistId}/duplicate`, { method: 'POST' }),
      ],
      [
        'push to A display',
        bob.fetch('/api/push', {
          method: 'POST',
          json: { displayIds: [a.displayId] },
          headers: { 'idempotency-key': randomUUID() },
        }),
      ],
      [
        'push to own and A display',
        bob.fetch('/api/push', {
          method: 'POST',
          json: { displayIds: [b.displayId, a.displayId] },
          headers: { 'idempotency-key': randomUUID() },
        }),
      ],
      // Pointing one's own objects at another organisation's is refused the same way.
      [
        'assign A playlist to own display',
        bob.fetch(`/api/displays/${b.displayId}`, {
          method: 'PATCH',
          json: { assignedPlaylistId: a.playlistId },
        }),
      ],
      [
        'assign A schedule to own display',
        bob.fetch(`/api/displays/${b.displayId}`, {
          method: 'PATCH',
          json: { assignedScheduleId: a.scheduleId },
        }),
      ],
      [
        'assign A layout to own display',
        bob.fetch(`/api/displays/${b.displayId}`, {
          method: 'PATCH',
          json: { assignedLayoutId: a.layoutId },
        }),
      ],
      [
        'put A display tag on own display',
        bob.fetch(`/api/displays/${b.displayId}`, {
          method: 'PATCH',
          json: { tagIds: [b.displayTagId, a.displayTagId] },
        }),
      ],
      [
        'move own media into A folder',
        bob.fetch(`/api/media/${b.mediaId}`, { method: 'PATCH', json: { folderId: a.folderId } }),
      ],
      [
        'put A media tag on own media',
        bob.fetch(`/api/media/${b.mediaId}`, {
          method: 'PATCH',
          json: { tagIds: [a.mediaTagId] },
        }),
      ],
      [
        'revoke player',
        bob.fetch(`/api/displays/${a.displayId}/revoke-player`, { method: 'POST' }),
      ],
      [
        'turn the sound of A display on',
        bob.fetch(`/api/displays/${a.displayId}/sound`, {
          method: 'PATCH',
          json: { muted: false, volume: 100 },
        }),
      ],
      ['mute A display', bob.fetch(`/api/displays/${a.displayId}/mute`, { method: 'POST' })],
      ['DELETE display', bob.fetch(`/api/displays/${a.displayId}`, { method: 'DELETE' })],
      ['DELETE media', bob.fetch(`/api/media/${a.mediaId}`, { method: 'DELETE' })],
      [
        'PUT playlist',
        bob.fetch(`/api/playlists/${a.playlistId}`, {
          method: 'PUT',
          json: { name: 'taken', items: [], expectedUpdatedAt: versionsOfA.playlist },
        }),
      ],
      [
        'publish A playlist to A display',
        bob.fetch(`/api/playlists/${a.playlistId}/publish`, {
          method: 'POST',
          json: { displayId: a.displayId },
          headers: { 'idempotency-key': randomUUID() },
        }),
      ],
      [
        'publish A playlist to own display',
        bob.fetch(`/api/playlists/${a.playlistId}/publish`, {
          method: 'POST',
          json: { displayId: b.displayId },
          headers: { 'idempotency-key': randomUUID() },
        }),
      ],
      [
        'publish own playlist to A display',
        bob.fetch(`/api/playlists/${b.playlistId}/publish`, {
          method: 'POST',
          json: { displayId: a.displayId },
          headers: { 'idempotency-key': randomUUID() },
        }),
      ],
    ];
    for (const [what, attempt] of attempts) {
      expect((await attempt).status, what).toBe(404);
    }
    // Putting A's media into B's own playlist is refused too.
    const smuggle = await replaceDocument(bob, `/api/playlists/${b.playlistId}`, {
      name: 'mine',
      items: [{ mediaId: a.mediaId, durationMs: 5000, fit: null }],
    });
    const smuggled = await expectError(smuggle, 'validation_failed');
    expect(JSON.stringify(smuggled.details)).toContain('media_missing');
    const own = (await (await bob.fetch(`/api/playlists/${b.playlistId}`)).json()) as {
      items: { mediaId: string }[];
    };
    expect(own.items.map((item) => item.mediaId)).not.toContain(a.mediaId);
    // So is putting A's app into B's own playlist: to B it does not exist.
    const smuggleApp = await replaceDocument(bob, `/api/playlists/${b.playlistId}`, {
      name: 'mine',
      items: [{ appId: a.appId, durationMs: 5000 }],
    });
    expect(smuggleApp.status).toBe(400);
    expect(JSON.stringify(await smuggleApp.json())).toContain('app_missing');
    // So is naming A's playlist in a schedule of B's own, as its default or in an event.
    for (const json of [
      { name: 'mine', defaultPlaylistId: a.playlistId, events: [] },
      { name: 'mine', defaultPlaylistId: b.playlistId, events: [scheduleEvent(a.playlistId)] },
    ]) {
      for (const smuggleSchedule of [
        await bob.fetch('/api/schedules', { method: 'POST', json }),
        await replaceDocument(bob, `/api/schedules/${b.scheduleId}`, json),
      ]) {
        expect(smuggleSchedule.status).toBe(400);
        expect(JSON.stringify(await smuggleSchedule.json())).toContain(
          'The playlist was not found.',
        );
      }
    }
    // So is naming A's layout in an event of a schedule of B's own (CMS-203): the answer is the
    // one an id that was never issued gets, word for word, on a new schedule and on a replaced
    // one. A's layout is in use by A's schedule, and a second one of A's is not: no difference.
    const spare = await createLayout(
      alice,
      'Isolation spare',
      layoutZones(a.playlistId, a.playlistId),
    );
    const answerTo = async (layoutId: string, method: 'POST' | 'PUT'): Promise<unknown> => {
      const json = {
        name: 'mine',
        defaultPlaylistId: b.playlistId,
        events: [scheduleEvent(b.playlistId), layoutEvent(layoutId)],
      };
      const response =
        method === 'POST'
          ? await bob.fetch('/api/schedules', { method, json })
          : await replaceDocument(bob, `/api/schedules/${b.scheduleId}`, json);
      const { requestId: _requestId, ...error } = await expectError(response, 'validation_failed');
      return error;
    };
    for (const method of ['POST', 'PUT'] as const) {
      const neverIssued = await answerTo(randomUUID(), method);
      expect(neverIssued).toEqual({
        code: 'validation_failed',
        message: 'A layout in this schedule does not exist or was deleted.',
        details: [{ path: 'events.1.layoutId', message: 'The layout was not found.' }],
      });
      expect(await answerTo(a.layoutId, method)).toEqual(neverIssued);
      expect(await answerTo(a.layoutId.toUpperCase(), method)).toEqual(neverIssued);
      expect(await answerTo(spare.id, method)).toEqual(neverIssued);
    }
    // And deleting A's layout: the 404 of an id never issued, in use or not, and both stay.
    const deleteOf = async (layoutId: string): Promise<unknown> => {
      const response = await bob.fetch(`/api/layouts/${layoutId}`, { method: 'DELETE' });
      const { requestId: _requestId, ...error } = await expectError(response, 'not_found');
      return error;
    };
    const unknownDelete = await deleteOf(randomUUID());
    expect(await deleteOf(a.layoutId)).toEqual(unknownDelete);
    expect(await deleteOf(spare.id)).toEqual(unknownDelete);
    expect((await alice.fetch(`/api/layouts/${a.layoutId}`)).status).toBe(200);
    // A's own delete of the spare one works, so the snapshot below is of what it was before.
    expect((await alice.fetch(`/api/layouts/${spare.id}`, { method: 'DELETE' })).status).toBe(204);
    // So is naming A's playlist in a layout of B's own, as its main zone or as the band:
    // exactly the answer to an unknown id.
    for (const zones of [
      layoutZones(a.playlistId, b.playlistId),
      layoutZones(b.playlistId, a.playlistId),
    ]) {
      const json = { name: 'mine', zones };
      for (const smuggleLayout of [
        await bob.fetch('/api/layouts', { method: 'POST', json }),
        await replaceDocument(bob, `/api/layouts/${b.layoutId}`, json),
      ]) {
        expect(smuggleLayout.status).toBe(400);
        expect(JSON.stringify(await smuggleLayout.json())).toContain('The playlist was not found.');
      }
    }
    // Creating a display on A's site is refused.
    const onForeignSite = await bob.fetch('/api/displays', {
      method: 'POST',
      json: { siteId: orgA.siteId, name: 'planted', canvas: { width: 640, height: 360 } },
    });
    expect(onForeignSite.status).toBe(404);

    expect(await snapshot()).toEqual(before);
    // Bob's own objects were not half-changed by the refused requests either.
    const ownDisplay = (await (await bob.fetch(`/api/displays/${b.displayId}`)).json()) as {
      tagIds: string[];
      assignedPlaylist: { id: string } | null;
      assignedSchedule: { id: string } | null;
      assignedLayout: { id: string } | null;
    };
    expect(ownDisplay.tagIds).toEqual([b.displayTagId]);
    expect(ownDisplay.assignedPlaylist?.id).toBe(b.playlistId);
    expect(ownDisplay.assignedSchedule).toBeNull();
    expect(ownDisplay.assignedLayout).toBeNull();
    const ownLayout = (await (await bob.fetch(`/api/layouts/${b.layoutId}`)).json()) as {
      name: string;
      zones: { playlist: { id: string } }[];
    };
    expect(ownLayout.name).toBe('Isolation split');
    expect(ownLayout.zones.map((zone) => zone.playlist.id)).toEqual([b.playlistId, b.playlistId]);
    const ownSchedule = (await (await bob.fetch(`/api/schedules/${b.scheduleId}`)).json()) as {
      name: string;
      defaultPlaylist: { id: string };
    };
    expect(ownSchedule).toMatchObject({
      name: 'Isolation week',
      defaultPlaylist: { id: b.playlistId },
    });
    const ownMedia = (await (await bob.fetch(`/api/media/${b.mediaId}`)).json()) as {
      folderId: string | null;
      tagIds: string[];
    };
    expect(ownMedia).toMatchObject({ folderId: b.folderId, tagIds: [b.mediaTagId] });
    // The push that named A's display did not push Bob's own display either.
    expect({
      ...((await (await bob.fetch(`/api/displays/${b.displayId}/status`)).json()) as object),
      asOf: null,
    }).toEqual({ ...ownBefore, asOf: null });
    // A's player credential is still valid: the foreign revoke did nothing.
    expect((await fetch(`${t.url}/player/manifest`, { headers: a.player.headers })).status).toBe(
      200,
    );
  });

  it('does not let a pairing code be claimed onto another organisation’s display', async () => {
    const created = (await (await fetch(`${t.url}/player/pairing`, { method: 'POST' })).json()) as {
      code: string;
    };
    const claim = await bob.fetch(`/api/displays/${a.displayId}/claim`, {
      method: 'POST',
      json: { code: created.code },
    });
    expect(claim.status).toBe(404);
    // The code was not consumed by the refused attempt.
    const rightful = await bob.fetch(`/api/displays/${b.displayId}/claim`, {
      method: 'POST',
      json: { code: created.code },
    });
    expect(rightful.status).toBe(200);
    // That replaced B's player; pair again so later tests have a live credential.
    b = { ...b, player: await pairPlayer(t, bob, b.displayId) };
  });

  it('[B7] gives a player of one organisation nothing from another organisation', async () => {
    // Its manifest is its own display's.
    const manifest = (await (
      await fetch(`${t.url}/player/manifest`, { headers: b.player.headers })
    ).json()) as { manifest: { publicationId: string; displayId: string } };
    expect(manifest.manifest.publicationId).toBe(b.publicationId);
    expect(manifest.manifest.displayId).toBe(b.displayId);

    // Media URLs for A's publication or A's asset.
    expect((await requestMediaUrls(t, b.player, a.publicationId, [a.mediaId])).status).toBe(404);
    expect((await requestMediaUrls(t, b.player, b.publicationId, [a.mediaId])).status).toBe(404);

    // A valid URL issued to A's player, re-pointed at B's registration or B's asset.
    const issued = (await (
      await requestMediaUrls(t, a.player, a.publicationId, [a.mediaId])
    ).json()) as { urls: { url: string }[] };
    const good = new URL(issued.urls[0]?.url ?? '');
    const local = (url: URL): string => `${t.url}${url.pathname}${url.search}`;
    expect((await fetch(local(good))).status).toBe(200);
    const otherRegistration = new URL(good);
    otherRegistration.searchParams.set('reg', b.player.registrationId);
    expect((await fetch(local(otherRegistration))).status).toBe(403);
    const otherAsset = new URL(good);
    otherAsset.pathname = otherAsset.pathname.replace(a.mediaId, b.mediaId);
    expect((await fetch(local(otherAsset))).status).toBe(403);
    // A device credential is not a way into the media route either.
    const withBearer = new URL(good);
    withBearer.searchParams.delete('sig');
    await expectError(
      await fetch(local(withBearer), { headers: b.player.headers }),
      'url_signature_invalid',
    );

    // Reports about A's display or A's publication are rejected and change nothing.
    const statusBefore = (await (
      await alice.fetch(`/api/displays/${a.displayId}/status`)
    ).json()) as { asOf: string };
    // The heartbeat refuses a displayId other than the credential's with 403 `forbidden`, decided
    // by comparing it with the credential's, with no lookup: another organisation's display, an
    // id never issued and a second display of the player's own organisation get the same answer
    // (D1; docs/player-protocol-v1.md section 10 tells a player what to do on it).
    const ownSecond = await createDisplay(bob, orgB, 'Second isolation display');
    const refusals = [];
    for (const displayId of [a.displayId, randomUUID(), ownSecond.id]) {
      const refused = await sendHeartbeat(t, b.player, heartbeatBody(displayId, 999_999));
      refusals.push({ ...(await expectError(refused, 'forbidden')), requestId: null });
    }
    expect(refusals).toEqual(
      Array.from({ length: 3 }, () => ({
        code: 'forbidden',
        message: 'This credential cannot report for that display.',
        requestId: null,
      })),
    );
    const forPublication = await sendHeartbeat(
      t,
      b.player,
      heartbeatBody(b.displayId, 1_000_000, {
        downloadedPublicationId: a.publicationId,
        activePublicationId: a.publicationId,
        activeItemIndex: 0,
        playerState: 'playing',
      }),
    );
    await expectError(forPublication, 'conflict');
    const statusAfter = (await (
      await alice.fetch(`/api/displays/${a.displayId}/status`)
    ).json()) as {
      asOf: string;
    };
    expect({ ...statusAfter, asOf: null }).toEqual({ ...statusBefore, asOf: null });
    const ownStatus = (await (await bob.fetch(`/api/displays/${b.displayId}/status`)).json()) as {
      active: unknown;
    };
    expect(ownStatus.active).toBeNull();
  });

  it('gives another organisation nothing of a held organisation’s hold: its holding id is taken as any version 8 id is, its publication, display id and screen status answer as ids never issued, and the other’s session, overview and status list read as before', async () => {
    const DAY = 86_400_000;
    const NEVER_ISSUED_HOLDING = '0f0e0d0c-0b0a-8908-8706-050403020100';
    const errorOf = async (response: Response): Promise<unknown> => {
      const { error } = (await response.json()) as { error: { code: string; message: string } };
      return { status: response.status, code: error.code, message: error.message };
    };
    const reads = async (): Promise<unknown> => {
      const session = (await (await bob.fetch('/api/session')).json()) as {
        licence: {
          holdFrom: string | null;
          held: boolean;
          paidUntil: string | null;
          payInvoice: string | null;
          contacts?: unknown;
          notices?: unknown;
        };
      };
      const overview = (await (await bob.fetch('/api/overview')).json()) as {
        displays: { bySummary: Record<string, number> };
      };
      const listed = (await (await bob.fetch('/api/displays/status')).json()) as {
        items: { displayId: string; summary: string }[];
      };
      return {
        holdFrom: session.licence.holdFrom,
        held: session.licence.held,
        // Until when a payment bought cover, and what the next invoice buys: B's own too.
        paidUntil: session.licence.paidUntil,
        payInvoice: session.licence.payInvoice,
        // The Licence page's lists (decision 22): B's own, whatever C has.
        contacts: session.licence.contacts,
        notices: session.licence.notices,
        bySummary: overview.displays.bySummary,
        listed: listed.items.map((item) => [item.displayId, item.summary]),
      };
    };
    const delivery = async (displayId: string): Promise<unknown> => {
      let row: unknown;
      await asMigratorIn(orgB.orgId, async (migrator) => {
        const { rows } = await migrator.query(
          'SELECT * FROM display_delivery WHERE org_id = $1 AND display_id = $2',
          [orgB.orgId, displayId],
        );
        row = rows[0];
      });
      return row;
    };
    // A licence contact and a notice handed over in each organisation (decision 22): each
    // session lists its own and nothing of the other's.
    const sentNotice = (orgId: string, kind: string, sentAt: Date) =>
      asMigratorIn(orgId, (migrator) =>
        migrator.query(
          `INSERT INTO licence_notice
             (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts,
              sent_at, recipients)
           VALUES ($1, $2, NULL, $3, $3, $3, 1, $3, 1)`,
          [orgId, kind, sentAt],
        ),
      );
    const bobAddress = `bob-${randomUUID()}@example.com`;
    await licenceContact(orgB, bobAddress, new Date());
    await sentNotice(orgB.orgId, 'ending_60', new Date(t.ctx.now().getTime() - 2 * DAY));
    const bobBefore = await reads();
    expect(bobBefore).toMatchObject({
      paidUntil: null,
      payInvoice: null,
      contacts: [{ email: bobAddress, confirmed: true }],
      notices: [{ kind: 'ending_60', screens: 1 }],
    });

    // C: locked 45 days, told 40 days ago, so its screen, which has something published, is held now (rule A).
    const orgC = await createOrg('Isolation C (held)', { licenceScreens: 1 });
    const carol = await signIn(t, orgC);
    const display = await createDisplay(carol, orgC, 'Held isolation display');
    // Something published: a screen with nothing published is never held (section 6.1).
    const theirPublication = (
      await publishImages(carol, display.id, [(await readyImage(t, carol)).id])
    ).publicationId;
    const player = await pairPlayer(t, carol, display.id);
    const lockedSince = new Date(t.ctx.now().getTime() - 45 * DAY);
    await asMigratorIn(orgC.orgId, async (migrator) => {
      await migrator.query(
        `UPDATE licence_grant
         SET starts_at = least(starts_at, $2::timestamptz - interval '30 days'), ends_at = $2
         WHERE org_id = $1 AND ends_at > $2`,
        [orgC.orgId, lockedSince],
      );
      await migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts, sent_at,
            recipients)
         VALUES ($1, 'ended', NULL, $2, $2, $2, 1, $3, 1)`,
        [orgC.orgId, lockedSince, new Date(t.ctx.now().getTime() - 40 * DAY)],
      );
    });
    // C's cover ended with a paid licence, and an open offer would buy it another month.
    const { offerId } = await offeredLicence(orgC);
    await asMigratorIn(orgC.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
            created_by, offer_id, stripe_invoice_id)
         VALUES ($1, $2, 'professional', 1, $3::timestamptz - interval '30 days', $3, 'payment',
                 $4, 'api-test', $5, $6)`,
        [
          orgC.orgId,
          fixtureLicenceNumber(),
          lockedSince,
          `api-test-${randomUUID()}`,
          offerId,
          stripeId('in_'),
        ],
      ),
    );
    const carolAddress = `carol-${randomUUID()}@example.com`;
    await licenceContact(orgC, carolAddress);
    await sentNotice(orgC.orgId, 'held', new Date(t.ctx.now().getTime() - 10 * DAY));
    const carolSession = await (await carol.fetch('/api/session')).text();
    expect(carolSession).toContain(carolAddress);
    expect(carolSession).not.toContain(bobAddress);
    expect((JSON.parse(carolSession) as { licence: unknown }).licence).toMatchObject({
      paidUntil: lockedSince.toISOString(),
      payInvoice: 'month',
      notices: [{ kind: 'held' }, { kind: 'ended' }],
    });
    expect(await (await bob.fetch('/api/session')).text()).not.toContain(carolAddress);
    const held = await fetch(`${t.url}/player/manifest`, { headers: player.headers });
    expect(held.status).toBe(200);
    const holdingId = ((await held.json()) as { manifest: { publicationId: string } }).manifest
      .publicationId;
    expect(holdingId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8/);
    // B's session, overview and list show nothing of the hold (read before B's reports below,
    // which change B's own summary).
    expect(await reads()).toEqual(bobBefore);

    // B's player names C's holding id, and then a version 8 id never issued: each is taken as a
    // holding id by its form and stored as none (section 6.5), with the same answer.
    const answerOf = async (response: Response): Promise<unknown> => {
      expect(response.status).toBe(200);
      const { accepted, ignoredReason, desiredPublicationId } = (await response.json()) as {
        accepted: boolean;
        ignoredReason: unknown;
        desiredPublicationId: string | null;
      };
      return { accepted, ignoredReason, desiredPublicationId };
    };
    const foreign = await sendHeartbeat(
      t,
      b.player,
      heartbeatBody(b.displayId, 3_000_000, { downloadedPublicationId: holdingId }),
    );
    const unknown = await sendHeartbeat(
      t,
      b.player,
      heartbeatBody(b.displayId, 3_000_001, { downloadedPublicationId: NEVER_ISSUED_HOLDING }),
    );
    const foreignAnswer = await answerOf(foreign);
    expect(foreignAnswer).toEqual({
      accepted: true,
      ignoredReason: null,
      desiredPublicationId: b.publicationId,
    });
    expect(await answerOf(unknown)).toEqual(foreignAnswer);
    // The same through the other two fields that name a publication.
    for (const [seq, fields] of [
      [
        3_000_002,
        (id: string) => ({
          staging: { publicationId: id, phase: 'downloading', assetsDone: 0, assetsTotal: 1 },
        }),
      ],
      [
        3_000_004,
        (id: string) => ({ activePublicationId: id, activeItemIndex: 0, playerState: 'playing' }),
      ],
    ] as const) {
      const theirs = await sendHeartbeat(
        t,
        b.player,
        heartbeatBody(b.displayId, seq, fields(holdingId)),
      );
      const none = await sendHeartbeat(
        t,
        b.player,
        heartbeatBody(b.displayId, seq + 1, fields(NEVER_ISSUED_HOLDING)),
      );
      expect(await answerOf(theirs)).toEqual(await answerOf(none));
    }
    // B's stored report names neither.
    const stored = JSON.stringify(await delivery(b.displayId));
    expect(stored).not.toContain(holdingId);
    expect(stored).not.toContain(NEVER_ISSUED_HOLDING);
    // C's publication, and an id never issued that is no version 8 id: the same 409, and
    // nothing stored.
    const deliveryBefore = await delivery(b.displayId);
    const theirs = await sendHeartbeat(
      t,
      b.player,
      heartbeatBody(b.displayId, 3_000_006, { downloadedPublicationId: theirPublication }),
    );
    const none = await sendHeartbeat(
      t,
      b.player,
      heartbeatBody(b.displayId, 3_000_007, { downloadedPublicationId: randomUUID() }),
    );
    expect(theirs.status).toBe(409);
    expect(await errorOf(theirs)).toEqual(await errorOf(none));
    // C's display id, and one never issued: the same 403, before any lookup.
    const theirDisplay = await sendHeartbeat(t, b.player, heartbeatBody(display.id, 3_000_010));
    const noDisplay = await sendHeartbeat(t, b.player, heartbeatBody(randomUUID(), 3_000_011));
    expect(theirDisplay.status).toBe(403);
    expect(await errorOf(theirDisplay)).toEqual(await errorOf(noDisplay));
    // And C's player naming B's publication is refused the same, held or not.
    const reverse = await sendHeartbeat(
      t,
      player,
      heartbeatBody(display.id, 3_000_020, { downloadedPublicationId: b.publicationId }),
    );
    const reverseNone = await sendHeartbeat(
      t,
      player,
      heartbeatBody(display.id, 3_000_021, { downloadedPublicationId: randomUUID() }),
    );
    expect(reverse.status).toBe(409);
    expect(await errorOf(reverse)).toEqual(await errorOf(reverseNone));
    // No state written for B by any of the refused reports.
    expect(await delivery(b.displayId)).toEqual(deliveryBefore);

    // B's manifest is its own: C's holding id as If-None-Match is no match, not a 304.
    const own = await fetch(`${t.url}/player/manifest`, {
      headers: { ...b.player.headers, 'if-none-match': `"${holdingId}"` },
    });
    expect(own.status).toBe(200);
    expect(
      ((await own.json()) as { manifest: { publicationId: string } }).manifest.publicationId,
    ).toBe(b.publicationId);

    // The portal: C's held screen is a screen never issued to B (404, same answer).
    const theirStatus = await bob.fetch(`/api/displays/${display.id}/status`);
    const noStatus = await bob.fetch(`/api/displays/${randomUUID()}/status`);
    expect(theirStatus.status).toBe(404);
    expect(await errorOf(theirStatus)).toEqual(await errorOf(noStatus));
    expect(bobBefore).toMatchObject({ holdFrom: null, held: false });
  });

  it('[B4] ignores organisation ids supplied in the request', async () => {
    const withQuery = await bob.fetch(`/api/displays?orgId=${orgA.orgId}`);
    const text = await withQuery.text();
    expect(text).not.toContain(a.displayId);
    const withHeader = await bob.fetch('/api/displays', { headers: { 'x-org-id': orgA.orgId } });
    expect(await withHeader.text()).not.toContain(a.displayId);
    const withBody = await bob.fetch('/api/playlists', {
      method: 'POST',
      json: { name: 'planted', orgId: orgA.orgId },
    });
    // Strict schemas: an unknown key is a validation error, not a hint.
    expect(withBody.status).toBe(400);
  });

  /**
   * D1 (adoption plan step 23): on every route the application registers, another organisation's
   * id gets exactly the answer of an id that was never issued, apart from the request id. Each
   * probe sends one id a route takes, in its path or its body, once as an object of organisation
   * A and once as a fresh UUID, both as organisation B, and names the answer both must be. A
   * route that takes no such id says why. A route without a case fails the test, so a new route
   * cannot skip the question.
   *
   * The operator probes run as B's Owner and again as B's Editor (TST-1 of the group C review), so
   * a role check made after a lookup that reads outside row-level security (a sec.* lookup) would
   * show as a different answer. A role check after a lookup under row-level security cannot show
   * here under any role: the foreign row is invisible, so both ids answer the lookup's 404. That a
   * role refusal comes before the lookup is held by lint (NO_API_403 and the ban on importing
   * ROLE_REFUSALS outside apps/api/src/auth/, in eslint.config.js), not by this test.
   *
   * The operator writes run a third time as B's Owner with B in try-out (licence spec section 8),
   * where the read-only rule answers an `active` write before any lookup.
   */
  it('[B4] answers another organisation’s id exactly like an id that was never issued, on every route (D1)', async () => {
    interface Ids {
      readonly siteId: string;
      readonly displayId: string;
      readonly mediaId: string;
      readonly documentId: string;
      readonly pageId: string;
      readonly playlistId: string;
      readonly publicationId: string;
      readonly folderId: string;
      readonly mediaTagId: string;
      readonly displayTagId: string;
      readonly appId: string;
      readonly directoryAppId: string;
      readonly webPageId: string;
      readonly scheduleId: string;
      readonly layoutId: string;
      readonly memberId: string;
      readonly inviteId: string;
      readonly recipientId: string;
      readonly emergencyId: string;
      readonly pairingId: string;
      readonly wayfindingMapId: string;
      readonly wayfindingVersionId: string;
      readonly wayfindingLinkId: string;
      readonly wayfindingClosureId: string;
      readonly wayfindingAppId: string;
    }
    // A 400 says only that something in the body was refused: the details it must carry prove the
    // refusal came from the reference lookup and not from a body that no longer parses.
    type Detail = Readonly<Record<string, string>>;
    type Details = readonly Detail[];
    // The message, where given, proves which lookup refused: a 404 of the caller's own object in
    // the path, gone or stale, would otherwise answer the same for both ids (SEC-4 of the group C
    // review).
    // `dropped` is the one answer here that is no error: POST /player/plays stores nothing of a
    // record whose publication is not the display's, counts it, and answers 200 (CMS-16).
    type Probe = readonly [
      AnsweredErrorCode | 'dropped',
      (x: Ids) => Promise<Response>,
      Details?,
      string?,
    ];
    type CrossOrgCase = { readonly none: string } | { readonly probes: readonly Probe[] };

    // A code A's operator claimed for a screen of A and no player has collected: the one kind of
    // pairing session that belongs to an organisation. B polls it with a polling token of its own.
    const pairingTarget = await createDisplay(alice, orgA, 'Isolation pairing target');
    const claimedByA = await newPairing(t);
    const claimed = await alice.fetch(`/api/displays/${pairingTarget.id}/claim`, {
      method: 'POST',
      json: { code: claimedByA.code },
    });
    expect(claimed.status).toBe(200);
    const bPolling = await newPairing(t);

    const foreign: Ids = {
      siteId: orgA.siteId,
      displayId: a.displayId,
      mediaId: a.mediaId,
      documentId: a.documentId,
      pageId: a.pageId,
      playlistId: a.playlistId,
      publicationId: a.publicationId,
      folderId: a.folderId,
      mediaTagId: a.mediaTagId,
      displayTagId: a.displayTagId,
      appId: a.appId,
      directoryAppId: a.directoryAppId,
      webPageId: a.webPageId,
      scheduleId: a.scheduleId,
      layoutId: a.layoutId,
      memberId: orgA.membershipId,
      inviteId: a.inviteId,
      recipientId: a.recipientId,
      emergencyId: a.emergencyId,
      pairingId: claimedByA.pairingId,
      wayfindingMapId: a.wayfindingMapId,
      wayfindingVersionId: a.wayfindingVersionId,
      wayfindingLinkId: a.wayfindingLinkId,
      wayfindingClosureId: a.wayfindingClosureId,
      wayfindingAppId: a.wayfindingAppId,
    };
    const unknown = Object.fromEntries(
      Object.keys(foreign).map((key) => [key, randomUUID()]),
    ) as unknown as Ids;

    // B's Owner, then B's Editor: see the passes below.
    let caller: Operator = bob;
    const as = (method: string, path: string, json?: unknown): Promise<Response> =>
      caller.fetch(path, {
        method,
        ...(json === undefined ? {} : { json }),
        ...(method === 'POST' &&
        (path === '/api/push' || path === '/api/emergency-messages' || path.endsWith('/publish'))
          ? { headers: { 'idempotency-key': randomUUID() } }
          : {}),
      });
    const notFound = (send: (x: Ids) => Promise<Response>, message?: string): Probe => [
      'not_found',
      send,
      undefined,
      message,
    ];
    const NOT_FOUND = (what: string): string => `${what} was not found.`;
    /**
     * The version a whole-document PUT names (D24): for A's document its real current version,
     * read by A, so B's save of it is answered 404 although the version would match; for an id
     * never issued a version nothing has. Both answers must still be the same 404.
     */
    const versionAsA = async (path: string): Promise<string> => {
      const read = await alice.fetch(path);
      if (read.status !== 200) return '2026-01-01T00:00:00.000Z';
      return ((await read.json()) as { updatedAt: string }).updatedAt;
    };
    const conflict = (send: (x: Ids) => Promise<Response>): Probe => [
      'conflict',
      send,
      undefined,
      'The report names a publication that was not published to this display.',
    ];
    const invalid = (details: Details, send: (x: Ids) => Promise<Response>): Probe => [
      'validation_failed',
      send,
      details,
    ];
    // The schedule and layout routes name the field whose playlist they did not find.
    const PLAYLIST_NOT_FOUND = (path: string): Detail => ({
      path,
      message: 'The playlist was not found.',
    });
    // And the schedule routes the event whose layout they did not find (CMS-203).
    const LAYOUT_NOT_FOUND = (path: string): Detail => ({
      path,
      message: 'The layout was not found.',
    });
    // A web page's fallback image that is not a ready image of the caller's library (CMS-18).
    const FALLBACK_REFUSED: Details = [
      { path: 'fallbackMediaId', message: 'Choose a ready image from your library.' },
    ];
    // A Wayfinding app's map or link that is not a fit one of the caller's (CMS-117).
    const MAP_REFUSED: Details = [
      { path: 'mapId', message: 'Choose one of your maps that is published.' },
    ];
    const LINK_REFUSED: Details = [
      { path: 'linkId', message: 'Choose a link of this map that is not revoked.' },
    ];
    const probes = (...list: Probe[]): CrossOrgCase => ({ probes: list });
    const none = (reason: string): CrossOrgCase => ({ none: reason });
    const REPORT = '/api/reports/playback';
    const RANGE = 'from=2026-11-01&to=2026-11-07';
    const LIST = 'reads or adds to the caller’s own organisation and names no object';
    const NO_ORG = 'answers the same for everyone and names no object';
    const player = b.player;

    const cases: Readonly<Record<string, CrossOrgCase>> = {
      'GET /api/sites': none(LIST),
      'GET /api/displays': none(LIST),
      'POST /api/displays': probes(
        notFound(
          (x) =>
            as('POST', '/api/displays', {
              siteId: x.siteId,
              name: 'planted',
              canvas: { width: 640, height: 360 },
            }),
          NOT_FOUND('The site'),
        ),
      ),
      'GET /api/displays/status': none(LIST),
      'GET /api/displays/:id': probes(notFound((x) => as('GET', `/api/displays/${x.displayId}`))),
      'PATCH /api/displays/:id': probes(
        notFound((x) => as('PATCH', `/api/displays/${x.displayId}`, { name: 'taken' })),
        notFound(
          (x) => as('PATCH', `/api/displays/${b.displayId}`, { assignedPlaylistId: x.playlistId }),
          NOT_FOUND('The playlist'),
        ),
        notFound(
          (x) => as('PATCH', `/api/displays/${b.displayId}`, { assignedScheduleId: x.scheduleId }),
          NOT_FOUND('The schedule'),
        ),
        notFound(
          (x) => as('PATCH', `/api/displays/${b.displayId}`, { assignedLayoutId: x.layoutId }),
          NOT_FOUND('The layout'),
        ),
        notFound(
          (x) => as('PATCH', `/api/displays/${b.displayId}`, { tagIds: [x.displayTagId] }),
          NOT_FOUND('The tag'),
        ),
      ),
      'DELETE /api/displays/:id': probes(
        notFound((x) => as('DELETE', `/api/displays/${x.displayId}`), NOT_FOUND('The screen')),
      ),
      // A fresh code each time, so the display is what decides the answer.
      'POST /api/displays/:id/claim': probes(
        notFound(async (x) =>
          as('POST', `/api/displays/${x.displayId}/claim`, { code: (await newPairing(t)).code }),
        ),
      ),
      'POST /api/displays/:id/revoke-player': probes(
        notFound((x) => as('POST', `/api/displays/${x.displayId}/revoke-player`)),
      ),
      'PATCH /api/displays/:id/sound': probes(
        notFound((x) =>
          as('PATCH', `/api/displays/${x.displayId}/sound`, { muted: false, volume: 100 }),
        ),
      ),
      'POST /api/displays/:id/mute': probes(
        notFound((x) => as('POST', `/api/displays/${x.displayId}/mute`)),
      ),
      'GET /api/displays/:id/status': probes(
        notFound((x) => as('GET', `/api/displays/${x.displayId}/status`)),
      ),

      'GET /api/media': none(LIST),
      'POST /api/media': none('an upload carries a file and names no object'),
      // A page id (CMS-17) is never a library item, in its own organisation or another's.
      'GET /api/media/:id': probes(
        notFound((x) => as('GET', `/api/media/${x.mediaId}`)),
        notFound((x) => as('GET', `/api/media/${x.documentId}`)),
        notFound((x) => as('GET', `/api/media/${x.pageId}`)),
      ),
      'PATCH /api/media/:id': probes(
        notFound((x) => as('PATCH', `/api/media/${x.mediaId}`, { name: 'taken' })),
        notFound((x) => as('PATCH', `/api/media/${x.documentId}`, { name: 'taken' })),
        notFound((x) => as('PATCH', `/api/media/${x.pageId}`, { tagIds: [b.mediaTagId] })),
        notFound(
          (x) => as('PATCH', `/api/media/${b.mediaId}`, { folderId: x.folderId }),
          NOT_FOUND('The folder'),
        ),
        notFound(
          (x) => as('PATCH', `/api/media/${b.mediaId}`, { tagIds: [x.mediaTagId] }),
          NOT_FOUND('The tag'),
        ),
      ),
      'DELETE /api/media/:id': probes(
        notFound((x) => as('DELETE', `/api/media/${x.mediaId}`)),
        notFound((x) => as('DELETE', `/api/media/${x.documentId}`)),
        notFound((x) => as('DELETE', `/api/media/${x.pageId}`)),
      ),
      'GET /api/media/:id/preview': probes(
        notFound((x) => as('GET', `/api/media/${x.mediaId}/preview`)),
        notFound((x) => as('GET', `/api/media/${x.documentId}/preview`)),
        notFound((x) => as('GET', `/api/media/${x.pageId}/preview`)),
      ),
      'GET /api/media/:id/thumbnail': probes(
        notFound((x) => as('GET', `/api/media/${x.mediaId}/thumbnail`)),
        notFound((x) => as('GET', `/api/media/${x.pageId}/thumbnail`)),
      ),
      'GET /api/media/:id/usage': probes(
        notFound((x) => as('GET', `/api/media/${x.mediaId}/usage`)),
        notFound((x) => as('GET', `/api/media/${x.documentId}/usage`)),
        notFound((x) => as('GET', `/api/media/${x.pageId}/usage`)),
      ),
      // Read through the document (CMS-17 section 3.3): A's document, A's page row's own id
      // and an id never issued answer alike.
      'GET /api/media/:id/pages/:n': probes(
        notFound((x) => as('GET', `/api/media/${x.documentId}/pages/1`), NOT_FOUND('The page')),
        notFound((x) => as('GET', `/api/media/${x.pageId}/pages/1`), NOT_FOUND('The page')),
      ),
      'GET /api/media/:id/pages/:n/thumbnail': probes(
        notFound(
          (x) => as('GET', `/api/media/${x.documentId}/pages/1/thumbnail`),
          NOT_FOUND('The page'),
        ),
        notFound(
          (x) => as('GET', `/api/media/${x.pageId}/pages/1/thumbnail`),
          NOT_FOUND('The page'),
        ),
      ),

      'GET /api/apps': none(LIST),
      'POST /api/apps': none('app content names no object (packages/contracts/src/app.ts)'),
      'GET /api/apps/:id': probes(
        notFound((x) => as('GET', `/api/apps/${x.appId}`)),
        notFound((x) => as('GET', `/api/apps/${x.directoryAppId}`)),
        // A web page (CMS-18) is no app to this route.
        notFound((x) => as('GET', `/api/apps/${x.webPageId}`), NOT_FOUND('The app')),
      ),
      'PATCH /api/apps/:id': probes(
        notFound((x) => as('PATCH', `/api/apps/${x.appId}`, { name: 'taken' })),
        notFound((x) => as('PATCH', `/api/apps/${x.directoryAppId}`, { name: 'taken' })),
      ),
      'DELETE /api/apps/:id': probes(
        notFound((x) => as('DELETE', `/api/apps/${x.appId}`)),
        notFound((x) => as('DELETE', `/api/apps/${x.directoryAppId}`)),
      ),

      // Web pages (CMS-18): the row in the path, and the fallback image a body names. The
      // fallback's refusal is one sentence for another organisation's image and an id never
      // issued. A web page is also no app to the Apps routes, and an app no web page here.
      'GET /api/web-pages': none(LIST),
      'POST /api/web-pages': probes(
        invalid(FALLBACK_REFUSED, (x) =>
          as('POST', '/api/web-pages', {
            name: 'mine',
            url: 'https://boards.customer-site.com/mine',
            pageWidthPx: 1920,
            fallbackMediaId: x.mediaId,
          }),
        ),
        // A document's page is not a library item: refused like the rest.
        invalid(FALLBACK_REFUSED, (x) =>
          as('POST', '/api/web-pages', {
            name: 'mine',
            url: 'https://boards.customer-site.com/mine',
            pageWidthPx: 1920,
            fallbackMediaId: x.pageId,
          }),
        ),
      ),
      'GET /api/web-pages/:id': probes(
        notFound((x) => as('GET', `/api/web-pages/${x.webPageId}`), NOT_FOUND('The web page')),
        notFound((x) => as('GET', `/api/web-pages/${x.appId}`), NOT_FOUND('The web page')),
      ),
      'PATCH /api/web-pages/:id': probes(
        notFound(
          (x) => as('PATCH', `/api/web-pages/${x.webPageId}`, { name: 'taken' }),
          NOT_FOUND('The web page'),
        ),
        notFound(
          (x) =>
            as('PATCH', `/api/web-pages/${x.webPageId}`, {
              url: 'https://taken.customer-site.com/',
              fallbackMediaId: null,
            }),
          NOT_FOUND('The web page'),
        ),
        invalid(FALLBACK_REFUSED, (x) =>
          as('PATCH', `/api/web-pages/${b.webPageId}`, { fallbackMediaId: x.mediaId }),
        ),
        invalid(FALLBACK_REFUSED, (x) =>
          as('PATCH', `/api/web-pages/${b.webPageId}`, { fallbackMediaId: x.pageId }),
        ),
      ),
      'DELETE /api/web-pages/:id': probes(
        notFound((x) => as('DELETE', `/api/web-pages/${x.webPageId}`), NOT_FOUND('The web page')),
        notFound((x) => as('DELETE', `/api/web-pages/${x.appId}`), NOT_FOUND('The web page')),
      ),

      // Wayfinding maps (CMS-116): every id a route takes, in its path or its body.
      'GET /api/wayfinding/maps': none(LIST),
      'POST /api/wayfinding/maps': probes(
        notFound(
          (x) =>
            as('POST', '/api/wayfinding/maps', {
              name: 'planted',
              publicTitle: 'Planted',
              siteId: x.siteId,
            }),
          NOT_FOUND('The site'),
        ),
      ),
      'GET /api/wayfinding/maps/:id': probes(
        notFound(
          (x) => as('GET', `/api/wayfinding/maps/${x.wayfindingMapId}`),
          NOT_FOUND('The map'),
        ),
      ),
      'PATCH /api/wayfinding/maps/:id': probes(
        notFound(
          (x) => as('PATCH', `/api/wayfinding/maps/${x.wayfindingMapId}`, { name: 'taken' }),
          NOT_FOUND('The map'),
        ),
        notFound(
          (x) => as('PATCH', `/api/wayfinding/maps/${b.wayfindingMapId}`, { siteId: x.siteId }),
          NOT_FOUND('The site'),
        ),
      ),
      'DELETE /api/wayfinding/maps/:id': probes(
        notFound(
          (x) => as('DELETE', `/api/wayfinding/maps/${x.wayfindingMapId}`),
          NOT_FOUND('The map'),
        ),
      ),
      'GET /api/wayfinding/maps/:id/versions': probes(
        notFound(
          (x) => as('GET', `/api/wayfinding/maps/${x.wayfindingMapId}/versions`),
          NOT_FOUND('The map'),
        ),
      ),
      'POST /api/wayfinding/maps/:id/versions': probes(
        notFound(
          (x) =>
            as('POST', `/api/wayfinding/maps/${x.wayfindingMapId}/versions`, wayfindingTestMap()),
          NOT_FOUND('The map'),
        ),
      ),
      'GET /api/wayfinding/maps/:id/versions/:versionId/document': probes(
        notFound(
          (x) =>
            as(
              'GET',
              `/api/wayfinding/maps/${x.wayfindingMapId}/versions/${x.wayfindingVersionId}/document`,
            ),
          NOT_FOUND('The map'),
        ),
        // A version of A's under B's own map: looked up under B's map, never A's.
        notFound(
          (x) =>
            as(
              'GET',
              `/api/wayfinding/maps/${b.wayfindingMapId}/versions/${x.wayfindingVersionId}/document`,
            ),
          NOT_FOUND('The map version'),
        ),
      ),
      'POST /api/wayfinding/maps/:id/publish': probes(
        notFound(
          (x) =>
            as('POST', `/api/wayfinding/maps/${x.wayfindingMapId}/publish`, {
              versionId: x.wayfindingVersionId,
              replacesVersionId: x.wayfindingVersionId,
              confirmation: 'public_and_safe_1',
            }),
          NOT_FOUND('The map'),
        ),
        // A version of A's on B's own map: the version is looked up under B's map, never A's.
        notFound(
          (x) =>
            as('POST', `/api/wayfinding/maps/${b.wayfindingMapId}/publish`, {
              versionId: x.wayfindingVersionId,
              replacesVersionId: b.wayfindingVersionId,
              confirmation: 'public_and_safe_1',
            }),
          NOT_FOUND('The map version'),
        ),
      ),
      'POST /api/wayfinding/maps/:id/withdraw': probes(
        notFound(
          (x) =>
            as('POST', `/api/wayfinding/maps/${x.wayfindingMapId}/withdraw`, {
              versionId: x.wayfindingVersionId,
            }),
          NOT_FOUND('The map'),
        ),
        // A version of A's named on B's own map: compared with what B's map shows, never looked
        // up, so it is stale exactly as a version never issued is (wayfinding step 2.7).
        [
          'stale',
          (x) =>
            as('POST', `/api/wayfinding/maps/${b.wayfindingMapId}/withdraw`, {
              versionId: x.wayfindingVersionId,
            }),
          undefined,
          'The version named is not the one published now. Load the map again and check what visitors see now.',
        ],
      ),
      'GET /api/wayfinding/maps/:id/links': probes(
        notFound(
          (x) => as('GET', `/api/wayfinding/maps/${x.wayfindingMapId}/links`),
          NOT_FOUND('The map'),
        ),
      ),
      'GET /api/wayfinding/maps/:id/link-opens': probes(
        notFound(
          (x) =>
            as(
              'GET',
              `/api/wayfinding/maps/${x.wayfindingMapId}/link-opens?from=2026-12-01&to=2026-12-31`,
            ),
          NOT_FOUND('The map'),
        ),
      ),
      'GET /api/wayfinding/maps/:id/link-opens/export': probes(
        notFound(
          (x) =>
            as(
              'GET',
              `/api/wayfinding/maps/${x.wayfindingMapId}/link-opens/export?from=2026-12-01&to=2026-12-31`,
            ),
          NOT_FOUND('The map'),
        ),
      ),
      'GET /api/wayfinding/maps/:id/screens': probes(
        notFound(
          (x) => as('GET', `/api/wayfinding/maps/${x.wayfindingMapId}/screens`),
          NOT_FOUND('The map'),
        ),
      ),
      'POST /api/wayfinding/maps/:id/links': probes(
        notFound(
          (x) =>
            as('POST', `/api/wayfinding/maps/${x.wayfindingMapId}/links`, {
              label: 'planted',
              startRef: null,
            }),
          NOT_FOUND('The map'),
        ),
      ),
      'POST /api/wayfinding/links/:id/revoke': probes(
        notFound(
          (x) => as('POST', `/api/wayfinding/links/${x.wayfindingLinkId}/revoke`),
          NOT_FOUND('The link'),
        ),
      ),
      'GET /api/wayfinding/maps/:id/closures': probes(
        notFound(
          (x) => as('GET', `/api/wayfinding/maps/${x.wayfindingMapId}/closures`),
          NOT_FOUND('The map'),
        ),
      ),
      'POST /api/wayfinding/maps/:id/closures': probes(
        notFound(
          (x) =>
            as(
              'POST',
              `/api/wayfinding/maps/${x.wayfindingMapId}/closures`,
              wayfindingClosureBody(x.wayfindingVersionId),
            ),
          NOT_FOUND('The map'),
        ),
        // On B's own map, a version of A's is compared with the published one and never looked
        // up, so it is stale exactly as a version never issued is.
        [
          'stale',
          (x) =>
            as(
              'POST',
              `/api/wayfinding/maps/${b.wayfindingMapId}/closures`,
              wayfindingClosureBody(x.wayfindingVersionId),
            ),
          undefined,
          'The map or its closures changed after this page was loaded. Load the map again and check what is closed.',
        ],
      ),
      'POST /api/wayfinding/closures/:id/clear': probes(
        notFound(
          (x) => as('POST', `/api/wayfinding/closures/${x.wayfindingClosureId}/clear`),
          NOT_FOUND('The closure'),
        ),
      ),

      // Wayfinding apps (CMS-117): the row in the path, and the map and link a body names. A
      // built-in app or a web page is no Wayfinding app here.
      'GET /api/wayfinding/apps': none(LIST),
      'POST /api/wayfinding/apps': probes(
        invalid(MAP_REFUSED, (x) =>
          as('POST', '/api/wayfinding/apps', {
            name: 'mine',
            mapId: x.wayfindingMapId,
            hereRef: 'entry',
            facingDegrees: 0,
            categories: [],
            linkId: null,
          }),
        ),
        invalid(LINK_REFUSED, (x) =>
          as('POST', '/api/wayfinding/apps', {
            name: 'mine',
            mapId: b.wayfindingMapId,
            hereRef: 'entry',
            facingDegrees: 0,
            categories: [],
            linkId: x.wayfindingLinkId,
          }),
        ),
      ),
      'GET /api/wayfinding/apps/:id': probes(
        notFound(
          (x) => as('GET', `/api/wayfinding/apps/${x.wayfindingAppId}`),
          NOT_FOUND('The Wayfinding app'),
        ),
        notFound(
          (x) => as('GET', `/api/wayfinding/apps/${x.appId}`),
          NOT_FOUND('The Wayfinding app'),
        ),
        notFound(
          (x) => as('GET', `/api/wayfinding/apps/${x.webPageId}`),
          NOT_FOUND('The Wayfinding app'),
        ),
      ),
      'PATCH /api/wayfinding/apps/:id': probes(
        notFound(
          (x) => as('PATCH', `/api/wayfinding/apps/${x.wayfindingAppId}`, { name: 'taken' }),
          NOT_FOUND('The Wayfinding app'),
        ),
        notFound(
          (x) => as('PATCH', `/api/wayfinding/apps/${x.appId}`, { name: 'taken' }),
          NOT_FOUND('The Wayfinding app'),
        ),
        notFound(
          (x) => as('PATCH', `/api/wayfinding/apps/${x.webPageId}`, { name: 'taken' }),
          NOT_FOUND('The Wayfinding app'),
        ),
        invalid(MAP_REFUSED, (x) =>
          as('PATCH', `/api/wayfinding/apps/${b.wayfindingAppId}`, {
            mapId: x.wayfindingMapId,
            linkId: null,
          }),
        ),
        invalid(LINK_REFUSED, (x) =>
          as('PATCH', `/api/wayfinding/apps/${b.wayfindingAppId}`, {
            linkId: x.wayfindingLinkId,
          }),
        ),
      ),
      'DELETE /api/wayfinding/apps/:id': probes(
        notFound(
          (x) => as('DELETE', `/api/wayfinding/apps/${x.wayfindingAppId}`),
          NOT_FOUND('The Wayfinding app'),
        ),
        notFound(
          (x) => as('DELETE', `/api/wayfinding/apps/${x.appId}`),
          NOT_FOUND('The Wayfinding app'),
        ),
        notFound(
          (x) => as('DELETE', `/api/wayfinding/apps/${x.webPageId}`),
          NOT_FOUND('The Wayfinding app'),
        ),
      ),

      'GET /api/schedules': none(LIST),
      'POST /api/schedules': probes(
        invalid([PLAYLIST_NOT_FOUND('defaultPlaylistId')], (x) =>
          as('POST', '/api/schedules', {
            name: 'mine',
            defaultPlaylistId: x.playlistId,
            events: [],
          }),
        ),
        invalid([PLAYLIST_NOT_FOUND('events.0.playlistId')], (x) =>
          as('POST', '/api/schedules', {
            name: 'mine',
            defaultPlaylistId: b.playlistId,
            events: [scheduleEvent(x.playlistId)],
          }),
        ),
        invalid([LAYOUT_NOT_FOUND('events.0.layoutId')], (x) =>
          as('POST', '/api/schedules', {
            name: 'mine',
            defaultPlaylistId: b.playlistId,
            events: [layoutEvent(x.layoutId)],
          }),
        ),
      ),
      'GET /api/schedules/:id': probes(
        notFound((x) => as('GET', `/api/schedules/${x.scheduleId}`)),
      ),
      'PUT /api/schedules/:id': probes(
        notFound(async (x) =>
          as('PUT', `/api/schedules/${x.scheduleId}`, {
            name: 'taken',
            defaultPlaylistId: b.playlistId,
            events: [],
            expectedUpdatedAt: await versionAsA(`/api/schedules/${x.scheduleId}`),
          }),
        ),
        invalid([PLAYLIST_NOT_FOUND('defaultPlaylistId')], async (x) =>
          as('PUT', `/api/schedules/${b.scheduleId}`, {
            name: 'mine',
            defaultPlaylistId: x.playlistId,
            events: [],
            expectedUpdatedAt: await versionOf(caller, `/api/schedules/${b.scheduleId}`),
          }),
        ),
        invalid([PLAYLIST_NOT_FOUND('events.0.playlistId')], async (x) =>
          as('PUT', `/api/schedules/${b.scheduleId}`, {
            name: 'mine',
            defaultPlaylistId: b.playlistId,
            events: [scheduleEvent(x.playlistId)],
            expectedUpdatedAt: await versionOf(caller, `/api/schedules/${b.scheduleId}`),
          }),
        ),
        invalid([LAYOUT_NOT_FOUND('events.0.layoutId')], async (x) =>
          as('PUT', `/api/schedules/${b.scheduleId}`, {
            name: 'mine',
            defaultPlaylistId: b.playlistId,
            events: [layoutEvent(x.layoutId)],
            expectedUpdatedAt: await versionOf(caller, `/api/schedules/${b.scheduleId}`),
          }),
        ),
      ),
      'DELETE /api/schedules/:id': probes(
        notFound((x) => as('DELETE', `/api/schedules/${x.scheduleId}`)),
      ),

      'GET /api/layouts': none(LIST),
      'POST /api/layouts': probes(
        invalid([PLAYLIST_NOT_FOUND('zones.0.playlistId')], (x) =>
          as('POST', '/api/layouts', {
            name: 'mine',
            zones: layoutZones(x.playlistId, b.playlistId),
          }),
        ),
        invalid([PLAYLIST_NOT_FOUND('zones.1.playlistId')], (x) =>
          as('POST', '/api/layouts', {
            name: 'mine',
            zones: layoutZones(b.playlistId, x.playlistId),
          }),
        ),
      ),
      'GET /api/layouts/:id': probes(notFound((x) => as('GET', `/api/layouts/${x.layoutId}`))),
      'PUT /api/layouts/:id': probes(
        notFound(async (x) =>
          as('PUT', `/api/layouts/${x.layoutId}`, {
            name: 'taken',
            zones: layoutZones(b.playlistId, b.playlistId),
            expectedUpdatedAt: await versionAsA(`/api/layouts/${x.layoutId}`),
          }),
        ),
        invalid([PLAYLIST_NOT_FOUND('zones.0.playlistId')], async (x) =>
          as('PUT', `/api/layouts/${b.layoutId}`, {
            name: 'mine',
            zones: layoutZones(x.playlistId, b.playlistId),
            expectedUpdatedAt: await versionOf(caller, `/api/layouts/${b.layoutId}`),
          }),
        ),
        invalid([PLAYLIST_NOT_FOUND('zones.1.playlistId')], async (x) =>
          as('PUT', `/api/layouts/${b.layoutId}`, {
            name: 'mine',
            zones: layoutZones(b.playlistId, x.playlistId),
            expectedUpdatedAt: await versionOf(caller, `/api/layouts/${b.layoutId}`),
          }),
        ),
      ),
      'DELETE /api/layouts/:id': probes(
        notFound((x) => as('DELETE', `/api/layouts/${x.layoutId}`)),
      ),

      'GET /api/tags': none(LIST),
      'POST /api/tags': none(LIST),
      'PATCH /api/tags/:id': probes(
        notFound((x) => as('PATCH', `/api/tags/${x.mediaTagId}`, { name: 'taken' })),
        notFound((x) => as('PATCH', `/api/tags/${x.displayTagId}`, { name: 'taken' })),
      ),
      'DELETE /api/tags/:id': probes(
        notFound((x) => as('DELETE', `/api/tags/${x.mediaTagId}`)),
        notFound((x) => as('DELETE', `/api/tags/${x.displayTagId}`)),
      ),

      'GET /api/folders': none(LIST),
      'POST /api/folders': none(LIST),
      'PATCH /api/folders/:id': probes(
        notFound((x) => as('PATCH', `/api/folders/${x.folderId}`, { name: 'taken' })),
      ),
      'DELETE /api/folders/:id': probes(
        notFound((x) => as('DELETE', `/api/folders/${x.folderId}`)),
      ),

      'GET /api/playlists': none(LIST),
      'POST /api/playlists': none(LIST),
      'GET /api/playlists/:id': probes(
        notFound((x) => as('GET', `/api/playlists/${x.playlistId}`)),
      ),
      'PUT /api/playlists/:id': probes(
        notFound(async (x) =>
          as('PUT', `/api/playlists/${x.playlistId}`, {
            name: 'taken',
            items: [],
            expectedUpdatedAt: await versionAsA(`/api/playlists/${x.playlistId}`),
          }),
        ),
        invalid([{ path: 'items[0]', code: 'media_missing' }], async (x) =>
          as('PUT', `/api/playlists/${b.playlistId}`, {
            name: 'mine',
            items: [{ mediaId: x.mediaId, durationMs: 5000, fit: null }],
            expectedUpdatedAt: await versionOf(caller, `/api/playlists/${b.playlistId}`),
          }),
        ),
        invalid([{ path: 'items[0]', code: 'app_missing' }], async (x) =>
          as('PUT', `/api/playlists/${b.playlistId}`, {
            name: 'mine',
            items: [{ appId: x.appId, durationMs: 5000 }],
            expectedUpdatedAt: await versionOf(caller, `/api/playlists/${b.playlistId}`),
          }),
        ),
        // A web page (CMS-18) is named as an app item: another organisation's is as missing.
        invalid([{ path: 'items[0]', code: 'app_missing' }], async (x) =>
          as('PUT', `/api/playlists/${b.playlistId}`, {
            name: 'mine',
            items: [{ appId: x.webPageId, durationMs: 60000 }],
            expectedUpdatedAt: await versionOf(caller, `/api/playlists/${b.playlistId}`),
          }),
        ),
        // A document item (CMS-17 step 5): the document, and its page's own row.
        invalid([{ path: 'items[0]', code: 'media_missing' }], async (x) =>
          as('PUT', `/api/playlists/${b.playlistId}`, {
            name: 'mine',
            items: [
              {
                documentId: x.documentId,
                pageDurationMs: 5000,
                fit: 'contain',
                pageExceptions: [],
              },
            ],
            expectedUpdatedAt: await versionOf(caller, `/api/playlists/${b.playlistId}`),
          }),
        ),
        invalid([{ path: 'items[0]', code: 'media_missing' }], async (x) =>
          as('PUT', `/api/playlists/${b.playlistId}`, {
            name: 'mine',
            items: [
              { documentId: x.pageId, pageDurationMs: 5000, fit: 'contain', pageExceptions: [] },
            ],
            expectedUpdatedAt: await versionOf(caller, `/api/playlists/${b.playlistId}`),
          }),
        ),
      ),
      'DELETE /api/playlists/:id': probes(
        notFound((x) => as('DELETE', `/api/playlists/${x.playlistId}`)),
      ),
      'POST /api/playlists/:id/duplicate': probes(
        notFound((x) => as('POST', `/api/playlists/${x.playlistId}/duplicate`)),
      ),
      // The screen is looked up before the playlist (routes/playlists.ts), so the first probe's
      // message also proves B's own screen was found.
      'POST /api/playlists/:id/publish': probes(
        notFound(
          (x) => as('POST', `/api/playlists/${x.playlistId}/publish`, { displayId: b.displayId }),
          NOT_FOUND('The playlist'),
        ),
        notFound(
          (x) => as('POST', `/api/playlists/${b.playlistId}/publish`, { displayId: x.displayId }),
          NOT_FOUND('The screen'),
        ),
      ),

      'GET /api/push': none(LIST),
      'POST /api/push': probes(
        notFound(
          (x) => as('POST', '/api/push', { displayIds: [x.displayId] }),
          NOT_FOUND('The screen'),
        ),
        notFound(
          (x) => as('POST', '/api/push', { displayIds: [b.displayId, x.displayId] }),
          NOT_FOUND('The screen'),
        ),
      ),
      'GET /api/overview': none(LIST),
      'GET /api/audit': none('its filters are a category, a result and a page; no object'),

      'GET /api/members': none(LIST),
      'GET /api/members/names': none(LIST),
      'PATCH /api/members/:id': probes(
        notFound((x) => as('PATCH', `/api/members/${x.memberId}`, { displayName: 'Taken' })),
        notFound((x) => as('PATCH', `/api/members/${x.memberId}`, { role: 'viewer' })),
      ),
      'POST /api/members/:id/remove': probes(
        notFound((x) => as('POST', `/api/members/${x.memberId}/remove`)),
      ),
      'POST /api/members/:id/sign-out': probes(
        notFound((x) => as('POST', `/api/members/${x.memberId}/sign-out`)),
      ),
      'GET /api/invites': none(LIST),
      'POST /api/invites': none('an invite names a person by e-mail address, not an object'),
      'POST /api/invites/:id/cancel': probes(
        notFound((x) => as('POST', `/api/invites/${x.inviteId}/cancel`)),
      ),
      'GET /api/alert-recipients': none(LIST),
      'POST /api/alert-recipients': none(LIST),
      'DELETE /api/alert-recipients/:id': probes(
        notFound((x) => as('DELETE', `/api/alert-recipients/${x.recipientId}`)),
      ),
      'GET /api/emergency-messages': none(LIST),
      // A new key each time, so the screen is what decides the answer; nothing is sent.
      'POST /api/emergency-messages': probes(
        notFound(
          (x) => as('POST', '/api/emergency-messages', emergencyFor([x.displayId])),
          NOT_FOUND('The screen'),
        ),
        notFound(
          (x) => as('POST', '/api/emergency-messages', emergencyFor([b.displayId, x.displayId])),
          NOT_FOUND('The screen'),
        ),
      ),
      'GET /api/emergency-messages/:id': probes(
        notFound(
          (x) => as('GET', `/api/emergency-messages/${x.emergencyId}`),
          NOT_FOUND('The emergency message'),
        ),
      ),
      'POST /api/emergency-messages/:id/clear': probes(
        notFound(
          (x) => as('POST', `/api/emergency-messages/${x.emergencyId}/clear`),
          NOT_FOUND('The emergency message'),
        ),
      ),
      // The playback report (CMS-16): every screen it names is looked up under row-level
      // security, alone or beside one of B's own. An item id is a filter that matches nothing,
      // the same for every id (apps/api/test/playback-report.integration.test.ts).
      'GET /api/reports/playback': probes(
        notFound(
          (x) => as('GET', `${REPORT}?${RANGE}&displayId=${x.displayId}`),
          NOT_FOUND('The screen'),
        ),
        notFound(
          (x) => as('GET', `${REPORT}?${RANGE}&displayId=${b.displayId}&displayId=${x.displayId}`),
          NOT_FOUND('The screen'),
        ),
      ),
      'GET /api/reports/playback/export': probes(
        notFound(
          (x) => as('GET', `${REPORT}/export?kind=summary&${RANGE}&displayId=${x.displayId}`),
          NOT_FOUND('The screen'),
        ),
        notFound(
          (x) => as('GET', `${REPORT}/export?kind=detail&${RANGE}&displayId=${x.displayId}`),
          NOT_FOUND('The screen'),
        ),
      ),

      'GET /healthz': none(NO_ORG),
      'GET /readyz': none(NO_ORG),
      'GET /api/auth/login': none(NO_ORG),
      'GET /api/auth/callback': none('a login state and a provider code, not an object'),
      'GET /api/session': none('the caller’s own session'),
      'POST /api/auth/logout': none('the caller’s own session'),
      'POST /api/alert-recipients/confirm': none('a confirmation token, not an id'),
      'POST /api/licence-contacts/confirm': none('a confirmation token, not an id'),
      // The organisation is the one whose Stripe customer the invoice has. An invoice of A that
      // names an offer of B is in stripe-webhook.test.ts: "for another organisation's offer reads
      // as one for an offer that was never issued".
      'POST /api/billing/stripe-webhook': none("the id of an invoice of Stripe's, not one of ours"),
      // The token names the organisation, as a device credential does; what an open in one
      // organisation can return of another is in map-open.test.ts (wayfinding step 2.3).
      'POST /map/v1/open': none('the token of a public map link, not an id'),

      'POST /player/pairing': none(NO_ORG),
      'GET /player/pairing/:id': probes(
        notFound((x) =>
          fetch(`${t.url}/player/pairing/${x.pairingId}`, {
            headers: { authorization: `Bearer ${bPolling.pollingToken}` },
          }),
        ),
      ),
      'DELETE /player/registration': none('the device credential names the registration'),
      'GET /player/manifest': none('the device credential names the display'),
      'GET /player/update': none('the device credential names the display'),
      // What each of two organisations' screens is told is in
      // apps/api/test/player-closures.integration.test.ts.
      'GET /player/closures': none('the device credential names the display'),
      // The one id a batch names is the publication of each record. A's publication and one
      // never issued both answer 200 with the record dropped and counted: the route never
      // refuses a record, because a player keeps a batch that is not answered 200.
      'POST /player/plays': probes(['dropped', (x) => sendPlayRecord(t, player, x.publicationId)]),
      'POST /player/media-urls': probes(
        notFound(
          (x) => requestMediaUrls(t, player, x.publicationId, [b.mediaId]),
          'That publication is not the current publication of this display. Fetch the manifest again.',
        ),
        // Only B's current publication gets this far: a stale one answers the message above.
        notFound(
          (x) => requestMediaUrls(t, player, b.publicationId, [x.mediaId]),
          'An asset is not part of that publication.',
        ),
      ),
      'GET /player/media/:assetId': probes(
        // A valid address of B's player with the asset swapped: the signature no longer holds.
        [
          'url_signature_invalid',
          async (x) => {
            const issued = (await (
              await requestMediaUrls(t, player, b.publicationId, [b.mediaId])
            ).json()) as { urls: { url: string }[] };
            const url = new URL(issued.urls[0]?.url ?? '');
            return fetch(`${t.url}${url.pathname.replace(b.mediaId, x.mediaId)}${url.search}`);
          },
        ],
        // Signed by the server (which only signs the current publication's assets, so no client
        // can make these): the lookup behind the signature still finds nothing of A's.
        // The `reg` claim is not probed: like the device token it stands for, it is the
        // credential that names the organisation, not an object asked for under one. A's live
        // registration makes the request A's (so B's publication then answers 404), and one never
        // issued answers 401 device_revoked (docs/player-protocol-v1.md section 6, check 3). Only
        // a holder of the signing secret can put either in a URL.
        notFound(
          (x) =>
            fetch(
              signedMediaUrl(t, {
                registrationId: player.registrationId,
                publicationId: b.publicationId,
                assetId: x.mediaId,
              }),
            ),
          NOT_FOUND('The media file'),
        ),
        notFound(
          (x) =>
            fetch(
              signedMediaUrl(t, {
                registrationId: player.registrationId,
                publicationId: x.publicationId,
                assetId: b.mediaId,
              }),
            ),
          NOT_FOUND('The media file'),
        ),
      ),
      // Every publication a report names goes through one lookup (routes/player.ts); the staging
      // and error probes hold that for the two fields the other probe does not name (SEC-6 of
      // the group C review).
      'POST /player/heartbeat': probes(
        ['forbidden', (x) => sendHeartbeat(t, player, heartbeatBody(x.displayId, 2_000_000))],
        conflict((x) =>
          sendHeartbeat(
            t,
            player,
            heartbeatBody(b.displayId, 2_000_000, {
              downloadedPublicationId: x.publicationId,
              activePublicationId: x.publicationId,
              activeItemIndex: 0,
              playerState: 'playing',
            }),
          ),
        ),
        conflict((x) =>
          sendHeartbeat(
            t,
            player,
            heartbeatBody(b.displayId, 2_000_000, {
              staging: {
                publicationId: x.publicationId,
                phase: 'downloading',
                assetsDone: 0,
                assetsTotal: 1,
              },
            }),
          ),
        ),
        conflict((x) =>
          sendHeartbeat(
            t,
            player,
            heartbeatBody(b.displayId, 2_000_000, {
              errors: [
                {
                  code: 'download_failed',
                  message: 'A probe of the cross-organisation test.',
                  at: '2026-11-25T00:00:00.000Z',
                  publicationId: x.publicationId,
                  assetId: null,
                },
              ],
            }),
          ),
        ),
      ),
    };

    // Every registered route has a case, and every case a registered route.
    const routes = registeredRoutes(t.app);
    const gaps = [
      ...routes
        .filter((route) => !Object.hasOwn(cases, route))
        .map(
          (route) =>
            `No cross-organisation case for ${route}: add one to the cases of this test, a probe for each id the route takes in its path or body, or none(reason) when it takes none`,
        ),
      ...Object.keys(cases)
        .filter((route) => !routes.includes(route))
        .map((route) => `The cross-organisation case for ${route} matches no registered route`),
      ...Object.entries(cases)
        .filter(([route, c]) => 'none' in c && route.includes('/:'))
        .map(([route]) => `${route} takes an id in its path: give it a probe, not none()`),
    ];
    expect(gaps).toEqual([]);

    /**
     * The headers that differ between any two requests, whatever they ask for, each with its
     * reason. Every other header is compared, so one that only an existing row causes fails here.
     */
    const IGNORED_HEADERS: Readonly<Record<string, string>> = {
      date: 'the time of the answer',
      'x-request-id': 'names the request, as error.requestId does, which is left out of the body',
      'x-ratelimit-remaining': 'counts down with every request of the caller',
      'x-ratelimit-reset': 'the seconds left of the rate limit window',
    };
    const ignoredSeen = new Set<string>();
    /** Status, body without the request id, and headers: none of it may depend on the id. */
    const answerOf = async (
      response: Response,
    ): Promise<{ status: number; headers: [string, string][]; body: unknown }> => {
      const text = await response.text();
      let body: unknown = text;
      try {
        const parsed = JSON.parse(text) as { error?: Record<string, unknown> };
        body =
          parsed.error === undefined ? parsed : { error: { ...parsed.error, requestId: null } };
      } catch {
        // Not JSON: compared as text.
      }
      // Pairs, not an object: an answer has one Set-Cookie for each cookie.
      const headers = [...response.headers].filter(([name]) => {
        if (!Object.hasOwn(IGNORED_HEADERS, name)) return true;
        ignoredSeen.add(name);
        return false;
      });
      return { status: response.status, headers, body };
    };
    const wrong: string[] = [];
    const probe = async (what: string, [code, send, details, message]: Probe): Promise<void> => {
      const real = await answerOf(await send(foreign));
      const none = await answerOf(await send(unknown));
      if (JSON.stringify(real) !== JSON.stringify(none)) {
        wrong.push(
          `${what}: another organisation's id answered ${JSON.stringify(real)}, an unknown id ${JSON.stringify(none)}`,
        );
      }
      if (code === 'dropped') {
        const expected = { stored: 0, dropped: 1, duplicate: false };
        if (real.status !== 200 || JSON.stringify(real.body) !== JSON.stringify(expected)) {
          wrong.push(`${what}: answered ${JSON.stringify(real)}, expected a dropped record`);
        }
        return;
      }
      const error = (
        real.body as {
          error?: { code?: string; message?: string; details?: Detail[] };
        }
      ).error;
      if (real.status !== ERROR_STATUS[code] || error?.code !== code) {
        wrong.push(`${what}: answered ${real.status} ${String(error?.code)}, expected ${code}`);
      }
      // A path that matches no route answers the same 404 for both ids, and tests nothing
      // (CHK-6 of the group C review): the not-found handler's message (apps/api/src/errors.ts).
      if (error?.message === 'There is nothing at this address.') {
        wrong.push(`${what}: reached no route`);
      }
      if (message !== undefined && error?.message !== message) {
        wrong.push(`${what}: said ${JSON.stringify(error?.message)}, expected "${message}"`);
      }
      if (details !== undefined) {
        // Each expected detail names the keys it checks; the answer carries those and no more.
        const given = (error?.details ?? []).map((detail, n) =>
          Object.fromEntries(Object.keys(details[n] ?? {}).map((key) => [key, detail[key]])),
        );
        if (JSON.stringify(given) !== JSON.stringify(details)) {
          wrong.push(
            `${what}: details ${JSON.stringify(error?.details)}, expected ${JSON.stringify(details)}`,
          );
        }
      }
    };

    let probed = 0;
    for (const [route, c] of Object.entries(cases)) {
      if ('none' in c) continue;
      for (const [index, p] of c.probes.entries()) {
        probed += 1;
        await probe(`${route} probe ${index + 1}`, p);
      }
    }
    expect(wrong).toEqual([]);
    expect(probed).toBeGreaterThan(60);
    // An entry no answer has any more would only hide a header of that name later.
    expect([...ignoredSeen].sort()).toEqual(Object.keys(IGNORED_HEADERS).sort());

    // Again as an Editor of B, on the operator routes an Editor may use, taken from the roles
    // matrix's oracle (`allowed` in routes.ts), so a route an Editor is later allowed is probed
    // here too. The player and sign-in routes do not depend on the operator's role, and B's poll
    // of A's pairing must stay the one wrong attempt checked below.
    const editorMay = new Set(
      OPERATOR_ROUTE_PATTERNS.filter(([method, pattern]) => allowed('editor', method, pattern)).map(
        ([method, pattern]) => `${method} ${pattern}`,
      ),
    );
    // Each is a case above under the same name, or this pass would skip it unseen.
    expect([...editorMay].filter((route) => !(route in cases))).toEqual([]);
    caller = await signIn(t, await addMember(orgB, 'editor'));
    let probedAsEditor = 0;
    for (const [route, c] of Object.entries(cases)) {
      if ('none' in c || !editorMay.has(route)) continue;
      for (const [index, p] of c.probes.entries()) {
        probedAsEditor += 1;
        await probe(`${route} probe ${index + 1} as an Editor`, p);
      }
    }
    expect(wrong).toEqual([]);
    expect(probedAsEditor).toBeGreaterThan(50);

    // Again as B's Owner with B in try-out (docs/licence-phase-1-build-spec.md section 8), on
    // every operator write. B's licence is voided by the test (its end set to its start, so it
    // never counted: try-out, spec 4.2; the tool voids only a licence that has not started), and
    // put back after. The read-only rule
    // refuses an `active` write before any lookup, so A's id and an id never issued must both get
    // its 409 with the try-out sentence; every other write answers as its probe says. The rule of
    // each route is the oracle's (`licenceRule` in routes.ts), not the API's table.
    const writes = new Set(
      OPERATOR_ROUTE_PATTERNS.filter(([method]) => method !== 'GET').map(
        ([method, pattern]) => `${method} ${pattern}`,
      ),
    );
    expect([...writes].filter((route) => !(route in cases))).toEqual([]);
    const TRY_OUT =
      'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.';
    let endOfB: Date | undefined;
    await asMigratorIn(orgB.orgId, async (client) => {
      const { rows } = await client.query<{ ends_at: Date }>(
        'SELECT ends_at FROM licence_grant WHERE org_id = $1',
        [orgB.orgId],
      );
      expect(rows).toHaveLength(1);
      endOfB = rows[0]?.ends_at;
      await client.query('UPDATE licence_grant SET ends_at = starts_at WHERE org_id = $1', [
        orgB.orgId,
      ]);
    });
    caller = bob;
    let probedInTryOut = 0;
    try {
      for (const [route, c] of Object.entries(cases)) {
        if ('none' in c || !writes.has(route)) continue;
        const [method = '', pattern = ''] = route.split(' ');
        const refusedFirst = licenceRule(method, pattern) === 'active';
        for (const [index, p] of c.probes.entries()) {
          probedInTryOut += 1;
          await probe(
            `${route} probe ${index + 1} in a try-out organisation`,
            refusedFirst ? ['licence_required', p[1], undefined, TRY_OUT] : p,
          );
        }
      }
    } finally {
      await asMigratorIn(orgB.orgId, (client) =>
        client.query('UPDATE licence_grant SET ends_at = $2 WHERE org_id = $1', [
          orgB.orgId,
          endOfB,
        ]),
      );
    }
    expect(wrong).toEqual([]);
    expect(probedInTryOut).toBeGreaterThan(60);

    // A's display and player still answer. The one probe that changes something of A's is B's
    // poll of A's claimed pairing with its own polling token: a counted wrong attempt
    // (routes/player.ts), one of the five before a lock, so A's pairing is still waiting for its
    // player (SEC-6 of the group C review).
    expect((await alice.fetch(`/api/displays/${a.displayId}`)).status).toBe(200);
    expect((await fetch(`${t.url}/player/manifest`, { headers: a.player.headers })).status).toBe(
      200,
    );
    // None of B's wayfinding writes reached A's map or link (CMS-116).
    const aMap = (await (
      await alice.fetch(`/api/wayfinding/maps/${a.wayfindingMapId}`)
    ).json()) as {
      name: string;
      publishedVersionId: string | null;
    };
    expect(aMap).toMatchObject({
      name: 'Isolation map',
      publishedVersionId: a.wayfindingVersionId,
    });
    const aLinks = (await (
      await alice.fetch(`/api/wayfinding/maps/${a.wayfindingMapId}/links`)
    ).json()) as { items: { revokedAt: string | null }[] };
    expect(aLinks.items.map((link) => link.revokedAt)).toEqual([null]);
    const aClosures = (await (
      await alice.fetch(`/api/wayfinding/maps/${a.wayfindingMapId}/closures`)
    ).json()) as { items: { id: string; state: string }[] };
    expect(aClosures.items.map(({ id, state }) => [id, state])).toEqual([
      [a.wayfindingClosureId, 'current'],
    ]);
    // B's clear of A's message cleared nothing, and none of B's triggers reached A.
    expect(await (await alice.fetch('/api/emergency-messages')).json()).toMatchObject({
      active: [{ id: a.emergencyId, status: 'active' }],
      recent: [],
    });
    let pairing: unknown;
    await asMigratorIn(orgA.orgId, async (client) => {
      // Pairing sessions are read before the organisation is known, by sec.* only.
      await client.query('SET LOCAL ROLE tinnox_definer');
      const { rows } = await client.query(
        'SELECT status, failed_attempts FROM pairing_session WHERE id = $1',
        [claimedByA.pairingId],
      );
      pairing = rows[0];
    });
    expect(pairing).toEqual({ status: 'claimed', failed_attempts: 1 });
  });

  it('[B4] holds at the database: the runtime role sees nothing without a context and only its own rows with one', async () => {
    // Both organisations have a row in every tenant table, heartbeat log included, and an open
    // alert episode once both screens have been silent past the 30-minute default.
    expect((await sendHeartbeat(t, b.player, heartbeatBody(b.displayId, Date.now()))).status).toBe(
      200,
    );
    t.advanceClock(31 * 60 * 1000);
    try {
      expect((await checkAlerts(t)).failed).toBe(0);
    } finally {
      t.advanceClock(-31 * 60 * 1000);
    }
    // No route writes display_update: TINNOX's staff tool assigns a display to a channel (0018).
    // One assignment in each organisation, to a channel that offers no release, written as that
    // tool writes them: the channel as tinnox_definer, the assignment as the migrator.
    await asMigratorIn(orgA.orgId, async (migrator) => {
      await migrator.query('SET LOCAL ROLE tinnox_definer');
      await migrator.query(
        `INSERT INTO player_channel (product, name) VALUES ('player-device-linux', 'cross-org')
         ON CONFLICT (product, name) DO NOTHING`,
      );
    });
    for (const [org, world] of [
      [orgA, a],
      [orgB, b],
    ] as const) {
      await asMigratorIn(org.orgId, (migrator) =>
        migrator.query(
          `INSERT INTO display_update (display_id, org_id, product, channel)
           VALUES ($1, $2, 'player-device-linux', 'cross-org')
           ON CONFLICT (display_id) DO NOTHING`,
          [world.displayId, org.orgId],
        ),
      );
    }
    // Each organisation's world has a message with a target, sent through the trigger route. Its
    // acknowledgement row is written as the migrator: only the rows matter to this test, not the
    // version 2 heartbeat that stores them (apps/api/test/emergency-heartbeat.integration.test.ts).
    for (const [org, world] of [
      [orgA, a],
      [orgB, b],
    ] as const) {
      await asMigratorIn(org.orgId, (migrator) =>
        migrator.query(
          `INSERT INTO emergency_delivery (emergency_id, display_id, org_id) VALUES ($1, $2, $3)
           ON CONFLICT (emergency_id, display_id) DO NOTHING`,
          [world.emergencyId, world.displayId, org.orgId],
        ),
      );
    }
    // No route writes licence_grant: TINNOX's staff tool grants a licence (0026). One in each
    // organisation, written as that tool writes them: as the migrator inside the organisation.
    for (const org of [orgA, orgB]) {
      await asMigratorIn(org.orgId, (migrator) =>
        migrator.query(
          `INSERT INTO licence_grant
             (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
              created_by)
           VALUES ($1, $2, 'essential', 1, now(), now() + interval '1 year', 'pilot',
                   'CROSS-ORG-1', 'cross.org')
           ON CONFLICT (org_id, request_ref) DO NOTHING`,
          [org.orgId, licenceNumber()],
        ),
      );
    }
    // No route adds a row to the licence e-mail tables (0035): TINNOX's staff tool records a contact
    // and the notice job writes a notice. One of each in every organisation, written as the
    // migrator inside the organisation.
    for (const org of [orgA, orgB]) {
      await asMigratorIn(org.orgId, async (migrator) => {
        await migrator.query(
          `INSERT INTO licence_contact (org_id, email)
           VALUES ($1, $2) ON CONFLICT (org_id, email) DO NOTHING`,
          [org.orgId, `licence-${org.orgId}@example.com`],
        );
        await migrator.query(
          `INSERT INTO licence_notice
             (org_id, kind, about, first_attempt_at, last_attempt_at, attempts)
           VALUES ($1, 'ending_60', now(), now(), now(), 1)
           ON CONFLICT ON CONSTRAINT licence_notice_once DO NOTHING`,
          [org.orgId],
        );
      });
    }
    // No route writes an offer or a Stripe customer (0043): TINNOX's staff tool does. One of each
    // in every organisation, written as that tool writes them.
    for (const org of [orgA, orgB]) {
      await asMigratorIn(org.orgId, async (migrator) => {
        await migrator.query(
          `INSERT INTO licence_offer
             (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref,
              created_by)
           VALUES ($1, 'essential', 1, 'month', 4400, 'aud', false, 'CROSS-ORG-1', 'cross.org')
           ON CONFLICT (org_id, request_ref) DO NOTHING`,
          [org.orgId],
        );
        await migrator.query(
          `INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)
           ON CONFLICT (org_id) DO NOTHING`,
          [org.orgId, `cus_${org.orgId.replaceAll('-', '')}`],
        );
      });
    }
    // A day of opens is written by the public open, which map-open.test.ts drives: one on each
    // organisation's own link, written as the migrator inside the organisation. Its closure is
    // the one its world made through the route.
    for (const [org, world] of [
      [orgA, a],
      [orgB, b],
    ] as const) {
      await asMigratorIn(org.orgId, async (migrator) => {
        await migrator.query(
          `INSERT INTO wayfinding_link_day (link_id, day, org_id, opens)
           VALUES ($1, current_date, $2, 1)`,
          [world.wayfindingLinkId, org.orgId],
        );
      });
    }
    // Each organisation pushes its Wayfinding app to a screen of its own: the push is what writes
    // publication_map_asset (0030), so a push that stopped writing it leaves the table empty and
    // fails the rows' count below.
    for (const [operator, org, world] of [
      [alice, orgA, a],
      [bob, orgB, b],
    ] as const) {
      const display = await createDisplay(operator, org, 'Isolation map screen');
      const loop = await createPlaylist(operator, 'Isolation map loop', [
        appItem(world.wayfindingAppId, 60),
      ]);
      await assignPlaylist(operator, display.id, loop);
      const pushed = await push(operator, [display.id]);
      expect(await pushed.json()).toMatchObject({
        results: [{ displayId: display.id, outcome: 'published' }],
      });
    }
    // Each organisation's player has stored a batch with one record of its own publication
    // (POST /player/plays, CMS-16), so both play record tables hold rows of both.
    for (const world of [a, b]) {
      const stored = await sendPlayRecord(t, world.player, world.publicationId);
      expect(stored.status).toBe(200);
      expect(await stored.json()).toEqual({ stored: 1, dropped: 0, duplicate: false });
    }
    const client = await appClient('asks the database what the runtime role can read');
    try {
      const role = await client.query<{ current_user: string; bypass: boolean; super: boolean }>(
        'SELECT current_user, rolbypassrls AS bypass, rolsuper AS super FROM pg_roles WHERE rolname = current_user',
      );
      expect(role.rows[0]).toEqual({ current_user: 'tinnox_app', bypass: false, super: false });

      // Every table the runtime role can read, asked of the database: a typed list once left
      // `app` out. packages/db/test/catalogue.integration.test.ts holds that these are exactly
      // the tenant tables.
      const readable = await client.query<{ name: string; whole: boolean }>(
        `SELECT c.oid::regclass::text AS name, has_table_privilege(c.oid, 'SELECT') AS whole
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
           AND (has_table_privilege(c.oid, 'SELECT') OR has_any_column_privilege(c.oid, 'SELECT'))
         ORDER BY 1`,
      );
      const tables = readable.rows.map((row) => row.name);
      expect(tables).toEqual(
        expect.arrayContaining([
          'organization',
          'app',
          'audit_event',
          'licence_grant',
          'licence_contact',
          'licence_notice',
          'licence_offer',
          'billing_account',
          'wayfinding_map',
          'wayfinding_map_version',
          'wayfinding_link',
          'wayfinding_closure',
          'wayfinding_link_day',
          'publication_map_asset',
        ]),
      );
      // The tables the runtime role reads by column, not whole: the staff columns of a licence are
      // not the API's to read (0026), nor are the price and terms of an offer, nor anything of a
      // Stripe customer but whose it is.
      expect(readable.rows.filter((row) => !row.whole).map((row) => row.name)).toEqual([
        'billing_account',
        'licence_grant',
        'licence_offer',
      ]);

      // No WHERE clause anywhere below: only the policies decide what comes back.
      for (const { name: table, whole } of readable.rows) {
        if (!whole) {
          // SELECT * names columns the role may not read, so the database refuses it before
          // any policy is asked; the organisation column, which it may read, shows no row.
          await expect(client.query(`SELECT * FROM ${table}`)).rejects.toMatchObject({
            code: '42501',
          });
        }
        const none = await client.query(`SELECT ${whole ? '*' : 'org_id'} FROM ${table}`);
        expect(none.rowCount, `${table} without context`).toBe(0);
      }
      for (const [mine, theirs] of [
        [orgA, orgB],
        [orgB, orgA],
      ] as const) {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.org_id', $1, true)", [mine.orgId]);
        for (const table of tables) {
          const column = table === 'organization' ? 'id' : 'org_id';
          const rows = await client.query<{ org: string }>(`SELECT ${column} AS org FROM ${table}`);
          expect(rows.rowCount, `${table} for its own organisation`).toBeGreaterThan(0);
          expect(
            rows.rows.every((row) => row.org === mine.orgId),
            table,
          ).toBe(true);
          expect(
            rows.rows.some((row) => row.org === theirs.orgId),
            table,
          ).toBe(false);
        }
        // Writes aimed at the other organisation's rows touch nothing.
        const update = await client.query("UPDATE playlist SET name = 'taken'");
        expect(update.rowCount).toBeGreaterThan(0);
        const names = await client.query<{ org_id: string }>('SELECT org_id FROM playlist');
        expect(names.rows.every((row) => row.org_id === mine.orgId)).toBe(true);
        await client.query('ROLLBACK');
      }
      // After the transactions the connection has no context again.
      expect((await client.query('SELECT * FROM display')).rowCount).toBe(0);
    } finally {
      await client.end();
    }
    // The other organisation's playlist names were not touched by the unfiltered UPDATE.
    const playlistA = (await (await alice.fetch(`/api/playlists/${a.playlistId}`)).json()) as {
      name: string;
    };
    expect(playlistA.name).toBe('Test playlist');
  });
});

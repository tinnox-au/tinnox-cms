/**
 * Web pages on screens (CMS-18 step 3; docs/portal-v2/stage-c-web-pages.md sections 2, 4.2, 4.3
 * and 9.3): the five routes, the address rules as the API applies them, the fallback image, the
 * two switches over every gated action, web items in playlists, the refusal to publish one
 * before step 6, and that the address reaches no audit row, log line or error message.
 */
import { randomUUID } from 'node:crypto';
import {
  AppListResponseSchema,
  MediaUsageResponseSchema,
  PlaylistDtoSchema,
  PlaylistListResponseSchema,
  PlaylistWebItemDtoSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  SessionResponseSchema,
  WEB_ADDRESS_PROBLEM_MESSAGES,
  WebPageDtoSchema,
  WebPageListResponseSchema,
  type WebAddressProblem,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  auditEvents,
  capturedLogs,
  createApp,
  createDisplay,
  createOrg,
  createPlaylist,
  createWebPage,
  imageItem,
  publishImages,
  push,
  readyDocument,
  readyImage,
  readyVideo,
  replaceDocument,
  signIn,
  startTestApp,
  switchWebPages,
  uploadBytes,
  pngBytes,
  webPageBody,
  type LoggedLine,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: { path: string; message: string; code?: string }[];
  };
}

const OFF_MESSAGE =
  'Web pages are not switched on for this organisation. Ask TINNOX to turn them on.';

/** The error of an answer, without its request id, which differs for every request. */
async function errorOf(response: Response): Promise<ErrorBody['error']> {
  const { error } = (await response.json()) as {
    error: ErrorBody['error'] & { requestId?: string };
  };
  const { requestId: _requestId, ...rest } = error;
  return rest;
}

describe('web pages, with both switches on', () => {
  let t: TestApp;
  let org: TestOrg;
  let other: TestOrg;
  let alice: Operator;
  let bob: Operator;

  beforeAll(async () => {
    // Documents on too, for the fallback that is a document's page. The API's own origin is a
    // public name here, so that TINNOX's own domain has something to refuse.
    t = await startTestApp({
      WEB_PAGES_ENABLED: 'true',
      MEDIA_DOCUMENTS_ENABLED: 'true',
      API_PUBLIC_ORIGIN: 'https://app.test.tinnox-signage.com.au',
    });
    org = await createOrg('Web pages A');
    other = await createOrg('Web pages B');
    await switchWebPages(org, true);
    await switchWebPages(other, true);
    alice = await signIn(t, org);
    bob = await signIn(t, other);
  });
  afterAll(async () => {
    await t.close();
  });

  /**
   * Publishes the image to a screen and frees it from its playlist: a publication holds it for
   * good, so deleting it only marks its row (`deleted_at`), which the fallback's key cannot see.
   */
  async function heldByAPublication(mediaId: string): Promise<void> {
    const display = await createDisplay(alice, org, `Screen of ${mediaId.slice(0, 8)}`);
    const { playlistId } = await publishImages(alice, display.id, [mediaId]);
    const freed = await replaceDocument(alice, `/api/playlists/${playlistId}`, {
      name: 'Test playlist',
      items: [],
    });
    expect(freed.status).toBe(200);
  }

  it('creates a web page with its canonical address, lists by name, reads and changes it', async () => {
    const zulu = await createWebPage(alice, { name: 'zulu board' });
    const created = await alice.fetch('/api/web-pages', {
      method: 'POST',
      json: webPageBody({
        name: 'Alpha board',
        description: 'Front desk',
        // As typed: upper case, the default port and no path. Stored as the parser's href.
        url: 'HTTPS://Status.Customer-Site.COM:443',
        pageWidthPx: 1280,
      }),
    });
    expect(created.status).toBe(201);
    const alpha = WebPageDtoSchema.parse(await created.json());
    expect(alpha).toMatchObject({
      name: 'Alpha board',
      description: 'Front desk',
      url: 'https://status.customer-site.com/',
      pageWidthPx: 1280,
      fallbackMediaId: null,
      usageCount: 0,
    });

    const list = await alice.fetch('/api/web-pages');
    expect(list.status).toBe(200);
    const items = WebPageListResponseSchema.parse(await list.json()).items;
    expect(items.map((page) => page.id)).toEqual([alpha.id, zulu.id]);
    // Another organisation's list holds none of them.
    const theirs = WebPageListResponseSchema.parse(
      await (await bob.fetch('/api/web-pages')).json(),
    );
    expect(theirs.items).toEqual([]);

    const read = await alice.fetch(`/api/web-pages/${alpha.id.toUpperCase()}`);
    expect(read.status).toBe(200);
    expect(WebPageDtoSchema.parse(await read.json())).toEqual(alpha);

    // Only the fields sent change (D24): the width alone keeps the address, and the reverse.
    const wider = await alice.fetch(`/api/web-pages/${alpha.id}`, {
      method: 'PATCH',
      json: { pageWidthPx: 3840 },
    });
    expect(wider.status).toBe(200);
    expect(WebPageDtoSchema.parse(await wider.json())).toMatchObject({
      url: 'https://status.customer-site.com/',
      pageWidthPx: 3840,
      description: 'Front desk',
    });
    const moved = await alice.fetch(`/api/web-pages/${alpha.id}`, {
      method: 'PATCH',
      json: {
        url: 'https://status.customer-site.com/v2/board#top',
        name: 'Alpha v2',
        description: '',
      },
    });
    expect(WebPageDtoSchema.parse(await moved.json())).toMatchObject({
      name: 'Alpha v2',
      description: null,
      url: 'https://status.customer-site.com/v2/board#top',
      pageWidthPx: 3840,
    });

    expect((await alice.fetch(`/api/web-pages/${zulu.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await alice.fetch(`/api/web-pages/${zulu.id}`)).status).toBe(404);
  });

  it('[B24] refuses every address the rules refuse, at the field, with the fixed sentence and never the address', async () => {
    const refused: readonly (readonly [string, WebAddressProblem])[] = [
      ['http://status.customer-site.com/', 'not_https'],
      ['https://203.0.113.7/board', 'ip_address'],
      ['https://[2001:db8::1]/board', 'ip_address'],
      ['https://2130706433/', 'ip_address'],
      ['https://localhost/board', 'reserved_name'],
      ['https://printer.local/', 'reserved_name'],
      ['https://fixtures.web.test/dashboard', 'reserved_name'],
      ['https://intranet/', 'reserved_name'],
      ['https://printer/', 'single_label'],
      ['https://user:pass@status.customer-site.com/', 'credentials'],
      ['https://status.customer-site.com:8443/', 'port'],
      ['https://status.customer-site.com./', 'trailing_dot'],
      ['https://status.customer-site.com/a b', 'forbidden_character'],
      ['status.customer-site.com', 'not_a_url'],
      [`https://status.customer-site.com/${'a'.repeat(2048)}`, 'too_long'],
      // TINNOX's own registrable domain, from the API's origin: the origin's host, a sibling
      // (the player's) and the bare domain.
      ['https://app.test.tinnox-signage.com.au/', 'own_domain'],
      ['https://player.tinnox-signage.com.au/screen', 'own_domain'],
      ['https://tinnox-signage.com.au/', 'own_domain'],
    ];
    const page = await createWebPage(alice, { name: 'Address rules' });
    for (const [url, problem] of refused) {
      for (const response of [
        await alice.fetch('/api/web-pages', { method: 'POST', json: webPageBody({ url }) }),
        await alice.fetch(`/api/web-pages/${page.id}`, { method: 'PATCH', json: { url } }),
      ]) {
        expect(response.status, url).toBe(400);
        const error = await errorOf(response);
        expect(error.code, url).toBe('validation_failed');
        expect(error.details, url).toEqual([
          { path: 'url', message: WEB_ADDRESS_PROBLEM_MESSAGES[problem] },
        ]);
        expect(JSON.stringify(error), url).not.toContain('customer-site');
      }
    }
    // Another registrable domain under the same public suffix is nobody's own.
    const neighbour = await createWebPage(alice, { url: 'https://other-firm.com.au/board' });
    expect(neighbour.url).toBe('https://other-firm.com.au/board');
    // Nothing above changed the stored address.
    const read = WebPageDtoSchema.parse(
      await (await alice.fetch(`/api/web-pages/${page.id}`)).json(),
    );
    expect(read.url).toBe(page.url);
  });

  it('refuses a body outside the contract', async () => {
    const page = await createWebPage(alice, { name: 'Contract' });
    const bad = [
      webPageBody({ pageWidthPx: 319 }),
      webPageBody({ pageWidthPx: 3841 }),
      webPageBody({ pageWidthPx: 1280.5 }),
      webPageBody({ name: ' ' }),
      webPageBody({ fallbackMediaId: 'not-an-id' }),
      webPageBody({ orgId: randomUUID() }),
      webPageBody({ type: 'web' }),
      (({ fallbackMediaId: _unused, ...rest }) => rest)(webPageBody()),
    ];
    for (const json of bad) {
      const response = await alice.fetch('/api/web-pages', { method: 'POST', json });
      expect(response.status, JSON.stringify(json)).toBe(400);
      expect((await errorOf(response)).code).toBe('validation_failed');
    }
    for (const json of [{}, { settings: { url: 'https://status.customer-site.com/' } }]) {
      const response = await alice.fetch(`/api/web-pages/${page.id}`, { method: 'PATCH', json });
      expect(response.status, JSON.stringify(json)).toBe(400);
    }
  });

  it('[B24] takes only a ready image of the caller’s library as the fallback, and answers every other id alike', async () => {
    const image = await readyImage(t, alice);
    const video = await readyVideo(t, alice);
    const document = await readyDocument(t, alice, org, 2);
    const theirs = await readyImage(t, bob);
    // Still being checked: uploaded, no verdict yet.
    const upload = await uploadBytes(alice, await pngBytes(48, 24));
    const processing = ((await upload.json()) as { media: { id: string } }).media.id;
    // Deleted: an image that was ready, then removed.
    const gone = await readyImage(t, alice, { width: 40, height: 20 });
    expect((await alice.fetch(`/api/media/${gone.id}`, { method: 'DELETE' })).status).toBe(204);
    // Deleted, but its row is kept for a publication: only the route's own check refuses it.
    const marked = await readyImage(t, alice, { width: 44, height: 22 });
    await heldByAPublication(marked.id);
    expect((await alice.fetch(`/api/media/${marked.id}`, { method: 'DELETE' })).status).toBe(204);

    const page = await createWebPage(alice, { name: 'With fallback', fallbackMediaId: image.id });
    expect(page.fallbackMediaId).toBe(image.id);

    const answers = new Set<string>();
    const notAnImageOfTheirs = [
      ['an id never issued', randomUUID()],
      ["another organisation's image", theirs.id],
      ['a video', video.id],
      ['a document', document.id],
      ["a document's page", document.pageIds[0] ?? ''],
      ['an image still being checked', processing],
      ['a deleted image', gone.id],
      ['a deleted image whose row a publication keeps', marked.id],
    ] as const;
    for (const [what, fallbackMediaId] of notAnImageOfTheirs) {
      for (const response of [
        await alice.fetch('/api/web-pages', {
          method: 'POST',
          json: webPageBody({ fallbackMediaId }),
        }),
        await alice.fetch(`/api/web-pages/${page.id}`, {
          method: 'PATCH',
          json: { fallbackMediaId },
        }),
      ]) {
        expect(response.status, what).toBe(400);
        answers.add(JSON.stringify(await errorOf(response)));
      }
    }
    // One answer for all of them: an id that exists elsewhere reads as one never issued.
    expect([...answers]).toEqual([
      JSON.stringify({
        code: 'validation_failed',
        message: 'The web page is not valid.',
        details: [{ path: 'fallbackMediaId', message: 'Choose a ready image from your library.' }],
      }),
    ]);
    const kept = WebPageDtoSchema.parse(
      await (await alice.fetch(`/api/web-pages/${page.id}`)).json(),
    );
    expect(kept.fallbackMediaId).toBe(image.id);

    // null removes it; a patch without the field leaves it.
    const renamed = await alice.fetch(`/api/web-pages/${page.id}`, {
      method: 'PATCH',
      json: { name: 'Still with fallback' },
    });
    expect(WebPageDtoSchema.parse(await renamed.json()).fallbackMediaId).toBe(image.id);
    const cleared = await alice.fetch(`/api/web-pages/${page.id}`, {
      method: 'PATCH',
      json: { fallbackMediaId: null },
    });
    expect(WebPageDtoSchema.parse(await cleared.json()).fallbackMediaId).toBeNull();
  });

  it('keeps an image a web page falls back to, says where it is used, and frees it with the page', async () => {
    const image = await readyImage(t, alice, { width: 64, height: 32 });
    const first = await createWebPage(alice, { name: 'Zeta wall', fallbackMediaId: image.id });
    const second = await createWebPage(alice, { name: 'Beta wall', fallbackMediaId: image.id });

    const usage = MediaUsageResponseSchema.parse(
      await (await alice.fetch(`/api/media/${image.id}/usage`)).json(),
    );
    expect(usage).toEqual({
      playlists: [],
      displays: [],
      webPages: [
        { id: second.id, name: 'Beta wall' },
        { id: first.id, name: 'Zeta wall' },
      ],
    });

    const refused = await alice.fetch(`/api/media/${image.id}`, { method: 'DELETE' });
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toEqual({
      code: 'media_in_use',
      message:
        'This image is the fallback image of a web page. Choose another fallback image for the web page first.',
      details: [
        { path: 'webPage', message: 'Beta wall' },
        { path: 'webPage', message: 'Zeta wall' },
      ],
    });
    expect((await alice.fetch(`/api/media/${image.id}`)).status).toBe(200);

    // One page drops it, the other is deleted: the image is free again.
    await alice.fetch(`/api/web-pages/${first.id}`, {
      method: 'PATCH',
      json: { fallbackMediaId: null },
    });
    expect((await alice.fetch(`/api/media/${image.id}`, { method: 'DELETE' })).status).toBe(409);
    expect((await alice.fetch(`/api/web-pages/${second.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await alice.fetch(`/api/media/${image.id}`, { method: 'DELETE' })).status).toBe(204);

    // An image a publication holds is only marked when deleted, which the database's key does
    // not see: the route's own check keeps it while a web page falls back to it.
    const published = await readyImage(t, alice, { width: 68, height: 34 });
    await heldByAPublication(published.id);
    const page = await createWebPage(alice, {
      name: 'Wall of a published image',
      fallbackMediaId: published.id,
    });
    const kept = await alice.fetch(`/api/media/${published.id}`, { method: 'DELETE' });
    expect(kept.status).toBe(409);
    expect((await errorOf(kept)).details).toEqual([
      { path: 'webPage', message: 'Wall of a published image' },
    ]);
    expect((await alice.fetch(`/api/media/${published.id}`)).status).toBe(200);
    expect((await alice.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await alice.fetch(`/api/media/${published.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
  });

  it('keeps web pages out of the Apps routes, and apps out of the web page routes', async () => {
    const page = await createWebPage(alice, { name: 'Not an app' });
    const clock = await createApp(alice);

    const apps = AppListResponseSchema.parse(await (await alice.fetch('/api/apps')).json());
    expect(apps.items.map((app) => app.id)).not.toContain(page.id);
    expect(apps.items.map((app) => app.id)).toContain(clock.id);
    const pages = WebPageListResponseSchema.parse(
      await (await alice.fetch('/api/web-pages')).json(),
    );
    expect(pages.items.map((item) => item.id)).not.toContain(clock.id);

    // A web page's id is an id never issued to the Apps routes, and the reverse.
    for (const [path, body] of [
      [`/api/apps/${page.id}`, { name: 'renamed through apps' }],
      [`/api/web-pages/${clock.id}`, { name: 'renamed through web pages' }],
    ] as const) {
      const unknown = path.replace(/[0-9a-f-]{36}$/, randomUUID());
      for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
        const init = method === 'PATCH' ? { method, json: body } : { method };
        const answer = await alice.fetch(path, init);
        const never = await alice.fetch(unknown, init);
        expect(answer.status, `${method} ${path}`).toBe(404);
        expect(await errorOf(answer)).toEqual(await errorOf(never));
      }
    }
    // The Apps create cannot make one either: `web` is not one of its types.
    const made = await alice.fetch('/api/apps', {
      method: 'POST',
      json: {
        name: 'web through apps',
        content: {
          type: 'web',
          settings: { url: 'https://status.customer-site.com/', pageWidthPx: 1920 },
        },
      },
    });
    expect(made.status).toBe(400);
    // Both survived.
    expect((await alice.fetch(`/api/web-pages/${page.id}`)).status).toBe(200);
    expect((await alice.fetch(`/api/apps/${clock.id}`)).status).toBe(200);
  });

  it('refuses to delete a web page a playlist uses, naming the playlists, then deletes it once removed', async () => {
    const page = await createWebPage(alice, { name: 'In a loop' });
    const first = await createPlaylist(alice, 'Window loop', [appItem(page.id, 60)]);
    const second = await createPlaylist(alice, 'Counter loop', [
      appItem(page.id, 30),
      appItem(page.id, 45),
    ]);
    const used = WebPageDtoSchema.parse(
      await (await alice.fetch(`/api/web-pages/${page.id}`)).json(),
    );
    expect(used.usageCount).toBe(2);

    const refused = await alice.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' });
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toEqual({
      code: 'app_in_use',
      message: 'This web page is used in a playlist. Remove it from the playlist first.',
      details: [
        { path: 'playlist', message: 'Counter loop' },
        { path: 'playlist', message: 'Window loop' },
      ],
    });

    expect((await alice.fetch(`/api/playlists/${first}`, { method: 'DELETE' })).status).toBe(204);
    const cleared = await replaceDocument(alice, `/api/playlists/${second}`, {
      name: 'Counter loop',
      items: [],
    });
    expect(cleared.status).toBe(200);
    expect((await alice.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' })).status).toBe(204);
  });

  it('reads a web item back with its web page, counts it in the summary, and holds it to the image limits', async () => {
    const page = await createWebPage(alice, { name: 'Board in a playlist' });
    const clock = await createApp(alice);
    const image = await readyImage(t, alice, { width: 80, height: 40 });
    const id = await createPlaylist(alice, 'Mixed loop', [
      imageItem(image.id, 5),
      appItem(page.id, 60),
      appItem(clock.id, 10),
    ]);

    const playlist = PlaylistDtoSchema.parse(
      await (await alice.fetch(`/api/playlists/${id}`)).json(),
    );
    const web = PlaylistWebItemDtoSchema.parse(playlist.items[1]);
    expect(web).toMatchObject({
      position: 1,
      appId: page.id,
      durationMs: 60_000,
      webPage: { id: page.id, name: 'Board in a playlist', url: page.url, usageCount: 1 },
    });
    expect(playlist.items[2]).toMatchObject({ appId: clock.id, app: { id: clock.id } });
    expect('app' in web).toBe(false);

    const summaries = PlaylistListResponseSchema.parse(
      await (await alice.fetch('/api/playlists')).json(),
    );
    const summary = summaries.items.find((row) => row.id === id);
    expect(summary).toMatchObject({
      itemCount: 3,
      totalDurationMs: 75_000,
      kinds: ['image', 'app', 'web'],
    });
    const webOnly = await createPlaylist(alice, 'Web only', [appItem(page.id, 60)]);
    const again = PlaylistListResponseSchema.parse(
      await (await alice.fetch('/api/playlists')).json(),
    );
    expect(again.items.find((row) => row.id === webOnly)?.kinds).toEqual(['web']);

    // The configured image limit (one hour by default), not the absolute ceiling of 24 hours.
    const atLimit = await replaceDocument(alice, `/api/playlists/${webOnly}`, {
      name: 'Web only',
      items: [appItem(page.id, 3600)],
    });
    expect(atLimit.status).toBe(200);
    const over = await replaceDocument(alice, `/api/playlists/${webOnly}`, {
      name: 'Web only',
      items: [{ appId: page.id, durationMs: 3_600_001 }],
    });
    expect(over.status).toBe(400);
    expect((await errorOf(over)).details).toEqual([
      {
        path: 'items[0]',
        message: 'Item 1 has a duration of 3600.001 s; web pages must be shown for 1 s to 3600 s.',
        code: 'duration_out_of_range',
      },
    ]);

    // A copy carries the web item, while the switch is on.
    const copied = await alice.fetch(`/api/playlists/${id}/duplicate`, { method: 'POST' });
    expect(copied.status).toBe(201);
    expect(PlaylistDtoSchema.parse(await copied.json()).items[1]).toMatchObject({
      webPage: { id: page.id },
    });
  });

  it('refuses to publish or push a playlist that holds a web page, until step 6', async () => {
    const page = await createWebPage(alice, { name: 'Not published yet' });
    const image = await readyImage(t, alice, { width: 96, height: 48 });
    const playlist = await createPlaylist(alice, 'Loop with a web page', [
      imageItem(image.id, 5),
      appItem(page.id, 60),
    ]);
    const display = await createDisplay(alice, org, 'Lobby screen');

    const published = await alice.fetch(`/api/playlists/${playlist}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId: display.id },
    });
    expect(published.status).toBe(422);
    expect(await errorOf(published)).toEqual({
      code: 'publication_rejected',
      message: 'Item 2 is a web page. Web pages cannot be shown on screens yet.',
      details: [
        {
          path: 'items[1]',
          message: 'Item 2 is a web page. Web pages cannot be shown on screens yet.',
          code: 'web_pages_not_enabled',
        },
      ],
    });

    const assigned = await alice.fetch(`/api/displays/${display.id}`, {
      method: 'PATCH',
      json: { assignedPlaylistId: playlist },
    });
    expect(assigned.status).toBe(200);
    const plan = PushPlanResponseSchema.parse(await (await alice.fetch('/api/push')).json());
    const row = plan.items.find((entry) => entry.display.id === display.id);
    expect(row).toMatchObject({ state: 'blocked', issues: [{ code: 'web_pages_not_enabled' }] });
    const pushed = PushResponseSchema.parse(await (await push(alice, [display.id])).json());
    expect(pushed.results).toMatchObject([
      {
        displayId: display.id,
        outcome: 'rejected',
        publicationId: null,
        issues: [{ path: 'items[1]', code: 'web_pages_not_enabled' }],
      },
    ]);
    // No publication was made for the screen.
    const status = (await (await alice.fetch(`/api/displays/${display.id}/status`)).json()) as {
      desired: unknown;
    };
    expect(status.desired).toBeNull();
  });

  it('records create, update and delete with the type and field names only', async () => {
    const image = await readyImage(t, alice, { width: 72, height: 36 });
    const page = await createWebPage(alice, { name: 'Audited board' });
    await alice.fetch(`/api/web-pages/${page.id}`, {
      method: 'PATCH',
      json: {
        url: 'https://status.customer-site.com/audited?token=t0k3n',
        fallbackMediaId: image.id,
        name: 'Audited board 2',
      },
    });
    await alice.fetch(`/api/web-pages/${page.id}`, {
      method: 'PATCH',
      json: { pageWidthPx: 1024, description: 'By the door' },
    });
    // A refused change writes nothing.
    await alice.fetch(`/api/web-pages/${page.id}`, {
      method: 'PATCH',
      json: { url: 'http://x.y/' },
    });
    await alice.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' });

    const events = (await auditEvents(alice, '&category=app')).filter(
      (e) => e.objectId === page.id,
    );
    expect(events.map((e) => [e.action, e.result, e.objectType, e.detail])).toEqual([
      ['app.delete', 'success', 'app', { type: 'web' }],
      ['app.update', 'success', 'app', { fields: ['description', 'pageWidthPx'] }],
      ['app.update', 'success', 'app', { fields: ['name', 'url', 'fallbackMediaId'] }],
      ['app.create', 'success', 'app', { type: 'web' }],
    ]);
  });
});

describe('the two switches (section 4.2)', () => {
  // One database, two APIs: the environment's switch on, and off.
  let on: TestApp;
  let off: TestApp;
  let enabled: TestOrg;
  let disabled: TestOrg;

  beforeAll(async () => {
    on = await startTestApp({ WEB_PAGES_ENABLED: 'true' });
    off = await startTestApp({ WEB_PAGES_ENABLED: 'false' });
    enabled = await createOrg('Switch on');
    disabled = await createOrg('Switch off');
    await switchWebPages(enabled, true);
  });
  afterAll(async () => {
    await on.close();
    await off.close();
  });

  const features = async (operator: Operator): Promise<unknown> => {
    const session = SessionResponseSchema.parse(
      await (await operator.fetch('/api/session')).json(),
    );
    return session.authenticated ? session.features : null;
  };

  it('[B24] says webPages in the session only when both switches are on', async () => {
    expect(await features(await signIn(on, enabled))).toEqual({ webPages: true });
    expect(await features(await signIn(on, disabled))).toEqual({ webPages: false });
    expect(await features(await signIn(off, enabled))).toEqual({ webPages: false });
    expect(await features(await signIn(off, disabled))).toEqual({ webPages: false });
  });

  it('[B24] refuses every gated action while either switch is off, and lets the others through', async () => {
    // Arranged while both are on: a web page, and a playlist that holds it twice.
    const maker = await signIn(on, enabled);
    const page = await createWebPage(maker, { name: 'Stored before the switch-off' });
    const spare = await createWebPage(maker, { name: 'Never in the playlist' });
    const clock = await createApp(maker);
    const playlistId = await createPlaylist(maker, 'Held playlist', [
      appItem(page.id, 60),
      appItem(clock.id, 10),
      appItem(page.id, 30),
    ]);

    const cases: readonly (readonly [string, () => Promise<Operator>, () => Promise<void>])[] = [
      // The environment's switch off, the organisation's on.
      ['environment off', () => signIn(off, enabled), () => Promise.resolve()],
      // The environment's on, the organisation's off (as after a staff switch-off).
      [
        'organisation off',
        async () => {
          await switchWebPages(enabled, false);
          return signIn(on, enabled);
        },
        () => switchWebPages(enabled, true),
      ],
    ];
    for (const [what, signInTo, restore] of cases) {
      const operator = await signInTo();

      // Gated: create and edit. The edit is refused the same for an id never issued.
      const created = await operator.fetch('/api/web-pages', {
        method: 'POST',
        json: webPageBody(),
      });
      expect(created.status, what).toBe(409);
      expect(await errorOf(created), what).toEqual({ code: 'conflict', message: OFF_MESSAGE });
      for (const id of [page.id, randomUUID()]) {
        const edited = await operator.fetch(`/api/web-pages/${id}`, {
          method: 'PATCH',
          json: { name: 'Edited while off' },
        });
        expect(edited.status, what).toBe(409);
        expect(await errorOf(edited), what).toEqual({ code: 'conflict', message: OFF_MESSAGE });
      }

      // Not gated: the list and the single read, so stored addresses can be seen and removed.
      const list = WebPageListResponseSchema.parse(
        await (await operator.fetch('/api/web-pages')).json(),
      );
      expect(
        list.items.map((item) => item.name),
        what,
      ).toEqual(['Never in the playlist', 'Stored before the switch-off']);
      expect((await operator.fetch(`/api/web-pages/${page.id}`)).status, what).toBe(200);

      // A playlist whose web items are unchanged still saves; so does one that moves, retimes
      // or drops them.
      const playlistPath = `/api/playlists/${playlistId}`;
      const unchanged = await replaceDocument(operator, playlistPath, {
        name: 'Held playlist',
        items: [appItem(page.id, 60), appItem(clock.id, 10), appItem(page.id, 30)],
      });
      expect(unchanged.status, what).toBe(200);
      const moved = await replaceDocument(operator, playlistPath, {
        name: 'Held playlist',
        items: [appItem(clock.id, 10), appItem(page.id, 45), appItem(page.id, 30)],
      });
      expect(moved.status, what).toBe(200);

      // Gated: adding one. A third showing of the held page, and a page the playlist never held.
      const more = await replaceDocument(operator, playlistPath, {
        name: 'Held playlist',
        items: [
          appItem(page.id, 60),
          appItem(page.id, 30),
          appItem(clock.id, 10),
          appItem(page.id, 20),
        ],
      });
      expect(more.status, what).toBe(400);
      expect(await errorOf(more), what).toEqual({
        code: 'validation_failed',
        message:
          'Web pages are not switched on for this organisation, so a web page cannot be added to a playlist. Ask TINNOX to turn them on.',
        details: [
          {
            path: 'items[3]',
            message:
              'This web page cannot be added: web pages are not switched on for this organisation.',
          },
        ],
      });
      const another = await replaceDocument(operator, playlistPath, {
        name: 'Held playlist',
        items: [appItem(spare.id, 60), appItem(page.id, 30)],
      });
      expect(another.status, what).toBe(400);
      expect(
        (await errorOf(another)).details?.map((detail) => detail.path),
        what,
      ).toEqual(['items[0]']);
      const fresh = await createPlaylist(operator, `Fresh while ${what}`);
      const intoFresh = await replaceDocument(operator, `/api/playlists/${fresh}`, {
        name: `Fresh while ${what}`,
        items: [appItem(page.id, 60)],
      });
      expect(intoFresh.status, what).toBe(400);
      // Gated: a copy, which would put the web items into a new playlist. An unknown id is 404.
      const copied = await operator.fetch(`${playlistPath}/duplicate`, { method: 'POST' });
      expect(copied.status, what).toBe(409);
      expect((await errorOf(copied)).code, what).toBe('conflict');
      expect(
        (await operator.fetch(`/api/playlists/${randomUUID()}/duplicate`, { method: 'POST' }))
          .status,
        what,
      ).toBe(404);
      // A playlist with no web page is copied and saved as ever.
      const plain = await createPlaylist(operator, `Plain while ${what}`, [appItem(clock.id, 10)]);
      expect(
        (await operator.fetch(`/api/playlists/${plain}/duplicate`, { method: 'POST' })).status,
        what,
      ).toBe(201);

      // Nothing refused above was stored: the playlist is as the last accepted save left it.
      const stored = PlaylistDtoSchema.parse(await (await operator.fetch(playlistPath)).json());
      expect(
        stored.items.map((item) => ('appId' in item ? [item.appId, item.durationMs] : null)),
        what,
      ).toEqual([
        [clock.id, 10_000],
        [page.id, 45_000],
        [page.id, 30_000],
      ]);
      // Put back for the next case.
      const reset = await replaceDocument(operator, playlistPath, {
        name: 'Held playlist',
        items: [appItem(page.id, 60), appItem(clock.id, 10), appItem(page.id, 30)],
      });
      expect(reset.status, what).toBe(200);
      await restore();
    }

    // Not gated, in either case: the delete. Run last, as it removes what the cases share.
    const one = await signIn(off, enabled);
    expect((await one.fetch(`/api/web-pages/${spare.id}`, { method: 'DELETE' })).status).toBe(204);
    await switchWebPages(enabled, false);
    const two = await signIn(on, enabled);
    const inUse = await two.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' });
    expect(inUse.status).toBe(409);
    expect((await errorOf(inUse)).code).toBe('app_in_use');
    const emptied = await replaceDocument(two, `/api/playlists/${playlistId}`, {
      name: 'Held playlist',
      items: [appItem(clock.id, 10)],
    });
    expect(emptied.status).toBe(200);
    expect((await two.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(
      WebPageListResponseSchema.parse(await (await two.fetch('/api/web-pages')).json()).items,
    ).toEqual([]);
    await switchWebPages(enabled, true);
  });

  it('lets an organisation whose flag was never set do nothing but read an empty list', async () => {
    const operator = await signIn(on, disabled);
    expect(
      WebPageListResponseSchema.parse(await (await operator.fetch('/api/web-pages')).json()),
    ).toEqual({
      items: [],
    });
    const created = await operator.fetch('/api/web-pages', { method: 'POST', json: webPageBody() });
    expect(created.status).toBe(409);
    // A body the contract refuses is still a 400: the switch does not hide what is wrong with it.
    const invalid = await operator.fetch('/api/web-pages', {
      method: 'POST',
      json: webPageBody({ url: 'http://status.customer-site.com/' }),
    });
    expect(invalid.status).toBe(400);
  });
});

describe('the address is a secret link (section 2.3, W10)', () => {
  const HOST = 'secret-dash.customer-site.com';
  const SECRET = 'b7Qm2xLk9PzR4vTn';
  const ADDRESS = `https://${HOST}/share/${SECRET}?view=wall`;
  const EDITED_SECRET = 'Zc8Wd3HyK6JfN1sA';
  const EDITED = `https://${HOST}/share/${EDITED_SECRET}`;

  let t: TestApp;
  let lines: LoggedLine[];
  let org: TestOrg;
  let alice: Operator;

  beforeAll(async () => {
    const captured = capturedLogs();
    lines = captured.lines;
    t = await startTestApp({ WEB_PAGES_ENABLED: 'true' }, 1000, { logger: captured.logger });
    org = await createOrg('Secret links');
    await switchWebPages(org, true);
    alice = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  it('[B24] is in no audit row, log line or error message after a create, refusals, an edit and a delete', async () => {
    const bodies: string[] = [];
    const send = async (
      path: string,
      init: { method: string; json?: unknown },
    ): Promise<Response> => {
      const response = await alice.fetch(path, init);
      // A copy of every answer's text but the ones that are meant to carry the address: the
      // web page itself, to a member who may read it.
      if (response.status >= 400) bodies.push(await response.clone().text());
      return response;
    };

    // A create.
    const created = await send('/api/web-pages', {
      method: 'POST',
      json: webPageBody({ name: 'Secret board', url: ADDRESS }),
    });
    expect(created.status).toBe(201);
    const page = WebPageDtoSchema.parse(await created.json());
    expect(page.url).toBe(ADDRESS);

    // Refused creates: the same host over http, with a port, with a fallback that is not there,
    // with a width and a field the contract refuses, as a body that is not JSON, and while the
    // organisation's switch is off.
    const refusals: readonly (readonly [unknown, number])[] = [
      [webPageBody({ url: `http://${HOST}/share/${SECRET}` }), 400],
      [webPageBody({ url: `https://${HOST}:8443/share/${SECRET}` }), 400],
      [webPageBody({ url: ADDRESS, fallbackMediaId: randomUUID() }), 400],
      [webPageBody({ url: ADDRESS, pageWidthPx: 1 }), 400],
      [webPageBody({ url: ADDRESS, colour: 'blue' }), 400],
      [webPageBody({ url: { href: ADDRESS } }), 400],
      [webPageBody({ url: [ADDRESS] }), 400],
    ];
    for (const [json, status] of refusals) {
      expect((await send('/api/web-pages', { method: 'POST', json })).status).toBe(status);
    }
    const malformed = await alice.fetch('/api/web-pages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `{"name":"x","url":"${ADDRESS}"`,
    });
    expect(malformed.status).toBe(400);
    bodies.push(await malformed.text());
    await switchWebPages(org, false);
    expect(
      (await send('/api/web-pages', { method: 'POST', json: webPageBody({ url: ADDRESS }) }))
        .status,
    ).toBe(409);
    expect(
      (await send(`/api/web-pages/${page.id}`, { method: 'PATCH', json: { url: EDITED } })).status,
    ).toBe(409);
    await switchWebPages(org, true);

    // An edit, a refused edit, a playlist that holds the page and a refused publish of it.
    const edited = await send(`/api/web-pages/${page.id}`, {
      method: 'PATCH',
      json: { url: EDITED },
    });
    expect(edited.status).toBe(200);
    expect(
      (
        await send(`/api/web-pages/${page.id}`, {
          method: 'PATCH',
          json: { url: `ftp://${HOST}/x` },
        })
      ).status,
    ).toBe(400);
    const playlist = await createPlaylist(alice, 'Secret loop', [appItem(page.id, 60)]);
    const display = await createDisplay(alice, org, 'Secret screen');
    const published = await send(`/api/playlists/${playlist}/publish`, {
      method: 'POST',
      json: { displayId: display.id },
    });
    // No Idempotency-Key: refused before the plan; with one, refused by the plan.
    expect(published.status).toBe(400);
    const planned = await alice.fetch(`/api/playlists/${playlist}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId: display.id },
    });
    expect(planned.status).toBe(422);
    bodies.push(await planned.text());
    // A refused delete (in use), then the delete.
    expect((await send(`/api/web-pages/${page.id}`, { method: 'DELETE' })).status).toBe(409);
    expect((await alice.fetch(`/api/playlists/${playlist}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await send(`/api/web-pages/${page.id}`, { method: 'DELETE' })).status).toBe(204);

    const needles = [HOST, SECRET, EDITED_SECRET, 'view=wall', 'customer-site'];
    const audit = JSON.stringify(await auditEvents(alice));
    const log = JSON.stringify(lines);
    const errors = bodies.join('\n');
    // The requests above were logged and audited at all, so an empty haystack proves nothing.
    expect(lines.length).toBeGreaterThan(10);
    expect(log).toContain('/api/web-pages');
    expect(audit).toContain('app.create');
    expect(audit).toContain('publication.create');
    expect(bodies.length).toBeGreaterThan(8);
    for (const needle of needles) {
      expect(audit, `audit rows hold ${needle}`).not.toContain(needle);
      expect(log, `log lines hold ${needle}`).not.toContain(needle);
      expect(errors, `error answers hold ${needle}`).not.toContain(needle);
    }
  });
});

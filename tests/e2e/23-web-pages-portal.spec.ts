/**
 * Web pages on screens through the portal (CMS-18, build step 8; docs/portal-v2/stage-c-web-pages.md
 * sections 4.2, 4.4, 7 and 9). The run has web pages on: the API with `WEB_PAGES_ENABLED=true` and
 * the fixtures' `.test` suffix (support/stack.ts), the first organisation switched on by the staff
 * tool in global set-up, the second left off (support/web-fixtures.ts).
 *
 * 1. An Editor adds a web page on Media > Web pages with a fallback image from the library, adds
 *    it to a playlist in the playlist editor, assigns it and pushes it from the portal; a Chrome-tab
 *    player shows the fixture page in its sandboxed frame.
 * 2. The second organisation, never switched on: the page's switched-off sentence and no Add, no
 *    web page offered in the playlist editor, and the API's 409 on create.
 * 3. The switch-off checklist of section 7, tried for real on the first organisation: the staff
 *    tool switches it off; the stored page stays listed with the sentence and no Add; create is
 *    409, a playlist save that adds the page is 400 at the item, a push is refused
 *    `web_pages_not_enabled`; the screen that already holds the publication keeps loading the page
 *    at every turn until its next push; both switches have their audit rows. The tool then switches
 *    it on again (also in `afterAll`, so a failure here leaves the rest of the run as it found it),
 *    and the same push is accepted.
 *
 * The player shows web pages from a browser of its own (`launchWebBrowser`), which maps the
 * fixture name to the fixture server; the portal runs in the suite's own browser.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { encodePng } from '../support/png.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import type { MediaItem } from './support/operator.ts';
import { expectPhase, openPlayer, pairingCode, readRecord } from './support/player.ts';
import {
  assignFromEditor,
  createPlaylistInPortal,
  openScreenPage,
  cspViolations,
  pushFromHeader,
  savePlaylistDraft,
  watchCspViolations,
} from './support/portal.ts';
import { PORTAL_URL } from './support/stack.ts';
import {
  FIRST_ORG_ID,
  fixtureMark,
  fixtureUrl,
  launchWebBrowser,
  pageRequestsSince,
  setWebPagesWithStaffTool,
  webLayerInfo,
} from './support/web-fixtures.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const OFF_SENTENCE =
  'Web pages are not switched on for this organisation. Ask TINNOX to turn them on.';
const PAGE_NAME = `ZZ web menu ${runId}`;
const SCREEN_NAME = `ZZ web portal screen ${runId}`;

let editor: OperatorSession;
let owner: OperatorSession;
let webBrowser: Browser;
let playerContext: BrowserContext;
let player: Page;
let displayId = '';
let fallback: MediaItem;
let webPageId = '';
let playlistId = '';
interface StoredManifest {
  readonly manifest: {
    readonly publicationId: string;
    readonly schemaVersion: number;
    readonly assets: readonly {
      kind: string;
      appId?: string;
      url?: string;
      fallback?: { assetId: string } | null;
    }[];
  };
}

function storedManifest(): Promise<StoredManifest | null> {
  return readRecord<StoredManifest>(player, 'activeVersion');
}

test.beforeAll(async ({ browser }) => {
  editor = await operatorSession(browser, 'editor');
  owner = await operatorSession(browser, 'operator');
  await watchCspViolations(editor.page);
  const session = (await (await editor.api.get('/api/session')).json()) as {
    organization: { id: string };
    features: { webPages: boolean; wayfinding: boolean };
  };
  expect(session.organization.id, 'the Editor is a member of the first organisation').toBe(
    FIRST_ORG_ID,
  );
  expect(session.features.webPages, 'global set-up switched web pages on').toBe(true);

  const mark = Buffer.from(`web portal ${runId}`, 'utf8');
  fallback = await editor.api.uploadReady(
    `ZZ web fallback ${runId}.png`,
    'image/png',
    encodePng(64, 36, (x, y) =>
      y === 0 && x < mark.length ? [mark[x] ?? 0, 0, 0] : [200, 40, 160],
    ),
  );

  webBrowser = await launchWebBrowser();
  playerContext = await webBrowser.newContext({ viewport: { width: 1280, height: 720 } });
  player = await playerContext.newPage();
  await watchCspViolations(player);
  const display = await editor.api.createDisplay({
    name: SCREEN_NAME,
    canvas: { width: 1920, height: 1080 },
  });
  displayId = display.id;
  await openPlayer(player);
  expect((await editor.api.claim(displayId, await pairingCode(player))).status()).toBe(200);
  await expectPhase(player, 'idle');
});

test.afterAll(async () => {
  // The rest of the run expects the first organisation switched on (global set-up), whatever
  // happened above. The tool is idempotent: when the flag is already on it writes nothing.
  setWebPagesWithStaffTool(FIRST_ORG_ID, 'on', `e2e-23-restore-${runId}`);
  await playerContext?.close();
  await webBrowser?.close();
  await editor?.context.close();
  await owner?.context.close();
});

test('an Editor adds a web page with a fallback image from the library, puts it in a playlist and pushes it, and the screen shows the page in its frame', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/media/web-pages`);
  await expect(page.getByRole('heading', { level: 1, name: 'Web pages' })).toBeVisible();
  await expect(page.getByTestId('web-pages-off')).toHaveCount(0);
  await page.getByTestId('web-pages-add').first().click();
  const dialog = page.getByTestId('web-pages-add-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('web-page-name').fill(PAGE_NAME);
  await dialog.getByTestId('web-page-url').fill(fixtureUrl('menu'));
  await expect(dialog.getByTestId('web-page-width')).toHaveValue('1920');
  // The fallback image is chosen from the library's ready images, by its name.
  const choice = dialog.getByTestId('web-page-fallback');
  await expect(choice).toBeEnabled();
  await expect(choice.locator(`option[value="${fallback.id}"]`)).toHaveText(fallback.originalName);
  await choice.selectOption(fallback.id);
  await dialog.getByTestId('web-pages-add-submit').click();
  await expect(dialog).toBeHidden();

  const list = (await (await editor.api.get('/api/web-pages')).json()) as {
    items: {
      id: string;
      name: string;
      url: string;
      pageWidthPx: number;
      fallbackMediaId: string | null;
    }[];
  };
  const created = list.items.find((item) => item.name === PAGE_NAME);
  expect(created, 'the web page is stored').toBeDefined();
  webPageId = created?.id ?? '';
  expect(created).toMatchObject({
    url: fixtureUrl('menu'),
    pageWidthPx: 1920,
    fallbackMediaId: fallback.id,
  });
  await expect(page.getByTestId(`web-pages-row-${webPageId}`)).toContainText(PAGE_NAME);

  // The playlist editor offers it under "Web pages"; it is saved as an item of the playlist.
  playlistId = await createPlaylistInPortal(page, `ZZ web playlist ${runId}`);
  const library = page.getByTestId('playlist-editor-library');
  await library.getByRole('button', { name: 'Web pages', exact: true }).click();
  await library.getByRole('searchbox', { name: 'Search media and apps' }).fill(PAGE_NAME);
  await library
    .getByRole('button', {
      name: new RegExp(
        `^Add ${PAGE_NAME}\\s*, Web page · ${'pages.tinnox-e2e.test'.replaceAll('.', '\\.')}`,
      ),
    })
    .click();
  // A new web item starts at 60 s (9.7 choice 7); 10 s keeps the switch-off test's wait for the
  // next turn short. The time is also how often the page loads afresh.
  const tile = page.getByTestId('playlist-editor-item');
  await expect(tile.getByTestId('playlist-editor-item-duration')).toHaveValue('60');
  await tile.getByTestId('playlist-editor-item-duration').fill('10');
  await savePlaylistDraft(page);
  const saved = (await (await editor.api.get(`/api/playlists/${playlistId}`)).json()) as {
    items: { appId?: string; durationMs?: number; webPage?: { id: string } }[];
  };
  expect(saved.items.map((item) => [item.webPage?.id, item.durationMs])).toEqual([
    [webPageId, 10_000],
  ]);

  const mark = fixtureMark();
  await assignFromEditor(page, SCREEN_NAME);
  // The editors have no push button; a list page's header does (as in 08-apps-portal.spec.ts).
  await page.goto(`${PORTAL_URL}/media/web-pages`);
  expect(await pushFromHeader(page, [displayId])).toMatch(/Pushed to 1 screen/);

  // The player adopts a version 6 manifest whose one item is the web page with its fallback.
  await expect
    .poll(async () => (await storedManifest())?.manifest.schemaVersion, { timeout: 90_000 })
    .toBe(6);
  const stored = await storedManifest();
  expect(stored?.manifest.assets).toEqual([
    expect.objectContaining({
      kind: 'web',
      appId: webPageId,
      url: fixtureUrl('menu'),
      fallback: expect.objectContaining({ assetId: fallback.id }),
    }),
  ]);
  await expectPhase(player, 'playing');
  await expect
    .poll(async () => (await webLayerInfo(player, 0))?.web, { timeout: 60_000 })
    .toBe('frame');
  // The fixture server served the page to a frame, with no referrer.
  expect(pageRequestsSince(mark, '/menu')[0]).toMatchObject({
    secFetchDest: 'iframe',
    referer: null,
  });
  expect(await cspViolations(player)).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test('an organisation that was never switched on sees the switched-off sentence, no Add and no web page in the playlist editor, and the API refuses a create', async ({
  browser,
}) => {
  const second = await operatorSession(browser, 'secondOrgOperator');
  try {
    const session = (await (await second.api.get('/api/session')).json()) as {
      organization: { id: string };
      features: { webPages: boolean; wayfinding: boolean };
    };
    expect(session.organization.id).not.toBe(FIRST_ORG_ID);
    expect(session.features.webPages).toBe(false);

    await second.page.goto(`${PORTAL_URL}/media/web-pages`);
    await expect(second.page.getByTestId('web-pages-off')).toHaveText(OFF_SENTENCE);
    await expect(second.page.getByTestId('web-pages-add')).toHaveCount(0);

    // The playlist editor's library has no "Web pages" kind.
    await createPlaylistInPortal(second.page, `ZZ web off playlist ${runId}`);
    const kinds = second.page.getByTestId('playlist-editor-library').getByRole('group', {
      name: 'Kind',
    });
    await expect(kinds.getByRole('button', { name: 'Apps', exact: true })).toBeVisible();
    await expect(kinds.getByRole('button', { name: 'Web pages', exact: true })).toHaveCount(0);

    // What the portal does not offer, the API refuses (section 4.2): 409, the portal's sentence.
    const refused = await second.api.post('/api/web-pages', {
      name: `ZZ web refused ${runId}`,
      url: fixtureUrl('menu'),
      pageWidthPx: 1920,
      fallbackMediaId: null,
    });
    expect(refused.status(), await refused.text()).toBe(409);
    expect(((await refused.json()) as { error: { code: string; message: string } }).error).toEqual(
      expect.objectContaining({ code: 'conflict', message: OFF_SENTENCE }),
    );
    const listed = (await (await second.api.get('/api/web-pages')).json()) as { items: unknown[] };
    expect(listed.items).toEqual([]);
  } finally {
    await second.context.close();
  }
});

test('the switch-off checklist for real: the tool switches the organisation off, writes are refused, the screen keeps its page until the next push, which is refused; switched on again, the push is accepted', async () => {
  test.setTimeout(300_000);
  const pushNow = async (): Promise<{ outcome: string; issues: { code: string }[] }> => {
    const response = await editor.api.post(
      '/api/push',
      { displayIds: [displayId] },
      { 'idempotency-key': randomUUID() },
    );
    expect(response.status(), await response.text()).toBe(200);
    const body = (await response.json()) as {
      results: { outcome: string; issues: { code: string }[] }[];
    };
    const [result] = body.results;
    if (result === undefined) throw new Error('the push answered no result');
    return result;
  };
  const before = (await storedManifest())?.manifest.publicationId;
  expect(before).toBeDefined();

  const out = setWebPagesWithStaffTool(FIRST_ORG_ID, 'off', `e2e-23-off-${runId}`);
  expect(out).toContain('Web pages switched off for organisation');
  try {
    // The session says so at once: no release, no restart.
    const session = (await (await editor.api.get('/api/session')).json()) as {
      features: { webPages: boolean; wayfinding: boolean };
    };
    expect(session.features.webPages).toBe(false);

    // The page: the sentence, the stored page still listed (it may hold a secret link and can be
    // deleted), and no Add.
    const { page } = editor;
    await page.goto(`${PORTAL_URL}/media/web-pages`);
    await expect(page.getByTestId('web-pages-off')).toHaveText(OFF_SENTENCE);
    await expect(page.getByTestId(`web-pages-row-${webPageId}`)).toContainText(PAGE_NAME);
    await expect(page.getByTestId('web-pages-add')).toHaveCount(0);

    // Create: 409. A playlist save that adds the stored page: 400 at that item.
    const created = await editor.api.post('/api/web-pages', {
      name: `ZZ web while off ${runId}`,
      url: fixtureUrl('menu'),
      pageWidthPx: 1920,
      fallbackMediaId: null,
    });
    expect(created.status(), await created.text()).toBe(409);
    const other = await editor.api.createPlaylist(`ZZ web while off ${runId}`);
    const added = await editor.api.replace(`/api/playlists/${other.id}`, {
      name: `ZZ web while off ${runId}`,
      items: [{ appId: webPageId, durationMs: 30_000 }],
    });
    expect(added.status(), await added.text()).toBe(400);
    const refusal = (await added.json()) as {
      error: { code: string; details?: { path: string; message: string }[] };
    };
    expect(refusal.error.code).toBe('validation_failed');
    expect(refusal.error.details?.map((detail) => detail.path)).toEqual(['items[0]']);

    // The screen keeps the publication it holds, and loads the page afresh at its next turn.
    const mark = fixtureMark();
    await expect
      .poll(() => pageRequestsSince(mark, '/menu').length, { timeout: 90_000 })
      .toBeGreaterThan(0);
    expect((await storedManifest())?.manifest.publicationId).toBe(before);
    expect((await webLayerInfo(player, 0))?.web).toBe('frame');

    // The screen's page says, before any push, why its content cannot be pushed: the portal's
    // plain reason and the publish code (lib/screenStatusPush.ts).
    await openScreenPage(page, displayId);
    const issues = page.getByTestId('screen-detail-push-issues');
    await expect(issues).toContainText(
      'Web pages cannot be shown on this screen yet: they are not switched on for this organisation, or this screen cannot show them.',
    );
    await expect(issues).toContainText('web_pages_not_enabled');

    // Its next push is refused, with the publish code, and the screen keeps what it has.
    const refused = await pushNow();
    expect(refused.outcome).toBe('rejected');
    expect(refused.issues.map((issue) => issue.code)).toContain('web_pages_not_enabled');
    expect((await storedManifest())?.manifest.publicationId).toBe(before);
  } finally {
    setWebPagesWithStaffTool(FIRST_ORG_ID, 'on', `e2e-23-on-${runId}`);
  }

  // Switched on again: the same push is accepted (nothing changed, so the screen keeps the same
  // publication).
  const accepted = await pushNow();
  expect(['published', 'unchanged']).toContain(accepted.outcome);
  expect(accepted.issues).toEqual([]);

  // Each switch wrote its row in the organisation's log, with the staff tool as the actor.
  const audit = (await (await owner.api.get('/api/audit?category=org&limit=200')).json()) as {
    items: { action: string; actorType: string; objectId: string | null; detail: unknown }[];
  };
  const switches = audit.items.filter((event) => event.action === 'org.feature_set');
  for (const [enabled, ref] of [
    [true, 'e2e-global-setup'],
    [false, `e2e-23-off-${runId}`],
    [true, `e2e-23-on-${runId}`],
  ] as const) {
    expect(switches, `${ref}`).toContainEqual(
      expect.objectContaining({
        actorType: 'system',
        objectId: FIRST_ORG_ID,
        detail: expect.objectContaining({
          feature: 'web_pages',
          enabled,
          requestRef: ref,
        }),
      }),
    );
  }
});

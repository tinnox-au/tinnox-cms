/**
 * A map on a screen, through the portal and to a player (CMS-117, step 3.4 of
 * docs/wayfinding-plan.md; section 6.5). The first organisation has wayfinding switched on by the
 * staff tool in global set-up, and MAP_ORIGIN set (support/urls.ts), so a link has an address.
 *
 * 1. An Editor makes a Wayfinding app on a published map in Apps › Wayfinding: the map, the
 *    place the screen stands at and its direction are chosen by name, the preview draws "You are
 *    here" and the words beside it say what it shows, and the link's code is chosen.
 * 2. The Editor adds the app to a playlist from the library's "Wayfinding" (it starts at a minute),
 *    saves it, assigns it to a screen and pushes.
 * 3. A paired browser player adopts a version 7 manifest and draws the map with "You are here",
 *    the directory and the code, with no Content-Security-Policy violation.
 * 4. The map is published again: its page says the screen has been given an older version and
 *    offers the push of exactly that screen; the push is made and the notice goes.
 * 5. The Editor switches touch on in the app with the panel's size (CMS-118, step 4.4) and pushes:
 *    the item the player adopts carries it, and the map is drawn. What a visitor does with it is
 *    29-wayfinding-kiosk.spec.ts.
 *
 * The map is INVENTED (support/wayfinding.ts: made-up names around longitude 135, latitude -30):
 * no real map enters the repository. The map is made and published through the API, as the
 * journey of 27 imports and publishes one through the portal.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { expectPhase, openPlayer, pairingCode, readRecord } from './support/player.ts';
import {
  assignFromEditor,
  createPlaylistInPortal,
  cspViolations,
  pushFromHeader,
  savePlaylistDraft,
  watchCspViolations,
} from './support/portal.ts';
import { PORTAL_URL } from './support/stack.ts';
import { FIRST_ORG_ID } from './support/web-fixtures.ts';
import { inventedMap, publishedMap } from './support/wayfinding.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const MAP_NAME = `ZZ screen map ${runId}`;
const APP_NAME = `ZZ lobby map ${runId}`;
const PLAYLIST_NAME = `ZZ lobby playlist ${runId}`;
const SCREEN_NAME = `ZZ map screen ${runId}`;

let editor: OperatorSession;
let admin: OperatorSession;
let playerContext: BrowserContext;
let player: Page;
let displayId = '';
let appId = '';
let mapId = '';
let playlistId = '';

interface StoredManifest {
  readonly manifest: {
    readonly publicationId: string;
    readonly schemaVersion: number;
    readonly assets: readonly {
      kind: string;
      appId?: string;
      hereRef?: string;
      touch?: object;
    }[];
  };
}

test.beforeAll(async ({ browser }) => {
  editor = await operatorSession(browser, 'editor');
  admin = await operatorSession(browser, 'admin');
  await watchCspViolations(editor.page);
  const session = (await (await editor.api.get('/api/session')).json()) as {
    organization: { id: string };
    features: { webPages: boolean; wayfinding: boolean };
  };
  expect(session.organization.id, 'the Editor is a member of the first organisation').toBe(
    FIRST_ORG_ID,
  );
  expect(session.features.wayfinding, 'global set-up switched wayfinding on').toBe(true);
  mapId = await publishedMap(admin.api, MAP_NAME);

  playerContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  player = await playerContext.newPage();
  await watchCspViolations(player);
  displayId = (
    await editor.api.createDisplay({ name: SCREEN_NAME, canvas: { width: 1920, height: 1080 } })
  ).id;
  await openPlayer(player);
  expect((await editor.api.claim(displayId, await pairingCode(player))).status()).toBe(200);
  await expectPhase(player, 'idle');
});

test.afterAll(async () => {
  await playerContext?.close();
  await editor?.context.close();
  await admin?.context.close();
});

test('an Editor makes a Wayfinding app on a published map, choosing its place and direction by name', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding`);
  await expect(page.getByRole('heading', { level: 1, name: 'Wayfinding' })).toBeVisible();
  await page.getByTestId('wayfinding-apps-add').click();
  const dialog = page.getByTestId('wayfinding-app-add-dialog');
  await dialog.getByTestId('wayfinding-app-name').fill(APP_NAME);
  await dialog.getByTestId('wayfinding-app-map').selectOption({ label: MAP_NAME });
  // The places are those of the published public part: by name and level, never the hidden room.
  await expect(dialog.getByTestId('wayfinding-app-place')).toBeEnabled();
  await expect(dialog.getByTestId('wayfinding-app-place')).not.toContainText('Plant room');
  await dialog
    .getByTestId('wayfinding-app-place')
    .selectOption({ label: 'Visitor kiosk (Ground)' });
  await dialog.getByTestId('wayfinding-app-facing').selectOption({ label: 'East (90°)' });
  await expect(dialog.getByTestId('wayfinding-app-link')).toBeEnabled();
  await dialog.getByTestId('wayfinding-app-link').selectOption({ label: `${MAP_NAME} sign` });
  // The preview draws the screen, and the words beside it say what it shows.
  await expect(dialog.getByTestId('wayfinding-screen-preview')).toContainText('You are here');
  await expect(dialog.getByTestId('wayfinding-app-preview-words')).toContainText(
    `${MAP_NAME}. The screen stands at Visitor kiosk on Ground, facing East.`,
  );
  await dialog.getByTestId('wayfinding-app-add-submit').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('wayfinding-apps')).toContainText(APP_NAME);

  const list = (await (await editor.api.get('/api/wayfinding/apps')).json()) as {
    items: { id: string; name: string; hereRef: string; facingDegrees: number }[];
  };
  const made = list.items.find((item) => item.name === APP_NAME);
  expect(made).toMatchObject({ hereRef: 'kiosk', facingDegrees: 90 });
  appId = made?.id ?? '';
  expect(await cspViolations(page)).toEqual([]);
});

test('the Editor adds the map to a playlist from the library, assigns it to a screen and pushes', async () => {
  const { page } = editor;
  playlistId = await createPlaylistInPortal(page, PLAYLIST_NAME);
  const library = page.getByTestId('playlist-editor-library');
  await library.getByRole('button', { name: 'Wayfinding', exact: true }).click();
  await library.getByRole('searchbox', { name: 'Search media and apps' }).fill(APP_NAME);
  await library.getByTestId('playlist-editor-library-map').click();
  // A map starts at a minute: a directory is read, not glanced at.
  const tile = page.getByTestId('playlist-editor-item');
  await expect(tile.getByTestId('playlist-editor-item-duration')).toHaveValue('60');
  await savePlaylistDraft(page);
  const saved = (await (await editor.api.get(`/api/playlists/${playlistId}`)).json()) as {
    items: { appId?: string; durationMs?: number; wayfindingApp?: { id: string } }[];
  };
  expect(saved.items.map((item) => [item.wayfindingApp?.id, item.durationMs])).toEqual([
    [appId, 60_000],
  ]);

  await assignFromEditor(page, SCREEN_NAME);
  await page.goto(`${PORTAL_URL}/playlists`);
  expect(await pushFromHeader(page, [displayId])).toMatch(/Pushed to 1 screen/);
  expect(await cspViolations(page)).toEqual([]);
});

test('the screen’s player draws the map with “You are here” and the directory', async () => {
  const stored = async () => readRecord<StoredManifest>(player, 'activeVersion');
  await expect
    .poll(async () => (await stored())?.manifest.schemaVersion, { timeout: 90_000 })
    .toBe(7);
  expect((await stored())?.manifest.assets).toEqual([
    expect.objectContaining({ kind: 'wayfinding', appId, hereRef: 'kiosk' }),
  ]);
  await expectPhase(player, 'playing');
  // The renderer's own hooks (packages/app-render/src/wayfinding.ts), not any text of the layer.
  const layer = player.getByTestId('active-layer');
  await expect(layer.locator('[data-wayfinding="map"]')).toBeVisible({ timeout: 60_000 });
  await expect(layer.locator('[data-wayfinding="here"]')).toBeVisible();
  await expect(layer).toContainText('You are here');
  // The directory lists the named places beside the screen's own, as rows of its panel.
  const directory = layer.locator('[data-wayfinding="directory"]');
  await expect(directory).toBeVisible();
  await expect(
    directory.locator('[data-wayfinding="row"] [data-wayfinding="name"]', {
      hasText: 'Front gate',
    }),
  ).toHaveCount(1);
  await expect(layer).not.toContainText('Plant room');
  // The link's code is drawn from its address.
  await expect(layer.locator('[data-wayfinding="code"] path[d]')).toHaveCount(1);
  expect(await cspViolations(player)).toEqual([]);
});

test('a map published again is offered for a push from its page, and the notice goes once the screen is pushed', async () => {
  // A new version of the same invented map, published over the one the screen was given.
  const current = (await (await admin.api.get(`/api/wayfinding/maps/${mapId}`)).json()) as {
    publishedVersionId: string;
  };
  const imported = await admin.api.post(`/api/wayfinding/maps/${mapId}/versions`, inventedMap());
  expect(imported.status(), await imported.text()).toBe(201);
  const versionId = ((await imported.json()) as { id: string }).id;
  const published = await admin.api.post(`/api/wayfinding/maps/${mapId}/publish`, {
    versionId,
    replacesVersionId: current.publishedVersionId,
    confirmation: 'public_and_safe_1',
  });
  expect(published.status(), await published.text()).toBe(200);

  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  const notice = page.getByTestId('wayfinding-older-screens');
  await expect(notice).toContainText('1 screen has been given an older version of this map.');
  await expect(notice.getByRole('link', { name: SCREEN_NAME })).toBeVisible();
  // The push dialog lists that screen, pending: a map published again makes its screens wait.
  await page.getByTestId('wayfinding-older-screens-push').click();
  const body = page.getByTestId('push-dialog-body');
  await expect(body.getByTestId(`push-row-check-${displayId}`)).toBeChecked();
  await page.getByTestId('push-submit').click();
  await expect(body.getByTestId('push-summary')).toContainText(/Pushed to 1 screen/, {
    timeout: 90_000,
  });
  await page.getByTestId('push-done').click();
  await expect(notice).toBeHidden();
  expect(await cspViolations(page)).toEqual([]);
});

test('touch switched on in the app is a change to push, and the player’s manifest carries it', async () => {
  const touchOnScreen = async () =>
    (await readRecord<StoredManifest>(player, 'activeVersion'))?.manifest.assets[0]?.touch;
  expect(await touchOnScreen(), 'no touch before it is switched on').toBeUndefined();

  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding`);
  await page.getByRole('button', { name: `Actions for ${APP_NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByTestId('wayfinding-app-edit-dialog');
  await dialog.getByTestId('wayfinding-app-touch').check();
  await dialog.getByTestId('wayfinding-app-panel').fill('43');
  await dialog.getByTestId('wayfinding-app-edit-submit').click();
  await expect(dialog).toBeHidden();
  expect(await pushFromHeader(page, [displayId])).toMatch(/Pushed to 1 screen/);

  await expect
    .poll(touchOnScreen, { timeout: 90_000 })
    .toEqual({ idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: null });
  await expectPhase(player, 'playing');
  await expect(player.getByTestId('active-layer').locator('[data-wayfinding="map"]')).toBeVisible({
    timeout: 60_000,
  });
  expect(await cspViolations(page)).toEqual([]);
});

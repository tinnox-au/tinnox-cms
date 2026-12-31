/**
 * Apps › Wayfinding through the portal (CMS-116, step 2.4; docs/wayfinding-plan.md section 6.2).
 * The run has the first organisation's wayfinding switched on by the staff tool in global set-up,
 * and MAP_ORIGIN set (support/urls.ts), so a link has an address.
 *
 * 1. An Editor opens Apps › Wayfinding from the Apps page, creates a map and imports an invented
 *    format 2 file: the browser checks it first and says what visitors would see; the Editor may
 *    not publish (W4) and the page says who does.
 * 2. An Admin publishes the draft: the dialog shows what visitors will see and what is hidden,
 *    and sends only once the sentence of W4 is confirmed; the audit row records the confirmation.
 * 3. The Admin publishes a second version without the kiosk, then the first one again (step 5.3):
 *    the dialog names the place that goes, and the list says which version visitors see. The
 *    Editor downloads that version (step 5.4): the GeoJSON is the file that was imported, and the
 *    IMDF archive is made in the browser, with no request but the document's.
 * 4. The Editor makes a link and sees its address and code, drawn in the browser with no request
 *    to the map host; the public route opens the published map with the link's token. The link
 *    is revoked from the portal, and the same token answers 404 from then on.
 * 5. The Editor downloads the map's places as a CSV file, changes a name in it and updates the map
 *    from it (step 5.6): a new draft holds the new name, and what was hidden is still hidden.
 *
 * The map is INVENTED (around longitude 135, latitude -30, made-up names): no real map enters the
 * repository.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { cspViolations, watchCspViolations } from './support/portal.ts';
import { API_URL, MAP_URL, PORTAL_URL } from './support/stack.ts';
import { FIRST_ORG_ID } from './support/web-fixtures.ts';
import { inventedMap, tickNamed } from './support/wayfinding.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const MAP_NAME = `ZZ wayfinding ${runId}`;
const PUBLIC_TITLE = `Yard ${runId}`;
const LINK_LABEL = `ZZ gate sign ${runId}`;
const CONFIRMATION =
  'This map shows only what visitors should see, and its routes are safe to follow.';

let editor: OperatorSession;
let admin: OperatorSession;
let mapId = '';
let token = '';

/** The public route, as a phone calls it: the token alone, no cookie, no Origin. */
async function openLink(value: string): Promise<Response> {
  return fetch(`${API_URL}/map/v1/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: value }),
  });
}

test.beforeAll(async ({ browser }) => {
  editor = await operatorSession(browser, 'editor');
  admin = await operatorSession(browser, 'admin');
  await watchCspViolations(editor.page);
  await watchCspViolations(admin.page);
  const session = (await (await editor.api.get('/api/session')).json()) as {
    organization: { id: string };
    features: { webPages: boolean; wayfinding: boolean };
  };
  expect(session.organization.id, 'the Editor is a member of the first organisation').toBe(
    FIRST_ORG_ID,
  );
  expect(session.features.wayfinding, 'global set-up switched wayfinding on').toBe(true);
});

test.afterAll(async () => {
  await editor?.context.close();
  await admin?.context.close();
});

test('an Editor creates a map from Apps › Wayfinding and imports a file the browser checked first', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps`);
  await page.getByTestId('apps-wayfinding').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Wayfinding' })).toBeVisible();

  await page.getByTestId('wayfinding-create').first().click();
  const create = page.getByTestId('wayfinding-create-dialog');
  await create.getByTestId('wayfinding-create-name').fill(MAP_NAME);
  await create.getByTestId('wayfinding-create-title').fill(PUBLIC_TITLE);
  await create.getByTestId('wayfinding-create-submit').click();
  await expect(page.getByRole('heading', { level: 1, name: MAP_NAME })).toBeVisible();
  mapId = new URL(page.url()).pathname.split('/').pop() ?? '';
  expect(mapId).toMatch(/^[0-9a-f-]{36}$/);

  await page.getByTestId('wayfinding-import').click();
  const dialog = page.getByTestId('wayfinding-import-dialog');
  await dialog.getByTestId('wayfinding-import-file').setInputFiles({
    name: 'yard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(inventedMap()), 'utf8'),
  });
  await expect(dialog.getByTestId('wayfinding-import-summary')).toHaveText(
    'Visitors would see 2 places on 1 level, 1 path. Some features are hidden from them.',
  );
  await dialog.getByTestId('wayfinding-import-submit').click();
  await expect(dialog).toBeHidden();

  // A draft, which visitors do not see; the Editor may not publish it (W4).
  await expect(page.getByTestId('wayfinding-visitors-see')).toHaveText(
    'Nothing: no version is published',
  );
  await expect(page.getByTestId('wayfinding-draft-waiting')).toHaveText(
    'A draft is not published yet: visitors do not see it. An Admin or Owner publishes it.',
  );
  await expect(page.getByTestId('wayfinding-version-publish')).toHaveCount(0);
  expect(await cspViolations(page)).toEqual([]);
});

test('an Admin publishes the draft after seeing what visitors will see and confirming the sentence of W4', async () => {
  const { page } = admin;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await expect(page.getByRole('heading', { level: 1, name: MAP_NAME })).toBeVisible();
  await page.getByTestId('wayfinding-version-publish').click();
  const dialog = page.getByTestId('wayfinding-publish-dialog');
  await expect(dialog.getByText(PUBLIC_TITLE)).toBeVisible();
  const submit = dialog.getByTestId('wayfinding-publish-submit');
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await tickNamed(dialog);
  await dialog.getByTestId('wayfinding-publish-walked').click();
  await dialog.getByText(CONFIRMATION).click();
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('wayfinding-visitors-see')).toContainText('The version imported');

  // The audit row records the publish with the code of the sentence confirmed, and no name.
  const audit = (await (await admin.api.get('/api/audit?limit=20&category=wayfinding')).json()) as {
    items: { action: string; objectId: string | null; detail: Record<string, unknown> | null }[];
  };
  const published = audit.items.find(
    (event) => event.action === 'wayfinding.publish' && event.objectId === mapId,
  );
  expect(published?.detail).toMatchObject({ confirmation: 'public_and_safe_1' });
  expect(JSON.stringify(published)).not.toContain(PUBLIC_TITLE);
  expect(await cspViolations(page)).toEqual([]);
});

/** Imports a file, publishes the draft it makes, and returns what the publish dialog said goes. */
async function importAndPublish(page: Page, map: unknown): Promise<string> {
  await page.getByTestId('wayfinding-import').click();
  const dialog = page.getByTestId('wayfinding-import-dialog');
  await dialog.getByTestId('wayfinding-import-file').setInputFiles({
    name: 'yard-2.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(map), 'utf8'),
  });
  await dialog.getByTestId('wayfinding-import-submit').click();
  await expect(dialog).toBeHidden();
  await page.getByTestId('wayfinding-version-publish').click();
  return confirmPublish(page);
}

async function confirmPublish(page: Page): Promise<string> {
  const dialog = page.getByTestId('wayfinding-publish-dialog');
  // What else changes is whole once every reading has ended, which is when the confirmation can
  // be given: until then the section says "Reading…" and names no place.
  await expect(dialog.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
  const effects = (await dialog.getByTestId('wayfinding-publish-effects').textContent()) ?? '';
  await dialog.getByText(CONFIRMATION).click();
  await dialog.getByTestId('wayfinding-publish-submit').click();
  await expect(dialog).toBeHidden();
  return effects;
}

test('an Admin publishes the first version again after a second one, and an Editor downloads it', async () => {
  const { page } = admin;
  const second = inventedMap() as { places: { features: { properties: { ref: string } }[] } };
  second.places.features = second.places.features.filter((f) => f.properties.ref !== 'kiosk');
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  expect(await importAndPublish(page, second)).toContain('Visitor kiosk');

  const again = page.getByTestId('wayfinding-version-publish-again');
  await expect(again).toHaveCount(1);
  await again.click();
  await expect(
    page.getByRole('heading', { name: `Publish an earlier version of ${MAP_NAME}?` }),
  ).toBeVisible();
  // The kiosk comes back, so somebody has to have walked to it.
  await page.getByTestId('wayfinding-publish-walked').click();
  expect(await confirmPublish(page)).not.toContain('Visitor kiosk');
  const list = (await (await admin.api.get(`/api/wayfinding/maps/${mapId}/versions`)).json()) as {
    items: { status: string; importedAt: string }[];
  };
  const oldest = [...list.items].sort((a, b) => a.importedAt.localeCompare(b.importedAt));
  expect(oldest.map((version) => version.status)).toEqual(['published', 'earlier']);
  expect(await cspViolations(page)).toEqual([]);

  const { page: mine } = editor;
  await mine.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  const published = mine
    .getByTestId(/^wayfinding-version-[0-9a-f]{8}-/)
    .filter({ has: mine.getByText('Published', { exact: true }) });
  await published.getByTestId('wayfinding-version-menu').click();
  await mine.getByRole('menuitem', { name: 'Download map' }).click();
  const dialog = mine.getByTestId('wayfinding-export-dialog');
  await expect(dialog.getByTestId('wayfinding-export-hidden')).toBeVisible();
  const saved = async () => {
    const download = mine.waitForEvent('download');
    await dialog.getByTestId('wayfinding-export-submit').click();
    const file = await download;
    return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
  };
  const geojson = await saved();
  expect(geojson.name).toMatch(/^wayfinding-map-\d{4}-\d\d-\d\d-[0-9a-f]{8}\.geojson$/);
  const whole = JSON.parse(geojson.bytes.toString('utf8')) as {
    type: string;
    features: { properties: { layer: string } }[];
  };
  expect(whole.type).toBe('FeatureCollection');
  const { format, ...layers } = inventedMap() as {
    format: number;
    [layer: string]: unknown;
  };
  expect(whole).toMatchObject({ format });
  for (const [layer, collection] of Object.entries(layers)) {
    const features = whole.features
      .filter(({ properties }) => properties.layer === layer)
      .map(({ properties: { layer: _, ...properties }, ...feature }) => ({
        ...feature,
        properties,
      }));
    expect({ type: 'FeatureCollection', features }).toEqual(collection);
  }

  await dialog.getByRole('radio', { name: 'IMDF' }).check();
  await dialog.getByTestId('wayfinding-export-category').selectOption('businesscampus');
  await dialog.getByTestId('wayfinding-export-address').fill('1 Made Up Street');
  await dialog.getByTestId('wayfinding-export-locality').fill('Nowhere');
  const imdf = await saved();
  expect(imdf.name).toMatch(/^wayfinding-map-\d{4}-\d\d-\d\d-[0-9a-f]{8}-imdf\.zip$/);
  expect(imdf.bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
  await expect(dialog.getByTestId('wayfinding-export-left-out')).toContainText('Paths: 2');
  expect(await cspViolations(mine)).toEqual([]);
});

test('an Editor makes a link, sees its address and code, and revokes it; the public route follows', async () => {
  const { page } = editor;
  const mapHostRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(MAP_URL)) mapHostRequests.push(request.url());
  });
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await expect(page.getByRole('heading', { level: 1, name: MAP_NAME })).toBeVisible();
  await page.getByTestId('wayfinding-make-link').click();
  const make = page.getByTestId('wayfinding-link-dialog');
  await make.getByTestId('wayfinding-link-label').fill(LINK_LABEL);
  await make.getByTestId('wayfinding-link-submit').click();

  const code = page.getByTestId('wayfinding-code-dialog');
  await expect(code).toBeVisible();
  const address = (await code.getByTestId('wayfinding-code-address').textContent()) ?? '';
  expect(address.startsWith(`${MAP_URL}/#t=`)).toBe(true);
  token = address.slice(`${MAP_URL}/#t=`.length);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await expect(code.getByTestId('wayfinding-code-host')).toHaveText(new URL(MAP_URL).host);
  await expect(code.getByTestId('wayfinding-code-qr')).toBeVisible();
  expect(await code.getByTestId('wayfinding-code-qr').locator('path').getAttribute('d')).toMatch(
    /^M\d/,
  );
  // The dialog's own icon and its footer are both "Close" (as in closeAddMedia).
  await code.getByRole('button', { name: 'Close' }).first().click();
  await expect(code).toBeHidden();
  await expect(code.getByTestId('wayfinding-code-address')).toHaveCount(0);
  // The list names the link by its label; its token is shown only beside its address.
  await expect(page.getByText(LINK_LABEL)).toBeVisible();
  expect(await page.locator('main').textContent()).not.toContain(token);

  // The link opens the published map on the public route, and the code drew nothing from the host.
  const opened = await openLink(token);
  expect(opened.status).toBe(200);
  expect(((await opened.json()) as { publicTitle: string }).publicTitle).toBe(PUBLIC_TITLE);
  expect(mapHostRequests).toEqual([]);

  await page.getByRole('button', { name: `Actions for ${LINK_LABEL}` }).click();
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  await page.getByTestId('wayfinding-revoke-dialog-confirm').click();
  await expect(
    page
      .getByTestId(/^wayfinding-link-/)
      .filter({ hasText: LINK_LABEL })
      .getByText('Revoked'),
  ).toBeVisible();
  expect((await openLink(token)).status).toBe(404);
  expect(await cspViolations(page)).toEqual([]);
});

test('an Editor downloads the places as a CSV file and updates the map from it', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  const download = page.waitForEvent('download');
  await page.getByTestId('wayfinding-place-list-download').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('map-places.csv');
  const list = await readFile(await file.path(), 'utf8');
  expect(list).toContain('"plant","","Ground","","Plant room","room"');

  await page.getByTestId('wayfinding-place-list-open').click();
  const dialog = page.getByTestId('wayfinding-place-list-dialog');
  await dialog.getByTestId('wayfinding-place-list-file').setInputFiles({
    name: 'rooms.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      list.replace('"Visitor kiosk"', '"Welcome desk"').replace('"Plant room"', '"Pump room"'),
      'utf8',
    ),
  });
  await expect(dialog.getByTestId('wayfinding-place-list-summary')).toHaveText(
    '2 places change. 1 row says nothing new.',
  );
  await expect(dialog.getByText('New name: Welcome desk')).toBeVisible();
  await dialog.getByTestId('wayfinding-place-list-submit').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('wayfinding-draft-waiting')).toBeVisible();

  const { items } = (await (
    await editor.api.get(`/api/wayfinding/maps/${mapId}/versions`)
  ).json()) as { items: { id: string; status: string }[] };
  // The list's draft, the second version, and the first one, published again above.
  expect(items.map((version) => version.status)).toEqual(['draft', 'earlier', 'published']);
  const stored = (await (
    await editor.api.get(`/api/wayfinding/maps/${mapId}/versions/${items[0]?.id ?? ''}/document`)
  ).json()) as { places: { features: { properties: Record<string, unknown> }[] } };
  expect(
    stored.places.features.map(({ properties }) => [properties['name'], properties['audience']]),
  ).toEqual([
    ['Front gate', 'public'],
    ['Welcome desk', 'public'],
    ['Pump room', 'hidden'],
  ]);
  expect(await cspViolations(page)).toEqual([]);
});

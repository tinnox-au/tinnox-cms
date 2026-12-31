/**
 * The wayfinding journey, from an import to a route on a phone (CMS-116, step 2.7 of
 * docs/wayfinding-plan.md): what 26-wayfinding-portal.spec.ts does through the portal, followed
 * on to the visitor. The map page's public build is served on its own origin, MAP_URL, which is
 * the API's MAP_ORIGIN, and forwards only /map/v1/* to the API (tests/playwright.config.ts).
 *
 * 1. An Editor imports the invented shopping centre (apps/wayfinding-web/dev-map-v2).
 * 2. An Admin publishes it with the confirmation of W4.
 * 3. An Editor makes a link that starts at the Main Gate.
 * 4. An emulated phone opens the link's address on the map page: it shows the public title and
 *    the host, and gives a route from the gate to a café, with no Content-Security-Policy
 *    violation.
 * 5. An Editor renames a shop and changes its hours in the place editor (step 5.1). The phone
 *    keeps the old name until an Admin publishes the draft, then shows the new one.
 * 6. Two members change places at once: the second save is refused, put on the first one's draft,
 *    and the newest draft then holds both changes.
 * 7. The Editor closes Lift A (step 5.2): the phone that opens the link is routed by Lift B and
 *    told that something is closed, and by Lift A again after "End now", with no publish.
 * 8. An Editor adds a place in the place editor (CMS-211), an Admin sees it named as newly public
 *    and publishes it, and the phone finds it by search and gets a route to it.
 * 9. The link is revoked, and the same address shows the fixed sentence for a link that does not
 *    open a map.
 *
 * The map is INVENTED (made-up names around longitude 135, latitude -30): no real map enters the
 * repository.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { cspViolations, watchCspViolations } from './support/portal.ts';
import { MAP_URL, PORTAL_URL } from './support/stack.ts';
import { tickNamed } from './support/wayfinding.ts';

test.describe.configure({ mode: 'serial' });

const SHOPPING_CENTRE = readFileSync(
  new URL('../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
  'utf8',
);
const runId = randomUUID().slice(0, 8);
const MAP_NAME = `ZZ shopping centre ${runId}`;
const PUBLIC_TITLE = `Centre ${runId}`;
const LINK_LABEL = `ZZ main gate sign ${runId}`;
const CONFIRMATION =
  'This map shows only what visitors should see, and its routes are safe to follow.';
/** The page's fixed sentence for a link that does not open a map (core/page-messages.ts). */
const NOT_ANSWERING = 'This link does not open a map';

let editor: OperatorSession;
let admin: OperatorSession;
let phone: BrowserContext;
let mapId = '';
let address = '';

test.beforeAll(async ({ browser }) => {
  editor = await operatorSession(browser, 'editor');
  admin = await operatorSession(browser, 'admin');
  await watchCspViolations(editor.page);
  await watchCspViolations(admin.page);
  // A phone: Chromium with a phone's screen, touch and user agent. No cookie of the portal.
  phone = await browser.newContext({ ...devices['Pixel 7'] });
});

test.afterAll(async () => {
  await editor?.context.close();
  await admin?.context.close();
  await phone?.close();
});

/** A new tab on the phone, watched for policy violations from its first script on. */
async function phonePage(): Promise<Page> {
  const page = await phone.newPage();
  await watchCspViolations(page);
  return page;
}

test('an Editor imports the invented shopping centre', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding`);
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
    name: 'shopping-centre.json',
    mimeType: 'application/json',
    buffer: Buffer.from(SHOPPING_CENTRE, 'utf8'),
  });
  // The browser checked it: the plant room is hidden from visitors.
  await expect(dialog.getByTestId('wayfinding-import-summary')).toContainText(
    'Some features are hidden from them.',
  );
  await dialog.getByTestId('wayfinding-import-submit').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('wayfinding-draft-waiting')).toBeVisible();
  expect(await cspViolations(page)).toEqual([]);
});

test('an Admin publishes it with the confirmation of W4', async () => {
  const { page } = admin;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await expect(page.getByRole('heading', { level: 1, name: MAP_NAME })).toBeVisible();
  await page.getByTestId('wayfinding-version-publish').click();
  const dialog = page.getByTestId('wayfinding-publish-dialog');
  // Exactly: getByText matches a part of the text in any case, and the dialog's heading,
  // "Publish ZZ shopping centre <run>?", holds the title "Centre <run>" too.
  await expect(dialog.getByText(PUBLIC_TITLE, { exact: true })).toBeVisible();
  await tickNamed(dialog);
  await dialog.getByTestId('wayfinding-publish-walked').click();
  await dialog.getByText(CONFIRMATION).click();
  await dialog.getByTestId('wayfinding-publish-submit').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('wayfinding-visitors-see')).toContainText('The version imported');
  expect(await cspViolations(page)).toEqual([]);
});

test('an Editor makes a link that starts at the Main Gate', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await expect(page.getByRole('heading', { level: 1, name: MAP_NAME })).toBeVisible();
  await page.getByTestId('wayfinding-make-link').click();
  const make = page.getByTestId('wayfinding-link-dialog');
  await make.getByTestId('wayfinding-link-label').fill(LINK_LABEL);
  // The starting places are those of the published public part, read from the server.
  await expect(make.getByTestId('wayfinding-link-start')).toBeEnabled();
  await make.getByTestId('wayfinding-link-start').selectOption('gate');
  await make.getByTestId('wayfinding-link-submit').click();
  const code = page.getByTestId('wayfinding-code-dialog');
  await expect(code).toBeVisible();
  address = (await code.getByTestId('wayfinding-code-address').textContent()) ?? '';
  expect(address).toMatch(new RegExp(`^${MAP_URL}/#t=[A-Za-z0-9_-]{43}$`));
  await code.getByRole('button', { name: 'Close' }).first().click();
  await expect(code).toBeHidden();
  expect(await cspViolations(page)).toEqual([]);
});

test('a phone opens the link on the map page and gets a route from the gate to a café', async () => {
  const page = await phonePage();
  const opens: number[] = [];
  page.on('response', (response) => {
    if (response.url() === `${MAP_URL}/map/v1/open`) opens.push(response.status());
  });
  await page.goto(address);
  // The page names the map and the host it is on, so a visitor can check what a code opened.
  await expect(page.locator('#page-title')).toHaveText(PUBLIC_TITLE);
  await expect(page.locator('#page-host')).toHaveText(new URL(MAP_URL).host);
  // The link starts at the Main Gate, so the page asks only where the visitor is going.
  await expect(page.locator('#start-name')).toHaveText('Main Gate');
  await page.locator('#destination-search').fill('Bean Theory');
  await page.locator('#destination-picker button.place[data-ref="shop-g-s04"]').click();
  await expect(page.locator('#destination-name')).toHaveText('Bean Theory');
  await expect(page.locator('#steps-panel')).toBeVisible();
  await expect(page.locator('#summary-distance')).toHaveText(/\d/);
  expect(await page.locator('#steps > li').count()).toBeGreaterThan(1);
  await expect(page.locator('#problems')).toBeHidden();
  expect(opens).toEqual([200]);
  expect(await cspViolations(page)).toEqual([]);
  await page.close();
});

test('an Editor renames a shop and changes its hours, an Admin publishes, and the phone shows the new name', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await page.getByTestId('wayfinding-edit-places').click();
  await expect(
    page.getByRole('heading', { level: 1, name: `Edit places of ${MAP_NAME}` }),
  ).toBeVisible();
  await page.getByTestId('places-search').fill('bean');
  await page
    .getByTestId('places-list')
    .getByRole('button', { name: /Bean Theory/ })
    .click();
  await page.getByTestId('place-name').fill('Night Owl Coffee');
  await page.getByTestId('place-hours').fill('Every day 7 am to 11 pm');
  await expect(page.getByTestId('places-changes').getByRole('listitem')).toHaveCount(2);
  // The room drawn for the shop follows its name, and the page says so before the save.
  await expect(page.getByTestId('places-warning')).toContainText(
    'The room “Bean Theory” (Ground) is renamed “Night Owl Coffee” with its place.',
  );
  await page.getByTestId('places-save').click();
  await expect(page.getByRole('heading', { level: 1, name: MAP_NAME, exact: true })).toBeVisible();
  await expect(page.getByTestId('wayfinding-draft-waiting')).toBeVisible();
  // An Editor makes nothing public: the button to publish is not theirs, and the link still
  // answers with the published version.
  await expect(page.getByTestId('wayfinding-version-publish')).toHaveCount(0);
  const before = await phonePage();
  await before.goto(address);
  await before.locator('#destination-search').fill('Bean Theory');
  await expect(
    before.locator('#destination-picker button.place[data-ref="shop-g-s04"]'),
  ).toContainText('Bean Theory');
  await before.close();
  // The draft holds the hours: it is where the next edit starts.
  await page.getByTestId('wayfinding-edit-places').click();
  await page.getByTestId('places-search').fill('night owl');
  await page
    .getByTestId('places-list')
    .getByRole('button', { name: /Night Owl/ })
    .click();
  await expect(page.getByTestId('place-hours')).toHaveValue('Every day 7 am to 11 pm');
  expect(await cspViolations(page)).toEqual([]);

  await admin.page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await admin.page.getByTestId('wayfinding-version-publish').first().click();
  const dialog = admin.page.getByTestId('wayfinding-publish-dialog');
  await expect(
    dialog.getByText('No place becomes public that visitors do not see now'),
  ).toBeVisible();
  // The shop's new name, and the room drawn for it, which got it with the shop (T24): no room
  // is left under the old one.
  await expect(dialog.getByTestId('wayfinding-publish-relabelled')).toContainText(
    'Night Owl Coffee',
  );
  await expect(dialog.getByTestId('wayfinding-publish-relabelled-areas')).toContainText(
    '“Bean Theory” (Ground) → “Night Owl Coffee” (Ground)',
  );
  await expect(dialog.getByTestId('wayfinding-publish-rooms')).toHaveCount(0);
  await dialog.getByText(CONFIRMATION).click();
  await dialog.getByTestId('wayfinding-publish-submit').click();
  await expect(dialog).toBeHidden();

  // The same link, and the same reference of the shop: only its name is new.
  const visitor = await phonePage();
  await visitor.goto(address);
  await visitor.locator('#destination-search').fill('Night Owl');
  await visitor.locator('#destination-picker button.place[data-ref="shop-g-s04"]').click();
  await expect(visitor.locator('#destination-name')).toHaveText('Night Owl Coffee');
  await expect(visitor.locator('#steps-panel')).toBeVisible();
  expect(await cspViolations(visitor)).toEqual([]);
  await visitor.close();
});

test('two members change places at once, and neither loses the other’s work', async () => {
  const [first, second] = [editor.page, admin.page];
  const rename = async (page: Page, from: string, to: string) => {
    await page.getByTestId('places-search').fill(from);
    await page.getByTestId('places-list').getByRole('button', { name: from }).click();
    await page.getByTestId('places-search').fill('');
    await page.getByTestId('place-name').fill(to);
  };
  for (const page of [first, second]) {
    await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}/places`);
    await expect(page.getByTestId('places-list')).toBeVisible();
  }
  const published = await first.getByTestId('places-start-from').inputValue();
  await rename(second, 'Volt Mobile', 'Second member’s shop');
  await second.getByTestId('places-save').click();
  await expect(second.getByTestId('wayfinding-draft-waiting')).toBeVisible();

  await rename(first, 'Orbit Toys', 'First member’s shop');
  await first.getByTestId('places-save').click();
  await expect(first.getByTestId('places-put-on-newest')).toBeVisible();
  // The other member's draft opens under the change, which is still here.
  await first.getByTestId('places-put-on-newest').click();
  await expect(first.getByTestId('places-put-on-newest')).toBeHidden();
  await expect(first.getByTestId('places-start-from')).not.toHaveValue(published);
  await expect(first.getByTestId('places-list')).toContainText('Second member’s shop');
  await expect(first.getByTestId('places-changes')).toContainText('First member’s shop');
  await first.getByTestId('places-save').click();
  await expect(first.getByTestId('wayfinding-draft-waiting')).toBeVisible();

  // The newest draft holds both.
  await first.getByTestId('wayfinding-edit-places').click();
  await expect(first.getByTestId('places-list')).toContainText('Second member’s shop');
  await expect(first.getByTestId('places-list')).toContainText('First member’s shop');
  expect(await cspViolations(first)).toEqual([]);
});

/** Opens the link and asks for the step-free way up to Alder Outfitters; the steps it gives. */
async function stepFreeSteps(): Promise<{ steps: string; note: string }> {
  const page = await phonePage();
  await page.goto(address);
  await expect(page.locator('#start-name')).toHaveText('Main Gate');
  await page.locator('#destination-search').fill('Alder Outfitters');
  await page.locator('#destination-picker button.place[data-ref="shop-l1-s01"]').click();
  await page.locator('#mode label[data-mode="step_free"]').click();
  await expect(page.locator('#steps')).toContainText('Lift');
  const steps = await page.locator('#steps').innerText();
  const note = page.locator('#closure-note');
  const said = (await note.isVisible()) ? await note.innerText() : '';
  expect(await cspViolations(page)).toEqual([]);
  await page.close();
  return { steps, note: said };
}

test('an Editor closes a lift: a phone is routed by the other one, and back after "End now"', async () => {
  const before = await stepFreeSteps();
  expect(before.steps).toContain('Lift A');
  expect(before.note).toBe('');

  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await page.getByTestId('wayfinding-close-something').click();
  const dialog = page.getByTestId('wayfinding-closure-dialog');
  // By its box: the picture of the level names the lift too.
  await dialog
    .getByRole('checkbox', { name: 'Lift A (lift, Car park, Ground, Level 1 and Level 2)' })
    .check();
  await dialog.getByTestId('wayfinding-closure-reason').selectOption('lift_out_of_service');
  // Tomorrow at this browser's wall clock: the map has no site, so the times are in its zone.
  const until = await page.evaluate(() => {
    const at = new Date();
    at.setDate(at.getDate() + 1);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${String(at.getFullYear())}-${two(at.getMonth() + 1)}-${two(at.getDate())}T12:00`;
  });
  await dialog.getByTestId('wayfinding-closure-until').fill(until);
  await dialog.getByTestId('wayfinding-closure-submit').click();
  // Said before it is saved, and nothing to confirm: Lift B still goes everywhere.
  // It is on screen, not below the fold: the button that asked now saves.
  await expect(
    dialog.getByText('Step-free: all 120 places can still be reached and left.'),
  ).toBeInViewport();
  await dialog.getByTestId('wayfinding-closure-submit').click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row').filter({ hasText: 'Lift A' });
  await expect(row).toContainText('Closed now');

  const during = await stepFreeSteps();
  expect(during.steps).toContain('Lift B');
  expect(during.steps).not.toContain('Lift A');
  expect(during.note).toBe(
    'Some paths are closed for now (a lift out of service). Routes go around them. Follow the signs.',
  );

  await row.getByTestId('wayfinding-closure-end').click();
  await page.getByTestId('wayfinding-end-closure-confirm').click();
  await expect(row).toContainText('Ended by hand');
  expect(await stepFreeSteps()).toEqual(before);
  expect(await cspViolations(page)).toEqual([]);
});

test('an Editor adds a place, an Admin publishes it, and a phone finds it and is led to it', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}/places`);
  await page.getByTestId('places-search').fill('night owl');
  await page.getByTestId('places-list').getByRole('button', { name: 'Night Owl' }).click();
  // By the keyboard's way: put down where the chosen shop stands.
  await page.getByTestId('places-add').click();
  await page.getByTestId('places-put').click();
  await expect(page.getByTestId('place-name')).toBeFocused();
  await page.getByTestId('place-name').fill('Harbour Tea Room');
  await page.getByTestId('place-kind').selectOption('cafe');
  await page.getByTestId('place-category').selectOption('food');
  await page.getByRole('radio', { name: 'Visitors' }).check();
  await expect(page.getByTestId('places-changes').getByRole('listitem')).toHaveCount(1);
  await expect(page.getByTestId('places-public')).toContainText(
    'Visitors will see “Harbour Tea Room” (Ground) once this version is published.',
  );
  await page.getByTestId('places-save').click();
  await expect(page.getByTestId('wayfinding-draft-waiting')).toBeVisible();
  expect(await cspViolations(page)).toEqual([]);

  await admin.page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await admin.page.getByTestId('wayfinding-version-publish').first().click();
  const dialog = admin.page.getByTestId('wayfinding-publish-dialog');
  await expect(
    dialog.getByText('1 place becomes public that visitors do not see now'),
  ).toBeVisible();
  await expect(dialog.getByText('Harbour Tea Room').first()).toBeVisible();
  await dialog.getByTestId('wayfinding-publish-walked').click();
  await dialog.getByText(CONFIRMATION).click();
  await dialog.getByTestId('wayfinding-publish-submit').click();
  await expect(dialog).toBeHidden();

  const visitor = await phonePage();
  await visitor.goto(address);
  await visitor.locator('#destination-search').fill('Harbour Tea');
  await visitor
    .locator('#destination-picker button.place[data-ref^="place-"]')
    .filter({ hasText: 'Harbour Tea Room' })
    .click();
  await expect(visitor.locator('#destination-name')).toHaveText('Harbour Tea Room');
  await expect(visitor.locator('#steps-panel')).toBeVisible();
  await expect(visitor.locator('#summary-distance')).toHaveText(/\d/);
  expect(await visitor.locator('#steps > li').count()).toBeGreaterThan(1);
  expect(await cspViolations(visitor)).toEqual([]);
  await visitor.close();
});

test('once the link is revoked, the same address shows the sentence for a link that does not open', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding/${mapId}`);
  await page.getByRole('button', { name: `Actions for ${LINK_LABEL}` }).click();
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  await page.getByTestId('wayfinding-revoke-dialog-confirm').click();
  await expect(
    page
      .getByTestId(/^wayfinding-link-/)
      .filter({ hasText: LINK_LABEL })
      .getByText('Revoked'),
  ).toBeVisible();

  const visitor = await phonePage();
  await visitor.goto(address);
  await expect(visitor.locator('#problems-heading')).toHaveText(NOT_ANSWERING);
  await expect(visitor.locator('#problems')).toBeVisible();
  await expect(visitor.locator('#steps-panel')).toBeHidden();
  // Nothing of the map reached the page: not its title, not a place.
  expect(await visitor.locator('body').innerText()).not.toContain(PUBLIC_TITLE);
  expect(await visitor.locator('body').innerText()).not.toContain('Bean Theory');
  expect(await cspViolations(visitor)).toEqual([]);
  await visitor.close();
});

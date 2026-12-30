/**
 * Stage B, slice 4 in the real portal (docs/portal-v2/stage-b.md, slice 4, sections 7 and 8):
 * an operator creates a layout through the UI only, by keyboard, sets its band height and sees
 * the zones' pixel sizes on several screen shapes, assigns it on a screen's page, pushes it, and
 * is told why a layout in use and a playlist a layout uses cannot be deleted; then assigns and
 * pushes it from the layout's own page. Playlists, the Ticker app and the screens are set up
 * through the API. What a player does with the layout is the journey of 13.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import {
  assignFromEditor,
  assignLayoutOnScreenPage,
  closePushDialog,
  cspViolations,
  expectNoWebStorage,
  notifications,
  openScreenPage,
  pageHeading,
  pushFromHeader,
  pushRow,
  saveLayout,
  scrollsSideways,
  watchCspViolations,
} from './support/portal.ts';
import { PORTAL_URL } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const layoutName = `ZZ layout ${runId}`;
const mainName = `ZZ layout main ${runId}`;
const bandName = `ZZ layout band ${runId}`;
const screenName = `ZZ layout screen ${runId}`;
const smallName = `ZZ layout small ${runId}`;

let operator: OperatorSession;
let layoutId = '';
let mainId = '';
let bandId = '';
let displayId = '';

interface StoredLayout {
  name: string;
  zones: {
    name?: string | null;
    playlist: { id: string };
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
}

async function storedLayout(id: string): Promise<StoredLayout> {
  const response = await operator.api.get(`/api/layouts/${id}`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as StoredLayout;
}

/** The preset's two zones as the API stores them: the main zone over a band of `percent`. */
function presetZones(percent: number): StoredLayout['zones'] {
  const band = percent * 100;
  return [
    { playlist: { id: mainId }, x: 0, y: 0, width: 10_000, height: 10_000 - band },
    { playlist: { id: bandId }, x: 0, y: 10_000 - band, width: 10_000, height: band },
  ];
}

async function assignedContent(): Promise<{
  assignedPlaylist: { id: string } | null;
  assignedSchedule: { id: string } | null;
  assignedLayout: { id: string; mainPlaylist: { id: string } } | null;
}> {
  const response = await operator.api.get(`/api/displays/${displayId}`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as Awaited<ReturnType<typeof assignedContent>>;
}

test.beforeAll(async ({ browser }) => {
  operator = await operatorSession(browser, 'operator');
  await watchCspViolations(operator.page);
  // Two playlists that can be pushed: a clock for the main zone, a ticker for the band.
  const clock = await operator.api.createApp({
    name: `ZZ layout clock ${runId}`,
    content: {
      type: 'clock',
      settings: {
        hourCycle: '24',
        showSeconds: false,
        textColour: '#ffffff',
        backgroundColour: '#000000',
      },
    },
  });
  const ticker = await operator.api.createApp({
    name: `ZZ layout ticker ${runId}`,
    content: {
      type: 'ticker',
      settings: {
        text: 'Welcome to TINNOX. Opening hours today: 9 am to 5 pm.',
        speed: 'medium',
        textColour: '#ffffff',
        backgroundColour: '#000000',
      },
    },
  });
  mainId = (await operator.api.createPlaylist(mainName)).id;
  bandId = (await operator.api.createPlaylist(bandName)).id;
  await operator.api.savePlaylist(mainId, mainName, [{ appId: clock.id, durationMs: 10_000 }]);
  await operator.api.savePlaylist(bandId, bandName, [{ appId: ticker.id, durationMs: 10_000 }]);
  displayId = (
    await operator.api.createDisplay({ name: screenName, canvas: { width: 1920, height: 1080 } })
  ).id;
  // A small LED screen, for the zone size warning; nothing is assigned to it.
  await operator.api.createDisplay({ name: smallName, canvas: { width: 192, height: 96 } });
});
test.afterAll(async () => {
  await operator.context.close();
});

test('a layout is created through the dialog by keyboard', async () => {
  const page = operator.page;
  await page.goto(`${PORTAL_URL}/layouts`);
  await expect(pageHeading(page, 'Layouts')).toBeVisible();
  // Layouts is a built section now: the sidebar entry carries no "Planned" pill.
  await expect(page.getByRole('link', { name: 'Layouts', exact: true }).first()).toBeVisible();

  // The list layout shows while loading; an empty list then swaps in its own empty state, with
  // a new create button. Focus is put on the button of the layout that stays.
  await expect(
    page
      .getByTestId('layouts-empty')
      .or(page.getByTestId('layouts-count').filter({ hasNotText: 'Loading layouts' })),
  ).toBeAttached();
  await page.getByTestId('layouts-create').focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('layout-create-dialog');
  await expect(dialog).toBeVisible();
  const name = dialog.getByLabel('Name', { exact: true });
  const main = dialog.getByLabel('Main zone playlist');
  const band = dialog.getByLabel('Band playlist');
  // The form arrives once the playlists are read; focus then goes to the name.
  await expect(name).toBeFocused();

  // Enter with nothing filled in: every field says what it needs, and the first takes focus.
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('Enter a name.')).toBeVisible();
  await expect(dialog.getByText('Choose a playlist for the main zone.')).toBeVisible();
  await expect(dialog.getByText('Choose a playlist for the band.')).toBeVisible();
  await expect(name).toBeFocused();

  await page.keyboard.type(layoutName);
  // The starting shape is one stop, on the band.
  await page.keyboard.press('Tab');
  await expect(
    dialog.getByRole('radio', { name: 'Main zone and a band along the bottom' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(main).toBeFocused();
  // A native select is the platform's own control and its keys differ by platform, so the
  // choice is set directly; everything around it is done with the keyboard.
  await main.selectOption({ label: mainName });
  await page.keyboard.press('Tab');
  await expect(band).toBeFocused();
  await band.selectOption({ label: bandName });
  await expect(band).toHaveValue(bandId);
  for (let back = 0; back < 3; back += 1) await page.keyboard.press('Shift+Tab');
  await expect(name).toBeFocused();
  await page.keyboard.press('Enter');

  await page.waitForURL(/\/layouts\/[0-9a-f-]{36}$/);
  layoutId = page.url().split('/').pop() ?? '';
  await expect(notifications(page).getByText('Layout created')).toBeVisible();
  await expect(pageHeading(page, layoutName)).toBeVisible();
  await expect(page.getByLabel('Band height (%)')).toHaveValue('15');
  await expect(page.getByTestId('layout-zone-0-playlist')).toHaveValue(mainId);
  await expect(page.getByTestId('layout-zone-1-playlist')).toHaveValue(bandId);
  await expect(page.getByTestId('layout-save-state')).toHaveText('Saved');
  expect(await storedLayout(layoutId)).toMatchObject({ name: layoutName, zones: presetZones(15) });
});

test('a zone without a playlist is refused, and the summary leads to its select', async () => {
  const page = operator.page;
  // Every control of a zone is named by its group.
  await expect(page.getByRole('group', { name: 'Main zone' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Band' })).toBeVisible();
  const bandSelect = page.getByTestId('layout-zone-1-playlist');
  await bandSelect.selectOption({ label: 'Choose a playlist' });
  await expect(page.getByTestId('layout-zone-1-open')).toHaveCount(0);
  await expect(page.getByTestId('layout-save-state')).toHaveText('Unsaved changes');

  await page.getByTestId('layout-save').click();
  const summary = page.getByTestId('layout-error-summary');
  await expect(summary).toBeFocused();
  await expect(summary).toContainText('Band: Choose a playlist.');
  await summary.getByRole('link', { name: 'Band: Choose a playlist.' }).click();
  await expect(bandSelect).toBeFocused();
  await expect(bandSelect).toHaveAttribute('aria-invalid', 'true');

  await bandSelect.selectOption({ label: bandName });
  await expect(page.getByTestId('layout-zone-1-open')).toHaveAttribute(
    'href',
    `/playlists/${bandId}`,
  );
  await expect(summary).toHaveCount(0);
  await expect(page.getByTestId('layout-save-state')).toHaveText('Saved');
  // Nothing was sent.
  expect(await storedLayout(layoutId)).toMatchObject({ zones: presetZones(15) });
});

test('the band height is raised by keyboard, and the preview gives the pixel sizes', async () => {
  const page = operator.page;
  const height = page.getByLabel('Band height (%)');
  await height.focus();
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowUp');
  await expect(height).toHaveValue('20');

  const shape = page.getByTestId('layout-preview-shape');
  const frame = page.getByTestId('layout-preview');
  await expect(shape).toHaveValue('landscape');
  await expect(frame).toHaveAttribute(
    'aria-label',
    /On 1920 × 1080: main zone 1920 × 864 px, band 1920 × 216 px\./,
  );
  await expect(page.getByTestId('layout-preview-zone-0')).toContainText(`Main zone: ${mainName}`);
  await expect(page.getByTestId('layout-preview-zone-1')).toContainText(`Band: ${bandName}`);
  await shape.selectOption({ label: 'Portrait 1080 × 1920' });
  await expect(frame).toHaveAttribute(
    'aria-label',
    /On 1080 × 1920: main zone 1080 × 1536 px, band 1080 × 384 px\./,
  );

  // Each save is answered with the layout's new version, and the next save, without a reload,
  // names that one (D24, step 41c): up to 21% and back down to 20%, three saves in a row.
  const saveAnswer = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        response.url() === `${PORTAL_URL}/api/layouts/${layoutId}`,
    );
  const firstSave = saveAnswer();
  await saveLayout(page);
  await expect(notifications(page).getByText('Layout saved').first()).toBeVisible();
  await expect(
    notifications(page).getByText('Nothing changes on a screen until you push.').first(),
  ).toBeVisible();
  let answer = await firstSave;
  for (const key of ['ArrowUp', 'ArrowDown']) {
    const before = ((await answer.json()) as { updatedAt: string }).updatedAt;
    await height.focus();
    await page.keyboard.press(key);
    const next = saveAnswer();
    await saveLayout(page);
    answer = await next;
    expect(answer.status(), key).toBe(200);
    expect(answer.request().postDataJSON()).toMatchObject({ expectedUpdatedAt: before });
  }
  await expect(height).toHaveValue('20');
  expect(await storedLayout(layoutId)).toMatchObject({ zones: presetZones(20) });

  // The list shows it with its main zone's playlist and its number of zones.
  await page.goto(`${PORTAL_URL}/layouts`);
  const row = page.getByTestId(`layouts-row-${layoutId}`);
  await expect(row).toContainText(mainName);
  await expect(row.getByRole('cell', { name: '2', exact: true })).toBeVisible();
  await expect(row).toContainText('Not assigned');
});

test('a band too thin for a small screen is named in a warning', async () => {
  const page = operator.page;
  await page.goto(`${PORTAL_URL}/layouts/${layoutId}`);
  await page.getByTestId('layout-preview-shape').selectOption({ label: `${smallName} · 192 × 96` });
  const height = page.getByLabel('Band height (%)');
  await height.fill('5');
  const warning = page.getByTestId('layout-preview-warning');
  await expect(warning).toContainText(`On ${smallName} · 192 × 96, the band is 192 × 5 px.`);
  await expect(warning).toContainText('A zone needs at least 16 px each way');

  // Back to the saved height: the warning goes and nothing is left to save.
  await height.fill('20');
  await expect(warning).toHaveCount(0);
  await expect(page.getByTestId('layout-save-state')).toHaveText('Saved');
});

test('LYX-05: the layout is assigned on the screen page, and a push brings the screen up to date', async () => {
  const page = operator.page;
  // Nothing is assigned yet, so the screen page offers "Assign layout".
  await assignLayoutOnScreenPage(page, displayId, layoutName);
  await expect(page.getByTestId('screen-detail-open-layout')).toHaveAttribute(
    'href',
    `/layouts/${layoutId}`,
  );
  await expect(page.getByTestId('screen-detail-main-playlist')).toHaveText(
    `Main zone: ${mainName}`,
  );
  expect(await assignedContent()).toMatchObject({
    assignedPlaylist: null,
    assignedSchedule: null,
    assignedLayout: { id: layoutId, mainPlaylist: { id: mainId } },
  });

  // The screen page has its own push control; the header button is on the list pages.
  await page.goto(`${PORTAL_URL}/layouts`);
  const before = await pushRow(page, displayId);
  await expect(before).toContainText(`Layout: ${layoutName}`);
  // This screen has a change waiting, so the dialog must offer the push and its Cancel.
  await page.getByTestId('push-cancel').click();
  await expect(page.getByTestId('push-dialog-body')).toBeHidden();

  expect(await pushFromHeader(page, [displayId])).toMatch(/Pushed to 1 screen/);
  const after = await pushRow(page, displayId);
  await expect(after).toHaveAttribute('data-state', 'up_to_date');
  await expect(after.getByTestId('push-row-state')).toContainText('Up to date');
  await closePushDialog(page);

  // The layout's editor names the screen, with a link to its page.
  await page.goto(`${PORTAL_URL}/layouts/${layoutId}`);
  await expect(
    page.getByTestId('layout-fact-screens').getByRole('link', { name: screenName }),
  ).toHaveAttribute('href', `/screens/${displayId}`);
});

test('a layout on a screen, and a playlist in a layout, cannot be deleted', async () => {
  const page = operator.page;
  await page.goto(`${PORTAL_URL}/layouts`);
  await expect(page.getByTestId(`layouts-row-${layoutId}`)).toContainText('1 screen');
  await page.getByRole('button', { name: `Actions for ${layoutName}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: `Delete ${layoutName}?` });
  await expect(dialog).toBeVisible();
  // The list knows how many screens have it: the dialog says so before the server is asked.
  await expect(dialog.getByText('Assigned to 1 screen')).toBeVisible();
  await page.getByTestId('layouts-delete-dialog-confirm').click();
  await expect(dialog.getByTestId('layouts-delete-screens')).toContainText(screenName);
  await expect(dialog.getByText('layout_in_use')).toBeVisible();
  await page.getByTestId('layouts-delete-dialog-cancel').click();
  await expect(dialog).toBeHidden();
  await storedLayout(layoutId);

  // The band's playlist: the refusal names the layout and is not offered again.
  await page.goto(`${PORTAL_URL}/playlists`);
  await page.getByTestId('playlists-search').fill(bandName);
  await page.getByRole('button', { name: `Actions for ${bandName}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByTestId('playlists-delete-confirm').click();
  const failures = page.getByTestId('playlists-delete-failures');
  await expect(failures).toContainText(`Used by the layout ${layoutName}.`);
  await expect(failures).toContainText('playlist_in_use');
  await expect(failures).toContainText(
    'Choose another playlist in that layout, then delete the playlist.',
  );
  await expect(page.getByRole('link', { name: 'Go to Layouts' })).toHaveAttribute(
    'href',
    '/layouts',
  );
  await expect(page.getByTestId('playlists-delete-retry')).toHaveCount(0);
  await page.getByTestId('playlists-delete-cancel').click();
  expect((await operator.api.get(`/api/playlists/${bandId}`)).status()).toBe(200);
});

test('assigning a playlist to the screen replaces its layout, and the dialog says so', async () => {
  const page = operator.page;
  await openScreenPage(page, displayId);
  await page.getByTestId('screen-detail-change-content').click();
  await page.getByRole('menuitem', { name: 'Choose a playlist…' }).click();
  const picker = page.getByTestId('screen-detail-playlist-picker');
  await expect(picker).toBeVisible();
  await expect(picker).toContainText(
    'A screen that has a schedule or a layout gets this playlist instead.',
  );
  await picker.getByTestId('screen-detail-playlist-picker-search').fill(mainName);
  await picker.getByRole('radio', { name: mainName }).check();
  await picker.getByTestId('screen-detail-playlist-picker-confirm').click();
  await expect(picker).toBeHidden();
  await expect(notifications(page).getByText(`${mainName} assigned`)).toBeVisible();
  await expect(page.getByTestId('screen-detail-open-layout')).toHaveCount(0);
  expect(await assignedContent()).toMatchObject({
    assignedPlaylist: { id: mainId },
    assignedSchedule: null,
    assignedLayout: null,
  });

  // Free again: the editor says so.
  await page.goto(`${PORTAL_URL}/layouts/${layoutId}`);
  const screens = page.getByTestId('layout-fact-screens');
  await expect(screens).toContainText('Not assigned');
  await expect(page.getByTestId('layout-push-hold')).toContainText(
    'No screen has this layout assigned directly.',
  );
});

test('the layout is assigned and pushed from its own page', async () => {
  const page = operator.page;
  // The screen plays the playlist the last test gave it, or the layout pushed before that would
  // still be on it, with nothing waiting. The page stands where that test left it.
  await operator.api.publish(mainId, displayId);
  await assignFromEditor(page, screenName, 'layout-assign-picker');
  await expect(notifications(page).getByText(`Layout assigned to ${screenName}`)).toBeVisible();
  expect(await assignedContent()).toMatchObject({
    assignedPlaylist: null,
    assignedSchedule: null,
    assignedLayout: { id: layoutId },
  });
  // The page names the screen without a reload, and says that a push is still to come.
  const screens = page.getByTestId('layout-fact-screens');
  await expect(screens.getByRole('link', { name: screenName })).toHaveAttribute(
    'href',
    `/screens/${displayId}`,
  );
  await expect(screens).toContainText('Changes waiting');

  // Held while the draft is unsaved: only the saved layout can be pushed.
  const push = page.getByTestId('layout-assign');
  await page.getByTestId('layout-name').fill(`${layoutName} draft`);
  await expect(push).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('layout-push-hold')).toHaveText(
    'Save the draft first. Only the saved layout can be pushed.',
  );
  await page.getByTestId('layout-name').fill(layoutName);
  await expect(page.getByTestId('layout-push-hold')).toHaveCount(0);

  // The screen that waits for the layout starts ticked, and one press sends it: the push dialog
  // opens on the screens that were chosen and says the result.
  await push.click();
  const picker = page.getByTestId('layout-assign-picker');
  await expect(picker.getByRole('checkbox', { name: screenName })).toBeChecked();
  await expect(picker.getByTestId('layout-assign-picker-alternative')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await picker.getByRole('button', { name: 'Push to 1 screen' }).click();
  const body = page.getByTestId('push-dialog-body');
  await expect(body.getByTestId(`push-row-${displayId}`)).toContainText(`Layout: ${layoutName}`);
  await expect(body.getByTestId('push-summary')).toContainText('Pushed to 1 screen', {
    timeout: 90_000,
  });
  await page.getByTestId('push-done').click();
  await expect(body).toBeHidden();
  await expect(screens).not.toContainText('Changes waiting');

  // The last test of this layout deletes it, so the screen gives it up again.
  const freed = await operator.api.patch(`/api/displays/${displayId}`, { assignedLayoutId: null });
  expect(freed.status(), await freed.text()).toBe(200);
});

test('the layouts pages fit a phone without sideways scrolling', async () => {
  const page = operator.page;
  try {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${PORTAL_URL}/layouts`);
      await expect(pageHeading(page, 'Layouts')).toBeVisible();
      await expect(page.getByTestId(`layouts-row-${layoutId}`)).toBeVisible();
      expect(await scrollsSideways(page), `layouts list at ${String(width)}`).toBe(false);
      await page.goto(`${PORTAL_URL}/layouts/${layoutId}`);
      await expect(page.getByTestId('layout-zone-1-playlist')).toBeVisible();
      await expect(page.getByTestId('layout-preview')).toBeVisible();
      expect(await scrollsSideways(page), `layout editor at ${String(width)}`).toBe(false);
    }
  } finally {
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});

test('an unassigned layout is deleted from its editor', async () => {
  const page = operator.page;
  await page.goto(`${PORTAL_URL}/layouts/${layoutId}`);
  await page.getByRole('button', { name: `More actions for ${layoutName}` }).click();
  await page.getByRole('menuitem', { name: 'Delete layout' }).click();
  await page.getByTestId('layouts-delete-dialog-confirm').click();
  await page.waitForURL(/\/layouts$/);
  await expect(notifications(page).getByText(`${layoutName} deleted`)).toBeVisible();
  await expect(page.getByTestId(`layouts-row-${layoutId}`)).toHaveCount(0);
  expect((await operator.api.get(`/api/layouts/${layoutId}`)).status()).toBe(404);
});

test('zones are sized by their edge fields, split, made main, removed and brought back with Undo, and stored to the basis point', async () => {
  const page = operator.page;
  const { id } = await operator.api.createLayout({
    name: `ZZ layout edges ${runId}`,
    zones: [
      { playlistId: mainId, x: 0, y: 0, width: 10_000, height: 8_500 },
      { playlistId: bandId, x: 0, y: 8_500, width: 10_000, height: 1_500 },
    ],
  });
  await page.goto(`${PORTAL_URL}/layouts/${id}`);
  const zone = (n: number, part: string) => page.getByTestId(`layout-zone-${String(n)}-${part}`);
  const choose = async (n: number, item: string) => {
    await zone(n, 'actions').click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await expect(zone(0, 'bottom')).toHaveValue('85');

  // A third of the height, typed to the hundredth: the preset ends and its band field goes.
  await zone(0, 'bottom').fill('33.33');
  await zone(1, 'top').fill('33.33');
  await expect(page.getByLabel('Band height (%)')).toHaveCount(0);
  await expect(zone(0, 'size')).toContainText('100 × 33.33 %');
  await expect(zone(1, 'size')).toContainText('100 × 66.67 %');

  // Zone 2 halved into columns; the new right half goes last and needs a playlist.
  await choose(1, 'Split into columns');
  await expect(zone(2, 'left')).toHaveValue('50');
  await zone(2, 'playlist').selectOption({ label: bandName });

  // The new zone becomes the main zone; the others keep their order.
  await choose(2, 'Make main zone');
  await expect(zone(0, 'left')).toHaveValue('50');
  await expect(zone(0, 'playlist')).toHaveValue(bandId);

  // The full-width top strip removed: the two zones under it grow up across it.
  await choose(1, 'Remove zone');
  await expect(zone(2, 'playlist')).toHaveCount(0);
  await expect(zone(0, 'top')).toHaveValue('0');
  await expect(zone(1, 'top')).toHaveValue('0');

  await page.getByTestId('layout-undo').click();
  await expect(page.getByTestId('layout-editor-announcer')).toHaveText('Undone: Zone 2 removed.');
  await expect(zone(1, 'bottom')).toHaveValue('33.33');
  await expect(zone(2, 'playlist')).toHaveValue(bandId);

  await saveLayout(page);
  expect(await storedLayout(id)).toMatchObject({
    zones: [
      { playlist: { id: bandId }, x: 5_000, y: 3_333, width: 5_000, height: 6_667 },
      { playlist: { id: mainId }, x: 0, y: 0, width: 10_000, height: 3_333 },
      { playlist: { id: bandId }, x: 0, y: 3_333, width: 5_000, height: 6_667 },
    ],
  });
});

test('a band is resized by dragging the edge it shares with the main zone, and the stored basis points follow', async () => {
  const page = operator.page;
  const { id } = await operator.api.createLayout({
    name: `ZZ layout drag ${runId}`,
    zones: [
      { playlistId: mainId, x: 0, y: 0, width: 10_000, height: 8_500 },
      { playlistId: bandId, x: 0, y: 8_500, width: 10_000, height: 1_500 },
    ],
  });
  await page.goto(`${PORTAL_URL}/layouts/${id}`);
  const band = page.getByTestId('layout-preview-zone-1');
  await band.scrollIntoViewIfNeeded();
  // Clear of the main zone's handle along the shared edge, which is selected at the start.
  await band.click({ position: { x: 8, y: 20 } });
  const handle = page.getByTestId('layout-preview-handle-1-n');
  await expect(handle).toBeVisible();
  const from = await handle.boundingBox();
  const content = await page.getByTestId('layout-preview-content').boundingBox();
  if (from === null || content === null) throw new Error('the handle and the canvas are drawn');

  // Up by a tenth of the content height, in steps: the line snaps to 75 %.
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - content.height / 10, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('layout-zone-1-top')).toHaveValue('75');
  await expect(page.getByTestId('layout-zone-0-bottom')).toHaveValue('75');
  await expect(page.getByTestId('layout-band-percent')).toHaveValue('25');

  await saveLayout(page);
  expect((await storedLayout(id)).zones).toMatchObject(presetZones(25));
});

test('a band is resized by the arrow keys alone, a pixel at a time, and a run of them is one Undo step', async () => {
  const page = operator.page;
  const { id } = await operator.api.createLayout({
    name: `ZZ layout arrows ${runId}`,
    zones: [
      { playlistId: mainId, x: 0, y: 0, width: 10_000, height: 8_500 },
      { playlistId: bandId, x: 0, y: 8_500, width: 10_000, height: 1_500 },
    ],
  });
  await page.goto(`${PORTAL_URL}/layouts/${id}`);
  // The slider comes right after the choice of the shape, by Tab.
  await page.getByLabel('Preview on').focus();
  await page.keyboard.press('Tab');
  const edge = page.getByRole('slider', { name: 'Main zone, bottom edge' });
  await expect(edge).toBeFocused();
  await expect(edge).toHaveAttribute('aria-valuetext', '85 %');

  const top = page.getByTestId('layout-zone-1-top');
  const scrolled = await page.evaluate(() => window.scrollY);
  for (let at = 0; at < 3; at += 1) await page.keyboard.press('ArrowUp');
  await expect(edge).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  // Landscape is 1920 × 1080: from line 918 to line 915.
  await expect(top).toHaveValue('84.72');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(top).toHaveValue('85');
  await expect(edge).toBeFocused();

  await page.keyboard.press('Shift+ArrowUp');
  await expect(top).toHaveValue('84.07');
  await saveLayout(page);
  expect((await storedLayout(id)).zones).toMatchObject([
    { y: 0, height: 8_407 },
    { y: 8_407, height: 1_593 },
  ]);
});

test('a zone is named and an edge set in the pixels of the shape shown, and both are stored', async () => {
  const page = operator.page;
  const { id } = await operator.api.createLayout({
    name: `ZZ layout named ${runId}`,
    zones: [
      { playlistId: mainId, x: 0, y: 0, width: 10_000, height: 8_500 },
      { playlistId: bandId, x: 0, y: 8_500, width: 10_000, height: 1_500 },
    ],
  });
  await page.goto(`${PORTAL_URL}/layouts/${id}`);
  await page.getByTestId('layout-zone-1-name').fill('Ticker');
  await expect(page.getByRole('group', { name: 'Band · Ticker' })).toBeVisible();
  await expect(page.getByTestId('layout-preview-zone-1')).toContainText('Band · Ticker');

  // Landscape is 1920 × 1080: 810 px down is three quarters.
  await page.getByRole('radio', { name: 'Pixels' }).check();
  await expect(page.getByTestId('layout-zone-1-top')).toHaveValue('918');
  await page.getByTestId('layout-zone-1-top').fill('810');
  await page.getByTestId('layout-zone-0-bottom').fill('810');
  await saveLayout(page);

  const [main, band] = presetZones(25);
  expect((await storedLayout(id)).zones).toMatchObject([
    { ...main, name: null },
    { ...band, name: 'Ticker' },
  ]);
  // Per cent again after a reload: the unit is a way to type, not part of the layout.
  await page.reload();
  await expect(page.getByTestId('layout-zone-1-name')).toHaveValue('Ticker');
  await expect(page.getByTestId('layout-zone-1-top')).toHaveValue('75');
});

test('apps chosen for a zone become a playlist with Save, and the playlist it had is unchanged', async () => {
  const page = operator.page;
  const { id } = await operator.api.createLayout({
    name: `ZZ layout fill ${runId}`,
    zones: presetZones(15).map(({ playlist, ...box }) => ({ ...box, playlistId: playlist.id })),
  });
  const read = async (path: string) => {
    const response = await operator.api.get(path);
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()) as unknown;
  };
  const { updatedAt } = (await read(`/api/playlists/${mainId}`)) as { updatedAt: string };
  await page.goto(`${PORTAL_URL}/layouts/${id}`);
  await page.getByTestId('layout-zone-0-fill').click();
  const dialog = page.getByTestId('layout-fill-dialog');
  // The search first: a library with many files shows its apps only after them.
  const search = dialog.getByRole('searchbox', { name: 'Search media and apps' });
  for (const app of [`ZZ layout ticker ${runId}`, `ZZ layout clock ${runId}`]) {
    await search.fill(app);
    await dialog.getByRole('button', { name: `Add ${app}` }).click();
  }
  await page.getByTestId('layout-fill-use').click();
  await expect(dialog).toBeHidden();
  // Nothing is stored before Save, so an Undo or a page left makes no playlist.
  const name = `ZZ layout ticker ${runId} and 1 more · ZZ layout fill ${runId}`;
  const named = async () =>
    ((await read('/api/playlists')) as { items: { name: string }[] }).items.filter(
      (playlist) => playlist.name === name,
    );
  await expect(page.getByTestId('layout-zone-0-playlist').locator('option:checked')).toHaveText(
    name,
  );
  expect(await named()).toEqual([]);

  await saveLayout(page);
  expect(await named()).toHaveLength(1);
  const [main, band] = (await storedLayout(id)).zones;
  expect(await read(`/api/playlists/${main?.playlist.id ?? ''}`)).toMatchObject({
    name,
    items: [
      { app: { name: `ZZ layout ticker ${runId}` } },
      { app: { name: `ZZ layout clock ${runId}` } },
    ],
  });
  expect(band?.playlist.id).toBe(bandId);
  expect(await read(`/api/playlists/${mainId}`)).toMatchObject({ name: mainName, updatedAt });
});

test('no CSP violation and no web storage on the layouts pages', async () => {
  await expectNoWebStorage(operator.page);
  expect(await cspViolations(operator.page)).toEqual([]);
});

/**
 * Emergency messages in the portal (CMS-14, build step 6; docs/portal-v2/stage-c-emergency.md
 * section 10), in the real portal against the real stack, with the operator routes of
 * `/api/emergency-messages` answered by this file, so that the portal's own behaviour (the
 * keyboard path through the panel, the request it builds, the wording, the accessibility scans)
 * is checked whatever the players report. The mock keeps the messages in memory and answers with
 * the contract's shapes, checked by the contract's own schemas. Everything else (sign-in, the
 * session, the screens, the shell) is the real stack.
 *
 * The real journey, with no mocked route, real players and a measured latency, is
 * 20-emergency-journey.spec.ts (build step 8).
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  EmergencyDetailSchema,
  EmergencyListResponseSchema,
  EmergencyTriggerRequestSchema,
  HEADERS,
  type EmergencyDetail,
  type EmergencySummary,
} from '@tinnox/contracts';
import { expectAccessible } from './support/a11y.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { notifications, pageHeading } from './support/portal.ts';
import { PORTAL_URL } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const HEADING = `ZZ evacuate ${runId}`;
const MESSAGES = `${PORTAL_URL}/api/emergency-messages`;

let owner: OperatorSession;
let viewer: OperatorSession;
let screenId = '';
let screenName = '';

/** The messages as the mocked routes hold them, shared by every page of this file. */
const held: { messages: EmergencyDetail[]; triggers: { key: string; body: unknown }[] } = {
  messages: [],
  triggers: [],
};

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(body),
  });

/** Answers `/api/emergency-messages` and below as step 3 is to answer them. */
async function mockRoutes(page: Page): Promise<void> {
  await page.route(`${MESSAGES}**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/api/emergency-messages') {
      const summaries = held.messages.map((detail) => detail.message);
      return json(
        route,
        200,
        EmergencyListResponseSchema.parse({
          active: summaries.filter((m) => m.status === 'active'),
          recent: summaries.filter((m) => m.status !== 'active'),
        }),
      );
    }
    const one = /^\/api\/emergency-messages\/([^/]+)(\/clear)?$/.exec(path);
    if (request.method() === 'POST' && path === '/api/emergency-messages') {
      const key = request.headers()[HEADERS.idempotencyKey] ?? '';
      const body = EmergencyTriggerRequestSchema.parse(request.postDataJSON());
      held.triggers.push({ key, body });
      const now = new Date();
      const message: EmergencySummary = {
        id: randomUUID(),
        severity: body.severity,
        content: body.content,
        scope: body.target.scope,
        status: 'active',
        createdAt: now.toISOString(),
        createdBy: { id: randomUUID(), displayName: 'E2E Owner' },
        expiresAt: new Date(now.getTime() + body.durationMinutes * 60_000).toISOString(),
        clearedAt: null,
        clearedBy: null,
        screenCount: 1,
        showingCount: 0,
        reportedCount: 0,
      };
      const detail = EmergencyDetailSchema.parse({
        message,
        screens: [
          {
            display: { id: screenId, name: screenName },
            status: 'player_too_old',
            firstReportedAt: null,
            lastReportAt: now.toISOString(),
          },
        ],
      });
      held.messages.push(detail);
      return json(route, 201, detail);
    }
    const found = held.messages.find((detail) => detail.message.id === one?.[1]);
    if (one !== null && found !== undefined && request.method() === 'GET' && one[2] === undefined) {
      return json(route, 200, found);
    }
    if (one !== null && found !== undefined && request.method() === 'POST' && one[2] === '/clear') {
      if (found.message.status !== 'active') {
        return json(route, 404, { error: { code: 'not_found', message: 'Not found.' } });
      }
      const cleared = EmergencyDetailSchema.parse({
        message: {
          ...found.message,
          status: 'cleared',
          clearedAt: new Date().toISOString(),
          clearedBy: found.message.createdBy,
          showingCount: 0,
        },
        screens: found.screens.map((row) => ({ ...row, status: 'ended' })),
      });
      held.messages = held.messages.map((detail) => (detail === found ? cleared : detail));
      return json(route, 200, cleared);
    }
    return json(route, 404, { error: { code: 'not_found', message: 'Not found.' } });
  });
}

test.beforeAll(async ({ browser }) => {
  owner = await operatorSession(browser, 'operator');
  viewer = await operatorSession(browser, 'viewer');
  screenName = `ZZ emergency screen ${runId}`;
  screenId = (
    await owner.api.createDisplay({ name: screenName, canvas: { width: 1920, height: 1080 } })
  ).id;
  await mockRoutes(owner.page);
  await mockRoutes(viewer.page);
});

test.afterAll(async () => {
  await owner.context.close();
  await viewer.context.close();
});

test('an Owner sends a message to a chosen screen after one confirmation, and it shows in the banner', async () => {
  const page = owner.page;
  await page.goto(`${PORTAL_URL}/screens`);
  await expect(pageHeading(page, 'Screens')).toBeVisible();
  await page.getByTestId('emergency-send').click();
  const dialog = page.getByTestId('emergency-send-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('emergency-send-heading')).toBeFocused();
  await page.getByTestId('emergency-send-heading').fill(HEADING);
  await page.getByTestId('emergency-send-body').fill('Use the nearest exit.');
  await dialog.getByRole('radio', { name: 'Choose screens' }).check();
  await page.getByTestId('emergency-send-search').fill(screenName);
  await dialog.getByRole('checkbox', { name: new RegExp(screenName) }).check();
  // Keyboard: Enter in the panel reviews, never sends.
  await page.getByTestId('emergency-send-heading').press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Check the message before it goes out' }),
  ).toBeFocused();
  expect(held.triggers).toHaveLength(0);
  await page.keyboard.press('Enter');
  expect(held.triggers).toHaveLength(0);
  await expect(page.getByTestId('emergency-send-screens')).toHaveText(`1 screen: ${screenName}.`);
  await expectAccessible(page, 'emergency: confirmation', { dialogOpen: true });

  await page.getByRole('button', { name: 'Show on 1 screen' }).click();
  await expect(page).toHaveURL(/\/emergency\?message=/);
  expect(held.triggers).toHaveLength(1);
  expect(held.triggers[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  expect(held.triggers[0]?.body).toEqual({
    severity: 'emergency',
    content: { type: 'text', heading: HEADING, body: 'Use the nearest exit.' },
    durationMinutes: 60,
    target: { scope: 'screens', displayIds: [screenId] },
  });
  await expect(notifications(page).getByText('Emergency message sent')).toBeVisible();
  const row = page.getByTestId(`emergency-screen-${screenId}`);
  await expect(row.getByText('Player too old', { exact: true })).toBeVisible();
  await expectAccessible(page, 'emergency: status page');

  await page.goto(`${PORTAL_URL}/dashboard`);
  const banner = page.getByRole('region', { name: 'Active emergency messages' });
  await expect(banner.getByText(`Emergency message active: ${HEADING}`)).toBeVisible();
  await expect(banner.getByText(/Reported showing on 0 of 1 screen/)).toBeVisible();
});

test('a Viewer sees the message and its status, with nothing to send or clear', async () => {
  const page = viewer.page;
  await page.goto(`${PORTAL_URL}/dashboard`);
  const banner = page.getByRole('region', { name: 'Active emergency messages' });
  await expect(banner.getByText(`Emergency message active: ${HEADING}`)).toBeVisible();
  await expect(banner.getByRole('button', { name: /^Clear now/ })).toHaveCount(0);
  await expect(page.getByTestId('emergency-send')).toHaveCount(0);
  await banner.getByRole('link', { name: /^View status/ }).click();
  await expect(pageHeading(page, 'Emergency messages')).toBeVisible();
  await expect(page.getByTestId('emergency-detail-clear')).toHaveCount(0);
});

test('the Owner clears it after a second confirmation, and focus returns to the page', async () => {
  const page = owner.page;
  await page.goto(`${PORTAL_URL}/dashboard`);
  const banner = page.getByRole('region', { name: 'Active emergency messages' });
  await banner.getByRole('button', { name: /^Clear now/ }).click();
  await expect(page.getByTestId('emergency-clear-dialog-cancel')).toBeFocused();
  await page.getByTestId('emergency-clear-dialog-confirm').click();
  await expect(notifications(page).getByText('Emergency message cleared')).toBeVisible();
  await expect(banner).toHaveCount(0);
  // Its "Clear now" went with the banner: focus is on the page's main landmark.
  await expect(page.locator('#main')).toBeFocused();
  await page.goto(`${PORTAL_URL}/emergency`);
  await expect(page.getByText('No emergency message is up')).toBeVisible();
  await expect(
    page.getByTestId(/^emergency-recent-/).getByText(HEADING, { exact: true }),
  ).toBeVisible();
});

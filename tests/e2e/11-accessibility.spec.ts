/**
 * Automated accessibility checks (axe: WCAG 2.2 A and AA and the landmark rules; every open
 * dialog has an accessible name) on every page of the portal's route table and its key dialogs,
 * in light and dark. Fails on every violation at any impact, unless tests/a11y-allowlist.json
 * lists it (expectAccessible).
 * This guards what the pages already do; it does not replace a pass with a real screen reader.
 * Data is set up through the API: one image, one app, one playlist, one schedule, one layout,
 * one screen. The people on Users are the seeded members.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PAGE_ROUTES, type ObjectKind, type PagePath } from '@tinnox/portal/routes-manifest';
import { encodePng } from '../support/png.ts';
import { expectAccessible } from './support/a11y.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { bandLayout } from './support/operator.ts';
import { pageHeading } from './support/portal.ts';
import { PORTAL_URL } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
let operator: OperatorSession;
let mediaId = '';
let appId = '';
let playlistId = '';
let scheduleId = '';
let layoutId = '';
let displayId = '';

/** The object the fixture made of each kind, whose id opens a per-object page. */
function fixtureId(kind: ObjectKind): string {
  const ids: Record<ObjectKind, string> = {
    media: mediaId,
    app: appId,
    playlist: playlistId,
    schedule: scheduleId,
    layout: layoutId,
    screen: displayId,
  };
  return ids[kind];
}

test.beforeAll(async ({ browser }) => {
  operator = await operatorSession(browser, 'operator');
  const png = encodePng(64, 36, (x, y) => [x * 4, y * 7, 120]);
  mediaId = (await operator.api.uploadReady(`ZZ a11y ${runId}.png`, 'image/png', png)).id;
  appId = (
    await operator.api.createApp({
      name: `ZZ a11y clock ${runId}`,
      content: {
        type: 'clock',
        settings: {
          hourCycle: '12',
          showSeconds: false,
          textColour: '#ffffff',
          backgroundColour: '#000000',
        },
      },
    })
  ).id;
  playlistId = (await operator.api.createPlaylist(`ZZ a11y playlist ${runId}`)).id;
  await operator.api.savePlaylist(playlistId, `ZZ a11y playlist ${runId}`, [
    { mediaId, durationMs: 8_000, fit: null },
    { appId, durationMs: 8_000 },
  ]);
  scheduleId = (
    await operator.api.createSchedule({
      name: `ZZ a11y schedule ${runId}`,
      defaultPlaylistId: playlistId,
      events: [
        {
          playlistId,
          days: [true, true, true, true, true, false, false],
          start: '22:00',
          end: '02:00',
        },
      ],
    })
  ).id;
  layoutId = (
    await operator.api.createLayout(bandLayout(`ZZ a11y layout ${runId}`, playlistId, playlistId))
  ).id;
  displayId = (
    await operator.api.createDisplay({
      name: `ZZ a11y screen ${runId}`,
      canvas: { width: 1920, height: 1080 },
    })
  ).id;
  await operator.api.assignSchedule(displayId, scheduleId);
});
test.afterAll(async () => {
  await operator.context.close();
});

/** Opens a page and waits until it has settled (heading shown, no loading skeletons). */
async function open(path: string, heading: string | RegExp): Promise<void> {
  const page = operator.page;
  await page.goto(`${PORTAL_URL}${path}`);
  await expect(pageHeading(page, heading)).toBeVisible();
  // A page that never settles fails here rather than being scanned half-loaded.
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

interface PageScan {
  /** The test's name for the page. */
  readonly name: string;
  /** Its `h1`, waited for before the scan. */
  readonly heading: string | RegExp;
  /** The address to open, for a pattern no fixture id fills (`/*`). */
  readonly at?: string;
}

/**
 * One scan for every page of the portal's route table (apps/portal/src/routes.manifest.ts).
 * Keyed by `PagePath`, so a route added to the manifest fails `npm run typecheck` here until
 * it has a scan: give it its name and heading. A per-object page (`:id`) opens the object of
 * the fixture above that its manifest entry names.
 */
const SCANS = {
  '/dashboard': { name: 'dashboard', heading: 'Dashboard' },
  '/media': { name: 'media library', heading: /Media|All media/ },
  '/media/images': { name: 'media library, images', heading: 'Images' },
  '/media/videos': { name: 'media library, videos', heading: 'Videos' },
  '/media/audio': { name: 'audio (planned)', heading: 'Audio' },
  '/media/documents': { name: 'documents (planned)', heading: 'Documents' },
  '/media/web-pages': { name: 'web pages (planned)', heading: 'Web pages' },
  '/media/:id': { name: 'media detail', heading: `ZZ a11y ${runId}.png` },
  '/apps': { name: 'apps', heading: 'Apps' },
  '/apps/:id': { name: 'app editor', heading: `ZZ a11y clock ${runId}` },
  '/layouts': { name: 'layouts', heading: 'Layouts' },
  '/layouts/:id': { name: 'layout editor', heading: `ZZ a11y layout ${runId}` },
  '/users': { name: 'users', heading: 'Users' },
  '/playlists': { name: 'playlists', heading: 'Playlists' },
  '/playlists/:id': { name: 'playlist editor', heading: `ZZ a11y playlist ${runId}` },
  '/schedules': { name: 'schedules', heading: 'Schedules' },
  '/schedules/:id': { name: 'schedule editor', heading: `ZZ a11y schedule ${runId}` },
  '/screens': { name: 'screens', heading: 'Screens' },
  '/screens/new': { name: 'add screen', heading: /screen/i },
  '/screens/:id': { name: 'screen page', heading: `ZZ a11y screen ${runId}` },
  '/settings': { name: 'settings', heading: 'Settings' },
  '/settings/tags': { name: 'tags', heading: /Tags/ },
  '/settings/alerts': { name: 'alert addresses', heading: 'Alerts' },
  '/audit': { name: 'audit', heading: /Activity|Audit/ },
  '/*': { name: 'page not found', heading: 'Page not found', at: `/no-page-here-${runId}` },
} satisfies Record<PagePath, PageScan>;

/** The address a scan opens: the page's own, its fixture object's, or the one the scan names. */
function addressOf(entry: (typeof PAGE_ROUTES)[number]): string {
  const scan: PageScan = SCANS[entry.path];
  if (scan.at !== undefined) return scan.at;
  if ('idFrom' in entry) return entry.path.replace(':id', fixtureId(entry.idFrom));
  if (/[:*]/.test(entry.path)) {
    throw new Error(`${entry.path} is a pattern: give its scan an address to open ("at")`);
  }
  return entry.path;
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.beforeEach(async () => {
      await operator.page.emulateMedia({ colorScheme: scheme });
    });

    for (const entry of PAGE_ROUTES) {
      const { name, heading } = SCANS[entry.path];
      test(`${name} has no accessibility problem`, async () => {
        await open(addressOf(entry), heading);
        await expectAccessible(operator.page, `${name} (${scheme})`);
      });
    }

    test('the schedule editor with errors, the create dialog and the push dialog', async () => {
      const page = operator.page;
      await open(`/schedules/${scheduleId}`, `ZZ a11y schedule ${runId}`);
      await page.getByTestId('schedule-add-event').click();
      await page.getByTestId('schedule-save').click();
      await expect(page.getByTestId('schedule-error-summary')).toBeVisible();
      await expectAccessible(page, `schedule editor with errors (${scheme})`);

      await open('/schedules', 'Schedules');
      await page.getByTestId('schedules-create').first().click();
      await expect(page.getByTestId('schedule-create-dialog')).toBeVisible();
      await expectAccessible(page, `create schedule dialog (${scheme})`, {
        dialogOpen: true,
      });
      await page.keyboard.press('Escape');

      await page.getByTestId('push-button').click();
      const push = page.getByTestId('push-dialog-body');
      await expect(push).toBeVisible();
      await expect(push.getByTestId('push-loading')).toHaveCount(0);
      await expectAccessible(page, `push dialog (${scheme})`, {
        dialogOpen: true,
      });
      await page.keyboard.press('Escape');
    });

    test('the screen page tabs and its Change menu', async () => {
      const page = operator.page;
      await open(`/screens/${displayId}`, `ZZ a11y screen ${runId}`);
      for (const tab of ['Canvas', 'Pairing', 'Working hours', 'Alerts']) {
        await page.getByRole('tab', { name: tab }).click();
        await expectAccessible(page, `screen page, ${tab} tab (${scheme})`);
      }
      await page.getByTestId('screen-detail-change-content').click();
      await expect(page.getByRole('menuitem', { name: 'Remove content' })).toBeVisible();
      await expectAccessible(page, `screen page Change menu (${scheme})`);
      await page.keyboard.press('Escape');
    });

    test('the alert address dialogs and the public confirm page', async ({ browser }) => {
      const page = operator.page;
      await open('/settings/alerts', 'Alerts');
      await page.getByTestId('settings-alerts-add').click();
      await expect(page.getByTestId('settings-alerts-add-dialog')).toBeVisible();
      await page.getByTestId('settings-alerts-add-submit').click();
      await expect(page.getByText('Enter an e-mail address.')).toBeVisible();
      await expectAccessible(page, `add alert address dialog with an error (${scheme})`, {
        dialogOpen: true,
      });
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('settings-alerts-add-dialog')).toBeHidden();

      // Opened from an e-mail by someone with no session: a context without cookies.
      const context = await browser.newContext({ colorScheme: scheme });
      try {
        const visitor = await context.newPage();
        await visitor.goto(`${PORTAL_URL}/alerts/confirm#not-a-valid-code`);
        await expect(
          visitor.getByText('This link is not valid any more', { exact: true }),
        ).toBeVisible();
        await expectAccessible(visitor, `alert confirm page, not valid (${scheme})`);
      } finally {
        await context.close();
      }
    });

    test('the Users page invite dialog', async () => {
      // The operator is the seeded Owner, so the dialog offers every role it can invite.
      const page = operator.page;
      await open('/users', 'Users');
      await page.getByTestId('users-invite').click();
      await expect(page.getByTestId('users-invite-dialog')).toBeVisible();
      await expect(page.getByTestId('users-invite-role-admin')).toBeVisible();
      await expectAccessible(page, `invite dialog (${scheme})`, {
        dialogOpen: true,
      });
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('users-invite-dialog')).toBeHidden();
    });
  });
}

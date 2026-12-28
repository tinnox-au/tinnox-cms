/**
 * Automated accessibility checks (axe: WCAG 2.2 A and AA and the landmark rules; every open
 * dialog has an accessible name) on every page of the portal's route table and its key dialogs,
 * in light and dark. Fails on every violation at any impact, unless tests/a11y-allowlist.json
 * lists it (expectAccessible).
 * This guards what the pages already do; it does not replace a pass with a real screen reader.
 * Data is set up through the API: one image, one app, one playlist, one schedule, one layout,
 * one screen. The people on Users are the seeded members.
 * Then the same route table once more as the seeded Viewer, in light mode (the Viewer walk,
 * adoption plan section 4.5 item 6): each page the role opens is scanned and must give no
 * instruction and no control the role cannot use (SCR-18 to SCR-20); each page it does not open
 * shows the Forbidden page, which is scanned too. The walk arranges its own folder and tags, and
 * opens the grid view of each list that has one, so what it sees does not depend on the spec
 * files that ran before it or on how wide the browser draws the text.
 *
 * Not serial: every test opens its own page from the fixture and none builds on another, so a
 * failure restarts the worker (which builds the fixture again) and the tests after it still run
 * and report, instead of not running behind it (U-15).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { can } from '@tinnox/domain';
import { PAGE_ROUTES, type ObjectKind, type PagePath } from '@tinnox/portal/routes-manifest';
import type {
  AllowedControl,
  AllowedWording,
  ViewerRules,
} from '../../scripts/lib/viewer-wording.ts';
import { encodePng } from '../support/png.ts';
import { expectAccessible } from './support/a11y.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { bandLayout } from './support/operator.ts';
import { pageHeading } from './support/portal.ts';
import { publishedMap } from './support/wayfinding.ts';
import { fixturesDir, PORTAL_URL } from './support/stack.ts';
import { expectViewerWording } from './support/viewer-walk.ts';

const runId = randomUUID().slice(0, 8);
let operator: OperatorSession;
let mediaId = '';
let appId = '';
let playlistId = '';
let scheduleId = '';
let layoutId = '';
let displayId = '';
let mapId = '';

/** The object the fixture made of each kind, whose id opens a per-object page. */
function fixtureId(kind: ObjectKind): string {
  const ids: Record<ObjectKind, string> = {
    media: mediaId,
    app: appId,
    playlist: playlistId,
    schedule: scheduleId,
    layout: layoutId,
    screen: displayId,
    map: mapId,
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
          startDate: null,
          endDate: null,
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
  // A published wayfinding map with a link (CMS-116): global set-up switched wayfinding on.
  mapId = await publishedMap(operator.api, `ZZ a11y map ${runId}`);
});
test.afterAll(async () => {
  await operator.context.close();
});

/** Opens a page and waits until it has settled (heading shown, no loading skeletons). */
async function open(
  path: string,
  heading: string | RegExp,
  page: Page = operator.page,
): Promise<void> {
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
  '/media/documents': { name: 'media library, documents', heading: 'Documents' },
  '/media/web-pages': { name: 'web pages', heading: 'Web pages' },
  '/media/:id': { name: 'media detail', heading: `ZZ a11y ${runId}.png` },
  '/apps': { name: 'apps', heading: 'Apps' },
  '/apps/wayfinding': { name: 'wayfinding maps', heading: 'Wayfinding' },
  '/apps/wayfinding/:id': { name: 'wayfinding map', heading: `ZZ a11y map ${runId}` },
  '/apps/wayfinding/:id/places': {
    name: 'wayfinding places',
    heading: `Edit places of ZZ a11y map ${runId}`,
  },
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
  '/emergency': { name: 'emergency messages', heading: 'Emergency messages' },
  '/reports/playback': { name: 'playback report', heading: 'Playback report' },
  '/licence': { name: 'licence', heading: 'Licence' },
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
        // The page sends the code only on this press (CMS-134).
        await visitor.getByRole('button', { name: 'Confirm this address' }).click();
        await expect(
          visitor.getByText('This link is not valid any more', { exact: true }),
        ).toBeVisible();
        await expectAccessible(visitor, `alert confirm page, not valid (${scheme})`);
      } finally {
        await context.close();
      }
    });

    test('the public licence contact confirm page', async ({ browser }) => {
      // Opened from an e-mail by someone with no session: a context without cookies.
      const context = await browser.newContext({ colorScheme: scheme });
      try {
        const visitor = await context.newPage();
        await visitor.goto(`${PORTAL_URL}/licence/confirm#not-a-valid-code`);
        // It sends nothing on load: the button waits for a press.
        const confirm = visitor.getByRole('button', { name: 'Confirm this address' });
        await expect(confirm).toBeVisible();
        await expectAccessible(visitor, `licence confirm page, before the press (${scheme})`);
        await confirm.click();
        await expect(
          visitor.getByText('This link is not valid any more', { exact: true }),
        ).toBeVisible();
        await expectAccessible(visitor, `licence confirm page, not valid (${scheme})`);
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

/** What the Viewer meets at a page of the route table: the page, or the guard's Forbidden page. */
type ViewerMeets = 'the page' | 'the Forbidden page';

/**
 * The Viewer walk over the route table. Keyed by `PagePath` like SCANS, so a route added to the
 * manifest fails `npm run typecheck` here until it says what the Viewer meets there. Each test
 * also checks the value against the manifest's guard and the Viewer's permissions, so the two
 * cannot drift apart.
 */
const VIEWER_WALK = {
  '/dashboard': 'the page',
  '/media': 'the page',
  '/media/images': 'the page',
  '/media/videos': 'the page',
  '/media/audio': 'the page',
  '/media/documents': 'the page',
  '/media/web-pages': 'the page',
  '/media/:id': 'the page',
  '/apps': 'the page',
  // Every member reads the maps (org.read, CMS-116).
  '/apps/wayfinding': 'the page',
  '/apps/wayfinding/:id': 'the page',
  '/apps/wayfinding/:id/places': 'the Forbidden page',
  '/apps/:id': 'the page',
  '/layouts': 'the page',
  '/layouts/:id': 'the page',
  '/users': 'the Forbidden page',
  '/playlists': 'the page',
  '/playlists/:id': 'the page',
  '/schedules': 'the page',
  '/schedules/:id': 'the page',
  '/screens': 'the page',
  '/screens/new': 'the Forbidden page',
  '/screens/:id': 'the page',
  '/settings': 'the page',
  '/settings/tags': 'the page',
  '/settings/alerts': 'the Forbidden page',
  '/audit': 'the page',
  '/emergency': 'the page',
  // report.read is every role's (CMS-16 decision A).
  '/reports/playback': 'the page',
  // Every role reads the organisation's licences (licence spec section 7).
  '/licence': 'the page',
  '/*': 'the page',
} satisfies Record<PagePath, ViewerMeets>;

/** The screen page's tabs the walk opens; Advanced is planned and holds nothing yet. */
const SCREEN_TABS = ['Canvas', 'Sound', 'Pairing', 'Tags', 'Working hours', 'Alerts'] as const;

/**
 * States the walk opens beyond one page per route: a failed file (SCR-19), an app whose colours
 * fail the contrast check (SCR-18), and the screen page's tabs, each with its own read-only note
 * and hints (SCR-20).
 */
type ViewerState =
  | 'media detail, failed file'
  | 'app editor, low contrast'
  | `screen page, ${(typeof SCREEN_TABS)[number]} tab`;

type WalkStep = PagePath | ViewerState;

/**
 * Sentences that open with an instruction word (INSTRUCTION_WORDS in
 * scripts/lib/viewer-wording.ts) and still are not an instruction the Viewer cannot follow. A
 * closed list: an entry the page no longer shows fails its step, so it leaves the list.
 */
const VIEWER_WORDING_ALLOWED: readonly AllowedWording<WalkStep>[] = [
  {
    at: '/screens/:id',
    text: 'Set in TINNOX CMS',
    reason:
      'A heading in the past participle over the values kept in the CMS (SCR-17), not an instruction.',
  },
  {
    at: '/screens/:id',
    text: 'Push state',
    reason: 'A noun phrase: the heading over the state of the last push to this screen.',
  },
  {
    at: '/playlists/:id',
    text: 'Push',
    reason:
      'The heading of the card that states where the playlist is assigned; for a Viewer the card has no push control (14-roles.spec.ts checks playlist-editor-push-now is absent).',
  },
];

/** The media library and the kind pages built so far, which share its toolbar. */
const MEDIA_LISTS = [
  '/media',
  '/media/images',
  '/media/videos',
  '/media/documents',
] as const satisfies readonly PagePath[];

/**
 * The list pages with a View switch. The walk checks their grid view too: it draws other markup
 * (tiles), and the "Sort by" select, which list view shows only once the table has dropped a
 * column for want of room (mediaLibrary.css). At 1280 px wide the media table sits within about
 * a pixel of its scroller, so whether it drops one depends on the font and on the text of its
 * rows: in the first run in CI (Linux, which draws Inter, not San Francisco) the videos table
 * dropped one and showed the select, which the walk had never met locally.
 */
const GRID_LISTS = [
  ...MEDIA_LISTS,
  '/playlists',
  '/screens',
] as const satisfies readonly PagePath[];

/** The "Sort by" select of the grid views that have one, by its test id. */
const GRID_SORT: Partial<Record<(typeof GRID_LISTS)[number], string>> = {
  '/media': 'media-library-sort',
  '/media/images': 'media-library-sort',
  '/media/videos': 'media-library-sort',
  '/media/documents': 'media-library-sort',
  '/playlists': 'playlists-sort',
};

/**
 * Fields the Viewer may change, each on the steps where it is met: they change only what the
 * page shows, never what is stored. Any other field the Viewer could change fails its step.
 * Every field of the list toolbars is here (search, sort, view, page size and the filters of
 * apps/portal/src/features), also where the run's data or the width hides it, so a different
 * run cannot meet one the list leaves out; filter chips, folder chips and tag chips are buttons,
 * judged by their names.
 */
const VIEWER_PAGE_CONTROLS: readonly AllowedControl<WalkStep>[] = [
  {
    at: [
      ...MEDIA_LISTS,
      // With the organisation's switch on (CMS-18); with it off the page has no field at all.
      '/media/web-pages',
      '/apps',
      '/layouts',
      '/playlists',
      '/schedules',
      '/screens',
      '/settings/tags',
      '/audit',
      '/reports/playback',
    ],
    name: /^Search\b/,
    reason: 'A list search narrows the rows shown.',
  },
  {
    at: [...MEDIA_LISTS, '/playlists', '/screens', '/settings/tags'],
    name: /^Per page$/,
    reason: 'Chooses how many rows a list page shows.',
  },
  {
    at: [...MEDIA_LISTS, '/playlists', '/screens'],
    name: /^View$/,
    reason: 'Shows a list as a grid or as rows.',
  },
  {
    at: [...MEDIA_LISTS, '/playlists'],
    name: /^Sort by$/,
    reason:
      'Orders the rows shown; nothing is stored. Shown in grid view, and in list view once the table has dropped a column.',
  },
  { at: ['/apps'], name: /^Type$/, reason: 'The Apps page filter by app type.' },
  { at: ['/audit'], name: /^Category$/, reason: 'The audit log filter by category.' },
  { at: ['/audit'], name: /^Result$/, reason: 'The audit log filter by result.' },
  {
    at: ['/reports/playback'],
    name: /^(Period|From|To|Group by)$/,
    reason:
      'The playback report filters: the period, its dates and the grouping change only what the report shows.',
  },
  {
    at: ['/apps/:id', 'app editor, low contrast', '/layouts/:id'],
    name: /^Preview on$/,
    reason: 'An editor’s preview shape; the preview is never saved.',
  },
  {
    at: ['/layouts/:id'],
    name: /^Zone edges in$/,
    reason: 'The unit the zones’ edges are shown in, per cent or pixels; it is never saved.',
  },
];

const VIEWER_RULES: ViewerRules<WalkStep> = {
  wording: VIEWER_WORDING_ALLOWED,
  wordingList: 'VIEWER_WORDING_ALLOWED (tests/e2e/11-accessibility.spec.ts)',
  controls: VIEWER_PAGE_CONTROLS,
  controlsList: 'VIEWER_PAGE_CONTROLS (tests/e2e/11-accessibility.spec.ts)',
};
/** The guard's title (shell/ForbiddenPage.tsx). */
const FORBIDDEN_TITLE = "Your role doesn't allow this";

test.describe('as the seeded Viewer', () => {
  let viewer: OperatorSession;
  let failedMediaId = '';
  let lowContrastAppId = '';
  const folderName = `ZZ a11y folder ${runId}`;
  const mediaTag = `ZZ a11y media tag ${runId}`;
  const screenTag = `ZZ a11y screen tag ${runId}`;

  /** Creates through the API as the Owner and returns the new id. */
  async function created(path: string, body: unknown): Promise<string> {
    const response = await operator.api.post(path, body);
    expect(response.status(), `POST ${path}: ${await response.text()}`).toBe(201);
    return ((await response.json()) as { id: string }).id;
  }

  /** Changes through the API as the Owner. */
  async function patched(path: string, body: unknown): Promise<void> {
    const response = await operator.api.patch(path, body);
    expect(response.status(), `PATCH ${path}: ${await response.text()}`).toBe(200);
  }

  test.beforeAll(async ({ browser }) => {
    // One sign-in for the whole walk (a saved session of this run is reused when still live).
    viewer = await operatorSession(browser, 'viewer');
    await viewer.page.emulateMedia({ colorScheme: 'light' });
    // An MP4 with a codec the worker refuses: its page states why, without what to do (SCR-19).
    const hevc = await operator.api.upload(
      `ZZ a11y refused ${runId}.mp4`,
      'video/mp4',
      readFileSync(join(fixturesDir, 'hevc.mp4')),
    );
    expect((await operator.api.waitForVerdict(hevc.id)).status).toBe('failed');
    failedMediaId = hevc.id;
    lowContrastAppId = (
      await operator.api.createApp({
        name: `ZZ a11y grey clock ${runId}`,
        content: {
          type: 'clock',
          settings: {
            hourCycle: '24',
            showSeconds: false,
            textColour: '#777777',
            backgroundColour: '#888888',
          },
        },
      })
    ).id;
    // What only data draws, whichever spec files ran before (TST-3): a folder holding the
    // fixture's image, a media tag on the image and a screen tag on the screen. The walk then
    // meets the folder chips and tag filters of the lists, the read-only tag chips of the media
    // page and the screen's Tags tab, and on Settings, Tags a tag's row with its menu and the
    // folder list; expectArranged fails when one of them is not shown.
    const folderId = await created('/api/folders', { name: folderName });
    const mediaTagId = await created('/api/tags', { scope: 'media', name: mediaTag });
    const screenTagId = await created('/api/tags', { scope: 'display', name: screenTag });
    await patched(`/api/media/${mediaId}`, { folderId, tagIds: [mediaTagId] });
    await patched(`/api/displays/${displayId}`, { tagIds: [screenTagId] });
  });
  test.afterAll(async () => {
    await viewer.context.close();
  });

  /** The message of a part the arranged data should draw on a step and does not. */
  function missing(at: WalkStep, part: string): string {
    return `${at}: ${part} is not shown, so the Viewer walk does not check it; the Viewer describe's beforeAll arranges the data for it (tests/e2e/11-accessibility.spec.ts)`;
  }

  /** Fails, naming the part, when a step does not show what beforeAll arranged for it. */
  async function expectArranged(at: PagePath): Promise<void> {
    const page = viewer.page;
    if ((MEDIA_LISTS as readonly PagePath[]).includes(at)) {
      await expect(
        page.getByTestId('media-library-tag-filter').getByText(mediaTag),
        missing(at, `the media tag "${mediaTag}" in the tag filter`),
      ).toBeVisible();
      await expect(
        page.getByTestId('media-library-folder').filter({ hasText: folderName }),
        missing(at, `the folder "${folderName}" among the folder chips`),
      ).toBeVisible();
    }
    if (at === '/screens') {
      await expect(
        page.getByTestId('screens-tag-filter').getByText(screenTag),
        missing(at, `the screen tag "${screenTag}" in the tag filter`),
      ).toBeVisible();
    }
    if (at === '/media/:id') {
      await expect(
        page.getByRole('list', { name: 'Chosen tags' }).getByText(mediaTag),
        missing(at, `the image's tag "${mediaTag}" as a read-only chip`),
      ).toBeVisible();
    }
    if (at === '/settings/tags') {
      await expect(
        page.getByRole('button', { name: `Actions for tag ${mediaTag}` }),
        missing(at, `the row of the media tag "${mediaTag}" with its menu`),
      ).toBeVisible();
      await expect(
        page.getByTestId('settings-folders').getByText(folderName),
        missing(at, `the folder "${folderName}" in the folder list`),
      ).toBeVisible();
    }
  }

  /**
   * The states of a page the walk opens after the page as it loads: the grid view of a list,
   * and the open row menu of Settings, Tags (the Viewer's menu holds "Show files" only).
   */
  async function walkFurther(at: PagePath, name: string): Promise<void> {
    const page = viewer.page;
    if ((GRID_LISTS as readonly PagePath[]).includes(at)) {
      // Clicked, not checked: the screens list keeps its view in the address, so the radio
      // turns on only once the router has applied it.
      const grid = page
        .getByRole('radiogroup', { name: 'View' })
        .getByRole('radio', { name: 'Grid' });
      await grid.click();
      await expect(grid).toBeChecked();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      const sort = GRID_SORT[at as (typeof GRID_LISTS)[number]];
      if (sort !== undefined) {
        await expect(
          page.getByTestId(sort),
          missing(at, 'the grid view\'s "Sort by"'),
        ).toBeVisible();
      }
      await expectAccessible(page, `${name}, grid view (viewer)`);
      await expectFactsOnly(at);
    }
    if (at === '/settings/tags') {
      await page.getByRole('button', { name: `Actions for tag ${mediaTag}` }).click();
      const menu = page.getByRole('menu');
      await expect(menu.getByRole('menuitem', { name: 'Show files' })).toBeVisible();
      await expectAccessible(page, `${name}, row menu (viewer)`);
      await expectFactsOnly(at, menu);
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
    }
  }

  /** Checks the step's wording and controls on the Viewer's page as it is now. */
  async function expectFactsOnly(at: WalkStep, within?: Locator) {
    await expectViewerWording(viewer.page, at, VIEWER_RULES, within);
  }

  for (const entry of PAGE_ROUTES) {
    const { name, heading } = SCANS[entry.path];
    const meets: ViewerMeets = VIEWER_WALK[entry.path];
    const title =
      meets === 'the page'
        ? `Viewer: ${name} states facts only and has no accessibility problem (SCR-18 to SCR-20)`
        : `Viewer: ${name} shows the Forbidden page, with no accessibility problem`;
    test(title, async () => {
      const guarded = 'permission' in entry && !can('viewer', entry.permission);
      expect(meets, `VIEWER_WALK['${entry.path}'] against the manifest's guard`).toBe(
        guarded ? 'the Forbidden page' : 'the page',
      );
      if (meets === 'the page') {
        await open(addressOf(entry), heading, viewer.page);
        await expectAccessible(viewer.page, `${name} (viewer)`);
      } else {
        await open(addressOf(entry), FORBIDDEN_TITLE, viewer.page);
        await expectAccessible(viewer.page, `${name}, forbidden page (viewer)`);
      }
      await expectFactsOnly(entry.path);
      if (meets === 'the page') {
        await expectArranged(entry.path);
        await walkFurther(entry.path, name);
      }
    });
  }

  for (const tab of SCREEN_TABS) {
    test(`Viewer: the screen page's ${tab} tab states facts only and has no accessibility problem (SCR-20)`, async () => {
      const page = viewer.page;
      await open(`/screens/${displayId}`, `ZZ a11y screen ${runId}`, page);
      await page.getByRole('tab', { name: tab, exact: true }).click();
      const panel = page.getByRole('tabpanel', { name: tab, exact: true });
      await expect(panel).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await expectAccessible(page, `screen page, ${tab} tab (viewer)`);
      await expectFactsOnly(`screen page, ${tab} tab`, panel);
      if (tab === 'Tags') {
        await expect(
          panel.getByRole('list', { name: 'Chosen tags' }).getByText(screenTag),
          missing(`screen page, ${tab} tab`, `the screen's tag "${screenTag}" as a read-only chip`),
        ).toBeVisible();
      }
    });
  }

  test('Viewer: a failed file states why without what to do (SCR-19)', async () => {
    await open(`/media/${failedMediaId}`, `ZZ a11y refused ${runId}.mp4`, viewer.page);
    await expect(viewer.page.getByText('The video codec is not supported.')).toBeVisible();
    await expectAccessible(viewer.page, 'media detail, failed file (viewer)');
    await expectFactsOnly('media detail, failed file');
  });

  test('Viewer: an app with low contrast states the ratio without what to do (SCR-18)', async () => {
    await open(`/apps/${lowContrastAppId}`, `ZZ a11y grey clock ${runId}`, viewer.page);
    await expect(viewer.page.getByText(/hard to tell apart/)).toBeVisible();
    // Wording only: the preview draws the app in its own grey on grey, which is what the warning
    // is about, so axe's contrast rule would fail on content, not on the portal. The app editor
    // itself is scanned as the Viewer above.
    await expectFactsOnly('app editor, low contrast');
  });
});

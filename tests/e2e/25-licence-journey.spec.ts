/**
 * Licences, end to end (docs/licence-phase-1-build-spec.md sections 5, 6 and 7): TINNOX staff run
 * the real staff tool (`scripts/provision-member.ts`) against the run's database, and the second
 * organisation's Owner reads the result in the portal, signed in through Keycloak.
 *
 * 1. The seeded licence (found with `licence-list`) is voided by the test itself
 *    (support/licence.ts: the tool voids only a licence that has not started), so the
 *    organisation is a try-out: the banner says so, the Screens page counts none, adding a
 *    screen, uploading and pushing are not offered, and reading still works.
 * 2. Staff grant 2 screens until a day more than 60 days ahead (no ending-soon banner): after a
 *    reload the banner is gone and the Screens page reads "0 of 2 in use"; two players pair
 *    through the wizard, and a third is refused at the limit with the API's message.
 * 3. Staff end that licence now: after a reload the locked banner names the last day (Sydney), the
 *    controls go again, and the Licence page lists each licence with its status.
 *
 * Before it starts, `beforeAll` disconnects the players earlier specs left connected in the second
 * organisation (20-emergency-journey pairs one to its "other org" screen), so the counts start at
 * 0; 21-playback-report-journey's screen there has no player and counts nothing.
 *
 * The run's database is rebuilt from the seed by global set-up, and this spec runs last; still,
 * `afterAll` puts the organisation back as the seed made it (a licence of 100 screens until the
 * seed's last day) and deletes the screens it added, which cuts off their players, whatever
 * happened above. The void and ended licences and their audit rows stay: a licence is never
 * deleted, and nothing reads them but this spec and the Licence page. Spec 20's player stays
 * disconnected: its browser closed with that spec, and no spec runs after this one.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { LicenceSummary } from '@tinnox/contracts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { e2eUrls } from './support/database.ts';
import { voidStartedLicence } from './support/licence.ts';
import { expectPhase, openPlayer, pairingCode } from './support/player.ts';
import {
  createScreenInWizard,
  cspViolations,
  pageHeading,
  pairInWizard,
  watchCspViolations,
} from './support/portal.ts';
import { PORTAL_URL, repoRoot } from './support/stack.ts';
import { SECOND_ORG_ID } from './support/web-fixtures.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
/** The second organisation's name exactly as scripts/seed.ts stores it (--org-name). */
const ORG_NAME = 'Isolation Test Organisation';
/** The seed's licence of the second organisation (scripts/seed.ts, SEED.second.licence). */
const SEED_SCREENS = '100';
const SEED_UNTIL = '2036-06-30';
const STAFF = 'e2e-runner';
const LICENCE_NUMBER = /TNX-[0-9A-Z]{4}-[0-9A-Z]{4}/;

const TRYOUT_TEXT =
  'This is a try-out. You can look around; nothing can be changed yet. Ask TINNOX to switch it on.';
const LIMIT_TEXT = 'All 2 screen licences are in use. Ask TINNOX for more, or disconnect a screen.';

let owner: OperatorSession;
const players: BrowserContext[] = [];
/** The screens this spec added, deleted again in afterAll. */
const screenIds: string[] = [];
/** Set before the first licence command, so afterAll restores whatever ran after it. */
let licencesChanged = false;
/** The licences that counted when the spec began, voided in the first test. */
let seededNumbers: string[] = [];
/** The 2-screen licence of the second test. */
let twoScreenNumber = '';

/**
 * Runs one command of TINNOX's staff tool, as staff do from a controlled host, against the run's
 * own database (as support/web-fixtures.ts runs scripts/org-feature.ts). The licence commands read
 * no identity provider. Returns what it printed; a refusal or a failure throws with its message.
 */
function staffTool(args: readonly string[]): string {
  try {
    return execFileSync(
      process.execPath,
      ['--import', 'tsx', join(repoRoot, 'scripts', 'provision-member.ts'), ...args],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        // The run's own database, never the development one the root .env names.
        env: { ...process.env, DATABASE_MIGRATOR_URL: e2eUrls().migrator },
      },
    );
  } catch (error) {
    const failed = error as { status?: number | null; stdout?: string; stderr?: string };
    throw new Error(
      `provision-member ${args[0] ?? ''} exited ${String(failed.status)}: ${failed.stderr ?? ''}${failed.stdout ?? ''}`,
      { cause: error },
    );
  }
}

/** The organisation's licence summary, as the portal reads it from the session now. */
async function sessionLicence(): Promise<LicenceSummary> {
  const response = await owner.api.get('/api/session');
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()) as { licence: LicenceSummary }).licence;
}

/** A Sydney calendar day `days` from now, YYYY-MM-DD, as staff type --until. */
function sydneyDayAhead(days: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
    new Date(Date.now() + days * 24 * 60 * 60 * 1000),
  );
}

/** The last Sydney day of a period that ends at `endsAt`, as the portal writes it: "17 December 2026". */
function lastDayInSydney(endsAt: string): string {
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Australia/Sydney',
  }).format(new Date(Date.parse(endsAt) - 1));
}

/**
 * Waits until the Screens page knows its list: the empty state, or a count that no longer says
 * "Loading screens". Add screen is drawn only then (CMS-122), so its absence afterwards is the
 * licence's doing and not the load's.
 */
async function expectScreensListKnown(page: Page): Promise<void> {
  await expect(
    page
      .getByTestId('screens-empty')
      .or(page.getByTestId('screens-count').filter({ hasNotText: 'Loading screens' })),
  ).toBeAttached();
}

let browserOfRun: Browser;

/** A browser player in a context of its own (closed in afterAll), showing its pairing code. */
async function newPlayer(): Promise<Page> {
  const context = await browserOfRun.newContext({ viewport: { width: 1280, height: 720 } });
  players.push(context);
  const player = await context.newPage();
  await openPlayer(player);
  return player;
}

test.beforeAll(async ({ browser }) => {
  browserOfRun = browser;
  owner = await operatorSession(browser, 'secondOrgOperator');
  await watchCspViolations(owner.page);
  const session = await owner.api.session();
  expect(session.organization?.id, 'the Owner of the second organisation').toBe(SECOND_ORG_ID);
  // Earlier specs leave players connected here (20-emergency-journey pairs its "other org"
  // screen and only closes the browser): disconnect them while the organisation is still active,
  // so every count below starts at 0. A disconnection is allowed in every state, and nothing runs
  // after this spec (one worker, files in name order); global set-up reseeds on the next run.
  const listed = await owner.api.get('/api/displays');
  expect(listed.status(), await listed.text()).toBe(200);
  const { items } = (await listed.json()) as { items: { id: string; player: unknown }[] };
  for (const screen of items.filter((item) => item.player !== null)) {
    const revoked = await owner.api.post(`/api/displays/${screen.id}/revoke-player`);
    expect(revoked.status(), await revoked.text()).toBe(200);
  }
  expect(
    (await sessionLicence()).screens.inUse,
    'no screen of the second organisation is connected (20-emergency-journey pairs one)',
  ).toBe(0);
});

test.afterAll(async () => {
  const problems: string[] = [];
  // The seed's licence again, under a request reference of this run: the organisation is active
  // with 100 screens until the seed's last day, as every other spec expects.
  if (licencesChanged) {
    try {
      staffTool([
        'licence-grant',
        '--org',
        SECOND_ORG_ID,
        '--org-name',
        ORG_NAME,
        '--plan',
        'custom',
        '--screens',
        SEED_SCREENS,
        '--until',
        SEED_UNTIL,
        '--reason',
        'demo',
        '--request-ref',
        `e2e-25-restore-${runId}`,
        '--executed-by',
        STAFF,
      ]);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  // Deleting a screen also cuts off its player (CMS-41); a removal is allowed in every state.
  for (const id of screenIds) {
    const response = await owner.api.delete(`/api/displays/${id}`);
    if (![204, 404].includes(response.status())) {
      problems.push(`DELETE /api/displays/${id}: ${String(response.status())}`);
    }
  }
  for (const context of players) await context.close();
  await owner?.context.close();
  expect(problems, 'the second organisation is put back as the seed made it').toEqual([]);
});

test('staff make the second organisation a try-out: its Owner reads the banner, can look around, and is offered nothing that changes', async () => {
  const { page } = owner;
  const listed = staffTool(['licence-list', '--org', SECOND_ORG_ID]);
  seededNumbers = [
    ...listed.matchAll(/^\s+(TNX-[0-9A-Z]{4}-[0-9A-Z]{4})\s+\S+\s+\d+ screens?\s+current\s/gm),
  ].map((match) => match[1] ?? '');
  expect(seededNumbers.length, `the seed's licence counts now:\n${listed}`).toBeGreaterThan(0);
  licencesChanged = true;
  // The staff tool voids only a licence that has not started (shared decision 2), and the seed's
  // has, so the test moves it itself (support/licence.ts).
  for (const number of seededNumbers) await voidStartedLicence(SECOND_ORG_ID, number);
  const tryout = await sessionLicence();
  expect(tryout.state).toBe('tryout');
  expect(tryout.screens).toEqual({ limit: 0, inUse: 0, drop: null });

  // The Screens page: the banner, the count, and no "Add screen" or push.
  await page.goto(`${PORTAL_URL}/screens`);
  await expect(pageHeading(page, 'Screens')).toBeVisible();
  const banner = page.getByTestId('licence-banner');
  await expect(banner).toContainText('Try-out');
  await expect(page.getByTestId('licence-banner-text')).toHaveText(TRYOUT_TEXT);
  await expect(page.getByTestId('screens-licences')).toHaveText('Screen licences: none now.');
  await expectScreensListKnown(page);
  await expect(page.getByTestId('screens-add')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Add screen' })).toHaveCount(0);
  await expect(page.getByTestId('push-button')).toHaveCount(0);

  // The media library reads, with no upload.
  await page.goto(`${PORTAL_URL}/media`);
  await expect(page.getByTestId('media-library')).toBeVisible();
  await expect(page.getByTestId('media-library-count')).not.toHaveText('Loading media');
  await expect(page.getByTestId('licence-banner')).toBeVisible();
  await expect(page.getByTestId('media-library-add')).toHaveCount(0);

  // The wizard's address opens with nothing to fill in.
  await page.goto(`${PORTAL_URL}/screens/new`);
  await expect(page.getByTestId('screen-wizard-read-only')).toContainText(
    'No screen can be added now',
  );
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);

  // The Licence page: the state, and the seed's licence, void.
  await page.goto(`${PORTAL_URL}/licence`);
  await expect(pageHeading(page, 'Licence')).toBeVisible();
  await expect(page.getByTestId('licence-state')).toContainText('Try-out');
  for (const number of seededNumbers) {
    const row = page.getByTestId(`licence-row-${number}`);
    await expect(row).toContainText('Void');
    await expect(row).toContainText('Never counted');
  }

  // The API decides: reading answers, a change is refused for the licence.
  expect((await owner.api.get('/api/displays')).status()).toBe(200);
  const refused = await owner.api.post('/api/displays', {
    siteId: await owner.api.siteId(),
    name: `ZZ licence refused ${runId}`,
    canvas: { width: 1920, height: 1080 },
  });
  expect(refused.status(), await refused.text()).toBe(409);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
    'licence_required',
  );
});

test('staff grant 2 screens: after a reload the banner is gone, two players pair and a third is refused at the limit', async () => {
  // Three players and three runs of the wizard: more than the default budget in the worst case.
  test.setTimeout(300_000);
  const { page } = owner;
  const granted = staffTool([
    'licence-grant',
    '--org',
    SECOND_ORG_ID,
    '--org-name',
    ORG_NAME,
    '--plan',
    'essential',
    '--screens',
    '2',
    // More than 60 days ahead, so the banner does not say the licence ends soon.
    '--until',
    sydneyDayAhead(120),
    '--reason',
    'contract',
    '--request-ref',
    `e2e-25-grant-${runId}`,
    '--executed-by',
    STAFF,
  ]);
  twoScreenNumber =
    new RegExp(`Licence (${LICENCE_NUMBER.source}) written\\.`).exec(granted)?.[1] ?? '';
  expect(twoScreenNumber, granted).toMatch(LICENCE_NUMBER);

  // The portal reads the session again on a reload: active, no banner.
  await page.reload();
  await expect(pageHeading(page, 'Licence')).toBeVisible();
  await expect(page.getByTestId('licence-state')).toContainText('Active');
  await expect(page.getByTestId('licence-banner')).toHaveCount(0);
  await expect(page.getByTestId(`licence-row-${twoScreenNumber}`)).toContainText('Current');

  await page.goto(`${PORTAL_URL}/screens`);
  await expect(page.getByTestId('screens-licences')).toHaveText('Screen licences: 0 of 2 in use.');
  await expect(page.getByTestId('screens-add').first()).toBeVisible();
  await expect(page.getByTestId('push-button')).toBeVisible();
  await expect(page.getByTestId('licence-banner')).toHaveCount(0);

  // Two screens, each paired with its own player in the wizard.
  for (const n of [1, 2]) {
    const player = await newPlayer();
    const code = await pairingCode(player);
    const id = await createScreenInWizard(page, {
      name: `ZZ licence screen ${String(n)} ${runId}`,
      width: 1920,
      height: 1080,
    });
    screenIds.push(id);
    await pairInWizard(page, code);
    await expectPhase(player, 'idle');
  }

  // A third screen: the claim is refused at the limit, with the API's sentence.
  const third = await newPlayer();
  const code = await pairingCode(third);
  const thirdId = await createScreenInWizard(page, {
    name: `ZZ licence screen 3 ${runId}`,
    width: 1920,
    height: 1080,
  });
  screenIds.push(thirdId);
  await page.getByLabel('Pairing code shown on the player').fill(code);
  await page.getByRole('button', { name: 'Pair player' }).click();
  const form = page.getByTestId('screen-wizard-pair-form');
  await expect(form).toContainText('The player was not paired');
  await expect(form).toContainText(LIMIT_TEXT);
  await expect(form).toContainText('licence_limit_reached');
  await expect(page.getByText('Code accepted', { exact: true })).toHaveCount(0);
  // The screen has no player, and the third player still shows its code.
  const thirdScreen = await owner.api.get(`/api/displays/${thirdId}`);
  expect(thirdScreen.status()).toBe(200);
  expect(((await thirdScreen.json()) as { player: unknown }).player).toBeNull();
  await expectPhase(third, 'pairing');
  await expect(third.getByTestId('pairing-code')).toBeVisible();

  await page.goto(`${PORTAL_URL}/screens`);
  await expect(page.getByTestId('screens-licences')).toHaveText('Screen licences: 2 of 2 in use.');
  expect((await sessionLicence()).screens).toEqual({ limit: 2, inUse: 2, drop: null });
});

test('staff end the licence now: the Owner reads the locked banner with its last day, the controls go again, and the Licence page lists each licence with its status', async () => {
  const { page } = owner;
  const ended = staffTool([
    'licence-end',
    '--org',
    SECOND_ORG_ID,
    '--org-name',
    ORG_NAME,
    '--licence',
    twoScreenNumber,
    '--now',
    '--request-ref',
    `e2e-25-end-${runId}`,
    '--executed-by',
    STAFF,
  ]);
  expect(ended).toContain(`Licence ${twoScreenNumber} now ends at`);
  const locked = await sessionLicence();
  expect(locked.state).toBe('locked');
  expect(locked.lockedSince).not.toBeNull();
  const lastDay = lastDayInSydney(locked.lockedSince ?? '');

  // Still on the Screens page: a reload reads the session again.
  await page.reload();
  await expect(pageHeading(page, 'Screens')).toBeVisible();
  await expect(page.getByTestId('licence-banner')).toContainText('Licence ended');
  await expect(page.getByTestId('licence-banner-text')).toHaveText(
    `Your licence ended on ${lastDay}. Screens keep playing. Nothing can be changed until it is renewed. Ask TINNOX to renew it.`,
  );
  // No licence counts now; the two players stay connected, as the Licence page counts below.
  await expect(page.getByTestId('screens-licences')).toHaveText('Screen licences: none now.');
  await expectScreensListKnown(page);
  await expect(page.getByTestId('screens-add')).toHaveCount(0);
  await expect(page.getByTestId('push-button')).toHaveCount(0);

  await page.goto(`${PORTAL_URL}/media`);
  await expect(page.getByTestId('media-library-count')).not.toHaveText('Loading media');
  await expect(page.getByTestId('media-library-add')).toHaveCount(0);

  await page.goto(`${PORTAL_URL}/licence`);
  await expect(pageHeading(page, 'Licence')).toBeVisible();
  await expect(page.getByTestId('licence-state')).toContainText('Locked');
  await expect(page.getByTestId('licence-screens')).toHaveText('2 in use');
  await expect(page.getByTestId('licence-state-line')).toHaveText(
    `No licence counts now: the last one ended on ${lastDay}. The organisation is read-only.`,
  );
  const endedRow = page.getByTestId(`licence-row-${twoScreenNumber}`);
  await expect(endedRow).toContainText('Essential');
  await expect(endedRow).toContainText('Ended');
  await expect(endedRow).toContainText(lastDay);
  for (const number of seededNumbers) {
    await expect(page.getByTestId(`licence-row-${number}`)).toContainText('Void');
  }

  expect(await cspViolations(page)).toEqual([]);
});

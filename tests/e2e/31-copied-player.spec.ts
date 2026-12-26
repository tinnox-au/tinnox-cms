/**
 * One player's storage copied to a second browser, both running at once: the case threat T7 has
 * always named, "two contexts with one token" (docs/licence-copied-players-design.md section 6.6;
 * RES-137). The real stack: the production player in two browser contexts, its own 15 s heartbeats,
 * the API and its copy_episodes job. The second context starts from the whole storage of the first,
 * as a copied browser profile does. It is kept in memory: it holds the device credential.
 *
 * The rule's edges, the audit row's transaction and the staff e-mail are held at the unit and
 * integration levels (packages/domain/src/copy-detection.test.ts,
 * apps/api/test/copy-episodes.integration.test.ts) and not repeated here.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { operatorSession } from './support/contexts.ts';
import { auditRows, staffTool } from './support/licence.ts';
import {
  expectPhase,
  openPlayer,
  pairingCode,
  readRecord,
  type Registration,
} from './support/player.ts';
import { API_URL } from './support/stack.ts';
import { FIRST_ORG_ID } from './support/web-fixtures.ts';

const COPIES_SEEN = 'org.licence_copies_seen';

/** The runs `page` names in its heartbeats, each with how many the API answered 200. */
function runsOf(page: Page): Map<string, number> {
  const runs = new Map<string, number>();
  page.on('response', (response) => {
    if (response.url() !== `${API_URL}/player/heartbeat` || response.status() !== 200) return;
    const { run } = response.request().postDataJSON() as { run?: string };
    runs.set(run ?? 'none', (runs.get(run ?? 'none') ?? 0) + 1);
  });
  return runs;
}

test('two contexts with one token: the copy is recorded once, shown to staff and not to the customer, and revoking stops both', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const name = `ZZ copied ${randomUUID().slice(0, 8)}`;
  const contexts: BrowserContext[] = [];
  try {
    const { context, api } = await operatorSession(browser, 'admin');
    contexts.push(context);
    const display = await api.createDisplay({ name, canvas: { width: 640, height: 360 } });
    const seen = async () =>
      (await auditRows(FIRST_ORG_ID)).filter(
        (row) => row.action === COPIES_SEEN && row.object_id === display.id,
      );

    const first = await browser.newContext({ viewport: { width: 640, height: 360 } });
    contexts.push(first);
    const original = await first.newPage();
    const originalRuns = runsOf(original);
    await openPlayer(original);
    expect((await api.claim(display.id, await pairingCode(original))).status()).toBe(200);
    await expectPhase(original, 'idle');

    const second = await browser.newContext({
      viewport: { width: 640, height: 360 },
      storageState: await first.storageState({ indexedDB: true }),
    });
    contexts.push(second);
    const copy = await second.newPage();
    const copyRuns = runsOf(copy);
    await openPlayer(copy);
    // Paired from its first moment, with the same registration: nobody typed a code.
    await expectPhase(copy, 'idle');
    const registrations = await Promise.all(
      [original, copy].map((page) => readRecord<Registration>(page, 'registration')),
    );
    expect(registrations[0]?.registrationId).toBeTruthy();
    expect(registrations[1]?.registrationId).toBe(registrations[0]?.registrationId);

    // Ten returns take about 75 to 90 seconds at 15 s each, and the job runs about once a minute.
    await expect.poll(async () => (await seen()).length, { timeout: 240_000 }).toBe(1);
    expect([originalRuns.size, copyRuns.size]).toEqual([1, 1]);
    expect([...copyRuns.keys()]).not.toEqual([...originalRuns.keys()]);
    expect([...originalRuns.keys(), ...copyRuns.keys()]).not.toContain('none');

    // Staff see it; the customer's activity log leaves the row out.
    expect(staffTool(['licence-list', '--org', FIRST_ORG_ID])).toContain(display.id);
    const activity = await api.get('/api/audit?limit=100');
    expect(activity.status()).toBe(200);
    const log = await activity.text();
    expect(log).toContain(display.id);
    expect(log).not.toContain(COPIES_SEEN);

    // A copy keeps working until a person revokes the player, which stops every copy.
    await expectPhase(copy, 'idle');
    expect((await api.post(`/api/displays/${display.id}/revoke-player`)).ok()).toBe(true);
    await expectPhase(original, 'revoked');
    await expectPhase(copy, 'revoked');
    // Still one episode, one row, though both went on reporting after it was recorded.
    expect(await seen()).toHaveLength(1);
  } finally {
    for (const context of contexts.reverse()) await context.close();
  }
});

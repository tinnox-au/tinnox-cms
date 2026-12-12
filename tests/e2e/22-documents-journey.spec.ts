/**
 * A PDF document end to end (CMS-17, build step 7; docs/portal-v2/stage-c-documents.md sections
 * 4, 6, 6.1 and 5.7). Everything is the real stack: Keycloak sign-in, the API process, the media
 * worker container with documents switched on (it converts the PDF in its confined child), the
 * production portal and the production player build. Nothing is answered by this file.
 *
 * The suite needs documents on in both the API and the worker: `e2eApiEnvironment` gives the API
 * `MEDIA_DOCUMENTS_ENABLED=true`, and `requireInfrastructure` refuses a worker container started
 * without it (support/stack.ts). The workflow sets it for `npm run infra:up`.
 *
 * The journey: an Admin uploads a three-page PDF in the media library; the worker turns it into
 * three pages, each with a thumbnail; the details page shows the page strip. A playlist holds the
 * document with page 2 skipped and page 3 on its own time; publishing expands it into pages 1 and
 * 3, which the player shows in turn, each for its own time. The playback report then names the
 * document once in the summary and each page, by the document's name, in the detail file.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PLAYBACK_DETAIL_CSV_COLUMNS, PLAYBACK_SUMMARY_CSV_COLUMNS } from '@tinnox/contracts';
import { slidesPdf } from '../../scripts/lib/pdf-fixtures.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import type { PublishResult } from './support/operator.ts';
import { expectPhase, openPlayer, pairingCode } from './support/player.ts';
import {
  aroundToday,
  openReport,
  parseCsv,
  rowOf,
  rowTestId,
  sendPlayerAway,
  showings,
  storedTotals,
  watchShowings,
  type Showing,
} from './support/playback.ts';
import {
  cspViolations,
  mediaRow,
  mediaStatus,
  uploadInLibrary,
  watchCspViolations,
} from './support/portal.ts';
import { PORTAL_URL } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const documentName = `ZZ brochure ${runId}.pdf`;
const PAGES = 3;
/** The time per page, and page 3's own time; page 2 is skipped. */
const PAGE_MS = 4_000;
const PAGE_3_MS = 2_000;
/**
 * How far a page's time on screen may be from its time in the manifest, as the DOM showed it. The
 * presenter decodes the next page when the current one's time is up and reveals it then
 * (apps/player-web/src/ui/presenter.ts), so a hold is the page's time plus the decode of a
 * 3840 px JPEG, which a loaded runner with software rendering can stretch; the test server's
 * simulator saw 20 to 32 ms (section 5.7). 1 s still tells the 4 s pages from the 2 s one.
 */
const HOLD_SLACK_MS = 1_000;

let admin: OperatorSession;
let documentId = '';
/** SHA-256 of each page's JPEG, as `GET /api/media/:id/pages/:n` serves it, by page number. */
const pageHashes = new Map<number, string>();
let player: { context: BrowserContext; page: Page; displayId: string } | null = null;
let published: PublishResult | null = null;

test.beforeAll(async ({ browser }) => {
  admin = await operatorSession(browser, 'admin');
});

test.afterAll(async () => {
  await player?.context.close();
  await admin.context.close();
});

test('a PDF uploaded in the media library becomes a ready document with a page and a thumbnail for each page', async () => {
  test.setTimeout(180_000);
  const page = admin.page;
  await watchCspViolations(page);
  await uploadInLibrary(page, [
    { name: documentName, mimeType: 'application/pdf', buffer: slidesPdf(PAGES) },
  ]);
  await page.keyboard.press('Escape');
  const row = mediaRow(page, documentName);
  // One document's job takes the worker's 120 s ceiling at most; three small slides take seconds.
  await expect(mediaStatus(row)).toHaveAttribute('data-status', 'ready', { timeout: 130_000 });
  const testId = await row.getAttribute('data-testid');
  documentId = testId?.replace('media-library-row-', '') ?? '';
  expect(documentId).toMatch(/^[0-9a-f-]{36}$/);

  const media = (await (await admin.api.get(`/api/media/${documentId}`)).json()) as {
    kind: string;
    mimeType: string;
    pageCount: number | null;
  };
  expect(media).toMatchObject({ kind: 'document', mimeType: 'application/pdf', pageCount: PAGES });

  // Every page and its thumbnail is a JPEG; the page after the last is not found.
  for (let n = 1; n <= PAGES; n += 1) {
    for (const suffix of ['', '/thumbnail']) {
      const response = await admin.api.get(`/api/media/${documentId}/pages/${String(n)}${suffix}`);
      expect(response.status(), `page ${String(n)}${suffix}`).toBe(200);
      expect(response.headers()['content-type']).toMatch(/^image\/jpeg/);
      const body = await response.body();
      expect([...body.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
      if (suffix === '') pageHashes.set(n, createHash('sha256').update(body).digest('hex'));
    }
  }
  expect(
    (await admin.api.get(`/api/media/${documentId}/pages/${String(PAGES + 1)}`)).status(),
  ).toBe(404);
  // Three different pages.
  expect(new Set(pageHashes.values()).size).toBe(PAGES);

  // The details page shows the strip, every thumbnail drawn.
  await page.goto(`${PORTAL_URL}/media/${documentId}`);
  const strip = page.getByTestId('media-detail-page');
  await expect(strip).toHaveCount(PAGES);
  for (let i = 0; i < PAGES; i += 1) {
    const image = strip.nth(i).locator('img');
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth), {
        message: `thumbnail of page ${String(i + 1)}`,
      })
      .toBeGreaterThan(0);
  }
  expect(await cspViolations(page)).toEqual([]);
});

test('published with page 2 skipped and page 3 on its own time, the player shows pages 1 and 3 in turn, each for its time', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  expect(documentId, 'the document of the test before').not.toBe('');
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await context.newPage();
  await watchCspViolations(page);
  await watchShowings(page);
  const { id: displayId } = await admin.api.createDisplay({
    name: `ZZ document ${runId}`,
    canvas: { width: 1920, height: 1080 },
  });
  player = { context, page, displayId };
  await openPlayer(page);
  expect((await admin.api.claim(displayId, await pairingCode(page))).status()).toBe(200);
  await expectPhase(page, 'idle');

  const { id: playlistId } = await admin.api.createPlaylist(`ZZ document ${runId}`);
  const saved = await admin.api.replace(`/api/playlists/${playlistId}`, {
    name: `ZZ document ${runId}`,
    items: [
      {
        documentId,
        pageDurationMs: PAGE_MS,
        fit: 'contain',
        pageExceptions: [
          { page: 2, durationMs: 0 },
          { page: 3, durationMs: PAGE_3_MS },
        ],
      },
    ],
  });
  expect(saved.status(), await saved.text()).toBe(200);
  published = await admin.api.publish(playlistId, displayId);

  // Expanded into pages 1 and 3, in that order: the manifest's assets are the page rows, not the
  // document, and carry the hashes of the pages the API serves.
  const assets = published.manifest.assets;
  expect(assets.map((a) => a.sha256)).toEqual([pageHashes.get(1), pageHashes.get(3)]);
  expect(assets.map((a) => a.assetId)).not.toContain(documentId);
  const [page1, page3] = assets.map((a) => a.assetId) as [string, string];

  // Two full rounds after the first reveal: 1, 3, 1, 3, 1.
  await expect
    .poll(async () => (await showings(page)).filter((s) => s.assetId !== null).length, {
      message: 'waiting for the player to show two rounds of the document',
      timeout: 120_000,
      intervals: [500],
    })
    .toBeGreaterThanOrEqual(5);
  const shown = (await showings(page)).filter(
    (s): s is Showing & { assetId: string } => s.assetId !== null,
  );
  expect(new Set(shown.map((s) => s.assetId))).toEqual(new Set([page1, page3]));
  const first = shown.findIndex((s) => s.assetId === page1);
  const round = shown.slice(first, first + 5);
  expect(round.map((s) => s.assetId)).toEqual([page1, page3, page1, page3, page1]);
  for (let i = 0; i < 4; i += 1) {
    const current = round[i];
    const next = round[i + 1];
    if (current === undefined || next === undefined) throw new Error('a round is too short');
    const held = next.at - current.at;
    const expected = current.assetId === page1 ? PAGE_MS : PAGE_3_MS;
    expect(
      Math.abs(held - expected),
      `held ${String(held)} ms; expected ${String(expected)} ms`,
    ).toBeLessThanOrEqual(HOLD_SLACK_MS);
  }
  expect(await cspViolations(page)).toEqual([]);
});

test('the playback report names the document once in the summary and each page by the document’s name in the detail file', async () => {
  test.setTimeout(180_000);
  if (player === null || published === null) throw new Error('the screen of the test before');
  const { displayId } = player;
  const [page1, page3] = published.manifest.assets.map((a) => a.assetId) as [string, string];
  // Sending the player away closes its open record and sends its last batch (support/playback.ts).
  await sendPlayerAway(player.page);

  const page = admin.page;
  const query = aroundToday(displayId);
  // Wait on the stored records, not the report: the member may ask for 30 reports a minute.
  const session = await admin.api.session();
  const orgId = session.organization?.id ?? '';
  await expect
    .poll(async () => (await storedTotals(orgId, displayId)).records, {
      message: 'waiting for the player’s last batch to be stored',
      timeout: 60_000,
      intervals: [1_000],
    })
    .toBeGreaterThanOrEqual(4);
  const report = await openReport(page, query);
  expect(rowOf(report, displayId, documentId)?.plays ?? 0).toBeGreaterThanOrEqual(4);
  const rows = report.rows.filter((r) => r.display?.id === displayId);
  // One row, the document: its pages are added together under it.
  expect(rows.map((r) => r.item)).toEqual([
    expect.objectContaining({ id: documentId, type: 'document', name: documentName }),
  ]);
  const row = rows[0];
  if (row === undefined) throw new Error('no row');
  await expect(page.getByTestId(rowTestId(row))).toContainText(documentName);

  const files: Record<'summary' | 'detail', string> = { summary: '', detail: '' };
  for (const kind of ['summary', 'detail'] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: `Download ${kind} (CSV)` }).click();
    files[kind] = readFileSync(await (await download).path(), 'utf8');
  }
  const summary = parseCsv(files.summary);
  expect(summary.header).toEqual([...PLAYBACK_SUMMARY_CSV_COLUMNS]);
  const summaryRows = summary.rows.filter((r) => r['screen_id'] === displayId);
  expect(summaryRows.map((r) => [r['item_type'], r['item_id'], r['item_name']])).toEqual(
    summaryRows.map(() => ['document', documentId, documentName]),
  );
  expect(summaryRows.length).toBeGreaterThan(0);

  const detail = parseCsv(files.detail);
  expect(detail.header).toEqual([...PLAYBACK_DETAIL_CSV_COLUMNS]);
  const detailRows = detail.rows.filter((r) => r['screen_id'] === displayId);
  const named = new Map([
    [page1, `${documentName}, page 1`],
    [page3, `${documentName}, page 3`],
  ]);
  for (const r of detailRows) {
    expect(r['item_type']).toBe('image');
    expect(named.get(r['item_id'] ?? ''), `the detail row of ${r['item_id'] ?? ''}`).toBe(
      r['item_name'],
    );
  }
  expect(new Set(detailRows.map((r) => r['item_id']))).toEqual(new Set([page1, page3]));
});

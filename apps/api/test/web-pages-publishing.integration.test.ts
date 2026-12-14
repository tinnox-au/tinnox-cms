/**
 * Publishing a web page and reporting its plays (CMS-18 step 6; docs/portal-v2/stage-c-web-pages.md
 * sections 4.1, 4.3, 6 and 9.6): a web item resolved into manifest version 6 behind both switches
 * and the one-zone rule, through publish, the push plan and push, for a playlist, a schedule and
 * a layout; its fallback image a file of the publication (migration 0025), which the player may
 * download; the playback report naming it `web` by its name; and its address in the manifest the
 * device reads and in no audit row, log line or error.
 */
import { randomUUID } from 'node:crypto';
import {
  ManifestV6Schema,
  PlaybackReportResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  ROUTES,
  type FitMode,
  type Manifest,
  type ManifestWebItem,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  auditEvents,
  capturedLogs,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  createWebPage,
  desiredPublicationId,
  imageItem,
  layoutZones,
  pairPlayer,
  publishImages,
  push,
  readyImage,
  replaceDocument,
  scheduleEvent,
  signIn,
  startTestApp,
  switchWebPages,
  type LoggedLine,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const OFF_SENTENCE =
  'Item 2 is a web page, and web pages are not switched on for this organisation. Ask TINNOX to turn them on.';

/** Made-up secret link parts; plain words, so no secret scanner takes them for a token. */
const HOST = 'wall-board.customer-site.com';
const SECRET = 'plain-words-share-link';
const ADDRESS = `https://${HOST}/share/${SECRET}?view=wall`;
const NEEDLES = [HOST, SECRET, 'view=wall', 'customer-site'];

describe('publishing a web page (section 4.1)', () => {
  let t: TestApp;
  let off: TestApp;
  let lines: LoggedLine[];
  let org: TestOrg;
  let alice: Operator;

  beforeAll(async () => {
    const captured = capturedLogs();
    lines = captured.lines;
    t = await startTestApp({ WEB_PAGES_ENABLED: 'true' }, 1000, { logger: captured.logger });
    off = await startTestApp({ WEB_PAGES_ENABLED: 'false' });
    org = await createOrg('Web pages published');
    await switchWebPages(org, true);
    alice = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
    await off.close();
  });

  const publish = (operator: Operator, playlistId: string, displayId: string) =>
    operator.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId },
    });

  const assetRows = (publicationId: string) =>
    withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ position: number; media_id: string }>(
        `SELECT position, media_id FROM publication_asset
         WHERE publication_id = $1 AND org_id = app_org_id() ORDER BY position`,
        [publicationId],
      );
      return rows;
    });

  const manifestOf = async (player: PairedPlayer): Promise<Manifest> => {
    const response = await fetch(`${t.url}${ROUTES.playerManifest}`, { headers: player.headers });
    expect(response.status).toBe(200);
    return ManifestV6Schema.parse(((await response.json()) as { manifest: unknown }).manifest);
  };

  const mediaUrls = (player: PairedPlayer, publicationId: string, assetIds: string[]) =>
    fetch(`${t.url}${ROUTES.playerMediaUrls}`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ publicationId, assetIds }),
    });

  it('[B25] writes a web item into manifest version 6 with its address, width, time and fallback image, a file the player may download', async () => {
    const fallback = await readyImage(t, alice, { width: 64, height: 36 });
    const image = await readyImage(t, alice, { width: 48, height: 24 });
    const page = await createWebPage(alice, {
      name: 'Wall board',
      url: ADDRESS,
      pageWidthPx: 1280,
      fallbackMediaId: fallback.id,
    });
    const playlist = await createPlaylist(alice, 'Loop with a board', [
      imageItem(image.id, 5),
      appItem(page.id, 90),
    ]);
    const display = await createDisplay(alice, org, 'Board screen');

    const published = await publish(alice, playlist, display.id);
    expect(published.status).toBe(201);
    const body = (await published.json()) as { publicationId: string; manifest: unknown };
    const manifest = ManifestV6Schema.parse(body.manifest);
    expect(manifest.schemaVersion).toBe(6);
    const { defaultFit } = (await (await alice.fetch(`/api/displays/${display.id}`)).json()) as {
      defaultFit: FitMode;
    };
    const web: ManifestWebItem = {
      kind: 'web',
      appId: page.id,
      url: ADDRESS,
      pageWidthPx: 1280,
      durationMs: 90_000,
      fallback: {
        assetId: fallback.id,
        mediaType: 'image/png',
        bytes: expect.any(Number) as number,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
        fit: defaultFit,
        width: 64,
        height: 36,
      },
      availableFrom: null,
      availableUntil: null,
    };
    expect(manifest.assets[1]).toEqual(web);

    // One asset row per file, the fallback image at its web item's position (migration 0025).
    expect(await assetRows(body.publicationId)).toEqual([
      { position: 0, media_id: image.id },
      { position: 1, media_id: fallback.id },
    ]);

    // The device reads the address in its manifest, and may download the fallback image, but
    // the web page's own id is no file.
    const player = await pairPlayer(t, alice, display.id);
    expect((await manifestOf(player)).assets[1]).toEqual(web);
    expect((await mediaUrls(player, body.publicationId, [fallback.id])).status).toBe(200);
    expect((await mediaUrls(player, body.publicationId, [page.id])).status).toBe(404);

    // Another organisation's player gets nothing of this publication: not its manifest, not a
    // URL for its fallback image (the same 404 as a publication never issued).
    const neighbour = await createOrg('Web pages neighbour');
    const bob = await signIn(t, neighbour);
    const theirs = await createDisplay(bob, neighbour, 'Neighbour screen');
    const theirPlayer = await pairPlayer(t, bob, theirs.id);
    expect((await mediaUrls(theirPlayer, body.publicationId, [fallback.id])).status).toBe(404);
    expect((await mediaUrls(theirPlayer, randomUUID(), [fallback.id])).status).toBe(404);
  });

  it('writes a null fallback, and no asset row, for a web page without a fallback image', async () => {
    const page = await createWebPage(alice, { name: 'No fallback' });
    const playlist = await createPlaylist(alice, 'Board alone', [appItem(page.id, 30)]);
    const display = await createDisplay(alice, org, 'Bare board screen');
    const published = await publish(alice, playlist, display.id);
    expect(published.status).toBe(201);
    const body = (await published.json()) as { publicationId: string; manifest: unknown };
    const manifest = ManifestV6Schema.parse(body.manifest);
    expect(manifest.assets).toEqual([expect.objectContaining({ kind: 'web', fallback: null })]);
    expect(await assetRows(body.publicationId)).toEqual([]);
  });

  it('keeps the manifest version of a publication without a web item', async () => {
    const display = await createDisplay(alice, org, 'Image screen');
    const image = await readyImage(t, alice);
    const { publicationId } = await publishImages(alice, display.id, [image.id]);
    const stored = await withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ v: number }>(
        "SELECT (manifest ->> 'schemaVersion')::int AS v FROM publication WHERE id = $1",
        [publicationId],
      );
      return rows[0]?.v;
    });
    expect(stored).toBe(1);
  });

  it('[B25] refuses publish, the plan and push while either switch is off, and publishes once both are on', async () => {
    const page = await createWebPage(alice, { name: 'Gated board' });
    const image = await readyImage(t, alice);
    const playlist = await createPlaylist(alice, 'Gated loop', [
      imageItem(image.id, 5),
      appItem(page.id, 60),
    ]);
    const display = await createDisplay(alice, org, 'Gated screen');
    await assignPlaylist(alice, display.id, playlist);
    const refused = {
      code: 'publication_rejected',
      message: OFF_SENTENCE,
      details: [{ path: 'items[1]', message: OFF_SENTENCE, code: 'web_pages_not_enabled' }],
    };

    const expectRefused = async (operator: Operator) => {
      const published = await publish(operator, playlist, display.id);
      expect(published.status).toBe(422);
      expect(((await published.json()) as { error: unknown }).error).toMatchObject(refused);
      const plan = PushPlanResponseSchema.parse(await (await operator.fetch('/api/push')).json());
      expect(plan.items.find((row) => row.display.id === display.id)).toMatchObject({
        state: 'blocked',
        issues: [{ code: 'web_pages_not_enabled' }],
      });
      const pushed = PushResponseSchema.parse(await (await push(operator, [display.id])).json());
      expect(pushed.results).toMatchObject([
        { outcome: 'rejected', publicationId: null, issues: [{ code: 'web_pages_not_enabled' }] },
      ]);
      expect(await desiredPublicationId(operator, display.id)).toBeNull();
    };

    // The organisation's flag off, the environment's on.
    await switchWebPages(org, false);
    await expectRefused(alice);
    // The environment's off, the flag on.
    await switchWebPages(org, true);
    await expectRefused(await signIn(off, org));

    // Both on: the push publishes, and the plan then says up to date.
    const pushed = PushResponseSchema.parse(await (await push(alice, [display.id])).json());
    expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
    const plan = PushPlanResponseSchema.parse(await (await alice.fetch('/api/push')).json());
    expect(plan.items.find((row) => row.display.id === display.id)?.state).toBe('up_to_date');

    // Switched off again: the screen keeps its publication, and the plan says blocked.
    await switchWebPages(org, false);
    const after = PushPlanResponseSchema.parse(await (await alice.fetch('/api/push')).json());
    expect(after.items.find((row) => row.display.id === display.id)?.state).toBe('blocked');
    expect(await desiredPublicationId(alice, display.id)).not.toBeNull();
    await switchWebPages(org, true);
  });

  it('writes version 6 with a schedule', async () => {
    const page = await createWebPage(alice, { name: 'Scheduled board' });
    const image = await readyImage(t, alice);
    const daytime = await createPlaylist(alice, 'Daytime', [imageItem(image.id, 5)]);
    const board = await createPlaylist(alice, 'Board hour', [appItem(page.id, 60)]);
    const schedule = await createSchedule(alice, 'With a board', daytime, [scheduleEvent(board)]);
    const display = await createDisplay(alice, org, 'Scheduled screen');
    await assignSchedule(alice, display.id, schedule.id);
    const pushed = PushResponseSchema.parse(await (await push(alice, [display.id])).json());
    expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
    const player = await pairPlayer(t, alice, display.id);
    const manifest = await manifestOf(player);
    expect(manifest.schemaVersion).toBe(6);
    expect('schedule' in manifest ? manifest.schedule?.events.length : 0).toBe(1);
  });

  it('[B25] takes web pages in one zone of a layout, and refuses them in two (section 4.3)', async () => {
    const page = await createWebPage(alice, { name: 'Zoned board' });
    const image = await readyImage(t, alice);
    const main = await createPlaylist(alice, 'Main with a board', [appItem(page.id, 60)]);
    const band = await createPlaylist(alice, 'Band', [imageItem(image.id, 5)]);
    const bandWithBoard = await createPlaylist(alice, 'Band with a board', [
      imageItem(image.id, 5),
      appItem(page.id, 60),
    ]);
    const one = await createLayout(alice, 'One web zone', layoutZones(main, band));
    const two = await createLayout(alice, 'Two web zones', layoutZones(main, bandWithBoard));
    const oneScreen = await createDisplay(alice, org, 'One web zone screen');
    const twoScreen = await createDisplay(alice, org, 'Two web zones screen');
    await assignLayout(alice, oneScreen.id, one.id);
    await assignLayout(alice, twoScreen.id, two.id);

    const plan = PushPlanResponseSchema.parse(await (await alice.fetch('/api/push')).json());
    expect(plan.items.find((row) => row.display.id === twoScreen.id)).toMatchObject({
      state: 'blocked',
      issues: [{ path: 'zones[1].playlist', code: 'web_in_more_than_one_zone' }],
    });
    const pushed = PushResponseSchema.parse(
      await (await push(alice, [oneScreen.id, twoScreen.id])).json(),
    );
    const outcome = (id: string) => pushed.results.find((r) => r.displayId === id);
    expect(outcome(oneScreen.id)).toMatchObject({ outcome: 'published' });
    expect(outcome(twoScreen.id)).toMatchObject({
      outcome: 'rejected',
      issues: [{ code: 'web_in_more_than_one_zone' }],
    });
    const player = await pairPlayer(t, alice, oneScreen.id);
    const manifest = await manifestOf(player);
    expect(manifest.schemaVersion).toBe(6);
    expect('zones' in manifest ? manifest.zones?.length : 0).toBe(2);
  });

  it('[B25] names a web page’s plays `web` by its name in the report and its files, never by its address (section 6)', async () => {
    const page = await createWebPage(alice, { name: 'Reported board', url: ADDRESS });
    const image = await readyImage(t, alice);
    const playlist = await createPlaylist(alice, 'Reported loop', [
      imageItem(image.id, 5),
      appItem(page.id, 60),
    ]);
    const display = await createDisplay(alice, org, 'Reported screen');
    const published = await publish(alice, playlist, display.id);
    expect(published.status).toBe(201);
    const { publicationId } = (await published.json()) as { publicationId: string };
    const player = await pairPlayer(t, alice, display.id);

    const record = (itemIndex: number, durationMs: number) => ({
      publicationId,
      itemIndex,
      zone: 0,
      endedAt: new Date(Date.now() - 20_000 - itemIndex * 70_000).toISOString(),
      durationMs,
      plays: 1,
      end: 'completed',
      obscured: 'none',
      clock: 'server',
    });
    const sent = await fetch(`${t.url}${ROUTES.playerPlays}`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        schemaVersion: 1,
        batchId: randomUUID(),
        sentAt: new Date().toISOString(),
        lost: 0,
        records: [record(0, 5000), record(1, 60_000)],
      }),
    });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ stored: 2, dropped: 0, duplicate: false });

    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const query = `from=${day(-1)}&to=${day(1)}&displayId=${display.id}`;
    const report = PlaybackReportResponseSchema.parse(
      await (await alice.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item`)).json(),
    );
    expect(
      report.rows.map((row) => [row.item?.type, row.item?.id, row.item?.name, row.plays]),
    ).toEqual(
      expect.arrayContaining([
        ['web', page.id, 'Reported board', 1],
        ['image', image.id, expect.any(String), 1],
      ]),
    );
    // Narrowed to the web page by its id, as for an app.
    const narrowed = PlaybackReportResponseSchema.parse(
      await (
        await alice.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item&appId=${page.id}`)
      ).json(),
    );
    expect(narrowed.rows.map((row) => [row.item?.type, row.onScreenMs])).toEqual([['web', 60_000]]);

    const files = [
      await (await alice.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=summary`)).text(),
      await (await alice.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=detail`)).text(),
    ];
    for (const file of files) {
      const line = file.split('\r\n').find((l) => l.includes(page.id));
      expect(line).toContain('"web"');
      expect(line).toContain('"Reported board"');
      for (const needle of NEEDLES) expect(file).not.toContain(needle);
    }
    const json = JSON.stringify([report, narrowed]);
    for (const needle of NEEDLES) expect(json).not.toContain(needle);

    // Taken out of the playlist and deleted: its plays are still `web`, an unknown item now, the
    // kind read from the manifest that played it.
    const saved = await replaceDocument(alice, `/api/playlists/${playlist}`, {
      name: 'Reported loop',
      items: [imageItem(image.id, 5)],
    });
    expect(saved.status).toBe(200);
    expect((await alice.fetch(`/api/web-pages/${page.id}`, { method: 'DELETE' })).status).toBe(204);
    const after = PlaybackReportResponseSchema.parse(
      await (await alice.fetch(`${ROUTES.reportsPlayback}?${query}&groupBy=item`)).json(),
    );
    expect(after.rows.find((row) => row.item?.id === page.id)?.item).toEqual({
      type: 'web',
      id: page.id,
      name: null,
      deleted: true,
    });
    const summaryAfter = await (
      await alice.fetch(`${ROUTES.reportsPlaybackExport}?${query}&kind=summary`)
    ).text();
    const goneLine = summaryAfter.split('\r\n').find((l) => l.includes(page.id));
    expect(goneLine).toContain('"web"');
    expect(goneLine).toContain('"Unknown item"');
  });

  it('[B25] puts the address in no audit row, log line or error after publishing, pushing, refusing and reporting', async () => {
    // Every test above used ADDRESS or a web page; this one adds a refused publish of it.
    const page = await createWebPage(alice, { name: 'Refused board', url: ADDRESS });
    const playlist = await createPlaylist(alice, 'Refused loop', [appItem(page.id, 60)]);
    const display = await createDisplay(alice, org, 'Refused screen');
    await switchWebPages(org, false);
    const refused = await publish(alice, playlist, display.id);
    expect(refused.status).toBe(422);
    const refusedPush = await push(alice, [display.id]);
    await switchWebPages(org, true);
    const errors = [await refused.text(), await refusedPush.text()].join('\n');

    const audit = JSON.stringify(await auditEvents(alice));
    const log = JSON.stringify(lines);
    // The haystacks are not empty: the publishes and pushes above were audited and logged.
    expect(audit).toContain('publication.create');
    expect(log).toContain('/api/push');
    expect(lines.length).toBeGreaterThan(20);
    for (const needle of NEEDLES) {
      expect(audit, `audit rows hold ${needle}`).not.toContain(needle);
      expect(log, `log lines hold ${needle}`).not.toContain(needle);
      expect(errors, `error answers hold ${needle}`).not.toContain(needle);
    }
  });
});

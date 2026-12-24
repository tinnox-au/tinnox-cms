/**
 * The playback report, operator side (CMS-16 step 4; docs/portal-v2/stage-c-playback-report.md
 * sections 7 and 8.2): the summary and its two CSV files, against real PostgreSQL.
 *
 * No route writes play records yet (POST /player/plays is step 3), so the records are written
 * here as the migrator, as the device route will store them: a batch row and its records, with
 * the receive time the database would stamp given explicitly.
 */
import { randomUUID } from 'node:crypto';
import {
  PLAYBACK_CSV_BOM,
  PLAYBACK_DETAIL_CSV_COLUMNS,
  PLAYBACK_SUMMARY_CSV_COLUMNS,
  isPlayTimeUncertain,
  PlaybackReportResponseSchema,
  PlayRecordClockSchema,
  ROLES,
  ROUTES,
  type PlaybackReportResponse,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DETAIL_EXTENT_HEAD, DETAIL_EXTENT_TAIL } from '../src/playback-sql.ts';
import {
  addMember,
  asMigratorIn,
  auditEvents,
  createApp,
  createDisplay,
  createOrg,
  expectError,
  faultHarness,
  pairPlayer,
  publishImages,
  readyImage,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const REPORT = ROUTES.reportsPlayback;
const EXPORT = ROUTES.reportsPlaybackExport;

/** A screen with a publication its records can name, and the image it published. */
interface Screen {
  readonly displayId: string;
  readonly publicationId: string;
  readonly mediaId: string;
}

/** One record as the test writes it; the defaults are a counted play of the screen's image. */
interface Rec {
  readonly endedAt: string;
  readonly durationMs: number;
  readonly mediaId?: string;
  readonly appId?: string;
  readonly plays?: number;
  readonly end?: string;
  readonly obscured?: string;
  readonly clock?: string;
  readonly zone?: number;
  readonly itemIndex?: number;
}

interface BatchOptions {
  readonly receivedAt?: string;
  readonly sentAt?: string;
  readonly lost?: number;
  readonly overLimit?: boolean;
}

describe('the playback report (CMS-16 step 4)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  /** A second site of the organisation, in another zone. */
  async function addSite(org: TestOrg, timezone: string): Promise<string> {
    const siteId = randomUUID();
    await asMigratorIn(org.orgId, (db) =>
      db.query('INSERT INTO site (id, org_id, name, timezone) VALUES ($1, $2, $3, $4)', [
        siteId,
        org.orgId,
        `Site in ${timezone}`,
        timezone,
      ]),
    );
    return siteId;
  }

  /** A screen at `siteId` (the organisation's first site unless given) with one image published. */
  async function screen(
    operator: Operator,
    org: TestOrg,
    name: string,
    siteId: string = org.siteId,
    app: TestApp = t,
  ): Promise<Screen> {
    const created = await operator.fetch('/api/displays', {
      method: 'POST',
      json: { siteId, name, canvas: { width: 640, height: 360 } },
    });
    expect(created.status).toBe(201);
    const displayId = ((await created.json()) as { id: string }).id;
    const media = await readyImage(app, operator);
    const { publicationId } = await publishImages(operator, displayId, [media.id]);
    return { displayId, publicationId, mediaId: media.id };
  }

  /** One batch and its records, as step 3 will store them. */
  async function store(
    org: TestOrg,
    on: Screen,
    registrationId: string,
    records: readonly Rec[],
    options: BatchOptions = {},
  ): Promise<void> {
    const receivedAt = options.receivedAt ?? new Date().toISOString();
    await asMigratorIn(org.orgId, async (db) => {
      const batch = await db.query<{ id: string }>(
        `INSERT INTO play_batch (org_id, display_id, registration_id, batch_id, sent_at,
                                 received_at, records, dropped, lost, over_limit)
         VALUES ($1, $2, $3, gen_random_uuid(), $4, $5, $6, 0, $7, $8) RETURNING id`,
        [
          org.orgId,
          on.displayId,
          registrationId,
          options.sentAt ?? receivedAt,
          receivedAt,
          options.overLimit === true ? 0 : Math.min(records.length, 100),
          options.lost ?? 0,
          options.overLimit ?? false,
        ],
      );
      for (const record of records) {
        const app = record.appId !== undefined;
        await db.query(
          `INSERT INTO play_record (org_id, display_id, batch, publication_id, item_index, zone,
                                    media_id, app_id, ended_at, received_at, duration_ms, plays,
                                    end_reason, obscured, clock, time_uncertain, evidence_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                   'logged')`,
          [
            org.orgId,
            on.displayId,
            batch.rows[0]?.id,
            on.publicationId,
            record.itemIndex ?? 0,
            record.zone ?? 0,
            app ? null : (record.mediaId ?? on.mediaId),
            app ? record.appId : null,
            record.endedAt,
            receivedAt,
            record.durationMs,
            record.plays ?? 1,
            record.end ?? 'completed',
            record.obscured ?? 'none',
            record.clock ?? 'server',
            // The mark step 3 stores with each record (section 3.6).
            isPlayTimeUncertain({
              clock: PlayRecordClockSchema.parse(record.clock ?? 'server'),
              sentAt: options.sentAt ?? receivedAt,
              receivedAt,
            }),
          ],
        );
      }
    });
  }

  /**
   * `count` records of one screen in batches of 100, as step 3 stores them: record g (from 1) ends
   * at `endedAt` plus g / `perSecond` whole seconds (all at `endedAt` when `perSecond` is 0), is
   * on screen for `durationMs` (or g ms when `ordinal`), and names the screen's image, or a media
   * id of its own when `distinctItems`, which names no media item (an unknown image).
   */
  async function bulk(
    org: TestOrg,
    on: Screen,
    registrationId: string,
    count: number,
    options: {
      readonly endedAt: string;
      readonly perSecond?: number;
      readonly distinctItems?: boolean;
      readonly ordinal?: boolean;
    },
  ): Promise<void> {
    await asMigratorIn(org.orgId, (db) =>
      db.query(
        `WITH batches AS (
           INSERT INTO play_batch (org_id, display_id, registration_id, batch_id, sent_at,
                                   received_at, records, dropped, lost)
           SELECT $1, $2, $3, gen_random_uuid(), now(), now(), 100, 0, 0
           FROM generate_series(1, ceil($7::int / 100.0)::int)
           RETURNING id
         ), numbered AS (SELECT id, row_number() OVER (ORDER BY id) AS n FROM batches)
         INSERT INTO play_record (org_id, display_id, batch, publication_id, item_index, zone,
                                  media_id, ended_at, received_at, duration_ms, plays,
                                  end_reason, obscured, clock, time_uncertain, evidence_type)
         SELECT $1, $2, numbered.id, $4, 0, 0,
                CASE WHEN $9::boolean THEN gen_random_uuid() ELSE $5::uuid END,
                $6::timestamptz + (CASE WHEN $8::int = 0 THEN 0 ELSE g / $8::int END)
                                  * interval '1 second',
                now(), CASE WHEN $10::boolean THEN g ELSE 1000 END, 1, 'completed', 'none',
                'server', false, 'logged'
         FROM generate_series(1, $7::int) g JOIN numbered ON numbered.n = 1 + (g - 1) / 100`,
        [
          org.orgId,
          on.displayId,
          registrationId,
          on.publicationId,
          on.mediaId,
          options.endedAt,
          count,
          options.perSecond ?? 1,
          options.distinctItems ?? false,
          options.ordinal ?? false,
        ],
      ),
    );
  }

  async function summary(operator: Operator, query: string): Promise<PlaybackReportResponse> {
    const response = await operator.fetch(`${REPORT}?${query}`);
    const text = await response.text();
    expect(response.status, text.slice(0, 300)).toBe(200);
    return PlaybackReportResponseSchema.parse(JSON.parse(text));
  }

  /** The bytes of a body as text, the byte-order mark kept (`Response.text()` drops it). */
  const bytesOf = async (response: Response): Promise<string> =>
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());

  async function file(operator: Operator, query: string): Promise<string> {
    const response = await operator.fetch(`${EXPORT}?${query}`);
    const text = await bytesOf(response);
    expect(response.status, text.slice(0, 300)).toBe(200);
    return text;
  }

  /** The lines of a CSV file after its byte-order mark: the header, the rows and a last ''. */
  const lines = (csv: string): string[] => {
    expect(csv.startsWith(PLAYBACK_CSV_BOM)).toBe(true);
    return csv.slice(PLAYBACK_CSV_BOM.length).split('\r\n');
  };

  it('lets every role read the summary and both files', async () => {
    const org = await createOrg('Playback roles');
    const owner = await signIn(t, org);
    const lobby = await screen(owner, org, 'Lobby');
    const player = await pairPlayer(t, owner, lobby.displayId);
    await store(org, lobby, player.registrationId, [
      { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 10_000 },
    ]);
    for (const role of ROLES) {
      const member = role === 'owner' ? owner : await signIn(t, await addMember(org, role));
      const report = await summary(member, 'from=2026-11-10&to=2026-11-10');
      expect(
        report.rows.map((row) => row.onScreenMs),
        role,
      ).toEqual([10_000]);
      expect(lines(await file(member, 'kind=summary&from=2026-11-10&to=2026-11-10'))).toHaveLength(
        3,
      );
      expect(lines(await file(member, 'kind=detail&from=2026-11-10&to=2026-11-10'))).toHaveLength(
        3,
      );
    }
  });

  it('shows another organisation nothing, answers its screen like an id never issued, and names items only from the caller’s rows', async () => {
    const orgA = await createOrg('Playback isolation A');
    const orgB = await createOrg('Playback isolation B');
    const alice = await signIn(t, orgA);
    const bob = await signIn(t, orgB);
    const a = await screen(alice, orgA, 'Alpha screen');
    const b = await screen(bob, orgB, 'Bravo screen');
    const aPlayer = await pairPlayer(t, alice, a.displayId);
    // A's media item has a name B must never see; A's records also name B's media item, which
    // play_record.media_id allows (no foreign key), and B's report must not name it either.
    await asMigratorIn(orgA.orgId, (db) =>
      db.query("UPDATE media SET original_name = 'Alpha secret.png' WHERE id = $1", [a.mediaId]),
    );
    await asMigratorIn(orgB.orgId, (db) =>
      db.query("UPDATE media SET original_name = 'Bravo secret.png' WHERE id = $1", [b.mediaId]),
    );
    await store(orgA, a, aPlayer.registrationId, [
      { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 10_000 },
      { endedAt: '2026-11-10T02:00:00.000Z', durationMs: 4_000, mediaId: b.mediaId },
    ]);
    const range = 'from=2026-11-10&to=2026-11-10';

    // A sees its own item by name, and B's id as an unknown item: never B's name.
    const own = await summary(alice, range);
    expect(own.rows.map((row) => row.item)).toEqual([
      { type: 'image', id: a.mediaId, name: 'Alpha secret.png', deleted: false },
      { type: 'image', id: b.mediaId, name: null, deleted: true },
    ]);
    const aDetail = await file(alice, `kind=detail&${range}`);
    expect(aDetail).toContain('"Unknown item"');
    expect(aDetail).not.toContain('Bravo');

    // B's report covers B's one screen and holds nothing of A's.
    for (const path of [
      `${REPORT}?${range}`,
      `${REPORT}?${range}&groupBy=item`,
      `${REPORT}?${range}&groupBy=day`,
      `${EXPORT}?kind=summary&${range}`,
      `${EXPORT}?kind=detail&${range}`,
    ]) {
      const response = await bob.fetch(path);
      expect(response.status, path).toBe(200);
      const text = await response.text();
      for (const leak of [a.displayId, a.mediaId, a.publicationId, 'Alpha', orgA.orgId]) {
        expect(text, `${path} leaks ${leak}`).not.toContain(leak);
      }
    }
    expect((await summary(bob, range)).screens.map((s) => s.display.id)).toEqual([b.displayId]);

    // A's screen, alone or beside B's own, gets exactly the answer of an id never issued.
    const unknown = randomUUID();
    for (const [foreign, none] of [
      [`${REPORT}?${range}&displayId=${a.displayId}`, `${REPORT}?${range}&displayId=${unknown}`],
      [
        `${REPORT}?${range}&displayId=${b.displayId}&displayId=${a.displayId}`,
        `${REPORT}?${range}&displayId=${b.displayId}&displayId=${unknown}`,
      ],
      [
        `${EXPORT}?kind=detail&${range}&displayId=${a.displayId}`,
        `${EXPORT}?kind=detail&${range}&displayId=${unknown}`,
      ],
    ] as const) {
      const { requestId: _one, ...real } = await expectError(await bob.fetch(foreign), 'not_found');
      const { requestId: _two, ...never } = await expectError(await bob.fetch(none), 'not_found');
      expect(real).toEqual(never);
      expect(real.message).toBe('The screen was not found.');
    }
    // A's media item as a filter is an empty report, the same as an id never issued.
    const byForeignItem = await summary(bob, `${range}&mediaId=${a.mediaId}`);
    const byUnknownItem = await summary(bob, `${range}&mediaId=${unknown}`);
    expect(byForeignItem).toEqual(byUnknownItem);
    expect(byForeignItem.rows).toEqual([]);
  });

  it('holds the range limits at their edges: 93 days for one named screen, 31 otherwise', async () => {
    const org = await createOrg('Playback ranges');
    const owner = await signIn(t, org);
    const one = await createDisplay(owner, org, 'One');
    const two = await createDisplay(owner, org, 'Two');
    const ok = async (query: string): Promise<void> => {
      expect((await owner.fetch(`${REPORT}?${query}`)).status, query).toBe(200);
    };
    const refused = async (query: string): Promise<void> => {
      const error = await expectError(await owner.fetch(`${REPORT}?${query}`), 'validation_failed');
      expect(error.details, query).toEqual([
        { path: 'to', message: expect.any(String) as unknown },
      ]);
    };
    // 31 days: every screen, or two named.
    await ok('from=2026-11-01&to=2026-12-01');
    await refused('from=2026-11-01&to=2026-12-02');
    await ok(`from=2026-11-01&to=2026-12-01&displayId=${one.id}&displayId=${two.id}`);
    await refused(`from=2026-11-01&to=2026-12-02&displayId=${one.id}&displayId=${two.id}`);
    // 93 days: exactly one named screen.
    await ok(`from=2026-11-01&to=2027-02-01&displayId=${one.id}`);
    await refused(`from=2026-11-01&to=2027-02-02&displayId=${one.id}`);
    await refused('from=2026-11-02&to=2026-11-01');
    // The export holds the same limits.
    await expectError(
      await owner.fetch(`${EXPORT}?kind=detail&from=2026-11-01&to=2026-12-02`),
      'validation_failed',
    );
    expect(
      (await owner.fetch(`${EXPORT}?kind=detail&from=2026-11-01&to=2027-02-01&displayId=${one.id}`))
        .status,
    ).toBe(200);
  });

  it('counts the days of each screen on its own clock, across a day boundary and a change of daylight saving', async () => {
    const org = await createOrg('Playback zones');
    const owner = await signIn(t, org);
    const perthSite = await addSite(org, 'Australia/Perth');
    const melbourne = await screen(owner, org, 'Melbourne screen');
    const perth = await screen(owner, org, 'Perth screen', perthSite);
    const player = await pairPlayer(t, owner, melbourne.displayId);
    // 10 November: Melbourne is UTC+11, Perth UTC+8. Each record is a power of two, so every
    // sum names its records.
    await store(org, melbourne, player.registrationId, [
      { endedAt: '2026-11-09T12:59:59.000Z', durationMs: 1 }, // 9 Nov, 23:59:59
      { endedAt: '2026-11-09T13:00:00.000Z', durationMs: 2 }, // 10 Nov, 00:00
      { endedAt: '2026-11-10T12:59:59.000Z', durationMs: 4 }, // 10 Nov, 23:59:59
      { endedAt: '2026-11-10T13:00:00.000Z', durationMs: 8 }, // 11 Nov, 00:00
    ]);
    await store(org, perth, player.registrationId, [
      { endedAt: '2026-11-09T15:59:59.000Z', durationMs: 16 }, // 9 Nov, 23:59:59
      { endedAt: '2026-11-09T16:00:00.000Z', durationMs: 32 }, // 10 Nov, 00:00
      { endedAt: '2026-11-10T15:59:59.000Z', durationMs: 64 }, // 10 Nov, 23:59:59
      { endedAt: '2026-11-10T16:00:00.000Z', durationMs: 128 }, // 11 Nov, 00:00
    ]);
    const tenth = await summary(owner, 'from=2026-11-10&to=2026-11-10');
    expect(
      tenth.rows.map((row) => [
        row.display?.name,
        row.onScreenMs,
        row.firstEndedAt,
        row.lastEndedAt,
      ]),
    ).toEqual([
      ['Perth screen', 96, '2026-11-09T16:00:00.000Z', '2026-11-10T15:59:59.000Z'],
      ['Melbourne screen', 6, '2026-11-09T13:00:00.000Z', '2026-11-10T12:59:59.000Z'],
    ]);
    expect(tenth.screens.map((s) => [s.display.name, s.display.timeZone])).toEqual([
      ['Melbourne screen', 'Australia/Melbourne'],
      ['Perth screen', 'Australia/Perth'],
    ]);
    // Grouped by day: the local day of each record's own screen.
    const days = await summary(owner, 'from=2026-11-09&to=2026-11-11&groupBy=day');
    expect(days.rows.map((row) => [row.day, row.onScreenMs, row.display, row.item])).toEqual([
      ['2026-11-11', 136, null, null],
      ['2026-11-10', 102, null, null],
      ['2026-11-09', 17, null, null],
    ]);

    // 4 October 2026: Melbourne moves from UTC+10 to UTC+11 at 02:00, so its day is 23 hours.
    await store(org, melbourne, player.registrationId, [
      { endedAt: '2026-10-03T13:59:59.000Z', durationMs: 1 }, // 3 Oct, 23:59:59 AEST
      { endedAt: '2026-10-03T14:00:00.000Z', durationMs: 2 }, // 4 Oct, 00:00 AEST
      { endedAt: '2026-10-04T12:59:59.000Z', durationMs: 4 }, // 4 Oct, 23:59:59 AEDT
      { endedAt: '2026-10-04T13:00:00.000Z', durationMs: 8 }, // 5 Oct, 00:00 AEDT
    ]);
    const one = `displayId=${melbourne.displayId}`;
    expect(
      (await summary(owner, `from=2026-10-04&to=2026-10-04&${one}`)).rows.map((row) => [
        row.onScreenMs,
        row.firstEndedAt,
        row.lastEndedAt,
      ]),
    ).toEqual([[6, '2026-10-03T14:00:00.000Z', '2026-10-04T12:59:59.000Z']]);
    const dst = await summary(owner, `from=2026-10-03&to=2026-10-05&groupBy=day&${one}`);
    expect(dst.rows.map((row) => [row.day, row.onScreenMs])).toEqual([
      ['2026-10-05', 8],
      ['2026-10-04', 6],
      ['2026-10-03', 1],
    ]);
    // The detail file gives the local time in the screen's zone beside UTC.
    const detail = lines(await file(owner, `kind=detail&from=2026-10-04&to=2026-10-04&${one}`));
    const local = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('played_until_local');
    expect(detail.slice(1, -1).map((line) => line.split(',')[local])).toEqual([
      '"2026-10-04T00:00:00.000"',
      '"2026-10-04T23:59:59.000"',
    ]);
  });

  it('groups by screen and item, by item, and by day, largest time on screen first', async () => {
    const org = await createOrg('Playback groups');
    const owner = await signIn(t, org);
    const north = await screen(owner, org, 'North');
    const south = await screen(owner, org, 'South');
    const app = await createApp(owner);
    const player = await pairPlayer(t, owner, north.displayId);
    await store(org, north, player.registrationId, [
      { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 1_000, plays: 1 },
      { endedAt: '2026-11-11T01:00:00.000Z', durationMs: 2_000, plays: 2 },
      { endedAt: '2026-11-10T02:00:00.000Z', durationMs: 4_000, appId: app.id, zone: 1 },
    ]);
    await store(org, south, player.registrationId, [
      { endedAt: '2026-11-10T03:00:00.000Z', durationMs: 8_000, plays: 3 },
      { endedAt: '2026-11-10T04:00:00.000Z', durationMs: 16_000, appId: app.id },
      // North's image on South's screen: one item across two screens.
      { endedAt: '2026-11-10T05:00:00.000Z', durationMs: 32_000, mediaId: north.mediaId },
    ]);
    const range = 'from=2026-11-10&to=2026-11-11';
    const byScreenItem = await summary(owner, range);
    expect(byScreenItem.groupBy).toBe('screen_item');
    expect(
      byScreenItem.rows.map((row) => [row.display?.name, row.item?.id, row.plays, row.onScreenMs]),
    ).toEqual([
      ['South', north.mediaId, 1, 32_000],
      ['South', app.id, 1, 16_000],
      ['South', south.mediaId, 3, 8_000],
      ['North', app.id, 1, 4_000],
      ['North', north.mediaId, 3, 3_000],
    ]);
    expect(byScreenItem.rows.every((row) => row.day === null)).toBe(true);
    const byItem = await summary(owner, `${range}&groupBy=item`);
    expect(
      byItem.rows.map((row) => [row.display, row.item?.id, row.plays, row.onScreenMs]),
    ).toEqual([
      [null, north.mediaId, 4, 35_000],
      [null, app.id, 2, 20_000],
      [null, south.mediaId, 3, 8_000],
    ]);
    expect(byItem.rows[1]?.item).toEqual({
      type: 'app',
      id: app.id,
      name: 'Lobby clock',
      deleted: false,
    });
    const byDay = await summary(owner, `${range}&groupBy=day`);
    expect(byDay.rows.map((row) => [row.day, row.plays, row.onScreenMs])).toEqual([
      ['2026-11-10', 7, 61_000],
      ['2026-11-11', 2, 2_000],
    ]);
    // One item, and one screen, narrow every grouping.
    const oneApp = await summary(owner, `${range}&appId=${app.id}&displayId=${north.displayId}`);
    expect(oneApp.rows.map((row) => row.onScreenMs)).toEqual([4_000]);
    expect(oneApp.screens.map((s) => s.display.name)).toEqual(['North']);
  });

  it('[B22] orders the rows by time on screen before the cap of 1 000 and says there are more', async () => {
    const org = await createOrg('Playback cap');
    const owner = await signIn(t, org);
    const busy = await screen(owner, org, 'Busy');
    const player = await pairPlayer(t, owner, busy.displayId);
    // 1 001 items, item n on screen for n ms. The ids name no media item, so each is an unknown
    // image (its kind from the manifest).
    await bulk(org, busy, player.registrationId, 1_001, {
      endedAt: '2026-11-10T01:00:00Z',
      perSecond: 0,
      distinctItems: true,
      ordinal: true,
    });
    for (const groupBy of ['screen_item', 'item'] as const) {
      const report = await summary(owner, `from=2026-11-10&to=2026-11-10&groupBy=${groupBy}`);
      expect(report.more, groupBy).toBe(true);
      expect(report.rows).toHaveLength(1_000);
      // The top of the list: 1 001 ms down to 2 ms; the 1 ms item is the one left out.
      expect(report.rows.map((row) => row.onScreenMs)).toEqual(
        Array.from({ length: 1_000 }, (_, i) => 1_001 - i),
      );
      expect(report.rows.every((row) => row.item?.type === 'image' && row.item.name === null)).toBe(
        true,
      );
    }
    const byDay = await summary(owner, 'from=2026-11-10&to=2026-11-10&groupBy=day');
    expect(byDay.more).toBe(false);
    expect(byDay.rows.map((row) => row.onScreenMs)).toEqual([(1_001 * 1_002) / 2]);
  });

  it('[B22] keeps obscured time apart and out of the totals, and counts records whose time is uncertain', async () => {
    const org = await createOrg('Playback obscured');
    const owner = await signIn(t, org);
    const lobby = await screen(owner, org, 'Lobby');
    const quiet = await readyImage(t, owner);
    const player = await pairPlayer(t, owner, lobby.displayId);
    const receivedAt = '2026-11-10T06:00:00.000Z';
    const reg = player.registrationId;
    await store(
      org,
      lobby,
      reg,
      [
        { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 10_000, plays: 2 },
        { endedAt: '2026-11-10T01:01:00.000Z', durationMs: 3_000, obscured: 'emergency' },
        { endedAt: '2026-11-10T01:02:00.000Z', durationMs: 5_000, obscured: 'slate' },
        { endedAt: '2026-11-10T01:03:00.000Z', durationMs: 7_000, obscured: 'hidden' },
        // Counted, and uncertain: the clock was not yet the server's.
        { endedAt: '2026-11-10T01:04:00.000Z', durationMs: 1_000, clock: 'floor' },
        // Obscured and uncertain: in neither count.
        {
          endedAt: '2026-11-10T01:05:00.000Z',
          durationMs: 500,
          obscured: 'hidden',
          clock: 'device',
        },
        // An item that was only ever under an emergency message: a row with nothing counted.
        {
          endedAt: '2026-11-10T01:06:00.000Z',
          durationMs: 6_000,
          obscured: 'emergency',
          mediaId: quiet.id,
        },
      ],
      { receivedAt },
    );
    // Sent three minutes before it was received: uncertain. Exactly two minutes: not.
    await store(org, lobby, reg, [{ endedAt: '2026-11-10T00:30:00.000Z', durationMs: 2_000 }], {
      receivedAt,
      sentAt: '2026-11-10T05:57:00.000Z',
    });
    await store(org, lobby, reg, [{ endedAt: '2026-11-10T02:00:00.000Z', durationMs: 4_000 }], {
      receivedAt,
      sentAt: '2026-11-10T05:58:00.000Z',
    });
    const report = await summary(owner, 'from=2026-11-10&to=2026-11-10');
    expect(report.rows).toEqual([
      {
        display: expect.objectContaining({ id: lobby.displayId }) as unknown,
        item: expect.objectContaining({ id: lobby.mediaId }) as unknown,
        day: null,
        plays: 5,
        onScreenMs: 17_000,
        obscuredMs: { emergency: 3_000, slate: 5_000, hidden: 7_500 },
        firstEndedAt: '2026-11-10T00:30:00.000Z',
        lastEndedAt: '2026-11-10T02:00:00.000Z',
        uncertainRecords: 2,
      },
      {
        display: expect.objectContaining({ id: lobby.displayId }) as unknown,
        item: expect.objectContaining({ id: quiet.id }) as unknown,
        day: null,
        plays: 0,
        onScreenMs: 0,
        obscuredMs: { emergency: 6_000, slate: 0, hidden: 0 },
        firstEndedAt: null,
        lastEndedAt: null,
        uncertainRecords: 0,
      },
    ]);
    // The detail file keeps every record, obscured and uncertain ones marked.
    const detail = lines(await file(owner, 'kind=detail&from=2026-11-10&to=2026-11-10'));
    const obscured = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('obscured');
    const source = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('time_source');
    expect(
      detail.slice(1, -1).map((line) => {
        const cells = line.split(',');
        return `${cells[obscured] ?? ''} ${cells[source] ?? ''}`;
      }),
    ).toEqual([
      '"none" "server;uncertain"',
      '"none" "server"',
      '"emergency" "server"',
      '"slate" "server"',
      '"hidden" "server"',
      '"none" "floor;uncertain"',
      '"hidden" "device;uncertain"',
      '"emergency" "server"',
      '"none" "server"',
    ]);
  });

  it('keeps deleted screens with records in the range, counts them against the 100, and says what each screen reported', async () => {
    const org = await createOrg('Playback many screens');
    const owner = await signIn(t, org);
    const gone = await screen(owner, org, 'Gone screen');
    const live = await screen(owner, org, 'Live screen');
    const goneReg = (await pairPlayer(t, owner, gone.displayId)).registrationId;
    const liveReg = (await pairPlayer(t, owner, live.displayId)).registrationId;
    await store(org, gone, goneReg, [{ endedAt: '2026-11-03T01:00:00.000Z', durationMs: 9_000 }]);
    // Live's records come from Gone's player: Live's own player never reported.
    await store(org, live, goneReg, [{ endedAt: '2026-11-03T02:00:00.000Z', durationMs: 1_000 }]);
    expect(
      (await owner.fetch(`/api/displays/${gone.displayId}`, { method: 'DELETE' })).status,
    ).toBe(204);
    const week = 'from=2026-11-01&to=2026-11-07';
    const report = await summary(owner, week);
    expect(
      report.rows.map((row) => [row.display?.name, row.display?.deleted, row.onScreenMs]),
    ).toEqual([
      ['Gone screen', true, 9_000],
      ['Live screen', false, 1_000],
    ]);
    expect(report.screens.map((s) => [s.display.name, s.display.deleted, s.everReported])).toEqual([
      ['Gone screen', true, false],
      ['Live screen', false, false],
    ]);
    // A deleted screen with nothing in the range is not listed, unless it is named.
    const later = 'from=2026-11-10&to=2026-11-12';
    expect((await summary(owner, later)).screens.map((s) => s.display.name)).toEqual([
      'Live screen',
    ]);
    expect(
      (await summary(owner, `${later}&displayId=${gone.displayId}`)).screens.map((s) => [
        s.display.name,
        s.display.deleted,
      ]),
    ).toEqual([['Gone screen', true]]);

    // Section 8.2: Live's current player reports from now on; a batch in the range said it lost
    // records, and one arrived over the daily limit. A batch received outside the range says
    // nothing about it.
    await store(org, live, liveReg, [{ endedAt: '2026-11-04T01:00:00.000Z', durationMs: 500 }], {
      receivedAt: '2026-11-04T01:00:30.000Z',
      lost: 12,
    });
    await store(org, live, liveReg, [], {
      receivedAt: '2026-11-05T00:00:00.000Z',
      overLimit: true,
    });
    await store(org, live, liveReg, [], { receivedAt: '2026-11-20T00:00:00.000Z', lost: 3 });
    const states = await summary(owner, `${week}&displayId=${live.displayId}`);
    expect(states.screens).toEqual([
      {
        display: expect.objectContaining({ name: 'Live screen' }) as unknown,
        everReported: true,
        recordsLost: true,
        overDailyLimit: true,
      },
    ]);
    expect(
      (await summary(owner, `from=2026-11-15&to=2026-11-16&displayId=${live.displayId}`)).screens,
    ).toEqual([
      {
        display: expect.objectContaining({ name: 'Live screen' }) as unknown,
        everReported: true,
        recordsLost: false,
        overDailyLimit: false,
      },
    ]);

    // 99 more live screens make 100 with Live: a request for every screen is answered...
    await asMigratorIn(org.orgId, (db) =>
      db.query(
        `INSERT INTO display (org_id, site_id, name, canvas_width, canvas_height)
         SELECT $1, $2, 'Filler ' || lpad(g::text, 3, '0'), 640, 360 FROM generate_series(1, 99) g`,
        [org.orgId, org.siteId],
      ),
    );
    expect((await summary(owner, later)).screens).toHaveLength(100);
    // ...until the range holds the deleted screen's records, which make it 101.
    const error = await expectError(await owner.fetch(`${REPORT}?${week}`), 'validation_failed');
    expect(error.details).toEqual([{ path: 'displayId', message: 'name up to 100 screens' }]);
    await expectError(await owner.fetch(`${EXPORT}?kind=summary&${week}`), 'validation_failed');
  });

  it('[B9.3] writes both files byte for byte, quoting every text cell and guarding one that starts like a formula, and audits nothing', async () => {
    const org = await createOrg('Playback files');
    const owner = await signIn(t, org);
    const lobby = await screen(owner, org, '=Lobby, "east"');
    const player = await pairPlayer(t, owner, lobby.displayId);
    const tag = async (scope: string, name: string): Promise<string> => {
      const response = await owner.fetch('/api/tags', { method: 'POST', json: { scope, name } });
      expect(response.status).toBe(201);
      return ((await response.json()) as { id: string }).id;
    };
    const screenTags = [await tag('display', 'Level 2'), await tag('display', '@front')];
    const mediaTags = [await tag('media', 'b-side'), await tag('media', 'A tag')];
    expect(
      (
        await owner.fetch(`/api/displays/${lobby.displayId}`, {
          method: 'PATCH',
          json: { tagIds: screenTags },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await owner.fetch(`/api/media/${lobby.mediaId}`, {
          method: 'PATCH',
          json: { tagIds: mediaTags },
        })
      ).status,
    ).toBe(200);
    await asMigratorIn(org.orgId, (db) =>
      db.query(`UPDATE media SET original_name = '=HYPERLINK("http://x","y")' WHERE id = $1`, [
        lobby.mediaId,
      ]),
    );
    const goneApp = randomUUID();
    const unknownMedia = randomUUID();
    await store(
      org,
      lobby,
      player.registrationId,
      [
        { endedAt: '2026-11-10T00:00:10.000Z', durationMs: 10_000, plays: 1 },
        {
          endedAt: '2026-11-10T00:00:20.000Z',
          durationMs: 10_000,
          plays: 0,
          end: 'running',
          obscured: 'emergency',
        },
      ],
      { receivedAt: '2026-11-10T00:00:30.000Z' },
    );
    await store(
      org,
      lobby,
      player.registrationId,
      [
        {
          endedAt: '2026-11-10T00:59:00.000Z',
          durationMs: 5_000,
          appId: goneApp,
          end: 'cut',
          clock: 'floor',
          zone: 1,
          itemIndex: 1,
        },
        // 00:30 on 11 November in Melbourne.
        {
          endedAt: '2026-11-10T13:30:00.000Z',
          durationMs: 3_000,
          mediaId: unknownMedia,
          end: 'failed',
        },
      ],
      { receivedAt: '2026-11-10T14:00:00.000Z', sentAt: '2026-11-10T13:55:00.000Z' },
    );
    const before = await auditEvents(owner);
    const range = 'from=2026-11-10&to=2026-11-11';

    const head = (columns: readonly string[]): string =>
      `${PLAYBACK_CSV_BOM}${columns.map((c) => `"${c}"`).join(',')}\r\n`;
    const id = lobby.displayId;
    const screenCells = `"${id}","'=Lobby, ""east""","'@front;Level 2"`;
    const zone = '"Australia/Melbourne"';
    const pub = `"${lobby.publicationId}"`;
    const imageCells = `"image","${lobby.mediaId}","'=HYPERLINK(""http://x"",""y"")","A tag;b-side"`;

    const detailResponse = await owner.fetch(`${EXPORT}?kind=detail&${range}`);
    expect(detailResponse.status).toBe(200);
    expect(detailResponse.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(detailResponse.headers.get('content-disposition')).toBe(
      'attachment; filename="playback-detail-2026-11-10-to-2026-11-11.csv"',
    );
    expect(detailResponse.headers.get('cache-control')).toBe('no-store');
    expect(await bytesOf(detailResponse)).toBe(
      head(PLAYBACK_DETAIL_CSV_COLUMNS) +
        `"2026-11-10T00:00:30.000Z",${screenCells},${imageCells},"2026-11-10T00:00:10.000Z","2026-11-10T11:00:10.000",${zone},10000,1,0,${pub},"completed","none","server","logged"\r\n` +
        `"2026-11-10T00:00:30.000Z",${screenCells},${imageCells},"2026-11-10T00:00:20.000Z","2026-11-10T11:00:20.000",${zone},10000,0,0,${pub},"running","emergency","server","logged"\r\n` +
        `"2026-11-10T14:00:00.000Z",${screenCells},"app","${goneApp}","Deleted app","","2026-11-10T00:59:00.000Z","2026-11-10T11:59:00.000",${zone},5000,1,1,${pub},"cut","none","floor;uncertain","logged"\r\n` +
        `"2026-11-10T14:00:00.000Z",${screenCells},"image","${unknownMedia}","Unknown item","","2026-11-10T13:30:00.000Z","2026-11-11T00:30:00.000",${zone},3000,1,0,${pub},"failed","none","server;uncertain","logged"\r\n`,
    );

    const summaryResponse = await owner.fetch(`${EXPORT}?kind=summary&${range}`);
    expect(summaryResponse.headers.get('content-disposition')).toBe(
      'attachment; filename="playback-summary-2026-11-10-to-2026-11-11.csv"',
    );
    expect(await bytesOf(summaryResponse)).toBe(
      head(PLAYBACK_SUMMARY_CSV_COLUMNS) +
        `"2026-11-10",${zone},${screenCells},${imageCells},1,10000,10000,0,0,"2026-11-10T00:00:10.000Z","2026-11-10T00:00:10.000Z",0,"logged"\r\n` +
        `"2026-11-10",${zone},${screenCells},"app","${goneApp}","Deleted app","",1,5000,0,0,0,"2026-11-10T00:59:00.000Z","2026-11-10T00:59:00.000Z",1,"logged"\r\n` +
        `"2026-11-11",${zone},${screenCells},"image","${unknownMedia}","Unknown item","",1,3000,0,0,0,"2026-11-10T13:30:00.000Z","2026-11-10T13:30:00.000Z",1,"logged"\r\n`,
    );
    // An empty range is the header alone.
    expect(await file(owner, 'kind=detail&from=2026-12-01&to=2026-12-01')).toBe(
      head(PLAYBACK_DETAIL_CSV_COLUMNS),
    );
    // Reads, the downloads included, write no audit row (decision I).
    expect(await auditEvents(owner)).toEqual(before);
  });

  // It needs one record past PLAYBACK_DETAIL_MAX_ROWS (250 001 rows), so it is long: about 10 s on
  // a developer's machine and near the default 30 s on CI's runners, where it timed out. 90 s
  // keeps it from failing on a slow runner without hiding a real slowdown of the route.
  it('refuses a detail file of more than 250 000 records before sending a byte, and pages a long one by (ended_at, id)', async () => {
    const org = await createOrg('Playback volume');
    const owner = await signIn(t, org);
    const big = await screen(owner, org, 'Big');
    const long = await screen(owner, org, 'Long');
    const player = await pairPlayer(t, owner, big.displayId);
    await bulk(org, big, player.registrationId, 250_001, {
      endedAt: '2026-11-10T00:00:00Z',
      perSecond: 2,
    });
    const error = await expectError(
      await owner.fetch(
        `${EXPORT}?kind=detail&from=2026-11-10&to=2026-11-14&displayId=${big.displayId}`,
      ),
      'report_too_large',
    );
    expect(error.message).toContain('250,000');
    // Each refusal frees its slot: two more are refused the same way, not as busy.
    for (let i = 0; i < 2; i += 1) {
      await expectError(
        await owner.fetch(
          `${EXPORT}?kind=detail&from=2026-11-10&to=2026-11-14&displayId=${big.displayId}`,
        ),
        'report_too_large',
      );
    }
    // The summary of the same records is two rows: they span two days in Melbourne.
    expect(
      lines(
        await file(owner, `kind=summary&from=2026-11-10&to=2026-11-14&displayId=${big.displayId}`),
      ),
    ).toHaveLength(2 + 2);

    // 5 003 records, two to each second: the first page ends inside a pair that shares its
    // ended_at, which the id breaks.
    await bulk(org, long, player.registrationId, 5_003, {
      endedAt: '2026-11-10T00:00:00Z',
      perSecond: 2,
    });
    const detail = lines(
      await file(owner, `kind=detail&from=2026-11-10&to=2026-11-10&displayId=${long.displayId}`),
    );
    expect(detail).toHaveLength(5_003 + 2);
    const until = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('played_until_utc');
    const times = detail.slice(1, -1).map((line) => line.split(',')[until] ?? '');
    const expected = Array.from(
      { length: 5_003 },
      (_, i) =>
        `"${new Date(Date.parse('2026-11-10T00:00:00Z') + Math.floor((i + 1) / 2) * 1000).toISOString()}"`,
    );
    expect(times).toEqual(expected);
  }, 90_000);

  it('holds each screen’s range at the edges of the zones, UTC+14 and UTC-12, past the constant bounds', async () => {
    const org = await createOrg('Playback far zones');
    const owner = await signIn(t, org);
    const east = await screen(owner, org, 'Kiritimati', await addSite(org, 'Pacific/Kiritimati'));
    const west = await screen(owner, org, 'Baker Island', await addSite(org, 'Etc/GMT+12'));
    const player = await pairPlayer(t, owner, east.displayId);
    // 10 November on Kiritimati (UTC+14) is 9 Nov 10:00 to 10 Nov 10:00 UTC.
    await store(org, east, player.registrationId, [
      { endedAt: '2026-11-09T09:59:59.000Z', durationMs: 1 },
      { endedAt: '2026-11-09T10:00:00.000Z', durationMs: 2 },
      { endedAt: '2026-11-10T09:59:59.000Z', durationMs: 4 },
      { endedAt: '2026-11-10T10:00:00.000Z', durationMs: 8 },
    ]);
    // 10 November at UTC-12 is 10 Nov 12:00 to 11 Nov 12:00 UTC.
    await store(org, west, player.registrationId, [
      { endedAt: '2026-11-10T11:59:59.000Z', durationMs: 16 },
      { endedAt: '2026-11-10T12:00:00.000Z', durationMs: 32 },
      { endedAt: '2026-11-11T11:59:59.000Z', durationMs: 64 },
      { endedAt: '2026-11-11T12:00:00.000Z', durationMs: 128 },
    ]);
    const tenth = await summary(owner, 'from=2026-11-10&to=2026-11-10');
    expect(tenth.rows.map((row) => [row.display?.name, row.onScreenMs])).toEqual([
      ['Baker Island', 96],
      ['Kiritimati', 6],
    ]);
    const days = await summary(owner, 'from=2026-11-09&to=2026-11-11&groupBy=day');
    expect(days.rows.map((row) => [row.day, row.onScreenMs])).toEqual([
      ['2026-11-11', 136],
      ['2026-11-10', 102],
      ['2026-11-09', 17],
    ]);
    // The files read the same ranges.
    expect(lines(await file(owner, 'kind=detail&from=2026-11-10&to=2026-11-10'))).toHaveLength(
      4 + 2,
    );
    const durations = lines(await file(owner, 'kind=summary&from=2026-11-10&to=2026-11-10'))
      .slice(1, -1)
      .map((line) => line.split(',')[PLAYBACK_SUMMARY_CSV_COLUMNS.indexOf('duration_ms')]);
    expect(durations).toEqual(['96', '6']);
  });

  it('counts a 25-hour day as it is: 5 April 2026 in Melbourne, when daylight saving ends', async () => {
    const org = await createOrg('Playback long day');
    const owner = await signIn(t, org);
    const lobby = await screen(owner, org, 'Lobby');
    const player = await pairPlayer(t, owner, lobby.displayId);
    // Local midnight is 4 Apr 13:00 UTC (AEDT, +11); the next is 5 Apr 14:00 UTC (AEST, +10).
    await store(org, lobby, player.registrationId, [
      { endedAt: '2026-04-04T12:59:59.000Z', durationMs: 1 },
      { endedAt: '2026-04-04T13:00:00.000Z', durationMs: 2 },
      { endedAt: '2026-04-05T13:59:59.000Z', durationMs: 4 },
      { endedAt: '2026-04-05T14:00:00.000Z', durationMs: 8 },
    ]);
    const one = `displayId=${lobby.displayId}`;
    const day = await summary(owner, `from=2026-04-05&to=2026-04-05&${one}`);
    expect(day.rows.map((row) => [row.onScreenMs, row.firstEndedAt, row.lastEndedAt])).toEqual([
      [6, '2026-04-04T13:00:00.000Z', '2026-04-05T13:59:59.000Z'],
    ]);
    const days = await summary(owner, `from=2026-04-04&to=2026-04-06&groupBy=day&${one}`);
    expect(days.rows.map((row) => [row.day, row.onScreenMs])).toEqual([
      ['2026-04-06', 8],
      ['2026-04-05', 6],
      ['2026-04-04', 1],
    ]);
  });

  it('says there are no more rows when exactly 1 000 match', async () => {
    const org = await createOrg('Playback exactly the cap');
    const owner = await signIn(t, org);
    const busy = await screen(owner, org, 'Busy');
    const player = await pairPlayer(t, owner, busy.displayId);
    await bulk(org, busy, player.registrationId, 1_000, {
      endedAt: '2026-11-10T01:00:00Z',
      perSecond: 0,
      distinctItems: true,
      ordinal: true,
    });
    const report = await summary(owner, 'from=2026-11-10&to=2026-11-10');
    expect(report.rows).toHaveLength(1_000);
    expect(report.more).toBe(false);
  });

  it('writes the summary file screen by screen by name, and narrows both files to one item', async () => {
    const org = await createOrg('Playback file order');
    const owner = await signIn(t, org);
    const bravo = await screen(owner, org, 'Bravo');
    const alpha = await screen(owner, org, 'Alpha');
    const app = await createApp(owner);
    const player = await pairPlayer(t, owner, alpha.displayId);
    await store(org, alpha, player.registrationId, [
      { endedAt: '2026-11-11T01:00:00.000Z', durationMs: 7_000 },
      { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 5_000 },
      { endedAt: '2026-11-10T02:00:00.000Z', durationMs: 9_000, appId: app.id, zone: 1 },
    ]);
    await store(org, bravo, player.registrationId, [
      { endedAt: '2026-11-10T03:00:00.000Z', durationMs: 20_000 },
    ]);
    const range = 'from=2026-11-10&to=2026-11-11';
    const at = (name: (typeof PLAYBACK_SUMMARY_CSV_COLUMNS)[number]): number =>
      PLAYBACK_SUMMARY_CSV_COLUMNS.indexOf(name);
    const rows = (csv: string, columns: readonly number[]): string[] =>
      lines(csv)
        .slice(1, -1)
        .map((line) => {
          const cells = line.split(',');
          return columns.map((i) => cells[i]).join(' ');
        });
    const columns = [at('screen_name'), at('date_local'), at('item_id'), at('duration_ms')];
    // Alpha before Bravo; in each, by day, then by time on screen.
    expect(rows(await file(owner, `kind=summary&${range}`), columns)).toEqual([
      `"Alpha" "2026-11-10" "${app.id}" 9000`,
      `"Alpha" "2026-11-10" "${alpha.mediaId}" 5000`,
      `"Alpha" "2026-11-11" "${alpha.mediaId}" 7000`,
      `"Bravo" "2026-11-10" "${bravo.mediaId}" 20000`,
    ]);
    // One item: the media item, then the app, in both files.
    expect(
      rows(await file(owner, `kind=summary&${range}&mediaId=${alpha.mediaId}`), columns),
    ).toEqual([
      `"Alpha" "2026-11-10" "${alpha.mediaId}" 5000`,
      `"Alpha" "2026-11-11" "${alpha.mediaId}" 7000`,
    ]);
    const item = PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('item_id');
    const detailItems = async (filter: string): Promise<string[]> =>
      lines(await file(owner, `kind=detail&${range}&${filter}`))
        .slice(1, -1)
        .map((line) => line.split(',')[item] ?? '');
    expect(await detailItems(`mediaId=${bravo.mediaId}`)).toEqual([`"${bravo.mediaId}"`]);
    expect(await detailItems(`appId=${app.id}`)).toEqual([`"${app.id}"`]);
    expect(rows(await file(owner, `kind=summary&${range}&appId=${app.id}`), columns)).toEqual([
      `"Alpha" "2026-11-10" "${app.id}" 9000`,
    ]);
  });

  it('counts the days of a screen whose site has a zone PostgreSQL does not know in UTC, and says so', async () => {
    const org = await createOrg('Playback unknown zone');
    const owner = await signIn(t, org);
    const site = await addSite(org, 'Australia/Perth');
    const lost = await screen(owner, org, 'Lost zone', site);
    const fine = await screen(owner, org, 'Fine zone');
    const player = await pairPlayer(t, owner, lost.displayId);
    await store(org, lost, player.registrationId, [
      // 10 November in UTC; in Perth it would be 11 November.
      { endedAt: '2026-11-10T20:00:00.000Z', durationMs: 3_000 },
    ]);
    await store(org, fine, player.registrationId, [
      { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 1_000 },
    ]);
    // The site's zone is replaced after publishing: a manifest is built only for a known zone.
    await asMigratorIn(org.orgId, (db) =>
      db.query("UPDATE site SET timezone = 'Mars/Olympus_Mons' WHERE id = $1", [site]),
    );
    const report = await summary(owner, 'from=2026-11-10&to=2026-11-10');
    expect(
      report.rows.map((row) => [row.display?.name, row.display?.timeZone, row.onScreenMs]),
    ).toEqual([
      ['Lost zone', 'UTC', 3_000],
      ['Fine zone', 'Australia/Melbourne', 1_000],
    ]);
    const zones = lines(await file(owner, 'kind=detail&from=2026-11-10&to=2026-11-10'))
      .slice(1, -1)
      .map((line) => line.split(',')[PLAYBACK_DETAIL_CSV_COLUMNS.indexOf('time_zone')]);
    expect(zones).toEqual(['"Australia/Melbourne"', '"UTC"']);
  });

  it('refuses a report the database cannot make within its statement timeout as too large, before any byte, with no retry hint', async () => {
    const faults = faultHarness();
    const slow = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
    try {
      const org = await createOrg('Playback too slow');
      const owner = await signIn(slow, org);
      const lobby = await screen(owner, org, 'Lobby', org.siteId, slow);
      const player = await pairPlayer(slow, owner, lobby.displayId);
      await store(org, lobby, player.registrationId, [
        { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 1_000 },
      ]);
      const range = 'from=2026-11-10&to=2026-11-10';
      // A tiny statement timeout (the harness's) on the statement each request depends on.
      for (const [statement, path] of [
        ['FROM pg_timezone_names', `${REPORT}?${range}`],
        ['AS on_screen_ms', `${REPORT}?${range}`],
        ['AS ever_reported', `${REPORT}?${range}`],
        ['count(*)::int AS n', `${EXPORT}?kind=detail&${range}`],
        // The summary file's first screen is read before the first byte.
        [
          'GROUP BY t.media_id, t.app_id, (t.starts_at AT TIME ZONE b.tz)::date',
          `${EXPORT}?kind=summary&${range}`,
        ],
      ] as const) {
        const struck = faults.arm({
          mode: 'statement-timeout',
          at: (text) => text.includes(statement),
        });
        const response = await owner.fetch(path);
        expect(response.headers.get('retry-after'), path).toBeNull();
        const error = await expectError(response, 'report_too_large');
        expect(error.message).toBe(
          'This report is too large to make in one go. Choose fewer screens or a shorter period.',
        );
        expect((await struck.delivered).sqlstate).toBe('57014');
      }
      // Without the fault the same requests are answered.
      expect((await owner.fetch(`${REPORT}?${range}`)).status).toBe(200);
    } finally {
      await slow.close();
    }
  });

  it('breaks the connection when the database fails part-way through either file, so it never looks complete', async () => {
    const faults = faultHarness();
    const failing = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
    try {
      const org = await createOrg('Playback broken download');
      const owner = await signIn(failing, org);
      const first = await screen(owner, org, 'First', org.siteId, failing);
      const second = await screen(owner, org, 'Second', org.siteId, failing);
      const player = await pairPlayer(failing, owner, first.displayId);
      await bulk(org, first, player.registrationId, 6_000, { endedAt: '2026-11-10T00:00:00Z' });
      await store(org, second, player.registrationId, [
        { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 1_000 },
      ]);
      const range = `from=2026-11-10&to=2026-11-10`;
      // The detail file's second page fails, after the first went out with the 200; then the
      // summary file's second screen.
      for (const [statement, path] of [
        ['AS ended_key', `${EXPORT}?kind=detail&${range}&displayId=${first.displayId}`],
        [
          'GROUP BY t.media_id, t.app_id, (t.starts_at AT TIME ZONE b.tz)::date',
          `${EXPORT}?kind=summary&${range}`,
        ],
      ] as const) {
        let seen = 0;
        const struck = faults.arm({
          mode: 'never-sent',
          at: (text) => text.includes(statement) && (seen += 1) === 2,
          error: new Error('the database went away'),
        });
        const response = await owner.fetch(path);
        expect(response.status, path).toBe(200);
        await expect(response.text()).rejects.toThrow();
        await struck.delivered;
      }
    } finally {
      await failing.close();
    }
  });

  it('lets a member run two summaries at once, refuses a third with a short Retry-After, and frees a slot when one ends, times out or its client leaves', async () => {
    const faults = faultHarness();
    const busy = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
    try {
      const org = await createOrg('Playback in flight');
      const owner = await signIn(busy, org);
      const other = await signIn(busy, await addMember(org, 'viewer'));
      const lobby = await screen(owner, org, 'Lobby', org.siteId, busy);
      const player = await pairPlayer(busy, owner, lobby.displayId);
      await store(org, lobby, player.registrationId, [
        { endedAt: '2026-11-10T01:00:00.000Z', durationMs: 1_000 },
      ]);
      const path = `${REPORT}?from=2026-11-10&to=2026-11-10`;
      const atSummary = (text: string): boolean => text.includes('AS on_screen_ms');
      /** A summary of `who` whose statement is held at the database until released. */
      const held = async (
        who: Operator,
        signal?: AbortSignal,
      ): Promise<{ answer: Promise<Response>; release: () => void }> => {
        const hold = faults.hold(atSummary);
        const answer = who.fetch(path, signal === undefined ? {} : { signal });
        await hold.reached;
        return { answer, release: () => hold.release() };
      };
      const refusedBusy = async (response: Response): Promise<void> => {
        expect(response.headers.get('retry-after')).toBe('2');
        const error = await expectError(response, 'rate_limited');
        expect(error.message).toBe('A report is still being made. Try again in a moment.');
      };

      // Two running: a third is refused; another member and the other route are not.
      const one = await held(owner);
      const two = await held(owner);
      await refusedBusy(await owner.fetch(path));
      expect((await other.fetch(path)).status).toBe(200);
      expect(
        (await owner.fetch(`${EXPORT}?kind=summary&from=2026-11-10&to=2026-11-10`)).status,
      ).toBe(200);
      // One ends: its slot is free again.
      one.release();
      expect((await one.answer).status).toBe(200);
      expect((await owner.fetch(path)).status).toBe(200);
      two.release();
      expect((await two.answer).status).toBe(200);

      // Two that time out leave both slots free.
      for (let i = 0; i < 2; i += 1) {
        faults.arm({ mode: 'statement-timeout', at: atSummary });
        await expectError(await owner.fetch(path), 'report_too_large');
      }
      const three = await held(owner);
      const four = await held(owner);
      await refusedBusy(await owner.fetch(path));
      three.release();
      four.release();
      await Promise.all([three.answer, four.answer]);

      // A client that goes away: the handler and its statement go on, and the slot stays taken
      // until the statement has really ended, since that is when the connection is free.
      const leaving = new AbortController();
      const gone = await held(owner, leaving.signal);
      leaving.abort();
      await expect(gone.answer).rejects.toThrow();
      const staying = await held(owner);
      await refusedBusy(await owner.fetch(path));
      gone.release();
      await expect.poll(async () => (await owner.fetch(path)).status, { timeout: 5_000 }).toBe(200);
      staying.release();
      expect((await staying.answer).status).toBe(200);
    } finally {
      faults.disarmAll();
      await busy.close();
    }
  });

  it(
    'holds downloads to the same two at once, freeing a slot however a download ends',
    { timeout: 90_000 },
    async () => {
      const faults = faultHarness();
      const busy = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
      try {
        const org = await createOrg('Playback downloads in flight');
        const owner = await signIn(busy, org);
        const lobby = await screen(owner, org, 'Lobby', org.siteId, busy);
        const player = await pairPlayer(busy, owner, lobby.displayId);
        await bulk(org, lobby, player.registrationId, 12_000, { endedAt: '2026-11-10T00:00:00Z' });
        const path = `${EXPORT}?kind=detail&from=2026-11-10&to=2026-11-10`;
        const atCount = (text: string): boolean => text.includes('count(*)::int AS n');
        const held = async (): Promise<{ answer: Promise<Response>; release: () => void }> => {
          const hold = faults.hold(atCount);
          const answer = owner.fetch(path);
          await hold.reached;
          return { answer, release: () => hold.release() };
        };
        const one = await held();
        const two = await held();
        expect((await owner.fetch(path)).status).toBe(429);
        one.release();
        two.release();
        for (const finished of [await one.answer, await two.answer]) {
          expect(finished.status).toBe(200);
          expect(lines(await bytesOf(finished))).toHaveLength(12_000 + 2);
        }
        console.error('STEP4DBG first part done');
        /**
         * Waits until both slots are free: two downloads of an empty day, sent together and read
         * to the end, are both answered (a slot still taken would answer one of them 429).
         */
        const freeSlots = async (): Promise<void> => {
          const empty = `${EXPORT}?kind=detail&from=2026-12-01&to=2026-12-01`;
          await expect
            .poll(
              async () => {
                const both = await Promise.all([owner.fetch(empty), owner.fetch(empty)]);
                await Promise.all(both.map((r) => r.arrayBuffer()));
                return both.map((r) => r.status).join(' ');
              },
              { timeout: 5_000 },
            )
            .toBe('200 200');
        };
        /** True once two downloads can run at once again: no slot is left taken. */
        const twoCanRun = async (): Promise<void> => {
          await expect
            .poll(
              async () => {
                const three = await held();
                const four = faults.hold(atCount);
                const second = owner.fetch(path);
                const outcome = await Promise.race([
                  four.reached.then(() => 'running'),
                  second.then((response) => String(response.status)),
                ]);
                three.release();
                four.release();
                await Promise.all([
                  three.answer.then((r) => r.body?.cancel()),
                  second.then((r) => r.body?.cancel()),
                ]);
                return outcome;
              },
              { timeout: 5_000 },
            )
            .toBe('running');
        };
        console.error('STEP4DBG', 'A client that leaves after the ');
        // A client that leaves after the first bytes: the slot comes back once the page it was
        // reading is in.
        const leaving = new AbortController();
        const partial = await owner.fetch(path, { signal: leaving.signal });
        expect(partial.status).toBe(200);
        await partial.body?.getReader().read();
        leaving.abort();
        await twoCanRun();
        console.error('STEP4DBG', 'A client that leaves before the');
        await freeSlots();
        // A client that leaves before the first byte, while the count still runs: the slot stays
        // taken until the count ends, then comes back.
        const early = new AbortController();
        const counting = faults.hold(atCount);
        const gone = owner.fetch(path, { signal: early.signal });
        await counting.reached;
        early.abort();
        await expect(gone).rejects.toThrow();
        counting.release();
        await twoCanRun();
        console.error('STEP4DBG', 'A download that fails part-way:');
        await freeSlots();
        // A download that fails part-way: its slot comes back too.
        let pages = 0;
        const struck = faults.arm({
          mode: 'never-sent',
          at: (text) => text.includes('AS ended_key') && (pages += 1) === 2,
          error: new Error('the database went away'),
        });
        const broken = await owner.fetch(path);
        expect(broken.status).toBe(200);
        await expect(broken.text()).rejects.toThrow();
        await struck.delivered;
        await twoCanRun();
      } finally {
        faults.disarmAll();
        await busy.close();
      }
    },
  );

  it('counts the detail file through the report index of the organisation’s own screens, whatever other organisations hold', async () => {
    const org = await createOrg('Playback count plan');
    const owner = await signIn(t, org);
    const lobby = await screen(owner, org, 'Lobby');
    const player = await pairPlayer(t, owner, lobby.displayId);
    await bulk(org, lobby, player.registrationId, 200, { endedAt: '2026-11-10T00:00:00Z' });
    const plan = await withOrg(
      t.testSql('the plan of the detail file’s count, as the route sends it'),
      org.orgId,
      async (tx) => {
        // On a table this small the planner would read it whole: the SETs leave it the indexes,
        // and the plan must then pick this organisation's range of the report index, never a
        // walk of the primary key past other organisations' records.
        await tx.query('SET LOCAL enable_seqscan = off');
        const { rows } = await tx.query<{ 'QUERY PLAN': string }>(
          `EXPLAIN (COSTS OFF) ${DETAIL_EXTENT_HEAD} LIMIT $5 ${DETAIL_EXTENT_TAIL}`,
          [[lobby.displayId], ['Australia/Melbourne'], '2026-11-10', '2026-11-10', 250_001],
        );
        return rows.map((row) => row['QUERY PLAN']).join('\n');
      },
    );
    expect(plan).toMatch(/play_record_report_idx/);
    expect(plan).not.toMatch(/play_record_pkey/);
  });

  it('lets a member send a burst of quick requests, and stops a loop at 30 a minute per route', async () => {
    const limited = await startTestApp({}, 1);
    try {
      const org = await createOrg('Playback member rate');
      const one = await signIn(limited, org);
      const other = await signIn(limited, await addMember(org, 'viewer'));
      const range = 'from=2026-11-10&to=2026-11-10';
      for (const path of [`${REPORT}?${range}`, `${EXPORT}?kind=summary&${range}`]) {
        // Changing filters quickly: each request takes a moment, so all are answered.
        for (let i = 0; i < 30; i += 1) {
          const response = await one.fetch(path);
          expect(response.status, `${path} #${String(i + 1)}`).toBe(200);
          await response.body?.cancel();
        }
        await expectError(await one.fetch(path), 'rate_limited');
        // Another member of the same organisation, from the same address, is not held back.
        expect((await other.fetch(path)).status, path).toBe(200);
      }
    } finally {
      await limited.close();
    }
  });
});

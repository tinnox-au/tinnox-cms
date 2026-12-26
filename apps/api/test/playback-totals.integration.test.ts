/**
 * The playback report's running totals (CMS-78; docs/portal-v2/stage-c-playback-report.md section
 * 5.7; migration 0032): the summary and its file are added up from play_quarter and play_day,
 * and must say what the records say. The records are planted as the migrator, as
 * playback-report.integration.test.ts plants them; the totals are the trigger's. What each answer
 * should be is worked out here from the planted records, with Intl's own time zones, not with the
 * route's SQL.
 */
import { randomUUID } from 'node:crypto';
import {
  PLAYBACK_CSV_BOM,
  PLAYBACK_SUMMARY_CSV_COLUMNS,
  PlaybackReportResponseSchema,
  ROUTES,
  type PlaybackReportResponse,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAY_BOUNDS, QUARTERS_IN_BOUNDS, TOTALS_IN_BOUNDS, BOUNDS } from '../src/playback-sql.ts';
import {
  asMigratorIn,
  createOrg,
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

/**
 * Zones whose midnight is at a quarter, a half and three quarters past the hour of UTC, both ends
 * of the date line, and both hemispheres' changes of daylight saving.
 */
const ZONES = [
  'Australia/Melbourne',
  'Australia/Adelaide',
  'Australia/Eucla',
  'Asia/Kathmandu',
  'America/St_Johns',
  'Pacific/Kiritimati',
  'Etc/GMT+12',
  'Europe/London',
  'UTC',
] as const;

interface Planted {
  readonly displayId: string;
  readonly zone: string;
  readonly mediaId: string | null;
  readonly appId: string | null;
  readonly endedAt: number;
  readonly durationMs: number;
  readonly plays: number;
  readonly obscured: 'none' | 'emergency' | 'slate' | 'hidden';
  readonly uncertain: boolean;
}

interface Site {
  readonly displayId: string;
  readonly publicationId: string;
  readonly registrationId: string;
  readonly siteId: string;
  readonly zone: string;
}

/** The local date of an instant in a zone, by Intl. */
const dayFormats = new Map<string, Intl.DateTimeFormat>();
function localDay(at: number, zone: string): string {
  let format = dayFormats.get(zone);
  if (format === undefined) {
    // en-CA writes a date as YYYY-MM-DD.
    format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' });
    dayFormats.set(zone, format);
  }
  return format.format(at);
}

/** A fixed sequence, so a failure is the same at every run (mulberry32). */
function sequence(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Figures {
  plays: number;
  onScreenMs: number;
  emergency: number;
  slate: number;
  hidden: number;
  first: string | null;
  last: string | null;
  uncertain: number;
}

/** The figures of the planted records in the range, by the key each is counted under. */
function expected(
  planted: readonly Planted[],
  from: string,
  to: string,
  key: (record: Planted, day: string) => string,
  zoneOf: (record: Planted) => string = (record) => record.zone,
): Record<string, Figures> {
  const out = new Map<string, Figures>();
  for (const record of planted) {
    const day = localDay(record.endedAt, zoneOf(record));
    if (day < from || day > to) continue;
    const k = key(record, day);
    const f = out.get(k) ?? {
      plays: 0,
      onScreenMs: 0,
      emergency: 0,
      slate: 0,
      hidden: 0,
      first: null,
      last: null,
      uncertain: 0,
    };
    out.set(k, f);
    if (record.obscured !== 'none') {
      f[record.obscured] += record.durationMs;
      continue;
    }
    const at = new Date(record.endedAt).toISOString();
    f.plays += record.plays;
    f.onScreenMs += record.durationMs;
    f.uncertain += record.uncertain ? 1 : 0;
    if (f.first === null || at < f.first) f.first = at;
    if (f.last === null || at > f.last) f.last = at;
  }
  return Object.fromEntries(out);
}

const itemKey = (item: { mediaId: string | null; appId: string | null }): string =>
  item.mediaId ?? item.appId ?? '';

describe('the totals behind the playback report (CMS-78)', () => {
  let t: TestApp;
  const faults = faultHarness();
  let org: TestOrg;
  let owner: Operator;
  let sites: Site[];
  let planted: Planted[];

  /** Stores records in one batch row and one statement, as the device route does. */
  async function plant(on: Site, records: readonly Planted[]): Promise<void> {
    await asMigratorIn(org.orgId, (db) =>
      db.query(
        `WITH b AS (
           INSERT INTO play_batch (org_id, display_id, registration_id, batch_id, sent_at, records,
                                   dropped, lost)
           VALUES ($1, $2, $3, gen_random_uuid(), now(), 100, 0, 0) RETURNING id
         )
         INSERT INTO play_record (org_id, display_id, batch, publication_id, item_index, zone,
                                  media_id, app_id, ended_at, duration_ms, plays, end_reason,
                                  obscured, clock, time_uncertain, evidence_type)
         SELECT $1, $2, b.id, $4, 0, 0, n.media_id, n.app_id, n.ended_at, n.duration_ms, n.plays,
                'completed', n.obscured, 'server', n.uncertain, 'logged'
         FROM b CROSS JOIN unnest($5::uuid[], $6::uuid[], $7::timestamptz[], $8::int[], $9::int[],
                                  $10::text[], $11::boolean[])
           AS n(media_id, app_id, ended_at, duration_ms, plays, obscured, uncertain)`,
        [
          org.orgId,
          on.displayId,
          on.registrationId,
          on.publicationId,
          records.map((r) => r.mediaId),
          records.map((r) => r.appId),
          records.map((r) => new Date(r.endedAt).toISOString()),
          records.map((r) => r.durationMs),
          records.map((r) => r.plays),
          records.map((r) => r.obscured),
          records.map((r) => r.uncertain),
        ],
      ),
    );
  }

  async function addSite(name: string, zone: string): Promise<Site> {
    const siteId = randomUUID();
    await asMigratorIn(org.orgId, (db) =>
      db.query('INSERT INTO site (id, org_id, name, timezone) VALUES ($1, $2, $3, $4)', [
        siteId,
        org.orgId,
        name,
        zone,
      ]),
    );
    const created = await owner.fetch('/api/displays', {
      method: 'POST',
      json: { siteId, name, canvas: { width: 640, height: 360 } },
    });
    expect(created.status).toBe(201);
    const displayId = ((await created.json()) as { id: string }).id;
    const image = await readyImage(t, owner);
    const { publicationId } = await publishImages(owner, displayId, [image.id]);
    const player = await pairPlayer(t, owner, displayId);
    return { displayId, publicationId, registrationId: player.registrationId, siteId, zone };
  }

  beforeAll(async () => {
    t = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
    org = await createOrg('Playback totals');
    owner = await signIn(t, org);
    sites = [];
    for (const zone of ZONES) sites.push(await addSite(`Screen in ${zone}`, zone));

    // Items no row names ("Unknown item" and "Deleted app"), so ids are all that is compared.
    const media = [randomUUID(), randomUUID(), randomUUID()];
    const apps = [randomUUID()];
    const random = sequence(78);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
    // Six days either side of the changes of 4 October 2026 (Melbourne) and 25 October 2026
    // (London), and the instants a block starts and ends at, to the millisecond.
    planted = [];
    for (const site of sites) {
      for (const start of ['2026-10-01T00:00:00Z', '2026-10-23T00:00:00Z']) {
        const base = Date.parse(start);
        const records = Array.from({ length: 400 }, (_, i): Planted => {
          const quarter = base + Math.floor(random() * 6 * 96) * 900_000;
          const endedAt =
            i % 4 === 0
              ? quarter
              : i % 4 === 1
                ? quarter - 1
                : quarter + Math.floor(random() * 900_000);
          const app = random() < 0.25;
          return {
            displayId: site.displayId,
            zone: site.zone,
            mediaId: app ? null : pick(media),
            appId: app ? pick(apps) : null,
            endedAt,
            durationMs: 1 + Math.floor(random() * 300_000),
            plays: Math.floor(random() * 5),
            obscured: random() < 0.7 ? 'none' : pick(['emergency', 'slate', 'hidden'] as const),
            uncertain: random() < 0.2,
          };
        });
        for (let at = 0; at < records.length; at += 100)
          await plant(site, records.slice(at, at + 100));
        planted.push(...records);
      }
    }
  });
  afterAll(async () => {
    faults.disarmAll();
    await t.close();
  });

  async function summary(query: string): Promise<PlaybackReportResponse> {
    const response = await owner.fetch(`${ROUTES.reportsPlayback}?${query}`);
    const text = await response.text();
    expect(response.status, text.slice(0, 300)).toBe(200);
    return PlaybackReportResponseSchema.parse(JSON.parse(text));
  }

  /** The rows of a summary by their key, as `expected` gives them. */
  function figures(
    report: PlaybackReportResponse,
    key: (row: PlaybackReportResponse['rows'][number]) => string,
  ): Record<string, Figures> {
    expect(report.more).toBe(false);
    const out = Object.fromEntries(
      report.rows.map((row) => [
        key(row),
        {
          plays: row.plays,
          onScreenMs: row.onScreenMs,
          emergency: row.obscuredMs.emergency,
          slate: row.obscuredMs.slate,
          hidden: row.obscuredMs.hidden,
          first: row.firstEndedAt,
          last: row.lastEndedAt,
          uncertain: row.uncertainRecords,
        },
      ]),
    );
    expect(Object.keys(out)).toHaveLength(report.rows.length);
    return out;
  }

  /**
   * One day (no whole UTC day in it for most zones), two, one across each change of daylight
   * saving, and the longest range several screens may ask for.
   */
  const RANGES = [
    ['2026-10-02', '2026-10-02'],
    ['2026-10-03', '2026-10-04'],
    ['2026-10-04', '2026-10-04'],
    ['2026-10-05', '2026-10-05'],
    ['2026-10-24', '2026-10-26'],
    ['2026-10-25', '2026-10-25'],
    ['2026-09-30', '2026-10-30'],
  ] as const;

  it.each(RANGES)(
    'says what the records say from %s to %s, however it is grouped',
    async (from, to) => {
      const range = `from=${from}&to=${to}`;
      const byScreen = expected(planted, from, to, (r) => `${r.displayId} ${itemKey(r)}`);
      // Not vacuous: every screen has something in every range.
      expect(new Set(Object.keys(byScreen).map((k) => k.split(' ')[0])).size).toBe(ZONES.length);
      expect(
        figures(await summary(range), (row) => `${row.display?.id ?? ''} ${row.item?.id ?? ''}`),
      ).toEqual(byScreen);
      expect(figures(await summary(`${range}&groupBy=item`), (row) => row.item?.id ?? '')).toEqual(
        expected(planted, from, to, itemKey),
      );
      expect(figures(await summary(`${range}&groupBy=day`), (row) => row.day ?? '')).toEqual(
        expected(planted, from, to, (_record, day) => day),
      );
    },
  );

  it('says the same of one screen and one item, and in the summary file by local day', async () => {
    const [from, to] = ['2026-10-01', '2026-10-28'];
    for (const site of sites) {
      const mine = planted.filter((r) => r.displayId === site.displayId);
      const one = mine.find((r) => r.mediaId !== null)?.mediaId ?? '';
      const app = mine.find((r) => r.appId !== null)?.appId ?? '';
      const range = `from=${from}&to=${to}&displayId=${site.displayId}`;
      expect(
        figures(await summary(`${range}&mediaId=${one}`), (row) => row.item?.id ?? ''),
        site.zone,
      ).toEqual(
        expected(
          mine.filter((r) => r.mediaId === one),
          from,
          to,
          itemKey,
        ),
      );
      expect(
        figures(await summary(`${range}&appId=${app}&groupBy=day`), (row) => row.day ?? ''),
        site.zone,
      ).toEqual(
        expected(
          mine.filter((r) => r.appId === app),
          from,
          to,
          (_r, day) => day,
        ),
      );

      const response = await owner.fetch(`${ROUTES.reportsPlaybackExport}?kind=summary&${range}`);
      expect(response.status).toBe(200);
      const csv = await response.text();
      // `Response.text()` has taken the byte-order mark off.
      const lines = csv.replace(PLAYBACK_CSV_BOM, '').split('\r\n').slice(1, -1);
      const file = Object.fromEntries(
        lines.map((line) => {
          const cells = line.split(',').map((cell) => cell.replace(/^"|"$/g, ''));
          const cell = (name: (typeof PLAYBACK_SUMMARY_CSV_COLUMNS)[number]): string =>
            cells[PLAYBACK_SUMMARY_CSV_COLUMNS.indexOf(name)] ?? '';
          const time = (text: string): string | null => (text === '' ? null : text);
          return [
            `${cell('date_local')} ${cell('item_id')}`,
            {
              plays: Number(cell('plays')),
              onScreenMs: Number(cell('duration_ms')),
              emergency: Number(cell('emergency_ms')),
              slate: Number(cell('slate_ms')),
              hidden: Number(cell('hidden_ms')),
              first: time(cell('first_played_until_utc')),
              last: time(cell('last_played_until_utc')),
              uncertain: Number(cell('uncertain_records')),
            },
          ];
        }),
      );
      expect(Object.keys(file)).toHaveLength(lines.length);
      expect(file, site.zone).toEqual(expected(mine, from, to, (r, day) => `${day} ${itemKey(r)}`));
    }
  });

  it('shows past days on the new clock when a site’s zone is changed (section 7.5)', async () => {
    const site = sites[0];
    if (site === undefined) throw new Error('no site');
    const mine = planted.filter((r) => r.displayId === site.displayId);
    const range = `from=2026-10-02&to=2026-10-05&displayId=${site.displayId}`;
    const zone = (to: string) =>
      asMigratorIn(org.orgId, (db) =>
        db.query('UPDATE site SET timezone = $2 WHERE id = $1', [site.siteId, to]),
      );
    const byDay = async (): Promise<Record<string, Figures>> =>
      figures(await summary(`${range}&groupBy=day`), (row) => row.day ?? '');
    const before = await byDay();
    try {
      await zone('Asia/Kathmandu');
      const after = await byDay();
      expect(after).toEqual(
        expected(
          mine,
          '2026-10-02',
          '2026-10-05',
          (_r, day) => day,
          () => 'Asia/Kathmandu',
        ),
      );
      expect(after).not.toEqual(before);
      expect(figures(await summary(range), (row) => row.item?.id ?? '')).toEqual(
        expected(mine, '2026-10-02', '2026-10-05', itemKey, () => 'Asia/Kathmandu'),
      );
    } finally {
      await zone(site.zone);
    }
    expect(await byDay()).toEqual(before);
  });

  it('reads no play record for the summary, its file or the list of screens', async () => {
    // One item of each kind is unknown here, and the kind of such an item is read from one of
    // its records: a screen whose items all have rows shows what the figures themselves read.
    const known = await addSite('Known items', 'Australia/Melbourne');
    let image: string | null = null;
    await asMigratorIn(org.orgId, async (db) => {
      const { rows } = await db.query<{ media_id: string }>(
        'SELECT media_id FROM publication_asset WHERE publication_id = $1',
        [known.publicationId],
      );
      image = rows[0]?.media_id ?? null;
    });
    await plant(known, [
      {
        displayId: known.displayId,
        zone: known.zone,
        mediaId: image,
        appId: null,
        endedAt: Date.parse('2026-08-10T03:00:00Z'),
        durationMs: 5_000,
        plays: 1,
        obscured: 'none',
        uncertain: false,
      },
    ]);
    const sent: string[] = [];
    faults.arm({
      mode: 'never-sent',
      at: (text) => {
        sent.push(text);
        return false;
      },
    });
    try {
      const range = 'from=2026-08-10&to=2026-08-10';
      for (const groupBy of ['screen_item', 'item', 'day'])
        expect((await summary(`${range}&groupBy=${groupBy}`)).rows).toHaveLength(1);
      const file = await owner.fetch(`${ROUTES.reportsPlaybackExport}?kind=summary&${range}`);
      expect((await file.text()).split('\r\n')).toHaveLength(3);
    } finally {
      faults.disarmAll();
    }
    expect(sent.filter((text) => text.includes('play_day')).length).toBeGreaterThan(0);
    expect(sent.filter((text) => /\bplay_record\b/.test(text))).toEqual([]);
  });

  it('finds the whole UTC days of a range whatever time zone the session has', async () => {
    // Havana's clocks go forward at 05:00 UTC on 8 March 2026, so a day added there is 23 hours.
    const bounds = async (session: string): Promise<unknown> =>
      withOrg(t.testSql('the day bounds, in a session of another zone'), org.orgId, async (tx) => {
        await tx.query("SELECT set_config('TimeZone', $1, true)", [session]);
        const { rows } = await tx.query(
          `WITH ${DAY_BOUNDS} SELECT lo, day_lo, day_hi, hi FROM day_bounds`,
          [[randomUUID()], ['Atlantic/Cape_Verde'], '2026-03-08', '2026-03-09'],
        );
        return rows;
      });
    const right = [
      {
        lo: new Date('2026-03-08T01:00:00Z'),
        day_lo: new Date('2026-03-09T00:00:00Z'),
        day_hi: new Date('2026-03-10T00:00:00Z'),
        hi: new Date('2026-03-10T01:00:00Z'),
      },
    ];
    expect(await bounds('UTC')).toEqual(right);
    expect(await bounds('America/Havana')).toEqual(right);
  });

  it('reads the totals of the screens asked for from the index alone', async () => {
    // Autovacuum may have taken statistics before these rows came: October then looks empty, and a
    // walk of the purge's index past every screen's totals looks free.
    await asMigratorIn(org.orgId, (db) => db.query('ANALYZE public.play_quarter, public.play_day'));
    // Not all nine screens: to read nearly every total there is, that index costs about the same.
    const asked = sites.slice(0, 2);
    const values = [
      asked.map((s) => s.displayId),
      asked.map((s) => s.zone),
      '2026-10-02',
      '2026-10-20',
    ];
    const plans = await withOrg(
      t.testSql('the plans of the totals, as the route reads them'),
      org.orgId,
      async (tx) => {
        // On a table this small the planner would read it whole: the SETs leave it the indexes.
        await tx.query('SET LOCAL enable_seqscan = off');
        await tx.query('SET LOCAL enable_bitmapscan = off');
        const planOf = async (statement: string): Promise<string> => {
          const { rows } = await tx.query<{ 'QUERY PLAN': string }>(
            `EXPLAIN (COSTS OFF) ${statement}`,
            values,
          );
          return rows.map((row) => row['QUERY PLAN']).join('\n');
        };
        const figure = 'sum(t.plays), sum(t.on_screen_ms), min(t.first_ended_at)';
        return {
          range: await planOf(
            `WITH ${DAY_BOUNDS} SELECT t.display_id, t.media_id, ${figure} ${TOTALS_IN_BOUNDS} GROUP BY 1, 2`,
          ),
          days: await planOf(
            `WITH ${BOUNDS} SELECT (t.starts_at AT TIME ZONE b.tz)::date, ${figure} ${QUARTERS_IN_BOUNDS} GROUP BY 1`,
          ),
        };
      },
    );
    /** The index of each index-only scan by organisation, screen and time, in the plan's order. */
    const keysOf = (plan: string) =>
      [
        ...plan.matchAll(
          /Index Only Scan using (\w+) on .*\n *Index Cond: \(\(org_id = .*display_id = .*starts_at >= .*starts_at < /g,
        ),
      ].map((scan) => scan[1]);
    // Whole days from play_day once, the part-days at the two ends from play_quarter.
    expect(keysOf(plans.range), plans.range).toEqual([
      'play_day_key',
      'play_quarter_key',
      'play_quarter_key',
    ]);
    expect(keysOf(plans.days), plans.days).toEqual(['play_quarter_key']);
    for (const plan of Object.values(plans)) expect(plan).not.toMatch(/Seq Scan on play_/);
  });

  it('still answers when the records behind an unknown item’s total are gone', async () => {
    const site = await addSite('Records gone', 'Australia/Melbourne');
    const mediaId = randomUUID();
    await plant(site, [
      {
        displayId: site.displayId,
        zone: site.zone,
        mediaId,
        appId: null,
        endedAt: Date.parse('2026-07-10T03:00:00Z'),
        durationMs: 7_000,
        plays: 2,
        obscured: 'none',
        uncertain: false,
      },
    ]);
    await asMigratorIn(org.orgId, (db) =>
      db.query('DELETE FROM play_record WHERE display_id = $1', [site.displayId]),
    );
    const report = await summary('from=2026-07-10&to=2026-07-10');
    expect(report.rows.map((row) => [row.item, row.plays, row.onScreenMs])).toEqual([
      [{ type: 'image', id: mediaId, name: null, deleted: true }, 2, 7_000],
    ]);
  });
});

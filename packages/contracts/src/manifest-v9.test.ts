// Manifest version 9 (CMS-203, docs/portal-v2/schedule-layouts.md section 2): version 8 with a
// wider schedule block. An event, and the default, may name a layout instead of a playlist; the
// layouts are listed once and named by index, and `assets` stays one flat list. Versions 1 to 8
// are unchanged and closed to all of it.
import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE,
  ManifestItemV8Schema,
  manifestLayoutZones,
  manifestPlaylists,
  MANIFEST_V9_MAX_LAYOUTS,
  MANIFEST_V9_MAX_RUNS,
  ManifestSchema,
  ManifestV9Schema,
  manifestZones,
  MANIFEST_VERSIONS,
  parseManifest,
  StoredManifestSchema,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const media = (n: number) => ({
  assetId: U(n),
  mediaType: 'image/png',
  kind: 'image',
  bytes: 10,
  sha256: 'ab'.repeat(32),
  durationMs: 5000,
  fit: 'contain',
  width: 4,
  height: 4,
  availableFrom: null,
  availableUntil: null,
});
const header = {
  publicationId: U(2),
  displayId: U(3),
  createdAt: '2026-12-27T00:00:00.000Z',
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  muted: true,
  timeZone: 'Australia/Sydney',
  transition: 'cut',
  shuffle: false,
  rotation: 0,
  workingHours: null,
};
const CUT = { transition: 'cut', shuffle: false };
const rule = {
  days: [true, true, true, true, true, true, true],
  start: '09:00',
  end: '17:00',
  startDate: null,
  endDate: null,
};
const MAIN = { x: 0, y: 0, width: 1920, height: 900 };
const BAND = { x: 0, y: 900, width: 1920, height: 180 };
/** Run 0 is the default playlist; a layout of runs 1 and 2; a playlist event on run 3. */
const schedule = (o: Record<string, unknown> = {}) => ({
  playlists: [
    { count: 1, ...CUT },
    { count: 1, ...CUT },
    { count: 1, ...CUT },
    { count: 1, ...CUT },
  ],
  layouts: [
    {
      zones: [
        { rect: MAIN, playlist: 1 },
        { rect: BAND, playlist: 2 },
      ],
    },
  ],
  events: [
    { layout: 0, ...rule },
    { playlist: 3, ...rule, start: '12:00', end: '13:00' },
  ],
  ...o,
});
const v9 = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...header,
  schemaVersion: 9,
  assets: [media(11), media(12), media(13), media(14)],
  schedule: schedule(),
  ...o,
});
const without = (doc: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(doc).filter(([name]) => name !== key));
const ZONES = [
  { rect: { x: 0, y: 0, width: 1440, height: 1080 }, count: 3, ...CUT },
  { rect: { x: 1440, y: 0, width: 480, height: 1080 }, count: 1, ...CUT },
];
const flat = () => without(v9(), 'schedule');
/** Where version 9 refuses the document, each place once. */
const issuesOf = (doc: unknown): string[] => {
  const parsed = ManifestV9Schema.safeParse(doc);
  return parsed.success ? [] : [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
};
const withSchedule = (o: Record<string, unknown>) => issuesOf(v9({ schedule: schedule(o) }));
/** The default is the layout: its main zone is run 0, and one event keeps the block a schedule. */
const defaultLayout = (o: Record<string, unknown> = {}) =>
  schedule({
    layouts: [
      {
        zones: [
          { rect: MAIN, playlist: 0 },
          { rect: BAND, playlist: 1 },
        ],
      },
    ],
    defaultLayout: 0,
    events: [
      { playlist: 2, ...rule },
      { playlist: 3, ...rule },
    ],
    ...o,
  });

describe('manifest v9: version 8 with layouts in the schedule', () => {
  it('accepts every shape of version 8, and a schedule that names layouts', () => {
    const plain = schedule({
      layouts: undefined,
      events: [
        { playlist: 1, ...rule },
        { playlist: 2, ...rule },
        { playlist: 3, ...rule },
      ],
    });
    for (const doc of [
      v9(),
      v9({ schedule: defaultLayout() }),
      v9({ schedule: without(plain, 'layouts') }),
      flat(),
      { ...flat(), zones: ZONES },
    ]) {
      expect(issuesOf(doc)).toEqual([]);
      expect(ManifestSchema.safeParse(doc).success).toBe(true);
      expect(parseManifest(doc, 9)).toMatchObject({ ok: true });
      expect(parseManifest(doc)).toMatchObject({ ok: true });
    }
    expect(issuesOf(v9({ zones: ZONES }))).toEqual(['zones']);
  });

  it('is the newest version, and unsupported to a player that reads up to 8', () => {
    expect(MANIFEST_VERSIONS.at(-1)).toBe(9);
    expect(parseManifest(v9(), 8)).toEqual({
      ok: false,
      reason: 'unsupported_version',
      message: 'manifest schemaVersion 9 is not supported (expected 1, 2, 3, 4, 5, 6, 7 or 8)',
    });
  });

  it('is not a stored format of the device: a Linux release reads it first, a later one writes it', () => {
    for (const doc of [v9(), flat(), { ...flat(), zones: ZONES }]) {
      expect(StoredManifestSchema.safeParse(doc).success).toBe(false);
    }
  });

  it('gives back every field as it came', () => {
    for (const doc of [v9(), v9({ schedule: defaultLayout() })]) {
      expect(ManifestV9Schema.parse(doc)).toStrictEqual(doc);
    }
  });

  it('wants exactly one of playlist and layout on an event', () => {
    const events = (first: Record<string, unknown>) =>
      withSchedule({
        events: [first, { layout: 0, ...rule }, { playlist: 3, ...rule }],
      });
    expect(events({ playlist: 3, ...rule })).toEqual([]);
    expect(events({ playlist: 3, layout: 0, ...rule })).toEqual(['schedule.events.0']);
    expect(events({ ...rule })).toEqual(['schedule.events.0']);
    expect(events({ playlist: null, layout: 0, ...rule })).toEqual(['schedule.events.0.playlist']);
    expect(events({ playlist: 4, ...rule })).toEqual(['schedule.events.0.playlist']);
    expect(events({ layout: 1, ...rule })).toEqual(['schedule.events.0.layout']);
    expect(events({ layout: -1, ...rule })).toEqual(['schedule.events.0.layout']);
    expect(events({ layout: 0.5, ...rule })).toEqual(['schedule.events.0.layout']);
  });

  it('checks each layout as version 5 checks its zones: 2 to 4, inside the screen, no overlap', () => {
    const zones = (...list: Record<string, unknown>[]) =>
      withSchedule({ layouts: [{ zones: list }] });
    const main = { rect: MAIN, playlist: 1 };
    const band = { rect: BAND, playlist: 2 };
    expect(zones(main, band)).toEqual([]);
    // One zone is too few; and run 2 is then named by nothing.
    expect(zones(main)).toEqual(['schedule.layouts.0.zones', 'schedule.playlists.2']);
    const quarter = (x: number, y: number, playlist: number) => ({
      rect: { x, y, width: 960, height: 540 },
      playlist,
    });
    const four = [quarter(0, 0, 1), quarter(960, 0, 2), quarter(0, 540, 1), quarter(960, 540, 2)];
    expect(zones(...four)).toEqual([]);
    expect(zones(...four, quarter(0, 0, 1))).toEqual(['schedule.layouts.0.zones']);
    expect(zones(main, { rect: { ...BAND, height: 181 }, playlist: 2 })).toEqual([
      'schedule.layouts.0.zones.1.rect',
    ]);
    expect(zones(main, { rect: { ...BAND, y: 899 }, playlist: 2 })).toEqual([
      'schedule.layouts.0.zones.1.rect',
    ]);
    expect(zones(main, { rect: BAND, playlist: 4 })).toEqual([
      'schedule.layouts.0.zones.1.playlist',
    ]);
    // Two zones of one layout may play the same run; run 2 is then used by nothing.
    expect(zones(main, { rect: BAND, playlist: 1 })).toEqual(['schedule.playlists.2']);
  });

  it('keeps a zone inside the content rectangle when the screen has one', () => {
    const contentRect = { x: 0, y: 0, width: 1920, height: 1000 };
    expect(issuesOf(v9({ contentRect }))).toEqual(['schedule.layouts.0.zones.1.rect']);
    const band = { x: 0, y: 900, width: 1920, height: 100 };
    const inside = schedule({
      layouts: [
        {
          zones: [
            { rect: MAIN, playlist: 1 },
            { rect: band, playlist: 2 },
          ],
        },
      ],
    });
    expect(issuesOf(v9({ contentRect, schedule: inside }))).toEqual([]);
  });

  it('carries no id and no name: a player reads neither', () => {
    const named = (zone: Record<string, unknown>, layout: Record<string, unknown> = {}) =>
      withSchedule({
        layouts: [
          {
            zones: [
              { rect: MAIN, playlist: 1, ...zone },
              { rect: BAND, playlist: 2 },
            ],
            ...layout,
          },
        ],
      });
    expect(named({ name: 'Main' })).toEqual(['schedule.layouts.0.zones.0']);
    expect(named({ count: 1 })).toEqual(['schedule.layouts.0.zones.0']);
    expect(named({}, { id: U(90) })).toEqual(['schedule.layouts.0']);
    expect(named({}, { name: 'Lobby' })).toEqual(['schedule.layouts.0']);
    expect(withSchedule({ id: U(91) })).toEqual(['schedule']);
  });

  it('lets the default be a layout whose main zone is run 0', () => {
    const refused = (o: Record<string, unknown>) => issuesOf(v9({ schedule: defaultLayout(o) }));
    expect(refused({})).toEqual([]);
    expect(refused({ defaultLayout: 1 })).toEqual(['schedule.defaultLayout']);
    expect(refused({ defaultLayout: null })).toEqual(['schedule.defaultLayout']);
    expect(
      refused({
        layouts: [
          {
            zones: [
              { rect: MAIN, playlist: 1 },
              { rect: BAND, playlist: 0 },
            ],
          },
        ],
      }),
    ).toEqual(['schedule.defaultLayout']);
    expect(issuesOf(v9({ schedule: without(defaultLayout(), 'layouts') }))).toEqual([
      'schedule.defaultLayout',
    ]);
  });

  it('holds nothing a screen can never show: every layout and every run is used', () => {
    // A layout no event and no default names.
    expect(
      withSchedule({
        events: [
          { playlist: 1, ...rule },
          { playlist: 2, ...rule },
          { playlist: 3, ...rule },
        ],
      }),
    ).toEqual(['schedule.layouts.0']);
    // A run that is not the default's, and that no event and no zone names.
    expect(withSchedule({ events: [{ layout: 0, ...rule }] })).toEqual(['schedule.playlists.3']);
    // Run 0 is the default playlist, whoever else names it.
    expect(
      issuesOf(
        v9({
          assets: [media(11), media(12)],
          schedule: {
            playlists: [
              { count: 1, ...CUT },
              { count: 1, ...CUT },
            ],
            layouts: [
              {
                zones: [
                  { rect: MAIN, playlist: 0 },
                  { rect: BAND, playlist: 1 },
                ],
              },
            ],
            events: [{ layout: 0, ...rule }],
          },
        }),
      ),
    ).toEqual([]);
    // No layouts is no `layouts`, never an empty list.
    expect(withSchedule({ layouts: [], events: [{ playlist: 1, ...rule }] })).toContain(
      'schedule.layouts',
    );
  });

  it('takes 51 layouts and 204 runs, and no more', () => {
    expect(MANIFEST_V9_MAX_LAYOUTS).toBe(ABSOLUTE.maxScheduleEvents + 1);
    expect(MANIFEST_V9_MAX_RUNS).toBe(MANIFEST_V9_MAX_LAYOUTS * ABSOLUTE.maxLayoutZones);
    const quarter = (n: number) => ({
      x: (n % 2) * 960,
      y: n < 2 ? 0 : 540,
      width: 960,
      height: 540,
    });
    /** `layouts` layouts of four zones, every zone a run of its own; the default is layout 0. */
    const full = (layouts: number, extraRuns = 0) => {
      const runs = layouts * 4 + extraRuns;
      return v9({
        assets: Array.from({ length: runs }, (_, n) => media(100 + n)),
        schedule: {
          playlists: Array.from({ length: runs }, () => ({ count: 1, ...CUT })),
          layouts: Array.from({ length: layouts }, (_, l) => ({
            zones: [0, 1, 2, 3].map((z) => ({ rect: quarter(z), playlist: l * 4 + z })),
          })),
          defaultLayout: 0,
          events: Array.from({ length: Math.min(layouts - 1, 50) }, (_, e) => ({
            layout: e + 1,
            ...rule,
          })),
        },
      });
    };
    expect(issuesOf(full(51))).toEqual([]);
    expect(issuesOf(full(52))).toContain('schedule.layouts');
    expect(issuesOf(full(51, 1))).toContain('schedule.playlists');
  });

  it('keeps the checks of version 8: the dates, the weekly rule and the runs', () => {
    const first = (o: Record<string, unknown>) =>
      withSchedule({
        events: [
          { layout: 0, ...rule, ...o },
          { playlist: 3, ...rule },
        ],
      });
    expect(first({ startDate: '2026-12-25', endDate: '2026-12-24' })).toEqual([
      'schedule.events.0.endDate',
    ]);
    expect(first({ end: '09:00' })).toEqual(['schedule.events.0.end']);
    expect(first({ extra: 1 })).toEqual(['schedule.events.0']);
    expect(withSchedule({ events: [{ layout: 0, ...without(rule, 'startDate') }] })).toContain(
      'schedule.events.0.startDate',
    );
    expect(issuesOf(v9({ assets: [media(11), media(12), media(13)] }))).toEqual([
      'schedule.playlists',
    ]);
    expect(issuesOf(v9({ transition: 'fade' }))).toEqual(['schedule.playlists.0']);
    expect(withSchedule({ extra: 1 })).toEqual(['schedule']);
  });

  it('leaves versions 4 to 8 closed to layouts', () => {
    const dated = (schemaVersion: number) => schemaVersion === 8;
    for (const schemaVersion of [4, 6, 7, 8]) {
      const events = (event: Record<string, unknown>) => [
        dated(schemaVersion) ? event : without(without(event, 'startDate'), 'endDate'),
      ];
      const doc = (o: Record<string, unknown>) =>
        ManifestSchema.safeParse(
          v9({
            schemaVersion,
            schedule: {
              playlists: schedule().playlists,
              events: events({ playlist: 3, ...rule }),
              ...o,
            },
          }),
        ).success;
      expect(doc({}), String(schemaVersion)).toBe(true);
      expect(doc({ layouts: schedule().layouts }), String(schemaVersion)).toBe(false);
      expect(doc({ defaultLayout: 0 }), String(schemaVersion)).toBe(false);
      expect(doc({ events: events({ layout: 0, ...rule }) }), String(schemaVersion)).toBe(false);
      expect(doc({ events: events({ playlist: 3, layout: 0, ...rule }) })).toBe(false);
    }
  });

  it('has the items of version 8, the same schema object: it adds no item kind', () => {
    expect(ManifestV9Schema.shape.assets.element).toBe(ManifestItemV8Schema);
  });

  it('gives its runs and its top-level zones to code without version branches', () => {
    const scheduled = ManifestSchema.parse(v9());
    expect(manifestPlaylists(scheduled).map(({ from, count }) => [from, count])).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ]);
    // A schedule is one view: which scene is on air is the player's rule, not a split of the list.
    expect(manifestZones(scheduled)).toEqual([scheduled]);

    // A layout assigned to the screen itself is top-level `zones`, as in versions 5 to 8.
    const zoned = ManifestSchema.parse({ ...flat(), zones: ZONES });
    const views = manifestZones(zoned);
    expect(views.map((view) => [view.schemaVersion, view.contentRect, view.assets])).toEqual([
      [9, ZONES[0]?.rect, zoned.assets.slice(0, 3)],
      [9, ZONES[1]?.rect, zoned.assets.slice(3)],
    ]);
    for (const view of views) expect(ManifestSchema.safeParse(view).success).toBe(true);
  });

  it('gives the zones of one of its layouts as views a player can play on their own', () => {
    const scheduled = ManifestV9Schema.parse(
      v9({
        transition: 'fade',
        schedule: schedule({
          playlists: [
            { count: 1, transition: 'fade', shuffle: false },
            { count: 1, ...CUT },
            { count: 1, transition: 'fade', shuffle: true },
            { count: 1, ...CUT },
          ],
        }),
      }),
    );
    const zones = manifestLayoutZones(scheduled, 0);
    expect(zones.map(({ from }) => from)).toEqual([1, 2]);
    expect(zones.map(({ view }) => [view.contentRect, view.transition, view.shuffle])).toEqual([
      [MAIN, 'cut', false],
      [BAND, 'fade', true],
    ]);
    // The same item objects, so a player can tell an item by identity.
    expect(zones[0]?.view.assets[0]).toBe(scheduled.assets[1]);
    expect(zones[1]?.view.assets).toEqual([scheduled.assets[2]]);
    for (const { view } of zones) {
      expect(view).not.toHaveProperty('schedule');
      expect(view).toMatchObject({ canvas: scheduled.canvas, timeZone: scheduled.timeZone });
      expect(ManifestSchema.safeParse(view).success).toBe(true);
    }
    expect(manifestLayoutZones(scheduled, 1)).toEqual([]);
    expect(manifestLayoutZones(ManifestV9Schema.parse(flat()), 0)).toEqual([]);
  });
});

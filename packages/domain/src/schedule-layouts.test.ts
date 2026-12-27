// A schedule whose events, or whose default, show a layout (CMS-203,
// docs/portal-v2/schedule-layouts.md sections 2, 5.3 and 5.4): the plan, the manifest version,
// the document, and the comparison a push makes.
import { describe, expect, it } from 'vitest';
import { ManifestV9Schema, type ManifestV9 } from '@tinnox/contracts';
import { regionCount } from './capability.ts';
import {
  EVERY_DAY,
  ID,
  WEEKDAYS,
  appsWithWeb,
  bandZones,
  display,
  library,
  planLayout,
  planSchedule,
  route,
  type FixtureEvent,
  type FixturePlaylist,
} from './fixtures.test-support.ts';
import {
  buildManifest,
  manifestVersionFor,
  type PlanPublicationResult,
  type PlannedPublication,
} from './manifest.ts';
import { firstDraftManifestDifference } from './push.ts';
import { planSchedulePublication } from './schedule.ts';
import type { AppRecord, DraftItem, PublicationDraft, PublishIssue } from './types.ts';

const image = (mediaId: string, durationMs = 5000): DraftItem => ({
  mediaId,
  durationMs,
  fit: null,
});
const web = (appId: string): DraftItem => ({ appId, durationMs: 30_000 });

const DEFAULT: FixturePlaylist = {
  name: 'Reception loop',
  items: [image(ID.jpeg), image(ID.png)],
  playback: { transition: 'fade', shuffle: false },
};
const LUNCH: FixturePlaylist = { name: 'Lunch', items: [image(ID.png, 8000)] };
const EVENING: FixturePlaylist = {
  name: 'Evening',
  items: [image(ID.png), image(ID.jpeg, 3000)],
  playback: { transition: 'cut', shuffle: true },
};
const BAND: FixturePlaylist = { name: 'Ticker', items: [image(ID.jpeg, 4000)] };
const PLAYLISTS = {
  [ID.listDefault]: DEFAULT,
  [ID.listLunch]: LUNCH,
  [ID.listEvening]: EVENING,
  [ID.listBand]: BAND,
};

const LAYOUT_A = '88888888-8888-4888-8888-00000000000a';
const LAYOUT_B = '88888888-8888-4888-8888-00000000000b';
/** A: Lunch over a band of 20 %. B: Evening beside the default playlist, half each. */
const LAYOUTS = {
  [LAYOUT_A]: bandZones(20, ID.listLunch, ID.listBand),
  [LAYOUT_B]: [
    { playlistId: ID.listEvening, x: 0, y: 0, width: 5000, height: 10_000 },
    { playlistId: ID.listDefault, x: 5000, y: 0, width: 5000, height: 10_000 },
  ],
};
/** Layout A's zones on the fixture screen (1920 × 1080), in pixels. */
const A_MAIN = { x: 0, y: 0, width: 1920, height: 864 };
const A_BAND = { x: 0, y: 864, width: 1920, height: 216 };

const rule = (start = '11:30', end = '14:00', days: readonly boolean[] = WEEKDAYS) => ({
  days,
  start,
  end,
});
const onPlaylist = (playlistId: string, ...times: Parameters<typeof rule>): FixtureEvent => ({
  playlistId,
  ...rule(...times),
});
const onLayout = (layoutId: string, ...times: Parameters<typeof rule>): FixtureEvent => ({
  playlistId: null,
  layoutId,
  ...rule(...times),
});
const four = route(200, 4);
const plan = (
  schedule: Parameters<typeof planSchedule>[1],
  options: Parameters<typeof planSchedule>[2] = {},
) => planSchedule(PLAYLISTS, schedule, { layouts: LAYOUTS, route: four, ...options });

function draftOf(result: PlanPublicationResult): PlannedPublication {
  if (!result.ok) {
    throw new Error(`expected a draft, got ${result.issues[0]?.code} at ${result.issues[0]?.path}`);
  }
  return result.draft;
}
function issuesOf(result: PlanPublicationResult): readonly PublishIssue[] {
  if (result.ok) throw new Error('expected a refusal');
  return result.issues;
}
const placed = (result: PlanPublicationResult) =>
  issuesOf(result).map((issue) => [issue.code, issue.path]);
/** The draft of one playlist on its own. */
const alone = (id: string) => draftOf(plan({ defaultPlaylistId: id, events: [] }));
const identity = { publicationId: ID.pubA, createdAt: new Date('2026-12-27T00:00:00.000Z') };
const dated = { startDate: null, endDate: null };

describe('a schedule with layouts: the plan', () => {
  it('sends each playlist once as a run and each layout once, named by index', () => {
    const draft = draftOf(
      plan({
        defaultPlaylistId: ID.listDefault,
        events: [
          onLayout(LAYOUT_A),
          onPlaylist(ID.listEvening, '22:00', '02:00', EVERY_DAY),
          // Evening and the default are runs already; layout B adds none.
          onLayout(LAYOUT_B, '15:00', '16:00'),
          // A layout used twice is listed once.
          onLayout(LAYOUT_A, '08:00', '09:00'),
        ],
      }),
    );
    expect(draft.items).toEqual([
      ...alone(ID.listDefault).items,
      ...alone(ID.listLunch).items,
      ...alone(ID.listBand).items,
      ...alone(ID.listEvening).items,
    ]);
    expect(draft.schedule).toEqual({
      playlists: [
        { count: 2, transition: 'fade', shuffle: false },
        { count: 1, transition: 'cut', shuffle: false },
        { count: 1, transition: 'cut', shuffle: false },
        { count: 2, transition: 'cut', shuffle: true },
      ],
      layouts: [
        {
          zones: [
            { rect: A_MAIN, playlist: 1 },
            { rect: A_BAND, playlist: 2 },
          ],
        },
        {
          zones: [
            { rect: { x: 0, y: 0, width: 960, height: 1080 }, playlist: 3 },
            { rect: { x: 960, y: 0, width: 960, height: 1080 }, playlist: 0 },
          ],
        },
      ],
      events: [
        { layout: 0, ...rule(), ...dated },
        { playlist: 3, ...rule('22:00', '02:00', EVERY_DAY), ...dated },
        { layout: 1, ...rule('15:00', '16:00'), ...dated },
        { layout: 0, ...rule('08:00', '09:00'), ...dated },
      ],
    });
    // Everything else is the default playlist's draft, and there are no top-level zones.
    expect({ ...draft, items: null, schedule: null }).toEqual({
      ...alone(ID.listDefault),
      items: null,
    });
    expect(manifestVersionFor(draft)).toBe(9);
  });

  it('builds a version 9 document that its own schema takes back unchanged', () => {
    const draft = draftOf(
      plan({ defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] }),
    );
    const manifest = buildManifest(draft, identity) as ManifestV9;
    expect(manifest.schemaVersion).toBe(9);
    expect(ManifestV9Schema.parse(manifest)).toEqual(manifest);
    expect(manifest.schedule).toEqual({
      playlists: [
        { count: 2, transition: 'fade', shuffle: false },
        { count: 1, transition: 'cut', shuffle: false },
        { count: 1, transition: 'cut', shuffle: false },
      ],
      layouts: [
        {
          zones: [
            { rect: A_MAIN, playlist: 1 },
            { rect: A_BAND, playlist: 2 },
          ],
        },
      ],
      events: [{ layout: 0, ...rule(), ...dated }],
    });
    expect(manifest).not.toHaveProperty('zones');
    expect(manifest.schedule).not.toHaveProperty('defaultLayout');
  });

  it('lets the default be a layout: its main zone is run 0, and the top-level options are that run', () => {
    const draft = draftOf(
      plan({
        defaultPlaylistId: null,
        defaultLayoutId: LAYOUT_B,
        events: [onPlaylist(ID.listLunch)],
      }),
    );
    expect(draft.items).toEqual([
      ...alone(ID.listEvening).items,
      ...alone(ID.listDefault).items,
      ...alone(ID.listLunch).items,
    ]);
    expect(draft.schedule).toMatchObject({
      layouts: [{ zones: [{ playlist: 0 }, { playlist: 1 }] }],
      defaultLayout: 0,
      events: [{ playlist: 2 }],
    });
    expect([draft.transition, draft.shuffle]).toEqual(['cut', true]);
    const manifest = buildManifest(draft, identity) as ManifestV9;
    expect(manifest.schemaVersion).toBe(9);
    expect(manifest.schedule?.defaultLayout).toBe(0);
  });

  it('counts scenes, not playlists: one playlist as the default and in every zone is still two scenes', () => {
    const layouts = { [LAYOUT_A]: bandZones(20, ID.listDefault, ID.listDefault) };
    const draft = draftOf(
      plan({ defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] }, { layouts }),
    );
    expect(draft.items).toEqual(alone(ID.listDefault).items);
    expect(draft.schedule).toMatchObject({
      playlists: [{ count: 2 }],
      layouts: [{ zones: [{ playlist: 0 }, { playlist: 0 }] }],
      events: [{ layout: 0 }],
    });
    expect(manifestVersionFor(draft)).toBe(9);
    expect(() => buildManifest(draft, identity)).not.toThrow();
  });

  it('sends a schedule that can only ever show one layout as that layout, with no schedule', () => {
    const only = plan({
      defaultPlaylistId: null,
      defaultLayoutId: LAYOUT_A,
      events: [onLayout(LAYOUT_A), onLayout(LAYOUT_A.toUpperCase(), '08:00', '09:00')],
    });
    expect(draftOf(only)).toEqual(
      draftOf(planLayout(PLAYLISTS, LAYOUTS[LAYOUT_A], { route: four })),
    );
    expect(draftOf(only).schedule).toBeNull();
    expect(manifestVersionFor(draftOf(only))).toBe(5);
    // Its issues say where in the schedule the layout is.
    expect(
      placed(
        plan(
          { defaultPlaylistId: null, defaultLayoutId: LAYOUT_A, events: [] },
          { route: route(200, 1) },
        ),
      ),
    ).toEqual([['multiple_regions_unsupported', 'default.layout']]);
    expect(
      placed(
        plan(
          { defaultPlaylistId: null, defaultLayoutId: LAYOUT_A, events: [] },
          { layouts: { [LAYOUT_A]: bandZones(20, ID.listLunch, 'gone') } },
        ),
      ),
    ).toEqual([['playlist_empty', 'default.zones[1].playlist']]);
  });

  it('needs every route region the largest layout has', () => {
    const draft = draftOf(
      plan({ defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] }),
    );
    expect(regionCount(draft)).toBe(2);
    expect(regionCount(alone(ID.listDefault))).toBe(1);
    expect(
      placed(
        plan(
          { defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] },
          { route: route(200, 1) },
        ),
      ),
    ).toEqual([['multiple_regions_unsupported', 'schedule']]);
  });
});

describe('a schedule with layouts: refusals', () => {
  it('refuses the layouts alone, before the dates and the content, while version 9 is off', () => {
    let asked = 0;
    const result = planSchedulePublication({
      defaultPlaylistId: ID.listDefault,
      events: [
        { ...onLayout(LAYOUT_A), startDate: '2026-12-01', endDate: null },
        { ...onPlaylist(ID.listEvening), ...dated },
        { ...onLayout(LAYOUT_B), ...dated },
      ],
      datesEnabled: false,
      layoutsEnabled: false,
      layouts: {
        ...display(),
        zonesOf: () => {
          asked += 1;
          return undefined;
        },
      },
      planPlaylist: () => {
        asked += 1;
        return undefined;
      },
      route: four,
    });
    expect(issuesOf(result)).toEqual([
      {
        index: null,
        code: 'schedule_layouts_not_enabled',
        path: 'events[0]',
        message:
          'Event 1 of this schedule shows a layout, and layouts in schedules are not switched on yet: screens cannot follow them until their player is updated. Change the event to a playlist, or remove it.',
      },
      {
        index: null,
        code: 'schedule_layouts_not_enabled',
        path: 'events[2]',
        message:
          'Event 3 of this schedule shows a layout, and layouts in schedules are not switched on yet: screens cannot follow them until their player is updated. Change the event to a playlist, or remove it.',
      },
    ]);
    expect(asked).toBe(0);
  });

  it('names the default too while version 9 is off, and is off unless told otherwise', () => {
    const result = planSchedulePublication({
      defaultPlaylistId: null,
      defaultLayoutId: LAYOUT_A,
      events: [{ ...onPlaylist(ID.listEvening), ...dated }],
      datesEnabled: true,
      planPlaylist: () => undefined,
      route: four,
    });
    expect(issuesOf(result)).toEqual([
      {
        index: null,
        code: 'schedule_layouts_not_enabled',
        path: 'default',
        message:
          'The default of this schedule is a layout, and layouts in schedules are not switched on yet: screens cannot follow them until their player is updated. Change the default to a playlist.',
      },
    ]);
  });

  it('does not ask for version 9 when the schedule is sent as one plain layout', () => {
    const only = plan(
      { defaultPlaylistId: null, defaultLayoutId: LAYOUT_A, events: [onLayout(LAYOUT_A)] },
      { layoutsEnabled: false },
    );
    expect(manifestVersionFor(draftOf(only))).toBe(5);
  });

  it('asks about dates whenever the schedule block is sent, also with one playlist in two scenes', () => {
    const layouts = { [LAYOUT_A]: bandZones(20, ID.listDefault, ID.listDefault) };
    const schedule = {
      defaultPlaylistId: ID.listDefault,
      events: [{ ...onLayout(LAYOUT_A), startDate: '2026-12-01', endDate: null }],
    };
    expect(placed(plan(schedule, { layouts, datesEnabled: false }))).toEqual([
      ['schedule_dates_not_enabled', 'events[0]'],
    ]);
    const draft = draftOf(plan(schedule, { layouts }));
    expect(draft.schedule?.events).toEqual([
      { layout: 0, ...rule(), startDate: '2026-12-01', endDate: null },
    ]);
    const manifest = buildManifest(draft, identity) as ManifestV9;
    expect(manifest.schedule?.events[0]).toMatchObject({ startDate: '2026-12-01', endDate: null });
  });

  it('judges each layout on this screen before any playlist is planned', () => {
    const tiny = [
      { playlistId: ID.listLunch, x: 0, y: 0, width: 10_000, height: 9950 },
      { playlistId: ID.listBand, x: 0, y: 9950, width: 10_000, height: 50 },
    ];
    const overlapping = [
      { playlistId: ID.listLunch, x: 0, y: 0, width: 6000, height: 10_000 },
      { playlistId: ID.listBand, x: 5000, y: 0, width: 5000, height: 10_000 },
    ];
    const one = [{ playlistId: ID.listLunch, x: 0, y: 0, width: 10_000, height: 10_000 }];
    let planned = 0;
    const result = planSchedulePublication({
      defaultPlaylistId: null,
      defaultLayoutId: 'tiny',
      events: [
        { ...onPlaylist(ID.listEvening), ...dated },
        { ...onLayout('overlapping'), ...dated },
        { ...onLayout('one'), ...dated },
        { ...onLayout('tiny'), ...dated },
      ],
      datesEnabled: true,
      layoutsEnabled: true,
      layouts: {
        ...display(),
        zonesOf: (id) => ({ tiny, overlapping, one })[id],
      },
      planPlaylist: (id) => ({
        name: id,
        itemCount: 1,
        plan: () => {
          planned += 1;
          return { ok: true, draft: alone(ID.listDefault) };
        },
      }),
      route: four,
    });
    expect(placed(result)).toEqual([
      // 1080 px × 0.5 % is 5 px: under the 16 a zone needs.
      ['zone_too_small', 'default.zones[1]'],
      ['zone_overlap', 'events[1].zones[1]'],
      ['zone_count_out_of_range', 'events[2].layout'],
    ]);
    expect(planned).toBe(0);
  });

  it('says a layout of an event is gone, as it says a playlist is', () => {
    expect(
      placed(
        plan({
          defaultPlaylistId: ID.listDefault,
          events: [onPlaylist('gone'), onLayout('gone'), onLayout(LAYOUT_A)],
        }),
      ),
    ).toEqual([['layout_missing', 'events[1].layout']]);
    expect(
      placed(
        plan(
          { defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] },
          { layouts: { [LAYOUT_A]: bandZones(20, ID.listLunch, 'gone') } },
        ),
      ),
    ).toEqual([['playlist_empty', 'events[0].zones[1].playlist']]);
  });

  it('names an item of a zone by its event, its zone and its place in the playlist', () => {
    const playlists = {
      ...PLAYLISTS,
      [ID.listBand]: { name: 'Ticker', items: [image(ID.jpeg), image(ID.processing)] },
    };
    const result = planSchedule(
      playlists,
      {
        defaultPlaylistId: ID.listDefault,
        events: [onPlaylist(ID.listEvening), onLayout(LAYOUT_A)],
      },
      { layouts: LAYOUTS, route: four },
    );
    expect(issuesOf(result)).toMatchObject([
      { code: 'media_not_ready', index: 1, path: 'events[1].zones[1].items[1]' },
    ]);
    expect(issuesOf(result)[0]?.message).toMatch(/^In playlist "Ticker": /);
  });

  it('counts the items of every distinct playlist once, before planning any of them', () => {
    // The largest schedule the contract allows: 50 events, each another four-zone layout, each
    // zone another playlist of 200 items.
    const quarter = (n: number) => ({
      x: (n % 2) * 5000,
      y: n < 2 ? 0 : 5000,
      width: 5000,
      height: 5000,
    });
    let planned = 0;
    const result = planSchedulePublication({
      defaultPlaylistId: 'default',
      events: Array.from({ length: 50 }, (_, n) => ({
        ...onLayout(`layout-${n}`),
        ...dated,
      })),
      datesEnabled: true,
      layoutsEnabled: true,
      layouts: {
        ...display(),
        zonesOf: (id) =>
          [0, 1, 2, 3].map((z) => ({ playlistId: `${id}-zone-${z}`, ...quarter(z) })),
      },
      planPlaylist: (id) => ({
        name: id,
        itemCount: 200,
        plan: () => {
          planned += 1;
          return { ok: true, draft: alone(ID.listDefault) };
        },
      }),
      route: four,
    });
    expect(issuesOf(result)).toEqual([
      {
        index: null,
        code: 'too_many_items',
        path: 'schedule',
        message:
          'The playlists of this schedule hold 40200 items in total; The browser player supports up to 200 (a document counts once per page).',
      },
    ]);
    expect(planned).toBe(0);
  });

  it('lets web pages play in one zone of a layout only, and in as many events as wanted', () => {
    const playlists = {
      ...PLAYLISTS,
      [ID.listLunch]: { name: 'Lunch', items: [web(ID.web)] },
      [ID.listBand]: { name: 'Ticker', items: [web(ID.otherWeb)] },
      [ID.listEvening]: { name: 'Evening', items: [web(ID.web)] },
    };
    const options = {
      layouts: LAYOUTS,
      route: four,
      appsById: appsWithWeb(),
      mediaById: library(),
      webPagesEnabled: true,
    };
    // Layout A: both zones hold a web page.
    expect(
      placed(
        planSchedule(
          playlists,
          { defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] },
          options,
        ),
      ),
    ).toEqual([['web_in_more_than_one_zone', 'events[0].zones[1].playlist']]);
    // Layout B has one web zone, and a playlist event shows another web page: two scenes.
    expect(
      planSchedule(
        playlists,
        {
          defaultPlaylistId: ID.listDefault,
          events: [onLayout(LAYOUT_B), onPlaylist(ID.listBand, '15:00', '16:00')],
        },
        options,
      ).ok,
    ).toBe(true);
  });
});

describe('a schedule with layouts: the screen it is planned for', () => {
  it("resolves a layout's zones inside the screen's content rectangle", () => {
    const contentRect = { x: 100, y: 50, width: 1000, height: 500 };
    const draft = draftOf(
      plan(
        { defaultPlaylistId: ID.listDefault, events: [onLayout(LAYOUT_A)] },
        { display: display({ contentRect }) },
      ),
    );
    // 80 % and 20 % of 500 px, from the rectangle's own corner.
    expect(draft.schedule?.layouts).toEqual([
      {
        zones: [
          { rect: { x: 100, y: 50, width: 1000, height: 400 }, playlist: 1 },
          { rect: { x: 100, y: 450, width: 1000, height: 100 }, playlist: 2 },
        ],
      },
    ]);
    expect(() => buildManifest(draft, identity)).not.toThrow();
  });

  it("finds a zone's run whatever the letter case of its playlist id", () => {
    const layouts = {
      [LAYOUT_A]: bandZones(20, ID.listLunch.toUpperCase(), ID.listBand.toUpperCase()),
    };
    const draft = draftOf(
      plan(
        {
          defaultPlaylistId: ID.listDefault,
          events: [onPlaylist(ID.listLunch, '08:00', '09:00'), onLayout(LAYOUT_A)],
        },
        { layouts },
      ),
    );
    expect(draft.schedule).toMatchObject({
      playlists: [{ count: 2 }, { count: 1 }, { count: 1 }],
      layouts: [{ zones: [{ playlist: 1 }, { playlist: 2 }] }],
      events: [{ playlist: 1 }, { layout: 0 }],
    });
    expect(() => buildManifest(draft, identity)).not.toThrow();
  });

  it('lets maps play in one zone of a scheduled layout only, as in a layout assigned to the screen', () => {
    const MAP_APP = '55555555-5555-4555-8555-000000000040';
    const map: AppRecord = {
      id: MAP_APP,
      wayfinding: true,
      resolved: {
        ok: true,
        map: {
          assetId: '66666666-6666-4666-8666-000000000001',
          bytes: 2048,
          sha256: 'cd'.repeat(32),
        },
        hereRef: 'main-gate',
        facingDegrees: 90,
        categories: [],
        code: null,
      },
    };
    const withMap = { name: 'Map', items: [{ appId: MAP_APP, durationMs: 60_000 }] };
    const result = planSchedule(
      { ...PLAYLISTS, [ID.listLunch]: withMap, [ID.listBand]: withMap },
      {
        defaultPlaylistId: ID.listDefault,
        events: [onPlaylist(ID.listEvening), onLayout(LAYOUT_A)],
      },
      { layouts: LAYOUTS, route: four, appsById: appsWithWeb().set(MAP_APP, map) },
    );
    expect(placed(result)).toEqual([['wayfinding_in_two_zones', 'events[1].zones[1].playlist']]);
  });
});

describe('a schedule with layouts: what a push compares', () => {
  const draft = draftOf(
    plan({
      defaultPlaylistId: null,
      defaultLayoutId: LAYOUT_B,
      events: [onLayout(LAYOUT_A), onPlaylist(ID.listLunch, '15:00', '16:00')],
    }),
  );
  const manifest = buildManifest(draft, identity);
  const schedule = draft.schedule;
  if (schedule === null || schedule.layouts === undefined)
    throw new Error('a schedule with layouts');
  const { layouts } = schedule;

  it('finds no difference between a draft and the document built from it', () => {
    expect(firstDraftManifestDifference(draft, manifest)).toBeNull();
  });

  /** The same draft with another schedule block: what an edit to a layout or an event gives. */
  const edited = (
    change: Partial<NonNullable<PublicationDraft['schedule']>>,
  ): PublicationDraft => ({
    ...draft,
    schedule: { ...schedule, ...change },
  });
  const zone = (layout: number, at: number, change: object) =>
    edited({
      layouts: layouts.map((l, n) =>
        n === layout ? { zones: l.zones.map((z, i) => (i === at ? { ...z, ...change } : z)) } : l,
      ),
    });
  const rect = layouts[1]?.zones[1]?.rect ?? { x: 0, y: 0, width: 0, height: 0 };

  it.each([
    ['a zone moved across', zone(1, 1, { rect: { ...rect, x: rect.x + 1 } })],
    ['a zone moved down', zone(1, 1, { rect: { ...rect, y: rect.y - 1 } })],
    ['a zone made narrower', zone(1, 1, { rect: { ...rect, width: rect.width - 1 } })],
    ['a zone made shorter', zone(1, 1, { rect: { ...rect, height: rect.height - 1 } })],
    ['a zone given another playlist', zone(1, 1, { playlist: 0 })],
    ['a zone removed', edited({ layouts: [{ zones: [] }, ...layouts.slice(1)] })],
    ['a layout removed', edited({ layouts: layouts.slice(0, 1) })],
    ['the default no longer a layout', edited({ defaultLayout: undefined })],
    [
      'an event given the other layout',
      edited({ events: schedule.events.map((e, n) => (n === 0 ? { ...e, layout: 0 } : e)) }),
    ],
    [
      'an event changed from a layout to a playlist',
      edited({
        events: schedule.events.map((e, n) =>
          n === 0 ? { ...e, layout: undefined, playlist: 1 } : e,
        ),
      }),
    ],
    [
      'an event changed from a playlist to a layout',
      edited({
        events: schedule.events.map((e, n) =>
          n === 1 ? { ...e, playlist: undefined, layout: 1 } : e,
        ),
      }),
    ],
  ])('finds %s', (_what, changed) => {
    expect(firstDraftManifestDifference(changed, manifest)).toEqual({
      kind: 'playback',
      field: 'schedule',
    });
  });
});

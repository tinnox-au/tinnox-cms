// The scene rule (CMS-203, docs/portal-v2/schedule-layouts.md sections 1 and 3): which playlist or
// layout fills the screen at a moment, for a schedule of manifest version 9. The events are
// checked from the top; the first that covers the moment and has something to show in its main
// zone wins; otherwise the default.
import {
  ManifestV9Schema,
  type ManifestScheduleEventV9,
  type ManifestV9,
  type WorkingHours,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  EVERY_DAY,
  makeAsset,
  makeManifestV4,
  makeManifestV9,
  type TestRun,
} from './fakes.test-support.ts';
import {
  coveringScenes,
  defaultScene,
  playableIndexes,
  sceneAt,
  schedulePick,
} from './time-rules.ts';

const at = (iso: string): number => Date.parse(iso);
// Melbourne is UTC+11 in November: Monday 16 November 2026, local time.
const MON_0800 = at('2026-11-15T21:00:00Z');
const MON_1000 = at('2026-11-15T23:00:00Z');
const MON_1230 = at('2026-11-16T01:30:00Z');
const MON_1800 = at('2026-11-16T07:00:00Z');

const MAIN = { x: 0, y: 0, width: 1920, height: 900 };
const BAND = { x: 0, y: 900, width: 1920, height: 180 };
const HALF = { x: 0, y: 0, width: 960, height: 1080 };
const OTHER_HALF = { x: 960, y: 0, width: 960, height: 1080 };

const rule = (start: string, end: string) => ({
  days: EVERY_DAY,
  start,
  end,
  startDate: null,
  endDate: null,
});
const onLayout = (layout: number, start: string, end: string): ManifestScheduleEventV9 => ({
  layout,
  ...rule(start, end),
});
const onPlaylist = (playlist: number, start: string, end: string): ManifestScheduleEventV9 => ({
  playlist,
  ...rule(start, end),
});

/**
 * Runs: 0 the default (2 items), 1 a main zone (2), 2 a band (1), 3 a lunch playlist (1).
 * Layout 0 is run 1 over run 2; layout 1 is run 0 beside run 2.
 */
async function runs(): Promise<TestRun[]> {
  const image = async (seed: number) => (await makeAsset(seed)).asset;
  return [
    { items: [await image(1), await image(2)] },
    { items: [await image(3), await image(4)] },
    { items: [await image(5)] },
    { items: [await image(6)] },
  ];
}
const LAYOUTS = [
  [
    { rect: MAIN, playlist: 1 },
    { rect: BAND, playlist: 2 },
  ],
  [
    { rect: HALF, playlist: 0 },
    { rect: OTHER_HALF, playlist: 2 },
  ],
];
/** 09:00 to 17:00 layout 0, with lunch (run 3) on top from 12:00 to 13:00; 17:00 to 19:00 layout 1. */
async function day(overrides: Parameters<typeof makeManifestV9>[3] = {}): Promise<ManifestV9> {
  return makeManifestV9(
    await runs(),
    LAYOUTS,
    [onPlaylist(3, '12:00', '13:00'), onLayout(0, '09:00', '17:00'), onLayout(1, '17:00', '19:00')],
    overrides,
  );
}
const NONE: ReadonlySet<number> = new Set();

describe('the scene rule', () => {
  it('is built on documents their own schema takes', async () => {
    expect(ManifestV9Schema.safeParse(await day()).error?.issues ?? []).toEqual([]);
  });

  it('gives the layout of the first covering event, and the indexes of its main zone', async () => {
    const m = await day();
    expect(sceneAt(m, MON_1000, NONE)).toEqual({
      scene: { id: -1, layout: 0, run: 1 },
      playable: [2, 3],
    });
    expect(playableIndexes(m, MON_1000)).toEqual([2, 3]);
    // An event higher in the list wins while it covers.
    expect(sceneAt(m, MON_1230, NONE)).toEqual({
      scene: { id: 3, layout: null, run: 3 },
      playable: [5],
    });
    // Before every event: the default, a playlist on the whole screen.
    expect(sceneAt(m, MON_0800, NONE)).toEqual({
      scene: { id: 0, layout: null, run: 0 },
      playable: [0, 1],
    });
    // A layout whose main zone is the default playlist is another scene than the default.
    expect(sceneAt(m, MON_1800, NONE)).toEqual({
      scene: { id: -2, layout: 1, run: 0 },
      playable: [0, 1],
    });
  });

  it('lists the covering scenes in priority order, each once', async () => {
    const m = await day();
    expect(coveringScenes(m, MON_1230).map(({ id }) => id)).toEqual([3, -1]);
    expect(coveringScenes(m, MON_0800)).toEqual([]);
    const twice = makeManifestV9(await runs(), LAYOUTS, [
      onLayout(0, '09:00', '17:00'),
      onPlaylist(3, '09:00', '17:00'),
      onLayout(0, '08:00', '18:00'),
      onLayout(1, '09:00', '17:00'),
    ]);
    expect(coveringScenes(twice, MON_1000).map(({ id }) => id)).toEqual([-1, 3, -2]);
  });

  it('lets the main zone speak for the screen: an event whose main zone has nothing is passed over', async () => {
    const [fallback, main, band, lunch] = await runs();
    if (fallback === undefined || main === undefined || band === undefined || lunch === undefined) {
      throw new Error('four runs');
    }
    // Every item of the main zone's playlist ended last week; the band's has no window.
    const ended = {
      items: main.items.map((item) => ({
        ...item,
        availableFrom: null,
        availableUntil: '2026-11-09T00:00',
      })),
    };
    const m = makeManifestV9([fallback, ended, band, lunch], LAYOUTS, [
      onPlaylist(3, '12:00', '13:00'),
      onLayout(0, '09:00', '17:00'),
    ]);
    expect(sceneAt(m, MON_1000, NONE)?.scene).toEqual({ id: 0, layout: null, run: 0 });
  });

  it('passes over a scene that just failed, by scene and not by playlist', async () => {
    const m = await day();
    expect(sceneAt(m, MON_1230, new Set([3]))?.scene.id).toBe(-1);
    expect(sceneAt(m, MON_1230, new Set([3, -1]))?.scene.id).toBe(0);
    // Layout 1 plays the default playlist in its main zone. Passing the layout over leaves the
    // default playlist on the whole screen, which is never passed over.
    expect(sceneAt(m, MON_1800, new Set([-2]))?.scene).toEqual({ id: 0, layout: null, run: 0 });
    expect(sceneAt(m, MON_1800, new Set([-2, 0]))?.scene.id).toBe(0);
  });

  it('shows nothing outside working hours, whatever the events say', async () => {
    const hours: WorkingHours = EVERY_DAY.map(() => ({ start: '09:00', end: '17:30' }));
    const m = await day({ workingHours: hours });
    expect(sceneAt(m, MON_1000, NONE)?.scene.id).toBe(-1);
    expect(sceneAt(m, MON_0800, NONE)).toBeNull();
    expect(sceneAt(m, MON_1800, NONE)).toBeNull();
    expect(playableIndexes(m, MON_1800)).toEqual([]);
  });

  it('plays the default when the clock cannot be trusted', async () => {
    const m = await day();
    // More than five minutes before the publication was made.
    const before = Date.parse(m.createdAt) - 600_000;
    expect(sceneAt(m, before, NONE)?.scene.id).toBe(0);
    expect(sceneAt({ ...m, timeZone: 'Mars/Olympus_Mons' }, MON_1000, NONE)?.scene.id).toBe(0);
  });
});

describe('the scene rule with a default that is a layout', () => {
  /** The default is layout 0 (run 0 over run 1); an event shows run 2 on the whole screen. */
  async function withDefaultLayout(
    overrides: Parameters<typeof makeManifestV9>[3] = {},
    main?: TestRun,
  ): Promise<ManifestV9> {
    const [fallback, , band, lunch] = await runs();
    if (fallback === undefined || band === undefined || lunch === undefined) {
      throw new Error('four runs');
    }
    return makeManifestV9(
      [main ?? fallback, band, lunch],
      [
        [
          { rect: MAIN, playlist: 0 },
          { rect: BAND, playlist: 1 },
        ],
      ],
      [onPlaylist(2, '12:00', '13:00')],
      { defaultLayout: 0, ...overrides },
    );
  }

  it('is a document its own schema takes', async () => {
    expect(ManifestV9Schema.safeParse(await withDefaultLayout()).error?.issues ?? []).toEqual([]);
  });

  it('falls back to the layout, also with a clock it cannot trust', async () => {
    const m = await withDefaultLayout();
    const layout = { id: -1, layout: 0, run: 0 };
    expect(defaultScene(m)).toEqual(layout);
    expect(sceneAt(m, MON_1000, NONE)).toEqual({ scene: layout, playable: [0, 1] });
    expect(sceneAt(m, MON_1230, NONE)?.scene).toEqual({ id: 2, layout: null, run: 2 });
    expect(sceneAt(m, Date.parse(m.createdAt) - 600_000, NONE)?.scene).toEqual(layout);
    // The default is never passed over.
    expect(sceneAt(m, MON_1000, new Set([-1]))?.scene).toEqual(layout);
  });

  it('stays on as the last resort when its main zone has nothing: the other zones play', async () => {
    const [fallback] = await runs();
    if (fallback === undefined) throw new Error('a default run');
    const later = {
      items: fallback.items.map((item) => ({
        ...item,
        availableFrom: '2027-01-01T00:00',
        availableUntil: null,
      })),
    };
    const m = await withDefaultLayout({}, later);
    expect(sceneAt(m, MON_1000, NONE)).toEqual({
      scene: { id: -1, layout: 0, run: 0 },
      playable: [],
    });
    expect(playableIndexes(m, MON_1000)).toEqual([]);
    // But not outside working hours.
    const hours: WorkingHours = EVERY_DAY.map(() => ({ start: '09:00', end: '17:30' }));
    expect(sceneAt({ ...m, workingHours: hours }, MON_0800, NONE)).toBeNull();
  });
});

describe('the scene rule for documents without layouts', () => {
  it('names a scene by its playlist, so nothing changes for versions 4 to 8', async () => {
    const [fallback, , , lunch] = await runs();
    if (fallback === undefined || lunch === undefined) throw new Error('two runs');
    const items = (run: TestRun) => run.items.filter((item) => item.kind !== 'web');
    const m = makeManifestV4(
      [{ items: items(fallback) as never }, { items: items(lunch) as never }],
      [{ playlist: 1, days: EVERY_DAY, start: '12:00', end: '13:00' }],
    );
    expect(defaultScene(m)).toEqual({ id: 0, layout: null, run: 0 });
    expect(sceneAt(m, MON_1230, NONE)).toEqual({
      scene: { id: 1, layout: null, run: 1 },
      playable: [2],
    });
    expect(sceneAt(m, MON_1230, new Set([1]))?.scene.id).toBe(0);
    expect(coveringScenes(m, MON_1230)).toEqual([{ id: 1, layout: null, run: 1 }]);
  });
});

describe('what the diagnostics say the schedule picks', () => {
  it('names the playlist or the layout of the first covering event, or the default', async () => {
    const m = await day();
    expect(schedulePick(m, MON_0800)).toBe('default playlist');
    expect(schedulePick(m, MON_1000)).toBe('layout 1 of 2');
    expect(schedulePick(m, MON_1230)).toBe('playlist 4 of 4');
    expect(schedulePick(m, MON_1800)).toBe('layout 2 of 2');
    const [fallback, , band, lunch] = await runs();
    if (fallback === undefined || band === undefined || lunch === undefined) {
      throw new Error('four runs');
    }
    const defaulted = makeManifestV9(
      [fallback, band, lunch],
      [
        [
          { rect: MAIN, playlist: 0 },
          { rect: BAND, playlist: 1 },
        ],
      ],
      [onPlaylist(2, '12:00', '13:00')],
      { defaultLayout: 0 },
    );
    expect(schedulePick(defaulted, MON_1000)).toBe('default layout');
    expect(schedulePick(defaulted, MON_1230)).toBe('playlist 3 of 3');
  });

  it('says so when there is no schedule', async () => {
    const { schedule: _none, ...flat } = await day();
    expect(schedulePick(flat as ManifestV9, MON_1000)).toBe('— (no schedule)');
  });
});

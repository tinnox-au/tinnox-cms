import { ABSOLUTE, LayoutInputSchema, type LayoutBox, type LayoutDto } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import type { CanvasPreviewShape } from './displayForm.ts';
import {
  assignedAreas,
  assignedScreenWarnings,
  BAND_PERCENT,
  bandPercentOf,
  bandPercentValue,
  bandZones,
  DEFAULT_LAYOUT_SORT,
  defaultShapeValue,
  draftInputZones,
  drawnZones,
  drawnZonesSentence,
  edgeFromPixels,
  edgeInPixels,
  edgeMessage,
  edgeOffer,
  fillZone,
  filterLayoutList,
  LAYOUT_SORT_ACCESSORS,
  layoutDraftFromDto,
  layoutErrorEntries,
  layoutErrorsFromApi,
  layoutIsDirty,
  layoutScheduleNote,
  layoutSummaryLabel,
  layoutSummaryParts,
  leavesGap,
  mainFirst,
  NO_LAYOUT_ERRORS,
  recheckedGeometry,
  removeZone,
  splitZone,
  swapZones,
  validateLayoutDraft,
  videoZoneCount,
  withBand,
  withEdge,
  withoutLayoutError,
  withPresetDerived,
  withZoneEdit,
  withZoneName,
  zoneActionHints,
  zoneAnnouncement,
  zoneDraftOf,
  zoneEditOf,
  zoneFieldOfPath,
  zoneLabel,
  zoneLabelParts,
  zoneOverlapLine,
  zoneSizeLine,
  zoneSizes,
  zoneSizeSentence,
  zoneTitle,
  usedBySchedulesLabel,
  type LayoutDraft,
} from './layouts.ts';
import { unitsFromPercentText, type Side } from './layoutGeometry.ts';
import { sortRows } from './listView.ts';
import { ID } from './mediaLibrary.test-support.ts';
import { descriptionProblem } from './playlistEditor.ts';

const T = '2026-11-18T03:00:00.000Z';
const MAIN = ID(1);
const BAND = ID(2);
const CLOCK = ID(3);

const BAND_PROBLEM = 'Enter a whole number from 5 to 50.';
const EDGE_PROBLEM = 'Enter a number from 0 to 100, with at most two decimals.';
const MIN = { x: 100, y: 100 };

function zone(playlistId: string, name: string, box: LayoutBox): LayoutDto['zones'][number] {
  return { playlist: { id: playlistId, name }, name: null, ...box };
}

function layout(n: number, change: Partial<LayoutDto> = {}): LayoutDto {
  return {
    id: ID(n),
    name: `Layout ${String(n)}`,
    description: null,
    zones: [
      zone(MAIN, 'Menu', { x: 0, y: 0, width: 10_000, height: 8500 }),
      zone(BAND, 'Specials ticker', { x: 0, y: 8500, width: 10_000, height: 1500 }),
    ],
    assignedDisplayCount: 0,
    scheduleCount: 0,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

/** Two zones side by side over a full-width strip, set outside the editor. */
const CUSTOM_ZONES = [
  zone(MAIN, 'Menu', { x: 0, y: 0, width: 5000, height: 8000 }),
  zone(BAND, 'Specials ticker', { x: 5000, y: 0, width: 5000, height: 8000 }),
  zone(CLOCK, 'Clock', { x: 0, y: 8000, width: 10_000, height: 2000 }),
];

/** What a display carries about the layout it shows. */
function assignedTo(layoutId: string | null) {
  return layoutId === null
    ? null
    : { id: layoutId, name: 'Layout', mainPlaylist: { id: MAIN, name: 'Menu' } };
}

function shape(
  width: number,
  height: number,
  contentRect: CanvasPreviewShape['contentRect'] = null,
): CanvasPreviewShape {
  return { canvas: { width, height }, contentRect, contentRectOutOfBounds: false };
}

function withPlaylist(draft: LayoutDraft, index: number, playlistId: string): LayoutDraft {
  return {
    ...draft,
    zones: draft.zones.map((z, at) => (at === index ? { ...z, playlistId } : z)),
  };
}

describe('the preset', () => {
  it('builds a main zone over a band and reads the band height back', () => {
    expect(bandZones(15, MAIN, BAND)).toEqual([
      { playlistId: MAIN, x: 0, y: 0, width: 10_000, height: 8500 },
      { playlistId: BAND, x: 0, y: 8500, width: 10_000, height: 1500 },
    ]);
    for (const percent of [5, 15, 50]) {
      const zones = bandZones(percent, MAIN, BAND);
      expect(bandPercentOf(zones), String(percent)).toBe(percent);
      expect(LayoutInputSchema.safeParse({ name: 'Band', zones }).success).toBe(true);
    }
  });

  it('reads no band height from zones that are not the preset', () => {
    const [main, band] = bandZones(15, MAIN, BAND);
    if (main === undefined || band === undefined) throw new Error('two zones expected');
    expect(bandPercentOf(CUSTOM_ZONES)).toBeNull();
    // The band at the top.
    expect(
      bandPercentOf([
        { ...main, y: 1500 },
        { ...band, y: 0 },
      ]),
    ).toBeNull();
    expect(bandPercentOf(bandZones(4, MAIN, BAND))).toBeNull();
    expect(bandPercentOf(bandZones(51, MAIN, BAND))).toBeNull();
    expect(bandPercentOf(bandZones(12.5, MAIN, BAND))).toBeNull();
    // A band that does not span the whole width.
    expect(bandPercentOf([main, { ...band, width: 9000 }])).toBeNull();
    expect(bandPercentOf([main])).toBeNull();
  });

  it('reads the Stepper text as a whole number from 5 to 50', () => {
    expect(bandPercentValue('15')).toBe(15);
    expect(bandPercentValue(' 5 ')).toBe(5);
    expect(bandPercentValue('50')).toBe(50);
    for (const text of ['4', '51', '12.5', '', 'ten']) {
      expect(bandPercentValue(text), text).toBeNull();
    }
    expect(BAND_PERCENT).toEqual({ min: 5, max: 50, initial: 15 });
  });

  it('puts a zone’s own name after its number, which push messages use', () => {
    expect(zoneTitle('Zone 2', 'Ticker')).toBe('Zone 2 · Ticker');
    expect(zoneTitle('Main zone', '  Menu board ')).toBe('Main zone · Menu board');
    expect(zoneTitle('Band', '  ')).toBe('Band');
  });

  it('names the zones', () => {
    expect(zoneLabel(0, true)).toBe('Main zone');
    expect(zoneLabel(1, true)).toBe('Band');
    expect(zoneLabel(0, false)).toBe('Main zone');
    expect(zoneLabel(1, false)).toBe('Zone 2');
    expect(zoneLabel(2, true)).toBe('Zone 3');
  });
});

describe('the draft', () => {
  const saved = layout(5);
  const draft = layoutDraftFromDto(saved);
  const custom = layoutDraftFromDto(layout(5, { zones: CUSTOM_ZONES }));

  it('holds a stored preset with its band height and edges as text', () => {
    expect(layoutDraftFromDto(layout(5, { description: 'Lunch menu' }))).toEqual({
      name: 'Layout 5',
      description: 'Lunch menu',
      bandPercent: '15',
      zones: [
        { playlistId: MAIN, name: '', left: '0', top: '0', right: '100', bottom: '85' },
        { playlistId: BAND, name: '', left: '0', top: '85', right: '100', bottom: '100' },
      ],
    });
  });

  it('holds a custom layout without a band height', () => {
    expect(custom.bandPercent).toBeNull();
    expect(custom.zones).toHaveLength(3);
    expect(custom.zones[2]).toEqual({
      playlistId: CLOCK,
      name: '',
      left: '0',
      top: '80',
      right: '100',
      bottom: '100',
    });
  });

  it('is dirty only when it differs from the saved layout', () => {
    expect(layoutIsDirty(saved, draft)).toBe(false);
    expect(layoutIsDirty(saved, { ...draft, name: '  Layout 5 ' })).toBe(false);
    expect(layoutIsDirty(saved, { ...draft, description: '   ' })).toBe(false);
    expect(layoutIsDirty(saved, { ...draft, name: 'Lobby' })).toBe(true);
    expect(layoutIsDirty(saved, { ...draft, description: 'Lunch' })).toBe(true);
    expect(layoutIsDirty(saved, withBand(draft, '20'))).toBe(true);
    expect(layoutIsDirty(saved, withPlaylist(draft, 1, CLOCK))).toBe(true);
    // The last zone removed into a gap: the others are as they were.
    const three = layout(5, { zones: CUSTOM_ZONES });
    expect(layoutIsDirty(three, { ...custom, zones: custom.zones.slice(0, 2) })).toBe(true);
  });

  it('compares boxes, not text, and is dirty while an edge or the band height does not read', () => {
    // Leaving the preset with the same boxes, or "085" for 85, saves nothing new.
    expect(layoutIsDirty(saved, { ...draft, bandPercent: null })).toBe(false);
    expect(layoutIsDirty(saved, withEdge(draft, 0, 'bottom', '085'))).toBe(false);
    expect(layoutIsDirty(saved, withEdge(draft, 0, 'bottom', '8a'))).toBe(true);
    expect(layoutIsDirty(saved, { ...draft, bandPercent: '60' })).toBe(true);
    expect(layoutIsDirty(saved, { ...draft, bandPercent: '' })).toBe(true);
  });

  it('sends the zones as boxes, or nothing while an edge does not read', () => {
    expect(draftInputZones(withBand(draft, '20'))).toEqual(
      bandZones(20, MAIN, BAND).map((zone) => ({ ...zone, name: null })),
    );
    expect(draftInputZones(custom)).toEqual(
      CUSTOM_ZONES.map(({ playlist, ...box }) => ({ playlistId: playlist.id, ...box })),
    );
    expect(draftInputZones(withEdge(custom, 2, 'top', ''))).toBeNull();
    expect(draftInputZones(withEdge(custom, 2, 'top', '100'))).toBeNull();
  });

  it('keeps the zones in step with the band height, and the last valid sizes while it does not read', () => {
    const twenty = withBand(draft, '20');
    expect(twenty.bandPercent).toBe('20');
    expect(twenty.zones).toEqual([
      { playlistId: MAIN, name: '', left: '0', top: '0', right: '100', bottom: '80' },
      { playlistId: BAND, name: '', left: '0', top: '80', right: '100', bottom: '100' },
    ]);
    const half = withBand(twenty, '12.5');
    expect(half.bandPercent).toBe('12.5');
    expect(half.zones).toBe(twenty.zones);
  });

  it('leaves the preset on an edge, and works it out again from the zones', () => {
    const moved = withEdge(draft, 1, 'top', '80');
    expect(moved.bandPercent).toBeNull();
    expect(moved.zones[1]?.top).toBe('80');
    expect(withPresetDerived(moved)).toBe(moved);
    expect(withPresetDerived(withEdge(moved, 0, 'bottom', '80')).bandPercent).toBe('20');
    // Equal boxes, or zones that are not the preset, give the same draft.
    expect(withPresetDerived(draft)).toBe(draft);
    expect(withPresetDerived(custom)).toBe(custom);
  });

  it('splits a zone in two, the second half last with no playlist', () => {
    const split = splitZone(draft, 0, 'columns', MIN);
    expect(split).toEqual({
      ...draft,
      bandPercent: null,
      zones: [
        { playlistId: MAIN, name: '', left: '0', top: '0', right: '50', bottom: '85' },
        draft.zones[1],
        { playlistId: '', name: '', left: '50', top: '0', right: '100', bottom: '85' },
      ],
    });
    expect(splitZone(draft, 1, 'rows', MIN)?.zones.slice(1)).toEqual([
      { playlistId: BAND, name: '', left: '0', top: '85', right: '100', bottom: '92.5' },
      { playlistId: '', name: '', left: '0', top: '92.5', right: '100', bottom: '100' },
    ]);
    // Under twice the least size, at four zones, or while an edge does not read.
    expect(splitZone(draft, 1, 'rows', { x: 100, y: 1000 })).toBeNull();
    const four = splitZone(custom, 2, 'columns', MIN);
    expect(four?.zones).toHaveLength(4);
    if (four === null) return;
    expect(splitZone(four, 0, 'columns', MIN)).toBeNull();
    expect(splitZone(withEdge(draft, 0, 'top', ''), 0, 'columns', MIN)).toBeNull();
  });

  it('says why an action of a zone cannot run', () => {
    const least = { min: MIN, by: { x: 'Lobby', y: 'LED wall' } };
    const noGap = { width: 'No gap on either side', height: 'No gap above or below' };
    const none = { columns: undefined, rows: undefined, other: undefined };
    expect(zoneActionHints(draft, 0, least)).toEqual({ ...none, ...noGap });
    expect(zoneActionHints(withEdge(draft, 0, 'right', '50'), 0, least)).toEqual({
      ...none,
      ...noGap,
      width: undefined,
    });
    const high = { ...least, min: { x: 100, y: 1000 } };
    expect(zoneActionHints(draft, 1, high).rows).toBe('Too small on LED wall');
    const wide = { ...least, min: { x: 6000, y: 100 } };
    expect(zoneActionHints(draft, 1, wide).columns).toBe('Too small on Lobby');
    const unread = 'Edges do not read';
    expect(zoneActionHints(withEdge(draft, 0, 'top', ''), 1, least)).toEqual({
      columns: unread,
      rows: unread,
      width: unread,
      height: unread,
      other: unread,
    });
    const four = splitZone(custom, 2, 'columns', MIN);
    expect(four).not.toBeNull();
    if (four !== null) expect(zoneActionHints(four, 0, least).columns).toBe('Up to 4 zones');
  });

  it('removes a zone into the zones beside it, but never below two', () => {
    expect(removeZone(custom, 2)?.zones).toEqual([
      { playlistId: MAIN, name: '', left: '0', top: '0', right: '50', bottom: '100' },
      { playlistId: BAND, name: '', left: '50', top: '0', right: '100', bottom: '100' },
    ]);
    // Merging the right zone into the main zone leaves the preset at 20 %.
    expect(removeZone(custom, 1)?.bandPercent).toBe('20');
    expect(removeZone(draft, 1)).toBeNull();
  });

  it('leaves a gap when another zone lies over the removed one, so no zone grows into it', () => {
    // Main zone, zone 2 and zone 3 side by side; zone 3's Left typed to where zone 2 starts.
    const columns = layoutDraftFromDto(
      layout(5, {
        zones: [
          zone(MAIN, 'Menu', { x: 0, y: 0, width: 5000, height: 10_000 }),
          zone(BAND, 'Specials ticker', { x: 5000, y: 0, width: 2500, height: 10_000 }),
          zone(CLOCK, 'Clock', { x: 7500, y: 0, width: 2500, height: 10_000 }),
        ],
      }),
    );
    const over = withEdge(columns, 2, 'left', '50');
    expect(removeZone(over, 1)?.zones).toEqual([over.zones[0], over.zones[2]]);
    expect(removeZone(over, 2)?.zones).toEqual([over.zones[0], over.zones[1]]);
  });

  it('gives the space away when the zones that overlap did so before', () => {
    // The main zone typed to 85.1 % over two bands that start at 85 %.
    const bands = layoutDraftFromDto(
      layout(5, {
        zones: [
          zone(MAIN, 'Menu', { x: 0, y: 0, width: 10_000, height: 8500 }),
          zone(BAND, 'Specials ticker', { x: 0, y: 8500, width: 5000, height: 1500 }),
          zone(CLOCK, 'Clock', { x: 5000, y: 8500, width: 5000, height: 1500 }),
        ],
      }),
    );
    const over = withEdge(bands, 0, 'bottom', '85.1');
    expect(removeZone(over, 2)?.zones).toEqual([
      over.zones[0],
      { playlistId: BAND, name: '', left: '0', top: '85', right: '100', bottom: '100' },
    ]);
  });

  it('makes a zone the main zone and keeps the others in order', () => {
    expect(mainFirst(custom, 2).zones.map((z) => z.playlistId)).toEqual([CLOCK, MAIN, BAND]);
    const bandFirst = mainFirst(draft, 1);
    expect(bandFirst.bandPercent).toBeNull();
    expect(bandFirst.zones).toEqual([draft.zones[1], draft.zones[0]]);
    expect(mainFirst(draft, 0)).toBe(draft);
  });

  it('fills a zone and rewrites only its own text, keeping the other zones as typed', () => {
    // The main zone's bottom typed as "070", which reads as 70: a gap down to the band.
    const gapped = withEdge(custom, 0, 'bottom', '070');
    expect(fillZone(gapped, 0, 'y')).toEqual({
      ...gapped,
      zones: [
        { playlistId: MAIN, name: '', left: '0', top: '0', right: '50', bottom: '80' },
        ...gapped.zones.slice(1),
      ],
    });
    const narrow = withEdge(gapped, 1, 'left', '60.00');
    expect(fillZone(narrow, 0, 'x')?.zones).toEqual([
      { playlistId: MAIN, name: '', left: '0', top: '0', right: '60', bottom: '70' },
      ...narrow.zones.slice(1),
    ]);
  });

  it('finds the preset again after a fill, and gives null when nothing would change or an edge does not read', () => {
    const gapped = withEdge(draft, 1, 'top', '90');
    expect(gapped.bandPercent).toBeNull();
    expect(fillZone(gapped, 1, 'y')).toEqual(draft);
    expect(fillZone(gapped, 1, 'x')).toBeNull();
    expect(fillZone(draft, 0, 'y')).toBeNull();
    expect(fillZone(withEdge(gapped, 0, 'left', ''), 1, 'y')).toBeNull();
  });

  it('swaps the places of two zones, each keeping its playlist, name, number and the edges as typed', () => {
    const typed = withEdge(withZoneName(custom, 0, 'Menu'), 2, 'top', '080');
    const [main, , clock] = typed.zones;
    expect(swapZones(typed, 0, 2)).toEqual({
      ...typed,
      zones: [
        { ...clock, playlistId: MAIN, name: 'Menu' },
        typed.zones[1],
        { ...main, playlistId: CLOCK, name: '' },
      ],
    });
  });

  it('leaves the preset with a swap and finds it again with the next', () => {
    const swapped = swapZones(draft, 1, 0);
    expect(swapped?.bandPercent).toBeNull();
    expect(swapped?.zones.map((z) => [z.playlistId, z.top, z.bottom])).toEqual([
      [MAIN, '85', '100'],
      [BAND, '0', '85'],
    ]);
    expect(swapped && swapZones(swapped, 0, 1)).toEqual(draft);
  });

  it('swaps nothing while an edge does not read, or with a zone that is not there', () => {
    expect(swapZones(withEdge(custom, 2, 'left', ''), 0, 1)).toBeNull();
    expect(swapZones(custom, 0, 3)).toBeNull();
  });

  it('restores the zones and the band height, never the name', () => {
    const edit = zoneEditOf(withBand(draft, '20'));
    expect(withZoneEdit({ ...draft, name: 'Lobby' }, edit)).toEqual({
      ...withBand(draft, '20'),
      name: 'Lobby',
    });
  });

  it('holds a zone’s name as typed, sends it trimmed or as null, and is dirty when it differs', () => {
    const named = layout(5, {
      zones: CUSTOM_ZONES.map((z, at) => (at === 1 ? { ...z, name: 'Specials' } : z)),
    });
    const held = layoutDraftFromDto(named);
    expect(held.zones.map((z) => z.name)).toEqual(['', 'Specials', '']);
    expect(draftInputZones(held)?.map((z) => z.name)).toEqual([null, 'Specials', null]);
    expect(layoutIsDirty(named, held)).toBe(false);
    expect(layoutIsDirty(named, withZoneName(held, 1, ' Specials '))).toBe(false);
    expect(layoutIsDirty(named, withZoneName(held, 1, ' '))).toBe(true);
    expect(draftInputZones(withZoneName(held, 1, ' '))?.[1]?.name).toBeNull();
    expect(draftInputZones(withZoneName(held, 0, ' Menu '))?.[0]?.name).toBe('Menu');
    // A name says nothing about the geometry: the preset stays.
    expect(withZoneName(draft, 1, 'Ticker').bandPercent).toBe('15');
  });

  it('keeps a name with its zone through every change of the zones', () => {
    const names = (d: LayoutDraft | null) => d?.zones.map((z) => z.name);
    const three = ['Menu', 'Specials', 'Time'].reduce(
      (d, name, at) => withZoneName(d, at, name),
      custom,
    );
    expect(names(mainFirst(three, 2))).toEqual(['Time', 'Menu', 'Specials']);
    expect(names(removeZone(three, 0))).toEqual(['Specials', 'Time']);
    // The second half of a split is a new zone, with no playlist and no name.
    expect(names(splitZone(three, 0, 'rows', MIN))).toEqual(['Menu', 'Specials', 'Time', '']);
    expect(names(fillZone(withEdge(three, 0, 'bottom', '70'), 0, 'y'))).toEqual(names(three));
    expect(names(withBand(withZoneName(draft, 1, 'Ticker'), '20'))).toEqual(['', 'Ticker']);
    expect(names(withZoneEdit(draft, zoneEditOf(withZoneName(draft, 0, 'Menu'))))).toEqual([
      'Menu',
      '',
    ]);
  });

  it('counts the zones whose playlist holds a video', () => {
    expect(
      videoZoneCount(custom.zones, [
        { id: MAIN, kinds: ['video'] },
        { id: BAND, kinds: ['image'] },
        { id: CLOCK, kinds: ['image', 'video'] },
      ]),
    ).toBe(2);
  });
});

describe('edgeOffer: the zones that touched an edge before it was typed', () => {
  const LANDSCAPE = { area: { width: 1920, height: 1080 }, min: MIN };
  const draftOf = (zones: LayoutDto['zones']) => layoutDraftFromDto(layout(1, { zones }));
  const offer = (zones: LayoutDto['zones'], index: number, side: Side, text: string) =>
    edgeOffer(zones, withEdge(draftOf(zones), index, side, text), index, side, LANDSCAPE);

  it('names one zone, several, and the main zone, in the editor’s own words', () => {
    const two = layout(1).zones;
    expect(offer(two, 0, 'bottom', '80')).toMatchObject({
      text: 'Move zone 2 with it',
      done: 'Zone 2 moved with the bottom edge of the main zone',
    });
    expect(offer(two, 1, 'top', '80')).toMatchObject({
      text: 'Move the main zone with it',
      done: 'The main zone moved with the top edge of zone 2',
    });
    expect(offer(CUSTOM_ZONES, 0, 'bottom', '75')?.text).toBe('Move zones 2 and 3 with it');
    expect(offer(CUSTOM_ZONES, 2, 'top', '75')).toMatchObject({
      text: 'Move the main zone and zone 2 with it',
      done: 'The main zone and zone 2 moved with the top edge of zone 3',
    });
  });

  it('gives the boxes with every edge at exactly the value typed', () => {
    expect(offer(CUSTOM_ZONES, 0, 'bottom', '72.92')?.boxes).toMatchObject([
      { x: 0, y: 0, width: 5000, height: 7292 },
      { x: 5000, y: 0, width: 5000, height: 7292 },
      { x: 0, y: 7292, width: 10_000, height: 2708 },
    ]);
  });

  it('is null while the edge does not read, has not moved, or cannot stop there', () => {
    for (const text of ['', '72.923', '72px', '80', '080', '100', '0']) {
      expect(offer(CUSTOM_ZONES, 0, 'bottom', text), text).toBeNull();
    }
    expect(offer(CUSTOM_ZONES, 0, 'left', '5')).toBeNull();
  });
});

describe('validateLayoutDraft', () => {
  const draft = layoutDraftFromDto(layout(5));
  const custom = layoutDraftFromDto(layout(5, { zones: CUSTOM_ZONES }));

  it('builds the whole layout from the preset at the typed height', () => {
    const result = validateLayoutDraft({
      ...withBand(draft, '20'),
      name: '  Menu board ',
      description: ' Lunch ',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Menu board',
        description: 'Lunch',
        zones: bandZones(20, MAIN, BAND).map((zone) => ({ ...zone, name: null })),
      },
    });
    if (result.ok) expect(LayoutInputSchema.parse(result.value)).toEqual(result.value);
  });

  it('sends a blank description as null, so saving clears it', () => {
    const result = validateLayoutDraft({ ...draft, description: '  ' });
    expect(result.ok && result.value.description).toBeNull();
  });

  it('keeps the geometry of a custom layout with the chosen playlists', () => {
    const result = validateLayoutDraft(withPlaylist(custom, 2, MAIN));
    expect(result.ok && result.value.zones).toEqual([
      { playlistId: MAIN, name: null, x: 0, y: 0, width: 5000, height: 8000 },
      { playlistId: BAND, name: null, x: 5000, y: 0, width: 5000, height: 8000 },
      { playlistId: MAIN, name: null, x: 0, y: 8000, width: 10_000, height: 2000 },
    ]);
  });

  it('refuses a missing name and a description that is too long', () => {
    const long = 'x'.repeat(ABSOLUTE.maxDescriptionLength + 1);
    const result = validateLayoutDraft({ ...draft, name: '  ', description: long });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.name).toBe('Enter a name.');
    expect(result.errors.description).toBe(descriptionProblem(long));
    expect(result.errors.zones.size).toBe(0);
  });

  it('refuses a band height that is not a whole number from 5 to 50', () => {
    for (const text of ['4', '51', '12.5', '']) {
      const result = validateLayoutDraft({ ...draft, bandPercent: text });
      expect(result.ok, text).toBe(false);
      if (!result.ok) expect(result.errors.bandPercent, text).toBe(BAND_PROBLEM);
    }
  });

  it('refuses a zone without a playlist', () => {
    const result = validateLayoutDraft(withPlaylist(draft, 1, ''));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect([...result.errors.zones]).toEqual([[1, { playlistId: 'Choose a playlist.' }]]);
    expect(result.errors.name).toBeUndefined();
  });

  it('puts an edge that does not read at that edge, with no band height message', () => {
    const result = validateLayoutDraft(withEdge(custom, 1, 'left', 'half'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.bandPercent).toBeUndefined();
    expect([...result.errors.zones]).toEqual([[1, { left: EDGE_PROBLEM }]]);
  });

  it('puts an inverted pair at Right and at Bottom', () => {
    const result = validateLayoutDraft(
      withEdge(withEdge(custom, 0, 'right', '0'), 0, 'bottom', '0'),
    );
    expect(!result.ok && [...result.errors.zones]).toEqual([
      [
        0,
        {
          right: 'The right edge must be to the right of the left edge.',
          bottom: 'The bottom edge must be below the top edge.',
        },
      ],
    ]);
  });

  it('puts a name or description the contract refuses at its field, not on the form line', () => {
    // nameProblem lets a text-direction character through; LayoutInputSchema does not.
    const result = validateLayoutDraft({ ...draft, name: 'Lobby\u202e' });
    if (result.ok) throw new Error('refusal expected');
    expect(result.errors.name).toBeDefined();
    expect(result.errors.form).toBeUndefined();
  });

  it('puts an overlap at the later zone’s edge that has least to move, naming the zone it overlaps', () => {
    // The main zone typed down over the band: the band's Top is in the way, not its Left.
    const over = validateLayoutDraft(withEdge(draft, 0, 'bottom', '90'));
    expect(!over.ok && [...over.errors.zones]).toEqual([[1, { top: 'Overlaps the main zone.' }]]);

    const main = { x: 3000, y: 3000, width: 4000, height: 4000 };
    for (const [side, box] of [
      ['left', { x: 6500, y: 3000, width: 3000, height: 4000 }],
      ['right', { x: 500, y: 3000, width: 3000, height: 4000 }],
      ['top', { x: 3000, y: 6500, width: 4000, height: 3000 }],
      ['bottom', { x: 3000, y: 500, width: 4000, height: 3000 }],
    ] as const) {
      const zones = [main, box].map((each) =>
        zoneDraftOf(each, { playlistId: MAIN, name: 'Named' }),
      );
      const result = validateLayoutDraft({ ...draft, bandPercent: null, zones });
      expect(!result.ok && [...result.errors.zones]).toEqual([
        [1, { [side]: 'Overlaps the main zone.' }],
      ]);
    }
  });

  it('puts an overlap at an edge that can clear it, not at one that would leave no zone', () => {
    // An L: the main zone is as tall as the screen, so the band under both can only start beside it.
    const zones = [
      { x: 0, y: 0, width: 6700, height: 10_000 },
      { x: 0, y: 8500, width: 10_000, height: 1500 },
    ].map((each) => zoneDraftOf(each, { playlistId: MAIN, name: '' }));
    const result = validateLayoutDraft({ ...draft, bandPercent: null, zones });
    expect(!result.ok && [...result.errors.zones]).toEqual([
      [1, { left: 'Overlaps the main zone.' }],
    ]);
  });

  it('routes what only the contract refuses through its paths', () => {
    const result = validateLayoutDraft(withPlaylist(draft, 0, 'not-a-playlist'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect([...result.errors.zones.keys()]).toEqual([0]);
    expect(result.errors.zones.get(0)?.playlistId).toEqual(expect.any(String));
    expect(result.errors.form).toBeUndefined();
  });
});

describe('edges in pixels', () => {
  it('turns a whole pixel into the edge the layout stores, and back into the pixel the player draws', () => {
    expect(edgeFromPixels('640', 1920)).toBe('33.33');
    expect(edgeInPixels('33.33', 1920)).toBe('640');
    expect(edgeFromPixels('0', 1920)).toBe('0');
    expect(edgeFromPixels(' 1920 ', 1920)).toBe('100');
    // An LED wall 96 px high: the band's top at 80 px.
    expect(edgeFromPixels('80', 96)).toBe('83.33');
    expect(edgeInPixels('83.33', 96)).toBe('80');
  });

  it('keeps a pixel text that is not a whole number on the side as text that never reads as per cent', () => {
    for (const text of ['', '12.5', '-1', '1921', 'ten']) {
      const edge = edgeFromPixels(text, 1920);
      expect(unitsFromPercentText(edge), text).toBeNull();
      expect(edgeInPixels(edge, 1920), text).toBe(text);
    }
    // A per cent that does not read is not shown as if it were pixels.
    expect(edgeInPixels('150', 1920)).toBe('150%');
    expect(edgeInPixels('', 1920)).toBe('');
  });

  it('words an edge that does not read in the unit of the fields, here and in the summary', () => {
    expect(edgeMessage(EDGE_PROBLEM, null)).toBe(EDGE_PROBLEM);
    expect(edgeMessage(EDGE_PROBLEM, 1080)).toBe('Enter a whole number from 0 to 1080.');
    expect(edgeMessage('Overlaps zone 2.', 1080)).toBe('Overlaps zone 2.');
    const draft = layoutDraftFromDto(layout(5));
    const errors = { zones: new Map([[0, { right: EDGE_PROBLEM, bottom: EDGE_PROBLEM }]]) };
    expect(
      layoutErrorEntries(errors, draft, { width: 1920, height: 1080 }).map((entry) => entry.text),
    ).toEqual([
      'Main zone, right edge: Enter a whole number from 0 to 1920.',
      'Main zone, bottom edge: Enter a whole number from 0 to 1080.',
    ]);
  });
});

describe('errors', () => {
  const draft = layoutDraftFromDto(layout(5));
  const server = (text: string) => `The server refused this value: ${text}`;

  it('puts the details of a refusal at their controls, the rest on the form', () => {
    const errors = layoutErrorsFromApi(
      [
        { path: 'name', message: 'too long' },
        { path: 'description', message: '' },
        { path: 'zones.1.playlistId', message: 'The playlist was not found.' },
        { path: 'zones.1.width', message: 'x + width must not exceed 10000' },
        { path: 'zones', message: 'too many' },
        { path: 'colour', message: 'unknown' },
      ],
      draft,
    );
    expect(errors.name).toBe(server('too long'));
    expect(errors.description).toBe('The server refused this value.');
    expect([...errors.zones]).toEqual([
      [
        1,
        {
          playlistId: server('The playlist was not found.'),
          right: server('x + width must not exceed 10000'),
        },
      ],
    ]);
    expect(errors.form).toBe(server('too many'));
  });

  it('routes each zone path to its field', () => {
    for (const [path, field] of [
      ['zones.1.x', 'left'],
      ['zones.1.height', 'bottom'],
      ['zones.1', 'left'],
      ['zones.1.playlistId', 'playlistId'],
      ['zones.1.name', 'name'],
    ] as const) {
      const errors = layoutErrorsFromApi([{ path, message: 'no' }], draft);
      expect([...errors.zones], path).toEqual([[1, { [field]: server('no') }]]);
    }
    expect(zoneFieldOfPath('zones.0.y', 2)).toEqual({ zone: 0, field: 'top' });
    expect(zoneFieldOfPath('zones.0.width', 2)).toEqual({ zone: 0, field: 'right' });
    for (const path of ['zones', 'zones.2', 'zones.1.colour', 'name', 'xzones.1']) {
      expect(zoneFieldOfPath(path, 2), path).toBeNull();
    }
  });

  it('keeps an overlap’s message at its field while the zones overlap, and drops it when they do not', () => {
    const over = withEdge(draft, 0, 'bottom', '90');
    const result = validateLayoutDraft(over);
    if (result.ok) throw new Error('refusal expected');
    // Now beside most of a narrower main zone: Left has least to move, but the message stays at Top.
    const narrow = withEdge(withEdge(over, 0, 'right', '4'), 1, 'right', '50');
    expect(recheckedGeometry(result.errors, narrow)).toBe(result.errors);
    const again = validateLayoutDraft(narrow);
    expect(!again.ok && [...again.errors.zones]).toEqual([
      [1, { left: 'Overlaps the main zone.' }],
    ]);
    // An edge that reads again is no longer owed a message, though the zones now overlap elsewhere.
    const unread = validateLayoutDraft(withEdge(over, 1, 'left', ''));
    if (unread.ok) throw new Error('refusal expected');
    expect(recheckedGeometry(unread.errors, over).zones.size).toBe(0);
    expect(recheckedGeometry(result.errors, withEdge(narrow, 1, 'top', '90')).zones.size).toBe(0);
  });

  it('puts a zone name the contract refuses at its field, kept through a geometry edit', () => {
    const tab = withZoneName(draft, 1, 'a\tb');
    const result = validateLayoutDraft(tab);
    if (result.ok) throw new Error('refusal expected');
    const message = 'zone name must not contain control characters';
    expect([...result.errors.zones]).toEqual([[1, { name: message }]]);
    expect(layoutErrorEntries(result.errors, tab)).toEqual([
      { id: 'zone-1-name', text: `Band, name: ${message}`, target: 'layout-zone-1-name' },
    ]);
    expect(recheckedGeometry(result.errors, withBand(tab, '20'))).toBe(result.errors);
  });

  it('sends a zone the draft does not have to the form', () => {
    expect(layoutErrorsFromApi([{ path: 'zones.3.playlistId', message: 'gone' }], draft)).toEqual({
      form: server('gone'),
      zones: new Map(),
    });
  });

  it('removes one message at a time', () => {
    const errors = {
      name: 'Enter a name.',
      bandPercent: BAND_PROBLEM,
      zones: new Map([[1, { playlistId: 'Choose a playlist.', left: EDGE_PROBLEM }]]),
    };
    expect(withoutLayoutError(errors, 'name')).toEqual({
      bandPercent: BAND_PROBLEM,
      zones: errors.zones,
    });
    const playlistGone = withoutLayoutError(errors, { zone: 1, field: 'playlistId' });
    expect([...playlistGone.zones]).toEqual([[1, { left: EDGE_PROBLEM }]]);
    expect(withoutLayoutError(playlistGone, { zone: 1, field: 'left' }).zones.size).toBe(0);
    expect(withoutLayoutError(errors, 'description')).toBe(errors);
    expect(withoutLayoutError(errors, { zone: 0, field: 'playlistId' })).toBe(errors);
    expect(withoutLayoutError(errors, { zone: 1, field: 'top' })).toBe(errors);
    expect(withoutLayoutError(NO_LAYOUT_ERRORS, 'bandPercent')).toBe(NO_LAYOUT_ERRORS);
  });

  it('drops the geometry messages an edit made untrue and keeps the rest', () => {
    // Zone 3 overlaps zone 2 until zone 2's Bottom moves up to where zone 3 starts.
    const overlapping: LayoutDraft = {
      ...draft,
      bandPercent: null,
      zones: [
        zoneDraftOf({ x: 0, y: 0, width: 5000, height: 10_000 }, { playlistId: MAIN, name: '' }),
        zoneDraftOf({ x: 5000, y: 0, width: 5000, height: 6000 }, { playlistId: '', name: '' }),
        zoneDraftOf(
          { x: 5000, y: 5000, width: 5000, height: 5000 },
          { playlistId: CLOCK, name: '' },
        ),
      ],
    };
    const result = validateLayoutDraft(overlapping);
    if (result.ok) throw new Error('refusal expected');
    expect(result.errors.zones.get(2)?.top).toBeDefined();
    expect(recheckedGeometry(result.errors, overlapping)).toBe(result.errors);
    const touching = withEdge(overlapping, 1, 'bottom', '50');
    expect([...recheckedGeometry(result.errors, touching).zones]).toEqual([
      [1, { playlistId: 'Choose a playlist.' }],
    ]);
    // It never adds a message.
    expect(recheckedGeometry(NO_LAYOUT_ERRORS, overlapping)).toBe(NO_LAYOUT_ERRORS);
  });

  it('drops the band height message once the band height reads or its field is gone', () => {
    const sixty = withBand(draft, '60');
    const result = validateLayoutDraft(sixty);
    if (result.ok) throw new Error('refusal expected');
    expect(result.errors.bandPercent).toBe(BAND_PROBLEM);
    expect(recheckedGeometry(result.errors, sixty)).toBe(result.errors);
    // A drag of the band's line to 20 %, and an edge typed.
    expect(recheckedGeometry(result.errors, withBand(sixty, '20'))).toEqual(NO_LAYOUT_ERRORS);
    expect(recheckedGeometry(result.errors, withEdge(sixty, 1, 'top', '80'))).toEqual(
      NO_LAYOUT_ERRORS,
    );
  });

  it('names a numbered zone without an article, and rewords a message that is still owed but for another reason', () => {
    const overlapping: LayoutDraft = {
      ...draft,
      bandPercent: null,
      zones: [
        zoneDraftOf({ x: 0, y: 0, width: 5000, height: 10_000 }, { playlistId: MAIN, name: '' }),
        zoneDraftOf({ x: 5000, y: 0, width: 5000, height: 6000 }, { playlistId: BAND, name: '' }),
        zoneDraftOf(
          { x: 5000, y: 5000, width: 5000, height: 5000 },
          { playlistId: CLOCK, name: '' },
        ),
      ],
    };
    const result = validateLayoutDraft(overlapping);
    if (result.ok) throw new Error('refusal expected');
    expect(result.errors.zones.get(2)?.top).toBe('Overlaps zone 2.');
    // Top is now unreadable: still wrong, but no longer an overlap.
    const unreadable = withEdge(overlapping, 2, 'top', '');
    expect(recheckedGeometry(result.errors, unreadable).zones.get(2)?.top).toBe(EDGE_PROBLEM);
  });

  it('lists the summary in the order of the form, each with its control', () => {
    const errors = {
      name: 'Enter a name.',
      description: 'Use at most 500 characters (now 501).',
      bandPercent: BAND_PROBLEM,
      form: 'The server refused this value: zone 2 overlaps zone 1',
      zones: new Map([
        [1, { right: 'The right edge must be to the right of the left edge.' }],
        [0, { playlistId: 'Choose a playlist.' }],
      ]),
    };
    expect(layoutErrorEntries(errors, draft)).toEqual([
      { id: 'name', text: 'Name: Enter a name.', target: 'layout-name' },
      {
        id: 'description',
        text: 'Description: Use at most 500 characters (now 501).',
        target: 'layout-description',
      },
      {
        id: 'zone-0-playlistId',
        text: 'Main zone: Choose a playlist.',
        target: 'layout-zone-0-playlist',
      },
      {
        id: 'zone-1-right',
        text: 'Band, right edge: The right edge must be to the right of the left edge.',
        target: 'layout-zone-1-right',
      },
      // The Band height field sits under the zones.
      {
        id: 'bandPercent',
        text: `Band height: ${BAND_PROBLEM}`,
        target: 'layout-band-percent',
      },
      {
        id: 'form',
        text: 'Layout: The server refused this value: zone 2 overlaps zone 1',
        target: null,
      },
    ]);
    const custom = layoutDraftFromDto(layout(5, { zones: CUSTOM_ZONES }));
    expect(
      layoutErrorEntries({ zones: new Map([[1, { playlistId: 'Choose a playlist.' }]]) }, custom),
    ).toEqual([
      {
        id: 'zone-1-playlistId',
        text: 'Zone 2: Choose a playlist.',
        target: 'layout-zone-1-playlist',
      },
    ]);
    expect(layoutErrorEntries(NO_LAYOUT_ERRORS, draft)).toEqual([]);
  });
});

describe('zone sizes', () => {
  const preset = bandZones(15, MAIN, BAND);
  const labels = ['Main zone', 'Band'];

  it('resolves the zones on a portrait screen', () => {
    expect(zoneSizes(shape(1080, 1920), preset)).toEqual([
      { rect: { x: 0, y: 0, width: 1080, height: 1632 }, tooSmall: false },
      { rect: { x: 0, y: 1632, width: 1080, height: 288 }, tooSmall: false },
    ]);
    expect(zoneSizeSentence(shape(1080, 1920), preset, labels)).toBe(
      'On 1080 × 1920: main zone 1080 × 1632 px, band 1080 × 288 px.',
    );
  });

  it('resolves the zones inside a content rectangle', () => {
    const led = shape(3840, 480, { x: 100, y: 40, width: 3600, height: 400 });
    expect(zoneSizes(led, preset)).toEqual([
      { rect: { x: 100, y: 40, width: 3600, height: 340 }, tooSmall: false },
      { rect: { x: 100, y: 380, width: 3600, height: 60 }, tooSmall: false },
    ]);
    expect(zoneSizeSentence(led, preset, labels)).toBe(
      'On 3840 × 480: main zone 3600 × 340 px, band 3600 × 60 px.',
    );
    // A content rectangle that does not fit is left out, as the canvas preview does.
    expect(zoneSizes({ ...led, contentRectOutOfBounds: true }, preset)[1]?.rect).toEqual({
      x: 0,
      y: 408,
      width: 3840,
      height: 72,
    });
  });

  it('marks a zone under 16 px', () => {
    expect(zoneSizes(shape(192, 96), bandZones(10, MAIN, BAND))).toEqual([
      { rect: { x: 0, y: 0, width: 192, height: 86 }, tooSmall: false },
      { rect: { x: 0, y: 86, width: 192, height: 10 }, tooSmall: true },
    ]);
    expect(zoneSizes(shape(192, 96), bandZones(20, MAIN, BAND))[1]?.tooSmall).toBe(false);
    // A column 10 px wide.
    const column = { x: 0, y: 0, width: 1000, height: 10_000 };
    expect(zoneSizes(shape(96, 192), [column])[0]?.tooSmall).toBe(true);
  });

  it('names an overlap and leaves out a zone whose edges do not read', () => {
    const [main] = preset;
    if (main === undefined) throw new Error('main zone expected');
    const corner = { x: 0, y: 0, width: 5000, height: 5000 };
    expect(
      zoneSizeSentence(shape(1920, 1080), [main, null, corner], ['Main zone', 'Zone 2', 'Zone 3']),
    ).toBe(
      'On 1920 × 1080: main zone 1920 × 918 px, zone 3 960 × 540 px. Zone 3 overlaps the main zone.',
    );
  });

  it('says that a part no zone covers stays black, once every zone reads', () => {
    const [main, band] = preset;
    if (main === undefined || band === undefined) throw new Error('two zones expected');
    const wide = shape(1920, 1080);
    expect(leavesGap(wide, preset)).toBe(false);
    const short = { ...main, height: 7000 };
    expect(leavesGap(wide, [short, band])).toBe(true);
    expect(zoneSizeSentence(wide, [short, band], ['Main zone', 'Zone 2'])).toBe(
      'On 1920 × 1080: main zone 1920 × 756 px, zone 2 1920 × 162 px. Part of the screen has no zone and stays black.',
    );
    // What two zones cover both counts once.
    expect(leavesGap(wide, [short, { ...band, y: 6000 }])).toBe(true);
    expect(leavesGap(wide, [short, { ...band, y: 6000, height: 4000 }])).toBe(false);
    // A zone that does not read may yet cover it.
    expect(leavesGap(wide, [short, null])).toBe(false);
    // A gap of 0.01 % is no pixel on this shape, and one on a wider screen.
    const hairline = [
      { ...main, width: 3333, height: 10_000 },
      { ...main, x: 3334, width: 6666, height: 10_000 },
    ];
    expect(leavesGap(wide, hairline)).toBe(false);
    expect(leavesGap(shape(7680, 1080), hairline)).toBe(true);
  });

  it('says one zone’s size in per cent and pixels', () => {
    const band = { x: 0, y: 8500, width: 10_000, height: 1500 };
    const [size] = zoneSizes(shape(1920, 1080), [band]);
    if (size === undefined) throw new Error('size expected');
    expect(zoneSizeLine(band, size, 'Landscape 1920 × 1080')).toBe(
      '100 × 15 % · 1920 × 162 px on Landscape 1920 × 1080.',
    );
    expect(zoneAnnouncement('Zone 2', { x: 5000, y: 0, width: 5000, height: 8500 })).toBe(
      'Zone 2: left 50 %, right 100 %, top 0 %, bottom 85 %.',
    );
  });

  it('says on both zones that they overlap, with the other’s name', () => {
    const draft: LayoutDraft = {
      ...layoutDraftFromDto(layout(5)),
      bandPercent: null,
      zones: [
        zoneDraftOf({ x: 0, y: 0, width: 10_000, height: 9000 }, { playlistId: MAIN, name: '' }),
        zoneDraftOf(
          { x: 0, y: 8500, width: 5000, height: 1500 },
          { playlistId: BAND, name: 'Opening hours ' },
        ),
        zoneDraftOf({ x: 5000, y: 9000, width: 5000, height: 1000 }, { playlistId: '', name: '' }),
      ],
    };
    expect(zoneOverlapLine(draft, 0)).toBe('Overlaps zone 2 · Opening hours.');
    expect(zoneOverlapLine(draft, 1)).toBe('Overlaps the main zone.');
    expect(zoneOverlapLine(draft, 2)).toBeNull();
    expect(zoneOverlapLine(withEdge(draft, 1, 'left', ''), 0)).toBeNull();
    expect(zoneOverlapLine(withEdge(draft, 1, 'left', ''), 1)).toBeNull();
  });

  it('takes the content area of each screen that uses the layout', () => {
    const screen = (
      name: string,
      contentRect: CanvasPreviewShape['contentRect'],
      layoutId: string | null,
    ) => ({
      name,
      canvas: { width: 1920, height: 1080 },
      contentRect,
      assignedLayout: assignedTo(layoutId),
    });
    expect(
      assignedAreas(
        [
          screen('Foyer', null, ID(5)),
          screen('Lobby', { x: 0, y: 0, width: 1366, height: 768 }, ID(5)),
          screen('Bar', { x: 1000, y: 0, width: 1366, height: 768 }, ID(5)),
          screen('Kitchen', null, ID(6)),
          screen('Store', null, null),
        ],
        ID(5),
      ),
    ).toEqual([
      { label: 'Foyer', area: { x: 0, y: 0, width: 1920, height: 1080 } },
      { label: 'Lobby', area: { x: 0, y: 0, width: 1366, height: 768 } },
      { label: 'Bar', area: { x: 0, y: 0, width: 1920, height: 1080 } },
    ]);
  });

  it('names each zone under 16 px on a screen that uses the layout, screen by screen', () => {
    const screen = (
      name: string,
      canvas: { width: number; height: number },
      contentRect: CanvasPreviewShape['contentRect'],
      layoutId: string | null,
    ) => ({
      name,
      canvas,
      contentRect,
      assignedLayout: assignedTo(layoutId),
    });
    const main = { x: 0, y: 0, width: 10_000, height: 8500 };
    const band = { x: 0, y: 8500, width: 10_000, height: 1500 };
    const led = { width: 192, height: 96 };
    const displays = [
      screen('Foyer', { width: 1920, height: 1080 }, null, ID(5)),
      screen('Kitchen', led, null, ID(6)),
      screen('Lobby', led, null, ID(5)),
      // Its content rectangle lies outside the canvas, so the whole canvas counts.
      screen('Bar', led, { x: 100, y: 0, width: 192, height: 96 }, ID(5)),
      screen('Store', led, null, null),
    ];
    expect(assignedScreenWarnings(displays, ID(5), [main, band], ['Main zone', 'Band'])).toEqual([
      { screen: 'Lobby · 192 × 96', label: 'Band', rect: { x: 0, y: 82, width: 192, height: 14 } },
      { screen: 'Bar · 192 × 96', label: 'Band', rect: { x: 0, y: 82, width: 192, height: 14 } },
    ]);
    // A zone whose edges do not read is left out.
    expect(assignedScreenWarnings(displays, ID(5), [main, null], ['Main zone', 'Zone 2'])).toEqual(
      [],
    );
    // A band of 16 px on 192 × 96 is large enough.
    const wider = { x: 0, y: 8300, width: 10_000, height: 1700 };
    expect(
      assignedScreenWarnings(
        displays,
        ID(5),
        [{ ...main, height: 8300 }, wider],
        ['Main zone', 'Band'],
      ),
    ).toEqual([]);
    expect(assignedScreenWarnings(displays, ID(7), [main, band], ['Main zone', 'Band'])).toEqual(
      [],
    );
  });

  it('opens the preview on the first screen that uses the layout, otherwise Landscape', () => {
    const using = (id: string, layoutId: string | null) => ({
      id,
      assignedLayout: assignedTo(layoutId),
    });
    const displays = [
      using(ID(1), null),
      using(ID(2), ID(6)),
      using(ID(3), ID(5)),
      using(ID(4), ID(5)),
    ];
    expect(defaultShapeValue(displays, ID(5))).toBe(ID(3));
    expect(defaultShapeValue(displays, ID(7))).toBe('landscape');
    expect(defaultShapeValue([], ID(5))).toBe('landscape');
  });
});

describe("a zone's words on the preview", () => {
  it('come in parts that can leave from the end, and read as one', () => {
    expect(zoneLabelParts('Zone 2', '', 'Menu')).toEqual(['Zone 2', ': Menu']);
    const named = zoneLabelParts('Zone 2', ' Ticker ', 'Menu');
    expect(named).toEqual(['Zone 2', ' · Ticker', ': Menu']);
    expect(named.join('')).toBe(`${zoneTitle('Zone 2', 'Ticker')}: Menu`);
  });
});

describe('the zones of a stored layout, as a picture draws them', () => {
  const pictures = (id: string) => ({
    id,
    kinds: ['image' as const],
    previewMediaIds: [ID(11)],
    previewFit: null,
  });

  it('are placed in the content rectangle, each with its name and its playlist', () => {
    const [main, band] = layout(5).zones;
    if (main === undefined || band === undefined) throw new Error('two zones expected');
    const playlists = [pictures(BAND), pictures(MAIN)];
    const zones = drawnZones(
      shape(1920, 1080, { x: 100, y: 40, width: 1000, height: 400 }),
      [main, { ...band, name: 'Offers' }],
      playlists,
    );
    expect(zones).toEqual([
      {
        rect: { x: 100, y: 40, width: 1000, height: 340 },
        words: ['Main zone', ': Menu'],
        playlist: playlists[1],
      },
      {
        rect: { x: 100, y: 380, width: 1000, height: 60 },
        words: ['Band', ' · Offers', ': Specials ticker'],
        playlist: playlists[0],
      },
    ]);
    expect(drawnZonesSentence(zones)).toBe('Main zone: Menu. Band · Offers: Specials ticker.');
  });

  it('are numbered where there is no band, and drawn without a playlist that is not listed', () => {
    const zones = drawnZones(shape(1920, 1080), CUSTOM_ZONES, [pictures(MAIN)]);
    expect(drawnZonesSentence(zones)).toBe(
      'Main zone: Menu. Zone 2: Specials ticker. Zone 3: Clock.',
    );
    expect(zones.map(({ playlist }) => playlist?.id)).toEqual([MAIN, undefined, undefined]);
  });
});

describe('the list', () => {
  it('gives the main zone and the number of zones in words, and the line of a picker', () => {
    expect(layoutSummaryParts(layout(5))).toEqual(['Main zone: Menu', '2 zones']);
    expect(layoutSummaryParts(layout(5, { zones: CUSTOM_ZONES }))).toEqual([
      'Main zone: Menu',
      '3 zones',
    ]);
    expect(layoutSummaryLabel(layout(5))).toBe('Main zone: Menu · Band 15%');
    expect(layoutSummaryLabel(layout(5, { zones: CUSTOM_ZONES }))).toBe(
      'Main zone: Menu · 3 zones',
    );
  });

  it('counts the schedules that show a layout, in words, and says nothing of none', () => {
    expect(usedBySchedulesLabel(0)).toBeNull();
    expect(usedBySchedulesLabel(1)).toBe('Used by 1 schedule');
    expect(usedBySchedulesLabel(2)).toBe('Used by 2 schedules');
  });

  it('says in the editor that the sizes on the screens of a schedule are not known here', () => {
    expect(layoutScheduleNote(0, 0)).toBeNull();
    expect(layoutScheduleNote(0, 1)).toBeNull();
    expect(layoutScheduleNote(1, 0)).toBe(
      'Used by 1 schedule. Its screens are not listed here; zone sizes on them are checked at the push.',
    );
    expect(layoutScheduleNote(3, 0)).toBe(
      'Used by 3 schedules. Their screens are not listed here; zone sizes on them are checked at the push.',
    );
  });

  it('says "also" of the schedules only beside a screen that has the layout assigned', () => {
    expect(layoutScheduleNote(1, 1)).toBe(
      'Also used by 1 schedule. Its screens are not listed here; zone sizes on them are checked at the push.',
    );
    expect(layoutScheduleNote(3, 2)).toBe(
      'Also used by 3 schedules. Their screens are not listed here; zone sizes on them are checked at the push.',
    );
  });

  it('searches the name, the description and every zone playlist', () => {
    const items = [
      layout(1, { name: 'Café board' }),
      layout(2, { name: 'Foyer', description: 'Lunch specials' }),
      layout(3, { name: 'Lobby', zones: CUSTOM_ZONES }),
    ];
    const names = (query: string) => filterLayoutList(items, query).map((item) => item.name);
    expect(names('')).toEqual(['Café board', 'Foyer', 'Lobby']);
    expect(names('lunch')).toEqual(['Foyer']);
    expect(names('clock')).toEqual(['Lobby']);
    expect(names('ticker')).toEqual(['Café board', 'Foyer', 'Lobby']);
  });

  it('sorts by name first, and by the number of zones', () => {
    const items = [
      layout(1, { name: 'b', zones: CUSTOM_ZONES }),
      layout(2, { name: 'c' }),
      layout(3, { name: 'a' }),
    ];
    const order = (sort: typeof DEFAULT_LAYOUT_SORT) =>
      sortRows(items, sort, LAYOUT_SORT_ACCESSORS).map((item) => item.name);
    expect(order(DEFAULT_LAYOUT_SORT)).toEqual(['a', 'b', 'c']);
    expect(order({ columnId: 'zones', direction: 'desc' })[0]).toBe('b');
    expect(order({ columnId: 'zones', direction: 'asc' })[2]).toBe('b');
  });
});

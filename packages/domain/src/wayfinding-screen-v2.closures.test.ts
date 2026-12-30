// The directory round what is closed (CMS-168; docs/wayfinding-kiosk-closures-design.md sections 6
// and 7). The times are worked out by hand in the header of wayfinding-closures.test-support.ts.
import type { WayfindingMapV2, WayfindingScreenView } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { closuresMap, DESK, GYM, landingMap, MIDDLE } from './wayfinding-closures.test-support.ts';
import { prepareWayfindingKioskV2 } from './wayfinding-kiosk.ts';
import { findWayfindingRouteV2, wayfindingWaysFromV2 } from './wayfinding-route-v2.ts';
import {
  prepareWayfindingScreenV2,
  WAYFINDING_SCREEN_EMERGENCY_MAX,
  type WayfindingHeardClosures,
  type WayfindingScreenSettingsV2,
} from './wayfinding-screen-v2.ts';
import { connectorV2, pathV2, placeV2 } from './wayfinding-v2.test-support.ts';

// The searches are counted; they are the real ones.
vi.mock('./wayfinding-route-v2.ts', { spy: true });

const FACING_EAST: WayfindingScreenSettingsV2 = {
  hereRef: 'kiosk',
  facingDegrees: 90,
  categories: [],
  code: null,
};

function viewOf(
  map: WayfindingMapV2,
  closed?: Partial<WayfindingHeardClosures>,
  hereRef = FACING_EAST.hereRef,
): WayfindingScreenView {
  const screen = prepareWayfindingScreenV2(
    map,
    { ...FACING_EAST, hereRef },
    closed && { paths: [], connectors: [], ...closed },
  );
  if (!screen.ok) throw new Error(screen.reason);
  return screen.view;
}

/** Each row: the place, the minutes on foot and without steps, and the arrow. */
const rows = (view: WayfindingScreenView) =>
  view.directory.map(({ ref, walkMinutes, stepFreeMinutes, arrowDegrees }) => [
    ref,
    walkMinutes,
    stepFreeMinutes,
    arrowDegrees,
  ]);

describe('the directory round what is closed', () => {
  it('gives the times and the arrows of the ways that are left', () => {
    expect(rows(viewOf(closuresMap(GYM)))).toEqual([
      ['gym', 2, 2, 180],
      ['office', 4, 8, 0],
      ['shop', 3, 6, 0],
    ]);
    // The hall closed: everyone goes north by 'long', which is to the left.
    expect(rows(viewOf(closuresMap(GYM), { paths: ['hall'] }))).toEqual([
      ['gym', 2, 2, 180],
      ['office', 7, 8, 270],
      ['shop', 6, 6, 270],
    ]);
  });

  it.each([
    ['there is no other', ['up', 'on']],
    ['it is quicker than the one left by steps', ['up']],
  ])('gives on foot the way without steps where %s', (_, paths) => {
    expect(rows(viewOf(landingMap()))).toEqual([['landing', 1, 1, 0]]);
    // North-east, along the ramp.
    expect(rows(viewOf(landingMap(), { paths }))).toEqual([['landing', 1, 1, 315]]);
  });
});

describe('the emergency places round what is closed', () => {
  const west = { paths: ['west'] };

  it('stand in the order of the time it takes now, those with no way last', () => {
    const map = closuresMap(MIDDLE, GYM, DESK);
    expect(rows(viewOf(map)).slice(0, 3)).toEqual([
      ['middle', 1, null, 0],
      ['gym', 2, 2, 180],
      ['desk', 3, 6, 0],
    ]);
    expect(rows(viewOf(map, west)).slice(0, 3)).toEqual([
      ['middle', 1, null, 0],
      ['desk', 3, 6, 0],
      ['gym', null, null, null],
    ]);
  });

  it('keep the nearest now and the nearest with nothing closed, however many there are', () => {
    const many = Array.from({ length: 8 }, (_, n) =>
      placeV2(`w-${String(n)}`, 'g', 'aed', `A ${String(9 - n)}`, [-10 - 10 * n, 2]),
    );
    const view = viewOf(closuresMap(...many, DESK), west);
    const emergency = view.directory.slice(0, WAYFINDING_SCREEN_EMERGENCY_MAX);
    // The Desk is the only one with a way. 'w-0' is the nearest of all, and the last by name.
    expect(emergency.map(({ ref }) => ref)).toEqual(['desk', 'w-0', 'w-7', 'w-6', 'w-5', 'w-4']);
    expect(view.emergencyNotListed).toBe(3);
    expect(view.directory.slice(WAYFINDING_SCREEN_EMERGENCY_MAX).map(({ ref }) => ref)).toEqual([
      'office',
      'shop',
    ]);
  });

  it('keep the one that can be reached without steps when more are nearer by steps', () => {
    const steps = [1, 2, 3, 4, 5, 6].map((n) =>
      placeV2(`hall-${String(n)}`, 'g', 'aed', `Hall ${String(n)}`, [60 + 8 * n, 2]),
    );
    const map = closuresMap(placeV2('west-aed', 'g', 'aed', 'West', [-12, 2]), ...steps, DESK);
    expect(rows(viewOf(map, west)).slice(0, 6)).toEqual([
      ['hall-1', 1, null, 0],
      ['hall-2', 1, null, 0],
      ['hall-3', 1, null, 0],
      ['hall-4', 1, null, 0],
      ['desk', 3, 6, 0],
      ['west-aed', null, null, null],
    ]);
  });

  it('leave out only the nearest first aid without steps when more lead than there are rows', () => {
    // Of both kinds: the nearest of all is west, the nearest now is on the steps of the hall, and
    // the nearest now without steps is by the shop. With the assembly point that is seven.
    const map = closuresMap(
      placeV2('west-aed', 'g', 'aed', 'West', [-12, 2]),
      MIDDLE,
      DESK,
      placeV2('west-aid', 'g', 'first_aid', 'West aid', [-24, 2]),
      placeV2('middle-aid', 'g', 'first_aid', 'Middle aid', [84, 2]),
      placeV2('desk-aid', 'g', 'first_aid', 'Desk aid', [210, 2]),
      placeV2('lawn', 'g', 'assembly_point', 'Lawn', [2, 100]),
      placeV2('oval', 'g', 'assembly_point', 'Oval', [2, 60]),
    );
    const view = viewOf(map, west);
    expect(view.directory.map(({ ref }) => ref)).toEqual([
      'oval', // 50 s
      'middle', // 60 s
      'middle-aid', // 70 s
      'desk', // 180 s
      'west-aed',
      'west-aid',
      'office',
      'shop',
    ]);
    expect(view.emergencyNotListed).toBe(2);
  });
});

describe('what closes nothing here', () => {
  // From the shop, more than one question asks for are nearer by the line than the one in the west,
  // and none of them can be reached: the search does not come to that one, and must not here.
  const island = Array.from({ length: 125 }, (_, n) =>
    placeV2(`i-${String(n)}`, 'g', 'aed', `Island ${String(n)}`, [302 + n / 4, 102]),
  );

  it.each([
    ['no lists', {}],
    ['empty lists', { paths: [], connectors: new Set<string>() }],
    ['references of another map', { paths: ['gone', 'lift'], connectors: ['hall'] }],
  ])('leaves everything as it is: %s', (_, closed) => {
    const map = closuresMap(...island, placeV2('west', 'g', 'aed', 'West', [-144, 2]));
    const view = viewOf(map, closed, 'shop');
    expect(view).toEqual(viewOf(map, undefined, 'shop'));
    expect(view.directory.map(({ ref }) => ref)).not.toContain('west');
  });

  it.each([
    ['a word', { paths: 'hall', connectors: [] }],
    ['a list of numbers', { paths: [], connectors: [7] }],
    ['no object', null],
    ['one list only', { connectors: ['lift'] }],
    ['a list on its own', ['hall']],
  ])('is not what is no list of references: %s', (_, closed) => {
    expect(
      prepareWayfindingScreenV2(
        closuresMap(),
        FACING_EAST,
        closed as unknown as WayfindingHeardClosures,
      ),
    ).toEqual({ ok: false, reason: 'failed' });
  });
});

describe('the work', () => {
  /** The map with a lift at the far end of the upper floor too, and many to help above the Shop. */
  const upstairs = (count: number) => {
    const map = closuresMap(
      ...Array.from({ length: count }, (_, n) =>
        placeV2(`up-${String(n)}`, 'l1', n % 2 === 0 ? 'aed' : 'first_aid', `Up ${String(n)}`, [
          217 + n / 4,
          2,
        ]),
      ),
    );
    // Round by the far lift: 'far' 200 m on the ground, then back along 'upper'.
    map.paths.features.push(
      pathV2(
        'g',
        [
          [216, 0],
          [216, -64],
          [288, -64],
          [288, 0],
        ],
        { ref: 'far' },
      ),
    );
    map.connectors.features.push(
      connectorV2('far-lift', 'lift', [
        ['g', [288, 0]],
        ['l1', [288, 0]],
      ]),
    );
    return map;
  };

  it.each([
    // To the first up there: 180 s, 200 m, the lift and 71 m back: 442 s; to the last, 392 s.
    ['the near ways up are closed', { connectors: ['lift', 'stairs'] }, 7],
    ['all are cut off', { connectors: ['lift', 'stairs', 'far-lift'] }, null],
  ])(
    'walks the network once for each profile, however many places there are: %s',
    (_, closed, first) => {
      const work = [6, 240].map((count) => {
        const made = prepareWayfindingKioskV2(upstairs(count), { ...FACING_EAST, idleSeconds: 60 });
        if (!made.ok) throw new Error(made.reason);
        const { kiosk } = made;
        const searches = vi.mocked(findWayfindingRouteV2).mockClear();
        const walks = vi.mocked(wayfindingWaysFromV2).mockClear();
        const round = kiosk.withClosures(kiosk.rest, { paths: [], ...closed });
        expect(round?.kiosk.screen.directory[0]?.walkMinutes).toBe(first);
        // The only searches: the way to each nearest place with nothing closed, on foot and without
        // steps, for the two kinds.
        return [walks.mock.calls.length, searches.mock.calls.length];
      });
      expect(work).toEqual([
        [2, 4],
        [2, 4],
      ]);
    },
  );

  it('is not begun before something is closed', () => {
    const walks = vi.mocked(wayfindingWaysFromV2).mockClear();
    const made = prepareWayfindingKioskV2(closuresMap(), { ...FACING_EAST, idleSeconds: 60 });
    if (!made.ok) throw new Error(made.reason);
    made.kiosk.withClosures(made.kiosk.rest, { paths: ['gone'], connectors: [] });
    expect(walks).not.toHaveBeenCalled();
  });
});

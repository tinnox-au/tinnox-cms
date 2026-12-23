// Emergency places on the screen and the kiosk (plan step 5.5, record 14.45): first in the
// directory and in the groups, in one order, and one touch to the nearest. The map is
// `twoLevelMap`, whose times are worked out by hand in its header.
import {
  WayfindingKioskViewSchema,
  type WayfindingKioskAction,
  type WayfindingKioskView,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { prepareWayfindingKioskV2, type WayfindingKiosk } from './wayfinding-kiosk.ts';
import { twoLevelMap } from './wayfinding-maps.test-support.ts';
import {
  prepareWayfindingScreenV2,
  WAYFINDING_SCREEN_DIRECTORY_MAX,
  type WayfindingScreenSettingsV2,
} from './wayfinding-screen-v2.ts';
import { placeV2 } from './wayfinding-v2.test-support.ts';

const SETTINGS: WayfindingScreenSettingsV2 = {
  hereRef: 'info',
  facingDegrees: 90,
  categories: [],
  code: null,
};
type Place = WayfindingMapV2['places']['features'][number];

// From Information (100, 20): "Atrium" 100 m of level and the stairs away, "Zone B" 75 s west.
const ATRIUM = placeV2('atrium', 'l1', 'aed', 'Atrium', [100, 20]);
const ZONE_B = placeV2('zone-b', 'g', 'aed', 'Zone B', [10, 20]);
// A category of its own, which is where a first aid room used to be listed.
const ROOM = placeV2('aid', 'g', 'first_aid', 'Aid room', [150, 22], { category: 'health' });
const OVAL = placeV2('oval', 'g', 'assembly_point', 'Oval', [380, 20]);
const ISLAND = placeV2('island', 'g', 'aed', 'Island', [25, 50]);

const withPlaces = (...places: Place[]): WayfindingMapV2 => {
  const map = twoLevelMap();
  map.places.features.push(...places);
  return map;
};

describe('the screen’s directory', () => {
  const listed = (map: WayfindingMapV2, more: Partial<WayfindingScreenSettingsV2> = {}) => {
    const screen = prepareWayfindingScreenV2(map, { ...SETTINGS, ...more });
    if (!screen.ok) throw new Error(screen.reason);
    return screen.view;
  };
  const refs = (...args: Parameters<typeof listed>) =>
    listed(...args).directory.map(({ ref }) => ref);

  it('begins with them, by kind and then by name, before every category', () => {
    expect(refs(withPlaces(OVAL, ROOM, ISLAND)).slice(0, 4)).toEqual([
      'island',
      'aid',
      'oval',
      'shoes',
    ]);
  });

  it('leads with the nearest defibrillator and the nearest first aid when there are more', () => {
    expect(refs(withPlaces(OVAL, ATRIUM, ZONE_B, ROOM, ISLAND)).slice(0, 5)).toEqual([
      'zone-b',
      'aid',
      'atrium',
      'island',
      'oval',
    ]);
  });

  it('lists them whatever categories the screen is set to', () => {
    expect(refs(withPlaces(ROOM), { categories: ['food'] })).toEqual(['aid', 'cafe', 'wc']);
  });

  it('never leaves one out for want of room', () => {
    const shops = Array.from({ length: WAYFINDING_SCREEN_DIRECTORY_MAX }, (_, n) =>
      placeV2(`s${String(n)}`, 'g', 'shop', `Shop ${String(n)}`, [n + 5, 20], {
        category: 'fashion',
      }),
    );
    const view = listed(withPlaces(...shops, OVAL));
    expect(view.directory[0]?.ref).toBe('oval');
    expect(view.directory).toHaveLength(WAYFINDING_SCREEN_DIRECTORY_MAX);
  });
});

describe('the kiosk', () => {
  const kioskOf = (map: WayfindingMapV2, more: Partial<WayfindingScreenSettingsV2> = {}) => {
    const made = prepareWayfindingKioskV2(map, { ...SETTINGS, idleSeconds: 60, ...more });
    if (!made.ok) throw new Error(made.reason);
    return made.kiosk;
  };
  const after = (kiosk: WayfindingKiosk, ...actions: WayfindingKioskAction[]) => {
    const view: WayfindingKioskView = kiosk.view(
      actions.reduce(
        (state, action) => kiosk.step(state, { kind: 'act', action, atMs: 0 }),
        kiosk.rest,
      ),
    );
    WayfindingKioskViewSchema.parse(view);
    return view;
  };
  const OPEN = { kind: 'open' } as const;
  const EMERGENCY = { kind: 'group', group: { by: 'emergency' } } as const;
  const keys = (text: string) =>
    Array.from(text, (key) => ({ kind: 'key', key }) as WayfindingKioskAction);
  const groups = (view: WayfindingKioskView) => {
    if (view.screen !== 'find' || view.list.of !== 'groups') throw new Error('no groups');
    return view.list;
  };

  it('has them as its first group, and in no other', () => {
    const kiosk = kioskOf(withPlaces(OVAL, ATRIUM, ZONE_B, ROOM));
    const { rows } = groups(after(kiosk, OPEN));
    expect(rows[0]).toEqual({ group: { by: 'emergency' }, count: 4, action: EMERGENCY });
    expect(rows.slice(1).map(({ group }) => ('kind' in group ? group.kind : ''))).not.toContain(
      'aed',
    );
    const health = after(kiosk, OPEN, {
      kind: 'group',
      group: { by: 'category', category: 'health' },
    });
    expect(health).toMatchObject({ list: { rows: [{ name: { map: 'Dentist' } }] } });
    const open = after(kiosk, OPEN, EMERGENCY);
    expect(open.screen === 'find' && open.list.of === 'places' && open.list.rows).toMatchObject([
      { name: { map: 'Atrium' } },
      { name: { map: 'Zone B' } },
      { name: { map: 'Aid room' } },
      { name: { map: 'Oval' } },
    ]);
  });

  it('keeps them when the screen is set to other categories', () => {
    const kiosk = kioskOf(withPlaces(ROOM), { categories: ['food'] });
    expect(groups(after(kiosk, OPEN)).rows[0]?.group).toEqual({ by: 'emergency' });
  });

  it('gives the way to the nearest of each kind with one touch', () => {
    const kiosk = kioskOf(withPlaces(ATRIUM, ZONE_B, ROOM, OVAL));
    const { nearest } = groups(after(kiosk, OPEN));
    expect(nearest).toEqual([
      { kind: 'aed', action: { kind: 'place', ref: 'zone-b' } },
      { kind: 'first_aid', action: { kind: 'place', ref: 'aid' } },
    ]);
    const route = after(kiosk, OPEN, { kind: 'place', ref: 'zone-b' });
    expect(route).toMatchObject({ screen: 'route', to: { ref: 'zone-b' }, route: { minutes: 1 } });
    // Only the nearest: the groups are not a list of places.
    expect(after(kiosk, OPEN, { kind: 'place', ref: 'atrium' }).screen).toBe('find');
  });

  it('says so when none can be reached, and offers no kind the map does not have', () => {
    const kiosk = kioskOf(withPlaces(ISLAND));
    expect(groups(after(kiosk, OPEN)).nearest).toEqual([{ kind: 'aed', action: null }]);
    expect(groups(after(kioskOf(withPlaces(OVAL)), OPEN)).nearest).toBeUndefined();
  });

  it('offers the nearest when nothing is asked for, not under "No place matches"', () => {
    const kiosk = kioskOf(withPlaces(ZONE_B));
    const none = groups(after(kiosk, OPEN, ...keys('QQQ')));
    expect([none.noMatch, none.nearest]).toEqual([true, undefined]);
    expect(groups(after(kiosk, OPEN, ...keys('QQQ'), { kind: 'place', ref: 'zone-b' }))).toEqual(
      none,
    );
  });

  it('sends nobody away from the one it stands at', () => {
    const kiosk = kioskOf(withPlaces(ATRIUM, ZONE_B), { hereRef: 'zone-b' });
    expect(groups(after(kiosk, OPEN)).nearest).toBeUndefined();
  });

  it('finds them by the words people use', () => {
    const kiosk = kioskOf(withPlaces(ATRIUM, ZONE_B));
    const found = after(kiosk, OPEN, ...keys('DEFIB'));
    expect(found).toMatchObject({
      list: { of: 'places', rows: [{ name: { map: 'Atrium' } }, { name: { map: 'Zone B' } }] },
    });
  });

  it('can reach every page of the groups, three rows a page', () => {
    const kiosk = kioskOf(withPlaces(ZONE_B, ROOM));
    const { rows, nearest = [] } = groups(after(kiosk, OPEN));
    const pages = Math.ceil((rows.length + nearest.length) / 3);
    const next = Array.from({ length: pages - 1 }, () => ({ kind: 'list_next' }) as const);
    expect(after(kiosk, OPEN, ...next)).toMatchObject({ listPage: { page: pages - 1 } });
  });
});

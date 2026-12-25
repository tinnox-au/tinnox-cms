// Emergency places on the screen and the kiosk (plan step 5.5, record 14.45): first in the
// directory, the nearest first, and in the groups, by kind; and one touch to the nearest. The map is
// `twoLevelMap`, whose times are worked out by hand in its header.
import {
  isWayfindingEmergencyKind,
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
  readyWayfindingScreen,
  WAYFINDING_SCREEN_DIRECTORY_MAX,
  WAYFINDING_SCREEN_EMERGENCY_MAX,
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
// From the Shoe Shop (316, 20): 84 m and up the steps, or 166 m on the flat.
const UP_STEPS = placeV2('up-steps', 'g', 'aed', 'Top of the steps', [400, 38]);
const FLAT = placeV2('flat', 'g', 'aed', 'Atrium wall', [150, 20]);
const CUT_OFF = placeV2('cut-off', 'g', 'aed', 'A first by name', [25, 50]);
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

  it('begins with them, the nearest first by the way there, before every category', () => {
    // On foot: 50 m, 90 m, 200 m and the stairs, 280 m. "Atrium" is straight over the screen.
    const { directory } = listed(withPlaces(OVAL, ATRIUM, ZONE_B, ROOM));
    expect(directory.slice(0, 5).map(({ ref, walkMinutes }) => [ref, walkMinutes])).toEqual([
      ['aid', 1],
      ['zone-b', 1],
      ['atrium', 3],
      ['oval', 4],
      ['shoes', 3],
    ]);
  });

  it('puts those with no way after those with one, by kind and then by name', () => {
    const cutOff = [
      placeV2('point', 'g', 'assembly_point', 'Lawn', [20, 50]),
      placeV2('nurse', 'g', 'first_aid', 'Nurse', [30, 50]),
    ];
    const { directory } = listed(withPlaces(...cutOff, OVAL, ISLAND, CUT_OFF, ROOM));
    expect(directory.slice(0, 6).map(({ ref, walkMinutes }) => [ref, walkMinutes])).toEqual([
      ['aid', 1],
      ['oval', 4],
      ['cut-off', null],
      ['island', null],
      ['nurse', null],
      ['point', null],
    ]);
  });

  it('lists as the first of its kind the one the phone and the kiosk call the nearest', () => {
    // Two pairs as far off by the way, one each side: the rule's own answer leads its pair.
    const twins = [
      placeV2('a-east', 'g', 'aed', 'A', [130, 20]),
      placeV2('b-west', 'g', 'aed', 'B', [70, 20]),
      placeV2('c-east', 'g', 'first_aid', 'C', [140, 20]),
      placeV2('d-west', 'g', 'first_aid', 'D', [60, 20]),
    ];
    for (const hereRef of ['info', 'cafe', 'shoes', 'steps', 'dentist', 'wc']) {
      const made = readyWayfindingScreen(withPlaces(...twins, ATRIUM), { ...SETTINGS, hereRef });
      if (!made.ok) throw new Error(made.reason);
      const { view, nearest } = made.ready;
      for (const { kind, ref } of nearest)
        expect(view.directory.find((row) => row.kind === kind)?.ref, `${kind} ${hereRef}`).toBe(
          ref,
        );
      expect(nearest).toHaveLength(2);
    }
  });

  it('lists them whatever categories the screen is set to', () => {
    expect(refs(withPlaces(ROOM), { categories: ['food'] })).toEqual(['aid', 'cafe', 'wc']);
  });

  it('lists the nearest few of a great many, counts the rest, and leaves room for the shops', () => {
    const many = Array.from({ length: 130 }, (_, n) =>
      placeV2(`aed-${String(n)}`, 'g', 'aed', `AED ${String(n)}`, [390 - 2 * n, 20]),
    );
    const view = listed(withPlaces(...many, OVAL, ROOM));
    const emergency = view.directory.filter(({ kind }) => isWayfindingEmergencyKind(kind));
    // They stand every 2 m from x 132 on, the last of them the nearest to Information at x 100.
    expect(emergency.map(({ ref }) => ref)).toEqual([
      'aed-129',
      'aed-128',
      'aed-127',
      'aed-126',
      'aid',
      'oval',
    ]);
    expect(view.emergencyNotListed).toBe(132 - WAYFINDING_SCREEN_EMERGENCY_MAX);
    expect(view.directory.map(({ ref }) => ref)).toContain('shoes');
    // They are counted once, in their own row.
    expect(view.directoryNotListed).toBe(0);
  });

  it('says nothing of others when all of them are listed', () => {
    expect(listed(withPlaces(OVAL, ROOM))).not.toHaveProperty('emergencyNotListed');
  });

  it('lists one that can be reached without steps, however many are nearer up them', () => {
    const upSteps = Array.from({ length: 12 }, (_, n) =>
      placeV2(`up-${String(n)}`, 'g', 'aed', `Up ${String(n)}`, [400, 39 - n]),
    );
    const view = listed(withPlaces(...upSteps, FLAT, CUT_OFF, OVAL), { hereRef: 'shoes' });
    const emergency = view.directory.slice(0, WAYFINDING_SCREEN_EMERGENCY_MAX);
    expect(emergency.map(({ ref }) => ref)).toEqual([
      'oval',
      'up-11',
      'up-10',
      'up-9',
      'up-8',
      'flat',
    ]);
    expect(emergency.at(-1)?.stepFreeMinutes).toBe(2);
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
  const LINK = 'https://map.example.test/#t=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';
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

  it('goes to the nearest without steps when the visitor avoids them, and says it is another', () => {
    const kiosk = kioskOf(withPlaces(UP_STEPS, FLAT), { hereRef: 'shoes', code: LINK });
    const to = { kind: 'place', ref: 'up-steps' } as const;
    const avoid = (on: boolean) => ({ kind: 'avoid_steps', on }) as const;
    expect(groups(after(kiosk, OPEN)).nearest).toEqual([{ kind: 'aed', action: to }]);
    expect(after(kiosk, OPEN, to)).toMatchObject({
      to: { ref: 'up-steps' },
      avoidSteps: { on: false, action: avoid(true), other: true },
    });
    const without = after(kiosk, OPEN, to, avoid(true));
    expect(without).toMatchObject({
      to: { ref: 'flat', name: { map: 'Atrium wall' } },
      route: { minutes: 2 },
      avoidSteps: { on: true, action: avoid(false), other: true },
      code: `${LINK}&from=shoes&to=flat&step-free=1`,
    });
    // And back again.
    expect(after(kiosk, OPEN, to, avoid(true), avoid(false))).toMatchObject({
      to: { ref: 'up-steps' },
      avoidSteps: { on: false },
    });
  });

  it('keeps to a place the visitor chose by its name, steps or none', () => {
    const kiosk = kioskOf(withPlaces(UP_STEPS, FLAT), { hereRef: 'shoes' });
    const chosen = after(kiosk, OPEN, EMERGENCY, { kind: 'place', ref: 'up-steps' });
    expect(chosen).toMatchObject({ avoidSteps: { on: false, action: null } });
    expect(chosen).not.toHaveProperty('avoidSteps.other');
  });

  it('says nothing of another when the nearest is the same without steps', () => {
    const kiosk = kioskOf(withPlaces(FLAT));
    const chosen = after(kiosk, OPEN, { kind: 'place', ref: 'flat' });
    expect(chosen).not.toHaveProperty('avoidSteps.other');
  });

  it('is not sure that there is none when it could not ask for them all', () => {
    const cutOff = Array.from({ length: 121 }, (_, n) =>
      placeV2(`i-${String(n)}`, 'g', 'aed', `Island ${String(n)}`, [21 + n / 10, 50]),
    );
    expect(groups(after(kioskOf(withPlaces(...cutOff)), OPEN)).nearest).toEqual([
      { kind: 'aed', action: null, unsure: true },
    ]);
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
    // One sentence of the drawing's own may be among the rows, and past that there is no page.
    const last = Math.ceil((rows.length + nearest.length + 1) / 3) - 1;
    const past = Array.from({ length: pages + 5 }, () => ({ kind: 'list_next' }) as const);
    expect(after(kiosk, OPEN, ...past)).toMatchObject({ listPage: { page: last, next: null } });
  });
});

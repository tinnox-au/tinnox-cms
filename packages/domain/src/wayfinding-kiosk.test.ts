import type {
  WayfindingKioskAction,
  WayfindingKioskFindView,
  WayfindingKioskPart,
  WayfindingKioskRouteView,
  WayfindingKioskView,
} from '@tinnox/contracts';
import { WAYFINDING_KIOSK_MAX_TYPED, WayfindingKioskViewSchema } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeWayfindingRouteV2 } from './wayfinding-directions-v2.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import {
  prepareWayfindingKioskV2,
  WAYFINDING_KIOSK_CAP_MS,
  wayfindingRouteAddress,
  type WayfindingKiosk,
  type WayfindingKioskSettingsV2,
  type WayfindingKioskState,
} from './wayfinding-kiosk.ts';
import { twoLevelMap } from './wayfinding-maps.test-support.ts';
import {
  prepareWayfindingScreenV2,
  readyWayfindingScreen,
  wayfindingScreenRoute,
} from './wayfinding-screen-v2.ts';
import { placeV2 } from './wayfinding-v2.test-support.ts';

// Seam S1 of docs/wayfinding-kiosk-design.md 11.4: every row of its tables 3.1 and 3.2, by the
// engine's interface. The map is `twoLevelMap`, whose times are worked out by hand in its header.

const LINK = `https://maps.example.com/#t=${'A'.repeat(43)}`;
const SETTINGS: WayfindingKioskSettingsV2 = {
  hereRef: 'info',
  facingDegrees: 90,
  categories: [],
  code: null,
  idleSeconds: 60,
};

function kioskOf(
  settings: Partial<WayfindingKioskSettingsV2> = {},
  document: unknown = twoLevelMap(),
): WayfindingKiosk {
  const result = prepareWayfindingKioskV2(document, { ...SETTINGS, ...settings });
  if (!result.ok) throw new Error(`expected a kiosk, got ${result.reason}`);
  return result.kiosk;
}

/** A visitor at a kiosk: what they touch, at a time the test sets. */
function visitor(kiosk: WayfindingKiosk = kioskOf()) {
  let state: WayfindingKioskState = kiosk.rest;
  const self = {
    atMs: 1_000_000,
    get state() {
      return state;
    },
    get view(): WayfindingKioskView {
      const view = kiosk.view(state);
      WayfindingKioskViewSchema.parse(view);
      return view;
    },
    act(...actions: WayfindingKioskAction[]) {
      for (const action of actions) {
        state = kiosk.step(state, { kind: 'act', action, atMs: self.atMs });
      }
      return self;
    },
    type(text: string) {
      for (const key of text) self.act({ kind: 'key', key } as WayfindingKioskAction);
      return self;
    },
    touch() {
      state = kiosk.step(state, { kind: 'touch', atMs: self.atMs });
      return self;
    },
    /** Seconds going by, with the driver's tick at each. */
    wait(seconds: number) {
      for (let n = 0; n < seconds; n += 1) {
        self.atMs += 1000;
        state = kiosk.step(state, { kind: 'tick', atMs: self.atMs });
      }
      return self;
    },
    end() {
      state = kiosk.step(state, { kind: 'end' });
      return self;
    },
    get find(): WayfindingKioskFindView {
      const view = self.view;
      if (view.screen !== 'find') throw new Error(`expected Find, got ${view.screen}`);
      return view;
    },
    get route(): WayfindingKioskRouteView {
      const view = self.view;
      if (view.screen !== 'route') throw new Error(`expected Route, got ${view.screen}`);
      return view;
    },
    /** The names of the places listed, or the groups' ids and counts. */
    get listed(): readonly string[] {
      const { list } = self.find;
      return list.of === 'places'
        ? list.rows.map((row) => row.name.map)
        : list.rows.map(
            ({ group, count }) =>
              `${group.by === 'category' ? group.category : group.by === 'kind' ? group.kind : group.by} ${String(count)}`,
          );
    },
  };
  return self;
}

const OPEN = { kind: 'open' } as const;
const DONE = { kind: 'done' } as const;
const STAY = { kind: 'stay' } as const;
const BACK = { kind: 'back' } as const;
const place = (ref: string) => ({ kind: 'place', ref }) as const;
const category = (name: 'fashion' | 'food' | 'home' | 'health') =>
  ({ kind: 'group', group: { by: 'category', category: name } }) as const;
const said = (steps: readonly (readonly WayfindingKioskPart[])[]) =>
  steps.map((parts) => parts.map((part) => ('own' in part ? part.own : part.map)).join(''));

/** A visitor who has typed the place's name and touched its row. */
const goingTo = (ref: string, letters: string, kiosk?: WayfindingKiosk) =>
  visitor(kiosk).act(OPEN).type(letters).act(place(ref));

describe('rest', () => {
  it('is the resting view of phase 3 and a touch that opens Find', () => {
    const screen = prepareWayfindingScreenV2(twoLevelMap(), { ...SETTINGS, code: LINK });
    const view = visitor(kioskOf({ code: LINK })).view;
    expect(view).toEqual({
      screen: 'rest',
      map: screen.ok ? screen.view : null,
      open: { kind: 'open' },
    });
  });

  it('is left by "open" and by nothing else', () => {
    const at = visitor();
    at.type('A').act(DONE, STAY, BACK, place('shoes'), category('food'), { kind: 'list_next' });
    at.touch().wait(700).end();
    expect(at.view.screen).toBe('rest');
    expect(at.act(OPEN).view.screen).toBe('find');
  });

  it('gives a map that cannot be shown its reason, as the screen does', () => {
    expect(prepareWayfindingKioskV2(null, SETTINGS)).toEqual(
      prepareWayfindingScreenV2(null, SETTINGS),
    );
    expect(prepareWayfindingKioskV2(twoLevelMap(), { ...SETTINGS, hereRef: 'gone' })).toEqual(
      prepareWayfindingScreenV2(twoLevelMap(), { ...SETTINGS, hereRef: 'gone' }),
    );
  });
});

describe('Find', () => {
  it('begins with no letters, no group, page 0 and the groups in the directory’s order', () => {
    const at = visitor().act(OPEN);
    expect(at.find).toMatchObject({
      typed: '',
      full: false,
      delete: null,
      clear: null,
      allGroups: null,
      listPage: { page: 0, previous: null },
      warning: null,
    });
    expect(at.find.list).toMatchObject({ of: 'groups', noMatch: false });
    // The kiosk's own place, the only "information", is not among them.
    expect(at.listed).toEqual([
      'fashion 1',
      'food 1',
      'health 1',
      'services 1',
      'home 1',
      'toilet 1',
    ]);
  });

  it('offers only the categories the item shows, and finds the others by typing', () => {
    const at = visitor(kioskOf({ categories: ['food'] })).act(OPEN);
    expect(at.listed).toEqual(['food 1', 'toilet 1']);
    expect(at.act(category('fashion')).find.list.of).toBe('groups');
    expect(at.type('SHOE').listed).toEqual(['Shoe Shop']);
  });

  it('adds a letter, takes one off, and clears from five letters', () => {
    const at = visitor().act(OPEN).type('SHO');
    expect(at.find).toMatchObject({ typed: 'SHO', delete: { kind: 'delete' }, clear: null });
    expect(at.listed).toEqual(['Shoe Shop', 'Step Shop']);
    expect(at.act({ kind: 'clear' }).find.typed).toBe('SHO');
    expect(at.act({ kind: 'delete' }).find.typed).toBe('SH');
    at.type('OE ');
    expect(at.find).toMatchObject({ typed: 'SHOE ', clear: { kind: 'clear' } });
    expect(at.listed).toEqual(['Shoe Shop']);
    at.act({ kind: 'clear' });
    expect(at.find).toMatchObject({ typed: '', delete: null, clear: null });
    expect(at.find.list.of).toBe('groups');
    expect(at.act({ kind: 'delete' }).find.typed).toBe('');
  });

  it('takes 24 characters and no more', () => {
    const at = visitor()
      .act(OPEN)
      .type('A'.repeat(WAYFINDING_KIOSK_MAX_TYPED - 1));
    expect(at.find.full).toBe(false);
    expect(at.find.keys.flat().every(({ key, action }) => action?.key === key)).toBe(true);
    at.type('BC');
    expect(at.find.typed).toBe('A'.repeat(23) + 'B');
    expect(at.find.full).toBe(true);
    expect(at.find.keys.flat().every(({ action }) => action === null)).toBe(true);
    expect(at.act({ kind: 'delete' }).find.full).toBe(false);
  });

  it('takes a character only from one of its own 37 keys, whatever an action says', () => {
    const at = visitor().act(OPEN).type('A');
    for (const key of ['<', 'a', 'é', 'AB', 'x'.repeat(40), '', 7, null]) {
      at.act({ kind: 'key', key } as unknown as WayfindingKioskAction);
    }
    expect(at.find.typed).toBe('A');
    expect(at.act({ kind: 'key', key: ' ' }, { kind: 'key', key: '7' }).find.typed).toBe('A 7');
  });

  it('is not changed, and not ended, by an action that is none of the closed list', () => {
    const kiosk = kioskOf();
    const faults: number[] = [];
    const foreign = [
      { kind: 'avoid_steps', on: 'yes' },
      { kind: 'group', group: null },
      { kind: 'group', group: { by: 'category' } },
      { kind: 'place', ref: { toString: () => 'cafe' } },
      { kind: 'level', ref: 7 },
      { kind: 'open', more: true },
      { kind: 'reset' },
      {},
      null,
      'done',
    ];
    const through = (state: WayfindingKioskState): void => {
      for (const action of foreign) {
        const event = {
          kind: 'act',
          action: action as WayfindingKioskAction,
          atMs: 1_000_500,
        } as const;
        expect(
          kiosk.step(state, event, () => faults.push(1)),
          JSON.stringify(action),
        ).toBe(state);
      }
    };
    through(kiosk.rest);
    const find = visitor(kiosk).act(OPEN).type('CA');
    through(find.state);
    through(find.act({ kind: 'place', ref: 'cafe' }).state);
    expect(find.view.screen).toBe('route');
    expect(faults).toEqual([]);
    // "Done" clears in whatever shape it comes.
    const done = { kind: 'done', more: true } as unknown as WayfindingKioskAction;
    expect(kiosk.step(find.state, { kind: 'act', action: done, atMs: 1_000_500 })).toBe(kiosk.rest);
  });

  it('says when nothing matches, and shows the groups; spaces alone match nothing', () => {
    const at = visitor().act(OPEN).type('ZZ');
    expect(at.find.list).toMatchObject({ of: 'groups', noMatch: true });
    expect(at.listed).toHaveLength(6);
    expect(visitor().act(OPEN).type('  ').find.list).toMatchObject({ noMatch: false });
  });

  it.each([
    ['codes', { code: 'W1' }, { code: 'E2' }],
    ['categories', { category: 'food' }, { category: 'health' }],
  ] as const)('tells toilets apart even with different %s the kiosk omits', (_, west, east) => {
    const map = twoLevelMap();
    map.places.features.push(
      placeV2('west', 'l1', 'toilet', 'Toilets', [30, 21], west),
      placeV2('east', 'l1', 'toilet', 'Toilets', [235, 21], east),
      placeV2('beans', 'l1', 'cafe', 'Bean Theory', [32, 21]),
    );
    const at = visitor(kioskOf({}, map)).act(OPEN).type('TOILETS');
    const name = { map: 'Toilets' };
    const level = { map: 'Level 1' };
    expect(at.find.list).toStrictEqual({
      of: 'places',
      group: null,
      more: false,
      rows: [
        { name, level, landmark: { map: 'Dentist' }, action: place('east') },
        { name, level: { map: 'Ground' }, action: place('wc') },
        { name, level, landmark: { map: 'Bean Theory' }, action: place('west') },
      ],
    });
    expect(at.act(place('west')).route.to).toStrictEqual({
      ref: 'west',
      name,
      level,
      levelRef: 'l1',
    });
    expect(at.act(DONE, OPEN).type('BEAN').listed).toEqual(['Bean Theory']);
  });

  it('counts the kiosk’s own place for landmark names but never as a second listed row', () => {
    const map = twoLevelMap();
    // The other desk shares its name with the start. It is closer to the toilets than the café.
    map.places.features.push(
      placeV2('desk', 'g', 'information', 'Information desk', [31, 21]),
      placeV2('other', 'g', 'toilet', 'Toilets', [32, 21]),
    );
    const at = visitor(kioskOf({}, map)).act(OPEN).type('INFO');
    expect(at.find.list).toStrictEqual({
      of: 'places',
      group: null,
      more: false,
      rows: [
        { name: { map: 'Information desk' }, level: { map: 'Ground' }, action: place('desk') },
      ],
    });
    expect(at.act(DONE, OPEN).type('TOILETS').find.list).toMatchObject({
      rows: [{ action: place('other'), landmark: { map: 'Corner Café' } }, { action: place('wc') }],
    });
  });

  it('keeps the original list exactly when names are unique on each level', () => {
    expect(visitor().act(OPEN).type('TOILETS').find.list).toStrictEqual({
      of: 'places',
      group: null,
      more: false,
      rows: [{ name: { map: 'Toilets' }, level: { map: 'Ground' }, action: place('wc') }],
    });
  });

  it('lists at most 30 matches and says that there are more', () => {
    const map = twoLevelMap();
    for (let n = 0; n < 31; n += 1) {
      map.places.features.push(
        placeV2(`stall${String(n)}`, 'g', 'shop', `Stall ${String(n)}`, [110 + n * 2, 21]),
      );
    }
    const at = visitor(kioskOf({}, map)).act(OPEN).type('STALL');
    expect(at.find.list).toMatchObject({ of: 'places', more: true });
    expect(at.listed).toHaveLength(30);
    // The group lists them all.
    at.act({ kind: 'clear' }).act({ kind: 'group', group: { by: 'kind', kind: 'shop' } });
    expect(at.find.list).toMatchObject({ of: 'places', more: false });
    expect(at.listed).toHaveLength(31);
  });

  it('lists a group’s places with their level; typing leaves the group for every place', () => {
    const at = visitor().act(OPEN).type('D').act(category('health'));
    // "D" matches the Dentist, so the places are listed and no group is offered.
    expect(at.find.typed).toBe('D');
    at.act({ kind: 'delete' }).act(category('health'));
    expect(at.find).toMatchObject({ typed: '', allGroups: { kind: 'all_groups' } });
    expect(at.find.list).toEqual({
      of: 'places',
      group: { by: 'category', category: 'health' },
      more: false,
      rows: [{ name: { map: 'Dentist' }, level: { map: 'Level 1' }, action: place('dentist') }],
    });
    expect(at.type('C').listed).toEqual(['Corner Café', 'Locked Room']);
    expect(at.find.allGroups).toBeNull();
    at.act({ kind: 'delete' }).act(category('health')).act({ kind: 'all_groups' });
    expect(at.find).toMatchObject({ typed: '', allGroups: null, list: { of: 'groups' } });
  });

  it('pages a list, and begins again at its first page when the list changes', () => {
    const at = visitor().act(OPEN);
    expect(at.act({ kind: 'list_previous' }).find.listPage.page).toBe(0);
    // Six groups, and a row for the drawing's own sentence: three pages of three.
    expect(at.listed).toHaveLength(6);
    at.act({ kind: 'list_next' }, { kind: 'list_next' });
    expect(at.find.listPage).toEqual({ page: 2, next: null, previous: { kind: 'list_previous' } });
    expect(at.act({ kind: 'list_next' }).find.listPage.page).toBe(2);
    expect(at.act({ kind: 'list_previous' }).find.listPage.page).toBe(1);
    at.act({ kind: 'list_next' }).type('S');
    expect(at.find.listPage.page).toBe(0);
  });

  it('opens only a place that is listed', () => {
    const at = visitor().act(OPEN);
    expect(at.act(place('shoes')).view.screen).toBe('find');
    expect(at.type('SHOE').act(place('cafe'), place('info'), place('gone')).view.screen).toBe(
      'find',
    );
    expect(at.act(place('shoes')).view.screen).toBe('route');
  });

  it('offers every named place but the kiosk’s own and other kiosks', () => {
    const map = twoLevelMap();
    map.places.features.push(placeV2('kiosk2', 'g', 'kiosk', 'Second kiosk', [120, 21]));
    const at = visitor(kioskOf({}, map)).act(OPEN);
    expect(at.type('KIOSK').find.list).toMatchObject({ noMatch: true });
    expect(at.act({ kind: 'clear' }).type('INFORMATION').find.list).toMatchObject({
      noMatch: true,
    });
  });
});

describe('Route', () => {
  it('shows the way on foot: time, distance, levels, steps and the code', () => {
    const at = goingTo('dentist', 'DENT', kioskOf({ code: LINK }));
    // 100 m east, the stairs, 36 m: 128.3 s.
    expect(at.route).toMatchObject({
      to: { ref: 'dentist', name: { map: 'Dentist' }, level: { map: 'Level 1' }, levelRef: 'l1' },
      route: {
        minutes: 2,
        levels: [
          { ref: 'g', name: { map: 'Ground' }, shortName: { map: 'G' }, showing: true },
          { ref: 'l1', name: { map: 'Level 1' }, shortName: { map: 'L1' }, showing: false },
        ],
        stepsPage: { page: 0, previous: null },
      },
      avoidSteps: {
        on: false,
        action: { kind: 'avoid_steps', on: true },
        times: { walkMinutes: 2, stepFreeMinutes: 5 },
      },
      code: `${LINK}&from=info&to=dentist`,
      warning: null,
    });
    expect(at.route.route?.metres).toBeGreaterThan(130);
    expect(at.route.route?.metres).toBeLessThan(145);
    expect(said(at.route.route?.steps ?? []).join(' ')).toMatch(/stairs/i);
  });

  it('is what the route finder and the directions give, from and to every place, both ways', () => {
    const refs = twoLevelMap().places.features.map(({ properties }) => properties.ref);
    const seen = { routes: 0, none: 0, crossing: 0 };
    for (const hereRef of refs) {
      const settings = { ...SETTINGS, hereRef };
      const made = readyWayfindingScreen(twoLevelMap(), settings);
      if (!made.ok) throw new Error(made.reason);
      const { graph, frame, map } = made.ready;
      const kiosk = kioskOf(settings);
      for (const { properties: to } of map.places.features) {
        if (to.ref === hereRef) continue;
        for (const kind of ['walk', 'step_free'] as const) {
          const found = findWayfindingRouteV2(graph, {
            from: { kind: 'place', ref: hereRef },
            to: { kind: 'place', ref: to.ref },
            profile: { kind },
          });
          const letters = to.name.toUpperCase().replace('É', 'E');
          const at = goingTo(to.ref, letters, kiosk);
          const what = `${hereRef} to ${to.ref}, ${kind}`;
          if (kind === 'step_free') at.act({ kind: 'avoid_steps', on: true });
          if (found.kind !== 'route') {
            seen.none += 1;
            // Avoiding steps is then not taken, and on foot there is nothing to show.
            if (kind === 'walk') expect(at.route.route, what).toBeNull();
            else expect(at.route.avoidSteps?.on ?? false, what).toBe(false);
            continue;
          }
          seen.routes += 1;
          const { route } = at.route;
          expect(route?.line, what).toEqual(wayfindingScreenRoute(found, frame));
          expect(route?.minutes, what).toBe(Math.max(1, Math.round(found.timeS / 60)));
          const crossed = [...new Set(found.legs.map(({ level }) => level.ref))];
          expect(
            route?.levels.map(({ ref }) => ref),
            what,
          ).toEqual(crossed);
          if (crossed.length > 1) seen.crossing += 1;
          // Level by level, every step once and in order.
          const steps = crossed.flatMap((ref) =>
            said(at.act({ kind: 'level', ref }).route.route?.steps ?? []),
          );
          expect(steps, what).toEqual(
            describeWayfindingRouteV2(found, graph).map(({ parts }) =>
              parts.map((part) => (part.kind === 'text' ? part.text : part.name)).join(''),
            ),
          );
        }
      }
    }
    expect(seen.routes).toBeGreaterThan(30);
    expect(seen.none).toBeGreaterThan(10);
    expect(seen.crossing).toBeGreaterThan(10);
  });

  it('shows another level the route crosses, with that level’s steps', () => {
    const at = goingTo('dentist', 'DENT');
    const ground = at.route.route;
    at.act({ kind: 'level', ref: 'l1' });
    expect(at.route.route?.levels.map(({ showing }) => showing)).toEqual([false, true]);
    expect(at.route.route?.steps).not.toEqual(ground?.steps);
    expect(at.route.route?.line).toBe(ground?.line);
    expect(at.act({ kind: 'level', ref: 'gone' }).route.route?.levels[1]?.showing).toBe(true);
  });

  it('[B29.5] avoids steps and back, from the start each time, the code with it', () => {
    const at = goingTo('dentist', 'DENT', kioskOf({ code: LINK }));
    const walk = at.route;
    at.act({ kind: 'level', ref: 'l1' }, { kind: 'avoid_steps', on: true });
    // 100 m west, the lift, 236 m: 316 s.
    expect(at.route).toMatchObject({
      route: { minutes: 5, levels: [{ ref: 'g', showing: true }, { ref: 'l1' }] },
      avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false } },
      code: `${LINK}&from=info&to=dentist&step-free=1`,
    });
    expect(at.route.route?.line).not.toEqual(walk.route?.line);
    expect(at.act({ kind: 'avoid_steps', on: false }).route).toEqual(walk);
  });

  it('says one time when avoiding steps is no longer', () => {
    expect(goingTo('shoes', 'SHOE').route.avoidSteps).toMatchObject({ times: null });
  });

  it('says that no step-free way exists, and keeps the way on foot', () => {
    const at = goingTo('steps', 'STEP');
    expect(at.route.avoidSteps).toEqual({ on: false, action: null, times: null });
    expect(at.route.route?.minutes).toBe(4);
    expect(at.act({ kind: 'avoid_steps', on: true }).route.avoidSteps?.on).toBe(false);
  });

  it('says that no route exists: no line, no steps, no code, no control', () => {
    const at = goingTo('locked', 'LOCK', kioskOf({ code: LINK }));
    expect(at.route).toMatchObject({
      to: { name: { map: 'Locked Room' } },
      route: null,
      avoidSteps: null,
      code: null,
    });
    at.act({ kind: 'avoid_steps', on: true }, { kind: 'steps_next' }, { kind: 'level', ref: 'g' });
    expect(at.route.route).toBeNull();
  });

  it('shows no code when the item has no link', () => {
    expect(goingTo('shoes', 'SHOE').route.code).toBeNull();
  });

  it('pages the steps, and from the first page again on another level', () => {
    const at = goingTo('dentist', 'DENT').act({ kind: 'steps_previous' });
    expect(at.route.route?.stepsPage.page).toBe(0);
    at.act({ kind: 'steps_next' });
    expect(at.route.route?.stepsPage).toMatchObject({
      page: 1,
      previous: { kind: 'steps_previous' },
    });
    at.act({ kind: 'level', ref: 'l1' });
    expect(at.route.route?.stepsPage.page).toBe(0);
    at.act({ kind: 'steps_next' }, { kind: 'steps_previous' });
    expect(at.route.route?.stepsPage.page).toBe(0);
  });

  it('goes back to the letters and the list as they were, the route dropped', () => {
    const at = visitor().act(OPEN).type('S').act({ kind: 'list_next' });
    const before = at.find;
    expect(before.listPage.page).toBe(1);
    at.act(place('shoes')).act({ kind: 'avoid_steps', on: true }, BACK);
    expect(at.find).toEqual(before);
    expect(JSON.stringify(at.state)).not.toContain('avoidSteps');
  });

  it('ignores the keys and lists of Find', () => {
    const at = goingTo('shoes', 'SHOE');
    const before = at.view;
    at.type('X').act(OPEN, { kind: 'delete' }, { kind: 'all_groups' }, place('dentist'), STAY);
    expect(at.view).toEqual(before);
  });
});

describe('the idle rule', () => {
  it('[B29.2] asks at the idle time, counts 20 seconds down, and rests', () => {
    const at = visitor().act(OPEN).type('SHOE').wait(59);
    expect(at.find.warning).toBeNull();
    at.wait(1);
    expect(at.find.warning).toEqual({ secondsLeft: 20, stay: { kind: 'stay' } });
    expect(at.wait(1).find.warning?.secondsLeft).toBe(19);
    expect(at.wait(18).find.warning?.secondsLeft).toBe(1);
    expect(at.wait(1).state).toBe(kioskOf().rest);
  });

  it.each([30, 180])('uses the item’s own time of %i s', (idleSeconds) => {
    const at = visitor(kioskOf({ idleSeconds }))
      .act(OPEN)
      .wait(idleSeconds - 1);
    expect(at.find.warning).toBeNull();
    expect(at.wait(1).find.warning).not.toBeNull();
  });

  it.each([
    ['a control', (at: ReturnType<typeof visitor>) => at.type('E')],
    ['a touch on no control', (at: ReturnType<typeof visitor>) => at.touch()],
  ])('starts again at %s', (_, touch) => {
    const at = visitor().act(OPEN).type('SHO').wait(59);
    touch(at).wait(59);
    expect(at.find.warning).toBeNull();
    expect(at.wait(1).find.warning).not.toBeNull();
  });

  it.each([
    ['"I am still here"', (at: ReturnType<typeof visitor>) => at.act(STAY)],
    ['a touch on no control', (at: ReturnType<typeof visitor>) => at.touch()],
    ['a touch on a control under it', (at: ReturnType<typeof visitor>) => at.act(BACK)],
  ])('closes the warning by %s, the screen as it was', (_, touch) => {
    const at = goingTo('dentist', 'DENT').act({ kind: 'level', ref: 'l1' });
    const before = at.view;
    at.wait(70);
    expect(at.route.warning).not.toBeNull();
    expect(touch(at).view).toEqual(before);
    expect(at.wait(59).route.warning).toBeNull();
    expect(at.wait(1).route.warning).not.toBeNull();
  });

  it('ends by "Done" under a warning', () => {
    const at = visitor().act(OPEN).wait(65).act(DONE);
    expect(at.view.screen).toBe('rest');
  });

  it('asks after ten minutes of touches on no control, and takes none of them for an answer', () => {
    const at = visitor().act(OPEN);
    const capSeconds = WAYFINDING_KIOSK_CAP_MS / 1000;
    for (let n = 1; n < capSeconds; n += 1) at.wait(1).touch();
    expect(at.find.warning).toBeNull();
    at.wait(1).touch();
    expect(at.find.warning).toMatchObject({ secondsLeft: 20 });
    for (let n = 0; n < 19; n += 1) at.wait(1).touch();
    expect(at.find.warning).toMatchObject({ secondsLeft: 1 });
    expect(at.wait(1).view.screen).toBe('rest');
  });

  it('goes on past the cap for a visitor who answers it, for ten minutes more', () => {
    const at = visitor().act(OPEN).type('S');
    for (let n = 0; n < 605; n += 1) at.wait(1).touch();
    expect(at.act(STAY).find).toMatchObject({ typed: 'S', warning: null });
    for (let n = 0; n < 599; n += 1) at.wait(1).touch();
    expect(at.find.warning).toBeNull();
    expect(at.wait(1).find.warning).not.toBeNull();
  });

  it('a touch that comes with no tick before it cannot save a session that has run out', () => {
    const at = visitor().act(OPEN).type('SHOE');
    at.atMs += 80_000;
    expect(at.act(place('shoes')).view.screen).toBe('rest');
  });

  it('a page that was held up shows the warning, or rests when that has run out too', () => {
    const held = visitor().act(OPEN);
    held.atMs += 70_000;
    expect(held.wait(1).find.warning?.secondsLeft).toBe(20);
    const slept = visitor().act(OPEN);
    slept.atMs += 3_600_000;
    expect(slept.wait(1).view.screen).toBe('rest');
  });
});

describe('a time that is no time', () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'opens no session and ends the one that is open: %d',
    (atMs) => {
      const kiosk = kioskOf();
      expect(kiosk.step(kiosk.rest, { kind: 'act', action: OPEN, atMs })).toBe(kiosk.rest);
      const { state } = visitor(kiosk).act(OPEN).type('CA');
      expect(kiosk.step(state, { kind: 'tick', atMs })).toBe(kiosk.rest);
      expect(kiosk.step(state, { kind: 'touch', atMs })).toBe(kiosk.rest);
      expect(kiosk.step(state, { kind: 'act', action: { kind: 'key', key: 'F' }, atMs })).toBe(
        kiosk.rest,
      );
    },
  );
});

describe('[B29.2] every ending', () => {
  const screens = {
    'Find with letters': () => visitor().act(OPEN).type('SHOE'),
    'Find in a group': () => visitor().act(OPEN, category('food')),
    Route: () => goingTo('dentist', 'DENT').act({ kind: 'avoid_steps', on: true }),
    'the warning over Route': () => goingTo('dentist', 'DENT').wait(61),
  };
  const endings = {
    'by "Done"': (at: ReturnType<typeof visitor>) => at.act(DONE),
    'by the time running out': (at: ReturnType<typeof visitor>) => at.wait(80),
    'from outside': (at: ReturnType<typeof visitor>) => at.end(),
  };
  for (const [screen, reach] of Object.entries(screens)) {
    for (const [ending, end] of Object.entries(endings)) {
      it(`of ${screen}, ${ending}, is the one resting state`, () => {
        const at = reach();
        const rest = kioskOf().rest;
        expect(at.state).not.toBe(rest);
        expect(end(at).state).toBe(rest);
        // And the next visitor begins with nothing.
        expect(at.act(OPEN).find).toEqual(visitor().act(OPEN).find);
      });
    }
  }
});

describe('[B29.2] what a map keeps from one visit to the next', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('is what it kept before: no place a visitor chose, however the visit ends', async () => {
    // Every Map, Set and WeakMap the engine makes from its first line on, with what is put in it:
    // a store of those kinds that outlives a visit is among them, wherever in the engine it is.
    // An array or a plain variable of a module would not be seen here.
    const stores: unknown[][] = [];
    const store = () => stores[stores.push([]) - 1] ?? [];
    vi.stubGlobal(
      'Map',
      class<K, V> extends Map<K, V> {
        readonly put = store();
        constructor(entries: Iterable<readonly [K, V]> = []) {
          super();
          for (const [key, value] of entries) this.set(key, value);
        }
        override set(key: K, value: V) {
          this.put.push(key, value);
          return super.set(key, value);
        }
      },
    );
    vi.stubGlobal(
      'Set',
      class<T> extends Set<T> {
        readonly put = store();
        constructor(values: Iterable<T> = []) {
          super();
          for (const value of values) this.add(value);
        }
        override add(value: T) {
          this.put.push(value);
          return super.add(value);
        }
      },
    );
    vi.stubGlobal(
      'WeakMap',
      class<K extends WeakKey, V> extends WeakMap<K, V> {
        readonly put = store();
        override set(key: K, value: V) {
          this.put.push(value);
          return super.set(key, value);
        }
      },
    );
    vi.resetModules();
    const { prepareWayfindingKioskV2: prepare } = await import('./wayfinding-kiosk.ts');
    // Only food is listed: the dentist and the shoe shop are found by their letters alone.
    const made = prepare(twoLevelMap(), { ...SETTINGS, categories: ['food'] });
    if (!made.ok) throw new Error(made.reason);
    const before = stores.map((put) => [put, put.length] as const);
    expect(before.length).toBeGreaterThan(0);
    const at = visitor(made.kiosk);
    const choose = (letters: string, ref: string) => {
      at.act(OPEN).type(letters).act(place(ref));
      expect(at.view.screen).toBe('route');
    };
    choose('DEN', 'dentist');
    at.act(DONE);
    choose('SHO', 'shoes');
    at.wait(80);
    choose('DEN', 'dentist');
    at.end();
    expect(at.view.screen).toBe('rest');
    expect(before.filter(([put, count]) => put.length !== count)).toEqual([]);
  });
});

describe('a fault inside', () => {
  it('[B29.7] ends the session and is told with nothing of what it was', () => {
    const kiosk = kioskOf();
    const told: unknown[][] = [];
    const open = kiosk.step(kiosk.rest, { kind: 'act', action: OPEN, atMs: 0 });
    const broken = {
      kind: 'act',
      atMs: 1,
      get action(): WayfindingKioskAction {
        throw new Error('Shoe Shop');
      },
    } as const;
    expect(
      kiosk.step(open, broken, (...args: unknown[]) => {
        told.push(args);
      }),
    ).toBe(kiosk.rest);
    expect(told).toEqual([[]]);
    expect(kiosk.step(open, broken)).toBe(kiosk.rest);
  });
});

describe('the state', () => {
  it('is frozen through and through, so no holder can change it', () => {
    const deep = (value: unknown): boolean =>
      typeof value !== 'object' ||
      value === null ||
      (Object.isFrozen(value) && Object.values(value).every(deep));
    expect(deep(goingTo('dentist', 'DENT').wait(61).state)).toBe(true);
    expect(deep(kioskOf().rest)).toBe(true);
  });
});

describe('the code’s address', () => {
  it('[B29.5] is the link, the start, the destination and at most the step-free choice', () => {
    expect(wayfindingRouteAddress(LINK, 'info', 'shoes', false)).toBe(`${LINK}&from=info&to=shoes`);
    expect(wayfindingRouteAddress(LINK, 'info', 'shoes', true)).toBe(
      `${LINK}&from=info&to=shoes&step-free=1`,
    );
  });

  it('has no start where there is none to name: a phone that starts at its own position', () => {
    expect(wayfindingRouteAddress(LINK, null, 'shoes', false)).toBe(`${LINK}&to=shoes`);
    expect(wayfindingRouteAddress(LINK, null, 'shoes', true)).toBe(`${LINK}&to=shoes&step-free=1`);
  });

  it.each([
    ['no link', null, 'info', 'shoes'],
    ['a link of another form', `${LINK}&x=1`, 'info', 'shoes'],
    ['a script', 'javascript:alert(1)', 'info', 'shoes'],
    ['a start that would add a key', LINK, 'info&here=x', 'shoes'],
    ['a destination that would add a key', LINK, 'info', 'shoes&x=1'],
    ['a destination that would end the query', LINK, 'info', 'shoes#x'],
    ['an empty destination', LINK, 'info', ''],
  ])('[B29.5] is null for %s', (_, link, from, to) => {
    expect(wayfindingRouteAddress(link, from, to, false)).toBeNull();
  });

  it('leaves out the start, the destination or both where there is none (a room’s link, CMS-210)', () => {
    expect(wayfindingRouteAddress(LINK, null, 'Room-3.14_b', false)).toBe(`${LINK}&to=Room-3.14_b`);
    expect(wayfindingRouteAddress(LINK, 'info', null, false)).toBe(`${LINK}&from=info`);
    expect(wayfindingRouteAddress(LINK, null, null, false)).toBe(LINK);
    // What is there is still held to its form.
    expect(wayfindingRouteAddress(LINK, null, 'shoes&x=1', false)).toBeNull();
    expect(wayfindingRouteAddress(LINK, '', null, false)).toBeNull();
  });
});

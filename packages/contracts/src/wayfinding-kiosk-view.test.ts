/** The touch kiosk's view and its actions (docs/wayfinding-kiosk-design.md section 11.2). */
import { describe, expect, it } from 'vitest';
import {
  WAYFINDING_KIOSK_KEY_ROWS,
  WayfindingKioskActionSchema,
  WayfindingKioskViewSchema,
  type WayfindingKioskAction,
  type WayfindingKioskFindView,
  type WayfindingKioskRouteView,
  type WayfindingScreenView,
} from './index.ts';

const map: WayfindingScreenView = {
  facingDegrees: 0,
  here: { ref: 'K1', name: 'Kiosk', level: 'G', at: [0, 0] },
  levels: [],
  directory: [],
  directoryNotListed: 0,
  code: null,
};

const find: WayfindingKioskFindView = {
  screen: 'find',
  map,
  typed: 'ROOM 3',
  full: false,
  keys: WAYFINDING_KIOSK_KEY_ROWS.map((row) =>
    row.map((key) => ({ key, action: { kind: 'key', key } })),
  ),
  delete: { kind: 'delete' },
  clear: { kind: 'clear' },
  allGroups: null,
  list: {
    of: 'places',
    group: null,
    more: false,
    rows: [
      { name: { map: 'Room 3' }, level: { map: 'Ground' }, action: { kind: 'place', ref: 'R3' } },
    ],
  },
  listPage: { page: 0, next: null, previous: null },
  done: { kind: 'done' },
  warning: { secondsLeft: 20, stay: { kind: 'stay' } },
};

const route: WayfindingKioskRouteView = {
  screen: 'route',
  map,
  to: { ref: 'R3', name: { map: 'Room 3' }, level: { map: 'Ground' }, levelRef: 'G' },
  route: {
    minutes: 3,
    metres: 140,
    line: { legs: [{ level: 'G', points: [[0, 0]] }] },
    levels: [
      {
        ref: 'G',
        name: { map: 'Ground' },
        shortName: { map: 'G' },
        showing: true,
        action: { kind: 'level', ref: 'G' },
      },
    ],
    steps: [[{ own: 'Your destination, ' }, { map: 'Room 3' }, { own: ', is ahead.' }]],
    stepsPage: { page: 0, next: { kind: 'steps_next' }, previous: null },
  },
  avoidSteps: {
    on: false,
    action: { kind: 'avoid_steps', on: true },
    times: { walkMinutes: 3, stepFreeMinutes: 7 },
  },
  code: null,
  back: { kind: 'back' },
  done: { kind: 'done' },
  warning: null,
};

describe('the kiosk’s actions', () => {
  it('are a closed list, each with its own fields and no other', () => {
    const good: WayfindingKioskAction[] = [
      { kind: 'open' },
      { kind: 'key', key: 'A' },
      { kind: 'key', key: ' ' },
      { kind: 'delete' },
      { kind: 'clear' },
      { kind: 'group', group: { by: 'category', category: 'food' } },
      { kind: 'group', group: { by: 'kind', kind: 'toilet' } },
      { kind: 'all_groups' },
      { kind: 'list_next' },
      { kind: 'list_previous' },
      { kind: 'place', ref: 'B1.G-01' },
      { kind: 'level', ref: 'L2' },
      { kind: 'steps_next' },
      { kind: 'steps_previous' },
      { kind: 'avoid_steps', on: true },
      { kind: 'back' },
      { kind: 'done' },
      { kind: 'stay' },
    ];
    for (const action of good) expect(WayfindingKioskActionSchema.parse(action)).toEqual(action);
    for (const bad of [
      { kind: 'reload' },
      { kind: 'open', ref: 'x' },
      { kind: 'key', key: 'a' },
      { kind: 'key', key: 'AB' },
      { kind: 'key', key: '.' },
      { kind: 'key', key: '' },
      { kind: 'group', group: { by: 'kind', kind: 'constructor' } },
      { kind: 'place', ref: 'a&to=b' },
      { kind: 'avoid_steps' },
      null,
    ]) {
      expect(WayfindingKioskActionSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('have 37 keys, no two alike', () => {
    const keys = WAYFINDING_KIOSK_KEY_ROWS.flat();
    expect(keys).toHaveLength(37);
    expect(new Set(keys).size).toBe(37);
    expect([...keys].sort().join('')).toBe(' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  });
});

describe('the kiosk’s view', () => {
  it('is plain data: each screen passes its schema and survives JSON', () => {
    for (const view of [{ screen: 'rest', map, open: { kind: 'open' } }, find, route]) {
      expect(WayfindingKioskViewSchema.parse(view)).toEqual(view);
      expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    }
  });

  it('accepts an optional landmark as map text and keeps the place row strict', () => {
    const { list } = find;
    if (list.of !== 'places') throw new Error('the example lists places');
    const withRow = (fields: object) => ({
      ...find,
      list: { ...list, rows: [{ ...list.rows[0], ...fields }] },
    });
    for (const view of [find, withRow({ landmark: { map: 'Bean Theory' } })]) {
      expect(WayfindingKioskViewSchema.parse(view)).toStrictEqual(view);
    }
    for (const fields of [{ landmark: 'Bean Theory' }, { unknown: { map: 'Bean Theory' } }]) {
      expect(WayfindingKioskViewSchema.safeParse(withRow(fields)).success).toBe(false);
    }
  });

  it('says what closures changed: the route, or which place is the nearest of a kind', () => {
    const closed = { name: { map: 'Gym' }, level: { map: 'Ground' }, stepFree: false };
    for (const view of [
      { ...route, changed: true },
      { ...route, changed: true, nearest: { kind: 'aed', closed } },
      { ...route, route: null, avoidSteps: null, nearest: { kind: 'first_aid' } },
      { ...route, route: null, avoidSteps: null, nearest: { kind: 'aed', unsure: true } },
      // "Avoid steps" stays on, and can be switched off, with no step-free way left.
      {
        ...route,
        route: null,
        avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
      },
    ]) {
      expect(WayfindingKioskViewSchema.parse(view)).toEqual(view);
    }
    for (const bad of [
      { ...route, changed: false },
      { ...route, nearest: { kind: 'assembly_point' } },
      { ...route, nearest: { kind: 'aed', unsure: false } },
      { ...route, nearest: { kind: 'aed', closed: { ...closed, name: 'Gym' } } },
      { ...route, nearest: { kind: 'aed', closed: { ...closed, ref: 'gym' } } },
      { ...find, changed: true },
    ]) {
      expect(WayfindingKioskViewSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('takes no bare string where the map’s text goes, and no field it does not name', () => {
    const { list } = find;
    if (list.of !== 'places') throw new Error('the example lists places');
    for (const bad of [
      { ...route, to: { ...route.to, name: 'Room 3' } },
      { ...route, route: { ...route.route, steps: [['Turn left']] } },
      { ...find, list: { ...list, rows: [{ ...list.rows[0], name: 'Room 3' }] } },
      { ...find, searched: 'ROOM 3' },
      { ...find, done: { kind: 'back' } },
      { ...find, typed: 'A'.repeat(25) },
      { screen: 'rest', map, open: { kind: 'open' }, typed: 'ROOM' },
    ]) {
      expect(WayfindingKioskViewSchema.safeParse(bad).success).toBe(false);
    }
  });
});

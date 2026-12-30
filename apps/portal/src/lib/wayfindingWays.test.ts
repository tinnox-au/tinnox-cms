import { describe, expect, it } from 'vitest';
import { inventedHall } from '../features/wayfinding/wayfinding.test-support.ts';
import { checkStoredDocument } from './wayfinding.ts';
import { waysChange } from './wayfindingWays.ts';

type Drawn = {
  features: { geometry: { coordinates: number[][] }; properties: Record<string, unknown> }[];
};
type Loose = Record<'levels' | 'places' | 'paths' | 'connectors', Drawn>;

/** The public part of the invented hall, changed by `change`, as a publish compares it. */
const hall = (change: (map: Loose) => void = () => undefined) => {
  const map = inventedHall() as unknown as Loose;
  change(map);
  return checkStoredDocument(map).preview.part;
};
const [WEST, EAST, NO_REF, UPPER] = [0, 1, 2, 3];
const [LIFT, STAIRS] = [0, 1];
/** Puts a place somewhere else: a point is one position, not a list of them as a line is. */
const put = (map: Loose, place: number, at: number[]) =>
  Object.assign(map.places.features[place]!.geometry, { coordinates: at });
const set =
  (layer: keyof Loose, index: number, properties: Record<string, unknown>) => (map: Loose) => {
    Object.assign(map[layer].features[index]!.properties, properties);
  };
const labels = (next: ReturnType<typeof hall>, now = hall()) => {
  const { added, gone, changed } = waysChange(next, now);
  return [added, gone, changed].map((list) => list.map(({ label }) => label));
};
/** The hall with its two floors as the ground floors of two buildings, both called "Ground". */
const twoGrounds = (...changes: ((map: Loose) => void)[]) =>
  hall((map) => {
    const { buildings, levels } = map as unknown as Record<'buildings' | 'levels', Drawn>;
    for (const [n, ref] of ['a', 'b'].entries()) {
      const { geometry, properties } = levels.features[n]!;
      Object.assign(properties, { ordinal: 0, name: 'Ground', building: ref, outdoor: false });
      const outline = { geometry: structuredClone(geometry), type: 'Feature' };
      buildings.features.push({ ...outline, properties: { ref, name: ref, audience: 'public' } });
    }
    for (const change of changes) change(map);
  });
const door = (direction: string) => set('connectors', STAIRS, { kind: 'entrance', direction });
const LONG_HALL = 'Long hall, between Main entrance and Cafe (Ground)';

describe('the walks, lifts and stairs a publish changes, by name', () => {
  it('says nothing when nothing changes, nor when only the drawing order of a two-way walk does', () => {
    expect(labels(hall())).toEqual([[], [], []]);
    expect(
      labels(hall((map) => void map.paths.features[EAST]!.geometry.coordinates.reverse())),
    ).toEqual([[], [], []]);
  });

  it('names a walk that comes and one that goes, also one with no reference', () => {
    const without = hall((map) => void map.paths.features.splice(NO_REF, 1));
    const path = 'Path near Cafe (Ground)';
    expect(labels(without)).toEqual([[], [path], []]);
    expect(labels(hall(), without)).toEqual([[path], [], []]);
  });

  it('names a lift that goes with its floors', () => {
    expect(labels(hall((map) => void map.connectors.features.splice(LIFT, 1)))).toEqual([
      [],
      ['North lift (lift, Ground and Level 1)'],
      [],
    ]);
  });

  it('names a walk whose line moves under the same reference', () => {
    const bent = hall(
      (map) =>
        void map.paths.features[EAST]!.geometry.coordinates.splice(1, 0, [135.0003, -30.00002]),
    );
    expect(labels(bent)[2]).toEqual([`${LONG_HALL}: drawn differently`]);
  });

  it('says which way a one-way walk leads, and when it is turned round', () => {
    const oneWay = set('paths', WEST, { oneway: 'all' });
    // The place nearest to its far end is the one it leaves: "towards" would send people back.
    const walk = 'Path near Main entrance (Ground)';
    expect(labels(hall(oneWay))[2]).toEqual([`${walk}: now one way, away from Main entrance`]);
    expect(labels(hall(set('paths', EAST, { oneway: 'vehicles', modes: 'both' })))[2]).toEqual([
      `${LONG_HALL}: now one way for vehicles, towards Cafe, now for people and vehicles`,
    ]);
    const turned = hall((map) => {
      oneWay(map);
      map.paths.features[WEST]!.geometry.coordinates.reverse();
    });
    expect(labels(turned, hall(oneWay))[2]).toEqual([
      `${walk}: now one way, towards Main entrance`,
    ]);
    expect(labels(hall(), hall(oneWay))[2]).toEqual([`${walk}: now both ways`]);
  });

  it('says a lift that no longer reaches a floor, and a walk that is on another one', () => {
    const next = hall((map) => {
      const top = structuredClone(map.levels.features[1]!);
      map.levels.features.push(top);
      Object.assign(top.properties, { ref: '2', ordinal: 2, name: 'Level 2', short_name: '2' });
      set('connectors', LIFT, { levels: ['G', '2'] })(map);
      set('connectors', STAIRS, { levels: ['G', '2'] })(map);
      set('paths', UPPER, { level: '2' })(map);
      set('places', 2, { level: '2' })(map);
    });
    expect(labels(next)[2]).toEqual([
      'North lift (lift, Ground and Level 1): drawn differently, now between Ground and Level 2',
      'Stairs near Main entrance (Ground and Level 1): drawn differently, now between Ground and Level 2',
      'Path near Library (Level 1): drawn differently, now on Level 2',
    ]);
  });

  it('says a walk and a lift that become step-free, and that stop being so', () => {
    const steps = hall((map) => {
      set('paths', EAST, { step_free: false })(map);
      set('connectors', LIFT, { step_free: false })(map);
    });
    const lift = 'North lift (lift, Ground and Level 1)';
    expect(labels(hall(), steps)[2]).toEqual([
      `${lift}: now step-free`,
      `${LONG_HALL}: now step-free`,
    ]);
    expect(labels(steps)[2]).toEqual([
      `${lift}: no longer step-free`,
      `${LONG_HALL}: no longer step-free`,
    ]);
  });

  it('says another name, use, kind and direction, together in one line', () => {
    const next = hall((map) => {
      set('paths', EAST, { name: 'Gallery', modes: 'both' })(map);
      set('connectors', STAIRS, { kind: 'escalator', direction: 'forward' })(map);
    });
    expect(labels(next)[2]).toEqual([
      'Stairs near Main entrance (Ground and Level 1): now an escalator, now one way, to Level 1',
      `${LONG_HALL}: now called “Gallery”, now for people and vehicles`,
    ]);
    const down = hall(set('connectors', STAIRS, { direction: 'backward' }));
    expect(labels(down)[2]).toEqual([
      'Stairs near Main entrance (Ground and Level 1): now one way, to Ground',
    ]);
  });

  it('names what goes by the names visitors know now, not by those of the version', () => {
    const next = hall((map) => {
      map.paths.features.splice(NO_REF, 1);
      set('places', 1, { name: 'Tea room' })(map);
    });
    expect(labels(next)[1]).toEqual(['Path near Cafe (Ground)']);
  });

  it('says a height limit that comes, and keeps a way whose reference only changes its letters', () => {
    const limited = hall(set('paths', EAST, { ref: 'EAST', modes: 'both', max_height_m: 2.1 }));
    const open = hall(set('paths', EAST, { modes: 'both' }));
    expect(labels(limited, open)).toEqual([[], [], [`${LONG_HALL}: height limit now 2.1 m`]]);
    expect(labels(open, limited)[2]).toEqual([`${LONG_HALL}: now without a height limit`]);
  });

  it('tells paths with no reference apart by floor, also on one line', () => {
    const both = hall((map) => {
      const upper = structuredClone(map.paths.features[UPPER]!);
      map.paths.features.push(upper);
      Object.assign(upper.properties, { ref: null });
      upper.geometry.coordinates = structuredClone(
        map.paths.features[NO_REF]!.geometry.coordinates,
      );
    });
    expect(labels(both)[0]).toEqual(['Path near Library (Level 1)']);
  });

  it('says of a way that comes or goes where it leads and that it is not step-free', () => {
    const oneWay = { oneway: 'all', step_free: false };
    const next = hall((map) => {
      set('paths', EAST, { ...oneWay, ref: 'new' })(map);
      set('connectors', STAIRS, { ref: 'up', kind: 'escalator', direction: 'forward' })(map);
    });
    const [added] = labels(next);
    expect(added).toEqual([
      'Escalator near Main entrance (Ground and Level 1): one way, to Level 1, not step-free',
      `${LONG_HALL}: one way, towards Cafe, not step-free`,
    ]);
    expect(labels(hall(), next)[1]).toEqual(added);
  });

  it('knows a walk with no reference by its line, from whichever end it is drawn', () => {
    const turn = (map: Loose) => void map.paths.features[NO_REF]!.geometry.coordinates.reverse();
    const oneWay = set('paths', NO_REF, { oneway: 'all' });
    expect(labels(hall(turn))).toEqual([[], [], []]);
    // One way it matters: it is the same walk, and it leads the other way.
    expect(
      labels(
        hall((map) => (oneWay(map), turn(map))),
        hall(oneWay),
      ),
    ).toEqual([[], [], ['Path near Cafe (Ground): now one way, towards Cafe']]);
  });

  it('says nothing of a door whose floors the file lists in another order', () => {
    const swapped = (map: Loose) => {
      const { geometry, properties } = map.connectors.features[STAIRS]!;
      geometry.coordinates.reverse();
      (properties['levels'] as string[]).reverse();
    };
    const levelsLast = (map: Loose) => void map.levels.features.reverse();
    const names = (map: Loose) => {
      set('levels', 0, { name: 'Hall' })(map);
      set('levels', 1, { name: 'Annexe' })(map);
    };
    // Points that differ, so that the order of the floors alone would read as another line.
    const apartFrom = (map: Loose) => {
      map.paths.features[UPPER]!.geometry.coordinates[0]![0] = 135.00021;
      for (const { geometry } of map.connectors.features) geometry.coordinates[1]![0] = 135.00021;
    };
    const now = twoGrounds(names, apartFrom, door('both'));
    expect(labels(twoGrounds(names, apartFrom, door('both'), swapped), now)).toEqual([[], [], []]);
    expect(labels(twoGrounds(names, apartFrom, door('both'), levelsLast), now)).toEqual([
      [],
      [],
      [],
    ]);
    // "Forward" along the other order is the other way: only that is said.
    const forward = twoGrounds(names, apartFrom, door('forward'));
    expect(labels(twoGrounds(names, apartFrom, door('backward'), swapped), forward)).toEqual([
      [],
      [],
      [],
    ]);
    expect(labels(twoGrounds(names, apartFrom, door('forward'), swapped), forward)[2]).toEqual([
      expect.stringMatching(/^Door near .*\): now one way, to Hall$/),
    ]);
  });

  it('says a lift that goes to another floor of the same name', () => {
    const third = (map: Loose) => {
      const top = structuredClone(map.levels.features[1]!);
      Object.assign(top.properties, { ref: '2', ordinal: 2, short_name: '2' });
      map.levels.features.push(top);
      const walk = structuredClone(map.paths.features[UPPER]!);
      Object.assign(walk.properties, { ref: 'top', level: '2' });
      map.paths.features.push(walk);
      const place = structuredClone(map.places.features[2]!);
      Object.assign(place.properties, { ref: 'archive', name: 'Archive', level: '2' });
      map.places.features.push(place);
    };
    const [now, next] = [
      hall(third),
      hall((map) => {
        third(map);
        set('connectors', LIFT, { levels: ['G', '2'] })(map);
      }),
    ];
    expect(labels(next, now)[2]).toEqual([
      'North lift (lift, Ground and Level 1): drawn differently, now between Ground and Level 1',
    ]);
    expect(waysChange(next, now).changed.map(({ onSite }) => onSite)).toEqual([true]);
  });

  it('leaves the place out where it does not tell the two directions apart', () => {
    const oneWay = set('paths', WEST, { oneway: 'all' });
    const turn = (map: Loose) => void map.paths.features[WEST]!.geometry.coordinates.reverse();
    const each = (setting: (map: Loose) => void) => {
      const [both, one, other] = [
        hall(setting),
        hall((map) => (setting(map), oneWay(map))),
        hall((map) => (setting(map), oneWay(map), turn(map))),
      ];
      return [labels(one, both)[2], labels(other, one)[2]];
    };
    // The only place of the floor stands beside the middle of the walk.
    const middle = (map: Loose) => {
      put(map, 1, [135.0001, -30.00001]);
      map.places.features.splice(0, 1);
    };
    const beside = 'Path near Cafe (Ground)';
    expect(each(middle)).toEqual([
      [`${beside}: now one way`],
      [`${beside}: now the other way round`],
    ]);
    // Two places of one name, one at each end.
    const toilets = (map: Loose) => {
      set('places', 0, { name: 'Toilets', kind: 'toilet' })(map);
      set('places', 1, { name: 'Toilets', kind: 'toilet' })(map);
      put(map, 1, [135.0002, -30.00001]);
    };
    const between = 'Path near Toilets (Ground)';
    expect(each(toilets)).toEqual([
      [`${between}: now one way`],
      [`${between}: now the other way round`],
    ]);
  });

  it('finds the nearest place on the ground: a degree east is shorter than a degree north', () => {
    const near = (map: Loose) => {
      put(map, 0, [135.00015, -30]);
      put(map, 1, [135.0002, -29.999955]);
    };
    const without = hall((map) => (near(map), void map.connectors.features.splice(STAIRS, 1)));
    // 4.8 m to the entrance and 5.0 m to the cafe; in degrees the cafe is the nearer one.
    expect(labels(hall(near), without)[0]).toEqual([
      'Stairs near Main entrance (Ground and Level 1): not step-free',
    ]);
  });

  it('gives a lift and a walk of the same reference keys of their own', () => {
    const next = hall((map) => {
      set('paths', WEST, { ref: 'same' })(map);
      set('connectors', LIFT, { ref: 'same' })(map);
    });
    const { added } = waysChange(next, hall());
    expect(added).toHaveLength(2);
    expect(new Set(added.map(({ key }) => key)).size).toBe(2);
  });

  it('tells a change of a name from one that somebody has to walk', () => {
    const onSite = (next: ReturnType<typeof hall>) =>
      waysChange(next, hall()).changed.map(({ onSite }) => onSite);
    expect(onSite(hall(set('paths', EAST, { name: 'Gallery' })))).toEqual([false]);
    expect(onSite(hall(set('levels', 1, { name: 'Upper' })))).toEqual([false, false]);
    expect(onSite(hall(set('paths', EAST, { name: 'Gallery', oneway: 'all' })))).toEqual([true]);
    expect(onSite(hall(set('connectors', LIFT, { step_free: false })))).toEqual([true]);
  });

  it('says where a one-way walk leads whenever it is drawn anew', () => {
    const bent = (map: Loose) =>
      map.paths.features[EAST]!.geometry.coordinates.splice(1, 0, [135.0003, -30.00002]);
    const oneWay = set('paths', EAST, { oneway: 'all' });
    const next = hall((map) => (oneWay(map), void bent(map)));
    expect(labels(next, hall(oneWay))[2]).toEqual([
      `${LONG_HALL}: drawn differently, now one way, towards Cafe`,
    ]);
  });

  it('tells two floors of one name apart by what is near the door, and says a floor renamed under a lift', () => {
    const floor = (name: string) => set('levels', 1, { name });
    const name = 'Door near Main entrance (Ground and Ground)';
    expect(labels(twoGrounds(door('forward')), twoGrounds(door('both')))[2]).toEqual([
      `${name}: now one way, to Ground near Library`,
    ]);
    expect(labels(twoGrounds(door('backward')), twoGrounds(door('forward')))[2]).toEqual([
      `${name}: now one way, to Ground near Main entrance`,
    ]);
    expect(labels(hall(floor('Level 7')))[2]).toEqual([
      'North lift (lift, Ground and Level 1): now between Ground and Level 7',
      'Stairs near Main entrance (Ground and Level 1): now between Ground and Level 7',
    ]);
  });

  it('never names a hidden walk or place', () => {
    const now = hall(set('paths', 4, { name: 'Staff corridor' }));
    expect(JSON.stringify(labels(hall(), now))).not.toMatch(/Staff corridor|Store room/);
  });
});

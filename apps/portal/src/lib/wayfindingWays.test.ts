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
const set =
  (layer: keyof Loose, index: number, properties: Record<string, unknown>) => (map: Loose) => {
    Object.assign(map[layer].features[index]!.properties, properties);
  };
const labels = (next: ReturnType<typeof hall>, now = hall()) => {
  const { added, gone, changed } = waysChange(next, now);
  return [added, gone, changed].map((list) => list.map(({ label }) => label));
};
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
    // Turned round with no reference, it goes and it comes: the two lines tell them apart.
    const drawn = (turned: boolean) =>
      hall((map) => {
        set('paths', NO_REF, { oneway: 'all' })(map);
        if (turned) map.paths.features[NO_REF]!.geometry.coordinates.reverse();
      });
    expect(labels(drawn(true), drawn(false)).slice(0, 2)).toEqual([
      ['Path near Cafe (Ground): one way, towards Cafe'],
      ['Path near Cafe (Ground): one way, away from Cafe'],
    ]);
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
    const door = (direction: string) =>
      hall((map) => {
        // Two buildings, each with a floor of that name.
        const { buildings, levels } = map as unknown as Record<'buildings' | 'levels', Drawn>;
        for (const [n, ref] of ['a', 'b'].entries()) {
          const { geometry, properties } = levels.features[n]!;
          Object.assign(properties, { ordinal: 0, name: 'Ground', building: ref, outdoor: false });
          const outline = { geometry: structuredClone(geometry), type: 'Feature' };
          buildings.features.push({
            ...outline,
            properties: { ref, name: ref, audience: 'public' },
          });
        }
        set('connectors', STAIRS, { kind: 'entrance', direction })(map);
      });
    const name = 'Door near Main entrance (Ground and Ground)';
    expect(labels(door('forward'), door('both'))[2]).toEqual([
      `${name}: now one way, to Ground near Library`,
    ]);
    expect(labels(door('backward'), door('forward'))[2]).toEqual([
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

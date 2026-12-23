import { describe, expect, it } from 'vitest';
import {
  inventedHall,
  inventedMap,
  wayfindingClosure,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  closureLines,
  closureMapOf,
  closureTimes,
  closureZone,
  effectLines,
  effectOf,
  instantsOf,
  levelPicture,
  zoneTime,
  type ClosureMap,
} from './wayfindingClosures.ts';

const SYDNEY = 'Australia/Sydney';
const utc = (instants: readonly number[]) => instants.map((at) => new Date(at).toISOString());

describe('what can be closed', () => {
  it('names lifts, stairs and doors by their levels, and paths by the places they join', () => {
    expect(closureMapOf(inventedHall()).items.map(({ key, name }) => [key, name])).toEqual([
      ['connector:lift', 'North lift (lift, Ground and Level 1)'],
      ['connector:stairs', 'Stairs near Main entrance (Ground and Level 1)'],
      ['path:east', 'Long hall, between Main entrance and Cafe (Ground)'],
      ['path:west', 'Path near Main entrance (Ground)'],
      ['path:upper', 'Path near Library (Level 1)'],
    ]);
  });

  it('leaves out what is hidden, and counts the public paths no closure can name', () => {
    const hall = closureMapOf(inventedHall());
    expect(hall.unnamedPaths).toBe(1);
    expect(JSON.stringify(hall.map)).not.toContain('Store room');
    // A map made from format 1: no path has a reference.
    const yard = closureMapOf(inventedMap());
    expect([yard.items, yard.unnamedPaths]).toEqual([[], 1]);
  });

  it('gives two paths between the same places names of their own', () => {
    const hall = inventedHall();
    const { features } = hall['paths'] as { features: { properties: { ref: string | null } }[] };
    const twin = structuredClone(features[0]);
    if (twin === undefined) throw new Error('the hall has a path');
    twin.properties.ref = 'west-2';
    (twin as unknown as { geometry: { coordinates: number[][] } }).geometry.coordinates = [
      [135, -30],
      [135.0001, -30.0001],
      [135.0002, -30],
    ];
    features.push(twin);
    const names = closureMapOf(hall).items.map(({ name }) => name);
    expect(names).toContain('Path near Main entrance (Ground)');
    expect(names).toContain('Path near Main entrance (Ground) (2)');
  });

  it('says what a closure closes: by name, what the map lost as a count, and counts to a Viewer', () => {
    const closure = { pathRefs: ['WEST', 'gone'], connectorRefs: ['lift'] };
    expect(closureLines(closure, closureMapOf(inventedHall()))).toEqual([
      'North lift (lift, Ground and Level 1)',
      'Path near Main entrance (Ground)',
      '1 no longer on the published map',
    ]);
    expect(closureLines(closure, null)).toEqual(['1 lift, stairs or door', '2 paths']);
  });
});

describe('times in the site’s zone', () => {
  it('reads a wall time by the offset of its own day, summer time or not', () => {
    expect(utc(instantsOf('2027-01-10T09:00', SYDNEY))).toEqual(['2027-01-09T22:00:00.000Z']);
    expect(utc(instantsOf('2027-07-10T09:00', SYDNEY))).toEqual(['2027-07-09T23:00:00.000Z']);
    expect(utc(instantsOf('2027-01-10T09:00', 'Australia/Adelaide'))).toEqual([
      '2027-01-09T22:30:00.000Z',
    ]);
    expect(utc(instantsOf('2027-01-10T09:00', 'UTC'))).toEqual(['2027-01-10T09:00:00.000Z']);
  });

  it('finds both instants of the hour that comes twice, and none in the one that is skipped', () => {
    // Sydney's clocks go back from 3:00 to 2:00 on 4 April 2027, and forward from 2:00 to 3:00
    // on 3 October 2027; Lord Howe's by half an hour.
    expect(utc(instantsOf('2027-04-04T02:30', SYDNEY))).toEqual([
      '2027-04-03T15:30:00.000Z',
      '2027-04-03T16:30:00.000Z',
    ]);
    expect(instantsOf('2027-10-03T02:30', SYDNEY)).toEqual([]);
    expect(utc(instantsOf('2027-10-03T03:00', SYDNEY))).toEqual(['2027-10-02T16:00:00.000Z']);
    expect(utc(instantsOf('2027-04-04T01:45', 'Australia/Lord_Howe'))).toEqual([
      '2027-04-03T14:45:00.000Z',
      '2027-04-03T15:15:00.000Z',
    ]);
  });

  it('closes over both of a time that comes twice', () => {
    const now = Date.parse('2027-04-01T00:00:00Z');
    expect(closureTimes('2027-04-04T02:10', '2027-04-04T02:30', 'x', SYDNEY, now)).toEqual({
      ok: true,
      times: { startsAt: '2027-04-03T15:10:00.000Z', endsAt: '2027-04-03T16:30:00.000Z' },
    });
  });

  it('refuses a half-typed start instead of closing now, a skipped hour and an end before the start', () => {
    const now = Date.parse('2027-10-01T00:00:00Z');
    const faults = (from: string, until: string) => {
      const result = closureTimes(from, until, 'half', SYDNEY, now);
      return result.ok ? result.times : result.faults;
    };
    expect(faults('', '2027-10-05T09:00')).toEqual({
      startsAt: null,
      endsAt: '2027-10-04T22:00:00.000Z',
    });
    expect(faults('half', '2027-10-05T09:00')).toEqual({
      startsAt: 'Finish the date and the time.',
    });
    expect(faults('2027-10-03T02:30', '')).toEqual({
      startsAt: 'The clocks go forward over this time on that day. Choose another.',
      endsAt: 'Choose when it opens again.',
    });
    expect(faults('2027-10-05T09:00', '2027-10-05T09:00')).toEqual({
      endsAt: 'Choose an end after the start.',
    });
    expect(faults('', '2027-09-30T09:00')).toEqual({
      endsAt: 'Choose an end that is still to come.',
    });
  });

  it('shows an instant with the zone’s name at that instant, and falls back to a zone it knows', () => {
    expect(zoneTime('2027-04-03T15:30:00.000Z', SYDNEY)).toMatch(/4 Apr 2027.*2:30.am AEDT/);
    expect(zoneTime('2027-04-03T16:30:00.000Z', SYDNEY)).toMatch(/4 Apr 2027.*2:30.am AEST/);
    expect(closureZone(SYDNEY)).toBe(SYDNEY);
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect([closureZone(null), closureZone('Mars/Olympus')]).toEqual([browser, browser]);
  });
});

describe('what a closure does', () => {
  const hall = closureMapOf(inventedHall());
  const NOW = Date.parse('2026-12-20T00:00:00Z');
  const times = { startsAt: null, endsAt: '2026-12-20T05:00:00.000Z' };
  const pick = (map: ClosureMap, ...keys: string[]) =>
    map.items.filter((item) => keys.includes(item.key));
  const lines = (keys: string[], others = [wayfindingClosure(9, { state: 'ended' })]) => {
    const effect = effectOf(hall, pick(hall, ...keys), times, others, [], NOW);
    return effect === null ? null : effectLines(hall, effect);
  };

  it('says for each way of getting about which places are cut off', () => {
    expect(lines(['connector:lift'])).toEqual([
      { harm: false, text: 'On foot: all 2 places can still be reached.' },
      { harm: true, text: 'Step-free: 1 of 2 places can no longer be reached: Library.' },
    ]);
    expect(lines(['path:west'])?.[0]?.text).toBe(
      'On foot: 2 of 2 places can no longer be reached: Cafe and Library.',
    );
    expect(lines(['connector:stairs'])?.map(({ harm }) => harm)).toEqual([false, false]);
  });

  it('counts what else is closed at that time, and nothing that is not', () => {
    const lift = (startsAt: string, endsAt: string) =>
      lines(
        ['connector:stairs'],
        [wayfindingClosure(1, { state: 'coming', startsAt, endsAt })],
      )?.[0]?.harm;
    expect(lift('2026-12-20T04:00:00.000Z', '2026-12-20T09:00:00.000Z')).toBe(true);
    expect(lift('2026-12-20T05:00:00.000Z', '2026-12-20T09:00:00.000Z')).toBe(false);
  });

  it('says when a place is lost from one starting place and not from another', () => {
    // A screen stands in the library: the cafe is still reached from the entrance.
    const effect = effectOf(
      hall,
      pick(hall, 'connector:lift', 'connector:stairs'),
      times,
      [],
      ['library', 'cafe'],
      NOW,
    );
    if (effect === null) throw new Error('the hall has an entrance');
    expect(effect.starts).toEqual(['entrance', 'cafe', 'library']);
    expect(effectLines(hall, effect)[0]).toEqual({
      harm: true,
      text: 'On foot: 1 of 3 places can no longer be reached: Library.',
    });
    const west = effectOf(hall, pick(hall, 'path:upper'), times, [], ['library'], NOW);
    expect(west?.losses[0]?.from.map(({ start }) => start)).toContain('library');
  });
});

describe('the picture of a level', () => {
  it('draws the level’s public paths, connectors and places inside its box, north up', () => {
    const ground = levelPicture(closureMapOf(inventedHall()), 'G');
    expect(ground.paths.map(({ key }) => key)).toEqual(['path:west', 'path:east', null]);
    expect(ground.connectors.map(({ key }) => key)).toEqual(['connector:lift', 'connector:stairs']);
    expect(ground.places.map(({ name }) => name)).toEqual(['Main entrance', 'Cafe']);
    for (const { x, y } of [...ground.places, ...ground.connectors]) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(ground.width);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(ground.height);
    }
    const [entrance, cafe] = ground.places;
    expect(entrance?.x).toBeLessThan(cafe?.x ?? 0);
    expect(levelPicture(closureMapOf(inventedHall()), '1').paths).toHaveLength(1);
  });
});

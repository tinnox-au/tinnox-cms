import { describe, expect, it } from 'vitest';
import {
  inventedHall,
  inventedMap,
  wayfindingClosure,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  closedKeys,
  closureLines,
  closureMapOf,
  closingNotPossible,
  closuresAtDelete,
  closuresAtPublish,
  opensAtPublish,
  standingEffect,
  closureTimes,
  closureZone,
  effectLines,
  effectOf,
  instantsOf,
  levelPicture,
  stillClosed,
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

describe('why nothing can be closed', () => {
  it('names the first of switched off and nothing published', () => {
    for (const readOnly of [false, true]) {
      expect(closingNotPossible(false, readOnly, readOnly)).toBe(
        'Nothing can be closed while wayfinding is switched off. What is closed can still be ended.',
      );
    }
    expect(closingNotPossible(true, false, false)).toBe(
      'Nothing can be closed until a version is published. If a screen still shows this map, put a sign where the way is closed and give the screen other content.',
    );
    // Nobody can give a screen anything while the organisation is read-only.
    expect(closingNotPossible(true, false, true)).toBe(
      'Nothing can be closed until a version is published. If a screen still shows this map, put a sign where the way is closed. This organisation is read-only, so the screen cannot be given other content until the licence is renewed.',
    );
    expect(closingNotPossible(true, true, true)).toBe(
      'Nothing can be closed until a version is published. Your screens are on hold now. What follows is about what they show when the hold ends. If a screen still shows this map, put a sign where the way is closed. This organisation is read-only, so the screen cannot be given other content until the licence is renewed.',
    );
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

  it('says a mistyped year by itself, whatever else would be said of such a time', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    const year = (typed: string) => `Check the year: “${typed}” is typed here.`;
    for (const [until, typed] of [
      ['0026-12-24T09:00', '0026'],
      ['20261-12-24T09:00', '20261'],
      ['2206-12-24T09:00', '2206'],
      ['2016-12-24T09:00', '2016'],
    ] as const) {
      const result = closureTimes(until, until, 'half', SYDNEY, now);
      expect(result).toEqual({ ok: false, faults: { startsAt: year(typed), endsAt: year(typed) } });
    }
    // Next year is no mistake in December, and last year's date has words of its own.
    expect(closureTimes('', '2027-01-04T09:00', 'half', SYDNEY, now).ok).toBe(true);
    expect(closureTimes('', '2025-12-24T09:00', 'half', SYDNEY, now)).toEqual({
      ok: false,
      faults: { endsAt: 'Choose an end that is still to come.' },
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
  const times = { startsAt: null, endsAt: '2026-12-20T05:00:00.000Z' };
  const pick = (map: ClosureMap, ...keys: string[]) =>
    map.items.filter((item) => keys.includes(item.key));
  const lines = (keys: string[], others = [wayfindingClosure(9, { state: 'ended' })]) => {
    const effect = effectOf(hall, pick(hall, ...keys), times, others, []);
    return effect === null ? null : effectLines(hall, effect);
  };

  it('says for each way of getting about which places are cut off', () => {
    expect(lines(['connector:lift'])).toEqual([
      { harm: false, text: 'On foot: all 2 places can still be reached and left.' },
      {
        harm: true,
        text: 'Step-free: 1 of 2 places can no longer be reached: Library. Nobody there can get back out.',
      },
    ]);
    expect(lines(['path:west'])?.[0]?.text).toBe(
      'On foot: 2 of 2 places can no longer be reached: Cafe and Library. Nobody there can get back out.',
    );
    expect(lines(['connector:stairs'])?.map(({ harm }) => harm)).toEqual([false, false]);
  });

  it('says of a loss by vehicle that a lower vehicle may keep the way', () => {
    const loss = { served: 2, cutOff: ['cafe'], noWayOut: [], outBy: [] };
    const by = (profile: 'walk' | 'vehicle') =>
      effectLines(hall, {
        starts: ['entrance'],
        losses: [{ ...loss, profile, from: [{ start: 'entrance', lost: 1 }] }],
      })[0]?.text;
    expect(by('vehicle')).toMatch(
      /^By vehicle, a taller one at least: 1 of 2 places can no longer/,
    );
    expect(by('walk')).toMatch(/^On foot: 1 of 2 places can no longer/);
    const kept = { ...loss, profile: 'vehicle' as const, cutOff: [], from: [] };
    expect(effectLines(hall, { starts: ['entrance'], losses: [kept] })[0]?.text).toBe(
      'By vehicle: all 2 places can still be reached and left.',
    );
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

  it('counts for a planned closure only what is still closed when it starts', () => {
    const planned = { startsAt: '2026-12-20T03:00:00.000Z', endsAt: '2026-12-20T05:00:00.000Z' };
    const withLiftUntil = (endsAt: string) => {
      const others = [wayfindingClosure(1, { endsAt })];
      const effect = effectOf(hall, pick(hall, 'connector:stairs'), planned, others, []);
      return effect === null ? null : effectLines(hall, effect)[0]?.harm;
    };
    // The lift opens again before the stairs close: both ways are never closed at once.
    expect(withLiftUntil('2026-12-20T03:00:00.000Z')).toBe(false);
    expect(withLiftUntil('2026-12-20T03:00:01.000Z')).toBe(true);
  });

  it('takes the server’s word for what is closed now, whatever this browser’s clock says', () => {
    // By a clock that runs fast, this one ended long ago.
    const others = [
      wayfindingClosure(1, {
        startsAt: '2020-01-01T00:00:00.000Z',
        endsAt: '2020-01-02T00:00:00.000Z',
      }),
    ];
    expect(lines(['connector:stairs'], others)?.[0]?.harm).toBe(true);
  });

  it('says from where nobody gets back out, though every place can still be reached', () => {
    const document = inventedHall();
    const { features } = document['connectors'] as {
      features: { properties: Record<string, unknown> }[];
    };
    for (const [n, direction] of ['forward', 'backward'].entries()) {
      Object.assign(features[n]?.properties ?? {}, { direction, kind: 'escalator' });
    }
    const escalators = closureMapOf(document);
    const effect = effectOf(escalators, pick(escalators, 'connector:stairs'), times, [], []);
    if (effect === null) throw new Error('the hall has an entrance');
    expect(effectLines(escalators, effect)[0]).toEqual({
      harm: true,
      text: 'On foot: every place can still be reached, but nobody can get back out from 1 of them: Library.',
    });
  });

  it('says when a way out is lost and another is left', () => {
    const effect = {
      starts: ['entrance', 'cafe'],
      losses: [
        {
          profile: 'walk' as const,
          served: 2,
          cutOff: [],
          from: [],
          noWayOut: [],
          outBy: [{ exit: 'entrance', lost: 2 }],
        },
      ],
    };
    expect(effectLines(hall, effect)).toEqual([
      {
        harm: true,
        text: 'On foot: every place can still be reached and has a way out, but not by every entrance. Up to 2 places have no way back to Main entrance.',
      },
    ]);
  });

  it('says when a place is lost from one starting place and not from another', () => {
    // A screen stands in the library: the cafe is still reached from the entrance.
    const effect = effectOf(
      hall,
      pick(hall, 'connector:lift', 'connector:stairs'),
      times,
      [],
      ['library', 'cafe'],
    );
    if (effect === null) throw new Error('the hall has an entrance');
    expect(effect.starts).toEqual(['entrance', 'cafe', 'library']);
    expect(effectLines(hall, effect)[0]).toEqual({
      harm: true,
      text: 'On foot: 1 of 3 places can no longer be reached: Library. Nobody there can get back out.',
    });
    const west = effectOf(hall, pick(hall, 'path:upper'), times, [], ['library']);
    expect(west?.losses[0]?.from.map(({ start }) => start)).toContain('library');
  });
});

describe('the emergency places a closure cuts off', () => {
  /** The hall with `more` places upstairs, which only the lift and the stairs lead to. */
  const upstairs = (
    more: readonly { ref: string; kind: string; name: string; level?: string }[],
  ) => {
    const document = inventedHall();
    const { features } = document['places'] as {
      features: { geometry: object; properties: { ref: string } }[];
    };
    const library = features.find(({ properties }) => properties.ref === 'library');
    if (library === undefined) throw new Error('the hall has a library');
    features.push(
      ...more.map((place) => ({ ...library, properties: { ...library.properties, ...place } })),
    );
    return closureMapOf(document);
  };
  const room = (n: number) => ({ ref: `room-${n}`, kind: 'room', name: `Room ${n}` });
  const text = (map: ClosureMap, keys: readonly string[]) => {
    const chosen = map.items.filter(({ key }) => keys.includes(key));
    const times = { startsAt: null, endsAt: '2026-12-20T05:00:00.000Z' };
    const effect = effectOf(map, chosen, times, [], []);
    if (effect === null) throw new Error('the hall has an entrance');
    return effectLines(map, effect)[0]?.text;
  };
  const BOTH = ['connector:lift', 'connector:stairs'];

  it('come first, with their level and what they are, however late they are on the map', () => {
    const map = upstairs([
      ...[1, 2, 3, 4, 5, 6].map(room),
      { ref: 'aed', kind: 'aed', name: 'Lift lobby' },
    ]);
    expect(text(map, BOTH)).toBe(
      'On foot: 8 of 9 places can no longer be reached: Lift lobby (Level 1), Defibrillator (AED); Library; Room 1; Room 2; Room 3; Room 4 and 2 more. Nobody there can get back out.',
    );
  });

  it('are all named, more of them than the list names of the others', () => {
    const kinds = ['aed', 'first_aid', 'assembly_point'];
    const many = Array.from({ length: 8 }, (_, n) => ({
      ref: `help-${n}`,
      kind: kinds[n % 3] ?? 'aed',
      name: `Help ${n}`,
    }));
    const said = text(upstairs(many), BOTH) ?? '';
    for (const { name } of many) expect(said).toContain(`${name} (Level 1), `);
    expect(said).toContain('Help 1 (Level 1), First aid;');
    expect(said).toContain('Help 2 (Level 1), Assembly point;');
    expect(said).not.toContain('more');
  });

  it('are told apart where two of one name are on a level', () => {
    const map = upstairs([
      { ref: 'aed-east', kind: 'aed', name: 'Defibrillator' },
      { ref: 'aed-west', kind: 'aed', name: 'Defibrillator' },
    ]);
    expect(text(map, BOTH)).toContain('Defibrillator (Level 1), aed-east, Defibrillator (AED);');
    expect(text(map, BOTH)).toContain('Defibrillator (Level 1), aed-west, Defibrillator (AED);');
  });

  it('come first too where only the way out is lost', () => {
    const map = upstairs([...[1, 2, 3, 4, 5].map(room), { ref: 'a', kind: 'aed', name: 'Lobby' }]);
    const refs = ['library', ...[1, 2, 3, 4, 5].map((n) => `room-${n}`), 'a'];
    const loss = { profile: 'walk' as const, served: 8, cutOff: [], from: [] };
    const effect = {
      starts: ['entrance'],
      losses: [{ ...loss, noWayOut: refs, outBy: [{ exit: 'entrance', lost: 7 }] }],
    };
    expect(effectLines(map, effect)[0]?.text).toBe(
      'On foot: every place can still be reached, but nobody can get back out from 7 of them: Lobby (Level 1), Defibrillator (AED); Library; Room 1; Room 2; Room 3; Room 4 and 1 more.',
    );
    // Beside another list, of places that nobody can get to.
    const both = { ...loss, cutOff: ['library'], from: [{ start: 'entrance', lost: 1 }] };
    const other = { starts: ['entrance'], losses: [{ ...both, noWayOut: refs, outBy: [] }] };
    expect(effectLines(map, other)[0]?.text).toBe(
      'On foot: 1 of 8 places can no longer be reached: Library. Nobody can get back out from 7 places: Lobby (Level 1), Defibrillator (AED); Library; Room 1; Room 2; Room 3; Room 4 and 1 more.',
    );
  });

  it('are in the order of their level and name, not of the map file', () => {
    const map = upstairs(
      ['North', 'Atrium', 'Hall'].map((name) => ({ ref: `at-${name}`, kind: 'aed', name })),
    );
    expect(text(map, BOTH)).toContain(
      'Atrium (Level 1), Defibrillator (AED); Hall (Level 1), Defibrillator (AED); North (Level 1), Defibrillator (AED); Library',
    );
    // On two levels: by the level first, whatever the names. The others keep the file's order.
    const refs = ['z-up', 'library', 'a-up', 'ground'];
    const two = upstairs([
      { ref: 'z-up', kind: 'aed', name: 'Zinc' },
      { ref: 'a-up', kind: 'aed', name: 'Amber' },
      { ref: 'ground', kind: 'aed', name: 'Middle', level: 'G' },
    ]);
    const from = [{ start: 'entrance', lost: 4 }];
    const loss = { profile: 'walk' as const, served: 9, from, noWayOut: [], outBy: [] };
    const effect = { starts: ['entrance'], losses: [{ ...loss, cutOff: refs }] };
    expect(effectLines(two, effect)[0]?.text).toContain(
      ': Middle (Ground), Defibrillator (AED); Amber (Level 1), Defibrillator (AED); Zinc (Level 1), Defibrillator (AED); Library',
    );
  });
});

describe('what is said before a map with closures is deleted', () => {
  const said = (current: number, coming: number, screens: readonly string[]) =>
    closuresAtDelete({ current, coming, screens }, false);

  it('names every screen, counts the closures and says that nobody can change them', () => {
    expect(said(2, 1, ['Foyer', 'Level 2 lift'])).toEqual([
      '2 closures are in force and 1 is to come. A screen may go on leading people round what is closed now, or still send people there, and nobody can change that after the deletion. Give these screens other content.',
      'These screens were given this map: Foyer, Level 2 lift.',
    ]);
    const many = Array.from({ length: 40 }, (_, n) => `Screen ${n}`);
    expect(said(1, 0, many)[1]).toBe(`These screens were given this map: ${many.join(', ')}.`);
  });

  it('speaks of one screen and of one closure', () => {
    expect(said(1, 0, ['Foyer'])).toEqual([
      '1 closure is in force. The screen may go on leading people round what is closed now, or still send people there, and nobody can change that after the deletion. Give this screen other content.',
      'This screen was given this map: Foyer.',
    ]);
  });

  it('says of closures that are only planned that they never start there', () => {
    expect(said(0, 2, ['Foyer', 'Hall'])[0]).toBe(
      '2 closures are to come, and will not start once the map is deleted. A screen may go on sending people that way, and nobody can change that after the deletion. Give these screens other content.',
    );
    expect(said(0, 1, ['Foyer'])[0]).toBe(
      '1 closure is to come, and will not start once the map is deleted. The screen may go on sending people that way, and nobody can change that after the deletion. Give this screen other content.',
    );
  });

  it('says that no screen can be given other content while the organisation is read-only', () => {
    const lastWords = (screens: readonly string[], coming: number) =>
      closuresAtDelete({ current: 1 - coming, coming, screens }, true)[0]?.split('deletion. ')[1];
    expect(lastWords(['Foyer', 'Hall'], 0)).toBe(
      'This organisation is read-only, so these screens cannot be given other content until the licence is renewed.',
    );
    expect(lastWords(['Foyer'], 1)).toBe(
      'This organisation is read-only, so this screen cannot be given other content until the licence is renewed.',
    );
  });

  it('has nothing to say with nothing closed, or with the map on no screen', () => {
    expect(said(0, 0, ['Foyer'])).toEqual([]);
    expect(said(2, 1, [])).toEqual([]);
  });
});

describe('more than one closure of the same thing', () => {
  it('knows what is closed now and what is to be', () => {
    const closed = closedKeys([
      wayfindingClosure(1, { connectorRefs: ['LIFT'], pathRefs: ['west'] }),
      wayfindingClosure(2, { state: 'coming', connectorRefs: ['lift'], pathRefs: ['east'] }),
      wayfindingClosure(3, { state: 'ended', connectorRefs: ['stairs'] }),
    ]);
    expect([...closed]).toEqual([
      ['connector:lift', 'current'],
      ['path:west', 'current'],
      ['path:east', 'coming'],
    ]);
  });

  it('says what another closure goes on closing when this one is ended', () => {
    const one = wayfindingClosure(1, { connectorRefs: ['lift'], pathRefs: ['west'] });
    const other = (more: Parameters<typeof wayfindingClosure>[1]) =>
      stillClosed(one, [one, wayfindingClosure(2, more)]).map(({ refs, closure }) => [
        refs,
        closure.id,
      ]);
    const lift = { connectorRefs: ['Lift'], pathRefs: [] };
    expect(other(lift)).toEqual([
      [{ connectorRefs: ['Lift'], pathRefs: [] }, wayfindingClosure(2).id],
    ]);
    expect(other({ connectorRefs: ['stairs'] })).toEqual([]);
    expect(other({ ...lift, state: 'ended' })).toEqual([]);
    // One still to come opens nothing late: until then visitors are sent this way.
    expect(other({ ...lift, state: 'coming' })).toEqual([]);
    // Asked for those to come, it is named: it closes the same thing later.
    expect(
      stillClosed(one, [one, wayfindingClosure(2, { ...lift, state: 'coming' })], 'coming').map(
        ({ refs }) => refs,
      ),
    ).toEqual([{ connectorRefs: ['Lift'], pathRefs: [] }]);
    expect(stillClosed(one, [one, wayfindingClosure(2, lift)], 'coming')).toEqual([]);
  });
});

describe('what a publish does to the closures', () => {
  const changedHall = (change: (path: Record<string, unknown>, line: number[][]) => void) => {
    const document = inventedHall();
    const { features } = document['paths'] as {
      features: { properties: Record<string, unknown>; geometry: { coordinates: number[][] } }[];
    };
    for (const { properties, geometry } of features) change(properties, geometry.coordinates);
    return closureMapOf(document);
  };
  const now = closureMapOf(inventedHall());
  const west = wayfindingClosure(1, { connectorRefs: [], pathRefs: ['WEST', 'east'] });

  const LONG_HALL = 'Long hall, between Main entrance and Cafe (Ground)';
  const ENTRY = 'Path near Main entrance (Ground)';

  it('finds what the version lacks of each, and what stays closed', () => {
    const next = changedHall((path) => {
      if (path['ref'] === 'west') path['ref'] = 'west-a';
    });
    const ended = wayfindingClosure(2, { state: 'ended', pathRefs: ['west'] });
    const lift = wayfindingClosure(3, { state: 'coming' });
    const effects = closuresAtPublish([west, ended, lift], next, now);
    expect(effects).toEqual([
      { closure: west, lacks: [ENTRY], gone: [], differs: [], returns: [], stays: [LONG_HALL] },
      {
        closure: lift,
        lacks: [],
        gone: [],
        differs: [],
        returns: [],
        stays: [expect.stringContaining('ift')],
      },
    ]);
    expect(effects.map(opensAtPublish)).toEqual([true, false]);
    // A hidden path is one visitors do not have.
    const hidden = changedHall((path) => {
      if (path['ref'] === 'east') path['audience'] = 'hidden';
    });
    expect(closuresAtPublish([west], hidden, now)).toMatchObject([{ lacks: [LONG_HALL] }]);
    expect(closuresAtPublish([west, lift], now, now).some(opensAtPublish)).toBe(false);
  });

  it('finds what keeps its reference and is drawn differently, and passes a trembling digit', () => {
    const elsewhere = changedHall((path, line) => {
      if (path['ref'] === 'west') line.splice(1, 0, [135.0001, -30.0001]);
    });
    const [effect] = closuresAtPublish([west], elsewhere, now);
    expect(effect).toMatchObject({ lacks: [], differs: [ENTRY], stays: [LONG_HALL] });
    expect(effect !== undefined && opensAtPublish(effect)).toBe(true);
    const swapped = changedHall((path) => {
      if (path['ref'] === 'east') path['ref'] = 'other';
      else if (path['ref'] === 'upper') path['ref'] = 'east';
    });
    expect(closuresAtPublish([west], swapped, now)).toMatchObject([
      { differs: [`${LONG_HALL}, now Path near Library (Level 1)`] },
    ]);
    // The same way, drawn from its other end.
    const bent = (lat: number, back = false) =>
      changedHall((path, line) => {
        if (path['ref'] !== 'west') return;
        line.splice(1, 0, [135.0001, lat]);
        if (back) line.reverse();
      });
    expect(
      closuresAtPublish([west], bent(-30.0001000001, true), bent(-30.0001)).some(opensAtPublish),
    ).toBe(false);
  });

  it('with nothing to compare against, counts every one as drawn differently', () => {
    expect(closuresAtPublish([west], now, null)).toEqual([
      { closure: west, lacks: [], gone: [], differs: [ENTRY, LONG_HALL], returns: [], stays: [] },
    ]);
  });

  it('finds what the version has again that visitors’ map lacks: closed again from the publish', () => {
    // Visitors see a version without `west`, whose closure was accepted as opening; the version
    // before, which has it, is published again.
    const without = changedHall((path) => {
      if (path['ref'] === 'west') path['ref'] = 'west-a';
    });
    const [effect] = closuresAtPublish([west], now, without);
    expect(effect).toMatchObject({ lacks: [], differs: [], returns: [ENTRY], stays: [LONG_HALL] });
    expect(effect !== undefined && opensAtPublish(effect)).toBe(true);
  });

  it('finds what neither map has: visitors already go that way, and the server still asks', () => {
    const without = changedHall((path) => {
      if (path['ref'] === 'west') path['ref'] = 'west-a';
    });
    const [effect] = closuresAtPublish([west], without, without);
    expect(effect).toEqual({
      closure: west,
      lacks: [],
      gone: ['1 path'],
      differs: [],
      returns: [],
      stays: [LONG_HALL],
    });
    expect(effect !== undefined && opensAtPublish(effect)).toBe(true);
  });

  it('says what the standing closures cut off on the version, planned ones too', () => {
    const stairs = wayfindingClosure(1, { connectorRefs: ['stairs'] });
    const planned = wayfindingClosure(2, { state: 'coming' });
    const harms = (effect: ReturnType<typeof standingEffect>) =>
      effect === null || effect === 'nothing'
        ? effect
        : effectLines(now, effect).map(({ harm }) => harm);
    // The stairs alone leave the lift; with the lift planned as well, nobody gets up.
    expect(harms(standingEffect(now, [stairs], []))).toEqual([false, false]);
    expect(harms(standingEffect(now, [stairs, planned], []))).toEqual([true, true]);
    // On a version without the lift, the stairs were the last way.
    const noLift = inventedHall();
    const connectors = noLift['connectors'] as { features: { properties: { ref: string } }[] };
    connectors.features = connectors.features.filter(({ properties }) => properties.ref !== 'lift');
    expect(harms(standingEffect(closureMapOf(noLift), [stairs], []))?.[0]).toBe(true);
    // Nothing of the version is closed: an ended closure, and one of what the version lacks.
    const ended = wayfindingClosure(3, { state: 'ended' });
    const gone = wayfindingClosure(4, { connectorRefs: [], pathRefs: ['gone'] });
    expect(standingEffect(now, [ended, gone], [])).toBe('nothing');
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

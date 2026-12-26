/**
 * The search of the phone page and the kiosk (docs/wayfinding-kiosk-design.md section 4.3). What
 * the phone page finds is held by its own tests (apps/wayfinding-web/src/core/places.test.ts);
 * here is what the kiosk adds, since it has no punctuation keys.
 */
import { describe, expect, it } from 'vitest';
import { wayfindingPlaceSearch } from './wayfinding-search.ts';

const place = (ref: string, name: string, code: string | null = null) => ({ ref, name, code });
const PLACES = [
  place('a', 'Lab 3.14', '3.14'),
  place('b', 'H&M'),
  place('c', 'Hmong Library'),
  place('d', 'Ohm Room'),
  place('e', 'Room 12', 'B-12'),
  place('f', 'Café Élan'),
  place('g', 'Dock 10'),
  place('h', 'Dock 2'),
];
const phone = wayfindingPlaceSearch(PLACES);
const kiosk = wayfindingPlaceSearch(PLACES, { joined: true });
const refs = (result: { matches: readonly { ref: string }[] }) =>
  result.matches.map((match) => match.ref);

describe('the search, as the kiosk asks it', () => {
  it('finds a name or a code whose punctuation could not be typed; the phone page’s does not', () => {
    expect(refs(kiosk('314'))).toEqual(['a']);
    expect(refs(phone('314'))).toEqual([]);
    expect(refs(kiosk('B12'))).toEqual(['e']);
    expect(refs(kiosk('ROOM 1 2'))).toEqual(['e']);
  });

  it('ranks such a match last, unless the whole name or code is what was typed', () => {
    // "H&M" is the whole of it; "Hmong" starts with it; "Ohm" only holds it.
    expect(refs(kiosk('HM'))).toEqual(['b', 'c', 'd']);
    // "Dock 2": the name. "Dock 10" does not hold it, joined or not.
    expect(refs(kiosk('DOCK2'))).toEqual(['h']);
    const both = wayfindingPlaceSearch([place('x', 'AB-C hall'), place('y', 'The abc')], {
      joined: true,
    });
    expect(refs(both('ABC'))).toEqual(['y', 'x']);
  });

  it('finds everything the phone page finds, in the same order, before what it adds', () => {
    for (const query of ['dock', 'cafe elan', 'ROOM', 'm', '12', '1', 'li hm', ' ', '']) {
      const found = refs(phone(query));
      expect(refs(kiosk(query)).slice(0, found.length), query).toEqual(found);
    }
  });

  it('sorts equal matches as people count, and lists at most the limit', () => {
    expect(refs(kiosk('DOCK'))).toEqual(['h', 'g']);
    expect(kiosk('DOCK', 1)).toEqual({ matches: [PLACES[7]], total: 2 });
  });
});

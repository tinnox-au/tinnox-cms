// The search over a map's places, shared by the phone page and the kiosk so that the two cannot
// find different places for the same words (docs/wayfinding-kiosk-design.md section 4.3; plan
// record 14.21, choice 1). It reads the places it is given and asks nothing of anyone.

import { wayfindingByName } from './wayfinding-by-name.ts';
import {
  wayfindingEmergencyMatch,
  wayfindingEmergencyNamesNoKind,
  wayfindingEmergencyRank,
} from './wayfinding-emergency.ts';

export { wayfindingByName };

/** What the search reads of a place. */
export interface WayfindingSearchable {
  readonly ref: string;
  readonly name: string;
  readonly code: string | null;
  /** Its kind: an emergency place is found by what people call it too. */
  readonly kind?: string;
}

/** Letters and digits only, lower case, no accents, one space between words. */
export function normaliseWayfindingSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The most places a search lists at once. */
export const WAYFINDING_SEARCH_LIMIT = 30;

export interface WayfindingSearchResult<P> {
  readonly matches: readonly P[];
  /** How many places matched, which may be more than are listed. */
  readonly total: number;
}

const joinedUp = (normal: string): string => normal.replaceAll(' ', '');

/**
 * A search over `places`, whose names are made ready once here. It gives the places whose name or
 * code contains every word of the query (capitals, accents and punctuation ignored), best matches
 * first, then by name. An empty query matches nothing.
 *
 * With `joined` (the kiosk, whose keyboard has no punctuation) a place also matches when the
 * query with its spaces taken out is found in its name or its code with everything but letters
 * and digits taken out: "314" finds "3.14". Such a match comes after every other, unless it is
 * the whole name or code, which ranks as an exact one.
 *
 * An emergency place is also found by what people call its kind ("defib", "first aid"), whatever
 * its name is, and stands before an equal match that is none (wayfinding-emergency.ts). The one
 * exception is a search that says "emergency" and no kind: a place found by its kind alone then
 * stands after every place whose name holds the word whole, and after an equal match by name, so
 * that the Emergency Department is listed first, however many defibrillators there are. "aed" or
 * "evacuation" still give the defibrillators and the assembly points first.
 */
export function wayfindingPlaceSearch<P extends WayfindingSearchable>(
  places: readonly P[],
  options: { readonly joined?: boolean } = {},
): (query: string, limit?: number) => WayfindingSearchResult<P> {
  const ready = places.map((place) => {
    const name = normaliseWayfindingSearch(place.name);
    const code = place.code === null ? '' : normaliseWayfindingSearch(place.code);
    return { place, name, code, joined: options.joined === true ? [name, code].map(joinedUp) : [] };
  });

  /** 0 is the best match; null is none. */
  const byName = (
    { name, code, joined }: (typeof ready)[number],
    query: string,
    words: readonly string[],
  ): number | null => {
    const together = joinedUp(query);
    if (joined.includes(together)) return 0;
    const haystack = `${name} ${code}`;
    if (!words.every((word) => haystack.includes(word))) {
      return joined.some((text) => text.includes(together)) ? 4 : null;
    }
    if (code !== '' && code === query) return 0;
    if (name === query) return 0;
    if (name.startsWith(query)) return 1;
    if (name.split(' ').some((part) => part.startsWith(words[0] ?? ''))) return 2;
    return 3;
  };
  const score = (entry: (typeof ready)[number], query: string, words: readonly string[]) => {
    const named = byName(entry, query, words);
    const own = `${entry.name} ${entry.code}`;
    const called = wayfindingEmergencyMatch(entry.place.kind ?? '', own, query);
    const value = named === null || called === null ? (named ?? called) : Math.min(named, called);
    const parts = entry.name.split(' ');
    const whole = named !== null && words.every((word) => parts.includes(word));
    // By its name's whole words: before 0, and among themselves as the name alone ranks them.
    return { value, byKind: named === null, first: whole ? named - 3 : value };
  };

  return (query, limit = WAYFINDING_SEARCH_LIMIT) => {
    const normal = normaliseWayfindingSearch(query);
    if (normal === '') return { matches: [], total: 0 };
    const words = normal.split(' ');
    const scored = ready.flatMap((entry) => {
      const { value, byKind, first } = score(entry, normal, words);
      return value === null || first === null ? [] : [{ place: entry.place, value, byKind, first }];
    });
    const anyKind = wayfindingEmergencyNamesNoKind(normal) && scored.some(({ byKind }) => byKind);
    const rank = anyKind ? 'first' : 'value';
    scored.sort(
      (a, b) =>
        a[rank] - b[rank] ||
        (anyKind ? Number(a.byKind) - Number(b.byKind) : 0) ||
        wayfindingEmergencyRank(a.place.kind ?? '') - wayfindingEmergencyRank(b.place.kind ?? '') ||
        wayfindingByName.compare(a.place.name, b.place.name) ||
        wayfindingByName.compare(a.place.ref, b.place.ref),
    );
    return { matches: scored.slice(0, limit).map((entry) => entry.place), total: scored.length };
  };
}

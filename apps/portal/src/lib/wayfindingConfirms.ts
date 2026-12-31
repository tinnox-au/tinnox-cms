/**
 * What a member confirms by name before a publish, in their words (DEC-63;
 * docs/wayfinding-map-drawing-design.md, "What the server refuses" and "When the only other way is
 * closed"): the ways newly free of steps and what happens to the emergency places. The server
 * works out the same with the same function (`wayfindingPublishReview`). Pure functions, no DOM.
 */
import {
  WAYFINDING_PUBLISH_MAX_CONFIRMS,
  wayfindingRefKey,
  type WayfindingClosureDto,
  type WayfindingCoordinate,
  type WayfindingEmergencyKind,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import {
  WAYFINDING_ENTRANCE_KINDS,
  wayfindingMapMetres,
  wayfindingNoticeChanges,
  wayfindingNoticeRefuses,
  wayfindingPublishReview,
  wayfindingReviewRefs,
  type CheckedWayfindingMap,
  type WayfindingEmergencyNotice,
  type WayfindingReviewRefs,
} from '@tinnox/domain';
import { emergencyMark, lostPlaceLabeller, passedCheck, type PublicPreview } from './wayfinding.ts';
import { zoneTime } from './wayfindingClosures.ts';
import { awayFrom, PLACE_KIND_LABELS } from './wayfindingPlaces.ts';
import { wayKey, wayNames } from './wayfindingWays.ts';

/** Up to this many walks of one level are ticked one by one; more get one tick for the level. */
export const WALKS_TICKED_EACH = 10;

/** One tick: what it says, and what it is remembered by. */
export interface ConfirmLine {
  readonly key: string;
  readonly label: string;
}
/** A tick about an emergency place, with what the publish does to it. */
export interface EmergencyLine extends ConfirmLine {
  readonly says: readonly string[];
}

/** The walks of one level that are newly free of steps. */
export interface ConfirmLevel {
  readonly ref: string;
  readonly name: string;
  /** By `wayKey`; `n` is the number the walk has in the list and on the picture. */
  readonly walks: readonly (ConfirmLine & { readonly n: number })[];
  /** The one tick for all of them, or null where each has its own. */
  readonly tick: string | null;
}

export interface PublishAsks {
  readonly map: CheckedWayfindingMap['map'];
  /** From the lowest up, those with such walks alone. */
  readonly levels: readonly ConfirmLevel[];
  /** Lifts, ramps, travelators and doors newly free of steps, by `wayKey`. */
  readonly connectors: readonly ConfirmLine[];
  /** The emergency places that change, or a way to them. */
  readonly emergency: readonly EmergencyLine[];
  /** Those with every way closed for a time: confirmed apart. */
  readonly closed: readonly EmergencyLine[];
  /** Those nobody could walk to: nothing can be published while there is one. */
  readonly noWay: readonly EmergencyLine[];
  /** Whether those stand there because nobody can say, on a map too crowded to ask. */
  readonly wayUnknown: boolean;
  /** Every tick the publish needs. */
  readonly ticks: readonly string[];
  /** What the request says once each is ticked. */
  readonly refs: WayfindingReviewRefs;
  /** More references than one request may hold. */
  readonly tooMany: boolean;
}

const KIND_WORDS: { readonly [K in WayfindingEmergencyKind]: string } = {
  aed: 'defibrillator',
  first_aid: 'first aid point',
  assembly_point: 'assembly point',
};
const wordOf = (kind: WayfindingPlaceKindV2): string =>
  kind in KIND_WORDS ? KIND_WORDS[kind as WayfindingEmergencyKind] : 'place';

/**
 * What a version is compared with, for the words: what visitors see `now` (or nothing, on a first
 * publish), what they saw `last` while the map is withdrawn, or nothing because it was `unread`.
 */
export type ComparedWith = 'now' | 'last' | 'unread';

/** What the words of an emergency place depend on besides the place itself. */
interface WordsAbout {
  readonly against?: ComparedWith;
  /** From where it is judged who can get there. */
  readonly from?: string;
  /** Whether any closure is in force or to come: what is counted leaves them out. */
  readonly closures?: boolean;
}

/** What happens to one emergency place, sentence by sentence. `was` and `will`: its use on each map. */
export function emergencyWords(
  { kind, changes, unsure, noWay, noSteps, lastOfKind, without }: WayfindingEmergencyNotice,
  was: WayfindingPlaceKindV2 | null,
  will: WayfindingPlaceKindV2 | null,
  { against = 'now', from = 'from an entrance', closures = false }: WordsAbout = {},
): string[] {
  const has = (change: (typeof changes)[number]) => changes.includes(change);
  const lost = noSteps === 'lost';
  const last = against === 'last';
  const theirMap = `the map visitors ${last ? 'saw last' : 'see now'}`;
  return [
    ...(noSteps !== null && lastOfKind
      ? [
          `No ${wordOf(kind)} on this map can be reached ${from} without steps${lost && was === kind ? ' any more' : ''}.`,
        ]
      : []),
    ...(noSteps === null
      ? []
      : [
          lost
            ? `People who cannot use steps can no longer get there ${from}.`
            : `People who cannot use steps cannot get there ${from}.`,
          'A walk that was drawn again is not free of steps until someone marks it.',
          'If the way is shut only for a time, close it. Do not change the map.',
        ]),
    ...(has('new')
      ? [
          against === 'unread'
            ? 'What visitors see could not be read, so it counts as new to them.'
            : last
              ? `It was not on ${theirMap}.`
              : 'Visitors do not see it now.',
        ]
      : []),
    ...(has('gone')
      ? [
          last
            ? `It was on ${theirMap}, and is not on this one.`
            : 'Visitors will not see it any more.',
        ]
      : []),
    ...(has('use') && was !== null && will !== null
      ? [
          `Visitors ${last ? 'saw' : 'see'} it as ${PLACE_KIND_LABELS[was]}${last ? '' : ' now'}, and will see it as ${PLACE_KIND_LABELS[will]}.`,
        ]
      : []),
    ...(has('moved') ? ['It moves.'] : []),
    ...(has('level') ? ['It changes to another level.'] : []),
    ...(has('way') ? ['A way to it changes.'] : []),
    ...(noWay === 'before' ? [`Nobody can walk to it ${from}, as on ${theirMap}.`] : []),
    ...(unsure === null
      ? []
      : [
          `We could not check whether its way changed: ${
            unsure === 'too_large'
              ? 'the map is too large.'
              : `an entrance, or every other place, is not the same as on ${theirMap}.`
          }`,
        ]),
    ...(without === null && !has('gone')
      ? ['We could not count the public places with no way to it: the map is too large.']
      : []),
    ...(without === null || without.of === 0
      ? []
      : [
          (closures ? 'When nothing is closed: ' : '') +
            (without.walk + without.stepFree === 0
              ? `${closures ? 'every' : 'Every'} other public place has a way to it, also without steps.`
              : `${closures ? 'other' : 'Other'} public places with no way to it on foot: ${String(without.walk)} of ${String(without.of)}. With no way without steps: ${String(without.stepFree)} of ${String(without.of)}.`),
        ]),
  ];
}

/** When every way to an emergency place is closed, sentence by sentence, in the site's zone. */
export function closedOffWords(
  { closed, kind, name }: WayfindingEmergencyNotice,
  zone: string,
): string[] {
  if (closed === 'unsure') return ['We could not check whether closures cut it off.'];
  const at = (ms: number) => zoneTime(new Date(ms).toISOString(), zone);
  return closed.map(
    ({ profile, from, until }) =>
      `From ${from === null ? 'this publish' : at(from)} until at least ${at(until)} ${
        profile === 'walk' ? 'nobody can walk to' : 'people who cannot use steps cannot get to'
      } the ${wordOf(kind)} “${name}”: every way there${
        profile === 'walk' ? '' : ' without steps'
      } is closed.`,
  );
}

type Path = CheckedWayfindingMap['map']['paths']['features'][number];

type Line = readonly Readonly<WayfindingCoordinate>[];

/** Labels, each that another of the list has as well with what `more` says of the way beside it. */
function toldApart(labels: readonly string[], more: (index: number) => readonly string[]) {
  const said = new Map<string, number>();
  for (const label of labels) said.set(label, (said.get(label) ?? 0) + 1);
  return labels.map((label, index) => {
    const facts = said.get(label) === 1 ? [] : more(index);
    return facts.length === 0
      ? label
      : `${label}${label.includes('): ') ? ',' : ':'} ${facts.join(', ')}`;
  });
}

/** Where on `level` a point is, from the place nearest to it: "3.2 m north-east of Pool". */
type Beside = (level: string, at: Readonly<WayfindingCoordinate>) => string | null;

/** How long a walk is, and where half way along it is. */
function lengthAndMiddle(
  { geometry, properties: { level } }: Path,
  { pointOf }: ReturnType<typeof wayfindingMapMetres>,
  beside: Beside,
): string[] {
  const at: Line = geometry.coordinates;
  const points = at.map(pointOf);
  const pieces = points.slice(1).map(({ eastM, northM }, n) => {
    const from = points[n] ?? { eastM, northM };
    return Math.hypot(eastM - from.eastM, northM - from.northM);
  });
  const long = pieces.reduce((sum, piece) => sum + piece, 0);
  let [n, left] = [0, long / 2];
  while (n < pieces.length - 1 && left > (pieces[n] ?? 0)) left -= pieces[n++] ?? 0;
  const [a, b, part] = [at[n], at[n + 1], left / (pieces[n] || 1)];
  if (a === undefined || b === undefined) return [];
  const middle = beside(level, [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part]);
  return [`${long.toFixed(1)} m long`, ...(middle === null ? [] : [`its middle ${middle}`])];
}

/**
 * The time a review counts from. The server's reading says which closures are in force, so the
 * clock of this computer, which may be wrong, is not asked: from the latest start among those on,
 * what is closed is what is closed now.
 */
const countedFrom = (closures: readonly WayfindingClosureDto[]): number =>
  Math.max(
    0,
    ...closures
      .filter(({ state }) => state === 'current')
      .map(({ startsAt }) => Date.parse(startsAt)),
  );

/**
 * What a publish of `next` asks, against `before`, the public part visitors have or had last (null:
 * none, or it could not be read: `against` says which), with the closures of the map.
 */
export function publishAsks(
  next: PublicPreview,
  before: PublicPreview | null,
  closures: readonly WayfindingClosureDto[],
  zone: string,
  against: ComparedWith = 'now',
): PublishAsks {
  const { checked } = passedCheck(next.part);
  const open = closures.filter(({ state }) => state !== 'ended');
  const review = wayfindingPublishReview(
    checked,
    before === null ? null : passedCheck(before.part).checked,
    open.map(({ startsAt, endsAt, pathRefs, connectorRefs }) => ({
      startsAt: Date.parse(startsAt),
      endsAt: Date.parse(endsAt),
      pathRefs,
      connectorRefs,
    })),
    countedFrom(open),
  );
  const { map } = checked;
  const [names, metres] = [wayNames(map), wayfindingMapMetres(map)];
  const asked = new Set(review.walks);
  const beside: Beside = (level, at) => {
    const place = names.nearestPlace(level, at);
    return place === null
      ? null
      : `${awayFrom(metres.pointOf(place.at), metres.pointOf(at))} of ${place.name}`;
  };
  const led = (name: string, leads: string) =>
    `${name}${leads === 'both ways' ? '' : `: ${leads}`}`;
  const levels = names.levels.flatMap(({ ref, name }): ConfirmLevel[] => {
    const paths = map.paths.features.filter(
      ({ properties }, index) => asked.has(index) && properties.level === ref,
    );
    const labels = toldApart(
      paths.map((path) => led(names.path(path), names.pathLeads(path))),
      (index) =>
        paths.slice(index, index + 1).flatMap((path) => lengthAndMiddle(path, metres, beside)),
    );
    const walks = paths.map((path, index) => ({
      key: wayKey(path),
      n: index + 1,
      label: labels[index] ?? '',
    }));
    if (walks.length === 0) return [];
    return [{ ref, name, walks, tick: walks.length > WALKS_TICKED_EACH ? `level:${ref}` : null }];
  });
  const risers = review.connectors.flatMap((index) => map.connectors.features[index] ?? []);
  const riserNames = risers.map((one) => led(names.connector(one), names.connectorLeads(one)));
  /** Where each is, floor by floor from the lowest; null on one with no public place. */
  const riserPoints = risers.map(({ geometry, properties }) =>
    properties.levels
      .map((level, n) => ({ level, at: geometry.coordinates[n] }))
      .sort((one, two) => names.byLevel(one.level, two.level))
      .map(({ level, at }) => {
        const from = at === undefined ? null : beside(level, at);
        return from === null ? null : `on ${names.levelName(level)} ${from}`;
      }),
  );
  const riserLabels = toldApart(riserNames, (index) => {
    const own = riserPoints[index] ?? [];
    const alike = riserPoints.filter((_, n) => riserNames[n] === riserNames[index]);
    const saidOn = (floors: readonly number[]) => floors.flatMap((n) => own[n] ?? []);
    // The floors where they differ, as many as it takes until no other reads like this one.
    const differ = [...own.keys()].filter((n) => new Set(alike.map((one) => one[n])).size > 1);
    const last = differ.findIndex(
      (_, count) =>
        alike.filter((one) => differ.slice(0, count + 1).every((n) => one[n] === own[n])).length <
        2,
    );
    const said = saidOn(last < 0 ? differ : differ.slice(0, last + 1));
    return said.length > 0 ? said : saidOn([...own.keys()]).slice(0, 1);
  });
  const connectors = risers.map((one, index) => ({
    key: wayKey(one),
    label: riserLabels[index] ?? '',
  }));

  const byRef = (places: PublicPreview['places']) =>
    new Map(places.map((place) => [wayfindingRefKey(place.ref), place]));
  const [nextPlaces, seenPlaces] = [byRef(next.places), byRef(before?.places ?? [])];
  const labelOf = lostPlaceLabeller(next.places, before?.places ?? []);
  // A map that shows no entrance is judged from the places that reach one another, the most of them.
  const from = map.places.features.some(({ properties: { kind } }) =>
    WAYFINDING_ENTRANCE_KINDS.includes(kind),
  )
    ? 'from an entrance'
    : 'from the main part of the map';
  const lines = review.emergency.map((notice) => {
    const ref = wayfindingRefKey(notice.ref);
    const [will, was] = [nextPlaces.get(ref), seenPlaces.get(ref)];
    const place = will ?? was;
    return {
      ref,
      notice,
      label: `${place === undefined ? notice.name : labelOf(place)}${emergencyMark(notice.kind)}`,
      says: emergencyWords(notice, was?.kind ?? null, will?.kind ?? null, {
        against,
        from,
        closures: open.length > 0,
      }),
    };
  });
  const noWay = lines
    .filter(({ notice }) => wayfindingNoticeRefuses(notice))
    .map(({ ref, label, notice }) => ({
      key: `no-way:${ref}`,
      label,
      says: [
        notice.noWay === 'unsure'
          ? 'This map has too many walks and places close together. Take out some of them.'
          : notice.noWay === 'lost'
            ? 'Draw the way again, or hide this place.'
            : `No walk leads to this place yet. Draw one, or keep the place hidden.${
                against === 'unread'
                  ? ' Or read again what visitors see: it may have been so before.'
                  : ''
              }`,
      ],
    }));
  const emergency = lines
    .filter(({ notice }) => !wayfindingNoticeRefuses(notice) && wayfindingNoticeChanges(notice))
    .map(({ ref, label, says }) => ({ key: `emergency:${ref}`, label, says }));
  const closed = lines.flatMap(({ ref, label, notice }) => {
    const says = closedOffWords(notice, zone);
    // Remembered by its words too: read again with other times, it is confirmed anew.
    return says.length === 0 ? [] : [{ key: `closed:${ref}:${says.join(' ')}`, label, says }];
  });
  const refs = wayfindingReviewRefs(checked, review);
  return {
    map,
    levels,
    connectors,
    emergency,
    closed,
    noWay,
    wayUnknown: review.emergency.some(({ noWay }) => noWay === 'unsure'),
    ticks: [
      ...levels.flatMap(({ tick, walks }) =>
        tick === null ? walks.map(({ key }) => key) : [tick],
      ),
      ...[...connectors, ...emergency, ...closed].map(({ key }) => key),
    ],
    refs,
    tooMany:
      refs.walks.length + refs.connectors.length + refs.emergency.length + refs.closedOff.length >
      WAYFINDING_PUBLISH_MAX_CONFIRMS,
  };
}

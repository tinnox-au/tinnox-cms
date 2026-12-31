// What a visitor's session on a touch kiosk shows, and what a touch can ask for (CMS-118;
// docs/wayfinding-kiosk-design.md sections 3 and 11.2). The kiosk engine of @tinnox/domain works
// out the view; the drawing of @tinnox/app-render draws it and hands back actions; the player's
// driver carries both. The drawing imports contracts only, so what the two share lives here.
//
// The rules (section 11.2):
// 1. Plain data, no functions. A string that comes from the map is always inside `{ map }`: text
//    from outside, set as text and nothing else. Words of ours are a closed id the drawing has
//    its words for, or, in a step's sentence, a part `{ own }`. The one other string is `typed`,
//    which holds the kiosk's own 37 characters only.
// 2. Every control the drawing may show is here with the action it sends. An action of null is a
//    control that cannot be used now: drawn as such (a key when the box is full) or left out, and
//    a touch on it is a touch on no control.
// 3. The drawing sends back an action of the view it was last given, the same value.
// 4. The route to draw is `WayfindingScreenRoute`, in the metres of `map`.
import { z } from 'zod';
import { WAYFINDING_NEAREST_KINDS } from './wayfinding-emergency.ts';
import type { WayfindingScreenRoute, WayfindingScreenView } from './wayfinding-screen-view.ts';
import {
  WayfindingCategoryV2Schema,
  WayfindingPlaceKindV2Schema,
  WayfindingRefSchema,
} from './wayfinding-v2.ts';

/**
 * The keys that add a character, row by row as they are drawn (section 4.2): the digits, then
 * QWERTY. The last row ends with the space; "Delete" stands beside it and is an action of its own.
 */
export const WAYFINDING_KIOSK_KEY_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M', ' '],
] as const;
export type WayfindingKioskKey = (typeof WAYFINDING_KIOSK_KEY_ROWS)[number][number];
export const WayfindingKioskKeySchema = z.enum(WAYFINDING_KIOSK_KEY_ROWS.flat());

/** The most characters the box takes. */
export const WAYFINDING_KIOSK_MAX_TYPED = 24;
/** The most places a search lists, as on the phone page. A group lists all of its places. */
export const WAYFINDING_KIOSK_MAX_MATCHES = 30;
/** How long "Are you still there?" stands before the session ends, in seconds. */
export const WAYFINDING_KIOSK_WARNING_SECONDS = 20;

/**
 * A group of the directory: the emergency places (wayfinding-emergency.ts), a category, or a kind
 * of place for the places with no category.
 */
export const WayfindingKioskGroupSchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('emergency') }).strict(),
  z.object({ by: z.literal('category'), category: WayfindingCategoryV2Schema }).strict(),
  z.object({ by: z.literal('kind'), kind: WayfindingPlaceKindV2Schema }).strict(),
]);
export type WayfindingKioskGroup = Readonly<z.infer<typeof WayfindingKioskGroupSchema>>;

const plain = <K extends string>(kind: K) => z.object({ kind: z.literal(kind) }).strict();
const openSchema = plain('open');
const keySchema = z.object({ kind: z.literal('key'), key: WayfindingKioskKeySchema }).strict();
const deleteSchema = plain('delete');
const clearSchema = plain('clear');
const groupSchema = z
  .object({ kind: z.literal('group'), group: WayfindingKioskGroupSchema })
  .strict();
const allGroupsSchema = plain('all_groups');
const listNextSchema = plain('list_next');
const listPreviousSchema = plain('list_previous');
const placeSchema = z.object({ kind: z.literal('place'), ref: WayfindingRefSchema }).strict();
const levelSchema = z.object({ kind: z.literal('level'), ref: WayfindingRefSchema }).strict();
const stepsNextSchema = plain('steps_next');
const stepsPreviousSchema = plain('steps_previous');
const avoidStepsSchema = z.object({ kind: z.literal('avoid_steps'), on: z.boolean() }).strict();
const backSchema = plain('back');
const doneSchema = plain('done');
const staySchema = plain('stay');

/** Everything a touch on a control can ask for: a closed list (section 11.2). */
export const WayfindingKioskActionSchema = z.discriminatedUnion('kind', [
  openSchema,
  keySchema,
  deleteSchema,
  clearSchema,
  groupSchema,
  allGroupsSchema,
  listNextSchema,
  listPreviousSchema,
  placeSchema,
  levelSchema,
  stepsNextSchema,
  stepsPreviousSchema,
  avoidStepsSchema,
  backSchema,
  doneSchema,
  staySchema,
]);
export type WayfindingKioskAction = Readonly<z.infer<typeof WayfindingKioskActionSchema>>;

/** Text of the map: from outside. */
const mapTextSchema = z.object({ map: z.string() }).strict();
export type WayfindingKioskMapText = Readonly<z.infer<typeof mapTextSchema>>;

/** A piece of a step's sentence: our own words, or a name of the map. */
const partSchema = z.union([z.object({ own: z.string() }).strict(), mapTextSchema]);
export type WayfindingKioskPart = Readonly<z.infer<typeof partSchema>>;

/**
 * Where a list stands. The view holds the whole list and the drawing cuts it into pages of what
 * fits, since only it can measure (three rows of a list, or six in two columns; as many steps as
 * have room). `page` counts from 0; one past the last is drawn as the last. "Previous" shows when
 * `previous` is not null; "More" when `next` is not null and the drawing has a page after this one.
 */
const pageSchema = <N extends z.ZodType, P extends z.ZodType>(next: N, previous: P) =>
  z
    .object({
      page: z.number().int().nonnegative(),
      next: next.nullable(),
      previous: previous.nullable(),
    })
    .strict();

const groupRowSchema = z
  .object({
    group: WayfindingKioskGroupSchema,
    /** How many places the group holds. */
    count: z.number().int().positive(),
    action: groupSchema,
  })
  .strict();
export type WayfindingKioskGroupRow = Readonly<z.infer<typeof groupRowSchema>>;

const placeRowSchema = z
  .object({
    name: mapTextSchema,
    level: mapTextSchema,
    landmark: mapTextSchema.optional(),
    action: placeSchema,
  })
  .strict();
export type WayfindingKioskPlaceRow = Readonly<z.infer<typeof placeRowSchema>>;

const listSchema = z.discriminatedUnion('of', [
  z
    .object({
      of: z.literal('groups'),
      /** True when letters are typed and no place matches: "No place matches", then the groups. */
      noMatch: z.boolean(),
      /**
       * The way to the nearest place of a kind, one touch each, before the groups; an action of
       * null when none can be reached, or, when `unsure`, none was found and not all were tried.
       * Both are judged with nothing closed, whatever is closed: a place that only a way without
       * steps reaches then has null, though it is given that way once something is closed.
       * Absent on a map with none, and under "No place matches".
       */
      nearest: z
        .array(
          z
            .object({
              kind: z.enum(WAYFINDING_NEAREST_KINDS),
              action: placeSchema.nullable(),
              unsure: z.literal(true).optional(),
            })
            .strict(),
        )
        .readonly()
        .optional(),
      rows: z.array(groupRowSchema).readonly(),
    })
    .strict(),
  z
    .object({
      of: z.literal('places'),
      /** The group whose places these are, or null for what the typed letters match. */
      group: WayfindingKioskGroupSchema.nullable(),
      /** More places match than are listed: "Keep typing to see fewer places." ends the list. */
      more: z.boolean(),
      rows: z.array(placeRowSchema).readonly(),
    })
    .strict(),
]);
export type WayfindingKioskList = Readonly<z.infer<typeof listSchema>>;

/**
 * "Are you still there?", over Find or Route. The screen under it is dimmed and none of its
 * controls works but "Done": a touch on any of the others is a touch on no control.
 */
const warningSchema = z
  .object({
    secondsLeft: z.number().int().min(0).max(WAYFINDING_KIOSK_WARNING_SECONDS),
    stay: staySchema,
  })
  .strict();
export type WayfindingKioskWarning = Readonly<z.infer<typeof warningSchema>>;

/** The engine's own map, which has no schema: only that it is there is checked. */
const screenMapSchema = z.custom<WayfindingScreenView>(
  (value) => typeof value === 'object' && value !== null,
);
const routeLineSchema = z.custom<WayfindingScreenRoute>(
  (value) => typeof value === 'object' && value !== null,
);

const restViewSchema = z
  .object({
    screen: z.literal('rest'),
    /**
     * The resting view of phase 3: the map, its directory and the link's code. A session's `map` is
     * the same object in every view, so the drawing may tell by identity that the map has not
     * changed. This one is that object too until closures change the directory, and then another
     * only when they change it again.
     */
    map: screenMapSchema,
    /** What a touch anywhere in the map item's box sends. */
    open: openSchema,
  })
  .strict();

const findViewSchema = z
  .object({
    screen: z.literal('find'),
    map: screenMapSchema,
    /** The typed letters, capitals, digits and spaces; empty, the box shows its hint. */
    typed: z.string().max(WAYFINDING_KIOSK_MAX_TYPED),
    /** The box is full: every key's action is null, and the box says so. */
    full: z.boolean(),
    /** The keys as `WAYFINDING_KIOSK_KEY_ROWS` lays them out. */
    keys: z
      .array(
        z
          .array(z.object({ key: WayfindingKioskKeySchema, action: keySchema.nullable() }).strict())
          .readonly(),
      )
      .readonly(),
    /** Null when nothing is typed. */
    delete: deleteSchema.nullable(),
    /** Null, and not shown, under five letters. */
    clear: clearSchema.nullable(),
    /** Null, and not shown, outside a group. */
    allGroups: allGroupsSchema.nullable(),
    list: listSchema,
    listPage: pageSchema(listNextSchema, listPreviousSchema),
    done: doneSchema,
    warning: warningSchema.nullable(),
  })
  .strict();

const routeSchema = z
  .object({
    /** Whole minutes, at least one. */
    minutes: z.number().int().positive(),
    /** Metres, rounded as the steps round them. */
    metres: z.number().positive(),
    /** The line on every level; the same object until the route changes. */
    line: routeLineSchema,
    /** The levels the route crosses, in its order, each once; exactly one is `showing`. */
    levels: z
      .array(
        z
          .object({
            ref: WayfindingRefSchema,
            name: mapTextSchema,
            shortName: mapTextSchema,
            showing: z.boolean(),
            action: levelSchema,
          })
          .strict(),
      )
      .min(1)
      .readonly(),
    /** The steps of the level that is showing, each a sentence in parts. */
    steps: z.array(z.array(partSchema).readonly()).readonly(),
    stepsPage: pageSchema(stepsNextSchema, stepsPreviousSchema),
  })
  .strict();
export type WayfindingKioskRoute = Readonly<z.infer<typeof routeSchema>>;

const routeViewSchema = z
  .object({
    screen: z.literal('route'),
    map: screenMapSchema,
    /** The destination: a place of `map`, on the level `levelRef`. */
    to: z
      .object({
        ref: WayfindingRefSchema,
        name: mapTextSchema,
        level: mapTextSchema,
        levelRef: WayfindingRefSchema,
      })
      .strict(),
    /**
     * Null when no route reaches it: "There is no route to this place from here." With
     * `avoidSteps.on`, only no step-free route: the visitor may switch that off.
     */
    route: routeSchema.nullable(),
    /**
     * Something on the way that was shown has been closed, and `route` is another: "This route has
     * changed. A path on it was closed." It goes at the next touch of a control that changes the
     * visit, when nothing on the map is closed any more, when no route is left, and when another
     * is shown though nothing on this one was closed: its place cannot be reached any more.
     */
    changed: z.literal(true).optional(),
    /**
     * The nearest of a kind was asked for, and the way to it is closed. With `closed`, the route
     * leads to another, and `closed` is the nearest with nothing closed. With `stepFree` it is
     * only the nearest without steps: another may be nearer by steps, and `to` may even be that
     * one. And `to` stays while its way is open, though a nearer one has opened since. So words
     * for it must call neither `closed` the nearest of all nor `to` the next one.
     * Without `closed`, `route` is null: none of the kind can be reached, not even by steps, or
     * with `unsure`, none was found among the many that were asked for.
     * Never there for a place chosen by its name, nor when a new choice would lead to the nearest
     * again and `to` still leads to another, until that choice.
     */
    nearest: z
      .object({
        kind: z.enum(WAYFINDING_NEAREST_KINDS),
        closed: z
          .object({ name: mapTextSchema, level: mapTextSchema, stepFree: z.boolean() })
          .strict()
          .optional(),
        unsure: z.literal(true).optional(),
      })
      .strict()
      .optional(),
    /** Null with no route at all: the control is then left out. */
    avoidSteps: z
      .object({
        on: z.boolean(),
        /**
         * Null when `on` is false and there is no step-free route, which the screen then says, but
         * for `unsure`.
         */
        action: avoidStepsSchema.nullable(),
        /**
         * The nearest of a kind was asked for, and no step-free route was found among the many
         * places tried: there may be one, so the screen does not say that there is none.
         */
        unsure: z.literal(true).optional(),
        /**
         * The nearest of a kind was asked for. When `on`, `to` is not the nearest there is with
         * nothing closed; else the control goes to another place than `to`. Beside
         * `nearest.closed` when `on`, `to` need not be the nearest without steps either: only the
         * words of `nearest` are then said. Not there when `on`, without `nearest.closed`, and a new
         * choice would lead to another place than `to`: this one is not the nearest without steps.
         */
        other: z.literal(true).optional(),
        /**
         * Both times, when avoiding steps takes at least two minutes longer and both are true of
         * what the view says: the way on foot leads to the same place as the one without steps, or
         * `other` says that it does not; and no quicker way without steps to `to` has opened while
         * the longer one stays. Else null.
         */
        times: z
          .object({
            walkMinutes: z.number().int().positive(),
            stepFreeMinutes: z.number().int().positive(),
          })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
    /** The address the route's code says, drawn as a code and nothing else; null for no code. */
    code: z.string().nullable(),
    back: backSchema,
    done: doneSchema,
    warning: warningSchema.nullable(),
  })
  .strict();

/** What a session's screen shows. */
export const WayfindingKioskViewSchema = z.discriminatedUnion('screen', [
  restViewSchema,
  findViewSchema,
  routeViewSchema,
]);
export type WayfindingKioskRestView = Readonly<z.infer<typeof restViewSchema>>;
export type WayfindingKioskFindView = Readonly<z.infer<typeof findViewSchema>>;
export type WayfindingKioskRouteView = Readonly<z.infer<typeof routeViewSchema>>;
export type WayfindingKioskView =
  WayfindingKioskRestView | WayfindingKioskFindView | WayfindingKioskRouteView;

/**
 * What the drawing is told once, by the presenter, that is not the session's: how the visitor's
 * browser is set, and where the map item's box is on the glass (section 7). Millimetres are the
 * panel's as its viewer sees it, so a turned screen's height is its long side.
 */
export interface WayfindingKioskEnv {
  readonly reducedMotion: boolean;
  /** The browser reports a touch panel: "Touch to find your way" shows (section 6.3). */
  readonly touchPanel: boolean;
  /** CSS pixels in a millimetre of the panel (section 7.1). */
  readonly pxPerMm: number;
  /** The height of the panel: from 350 mm the controls start 45 mm above its lower edge. */
  readonly panelHeightMm: number;
  /** How far the box's lower edge is above the panel's. 0 for a map that fills the panel. */
  readonly boxAboveEdgeMm: number;
}

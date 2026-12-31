/**
 * The document work of the wayfinding import and publish (CMS-116; docs/wayfinding-plan.md
 * sections 5.6 and 7.3, items 5 and 6), as pure functions of text: what the worker thread of
 * ./wayfinding-check.ts runs, so that a large map never holds up the API's other requests.
 *
 * - The import: the text's nesting is measured before `JSON.parse` reads it, the value is checked
 *   by the format 2 checker (the browser's check is a convenience and is never trusted), and the
 *   normalised document is given back as the exact JSON text the version row keeps, with the
 *   codes of the warnings (never their text, which names places).
 * - The publish: the stored document is checked again (a checked map is made only by the
 *   checker) and its public part derived from it, as JSON text. Never at an open.
 * - The closure (step 5.2): what a member closes is looked up in the stored public document, and
 *   the route finder says what it cuts off.
 *
 * Nothing here logs, and no result carries the text it was given.
 */
import {
  WAYFINDING_IMPORT_MAX_DEPTH,
  WAYFINDING_IMPORT_MAX_FAULTS,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_VERSION_MAX_WARNING_CODES,
  WAYFINDING_WARNING_CODE_PATTERN,
  wayfindingRefKey,
} from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  checkWayfindingMapV2,
  deriveWayfindingPublicMap,
  WAYFINDING_V2_CHECKER_VERSION,
  wayfindingClosureEffect,
  wayfindingPublishReview,
  wayfindingReviewRefs,
  wayfindingSameWays,
  type WayfindingClosureEffect,
  type WayfindingEmergencyNotice,
  type WayfindingFaultV2,
  type WayfindingReviewClosure,
  type WayfindingReviewRefs,
  type WayfindingSameWays,
} from '@tinnox/domain';

/** One finding that refused a document, as an error detail can carry it. */
export interface WayfindingDocumentFault {
  /** Where: `<layer>.features.<index>`, or `map` for the map as a whole. */
  readonly path: string;
  /** The checker's sentence and its code. Names from the member's own map; never logged. */
  readonly message: string;
}

/** Why a document was refused. */
export type WayfindingDocumentRefusal =
  | { readonly ok: false; readonly reason: 'not_json' | 'too_deep' | 'too_large' }
  | {
      readonly ok: false;
      readonly reason: 'faults';
      readonly faults: readonly WayfindingDocumentFault[];
    };

export type WayfindingImportResult =
  | {
      readonly ok: true;
      /** The normalised document as JSON text: the bytes the version row keeps. */
      readonly document: string;
      readonly checkerVersion: number;
      /** Each warning code once, in the order first found. */
      readonly warningCodes: readonly string[];
    }
  | WayfindingDocumentRefusal;

export type WayfindingPublishResult =
  | {
      readonly ok: true;
      /** The public part as JSON text: the bytes the publish stores and visitors get. */
      readonly publicDocument: string;
      /**
       * The references of the public part's places, each by its key (`wayfindingRefKey`): what a
       * link may name as its starting place, since the open sends it to visitors as stored.
       */
      readonly publicPlaceKeys: readonly string[];
      /** What a closure goes on closing whole: unchanged from the public part it was compared with. */
      readonly sameWays: WayfindingSameWays;
      /** What the member has to confirm by name (DEC-63). */
      readonly asks: WayfindingReviewRefs;
      /** The emergency places among it, by name, to say which one a refusal is about. */
      readonly emergency: readonly Pick<WayfindingEmergencyNotice, 'ref' | 'name' | 'noWay'>[];
    }
  | WayfindingDocumentRefusal;

/** What a publish is held against, besides its own document. */
export interface WayfindingPublishAgainst {
  /**
   * The stored public part of the version visitors see now, or saw last while the map is
   * withdrawn (`live` false); null when none was ever published.
   */
  readonly compared: { readonly document: string; readonly live: boolean } | null;
  /** The closures in force and to come at `now`, in milliseconds. */
  readonly closures: readonly WayfindingReviewClosure[];
  readonly now: number;
}

/**
 * How deep `text` nests arrays and objects, counted no further than `max + 1`: a scan of the
 * text that skips strings, so it costs one pass whatever the text holds and recurses nowhere.
 */
export function jsonDepth(text: string, max: number): number {
  let depth = 0;
  let deepest = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (c === 0x5c) escaped = true;
      else if (c === 0x22) inString = false;
      continue;
    }
    if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) {
      depth += 1;
      if (depth > deepest) {
        deepest = depth;
        if (deepest > max) return deepest;
      }
    } else if (c === 0x5d || c === 0x7d) depth -= 1;
  }
  return deepest;
}

/** The value of `text`, or the refusal: nested too deeply, or not JSON. */
function parseText(
  text: string,
): { readonly ok: true; readonly value: unknown } | WayfindingDocumentRefusal {
  if (jsonDepth(text, WAYFINDING_IMPORT_MAX_DEPTH) > WAYFINDING_IMPORT_MAX_DEPTH) {
    return { ok: false, reason: 'too_deep' };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, reason: 'not_json' };
  }
}

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

function faultsOf(faults: readonly WayfindingFaultV2[]): WayfindingDocumentFault[] {
  return faults.slice(0, WAYFINDING_IMPORT_MAX_FAULTS).map((fault) => ({
    path:
      fault.layer === null
        ? 'map'
        : fault.featureIndex === null
          ? fault.layer
          : `${fault.layer}.features.${String(fault.featureIndex)}`,
    message: clip(`${fault.message} (${fault.code})`, 500),
  }));
}

const byteLength = (text: string): number => Buffer.byteLength(text, 'utf8');

/** Checks an import's text and gives back the document to store, or the refusal. */
export function checkImportText(text: string): WayfindingImportResult {
  const parsed = parseText(text);
  if (!parsed.ok) return parsed;
  const result = checkWayfindingMapV2(parsed.value);
  if (!result.ok) return { ok: false, reason: 'faults', faults: faultsOf(result.faults) };
  const document = JSON.stringify(result.checked.map);
  // The stored text can be longer than the upload (a coordinate sent as "1e-5" is written back
  // as "0.00001"), so it is held to the limit too.
  if (byteLength(document) > WAYFINDING_V2_LIMITS.maxDocumentBytes) {
    return { ok: false, reason: 'too_large' };
  }
  const warningCodes: string[] = [];
  for (const warning of result.warnings) {
    if (warningCodes.includes(warning.code)) continue;
    // The checker's codes all have this shape (its own test); the row's CHECK holds it too.
    if (!WAYFINDING_WARNING_CODE_PATTERN.test(warning.code)) continue;
    if (warningCodes.length === WAYFINDING_VERSION_MAX_WARNING_CODES) break;
    warningCodes.push(warning.code);
  }
  return { ok: true, document, checkerVersion: WAYFINDING_V2_CHECKER_VERSION, warningCodes };
}

function publishedMap(text: string) {
  const parsed = parseText(text);
  if (!parsed.ok) return null;
  const result = checkWayfindingMapV2(parsed.value);
  return result.ok ? result.checked : null;
}

/**
 * Checks a stored document again and derives its public part. A document the checker of today no
 * longer passes (its rules became stricter since the import) is refused with its faults.
 * It is compared with the one visitors have (`against`), to say which paths and connectors stay as
 * they are for a closure, and what the member has to confirm: with none, or one that no longer
 * passes, nothing stays and everything is new. While the map is withdrawn visitors have none, so
 * nothing stays closed; what is asked is still held against the last one, so that withdrawing
 * first is no way round a question.
 */
export function derivePublicText(
  text: string,
  { compared, closures, now }: WayfindingPublishAgainst,
): WayfindingPublishResult {
  const parsed = parseText(text);
  if (!parsed.ok) return parsed;
  const result = checkWayfindingMapV2(parsed.value);
  if (!result.ok) return { ok: false, reason: 'faults', faults: faultsOf(result.faults) };
  const publicMap = deriveWayfindingPublicMap(result.checked);
  const publicDocument = JSON.stringify(publicMap);
  if (byteLength(publicDocument) > WAYFINDING_V2_LIMITS.maxDocumentBytes) {
    return { ok: false, reason: 'too_large' };
  }
  // The public part of a checked map passes the check too: the checker made it and checked it.
  const shown = checkWayfindingMapV2(publicMap);
  if (!shown.ok) return { ok: false, reason: 'faults', faults: faultsOf(shown.faults) };
  const before = compared === null ? null : publishedMap(compared.document);
  const review = wayfindingPublishReview(shown.checked, before, closures, now);
  return {
    ok: true,
    asks: wayfindingReviewRefs(shown.checked, review),
    emergency: review.emergency.map(({ ref, name, noWay }) => ({ ref, name, noWay })),
    publicDocument,
    publicPlaceKeys: publicMap.places.features.map(({ properties }) =>
      wayfindingRefKey(properties.ref),
    ),
    sameWays: wayfindingSameWays(publicMap, compared?.live === true ? (before?.map ?? null) : null),
  };
}

/** What a closure's check is asked, besides the published public document. */
export interface WayfindingClosureCheck {
  readonly pathRefs: readonly string[];
  readonly connectorRefs: readonly string[];
  /** The places besides the entrances that visitors set out from. */
  readonly startRefs: readonly string[];
  /** Everything else closed at any time of the new closure. */
  readonly alsoClosed: {
    readonly paths: readonly string[];
    readonly connectors: readonly string[];
  };
}

export type WayfindingClosureResult =
  | {
      readonly ok: true;
      /** The references as the document writes them: what the row keeps and visitors get. */
      readonly pathRefs: readonly string[];
      readonly connectorRefs: readonly string[];
      readonly effect: WayfindingClosureEffect | null;
    }
  | {
      readonly ok: false;
      readonly reason: 'not_on_map';
      /** Positions in the lists asked about of what the public document lacks. */
      readonly paths: readonly number[];
      readonly connectors: readonly number[];
    }
  | WayfindingDocumentRefusal;

/**
 * Finds what a closure names in the public document `text`, compared by key, and works out what
 * it cuts off with everything else closed meanwhile. A reference the public document lacks is
 * refused, a hidden one like one that never was: a closure is sent to visitors as it is stored,
 * so it may hold nothing but references they already have.
 */
export function checkClosureText(
  text: string,
  closure: WayfindingClosureCheck,
): WayfindingClosureResult {
  const parsed = parseText(text);
  if (!parsed.ok) return parsed;
  const result = checkWayfindingMapV2(parsed.value);
  if (!result.ok) return { ok: false, reason: 'faults', faults: faultsOf(result.faults) };
  const { paths, connectors } = result.checked.map;
  const find = (
    asked: readonly string[],
    features: readonly { readonly properties: { readonly ref: string | null } }[],
  ) => {
    const byKey = new Map<string, string>();
    for (const { properties } of features) {
      if (properties.ref !== null) byKey.set(wayfindingRefKey(properties.ref), properties.ref);
    }
    const refs = asked.map((ref) => byKey.get(wayfindingRefKey(ref)));
    return {
      refs: refs.filter((ref) => ref !== undefined),
      missing: refs.flatMap((ref, index) => (ref === undefined ? [index] : [])),
    };
  };
  const path = find(closure.pathRefs, paths.features);
  const connector = find(closure.connectorRefs, connectors.features);
  if (path.missing.length + connector.missing.length > 0) {
    return {
      ok: false,
      reason: 'not_on_map',
      paths: path.missing,
      connectors: connector.missing,
    };
  }
  return {
    ok: true,
    pathRefs: path.refs,
    connectorRefs: connector.refs,
    effect: wayfindingClosureEffect(buildWayfindingGraphV2(result.checked), closure.startRefs, {
      paths: [...path.refs, ...closure.alsoClosed.paths],
      connectors: [...connector.refs, ...closure.alsoClosed.connectors],
    }),
  };
}

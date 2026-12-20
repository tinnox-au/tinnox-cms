import { z } from 'zod';
import { UtcTimestampSchema } from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { WayfindingRefSchema } from './wayfinding-v2.ts';

/**
 * Wayfinding maps in the CMS (CMS-116; docs/wayfinding-plan.md sections 6.1 to 6.3): the limits
 * and closed lists that the tables of migration 0027 hold too. The request and answer shapes of
 * the operator routes and of the public route come with those routes (steps 2.2 and 2.3 of the
 * plan's section 9) and are built on these.
 *
 * Every text limit is in UTF-16 code units, as every text limit of the contracts; the database
 * counts characters, so it is never the stricter. A map document's own limits are
 * `WAYFINDING_V2_LIMITS` (./wayfinding-v2.ts): `maxDocumentBytes` is the twin of the two
 * document size CHECKs, and `WayfindingRefSchema` of a link's starting place and of a closure's
 * references.
 */

/**
 * The public map API (docs/wayfinding-plan.md section 6.3): a third public prefix, forwarded
 * only by the map host's edge. No session, no cookie and no device credential is read under it.
 * Here, not in ./routes.ts, so the map page's bundle carries no other route (`ROUTES.mapOpen`).
 */
export const MAP_PREFIX = '/map/v1';
export const MAP_OPEN_PATH = `${MAP_PREFIX}/open`;

/** A map's name in the portal. Twin of `wayfinding_map_name_length`. */
export const WAYFINDING_MAP_NAME_MAX_LENGTH = ABSOLUTE.maxNameLength;

/**
 * The title visitors see at the top of the phone page, on one line. Shorter than a name: it
 * stands beside the host on a narrow screen. Twin of `wayfinding_map_public_title_length`.
 */
export const WAYFINDING_PUBLIC_TITLE_MAX_LENGTH = 80;

/** A link's label: where its code hangs. Twin of `wayfinding_link_label_length`. */
export const WAYFINDING_LINK_LABEL_MAX_LENGTH = ABSOLUTE.maxNameLength;

/**
 * The secret part of a public address: 32 random bytes as base64url, with no padding, which is
 * 43 characters. Twin of `wayfinding_link_token_shape`.
 */
export const WAYFINDING_LINK_TOKEN_BYTES = 32;
export const WAYFINDING_LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const WayfindingLinkTokenSchema = z
  .string()
  .regex(WAYFINDING_LINK_TOKEN_PATTERN, 'expected 43 base64url characters');
export type WayfindingLinkToken = z.infer<typeof WayfindingLinkTokenSchema>;

/**
 * The sentence an Admin or Owner confirms at a publish (decision W4), by the code the version
 * row keeps. A reworded sentence is a new code, added here and to
 * `wayfinding_map_version_publish_confirmation_known` by a migration; a code is never reused.
 */
export const WAYFINDING_PUBLISH_CONFIRMATIONS = ['public_and_safe_1'] as const;
export const WayfindingPublishConfirmationSchema = z.enum(WAYFINDING_PUBLISH_CONFIRMATIONS);
export type WayfindingPublishConfirmation = z.infer<typeof WayfindingPublishConfirmationSchema>;

/**
 * A warning code as a version row keeps it: the checker's code, never its text, which names
 * places. Twins of `wayfinding_map_version_warning_codes_shape`: the shape of one code and the
 * most a row holds. The checker's own list is `WAYFINDING_V2_WARNING_CODES` of @tinnox/domain,
 * whose test holds every code to this shape and the list to this length.
 */
export const WAYFINDING_WARNING_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const WAYFINDING_VERSION_MAX_WARNING_CODES = 100;

/**
 * Why paths or connectors are closed (plan 6.2). A closed list and no text of the member's own,
 * because a closure acts at once on the public map, with no publish (threat T29). Twin of
 * `wayfinding_closure_reason_known`.
 */
export const WAYFINDING_CLOSURE_REASONS = [
  'works',
  'cleaning',
  'event',
  'hazard',
  'lift_out_of_service',
] as const;
export const WayfindingClosureReasonSchema = z.enum(WAYFINDING_CLOSURE_REASONS);
export type WayfindingClosureReason = z.infer<typeof WayfindingClosureReasonSchema>;

/**
 * Most paths and connectors one closure names, together; it names at least one. Twin of
 * `wayfinding_closure_refs_count`.
 */
export const WAYFINDING_CLOSURE_MAX_REFS = 200;

// ------------------------------------------------- the public route (plan 6.3, step 2.3)

/**
 * `POST /map/v1/open`: the whole request body is `{ "token": "..." }`, so 1 KiB is far above
 * any real one (a token is 43 characters). The route refuses a larger body before it is parsed.
 */
export const WAYFINDING_OPEN_MAX_BODY_BYTES = 1024;

/**
 * The body of `POST /map/v1/open`. Strict: no other key. The token is any string here, on
 * purpose: a token of the wrong shape is looked up like any other and gets the same 404 as one
 * never issued, so the answer does not tell them apart (threat T25). Its shape is
 * `WAYFINDING_LINK_TOKEN_PATTERN`, which every stored token has.
 */
export const WayfindingOpenRequestSchema = z.object({ token: z.string() }).strict();
export type WayfindingOpenRequest = z.infer<typeof WayfindingOpenRequestSchema>;

/**
 * Failed lookups one client address (IPv6: one /64) may make in a window before it is answered
 * 429 with no lookup, unless it sends a token that was verified a short time before; the same
 * numbers as the device credential's guard (apps/api/src/auth/failure-guard.ts). The ceiling
 * on answered opens of one link is a deployment limit: `wayfindingLinkOpensPerMinute`
 * (./limits.ts).
 */
export const WAYFINDING_OPEN_FAILURES_PER_WINDOW = 30;
export const WAYFINDING_OPEN_FAILURE_WINDOW_MS = 10 * 60 * 1000;

/**
 * The most closures in force one open returns. The closure routes of phase 5 hold a map to at
 * most this many in force at once, so that none is ever left out of an answer.
 */
export const WAYFINDING_OPEN_MAX_CLOSURES = 200;

/**
 * A closure as a visitor's page gets it: what is closed, by reference, why (from the closed
 * list), and until when, so the page can open the paths again without asking. Never who closed
 * them, nor the closure's id.
 */
export const WayfindingOpenClosureSchema = z
  .object({
    pathRefs: z.array(WayfindingRefSchema).max(WAYFINDING_CLOSURE_MAX_REFS),
    connectorRefs: z.array(WayfindingRefSchema).max(WAYFINDING_CLOSURE_MAX_REFS),
    reason: WayfindingClosureReasonSchema,
    endsAt: UtcTimestampSchema,
  })
  .strict();
export type WayfindingOpenClosure = z.infer<typeof WayfindingOpenClosureSchema>;

/**
 * What `POST /map/v1/open` answers for a link that answers, and all of it: the title visitors
 * see, where the link starts, the closures in force now, and the published public document.
 * No id of a link, a map or an organisation, no member, no label, and never the whole document.
 *
 * `map` is the public document as it was stored at the publish, byte for byte: the API does
 * not read inside it at an open (plan 7.3, item 5), so this contract holds it to a JSON object
 * and no more. The page reads it with the map format's own parser and checker
 * (`parseWayfindingMapV2`, ./wayfinding-v2.ts).
 */
export const WayfindingOpenResponseSchema = z
  .object({
    publicTitle: z.string().min(1).max(WAYFINDING_PUBLIC_TITLE_MAX_LENGTH),
    startRef: WayfindingRefSchema.nullable(),
    closures: z.array(WayfindingOpenClosureSchema).max(WAYFINDING_OPEN_MAX_CLOSURES),
    map: z.record(z.string(), z.unknown()),
  })
  .strict();
export type WayfindingOpenResponse = z.infer<typeof WayfindingOpenResponseSchema>;

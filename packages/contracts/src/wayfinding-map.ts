import { z } from 'zod';
import { ABSOLUTE } from './limits.ts';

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
 * because a closure acts at once on the public map, with no publish (threat T28). Twin of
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

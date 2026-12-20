/**
 * The public map route's one 403 (docs/wayfinding-plan.md sections 6.3 and 7.3, item 2), named
 * here because no API file outside API_403_BUILDERS builds a 403 (adoption plan step 28, D1;
 * NO_API_403 in eslint.config.js).
 *
 * It is decided from the request's Origin header alone, before the body is read and before
 * anything is looked up, so it is the same for a link that answers, one that does not and a
 * token never issued (D1). The route has no roles, so it has no other 403.
 */
import { HttpError } from '../errors.ts';

/**
 * A request to the public map route that names an Origin other than the map page's. Defence in
 * depth: the route reads no cookie and sends no CORS header, so a page on another site could
 * not read the answer anyway.
 */
export const mapOriginNotAllowed = (): HttpError =>
  new HttpError('origin_not_allowed', 'This request did not come from the map page.');

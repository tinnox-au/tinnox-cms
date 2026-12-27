// Web pages on screens (CMS-18; docs/portal-v2/stage-c-web-pages.md). A web page is an app row of
// the type `web` whose address is loaded live by the screen; nothing is uploaded and TINNOX's
// servers never fetch it. This file holds its settings, its request and response shapes, and the
// one address validator (section 2.2) that the API, the portal, the supervisor and the manifest
// schema share.
//
// The address is tenant content and is treated as a secret (section 2.3): no type in this file
// that an audit row, a heartbeat, a log line or a play record uses carries it.
import { z } from 'zod';
import { AppIdSchema, MediaIdSchema, UtcTimestampSchema } from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { DescriptionInputSchema, DescriptionSchema, NameSchema } from './text.ts';

/**
 * The app type of a web page. Kept out of `APP_TYPES` until the API and the portal handle it
 * (build steps 3 and 7): `APP_TYPES` drives the Apps page's type picker and the manifest's
 * `app` item, and a web page is neither. `LIBRARY_APP_TYPES` is every type an app row may have
 * once migration step 2 widens `app_type_known`.
 */
export const WEB_APP_TYPE = 'web';
export type WebAppType = typeof WEB_APP_TYPE;

/** Longest address, in characters, both as entered and as its canonical `href` (section 8). */
export const WEB_ADDRESS_MAX_LENGTH = 2048;

/** The page width in CSS pixels: the page is laid out this wide, then scaled to its box (2.1). */
export const WEB_PAGE_WIDTH_PX = { min: 320, max: 3840, default: 1920 } as const;
export const WebPageWidthSchema = z
  .number()
  .int()
  .min(WEB_PAGE_WIDTH_PX.min)
  .max(WEB_PAGE_WIDTH_PX.max);

/**
 * Names that never belong to a public web page: special-use names (RFC 6761, RFC 6762, RFC 8375,
 * RFC 7686), the reverse-lookup and infrastructure tree `arpa`, and names in common use inside
 * private networks that no public registry delegates. A host is refused when it is one of these
 * or ends with a dot and one of these. Section 2.2 names `localhost`, `local`, `internal` and
 * `home.arpa`; the rest are refused for the same reason.
 */
export const WEB_RESERVED_NAMES = [
  'localhost',
  'local',
  'internal',
  'arpa',
  'test',
  'example',
  'invalid',
  'onion',
  'localdomain',
  'lan',
  'home',
  'corp',
  'intranet',
  'private',
] as const;

/** Why an address was refused. Each has a sentence for the operator below. */
export const WEB_ADDRESS_PROBLEMS = [
  'too_long',
  'forbidden_character',
  'not_a_url',
  'not_https',
  'credentials',
  'port',
  'ip_address',
  'trailing_dot',
  'single_label',
  'reserved_name',
  'own_domain',
] as const;
export type WebAddressProblem = (typeof WEB_ADDRESS_PROBLEMS)[number];

/** A complete sentence per problem, for the form and the API's 400 detail. Never the address. */
export const WEB_ADDRESS_PROBLEM_MESSAGES: Readonly<Record<WebAddressProblem, string>> = {
  too_long: `The address must be at most ${WEB_ADDRESS_MAX_LENGTH} characters.`,
  forbidden_character: 'The address must not contain spaces, control or invisible characters.',
  not_a_url: 'Enter a full web address, starting with https://.',
  not_https: 'Only https:// addresses can be shown.',
  credentials: 'The address must not contain a user name or password.',
  port: 'The address must not name a port other than 443.',
  ip_address: 'Enter the site’s name, not an IP address.',
  trailing_dot: 'The site’s name must not end with a dot.',
  single_label: 'Enter the site’s full public name, such as www.example.com.',
  reserved_name: 'Only public sites can be shown, not local or private names.',
  own_domain: 'TINNOX’s own addresses cannot be shown on a screen.',
};

/**
 * What the validator is told by its caller:
 * - `ownDomains`: TINNOX's own registrable domains (the portal's, the API's and the player's
 *   share one), each in lower case with no leading or trailing dot. A host that is one of them or
 *   under one is refused. The API takes them from its settings; the manifest schema passes none.
 * - `extraAllowedSuffix`: null, or one name under the reserved `.test` domain (or `test` itself)
 *   whose hosts are not refused as reserved names, for the end-to-end stack (section 9). Every
 *   other rule still applies to them. Production refuses to set it (build step 3).
 */
export interface WebAddressRules {
  readonly ownDomains: readonly string[];
  readonly extraAllowedSuffix: string | null;
}

export type WebAddressResult =
  | { readonly ok: true; readonly href: string }
  | { readonly ok: false; readonly problem: WebAddressProblem };

/**
 * Control characters (C0, DEL, C1), format characters (the text-direction marks, embeddings,
 * overrides and isolates, zero-width characters, the soft hyphen, the byte-order mark), every
 * kind of space and the line and paragraph separators. The parser would drop or map several of
 * them (a tab or a newline anywhere, a soft hyphen in a host, leading and trailing spaces), so
 * the text a person saw and the address a screen loads could differ; refused as entered.
 */
const FORBIDDEN_CHARACTER = /[\p{Cc}\p{Cf}\p{Z}]/u;
/** The parser gives every IPv4 form (decimal, octal, hexadecimal, short) back dotted. */
const DOTTED_IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** A lower-case host name with at least one dot and no leading or trailing dot. */
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const TEST_SUFFIX = /^([a-z0-9-]+\.)*test$/;

/** Throws on rules a caller could not mean, so a bad setting fails at start, not per address. */
export function assertWebAddressRules(rules: WebAddressRules): void {
  for (const domain of rules.ownDomains) {
    if (!DOMAIN.test(domain)) throw new Error('own domain must be a lower-case name with a dot');
  }
  if (rules.extraAllowedSuffix !== null && !TEST_SUFFIX.test(rules.extraAllowedSuffix)) {
    throw new Error('the extra allowed suffix must be a name under .test');
  }
}

/**
 * The WHATWG URL parser, the one global this package uses: Node, every browser the portal and the
 * player support, and Chromium on the device all have it. The package is type-checked with no
 * DOM and no Node types, so its shape is declared here, as far as this file reads it.
 */
interface ParsedUrl {
  readonly href: string;
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly hostname: string;
  readonly port: string;
}
declare const URL: new (input: string) => ParsedUrl;

const isUnder = (host: string, name: string): boolean => host === name || host.endsWith(`.${name}`);

/**
 * The address rules of section 2.2. Judges the address as the WHATWG URL parser reads it, after
 * IDNA mapping (so full-width letters and dots, upper case and other spellings that map to a
 * refused name are refused), and returns the parsed address's `href`: the one canonical spelling
 * every later reader (the database, the manifest, the supervisor's request file, the device's
 * launcher) stores and judges again.
 *
 * It judges the address entered, not where the page goes next (section 3.1), and never resolves
 * the name: a public name that resolves to a private address is refused only by the device's
 * firewall (section 3.4).
 */
export function checkWebAddress(input: string, rules: WebAddressRules): WebAddressResult {
  const refuse = (problem: WebAddressProblem): WebAddressResult => ({ ok: false, problem });
  if (input.length > WEB_ADDRESS_MAX_LENGTH) return refuse('too_long');
  if (FORBIDDEN_CHARACTER.test(input)) return refuse('forbidden_character');
  let url: ParsedUrl;
  try {
    url = new URL(input);
  } catch {
    return refuse('not_a_url');
  }
  if (url.protocol !== 'https:') return refuse('not_https');
  if (url.username !== '' || url.password !== '') return refuse('credentials');
  // The parser drops the default port, so `:443` (and `:0443`) leave it empty.
  if (url.port !== '') return refuse('port');
  const host = url.hostname;
  if (host.startsWith('[') || DOTTED_IPV4.test(host)) return refuse('ip_address');
  if (host.endsWith('.')) return refuse('trailing_dot');
  // The parser keeps an empty label (`a..example.com`, `.example.com`); no public name has one.
  if (host.split('.').includes('')) return refuse('not_a_url');
  const lifted = rules.extraAllowedSuffix !== null && isUnder(host, rules.extraAllowedSuffix);
  if (!lifted && WEB_RESERVED_NAMES.some((name) => isUnder(host, name))) {
    return refuse('reserved_name');
  }
  // A name of one label is a name on a private network (`intranet`, `printer`), never a public
  // site's.
  if (!host.includes('.')) return refuse('single_label');
  if (rules.ownDomains.some((domain) => isUnder(host, domain))) return refuse('own_domain');
  if (url.href.length > WEB_ADDRESS_MAX_LENGTH) return refuse('too_long');
  return { ok: true, href: url.href };
}

/**
 * The address in a request body: passes `checkWebAddress` under `rules` and parses to its
 * canonical `href`. The rules are checked when the schema is made.
 */
export function webAddressInputSchema(rules: WebAddressRules) {
  assertWebAddressRules(rules);
  return z.string().transform((value, ctx) => {
    const result = checkWebAddress(value, rules);
    if (result.ok) return result.href;
    ctx.addIssue({ code: 'custom', message: WEB_ADDRESS_PROBLEM_MESSAGES[result.problem] });
    return z.NEVER;
  });
}

/**
 * The rules a stored or published address is read back under, where the reader does not know
 * TINNOX's domains: every rule of section 2.2 but the own-domain one, with the reserved `.test`
 * domain lifted so the end-to-end stack's addresses still read. The API judged the address with
 * the full rules when it was written.
 */
// shortcut: a stored or published address is not judged against TINNOX's own domains when read back, because the reader (the portal, the player) has no setting for them; the API applies them on every write. Revisit when the player learns its API origin's registrable domain (CMS-18 step 4).
export const WEB_ADDRESS_READ_RULES: WebAddressRules = Object.freeze({
  ownDomains: Object.freeze([]),
  extraAllowedSuffix: 'test',
});

/**
 * A stored or published address: already canonical (its own `href`) and within the read rules.
 * Used by the response shapes and the manifest's web item.
 */
export const StoredWebAddressSchema = z
  .string()
  .max(WEB_ADDRESS_MAX_LENGTH)
  .refine(
    (value) => {
      const result = checkWebAddress(value, WEB_ADDRESS_READ_RULES);
      return result.ok && result.href === value;
    },
    { message: 'expected a canonical public https address' },
  );

/**
 * The settings of a web page as stored in the app row's `settings` (flat: one string, one whole
 * number). The fallback image is not here: it is a column of its own with a foreign key to the
 * organisation's media (section 2.1), so "where is this used" and the delete rule see it.
 */
export const WebPageSettingsSchema = z
  .object({ url: StoredWebAddressSchema, pageWidthPx: WebPageWidthSchema })
  .strict();
export type WebPageSettings = z.infer<typeof WebPageSettingsSchema>;

/** The field names a web page has, as `app.update`'s detail lists them. Never a value. */
export const WEB_PAGE_FIELDS = [
  'name',
  'description',
  'url',
  'pageWidthPx',
  'fallbackMediaId',
] as const;
export type WebPageField = (typeof WEB_PAGE_FIELDS)[number];

/** A web page as the API returns it to every member who can read content (`org.read`). */
export const WebPageDtoSchema = z
  .object({
    id: AppIdSchema,
    name: z.string(),
    description: DescriptionSchema.nullable(),
    url: StoredWebAddressSchema,
    pageWidthPx: WebPageWidthSchema,
    /** An image of the organisation's library, or null. */
    fallbackMediaId: MediaIdSchema.nullable(),
    /** Live playlists that contain the web page. */
    usageCount: z.number().int().nonnegative(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict();
export type WebPageDto = z.infer<typeof WebPageDtoSchema>;

export const WebPageListResponseSchema = z
  .object({ items: z.array(WebPageDtoSchema).max(ABSOLUTE.maxListItems) })
  .strict();
export type WebPageListResponse = z.infer<typeof WebPageListResponseSchema>;

/**
 * Creating a web page. Every field but the description is required: the form starts the width at
 * `WEB_PAGE_WIDTH_PX.default`. A fallback that is not a ready image of the organisation is the
 * API's to refuse (step 3).
 */
export function webPageCreateSchema(rules: WebAddressRules) {
  return z
    .object({
      name: NameSchema,
      description: DescriptionInputSchema.optional(),
      url: webAddressInputSchema(rules),
      pageWidthPx: WebPageWidthSchema,
      fallbackMediaId: MediaIdSchema.nullable(),
    })
    .strict();
}
export type WebPageCreate = z.infer<ReturnType<typeof webPageCreateSchema>>;

/** Editing a web page: at least one field; null `fallbackMediaId` removes the fallback. */
export function webPagePatchSchema(rules: WebAddressRules) {
  return z
    .object({
      name: NameSchema.optional(),
      description: DescriptionInputSchema.optional(),
      url: webAddressInputSchema(rules).optional(),
      pageWidthPx: WebPageWidthSchema.optional(),
      fallbackMediaId: MediaIdSchema.nullable().optional(),
    })
    .strict()
    .refine((p) => Object.keys(p).length > 0, { message: 'send at least one field' });
}
export type WebPagePatch = z.infer<ReturnType<typeof webPagePatchSchema>>;

/**
 * What the session tells the portal about features switched on for the organisation (section
 * 4.2): `webPages` is true only when both the environment's switch and the organisation's flag
 * are on. `wayfinding` is the organisation's flag alone (CMS-116, decision W16: there is no
 * environment switch), and decides whether the portal shows Apps › Wayfinding. `directory` is
 * the environment's DIRECTORY_APPS_ENABLED alone (CMS-142): whether the portal offers the type.
 * `manifestV8` is its MANIFEST_V8_ENABLED alone (CMS-199): whether the portal offers what only
 * manifest version 8 carries. `manifestV9` is its MANIFEST_V9_ENABLED alone (CMS-203), the same
 * for manifest version 9; it is never true without `manifestV8`.
 */
export const SessionFeaturesSchema = z
  .object({
    webPages: z.boolean(),
    wayfinding: z.boolean(),
    directory: z.boolean(),
    manifestV8: z.boolean(),
    manifestV9: z.boolean(),
  })
  .strict();
export type SessionFeatures = z.infer<typeof SessionFeaturesSchema>;

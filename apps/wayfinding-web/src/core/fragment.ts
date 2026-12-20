import { WAYFINDING_LINK_TOKEN_PATTERN, WayfindingRefSchema } from '@tinnox/contracts';

// The address fragment of the page: the link's token and the deep-link values. The text of the
// contract is docs/wayfinding-deep-links.md; src/core/fragment.test.ts holds this parser to it.
//
// A fragment is never sent to a server and never reaches a referrer, which is why the token and
// the values live in it. Nothing here touches the DOM or the network, and nothing of what it
// returns is ever written into the page as markup: a value is either a reference of the map
// format, a token of the fixed shape or a flag, or it is dropped.

/**
 * The longest fragment read, in characters. A real one is about 150 (a token of 43, two
 * references of 64 at most, a level, the keys); a longer one is not one of ours, and is read as
 * a link that does not open, so no cost of decoding grows with what a stranger puts after the #.
 */
export const MAX_FRAGMENT_LENGTH = 1024;

/** The keys the page reads, in the order the contract lists them. Any other key is ignored. */
export const DEEP_LINK_KEYS = ['t', 'from', 'to', 'step-free', 'level'] as const;
export type DeepLinkKey = (typeof DEEP_LINK_KEYS)[number];

export interface DeepLink {
  /**
   * True when the fragment is a link to open: it carries a `t` key, whatever its value, or it is
   * longer than the page reads. The page then opens a map through the link, or says that the link
   * does not open one; it never falls back to the development files.
   */
  readonly hasLink: boolean;
  /** The token, when the first `t` is a token of the fixed shape; else null. */
  readonly token: string | null;
  /** A place to start from, as typed; the page keeps it only if the map has a public place so named. */
  readonly from: string | null;
  /** A place to go to, as typed; the page keeps it only if it is a public destination. */
  readonly to: string | null;
  /** `1` asks for the route that avoids steps, `0` for the ordinary one; null for anything else. */
  readonly stepFree: boolean | null;
  /** A level to show first, as typed; the page keeps it only if the public map has it. */
  readonly level: string | null;
}

const NO_LINK: DeepLink = Object.freeze({
  hasLink: false,
  token: null,
  from: null,
  to: null,
  stepFree: null,
  level: null,
});

/** A reference of the map format (letters, digits, dots, hyphens, underscores; up to 64). */
function reference(value: string): string | null {
  return WayfindingRefSchema.safeParse(value).success ? value : null;
}

/** A value percent-decoded, or null when the escapes are not valid. */
function decoded(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Reads the fragment (`location.hash`, with or without its #).
 *
 * - The fragment is `key=value` pairs joined with `&`, each value percent-encoded. `+` is not a
 *   space. A pair with no `=` has the empty value.
 * - Keys are lower case and matched exactly. A key the page does not know is ignored.
 * - A key that comes twice: the first one counts, and if that one is no good the key is absent
 *   (a later one never takes its place).
 * - A value that is not what its key takes is dropped, and so is the key; the others still apply.
 * - A fragment over MAX_FRAGMENT_LENGTH is a link that does not open, and nothing in it is read.
 */
export function parseFragment(hash: string): DeepLink {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text.length === 0) return NO_LINK;
  if (text.length > MAX_FRAGMENT_LENGTH) return { ...NO_LINK, hasLink: true };
  const first = new Map<string, string>();
  for (const pair of text.split('&')) {
    const cut = pair.indexOf('=');
    const key = cut < 0 ? pair : pair.slice(0, cut);
    if (!(DEEP_LINK_KEYS as readonly string[]).includes(key) || first.has(key)) continue;
    first.set(key, cut < 0 ? '' : pair.slice(cut + 1));
  }
  const value = (key: DeepLinkKey): string | null => {
    const raw = first.get(key);
    return raw === undefined ? null : decoded(raw);
  };
  const token = value('t');
  const stepFree = value('step-free');
  const from = value('from');
  const to = value('to');
  const level = value('level');
  return {
    hasLink: first.has('t'),
    token: token !== null && WAYFINDING_LINK_TOKEN_PATTERN.test(token) ? token : null,
    from: from === null ? null : reference(from),
    to: to === null ? null : reference(to),
    stepFree: stepFree === '1' ? true : stepFree === '0' ? false : null,
    level: level === null ? null : reference(level),
  };
}

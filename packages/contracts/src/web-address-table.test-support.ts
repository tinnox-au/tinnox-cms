// The table of section 2.2 (CMS-18; docs/portal-v2/stage-c-web-pages.md): addresses the validator
// refuses, each with its problem, and tricky ones it accepts, each with the canonical href it gives.
// Drafted by a separate model run against Node's WHATWG URL parser, then checked row by row
// against the rule each one tests. Non-ASCII, invisible and control characters are escaped.
import type { WebAddressProblem, WebAddressRules } from './web-page.ts';

export interface AddressRow {
  readonly note: string;
  readonly input: string;
  /** `e2e`: the end-to-end stack's rules, with `pages.test` lifted. Default: TABLE_RULES. */
  readonly rules?: 'e2e';
  readonly expected:
    | { readonly ok: true; readonly href: string }
    | { readonly ok: false; readonly problem: WebAddressProblem };
}

/** TINNOX's two registrable domains, and no extra suffix: production's rules. */
export const TABLE_RULES: WebAddressRules = {
  ownDomains: ['tinnox-one.com.au', 'tinnox.com.au'],
  extraAllowedSuffix: null,
};

/** The end-to-end stack's: one own domain, and the fixtures' names under `pages.test`. */
export const E2E_RULES: WebAddressRules = {
  ownDomains: ['tinnox-one.com.au'],
  extraAllowedSuffix: 'pages.test',
};

export const ADDRESS_ROWS: readonly AddressRow[] = [
  {
    note: 'http scheme',
    input: 'http://example.com/',
    expected: { ok: false, problem: 'not_https' },
  },
  {
    note: 'ftp scheme',
    input: 'ftp://example.com/',
    expected: { ok: false, problem: 'not_https' },
  },
  {
    note: 'data url',
    input: 'data:text/html,<p>hi</p>',
    expected: { ok: false, problem: 'not_https' },
  },
  {
    note: 'javascript url',
    input: 'javascript:alert(1)',
    expected: { ok: false, problem: 'not_https' },
  },
  { note: 'file url', input: 'file:///etc/passwd', expected: { ok: false, problem: 'not_https' } },
  {
    note: 'wss scheme',
    input: 'wss://example.com/',
    expected: { ok: false, problem: 'not_https' },
  },
  { note: 'relative path', input: '/signage/page', expected: { ok: false, problem: 'not_a_url' } },
  { note: 'empty string', input: '', expected: { ok: false, problem: 'not_a_url' } },
  {
    note: 'plain text',
    input: 'not a url',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  { note: 'bare host', input: 'example.com', expected: { ok: false, problem: 'not_a_url' } },
  { note: 'scheme only', input: 'https://', expected: { ok: false, problem: 'not_a_url' } },
  { note: 'mailto', input: 'mailto:a@example.com', expected: { ok: false, problem: 'not_https' } },
  {
    note: 'too long as typed',
    input: 'https://example.com/' + 'a'.repeat(2029),
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'exactly 2048 accepted',
    input: 'https://example.com/' + 'a'.repeat(2028),
    expected: { ok: true, href: 'https://example.com/' + 'a'.repeat(2028) },
  },
  {
    note: '2047 accepted',
    input: 'https://example.com/' + 'a'.repeat(2027),
    expected: { ok: true, href: 'https://example.com/' + 'a'.repeat(2027) },
  },
  {
    note: 'under limit typed, over after percent-encoding',
    input: 'https://example.com/' + '\u00e9'.repeat(1000),
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'quotes in query percent-encode past limit',
    input: 'https://example.com/?' + '"'.repeat(1000),
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'punycode host short',
    input: 'https://b\u00fccher.de/',
    expected: { ok: true, href: 'https://xn--bcher-kva.de/' },
  },
  {
    note: 'long idn label with long path',
    input: 'https://' + '\u00fc'.repeat(60) + '.example.com/' + 'a'.repeat(1900),
    expected: {
      ok: true,
      href: 'https://xn--td' + 'a'.repeat(60) + '.example.com/' + 'a'.repeat(1900),
    },
  },
  {
    note: 'idn host typed 2040 chars, href grows by punycode',
    input: 'https://' + '\u00fc'.repeat(60) + '.example.com/' + 'a'.repeat(1959),
    expected: {
      ok: true,
      href: 'https://xn--td' + 'a'.repeat(60) + '.example.com/' + 'a'.repeat(1959),
    },
  },
  {
    note: 'idn host typed 2043 chars, href grows by punycode',
    input: 'https://' + '\u00fc'.repeat(60) + '.example.com/' + 'a'.repeat(1962),
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'idn host typed 2046 chars, href grows by punycode',
    input: 'https://' + '\u00fc'.repeat(60) + '.example.com/' + 'a'.repeat(1965),
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'idn host typed 2048 chars, href grows by punycode',
    input: 'https://' + '\u00fc'.repeat(60) + '.example.com/' + 'a'.repeat(1967),
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'typed 2048 with one quote, href 2050',
    input: 'https://example.com/?' + 'a'.repeat(2026) + '"',
    expected: { ok: false, problem: 'too_long' },
  },
  {
    note: 'typed 2047 with one space-free quote, href 2049',
    input: 'https://example.com/?' + 'a'.repeat(2025) + '"',
    expected: { ok: false, problem: 'too_long' },
  },
  { note: 'plain word no spaces', input: 'notaurl', expected: { ok: false, problem: 'not_a_url' } },
  {
    note: 'tab inside',
    input: 'https://exa\u0009mple.com/',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'newline in path',
    input: 'https://example.com/a\u000ab',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'CR',
    input: 'https://example.com/\u000d',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'NUL',
    input: 'https://example.com/\u0000',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'DEL',
    input: 'https://example.com/\u007f',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'C1 control U+0085',
    input: 'https://example.com/\u0085',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'C1 control U+009F',
    input: 'https://example.com/\u009f',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'RLO U+202E',
    input: 'https://example.com/\u202e',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'RLM U+200F',
    input: 'https://example.com/\u200f',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'LRM U+200E',
    input: 'https://example.com/\u200e',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'isolate U+2066',
    input: 'https://example.com/\u2066',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'ALM U+061C',
    input: 'https://example.com/\u061c',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'embedding U+202A',
    input: 'https://example.com/\u202a',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'zero width space',
    input: 'https://exam\u200bple.com/',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'zero width joiner',
    input: 'https://example.com/\u200d',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'word joiner U+2060',
    input: 'https://example.com/\u2060',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'soft hyphen in host',
    input: 'https://exam\u00adple.com/',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'BOM leading',
    input: '\ufeffhttps://example.com/',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'BOM in path',
    input: 'https://example.com/\ufeff',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'leading space',
    input: ' https://example.com/',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'trailing space',
    input: 'https://example.com/ ',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'inner space in host',
    input: 'https://exa mple.com/',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'inner space in path',
    input: 'https://example.com/a b',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'no-break space',
    input: 'https://example.com/\u00a0',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'ideographic space',
    input: 'https://example.com/\u3000',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'line separator U+2028',
    input: 'https://example.com/\u2028',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'trailing newline',
    input: 'https://example.com/\u000a',
    expected: { ok: false, problem: 'forbidden_character' },
  },
  {
    note: 'user only',
    input: 'https://user@example.com/',
    expected: { ok: false, problem: 'credentials' },
  },
  {
    note: 'user and password',
    input: 'https://user:pass@example.com/',
    expected: { ok: false, problem: 'credentials' },
  },
  {
    note: 'password only',
    input: 'https://:pass@example.com/',
    expected: { ok: false, problem: 'credentials' },
  },
  {
    note: 'empty-looking user:@',
    input: 'https://user:@example.com/',
    expected: { ok: false, problem: 'credentials' },
  },
  {
    note: 'empty user@ accepted?',
    input: 'https://@example.com/',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'only colon @',
    input: 'https://:@example.com/',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'credentials with backslash',
    input: 'https://user:pw@example.com\\path',
    expected: { ok: false, problem: 'credentials' },
  },
  { note: 'port 80', input: 'https://example.com:80/', expected: { ok: false, problem: 'port' } },
  {
    note: 'port 8443',
    input: 'https://example.com:8443/',
    expected: { ok: false, problem: 'port' },
  },
  { note: 'port 0', input: 'https://example.com:0/', expected: { ok: false, problem: 'port' } },
  {
    note: 'port 65535',
    input: 'https://example.com:65535/',
    expected: { ok: false, problem: 'port' },
  },
  {
    note: 'port 443',
    input: 'https://example.com:443/',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'port 0443',
    input: 'https://example.com:0443/',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'port empty',
    input: 'https://example.com:/',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'port too big',
    input: 'https://example.com:65536/',
    expected: { ok: false, problem: 'not_a_url' },
  },
  {
    note: 'port non-numeric',
    input: 'https://example.com:abc/',
    expected: { ok: false, problem: 'not_a_url' },
  },
  {
    note: 'ipv4 dotted',
    input: 'https://127.0.0.1/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'public ipv4',
    input: 'https://8.8.8.8/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 decimal',
    input: 'https://2130706433/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 hex',
    input: 'https://0x7f000001/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 dotted hex',
    input: 'https://0x7f.0.0.1/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 octal',
    input: 'https://0177.0.0.1/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 short 127.1',
    input: 'https://127.1/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 short 10.1',
    input: 'https://10.1/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4 private 192.168',
    input: 'https://192.168.1.1/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv6 loopback',
    input: 'https://[::1]/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv6 doc range',
    input: 'https://[2001:db8::1]/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4-mapped ipv6 dotted',
    input: 'https://[::ffff:127.0.0.1]/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv4-mapped ipv6 hex',
    input: 'https://[::ffff:7f00:1]/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ipv6 with port 443',
    input: 'https://[::1]:443/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'full-width digits ip',
    input: 'https://\uff11\uff12\uff17.\uff10.\uff10.\uff11/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'ip with trailing dot',
    input: 'https://127.0.0.1./',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'numeric ip out of range',
    input: 'https://999.1.1.1/',
    expected: { ok: false, problem: 'not_a_url' },
  },
  {
    note: 'ip-like with dotted hex mixed',
    input: 'https://1.2.3.0x4/',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'localhost',
    input: 'https://localhost/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'LOCALHOST',
    input: 'https://LOCALHOST/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'foo.localhost',
    input: 'https://foo.localhost/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'name.local',
    input: 'https://printer.local/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'name.internal',
    input: 'https://svc.internal/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'name under home.arpa',
    input: 'https://nas.home.arpa/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'in-addr.arpa',
    input: 'https://1.0.0.127.in-addr.arpa/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'arpa itself',
    input: 'https://arpa/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: '.test host',
    input: 'https://site.test/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'example tld',
    input: 'https://foo.example/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'invalid tld',
    input: 'https://foo.invalid/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  { note: 'onion', input: 'https://abc.onion/', expected: { ok: false, problem: 'reserved_name' } },
  {
    note: 'localdomain',
    input: 'https://host.localdomain/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  { note: 'lan', input: 'https://nas.lan/', expected: { ok: false, problem: 'reserved_name' } },
  {
    note: 'home',
    input: 'https://router.home/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  { note: 'corp', input: 'https://wiki.corp/', expected: { ok: false, problem: 'reserved_name' } },
  {
    note: 'intranet suffix',
    input: 'https://wiki.intranet/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'private suffix',
    input: 'https://x.private/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'full-width localhost',
    input: 'https://\uff4c\uff4f\uff43\uff41\uff4c\uff48\uff4f\uff53\uff54/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'full-width dot before local',
    input: 'https://printer\uff0elocal/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'ideographic stop before local',
    input: 'https://printer\u3002local/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'halfwidth ideographic stop before internal',
    input: 'https://svc\uff61internal/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'mixed case Internal',
    input: 'https://svc.INTERNAL/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'example.com. trailing dot',
    input: 'https://example.com./',
    expected: { ok: false, problem: 'trailing_dot' },
  },
  {
    note: 'localhost. trailing dot',
    input: 'https://localhost./',
    expected: { ok: false, problem: 'trailing_dot' },
  },
  {
    note: 'own domain trailing dot',
    input: 'https://tinnox.com.au./',
    expected: { ok: false, problem: 'trailing_dot' },
  },
  {
    note: 'full-width dot trailing',
    input: 'https://example.com\uff0e/',
    expected: { ok: false, problem: 'trailing_dot' },
  },
  {
    note: 'two trailing dots',
    input: 'https://example.com../',
    expected: { ok: false, problem: 'trailing_dot' },
  },
  {
    note: 'single label intranet',
    input: 'https://intranet/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'single label printer',
    input: 'https://printer/',
    expected: { ok: false, problem: 'single_label' },
  },
  {
    note: 'single label with port 443',
    input: 'https://printer:443/',
    expected: { ok: false, problem: 'single_label' },
  },
  {
    note: 'own domain',
    input: 'https://tinnox.com.au/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'other own domain',
    input: 'https://tinnox-one.com.au/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'own subdomain',
    input: 'https://portal.tinnox.com.au/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'own domain upper case',
    input: 'https://TINNOX.COM.AU/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'own subdomain mixed case',
    input: 'https://Api.Tinnox-One.Com.Au/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'own domain full-width dot',
    input: 'https://tinnox\uff0ecom\uff0eau/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'own domain full-width letters',
    input: 'https://\uff54\uff49\uff4e\uff4e\uff4f\uff58.com.au/',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'own domain deep subdomain',
    input: 'https://a.b.c.tinnox.com.au/x',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'example.com',
    input: 'https://example.com/',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'example.com no path',
    input: 'https://example.com',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'upper-case scheme and host',
    input: 'HTTPS://EXAMPLE.COM/Path',
    expected: { ok: true, href: 'https://example.com/Path' },
  },
  {
    note: 'https: without slashes',
    input: 'https:example.com',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'https: one slash',
    input: 'https:/example.com',
    expected: { ok: true, href: 'https://example.com/' },
  },
  {
    note: 'backslashes after scheme',
    input: 'https:\\\\example.com\\path',
    expected: { ok: true, href: 'https://example.com/path' },
  },
  {
    note: 'backslash in path',
    input: 'https://example.com\\a\\b',
    expected: { ok: true, href: 'https://example.com/a/b' },
  },
  {
    note: 'query with own domain at',
    input: 'https://example.com/?u=a@tinnox.com.au',
    expected: { ok: true, href: 'https://example.com/?u=a@tinnox.com.au' },
  },
  {
    note: 'fragment with own domain at',
    input: 'https://example.com/#a@tinnox.com.au',
    expected: { ok: true, href: 'https://example.com/#a@tinnox.com.au' },
  },
  {
    note: 'path with own domain',
    input: 'https://example.com/tinnox.com.au',
    expected: { ok: true, href: 'https://example.com/tinnox.com.au' },
  },
  {
    note: 'lookalike evil subdomain',
    input: 'https://tinnox.com.au.evil.example.com/',
    expected: { ok: true, href: 'https://tinnox.com.au.evil.example.com/' },
  },
  {
    note: 'lookalike xtinnox',
    input: 'https://xtinnox.com.au/',
    expected: { ok: true, href: 'https://xtinnox.com.au/' },
  },
  {
    note: 'lookalike hyphen',
    input: 'https://my-tinnox.com.au/',
    expected: { ok: true, href: 'https://my-tinnox.com.au/' },
  },
  {
    note: 'lookalike tinnox.com',
    input: 'https://tinnox.com/',
    expected: { ok: true, href: 'https://tinnox.com/' },
  },
  {
    note: 'idn bucher',
    input: 'https://b\u00fccher.de/',
    expected: { ok: true, href: 'https://xn--bcher-kva.de/' },
  },
  {
    note: 'existing punycode',
    input: 'https://xn--bcher-kva.de/',
    expected: { ok: true, href: 'https://xn--bcher-kva.de/' },
  },
  {
    note: 'idn upper case umlaut',
    input: 'https://B\u00dcCHER.de/',
    expected: { ok: true, href: 'https://xn--bcher-kva.de/' },
  },
  {
    note: 'sharp s mapping',
    input: 'https://stra\u00dfe.de/',
    expected: { ok: true, href: 'https://xn--strae-oqa.de/' },
  },
  {
    note: 'numeric-looking labels ending in name',
    input: 'https://1.2.3.example.com/',
    expected: { ok: true, href: 'https://1.2.3.example.com/' },
  },
  {
    note: 'local.example.com accepted',
    input: 'https://local.example.com/',
    expected: { ok: true, href: 'https://local.example.com/' },
  },
  {
    note: 'localhost.example.com accepted',
    input: 'https://localhost.example.com/',
    expected: { ok: true, href: 'https://localhost.example.com/' },
  },
  {
    note: 'internal.example.com accepted',
    input: 'https://internal.example.com/',
    expected: { ok: true, href: 'https://internal.example.com/' },
  },
  {
    note: 'test.example.com accepted',
    input: 'https://test.example.com/',
    expected: { ok: true, href: 'https://test.example.com/' },
  },
  {
    note: 'testing.com not reserved',
    input: 'https://testing.com/',
    expected: { ok: true, href: 'https://testing.com/' },
  },
  {
    note: '.test host refused by default',
    input: 'https://site.test/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: '.test host under e2e',
    input: 'https://site.test/',
    rules: 'e2e',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'e2e suffix host',
    input: 'https://shop.pages.test/',
    rules: 'e2e',
    expected: { ok: true, href: 'https://shop.pages.test/' },
  },
  {
    note: 'e2e suffix host refused by default',
    input: 'https://shop.pages.test/',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'e2e other .test host still refused',
    input: 'https://other.test/',
    rules: 'e2e',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'e2e lifts only .test, localhost still refused',
    input: 'https://localhost/',
    rules: 'e2e',
    expected: { ok: false, problem: 'reserved_name' },
  },
  {
    note: 'e2e: port still refused',
    input: 'https://shop.pages.test:8443/',
    rules: 'e2e',
    expected: { ok: false, problem: 'port' },
  },
  {
    note: 'e2e: ip still refused',
    input: 'https://127.0.0.1/',
    rules: 'e2e',
    expected: { ok: false, problem: 'ip_address' },
  },
  {
    note: 'e2e: own domain tinnox-one refused',
    input: 'https://a.tinnox-one.com.au/',
    rules: 'e2e',
    expected: { ok: false, problem: 'own_domain' },
  },
  {
    note: 'e2e: tinnox.com.au no longer own',
    input: 'https://tinnox.com.au/',
    rules: 'e2e',
    expected: { ok: true, href: 'https://tinnox.com.au/' },
  },
  {
    note: 'e2e: pages.test itself',
    input: 'https://pages.test/',
    rules: 'e2e',
    expected: { ok: true, href: 'https://pages.test/' },
  },
  {
    note: 'path query fragment kept',
    input: 'https://example.com/a/b?x=1&y=2#frag',
    expected: { ok: true, href: 'https://example.com/a/b?x=1&y=2#frag' },
  },
  {
    note: 'dot segments normalised',
    input: 'https://example.com/a/../b/./c',
    expected: { ok: true, href: 'https://example.com/b/c' },
  },
  {
    note: 'percent in path',
    input: 'https://example.com/a%20b',
    expected: { ok: true, href: 'https://example.com/a%20b' },
  },
  {
    note: 'space-like encoded',
    input: 'https://example.com/?q=%0A',
    expected: { ok: true, href: 'https://example.com/?q=%0A' },
  },
  {
    note: 'hostname with underscore',
    input: 'https://my_site.example.com/',
    expected: { ok: true, href: 'https://my_site.example.com/' },
  },
  {
    note: 'hyphen start label',
    input: 'https://-a.example.com/',
    expected: { ok: true, href: 'https://-a.example.com/' },
  },
  {
    note: 'empty label in host',
    input: 'https://a..example.com/',
    expected: { ok: false, problem: 'not_a_url' },
  },
  {
    note: 'leading dot in host',
    input: 'https://.example.com/',
    expected: { ok: false, problem: 'not_a_url' },
  },
  {
    note: 'empty host with path',
    input: 'https:///path',
    expected: { ok: false, problem: 'single_label' },
  },
  {
    note: 'www subdomain',
    input: 'https://www.example.org/news',
    expected: { ok: true, href: 'https://www.example.org/news' },
  },
  {
    note: 'long but valid subdomain',
    input: 'https://' + 'a'.repeat(63) + '.example.com/',
    expected: { ok: true, href: 'https://' + 'a'.repeat(63) + '.example.com/' },
  },
];

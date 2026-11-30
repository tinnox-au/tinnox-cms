// UTX-05 (step 42a): the raw-address rule against fixture code. The messages are pinned word for
// word (D16): they are what an author reads, and they must name the function to use instead.
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from './no-raw-address.ts';

// ESLint looks for global describe and it, which the unit project does not define. itOnly stays
// unset: a focused case is a red run (U-15).
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: { window: 'readonly', location: 'readonly', history: 'readonly' },
  },
});

const HISTORY =
  "changes the address behind the router's back: the router keeps its own copy of the location, so the Back button, the leave guard and the next navigation can disagree with the address bar (UTX-05). To read a one-time marker from the address and remove it, call consumeUrlMarker(name) for a query parameter or consumeUrlFragment() for the fragment (apps/portal/src/lib/urlMarker.ts), which remove it through the router. To change the address on purpose, use useNavigate() or setSearchParams of react-router-dom.";
const history = (name: string) => `A hand-written history.${name}() ${HISTORY}`;

const LOCATION =
  'is a navigation the router does not see (UTX-05): its own copy of the location, the Back button and the leave guard are left out of it. To leave the portal for another address (the identity provider after sign-out), call leaveTo(url) from apps/portal/src/lib/urlMarker.ts; to move inside the portal, use <Link>, useNavigate() or setSearchParams of react-router-dom.';
const location = (what: string) => `Writing to the location (${what}) ${LOCATION}`;

tester.run('no-raw-address (UTX-05)', rule, {
  valid: [
    {
      name: 'a marker read and removed through consumeUrlMarker',
      code: `const value = consumeUrlMarker('authError');`,
    },
    {
      name: 'the address read, not written',
      code: `const q = new URLSearchParams(window.location.search); const h = window.location.hash.slice(1);`,
    },
    {
      name: 'the router moves the address',
      code: `const navigate = useNavigate(); navigate('/screens', { replace: true });`,
    },
    {
      name: "a router's location named location",
      code: `function A() { const location = useLocation(); const s = location.search; return location.pathname; }`,
    },
    {
      name: 'a string called location has its own replace',
      code: `function f(location: string) { return location.replace('a', 'b'); }`,
    },
    {
      name: 'a location of another object',
      code: `place.location = 'Lobby'; props.location.href = 'x'; window.location.href.replace('a', 'b');`,
    },
    {
      name: 'a reload leaves the address as it is',
      code: `window.location.reload();`,
    },
    {
      name: "a parent or top that is the file's own variable",
      code: `function f(parent: Node, top: Place) { parent.location = 'x'; top.location.href = 'y'; }`,
    },
    {
      name: 'a window.open into a new tab, and an open of another object',
      code: `window.open(url, '_blank'); window.open(url); door.open(url, '_self'); window.open(url, target);`,
    },
    {
      name: 'history moved by the browser',
      code: `window.history.back(); history.go(-1);`,
    },
  ],
  invalid: [
    {
      name: 'window.history.replaceState',
      code: `window.history.replaceState(null, '', window.location.pathname);`,
      errors: [{ message: history('replaceState') }],
    },
    {
      name: 'history.pushState',
      code: `history.pushState({}, '', '/next');`,
      errors: [{ message: history('pushState') }],
    },
    {
      name: 'replaceState by a string key and through an alias of history',
      code: `window.history['replaceState'](null, ''); const h = window.history; h.pushState(null, '');`,
      errors: [{ message: history('replaceState') }, { message: history('pushState') }],
    },
    {
      name: 'window.location.assign and replace',
      code: `window.location.assign(url); location.replace(url);`,
      errors: [
        { message: location('window.location.assign()') },
        { message: location('location.replace()') },
      ],
    },
    {
      name: 'an assignment to the location',
      code: `window.location = url; location = url; document.location = url;`,
      errors: [
        { message: location('window.location') },
        { message: location('location') },
        { message: location('document.location') },
      ],
    },
    {
      name: 'an assignment to a part of the location',
      code: `window.location.href = url; location.hash = '#x'; globalThis.location.search = '?a=1';`,
      errors: [
        { message: location('window.location.href') },
        { message: location('location.hash') },
        { message: location('globalThis.location.search') },
      ],
    },
    {
      name: 'the location of top, parent and the windows reached through them',
      code: `window.top.location.href = url; parent.location = url; top.location.replace(url); window.parent.location.hash = '';`,
      errors: [
        { message: location('window.top.location.href') },
        { message: location('parent.location') },
        { message: location('top.location.replace()') },
        { message: location('window.parent.location.hash') },
      ],
    },
    {
      name: 'window.open into the page itself',
      code: `window.open(url, '_self'); open(url, '_top'); globalThis.open(url, "_parent");`,
      errors: [
        { message: location("window.open(…, '_self')") },
        { message: location("open(…, '_top')") },
        { message: location("globalThis.open(…, '_parent')") },
      ],
    },
    {
      name: 'a compound assignment',
      code: `window.location.hash += 'x';`,
      errors: [{ message: location('window.location.hash') }],
    },
  ],
});

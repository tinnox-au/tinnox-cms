// Starts the page against the elements of its own index.html, with a stand-in for each
// dependency, for the tests that run in the component project (*.browser.test.ts).
import { afterEach, beforeEach, vi } from 'vitest';
import indexHtml from '../index.html?raw';
import { startApp, type AppDependencies } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import type { PageLoad } from './platform/page-source.ts';

/**
 * No test starts a call. The page has a link to 000, and a Mac can hand a `tel:` address to
 * FaceTime or to a paired iPhone: a press on any link to a phone number is stopped here before
 * the browser acts, in every test that starts the page, and no test presses the link while its
 * address is a real number (visitor.browser.test.ts changes it first).
 */
window.addEventListener(
  'click',
  (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="tel:" i]') : null;
    if (link !== null) event.preventDefault();
  },
  { capture: true },
);

/**
 * For a file of layout tests: each page is taken away and its clock stopped after its test. A page
 * left running goes on setting the class of the one body each second, and the map's height with it.
 */
export function stopPagesAfterEach(): void {
  beforeEach(() => {
    vi.spyOn(window, 'setInterval');
  });
  afterEach(() => {
    for (const { value } of vi.mocked(window.setInterval).mock.results) {
      window.clearInterval(value as number);
    }
    vi.restoreAllMocks();
    document.body.replaceChildren();
    document.body.className = '';
  });
}

export function start(
  load: PageLoad,
  development: boolean,
  overrides: Partial<AppDependencies> = {},
): void {
  mountElements();
  startWith(load, development, overrides);
}

/** The same on the page as it is laid out: the body of index.html, for a test of where things are. */
export function startWhole(load: PageLoad, overrides: Partial<AppDependencies> = {}): void {
  mountWhole();
  startWith(load, false, overrides);
}

/** The body of index.html alone, as a browser has it while the page's script has not run. */
export function mountWhole(): void {
  document.body.replaceChildren(...bodyOfIndexHtml());
}

/** What stands in the body of index.html, built node by node: no string is parsed as markup. */
function bodyOfIndexHtml(): ChildNode[] {
  const root = document.createElement('div');
  let at: Element = root;
  const inside = /<body>(.*?)<script/s.exec(indexHtml)?.[1] ?? '';
  for (const [, , closes, tag = '', attributes = '', text] of inside.matchAll(
    /(<!--.*?-->)|<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gs,
  )) {
    if (text !== undefined) at.append(text);
    else if (closes === '/') at = at.parentElement ?? root;
    else if (tag !== '') {
      const node = document.createElement(tag);
      for (const [, name = '', value = ''] of attributes.matchAll(/([a-z-]+)(?:="([^"]*)")?/g))
        node.setAttribute(name, value);
      at.append(node);
      if (tag !== 'input') at = node;
    }
  }
  return [...root.childNodes];
}

function mountElements(): void {
  // Every element of index.html that has an id, made as that tag with the same id and `hidden`
  // (the app finds all it needs by id; markup is not parsed from a string here).
  document.body.replaceChildren(
    ...[...indexHtml.matchAll(/<([a-z0-9]+)\b([^>]*)>/g)].flatMap(
      ([, tag = '', attributes = '']) => {
        const id = /\bid="([^"]+)"/.exec(attributes)?.[1];
        if (id === undefined) return [];
        const node = document.createElement(tag);
        node.id = id;
        node.hidden = /\shidden(\s|$)/.test(attributes);
        return [node];
      },
    ),
  );
}

function startWith(
  load: PageLoad,
  development: boolean,
  overrides: Partial<AppDependencies>,
): void {
  const deps: AppDependencies = {
    loadPage: () => Promise.resolve(load),
    link: parseFragment('#t=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_'),
    host: 'map.example.test',
    origin: 'https://map.example.test',
    development,
    positionWatch: { start: () => () => undefined },
    wakeLock: { request: () => undefined },
    speech: null,
    createMapView: () => null,
    clock: Date.now,
    restart: () => undefined,
    share: () => Promise.resolve('shared'),
    ...overrides,
  };
  startApp(deps);
}

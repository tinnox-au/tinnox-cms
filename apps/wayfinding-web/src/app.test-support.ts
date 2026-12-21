// Starts the page against the elements of its own index.html, with a stand-in for each
// dependency, for the tests that run in the component project (*.browser.test.ts).
import indexHtml from '../index.html?raw';
import { startApp, type AppDependencies } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import type { PageLoad } from './platform/page-source.ts';

export function start(
  load: PageLoad,
  development: boolean,
  overrides: Partial<AppDependencies> = {},
): void {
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
  const deps: AppDependencies = {
    loadPage: () => Promise.resolve(load),
    link: parseFragment('#t=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_'),
    host: 'map.example.test',
    development,
    positionWatch: { start: () => () => undefined },
    wakeLock: { request: () => undefined },
    createMapView: () => null,
    clock: Date.now,
    restart: () => undefined,
    ...overrides,
  };
  startApp(deps);
}

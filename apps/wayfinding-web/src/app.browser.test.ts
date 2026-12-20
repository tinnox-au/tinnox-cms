// The page's start-up with a real DOM: what a visitor sees and hears when there is no map to show,
// and that only the development server shows the checker's words. It runs in the component
// project, in headless Chromium, because startApp needs a document (the page's own index.html).
import { afterEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../index.html?raw';
import { startApp, type AppDependencies } from './app.ts';
import { PAGE_MESSAGES, type PageMessageKey } from './core/page-messages.ts';
import { parseFragment } from './core/fragment.ts';
import type { PageLoad } from './platform/page-source.ts';

const CHECKER_WORDS = 'levels[0].ref: a checker fault a visitor must never read';

function start(load: PageLoad, development: boolean): void {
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
  };
  startApp(deps);
}

const message = (key: PageMessageKey): PageLoad => ({
  kind: 'message',
  message: key,
  detail: [CHECKER_WORDS],
});

const pageText = (): string => document.body.innerText;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('a page with no map to show', () => {
  it.each(['not_answering', 'try_again', 'cannot_show'] as const)(
    'shows the fixed sentence for %s and none of the checker’s words to a visitor',
    async (key) => {
      start(message(key), false);
      await vi.waitFor(() => {
        expect(document.getElementById('problems-heading')?.textContent).toBe(
          PAGE_MESSAGES[key].heading,
        );
      });
      expect(document.getElementById('problem-intro')?.textContent).toBe(PAGE_MESSAGES[key].body);
      expect(document.getElementById('problem-list')?.children).toHaveLength(0);
      expect(document.body.textContent).not.toContain(CHECKER_WORDS);
      // The position buttons and the status line that points at a list are gone.
      expect(document.getElementById('actions')?.hidden).toBe(true);
      expect(document.getElementById('status-panel')?.hidden).toBe(true);
    },
  );

  it('lists the checker’s words in the development server, under the same sentence', async () => {
    start(message('cannot_show'), true);
    await vi.waitFor(() => {
      expect(document.getElementById('problem-list')?.textContent).toContain(CHECKER_WORDS);
    });
    expect(document.getElementById('problem-intro')?.textContent).toBe(
      PAGE_MESSAGES.cannot_show.body,
    );
  });

  it('puts the screen reader’s focus on the sentence, as the one live region is hidden', async () => {
    start(message('not_answering'), false);
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(document.getElementById('problems-heading'));
    });
    // The heading is on screen and is what the reader announces.
    expect(document.getElementById('problems')?.hidden).toBe(false);
    expect(pageText()).toContain(PAGE_MESSAGES.not_answering.heading);
  });

  it('shows the sentence about links, and no checker words, for an address with no link', async () => {
    start(message('no_link'), false);
    await vi.waitFor(() => {
      expect(document.getElementById('problems-heading')?.textContent).toBe(
        PAGE_MESSAGES.no_link.heading,
      );
    });
    expect(document.body.textContent).not.toContain(CHECKER_WORDS);
  });
});

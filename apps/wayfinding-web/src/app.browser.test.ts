// The page's start-up with a real DOM: what a visitor sees and hears when there is no map to show,
// and that only the development server shows the checker's words. It runs in the component
// project, in headless Chromium, because startApp needs a document (the page's own index.html).
import { afterEach, describe, expect, it, vi } from 'vitest';
import centreText from '../test-site/shopping-centre.json?raw';
import { start } from './app.test-support.ts';
import { PAGE_MESSAGES, type PageMessageKey } from './core/page-messages.ts';
import { checkSite } from './core/site.ts';
import type { LinkLoad, PageLoad } from './platform/page-source.ts';

const CHECKER_WORDS = 'levels[0].ref: a checker fault a visitor must never read';

const message = (key: PageMessageKey): PageLoad => ({
  kind: 'message',
  message: key,
  detail: [CHECKER_WORDS],
});

const pageText = (): string => document.body.innerText;

afterEach(() => {
  vi.useRealTimers();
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

/** The shopping centre test site opened through a link, one path closed for works until `endsAtMs`. */
const opened = (endsAtMs: number, clockOffsetMs = 0): LinkLoad => {
  const checked = checkSite({ kind: 'v2', document: JSON.parse(centreText) as unknown });
  if (!checked.ok) throw new Error('test-site/shopping-centre.json no longer passes the checker');
  return {
    kind: 'link',
    publicTitle: 'Invented Centre',
    startRef: null,
    closures: [
      { pathRefs: ['outside-240_m40-280_m40'], connectorRefs: [], reason: 'works', endsAtMs },
    ],
    clockOffsetMs,
    checked: checked.checked,
    warnings: [],
  };
};

describe('a page opened through a link', () => {
  it('opens a closure again at its end time, on the phone, without loading the map again', async () => {
    vi.useFakeTimers();
    let now = 1_000;
    const loadPage = vi.fn(() => Promise.resolve<PageLoad>(opened(60_000)));
    start(message('no_link'), false, { clock: () => now, loadPage });
    const note = () => document.getElementById('closure-note');
    await vi.waitFor(() => {
      expect(note()?.textContent).toBe(
        'Some paths are closed for now (works). Routes go around them. Follow the signs.',
      );
    });
    // The closure ends at its end time, not after it; the page looks each second.
    now = 60_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(note()?.hidden).toBe(true);
    expect(note()?.textContent).toBe('');
    expect(loadPage).toHaveBeenCalledTimes(1);
  });

  it('ends a closure by the server’s time on a phone whose clock is wrong', async () => {
    vi.useFakeTimers();
    // The phone's clock is an hour behind the server's, whose 60 seconds the closure ends at.
    const HOUR = 3_600_000;
    let now = 1_000 - HOUR;
    start(message('no_link'), false, {
      clock: () => now,
      loadPage: () => Promise.resolve<PageLoad>(opened(60_000, HOUR)),
    });
    const note = () => document.getElementById('closure-note');
    await vi.waitFor(() => {
      expect(note()?.textContent).toContain('Some paths are closed for now');
    });
    now = 59_000 - HOUR;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(note()?.hidden).toBe(false);
    now = 60_000 - HOUR;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(note()?.hidden).toBe(true);
  });

  it('starts again when the address changes under it, so one link’s map is never under another’s address', () => {
    const restart = vi.fn();
    start(message('no_link'), false, { restart });
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(restart).toHaveBeenCalledTimes(1);
  });
});

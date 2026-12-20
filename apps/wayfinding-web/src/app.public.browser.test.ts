// The page of the public build (src/developer-text.ts false): whatever it is handed, a visitor
// gets the fixed sentence and never a list of what the checker or the open said, even with
// `development` set. The build itself is checked for the lists' text (build/wayfinding-plugin.mjs,
// assertBuildText).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { start } from './app.test-support.ts';
import { PAGE_MESSAGES } from './core/page-messages.ts';
import type { PageLoad } from './platform/page-source.ts';

vi.mock('./developer-text.ts', () => ({ DEVELOPER_TEXT: false }));

const CHECKER_WORDS = 'levels[0].ref: a checker fault a visitor must never read';

afterEach(() => {
  document.body.replaceChildren();
});

describe('the page of the public build', () => {
  it.each<[string, PageLoad]>([
    ['a message with detail', { kind: 'message', message: 'cannot_show', detail: [CHECKER_WORDS] }],
    ['unreadable files', { kind: 'unreadable', problems: [{ file: 'x', message: CHECKER_WORDS }] }],
  ])('shows the fixed sentence and no list for %s', async (_, load) => {
    start(load, true);
    await vi.waitFor(() => {
      expect(document.getElementById('problems-heading')?.textContent).toBe(
        PAGE_MESSAGES.cannot_show.heading,
      );
    });
    expect(document.getElementById('problem-list')?.children).toHaveLength(0);
    expect(document.getElementById('warnings')?.hidden).toBe(true);
    expect(document.body.textContent).not.toContain(CHECKER_WORDS);
  });
});

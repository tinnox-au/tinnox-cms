/**
 * A list's summary line (NameCell's `summary`, `.tx-list-summary`) on Playlists, Schedules and
 * Layouts, which the page scans (pages.a11y.test.tsx) open but do not measure. Once the table has dropped
 * the columns the line repeats, a phone shows every fact of it whole, wrapping between them
 * rather than cutting the last one (whether any screen uses the item); while those columns show,
 * the line is not drawn, so nothing is said twice.
 *
 * Each page is opened in the real application frame, as in listFilterRow.phone.test.tsx, so the
 * shell's own padding counts in what fits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../api/index.ts';
import { box, open } from '../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { setPageWidth } from '../../testFrame.test-support.ts';
import '../../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('../../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

/** The narrowest phone the portal supports and the common iPhone widths. */
const PHONE_WIDTHS = [320, 375, 390] as const;

/** The summary line of each row, and the cell it is in. */
function summaries(): { readonly line: HTMLElement; readonly cell: HTMLElement }[] {
  return [...document.querySelectorAll<HTMLElement>('.tx-list-summary')].map((line) => {
    const cell = line.closest('td');
    if (!(cell instanceof HTMLElement)) throw new Error('a summary line outside a cell');
    return { line, cell };
  });
}

/** How far the summary's facts are cut or reach past their cell, in px; 0 when all show whole. */
function cutOff(): number {
  return Math.max(
    0,
    ...summaries().flatMap(({ line, cell }) =>
      [...line.querySelectorAll('.tx-list-summary__part')].map((part) => {
        const fact = part.querySelector('.tx-list-summary__fact');
        if (fact === null) throw new Error('a summary part without its fact');
        return Math.max(
          fact.scrollWidth - fact.clientWidth,
          box(part).right - (box(cell).right - parseFloat(getComputedStyle(cell).paddingInlineEnd)),
        );
      }),
    ),
  );
}

/**
 * The line's text without the elements `hidden` matches: without `.tx-visually-hidden`, what is
 * drawn; without `[aria-hidden="true"]`, what assistive technology reads.
 */
function textWithout(line: HTMLElement, hidden: string): string {
  const copy = line.cloneNode(true);
  if (!(copy instanceof HTMLElement)) throw new Error('a summary line that is not an element');
  for (const element of copy.querySelectorAll(hidden)) element.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The tooltip of each fact of the first summary line, in order. */
const tooltips = () =>
  [...(summaries()[0]?.line.querySelectorAll('.tx-list-summary__fact') ?? [])].map((fact) =>
    fact.getAttribute('title'),
  );

/** The height each summary line is drawn at; 0 for a line that is not drawn. */
function drawn(): number[] {
  const lines = summaries();
  if (lines.length === 0) throw new Error('No summary lines');
  return lines.map(({ line }) => box(line).height);
}

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  before = window.location.href;
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

describe("a list's summary line on a phone", () => {
  for (const { path, row, facts } of [
    { path: '/playlists', row: 'Playlist 8', facts: '2 items · 0:20 · No screens' },
    {
      path: '/schedules',
      row: 'Schedule 1',
      facts: 'Default: Lobby loop · No events · Not assigned',
    },
    { path: '/layouts', row: 'Layout 1', facts: 'Main zone: Menu · 2 zones' },
  ]) {
    it(`${path}: every fact shows whole on a phone, and the line leaves once its columns show`, async () => {
      await setPageWidth(PHONE_WIDTHS[0]);
      const screen = await open(path);
      await expect.element(screen.getByText(row)).toBeInTheDocument();
      expect(summaries().length).toBeGreaterThan(0);
      for (const { line } of summaries()) {
        expect(textWithout(line, '.tx-visually-hidden'), 'what is drawn').toBe(facts);
        // The dots are not read; a comma keeps one fact from running into the next.
        expect(textWithout(line, '[aria-hidden="true"]'), 'what is read').toBe(
          facts.split(' · ').join(', '),
        );
      }
      // A cut fact's tooltip holds the fact alone, not the dot drawn after it.
      expect(tooltips()).toEqual(facts.split(' · '));

      // The first width is fitted on render. At each wider phone width the line may already
      // show, but the table tries to bring a column back (writes data-drop) on a later frame.
      let fittedAt = window.innerWidth;
      const observer = new MutationObserver(() => {
        fittedAt = window.innerWidth;
      });
      observer.observe(summaries()[0]!.cell.closest('table')!, { attributeFilter: ['data-drop'] });
      try {
        for (const width of PHONE_WIDTHS) {
          await setPageWidth(width);
          const at = `at ${String(width)} px`;
          await expect.poll(() => fittedAt, { timeout: 5_000 }).toBe(width);
          await expect
            .poll(() => Math.min(...drawn()), { message: `the summary line is drawn ${at}` })
            .toBeGreaterThan(0);
          expect(cutOff(), `how far a fact is cut ${at}`).toBeLessThanOrEqual(0);
        }
      } finally {
        observer.disconnect();
      }

      await setPageWidth(1280);
      // The line disappears once the table has fitted its columns after ResizeObserver fires.
      await expect
        .poll(() => Math.max(...drawn()), {
          message: 'the summary line at 1280 px',
          timeout: 5_000,
        })
        .toBe(0);
    });
  }

  it('/playlists: a fact wider than its cell is cut inside it, not drawn past it', async () => {
    await setPageWidth(375);
    const screen = await open('/playlists');
    await expect.element(screen.getByText('Playlist 8')).toBeInTheDocument();
    await expect.poll(() => Math.min(...drawn())).toBeGreaterThan(0);
    const { line, cell } = summaries()[0]!;
    const fact = line.querySelector('.tx-list-summary__fact')!;
    fact.textContent = 'A fact that is wider than any phone '.repeat(3);
    expect(fact.scrollWidth).toBeGreaterThan(fact.clientWidth);
    expect(box(line).right).toBeLessThanOrEqual(box(cell).right);
  });
});

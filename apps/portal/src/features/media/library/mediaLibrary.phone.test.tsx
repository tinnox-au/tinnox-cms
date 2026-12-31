/**
 * The media library at phone and tablet widths, which the page scans (pages.a11y.test.tsx) open
 * but do not measure:
 *
 * - On a phone the browse controls keep four lines above the list: the search with Add media
 *   after it (its plus sign only under 360 px, its name kept); the status and tag chips on a sideways-scrolling rail as wide as the line; the
 *   folder chips on a rail of their own; sort, the view toggle and refresh together. Every chip
 *   of a rail can be scrolled into view, and the page itself never scrolls sideways.
 * - From 640 px the rails are no boxes, so the chips wrap with their rows as before.
 * - Columns leave one priority step at a time: on a tablet in portrait the list keeps Kind and
 *   Modified when only Tags has to go.
 * - In a phone-narrow table a failed file's note is cut to the tile's two lines, with its code
 *   and without the inspection detail, which a wider table still shows.
 *
 * Each page is opened in the real application frame, as in listFilterRow.phone.test.tsx, so the
 * shell's own padding counts in what fits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from '../../../api/index.ts';
import { box, one, open } from '../../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../../pageScans.test-support.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { setPageWidth } from '../../../testFrame.test-support.ts';
import { expectSelectionBarFits } from '../../../ui/selectionBar.test-support.ts';
import '../../../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('../../../api/index.ts', () => {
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

/** The narrowest phone the portal supports, the common iPhone widths and the largest. */
const PHONE_WIDTHS = [320, 375, 390, 430] as const;

const middle = (element: Element) => box(element).top + box(element).height / 2;

/** The two rails: status and tag chips, then the folder chips. */
const chipRail = () => one('.tx-media-library .tx-filter-row .tx-chip-rail');
const folderRail = () => one('[data-testid="media-library-folders"] .tx-chip-rail');

/** The distinct tops of the chips (and menu buttons) in a rail: one value is one line. */
function lineTops(rail: HTMLElement): Set<number> {
  return new Set([...rail.querySelectorAll('button')].map((button) => Math.round(box(button).top)));
}

/** The header cells of the list's table that are drawn, by their text. */
function shownColumns(): string[] {
  return [...document.querySelectorAll('.tx-media-library .tx-table thead th')]
    .filter((cell) => box(cell).width > 0)
    .map((cell) => (cell.textContent ?? '').trim())
    .filter((text) => text !== '');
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
  vi.useRealTimers();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

describe('the media library on a phone and a tablet', () => {
  it('keeps all five buttons and the count inside the phone bar without clipping or overlap', async () => {
    await setPageWidth(390);
    const screen = await open('/media');
    await screen.getByRole('checkbox', { name: 'Select Breakfast menu' }).click();
    await screen.getByRole('checkbox', { name: 'Select Welcome film' }).click();
    const bar = screen.getByRole('region', { name: 'Selected files' });
    const add = bar.getByRole('button', { name: 'Add to playlist' });
    await expect.element(add).toBeEnabled();
    // The focus ring extends four pixels beyond the button (styles/tokens.css).
    const ring = 4;
    for (const blocked of [false, true]) {
      if (blocked) {
        await screen.getByRole('checkbox', { name: 'Select Lunch specials' }).click();
        await expect.element(bar.getByText('1 file not ready')).toBeVisible();
      }
      for (const width of PHONE_WIDTHS) {
        await setPageWidth(width, 640);
        await expect
          .poll(
            () => {
              window.scrollTo(0, document.documentElement.scrollHeight);
              return box(one('.tx-pagination')).bottom - box(bar.element()).top;
            },
            { message: `pagination above the bar at ${String(width)} px` },
          )
          .toBeLessThanOrEqual(0);
        expectSelectionBarFits(width);
        const bounds = box(bar.element());
        expect(bounds.top).toBeGreaterThanOrEqual(0);
        expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight);
        const parts = [
          ...bar
            .element()
            .querySelectorAll<HTMLElement>('button, .tx-selection-bar__count, .tx-caption'),
        ];
        expect(parts).toHaveLength(blocked ? 7 : 6);
        for (const [index, part] of parts.entries()) {
          const rect = box(part);
          expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth);
          expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
          expect(rect.right).toBeLessThanOrEqual(bounds.right);
          expect(rect.top).toBeGreaterThanOrEqual(bounds.top);
          expect(rect.bottom).toBeLessThanOrEqual(bounds.bottom);
          for (const other of parts.slice(0, index)) {
            const b = box(other);
            expect(
              rect.left >= b.right + ring ||
                rect.right + ring <= b.left ||
                rect.top >= b.bottom + ring ||
                rect.bottom + ring <= b.top,
              `No room for focus between ${part.textContent} and ${other.textContent} at ${width} px`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('keeps the browse controls to four lines on a phone, every chip in reach', async () => {
    await setPageWidth(PHONE_WIDTHS[0]);
    const screen = await open('/media');
    await expect.element(screen.getByText('Breakfast menu')).toBeInTheDocument();
    await expect.element(screen.getByTestId('media-library-tag-filter')).toBeVisible();
    await expect.element(screen.getByTestId('media-library-folder-new')).toBeInTheDocument();
    const search = () => one('.tx-media-library .tx-search');
    const add = () => one('[data-testid="media-library-add"]');
    const sort = () => one('[data-testid="media-library-sort"]');
    const refresh = () => one('[data-testid="media-library-refresh"]');

    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      // Polled: what the page measures for itself (the table's columns) settles after a resize.
      await expect
        .poll(() => document.documentElement.scrollWidth, { message: `the page's width ${at}` })
        .toBeLessThanOrEqual(width);

      // Add media on the search's line; the status and tag chips under both, on a line of their
      // own as wide as the search's.
      expect(middle(add()), `Add media on the search's line ${at}`).toBeCloseTo(
        middle(search()),
        0,
      );
      expect(box(add()).right, `Add media in view ${at}`).toBeLessThanOrEqual(width);
      // Under 360 px the button is its plus sign only, so the search keeps room for its words;
      // the button keeps its name.
      expect(box(search()).width, `the search's width ${at}`).toBeGreaterThanOrEqual(180);
      await expect.element(screen.getByRole('button', { name: 'Add media' })).toBeVisible();
      expect(lineTops(chipRail()).size, `the status and tag chips' lines ${at}`).toBe(1);
      expect(box(chipRail()).top, `the chips under the search ${at}`).toBeGreaterThan(
        box(add()).bottom,
      );
      expect(box(chipRail()).width, `the chips' line ${at}`).toBeGreaterThanOrEqual(
        box(add()).right - box(search()).left,
      );

      // The folders: one line of their own, "New folder" with them.
      expect(lineTops(folderRail()).size, `the folder chips' lines ${at}`).toBe(1);
      expect(box(folderRail()).top, `the folders under the chips ${at}`).toBeGreaterThan(
        box(chipRail()).bottom,
      );

      // Sort, the view toggle and refresh share one line: refresh is not left alone on one.
      expect(middle(refresh()), `refresh on the sort line ${at}`).toBeCloseTo(middle(sort()), 0);
      expect(box(sort()).top, `sort under the folders ${at}`).toBeGreaterThan(
        box(folderRail()).bottom,
      );

      // Each rail scrolls inside itself, and its last control can be brought into view.
      for (const rail of [chipRail(), folderRail()]) {
        rail.scrollLeft = rail.scrollWidth;
        const buttons = [...rail.querySelectorAll('button')];
        const last = buttons[buttons.length - 1];
        if (last === undefined) throw new Error('a rail has no buttons');
        await expect
          .poll(() => box(last).right, { message: `the last of a rail in view ${at}` })
          .toBeLessThanOrEqual(box(rail).right + 1);
        expect(box(last).left, `the last of a rail in view ${at}`).toBeGreaterThanOrEqual(
          box(rail).left - 1,
        );
        rail.scrollLeft = 0;
      }
    }

    // From 640 px the rails are no boxes: the chips wrap with the rest of their rows.
    await setPageWidth(768);
    await expect
      .poll(() => getComputedStyle(chipRail()).display, { message: 'the chip rail at 768 px' })
      .toBe('contents');
    expect(getComputedStyle(folderRail()).display).toBe('contents');
  });

  // The files are of November 2026: a date of another year has the year in it.
  it.each([
    ['this year', '2026-11-16T03:00:00.000Z', /^14 Nov, /],
    ['last year', '2027-02-16T03:00:00.000Z', /^14 Nov 2026$/],
  ])('on a tablet in portrait lets Tags go alone, with files of %s', async (_, now, modified) => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(now) });
    await setPageWidth(768, 1024);
    const screen = await open('/media');
    await expect.element(screen.getByText('Breakfast menu')).toBeInTheDocument();
    await expect
      .poll(shownColumns, { message: 'the columns at 768 px' })
      .toEqual(['Name', 'Kind', 'Modified', 'Status', 'Actions']);
    expect(one('.tx-media-library .tx-table tbody time').textContent).toMatch(modified);

    await setPageWidth(1280);
    await expect
      .poll(shownColumns, { message: 'the columns at 1280 px' })
      .toEqual(['Name', 'Kind', 'Tags', 'Modified', 'Status', 'Actions']);
  });

  it("cuts a failed file's note to two lines and its code in a phone-narrow table", async () => {
    await setPageWidth(PHONE_WIDTHS[1]);
    const screen = await open('/media');
    const note = screen.getByTestId('media-library-failure');
    await expect.element(note).toBeInTheDocument();
    const message = () => one('.tx-media-library__failure-message', note.element());
    const code = () => one('.tx-media-library__failure-code', note.element());
    const detail = () => one('.tx-media-library__failure-detail', note.element());
    const lineHeight = () => parseFloat(getComputedStyle(message()).lineHeight);

    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width);
      const at = `at ${String(width)} px`;
      await expect
        .poll(() => box(message()).height, { message: `the explanation's height ${at}` })
        .toBeLessThanOrEqual(2 * lineHeight() + 1);
      expect(box(code()).height, `the code is shown ${at}`).toBeGreaterThan(0);
      expect(box(detail()).height, `the inspection detail is left out ${at}`).toBe(0);
    }

    // A wider table has room for the whole note.
    await setPageWidth(1280);
    await expect
      .poll(() => box(detail()).height, { message: 'the inspection detail at 1280 px' })
      .toBeGreaterThan(0);
  });
});

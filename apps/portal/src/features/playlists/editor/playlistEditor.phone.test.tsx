/**
 * The playlist editor at phone width, which the page and dialog scans (pages.a11y.test.tsx,
 * dialogs.a11y.test.tsx) open but do not measure:
 *
 * - The header: the save state is read whole down to 320 px, "Unsaved changes" included;
 *   Discard and Save draft show their first word there and keep their full names.
 * - The library: in a phone-narrow card the items are rows, so a name is not cut, and the
 *   refresh button stays on the title's line.
 * - The pages of a document item: on a sheet, a page's own time and its skip box go under the
 *   page across the row's width, so the time's label is one line and its value is not cut.
 *
 * The editor is opened in the real application frame, as in phoneLayout.phone.test.tsx; the
 * dialog is the one its dialog scan renders (dialogScans.test-support.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { apiClient } from '../../../api/index.ts';
import { box, one, open } from '../../../appFrame.test-support.tsx';
import { scanNamed } from '../../../dialogScans.test-support.tsx';
import { ID } from '../../../lib/mediaLibrary.test-support.ts';
import { serveOrganisation } from '../../../pageScans.test-support.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { setPageWidth } from '../../../testFrame.test-support.ts';
import '../../../styles/index.css';

// Every endpoint is a mock that serveOrganisation, or a scan's `serve`, gives an answer.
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

/** Two phones, the narrowest the portal supports first. */
const PHONE_WIDTHS = [320, 390] as const;

/** Text cut by an ellipsis is wider than the box that shows it. */
const cut = (element: HTMLElement) => element.scrollWidth > element.clientWidth;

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

describe('playlist editor on a phone', () => {
  it('reads the save state whole at 320 px, saved and unsaved', async () => {
    await setPageWidth(320);
    const screen = await open(`/playlists/${ID(8)}`);
    const state = screen.getByTestId('playlist-editor-save-state');
    await expect.element(state).toHaveTextContent('Saved');
    const text = () => one('.tx-playlist-editor-state__text', state.element());
    expect(cut(text()), '"Saved" is not cut').toBe(false);

    await userEvent.type(screen.getByLabelText('Playlist name'), ' and more');
    await expect.element(state).toHaveTextContent('Unsaved changes');
    expect(cut(text()), '"Unsaved changes" is not cut').toBe(false);
    // Both buttons show one word on the phone; their names are still the whole actions.
    const discard = screen.getByTestId('playlist-editor-discard');
    await expect.element(discard).toHaveAccessibleName('Discard changes');
    await expect
      .element(screen.getByTestId('playlist-editor-save'))
      .toHaveAccessibleName('Save draft');
    expect(box(discard.element()).right).toBeLessThanOrEqual(
      box(screen.getByTestId('playlist-editor-save').element()).left,
    );
  });

  for (const width of PHONE_WIDTHS) {
    it(`shows the library's items as rows with whole names at ${String(width)} px`, async () => {
      await setPageWidth(width);
      const screen = await open(`/playlists/${ID(8)}`);
      const items = screen.getByTestId('playlist-editor-library-item');
      await expect.element(items.first()).toBeVisible();
      const library = one('.tx-playlist-editor-library');
      const tiles = items.elements();
      expect(tiles.length).toBeGreaterThan(1);
      for (const tile of tiles) {
        // One item a row, across the card's content, its picture beside the name, not above it.
        const name = one('.tx-playlist-editor-media__name', tile);
        expect(box(tile).width).toBeGreaterThan(box(library).width / 2);
        expect(box(name).left).toBeGreaterThanOrEqual(
          box(one('.tx-playlist-editor-media__thumb', tile)).right,
        );
        expect(cut(name), 'the name is whole').toBe(false);
      }
      // The refresh button is on the title's line, not on a row of its own.
      const refresh = screen.getByTestId('playlist-editor-library-refresh').element();
      const title = one('.tx-card__header .tx-card__heading > :first-child', library);
      expect(box(refresh).top).toBeLessThan(box(title).bottom);
    });
  }

  for (const width of PHONE_WIDTHS) {
    it(`puts a page's time and skip box under the page at ${String(width)} px`, async () => {
      await setPageWidth(width);
      const scan = scanNamed('pages of a document item');
      scan.serve?.();
      const screen = await render(scan.element());
      const rows = screen.getByTestId('playlist-editor-page');
      await expect.element(rows.first()).toBeVisible();
      for (const row of rows.elements()) {
        const thumb = one('.tx-playlist-editor-pages__thumb', row);
        const time = one('.tx-playlist-editor-pages__time', row);
        const skip = one('.tx-playlist-editor-pages__skip', row);
        // The time takes the row's width, from the thumbnail's edge to the row's end.
        expect(Math.abs(box(time).left - box(thumb).left)).toBeLessThanOrEqual(1);
        expect(Math.abs(box(time).right - box(row).right)).toBeLessThanOrEqual(1);
        expect(box(time).top, 'the time is under the page').toBeGreaterThanOrEqual(
          box(thumb).bottom,
        );
        expect(box(one('.tx-field__label', time)).height, 'its label is one line').toBeLessThan(30);
        // The value is not under the "s" suffix: the input is at least the xs field's width.
        expect(box(one('input', time)).width).toBeGreaterThan(40);
        expect(box(skip).top, 'the skip box is under the time').toBeGreaterThanOrEqual(
          box(time).bottom,
        );
      }
    });
  }
});

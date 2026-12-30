import type * as Contracts from '@tinnox/contracts';
import type { DisplayDto, Role } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  emulateColorScheme,
  emulateForcedColors,
  expectAccessible,
  usePortalDocument,
} from '../../a11y.test-support.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import {
  display,
  LAYOUT,
  renderLayoutEditor,
  summary,
  type EditorScreen as Screen,
} from './layoutEditor.test-support.tsx';
import '../../styles/index.css';

const { listDisplays } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});
// No server answers here: a white picture stands in for each thumbnail, named by its media id, and
// the media BROKEN has none. Which address is asked for is MediaThumb.test.tsx's.
vi.mock('@tinnox/contracts', async (original) => {
  const actual = await original<typeof Contracts>();
  const picture = (id: string) =>
    id.startsWith('99')
      ? `data:image/png,#${id}`
      : `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='white'/%3E%3C/svg%3E#${id}`;
  return {
    ...actual,
    ROUTES: { ...actual.ROUTES, mediaThumbnail: picture, mediaPreview: picture },
  };
});

const BROKEN = 99;

/** Playlist `n` with the pictures of `media`. */
const shows = (n: number, media: readonly number[], more: Partial<PortalPlaylistSummary> = {}) =>
  summary(n, { previewMediaIds: media.map(ID), ...more });

const PLAYLISTS = [shows(1, [11, 12, 13]), shows(2, [21]), shows(3, [31])];

const FRAME = { width: window.innerWidth, height: window.innerHeight };

afterEach(async () => {
  await page.viewport(FRAME.width, FRAME.height);
  await emulateColorScheme(null);
  await emulateForcedColors(null);
});

async function renderPictures(
  playlists: readonly PortalPlaylistSummary[] = PLAYLISTS,
  role: Role = 'editor',
  screens: DisplayDto[] = [],
) {
  await page.viewport(1280, 900);
  listDisplays.mockResolvedValue(screens);
  return renderLayoutEditor({ playlists, role, wrap: (children) => <main>{children}</main> });
}

const zoneOf = (screen: Screen, index: number) =>
  screen.getByTestId(`layout-preview-zone-${String(index)}`).element();

const mediaOf = (zone: Element) => [...zone.querySelectorAll('img, video')];

/** The media whose pictures have loaded, zone by zone. */
const drawn = (screen: Screen) =>
  [...screen.container.querySelectorAll('[data-testid^="layout-preview-zone-"]')].map((zone) =>
    [...zone.querySelectorAll('[data-state="loaded"] :is(img, video)')].map(
      (media) => media.getAttribute('src')?.split('#')[1],
    ),
  );

const ids = (...zones: number[][]) => zones.map((zone) => zone.map(ID));

/** The WCAG contrast of two opaque colours, painted so that any CSS colour is read as sRGB. */
function contrast(a: string, b: string): number {
  const canvas = document.createElement('canvas').getContext('2d');
  if (canvas === null) throw new Error('no canvas');
  const luminance = (colour: string) => {
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0] = [...canvas.getImageData(0, 0, 1, 1).data].map((byte) => {
      const part = byte / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((one, two) => one - two);
  return (light + 0.05) / (dark + 0.05);
}

describe('LayoutPreview: the picture of each zone’s playlist (CMS-183)', () => {
  it('follows the draft: another playlist, Undo, Redo, Make main, Split and Remove', async () => {
    const screen = await renderPictures();
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));

    await screen.getByTestId('layout-zone-1-playlist').selectOptions('Playlist 3');
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [31]));
    await screen.getByTestId('layout-undo').click();
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));
    await screen.getByTestId('layout-redo').click();
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [31]));

    const act = async (zone: number, name: string) => {
      await screen.getByTestId(`layout-zone-${String(zone)}-actions`).click();
      await screen.getByRole('menuitem', { name }).click();
    };
    await act(1, 'Make main zone');
    await expect.poll(() => drawn(screen)).toEqual(ids([31], [11]));
    await act(1, 'Split into columns');
    // The new zone has no playlist yet.
    await expect.poll(() => drawn(screen)).toEqual(ids([31], [11], []));
    await act(1, 'Remove zone');
    await expect.poll(() => drawn(screen)).toEqual(ids([31], []));
  });

  it('shows a Viewer the same, as decoration: the description is unchanged and nothing takes focus', async () => {
    const bare = await renderPictures([summary(1), summary(2)], 'viewer');
    const words = bare.getByTestId('layout-preview').element().getAttribute('aria-label');
    await bare.unmount();
    const screen = await renderPictures(PLAYLISTS, 'viewer');
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));
    const frame = screen.getByTestId('layout-preview').element();
    expect(frame.getAttribute('aria-label')).toBe(words);
    expect(frame.getAttribute('role')).toBe('img');
    for (const media of mediaOf(frame))
      expect(media.closest('[aria-hidden="true"]')).not.toBeNull();
    const focusable = [...frame.querySelectorAll<HTMLElement>('*')].filter(
      (at) => at.tabIndex >= 0,
    );
    expect(focusable).toEqual([]);
  });

  it('stays the same element, with the same address, while an edge is dragged', async () => {
    const screen = await renderPictures();
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));
    const frame = screen.getByTestId('layout-preview').element();
    const before = mediaOf(frame);
    const changes: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const { type, attributeName, target } of records) {
        if (target instanceof Element && target.closest('.tx-shared-mosaic') !== null) {
          changes.push(`${type} ${attributeName ?? ''}`);
        }
      }
    });
    observer.observe(frame, { subtree: true, childList: true, attributes: true });

    const { width, height } = frame.getBoundingClientRect();
    await userEvent.dragAndDrop(screen.getByTestId('layout-preview-handle-0-s'), frame, {
      targetPosition: { x: width / 4, y: height / 2 },
      steps: 10,
    });
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('50');
    observer.disconnect();
    const after = mediaOf(frame);
    expect(after).toHaveLength(2);
    // toEqual would take another element that looks the same.
    for (const [index, media] of after.entries()) expect(media).toBe(before[index]);
    expect(changes).toEqual([]);
  });

  it('leaves every press to its zone, which it moves with it', async () => {
    const screen = await renderPictures();
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));
    await screen.getByTestId('layout-zone-1-right').fill('50');
    const band = zoneOf(screen, 1);
    const at = band.getBoundingClientRect();
    // Clear of the label and the handles, on the picture itself.
    expect(document.elementFromPoint(at.left + 20, at.bottom - 8)).toBe(band);
    const content = screen.getByTestId('layout-preview-content');
    await userEvent.dragAndDrop(screen.getByTestId('layout-preview-zone-1'), content, {
      sourcePosition: { x: 20, y: at.height - 8 },
      targetPosition: {
        x: at.width + 20,
        y: at.bottom - content.element().getBoundingClientRect().top - 8,
      },
    });
    await expect.element(screen.getByTestId('layout-zone-1-left')).toHaveValue('50');
    expect(drawn(screen)).toEqual(ids([11], [21]));
  });

  it('is whole or fills its zone, as the chosen screen shows it (CMS-258)', async () => {
    const covering = { ...display(8, 1920, 1080, null), defaultFit: 'cover' as const };
    const screen = await renderPictures(
      [
        shows(1, [11]),
        shows(2, [21], { previewFit: 'cover' }),
        shows(3, [31], { previewFit: 'contain' }),
      ],
      'editor',
      [display(7, 1920, 1080, null), covering],
    );
    const fits = () =>
      [0, 1].map((index) =>
        mediaOf(zoneOf(screen, index))
          .map((media) => getComputedStyle(media).objectFit)
          .join(),
      );
    const on = screen.getByLabelText('Preview on');
    // Playlist 1 leaves it to the screen; a general shape is a new screen, whose default is Contain.
    await expect.poll(fits).toEqual(['contain', 'cover']);
    await on.selectOptions('Screen 8 · 1920 × 1080');
    await expect.poll(fits).toEqual(['cover', 'cover']);
    await screen.getByTestId('layout-zone-1-playlist').selectOptions('Playlist 3');
    await expect.poll(fits).toEqual(['cover', 'contain']);
    await on.selectOptions('Screen 7 · 1920 × 1080');
    await expect.poll(fits).toEqual(['contain', 'contain']);

    // Beside a whole picture is the panel's own dark, not the zone's tint.
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [31]));
    const colour = (at: Element | null) => at && getComputedStyle(at).backgroundColor;
    expect(colour(zoneOf(screen, 1).querySelector('.tx-thumb'))).toBe(
      colour(screen.getByTestId('layout-preview').element()),
    );
  });

  it('leaves the plain outline and its label where there is nothing to show', async () => {
    const screen = await renderPictures([
      shows(1, [11]),
      summary(2, { name: 'Empty', itemCount: 0, kinds: [] }),
      summary(3, { name: 'Apps', kinds: ['app'] }),
      summary(4, { name: 'Maps', kinds: [], holdsWayfinding: true }),
      summary(5, { name: 'Pages', kinds: [], holdsWebPage: true }),
    ]);
    const band = zoneOf(screen, 1);
    for (const name of ['Empty', 'Apps', 'Maps', 'Pages', 'Choose a playlist']) {
      await screen.getByTestId('layout-zone-1-playlist').selectOptions(name);
      await expect
        .element(screen.getByTestId('layout-preview-zone-1'))
        .toMatchTextContent(name === 'Choose a playlist' ? 'no playlist chosen' : name);
      expect(band.querySelector('.tx-shared-mosaic'), name).toBeNull();
    }
  });

  it('leaves the plain outline for a playlist that is not in the list', async () => {
    const screen = await renderPictures([shows(1, [11])]);
    await expect.poll(() => drawn(screen)).toEqual(ids([11], []));
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .toMatchTextContent('Band: Playlist 2');
    expect(zoneOf(screen, 1).querySelector('.tx-shared-mosaic')).toBeNull();
  });

  it('shows the zone’s own tint, with no broken picture, when a thumbnail does not load', async () => {
    const screen = await renderPictures([
      shows(1, [BROKEN]),
      shows(2, [BROKEN], { kinds: ['video'] }),
    ]);
    const states = () =>
      [0, 1].map((index) =>
        zoneOf(screen, index).querySelector('.tx-thumb')?.getAttribute('data-state'),
      );
    await expect.poll(states).toEqual(['empty', 'empty']);
    for (const index of [0, 1]) {
      const zone = zoneOf(screen, index);
      expect(mediaOf(zone)).toEqual([]);
      for (const part of zone.querySelectorAll('.tx-shared-mosaic, .tx-shared-mosaic *')) {
        expect(getComputedStyle(part).backgroundColor).toBe('rgba(0, 0, 0, 0)');
      }
    }
  });
});

describe('LayoutPreview: a zone’s marks over its picture', () => {
  it.each(['light', 'dark', 'forced colours'] as const)(
    'keeps the label on a solid backing of 4.5:1 or more, in %s',
    async (mode) => {
      usePortalDocument();
      if (mode === 'forced colours') await emulateForcedColors('active');
      else await emulateColorScheme(mode);
      const screen = await renderPictures();
      await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));
      const readable = (words: string) => {
        const label = screen.getByText(words, { exact: true }).element();
        // The parts of a label have the backing, each its own.
        for (const part of label.childElementCount === 0 ? [label] : label.children) {
          const style = getComputedStyle(part);
          expect(style.backgroundColor).toMatch(/^rgb\(/);
          expect(contrast(style.color, style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
        }
      };
      readable('Main zone: Playlist 1');
      await expectAccessible(`layout preview, pictures (${mode})`);
      // The short form of a narrow zone.
      await screen.getByTestId('layout-zone-0-right').fill('10');
      await expect.element(screen.getByText('Main', { exact: true })).toBeVisible();
      readable('Main');
    },
  );

  it('keeps the picture inside the outline, lets the hatch through and hides no overlap', async () => {
    // The band is 14 px tall on this screen: too small, and tall enough in the frame for a picture.
    const small = display(7, 192, 96, LAYOUT.id);
    const screen = await renderPictures(PLAYLISTS, 'editor', [small]);
    await expect.poll(() => drawn(screen)).toEqual(ids([11], [21]));
    await expect.element(screen.getByTestId('layout-preview-zone-1')).toHaveAttribute('data-small');
    const picture = (index: number) => {
      const found = zoneOf(screen, index).querySelector('.tx-shared-mosaic');
      if (found === null) throw new Error(`zone ${String(index)} has no picture`);
      return found;
    };
    for (const index of [0, 1]) {
      const zone = zoneOf(screen, index).getBoundingClientRect();
      const inside = picture(index).getBoundingClientRect();
      // The selected zone's outline is 2 px wide.
      expect(inside.left - zone.left).toBeGreaterThan(2);
      expect(inside.top - zone.top).toBeGreaterThan(2);
      expect(zone.right - inside.right).toBeGreaterThan(2);
      expect(zone.bottom - inside.bottom).toBeGreaterThan(2);
    }
    const opacity = (index: number) => Number(getComputedStyle(picture(index)).opacity);
    expect(opacity(0)).toBe(1);
    expect(opacity(1)).toBeLessThanOrEqual(0.5);
    await screen.getByTestId('layout-zone-1-top').fill('60');
    await expect
      .element(screen.getByTestId('layout-preview-zone-0'))
      .toHaveAttribute('data-overlaps');
    // The upper zone's picture would veil the label and the edge of the one under it.
    for (const index of [0, 1]) expect(getComputedStyle(picture(index)).visibility).toBe('hidden');
  });

  it('keeps the short form whole and in the middle of a zone a few pixels wide', async () => {
    const screen = await renderPictures();
    await screen.getByLabelText('Preview on').selectOptions('portrait');
    await screen.getByTestId('layout-zone-1-right').fill('5');
    const short = screen.getByTestId('layout-preview-zone-1').getByText('2', { exact: true });
    await expect.element(short).toBeVisible();
    const zone = zoneOf(screen, 1).getBoundingClientRect();
    const at = short.element().getBoundingClientRect();
    expect(zone.width).toBeLessThan(14);
    expect(at.left).toBeGreaterThanOrEqual(zone.left);
    expect(at.right).toBeLessThanOrEqual(zone.right);
    expect(Math.abs(at.left + at.right - zone.left - zone.right)).toBeLessThan(1);
  });

  it('shows no picture in a zone too thin for its label', async () => {
    const screen = await renderPictures();
    await screen.getByTestId('layout-zone-0-bottom').fill('97');
    await screen.getByTestId('layout-zone-1-top').fill('97');
    await expect.poll(() => drawn(screen)[0]).toEqual([ID(11)]);
    const picture = zoneOf(screen, 1).querySelector('.tx-shared-mosaic');
    if (picture === null) throw new Error('the band has a playlist with a picture');
    expect(getComputedStyle(picture).display).toBe('none');
  });
});

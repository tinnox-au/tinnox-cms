import type { DisplayDto, LayoutDto, Role } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { MAPS_IN_TWO_ZONES } from '../../lib/wayfindingApps.ts';
import { WEB_PAGE_IN_ZONE_NOTE, WEB_PAGES_IN_TWO_ZONES } from '../../lib/webPages.ts';
import {
  presetLayout as layout,
  renderLayoutEditor,
  summary,
} from './layoutEditor.test-support.tsx';

const { listDisplays } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

/** Playlists 1 and 2 hold a web page, 4 to 6 a map, and 6 a map with touch on; 3 holds neither. */
const PLAYLISTS = [
  summary(1, { holdsWebPage: true }),
  summary(2, { holdsWebPage: true }),
  summary(3),
  summary(4, { holdsWayfinding: true }),
  summary(5, { holdsWayfinding: true }),
  summary(6, { holdsWayfinding: true, holdsTouchMap: true }),
];

async function renderEditor(initial: LayoutDto, role: Role = 'viewer') {
  listDisplays.mockResolvedValue([]);
  return renderLayoutEditor({ initial, playlists: PLAYLISTS, role });
}

describe('LayoutEditor: web pages in zones (CMS-18 sections 3 and 4.3)', () => {
  it('says nothing when no zone plays a web page', async () => {
    const screen = await renderEditor(layout(3, 3));
    await expect.element(screen.getByTestId('layout-zone-0')).toBeVisible();
    await expect.element(screen.getByTestId('layout-web-zone')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-web-zones')).not.toBeInTheDocument();
  });

  it('says that sites which refuse to be shown inside another page do not work in a zone', async () => {
    const screen = await renderEditor(layout(1, 3));
    await expect
      .element(screen.getByTestId('layout-web-zone'))
      .toHaveTextContent(WEB_PAGE_IN_ZONE_NOTE);
  });

  it('says that web pages in two zones are refused', async () => {
    const screen = await renderEditor(layout(1, 2));
    await expect
      .element(screen.getByTestId('layout-web-zones'))
      .toHaveTextContent(WEB_PAGES_IN_TWO_ZONES);
    await expect.element(screen.getByTestId('layout-web-zone')).not.toBeInTheDocument();
  });

  it('follows the zones as an editor changes their playlists', async () => {
    const screen = await renderEditor(layout(3, 3), 'editor');
    await expect.element(screen.getByTestId('layout-zone-0')).toBeVisible();
    await expect.element(screen.getByTestId('layout-web-zone')).not.toBeInTheDocument();
    await screen.getByTestId('layout-zone-1-playlist').selectOptions('Playlist 1');
    await expect
      .element(screen.getByTestId('layout-web-zone'))
      .toHaveTextContent(WEB_PAGE_IN_ZONE_NOTE);
    await screen.getByTestId('layout-zone-0-playlist').selectOptions('Playlist 2');
    await expect
      .element(screen.getByTestId('layout-web-zones'))
      .toHaveTextContent(WEB_PAGES_IN_TWO_ZONES);
    await expect.element(screen.getByTestId('layout-web-zone')).not.toBeInTheDocument();
    await screen.getByTestId('layout-zone-1-playlist').selectOptions('Playlist 3');
    await expect
      .element(screen.getByTestId('layout-web-zone'))
      .toHaveTextContent(WEB_PAGE_IN_ZONE_NOTE);
  });
});

describe('LayoutEditor: maps in zones (CMS-117, step 3.4)', () => {
  it('says nothing about one zone that plays a map', async () => {
    const screen = await renderEditor(layout(4, 3));
    await expect.element(screen.getByTestId('layout-zone-0')).toBeVisible();
    await expect.element(screen.getByTestId('layout-map-zones')).not.toBeInTheDocument();
  });

  it('says that maps in two zones are refused, and follows the zones as they change', async () => {
    const screen = await renderEditor(layout(4, 5), 'editor');
    await expect
      .element(screen.getByTestId('layout-map-zones'))
      .toHaveTextContent(MAPS_IN_TWO_ZONES);
    await screen.getByTestId('layout-zone-1-playlist').selectOptions('Playlist 3');
    await expect.element(screen.getByTestId('layout-map-zones')).not.toBeInTheDocument();
  });
});

describe('LayoutEditor: a map with touch on beside a web page (CMS-118)', () => {
  it('tells every role, and says nothing for a map with touch off or a touch map alone', async () => {
    for (const role of ['viewer', 'editor'] as const) {
      const both = await renderEditor(layout(6, 1), role);
      await expect
        .element(both.getByTestId('layout-touch-web'))
        .toHaveTextContent(
          'This layout holds a Wayfinding app with touch on and a web page. A push is refused while it holds both.',
        );
      await both.unmount();
    }
    for (const [main, band] of [
      [4, 1],
      [6, 3],
    ] as const) {
      const quiet = await renderEditor(layout(main, band));
      await expect.element(quiet.getByTestId('layout-zone-0')).toBeVisible();
      expect(quiet.getByTestId('layout-touch-web').query()).toBeNull();
      await quiet.unmount();
    }
  });
});

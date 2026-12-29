import type { DisplayDto, LayoutDto, PushPlanRow, Role } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { LayoutEditor } from './LayoutEditor.tsx';

/** What the component tests of the layout editor share. Each file mocks the API and the frame itself. */

export const T = '2026-12-13T03:00:00.000Z';

export function summary(
  n: number,
  more: Partial<PortalPlaylistSummary> = {},
): PortalPlaylistSummary {
  return {
    id: ID(n),
    name: `Playlist ${String(n)}`,
    description: null,
    itemCount: 1,
    totalDurationMs: 60_000,
    kinds: ['image'],
    previewMediaIds: [],
    previewFit: null,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
    holdsWebPage: false,
    ...more,
  };
}

/** The preset, a main zone over a 15 % band, playing playlists `main` and `band`. */
export function presetLayout(main: number, band: number): LayoutDto {
  const playlist = (n: number) => ({ id: ID(n), name: `Playlist ${String(n)}` });
  return {
    id: ID(9),
    name: 'Foyer band',
    description: null,
    zones: [
      { playlist: playlist(main), name: null, x: 0, y: 0, width: 10_000, height: 8500 },
      { playlist: playlist(band), name: null, x: 0, y: 8500, width: 10_000, height: 1500 },
    ],
    assignedDisplayCount: 0,
    scheduleCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

export const LAYOUT = presetLayout(1, 2);

/** The layout with the band's top at `top` basis points, at version `updatedAt`. */
export function banded(top: number, updatedAt: string): LayoutDto {
  const [main, band] = LAYOUT.zones;
  if (main === undefined || band === undefined) throw new Error('the fixture has two zones');
  return {
    ...LAYOUT,
    updatedAt,
    zones: [
      { ...main, height: top },
      { ...band, y: top, height: 10_000 - top },
    ],
  };
}

/** A screen of `width` × `height`, using the layout `layoutId` (none when null). */
export function display(
  n: number,
  width: number,
  height: number,
  layoutId: string | null,
): DisplayDto {
  return {
    id: ID(n),
    siteId: ID(8),
    name: `Screen ${String(n)}`,
    description: null,
    canvas: { width, height },
    contentRect: null,
    defaultFit: 'contain',
    rotation: 0,
    workingHours: null,
    alertOfflineMinutes: 30,
    alertBackOnline: true,
    sound: { muted: true, volume: 50 },
    route: 'browser',
    player: null,
    tagIds: [],
    assignedPlaylist: null,
    assignedSchedule: null,
    assignedLayout:
      layoutId === null
        ? null
        : { id: layoutId, name: 'Foyer band', mainPlaylist: { id: ID(1), name: 'Playlist 1' } },
    createdAt: T,
    updatedAt: T,
  };
}

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

export async function renderLayoutEditor({
  initial = LAYOUT,
  playlists = [summary(1), summary(2), summary(3)],
  role = 'editor',
  pushRows,
  push = {},
  onPlaylistsReread = () => undefined,
  element,
  wrap = (page) => page,
}: {
  readonly initial?: LayoutDto;
  readonly playlists?: readonly PortalPlaylistSummary[];
  readonly role?: Role;
  /** The push plan's rows; no plan has been read when left out. */
  readonly pushRows?: PushPlanRow[];
  readonly push?: Pick<Partial<PushContextValue>, 'refresh' | 'openDialog' | 'planError'>;
  readonly onPlaylistsReread?: () => void;
  /** In place of the editor on its own: the page that reads what it shows. */
  readonly element?: ReactNode;
  readonly wrap?: (page: ReactNode) => ReactNode;
} = {}) {
  const router = createMemoryRouter(
    [
      {
        path: '/layouts/:id',
        element: element ?? (
          <LayoutEditor
            initial={initial}
            playlists={playlists}
            onPlaylistsReread={onPlaylistsReread}
          />
        ),
      },
    ],
    { initialEntries: [`/layouts/${initial.id}`] },
  );
  const screen = await render(
    <WithSession role={role}>
      <ToastProvider>
        <PushContext
          value={{
            ...PUSH,
            ...push,
            plan: pushRows === undefined ? null : { items: pushRows, pendingCount: 0 },
          }}
        >
          {wrap(<RouterProvider router={router} />)}
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByTestId('layout-zone-0')).toBeVisible();
  return screen;
}

export type EditorScreen = Awaited<ReturnType<typeof renderLayoutEditor>>;

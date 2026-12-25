import type { DisplayDto, LayoutDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { LAYOUT, PUSH, summary } from './layoutEditor.test-support.tsx';
import { PushContext } from '../push/PushContext.tsx';
import { LayoutEditorPage } from './LayoutEditorPage.tsx';

const { getLayout, listDisplays, listPlaylists } = vi.hoisted(() => ({
  getLayout: vi.fn<() => Promise<LayoutDto>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listPlaylists: vi.fn<() => Promise<PortalPlaylistSummary[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { getLayout, listDisplays, listPlaylists } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

it('opens a playlist in a new tab, and shows what was changed there once the person is back', async () => {
  getLayout.mockResolvedValue(LAYOUT);
  listDisplays.mockResolvedValue([]);
  listPlaylists.mockResolvedValue([summary(1, { itemCount: 0 }), summary(2)]);
  const router = createMemoryRouter([{ path: '/layouts/:id', element: <LayoutEditorPage /> }], {
    initialEntries: [`/layouts/${LAYOUT.id}`],
  });
  const screen = await render(
    <WithSession role="editor">
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  const link = screen.getByTestId('layout-zone-0-open');
  await expect.element(link).toHaveAttribute('target', '_blank');
  await expect.element(link).toHaveAccessibleName('Open playlist, in a new tab');
  const empty = screen.getByTestId('layout-zone-0-empty');
  await expect.element(empty).toMatchTextContent('This playlist has no items');
  await screen.getByTestId('layout-zone-0-name').fill('Menu');

  listPlaylists.mockResolvedValue([summary(1), summary(2)]);
  window.dispatchEvent(new Event('focus'));
  await expect.element(empty).toHaveTextContent('');
  await expect.element(screen.getByTestId('layout-zone-0-name')).toHaveValue('Menu');
});

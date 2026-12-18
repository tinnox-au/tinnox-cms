/**
 * Where an image is a web page's fallback (CMS-18 9.3): `GET /api/media/:id/usage` carries
 * `webPages`, and `DELETE /api/media/:id` answers 409 `media_in_use` with details at `webPage`.
 * The details page's "where is this used" and the library's delete dialog name those web pages,
 * as they name playlists.
 */
import type { MediaUsageResponse } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { expectAccessible, usePortalDocument } from '../../../a11y.test-support.ts';
import { ApiRequestError } from '../../../api/client.ts';
import { ID, media } from '../../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { DeleteMediaDialog } from '../library/DeleteMediaDialog.tsx';
import { MediaDetailsCard } from './MediaDetailsCard.tsx';

const { deleteMedia } = vi.hoisted(() => ({
  deleteMedia: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { deleteMedia } }));

const IMAGE = media(3, 'image', { name: 'Closed.png' });
const OTHER = media(4, 'image', { name: 'Open.png' });

afterEach(() => {
  vi.resetAllMocks();
});

function renderCard(usage: MediaUsageResponse) {
  return render(
    <AuthenticatedProvider session={sessionFor('viewer')}>
      <ToastProvider>
        <MemoryRouter>
          <main>
            <MediaDetailsCard
              media={IMAGE}
              name={IMAGE.name}
              usage={{
                state: { status: 'ready', data: usage, refreshError: null, fetchedAt: 0 },
                onRetry: () => undefined,
              }}
            />
          </main>
        </MemoryRouter>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

describe('an image that web pages fall back to (CMS-18)', () => {
  it('names the web pages in "where is this used", each a link to the Web pages list', async () => {
    usePortalDocument();
    const screen = await renderCard({
      playlists: [],
      displays: [],
      webPages: [
        { id: ID(20), name: 'Sales board' },
        { id: ID(21), name: 'Menu board' },
      ],
    });
    await expect
      .element(screen.getByTestId('media-detail-usage-summary'))
      .toHaveTextContent('Fallback image of 2 web pages');
    const group = screen.getByTestId('media-detail-usage-web-pages');
    await expect.element(group.getByRole('heading', { name: 'Web pages' })).toBeVisible();
    await expect
      .element(group.getByText('They show this image when their page cannot be shown.'))
      .toBeVisible();
    const links = group.getByTestId('media-detail-usage-web-pages-link');
    await expect.element(links.first()).toHaveTextContent('Sales board');
    await expect.element(links.first()).toHaveAttribute('href', '/media/web-pages');
    await expect.element(links.nth(1)).toHaveTextContent('Menu board');
    // A Viewer reads the same facts: nothing here depends on the role.
    await expectAccessible('media usage with web pages (light)');
  });

  it('shows no web page group when none falls back to the image, or the answer has none', async () => {
    const screen = await renderCard({ playlists: [], displays: [] });
    await expect
      .element(screen.getByTestId('media-detail-usage-summary'))
      .toHaveTextContent('Not in a playlist yet, and not part of what any screen was last pushed.');
    expect(screen.getByTestId('media-detail-usage-web-pages').query()).toBeNull();
  });

  it('names in the delete dialog’s failure list the web pages that fall back to an image', async () => {
    deleteMedia.mockImplementation((id) =>
      id === IMAGE.id
        ? Promise.reject(
            new ApiRequestError({
              status: 409,
              fromApi: true,
              code: 'media_in_use',
              message:
                'This image is the fallback image of a web page. Choose another fallback image for the web page first.',
              details: [{ path: 'webPage', message: 'Sales board' }],
            }),
          )
        : Promise.resolve(),
    );
    // Signed in as an Editor, who holds media.delete: the dialog reads the session's licence.
    const screen = await render(
      <AuthenticatedProvider session={sessionFor('editor')}>
        <ToastProvider>
          <MemoryRouter>
            <DeleteMediaDialog
              targets={[IMAGE, OTHER]}
              onClose={() => undefined}
              onDeleted={() => undefined}
            />
          </MemoryRouter>
        </ToastProvider>
      </AuthenticatedProvider>,
    );
    await screen.getByTestId('media-library-delete-confirm').click();
    const failures = screen.getByTestId('media-library-delete-failures');
    await expect.element(failures.getByText('Fallback image of Sales board')).toBeVisible();
    expect(failures.getByText(/^Used in/).query()).toBeNull();
  });
});

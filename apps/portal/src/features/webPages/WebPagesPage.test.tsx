import type { MediaListResponse, Role, WebPageCreate, WebPageDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import type { ChangedFields } from '../../lib/patchOf.ts';
import { ID, media, webPage } from '../../lib/mediaLibrary.test-support.ts';
import { WEB_PAGE_LIMITS, WEB_PAGES_OFF, type WebPageFields } from '../../lib/webPages.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { WebPagesPage } from './WebPagesPage.tsx';

const { listWebPages, listMedia, createWebPage, patchWebPage, deleteWebPage } = vi.hoisted(() => ({
  listWebPages: vi.fn<() => Promise<WebPageDto[]>>(),
  listMedia: vi.fn<() => Promise<MediaListResponse>>(),
  createWebPage: vi.fn<(input: WebPageCreate) => Promise<WebPageDto>>(),
  patchWebPage: vi.fn<(id: string, patch: ChangedFields<WebPageFields>) => Promise<WebPageDto>>(),
  deleteWebPage: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({
  api: { listWebPages, listMedia, createWebPage, patchWebPage, deleteWebPage },
}));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const IMAGE = media(3, 'image', { name: 'Closed.png' });
const BOARD = webPage(1, { name: 'Sales board', fallbackMediaId: IMAGE.id, usageCount: 2 });
const MENU = webPage(2, { name: 'Menu', description: 'Today’s menu' });

async function renderPage(role: Role, on: boolean, items: WebPageDto[] = [BOARD, MENU]) {
  listWebPages.mockResolvedValue(items);
  listMedia.mockResolvedValue({ items: [IMAGE], storage: { usedBytes: 0, limitBytes: 1000 } });
  return render(
    <AuthenticatedProvider session={sessionFor(role, { features: { webPages: on } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/media/web-pages']}>
          <WebPagesPage />
        </MemoryRouter>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('WebPagesPage (CMS-18 section 4.4)', () => {
  it('lists name, address, page width, fallback image and where used, with the address opening in a new tab', async () => {
    const screen = await renderPage('editor', true);
    const row = screen.getByTestId(`web-pages-row-${BOARD.id}`);
    await expect.element(row.getByText('Sales board')).toBeVisible();
    await expect.element(row.getByText('1920 px')).toBeInTheDocument();
    await expect.element(row.getByText('Closed.png')).toBeInTheDocument();
    await expect.element(row.getByText('2 playlists')).toBeInTheDocument();
    const open = row.getByTestId('web-pages-open');
    await expect.element(open).toHaveAttribute('href', BOARD.url);
    await expect.element(open).toHaveAttribute('target', '_blank');
    await expect.element(open).toHaveAttribute('rel', 'noopener noreferrer');
    await expect
      .element(open)
      .toHaveAccessibleName(/^https:\/\/page-1\.example\.org\/.*open in a new tab$/);
    // No preview frame anywhere.
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('with the switch off says so and offers nothing that would fail', async () => {
    const screen = await renderPage('owner', false, []);
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    expect(screen.getByTestId('web-pages-add').query()).toBeNull();
    expect(screen.getByRole('button', { name: /^Actions for/ }).query()).toBeNull();
  });

  it('with the switch off keeps pages already stored listed, read-only', async () => {
    const screen = await renderPage('owner', false);
    await expect.element(screen.getByText('Sales board')).toBeVisible();
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    expect(screen.getByTestId('web-pages-add').query()).toBeNull();
    expect(screen.getByTestId('web-pages-row-menu').query()).toBeNull();
    await expect.element(screen.getByTestId('web-pages-open').first()).toBeVisible();
  });

  it('shows a Viewer the list and nothing to change', async () => {
    const screen = await renderPage('viewer', true);
    await expect.element(screen.getByText('Sales board')).toBeVisible();
    expect(screen.getByTestId('web-pages-add').query()).toBeNull();
    expect(screen.getByTestId('web-pages-row-menu').query()).toBeNull();
  });

  it('tells a Viewer with no web pages the fact, not an instruction', async () => {
    const screen = await renderPage('viewer', true, []);
    await expect
      .element(screen.getByText('An editor adds web pages by their public address.'))
      .toBeVisible();
    expect(screen.getByTestId('web-pages-add').query()).toBeNull();
  });

  it('checks the address as it is typed, states the limits, and adds the page', async () => {
    createWebPage.mockResolvedValue(webPage(9, { name: 'Roster' }));
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const dialog = screen.getByTestId('web-pages-add-dialog');
    const limits = dialog.getByTestId('web-page-limits');
    for (const sentence of WEB_PAGE_LIMITS) {
      await expect.element(limits.getByText(sentence)).toBeVisible();
    }
    expect(WEB_PAGE_LIMITS.join(' ')).toMatch(
      /log-in screen.*inside another page.*Cookie.*test screen/,
    );
    await expect.element(dialog.getByTestId('web-page-width')).toHaveValue('1920');

    const url = dialog.getByTestId('web-page-url');
    await url.fill('https:');
    await expect.element(url).not.toHaveAttribute('aria-invalid', 'true');
    await url.fill('https://192.168.0.4/');
    await expect
      .element(url)
      .toHaveAccessibleDescription('Enter the site’s name, not an IP address.');
    await url.fill('https://roster.example.org/today');
    await expect.element(url).not.toHaveAttribute('aria-invalid', 'true');

    await dialog.getByTestId('web-page-name').fill('Roster');
    await dialog.getByTestId('web-page-fallback').selectOptions('Closed.png');
    const reads = listWebPages.mock.calls.length;
    await dialog.getByTestId('web-pages-add-submit').click();
    expect(createWebPage).toHaveBeenCalledWith({
      name: 'Roster',
      url: 'https://roster.example.org/today',
      pageWidthPx: 1920,
      fallbackMediaId: IMAGE.id,
    });
    await expect.element(dialog).not.toBeVisible();
    // The list is read again to show it.
    await expect.poll(() => listWebPages.mock.calls.length).toBeGreaterThan(reads);
  });

  it('shows the server’s refusal of the address at the field', async () => {
    createWebPage.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        fromApi: true,
        code: 'validation_failed',
        message: 'The request is not valid.',
        details: [{ path: 'url', message: 'TINNOX’s own addresses cannot be shown on a screen.' }],
      }),
    );
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const dialog = screen.getByTestId('web-pages-add-dialog');
    await dialog.getByTestId('web-page-name').fill('Ours');
    await dialog.getByTestId('web-page-url').fill('https://portal.tinnox.example.org/');
    await dialog.getByTestId('web-pages-add-submit').click();
    await expect
      .element(dialog.getByTestId('web-page-url'))
      .toHaveAccessibleDescription('TINNOX’s own addresses cannot be shown on a screen.');
  });

  it('edits a page and sends only what changed', async () => {
    patchWebPage.mockResolvedValue({ ...BOARD, pageWidthPx: 1280 });
    const screen = await renderPage('editor', true);
    await screen.getByRole('button', { name: 'Actions for Sales board' }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('web-pages-edit-dialog');
    await dialog.getByTestId('web-page-width').fill('1280');
    await dialog.getByTestId('web-pages-edit-submit').click();
    expect(patchWebPage).toHaveBeenCalledWith(BOARD.id, { pageWidthPx: 1280 });
  });

  it('names the playlists that hold a page it cannot delete', async () => {
    deleteWebPage.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        fromApi: true,
        code: 'app_in_use',
        message: 'A playlist holds this web page.',
        details: [{ path: 'playlist', message: 'Foyer loop' }],
      }),
    );
    const screen = await renderPage('editor', true);
    await screen.getByRole('button', { name: 'Actions for Sales board' }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('web-pages-delete-dialog-confirm').click();
    await expect
      .element(screen.getByTestId('web-pages-delete-playlists'))
      .toHaveTextContent('Foyer loop');
  });

  it('says when a fallback image is no longer in the library', async () => {
    const screen = await renderPage('editor', true, [webPage(4, { fallbackMediaId: ID(8) })]);
    await expect.element(screen.getByText('An image not in the library')).toBeVisible();
  });
});

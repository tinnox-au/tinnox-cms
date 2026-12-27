import type { MediaListResponse, Role, WebPageCreate, WebPageDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { expectAccessible, usePortalDocument } from '../../a11y.test-support.ts';
import { ApiRequestError } from '../../api/client.ts';
import type { ChangedFields } from '../../lib/patchOf.ts';
import { ID, media, webPage } from '../../lib/mediaLibrary.test-support.ts';
import {
  WEB_PAGE_LIMITS,
  WEB_PAGES_OFF,
  WEB_PAGES_OFF_NOW,
  type WebPageFields,
} from '../../lib/webPages.ts';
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
    // As the shell's: the skip link's target, where a dialog sends focus when its opener is gone.
    <main id="main" tabIndex={-1}>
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
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: on,
          wayfinding: false,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
      })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={['/media/web-pages']}>
          <WebPagesPage />
        </MemoryRouter>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

/** The page with the switch as given and whatever the mocks answer. */
function renderBare(on: boolean, role: Role = 'owner') {
  return render(
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: on,
          wayfinding: false,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
      })}
    >
      <ToastProvider>
        <MemoryRouter>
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

  it('with the switch off keeps pages already stored listed, with Delete and no Edit', async () => {
    const screen = await renderPage('owner', false);
    await expect.element(screen.getByText('Sales board')).toBeVisible();
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    expect(screen.getByTestId('web-pages-add').query()).toBeNull();
    await expect.element(screen.getByTestId('web-pages-open').first()).toBeVisible();
    // Stored addresses may be secret links: they can still be removed (2.3, RES-134).
    deleteWebPage.mockResolvedValue();
    await screen.getByRole('button', { name: 'Actions for Sales board' }).click();
    await expect.element(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Edit' }).query()).toBeNull();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen.getByTestId('web-pages-delete-dialog-confirm').click();
    expect(deleteWebPage).toHaveBeenCalledWith(BOARD.id);
  });

  it('with the switch off gives a Viewer no row menu', async () => {
    const screen = await renderPage('viewer', false);
    await expect.element(screen.getByText('Sales board')).toBeVisible();
    expect(screen.getByTestId('web-pages-row-menu').query()).toBeNull();
  });

  it('with the switch off and a list that cannot be read, says only that it is off', async () => {
    listWebPages.mockRejectedValue(new Error('404'));
    listMedia.mockResolvedValue({ items: [], storage: { usedBytes: 0, limitBytes: 1000 } });
    const screen = await renderBare(false);
    await expect.element(screen.getByText('Web pages are not switched on')).toBeVisible();
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    expect(screen.getByText('The web pages could not be loaded').query()).toBeNull();
  });

  it('with the switch off shows the loading list, not the empty state, until the list answers', async () => {
    listWebPages.mockReturnValue(new Promise<never>(() => undefined));
    listMedia.mockResolvedValue({ items: [], storage: { usedBytes: 0, limitBytes: 1000 } });
    const screen = await renderBare(false);
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    await expect
      .element(screen.getByTestId('web-pages-count'))
      .toHaveTextContent('Loading web pages');
    expect(screen.getByText('Web pages are not switched on').query()).toBeNull();
  });

  it('with the switch off and nothing stored passes the accessibility scan', async () => {
    usePortalDocument();
    const screen = await renderPage('owner', false, []);
    await expect.element(screen.getByTestId('web-pages-off')).toBeVisible();
    await expectAccessible('page web pages, switched off (light)');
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
    // Half typed and wrong: nothing is said until the field is left.
    await url.fill('https://192.168.0.4/');
    await expect.element(url).not.toHaveAttribute('aria-invalid', 'true');
    await dialog.getByTestId('web-page-name').click();
    await expect.element(url).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(url)
      .toHaveAccessibleDescription('Enter the site’s name, not an IP address.');
    // From then on it is judged as it is typed.
    await url.fill('https://roster.example.org/today');
    await expect.element(url).not.toHaveAttribute('aria-invalid', 'true');
    await url.fill('https://roster/');
    await expect.element(url).toHaveAttribute('aria-invalid', 'true');
    await url.fill('https://roster.example.org/today');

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

  // `POST` and `PATCH /api/web-pages` answer 409 `conflict` once the switch is off (9.3): the
  // page read it as on, so it went off while the dialog was open.
  const SWITCHED_OFF = new ApiRequestError({
    status: 409,
    fromApi: true,
    code: 'conflict',
    message: WEB_PAGES_OFF,
  });

  it('says plainly when the switch went off while adding, and keeps what was typed', async () => {
    createWebPage.mockRejectedValue(SWITCHED_OFF);
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const dialog = screen.getByTestId('web-pages-add-dialog');
    await dialog.getByTestId('web-page-name').fill('Roster');
    await dialog.getByTestId('web-page-url').fill('https://roster.example.org/');
    await dialog.getByTestId('web-pages-add-submit').click();
    const notice = dialog.getByRole('alert').filter({ hasText: 'The web page was not added' });
    await expect.element(notice).toBeVisible();
    await expect
      .element(notice.getByTestId('web-pages-off-now'))
      .toHaveTextContent(WEB_PAGES_OFF_NOW);
    // A plain sentence: no error code, no field marked, nothing in the error summary.
    expect(notice.getByText('conflict', { exact: true }).query()).toBeNull();
    expect(dialog.getByTestId('web-page-error-summary').query()).toBeNull();
    await expect.element(dialog.getByTestId('web-page-name')).toHaveValue('Roster');
    await expect
      .element(dialog.getByTestId('web-page-url'))
      .not.toHaveAttribute('aria-invalid', 'true');
    // The dialog is still a dialog that can be closed.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeVisible();
  });

  it('says plainly when the switch went off while editing', async () => {
    patchWebPage.mockRejectedValue(SWITCHED_OFF);
    const screen = await renderPage('editor', true);
    await screen.getByRole('button', { name: 'Actions for Sales board' }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('web-pages-edit-dialog');
    await dialog.getByTestId('web-page-width').fill('1280');
    await dialog.getByTestId('web-pages-edit-submit').click();
    const notice = dialog.getByRole('alert').filter({ hasText: 'The web page was not saved' });
    await expect
      .element(notice.getByTestId('web-pages-off-now'))
      .toHaveTextContent(WEB_PAGES_OFF_NOW);
    await expect.element(dialog.getByTestId('web-page-width')).toHaveValue('1280');
  });

  /** The same page, its session now saying the switch is off. */
  const switchedOff = (
    <AuthenticatedProvider
      session={sessionFor('editor', {
        features: {
          webPages: false,
          wayfinding: false,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
      })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={['/media/web-pages']}>
          <WebPagesPage />
        </MemoryRouter>
      </ToastProvider>
    </AuthenticatedProvider>
  );

  it('keeps an open Add dialog when a refreshed session says the switch went off, and closes it to the page', async () => {
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const dialog = screen.getByTestId('web-pages-add-dialog');
    await dialog.getByTestId('web-page-name').fill('Roster');
    await screen.rerender(switchedOff);
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    await expect.element(dialog.getByTestId('web-page-name')).toHaveValue('Roster');
    // Its opener, Add, is gone with the switch: focus goes to the page's main landmark, not the body.
    expect(screen.getByTestId('web-pages-add').query()).toBeNull();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeVisible();
    await expect.poll(() => document.activeElement?.id).toBe('main');
  });

  it('keeps an open Edit dialog when the switch went off, and closes it back to the row menu', async () => {
    const screen = await renderPage('editor', true);
    const actions = screen.getByRole('button', { name: 'Actions for Sales board' });
    await actions.click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('web-pages-edit-dialog');
    await dialog.getByTestId('web-page-width').fill('1280');
    await screen.rerender(switchedOff);
    await expect.element(screen.getByTestId('web-pages-off')).toHaveTextContent(WEB_PAGES_OFF);
    await expect.element(dialog.getByTestId('web-page-width')).toHaveValue('1280');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeVisible();
    // The row menu stays (Delete is not gated on the switch): focus is back on it.
    await expect.element(actions).toHaveFocus();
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

  it('clears the refusal when reopening Delete for the same web page', async () => {
    deleteWebPage.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        fromApi: true,
        code: 'app_in_use',
        message: 'A playlist holds this web page.',
      }),
    );
    const screen = await renderPage('editor', true);
    const dialog = screen.getByTestId('web-pages-delete-dialog');
    const refusal = dialog.getByRole('alert');
    const openDelete = async () => {
      await screen.getByRole('button', { name: 'Actions for Sales board' }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      await expect.element(dialog).toBeVisible();
    };

    await openDelete();
    await screen.getByTestId('web-pages-delete-dialog-confirm').click();
    await expect.element(refusal.getByText('app_in_use')).toBeVisible();
    await screen.getByTestId('web-pages-delete-dialog-cancel').click();
    await expect.element(dialog).not.toBeVisible();

    await openDelete();
    expect(refusal.query()).toBeNull();
    await screen.getByTestId('web-pages-delete-dialog-confirm').click();
    await expect.element(refusal.getByText('app_in_use')).toBeVisible();
  });

  it('says when a fallback image is no longer in the library', async () => {
    const screen = await renderPage('editor', true, [webPage(4, { fallbackMediaId: ID(8) })]);
    await expect.element(screen.getByText('An image not in the library')).toBeVisible();
  });

  it('judges a valid address as typed once it has been valid', async () => {
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const url = screen.getByTestId('web-pages-add-dialog').getByTestId('web-page-url');
    await url.fill('https://board.example.org/');
    await expect.element(url).not.toHaveAttribute('aria-invalid', 'true');
    await url.fill('https://board.example.org:8080/');
    await expect.element(url).toHaveAttribute('aria-invalid', 'true');
  });

  it('summarises a refused Save, focuses the summary, and its links lead to the fields', async () => {
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const dialog = screen.getByTestId('web-pages-add-dialog');
    await dialog.getByTestId('web-pages-add-submit').click();
    const summary = dialog.getByTestId('web-page-error-summary');
    await expect.element(summary).toHaveFocus();
    await expect.element(summary.getByText(': Enter a name.', { exact: false })).toBeVisible();
    await expect
      .element(
        summary.getByText(': Enter the address of the page, starting with https://.', {
          exact: false,
        }),
      )
      .toBeVisible();
    await summary.getByRole('link', { name: 'Address' }).click();
    await expect.element(dialog.getByTestId('web-page-url')).toHaveFocus();
    expect(createWebPage).not.toHaveBeenCalled();
  });

  it('shows a server refusal at a path that is no field, keeps its notice, and focuses the summary', async () => {
    createWebPage.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        fromApi: true,
        code: 'validation_failed',
        message: 'The request is not valid.',
        details: [{ path: 'settings.colour', message: 'Not a setting of a web page.' }],
      }),
    );
    const screen = await renderPage('editor', true);
    await screen.getByTestId('web-pages-add').click();
    const dialog = screen.getByTestId('web-pages-add-dialog');
    await dialog.getByTestId('web-page-name').fill('Board');
    await dialog.getByTestId('web-page-url').fill('https://board.example.org/');
    await dialog.getByTestId('web-pages-add-submit').click();
    const summary = dialog.getByTestId('web-page-error-summary');
    await expect.element(summary).toHaveFocus();
    await expect
      .element(summary.getByText(': Not a setting of a web page.', { exact: false }))
      .toBeVisible();
    // The refusal's own notice stays: nothing on a field says it.
    await expect.element(dialog.getByText('The web page was not added')).toBeVisible();
  });

  it('shows the stored fallback as the current one while the images load', async () => {
    listMedia.mockReturnValue(new Promise<never>(() => undefined));
    listWebPages.mockResolvedValue([BOARD]);
    const screen = await renderBare(true, 'editor');
    await screen.getByRole('button', { name: 'Actions for Sales board' }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const fallback = screen.getByTestId('web-pages-edit-dialog').getByTestId('web-page-fallback');
    await expect.element(fallback).toHaveValue(IMAGE.id);
    await expect.element(fallback).toHaveDisplayValue('The current fallback image');
  });

  it('puts focus back on the row menu after Edit is closed', async () => {
    const screen = await renderPage('editor', true);
    const actions = screen.getByRole('button', { name: 'Actions for Sales board' });
    await actions.click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('web-pages-edit-dialog');
    await expect.element(dialog.getByTestId('web-page-name')).toHaveFocus();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(actions).toHaveFocus();
  });
});

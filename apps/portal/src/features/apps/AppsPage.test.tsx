import type { AppDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { app } from '../../lib/mediaLibrary.test-support.ts';
import { SQUARE_A_TO_G } from './directoryFixtures.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor, WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { AppsPage } from './AppsPage.tsx';

const { listApps, createApp, deleteApp } = vi.hoisted(() => ({
  listApps: vi.fn<() => Promise<AppDto[]>>(),
  createApp: vi.fn<() => Promise<AppDto>>(),
  deleteApp: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listApps, createApp, deleteApp } }));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const ONE = app(1);
const TWO = app(2);
const THREE = app(3);

async function renderPage(items: AppDto[]) {
  listApps.mockResolvedValue(items);
  return render(
    <WithSession role="admin">
      <ToastProvider>
        <MemoryRouter initialEntries={['/apps']}>
          <AppsPage />
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('AppsPage', () => {
  it('keeps Create app open and focuses an empty Name without creating an app', async () => {
    const screen = await renderPage([ONE]);
    await screen.getByTestId('apps-create').click();
    const dialog = screen.getByRole('dialog', { name: 'Create app' });
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await name.fill('');
    await dialog.getByRole('button', { name: 'Create app' }).click();
    await expect.element(dialog).toBeVisible();
    await expect.element(name).toHaveAttribute('aria-invalid', 'true');
    await expect.element(name).toHaveAccessibleDescription('Enter a name.');
    await expect.element(name).toHaveFocus();
    expect(createApp).not.toHaveBeenCalled();
  });

  it('EAX-14: puts focus on the next app after a delete, else the previous one, else Create app', async () => {
    deleteApp.mockResolvedValue();
    const screen = await renderPage([ONE, TWO, THREE]);
    const dialog = screen.getByTestId('apps-delete-dialog');
    const remove = async (which: AppDto, after: AppDto[]) => {
      await screen.getByRole('button', { name: `Actions for ${which.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      listApps.mockResolvedValue(after);
      await screen.getByTestId('apps-delete-dialog-confirm').click();
      await expect.element(dialog).not.toBeVisible();
    };
    await remove(TWO, [ONE, THREE]);
    await expect.element(screen.getByRole('button', { name: 'Actions for Clock 3' })).toHaveFocus();
    await remove(THREE, [ONE]);
    await expect.element(screen.getByRole('button', { name: 'Actions for Clock 1' })).toHaveFocus();
    await remove(ONE, []);
    await expect.element(screen.getByTestId('apps-create')).toHaveFocus();
  });

  it('EAX-14: Escape and Cancel put focus back on the row menu that asked', async () => {
    const screen = await renderPage([ONE, TWO]);
    const dialog = screen.getByTestId('apps-delete-dialog');
    const actions = screen.getByRole('button', { name: 'Actions for Clock 2' });

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    const cancel = screen.getByTestId('apps-delete-dialog-cancel');
    await expect.element(cancel).toHaveFocus();
    await userEvent.type(cancel, '{Escape}');
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();

    await actions.click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await cancel.click();
    await expect.element(dialog).not.toBeVisible();
    await expect.element(actions).toHaveFocus();
    expect(deleteApp).not.toHaveBeenCalled();
  });

  it('clears the refusal when reopening Delete for the same app', async () => {
    deleteApp.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        fromApi: true,
        code: 'app_in_use',
        message: 'A playlist holds this app.',
      }),
    );
    const screen = await renderPage([ONE]);
    const dialog = screen.getByTestId('apps-delete-dialog');
    const refusal = dialog.getByRole('alert');
    const openDelete = async () => {
      await screen.getByRole('button', { name: 'Actions for Clock 1' }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      await expect.element(dialog).toBeVisible();
    };

    await openDelete();
    await screen.getByTestId('apps-delete-dialog-confirm').click();
    await expect.element(refusal.getByText('app_in_use')).toBeVisible();
    await screen.getByTestId('apps-delete-dialog-cancel').click();
    await expect.element(dialog).not.toBeVisible();

    await openDelete();
    expect(refusal.query()).toBeNull();
    await screen.getByTestId('apps-delete-dialog-confirm').click();
    await expect.element(refusal.getByText('app_in_use')).toBeVisible();
  });

  const renderSwitched = (directory: boolean, items: AppDto[]) => {
    listApps.mockResolvedValue(items);
    return render(
      <AuthenticatedProvider
        session={sessionFor('admin', {
          features: {
            webPages: false,
            wayfinding: false,
            directory,
            manifestV8: true,
            manifestV9: false,
          },
        })}
      >
        <ToastProvider>
          <MemoryRouter initialEntries={['/apps']}>
            <AppsPage />
          </MemoryRouter>
        </ToastProvider>
      </AuthenticatedProvider>,
    );
  };

  it.each([true, false])(
    'offers Directory in the type filter and the create dialog only while the switch is on (%s)',
    async (on) => {
      const screen = await renderSwitched(on, [ONE]);
      const filter = screen.getByTestId('apps-type');
      await expect.element(filter.getByRole('option', { name: 'Clock' })).toBeInTheDocument();
      expect(filter.getByRole('option', { name: 'Directory' }).query() !== null).toBe(on);

      await screen.getByTestId('apps-create').click();
      await expect.element(screen.getByTestId('apps-create-type-clock')).toBeVisible();
      expect(screen.getByTestId('apps-create-type-directory').query() !== null).toBe(on);
    },
  );

  it('with the switch off, still filters by Directory while a stored one is listed, and never offers it to create', async () => {
    const stored = app(4, {
      name: 'Level 2 directory',
      content: { type: 'directory', settings: SQUARE_A_TO_G },
    });
    const screen = await renderSwitched(false, [ONE, stored]);
    const filter = screen.getByTestId('apps-type');
    await expect.element(filter.getByRole('option', { name: 'Directory' })).toBeInTheDocument();
    await userEvent.selectOptions(filter, 'directory');
    await expect.element(screen.getByText('Level 2 directory')).toBeVisible();
    await expect.element(screen.getByText('Clock 1')).not.toBeInTheDocument();

    await screen.getByTestId('apps-create').click();
    await expect.element(screen.getByTestId('apps-create-type-clock')).toBeVisible();
    expect(screen.getByTestId('apps-create-type-directory').query()).toBeNull();
  });
});

import type { SiteDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { WithSession } from '../../../session/session.test-support.tsx';
import type { EditorPageProps } from '../../../shell/EditorPage.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { DisplayWizardPage } from '../DisplayWizardPage.tsx';

const { listSites } = vi.hoisted(() => ({
  listSites: vi.fn<() => Promise<SiteDto[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { listSites } }));
vi.mock('../../../shell/EditorPage.tsx', () => ({
  EditorPage: ({ title, children }: EditorPageProps) => (
    <>
      <h1>{title}</h1>
      <main>{children}</main>
    </>
  ),
}));

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

afterEach(() => {
  vi.resetAllMocks();
});

describe('DetailsStep: canvas size errors', () => {
  // A problem is shown until the field it names is edited: typing one side leaves the other's.
  it('clears only the error of the side that was typed', async () => {
    listSites.mockResolvedValue([
      { id: '00000000-0000-4000-8000-000000000900', name: 'Main', timezone: 'Australia/Melbourne' },
    ]);
    const router = createMemoryRouter([{ path: '/screens/new', element: <DisplayWizardPage /> }], {
      initialEntries: ['/screens/new'],
    });
    const screen = await render(
      <WithSession role="owner">
        <ToastProvider>
          <PushContext value={PUSH}>
            <RouterProvider router={router} />
          </PushContext>
        </ToastProvider>
      </WithSession>,
    );
    const width = screen.getByTestId('screen-wizard-width');
    const height = screen.getByTestId('screen-wizard-height');
    await width.fill('');
    await height.fill('');
    await screen.getByTestId('screen-wizard-details-submit').click();
    const widthError = screen.getByText('Width must be a whole number of pixels.');
    const heightError = screen.getByText('Height must be a whole number of pixels.');
    await expect.element(widthError.first()).toBeVisible();
    await expect.element(heightError.first()).toBeVisible();

    await width.fill('1920');
    await expect.element(widthError).not.toBeInTheDocument();
    await expect.element(heightError.first()).toBeVisible();

    await width.fill('');
    await screen.getByTestId('screen-wizard-details-submit').click();
    await expect.element(widthError.first()).toBeVisible();
    await height.fill('1080');
    await expect.element(heightError).not.toBeInTheDocument();
    await expect.element(widthError.first()).toBeVisible();
  });
});

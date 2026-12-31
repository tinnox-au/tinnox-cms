import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { SCREEN_DESCRIPTION_MAX } from '../../../lib/screenDetail.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { DetailsCard } from './DetailsCard.tsx';
import { WithScreenDrafts } from './screenDrafts.test-support.tsx';

const { patchDisplay } = vi.hoisted(() => ({
  patchDisplay: vi.fn<(id: string, patch: unknown) => Promise<DisplayDto>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { patchDisplay } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';

const DISPLAY: DisplayDto = {
  id: ID(1),
  siteId: ID(900),
  name: 'Lobby',
  description: null,
  canvas: { width: 1920, height: 1080 },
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
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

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
  patchDisplay.mockReset();
});

describe('DetailsCard: as an Editor', () => {
  const renderEditor = () =>
    render(
      <WithSession role="editor">
        <ToastProvider>
          <PushContext value={PUSH}>
            <WithScreenDrafts display={DISPLAY} readOnly={false}>
              {(drafts) => <DetailsCard display={DISPLAY} site={null} form={drafts.details} />}
            </WithScreenDrafts>
          </PushContext>
        </ToastProvider>
      </WithSession>,
    );

  it('focuses an empty Name on Save and clears its error when the stored name returns', async () => {
    const screen = await renderEditor();
    const name = screen.getByTestId('screen-detail-name');
    const save = screen.getByTestId('screen-detail-details-save');
    await name.fill('');
    await save.click();
    await expect.element(name).toHaveAttribute('aria-invalid', 'true');
    await expect.element(name).toHaveAccessibleDescription('Enter a name.');
    await expect.element(name).toHaveFocus();

    await name.fill(DISPLAY.name);
    await expect.element(name).not.toHaveAttribute('aria-invalid');
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    expect(patchDisplay).not.toHaveBeenCalled();
  });

  it('focuses Description on Save when only the description is too long', async () => {
    const screen = await renderEditor();
    const description = screen.getByTestId('screen-detail-description');
    await description.fill('x'.repeat(SCREEN_DESCRIPTION_MAX + 1));
    await screen.getByTestId('screen-detail-details-save').click();
    await expect.element(description).toHaveAttribute('aria-invalid', 'true');
    await expect.element(description).toHaveFocus();
    expect(patchDisplay).not.toHaveBeenCalled();
  });

  it('clears only the Name error when the stored name is typed back', async () => {
    const screen = await renderEditor();
    const name = screen.getByTestId('screen-detail-name');
    const description = screen.getByTestId('screen-detail-description');
    await name.fill('');
    await description.fill('x'.repeat(SCREEN_DESCRIPTION_MAX + 1));
    await screen.getByTestId('screen-detail-details-save').click();
    await expect.element(name).toHaveAttribute('aria-invalid', 'true');
    await expect.element(description).toHaveAttribute('aria-invalid', 'true');
    await expect.element(name).toHaveFocus();

    await name.fill(DISPLAY.name);
    await expect.element(name).not.toHaveAttribute('aria-invalid');
    await expect.element(description).toHaveAttribute('aria-invalid', 'true');
    expect(patchDisplay).not.toHaveBeenCalled();
  });
});

describe('DetailsCard: as a Viewer', () => {
  it('sends nothing on Enter in the name field and has no Save', async () => {
    const screen = await render(
      <WithSession role="viewer">
        <ToastProvider>
          <PushContext value={PUSH}>
            {/* A form that differs from the screen: without the read-only guard, Enter would
                send it. */}
            <WithScreenDrafts display={{ ...DISPLAY, name: 'Foyer' }} readOnly>
              {(drafts) => <DetailsCard display={DISPLAY} site={null} form={drafts.details} />}
            </WithScreenDrafts>
          </PushContext>
        </ToastProvider>
      </WithSession>,
    );
    await expect
      .element(screen.getByText('Editors change the screen’s name and description.'))
      .toBeVisible();
    const name = screen.getByTestId('screen-detail-name');
    await expect.element(name).toHaveAttribute('readonly');

    // Scoped to the field: `userEvent.keyboard` first finds the test frame by name, which can
    // still be the previous file's frame as it goes away ("Frame was detached").
    await userEvent.type(name, '{Enter}');
    // Give a request that wrongly starts the time to be made.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(patchDisplay).not.toHaveBeenCalled();
    await expect.element(screen.getByTestId('screen-detail-details-save')).not.toBeInTheDocument();
  });
});

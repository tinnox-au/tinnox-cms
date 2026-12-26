import type { DisplayRef } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { LOCKED_LICENCE, WithSession } from '../../session/session.test-support.tsx';
import { DeleteLayoutDialog } from './DeleteLayoutDialog.tsx';

const { deleteLayout } = vi.hoisted(() => ({
  deleteLayout: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { deleteLayout } }));

const SENTENCE = 'This layout is assigned to a screen. Assign other content to the screen first.';
const IN_USE = new ApiRequestError({
  status: 409,
  code: 'layout_in_use',
  message: SENTENCE.replaceAll('screen', 'display'),
  details: [
    { path: 'display', message: 'Lobby' },
    { path: 'display', message: 'Lift' },
  ],
  fromApi: true,
});
const LOBBY = { id: ID(1), name: 'Lobby' };
const noop = () => undefined;

afterEach(() => {
  vi.resetAllMocks();
});

async function openDialog(
  assignedDisplayCount: number,
  screens?: readonly DisplayRef[],
  licence?: typeof LOCKED_LICENCE,
) {
  const screen = await render(
    <WithSession role="editor" licence={licence}>
      <MemoryRouter>
        <DeleteLayoutDialog
          layout={{ id: ID(9), name: 'Foyer band', assignedDisplayCount }}
          screens={screens}
          onClose={noop}
          onDeleted={noop}
          rowFocus="opener"
          onReread={noop}
        />
      </MemoryRouter>
    </WithSession>,
  );
  return { screen, dialog: screen.getByTestId('layouts-delete-dialog') };
}

describe('DeleteLayoutDialog', () => {
  it('says up front that a screen has the layout, and links to the screen', async () => {
    const { dialog } = await openDialog(1, [LOBBY]);
    await expect.element(dialog.getByText('Assigned to 1 screen')).toBeVisible();
    await expect
      .element(dialog)
      .toMatchTextContent(/Assign other content there first, or this delete will be refused\./);
    await expect
      .element(dialog.getByRole('link', { name: 'Lobby' }))
      .toHaveAttribute('href', `/screens/${LOBBY.id}`);
  });

  it('links to Screens where only the count is known, as on the list', async () => {
    const { dialog } = await openDialog(2);
    await expect.element(dialog.getByText('Assigned to 2 screens')).toBeVisible();
    await expect
      .element(dialog.getByRole('link', { name: 'Go to Screens' }))
      .toHaveAttribute('href', '/screens');
  });

  it('gives a read-only organisation no step that it cannot take', async () => {
    const { dialog } = await openDialog(1, [LOBBY], LOCKED_LICENCE);
    await expect.element(dialog.getByText('Assigned to 1 screen')).toBeVisible();
    await expect.element(dialog).not.toMatchTextContent(/Assign other content/);
    // Not what the delete would do, beside that it cannot be done.
    await expect.element(dialog).not.toMatchTextContent(/removed for good/);
  });

  it('says nothing of screens when none has it', async () => {
    const { dialog } = await openDialog(0, []);
    await expect.element(dialog).toMatchTextContent(/removed for good/);
    await expect.element(dialog).not.toMatchTextContent(/Assigned to/);
  });

  it('shows the refusal in place of the warning, and says it once', async () => {
    deleteLayout.mockRejectedValue(IN_USE);
    const { screen, dialog } = await openDialog(1, [LOBBY]);
    await screen.getByTestId('layouts-delete-dialog-confirm').click();
    const refusal = dialog.getByRole('alert');
    await expect.element(refusal).toMatchTextContent(/^The layout was not deleted/);
    expect(refusal.element().textContent.split('This layout is assigned to a screen')).toHaveLength(
      2,
    );
    expect(dialog.getByText('Assigned to 1 screen').query()).toBeNull();
    // A screen the page knows keeps its link; the server named one more, which the page does not.
    await expect
      .element(refusal.getByRole('link', { name: 'Lobby' }))
      .toHaveAttribute('href', `/screens/${LOBBY.id}`);
    await expect.element(refusal.getByRole('listitem').nth(1)).toHaveTextContent('Lift');
    expect(refusal.getByRole('link').elements()).toHaveLength(1);
  });
});

import type { DisplayPatch, TagDto } from '@tinnox/contracts';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { ToastProvider } from '../../ui/index.ts';
import { TagsDialog } from './TagsDialog.tsx';

const { patchDisplay } = vi.hoisted(() => ({
  patchDisplay: vi.fn<(id: string, patch: DisplayPatch) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { patchDisplay } }));

it('retries only the chosen tag changes after an unconfirmed save', async () => {
  const tags = ['one', 'two', 'three', 'four'].map((name): TagDto => ({
    id: name,
    name,
    scope: 'display',
    colour: 'teal',
    usageCount: 0,
  }));
  let stored = new Set(['one', 'two']);
  patchDisplay.mockImplementation(async (_id, patch) => {
    if (patch.tagIds !== undefined) stored = new Set(patch.tagIds);
    for (const id of patch.tagChanges?.remove ?? []) stored.delete(id);
    for (const id of patch.tagChanges?.add ?? []) stored.add(id);
    if (patchDisplay.mock.calls.length === 1) {
      throw new ApiRequestError({
        status: 0,
        fromApi: false,
        code: 'network_error',
        message: 'Lost response',
      });
    }
  });
  const onClose = vi.fn();
  const view = await render(
    <ToastProvider>
      <TagsDialog
        open
        onClose={onClose}
        items={[{ id: 'screen', name: 'Lobby', tagIds: ['one', 'two'] }]}
        tags={{
          scope: 'display',
          status: 'ready',
          tags,
          byId: new Map(tags.map((tag) => [tag.id, tag])),
          error: null,
          refreshError: null,
          reload: vi.fn(),
          added: vi.fn(),
        }}
      />
    </ToastProvider>,
  );
  await view.getByRole('option', { name: 'four' }).click();
  await view.getByRole('button', { name: 'Save tags' }).click();
  const notice = view.getByRole('alert');
  await expect.element(notice.getByText('Some changes could not be confirmed')).toBeVisible();
  const message = notice.element().textContent;
  expect(stored).toEqual(new Set(['one', 'two', 'four']));
  stored.add('three'); // A colleague saves after the first response was lost.
  await view.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => onClose.mock.calls.length).toBe(1);
  const change = ['screen', { tagChanges: { add: ['four'], remove: [] } }];
  expect(stored).toEqual(new Set(['one', 'two', 'three', 'four']));
  expect(message).not.toMatch(/safe|Nothing was changed/i);
  expect(patchDisplay.mock.calls).toEqual([change, change]);
});

/**
 * A search in the push dialog hides rows, not ticks: every ticked screen is pushed to, so every
 * ticked screen stays in sight, and so does its result.
 */
import type { PushResponse } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { Host, LONG_PUSH_PLAN } from '../../dialogScans.test-support.tsx';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { PushDialog } from './PushDialog.tsx';

const { push } = vi.hoisted(() => ({
  push: vi.fn<(displayIds: readonly string[], key: string) => Promise<PushResponse>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { push } }));

afterEach(() => {
  vi.resetAllMocks();
});

async function searchKiosk() {
  const screen = await render(
    <Host>
      <PushDialog
        open
        onClose={() => undefined}
        plan={LONG_PUSH_PLAN}
        planLoadedAt={Date.now()}
        planError={null}
        reload={() => Promise.resolve()}
      />
    </Host>,
  );
  await screen.getByTestId('push-search').fill('Kiosk');
  return screen;
}

describe('PushDialog: ticks and the search', () => {
  it('lists the ticked screens the search hides, and pushes to what is ticked', async () => {
    push.mockImplementation((ids) =>
      Promise.resolve({
        results: ids.map((displayId) => ({
          displayId,
          outcome: 'published' as const,
          publicationId: ID(90),
          issues: [],
        })),
      }),
    );
    const screen = await searchKiosk();
    const also = screen.getByRole('region', { name: 'Outside this search 8' });
    await expect.element(also.getByRole('checkbox', { name: /Shop 8/ })).toBeChecked();
    expect(also.getByRole('checkbox', { name: /Kiosk/ }).query()).toBeNull();
    await expect
      .element(screen.getByTestId('push-selected-count'))
      .toHaveTextContent('9 of 9 selected, 8 outside this search');

    const shop = also.getByRole('checkbox', { name: /Shop 1/ });
    await shop.click();
    await expect.element(shop).not.toBeChecked();
    await expect.element(shop).toHaveFocus();
    await screen.getByRole('button', { name: 'Push to 8 screens' }).click();
    // Its result is in sight too, with the search still on.
    await expect
      .element(screen.getByTestId(`push-row-${ID(9)}`))
      .toHaveAttribute('data-outcome', 'published');
    expect(push.mock.calls[0]?.[0]).toEqual([1, 3, 4, 5, 6, 7, 8, 9].map(ID));
  });

  it('pushes only to what the search found once the others are unticked together', async () => {
    push.mockResolvedValue({ results: [] });
    const screen = await searchKiosk();
    const all = screen.getByRole('checkbox', {
      name: 'Select all 8 screens outside this search',
    });
    await expect.element(all).toBeChecked();
    await all.click();
    await expect.element(all).not.toBeChecked();
    await expect.element(all).toHaveFocus();
    await expect
      .element(screen.getByTestId('push-selected-count'))
      .toHaveTextContent('1 of 9 selected');
    await screen.getByRole('button', { name: 'Push to 1 screen' }).click();
    expect(push.mock.calls[0]?.[0]).toEqual([ID(1)]);
  });

  it('unticking a row that is found leaves the others ticked', async () => {
    const screen = await searchKiosk();
    await screen.getByRole('checkbox', { name: /Kiosk/ }).click();
    await expect.element(screen.getByRole('button', { name: 'Push to 8 screens' })).toBeVisible();
    await expect.element(screen.getByRole('checkbox', { name: /Shop 1/ })).toBeChecked();
  });
});

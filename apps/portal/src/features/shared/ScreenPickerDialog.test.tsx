/**
 * Choosing several screens with a search or a tag on: every ticked screen stays in sight, because
 * every ticked screen is chosen, whatever the search hides.
 */
import type { DeliveryStatusView, DisplayDto, TagDto } from '@tinnox/contracts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { display, Host, tag } from '../../dialogScans.test-support.tsx';
import { heldReads, settle } from '../../hooks/heldReads.test-support.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { ScreenPickerDialog } from './ScreenPickerDialog.tsx';

const api = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<DeliveryStatusView[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api }));

const CAFES = { ...tag(60, 'Cafes'), scope: 'display' as const };

beforeEach(() => {
  vi.resetAllMocks();
  api.listDisplays.mockResolvedValue([
    display(1, { name: 'Cafe Norwood', tagIds: [CAFES.id] }),
    display(2, { name: 'Cafe Glenelg', tagIds: [CAFES.id] }),
    display(3, { name: 'Gym entrance' }),
  ]);
  api.listDisplayStatuses.mockResolvedValue([]);
  api.listTags.mockResolvedValue([CAFES]);
});

async function openPicker(disabledReason?: (display: DisplayDto) => string | null) {
  const onConfirm = vi.fn<(displays: readonly DisplayDto[]) => void>();
  const screen = await render(
    <Host>
      <ScreenPickerDialog
        open
        multiple
        onClose={() => undefined}
        onConfirm={onConfirm}
        disabledReason={disabledReason}
      />
    </Host>,
  );
  await expect.element(screen.getByRole('checkbox', { name: /Gym entrance/ })).toBeVisible();
  const confirmed = () => onConfirm.mock.calls[0]?.[0].map((one) => one.id);
  return { screen, confirmed };
}

describe('ScreenPickerDialog: ticks and the search', () => {
  it.each([false, true])(
    'announces matches without moving focus or changing the choice (multiple: %s)',
    async (multiple) => {
      const picker = (ready: boolean) => (
        <Host>
          <ScreenPickerDialog
            open
            ready={ready}
            multiple={multiple}
            initialSelectedIds={[ID(3)]}
            onClose={() => undefined}
            onConfirm={() => undefined}
          />
        </Host>
      );
      const screen = await render(picker(false));
      const search = screen.getByTestId('shared-screen-picker-search');
      const found = screen.getByTestId('shared-screen-picker-found').element();
      expect(found.getAttribute('aria-live')).toBe('polite');
      expect(found.textContent).toBe('');
      await search.fill('Gym');
      expect(found.textContent).toBe('');
      await screen.rerender(picker(true));

      const check = async (words: string, chosen = '1 of 3 screens chosen') => {
        await expect.poll(() => found.textContent).toBe(words);
        await expect.element(search).toHaveFocus();
        await expect
          .element(screen.getByRole(multiple ? 'checkbox' : 'radio', { name: /Gym entrance/ }))
          .toBeChecked();
        if (multiple) {
          await expect
            .element(screen.getByTestId('shared-screen-picker-count'))
            .toHaveTextContent(chosen);
        }
      };
      await check('1 screen found');
      await search.fill('Gymzzz');
      await check('0 screens found', '1 of 3 screens chosen, 1 outside this search');
      await search.fill('');
      await check('');
    },
  );

  it('ticks every screen of a tag at once, and lists the ticked screen the tag hides', async () => {
    const { screen, confirmed } = await openPicker();
    await screen.getByRole('checkbox', { name: /Gym entrance/ }).click();
    expect(screen.getByRole('group', { name: 'Outside this search' }).query()).toBeNull();
    await screen.getByTestId('shared-screen-picker-tags').getByText('Cafes').click();
    await expect
      .element(screen.getByTestId('shared-screen-picker-found'))
      .toHaveTextContent('2 screens found');
    await screen.getByRole('checkbox', { name: 'All 2 screens found' }).click();
    const also = screen.getByRole('group', { name: 'Outside this search' });
    await expect.element(also.getByRole('checkbox', { name: /Gym entrance/ })).toBeChecked();
    await expect
      .element(screen.getByTestId('shared-screen-picker-count'))
      .toHaveTextContent('3 of 3 screens chosen, 1 outside this search');
    await screen.getByRole('button', { name: 'Choose 3 screens' }).click();
    expect(confirmed()).toEqual([ID(1), ID(2), ID(3)]);
  });

  it('keeps a screen unticked there in its place, with the focus, until the search changes', async () => {
    const { screen, confirmed } = await openPicker();
    await screen.getByRole('checkbox', { name: /Gym entrance/ }).click();
    await screen.getByRole('checkbox', { name: /Cafe Norwood/ }).click();
    const search = screen.getByTestId('shared-screen-picker-search');
    await search.fill('Cafe');
    const gym = screen.getByRole('checkbox', { name: /Gym entrance/ });
    await gym.click();
    await expect.element(gym).not.toBeChecked();
    await expect.element(gym).toHaveFocus();
    await expect
      .element(screen.getByTestId('shared-screen-picker-count'))
      .toHaveTextContent('1 of 3 screens chosen');
    await search.fill('Cafe N');
    await expect.element(gym).not.toBeInTheDocument();
    await screen.getByRole('button', { name: 'Choose 1 screen' }).click();
    expect(confirmed()).toEqual([ID(1)]);
  });

  it('keeps it in its place after a change of tags too', async () => {
    const { screen } = await openPicker();
    const gym = screen.getByRole('checkbox', { name: /Gym entrance/ });
    await gym.click();
    await screen.getByTestId('shared-screen-picker-tags').getByText('Cafes').click();
    await gym.click();
    await expect.element(gym).not.toBeChecked();
    await expect.element(gym).toHaveFocus();
  });

  it('unticks every screen outside the search at once, and ticks them again', async () => {
    const { screen, confirmed } = await openPicker();
    await screen.getByRole('checkbox', { name: 'All screens' }).click();
    await screen.getByTestId('shared-screen-picker-search').fill('Norwood');
    const all = screen.getByRole('checkbox', { name: 'All 2 screens outside this search' });
    await expect.element(all).toBeChecked();
    await all.click();
    await expect.element(all).toHaveFocus();
    await expect.element(screen.getByRole('checkbox', { name: /Glenelg/ })).not.toBeChecked();
    await expect.element(screen.getByRole('button', { name: 'Choose 1 screen' })).toBeVisible();
    await all.click();
    await expect.element(screen.getByRole('button', { name: 'Choose 3 screens' })).toBeVisible();
    await all.click();
    await screen.getByRole('button', { name: 'Choose 1 screen' }).click();
    expect(confirmed()).toEqual([ID(1)]);
  });

  it('says that its number leaves out the found screens that cannot be ticked', async () => {
    const { screen } = await openPicker((one) => (one.id === ID(3) ? 'Already here' : null));
    await screen.getByTestId('shared-screen-picker-search').fill('n');
    await expect
      .element(screen.getByTestId('shared-screen-picker-found'))
      .toHaveTextContent('3 screens found');
    await expect
      .element(screen.getByRole('checkbox', { name: 'All 2 screens found that can be ticked' }))
      .toBeVisible();
    await screen.getByTestId('shared-screen-picker-search').fill('Cafe');
    await expect
      .element(screen.getByRole('checkbox', { name: 'All 2 screens found' }))
      .toBeVisible();
  });

  it('does not read the tags again while it closes with no screens to show', async () => {
    api.listDisplays.mockResolvedValue([]);
    const picker = (open: boolean) => (
      <Host>
        <ScreenPickerDialog
          open={open}
          multiple
          onClose={() => undefined}
          onConfirm={() => undefined}
        />
      </Host>
    );
    const screen = await render(picker(true));
    await expect.element(screen.getByText('No screens yet')).toBeVisible();
    const reads = api.listTags.mock.calls.length;
    await screen.rerender(picker(false));
    await expect.element(screen.getByTestId('shared-screen-picker')).not.toBeVisible();
    expect(api.listTags).toHaveBeenCalledTimes(reads);
  });

  it('still lists what is ticked when no screen matches', async () => {
    const { screen } = await openPicker();
    await screen.getByRole('checkbox', { name: /Gym entrance/ }).click();
    await screen.getByTestId('shared-screen-picker-search').fill('zzzz');
    await expect.element(screen.getByText('No screen matches')).toBeVisible();
    await expect.element(screen.getByRole('checkbox', { name: /Gym entrance/ })).toBeChecked();
  });
});

describe('ScreenPickerDialog: no screen moves when the tags come late (CMS-315)', () => {
  const picker = (open = true) => (
    <Host>
      <ScreenPickerDialog
        open={open}
        multiple
        onClose={() => undefined}
        onConfirm={() => undefined}
      />
    </Host>
  );

  it.each(['none', 'some', 'failed'])('waits for the tags at each opening (%s)', async (answer) => {
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    const screen = await render(picker());
    const rows = screen.getByTestId('shared-screen-picker-option');
    for (const opening of [1, 2]) {
      await vi.waitFor(() => expect(tags.live()).toHaveLength(1));
      // The screens and their statuses are there by now.
      await settle();
      expect(rows.elements(), `opening ${String(opening)}`).toHaveLength(0);
      await expect.element(screen.getByText('Loading screens')).toBeInTheDocument();
      const read = tags.live()[0]!;
      if (answer === 'failed') read.fail(new Error('offline'));
      else read.answer(answer === 'none' ? [] : [CAFES]);
      await expect.element(rows.first()).toBeVisible();
      expect(rows.elements()).toHaveLength(3);
      if (answer === 'failed') {
        await expect.element(screen.getByText(/The tags could not be loaded/)).toBeVisible();
      }
      if (opening === 1) {
        await screen.rerender(picker(false));
        await expect.element(screen.getByTestId('shared-screen-picker')).not.toBeVisible();
        await screen.rerender(picker());
      }
    }
  });

  it('says that the screens failed without waiting for the tags, and waits after a new try', async () => {
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    api.listDisplays.mockRejectedValue(new Error('offline'));
    const screen = await render(picker());
    await expect.element(screen.getByText('The screens could not be loaded')).toBeVisible();
    api.listDisplays.mockResolvedValue([display(1)]);
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Loading screens')).toBeInTheDocument();
    expect(screen.getByTestId('shared-screen-picker-option').elements()).toHaveLength(0);
    tags.live()[0]!.answer([]);
    await expect.element(screen.getByTestId('shared-screen-picker-option')).toBeVisible();
  });

  it('shows no screen while failed tags are read again, at every try, and keeps the ticks and the search', async () => {
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    const screen = await render(picker());
    const rows = screen.getByTestId('shared-screen-picker-option');
    const search = screen.getByTestId('shared-screen-picker-search');
    const gym = screen.getByRole('checkbox', { name: /Gym entrance/ });
    await vi.waitFor(() => expect(tags.live()).toHaveLength(1));
    tags.live()[0]!.fail(new Error('offline'));
    await gym.click();
    await search.fill('Gym');
    for (const answer of ['failed', 'came']) {
      await screen.getByRole('button', { name: 'Try again' }).click();
      await expect.element(screen.getByText('Loading screens')).toBeInTheDocument();
      expect(rows.elements()).toHaveLength(0);
      expect(tags.live()).toHaveLength(1);
      if (answer === 'failed') tags.live()[0]!.fail(new Error('offline'));
      else tags.live()[0]!.answer([CAFES]);
      await expect.element(gym).toBeChecked();
    }
    expect(rows.elements()).toHaveLength(1);
    await expect.element(search).toHaveValue('Gym');
    await expect.element(search).toHaveFocus();
  });

  it('shows no screen, not for a single frame, while the tags are read anew after the screens failed', async () => {
    const tags = heldReads<TagDto[]>();
    const screens = heldReads<DisplayDto[]>();
    api.listTags.mockImplementation(tags.read);
    api.listDisplays.mockImplementation(screens.read);
    const screen = await render(picker());
    tags.live()[0]!.answer([CAFES]);
    await expect.element(screen.getByRole('button', { name: 'Cafes' })).toBeVisible();
    screens.live()[0]!.fail(new Error('offline'));
    await screen.getByRole('button', { name: 'Try again' }).click();
    const rows = screen.getByTestId('shared-screen-picker-option');
    let most = 0;
    // Called before the next paint, whatever the page shows by then.
    const watch = new MutationObserver(() => {
      most = Math.max(most, rows.elements().length);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => watch.disconnect());
    screens.live()[0]!.answer([display(1)]);
    await expect.element(screen.getByText('Loading tags')).toBeInTheDocument();
    await settle();
    expect(most).toBe(0);
    tags.live()[0]!.answer([CAFES]);
    await expect.element(rows).toBeVisible();
  });
});

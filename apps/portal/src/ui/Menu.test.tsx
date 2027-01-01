import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { MemoryRouter } from 'react-router-dom';
import { Button, Menu, MenuItem, MenuSeparator } from './index.ts';
import '../styles/index.css';

const onSelect = vi.fn<(item: string) => void>();
const select = (item: string) => () => {
  onSelect(item);
};

/** A menu whose first, a middle (a link) and last item are off, each with its reason. */
function ZoneMenu() {
  return (
    <MemoryRouter>
      <Menu trigger={(props) => <Button {...props}>Actions</Button>}>
        <MenuItem disabled hint="Up to 4 zones" onSelect={select('split')}>
          Split
        </MenuItem>
        <MenuItem onSelect={select('main')}>Make main zone</MenuItem>
        <MenuItem disabled hint="No playlist" to="/playlists/1" onSelect={select('open')}>
          Open playlist
        </MenuItem>
        <MenuItem onSelect={select('fill')}>Fill width</MenuItem>
        <MenuSeparator />
        <MenuItem tone="danger" disabled hint="Two zones at least" onSelect={select('remove')}>
          Remove zone
        </MenuItem>
      </Menu>
    </MemoryRouter>
  );
}

beforeEach(() => {
  onSelect.mockReset();
});

describe('Menu: disabled items take focus, so their reason is read', () => {
  const SPLIT = /^Split ?, Up to 4 zones$/;
  const OPEN = /^Open playlist ?, No playlist$/;
  const REMOVE = /^Remove zone ?, Two zones at least$/;

  it('opens on its first item, or its last, also when that one is disabled', async () => {
    const screen = await render(<ZoneMenu />);
    const trigger = screen.getByRole('button', { name: 'Actions' });
    await userEvent.type(trigger, '{Enter}');
    await expect.element(screen.getByRole('menuitem', { name: SPLIT })).toHaveFocus();
    await userEvent.type(screen.getByRole('menuitem', { name: SPLIT }), '{Escape}');
    await userEvent.type(trigger, '{ArrowUp}');
    await expect.element(screen.getByRole('menuitem', { name: REMOVE })).toHaveFocus();
  });

  it('stops at every item with the arrows, Home, End and a letter', async () => {
    const screen = await render(<ZoneMenu />);
    await userEvent.type(screen.getByRole('button', { name: 'Actions' }), '{ArrowDown}');
    let at = screen.getByRole('menuitem', { name: SPLIT });
    for (const [key, name] of [
      ['{ArrowUp}', REMOVE],
      ['{ArrowDown}', SPLIT],
      ['{ArrowDown}', 'Make main zone'],
      ['{ArrowDown}', OPEN],
      ['{End}', REMOVE],
      ['{Home}', SPLIT],
      ['o', OPEN],
    ] as const) {
      await userEvent.type(at, key);
      at = screen.getByRole('menuitem', { name });
      await expect.element(at).toHaveFocus();
    }
  });

  it.each([
    ['a disabled action', SPLIT, '{Home}'],
    ['a disabled link', OPEN, 'o'],
  ])('%s does nothing on Enter, Space or a click, and the menu stays', async (_what, name, key) => {
    const screen = await render(<ZoneMenu />);
    await userEvent.type(screen.getByRole('button', { name: 'Actions' }), `{ArrowDown}${key}`);
    const item = screen.getByRole('menuitem', { name });
    await expect.element(item).toHaveFocus();
    await expect.element(item).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(item, '{Enter} ');
    await item.click({ force: true });
    await expect.element(item).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('a disabled item looks disabled with the focus on it, under the focus ring', async () => {
    const screen = await render(<ZoneMenu />);
    await userEvent.type(screen.getByRole('button', { name: 'Actions' }), '{ArrowDown}');
    const focused = getComputedStyle(screen.getByRole('menuitem', { name: SPLIT }).element());
    const other = getComputedStyle(screen.getByRole('menuitem', { name: OPEN }).element());
    expect(focused.color).toBe(other.color);
    expect(focused.boxShadow).not.toBe('none');
    const enabled = screen.getByRole('menuitem', { name: 'Fill width' }).element();
    expect(focused.color).not.toBe(getComputedStyle(enabled).color);
  });
});

it('an arrow key on the button of an open menu moves into the menu, which opens only once', async () => {
  const onOpenChange = vi.fn<(open: boolean) => void>();
  const screen = await render(
    <Menu onOpenChange={onOpenChange} trigger={(props) => <Button {...props}>Actions</Button>}>
      <MenuItem>Rename</MenuItem>
      <MenuItem>Delete</MenuItem>
    </Menu>,
  );
  const trigger = screen.getByRole('button', { name: 'Actions' });
  await trigger.click();
  for (const [key, name] of [
    ['{ArrowDown}', 'Rename'],
    ['{ArrowUp}', 'Delete'],
  ] as const) {
    await userEvent.type(trigger, key);
    await expect.element(screen.getByRole('menuitem', { name })).toHaveFocus();
  }
  expect(onOpenChange.mock.calls).toEqual([[true]]);
});

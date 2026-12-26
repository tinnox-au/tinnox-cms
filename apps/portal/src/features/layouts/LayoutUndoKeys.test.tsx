import type { DisplayDto, LayoutDto } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { renderLayoutEditor, type EditorScreen } from './layoutEditor.test-support.tsx';

const { listDisplays, replaceLayout } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  replaceLayout: vi.fn<() => Promise<LayoutDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays, replaceLayout } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

/** Sends one key to `target`; true when the page took it, so the browser does nothing with it. */
function pressed(target: Element, key: string, more: KeyboardEventInit = {}): boolean {
  return !target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
  );
}

const UNDO = { ctrlKey: true };

const topOf = (screen: EditorScreen) => screen.getByTestId('layout-zone-1-top');

/** The editor after one step: the band's top one per cent down, by its button. */
async function edited() {
  listDisplays.mockResolvedValue([]);
  const screen = await renderLayoutEditor();
  await screen.getByRole('button', { name: 'Increase band top edge' }).click();
  await expect.element(topOf(screen)).toHaveValue('86');
  return screen;
}

describe('LayoutEditor: Undo and Redo by keyboard', () => {
  it('takes real keys while no field has the focus, and says what was undone', async () => {
    const screen = await edited();
    const heading = screen.getByRole('heading', { name: 'Preview' });
    await userEvent.type(heading, '{Control>}z{/Control}');
    await expect.element(topOf(screen)).toHaveValue('85');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Undone: Band top edge changed. Zone 2 is now the band.');
    await userEvent.type(heading, '{Control>}{Shift>}z{/Shift}{/Control}');
    await expect.element(topOf(screen)).toHaveValue('86');
  });

  it.each([
    {
      name: 'Command',
      undo: { key: 'z', with: { metaKey: true } },
      redo: { key: 'z', with: { metaKey: true, shiftKey: true } },
    },
    {
      name: 'Control',
      undo: { key: 'z', with: { ctrlKey: true } },
      redo: { key: 'Z', with: { ctrlKey: true, shiftKey: true } },
    },
    {
      name: 'Control and Y',
      undo: { key: 'z', with: { ctrlKey: true } },
      redo: { key: 'y', with: { ctrlKey: true } },
    },
  ] as const)('undoes and redoes with $name', async ({ undo, redo }) => {
    const screen = await edited();
    expect(pressed(document.body, undo.key, undo.with)).toBe(true);
    await expect.element(topOf(screen)).toHaveValue('85');
    expect(pressed(document.body, redo.key, redo.with)).toBe(true);
    await expect.element(topOf(screen)).toHaveValue('86');
  });

  it('undoes a playlist choice while its select still has the focus', async () => {
    const screen = await edited();
    const select = screen.getByTestId('layout-zone-0-playlist');
    await select.selectOptions('Playlist 2');
    expect(pressed(select.element(), 'z', UNDO)).toBe(true);
    await expect.element(select).toHaveDisplayValue('Playlist 1');
  });

  it('leaves the keys to a field, an open menu or dialog, and whatever took them first', async () => {
    const screen = await edited();
    for (const id of ['layout-name', 'layout-description', 'layout-zone-1-top']) {
      expect(pressed(screen.getByTestId(id).element(), 'z', UNDO), id).toBe(false);
    }
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    document.body.append(editable);
    expect(pressed(editable, 'z', UNDO)).toBe(false);
    editable.remove();

    const actions = screen.getByTestId('layout-zone-0-actions');
    await actions.click();
    await expect.element(screen.getByRole('menu')).toBeVisible();
    expect(pressed(document.body, 'z', UNDO)).toBe(false);
    await actions.click();
    await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();

    await screen.getByTestId('layout-menu').click();
    await screen.getByRole('menuitem', { name: 'Delete layout' }).click();
    await expect.element(screen.getByRole('dialog')).toBeVisible();
    expect(pressed(document.body, 'z', UNDO)).toBe(false);
    await screen.getByTestId('layouts-delete-dialog-cancel').click();
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();

    const first = (event: Event) => {
      event.preventDefault();
    };
    document.body.addEventListener('keydown', first);
    pressed(document.body, 'z', UNDO);
    document.body.removeEventListener('keydown', first);

    // Other keys, and other modifiers with these.
    for (const [key, more] of [
      ['z', {}],
      ['y', { metaKey: true }],
      ['z', { ctrlKey: true, altKey: true }],
      ['z', { ctrlKey: true, metaKey: true }],
      ['y', { ctrlKey: true, shiftKey: true }],
    ] as const) {
      expect(pressed(document.body, key, more), key).toBe(false);
    }
    await expect.element(topOf(screen)).toHaveValue('86');
    // Nothing to redo: the browser keeps the key.
    expect(pressed(document.body, 'y', UNDO)).toBe(false);
  });

  it('does nothing while a save is on its way, for a Viewer, or once the editor has gone', async () => {
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await edited();
    await screen.getByTestId('layout-save').click();
    await expect
      .element(screen.getByTestId('layout-undo'))
      .toHaveAttribute('aria-disabled', 'true');
    expect(pressed(document.body, 'z', UNDO)).toBe(false);
    await expect.element(topOf(screen)).toHaveValue('86');
    await screen.unmount();
    expect(pressed(document.body, 'z', UNDO)).toBe(false);

    await renderLayoutEditor({ role: 'viewer' });
    expect(pressed(document.body, 'z', UNDO)).toBe(false);
  });

  it('puts the focus on Undo when the control that had it goes with the zone', async () => {
    listDisplays.mockResolvedValue([]);
    const screen = await renderLayoutEditor();
    await screen.getByTestId('layout-zone-0-actions').click();
    await screen.getByRole('menuitem', { name: 'Split into columns' }).click();
    const added = screen.getByTestId('layout-zone-2-actions').element() as HTMLElement;
    await expect.element(screen.getByTestId('layout-zone-2-playlist')).toHaveFocus();
    added.focus();
    expect(pressed(added, 'z', UNDO)).toBe(true);
    await expect.element(screen.getByTestId('layout-zone-2-actions')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-undo')).toHaveFocus();
  });
});

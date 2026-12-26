import type { DisplayDto, LayoutBox, LayoutDto, Role } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { LAYOUT, renderLayoutEditor, type EditorScreen } from './layoutEditor.test-support.tsx';

const { listDisplays, replaceLayout } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  replaceLayout: vi.fn<() => Promise<LayoutDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays, replaceLayout } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

/*
 * With no screen, "Preview on" is 1920 × 1080: the band's top edge, 85 %, is line 918, and line
 * 919 is 85.09 %, 917 is 84.91 %, 928 is 85.93 %.
 */

function layoutOf(...boxes: readonly LayoutBox[]): LayoutDto {
  return {
    ...LAYOUT,
    zones: boxes.map((box, index) => ({
      ...box,
      name: null,
      playlist: { id: ID(index + 1), name: `Playlist ${String(index + 1)}` },
    })),
  };
}
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

const QUARTERS = layoutOf(
  box(0, 0, 5000, 5000),
  box(5000, 0, 5000, 5000),
  box(0, 5000, 5000, 5000),
  box(5000, 5000, 5000, 5000),
);
const COLUMNS = layoutOf(
  box(0, 0, 3000, 10_000),
  box(3000, 0, 4000, 10_000),
  box(7000, 0, 3000, 10_000),
);
/** Zone 2 has room below it only. */
const GAPPED = layoutOf(box(0, 0, 5000, 10_000), box(5000, 0, 5000, 5000));

async function editor(initial: LayoutDto = LAYOUT, role: Role = 'editor') {
  listDisplays.mockResolvedValue([]);
  return renderLayoutEditor({ initial, role });
}

const field = (screen: EditorScreen, zone: number, side: string) =>
  screen.getByTestId(`layout-zone-${String(zone)}-${side}`);
const grip = (screen: EditorScreen, id: string) => screen.getByTestId(`layout-preview-grip-${id}`);
const said = (screen: EditorScreen) => screen.getByTestId('layout-editor-announcer');
const undo = (screen: EditorScreen) => screen.getByTestId('layout-undo');

const gripIds = (screen: EditorScreen) =>
  [...screen.container.querySelectorAll('[data-grip]')].map((one) => one.getAttribute('data-grip'));
const aimedIds = (screen: EditorScreen) =>
  [...screen.container.querySelectorAll('[data-aimed]')].map((one) =>
    one.getAttribute('data-grip'),
  );

/** Sends a key event to what has the focus; true when the page took it, so the browser does not scroll. */
async function send(type: string, key: string, more: KeyboardEventInit = {}): Promise<boolean> {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...more });
  const taken = !target.dispatchEvent(event);
  // React renders between two keys of a person, but not between two events of one task.
  await new Promise((resolve) => setTimeout(resolve));
  return taken;
}
const down = (key: string, more: KeyboardEventInit = {}) => send('keydown', key, more);
const up = (key: string) => send('keyup', key);
async function press(key: string, more: KeyboardEventInit = {}): Promise<boolean> {
  const taken = await down(key, more);
  await up(key);
  return taken;
}

async function focusGrip(screen: EditorScreen, id: string) {
  await expect.element(grip(screen, id)).toBeInTheDocument();
  (grip(screen, id).element() as HTMLElement).focus();
  await expect.element(grip(screen, id)).toHaveAttribute('data-aimed', 'true');
}

/** A click at a part of the content box, on whatever is drawn there. */
async function clickAt(screen: EditorScreen, x: number, y: number) {
  await expect.element(screen.getByTestId('layout-preview-hint')).toBeVisible();
  const content = screen.getByTestId('layout-preview-content');
  const { width, height } = content.element().getBoundingClientRect();
  await content.click({ position: { x: x * width, y: y * height } });
}

describe('LayoutEditor: the arrow keys after a click on the canvas (CMS-201)', () => {
  it('moves the edge of a clicked zone by one pixel with a real key, and by ten with Shift', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    // Types into what has the focus, since the outline cannot take it.
    await userEvent.type(screen.getByTestId('layout-preview-zone-1'), '{ArrowDown}');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85.09');
    await expect.element(screen.getByTestId('layout-preview-canvas')).toHaveFocus();
    expect(aimedIds(screen)).toEqual(['1-top']);

    await press('ArrowUp');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85');
    await press('ArrowDown', { shiftKey: true });
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.93');
  });

  it('keeps the page still for an arrow that has nothing to move, and leaves every other key alone', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    expect(await press('ArrowLeft')).toBe(true);
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
    for (const key of ['Home', 'End', 'PageUp', 'PageDown', ' ', 'Tab', 'Enter', 'a']) {
      expect(await press(key), key).toBe(false);
    }
    for (const more of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      expect(await press('ArrowDown', more)).toBe(false);
    }
    await expect.element(field(screen, 1, 'top')).toHaveValue('85');
  });

  it('aims at the edge from either side of its line, also where the press selects the other zone', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.84);
    expect(aimedIds(screen)).toEqual(['0-bottom']);
    await clickAt(screen, 0.5, 0.86);
    expect(aimedIds(screen)).toEqual(['0-bottom']);
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .toHaveAttribute('data-selected', 'true');
    await press('ArrowDown');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
  });

  it('aims at both edges of a corner', async () => {
    const screen = await editor(QUARTERS);
    await clickAt(screen, 0.5, 0.5);
    expect(aimedIds(screen).toSorted()).toEqual(['0-bottom', '0-right']);
    await press('ArrowRight');
    await press('ArrowDown');
    // Line 961 of 1920, and 541 of 1080.
    await expect.element(field(screen, 0, 'right')).toHaveValue('50.05');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('50.09');
    // Both ways are one step.
    await undo(screen).click();
    await expect.element(field(screen, 0, 'right')).toHaveValue('50');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('50');
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
  });

  it('takes the nearer edge of a zone between two others', async () => {
    const screen = await editor(COLUMNS);
    await clickAt(screen, 0.4, 0.5);
    expect(aimedIds(screen)).toEqual(['1-left']);
    await clickAt(screen, 0.6, 0.5);
    expect(aimedIds(screen)).toEqual(['1-right']);
    await press('ArrowLeft');
    // Line 1343 of 1920.
    await expect.element(field(screen, 1, 'right')).toHaveValue('69.95');
    await expect.element(field(screen, 2, 'left')).toHaveValue('69.95');
    await expect.element(field(screen, 1, 'left')).toHaveValue('30');
  });

  it('moves a zone that has room, and stops it at the border', async () => {
    const screen = await editor(GAPPED);
    await clickAt(screen, 0.75, 0.25);
    expect(aimedIds(screen)).toEqual(['1-y']);
    await press('ArrowUp');
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
    await press('ArrowDown');
    await expect.element(field(screen, 1, 'top')).toHaveValue('0.09');
    await expect.element(field(screen, 1, 'bottom')).toHaveValue('50.09');
  });

  it('forgets the edge once the focus leaves the canvas, so the arrows are the page’s again', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    await press('ArrowDown');
    await screen.getByTestId('layout-name').click();
    expect(aimedIds(screen)).toEqual([]);
    expect(await press('ArrowDown')).toBe(false);
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
  });
});

describe('LayoutEditor: the canvas by keyboard alone (CMS-201)', () => {
  it('gives each line one slider and a zone with room one for each way it can go', async () => {
    const screen = await editor();
    await expect.element(grip(screen, '0-bottom')).toBeInTheDocument();
    expect(gripIds(screen)).toEqual(['0-bottom']);
    const slider = screen.getByRole('slider', { name: 'Main zone, bottom edge' });
    await expect.element(slider).toHaveAttribute('aria-orientation', 'vertical');
    await expect.element(slider).toHaveAttribute('aria-valuenow', '15');
    await expect.element(slider).toHaveAttribute('aria-valuetext', '85 %');
    // It is not part of the picture, whose parts a screen reader does not see.
    expect(slider.element().closest('[role="img"]')).toBeNull();
    await screen.unmount();

    const gapped = await editor(GAPPED);
    await expect
      .element(gapped.getByRole('slider', { name: 'Zone 2, position from the top' }))
      .toBeInTheDocument();
    expect(gripIds(gapped)).toContain('1-y');
    expect(gripIds(gapped)).not.toContain('1-x');
  });

  it('selects the zone of the slider that takes the focus, and moves its edge', async () => {
    const screen = await editor(COLUMNS);
    await expect.element(grip(screen, '1-right')).toBeInTheDocument();
    expect(gripIds(screen)).toEqual(['0-right', '1-right']);
    await focusGrip(screen, '1-right');
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .toHaveAttribute('data-selected', 'true');
    await press('ArrowRight');
    await expect.element(field(screen, 1, 'right')).toHaveValue('70.05');
    await expect.element(field(screen, 2, 'left')).toHaveValue('70.05');
    await expect.element(field(screen, 1, 'left')).toHaveValue('30');
  });

  it('goes to a zone’s other slider for an arrow along it, where the zone has one', async () => {
    const inset = await editor(layoutOf(box(0, 0, 5000, 10_000), box(6000, 1000, 3000, 5000)));
    await focusGrip(inset, '1-x');
    await press('ArrowRight');
    await press('ArrowDown');
    await expect.element(grip(inset, '1-y')).toHaveFocus();
    await expect.element(field(inset, 1, 'left')).toHaveValue('60.05');
    await expect.element(field(inset, 1, 'top')).toHaveValue('10.09');
    await undo(inset).click();
    await expect.element(field(inset, 1, 'left')).toHaveValue('60');
    await expect.element(field(inset, 1, 'top')).toHaveValue('10');
    await inset.unmount();

    const screen = await editor(GAPPED);
    await focusGrip(screen, '1-y');
    const before = gripIds(screen);
    await press('ArrowRight');
    await expect.element(grip(screen, '1-y')).toHaveFocus();
    expect(gripIds(screen)).toEqual(before);
  });

  it('keeps the focus, the name and the slider when the first press ends the preset', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    await focusGrip(screen, '1-top');
    const before = grip(screen, '1-top').element();
    await expect.element(grip(screen, '1-top')).toHaveAttribute('aria-label', 'Band, top edge');
    await press('ArrowDown');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
    expect(document.activeElement).toBe(before);
    await expect.element(grip(screen, '1-top')).toHaveAttribute('aria-label', 'Band, top edge');
    await expect.element(grip(screen, '1-top')).toHaveAttribute('aria-valuetext', '85.09 %');
  });

  it('gives the value in pixels when the edges are in pixels', async () => {
    const screen = await editor();
    await screen.getByRole('radio', { name: 'Pixels' }).click();
    await focusGrip(screen, '0-bottom');
    await press('ArrowDown');
    await expect.element(grip(screen, '0-bottom')).toHaveAttribute('aria-valuetext', '919 px');
  });
});

describe('LayoutEditor: a run of arrow presses (CMS-201)', () => {
  const hold = async (key: string, times: number) => {
    await down(key);
    for (let at = 1; at < times; at += 1) await down(key, { repeat: true });
  };

  it('is one Undo step for a held key, and says the value once it is let go', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await hold('ArrowDown', 10);
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85.93');
    // The value of the first press, which came at once.
    await expect.element(grip(screen, '0-bottom')).toHaveAttribute('aria-valuetext', '85.09 %');
    await expect.element(said(screen)).toHaveTextContent('');
    await up('ArrowDown');
    await expect.element(grip(screen, '0-bottom')).toHaveAttribute('aria-valuetext', '85.93 %');
    await undo(screen).click();
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
  });

  it('is one step for a quick run there and back, and the next one after a pause', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowUp');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
    await expect.element(said(screen)).toHaveTextContent('');
    await expect
      .element(said(screen))
      .toHaveTextContent(
        'Zone 2: left 0 %, right 100 %, top 85.09 %, bottom 100 %. The band is now zone 2.',
      );
    await press('ArrowDown');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.19');
    await undo(screen).click();
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
    await undo(screen).click();
    await expect.element(field(screen, 1, 'top')).toHaveValue('85');
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
  });

  it('is taken back by Control and Z in the middle of it, with the edge still the one the arrows move', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(await press('z', { ctrlKey: true })).toBe(true);
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85');
    await expect.element(grip(screen, '0-bottom')).toHaveFocus();
    await expect
      .element(said(screen))
      .toHaveTextContent('Undone: Main zone resized. Zone 2 is now the band.');
    await press('ArrowUp');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('84.91');
  });

  it('finds the preset again only at its end', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await press('ArrowDown');
    await press('ArrowUp');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
  });

  it('says when an edge cannot go further, and adds no step for it', async () => {
    const screen = await editor(
      // The least a zone may be: 16 px, here lines 1064 to 1080.
      layoutOf(box(0, 0, 10_000, 9851), box(0, 9851, 10_000, 149)),
    );
    await focusGrip(screen, '0-bottom');
    expect(await press('ArrowDown')).toBe(true);
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('98.51');
    await expect.element(said(screen)).toHaveTextContent('The edge cannot go further.');
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
  });

  it('leaves no step when it ends where it began', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await press('ArrowDown');
    await expect.element(undo(screen)).not.toHaveAttribute('aria-disabled', 'true');
    await press('ArrowUp');
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85');
  });

  it('says nothing of a limit for an arrow across the edge', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await press('ArrowDown');
    expect(await press('ArrowRight')).toBe(true);
    await expect.element(said(screen)).toHaveTextContent('The band is now zone 2.');
  });

  it('ends when the window loses the focus, and keeps the edge for when it is back', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await hold('ArrowDown', 2);
    document.activeElement?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await expect.element(grip(screen, '0-bottom')).toHaveAttribute('data-aimed', 'true');
    await press('ArrowDown');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85.28');
    await undo(screen).click();
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85.19');
  });

  it('gives way to a drag, which starts from where the keys left the edge', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    await press('ArrowDown');
    const content = screen.getByTestId('layout-preview-content');
    const { width, height } = content.element().getBoundingClientRect();
    await userEvent.dragAndDrop(content, content, {
      sourcePosition: { x: width / 2, y: height * 0.85 },
      targetPosition: { x: width / 2, y: height * 0.6 },
    });
    await expect.element(field(screen, 1, 'top')).toHaveValue('60');
    await undo(screen).click();
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
    await undo(screen).click();
    await expect.element(field(screen, 1, 'top')).toHaveValue('85');
  });
});

describe('LayoutEditor: what the arrow keys move after the layout changes (CMS-201)', () => {
  it('is no edge that Undo put on the border', async () => {
    const screen = await editor(layoutOf(box(0, 0, 5000, 10_000), box(5000, 0, 5000, 10_000)));
    await expect.element(screen.getByTestId('layout-preview-hint')).toBeVisible();
    const zone = (index: number) => screen.getByTestId(`layout-preview-zone-${String(index)}`);
    const { height } = zone(1).element().getBoundingClientRect();
    await userEvent.dragAndDrop(zone(0), zone(1), {
      sourcePosition: { x: 20, y: height - 20 },
      targetPosition: { x: 40, y: height - 20 },
    });
    await expect.element(field(screen, 0, 'left')).toHaveValue('50');
    expect(aimedIds(screen)).toEqual(['0-left']);
    await press('z', { ctrlKey: true });
    await expect.element(field(screen, 0, 'left')).toHaveValue('0');
    expect(aimedIds(screen)).toEqual([]);
    expect(await press('ArrowRight')).toBe(false);
    await expect.element(field(screen, 0, 'left')).toHaveValue('0');
  });

  it('is no zone that Undo took away', async () => {
    const screen = await editor();
    await screen.getByTestId('layout-zone-1-actions').click();
    await screen.getByRole('menuitem', { name: 'Split into columns' }).click();
    await clickAt(screen, 0.9, 0.95);
    expect(aimedIds(screen)).toContain('2-left');
    await press('z', { ctrlKey: true });
    await expect.element(screen.getByTestId('layout-zone-2')).not.toBeInTheDocument();
    expect(await press('ArrowUp')).toBe(false);
    await expect.element(said(screen)).not.toMatchTextContent(/cannot go further/);
  });

  it('keeps the slider of a zone whose last room a press took', async () => {
    // Zone 2 lies 0.1 % over the main zone, and fills what is left once it is off it.
    const screen = await editor(layoutOf(box(0, 0, 10_000, 5000), box(0, 4990, 10_000, 5000)));
    await focusGrip(screen, '1-y');
    await press('ArrowDown');
    await expect.element(field(screen, 1, 'top')).toHaveValue('50');
    await expect.element(grip(screen, '1-y')).toHaveFocus();
    await press('ArrowUp');
    await expect.element(field(screen, 1, 'top')).toHaveValue('49.9');
  });

  it('is the slider that has the focus, also after a touch that only scrolled the page', async () => {
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    const init = { bubbles: true, pointerId: 7, pointerType: 'touch' };
    const zone = screen.getByTestId('layout-preview-zone-0').element();
    zone.dispatchEvent(new PointerEvent('pointerdown', init));
    zone.dispatchEvent(new PointerEvent('pointercancel', init));
    await press('ArrowDown');
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85.09');
    await expect.element(grip(screen, '0-bottom')).toHaveAttribute('data-aimed', 'true');
  });

  it('keeps the slider with the focus there, also one named by a click before', async () => {
    const screen = await editor();
    await clickAt(screen, 0.5, 0.95);
    expect(aimedIds(screen)).toEqual(['1-top']);
    await focusGrip(screen, '1-top');
    const init = { bubbles: true, pointerId: 7, pointerType: 'touch' };
    const zone = screen.getByTestId('layout-preview-zone-0').element();
    zone.dispatchEvent(new PointerEvent('pointerdown', init));
    zone.dispatchEvent(new PointerEvent('pointercancel', init));
    await expect.poll(() => aimedIds(screen)).toEqual([]);
    await expect.element(grip(screen, '1-top')).toHaveFocus();
    await press('ArrowDown');
    await expect.element(field(screen, 1, 'top')).toHaveValue('85.09');
  });

  it('is marked alone for a zone, not also its right edge', async () => {
    const screen = await editor(layoutOf(box(0, 0, 5000, 5000), box(5000, 0, 5000, 10_000)));
    await focusGrip(screen, '0-y');
    await expect.element(grip(screen, '0-right')).toBeInTheDocument();
    expect(aimedIds(screen)).toEqual(['0-y']);
    await clickAt(screen, 0.25, 0.25);
    await expect.element(screen.getByTestId('layout-preview-canvas')).toHaveFocus();
    expect(aimedIds(screen)).toEqual(['0-y']);
  });

  it('is nothing after a press beside every zone', async () => {
    const screen = await editor(GAPPED);
    await focusGrip(screen, '0-right');
    await clickAt(screen, 0.75, 0.75);
    await expect.element(screen.getByTestId('layout-preview-canvas')).toHaveFocus();
    expect(aimedIds(screen)).toEqual([]);
    expect(await press('ArrowRight')).toBe(false);
  });
});

describe('LayoutEditor: where the arrow keys stay the browser’s (CMS-201)', () => {
  it('in a field, a select, a menu and on the rest of the page', async () => {
    const screen = await editor();
    await userEvent.type(field(screen, 1, 'top'), '{ArrowUp}');
    await expect.element(field(screen, 1, 'top')).toHaveValue('86');

    const select = screen.getByTestId('layout-zone-0-playlist').element() as HTMLElement;
    select.focus();
    expect(await press('ArrowDown')).toBe(false);

    await screen.getByTestId('layout-zone-0-actions').click();
    await expect.element(screen.getByRole('menu')).toBeVisible();
    const first = document.activeElement;
    await press('ArrowDown');
    expect(document.activeElement).not.toBe(first);
    await press('Escape');

    (document.activeElement as HTMLElement | null)?.blur();
    expect(await press('ArrowDown')).toBe(false);
    await expect.element(field(screen, 1, 'top')).toHaveValue('86');
  });

  it('for a Viewer, who gets no slider and no focus on the picture', async () => {
    const screen = await editor(LAYOUT, 'viewer');
    await screen.getByTestId('layout-preview-zone-1').click();
    expect(gripIds(screen)).toEqual([]);
    await expect.element(screen.getByTestId('layout-preview-canvas')).not.toBeInTheDocument();
    expect(await press('ArrowDown')).toBe(false);
    await expect.element(screen.getByRole('slider')).not.toBeInTheDocument();
  });

  it('while a save is on its way', async () => {
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await editor();
    await focusGrip(screen, '0-bottom');
    await press('ArrowDown');
    await screen.getByTestId('layout-save').click();
    await expect.element(undo(screen)).toHaveAttribute('aria-disabled', 'true');
    expect(gripIds(screen)).toEqual([]);
    await screen.getByTestId('layout-preview-zone-1').click();
    expect(await press('ArrowDown')).toBe(false);
    await expect.element(field(screen, 0, 'bottom')).toHaveValue('85.09');
  });

  it('while an edge does not read', async () => {
    const screen = await editor();
    await userEvent.fill(field(screen, 1, 'top'), '');
    await expect.element(grip(screen, '0-bottom')).not.toBeInTheDocument();
    await screen.getByTestId('layout-preview-zone-0').click();
    expect(await press('ArrowDown')).toBe(false);
    await expect.element(field(screen, 1, 'top')).toHaveValue('');
  });
});

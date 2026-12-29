import type { DisplayDto, LayoutDto, Role } from '@tinnox/contracts';
import { Profiler } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import {
  banded,
  LAYOUT,
  renderLayoutEditor,
  type EditorScreen as Screen,
} from './layoutEditor.test-support.tsx';
import '../../styles/base.css';

const { getLayout, listDisplays, replaceLayout } = vi.hoisted(() => ({
  getLayout: vi.fn<() => Promise<LayoutDto>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  replaceLayout: vi.fn<() => Promise<LayoutDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { getLayout, listDisplays, replaceLayout } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

/** Commits of the editor's tree, so a test can tell that a pointer move rendered nothing. */
let commits = 0;

async function renderEditor(role: Role = 'editor', initial: LayoutDto = LAYOUT) {
  listDisplays.mockResolvedValue([]);
  getLayout.mockResolvedValue(LAYOUT);
  return renderLayoutEditor({
    initial,
    role,
    wrap: (page) => (
      <Profiler
        id="layout-editor"
        onRender={() => {
          commits += 1;
        }}
      >
        {page}
      </Profiler>
    ),
  });
}

/** Every handle drawn on the canvas, by its test id. */
function handleIds(screen: Screen): string[] {
  return [...screen.container.querySelectorAll('[data-testid^="layout-preview-handle-"]')].map(
    (handle) => handle.getAttribute('data-testid') ?? '',
  );
}

function rectOf(screen: Screen, testId: string): DOMRect {
  return screen.getByTestId(testId).element().getBoundingClientRect();
}

/**
 * Touches on zone `index`'s handles, sent as events: this browser has a mouse and no fingers, so
 * the capture a touch takes on the zone's outline is stood in for. Each call sends one event at
 * an offset in CSS px from the centre of `handle`.
 */
function touchesOn(screen: Screen, index: number, handle: string) {
  const zone = screen.getByTestId(`layout-preview-zone-${String(index)}`).element();
  const held = new Set<number>();
  vi.spyOn(zone, 'setPointerCapture').mockImplementation((id) => {
    held.add(id);
  });
  vi.spyOn(zone, 'hasPointerCapture').mockImplementation((id) => held.has(id));
  const hit = rectOf(screen, `layout-preview-handle-${String(index)}-${handle}`);
  return (
    target: Element,
    type: string,
    pointerId: number,
    dy = 0,
    more: PointerEventInit = {},
  ) => {
    if (type === 'pointerup' || type === 'pointercancel') held.delete(pointerId);
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId,
        pointerType: 'touch',
        clientX: hit.left + hit.width / 2,
        clientY: hit.top + hit.height / 2 + dy,
        ...more,
      }),
    );
  };
}

/** Two frames, time enough for React to commit anything an event set off. */
const frames = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });

describe('LayoutEditor: the canvas (layout canvas editor plan, slice 2)', () => {
  it('selects a zone by a click on the preview and by focus in its fieldset, and says so after the legend', async () => {
    const screen = await renderEditor();
    const main = screen.getByTestId('layout-preview-zone-0');
    const band = screen.getByTestId('layout-preview-zone-1');
    await expect.element(main).toHaveAttribute('data-selected', 'true');
    await expect
      .element(screen.getByTestId('layout-zone-0-selected'))
      .toHaveTextContent('Selected');

    // Clear of the main zone's handle along the shared edge.
    await band.click({ position: { x: 8, y: 20 } });
    await expect.element(band).toHaveAttribute('data-selected', 'true');
    await expect.element(main).not.toHaveAttribute('data-selected');
    await expect.element(screen.getByTestId('layout-zone-1-selected')).toBeVisible();
    await expect.element(screen.getByTestId('layout-zone-0-selected')).not.toBeInTheDocument();
    // The group keeps the zone's name.
    await expect
      .element(screen.getByRole('group', { name: 'Band' }))
      .toHaveAttribute('data-testid', 'layout-zone-1');

    await screen.getByTestId('layout-zone-0-left').click();
    await expect.element(main).toHaveAttribute('data-selected', 'true');
    await expect.element(band).not.toHaveAttribute('data-selected');
  });

  it('gives each zone of the preset one handle, on the edge it shares, inside the content box, and only handles take touch', async () => {
    const screen = await renderEditor();
    const handle = screen.getByTestId('layout-preview-handle-0-s');
    await expect.element(handle).toBeInTheDocument();
    expect(handleIds(screen)).toEqual(['layout-preview-handle-0-s']);
    const content = rectOf(screen, 'layout-preview-content');
    const hit = rectOf(screen, 'layout-preview-handle-0-s');
    expect(hit.top).toBeGreaterThanOrEqual(content.top);
    expect(hit.bottom).toBeLessThanOrEqual(content.bottom);
    expect(getComputedStyle(handle.element()).touchAction).toBe('none');
    expect(
      getComputedStyle(screen.getByTestId('layout-preview-zone-0').element()).touchAction,
    ).toBe('auto');

    await screen.getByTestId('layout-zone-1-top').click();
    await expect.element(screen.getByTestId('layout-preview-handle-1-n')).toBeInTheDocument();
    expect(handleIds(screen)).toEqual(['layout-preview-handle-1-n']);
    await expect
      .element(screen.getByTestId('layout-preview-hint'))
      .toHaveTextContent(
        'Drag an edge, or click or Tab to it and use the arrow keys. Drag a zone with no room to move onto another to swap them. Or use the Zones card.',
      );
  });

  it('says that dragging is paused while an edge does not read, or Right is not after Left', async () => {
    const screen = await renderEditor();
    const hint = screen.getByTestId('layout-preview-hint');
    await expect.element(hint).toMatchTextContent('Drag an edge');
    const left = screen.getByTestId('layout-zone-1-left');
    for (const text of ['', '100']) {
      await left.fill(text);
      await expect
        .element(hint)
        .toHaveTextContent(
          'Dragging and the arrow keys on the preview are paused until every edge has a number, with Right after Left and Bottom after Top.',
        );
      expect(handleIds(screen)).toEqual([]);
    }
    await left.fill('0');
    await expect.element(hint).toMatchTextContent('Drag an edge');
  });

  it('drags the shared edge from anywhere along it, with the resize cursor all the way', async () => {
    const screen = await renderEditor();
    const handle = screen.getByTestId('layout-preview-handle-0-s');
    await expect.element(handle).toBeInTheDocument();
    const content = rectOf(screen, 'layout-preview-content');
    const hit = rectOf(screen, 'layout-preview-handle-0-s');
    expect([hit.left, hit.right]).toEqual([content.left, content.right]);
    expect(getComputedStyle(handle.element()).cursor).toBe('ns-resize');

    // Near the right end, far from the mark in the middle.
    await userEvent.dragAndDrop(handle, screen.getByTestId('layout-preview-zone-0'), {
      sourcePosition: { x: hit.width - 6, y: 12 },
      targetPosition: { x: hit.width - 6, y: content.height * 0.55 },
    });
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    await expect.element(bottom).not.toHaveValue('85');
    expect(Number(bottom.element().getAttribute('value'))).toBeLessThan(65);
    // A drag selects nothing, wherever it ends.
    await expect
      .element(screen.getByTestId('layout-preview-zone-0'))
      .toHaveAttribute('data-selected', 'true');
  });

  it('selects the zone under the pointer by a press on the edge that moves nothing', async () => {
    const screen = await renderEditor();
    const main = screen.getByTestId('layout-preview-zone-0');
    const band = screen.getByTestId('layout-preview-zone-1');
    const handle = screen.getByTestId('layout-preview-handle-0-s');
    // On the main zone's own half, it stays selected.
    await handle.click({ position: { x: 8, y: 4 } });
    await expect.element(main).toHaveAttribute('data-selected', 'true');
    await handle.click({ position: { x: 8, y: 20 } });
    await expect.element(band).toHaveAttribute('data-selected', 'true');
    await expect.element(main).not.toHaveAttribute('data-selected');
    // And back, from the band's handle on the same edge.
    await screen.getByTestId('layout-preview-handle-1-n').click({ position: { x: 8, y: 4 } });
    await expect.element(main).toHaveAttribute('data-selected', 'true');
    await frames();
    await expect.element(main).toHaveAttribute('data-selected', 'true');
  });

  it('moves the edge the band shares with the main zone as one line, as one Undo step, and says where', async () => {
    const screen = await renderEditor();
    const band = screen.getByTestId('layout-preview-zone-1');
    await band.click({ position: { x: 8, y: 20 } });
    const handle = screen.getByTestId('layout-preview-handle-1-n');
    await expect.element(handle).toBeInTheDocument();
    const main = rectOf(screen, 'layout-preview-zone-0');
    const content = rectOf(screen, 'layout-preview-content');

    // Up to about 55 % of the height: the band becomes about 45 %, still the preset.
    await userEvent.dragAndDrop(handle, screen.getByTestId('layout-preview-zone-0'), {
      targetPosition: { x: main.width / 2, y: content.height * 0.55 },
    });
    const top = screen.getByTestId('layout-zone-1-top');
    await expect.element(top).not.toHaveValue('85');
    const value = Number(top.element().getAttribute('value'));
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(50);
    expect(value).toBeLessThanOrEqual(60);
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue(String(value));
    await expect
      .element(screen.getByTestId('layout-band-percent'))
      .toHaveValue(String(100 - value));
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent(`Band: left 0 %, right 100 %, top ${String(value)} %, bottom 100 %.`);

    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Undone: Band resized.');
    await expect
      .element(screen.getByTestId('layout-undo'))
      .toHaveAttribute('aria-disabled', 'true');
  });

  it('reads out the selected zone under the frame, live during a drag, and says when it is at its smallest', async () => {
    const screen = await renderEditor();
    const readout = screen.getByTestId('layout-preview-readout');
    await expect
      .element(readout)
      .toHaveTextContent('Main zoneLeft 0 %Right 100 %Top 0 %Bottom 85 %1920 × 918 px');
    await screen.getByTestId('layout-zone-1-name').fill('Ticker');
    await expect
      .element(readout)
      .toHaveTextContent('Band · TickerLeft 0 %Right 100 %Top 85 %Bottom 100 %1920 × 162 px');

    const { send, zone, tenth } = await grabbed(screen, 1, 'n');
    send(zone, 'pointermove', 11, tenth);
    await expect.element(readout).toMatchTextContent('Top 75 %Bottom 100 %1920 × 270 px');
    expect(readout.element().textContent).not.toMatch(/smallest/i);
    // Up past the border: the zone above holds the line, so it is the one named.
    send(zone, 'pointermove', 11, 20 * tenth);
    await expect
      .element(readout)
      .toMatchTextContent('Main zone: smallest size on Landscape 1920 × 1080');
    // Down past the border: 16 px on this shape is as small as the drag goes.
    send(zone, 'pointermove', 11, -5 * tenth);
    await expect
      .element(readout)
      .toMatchTextContent('1920 × 16 pxSmallest size on Landscape 1920 × 1080');
    // Only the release speaks.
    expect(readout.element().closest('[aria-live]')).toBeNull();
    await expect.element(screen.getByTestId('layout-editor-announcer')).toHaveTextContent('');
    send(zone, 'pointercancel', 11, 0);

    await screen.getByTestId('layout-zone-1-top').clear();
    await expect
      .element(readout)
      .toHaveTextContent('Zone 2 · TickerLeft –Right –Top –Bottom –– px');
  });

  it('ignores a second pointer during a drag, so the first one still commits one step', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-preview-zone-1').click({ position: { x: 8, y: 20 } });
    const handle = screen.getByTestId('layout-preview-handle-1-n');
    await expect.element(handle).toBeInTheDocument();
    const send = touchesOn(screen, 1, 'n');
    const zone = screen.getByTestId('layout-preview-zone-1').element();
    const tenth = -rectOf(screen, 'layout-preview-content').height / 10;

    send(handle.element(), 'pointerdown', 11);
    send(zone, 'pointermove', 11, tenth);
    // A second finger on the main zone, then on the handle.
    send(screen.getByTestId('layout-preview-zone-0').element(), 'pointerdown', 12);
    send(handle.element(), 'pointerdown', 13);
    send(zone, 'pointermove', 11, tenth - 1);
    send(zone, 'pointerup', 11, tenth - 1);

    const top = screen.getByTestId('layout-zone-1-top');
    await expect.element(top).toHaveValue('75');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Band: left 0 %, right 100 %, top 75 %, bottom 100 %.');
    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('85');
  });

  it('renders nothing for a pointer move that leaves the boxes as they are', async () => {
    const screen = await renderEditor();
    const handle = screen.getByTestId('layout-preview-handle-0-s');
    await expect.element(handle).toBeInTheDocument();
    const send = touchesOn(screen, 0, 's');
    const zone = screen.getByTestId('layout-preview-zone-0').element();
    const height = rectOf(screen, 'layout-preview-content').height;

    // Down past the border: the band stops at its least size.
    send(handle.element(), 'pointerdown', 11);
    send(zone, 'pointermove', 11, height);
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    await expect.element(bottom).not.toHaveValue('85');
    await frames();
    const before = commits;
    send(zone, 'pointermove', 11, height + 5);
    send(zone, 'pointermove', 11, height + 10);
    await frames();
    expect(commits).toBe(before);
    send(zone, 'pointerup', 11, height + 10);
    await expect
      .element(screen.getByTestId('layout-undo'))
      .not.toHaveAttribute('aria-disabled', 'true');
  });

  it('takes the first click on a Stepper button of a zone that is not selected', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-preview-zone-1').click({ position: { x: 8, y: 20 } });
    await screen.getByRole('button', { name: 'Increase main zone bottom edge' }).click();
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('86');
    await expect.element(screen.getByTestId('layout-zone-0-selected')).toBeVisible();
  });

  it('moves a zone that has room with the mouse, and stops it at the border', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-zone-1-right').fill('50');
    const band = screen.getByTestId('layout-preview-zone-1');
    await expect.element(band).toHaveAttribute('data-movable', 'true');
    await expect
      .element(screen.getByTestId('layout-preview-zone-0'))
      .not.toHaveAttribute('data-movable');
    const from = rectOf(screen, 'layout-preview-zone-1');
    const content = rectOf(screen, 'layout-preview-content');

    // From the band's bottom left, clear of its handles, a little past the right border.
    await userEvent.dragAndDrop(band, screen.getByTestId('layout-preview-content'), {
      sourcePosition: { x: 8, y: from.height - 4 },
      targetPosition: { x: content.width - 2, y: from.bottom - content.top - 4 },
    });
    await expect.element(screen.getByTestId('layout-zone-1-left')).toHaveValue('50');
    await expect.element(screen.getByTestId('layout-zone-1-right')).toHaveValue('100');
    await expect.element(screen.getByTestId('layout-zone-1-top')).toHaveValue('85');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Zone 2: left 50 %, right 100 %, top 85 %, bottom 100 %.');
  });

  it('draws no pointer surface while a save is held, and a drag where the handle was changes nothing', async () => {
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await renderEditor();
    await expect.element(screen.getByTestId('layout-preview-handle-0-s')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('layout-zone-1-top'), '{ArrowUp}');
    await screen.getByTestId('layout-save').click();
    await expect
      .element(screen.getByTestId('layout-undo'))
      .toHaveAttribute('aria-disabled', 'true');

    expect(handleIds(screen)).toEqual([]);
    const form = screen.getByTestId('layout-editor').element();
    const touchless = [...form.querySelectorAll('*')].filter(
      (element) => getComputedStyle(element).touchAction === 'none',
    );
    expect(touchless).toEqual([]);

    const main = screen.getByTestId('layout-preview-zone-0');
    const box = rectOf(screen, 'layout-preview-zone-0');
    await userEvent.dragAndDrop(main, main, {
      sourcePosition: { x: box.width / 2, y: box.height - 2 },
      targetPosition: { x: box.width / 2, y: box.height / 2 },
    });
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    // Focus in the band's fieldset selected it; the press selected nothing.
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .toHaveAttribute('data-selected', 'true');
    expect(replaceLayout).toHaveBeenCalledOnce();
  });

  it('gives a Viewer the picture only: no selection, no handles and no hint', async () => {
    const screen = await renderEditor('viewer');
    await expect.element(screen.getByTestId('layout-preview-zone-0')).toBeVisible();
    await screen.getByTestId('layout-preview-zone-1').click();
    expect(screen.container.querySelectorAll('[data-selected]')).toHaveLength(0);
    expect(handleIds(screen)).toEqual([]);
    await expect.element(screen.getByText('Selected', { exact: true })).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-preview-hint')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-preview-readout')).not.toBeInTheDocument();
  });
});

/** The main zone's bottom edge held by a finger, `tenth` being up by a tenth of the height. */
async function grabbed(screen: Screen, index = 0, side = 's') {
  const handle = screen.getByTestId(`layout-preview-handle-${String(index)}-${side}`);
  await expect.element(handle).toBeInTheDocument();
  const send = touchesOn(screen, index, side);
  const zone = screen.getByTestId(`layout-preview-zone-${String(index)}`).element();
  send(handle.element(), 'pointerdown', 11);
  return { send, zone, tenth: -rectOf(screen, 'layout-preview-content').height / 10 };
}

describe('LayoutEditor: a drag and what happens beside it (layout canvas editor plan, 4.4 and 6.4)', () => {
  const STALE = new ApiRequestError({
    status: 409,
    code: 'stale',
    message: 'This layout was saved after the version this change was made on.',
    fromApi: true,
  });

  it.each(['pointercancel', 'lostpointercapture'])(
    'puts the zones back on %s, with no Undo step',
    async (type) => {
      const screen = await renderEditor();
      const bottom = screen.getByTestId('layout-zone-0-bottom');
      const { send, zone, tenth } = await grabbed(screen);
      send(zone, 'pointermove', 11, tenth);
      await expect.element(bottom).toHaveValue('75');
      send(zone, type, 11, tenth);
      await expect.element(bottom).toHaveValue('85');
      await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
      await expect
        .element(screen.getByTestId('layout-undo'))
        .toHaveAttribute('aria-disabled', 'true');
    },
  );

  it.each([
    { name: 'a cancel', last: ['pointercancel'] },
    { name: 'a return to the start and a release', last: ['pointermove', 'pointerup'] },
  ])('puts the zones back on $name that comes before the move is drawn', async ({ last }) => {
    const screen = await renderEditor();
    const { send, zone, tenth } = await grabbed(screen);
    send(zone, 'pointermove', 11, tenth);
    for (const type of last) send(zone, type, 11, 0);
    await frames();
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    await expect
      .element(screen.getByTestId('layout-save-state'))
      .toHaveAttribute('data-dirty', 'false');
  });

  it('finds the preset again when a drag pressed before the blur of a field is cancelled', async () => {
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    await userEvent.type(top, '{ArrowUp}{ArrowDown}');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    const { send, zone, tenth } = await grabbed(screen, 1, 'n');
    (top.element() as HTMLElement).blur();
    send(zone, 'pointermove', 11, tenth);
    await expect.element(top).toHaveValue('75');
    send(zone, 'pointercancel', 11, tenth);
    await expect.element(top).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
  });

  it('refuses Undo, Save and every other edit while a drag is on, then records the drag as one step', async () => {
    replaceLayout.mockClear();
    const screen = await renderEditor();
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    const main = screen.getByTestId('layout-zone-0-playlist');
    // One step for Undo to refuse.
    await main.selectOptions('Playlist 3');
    const { send, zone, tenth } = await grabbed(screen);
    send(zone, 'pointermove', 11, tenth);
    await expect.element(bottom).toHaveValue('75');

    await screen.getByTestId('layout-undo').click();
    await screen.getByTestId('layout-save').click();
    await main.selectOptions('Playlist 2');
    await screen.getByTestId('layout-name').fill('Typed during the drag');
    expect(replaceLayout).not.toHaveBeenCalled();
    await expect.element(bottom).toHaveValue('75');
    await expect.element(main).toHaveValue(ID(3));
    await expect.element(screen.getByTestId('layout-name')).toHaveValue('Foyer band');

    send(zone, 'pointerup', 11, tenth);
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Main zone: left 0 %, right 100 %, top 0 %, bottom 75 %.');
    await screen.getByTestId('layout-undo').click();
    await expect.element(bottom).toHaveValue('85');
    await expect.element(main).toHaveValue(ID(3));
    await screen.getByTestId('layout-undo').click();
    await expect.element(main).toHaveValue(ID(1));
  });

  it('keeps the Band height field when a press in a drag moves nothing', async () => {
    const screen = await renderEditor();
    // The preset again, not worked out while the field has the focus the press takes away.
    await userEvent.type(screen.getByTestId('layout-zone-1-top'), '{ArrowUp}{ArrowDown}');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    const handle = screen.getByTestId('layout-preview-handle-1-n');
    await userEvent.dragAndDrop(handle, handle, {
      sourcePosition: { x: 8, y: 12 },
      targetPosition: { x: 16, y: 12 },
    });
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await frames();
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
  });

  it.each([
    {
      name: 'another version is loaded',
      loaded: { ...banded(8000, '2026-12-13T03:05:00.000Z'), name: 'Theirs' },
      bottom: '80',
    },
    // As after a reload that was called off: the read brings the version the page holds.
    { name: 'the version the page holds is loaded', loaded: { ...LAYOUT }, bottom: '85' },
  ])('drops a press held while $name, so it stays as it was loaded', async ({ loaded, bottom }) => {
    replaceLayout.mockRejectedValueOnce(STALE);
    const screen = await renderEditor();
    await screen.getByTestId('layout-name').fill('Mine');
    await screen.getByTestId('layout-save').click();
    let answer: (layout: LayoutDto) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    const { send, zone, tenth } = await grabbed(screen);
    answer(loaded);
    await expect.element(screen.getByTestId('layout-name')).toHaveValue(loaded.name);
    send(zone, 'pointermove', 11, tenth);
    send(zone, 'pointerup', 11, tenth);
    await frames();
    await expect.element(screen.getByTestId('layout-name')).toHaveValue(loaded.name);
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue(bottom);
    await expect
      .element(screen.getByTestId('layout-save-state'))
      .toHaveAttribute('data-dirty', 'false');
  });

  it('drops the band height message when a drag gives the band a height', async () => {
    const screen = await renderEditor();
    const band = screen.getByTestId('layout-band-percent');
    await band.clear();
    await screen.getByTestId('layout-save').click();
    await expect.element(band).toHaveAttribute('aria-invalid', 'true');
    const { send, zone, tenth } = await grabbed(screen);
    send(zone, 'pointermove', 11, tenth);
    send(zone, 'pointerup', 11, tenth);
    await expect.element(band).toHaveValue('25');
    await expect.element(band).not.toHaveAttribute('aria-invalid');
    await expect.element(screen.getByTestId('layout-error-summary')).not.toBeInTheDocument();
  });

  it.each([
    { name: 'Control and a click, the Mac’s secondary click', press: { ctrlKey: true } },
    { name: 'a pen’s barrel button', press: { pointerType: 'pen', button: 2 } },
  ])('starts no drag from a handle by $name', async ({ press }) => {
    const screen = await renderEditor();
    const handle = screen.getByTestId('layout-preview-handle-0-s');
    await expect.element(handle).toBeInTheDocument();
    const send = touchesOn(screen, 0, 's');
    const zone = screen.getByTestId('layout-preview-zone-0').element();
    const mouse = { pointerType: 'mouse', ...press };
    send(handle.element(), 'pointerdown', 1, 0, mouse);
    send(zone, 'pointermove', 1, -60, mouse);
    send(zone, 'pointerup', 1, -60, mouse);
    await frames();
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
  });

  it('keeps the edge under the pointer when the page scrolls during a drag', async () => {
    const screen = await renderEditor();
    const { send, zone, tenth } = await grabbed(screen);
    send(zone, 'pointermove', 11, tenth);
    const before = window.scrollY;
    window.scrollBy(0, -tenth);
    expect(window.scrollY).toBeGreaterThan(before);
    try {
      // The pointer stays where it is on the screen: a tenth further down the canvas.
      send(zone, 'pointermove', 11, 0);
      send(zone, 'pointerup', 11, 0);
      await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('95');
    } finally {
      window.scrollTo(0, before);
    }
  });

  it('keeps a press a click when only the page moves under it', async () => {
    const screen = await renderEditor();
    const { send, zone, tenth } = await grabbed(screen);
    const before = window.scrollY;
    window.scrollBy(0, -tenth);
    expect(window.scrollY).toBeGreaterThan(before);
    try {
      send(zone, 'pointermove', 11, 1);
      send(zone, 'pointerup', 11, 1);
      await frames();
      await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
      await expect
        .element(screen.getByTestId('layout-undo'))
        .toHaveAttribute('aria-disabled', 'true');
    } finally {
      window.scrollTo(0, before);
    }
  });

  it('keeps the edge under the pointer when the preview takes another shape during a press', async () => {
    const [left, right] = LAYOUT.zones;
    if (left === undefined || right === undefined) throw new Error('the fixture has two zones');
    const screen = await renderEditor('editor', {
      ...LAYOUT,
      zones: [
        { ...left, width: 5000, height: 10_000 },
        { ...right, x: 5000, y: 0, width: 5000, height: 10_000 },
      ],
    });
    const edge = screen.getByTestId('layout-zone-0-right');
    const handle = screen.getByTestId('layout-preview-handle-0-e');
    await expect.element(handle).toBeInTheDocument();
    const send = touchesOn(screen, 0, 'e');
    const zone = screen.getByTestId('layout-preview-zone-0').element();
    send(handle.element(), 'pointerdown', 11);
    const wide = rectOf(screen, 'layout-preview-content');
    // As when the screens are read during the press: the preview takes the shape of the first one.
    await screen.getByLabelText('Preview on').selectOptions('portrait');
    await vi.waitFor(() => {
      expect(rectOf(screen, 'layout-preview-content').width).toBeLessThan(wide.width * 0.8);
    });
    // Still a click: the pointer has not moved.
    send(zone, 'pointermove', 11);
    await frames();
    await expect.element(edge).toHaveValue('50');

    const narrow = rectOf(screen, 'layout-preview-content');
    const clientX = narrow.left + narrow.width * 0.75;
    send(zone, 'pointermove', 11, 0, { clientX });
    send(zone, 'pointerup', 11, 0, { clientX });
    await expect.element(edge).toHaveValue('75');
  });
});

/** The main zone beside zone 2, which leaves a gap under it: the main zone has no room, zone 2 has. */
const GAPPED: LayoutDto = {
  ...LAYOUT,
  zones: LAYOUT.zones.map((zone, index) => ({
    ...zone,
    x: index * 5000,
    y: 0,
    width: 5000,
    height: index === 0 ? 10_000 : 5000,
  })),
};

/**
 * A mouse press held on zone `index`'s body, sent as events with the capture stood in for: a real
 * mouse cannot be looked at half way. Points are parts of the content box.
 */
async function pressed(screen: Screen, index: number, x: number, y: number) {
  const zone = screen.getByTestId(`layout-preview-zone-${String(index)}`).element();
  await expect.element(screen.getByTestId('layout-preview-hint')).toBeVisible();
  const held = new Set<number>();
  vi.spyOn(zone, 'setPointerCapture').mockImplementation((id) => {
    held.add(id);
  });
  vi.spyOn(zone, 'hasPointerCapture').mockImplementation((id) => held.has(id));
  const send = (type: string, atX: number, atY: number, more: PointerEventInit = {}) => {
    const { left, top, width, height } = rectOf(screen, 'layout-preview-content');
    const event = new PointerEvent(type, {
      bubbles: true,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: left + atX * width,
      clientY: top + atY * height,
      ...more,
    });
    if (type === 'pointerup' || type === 'pointercancel') held.delete(event.pointerId);
    zone.dispatchEvent(event);
  };
  send('pointerdown', x, y);
  return send;
}

/** The swap marks drawn, by zone. */
const marks = (screen: Screen) =>
  [...screen.container.querySelectorAll('[data-testid^="layout-preview-zone-"]')].map((zone) =>
    zone.getAttribute('data-swap'),
  );

async function expectUntouched(screen: Screen) {
  await frames();
  expect(marks(screen).filter((mark) => mark !== null)).toEqual([]);
  await expect.element(screen.getByTestId('layout-undo')).toHaveAttribute('aria-disabled', 'true');
  await expect
    .element(screen.getByTestId('layout-save-state'))
    .toHaveAttribute('data-dirty', 'false');
  await expect.element(screen.getByTestId('layout-editor-announcer')).toHaveTextContent('');
}

describe('LayoutEditor: a drag that swaps two zones (CMS-184)', () => {
  it('swaps a zone with no room with the one it is dropped on, as one Undo step, and selects it', async () => {
    const screen = await renderEditor();
    const band = screen.getByTestId('layout-preview-zone-1');
    await expect.element(band).toHaveAttribute('data-swappable', 'true');
    expect(getComputedStyle(band.element()).cursor).toBe('grab');

    // Clear of the main zone's handle along the shared edge.
    await userEvent.dragAndDrop(band, screen.getByTestId('layout-preview-zone-0'), {
      sourcePosition: { x: 20, y: 25 },
      targetPosition: { x: 20, y: 20 },
    });
    const top = screen.getByTestId('layout-zone-0-top');
    await expect.element(top).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-zone-1-bottom')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-zone-0-playlist')).toHaveValue(ID(1));
    await expect.element(band).toHaveAttribute('data-selected', 'true');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent(
        'Zone 2: left 0 %, right 100 %, top 0 %, bottom 85 %. Main zone: left 0 %, right 100 %, top 85 %, bottom 100 %. The band is now zone 2.',
      );
    expect(marks(screen)).toEqual([null, null]);

    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('0');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await expect
      .element(screen.getByTestId('layout-undo'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('layout-redo').click();
    await expect.element(top).toHaveValue('85');
  });

  it('swaps what was typed in a field the press takes the focus from, and one Undo gives it back', async () => {
    const screen = await renderEditor();
    // Both edges at 80: the preset again, found only once the field is left.
    await screen.getByTestId('layout-zone-0-bottom').fill('80');
    const top = screen.getByTestId('layout-zone-1-top');
    await top.fill('80');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await userEvent.dragAndDrop(
      screen.getByTestId('layout-preview-zone-0'),
      screen.getByTestId('layout-preview-zone-1'),
      { sourcePosition: { x: 20, y: 20 }, targetPosition: { x: 20, y: 30 } },
    );
    await expect.element(screen.getByTestId('layout-zone-0-top')).toHaveValue('80');
    await expect.element(top).toHaveValue('0');
    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('80');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('20');
  });

  it('marks both zones by more than colour while it is on, and changes nothing before the release', async () => {
    replaceLayout.mockClear();
    const screen = await renderEditor();
    // One step for Undo and Save to refuse.
    const playlist = screen.getByTestId('layout-zone-0-playlist');
    await playlist.selectOptions('Playlist 3');
    const send = await pressed(screen, 0, 0.5, 0.3);
    await frames();
    expect(marks(screen)).toEqual([null, null]);
    send('pointermove', 0.5, 0.4);
    await vi.waitFor(() => {
      expect(marks(screen)).toEqual(['from', null]);
    });
    send('pointermove', 0.5, 0.95);
    await vi.waitFor(() => {
      expect(marks(screen)).toEqual(['from', 'to']);
    });
    const borders = [0, 1].map(
      (index) =>
        getComputedStyle(
          screen.getByTestId(`layout-preview-zone-${String(index)}`).element(),
          '::after',
        ).borderTopStyle,
    );
    expect(borders).toEqual(['dashed', 'solid']);

    await screen.getByTestId('layout-undo').click();
    await screen.getByTestId('layout-save').click();
    await screen.getByTestId('layout-name').fill('Typed during the drag');
    await expect.element(playlist).toHaveValue(ID(3));
    await expect.element(screen.getByTestId('layout-name')).toHaveValue('Foyer band');
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    expect(replaceLayout).not.toHaveBeenCalled();

    // Back over itself: the other mark goes.
    send('pointermove', 0.5, 0.4);
    await vi.waitFor(() => {
      expect(marks(screen)).toEqual(['from', null]);
    });
    send('pointerup', 0.5, 0.4);
    await vi.waitFor(() => {
      expect(marks(screen)).toEqual([null, null]);
    });
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    // Only the playlist's own step is there to take back.
    await screen.getByTestId('layout-undo').click();
    await expect.element(playlist).toHaveValue(ID(1));
    await expect
      .element(screen.getByTestId('layout-undo'))
      .toHaveAttribute('aria-disabled', 'true');
  });

  it.each([
    { name: 'a release outside the frame', type: 'pointerup', x: 0.5, y: 1.2 },
    { name: 'a cancel over another zone', type: 'pointercancel', x: 0.5, y: 0.95 },
    { name: 'a lost capture over another zone', type: 'lostpointercapture', x: 0.5, y: 0.95 },
  ])('swaps nothing on $name', async ({ type, x, y }) => {
    const screen = await renderEditor();
    const send = await pressed(screen, 0, 0.5, 0.3);
    send('pointermove', x, y);
    await vi.waitFor(() => {
      expect(marks(screen)[0]).toBe('from');
    });
    send(type, x, y);
    // The browser's own end, and a release that comes late.
    send('lostpointercapture', x, y);
    send('pointerup', 0.5, 0.95);
    await expectUntouched(screen);
  });

  it('swaps nothing over a gap, and moves the gap when it swaps with a smaller zone', async () => {
    const screen = await renderEditor('editor', GAPPED);
    // A zone with room still moves.
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .not.toHaveAttribute('data-swappable');
    const send = await pressed(screen, 0, 0.2, 0.2);
    send('pointermove', 0.8, 0.9);
    send('pointerup', 0.8, 0.9);
    await expectUntouched(screen);

    const pen = { pointerType: 'pen' };
    send('pointerdown', 0.2, 0.2, pen);
    send('pointermove', 0.8, 0.2, pen);
    send('pointerup', 0.8, 0.2, pen);
    await expect.element(screen.getByTestId('layout-zone-0-left')).toHaveValue('50');
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('50');
    await expect.element(screen.getByTestId('layout-zone-1-bottom')).toHaveValue('100');
  });

  it.each([
    { name: 'a move under 3 px', y: 0.95, dy: 2, more: {} },
    { name: 'a finger, which scrolls the page', y: 0.3, dy: 0, more: { pointerType: 'touch' } },
    { name: 'a second mouse button', y: 0.3, dy: 0, more: { button: 2 } },
  ])('starts no swap by $name', async ({ y, dy, more }) => {
    const screen = await renderEditor();
    // From the band's middle: 2 px up stays under the threshold.
    const send = await pressed(screen, 1, 0.5, 0.95);
    send('pointercancel', 0.5, 0.95);
    const { top, height } = rectOf(screen, 'layout-preview-content');
    send('pointerdown', 0.5, 0.95, more);
    const clientY = top + y * height - dy;
    send('pointermove', 0.5, y, { ...more, clientY });
    await frames();
    expect(marks(screen)).toEqual([null, null]);
    send('pointerup', 0.5, 0.3, more);
    await expectUntouched(screen);
  });

  it('ignores a second pointer, whose release swaps nothing', async () => {
    const screen = await renderEditor();
    const send = await pressed(screen, 0, 0.5, 0.3);
    send('pointermove', 0.5, 0.95);
    send('pointerdown', 0.5, 0.3, { pointerId: 2 });
    send('pointermove', 0.5, 0.3, { pointerId: 2 });
    send('pointerup', 0.5, 0.3, { pointerId: 2 });
    await vi.waitFor(() => {
      expect(marks(screen)).toEqual(['from', 'to']);
    });
    send('pointerup', 0.5, 0.95);
    await expect.element(screen.getByTestId('layout-zone-0-top')).toHaveValue('85');
  });

  it('starts nothing while an edge does not read', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-zone-1-left').clear();
    const main = screen.getByTestId('layout-preview-zone-0');
    await expect.element(main).not.toHaveAttribute('data-swappable');
    const send = await pressed(screen, 0, 0.5, 0.3);
    send('pointermove', 0.5, 0.95);
    send('pointerup', 0.5, 0.95);
    await frames();
    expect(marks(screen)).toEqual([null]);
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
  });

  it('drops a swap, marks and all, when the layout is read again under it', async () => {
    replaceLayout.mockRejectedValueOnce(
      new ApiRequestError({ status: 409, code: 'stale', message: 'Stale.', fromApi: true }),
    );
    const screen = await renderEditor();
    await screen.getByTestId('layout-name').fill('Mine');
    await screen.getByTestId('layout-save').click();
    let answer: (layout: LayoutDto) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    const send = await pressed(screen, 0, 0.5, 0.3);
    send('pointermove', 0.5, 0.95);
    await vi.waitFor(() => {
      expect(marks(screen)).toEqual(['from', 'to']);
    });
    answer({ ...banded(8000, '2026-12-13T03:05:00.000Z'), name: 'Theirs' });
    await expect.element(screen.getByTestId('layout-name')).toHaveValue('Theirs');
    // At once: the zone that is dragged may be gone, and its end with it.
    expect(marks(screen)).toEqual([null, null]);
    send('pointerup', 0.5, 0.95);
    await expectUntouched(screen);
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('80');
  });

  it('offers none of it to a Viewer or while a save is on its way', async () => {
    const viewer = await renderEditor('viewer');
    const main = viewer.getByTestId('layout-preview-zone-0');
    await expect.element(main).not.toHaveAttribute('data-swappable');
    expect(getComputedStyle(main.element()).cursor).toBe('auto');
    await userEvent.dragAndDrop(main, viewer.getByTestId('layout-preview-zone-1'));
    await expect.element(viewer.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    await viewer.unmount();

    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await renderEditor();
    await screen.getByTestId('layout-name').fill('Mine');
    await screen.getByTestId('layout-save').click();
    const held = screen.getByTestId('layout-preview-zone-0');
    await expect.element(held).not.toHaveAttribute('data-swappable');
    await userEvent.dragAndDrop(held, screen.getByTestId('layout-preview-zone-1'));
    await frames();
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
  });
});

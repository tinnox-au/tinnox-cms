import type { DisplayDto, LayoutDto, LayoutInput } from '@tinnox/contracts';
import { flushSync } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { ApiRequestError } from '../../api/client.ts';
import { LAYOUT, renderLayoutEditor, type EditorScreen } from './layoutEditor.test-support.tsx';

const { getLayout, listDisplays, replaceLayout } = vi.hoisted(() => ({
  getLayout: vi.fn<() => Promise<LayoutDto>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  replaceLayout: vi.fn<(base: LayoutDto, input: LayoutInput) => Promise<LayoutDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { getLayout, listDisplays, replaceLayout } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const LATER = '2026-12-13T03:05:00.000Z';

/** A main zone up to `line`, with zones 2 and 3 above each other to its right. */
function panels(line: number, updatedAt = LAYOUT.updatedAt): LayoutDto {
  const [main, band] = LAYOUT.zones;
  if (main === undefined || band === undefined) throw new Error('the fixture has two zones');
  const right = { ...band, x: line, width: 10_000 - line, height: 5000 };
  return {
    ...LAYOUT,
    updatedAt,
    zones: [
      { ...main, width: line, height: 10_000 },
      { ...right, y: 0 },
      { ...right, y: 5000 },
    ],
  };
}

async function renderPanels(role: 'editor' | 'viewer' = 'editor') {
  listDisplays.mockResolvedValue([]);
  getLayout.mockResolvedValue(panels(7000));
  return renderLayoutEditor({ initial: panels(7000), role });
}

const edge = (screen: EditorScreen, zone: number, side: string) =>
  screen.getByTestId(`layout-zone-${String(zone)}-${side}`);
const offerOf = (screen: EditorScreen, zone = 0) => edge(screen, zone, 'offer');
const both = 'Move zones 2 and 3 with it';

/** Types an edge, and leaves the field so that nothing waits. */
async function type(screen: EditorScreen, zone: number, side: string, text: string) {
  await edge(screen, zone, side).fill(text);
  await screen.getByTestId('layout-name').click();
}

async function expectLine(screen: EditorScreen, main: string, others = main) {
  await expect.element(edge(screen, 0, 'right')).toHaveValue(main);
  await expect.element(edge(screen, 1, 'left')).toHaveValue(others);
  await expect.element(edge(screen, 2, 'left')).toHaveValue(others);
}

describe('LayoutEditor: moving the zones that touched a typed edge (CMS-259)', () => {
  it('moves them to a larger value in pixels, in a step of its own, and says so', async () => {
    const screen = await renderPanels();
    await screen.getByRole('radio', { name: 'Pixels' }).click();
    await edge(screen, 0, 'right').fill('1400');
    // Typing moves its own zone only.
    await expectLine(screen, '1400', '1344');
    await expect.element(screen.getByText('Overlaps zone 2.')).toBeVisible();
    const offer = offerOf(screen);
    await expect.element(offer).toHaveTextContent(both);
    expect(offer.element().closest('[role="status"]')).not.toBeNull();
    await expect.element(offerOf(screen, 1)).not.toBeInTheDocument();

    await offer.click();
    await expectLine(screen, '1400');
    await expect.element(offer).not.toBeInTheDocument();
    await expect.element(edge(screen, 0, 'right')).toHaveFocus();
    await expect.element(screen.getByText('Overlaps zone 2.')).not.toBeInTheDocument();
    const said = screen.getByTestId('layout-editor-announcer');
    const done = 'Zones 2 and 3 moved with the right edge of the main zone';
    await expect.element(said).toHaveTextContent(`${done}.`);

    await screen.getByTestId('layout-undo').click();
    await expectLine(screen, '1400', '1344');
    await expect.element(said).toHaveTextContent(`Undone: ${done}.`);
    await expect.element(offer).not.toBeInTheDocument();
    await screen.getByTestId('layout-undo').click();
    await expectLine(screen, '1344');
    // Redo brings the typed edge back, and no offer with it.
    await screen.getByTestId('layout-redo').click();
    await expectLine(screen, '1400', '1344');
    await expect.element(offer).not.toBeInTheDocument();
    await screen.getByTestId('layout-redo').click();
    await expectLine(screen, '1400');
  });

  it('moves them to a smaller value in per cent, by the keyboard, and the layout can be saved', async () => {
    const screen = await renderPanels();
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    await edge(screen, 0, 'right').fill('62.5');
    await expect.element(offerOf(screen)).toHaveTextContent(both);
    // The zone's last control before it: a Stepper's button, at its bound here.
    await userEvent.type(
      screen.getByRole('button', { name: 'Increase main zone bottom edge' }),
      '{Tab}',
    );
    await expect.element(offerOf(screen)).toHaveFocus();
    await userEvent.type(offerOf(screen), '{Enter}');
    await expectLine(screen, '62.5');
    await expect.element(edge(screen, 0, 'right')).toHaveFocus();
    await screen.getByTestId('layout-save').click();
    const sent = replaceLayout.mock.calls.at(-1)?.[1].zones;
    expect(sent?.map(({ x, width }) => [x, width])).toEqual([
      [0, 6250],
      [6250, 3750],
      [6250, 3750],
    ]);
  });

  it('waits until typing stops or the field is left, then follows it, and goes at once', async () => {
    const screen = await renderPanels();
    await screen.getByRole('radio', { name: 'Pixels' }).click();
    const field = edge(screen, 0, 'right').element();
    if (!(field instanceof HTMLInputElement)) throw new Error('the edge is a text field');
    field.focus();
    const shown = () => offerOf(screen).query()?.textContent ?? null;
    // Vitest advances the fake clock while a provider fill is pending. Send the input here
    // so even a slow run gives 140 only the time we allow it.
    const typed = (px: string) => {
      field.setRangeText(px, 0, field.value.length, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      expect(screen.getByTestId('layout-zone-0-size').element().textContent).toContain(`${px} ×`);
    };
    const advance = (ms: number) =>
      flushSync(() => {
        vi.advanceTimersByTime(ms);
      });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // On the way to 1400: 140 could be offered too.
      typed('140');
      advance(400);
      expect(shown()).toBeNull();
      typed('1400');
      advance(699);
      expect(shown()).toBeNull();
      advance(1);
      expect(shown()).toBe(both);
      // Typing on, from where the typing began.
      typed('1410');
      expect(shown()).toBe(both);
      // Zones 2 and 3 would be under 16 px.
      typed('1919');
      expect(shown()).toBeNull();
      typed('1420');
      expect(shown()).toBeNull();
      flushSync(() => field.blur());
      expect(shown()).toBe(both);
    } finally {
      vi.useRealTimers();
    }
    // A later visit to the same field goes on from there, though zone 2 is not at 1420.
    await type(screen, 0, 'right', '1380');
    await offerOf(screen).click();
    await expectLine(screen, '1380');
  });

  it('offers nothing where a drag could not stop, or for an edge back at its place', async () => {
    const screen = await renderPanels();
    await type(screen, 0, 'right', '99.5');
    await expect.element(screen.getByText('Overlaps zone 2.')).toBeVisible();
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
    await type(screen, 0, 'right', '');
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
    await type(screen, 0, 'right', '75');
    await expect.element(offerOf(screen)).toBeVisible();
    await type(screen, 0, 'right', '70');
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
    // On the border: nothing touches it.
    await type(screen, 1, 'right', '90');
    await expect.element(offerOf(screen, 1)).not.toBeInTheDocument();
  });

  it('works for two edges typed one after the other, each taken in its turn', async () => {
    const screen = await renderPanels();
    await type(screen, 0, 'right', '75');
    await offerOf(screen).click();
    await expectLine(screen, '75');
    await type(screen, 1, 'bottom', '40');
    await expect.element(offerOf(screen, 1)).toHaveTextContent('Move zone 3 with it');
    await offerOf(screen, 1).click();
    await expect.element(edge(screen, 2, 'top')).toHaveValue('40');
    await expectLine(screen, '75');
  });

  it('offers only what touched the later of two edges typed, as the zones then were', async () => {
    const screen = await renderPanels();
    await type(screen, 0, 'right', '75');
    await expect.element(offerOf(screen)).toHaveTextContent(both);
    await type(screen, 1, 'bottom', '40');
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
    await offerOf(screen, 1).click();
    await expect.element(edge(screen, 2, 'top')).toHaveValue('40');
    await expectLine(screen, '75', '70');
    // By hand to the main zone: its edge was elsewhere, and zone 3 meets zone 2 at a corner only.
    await type(screen, 1, 'left', '75');
    await expect.element(offerOf(screen, 1)).not.toBeInTheDocument();
  });

  it('keeps the edge typed first when a second edge of the same zone is taken along', async () => {
    const screen = await renderPanels();
    await type(screen, 1, 'left', '75');
    await type(screen, 1, 'bottom', '40');
    await expect.element(offerOf(screen, 1)).toHaveTextContent('Move zone 3 with it');
    await offerOf(screen, 1).click();
    await expect.element(edge(screen, 2, 'top')).toHaveValue('40');
    await expect.element(edge(screen, 1, 'bottom')).toHaveValue('40');
    await expect.element(edge(screen, 1, 'left')).toHaveValue('75');
  });

  it('goes with any other change of the zones, and stays with a change of the name', async () => {
    const screen = await renderPanels();
    await type(screen, 0, 'right', '75');
    await screen.getByTestId('layout-name').fill('Foyer three');
    await expect.element(offerOf(screen)).toBeVisible();
    await screen.getByTestId('layout-zone-2-actions').click();
    await screen.getByRole('menuitem', { name: 'Swap with zone 2' }).click();
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
    await screen.getByTestId('layout-undo').click();
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
  });

  it('is disabled while a save is on its way, and goes with it', async () => {
    let answer: (layout: LayoutDto) => void = () => undefined;
    replaceLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const screen = await renderPanels();
    // Smaller leaves a gap, which can be saved.
    await type(screen, 0, 'right', '60');
    const offer = offerOf(screen);
    await expect.element(offer).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('layout-save').click();
    await expect.element(offer).toHaveAttribute('aria-disabled', 'true');
    await offer.click({ force: true });
    await expectLine(screen, '60', '70');

    const [main, ...others] = panels(7000, LATER).zones;
    if (main === undefined) throw new Error('the fixture has a main zone');
    answer({ ...panels(7000, LATER), zones: [{ ...main, width: 6000 }, ...others] });
    await expect.element(offer).not.toBeInTheDocument();
    await expectLine(screen, '60', '70');
  });

  it('stays after a save that was refused, and goes when the current version is loaded', async () => {
    replaceLayout.mockRejectedValueOnce(
      new ApiRequestError({ status: 409, code: 'stale', message: 'Saved since.', fromApi: true }),
    );
    const screen = await renderPanels();
    await type(screen, 0, 'right', '60');
    await screen.getByTestId('layout-save').click();
    await expect.element(offerOf(screen)).not.toHaveAttribute('aria-disabled');
    getLayout.mockResolvedValue(panels(5000, LATER));
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await expect.element(offerOf(screen)).toBeVisible();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await expectLine(screen, '50');
    await expect.element(offerOf(screen)).not.toBeInTheDocument();
  });

  it('moves the band with the main zone, whose zones are then the preset again', async () => {
    listDisplays.mockResolvedValue([]);
    const screen = await renderLayoutEditor();
    await type(screen, 0, 'bottom', '80');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await expect.element(offerOf(screen)).toHaveTextContent('Move zone 2 with it');
    await offerOf(screen).click();
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('20');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent(
        'Zone 2 moved with the bottom edge of the main zone. Zone 2 is now the band.',
      );
    await type(screen, 1, 'top', '90');
    await expect.element(offerOf(screen, 1)).toHaveTextContent('Move the main zone with it');
    await offerOf(screen, 1).click();
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('10');
  });

  it('counts presses of a Stepper button that takes no focus as one typing, as in Safari', async () => {
    const screen = await renderPanels();
    const plus = screen.getByRole('button', { name: 'Increase main zone right edge' }).element();
    if (!(plus instanceof HTMLButtonElement)) throw new Error('not a button');
    for (const value of ['71', '72', '73']) {
      plus.click();
      await expect.element(edge(screen, 0, 'right')).toHaveValue(value);
      await expect.element(offerOf(screen)).toHaveTextContent(both);
    }
    await offerOf(screen).click();
    await expectLine(screen, '73');
    await screen.getByTestId('layout-undo').click();
    await expectLine(screen, '73', '70');
    await screen.getByTestId('layout-undo').click();
    await expectLine(screen, '72', '70');
  });

  it('gives a Viewer no offer and no room for one', async () => {
    const screen = await renderPanels('viewer');
    const size = screen.getByTestId('layout-zone-0-size');
    await expect.element(size).toBeVisible();
    expect(size.element().querySelector('[role="status"]')).toBeNull();
  });
});

import type { LayoutDto, LayoutInput } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { emulateForcedColors } from '../../a11y.test-support.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { STARTING_SHAPES } from '../../lib/startingShapes.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { UnsavedWorkContext, type UnsavedWork } from '../../shell/UnsavedWork.ts';
import { ToastProvider } from '../../ui/index.ts';
import { CreateLayoutDialog } from './CreateLayoutDialog.tsx';
import { LAYOUT, summary } from './layoutEditor.test-support.tsx';
import '../../styles/index.css';

const { createLayout, listPlaylists } = vi.hoisted(() => ({
  createLayout: vi.fn<(input: LayoutInput) => Promise<LayoutDto>>(),
  listPlaylists: vi.fn<() => Promise<PortalPlaylistSummary[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { createLayout, listPlaylists } }));

const FRAME = { width: window.innerWidth, height: window.innerHeight };
const BAND = 'Main zone and a band along the bottom';
const BESIDE = 'Main zone and two zones beside it';
const noop = () => undefined;

afterEach(async () => {
  vi.resetAllMocks();
  await page.viewport(FRAME.width, FRAME.height);
});

async function openDialog(work: UnsavedWork | null = null) {
  listPlaylists.mockResolvedValue([summary(1), summary(2), summary(3, { itemCount: 0 })]);
  createLayout.mockResolvedValue(LAYOUT);
  const screen = await render(
    <WithSession role="editor">
      <ToastProvider>
        <MemoryRouter>
          <UnsavedWorkContext value={work}>
            <CreateLayoutDialog open onClose={noop} onReread={noop} />
          </UnsavedWorkContext>
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByTestId('layouts-create-name')).toHaveFocus();
  return screen;
}

describe('CreateLayoutDialog: the starting shape', () => {
  it('starts with the band, and creates it as before', async () => {
    const screen = await openDialog();
    await expect.element(screen.getByRole('radio', { name: BAND })).toBeChecked();
    await expect.element(screen.getByTestId('layouts-create-third')).not.toBeVisible();
    // The editor says of an empty playlist that the layout cannot be pushed.
    await screen.getByTestId('layouts-create-main').selectOptions('Playlist 3 (no items)');
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    await screen.getByTestId('layouts-create-main').selectOptions(ID(1));
    await screen.getByTestId('layouts-create-second').selectOptions(ID(2));
    await screen.getByTestId('layouts-create-submit').click();
    expect(createLayout).toHaveBeenCalledWith({
      name: 'Foyer',
      zones: [
        { playlistId: ID(1), x: 0, y: 0, width: 10_000, height: 8500 },
        { playlistId: ID(2), x: 0, y: 8500, width: 10_000, height: 1500 },
      ],
    });
  });

  it('says what a band is for only while the shape has one, and what the main zone does always', async () => {
    const screen = await openDialog();
    const main = 'The screen reports its status from the main zone.';
    const band = 'Put a Ticker or Text app in the band; its text is sized to the band.';
    const shapes = screen.getByRole('group', { name: 'Starting shape' });
    await expect.element(shapes).toHaveAccessibleDescription(`${main} ${band}`);
    await expect.element(screen.getByText(band)).toBeVisible();
    await screen.getByText(BESIDE).click();
    await expect.element(shapes).toHaveAccessibleDescription(main);
    await expect.element(screen.getByText(band)).not.toBeVisible();
    await screen.getByText('Two halves, one above the other').click();
    await expect
      .element(screen.getByTestId('layouts-create-second'))
      .toHaveAccessibleName('Band playlist (bottom)');
    await expect.element(screen.getByText(band)).toBeVisible();
  });

  it('counts as unsaved work once something is filled in, so the sign-in screen can say it went', async () => {
    const hold = vi.fn(() => noop);
    const work = {
      count: 0,
      heldNow: () => false,
      hold,
      guard: () => noop,
      askBeforeLeaving: () => false,
    };
    const screen = await openDialog(work);
    expect(hold).not.toHaveBeenCalled();
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    expect(hold).toHaveBeenCalledOnce();
  });

  it('asks for three playlists with two zones beside the main zone, and creates the three', async () => {
    const screen = await openDialog();
    await screen.getByText(BESIDE).click();
    await expect.element(screen.getByRole('radio', { name: BESIDE })).toBeChecked();
    await expect.element(screen.getByTestId('layouts-create-fourth')).not.toBeVisible();
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    await screen.getByTestId('layouts-create-main').selectOptions(ID(1));
    await screen.getByTestId('layouts-create-second').selectOptions(ID(2));

    // The third is asked for, and the fourth, which is not of this shape, is not.
    await screen.getByTestId('layouts-create-submit').click();
    await expect.element(screen.getByTestId('layouts-create-third')).toHaveFocus();
    await expect.element(screen.getByText('Choose a playlist for zone 3.')).toBeVisible();
    await expect
      .element(screen.getByTestId('layouts-create-fourth'))
      .not.toHaveAttribute('aria-invalid');
    expect(createLayout).not.toHaveBeenCalled();

    await screen.getByTestId('layouts-create-third').selectOptions(ID(3));
    await screen.getByTestId('layouts-create-submit').click();
    expect(createLayout).toHaveBeenCalledWith({
      name: 'Foyer',
      zones: [
        { playlistId: ID(1), x: 0, y: 0, width: 7000, height: 10_000 },
        { playlistId: ID(2), x: 7000, y: 0, width: 3000, height: 5000 },
        { playlistId: ID(3), x: 7000, y: 5000, width: 3000, height: 5000 },
      ],
    });
  });

  it.each(STARTING_SHAPES)('creates what it draws: $name', async ({ id, name, zones }) => {
    const screen = await openDialog();
    const option = screen.getByTestId(`layouts-create-shape-${id}`);
    await screen.getByText(name).click();
    await expect.element(option).toBeChecked();
    // A field for each zone, by its place, and no other.
    const fields = screen.getByRole('combobox');
    expect(fields.elements()).toHaveLength(zones.length);
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    for (const { label } of zones) {
      await screen.getByRole('combobox', { name: label, exact: true }).selectOptions(ID(1));
    }
    await screen.getByTestId('layouts-create-submit').click();
    expect(createLayout).toHaveBeenCalledOnce();

    const row = option.element().closest('label');
    const side = (rect: Element, attribute: string) => Number(rect.getAttribute(attribute));
    const drawn = [...(row?.querySelectorAll('rect') ?? [])].map((rect) => ({
      playlistId: ID(1),
      x: side(rect, 'x'),
      y: side(rect, 'y'),
      width: side(rect, 'width'),
      height: side(rect, 'height'),
    }));
    expect(createLayout.mock.calls[0]?.[0].zones).toEqual(drawn);
    const [main, ...others] = [...(row?.querySelectorAll('rect') ?? [])].map(
      (rect) => getComputedStyle(rect).fill,
    );
    expect(main).not.toBe('none');
    expect(new Set(others)).toEqual(new Set(['none']));
  });

  it('keeps the playlists chosen, and what is still missing, when the shape changes', async () => {
    const screen = await openDialog();
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    await screen.getByTestId('layouts-create-main').selectOptions(ID(2));
    await screen.getByTestId('layouts-create-submit').click();
    await expect.element(screen.getByText('Choose a playlist for the band.')).toBeVisible();

    await screen.getByText('Four quarters, two by two').click();
    await expect.element(screen.getByTestId('layouts-create-main')).toHaveValue(ID(2));
    // The second zone is still without one; the two new fields have not been checked yet.
    const second = screen.getByRole('combobox', { name: 'Zone 2 playlist (top right)' });
    await expect.element(second).toHaveAccessibleDescription('Choose a playlist for zone 2.');
    await expect
      .element(screen.getByTestId('layouts-create-third'))
      .not.toHaveAttribute('aria-invalid');
    await second.selectOptions(ID(3));
    await screen.getByTestId('layouts-create-third').selectOptions(ID(1));

    // A shape with fewer zones and back: nothing is lost, and only its own zones are sent.
    await screen.getByText('Two halves side by side').click();
    await screen.getByText('Four quarters, two by two').click();
    await expect.element(screen.getByTestId('layouts-create-third')).toHaveValue(ID(1));
    await screen.getByText('Two halves side by side').click();
    await screen.getByTestId('layouts-create-submit').click();
    expect(createLayout).toHaveBeenCalledWith({
      name: 'Foyer',
      zones: [
        { playlistId: ID(2), x: 0, y: 0, width: 5000, height: 10_000 },
        { playlistId: ID(3), x: 5000, y: 0, width: 5000, height: 10_000 },
      ],
    });
  });

  it('is chosen with the arrow keys, then Tab goes through its own fields only', async () => {
    const screen = await openDialog();
    await userEvent.tab();
    const band = screen.getByRole('radio', { name: BAND });
    await expect.element(band).toHaveFocus();
    // Backwards from the first is the last.
    await userEvent.type(band, '{ArrowUp}');
    const rows = screen.getByRole('radio', { name: 'Three equal rows Best on portrait' });
    await expect.element(rows).toBeChecked();
    for (const field of ['main', 'second', 'third']) {
      await userEvent.tab();
      await expect.element(screen.getByTestId(`layouts-create-${field}`)).toHaveFocus();
    }
    await userEvent.tab();
    await expect.element(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('shows which shape is chosen, and the drawings, in a contrast theme', async () => {
    await emulateForcedColors('active');
    try {
      const screen = await openDialog();
      const radio = screen.getByRole('radio', { name: BAND }).element();
      const dot = radio.nextElementSibling;
      const main = radio.closest('label')?.querySelector('rect');
      if (dot === null || main === null || main === undefined) throw new Error('a row expected');
      const { backgroundColor } = getComputedStyle(radio);
      expect(getComputedStyle(dot).opacity).toBe('1');
      expect(getComputedStyle(dot).backgroundColor).not.toBe(backgroundColor);
      expect(getComputedStyle(main).fill).not.toBe(backgroundColor);
    } finally {
      await emulateForcedColors(null);
    }
  });

  it('shows every message on a 1366 × 768 window when nothing is filled in', async () => {
    await page.viewport(1366, 768);
    const screen = await openDialog();
    await screen.getByText('Four quarters, two by two').click();
    await screen.getByTestId('layouts-create-submit').click();
    const last = screen.getByText('Choose a playlist for zone 4.');
    await expect.element(last).toBeInViewport({ ratio: 1 });
    const footer = screen.getByTestId('layouts-create-submit').element().getBoundingClientRect();
    expect(last.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(footer.top);
  });

  it.each([320, 390, 440, 620, 700, 800, 880, 1100])(
    'keeps every control where it is at %i px whatever the shape, its words uncut',
    async (width) => {
      await page.viewport(width, 900);
      const screen = await openDialog();
      // The dialog moves while it opens. (Its footer's rule is an animation of the scroll, not of time.)
      await expect
        .poll(() => document.getAnimations().some((each) => each.timeline === document.timeline))
        .toBe(false);
      const places = () =>
        [
          screen.getByTestId('layout-create-dialog').element(),
          ...screen.getByRole('radio').elements(),
          screen.getByTestId('layouts-create-main').element(),
          screen.getByTestId('layouts-create-submit').element(),
        ].map((each) => {
          const { top, height } = each.getBoundingClientRect();
          return [Math.round(top), Math.round(height)];
        });
      // Chosen without a press: a press scrolls to its target, which is no jump of the dialog's own.
      const choose = (id: string) => {
        const radio = screen.getByTestId(`layouts-create-shape-${id}`).element();
        if (radio instanceof HTMLElement) radio.click();
      };
      const chooseEach = async () => {
        const before = places();
        for (const { id, name } of STARTING_SHAPES) {
          choose(id);
          await expect.element(screen.getByTestId(`layouts-create-shape-${id}`)).toBeChecked();
          const words = screen.getByText(name).element();
          expect(words.scrollWidth, name).toBeLessThanOrEqual(words.clientWidth);
          expect(places(), name).toEqual(before);
        }
      };
      await chooseEach();
      // Nor with every message shown.
      choose('quarters');
      await screen.getByTestId('layouts-create-submit').click();
      await expect.element(screen.getByText('Choose a playlist for zone 4.')).toBeVisible();
      await chooseEach();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    },
  );
});

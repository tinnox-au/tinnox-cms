import type { DisplayDto, LayoutDto, LayoutInput, Role } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import {
  banded,
  display,
  LAYOUT,
  renderLayoutEditor,
  summary,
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

const FRAME = { width: window.innerWidth, height: window.innerHeight };
const PLAYLISTS = [summary(1), summary(2), summary(3)];

/** Screen 1 does not use the layout; screens 2 (full HD) and 3 (a 192 × 96 LED) do. */
const DISPLAYS = [
  display(1, 192, 96, null),
  display(2, 1920, 1080, LAYOUT.id),
  display(3, 192, 96, LAYOUT.id),
];

async function renderEditor(
  role: Role = 'editor',
  playlists = PLAYLISTS,
  displays: DisplayDto[] = [],
) {
  listDisplays.mockResolvedValue(displays);
  getLayout.mockResolvedValue(LAYOUT);
  return renderLayoutEditor({ role, playlists });
}

const STALE = new ApiRequestError({
  status: 409,
  code: 'stale',
  message: 'This layout was saved after the version this change was made on.',
  fromApi: true,
});

async function act(screen: Screen, zone: number, item: string) {
  await screen.getByTestId(`layout-zone-${String(zone)}-actions`).click();
  await screen.getByRole('menuitem', { name: item }).click();
}

describe('LayoutEditor: zone edges, zone actions and Undo (layout canvas editor plan, slice 1)', () => {
  it.each([
    {
      role: 'editor' as const,
      intro:
        'A zone is a part of the screen with its own playlist. To add one, open a zone’s actions menu (…) and split it.',
    },
    { role: 'viewer' as const, intro: 'A zone is a part of the screen with its own playlist.' },
  ])(
    'opens the Zones card with what a zone is, and keeps the other facts under the fields, for $role',
    async ({ role, intro }) => {
      const screen = await renderEditor(role);
      const top = screen.getByTestId('layout-zones-intro');
      await expect.element(top).toHaveTextContent(intro);
      expect(top.element().textContent).toBe(intro);
      const under = (later: Element, earlier: Element) =>
        (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      expect(under(screen.getByTestId('layout-zone-0').element(), top.element())).toBe(true);
      const band = screen.getByTestId('layout-band-percent').element();
      expect(under(screen.getByTestId('layout-main-fact').element(), band)).toBe(true);
      const sound = screen.getByTestId('layout-sound-fact');
      expect(under(sound.element(), band)).toBe(true);
      expect(sound.element().textContent).toMatch(
        /^On a screen with sound on, one zone .* is heard/,
      );
      expect(under(screen.getByTestId('layout-player-fact').element(), band)).toBe(true);
    },
  );

  it('moves the band as its Top edge is typed, leaves the preset at once and finds it again on leaving the field', async () => {
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    const drawn = screen.getByTestId('layout-preview-zone-1');
    const before = drawn.element().getAttribute('style') ?? '';
    await expect
      .element(screen.getByRole('group', { name: 'Band' }))
      .toHaveAttribute('data-testid', 'layout-zone-1');

    await userEvent.type(top, '{ArrowUp}');
    await expect.element(top).toHaveValue('86');
    await expect.element(drawn).not.toHaveAttribute('style', before);
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole('group', { name: 'Zone 2' }))
      .toHaveAttribute('data-testid', 'layout-zone-1');

    await userEvent.type(top, '{ArrowDown}');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await screen.getByTestId('layout-name').click();
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await expect
      .element(screen.getByRole('group', { name: 'Band' }))
      .toHaveAttribute('data-testid', 'layout-zone-1');
    await expect.element(drawn).toHaveAttribute('style', before);
  });

  it('finds the preset again after a change made with the Stepper’s own buttons, once focus leaves the Stepper', async () => {
    const screen = await renderEditor();
    await screen.getByRole('button', { name: 'Increase band top edge' }).click();
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await screen.getByRole('button', { name: 'Decrease zone 2 top edge' }).click();
    await expect.element(screen.getByTestId('layout-zone-1-top')).toHaveValue('85');
    await screen.getByTestId('layout-name').click();
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
  });

  it('finds the preset again at once when a Stepper button changes an edge without taking focus, as in Safari', async () => {
    const screen = await renderEditor();
    // A script click moves no focus, as a click on a button does not in Safari.
    const press = (name: string) => {
      const button = screen.getByRole('button', { name }).element();
      if (!(button instanceof HTMLButtonElement)) throw new Error(`${name} is not a button`);
      button.click();
    };
    press('Increase band top edge');
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    press('Decrease zone 2 top edge');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
  });

  it('notes when two or more zones play video, and not for one', async () => {
    const video = (n: number) => ({ ...summary(n), kinds: ['image' as const, 'video' as const] });
    const screen = await renderEditor('editor', [video(1), video(2), summary(3)]);
    await expect.element(screen.getByTestId('layout-video-zones')).toBeVisible();
    await screen.getByTestId('layout-zone-1-playlist').selectOptions('Playlist 3');
    await expect.element(screen.getByTestId('layout-video-zones')).not.toBeInTheDocument();
  });

  it('keeps the history across the person’s own save', async () => {
    replaceLayout.mockResolvedValueOnce(banded(8600, '2026-12-13T03:05:00.000Z'));
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    await userEvent.type(top, '{ArrowUp}');
    await screen.getByTestId('layout-save').click();
    await expect
      .element(screen.getByTestId('layout-save-state'))
      .toHaveAttribute('data-dirty', 'false');
    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('85');
  });

  it('empties the history when another version is loaded, also after a later save of the name', async () => {
    const theirs = banded(8000, '2026-12-13T03:05:00.000Z');
    replaceLayout.mockRejectedValueOnce(STALE).mockResolvedValueOnce({
      ...theirs,
      name: 'Foyer three',
      updatedAt: '2026-12-13T03:10:00.000Z',
    });
    const screen = await renderEditor();
    const undo = screen.getByTestId('layout-undo');
    await userEvent.type(screen.getByTestId('layout-zone-1-top'), '{ArrowUp}');
    await screen.getByTestId('layout-save').click();

    getLayout.mockResolvedValue(theirs);
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await expect.element(screen.getByTestId('layout-zone-1-top')).toHaveValue('80');
    await expect.element(undo).toHaveAttribute('aria-disabled', 'true');

    await screen.getByTestId('layout-name').fill('Foyer three');
    await screen.getByTestId('layout-save').click();
    await expect
      .element(screen.getByTestId('layout-save-state'))
      .toHaveAttribute('data-dirty', 'false');
    expect(replaceLayout).toHaveBeenCalledTimes(2);
    await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
  });

  it('empties the history when the version loaded is one a called-off reload already brought', async () => {
    const theirs = banded(8000, '2026-12-13T03:05:00.000Z');
    replaceLayout.mockRejectedValueOnce(STALE).mockRejectedValueOnce(STALE);
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    const undo = screen.getByTestId('layout-undo');
    const load = async () => {
      await screen.getByRole('button', { name: 'Load the current version' }).click();
      await screen.getByTestId('stale-reload-dialog-confirm').click();
    };
    await userEvent.type(top, '{ArrowUp}');
    await screen.getByTestId('layout-save').click();

    let answer: (layout: LayoutDto) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await load();
    // Typing calls the reload off, but the read still answers.
    await screen.getByTestId('layout-name').fill('Mine');
    answer(theirs);
    await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(top, '{ArrowUp}');
    await expect.element(undo).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('layout-save').click();

    getLayout.mockResolvedValue({ ...theirs });
    await load();
    await expect.element(top).toHaveValue('80');
    await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps the steps when the current version cannot be read, since the draft stays', async () => {
    replaceLayout.mockRejectedValueOnce(STALE);
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    await userEvent.type(top, '{ArrowUp}');
    await screen.getByTestId('layout-save').click();

    let refuse: (reason: Error) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    refuse(new Error('offline'));
    await expect.element(top).toHaveValue('86');
    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('85');
  });

  it('keeps the steps when typing calls the reload off and the read brings the version held', async () => {
    replaceLayout.mockRejectedValueOnce(STALE);
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    await userEvent.type(top, '{ArrowUp}');
    await screen.getByTestId('layout-save').click();

    let answer: (layout: LayoutDto) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await screen.getByTestId('layout-name').fill('Mine');
    answer({ ...LAYOUT });
    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-name')).toHaveValue('Mine');
  });

  it('keeps the draft and its messages when Save is pressed while the current version is on its way', async () => {
    replaceLayout.mockRejectedValueOnce(STALE);
    const screen = await renderEditor();
    const name = screen.getByTestId('layout-name');
    await name.fill('Mine');
    await screen.getByTestId('layout-save').click();
    await expect
      .element(screen.getByRole('button', { name: 'Load the current version' }))
      .toBeVisible();
    await name.clear();

    let answer: (layout: LayoutDto) => void = () => undefined;
    getLayout.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await screen.getByTestId('layout-save').click();
    await expect.element(screen.getByTestId('layout-error-summary')).toBeVisible();
    answer(banded(8000, '2026-12-13T03:05:00.000Z'));
    // The read has been taken once the page shows its version's time.
    await expect
      .poll(() => screen.container.querySelector('time[datetime="2026-12-13T03:05:00.000Z"]'))
      .not.toBeNull();
    await expect.element(name).toHaveValue('');
    await expect.element(screen.getByTestId('layout-error-summary')).toBeVisible();
  });

  it('gives a step to each press of a Band height button that takes no focus, as in Safari', async () => {
    const screen = await renderEditor();
    const band = screen.getByTestId('layout-band-percent');
    const press = () => {
      const button = screen.getByRole('button', { name: 'Increase band height' }).element();
      if (!(button instanceof HTMLButtonElement)) throw new Error('not a button');
      button.click();
    };
    press();
    await expect.element(band).toHaveValue('16');
    await screen.getByTestId('layout-description').fill('A note');
    press();
    await expect.element(band).toHaveValue('17');
    await screen.getByTestId('layout-undo').click();
    await expect.element(band).toHaveValue('16');
    await expect.element(screen.getByTestId('layout-undo')).not.toHaveAttribute('aria-disabled');
  });

  it('puts focus on Save when the notice of a failed save is dismissed', async () => {
    replaceLayout.mockRejectedValueOnce(
      new ApiRequestError({ status: 409, code: 'conflict', message: 'No.', fromApi: true }),
    );
    const screen = await renderEditor();
    await screen.getByTestId('layout-name').fill('Mine');
    await screen.getByTestId('layout-save').click();
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    await dismiss.click();
    await expect.element(dismiss).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-save')).toHaveFocus();
  });

  it('still draws the main zone while the second zone’s Left edge is empty', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-zone-1-left').clear();
    await expect.element(screen.getByTestId('layout-preview-zone-0')).toBeVisible();
    await expect.element(screen.getByTestId('layout-preview-zone-1')).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId('layout-preview'))
      .toHaveAttribute('data-canvas', '1920x1080');
  });

  it('splits, removes and makes a main zone from the actions menu, moving focus and saying so', async () => {
    const screen = await renderEditor();
    const announcer = screen.getByTestId('layout-editor-announcer');

    await act(screen, 0, 'Split into columns');
    await expect.element(screen.getByTestId('layout-zone-2-playlist')).toHaveFocus();
    await expect.element(screen.getByTestId('layout-zone-2-left')).toHaveValue('50');
    await expect
      .element(announcer)
      .toHaveTextContent(
        'Main zone is split into columns. Zone 3: left 50 %, right 100 %, top 0 %, bottom 85 %.',
      );

    // The right half covers the main zone's right side exactly, so it grows across it.
    await act(screen, 0, 'Remove zone');
    await expect
      .element(announcer)
      .toHaveTextContent('The main zone is removed; zone 2 is now the main zone.');
    await expect.element(screen.getByTestId('layout-zone-1-actions')).toHaveFocus();
    await expect.element(screen.getByTestId('layout-zone-1-left')).toHaveValue('0');
    await expect.element(screen.getByTestId('layout-zone-1-right')).toHaveValue('100');
    await expect.element(screen.getByTestId('layout-zone-2')).not.toBeInTheDocument();

    await act(screen, 1, 'Make main zone');
    await expect.element(announcer).toHaveTextContent('Zone 2 is now the main zone.');
    await expect.element(screen.getByTestId('layout-zone-0-actions')).toHaveFocus();
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
  });

  it('puts a zone’s actions button first in the zone’s group, and the group’s Tab order', async () => {
    const screen = await renderEditor();
    const group = screen.getByRole('group', { name: 'Main zone' }).element();
    const actions = screen.getByTestId('layout-zone-0-actions').element();
    expect(group.querySelector('button, input, select, a')).toBe(actions);
    await act(screen, 0, 'Split into columns');
    await screen.getByTestId('layout-zone-0-actions').click();
    // Reaching a zone's menu selects the zone, as reaching its fields does.
    await expect.element(screen.getByTestId('layout-zone-0-selected')).toBeVisible();
  });

  it('brings a removed zone and its playlist back with Undo, and removes it again with Redo', async () => {
    const screen = await renderEditor();
    const announcer = screen.getByTestId('layout-editor-announcer');
    await act(screen, 0, 'Split into columns');
    await screen.getByTestId('layout-zone-2-playlist').selectOptions('Playlist 3');
    await act(screen, 2, 'Remove zone');
    await expect.element(screen.getByTestId('layout-zone-2')).not.toBeInTheDocument();

    await screen.getByTestId('layout-undo').click();
    await expect.element(screen.getByTestId('layout-zone-2-playlist')).toHaveValue(ID(3));
    await expect.element(screen.getByTestId('layout-zone-2-left')).toHaveValue('50');
    await expect
      .element(announcer)
      .toHaveTextContent('Undone: Zone 3 removed. The band is now zone 2.');

    await screen.getByTestId('layout-redo').click();
    await expect.element(screen.getByTestId('layout-zone-2')).not.toBeInTheDocument();
    await expect
      .element(announcer)
      .toHaveTextContent('Redone: Zone 3 removed. Zone 2 is now the band.');
  });

  it('keeps a name typed after a zone edit when the zone edit is undone', async () => {
    const screen = await renderEditor();
    await userEvent.type(screen.getByTestId('layout-zone-1-top'), '{ArrowUp}');
    await screen.getByTestId('layout-name').fill('Foyer two');
    await screen.getByTestId('layout-undo').click();
    await expect.element(screen.getByTestId('layout-zone-1-top')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-name')).toHaveValue('Foyer two');
  });

  it('soft-disables Undo and Redo while a save is on its way', async () => {
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    const undo = screen.getByTestId('layout-undo');
    const redo = screen.getByTestId('layout-redo');
    // Two visits to the field are two steps, so after one Undo both buttons have a step.
    await userEvent.type(top, '{ArrowUp}');
    await screen.getByTestId('layout-name').click();
    await userEvent.type(top, '{ArrowUp}');
    await undo.click();
    await expect.element(undo).not.toHaveAttribute('aria-disabled');
    await expect.element(redo).not.toHaveAttribute('aria-disabled');

    await screen.getByTestId('layout-save').click();
    await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
    await expect.element(redo).toHaveAttribute('aria-disabled', 'true');
    expect(replaceLayout).toHaveBeenCalledOnce();
  });

  it('shows an overlap on Save at the edge that is in the way, links to it, and drops it when the other zone is moved clear', async () => {
    const screen = await renderEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    await screen.getByTestId('layout-zone-0-bottom').fill('90');
    await screen.getByTestId('layout-save').click();
    await expect.element(top).toHaveAttribute('aria-invalid', 'true');
    await expect.element(top).toHaveAccessibleDescription(/Overlaps the main zone\./);
    // Said once in the zone's card: not on its size line too.
    await expect
      .element(screen.getByTestId('layout-zone-1-size'))
      .not.toMatchTextContent(/Overlaps the main zone/);
    await expect
      .element(screen.getByTestId('layout-zone-1-left'))
      .not.toHaveAttribute('aria-invalid');

    await screen.getByRole('link', { name: 'Zone 2, top edge: Overlaps the main zone.' }).click();
    await expect.element(top).toHaveFocus();

    await screen.getByTestId('layout-zone-0-bottom').fill('85');
    await expect.element(top).not.toHaveAttribute('aria-invalid');
    await expect.element(screen.getByTestId('layout-error-summary')).not.toBeInTheDocument();
  });

  it('warns on both zones as soon as they overlap, with an icon and the other’s name', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-zone-1-name').fill('Opening hours');
    await screen.getByTestId('layout-zone-0-bottom').fill('90');
    for (const [zone, text] of [
      [0, 'Overlaps zone 2 · Opening hours.'],
      [1, 'Overlaps the main zone.'],
    ] as const) {
      const warning = screen.getByTestId(`layout-zone-${String(zone)}-size`).getByText(text);
      await expect.element(warning).toBeVisible();
      expect(warning.element().closest('p')?.querySelector('svg')).not.toBeNull();
    }
    await screen.getByTestId('layout-zone-0-bottom').fill('85');
    await expect.element(screen.getByText('Overlaps the main zone.')).not.toBeInTheDocument();
    await expect
      .element(screen.getByText('Overlaps zone 2 · Opening hours.'))
      .not.toBeInTheDocument();
  });

  it('gives a Viewer locked edge fields and no zone actions, Undo or Redo', async () => {
    const screen = await renderEditor('viewer');
    const steppers = screen.getByRole('spinbutton').all();
    // Four edges for each of the two zones, and the band height.
    expect(steppers).toHaveLength(9);
    for (const stepper of steppers) await expect.element(stepper).toBeDisabled();
    await expect.element(screen.getByTestId('layout-zone-0-actions')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-zone-1-actions')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-undo')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-redo')).not.toBeInTheDocument();
  });
});

describe('LayoutEditor: Fill (layout canvas editor plan, slice 3)', () => {
  it('fills the width in one step, says so, and one Undo puts both edges back', async () => {
    const screen = await renderEditor();
    const announcer = screen.getByTestId('layout-editor-announcer');
    const left = screen.getByTestId('layout-zone-1-left');
    const right = screen.getByTestId('layout-zone-1-right');
    await left.fill('20');
    await right.fill('60');

    await act(screen, 1, 'Fill width');
    await expect.element(left).toHaveValue('0');
    await expect.element(right).toHaveValue('100');
    await expect
      .element(announcer)
      .toHaveTextContent('Band: left 0 %, right 100 %, top 85 %, bottom 100 %.');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await expect.element(screen.getByTestId('layout-zone-1-actions')).toHaveFocus();

    await screen.getByTestId('layout-undo').click();
    await expect.element(left).toHaveValue('20');
    await expect.element(right).toHaveValue('60');
    await expect
      .element(announcer)
      .toHaveTextContent('Undone: Zone 2 width filled. The band is now zone 2.');
  });

  it('fills the height down to the band and says so', async () => {
    const screen = await renderEditor();
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    await bottom.fill('70');

    await act(screen, 0, 'Fill height');
    await expect.element(bottom).toHaveValue('85');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Main zone: left 0 %, right 100 %, top 0 %, bottom 85 %.');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await expect.element(screen.getByTestId('layout-zone-0-actions')).toHaveFocus();
  });

  it('keeps another zone’s playlist message, which a Fill does not make stale', async () => {
    const screen = await renderEditor();
    await act(screen, 0, 'Split into columns');
    await screen.getByTestId('layout-save').click();
    const playlist = screen.getByTestId('layout-zone-2-playlist');
    await expect.element(playlist).toHaveAttribute('aria-invalid', 'true');

    await screen.getByTestId('layout-zone-1-left').fill('20');
    await act(screen, 1, 'Fill width');
    await expect.element(screen.getByTestId('layout-zone-1-left')).toHaveValue('0');
    await expect.element(playlist).toHaveAttribute('aria-invalid', 'true');
  });

  it('drops the band height message when a Fill makes the zones the preset again', async () => {
    const screen = await renderEditor();
    const band = screen.getByTestId('layout-band-percent');
    await band.clear();
    await screen.getByTestId('layout-save').click();
    await expect.element(band).toHaveAttribute('aria-invalid', 'true');

    await screen.getByTestId('layout-zone-1-right').fill('50');
    await act(screen, 1, 'Fill width');
    await expect.element(band).toHaveValue('15');
    await expect.element(band).not.toHaveAttribute('aria-invalid');
    await expect.element(screen.getByTestId('layout-error-summary')).not.toBeInTheDocument();
  });

  it('disables Fill width and Fill height with a hint when there is no gap, and while an edge does not read', async () => {
    const screen = await renderEditor();
    const actions = screen.getByTestId('layout-zone-0-actions');
    await actions.click();
    for (const name of [
      'Fill width , No gap on either side',
      'Fill height , No gap above or below',
    ]) {
      await expect
        .element(screen.getByRole('menuitem', { name }))
        .toHaveAttribute('aria-disabled', 'true');
    }
    await actions.click();

    await screen.getByTestId('layout-zone-1-left').clear();
    await actions.click();
    for (const name of ['Fill width , Edges do not read', 'Fill height , Edges do not read']) {
      await expect
        .element(screen.getByRole('menuitem', { name }))
        .toHaveAttribute('aria-disabled', 'true');
    }
  });
});

describe('LayoutEditor: Swap from the actions menu (CMS-184)', () => {
  it('swaps two zones in one step, says where each is, keeps focus and selection, and goes back and forth', async () => {
    const screen = await renderEditor();
    const announcer = screen.getByTestId('layout-editor-announcer');
    const top = screen.getByTestId('layout-zone-1-top');
    const bottom = screen.getByTestId('layout-zone-1-bottom');

    await act(screen, 1, 'Swap with the main zone');
    await expect.element(top).toHaveValue('0');
    await expect.element(bottom).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-zone-0-top')).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-zone-0-bottom')).toHaveValue('100');
    // The places change, not what is in them.
    await expect.element(screen.getByTestId('layout-zone-0-playlist')).toHaveValue(ID(1));
    await expect.element(screen.getByTestId('layout-zone-1-playlist')).toHaveValue(ID(2));
    await expect
      .element(announcer)
      .toHaveTextContent(
        'Zone 2: left 0 %, right 100 %, top 0 %, bottom 85 %. Main zone: left 0 %, right 100 %, top 85 %, bottom 100 %. The band is now zone 2.',
      );
    await expect.element(screen.getByTestId('layout-band-percent')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-zone-1-actions')).toHaveFocus();
    await expect.element(screen.getByTestId('layout-zone-1-selected')).toBeVisible();

    await screen.getByTestId('layout-undo').click();
    await expect.element(top).toHaveValue('85');
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');
    await expect
      .element(announcer)
      .toHaveTextContent('Undone: Band swapped with the main zone. Zone 2 is now the band.');
    await expect
      .element(screen.getByTestId('layout-undo'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('layout-redo').click();
    await expect.element(top).toHaveValue('0');
  });

  it('offers every other zone, also to a zone that has room to move', async () => {
    const screen = await renderEditor();
    await act(screen, 0, 'Split into columns');
    await screen.getByTestId('layout-zone-1-right').fill('50');
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .toHaveAttribute('data-movable', 'true');
    await screen.getByTestId('layout-zone-1-actions').click();
    const swaps = screen.getByRole('menuitem', { name: /^Swap with/ });
    await expect.element(swaps.first()).toBeVisible();
    expect(swaps.elements().map((item) => item.textContent)).toEqual([
      'Swap with the main zone',
      'Swap with zone 3',
    ]);
  });

  it('keeps a playlist message at the zone it is about', async () => {
    const screen = await renderEditor();
    await act(screen, 0, 'Split into columns');
    await screen.getByTestId('layout-save').click();
    const playlist = screen.getByTestId('layout-zone-2-playlist');
    await expect.element(playlist).toHaveAttribute('aria-invalid', 'true');

    await act(screen, 2, 'Swap with zone 2');
    await expect.element(screen.getByTestId('layout-zone-2-top')).toHaveValue('85');
    await expect.element(playlist).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(screen.getByTestId('layout-zone-1-playlist'))
      .not.toHaveAttribute('aria-invalid', 'true');
  });

  it('is disabled with a hint while an edge does not read', async () => {
    const screen = await renderEditor();
    await screen.getByTestId('layout-zone-1-left').clear();
    await screen.getByTestId('layout-zone-0-actions').click();
    await expect
      .element(screen.getByRole('menuitem', { name: 'Swap with zone 2 , Edges do not read' }))
      .toHaveAttribute('aria-disabled', 'true');
  });
});

describe('LayoutEditor: the screens that use the layout (layout canvas editor plan, slice 4)', () => {
  const OTHER_SCREEN = 'layout-screens-warning';

  it('names a screen that uses the layout where a zone is under 16 px, and follows the edges', async () => {
    const screen = await renderEditor('editor', PLAYLISTS, DISPLAYS);
    const warning = screen.getByTestId(OTHER_SCREEN);
    await expect
      .element(warning.getByText('On Screen 3 · 192 × 96, the band is 192 × 14 px.'))
      .toBeVisible();
    await expect
      .element(
        warning.getByText(
          'A zone needs at least 16 px each way, so screens of this shape cannot show this layout. Make it larger.',
        ),
      )
      .toBeVisible();
    // Screen 1 is as small but does not use the layout.
    expect(warning.element().textContent).not.toContain('Screen 1');

    const top = screen.getByTestId('layout-zone-1-top');
    await userEvent.type(top, '{ArrowDown}');
    await expect
      .element(warning.getByText('On Screen 3 · 192 × 96, zone 2 is 192 × 15 px.'))
      .toBeVisible();
    await userEvent.type(top, '{ArrowDown}');
    await expect.element(screen.getByTestId(OTHER_SCREEN)).not.toBeInTheDocument();
  });

  it.each([
    { name: 'a screen that uses the layout', chosen: null, testId: OTHER_SCREEN },
    { name: 'the chosen shape', chosen: 'Screen 3 · 192 × 96', testId: 'layout-preview-warning' },
  ])(
    'moves no zone control when the warning for $name comes or goes',
    async ({ chosen, testId }) => {
      // Tall enough that nothing scrolls: what moves on screen is the layout itself.
      await page.viewport(FRAME.width, 4000);
      try {
        const screen = await renderEditor('editor', PLAYLISTS, DISPLAYS);
        if (chosen !== null) await screen.getByTestId('layout-preview-shape').selectOptions(chosen);
        const band = screen.getByTestId('layout-band-percent');
        const warning = screen.getByTestId(testId);
        const top = screen.getByTestId('layout-zone-1-top');
        await expect.element(warning).toBeVisible();
        const at = top.element().getBoundingClientRect().top;
        // 17 % of 96 px is 16 px: the warning goes, and comes back at 16 % (15 px).
        await userEvent.type(band, '{ArrowUp}{ArrowUp}');
        await expect.element(warning).not.toBeInTheDocument();
        expect(top.element().getBoundingClientRect().top).toBe(at);
        await userEvent.type(band, '{ArrowDown}');
        await expect.element(warning).toBeVisible();
        expect(top.element().getBoundingClientRect().top).toBe(at);
      } finally {
        await page.viewport(FRAME.width, FRAME.height);
      }
    },
  );

  it('says a zone is too small only once typing stops or the field is left, and takes it back at once', async () => {
    const screen = await renderEditor('editor', PLAYLISTS, DISPLAYS);
    await screen.getByRole('radio', { name: 'Pixels' }).click();
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    /** The size line, the chosen shape's warning and the one for the other screens, by zone. */
    const said = () => {
      const text = (testId: string) => screen.getByTestId(testId).query()?.textContent ?? '';
      return [
        text('layout-zone-0-size').includes('Too small on this shape.'),
        text('layout-preview-warning').includes('the main zone is'),
        text(OTHER_SCREEN).includes('the main zone is'),
      ];
    };
    const typed = async (px: string) => {
      await bottom.fill(px);
      expect(screen.getByTestId('layout-zone-0-size').element().textContent).toContain(
        `1920 × ${px} px`,
      );
    };
    const NOTHING = [false, false, false];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // On the way to 1000: each keystroke starts the wait again.
      // (A slow `fill` moves the fake clock on by itself, so neither wait is near the 700 ms.)
      await typed('1');
      vi.advanceTimersByTime(400);
      await typed('10');
      vi.advanceTimersByTime(400);
      expect(said()).toEqual(NOTHING);
      // What was too small before the typing stays said: the band on screen 3.
      expect(screen.getByTestId(OTHER_SCREEN).element().textContent).toContain('192 × 14 px');
      await typed('1000');
      vi.advanceTimersByTime(5000);
      expect(said()).toEqual(NOTHING);

      await typed('10');
      vi.advanceTimersByTime(700);
      await expect.poll(said).toEqual([true, true, true]);
      // Still too small: the words stay, with the new size. Then they go with no wait.
      await typed('9');
      expect(said()).toEqual([true, true, true]);
      await typed('900');
      expect(said()).toEqual(NOTHING);

      await typed('9');
      expect(said()).toEqual(NOTHING);
      const field = bottom.element();
      if (!(field instanceof HTMLElement)) throw new Error('the field takes focus');
      field.blur();
      await expect.poll(said).toEqual([true, true, true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens on the first screen that uses the layout, keeps a choice in Preview on, and names a chosen screen once', async () => {
    const screen = await renderEditor('editor', PLAYLISTS, DISPLAYS);
    const shape = screen.getByTestId('layout-preview-shape');
    await expect.element(shape).toHaveValue(ID(2));

    await shape.selectOptions('Screen 3 · 192 × 96');
    await expect.element(shape).toHaveValue(ID(3));
    await expect
      .element(screen.getByTestId('layout-preview-warning'))
      .toHaveTextContent(
        'On Screen 3 · 192 × 96, the band is 192 × 14 px. A zone needs at least 16 px each way, so screens of this shape cannot show this layout. Make it larger.',
      );
    // Screen 2 is large enough, and screen 3 is named by the chosen shape's warning only.
    await expect.element(screen.getByTestId(OTHER_SCREEN)).not.toBeInTheDocument();

    await shape.selectOptions('Landscape 1920 × 1080');
    await expect.element(shape).toHaveValue('landscape');
    await expect.element(screen.getByTestId(OTHER_SCREEN)).toBeVisible();
  });

  it('gives a Viewer the fact and no instruction', async () => {
    const screen = await renderEditor('viewer', PLAYLISTS, DISPLAYS);
    const warning = screen.getByTestId(OTHER_SCREEN);
    await expect
      .element(warning.getByText('On Screen 3 · 192 × 96, the band is 192 × 14 px.'))
      .toBeVisible();
    await expect
      .element(
        warning.getByText(
          'A zone needs at least 16 px each way, so screens of this shape cannot show this layout.',
          { exact: true },
        ),
      )
      .toBeVisible();
    expect(warning.element().textContent).not.toContain('Make it larger');
  });
});

describe('LayoutEditor: a zone whose playlist has no items', () => {
  const EMPTY = 'This playlist has no items, so this layout cannot be pushed.';

  it('says so in a status under the select once it is chosen, and takes it back with the choice', async () => {
    const screen = await renderEditor('editor', [
      summary(1),
      summary(2),
      summary(3, { itemCount: 0 }),
    ]);
    const select = screen.getByTestId('layout-zone-1-playlist');
    // In the page before the choice, so the words that arrive in it are announced.
    const status = screen.getByTestId('layout-zone-1-empty').element();
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');
    await select.selectOptions('Playlist 3');
    expect(screen.getByTestId('layout-zone-1-empty').element()).toBe(status);
    await expect.element(screen.getByTestId('layout-zone-1-empty')).toHaveTextContent(EMPTY);
    await expect.element(select).toHaveAccessibleDescription(new RegExp(EMPTY));
    expect(screen.getByTestId('layout-zone-0-empty').element().textContent).toBe('');
    await select.selectOptions('Playlist 2');
    await expect.poll(() => status.textContent).toBe('');
  });

  it('gives a Viewer the fact, and nothing for a playlist with items', async () => {
    const screen = await renderEditor('viewer', [summary(1), summary(2, { itemCount: 0 })]);
    await expect.element(screen.getByTestId('layout-zone-1-empty')).toHaveTextContent(EMPTY);
    await expect.element(screen.getByTestId('layout-zone-0-empty')).not.toBeInTheDocument();
  });
});

describe('LayoutEditor: zone names (layout canvas editor plan, question 7)', () => {
  it('shows a name after the zone’s number in the group and on the preview, and saves it', async () => {
    replaceLayout.mockResolvedValueOnce(LAYOUT);
    const screen = await renderEditor();
    await screen.getByTestId('layout-zone-1-name').fill('Ticker ');
    await expect
      .element(screen.getByRole('group', { name: 'Band · Ticker' }))
      .toHaveAttribute('data-testid', 'layout-zone-1');
    await expect
      .element(screen.getByTestId('layout-preview-zone-1'))
      .toMatchTextContent('Band · Ticker: Playlist 2');
    // Naming is no geometry edit: the preset and its field stay.
    await expect.element(screen.getByTestId('layout-band-percent')).toHaveValue('15');

    await screen.getByTestId('layout-save').click();
    expect(replaceLayout).toHaveBeenCalledOnce();
    const [, body] = replaceLayout.mock.lastCall as unknown as [LayoutDto, LayoutInput];
    expect(body.zones.map((zone) => zone.name)).toEqual([null, 'Ticker']);
  });

  it('takes one visit to the name back as one Undo step', async () => {
    const screen = await renderEditor();
    const name = screen.getByTestId('layout-zone-0-name');
    await userEvent.type(name, 'Menu');
    await screen.getByTestId('layout-zone-1-name').click();
    await userEvent.type(screen.getByTestId('layout-zone-1-name'), 'Ticker');
    await screen.getByTestId('layout-undo').click();
    await expect.element(screen.getByTestId('layout-zone-1-name')).toHaveValue('');
    await expect.element(name).toHaveValue('Menu');
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Undone: Band name changed.');
    await screen.getByTestId('layout-undo').click();
    await expect.element(name).toHaveValue('');
    await expect.element(screen.getByTestId('layout-undo')).toHaveAttribute('aria-disabled');
  });

  it('counts the name’s characters under the field, up to the most it takes', async () => {
    const screen = await renderEditor();
    const name = screen.getByTestId('layout-zone-0-name');
    await expect.element(name).toHaveAccessibleDescription('0 of 40 characters.');
    await userEvent.type(name, 'x'.repeat(41));
    await expect.element(name).toHaveValue('x'.repeat(40));
    await expect.element(name).toHaveAccessibleDescription('40 of 40 characters.');
  });

  it('gives a Viewer a name that was given, read-only, and no field for one that was not', async () => {
    const [main, band] = LAYOUT.zones;
    if (main === undefined || band === undefined) throw new Error('the fixture has two zones');
    listDisplays.mockResolvedValue([]);
    const screen = await renderLayoutEditor({
      role: 'viewer',
      initial: { ...LAYOUT, zones: [main, { ...band, name: 'Ticker' }] },
    });
    const name = screen.getByTestId('layout-zone-1-name');
    await expect.element(name).toHaveValue('Ticker');
    await expect.element(name).toHaveAttribute('readonly');
    await expect.element(name).not.toHaveAccessibleDescription();
    await expect.element(screen.getByTestId('layout-zone-0-name')).not.toBeInTheDocument();
  });
});

it('says aloud that the band became zone 2 and is the band again, by Undo too, and that a name is full', async () => {
  const screen = await renderEditor();
  const announcer = screen.getByTestId('layout-editor-announcer');
  const bottom = screen.getByTestId('layout-zone-0-bottom');
  await userEvent.type(bottom, '{ArrowDown}');
  await expect.element(announcer).toHaveTextContent('The band is now zone 2.');
  await userEvent.type(bottom, '{ArrowUp}');
  // The zones are the band preset again once the field is left.
  const name = screen.getByTestId('layout-zone-0-name');
  await name.click();
  await expect.element(announcer).toHaveTextContent('Zone 2 is now the band.');
  await userEvent.type(bottom, '{ArrowDown}');
  await screen.getByTestId('layout-undo').click();
  await expect
    .element(announcer)
    .toHaveTextContent('Undone: Main zone bottom edge changed. Zone 2 is now the band.');
  await name.fill('x'.repeat(39));
  await expect.element(announcer).toMatchTextContent('Undone');
  await userEvent.type(name, 'xy');
  await expect.element(announcer).toHaveTextContent('A zone name has at most 40 characters.');
});

it('leads on when the layout was deleted elsewhere, and keeps what was typed', async () => {
  replaceLayout.mockRejectedValue(
    new ApiRequestError({
      status: 404,
      code: 'not_found',
      message: 'The layout was not found.',
      fromApi: true,
    }),
  );
  const screen = await renderEditor();
  await screen.getByTestId('layout-zone-0-name').fill('Menu');
  await screen.getByTestId('layout-save').click();
  const notice = screen.getByRole('alert');
  await expect.element(notice).toMatchTextContent(/^This layout no longer exists/);
  await expect
    .element(notice.getByRole('link', { name: 'Go to all layouts' }))
    .toHaveAttribute('href', '/layouts');
  await expect.element(screen.getByTestId('layout-zone-0-name')).toHaveValue('Menu');
});

describe('LayoutEditor: zone edges in pixels (layout canvas editor plan, question 7)', () => {
  const inPixels = (screen: Screen) => screen.getByRole('radio', { name: 'Pixels' }).click();

  it('counts in the pixels of the shape in Preview on, and keeps the layout in per cent', async () => {
    const screen = await renderEditor('editor', PLAYLISTS, DISPLAYS);
    const top = screen.getByTestId('layout-zone-1-top');
    await inPixels(screen);
    await expect.element(top).toHaveValue('918');
    await expect
      .element(screen.getByRole('spinbutton', { name: 'Top (px)' }).first())
      .toBeVisible();
    // Choosing the unit changes nothing.
    await expect
      .element(screen.getByTestId('layout-save-state'))
      .toHaveAttribute('data-dirty', 'false');

    await top.fill('930');
    await expect.element(top).toHaveValue('930');
    await expect
      .element(screen.getByTestId('layout-zone-1-size'))
      .toHaveTextContent('100 × 13.89 % · 1920 × 150 px on Screen 2 · 1920 × 1080.');
    await userEvent.type(top, '{ArrowUp}');
    await expect.element(top).toHaveValue('931');
    // The numbers under the frame are in the unit of the fields.
    await screen.getByTestId('layout-preview-zone-1').click();
    await expect
      .element(screen.getByTestId('layout-preview-readout'))
      .toMatchTextContent('Left 0 pxRight 1920 pxTop 931 pxBottom 1080 px');

    // The same edge on the 192 × 96 LED screen, then in per cent.
    await screen.getByTestId('layout-preview-shape').selectOptions('Screen 3 · 192 × 96');
    await expect.element(top).toHaveValue('83');
    await screen.getByRole('radio', { name: 'Per cent' }).click();
    await expect.element(top).toHaveValue('86.2');
  });

  it('keeps what is typed while it does not read, and says so in pixels', async () => {
    const screen = await renderEditor();
    await inPixels(screen);
    const right = screen.getByTestId('layout-zone-0-right');
    await right.fill('12.5');
    await expect.element(right).toHaveValue('12.5');
    await screen.getByTestId('layout-save').click();
    await expect
      .element(right)
      .toHaveAccessibleDescription(/Enter a whole number from 0 to 1920\./);
    await screen
      .getByRole('link', { name: 'Main zone, right edge: Enter a whole number from 0 to 1920.' })
      .click();
    await expect.element(right).toHaveFocus();
    await right.fill('1920');
    await expect.element(right).not.toHaveAttribute('aria-invalid');
    expect(replaceLayout).not.toHaveBeenCalled();
  });

  it('shows a side over 10 000 px as typed, and the pixel it gives once the field is left', async () => {
    const screen = await renderEditor('editor', PLAYLISTS, [display(2, 16_384, 1080, LAYOUT.id)]);
    await inPixels(screen);
    const right = screen.getByTestId('layout-zone-0-right');
    await right.clear();
    await userEvent.type(right, '1234');
    await expect.element(right).toHaveValue('1234');
    await screen.getByTestId('layout-name').click();
    // 1234 of 16 384 px is 753.17 bp; 753 bp is 1233.7 px.
    await expect.element(right).toHaveValue('1234');
    await right.fill('5');
    await screen.getByTestId('layout-name').click();
    // 5 px is 3.05 bp; 3 bp is 4.9 px. 1 px is 0.61 bp; 1 bp is 1.6 px.
    await expect.element(right).toHaveValue('5');
    await right.fill('1');
    await expect.element(right).toHaveValue('1');
    await screen.getByTestId('layout-name').click();
    await expect.element(right).toHaveValue('2');
  });
});

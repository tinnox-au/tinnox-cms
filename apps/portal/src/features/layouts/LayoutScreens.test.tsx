import type { DisplayDto, LayoutDto, PushPlanRow } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { display, LAYOUT, renderLayoutEditor, T } from './layoutEditor.test-support.tsx';
import '../../styles/index.css';

/** The Screens fact of the editor's Details card: which screens use the layout, and what waits. */

const { listDisplays } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const FRAME = { width: window.innerWidth, height: window.innerHeight };
const on = (count: number): LayoutDto => ({ ...LAYOUT, assignedDisplayCount: count });
/** Screens 1 to `count`, each with the layout. */
const screens = (count: number) =>
  Array.from({ length: count }, (_, index) => display(index + 1, 1920, 1080, LAYOUT.id));

function row(n: number, state: 'changes' | 'up_to_date', layoutId = LAYOUT.id): PushPlanRow {
  return {
    display: { id: ID(n), name: `Screen ${String(n)}` },
    playlist: { id: ID(1), name: 'Playlist 1' },
    schedule: null,
    layout: { id: layoutId, name: 'Foyer band' },
    state,
    issues: [],
    lastPushedAt: T,
  };
}

afterEach(async () => {
  await page.viewport(FRAME.width, FRAME.height);
});

describe('LayoutEditor: the screens that use the layout', () => {
  it('names them as links, with "Changes waiting" where the push plan says so', async () => {
    listDisplays.mockResolvedValue([...screens(2), display(3, 1920, 1080, null)]);
    const screen = await renderLayoutEditor({
      initial: on(2),
      pushRows: [row(1, 'changes'), row(2, 'up_to_date'), row(3, 'changes', ID(7))],
    });
    const fact = screen.getByTestId('layout-fact-screens');
    await expect
      .element(fact.getByRole('link', { name: 'Screen 1' }))
      .toHaveAttribute('href', `/screens/${ID(1)}`);
    await expect.element(fact.getByRole('listitem').nth(0)).toMatchTextContent(/Changes waiting/);
    await expect.element(fact.getByRole('listitem').nth(1)).toHaveTextContent('Screen 2');
    expect(fact.getByRole('link').elements()).toHaveLength(2);
  });

  it('says nothing of a plan that still names the content the screen had before', async () => {
    listDisplays.mockResolvedValue(screens(1));
    const screen = await renderLayoutEditor({
      initial: on(1),
      pushRows: [row(1, 'changes', ID(7))],
    });
    const fact = screen.getByTestId('layout-fact-screens');
    await expect.element(fact.getByRole('link', { name: 'Screen 1' })).toBeVisible();
    await expect.element(fact).not.toMatchTextContent(/Changes waiting/);
  });

  it('names three of many, then how many more, with a link to the list', async () => {
    listDisplays.mockResolvedValue(screens(8));
    const screen = await renderLayoutEditor({ initial: on(8) });
    const fact = screen.getByTestId('layout-fact-screens');
    await expect
      .element(fact.getByRole('link', { name: '5 more in Screens' }))
      .toHaveAttribute('href', '/screens');
    expect(fact.getByRole('link').elements()).toHaveLength(4);
  });

  it('names no screen once a save says that fewer use the layout than were read', async () => {
    listDisplays.mockResolvedValue(screens(2));
    const screen = await renderLayoutEditor({ initial: on(1) });
    const fact = screen.getByTestId('layout-fact-screens');
    // The shape follows the screens, so they are read by now.
    await expect.element(screen.getByTestId('layout-preview-shape')).toHaveValue(ID(1));
    await expect.element(fact).toHaveTextContent('1 screen');
    expect(fact.getByRole('link').elements()).toHaveLength(0);
  });

  it('keeps the count when the screens cannot be read', async () => {
    listDisplays.mockRejectedValue(new Error('offline'));
    const screen = await renderLayoutEditor({ initial: on(2) });
    const fact = screen.getByTestId('layout-fact-screens');
    await expect.element(fact).toHaveTextContent('2 screens');
    expect(fact.getByRole('link').elements()).toHaveLength(0);
  });

  it.each([320, 1100])(
    'takes the same room at %i px before and after the screens are read',
    async (width) => {
      await page.viewport(width, 900);
      let answer: (displays: DisplayDto[]) => void = () => undefined;
      listDisplays.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const long = screens(8).map((each) => ({
        ...each,
        name: `${each.name} ${'long '.repeat(12)}`,
      }));
      const screen = await renderLayoutEditor({ initial: on(8), pushRows: [row(1, 'changes')] });
      const fact = screen.getByTestId('layout-fact-screens');
      await expect.element(fact).toHaveTextContent('8 screens');
      const before = fact.element().getBoundingClientRect().height;
      answer(long);
      await expect.element(fact.getByRole('link', { name: '5 more in Screens' })).toBeVisible();
      await expect.element(fact.getByText('Changes waiting')).toBeVisible();
      expect(fact.element().getBoundingClientRect().height).toBe(before);
    },
  );

  it.each([
    [
      0,
      1,
      'Used by 1 schedule. Its screens are not listed here; zone sizes on them are checked at the push.',
    ],
    [
      0,
      3,
      'Used by 3 schedules. Their screens are not listed here; zone sizes on them are checked at the push.',
    ],
    [
      1,
      1,
      'Also used by 1 schedule. Its screens are not listed here; zone sizes on them are checked at the push.',
    ],
    [
      1,
      2,
      'Also used by 2 schedules. Their screens are not listed here; zone sizes on them are checked at the push.',
    ],
  ])('says beside %i screen(s) that %i schedule(s) use the layout', async (used, count, text) => {
    listDisplays.mockResolvedValue(screens(used));
    const screen = await renderLayoutEditor({ initial: { ...on(used), scheduleCount: count } });
    await expect.element(screen.getByTestId('layout-schedule-note')).toHaveTextContent(text);
  });

  it('says nothing of schedules where none uses it', async () => {
    listDisplays.mockResolvedValue(screens(1));
    const screen = await renderLayoutEditor({ initial: on(1) });
    await expect.element(screen.getByRole('link', { name: 'Screen 1' })).toBeVisible();
    expect(screen.getByTestId('layout-schedule-note').query()).toBeNull();
  });

  it('with none, tells an editor where to assign it, and a Viewer only that there is none', async () => {
    listDisplays.mockResolvedValue([display(1, 1920, 1080, null)]);
    const editor = await renderLayoutEditor();
    const fact = editor.getByTestId('layout-fact-screens');
    await expect.element(fact).toMatchTextContent(/^Not assigned/);
    await expect
      .element(
        fact.getByRole('link', { name: 'Open a screen in Screens, then choose Assign layout' }),
      )
      .toHaveAttribute('href', '/screens');
    await editor.unmount();

    const viewer = await renderLayoutEditor({ role: 'viewer' });
    await expect
      .element(viewer.getByTestId('layout-fact-screens'))
      .toHaveTextContent('Not assigned');
  });
});

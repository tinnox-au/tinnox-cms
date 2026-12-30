/**
 * The delete dialog of a map while something on it is closed or will be (CMS-168 step 4; decision
 * Q8 of docs/wayfinding-kiosk-closures-design.md): it names every screen that was given the map
 * and counts the closures, which nobody can end after the deletion.
 */
import type { WayfindingClosureDto } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { LOCKED_LICENCE, sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { DeleteMapDialog } from './DeleteMapDialog.tsx';
import { wayfindingClosure, wayfindingMap } from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  listWayfindingClosures: vi.fn(),
  getWayfindingMapScreens: vi.fn(),
  deleteWayfindingMap: vi.fn(),
}));
vi.mock('../../api/index.ts', () => ({ api }));

const MAP = wayfindingMap(1, { name: 'Campus yard' });
const noop = () => undefined;
const page = (open: boolean, session = sessionFor('editor')) => (
  <AuthenticatedProvider session={session}>
    <ToastProvider>
      <DeleteMapDialog
        map={open ? MAP : null}
        onClose={noop}
        onDeleted={noop}
        onReread={noop}
        rowFocus="opener"
      />
    </ToastProvider>
  </AuthenticatedProvider>
);
const closed = (...items: WayfindingClosureDto[]) => {
  api.listWayfindingClosures.mockResolvedValue({ items, startRefs: [] });
};
const given = (...screens: string[]) => {
  api.getWayfindingMapScreens.mockResolvedValue({
    current: screens.length,
    older: 0,
    olderScreens: [],
    screens,
  });
};
type Screen = Awaited<ReturnType<typeof render>>;
const warning = (screen: Screen) => screen.getByTestId('wayfinding-delete-closures');
const confirm = (screen: Screen) => screen.getByTestId('wayfinding-delete-dialog-confirm');
const said = (screen: Screen) => screen.getByTestId('wayfinding-delete-read');

beforeEach(() => {
  api.deleteWayfindingMap.mockResolvedValue(undefined);
});
afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('deleting a map while something on it is closed', () => {
  it('names the screens that were given the map and counts what is closed and what is to come', async () => {
    closed(
      wayfindingClosure(1),
      wayfindingClosure(2),
      wayfindingClosure(3, { state: 'coming' }),
      wayfindingClosure(4, { state: 'ended' }),
    );
    given('Foyer', 'Level 2 lift');
    const screen = await render(page(true));
    await expect
      .element(warning(screen))
      .toMatchTextContent('These screens were given this map: Foyer, Level 2 lift.');
    await expect
      .element(warning(screen))
      .toMatchTextContent(
        '2 closures are in force and 1 is to come. A screen may go on leading people round what is closed now, or still send people there, and nobody can change that after the deletion. Give these screens other content.',
      );
    for (const read of [api.listWayfindingClosures, api.getWayfindingMapScreens]) {
      expect(read).toHaveBeenCalledWith(MAP.id, expect.anything());
    }
    // It stays allowed (Q8).
    await confirm(screen).click();
    expect(api.deleteWayfindingMap).toHaveBeenCalledWith(MAP.id);
  });

  it('says first what is closed, then names every screen, however many', async () => {
    closed(wayfindingClosure(1));
    const names = Array.from({ length: 40 }, (_, n) => `Screen ${n}`);
    given(...names);
    const screen = await render(page(true));
    await expect.element(warning(screen)).toBeVisible();
    const said = Array.from(warning(screen).element().querySelectorAll('p'), (p) => p.textContent);
    expect(said).toEqual([
      expect.stringMatching(/^1 closure is in force\. .* Give these screens other content\.$/),
      `These screens were given this map: ${names.join(', ')}.`,
    ]);
  });

  it('asks for no other content while the organisation is read-only, when none can be given', async () => {
    closed(wayfindingClosure(1));
    given('Foyer', 'Hall');
    const screen = await render(page(true, sessionFor('editor', { licence: LOCKED_LICENCE })));
    await expect
      .element(warning(screen))
      .toMatchTextContent(
        'This organisation is read-only, so these screens cannot be given other content until the licence is renewed.',
      );
    await expect.element(warning(screen)).not.toMatchTextContent('Give these screens');
    await expect.element(confirm(screen)).toBeEnabled();
  });

  it('names the screens of a map with nothing closed yet and something to come', async () => {
    closed(wayfindingClosure(1, { state: 'coming' }));
    given('Foyer');
    const screen = await render(page(true));
    await expect
      .element(warning(screen))
      .toMatchTextContent('This screen was given this map: Foyer.');
    await expect
      .element(warning(screen))
      .toMatchTextContent('1 closure is to come, and will not start once the map is deleted.');
  });

  it('says nothing of it when nothing is closed or to come, and asks for no screens', async () => {
    closed(wayfindingClosure(4, { state: 'ended' }));
    const screen = await render(page(true));
    await expect.element(confirm(screen)).toBeEnabled();
    await expect
      .element(said(screen))
      .toHaveTextContent('Everything this window shows has been read.');
    expect(warning(screen).query()).toBeNull();
    expect(api.getWayfindingMapScreens).not.toHaveBeenCalled();
  });

  it('says nothing of it when no screen was given the map', async () => {
    closed(wayfindingClosure(1));
    given();
    const screen = await render(page(true));
    await expect.element(confirm(screen)).toBeEnabled();
    expect(warning(screen).query()).toBeNull();
  });

  it('takes no confirmation before the closures and the screens are read', async () => {
    closed(wayfindingClosure(1));
    let answer: (value: unknown) => void = noop;
    api.getWayfindingMapScreens.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const screen = await render(page(true));
    await expect.element(screen.getByText('Reading what is closed on this map…')).toBeVisible();
    await expect.element(confirm(screen)).toHaveAttribute('aria-disabled', 'true');
    await confirm(screen).click({ force: true });
    expect(api.deleteWayfindingMap).not.toHaveBeenCalled();
    // Who only wants out does not wait.
    await expect
      .element(screen.getByRole('button', { name: 'Cancel' }))
      .not.toHaveAttribute('aria-disabled');
    // One short line for a screen reader once it is read; the names and the warning are too long.
    await expect.element(said(screen)).toHaveTextContent('');
    answer({ current: 1, older: 0, olderScreens: [], screens: ['Foyer'] });
    await expect
      .element(warning(screen))
      .toMatchTextContent('This screen was given this map: Foyer.');
    await expect.element(confirm(screen)).toBeEnabled();
    await expect
      .element(said(screen))
      .toHaveTextContent(
        'Everything this window shows has been read. It has a warning about closures on this map.',
      );
    expect(screen.getByRole('status').elements()).toEqual([said(screen).element()]);
  });

  it('says that it does not know when either could not be read, and still deletes', async () => {
    const UNREAD = 'What is closed on this map, or which screens were given it, could not be read.';
    api.listWayfindingClosures.mockRejectedValue(new Error('offline'));
    const screen = await render(page(true));
    await expect.element(warning(screen)).toMatchTextContent(UNREAD);
    await expect
      .element(said(screen))
      .toHaveTextContent('Not everything this window shows could be read.');
    await screen.unmount();
    closed(wayfindingClosure(1));
    api.getWayfindingMapScreens.mockRejectedValue(new Error('offline'));
    const again = await render(page(true));
    await expect.element(warning(again)).toMatchTextContent(UNREAD);
    await confirm(again).click();
    expect(api.deleteWayfindingMap).toHaveBeenCalledWith(MAP.id);
  });

  it('reads again at each opening', async () => {
    closed(wayfindingClosure(1));
    given('Foyer');
    const screen = await render(page(true));
    await expect.element(warning(screen)).toMatchTextContent('Foyer');
    await screen.rerender(page(false));
    let answer: (value: unknown) => void = noop;
    api.getWayfindingMapScreens.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await screen.rerender(page(true));
    // The answer of the opening before is not shown for this one.
    await expect.element(confirm(screen)).toHaveAttribute('aria-disabled', 'true');
    expect(warning(screen).query()).toBeNull();
    answer({ current: 1, older: 0, olderScreens: [], screens: ['Hall'] });
    await expect.element(warning(screen)).toMatchTextContent('Hall');
    await expect.element(warning(screen)).not.toMatchTextContent('Foyer');
  });
});

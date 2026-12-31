import type { ScheduleDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { api } from '../../api/index.ts';
import { heldReads } from '../../hooks/heldReads.test-support.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { MAX_SCHEDULE_EVENTS } from '../../lib/schedules.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { summary, T } from '../layouts/layoutEditor.test-support.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { ScheduleEditor } from './ScheduleEditor.tsx';
import '../../styles/index.css';

vi.mock('../../api/index.ts', () => ({ api: { replaceSchedule: vi.fn() } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

type Event = ScheduleDto['events'][number];
const FOYER: Event = {
  playlist: { id: ID(1), name: 'Old name' },
  layout: null,
  days: [true, true, true, true, true, true, true],
  start: '09:00',
  end: '17:00',
  startDate: null,
  endDate: null,
};
const LIBRARY: Event = { ...FOYER, playlist: { id: ID(2), name: 'Library events' } };
const MENU: Event = { ...FOYER, playlist: null, layout: { id: ID(3), name: 'Menu and ticker' } };

async function open(...events: Event[]) {
  // The foyer playlist has been renamed and the library playlist is outside the capped list.
  const playlists = [summary(1, { name: 'Foyer loop' })];
  const initial: ScheduleDto = {
    id: ID(9),
    name: 'Opening hours',
    description: null,
    defaultPlaylist: { id: ID(1), name: 'Foyer loop' },
    events,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
  };
  const router = createMemoryRouter([
    { path: '/', element: <ScheduleEditor initial={initial} playlists={playlists} /> },
  ]);
  const screen = await render(
    <WithSession role="editor">
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  const control = (index: number, action: string) =>
    screen.getByTestId(`schedule-event-${String(index)}-${action}`);
  return {
    screen,
    initial,
    control,
    add: screen.getByTestId('schedule-add-event'),
    region: screen.getByTestId('schedule-editor-announcer'),
  };
}

it('announces each move from the old number and keeps focus on the moved button', async () => {
  const { screen, control, region } = await open(FOYER, FOYER, LIBRARY);
  const name = screen.getByTestId('schedule-name').element();
  const live = region.element();
  expect(live.getAttribute('aria-live')).toBe('polite');
  expect(live.classList.contains('tx-visually-hidden')).toBe(true);
  expect(live.textContent).toBe('');

  // A native click leaves focus on Name until the editor moves it.
  name.focus();
  (control(2, 'up').element() as HTMLButtonElement).click();
  await expect.element(control(1, 'up')).toHaveFocus();
  expect(live.textContent).toBe('Moved event 3, Library events, to position 2 of 3.');
  await control(1, 'up').click();
  expect(live.textContent).toBe('Moved event 2, Library events, to position 1 of 3.');
  await expect.element(control(0, 'up')).toHaveFocus();
  const first = live.firstElementChild;
  await control(0, 'up').click({ force: true });
  expect(live.firstElementChild).toBe(first);
  expect(live.textContent).toBe('Moved event 2, Library events, to position 1 of 3.');

  name.focus();
  (control(0, 'down').element() as HTMLButtonElement).click();
  await expect.element(control(1, 'down')).toHaveFocus();
  expect(live.textContent).toBe('Moved event 1, Library events, to position 2 of 3.');
  await control(1, 'down').click();
  expect(live.textContent).toBe('Moved event 2, Library events, to position 3 of 3.');
  await expect.element(control(2, 'down')).toHaveFocus();
  const last = live.firstElementChild;
  await control(2, 'down').click({ force: true });
  expect(live.firstElementChild).toBe(last);
  expect(live.textContent).toBe('Moved event 2, Library events, to position 3 of 3.');

  await control(2, 'remove').click();
  expect(live.textContent).toBe('Removed event 3, Library events.');
  await expect.element(control(1, 'remove')).toHaveFocus();
});

it('inserts a new message for identical removals at the same position', async () => {
  const { control, region } = await open(FOYER, LIBRARY, LIBRARY);
  const live = region.element();
  await control(1, 'remove').click();
  expect(live.textContent).toBe('Removed event 2, Library events.');
  await expect.element(control(1, 'remove')).toHaveFocus();
  const previous = live.firstElementChild;
  await control(1, 'remove').click();
  expect(live.textContent).toBe('Removed event 2, Library events.');
  expect(live.firstElementChild).not.toBe(previous);
  await expect.element(control(0, 'remove')).toHaveFocus();
});

it('keeps the region mounted through an empty list and omits an unchosen name', async () => {
  const { control, add, region } = await open();
  const live = region.element();
  expect(live.textContent).toBe('');
  await add.click();
  expect(live.textContent).toBe('Added event 1.');
  await expect.element(control(0, 'playlist')).toHaveFocus();
  await add.click();
  expect(live.textContent).toBe('Added event 2.');
  await control(1, 'up').click();
  expect(live.textContent).toBe('Moved event 2 to position 1 of 2.');
  await control(0, 'remove').click();
  expect(live.textContent).toBe('Removed event 1.');
  await control(0, 'remove').click();
  expect(live.textContent).toBe('Removed event 1.');
  await expect.element(add).toHaveFocus();
  expect(region.element()).toBe(live);
});

it('announces the last addition but stays silent once full', async () => {
  const { add, region, control } = await open(
    ...Array.from({ length: MAX_SCHEDULE_EVENTS - 1 }, () => FOYER),
  );
  await add.click();
  const live = region.element();
  expect(live.textContent).toBe(`Added event ${String(MAX_SCHEDULE_EVENTS)}.`);
  const previous = live.firstElementChild;
  await add.click({ force: true });
  expect(live.firstElementChild).toBe(previous);
  expect(live.textContent).toBe(`Added event ${String(MAX_SCHEDULE_EVENTS)}.`);
  expect(control(MAX_SCHEDULE_EVENTS, 'playlist').query()).toBeNull();
});

it('leaves the events and the region alone while a save is pending', async () => {
  const held = heldReads<ScheduleDto>();
  vi.mocked(api.replaceSchedule).mockImplementationOnce(held.read);
  const { screen, control, add, region, initial } = await open(FOYER, LIBRARY);
  await screen.getByTestId('schedule-name').fill('Summer');
  await screen.getByTestId('schedule-save').click();
  const form = screen.getByTestId('schedule-editor');
  await expect.element(form).toHaveAttribute('aria-busy', 'true');
  const live = region.element();
  const before = live.firstElementChild;
  for (const action of [control(1, 'up'), add, control(0, 'remove')]) {
    await action.click({ force: true });
    expect(live.textContent).toBe('');
    expect(live.firstElementChild).toBe(before);
    await expect.element(control(0, 'playlist')).toHaveValue(ID(1));
    await expect.element(control(1, 'playlist')).toHaveValue(ID(2));
    expect(control(2, 'playlist').query()).toBeNull();
  }
  held.all()[0]!.answer({ ...initial, name: 'Summer' });
  await expect.element(form).not.toHaveAttribute('aria-busy');
});

it('names the active layout and ignores a playlist retained behind an empty layout picker', async () => {
  const { control, region } = await open(FOYER, MENU);
  await control(1, 'up').click();
  expect(region.element().textContent).toBe('Moved event 2, Menu and ticker, to position 1 of 2.');
  await control(1, 'shows-layout').click();
  await control(1, 'remove').click();
  expect(region.element().textContent).toBe('Removed event 2.');
  await control(0, 'remove').click();
  expect(region.element().textContent).toBe('Removed event 1, Menu and ticker.');
});

it('distinguishes playlist links by the current name or the saved name outside the list', async () => {
  const { control } = await open(FOYER, LIBRARY);
  await expect
    .element(control(0, 'open'))
    .toHaveAccessibleName('Open playlist Foyer loop, in a new tab');
  await expect
    .element(control(1, 'open'))
    .toHaveAccessibleName('Open playlist Library events, in a new tab');
});

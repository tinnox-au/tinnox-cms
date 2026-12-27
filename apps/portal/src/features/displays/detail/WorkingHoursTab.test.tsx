import type { DisplayDto, WorkingHours } from '@tinnox/contracts';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import type { Endpoints } from '../../../api/endpoints.ts';
import { sameValue } from '../../../lib/patchOf.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { WithScreenDrafts } from './screenDrafts.test-support.tsx';
import { WorkingHoursTab } from './WorkingHoursTab.tsx';

const { patchWorkingHours } = vi.hoisted(() => ({
  patchWorkingHours: vi.fn<Endpoints['patchWorkingHours']>(),
}));
// Nothing here may reach the API: the tab saves through it.
vi.mock('../../../api/index.ts', () => ({ api: { patchWorkingHours } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';
const DAY = { start: '09:00', end: '17:00' };
const WEEK: WorkingHours = [DAY, DAY, DAY, DAY, DAY, null, null];
/** What a colleague saved after this tab was opened: Monday closed. */
const NO_MONDAY: WorkingHours = [null, DAY, DAY, DAY, DAY, null, null];

const DISPLAY: DisplayDto = {
  id: ID(10),
  siteId: ID(900),
  name: 'Lobby screen',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: WEEK,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const TITLE = 'These working hours were saved after the version you are editing';
const DETAIL =
  'They were saved by someone else, from another tab or window, or by an earlier save of yours whose answer was lost. Your changes are still here, but they were not saved, and every save is refused until you load the current version. Loading it discards your unsaved changes, so note anything you want to keep first.';

/**
 * The tab as it was opened on WEEK, after a colleague saved `stored`. The API's store answers as
 * PATCH /api/displays/:id does: 409 `stale` while other hours are stored than those named.
 */
async function openedBefore(stored: WorkingHours) {
  const server: { hours: WorkingHours | null } = { hours: stored };
  patchWorkingHours.mockImplementation((from, patch) => {
    if (!sameValue(from.workingHours, server.hours)) {
      return Promise.reject(
        new ApiRequestError({
          status: 409,
          code: 'stale',
          message: 'These working hours were saved after the version this change was made on.',
          fromApi: true,
        }),
      );
    }
    server.hours = patch.workingHours ?? null;
    return Promise.resolve({ ...DISPLAY, workingHours: server.hours });
  });
  function Page() {
    const [display, setDisplay] = useState(DISPLAY);
    const reread = () => {
      setDisplay({ ...DISPLAY, workingHours: server.hours });
    };
    return (
      <WithScreenDrafts display={display} readOnly={false} onChanged={setDisplay} onReread={reread}>
        {(drafts) => (
          <>
            <button type="button" onClick={reread}>
              Another form reads the screen
            </button>
            <WorkingHoursTab site={null} form={drafts.workingHours} />
          </>
        )}
      </WithScreenDrafts>
    );
  }
  const screen = await render(
    <WithSession role="editor">
      <ToastProvider>
        <PushContext value={PUSH}>
          <Page />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  const day = (name: string) => screen.getByRole('checkbox', { name, exact: true });
  const save = () => screen.getByTestId('screen-detail-working-hours-save').click();
  return { screen, server, day, save };
}

describe('WorkingHoursTab: two people change the hours of one screen (D24)', () => {
  it('says the hours were saved since, keeps the changes, and loads the current hours once confirmed', async () => {
    const { screen, server, day, save } = await openedBefore(NO_MONDAY);
    await day('Saturday').click();
    await save();

    await expect.element(screen.getByText(TITLE)).toBeVisible();
    // In one paragraph with the error code.
    expect(screen.getByTestId('screen-detail-working-hours').element().textContent).toContain(
      DETAIL,
    );
    expect(server.hours).toEqual(NO_MONDAY);
    await expect.element(day('Saturday')).toBeChecked();
    await expect.element(day('Monday')).toBeChecked();

    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await expect.element(screen.getByText(TITLE)).not.toBeInTheDocument();
    await expect.element(day('Monday')).not.toBeChecked();
    await expect.element(day('Saturday')).not.toBeChecked();

    // Made again on the current hours, the change goes through and keeps the colleague's.
    await day('Saturday').click();
    await save();
    await expect.element(screen.getByText('Working hours saved')).toBeVisible();
    expect(server.hours).toEqual([null, DAY, DAY, DAY, DAY, DAY, null]);
  });

  it('is refused also when the page has read the colleague’s hours under the unsaved changes', async () => {
    const { screen, server, day, save } = await openedBefore(NO_MONDAY);
    await day('Saturday').click();
    await screen.getByRole('button', { name: 'Another form reads the screen' }).click();
    await save();

    await expect.element(screen.getByText(TITLE)).toBeVisible();
    expect(server.hours).toEqual(NO_MONDAY);
  });

  it('loads the current hours when the changes are discarded after the refusal (FE-4)', async () => {
    const { screen, day, save } = await openedBefore(NO_MONDAY);
    await day('Saturday').click();
    await save();
    await expect.element(screen.getByText(TITLE)).toBeVisible();

    await screen.getByRole('button', { name: 'Discard changes' }).click();
    await expect.element(screen.getByText(TITLE)).not.toBeInTheDocument();
    await expect.element(day('Monday')).not.toBeChecked();
    await expect.element(day('Saturday')).not.toBeChecked();
  });
});

/**
 * The closures card of a map's page (step 5.2 of docs/wayfinding-plan.md): the list by role, what a
 * member is told before a closure is saved, the confirmation of one that cuts places off, the
 * times in the site's zone, and "End now". The words and the times themselves are tested in
 * lib/wayfindingClosures.test.ts.
 */
import type { Role, SiteDto, WayfindingMapDto } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { MapClosures } from './MapClosures.tsx';
import {
  inventedHall,
  inventedMap,
  wayfindingClosure,
  wayfindingMap,
  WID,
} from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  listWayfindingClosures: vi.fn(),
  createWayfindingClosure: vi.fn(),
  clearWayfindingClosure: vi.fn(),
  getWayfindingVersionDocument: vi.fn(),
}));
vi.mock('../../api/index.ts', () => ({ api }));

const VERSION = WID(201);
const MAP = wayfindingMap(1, { publishedVersionId: VERSION, siteId: WID(9) });
const SITES: LoadState<readonly SiteDto[]> = {
  status: 'ready',
  data: [{ id: WID(9), name: 'Harbour', timezone: 'Australia/Sydney' }],
  refreshError: null,
  fetchedAt: 0,
};
const onReread = vi.fn();

const show = (role: Role = 'editor', on = true, map: WayfindingMapDto = MAP) =>
  render(
    <AuthenticatedProvider
      session={sessionFor(role, { features: { webPages: false, wayfinding: on, directory: true } })}
    >
      <ToastProvider>
        <main>
          <MapClosures map={map} sites={SITES} onReread={onReread} />
        </main>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
type Screen = Awaited<ReturnType<typeof show>>;

beforeEach(() => {
  api.listWayfindingClosures.mockResolvedValue({ items: [], startRefs: [] });
  api.getWayfindingVersionDocument.mockResolvedValue(inventedHall());
});
afterEach(async () => {
  // First: a card still on the page reads its list again after a save, from a mock with no answer.
  await cleanup();
  vi.resetAllMocks();
});

const submit = (screen: Screen) => screen.getByTestId('wayfinding-closure-submit');

/** Opens the dialog and fills it in: the item, a reason, and an end on a summer morning. */
async function fill(screen: Screen, item: string): Promise<void> {
  await screen.getByTestId('wayfinding-close-something').click();
  await screen.getByTestId(`wayfinding-closure-item-${item}`).click();
  await screen.getByTestId('wayfinding-closure-reason').selectOptions('works');
  await screen.getByTestId('wayfinding-closure-until').fill('2099-01-10T09:00');
}

describe('the list', () => {
  it('names what is closed to an Editor, in the site’s time, and offers the end of each', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1, { endsAt: '2099-01-09T22:00:00.000Z' }),
        wayfindingClosure(2, { state: 'coming', connectorRefs: [], pathRefs: ['gone'] }),
        wayfindingClosure(3, { state: 'ended', clearedAt: '2026-12-19T03:00:00.000Z' }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const row = (n: number) => screen.getByTestId(`wayfinding-closure-${WID(400 + n)}`);
    await expect.element(row(1)).toMatchTextContent('North lift (lift, Ground and Level 1)');
    await expect.element(row(1)).toMatchTextContent('10 Jan 2099');
    await expect.element(row(1)).toMatchTextContent('AEDT');
    await expect.element(row(1)).toMatchTextContent('Closed now');
    await expect.element(row(2)).toMatchTextContent('1 no longer on the published map');
    await expect.element(row(2).getByRole('button')).toMatchTextContent('Call off');
    await expect.element(row(3)).toMatchTextContent('Ended by hand');
    expect(row(3).getByRole('button').query()).toBeNull();
  });

  it('gives a Viewer the counts, reads no document and offers nothing', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const screen = await show('viewer');
    await expect.element(screen.getByText('1 lift, stairs or door')).toBeVisible();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
    expect(screen.getByRole('button').query()).toBeNull();
  });

  it('says that screens and kiosks do not know about closures', async () => {
    const screen = await show('viewer');
    await expect
      .element(screen.getByTestId('wayfinding-closures-note'))
      .toMatchTextContent('Screens and kiosks do not know about closures');
  });

  it('offers no new closure while wayfinding is off or nothing is published, but still the end', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const off = await show('editor', false);
    await expect.element(off.getByTestId('wayfinding-closure-end')).toBeVisible();
    expect(off.getByTestId('wayfinding-close-something').query()).toBeNull();
    await off.unmount();
    const bare = await show('editor', true, { ...MAP, publishedVersionId: null });
    await expect.element(bare.getByTestId('wayfinding-closure-end')).toBeVisible();
    expect(bare.getByTestId('wayfinding-close-something').query()).toBeNull();
  });
});

describe('closing something', () => {
  it('says what is cut off before it saves, and saves only once that is confirmed', async () => {
    api.createWayfindingClosure.mockResolvedValue(wayfindingClosure(5));
    const screen = await show();
    await fill(screen, 'connector:lift');
    await submit(screen).click();
    const effect = screen.getByTestId('wayfinding-closure-effect');
    await expect.element(effect).toMatchTextContent('Step-free: 1 of 2 places can no longer');
    await expect.element(effect).toMatchTextContent('Library');
    await expect.element(effect).toMatchTextContent('Closed from now until 10 Jan 2099');
    await expect.element(effect).toMatchTextContent('Screens and kiosks do not know');
    await expect.element(effect.getByRole('heading')).toHaveFocus();
    await submit(screen).click();
    await expect.element(screen.getByText('Tick this to close anyway.')).toBeVisible();
    expect(api.createWayfindingClosure).not.toHaveBeenCalled();
    await screen.getByTestId('wayfinding-closure-confirm').click();
    await submit(screen).click();
    await expect
      .poll(() => api.createWayfindingClosure.mock.calls)
      .toEqual([
        [
          MAP.id,
          {
            versionId: VERSION,
            pathRefs: [],
            connectorRefs: ['lift'],
            reason: 'works',
            startsAt: null,
            // 9:00 in Sydney's summer time.
            endsAt: '2099-01-09T22:00:00.000Z',
            confirmsCutOff: true,
          },
        ],
      ]);
  });

  it('asks for no confirmation when every place can still be reached', async () => {
    api.createWayfindingClosure.mockResolvedValue(wayfindingClosure(5));
    const screen = await show();
    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect.element(screen.getByText('Every place can still be reached')).toBeVisible();
    expect(screen.getByTestId('wayfinding-closure-confirm').query()).toBeNull();
    await submit(screen).click();
    await expect.poll(() => api.createWayfindingClosure.mock.calls.length).toBe(1);
    expect(api.createWayfindingClosure.mock.calls[0]?.[1]).toMatchObject({ confirmsCutOff: false });
  });

  it('counts what the server holds as closed when the member asks, not when the page was opened', async () => {
    const screen = await show();
    await fill(screen, 'connector:stairs');
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    await submit(screen).click();
    await expect
      .element(screen.getByTestId('wayfinding-closure-effect'))
      .toMatchTextContent('On foot: 1 of 2 places can no longer be reached: Library.');
  });

  it('forgets what it worked out, and the tick, when anything is changed', async () => {
    const screen = await show();
    await fill(screen, 'connector:lift');
    await submit(screen).click();
    await screen.getByTestId('wayfinding-closure-confirm').click();
    await screen.getByTestId('wayfinding-closure-item-path:west').click();
    expect(screen.getByTestId('wayfinding-closure-effect').query()).toBeNull();
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
    await submit(screen).click();
    await expect.element(screen.getByTestId('wayfinding-closure-confirm')).not.toBeChecked();
  });

  it('names each field that is missing and asks nothing of the server', async () => {
    const screen = await show();
    await screen.getByTestId('wayfinding-close-something').click();
    await expect.element(screen.getByTestId('wayfinding-closure-picture')).toBeInTheDocument();
    const asked = api.listWayfindingClosures.mock.calls.length;
    await submit(screen).click();
    await expect
      .element(screen.getByText('Choose at least one path, lift, stairs or door.'))
      .toBeVisible();
    await expect.element(screen.getByText('Choose a reason.')).toBeVisible();
    // The first one is what is read and shown next: the dialog is taller than the window.
    await expect
      .element(screen.getByText('Choose at least one path, lift, stairs or door.'))
      .toHaveFocus();
    await expect.element(screen.getByText('Choose when it opens again.')).toBeVisible();
    expect(api.listWayfindingClosures.mock.calls.length).toBe(asked);
    await screen.getByTestId('wayfinding-closure-item-connector:lift').click();
    await submit(screen).click();
    await expect.element(screen.getByTestId('wayfinding-closure-reason')).toHaveFocus();
  });

  it('chooses on the picture what the list chooses, of the level shown', async () => {
    const screen = await show();
    await screen.getByTestId('wayfinding-close-something').click();
    const picture = screen.getByTestId('wayfinding-closure-picture');
    await expect.element(picture).toBeInTheDocument();
    const lines = () => picture.element().querySelectorAll('.tx-wf-closure-picture__reach');
    expect(lines()).toHaveLength(2);
    // The pointer is told what it is over.
    expect(lines()[0]?.parentElement?.querySelector('title')?.textContent).toBe(
      'Path near Main entrance (Ground)',
    );
    lines()[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.element(screen.getByTestId('wayfinding-closure-item-path:west')).toBeChecked();
    await screen.getByTestId('wayfinding-closure-level').selectOptions('1');
    expect(lines()).toHaveLength(1);
    expect(screen.getByTestId('wayfinding-closure-item-path:west').query()).toBeNull();
    // Still chosen: the level only changes what is shown.
    await expect
      .element(screen.getByTestId('wayfinding-closure-chosen'))
      .toMatchTextContent('Path near Main entrance (Ground)');
  });

  it('says that paths with no reference in the map file cannot be closed', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    const screen = await show();
    await screen.getByTestId('wayfinding-close-something').click();
    await expect
      .element(screen.getByTestId('wayfinding-closure-unnamed'))
      .toMatchTextContent('1 path of this map has no reference in the map file');
  });

  it('reads the map again after a refusal as stale, and asks what it does again', async () => {
    api.createWayfindingClosure.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'stale',
        message: 'The map or its closures changed after this page was loaded.',
        requestId: 'req_1',
        fromApi: true,
      }),
    );
    const screen = await show();
    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect.element(submit(screen)).toMatchTextContent('Close it');
    await submit(screen).click();
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
    expect(onReread).toHaveBeenCalledTimes(1);
    // Beside the button that was pressed, not at the top of a dialog taller than the window.
    await expect
      .element(screen.getByText('The map or its closures changed meanwhile'))
      .toBeInViewport();
  });
});

describe('ending one', () => {
  it('asks first, says what opens again, and reads the list after', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    api.clearWayfindingClosure.mockResolvedValue(wayfindingClosure(1, { state: 'ended' }));
    const screen = await show();
    await screen.getByTestId('wayfinding-closure-end').click();
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    await expect.element(dialog).toMatchTextContent('North lift');
    await expect.element(dialog.getByRole('button', { name: 'Keep it' })).toHaveFocus();
    const reads = api.listWayfindingClosures.mock.calls.length;
    await screen.getByTestId('wayfinding-end-closure-confirm').click();
    await expect.poll(() => api.clearWayfindingClosure.mock.calls).toEqual([[WID(401)]]);
    await expect.poll(() => api.listWayfindingClosures.mock.calls.length).toBe(reads + 1);
    await expect.element(screen.getByText('Closure ended')).toBeVisible();
  });

  it('says so when it had already ended', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    api.clearWayfindingClosure.mockRejectedValue(
      new ApiRequestError({
        status: 404,
        code: 'not_found',
        message: 'The closure was not found.',
        requestId: 'req_2',
        fromApi: true,
      }),
    );
    const screen = await show();
    await screen.getByTestId('wayfinding-closure-end').click();
    await screen.getByTestId('wayfinding-end-closure-confirm').click();
    await expect.element(screen.getByText('This closure had already ended')).toBeVisible();
  });
});

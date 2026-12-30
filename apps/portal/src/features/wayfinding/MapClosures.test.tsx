/**
 * The closures card of a map's page (step 5.2 of docs/wayfinding-plan.md): the list by role, what a
 * member is told before a closure is saved, the confirmation of one that cuts places off, the
 * times in the site's zone, and "End now". The words and the times themselves are tested in
 * lib/wayfindingClosures.test.ts.
 */
import type {
  LicenceSummary,
  Role,
  SiteDto,
  WayfindingClosureDto,
  WayfindingMapDto,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { userEvent, type Locator } from 'vitest/browser';
import { ApiRequestError } from '../../api/client.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import {
  HELD_LICENCE,
  LOCKED_LICENCE,
  sessionFor,
  WARNED_LICENCE,
} from '../../session/session.test-support.tsx';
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

/** Next year: the dialog takes no year further off, and asks about it. */
const YEAR = String(new Date().getUTCFullYear() + 1);
const VERSION = WID(201);
const MAP = wayfindingMap(1, { publishedVersionId: VERSION, siteId: WID(9) });
const SITES: LoadState<readonly SiteDto[]> = {
  status: 'ready',
  data: [{ id: WID(9), name: 'Harbour', timezone: 'Australia/Sydney' }],
  refreshError: null,
  fetchedAt: 0,
};
const onReread = vi.fn();

const page = (role: Role, on: boolean, map: WayfindingMapDto, sites = SITES) => (
  <AuthenticatedProvider
    session={sessionFor(role, {
      features: {
        webPages: false,
        wayfinding: on,
        directory: true,
        manifestV8: true,
        manifestV9: false,
      },
    })}
  >
    <ToastProvider>
      <main>
        <MapClosures map={map} sites={sites} onReread={onReread} />
      </main>
    </ToastProvider>
  </AuthenticatedProvider>
);
const show = (role: Role = 'editor', on = true, map: WayfindingMapDto = MAP) =>
  render(page(role, on, map));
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
  await screen.getByTestId('wayfinding-closure-until').fill(`${YEAR}-01-10T09:00`);
}

describe('the list', () => {
  it('names what is closed to an Editor, in the site’s time, and offers the end of each', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1, { endsAt: `${YEAR}-01-09T22:00:00.000Z` }),
        wayfindingClosure(2, { state: 'coming', connectorRefs: [], pathRefs: ['gone'] }),
        wayfindingClosure(3, { state: 'ended', clearedAt: '2026-12-19T03:00:00.000Z' }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const row = (n: number) => screen.getByTestId(`wayfinding-closure-${WID(400 + n)}`);
    await expect.element(row(1)).toMatchTextContent('North lift (lift, Ground and Level 1)');
    await expect.element(row(1)).toMatchTextContent(`10 Jan ${YEAR}`);
    await expect.element(row(1)).toMatchTextContent('AEDT');
    await expect.element(row(1)).toMatchTextContent('Closed now');
    await expect.element(row(2)).toMatchTextContent('1 no longer on the published map');
    await expect.element(row(2).getByRole('button')).toMatchTextContent('Call off');
    await expect.element(row(3)).toMatchTextContent('Ended by hand');
    expect(row(3).getByRole('button').query()).toBeNull();
  });

  it('says "Not on the map now", not "Closed now", of a closure the published map has nothing of, to who reads the map', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1, { connectorRefs: [], pathRefs: ['gone'] }),
        wayfindingClosure(2, { connectorRefs: ['lift'], pathRefs: ['gone'] }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const row = (n: number) => screen.getByTestId(`wayfinding-closure-${WID(400 + n)}`);
    await expect.element(row(1)).toMatchTextContent('1 no longer on the published map');
    await expect.element(row(1)).toMatchTextContent('Not on the map now');
    await expect.element(row(1)).not.toMatchTextContent('Closed now');
    // One way of it is still on the map, and closed.
    await expect.element(row(2)).toMatchTextContent('Closed now');
    await screen.unmount();
    // A Viewer reads counts and not the map: the state the server gives.
    const viewer = await show('viewer');
    await expect
      .element(viewer.getByTestId(`wayfinding-closure-${WID(401)}`))
      .toMatchTextContent('Closed now');
  });

  it('says to every member that nothing is closed on phones while no version is published, and that a screen may still go round it', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1), wayfindingClosure(2, { state: 'coming' })],
      startRefs: [],
    });
    for (const role of ['viewer', 'editor'] as const) {
      const screen = await show(role, true, { ...MAP, publishedVersionId: null });
      const row = (n: number) => screen.getByTestId(`wayfinding-closure-${WID(400 + n)}`);
      await expect.element(row(1)).toMatchTextContent('No version published');
      await expect.element(row(1)).not.toMatchTextContent('Closed now');
      await expect.element(row(2)).toMatchTextContent('To come');
      await expect
        .element(screen.getByTestId('wayfinding-closures-unpublished'))
        .toHaveTextContent(
          'No version of this map is published, so nothing is closed on phones now. A screen that still shows this map may go on leading people round what is closed. A closure applies again once a version with the ways it names is published.',
        );
      await screen.unmount();
    }
    // With a version published, or with no closure standing, there is no such note.
    const published = await show('viewer');
    await expect.element(published.getByText('To come')).toBeVisible();
    expect(published.getByTestId('wayfinding-closures-unpublished').query()).toBeNull();
  });

  it('says of a closure called off before its start that it was called off, and when', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(4, {
          state: 'ended',
          startsAt: `${YEAR}-01-05T00:00:00.000Z`,
          clearedAt: '2026-12-24T02:00:00.000Z',
        }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const row = screen.getByTestId(`wayfinding-closure-${WID(404)}`);
    await expect
      .element(row)
      .toMatchTextContent(
        new RegExp(
          `Was to start 5 Jan ${YEAR}, 11:00 am AEDT\\. Called off 24 Dec 2026, 1:00 pm AEDT\\.`,
        ),
      );
    await expect.element(row).not.toMatchTextContent('Ended by hand');
    // Not its times backwards, as a closure that ran has them.
    await expect.element(row).not.toMatchTextContent(/ to 24 Dec 2026/);
  });

  it('gives a Viewer the counts, reads no document and offers nothing', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const screen = await show('viewer');
    await expect.element(screen.getByText('1 lift, stairs or door')).toBeVisible();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
    expect(screen.getByRole('button').query()).toBeNull();
  });

  it('says that screens and kiosks do not know about closures, and asks a sign only of those who close', async () => {
    const viewer = await show('viewer');
    const note = viewer.getByTestId('wayfinding-closures-note');
    await expect.element(note).toMatchTextContent('Screens and kiosks do not know about closures');
    // The Viewer walk: no instruction to a role that cannot act (SCR-18).
    await expect.element(note).not.toMatchTextContent('Put a sign');
    await viewer.unmount();
    const editor = await show('editor');
    await expect
      .element(editor.getByTestId('wayfinding-closures-note'))
      .toMatchTextContent('Put a sign where the way is closed.');
  });

  it('offers no new closure while wayfinding is off or nothing is published, but still the end', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const off = await show('editor', false);
    await expect.element(off.getByTestId('wayfinding-closure-end')).toBeVisible();
    expect(off.getByTestId('wayfinding-close-something').query()).toBeNull();
    await expect
      .element(off.getByTestId('wayfinding-closures-why-not'))
      .toMatchTextContent('Nothing can be closed while wayfinding is switched off.');
    await off.unmount();
    const bare = await show('editor', true, { ...MAP, publishedVersionId: null });
    await expect.element(bare.getByTestId('wayfinding-closure-end')).toBeVisible();
    expect(bare.getByTestId('wayfinding-close-something').query()).toBeNull();
    await expect
      .element(bare.getByTestId('wayfinding-closures-why-not'))
      .toHaveTextContent(
        'Nothing can be closed until a version is published. If a screen still shows this map, put a sign where the way is closed and give the screen other content.',
      );
  });

  it('tells a member who may close why they cannot, and not that an editor does it', async () => {
    const bare = await show('editor', true, { ...MAP, publishedVersionId: null });
    const none = bare.getByTestId('wayfinding-no-closures');
    await expect.element(none).toHaveTextContent('Nothing is closed on this map.');
    await expect
      .element(bare.getByTestId('wayfinding-closures-why-not'))
      .toMatchTextContent('until a version is published');
    await bare.unmount();
    // Who can close is told how; a Viewer, who does it for them. Neither is given a reason.
    const editor = await show('editor');
    await expect
      .element(editor.getByTestId('wayfinding-no-closures'))
      .toMatchTextContent('close it here');
    expect(editor.getByTestId('wayfinding-closures-why-not').query()).toBeNull();
    await editor.unmount();
    const viewer = await show('viewer', true, { ...MAP, publishedVersionId: null });
    await expect
      .element(viewer.getByTestId('wayfinding-no-closures'))
      .toMatchTextContent('An editor closes');
    expect(viewer.getByTestId('wayfinding-closures-why-not').query()).toBeNull();
  });

  it('says when what is closed could not be named, and reads the map again on request', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1), wayfindingClosure(2, { connectorRefs: ['stairs'] })],
      startRefs: [],
    });
    api.getWayfindingVersionDocument.mockRejectedValueOnce(new Error('offline'));
    const screen = await show();
    // Both rows read alike: an Editor cannot tell which one to end.
    const row = screen.getByTestId(`wayfinding-closure-${WID(401)}`);
    await expect.element(row).toMatchTextContent('1 lift, stairs or door');
    await expect.element(screen.getByText('What is closed could not be named')).toBeVisible();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(row).toMatchTextContent('North lift (lift, Ground and Level 1)');
    expect(screen.getByText('What is closed could not be named').query()).toBeNull();
  });

  const underLicence = (role: Role, licence: LicenceSummary, map: WayfindingMapDto = MAP) =>
    render(
      <AuthenticatedProvider
        session={sessionFor(role, {
          features: {
            webPages: false,
            wayfinding: true,
            directory: true,
            manifestV8: true,
            manifestV9: false,
          },
          licence,
        })}
      >
        <ToastProvider>
          <main>
            <MapClosures map={map} sites={SITES} onReread={onReread} />
          </main>
        </ToastProvider>
      </AuthenticatedProvider>,
    );

  // The sentence before is about phones, which go on opening the map during a hold.
  const PHONES = 'learns of it when the map is opened again.';
  const ON_HOLD =
    'Your screens are on hold now. What follows is about what they show when the hold ends.';
  const SCREENS = 'Screens and kiosks do not know about closures';

  it('says that the screens are on hold directly before the sentence about screens, to every member', async () => {
    for (const role of ['viewer', 'editor'] as const) {
      const screen = await underLicence(role, HELD_LICENCE);
      await expect
        .element(screen.getByTestId('wayfinding-closures-note'))
        .toMatchTextContent(`${PHONES} ${ON_HOLD} ${SCREENS}`);
      await screen.unmount();
    }
    const editor = await underLicence('editor', HELD_LICENCE);
    await fill(editor, 'connector:lift');
    await submit(editor).click();
    await expect
      .element(editor.getByTestId('wayfinding-closure-effect'))
      .toMatchTextContent(`${PHONES} ${ON_HOLD} ${SCREENS}`);
  });

  it('says so too before what a screen shows of a map with no published version', async () => {
    const GONE = 'No version of this map is published, so';
    const SHOWS = 'A screen that still shows this map may';
    const planned = { state: 'coming', startsAt: `${YEAR}-02-05T00:00:00.000Z` } as const;
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1),
        wayfindingClosure(2, { ...planned, connectorRefs: ['stairs'] }),
      ],
      startRefs: [],
    });
    for (const [licence, hold] of [
      [HELD_LICENCE, `${ON_HOLD} `],
      [LOCKED_LICENCE, ''],
    ] as const) {
      const screen = await underLicence('editor', licence, { ...MAP, publishedVersionId: null });
      await expect
        .element(screen.getByTestId('wayfinding-closures-unpublished'))
        .toMatchTextContent(
          `${GONE} nothing is closed on phones now. ${hold}${SHOWS} go on leading people round`,
        );
      await expect
        .element(screen.getByTestId('wayfinding-closures-why-not'))
        .toMatchTextContent(
          `Nothing can be closed until a version is published. ${hold}If a screen still shows this map, put a sign where the way is closed. This organisation is read-only, so the screen cannot`,
        );
      const end = screen.getByTestId('wayfinding-end-closure-dialog');
      const ends = screen.getByTestId('wayfinding-closure-end');
      await ends.first().click();
      await expect
        .element(end)
        .toMatchTextContent(
          `${GONE} phones are not affected. ${hold}${SHOWS} send people this way`,
        );
      await end.getByRole('button', { name: 'Keep it' }).click();
      await ends.last().click();
      await expect
        .element(end)
        .toMatchTextContent(
          `${GONE} phones are not affected. ${hold}It will not be closed: a screen`,
        );
      await end.getByRole('button', { name: 'Keep it' }).click();
      await screen.getByTestId('wayfinding-closures-end-all').click();
      await expect
        .element(screen.getByTestId('wayfinding-end-all-closures-dialog'))
        .toMatchTextContent(
          `${GONE} phones are not affected. ${hold}${SHOWS} send people all of these ways again`,
        );
      await screen.unmount();
    }
    // With nothing closed yet, too.
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, planned), wayfindingClosure(2, planned)],
      startRefs: [],
    });
    const screen = await underLicence('editor', HELD_LICENCE, { ...MAP, publishedVersionId: null });
    await screen.getByTestId('wayfinding-closures-end-all').click();
    await expect
      .element(screen.getByTestId('wayfinding-end-all-closures-dialog'))
      .toMatchTextContent(
        `${GONE} phones are not affected. ${ON_HOLD} None of these will be closed: a screen`,
      );
  });

  it('says nothing of the hold where nothing is said of a screen', async () => {
    const PHONES_NOT = 'No version of this map is published, so phones are not affected.';
    const later = { startsAt: `${YEAR}-02-05T00:00:00.000Z`, state: 'coming' } as const;
    const said = async (map: WayfindingMapDto, button: string, dialog: string) => {
      const screen = await underLicence('editor', HELD_LICENCE, map);
      await screen.getByTestId(button).first().click();
      const shown = screen.getByTestId(dialog);
      await expect.element(shown).toBeVisible();
      const text = shown.query()?.textContent ?? '';
      await screen.unmount();
      return text;
    };
    const both = (first: WayfindingClosureDto) => {
      api.listWayfindingClosures.mockResolvedValue({
        items: [first, wayfindingClosure(2)],
        startRefs: [],
      });
    };
    const END = ['wayfinding-closure-end', 'wayfinding-end-closure-dialog'] as const;
    both(wayfindingClosure(1));
    expect(
      await said(MAP, 'wayfinding-closures-end-all', 'wayfinding-end-all-closures-dialog'),
    ).not.toContain('on hold');
    const bare = { ...MAP, publishedVersionId: null };
    expect(await said(bare, ...END)).toContain(`${PHONES_NOT} Nothing opens yet`);
    both(wayfindingClosure(1, later));
    expect(await said(bare, ...END)).toContain(`${PHONES_NOT} This one will not start.`);
  });

  it('says nothing of the hold where ending one is about phones, on a published map', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const screen = await underLicence('editor', HELD_LICENCE);
    await screen.getByTestId('wayfinding-closure-end').click();
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    await expect.element(dialog).toMatchTextContent('Visitors who open the map are sent this way');
    await expect.element(dialog).not.toMatchTextContent('on hold');
  });

  it('says nothing of a hold while the organisation is locked and not held yet', async () => {
    for (const licence of [LOCKED_LICENCE, WARNED_LICENCE]) {
      const screen = await underLicence('editor', licence);
      await expect
        .element(screen.getByTestId('wayfinding-closures-note'))
        .toMatchTextContent(`${PHONES} ${SCREENS}`);
      await screen.unmount();
    }
  });

  it('offers the closing while the organisation is read-only, and says so', async () => {
    // "After a licence lapses: staff can still close a path or lift."
    const editor = await underLicence('editor', LOCKED_LICENCE);
    await expect.element(editor.getByTestId('wayfinding-close-something')).toBeVisible();
    await expect
      .element(editor.getByTestId('wayfinding-closures-read-only'))
      .toMatchTextContent('This organisation is read-only, and a path, a lift or a door');
    await expect
      .element(editor.getByTestId('wayfinding-no-closures'))
      .toMatchTextContent('close it here');
    await editor.unmount();
    const viewer = await underLicence('viewer', LOCKED_LICENCE);
    await expect.element(viewer.getByTestId('wayfinding-no-closures')).toBeVisible();
    expect(viewer.getByTestId('wayfinding-close-something').query()).toBeNull();
    expect(viewer.getByTestId('wayfinding-closures-read-only').query()).toBeNull();
  });

  it('shows no name of the version before while the new version is being read', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const screen = await show();
    const row = screen.getByTestId(`wayfinding-closure-${WID(401)}`);
    await expect.element(row).toMatchTextContent('North lift (lift, Ground and Level 1)');
    // Another version is published, and its document has not arrived: its lift may be another.
    api.getWayfindingVersionDocument.mockReturnValue(new Promise(() => undefined));
    await screen.rerender(page('editor', true, { ...MAP, publishedVersionId: WID(202) }));
    await expect.element(row).toMatchTextContent('1 lift, stairs or door');
    await expect.element(row).not.toMatchTextContent('North lift');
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
    await expect.element(effect).toMatchTextContent(`Closed from now until 10 Jan ${YEAR}`);
    await expect.element(effect).toMatchTextContent('Screens and kiosks do not know');
    await expect
      .element(effect)
      .toMatchTextContent('walking times on screens without touch may be wrong too');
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
            endsAt: `${YEAR}-01-09T22:00:00.000Z`,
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
    await expect
      .element(screen.getByText('Every place can still be reached and left'))
      .toBeVisible();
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

  it('drops an answer that comes after the draft changed', async () => {
    const screen = await show();
    await fill(screen, 'connector:lift');
    let answer: (value: object) => void = () => undefined;
    api.listWayfindingClosures.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await submit(screen).click();
    await screen.getByTestId('wayfinding-closure-item-path:west').click();
    answer({ items: [], startRefs: [] });
    await expect.element(submit(screen)).not.toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('wayfinding-closure-effect').query()).toBeNull();
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
  });

  it('forgets a check that failed when the dialog is opened again', async () => {
    const screen = await show();
    await fill(screen, 'connector:lift');
    api.listWayfindingClosures.mockRejectedValueOnce(new Error('offline'));
    await submit(screen).click();
    const failed = screen.getByText('What it does could not be worked out');
    await expect.element(failed).toBeVisible();
    await screen.getByRole('button', { name: 'Cancel' }).click();
    await screen.getByRole('button', { name: 'Discard' }).click();
    await screen.getByTestId('wayfinding-close-something').click();
    await expect.element(screen.getByTestId('wayfinding-closure-picture')).toBeInTheDocument();
    expect(failed.query()).toBeNull();
  });

  it('works out again what it does when another version is published meanwhile', async () => {
    const card = (map: WayfindingMapDto) => page('editor', true, map);
    const screen = await render(card(MAP));
    await fill(screen, 'connector:lift');
    await submit(screen).click();
    await screen.getByTestId('wayfinding-closure-confirm').click();
    await screen.rerender(card({ ...MAP, publishedVersionId: WID(202) }));
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
    expect(screen.getByTestId('wayfinding-closure-effect').query()).toBeNull();
    await submit(screen).click();
    await expect.element(screen.getByTestId('wayfinding-closure-confirm')).not.toBeChecked();
    expect(api.createWayfindingClosure).not.toHaveBeenCalled();
  });

  // Each of the 200 choices draws the whole list again: 7 to 13 s on CI, where the default is 15 s.
  it('takes at most 200 at a time', { timeout: 45_000 }, async () => {
    const hall = inventedHall();
    const { features } = hall['paths'] as {
      features: { properties: Record<string, unknown>; geometry: { coordinates: number[][] } }[];
    };
    const east = features[1];
    if (east === undefined) throw new Error('the hall has two paths');
    // One long way south, in pieces of two metres.
    const pieces = Array.from({ length: 201 }, (_, n) => ({
      ...structuredClone(east),
      properties: { ...east.properties, ref: `piece-${String(n)}`, name: null },
      geometry: {
        type: 'LineString',
        coordinates: [
          [135.0002, -30 - n * 0.00002],
          [135.0002, -30 - (n + 1) * 0.00002],
        ],
      },
    }));
    features.push(...pieces);
    api.getWayfindingVersionDocument.mockResolvedValue(hall);
    const screen = await show();
    await fill(screen, 'path:piece-0');
    for (let n = 1; n < 201; n += 1) {
      const box = screen.getByTestId(`wayfinding-closure-item-path:piece-${String(n)}`).element();
      (box as HTMLInputElement).click();
    }
    const asked = api.listWayfindingClosures.mock.calls.length;
    await submit(screen).click();
    await expect.element(screen.getByText('Choose at most 200 at a time.')).toHaveFocus();
    expect(api.listWayfindingClosures.mock.calls.length).toBe(asked);
  });

  it('shows the server’s fault at the field it names, and asks what it does again', async () => {
    api.createWayfindingClosure.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The closure is not valid.',
        requestId: 'req_3',
        fromApi: true,
        details: [{ path: 'endsAt', message: 'Choose an end at most 180 days after the start.' }],
      }),
    );
    const screen = await show();
    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect.element(submit(screen)).toMatchTextContent('Close it');
    await submit(screen).click();
    const until = screen.getByTestId('wayfinding-closure-until');
    await expect.element(until).toHaveFocus();
    await expect.element(until).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(until)
      .toHaveAccessibleDescription(/Choose an end at most 180 days after the start\./);
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
  });

  it('marks what is closed already, in the list and on the picture', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1, { pathRefs: ['WEST'] }),
        wayfindingClosure(2, { state: 'coming', connectorRefs: ['stairs'] }),
        wayfindingClosure(3, { state: 'ended', connectorRefs: [], pathRefs: ['east'] }),
      ],
      startRefs: [],
    });
    const screen = await show();
    await screen.getByTestId('wayfinding-close-something').click();
    const item = (key: string) => screen.getByTestId(`wayfinding-closure-item-${key}`);
    await expect.element(item('connector:lift')).toHaveAccessibleName(/Closed now$/);
    await expect.element(item('connector:stairs')).toHaveAccessibleName(/To be closed$/);
    await expect.element(item('path:west')).toHaveAccessibleName(/Closed now$/);
    await expect.element(item('path:east')).not.toHaveAccessibleName(/closed/i);
    const picture = screen.getByTestId('wayfinding-closure-picture').element();
    const titles = [...picture.querySelectorAll('title')].map((title) => title.textContent);
    expect(titles).toContain('Path near Main entrance (Ground), closed now');
    // It may be chosen all the same: a closure can be needed for longer.
    await expect.element(item('connector:lift')).toBeEnabled();
  });

  it('offers the tick when the server asks for a confirmation that the check here did not', async () => {
    api.createWayfindingClosure.mockRejectedValueOnce(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'With this closure, some places can no longer be reached.',
        requestId: 'req_4',
        fromApi: true,
        details: [{ path: 'confirmsCutOff', message: 'Confirm this to close anyway.' }],
      }),
    );
    api.createWayfindingClosure.mockResolvedValue(wayfindingClosure(5));
    const screen = await show();
    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect.element(submit(screen)).toMatchTextContent('Close it');
    expect(screen.getByTestId('wayfinding-closure-confirm').query()).toBeNull();
    await submit(screen).click();
    // Refused: it is worked out again, finds nothing again, and now asks all the same.
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
    await submit(screen).click();
    const effect = screen.getByTestId('wayfinding-closure-effect');
    await expect.element(effect).toMatchTextContent('The server found more than is shown here');
    await submit(screen).click();
    await expect.element(screen.getByText('Tick this to close anyway.')).toBeVisible();
    expect(api.createWayfindingClosure).toHaveBeenCalledTimes(1);
    await screen.getByTestId('wayfinding-closure-confirm').click();
    await submit(screen).click();
    await expect.poll(() => api.createWayfindingClosure.mock.calls.length).toBe(2);
    expect(api.createWayfindingClosure.mock.calls[1]?.[1]).toMatchObject({ confirmsCutOff: true });
  });

  it('does not save when Enter is pressed on a box of the list, only the button does', async () => {
    api.createWayfindingClosure.mockResolvedValue(wayfindingClosure(5));
    const screen = await show();
    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect.element(submit(screen)).toMatchTextContent('Close it');
    // Still choosing: Enter on another box must not close what is chosen so far.
    const lift = screen.getByTestId('wayfinding-closure-item-connector:lift');
    (lift.element() as HTMLElement).focus();
    await userEvent.type(lift, '{Enter}', { skipClick: true });
    await expect.element(submit(screen)).toMatchTextContent('Close it');
    expect(api.createWayfindingClosure).not.toHaveBeenCalled();
    await submit(screen).click();
    await expect.poll(() => api.createWayfindingClosure.mock.calls.length).toBe(1);
  });

  it('takes a start typed in part as a fault, not as now', async () => {
    const screen = await show();
    await fill(screen, 'connector:stairs');
    // The day alone: the field then reports no value, as an empty one does.
    await userEvent.type(screen.getByTestId('wayfinding-closure-from'), '12');
    const asked = api.listWayfindingClosures.mock.calls.length;
    await submit(screen).click();
    const from = screen.getByTestId('wayfinding-closure-from');
    await expect.element(from).toHaveAttribute('aria-invalid', 'true');
    await expect.element(submit(screen)).toMatchTextContent('Check what it does');
    expect(screen.getByTestId('wayfinding-closure-effect').query()).toBeNull();
    expect(api.listWayfindingClosures.mock.calls.length).toBe(asked);
  });

  it('reads the times in the site’s zone, whatever this computer’s is', async () => {
    // Neither UTC nor the zone of a machine these tests run on: five and a half hours ahead.
    const sites = { ...SITES, data: [{ id: WID(9), name: 'Harbour', timezone: 'Asia/Kolkata' }] };
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, { endsAt: `${YEAR}-01-09T22:00:00.000Z` })],
      startRefs: [],
    });
    api.createWayfindingClosure.mockResolvedValue(wayfindingClosure(5));
    const screen = await render(page('editor', true, MAP, sites));
    await expect
      .element(screen.getByTestId(`wayfinding-closure-${WID(401)}`))
      .toMatchTextContent(`10 Jan ${YEAR}, 3:30 am`);
    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect.element(submit(screen)).toMatchTextContent('Close it');
    // With the lift closed, the stairs are the last way up.
    await screen.getByTestId('wayfinding-closure-confirm').click();
    await submit(screen).click();
    await expect.poll(() => api.createWayfindingClosure.mock.calls.length).toBe(1);
    expect(api.createWayfindingClosure.mock.calls[0]?.[1]).toMatchObject({
      endsAt: `${YEAR}-01-10T03:30:00.000Z`,
    });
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

describe('leaving the closure form: "Discard what you entered?" (Michael, 24 December 2026)', () => {
  const isOpen = (dialog: Locator) => dialog.query()?.hasAttribute('open') ?? false;

  it('asks before a form with something entered is closed, keeps it on "Keep editing" and drops it on "Discard"', async () => {
    const screen = await show();
    await fill(screen, 'connector:lift');
    const dialog = screen.getByTestId('wayfinding-closure-dialog');
    const question = screen.getByTestId('wayfinding-closure-discard');
    const reason = screen.getByTestId('wayfinding-closure-reason');
    const ways = [
      () => dialog.getByRole('button', { name: 'Cancel' }).click(),
      () => dialog.getByRole('button', { name: 'Close' }).click(),
      () => userEvent.type(reason, '{Escape}'),
    ];
    for (const leave of ways) {
      await leave();
      await expect.element(question.getByText('Discard what you entered?')).toBeVisible();
      await expect
        .element(
          question.getByText('Nothing is closed, and what you entered in this window is lost.'),
        )
        .toBeVisible();
      await question.getByRole('button', { name: 'Keep editing' }).click();
      await expect.poll(() => isOpen(question)).toBe(false);
      expect(isOpen(dialog)).toBe(true);
      await expect.element(reason).toHaveValue('works');
      await expect
        .element(screen.getByTestId('wayfinding-closure-chosen'))
        .toHaveTextContent('Chosen: North lift (lift, Ground and Level 1).');
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await question.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);
    expect(api.createWayfindingClosure).not.toHaveBeenCalled();
    // The next opening is empty.
    await screen.getByTestId('wayfinding-close-something').click();
    await expect.element(reason).toHaveValue('');
  });

  it('asks nothing when nothing is entered, or once the closure was saved', async () => {
    api.createWayfindingClosure.mockResolvedValue(wayfindingClosure(5));
    const screen = await show();
    const dialog = screen.getByTestId('wayfinding-closure-dialog');
    const question = screen.getByTestId('wayfinding-closure-discard');
    await screen.getByTestId('wayfinding-close-something').click();
    await expect.poll(() => isOpen(dialog)).toBe(true);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);

    await fill(screen, 'connector:stairs');
    await submit(screen).click();
    await expect
      .element(screen.getByText('Every place can still be reached and left'))
      .toBeVisible();
    await submit(screen).click();
    await expect.poll(() => api.createWayfindingClosure.mock.calls.length).toBe(1);
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);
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

  it('says when another closure still closes the same thing', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1),
        wayfindingClosure(2, {
          connectorRefs: ['lift', 'stairs'],
          endsAt: '2099-01-09T22:00:00.000Z',
        }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const end = (n: number) =>
      screen
        .getByTestId(`wayfinding-closure-${WID(400 + n)}`)
        .getByTestId('wayfinding-closure-end');
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    await end(1).click();
    await expect
      .element(dialog)
      .toMatchTextContent(/Another closure still closes North lift .* until 10 Jan 2099/);
    // All of it stays closed: nothing opens at this press.
    await expect
      .element(dialog)
      .toMatchTextContent('Nothing opens yet: to open it, end the other closure too.');
    await expect.element(dialog).not.toMatchTextContent('sent this way again at once');
    await dialog.getByRole('button', { name: 'Keep it' }).click();
    await end(2).click();
    await expect.element(dialog).toMatchTextContent('Another closure still closes North lift');
    await expect.element(dialog).toMatchTextContent('the rest of this way again at once');
    await screen.unmount();
    // Two others: both must end.
    api.listWayfindingClosures.mockResolvedValue({
      items: [1, 2, 3].map((n) => wayfindingClosure(n)),
      startRefs: [],
    });
    const three = await show();
    await three.getByTestId('wayfinding-closure-end').first().click();
    await expect
      .element(three.getByTestId('wayfinding-end-closure-dialog'))
      .toMatchTextContent('Nothing opens yet: to open it, end the other closures too.');
    await three.unmount();
    // One more that has not started keeps nothing closed now.
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1),
        wayfindingClosure(2),
        wayfindingClosure(3, { state: 'coming', startsAt: `${YEAR}-02-05T00:00:00.000Z` }),
      ],
      startRefs: [],
    });
    const planned = await show();
    await planned.getByTestId('wayfinding-closure-end').first().click();
    await expect
      .element(planned.getByTestId('wayfinding-end-closure-dialog'))
      .toMatchTextContent('Nothing opens yet: to open it, end the other closure too.');
  });

  it('does not say that visitors go on that way when a planned one is called off under another closure', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1),
        wayfindingClosure(2, {
          state: 'coming',
          startsAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    await screen
      .getByTestId(`wayfinding-closure-${WID(402)}`)
      .getByTestId('wayfinding-closure-end')
      .click();
    await expect.element(dialog).toMatchTextContent('Another closure still closes North lift');
    await expect
      .element(dialog)
      .toMatchTextContent('This one will not start. The other closure stays.');
    await expect.element(dialog).not.toMatchTextContent('It will not be closed');
    await expect.element(dialog).not.toMatchTextContent('go on being sent this way');
  });

  it('says when another planned closure closes the same thing later, and not that it will not be closed', async () => {
    const planned = (n: number, month: string) =>
      wayfindingClosure(n, {
        state: 'coming',
        startsAt: `${YEAR}-${month}-05T00:00:00.000Z`,
        endsAt: `${YEAR}-${month}-09T22:00:00.000Z`,
      });
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1), planned(2, '01'), planned(3, '02')],
      startRefs: [],
    });
    const screen = await show();
    const end = (n: number) =>
      screen
        .getByTestId(`wayfinding-closure-${WID(400 + n)}`)
        .getByTestId('wayfinding-closure-end');
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    // The one in force is ended: the way opens now, and closes again by the two planned ones.
    await end(1).click();
    await expect
      .element(dialog)
      .toMatchTextContent(
        new RegExp(
          `Another closure closes North lift .* from 5 Jan ${YEAR}.* until 10 Jan ${YEAR}`,
        ),
      );
    await expect
      .element(dialog)
      .toMatchTextContent(new RegExp(`Another closure closes North lift .* from 5 Feb ${YEAR}`));
    await expect.element(dialog).toMatchTextContent('sent this way again at once');
    await expect.element(dialog).not.toMatchTextContent('Nothing opens yet');
    await dialog.getByRole('button', { name: 'Keep it' }).click();
    await screen.unmount();

    // Two planned ones and none in force: calling one off leaves the other to close it.
    api.listWayfindingClosures.mockResolvedValue({
      items: [planned(2, '01'), planned(3, '02')],
      startRefs: [],
    });
    const later = await show();
    const calledOff = later.getByTestId('wayfinding-end-closure-dialog');
    await later
      .getByTestId(`wayfinding-closure-${WID(402)}`)
      .getByTestId('wayfinding-closure-end')
      .click();
    await expect
      .element(calledOff)
      .toMatchTextContent(new RegExp(`Another closure closes North lift .* from 5 Feb ${YEAR}`));
    await expect
      .element(calledOff)
      .toMatchTextContent('This one will not start. The other closure stays.');
    await expect.element(calledOff).not.toMatchTextContent('It will not be closed');
  });

  it('says while no version is published that phones are not affected, and that a screen may send people this way again', async () => {
    const PHONES = 'No version of this map is published, so phones are not affected.';
    const planned = { state: 'coming', startsAt: `${YEAR}-02-05T00:00:00.000Z` } as const;
    const said = async (first: WayfindingClosureDto, ...others: WayfindingClosureDto[]) => {
      api.listWayfindingClosures.mockResolvedValue({ items: [first, ...others], startRefs: [] });
      const screen = await show('editor', true, { ...MAP, publishedVersionId: null });
      await screen.getByTestId('wayfinding-closure-end').first().click();
      const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
      await expect.element(dialog).toMatchTextContent(PHONES);
      const text = dialog.query()?.textContent ?? '';
      await screen.unmount();
      return text;
    };
    expect(await said(wayfindingClosure(1))).toContain(
      `${PHONES} A screen that still shows this map may send people this way again. End it only when the way can be used.`,
    );
    // Another closure keeps all of it closed, or a part of it.
    expect(await said(wayfindingClosure(1), wayfindingClosure(2))).toContain(
      `${PHONES} Nothing opens yet: to open it, end the other closure too.`,
    );
    expect(
      await said(
        wayfindingClosure(1, { connectorRefs: ['lift', 'stairs'] }),
        wayfindingClosure(2, { connectorRefs: ['lift'] }),
      ),
    ).toContain(
      `${PHONES} A screen that still shows this map may send people the rest of this way again. End it only when the way can be used.`,
    );
    // One that has not started closes nothing yet: nothing of it opens "again".
    expect(await said(wayfindingClosure(1, planned))).toContain(
      `${PHONES} It will not be closed: a screen that still shows this map goes on sending people this way.`,
    );
  });

  it('keeps the dialog and says what went wrong when the server fails', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    api.clearWayfindingClosure.mockRejectedValue(
      new ApiRequestError({
        status: 500,
        code: 'internal_error',
        message: 'Something went wrong.',
        requestId: 'req_5',
        fromApi: true,
      }),
    );
    const screen = await show();
    await screen.getByTestId('wayfinding-closure-end').click();
    await screen.getByTestId('wayfinding-end-closure-confirm').click();
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    // A 500 leaves it open whether the closure ended: that is said, and it can be tried again.
    await expect
      .element(dialog.getByText('The end of the closure could not be confirmed'))
      .toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-end-closure-confirm')).toBeVisible();
    expect(screen.getByText('This closure had already ended').query()).toBeNull();
  });

  it('takes a closure whose start has passed as in force, whatever the list read before said', async () => {
    const started = new Date(Date.now() - 20_000).toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1, { state: 'coming', startsAt: started }),
        wayfindingClosure(2, { state: 'coming', startsAt: later, connectorRefs: ['stairs'] }),
      ],
      startRefs: [],
    });
    const screen = await show();
    const end = (n: number) =>
      screen
        .getByTestId(`wayfinding-closure-${WID(400 + n)}`)
        .getByTestId('wayfinding-closure-end');
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    await end(1).click();
    await expect.element(dialog).toMatchTextContent('End it only when the way can be used.');
    await expect.element(dialog).not.toMatchTextContent('It will not be closed');
    await dialog.getByRole('button', { name: 'Keep it' }).click();
    await end(2).click();
    await expect
      .element(dialog)
      .toMatchTextContent('It will not be closed: visitors go on being sent this way.');
  });

  it('goes by the wall clock: a start that passed while the computer slept is in force', async () => {
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, { state: 'coming', startsAt: soon })],
      startRefs: [],
    });
    const screen = await show();
    const dialog = screen.getByTestId('wayfinding-end-closure-dialog');
    await screen.getByTestId('wayfinding-closure-end').click();
    await expect.element(dialog).toMatchTextContent('It will not be closed');
    // Asleep for two hours: the wall clock is past the start, performance.now() stood still.
    const wall = Date.now.bind(Date);
    const slept = vi.spyOn(Date, 'now').mockImplementation(() => wall() + 7_200_000);
    try {
      await expect.element(dialog).not.toMatchTextContent('It will not be closed');
      await expect.element(dialog).toMatchTextContent('End it only when the way can be used.');
    } finally {
      slept.mockRestore();
    }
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

describe('ending all of them', () => {
  const refused = (status: number, code: 'not_found' | 'service_unavailable', message: string) =>
    new ApiRequestError({ status, code, message, requestId: 'req_4', fromApi: true });
  const several = () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1),
        wayfindingClosure(2, { connectorRefs: ['stairs'] }),
        wayfindingClosure(3, { state: 'coming', connectorRefs: [], pathRefs: ['west'] }),
        wayfindingClosure(4, { state: 'ended' }),
      ],
      startRefs: [],
    });
  };

  it('is offered when more than one stands, to who may end one', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const one = await show();
    await expect.element(one.getByTestId('wayfinding-closure-end')).toBeVisible();
    expect(one.getByTestId('wayfinding-closures-end-all').query()).toBeNull();
    await one.unmount();
    several();
    const viewer = await show('viewer');
    await expect.element(viewer.getByText('To come')).toBeVisible();
    expect(viewer.getByTestId('wayfinding-closures-end-all').query()).toBeNull();
    await viewer.unmount();
    // One account can close much, so taking it back works also while wayfinding is off (T29).
    const off = await show('editor', false);
    await expect.element(off.getByTestId('wayfinding-closures-end-all')).toBeVisible();
  });

  it('names what opens, ends each after one confirmation, and one ended already is no fault', async () => {
    several();
    api.clearWayfindingClosure.mockImplementation((id: string) =>
      id === WID(402)
        ? Promise.reject(refused(404, 'not_found', 'The closure was not found.'))
        : Promise.resolve(wayfindingClosure(1, { state: 'ended' })),
    );
    const screen = await show();
    await screen.getByTestId('wayfinding-closures-end-all').click();
    const dialog = screen.getByTestId('wayfinding-end-all-closures-dialog');
    await expect.element(dialog).toMatchTextContent('North lift');
    await expect.element(dialog).toMatchTextContent('Path near Main entrance');
    await expect.element(dialog.getByRole('button', { name: 'Keep them' })).toHaveFocus();
    expect(api.clearWayfindingClosure).not.toHaveBeenCalled();
    await screen.getByTestId('wayfinding-end-all-closures-confirm').click();
    await expect
      .poll(() => api.clearWayfindingClosure.mock.calls)
      .toEqual([[WID(401)], [WID(402)], [WID(403)]]);
    await expect.element(screen.getByText('3 closures ended')).toBeVisible();
    await expect
      .element(screen.getByTestId('wayfinding-end-all-closures-confirm'))
      .not.toBeInTheDocument();
  });

  it('says who is sent that way again: visitors, or people at a screen while no version is published', async () => {
    const PLANNED =
      'and what was to be closed later is not. End them only when every way can be used.';
    several();
    for (const [publishedVersionId, words] of [
      [
        MAP.publishedVersionId,
        'Visitors who open the map are sent all of these ways again at once,',
      ],
      [
        null,
        'No version of this map is published, so phones are not affected. A screen that still shows this map may send people all of these ways again,',
      ],
    ] as const) {
      const screen = await show('editor', true, { ...MAP, publishedVersionId });
      await screen.getByTestId('wayfinding-closures-end-all').click();
      const dialog = screen.getByTestId('wayfinding-end-all-closures-dialog');
      await expect.element(dialog.getByText(`${words} ${PLANNED}`, { exact: true })).toBeVisible();
      await screen.unmount();
    }
  });

  it('does not say that ways open again when nothing is closed yet', async () => {
    const planned = { state: 'coming', startsAt: `${YEAR}-02-05T00:00:00.000Z` } as const;
    const started = { state: 'coming', startsAt: '2026-01-05T00:00:00.000Z' } as const;
    const show2 = async (
      first: Partial<WayfindingClosureDto>,
      publishedVersionId: string | null,
    ) => {
      api.listWayfindingClosures.mockResolvedValue({
        items: [
          wayfindingClosure(1, first),
          wayfindingClosure(2, { ...planned, connectorRefs: ['stairs'] }),
        ],
        startRefs: [],
      });
      const screen = await show('editor', true, { ...MAP, publishedVersionId });
      await screen.getByTestId('wayfinding-closures-end-all').click();
      return screen;
    };
    for (const [version, words] of [
      [
        MAP.publishedVersionId,
        'None of these will be closed: visitors go on being sent all of these ways.',
      ],
      [
        null,
        'No version of this map is published, so phones are not affected. None of these will be closed: a screen that still shows this map goes on sending people all of these ways.',
      ],
    ] as const) {
      const screen = await show2(planned, version);
      await expect.element(screen.getByText(words, { exact: true })).toBeVisible();
      await screen.unmount();
    }
    // One whose start has passed since the list was read is closed, whatever the list says.
    const AGAIN = 'are sent all of these ways again at once';
    const screen = await show2(started, MAP.publishedVersionId);
    const dialog = screen.getByTestId('wayfinding-end-all-closures-dialog');
    await expect.element(dialog).toMatchTextContent(AGAIN);
    await screen.unmount();
    // Also one that starts while the window is open.
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    await show2({ ...planned, startsAt: soon }, MAP.publishedVersionId);
    await expect.element(dialog).toMatchTextContent('None of these will be closed');
    const lines = dialog.getByRole('listitem');
    await expect.element(lines.first()).toMatchTextContent('(to come)');
    const wall = Date.now.bind(Date);
    const later = vi.spyOn(Date, 'now').mockImplementation(() => wall() + 7_200_000);
    try {
      await expect.element(dialog).toMatchTextContent(AGAIN);
      await expect.element(lines.first()).not.toMatchTextContent('(to come)');
      await expect.element(lines.last()).toMatchTextContent('(to come)');
    } finally {
      later.mockRestore();
    }
  });

  it('says that ways in force open again on a computer whose clock is slow too', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, { startsAt }), wayfindingClosure(2, { startsAt })],
      startRefs: [],
    });
    const wall = Date.now.bind(Date);
    const slow = vi.spyOn(Date, 'now').mockImplementation(() => wall() - 120_000);
    try {
      const screen = await show();
      await screen.getByTestId('wayfinding-closures-end-all').click();
      const dialog = screen.getByTestId('wayfinding-end-all-closures-dialog');
      await expect.element(dialog).toMatchTextContent('End them only when every way can be used.');
      await expect.element(dialog).not.toMatchTextContent('None of these will be closed');
    } finally {
      slow.mockRestore();
    }
  });

  it('names those that did not end, and tries only them again', async () => {
    several();
    api.clearWayfindingClosure.mockImplementation((id: string) =>
      id === WID(402)
        ? Promise.reject(refused(503, 'service_unavailable', 'Try again in a moment.'))
        : Promise.resolve(wayfindingClosure(1, { state: 'ended' })),
    );
    const screen = await show();
    await screen.getByTestId('wayfinding-closures-end-all').click();
    await screen.getByTestId('wayfinding-end-all-closures-confirm').click();
    const dialog = screen.getByTestId('wayfinding-end-all-closures-dialog');
    await expect.element(dialog).toMatchTextContent('2 closures were ended.');
    await expect.element(dialog).toMatchTextContent('Stairs near Main entrance');
    api.clearWayfindingClosure.mockClear();
    api.clearWayfindingClosure.mockResolvedValue(wayfindingClosure(2, { state: 'ended' }));
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => api.clearWayfindingClosure.mock.calls).toEqual([[WID(402)]]);
    await expect.element(screen.getByText('3 closures ended')).toBeVisible();
  });
});

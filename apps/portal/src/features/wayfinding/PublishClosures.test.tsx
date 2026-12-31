/**
 * What the publish dialog says of closures (step 5.2 of docs/wayfinding-plan.md, threat T29): the
 * ones that may open, whole or in part, are named and confirmed one by one, the others are listed,
 * every one shown is named to the server, and its refusal for another reads the list again. What counts as one is in lib/wayfindingClosures.test.ts.
 */
import type { WayfindingMapDto } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { PublishClosures } from './PublishClosures.tsx';
import { PublishMapDialog } from './PublishMapDialog.tsx';
import {
  inventedHall,
  wayfindingClosure,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  getWayfindingVersionDocument: vi.fn(),
  listWayfindingApps: vi.fn(),
  listWayfindingClosures: vi.fn(),
  publishWayfindingMap: vi.fn(),
}));
vi.mock('../../api/index.ts', () => ({ api }));

const NOW = WID(201);
const DRAFT = wayfindingVersion(2);
const MAP = wayfindingMap(1, { publishedVersionId: NOW });

/** The hall with its west path under another reference, as a file drawn anew has it. */
function redrawn() {
  const document = inventedHall();
  const { features } = document['paths'] as { features: { properties: { ref: string | null } }[] };
  for (const { properties } of features) if (properties.ref === 'west') properties.ref = 'west-a';
  return document;
}

const west = (n: number, more: Parameters<typeof wayfindingClosure>[1] = {}) =>
  wayfindingClosure(n, {
    connectorRefs: [],
    pathRefs: ['west'],
    reason: 'hazard',
    endsAt: '2099-01-09T22:00:00.000Z',
    ...more,
  });

const dialogOf = (map: WayfindingMapDto = MAP) => (
  <AuthenticatedProvider session={sessionFor('owner')}>
    <ToastProvider>
      <PublishMapDialog
        map={map}
        target={{ version: DRAFT, checked: null }}
        links={[]}
        zone="Australia/Sydney"
        nowPublishedAt={null}
        lastSeen={{ versionId: NOW, publishedAt: '2026-12-18T02:00:00.000Z' }}
        onClose={vi.fn()}
        onPublished={vi.fn()}
        onStale={vi.fn()}
        onReread={vi.fn()}
      />
    </ToastProvider>
  </AuthenticatedProvider>
);
const show = (map?: WayfindingMapDto) => render(dialogOf(map));
type Screen = Awaited<ReturnType<typeof show>>;
const submit = (screen: Screen) => screen.getByTestId('wayfinding-publish-submit');
/** The paths of the version differ, so the window asks whether somebody walked them. */
const walked = (screen: Screen) => screen.getByTestId('wayfinding-publish-walked');
/** The title of a refusal for closures: true whether they were shown before or not. */
const LOOK_AGAIN = 'The closures of this map have to be looked at again';
const accept = (screen: Screen, n: number) =>
  screen.getByTestId(`wayfinding-publish-reopen-${WID(400 + n)}`);

beforeEach(() => {
  api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
    Promise.resolve(version === NOW ? inventedHall() : redrawn()),
  );
  api.listWayfindingApps.mockResolvedValue([]);
  api.listWayfindingClosures.mockResolvedValue({ items: [], startRefs: [] });
  api.publishWayfindingMap.mockResolvedValue(MAP);
});
afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('what a screen reader hears while the dialog reads', () => {
  // The "Reading…" lines are plain text and what replaces them is long: one short line says when
  // the window has read everything, in a region that was there, empty, before.
  const said = (screen: Screen) => screen.getByTestId('wayfinding-publish-read');

  it('is told once that everything has been read, when the last read ends', async () => {
    let answer: (document: unknown) => void = () => undefined;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      version === NOW
        ? Promise.resolve(inventedHall())
        : new Promise((resolve) => {
            answer = resolve;
          }),
    );
    const screen = await show();
    await expect.element(screen.getByText('Reading what visitors will see…')).toBeVisible();
    const region = said(screen).element();
    expect(region).toHaveAttribute('role', 'status');
    expect(region.textContent).toBe('');
    answer(redrawn());
    await expect.poll(() => region.textContent).toBe('Everything this window shows has been read.');
    // The same element, so the change is what is announced; and nothing new for the eye.
    expect(region.isConnected).toBe(true);
    expect(region).toHaveClass('tx-visually-hidden');
  });

  it('is told when a part could not be read, and again once "Try again" has read it', async () => {
    let answer: (closures: unknown) => void = () => undefined;
    api.listWayfindingClosures.mockRejectedValue(new Error('offline'));
    const screen = await show();
    await expect
      .element(screen.getByText('The closures of this map could not be read'))
      .toBeVisible();
    const region = said(screen).element();
    await expect
      .poll(() => region.textContent)
      .toBe('Not everything this window shows could be read.');
    api.listWayfindingClosures.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Reading what is closed on this map…')).toBeVisible();
    expect(region.textContent).toBe('');
    answer({ items: [], startRefs: [] });
    await expect.poll(() => region.textContent).toBe('Everything this window shows has been read.');
    expect(region.isConnected).toBe(true);
  });
});

describe('closures a publish would open again', () => {
  it('lists those that stay closed, asks nothing of them, and names each to the server', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1), wayfindingClosure(2, { state: 'ended' })],
      startRefs: [],
    });
    const screen = await show();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await expect
      .element(screen.getByTestId('wayfinding-publish-kept'))
      .toMatchTextContent('North lift (lift, Ground and Level 1). Closed now, until 20 Dec 2099');
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(1);
    expect(api.publishWayfindingMap.mock.calls[0]?.[1]).toMatchObject({
      closuresSeen: [WID(401)],
      reopensClosures: [],
    });
  });

  it('waits for the closures: nothing is published before they are read', async () => {
    let answer: (list: { items: unknown[]; startRefs: string[] }) => void = () => undefined;
    api.listWayfindingClosures.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const screen = await show();
    const confirm = screen.getByTestId('wayfinding-publish-confirm');
    // Everything else has been read by now.
    await expect.element(screen.getByText(/^No place becomes public/)).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-publish-effects')).toBeVisible();
    await expect
      .element(screen.getByText(/^Reading which Wayfinding apps/))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText(/^Reading what is closed on this map/)).toBeVisible();
    expect(confirm.element()).toBeDisabled();
    expect(submit(screen).element()).toHaveAttribute('aria-disabled', 'true');
    await submit(screen).click({ force: true });
    expect(api.publishWayfindingMap).not.toHaveBeenCalled();
    answer({ items: [], startRefs: [] });
    await confirm.click();
    await walked(screen).click();
    await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled');
  });

  it('names each with what it closed and until when, and publishes only when each is confirmed', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [west(1), west(2, { state: 'coming', startsAt: '2099-01-08T22:00:00.000Z' })],
      startRefs: [],
    });
    const screen = await show();
    const section = screen.getByTestId('wayfinding-publish-closures');
    await expect
      .element(section)
      .toMatchTextContent('2 closures to confirm: this version changes what they close');
    await expect.element(section).toMatchTextContent('Path near Main entrance (Ground)');
    await expect.element(section).toMatchTextContent('Closed now, until 10 Jan 2099');
    await expect.element(section).toMatchTextContent('To be closed from 9 Jan 2099');
    await expect.element(section).toMatchTextContent('A hazard');
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await accept(screen, 1).click();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
    await submit(screen).click({ force: true });
    expect(api.publishWayfindingMap).not.toHaveBeenCalled();
    await accept(screen, 2).click();
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(1);
    expect(api.publishWayfindingMap.mock.calls[0]?.[1]).toMatchObject({
      versionId: DRAFT.id,
      reopensClosures: [WID(401), WID(402)],
    });
  });

  it('reads the closures again when the server names one the member has not seen', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1)], startRefs: [] });
    api.publishWayfindingMap.mockRejectedValueOnce(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'This map has closures you were not shown.',
        requestId: 'req_1',
        fromApi: true,
        details: [{ path: 'closuresSeen', message: `The closure ${WID(402)} was not shown.` }],
      }),
    );
    const screen = await show();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await accept(screen, 1).click();
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1), west(2)], startRefs: [] });
    await submit(screen).click();
    await expect.element(screen.getByText(LOOK_AGAIN)).toBeInViewport();
    await expect.element(accept(screen, 1)).toBeChecked();
    await expect.element(accept(screen, 2)).not.toBeChecked();
    // The confirmation was of what stood there before: it is taken back with the new reading.
    const confirm = screen.getByTestId('wayfinding-publish-confirm');
    await expect.element(confirm).not.toBeChecked();
    await expect.element(walked(screen)).not.toBeChecked();
    await accept(screen, 2).click();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
    await submit(screen).click({ force: true });
    expect(api.publishWayfindingMap).toHaveBeenCalledTimes(1);
    // Each is given anew: one of them does not bring the other back.
    await walked(screen).click();
    await expect.element(confirm).not.toBeChecked();
    await confirm.click();
    await expect.element(walked(screen)).toBeChecked();
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(2);
    expect(api.publishWayfindingMap.mock.calls[1]?.[1]).toMatchObject({
      closuresSeen: [WID(401), WID(402)],
      reopensClosures: [WID(401), WID(402)],
    });
  });

  it('takes the confirmation back when closures that could not be read are read after all', async () => {
    // Nothing shown as closed, the member confirms; then the stairs turn out to be closed.
    api.listWayfindingClosures.mockRejectedValue(new Error('offline'));
    const screen = await show();
    await expect
      .element(screen.getByText('The closures of this map could not be read'))
      .toBeVisible();
    const confirm = screen.getByTestId('wayfinding-publish-confirm');
    await confirm.click();
    await walked(screen).click();
    await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled');
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, { connectorRefs: ['stairs'] })],
      startRefs: [],
    });
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByTestId('wayfinding-publish-kept')).toBeVisible();
    await expect.element(confirm).not.toBeChecked();
    await expect.element(walked(screen)).not.toBeChecked();
    await confirm.click();
    await expect.element(walked(screen)).not.toBeChecked();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
    await submit(screen).click({ force: true });
    expect(api.publishWayfindingMap).not.toHaveBeenCalled();
  });

  it('does not say that closures changed which it never showed, and asks the confirmation again', async () => {
    api.listWayfindingClosures.mockRejectedValue(new Error('offline'));
    api.publishWayfindingMap.mockRejectedValueOnce(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'This map has closures you were not shown.',
        requestId: 'req_1',
        fromApi: true,
        details: [{ path: 'closuresSeen', message: `The closure ${WID(401)} was not shown.` }],
      }),
    );
    const screen = await show();
    const confirm = screen.getByTestId('wayfinding-publish-confirm');
    await confirm.click();
    await walked(screen).click();
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    await submit(screen).click();
    await expect.element(screen.getByText(LOOK_AGAIN)).toBeInViewport();
    await expect
      .element(screen.getByTestId('wayfinding-publish-dialog'))
      .not.toMatchTextContent('changed after you opened');
    await expect.element(screen.getByTestId('wayfinding-publish-kept')).toBeVisible();
    await expect.element(confirm).not.toBeChecked();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
  });

  it('takes a tick for a closed path that keeps its reference and is drawn differently', async () => {
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) => {
      const document = inventedHall();
      if (version !== NOW) {
        const { features } = document['paths'] as {
          features: { geometry: { coordinates: number[][] } }[];
        };
        features[0]?.geometry.coordinates.splice(1, 0, [135.0001, -30.0001]);
      }
      return Promise.resolve(document);
    });
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1)], startRefs: [] });
    const screen = await show();
    await expect
      .element(screen.getByTestId('wayfinding-publish-closures'))
      .toMatchTextContent('Part of this may open: Path near Main entrance (Ground).');
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
    await accept(screen, 1).click();
    // Drawn anew, it is newly free of steps as well.
    await screen.getByTestId('wayfinding-publish-name-path:west').click();
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(1);
    expect(api.publishWayfindingMap.mock.calls[0]?.[1]).toMatchObject({
      reopensClosures: [WID(401)],
      confirms: { walks: ['west'] },
    });
  });

  it('takes the ticks back when what visitors see now is read again', async () => {
    // Not read, nothing can be compared: the tick accepts "part of this may open".
    let fail = true;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      version === NOW && fail
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(version === NOW ? inventedHall() : redrawn()),
    );
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1)], startRefs: [] });
    const screen = await show();
    const section = screen.getByTestId('wayfinding-publish-closures');
    await expect.element(section).toMatchTextContent('The map visitors see now could not be read');
    await expect.element(section).not.toMatchTextContent('no published map');
    await accept(screen, 1).click();
    await expect.element(accept(screen, 1)).toBeChecked();
    // Read again, the comparison says another thing of the same closure: it is accepted anew.
    fail = false;
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(section).toMatchTextContent('Send visitors this way again');
    await expect.element(accept(screen, 1)).not.toBeChecked();
  });

  it('says of a closure neither map has that visitors already go that way, and still asks the tick', async () => {
    // Visitors see a version without `west`, and so is the one to publish: nothing changes.
    api.getWayfindingVersionDocument.mockImplementation(() => Promise.resolve(redrawn()));
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1)], startRefs: [] });
    const screen = await show();
    const section = screen.getByTestId('wayfinding-publish-closures');
    await expect
      .element(section)
      .toMatchTextContent('1 closure to confirm: neither map has what it closes');
    await expect
      .element(section)
      .toMatchTextContent('On neither map, so visitors already go this way: 1 path.');
    await expect.element(section).not.toMatchTextContent('Send visitors this way again');
    await expect.element(section).not.toMatchTextContent('this version changes');
    await expect.element(section).not.toMatchTextContent('may open');
    // The server asks for it all the same: the reference is on neither map.
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
    await accept(screen, 1).click();
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(1);
    expect(api.publishWayfindingMap.mock.calls[0]?.[1]).toMatchObject({
      reopensClosures: [WID(401)],
    });
  });

  it('asks a tick for a closure that closes again on this version, in those words', async () => {
    // Visitors see a version without `west`; the one before, which has it, is published again.
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      Promise.resolve(version === NOW ? redrawn() : inventedHall()),
    );
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1)], startRefs: [] });
    const screen = await show();
    await expect
      .element(screen.getByTestId('wayfinding-publish-closures'))
      .toMatchTextContent('Close this again: Path near Main entrance (Ground).');
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
  });

  it('says of a closure that has not started what does not close as planned, never "again"', async () => {
    const PLANNED = { state: 'coming', startsAt: '2099-01-05T00:00:00.000Z' } as const;
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1, PLANNED)], startRefs: [] });
    // The version to publish lacks `west`: visitors go that way now, and go on doing so.
    const lacks = await show();
    const section = lacks.getByTestId('wayfinding-publish-closures');
    await expect
      .element(section)
      .toMatchTextContent('Do not close this as planned: Path near Main entrance (Ground).');
    await expect.element(section).not.toMatchTextContent('Send visitors this way again');
    await lacks.unmount();

    // It keeps its reference and is drawn differently.
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) => {
      const document = inventedHall();
      if (version !== NOW) {
        const { features } = document['paths'] as {
          features: { geometry: { coordinates: number[][] } }[];
        };
        features[0]?.geometry.coordinates.splice(1, 0, [135.0001, -30.0001]);
      }
      return Promise.resolve(document);
    });
    const differs = await show();
    await expect
      .element(differs.getByTestId('wayfinding-publish-closures'))
      .toMatchTextContent(
        'Part of this may not close as planned: Path near Main entrance (Ground).',
      );
    await differs.unmount();

    // Visitors see a version without `west`; the one before, which has it, is published again.
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      Promise.resolve(version === NOW ? redrawn() : inventedHall()),
    );
    const returns = await show();
    const again = returns.getByTestId('wayfinding-publish-closures');
    await expect
      .element(again)
      .toMatchTextContent('Close this as planned: Path near Main entrance (Ground).');
    await expect.element(again).not.toMatchTextContent('Close this again');
  });

  it('says before the confirmation what the closures cut off on this version', async () => {
    // The stairs are closed and the lift was the other way up: this version has no lift.
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) => {
      const document = inventedHall();
      if (version !== NOW) {
        const lifts = document['connectors'] as { features: { properties: { ref: string } }[] };
        lifts.features = lifts.features.filter(({ properties }) => properties.ref !== 'lift');
      }
      return Promise.resolve(document);
    });
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, { connectorRefs: ['stairs'] })],
      startRefs: [],
    });
    const screen = await show();
    const section = screen.getByTestId('wayfinding-publish-closures');
    await expect
      .element(section)
      .toMatchTextContent('With what is closed, this version cuts visitors off');
    await expect
      .element(screen.getByTestId('wayfinding-publish-cut-off'))
      .toMatchTextContent('On foot: 1 of 2 places can no longer be reached: Library.');
    // The closure itself stays as it is: nothing to tick, and the publish is the member's call.
    await expect.element(screen.getByTestId('wayfinding-publish-kept')).toBeVisible();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled');
  });

  it('says so when the closures cut nothing off on this version', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedHall());
    api.listWayfindingClosures.mockResolvedValue({
      items: [wayfindingClosure(1, { connectorRefs: ['stairs'] })],
      startRefs: [],
    });
    const screen = await show();
    await expect
      .element(screen.getByTestId('wayfinding-publish-closures'))
      .toMatchTextContent(
        'With what is closed, every place of this version can still be reached and left',
      );
  });

  it('says when the closures could not be read, and leaves the refusal to the server', async () => {
    api.listWayfindingClosures.mockRejectedValue(new Error('offline'));
    const screen = await show();
    await expect
      .element(screen.getByText('The closures of this map could not be read'))
      .toBeVisible();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await walked(screen).click();
    await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled');
  });
});

describe('the panel, when this version could not be compared', () => {
  const panel = (compared: 'none' | 'unread') =>
    render(
      <PublishClosures
        closures={{ status: 'ready', data: null, refreshError: null, fetchedAt: 0 }}
        onReadAgain={vi.fn()}
        effects={[
          {
            closure: west(1),
            lacks: [],
            gone: [],
            differs: ['Path near Main entrance (Ground)'],
            returns: [],
            stays: [],
          },
        ]}
        compared={compared}
        next={null}
        standing="nothing"
        zone="Australia/Sydney"
        accepted={new Set()}
        locked={false}
        onToggle={vi.fn()}
      />,
    );

  it('says that the map visitors see now could not be read, not that there is none', async () => {
    const screen = await panel('unread');
    const section = screen.getByTestId('wayfinding-publish-closures');
    await expect
      .element(section)
      .toMatchTextContent(
        'The map visitors see now could not be read, so this version cannot be compared with it: what is closed may open in part.',
      );
    await expect.element(section).not.toMatchTextContent('no published map');
  });

  it('says that nothing is published when that is so', async () => {
    const screen = await panel('none');
    await expect
      .element(screen.getByTestId('wayfinding-publish-closures'))
      .toMatchTextContent('There is no published map to compare this version with');
  });
});

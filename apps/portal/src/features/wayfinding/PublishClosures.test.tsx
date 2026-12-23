/**
 * What the publish dialog says of closures (step 5.2 of docs/wayfinding-plan.md, threat T29): the
 * ones that would stop working are named and confirmed one by one, and the server's refusal for one
 * the member never saw reads the list again. What counts as one is in lib/wayfindingClosures.test.ts.
 */
import type { WayfindingMapDto } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { ToastProvider } from '../../ui/index.ts';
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

const show = (map: WayfindingMapDto = MAP) =>
  render(
    <ToastProvider>
      <PublishMapDialog
        map={map}
        target={{ version: DRAFT, checked: null }}
        links={[]}
        zone="Australia/Sydney"
        onClose={vi.fn()}
        onPublished={vi.fn()}
        onStale={vi.fn()}
        onReread={vi.fn()}
      />
    </ToastProvider>,
  );
type Screen = Awaited<ReturnType<typeof show>>;
const submit = (screen: Screen) => screen.getByTestId('wayfinding-publish-submit');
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

describe('closures a publish would open again', () => {
  it('says nothing when the version has everything that is closed', async () => {
    api.listWayfindingClosures.mockResolvedValue({ items: [wayfindingClosure(1)], startRefs: [] });
    const screen = await show();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    expect(screen.getByTestId('wayfinding-publish-closures').query()).toBeNull();
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(1);
    expect(api.publishWayfindingMap.mock.calls[0]?.[1]).not.toHaveProperty('reopensClosures');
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
      .toMatchTextContent('2 closures would stop working: visitors would be sent that way again');
    await expect.element(section).toMatchTextContent('Path near Main entrance (Ground)');
    await expect.element(section).toMatchTextContent('Closed now, until 10 Jan 2099');
    await expect.element(section).toMatchTextContent('To be closed from 9 Jan 2099');
    await expect.element(section).toMatchTextContent('A hazard');
    await screen.getByTestId('wayfinding-publish-confirm').click();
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
        message: 'Some closures close something this version does not show.',
        requestId: 'req_1',
        fromApi: true,
        details: [
          { path: 'reopensClosures', message: `The closure ${WID(402)} closes something.` },
        ],
      }),
    );
    const screen = await show();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await accept(screen, 1).click();
    api.listWayfindingClosures.mockResolvedValue({ items: [west(1), west(2)], startRefs: [] });
    await submit(screen).click();
    await expect
      .element(screen.getByText('A closure you have not confirmed would stop working'))
      .toBeInViewport();
    await expect.element(accept(screen, 1)).toBeChecked();
    await expect.element(accept(screen, 2)).not.toBeChecked();
    await accept(screen, 2).click();
    await submit(screen).click();
    await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(2);
    expect(api.publishWayfindingMap.mock.calls[1]?.[1]).toMatchObject({
      reopensClosures: [WID(401), WID(402)],
    });
  });

  it('warns of a closed path that the version draws elsewhere, and asks no confirmation of it', async () => {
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
      .element(screen.getByTestId('wayfinding-publish-moved'))
      .toMatchTextContent('Path near Main entrance (Ground)');
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled');
  });

  it('says when the closures could not be read, and leaves the refusal to the server', async () => {
    api.listWayfindingClosures.mockRejectedValue(new Error('offline'));
    const screen = await show();
    await expect
      .element(screen.getByText('The closures of this map could not be read'))
      .toBeVisible();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled');
  });
});
